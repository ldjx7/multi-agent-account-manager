use super::*;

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
