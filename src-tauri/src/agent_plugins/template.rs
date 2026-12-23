use super::*;

pub(crate) struct TemplateVars<'a> {
  pub(crate) prompt: &'a str,
  pub(crate) thread_id: &'a str,
  pub(crate) model: &'a str,
  pub(crate) attachments_text: &'a str,
  pub(crate) api_key: &'a str,
  pub(crate) uploaded_file_ids: &'a [String],
  pub(crate) uploaded_file_urls: &'a [String],
  pub(crate) granted_cookies: &'a HashMap<String, String>,
  pub(crate) kv: &'a HashMap<String, String>,
  pub(crate) settings: &'a HashMap<String, String>,
}

pub(crate) fn apply_sandbox_kv_updates(
  kv_map: &mut HashMap<String, String>,
  updates: &HashMap<String, String>,
) -> bool {
  let mut changed = false;
  for (k, v) in updates {
    let key = k.trim();
    if key.is_empty()
      || key == "apiKey"
      || key.starts_with(PLUGIN_SETTING_KV_PREFIX)
      || key.len() > 64
    {
      continue;
    }
    kv_map.insert(key.to_string(), v.clone());
    changed = true;
  }
  changed
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn build_sandbox_ctx_json(
  manifest: &AgentPluginManifest,
  prompt: &str,
  thread_id: &str,
  model: &str,
  attachments_text: &str,
  api_key: &str,
  uploaded_file_ids: &[String],
  uploaded_file_urls: &[String],
  granted_cookies: &HashMap<String, String>,
  kv_map: &HashMap<String, String>,
) -> Value {
  let public_kv: HashMap<String, String> = kv_map
    .iter()
    .filter(|(k, _)| *k != "apiKey" && !k.starts_with(PLUGIN_SETTING_KV_PREFIX))
    .map(|(k, v)| (k.clone(), v.clone()))
    .collect();
  let settings_json = resolve_plugin_settings_json(manifest, kv_map);
  serde_json::json!({
    "prompt": prompt,
    "threadId": thread_id,
    "model": model,
    "attachmentsText": attachments_text,
    "apiKey": api_key,
    "uploadedFileIds": uploaded_file_ids,
    "uploadedFileUrls": uploaded_file_urls,
    "cookies": granted_cookies,
    "kv": public_kv,
    "settings": settings_json,
  })
}

pub(crate) fn build_sandbox_response_json(
  status: u16,
  final_url: &str,
  headers: &reqwest::header::HeaderMap,
  raw_text: &str,
) -> Value {
  let mut header_map = serde_json::Map::new();
  for (k, v) in headers {
    if k.as_str().eq_ignore_ascii_case("set-cookie") {
      continue;
    }
    if let Ok(s) = v.to_str() {
      header_map.insert(k.as_str().to_ascii_lowercase(), Value::String(s.to_string()));
    }
  }
  let parsed_json = serde_json::from_str::<Value>(raw_text).unwrap_or(Value::Null);
  serde_json::json!({
    "status": status,
    "finalUrl": final_url,
    "headers": Value::Object(header_map),
    "text": raw_text,
    "json": parsed_json,
  })
}

pub(crate) fn render_template_string(template: &str, vars: &TemplateVars<'_>) -> String {
  let mut cursor = 0usize;
  let mut out = String::with_capacity(template.len());
  while let Some(rel_start) = template[cursor..].find("{{") {
    let start = cursor + rel_start;
    out.push_str(&template[cursor..start]);
    if let Some(rel_end) = template[start + 2..].find("}}") {
      let end = start + 2 + rel_end;
      let token = &template[start + 2..end];
      if token == "prompt" {
        out.push_str(vars.prompt);
      } else if token == "threadId" {
        out.push_str(vars.thread_id);
      } else if token == "model" {
        out.push_str(vars.model);
      } else if token == "attachmentsText" {
        out.push_str(vars.attachments_text);
      } else if token == "apiKey" {
        out.push_str(vars.api_key);
      } else if token == "uploadedFileId" {
        if let Some(first) = vars.uploaded_file_ids.first() {
          out.push_str(first);
        }
      } else if token == "uploadedFileUrl" {
        if let Some(first) = vars.uploaded_file_urls.first() {
          out.push_str(first);
        }
      } else if let Some(cookie_name) = token.strip_prefix("cookie.") {
        if let Some(val) = vars.granted_cookies.get(cookie_name.trim()) {
          out.push_str(val);
        }
      } else if let Some(kv_key) = token.strip_prefix("kv.") {
        if let Some(val) = vars.kv.get(kv_key.trim()) {
          out.push_str(val);
        }
      } else if let Some(setting_key) = token.strip_prefix("setting.") {
        if let Some(val) = vars.settings.get(setting_key.trim()) {
          out.push_str(val);
        }
      } else {
        out.push_str(&template[start..end + 2]);
      }
      cursor = end + 2;
    } else {
      out.push_str(&template[start..]);
      cursor = template.len();
      break;
    }
  }
  out.push_str(&template[cursor..]);
  out
}

pub(crate) fn render_template_value(val: &Value, vars: &TemplateVars<'_>) -> Value {
  match val {
    Value::String(s) => {
      if s == "{{uploadedFileIds}}" {
        Value::Array(
          vars
            .uploaded_file_ids
            .iter()
            .map(|id| Value::String(id.clone()))
            .collect(),
        )
      } else if s == "{{uploadedFileUrls}}" {
        Value::Array(
          vars
            .uploaded_file_urls
            .iter()
            .map(|u| Value::String(u.clone()))
            .collect(),
        )
      } else {
        Value::String(render_template_string(s, vars))
      }
    }
    Value::Array(arr) => Value::Array(arr.iter().map(|v| render_template_value(v, vars)).collect()),
    Value::Object(obj) => {
      let mut next = serde_json::Map::new();
      for (k, v) in obj {
        next.insert(k.clone(), render_template_value(v, vars));
      }
      Value::Object(next)
    }
    _ => val.clone(),
  }
}

pub(crate) fn extract_json_path<'a>(root: &'a Value, path: &str) -> Option<&'a Value> {
  let clean = path.trim().trim_start_matches("$.");
  if clean.is_empty() {
    return Some(root);
  }
  let mut cur = root;
  for part in clean.split('.') {
    if let Some((field, rest)) = part.split_once('[') {
      if !field.is_empty() {
        cur = cur.get(field)?;
      }
      let idx_str = rest.strip_suffix(']')?;
      let idx: usize = idx_str.parse().ok()?;
      cur = cur.get(idx)?;
    } else if let Ok(idx) = part.parse::<usize>() {
      cur = cur.get(idx)?;
    } else {
      cur = cur.get(part)?;
    }
  }
  Some(cur)
}

pub(crate) fn extract_string_by_path(root: &Value, path: Option<&str>) -> Option<String> {
  let p = path?.trim();
  if p.is_empty() {
    return None;
  }
  for candidate in p.split('|') {
    if let Some(val) = extract_json_path(root, candidate.trim()) {
      match val {
        Value::String(s) if !s.is_empty() => return Some(s.clone()),
        Value::Number(n) => return Some(n.to_string()),
        _ => {}
      }
    }
  }
  None
}
