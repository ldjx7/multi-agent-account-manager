use super::database::{get_project, save_project, upsert_run, StudioNode, StudioRunInfo};
use crate::providers::ProviderId;
use crate::session_manager::SessionManager;
use crate::storage::GroupReplyStatus;
use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex as StdMutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::AppHandle;

static CANCEL_FLAGS: OnceLock<StdMutex<HashMap<String, Arc<AtomicBool>>>> = OnceLock::new();
static PROJECT_RUN_LOCKS: OnceLock<StdMutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>> =
  OnceLock::new();

fn cancel_map() -> &'static StdMutex<HashMap<String, Arc<AtomicBool>>> {
  CANCEL_FLAGS.get_or_init(|| StdMutex::new(HashMap::new()))
}

fn project_run_lock(project_id: &str) -> Arc<tokio::sync::Mutex<()>> {
  let map = PROJECT_RUN_LOCKS.get_or_init(|| StdMutex::new(HashMap::new()));
  let mut guard = map.lock().unwrap_or_else(|e| e.into_inner());
  guard
    .entry(project_id.to_string())
    .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(())))
    .clone()
}

fn now_ms() -> u64 {
  SystemTime::now()
    .duration_since(UNIX_EPOCH)
    .map(|d| d.as_millis() as u64)
    .unwrap_or(0)
}

pub fn cancel_project_runs(project_id: &str) {
  if let Ok(map) = cancel_map().lock() {
    if let Some(flag) = map.get(project_id) {
      flag.store(true, Ordering::Relaxed);
    }
  }
}

fn topo_order(
  nodes: &[StudioNode],
  edges: &[super::database::StudioEdge],
  scope: &str,
  target_node_id: Option<&str>,
) -> Result<Vec<String>, String> {
  if scope == "single_node" {
    if let Some(tid) = target_node_id {
      if nodes.iter().any(|n| n.id == tid) {
        return Ok(vec![tid.to_string()]);
      }
    }
  }
  let mut in_deg: HashMap<String, usize> = nodes.iter().map(|n| (n.id.clone(), 0)).collect();
  let mut adj: HashMap<String, Vec<String>> = HashMap::new();
  for e in edges {
    if in_deg.contains_key(&e.source) && in_deg.contains_key(&e.target) {
      *in_deg.entry(e.target.clone()).or_insert(0) += 1;
      adj.entry(e.source.clone()).or_default().push(e.target.clone());
    }
  }
  let mut q: VecDeque<String> = nodes
    .iter()
    .filter(|n| in_deg.get(&n.id).copied().unwrap_or(0) == 0)
    .map(|n| n.id.clone())
    .collect();
  let mut order = Vec::new();
  while let Some(u) = q.pop_front() {
    order.push(u.clone());
    if let Some(neighbors) = adj.get(&u) {
      for v in neighbors {
        if let Some(d) = in_deg.get_mut(v) {
          *d -= 1;
          if *d == 0 {
            q.push_back(v.clone());
          }
        }
      }
    }
  }
  if order.len() != nodes.len() {
    return Err("工作流存在循环依赖，无法执行".to_string());
  }
  if scope == "downstream" {
    if let Some(start) = target_node_id {
      let mut reachable = HashSet::new();
      let mut dq = VecDeque::new();
      dq.push_back(start.to_string());
      reachable.insert(start.to_string());
      while let Some(cur) = dq.pop_front() {
        if let Some(ns) = adj.get(&cur) {
          for nx in ns {
            if reachable.insert(nx.clone()) {
              dq.push_back(nx.clone());
            }
          }
        }
      }
      order.retain(|id| reachable.contains(id));
    }
  }
  Ok(order)
}

