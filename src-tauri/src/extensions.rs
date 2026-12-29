#[cfg(all(has_local_extensions, desktop))]
#[path = "extensions_local/mod.rs"]
mod local;

#[cfg_attr(not(all(has_local_extensions, desktop)), allow(dead_code))]
pub struct InboundRemoteToolCall {
  pub call_id: String,
  pub source_device_id: String,
  pub tool: String,
  pub args: serde_json::Value,
  pub approved_by_user: bool,
}

pub fn is_remote_control_sync_allowed(sync_url: &str) -> bool {
  #[cfg(all(has_local_extensions, desktop))]
  {
    local::remote_control::is_official_sync_server(sync_url)
  }
  #[cfg(not(all(has_local_extensions, desktop)))]
  {
    let _ = sync_url;
    false
  }
}

pub async fn verify_remote_control_sync_access(
  app: &tauri::AppHandle,
  sync_url: &str,
) -> Result<(), String> {
  #[cfg(all(has_local_extensions, desktop))]
  {
    local::remote_control::verify_access(app, sync_url).await
  }
  #[cfg(not(all(has_local_extensions, desktop)))]
  {
    let _ = (app, sync_url);
    Err("当前同步服务暂不支持远程指令控制电脑，仅支持同步账号、Cookie、代理池与聊天记录".to_string())
  }
}

#[cfg_attr(not(all(has_local_extensions, desktop)), allow(dead_code))]
pub fn spawn_inbound_remote_tool_call(
  app: tauri::AppHandle,
  webdav: crate::storage::WebDavConfig,
  rt: std::sync::Arc<crate::self_hosted_sync::SelfHostedRealtimeRuntime>,
  cu_settings: crate::storage::ComputerUseSettings,
  local_dev_id: String,
  call: InboundRemoteToolCall,
) {
  #[cfg(all(has_local_extensions, desktop))]
  {
    local::remote_control::spawn_inbound_tool_call(app, webdav, rt, cu_settings, local_dev_id, call);
  }
  #[cfg(not(all(has_local_extensions, desktop)))]
  {
    let _ = (app, webdav, rt, cu_settings, local_dev_id, call);
  }
}

pub async fn is_group_automation_available(app: &tauri::AppHandle) -> bool {
  #[cfg(all(has_local_extensions, desktop))]
  {
    local::group_tasks::is_group_automation_allowed(app).await
  }
  #[cfg(not(all(has_local_extensions, desktop)))]
  {
    let _ = app;
    false
  }
}

pub async fn start_pro_background_services(
  app: tauri::AppHandle,
  mgr: std::sync::Arc<crate::session_manager::SessionManager>,
) {
  #[cfg(all(has_local_extensions, desktop))]
  {
    local::start_background_services(app, mgr).await;
  }
  #[cfg(not(all(has_local_extensions, desktop)))]
  {
    let _ = (app, mgr);
  }
}

pub fn clean_task_card_title(raw: &str) -> String {
  #[cfg(all(has_local_extensions, desktop))]
  {
    local::group_tasks::clean_task_card_title(raw)
  }
  #[cfg(not(all(has_local_extensions, desktop)))]
  {
    let _ = raw;
    String::new()
  }
}

pub fn extract_deliverables_from_reply(
  content: &str,
  media: &[crate::storage::GroupMediaAttachment],
  owner: Option<&crate::storage::AccountKey>,
  owner_name: &str,
  now_ms: u64,
) -> Vec<crate::storage::TaskDeliverable> {
  #[cfg(all(has_local_extensions, desktop))]
  {
    local::group_tasks::extract_deliverables_from_reply(content, media, owner, owner_name, now_ms)
  }
  #[cfg(not(all(has_local_extensions, desktop)))]
  {
    let _ = (content, media, owner, owner_name, now_ms);
    Vec::new()
  }
}

pub fn is_studio_manual_approval(approval_id: &str, session_id: Option<&str>) -> bool {
  #[cfg(all(has_local_extensions, desktop))]
  {
    local::studio::is_manual_approval(approval_id, session_id)
  }
  #[cfg(not(all(has_local_extensions, desktop)))]
  {
    let _ = (approval_id, session_id);
    false
  }
}

pub fn register_plugins(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
  #[cfg(all(has_local_extensions, desktop))]
  {
    local::register_plugins(builder)
  }
  #[cfg(not(all(has_local_extensions, desktop)))]
  {
    builder
  }
}

pub async fn sync_restored_local_gateway(
  app: tauri::AppHandle,
  mgr: std::sync::Arc<crate::session_manager::SessionManager>,
  enabled: bool,
) {
  #[cfg(all(has_local_extensions, desktop))]
  {
    if enabled {
      local::local_gateway::start_if_enabled(app, mgr).await;
    } else {
      local::local_gateway::stop_global();
    }
  }
  #[cfg(not(all(has_local_extensions, desktop)))]
  {
    let _ = (app, mgr, enabled);
  }
}

pub async fn execute_studio_mcp_tool(
  app: &tauri::AppHandle,
  mgr: &std::sync::Arc<crate::session_manager::SessionManager>,
  tool_name: &str,
  args: &serde_json::Value,
) -> Result<serde_json::Value, String> {
  #[cfg(all(has_local_extensions, desktop))]
  {
    local::studio::commands::execute_studio_tool(app, mgr, tool_name, args).await
  }
  #[cfg(not(all(has_local_extensions, desktop)))]
  {
    let _ = (app, mgr, tool_name, args);
    Err("当前版本未启用创意工作台扩展".to_string())
  }
}

pub fn on_app_exit() {
  #[cfg(all(has_local_extensions, desktop))]
  local::on_app_exit();
}
