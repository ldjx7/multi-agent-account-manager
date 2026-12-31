//! Responses wire adapter. Internal tool execution remains shared with Chat Completions.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ApiProtocol {
  #[default]
  ChatCompletions,
  Responses,
}

pub fn endpoint(base: &str) -> String {
  // Modify the URL path, never its query string (custom gateways may use one).
  if let Ok(mut url) = url::Url::parse(base.trim()) {
    let path = url.path().trim_end_matches('/');
    let root = path.strip_suffix("/chat/completions")
      .or_else(|| path.strip_suffix("/responses")).unwrap_or(path);
    url.set_path(&format!("{root}/responses"));
    url.set_fragment(None);
    return url.into();
  }
  format!("{}/responses", base.trim().trim_end_matches('/'))
}

fn content(value: &Value, assistant: bool) -> Value {
  let Some(parts) = value.as_array() else { return value.clone(); };
  Value::Array(parts.iter().map(|part| match part["type"].as_str() {
    Some("text") => json!({"type": if assistant {"output_text"} else {"input_text"}, "text": part["text"]}),
    Some("image_url") => json!({"type":"input_image", "image_url":part["image_url"]["url"]}),
    Some("file") => json!({"type":"input_file", "filename":part["file"]["filename"], "file_data":part["file"]["file_data"]}),
    _ => part.clone(),
  }).collect())
}

pub fn request(mut body: Value) -> Value {
  let messages = body["messages"].as_array().cloned().unwrap_or_default();
  let mut input = Vec::new();
  for message in messages {
    if let Some(output) = message.get("_responses_output").and_then(Value::as_array) {
      input.extend(output.iter().cloned());
    } else if message["role"] == "tool" {
      input.push(json!({"type":"function_call_output", "call_id":message["tool_call_id"], "output":message["content"]}));
    } else {
      let role = message["role"].as_str().unwrap_or("user");
      input.push(json!({"role":role,"content":content(&message["content"], role == "assistant")}));
    }
  }
  let obj = body.as_object_mut().expect("request object");
  obj.remove("messages");
  obj.insert("input".into(), Value::Array(input));
  obj.insert("store".into(), json!(false));
  obj.insert("include".into(), json!(["reasoning.encrypted_content"]));
  if let Some(effort) = obj.remove("reasoning_effort") {
    obj.insert("reasoning".into(), json!({"effort":effort}));
  }
  if let Some(tools) = obj.get_mut("tools").and_then(Value::as_array_mut) {
    for tool in tools {
      if tool["type"] == "function" {
        let mut function = tool["function"].clone();
        function["type"] = json!("function");
        // Existing schemas use optional properties; do not implicitly enable strict mode.
        if function.get("strict").is_none() { function["strict"] = json!(false); }
        *tool = function;
      }
    }
  }
  body
}

pub fn message(response: &Value) -> Result<Value, String> {
  if response["error"].is_object() || matches!(response["status"].as_str(), Some("failed" | "incomplete" | "cancelled")) {
    return Err(format!("Responses 请求未完成: {}", response.get("error").filter(|v| !v.is_null()).unwrap_or(&response["incomplete_details"])));
  }
  let output = response["output"].as_array().ok_or("Responses 响应缺少 output")?;
  let mut text = String::new();
  let mut calls = Vec::new();
  let mut call_ids = std::collections::HashSet::new();
  for item in output {
    match item["type"].as_str() {
      Some("message") => {
        if let Some(parts) = item["content"].as_array() {
          for part in parts {
            if let Some(t) = part["text"].as_str().or_else(|| part["refusal"].as_str()) { text.push_str(t); }
          }
        }
      }
      Some("function_call") => {
        let id = item["call_id"].as_str().filter(|v| !v.is_empty()).ok_or("Responses 工具调用缺少 call_id")?;
        if !call_ids.insert(id) { return Err("Responses 返回重复 call_id".into()); }
        let name = item["name"].as_str().filter(|v| !v.is_empty()).ok_or("Responses 工具调用缺少 name")?;
        let arguments = item["arguments"].as_str().ok_or("Responses 工具调用缺少 arguments")?;
        serde_json::from_str::<Value>(arguments).map_err(|_| "Responses 工具参数不是有效 JSON")?;
        calls.push(json!({"id":id,"type":"function","function":{"name":name,"arguments":arguments}}));
      }
      _ => {}
    }
  }
  Ok(json!({"role":"assistant","content":text,"tool_calls":calls,"_responses_output":output}))
}

