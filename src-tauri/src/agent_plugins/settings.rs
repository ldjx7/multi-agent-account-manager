use super::*;

pub(crate) const PLUGIN_SETTING_KV_PREFIX: &str = "setting.";

pub(crate) fn resolve_plugin_settings_strings(
  manifest: &AgentPluginManifest,
  kv: &HashMap<String, String>,
) -> HashMap<String, String> {
  let mut out = HashMap::new();
  for field in &manifest.settings_schema {
    let kv_key = format!("{PLUGIN_SETTING_KV_PREFIX}{}", field.key);
    let val = kv
      .get(&kv_key)
      .cloned()
      .or_else(|| field.default_value.clone())
      .unwrap_or_default();
    out.insert(field.key.clone(), val);
  }
  out
}

pub(crate) fn resolve_plugin_settings_json(
  manifest: &AgentPluginManifest,
  kv: &HashMap<String, String>,
) -> Value {
  let mut obj = serde_json::Map::new();
  for field in &manifest.settings_schema {
    let kv_key = format!("{PLUGIN_SETTING_KV_PREFIX}{}", field.key);
    let raw = kv
      .get(&kv_key)
      .cloned()
      .or_else(|| field.default_value.clone())
      .unwrap_or_default();
    let val = match field.field_type.as_str() {
      "boolean" => Value::Bool(matches!(
        raw.trim().to_ascii_lowercase().as_str(),
        "true" | "1" | "yes"
      )),
      "number" => raw
        .trim()
        .parse::<f64>()
        .ok()
        .and_then(serde_json::Number::from_f64)
        .map(Value::Number)
        .unwrap_or_else(|| Value::String(raw)),
      _ => Value::String(raw),
    };
    obj.insert(field.key.clone(), val);
  }
  Value::Object(obj)
}

pub fn get_plugin_account_settings(
  app_data_dir: &Path,
  provider_id: &ProviderId,
  account_uuid: &str,
) -> Result<PluginAccountSettingsSnapshot, String> {
  let runtime = load_active_plugin_runtime(provider_id)?;
  let kv = load_kv_map(app_data_dir, &runtime.record.id, account_uuid);
  let mut values = HashMap::new();
  let mut secret_configured = Vec::new();
  for field in &runtime.record.manifest.settings_schema {
    let kv_key = format!("{PLUGIN_SETTING_KV_PREFIX}{}", field.key);
    if field.field_type == "secret" {
      if kv.get(&kv_key).is_some_and(|v| !v.is_empty()) {
        secret_configured.push(field.key.clone());
      }
      values.insert(field.key.clone(), String::new());
    } else {
      let val = kv
        .get(&kv_key)
        .cloned()
        .or_else(|| field.default_value.clone())
        .unwrap_or_default();
      values.insert(field.key.clone(), val);
    }
  }
  Ok(PluginAccountSettingsSnapshot {
    values,
    secret_configured,
  })
}

pub fn save_plugin_account_settings(
  app_data_dir: &Path,
  provider_id: &ProviderId,
  account_uuid: &str,
  values: HashMap<String, String>,
  clear_secrets: Vec<String>,
) -> Result<PluginAccountSettingsSnapshot, String> {
  let runtime = load_active_plugin_runtime(provider_id)?;
  let mut kv = load_kv_map(app_data_dir, &runtime.record.id, account_uuid);
  for field in &runtime.record.manifest.settings_schema {
    let kv_key = format!("{PLUGIN_SETTING_KV_PREFIX}{}", field.key);
    let incoming = values.get(&field.key).map(|s| s.trim().to_string());
    if field.field_type == "secret" {
      if clear_secrets.iter().any(|k| k == &field.key) {
        kv.remove(&kv_key);
      } else if let Some(val) = incoming {
        if !val.is_empty() {
          kv.insert(kv_key, val);
        }
      }
      continue;
    }
    let Some(val) = incoming else {
      continue;
    };
    if val.is_empty() {
      if field.required && field.default_value.as_deref().unwrap_or("").is_empty() {
        return Err(format!("配置项「{}」不能为空", field.label));
      }
      kv.remove(&kv_key);
      continue;
    }
    match field.field_type.as_str() {
      "select" => {
        if !field.options.iter().any(|opt| opt.value == val) {
          return Err(format!("配置项「{}」的值不在可选范围内", field.label));
        }
        kv.insert(kv_key, val);
      }
      "boolean" => {
        let norm = if matches!(val.to_ascii_lowercase().as_str(), "true" | "1" | "yes") {
          "true"
        } else {
          "false"
        };
        kv.insert(kv_key, norm.to_string());
      }
      "number" => {
        if val.parse::<f64>().is_err() {
          return Err(format!("配置项「{}」必须为数字", field.label));
        }
        kv.insert(kv_key, val);
      }
      _ => {
        kv.insert(kv_key, val);
      }
    }
  }
  save_kv_map(app_data_dir, &runtime.record.id, account_uuid, &kv)?;
  get_plugin_account_settings(app_data_dir, provider_id, account_uuid)
}

pub fn save_plugin_account_api_key(
  app_data_dir: &Path,
  provider_id: &ProviderId,
  account_uuid: &str,
  api_key: &str,
) -> Result<(), String> {
  let plugin_id = provider_id
    .plugin_id()
    .ok_or_else(|| "非插件服务标识".to_string())?;
  let clean = api_key.trim();
  let mut kv = load_kv_map(app_data_dir, plugin_id, account_uuid);
  if clean.is_empty() {
    kv.remove("apiKey");
  } else {
    kv.insert("apiKey".to_string(), clean.to_string());
  }
  save_kv_map(app_data_dir, plugin_id, account_uuid, &kv)
}

pub fn clear_plugin_account_kv(
  app_data_dir: &Path,
  provider_id: &ProviderId,
  account_uuid: &str,
) {
  let Some(plugin_id) = provider_id.plugin_id() else {
    return;
  };
  let path = kv_file_path(app_data_dir, plugin_id, account_uuid);
  if path.exists() {
    let _ = fs::remove_file(path);
  }
}

pub(crate) fn parse_cookie_map(cookie_header: &str) -> HashMap<String, String> {
  let mut map = HashMap::new();
  for seg in cookie_header.split(';') {
    let trimmed = seg.trim();
    if let Some((k, v)) = trimmed.split_once('=') {
      let key = k.trim();
      if !key.is_empty() {
        map.insert(key.to_string(), v.trim().to_string());
      }
    }
  }
  map
}

pub(crate) fn load_kv_map(app_data_dir: &Path, plugin_id: &str, account_uuid: &str) -> HashMap<String, String> {
  let path = kv_file_path(app_data_dir, plugin_id, account_uuid);
  let Ok(raw) = fs::read_to_string(path) else {
    return HashMap::new();
  };
  serde_json::from_str::<HashMap<String, String>>(&raw).unwrap_or_default()
}

pub(crate) fn save_kv_map(
  app_data_dir: &Path,
  plugin_id: &str,
  account_uuid: &str,
  map: &HashMap<String, String>,
) -> Result<(), String> {
  let bytes = serde_json::to_vec(map).map_err(|e| format!("序列化插件 KV 失败: {e}"))?;
  if bytes.len() > MAX_KV_TOTAL_BYTES {
    return Err("插件私有 KV 存储空间超出 256KB 配额".to_string());
  }
  write_bytes_atomic(&kv_file_path(app_data_dir, plugin_id, account_uuid), &bytes)
}
