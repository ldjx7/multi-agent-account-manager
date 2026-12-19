use super::*;
use crate::browser_bridge::generate_bridge_token;
use crate::storage::LocalGatewayPool;
use base64::Engine;
use reqwest::{Client, RequestBuilder};
use std::fs;
use std::io::Write;
use tempfile::TempDir;

struct Fixture {
  root: TempDir,
  media: Media,
  access: Access,
  base: String,
  token: String,
  gateway: String,
  client: Client,
}

fn prompt(model: &str, kind: &str) -> Value {
  json!({"model":model,"kind":kind,"prompt":"fixture-only prompt","idempotency_key":Uuid::new_v4().to_string()})
}

impl Fixture {
  async fn start() -> Self {
    let root = TempDir::new().unwrap();
    let media = Media { manager: Arc::new(SessionManager::new(root.path().into())), app: None };
    let token = media.manager.get_local_mcp_status().token;
    let gateway = generate_bridge_token();
    {
      let mut locked = media.manager.inner.lock().await;
      let store = &mut locked.store;
      store.settings.local_mcp.enabled = true;
      store.settings.computer_use.enabled = true;
      store.settings.local_gateway.api_key = gateway.clone();
      store.settings.local_mcp.token = token.clone();
      for (model, provider) in [("muse", "muse"), ("hark", "hark"), ("muse-alt", "muse")] {
        let uuid = Uuid::new_v4().to_string();
        let mut acc = super::super::tests::make_test_account(ProviderId::parse(provider).unwrap(), &uuid, model);
        acc.auth_state = AuthState::Authenticated;
        store.accounts.push(acc);
        store.settings.computer_use.local_brain_agent_keys.push(format!("{provider}:{uuid}"));
        store.settings.local_gateway.pools.push(LocalGatewayPool {
          id: model.into(),
          name: model.into(),
          model_alias: model.into(),
          enabled: true,
          strategy: Default::default(),
          account_keys: vec![format!("{provider}:{uuid}")],
        });
      }
    }
    let access = media.authorize(&token, &token).await.unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let context = media.clone();
    let expected = token.clone();
    tokio::spawn(async move {
      loop {
        let (socket, _) = listener.accept().await.unwrap();
        let ctx = context.clone();
        let key = expected.clone();
        tokio::spawn(async move {
          crate::mcp_bridge::handle_local_mcp_http(socket, ctx, &key).await.unwrap();
        });
      }
    });
    let client = crate::platform::new_reqwest_client_builder().no_proxy().build().unwrap();
    Self { root, media, access, base, token, gateway, client }
  }

  fn get(&self, path: &str) -> RequestBuilder {
    self.client.get(format!("{}{path}", self.base)).bearer_auth(&self.token)
  }

  async fn rpc(&self, method: &str, params: Value) -> Value {
    let req = json!({"jsonrpc":"2.0","id":1,"method":method,"params":params});
    self
      .client
      .post(format!("{}/mcp", self.base))
      .bearer_auth(&self.token)
      .json(&req)
      .send()
      .await
      .unwrap()
      .error_for_status()
      .unwrap()
      .json()
      .await
      .unwrap()
  }

  async fn complete(&self, input: &Value, originals: Vec<Vec<u8>>) -> Receipt {
    let request = serde_json::from_value(input.clone()).unwrap();
    let (mut job, fresh) = self.media.reserve(&self.access, &request).await.unwrap();
    assert!(fresh);
    job.update(&self.media.manager, "retrieving", None).await.unwrap();
    self.finish(job, request.kind, originals).await
  }

  async fn finish(&self, mut job: Receipt, kind: String, originals: Vec<Vec<u8>>) -> Receipt {
    self
      .media
      .cache_originals(&mut job, self.root.path().into(), kind, originals.into_iter().map(Ok).collect())
      .await
      .unwrap();
    job.update(&self.media.manager, "completed", None).await.unwrap();
    job
  }
}

#[tokio::test]
async fn stalled_blob_write_releases_permit_for_next_reader() {
  use tokio::io::{AsyncReadExt, AsyncWriteExt};
  use tokio::net::TcpSocket;
  use tokio::time::{advance, pause, resume, timeout, Duration};

  let f = Fixture::start().await;
  let mut bytes = b"\x89PNG\r\n\x1a\n".to_vec();
  bytes.resize(1024 * 1024, 42);
  let job = f.complete(&prompt("muse", "image"), vec![bytes]).await;
  let params = json!({"uri":format!("diehao://media/{}", job.files[0].id)});
  let body = json!({"jsonrpc":"2.0","id":1,"method":"resources/read","params":params}).to_string();
  let listener = TcpSocket::new_v4().unwrap();
  listener.set_send_buffer_size(4096).unwrap();
  listener.bind("127.0.0.1:0".parse().unwrap()).unwrap();
  let listener = listener.listen(1).unwrap();
  let client = TcpSocket::new_v4().unwrap();
  client.set_recv_buffer_size(4096).unwrap();
  let mut client = client.connect(listener.local_addr().unwrap()).await.unwrap();
  let (socket, _) = listener.accept().await.unwrap();
  let media = f.media.clone();
  let token = f.token.clone();
  let server = tokio::spawn(async move {
    crate::mcp_bridge::handle_local_mcp_http(socket, media, &token).await
  });
  let request = format!("POST /mcp HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer {}\r\nContent-Length: {}\r\n\r\n{body}", f.token, body.len());
  client.write_all(request.as_bytes()).await.unwrap();
  let mut header = [0; 12];
  timeout(Duration::from_secs(10), client.read_exact(&mut header)).await.unwrap().unwrap();
  assert_eq!(&header, b"HTTP/1.1 200");
  pause();
  advance(Duration::from_secs(61)).await;
  resume();
  let result = timeout(Duration::from_secs(3), server).await.unwrap().unwrap();
  assert!(result.unwrap_err().contains("timed out"));
  let reply = timeout(Duration::from_secs(5), f.rpc("resources/read", params)).await.unwrap();
  assert!(reply["result"]["contents"][0]["blob"].is_string());
}

