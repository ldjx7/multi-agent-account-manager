pub mod batch_import;
pub mod cdp_client;
pub mod fp_browser;
pub mod group_scheduler;
pub mod group_tasks;
pub mod local_gateway;
pub mod remote_control;
pub mod store;
pub mod studio;

use crate::session_manager::SessionManager;
use serde::Serialize;
use std::sync::Arc;
use tauri::AppHandle;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProLicenseStatus {
  pub active: bool,
  pub plan: String,
  pub source: String,
}

#[tauri::command]
async fn get_pro_license_status() -> Result<ProLicenseStatus, String> {
  Ok(ProLicenseStatus {
    active: true,
    plan: "local-custom".to_string(),
    source: "local".to_string(),
  })
}

#[tauri::command]
async fn activate_pro_license(_code: Option<String>) -> Result<ProLicenseStatus, String> {
  get_pro_license_status().await
}

#[tauri::command]
async fn clear_pro_license() -> Result<ProLicenseStatus, String> {
  get_pro_license_status().await
}

#[tauri::command]
async fn sync_pro_license_from_account() -> Result<ProLicenseStatus, String> {
  get_pro_license_status().await
}

fn dispatch_base_commands(invoke: tauri::ipc::Invoke<tauri::Wry>) -> bool {
  let handler: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
    activate_pro_license,
    clear_pro_license,
    get_pro_license_status,
    sync_pro_license_from_account,
    local_gateway::get_local_gateway_status,
    local_gateway::update_local_gateway_config,
    local_gateway::test_local_gateway_pool,
    group_tasks::upsert_group_task_card,
    group_tasks::update_group_task_card_status,
    group_tasks::delete_group_task_card,
    group_tasks::save_task_as_relay_template,
    group_tasks::save_group_relay_template,
    group_tasks::delete_group_relay_template,
    group_tasks::update_group_automation,
    group_tasks::trigger_group_daily_report,
    fp_browser::get_fp_browser_state,
    fp_browser::download_fp_browser_kernel,
    fp_browser::pick_fp_browser_kernel_binary,
    fp_browser::save_fp_browser_kernel_path,
    fp_browser::upsert_social_profile,
    fp_browser::delete_social_profile,
    fp_browser::launch_social_profile,
    fp_browser::stop_social_profile,
    fp_browser::stop_all_social_profiles,
    cdp_client::get_slot_cdp_status,
    cdp_client::extract_slot_all_cookies,
    cdp_client::eval_slot_translate_inject,
    studio::commands::studio_bootstrap,
    studio::commands::studio_create_project,
    studio::commands::studio_save_project,
    studio::commands::studio_delete_project,
    studio::commands::studio_start_run,
    studio::commands::studio_cancel_run,
  ];
  handler(invoke)
}

pub fn register_plugins(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
  let plugin = tauri::plugin::Builder::<tauri::Wry, ()>::new("pro")
    .invoke_handler(|invoke| {
      if invoke.message.command() == "batch_import_accounts" {
        batch_import::handle_invoke(invoke);
        true
      } else {
        dispatch_base_commands(invoke)
      }
    })
    .build();
  builder.plugin(plugin)
}

pub async fn start_background_services(app: AppHandle, mgr: Arc<SessionManager>) {
  local_gateway::start_if_enabled(app.clone(), Arc::clone(&mgr)).await;
  group_scheduler::spawn_scheduler(app, mgr);
}

pub fn on_app_exit() {
  local_gateway::stop_global();
  fp_browser::stop_all_global();
  group_scheduler::stop_scheduler();
}
