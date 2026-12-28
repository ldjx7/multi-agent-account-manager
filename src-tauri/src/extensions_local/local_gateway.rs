use crate::browser_bridge::{constant_time_eq, generate_bridge_token};
use crate::providers::ProviderId;
use crate::session_manager::SessionManager;
use crate::storage::{
  AccountKey, GatewayRoutingStrategy, GroupReplyStatus, LocalGatewayConfig,
  LocalGatewayPoolTestResult, LocalGatewayStatus,
};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex as StdMutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;

struct GatewayRuntimeHandle {
  shutdown_tx: Option<oneshot::Sender<()>>,
  running: Arc<AtomicBool>,
  port: u16,
  allow_lan: bool,
}

static GATEWAY_RUNTIME: OnceLock<StdMutex<Option<GatewayRuntimeHandle>>> = OnceLock::new();
static TOTAL_REQUESTS: AtomicU64 = AtomicU64::new(0);
static LAST_ERROR: OnceLock<StdMutex<Option<String>>> = OnceLock::new();
static POOL_RR_CURSOR: OnceLock<StdMutex<HashMap<String, usize>>> = OnceLock::new();
static ACCOUNT_LAST_USED_MS: OnceLock<StdMutex<HashMap<String, u64>>> = OnceLock::new();
static ACCOUNT_COOLDOWN_UNTIL_MS: OnceLock<StdMutex<HashMap<String, u64>>> = OnceLock::new();
static GLOBAL_RR_INDEX: AtomicUsize = AtomicUsize::new(0);

fn now_ms() -> u64 {
  SystemTime::now()
    .duration_since(UNIX_EPOCH)
    .map(|d| d.as_millis() as u64)
    .unwrap_or(0)
}

fn runtime_slot() -> &'static StdMutex<Option<GatewayRuntimeHandle>> {
  GATEWAY_RUNTIME.get_or_init(|| StdMutex::new(None))
}

fn last_error_slot() -> &'static StdMutex<Option<String>> {
  LAST_ERROR.get_or_init(|| StdMutex::new(None))
}

fn set_last_error(err: Option<String>) {
  if let Ok(mut g) = last_error_slot().lock() {
    *g = err;
  }
}

fn get_last_error() -> Option<String> {
  last_error_slot().lock().ok().and_then(|g| g.clone())
}

fn rr_cursor_map() -> &'static StdMutex<HashMap<String, usize>> {
  POOL_RR_CURSOR.get_or_init(|| StdMutex::new(HashMap::new()))
}

fn account_last_used_map() -> &'static StdMutex<HashMap<String, u64>> {
  ACCOUNT_LAST_USED_MS.get_or_init(|| StdMutex::new(HashMap::new()))
}

fn account_cooldown_map() -> &'static StdMutex<HashMap<String, u64>> {
  ACCOUNT_COOLDOWN_UNTIL_MS.get_or_init(|| StdMutex::new(HashMap::new()))
}

fn count_cooling_accounts() -> usize {
  let now = now_ms();
  account_cooldown_map()
    .lock()
    .map(|m| m.values().filter(|&&until| until > now).count())
    .unwrap_or(0)
}

fn collect_lan_urls(port: u16, allow_lan: bool) -> Vec<String> {
  if !allow_lan {
    return Vec::new();
  }
  let mut out = Vec::new();
  if let Ok(ifaces) = if_addrs::get_if_addrs() {
    for iface in ifaces {
      if let std::net::IpAddr::V4(v4) = iface.ip() {
        if !v4.is_loopback() && !v4.is_link_local() {
          out.push(format!("http://{v4}:{port}/v1"));
        }
      }
    }
  }
  out.sort();
  out.dedup();
  out
}

fn build_status(cfg: &LocalGatewayConfig) -> LocalGatewayStatus {
  let running = runtime_slot()
    .lock()
    .ok()
    .and_then(|g| g.as_ref().map(|h| h.running.load(Ordering::Relaxed)))
    .unwrap_or(false);
  let active_pools = cfg.pools.iter().filter(|p| p.enabled && !p.account_keys.is_empty()).count();
  LocalGatewayStatus {
    supported: true,
    enabled: cfg.enabled,
    running,
    port: cfg.port,
    allow_lan: cfg.allow_lan,
    api_key: cfg.api_key.clone(),
    media_enabled: cfg.media_enabled,
    min_account_interval_secs: cfg.min_account_interval_secs,
    error_cooldown_secs: cfg.error_cooldown_secs,
    cooling_accounts: count_cooling_accounts(),
    base_url: format!("http://127.0.0.1:{}/v1", cfg.port),
    lan_urls: collect_lan_urls(cfg.port, cfg.allow_lan),
    active_pools,
    total_requests: TOTAL_REQUESTS.load(Ordering::Relaxed),
    last_error: get_last_error(),
  }
}