/// Byte chunks are buffered until complete SSE lines, preserving split UTF-8.
#[derive(Default)]
pub struct Stream {
  pending: Vec<u8>,
  data: Vec<String>,
  pub text: String,
  pub completed: bool,
}
impl Stream {
  fn event(&mut self) -> Result<(), String> {
    if self.data.is_empty() { return Ok(()); }
    let raw = self.data.join("\n"); self.data.clear();
    if raw == "[DONE]" { return Ok(()); }
    let event: Value = serde_json::from_str(&raw).map_err(|e| format!("Responses SSE JSON 无效: {e}"))?;
    match event["type"].as_str() {
      Some("response.output_text.delta" | "response.refusal.delta") => self.text.push_str(event["delta"].as_str().unwrap_or("")),
      Some("response.completed") => {
        let msg = message(&event["response"])?;
        if self.text.is_empty() { self.text = msg["content"].as_str().unwrap_or("").into(); }
        self.completed = true;
      }
      Some("error" | "response.failed" | "response.incomplete") => return Err(format!("Responses 流失败: {event}")),
      _ => {}
    }
    Ok(())
  }
  pub fn push(&mut self, bytes: &[u8]) -> Result<(), String> {
    if self.pending.len() + bytes.len() > 16 * 1024 * 1024 { return Err("Responses SSE 事件过大".into()); }
    self.pending.extend_from_slice(bytes);
    while let Some(pos) = self.pending.iter().position(|b| *b == b'\n') {
      let line: Vec<u8> = self.pending.drain(..=pos).collect();
      let line = std::str::from_utf8(&line).map_err(|_| "Responses SSE UTF-8 无效")?.trim_end_matches(['\r','\n']);
      if line.is_empty() { self.event()?; }
      else if let Some(data) = line.strip_prefix("data:") { self.data.push(data.strip_prefix(' ').unwrap_or(data).to_string()); }
    }
    Ok(())
  }
  pub fn finish(&mut self) -> Result<(), String> {
    if !self.pending.is_empty() { self.push(b"\n")?; }
    self.event()?;
    if !self.completed { return Err("Responses 流中断：未收到 response.completed".into()); }
    Ok(())
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  #[test]
  fn endpoints_and_configuration_compatibility() {
    for base in ["https://example.test/v1", "https://example.test/v1/", "https://example.test/v1/responses", "https://example.test/v1/chat/completions/"] {
      assert_eq!(endpoint(base), "https://example.test/v1/responses");
    }
    assert_eq!(endpoint("http://localhost:1234/proxy/responses/?tenant=demo#fragment"), "http://localhost:1234/proxy/responses?tenant=demo");
    assert_eq!(ApiProtocol::default(), ApiProtocol::ChatCompletions);
    assert_eq!(serde_json::from_str::<ApiProtocol>("\"responses\"").unwrap(), ApiProtocol::Responses);
  }
  #[test]
  fn preserves_reasoning_and_all_tool_results() {
    let response = json!({"status":"completed", "output":[
      {"type":"reasoning", "id":"rs1", "encrypted_content":"synthetic", "summary":[]},
      {"type":"function_call","call_id":"call_a","name":"lookup","arguments":"{}"},
      {"type":"function_call","call_id":"call_b","name":"lookup","arguments":"{\"x\":2}"}
    ]});
    let msg = message(&response).unwrap();
    assert_eq!(msg["tool_calls"].as_array().unwrap().len(), 2);
    let request = request(json!({"model":"synthetic","messages":[{"role":"system","content":"rules"}, msg,
      {"role":"tool","tool_call_id":"call_a","content":"one"},
      {"role":"tool","tool_call_id":"call_b","content":"two"}],
      "reasoning_effort":"low", "tools":[{"type":"function","function":{"name":"lookup","parameters":{"type":"object"}}}]}));
    assert_eq!(request["input"][1], response["output"][0]);
    assert_eq!(request["input"][4]["call_id"], "call_a");
    assert_eq!(request["input"][5]["call_id"], "call_b");
    assert_eq!(request["tools"][0]["name"], "lookup");
    assert_eq!(request["tools"][0]["strict"], false);
    assert_eq!(request["reasoning"]["effort"], "low");
    assert!(request.get("reasoning_effort").is_none());
    assert!(request.get("messages").is_none());
    assert_eq!(request["store"], false);
  }
  #[test]
  fn multimodal_and_no_forced_reasoning() {
    let body = request(json!({"messages":[{"role":"user","content":[
      {"type":"text","text":"read"}, {"type":"image_url","image_url":{"url":"data:image/png;base64,AA=="}},
      {"type":"file","file":{"filename":"test.pdf","file_data":"data:application/pdf;base64,AA=="}}
    ]}]}));
    assert_eq!(body["input"][0]["content"][0]["type"], "input_text");
    assert_eq!(body["input"][0]["content"][1]["type"], "input_image");
    assert_eq!(body["input"][0]["content"][2]["type"], "input_file");
    assert!(body.get("reasoning").is_none());
  }
  #[test]
  fn sse_every_byte_boundary_and_failure() {
    let completed = json!({"type":"response.completed", "response":{"status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"你好"}]}]}});
    let wire = format!("event: response.output_text.delta\r\ndata: {{\"type\":\"response.output_text.delta\",\"delta\":\"你好\"}}\r\n\r\ndata: {completed}\r\n\r\n");
    for split in 0..wire.len() {
      let mut stream = Stream::default();
      stream.push(&wire.as_bytes()[..split]).unwrap();
      stream.push(&wire.as_bytes()[split..]).unwrap();
      stream.finish().unwrap();
      assert_eq!(stream.text, "你好");
    }
    let mut stream = Stream::default();
    for byte in wire.bytes() { stream.push(&[byte]).unwrap(); }
    stream.finish().unwrap();
    assert_eq!(stream.text,"你好");
    assert!(Stream::default().finish().is_err());
    assert!(Stream::default().push(b"data: {\"type\":\"response.failed\"}\n\n").is_err());
    assert!(message(&json!({"status":"incomplete","output":[]})).is_err());
    assert!(message(&json!({"output":[{"type":"function_call","name":"bad","arguments":"{}"}]})).is_err());
  }
}