#[tokio::test]
async fn supported_image_originals_keep_their_type_and_bytes() {
  let f = Fixture::start().await;
  let cases: &[(&str, &str, &[u8])] = &[
    ("svg", "image/svg+xml", br#"<?xml version="1.0"?>
      <!-- generated --><svg xmlns="http://www.w3.org/2000/svg"><circle r="4"/></svg>"#),
    ("bmp", "image/bmp", b"BM\x1e\0\0\0\0\0\0\0\x1a\0\0\0\x0c\0\0\0\x01\0\x01\0\x01\0\x18\0\0\0\xff\0"),
    ("avif", "image/avif", b"\0\0\0\x14ftypavif\0\0\0\0mif1"),
    ("avif", "image/avif", b"\0\0\0\x14ftypmif1\0\0\0\0avif"),
    ("heic", "image/heic", b"\0\0\0\x10ftypheic\0\0\0\0"),
    ("heif", "image/heif", b"\0\0\0\x10ftypmif1\0\0\0\0"),
    ("ico", "image/x-icon", b"\0\0\x01\0\x01\0"),
  ];
  for &(ext, mime, bytes) in cases {
    let job = f.complete(&prompt("muse", "image"), vec![bytes.to_vec()]).await;
    let file = &job.files[0];
    assert_eq!(file.mime, mime);
    assert!(file.filename().ends_with(&format!(".{ext}")));
    assert!(file.cache_name.ends_with(&format!(".{ext}")));
    let http = f.get(&format!("/v1/files/{}/content", file.id)).send().await.unwrap();
    assert_eq!(http.headers()["content-type"], mime);
    assert_eq!(http.bytes().await.unwrap().as_ref(), bytes);
    let reply = f.rpc("resources/read", json!({"uri":format!("diehao://media/{}", file.id)})).await;
    let resource = &reply["result"]["contents"][0];
    assert_eq!(resource["mimeType"], mime);
    assert_eq!(resource["blob"], base64::engine::general_purpose::STANDARD.encode(bytes));
  }
  assert_eq!(muse::detect_mime_from_magic(b"\0\0\0\x10ftypisom\0\0\0\0"), Some("video/mp4"));
  assert_eq!(muse::detect_mime_from_magic(b"<html><svg/></html>"), None);
  assert_eq!(muse::detect_mime_from_magic(b"<svgish/>"), None);
}

#[tokio::test]
async fn muse_timeout_keeps_the_first_download_available() {
  use tokio::io::{AsyncReadExt, AsyncWriteExt};
  let f = Fixture::start().await;
  let input = serde_json::from_value(prompt("muse", "video")).unwrap();
  let (mut job, _) = f.media.reserve(&f.access, &input).await.unwrap();
  job.update(&f.media.manager, "processing", None).await.unwrap();
  let mut poll = muse::MuseMediaPoll::default();
  let first = b"\0\0\0\x10ftypisom\0\0\0\0";
  let (mut writer, mut reader) = tokio::io::duplex(64);
  writer.write_all(first).await.unwrap();
  let outcome = tokio::time::timeout(std::time::Duration::from_millis(20), async {
    for _ in 0..2 {
      let mut bytes = vec![0; first.len()];
      reader.read_exact(&mut bytes).await.unwrap();
      poll.partial.push(muse::MuseStudioMediaItem {
        kind: "video".into(), bytes: Some(bytes), name: None, mime_type: None,
        remote_path: None, remote_url: None, download_error: None,
      });
    }
    unreachable!()
  }).await;
  let result = f.media.finish_muse_poll(&mut job, f.root.path(), "video", &mut poll, outcome).await;
  assert_eq!(result.unwrap_err(), "original_timeout");
  assert_eq!(job.status, "retrieving");
  assert!(poll.partial.is_empty());
  job.update(&f.media.manager, "completed", Some("original_timeout")).await.unwrap();
  let status = f.media.status(&f.access, &job.id).await.unwrap();
  assert_eq!(status["error"], "original_timeout");
  assert_eq!(status["files"].as_array().unwrap().len(), 1);
  let file = &job.files[0];
  assert_eq!(file.sha256, sha256_hex_bytes(first));
  let response = f.get(&format!("/v1/files/{}/content", file.id)).send().await.unwrap();
  assert_eq!(response.bytes().await.unwrap().as_ref(), first);
}

#[tokio::test]
async fn muse_partial_originals_survive_failed_polls_and_identical_later_outputs() {
  let f = Fixture::start().await;
  let first = b"\x89PNG\r\n\x1a\nfirst".to_vec();
  let second = b"\x89PNG\r\n\x1a\nsecond".to_vec();
  for failure in [Some("original_timeout"), Some("provider_auth_required"), None] {
    let input = serde_json::from_value(prompt("muse", "image")).unwrap();
    let (mut job, _) = f.media.reserve(&f.access, &input).await.unwrap();
    job.update(&f.media.manager, "retrieving", None).await.unwrap();
    let root = f.root.path();
    if failure.is_none() {
      let done = f.media.cache_muse_snapshot(&mut job, root, "image", vec![Ok(first.clone())], false).await.unwrap();
      assert!(!done);
      let stored = f.media.status(&f.access, &job.id).await.unwrap();
      assert_eq!(stored["status"], "retrieving");
      assert_eq!(stored["files"][0]["id"], job.files[0].id);
    }
    for _ in 0..2 {
      let mut partial = vec![Err("original_missing")];
      if job.files.is_empty() {
        partial.insert(0, Ok(first.clone()));
      }
      let result = f.media.cache_originals(&mut job, root.into(), "image".into(), partial).await;
      assert_eq!(result, Err("original_missing"));
      assert_eq!(job.files.len(), 1);
    }
    let id = job.files[0].id.clone();
    let pending = f.media.status(&f.access, &job.id).await.unwrap();
    assert_eq!(pending["status"], "retrieving");
    assert_eq!(pending["files"][0]["id"], id);
    assert_eq!(pending["files"][0]["status"], "available");
    if failure.is_none() {
      let later = vec![Ok(second.clone()), Ok(first.clone())];
      assert!(f.media.cache_muse_snapshot(&mut job, root, "image", later, true).await.unwrap());
      assert_eq!(job.files.len(), 3);
      assert_eq!(job.files[1].sha256, sha256_hex_bytes(&second));
      assert_eq!(job.files[2].sha256, job.files[0].sha256);
      assert_ne!(job.files[2].id, id);
    } else {
      let missing = vec![Err("original_missing")];
      let result = f.media.cache_originals(&mut job, root.into(), "image".into(), missing).await;
      assert_eq!(result, Err("original_missing"));
    }
    job.update(&f.media.manager, "completed", failure).await.unwrap();
    let status = f.media.status(&f.access, &job.id).await.unwrap();
    assert_eq!(status["error"].as_str(), failure);
    assert_eq!(status["files"].as_array().unwrap().len(), if failure.is_some() { 1 } else { 3 });
    assert_eq!(status["files"][0]["id"], id);
    if failure.is_none() {
      let copy = f.get(&format!("/v1/files/{}/content", job.files[2].id)).send().await.unwrap();
      assert_eq!(copy.bytes().await.unwrap().as_ref(), first);
    }
    let bytes = f.get(&format!("/v1/files/{id}/content")).send().await.unwrap().bytes().await.unwrap();
    assert_eq!(bytes.as_ref(), first);
  }
}

#[tokio::test]
async fn upstream_token_adds_media_to_desktop_tools_without_a_gateway() {
  let f = Fixture::start().await;
  let targets = {
    let mut locked = f.media.manager.inner.lock().await;
    locked.store.settings.local_gateway = Default::default();
    SessionManager::resolve_local_brain_targets(&locked.store)
  };
  let muse: Vec<_> = targets
    .into_iter()
    .filter_map(|target| match target {
      direct_chat::ResolvedBrainTarget::Protocol { account, .. } if account.provider_id.is_muse() => {
        Some(AccountKey { provider_id: account.provider_id, uuid: account.uuid })
      }
      _ => None,
    })
    .collect();
  assert_eq!(f.access.models["muse"], muse);
  let reply = f.rpc("tools/list", json!({})).await;
  let tools = reply["result"]["tools"].as_array().unwrap();
  let desktop = crate::mcp_bridge::desktop_tools_to_mcp_list();
  assert_eq!(tools.len(), desktop.len() + 4);
  assert_eq!(tools[..desktop.len()], desktop);
  let send = tools.iter().find(|t| t["name"] == "send_prompt").unwrap();
  assert_eq!(send["inputSchema"]["properties"]["model"]["enum"], json!(["hark", "muse"]));
  assert!(!reply.to_string().contains(&f.access.models["muse"][0].uuid));
  let input = prompt("muse", "image");
  let job = f.complete(&input, vec![b"\x89PNG\r\n\x1a\nbrain".to_vec()]).await;
  assert_eq!(job.account, f.access.models["muse"][0]);
  let path = format!("/v1/files/{}/content", job.files[0].id);
  let uri = format!("diehao://media/{}", job.files[0].id);
  {
    let mut locked = f.media.manager.inner.lock().await;
    locked.store.settings.computer_use.local_brain_agent_keys.reverse();
  }
  let retry = f.rpc("tools/call", json!({"name":"send_prompt","arguments":input})).await;
  assert_eq!(retry["result"]["structuredContent"]["request_id"], job.id);
  assert_eq!(f.get(&path).send().await.unwrap().status(), 200);
  let next = f.media.authorize(&f.token, &f.token).await.unwrap();
  let (next, _) = f.media.reserve(&next, &serde_json::from_value(prompt("muse", "image")).unwrap()).await.unwrap();
  assert_eq!(next.account, f.access.models["muse"][1]);
  {
    let mut locked = f.media.manager.inner.lock().await;
    locked.store.settings.computer_use.local_brain_agent_keys.pop();
    locked.store.accounts[1].auth_state = AuthState::LoggedOut;
  }
  let denied = f.rpc("resources/read", json!({"uri":uri})).await;
  assert_eq!(denied["error"]["message"], "not_found");
  assert_eq!(f.get(&path).header("Range", "bytes=0-1").send().await.unwrap().status(), 404);
  let access = f.media.authorize(&f.token, &f.token).await.unwrap();
  assert!(!access.models.contains_key("hark"));
  assert_eq!(access.models["muse"], vec![next.account]);
}

#[tokio::test]
#[cfg(not(has_local_extensions))]
async fn imported_gateway_cannot_grant_access_outside_the_visible_brain_selection() {
  let f = Fixture::start().await;
  let job = f.complete(&prompt("muse", "image"), vec![b"\x89PNG\r\n\x1a\nfixture".to_vec()]).await;
  {
    let mut locked = f.media.manager.inner.lock().await;
    let store = &mut locked.store;
    store.settings.local_gateway.enabled = true;
    store.settings.computer_use.local_brain_agent_keys = vec![format!("hark:{}", store.accounts[1].uuid)];
  }
  let list = f.rpc("tools/list", json!({})).await;
  let send = list["result"]["tools"].as_array().unwrap().iter().find(|tool| tool["name"] == "send_prompt").unwrap();
  assert_eq!(send["inputSchema"]["properties"]["model"]["enum"], json!(["hark"]));
  assert_eq!(f.get(&format!("/v1/requests/{}", job.id)).send().await.unwrap().status(), 404);
  let read = f.rpc("resources/read", json!({"uri":format!("diehao://media/{}", job.files[0].id)})).await;
  assert_eq!(read["error"]["message"], "not_found");
  f.media.manager.inner.lock().await.store.accounts[1].auth_state = AuthState::Unknown;
  let list = f.rpc("tools/list", json!({})).await;
  let tools = list["result"]["tools"].as_array().unwrap();
  assert_eq!(tools.len(), 14);
  assert!(tools[10]["inputSchema"]["properties"]["model"].get("enum").is_none());
  let send = f.rpc("tools/call", json!({"name":"send_prompt","arguments":prompt("muse","video")})).await;
  assert_eq!(send["result"]["content"][0]["text"], "account_unavailable");
}

#[tokio::test]
async fn saved_mcp_address_survives_restart_without_enabling_the_listener() {
  let root = TempDir::new().unwrap();
  {
    let manager = SessionManager::new(root.path().into());
    let mut locked = manager.inner.lock().await;
    locked.store.settings.local_mcp.bind_ip = "10.1.2.3".parse().unwrap();
    locked.persist_metadata().unwrap();
  }
  let reopened = SessionManager::new(root.path().into());
  let status = reopened.get_local_mcp_status();
  assert!(!status.enabled && !status.running);
  assert!(!status.token.is_empty());
  assert_eq!(status.endpoint, "http://10.1.2.3:19732/mcp");
}

#[cfg(any(target_os = "linux", windows))]
#[tokio::test]
async fn changing_mcp_address_preserves_tools_and_approval() {
  use crate::mcp_bridge::LocalMcpServerRuntime;
  use crate::storage::LocalMcpServerConfig;
  use tokio::net::{TcpListener, TcpStream};

  let f = Fixture::start().await;
  let busy = TcpListener::bind("127.0.0.1:0").await.unwrap();
  let port = busy.local_addr().unwrap().port();
  let mut cfg = LocalMcpServerConfig { enabled: true, port, token: f.token.clone(), ..Default::default() };
  let server = LocalMcpServerRuntime::new(cfg.clone());
  server.sync_listener(f.media.clone(), cfg.clone()).await;
  assert!(!server.status().running);
  assert!(server.status().last_error.is_some());
  drop(busy);
  server.sync_listener(f.media.clone(), cfg.clone()).await;
  let local = server.status();
  assert!(local.running);
  assert!(local.last_error.is_none());
  assert_eq!(local.endpoint, format!("http://127.0.0.1:{port}/mcp"));
  let list = json!({"jsonrpc":"2.0","id":1,"method":"tools/list"});
  let desktop = f.client.post(&local.endpoint).bearer_auth(&f.token).json(&list).send().await.unwrap();
  assert_eq!(desktop.status(), 200);

  // Exercise the non-default bind on a second loopback address without exposing the test service.
  cfg.bind_ip = "127.0.0.2".parse().unwrap();
  server.sync_listener(f.media.clone(), cfg.clone()).await;
  let moved = server.status();
  assert!(moved.running);
  assert!(moved.token == local.token);
  let base = format!("http://127.0.0.2:{port}");
  assert_eq!(moved.endpoint, format!("{base}/mcp"));
  assert!(TcpStream::connect((local.bind_ip, port)).await.is_err());
  f.media.manager.inner.lock().await.store.settings.computer_use.enabled = false;
  let attempted = f
    .client
    .post(&moved.endpoint)
    .bearer_auth(&f.token)
    .header("Host", "127.0.0.1")
    .header("X-Forwarded-For", "127.0.0.1")
    .json(&json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"desktop_screenshot","arguments":{}}}))
    .send()
    .await
    .unwrap()
    .json::<Value>()
    .await
    .unwrap();
  assert!(attempted["result"]["content"][0]["text"].as_str().unwrap().contains("尚未开启"));
  f.media.manager.inner.lock().await.store.settings.computer_use.enabled = true;
  let tools = || f.client.post(&moved.endpoint).json(&list);
  assert_eq!(tools().send().await.unwrap().status(), 401);
  assert_eq!(tools().bearer_auth(&f.gateway).send().await.unwrap().status(), 401);
  let reply: Value = tools().bearer_auth(&f.token).send().await.unwrap().json().await.unwrap();
  assert_eq!(reply, desktop.json::<Value>().await.unwrap());
  let job = f.complete(&prompt("muse", "image"), vec![b"\x89PNG\r\n\x1a\nexample".to_vec()]).await;
  let uri = format!("diehao://media/{}", job.files[0].id);
  let read: Value = f
    .client
    .post(&moved.endpoint)
    .bearer_auth(&f.token)
    .json(&json!({"jsonrpc":"2.0","id":2,"method":"resources/read","params":{"uri":uri}}))
    .send()
    .await
    .unwrap()
    .error_for_status()
    .unwrap()
    .json()
    .await
    .unwrap();
  let blob = read["result"]["contents"][0]["blob"].as_str().unwrap();
  assert_eq!(base64::engine::general_purpose::STANDARD.decode(blob).unwrap(), b"\x89PNG\r\n\x1a\nexample");
  let url = format!("{base}/v1/files/{}/content", job.files[0].id);
  let range = || f.client.get(&url).header("Range", "bytes=1-3");
  assert_eq!(range().bearer_auth(&f.gateway).send().await.unwrap().status(), 401);
  let original = range().bearer_auth(&f.token).send().await.unwrap();
  assert_eq!(original.status(), 206);
  assert_eq!(original.bytes().await.unwrap().as_ref(), b"PNG");

  cfg.token = generate_bridge_token();
  f.media.manager.inner.lock().await.store.settings.local_mcp.token = cfg.token.clone();
  assert_eq!(tools().bearer_auth(&f.token).send().await.unwrap().status(), 401);
  server.sync_listener(f.media.clone(), cfg.clone()).await;
  assert_eq!(range().bearer_auth(&f.token).send().await.unwrap().status(), 401);
  assert_eq!(tools().bearer_auth(&cfg.token).send().await.unwrap().status(), 200);
  assert_eq!(range().bearer_auth(&cfg.token).send().await.unwrap().status(), 206);

  cfg.enabled = false;
  server.sync_listener(f.media.clone(), cfg).await;
  assert!(!server.status().running);
  assert!(TcpStream::connect((moved.bind_ip, port)).await.is_err());
}

