use super::*;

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

pub(crate) fn load_active_plugin_runtime(provider_id: &ProviderId) -> Result<LoadedPluginRuntime, String> {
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
