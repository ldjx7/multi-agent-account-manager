use crate::extensions::InboundRemoteToolCall;
use crate::self_hosted_sync::SelfHostedRealtimeRuntime;
use crate::storage::{ComputerUseSettings, WebDavConfig};
use std::sync::Arc;
use tauri::AppHandle;

pub fn is_official_sync_server(_sync_url: &str) -> bool {
  true
}

pub async fn verify_access(_app: &AppHandle, _sync_url: &str) -> Result<(), String> {
  Ok(())
}

pub fn spawn_inbound_tool_call(
  _app: AppHandle,
  _webdav: WebDavConfig,
  _rt: Arc<SelfHostedRealtimeRuntime>,
  _cu_settings: ComputerUseSettings,
  _local_dev_id: String,
  _call: InboundRemoteToolCall,
) {
  // Remote inbound execution handled by local self-hosted policy
}