pub fn stop_global() {
  if let Ok(mut slot) = runtime_slot().lock() {
    if let Some(mut handle) = slot.take() {
      handle.running.store(false, Ordering::Relaxed);
      if let Some(tx) = handle.shutdown_tx.take() {
        let _ = tx.send(());
      }
    }
  }
}

pub async fn start_if_enabled(app: AppHandle, mgr: Arc<SessionManager>) {
  let cfg = {
    let mut locked = mgr.inner.lock().await;
    if locked.store.settings.local_gateway.api_key.trim().is_empty() {
      locked.store.settings.local_gateway.api_key = format!("sk-dh-{}", generate_bridge_token());
      let _ = locked.persist_metadata();
    }
    locked.store.settings.local_gateway.clone()
  };

  if !cfg.enabled {
    stop_global();
    return;
  }

  let already_running_same = runtime_slot()
    .lock()
    .ok()
    .and_then(|g| {
      g.as_ref().map(|h| {
        h.running.load(Ordering::Relaxed) && h.port == cfg.port && h.allow_lan == cfg.allow_lan
      })
    })
    .unwrap_or(false);

  if already_running_same {
    return;
  }

  stop_global();

  let bind_ip = if cfg.allow_lan { "0.0.0.0" } else { "127.0.0.1" };
  let addr = format!("{bind_ip}:{}", cfg.port);
  let listener = match TcpListener::bind(&addr).await {
    Ok(l) => l,
    Err(err) => {
      set_last_error(Some(format!("端口 {} 绑定失败: {err}", cfg.port)));
      return;
    }
  };
  set_last_error(None);

  let running = Arc::new(AtomicBool::new(true));
  let (shutdown_tx, mut shutdown_rx) = oneshot::channel::<()>();

  if let Ok(mut slot) = runtime_slot().lock() {
    *slot = Some(GatewayRuntimeHandle {
      shutdown_tx: Some(shutdown_tx),
      running: Arc::clone(&running),
      port: cfg.port,
      allow_lan: cfg.allow_lan,
    });
  }

  let running_bg = Arc::clone(&running);
  tokio::spawn(async move {
    loop {
      tokio::select! {
        _ = &mut shutdown_rx => {
          break;
        }
        accepted = listener.accept() => {
          match accepted {
            Ok((stream, _)) => {
              let app_c = app.clone();
              let mgr_c = Arc::clone(&mgr);
              tokio::spawn(async move {
                handle_http_connection(stream, app_c, mgr_c).await;
              });
            }
            Err(err) => {
              set_last_error(Some(format!("网关接收连接异常: {err}")));
              break;
            }
          }
        }
      }
    }
    running_bg.store(false, Ordering::Relaxed);
  });
}

