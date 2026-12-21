use crate::platform::{parse_imported_cookies_with_stats, ImportedCookieParseStats};
use crate::providers::{resolve_provider, ProviderId};
use crate::session_manager::SessionManager;
use crate::storage::{
  normalize_uuid, AccountKey, AccountRecord, AuthState, LocalMcpServerConfig, ProxyPool,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::sync::Arc;
use tauri::AppHandle;
use url::Url;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyPoolMetaSummary {
  pub id: String,
  pub name: String,
  pub kind: String,
  pub timezone: Option<String>,
  pub proxy_count: usize,
  pub subscription_node_count: usize,
  pub has_subscription: bool,
  pub dynamic_rotating: bool,
  pub bypass_tun: bool,
  pub updated_at_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountMetaSummary {
  pub uuid: String,
  pub provider_id: String,
  pub alias: String,
  pub proxy_pool_id: Option<String>,
  pub timezone: Option<String>,
  pub auth_state: AuthState,
  pub cookie_expires_at_ms: Option<u64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportAccountApiRequest {
  #[serde(default)]
  pub uuid: Option<String>,
  pub provider_id: String,
  #[serde(default)]
  pub alias: Option<String>,
  #[serde(default)]
  pub proxy_pool_id: Option<String>,
  #[serde(default)]
  pub proxy_pool_node_id: Option<String>,
  #[serde(default)]
  pub timezone: Option<String>,
  pub raw_cookies: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportAccountApiResponse {
  pub ok: bool,
  pub uuid: String,
  pub provider_id: String,
  pub alias: String,
  pub created: bool,
  pub auth_state: AuthState,
  pub cookie_expires_at_ms: Option<u64>,
  pub accepted_count: usize,
  pub skipped_count: usize,
  pub expired_count: usize,
  pub invalid_count: usize,
  pub domains: Vec<String>,
  pub skipped_domains: Vec<String>,
  pub cookie_store_awaited: bool,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub note: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum ImportTarget {
  Create,
  Update {
    uuid: String,
    existing_proxy_pool_id: Option<String>,
  },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ImportPlan {
  pub provider_id: ProviderId,
  pub target: ImportTarget,
  pub cookie_stats: ImportedCookieParseStats,
}

pub(crate) fn env_flag_enabled(name: &str) -> bool {
  std::env::var(name)
    .ok()
    .is_some_and(|v| matches!(v.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes" | "on"))
}

pub(crate) fn is_account_api_enabled(cfg: &LocalMcpServerConfig) -> bool {
  cfg.account_api_enabled || env_flag_enabled("DIEHAO_ENABLE_ACCOUNT_API")
}

pub(crate) fn parse_request_target(req_line: &str) -> Option<(&str, &str, Option<&str>)> {
  let mut parts = req_line.split_whitespace();
  let method = parts.next()?;
  let target = parts.next()?;
  let _version = parts.next()?;
  let (path, query) = match target.split_once('?') {
    Some((p, q)) => (p, Some(q)),
    None => (target, None),
  };
  Some((method, path, query))
}

pub(crate) fn is_loopback_host(host: Option<&str>) -> bool {
  let Some(raw) = host.map(str::trim).filter(|s| !s.is_empty()) else {
    return false;
  };
  if raw.contains('@') || raw.contains('/') || raw.chars().any(char::is_whitespace) {
    return false;
  }
  let (hostname, port_opt) = if let Some(rest) = raw.strip_prefix('[') {
    let Some((inner, after)) = rest.split_once(']') else {
      return false;
    };
    let port = if after.is_empty() {
      None
    } else if let Some(p) = after.strip_prefix(':') {
      Some(p)
    } else {
      return false;
    };
    (inner, port)
  } else {
    match raw.rsplit_once(':') {
      Some((h, p)) => (h, Some(p)),
      None => (raw, None),
    }
  };
  if let Some(port) = port_opt {
    if port.parse::<u16>().ok().is_none_or(|p| p == 0) {
      return false;
    }
  }
  matches!(
    hostname.to_ascii_lowercase().as_str(),
    "127.0.0.1" | "localhost" | "::1"
  )
}

pub(crate) fn proxy_pool_to_meta_summary(pool: &ProxyPool) -> ProxyPoolMetaSummary {
  let proxy_count = pool.proxies.len();
  let subscription_node_count = pool.subscription_nodes.len();
  let has_subscription = pool
    .subscription_url
    .as_deref()
    .is_some_and(|s| !s.trim().is_empty());
  let kind = if has_subscription && proxy_count > 0 {
    "mixed"
  } else if has_subscription {
    "subscription"
  } else if pool.dynamic_rotating {
    "dynamic"
  } else {
    "static"
  };
  ProxyPoolMetaSummary {
    id: pool.id.clone(),
    name: pool.name.clone(),
    kind: kind.to_string(),
    timezone: pool.timezone.clone(),
    proxy_count,
    subscription_node_count,
    has_subscription,
    dynamic_rotating: pool.dynamic_rotating,
    bypass_tun: pool.bypass_tun,
    updated_at_ms: pool.updated_at_ms,
  }
}

pub(crate) fn account_to_meta_summary(acc: &AccountRecord) -> AccountMetaSummary {
  AccountMetaSummary {
    uuid: acc.uuid.clone(),
    provider_id: acc.provider_id.as_str().to_string(),
    alias: acc.alias.clone(),
    proxy_pool_id: acc.proxy_pool_id.clone(),
    timezone: acc.timezone.clone(),
    auth_state: acc.auth_state,
    cookie_expires_at_ms: acc.cookie_expires_at_ms,
  }
}

fn json_error(status: &'static str, code: &str, message: &str) -> (&'static str, String) {
  (
    status,
    json!({
      "ok": false,
      "error": code,
      "message": message,
    })
    .to_string(),
  )
}

fn now_unix_secs() -> i64 {
  std::time::SystemTime::now()
    .duration_since(std::time::UNIX_EPOCH)
    .map(|d| d.as_secs() as i64)
    .unwrap_or(0)
}

pub(crate) async fn plan_account_import(
  mgr: &Arc<SessionManager>,
  req: &ImportAccountApiRequest,
) -> Result<ImportPlan, (&'static str, String)> {
  let provider_id = ProviderId::parse(&req.provider_id)
    .ok_or_else(|| ("400 Bad Request", "无效的服务标识".to_string()))?;
  let spec = resolve_provider(&provider_id)
    .ok_or_else(|| ("400 Bad Request", "未找到对应的服务配置".to_string()))?;
  if !spec.info.enabled {
    return Err(("400 Bad Request", "该服务尚未开放应用内嵌".to_string()));
  }
  if let Some(raw_tz) = req.timezone.as_deref() {
    crate::platform::parse_account_timezone(raw_tz)
      .map_err(|e| ("400 Bad Request", e))?;
  }
  let raw_cookies = req.raw_cookies.trim();
  if raw_cookies.is_empty() {
    return Err(("400 Bad Request", "rawCookies 不能为空".to_string()));
  }
  let entry_url = Url::parse(&spec.info.entry_url)
    .map_err(|_| ("500 Internal Server Error", "服务入口地址无效".to_string()))?;
  let default_host = entry_url
    .host_str()
    .ok_or_else(|| ("500 Internal Server Error", "服务入口域名无效".to_string()))?;
  let cookie_hosts = spec.cookie_hosts();
  let parsed = parse_imported_cookies_with_stats(
    raw_cookies,
    default_host,
    &cookie_hosts,
    now_unix_secs(),
  )
  .map_err(|e| ("400 Bad Request", e))?;

  let clean_pool_id = req
    .proxy_pool_id
    .as_deref()
    .map(str::trim)
    .filter(|s| !s.is_empty());
  let clean_uuid = match req
    .uuid
    .as_deref()
    .map(str::trim)
    .filter(|s| !s.is_empty())
  {
    Some(raw) => Some(
      normalize_uuid(raw)
        .ok_or_else(|| ("400 Bad Request", "无效的账号 UUID".to_string()))?,
    ),
    None => None,
  };

  let target = {
    let locked = mgr.inner.lock().await;
    if !locked.conflicts.is_empty() {
      return Err(("409 Conflict", "存在 UUID 归属冲突，请先完成裁决".to_string()));
    }
    if let Some(pid) = clean_pool_id {
      if !locked.store.proxy_pools.iter().any(|p| p.id == pid) {
        return Err(("400 Bad Request", "所选代理池不存在".to_string()));
      }
    }
    if let Some(uuid) = clean_uuid {
      let key = AccountKey {
        provider_id: provider_id.clone(),
        uuid: uuid.clone(),
      };
      if locked.store.pending_cleanup.contains(&key) {
        return Err(("409 Conflict", "该账号正在清理缓存，请稍后再试".to_string()));
      }
      let existing = locked
        .store
        .accounts
        .iter()
        .find(|a| a.provider_id == provider_id && a.uuid == uuid)
        .ok_or_else(|| ("404 Not Found", "未找到对应的账号记录".to_string()))?;
      ImportTarget::Update {
        uuid,
        existing_proxy_pool_id: existing.proxy_pool_id.clone(),
      }
    } else {
      ImportTarget::Create
    }
  };

  Ok(ImportPlan {
    provider_id,
    target,
    cookie_stats: parsed.stats,
  })
}

async fn handle_list_proxy_pools(mgr: &Arc<SessionManager>) -> (&'static str, String) {
  let pools: Vec<ProxyPoolMetaSummary> = {
    let locked = mgr.inner.lock().await;
    locked
      .store
      .proxy_pools
      .iter()
      .map(proxy_pool_to_meta_summary)
      .collect()
  };
  ("200 OK", json!({ "proxyPools": pools }).to_string())
}

async fn handle_list_accounts(
  mgr: &Arc<SessionManager>,
  query: Option<&str>,
) -> (&'static str, String) {
  let provider_filter = if let Some(q) = query.filter(|s| !s.is_empty()) {
    let mut found = None;
    for (k, v) in url::form_urlencoded::parse(q.as_bytes()) {
      if k == "providerId" || k == "provider_id" {
        let trimmed = v.trim();
        if !trimmed.is_empty() {
          match ProviderId::parse(trimmed) {
            Some(pid) => found = Some(pid),
            None => return json_error("400 Bad Request", "invalid_provider", "无效的服务标识"),
          }
        }
      }
    }
    found
  } else {
    None
  };

  let accounts: Vec<AccountMetaSummary> = {
    let locked = mgr.inner.lock().await;
    locked
      .store
      .accounts
      .iter()
      .filter(|a| provider_filter.as_ref().is_none_or(|p| &a.provider_id == p))
      .map(account_to_meta_summary)
      .collect()
  };
  ("200 OK", json!({ "accounts": accounts }).to_string())
}

async fn handle_import_account(
  mgr: &Arc<SessionManager>,
  app: Option<&AppHandle>,
  body: &[u8],
) -> (&'static str, String) {
  let req: ImportAccountApiRequest = match serde_json::from_slice(body) {
    Ok(v) => v,
    Err(_) => return json_error("400 Bad Request", "invalid_json", "请求体不是有效的 JSON"),
  };

  let plan = match plan_account_import(mgr, &req).await {
    Ok(p) => p,
    Err((status, msg)) => return json_error(status, "import_validation_failed", &msg),
  };

  let Some(app) = app else {
    return json_error(
      "503 Service Unavailable",
      "runtime_unavailable",
      "当前运行环境不支持写入 WebView Cookie 存储",
    );
  };

  let cookie_store_awaited = cfg!(target_os = "macos");
  let note = if cfg!(target_os = "macos") {
    Some(
      "已等待 macOS WKHTTPCookieStore setCookie 回调完成；WebKit 落盘 Cookies.binarycookies 仍为异步过程，且 cookieWithProperties 单条跳过暂未单独计数。"
        .to_string(),
    )
  } else {
    None
  };

  let (status, key, created) = match plan.target {
    ImportTarget::Create => {
      let res = mgr
        .add_account_inner(
          app,
          plan.provider_id.as_str(),
          req.alias.as_deref().unwrap_or(""),
          None,
          req.timezone.as_deref(),
          Some(&req.raw_cookies),
          req.proxy_pool_id.as_deref(),
          req.proxy_pool_node_id.as_deref(),
          None,
          false,
        )
        .await;
      match res {
        Ok((_, created_key, _, _)) => {
          mgr.schedule_auth_cloud_push(app);
          let snap = mgr.get_snapshot().await;
          mgr.emit_snapshot(app, &snap);
          ("201 Created", created_key, true)
        }
        Err(err) => return json_error("400 Bad Request", "import_failed", &err),
      }
    }
    ImportTarget::Update {
      uuid,
      existing_proxy_pool_id,
    } => {
      let has_alias_update = req.alias.as_deref().is_some_and(|s| !s.trim().is_empty());
      let has_pool_update = req.proxy_pool_id.is_some();
      let has_node_update = req.proxy_pool_node_id.is_some();
      let has_tz_update = req.timezone.is_some();
      if has_alias_update || has_pool_update || has_node_update || has_tz_update {
        let pool_id_arg = if has_pool_update {
          req.proxy_pool_id.as_deref()
        } else if has_node_update {
          existing_proxy_pool_id.as_deref()
        } else {
          None
        };
        if has_node_update && !has_pool_update && existing_proxy_pool_id.is_none() {
          return json_error(
            "400 Bad Request",
            "proxy_pool_required",
            "未绑定代理池时不能单独设置 proxyPoolNodeId",
          );
        }
        let alias_arg = if has_alias_update {
          req.alias.as_deref().unwrap_or("")
        } else {
          ""
        };
        if let Err(err) = mgr
          .update_account_settings(
            app,
            plan.provider_id.as_str(),
            &uuid,
            alias_arg,
            None,
            req.timezone.as_deref(),
            pool_id_arg,
            req.proxy_pool_node_id.as_deref(),
            None,
          )
          .await
        {
          return json_error("400 Bad Request", "update_settings_failed", &err);
        }
      }
      if let Err(err) = mgr
        .import_account_cookies(app, plan.provider_id.as_str(), &uuid, &req.raw_cookies)
        .await
      {
        return json_error("400 Bad Request", "import_failed", &err);
      }
      (
        "200 OK",
        AccountKey {
          provider_id: plan.provider_id.clone(),
          uuid,
        },
        false,
      )
    }
  };

  let (alias, auth_state, cookie_expires_at_ms) = {
    let locked = mgr.inner.lock().await;
    locked
      .store
      .accounts
      .iter()
      .find(|a| a.provider_id == key.provider_id && a.uuid == key.uuid)
      .map(|a| (a.alias.clone(), a.auth_state, a.cookie_expires_at_ms))
      .unwrap_or_else(|| (String::new(), AuthState::Unknown, None))
  };

  let resp = ImportAccountApiResponse {
    ok: true,
    uuid: key.uuid,
    provider_id: key.provider_id.as_str().to_string(),
    alias,
    created,
    auth_state,
    cookie_expires_at_ms,
    accepted_count: plan.cookie_stats.accepted_count,
    skipped_count: plan.cookie_stats.skipped_count,
    expired_count: plan.cookie_stats.expired_count,
    invalid_count: plan.cookie_stats.invalid_count,
    domains: plan.cookie_stats.domains,
    skipped_domains: plan.cookie_stats.skipped_domains,
    cookie_store_awaited,
    note,
  };
  (
    status,
    serde_json::to_string(&resp).unwrap_or_else(|_| r#"{"ok":true}"#.to_string()),
  )
}

pub(crate) async fn dispatch(
  mgr: &Arc<SessionManager>,
  app: Option<&AppHandle>,
  method: &str,
  path: &str,
  query: Option<&str>,
  body: &[u8],
) -> (&'static str, String) {
  match path {
    "/api/proxy-pools" => {
      if method != "GET" {
        return json_error("405 Method Not Allowed", "method_not_allowed", "仅支持 GET");
      }
      handle_list_proxy_pools(mgr).await
    }
    "/api/accounts" => {
      if method != "GET" {
        return json_error("405 Method Not Allowed", "method_not_allowed", "仅支持 GET");
      }
      handle_list_accounts(mgr, query).await
    }
    "/api/accounts/import" => {
      if method != "POST" {
        return json_error("405 Method Not Allowed", "method_not_allowed", "仅支持 POST");
      }
      handle_import_account(mgr, app, body).await
    }
    _ => json_error("404 Not Found", "not_found", "接口不存在"),
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::storage::{save_store_atomic, AccountsStoreFile, AppSettings, SubscriptionNode};
  use tokio::io::{AsyncReadExt, AsyncWriteExt};
  use tokio::net::{TcpListener, TcpStream};
  use uuid::Uuid;

  fn make_temp_manager(
    accounts: Vec<AccountRecord>,
    proxy_pools: Vec<ProxyPool>,
  ) -> (std::path::PathBuf, Arc<SessionManager>) {
    let temp_dir = std::env::temp_dir().join(format!("maam-local-api-test-{}", Uuid::new_v4()));
    std::fs::create_dir_all(&temp_dir).unwrap();
    let store = AccountsStoreFile {
      version: crate::storage::STORE_VERSION,
      accounts,
      last_committed: None,
      pending_cleanup: Vec::new(),
      group_chats: Vec::new(),
      external_agents: Vec::new(),
      cue_direct_chats: Vec::new(),
      proxy_pools,
      custom_providers: Vec::new(),
      prompt_templates: Vec::new(),
      notes: Vec::new(),
      cloud_account: crate::storage::CloudAccountSession::default(),
      settings: AppSettings::default(),
    };
    save_store_atomic(&temp_dir.join("accounts.json"), &store).unwrap();
    (temp_dir.clone(), Arc::new(SessionManager::new(temp_dir)))
  }

  fn make_account(provider_id: ProviderId, uuid: &str, alias: &str, pool_id: Option<&str>) -> AccountRecord {
    AccountRecord {
      provider_id,
      uuid: uuid.to_string(),
      alias: alias.to_string(),
      created_at_ms: 1,
      auto_alias: false,
      proxy_url: Some("http://user:super-secret-pass@1.2.3.4:8080".to_string()),
      proxy_via_relay: false,
      proxy_pool_id: pool_id.map(ToString::to_string),
      proxy_pool_node_id: None,
      proxy_session_nonce: None,
      timezone: Some("America/Los_Angeles".to_string()),
      avatar_url: Some("https://cdn.example.com/private-avatar.png".to_string()),
      quota_text: None,
      quota_percent: None,
      quota_detail: None,
      auth_state: AuthState::Authenticated,
      auth_updated_at_ms: 100,
      cookie_expires_at_ms: Some(1_800_000_000_000),
      cookie_session_only: false,
      lightweight_chat: false,
      cue_agents: Vec::new(),
      active_cue_agent_uid: None,
    }
  }

  fn make_pool() -> ProxyPool {
    ProxyPool {
      id: "pool-us-1".to_string(),
      name: "US Residential".to_string(),
      proxies: vec!["http://proxyuser:proxypass@198.51.100.77:6523".to_string()],
      timezone: Some("America/Los_Angeles".to_string()),
      subscription_url: Some("https://sub.example.com/token=TOP_SECRET_SUB_TOKEN".to_string()),
      node_filter: None,
      subscription_nodes: vec![SubscriptionNode {
        id: "node-1".to_string(),
        name: "Node 1".to_string(),
        protocol: "vless".to_string(),
        server: "secret-node.example.com".to_string(),
        port: 443,
        outbound: json!({"uuid": "SECRET-NODE-UUID"}),
        enabled: true,
      }],
      subscription_updated_at_ms: None,
      bypass_tun: true,
      dynamic_rotating: false,
      updated_at_ms: 42,
    }
  }

  async fn send_raw_http(
    mgr: Arc<SessionManager>,
    token: &str,
    account_api_enabled: bool,
    raw_req: &str,
  ) -> (String, String) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let tok = token.to_string();
    let server = tokio::spawn(async move {
      let (stream, _) = listener.accept().await.unwrap();
      let _ = crate::mcp_bridge::handle_local_mcp_http(
        stream,
        mgr,
        None,
        &tok,
        account_api_enabled,
      )
      .await;
    });
    let mut client = TcpStream::connect(addr).await.unwrap();
    client.write_all(raw_req.as_bytes()).await.unwrap();
    let mut buf = String::new();
    client.read_to_string(&mut buf).await.unwrap();
    server.await.unwrap();
    let (head, body) = buf.split_once("\r\n\r\n").unwrap_or((&buf, ""));
    let status = head.lines().next().unwrap_or("").to_string();
    (status, body.to_string())
  }

  #[test]
  fn local_mcp_config_defaults_account_api_disabled() {
    let cfg: LocalMcpServerConfig = serde_json::from_str(r#"{"enabled":true,"port":19732,"token":"t"}"#).unwrap();
    assert!(!cfg.account_api_enabled);
    assert!(!LocalMcpServerConfig::default().account_api_enabled);
  }

  #[test]
  fn loopback_host_validation_rejects_external_and_malformed_hosts() {
    assert!(is_loopback_host(Some("127.0.0.1")));
    assert!(is_loopback_host(Some("127.0.0.1:19732")));
    assert!(is_loopback_host(Some("localhost")));
    assert!(is_loopback_host(Some("LOCALHOST:19732")));
    assert!(is_loopback_host(Some("[::1]")));
    assert!(is_loopback_host(Some("[::1]:19732")));

    assert!(!is_loopback_host(None));
    assert!(!is_loopback_host(Some("")));
    assert!(!is_loopback_host(Some("evil.example:19732")));
    assert!(!is_loopback_host(Some("127.0.0.1.evil.example:19732")));
    assert!(!is_loopback_host(Some("localhost@evil.example")));
    assert!(!is_loopback_host(Some("0.0.0.0:19732")));
    assert!(!is_loopback_host(Some("192.168.1.5:19732")));
  }

  #[test]
  fn proxy_pool_summary_redacts_all_credentials_and_urls() {
    let pool = make_pool();
    let summary = proxy_pool_to_meta_summary(&pool);
    assert_eq!(summary.id, "pool-us-1");
    assert_eq!(summary.kind, "mixed");
    assert_eq!(summary.proxy_count, 1);
    assert_eq!(summary.subscription_node_count, 1);
    assert!(summary.has_subscription);
    assert_eq!(summary.timezone.as_deref(), Some("America/Los_Angeles"));
    assert!(summary.bypass_tun);
    assert_eq!(summary.updated_at_ms, 42);

    let serialized = serde_json::to_string(&summary).unwrap();
    for secret in [
      "proxyuser",
      "proxypass",
      "198.51.100.77",
      "TOP_SECRET_SUB_TOKEN",
      "secret-node.example.com",
      "SECRET-NODE-UUID",
    ] {
      assert!(!serialized.contains(secret), "leaked secret fragment: {secret}");
    }
  }

  #[test]
  fn account_summary_exposes_only_allowlisted_metadata() {
    let acc = make_account(
      ProviderId::muse(),
      "00000000-0000-4000-8000-000000000011",
      "Muse 01",
      Some("pool-us-1"),
    );
    let summary = account_to_meta_summary(&acc);
    let val = serde_json::to_value(&summary).unwrap();
    let obj = val.as_object().unwrap();
    assert_eq!(obj.len(), 7);
    assert_eq!(val["uuid"], "00000000-0000-4000-8000-000000000011");
    assert_eq!(val["providerId"], "muse");
    assert_eq!(val["alias"], "Muse 01");
    assert_eq!(val["proxyPoolId"], "pool-us-1");
    assert_eq!(val["timezone"], "America/Los_Angeles");
    assert_eq!(val["authState"], "authenticated");
    assert_eq!(val["cookieExpiresAtMs"], 1_800_000_000_000u64);
    let raw = val.to_string();
    assert!(!raw.contains("super-secret-pass"));
    assert!(!raw.contains("private-avatar.png"));
  }

  #[tokio::test]
  async fn api_enforces_host_auth_and_default_off() {
    let (dir, mgr) = make_temp_manager(vec![], vec![make_pool()]);
    let token = "unit-test-bearer-token-123";

    // Missing auth -> 401
    let (status, _) = send_raw_http(
      Arc::clone(&mgr),
      token,
      true,
      "GET /api/proxy-pools HTTP/1.1\r\nHost: 127.0.0.1:19732\r\n\r\n",
    )
    .await;
    assert!(status.contains("401"), "expected 401, got {status}");

    // Wrong auth -> 401
    let (status, _) = send_raw_http(
      Arc::clone(&mgr),
      token,
      true,
      "GET /api/proxy-pools HTTP/1.1\r\nHost: 127.0.0.1:19732\r\nAuthorization: Bearer wrong\r\n\r\n",
    )
    .await;
    assert!(status.contains("401"), "expected 401, got {status}");

    // Non-loopback Host -> 403
    let (status, _) = send_raw_http(
      Arc::clone(&mgr),
      token,
      true,
      "GET /api/proxy-pools HTTP/1.1\r\nHost: evil.example:19732\r\nAuthorization: Bearer unit-test-bearer-token-123\r\n\r\n",
    )
    .await;
    assert!(status.contains("403"), "expected 403, got {status}");

    // Default off (account_api_enabled = false) -> 404 even with valid token & host
    let (status, _) = send_raw_http(
      Arc::clone(&mgr),
      token,
      false,
      "GET /api/proxy-pools HTTP/1.1\r\nHost: 127.0.0.1:19732\r\nAuthorization: Bearer unit-test-bearer-token-123\r\n\r\n",
    )
    .await;
    assert!(status.contains("404"), "expected 404, got {status}");

    // Existing /mcp route still responds 200 when account_api_enabled = false
    let (status, mcp_body) = send_raw_http(
      Arc::clone(&mgr),
      token,
      false,
      "GET /mcp HTTP/1.1\r\nHost: 127.0.0.1:19732\r\nAuthorization: Bearer unit-test-bearer-token-123\r\n\r\n",
    )
    .await;
    assert!(status.contains("200"), "expected 200 for /mcp, got {status}: {mcp_body}");
    assert!(mcp_body.contains("mcp-jsonrpc-2.0"));

    let _ = std::fs::remove_dir_all(&dir);
  }

  #[tokio::test]
  async fn get_endpoints_return_sanitized_pools_and_filtered_accounts() {
    let m1 = "00000000-0000-4000-8000-000000000011";
    let h1 = "00000000-0000-4000-8000-000000000012";
    let (dir, mgr) = make_temp_manager(
      vec![
        make_account(ProviderId::muse(), m1, "Muse 01", Some("pool-us-1")),
        make_account(ProviderId::hark(), h1, "Hark 01", None),
      ],
      vec![make_pool()],
    );
    let token = "unit-test-bearer-token-456";

    let (status, body) = send_raw_http(
      Arc::clone(&mgr),
      token,
      true,
      "GET /api/proxy-pools HTTP/1.1\r\nHost: 127.0.0.1:19732\r\nAuthorization: Bearer unit-test-bearer-token-456\r\n\r\n",
    )
    .await;
    assert!(status.contains("200"), "expected 200, got {status}: {body}");
    assert!(!body.contains("proxypass"));
    assert!(!body.contains("TOP_SECRET_SUB_TOKEN"));
    let parsed: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(parsed["proxyPools"][0]["id"], "pool-us-1");

    let (status, body) = send_raw_http(
      Arc::clone(&mgr),
      token,
      true,
      "GET /api/accounts?providerId=muse HTTP/1.1\r\nHost: 127.0.0.1:19732\r\nAuthorization: Bearer unit-test-bearer-token-456\r\n\r\n",
    )
    .await;
    assert!(status.contains("200"), "expected 200, got {status}: {body}");
    let parsed: serde_json::Value = serde_json::from_str(&body).unwrap();
    let arr = parsed["accounts"].as_array().unwrap();
    assert_eq!(arr.len(), 1);
    assert_eq!(arr[0]["uuid"], m1);
    assert_eq!(arr[0]["providerId"], "muse");
    assert!(!body.contains("super-secret-pass"));

    let (status, body) = send_raw_http(
      Arc::clone(&mgr),
      token,
      true,
      "GET /api/accounts?providerId=no-such-provider HTTP/1.1\r\nHost: 127.0.0.1:19732\r\nAuthorization: Bearer unit-test-bearer-token-456\r\n\r\n",
    )
    .await;
    assert!(status.contains("400"), "expected 400 for invalid providerId, got {status}: {body}");

    let _ = std::fs::remove_dir_all(&dir);
  }

  #[tokio::test]
  async fn import_validation_and_create_vs_update_planning() {
    let existing_uuid = "00000000-0000-4000-8000-000000000021";
    let (dir, mgr) = make_temp_manager(
      vec![make_account(ProviderId::muse(), existing_uuid, "Existing", Some("pool-us-1"))],
      vec![make_pool()],
    );
    let token = "unit-test-bearer-token-789";

    let valid_cookies = r#"[
      {"name":"hatch_sess","value":"SUPER_SECRET_COOKIE","domain":".muse.ai","path":"/","secure":true,"httpOnly":true},
      {"name":"other","value":"IGNORED","domain":".google.com","path":"/"}
    ]"#;

    // 1. Create plan
    let create_req = ImportAccountApiRequest {
      uuid: None,
      provider_id: "muse".to_string(),
      alias: Some("New Muse".to_string()),
      proxy_pool_id: Some("pool-us-1".to_string()),
      proxy_pool_node_id: None,
      timezone: Some("America/Los_Angeles".to_string()),
      raw_cookies: valid_cookies.to_string(),
    };
    let create_plan = plan_account_import(&mgr, &create_req).await.unwrap();
    assert_eq!(create_plan.target, ImportTarget::Create);
    assert_eq!(create_plan.cookie_stats.accepted_count, 1);
    assert_eq!(create_plan.cookie_stats.skipped_count, 1);
    assert_eq!(create_plan.cookie_stats.domains, vec![".muse.ai".to_string()]);
    assert_eq!(create_plan.cookie_stats.skipped_domains, vec!["google.com".to_string()]);

    // 2. Update plan
    let update_req = ImportAccountApiRequest {
      uuid: Some(existing_uuid.to_string()),
      ..create_req.clone()
    };
    let update_plan = plan_account_import(&mgr, &update_req).await.unwrap();
    assert_eq!(
      update_plan.target,
      ImportTarget::Update {
        uuid: existing_uuid.to_string(),
        existing_proxy_pool_id: Some("pool-us-1".to_string()),
      }
    );

    // 3. Missing uuid target -> 404
    let missing_req = ImportAccountApiRequest {
      uuid: Some("00000000-0000-4000-8000-000000000099".to_string()),
      ..create_req.clone()
    };
    let (code, _) = plan_account_import(&mgr, &missing_req).await.unwrap_err();
    assert!(code.starts_with("404"), "expected 404, got {code}");

    // 4. Nonexistent proxyPoolId -> 400
    let bad_pool_req = ImportAccountApiRequest {
      proxy_pool_id: Some("no-such-pool".to_string()),
      ..create_req.clone()
    };
    let (code, _) = plan_account_import(&mgr, &bad_pool_req).await.unwrap_err();
    assert!(code.starts_with("400"), "expected 400, got {code}");

    // 4b. Invalid uuid format -> 400
    let bad_uuid_req = ImportAccountApiRequest {
      uuid: Some("not-a-uuid".to_string()),
      ..create_req.clone()
    };
    let (code, _) = plan_account_import(&mgr, &bad_uuid_req).await.unwrap_err();
    assert!(code.starts_with("400"), "expected 400, got {code}");

    // 5. Invalid provider / empty cookies / bad JSON / wrong HTTP method via TCP
    let bad_payload = serde_json::json!({
      "providerId": "muse",
      "rawCookies": "SUPER_SECRET_COOKIE_BAD"
    })
    .to_string();
    let req_http = format!(
      "POST /api/accounts/import HTTP/1.1\r\nHost: 127.0.0.1:19732\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{bad_payload}",
      bad_payload.len()
    );
    let (status, body) = send_raw_http(Arc::clone(&mgr), token, true, &req_http).await;
    assert!(status.contains("400"), "expected 400, got {status}: {body}");
    assert!(!body.contains("SUPER_SECRET_COOKIE_BAD"));

    let (status, _) = send_raw_http(
      Arc::clone(&mgr),
      token,
      true,
      &format!("GET /api/accounts/import HTTP/1.1\r\nHost: 127.0.0.1:19732\r\nAuthorization: Bearer {token}\r\n\r\n"),
    )
    .await;
    assert!(status.contains("405"), "expected 405, got {status}");

    let _ = std::fs::remove_dir_all(&dir);
  }
}
