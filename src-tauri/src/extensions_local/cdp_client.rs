use super::fp_browser::get_running_cdp_port;
use futures_util::{SinkExt, StreamExt};
use serde::Serialize;
use serde_json::{json, Value};
use tokio_tungstenite::tungstenite::Message;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CdpTargetInfo {
  pub id: String,
  pub title: String,
  pub url: String,
  #[serde(rename = "type")]
  pub target_type: String,
  pub web_socket_debugger_url: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SlotCdpStatus {
  pub running: bool,
  pub cdp_port: Option<u16>,
  pub targets: Vec<CdpTargetInfo>,
}

async fn fetch_cdp_targets(port: u16) -> Result<Vec<CdpTargetInfo>, String> {
  let client = crate::platform::new_reqwest_client_builder()
    .no_proxy()
    .timeout(std::time::Duration::from_secs(5))
    .build()
    .map_err(|e| format!("创建 CDP 客户端失败: {e}"))?;
  let url = format!("http://127.0.0.1:{port}/json/list");
  let resp = client
    .get(&url)
    .send()
    .await
    .map_err(|e| format!("连接 CDP 端口 {port} 失败: {e}"))?;
  let items: Vec<Value> = resp
    .json()
    .await
    .map_err(|e| format!("解析 CDP 目标列表失败: {e}"))?;
  let mut out = Vec::new();
  for item in items {
    let target_type = item
      .get("type")
      .and_then(|v| v.as_str())
      .unwrap_or("")
      .to_string();
    if target_type != "page" {
      continue;
    }
    out.push(CdpTargetInfo {
      id: item.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string(),
      title: item.get("title").and_then(|v| v.as_str()).unwrap_or("").to_string(),
      url: item.get("url").and_then(|v| v.as_str()).unwrap_or("").to_string(),
      target_type,
      web_socket_debugger_url: item
        .get("webSocketDebuggerUrl")
        .and_then(|v| v.as_str())
        .map(ToString::to_string),
    });
  }
  Ok(out)
}

async fn send_cdp_command(ws_url: &str, method: &str, params: Value) -> Result<Value, String> {
  let (mut ws, _) = tokio_tungstenite::connect_async(ws_url)
    .await
    .map_err(|e| format!("连接 CDP WebSocket 失败: {e}"))?;
  let req = json!({
    "id": 1,
    "method": method,
    "params": params,
  });
  ws.send(Message::Text(req.to_string().into()))
    .await
    .map_err(|e| format!("发送 CDP 指令失败: {e}"))?;

  let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(10);
  while tokio::time::Instant::now() < deadline {
    let next = tokio::time::timeout(std::time::Duration::from_secs(3), ws.next()).await;
    let Ok(Some(Ok(msg))) = next else {
      break;
    };
    if let Message::Text(txt) = msg {
      if let Ok(val) = serde_json::from_str::<Value>(&txt) {
        if val.get("id").and_then(|v| v.as_u64()) == Some(1) {
          if let Some(err) = val.get("error") {
            return Err(format!("CDP 返回错误: {err}"));
          }
          return Ok(val.get("result").cloned().unwrap_or(Value::Null));
        }
      }
    }
  }
  Err("等待 CDP 响应超时".to_string())
}

#[tauri::command]
pub async fn get_slot_cdp_status(profile_id: String) -> Result<SlotCdpStatus, String> {
  let Some(port) = get_running_cdp_port(&profile_id) else {
    return Ok(SlotCdpStatus {
      running: false,
      cdp_port: None,
      targets: Vec::new(),
    });
  };
  let targets = fetch_cdp_targets(port).await?;
  Ok(SlotCdpStatus {
    running: true,
    cdp_port: Some(port),
    targets,
  })
}

#[tauri::command]
pub async fn extract_slot_all_cookies(profile_id: String) -> Result<Value, String> {
  let port = get_running_cdp_port(&profile_id)
    .ok_or_else(|| "目标指纹环境未运行，请先启动浏览器".to_string())?;
  let targets = fetch_cdp_targets(port).await?;
  let ws_url = targets
    .into_iter()
    .find_map(|t| t.web_socket_debugger_url)
    .ok_or_else(|| "未找到可调试的页面标签".to_string())?;
  let res = send_cdp_command(&ws_url, "Network.getAllCookies", json!({})).await?;
  Ok(res.get("cookies").cloned().unwrap_or_else(|| json!([])))
}

#[tauri::command]
pub async fn eval_slot_translate_inject(
  profile_id: String,
  target_lang: Option<String>,
) -> Result<String, String> {
  let port = get_running_cdp_port(&profile_id)
    .ok_or_else(|| "目标指纹环境未运行，请先启动浏览器".to_string())?;
  let targets = fetch_cdp_targets(port).await?;
  let ws_url = targets
    .into_iter()
    .find_map(|t| t.web_socket_debugger_url)
    .ok_or_else(|| "未找到可调试的页面标签".to_string())?;
  let lang = target_lang
    .as_deref()
    .map(str::trim)
    .filter(|s| !s.is_empty())
    .unwrap_or("zh-CN");
  let badge_text_json = serde_json::to_string(&format!("Moltskin CDP 已连接 ({lang})"))
    .unwrap_or_else(|_| "\"Moltskin CDP\"".to_string());
  let script = format!(
    r#"(() => {{
      const existing = document.getElementById('__maam_fp_translate_badge__');
      if (existing) existing.remove();
      const badge = document.createElement('div');
      badge.id = '__maam_fp_translate_badge__';
      badge.textContent = {badge_text_json};
      badge.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:2147483647;padding:6px 12px;border-radius:999px;background:#2563eb;color:#fff;font:12px/1.2 sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.22);cursor:pointer;';
      badge.onclick = () => badge.remove();
      document.body && document.body.appendChild(badge);
      return document.title || location.href;
    }})()"#
  );
  let res = send_cdp_command(
    &ws_url,
    "Runtime.evaluate",
    json!({ "expression": script, "returnByValue": true }),
  )
  .await?;
  Ok(
    res
      .pointer("/result/value")
      .and_then(|v| v.as_str())
      .unwrap_or("ok")
      .to_string(),
  )
}