async fn handle_http_connection(mut stream: TcpStream, app: AppHandle, mgr: Arc<SessionManager>) {
  let mut buf = Vec::with_capacity(8192);
  let mut tmp = [0u8; 4096];
  let mut header_end = None;
  let header_deadline = tokio::time::Instant::now() + Duration::from_secs(10);

  while buf.len() < 64 * 1024 {
    let remaining = header_deadline.saturating_duration_since(tokio::time::Instant::now());
    if remaining.is_zero() {
      return;
    }
    match tokio::time::timeout(remaining, stream.read(&mut tmp)).await {
      Ok(Ok(0)) => break,
      Ok(Ok(n)) => {
        buf.extend_from_slice(&tmp[..n]);
        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
          header_end = Some(pos + 4);
          break;
        }
      }
      _ => return,
    }
  }

  let Some(h_end) = header_end else {
    return;
  };
  let header_str = String::from_utf8_lossy(&buf[..h_end]).into_owned();
  let mut lines = header_str.lines();
  let req_line = lines.next().unwrap_or("");
  let mut parts = req_line.split_whitespace();
  let method = parts.next().unwrap_or("").to_string();
  let path = parts.next().unwrap_or("/").split('?').next().unwrap_or("/").to_string();

  let mut content_len = 0usize;
  let mut is_chunked = false;
  let mut auth_header = String::new();
  for line in lines {
    if let Some((k, v)) = line.split_once(':') {
      let kl = k.trim().to_ascii_lowercase();
      if kl == "content-length" {
        content_len = v.trim().parse::<usize>().unwrap_or(0);
      } else if kl == "transfer-encoding" {
        if v.to_ascii_lowercase().contains("chunked") {
          is_chunked = true;
        }
      } else if kl == "authorization" {
        auth_header = v.trim().to_string();
      }
    }
  }

  const MAX_BODY_BYTES: usize = 8 * 1024 * 1024;
  if content_len > MAX_BODY_BYTES {
    let _ = write_json_response(
      &mut stream,
      413,
      &json!({ "error": { "message": "Payload Too Large", "type": "invalid_request_error" } }),
    )
    .await;
    return;
  }

  let body_deadline = tokio::time::Instant::now() + Duration::from_secs(20);
  let decoded_body: Vec<u8> = if is_chunked {
    loop {
      match try_decode_chunked(&buf[h_end..], MAX_BODY_BYTES) {
        ChunkedParse::Complete(out) => break out,
        ChunkedParse::TooLarge => {
          let _ = write_json_response(
            &mut stream,
            413,
            &json!({ "error": { "message": "Payload Too Large", "type": "invalid_request_error" } }),
          )
          .await;
          return;
        }
        ChunkedParse::Invalid => {
          let _ = write_json_response(
            &mut stream,
            400,
            &json!({ "error": { "message": "Invalid chunked body", "type": "invalid_request_error" } }),
          )
          .await;
          return;
        }
        ChunkedParse::Incomplete => {
          if buf.len().saturating_sub(h_end) > MAX_BODY_BYTES + 64 * 1024 {
            let _ = write_json_response(
              &mut stream,
              413,
              &json!({ "error": { "message": "Payload Too Large", "type": "invalid_request_error" } }),
            )
            .await;
            return;
          }
          let remaining = body_deadline.saturating_duration_since(tokio::time::Instant::now());
          if remaining.is_zero() {
            return;
          }
          match tokio::time::timeout(remaining, stream.read(&mut tmp)).await {
            Ok(Ok(0)) => break Vec::new(),
            Ok(Ok(n)) => buf.extend_from_slice(&tmp[..n]),
            _ => return,
          }
        }
      }
    }
  } else {
    while buf.len() < h_end + content_len {
      let remaining = body_deadline.saturating_duration_since(tokio::time::Instant::now());
      if remaining.is_zero() {
        return;
      }
      match tokio::time::timeout(remaining, stream.read(&mut tmp)).await {
        Ok(Ok(0)) => break,
        Ok(Ok(n)) => buf.extend_from_slice(&tmp[..n]),
        _ => return,
      }
    }
    if buf.len() >= h_end + content_len {
      buf[h_end..h_end + content_len].to_vec()
    } else {
      buf[h_end..].to_vec()
    }
  };
  let body = decoded_body.as_slice();

  if method.eq_ignore_ascii_case("OPTIONS") {
    let _ = write_json_response(&mut stream, 204, &json!({})).await;
    return;
  }

  if path == "/health" {
    let _ = write_json_response(&mut stream, 200, &json!({ "ok": true })).await;
    return;
  }

  let cfg = {
    let locked = mgr.inner.lock().await;
    locked.store.settings.local_gateway.clone()
  };

  let token = auth_header
    .strip_prefix("Bearer ")
    .or_else(|| auth_header.strip_prefix("bearer "))
    .unwrap_or("")
    .trim();
  if cfg.api_key.trim().is_empty() || !constant_time_eq(token, &cfg.api_key) {
    let _ = write_json_response(
      &mut stream,
      401,
      &json!({ "error": { "message": "Invalid API key", "type": "invalid_request_error" } }),
    )
    .await;
    return;
  }

  TOTAL_REQUESTS.fetch_add(1, Ordering::Relaxed);

  if method.eq_ignore_ascii_case("GET") && (path == "/v1/models" || path == "/models") {
    let mut data: Vec<Value> = cfg
      .pools
      .iter()
      .filter(|p| p.enabled && !p.model_alias.trim().is_empty())
      .map(|p| {
        json!({
          "id": p.model_alias.trim(),
          "object": "model",
          "created": 1700000000,
          "owned_by": "diehao-local-gateway",
        })
      })
      .collect();
    if data.is_empty() {
      data.push(json!({
        "id": "default",
        "object": "model",
        "created": 1700000000,
        "owned_by": "diehao-local-gateway",
      }));
    }
    let _ = write_json_response(&mut stream, 200, &json!({ "object": "list", "data": data })).await;
    return;
  }

  if method.eq_ignore_ascii_case("POST")
    && (path == "/v1/chat/completions" || path == "/chat/completions")
  {
    let req_json: Value = match serde_json::from_slice(body) {
      Ok(v) => v,
      Err(err) => {
        let _ = write_json_response(
          &mut stream,
          400,
          &json!({ "error": { "message": format!("Invalid JSON body: {err}") } }),
        )
        .await;
        return;
      }
    };

    let model = req_json
      .get("model")
      .and_then(|v| v.as_str())
      .unwrap_or("default")
      .trim()
      .to_string();
    let stream_mode = req_json
      .get("stream")
      .and_then(|v| v.as_bool())
      .unwrap_or(false);
    let prompt = extract_prompt_from_openai_messages(&req_json);
    if prompt.is_empty() {
      let _ = write_json_response(
        &mut stream,
        400,
        &json!({ "error": { "message": "Empty messages prompt" } }),
      )
      .await;
      return;
    }

    match dispatch_gateway_chat(&app, &mgr, &cfg, &model, &prompt).await {
      Ok((used_model, reply_text)) => {
        if stream_mode {
          let _ = write_sse_chat_response(&mut stream, &used_model, &reply_text).await;
        } else {
          let resp = json!({
            "id": format!("chatcmpl-{}", uuid::Uuid::new_v4().simple()),
            "object": "chat.completion",
            "created": (now_ms() / 1000),
            "model": used_model,
            "choices": [{
              "index": 0,
              "message": { "role": "assistant", "content": reply_text },
              "finish_reason": "stop"
            }],
            "usage": { "prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0 }
          });
          let _ = write_json_response(&mut stream, 200, &resp).await;
        }
      }
      Err(err) => {
        set_last_error(Some(err.clone()));
        let _ = write_json_response(
          &mut stream,
          502,
          &json!({ "error": { "message": err, "type": "gateway_upstream_error" } }),
        )
        .await;
      }
    }
    return;
  }

  let _ = write_json_response(
    &mut stream,
    404,
    &json!({ "error": { "message": format!("Unsupported endpoint: {method} {path}") } }),
  )
  .await;
}

