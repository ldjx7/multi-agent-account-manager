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
  assert!(crate::agent_backend::is_plugin_protocol_capable(
    &ProviderId::from_plugin_id("community.demo").unwrap()
  ));

  let sk = SigningKey::from_bytes(&[7u8; 32]);
  let pk_b64 = URL_SAFE_NO_PAD.encode(sk.verifying_key().to_bytes());
  let raw_payload = r#"{"plugins":[],"revokedIds":[{"id":"community.demo","versions":"*","reason":"恶意请求"}]}"#;
  let sig = sk.sign(format!("{PLUGIN_SIGN_PREFIX}.3.{raw_payload}").as_bytes());
  let sig_b64 = URL_SAFE_NO_PAD.encode(sig.to_bytes());

  let verified = verify_signed_registry_with_key(3, raw_payload, &sig_b64, &pk_b64).unwrap();
  let changed = apply_revocations_to_store(&dir, &verified.revoked_ids);
  assert_eq!(changed, 1);
  assert!(!crate::agent_backend::is_plugin_protocol_capable(
    &ProviderId::from_plugin_id("community.demo").unwrap()
  ));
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
  assert_eq!(extracted.manifest.schema, "dap/1.1");
  assert!(extracted.manifest.requirements.fingerprint_browser);
  assert!(extracted.manifest.auth.require_fingerprint_browser);
  assert!(!extracted
    .manifest
    .capabilities
    .iter()
    .any(|c| c == "fingerprint_browser"));
  assert!(extracted.manifest.capabilities.iter().any(|c| c == "chat"));

  let script = String::from_utf8(extracted.raw_files.get("protocol.js").unwrap().clone()).unwrap();
  let hooks = sandbox::validate_codec_script(&script).unwrap();
  assert!(hooks.send_message);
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
  assert!(crate::agent_backend::is_plugin_protocol_capable(
    &ProviderId::from_plugin_id("community.gemini").unwrap()
  ));
  let _ = fs::remove_dir_all(&tmp_dir);
}

#[test]
fn migrate_legacy_dap1_manifest_requirements_and_accept_dap11() {
  let mut legacy: AgentPluginManifest = serde_json::from_value(serde_json::json!({
    "schema": "dap/1",
    "id": "demo.legacy",
    "version": "1.0.0",
    "name": "Legacy",
    "mode": "protocol",
    "platforms": ["desktop"],
    "entryUrl": "https://example.com/",
    "capabilities": ["chat", "fingerprint_browser"],
    "auth": { "type": "webview_cookie" },
    "permissions": { "allowedHosts": ["example.com"] }
  }))
  .unwrap();
  validate_and_normalize_manifest(&mut legacy).unwrap();
  assert!(legacy.requirements.fingerprint_browser);
  assert!(legacy.auth.require_fingerprint_browser);
  assert_eq!(legacy.requirements.platforms, vec!["desktop".to_string()]);
  assert_eq!(legacy.capabilities, vec!["chat".to_string()]);

  let mut modern: AgentPluginManifest = serde_json::from_value(serde_json::json!({
    "schema": "dap/1.1",
    "id": "demo.modern",
    "version": "1.0.0",
    "name": "Modern",
    "mode": "protocol",
    "entryUrl": "https://example.com/",
    "capabilities": ["chat", "stream"],
    "requirements": {
      "fingerprintBrowser": true,
      "platforms": ["desktop", "android"]
    },
    "auth": { "type": "webview_cookie" },
    "permissions": { "allowedHosts": ["example.com"] }
  }))
  .unwrap();
  validate_and_normalize_manifest(&mut modern).unwrap();
  assert!(modern.requirements.fingerprint_browser);
  assert!(modern.auth.require_fingerprint_browser);
  assert_eq!(
    modern.platforms,
    vec!["desktop".to_string(), "android".to_string()]
  );
  assert_eq!(
    modern.requirements.platforms,
    vec!["desktop".to_string(), "android".to_string()]
  );
}

