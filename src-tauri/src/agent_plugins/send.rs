use super::*;

pub(crate) struct PreparedSendContext {
  pub(crate) runtime: LoadedPluginRuntime,
  pub(crate) is_local_bridge: bool,
  pub(crate) spec: ProtocolSpec,
  pub(crate) send_req_opt: Option<ProtocolRequestSpec>,
  pub(crate) kv_map: HashMap<String, String>,
  pub(crate) kv_dirty: bool,
  pub(crate) api_key: String,
  pub(crate) settings_strings: HashMap<String, String>,
  pub(crate) granted_cookies: HashMap<String, String>,
  pub(crate) model_name: String,
  pub(crate) client: reqwest::Client,
}

pub(crate) struct StreamExecutionOutput {
  pub(crate) accumulated: String,
  pub(crate) thinking_buf: String,
  pub(crate) explicit_media_urls: Vec<String>,
  pub(crate) out_thread_id: Option<String>,
  pub(crate) needs_retry_refresh: bool,
  pub(crate) error: Option<String>,
  pub(crate) needs_auth: Option<String>,
}

pub(crate) fn prepare_send_context(
  app_data_dir: &Path,
  provider_id: &ProviderId,
  account_uuid: &str,
  proxy_url: Option<&Url>,
  cookie_header: &str,
) -> Result<PreparedSendContext, ProtocolOutcome<ProtocolReply>> {
  let runtime = load_active_plugin_runtime(provider_id).map_err(ProtocolOutcome::FallbackWebView)?;

  let is_local_bridge = runtime.record.manifest.mode == "local_bridge";
  if is_local_bridge && (!runtime.record.granted_local_bridge || current_platform() != "desktop") {
    return Err(ProtocolOutcome::NeedsAuth(
      "该插件尚未获授权启动本地协议桥".to_string(),
    ));
  }

  let has_script = runtime.protocol_script.is_some();
  let spec = match runtime.protocol.clone() {
    Some(s) if s.send_message.is_some() || has_script => s,
    other if is_local_bridge => {
      let Some(ref bridge) = runtime.record.manifest.local_bridge else {
        return Err(ProtocolOutcome::FallbackWebView(
          "local_bridge 插件缺少 localBridge 配置".to_string(),
        ));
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
        thinking_path: Some(
          "thinking | reasoning | choices[0].delta.reasoning_content".to_string(),
        ),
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
    Some(_) => {
      return Err(ProtocolOutcome::FallbackWebView(
        "插件未定义 sendMessage 协议接口".to_string(),
      ))
    }
    None => {
      return Err(ProtocolOutcome::FallbackWebView(
        "插件未声明协议接口，已回退网页模式".to_string(),
      ))
    }
  };
  let send_req_opt = spec.send_message.clone();

  let is_api_key_auth = runtime.record.manifest.auth.r#type == "api_key";
  let is_no_auth = runtime.record.manifest.auth.r#type == "none" || is_local_bridge;
  let kv_map = load_kv_map(app_data_dir, &runtime.record.id, account_uuid);
  let api_key = kv_map.get("apiKey").cloned().unwrap_or_default();
  let settings_strings = resolve_plugin_settings_strings(&runtime.record.manifest, &kv_map);

  let all_cookies = parse_cookie_map(cookie_header);
  if is_api_key_auth {
    if api_key.trim().is_empty() {
      return Err(ProtocolOutcome::NeedsAuth(format!(
        "请先为 {} 配置 API Key / Token",
        runtime.record.manifest.short_name
      )));
    }
  } else if !is_no_auth {
    let missing_cookies = missing_required_cookies(&runtime.record.manifest, &all_cookies);
    if !missing_cookies.is_empty() {
      return Err(ProtocolOutcome::NeedsAuth(format!(
        "{} 缺少必需登录 Cookie（{}），请重新登录或导入 Cookie",
        runtime.record.manifest.short_name,
        missing_cookies.join(", ")
      )));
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
    .unwrap_or("")
    .to_string();
  let timeout_secs = spec.timeout_secs.unwrap_or(60).clamp(10, 180);
  let client = build_plugin_no_redirect_client(proxy_url, timeout_secs, is_local_bridge)
    .map_err(ProtocolOutcome::FallbackWebView)?;

  Ok(PreparedSendContext {
    runtime,
    is_local_bridge,
    spec,
    send_req_opt,
    kv_map,
    kv_dirty: false,
    api_key,
    settings_strings,
    granted_cookies,
    model_name,
    client,
  })
}

pub(crate) async fn upload_plugin_attachments(
  prep: &PreparedSendContext,
  cookie_header: &str,
  thread_str: &str,
  attachments: &[DirectUploadAttachment],
) -> Result<(Vec<String>, Vec<String>), ProtocolOutcome<ProtocolReply>> {
  let mut uploaded_file_ids: Vec<String> = Vec::new();
  let mut uploaded_file_urls: Vec<String> = Vec::new();
  let Some(ref upload_spec) = prep.spec.upload_file else {
    return Ok((uploaded_file_ids, uploaded_file_urls));
  };
  let base_vars = TemplateVars {
    prompt: "",
    thread_id: thread_str,
    model: &prep.model_name,
    attachments_text: "",
    api_key: &prep.api_key,
    uploaded_file_ids: &[],
    uploaded_file_urls: &[],
    granted_cookies: &prep.granted_cookies,
    kv: &prep.kv_map,
    settings: &prep.settings_strings,
  };
  let rendered_up_url = render_template_string(&upload_spec.url, &base_vars);
  let up_target =
    validate_hop_url(&prep.runtime.record.manifest, &rendered_up_url, prep.is_local_bridge)
      .map_err(ProtocolOutcome::FallbackWebView)?;
  let up_method =
    reqwest::Method::from_bytes(upload_spec.method.trim().to_ascii_uppercase().as_bytes())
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

    let mut req = prep
      .client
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
    if !cookie_header.trim().is_empty()
      && should_attach_cookie_for_host(&prep.runtime.record.manifest, up_host)
    {
      req = req.header(reqwest::header::COOKIE, cookie_header);
    }
    let up_resp = req
      .send()
      .await
      .map_err(|err| ProtocolOutcome::FallbackWebView(format!("插件上传附件失败: {}", format_reqwest_err(&err))))?;
    let up_code = up_resp.status().as_u16();
    if up_code == 401 || up_code == 403 || upload_spec.auth_status_codes.contains(&up_code) {
      return Err(ProtocolOutcome::NeedsAuth(format!(
        "{} 附件上传鉴权失效 (HTTP {up_code})，请重新登录",
        prep.runtime.record.manifest.short_name
      )));
    }
    if !up_resp.status().is_success() {
      return Err(ProtocolOutcome::FallbackWebView(format!(
        "插件上传附件返回 HTTP {up_code}"
      )));
    }
    let up_raw = up_resp.text().await.unwrap_or_default();
    if let Ok(up_json) = serde_json::from_str::<Value>(&up_raw) {
      if let Some(err_txt) = extract_string_by_path(&up_json, upload_spec.error_path.as_deref()) {
        return Err(ProtocolOutcome::FallbackWebView(err_txt));
      }
      if let Some(fid) = extract_string_by_path(
        &up_json,
        upload_spec
          .result_id_path
          .as_deref()
          .or(Some("id | file_id | data.id")),
      ) {
        uploaded_file_ids.push(fid);
      }
      if let Some(furl) = extract_string_by_path(
        &up_json,
        upload_spec
          .result_url_path
          .as_deref()
          .or(Some("url | file_url | data.url")),
      ) {
        uploaded_file_urls.push(furl);
      }
    }
  }
  Ok((uploaded_file_ids, uploaded_file_urls))
}

pub(crate) struct BuiltRequestPlan {
  pub(crate) method: reqwest::Method,
  pub(crate) target_url: Url,
  pub(crate) headers: HashMap<String, String>,
  pub(crate) body: Option<Value>,
  pub(crate) is_stream: bool,
  pub(crate) done_marker: String,
  pub(crate) auth_status_codes: Vec<u16>,
}

pub(crate) fn resolve_script_request_plan(
  manifest: &AgentPluginManifest,
  is_local_bridge: bool,
  plan: CodecHttpRequestPlan,
  send_req_opt: Option<&ProtocolRequestSpec>,
) -> Result<BuiltRequestPlan, String> {
  let target_url = validate_hop_url(manifest, &plan.url, is_local_bridge)?;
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
    .unwrap_or_else(|| send_req_opt.is_some_and(|r| r.stream));
  let done_marker = plan
    .done_marker
    .or_else(|| send_req_opt.and_then(|r| r.done_marker.clone()))
    .map(|s| s.trim().to_string())
    .filter(|s| !s.is_empty())
    .unwrap_or_else(|| "[DONE]".to_string());
  Ok(BuiltRequestPlan {
    method,
    target_url,
    headers: plan.headers,
    body: plan.body,
    is_stream,
    done_marker,
    auth_status_codes: plan.auth_status_codes,
  })
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn build_declarative_request(
  prep: &PreparedSendContext,
  send_req: &ProtocolRequestSpec,
  effective_prompt: &str,
  thread_str: &str,
  attachments_summary: &str,
  uploaded_file_ids: &[String],
  uploaded_file_urls: &[String],
) -> Result<BuiltRequestPlan, String> {
  let vars = TemplateVars {
    prompt: effective_prompt,
    thread_id: thread_str,
    model: &prep.model_name,
    attachments_text: attachments_summary,
    api_key: &prep.api_key,
    uploaded_file_ids,
    uploaded_file_urls,
    granted_cookies: &prep.granted_cookies,
    kv: &prep.kv_map,
    settings: &prep.settings_strings,
  };
  let rendered_url = render_template_string(&send_req.url, &vars);
  let target_url = validate_hop_url(
    &prep.runtime.record.manifest,
    &rendered_url,
    prep.is_local_bridge,
  )?;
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
  Ok(BuiltRequestPlan {
    method,
    target_url,
    headers: rendered_headers,
    body: rendered_body,
    is_stream: send_req.stream,
    done_marker,
    auth_status_codes: send_req.auth_status_codes.clone(),
  })
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn execute_stream_response(
  prep: &mut PreparedSendContext,
  resp: &mut reqwest::Response,
  done_marker: &str,
  sandbox_ctx: &Value,
  initial_thread_id: Option<&str>,
  auth_refreshed: bool,
  progress_tx: &Option<UnboundedSender<String>>,
) -> Result<StreamExecutionOutput, ProtocolOutcome<ProtocolReply>> {
  let script_stream = if let Some(ref script) = prep.runtime.protocol_script {
    match AsyncStreamCodecSession::start(script.clone()).await {
      Ok(sess) => sess,
      Err(err) => return Err(ProtocolOutcome::FallbackWebView(err)),
    }
  } else {
    None
  };

  let mut accumulated = String::new();
  let mut thinking_buf = String::new();
  let mut explicit_media_urls: Vec<String> = Vec::new();
  let mut out_thread_id: Option<String> = initial_thread_id.map(ToString::to_string);
  let mut needs_retry_refresh = false;
  let mut error = None;
  let mut needs_auth = None;

  let mut stream_state = Value::Object(serde_json::Map::new());
  let mut buf = String::new();
  'stream_loop: while let Ok(Some(chunk)) = resp.chunk().await {
    let piece = String::from_utf8_lossy(&chunk);
    buf.push_str(&piece);
    while let Some(nl_pos) = buf.find('\n') {
      let line = buf[..nl_pos].trim_end_matches('\r').to_string();
      buf.drain(..=nl_pos);
      if let Some(ref sess) = script_stream {
        match sess
          .parse_line(line, stream_state.clone(), sandbox_ctx.clone())
          .await
        {
          Ok(Some(res)) => {
            if let Some(next_st) = res.state {
              stream_state = next_st;
            }
            if apply_sandbox_kv_updates(&mut prep.kv_map, &res.kv_set) {
              prep.kv_dirty = true;
            }
            if res.retry_after_refresh && !auth_refreshed {
              needs_retry_refresh = true;
              break 'stream_loop;
            }
            if let Some(msg) = res.needs_auth {
              needs_auth = Some(msg);
              break 'stream_loop;
            }
            if let Some(err_txt) = res.error {
              error = Some(err_txt);
              break 'stream_loop;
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
          Err(err) => return Err(ProtocolOutcome::FallbackWebView(err)),
        }
        continue;
      }
      let Some(ref send_req) = prep.send_req_opt else {
        continue;
      };
      match parse_stream_line_json(&line, done_marker) {
        StreamLineKind::Ignore => continue,
        StreamLineKind::Done => break 'stream_loop,
        StreamLineKind::Json(json) => {
          if let Some(err_txt) = extract_string_by_path(&json, send_req.error_path.as_deref()) {
            error = Some(err_txt);
            break 'stream_loop;
          }
          if let Some(tid) = extract_string_by_path(&json, send_req.thread_id_path.as_deref()) {
            out_thread_id = Some(tid);
          }
          if let Some(m_url) = extract_string_by_path(&json, send_req.media_url_path.as_deref()) {
            explicit_media_urls.push(m_url);
          }
          for (kv_k, kv_path) in &send_req.kv_extract {
            if let Some(kv_val) = extract_string_by_path(&json, Some(kv_path)) {
              prep.kv_map.insert(kv_k.clone(), kv_val);
              prep.kv_dirty = true;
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
  if !needs_retry_refresh && needs_auth.is_none() && error.is_none() && !buf.trim().is_empty() {
    if let Some(ref sess) = script_stream {
      if let Ok(Some(res)) = sess
        .parse_line(
          buf.trim_end_matches('\r').to_string(),
          stream_state,
          sandbox_ctx.clone(),
        )
        .await
      {
        if apply_sandbox_kv_updates(&mut prep.kv_map, &res.kv_set) {
          prep.kv_dirty = true;
        }
        if res.retry_after_refresh && !auth_refreshed {
          needs_retry_refresh = true;
        } else if let Some(msg) = res.needs_auth {
          needs_auth = Some(msg);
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
    } else if let Some(ref send_req) = prep.send_req_opt {
      if let StreamLineKind::Json(json) = parse_stream_line_json(&buf, done_marker) {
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

  Ok(StreamExecutionOutput {
    accumulated,
    thinking_buf,
    explicit_media_urls,
    out_thread_id,
    needs_retry_refresh,
    error,
    needs_auth,
  })
}

pub(crate) async fn execute_non_stream_response(
  prep: &mut PreparedSendContext,
  resp: reqwest::Response,
  status_code: u16,
  sandbox_ctx: Value,
  initial_thread_id: Option<&str>,
  auth_refreshed: bool,
) -> Result<StreamExecutionOutput, ProtocolOutcome<ProtocolReply>> {
  let final_url = resp.url().to_string();
  let resp_headers = resp.headers().clone();
  let raw = resp.text().await.unwrap_or_default();

  let mut accumulated = String::new();
  let mut thinking_buf = String::new();
  let mut explicit_media_urls: Vec<String> = Vec::new();
  let mut out_thread_id: Option<String> = initial_thread_id.map(ToString::to_string);
  let mut needs_retry_refresh = false;
  let mut handled_by_script = false;

  if let Some(ref script) = prep.runtime.protocol_script {
    let resp_json = build_sandbox_response_json(status_code, &final_url, &resp_headers, &raw);
    match sandbox::invoke_hook_json(script.clone(), "parseResponse", vec![resp_json, sandbox_ctx])
      .await
    {
      Ok(Some(val)) => {
        let parsed: CodecResponseResult = serde_json::from_value(val)
          .map_err(|e| ProtocolOutcome::FallbackWebView(format!("parseResponse 返回格式无效: {e}")))?;
        if apply_sandbox_kv_updates(&mut prep.kv_map, &parsed.kv_set) {
          prep.kv_dirty = true;
        }
        if parsed.retry_after_refresh && !auth_refreshed {
          needs_retry_refresh = true;
        } else {
          if let Some(msg) = parsed.needs_auth {
            return Err(ProtocolOutcome::NeedsAuth(msg));
          }
          if let Some(err_txt) = parsed.error {
            return Err(ProtocolOutcome::FallbackWebView(err_txt));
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
      Err(err) => return Err(ProtocolOutcome::FallbackWebView(err)),
    }
  }

  if !needs_retry_refresh && !handled_by_script {
    if let Some(ref send_req) = prep.send_req_opt {
      if let Ok(json) = serde_json::from_str::<Value>(&raw) {
        if let Some(err_txt) = extract_string_by_path(&json, send_req.error_path.as_deref()) {
          return Err(ProtocolOutcome::FallbackWebView(err_txt));
        }
        if let Some(tid) = extract_string_by_path(&json, send_req.thread_id_path.as_deref()) {
          out_thread_id = Some(tid);
        }
        if let Some(m_url) = extract_string_by_path(&json, send_req.media_url_path.as_deref()) {
          explicit_media_urls.push(m_url);
        }
        for (kv_k, kv_path) in &send_req.kv_extract {
          if let Some(kv_val) = extract_string_by_path(&json, Some(kv_path)) {
            prep.kv_map.insert(kv_k.clone(), kv_val);
            prep.kv_dirty = true;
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

  Ok(StreamExecutionOutput {
    accumulated,
    thinking_buf,
    explicit_media_urls,
    out_thread_id,
    needs_retry_refresh,
    error: None,
    needs_auth: None,
  })
}

pub(crate) fn finalize_protocol_reply(
  app_data_dir: &Path,
  prep: &PreparedSendContext,
  account_uuid: &str,
  thinking_buf: &str,
  accumulated: &str,
  explicit_media_urls: &[String],
  out_thread_id: Option<String>,
) -> ProtocolOutcome<ProtocolReply> {
  if prep.kv_dirty && !prep.kv_map.is_empty() {
    let _ = save_kv_map(app_data_dir, &prep.runtime.record.id, account_uuid, &prep.kv_map);
  }

  let final_text = format_thinking_and_reply(thinking_buf, accumulated);
  let media = extract_plugin_reply_media(accumulated, explicit_media_urls);
  if final_text.trim().is_empty() && media.is_empty() {
    return ProtocolOutcome::FallbackWebView("插件未提取到有效回复内容".to_string());
  }

  ProtocolOutcome::Ok(ProtocolReply {
    text: final_text,
    media,
    thread_url: out_thread_id,
  })
}

const MAX_PROTOCOL_STEPS: usize = 8;

fn response_headers_to_map(headers: &reqwest::header::HeaderMap) -> HashMap<String, String> {
  let mut out = HashMap::new();
  for (k, v) in headers {
    if let Ok(s) = v.to_str() {
      out.insert(k.as_str().to_ascii_lowercase(), s.to_string());
    }
  }
  out
}

#[allow(clippy::too_many_arguments)]
async fn run_multistep_send_message(
  app_data_dir: &Path,
  account_uuid: &str,
  cookie_header: &str,
  script: &str,
  prep: &mut PreparedSendContext,
  effective_prompt: &str,
  thread_id: Option<&str>,
  attachments_summary: &str,
  uploaded_file_ids: &[String],
  uploaded_file_urls: &[String],
  progress_tx: &Option<UnboundedSender<String>>,
) -> ProtocolOutcome<ProtocolReply> {
  let thread_str = thread_id.unwrap_or("");
  let mut state = Value::Null;
  let mut last_response = Value::Null;

  for _step in 0..MAX_PROTOCOL_STEPS {
    let sandbox_ctx = build_sandbox_ctx_json(
      &prep.runtime.record.manifest,
      effective_prompt,
      thread_str,
      &prep.model_name,
      attachments_summary,
      &prep.api_key,
      uploaded_file_ids,
      uploaded_file_urls,
      &prep.granted_cookies,
      &prep.kv_map,
    );
    let step_input = serde_json::json!({
      "ctx": sandbox_ctx,
      "state": state,
      "response": last_response,
    });
    let action_val = match sandbox::invoke_hook_json(
      script.to_string(),
      "sendMessage",
      vec![step_input],
    )
    .await
    {
      Ok(Some(v)) => v,
      Ok(None) => {
        return ProtocolOutcome::FallbackWebView("sendMessage 未返回有效的步骤指令".to_string())
      }
      Err(err) => return ProtocolOutcome::FallbackWebView(err),
    };

    let action: sandbox::CodecStepAction = match serde_json::from_value(action_val) {
      Ok(a) => a,
      Err(e) => {
        return ProtocolOutcome::FallbackWebView(format!("sendMessage 返回步骤格式无效: {e}"))
      }
    };

    match action {
      sandbox::CodecStepAction::Request {
        request,
        state: next_state,
        kv_set,
      } => {
        if apply_sandbox_kv_updates(&mut prep.kv_map, &request.kv_set) {
          prep.kv_dirty = true;
        }
        if apply_sandbox_kv_updates(&mut prep.kv_map, &kv_set) {
          prep.kv_dirty = true;
        }
        let built = match resolve_script_request_plan(
          &prep.runtime.record.manifest,
          prep.is_local_bridge,
          request,
          prep.send_req_opt.as_ref(),
        ) {
          Ok(b) => b,
          Err(err) => return ProtocolOutcome::FallbackWebView(err),
        };
        let resp = match send_with_verified_redirects(
          &prep.client,
          &prep.runtime.record.manifest,
          built.method,
          built.target_url,
          &built.headers,
          built.body.as_ref(),
          cookie_header,
          prep.is_local_bridge,
        )
        .await
        {
          Ok(r) => r,
          Err(err) => return ProtocolOutcome::FallbackWebView(err),
        };
        let status_code = resp.status().as_u16();
        if built.auth_status_codes.contains(&status_code) {
          return ProtocolOutcome::NeedsAuth(format!(
            "{} 登录态失效 (HTTP {status_code})，请重新登录",
            prep.runtime.record.manifest.short_name
          ));
        }
        let final_url = resp.url().to_string();
        let resp_headers = resp.headers().clone();
        let raw = resp.text().await.unwrap_or_default();
        state = next_state;
        last_response = build_sandbox_response_json(status_code, &final_url, &resp_headers, &raw);
      }
      sandbox::CodecStepAction::Stream {
        request,
        state: next_state,
        kv_set,
      } => {
        if apply_sandbox_kv_updates(&mut prep.kv_map, &request.kv_set) {
          prep.kv_dirty = true;
        }
        if apply_sandbox_kv_updates(&mut prep.kv_map, &kv_set) {
          prep.kv_dirty = true;
        }
        let built = match resolve_script_request_plan(
          &prep.runtime.record.manifest,
          prep.is_local_bridge,
          request,
          prep.send_req_opt.as_ref(),
        ) {
          Ok(b) => b,
          Err(err) => return ProtocolOutcome::FallbackWebView(err),
        };
        let mut resp = match send_with_verified_redirects(
          &prep.client,
          &prep.runtime.record.manifest,
          built.method,
          built.target_url,
          &built.headers,
          built.body.as_ref(),
          cookie_header,
          prep.is_local_bridge,
        )
        .await
        {
          Ok(r) => r,
          Err(err) => return ProtocolOutcome::FallbackWebView(err),
        };
        let status_code = resp.status().as_u16();
        if built.auth_status_codes.contains(&status_code) {
          return ProtocolOutcome::NeedsAuth(format!(
            "{} 登录态失效 (HTTP {status_code})，请重新登录",
            prep.runtime.record.manifest.short_name
          ));
        }
        let final_url = resp.url().to_string();
        let headers_map = response_headers_to_map(resp.headers());
        if !resp.status().is_success() {
          let err_body = resp.text().await.unwrap_or_default();
          state = next_state;
          last_response = serde_json::json!({
            "status": status_code,
            "finalUrl": final_url,
            "headers": headers_map,
            "text": err_body,
            "isStream": true,
          });
        } else {
          let stream_ctx = build_sandbox_ctx_json(
            &prep.runtime.record.manifest,
            effective_prompt,
            thread_str,
            &prep.model_name,
            attachments_summary,
            &prep.api_key,
            uploaded_file_ids,
            uploaded_file_urls,
            &prep.granted_cookies,
            &prep.kv_map,
          );
          let out = match execute_stream_response(
            prep,
            &mut resp,
            &built.done_marker,
            &stream_ctx,
            thread_id,
            false,
            progress_tx,
          )
          .await
          {
            Ok(o) => o,
            Err(outcome) => return outcome,
          };
          state = next_state;
          last_response = serde_json::json!({
            "status": status_code,
            "finalUrl": final_url,
            "headers": headers_map,
            "text": out.accumulated,
            "thinking": out.thinking_buf,
            "threadId": out.out_thread_id,
            "mediaUrls": out.explicit_media_urls,
            "needsAuth": out.needs_auth,
            "retryAfterRefresh": out.needs_retry_refresh,
            "error": out.error,
            "isStream": true,
          });
        }
      }
      sandbox::CodecStepAction::Done { result, kv_set } => {
        if apply_sandbox_kv_updates(&mut prep.kv_map, &kv_set) {
          prep.kv_dirty = true;
        }
        if apply_sandbox_kv_updates(&mut prep.kv_map, &result.kv_set) {
          prep.kv_dirty = true;
        }
        if let Some(msg) = result.needs_auth {
          return ProtocolOutcome::NeedsAuth(msg);
        }
        if let Some(err_txt) = result.error {
          return ProtocolOutcome::FallbackWebView(err_txt);
        }
        let mut media_urls = Vec::new();
        if let Some(m_url) = result.media_url {
          media_urls.push(m_url);
        }
        media_urls.extend(result.media_urls);
        return finalize_protocol_reply(
          app_data_dir,
          prep,
          account_uuid,
          result.thinking.as_deref().unwrap_or(""),
          result.text.as_deref().unwrap_or(""),
          &media_urls,
          result.thread_id,
        );
      }
      sandbox::CodecStepAction::Error {
        code,
        message,
        needs_auth,
        ..
      } => {
        if needs_auth || code.eq_ignore_ascii_case("NEEDS_AUTH") {
          return ProtocolOutcome::NeedsAuth(message);
        }
        return ProtocolOutcome::FallbackWebView(message);
      }
    }
  }

  ProtocolOutcome::FallbackWebView(format!("插件协议步数超过上限 ({MAX_PROTOCOL_STEPS})"))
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
  let mut prep =
    match prepare_send_context(app_data_dir, provider_id, account_uuid, proxy_url, cookie_header) {
      Ok(p) => p,
      Err(outcome) => return outcome,
    };
  let thread_str = thread_id.unwrap_or("");
  let (uploaded_file_ids, uploaded_file_urls) =
    match upload_plugin_attachments(&prep, cookie_header, thread_str, attachments).await {
      Ok(pair) => pair,
      Err(outcome) => return outcome,
    };

  let attachments_summary = build_attachments_summary(attachments);
  let uses_attachments_placeholder = prep.send_req_opt.as_ref().is_some_and(|send_req| {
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

  if let Some(script) = prep.runtime.protocol_script.clone() {
    if sandbox::script_has_hook(&script, "sendMessage").unwrap_or(false) {
      return run_multistep_send_message(
        app_data_dir,
        account_uuid,
        cookie_header,
        &script,
        &mut prep,
        &effective_prompt,
        thread_id,
        &attachments_summary,
        &uploaded_file_ids,
        &uploaded_file_urls,
        &progress_tx,
      )
      .await;
    }
  }

  let mut auth_refreshed = false;

  'send_attempt: loop {
    let sandbox_ctx = build_sandbox_ctx_json(
      &prep.runtime.record.manifest,
      &effective_prompt,
      thread_str,
      &prep.model_name,
      &attachments_summary,
      &prep.api_key,
      &uploaded_file_ids,
      &uploaded_file_urls,
      &prep.granted_cookies,
      &prep.kv_map,
    );

    let script_plan: Option<CodecHttpRequestPlan> =
      if let Some(ref script) = prep.runtime.protocol_script {
        match sandbox::invoke_hook_json(
          script.clone(),
          "buildSendRequest",
          vec![sandbox_ctx.clone()],
        )
        .await
        {
          Ok(Some(val)) => match serde_json::from_value::<CodecHttpRequestPlan>(val) {
            Ok(plan) => {
              if apply_sandbox_kv_updates(&mut prep.kv_map, &plan.kv_set) {
                prep.kv_dirty = true;
              }
              if plan.refresh_auth {
                if auth_refreshed {
                  return ProtocolOutcome::NeedsAuth(format!(
                    "{} 会话令牌刷新后仍无效，请重新登录",
                    prep.runtime.record.manifest.short_name
                  ));
                }
                if prep.kv_dirty && !prep.kv_map.is_empty() {
                  let _ = save_kv_map(
                    app_data_dir,
                    &prep.runtime.record.id,
                    account_uuid,
                    &prep.kv_map,
                  );
                }
                auth_refreshed = true;
                match check_plugin_auth(
                  app_data_dir,
                  provider_id,
                  account_uuid,
                  proxy_url,
                  cookie_header,
                )
                .await
                {
                  ProtocolOutcome::Ok(_) => {
                    prep.kv_map =
                      load_kv_map(app_data_dir, &prep.runtime.record.id, account_uuid);
                    prep.kv_dirty = false;
                    continue 'send_attempt;
                  }
                  ProtocolOutcome::NeedsAuth(msg) => return ProtocolOutcome::NeedsAuth(msg),
                  ProtocolOutcome::FallbackWebView(err) => {
                    return ProtocolOutcome::FallbackWebView(err)
                  }
                  ProtocolOutcome::NeedsApproval { .. } => {
                    return ProtocolOutcome::FallbackWebView("插件登录刷新需要人工确认".to_string());
                  }
                }
              }
              Some(plan)
            }
            Err(e) => {
              return ProtocolOutcome::FallbackWebView(format!("buildSendRequest 返回格式无效: {e}"))
            }
          },
          Ok(None) => None,
          Err(err) => return ProtocolOutcome::FallbackWebView(err),
        }
      } else {
        None
      };

    let built = if let Some(plan) = script_plan {
      match resolve_script_request_plan(
        &prep.runtime.record.manifest,
        prep.is_local_bridge,
        plan,
        prep.send_req_opt.as_ref(),
      ) {
        Ok(b) => b,
        Err(err) => return ProtocolOutcome::FallbackWebView(err),
      }
    } else if let Some(ref send_req) = prep.send_req_opt {
      match build_declarative_request(
        &prep,
        send_req,
        &effective_prompt,
        thread_str,
        &attachments_summary,
        &uploaded_file_ids,
        &uploaded_file_urls,
      ) {
        Ok(b) => b,
        Err(err) => return ProtocolOutcome::FallbackWebView(err),
      }
    } else {
      return ProtocolOutcome::FallbackWebView(
        "插件未定义 sendMessage 或 buildSendRequest 协议接口".to_string(),
      );
    };

    let mut resp = match send_with_verified_redirects(
      &prep.client,
      &prep.runtime.record.manifest,
      built.method,
      built.target_url,
      &built.headers,
      built.body.as_ref(),
      cookie_header,
      prep.is_local_bridge,
    )
    .await
    {
      Ok(r) => r,
      Err(err) => return ProtocolOutcome::FallbackWebView(err),
    };

    let status_code = resp.status().as_u16();
    let is_auth_fail =
      status_code == 401 || status_code == 403 || built.auth_status_codes.contains(&status_code);
    if is_auth_fail {
      return ProtocolOutcome::NeedsAuth(format!(
        "{} 登录态失效 (HTTP {status_code})，请重新登录",
        prep.runtime.record.manifest.short_name
      ));
    }
    if status_code == 400 && prep.runtime.protocol_script.is_some() && !auth_refreshed {
      auth_refreshed = true;
      match check_plugin_auth(
        app_data_dir,
        provider_id,
        account_uuid,
        proxy_url,
        cookie_header,
      )
      .await
      {
        ProtocolOutcome::Ok(_) => {
          prep.kv_map = load_kv_map(app_data_dir, &prep.runtime.record.id, account_uuid);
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

    let output = if built.is_stream {
      match execute_stream_response(
        &mut prep,
        &mut resp,
        &built.done_marker,
        &sandbox_ctx,
        thread_id,
        auth_refreshed,
        &progress_tx,
      )
      .await
      {
        Ok(out) => out,
        Err(outcome) => return outcome,
      }
    } else {
      match execute_non_stream_response(
        &mut prep,
        resp,
        status_code,
        sandbox_ctx,
        thread_id,
        auth_refreshed,
      )
      .await
      {
        Ok(out) => out,
        Err(outcome) => return outcome,
      }
    };

    if let Some(msg) = output.needs_auth {
      return ProtocolOutcome::NeedsAuth(msg);
    }
    if let Some(err_txt) = output.error {
      return ProtocolOutcome::FallbackWebView(err_txt);
    }

    if output.needs_retry_refresh {
      auth_refreshed = true;
      match check_plugin_auth(
        app_data_dir,
        provider_id,
        account_uuid,
        proxy_url,
        cookie_header,
      )
      .await
      {
        ProtocolOutcome::Ok(_) => {
          prep.kv_map = load_kv_map(app_data_dir, &prep.runtime.record.id, account_uuid);
          continue 'send_attempt;
        }
        ProtocolOutcome::NeedsAuth(msg) => return ProtocolOutcome::NeedsAuth(msg),
        ProtocolOutcome::FallbackWebView(err) => return ProtocolOutcome::FallbackWebView(err),
        ProtocolOutcome::NeedsApproval { .. } => {
          return ProtocolOutcome::FallbackWebView("插件登录刷新需要人工确认".to_string());
        }
      }
    }

    return finalize_protocol_reply(
      app_data_dir,
      &prep,
      account_uuid,
      &output.thinking_buf,
      &output.accumulated,
      &output.explicit_media_urls,
      output.out_thread_id,
    );
  }
}