fn extract_prompt_from_openai_messages(req: &Value) -> String {
  let Some(msgs) = req.get("messages").and_then(|v| v.as_array()) else {
    return String::new();
  };
  let mut parts = Vec::new();
  for m in msgs {
    let role = m.get("role").and_then(|v| v.as_str()).unwrap_or("user");
    let content = match m.get("content") {
      Some(Value::String(s)) => s.clone(),
      Some(Value::Array(arr)) => arr
        .iter()
        .filter_map(|item| item.get("text").and_then(|t| t.as_str()))
        .collect::<Vec<_>>()
        .join("\n"),
      _ => String::new(),
    };
    let clean = content.trim();
    if clean.is_empty() {
      continue;
    }
    if msgs.len() == 1 && role == "user" {
      return clean.to_string();
    }
    parts.push(format!("[{role}]: {clean}"));
  }
  parts.join("\n\n")
}

fn parse_account_key(raw: &str) -> Option<AccountKey> {
  let (pid_raw, uuid_raw) = raw.split_once("::")?;
  let provider_id = ProviderId::parse(pid_raw)?;
  let uuid = uuid_raw.trim().to_string();
  if uuid.is_empty() {
    return None;
  }
  Some(AccountKey { provider_id, uuid })
}

async fn select_account_for_gateway(
  mgr: &Arc<SessionManager>,
  cfg: &LocalGatewayConfig,
  model: &str,
) -> Result<(String, AccountKey, String), String> {
  let snap = mgr.get_snapshot().await;
  let now = now_ms();
  let min_interval_ms = cfg.min_account_interval_secs.saturating_mul(1000);

  let matched_pool = cfg
    .pools
    .iter()
    .find(|p| p.enabled && p.model_alias.eq_ignore_ascii_case(model))
    .or_else(|| cfg.pools.iter().find(|p| p.enabled && !p.account_keys.is_empty()));

  if let Some(pool) = matched_pool {
    let keys: Vec<AccountKey> = pool
      .account_keys
      .iter()
      .filter_map(|k| parse_account_key(k))
      .collect();
    if !keys.is_empty() {
      let start_idx = match pool.strategy {
        GatewayRoutingStrategy::Failover => 0,
        GatewayRoutingStrategy::RoundRobin => {
          let mut map = rr_cursor_map().lock().unwrap_or_else(|e| e.into_inner());
          let cur = map.entry(pool.id.clone()).or_insert(0);
          let idx = *cur % keys.len();
          *cur = idx + 1;
          idx
        }
      };
      for offset in 0..keys.len() {
        let k = &keys[(start_idx + offset) % keys.len()];
        let k_str = format!("{}::{}", k.provider_id.as_str(), k.uuid);
        let in_cooldown = account_cooldown_map()
          .lock()
          .ok()
          .and_then(|m| m.get(&k_str).copied())
          .is_some_and(|until| until > now);
        if in_cooldown {
          continue;
        }
        if min_interval_ms > 0 {
          let last_used = account_last_used_map()
            .lock()
            .ok()
            .and_then(|m| m.get(&k_str).copied())
            .unwrap_or(0);
          if now.saturating_sub(last_used) < min_interval_ms {
            continue;
          }
        }
        if let Some(acc) = snap
          .accounts
          .iter()
          .find(|a| a.provider_id == k.provider_id && a.uuid == k.uuid)
        {
          if let Ok(mut m) = account_last_used_map().lock() {
            m.insert(k_str, now);
          }
          return Ok((pool.model_alias.clone(), k.clone(), acc.alias.clone()));
        }
      }
      return Err(format!("账号池「{}」内暂无可用账号（可能都在冷却或间隔限制中）", pool.name));
    }
  }

  let candidates: Vec<_> = snap
    .accounts
    .iter()
    .filter(|a| !a.provider_id.is_external())
    .collect();
  if candidates.is_empty() {
    return Err("当前没有任何可用账号，请先添加并登录账号".to_string());
  }
  let idx = GLOBAL_RR_INDEX.fetch_add(1, Ordering::Relaxed) % candidates.len();
  let acc = candidates[idx];
  Ok((
    model.to_string(),
    AccountKey {
      provider_id: acc.provider_id.clone(),
      uuid: acc.uuid.clone(),
    },
    acc.alias.clone(),
  ))
}