async fn run_ai_node(
  app: &AppHandle,
  mgr: &Arc<SessionManager>,
  account_key_raw: Option<&str>,
  prompt: &str,
  cancel_flag: &AtomicBool,
) -> Result<String, String> {
  let snap = mgr.get_snapshot().await;
  let (pid, uuid) = if let Some(raw) = account_key_raw.filter(|s| s.contains("::")) {
    let (p, u) = raw.split_once("::").unwrap();
    (p.to_string(), u.to_string())
  } else if let Some(acc) = snap.accounts.iter().find(|a| !a.provider_id.is_external()) {
    (acc.provider_id.as_str().to_string(), acc.uuid.clone())
  } else {
    return Err("没有可用的 AI 账号来执行节点".to_string());
  };

  let parsed_pid = ProviderId::parse(&pid).ok_or_else(|| "无效的服务标识".to_string())?;
  let prev_ids: HashSet<String> = snap
    .cue_direct_chats
    .iter()
    .find(|c| c.provider_id.as_ref().map(|p| p.as_str()).unwrap_or("cue") == parsed_pid.as_str() && c.account_uuid == uuid)
    .map(|c| c.messages.iter().map(|m| m.id.clone()).collect())
    .unwrap_or_default();

  let snap_after = Box::pin(mgr.send_direct_message_with_options(
    app,
    parsed_pid.as_str(),
    &uuid,
    prompt,
    None,
    Some(false),
  ))
  .await?;

  let msg_id = snap_after
    .cue_direct_chats
    .iter()
    .find(|c| c.provider_id.as_ref().map(|p| p.as_str()).unwrap_or("cue") == parsed_pid.as_str() && c.account_uuid == uuid)
    .and_then(|c| {
      c.messages
        .iter()
        .rev()
        .find(|m| m.role != "user" && !prev_ids.contains(&m.id))
        .or_else(|| c.messages.iter().rev().find(|m| m.role != "user"))
        .map(|m| m.id.clone())
    })
    .ok_or_else(|| "节点执行未生成回复记录".to_string())?;

  let deadline = tokio::time::Instant::now() + Duration::from_secs(120);
  loop {
    if cancel_flag.load(Ordering::Relaxed) {
      let _ = mgr
        .cancel_direct_message(app, parsed_pid.as_str(), &uuid, &msg_id)
        .await;
      return Err("工作流已被取消".to_string());
    }
    let cur = mgr.get_snapshot().await;
    if let Some(msg) = cur
      .cue_direct_chats
      .iter()
      .find(|c| c.provider_id.as_ref().map(|p| p.as_str()).unwrap_or("cue") == parsed_pid.as_str() && c.account_uuid == uuid)
      .and_then(|c| c.messages.iter().find(|m| m.id == msg_id))
    {
      match msg.status {
        GroupReplyStatus::Done => return Ok(msg.content.clone()),
        GroupReplyStatus::Error => {
          return Err(msg.error.clone().unwrap_or_else(|| "AI 节点执行失败".to_string()));
        }
        GroupReplyStatus::NeedsAuth => {
          return Err(
            msg
              .error
              .clone()
              .unwrap_or_else(|| "所选 AI 账号需要重新登录认证".to_string()),
          );
        }
        GroupReplyStatus::WaitingApproval => {
          let _ = mgr
            .cancel_direct_message(app, parsed_pid.as_str(), &uuid, &msg_id)
            .await;
          return Err("AI 节点请求需要人工审批，已中止".to_string());
        }
        _ => {}
      }
    }
    if tokio::time::Instant::now() >= deadline {
      let _ = mgr
        .cancel_direct_message(app, parsed_pid.as_str(), &uuid, &msg_id)
        .await;
      return Err("AI 节点执行超时（120s）".to_string());
    }
    tokio::time::sleep(Duration::from_millis(400)).await;
  }
}

