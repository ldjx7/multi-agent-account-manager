use super::*;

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

pub(crate) fn default_auth_type() -> String {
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

pub(crate) fn default_bridge_chat_path() -> String {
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

pub(crate) fn default_post_method() -> String {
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

pub(crate) fn default_upload_file_field() -> String {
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

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PluginRequirements {
  #[serde(default)]
  pub fingerprint_browser: bool,
  #[serde(default)]
  pub platforms: Vec<String>,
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
  pub requirements: PluginRequirements,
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

pub(crate) fn default_platforms() -> Vec<String> {
  vec!["desktop".to_string(), "android".to_string(), "ios".to_string()]
}

pub(crate) fn default_mode() -> String {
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
  pub requirements: PluginRequirements,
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

pub(crate) fn default_unverified_trust() -> String {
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

pub(crate) fn default_star() -> String {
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

pub(crate) fn default_true() -> bool {
  true
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PluginStoreFile {
  #[serde(default)]
  pub(crate) installed: Vec<InstalledAgentPlugin>,
  #[serde(default)]
  pub(crate) sources: Vec<ThirdPartyPluginSource>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CachedOfficialIndex {
  #[serde(default)]
  pub(crate) version: i64,
  #[serde(default)]
  pub(crate) updated_at_ms: i64,
  #[serde(default)]
  pub(crate) signature: String,
  #[serde(default)]
  pub(crate) raw_payload: String,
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
