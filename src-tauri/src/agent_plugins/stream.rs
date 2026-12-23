use super::*;

pub(crate) fn format_thinking_and_reply(thinking: &str, reply: &str) -> String {
  let t = thinking.trim();
  let r = reply.trim();
  if t.is_empty() {
    reply.to_string()
  } else if r.is_empty() {
    format!("<think>\n{t}\n</think>")
  } else {
    format!("<think>\n{t}\n</think>\n\n{reply}")
  }
}

pub(crate) fn build_attachments_summary(attachments: &[DirectUploadAttachment]) -> String {
  let mut sections = Vec::new();
  for att in attachments {
    if let Some(ref txt) = att.extracted_text {
      let clean = txt.trim();
      if !clean.is_empty() {
        sections.push(format!("[附件: {}]\n{}", att.name.trim(), clean));
      }
    }
  }
  sections.join("\n\n")
}

pub(crate) fn value_contains_placeholder(val: &Value, needle: &str) -> bool {
  match val {
    Value::String(s) => s.contains(needle),
    Value::Array(arr) => arr.iter().any(|v| value_contains_placeholder(v, needle)),
    Value::Object(obj) => obj.values().any(|v| value_contains_placeholder(v, needle)),
    _ => false,
  }
}

pub(crate) fn parse_stream_line_json(line: &str, done_marker: &str) -> StreamLineKind {
  let trimmed = line.trim();
  if trimmed.is_empty() || trimmed.starts_with(':') || trimmed.starts_with("event:") || trimmed.starts_with("id:") {
    return StreamLineKind::Ignore;
  }
  let payload = if let Some(data) = trimmed.strip_prefix("data:") {
    data.trim()
  } else if trimmed.starts_with('{') {
    trimmed
  } else {
    return StreamLineKind::Ignore;
  };
  if payload.is_empty() {
    return StreamLineKind::Ignore;
  }
  if payload == done_marker {
    return StreamLineKind::Done;
  }
  match serde_json::from_str::<Value>(payload) {
    Ok(v) => StreamLineKind::Json(v),
    Err(_) => StreamLineKind::Ignore,
  }
}

pub(crate) enum StreamLineKind {
  Ignore,
  Done,
  Json(Value),
}

pub(crate) fn extract_plugin_reply_media(
  text: &str,
  explicit_urls: &[String],
) -> Vec<crate::storage::GroupMediaAttachment> {
  let mut media = crate::protocol_client::extract_markdown_media(text);
  let mut seen: std::collections::HashSet<String> = media.iter().map(|m| m.url.clone()).collect();
  for raw_url in explicit_urls {
    let clean = raw_url.trim();
    if !clean.is_empty()
      && crate::protocol_client::is_safe_public_url(clean, true)
      && seen.insert(clean.to_string())
    {
      let kind = crate::protocol_client::classify_media_kind(clean, None, None);
      media.push(crate::storage::GroupMediaAttachment {
        kind: kind.to_string(),
        url: clean.to_string(),
        mime_type: None,
        name: None,
        local_path: None,
        text_preview: None,
        size_bytes: None,
        sync_blob_sha256: None,
      });
    }
  }
  media
}
