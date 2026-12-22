use crate::plugin_codec_sandbox::{
  self, AsyncStreamCodecSession, CodecCheckAuthResult, CodecHttpRequestPlan, CodecQuotaResult,
  CodecResponseResult,
};
use crate::protocol_client::{DirectUploadAttachment, ProtocolOutcome, ProtocolReply};
use crate::providers::{
  builtin_provider_specs, host_matches, is_valid_plugin_id, sync_plugin_providers,
  PluginSettingField, ProviderId, ProviderInfo, ProviderSpec,
};
use crate::site_adapters::{sync_plugin_site_adapters, SiteAdapterConfig};
use crate::storage::now_ms;
use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use base64::Engine as _;
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{Cursor, Read, Write};
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::sync::{OnceLock, RwLock};
use std::time::Duration;
use tokio::sync::mpsc::UnboundedSender;
use url::Url;
use uuid::Uuid;
use zip::ZipArchive;

const RAW_SERVER_URL: &str = match option_env!("DIEHAO_SERVER_URL") {
  Some(v) => v,
  None => "",
};

const PRO_PUBLIC_KEY_B64: &str = match option_env!("DIEHAO_PRO_PUBLIC_KEY_B64") {
  Some(v) => v,
  None => "",
};

const BUILD_IOS_APP_STORE: Option<&str> = option_env!("DIEHAO_IOS_APP_STORE");
const PLUGIN_SIGN_PREFIX: &str = "DHPLG1";
const MAX_DHPKG_COMPRESSED_BYTES: usize = 2 * 1024 * 1024;
const MAX_DHPKG_UNCOMPRESSED_BYTES: usize = 4 * 1024 * 1024;
const MAX_DHPKG_FILES: usize = 32;
const MAX_ICON_BYTES: usize = 64 * 1024;
const MAX_KV_TOTAL_BYTES: usize = 256 * 1024;
const MAX_REDIRECT_HOPS: usize = 5;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PluginAuthor {
  #[serde(default)]
  pub name: String,
  #[serde(default)]
  pub github: Option<String>,
  #[serde(default)]
  pub repo: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PluginAuthConfig {
  #[serde(default = "default_auth_type")]
  pub r#type: String,
  #[serde(default)]
  pub login_url: Option<String>,
  #[serde(default)]
  pub callback_origins: Vec<String>,
  #[serde(default)]
  pub required_cookie_names: Vec<String>,
  #[serde(default)]
  pub readable_cookie_names: Vec<String>,
  #[serde(default)]
  pub require_fingerprint_browser: bool,
}

fn default_auth_type() -> String {
  "webview_cookie".to_string()
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PluginPermissions {
  #[serde(default)]
  pub allowed_hosts: Vec<String>,
  #[serde(default)]
  pub cookie_hosts: Vec<String>,
  #[serde(default)]
  pub media_download_hosts: Vec<String>,
  #[serde(default)]
  pub allow_local_bridge: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalBridgeConfig {
  pub base_url: String,
  #[serde(default = "default_bridge_chat_path")]
  pub chat_path: String,
  #[serde(default)]
  pub health_path: Option<String>,
}

fn default_bridge_chat_path() -> String {
  "/v1/chat".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProtocolRequestSpec {
  #[serde(default = "default_post_method")]
  pub method: String,
  pub url: String,
  #[serde(default)]
  pub headers: HashMap<String, String>,
  #[serde(default)]
  pub body: Option<Value>,
  #[serde(default)]
  pub stream: bool,
  #[serde(default)]
  pub text_path: Option<String>,
  #[serde(default)]
  pub delta_path: Option<String>,
  #[serde(default)]
  pub thinking_path: Option<String>,
  #[serde(default)]
  pub thread_id_path: Option<String>,
  #[serde(default)]
  pub error_path: Option<String>,
  #[serde(default)]
  pub done_marker: Option<String>,
  #[serde(default)]
  pub auth_status_codes: Vec<u16>,
  #[serde(default)]
  pub kv_extract: HashMap<String, String>,
  #[serde(default)]
  pub display_name_path: Option<String>,
  #[serde(default)]
  pub avatar_url_path: Option<String>,
  #[serde(default)]
  pub quota_summary_path: Option<String>,
  #[serde(default)]
  pub quota_percent_path: Option<String>,
  #[serde(default)]
  pub media_url_path: Option<String>,
}

fn default_post_method() -> String {
  "POST".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProtocolUploadSpec {
  #[serde(default = "default_post_method")]
  pub method: String,
  pub url: String,
  #[serde(default)]
  pub headers: HashMap<String, String>,
  #[serde(default = "default_upload_file_field")]
  pub file_field: String,
  #[serde(default)]
  pub extra_fields: HashMap<String, String>,
  #[serde(default)]
  pub result_id_path: Option<String>,
  #[serde(default)]
  pub result_url_path: Option<String>,
  #[serde(default)]
  pub error_path: Option<String>,
  #[serde(default)]
  pub auth_status_codes: Vec<u16>,
}

fn default_upload_file_field() -> String {
  "file".to_string()
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProtocolSpec {
  #[serde(default)]
  pub send_message: Option<ProtocolRequestSpec>,
  #[serde(default)]
  pub upload_file: Option<ProtocolUploadSpec>,
  #[serde(default)]
  pub check_auth: Option<ProtocolRequestSpec>,
  #[serde(default)]
  pub fetch_quota: Option<ProtocolRequestSpec>,
  #[serde(default)]
  pub default_model: Option<String>,
  #[serde(default)]
  pub timeout_secs: Option<u64>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginUiConfig {
  #[serde(default)]
  pub icon_full_bleed: Option<bool>,
  #[serde(default)]
  pub icon_mono_dark: bool,
  #[serde(default)]
  pub accent_color: Option<String>,
  #[serde(default)]
  pub pin_to_sidebar: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentPluginManifest {
  pub schema: String,
  pub id: String,
  pub version: String,
  #[serde(default)]
  pub min_app_version: Option<String>,
  pub name: String,
  #[serde(default)]
  pub short_name: String,
  #[serde(default)]
  pub description: String,
  #[serde(default)]
  pub author: PluginAuthor,
  #[serde(default)]
  pub license: Option<String>,
  #[serde(default = "default_platforms")]
  pub platforms: Vec<String>,
  #[serde(default = "default_mode")]
  pub mode: String,
  pub entry_url: String,
  #[serde(default)]
  pub homepage_url: Option<String>,
  #[serde(default)]
  pub icon: Option<String>,
  #[serde(default)]
  pub icon_dark: Option<String>,
  #[serde(default)]
  pub ui: PluginUiConfig,
  #[serde(default)]
  pub settings_schema: Vec<PluginSettingField>,
  #[serde(default)]
  pub capabilities: Vec<String>,
  #[serde(default)]
  pub auth: PluginAuthConfig,
  #[serde(default)]
  pub permissions: PluginPermissions,
  #[serde(default)]
  pub entry: Option<String>,
  #[serde(default)]
  pub adapter_file: Option<String>,
  #[serde(default)]
  pub adapter: Option<SiteAdapterConfig>,
  #[serde(default)]
  pub protocol: Option<ProtocolSpec>,
  #[serde(default)]
  pub local_bridge: Option<LocalBridgeConfig>,
  #[serde(default)]
  pub sha256: Option<String>,
}

fn default_platforms() -> Vec<String> {
  vec!["desktop".to_string(), "android".to_string(), "ios".to_string()]
}

fn default_mode() -> String {
  "web".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledAgentPlugin {
  pub id: String,
  pub provider_id: String,
  pub version: String,
  pub enabled: bool,
  pub trust_level: String,
  pub source_kind: String,
  #[serde(default)]
  pub source_url: Option<String>,
  #[serde(default)]
  pub dev_path: Option<String>,
  pub sha256: String,
  #[serde(default)]
  pub revoked: bool,
  #[serde(default)]
  pub revoke_reason: Option<String>,
  #[serde(default)]
  pub granted_readable_cookies: Vec<String>,
  #[serde(default)]
  pub granted_local_bridge: bool,
  #[serde(default)]
  pub icon_data_url: Option<String>,
  #[serde(default)]
  pub icon_dark_data_url: Option<String>,
  #[serde(default)]
  pub has_protocol_script: bool,
  #[serde(default)]
  pub installed_at_ms: u64,
  #[serde(default)]
  pub platform_supported: bool,
  pub manifest: AgentPluginManifest,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginMarketItem {
  pub id: String,
  pub version: String,
  #[serde(default)]
  pub min_app_version: Option<String>,
  #[serde(default = "default_unverified_trust")]
  pub trust_level: String,
  #[serde(default = "default_mode")]
  pub mode: String,
  #[serde(default = "default_platforms")]
  pub platforms: Vec<String>,
  pub name: String,
  #[serde(default)]
  pub short_name: String,
  #[serde(default)]
  pub description: String,
  #[serde(default)]
  pub icon_url: Option<String>,
  #[serde(default)]
  pub download_url: Option<String>,
  #[serde(default)]
  pub inline_package: Option<Value>,
  #[serde(default)]
  pub sha256: Option<String>,
  #[serde(default)]
  pub entry_url: String,
  #[serde(default)]
  pub capabilities: Vec<String>,
  #[serde(default)]
  pub auth: PluginAuthConfig,
  #[serde(default)]
  pub permissions: PluginPermissions,
  #[serde(default)]
  pub author: PluginAuthor,
  #[serde(default)]
  pub updated_at_ms: u64,
  #[serde(default)]
  pub platform_supported: bool,
}

fn default_unverified_trust() -> String {
  "unverified".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RevokedPluginEntry {
  pub id: String,
  #[serde(default = "default_star")]
  pub versions: String,
  #[serde(default)]
  pub reason: String,
  #[serde(default)]
  pub revoked_at_ms: u64,
}

fn default_star() -> String {
  "*".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThirdPartyPluginSource {
  pub id: String,
  pub name: String,
  pub url: String,
  #[serde(default = "default_true")]
  pub enabled: bool,
  #[serde(default)]
  pub added_at_ms: u64,
}

fn default_true() -> bool {
  true
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PluginStoreFile {
  #[serde(default)]
  installed: Vec<InstalledAgentPlugin>,
  #[serde(default)]
  sources: Vec<ThirdPartyPluginSource>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CachedOfficialIndex {
  #[serde(default)]
  version: i64,
  #[serde(default)]
  updated_at_ms: i64,
  #[serde(default)]
  signature: String,
  #[serde(default)]
  raw_payload: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemotePluginRegistryPayload {
  #[serde(default)]
  pub plugins: Vec<PluginMarketItem>,
  #[serde(default)]
  pub revoked_ids: Vec<RevokedPluginEntry>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginMarketIndexSnapshot {
  pub source_kind: String,
  pub source_url: Option<String>,
  pub signature_verified: bool,
  pub version: i64,
  pub updated_at_ms: i64,
  pub plugins: Vec<PluginMarketItem>,
  pub revoked_ids: Vec<RevokedPluginEntry>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentPluginsSnapshot {
  pub platform: String,
  pub allow_unverified_plugins: bool,
  pub official_market_configured: bool,
  #[serde(default)]
  pub fingerprint_browser_available: bool,
  pub installed: Vec<InstalledAgentPlugin>,
  pub sources: Vec<ThirdPartyPluginSource>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginFingerprintEnvStatus {
  pub pro_enabled: bool,
  pub license_active: bool,
  pub kernel_installed: bool,
  pub is_fingerprint_chromium: bool,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub kernel_label: Option<String>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginFingerprintLaunchResult {
  pub slot_id: String,
  pub profile_name: String,
  pub target_url: String,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub tab_id: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GrantedPluginPermissions {
  #[serde(default)]
  pub readable_cookies: Vec<String>,
  #[serde(default)]
  pub allow_local_bridge: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginAccountSettingsSnapshot {
  pub values: HashMap<String, String>,
  pub secret_configured: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalPluginPreview {
  pub id: String,
  pub name: String,
  pub version: String,
  pub mode: String,
  pub auth_type: String,
  pub description: String,
  pub allowed_hosts: Vec<String>,
  pub cookie_hosts: Vec<String>,
  pub readable_cookie_names: Vec<String>,
  pub allow_local_bridge: bool,
  pub prefers_fingerprint_browser: bool,
  pub has_protocol_script: bool,
  pub settings_field_count: usize,
  pub platform_supported: bool,
  pub already_installed_version: Option<String>,
  pub added_allowed_hosts: Vec<String>,
  pub added_cookie_hosts: Vec<String>,
  pub added_readable_cookies: Vec<String>,
  pub added_local_bridge: bool,
}

#[derive(Debug, Clone)]
struct LoadedPluginRuntime {
  record: InstalledAgentPlugin,
  protocol: Option<ProtocolSpec>,
  protocol_script: Option<String>,
}

static ACTIVE_PLUGIN_RUNTIMES: OnceLock<RwLock<HashMap<String, LoadedPluginRuntime>>> =
  OnceLock::new();

fn active_runtimes() -> &'static RwLock<HashMap<String, LoadedPluginRuntime>> {
  ACTIVE_PLUGIN_RUNTIMES.get_or_init(|| RwLock::new(HashMap::new()))
}

pub fn current_platform() -> &'static str {
  #[cfg(target_os = "android")]
  {
    "android"
  }
  #[cfg(target_os = "ios")]
  {
    "ios"
  }
  #[cfg(desktop)]
  {
    "desktop"
  }
}

pub fn allow_unverified_plugins() -> bool {
  if BUILD_IOS_APP_STORE.is_some_and(|v| v.trim() == "1") {
    return false;
  }
  if std::env::var("MAAM_IOS_APP_STORE")
    .ok()
    .is_some_and(|v| v.trim() == "1")
  {
    return false;
  }
  true
}

fn official_server_base_url() -> Option<String> {
  let clean = RAW_SERVER_URL.trim().trim_end_matches('/');
  let parsed = Url::parse(clean).ok()?;
  let is_loopback = parsed.scheme() == "http"
    && parsed
      .host_str()
      .is_some_and(|h| h.eq_ignore_ascii_case("127.0.0.1") || h.eq_ignore_ascii_case("localhost"));
  if parsed.scheme() == "https" || is_loopback {
    Some(clean.to_string())
  } else {
    None
  }
}

pub fn plugins_root_dir(app_data_dir: &Path) -> PathBuf {
  app_data_dir.join("agent_plugins")
}

fn registry_file_path(app_data_dir: &Path) -> PathBuf {
  plugins_root_dir(app_data_dir).join("registry.json")
}

fn official_cache_file_path(app_data_dir: &Path) -> PathBuf {
  plugins_root_dir(app_data_dir).join("cache").join("official_index.json")
}

fn installed_version_dir(app_data_dir: &Path, plugin_id: &str, version: &str) -> PathBuf {
  plugins_root_dir(app_data_dir)
    .join("installed")
    .join(plugin_id)
    .join(version)
}

fn kv_file_path(app_data_dir: &Path, plugin_id: &str, account_uuid: &str) -> PathBuf {
  let clean_uuid: String = account_uuid
    .chars()
    .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
    .collect();
  plugins_root_dir(app_data_dir)
    .join("kv")
    .join(format!("{plugin_id}__{clean_uuid}.json"))
}

fn write_bytes_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
  if let Some(parent) = path.parent() {
    fs::create_dir_all(parent).map_err(|e| format!("创建插件目录失败: {e}"))?;
  }
  let tmp = path.with_file_name(format!(
    ".{}.tmp.{}",
    path.file_name().and_then(|n| n.to_str()).unwrap_or("plugin"),
    Uuid::new_v4().simple()
  ));
  {
    let mut f = File::create(&tmp).map_err(|e| format!("创建临时文件失败: {e}"))?;
    f.write_all(bytes).map_err(|e| format!("写入文件失败: {e}"))?;
    f.sync_all().map_err(|e| format!("同步文件失败: {e}"))?;
  }
  fs::rename(&tmp, path).map_err(|e| {
    let _ = fs::remove_file(&tmp);
    format!("替换文件失败: {e}")
  })
}

fn load_store(app_data_dir: &Path) -> PluginStoreFile {
  let path = registry_file_path(app_data_dir);
  let Ok(raw) = fs::read_to_string(path) else {
    return PluginStoreFile::default();
  };
  serde_json::from_str::<PluginStoreFile>(&raw).unwrap_or_default()
}

fn save_store(app_data_dir: &Path, store: &PluginStoreFile) -> Result<(), String> {
  let bytes =
    serde_json::to_vec_pretty(store).map_err(|e| format!("序列化插件注册表失败: {e}"))?;
  write_bytes_atomic(&registry_file_path(app_data_dir), &bytes)
}

fn is_forbidden_or_private_host(host: &str) -> bool {
  let clean = host.trim().trim_end_matches('.').to_ascii_lowercase();
  if clean.is_empty()
    || clean == "*"
    || clean == "localhost"
    || clean.ends_with(".localhost")
    || clean.ends_with(".local")
    || clean.ends_with(".internal")
    || clean.ends_with(".home.arpa")
    || !clean.contains('.')
  {
    return true;
  }
  let unbracketed = clean.trim_start_matches('[').trim_end_matches(']');
  if unbracketed.parse::<IpAddr>().is_ok() {
    return true;
  }
  false
}

fn validate_public_domain(raw: &str) -> Result<String, String> {
  let clean = raw.trim().trim_start_matches('.').to_ascii_lowercase();
  if is_forbidden_or_private_host(&clean) {
    return Err(format!("不允许使用通配符、内网、IP 或本地域名: {raw}"));
  }
  if clean.len() > 253
    || clean.split('.').any(|lbl| {
      lbl.is_empty()
        || lbl.len() > 63
        || lbl.starts_with('-')
        || lbl.ends_with('-')
        || !lbl
          .bytes()
          .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
    })
  {
    return Err(format!("域名格式无效: {raw}"));
  }
  Ok(clean)
}

fn validate_https_public_url(raw: &str, allowed_hosts: &[String]) -> Result<Url, String> {
  let parsed = Url::parse(raw.trim()).map_err(|_| format!("无效 URL: {raw}"))?;
  if parsed.scheme() != "https" {
    return Err(format!("仅允许 HTTPS 请求: {raw}"));
  }
  if !parsed.username().is_empty() || parsed.password().is_some() {
    return Err("URL 不允许携带明文凭据".to_string());
  }
  let host = parsed
    .host_str()
    .ok_or_else(|| format!("URL 缺少主机名: {raw}"))?;
  if is_forbidden_or_private_host(host) {
    return Err(format!("禁止请求内网或本地地址: {host}"));
  }
  if !allowed_hosts.iter().any(|allowed| host_matches(host, allowed)) {
    return Err(format!("域名「{host}」不在插件声明的 allowedHosts 白名单内"));
  }
  Ok(parsed)
}

fn validate_local_bridge_config(cfg: &LocalBridgeConfig) -> Result<(), String> {
  let parsed = Url::parse(cfg.base_url.trim())
    .map_err(|_| format!("无效的 localBridge.baseUrl: {}", cfg.base_url))?;
  if parsed.scheme() != "http" {
    return Err("localBridge.baseUrl 仅支持本地 http 回环地址".to_string());
  }
  if !parsed.username().is_empty() || parsed.password().is_some() {
    return Err("localBridge.baseUrl 不允许包含账号密码".to_string());
  }
  let host = parsed
    .host_str()
    .ok_or_else(|| "localBridge.baseUrl 缺少主机名".to_string())?;
  if !host.eq_ignore_ascii_case("127.0.0.1") && !host.eq_ignore_ascii_case("localhost") {
    return Err("localBridge.baseUrl 仅允许绑定 127.0.0.1 或 localhost".to_string());
  }
  if parsed.port().is_none() {
    return Err("localBridge.baseUrl 必须显式指定端口号".to_string());
  }
  if !cfg.chat_path.starts_with('/') {
    return Err("localBridge.chatPath 必须以 / 开头".to_string());
  }
  Ok(())
}

fn is_valid_semver(ver: &str) -> bool {
  let parts: Vec<&str> = ver.trim().split('.').collect();
  if parts.len() != 3 {
    return false;
  }
  parts
    .iter()
    .all(|p| !p.is_empty() && p.len() <= 8 && p.bytes().all(|b| b.is_ascii_digit()))
}

fn validate_and_normalize_manifest(manifest: &mut AgentPluginManifest) -> Result<(), String> {
  if manifest.schema.trim() != "dap/1" {
    return Err(format!("不支持的插件 schema: {}", manifest.schema));
  }
  manifest.id = manifest.id.trim().to_ascii_lowercase();
  if !is_valid_plugin_id(&manifest.id) {
    return Err(format!(
      "插件 ID「{}」格式无效，必须形如 <author>.<slug>",
      manifest.id
    ));
  }
  let (_, slug) = manifest.id.split_once('.').expect("validated");
  if builtin_provider_specs()
    .iter()
    .any(|p| p.info.id.as_str() == manifest.id || p.info.id.as_str() == slug)
  {
    return Err(format!("插件 ID 与内置服务保留名冲突: {}", manifest.id));
  }
  manifest.version = manifest.version.trim().to_string();
  if !is_valid_semver(&manifest.version) {
    return Err(format!("插件版本号「{}」必须为 x.y.z 格式", manifest.version));
  }
  manifest.name = manifest.name.trim().chars().take(48).collect();
  if manifest.name.is_empty() {
    return Err("插件名称不能为空".to_string());
  }
  if manifest.short_name.trim().is_empty() {
    manifest.short_name = manifest.name.chars().take(16).collect();
  } else {
    manifest.short_name = manifest.short_name.trim().chars().take(16).collect();
  }
  manifest.description = manifest.description.trim().chars().take(240).collect();

  manifest.mode = manifest.mode.trim().to_ascii_lowercase();
  if !matches!(manifest.mode.as_str(), "web" | "protocol" | "local_bridge") {
    return Err(format!("不支持的插件模式: {}", manifest.mode));
  }
  if manifest.platforms.is_empty() {
    manifest.platforms = default_platforms();
  } else {
    let mut clean_platforms = Vec::new();
    for p in &manifest.platforms {
      let low = p.trim().to_ascii_lowercase();
      if matches!(low.as_str(), "desktop" | "android" | "ios") && !clean_platforms.contains(&low) {
        clean_platforms.push(low);
      }
    }
    if clean_platforms.is_empty() {
      return Err("manifest.platforms 至少需包含 desktop / android / ios 之一".to_string());
    }
    manifest.platforms = clean_platforms;
  }

  let mut normalized_allowed = Vec::new();
  for h in &manifest.permissions.allowed_hosts {
    let clean = validate_public_domain(h)?;
    if !normalized_allowed.contains(&clean) {
      normalized_allowed.push(clean);
    }
    if normalized_allowed.len() > 16 {
      return Err("allowedHosts 最多声明 16 个域名".to_string());
    }
  }
  if normalized_allowed.is_empty() {
    return Err("permissions.allowedHosts 不能为空".to_string());
  }
  manifest.permissions.allowed_hosts = normalized_allowed;

  let mut normalized_cookie_hosts = Vec::new();
  for ch in &manifest.permissions.cookie_hosts {
    let clean = validate_public_domain(ch)?;
    if !manifest
      .permissions
      .allowed_hosts
      .iter()
      .any(|ah| host_matches(&clean, ah))
    {
      return Err(format!(
        "cookieHosts 中的「{clean}」必须是 allowedHosts 的子集"
      ));
    }
    if !normalized_cookie_hosts.contains(&clean) {
      normalized_cookie_hosts.push(clean);
    }
  }
  manifest.permissions.cookie_hosts = normalized_cookie_hosts;

  let mut normalized_media_hosts = Vec::new();
  for mh in &manifest.permissions.media_download_hosts {
    let clean = validate_public_domain(mh)?;
    if !normalized_media_hosts.contains(&clean) {
      normalized_media_hosts.push(clean);
    }
  }
  manifest.permissions.media_download_hosts = normalized_media_hosts;

  validate_https_public_url(&manifest.entry_url, &manifest.permissions.allowed_hosts)?;
  if let Some(ref home) = manifest.homepage_url {
    if !home.trim().is_empty() {
      let parsed = Url::parse(home.trim()).map_err(|_| "homepageUrl 无效".to_string())?;
      if parsed.scheme() != "https" {
        return Err("homepageUrl 必须为 HTTPS".to_string());
      }
    }
  }

  if let Some(ref login_url) = manifest.auth.login_url {
    if !login_url.trim().is_empty() {
      validate_https_public_url(login_url.trim(), &manifest.permissions.allowed_hosts)?;
    }
  }

  let auth_type_low = manifest.auth.r#type.trim().to_ascii_lowercase();
  manifest.auth.r#type = match auth_type_low.as_str() {
    "" | "webview_cookie" | "cookie" => "webview_cookie".to_string(),
    "api_key" | "bearer_token" | "token" => "api_key".to_string(),
    "none" | "local_bridge" => auth_type_low,
    other => return Err(format!("不支持的 auth.type: {other}")),
  };

  let mut clean_readable = Vec::new();
  for name in &manifest.auth.readable_cookie_names {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed.len() > 64 || trimmed.contains([';', '\r', '\n']) {
      return Err(format!("非法的 readableCookieNames 条目: {name}"));
    }
    if !clean_readable.iter().any(|x| x == trimmed) {
      clean_readable.push(trimmed.to_string());
    }
  }
  manifest.auth.readable_cookie_names = clean_readable;

  let mut clean_caps = Vec::new();
  for cap in &manifest.capabilities {
    let norm = cap.trim().to_ascii_lowercase();
    if !norm.is_empty() && norm.len() <= 48 && !clean_caps.iter().any(|c| c == &norm) {
      clean_caps.push(norm);
    }
  }
  manifest.capabilities = clean_caps;

  for icon_opt in [&mut manifest.icon, &mut manifest.icon_dark] {
    if let Some(raw_name) = icon_opt.clone() {
      let clean = raw_name.trim().to_string();
      if clean.is_empty() {
        *icon_opt = None;
      } else {
        let low = clean.to_ascii_lowercase();
        let ok_ext = low.ends_with(".svg") || low.ends_with(".png") || low.ends_with(".webp");
        let ok_chars = clean
          .bytes()
          .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'));
        if !ok_ext || !ok_chars || clean.contains("..") || clean.len() > 64 {
          return Err(format!("无效的图标文件名: {raw_name}"));
        }
        *icon_opt = Some(clean);
      }
    }
  }

  if let Some(ref color) = manifest.ui.accent_color {
    let clean = color.trim();
    if clean.is_empty() {
      manifest.ui.accent_color = None;
    } else {
      let valid_hex = clean.len() == 7
        && clean.starts_with('#')
        && clean[1..].bytes().all(|b| b.is_ascii_hexdigit());
      if !valid_hex {
        return Err(format!("ui.accentColor 必须是 #RRGGBB 格式: {color}"));
      }
      manifest.ui.accent_color = Some(clean.to_string());
    }
  }

  if manifest.settings_schema.len() > 24 {
    return Err("settingsSchema 最多声明 24 个配置字段".to_string());
  }
  let mut seen_setting_keys: Vec<String> = Vec::new();
  for field in &mut manifest.settings_schema {
    let key = field.key.trim().to_string();
    let valid_key = !key.is_empty()
      && key.len() <= 48
      && key
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'));
    if !valid_key {
      return Err(format!("settingsSchema 字段 key 无效: {}", field.key));
    }
    if seen_setting_keys.iter().any(|k| k == &key) {
      return Err(format!("settingsSchema 存在重复字段 key: {key}"));
    }
    seen_setting_keys.push(key.clone());
    field.key = key;
    field.label = field.label.trim().to_string();
    if field.label.is_empty() {
      field.label = field.key.clone();
    }
    let ft = field.field_type.trim().to_ascii_lowercase();
    field.field_type = match ft.as_str() {
      "" | "text" => "text".to_string(),
      "secret" | "password" => "secret".to_string(),
      "select" => {
        if field.options.is_empty() {
          return Err(format!("settingsSchema 下拉字段 {} 缺少 options", field.key));
        }
        "select".to_string()
      }
      "boolean" | "bool" => "boolean".to_string(),
      "number" | "int" | "float" => "number".to_string(),
      other => return Err(format!("settingsSchema 不支持的字段类型: {other}")),
    };
  }

  if manifest.mode == "local_bridge" {
    if !manifest.permissions.allow_local_bridge {
      return Err("local_bridge 模式必须声明 permissions.allowLocalBridge = true".to_string());
    }
    let cfg = manifest
      .local_bridge
      .as_ref()
      .ok_or_else(|| "local_bridge 模式缺少 localBridge 配置".to_string())?;
    validate_local_bridge_config(cfg)?;
  } else if manifest.permissions.allow_local_bridge {
    if let Some(ref cfg) = manifest.local_bridge {
      validate_local_bridge_config(cfg)?;
    }
  }

  Ok(())
}

fn sanitize_and_encode_icon(filename: &str, bytes: &[u8]) -> Result<String, String> {
  if bytes.is_empty() {
    return Err("图标文件为空".to_string());
  }
  if bytes.len() > MAX_ICON_BYTES {
    return Err(format!("图标大小超过 {}KB 上限", MAX_ICON_BYTES / 1024));
  }
  let lower_name = filename.to_ascii_lowercase();
  if lower_name.ends_with(".svg") {
    let text = std::str::from_utf8(bytes).map_err(|_| "SVG 图标必须是 UTF-8 文本".to_string())?;
    let low = text.to_ascii_lowercase();
    if !low.contains("<svg") {
      return Err("SVG 图标缺少 <svg> 根节点".to_string());
    }
    let low_scrubbed = low
      .replace("http://www.w3.org/2000/svg", "")
      .replace("https://www.w3.org/2000/svg", "")
      .replace("http://www.w3.org/1999/xlink", "")
      .replace("https://www.w3.org/1999/xlink", "");
    for bad in [
      "<script",
      "<foreignobject",
      "<iframe",
      "<object",
      "<embed",
      "<animate",
      "<set",
      "&#",
      "javascript:",
      "vbscript:",
      "data:",
      "xlink:href",
      "@import",
      "http://",
      "https://",
    ] {
      if low_scrubbed.contains(bad) {
        return Err(format!("SVG 图标包含危险内容: {bad}"));
      }
    }
    if has_svg_inline_event_handler(&low) {
      return Err("SVG 图标不允许包含内联事件属性".to_string());
    }
    let b64 = STANDARD.encode(bytes);
    return Ok(format!("data:image/svg+xml;base64,{b64}"));
  }
  if lower_name.ends_with(".png") {
    const PNG_MAGIC: &[u8] = &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
    if !bytes.starts_with(PNG_MAGIC) {
      return Err("PNG 图标文件头无效".to_string());
    }
    return Ok(format!("data:image/png;base64,{}", STANDARD.encode(bytes)));
  }
  if lower_name.ends_with(".webp") {
    if bytes.len() < 12 || &bytes[..4] != b"RIFF" || &bytes[8..12] != b"WEBP" {
      return Err("WebP 图标文件头无效".to_string());
    }
    return Ok(format!("data:image/webp;base64,{}", STANDARD.encode(bytes)));
  }
  Err("图标仅支持 .svg / .png / .webp".to_string())
}

fn has_svg_inline_event_handler(lower_svg: &str) -> bool {
  let bytes = lower_svg.as_bytes();
  for i in 0..bytes.len().saturating_sub(4) {
    let prev_ws = i == 0 || bytes[i - 1].is_ascii_whitespace() || bytes[i - 1] == b'<';
    if prev_ws && bytes[i] == b'o' && bytes[i + 1] == b'n' {
      let mut j = i + 2;
      while j < bytes.len() && bytes[j].is_ascii_alphabetic() {
        j += 1;
      }
      if j > i + 2 {
        while j < bytes.len() && bytes[j].is_ascii_whitespace() {
          j += 1;
        }
        if j < bytes.len() && bytes[j] == b'=' {
          return true;
        }
      }
    }
  }
  false
}

fn is_allowed_archive_entry_name(name: &str) -> bool {
  let low = name.to_ascii_lowercase();
  if matches!(
    low.as_str(),
    "manifest.json"
      | "adapter.json"
      | "protocol.json"
      | "protocol.js"
      | "icon.svg"
      | "icon.png"
      | "icon.webp"
      | "icon-dark.svg"
      | "icon-dark.png"
      | "icon-dark.webp"
      | "readme.md"
  ) {
    return true;
  }
  let is_root_icon = (low.ends_with(".svg") || low.ends_with(".png") || low.ends_with(".webp"))
    && low.len() <= 64
    && low
      .bytes()
      .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'));
  is_root_icon
}

fn validate_protocol_script_bytes(bytes: &[u8]) -> Result<(), String> {
  if !allow_unverified_plugins() && current_platform() == "ios" {
    return Err("iOS App Store 渠道不支持动态协议脚本 protocol.js".to_string());
  }
  let text =
    std::str::from_utf8(bytes).map_err(|_| "protocol.js 必须是 UTF-8 文本".to_string())?;
  let _ = plugin_codec_sandbox::validate_codec_script(text)?;
  Ok(())
}

fn extract_icon_from_raw_files(
  raw_files: &HashMap<String, Vec<u8>>,
  declared: Option<&str>,
  fallbacks: &[&str],
) -> Result<Option<String>, String> {
  if let Some(name) = declared {
    let key = name.to_ascii_lowercase();
    if let Some(bytes) = raw_files.get(&key) {
      return Ok(Some(sanitize_and_encode_icon(&key, bytes)?));
    }
  }
  for name in fallbacks {
    if let Some(bytes) = raw_files.get(*name) {
      return Ok(Some(sanitize_and_encode_icon(name, bytes)?));
    }
  }
  Ok(None)
}

fn normalize_zip_entry_path(raw: &str) -> Result<String, String> {
  if raw.contains('\\') || raw.starts_with('/') || raw.contains('\0') {
    return Err(format!("插件包包含非法路径: {raw}"));
  }
  let trimmed = raw.trim_end_matches('/');
  let parts: Vec<&str> = trimmed.split('/').collect();
  if parts.iter().any(|p| p.is_empty() || *p == "." || *p == "..") {
    return Err(format!("插件包包含越权相对路径: {raw}"));
  }
  Ok(trimmed.to_string())
}

struct ExtractedPackageFiles {
  manifest: AgentPluginManifest,
  icon_data_url: Option<String>,
  icon_dark_data_url: Option<String>,
  has_protocol_script: bool,
  raw_files: HashMap<String, Vec<u8>>,
  sha256: String,
}

fn parse_dhpkg_zip_bytes(zip_bytes: &[u8]) -> Result<ExtractedPackageFiles, String> {
  if zip_bytes.len() > MAX_DHPKG_COMPRESSED_BYTES {
    return Err(format!(
      "插件压缩包大小超过 {}MB 上限",
      MAX_DHPKG_COMPRESSED_BYTES / (1024 * 1024)
    ));
  }
  let sha256 = hex_sha256(zip_bytes);
  let cursor = Cursor::new(zip_bytes);
  let mut archive = ZipArchive::new(cursor).map_err(|e| format!("无法打开插件包 ZIP: {e}"))?;
  if archive.len() > MAX_DHPKG_FILES {
    return Err(format!("插件包文件数量超过 {MAX_DHPKG_FILES} 个上限"));
  }

  let mut normalized_entries: Vec<(usize, String)> = Vec::new();
  for i in 0..archive.len() {
    let entry = archive
      .by_index(i)
      .map_err(|e| format!("读取压缩包条目失败: {e}"))?;
    if entry.is_symlink() {
      return Err("插件包禁止包含符号链接".to_string());
    }
    if let Some(mode) = entry.unix_mode() {
      if (mode & 0o170000) == 0o120000 {
        return Err("插件包禁止包含符号链接".to_string());
      }
    }
    if entry.is_dir() {
      let _ = normalize_zip_entry_path(entry.name())?;
      continue;
    }
    let clean = normalize_zip_entry_path(entry.name())?;
    normalized_entries.push((i, clean));
  }

  // 允许单层共同根目录包装（例如 plugin-foo/manifest.json），禁止深层嵌套目录
  let first_root: Option<String> = normalized_entries
    .first()
    .and_then(|(_, p)| p.split_once('/').map(|(r, _)| r.to_string()));
  let strip_shared_root = first_root.as_ref().is_some_and(|root| {
    normalized_entries
      .iter()
      .all(|(_, p)| p.starts_with(&format!("{root}/")) && p.matches('/').count() == 1)
  });

  let mut total_uncompressed: usize = 0;
  let mut raw_files: HashMap<String, Vec<u8>> = HashMap::new();
  for (idx, rel_orig) in normalized_entries {
    let rel = if strip_shared_root {
      rel_orig
        .split_once('/')
        .map(|(_, rest)| rest.to_string())
        .unwrap_or(rel_orig)
    } else {
      rel_orig
    };
    if rel.contains('/') || !is_allowed_archive_entry_name(&rel) {
      return Err(format!("插件包包含未授权的文件路径: {rel}"));
    }
    let key = rel.to_ascii_lowercase();
    if raw_files.contains_key(&key) {
      return Err(format!("插件包存在重复文件: {rel}"));
    }
    let mut entry = archive
      .by_index(idx)
      .map_err(|e| format!("读取压缩包条目失败: {e}"))?;
    let mut buf = Vec::new();
    let mut limited = (&mut entry).take((MAX_DHPKG_UNCOMPRESSED_BYTES + 1) as u64);
    limited
      .read_to_end(&mut buf)
      .map_err(|e| format!("解压插件文件失败: {e}"))?;
    total_uncompressed = total_uncompressed.saturating_add(buf.len());
    if total_uncompressed > MAX_DHPKG_UNCOMPRESSED_BYTES {
      return Err(format!(
        "插件包解压后超过 {}MB 上限",
        MAX_DHPKG_UNCOMPRESSED_BYTES / (1024 * 1024)
      ));
    }
    raw_files.insert(key, buf);
  }

  let manifest_bytes = raw_files
    .get("manifest.json")
    .ok_or_else(|| "插件包缺少 manifest.json".to_string())?;
  let mut manifest: AgentPluginManifest = serde_json::from_slice(manifest_bytes)
    .map_err(|e| format!("解析 manifest.json 失败: {e}"))?;
  validate_and_normalize_manifest(&mut manifest)?;

  let has_protocol_script = if let Some(js_bytes) = raw_files.get("protocol.js") {
    validate_protocol_script_bytes(js_bytes)?;
    true
  } else {
    false
  };

  if let Some(adapter_bytes) = raw_files.get("adapter.json") {
    let mut cfg: SiteAdapterConfig = serde_json::from_slice(adapter_bytes)
      .map_err(|e| format!("解析 adapter.json 失败: {e}"))?;
    normalize_plugin_site_adapter(&manifest, &mut cfg)?;
  } else if let Some(mut cfg) = manifest.adapter.clone() {
    normalize_plugin_site_adapter(&manifest, &mut cfg)?;
  }

  let has_protocol = if let Some(proto_bytes) = raw_files.get("protocol.json") {
    let spec: ProtocolSpec = serde_json::from_slice(proto_bytes)
      .map_err(|e| format!("解析 protocol.json 失败: {e}"))?;
    validate_protocol_spec(&manifest, &spec)?;
    true
  } else if let Some(spec) = manifest.protocol.clone() {
    validate_protocol_spec(&manifest, &spec)?;
    true
  } else {
    false
  } || has_protocol_script;

  if manifest.mode == "protocol" && !has_protocol {
    return Err("protocol 模式插件必须提供 protocol.json、protocol.js 或 manifest.protocol".to_string());
  }

  let icon_data_url = extract_icon_from_raw_files(
    &raw_files,
    manifest.icon.as_deref(),
    &["icon.svg", "icon.png", "icon.webp"],
  )?;
  let icon_dark_data_url = extract_icon_from_raw_files(
    &raw_files,
    manifest.icon_dark.as_deref(),
    &["icon-dark.svg", "icon-dark.png", "icon-dark.webp"],
  )?;

  Ok(ExtractedPackageFiles {
    manifest,
    icon_data_url,
    icon_dark_data_url,
    has_protocol_script,
    raw_files,
    sha256,
  })
}

fn parse_single_json_package(json_bytes: &[u8]) -> Result<ExtractedPackageFiles, String> {
  if json_bytes.len() > MAX_DHPKG_COMPRESSED_BYTES {
    return Err("单文件插件 JSON 大小超限".to_string());
  }
  let sha256 = hex_sha256(json_bytes);
  let val: Value = serde_json::from_slice(json_bytes)
    .map_err(|e| format!("解析插件 JSON 失败: {e}"))?;
  let mut manifest: AgentPluginManifest = if let Some(m) = val.get("manifest") {
    serde_json::from_value(m.clone()).map_err(|e| format!("解析 manifest 字段失败: {e}"))?
  } else {
    serde_json::from_value(val.clone()).map_err(|e| format!("解析插件清单失败: {e}"))?
  };
  if let Some(a) = val.get("adapter") {
    if manifest.adapter.is_none() && a.is_object() {
      manifest.adapter =
        Some(serde_json::from_value(a.clone()).map_err(|e| format!("adapter 格式无效: {e}"))?);
    }
  }
  if let Some(p) = val.get("protocol") {
    if manifest.protocol.is_none() && p.is_object() {
      manifest.protocol =
        Some(serde_json::from_value(p.clone()).map_err(|e| format!("protocol 格式无效: {e}"))?);
    }
  }
  validate_and_normalize_manifest(&mut manifest)?;

  if let Some(mut cfg) = manifest.adapter.clone() {
    normalize_plugin_site_adapter(&manifest, &mut cfg)?;
  }
  let has_protocol = if let Some(spec) = manifest.protocol.clone() {
    validate_protocol_spec(&manifest, &spec)?;
    true
  } else {
    false
  };
  if manifest.mode == "protocol" && !has_protocol {
    return Err("protocol 模式插件必须提供 protocol 声明".to_string());
  }

  let mut raw_files = HashMap::new();
  let manifest_bytes =
    serde_json::to_vec_pretty(&manifest).map_err(|e| format!("序列化插件失败: {e}"))?;
  raw_files.insert("manifest.json".to_string(), manifest_bytes);

  Ok(ExtractedPackageFiles {
    manifest,
    icon_data_url: None,
    icon_dark_data_url: None,
    has_protocol_script: false,
    raw_files,
    sha256,
  })
}

fn parse_dev_directory_package(dir: &Path) -> Result<ExtractedPackageFiles, String> {
  if !dir.is_dir() {
    return Err("指定的开发插件路径不是有效目录".to_string());
  }
  let manifest_path = dir.join("manifest.json");
  let manifest_bytes =
    fs::read(&manifest_path).map_err(|e| format!("读取 manifest.json 失败: {e}"))?;
  let mut manifest: AgentPluginManifest = serde_json::from_slice(&manifest_bytes)
    .map_err(|e| format!("解析 manifest.json 失败: {e}"))?;
  validate_and_normalize_manifest(&mut manifest)?;

  let mut raw_files = HashMap::new();
  raw_files.insert("manifest.json".to_string(), manifest_bytes.clone());

  let mut hasher = Sha256::new();
  hasher.update(&manifest_bytes);

  if dir.join("adapter.json").is_file() {
    let bytes =
      fs::read(dir.join("adapter.json")).map_err(|e| format!("读取 adapter.json 失败: {e}"))?;
    hasher.update(&bytes);
    raw_files.insert("adapter.json".to_string(), bytes.clone());
    let mut cfg: SiteAdapterConfig =
      serde_json::from_slice(&bytes).map_err(|e| format!("解析 adapter.json 失败: {e}"))?;
    normalize_plugin_site_adapter(&manifest, &mut cfg)?;
  } else if let Some(mut cfg) = manifest.adapter.clone() {
    normalize_plugin_site_adapter(&manifest, &mut cfg)?;
  }

  let has_protocol = if dir.join("protocol.json").is_file() {
    let bytes =
      fs::read(dir.join("protocol.json")).map_err(|e| format!("读取 protocol.json 失败: {e}"))?;
    hasher.update(&bytes);
    raw_files.insert("protocol.json".to_string(), bytes.clone());
    let spec: ProtocolSpec =
      serde_json::from_slice(&bytes).map_err(|e| format!("解析 protocol.json 失败: {e}"))?;
    validate_protocol_spec(&manifest, &spec)?;
    true
  } else if let Some(spec) = manifest.protocol.clone() {
    validate_protocol_spec(&manifest, &spec)?;
    true
  } else {
    false
  };

  let has_protocol_script = if dir.join("protocol.js").is_file() {
    let bytes =
      fs::read(dir.join("protocol.js")).map_err(|e| format!("读取 protocol.js 失败: {e}"))?;
    validate_protocol_script_bytes(&bytes)?;
    hasher.update(&bytes);
    raw_files.insert("protocol.js".to_string(), bytes);
    true
  } else {
    false
  };

  let has_protocol = has_protocol || has_protocol_script;
  if manifest.mode == "protocol" && !has_protocol {
    return Err("protocol 模式插件必须提供 protocol.json、protocol.js 或 manifest.protocol".to_string());
  }

  let mut icon_data_url = None;
  let mut light_candidates: Vec<String> = Vec::new();
  if let Some(ref declared) = manifest.icon {
    light_candidates.push(declared.clone());
  }
  for fallback in ["icon.svg", "icon.png", "icon.webp"] {
    if !light_candidates.iter().any(|x| x.eq_ignore_ascii_case(fallback)) {
      light_candidates.push(fallback.to_string());
    }
  }
  for icon_name in &light_candidates {
    let p = dir.join(icon_name);
    if p.is_file() {
      let bytes = fs::read(&p).map_err(|e| format!("读取图标 {icon_name} 失败: {e}"))?;
      icon_data_url = Some(sanitize_and_encode_icon(icon_name, &bytes)?);
      hasher.update(&bytes);
      raw_files.insert(icon_name.to_ascii_lowercase(), bytes);
      break;
    }
  }

  let mut icon_dark_data_url = None;
  let mut dark_candidates: Vec<String> = Vec::new();
  if let Some(ref declared) = manifest.icon_dark {
    dark_candidates.push(declared.clone());
  }
  for fallback in ["icon-dark.svg", "icon-dark.png", "icon-dark.webp"] {
    if !dark_candidates.iter().any(|x| x.eq_ignore_ascii_case(fallback)) {
      dark_candidates.push(fallback.to_string());
    }
  }
  for icon_name in &dark_candidates {
    let p = dir.join(icon_name);
    if p.is_file() {
      let bytes = fs::read(&p).map_err(|e| format!("读取暗色图标 {icon_name} 失败: {e}"))?;
      icon_dark_data_url = Some(sanitize_and_encode_icon(icon_name, &bytes)?);
      hasher.update(&bytes);
      raw_files.insert(icon_name.to_ascii_lowercase(), bytes);
      break;
    }
  }

  let sha256 = encode_hex(&hasher.finalize());
  Ok(ExtractedPackageFiles {
    manifest,
    icon_data_url,
    icon_dark_data_url,
    has_protocol_script,
    raw_files,
    sha256,
  })
}

fn normalize_plugin_site_adapter(
  manifest: &AgentPluginManifest,
  cfg: &mut SiteAdapterConfig,
) -> Result<(), String> {
  cfg.id = format!("plugin.{}", manifest.id);
  if cfg.name.trim().is_empty() {
    cfg.name = manifest.name.clone();
  }
  if cfg.host_patterns.is_empty() {
    cfg.host_patterns = manifest.permissions.allowed_hosts.clone();
  } else {
    for pat in &cfg.host_patterns {
      let clean = pat.trim().trim_start_matches("*.").to_ascii_lowercase();
      if is_forbidden_or_private_host(&clean)
        || !manifest
          .permissions
          .allowed_hosts
          .iter()
          .any(|ah| host_matches(&clean, ah))
      {
        return Err(format!(
          "adapter.hostPatterns「{pat}」超出 manifest.permissions.allowedHosts 声明范围"
        ));
      }
    }
  }
  Ok(())
}

fn validate_protocol_spec(
  manifest: &AgentPluginManifest,
  spec: &ProtocolSpec,
) -> Result<(), String> {
  for req_opt in [&spec.send_message, &spec.check_auth, &spec.fetch_quota] {
    if let Some(req) = req_opt {
      let url_for_check = req
        .url
        .replace("{{threadId}}", "sample")
        .replace("{{model}}", "sample");
      if manifest.mode == "local_bridge" {
        if !url_for_check.starts_with("http://127.0.0.1:")
          && !url_for_check.starts_with("http://localhost:")
        {
          validate_https_public_url(&url_for_check, &manifest.permissions.allowed_hosts)?;
        }
      } else {
        validate_https_public_url(&url_for_check, &manifest.permissions.allowed_hosts)?;
      }
    }
  }
  if let Some(ref up) = spec.upload_file {
    let url_for_check = up
      .url
      .replace("{{threadId}}", "sample")
      .replace("{{model}}", "sample");
    if manifest.mode == "local_bridge" {
      if !url_for_check.starts_with("http://127.0.0.1:")
        && !url_for_check.starts_with("http://localhost:")
      {
        validate_https_public_url(&url_for_check, &manifest.permissions.allowed_hosts)?;
      }
    } else {
      validate_https_public_url(&url_for_check, &manifest.permissions.allowed_hosts)?;
    }
  }
  Ok(())
}

fn hex_sha256(bytes: &[u8]) -> String {
  let digest = Sha256::digest(bytes);
  encode_hex(&digest)
}

fn encode_hex(bytes: &[u8]) -> String {
  const HEX: &[u8; 16] = b"0123456789abcdef";
  let mut out = String::with_capacity(bytes.len() * 2);
  for b in bytes {
    out.push(HEX[(b >> 4) as usize] as char);
    out.push(HEX[(b & 0x0f) as usize] as char);
  }
  out
}

fn verify_signed_registry_with_key(
  version: i64,
  raw_payload: &str,
  signature_b64: &str,
  public_key_b64: &str,
) -> Result<RemotePluginRegistryPayload, String> {
  if version <= 0 || raw_payload.trim().is_empty() || signature_b64.trim().is_empty() {
    return Err("官方插件市场签名字段不完整".to_string());
  }
  let pk_bytes = URL_SAFE_NO_PAD
    .decode(public_key_b64.trim())
    .map_err(|e| format!("解析官方插件公钥失败: {e}"))?;
  let pk_arr: [u8; 32] = pk_bytes
    .try_into()
    .map_err(|_| "官方插件公钥长度不是 32 字节".to_string())?;
  let vk = VerifyingKey::from_bytes(&pk_arr)
    .map_err(|e| format!("无效的官方插件公钥: {e}"))?;
  let sig_bytes = URL_SAFE_NO_PAD
    .decode(signature_b64.trim())
    .map_err(|e| format!("解码插件索引签名失败: {e}"))?;
  let sig_arr: [u8; 64] = sig_bytes
    .try_into()
    .map_err(|_| "插件索引签名长度无效".to_string())?;
  let sig = Signature::from_bytes(&sig_arr);
  let msg = format!("{PLUGIN_SIGN_PREFIX}.{version}.{raw_payload}");
  vk.verify(msg.as_bytes(), &sig)
    .map_err(|_| "官方插件索引签名校验失败".to_string())?;
  serde_json::from_str::<RemotePluginRegistryPayload>(raw_payload)
    .map_err(|e| format!("解析已签名插件索引失败: {e}"))
}

fn revocations_match_version(spec: &str, version: &str) -> bool {
  let s = spec.trim();
  if s.is_empty() || s == "*" {
    return true;
  }
  s.split(',').any(|part| part.trim() == version.trim())
}

pub fn is_platform_supported(platforms: &[String], mode: &str) -> bool {
  let cur = current_platform();
  if mode.eq_ignore_ascii_case("local_bridge") && cur != "desktop" {
    return false;
  }
  if platforms.is_empty() {
    return true;
  }
  platforms.iter().any(|p| p.eq_ignore_ascii_case(cur))
}

pub fn requires_fingerprint_browser(provider_id: &ProviderId) -> bool {
  let Some(plugin_id) = provider_id.plugin_id() else {
    return false;
  };
  let Ok(guard) = active_runtimes().read() else {
    return false;
  };
  guard.get(plugin_id).is_some_and(|rt| {
    rt.record.enabled
      && !rt.record.revoked
      && rt.record.manifest.auth.require_fingerprint_browser
  })
}

pub fn is_protocol_capable(provider_id: &ProviderId) -> bool {
  let Some(plugin_id) = provider_id.plugin_id() else {
    return false;
  };
  let Ok(guard) = active_runtimes().read() else {
    return false;
  };
  guard.get(plugin_id).is_some_and(|rt| {
    rt.record.enabled
      && !rt.record.revoked
      && rt.record.platform_supported
      && matches!(
        rt.record.manifest.mode.as_str(),
        "protocol" | "local_bridge"
      )
  })
}

pub fn is_plugin_media_download_host(provider_id: &ProviderId, host: &str) -> bool {
  let Some(plugin_id) = provider_id.plugin_id() else {
    return false;
  };
  let Ok(guard) = active_runtimes().read() else {
    return false;
  };
  guard.get(plugin_id).is_some_and(|rt| {
    rt.record.enabled
      && !rt.record.revoked
      && rt.record.platform_supported
      && rt
        .record
        .manifest
        .permissions
        .media_download_hosts
        .iter()
        .any(|mh| host_matches(host, mh))
  })
}

pub fn reload_and_sync_plugins(app_data_dir: &Path) -> AgentPluginsSnapshot {
  let mut store = load_store(app_data_dir);
  let cur_platform = current_platform().to_string();
  let mut runtimes: HashMap<String, LoadedPluginRuntime> = HashMap::new();
  let mut provider_specs: Vec<ProviderSpec> = Vec::new();
  let mut site_adapters: Vec<SiteAdapterConfig> = Vec::new();

  for rec in &mut store.installed {
    rec.platform_supported =
      is_platform_supported(&rec.manifest.platforms, &rec.manifest.mode);
    if !rec.enabled || rec.revoked || !rec.platform_supported {
      continue;
    }
    if rec.source_kind == "dev_dir" && !allow_unverified_plugins() {
      continue;
    }
    if rec.manifest.id.starts_with("official.") && rec.trust_level != "official" {
      continue;
    }

    let dir = if rec.source_kind == "dev_dir" {
      rec
        .dev_path
        .as_deref()
        .map(PathBuf::from)
        .unwrap_or_else(|| installed_version_dir(app_data_dir, &rec.id, &rec.version))
    } else {
      installed_version_dir(app_data_dir, &rec.id, &rec.version)
    };
    let mut adapter = if dir.join("adapter.json").is_file() {
      fs::read(dir.join("adapter.json"))
        .ok()
        .and_then(|b| serde_json::from_slice::<SiteAdapterConfig>(&b).ok())
    } else {
      rec.manifest.adapter.clone()
    };
    if let Some(ref mut a) = adapter {
      if normalize_plugin_site_adapter(&rec.manifest, a).is_err() {
        adapter = None;
      }
    }

    let protocol = if dir.join("protocol.json").is_file() {
      fs::read(dir.join("protocol.json"))
        .ok()
        .and_then(|b| serde_json::from_slice::<ProtocolSpec>(&b).ok())
    } else {
      rec.manifest.protocol.clone()
    }
    .filter(|p| validate_protocol_spec(&rec.manifest, p).is_ok());

    let protocol_script = if dir.join("protocol.js").is_file() {
      fs::read(dir.join("protocol.js"))
        .ok()
        .filter(|b| validate_protocol_script_bytes(b).is_ok())
        .and_then(|b| String::from_utf8(b).ok())
    } else {
      None
    };

    let Some(pid) = ProviderId::from_plugin_id(&rec.id) else {
      continue;
    };
    let status_text = match rec.manifest.mode.as_str() {
      "protocol" => "⚡ 插件原生协议",
      "local_bridge" => "🔌 本地协议桥",
      _ => "🧩 插件网页隔离",
    };
    let callback_origins = if rec.manifest.auth.callback_origins.is_empty() {
      Url::parse(&rec.manifest.entry_url)
        .ok()
        .map(|u| vec![u.origin().ascii_serialization()])
        .unwrap_or_default()
    } else {
      rec.manifest.auth.callback_origins.clone()
    };
    let cookie_hosts = if rec.manifest.permissions.cookie_hosts.is_empty() {
      rec.manifest.permissions.allowed_hosts.clone()
    } else {
      rec.manifest.permissions.cookie_hosts.clone()
    };

    provider_specs.push(ProviderSpec {
      info: ProviderInfo {
        id: pid,
        name: rec.manifest.name.clone(),
        short_name: rec.manifest.short_name.clone(),
        enabled: true,
        status_text: status_text.to_string(),
        entry_url: rec.manifest.entry_url.clone(),
        homepage_url: rec
          .manifest
          .homepage_url
          .clone()
          .unwrap_or_else(|| rec.manifest.entry_url.clone()),
        callback_origins,
        verified_methods: vec!["cookie".to_string()],
        is_custom: false,
        is_plugin: true,
        plugin_mode: Some(rec.manifest.mode.clone()),
        plugin_auth_type: Some(rec.manifest.auth.r#type.clone()),
        login_url: rec.manifest.auth.login_url.clone(),
        prefers_fingerprint_browser: rec.manifest.auth.require_fingerprint_browser
          || rec
            .manifest
            .capabilities
            .iter()
            .any(|c| c.eq_ignore_ascii_case("fingerprint_browser")),
        require_fingerprint_browser: rec.manifest.auth.require_fingerprint_browser,
        icon_data_url: rec.icon_data_url.clone(),
        icon_dark_data_url: rec.icon_dark_data_url.clone(),
        icon_full_bleed: rec.manifest.ui.icon_full_bleed,
        icon_mono_dark: rec.manifest.ui.icon_mono_dark,
        accent_color: rec.manifest.ui.accent_color.clone(),
        pin_to_sidebar: rec.manifest.ui.pin_to_sidebar,
        plugin_settings_schema: rec.manifest.settings_schema.clone(),
      },
      allowed_hosts: rec.manifest.permissions.allowed_hosts.clone(),
      cookie_hosts_override: Some(cookie_hosts),
    });

    if let Some(ref a) = adapter {
      site_adapters.push(a.clone());
    }
    runtimes.insert(
      rec.id.clone(),
      LoadedPluginRuntime {
        record: rec.clone(),
        protocol,
        protocol_script,
      },
    );
  }

  if let Ok(mut guard) = active_runtimes().write() {
    *guard = runtimes;
  }
  sync_plugin_providers(provider_specs);
  sync_plugin_site_adapters(site_adapters);

  AgentPluginsSnapshot {
    platform: cur_platform,
    allow_unverified_plugins: allow_unverified_plugins(),
    official_market_configured: official_server_base_url().is_some(),
    fingerprint_browser_available: false,
    installed: store.installed,
    sources: store.sources,
  }
}

pub fn get_plugins_snapshot(app_data_dir: &Path) -> AgentPluginsSnapshot {
  let mut store = load_store(app_data_dir);
  for rec in &mut store.installed {
    rec.platform_supported =
      is_platform_supported(&rec.manifest.platforms, &rec.manifest.mode);
  }
  AgentPluginsSnapshot {
    platform: current_platform().to_string(),
    allow_unverified_plugins: allow_unverified_plugins(),
    official_market_configured: official_server_base_url().is_some(),
    fingerprint_browser_available: false,
    installed: store.installed,
    sources: store.sources,
  }
}

pub fn export_synced_plugin_refs(app_data_dir: &Path) -> Vec<crate::storage::SyncedPluginRef> {
  let store = load_store(app_data_dir);
  store
    .installed
    .into_iter()
    .filter(|p| {
      !p.revoked && matches!(p.source_kind.as_str(), "official_market" | "third_party")
    })
    .map(|p| crate::storage::SyncedPluginRef {
      id: p.id,
      version: p.version,
      source_url: p.source_url,
      enabled: p.enabled,
    })
    .collect()
}

pub fn apply_revocations_to_store(
  app_data_dir: &Path,
  revoked_list: &[RevokedPluginEntry],
) -> usize {
  if revoked_list.is_empty() {
    return 0;
  }
  let mut store = load_store(app_data_dir);
  let mut changed = 0usize;
  for rec in &mut store.installed {
    if let Some(entry) = revoked_list
      .iter()
      .find(|r| r.id.eq_ignore_ascii_case(&rec.id) && revocations_match_version(&r.versions, &rec.version))
    {
      let reason = if entry.reason.trim().is_empty() {
        "该插件已被官方市场下架吊销".to_string()
      } else {
        entry.reason.clone()
      };
      if !rec.revoked || rec.revoke_reason.as_deref() != Some(reason.as_str()) {
        rec.revoked = true;
        rec.enabled = false;
        rec.revoke_reason = Some(reason);
        changed += 1;
      }
    }
  }
  if changed > 0 {
    let _ = save_store(app_data_dir, &store);
    reload_and_sync_plugins(app_data_dir);
  }
  changed
}

fn validate_market_source_url(raw: &str) -> Result<(Url, bool), String> {
  let parsed = Url::parse(raw.trim()).map_err(|_| "无效的插件源 URL".to_string())?;
  if !parsed.username().is_empty() || parsed.password().is_some() {
    return Err("插件源地址不允许包含账号密码".to_string());
  }
  let host = parsed
    .host_str()
    .ok_or_else(|| "插件源地址缺少主机名".to_string())?;
  let is_loopback = parsed.scheme() == "http"
    && (host.eq_ignore_ascii_case("127.0.0.1") || host.eq_ignore_ascii_case("localhost"));
  if is_loopback {
    return Ok((parsed, true));
  }
  if parsed.scheme() != "https" {
    return Err("第三方插件源仅支持 HTTPS".to_string());
  }
  validate_public_domain(host)?;
  Ok((parsed, false))
}

fn build_market_http_client(timeout_secs: u64, is_loopback: bool) -> Result<reqwest::Client, String> {
  let mut builder = crate::platform::new_reqwest_client_builder()
    .redirect(reqwest::redirect::Policy::none())
    .connect_timeout(Duration::from_secs(10))
    .timeout(Duration::from_secs(timeout_secs));
  if is_loopback {
    builder = builder.no_proxy();
  } else {
    builder = builder.dns_resolver(crate::protocol_client::public_dns_resolver());
  }
  builder
    .build()
    .map_err(|e| format!("初始化网络客户端失败: {e}"))
}

async fn fetch_bounded_bytes_with_redirects(
  raw_url: &str,
  timeout_secs: u64,
  max_bytes: usize,
  allow_loopback_http: bool,
  if_none_match: Option<&str>,
) -> Result<Option<Vec<u8>>, String> {
  let validate_url = |raw: &str| -> Result<(Url, bool), String> {
    if allow_loopback_http {
      validate_market_source_url(raw)
    } else {
      let parsed = Url::parse(raw.trim()).map_err(|_| "插件下载地址无效".to_string())?;
      if parsed.scheme() != "https" {
        return Err("插件下载地址必须为 HTTPS".to_string());
      }
      if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("插件下载地址不允许包含账号密码".to_string());
      }
      let host = parsed
        .host_str()
        .ok_or_else(|| "插件下载地址缺少主机名".to_string())?;
      validate_public_domain(host)?;
      Ok((parsed, false))
    }
  };

  let (mut cur_url, mut is_loopback) = validate_url(raw_url)?;
  let mut final_resp = None;
  for _hop in 0..=MAX_REDIRECT_HOPS {
    let client = build_market_http_client(timeout_secs, is_loopback)?;
    let mut req = client.get(cur_url.clone());
    if let Some(etag) = if_none_match {
      req = req.header(reqwest::header::IF_NONE_MATCH, etag);
    }
    let resp = req
      .send()
      .await
      .map_err(|e| format!("网络请求失败: {e}"))?;
    if resp.status() == reqwest::StatusCode::NOT_MODIFIED {
      return Ok(None);
    }
    if resp.status().is_redirection() {
      let loc = resp
        .headers()
        .get(reqwest::header::LOCATION)
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| "重定向缺少 Location 头".to_string())?;
      let next_url = cur_url
        .join(loc)
        .map_err(|_| "重定向地址无效".to_string())?;
      let (validated, next_loopback) = validate_url(next_url.as_str())?;
      if !is_loopback && next_loopback {
        return Err("禁止从公网地址重定向到本机回环地址".to_string());
      }
      cur_url = validated;
      is_loopback = next_loopback;
      continue;
    }
    final_resp = Some(resp);
    break;
  }
  let mut resp = final_resp.ok_or_else(|| "重定向次数过多".to_string())?;
  if !resp.status().is_success() {
    return Err(format!("远端返回 HTTP {}", resp.status()));
  }
  if let Some(len) = resp.content_length() {
    if len > max_bytes as u64 {
      return Err(format!(
        "响应体积超过 {}MB 上限",
        max_bytes / (1024 * 1024)
      ));
    }
  }
  let mut buf = Vec::new();
  while let Some(chunk) = resp
    .chunk()
    .await
    .map_err(|e| format!("读取响应内容失败: {e}"))?
  {
    if buf.len().saturating_add(chunk.len()) > max_bytes {
      return Err(format!(
        "响应体积超过 {}MB 上限",
        max_bytes / (1024 * 1024)
      ));
    }
    buf.extend_from_slice(&chunk);
  }
  Ok(Some(buf))
}

pub async fn fetch_market_index(
  app_data_dir: &Path,
  source_url: Option<String>,
  force: bool,
) -> Result<PluginMarketIndexSnapshot, String> {
  let clean_source = source_url
    .map(|s| s.trim().to_string())
    .filter(|s| !s.is_empty());

  if let Some(ref third_url) = clean_source {
    if !allow_unverified_plugins() {
      return Err("当前渠道禁用第三方未签名插件源".to_string());
    }
    let bytes = fetch_bounded_bytes_with_redirects(
      third_url,
      12,
      MAX_DHPKG_COMPRESSED_BYTES,
      true,
      None,
    )
    .await
    .map_err(|e| format!("拉取第三方插件源失败: {e}"))?
    .ok_or_else(|| "第三方插件源返回空响应".to_string())?;
    let val = serde_json::from_slice::<Value>(&bytes)
      .map_err(|e| format!("解析第三方插件源失败: {e}"))?;
    let raw_reg = val.get("registry").cloned().unwrap_or(val);
    let mut payload: RemotePluginRegistryPayload = serde_json::from_value(raw_reg)
      .map_err(|e| format!("第三方插件索引格式无效: {e}"))?;
    for p in &mut payload.plugins {
      // 第三方源一律降级为 unverified，禁止冒充 official / verified
      p.trust_level = "unverified".to_string();
      p.platform_supported = is_platform_supported(&p.platforms, &p.mode);
    }
    payload
      .plugins
      .retain(|p| !p.id.to_ascii_lowercase().starts_with("official."));
    return Ok(PluginMarketIndexSnapshot {
      source_kind: "third_party".to_string(),
      source_url: Some(third_url.clone()),
      signature_verified: false,
      version: 0,
      updated_at_ms: now_ms() as i64,
      plugins: payload.plugins,
      revoked_ids: payload.revoked_ids,
    });
  }

  let Some(base_url) = official_server_base_url() else {
    return Ok(PluginMarketIndexSnapshot {
      source_kind: "official".to_string(),
      source_url: None,
      signature_verified: false,
      version: 0,
      updated_at_ms: 0,
      plugins: Vec::new(),
      revoked_ids: Vec::new(),
    });
  };

  let cache_path = official_cache_file_path(app_data_dir);
  let cached: Option<CachedOfficialIndex> = fs::read_to_string(&cache_path)
    .ok()
    .and_then(|s| serde_json::from_str(&s).ok());
  let cur_ver = if force {
    0
  } else {
    cached.as_ref().map(|c| c.version).unwrap_or(0)
  };

  let etag = (cur_ver > 0).then(|| format!("\"v{cur_ver}\""));
  let index_url = format!("{base_url}/v1/plugins/index");
  let body_opt = fetch_bounded_bytes_with_redirects(
    &index_url,
    10,
    MAX_DHPKG_COMPRESSED_BYTES,
    true,
    etag.as_deref(),
  )
  .await
  .map_err(|e| format!("拉取官方插件市场失败: {e}"))?;

  if body_opt.is_none() {
    if let Some(c) = cached {
      let key_b64 = PRO_PUBLIC_KEY_B64.trim();
      let mut payload = if !key_b64.is_empty() && c.version > 0 {
        verify_signed_registry_with_key(c.version, &c.raw_payload, &c.signature, key_b64)?
      } else {
        RemotePluginRegistryPayload::default()
      };
      for p in &mut payload.plugins {
        p.platform_supported = is_platform_supported(&p.platforms, &p.mode);
      }
      apply_revocations_to_store(app_data_dir, &payload.revoked_ids);
      return Ok(PluginMarketIndexSnapshot {
        source_kind: "official".to_string(),
        source_url: None,
        signature_verified: !key_b64.is_empty() && c.version > 0,
        version: c.version,
        updated_at_ms: c.updated_at_ms,
        plugins: payload.plugins,
        revoked_ids: payload.revoked_ids,
      });
    }
    return Err("官方插件市场返回 304 但本地缓存不存在".to_string());
  }

  let val = serde_json::from_slice::<Value>(&body_opt.unwrap_or_default())
    .map_err(|e| format!("解析官方插件市场响应失败: {e}"))?;
  let version = val.get("version").and_then(|v| v.as_i64()).unwrap_or(0);
  let updated_at_ms = val.get("updatedAtMs").and_then(|v| v.as_i64()).unwrap_or(0);
  let signature = val
    .get("signature")
    .and_then(|v| v.as_str())
    .unwrap_or("")
    .to_string();
  let raw_payload = val
    .get("rawPayload")
    .and_then(|v| v.as_str())
    .unwrap_or("")
    .to_string();

  if version == 0 {
    return Ok(PluginMarketIndexSnapshot {
      source_kind: "official".to_string(),
      source_url: None,
      signature_verified: false,
      version: 0,
      updated_at_ms: 0,
      plugins: Vec::new(),
      revoked_ids: Vec::new(),
    });
  }

  let key_b64 = PRO_PUBLIC_KEY_B64.trim();
  let (mut payload, sig_verified) = if !key_b64.is_empty() {
    let verified =
      verify_signed_registry_with_key(version, &raw_payload, &signature, key_b64)?;
    (verified, true)
  } else {
    let reg_val = val
      .get("registry")
      .cloned()
      .ok_or_else(|| "官方插件市场缺少 registry 字段".to_string())?;
    let parsed: RemotePluginRegistryPayload = serde_json::from_value(reg_val)
      .map_err(|e| format!("解析官方插件市场失败: {e}"))?;
    (parsed, false)
  };

  for p in &mut payload.plugins {
    p.platform_supported = is_platform_supported(&p.platforms, &p.mode);
    if !sig_verified {
      p.trust_level = "unverified".to_string();
    }
  }
  apply_revocations_to_store(app_data_dir, &payload.revoked_ids);

  if sig_verified {
    let cache_obj = CachedOfficialIndex {
      version,
      updated_at_ms,
      signature,
      raw_payload,
    };
    if let Ok(bytes) = serde_json::to_vec_pretty(&cache_obj) {
      let _ = write_bytes_atomic(&cache_path, &bytes);
    }
  }

  Ok(PluginMarketIndexSnapshot {
    source_kind: "official".to_string(),
    source_url: None,
    signature_verified: sig_verified,
    version,
    updated_at_ms,
    plugins: payload.plugins,
    revoked_ids: payload.revoked_ids,
  })
}

fn commit_extracted_plugin(
  app_data_dir: &Path,
  extracted: ExtractedPackageFiles,
  trust_level: &str,
  source_kind: &str,
  source_url: Option<String>,
  dev_path: Option<String>,
  granted: &GrantedPluginPermissions,
) -> Result<AgentPluginsSnapshot, String> {
  if !is_platform_supported(&extracted.manifest.platforms, &extracted.manifest.mode) {
    return Err(format!(
      "插件「{}」不支持当前平台 ({})",
      extracted.manifest.name,
      current_platform()
    ));
  }
  if extracted.manifest.id.starts_with("official.") && trust_level != "official" {
    return Err("未通过官方签名的插件禁止使用 official.* 命名空间".to_string());
  }
  if !allow_unverified_plugins() && trust_level == "unverified" {
    return Err("当前渠道仅允许安装经过官方签名验证的插件".to_string());
  }

  let version_dir =
    installed_version_dir(app_data_dir, &extracted.manifest.id, &extracted.manifest.version);
  if source_kind != "dev_dir" {
    fs::create_dir_all(&version_dir).map_err(|e| format!("创建插件版本目录失败: {e}"))?;
    for (rel, bytes) in &extracted.raw_files {
      write_bytes_atomic(&version_dir.join(rel), bytes)?;
    }
  }

  let mut granted_cookies = Vec::new();
  for req in &granted.readable_cookies {
    if extracted
      .manifest
      .auth
      .readable_cookie_names
      .iter()
      .any(|declared| declared == req)
      && !granted_cookies.contains(req)
    {
      granted_cookies.push(req.clone());
    }
  }
  let granted_bridge = extracted.manifest.permissions.allow_local_bridge
    && granted.allow_local_bridge
    && current_platform() == "desktop";

  let provider_id = ProviderId::from_plugin_id(&extracted.manifest.id)
    .ok_or_else(|| "无效插件 providerId".to_string())?;
  let rec = InstalledAgentPlugin {
    id: extracted.manifest.id.clone(),
    provider_id: provider_id.as_str().to_string(),
    version: extracted.manifest.version.clone(),
    enabled: true,
    trust_level: trust_level.to_string(),
    source_kind: source_kind.to_string(),
    source_url,
    dev_path,
    sha256: extracted.sha256,
    revoked: false,
    revoke_reason: None,
    granted_readable_cookies: granted_cookies,
    granted_local_bridge: granted_bridge,
    icon_data_url: extracted.icon_data_url,
    icon_dark_data_url: extracted.icon_dark_data_url,
    has_protocol_script: extracted.has_protocol_script,
    installed_at_ms: now_ms(),
    platform_supported: true,
    manifest: extracted.manifest,
  };

  let mut store = load_store(app_data_dir);
  if let Some(pos) = store.installed.iter().position(|p| p.id == rec.id) {
    store.installed[pos] = rec;
  } else {
    store.installed.push(rec);
  }
  save_store(app_data_dir, &store)?;
  Ok(reload_and_sync_plugins(app_data_dir))
}

fn is_valid_sha256_hex(raw: &str) -> bool {
  let clean = raw.trim();
  clean.len() == 64 && clean.bytes().all(|b| b.is_ascii_hexdigit())
}

async fn download_market_package_bytes(raw_url: &str) -> Result<Vec<u8>, String> {
  fetch_bounded_bytes_with_redirects(raw_url, 30, MAX_DHPKG_COMPRESSED_BYTES, false, None)
    .await
    .map_err(|e| format!("下载插件包失败: {e}"))?
    .ok_or_else(|| "插件包响应为空".to_string())
}

pub async fn install_plugin_from_market(
  app_data_dir: &Path,
  plugin_id: &str,
  source_url: Option<String>,
  granted: GrantedPluginPermissions,
) -> Result<AgentPluginsSnapshot, String> {
  let clean_id = plugin_id.trim().to_ascii_lowercase();
  let index = fetch_market_index(app_data_dir, source_url.clone(), true).await?;
  let item = index
    .plugins
    .into_iter()
    .find(|p| p.id.eq_ignore_ascii_case(&clean_id))
    .ok_or_else(|| format!("市场中未找到插件: {clean_id}"))?;
  if index
    .revoked_ids
    .iter()
    .any(|r| r.id.eq_ignore_ascii_case(&clean_id) && revocations_match_version(&r.versions, &item.version))
  {
    return Err("该插件版本已被吊销下架，禁止安装".to_string());
  }

  if !allow_unverified_plugins() && (!index.signature_verified || item.trust_level == "unverified") {
    return Err("当前渠道禁用未验签或第三方插件".to_string());
  }

  let effective_trust = if index.source_kind == "official" && index.signature_verified {
    if item.trust_level == "official" {
      "official"
    } else {
      "verified"
    }
  } else {
    "unverified"
  };

  let extracted = if let Some(ref inline_val) = item.inline_package {
    let bytes =
      serde_json::to_vec(inline_val).map_err(|e| format!("序列化内联插件包失败: {e}"))?;
    parse_single_json_package(&bytes)?
  } else if let Some(ref dl_url) = item.download_url {
    let expected_sha = item
      .sha256
      .as_deref()
      .map(str::trim)
      .filter(|s| !s.is_empty())
      .map(|s| s.to_ascii_lowercase());
    if index.source_kind == "official" {
      match expected_sha.as_deref() {
        Some(s) if is_valid_sha256_hex(s) => {}
        _ => {
          return Err("官方市场条目缺少有效的 SHA-256 校验值，已拒绝下载安装".to_string());
        }
      }
    } else if let Some(ref s) = expected_sha {
      if !is_valid_sha256_hex(s) {
        return Err("插件市场条目的 SHA-256 格式无效".to_string());
      }
    }
    let bytes = download_market_package_bytes(dl_url).await?;
    if let Some(ref clean_expected) = expected_sha {
      if hex_sha256(&bytes) != *clean_expected {
        return Err("插件包 SHA-256 校验失败，文件可能已损坏或被篡改".to_string());
      }
    }
    if bytes.starts_with(b"{") {
      parse_single_json_package(&bytes)?
    } else {
      parse_dhpkg_zip_bytes(&bytes)?
    }
  } else {
    return Err("市场条目缺少下载地址或内联定义".to_string());
  };

  if !extracted.manifest.id.eq_ignore_ascii_case(&clean_id) {
    return Err("插件包内 manifest.id 与市场条目标识不一致".to_string());
  }

  let source_kind = if index.source_kind == "official" {
    "official_market"
  } else {
    "third_party"
  };
  commit_extracted_plugin(
    app_data_dir,
    extracted,
    effective_trust,
    source_kind,
    source_url,
    None,
    &granted,
  )
}

fn build_local_preview(
  app_data_dir: &Path,
  manifest: &AgentPluginManifest,
  has_protocol_script: bool,
) -> LocalPluginPreview {
  let store = load_store(app_data_dir);
  let existing = store.installed.iter().find(|p| p.id == manifest.id);
  let added_allowed_hosts = existing
    .map(|ex| {
      manifest
        .permissions
        .allowed_hosts
        .iter()
        .filter(|h| !ex.manifest.permissions.allowed_hosts.iter().any(|eh| eh == *h))
        .cloned()
        .collect()
    })
    .unwrap_or_default();
  let added_cookie_hosts = existing
    .map(|ex| {
      manifest
        .permissions
        .cookie_hosts
        .iter()
        .filter(|h| !ex.manifest.permissions.cookie_hosts.iter().any(|eh| eh == *h))
        .cloned()
        .collect()
    })
    .unwrap_or_default();
  let added_readable_cookies = existing
    .map(|ex| {
      manifest
        .auth
        .readable_cookie_names
        .iter()
        .filter(|c| !ex.granted_readable_cookies.iter().any(|ec| ec == *c))
        .cloned()
        .collect()
    })
    .unwrap_or_default();
  let added_local_bridge = existing
    .map(|ex| manifest.permissions.allow_local_bridge && !ex.granted_local_bridge)
    .unwrap_or(false);
  LocalPluginPreview {
    id: manifest.id.clone(),
    name: manifest.name.clone(),
    version: manifest.version.clone(),
    mode: manifest.mode.clone(),
    auth_type: manifest.auth.r#type.clone(),
    description: manifest.description.clone(),
    allowed_hosts: manifest.permissions.allowed_hosts.clone(),
    cookie_hosts: manifest.permissions.cookie_hosts.clone(),
    readable_cookie_names: manifest.auth.readable_cookie_names.clone(),
    allow_local_bridge: manifest.permissions.allow_local_bridge,
    prefers_fingerprint_browser: manifest
      .capabilities
      .iter()
      .any(|c| c.eq_ignore_ascii_case("fingerprint_browser")),
    has_protocol_script,
    settings_field_count: manifest.settings_schema.len(),
    platform_supported: is_platform_supported(&manifest.platforms, &manifest.mode),
    already_installed_version: existing.map(|ex| ex.version.clone()),
    added_allowed_hosts,
    added_cookie_hosts,
    added_readable_cookies,
    added_local_bridge,
  }
}

pub fn preview_local_plugin_package(
  app_data_dir: &Path,
  file_path: &str,
) -> Result<LocalPluginPreview, String> {
  if !allow_unverified_plugins() {
    return Err("当前发布渠道禁止导入未签名本地插件包".to_string());
  }
  let path = PathBuf::from(file_path.trim());
  let bytes = fs::read(&path).map_err(|e| format!("读取插件包文件失败: {e}"))?;
  let extracted = if path
    .extension()
    .and_then(|e| e.to_str())
    .is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
    || bytes.iter().find(|b| !b.is_ascii_whitespace()) == Some(&b'{')
  {
    parse_single_json_package(&bytes)?
  } else {
    parse_dhpkg_zip_bytes(&bytes)?
  };
  Ok(build_local_preview(
    app_data_dir,
    &extracted.manifest,
    extracted.has_protocol_script,
  ))
}

pub fn preview_dev_plugin_directory(
  app_data_dir: &Path,
  dir_path: &str,
) -> Result<LocalPluginPreview, String> {
  if current_platform() != "desktop" || !allow_unverified_plugins() {
    return Err("开发目录挂载仅支持桌面端且禁止在受限渠道启用".to_string());
  }
  let canonical_dir = fs::canonicalize(dir_path.trim())
    .map_err(|e| format!("无效的插件开发目录: {e}"))?;
  let extracted = parse_dev_directory_package(&canonical_dir)?;
  Ok(build_local_preview(
    app_data_dir,
    &extracted.manifest,
    extracted.has_protocol_script,
  ))
}

const PLUGIN_SETTING_KV_PREFIX: &str = "setting.";

fn resolve_plugin_settings_strings(
  manifest: &AgentPluginManifest,
  kv: &HashMap<String, String>,
) -> HashMap<String, String> {
  let mut out = HashMap::new();
  for field in &manifest.settings_schema {
    let kv_key = format!("{PLUGIN_SETTING_KV_PREFIX}{}", field.key);
    let val = kv
      .get(&kv_key)
      .cloned()
      .or_else(|| field.default_value.clone())
      .unwrap_or_default();
    out.insert(field.key.clone(), val);
  }
  out
}

fn resolve_plugin_settings_json(
  manifest: &AgentPluginManifest,
  kv: &HashMap<String, String>,
) -> Value {
  let mut obj = serde_json::Map::new();
  for field in &manifest.settings_schema {
    let kv_key = format!("{PLUGIN_SETTING_KV_PREFIX}{}", field.key);
    let raw = kv
      .get(&kv_key)
      .cloned()
      .or_else(|| field.default_value.clone())
      .unwrap_or_default();
    let val = match field.field_type.as_str() {
      "boolean" => Value::Bool(matches!(
        raw.trim().to_ascii_lowercase().as_str(),
        "true" | "1" | "yes"
      )),
      "number" => raw
        .trim()
        .parse::<f64>()
        .ok()
        .and_then(serde_json::Number::from_f64)
        .map(Value::Number)
        .unwrap_or_else(|| Value::String(raw)),
      _ => Value::String(raw),
    };
    obj.insert(field.key.clone(), val);
  }
  Value::Object(obj)
}

pub fn get_plugin_account_settings(
  app_data_dir: &Path,
  provider_id: &ProviderId,
  account_uuid: &str,
) -> Result<PluginAccountSettingsSnapshot, String> {
  let runtime = load_active_plugin_runtime(provider_id)?;
  let kv = load_kv_map(app_data_dir, &runtime.record.id, account_uuid);
  let mut values = HashMap::new();
  let mut secret_configured = Vec::new();
  for field in &runtime.record.manifest.settings_schema {
    let kv_key = format!("{PLUGIN_SETTING_KV_PREFIX}{}", field.key);
    if field.field_type == "secret" {
      if kv.get(&kv_key).is_some_and(|v| !v.is_empty()) {
        secret_configured.push(field.key.clone());
      }
      values.insert(field.key.clone(), String::new());
    } else {
      let val = kv
        .get(&kv_key)
        .cloned()
        .or_else(|| field.default_value.clone())
        .unwrap_or_default();
      values.insert(field.key.clone(), val);
    }
  }
  Ok(PluginAccountSettingsSnapshot {
    values,
    secret_configured,
  })
}

pub fn save_plugin_account_settings(
  app_data_dir: &Path,
  provider_id: &ProviderId,
  account_uuid: &str,
  values: HashMap<String, String>,
  clear_secrets: Vec<String>,
) -> Result<PluginAccountSettingsSnapshot, String> {
  let runtime = load_active_plugin_runtime(provider_id)?;
  let mut kv = load_kv_map(app_data_dir, &runtime.record.id, account_uuid);
  for field in &runtime.record.manifest.settings_schema {
    let kv_key = format!("{PLUGIN_SETTING_KV_PREFIX}{}", field.key);
    let incoming = values.get(&field.key).map(|s| s.trim().to_string());
    if field.field_type == "secret" {
      if clear_secrets.iter().any(|k| k == &field.key) {
        kv.remove(&kv_key);
      } else if let Some(val) = incoming {
        if !val.is_empty() {
          kv.insert(kv_key, val);
        }
      }
      continue;
    }
    let Some(val) = incoming else {
      continue;
    };
    if val.is_empty() {
      if field.required && field.default_value.as_deref().unwrap_or("").is_empty() {
        return Err(format!("配置项「{}」不能为空", field.label));
      }
      kv.remove(&kv_key);
      continue;
    }
    match field.field_type.as_str() {
      "select" => {
        if !field.options.iter().any(|opt| opt.value == val) {
          return Err(format!("配置项「{}」的值不在可选范围内", field.label));
        }
        kv.insert(kv_key, val);
      }
      "boolean" => {
        let norm = if matches!(val.to_ascii_lowercase().as_str(), "true" | "1" | "yes") {
          "true"
        } else {
          "false"
        };
        kv.insert(kv_key, norm.to_string());
      }
      "number" => {
        if val.parse::<f64>().is_err() {
          return Err(format!("配置项「{}」必须为数字", field.label));
        }
        kv.insert(kv_key, val);
      }
      _ => {
        kv.insert(kv_key, val);
      }
    }
  }
  save_kv_map(app_data_dir, &runtime.record.id, account_uuid, &kv)?;
  get_plugin_account_settings(app_data_dir, provider_id, account_uuid)
}

pub fn save_plugin_account_api_key(
  app_data_dir: &Path,
  provider_id: &ProviderId,
  account_uuid: &str,
  api_key: &str,
) -> Result<(), String> {
  let plugin_id = provider_id
    .plugin_id()
    .ok_or_else(|| "非插件服务标识".to_string())?;
  let clean = api_key.trim();
  let mut kv = load_kv_map(app_data_dir, plugin_id, account_uuid);
  if clean.is_empty() {
    kv.remove("apiKey");
  } else {
    kv.insert("apiKey".to_string(), clean.to_string());
  }
  save_kv_map(app_data_dir, plugin_id, account_uuid, &kv)
}

pub fn clear_plugin_account_kv(
  app_data_dir: &Path,
  provider_id: &ProviderId,
  account_uuid: &str,
) {
  let Some(plugin_id) = provider_id.plugin_id() else {
    return;
  };
  let path = kv_file_path(app_data_dir, plugin_id, account_uuid);
  if path.exists() {
    let _ = fs::remove_file(path);
  }
}

pub fn import_local_plugin_package(
  app_data_dir: &Path,
  file_path: &str,
  granted: GrantedPluginPermissions,
) -> Result<AgentPluginsSnapshot, String> {
  if !allow_unverified_plugins() {
    return Err("当前发布渠道禁止导入未签名本地插件包".to_string());
  }
  let path = PathBuf::from(file_path.trim());
  let bytes = fs::read(&path).map_err(|e| format!("读取插件包文件失败: {e}"))?;
  let extracted = if path
    .extension()
    .and_then(|e| e.to_str())
    .is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
    || bytes.iter().find(|b| !b.is_ascii_whitespace()) == Some(&b'{')
  {
    parse_single_json_package(&bytes)?
  } else {
    parse_dhpkg_zip_bytes(&bytes)?
  };
  commit_extracted_plugin(
    app_data_dir,
    extracted,
    "unverified",
    "local_file",
    None,
    None,
    &granted,
  )
}

pub fn mount_dev_plugin_directory(
  app_data_dir: &Path,
  dir_path: &str,
  granted: GrantedPluginPermissions,
) -> Result<AgentPluginsSnapshot, String> {
  if current_platform() != "desktop" || !allow_unverified_plugins() {
    return Err("开发目录挂载仅支持桌面端且禁止在受限渠道启用".to_string());
  }
  let canonical_dir = fs::canonicalize(dir_path.trim())
    .map_err(|e| format!("无效的插件开发目录: {e}"))?;
  let extracted = parse_dev_directory_package(&canonical_dir)?;
  commit_extracted_plugin(
    app_data_dir,
    extracted,
    "unverified",
    "dev_dir",
    None,
    Some(canonical_dir.to_string_lossy().to_string()),
    &granted,
  )
}

pub fn reload_dev_plugin(
  app_data_dir: &Path,
  plugin_id: &str,
) -> Result<AgentPluginsSnapshot, String> {
  if current_platform() != "desktop" || !allow_unverified_plugins() {
    return Err("热重载仅支持桌面端开发者模式".to_string());
  }
  let clean_id = plugin_id.trim().to_ascii_lowercase();
  let store = load_store(app_data_dir);
  let existing = store
    .installed
    .into_iter()
    .find(|p| p.id == clean_id)
    .ok_or_else(|| format!("未找到插件: {clean_id}"))?;
  let dev_dir = existing
    .dev_path
    .ok_or_else(|| "仅本地开发目录挂载的插件支持热重载".to_string())?;
  let extracted = parse_dev_directory_package(Path::new(&dev_dir))?;
  if extracted.manifest.id != clean_id {
    return Err("开发目录 manifest.id 发生变化，请重新挂载".to_string());
  }
  let granted = GrantedPluginPermissions {
    readable_cookies: existing.granted_readable_cookies,
    allow_local_bridge: existing.granted_local_bridge,
  };
  commit_extracted_plugin(
    app_data_dir,
    extracted,
    "unverified",
    "dev_dir",
    None,
    Some(dev_dir),
    &granted,
  )
}

pub fn set_plugin_enabled(
  app_data_dir: &Path,
  plugin_id: &str,
  enabled: bool,
) -> Result<AgentPluginsSnapshot, String> {
  let clean_id = plugin_id.trim().to_ascii_lowercase();
  let mut store = load_store(app_data_dir);
  let target = store
    .installed
    .iter_mut()
    .find(|p| p.id == clean_id)
    .ok_or_else(|| format!("未找到插件: {clean_id}"))?;
  if enabled && target.revoked {
    return Err(
      target
        .revoke_reason
        .clone()
        .unwrap_or_else(|| "该插件已被官方下架吊销，无法启用".to_string()),
    );
  }
  target.enabled = enabled;
  save_store(app_data_dir, &store)?;
  Ok(reload_and_sync_plugins(app_data_dir))
}

pub fn uninstall_plugin(
  app_data_dir: &Path,
  plugin_id: &str,
) -> Result<AgentPluginsSnapshot, String> {
  let clean_id = plugin_id.trim().to_ascii_lowercase();
  let mut store = load_store(app_data_dir);
  let prev_len = store.installed.len();
  store.installed.retain(|p| p.id != clean_id);
  if store.installed.len() == prev_len {
    return Err(format!("未找到插件: {clean_id}"));
  }
  save_store(app_data_dir, &store)?;
  let plugin_dir = plugins_root_dir(app_data_dir).join("installed").join(&clean_id);
  if plugin_dir.exists() {
    let _ = fs::remove_dir_all(plugin_dir);
  }
  let kv_dir = plugins_root_dir(app_data_dir).join("kv");
  let kv_prefix = format!("{clean_id}__");
  if let Ok(entries) = fs::read_dir(&kv_dir) {
    for entry in entries.flatten() {
      if entry
        .file_name()
        .to_str()
        .is_some_and(|name| name.starts_with(&kv_prefix))
      {
        let _ = fs::remove_file(entry.path());
      }
    }
  }
  Ok(reload_and_sync_plugins(app_data_dir))
}

pub fn upsert_third_party_source(
  app_data_dir: &Path,
  name: &str,
  url: &str,
) -> Result<AgentPluginsSnapshot, String> {
  if !allow_unverified_plugins() {
    return Err("当前渠道禁用第三方插件源".to_string());
  }
  let clean_name = name.trim().chars().take(40).collect::<String>();
  if clean_name.is_empty() {
    return Err("插件源名称不能为空".to_string());
  }
  let (parsed, _) = validate_market_source_url(url)?;
  let clean_url = parsed.to_string();
  let mut store = load_store(app_data_dir);
  if let Some(existing) = store.sources.iter_mut().find(|s| s.url == clean_url) {
    existing.name = clean_name;
    existing.enabled = true;
  } else {
    store.sources.push(ThirdPartyPluginSource {
      id: Uuid::new_v4().to_string(),
      name: clean_name,
      url: clean_url,
      enabled: true,
      added_at_ms: now_ms(),
    });
  }
  save_store(app_data_dir, &store)?;
  Ok(get_plugins_snapshot(app_data_dir))
}

pub fn remove_third_party_source(
  app_data_dir: &Path,
  source_id: &str,
) -> Result<AgentPluginsSnapshot, String> {
  let clean = source_id.trim();
  let mut store = load_store(app_data_dir);
  store.sources.retain(|s| s.id != clean);
  save_store(app_data_dir, &store)?;
  Ok(get_plugins_snapshot(app_data_dir))
}

fn parse_cookie_map(cookie_header: &str) -> HashMap<String, String> {
  let mut map = HashMap::new();
  for seg in cookie_header.split(';') {
    let trimmed = seg.trim();
    if let Some((k, v)) = trimmed.split_once('=') {
      let key = k.trim();
      if !key.is_empty() {
        map.insert(key.to_string(), v.trim().to_string());
      }
    }
  }
  map
}

fn load_kv_map(app_data_dir: &Path, plugin_id: &str, account_uuid: &str) -> HashMap<String, String> {
  let path = kv_file_path(app_data_dir, plugin_id, account_uuid);
  let Ok(raw) = fs::read_to_string(path) else {
    return HashMap::new();
  };
  serde_json::from_str::<HashMap<String, String>>(&raw).unwrap_or_default()
}

fn save_kv_map(
  app_data_dir: &Path,
  plugin_id: &str,
  account_uuid: &str,
  map: &HashMap<String, String>,
) -> Result<(), String> {
  let bytes = serde_json::to_vec(map).map_err(|e| format!("序列化插件 KV 失败: {e}"))?;
  if bytes.len() > MAX_KV_TOTAL_BYTES {
    return Err("插件私有 KV 存储空间超出 256KB 配额".to_string());
  }
  write_bytes_atomic(&kv_file_path(app_data_dir, plugin_id, account_uuid), &bytes)
}

struct TemplateVars<'a> {
  prompt: &'a str,
  thread_id: &'a str,
  model: &'a str,
  attachments_text: &'a str,
  api_key: &'a str,
  uploaded_file_ids: &'a [String],
  uploaded_file_urls: &'a [String],
  granted_cookies: &'a HashMap<String, String>,
  kv: &'a HashMap<String, String>,
  settings: &'a HashMap<String, String>,
}

fn apply_sandbox_kv_updates(
  kv_map: &mut HashMap<String, String>,
  updates: &HashMap<String, String>,
) -> bool {
  let mut changed = false;
  for (k, v) in updates {
    let key = k.trim();
    if key.is_empty()
      || key == "apiKey"
      || key.starts_with(PLUGIN_SETTING_KV_PREFIX)
      || key.len() > 64
    {
      continue;
    }
    kv_map.insert(key.to_string(), v.clone());
    changed = true;
  }
  changed
}

#[allow(clippy::too_many_arguments)]
fn build_sandbox_ctx_json(
  manifest: &AgentPluginManifest,
  prompt: &str,
  thread_id: &str,
  model: &str,
  attachments_text: &str,
  api_key: &str,
  uploaded_file_ids: &[String],
  uploaded_file_urls: &[String],
  granted_cookies: &HashMap<String, String>,
  kv_map: &HashMap<String, String>,
) -> Value {
  let public_kv: HashMap<String, String> = kv_map
    .iter()
    .filter(|(k, _)| *k != "apiKey" && !k.starts_with(PLUGIN_SETTING_KV_PREFIX))
    .map(|(k, v)| (k.clone(), v.clone()))
    .collect();
  let settings_json = resolve_plugin_settings_json(manifest, kv_map);
  serde_json::json!({
    "prompt": prompt,
    "threadId": thread_id,
    "model": model,
    "attachmentsText": attachments_text,
    "apiKey": api_key,
    "uploadedFileIds": uploaded_file_ids,
    "uploadedFileUrls": uploaded_file_urls,
    "cookies": granted_cookies,
    "kv": public_kv,
    "settings": settings_json,
  })
}

fn build_sandbox_response_json(
  status: u16,
  final_url: &str,
  headers: &reqwest::header::HeaderMap,
  raw_text: &str,
) -> Value {
  let mut header_map = serde_json::Map::new();
  for (k, v) in headers {
    if k.as_str().eq_ignore_ascii_case("set-cookie") {
      continue;
    }
    if let Ok(s) = v.to_str() {
      header_map.insert(k.as_str().to_ascii_lowercase(), Value::String(s.to_string()));
    }
  }
  let parsed_json = serde_json::from_str::<Value>(raw_text).unwrap_or(Value::Null);
  serde_json::json!({
    "status": status,
    "finalUrl": final_url,
    "headers": Value::Object(header_map),
    "text": raw_text,
    "json": parsed_json,
  })
}

fn render_template_string(template: &str, vars: &TemplateVars<'_>) -> String {
  let mut cursor = 0usize;
  let mut out = String::with_capacity(template.len());
  while let Some(rel_start) = template[cursor..].find("{{") {
    let start = cursor + rel_start;
    out.push_str(&template[cursor..start]);
    if let Some(rel_end) = template[start + 2..].find("}}") {
      let end = start + 2 + rel_end;
      let token = &template[start + 2..end];
      if token == "prompt" {
        out.push_str(vars.prompt);
      } else if token == "threadId" {
        out.push_str(vars.thread_id);
      } else if token == "model" {
        out.push_str(vars.model);
      } else if token == "attachmentsText" {
        out.push_str(vars.attachments_text);
      } else if token == "apiKey" {
        out.push_str(vars.api_key);
      } else if token == "uploadedFileId" {
        if let Some(first) = vars.uploaded_file_ids.first() {
          out.push_str(first);
        }
      } else if token == "uploadedFileUrl" {
        if let Some(first) = vars.uploaded_file_urls.first() {
          out.push_str(first);
        }
      } else if let Some(cookie_name) = token.strip_prefix("cookie.") {
        if let Some(val) = vars.granted_cookies.get(cookie_name.trim()) {
          out.push_str(val);
        }
      } else if let Some(kv_key) = token.strip_prefix("kv.") {
        if let Some(val) = vars.kv.get(kv_key.trim()) {
          out.push_str(val);
        }
      } else if let Some(setting_key) = token.strip_prefix("setting.") {
        if let Some(val) = vars.settings.get(setting_key.trim()) {
          out.push_str(val);
        }
      } else {
        out.push_str(&template[start..end + 2]);
      }
      cursor = end + 2;
    } else {
      out.push_str(&template[start..]);
      cursor = template.len();
      break;
    }
  }
  out.push_str(&template[cursor..]);
  out
}

fn render_template_value(val: &Value, vars: &TemplateVars<'_>) -> Value {
  match val {
    Value::String(s) => {
      if s == "{{uploadedFileIds}}" {
        Value::Array(
          vars
            .uploaded_file_ids
            .iter()
            .map(|id| Value::String(id.clone()))
            .collect(),
        )
      } else if s == "{{uploadedFileUrls}}" {
        Value::Array(
          vars
            .uploaded_file_urls
            .iter()
            .map(|u| Value::String(u.clone()))
            .collect(),
        )
      } else {
        Value::String(render_template_string(s, vars))
      }
    }
    Value::Array(arr) => Value::Array(arr.iter().map(|v| render_template_value(v, vars)).collect()),
    Value::Object(obj) => {
      let mut next = serde_json::Map::new();
      for (k, v) in obj {
        next.insert(k.clone(), render_template_value(v, vars));
      }
      Value::Object(next)
    }
    _ => val.clone(),
  }
}

fn extract_json_path<'a>(root: &'a Value, path: &str) -> Option<&'a Value> {
  let clean = path.trim().trim_start_matches("$.");
  if clean.is_empty() {
    return Some(root);
  }
  let mut cur = root;
  for part in clean.split('.') {
    if let Some((field, rest)) = part.split_once('[') {
      if !field.is_empty() {
        cur = cur.get(field)?;
      }
      let idx_str = rest.strip_suffix(']')?;
      let idx: usize = idx_str.parse().ok()?;
      cur = cur.get(idx)?;
    } else if let Ok(idx) = part.parse::<usize>() {
      cur = cur.get(idx)?;
    } else {
      cur = cur.get(part)?;
    }
  }
  Some(cur)
}

fn extract_string_by_path(root: &Value, path: Option<&str>) -> Option<String> {
  let p = path?.trim();
  if p.is_empty() {
    return None;
  }
  for candidate in p.split('|') {
    if let Some(val) = extract_json_path(root, candidate.trim()) {
      match val {
        Value::String(s) if !s.is_empty() => return Some(s.clone()),
        Value::Number(n) => return Some(n.to_string()),
        _ => {}
      }
    }
  }
  None
}

fn build_plugin_no_redirect_client(
  proxy_url: Option<&Url>,
  timeout_secs: u64,
  is_local_bridge: bool,
) -> Result<reqwest::Client, String> {
  let effective_proxy = if is_local_bridge { None } else { proxy_url };
  let is_dynamic = effective_proxy.is_some_and(crate::proxy_bridge::is_dynamic_rotating_proxy);
  let mut builder = crate::platform::new_reqwest_client_builder()
    .user_agent(crate::protocol_client::CHROME_UA)
    .redirect(reqwest::redirect::Policy::none())
    .connect_timeout(Duration::from_secs(10))
    .timeout(Duration::from_secs(timeout_secs));
  if is_dynamic {
    builder = builder.pool_max_idle_per_host(0);
  } else {
    builder = builder
      .pool_idle_timeout(Duration::from_secs(30))
      .pool_max_idle_per_host(4);
  }
  if is_local_bridge {
    builder = builder.no_proxy();
  } else if let Some(upstream) = effective_proxy {
    let effective = crate::proxy_bridge::resolve_local_http_proxy(upstream)?;
    let proxy = reqwest::Proxy::all(effective.as_str())
      .map_err(|e| format!("构造插件代理失败: {e}"))?;
    builder = builder.proxy(proxy);
  } else {
    builder = builder.dns_resolver(crate::protocol_client::public_dns_resolver());
  }
  builder
    .build()
    .map_err(|e| format!("初始化插件网络客户端失败: {e}"))
}

fn should_attach_cookie_for_host(manifest: &AgentPluginManifest, host: &str) -> bool {
  if manifest.permissions.cookie_hosts.is_empty() {
    return false;
  }
  manifest
    .permissions
    .cookie_hosts
    .iter()
    .any(|ch| host_matches(host, ch))
}

fn validate_hop_url(manifest: &AgentPluginManifest, raw: &str, is_local_bridge: bool) -> Result<Url, String> {
  let parsed = Url::parse(raw).map_err(|_| format!("插件请求 URL 无效: {raw}"))?;
  if is_local_bridge {
    let is_loopback = parsed.scheme() == "http"
      && parsed
        .host_str()
        .is_some_and(|h| h.eq_ignore_ascii_case("127.0.0.1") || h.eq_ignore_ascii_case("localhost"));
    if is_loopback && parsed.port().is_some() {
      return Ok(parsed);
    }
    return Err("local_bridge 模式仅允许请求 127.0.0.1 或 localhost 指定端口".to_string());
  }
  validate_https_public_url(raw, &manifest.permissions.allowed_hosts)
}

async fn send_with_verified_redirects(
  client: &reqwest::Client,
  manifest: &AgentPluginManifest,
  method: reqwest::Method,
  initial_url: Url,
  headers: &HashMap<String, String>,
  body: Option<&Value>,
  cookie_header: &str,
  is_local_bridge: bool,
) -> Result<reqwest::Response, String> {
  let mut cur_url = initial_url;
  let mut cur_method = method;

  for _hop in 0..=MAX_REDIRECT_HOPS {
    let host = cur_url.host_str().unwrap_or("");
    let mut req = client.request(cur_method.clone(), cur_url.clone());
    for (k, v) in headers {
      if k.eq_ignore_ascii_case("cookie") || k.eq_ignore_ascii_case("host") {
        continue;
      }
      req = req.header(k, v);
    }
    if !cookie_header.trim().is_empty() && should_attach_cookie_for_host(manifest, host) {
      req = req.header(reqwest::header::COOKIE, cookie_header);
    }
    if let Some(b) = body {
      if cur_method != reqwest::Method::GET && cur_method != reqwest::Method::HEAD {
        if let Value::String(s) = b {
          req = req.body(s.clone());
        } else {
          req = req.json(b);
        }
      }
    }

    let resp = req.send().await.map_err(|e| format_reqwest_err(&e))?;
    if resp.status().is_redirection() {
      let loc = resp
        .headers()
        .get(reqwest::header::LOCATION)
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| "重定向缺少 Location 头".to_string())?;
      let next_url = cur_url
        .join(loc)
        .map_err(|_| "重定向 URL 解析失败".to_string())?;
      validate_hop_url(manifest, next_url.as_str(), is_local_bridge)?;
      if resp.status() == reqwest::StatusCode::SEE_OTHER
        || ((resp.status() == reqwest::StatusCode::MOVED_PERMANENTLY
          || resp.status() == reqwest::StatusCode::FOUND)
          && cur_method == reqwest::Method::POST)
      {
        cur_method = reqwest::Method::GET;
      }
      cur_url = next_url;
      continue;
    }
    return Ok(resp);
  }
  Err("插件请求重定向次数过多".to_string())
}

fn format_reqwest_err(err: &reqwest::Error) -> String {
  crate::protocol_client::format_reqwest_error(err)
}

fn missing_required_cookies(
  manifest: &AgentPluginManifest,
  all_cookies: &HashMap<String, String>,
) -> Vec<String> {
  manifest
    .auth
    .required_cookie_names
    .iter()
    .map(|s| s.trim())
    .filter(|name| {
      !name.is_empty()
        && all_cookies
          .get(*name)
          .map(|v| v.trim().is_empty())
          .unwrap_or(true)
    })
    .map(ToString::to_string)
    .collect()
}

fn format_thinking_and_reply(thinking: &str, reply: &str) -> String {
  let t = thinking.trim();
  let r = reply.trim();
  if t.is_empty() {
    reply.to_string()
  } else if r.is_empty() {
    format!("<think>\n{t}\n</think>")
  } else {
    format!("<think>\n{t}\n</think>\n\n{reply}")
  }
}

fn build_attachments_summary(attachments: &[DirectUploadAttachment]) -> String {
  let mut sections = Vec::new();
  for att in attachments {
    if let Some(ref txt) = att.extracted_text {
      let clean = txt.trim();
      if !clean.is_empty() {
        sections.push(format!("[附件: {}]\n{}", att.name.trim(), clean));
      }
    }
  }
  sections.join("\n\n")
}

fn value_contains_placeholder(val: &Value, needle: &str) -> bool {
  match val {
    Value::String(s) => s.contains(needle),
    Value::Array(arr) => arr.iter().any(|v| value_contains_placeholder(v, needle)),
    Value::Object(obj) => obj.values().any(|v| value_contains_placeholder(v, needle)),
    _ => false,
  }
}

fn parse_stream_line_json(line: &str, done_marker: &str) -> StreamLineKind {
  let trimmed = line.trim();
  if trimmed.is_empty() || trimmed.starts_with(':') || trimmed.starts_with("event:") || trimmed.starts_with("id:") {
    return StreamLineKind::Ignore;
  }
  let payload = if let Some(data) = trimmed.strip_prefix("data:") {
    data.trim()
  } else if trimmed.starts_with('{') {
    trimmed
  } else {
    return StreamLineKind::Ignore;
  };
  if payload.is_empty() {
    return StreamLineKind::Ignore;
  }
  if payload == done_marker {
    return StreamLineKind::Done;
  }
  match serde_json::from_str::<Value>(payload) {
    Ok(v) => StreamLineKind::Json(v),
    Err(_) => StreamLineKind::Ignore,
  }
}

enum StreamLineKind {
  Ignore,
  Done,
  Json(Value),
}

fn extract_plugin_reply_media(
  text: &str,
  explicit_urls: &[String],
) -> Vec<crate::storage::GroupMediaAttachment> {
  let mut media = crate::protocol_client::extract_markdown_media(text);
  let mut seen: std::collections::HashSet<String> = media.iter().map(|m| m.url.clone()).collect();
  for raw_url in explicit_urls {
    let clean = raw_url.trim();
    if !clean.is_empty()
      && crate::protocol_client::is_safe_public_url(clean, true)
      && seen.insert(clean.to_string())
    {
      let kind = crate::protocol_client::classify_media_kind(clean, None, None);
      media.push(crate::storage::GroupMediaAttachment {
        kind: kind.to_string(),
        url: clean.to_string(),
        mime_type: None,
        name: None,
        local_path: None,
        text_preview: None,
        size_bytes: None,
        sync_blob_sha256: None,
      });
    }
  }
  media
}

#[derive(Debug, Clone, Default)]
pub struct PluginAuthStatus {
  pub display_name: Option<String>,
  pub avatar_url: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct PluginQuotaStatus {
  pub summary: Option<String>,
  pub remaining_percent: Option<u8>,
}

fn load_active_plugin_runtime(provider_id: &ProviderId) -> Result<LoadedPluginRuntime, String> {
  let plugin_id = provider_id
    .plugin_id()
    .ok_or_else(|| "非插件服务标识".to_string())?;
  let guard = active_runtimes()
    .read()
    .map_err(|_| "插件注册表忙".to_string())?;
  let rt = guard
    .get(plugin_id)
    .cloned()
    .ok_or_else(|| "插件未启用或已被下架".to_string())?;
  if !rt.record.enabled || rt.record.revoked || !rt.record.platform_supported {
    return Err("当前插件未启用或不支持此平台".to_string());
  }
  Ok(rt)
}

pub async fn check_plugin_auth(
  app_data_dir: &Path,
  provider_id: &ProviderId,
  account_uuid: &str,
  proxy_url: Option<&Url>,
  cookie_header: &str,
) -> ProtocolOutcome<PluginAuthStatus> {
  let runtime = match load_active_plugin_runtime(provider_id) {
    Ok(rt) => rt,
    Err(err) => return ProtocolOutcome::FallbackWebView(err),
  };
  let is_local_bridge = runtime.record.manifest.mode == "local_bridge";
  if is_local_bridge && (!runtime.record.granted_local_bridge || current_platform() != "desktop") {
    return ProtocolOutcome::NeedsAuth("该插件尚未获授权启动本地协议桥".to_string());
  }

  let is_api_key_auth = runtime.record.manifest.auth.r#type == "api_key";
  let is_no_auth = runtime.record.manifest.auth.r#type == "none" || is_local_bridge;
  let mut kv_map = load_kv_map(app_data_dir, &runtime.record.id, account_uuid);
  let api_key = kv_map.get("apiKey").cloned().unwrap_or_default();

  let all_cookies = parse_cookie_map(cookie_header);
  if is_api_key_auth {
    if api_key.trim().is_empty() {
      return ProtocolOutcome::NeedsAuth(format!(
        "请先为 {} 配置 API Key / Token",
        runtime.record.manifest.short_name
      ));
    }
  } else if !is_no_auth {
    let missing = missing_required_cookies(&runtime.record.manifest, &all_cookies);
    if !missing.is_empty() {
      return ProtocolOutcome::NeedsAuth(format!(
        "{} 缺少必需登录 Cookie（{}），请重新登录或导入 Cookie",
        runtime.record.manifest.short_name,
        missing.join(", ")
      ));
    }
    if cookie_header.trim().is_empty() {
      return ProtocolOutcome::NeedsAuth(format!(
        "未检测到 {} 的有效登录 Cookie，请先完成登录或导入 Cookie",
        runtime.record.manifest.short_name
      ));
    }
  }

  let check_req = runtime
    .protocol
    .as_ref()
    .and_then(|s| s.check_auth.clone())
    .or_else(|| {
      if is_local_bridge {
        runtime
          .record
          .manifest
          .local_bridge
          .as_ref()
          .and_then(|b| {
            let health = b.health_path.as_deref()?.trim();
            if !health.starts_with('/') {
              return None;
            }
            Some(ProtocolRequestSpec {
              method: "GET".to_string(),
              url: format!("{}{}", b.base_url.trim_end_matches('/'), health),
              headers: HashMap::new(),
              body: None,
              stream: false,
              text_path: None,
              delta_path: None,
              thinking_path: None,
              thread_id_path: None,
              error_path: Some("error | message".to_string()),
              done_marker: None,
              auth_status_codes: vec![401, 403],
              kv_extract: HashMap::new(),
              display_name_path: Some("displayName | name | email".to_string()),
              avatar_url_path: Some("avatarUrl | avatar".to_string()),
              quota_summary_path: None,
              quota_percent_path: None,
              media_url_path: None,
            })
          })
      } else {
        None
      }
    });

  let mut granted_cookies = HashMap::new();
  for name in &runtime.record.granted_readable_cookies {
    if let Some(val) = all_cookies.get(name) {
      granted_cookies.insert(name.clone(), val.clone());
    }
  }
  let settings_strings = resolve_plugin_settings_strings(&runtime.record.manifest, &kv_map);
  let effective_model = settings_strings
    .get("model")
    .filter(|m| !m.trim().is_empty())
    .map(String::as_str)
    .or_else(|| runtime.protocol.as_ref().and_then(|p| p.default_model.as_deref()))
    .unwrap_or("");
  let sandbox_ctx = build_sandbox_ctx_json(
    &runtime.record.manifest,
    "",
    "",
    effective_model,
    "",
    &api_key,
    &[],
    &[],
    &granted_cookies,
    &kv_map,
  );
  let mut kv_dirty = false;

  let script_plan: Option<CodecHttpRequestPlan> = if let Some(ref script) = runtime.protocol_script {
    match plugin_codec_sandbox::invoke_hook_json(
      script.clone(),
      "buildCheckAuthRequest",
      vec![sandbox_ctx.clone()],
    )
    .await
    {
      Ok(Some(val)) => match serde_json::from_value::<CodecHttpRequestPlan>(val) {
        Ok(plan) => {
          if apply_sandbox_kv_updates(&mut kv_map, &plan.kv_set) {
            kv_dirty = true;
          }
          Some(plan)
        }
        Err(e) => return ProtocolOutcome::FallbackWebView(format!("buildCheckAuthRequest 返回格式无效: {e}")),
      },
      Ok(None) => None,
      Err(err) => return ProtocolOutcome::FallbackWebView(err),
    }
  } else {
    None
  };

  let (method, target_url, rendered_headers, rendered_body, auth_status_codes, check_req_opt) =
    if let Some(plan) = script_plan {
      let target_url = match validate_hop_url(&runtime.record.manifest, &plan.url, is_local_bridge) {
        Ok(u) => u,
        Err(err) => return ProtocolOutcome::FallbackWebView(err),
      };
      let method = reqwest::Method::from_bytes(
        plan
          .method
          .as_deref()
          .unwrap_or("GET")
          .trim()
          .to_ascii_uppercase()
          .as_bytes(),
      )
      .unwrap_or(reqwest::Method::GET);
      (
        method,
        target_url,
        plan.headers,
        plan.body,
        plan.auth_status_codes,
        None,
      )
    } else {
      let Some(req_spec) = check_req else {
        return ProtocolOutcome::Ok(PluginAuthStatus::default());
      };
      let vars = TemplateVars {
        prompt: "",
        thread_id: "",
        model: effective_model,
        attachments_text: "",
        api_key: &api_key,
        uploaded_file_ids: &[],
        uploaded_file_urls: &[],
        granted_cookies: &granted_cookies,
        kv: &kv_map,
        settings: &settings_strings,
      };
      let rendered_url = render_template_string(&req_spec.url, &vars);
      let target_url = match validate_hop_url(&runtime.record.manifest, &rendered_url, is_local_bridge) {
        Ok(u) => u,
        Err(err) => return ProtocolOutcome::FallbackWebView(err),
      };
      let method = reqwest::Method::from_bytes(req_spec.method.trim().to_ascii_uppercase().as_bytes())
        .unwrap_or(reqwest::Method::GET);
      let mut rendered_headers = HashMap::new();
      for (k, v) in &req_spec.headers {
        rendered_headers.insert(k.clone(), render_template_string(v, &vars));
      }
      let rendered_body = req_spec.body.as_ref().map(|b| render_template_value(b, &vars));
      let codes = req_spec.auth_status_codes.clone();
      (
        method,
        target_url,
        rendered_headers,
        rendered_body,
        codes,
        Some(req_spec),
      )
    };

  let client = match build_plugin_no_redirect_client(proxy_url, 20, is_local_bridge) {
    Ok(c) => c,
    Err(err) => return ProtocolOutcome::FallbackWebView(err),
  };
  let resp = match send_with_verified_redirects(
    &client,
    &runtime.record.manifest,
    method,
    target_url,
    &rendered_headers,
    rendered_body.as_ref(),
    cookie_header,
    is_local_bridge,
  )
  .await
  {
    Ok(r) => r,
    Err(err) => return ProtocolOutcome::FallbackWebView(err),
  };

  let status_code = resp.status().as_u16();
  let final_url = resp.url().to_string();
  let resp_headers = resp.headers().clone();
  let is_http_ok = resp.status().is_success();
  let raw = resp.text().await.unwrap_or_default();

  if let Some(ref script) = runtime.protocol_script {
    let resp_json = build_sandbox_response_json(status_code, &final_url, &resp_headers, &raw);
    match plugin_codec_sandbox::invoke_hook_json(
      script.clone(),
      "parseCheckAuthResponse",
      vec![resp_json, sandbox_ctx],
    )
    .await
    {
      Ok(Some(val)) => {
        let parsed: CodecCheckAuthResult = match serde_json::from_value(val) {
          Ok(p) => p,
          Err(e) => {
            return ProtocolOutcome::FallbackWebView(format!("parseCheckAuthResponse 返回格式无效: {e}"))
          }
        };
        if apply_sandbox_kv_updates(&mut kv_map, &parsed.kv_set) {
          kv_dirty = true;
        }
        if kv_dirty {
          let _ = save_kv_map(app_data_dir, &runtime.record.id, account_uuid, &kv_map);
        }
        if let Some(msg) = parsed.needs_auth {
          return ProtocolOutcome::NeedsAuth(msg);
        }
        if parsed.authenticated == Some(false) {
          return ProtocolOutcome::NeedsAuth(
            parsed.error.unwrap_or_else(|| {
              format!("{} 登录态已失效，请重新登录", runtime.record.manifest.short_name)
            }),
          );
        }
        if let Some(err) = parsed.error {
          return ProtocolOutcome::FallbackWebView(err);
        }
        return ProtocolOutcome::Ok(PluginAuthStatus {
          display_name: parsed.display_name,
          avatar_url: parsed
            .avatar_url
            .filter(|u| crate::protocol_client::is_safe_public_url(u, true)),
        });
      }
      Ok(None) => {}
      Err(err) => return ProtocolOutcome::FallbackWebView(err),
    }
  }

  if status_code == 401
    || status_code == 403
    || auth_status_codes.contains(&status_code)
  {
    return ProtocolOutcome::NeedsAuth(format!(
      "{} 登录态失效 (HTTP {status_code})，请重新登录",
      runtime.record.manifest.short_name
    ));
  }
  if !is_http_ok {
    return ProtocolOutcome::FallbackWebView(format!(
      "{} 登录校验返回 HTTP {status_code}",
      runtime.record.manifest.short_name
    ));
  }

  let mut status = PluginAuthStatus::default();
  if let Ok(json) = serde_json::from_str::<Value>(&raw) {
    if let Some(ref req_spec) = check_req_opt {
      if let Some(err_txt) = extract_string_by_path(&json, req_spec.error_path.as_deref()) {
        return ProtocolOutcome::NeedsAuth(err_txt);
      }
      status.display_name = extract_string_by_path(
        &json,
        req_spec
          .display_name_path
          .as_deref()
          .or(Some("displayName | name | email | user.name | user.email | data.name | data.email")),
      );
      status.avatar_url = extract_string_by_path(
        &json,
        req_spec
          .avatar_url_path
          .as_deref()
          .or(Some("avatarUrl | avatar | user.avatar | data.avatar")),
      )
      .filter(|u| crate::protocol_client::is_safe_public_url(u, true));
      for (kv_k, kv_path) in &req_spec.kv_extract {
        if let Some(kv_val) = extract_string_by_path(&json, Some(kv_path)) {
          kv_map.insert(kv_k.clone(), kv_val);
          kv_dirty = true;
        }
      }
    }
  }
  if kv_dirty && !kv_map.is_empty() {
    let _ = save_kv_map(app_data_dir, &runtime.record.id, account_uuid, &kv_map);
  }
  ProtocolOutcome::Ok(status)
}

pub async fn fetch_plugin_quota(
  app_data_dir: &Path,
  provider_id: &ProviderId,
  account_uuid: &str,
  proxy_url: Option<&Url>,
  cookie_header: &str,
) -> Option<PluginQuotaStatus> {
  let runtime = load_active_plugin_runtime(provider_id).ok()?;
  let is_local_bridge = runtime.record.manifest.mode == "local_bridge";
  if is_local_bridge && (!runtime.record.granted_local_bridge || current_platform() != "desktop") {
    return None;
  }
  let all_cookies = parse_cookie_map(cookie_header);
  let mut granted_cookies = HashMap::new();
  for name in &runtime.record.granted_readable_cookies {
    if let Some(val) = all_cookies.get(name) {
      granted_cookies.insert(name.clone(), val.clone());
    }
  }
  let mut kv_map = load_kv_map(app_data_dir, &runtime.record.id, account_uuid);
  let api_key = kv_map.get("apiKey").cloned().unwrap_or_default();
  let settings_strings = resolve_plugin_settings_strings(&runtime.record.manifest, &kv_map);
  let effective_model = settings_strings
    .get("model")
    .filter(|m| !m.trim().is_empty())
    .map(String::as_str)
    .or_else(|| runtime.protocol.as_ref().and_then(|p| p.default_model.as_deref()))
    .unwrap_or("");
  let sandbox_ctx = build_sandbox_ctx_json(
    &runtime.record.manifest,
    "",
    "",
    effective_model,
    "",
    &api_key,
    &[],
    &[],
    &granted_cookies,
    &kv_map,
  );
  let mut kv_dirty = false;

  let script_plan: Option<CodecHttpRequestPlan> = if let Some(ref script) = runtime.protocol_script {
    match plugin_codec_sandbox::invoke_hook_json(
      script.clone(),
      "buildQuotaRequest",
      vec![sandbox_ctx.clone()],
    )
    .await
    {
      Ok(Some(val)) => {
        let plan: CodecHttpRequestPlan = serde_json::from_value(val).ok()?;
        if apply_sandbox_kv_updates(&mut kv_map, &plan.kv_set) {
          kv_dirty = true;
        }
        Some(plan)
      }
      _ => None,
    }
  } else {
    None
  };

  let (method, target_url, rendered_headers, rendered_body, req_spec_opt) =
    if let Some(plan) = script_plan {
      let target_url = validate_hop_url(&runtime.record.manifest, &plan.url, is_local_bridge).ok()?;
      let method = reqwest::Method::from_bytes(
        plan
          .method
          .as_deref()
          .unwrap_or("GET")
          .trim()
          .to_ascii_uppercase()
          .as_bytes(),
      )
      .unwrap_or(reqwest::Method::GET);
      (method, target_url, plan.headers, plan.body, None)
    } else {
      let req_spec = runtime.protocol.as_ref()?.fetch_quota.clone()?;
      let vars = TemplateVars {
        prompt: "",
        thread_id: "",
        model: effective_model,
        attachments_text: "",
        api_key: &api_key,
        uploaded_file_ids: &[],
        uploaded_file_urls: &[],
        granted_cookies: &granted_cookies,
        kv: &kv_map,
        settings: &settings_strings,
      };
      let rendered_url = render_template_string(&req_spec.url, &vars);
      let target_url = validate_hop_url(&runtime.record.manifest, &rendered_url, is_local_bridge).ok()?;
      let method = reqwest::Method::from_bytes(req_spec.method.trim().to_ascii_uppercase().as_bytes())
        .unwrap_or(reqwest::Method::GET);
      let mut rendered_headers = HashMap::new();
      for (k, v) in &req_spec.headers {
        rendered_headers.insert(k.clone(), render_template_string(v, &vars));
      }
      let rendered_body = req_spec.body.as_ref().map(|b| render_template_value(b, &vars));
      (method, target_url, rendered_headers, rendered_body, Some(req_spec))
    };

  let client = build_plugin_no_redirect_client(proxy_url, 15, is_local_bridge).ok()?;
  let resp = send_with_verified_redirects(
    &client,
    &runtime.record.manifest,
    method,
    target_url,
    &rendered_headers,
    rendered_body.as_ref(),
    cookie_header,
    is_local_bridge,
  )
  .await
  .ok()?;
  let status_code = resp.status().as_u16();
  let final_url = resp.url().to_string();
  let resp_headers = resp.headers().clone();
  let is_http_ok = resp.status().is_success();
  let raw = resp.text().await.ok()?;

  if let Some(ref script) = runtime.protocol_script {
    let resp_json = build_sandbox_response_json(status_code, &final_url, &resp_headers, &raw);
    if let Ok(Some(val)) = plugin_codec_sandbox::invoke_hook_json(
      script.clone(),
      "parseQuotaResponse",
      vec![resp_json, sandbox_ctx],
    )
    .await
    {
      if let Ok(parsed) = serde_json::from_value::<CodecQuotaResult>(val) {
        if apply_sandbox_kv_updates(&mut kv_map, &parsed.kv_set) {
          kv_dirty = true;
        }
        if kv_dirty {
          let _ = save_kv_map(app_data_dir, &runtime.record.id, account_uuid, &kv_map);
        }
        if parsed.error.is_some() {
          return None;
        }
        let remaining_percent = parsed.percent.map(|v| v.round().clamp(0.0, 100.0) as u8);
        if parsed.summary.is_some() || remaining_percent.is_some() {
          return Some(PluginQuotaStatus {
            summary: parsed.summary,
            remaining_percent,
          });
        }
        return None;
      }
    }
  }

  if !is_http_ok {
    return None;
  }
  let req_spec = req_spec_opt?;
  let json = serde_json::from_str::<Value>(&raw).ok()?;
  for (kv_k, kv_path) in &req_spec.kv_extract {
    if let Some(kv_val) = extract_string_by_path(&json, Some(kv_path)) {
      kv_map.insert(kv_k.clone(), kv_val);
      kv_dirty = true;
    }
  }
  if kv_dirty && !kv_map.is_empty() {
    let _ = save_kv_map(app_data_dir, &runtime.record.id, account_uuid, &kv_map);
  }
  let summary = extract_string_by_path(
    &json,
    req_spec
      .quota_summary_path
      .as_deref()
      .or(req_spec.text_path.as_deref())
      .or(Some("summary | quota | remaining")),
  );
  let remaining_percent = extract_string_by_path(
    &json,
    req_spec
      .quota_percent_path
      .as_deref()
      .or(Some("remainingPercent | percent")),
  )
  .and_then(|s| s.parse::<f64>().ok())
  .map(|v| v.round().clamp(0.0, 100.0) as u8);
  if summary.is_none() && remaining_percent.is_none() {
    None
  } else {
    Some(PluginQuotaStatus {
      summary,
      remaining_percent,
    })
  }
}

#[derive(Debug, Clone, Default)]
pub struct SyncPluginReconcileReport {
  pub auto_installed: Vec<String>,
  pub pending_manual: Vec<String>,
}

pub async fn reconcile_synced_plugins(
  app_data_dir: &Path,
  refs: &[crate::storage::SyncedPluginRef],
) -> SyncPluginReconcileReport {
  let mut report = SyncPluginReconcileReport::default();
  if refs.is_empty() {
    return report;
  }
  let store = load_store(app_data_dir);
  let missing: Vec<&crate::storage::SyncedPluginRef> = refs
    .iter()
    .filter(|r| {
      let clean_id = r.id.trim().to_ascii_lowercase();
      !clean_id.is_empty()
        && is_valid_plugin_id(&clean_id)
        && !store.installed.iter().any(|p| p.id == clean_id)
    })
    .collect();
  if missing.is_empty() {
    return report;
  }

  let official_index = fetch_market_index(app_data_dir, None, false).await.ok();
  for item_ref in missing {
    let clean_id = item_ref.id.trim().to_ascii_lowercase();
    let is_official_source = item_ref
      .source_url
      .as_deref()
      .map(str::trim)
      .is_none_or(str::is_empty);
    if !is_official_source {
      report.pending_manual.push(clean_id);
      continue;
    }
    let Some(ref idx) = official_index else {
      report.pending_manual.push(clean_id);
      continue;
    };
    if !idx.signature_verified {
      report.pending_manual.push(clean_id);
      continue;
    }
    let Some(market_item) = idx
      .plugins
      .iter()
      .find(|p| p.id.eq_ignore_ascii_case(&clean_id))
    else {
      report.pending_manual.push(clean_id);
      continue;
    };
    let requires_sensitive_grant = !market_item.auth.readable_cookie_names.is_empty()
      || market_item.permissions.allow_local_bridge;
    if !market_item.platform_supported || requires_sensitive_grant {
      report.pending_manual.push(clean_id);
      continue;
    }
    if install_plugin_from_market(
      app_data_dir,
      &clean_id,
      None,
      GrantedPluginPermissions::default(),
    )
    .await
    .is_ok()
    {
      if !item_ref.enabled {
        let _ = set_plugin_enabled(app_data_dir, &clean_id, false);
      }
      report.auto_installed.push(clean_id);
    } else {
      report.pending_manual.push(clean_id);
    }
  }
  report
}

#[allow(clippy::too_many_arguments)]
pub async fn send_plugin_protocol_reply(
  app_data_dir: &Path,
  provider_id: &ProviderId,
  account_uuid: &str,
  proxy_url: Option<&Url>,
  cookie_header: &str,
  prompt: &str,
  attachments: &[DirectUploadAttachment],
  thread_id: Option<&str>,
  progress_tx: Option<UnboundedSender<String>>,
) -> ProtocolOutcome<ProtocolReply> {
  let runtime = match load_active_plugin_runtime(provider_id) {
    Ok(rt) => rt,
    Err(err) => return ProtocolOutcome::FallbackWebView(err),
  };

  let is_local_bridge = runtime.record.manifest.mode == "local_bridge";
  if is_local_bridge && (!runtime.record.granted_local_bridge || current_platform() != "desktop") {
    return ProtocolOutcome::NeedsAuth("该插件尚未获授权启动本地协议桥".to_string());
  }

  let has_script = runtime.protocol_script.is_some();
  let spec = match runtime.protocol {
    Some(s) if s.send_message.is_some() || has_script => s,
    other if is_local_bridge => {
      let Some(ref bridge) = runtime.record.manifest.local_bridge else {
        return ProtocolOutcome::FallbackWebView("local_bridge 插件缺少 localBridge 配置".to_string());
      };
      let mut base_spec = other.unwrap_or_default();
      let mut headers = HashMap::new();
      headers.insert("Content-Type".to_string(), "application/json".to_string());
      base_spec.send_message = Some(ProtocolRequestSpec {
        method: "POST".to_string(),
        url: format!(
          "{}{}",
          bridge.base_url.trim_end_matches('/'),
          bridge.chat_path
        ),
        headers,
        body: Some(serde_json::json!({
          "prompt": "{{prompt}}",
          "threadId": "{{threadId}}"
        })),
        stream: false,
        text_path: Some("text | reply | content | choices[0].message.content".to_string()),
        delta_path: Some("delta | text | choices[0].delta.content".to_string()),
        thinking_path: Some("thinking | reasoning | choices[0].delta.reasoning_content".to_string()),
        thread_id_path: Some("threadId | thread_id".to_string()),
        error_path: Some("error | message".to_string()),
        done_marker: None,
        auth_status_codes: vec![401, 403],
        kv_extract: HashMap::new(),
        display_name_path: None,
        avatar_url_path: None,
        quota_summary_path: None,
        quota_percent_path: None,
        media_url_path: None,
      });
      base_spec
    }
    None if has_script => ProtocolSpec::default(),
    Some(_) => return ProtocolOutcome::FallbackWebView("插件未定义 sendMessage 协议接口".to_string()),
    None => return ProtocolOutcome::FallbackWebView("插件未声明协议接口，已回退网页模式".to_string()),
  };
  let send_req_opt = spec.send_message.clone();

  let is_api_key_auth = runtime.record.manifest.auth.r#type == "api_key";
  let is_no_auth = runtime.record.manifest.auth.r#type == "none" || is_local_bridge;
  let mut kv_map = load_kv_map(app_data_dir, &runtime.record.id, account_uuid);
  let api_key = kv_map.get("apiKey").cloned().unwrap_or_default();
  let settings_strings = resolve_plugin_settings_strings(&runtime.record.manifest, &kv_map);
  let mut kv_dirty = false;

  let all_cookies = parse_cookie_map(cookie_header);
  if is_api_key_auth {
    if api_key.trim().is_empty() {
      return ProtocolOutcome::NeedsAuth(format!(
        "请先为 {} 配置 API Key / Token",
        runtime.record.manifest.short_name
      ));
    }
  } else if !is_no_auth {
    let missing_cookies = missing_required_cookies(&runtime.record.manifest, &all_cookies);
    if !missing_cookies.is_empty() {
      return ProtocolOutcome::NeedsAuth(format!(
        "{} 缺少必需登录 Cookie（{}），请重新登录或导入 Cookie",
        runtime.record.manifest.short_name,
        missing_cookies.join(", ")
      ));
    }
  }

  let mut granted_cookies = HashMap::new();
  for name in &runtime.record.granted_readable_cookies {
    if let Some(val) = all_cookies.get(name) {
      granted_cookies.insert(name.clone(), val.clone());
    }
  }
  let model_name = settings_strings
    .get("model")
    .filter(|m| !m.trim().is_empty())
    .map(String::as_str)
    .or(spec.default_model.as_deref())
    .unwrap_or("");
  let thread_str = thread_id.unwrap_or("");
  let timeout_secs = spec.timeout_secs.unwrap_or(60).clamp(10, 180);
  let client = match build_plugin_no_redirect_client(proxy_url, timeout_secs, is_local_bridge) {
    Ok(c) => c,
    Err(err) => return ProtocolOutcome::FallbackWebView(err),
  };

  let mut uploaded_file_ids: Vec<String> = Vec::new();
  let mut uploaded_file_urls: Vec<String> = Vec::new();
  if let Some(ref upload_spec) = spec.upload_file {
    let base_vars = TemplateVars {
      prompt: "",
      thread_id: thread_str,
      model: model_name,
      attachments_text: "",
      api_key: &api_key,
      uploaded_file_ids: &[],
      uploaded_file_urls: &[],
      granted_cookies: &granted_cookies,
      kv: &kv_map,
      settings: &settings_strings,
    };
    let rendered_up_url = render_template_string(&upload_spec.url, &base_vars);
    let up_target = match validate_hop_url(&runtime.record.manifest, &rendered_up_url, is_local_bridge) {
      Ok(u) => u,
      Err(err) => return ProtocolOutcome::FallbackWebView(err),
    };
    let up_method = reqwest::Method::from_bytes(upload_spec.method.trim().to_ascii_uppercase().as_bytes())
      .unwrap_or(reqwest::Method::POST);
    let up_host = up_target.host_str().unwrap_or("");
    let file_field = if upload_spec.file_field.trim().is_empty() {
      "file"
    } else {
      upload_spec.file_field.trim()
    };
    for att in attachments {
      let bytes = if !att.data_base64.trim().is_empty() {
        match STANDARD.decode(att.data_base64.trim()) {
          Ok(b) => b,
          Err(_) => continue,
        }
      } else if let Some(ref lp) = att.local_path {
        match fs::read(lp) {
          Ok(b) => b,
          Err(_) => continue,
        }
      } else {
        continue;
      };
      let boundary = format!("----DiehaoPluginBoundary{}", uuid::Uuid::new_v4().simple());
      let safe_field = file_field.replace(['"', '\r', '\n'], "_");
      let safe_filename = att.name.replace(['"', '\r', '\n'], "_");
      let mime = if att.mime_type.trim().is_empty() {
        "application/octet-stream".to_string()
      } else {
        att.mime_type.trim().replace(['\r', '\n'], "")
      };
      let mut mp_body: Vec<u8> = Vec::with_capacity(bytes.len() + 512);
      for (fk, fv) in &upload_spec.extra_fields {
        let safe_k = fk.replace(['"', '\r', '\n'], "_");
        let rendered_v = render_template_string(fv, &base_vars);
        mp_body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
        mp_body.extend_from_slice(
          format!("Content-Disposition: form-data; name=\"{safe_k}\"\r\n\r\n").as_bytes(),
        );
        mp_body.extend_from_slice(rendered_v.as_bytes());
        mp_body.extend_from_slice(b"\r\n");
      }
      mp_body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
      mp_body.extend_from_slice(
        format!(
          "Content-Disposition: form-data; name=\"{safe_field}\"; filename=\"{safe_filename}\"\r\nContent-Type: {mime}\r\n\r\n"
        )
        .as_bytes(),
      );
      mp_body.extend_from_slice(&bytes);
      mp_body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());

      let mut req = client
        .request(up_method.clone(), up_target.clone())
        .header(
          reqwest::header::CONTENT_TYPE,
          format!("multipart/form-data; boundary={boundary}"),
        )
        .body(mp_body);
      for (hk, hv) in &upload_spec.headers {
        if hk.eq_ignore_ascii_case("cookie")
          || hk.eq_ignore_ascii_case("host")
          || hk.eq_ignore_ascii_case("content-type")
        {
          continue;
        }
        req = req.header(hk, render_template_string(hv, &base_vars));
      }
      if !cookie_header.trim().is_empty() && should_attach_cookie_for_host(&runtime.record.manifest, up_host) {
        req = req.header(reqwest::header::COOKIE, cookie_header);
      }
      let up_resp = match req.send().await {
        Ok(r) => r,
        Err(err) => return ProtocolOutcome::FallbackWebView(format!("插件上传附件失败: {}", format_reqwest_err(&err))),
      };
      let up_code = up_resp.status().as_u16();
      if up_code == 401 || up_code == 403 || upload_spec.auth_status_codes.contains(&up_code) {
        return ProtocolOutcome::NeedsAuth(format!(
          "{} 附件上传鉴权失效 (HTTP {up_code})，请重新登录",
          runtime.record.manifest.short_name
        ));
      }
      if !up_resp.status().is_success() {
        return ProtocolOutcome::FallbackWebView(format!("插件上传附件返回 HTTP {up_code}"));
      }
      let up_raw = up_resp.text().await.unwrap_or_default();
      if let Ok(up_json) = serde_json::from_str::<Value>(&up_raw) {
        if let Some(err_txt) = extract_string_by_path(&up_json, upload_spec.error_path.as_deref()) {
          return ProtocolOutcome::FallbackWebView(err_txt);
        }
        if let Some(fid) = extract_string_by_path(
          &up_json,
          upload_spec.result_id_path.as_deref().or(Some("id | file_id | data.id")),
        ) {
          uploaded_file_ids.push(fid);
        }
        if let Some(furl) = extract_string_by_path(
          &up_json,
          upload_spec.result_url_path.as_deref().or(Some("url | file_url | data.url")),
        ) {
          uploaded_file_urls.push(furl);
        }
      }
    }
  }

  let attachments_summary = build_attachments_summary(attachments);
  let uses_attachments_placeholder = send_req_opt.as_ref().is_some_and(|send_req| {
    send_req
      .body
      .as_ref()
      .is_some_and(|b| value_contains_placeholder(b, "{{attachmentsText}}"))
      || send_req.url.contains("{{attachmentsText}}")
  });
  let effective_prompt = if !attachments_summary.is_empty() && !uses_attachments_placeholder {
    if prompt.trim().is_empty() {
      attachments_summary.clone()
    } else {
      format!("{prompt}\n\n{attachments_summary}")
    }
  } else {
    prompt.to_string()
  };

  let mut auth_refreshed = false;

  'send_attempt: loop {
    let sandbox_ctx = build_sandbox_ctx_json(
      &runtime.record.manifest,
      &effective_prompt,
      thread_str,
      model_name,
      &attachments_summary,
      &api_key,
      &uploaded_file_ids,
      &uploaded_file_urls,
      &granted_cookies,
      &kv_map,
    );

    let script_plan: Option<CodecHttpRequestPlan> = if let Some(ref script) = runtime.protocol_script {
      match plugin_codec_sandbox::invoke_hook_json(
        script.clone(),
        "buildSendRequest",
        vec![sandbox_ctx.clone()],
      )
      .await
      {
        Ok(Some(val)) => match serde_json::from_value::<CodecHttpRequestPlan>(val) {
          Ok(plan) => {
            if apply_sandbox_kv_updates(&mut kv_map, &plan.kv_set) {
              kv_dirty = true;
            }
            if plan.refresh_auth {
              if auth_refreshed {
                return ProtocolOutcome::NeedsAuth(format!(
                  "{} 会话令牌刷新失败，请重新登录",
                  runtime.record.manifest.short_name
                ));
              }
              if kv_dirty && !kv_map.is_empty() {
                let _ = save_kv_map(app_data_dir, &runtime.record.id, account_uuid, &kv_map);
                kv_dirty = false;
              }
              auth_refreshed = true;
              match check_plugin_auth(app_data_dir, provider_id, account_uuid, proxy_url, cookie_header).await {
                ProtocolOutcome::Ok(_) => {
                  kv_map = load_kv_map(app_data_dir, &runtime.record.id, account_uuid);
                  continue 'send_attempt;
                }
                ProtocolOutcome::NeedsAuth(msg) => return ProtocolOutcome::NeedsAuth(msg),
                ProtocolOutcome::FallbackWebView(err) => return ProtocolOutcome::FallbackWebView(err),
                ProtocolOutcome::NeedsApproval { .. } => {
                  return ProtocolOutcome::FallbackWebView("插件登录刷新需要人工确认".to_string());
                }
              }
            }
            Some(plan)
          }
          Err(e) => return ProtocolOutcome::FallbackWebView(format!("buildSendRequest 返回格式无效: {e}")),
        },
        Ok(None) => None,
        Err(err) => return ProtocolOutcome::FallbackWebView(err),
      }
    } else {
      None
    };

    let (method, target_url, rendered_headers, rendered_body, is_stream, done_marker, auth_status_codes) =
      if let Some(plan) = script_plan {
        let target_url = match validate_hop_url(&runtime.record.manifest, &plan.url, is_local_bridge) {
          Ok(u) => u,
          Err(err) => return ProtocolOutcome::FallbackWebView(err),
        };
        let method = reqwest::Method::from_bytes(
          plan
            .method
            .as_deref()
            .unwrap_or("POST")
            .trim()
            .to_ascii_uppercase()
            .as_bytes(),
        )
        .unwrap_or(reqwest::Method::POST);
        let is_stream = plan
          .stream
          .unwrap_or_else(|| send_req_opt.as_ref().is_some_and(|r| r.stream));
        let done_marker = plan
          .done_marker
          .or_else(|| send_req_opt.as_ref().and_then(|r| r.done_marker.clone()))
          .map(|s| s.trim().to_string())
          .filter(|s| !s.is_empty())
          .unwrap_or_else(|| "[DONE]".to_string());
        (
          method,
          target_url,
          plan.headers,
          plan.body,
          is_stream,
          done_marker,
          plan.auth_status_codes,
        )
      } else {
        let Some(ref send_req) = send_req_opt else {
          return ProtocolOutcome::FallbackWebView("插件未定义 sendMessage 或 buildSendRequest 协议接口".to_string());
        };
        let vars = TemplateVars {
          prompt: &effective_prompt,
          thread_id: thread_str,
          model: model_name,
          attachments_text: &attachments_summary,
          api_key: &api_key,
          uploaded_file_ids: &uploaded_file_ids,
          uploaded_file_urls: &uploaded_file_urls,
          granted_cookies: &granted_cookies,
          kv: &kv_map,
          settings: &settings_strings,
        };
        let rendered_url = render_template_string(&send_req.url, &vars);
        let target_url = match validate_hop_url(&runtime.record.manifest, &rendered_url, is_local_bridge) {
          Ok(u) => u,
          Err(err) => return ProtocolOutcome::FallbackWebView(err),
        };
        let method = reqwest::Method::from_bytes(send_req.method.trim().to_ascii_uppercase().as_bytes())
          .unwrap_or(reqwest::Method::POST);
        let mut rendered_headers = HashMap::new();
        for (k, v) in &send_req.headers {
          rendered_headers.insert(k.clone(), render_template_string(v, &vars));
        }
        let rendered_body = send_req.body.as_ref().map(|b| render_template_value(b, &vars));
        let done_marker = send_req
          .done_marker
          .as_deref()
          .map(str::trim)
          .filter(|s| !s.is_empty())
          .unwrap_or("[DONE]")
          .to_string();
        (
          method,
          target_url,
          rendered_headers,
          rendered_body,
          send_req.stream,
          done_marker,
          send_req.auth_status_codes.clone(),
        )
      };

    let mut resp = match send_with_verified_redirects(
      &client,
      &runtime.record.manifest,
      method,
      target_url,
      &rendered_headers,
      rendered_body.as_ref(),
      cookie_header,
      is_local_bridge,
    )
    .await
    {
      Ok(r) => r,
      Err(err) => return ProtocolOutcome::FallbackWebView(err),
    };

    let status_code = resp.status().as_u16();
    let is_auth_fail = status_code == 401
      || status_code == 403
      || auth_status_codes.contains(&status_code);
    if is_auth_fail {
      return ProtocolOutcome::NeedsAuth(format!(
        "{} 登录态失效 (HTTP {status_code})，请重新登录",
        runtime.record.manifest.short_name
      ));
    }
    if status_code == 400 && runtime.protocol_script.is_some() && !auth_refreshed {
      auth_refreshed = true;
      match check_plugin_auth(app_data_dir, provider_id, account_uuid, proxy_url, cookie_header).await {
        ProtocolOutcome::Ok(_) => {
          kv_map = load_kv_map(app_data_dir, &runtime.record.id, account_uuid);
          continue 'send_attempt;
        }
        ProtocolOutcome::NeedsAuth(msg) => return ProtocolOutcome::NeedsAuth(msg),
        ProtocolOutcome::FallbackWebView(_) | ProtocolOutcome::NeedsApproval { .. } => {}
      }
    }
    if !resp.status().is_success() {
      let err_body = resp.text().await.unwrap_or_default();
      let snippet: String = err_body.chars().take(180).collect();
      return ProtocolOutcome::FallbackWebView(format!(
        "插件接口返回 HTTP {status_code}: {snippet}"
      ));
    }

    let mut accumulated = String::new();
    let mut thinking_buf = String::new();
    let mut explicit_media_urls: Vec<String> = Vec::new();
    let mut out_thread_id: Option<String> = thread_id.map(ToString::to_string);
    let mut needs_retry_refresh = false;

    if is_stream {
      let script_stream = if let Some(ref script) = runtime.protocol_script {
        match AsyncStreamCodecSession::start(script.clone()).await {
          Ok(sess) => sess,
          Err(err) => return ProtocolOutcome::FallbackWebView(err),
        }
      } else {
        None
      };

      let mut stream_state = Value::Object(serde_json::Map::new());
      let mut buf = String::new();
      'stream_loop: while let Ok(Some(chunk)) = resp.chunk().await {
        let piece = String::from_utf8_lossy(&chunk);
        buf.push_str(&piece);
        while let Some(nl_pos) = buf.find('\n') {
          let line = buf[..nl_pos].trim_end_matches('\r').to_string();
          buf.drain(..=nl_pos);
          if let Some(ref sess) = script_stream {
            match sess.parse_line(line, stream_state.clone(), sandbox_ctx.clone()).await {
              Ok(Some(res)) => {
                if let Some(next_st) = res.state {
                  stream_state = next_st;
                }
                if apply_sandbox_kv_updates(&mut kv_map, &res.kv_set) {
                  kv_dirty = true;
                }
                if res.retry_after_refresh && !auth_refreshed {
                  needs_retry_refresh = true;
                  break 'stream_loop;
                }
                if let Some(msg) = res.needs_auth {
                  return ProtocolOutcome::NeedsAuth(msg);
                }
                if let Some(err_txt) = res.error {
                  return ProtocolOutcome::FallbackWebView(err_txt);
                }
                if let Some(tid) = res.thread_id {
                  out_thread_id = Some(tid);
                }
                if let Some(m_url) = res.media_url {
                  explicit_media_urls.push(m_url);
                }
                let mut updated = false;
                if let Some(th) = res.thinking {
                  thinking_buf.push_str(&th);
                  updated = true;
                }
                if let Some(delta) = res.delta {
                  accumulated.push_str(&delta);
                  updated = true;
                } else if let Some(full) = res.text {
                  accumulated = full;
                  updated = true;
                }
                if updated {
                  if let Some(ref tx) = progress_tx {
                    let _ = tx.send(format_thinking_and_reply(&thinking_buf, &accumulated));
                  }
                }
                if res.done {
                  break 'stream_loop;
                }
              }
              Ok(None) => continue,
              Err(err) => return ProtocolOutcome::FallbackWebView(err),
            }
            continue;
          }
          let Some(ref send_req) = send_req_opt else {
            continue;
          };
          match parse_stream_line_json(&line, &done_marker) {
            StreamLineKind::Ignore => continue,
            StreamLineKind::Done => break 'stream_loop,
            StreamLineKind::Json(json) => {
              if let Some(err_txt) = extract_string_by_path(&json, send_req.error_path.as_deref()) {
                return ProtocolOutcome::FallbackWebView(err_txt);
              }
              if let Some(tid) = extract_string_by_path(&json, send_req.thread_id_path.as_deref()) {
                out_thread_id = Some(tid);
              }
              if let Some(m_url) = extract_string_by_path(&json, send_req.media_url_path.as_deref()) {
                explicit_media_urls.push(m_url);
              }
              for (kv_k, kv_path) in &send_req.kv_extract {
                if let Some(kv_val) = extract_string_by_path(&json, Some(kv_path)) {
                  kv_map.insert(kv_k.clone(), kv_val);
                  kv_dirty = true;
                }
              }
              let mut updated = false;
              if let Some(th) = extract_string_by_path(&json, send_req.thinking_path.as_deref()) {
                thinking_buf.push_str(&th);
                updated = true;
              }
              if let Some(delta) = extract_string_by_path(&json, send_req.delta_path.as_deref()) {
                accumulated.push_str(&delta);
                updated = true;
              } else if let Some(full) = extract_string_by_path(&json, send_req.text_path.as_deref()) {
                accumulated = full;
                updated = true;
              }
              if updated {
                if let Some(ref tx) = progress_tx {
                  let _ = tx.send(format_thinking_and_reply(&thinking_buf, &accumulated));
                }
              }
            }
          }
        }
      }
      if !needs_retry_refresh && !buf.trim().is_empty() {
        if let Some(ref sess) = script_stream {
          if let Ok(Some(res)) = sess
            .parse_line(buf.trim_end_matches('\r').to_string(), stream_state, sandbox_ctx)
            .await
          {
            if apply_sandbox_kv_updates(&mut kv_map, &res.kv_set) {
              kv_dirty = true;
            }
            if res.retry_after_refresh && !auth_refreshed {
              needs_retry_refresh = true;
            } else if let Some(msg) = res.needs_auth {
              return ProtocolOutcome::NeedsAuth(msg);
            } else {
              if let Some(tid) = res.thread_id {
                out_thread_id = Some(tid);
              }
              if let Some(m_url) = res.media_url {
                explicit_media_urls.push(m_url);
              }
              if let Some(th) = res.thinking {
                thinking_buf.push_str(&th);
              }
              if let Some(delta) = res.delta {
                accumulated.push_str(&delta);
              } else if let Some(full) = res.text {
                accumulated = full;
              }
            }
          }
        } else if let Some(ref send_req) = send_req_opt {
          if let StreamLineKind::Json(json) = parse_stream_line_json(&buf, &done_marker) {
            if let Some(tid) = extract_string_by_path(&json, send_req.thread_id_path.as_deref()) {
              out_thread_id = Some(tid);
            }
            if let Some(m_url) = extract_string_by_path(&json, send_req.media_url_path.as_deref()) {
              explicit_media_urls.push(m_url);
            }
            if let Some(th) = extract_string_by_path(&json, send_req.thinking_path.as_deref()) {
              thinking_buf.push_str(&th);
            }
            if let Some(delta) = extract_string_by_path(&json, send_req.delta_path.as_deref()) {
              accumulated.push_str(&delta);
            } else if let Some(full) = extract_string_by_path(&json, send_req.text_path.as_deref()) {
              accumulated = full;
            }
          }
        }
      }
    } else {
      let final_url = resp.url().to_string();
      let resp_headers = resp.headers().clone();
      let raw = resp.text().await.unwrap_or_default();
      let mut handled_by_script = false;
      if let Some(ref script) = runtime.protocol_script {
        let resp_json = build_sandbox_response_json(status_code, &final_url, &resp_headers, &raw);
        match plugin_codec_sandbox::invoke_hook_json(
          script.clone(),
          "parseResponse",
          vec![resp_json, sandbox_ctx],
        )
        .await
        {
          Ok(Some(val)) => {
            let parsed: CodecResponseResult = match serde_json::from_value(val) {
              Ok(p) => p,
              Err(e) => {
                return ProtocolOutcome::FallbackWebView(format!("parseResponse 返回格式无效: {e}"))
              }
            };
            if apply_sandbox_kv_updates(&mut kv_map, &parsed.kv_set) {
              kv_dirty = true;
            }
            if parsed.retry_after_refresh && !auth_refreshed {
              needs_retry_refresh = true;
            } else {
              if let Some(msg) = parsed.needs_auth {
                return ProtocolOutcome::NeedsAuth(msg);
              }
              if let Some(err_txt) = parsed.error {
                return ProtocolOutcome::FallbackWebView(err_txt);
              }
              if let Some(tid) = parsed.thread_id {
                out_thread_id = Some(tid);
              }
              if let Some(m_url) = parsed.media_url {
                explicit_media_urls.push(m_url);
              }
              explicit_media_urls.extend(parsed.media_urls);
              if let Some(th) = parsed.thinking {
                thinking_buf = th;
              }
              if let Some(txt) = parsed.text {
                accumulated = txt;
              }
              handled_by_script = true;
            }
          }
          Ok(None) => {}
          Err(err) => return ProtocolOutcome::FallbackWebView(err),
        }
      }
      if !needs_retry_refresh && !handled_by_script {
        if let Some(ref send_req) = send_req_opt {
          if let Ok(json) = serde_json::from_str::<Value>(&raw) {
            if let Some(err_txt) = extract_string_by_path(&json, send_req.error_path.as_deref()) {
              return ProtocolOutcome::FallbackWebView(err_txt);
            }
            if let Some(tid) = extract_string_by_path(&json, send_req.thread_id_path.as_deref()) {
              out_thread_id = Some(tid);
            }
            if let Some(m_url) = extract_string_by_path(&json, send_req.media_url_path.as_deref()) {
              explicit_media_urls.push(m_url);
            }
            for (kv_k, kv_path) in &send_req.kv_extract {
              if let Some(kv_val) = extract_string_by_path(&json, Some(kv_path)) {
                kv_map.insert(kv_k.clone(), kv_val);
                kv_dirty = true;
              }
            }
            if let Some(th) = extract_string_by_path(&json, send_req.thinking_path.as_deref()) {
              thinking_buf = th;
            }
            if let Some(txt) = extract_string_by_path(&json, send_req.text_path.as_deref()) {
              accumulated = txt;
            }
          }
        }
      }
    }

    if needs_retry_refresh {
      auth_refreshed = true;
      match check_plugin_auth(app_data_dir, provider_id, account_uuid, proxy_url, cookie_header).await {
        ProtocolOutcome::Ok(_) => {
          kv_map = load_kv_map(app_data_dir, &runtime.record.id, account_uuid);
          continue 'send_attempt;
        }
        ProtocolOutcome::NeedsAuth(msg) => return ProtocolOutcome::NeedsAuth(msg),
        ProtocolOutcome::FallbackWebView(err) => return ProtocolOutcome::FallbackWebView(err),
        ProtocolOutcome::NeedsApproval { .. } => {
          return ProtocolOutcome::FallbackWebView("插件登录刷新需要人工确认".to_string());
        }
      }
    }

    if kv_dirty && !kv_map.is_empty() {
      let _ = save_kv_map(app_data_dir, &runtime.record.id, account_uuid, &kv_map);
    }

    let final_text = format_thinking_and_reply(&thinking_buf, &accumulated);
    let media = extract_plugin_reply_media(&accumulated, &explicit_media_urls);
    if final_text.trim().is_empty() && media.is_empty() {
      return ProtocolOutcome::FallbackWebView("插件未提取到有效回复内容".to_string());
    }

    return ProtocolOutcome::Ok(ProtocolReply {
      text: final_text,
      media,
      thread_url: out_thread_id,
    });
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use ed25519_dalek::{Signer, SigningKey};
  use zip::write::SimpleFileOptions;

  fn build_test_zip(files: &[(&str, &[u8])]) -> Vec<u8> {
    let mut cursor = Cursor::new(Vec::new());
    {
      let mut writer = zip::ZipWriter::new(&mut cursor);
      let opts = SimpleFileOptions::default();
      for (name, content) in files {
        writer.start_file(name, opts).unwrap();
        writer.write_all(content).unwrap();
      }
      writer.finish().unwrap();
    }
    cursor.into_inner()
  }

  fn valid_manifest_json(id: &str, mode: &str) -> Vec<u8> {
    serde_json::to_vec_pretty(&serde_json::json!({
      "schema": "dap/1",
      "id": id,
      "version": "1.0.0",
      "name": "DeepSeek 测试",
      "shortName": "DeepSeek",
      "mode": mode,
      "platforms": ["desktop", "android", "ios"],
      "entryUrl": "https://chat.deepseek.com/",
      "auth": {
        "type": "webview_cookie",
        "readableCookieNames": ["ds_csrf"]
      },
      "permissions": {
        "allowedHosts": ["chat.deepseek.com"],
        "cookieHosts": ["chat.deepseek.com"],
        "mediaDownloadHosts": ["cdn.deepseek.com"],
        "allowLocalBridge": false
      },
      "protocol": {
        "sendMessage": {
          "method": "POST",
          "url": "https://chat.deepseek.com/api/chat",
          "stream": true,
          "deltaPath": "choices[0].delta.content"
        }
      }
    }))
    .unwrap()
  }

  #[test]
  fn reject_official_namespace_for_unverified_and_validate_domains() {
    let dir = std::env::temp_dir().join(format!("maam-plg-{}", Uuid::new_v4().simple()));
    fs::create_dir_all(&dir).unwrap();

    let zip_bytes = build_test_zip(&[
      ("manifest.json", &valid_manifest_json("official.fake", "protocol")),
      ("icon.svg", br#"<svg xmlns="http://www.w3.org/2000/svg"><circle cx="10" cy="10" r="8"/></svg>"#),
    ]);
    let extracted = parse_dhpkg_zip_bytes(&zip_bytes).unwrap();
    let res = commit_extracted_plugin(
      &dir,
      extracted,
      "unverified",
      "local_file",
      None,
      None,
      &GrantedPluginPermissions::default(),
    );
    assert!(res.is_err());
    assert!(res.unwrap_err().contains("official.*"));

    // 校验 cookieHosts 超出 allowedHosts 时拒绝
    let bad_cookie_host = serde_json::to_vec(&serde_json::json!({
      "schema": "dap/1",
      "id": "community.bad",
      "version": "1.0.0",
      "name": "Bad",
      "mode": "web",
      "entryUrl": "https://example.com/",
      "permissions": {
        "allowedHosts": ["example.com"],
        "cookieHosts": ["evil.com"]
      }
    }))
    .unwrap();
    assert!(parse_single_json_package(&bad_cookie_host).is_err());

    // 校验禁止通配符或内网域名
    let bad_private_host = serde_json::to_vec(&serde_json::json!({
      "schema": "dap/1",
      "id": "community.ssrf",
      "version": "1.0.0",
      "name": "SSRF",
      "mode": "web",
      "entryUrl": "https://127.0.0.1/",
      "permissions": {
        "allowedHosts": ["127.0.0.1"]
      }
    }))
    .unwrap();
    assert!(parse_single_json_package(&bad_private_host).is_err());

    let _ = fs::remove_dir_all(&dir);
  }

  #[test]
  fn reject_zip_slip_disallowed_files_and_xss_svg() {
    let slip_zip = build_test_zip(&[
      ("manifest.json", &valid_manifest_json("community.demo", "protocol")),
      ("../evil.txt", b"pwn"),
    ]);
    assert!(parse_dhpkg_zip_bytes(&slip_zip).is_err());

    let xss_svg_zip = build_test_zip(&[
      ("manifest.json", &valid_manifest_json("community.demo", "protocol")),
      ("icon.svg", br#"<svg onload="alert(1)"><circle cx="5" cy="5" r="4"/></svg>"#),
    ]);
    assert!(parse_dhpkg_zip_bytes(&xss_svg_zip).is_err());

    let eval_js_zip = build_test_zip(&[
      ("manifest.json", &valid_manifest_json("community.demo", "protocol")),
      ("protocol.js", b"export async function sendMessage(){ return eval('1+1'); }"),
    ]);
    assert!(parse_dhpkg_zip_bytes(&eval_js_zip).is_err());
  }

  #[test]
  fn verify_dhplg1_signature_and_revocation_kills_plugin() {
    let dir = std::env::temp_dir().join(format!("maam-plg-rev-{}", Uuid::new_v4().simple()));
    fs::create_dir_all(&dir).unwrap();

    let extracted = parse_dhpkg_zip_bytes(&build_test_zip(&[(
      "manifest.json",
      &valid_manifest_json("community.demo", "protocol"),
    )]))
    .unwrap();
    let snap = commit_extracted_plugin(
      &dir,
      extracted,
      "verified",
      "official_market",
      None,
      None,
      &GrantedPluginPermissions::default(),
    )
    .unwrap();
    assert_eq!(snap.installed.len(), 1);
    assert!(is_protocol_capable(&ProviderId::from_plugin_id("community.demo").unwrap()));

    let sk = SigningKey::from_bytes(&[7u8; 32]);
    let pk_b64 = URL_SAFE_NO_PAD.encode(sk.verifying_key().to_bytes());
    let raw_payload = r#"{"plugins":[],"revokedIds":[{"id":"community.demo","versions":"*","reason":"恶意请求"}]}"#;
    let sig = sk.sign(format!("{PLUGIN_SIGN_PREFIX}.3.{raw_payload}").as_bytes());
    let sig_b64 = URL_SAFE_NO_PAD.encode(sig.to_bytes());

    let verified = verify_signed_registry_with_key(3, raw_payload, &sig_b64, &pk_b64).unwrap();
    let changed = apply_revocations_to_store(&dir, &verified.revoked_ids);
    assert_eq!(changed, 1);
    assert!(!is_protocol_capable(&ProviderId::from_plugin_id("community.demo").unwrap()));
    let after = get_plugins_snapshot(&dir);
    assert!(after.installed[0].revoked);
    assert!(!after.installed[0].enabled);

    let _ = fs::remove_dir_all(&dir);
  }

  #[test]
  fn template_cookie_isolation_and_json_path_extraction() {
    let mut granted = HashMap::new();
    granted.insert("ds_csrf".to_string(), "allowed-csrf-token".to_string());
    let mut kv = HashMap::new();
    kv.insert("device".to_string(), "dev-01".to_string());

    let file_ids = vec!["file-1".to_string(), "file-2".to_string()];
    let file_urls = vec!["https://cdn.example.com/1.png".to_string()];
    let empty_settings = HashMap::new();
    let vars = TemplateVars {
      prompt: "hello \"world\"",
      thread_id: "thr-9",
      model: "deepseek-chat",
      attachments_text: "",
      api_key: "sk-test-123",
      uploaded_file_ids: &file_ids,
      uploaded_file_urls: &file_urls,
      granted_cookies: &granted,
      kv: &kv,
      settings: &empty_settings,
    };

    let body_tpl = serde_json::json!({
      "message": "{{prompt}}",
      "thread": "{{threadId}}",
      "csrf": "{{cookie.ds_csrf}}",
      "secret": "{{cookie.sessionid}}",
      "dev": "{{kv.device}}",
      "auth": "Bearer {{apiKey}}",
      "fileIds": "{{uploadedFileIds}}",
      "firstUrl": "{{uploadedFileUrl}}"
    });
    let rendered = render_template_value(&body_tpl, &vars);
    assert_eq!(rendered["message"], "hello \"world\"");
    assert_eq!(rendered["thread"], "thr-9");
    assert_eq!(rendered["csrf"], "allowed-csrf-token");
    assert_eq!(rendered["secret"], "");
    assert_eq!(rendered["dev"], "dev-01");
    assert_eq!(rendered["auth"], "Bearer sk-test-123");
    assert_eq!(rendered["fileIds"], serde_json::json!(["file-1", "file-2"]));
    assert_eq!(rendered["firstUrl"], "https://cdn.example.com/1.png");

    let sse_json = serde_json::json!({
      "choices": [{ "delta": { "content": "你好" } }],
      "conversation_id": "conv-88"
    });
    assert_eq!(
      extract_string_by_path(&sse_json, Some("choices[0].delta.content")).as_deref(),
      Some("你好")
    );
    assert_eq!(
      extract_string_by_path(&sse_json, Some("missing | conversation_id")).as_deref(),
      Some("conv-88")
    );

    let inj_vars = TemplateVars {
      prompt: "leak {{cookie.ds_csrf}} {{kv.device}}",
      thread_id: "thr-1",
      model: "m",
      attachments_text: "",
      api_key: "",
      uploaded_file_ids: &[],
      uploaded_file_urls: &[],
      granted_cookies: &granted,
      kv: &kv,
      settings: &empty_settings,
    };
    let rendered_inj = render_template_string("msg={{prompt}}&tok={{cookie.ds_csrf}}", &inj_vars);
    assert_eq!(
      rendered_inj,
      "msg=leak {{cookie.ds_csrf}} {{kv.device}}&tok=allowed-csrf-token"
    );
  }

  #[test]
  fn load_bundled_gemini_plugin_package() {
    let plugin_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../plugins/community.gemini");
    let extracted = parse_dev_directory_package(&plugin_dir).unwrap();
    assert_eq!(extracted.manifest.id, "community.gemini");
    assert_eq!(extracted.manifest.mode, "protocol");
    assert!(extracted
      .icon_data_url
      .as_deref()
      .is_some_and(|s| s.starts_with("data:image/svg+xml;base64,")));
    assert!(!extracted.raw_files.contains_key("adapter.json"));
    assert!(extracted.raw_files.contains_key("protocol.js"));
    assert!(extracted.manifest.auth.require_fingerprint_browser);

    let script = String::from_utf8(extracted.raw_files.get("protocol.js").unwrap().clone()).unwrap();
    let hooks = plugin_codec_sandbox::validate_codec_script(&script).unwrap();
    assert!(hooks.build_check_auth_request);
    assert!(hooks.parse_check_auth_response);
    assert!(hooks.build_send_request);
    assert!(hooks.parse_stream_line);
    assert!(hooks.parse_response);

    let tmp_dir = std::env::temp_dir().join(format!("maam-plg-gem-{}", Uuid::new_v4().simple()));
    fs::create_dir_all(&tmp_dir).unwrap();
    let snap = mount_dev_plugin_directory(
      &tmp_dir,
      plugin_dir.to_str().unwrap(),
      GrantedPluginPermissions::default(),
    )
    .unwrap();
    assert!(snap.installed.iter().any(|p| p.id == "community.gemini"));
    assert!(crate::providers::resolve_provider(
      &ProviderId::from_plugin_id("community.gemini").unwrap()
    )
    .is_some());
    assert!(is_protocol_capable(
      &ProviderId::from_plugin_id("community.gemini").unwrap()
    ));
    let _ = fs::remove_dir_all(&tmp_dir);
  }
}
