use super::*;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyRegionSummary {
  pub region: String,
  pub count: usize,
  pub timezone: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RegionAssignResult {
  pub assigned_count: usize,
  pub skipped_count: usize,
  pub timezone_aligned_count: usize,
  pub snapshot: ManagerSnapshot,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimezoneAlignResult {
  pub aligned_count: usize,
  pub snapshot: ManagerSnapshot,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopAiTarget {
  pub id: String,
  pub name: String,
  pub window_title: String,
  pub running: bool,
}

pub fn extract_proxy_region_and_timezone(node_name: &str) -> (&'static str, &'static str) {
  let raw = node_name.trim();
  let upper = raw.to_ascii_uppercase();
  let rules: &[(&[&str], &str, &str)] = &[
    (&["香港", "HONG KONG", "HONGKONG", " HK", "-HK", "_HK", "[HK", "🇭🇰"], "香港 (HK)", "Asia/Hong_Kong"),
    (&["台湾", "台灣", "TAIWAN", " TW", "-TW", "_TW", "[TW", "🇹🇼"], "台湾 (TW)", "Asia/Taipei"),
    (&["日本", "东京", "大阪", "JAPAN", "TOKYO", "OSAKA", " JP", "-JP", "_JP", "[JP", "🇯🇵"], "日本 (JP)", "Asia/Tokyo"),
    (&["新加坡", "狮城", "SINGAPORE", " SG", "-SG", "_SG", "[SG", "🇸🇬"], "新加坡 (SG)", "Asia/Singapore"),
    (&["美国", "洛杉矶", "硅谷", "圣何塞", "西雅图", "纽约", "芝加哥", "USA", "UNITED STATES", "AMERICA", " US", "-US", "_US", "[US", "🇺🇸"], "美国 (US)", "America/Los_Angeles"),
    (&["韩国", "首尔", "KOREA", "SEOUL", " KR", "-KR", "_KR", "[KR", "🇰🇷"], "韩国 (KR)", "Asia/Seoul"),
    (&["英国", "伦敦", " UK", "-UK", "_UK", "[UK", "LONDON", "BRITAIN", " GB", "-GB", "_GB", "[GB", "🇬🇧"], "英国 (UK)", "Europe/London"),
    (&["德国", "法兰克福", "GERMANY", "FRANKFURT", " DE", "-DE", "_DE", "🇩🇪"], "德国 (DE)", "Europe/Berlin"),
    (&["法国", "巴黎", "FRANCE", "PARIS", " FR", "-FR", "🇫🇷"], "法国 (FR)", "Europe/Paris"),
    (&["荷兰", "阿姆斯特丹", "NETHERLANDS", "AMSTERDAM", " NL", "-NL", "🇳🇱"], "荷兰 (NL)", "Europe/Amsterdam"),
    (&["加拿大", "多伦多", "温哥华", "CANADA", "TORONTO", " CA", "-CA", "🇨🇦"], "加拿大 (CA)", "America/Toronto"),
    (&["澳大利亚", "澳洲", "悉尼", "AUSTRALIA", "SYDNEY", " AU", "-AU", "🇦🇺"], "澳洲 (AU)", "Australia/Sydney"),
    (&["印度", "孟买", "INDIA", "MUMBAI", " IN", "-IN", "🇮🇳"], "印度 (IN)", "Asia/Kolkata"),
    (&["土耳其", "TURKEY", "ISTANBUL", " TR", "-TR", "🇹🇷"], "土耳其 (TR)", "Europe/Istanbul"),
    (&["俄罗斯", "莫斯科", "RUSSIA", "MOSCOW", " RU", "-RU", "🇷🇺"], "俄罗斯 (RU)", "Europe/Moscow"),
    (&["泰国", "曼谷", "THAILAND", "BANGKOK", " TH", "-TH", "🇹🇭"], "泰国 (TH)", "Asia/Bangkok"),
    (&["马来西亚", "吉隆坡", "MALAYSIA", " MY", "-MY", "🇲🇾"], "马来 (MY)", "Asia/Kuala_Lumpur"),
    (&["越南", "VIETNAM", " VN", "-VN", "🇻🇳"], "越南 (VN)", "Asia/Ho_Chi_Minh"),
    (&["菲律宾", "PHILIPPINES", " PH", "-PH", "🇵🇭"], "菲律宾 (PH)", "Asia/Manila"),
    (&["巴西", "BRAZIL", " BR", "-BR", "🇧🇷"], "巴西 (BR)", "America/Sao_Paulo"),
  ];
  for (keywords, label, tz) in rules {
    if keywords.iter().any(|kw| raw.contains(kw) || upper.contains(kw)) {
      return (label, tz);
    }
  }
  ("其他", "UTC")
}

/// Deterministic per-account Canvas / WebGL / Audio fingerprint noise + optional WebRTC leak guard.
#[cfg(desktop)]
pub fn build_account_fingerprint_guard_js(account_uuid: &str, block_webrtc: bool) -> String {
  let seed: u32 = account_uuid
    .bytes()
    .fold(2166136261u32, |acc, b| acc.wrapping_mul(16777619) ^ (b as u32));
  let webrtc_flag = if block_webrtc { "true" } else { "false" };
  format!(
    r#"(() => {{
  try {{
    if (window.__maamFpGuardInstalled) return;
    window.__maamFpGuardInstalled = true;
    const SEED = {seed} >>> 0;
    const BLOCK_WEBRTC = {webrtc_flag};
    const noiseDelta = ((SEED % 3) + 1) * ((SEED & 1) ? 1 : -1);

    // 1. Canvas 2D deterministic micro-noise
    if (typeof HTMLCanvasElement !== 'undefined' && HTMLCanvasElement.prototype) {{
      const origToDataURL = HTMLCanvasElement.prototype.toDataURL;
      HTMLCanvasElement.prototype.toDataURL = function() {{
        try {{
          const ctx = this.getContext && this.getContext('2d');
          if (ctx && this.width > 0 && this.height > 0 && this.width <= 512 && this.height <= 512) {{
            const img = ctx.getImageData(0, 0, 1, 1);
            if (img && img.data && img.data.length >= 4) {{
              img.data[0] = (img.data[0] + noiseDelta + 256) & 255;
              ctx.putImageData(img, 0, 0);
            }}
          }}
        }} catch (_) {{}}
        return origToDataURL.apply(this, arguments);
      }};
    }}

    // 2. WebGL vendor/renderer subtle consistency
    const patchWebGL = (proto) => {{
      if (!proto || !proto.getParameter) return;
      const origGetParam = proto.getParameter;
      proto.getParameter = function(param) {{
        const val = origGetParam.apply(this, arguments);
        if (param === 37445 && typeof val === 'string' && !val.trim()) return 'Google Inc. (ANGLE)';
        return val;
      }};
    }};
    if (typeof WebGLRenderingContext !== 'undefined') patchWebGL(WebGLRenderingContext.prototype);
    if (typeof WebGL2RenderingContext !== 'undefined') patchWebGL(WebGL2RenderingContext.prototype);

    // 3. AudioBuffer deterministic micro-noise
    if (typeof AudioBuffer !== 'undefined' && AudioBuffer.prototype && AudioBuffer.prototype.getChannelData) {{
      const origGetChannelData = AudioBuffer.prototype.getChannelData;
      AudioBuffer.prototype.getChannelData = function() {{
        const data = origGetChannelData.apply(this, arguments);
        try {{
          if (data && data.length > 0 && !data.__maamNoised) {{
            data[0] = data[0] + (SEED % 97) * 1e-7;
            Object.defineProperty(data, '__maamNoised', {{ value: true, enumerable: false }});
          }}
        }} catch (_) {{}}
        return data;
      }};
    }}

    // 4. WebRTC real-IP leak guard (force relay / strip host ICE candidates)
    if (BLOCK_WEBRTC && typeof window.RTCPeerConnection === 'function') {{
      const OrigRTC = window.RTCPeerConnection;
      const WrappedRTC = function(config, constraints) {{
        const safeConfig = Object.assign({{}}, config || {{}}, {{ iceTransportPolicy: 'relay' }});
        return new OrigRTC(safeConfig, constraints);
      }};
      WrappedRTC.prototype = OrigRTC.prototype;
      Object.setPrototypeOf(WrappedRTC, OrigRTC);
      window.RTCPeerConnection = WrappedRTC;
      if (typeof window.webkitRTCPeerConnection === 'function') {{
        window.webkitRTCPeerConnection = WrappedRTC;
      }}
    }}
  }} catch (_) {{}}
}})();"#
  )
}