#[tokio::test]
async fn cached_reads_follow_the_original_request_while_both_muse_accounts_are_busy() {
  let f = Fixture::start().await;
  let png = |shade| {
    let mut bytes = std::io::Cursor::new(Vec::new());
    image::GrayImage::from_pixel(1, 1, image::Luma([shade])).write_to(&mut bytes, image::ImageFormat::Png).unwrap();
    bytes.into_inner()
  };
  let (black, white) = (png(0), png(255));
  let input: Prompt = serde_json::from_value(prompt("muse", "image")).unwrap();
  let (mut first, fresh) = f.media.reserve(&f.access, &input).await.unwrap();
  assert!(fresh);
  first.update(&f.media.manager, "retrieving", None).await.unwrap();
  f.media.manager.inner.lock().await.store.settings.computer_use.local_brain_agent_keys.reverse();
  let reordered = f.media.authorize(&f.token, &f.token).await.unwrap();
  let next = serde_json::from_value(prompt("muse", "image")).unwrap();
  let (second, fresh) = f.media.reserve(&reordered, &next).await.unwrap();
  assert!(fresh);
  let second = f.finish(second, next.kind, vec![white.clone()]).await;
  let pending = f.get(&format!("/v1/requests/{}", first.id)).send().await.unwrap().json::<Value>().await.unwrap();
  assert_eq!(pending["status"], "retrieving");
  assert_eq!(pending["files"], json!([]));
  let first = f.finish(first, input.kind, vec![black.clone()]).await;
  assert_eq!(first.account, f.access.models["muse"][0]);
  assert_eq!(second.account, f.access.models["muse"][1]);
  assert_ne!(first.account, second.account);

  let _first = f.media.manager.acquire_account_protocol_channel(&first.account).await.unwrap();
  let _second = f.media.manager.acquire_account_protocol_channel(&second.account).await.unwrap();
  tokio::time::timeout(std::time::Duration::from_secs(5), async {
    for (job, expected) in [(&first, &black), (&second, &white)] {
      let list = f.rpc("tools/call", json!({"name":"list_attachments","arguments":{"request_id":job.id}})).await;
      assert!(!list.to_string().contains(&job.account.uuid));
      let info = &list["result"]["structuredContent"]["files"][0];
      assert_eq!(info["id"], job.files[0].id);
      assert_eq!(info["sha256"], sha256_hex_bytes(expected));
      let uri = &info["resource_uri"];
      let reply = f.rpc("resources/read", json!({"uri":uri})).await;
      let blob = reply["result"]["contents"][0]["blob"].as_str().unwrap();
      assert_eq!(&base64::engine::general_purpose::STANDARD.decode(blob).unwrap(), expected);
      let http = f.get(info["download_path"].as_str().unwrap()).send().await.unwrap();
      assert_eq!(http.bytes().await.unwrap().as_ref(), expected.as_slice());
    }
  })
  .await
  .expect("cached reads must not wait on either provider channel");

  f.media.manager.inner.lock().await.store.settings.computer_use.local_brain_agent_keys.pop();
  let file = &first.files[0].id;
  let denied = f.rpc("resources/read", json!({"uri":format!("diehao://media/{file}")})).await;
  assert_eq!(denied["error"]["message"], "not_found");
  let range = f.get(&format!("/v1/files/{file}/content")).header("Range", "bytes=0-1").send().await.unwrap();
  assert_eq!(range.status(), 404);
  assert_eq!(f.get(&format!("/v1/files/{}/content", second.files[0].id)).send().await.unwrap().status(), 200);
}

