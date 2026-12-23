use super::*;

#[derive(Debug, Clone)]
pub(crate) struct LoadedPluginRuntime {
  pub(crate) record: InstalledAgentPlugin,
  pub(crate) protocol: Option<ProtocolSpec>,
  pub(crate) protocol_script: Option<String>,
}

pub(crate) static ACTIVE_PLUGIN_RUNTIMES: OnceLock<RwLock<HashMap<String, LoadedPluginRuntime>>> =
  OnceLock::new();

pub(crate) fn active_runtimes() -> &'static RwLock<HashMap<String, LoadedPluginRuntime>> {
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

pub(crate) fn official_server_base_url() -> Option<String> {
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

pub(crate) fn registry_file_path(app_data_dir: &Path) -> PathBuf {
  plugins_root_dir(app_data_dir).join("registry.json")
}

pub(crate) fn official_cache_file_path(app_data_dir: &Path) -> PathBuf {
  plugins_root_dir(app_data_dir).join("cache").join("official_index.json")
}

pub(crate) fn installed_version_dir(app_data_dir: &Path, plugin_id: &str, version: &str) -> PathBuf {
  plugins_root_dir(app_data_dir)
    .join("installed")
    .join(plugin_id)
    .join(version)
}

pub(crate) fn kv_file_path(app_data_dir: &Path, plugin_id: &str, account_uuid: &str) -> PathBuf {
  let clean_uuid: String = account_uuid
    .chars()
    .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
    .collect();
  plugins_root_dir(app_data_dir)
    .join("kv")
    .join(format!("{plugin_id}__{clean_uuid}.json"))
}

pub(crate) fn write_bytes_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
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

pub(crate) fn load_store(app_data_dir: &Path) -> PluginStoreFile {
  let path = registry_file_path(app_data_dir);
  let Ok(raw) = fs::read_to_string(path) else {
    return PluginStoreFile::default();
  };
  serde_json::from_str::<PluginStoreFile>(&raw).unwrap_or_default()
}

pub(crate) fn save_store(app_data_dir: &Path, store: &PluginStoreFile) -> Result<(), String> {
  let bytes =
    serde_json::to_vec_pretty(store).map_err(|e| format!("序列化插件注册表失败: {e}"))?;
  write_bytes_atomic(&registry_file_path(app_data_dir), &bytes)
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
        prefers_fingerprint_browser: rec.manifest.requirements.fingerprint_browser
          || rec.manifest.auth.require_fingerprint_browser
          || rec
            .manifest
            .capabilities
            .iter()
            .any(|c| c.eq_ignore_ascii_case("fingerprint_browser")),
        require_fingerprint_browser: rec.manifest.requirements.fingerprint_browser
          || rec.manifest.auth.require_fingerprint_browser,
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

pub(crate) fn commit_extracted_plugin(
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