#[cfg(windows)]
fn enumerate_desktop_ai_windows() -> Vec<DesktopAiTarget> {
  use windows::core::BOOL;
  use windows::Win32::Foundation::{HWND, LPARAM};
  use windows::Win32::UI::WindowsAndMessaging::{EnumWindows, GetWindowTextW, IsWindowVisible};

  let known: &[(&str, &str, &[&str])] = &[
    ("antigravity", "Antigravity IDE", &["Antigravity"]),
    ("cursor", "Cursor", &["Cursor"]),
    ("claude", "Claude Desktop", &["Claude"]),
    ("chatgpt", "ChatGPT Desktop", &["ChatGPT"]),
    ("vscode", "VS Code", &["Visual Studio Code"]),
    ("windsurf", "Windsurf", &["Windsurf"]),
    ("workbuddy", "WorkBuddy AI", &["WorkBuddy"]),
  ];

  let mut titles: Vec<String> = Vec::new();
  unsafe extern "system" fn enum_cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
    if IsWindowVisible(hwnd).as_bool() {
      let mut buf = [0u16; 256];
      let len = GetWindowTextW(hwnd, &mut buf);
      if len > 0 {
        let title = String::from_utf16_lossy(&buf[..len as usize]);
        let list = &mut *(lparam.0 as *mut Vec<String>);
        list.push(title);
      }
    }
    BOOL(1)
  }
  unsafe {
    let _ = EnumWindows(Some(enum_cb), LPARAM(&mut titles as *mut Vec<String> as isize));
  }

  known
    .iter()
    .map(|(id, name, patterns)| {
      let matched = titles
        .iter()
        .find(|t| patterns.iter().any(|p| t.to_ascii_lowercase().contains(&p.to_ascii_lowercase())))
        .cloned();
      DesktopAiTarget {
        id: (*id).to_string(),
        name: (*name).to_string(),
        window_title: matched.clone().unwrap_or_default(),
        running: matched.is_some(),
      }
    })
    .collect()
}

