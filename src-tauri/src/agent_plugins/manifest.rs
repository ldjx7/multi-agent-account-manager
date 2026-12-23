use super::*;

pub(crate) fn is_forbidden_or_private_host(host: &str) -> bool {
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

pub(crate) fn validate_public_domain(raw: &str) -> Result<String, String> {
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

pub(crate) fn validate_https_public_url(raw: &str, allowed_hosts: &[String]) -> Result<Url, String> {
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

pub(crate) fn validate_local_bridge_config(cfg: &LocalBridgeConfig) -> Result<(), String> {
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

pub(crate) fn is_valid_semver(ver: &str) -> bool {
  let parts: Vec<&str> = ver.trim().split('.').collect();
  if parts.len() != 3 {
    return false;
  }
  parts
    .iter()
    .all(|p| !p.is_empty() && p.len() <= 8 && p.bytes().all(|b| b.is_ascii_digit()))
}

pub(crate) fn validate_and_normalize_manifest(manifest: &mut AgentPluginManifest) -> Result<(), String> {
  let schema = manifest.schema.trim();
  if schema != "dap/1" && schema != "dap/1.1" {
    return Err(format!("不支持的插件 schema: {}", manifest.schema));
  }
  manifest.schema = schema.to_string();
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
  let raw_platforms = if !manifest.requirements.platforms.is_empty() {
    manifest.requirements.platforms.clone()
  } else {
    manifest.platforms.clone()
  };
  let normalized_platforms = if raw_platforms.is_empty() {
    default_platforms()
  } else {
    let mut clean_platforms = Vec::new();
    for p in &raw_platforms {
      let low = p.trim().to_ascii_lowercase();
      if matches!(low.as_str(), "desktop" | "android" | "ios") && !clean_platforms.contains(&low) {
        clean_platforms.push(low);
      }
    }
    if clean_platforms.is_empty() {
      return Err("manifest.platforms 至少需包含 desktop / android / ios 之一".to_string());
    }
    clean_platforms
  };
  manifest.platforms = normalized_platforms.clone();
  manifest.requirements.platforms = normalized_platforms;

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

  let mut needs_fp = manifest.requirements.fingerprint_browser
    || manifest.auth.require_fingerprint_browser;
  let mut clean_caps = Vec::new();
  for cap in &manifest.capabilities {
    let norm = cap.trim().to_ascii_lowercase();
    if norm == "fingerprint_browser" {
      needs_fp = true;
      continue;
    }
    if !norm.is_empty() && norm.len() <= 48 && !clean_caps.iter().any(|c| c == &norm) {
      clean_caps.push(norm);
    }
  }
  manifest.capabilities = clean_caps;
  if needs_fp {
    manifest.requirements.fingerprint_browser = true;
    manifest.auth.require_fingerprint_browser = true;
  }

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

pub(crate) fn sanitize_and_encode_icon(filename: &str, bytes: &[u8]) -> Result<String, String> {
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

pub(crate) fn has_svg_inline_event_handler(lower_svg: &str) -> bool {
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

pub(crate) fn is_allowed_archive_entry_name(name: &str) -> bool {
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

pub(crate) fn validate_protocol_script_bytes(bytes: &[u8]) -> Result<(), String> {
  if !allow_unverified_plugins() && current_platform() == "ios" {
    return Err("iOS App Store 渠道不支持动态协议脚本 protocol.js".to_string());
  }
  let text =
    std::str::from_utf8(bytes).map_err(|_| "protocol.js 必须是 UTF-8 文本".to_string())?;
  let _ = sandbox::validate_codec_script(text)?;
  Ok(())
}

pub(crate) fn normalize_plugin_site_adapter(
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

pub(crate) fn validate_protocol_spec(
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
      && (rt.record.manifest.requirements.fingerprint_browser
        || rt.record.manifest.auth.require_fingerprint_browser)
  })
}

pub fn plugin_backend_capabilities(provider_id: &ProviderId) -> crate::agent_backend::BackendCapabilities {
  let Some(plugin_id) = provider_id.plugin_id() else {
    return crate::agent_backend::BackendCapabilities::default();
  };
  let Ok(guard) = active_runtimes().read() else {
    return crate::agent_backend::BackendCapabilities::default();
  };
  let Some(rt) = guard.get(plugin_id) else {
    return crate::agent_backend::BackendCapabilities::default();
  };
  let active = rt.record.enabled && !rt.record.revoked && rt.record.platform_supported;
  let protocol = active
    && matches!(
      rt.record.manifest.mode.as_str(),
      "protocol" | "local_bridge"
    );
  let caps = &rt.record.manifest.capabilities;
  let has_cap = |name: &str| caps.iter().any(|c| c.eq_ignore_ascii_case(name));
  crate::agent_backend::BackendCapabilities {
    protocol,
    stream: protocol && (has_cap("stream") || rt.protocol_script.is_some()),
    thinking: protocol && has_cap("thinking"),
    upload: protocol
      && (rt.protocol.as_ref().is_some_and(|p| p.upload_file.is_some())
        || rt.protocol_script.is_some()
        || has_cap("image_in")
        || has_cap("upload")),
    threads: protocol && has_cap("threads"),
  }
}

pub fn plugin_backend_requirements(provider_id: &ProviderId) -> crate::agent_backend::BackendRequirements {
  let Some(plugin_id) = provider_id.plugin_id() else {
    return crate::agent_backend::BackendRequirements::default();
  };
  let Ok(guard) = active_runtimes().read() else {
    return crate::agent_backend::BackendRequirements::default();
  };
  let Some(rt) = guard.get(plugin_id) else {
    return crate::agent_backend::BackendRequirements::default();
  };
  let active = rt.record.enabled && !rt.record.revoked;
  let fp = active
    && (rt.record.manifest.requirements.fingerprint_browser
      || rt.record.manifest.auth.require_fingerprint_browser);
  crate::agent_backend::BackendRequirements {
    fingerprint_browser: fp,
    webview_login: !fp && rt.record.manifest.auth.r#type == "webview_cookie",
  }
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
