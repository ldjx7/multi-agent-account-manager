use super::store::{load_store, save_store, SocialFingerprintProfile};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Mutex as StdMutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

const MOLTSKIN_VERSION: &str = "159.0.8154.113";

struct RunningProfileProcess {
  child: Child,
  cdp_port: u16,
  started_at_ms: u64,
}

static RUNNING_PROFILES: OnceLock<StdMutex<HashMap<String, RunningProfileProcess>>> = OnceLock::new();

fn running_map() -> &'static StdMutex<HashMap<String, RunningProfileProcess>> {
  RUNNING_PROFILES.get_or_init(|| StdMutex::new(HashMap::new()))
}

fn now_ms() -> u64 {
  SystemTime::now()
    .duration_since(UNIX_EPOCH)
    .map(|d| d.as_millis() as u64)
    .unwrap_or(0)
}

fn kernel_download_spec() -> (&'static str, &'static str) {
  #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
  {
    (
      "https://github.com/yushui2022/Moltskin-Browser/releases/download/chromium-kernels/moltskin-kernel-159.0.8154.113-macos-arm64-v120.tar.gz",
      "c32a324c186e2a45b2d44003f85758a59a424e1dad3a0f2258c2a342a2fde420",
    )
  }
  #[cfg(target_os = "linux")]
  {
    (
      "https://github.com/yushui2022/Moltskin-Browser/releases/download/chromium-kernels/moltskin-kernel-159.0.8154.113-linux-x64-v120.tar.gz",
      "6bf70bbc2387ac37ef25eae34334bde5d04e3f04b9f8fe8a5a156fa006abaf23",
    )
  }
  #[cfg(not(any(all(target_os = "macos", target_arch = "aarch64"), target_os = "linux")))]
  {
    (
      "https://github.com/yushui2022/Moltskin-Browser/releases/download/chromium-kernels/moltskin-kernel-159.0.8154.113-windows-x64-v120.zip",
      "18ca60b624756e1455c66652b6c91a06a709815c010d42b8b8d24e5cba412014",
    )
  }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FpBrowserProfileStatus {
  pub profile: SocialFingerprintProfile,
  pub running: bool,
  pub pid: Option<u32>,
  pub cdp_port: Option<u16>,
  pub started_at_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FpBrowserState {
  pub kernel_path: Option<String>,
  pub kernel_exists: bool,
  pub kernel_version: Option<String>,
  pub recommended_version: String,
  pub recommended_url: String,
  pub profiles: Vec<FpBrowserProfileStatus>,
}

fn cleanup_exited_processes() {
  if let Ok(mut map) = running_map().lock() {
    map.retain(|_, proc_info| matches!(proc_info.child.try_wait(), Ok(None)));
  }
}

pub fn get_running_cdp_port(profile_id: &str) -> Option<u16> {
  cleanup_exited_processes();
  running_map()
    .lock()
    .ok()
    .and_then(|map| map.get(profile_id).map(|p| p.cdp_port))
}

pub fn stop_all_global() {
  if let Ok(mut map) = running_map().lock() {
    for (_, mut proc_info) in map.drain() {
      let _ = proc_info.child.kill();
      let _ = proc_info.child.wait();
    }
  }
}

fn build_state(app: &AppHandle) -> FpBrowserState {
  cleanup_exited_processes();
  let store = load_store(app);
  let kernel_exists = store
    .fp_kernel_path
    .as_deref()
    .is_some_and(|p| Path::new(p).is_file());
  let (url, _) = kernel_download_spec();
  let running_snapshot: HashMap<String, (u32, u16, u64)> = running_map()
    .lock()
    .map(|m| {
      m.iter()
        .map(|(k, v)| (k.clone(), (v.child.id(), v.cdp_port, v.started_at_ms)))
        .collect()
    })
    .unwrap_or_default();

  let profiles = store
    .social_profiles
    .into_iter()
    .map(|profile| {
      let r = running_snapshot.get(&profile.id).copied();
      FpBrowserProfileStatus {
        profile,
        running: r.is_some(),
        pid: r.map(|x| x.0),
        cdp_port: r.map(|x| x.1),
        started_at_ms: r.map(|x| x.2),
      }
    })
    .collect();

  FpBrowserState {
    kernel_path: store.fp_kernel_path,
    kernel_exists,
    kernel_version: store.fp_kernel_version,
    recommended_version: format!("Chromium {MOLTSKIN_VERSION} (Moltskin v120)"),
    recommended_url: url.to_string(),
    profiles,
  }
}

fn find_kernel_executable(dir: &Path) -> Option<PathBuf> {
  let mut stack = vec![dir.to_path_buf()];
  let candidates: &[&str] = if cfg!(target_os = "windows") {
    &["chrome.exe", "moltskin.exe", "chromium.exe"]
  } else if cfg!(target_os = "macos") {
    &["Chromium", "Google Chrome", "Moltskin"]
  } else {
    &["chrome", "chromium", "moltskin"]
  };

  while let Some(cur) = stack.pop() {
    let Ok(entries) = std::fs::read_dir(&cur) else {
      continue;
    };
    for entry in entries.flatten() {
      let p = entry.path();
      if p.is_dir() {
        stack.push(p);
      } else if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
        if candidates.iter().any(|c| name.eq_ignore_ascii_case(c)) {
          return Some(p);
        }
      }
    }
  }
  None
}

#[tauri::command]
pub async fn get_fp_browser_state(app: AppHandle) -> Result<FpBrowserState, String> {
  Ok(build_state(&app))
}

#[tauri::command]
pub async fn save_fp_browser_kernel_path(
  app: AppHandle,
  path: String,
) -> Result<FpBrowserState, String> {
  let clean = path.trim().trim_matches('"').to_string();
  if clean.is_empty() {
    return Err("内核路径不能为空".to_string());
  }
  if !Path::new(&clean).is_file() {
    return Err(format!("找不到内核可执行文件：{clean}"));
  }
  let mut store = load_store(&app);
  store.fp_kernel_path = Some(clean);
  if store.fp_kernel_version.is_none() {
    store.fp_kernel_version = Some("custom".to_string());
  }
  save_store(&app, &store)?;
  Ok(build_state(&app))
}

#[tauri::command]
pub async fn pick_fp_browser_kernel_binary(app: AppHandle) -> Result<FpBrowserState, String> {
  use tauri_plugin_dialog::DialogExt;
  let picked = tokio::task::spawn_blocking(move || {
    let builder = app.dialog().file();
    #[cfg(target_os = "windows")]
    let builder = builder.add_filter("Browser Executable", &["exe"]);
    let path_opt = builder.blocking_pick_file();
    (app, path_opt)
  })
  .await
  .map_err(|e| format!("打开文件选择框失败: {e}"))?;

  let (app, path_opt) = picked;
  if let Some(fp) = path_opt {
    if let Ok(p) = fp.into_path() {
      let mut store = load_store(&app);
      store.fp_kernel_path = Some(p.to_string_lossy().to_string());
      store.fp_kernel_version = Some("custom".to_string());
      save_store(&app, &store)?;
    }
  }
  Ok(build_state(&app))
}

#[tauri::command]
pub async fn download_fp_browser_kernel(app: AppHandle) -> Result<FpBrowserState, String> {
  let (url, expected_sha256) = kernel_download_spec();
  let app_dir = app
    .path()
    .app_data_dir()
    .map_err(|e| format!("获取应用数据目录失败: {e}"))?;
  let kernels_root = app_dir.join("fp-kernels");
  let target_dir = kernels_root.join(format!("moltskin-{MOLTSKIN_VERSION}"));
  std::fs::create_dir_all(&target_dir).map_err(|e| format!("创建内核目录失败: {e}"))?;

  let archive_name = if url.ends_with(".zip") {
    "kernel.zip"
  } else {
    "kernel.tar.gz"
  };
  let archive_path = kernels_root.join(archive_name);

  let client = crate::platform::new_reqwest_client_builder()
    .timeout(std::time::Duration::from_secs(600))
    .build()
    .map_err(|e| format!("初始化下载客户端失败: {e}"))?;

  let resp = client
    .get(url)
    .send()
    .await
    .map_err(|e| format!("下载 Moltskin 内核失败: {e}"))?;
  if !resp.status().is_success() {
    return Err(format!("下载 Moltskin 内核返回 HTTP {}", resp.status().as_u16()));
  }
  let bytes = resp
    .bytes()
    .await
    .map_err(|e| format!("读取内核安装包失败: {e}"))?;

  let mut hasher = Sha256::new();
  hasher.update(&bytes);
  let actual_hex = format!("{:x}", hasher.finalize());
  if !actual_hex.eq_ignore_ascii_case(expected_sha256) {
    return Err(format!(
      "Moltskin 内核 SHA-256 校验失败: 期望 {expected_sha256}, 实际 {actual_hex}"
    ));
  }

  std::fs::write(&archive_path, &bytes).map_err(|e| format!("保存内核压缩包失败: {e}"))?;

  let target_clone = target_dir.clone();
  let archive_clone = archive_path.clone();
  tokio::task::spawn_blocking(move || -> Result<(), String> {
    if archive_clone
      .extension()
      .and_then(|e| e.to_str())
      .is_some_and(|e| e.eq_ignore_ascii_case("zip"))
    {
      let f = std::fs::File::open(&archive_clone).map_err(|e| format!("打开 zip 失败: {e}"))?;
      let mut archive = zip::ZipArchive::new(f).map_err(|e| format!("解析 zip 失败: {e}"))?;
      for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| format!("读取 zip 条目失败: {e}"))?;
        let Some(rel) = entry.enclosed_name().map(|p| p.to_path_buf()) else {
          continue;
        };
        let out_path = target_clone.join(rel);
        if entry.is_dir() {
          std::fs::create_dir_all(&out_path).map_err(|e| format!("创建目录失败: {e}"))?;
        } else {
          if let Some(parent) = out_path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("创建父目录失败: {e}"))?;
          }
          let mut out_f = std::fs::File::create(&out_path).map_err(|e| format!("写出文件失败: {e}"))?;
          std::io::copy(&mut entry, &mut out_f).map_err(|e| format!("解压文件失败: {e}"))?;
        }
      }
    } else {
      let status = Command::new("tar")
        .arg("-xzf")
        .arg(&archive_clone)
        .arg("-C")
        .arg(&target_clone)
        .status()
        .map_err(|e| format!("调用 tar 解压失败: {e}"))?;
      if !status.success() {
        return Err("tar 解压内核包失败".to_string());
      }
    }
    let _ = std::fs::remove_file(&archive_clone);
    Ok(())
  })
  .await
  .map_err(|e| format!("解压任务失败: {e}"))??;

  let exe_path = find_kernel_executable(&target_dir)
    .ok_or_else(|| format!("已解压到 {}，但未找到浏览器可执行文件", target_dir.display()))?;

  let mut store = load_store(&app);
  store.fp_kernel_path = Some(exe_path.to_string_lossy().to_string());
  store.fp_kernel_version = Some(format!("{MOLTSKIN_VERSION} (v120)"));
  save_store(&app, &store)?;

  Ok(build_state(&app))
}

