use super::*;

pub(crate) fn hex_sha256(bytes: &[u8]) -> String {
  let digest = Sha256::digest(bytes);
  encode_hex(&digest)
}

pub(crate) fn encode_hex(bytes: &[u8]) -> String {
  const HEX: &[u8; 16] = b"0123456789abcdef";
  let mut out = String::with_capacity(bytes.len() * 2);
  for b in bytes {
    out.push(HEX[(b >> 4) as usize] as char);
    out.push(HEX[(b & 0x0f) as usize] as char);
  }
  out
}

pub(crate) fn verify_signed_registry_with_key(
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

pub(crate) fn revocations_match_version(spec: &str, version: &str) -> bool {
  let s = spec.trim();
  if s.is_empty() || s == "*" {
    return true;
  }
  s.split(',').any(|part| part.trim() == version.trim())
}

pub(crate) fn validate_market_source_url(raw: &str) -> Result<(Url, bool), String> {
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

pub(crate) fn build_market_http_client(timeout_secs: u64, is_loopback: bool) -> Result<reqwest::Client, String> {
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

pub(crate) async fn fetch_bounded_bytes_with_redirects(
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

pub(crate) fn is_valid_sha256_hex(raw: &str) -> bool {
  let clean = raw.trim();
  clean.len() == 64 && clean.bytes().all(|b| b.is_ascii_hexdigit())
}

pub(crate) async fn download_market_package_bytes(raw_url: &str) -> Result<Vec<u8>, String> {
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