async fn send_and_wait_reply(
  app: &AppHandle,
  mgr: &Arc<SessionManager>,
  key: &AccountKey,
  prompt: &str,
  error_cooldown_secs: u64,
) -> Result<String, String> {
  let k_str = format!("{}::{}", key.provider_id.as_str(), key.uuid);
  if let Ok(mut m) = account_last_used_map().lock() {
    m.insert(k_str.clone(), now_ms());
  }

  let account_lock = account_inflight_lock(&k_str);
  let _account_guard = account_lock.lock().await;

  let snap_before = mgr.get_snapshot().await;
  let prev_ids: std::collections::HashSet<String> = snap_before
    .cue_direct_chats
    .iter()
    .find(|c| {
      c.provider_id
        .as_ref()
        .map(|p| p.as_str())
        .unwrap_or("cue")
        == key.provider_id.as_str()
        && c.account_uuid == key.uuid
    })
    .map(|c| c.messages.iter().map(|m| m.id.clone()).collect())
    .unwrap_or_default();

  let snap_after = match Box::pin(mgr.send_direct_message_with_options(
    app,
    key.provider_id.as_str(),
    &key.uuid,
    prompt,
    None,
    Some(false),
  ))
  .await
  {
    Ok(s) => s,
    Err(err) => {
      if let Ok(mut m) = account_cooldown_map().lock() {
        m.insert(k_str, now_ms() + error_cooldown_secs.saturating_mul(1000));
      }
      return Err(err);
    }
  };

  let msg_id = snap_after
    .cue_direct_chats
    .iter()
    .find(|c| {
      c.provider_id
        .as_ref()
        .map(|p| p.as_str())
        .unwrap_or("cue")
        == key.provider_id.as_str()
        && c.account_uuid == key.uuid
    })
    .and_then(|c| {
      c.messages
        .iter()
        .rev()
        .find(|m| m.role != "user" && !prev_ids.contains(&m.id))
        .or_else(|| c.messages.iter().rev().find(|m| m.role != "user"))
        .map(|m| m.id.clone())
    })
    .ok_or_else(|| "消息已提交但未生成回复记录".to_string())?;

  let deadline = tokio::time::Instant::now() + Duration::from_secs(120);
  loop {
    let snap = mgr.get_snapshot().await;
    if let Some(msg) = snap
      .cue_direct_chats
      .iter()
      .find(|c| {
        c.provider_id
          .as_ref()
          .map(|p| p.as_str())
          .unwrap_or("cue")
          == key.provider_id.as_str()
          && c.account_uuid == key.uuid
      })
      .and_then(|c| c.messages.iter().find(|m| m.id == msg_id))
    {
      match msg.status {
        GroupReplyStatus::Done => return Ok(msg.content.clone()),
        GroupReplyStatus::Error => {
          let err = msg
            .error
            .clone()
            .unwrap_or_else(|| "网关上游返回错误".to_string());
          if let Ok(mut m) = account_cooldown_map().lock() {
            m.insert(k_str, now_ms() + error_cooldown_secs.saturating_mul(1000));
          }
          return Err(err);
        }
        GroupReplyStatus::NeedsAuth => {
          if let Ok(mut m) = account_cooldown_map().lock() {
            m.insert(k_str, now_ms() + error_cooldown_secs.saturating_mul(1000));
          }
          return Err(
            msg
              .error
              .clone()
              .unwrap_or_else(|| "账号需要重新登录认证".to_string()),
          );
        }
        GroupReplyStatus::WaitingApproval => {
          let _ = mgr
            .cancel_direct_message(app, key.provider_id.as_str(), &key.uuid, &msg_id)
            .await;
          if let Ok(mut m) = account_cooldown_map().lock() {
            m.insert(k_str, now_ms() + error_cooldown_secs.saturating_mul(1000));
          }
          return Err("账号请求需要人工审批，网关已中止并跳过".to_string());
        }
        _ => {}
      }
    }
    if tokio::time::Instant::now() >= deadline {
      let _ = mgr
        .cancel_direct_message(app, key.provider_id.as_str(), &key.uuid, &msg_id)
        .await;
      if let Ok(mut m) = account_cooldown_map().lock() {
        m.insert(k_str, now_ms() + error_cooldown_secs.saturating_mul(1000));
      }
      return Err("等待账号回复超时（120s）".to_string());
    }
    tokio::time::sleep(Duration::from_millis(350)).await;
  }
}