#[tokio::test]
async fn gemini_multistep_send_message_refreshes_and_retries() {
  let script_path =
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../plugins/community.gemini/protocol.js");
  let script = fs::read_to_string(script_path).unwrap();

  let ctx = serde_json::json!({
    "prompt": "hello gemini",
    "threadId": "",
    "model": "default",
    "settings": { "language": "zh-CN", "showThoughts": true },
    "kv": {}
  });

  let step1_val = sandbox::invoke_hook_json(
    script.clone(),
    "sendMessage",
    vec![serde_json::json!({ "ctx": ctx, "state": null, "response": null })],
  )
  .await
  .unwrap()
  .unwrap();
  let step1: sandbox::CodecStepAction = serde_json::from_value(step1_val).unwrap();
  let state1 = match step1 {
    sandbox::CodecStepAction::Request { request, state, .. } => {
      assert!(request.url.contains("gemini.google.com/app"));
      state
    }
    other => panic!("expected Request step, got {:?}", other),
  };

  let auth_html = r#"<html><script>window.WIZ_global_data = {"SNlM0e":"tok_abc","cfb2h":"bl_v1","FdrFJe":"fsid_99"};</script></html>"#;
  let step2_val = sandbox::invoke_hook_json(
    script.clone(),
    "sendMessage",
    vec![serde_json::json!({
      "ctx": ctx,
      "state": state1,
      "response": { "status": 200, "finalUrl": "https://gemini.google.com/app", "headers": {}, "text": auth_html }
    })],
  )
  .await
  .unwrap()
  .unwrap();
  let step2: sandbox::CodecStepAction = serde_json::from_value(step2_val).unwrap();
  let state2 = match step2 {
    sandbox::CodecStepAction::Stream {
      request,
      state,
      kv_set,
    } => {
      assert!(request.url.contains("StreamGenerate"));
      assert!(request.url.contains("bl=bl_v1"));
      assert_eq!(kv_set.get("snlm0e").map(String::as_str), Some("tok_abc"));
      state
    }
    other => panic!("expected Stream step, got {:?}", other),
  };

  let step3_retry_val = sandbox::invoke_hook_json(
    script.clone(),
    "sendMessage",
    vec![serde_json::json!({
      "ctx": ctx,
      "state": state2,
      "response": { "status": 400, "text": "bad token", "isStream": true }
    })],
  )
  .await
  .unwrap()
  .unwrap();
  let step3_retry: sandbox::CodecStepAction = serde_json::from_value(step3_retry_val).unwrap();
  let state3 = match step3_retry {
    sandbox::CodecStepAction::Request { state, .. } => {
      assert_eq!(state["retried"], serde_json::json!(true));
      state
    }
    other => panic!("expected retry Request step, got {:?}", other),
  };

  let step4_val = sandbox::invoke_hook_json(
    script.clone(),
    "sendMessage",
    vec![serde_json::json!({
      "ctx": ctx,
      "state": state3,
      "response": { "status": 200, "finalUrl": "https://gemini.google.com/app", "headers": {}, "text": auth_html }
    })],
  )
  .await
  .unwrap()
  .unwrap();
  let state4 = match serde_json::from_value::<sandbox::CodecStepAction>(step4_val).unwrap() {
    sandbox::CodecStepAction::Stream { state, .. } => state,
    other => panic!("expected retry Stream step, got {:?}", other),
  };

  let step5_val = sandbox::invoke_hook_json(
    script.clone(),
    "sendMessage",
    vec![serde_json::json!({
      "ctx": ctx,
      "state": state4,
      "response": {
        "status": 200,
        "text": "final answer",
        "thinking": "step thought",
        "threadId": "c_123456",
        "mediaUrls": ["https://lh3.googleusercontent.com/x.png"],
        "isStream": true
      }
    })],
  )
  .await
  .unwrap()
  .unwrap();
  match serde_json::from_value::<sandbox::CodecStepAction>(step5_val).unwrap() {
    sandbox::CodecStepAction::Done { result, .. } => {
      assert_eq!(result.text.as_deref(), Some("final answer"));
      assert_eq!(result.thinking.as_deref(), Some("step thought"));
      assert_eq!(result.thread_id.as_deref(), Some("c_123456"));
      assert_eq!(
        result.media_urls,
        vec!["https://lh3.googleusercontent.com/x.png".to_string()]
      );
    }
    other => panic!("expected Done step, got {:?}", other),
  }

  let step_fail_val = sandbox::invoke_hook_json(
    script,
    "sendMessage",
    vec![serde_json::json!({
      "ctx": ctx,
      "state": state4,
      "response": { "status": 400, "text": "still bad", "isStream": true }
    })],
  )
  .await
  .unwrap()
  .unwrap();
  match serde_json::from_value::<sandbox::CodecStepAction>(step_fail_val).unwrap() {
    sandbox::CodecStepAction::Error { code, .. } => assert_eq!(code, "HTTP_ERROR"),
    other => panic!("expected Error after exhausted retry, got {:?}", other),
  }
}
