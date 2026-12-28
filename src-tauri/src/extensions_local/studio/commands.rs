use super::database::{
  delete_project, get_project, list_projects, list_runs, save_project, StudioEdge, StudioNode,
  StudioProject, StudioRunInfo,
};
use super::executor::{cancel_project_runs, spawn_run};
use crate::session_manager::SessionManager;
use serde::Serialize;
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

fn now_ms() -> u64 {
  SystemTime::now()
    .duration_since(UNIX_EPOCH)
    .map(|d| d.as_millis() as u64)
    .unwrap_or(0)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioAccountOption {
  pub account_key: String,
  pub alias: String,
  pub provider_id: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioBootstrapPayload {
  pub projects: Vec<StudioProject>,
  pub runs: Vec<StudioRunInfo>,
  pub accounts: Vec<StudioAccountOption>,
}

#[tauri::command]
pub async fn studio_bootstrap(app: AppHandle) -> Result<StudioBootstrapPayload, String> {
  let mgr = app.state::<Arc<SessionManager>>().inner().clone();
  let projects = list_projects(&app)?;
  let runs = if let Some(first) = projects.first() {
    list_runs(&app, &first.id)?
  } else {
    Vec::new()
  };
  let snap = mgr.get_snapshot().await;
  let accounts = snap
    .accounts
    .into_iter()
    .filter(|a| !a.provider_id.is_external())
    .map(|a| StudioAccountOption {
      account_key: format!("{}::{}", a.provider_id.as_str(), a.uuid),
      alias: a.alias,
      provider_id: a.provider_id.as_str().to_string(),
    })
    .collect();
  Ok(StudioBootstrapPayload {
    projects,
    runs,
    accounts,
  })
}

#[tauri::command]
pub async fn studio_create_project(
  app: AppHandle,
  name: String,
) -> Result<StudioProject, String> {
  let now = now_ms();
  let clean_name = if name.trim().is_empty() {
    "未命名工作流".to_string()
  } else {
    name.trim().to_string()
  };
  let proj = StudioProject {
    id: format!("proj_{}", uuid::Uuid::new_v4().simple()),
    name: clean_name,
    nodes: vec![
      StudioNode {
        id: "node_input".to_string(),
        kind: "text".to_string(),
        title: "主题输入".to_string(),
        prompt: "请在此输入创作主题或参考内容".to_string(),
        x: 60.0,
        y: 100.0,
        account_key: None,
        status: "idle".to_string(),
        output_text: String::new(),
        error: None,
      },
      StudioNode {
        id: "node_ai".to_string(),
        kind: "ai_write".to_string(),
        title: "AI 文案生成".to_string(),
        prompt: "根据输入主题生成一份结构清晰、可直接发布的文案。".to_string(),
        x: 340.0,
        y: 100.0,
        account_key: None,
        status: "idle".to_string(),
        output_text: String::new(),
        error: None,
      },
    ],
    edges: vec![StudioEdge {
      id: "edge_1".to_string(),
      source: "node_input".to_string(),
      target: "node_ai".to_string(),
    }],
    created_at_ms: now,
    updated_at_ms: now,
  };
  save_project(&app, &proj)?;
  Ok(proj)
}

#[tauri::command]
pub async fn studio_save_project(
  app: AppHandle,
  project: StudioProject,
) -> Result<StudioProject, String> {
  let mut next = project;
  next.updated_at_ms = now_ms();
  save_project(&app, &next)?;
  Ok(next)
}

#[tauri::command]
pub async fn studio_delete_project(app: AppHandle, project_id: String) -> Result<(), String> {
  cancel_project_runs(&project_id);
  delete_project(&app, &project_id)
}

#[tauri::command]
pub async fn studio_start_run(
  app: AppHandle,
  project_id: String,
  scope: Option<String>,
  target_node_id: Option<String>,
) -> Result<StudioRunInfo, String> {
  let mgr = app.state::<Arc<SessionManager>>().inner().clone();
  let s = scope.unwrap_or_else(|| "full_canvas".to_string());
  spawn_run(app, mgr, project_id, s, target_node_id)
}

#[tauri::command]
pub async fn studio_cancel_run(project_id: String) -> Result<(), String> {
  cancel_project_runs(&project_id);
  Ok(())
}

pub async fn execute_studio_tool(
  app: &AppHandle,
  mgr: &Arc<SessionManager>,
  tool_name: &str,
  args: &Value,
) -> Result<Value, String> {
  match tool_name {
    "diehao_studio_list_projects" => {
      let projects = list_projects(app)?;
      Ok(json!({ "count": projects.len(), "projects": projects }))
    }
    "diehao_studio_create_workflow" => {
      let name = args
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("AI 自动创建工作流")
        .to_string();
      let mut proj = studio_create_project(app.clone(), name).await?;
      if let Some(raw_nodes) = args.get("nodes").and_then(|v| v.as_array()) {
        let mut nodes = Vec::new();
        let mut edges = Vec::new();
        let mut prev_id: Option<String> = None;
        for (idx, item) in raw_nodes.iter().enumerate() {
          let id = item
            .get("key")
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
            .map(ToString::to_string)
            .unwrap_or_else(|| format!("n_{idx}"));
          let kind = item
            .get("kind")
            .and_then(|v| v.as_str())
            .unwrap_or("ai_write")
            .to_string();
          let title = item
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or(&kind)
            .to_string();
          let prompt = item
            .get("prompt")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
          nodes.push(StudioNode {
            id: id.clone(),
            kind,
            title,
            prompt,
            x: 60.0 + (idx as f64) * 260.0,
            y: 120.0,
            account_key: None,
            status: "idle".to_string(),
            output_text: String::new(),
            error: None,
          });
          if let Some(p) = prev_id {
            edges.push(StudioEdge {
              id: format!("e_{idx}"),
              source: p,
              target: id.clone(),
            });
          }
          prev_id = Some(id);
        }
        if !nodes.is_empty() {
          proj.nodes = nodes;
          proj.edges = edges;
          save_project(app, &proj)?;
        }
      }
      Ok(json!({ "project": proj }))
    }
    "diehao_studio_run_workflow" => {
      let project_id = args
        .get("project_id")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "缺少 project_id".to_string())?
        .to_string();
      let scope = args
        .get("scope")
        .and_then(|v| v.as_str())
        .unwrap_or("full_canvas")
        .to_string();
      let target_node_id = args
        .get("target_node_id")
        .and_then(|v| v.as_str())
        .map(ToString::to_string);
      let run = spawn_run(app.clone(), Arc::clone(mgr), project_id, scope, target_node_id)?;
      Ok(json!({ "run": run }))
    }
    "diehao_studio_get_status" => {
      let project_id = args
        .get("project_id")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "缺少 project_id".to_string())?;
      let proj = get_project(app, project_id)?;
      let runs = list_runs(app, project_id)?;
      Ok(json!({ "project": proj, "runs": runs }))
    }
    _ => Err(format!("未知创意工作台工具: {tool_name}")),
  }
}