async fn dispatch_gateway_chat(
  app: &AppHandle,
  mgr: &Arc<SessionManager>,
  cfg: &LocalGatewayConfig,
  model: &str,
  prompt: &str,
) -> Result<(String, String), String> {
  let (used_model, key, _alias) = select_account_for_gateway(mgr, cfg, model).await?;
  let reply = send_and_wait_reply(app, mgr, &key, prompt, cfg.error_cooldown_secs).await?;
  Ok((used_model, reply))
}

const GATEWAY_CORS_HEADERS: &str = "Access-Control-Allow-Origin: *\r\n\
Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n\
Access-Control-Allow-Headers: Content-Type, Authorization, X-API-Key\r\n";

enum ChunkedParse {
  Complete(Vec<u8>),
  Incomplete,
  TooLarge,
  Invalid,
}

fn try_decode_chunked(raw: &[u8], max_bytes: usize) -> ChunkedParse {
  let mut out = Vec::new();
  let mut pos = 0usize;
  loop {
    let Some(rel_crlf) = raw[pos..].windows(2).position(|w| w == b"\r\n") else {
      return ChunkedParse::Incomplete;
    };
    let size_line = match std::str::from_utf8(&raw[pos..pos + rel_crlf]) {
      Ok(s) => s,
      Err(_) => return ChunkedParse::Invalid,
    };
    let size_hex = size_line.split(';').next().unwrap_or("").trim();
    let Ok(chunk_size) = usize::from_str_radix(size_hex, 16) else {
      return ChunkedParse::Invalid;
    };
    pos += rel_crlf + 2;
    if chunk_size == 0 {
      if raw.len() < pos + 2 {
        return ChunkedParse::Incomplete;
      }
      if &raw[pos..pos + 2] == b"\r\n" {
        return ChunkedParse::Complete(out);
      }
      if raw[pos..].windows(4).any(|w| w == b"\r\n\r\n") {
        return ChunkedParse::Complete(out);
      }
      return ChunkedParse::Incomplete;
    }
    if out.len().saturating_add(chunk_size) > max_bytes {
      return ChunkedParse::TooLarge;
    }
    if raw.len() < pos + chunk_size + 2 {
      return ChunkedParse::Incomplete;
    }
    if &raw[pos + chunk_size..pos + chunk_size + 2] != b"\r\n" {
      return ChunkedParse::Invalid;
    }
    out.extend_from_slice(&raw[pos..pos + chunk_size]);
    pos += chunk_size + 2;
  }
}