#[tokio::test]
async fn multi_account_submissions_require_the_gateway_before_reserving_a_job() {
  use crate::storage::GatewayRoutingStrategy::{Failover, RoundRobin};

  let f = Fixture::start().await;
  {
    let mut locked = f.media.manager.inner.lock().await;
    locked.store.settings.local_gateway.enabled = true;
    let pools = &mut locked.store.settings.local_gateway.pools;
    pools[0].model_alias = "muse-pool".into();
    let second = pools[2].account_keys[0].clone();
    pools[0].account_keys.push(second);
  }
  for strategy in [RoundRobin, Failover] {
    let access = {
      let mut locked = f.media.manager.inner.lock().await;
      locked.store.settings.local_gateway.pools[0].strategy = strategy;
      Access::from_gateway(&locked.store)
    };
    assert_eq!(access.models["muse-alt"][0], f.access.models["muse"][1]);
    let input = prompt("muse-pool", "video");
    let request = serde_json::from_value(input.clone()).unwrap();
    assert_eq!(f.media.submit(&access, request).await.unwrap_err(), "gateway_routing_required");
    let expected = if cfg!(has_local_extensions) { "gateway_routing_required" } else { "not_found" };
    let mcp = f.rpc("tools/call", json!({"name":"send_prompt","arguments":input})).await;
    assert_eq!(mcp["result"]["isError"], true);
    assert_eq!(mcp["result"]["content"][0]["text"], expected);
    let http =
      f.client.post(format!("{}/v1/requests", f.base)).bearer_auth(&f.token).json(&input).send().await.unwrap();
    assert_eq!(http.status(), if cfg!(has_local_extensions) { 400 } else { 404 });
    assert_eq!(http.json::<Value>().await.unwrap()["error"], expected);
  }
  let locked = f.media.manager.inner.lock().await;
  let count: i64 = locked
    .storage
    .media_receipts(|db| db.query_row("SELECT count(*) FROM media_requests", [], |row| row.get(0)))
    .unwrap();
  assert_eq!(count, 0);
}

#[tokio::test]
async fn modern_discovery_and_reads_require_matching_headers() {
  let f = Fixture::start().await;
  let job = f.complete(&prompt("muse", "image"), vec![b"\x89PNG\r\n\x1a\nfixture".to_vec()]).await;
  let uri = format!("diehao://media/{}", job.files[0].id);
  let rpc = |method: &str, mut params: Value| {
    params["_meta"] = json!({
      "io.modelcontextprotocol/protocolVersion":"2026-07-28",
      "io.modelcontextprotocol/clientCapabilities":{}
    });
    f.client
      .post(format!("{}/mcp", f.base))
      .bearer_auth(&f.token)
      .header("MCP-Protocol-Version", "2026-07-28")
      .header("Mcp-Method", method)
      .json(&json!({"jsonrpc":"2.0","id":1,"method":method,"params":params}))
  };
  for method in ["server/discover", "tools/list", "resources/list", "resources/templates/list", "resources/read"] {
    let req = if method == "resources/read" {
      rpc(method, json!({"uri":uri})).header("Mcp-Name", &uri)
    } else {
      rpc(method, json!({}))
    };
    let reply: Value = req.send().await.unwrap().error_for_status().unwrap().json().await.unwrap();
    let result = &reply["result"];
    assert_eq!(result["resultType"], "complete");
    assert_eq!(result["ttlMs"], 0);
    assert_eq!(result["cacheScope"], "private");
    if method == "resources/read" {
      assert_eq!(result["contents"][0]["uri"], uri);
    }
  }
  let mismatch = rpc("resources/read", json!({"uri":uri})).header("Mcp-Name", "different").send().await.unwrap();
  assert_eq!(mismatch.status(), 400);
  let legacy = f.rpc("tools/list", json!({})).await;
  assert!(legacy["result"].get("resultType").is_none());
}