fn is_safe_profile_id(id: &str) -> bool {
  !id.is_empty()
    && id.len() <= 64
    && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn validate_cli_value(val: &str, field_name: &str, allow_spaces: bool) -> Result<(), String> {
  if val.len() > 512 {
    return Err(format!("{field_name} 过长"));
  }
  if val.starts_with('-') {
    return Err(format!("{field_name} 不能以 '-' 开头"));
  }
  for ch in val.chars() {
    if ch.is_control() || (!allow_spaces && ch.is_whitespace()) {
      return Err(format!("{field_name} 包含非法空白或控制字符"));
    }
  }
  Ok(())
}

fn validate_proxy_url(proxy: &str) -> Result<(), String> {
  validate_cli_value(proxy, "代理地址", false)?;
  let lower = proxy.to_ascii_lowercase();
  if !lower.starts_with("http://")
    && !lower.starts_with("https://")
    && !lower.starts_with("socks5://")
    && !lower.starts_with("socks4://")
    && !lower.starts_with("socks://")
  {
    return Err("代理地址仅支持 http://、https://、socks4:// 或 socks5:// 协议".to_string());
  }
  Ok(())
}

fn validate_screen_metrics(metrics: &str) -> Result<(), String> {
  validate_cli_value(metrics, "屏幕参数", false)?;
  if !metrics
    .bytes()
    .all(|b| b.is_ascii_digit() || b == b',' || b == b'.')
  {
    return Err("屏幕参数仅允许数字、逗号和小数点".to_string());
  }
  Ok(())
}

#[tauri::command]
pub async fn upsert_social_profile(
  app: AppHandle,
  profile: SocialFingerprintProfile,
) -> Result<FpBrowserState, String> {
  let mut store = load_store(&app);
  let mut next = profile;
  let trimmed_id = next.id.trim().to_string();
  if trimmed_id.is_empty() {
    next.id = format!("fp_{}", uuid::Uuid::new_v4().simple());
  } else if is_safe_profile_id(&trimmed_id) {
    next.id = trimmed_id;
  } else {
    return Err("环境 ID 仅允许字母、数字、下划线或连字符".to_string());
  }
  if next.name.trim().is_empty() {
    next.name = "新建指纹环境".to_string();
  }
  let now = now_ms();
  if next.created_at_ms == 0 {
    next.created_at_ms = now;
  }
  next.updated_at_ms = now;
  if let Some(pos) = store.social_profiles.iter().position(|p| p.id == next.id) {
    store.social_profiles[pos] = next;
  } else {
    store.social_profiles.push(next);
  }
  save_store(&app, &store)?;
  Ok(build_state(&app))
}

#[tauri::command]
pub async fn delete_social_profile(
  app: AppHandle,
  profile_id: String,
) -> Result<FpBrowserState, String> {
  let _ = stop_social_profile_internal(&profile_id);
  let mut store = load_store(&app);
  store.social_profiles.retain(|p| p.id != profile_id);
  save_store(&app, &store)?;
  Ok(build_state(&app))
}

fn allocate_ephemeral_port() -> Result<u16, String> {
  let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| format!("分配 CDP 端口失败: {e}"))?;
  let port = listener
    .local_addr()
    .map_err(|e| format!("读取 CDP 端口失败: {e}"))?
    .port();
  Ok(port)
}