#[cfg(windows)]
fn focus_desktop_ai_window_by_id(app_id: &str) -> Option<String> {
  use windows::core::BOOL;
  use windows::Win32::Foundation::{HWND, LPARAM};
  use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetWindowTextW, IsWindowVisible, SetForegroundWindow, ShowWindow, SW_RESTORE,
  };

  let Some(needle) = (match app_id.trim().to_ascii_lowercase().as_str() {
    "antigravity" => Some("antigravity"),
    "cursor" => Some("cursor"),
    "claude" => Some("claude"),
    "chatgpt" => Some("chatgpt"),
    "vscode" => Some("visual studio code"),
    "windsurf" => Some("windsurf"),
    "workbuddy" => Some("workbuddy"),
    _ => None,
  }) else {
    return None;
  };
  let needle = needle.to_string();

  struct SearchCtx {
    needle: String,
    found: Option<(HWND, String)>,
  }
  let mut ctx = SearchCtx {
    needle,
    found: None,
  };

  unsafe extern "system" fn enum_cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let ctx = &mut *(lparam.0 as *mut SearchCtx);
    if ctx.found.is_some() {
      return BOOL(0);
    }
    if IsWindowVisible(hwnd).as_bool() {
      let mut buf = [0u16; 256];
      let len = GetWindowTextW(hwnd, &mut buf);
      if len > 0 {
        let title = String::from_utf16_lossy(&buf[..len as usize]);
        if title.to_ascii_lowercase().contains(&ctx.needle) {
          ctx.found = Some((hwnd, title));
          return BOOL(0);
        }
      }
    }
    BOOL(1)
  }

  unsafe {
    let _ = EnumWindows(Some(enum_cb), LPARAM(&mut ctx as *mut SearchCtx as isize));
    if let Some((hwnd, title)) = ctx.found {
      let _ = ShowWindow(hwnd, SW_RESTORE);
      let _ = SetForegroundWindow(hwnd);
      return Some(title);
    }
  }
  None
}