#[tokio::test]
async fn one_mcp_token_preserves_desktop_approval_and_rejects_gateway_credentials() {
  let f = Fixture::start().await;
  let url = format!("{}/mcp", f.base);
  let post = |method: &str| f.client.post(&url).json(&json!({"jsonrpc":"2.0","id":1,"method":method}));
  let list = || post("tools/list");
  assert_eq!(list().send().await.unwrap().status(), 401);
  assert_eq!(list().bearer_auth(&f.token).header("X-API-Key", &f.token).send().await.unwrap().status(), 401);
  assert_eq!(list().header("X-API-Key", &f.token).send().await.unwrap().status(), 401);
  assert_eq!(list().bearer_auth(&f.token).header("Origin", "https://example.org").send().await.unwrap().status(), 401);
  assert_eq!(list().bearer_auth(&f.gateway).send().await.unwrap().status(), 401);
  let legacy: Value = post("initialize").bearer_auth(&f.token).send().await.unwrap().json().await.unwrap();
  assert_eq!(legacy["result"]["protocolVersion"], "2024-11-05");
  let init = f.rpc("initialize", json!({"protocolVersion":"2024-11-05"})).await;
  assert_eq!(init["result"]["serverInfo"]["name"], "diehao-desktop");
  assert_eq!(init["result"]["protocolVersion"], "2024-11-05");
  assert_eq!(init["result"]["capabilities"], json!({"tools":{},"resources":{}}));
  let old = f.client.post(format!("{}/media/mcp", f.base)).bearer_auth(&f.token).send().await.unwrap();
  assert_eq!(old.status(), 404);
  f.media.manager.inner.lock().await.store.settings.computer_use.enabled = false;
  let denied = f.rpc("tools/call", json!({"name":"desktop_screenshot","arguments":{}})).await;
  assert_eq!(denied["result"]["isError"], true);
  assert!(denied["result"]["content"][0]["text"].as_str().unwrap().contains("尚未开启"));
  {
    let mut locked = f.media.manager.inner.lock().await;
    locked.store.settings.computer_use.local_brain_agent_keys.clear();
    locked.store.settings.computer_use.enabled = true;
    locked.store.settings.computer_use.approval_mode = crate::storage::ComputerUseApprovalMode::AlwaysAsk;
  }
  let control = f.rpc("tools/list", json!({})).await;
  assert_eq!(control["result"]["tools"].as_array().unwrap().len(), 14);
  assert_eq!(f.client.get(&url).bearer_auth(&f.token).send().await.unwrap().status(), 200);
  let denied = f.rpc("tools/call", json!({"name":"desktop_mouse","arguments":{"action":"click"}})).await;
  assert_eq!(denied["result"]["isError"], true);
  assert!(denied["result"]["content"][0]["text"].as_str().unwrap().contains("每次询问"));
  f.media.manager.inner.lock().await.store.settings.computer_use.approval_mode =
    crate::storage::ComputerUseApprovalMode::AutoGuiAskShell;
  let denied = f.rpc("tools/call", json!({"name":"desktop_shell","arguments":{}})).await;
  assert_eq!(denied["result"]["isError"], true);
  assert!(denied["result"]["content"][0]["text"].as_str().unwrap().contains("完全自动"));
  f.media.manager.inner.lock().await.store.settings.local_mcp.enabled = false;
  assert_eq!(list().bearer_auth(&f.token).send().await.unwrap().status(), 401);
}

#[tokio::test]
async fn media_permissions_cover_mcp_http_and_ranges() {
  use crate::storage::ComputerUseApprovalMode;

  let f = Fixture::start().await;
  let input = prompt("muse", "image");
  let job = f.complete(&input, vec![b"\x89PNG\r\n\x1a\nfixture".to_vec()]).await;
  let id = &job.files[0].id;
  let uri = format!("diehao://media/{id}");
  let path = format!("/v1/files/{id}/content");
  let url = format!("{}{path}", f.base);
  let api_key = || f.client.get(&url).header("X-API-Key", &f.token);
  assert_eq!(api_key().send().await.unwrap().status(), 401);
  assert_eq!(api_key().bearer_auth(&f.token).send().await.unwrap().status(), 401);

  f.media.manager.inner.lock().await.store.settings.computer_use.approval_mode = ComputerUseApprovalMode::AlwaysAsk;
  let send = f.rpc("tools/call", json!({"name":"send_prompt","arguments":input})).await;
  assert_eq!(send["result"]["content"][0]["text"], "permission_denied");
  let post = f.client.post(format!("{}/v1/requests", f.base)).bearer_auth(&f.token).json(&input);
  assert_eq!(post.send().await.unwrap().status(), 403);
  assert_eq!(f.get(&path).header("Range", "bytes=0-1").send().await.unwrap().status(), 206);
  assert!(f.rpc("resources/read", json!({"uri":uri})).await["result"]["contents"][0]["blob"].is_string());
  for (name, args) in [
    ("get_request_status", json!({"request_id":job.id})),
    ("list_attachments", json!({"request_id":job.id})),
    ("get_attachment", json!({"file_id":id})),
  ] {
    let read = f.rpc("tools/call", json!({"name":name,"arguments":args})).await;
    assert_eq!(read["result"]["isError"], false);
  }

  f.media.manager.inner.lock().await.store.settings.computer_use.enabled = false;
  assert_eq!(f.get(&path).header("Range", "bytes=0-1").send().await.unwrap().status(), 403);
  assert_eq!(f.get(&format!("/v1/files/{id}")).send().await.unwrap().status(), 403);
  assert_eq!(f.get(&format!("/v1/requests/{}/files", job.id)).send().await.unwrap().status(), 403);
  assert_eq!(f.rpc("resources/read", json!({"uri":uri})).await["error"]["message"], "permission_denied");
}

#[tokio::test]
async fn queued_generation_rechecks_permissions_and_records_the_next_eligible_account() {
  let f = Fixture::start().await;
  let candidates = &f.access.models["muse"];
  for disable in [true, false] {
    let input = serde_json::from_value(prompt("muse", "video")).unwrap();
    let (mut job, _) = f.media.reserve(&f.access, &input).await.unwrap();
    let first = f.media.manager.acquire_account_protocol_channel(&candidates[0]).await;
    let second = f.media.manager.acquire_account_protocol_channel(&candidates[1]).await;
    let mut queued = Box::pin(f.media.generate(&mut job, &input, candidates));
    assert!(futures_util::poll!(&mut queued).is_pending());
    if disable {
      f.media.manager.inner.lock().await.store.settings.computer_use.enabled = false;
      drop(first);
      assert_eq!(queued.await, Err("permission_denied"));
      f.media.manager.inner.lock().await.store.settings.computer_use.enabled = true;
      continue;
    }
    f.media.manager.inner.lock().await.store.accounts[0].auth_state = AuthState::LoggedOut;
    drop(first);
    assert!(futures_util::poll!(&mut queued).is_pending());
    drop(second);
    // No application handle is supplied, so the attempt stops before reading provider credentials.
    assert_eq!(queued.await, Err("account_unavailable"));
    let current = f.media.authorize(&f.token, &f.token).await.unwrap();
    let (replay, fresh) = f.media.reserve(&current, &input).await.unwrap();
    assert!(!fresh);
    assert_eq!(replay.id, job.id);
    assert_eq!(replay.account, candidates[1]);
  }
}

