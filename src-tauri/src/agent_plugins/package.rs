use super::*;

pub(crate) fn extract_icon_from_raw_files(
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

pub(crate) fn normalize_zip_entry_path(raw: &str) -> Result<String, String> {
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

pub(crate) struct ExtractedPackageFiles {
  pub(crate) manifest: AgentPluginManifest,
  pub(crate) icon_data_url: Option<String>,
  pub(crate) icon_dark_data_url: Option<String>,
  pub(crate) has_protocol_script: bool,
  pub(crate) raw_files: HashMap<String, Vec<u8>>,
  pub(crate) sha256: String,
}

pub(crate) fn parse_dhpkg_zip_bytes(zip_bytes: &[u8]) -> Result<ExtractedPackageFiles, String> {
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

pub(crate) fn parse_single_json_package(json_bytes: &[u8]) -> Result<ExtractedPackageFiles, String> {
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

pub(crate) fn parse_dev_directory_package(dir: &Path) -> Result<ExtractedPackageFiles, String> {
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

pub(crate) fn build_local_preview(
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
    prefers_fingerprint_browser: manifest.requirements.fingerprint_browser
      || manifest.auth.require_fingerprint_browser
      || manifest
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