fn stop_social_profile_internal(profile_id: &str) -> bool {
  if let Ok(mut map) = running_map().lock() {
    if let Some(mut proc_info) = map.remove(profile_id) {
      let _ = proc_info.child.kill();
      let _ = proc_info.child.wait();
      return true;
    }
  }
  false
}

#[tauri::command]
pub async fn stop_social_profile(
  app: AppHandle,
  profile_id: String,
) -> Result<FpBrowserState, String> {
  stop_social_profile_internal(&profile_id);
  Ok(build_state(&app))
}

#[tauri::command]
pub async fn stop_all_social_profiles(app: AppHandle) -> Result<FpBrowserState, String> {
  stop_all_global();
  Ok(build_state(&app))
}

#[tauri::command]
pub async fn launch_social_profile(
  app: AppHandle,
  profile_id: String,
) -> Result<FpBrowserState, String> {
  cleanup_exited_processes();
  if get_running_cdp_port(&profile_id).is_some() {
    return Ok(build_state(&app));
  }

  let store = load_store(&app);
  let kernel_path = store
    .fp_kernel_path
    .as_deref()
    .filter(|p| Path::new(p).is_file())
    .ok_or_else(|| "请先下载或指定 Moltskin / Chromium 浏览器内核路径".to_string())?
    .to_string();

  let profile = store
    .social_profiles
    .iter()
    .find(|p| p.id == profile_id)
    .cloned()
    .ok_or_else(|| "未找到目标指纹环境配置".to_string())?;

  if !is_safe_profile_id(&profile.id) {
    return Err("无效的环境 ID".to_string());
  }
  let profile_dir = app
    .path()
    .app_data_dir()
    .map_err(|e| format!("获取数据目录失败: {e}"))?
    .join("fp-profiles")
    .join(&profile.id);
  std::fs::create_dir_all(&profile_dir).map_err(|e| format!("创建 Profile 目录失败: {e}"))?;

  let cdp_port = allocate_ephemeral_port()?;
  let mut cmd = Command::new(&kernel_path);
  cmd.arg(format!("--user-data-dir={}", profile_dir.display()));
  cmd.arg(format!("--remote-debugging-port={cdp_port}"));
  cmd.arg("--no-first-run");
  cmd.arg("--no-default-browser-check");
  // Moltskin anti-detect flags (ignored safely by standard Chromium if custom kernel used)
  cmd.arg("--moltskin-hide-webdriver");
  cmd.arg("--moltskin-port-scan-protection=1");
  cmd.arg("--moltskin-brand=chrome");
  cmd.arg("--moltskin-brand-version=159.0.0.0");
  cmd.arg(format!("--moltskin-brand-full-version={MOLTSKIN_VERSION}"));
  cmd.arg("--moltskin-disable-local-font-access");

  if !profile.os_platform.trim().is_empty() {
    let os_trim = profile.os_platform.trim();
    validate_cli_value(os_trim, "系统平台", true)?;
    cmd.arg(format!("--moltskin-platform={os_trim}"));
    let font_os = if os_trim.to_ascii_lowercase().contains("mac") {
      "macos"
    } else if os_trim.to_ascii_lowercase().contains("linux") {
      "linux"
    } else {
      "windows"
    };
    cmd.arg(format!("--moltskin-font-filter={font_os}"));
  }
  if !profile.locale.trim().is_empty() {
    let locale_trim = profile.locale.trim();
    validate_cli_value(locale_trim, "语言区域", false)?;
    cmd.arg(format!("--moltskin-locale={locale_trim}"));
    cmd.arg(format!("--moltskin-speech-voices={locale_trim}"));
  }
  if !profile.screen_metrics.trim().is_empty() {
    let screen_trim = profile.screen_metrics.trim();
    validate_screen_metrics(screen_trim)?;
    cmd.arg(format!("--moltskin-screen-metrics={screen_trim}"));
  }
  if !profile.proxy_url.trim().is_empty() {
    let proxy_trim = profile.proxy_url.trim();
    validate_proxy_url(proxy_trim)?;
    cmd.arg(format!("--proxy-server={proxy_trim}"));
  }
  if !profile.entry_url.trim().is_empty() {
    let url_trim = profile.entry_url.trim();
    validate_cli_value(url_trim, "启动网址", false)?;
    if !url_trim.starts_with("http://") && !url_trim.starts_with("https://") {
      return Err("启动网址仅支持 http:// 或 https:// 协议".to_string());
    }
    cmd.arg("--");
    cmd.arg(url_trim);
  }

  cmd.stdin(Stdio::null());
  cmd.stdout(Stdio::null());
  cmd.stderr(Stdio::null());

  let child = cmd
    .spawn()
    .map_err(|e| format!("启动指纹浏览器失败: {e}"))?;

  if let Ok(mut map) = running_map().lock() {
    map.insert(
      profile.id,
      RunningProfileProcess {
        child,
        cdp_port,
        started_at_ms: now_ms(),
      },
    );
  }

  Ok(build_state(&app))
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn cli_value_and_proxy_validation() {
    assert!(validate_proxy_url("http://127.0.0.1:7890").is_ok());
    assert!(validate_proxy_url("socks5://user:pass@127.0.0.1:1080").is_ok());
    assert!(validate_proxy_url("--disable-web-security").is_err());
    assert!(validate_proxy_url("http://127.0.0.1:7890 --no-sandbox").is_err());
    assert!(validate_proxy_url("file:///etc/passwd").is_err());

    assert!(validate_screen_metrics("1920,1080,1920,1040,24,1.25").is_ok());
    assert!(validate_screen_metrics("1920,1080 --evil").is_err());
    assert!(validate_cli_value("Linux x86_64", "系统平台", true).is_ok());
    assert!(validate_cli_value("-bad", "系统平台", true).is_err());
    assert!(validate_cli_value("en-US\n--evil", "语言区域", false).is_err());
  }
}
