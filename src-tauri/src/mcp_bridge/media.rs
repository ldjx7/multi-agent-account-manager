use super::{write_http_response, HashMap, TcpStream};
use crate::observability::log_event;
use crate::session_manager::media::{Access, Media, Original, MCP_MAX_BYTES};
use base64::Engine;
use serde_json::{json, Value};
use std::io::{Error, ErrorKind, Result, SeekFrom};
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};

pub(super) const MODERN: &str = "2026-07-28";
const LEGACY: &[&str] = &["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const URI: &str = "diehao://media/";
pub(super) static BLOB_READ: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);

pub(super) fn tools(access: &Access) -> Vec<Value> {
  let mut models: Vec<_> = access.models.keys().collect();
  models.sort();
  let mut model = json!({"type":"string"});
  if !models.is_empty() {
    model["enum"] = json!(models);
  }
  let tool = |name: &str, description: &str, properties: Value| {
    let required: Vec<_> = properties.as_object().unwrap().keys().collect();
    json!({"name":name, "description":description, "inputSchema":{
      "type":"object", "properties":properties, "required":required, "additionalProperties":false
    }})
  };
  let request = json!({"request_id":{"type":"string"}});
  vec![
    tool(
      "send_prompt",
      "Generate once. Reuse the same UUID when retrying this submission.",
      json!({
        "model":model, "kind":{"type":"string","enum":["image","video"]},
        "prompt":{"type":"string"}, "idempotency_key":{"type":"string","format":"uuid"}
      }),
    ),
    tool("get_request_status", "Poll generation and original availability.", request.clone()),
    tool("list_attachments", "List registered outputs for this request.", request),
    tool("get_attachment", "Check one original before reading it.", json!({"file_id":{"type":"string"}})),
  ]
}

fn tool_result(data: Value, links: bool) -> Value {
  let mut content = vec![json!({"type":"text","text":data.to_string()})];
  if links {
    let items = data["files"].as_array().map(Vec::as_slice).unwrap_or(std::slice::from_ref(&data));
    for item in items {
      if let Some(uri) = item["resource_uri"].as_str() {
        content.push(json!({"type":"resource_link","uri":uri,"name":item["filename"],
          "mimeType":item["mime_type"],"size":item["size_bytes"]}));
      }
    }
  }
  json!({"content":content,"structuredContent":data,"isError":false})
}

async fn call(media: &Media, access: &Access, name: &str, args: &Value) -> std::result::Result<Value, &'static str> {
  let argument = |key: &str| {
    args
      .get(key)
      .and_then(Value::as_str)
      .filter(|_| args.as_object().is_some_and(|obj| obj.len() == 1))
      .ok_or("invalid_request")
  };
  match name {
    "send_prompt" => media.submit(access, serde_json::from_value(args.clone()).map_err(|_| "invalid_request")?).await,
    "get_request_status" | "list_attachments" => media.status(access, argument("request_id")?).await,
    "get_attachment" => media.metadata(access, argument("file_id")?).await,
    _ => Err("unknown_tool"),
  }
}

pub(super) async fn resource(media: &Media, access: &Access, uri: &str) -> std::result::Result<Value, Value> {
  let error = |cause: &str| json!({"code":-32002,"message":cause});
  let id = uri.strip_prefix(URI).ok_or_else(|| error("not_found"))?;
  let mut source = media.original(access, id).await.map_err(error)?;
  if source.size > MCP_MAX_BYTES {
    log_event("WARN", "media", &format!("file={id} event=too_large bytes={} mcp_max={MCP_MAX_BYTES}", source.size,));
    let data = json!({"size_bytes":source.size,"max_bytes":MCP_MAX_BYTES,
      "download_path":format!("/v1/files/{id}/content")});
    return Err(json!({"code":-32001,"message":"too_large","data":data}));
  }
  let mut bytes = Vec::with_capacity(source.size as usize);
  (&mut source.file).take(source.size).read_to_end(&mut bytes).await.map_err(|_| error("unavailable"))?;
  if bytes.len() as u64 != source.size || crate::sync_bundle::sha256_hex_bytes(&bytes) != source.sha256 {
    return Err(error("unavailable"));
  }
  let blob = base64::engine::general_purpose::STANDARD.encode(bytes);
  Ok(json!({"contents":[{"uri":uri,"mimeType":source.mime,"blob":blob}]}))
}

pub(super) async fn call_tool(media: &Media, access: &Access, params: &Value, version: Option<&str>) -> Value {
  let name = params["name"].as_str().unwrap_or_default();
  match call(media, access, name, &params["arguments"]).await {
    Ok(data) => tool_result(data, version.is_some_and(|v| v >= "2025-06-18")),
    Err(cause) => json!({"isError":true, "content":[{"type":"text","text":cause}]}),
  }
}

