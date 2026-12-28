use crate::session_manager::{
  BatchImportAccountItem, BatchImportAccountRowResult, BatchImportAccountsResult, SessionManager,
};
use serde::Deserialize;
use std::sync::Arc;
use tauri::{AppHandle, Manager};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BatchImportArgs {
  provider_id: String,
  items: Vec<BatchImportAccountItem>,
  proxy_url: Option<String>,
  timezone: Option<String>,
  proxy_pool_id: Option<String>,
  proxy_pool_node_id: Option<String>,
  distribute_pool_nodes: Option<bool>,
  proxy_via_relay: Option<bool>,
  proxy_relay_url: Option<String>,
  proxy_skip_system_proxy: Option<bool>,
}

pub fn handle_invoke(invoke: tauri::ipc::Invoke<tauri::Wry>) {
  let app = invoke.message.webview().app_handle().clone();
  let args: BatchImportArgs = match invoke.message.payload() {
    tauri::ipc::InvokeBody::Json(val) => match serde_json::from_value(val.clone()) {
      Ok(a) => a,
      Err(err) => {
        invoke.resolver.reject(format!("批量导入参数解析失败: {err}"));
        return;
      }
    },
    _ => {
      invoke.resolver.reject("批量导入参数格式无效");
      return;
    }
  };
  let resolver = invoke.resolver;
  tauri::async_runtime::spawn(async move {
    match batch_import_accounts_impl(app, args).await {
      Ok(res) => resolver.resolve(res),
      Err(err) => resolver.reject(err),
    }
  });
}

async fn batch_import_accounts_impl(
  app: AppHandle,
  args: BatchImportArgs,
) -> Result<BatchImportAccountsResult, String> {
  let mgr = app.state::<Arc<SessionManager>>().inner().clone();
  let distribute = args.distribute_pool_nodes.unwrap_or(false);
  let pool_id_clean = args
    .proxy_pool_id
    .as_deref()
    .map(str::trim)
    .filter(|s| !s.is_empty())
    .map(ToString::to_string);

  if !distribute || pool_id_clean.is_none() {
    return mgr
      .batch_import_accounts(
        &app,
        &args.provider_id,
        args.items,
        args.proxy_url.as_deref(),
        args.timezone.as_deref(),
        args.proxy_pool_id.as_deref(),
        args.proxy_pool_node_id.as_deref(),
        args.proxy_via_relay,
        args.proxy_relay_url.as_deref(),
        args.proxy_skip_system_proxy,
      )
      .await;
  }

  if args.items.is_empty() {
    return Err("请先提供至少 1 个待导入账号".to_string());
  }
  if args.items.len() > 100 {
    return Err("单次批量导入最多支持 100 个账号".to_string());
  }

  let pool_id_str = pool_id_clean.as_deref().unwrap_or("");
  let node_ids: Vec<String> = {
    let locked = mgr.inner.lock().await;
    locked
      .store
      .proxy_pools
      .iter()
      .find(|p| p.id == pool_id_str)
      .map(|p| {
        let mut ids: Vec<String> = p
          .subscription_nodes
          .iter()
          .filter(|n| n.enabled)
          .map(|n| n.id.clone())
          .collect();
        for raw in &p.proxies {
          let trimmed = raw.trim();
          if !trimmed.is_empty() {
            ids.push(format!("manual:{trimmed}"));
          }
        }
        ids
      })
      .unwrap_or_default()
  };

  if node_ids.is_empty() {
    return mgr
      .batch_import_accounts(
        &app,
        &args.provider_id,
        args.items,
        args.proxy_url.as_deref(),
        args.timezone.as_deref(),
        args.proxy_pool_id.as_deref(),
        args.proxy_pool_node_id.as_deref(),
        args.proxy_via_relay,
        args.proxy_relay_url.as_deref(),
        args.proxy_skip_system_proxy,
      )
      .await;
  }

  let total = args.items.len();
  let mut succeeded = 0usize;
  let mut failed = 0usize;
  let mut results = Vec::with_capacity(total);

  for (idx, item) in args.items.into_iter().enumerate() {
    let alias = if item.alias.trim().is_empty() {
      format!("批量导入 {}", idx + 1)
    } else {
      item.alias.trim().to_string()
    };
    let raw_ck = item.raw_cookies.trim().to_string();
    if raw_ck.is_empty() {
      failed += 1;
      results.push(BatchImportAccountRowResult {
        index: idx,
        alias,
        uuid: None,
        ok: false,
        error: Some("Cookie 内容为空".to_string()),
      });
      continue;
    }

    let chosen_node_id = Some(node_ids[idx % node_ids.len()].as_str());
    match mgr
      .add_account_inner_with_relay(
        &app,
        &args.provider_id,
        &alias,
        args.proxy_url.as_deref(),
        args.timezone.as_deref(),
        Some(&raw_ck),
        Some(pool_id_str),
        chosen_node_id,
        args.proxy_via_relay,
        args.proxy_relay_url.as_deref(),
        args.proxy_skip_system_proxy,
        false,
      )
      .await
    {
      Ok((_, key, created_alias, _)) => {
        succeeded += 1;
        results.push(BatchImportAccountRowResult {
          index: idx,
          alias: created_alias,
          uuid: Some(key.uuid),
          ok: true,
          error: None,
        });
      }
      Err(err) => {
        failed += 1;
        results.push(BatchImportAccountRowResult {
          index: idx,
          alias,
          uuid: None,
          ok: false,
          error: Some(err),
        });
      }
    }
  }

  let snapshot = mgr.get_snapshot().await;
  Ok(BatchImportAccountsResult {
    total,
    succeeded,
    failed,
    results,
    snapshot,
  })
}