fn account_inflight_lock(account_key: &str) -> Arc<tokio::sync::Mutex<()>> {
  static ACCOUNT_LOCKS: OnceLock<StdMutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>> =
    OnceLock::new();
  let map = ACCOUNT_LOCKS.get_or_init(|| StdMutex::new(HashMap::new()));
  let mut guard = map.lock().unwrap_or_else(|e| e.into_inner());
  guard
    .entry(account_key.to_string())
    .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(())))
    .clone()
}

async fn write_json_response(
  stream: &mut TcpStream,
  status_code: u16,
  payload: &Value,
) -> std::io::Result<()> {
  let body = if status_code == 204 {
    Vec::new()
  } else {
    serde_json::to_vec(payload).unwrap_or_else(|_| b"{}".to_vec())
  };
  let status_text = match status_code {
    200 => "OK",
    204 => "No Content",
    400 => "Bad Request",
    401 => "Unauthorized",
    404 => "Not Found",
    413 => "Payload Too Large",
    502 => "Bad Gateway",
    _ => "OK",
  };
  let header = format!(
    "HTTP/1.1 {status_code} {status_text}\r\n\
     Content-Type: application/json; charset=utf-8\r\n\
     {GATEWAY_CORS_HEADERS}\
     Content-Length: {}\r\n\
     Connection: close\r\n\r\n",
    body.len()
  );
  stream.write_all(header.as_bytes()).await?;
  if status_code != 204 {
    stream.write_all(&body).await?;
  }
  stream.flush().await
}

async fn write_sse_chat_response(
  stream: &mut TcpStream,
  model: &str,
  content: &str,
) -> std::io::Result<()> {
  let id = format!("chatcmpl-{}", uuid::Uuid::new_v4().simple());
  let created = now_ms() / 1000;
  let chunk1 = json!({
    "id": id,
    "object": "chat.completion.chunk",
    "created": created,
    "model": model,
    "choices": [{ "index": 0, "delta": { "role": "assistant", "content": content }, "finish_reason": Value::Null }]
  });
  let chunk2 = json!({
    "id": id,
    "object": "chat.completion.chunk",
    "created": created,
    "model": model,
    "choices": [{ "index": 0, "delta": {}, "finish_reason": "stop" }]
  });
  let header = format!(
    "HTTP/1.1 200 OK\r\n\
     Content-Type: text/event-stream; charset=utf-8\r\n\
     Cache-Control: no-cache\r\n\
     {GATEWAY_CORS_HEADERS}\
     Connection: close\r\n\r\n"
  );
  stream.write_all(header.as_bytes()).await?;
  let body = format!("data: {chunk1}\n\ndata: {chunk2}\n\ndata: [DONE]\n\n");
  stream.write_all(body.as_bytes()).await?;
  stream.flush().await
}