pub(super) fn protocol_version(params: &Value) -> &'static str {
  let offered = params["protocolVersion"].as_str().unwrap_or("2024-11-05");
  LEGACY.iter().copied().find(|v| *v == offered).unwrap_or(LEGACY[0])
}

pub(super) fn valid_request(req: &Value, headers: &HashMap<String, String>) -> bool {
  let method = req["method"].as_str().unwrap_or_default();
  let params = &req["params"];
  let version = headers.get("mcp-protocol-version").map(String::as_str);
  let claim = params["_meta"]["io.modelcontextprotocol/protocolVersion"].as_str();
  let modern = version == Some(MODERN) || claim.is_some();
  let name = match method {
    "tools/call" => params["name"].as_str(),
    "resources/read" => params["uri"].as_str(),
    _ => None,
  };
  req["jsonrpc"] == "2.0"
    && !method.is_empty()
    && version.is_none_or(|v| v == MODERN || LEGACY.contains(&v))
    && (!modern
      || (version == Some(MODERN)
        && claim == version
        && params["_meta"]["io.modelcontextprotocol/clientCapabilities"].is_object()
        && headers.get("mcp-method").map(String::as_str) == Some(method)
        && headers.get("mcp-name").map(String::as_str) == name))
}

async fn download(stream: &mut TcpStream, mut source: Original, headers: &HashMap<String, String>) -> Result<()> {
  let size = source.size;
  let etag = format!("\"{}\"", source.sha256);
  let range = headers.get("range").filter(|v| {
    headers.get("if-range").is_none_or(|tag| tag == &etag)
      && !v.contains(',')
      && v.get(..6).is_some_and(|unit| unit.eq_ignore_ascii_case("bytes="))
  });
  let (status, start, length, content_range) = if let Some(range) = range {
    let parsed = http_range_header::parse_range_header(&range.to_ascii_lowercase()).and_then(|r| r.validate(size));
    let (start, end) = match parsed {
      Ok(mut ranges) if ranges.len() == 1 => ranges.swap_remove(0).into_inner(),
      _ => {
        let header = format!("HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{size}\r\nAccept-Ranges: bytes\r\nContent-Length: 0\r\nCache-Control: private, no-store\r\nConnection: close\r\n\r\n");
        return stream.write_all(header.as_bytes()).await;
      }
    };
    ("206 Partial Content", start, end - start + 1, format!("Content-Range: bytes {start}-{end}/{size}\r\n"))
  } else {
    ("200 OK", 0, size, String::new())
  };
  source.file.seek(SeekFrom::Start(start)).await?;
  let header = format!("HTTP/1.1 {status}\r\nContent-Type: {}\r\nContent-Disposition: attachment; filename=\"{}\"\r\nContent-Length: {length}\r\n{content_range}Accept-Ranges: bytes\r\nETag: {etag}\r\nCache-Control: private, no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n", source.mime, source.name);
  stream.write_all(header.as_bytes()).await?;
  let sent = tokio::io::copy(&mut source.file.take(length), stream).await?;
  if sent != length {
    return Err(Error::new(ErrorKind::UnexpectedEof, "incomplete_media"));
  }
  log_event("INFO", "media", &format!("file={} event=http_sent start={start} bytes={sent}", source.name));
  stream.flush().await
}

pub(super) async fn handle_http(
  stream: &mut TcpStream,
  media: &Media,
  access: &Access,
  method: &str,
  path: &str,
  headers: &HashMap<String, String>,
  body: &[u8],
) -> Result<()> {
  let parts: Vec<_> = path.split('/').collect();
  let result = match (method, parts.as_slice()) {
    ("POST", ["", "v1", "requests"]) => match serde_json::from_slice(body) {
      Ok(input) => media.submit(access, input).await,
      Err(_) => Err("invalid_request"),
    },
    ("GET", ["", "v1", "requests", id] | ["", "v1", "requests", id, "files"]) => media.status(access, id).await,
    ("GET", ["", "v1", "files", id]) => media.metadata(access, id).await,
    ("GET", ["", "v1", "files", id, "content"]) => match media.original(access, id).await {
      Ok(source) => return download(stream, source, headers).await,
      Err(cause) => Err(cause),
    },
    _ => Err("not_found"),
  };
  let (status, value) = match result {
    Ok(value) if method == "POST" && value["status"] == "pending" => ("202 Accepted", value),
    Ok(value) => ("200 OK", value),
    Err(cause) => {
      let status = match cause {
        "permission_denied" => "403 Forbidden",
        "account_unavailable" => "503 Service Unavailable",
        "not_found" => "404 Not Found",
        "evicted" => "410 Gone",
        "unavailable" | "storage_unavailable" => "503 Service Unavailable",
        "idempotency_conflict" => "409 Conflict",
        _ => "400 Bad Request",
      };
      (status, json!({"error":cause}))
    }
  };
  write_http_response(stream, status, &value.to_string()).await
}
