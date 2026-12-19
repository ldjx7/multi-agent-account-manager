// WebKit may ignore WKWebsiteDataStore's per-view proxy for URLSessionWebSocketTask.
use super::SessionManager;
use base64::{engine::general_purpose::STANDARD, Engine};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::{collections::HashMap, sync::{Arc, LazyLock, Mutex, atomic::Ordering}, time::Duration};
use tauri::{ipc::Channel, State, Webview};
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::{client::IntoClientRequest, Message};
use url::Url;

type Key = (String, uuid::Uuid);
static ACTIVE: LazyLock<Mutex<HashMap<Key, mpsc::Sender<Message>>>> =
  LazyLock::new(|| Mutex::new(HashMap::new()));

struct Registration(Key);
impl Drop for Registration {
  fn drop(&mut self) {
    if let Ok(mut map) = ACTIVE.lock() { map.remove(&self.0); }
  }
}

fn allowed(url: &Url, scheme: &str, domain: &str) -> bool {
  url.scheme() == scheme && url.port_or_known_default() == Some(443)
    && url.username().is_empty() && url.password().is_none() && url.fragment().is_none()
    && url.host_str().is_some_and(|h| h == domain || h.ends_with(&format!(".{domain}")))
}

#[tauri::command]
pub(crate) async fn muse_socket(
  webview: Webview, mgr: State<'_, Arc<SessionManager>>, id: String, op: String,
  data: Option<String>, protocols: Option<Vec<String>>, events: Option<tauri::ipc::JavaScriptChannelId>,
) -> Result<(), &'static str> {
  let key = (webview.label().to_owned(), uuid::Uuid::parse_str(&id).map_err(|_| "invalid id")?);
  if op != "open" {
    let data = data.unwrap_or_default();
    if data.len() > 16*1024*1024 { return Err("frame too large"); }
    let msg = match op.as_str() {
      "text" => Message::Text(data.into()),
      "binary" => Message::Binary(STANDARD.decode(data).map_err(|_| "invalid frame")?.into()),
      "close" => Message::Close(None),
      _ => return Err("invalid operation"),
    };
    let tx = ACTIVE.lock().map_err(|_| "unavailable")?.get(&key).cloned().ok_or("closed")?;
    return tx.send(msg).await.map_err(|_| "closed");
  }
  let events: Channel<Value> = events.ok_or("missing channel")?.channel_on(webview.clone());
  let origin = webview.url().map_err(|_| "missing origin")?;
  let url = Url::parse(&data.ok_or("missing url")?).map_err(|_| "invalid url")?;
  if !allowed(&origin,"https","muse.ai") || !allowed(&url,"wss","metaaivm.com") {
    return Err("invalid destination");
  }
  // Resolve from the calling view, never trust the page to supply an account or proxy.
  let (proxy, alive) = {
    let locked = mgr.inner.lock().await;
    let (account, entry) = locked.warm_pool.iter()
      .find(|(k,e)| k.provider_id.is_muse() && e.webview_label == key.0).ok_or("unknown view")?;
    let record = locked.store.accounts.iter().find(|a| a.provider_id == account.provider_id && a.uuid == account.uuid)
      .ok_or("account removed")?;
    let proxy = SessionManager::resolve_account_effective_proxy(&locked.store, record)
      .map_err(|_| "proxy unavailable")?.ok_or("proxy required")?;
    (proxy, entry.alive_flag.clone())
  };
  let (tx, mut rx) = mpsc::channel(16);
  let _registration = {
    let mut map = ACTIVE.lock().map_err(|_| "unavailable")?;
    if map.contains_key(&key) || map.keys().filter(|k| k.0 == key.0).count() >= 8 { return Err("socket limit"); }
    map.insert(key.clone(),tx);
    Registration(key)
  };
  let mut req = url.as_str().into_client_request().map_err(|_| "invalid request")?;
  req.headers_mut().insert("origin",origin.origin().ascii_serialization().parse().map_err(|_| "invalid origin")?);
  if let Some(p) = protocols.filter(|v| !v.is_empty()) {
    req.headers_mut().insert("sec-websocket-protocol",p.join(", ").parse().map_err(|_| "invalid protocol")?);
  }
  let (mut ws, response) = tokio::time::timeout(Duration::from_secs(20), async {
    let stream = crate::proxy_bridge::connect_proxied_tcp(Some(&proxy),url.host_str().unwrap(),443)
      .await.map_err(|_| "CONNECT failed")?;
    tokio_tungstenite::client_async_tls(req,stream).await.map_err(|_| "gateway handshake failed")
  }).await.map_err(|_| "gateway timeout")??;
  let protocol = response.headers().get("sec-websocket-protocol").and_then(|p|p.to_str().ok()).unwrap_or("");
  let emit = |v| events.send(v).map_err(|_| "view closed");
  emit(json!({"type":"open","protocol":protocol}))?;
  let mut tick = tokio::time::interval(Duration::from_secs(5));
  loop {
    tokio::select! {
      _ = tick.tick() => if !alive.load(Ordering::SeqCst) { return Ok(()); },
      outgoing = rx.recv() => {
        let msg = outgoing.ok_or("closed")?;
        let close = msg.is_close();
        ws.send(msg).await.map_err(|_| "write failed")?;
        if close {return Ok(());}
      }
      incoming = ws.next() => match incoming.ok_or("disconnected")?.map_err(|_| "read failed")? {
        Message::Text(s) => emit(json!({"type":"text","data":s.as_str()}))?,
        Message::Binary(b) => emit(json!({"type":"binary","data":STANDARD.encode(b)}))?,
        Message::Close(frame) => {
          let (code,reason) = frame.map(|f|(u16::from(f.code),f.reason.to_string())).unwrap_or((1005,String::new()));
          emit(json!({"type":"close","code":code,"reason":reason}))?;
          return Ok(());
        }
        _ => {}
      }
    }
  }
}

#[test]
fn restrict_socket_targets() {
  for (s, ok) in [
    ("wss://hatch.metaaivm.com/v1/noise?x=1", true), ("ws://hatch.metaaivm.com/",false),
    ("wss://metaaivm.com.example.org/",false),("wss://evilmetaaivm.com/",false),
    ("wss://127.0.0.1/",false),("wss://foo@hatch.metaaivm.com/",false),
    ("wss://hatch.metaaivm.com:8443/",false)
  ] { assert_eq!(allowed(&Url::parse(s).unwrap(),"wss","metaaivm.com"),ok); }
}

#[tokio::test]
async fn proxy_connect_is_pinned_and_rejection_fails_closed() {
  use tokio::io::{AsyncReadExt, AsyncWriteExt};
  let proxy = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
  let endpoint = Url::parse(&format!("http://{}", proxy.local_addr().unwrap())).unwrap();
  let server = tokio::spawn(async move {
    for status in ["200 Connection established", "403 Forbidden"] {
      let (mut stream, _) = proxy.accept().await.unwrap();
      let mut head = Vec::new();
      while !head.ends_with(b"\r\n\r\n") {
        head.push(stream.read_u8().await.unwrap());
        assert!(head.len() < 1024);
      }
      assert!(head.starts_with(b"CONNECT hatch.metaaivm.com:443 HTTP/1.1\r\n"));
      stream.write_all(format!("HTTP/1.1 {status}\r\n\r\n").as_bytes()).await.unwrap();
    }
  });
  for ok in [true, false] {
    assert_eq!(crate::proxy_bridge::connect_proxied_tcp(Some(&endpoint), "hatch.metaaivm.com",443).await.is_ok(),ok);
  }
  server.await.unwrap();
}