pub fn spawn_run(
  app: AppHandle,
  mgr: Arc<SessionManager>,
  project_id: String,
  scope: String,
  target_node_id: Option<String>,
) -> Result<StudioRunInfo, String> {
  let precheck_proj = get_project(&app, &project_id)?
    .ok_or_else(|| "未找到目标工作流工程".to_string())?;
  let _ = topo_order(
    &precheck_proj.nodes,
    &precheck_proj.edges,
    &scope,
    target_node_id.as_deref(),
  )?;

  let run_id = format!("run_{}", uuid::Uuid::new_v4().simple());
  let started_at_ms = now_ms();
  let run_info = StudioRunInfo {
    run_id: run_id.clone(),
    project_id: project_id.clone(),
    status: "running".to_string(),
    started_at_ms,
    finished_at_ms: None,
    error: None,
  };
  upsert_run(&app, &run_info)?;

  cancel_project_runs(&project_id);
  let cancel_flag = Arc::new(AtomicBool::new(false));
  if let Ok(mut map) = cancel_map().lock() {
    map.insert(project_id.clone(), Arc::clone(&cancel_flag));
  }

  let run_lock = project_run_lock(&project_id);
  let run_ret = run_info.clone();
  tokio::spawn(async move {
    let _proj_guard = run_lock.lock().await;
    let mut final_status = "done".to_string();
    let mut final_err: Option<String> = None;

    if let Ok(Some(mut proj)) = get_project(&app, &project_id) {
      let order = match topo_order(&proj.nodes, &proj.edges, &scope, target_node_id.as_deref()) {
        Ok(o) => o,
        Err(err) => {
          let _ = upsert_run(
            &app,
            &StudioRunInfo {
              run_id,
              project_id,
              status: "error".to_string(),
              started_at_ms,
              finished_at_ms: Some(now_ms()),
              error: Some(err),
            },
          );
          return;
        }
      };
      for nid in order {
        if cancel_flag.load(Ordering::Relaxed) {
          final_status = "cancelled".to_string();
          break;
        }
        let upstream_ids: Vec<String> = proj
          .edges
          .iter()
          .filter(|e| e.target == nid)
          .map(|e| e.source.clone())
          .collect();
        let upstream_text: String = proj
          .nodes
          .iter()
          .filter(|n| upstream_ids.contains(&n.id) && !n.output_text.trim().is_empty())
          .map(|n| format!("[{}]:\n{}", n.title, n.output_text.trim()))
          .collect::<Vec<_>>()
          .join("\n\n");

        let Some(idx) = proj.nodes.iter().position(|n| n.id == nid) else {
          continue;
        };
        proj.nodes[idx].status = "running".to_string();
        proj.nodes[idx].error = None;
        proj.updated_at_ms = now_ms();
        let _ = save_project(&app, &proj);

        let kind = proj.nodes[idx].kind.as_str();
        let prompt_base = proj.nodes[idx].prompt.trim().to_string();
        let combined_prompt = if upstream_text.is_empty() {
          prompt_base.clone()
        } else if prompt_base.is_empty() {
          upstream_text.clone()
        } else {
          format!("{prompt_base}\n\n参考上游输入：\n{upstream_text}")
        };

        let res = match kind {
          "text" | "asset" | "export" => Ok(if combined_prompt.is_empty() {
            proj.nodes[idx].title.clone()
          } else {
            combined_prompt
          }),
          _ => {
            if combined_prompt.is_empty() {
              Err("节点提示词为空".to_string())
            } else {
              run_ai_node(&app, &mgr, proj.nodes[idx].account_key.as_deref(), &combined_prompt, &cancel_flag).await
            }
          }
        };

        match res {
          Ok(out) => {
            proj.nodes[idx].status = "done".to_string();
            proj.nodes[idx].output_text = out;
          }
          Err(err) => {
            proj.nodes[idx].status = "error".to_string();
            proj.nodes[idx].error = Some(err.clone());
            final_status = "error".to_string();
            final_err = Some(err);
            proj.updated_at_ms = now_ms();
            let _ = save_project(&app, &proj);
            break;
          }
        }
        proj.updated_at_ms = now_ms();
        let _ = save_project(&app, &proj);
      }
    } else {
      final_status = "error".to_string();
      final_err = Some("未找到目标工作流工程".to_string());
    }

    let _ = upsert_run(
      &app,
      &StudioRunInfo {
        run_id,
        project_id,
        status: final_status,
        started_at_ms,
        finished_at_ms: Some(now_ms()),
        error: final_err,
      },
    );
  });

  Ok(run_ret)
}

#[cfg(test)]
mod tests {
  use super::*;
  use super::super::database::StudioEdge;

  fn dummy_node(id: &str) -> StudioNode {
    StudioNode {
      id: id.to_string(),
      kind: "text".to_string(),
      title: id.to_string(),
      prompt: String::new(),
      x: 0.0,
      y: 0.0,
      account_key: None,
      status: "idle".to_string(),
      output_text: String::new(),
      error: None,
    }
  }

  #[test]
  fn topo_order_rejects_cycles_and_orders_dag() {
    let nodes = vec![dummy_node("a"), dummy_node("b"), dummy_node("c")];
    let dag_edges = vec![
      StudioEdge { id: "e1".into(), source: "a".into(), target: "b".into() },
      StudioEdge { id: "e2".into(), source: "b".into(), target: "c".into() },
    ];
    let order = topo_order(&nodes, &dag_edges, "full_canvas", None).expect("dag should succeed");
    assert_eq!(order, vec!["a", "b", "c"]);

    let cyclic_edges = vec![
      StudioEdge { id: "e1".into(), source: "a".into(), target: "b".into() },
      StudioEdge { id: "e2".into(), source: "b".into(), target: "a".into() },
    ];
    let err = topo_order(&nodes, &cyclic_edges, "full_canvas", None).unwrap_err();
    assert!(err.contains("循环依赖"));
  }
}
