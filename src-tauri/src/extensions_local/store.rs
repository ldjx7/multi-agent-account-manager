use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SocialFingerprintProfile {
  pub id: String,
  pub name: String,
  #[serde(default)]
  pub entry_url: String,
  #[serde(default)]
  pub proxy_url: String,
  #[serde(default = "default_os_platform")]
  pub os_platform: String,
  #[serde(default = "default_locale")]
  pub locale: String,
  #[serde(default = "default_screen_metrics")]
  pub screen_metrics: String,
  #[serde(default)]
  pub notes: String,
  #[serde(default)]
  pub created_at_ms: u64,
  #[serde(default)]
  pub updated_at_ms: u64,
}

fn default_os_platform() -> String {
  if cfg!(target_os = "macos") {
    "MacIntel".to_string()
  } else if cfg!(target_os = "linux") {
    "Linux x86_64".to_string()
  } else {
    "Win32".to_string()
  }
}

fn default_locale() -> String {
  "en-US".to_string()
}

fn default_screen_metrics() -> String {
  "1920,1080,1920,1040,24,1".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LocalExtensionsStore {
  #[serde(default)]
  pub fp_kernel_path: Option<String>,
  #[serde(default)]
  pub fp_kernel_version: Option<String>,
  #[serde(default)]
  pub social_profiles: Vec<SocialFingerprintProfile>,
}

pub fn store_file_path(app: &AppHandle) -> Result<PathBuf, String> {
  let dir = app
    .path()
    .app_data_dir()
    .map_err(|e| format!("获取应用数据目录失败: {e}"))?;
  Ok(dir.join("local-extensions-store.json"))
}

pub fn load_store(app: &AppHandle) -> LocalExtensionsStore {
  let Ok(path) = store_file_path(app) else {
    return LocalExtensionsStore::default();
  };
  let Ok(raw) = std::fs::read_to_string(&path) else {
    return LocalExtensionsStore::default();
  };
  serde_json::from_str(&raw).unwrap_or_default()
}

pub fn save_store(app: &AppHandle, store: &LocalExtensionsStore) -> Result<(), String> {
  let path = store_file_path(app)?;
  if let Some(parent) = path.parent() {
    std::fs::create_dir_all(parent).map_err(|e| format!("创建扩展目录失败: {e}"))?;
  }
  let json = serde_json::to_string_pretty(store)
    .map_err(|e| format!("序列化扩展存储失败: {e}"))?;
  let tmp_path = path.with_extension(format!("json.{}.tmp", uuid::Uuid::new_v4().simple()));
  std::fs::write(&tmp_path, json).map_err(|e| format!("写入扩展临时文件失败: {e}"))?;
  if let Err(rename_err) = std::fs::rename(&tmp_path, &path) {
    // On Windows, rename fails if target already exists; remove then rename, cleanup tmp on failure.
    let _ = std::fs::remove_file(&path);
    if let Err(err2) = std::fs::rename(&tmp_path, &path) {
      let _ = std::fs::remove_file(&tmp_path);
      return Err(format!("替换扩展存储失败: {rename_err}; {err2}"));
    }
  }
  Ok(())
}