#[tokio::test]
async fn shared_authority_and_idempotent_submission() {
  let f = Fixture::start().await;
  let list = f.rpc("tools/list", json!({})).await;
  let tools = list["result"]["tools"].as_array().unwrap();
  assert_eq!(tools.len(), 14);
  assert!(tools.iter().any(|t| t["name"] == "send_prompt"));
  let init = f.rpc("initialize", json!({"protocolVersion":"2025-06-18"})).await;
  assert_eq!(init["result"]["protocolVersion"], "2025-06-18");
  assert!(init["result"]["capabilities"]["resources"].is_object());
  let template = f.rpc("resources/templates/list", json!({})).await;
  assert_eq!(template["result"]["resourceTemplates"][0]["uriTemplate"], "diehao://media/{file_id}");
  let mut input = prompt("muse", "video");
  let guard = f.media.manager.acquire_account_protocol_channel(&f.access.models["muse"][0]).await;
  let rpc = f.rpc("tools/call", json!({"name":"send_prompt","arguments":input}));
  let post = f.client.post(format!("{}/v1/requests", f.base)).bearer_auth(&f.token).json(&input);
  let (mcp, http) = tokio::join!(rpc, post.send());
  let first: Value = http.unwrap().json().await.unwrap();
  let request_id = first["request_id"].as_str().unwrap();
  assert_eq!(mcp["result"]["structuredContent"]["request_id"], request_id);
  assert_eq!(first["status"], "pending");
  let pending = f.rpc("tools/call", json!({"name":"get_request_status","arguments":{"request_id":request_id}})).await;
  assert_eq!(pending["result"]["structuredContent"], first);
  let mut invalid = input.clone();
  invalid["url"] = json!("https://example.org/untrusted");
  let bad = f.rpc("tools/call", json!({"name":"send_prompt","arguments":invalid})).await;
  assert_eq!(bad["result"]["content"][0]["text"], "invalid_request");
  drop(guard);
  let _settled = f.media.manager.acquire_account_protocol_channel(&f.access.models["muse"][0]).await;
  input["prompt"] = json!("different");
  let conflict =
    f.client.post(format!("{}/v1/requests", f.base)).bearer_auth(&f.token).json(&input).send().await.unwrap();
  assert_eq!(conflict.status(), 409);
  let status = f.get(&format!("/v1/requests/{request_id}")).send().await.unwrap().json::<Value>().await.unwrap();
  assert_eq!(status["error"], "account_unavailable");
  let (logs, _) = crate::observability::read_sanitized_logs(256 * 1024);
  let events: Vec<_> = logs.lines().filter(|l| l.contains(request_id)).collect();
  assert_eq!(events.iter().filter(|e| e.contains("event=accepted")).count(), 1);
  assert!(events.iter().any(|e| e.contains("[ERROR]") && e.contains("event=account_unavailable")));
  assert!(events.iter().any(|e| e.contains("event=replay")));
  assert!(!logs.contains(&f.token) && !logs.contains("fixture-only prompt"));
  for line in events {
    println!("{line}");
  }
  f.media.manager.inner.lock().await.store.settings.computer_use.local_brain_agent_keys.remove(0);
  let denied = f.rpc("tools/call", json!({"name":"send_prompt","arguments":input})).await;
  assert_eq!(denied["result"]["content"][0]["text"], "not_found");
}

#[tokio::test]
async fn reopened_receipts_never_resubmit_or_reassign_outputs() {
  let f = Fixture::start().await;
  f.media.manager.inner.lock().await.persist().unwrap();
  let done = prompt("muse", "image");
  let saved = f.complete(&done, vec![b"\x89PNG\r\n\x1a\nfixture".to_vec()]).await;
  let pending: Prompt = serde_json::from_value(prompt("hark", "video")).unwrap();
  let (mut job, fresh) = f.media.reserve(&f.access, &pending).await.unwrap();
  assert!(fresh);
  job.process = Uuid::new_v4().to_string();
  job.update(&f.media.manager, "processing", None).await.unwrap();

  let reopened = Media { manager: Arc::new(SessionManager::new(f.root.path().into())), app: None };
  let access = reopened.authorize(&f.token, &f.token).await.unwrap();
  let reply = reopened.submit(&access, pending).await.unwrap();
  assert_eq!(reply["request_id"], job.id);
  assert_eq!(reply["status"], "failed");
  assert_eq!(reply["error"], "interrupted");
  let replay = reopened.submit(&access, serde_json::from_value(done.clone()).unwrap()).await.unwrap();
  assert_eq!(replay["request_id"], saved.id);
  assert_eq!(replay["files"][0]["id"], saved.files[0].id);
  assert_eq!(replay["files"][0]["status"], "available");
  reopened.manager.inner.lock().await.store.settings.computer_use.local_brain_agent_keys.remove(0);
  let changed = reopened.authorize(&f.token, &f.token).await.unwrap();
  assert_eq!(reopened.metadata(&changed, &saved.files[0].id).await.unwrap_err(), "not_found");
  assert_eq!(reopened.submit(&changed, serde_json::from_value(done).unwrap()).await.unwrap_err(), "not_found");
}