#[tauri::command]
pub async fn get_local_gateway_status(app: AppHandle) -> Result<LocalGatewayStatus, String> {
  let mgr = app.state::<Arc<SessionManager>>().inner().clone();
  let cfg = {
    let mut locked = mgr.inner.lock().await;
    if locked.store.settings.local_gateway.api_key.trim().is_empty() {
      locked.store.settings.local_gateway.api_key = format!("sk-dh-{}", generate_bridge_token());
      let _ = locked.persist_metadata();
    }
    locked.store.settings.local_gateway.clone()
  };
  Ok(build_status(&cfg))
}

#[tauri::command]
pub async fn update_local_gateway_config(
  app: AppHandle,
  config: LocalGatewayConfig,
  regenerate_key: Option<bool>,
) -> Result<LocalGatewayStatus, String> {
  let mgr = app.state::<Arc<SessionManager>>().inner().clone();
  let next_cfg = {
    let mut locked = mgr.inner.lock().await;
    let mut cfg = config;
    if regenerate_key.unwrap_or(false) || cfg.api_key.trim().is_empty() {
      cfg.api_key = format!("sk-dh-{}", generate_bridge_token());
    }
    cfg.port = cfg.port.clamp(1024, 65535);
    cfg.min_account_interval_secs = cfg.min_account_interval_secs.min(600);
    cfg.error_cooldown_secs = cfg.error_cooldown_secs.clamp(5, 3600);
    locked.store.settings.local_gateway = cfg.clone();
    let _ = locked.persist_metadata();
    cfg
  };

  if next_cfg.enabled {
    start_if_enabled(app.clone(), Arc::clone(&mgr)).await;
  } else {
    stop_global();
  }
  Ok(build_status(&next_cfg))
}

#[tauri::command]
pub async fn test_local_gateway_pool(
  app: AppHandle,
  pool_id: String,
) -> Result<LocalGatewayPoolTestResult, String> {
  let mgr = app.state::<Arc<SessionManager>>().inner().clone();
  let started = std::time::Instant::now();
  let (pool_name, error_cooldown_secs, first_key, first_alias) = {
    let locked = mgr.inner.lock().await;
    let gw = &locked.store.settings.local_gateway;
    let pool = gw
      .pools
      .iter()
      .find(|p| p.id == pool_id)
      .ok_or_else(|| "未找到目标网关账号池".to_string())?;
    let mut found = None;
    for raw_k in &pool.account_keys {
      if let Some(ak) = parse_account_key(raw_k) {
        if let Some(acc) = locked
          .store
          .accounts
          .iter()
          .find(|a| a.provider_id == ak.provider_id && a.uuid == ak.uuid)
        {
          found = Some((ak, acc.alias.clone()));
          break;
        }
      }
    }
    let Some((ak, alias)) = found else {
      return Ok(LocalGatewayPoolTestResult {
        ok: false,
        account_label: None,
        reply_preview: None,
        latency_ms: started.elapsed().as_millis() as u64,
        error: Some("账号池中暂无有效账号".to_string()),
      });
    };
    (pool.name.clone(), gw.error_cooldown_secs, ak, alias)
  };

  match send_and_wait_reply(&app, &mgr, &first_key, "ping", error_cooldown_secs).await {
    Ok(reply) => {
      let preview: String = reply.chars().take(120).collect();
      Ok(LocalGatewayPoolTestResult {
        ok: true,
        account_label: Some(format!("{pool_name} · {first_alias}")),
        reply_preview: Some(preview),
        latency_ms: started.elapsed().as_millis() as u64,
        error: None,
      })
    }
    Err(err) => Ok(LocalGatewayPoolTestResult {
      ok: false,
      account_label: Some(format!("{pool_name} · {first_alias}")),
      reply_preview: None,
      latency_ms: started.elapsed().as_millis() as u64,
      error: Some(err),
    }),
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn chunked_decoder_handles_valid_incomplete_and_oversize() {
    let raw = b"4\r\nWiki\r\n5\r\npedia\r\n0\r\n\r\n";
    match try_decode_chunked(raw, 1024) {
      ChunkedParse::Complete(data) => assert_eq!(data, b"Wikipedia"),
      _ => panic!("expected complete chunked body"),
    }

    assert!(matches!(try_decode_chunked(b"4\r\nWi", 1024), ChunkedParse::Incomplete));
    assert!(matches!(try_decode_chunked(raw, 5), ChunkedParse::TooLarge));
    assert!(matches!(try_decode_chunked(b"zz\r\n", 1024), ChunkedParse::Invalid));
  }
}