impl SessionManager {
  pub async fn list_proxy_pool_regions(
    &self,
    pool_id: String,
  ) -> Result<Vec<ProxyRegionSummary>, String> {
    let locked = self.inner.lock().await;
    let pool = locked
      .store
      .proxy_pools
      .iter()
      .find(|p| p.id == pool_id)
      .ok_or_else(|| "未找到对应的代理池".to_string())?;
    let mut map: HashMap<String, (usize, String)> = HashMap::new();
    for node in &pool.subscription_nodes {
      if !node.enabled {
        continue;
      }
      let (region, tz) = extract_proxy_region_and_timezone(&node.name);
      let entry = map
        .entry(region.to_string())
        .or_insert_with(|| (0, tz.to_string()));
      entry.0 += 1;
    }
    let mut out: Vec<ProxyRegionSummary> = map
      .into_iter()
      .map(|(region, (count, timezone))| ProxyRegionSummary {
        region,
        count,
        timezone,
      })
      .collect();
    out.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.region.cmp(&b.region)));
    Ok(out)
  }

  pub async fn assign_proxy_pool_by_regions(
    &self,
    app: &AppHandle,
    pool_id: String,
    provider_id: String,
    regions: Vec<String>,
    only_unassigned: bool,
    align_timezone: bool,
  ) -> Result<RegionAssignResult, String> {
    let pid = ProviderId::parse(&provider_id).ok_or_else(|| "无效的平台标识".to_string())?;
    let mut locked = self.inner.lock().await;
    let pool = locked
      .store
      .proxy_pools
      .iter()
      .find(|p| p.id == pool_id)
      .cloned()
      .ok_or_else(|| "未找到对应的代理池".to_string())?;

    let region_set: HashSet<String> = regions
      .into_iter()
      .map(|r| r.trim().to_string())
      .filter(|r| !r.is_empty())
      .collect();

    let matching_nodes: Vec<(String, String)> = pool
      .subscription_nodes
      .iter()
      .filter(|n| n.enabled)
      .filter_map(|n| {
        let (reg, tz) = extract_proxy_region_and_timezone(&n.name);
        if region_set.is_empty() || region_set.contains(reg) {
          Some((n.id.clone(), tz.to_string()))
        } else {
          None
        }
      })
      .collect();

    if matching_nodes.is_empty() {
      return Err("所选地区下没有可用的启用代理节点".to_string());
    }

    let mut assigned_count = 0usize;
    let mut skipped_count = 0usize;
    let mut timezone_aligned_count = 0usize;

    for acc in &mut locked.store.accounts {
      if acc.provider_id != pid {
        continue;
      }
      let already_has_proxy = acc.proxy_pool_id.is_some()
        || acc.proxy_url.as_deref().is_some_and(|u| !u.trim().is_empty());
      if only_unassigned && already_has_proxy {
        skipped_count += 1;
        continue;
      }
      let (node_id, tz) = &matching_nodes[assigned_count % matching_nodes.len()];
      acc.proxy_pool_id = Some(pool.id.clone());
      acc.proxy_pool_node_id = Some(node_id.clone());
      acc.proxy_url = None;
      assigned_count += 1;
      if align_timezone && tz != "UTC" {
        acc.timezone = Some(tz.clone());
        timezone_aligned_count += 1;
      }
    }

    locked.persist_metadata()?;
    self.mark_store_dirty();
    let snapshot = Self::snapshot_from_locked(&locked);
    drop(locked);
    self.emit_snapshot(app, &snapshot);

    Ok(RegionAssignResult {
      assigned_count,
      skipped_count,
      timezone_aligned_count,
      snapshot,
    })
  }

  pub async fn align_account_timezones_from_proxies(
    &self,
    app: &AppHandle,
    provider_id: Option<String>,
  ) -> Result<TimezoneAlignResult, String> {
    let filter_pid = match provider_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
      Some(raw) => Some(ProviderId::parse(raw).ok_or_else(|| "无效的平台标识".to_string())?),
      None => None,
    };

    let mut locked = self.inner.lock().await;
    let pools = locked.store.proxy_pools.clone();
    let mut aligned_count = 0usize;

    for acc in &mut locked.store.accounts {
      if let Some(ref pid) = filter_pid {
        if &acc.provider_id != pid {
          continue;
        }
      }
      let Some(ref pool_id) = acc.proxy_pool_id else {
        continue;
      };
      let Some(pool) = pools.iter().find(|p| &p.id == pool_id) else {
        continue;
      };
      let node_tz = acc
        .proxy_pool_node_id
        .as_deref()
        .and_then(|nid| pool.subscription_nodes.iter().find(|n| n.id == nid))
        .map(|n| extract_proxy_region_and_timezone(&n.name).1)
        .filter(|tz| *tz != "UTC")
        .map(ToString::to_string)
        .or_else(|| pool.timezone.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(ToString::to_string));

      if let Some(tz) = node_tz {
        if acc.timezone.as_deref() != Some(tz.as_str()) {
          acc.timezone = Some(tz);
          aligned_count += 1;
        }
      }
    }

    if aligned_count > 0 {
      locked.persist_metadata()?;
      self.mark_store_dirty();
    }
    let snapshot = Self::snapshot_from_locked(&locked);
    drop(locked);
    self.emit_snapshot(app, &snapshot);

    Ok(TimezoneAlignResult {
      aligned_count,
      snapshot,
    })
  }

  pub async fn update_aihub_guard_settings(
    &self,
    app: &AppHandle,
    shared_ip_warning_enabled: Option<bool>,
    shared_ip_warning_threshold: Option<u8>,
    fingerprint_guard_enabled: Option<bool>,
    webrtc_leak_guard_enabled: Option<bool>,
  ) -> Result<ManagerSnapshot, String> {
    let mut locked = self.inner.lock().await;
    if let Some(v) = shared_ip_warning_enabled {
      locked.store.settings.shared_ip_warning_enabled = v;
    }
    if let Some(v) = shared_ip_warning_threshold {
      locked.store.settings.shared_ip_warning_threshold = v.clamp(2, 50);
    }
    if let Some(v) = fingerprint_guard_enabled {
      locked.store.settings.fingerprint_guard_enabled = v;
    }
    if let Some(v) = webrtc_leak_guard_enabled {
      locked.store.settings.webrtc_leak_guard_enabled = v;
    }
    locked.persist_metadata()?;
    self.mark_store_dirty();
    let snapshot = Self::snapshot_from_locked(&locked);
    drop(locked);
    self.emit_snapshot(app, &snapshot);
    Ok(snapshot)
  }

  #[cfg(desktop)]
  pub async fn open_detached_tool_window(
    &self,
    app: &AppHandle,
    view: String,
    group_id: Option<String>,
    title: Option<String>,
  ) -> Result<String, String> {
    let safe_view: String = view
      .chars()
      .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
      .take(32)
      .collect();
    if safe_view.is_empty() {
      return Err("无效的独立窗口视图标识".to_string());
    }
    let safe_gid: Option<String> = group_id
      .as_deref()
      .map(str::trim)
      .map(|s| {
        s.chars()
          .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
          .take(64)
          .collect::<String>()
      })
      .filter(|s| !s.is_empty());
    let label = match safe_gid.as_deref() {
      Some(gid) => format!("detached-{safe_view}-{}", &gid[..gid.len().min(12)]),
      None => format!("detached-{safe_view}"),
    };
    if let Some(existing) = app.get_webview_window(&label) {
      let _ = existing.unminimize();
      let _ = existing.show();
      let _ = existing.set_focus();
      return Ok(label);
    }

    let url_str = match safe_gid.as_deref() {
      Some(gid) => format!("index.html?detached={safe_view}&groupId={gid}"),
      None => format!("index.html?detached={safe_view}"),
    };
    let win_title = title
      .as_deref()
      .map(str::trim)
      .filter(|s| !s.is_empty())
      .unwrap_or("叠号 · 独立工作台");

    tauri::WebviewWindowBuilder::new(app, &label, tauri::WebviewUrl::App(url_str.into()))
      .title(win_title)
      .inner_size(1160.0, 780.0)
      .min_inner_size(760.0, 520.0)
      .resizable(true)
      .build()
      .map_err(|e| format!("创建独立窗口失败: {e}"))?;

    Ok(label)
  }

  #[cfg(not(desktop))]
  pub async fn open_detached_tool_window(
    &self,
    _app: &AppHandle,
    _view: String,
    _group_id: Option<String>,
    _title: Option<String>,
  ) -> Result<String, String> {
    Err("独立副屏窗口仅支持桌面端".to_string())
  }

  pub fn list_desktop_ai_targets() -> Vec<DesktopAiTarget> {
    #[cfg(windows)]
    {
      enumerate_desktop_ai_windows()
    }
    #[cfg(not(windows))]
    {
      Vec::new()
    }
  }

  pub fn send_text_to_desktop_ai(app_id: String, text: String) -> Result<String, String> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
      return Err("发送内容不能为空".to_string());
    }
    #[cfg(desktop)]
    {
      let mut cb = arboard::Clipboard::new()
        .map_err(|e| format!("访问系统剪贴板失败: {e}"))?;
      cb.set_text(trimmed.to_string())
        .map_err(|e| format!("写入剪贴板失败: {e}"))?;
    }
    #[cfg(windows)]
    {
      if let Some(title) = focus_desktop_ai_window_by_id(&app_id) {
        return Ok(format!("已复制内容并置顶窗口「{title}」，按 Ctrl+V 即可粘贴"));
      }
      Ok("内容已写入剪贴板（未检测到运行中的目标桌面窗口，请手动打开后按 Ctrl+V）".to_string())
    }
    #[cfg(not(windows))]
    {
      let _ = app_id;
      Ok("内容已写入剪贴板，请切到目标桌面 AI 按 Cmd/Ctrl+V 粘贴".to_string())
    }
  }
}

#[cfg(test)]
mod region_tests {
  use super::*;

  #[test]
  fn uk_keyword_does_not_match_fukuoka_but_matches_bracketed_uk() {
    let (label_fk, _) = extract_proxy_region_and_timezone("Fukuoka-01");
    assert_ne!(label_fk, "英国 (UK)");
    let (label_uk, tz) = extract_proxy_region_and_timezone("[UK]London-02");
    assert_eq!(label_uk, "英国 (UK)");
    assert_eq!(tz, "Europe/London");
  }

  #[cfg(windows)]
  #[test]
  fn desktop_ai_focus_rejects_unknown_or_empty_app_id() {
    assert!(focus_desktop_ai_window_by_id("").is_none());
    assert!(focus_desktop_ai_window_by_id("not-a-known-app").is_none());
  }
}