#[tokio::test]
async fn registration_permissions_ranges_corruption_and_pruning() {
  let f = Fixture::start().await;
  let png = b"\x89PNG\r\n\x1a\nfixture".to_vec();
  let a = prompt("muse", "image");
  let b = prompt("hark", "image");
  let (a, b) = tokio::join!(f.complete(&a, vec![png.clone(), png.clone()]), f.complete(&b, vec![png.clone()]));
  assert_ne!(a.account, b.account);
  assert_ne!(a.files[0].id, b.files[0].id);
  let file = &a.files[0];
  let path = format!("/v1/files/{}/content", file.id);
  let uri = format!("diehao://media/{}", file.id);
  let params = json!({"name":"list_attachments","arguments":{"request_id":a.id}});
  let legacy = f.rpc("tools/call", params.clone()).await;
  assert_eq!(legacy["result"]["content"].as_array().unwrap().len(), 1);
  assert_eq!(legacy["result"]["content"][0]["type"], "text");
  let listing: Value = f.client.post(format!("{}/mcp", f.base))
    .bearer_auth(&f.token)
    .header("MCP-Protocol-Version", "2025-06-18")
    .json(&json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":params}))
    .send().await.unwrap().error_for_status().unwrap().json().await.unwrap();
  assert_eq!(legacy["result"]["structuredContent"], listing["result"]["structuredContent"]);
  assert_eq!(listing["result"]["structuredContent"]["files"].as_array().unwrap().len(), 2);
  assert_eq!(listing["result"]["content"][1]["type"], "resource_link");
  assert_eq!(listing["result"]["content"][1]["uri"], uri);
  assert!(!listing.to_string().contains(&file.cache_name));
  let http = f.get(&format!("/v1/requests/{}/files", a.id)).send().await.unwrap().json::<Value>().await.unwrap();
  assert_eq!(listing["result"]["structuredContent"], http);
  let denied_rpc = f
    .client
    .post(format!("{}/mcp", f.base))
    .bearer_auth(&f.gateway)
    .json(&json!({"jsonrpc":"2.0","id":1,"method":"resources/read","params":{"uri":uri}}))
    .send()
    .await
    .unwrap();
  assert_eq!(denied_rpc.status(), 401);
  assert_eq!(f.get(&path).header("Origin", "https://example.org").send().await.unwrap().status(), 401);
  let denied = f
    .client
    .get(format!("{}{path}", f.base))
    .bearer_auth(&f.gateway)
    .header("Range", "bytes=0-1")
    .send()
    .await
    .unwrap();
  assert_eq!(denied.status(), 401);
  assert_eq!(f.client.get(format!("{}{path}", f.base)).send().await.unwrap().status(), 401);
  for range in ["bytes=99-", "bytes=8-3", "bytes=-0", "bytes=invalid"] {
    let response = f.get(&path).header("Range", range).send().await.unwrap();
    assert_eq!(response.status(), 416);
    assert_eq!(response.headers()["content-range"], format!("bytes */{}", png.len()));
  }
  for (range, bytes) in [
    ("bytes=0-2", &png[..3]),
    ("bytes=-2", &png[png.len() - 2..]),
    ("bytes=3-999", &png[3..]),
    ("bytes=-999", &png[..]),
  ] {
    let response = f.get(&path).header("Range", range).send().await.unwrap();
    assert_eq!(response.status(), 206);
    assert_eq!(response.bytes().await.unwrap().as_ref(), bytes);
  }
  let response = f.get(&path).header("If-Range", "\"wrong\"").header("Range", "bytes=2-").send().await.unwrap();
  assert_eq!(response.status(), 200);
  assert_eq!(response.bytes().await.unwrap().as_ref(), png.as_slice());
  let multi = f.get(&path).header("Range", "bytes=0-1,4-5").send().await.unwrap();
  assert_eq!(multi.status(), 200);
  assert_eq!(multi.bytes().await.unwrap().as_ref(), png.as_slice());
  let mut partial = f.get(&path).header("Range", "bytes=0-7").send().await.unwrap();
  assert_eq!(read_provider_response(&mut partial, "image").await, Err("original_missing"));
  let bad = f.rpc("resources/read", json!({"uri":"diehao://media/../../accounts.db"})).await;
  assert_eq!(bad["error"]["message"], "not_found");

  let dir = f.root.path().join("media_cache");
  let cached = dir.join(&file.cache_name);
  fs::write(&cached, vec![0; png.len()]).unwrap();
  assert_eq!(f.get(&path).send().await.unwrap().status(), 503);
  fs::File::open(&cached).unwrap().set_modified(std::time::SystemTime::UNIX_EPOCH).unwrap();
  for n in 0..401 {
    fs::write(dir.join(n.to_string()), b"test").unwrap();
  }
  SessionManager::prune_media_cache_dir(&dir);
  assert!(!cached.exists());
  assert_eq!(f.get(&path).send().await.unwrap().status(), 410);
  assert_eq!(f.rpc("resources/read", json!({"uri":uri})).await["error"]["message"], "evicted");
  f.media.manager.inner.lock().await.store.settings.computer_use.local_brain_agent_keys.remove(0);
  assert_eq!(f.get(&path).send().await.unwrap().status(), 404);
  assert_eq!(f.rpc("resources/read", json!({"uri":uri})).await["error"]["message"], "not_found");
  assert_eq!(f.get(&format!("/v1/requests/{}/files", a.id)).send().await.unwrap().status(), 404);
  assert_eq!(f.get(&format!("/v1/files/{}", b.files[0].id)).send().await.unwrap().status(), 200);
  f.media.manager.inner.lock().await.store.settings.local_mcp.enabled = false;
  assert_eq!(f.get(&path).send().await.unwrap().status(), 401);
}

#[tokio::test]
async fn ingestion_limits_are_independent_of_transport() {
  for size in [15 * 1024 * 1024 - 1, 15 * 1024 * 1024, 15 * 1024 * 1024 + 1] {
    let data = base64::engine::general_purpose::STANDARD.encode(vec![1; size]);
    let item: GroupMediaAttachment = serde_json::from_value(json!({
      "kind":"video", "url":format!("data:video/mp4;base64,{data}")
    }))
    .unwrap();
    let result = provider_original(&item, &ProviderId::hark(), None, "").await;
    if size <= 15 * 1024 * 1024 {
      assert_eq!(result.unwrap().len(), size);
    } else {
      assert_eq!(result.unwrap_err(), "too_large");
    }
  }
  for size in [25 * 1024 * 1024 - 1, 25 * 1024 * 1024, 25 * 1024 * 1024 + 1] {
    let mut response = reqwest::Response::from(tauri::http::Response::new(vec![1u8; size]));
    let result = read_provider_response(&mut response, "video").await;
    if size <= 25 * 1024 * 1024 {
      assert_eq!(result.unwrap().len(), size);
    } else {
      assert_eq!(result.unwrap_err(), "too_large");
    }
  }
}

fn verify(path: &Path, file: &Output, transport: &str) {
  assert_eq!(fs::metadata(path).unwrap().len(), file.size);
  let hash = sha256_hex_bytes(&fs::read(path).unwrap());
  assert_eq!(hash, file.sha256);
  println!("{transport} bytes={} sha256={hash}", file.size);
}

#[tokio::test]
#[ignore = "set DIEHAO_MEDIA_FIXTURES to a directory with image.png and 8, 15, 25, 50 and 100 MiB MP4s"]
async fn provider_originals() {
  let f = Fixture::start().await;
  let inputs = PathBuf::from(std::env::var_os("DIEHAO_MEDIA_FIXTURES").unwrap());
  for name in ["image.png", "8.mp4", "15.mp4", "25.mp4", "50.mp4", "100.mp4"] {
    let kind = if name == "image.png" { "image" } else { "video" };
    let original = fs::read(inputs.join(name)).unwrap();
    let sha = sha256_hex_bytes(&original);
    let encoded = base64::engine::general_purpose::STANDARD.encode(&original);
    let decoded = muse::decode_studio_inline(&encoded, muse::MUSE_MAX_LOCAL_STREAM_BYTES as usize).unwrap();
    drop(encoded);
    let job = f.complete(&prompt("muse", kind), vec![decoded]).await;
    let file = &job.files[0];
    assert_eq!(file.sha256, sha);
    let mut response = f.get(&format!("/v1/files/{}/content", file.id)).send().await.unwrap();
    let checked = read_provider_response(&mut response, kind).await;
    if original.len() <= media_cache::http_media_limit(kind) {
      let saved = f.complete(&prompt("hark", kind), vec![checked.unwrap()]).await;
      assert_eq!(saved.files[0].sha256, sha);
    } else {
      assert_eq!(checked.unwrap_err(), "too_large");
      // A known oversized response must be rejected from its headers, before reading any bytes.
      assert_eq!(response.bytes().await.unwrap().len(), original.len());
    }
    println!("provider {name} bytes={} sha256={sha}", original.len());
  }
}

#[tokio::test]
#[ignore = "set DIEHAO_MEDIA_FIXTURES as for provider_originals, plus 11.mp4 and 11-plus-one.mp4"]
async fn saved_originals() {
  let f = Fixture::start().await;
  let inputs = PathBuf::from(std::env::var_os("DIEHAO_MEDIA_FIXTURES").unwrap());
  let workspace = TempDir::new().unwrap();
  let mut manifest = Vec::new();
  for name in ["image.png", "8.mp4", "11.mp4", "11-plus-one.mp4", "15.mp4", "25.mp4", "50.mp4", "100.mp4"] {
    let kind = if name == "image.png" { "image" } else { "video" };
    let bytes = fs::read(inputs.join(name)).unwrap();
    let expected = sha256_hex_bytes(&bytes);
    let size = bytes.len() as u64;
    if kind == "video" {
      let target = if name == "11-plus-one.mp4" {
        MCP_MAX_BYTES + 1
      } else {
        name.trim_end_matches(".mp4").parse::<u64>().unwrap() * 1024 * 1024
      };
      assert_eq!(size, target);
    }
    let job = f.complete(&prompt("muse", kind), vec![bytes]).await;
    let file = &job.files[0];
    assert_eq!(file.size, size);
    assert_eq!(file.sha256, expected);
    let path = format!("/v1/files/{}", file.id);
    let info: Value = f.get(&path).send().await.unwrap().json().await.unwrap();
    let tool = f.rpc("tools/call", json!({"name":"get_attachment","arguments":{"file_id":file.id}})).await;
    assert_eq!(tool["result"]["structuredContent"], info);
    assert_eq!(info["sha256"], expected);
    let download = info["download_path"].as_str().unwrap();
    let full = f.get(download).send().await.unwrap();
    assert_eq!(full.status(), 200);
    assert_eq!(full.headers()["content-type"], file.mime);
    assert_eq!(full.content_length(), Some(size));
    assert_eq!(full.headers()["accept-ranges"], "bytes");
    assert_eq!(full.headers()["content-disposition"], format!("attachment; filename=\"{}\"", file.filename()));
    let dest = workspace.path().join(name);
    fs::write(&dest, full.bytes().await.unwrap()).unwrap();
    verify(&dest, file, "http");
    let split = size / 3;
    let mut saved = fs::File::create(&dest).unwrap();
    for (start, end) in [(0, split - 1), (split, size - 1)] {
      let range = if start == 0 { format!("bytes=0-{end}") } else { format!("bytes={start}-") };
      let partial =
        f.get(download).header("Range", range).header("If-Range", format!("\"{expected}\"")).send().await.unwrap();
      assert_eq!(partial.status(), 206);
      assert_eq!(partial.headers()["content-range"], format!("bytes {start}-{end}/{size}"));
      assert_eq!(partial.content_length(), Some(end - start + 1));
      saved.write_all(&partial.bytes().await.unwrap()).unwrap();
    }
    drop(saved);
    verify(&dest, file, "resumed");
    let uri = format!("diehao://media/{}", file.id);
    let rpc = f.rpc("resources/read", json!({"uri":uri})).await;
    if size <= MCP_MAX_BYTES {
      assert_eq!(info["resource_uri"], uri);
      let contents = rpc["result"]["contents"].as_array().unwrap();
      assert_eq!(contents.len(), 1);
      assert_eq!(contents[0]["uri"], uri);
      assert_eq!(contents[0]["mimeType"], file.mime);
      let raw = base64::engine::general_purpose::STANDARD.decode(contents[0]["blob"].as_str().unwrap()).unwrap();
      fs::write(&dest, raw).unwrap();
      verify(&dest, file, "mcp");
    } else {
      assert!(info.get("resource_uri").is_none());
      assert_eq!(info["mcp_error"], "too_large");
      assert_eq!(info["mcp_max_bytes"], MCP_MAX_BYTES);
      assert_eq!(tool["result"]["content"].as_array().unwrap().len(), 1);
      assert_eq!(rpc["error"]["message"], "too_large");
      assert_eq!(rpc["error"]["data"]["download_path"], download);
      println!("mcp too_large bytes={size} http=true");
    }
    manifest.push(json!({"name":name,"uri":uri,"sha256":expected,"size":size,"id":file.id}));
  }
  if let Some(client) = std::env::var_os("DIEHAO_MEDIA_TEST_CLIENT") {
    let status = tokio::task::spawn_blocking(move || {
      std::process::Command::new(client)
        .current_dir(workspace.path())
        .env("TEST_MEDIA_URL", format!("{}/mcp", f.base))
        .env("TEST_MEDIA_BEARER", f.token)
        .env("TEST_MEDIA_FILES", json!(manifest).to_string())
        .status()
    })
    .await
    .unwrap()
    .unwrap();
    assert!(status.success());
  }
}

fn muse_approval() -> DirectApprovalRequest {
  serde_json::from_value(json!({
    "provider":"muse", "approvalId":"approve-1", "conversationId":"session-1",
    "summary":"Allow Muse to share information with upload.gofile.io?",
    "displayHint":"tool_consent | upload_file",
    "options":[{"label":"Allow", "decision":"allow_once", "destructive":false}]
  })).unwrap()
}

#[tokio::test]
async fn muse_watcher_rechecks_account_ownership_and_live_setting() {
  let f = Fixture::start().await;
  let manager = &f.media.manager;
  let keys = &f.access.models["muse"];
  let approval = muse_approval();
  manager.auto_approve.store(true, Ordering::SeqCst);
  let watcher = |key| manager.watcher_muse_decision(key, &approval);
  assert_eq!(watcher(&keys[0]).as_deref(), Some("allow_once"));
  {
    let _guard = MuseInFlightGuard::enter(&manager.in_flight_protocol_muse, base_account_key(&keys[0]));
    assert_eq!(watcher(&keys[0]), None);
    assert_eq!(watcher(&keys[1]).as_deref(), Some("allow_once"));
  }
  assert_eq!(watcher(&keys[0]).as_deref(), Some("allow_once"));
  manager.auto_approve.store(false, Ordering::SeqCst);
  assert_eq!(watcher(&keys[0]), None);
}

#[tokio::test]
async fn muse_media_approval_uses_global_policy_and_keeps_the_receipt() {
  let f = Fixture::start().await;
  let input = serde_json::from_value(prompt("muse", "video")).unwrap();
  let (mut job, _) = f.media.reserve(&f.access, &input).await.unwrap();
  job.update(&f.media.manager, "processing", None).await.unwrap();
  let manager = &f.media.manager;
  let resume = async |approval, seen: &mut HashSet<String>| {
    let mut poll = muse::MuseMediaPoll::default();
    f.media.resume_muse_approval(&job.account, None, "", "session-1", approval, ("node", &mut poll), seen).await
  };
  manager.auto_approve.store(false, Ordering::SeqCst);
  assert_eq!(resume(muse_approval(), &mut HashSet::new()).await, Err("approval_required"));
  manager.auto_approve.store(true, Ordering::SeqCst);
  let mut unsafe_request = muse_approval();
  unsafe_request.summary = "Proceed with payment checkout".into();
  assert_eq!(resume(unsafe_request, &mut HashSet::new()).await, Err("approval_required"));
  for session in [None, Some("other".into())] {
    let mut unrelated = muse_approval();
    unrelated.conversation_id = session;
    assert_eq!(resume(unrelated, &mut HashSet::new()).await, Err("approval_required"));
  }
  let mut seen = HashSet::new();
  {
    let locked = manager.inner.lock().await;
    let mut pending = std::pin::pin!(resume(muse_approval(), &mut seen));
    assert!(futures_util::poll!(&mut pending).is_pending());
    assert_eq!(manager.watcher_muse_decision(&job.account, &muse_approval()), None);
    drop(locked);
    // An empty cookie stops the real resume path before any provider connection.
    assert_eq!(pending.await, Err("provider_auth_required"));
  }
  assert_eq!(manager.watcher_muse_decision(&job.account, &muse_approval()).as_deref(), Some("allow_once"));
  assert_eq!(resume(muse_approval(), &mut seen).await, Err("approval_required"));
  let (same, fresh) = f.media.reserve(&f.access, &input).await.unwrap();
  assert!(!fresh);
  assert_eq!(same.id, job.id);
  assert_eq!(same.status, "processing");
}

#[tokio::test]
async fn media_checkpoint_permits_failover_only_after_confirmed_rejection() {
  let started = AtomicBool::new(false);
  media_checkpoint(&started, true).await.unwrap();
  assert!(started.load(Ordering::Relaxed));
  media_checkpoint(&started, false).await.unwrap();
  assert!(!started.load(Ordering::Relaxed));
  media_checkpoint(&started, true).await.unwrap();
  assert!(started.load(Ordering::Relaxed));
}
