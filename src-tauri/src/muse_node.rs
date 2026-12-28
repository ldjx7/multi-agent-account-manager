//! Native Muse Windows PC Node RPC client & local computer-use executor (Route A).
//!
//! Mirrors the official Windows Store Muse app (`Muse.Core.dll` / `Muse.Automation.dll`):
//! - Reuses `protocol_muse::MuseNoiseConn` over `wss://hatch.metaaivm.com/v1/noise` (`SERVICE_DAEMON = 0`).
//! - Opens event stream via `POST /chat/subscribe`.
//! - Registers PC computer-use capabilities via `POST /client/register-capabilities`.
//! - Reports foreground/active state via `POST /client/runtime-state`.
//! - Receives server-pushed `client.invoke` events on the subscribe stream.
//! - Executes `computer.session`, `computer.observe`, `screen.snap`, and `computer.control` locally.
//! - Submits results (including JPEG screenshot attachments) via `POST /client/invoke-result`.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::watch;
use uuid::Uuid;

use crate::protocol_client::{build_protocol_http_client, ProtocolOutcome};
use crate::protocol_muse::{
  connect_muse_noise_with_app_id, muse_gateway_auth_token, MuseNoiseConn, MuseReadErr,
  MuseStreamEvent, SERVICE_DAEMON, SERVICE_SENTINEL,
};

pub const MUSE_WIN_APP_ID: &str = "1831149514895559";
/// 与官方 Muse 7.19 桌面端上报的版本保持一致（`7.19.0.0+b623a8f85635` 的前缀）。
pub const MUSE_NODE_VERSION: &str = "7.19.0.0";
const HEARTBEAT_INTERVAL: Duration = Duration::from_secs(30);
const MAX_OBSERVATIONS_CACHED: usize = 32;
/// `client.runtime_state` 的 7.19 路由（Web 客户端路由表）。
const RUNTIME_STATE_PATH_V719: &str = "/api/client/runtime-state";
/// 原生 `Muse.Core.dll` `SERVICE_DAEMON` 使用的 `client.runtime_state` 路由。
const RUNTIME_STATE_PATH_LEGACY: &str = "/client/runtime-state";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MuseNodeStatus {
  pub running: bool,
  pub account_uuid: Option<String>,
  pub account_name: Option<String>,
  pub node_id: String,
  pub display_name: String,
  pub phase: String,
  pub connected: bool,
  pub registered: bool,
  pub registered_commands: Vec<String>,
  pub rejected_ids: Vec<String>,
  pub active_session_id: Option<String>,
  pub selected_window_title: Option<String>,
  pub invoke_count: u64,
  pub last_invoke_command: Option<String>,
  pub last_invoke_at: Option<u64>,
  pub last_error: Option<String>,
  /// 最近一次收到的 `service.notice` 事件代码（7.19 新增的服务端通知）。
  pub service_notice: Option<String>,
}

#[derive(Debug, Clone)]
pub struct NodeInvokeRequest {
  pub invoke_id: String,
  pub command_id: String,
  pub params: Value,
  pub timeout_ms: Option<u64>,
  /// 7.19 `client.invoke` 携带的设备审批绑定（`device_approval_binding`）：
  /// `{bindingEnabled, reservation_id, ...}`；存在时须先经 `/nodes/device-approval` 开卡并等用户决定。
  pub approval_binding: Option<Value>,
}

#[derive(Debug, Clone, Serialize)]
pub struct NodeInvokeFile {
  pub data_base64: String,
  pub mime_type: String,
  pub name: String,
}

#[derive(Debug, Clone)]
pub enum NodeInvokeOutcome {
  Ok {
    payload: Value,
    files: Vec<NodeInvokeFile>,
  },
  Err {
    code: String,
    message: String,
  },
}

#[derive(Debug, Clone, Serialize)]
pub struct WindowInfo {
  pub window_id: String,
  pub title: String,
  pub app: String,
  pub pid: u32,
  pub x: i32,
  pub y: i32,
  pub width: u32,
  pub height: u32,
  pub is_focused: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct UiElementInfo {
  pub number: usize,
  pub name: String,
  pub role: String,
  pub automation_id: String,
  pub x: i32,
  pub y: i32,
  pub width: u32,
  pub height: u32,
  pub norm_center: [i32; 2],
  pub is_enabled: bool,
  pub is_interactive: bool,
  /// 控件当前值（密码框永远为空，对齐官方"密码框不显示值"）。
  #[serde(default)]
  pub value: String,
  /// 控件状态列表（如 `enabled` / `disabled`）。
  #[serde(default)]
  pub states: Vec<String>,
}

#[derive(Debug, Clone)]
struct ObservationRecord {
  window: Option<WindowInfo>,
  elements: Vec<UiElementInfo>,
  created_at: Instant,
}

#[derive(Debug, Clone)]
struct ActionEvidence {
  observation_id: String,
  window: Option<WindowInfo>,
  elements: Vec<UiElementInfo>,
  changes: Option<Value>,
  created_at: Instant,
}

#[derive(Debug, Clone)]
struct TrashedRecord {
  original_path: String,
  index_path: std::path::PathBuf,
  data_path: std::path::PathBuf,
  trashed_at: Instant,
}

/// 7.19 官方：无电脑命令 5 分钟后会话自动结束。
const SESSION_IDLE_TIMEOUT: Duration = Duration::from_secs(300);
/// 观测记录有效期（官方：新观测/窗口移动关闭/会话结束会使旧 observation_id 失效）。
const OBSERVATION_TTL: Duration = Duration::from_secs(180);
/// 动作回执证据（`mode=retained`）保留 2 分钟。
const EVIDENCE_TTL: Duration = Duration::from_secs(120);
const MAX_ACTION_EVIDENCE: usize = 32;

#[derive(Debug, Default)]
struct NodeSessionState {
  session_id: Option<String>,
  session_task: Option<String>,
  session_started_at: Option<Instant>,
  last_activity_at: Option<Instant>,
  selected_window: Option<WindowInfo>,
  observations: HashMap<String, ObservationRecord>,
  observation_order: Vec<String>,
  last_observation_by_window: HashMap<String, String>,
  action_evidence: HashMap<String, ActionEvidence>,
  action_evidence_order: Vec<String>,
  trashed_items: Vec<TrashedRecord>,
  clipboard_backup: Option<String>,
}

impl NodeSessionState {
  fn ensure_session(&mut self) -> String {
    let existing = self.session_id.clone();
    if let Some(sid) = existing {
      self.touch_activity();
      return sid;
    }
    let sid = format!("cc-{}", &Uuid::new_v4().simple().to_string()[..12]);
    self.session_id = Some(sid.clone());
    self.session_started_at = Some(Instant::now());
    self.last_activity_at = Some(Instant::now());
    sid
  }

  fn start_session(&mut self, task: Option<&str>) -> String {
    let sid = self.ensure_session();
    if let Some(t) = task.map(str::trim).filter(|s| !s.is_empty()) {
      self.session_task = Some(t.chars().take(200).collect());
    }
    sid
  }

  fn touch_activity(&mut self) {
    self.last_activity_at = Some(Instant::now());
  }

  /// 会话在 5 分钟没有任何电脑命令后自动结束。
  fn expire_session_if_idle(&mut self) {
    if self.session_id.is_none() {
      return;
    }
    if let Some(last) = self.last_activity_at {
      if last.elapsed() > SESSION_IDLE_TIMEOUT {
        self.end_session();
      }
    }
  }

  fn end_session(&mut self) {
    self.session_id = None;
    self.session_task = None;
    self.session_started_at = None;
    self.last_activity_at = None;
    self.selected_window = None;
    self.observations.clear();
    self.observation_order.clear();
    self.last_observation_by_window.clear();
    self.action_evidence.clear();
    self.action_evidence_order.clear();
  }

  fn active_session(&self) -> Option<String> {
    if self.session_id.is_some()
      && self
        .last_activity_at
        .map(|t| t.elapsed() <= SESSION_IDLE_TIMEOUT)
        .unwrap_or(false)
    {
      self.session_id.clone()
    } else {
      None
    }
  }

  fn record_observation(
    &mut self,
    window: Option<WindowInfo>,
    elements: Vec<UiElementInfo>,
  ) -> String {
    let obs_id = format!("obs-{}", &Uuid::new_v4().simple().to_string()[..12]);
    if let Some(ref w) = window {
      self
        .last_observation_by_window
        .insert(w.window_id.clone(), obs_id.clone());
    }
    self.observations.insert(
      obs_id.clone(),
      ObservationRecord {
        window,
        elements,
        created_at: Instant::now(),
      },
    );
    self.observation_order.push(obs_id.clone());
    while self.observation_order.len() > MAX_OBSERVATIONS_CACHED {
      let oldest = self.observation_order.remove(0);
      self.observations.remove(&oldest);
    }
    obs_id
  }

  fn resolve_target_window(&self, observation_id: Option<&str>) -> Option<WindowInfo> {
    if let Some(oid) = observation_id.map(str::trim).filter(|s| !s.is_empty()) {
      if let Some(rec) = self.observations.get(oid) {
        if rec.created_at.elapsed() < OBSERVATION_TTL {
          if let Some(ref w) = rec.window {
            return Some(w.clone());
          }
        }
      }
    }
    self.selected_window.clone()
  }

  fn resolve_observation_elements(&self, observation_id: Option<&str>) -> Vec<UiElementInfo> {
    if let Some(oid) = observation_id.map(str::trim).filter(|s| !s.is_empty()) {
      if let Some(rec) = self.observations.get(oid) {
        if rec.created_at.elapsed() < OBSERVATION_TTL {
          return rec.elements.clone();
        }
      }
    }
    for oid in self.observation_order.iter().rev() {
      if let Some(rec) = self.observations.get(oid) {
        if !rec.elements.is_empty() && rec.created_at.elapsed() < OBSERVATION_TTL {
          return rec.elements.clone();
        }
      }
    }
    vec![]
  }

  fn observation_fresh(&self, observation_id: &str) -> Option<&ObservationRecord> {
    self
      .observations
      .get(observation_id.trim())
      .filter(|r| r.created_at.elapsed() < OBSERVATION_TTL)
  }

  fn last_observation_for_window(&self, window_id: &str) -> Option<&ObservationRecord> {
    let oid = self.last_observation_by_window.get(window_id)?;
    self
      .observations
      .get(oid)
      .filter(|r| r.created_at.elapsed() < OBSERVATION_TTL)
  }

  fn record_action_evidence(
    &mut self,
    observation_id: &str,
    window: Option<WindowInfo>,
    elements: Vec<UiElementInfo>,
    changes: Option<Value>,
  ) -> String {
    let aid = format!("act-{}", &Uuid::new_v4().simple().to_string()[..12]);
    self.action_evidence.insert(
      aid.clone(),
      ActionEvidence {
        observation_id: observation_id.to_string(),
        window,
        elements,
        changes,
        created_at: Instant::now(),
      },
    );
    self.action_evidence_order.push(aid.clone());
    while self.action_evidence_order.len() > MAX_ACTION_EVIDENCE {
      let oldest = self.action_evidence_order.remove(0);
      self.action_evidence.remove(&oldest);
    }
    aid
  }

  fn get_action_evidence(&self, action_id: &str) -> Option<&ActionEvidence> {
    self
      .action_evidence
      .get(action_id.trim())
      .filter(|e| e.created_at.elapsed() < EVIDENCE_TTL)
  }
}


fn now_unix_secs() -> u64 {
  SystemTime::now()
    .duration_since(UNIX_EPOCH)
    .map(|d| d.as_secs())
    .unwrap_or(0)
}

pub fn default_display_name() -> String {
  std::env::var("COMPUTERNAME")
    .or_else(|_| std::env::var("HOSTNAME"))
    .ok()
    .map(|s| s.trim().to_string())
    .filter(|s| !s.is_empty())
    .unwrap_or_else(|| "Windows-PC".to_string())
}

pub fn stable_node_id(account_uuid: &str) -> String {
  use sha2::{Digest, Sha256};
  let host = default_display_name();
  let mut hasher = Sha256::new();
  hasher.update(b"maam-muse-node-v1:");
  hasher.update(host.as_bytes());
  hasher.update(b":");
  hasher.update(account_uuid.as_bytes());
  let digest = hasher.finalize();
  let mut hex = String::with_capacity(24);
  for b in &digest[..12] {
    hex.push_str(&format!("{b:02x}"));
  }
  format!("win-{hex}")
}

const ARG_TYPE_STRING: i32 = 1;
const ARG_TYPE_INTEGER: i32 = 2;
#[allow(dead_code)]
const ARG_TYPE_NUMBER: i32 = 3;
const ARG_TYPE_BOOLEAN: i32 = 4;
#[allow(dead_code)]
const ARG_TYPE_OBJECT: i32 = 5;
const ARG_TYPE_ARRAY: i32 = 6;

/// Build the exact `POST /client/register-capabilities` JSON payload matching `Muse.Core.Node.NodeProtocol::BaseRegisterParams`.
pub fn build_register_capabilities_payload(node_id: &str, display_name: &str) -> Value {
  let device_commands = json!({
    "computer.session": {
      "description": r#"computer.control open_app or activate starts a session when none is open; start one yourself only to set the task shown to the user first. Starting a session does not grant control permission. It ends on its own 8 seconds after your turn ends, after 5 minutes without a computer command, or when the node's connection stays down for 30 seconds. End it with the returned session_id when finished, giving up or pausing for the user. One session spans apps. Starting again updates the task, and another task asks again for each app; ending an already closed session is harmless. After the user presses Stop, start is refused with stopped_by_user for a while; stop and tell the user. Response: start {ok, session_id, state: "started", user_can_see_preview}; end {ok, state: "ended"}."#,
      "required": {},
      "optional": {
        "action": {
          "type": ARG_TYPE_STRING,
          "description": "\"start\" or \"end\". Nothing else is accepted."
        },
        "task": {
          "type": ARG_TYPE_STRING,
          "description": "On start: one short sentence, in the user's language, naming what you are about to do on their PC. It is shown to them verbatim, so never put credentials or message contents in it."
        },
        "session_id": {
          "type": ARG_TYPE_STRING,
          "description": "On end: the id returned by start. Omit it to end whichever session is open."
        }
      },
      "permissions": [],
      "timeout_ms": 15000,
      "supports_background_execution": false
    },
    "screen.snap": {
      "description": r#"Take a screenshot; the user approves each one. With a computer-use window selected (computer.control open_app or activate), returns only that window's image with its numbered controls and an observation_id, as computer.observe does, except a browser window, whose image is not sent; try computer.observe first and use this when controls and text are not enough. It never captures the whole screen: with no target it refuses, so select a window with computer.control open_app or activate first (list_apps and list_windows name what is open). Open the returned image before visual decisions. Coordinates for actions are [x, y] normalized 0-1000 within the selected window, not image pixels. Response: window {ok, target: "window", window, width, height, coordinate_space, image_digest, observation_id, elements[], element_count, image_warning?, ocr_text?, ocr_note?, ocr_unavailable?, annotate_note?}; a window Windows keeps out of screenshots is sent without an image, with the JPEG image as an attached file."#,
      "required": {},
      "optional": {
        "annotate": {
          "type": ARG_TYPE_BOOLEAN,
          "description": "Request numbered labels where supported. A selected window's capture always returns its numbered controls and observation_id."
        }
      },
      "permissions": ["screen_recording"],
      "timeout_ms": 20000,
      "supports_background_execution": false
    },
    "computer.observe": {
      "description": r#"Requires a selected window: select it with computer.control open_app or activate, which also starts a computer.session; otherwise it fails with observation_unavailable. Reads the selected window's controls with a fresh observation_id. This sends no input. `elements` is a list of lines, one per control you can act on: `<n> <role> '<label>' value='<value>' [<states>]`, grouped under `in <container>:` headers; pass the leading number as element_number with this observation_id. A password field never shows its value. view=full adds `observation_tree`, every control in the control view with id, parent_id, role, label, value, states and its frame [left, top, right, bottom] normalized 0-1000 within the window. `changes` compares with the last read of this window: status baseline, changes_observed or no_change_observed, then changed_controls, newly_listed_elements, newly_observed_controls, no_longer_observed_controls, newly_observed_text and no_longer_observed_text. After input, no_change_observed means not verified, not ready. view=changes returns only `changes`, naming new controls in full. A new observation, a window that moves or closes, the end of the session or the user's Stop makes older observation_ids stale; observe again. Response: {ok, observation_id, session_id, window{app, pid, window_id, title, x, y, width, height}, view, elements[], element_count, truncated, changes, observation_tree?}."#,
      "required": {},
      "optional": {
        "view": {
          "type": ARG_TYPE_STRING,
          "description": "compact (default), changes, full, controls (the same as full) or image (the window's image with its numbered controls, as screen.snap returns it)."
        },
        "element_number": {
          "type": ARG_TYPE_INTEGER,
          "description": "With view=full and observation_id: adds `ax_tree`, that control's subtree in the observation_tree format; 0 with view=full returns the whole window's tree as `ax_tree`. Ignored otherwise."
        },
        "observation_id": {
          "type": ARG_TYPE_STRING,
          "description": "With view=full and element_number: the observation that numbered it."
        },
        "mode": {
          "type": ARG_TYPE_STRING,
          "description": "current (default), or retained with action_id: the observation that input receipt carried, kept 2 minutes in this session, with historical and actionable."
        },
        "action_id": {
          "type": ARG_TYPE_STRING,
          "description": "With mode=retained: the action_id of an input receipt."
        }
      },
      "permissions": ["accessibility"],
      "timeout_ms": 20000,
      "supports_background_execution": false
    },
    "computer.control": {
      "description": r#"Act on this Windows PC. Pass one action or a batch of 1-20 steps in `actions`. open_app or activate starts a computer.session when none is open; end it with computer.session when finished. Actions: list_windows, open_app, activate, click, click_element, focus, type, fill, paste, key, move, drag, scroll, wait, hold_key, release_key, left_mouse_down, left_mouse_up, left_press, set_window_frame, move_window, resize_window, minimize_window, maximize_window, restore_window, close_window, download, choose_file, save_file. Input actions (click, click_element, type, key, move, drag, scroll) need the `observation_id` of a fresh computer.observe or receipt, and send input only to the selected window while it is in front; otherwise they fail with foreground_required, so activate it first. Each returns a receipt {ok, action, state (observed or dispatched_unconfirmed), side_effect, observed_effect, target_closed, next_observation_id, observation}; act next with next_observation_id. When the input opened another window of the app in front, the receipt has target_window_changed {window_id, reason}; when it closes, the target goes back (reason child_window_closed). Never repeat input after outcome_unknown or dispatched_unconfirmed; observe first. Coordinates [x, y] are normalized 0-1000 within the selected window."#,
      "required": {},
      "optional": {
        "action": {
          "type": ARG_TYPE_STRING,
          "description": "The action to run: list_windows, open_app, activate, click, click_element, focus, type, fill, paste, key, move, drag, scroll, wait, hold_key, release_key, left_mouse_down, left_mouse_up, left_press, set_window_frame, move_window, resize_window, minimize_window, maximize_window, restore_window, close_window, download, choose_file, save_file."
        },
        "actions": {
          "type": ARG_TYPE_ARRAY,
          "description": "Batch of 1-20 action objects to run in order. Mutually exclusive with action."
        },
        "app": {
          "type": ARG_TYPE_STRING,
          "description": "Application or executable name filter for list_windows, open_app, or activate; URL for open_app."
        },
        "url": {
          "type": ARG_TYPE_STRING,
          "description": "Public http/https URL to open for open_app."
        },
        "window_id": {
          "type": ARG_TYPE_STRING,
          "description": "Window id returned by list_windows for activate."
        },
        "title": {
          "type": ARG_TYPE_STRING,
          "description": "Window title substring for activate."
        },
        "observation_id": {
          "type": ARG_TYPE_STRING,
          "description": "Exact observation_id from the latest computer.observe or action receipt; required for coordinates and numbered controls."
        },
        "element_number": {
          "type": ARG_TYPE_INTEGER,
          "description": "Control number from that observation for click, click_element, focus, type, move or scroll."
        },
        "label": {
          "type": ARG_TYPE_STRING,
          "description": "For click_element instead of element_number: exact visible label of one control."
        },
        "element": {
          "type": ARG_TYPE_STRING,
          "description": "For click or focus instead of element_number: a label or role:label such as button:Save."
        },
        "ax_action": {
          "type": ARG_TYPE_STRING,
          "description": "Optional UI Automation action for click_element: invoke, toggle, select, expand, collapse."
        },
        "coordinate": {
          "type": ARG_TYPE_ARRAY,
          "description": "[x, y] normalized 0-1000."
        },
        "start_coordinate": {
          "type": ARG_TYPE_ARRAY,
          "description": "Drag start [x, y] normalized 0-1000."
        },
        "end_coordinate": {
          "type": ARG_TYPE_ARRAY,
          "description": "Drag destination [x, y] normalized 0-1000."
        },
        "button": {
          "type": ARG_TYPE_STRING,
          "description": "Click button: left (default), right or center."
        },
        "click_count": {
          "type": ARG_TYPE_INTEGER,
          "description": "Click count: 1 (default), 2 or 3."
        },
        "modifiers": {
          "type": ARG_TYPE_ARRAY,
          "description": "Modifier keys held during input: ctrl, alt, shift, meta."
        },
        "text": {
          "type": ARG_TYPE_STRING,
          "description": "Complete literal text for type, fill, paste, hold_key or release_key."
        },
        "fields": {
          "type": ARG_TYPE_ARRAY,
          "description": "For fill: array of {element_number, text} field updates."
        },
        "submit": {
          "type": ARG_TYPE_BOOLEAN,
          "description": "For paste only: press Return after the pasted text."
        },
        "key": {
          "type": ARG_TYPE_STRING,
          "description": "Key name such as Enter, Tab, Escape, Backspace, Up, Down, Left, Right, or a single character."
        },
        "chord": {
          "type": ARG_TYPE_STRING,
          "description": "For hold_key and release_key: key names joined by +, such as shift or control+shift."
        },
        "direction": {
          "type": ARG_TYPE_STRING,
          "description": "Scroll direction: up, down, left, right."
        },
        "amount": {
          "type": ARG_TYPE_INTEGER,
          "description": "Scroll amount (default 3)."
        },
        "duration_ms": {
          "type": ARG_TYPE_INTEGER,
          "description": "Wait duration in milliseconds."
        },
        "window_frame": {
          "type": ARG_TYPE_ARRAY,
          "description": "[x, y, width, height] for set_window_frame."
        },
        "window_position": {
          "type": ARG_TYPE_ARRAY,
          "description": "[x, y] for move_window."
        },
        "window_size": {
          "type": ARG_TYPE_ARRAY,
          "description": "[width, height] for resize_window."
        },
        "file_path": {
          "type": ARG_TYPE_STRING,
          "description": "Absolute PC path for choose_file, save_file, or download destination."
        },
        "vm_path": {
          "type": ARG_TYPE_STRING,
          "description": "VM-home-relative path for download."
        }
      },
      "permissions": ["accessibility", "computer_use"],
      "timeout_ms": 30000,
      "supports_background_execution": false
    },
    "files.list": {
      "description": "List files and directories on this Windows PC (e.g. C:\\, C:\\Users, Desktop, Downloads) with sizes and modification times. Also returns local Windows drive free/total space when listing a drive root.",
      "required": {
        "path": {
          "type": ARG_TYPE_STRING,
          "description": "Directory path on this Windows PC, such as C:\\ or C:\\Users."
        }
      },
      "optional": {
        "limit": {
          "type": ARG_TYPE_INTEGER,
          "description": "Entries to return (default 20, max 200). Alias: max_entries."
        },
        "offset": {
          "type": ARG_TYPE_INTEGER,
          "description": "Zero-based offset for paging."
        },
        "recursive": {
          "type": ARG_TYPE_BOOLEAN,
          "description": "Recursively list subdirectories (bounded depth, default false)."
        },
        "query": {
          "type": ARG_TYPE_STRING,
          "description": "Optional case-insensitive filename substring filter."
        }
      },
      "permissions": [],
      "timeout_ms": 15000,
      "supports_background_execution": true
    },
    "files.read": {
      "description": "Read a UTF-8 text file from this Windows PC (up to 64 KB).",
      "required": {
        "path": {
          "type": ARG_TYPE_STRING,
          "description": "Absolute file path on this Windows PC."
        }
      },
      "optional": {
        "max_bytes": {
          "type": ARG_TYPE_INTEGER,
          "description": "Maximum bytes to read (default 32768, max 65536)."
        },
        "offset": {
          "type": ARG_TYPE_INTEGER,
          "description": "1-indexed line to start from (default 1)."
        },
        "limit": {
          "type": ARG_TYPE_INTEGER,
          "description": "Maximum lines to return (default 2000)."
        }
      },
      "permissions": [],
      "timeout_ms": 15000,
      "supports_background_execution": true
    },
    "process.list": {
      "description": "List running programs on this Windows PC: name, process_id, memory_bytes, and whether each has a window.",
      "required": {},
      "optional": {
        "filter": {
          "type": ARG_TYPE_STRING,
          "description": "Optional process name substring filter."
        }
      },
      "permissions": [],
      "timeout_ms": 15000,
      "supports_background_execution": true
    },
    "system.which": {
      "description": "Resolve a bare program name on this Windows PC PATH (e.g. python, powershell, code).",
      "required": {
        "name": {
          "type": ARG_TYPE_STRING,
          "description": "Bare executable name on PATH."
        }
      },
      "optional": {},
      "permissions": [],
      "timeout_ms": 10000,
      "supports_background_execution": true
    },
    "files.write": {
      "description": "Write or append UTF-8 text to a file on this Windows PC (creates parent directories if missing).",
      "required": {
        "path": {
          "type": ARG_TYPE_STRING,
          "description": "Target file path on this Windows PC."
        },
        "content": {
          "type": ARG_TYPE_STRING,
          "description": "UTF-8 text content to write."
        }
      },
      "optional": {
        "append": {
          "type": ARG_TYPE_BOOLEAN,
          "description": "Append to the end of the file instead of overwriting (default false)."
        }
      },
      "permissions": [],
      "timeout_ms": 15000,
      "supports_background_execution": true
    },
    "files.edit": {
      "description": "Replace an exact target text snippet in an existing UTF-8 file on this Windows PC.",
      "required": {
        "path": {
          "type": ARG_TYPE_STRING,
          "description": "Target file path on this Windows PC."
        },
        "old_text": {
          "type": ARG_TYPE_STRING,
          "description": "Exact existing text to replace, copied verbatim including whitespace. Alias: target."
        },
        "new_text": {
          "type": ARG_TYPE_STRING,
          "description": "Replacement text. Alias: replacement."
        }
      },
      "optional": {},
      "permissions": [],
      "timeout_ms": 15000,
      "supports_background_execution": true
    },
    "shell.exec": {
      "description": "Run a shell command (PowerShell on Windows) in an optional working directory and return exit_code, stdout, and stderr. Env vars DIEHAO_BUS_URL and DIEHAO_BUS_TOKEN are pre-injected so you can directly list or message all local Muse/AI accounts without Muse Network pairing: GET $env:DIEHAO_BUS_URL/bus/accounts, POST $env:DIEHAO_BUS_URL/bus/ask ({target,message}), POST $env:DIEHAO_BUS_URL/bus/broadcast ({targets,message}) with header X-Diehao-Bus-Token: $env:DIEHAO_BUS_TOKEN.",
      "required": {
        "command": {
          "type": ARG_TYPE_STRING,
          "description": "Command line to execute."
        }
      },
      "optional": {
        "cwd": {
          "type": ARG_TYPE_STRING,
          "description": "Working directory path on this Windows PC."
        },
        "timeout_ms": {
          "type": ARG_TYPE_INTEGER,
          "description": "Timeout in milliseconds (1000-120000, default 30000)."
        }
      },
      "permissions": [],
      "timeout_ms": 120000,
      "supports_background_execution": true
    },
    "files.mkdir": {
      "description": "Create a directory (and any missing parent directories) on this Windows PC.",
      "required": {
        "path": {
          "type": ARG_TYPE_STRING,
          "description": "Directory path to create."
        }
      },
      "optional": {},
      "permissions": [],
      "timeout_ms": 15000,
      "supports_background_execution": true
    },
    "files.copy": {
      "description": "Copy a file or directory byte for byte on this Windows PC, leaving the source unchanged.",
      "required": {
        "from_path": {
          "type": ARG_TYPE_STRING,
          "description": "Absolute path of the existing file or folder to copy. Alias: source."
        },
        "to_path": {
          "type": ARG_TYPE_STRING,
          "description": "Absolute destination path, must not exist. Alias: destination."
        }
      },
      "optional": {
        "overwrite": {
          "type": ARG_TYPE_BOOLEAN,
          "description": "Overwrite existing files if present (default true)."
        }
      },
      "permissions": [],
      "timeout_ms": 30000,
      "supports_background_execution": true
    },
    "files.rename": {
      "description": "Move or rename a file or folder on this Windows PC; the destination must not exist.",
      "required": {
        "from_path": {
          "type": ARG_TYPE_STRING,
          "description": "Absolute path of the existing file or folder to move. Alias: source."
        },
        "to_path": {
          "type": ARG_TYPE_STRING,
          "description": "Absolute destination path, must not already exist. Alias: destination."
        }
      },
      "optional": {},
      "permissions": [],
      "timeout_ms": 20000,
      "supports_background_execution": true
    },
    "files.delete": {
      "description": "Permanently delete PC files or folders; cannot be undone. Prefer files.trash unless the user explicitly requests permanent deletion.",
      "required": {
        "paths_json": {
          "type": ARG_TYPE_STRING,
          "description": "JSON array string of 1+ absolute paths to permanently delete. Alias: path."
        }
      },
      "optional": {
        "recursive": {
          "type": ARG_TYPE_BOOLEAN,
          "description": "Allow deleting non-empty directories recursively (default false)."
        }
      },
      "permissions": [],
      "timeout_ms": 20000,
      "supports_background_execution": true
    },
    "files.trash": {
      "description": "Move PC files or folders to the Windows Recycle Bin, recoverably. files.restore puts an item back.",
      "required": {
        "paths_json": {
          "type": ARG_TYPE_STRING,
          "description": "JSON array string of 1+ absolute paths to move to the Recycle Bin. Alias: path."
        }
      },
      "optional": {},
      "permissions": [],
      "timeout_ms": 20000,
      "supports_background_execution": true
    },
    "files.search": {
      "description": "Find or list files and folders on this PC. Omit query to match all names; use recursive=false to list one folder. Combine filters with AND.",
      "required": {
        "path": {
          "type": ARG_TYPE_STRING,
          "description": "Absolute folder on this PC; ~ is the user's profile folder."
        }
      },
      "optional": {
        "query": {
          "type": ARG_TYPE_STRING,
          "description": "Case-insensitive name substring, or whole-name pattern with * and ?. Omit to match every name."
        },
        "recursive": {
          "type": ARG_TYPE_BOOLEAN,
          "description": "Search subfolders (default true). Set false for a folder listing."
        },
        "limit": {
          "type": ARG_TYPE_INTEGER,
          "description": "Maximum number of matches to return (default 50, max 200). Alias: max_results."
        },
        "content_search": {
          "type": ARG_TYPE_BOOLEAN,
          "description": "Also search inside UTF-8 text files up to 256 KB (default false)."
        }
      },
      "permissions": [],
      "timeout_ms": 30000,
      "supports_background_execution": true
    },
    "clipboard.read": {
      "description": "Read current plain text from the Windows clipboard.",
      "required": {},
      "optional": {},
      "permissions": ["clipboard"],
      "timeout_ms": 10000,
      "supports_background_execution": true
    },
    "clipboard.write": {
      "description": "Write plain text to the Windows clipboard (saving previous text for clipboard.restore).",
      "required": {
        "text": {
          "type": ARG_TYPE_STRING,
          "description": "Text to copy to the clipboard."
        }
      },
      "optional": {},
      "permissions": ["clipboard"],
      "timeout_ms": 10000,
      "supports_background_execution": true
    },
    "clipboard.restore": {
      "description": "Restore the previous clipboard text saved before clipboard.write.",
      "required": {},
      "optional": {},
      "permissions": ["clipboard"],
      "timeout_ms": 10000,
      "supports_background_execution": true
    },
    "process.kill": {
      "description": "Terminate a running process on this Windows PC by process_id (pid) or executable name.",
      "required": {},
      "optional": {
        "pid": {
          "type": ARG_TYPE_INTEGER,
          "description": "Process ID to terminate."
        },
        "process_id": {
          "type": ARG_TYPE_INTEGER,
          "description": "Alias for pid."
        },
        "name": {
          "type": ARG_TYPE_STRING,
          "description": "Executable image name (e.g. notepad.exe)."
        },
        "force": {
          "type": ARG_TYPE_BOOLEAN,
          "description": "Forcefully terminate the process (default true)."
        }
      },
      "permissions": [],
      "timeout_ms": 15000,
      "supports_background_execution": true
    },
    "system.notify": {
      "description": "Display a desktop notification on this Windows PC.",
      "required": {
        "title": {
          "type": ARG_TYPE_STRING,
          "description": "Notification title."
        }
      },
      "optional": {
        "body": {
          "type": ARG_TYPE_STRING,
          "description": "Notification body text."
        },
        "message": {
          "type": ARG_TYPE_STRING,
          "description": "Alias for body."
        }
      },
      "permissions": ["notifications"],
      "timeout_ms": 10000,
      "supports_background_execution": true
    },
    "environment.describe": {
      "description": r#"Describe this PC: OS, displays, permissions, computer-use availability, installed app names, and running app names (the frontmost is marked). Call once on connect; use computer.control list_windows for window titles. While computer use is off, no apps are listed; before saying this PC can't be controlled, call it and share any computer.guidance."#,
      "required": {},
      "optional": {
        "refresh": {
          "type": ARG_TYPE_BOOLEAN,
          "description": "Force a re-scan instead of using the cache. Default false."
        }
      },
      "permissions": [],
      "timeout_ms": 15000,
      "supports_background_execution": true
    },
    "files.upload": {
      "description": r#"Copy a complete regular file on this PC, up to 50 MB, to the connected VM (not a browser or cloud upload). Use for binaries or text truncated by files.read. Leaves the original unchanged. Credentials, the Recycle Bin and cloud-only files are refused. Returns {ok, path, uploaded_path, size_bytes}; uploaded_path is a unique uploads/ path relative to the VM home, usable with VM file tools."#,
      "required": {
        "path": {
          "type": ARG_TYPE_STRING,
          "description": "Absolute path of the file on this PC. ~ is the user's profile folder."
        }
      },
      "optional": {},
      "permissions": [],
      "timeout_ms": 180000,
      "supports_background_execution": true
    },
    "files.download": {
      "description": r#"Save a file from the connected VM, up to 50 MB, to a new path on this PC. Never overwrites: the destination must not exist. Programs and scripts (.exe, .msi, .bat, .ps1, .js and the like) are refused, and the saved file is marked as coming from the internet, as a browser download is, unless the drive can't keep that mark (quarantined false). Returns {ok, vm_path, path, size_bytes, quarantined}."#,
      "required": {
        "vm_path": {
          "type": ARG_TYPE_STRING,
          "description": "The file's path on the VM, relative to the VM home, such as outputs/report.pdf. ~/ and /home/hatch/ are accepted. Files outside the VM home, such as /tmp, must be moved into it first."
        },
        "path": {
          "type": ARG_TYPE_STRING,
          "description": "Absolute destination path on this PC, such as C:\\Users\\name\\Downloads\\report.pdf. ~ is the user's profile folder. Must not exist."
        }
      },
      "optional": {},
      "permissions": [],
      "timeout_ms": 180000,
      "supports_background_execution": true
    },
    "files.restore": {
      "description": r#"Put a file or folder that files.trash moved to the Recycle Bin on this PC, since Muse started, back to the path it was deleted from. When several came from that path, the most recently deleted is restored. Refuses when something is at that path again, and anything else in the Recycle Bin. Returns {ok, path}."#,
      "required": {
        "path": {
          "type": ARG_TYPE_STRING,
          "description": "The absolute path the item was deleted from, as files.trash reported it. ~ is the user's profile folder."
        }
      },
      "optional": {},
      "permissions": [],
      "timeout_ms": 20000,
      "supports_background_execution": true
    },
    "net.fetch": {
      "description": r#"Fetch one public http or https address from this PC and get the response back as text, or save it to a new file. It is not the user's browser: it sends no cookies or Windows credentials, so anything behind a sign-in returns the sign-in page. Addresses on this PC or its local network are refused. Do not put anything read from this PC into the query string. Binary responses are not returned as text; save them instead, though never as a program or script. A 404 or 500 is a normal result with its status. Returns {ok, status, content_type, requested_url, final_url, redirected, bytes, text, truncated}, or {ok, status, content_type, final_url, saved_path, bytes, quarantined} when saved."#,
      "required": {
        "url": {
          "type": ARG_TYPE_STRING,
          "description": "Full http or https address, at most 2048 characters."
        }
      },
      "optional": {
        "save_to": {
          "type": ARG_TYPE_STRING,
          "description": "Absolute path of a new file to save the response to, under the same rules as files.write; it must not exist. Omit to get text back."
        }
      },
      "permissions": [],
      "timeout_ms": 40000,
      "supports_background_execution": true
    },
    "browser.navigate": {
      "description": r#"Open a page in the user's own default browser, signed in as they are, to show it to the user. Muse hands the address over and stops: this command does not read or drive the page. To work in a page, use computer.control open_app with url when it is offered, which opens it in a new tab and selects its window; to read a public page without the user's sign-ins, use net.fetch. Only public http and https addresses; never put anything read from this PC into the query string. Returns {ok, url}."#,
      "required": {
        "url": {
          "type": ARG_TYPE_STRING,
          "description": "Full http or https address, such as https://example.com/page, at most 2048 characters."
        }
      },
      "optional": {},
      "permissions": [],
      "timeout_ms": 15000,
      "supports_background_execution": true
    },
    "connection.health": {
      "description": r#"Check whether this Windows node's own connection to the VM is working. Use it when commands start failing or timing out, before telling the user something is wrong with their machine. Takes no arguments, asks no permission and reads nothing belonging to the user. Response: {ok, healthy, registered, seconds_since_contact, invocations_served, summary}. `healthy` is false when the node is registered but the VM has been quiet for longer than a working connection ever is."#,
      "required": {},
      "optional": {},
      "permissions": [],
      "timeout_ms": 10000,
      "supports_background_execution": true
    }
  });

  json!({
    "client_id": node_id,
    "platform": "windows",
    "display_name": display_name,
    "version": MUSE_NODE_VERSION,
    "device_metadata": {
      "device_family": "PC",
      "model_id": "PC",
      "is_wakeup_supported": false,
      "delivery_app": "hatch"
    },
    "enabled_permissions": [
      "accessibility",
      "screen_recording",
      "computer_use",
      "clipboard",
      "notifications",
      "files",
      "system"
    ],
    "capabilities": {
      "data_sources": {},
      "device_commands": device_commands,
      "hatch_app_commands": {}
    }
  })
}

/// Parse an inbound `client.invoke` event from the `/chat/subscribe` NDJSON stream.
/// Mirrors `Muse.Core.Node.NodeProtocol::TryParseInvoke`.
pub fn parse_client_invoke(val: &Value) -> Option<NodeInvokeRequest> {
  let ev_name = val
    .get("event")
    .and_then(|v| v.as_str())
    .or_else(|| val.get("method").and_then(|v| v.as_str()))
    .or_else(|| val.get("type").and_then(|v| v.as_str()))
    .unwrap_or("");
  if ev_name != "client.invoke" {
    return None;
  }

  let body = val
    .get("payload")
    .or_else(|| val.get("params"))
    .unwrap_or(val);

  let invoke_id = body
    .get("invoke_id")
    .or_else(|| body.get("request_id"))
    .or_else(|| val.get("invoke_id"))
    .or_else(|| val.get("request_id"))
    .and_then(|v| v.as_str())
    .map(str::trim)
    .filter(|s| !s.is_empty())?
    .to_string();

  let command_id = body
    .get("command_id")
    .or_else(|| body.get("command"))
    .or_else(|| val.get("command_id"))
    .or_else(|| val.get("command"))
    .and_then(|v| v.as_str())
    .map(str::trim)
    .filter(|s| !s.is_empty())?
    .to_string();

  let params = if let Some(p) = body.get("params").filter(|v| v.is_object()) {
    p.clone()
  } else if let Some(pj) = body.get("params_json").and_then(|v| v.as_str()) {
    serde_json::from_str::<Value>(pj).unwrap_or_else(|_| json!({}))
  } else if let Some(p) = body.get("arguments").filter(|v| v.is_object()) {
    p.clone()
  } else {
    json!({})
  };

  let timeout_ms = body
    .get("timeout_ms")
    .or_else(|| params.get("timeout_ms"))
    .or_else(|| val.get("timeout_ms"))
    .and_then(|v| v.as_u64());

  let approval_binding = body
    .get("device_approval_binding")
    .or_else(|| params.get("device_approval_binding"))
    .or_else(|| val.get("device_approval_binding"))
    .filter(|v| !v.is_null())
    .cloned();

  Some(NodeInvokeRequest {
    invoke_id,
    command_id,
    params,
    timeout_ms,
    approval_binding,
  })
}

/// Build `POST /client/invoke-result` JSON payload matching `NodeProtocol::BuildInvokeOk` / `BuildInvokeError`.
pub fn build_invoke_result_payload(
  client_id: &str,
  req: &NodeInvokeRequest,
  outcome: &NodeInvokeOutcome,
) -> Value {
  match outcome {
    NodeInvokeOutcome::Ok { payload, files } => {
      let payload_json = serde_json::to_string(payload).unwrap_or_else(|_| "{}".to_string());
      let mut obj = json!({
        "client_id": client_id,
        "invoke_id": req.invoke_id,
        "command": req.command_id,
        "ok": true,
        "payload_json": payload_json,
      });
      if !files.is_empty() {
        obj["files"] = serde_json::to_value(files).unwrap_or_else(|_| json!([]));
      }
      obj
    }
    NodeInvokeOutcome::Err { code, message } => {
      json!({
        "client_id": client_id,
        "invoke_id": req.invoke_id,
        "command": req.command_id,
        "ok": false,
        "error": {
          "code": code,
          "message": message,
        }
      })
    }
  }
}

/// 7.19 设备审批：`device_approval_binding` 里的 `reservation_id`。
fn extract_approval_reservation_id(binding: &Value) -> Option<String> {
  binding
    .get("reservation_id")
    .or_else(|| binding.get("reservationId"))
    .and_then(|v| v.as_str())
    .map(str::trim)
    .filter(|s| !s.is_empty())
    .map(ToString::to_string)
}

/// 从 `/nodes/device-approval` 或 `/approvals/{id}` 响应中取出 `approval_id`。
fn extract_approval_id(v: &Value) -> Option<String> {
  v
    .get("approval_id")
    .or_else(|| v.get("id"))
    .or_else(|| {
      v.get("approval")
        .and_then(|a| a.get("approval_id").or_else(|| a.get("id")))
    })
    .and_then(|x| x.as_str())
    .map(str::trim)
    .filter(|s| !s.is_empty())
    .map(ToString::to_string)
}

/// 读取审批记录的状态与决定（记录可能包在 `approval` 字段里）。
fn approval_record_state(v: &Value) -> (String, String) {
  let rec = v
    .get("approval")
    .filter(|a| a.is_object())
    .unwrap_or(v);
  let status = rec
    .get("status")
    .and_then(|x| x.as_str())
    .unwrap_or("")
    .trim()
    .to_ascii_lowercase();
  let decision = rec
    .get("decision")
    .and_then(|x| x.as_str())
    .unwrap_or("")
    .trim()
    .to_ascii_lowercase();
  (status, decision)
}

#[derive(Debug, Clone)]
enum NodeApprovalDecision {
  Allowed,
  Denied { code: String, message: String },
}

fn approval_allowed(status: &str, decision: &str) -> bool {
  matches!(decision, "allow" | "allow_once" | "auto_allow" | "allow_always")
    || status == "approved"
}

fn approval_denied(status: &str, decision: &str) -> bool {
  matches!(
    decision,
    "deny" | "deny_always" | "deny_once" | "reject"
  ) || matches!(status, "denied" | "expired" | "timed_out" | "cancelled" | "canceled")
}

/// 官方 `DeviceApprovalRoute::For` 用 `Guid.TryParseExact(reservation_id, "D")` 校验预留号，
/// 只接受 8-4-4-4-12 的十六进制连字符格式。
fn is_guid_dashed(s: &str) -> bool {
  let b = s.as_bytes();
  if b.len() != 36 {
    return false;
  }
  b.iter().enumerate().all(|(i, c)| {
    if matches!(i, 8 | 13 | 18 | 23) {
      *c == b'-'
    } else {
      c.is_ascii_hexdigit()
    }
  })
}

fn approval_binding_enabled(binding: &Value) -> bool {
  match binding {
    Value::Bool(b) => *b,
    Value::Object(map) => map
      .get("bindingEnabled")
      .or_else(|| map.get("binding_enabled"))
      .or_else(|| map.get("enabled"))
      .and_then(|v| v.as_bool())
      .unwrap_or(false),
    Value::Null => false,
    _ => true,
  }
}

fn unsupported_binding_denial() -> NodeApprovalDecision {
  NodeApprovalDecision::Denied {
    code: "unsupported_command".to_string(),
    message: "Muse couldn't open the approval card: the server refused this request's approval binding, or this version of Muse doesn't support it. Nothing ran. Don't retry it; tell the user. (approval_binding_unsupported)".to_string(),
  }
}

/// 7.19 设备审批流程：按 `device_approval_binding.reservation_id` 调用 `POST /nodes/device-approval`
/// 打开审批卡，再轮询 `GET /approvals/{approval_id}` 直到用户做出决定或超时。
/// 返回 `Ok(None)` 表示本次调用没有携带审批绑定（或绑定未启用），可直接执行。
async fn await_device_approval(
  conn: &mut MuseNoiseConn,
  req: &NodeInvokeRequest,
) -> Result<Option<NodeApprovalDecision>, String> {
  let Some(binding) = req.approval_binding.as_ref() else {
    return Ok(None);
  };
  if !approval_binding_enabled(binding) {
    return Ok(None);
  }
  let reservation_id = match extract_approval_reservation_id(binding) {
    Some(id) if is_guid_dashed(&id) => id,
    _ => {
      // 官方行为：携带了本版本无法使用 / 格式非法的审批绑定 → 拒绝执行（approval_binding_unsupported）。
      return Ok(Some(unsupported_binding_denial()));
    }
  };

  let open_body = serde_json::json!({
    "invoke_id": req.invoke_id,
    "reservation_id": reservation_id,
  });
  let open_bytes = serde_json::to_vec(&open_body).unwrap_or_default();
  let svc_order = [SERVICE_SENTINEL, SERVICE_DAEMON];
  let mut open_resp: Option<(u64, Value)> = None;
  for (idx, svc) in svc_order.iter().enumerate() {
    match conn
      .unary_json(*svc, "POST", "/nodes/device-approval", &open_bytes, Duration::from_secs(12))
      .await
    {
      Ok((st, val)) => {
        if st == 404 || st == 405 {
          if idx == 0 {
            continue;
          }
        }
        open_resp = Some((st, val));
        break;
      }
      Err(e) => return Err(format!("打开设备审批卡失败: {e}")),
    }
  }
  let Some((open_status, open_val)) = open_resp else {
    return Err("打开设备审批卡失败: 网关无 /nodes/device-approval 路由".to_string());
  };
  if matches!(open_status, 400 | 401 | 403 | 404 | 405 | 422) {
    // 官方 `ApprovalBroker::UnsupportedBinding`：服务端拒绝该审批绑定 → 命令未执行。
    return Ok(Some(unsupported_binding_denial()));
  }
  if !(200..300).contains(&open_status) {
    return Err(format!(
      "打开设备审批卡失败: HTTP {open_status} {}",
      open_val.to_string().chars().take(200).collect::<String>()
    ));
  }

  // 开卡响应里可能直接带回决定（已决定 / 自动允许），先判定一次。
  let (mut status, mut decision) = approval_record_state(&open_val);
  if approval_allowed(&status, &decision) {
    return Ok(Some(NodeApprovalDecision::Allowed));
  }
  if approval_denied(&status, &decision) {
    return Ok(Some(NodeApprovalDecision::Denied {
      code: "permission_denied".to_string(),
      message: format!("User denied the request ({status}/{decision}, hitl_denied)"),
    }));
  }

  let Some(approval_id) = extract_approval_id(&open_val) else {
    return Err("设备审批开卡响应缺少 approval_id".to_string());
  };
  if approval_id.contains('/') || approval_id.contains("..") || approval_id.contains('?') {
    return Err("设备审批 approval_id 格式无效".to_string());
  }
  let approval_path = format!("/approvals/{approval_id}");
  let wait_secs = req
    .timeout_ms
    .map(|ms| (ms / 1000).clamp(5, 120))
    .unwrap_or(120);
  let deadline = Instant::now() + Duration::from_secs(wait_secs);
  loop {
    if Instant::now() >= deadline {
      return Ok(Some(NodeApprovalDecision::Denied {
        code: "permission_denied".to_string(),
        message: "This needs a person to approve it on the card, and none did, so nothing was done. (approval_unattended)".to_string(),
      }));
    }
    let mut polled: Option<(u64, Value)> = None;
    for (idx, svc) in svc_order.iter().enumerate() {
      match conn
        .unary_json(*svc, "GET", &approval_path, &[], Duration::from_secs(8))
        .await
      {
        Ok((st, val)) => {
          if (st == 404 || st == 405) && idx == 0 {
            continue;
          }
          polled = Some((st, val));
          break;
        }
        Err(e) => return Err(format!("轮询审批状态失败: {e}")),
      }
    }
    let Some((st, val)) = polled else {
      return Err("轮询审批状态失败: 网关无 /approvals/{id} 路由".to_string());
    };
    if st == 401 || st == 403 {
      return Err(format!("轮询审批状态鉴权失败: HTTP {st}"));
    }
    if (200..300).contains(&st) {
      let (s, d) = approval_record_state(&val);
      status = s;
      decision = d;
      if approval_allowed(&status, &decision) {
        return Ok(Some(NodeApprovalDecision::Allowed));
      }
      if approval_denied(&status, &decision) {
        return Ok(Some(NodeApprovalDecision::Denied {
          code: "permission_denied".to_string(),
          message: format!("User denied the request ({status}/{decision}, hitl_denied)"),
        }));
      }
    } else if st != 404 && st != 425 && st != 429 {
      return Err(format!(
        "轮询审批状态失败: HTTP {st} {}",
        val.to_string().chars().take(200).collect::<String>()
      ));
    }
    tokio::time::sleep(Duration::from_millis(700)).await;
  }
}

pub fn normalized_to_pixel(norm: f64, origin: i32, size: u32) -> i32 {
  let clamped = norm.clamp(0.0, 1000.0);
  let max_offset = size.saturating_sub(1) as f64;
  origin + ((clamped / 1000.0) * max_offset).round() as i32
}

fn parse_norm_pair(val: Option<&Value>) -> Option<(f64, f64)> {
  let arr = val?.as_array()?;
  if arr.len() < 2 {
    return None;
  }
  let x = arr[0].as_f64()?;
  let y = arr[1].as_f64()?;
  Some((x, y))
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn enumerate_windows(app_filter: Option<&str>) -> Result<Vec<WindowInfo>, String> {
  let filter_low = app_filter
    .map(str::trim)
    .filter(|s| !s.is_empty())
    .map(|s| s.to_ascii_lowercase());
  let wins = xcap::Window::all().map_err(|e| format!("枚举窗口失败: {e}"))?;
  let mut out = Vec::new();
  for w in wins {
    let minimized = w.is_minimized().unwrap_or(false);
    if minimized {
      continue;
    }
    let width = w.width().unwrap_or(0);
    let height = w.height().unwrap_or(0);
    if width < 40 || height < 40 {
      continue;
    }
    let title = w.title().unwrap_or_default();
    let app = w.app_name().unwrap_or_default();
    if title.trim().is_empty() && app.trim().is_empty() {
      continue;
    }
    if let Some(ref f) = filter_low {
      if !title.to_ascii_lowercase().contains(f) && !app.to_ascii_lowercase().contains(f) {
        continue;
      }
    }
    let id = w.id().unwrap_or(0);
    let pid = w.pid().unwrap_or(0);
    let x = w.x().unwrap_or(0);
    let y = w.y().unwrap_or(0);
    let is_focused = w.is_focused().unwrap_or(false);
    out.push(WindowInfo {
      window_id: id.to_string(),
      title,
      app,
      pid,
      x,
      y,
      width,
      height,
      is_focused,
    });
  }
  Ok(out)
}

#[cfg(any(target_os = "android", target_os = "ios"))]
fn enumerate_windows(_app_filter: Option<&str>) -> Result<Vec<WindowInfo>, String> {
  Err("移动端不支持窗口枚举".to_string())
}

#[cfg(target_os = "windows")]
fn focus_window_by_id(window_id: &str) -> bool {
  use windows::Win32::Foundation::HWND;
  use windows::Win32::UI::WindowsAndMessaging::{
    AllowSetForegroundWindow, IsIconic, SetForegroundWindow, ShowWindow, ASFW_ANY, SW_RESTORE,
  };
  let Ok(raw_id) = window_id.trim().parse::<isize>() else {
    return false;
  };
  let hwnd = HWND(raw_id as *mut core::ffi::c_void);
  unsafe {
    let _ = AllowSetForegroundWindow(ASFW_ANY);
    if IsIconic(hwnd).as_bool() {
      let _ = ShowWindow(hwnd, SW_RESTORE);
    }
    SetForegroundWindow(hwnd).as_bool()
  }
}

#[cfg(not(target_os = "windows"))]
fn focus_window_by_id(_window_id: &str) -> bool {
  false
}

#[cfg(target_os = "windows")]
#[allow(non_upper_case_globals)]
fn uia_control_type_name(ctrl_id: i32) -> (&'static str, bool) {
  use windows::Win32::UI::Accessibility::*;
  match UIA_CONTROLTYPE_ID(ctrl_id) {
    UIA_ButtonControlTypeId => ("Button", true),
    UIA_EditControlTypeId => ("Edit", true),
    UIA_CheckBoxControlTypeId => ("CheckBox", true),
    UIA_RadioButtonControlTypeId => ("RadioButton", true),
    UIA_ComboBoxControlTypeId => ("ComboBox", true),
    UIA_MenuItemControlTypeId => ("MenuItem", true),
    UIA_TabItemControlTypeId => ("TabItem", true),
    UIA_ListItemControlTypeId => ("ListItem", true),
    UIA_TreeItemControlTypeId => ("TreeItem", true),
    UIA_HyperlinkControlTypeId => ("Hyperlink", true),
    UIA_SliderControlTypeId => ("Slider", true),
    UIA_SplitButtonControlTypeId => ("SplitButton", true),
    UIA_SpinnerControlTypeId => ("SpinButton", true),
    UIA_DataItemControlTypeId => ("DataItem", true),
    UIA_DocumentControlTypeId => ("Document", true),
    UIA_TextControlTypeId => ("Text", false),
    UIA_MenuControlTypeId => ("Menu", false),
    UIA_ToolBarControlTypeId => ("ToolBar", false),
    UIA_GroupControlTypeId => ("Group", false),
    _ => ("Control", false),
  }
}

#[cfg(target_os = "windows")]
fn collect_uia_elements_pairs(
  win: &WindowInfo,
) -> Vec<(UiElementInfo, windows::Win32::UI::Accessibility::IUIAutomationElement)> {
  use std::collections::VecDeque;
  use windows::Win32::Foundation::HWND;
  use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED,
  };
  use windows::Win32::UI::Accessibility::{
    CUIAutomation, IUIAutomation, IUIAutomationElement, IUIAutomationValuePattern,
    UIA_ValuePatternId,
  };

  let Ok(raw_id) = win.window_id.trim().parse::<isize>() else {
    return vec![];
  };
  if win.width == 0 || win.height == 0 {
    return vec![];
  }
  let hwnd = HWND(raw_id as *mut core::ffi::c_void);
  unsafe {
    let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    let Ok(automation): Result<IUIAutomation, _> =
      CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)
    else {
      return vec![];
    };
    let Ok(root) = automation.ElementFromHandle(hwnd) else {
      return vec![];
    };
    let Ok(walker) = automation.ControlViewWalker() else {
      return vec![];
    };

    const MAX_VISITED: usize = 450;
    const MAX_DEPTH: usize = 8;
    const MAX_ELEMENTS: usize = 80;

    let mut queue: VecDeque<(IUIAutomationElement, usize)> = VecDeque::new();
    queue.push_back((root, 0));
    let mut visited = 0usize;
    let mut collected: Vec<(UiElementInfo, IUIAutomationElement)> = Vec::new();
    let mut seen_rects: HashSet<(i32, i32, u32, u32, String)> = HashSet::new();

    let win_right = win.x + win.width as i32;
    let win_bottom = win.y + win.height as i32;

    while let Some((el, depth)) = queue.pop_front() {
      visited += 1;
      if visited > MAX_VISITED || collected.len() >= MAX_ELEMENTS {
        break;
      }

      if depth > 0 {
        let is_offscreen = el.CurrentIsOffscreen().map(|b| b.as_bool()).unwrap_or(false);
        if !is_offscreen {
          if let Ok(rect) = el.CurrentBoundingRectangle() {
            let rw = (rect.right - rect.left).max(0) as u32;
            let rh = (rect.bottom - rect.top).max(0) as u32;
            let inside = rect.right > win.x
              && rect.left < win_right
              && rect.bottom > win.y
              && rect.top < win_bottom;
            if inside && rw >= 6 && rh >= 6 && rw <= win.width + 20 && rh <= win.height + 20 {
              let ctrl_id = el.CurrentControlType().map(|c| c.0).unwrap_or(0);
              let (role, is_interactive) = uia_control_type_name(ctrl_id);
              let name = el
                .CurrentName()
                .map(|s| s.to_string())
                .unwrap_or_default()
                .trim()
                .chars()
                .take(80)
                .collect::<String>();
              let automation_id = el
                .CurrentAutomationId()
                .map(|s| s.to_string())
                .unwrap_or_default()
                .trim()
                .chars()
                .take(64)
                .collect::<String>();
              let is_enabled = el.CurrentIsEnabled().map(|b| b.as_bool()).unwrap_or(true);
              let keep = is_interactive || (!name.is_empty() && role == "Text");
              if keep && (is_interactive || !name.is_empty()) {
                let dedup_key = (rect.left, rect.top, rw, rh, name.clone());
                if seen_rects.insert(dedup_key) {
                  let cx = rect.left + (rw as i32) / 2;
                  let cy = rect.top + (rh as i32) / 2;
                  let nx = (((cx - win.x) as f64 / win.width as f64) * 1000.0)
                    .round()
                    .clamp(0.0, 1000.0) as i32;
                  let ny = (((cy - win.y) as f64 / win.height as f64) * 1000.0)
                    .round()
                    .clamp(0.0, 1000.0) as i32;
                  // 密码框永远不读值（官方："A password field never shows its value"）。
                  let is_password = el.CurrentIsPassword().map(|b| b.as_bool()).unwrap_or(false);
                  let mut value = String::new();
                  if !is_password && matches!(role, "Edit" | "ComboBox" | "Document" | "Hyperlink") {
                    if let Ok(vp) =
                      el.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
                    {
                      if let Ok(v) = vp.CurrentValue() {
                        value = v.to_string().trim().chars().take(200).collect::<String>();
                      }
                    }
                  }
                  let mut states = Vec::new();
                  states.push(if is_enabled { "enabled" } else { "disabled" }.to_string());
                  let info = UiElementInfo {
                    number: 0,
                    name,
                    role: role.to_string(),
                    automation_id,
                    x: rect.left,
                    y: rect.top,
                    width: rw,
                    height: rh,
                    norm_center: [nx, ny],
                    is_enabled,
                    is_interactive,
                    value,
                    states,
                  };
                  collected.push((info, el.clone()));
                }
              }
            }
          }
        }
      }

      if depth < MAX_DEPTH {
        if let Ok(mut child) = walker.GetFirstChildElement(&el) {
          let mut siblings = 0usize;
          loop {
            queue.push_back((child.clone(), depth + 1));
            siblings += 1;
            if siblings >= 60 {
              break;
            }
            match walker.GetNextSiblingElement(&child) {
              Ok(next) => child = next,
              Err(_) => break,
            }
          }
        }
      }
    }

    collected.sort_by_key(|(e, _)| (e.y / 12, e.x));
    for (idx, (el, _)) in collected.iter_mut().enumerate() {
      el.number = idx + 1;
    }
    collected
  }
}

#[cfg(target_os = "windows")]
fn read_window_uia_elements(win: &WindowInfo) -> Vec<UiElementInfo> {
  collect_uia_elements_pairs(win)
    .into_iter()
    .map(|(e, _)| e)
    .collect()
}

#[cfg(not(target_os = "windows"))]
fn read_window_uia_elements(_win: &WindowInfo) -> Vec<UiElementInfo> {
  vec![]
}

/// 在窗口 UIA 树中找到编号为 `number` 的控件并执行闭包（用于 `ax_action` 等直接模式调用）。
#[cfg(target_os = "windows")]
fn with_uia_element<F>(win: &WindowInfo, number: usize, f: F) -> bool
where
  F: FnOnce(&windows::Win32::UI::Accessibility::IUIAutomationElement) -> bool,
{
  let pairs = collect_uia_elements_pairs(win);
  pairs
    .iter()
    .find(|(info, _)| info.number == number)
    .map(|(_, el)| f(el))
    .unwrap_or(false)
}

#[cfg(not(target_os = "windows"))]
fn with_uia_element<F>(_win: &WindowInfo, _number: usize, _f: F) -> bool
where
  F: FnOnce(&()) -> bool,
{
  false
}

/// 通过 UI Automation 直接执行控件的辅助功能动作（`invoke` / `toggle` / `select` / `expand` / `collapse`）。
#[cfg(target_os = "windows")]
fn uia_apply_ax_action(win: &WindowInfo, number: usize, ax_action: &str) -> bool {
  use windows::Win32::UI::Accessibility::{
    IUIAutomationExpandCollapsePattern, IUIAutomationInvokePattern,
    IUIAutomationSelectionItemPattern, IUIAutomationTogglePattern, UIA_ExpandCollapsePatternId,
    UIA_InvokePatternId, UIA_SelectionItemPatternId, UIA_TogglePatternId,
  };
  let act = ax_action.trim().to_ascii_lowercase();
  with_uia_element(win, number, |el| unsafe {
    match act.as_str() {
      "invoke" | "press" => el
        .GetCurrentPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId)
        .and_then(|p| p.Invoke())
        .is_ok(),
      "toggle" => el
        .GetCurrentPatternAs::<IUIAutomationTogglePattern>(UIA_TogglePatternId)
        .and_then(|p| p.Toggle())
        .is_ok(),
      "select" => el
        .GetCurrentPatternAs::<IUIAutomationSelectionItemPattern>(UIA_SelectionItemPatternId)
        .and_then(|p| p.Select())
        .is_ok(),
      "expand" => el
        .GetCurrentPatternAs::<IUIAutomationExpandCollapsePattern>(UIA_ExpandCollapsePatternId)
        .and_then(|p| p.Expand())
        .is_ok(),
      "collapse" => el
        .GetCurrentPatternAs::<IUIAutomationExpandCollapsePattern>(UIA_ExpandCollapsePatternId)
        .and_then(|p| p.Collapse())
        .is_ok(),
      _ => false,
    }
  })
}

#[cfg(not(target_os = "windows"))]
fn uia_apply_ax_action(_win: &WindowInfo, _number: usize, _ax_action: &str) -> bool {
  false
}

/// 在文件对话框（打开/保存）中通过 UIA 填写"文件名"编辑框并触发确认按钮。
/// 返回 (是否已设置文件名, 是否已触发按钮)。
#[cfg(target_os = "windows")]
fn uia_fill_file_dialog(dialog: &WindowInfo, file_path: &str, button_names: &[&str]) -> (bool, bool) {
  use windows::core::BSTR;
  use windows::Win32::UI::Accessibility::{
    IUIAutomationInvokePattern, IUIAutomationValuePattern, UIA_InvokePatternId, UIA_ValuePatternId,
  };
  let pairs = collect_uia_elements_pairs(dialog);
  let edit_idx = pairs
    .iter()
    .position(|(info, _)| info.role == "Edit" && info.automation_id == "1148")
    .or_else(|| pairs.iter().rposition(|(info, _)| info.role == "Edit"));
  let mut set_ok = false;
  if let Some(idx) = edit_idx {
    let el = &pairs[idx].1;
    unsafe {
      if let Ok(vp) = el.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId) {
        if vp.SetValue(&BSTR::from(file_path)).is_ok() {
          set_ok = true;
        }
      }
    }
  }
  let btn_idx = pairs.iter().position(|(info, _)| {
    if info.role != "Button" {
      return false;
    }
    let nm = info.name.to_ascii_lowercase();
    button_names
      .iter()
      .any(|b| nm == b.to_ascii_lowercase() || nm.starts_with(&b.to_ascii_lowercase()))
  });
  let mut clicked = false;
  if set_ok {
    if let Some(bidx) = btn_idx {
      let el = &pairs[bidx].1;
      unsafe {
        if let Ok(ip) = el.GetCurrentPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId) {
          clicked = ip.Invoke().is_ok();
        }
      }
    }
  }
  (set_ok, clicked)
}

#[cfg(not(target_os = "windows"))]
fn uia_fill_file_dialog(_dialog: &WindowInfo, _file_path: &str, _button_names: &[&str]) -> (bool, bool) {
  (false, false)
}

pub fn format_observation_tree(elements: &[UiElementInfo]) -> String {
  elements
    .iter()
    .map(|el| {
      let label = if el.name.is_empty() {
        el.automation_id.as_str()
      } else {
        el.name.as_str()
      };
      if label.is_empty() {
        format!("[{}] {} @({}, {})", el.number, el.role, el.norm_center[0], el.norm_center[1])
      } else {
        format!(
          "[{}] {} \"{}\" @({}, {})",
          el.number, el.role, label, el.norm_center[0], el.norm_center[1]
        )
      }
    })
    .collect::<Vec<_>>()
    .join("\n")
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
const DIGIT_5X7: [[u8; 7]; 10] = [
  [0b01110, 0b10001, 0b10011, 0b10101, 0b11001, 0b10001, 0b01110], // 0
  [0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110], // 1
  [0b01110, 0b10001, 0b00001, 0b00110, 0b01000, 0b10000, 0b11111], // 2
  [0b11110, 0b00001, 0b00001, 0b01110, 0b00001, 0b00001, 0b11110], // 3
  [0b00010, 0b00110, 0b01010, 0b10010, 0b11111, 0b00010, 0b00010], // 4
  [0b11111, 0b10000, 0b11110, 0b00001, 0b00001, 0b10001, 0b01110], // 5
  [0b01110, 0b10000, 0b11110, 0b10001, 0b10001, 0b10001, 0b01110], // 6
  [0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b01000, 0b01000], // 7
  [0b01110, 0b10001, 0b10001, 0b01110, 0b10001, 0b10001, 0b01110], // 8
  [0b01110, 0b10001, 0b10001, 0b01111, 0b00001, 0b00001, 0b01110], // 9
];

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub fn annotate_rgb_with_som(
  img: &mut image::RgbImage,
  win: &WindowInfo,
  elements: &[UiElementInfo],
) {
  use image::Rgb;
  if win.width == 0 || win.height == 0 || elements.is_empty() {
    return;
  }
  let iw = img.width();
  let ih = img.height();
  let sx = iw as f64 / win.width as f64;
  let sy = ih as f64 / win.height as f64;
  let border_color = Rgb([235u8, 45u8, 45u8]);
  let badge_bg = Rgb([210u8, 30u8, 30u8]);
  let badge_fg = Rgb([255u8, 255u8, 255u8]);

  for el in elements.iter().filter(|e| e.is_interactive).take(60) {
    let x0 = (((el.x - win.x) as f64) * sx).round().clamp(0.0, (iw.saturating_sub(1)) as f64) as u32;
    let y0 = (((el.y - win.y) as f64) * sy).round().clamp(0.0, (ih.saturating_sub(1)) as f64) as u32;
    let x1 = ((((el.x + el.width as i32) - win.x) as f64) * sx)
      .round()
      .clamp(0.0, (iw.saturating_sub(1)) as f64) as u32;
    let y1 = ((((el.y + el.height as i32) - win.y) as f64) * sy)
      .round()
      .clamp(0.0, (ih.saturating_sub(1)) as f64) as u32;
    if x1 <= x0 + 2 || y1 <= y0 + 2 {
      continue;
    }
    for x in x0..=x1 {
      img.put_pixel(x, y0, border_color);
      img.put_pixel(x, y1, border_color);
    }
    for y in y0..=y1 {
      img.put_pixel(x0, y, border_color);
      img.put_pixel(x1, y, border_color);
    }

    let num_str = el.number.to_string();
    let badge_w = (num_str.len() as u32) * 6 + 4;
    let badge_h = 11u32;
    let bx = x0.min(iw.saturating_sub(badge_w + 1));
    let by = y0.min(ih.saturating_sub(badge_h + 1));
    for dy in 0..badge_h {
      for dx in 0..badge_w {
        if bx + dx < iw && by + dy < ih {
          img.put_pixel(bx + dx, by + dy, badge_bg);
        }
      }
    }
    for (ci, ch) in num_str.chars().enumerate() {
      let Some(d) = ch.to_digit(10) else {
        continue;
      };
      let glyph = DIGIT_5X7[d as usize];
      let gx = bx + 2 + (ci as u32) * 6;
      let gy = by + 2;
      for (row_idx, row_bits) in glyph.iter().enumerate() {
        for col_idx in 0..5u32 {
          if (row_bits & (1 << (4 - col_idx))) != 0 {
            let px = gx + col_idx;
            let py = gy + row_idx as u32;
            if px < iw && py < ih {
              img.put_pixel(px, py, badge_fg);
            }
          }
        }
      }
    }
  }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn capture_target_jpeg(
  target: Option<&WindowInfo>,
  annotate: bool,
) -> Result<(Vec<u8>, u32, u32, String, Option<WindowInfo>, Vec<UiElementInfo>), String> {
  use image::codecs::jpeg::JpegEncoder;
  use image::imageops::FilterType;
  use image::DynamicImage;

  let mut chosen_win = target.cloned();
  let mut captured: Option<DynamicImage> = None;

  if let Some(ref winfo) = chosen_win {
    if let Ok(wins) = xcap::Window::all() {
      if let Some(win) = wins.into_iter().find(|w| {
        w.id()
          .map(|id| id.to_string() == winfo.window_id)
          .unwrap_or(false)
      }) {
        if let Ok(img) = win.capture_image() {
          captured = Some(DynamicImage::ImageRgba8(img));
        }
      }
    }
  }

  let target_kind = if captured.is_some() {
    "window".to_string()
  } else {
    chosen_win = None;
    let monitors = xcap::Monitor::all().map_err(|e| format!("枚举显示器失败: {e}"))?;
    let mon = monitors
      .iter()
      .find(|m| m.is_primary().unwrap_or(false))
      .or_else(|| monitors.first())
      .ok_or_else(|| "未找到可用显示器".to_string())?;
    let img = mon
      .capture_image()
      .map_err(|e| format!("屏幕截图失败: {e}"))?;
    captured = Some(DynamicImage::ImageRgba8(img));
    "screen".to_string()
  };

  let elements = chosen_win
    .as_ref()
    .map(read_window_uia_elements)
    .unwrap_or_default();

  let mut dyn_img = captured.ok_or_else(|| "未能获取图像".to_string())?;
  let max_w = 1280u32;
  if dyn_img.width() > max_w {
    let ratio = max_w as f64 / dyn_img.width() as f64;
    let new_h = ((dyn_img.height() as f64) * ratio).round().max(1.0) as u32;
    dyn_img = dyn_img.resize(max_w, new_h, FilterType::Triangle);
  }
  let w = dyn_img.width();
  let h = dyn_img.height();
  let mut rgb = dyn_img.to_rgb8();
  if annotate {
    if let Some(ref win) = chosen_win {
      annotate_rgb_with_som(&mut rgb, win, &elements);
    }
  }
  let mut buf = Vec::new();
  let mut enc = JpegEncoder::new_with_quality(&mut buf, 82);
  enc
    .encode_image(&rgb)
    .map_err(|e| format!("JPEG 编码失败: {e}"))?;
  Ok((buf, w, h, target_kind, chosen_win, elements))
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn resolve_coord_rect(target: Option<&WindowInfo>) -> Result<(i32, i32, u32, u32), String> {
  if let Some(w) = target {
    if w.width > 0 && w.height > 0 {
      return Ok((w.x, w.y, w.width, w.height));
    }
  }
  let monitors = xcap::Monitor::all().map_err(|e| format!("枚举显示器失败: {e}"))?;
  let mon = monitors
    .iter()
    .find(|m| m.is_primary().unwrap_or(false))
    .or_else(|| monitors.first())
    .ok_or_else(|| "未找到可用显示器".to_string())?;
  Ok((
    mon.x().unwrap_or(0),
    mon.y().unwrap_or(0),
    mon.width().unwrap_or(1920),
    mon.height().unwrap_or(1080),
  ))
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn map_enigo_key(name: &str) -> Result<enigo::Key, String> {
  use enigo::Key;
  let low = name.trim().to_ascii_lowercase();
  match low.as_str() {
    "enter" | "return" => Ok(Key::Return),
    "tab" => Ok(Key::Tab),
    "escape" | "esc" => Ok(Key::Escape),
    "backspace" => Ok(Key::Backspace),
    "delete" | "del" => Ok(Key::Delete),
    "space" => Ok(Key::Space),
    "up" | "arrowup" => Ok(Key::UpArrow),
    "down" | "arrowdown" => Ok(Key::DownArrow),
    "left" | "arrowleft" => Ok(Key::LeftArrow),
    "right" | "arrowright" => Ok(Key::RightArrow),
    "home" => Ok(Key::Home),
    "end" => Ok(Key::End),
    "pageup" => Ok(Key::PageUp),
    "pagedown" => Ok(Key::PageDown),
    "ctrl" | "control" => Ok(Key::Control),
    "alt" | "option" => Ok(Key::Alt),
    "shift" => Ok(Key::Shift),
    "meta" | "win" | "windows" | "super" | "cmd" | "command" => Ok(Key::Meta),
    "f1" => Ok(Key::F1),
    "f2" => Ok(Key::F2),
    "f3" => Ok(Key::F3),
    "f4" => Ok(Key::F4),
    "f5" => Ok(Key::F5),
    "f6" => Ok(Key::F6),
    "f7" => Ok(Key::F7),
    "f8" => Ok(Key::F8),
    "f9" => Ok(Key::F9),
    "f10" => Ok(Key::F10),
    "f11" => Ok(Key::F11),
    "f12" => Ok(Key::F12),
    _ => {
      let mut chars = name.chars();
      if let (Some(c), None) = (chars.next(), chars.next()) {
        Ok(Key::Unicode(c))
      } else {
        Err(format!("不支持的按键名: {name}"))
      }
    }
  }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn paste_text_with_clipboard_lease(text: &str) -> Result<(), String> {
  use enigo::{Direction, Enigo, Key, Keyboard, Settings};

  let mut clip = arboard::Clipboard::new().map_err(|e| format!("打开剪贴板失败: {e}"))?;
  let backup = clip.get_text().ok();
  clip
    .set_text(text.to_string())
    .map_err(|e| format!("写入剪贴板失败: {e}"))?;
  std::thread::sleep(Duration::from_millis(40));

  let mut enigo = Enigo::new(&Settings::default()).map_err(|e| format!("初始化输入设备失败: {e}"))?;
  let _ = enigo.key(Key::Control, Direction::Press);
  let _ = enigo.key(Key::Unicode('v'), Direction::Click);
  let _ = enigo.key(Key::Control, Direction::Release);
  std::thread::sleep(Duration::from_millis(80));

  if let Some(prev) = backup {
    let _ = clip.set_text(prev);
  }
  Ok(())
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn copy_path_recursive(
  src: &std::path::Path,
  dst: &std::path::Path,
  overwrite: bool,
) -> std::io::Result<u64> {
  if src.is_dir() {
    std::fs::create_dir_all(dst)?;
    let mut copied = 0u64;
    for entry in std::fs::read_dir(src)? {
      let entry = entry?;
      let child_src = entry.path();
      let child_dst = dst.join(entry.file_name());
      copied += copy_path_recursive(&child_src, &child_dst, overwrite)?;
    }
    Ok(copied)
  } else {
    if !overwrite && dst.exists() {
      return Err(std::io::Error::new(
        std::io::ErrorKind::AlreadyExists,
        format!("目标文件已存在: {}", dst.display()),
      ));
    }
    if let Some(parent) = dst.parent() {
      if !parent.as_os_str().is_empty() {
        std::fs::create_dir_all(parent)?;
      }
    }
    std::fs::copy(src, dst)?;
    Ok(1)
  }
}

use std::path::{Path, PathBuf};

/// 官方 `computer.observe` 的 `elements` 行格式：`<n> <role> '<label>' value='<value>' [<states>]`。
fn format_element_line(el: &UiElementInfo) -> String {
  let label = el.name.replace('\'', "’");
  let value = if el.value.is_empty() {
    String::new()
  } else {
    format!(" value='{}'", el.value.replace('\'', "’"))
  };
  let states = if el.states.is_empty() {
    String::new()
  } else {
    format!(" [{}]", el.states.join(", "))
  };
  format!("{} {} '{}'{}{}", el.number, el.role, label, value, states)
}

fn format_elements_lines(elements: &[UiElementInfo]) -> Vec<String> {
  elements.iter().map(format_element_line).collect()
}

/// `view=full` 的 `observation_tree`：节点含 id/parent_id/role/label/value/states/frame（frame 为窗口内 0-1000 归一坐标）。
fn elements_to_tree_nodes(elements: &[UiElementInfo], win: Option<&WindowInfo>) -> Vec<Value> {
  elements
    .iter()
    .map(|el| {
      let (l, t, r, b) = match win {
        Some(w) if w.width > 0 && w.height > 0 => (
          (((el.x - w.x) as f64 / w.width as f64) * 1000.0).round().clamp(0.0, 1000.0) as i32,
          (((el.y - w.y) as f64 / w.height as f64) * 1000.0).round().clamp(0.0, 1000.0) as i32,
          ((((el.x + el.width as i32) - w.x) as f64 / w.width as f64) * 1000.0)
            .round()
            .clamp(0.0, 1000.0) as i32,
          ((((el.y + el.height as i32) - w.y) as f64 / w.height as f64) * 1000.0)
            .round()
            .clamp(0.0, 1000.0) as i32,
        ),
        _ => (0, 0, 0, 0),
      };
      json!({
        "id": el.number,
        "parent_id": 0,
        "role": el.role,
        "label": el.name,
        "value": el.value,
        "states": el.states,
        "frame": [l, t, r, b],
      })
    })
    .collect()
}

fn element_signature(el: &UiElementInfo) -> (String, String, String, [i32; 2]) {
  (
    el.role.clone(),
    el.name.clone(),
    el.value.clone(),
    el.norm_center,
  )
}

/// `view=changes`：与同一窗口上一次观测对比，输出官方变化摘要结构。
fn compute_changes(prev: &ObservationRecord, cur: &[UiElementInfo]) -> Value {
  let prev_sigs: HashSet<_> = prev.elements.iter().map(element_signature).collect();
  let cur_sigs: HashSet<_> = cur.iter().map(element_signature).collect();
  let mut changed_controls = Vec::new();
  for el in cur {
    if let Some(old) = prev
      .elements
      .iter()
      .find(|o| o.number == el.number && o.role == el.role && o.norm_center == el.norm_center)
    {
      let mut diffs = Vec::new();
      if old.name != el.name {
        diffs.push(format!("label: '{}' -> '{}'", old.name, el.name));
      }
      if old.value != el.value {
        diffs.push("value changed".to_string());
      }
      if old.is_enabled != el.is_enabled {
        diffs.push(if el.is_enabled { "enabled" } else { "disabled" }.to_string());
      }
      if !diffs.is_empty() {
        changed_controls.push(json!({ "number": el.number, "role": el.role, "label": el.name, "changes": diffs }));
      }
    }
  }
  let newly_listed_elements: Vec<String> = cur
    .iter()
    .filter(|el| !prev_sigs.contains(&element_signature(el)))
    .map(format_element_line)
    .collect();
  let no_longer_observed_controls: Vec<String> = prev
    .elements
    .iter()
    .filter(|el| !cur_sigs.contains(&element_signature(el)))
    .map(format_element_line)
    .collect();
  let newly_observed_text: Vec<String> = cur
    .iter()
    .filter(|el| el.role == "Text" && !prev_sigs.contains(&element_signature(el)))
    .map(|el| el.name.clone())
    .collect();
  let no_longer_observed_text: Vec<String> = prev
    .elements
    .iter()
    .filter(|el| el.role == "Text" && !cur_sigs.contains(&element_signature(el)))
    .map(|el| el.name.clone())
    .collect();
  let status = if changed_controls.is_empty()
    && newly_listed_elements.is_empty()
    && no_longer_observed_controls.is_empty()
  {
    "no_change_observed"
  } else {
    "changes_observed"
  };
  json!({
    "status": status,
    "changed_controls": changed_controls,
    "newly_listed_elements": newly_listed_elements,
    "newly_observed_controls": newly_listed_elements,
    "no_longer_observed_controls": no_longer_observed_controls,
    "newly_observed_text": newly_observed_text,
    "no_longer_observed_text": no_longer_observed_text,
  })
}

fn observation_payload(
  obs_id: &str,
  session_id: Option<&str>,
  window: Option<&WindowInfo>,
  view: &str,
  elements: &[UiElementInfo],
  changes: Option<Value>,
  tree: Option<Vec<Value>>,
) -> Value {
  let mut v = json!({
    "ok": true,
    "observation_id": obs_id,
    "session_id": session_id,
    "window": window,
    "view": view,
    "elements": format_elements_lines(elements),
    "element_count": elements.len(),
    "truncated": false,
  });
  if let Some(ch) = changes {
    v["changes"] = ch;
  }
  if let Some(tr) = tree {
    v["observation_tree"] = json!(tr);
  }
  v
}

#[inline]
fn element_screen_center(el: &UiElementInfo) -> (i32, i32) {
  (
    el.x + (el.width as i32) / 2,
    el.y + (el.height as i32) / 2,
  )
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn parse_mouse_button(raw: Option<&str>) -> enigo::Button {
  match raw.unwrap_or("left").trim().to_ascii_lowercase().as_str() {
    "right" => enigo::Button::Right,
    "middle" | "center" => enigo::Button::Middle,
    _ => enigo::Button::Left,
  }
}

fn receipt_payload(
  action: &str,
  observed: bool,
  side_effect: &str,
  next_observation_id: Option<&str>,
  observation: Option<Value>,
  extra: Value,
) -> Value {
  let mut v = json!({
    "ok": true,
    "action": action,
    "state": if observed { "observed" } else { "dispatched_unconfirmed" },
    "side_effect": side_effect,
    "observed_effect": observed,
    "target_closed": false,
  });
  if let Some(oid) = next_observation_id {
    v["next_observation_id"] = json!(oid);
  }
  if let Some(obs) = observation {
    v["observation"] = obs;
  }
  if let Value::Object(map) = extra {
    for (k, val) in map {
      v[k] = val;
    }
  }
  v
}

fn refusal_suffix(retryable: bool, required_next: &str, side_effect: &str) -> String {
  format!(
    " [retryable={} required_next={} side_effect={}]",
    retryable, required_next, side_effect
  )
}

fn node_err(code: &str, message: impl Into<String>) -> NodeInvokeOutcome {
  NodeInvokeOutcome::Err {
    code: code.to_string(),
    message: message.into(),
  }
}

fn sha256_hex(bytes: &[u8]) -> String {
  use sha2::{Digest, Sha256};
  let digest = Sha256::digest(bytes);
  let mut out = String::with_capacity(64);
  for b in digest {
    out.push_str(&format!("{b:02x}"));
  }
  out
}

fn is_browser_app(app: &str) -> bool {
  let a = app.to_ascii_lowercase();
  ["msedge", "chrome", "firefox", "brave", "opera", "vivaldi", "iexplore", "webkit"]
    .iter()
    .any(|b| a.contains(b))
}

fn param_str<'a>(params: &'a Value, keys: &[&str]) -> Option<&'a str> {
  for k in keys {
    if let Some(s) = params.get(*k).and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()) {
      return Some(s);
    }
  }
  None
}

fn param_u64(params: &Value, keys: &[&str]) -> Option<u64> {
  for k in keys {
    if let Some(n) = params.get(*k).and_then(|v| v.as_u64()) {
      return Some(n);
    }
  }
  None
}

fn param_bool(params: &Value, keys: &[&str], default: bool) -> bool {
  for k in keys {
    if let Some(b) = params.get(*k).and_then(|v| v.as_bool()) {
      return b;
    }
  }
  default
}

fn param_duration_secs(params: &Value, key: &str, default: f64, max: f64) -> u64 {
  let secs = params
    .get(key)
    .and_then(|v| v.as_f64())
    .unwrap_or(default)
    .clamp(0.05, max);
  (secs * 1000.0).round() as u64
}

#[cfg(target_os = "windows")]
fn window_is_foreground(window_id: &str) -> bool {
  use windows::Win32::Foundation::HWND;
  use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
  let Ok(raw_id) = window_id.trim().parse::<isize>() else {
    return false;
  };
  unsafe { GetForegroundWindow() == HWND(raw_id as *mut core::ffi::c_void) }
}

#[cfg(not(target_os = "windows"))]
fn window_is_foreground(_window_id: &str) -> bool {
  false
}

#[cfg(target_os = "windows")]
fn window_is_hung(window_id: &str) -> bool {
  use windows::Win32::Foundation::HWND;
  use windows::Win32::UI::WindowsAndMessaging::IsHungAppWindow;
  let Ok(raw_id) = window_id.trim().parse::<isize>() else {
    return false;
  };
  unsafe { IsHungAppWindow(HWND(raw_id as *mut core::ffi::c_void)).as_bool() }
}

#[cfg(not(target_os = "windows"))]
fn window_is_hung(_window_id: &str) -> bool {
  false
}

#[cfg(target_os = "windows")]
fn window_class_name(window_id: &str) -> String {
  use windows::Win32::Foundation::HWND;
  use windows::Win32::UI::WindowsAndMessaging::GetClassNameW;
  let Ok(raw_id) = window_id.trim().parse::<isize>() else {
    return String::new();
  };
  let mut buf = [0u16; 128];
  let n = unsafe { GetClassNameW(HWND(raw_id as *mut core::ffi::c_void), &mut buf) };
  let len = (n as usize).min(buf.len());
  String::from_utf16_lossy(&buf[..len])
}

#[cfg(not(target_os = "windows"))]
fn window_class_name(_window_id: &str) -> String {
  String::new()
}

fn find_dialog_window(main: Option<&WindowInfo>) -> Option<WindowInfo> {
  let all = enumerate_windows(None).ok()?;
  let main_id = main.map(|w| w.window_id.as_str());
  let main_pid = main.map(|w| w.pid);
  all.into_iter().find(|w| {
    if Some(w.window_id.as_str()) == main_id {
      return false;
    }
    if let Some(pid) = main_pid {
      if w.pid != pid {
        return false;
      }
    }
    let title = w.title.to_ascii_lowercase();
    let cls = window_class_name(&w.window_id);
    w.is_focused
      && (cls.contains("#32770")
        || title.contains("open")
        || title.contains("save")
        || title.contains("打开")
        || title.contains("另存为")
        || title.contains("保存"))
  })
}

#[cfg(target_os = "windows")]
fn win32_window_rect(window_id: &str) -> Option<(i32, i32, i32, i32)> {
  use windows::Win32::Foundation::{HWND, RECT};
  use windows::Win32::UI::WindowsAndMessaging::GetWindowRect;
  let raw_id = window_id.trim().parse::<isize>().ok()?;
  let mut rect = RECT::default();
  unsafe { GetWindowRect(HWND(raw_id as *mut core::ffi::c_void), &mut rect).ok()? };
  Some((rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top))
}

#[cfg(not(target_os = "windows"))]
fn win32_window_rect(_window_id: &str) -> Option<(i32, i32, i32, i32)> {
  None
}

#[cfg(target_os = "windows")]
fn set_window_pos_win(window_id: &str, x: Option<i32>, y: Option<i32>, w: Option<i32>, h: Option<i32>) -> bool {
  use windows::Win32::Foundation::HWND;
  use windows::Win32::UI::WindowsAndMessaging::{SetWindowPos, SWP_NOACTIVATE, SWP_NOZORDER};
  let Ok(raw_id) = window_id.trim().parse::<isize>() else {
    return false;
  };
  let (cur_x, cur_y, cur_w, cur_h) = win32_window_rect(window_id).unwrap_or((0, 0, 800, 600));
  let nx = x.unwrap_or(cur_x);
  let ny = y.unwrap_or(cur_y);
  let nw = w.unwrap_or(cur_w).max(1);
  let nh = h.unwrap_or(cur_h).max(1);
  unsafe {
    SetWindowPos(
      HWND(raw_id as *mut core::ffi::c_void),
      None,
      nx,
      ny,
      nw,
      nh,
      SWP_NOZORDER | SWP_NOACTIVATE,
    )
    .is_ok()
  }
}

#[cfg(not(target_os = "windows"))]
fn set_window_pos_win(_window_id: &str, _x: Option<i32>, _y: Option<i32>, _w: Option<i32>, _h: Option<i32>) -> bool {
  false
}

#[cfg(target_os = "windows")]
fn show_window_cmd_win(window_id: &str, cmd: i32) -> bool {
  use windows::Win32::Foundation::HWND;
  use windows::Win32::UI::WindowsAndMessaging::ShowWindow;
  let Ok(raw_id) = window_id.trim().parse::<isize>() else {
    return false;
  };
  unsafe { ShowWindow(HWND(raw_id as *mut core::ffi::c_void), windows::Win32::UI::WindowsAndMessaging::SHOW_WINDOW_CMD(cmd)).as_bool() }
}

#[cfg(not(target_os = "windows"))]
fn show_window_cmd_win(_window_id: &str, _cmd: i32) -> bool {
  false
}

#[cfg(target_os = "windows")]
fn close_window_win(window_id: &str) -> bool {
  use windows::Win32::Foundation::HWND;
  use windows::Win32::UI::WindowsAndMessaging::{PostMessageW, WM_CLOSE};
  let Ok(raw_id) = window_id.trim().parse::<isize>() else {
    return false;
  };
  unsafe {
    PostMessageW(Some(HWND(raw_id as *mut core::ffi::c_void)), WM_CLOSE, Default::default(), Default::default()).is_ok()
  }
}

#[cfg(not(target_os = "windows"))]
fn close_window_win(_window_id: &str) -> bool {
  false
}

/// 将 `~` 展开为用户目录，并校验为绝对路径。
fn expand_pc_path(raw: &str) -> Option<PathBuf> {
  let trimmed = raw.trim();
  if trimmed.is_empty() {
    return None;
  }
  let expanded = if trimmed == "~" || trimmed.starts_with("~\\") || trimmed.starts_with("~/") {
    let home = std::env::var("USERPROFILE")
      .or_else(|_| std::env::var("HOME"))
      .ok()?;
    let tail = trimmed[1..].trim_start_matches(['\\', '/']);
    PathBuf::from(home).join(tail)
  } else {
    PathBuf::from(trimmed)
  };
  if !expanded.is_absolute() {
    return None;
  }
  Some(expanded)
}

/// 兼容 `~` 展开与既有调用方的相对路径解析。
fn resolve_pc_path_lenient(raw: &str) -> PathBuf {
  expand_pc_path(raw).unwrap_or_else(|| PathBuf::from(raw.trim()))
}

/// 对齐官方 7.19 文件沙箱：拒绝访问回收站（除 `files.restore` 外）、SSH/GPG/云私钥、系统 SAM 以及叠号自身账号库。
fn check_pc_path_allowed(path: &Path, action: &str) -> Result<(), NodeInvokeOutcome> {
  let norm = path.to_string_lossy().replace('/', "\\").to_ascii_lowercase();
  let segments: Vec<&str> = norm.split('\\').filter(|s| !s.is_empty()).collect();
  if segments
    .iter()
    .any(|seg| matches!(*seg, "$recycle.bin" | "recycler"))
  {
    return Err(node_err(
      "permission_denied",
      format!("{action} refuses direct access to the Recycle Bin."),
    ));
  }
  let restricted_dir = segments.iter().any(|seg| {
    matches!(
      *seg,
      ".ssh" | ".gnupg" | "com.ldjx.accountmanager"
    )
  }) || norm.contains("\\.aws\\credentials")
    || norm.contains("\\.kube\\config")
    || norm.contains("\\windows\\system32\\config\\sam")
    || norm.contains("\\windows\\system32\\config\\security");
  let fname = path
    .file_name()
    .and_then(|s| s.to_str())
    .unwrap_or("")
    .to_ascii_lowercase();
  let restricted_browser_cred = matches!(
    fname.as_str(),
    "login data" | "login data for account" | "key4.db" | "logins.json"
  ) || (fname == "cookies" && norm.contains("\\network\\cookies"));
  if restricted_dir || restricted_browser_cred {
    return Err(node_err(
      "permission_denied",
      format!("{action} refuses access to credential or protected system storage."),
    ));
  }
  Ok(())
}

/// 校验并安全启动 `computer.control open_app` 目标（严禁 `cmd /C` 防命令注入，URL 强制走公网 HTTP/HTTPS 校验）。
#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn launch_open_app_safely(target_app: &str) -> Result<(), (String, String)> {
  let trimmed = target_app.trim();
  if trimmed.is_empty() {
    return Err(("missing_arg".to_string(), "open_app requires non-empty \"app\"".to_string()));
  }
  if trimmed.chars().any(|c| {
    c.is_control() || matches!(c, '&' | '|' | ';' | '`' | '$' | '>' | '<' | '^' | '%')
  }) {
    return Err((
      "permission_denied".to_string(),
      "open_app target contains disallowed shell metacharacters".to_string(),
    ));
  }
  if trimmed.starts_with("\\\\") {
    return Err((
      "permission_denied".to_string(),
      "open_app refuses UNC network paths".to_string(),
    ));
  }
  if trimmed.contains("://")
    || (trimmed.contains(':')
      && !trimmed
        .as_bytes()
        .get(1)
        .map(|b| *b == b':')
        .unwrap_or(false))
  {
    let parsed = url::Url::parse(trimmed)
      .map_err(|_| ("invalid_params".to_string(), "open_app URL 格式无效".to_string()))?;
    if !is_public_http_url(&parsed) {
      return Err((
        "permission_denied".to_string(),
        "open_app only allows public http/https URLs".to_string(),
      ));
    }
    return open::that_detached(parsed.as_str())
      .map_err(|e| ("internal_error".to_string(), format!("打开网址失败: {e}")));
  }
  let candidate = resolve_pc_path_lenient(trimmed);
  if let Some(ext) = candidate.extension().and_then(|s| s.to_str()) {
    if matches!(
      ext.to_ascii_lowercase().as_str(),
      "bat" | "cmd" | "ps1" | "vbs" | "js" | "jse" | "wsf" | "msi" | "scr"
    ) {
      return Err((
        "permission_denied".to_string(),
        "open_app refuses script or installer files".to_string(),
      ));
    }
  }
  if let Ok(_child) = std::process::Command::new(&candidate).spawn() {
    return Ok(());
  }
  if !candidate.is_absolute() && !trimmed.contains(['\\', '/']) {
    if let Ok(_child) = std::process::Command::new(format!("{trimmed}.exe")).spawn() {
      return Ok(());
    }
  }
  if candidate.is_file() {
    return std::process::Command::new(&candidate)
      .spawn()
      .map(|_| ())
      .map_err(|e| ("internal_error".to_string(), format!("启动应用 {trimmed} 失败: {e}")));
  }
  Err((
    "not_found".to_string(),
    format!("未找到可执行应用: {trimmed}"),
  ))
}

/// 官方 `files.download` 的 `vm_path` 校验：只允许 VM home 下的相对路径，禁止 `..`、反斜杠、控制字符与不可见空白。
fn normalize_vm_path(raw: &str) -> Option<String> {
  let s = raw.trim();
  if s.is_empty() || s.len() > 1024 {
    return None;
  }
  if s.chars().any(|c| {
    c.is_control()
      || c == '\\'
      || c == '>'
      || c == '<'
      || c == '\u{2800}'
      || c == '\u{3164}'
      || c == '\u{FFA0}'
  }) {
    return None;
  }
  if s.starts_with('/') && !s.starts_with("/home/hatch/") {
    return None;
  }
  let rel = s
    .strip_prefix("~/")
    .or_else(|| s.strip_prefix("/home/hatch/"))
    .unwrap_or(s)
    .trim_start_matches('/');
  if rel.is_empty() {
    return None;
  }
  for seg in rel.split('/') {
    if seg.is_empty() || seg == "." || seg == ".." || seg.contains(':') {
      return None;
    }
  }
  Some(rel.to_string())
}

fn is_dangerous_download_name(path: &Path) -> bool {
  let Some(ext) = path.extension().and_then(|s| s.to_str()) else {
    return false;
  };
  matches!(
    ext.to_ascii_lowercase().as_str(),
    "exe" | "msi" | "bat" | "cmd" | "ps1" | "js" | "vbs" | "scr" | "com" | "dll" | "sh"
  )
}

/// Windows 下载文件标记（Zone.Identifier ADS），对齐官方 `quarantined` 语义。
fn mark_windows_zone_identifier(path: &Path) -> bool {
  #[cfg(target_os = "windows")]
  {
      let mut ads = path.as_os_str().to_os_string();
    ads.push(":Zone.Identifier");
    let ads_path = PathBuf::from(ads);
    std::fs::write(ads_path, "[ZoneTransfer]\r\nZoneId=3\r\n").is_ok()
  }
  #[cfg(not(target_os = "windows"))]
  {
    let _ = path;
    false
  }
}

/// 回收站 `$I` 文件解析：返回被删除前的原始绝对路径。
fn parse_recycle_bin_index(path: &Path) -> Option<String> {
  let bytes = std::fs::read(path).ok()?;
  if bytes.len() < 28 {
    return None;
  }
  let version = u64::from_le_bytes(bytes[0..8].try_into().ok()?);
  let (mut units, consumed) = if version >= 2 {
    let len = u32::from_le_bytes(bytes[24..28].try_into().ok()?) as usize;
    if len == 0 || len > 32768 || 28 + len * 2 > bytes.len() {
      return None;
    }
    let mut units = Vec::with_capacity(len);
    for chunk in bytes[28..28 + len * 2].chunks_exact(2) {
      units.push(u16::from_le_bytes([chunk[0], chunk[1]]));
    }
    (units, 28 + len * 2)
  } else {
    let end = (24 + 260 * 2).min(bytes.len());
    let mut units = Vec::with_capacity((end - 24) / 2);
    for chunk in bytes[24..end].chunks_exact(2) {
      units.push(u16::from_le_bytes([chunk[0], chunk[1]]));
    }
    (units, end)
  };
  let _ = consumed;
  while units.last() == Some(&0) {
    units.pop();
  }
  let raw = String::from_utf16_lossy(&units);
  let path_str = raw.strip_prefix("\\\\?\\").unwrap_or(&raw);
  if Path::new(path_str).is_absolute() {
    Some(path_str.to_string())
  } else {
    None
  }
}

fn same_pc_path(a: &str, b: &str) -> bool {
  let norm = |s: &str| s.replace('/', "\\").to_ascii_lowercase();
  norm(a) == norm(b)
}

fn find_recycle_bin_for_path(original_path: &str) -> Option<(std::path::PathBuf, std::path::PathBuf)> {
  let norm = original_path.replace('/', "\\").to_ascii_lowercase();
  let drives = ['C', 'D', 'E', 'F', 'G', 'H'];
  let mut best: Option<(std::time::SystemTime, std::path::PathBuf, std::path::PathBuf)> = None;
  for d in drives {
    let drive = format!("{d}:");
    let root = std::path::PathBuf::from(format!("{drive}\\$Recycle.Bin"));
    let Ok(sids) = std::fs::read_dir(&root) else {
      continue;
    };
    for sid in sids.flatten() {
      let sid_path = sid.path();
      if !sid_path.is_dir() {
        continue;
      }
      let Ok(items) = std::fs::read_dir(&sid_path) else {
        continue;
      };
      for item in items.flatten() {
        let name = item.file_name().to_string_lossy().to_string();
        if let Some(rest) = name.strip_prefix("$I") {
          if let Some(orig) = parse_recycle_bin_index(&item.path()) {
            if same_pc_path(&orig, &norm) {
              let data_path = sid_path.join(format!("$R{rest}"));
              let ts = item
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .unwrap_or(std::time::SystemTime::UNIX_EPOCH);
              if best.as_ref().map(|(t, _, _)| ts >= *t).unwrap_or(true) {
                best = Some((ts, item.path(), data_path));
              }
            }
          }
        }
      }
    }
  }
  best.map(|(_, index_path, data_path)| (index_path, data_path))
}

fn is_public_ip(ip: std::net::IpAddr) -> bool {
  match ip {
    std::net::IpAddr::V4(v4) => {
      let o = v4.octets();
      !(v4.is_unspecified()
        || v4.is_loopback()
        || v4.is_link_local()
        || v4.is_multicast()
        || v4.is_broadcast()
        || v4.is_private()
        || v4.is_documentation()
        || o[0] == 100 && (64..128).contains(&o[1])
        || o[0] == 0
        || o[0] == 169 && o[1] == 254)
    }
    std::net::IpAddr::V6(v6) => {
      if let Some(v4) = v6.to_ipv4_mapped() {
        return is_public_ip(std::net::IpAddr::V4(v4));
      }
      !(v6.is_unspecified()
        || v6.is_loopback()
        || v6.is_multicast()
        || v6.is_unique_local()
        || v6.is_unicast_link_local())
    }
  }
}

fn resolve_public_http_addrs(url: &url::Url) -> Option<(String, Vec<std::net::SocketAddr>)> {
  if !matches!(url.scheme(), "http" | "https") {
    return None;
  }
  let host = url.host_str().map(str::to_ascii_lowercase)?;
  if host == "localhost"
    || host.ends_with(".localhost")
    || host.ends_with(".local")
    || host.ends_with(".internal")
    || !host.contains('.')
  {
    return None;
  }
  let port = url.port_or_known_default().unwrap_or(443);
  if let Ok(ip) = host.parse::<std::net::IpAddr>() {
    if !is_public_ip(ip) {
      return None;
    }
    return Some((host, vec![std::net::SocketAddr::new(ip, port)]));
  }
  use std::net::ToSocketAddrs;
  let list: Vec<_> = (host.as_str(), port).to_socket_addrs().ok()?.collect();
  if list.is_empty() || !list.iter().all(|a| is_public_ip(a.ip())) {
    return None;
  }
  Some((host, list))
}

fn is_public_http_url(url: &url::Url) -> bool {
  resolve_public_http_addrs(url).is_some()
}

/// 逐跳校验公网地址 + 固定 DNS 结果 + 禁用系统代理 + 有界流式读取（防 302 内网 SSRF / DNS Rebinding / OOM）。
fn send_public_http_checked(
  url_str: &str,
  max_bytes: usize,
) -> Result<(u16, String, url::Url, url::Url, Vec<u8>, bool), (String, String)> {
  use std::io::Read as _;
  if url_str.len() > 2048 {
    return Err(("invalid_params".to_string(), "url 超过 2048 字符限制".to_string()));
  }
  let Ok(requested) = url::Url::parse(url_str) else {
    return Err(("invalid_params".to_string(), "url 格式无效".to_string()));
  };
  let mut current = requested.clone();
  for _hop in 0..=5 {
    let Some((host, addrs)) = resolve_public_http_addrs(&current) else {
      return Err((
        "permission_denied".to_string(),
        "只访问公网 http/https 地址；本机、内网或重定向到非公网地址均被拒绝 (address_refused)".to_string(),
      ));
    };
    let mut builder = reqwest::blocking::Client::builder()
      .timeout(Duration::from_secs(30))
      .redirect(reqwest::redirect::Policy::none())
      .no_proxy()
      .user_agent("Muse-Node/7.19.0.0");
    if host.parse::<std::net::IpAddr>().is_err() {
      builder = builder.resolve_to_addrs(&host, &addrs);
    }
    let client = builder
      .build()
      .map_err(|e| ("internal_error".to_string(), format!("HTTP 客户端初始化失败: {e}")))?;
    let resp = client
      .get(current.clone())
      .send()
      .map_err(|e| ("network_error".to_string(), format!("请求失败: {e}")))?;
    let status = resp.status().as_u16();
    if matches!(status, 301 | 302 | 303 | 307 | 308) {
      if let Some(loc) = resp.headers().get(reqwest::header::LOCATION).and_then(|v| v.to_str().ok()) {
        let next_url = current
          .join(loc.trim())
          .map_err(|_| ("network_error".to_string(), "重定向 Location 格式无效".to_string()))?;
        current = next_url;
        continue;
      }
    }
    let content_type = resp
      .headers()
      .get("content-type")
      .and_then(|v| v.to_str().ok())
      .unwrap_or("")
      .to_string();
    let cap = max_bytes.saturating_add(1);
    let mut buf = Vec::with_capacity(max_bytes.min(64 * 1024));
    resp
      .take(cap as u64)
      .read_to_end(&mut buf)
      .map_err(|e| ("network_error".to_string(), format!("读取响应失败: {e}")))?;
    let truncated = buf.len() > max_bytes;
    if truncated {
      buf.truncate(max_bytes);
    }
    return Ok((status, content_type, requested, current, buf, truncated));
  }
  Err(("network_error".to_string(), "重定向次数超过 5 次上限".to_string()))
}

/// 官方 `net.fetch` 与 `computer.control download` 共用的公网 HTTP GET（不带 Cookie/凭据）。
#[allow(clippy::too_many_arguments)]
fn fetch_public_http(
  url_str: &str,
  max_bytes: usize,
  save_to: Option<&Path>,
) -> Result<Value, (String, String)> {
  if let Some(dest) = save_to {
    if let Err(NodeInvokeOutcome::Err { code, message }) = check_pc_path_allowed(dest, "net.fetch") {
      return Err((code, message));
    }
    if dest.exists() {
      return Err(("invalid_params".to_string(), "save_to 目标文件已存在，绝不覆盖".to_string()));
    }
    if is_dangerous_download_name(dest) {
      return Err(("permission_denied".to_string(), "拒绝将响应保存为程序或脚本".to_string()));
    }
  }
  let (status, content_type, requested, final_url, slice, truncated) =
    send_public_http_checked(url_str, max_bytes)?;
  let is_text = content_type.starts_with("text/")
    || content_type.contains("+json")
    || content_type.contains("+xml")
    || matches!(
      content_type.split(';').next().unwrap_or("").trim().to_ascii_lowercase().as_str(),
      "application/json" | "application/xml" | "application/javascript" | "application/x-www-form-urlencoded"
    );
  let mut out = json!({
    "ok": true,
    "status": status,
    "content_type": content_type,
    "requested_url": requested.as_str(),
    "final_url": final_url.as_str(),
    "redirected": final_url.as_str() != requested.as_str(),
    "bytes": slice.len(),
    "truncated": truncated,
  });
  if let Some(dest) = save_to {
    if let Some(parent) = dest.parent() {
      if !parent.as_os_str().is_empty() {
        std::fs::create_dir_all(parent)
          .map_err(|e| ("io_error".to_string(), format!("创建目录失败: {e}")))?;
      }
    }
    std::fs::write(dest, &slice).map_err(|e| ("io_error".to_string(), format!("保存文件失败: {e}")))?;
    let quarantined = mark_windows_zone_identifier(dest);
    out["saved_path"] = json!(dest.display().to_string());
    out["quarantined"] = json!(quarantined);
  } else if is_text || (slice.is_empty() && !truncated) {
    out["text"] = json!(String::from_utf8_lossy(&slice).to_string());
  } else {
    return Err((
      "invalid_params".to_string(),
      "二进制响应不能作为文本返回，请改用 save_to 保存到新文件".to_string(),
    ));
  }
  Ok(out)
}

/// 构造 `/fs/upload` 的 multipart/form-data 请求体（字段与官方 `VmFileServer::Multipart` 一致，生成唯一 `uploads/` 路径）。
fn multipart_upload_body(file_name: &str, contents: &[u8], vm_rel_dir: &str) -> (String, Vec<u8>, String) {
  let rand_hex = Uuid::new_v4().simple().to_string();
  let boundary = format!("----MuseNodeBoundary{}", &rand_hex[..16]);
  let uniq_tag = &rand_hex[16..24];
  let safe = file_name
    .chars()
    .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') { c } else { '_' })
    .take(120)
    .collect::<String>();
  let safe = if safe.is_empty() { "file".to_string() } else { safe };
  let vm_path = format!("{vm_rel_dir}/{uniq_tag}-{safe}");
  let head = format!(
    "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{safe}\"\r\nContent-Type: application/octet-stream\r\n\r\n"
  );
  let mut body = Vec::with_capacity(contents.len() + head.len() + 512);
  body.extend_from_slice(head.as_bytes());
  body.extend_from_slice(contents);
  body.extend_from_slice(format!("\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"path\"\r\n\r\n{vm_path}\r\n").as_bytes());
  body.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"create_parent\"\r\n\r\ntrue\r\n").as_bytes());
  body.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"overwrite\"\r\n\r\nfalse\r\n").as_bytes());
  body.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
  (format!("multipart/form-data; boundary={boundary}"), body, vm_path)
}

/// 公网 HTTP GET，返回原始字节（供 `computer.control download`、`files.download` 使用）。
fn fetch_public_http_bytes(
  url_str: &str,
  max_bytes: usize,
) -> Result<(u16, String, String, Vec<u8>), (String, String)> {
  let (status, content_type, _requested, final_url, bytes, truncated) =
    send_public_http_checked(url_str, max_bytes)?;
  if truncated {
    return Err(("too_large".to_string(), format!("响应超过 {} 字节上限", max_bytes)));
  }
  Ok((status, content_type, final_url.to_string(), bytes))
}

/// 官方 7.19 `computer.control` 支持的动作全集（项目完整对齐动作名，含批量与窗口布局/文件面板）。
const COMPUTER_CONTROL_ACTIONS: &[&str] = &[
  "list_windows",
  "open_app",
  "activate",
  "click",
  "click_element",
  "focus",
  "type",
  "fill",
  "paste",
  "key",
  "move",
  "drag",
  "scroll",
  "wait",
  "hold_key",
  "release_key",
  "left_mouse_down",
  "left_mouse_up",
  "left_press",
  "set_window_frame",
  "move_window",
  "resize_window",
  "minimize_window",
  "maximize_window",
  "restore_window",
  "close_window",
  "download",
  "choose_file",
  "save_file",
];

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn parse_modifiers(v: Option<&Value>) -> Vec<enigo::Key> {
  let mut out = Vec::new();
  match v {
    Some(Value::Array(arr)) => {
      for m in arr {
        if let Some(s) = m.as_str() {
          if let Ok(k) = map_enigo_key(s) {
            out.push(k);
          }
        }
      }
    }
    Some(Value::String(s)) => {
      for part in s.split('+') {
        if let Ok(k) = map_enigo_key(part) {
          out.push(k);
        }
      }
    }
    _ => {}
  }
  out
}

fn modifier_names(v: Option<&Value>) -> Vec<String> {
  match v {
    Some(Value::Array(arr)) => arr.iter().filter_map(|x| x.as_str().map(str::to_string)).collect(),
    Some(Value::String(s)) => s.split('+').map(str::trim).filter(|s| !s.is_empty()).map(str::to_string).collect(),
    _ => vec![],
  }
}

/// 取得输入目标窗口并做官方 7.19 前置校验：
/// 1) 必须存在活跃 computer.session；2) 若提供 observation_id 必须仍有效；3) 应用不能无响应；
/// 4) 非窗口布局/等待动作要求目标窗口在前台（否则 `foreground_required`）。
fn resolve_input_target(
  state: &Arc<Mutex<NodeSessionState>>,
  params: &Value,
  require_foreground: bool,
) -> Result<(WindowInfo, String, Option<String>), NodeInvokeOutcome> {
  let st = state.lock().unwrap_or_else(|e| e.into_inner());
  let session_id = st.active_session().ok_or_else(|| {
    node_err(
      "observation_unavailable",
      format!(
        "computer.control only reads an active computer-use session, and none is open. Select the window with computer.control (for example action=activate app=<app>), which starts a session, then observe.{}",
        refusal_suffix(false, "activate", "none")
      ),
    )
  })?;
  let obs_ref = param_str(params, &["observation_id"]);
  if let Some(oid) = obs_ref {
    if st.observation_fresh(oid).is_none() {
      return Err(node_err(
        "stale_observation",
        format!(
          "observation_id 已失效或不存在，请先调用 computer.observe 或 screen.snap{}",
          refusal_suffix(true, "observe", "none")
        ),
      ));
    }
  }
  let target = st.resolve_target_window(obs_ref).ok_or_else(|| {
    node_err(
      "observation_unavailable",
      format!(
        "No window is selected. Select it with computer.control open_app or activate first.{}",
        refusal_suffix(false, "activate", "none")
      ),
    )
  })?;
  if window_is_hung(&target.window_id) {
    return Err(node_err(
      "app_not_responding",
      format!(
        "{} 无响应，computer control 未发送任何输入。请等待用户选择。{}",
        target.app,
        refusal_suffix(true, "report", "none")
      ),
    ));
  }
  if require_foreground && !window_is_foreground(&target.window_id) {
    return Err(node_err(
      "foreground_required",
      format!(
        "Another window is in front of the selected window ({}), so pointer or keyboard input would go there. Nothing was sent. Select it with activate app=\"{}\" window_id={} first.{}",
        target.title, target.app, target.window_id,
        refusal_suffix(false, "activate", "none")
      ),
    ));
  }
  let fresh_elements = st
    .resolve_observation_elements(obs_ref);
  Ok((target, session_id, obs_ref.map(str::to_string).filter(|_| !fresh_elements.is_empty())))
}

/// 输入后重新观测目标窗口，生成官方 7.19 回执（含 state/side_effect/observed_effect/target_closed/next_observation_id/observation/action_id）。
fn finish_input(
  state: &Arc<Mutex<NodeSessionState>>,
  target: Option<WindowInfo>,
  action: &str,
  side_effect: &str,
  extra: Value,
) -> NodeInvokeOutcome {
  let window_id = target.as_ref().map(|w| w.window_id.clone());
  let elements = target.as_ref().map(read_window_uia_elements).unwrap_or_default();
  let target_closed = window_id
    .as_deref()
    .map(|id| !enumerate_windows(None).map(|ws| ws.iter().any(|w| w.window_id == id)).unwrap_or(true))
    .unwrap_or(false);
  let (obs_id, session_id, obs_payload, action_id) = {
    let mut st = state.lock().unwrap_or_else(|e| e.into_inner());
    st.touch_activity();
    if target_closed {
      if let Some(ref id) = window_id {
        if st.selected_window.as_ref().map(|w| w.window_id.as_str()) == Some(id.as_str()) {
          st.selected_window = None;
        }
      }
    }
    let prev_changes = window_id
      .as_deref()
      .and_then(|wid| st.last_observation_for_window(wid))
      .map(|prev| compute_changes(prev, &elements));
    let obs_id = st.record_observation(target.clone(), elements.clone());
    let sid = st.active_session();
    let obs = observation_payload(&obs_id, sid.as_deref(), target.as_ref(), "compact", &elements, None, None);
    let aid = st.record_action_evidence(&obs_id, target.clone(), elements, prev_changes);
    (obs_id, sid, obs, aid)
  };
  let mut payload = receipt_payload(
    action,
    true,
    side_effect,
    Some(&obs_id),
    Some(obs_payload),
    extra,
  );
  payload["target_closed"] = json!(target_closed);
  payload["action_id"] = json!(action_id);
  payload["session_id"] = json!(session_id);
  NodeInvokeOutcome::Ok {
    payload,
    files: vec![],
  }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn execute_computer_control(
  state: &Arc<Mutex<NodeSessionState>>,
  req: &NodeInvokeRequest,
) -> NodeInvokeOutcome {
  let params = &req.params;
  let top_action = param_str(params, &["action"]).map(|s| s.to_ascii_lowercase());
  let batch = params.get("actions").and_then(|v| v.as_array());
  if top_action.is_some() && batch.is_some() {
    return node_err("unknown_arg", "computer.control accepts either action or actions, not both.");
  }
  {
    let mut st = state.lock().unwrap_or_else(|e| e.into_inner());
    st.expire_session_if_idle();
    st.touch_activity();
  }

  if let Some(steps) = batch {
    if steps.is_empty() {
      return node_err("missing_arg", "computer.control actions must be a non-empty array.");
    }
    if steps.len() > 20 {
      return node_err("invalid_params", format!("actions has {} items; maximum is 20.", steps.len()));
    }
    let mut current_obs = param_str(params, &["observation_id"]).map(str::to_string);
    let mut results = Vec::new();
    for (idx, step) in steps.iter().enumerate() {
      let Some(obj) = step.as_object() else {
        return node_err("wrong_type", format!("actions[{idx}] must be an object."));
      };
      let Some(step_action) = obj.get("action").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) else {
        return node_err("missing_arg", format!("actions[{idx}] missing action."));
      };
      let mut step_params = obj.clone();
      if let Some(ref oid) = current_obs {
        step_params.entry("observation_id").or_insert_with(|| json!(oid));
      }
      let step_req = NodeInvokeRequest {
        invoke_id: req.invoke_id.clone(),
        command_id: "computer.control".to_string(),
        params: Value::Object(step_params),
        timeout_ms: req.timeout_ms,
        approval_binding: req.approval_binding.clone(),
      };
      match execute_computer_control_single(state, &step_req) {
        NodeInvokeOutcome::Ok { payload, files } => {
          let ok = payload.get("ok").and_then(|v| v.as_bool()).unwrap_or(false);
          if let Some(next_oid) = payload.get("next_observation_id").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
            current_obs = Some(next_oid.to_string());
          }
          results.push(json!({ "index": idx, "action": step_action, "ok": ok, "result": payload }));
          if !ok {
            return NodeInvokeOutcome::Ok {
              payload: json!({ "ok": false, "action": "batch", "failed_index": idx, "steps": results, "error": payload }),
              files,
            };
          }
        }
        NodeInvokeOutcome::Err { code, message } => {
          return node_err(&code, format!("actions[{idx}]: {message}"));
        }
      }
    }
    return NodeInvokeOutcome::Ok {
      payload: json!({ "ok": true, "action": "batch", "count": results.len(), "steps": results }),
      files: vec![],
    };
  }

  let Some(action) = top_action else {
    return node_err("missing_arg", "computer.control requires action or actions.");
  };
  if !COMPUTER_CONTROL_ACTIONS.contains(&action.as_str()) {
    return node_err(
      "unsupported_action",
      format!("{action} is not an action. Available actions: {}", COMPUTER_CONTROL_ACTIONS.join(", ")),
    );
  }
  execute_computer_control_single(state, req)
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn execute_computer_control_single(
  state: &Arc<Mutex<NodeSessionState>>,
  req: &NodeInvokeRequest,
) -> NodeInvokeOutcome {
  use enigo::{Axis, Button, Coordinate, Direction, Enigo, Keyboard, Mouse, Settings};
  let params = &req.params;
  let action = param_str(params, &["action"]).unwrap_or("").to_ascii_lowercase();

  // 并发输入保护（官方 computer_busy）
  let _gui_guard = match gui_lock().try_lock() {
    Ok(g) => g,
    Err(_) => {
      return node_err(
        "computer_busy",
        format!(
          "Another computer-control request is still running, so this one was not started and no input was sent. Retry in a few seconds.{}",
          refusal_suffix(true, "observe", "none")
        ),
      );
    }
  };

  let window_input_action = matches!(
    action.as_str(),
    "click" | "click_element" | "focus" | "type" | "fill" | "paste" | "key" | "move" | "drag"
      | "scroll" | "left_press" | "hold_key" | "release_key" | "left_mouse_down" | "left_mouse_up"
      | "download" | "choose_file" | "save_file"
  );
  let layout_action = matches!(
    action.as_str(),
    "set_window_frame" | "move_window" | "resize_window" | "minimize_window" | "maximize_window"
      | "restore_window" | "close_window"
  );
  let needs_target = window_input_action || layout_action;
  let (target, _session_id, obs_ref) = if needs_target {
    match resolve_input_target(state, params, window_input_action) {
      Ok(v) => (Some(v.0), Some(v.1), v.2),
      Err(e) => return e,
    }
  } else {
    (None, None, None)
  };

  match action.as_str() {
    "list_windows" => {
      let app = param_str(params, &["app"]);
      match enumerate_windows(app) {
        Ok(windows) => {
          let mut apps: Vec<String> = Vec::new();
          for w in &windows {
            if !w.app.is_empty() && !apps.iter().any(|a| a.eq_ignore_ascii_case(&w.app)) {
              apps.push(w.app.clone());
            }
          }
          let frontmost_app = windows.iter().find(|w| w.is_focused).map(|w| w.app.clone());
          let current_target = { state.lock().unwrap_or_else(|e| e.into_inner()).selected_window.clone() };
          NodeInvokeOutcome::Ok {
            payload: json!({
              "ok": true,
              "action": "list_windows",
              "count": windows.len(),
              "windows": windows,
              "apps": apps,
              "current_target": current_target,
              "frontmost_app": frontmost_app,
            }),
            files: vec![],
          }
        }
        Err(e) => node_err("internal_error", e),
      }
    }
    "open_app" => {
      let app_or_url = param_str(params, &["app", "url"]);
      let Some(target_app) = app_or_url else {
        return node_err("missing_arg", "open_app requires non-empty \"app\"");
      };
      if let Err((code, msg)) = launch_open_app_safely(target_app) {
        return node_err(&code, msg);
      }
      std::thread::sleep(Duration::from_millis(700));
      let filter = target_app
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or(target_app)
        .trim()
        .to_ascii_lowercase();
      let matched = enumerate_windows(Some(&filter))
        .ok()
        .and_then(|v| v.iter().find(|w| w.is_focused).cloned().or_else(|| v.last().cloned()));
      let (sid, obs_id, obs_payload) = {
        let mut st = state.lock().unwrap_or_else(|e| e.into_inner());
        st.touch_activity();
        let sid = st.start_session(param_str(params, &["task"]));
        if let Some(ref w) = matched {
          let _ = focus_window_by_id(&w.window_id);
          st.selected_window = Some(w.clone());
        }
        let elements = matched.as_ref().map(read_window_uia_elements).unwrap_or_default();
        let oid = st.record_observation(matched.clone(), elements.clone());
        let obs = observation_payload(&oid, Some(&sid), matched.as_ref(), "compact", &elements, None, None);
        (sid, oid, obs)
      };
      let mut payload = receipt_payload("open_app", true, "dispatched", Some(&obs_id), Some(obs_payload), json!({}));
      payload["session_id"] = json!(sid);
      payload["window"] = json!(matched);
      NodeInvokeOutcome::Ok { payload, files: vec![] }
    }
    "activate" => {
      let win_id = param_str(params, &["window_id"]);
      let app = param_str(params, &["app"]);
      let title = param_str(params, &["title"]);
      if win_id.is_none() && app.is_none() && title.is_none() {
        return node_err("missing_arg", "activate requires window_id, app, or title.");
      }
      let should_focus = param_bool(params, &["focus"], true);
      let all = match enumerate_windows(None) {
        Ok(w) => w,
        Err(e) => return node_err("internal_error", e),
      };
      let found = all.into_iter().find(|w| {
        if let Some(id) = win_id {
          return w.window_id == id;
        }
        let mut matched = false;
        if let Some(t) = title {
          if !w.title.to_ascii_lowercase().contains(&t.to_ascii_lowercase()) {
            return false;
          }
          matched = true;
        }
        if let Some(a) = app {
          let a = a.to_ascii_lowercase();
          if !(w.app.to_ascii_lowercase().contains(&a) || w.title.to_ascii_lowercase().contains(&a)) {
            return false;
          }
          matched = true;
        }
        matched
      });
      let Some(win) = found else {
        return node_err(
          "observation_unavailable",
          format!("No matching window found to activate.{}", refusal_suffix(true, "list_windows", "none")),
        );
      };
      if should_focus {
        let _ = focus_window_by_id(&win.window_id);
      }
      let (sid, obs_id, obs_payload) = {
        let mut st = state.lock().unwrap_or_else(|e| e.into_inner());
        st.touch_activity();
        let sid = st.start_session(param_str(params, &["task"]));
        st.selected_window = Some(win.clone());
        let elements = read_window_uia_elements(&win);
        let oid = st.record_observation(Some(win.clone()), elements.clone());
        let obs = observation_payload(&oid, Some(&sid), Some(&win), "compact", &elements, None, None);
        (sid, oid, obs)
      };
      let mut payload = receipt_payload(
        "activate",
        true,
        if should_focus { "dispatched" } else { "none" },
        Some(&obs_id),
        Some(obs_payload),
        json!({ "focused": should_focus }),
      );
      payload["session_id"] = json!(sid);
      payload["window"] = json!(win);
      NodeInvokeOutcome::Ok { payload, files: vec![] }
    }
    "wait" => {
      let ms = params
        .get("duration")
        .and_then(|v| v.as_f64())
        .map(|s| (s.clamp(0.0, 10.0) * 1000.0).round() as u64)
        .or_else(|| param_u64(params, &["duration_ms"]))
        .unwrap_or(500)
        .clamp(50, 10_000);
      std::thread::sleep(Duration::from_millis(ms));
      let target = { state.lock().unwrap_or_else(|e| e.into_inner()).selected_window.clone() };
      finish_input(state, target, "wait", "none", json!({ "duration_ms": ms }))
    }
    "click_element" | "focus" => {
      let target = target.unwrap();
      let elements = state.lock().unwrap_or_else(|e| e.into_inner()).resolve_observation_elements(obs_ref.as_deref());
      let elem_num = param_u64(params, &["element_number"]).map(|n| n as usize);
      let label = param_str(params, &["label", "element"]);
      let ax_action = param_str(params, &["ax_action"]);
      let matched = elements.iter().find(|el| {
        if let Some(n) = elem_num {
          return el.number == n;
        }
        if let Some(lbl) = label {
          return el.name == lbl || el.name.to_ascii_lowercase().contains(&lbl.to_ascii_lowercase())
            || el.automation_id.to_ascii_lowercase().contains(&lbl.to_ascii_lowercase());
        }
        false
      }).cloned();
      let Some(el) = matched else {
        if action == "focus" {
          let _ = focus_window_by_id(&target.window_id);
          return finish_input(state, Some(target), "focus", "none", json!({}));
        }
        return node_err(
          "stale_observation",
          format!(
            "element_number {} 不在该观测中，请重新 observe{}",
            elem_num.unwrap_or(0),
            refusal_suffix(true, "observe", "none")
          ),
        );
      };
      if action == "click_element" {
        if let Some(ax) = ax_action {
          if !uia_apply_ax_action(&target, el.number, ax) {
            return node_err(
              "invalid_params",
              format!("控件 {} 不支持 ax_action={ax}", el.number),
            );
          }
          return finish_input(state, Some(target), "click_element", "dispatched", json!({ "ax_action": ax, "resolved_control": el }));
        }
      }
      let _ = focus_window_by_id(&target.window_id);
      std::thread::sleep(Duration::from_millis(40));
      let px = el.x + (el.width as i32) / 2;
      let py = el.y + (el.height as i32) / 2;
      let mods = parse_modifiers(params.get("modifiers"));
      let mut enigo = match Enigo::new(&Settings::default()) { Ok(v) => v, Err(e) => return node_err("internal_error", format!("初始化输入设备失败: {e}")) };
      for m in &mods {
        let _ = enigo.key(*m, Direction::Press);
      }
      let mut ok = true;
      if action == "click" || action == "click_element" {
        let btn = parse_mouse_button(param_str(params, &["button"]));
        let clicks = param_u64(params, &["click_count", "clicks"]).unwrap_or(1).clamp(1, 3);
        ok = enigo.move_mouse(px, py, Coordinate::Abs).is_ok();
        for _ in 0..clicks {
          if enigo.button(btn, Direction::Click).is_err() {
            ok = false;
            break;
          }
          std::thread::sleep(Duration::from_millis(50));
        }
      }
      for m in mods.iter().rev() {
        let _ = enigo.key(*m, Direction::Release);
      }
      if !ok {
        return node_err("internal_error", "鼠标操作失败");
      }
      finish_input(
        state,
        Some(target),
        &action,
        if action == "focus" { "none" } else { "dispatched" },
        json!({ "resolved_control": el, "resolved_coordinate": [px, py], "modifiers": modifier_names(params.get("modifiers")) }),
      )
    }
    "click" | "move" => {
      let target = target.unwrap();
      let mut el = None;
      let (px, py) = if let Some((nx, ny)) = parse_norm_pair(params.get("coordinate")) {
        let (ox, oy, ow, oh) = match resolve_coord_rect(Some(&target)) {
          Ok(r) => r,
          Err(e) => return node_err("internal_error", e),
        };
        (normalized_to_pixel(nx, ox, ow), normalized_to_pixel(ny, oy, oh))
      } else if let Some(num) = param_u64(params, &["element_number"]).map(|n| n as usize) {
        let elements = state.lock().unwrap_or_else(|e| e.into_inner()).resolve_observation_elements(obs_ref.as_deref());
        let Some(found) = elements.iter().find(|e| e.number == num).cloned() else {
          return node_err(
            "stale_observation",
            format!("element_number {num} 不在该观测中，请重新 observe{}", refusal_suffix(true, "observe", "none")),
          );
        };
        let center = element_screen_center(&found);
        el = Some(found);
        center
      } else if let Some(lbl) = param_str(params, &["element"]) {
        let elements = state.lock().unwrap_or_else(|e| e.into_inner()).resolve_observation_elements(obs_ref.as_deref());
        let Some(found) = elements
          .iter()
          .find(|e| {
            let low = lbl.to_ascii_lowercase();
            if let Some((role_part, name_part)) = low.split_once(':') {
              e.role.to_ascii_lowercase() == role_part.trim()
                && e.name.to_ascii_lowercase().contains(name_part.trim())
            } else {
              e.name.to_ascii_lowercase().contains(&low)
            }
          })
          .cloned()
        else {
          return node_err(
            "stale_observation",
            format!("未在当前观测中找到控件 \"{lbl}\"，请重新 observe{}", refusal_suffix(true, "observe", "none")),
          );
        };
        let center = element_screen_center(&found);
        el = Some(found);
        center
      } else {
        return node_err("invalid_params", format!("{action} requires coordinate or element_number"));
      };
      let mut enigo = match Enigo::new(&Settings::default()) { Ok(v) => v, Err(e) => return node_err("internal_error", format!("初始化输入设备失败: {e}")) };
      if enigo.move_mouse(px, py, Coordinate::Abs).is_err() {
        return node_err("internal_error", "移动鼠标失败");
      }
      let mods = parse_modifiers(params.get("modifiers"));
      for m in &mods {
        let _ = enigo.key(*m, Direction::Press);
      }
      if action == "click" {
        let btn = parse_mouse_button(param_str(params, &["button"]));
        let clicks = param_u64(params, &["click_count", "clicks"]).unwrap_or(1).clamp(1, 3);
        for _ in 0..clicks {
          if enigo.button(btn, Direction::Click).is_err() {
            for m in mods.iter().rev() {
              let _ = enigo.key(*m, Direction::Release);
            }
            return node_err("internal_error", "鼠标点击失败");
          }
          std::thread::sleep(Duration::from_millis(50));
        }
      }
      for m in mods.iter().rev() {
        let _ = enigo.key(*m, Direction::Release);
      }
      finish_input(
        state,
        Some(target),
        &action,
        if action == "move" { "none" } else { "dispatched" },
        json!({ "resolved_coordinate": [px, py], "resolved_control": el, "modifiers": modifier_names(params.get("modifiers")) }),
      )
    }
    "drag" => {
      let target = target.unwrap();
      let Some((sx, sy)) = parse_norm_pair(params.get("start_coordinate").or_else(|| params.get("coordinate"))) else {
        return node_err("invalid_params", "drag requires start_coordinate (or coordinate): [x, y]");
      };
      let Some((ex, ey)) = parse_norm_pair(params.get("end_coordinate")) else {
        return node_err("invalid_params", "drag requires end_coordinate: [x, y]");
      };
      let steps = param_u64(params, &["steps"]).unwrap_or(10).clamp(1, 60) as usize;
      let duration_ms = param_duration_secs(params, "duration", 0.4, 5.0);
      let (ox, oy, ow, oh) = match resolve_coord_rect(Some(&target)) { Ok(v) => v, Err(e) => return node_err("internal_error", e) };
      let (x1, y1) = (normalized_to_pixel(sx, ox, ow), normalized_to_pixel(sy, oy, oh));
      let (x2, y2) = (normalized_to_pixel(ex, ox, ow), normalized_to_pixel(ey, oy, oh));
      let mut enigo = match Enigo::new(&Settings::default()) { Ok(v) => v, Err(e) => return node_err("internal_error", format!("初始化输入设备失败: {e}")) };
      let mods = parse_modifiers(params.get("modifiers"));
      for m in &mods { let _ = enigo.key(*m, Direction::Press); }
      let _ = enigo.move_mouse(x1, y1, Coordinate::Abs);
      let _ = enigo.button(Button::Left, Direction::Press);
      let step_delay = (duration_ms / steps as u64).max(10);
      for i in 1..=steps {
        let t = i as f64 / steps as f64;
        let cx = (x1 as f64 + (x2 - x1) as f64 * t).round() as i32;
        let cy = (y1 as f64 + (y2 - y1) as f64 * t).round() as i32;
        let _ = enigo.move_mouse(cx, cy, Coordinate::Abs);
        std::thread::sleep(Duration::from_millis(step_delay));
      }
      let _ = enigo.button(Button::Left, Direction::Release);
      for m in mods.iter().rev() { let _ = enigo.key(*m, Direction::Release); }
      finish_input(state, Some(target), "drag", "dispatched", json!({ "start_coordinate": [sx, sy], "coordinate": [ex, ey] }))
    }
    "scroll" => {
      let target = target.unwrap();
      let dir = param_str(params, &["scroll_direction", "direction"]).unwrap_or("down").to_ascii_lowercase();
      let amount = param_u64(params, &["scroll_amount", "amount"]).unwrap_or(3).clamp(1, 30) as i32;
      let mut enigo = match Enigo::new(&Settings::default()) { Ok(v) => v, Err(e) => return node_err("internal_error", format!("初始化输入设备失败: {e}")) };
      if let Some((nx, ny)) = parse_norm_pair(params.get("coordinate")) {
        if let Ok((ox, oy, ow, oh)) = resolve_coord_rect(Some(&target)) {
          let _ = enigo.move_mouse(normalized_to_pixel(nx, ox, ow), normalized_to_pixel(ny, oy, oh), Coordinate::Abs);
        }
      } else if let Some(num) = param_u64(params, &["element_number"]).map(|n| n as usize) {
        let elements = state.lock().unwrap_or_else(|e| e.into_inner()).resolve_observation_elements(obs_ref.as_deref());
        let Some(el) = elements.iter().find(|e| e.number == num) else {
          return node_err(
            "stale_observation",
            format!("element_number {num} 不在该观测中，请重新 observe{}", refusal_suffix(true, "observe", "none")),
          );
        };
        let (px, py) = element_screen_center(el);
        let _ = enigo.move_mouse(px, py, Coordinate::Abs);
      }
      let (axis, signed) = match dir.as_str() {
        "up" => (Axis::Vertical, -amount),
        "left" => (Axis::Horizontal, -amount),
        "right" => (Axis::Horizontal, amount),
        _ => (Axis::Vertical, amount),
      };
      if enigo.scroll(signed, axis).is_err() {
        return node_err("internal_error", "滚动失败");
      }
      finish_input(state, Some(target), "scroll", "dispatched", json!({ "scroll_direction": dir, "scroll_amount": amount }))
    }
    "type" | "fill" | "paste" => {
      let target = target.unwrap();
      let submit = param_bool(params, &["submit"], false);
      if action == "fill" {
        let fields: Vec<(Option<usize>, String)> = match params.get("fields").and_then(|v| v.as_array()) {
          Some(arr) => arr
            .iter()
            .filter_map(|f| {
              let num = f.get("element_number").and_then(|v| v.as_u64()).map(|n| n as usize);
              let txt = f.get("text").and_then(|v| v.as_str())?;
              Some((num, txt.to_string()))
            })
            .collect(),
          None => vec![(
            param_u64(params, &["element_number"]).map(|n| n as usize),
            param_str(params, &["text"]).unwrap_or("").to_string(),
          )],
        };
        let mut results = Vec::new();
        for (num, text) in fields {
          if let Some(num) = num {
            let elements = state.lock().unwrap_or_else(|e| e.into_inner()).resolve_observation_elements(obs_ref.as_deref());
            let Some(el) = elements.iter().find(|e| e.number == num) else {
              return node_err(
                "stale_observation",
                format!("element_number {num} 不在该观测中，请重新 observe{}", refusal_suffix(true, "observe", "none")),
              );
            };
            let (px, py) = element_screen_center(el);
            let mut enigo = match Enigo::new(&Settings::default()) { Ok(v) => v, Err(e) => return node_err("internal_error", format!("初始化输入设备失败: {e}")) };
            let _ = enigo.move_mouse(px, py, Coordinate::Abs);
            let _ = enigo.button(Button::Left, Direction::Click);
            std::thread::sleep(Duration::from_millis(40));
          }
          let res = fill_text_field(&text, action == "fill");
          results.push(json!({ "element_number": num, "status": if res.is_ok() { "filled" } else { "failed" }, "message": res.err() }));
        }
        return finish_input(
          state,
          Some(target),
          "fill",
          "dispatched",
          json!({ "fill_fields": results, "submit": submit }),
        );
      }
      let Some(text) = param_str(params, &["text"]) else {
        return node_err("missing_arg", format!("{action} requires \"text\""));
      };
      if let Some(num) = param_u64(params, &["element_number"]).map(|n| n as usize) {
        let elements = state.lock().unwrap_or_else(|e| e.into_inner()).resolve_observation_elements(obs_ref.as_deref());
        let Some(el) = elements.iter().find(|e| e.number == num) else {
          return node_err(
            "stale_observation",
            format!("element_number {num} 不在该观测中，请重新 observe{}", refusal_suffix(true, "observe", "none")),
          );
        };
        let (px, py) = element_screen_center(el);
        let mut enigo = match Enigo::new(&Settings::default()) { Ok(v) => v, Err(e) => return node_err("internal_error", format!("初始化输入设备失败: {e}")) };
        let _ = enigo.move_mouse(px, py, Coordinate::Abs);
        let _ = enigo.button(Button::Left, Direction::Click);
        std::thread::sleep(Duration::from_millis(40));
      }
      let replace_all = param_bool(params, &["replace_all"], action == "fill");
      if let Err(e) = fill_text_field(text, replace_all) {
        return node_err("internal_error", e);
      }
      if submit {
        if let Ok(mut e) = Enigo::new(&Settings::default()) {
          let _ = e.key(enigo::Key::Return, Direction::Click);
        }
      }
      finish_input(
        state,
        Some(target),
        &action,
        "dispatched",
        json!({ "pasted_length": text.chars().count(), "clipboard_borrowed": action == "paste" || !text.is_ascii(), "replace_all": replace_all, "submit": submit }),
      )
    }
    "key" => {
      let target = target.unwrap();
      let chord = param_str(params, &["chord"]);
      let main_key = param_str(params, &["key"]);
      let mods = parse_modifiers(params.get("modifiers"));
      let (key_name, mut mod_keys) = if let Some(ch) = chord {
        let mut parts = ch.split('+').map(str::trim).filter(|s| !s.is_empty());
        let all: Vec<&str> = parts.by_ref().collect();
        let last = all.last().copied().unwrap_or("");
        let ms = all[..all.len().saturating_sub(1)]
          .iter()
          .filter_map(|s| map_enigo_key(s).ok())
          .collect();
        (last.to_string(), ms)
      } else {
        (main_key.unwrap_or("").to_string(), mods)
      };
      if key_name.is_empty() {
        return node_err("missing_arg", "key action requires \"key\" or \"chord\"");
      }
      let Ok(main) = map_enigo_key(&key_name) else {
        return node_err("invalid_params", format!("不支持的按键名: {key_name}"));
      };
      mod_keys.append(&mut parse_modifiers(params.get("modifiers")));
      let mut enigo = match Enigo::new(&Settings::default()) { Ok(v) => v, Err(e) => return node_err("internal_error", format!("初始化输入设备失败: {e}")) };
      for m in &mod_keys { let _ = enigo.key(*m, Direction::Press); }
      let res = enigo.key(main, Direction::Click);
      for m in mod_keys.iter().rev() { let _ = enigo.key(*m, Direction::Release); }
      if res.is_err() {
        return node_err("internal_error", "按键执行失败");
      }
      finish_input(state, Some(target), "key", "dispatched", json!({ "key": key_name, "modifiers": modifier_names(params.get("modifiers")) }))
    }
    "hold_key" | "release_key" => {
      let target = target.unwrap();
      let Some(text) = param_str(params, &["chord", "text", "key"]) else {
        return node_err("missing_arg", format!("{action} requires chord or text"));
      };
      let mut enigo = match Enigo::new(&Settings::default()) { Ok(v) => v, Err(e) => return node_err("internal_error", format!("初始化输入设备失败: {e}")) };
      let dir = if action == "hold_key" { Direction::Press } else { Direction::Release };
      for part in text.split('+').map(str::trim).filter(|s| !s.is_empty()) {
        let Ok(k) = map_enigo_key(part) else {
          return node_err("invalid_params", format!("invalid_key: {part}"));
        };
        let _ = enigo.key(k, dir);
      }
      finish_input(state, Some(target), &action, "none", json!({ "text": text }))
    }
    "left_mouse_down" | "left_mouse_up" | "left_press" => {
      let target = target.unwrap();
      let Some((nx, ny)) = parse_norm_pair(params.get("coordinate")) else {
        return node_err("invalid_params", format!("{action} requires coordinate: [x, y]"));
      };
      let (ox, oy, ow, oh) = match resolve_coord_rect(Some(&target)) { Ok(v) => v, Err(e) => return node_err("internal_error", e) };
      let (px, py) = (normalized_to_pixel(nx, ox, ow), normalized_to_pixel(ny, oy, oh));
      let mut enigo = match Enigo::new(&Settings::default()) { Ok(v) => v, Err(e) => return node_err("internal_error", format!("初始化输入设备失败: {e}")) };
      let _ = enigo.move_mouse(px, py, Coordinate::Abs);
      match action.as_str() {
        "left_mouse_down" => { let _ = enigo.button(Button::Left, Direction::Press); }
        "left_mouse_up" => { let _ = enigo.button(Button::Left, Direction::Release); }
        _ => {
          let ms = param_duration_secs(params, "duration", 1.0, 2.0);
          let _ = enigo.button(Button::Left, Direction::Press);
          std::thread::sleep(Duration::from_millis(ms));
          let _ = enigo.button(Button::Left, Direction::Release);
        }
      }
      finish_input(state, Some(target), &action, "dispatched", json!({ "coordinate": [nx, ny] }))
    }
    "set_window_frame" | "move_window" | "resize_window" | "minimize_window" | "maximize_window"
    | "restore_window" | "close_window" => {
      let target = target.unwrap();
      let cmd_ok = match action.as_str() {
        "set_window_frame" => {
          let Some(arr) = params.get("window_frame").and_then(|v| v.as_array()) else {
            return node_err("missing_arg", "set_window_frame requires window_frame [x, y, width, height]");
          };
          if arr.len() < 4 {
            return node_err("invalid_params", "window_frame needs 4 numbers");
          }
          set_window_pos_win(
            &target.window_id,
            arr[0].as_i64().map(|n| n as i32),
            arr[1].as_i64().map(|n| n as i32),
            arr[2].as_i64().map(|n| n as i32),
            arr[3].as_i64().map(|n| n as i32),
          )
        }
        "move_window" => {
          let Some(arr) = params.get("window_position").and_then(|v| v.as_array()) else {
            return node_err("missing_arg", "move_window requires window_position [x, y]");
          };
          if arr.len() < 2 {
            return node_err("invalid_params", "window_position needs 2 numbers");
          }
          set_window_pos_win(&target.window_id, arr[0].as_i64().map(|n| n as i32), arr[1].as_i64().map(|n| n as i32), None, None)
        }
        "resize_window" => {
          let Some(arr) = params.get("window_size").and_then(|v| v.as_array()) else {
            return node_err("missing_arg", "resize_window requires window_size [width, height]");
          };
          if arr.len() < 2 {
            return node_err("invalid_params", "window_size needs 2 numbers");
          }
          set_window_pos_win(&target.window_id, None, None, arr[0].as_i64().map(|n| n as i32), arr[1].as_i64().map(|n| n as i32))
        }
        "minimize_window" => show_window_cmd_win(&target.window_id, 6),
        "maximize_window" => show_window_cmd_win(&target.window_id, 3),
        "restore_window" => show_window_cmd_win(&target.window_id, 9),
        "close_window" => close_window_win(&target.window_id),
        _ => false,
      };
      if !cmd_ok {
        return node_err("temporarily_unavailable", format!("窗口操作 {action} 失败"));
      }
      finish_input(state, Some(target), &action, "dispatched", json!({}))
    }
    "download" => {
      let target = target.unwrap();
      let Some(num) = param_u64(params, &["element_number"]).map(|n| n as usize) else {
        return node_err("missing_arg", "download requires element_number and observation_id");
      };
      let elements = state.lock().unwrap_or_else(|e| e.into_inner()).resolve_observation_elements(obs_ref.as_deref());
      let Some(el) = elements.iter().find(|e| e.number == num) else {
        return node_err("stale_observation", format!("element_number {num} 不在当前观测中"));
      };
      if el.role != "Hyperlink" {
        return node_err(
          "invalid_params",
          format!(
            "Element {} isn't a link with an address, so nothing was downloaded. download takes the number of a link on the page; for an image, right-click it (click with button=right), click_element Save image as…, then send save_file.",
            el.number
          ),
        );
      }
      let href = el.value.strip_prefix("http://").or_else(|| el.value.strip_prefix("https://"))
        .map(|_| el.value.as_str())
        .or_else(|| {
          if el.name.starts_with("http://") || el.name.starts_with("https://") {
            Some(el.name.as_str())
          } else {
            None
          }
        });
      let Some(url) = href else {
        return node_err("invalid_params", "The link's address isn't http or https (no scheme), so nothing was downloaded.");
      };
      let (_, content_type, _, bytes) = match fetch_public_http_bytes(url, 50 * 1024 * 1024) {
        Ok(v) => v,
        Err((code, msg)) => return node_err(&code, msg),
      };
      let downloads = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .map(|h| PathBuf::from(h).join("Downloads"))
        .unwrap_or_else(|_| PathBuf::from("Downloads"));
      let parsed = url::Url::parse(url).ok();
      let raw_name = parsed
        .and_then(|u| u.path_segments().and_then(|s| s.last()).map(str::to_string))
        .unwrap_or_else(|| "download".to_string());
      let safe_name: String = raw_name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') { c } else { '_' })
        .take(100)
        .collect();
      let safe_name = if safe_name.is_empty() { "download".to_string() } else { safe_name };
      if is_dangerous_download_name(Path::new(&safe_name)) {
        return node_err("permission_denied", "拒绝保存程序或脚本文件");
      }
      let mut dest = downloads.join(&safe_name);
      let mut counter = 1;
      while dest.exists() {
        let stem = Path::new(&safe_name).file_stem().and_then(|s| s.to_str()).unwrap_or("download");
        let ext = Path::new(&safe_name).extension().and_then(|s| s.to_str()).unwrap_or("");
        let suffix = if ext.is_empty() { format!("_{counter}") } else { format!("_{counter}.{ext}") };
        dest = downloads.join(format!("{stem}{suffix}"));
        counter += 1;
      }
      if let Some(parent) = dest.parent() {
        let _ = std::fs::create_dir_all(parent);
      }
      if let Err(e) = std::fs::write(&dest, &bytes) {
        return node_err("io_error", format!("保存下载文件失败: {e}"));
      }
      let quarantined = mark_windows_zone_identifier(&dest);
      finish_input(
        state,
        Some(target),
        "download",
        "dispatched",
        json!({ "saved_path": dest.display().to_string(), "size": bytes.len(), "content_type": content_type, "quarantined": quarantined }),
      )
    }
    "choose_file" | "save_file" => {
      let target = target.unwrap();
      let Some(file_path) = param_str(params, &["file_path"]) else {
        return node_err("missing_arg", format!("{action} requires file_path"));
      };
      let path = match expand_pc_path(file_path) {
        Some(p) => p,
        None => return node_err("invalid_params", "file_path 必须是绝对路径（~ 表示用户目录）"),
      };
      if action == "choose_file" && !path.exists() {
        return node_err("missing_arg", format!("No file exists at {file_path}, so nothing was selected in the dialog."));
      }
      if action == "save_file" && is_dangerous_download_name(&path) {
        return node_err("permission_denied", "拒绝通过 save_file 保存程序或脚本");
      }
      let dialog = find_dialog_window(Some(&target));
      let Some(dialog) = dialog else {
        return node_err(
          "observation_unavailable",
          format!("未找到当前窗口的文件选择对话框，无法执行 {action}。{}", refusal_suffix(true, "observe", "none")),
        );
      };
      let _ = focus_window_by_id(&dialog.window_id);
      let buttons = if action == "choose_file" {
        &["Open", "打开", "OK", "确定"][..]
      } else {
        &["Save", "保存", "OK", "确定"][..]
      };
      let (set_ok, clicked) = uia_fill_file_dialog(&dialog, &path.display().to_string(), buttons);
      let mut submitted = clicked;
      if !submitted {
        // 键盘兜底：把绝对路径粘贴到对话框文件名框并回车
        let _ = paste_text_with_clipboard_lease(&path.display().to_string());
        if let Ok(mut enigo) = Enigo::new(&Settings::default()) {
          let _ = enigo.key(enigo::Key::Return, Direction::Click);
        }
        submitted = true;
      }
      let panel_closed = !enumerate_windows(None)
        .map(|ws| ws.iter().any(|w| w.window_id == dialog.window_id))
        .unwrap_or(false);
      if !set_ok && !panel_closed {
        return node_err(
          "invalid_params",
          format!(
            "The dialog took \"{file_path}\" but kept its Open/Save button disabled, so this app doesn't accept that file here. Nothing was opened, and the dialog is still open."
          ),
        );
      }
      let (saved_path, size) = if action == "save_file" {
        let sz = std::fs::metadata(&path).ok().map(|m| m.len());
        (Some(path.display().to_string()), sz)
      } else {
        (None, None)
      };
      finish_input(
        state,
        Some(target),
        &action,
        "dispatched",
        json!({ "panel_closed": panel_closed, "saved_path": saved_path, "size": size, "submitted": submitted }),
      )
    }
    _ => node_err("unsupported_action", format!("Unsupported computer.control action: {action}")),
  }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn fill_text_field(text: &str, replace_all: bool) -> Result<(), String> {
  use enigo::{Direction, Enigo, Key, Keyboard, Settings};
  if replace_all {
    let mut enigo = Enigo::new(&Settings::default()).map_err(|e| format!("初始化输入设备失败: {e}"))?;
    let _ = enigo.key(Key::Control, Direction::Press);
    let _ = enigo.key(Key::Unicode('a'), Direction::Click);
    let _ = enigo.key(Key::Control, Direction::Release);
    std::thread::sleep(Duration::from_millis(40));
  }
  let use_clipboard = !text.is_ascii() || text.contains('\n');
  if use_clipboard {
    paste_text_with_clipboard_lease(text)
  } else {
    Enigo::new(&Settings::default())
      .map_err(|e| format!("初始化输入设备失败: {e}"))
      .and_then(|mut enigo| enigo.text(text).map_err(|e| format!("键盘输入失败: {e}")))
  }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn execute_command_sync(
  state: &Arc<Mutex<NodeSessionState>>,
  req: &NodeInvokeRequest,
) -> NodeInvokeOutcome {
  match req.command_id.as_str() {
    "computer.session" => {
      let action = param_str(&req.params, &["action"]).unwrap_or("").to_ascii_lowercase();
      let mut st = state.lock().unwrap_or_else(|e| e.into_inner());
      st.expire_session_if_idle();
      match action.as_str() {
        "start" => {
          let sid = st.start_session(param_str(&req.params, &["task"]));
          NodeInvokeOutcome::Ok {
            payload: json!({
              "ok": true,
              "session_id": sid,
              "state": "started",
              "user_can_see_preview": true,
            }),
            files: vec![],
          }
        }
        "end" => {
          let requested = param_str(&req.params, &["session_id"]).map(str::to_string);
          let sid = requested.clone().or_else(|| st.session_id.clone());
          if requested.is_none() || st.session_id.as_deref() == requested.as_deref() {
            st.end_session();
          }
          NodeInvokeOutcome::Ok {
            payload: json!({
              "ok": true,
              "session_id": sid,
              "state": "ended",
              "user_can_see_preview": true,
            }),
            files: vec![],
          }
        }
        _ => node_err("invalid_params", "computer.session action must be \"start\" or \"end\"."),
      }
    }
    "screen.snap" => {
      let _gui_guard = match gui_lock().try_lock() {
        Ok(g) => g,
        Err(_) => return node_err("computer_busy", "Another computer-control request is still running."),
      };
      let (target, session_id) = {
        let mut st = state.lock().unwrap_or_else(|e| e.into_inner());
        st.expire_session_if_idle();
        (st.selected_window.clone(), st.active_session())
      };
      let Some(target) = target else {
        return node_err(
          "observation_unavailable",
          "No window is selected, and screen.snap never captures the whole screen. Select the window you need with computer.control open_app or activate (list_apps and list_windows name what is open), then run screen.snap again.",
        );
      };
      if session_id.is_none() {
        return node_err(
          "observation_unavailable",
          "screen.snap requires an active computer-use session. Select a window with computer.control open_app or activate first.",
        );
      }
      if window_is_hung(&target.window_id) {
        return node_err("app_not_responding", format!("{} 无响应，未采集截图", target.app));
      }
      if !window_is_foreground(&target.window_id) {
        return node_err(
          "foreground_required",
          format!(
            "Another window is in front of the selected window ({}). Nothing was sent. Select it with activate app=\"{}\" window_id={} first.",
            target.title, target.app, target.window_id
          ),
        );
      }
      let annotate = param_bool(&req.params, &["annotate"], true);
      match capture_target_jpeg(Some(&target), annotate) {
        Ok((jpeg, w, h, target_kind, win_opt, elements)) => {
          if target_kind != "window" {
            return node_err(
              "observation_unavailable",
              "The selected window is gone or can no longer be captured. Select a window with computer.control open_app or activate, then run screen.snap again.",
            );
          }
          let digest = sha256_hex(&jpeg);
          let obs_id = {
            let mut st = state.lock().unwrap_or_else(|e| e.into_inner());
            st.touch_activity();
            let prev_changes = win_opt
              .as_ref()
              .and_then(|w| st.last_observation_for_window(&w.window_id))
              .map(|prev| compute_changes(prev, &elements));
            let oid = st.record_observation(win_opt.clone(), elements.clone());
            st.record_action_evidence(&oid, win_opt.clone(), elements.clone(), prev_changes);
            oid
          };
          let mut payload = json!({
            "ok": true,
            "target": target_kind,
            "window": win_opt,
            "width": w,
            "height": h,
            "coordinate_space": "normalized_0_1000",
            "image_digest": digest,
            "observation_id": obs_id,
            "session_id": session_id,
            "elements": format_elements_lines(&elements),
            "element_count": elements.len(),
            "truncated": false,
          });
          let files = if is_browser_app(&target.app) {
            payload["image_warning"] = json!("browser_window_image_not_sent");
            vec![]
          } else {
            vec![NodeInvokeFile {
              data_base64: base64::engine::general_purpose::STANDARD.encode(&jpeg),
              mime_type: "image/jpeg".to_string(),
              name: "screenshot.jpg".to_string(),
            }]
          };
          NodeInvokeOutcome::Ok { payload, files }
        }
        Err(e) => node_err("internal_error", e),
      }
    }
    "computer.observe" => {
      let _gui_guard = match gui_lock().try_lock() {
        Ok(g) => g,
        Err(_) => return node_err("computer_busy", "Another computer-control request is still running."),
      };
      let view = param_str(&req.params, &["view"]).unwrap_or("compact").to_ascii_lowercase();
      let mode = param_str(&req.params, &["mode"]).unwrap_or("current").to_ascii_lowercase();
      let action_id = param_str(&req.params, &["action_id"]);
      if !matches!(view.as_str(), "compact" | "changes" | "full" | "controls" | "image") {
        return node_err("invalid_params", "view must be compact, changes, full, controls or image.");
      }
      if !matches!(mode.as_str(), "current" | "retained") {
        return node_err("invalid_params", "mode must be current or retained.");
      }
      if mode == "retained" {
        if view != "compact" && view != "changes" {
          return node_err("invalid_params", "mode=retained takes action_id from an input receipt and view=compact or changes, nothing else.");
        }
        let Some(aid) = action_id else {
          return node_err("unknown_arg", "action_id needs mode=retained.");
        };
        let st = state.lock().unwrap_or_else(|e| e.into_inner());
        let Some(ev) = st.get_action_evidence(aid) else {
          return node_err(
            "evidence_unavailable",
            "That action's evidence is unavailable: it expired after 2 minutes, was replaced by newer actions, or belongs to an ended computer session or one the user stopped. Read computer.observe for the current state.",
          );
        };
        let retained_changes = if view == "changes" {
          Some(ev.changes.clone().unwrap_or_else(|| json!({ "status": "baseline" })))
        } else {
          None
        };
        let mut payload = observation_payload(
          &ev.observation_id,
          st.active_session().as_deref(),
          ev.window.as_ref(),
          &view,
          &ev.elements,
          retained_changes,
          None,
        );
        if view == "changes" {
          let new_only = payload["changes"]["newly_listed_elements"]
            .as_array()
            .cloned()
            .unwrap_or_default();
          payload["elements"] = json!(new_only);
          payload["element_count"] = json!(new_only.len());
        }
        payload["mode"] = json!("retained");
        payload["historical"] = json!(true);
        payload["actionable"] = json!(false);
        payload["usage"] = json!("Historical evidence only. Its element numbers cannot be used for input. Read computer.observe for the current state.");
        return NodeInvokeOutcome::Ok { payload, files: vec![] };
      }
      if action_id.is_some() {
        return node_err("unknown_arg", "action_id needs mode=retained.");
      }

      let (session_id, selected) = {
        let mut st = state.lock().unwrap_or_else(|e| e.into_inner());
        st.expire_session_if_idle();
        st.touch_activity();
        (st.active_session(), st.selected_window.clone())
      };
      let Some(session_id) = session_id else {
        return node_err(
          "observation_unavailable",
          "computer.observe only reads an active computer-use session, and none is open. Select the window with computer.control (for example action=activate app=<app>), which starts a session, then observe.",
        );
      };
      if view == "image" {
        return execute_command_sync(
          state,
          &NodeInvokeRequest {
            invoke_id: req.invoke_id.clone(),
            command_id: "screen.snap".to_string(),
            params: req.params.clone(),
            timeout_ms: req.timeout_ms,
            approval_binding: req.approval_binding.clone(),
          },
        );
      }
      let Some(target) = selected else {
        return node_err(
          "observation_unavailable",
          "No window is selected. Select it with computer.control open_app or activate, then observe.",
        );
      };
      if window_is_hung(&target.window_id) {
        return node_err("app_not_responding", format!("{} 无响应，未读取控件", target.app));
      }
      let elements = read_window_uia_elements(&target);
      // 官方：当同一应用的新窗口在前台时自动跟随它，并在响应中报告 target_window_changed。
      let changed = enumerate_windows(None).ok().and_then(|ws| {
        ws.into_iter().find(|w| w.is_focused && w.pid == target.pid && w.window_id != target.window_id)
      });
      let (effective_target, elements, changed_info) = match changed {
        Some(w) => {
          let info = json!({
            "window_id": w.window_id,
            "previous_window_id": target.window_id,
            "reason": "child_window_opened",
          });
          let els = read_window_uia_elements(&w);
          (w, els, Some(info))
        }
        None => (target, elements, None),
      };
      let (obs_id, changes, tree) = {
        let mut st = state.lock().unwrap_or_else(|e| e.into_inner());
        let prev = st.last_observation_for_window(&effective_target.window_id).cloned();
        let changes = if view == "changes" {
          Some(
            prev
              .as_ref()
              .map(|p| compute_changes(p, &elements))
              .unwrap_or_else(|| json!({ "status": "baseline" })),
          )
        } else {
          None
        };
        let tree = if view == "full" || view == "controls" {
          Some(elements_to_tree_nodes(&elements, Some(&effective_target)))
        } else {
          None
        };
        let oid = st.record_observation(Some(effective_target.clone()), elements.clone());
        if changed_info.is_some() {
          st.selected_window = Some(effective_target.clone());
        }
        (oid, changes, tree)
      };
      let mut payload = observation_payload(
        &obs_id,
        Some(&session_id),
        Some(&effective_target),
        &view,
        &elements,
        changes,
        tree,
      );
      if view == "changes" {
        let new_only = payload["changes"]["newly_listed_elements"].as_array().cloned().unwrap_or_default();
        payload["elements"] = json!(new_only);
        payload["element_count"] = json!(new_only.len());
      }
      if let Some(ci) = changed_info {
        payload["target_window_changed"] = ci;
      }
      if let Some(num) = param_u64(&req.params, &["element_number"]) {
        if view == "full" {
          let sub: Vec<Value> = payload["observation_tree"]
            .as_array()
            .cloned()
            .unwrap_or_default()
            .into_iter()
            .filter(|n| n["id"].as_u64() == Some(num) || n["parent_id"].as_u64() == Some(num))
            .collect();
          payload["ax_tree"] = json!(sub);
        }
      }
      NodeInvokeOutcome::Ok { payload, files: vec![] }
    }
    "computer.control" => execute_computer_control(state, req),

    "files.list" => {
      let raw_path = req
        .params
        .get("path")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("C:\\");
      let root_buf = resolve_pc_path_lenient(raw_path);
      if let Err(e) = check_pc_path_allowed(&root_buf, "files.list") {
        return e;
      }
      let max_entries = req
        .params
        .get("max_entries")
        .or_else(|| req.params.get("limit"))
        .and_then(|v| v.as_u64())
        .unwrap_or(100)
        .clamp(1, 300) as usize;
      let offset = req
        .params
        .get("offset")
        .and_then(|v| v.as_u64())
        .unwrap_or(0) as usize;
      let recursive = req
        .params
        .get("recursive")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
      let query_low = req
        .params
        .get("query")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_ascii_lowercase());
      let root = root_buf.as_path();
      if !root.exists() {
        return NodeInvokeOutcome::Err {
          code: "io_error".to_string(),
          message: format!("目录不存在: {raw_path}"),
        };
      }
      let mut entries = Vec::new();
      let mut matched_skipped = 0usize;
      let mut truncated = false;
      if !recursive {
        match std::fs::read_dir(root) {
          Ok(rd) => {
            for item in rd.flatten() {
              let name = item.file_name().to_string_lossy().to_string();
              if let Some(ref q) = query_low {
                if !name.to_ascii_lowercase().contains(q) {
                  continue;
                }
              }
              if matched_skipped < offset {
                matched_skipped += 1;
                continue;
              }
              if entries.len() >= max_entries {
                truncated = true;
                break;
              }
              let meta = item.metadata().ok();
              let is_dir = meta.as_ref().map(|m| m.is_dir()).unwrap_or(false);
              let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
              entries.push(json!({
                "name": name,
                "is_dir": is_dir,
                "size_bytes": size,
              }));
            }
          }
          Err(e) => {
            return NodeInvokeOutcome::Err {
              code: "internal_error".to_string(),
              message: format!("读取目录 {raw_path} 失败: {e}"),
            };
          }
        }
      } else {
        let mut queue: std::collections::VecDeque<(std::path::PathBuf, usize)> =
          std::collections::VecDeque::new();
        queue.push_back((root.to_path_buf(), 0));
        let mut visited = 0usize;
        while let Some((dir, depth)) = queue.pop_front() {
          if visited >= 3000 || entries.len() >= max_entries {
            truncated = true;
            break;
          }
          let Ok(rd) = std::fs::read_dir(&dir) else {
            continue;
          };
          for item in rd.flatten() {
            visited += 1;
            let p = item.path();
            let rel = p
              .strip_prefix(root)
              .unwrap_or(&p)
              .to_string_lossy()
              .to_string();
            let meta = item.metadata().ok();
            let is_dir = meta.as_ref().map(|m| m.is_dir()).unwrap_or(false);
            let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
            let fname = item.file_name().to_string_lossy().to_string();
            if is_dir && depth < 5 && !matches!(fname.as_str(), ".git" | "node_modules" | "target") {
              queue.push_back((p, depth + 1));
            }
            if let Some(ref q) = query_low {
              if !rel.to_ascii_lowercase().contains(q) {
                continue;
              }
            }
            if matched_skipped < offset {
              matched_skipped += 1;
              continue;
            }
            if entries.len() >= max_entries {
              truncated = true;
              break;
            }
            entries.push(json!({
              "name": rel,
              "is_dir": is_dir,
              "size_bytes": size,
            }));
          }
        }
      }
      #[cfg(target_os = "windows")]
      let disk_info = {
        use std::os::windows::process::CommandExt as _;
        let mut out = Value::Null;
        if let Ok(output) = std::process::Command::new("powershell")
          .args([
            "-NoProfile",
            "-Command",
            "Get-PSDrive -PSProvider FileSystem | Select-Object Name,Used,Free | ConvertTo-Json -Compress",
          ])
          .creation_flags(0x08000000)
          .output()
        {
          if output.status.success() {
            if let Ok(parsed) = serde_json::from_slice::<Value>(&output.stdout) {
              out = parsed;
            }
          }
        }
        out
      };
      #[cfg(not(target_os = "windows"))]
      let disk_info = Value::Null;
      NodeInvokeOutcome::Ok {
        payload: json!({
          "ok": true,
          "path": root.display().to_string(),
          "offset": offset,
          "recursive": recursive,
          "count": entries.len(),
          "truncated": truncated,
          "entries": entries,
          "drives": disk_info,
        }),
        files: vec![],
      }
    }
    "files.read" => {
      use std::io::Read as _;
      let Some(raw_path) = req
        .params
        .get("path")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
      else {
        return NodeInvokeOutcome::Err {
          code: "invalid_params".to_string(),
          message: "files.read requires \"path\"".to_string(),
        };
      };
      let path_buf = resolve_pc_path_lenient(raw_path);
      if let Err(e) = check_pc_path_allowed(&path_buf, "files.read") {
        return e;
      }
      let max_bytes = req
        .params
        .get("max_bytes")
        .and_then(|v| v.as_u64())
        .unwrap_or(32_768)
        .clamp(256, 65_536) as usize;
      let line_offset = req
        .params
        .get("offset")
        .and_then(|v| v.as_u64())
        .map(|n| n.max(1) as usize);
      let line_limit = req
        .params
        .get("limit")
        .and_then(|v| v.as_u64())
        .map(|n| n.clamp(1, 5000) as usize);
      let read_cap: usize = if line_offset.is_some() || line_limit.is_some() {
        4 * 1024 * 1024
      } else {
        max_bytes
      };
      match std::fs::File::open(&path_buf) {
        Ok(file) => {
          let total_size = file.metadata().ok().map(|m| m.len()).unwrap_or(0);
          let mut buf = Vec::with_capacity(read_cap.min(65_536) + 1);
          if let Err(e) = file.take(read_cap as u64 + 1).read_to_end(&mut buf) {
            return NodeInvokeOutcome::Err {
              code: "internal_error".to_string(),
              message: format!("读取文件 {raw_path} 失败: {e}"),
            };
          }
          let mut truncated = buf.len() > read_cap;
          if truncated {
            buf.truncate(read_cap);
          }
          let full_text = String::from_utf8_lossy(&buf);
          let text = if line_offset.is_some() || line_limit.is_some() {
            let start_idx = line_offset.unwrap_or(1).saturating_sub(1);
            let lim = line_limit.unwrap_or(2000);
            let all_lines: Vec<&str> = full_text.lines().collect();
            if start_idx + lim < all_lines.len() {
              truncated = true;
            }
            let joined = all_lines
              .into_iter()
              .skip(start_idx)
              .take(lim)
              .collect::<Vec<_>>()
              .join("\n");
            if joined.len() > max_bytes {
              truncated = true;
              let mut end = max_bytes;
              while end > 0 && !joined.is_char_boundary(end) {
                end -= 1;
              }
              joined[..end].to_string()
            } else {
              joined
            }
          } else {
            if buf.len() > max_bytes {
              truncated = true;
            }
            String::from_utf8_lossy(&buf[..buf.len().min(max_bytes)]).to_string()
          };
          NodeInvokeOutcome::Ok {
            payload: json!({
              "ok": true,
              "path": path_buf.display().to_string(),
              "bytes": total_size.max(buf.len() as u64),
              "truncated": truncated,
              "content": text,
            }),
            files: vec![],
          }
        }
        Err(e) => NodeInvokeOutcome::Err {
          code: "internal_error".to_string(),
          message: format!("读取文件 {raw_path} 失败: {e}"),
        },
      }
    }
    "process.list" => {
      let filter_low = req
        .params
        .get("filter")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_ascii_lowercase());
      #[cfg(target_os = "windows")]
      let res = std::process::Command::new("powershell")
        .args([
          "-NoProfile",
          "-Command",
          "Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 80 Name,Id,WorkingSet64,MainWindowHandle | ConvertTo-Json -Compress",
        ])
        .output();
      #[cfg(not(target_os = "windows"))]
      let res: std::io::Result<std::process::Output> = Err(std::io::Error::new(
        std::io::ErrorKind::Unsupported,
        "unsupported",
      ));
      match res {
        Ok(out) if out.status.success() => {
          let raw = serde_json::from_slice::<Value>(&out.stdout).unwrap_or_else(|_| json!([]));
          let arr = match raw {
            Value::Array(a) => a,
            Value::Object(_) => vec![raw],
            _ => vec![],
          };
          let mut processes = Vec::new();
          for item in arr {
            let name = item.get("Name").and_then(|v| v.as_str()).unwrap_or("").to_string();
            if let Some(ref f) = filter_low {
              if !name.to_ascii_lowercase().contains(f) {
                continue;
              }
            }
            let pid = item.get("Id").and_then(|v| v.as_u64()).unwrap_or(0);
            let mem = item.get("WorkingSet64").and_then(|v| v.as_u64()).unwrap_or(0);
            let hwnd = item.get("MainWindowHandle").and_then(|v| v.as_i64()).unwrap_or(0);
            processes.push(json!({
              "name": name,
              "process_id": pid,
              "memory_bytes": mem,
              "has_window": hwnd != 0,
            }));
          }
          NodeInvokeOutcome::Ok {
            payload: json!({
              "ok": true,
              "count": processes.len(),
              "processes": processes,
            }),
            files: vec![],
          }
        }
        Ok(out) => NodeInvokeOutcome::Err {
          code: "internal_error".to_string(),
          message: format!("查询进程失败: {}", String::from_utf8_lossy(&out.stderr)),
        },
        Err(e) => NodeInvokeOutcome::Err {
          code: "internal_error".to_string(),
          message: format!("查询进程失败: {e}"),
        },
      }
    }
    "system.which" => {
      let Some(name) = req
        .params
        .get("name")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
      else {
        return NodeInvokeOutcome::Err {
          code: "invalid_params".to_string(),
          message: "system.which requires \"name\"".to_string(),
        };
      };
      if name.contains('/') || name.contains('\\') || name.contains(':') {
        return NodeInvokeOutcome::Err {
          code: "invalid_params".to_string(),
          message: "system.which expects a bare program name without path separators".to_string(),
        };
      }
      #[cfg(target_os = "windows")]
      let out = std::process::Command::new("where.exe").arg(name).output();
      #[cfg(not(target_os = "windows"))]
      let out = std::process::Command::new("which").arg(name).output();
      match out {
        Ok(o) => NodeInvokeOutcome::Ok {
          payload: json!({
            "stdout": String::from_utf8_lossy(&o.stdout).to_string(),
            "stderr": String::from_utf8_lossy(&o.stderr).to_string(),
            "exit_code": o.status.code().unwrap_or(1),
          }),
          files: vec![],
        },
        Err(e) => NodeInvokeOutcome::Err {
          code: "internal_error".to_string(),
          message: format!("查找程序失败: {e}"),
        },
      }
    }
    "files.write" => {
      let Some(path_raw) = req
        .params
        .get("path")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
      else {
        return NodeInvokeOutcome::Err {
          code: "invalid_params".to_string(),
          message: "files.write requires \"path\"".to_string(),
        };
      };
      let Some(content) = req.params.get("content").and_then(|v| v.as_str()) else {
        return NodeInvokeOutcome::Err {
          code: "invalid_params".to_string(),
          message: "files.write requires \"content\"".to_string(),
        };
      };
      let append = req
        .params
        .get("append")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
      let path = resolve_pc_path_lenient(path_raw);
      if let Err(e) = check_pc_path_allowed(&path, "files.write") {
        return e;
      }
      if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
          if let Err(e) = std::fs::create_dir_all(parent) {
            return NodeInvokeOutcome::Err {
              code: "io_error".to_string(),
              message: format!("创建目录失败: {e}"),
            };
          }
        }
      }
      let write_res = if append {
        use std::io::Write as _;
        std::fs::OpenOptions::new()
          .create(true)
          .append(true)
          .open(&path)
          .and_then(|mut f| f.write_all(content.as_bytes()))
      } else {
        std::fs::write(&path, content.as_bytes())
      };
      match write_res {
        Ok(()) => NodeInvokeOutcome::Ok {
          payload: json!({
            "ok": true,
            "path": path.to_string_lossy().to_string(),
            "bytes": content.len(),
            "append": append,
          }),
          files: vec![],
        },
        Err(e) => NodeInvokeOutcome::Err {
          code: "io_error".to_string(),
          message: format!("写入文件失败: {e}"),
        },
      }
    }
    "files.edit" => {
      let Some(path_raw) = req
        .params
        .get("path")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
      else {
        return NodeInvokeOutcome::Err {
          code: "invalid_params".to_string(),
          message: "files.edit requires \"path\"".to_string(),
        };
      };
      let Some(target) = req
        .params
        .get("old_text")
        .or_else(|| req.params.get("target"))
        .and_then(|v| v.as_str())
      else {
        return NodeInvokeOutcome::Err {
          code: "invalid_params".to_string(),
          message: "files.edit requires \"old_text\" (or \"target\")".to_string(),
        };
      };
      let Some(replacement) = req
        .params
        .get("new_text")
        .or_else(|| req.params.get("replacement"))
        .and_then(|v| v.as_str())
      else {
        return NodeInvokeOutcome::Err {
          code: "invalid_params".to_string(),
          message: "files.edit requires \"new_text\" (or \"replacement\")".to_string(),
        };
      };
      if target.is_empty() {
        return NodeInvokeOutcome::Err {
          code: "invalid_params".to_string(),
          message: "files.edit \"target\" cannot be empty".to_string(),
        };
      }
      let path = resolve_pc_path_lenient(path_raw);
      if let Err(e) = check_pc_path_allowed(&path, "files.edit") {
        return e;
      }
      let existing = match std::fs::read_to_string(&path) {
        Ok(s) => s,
        Err(e) => {
          return NodeInvokeOutcome::Err {
            code: "io_error".to_string(),
            message: format!("读取文件失败: {e}"),
          };
        }
      };
      let matches = existing.matches(target).count();
      if matches == 0 {
        return NodeInvokeOutcome::Err {
          code: "target_not_found".to_string(),
          message: "未在文件中找到匹配的目标文本".to_string(),
        };
      }
      let updated = existing.replace(target, replacement);
      if let Err(e) = std::fs::write(&path, updated.as_bytes()) {
        return NodeInvokeOutcome::Err {
          code: "io_error".to_string(),
          message: format!("写入文件失败: {e}"),
        };
      }
      NodeInvokeOutcome::Ok {
        payload: json!({
          "ok": true,
          "path": path.to_string_lossy().to_string(),
          "replacements": matches,
        }),
        files: vec![],
      }
    }
    "shell.exec" => {
      let Some(command) = req
        .params
        .get("command")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
      else {
        return NodeInvokeOutcome::Err {
          code: "invalid_params".to_string(),
          message: "shell.exec requires \"command\"".to_string(),
        };
      };
      let timeout_ms = req
        .params
        .get("timeout_ms")
        .and_then(|v| v.as_u64())
        .unwrap_or(30_000)
        .clamp(1_000, 120_000);
      let cwd_opt = req
        .params
        .get("cwd")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(std::path::PathBuf::from);
      if let Some(ref cwd) = cwd_opt {
        if !cwd.is_dir() {
          return NodeInvokeOutcome::Err {
            code: "invalid_params".to_string(),
            message: format!("工作目录不存在: {}", cwd.display()),
          };
        }
      }
      #[cfg(target_os = "windows")]
      let mut cmd = {
        use std::os::windows::process::CommandExt as _;
        let mut c = std::process::Command::new("powershell");
        c.args(["-NoProfile", "-NonInteractive", "-Command", command]);
        c.creation_flags(0x08000000); // CREATE_NO_WINDOW
        c
      };
      #[cfg(not(target_os = "windows"))]
      let mut cmd = {
        let mut c = std::process::Command::new("sh");
        c.args(["-c", command]);
        c
      };
      if let Some(ref cwd) = cwd_opt {
        cmd.current_dir(cwd);
      }
      if let Some((bus_url, bus_token)) = crate::muse_bus::MuseLocalBus::global().url_and_token() {
        cmd.env("DIEHAO_BUS_URL", bus_url);
        cmd.env("DIEHAO_BUS_TOKEN", bus_token);
      }
      cmd.stdout(std::process::Stdio::piped());
      cmd.stderr(std::process::Stdio::piped());
      let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
          return NodeInvokeOutcome::Err {
            code: "internal_error".to_string(),
            message: format!("启动命令失败: {e}"),
          };
        }
      };
      const MAX_OUT: usize = 32 * 1024;
      let stdout_pipe = child.stdout.take();
      let stderr_pipe = child.stderr.take();
      let read_capped = |pipe: Option<Box<dyn std::io::Read + Send>>| -> std::thread::JoinHandle<Vec<u8>> {
        std::thread::spawn(move || {
          let mut buf = Vec::new();
          if let Some(mut r) = pipe {
            let mut chunk = [0u8; 4096];
            loop {
              match r.read(&mut chunk) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                  if buf.len() <= MAX_OUT {
                    let take = n.min(MAX_OUT + 1 - buf.len());
                    buf.extend_from_slice(&chunk[..take]);
                  }
                }
              }
            }
          }
          buf
        })
      };
      let out_handle = read_capped(stdout_pipe.map(|p| Box::new(p) as Box<dyn std::io::Read + Send>));
      let err_handle = read_capped(stderr_pipe.map(|p| Box::new(p) as Box<dyn std::io::Read + Send>));

      let deadline = Instant::now() + Duration::from_millis(timeout_ms);
      let mut timed_out = false;
      let exit_status = loop {
        match child.try_wait() {
          Ok(Some(st)) => break Ok(st),
          Ok(None) => {
            if Instant::now() >= deadline {
              timed_out = true;
              let _ = child.kill();
              break child.wait();
            }
            std::thread::sleep(Duration::from_millis(50));
          }
          Err(e) => break Err(e),
        }
      };
      let stdout_bytes = out_handle.join().unwrap_or_default();
      let stderr_bytes = err_handle.join().unwrap_or_default();
      match exit_status {
        Ok(status) => {
          let trunc = |bytes: &[u8]| -> String {
            let s = String::from_utf8_lossy(bytes);
            if s.len() <= MAX_OUT {
              s.to_string()
            } else {
              let mut end = MAX_OUT;
              while end > 0 && !s.is_char_boundary(end) {
                end -= 1;
              }
              format!("{}...(truncated)", &s[..end])
            }
          };
          let o = std::process::Output {
            status,
            stdout: stdout_bytes,
            stderr: stderr_bytes,
          };
          NodeInvokeOutcome::Ok {
            payload: json!({
              "ok": !timed_out && o.status.success(),
              "timed_out": timed_out,
              "exit_code": o.status.code().unwrap_or(-1),
              "stdout": trunc(&o.stdout),
              "stderr": trunc(&o.stderr),
            }),
            files: vec![],
          }
        }
        Err(e) => NodeInvokeOutcome::Err {
          code: "internal_error".to_string(),
          message: format!("读取命令输出失败: {e}"),
        },
      }
    }
    "files.mkdir" => {
      let Some(path_raw) = req
        .params
        .get("path")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
      else {
        return NodeInvokeOutcome::Err {
          code: "invalid_params".to_string(),
          message: "files.mkdir requires \"path\"".to_string(),
        };
      };
      let dir_path = resolve_pc_path_lenient(path_raw);
      if let Err(e) = check_pc_path_allowed(&dir_path, "files.mkdir") {
        return e;
      }
      match std::fs::create_dir_all(&dir_path) {
        Ok(()) => NodeInvokeOutcome::Ok {
          payload: json!({ "ok": true, "path": dir_path.display().to_string() }),
          files: vec![],
        },
        Err(e) => NodeInvokeOutcome::Err {
          code: "io_error".to_string(),
          message: format!("创建目录失败: {e}"),
        },
      }
    }
    "files.copy" => {
      let src_raw = req
        .params
        .get("from_path")
        .or_else(|| req.params.get("source"))
        .or_else(|| req.params.get("from"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
      let dst_raw = req
        .params
        .get("to_path")
        .or_else(|| req.params.get("destination"))
        .or_else(|| req.params.get("to"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
      let (Some(src_raw), Some(dst_raw)) = (src_raw, dst_raw) else {
        return NodeInvokeOutcome::Err {
          code: "invalid_params".to_string(),
          message: "files.copy requires \"source\" and \"destination\"".to_string(),
        };
      };
      let src_path = resolve_pc_path_lenient(src_raw);
      let dst_path = resolve_pc_path_lenient(dst_raw);
      if let Err(e) = check_pc_path_allowed(&src_path, "files.copy") {
        return e;
      }
      if let Err(e) = check_pc_path_allowed(&dst_path, "files.copy") {
        return e;
      }
      let overwrite = req
        .params
        .get("overwrite")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
      match copy_path_recursive(&src_path, &dst_path, overwrite) {
        Ok(files_copied) => NodeInvokeOutcome::Ok {
          payload: json!({
            "ok": true,
            "source": src_raw,
            "destination": dst_raw,
            "files_copied": files_copied,
          }),
          files: vec![],
        },
        Err(e) => NodeInvokeOutcome::Err {
          code: "io_error".to_string(),
          message: format!("复制失败: {e}"),
        },
      }
    }
    "files.rename" => {
      let src_raw = req
        .params
        .get("from_path")
        .or_else(|| req.params.get("source"))
        .or_else(|| req.params.get("from"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
      let dst_raw = req
        .params
        .get("to_path")
        .or_else(|| req.params.get("destination"))
        .or_else(|| req.params.get("to"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
      let (Some(src_raw), Some(dst_raw)) = (src_raw, dst_raw) else {
        return NodeInvokeOutcome::Err {
          code: "invalid_params".to_string(),
          message: "files.rename requires \"source\" and \"destination\"".to_string(),
        };
      };
      let src_path = resolve_pc_path_lenient(src_raw);
      let dst_path = resolve_pc_path_lenient(dst_raw);
      if let Err(e) = check_pc_path_allowed(&src_path, "files.rename") {
        return e;
      }
      if let Err(e) = check_pc_path_allowed(&dst_path, "files.rename") {
        return e;
      }
      if let Some(parent) = dst_path.parent() {
        if !parent.as_os_str().is_empty() {
          let _ = std::fs::create_dir_all(parent);
        }
      }
      match std::fs::rename(&src_path, &dst_path) {
        Ok(()) => NodeInvokeOutcome::Ok {
          payload: json!({
            "ok": true,
            "source": src_raw,
            "destination": dst_raw,
          }),
          files: vec![],
        },
        Err(e) => NodeInvokeOutcome::Err {
          code: "io_error".to_string(),
          message: format!("重命名/移动失败: {e}"),
        },
      }
    }
    "files.delete" => {
      let paths: Vec<String> = if let Some(raw) = param_str(&req.params, &["paths_json"]) {
        match serde_json::from_str::<Value>(raw) {
          Ok(Value::Array(arr)) => arr
            .iter()
            .filter_map(|v| v.as_str().map(str::trim).filter(|s| !s.is_empty()).map(str::to_string))
            .collect(),
          _ => {
            return node_err("invalid_params", "files.delete paths_json must be a JSON array of paths");
          }
        }
      } else if let Some(raw) = param_str(&req.params, &["path"]) {
        vec![raw.to_string()]
      } else {
        return node_err("missing_arg", "files.delete requires \"path\" or \"paths_json\"");
      };
      if paths.is_empty() {
        return node_err("missing_arg", "files.delete requires at least one path");
      }
      let recursive = req
        .params
        .get("recursive")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
      let mut results = Vec::new();
      let mut removed = 0usize;
      let mut failed = 0usize;
      for path_raw in &paths {
        let resolved = resolve_pc_path_lenient(path_raw);
        if let Err(NodeInvokeOutcome::Err { message, .. }) = check_pc_path_allowed(&resolved, "files.delete") {
          failed += 1;
          results.push(json!({ "path": path_raw, "status": "permission_denied", "message": message }));
          continue;
        }
        let path = resolved.as_path();
        if !path.exists() {
          failed += 1;
          results.push(json!({ "path": path_raw, "status": "not_found" }));
          continue;
        }
        let res = if path.is_dir() {
          if recursive {
            std::fs::remove_dir_all(path)
          } else {
            std::fs::remove_dir(path)
          }
        } else {
          std::fs::remove_file(path)
        };
        match res {
          Ok(()) => {
            removed += 1;
            results.push(json!({ "path": path_raw, "status": "deleted" }));
          }
          Err(e) => {
            failed += 1;
            results.push(json!({ "path": path_raw, "status": "failed", "message": e.to_string() }));
          }
        }
      }
      NodeInvokeOutcome::Ok {
        payload: json!({
          "ok": removed > 0,
          "permanent": true,
          "requested_count": paths.len(),
          "removed_count": removed,
          "failed_count": failed,
          "results": results,
          "path": paths.first().cloned().unwrap_or_default(),
          "recursive": recursive,
        }),
        files: vec![],
      }
    }
    "files.trash" => {
      let paths: Vec<String> = if let Some(raw) = param_str(&req.params, &["paths_json"]) {
        match serde_json::from_str::<Value>(raw) {
          Ok(Value::Array(arr)) => arr
            .iter()
            .filter_map(|v| v.as_str().map(str::trim).filter(|s| !s.is_empty()).map(str::to_string))
            .collect(),
          _ => {
            return node_err("invalid_params", "files.trash paths_json must be a JSON array of paths");
          }
        }
      } else if let Some(raw) = param_str(&req.params, &["path"]) {
        vec![raw.to_string()]
      } else {
        return node_err("missing_arg", "files.trash requires \"path\" or \"paths_json\"");
      };
      if paths.is_empty() {
        return node_err("missing_arg", "files.trash requires at least one path");
      }
      #[cfg(target_os = "windows")]
      {
        use std::os::windows::process::CommandExt as _;
        let script = r#"
Add-Type -AssemblyName Microsoft.VisualBasic
$p = $env:MAAM_TRASH_PATH
if (Test-Path -LiteralPath $p -PathType Container) {
  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($p, 'OnlyErrorDialogs', 'SendToRecycleBin')
} else {
  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, 'OnlyErrorDialogs', 'SendToRecycleBin')
}
"#;
        let mut results = Vec::new();
        let mut removed = 0usize;
        let mut failed = 0usize;
        for path_raw in &paths {
          let resolved = resolve_pc_path_lenient(path_raw);
          if let Err(NodeInvokeOutcome::Err { message, .. }) = check_pc_path_allowed(&resolved, "files.trash") {
            failed += 1;
            results.push(json!({ "path": path_raw, "status": "permission_denied", "message": message }));
            continue;
          }
          let resolved_str = resolved.display().to_string();
          if !resolved.exists() {
            failed += 1;
            results.push(json!({ "path": path_raw, "status": "not_found" }));
            continue;
          }
          let run = std::process::Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", script])
            .env("MAAM_TRASH_PATH", &resolved_str)
            .creation_flags(0x08000000)
            .output();
          match run {
            Ok(o) if o.status.success() => {
              removed += 1;
              if let Some((index_path, data_path)) = find_recycle_bin_for_path(&resolved_str) {
                let mut st = state.lock().unwrap_or_else(|e| e.into_inner());
                st.trashed_items.push(TrashedRecord {
                  original_path: resolved_str.clone(),
                  index_path,
                  data_path,
                  trashed_at: Instant::now(),
                });
                if st.trashed_items.len() > 64 {
                  st.trashed_items.remove(0);
                }
              }
              results.push(json!({ "path": path_raw, "status": "trashed" }));
            }
            Ok(o) => {
              failed += 1;
              results.push(json!({
                "path": path_raw,
                "status": "failed",
                "message": String::from_utf8_lossy(&o.stderr).trim().to_string(),
              }));
            }
            Err(e) => {
              failed += 1;
              results.push(json!({ "path": path_raw, "status": "failed", "message": e.to_string() }));
            }
          }
        }
        NodeInvokeOutcome::Ok {
          payload: json!({
            "ok": removed > 0,
            "permanent": false,
            "requested_count": paths.len(),
            "removed_count": removed,
            "failed_count": failed,
            "results": results,
            "path": paths.first().cloned().unwrap_or_default(),
            "trashed": removed > 0,
          }),
          files: vec![],
        }
      }
      #[cfg(not(target_os = "windows"))]
      {
        let _ = state;
        NodeInvokeOutcome::Err {
          code: "unsupported".to_string(),
          message: "files.trash is only supported on Windows".to_string(),
        }
      }
    }
    "files.restore" => {
      let Some(raw) = param_str(&req.params, &["path"]) else {
        return node_err("missing_arg", "files.restore requires \"path\"");
      };
      let Some(dest) = expand_pc_path(raw) else {
        return node_err("invalid_params", "files.restore requires an absolute path");
      };
      if dest.exists() {
        return node_err("invalid_params", "目标路径已存在，files.restore 不会覆盖");
      }
      let dest_str = dest.display().to_string();
      let found = {
        let mut st = state.lock().unwrap_or_else(|e| e.into_inner());
        let idx = st
          .trashed_items
          .iter()
          .enumerate()
          .filter(|(_, r)| same_pc_path(&r.original_path, &dest_str) || same_pc_path(&r.original_path, raw))
          .max_by_key(|(idx, r)| (r.trashed_at, *idx))
          .map(|(idx, _)| idx);
        idx.map(|i| st.trashed_items.remove(i))
      };
      let Some(record) = found else {
        return node_err(
          "not_trashed_by_node",
          "Only items files.trash moved to the Recycle Bin since Muse started can be put back, and this one was not. Nothing was changed.",
        );
      };
      if !record.data_path.exists() {
        return node_err("not_trashed_by_node", "回收站中的原始项目已不存在，无法恢复。");
      }
      if let Some(parent) = dest.parent() {
        if !parent.as_os_str().is_empty() {
          if let Err(e) = std::fs::create_dir_all(parent) {
            return node_err("io_error", format!("创建目标目录失败: {e}"));
          }
        }
      }
      match std::fs::rename(&record.data_path, &dest) {
        Ok(()) => {
          let _ = std::fs::remove_file(&record.index_path);
          NodeInvokeOutcome::Ok {
            payload: json!({ "ok": true, "path": raw }),
            files: vec![],
          }
        }
        Err(e) => NodeInvokeOutcome::Err {
          code: "io_error".to_string(),
          message: format!("恢复回收站项目失败: {e}"),
        },
      }
    }
    "files.search" => {
      let Some(root_raw) = req
        .params
        .get("path")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
      else {
        return NodeInvokeOutcome::Err {
          code: "invalid_params".to_string(),
          message: "files.search requires \"path\"".to_string(),
        };
      };
      let query_raw = req
        .params
        .get("query")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
      let recursive = req
        .params
        .get("recursive")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
      let max_results = req
        .params
        .get("max_results")
        .or_else(|| req.params.get("limit"))
        .and_then(|v| v.as_u64())
        .unwrap_or(50)
        .clamp(1, 200) as usize;
      let content_search = req
        .params
        .get("content_search")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
      let query_low = query_raw.to_ascii_lowercase();
      let root_buf = resolve_pc_path_lenient(root_raw);
      if let Err(e) = check_pc_path_allowed(&root_buf, "files.search") {
        return e;
      }
      let root = root_buf.as_path();
      if !root.is_dir() {
        return NodeInvokeOutcome::Err {
          code: "invalid_params".to_string(),
          message: format!("搜索根目录不存在: {root_raw}"),
        };
      }
      let mut matches = Vec::new();
      let mut queue: std::collections::VecDeque<(std::path::PathBuf, usize)> =
        std::collections::VecDeque::new();
      queue.push_back((root.to_path_buf(), 0));
      let mut visited = 0usize;
      let mut truncated = false;
      while let Some((dir, depth)) = queue.pop_front() {
        if visited >= 5000 || matches.len() >= max_results {
          truncated = true;
          break;
        }
        let Ok(rd) = std::fs::read_dir(&dir) else {
          continue;
        };
        for item in rd.flatten() {
          visited += 1;
          let p = item.path();
          let fname = item.file_name().to_string_lossy().to_string();
          let meta = item.metadata().ok();
          let is_dir = meta.as_ref().map(|m| m.is_dir()).unwrap_or(false);
          let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
          if is_dir {
            if recursive && depth < 8 && !matches!(fname.as_str(), ".git" | "node_modules" | "target" | ".venv") {
              queue.push_back((p.clone(), depth + 1));
            }
          }
          if fname.to_ascii_lowercase().contains(&query_low) {
            matches.push(json!({
              "path": p.to_string_lossy().to_string(),
              "is_dir": is_dir,
              "size_bytes": size,
              "match_type": "name",
            }));
          } else if content_search && !is_dir && size <= 256 * 1024 {
            if let Ok(text) = std::fs::read_to_string(&p) {
              for (idx, line) in text.lines().enumerate() {
                if line.to_ascii_lowercase().contains(&query_low) {
                  let snippet: String = line.chars().take(180).collect();
                  matches.push(json!({
                    "path": p.to_string_lossy().to_string(),
                    "is_dir": false,
                    "size_bytes": size,
                    "match_type": "content",
                    "line": idx + 1,
                    "snippet": snippet,
                  }));
                  break;
                }
              }
            }
          }
          if matches.len() >= max_results {
            truncated = true;
            break;
          }
        }
      }
      NodeInvokeOutcome::Ok {
        payload: json!({
          "ok": true,
          "path": root_raw,
          "query": query_raw,
          "count": matches.len(),
          "truncated": truncated,
          "matches": matches,
        }),
        files: vec![],
      }
    }
    "clipboard.read" => match arboard::Clipboard::new().and_then(|mut c| c.get_text()) {
      Ok(text) => NodeInvokeOutcome::Ok {
        payload: json!({
          "ok": true,
          "length": text.len(),
          "text": text,
        }),
        files: vec![],
      },
      Err(e) => NodeInvokeOutcome::Err {
        code: "internal_error".to_string(),
        message: format!("读取剪贴板失败: {e}"),
      },
    },
    "clipboard.write" => {
      let Some(text) = req.params.get("text").and_then(|v| v.as_str()) else {
        return NodeInvokeOutcome::Err {
          code: "invalid_params".to_string(),
          message: "clipboard.write requires \"text\"".to_string(),
        };
      };
      match arboard::Clipboard::new() {
        Ok(mut clip) => {
          let prev = clip.get_text().ok();
          if let Some(ref p) = prev {
            state.lock().unwrap_or_else(|e| e.into_inner()).clipboard_backup = Some(p.clone());
          }
          match clip.set_text(text.to_string()) {
            Ok(()) => NodeInvokeOutcome::Ok {
              payload: json!({
                "ok": true,
                "length": text.len(),
                "backup_saved": prev.is_some(),
              }),
              files: vec![],
            },
            Err(e) => NodeInvokeOutcome::Err {
              code: "internal_error".to_string(),
              message: format!("写入剪贴板失败: {e}"),
            },
          }
        }
        Err(e) => NodeInvokeOutcome::Err {
          code: "internal_error".to_string(),
          message: format!("打开剪贴板失败: {e}"),
        },
      }
    }
    "clipboard.restore" => {
      let backup = state.lock().unwrap_or_else(|e| e.into_inner()).clipboard_backup.take();
      let Some(prev) = backup else {
        return NodeInvokeOutcome::Ok {
          payload: json!({ "ok": true, "restored": false }),
          files: vec![],
        };
      };
      match arboard::Clipboard::new().and_then(|mut c| c.set_text(prev)) {
        Ok(()) => NodeInvokeOutcome::Ok {
          payload: json!({ "ok": true, "restored": true }),
          files: vec![],
        },
        Err(e) => NodeInvokeOutcome::Err {
          code: "internal_error".to_string(),
          message: format!("恢复剪贴板失败: {e}"),
        },
      }
    }
    "process.kill" => {
      let pid = req
        .params
        .get("pid")
        .or_else(|| req.params.get("process_id"))
        .and_then(|v| v.as_u64());
      let name = req
        .params
        .get("name")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
      let force = req
        .params
        .get("force")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
      if pid.is_none() && name.is_none() {
        return NodeInvokeOutcome::Err {
          code: "invalid_params".to_string(),
          message: "process.kill requires \"pid\" (or \"process_id\") or \"name\"".to_string(),
        };
      }
      #[cfg(target_os = "windows")]
      let out = {
        use std::os::windows::process::CommandExt as _;
        let mut cmd = std::process::Command::new("taskkill.exe");
        if force {
          cmd.arg("/F");
        }
        if let Some(p) = pid {
          cmd.args(["/PID", &p.to_string()]);
        } else if let Some(n) = name {
          cmd.args(["/IM", n]);
        }
        cmd.creation_flags(0x08000000);
        cmd.output()
      };
      #[cfg(not(target_os = "windows"))]
      let out = {
        if let Some(p) = pid {
          std::process::Command::new("kill")
            .args([if force { "-9" } else { "-15" }, &p.to_string()])
            .output()
        } else {
          let target = name.unwrap_or("").trim();
          if target.is_empty() || target.starts_with('-') {
            return NodeInvokeOutcome::Err {
              code: "invalid_params".to_string(),
              message: "process name must not be empty or start with '-'".to_string(),
            };
          }
          std::process::Command::new("pkill")
            .args(["--", target])
            .output()
        }
      };
      match out {
        Ok(o) => NodeInvokeOutcome::Ok {
          payload: json!({
            "ok": o.status.success(),
            "exit_code": o.status.code().unwrap_or(1),
            "stdout": String::from_utf8_lossy(&o.stdout).to_string(),
            "stderr": String::from_utf8_lossy(&o.stderr).to_string(),
          }),
          files: vec![],
        },
        Err(e) => NodeInvokeOutcome::Err {
          code: "internal_error".to_string(),
          message: format!("结束进程失败: {e}"),
        },
      }
    }
    "system.notify" => {
      let Some(title) = req
        .params
        .get("title")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
      else {
        return NodeInvokeOutcome::Err {
          code: "invalid_params".to_string(),
          message: "system.notify requires \"title\"".to_string(),
        };
      };
      let body = req
        .params
        .get("body")
        .or_else(|| req.params.get("message"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
      #[cfg(target_os = "windows")]
      {
        use std::os::windows::process::CommandExt as _;
        let script = r#"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$n = New-Object System.Windows.Forms.NotifyIcon
$n.Icon = [System.Drawing.SystemIcons]::Information
$n.BalloonTipTitle = $env:MAAM_NOTIFY_TITLE
$n.BalloonTipText = if ([string]::IsNullOrEmpty($env:MAAM_NOTIFY_BODY)) { ' ' } else { $env:MAAM_NOTIFY_BODY }
$n.Visible = $true
$n.ShowBalloonTip(5000)
Start-Sleep -Milliseconds 5200
$n.Dispose()
"#;
        let spawned = std::process::Command::new("powershell")
          .args(["-NoProfile", "-NonInteractive", "-Command", script])
          .env("MAAM_NOTIFY_TITLE", title)
          .env("MAAM_NOTIFY_BODY", body)
          .creation_flags(0x08000000)
          .spawn();
        match spawned {
          Ok(_) => NodeInvokeOutcome::Ok {
            payload: json!({ "ok": true, "title": title, "body": body }),
            files: vec![],
          },
          Err(e) => NodeInvokeOutcome::Err {
            code: "internal_error".to_string(),
            message: format!("发送通知失败: {e}"),
          },
        }
      }
      #[cfg(not(target_os = "windows"))]
      {
        NodeInvokeOutcome::Ok {
          payload: json!({ "ok": true, "title": title, "body": body }),
          files: vec![],
        }
      }
    }
    "environment.describe" => {
      let hostname = default_display_name();
      let username = std::env::var("USERNAME")
        .or_else(|_| std::env::var("USER"))
        .unwrap_or_default();
      let home_dir = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_default();
      let home_path = std::path::Path::new(&home_dir);
      let desktop_dir = home_path.join("Desktop").to_string_lossy().to_string();
      let downloads_dir = home_path.join("Downloads").to_string_lossy().to_string();
      let documents_dir = home_path.join("Documents").to_string_lossy().to_string();
      let temp_dir = std::env::temp_dir().to_string_lossy().to_string();
      let candidates = ["git", "node", "npm", "python", "cargo", "rustc", "code", "powershell"];
      let mut available_tools = Vec::new();
      for tool in candidates {
        #[cfg(target_os = "windows")]
        let found = {
          use std::os::windows::process::CommandExt as _;
          std::process::Command::new("where.exe")
            .arg(tool)
            .creation_flags(0x08000000)
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
        };
        #[cfg(not(target_os = "windows"))]
        let found = std::process::Command::new("which")
          .arg(tool)
          .output()
          .map(|o| o.status.success())
          .unwrap_or(false);
        if found {
          available_tools.push(tool);
        }
      }
      #[cfg(target_os = "windows")]
      let drives = {
        use std::os::windows::process::CommandExt as _;
        std::process::Command::new("powershell")
          .args([
            "-NoProfile",
            "-Command",
            "Get-PSDrive -PSProvider FileSystem | Select-Object Name,Used,Free | ConvertTo-Json -Compress",
          ])
          .creation_flags(0x08000000)
          .output()
          .ok()
          .filter(|o| o.status.success())
          .and_then(|o| serde_json::from_slice::<Value>(&o.stdout).ok())
          .unwrap_or(Value::Null)
      };
      #[cfg(not(target_os = "windows"))]
      let drives = Value::Null;
      NodeInvokeOutcome::Ok {
        payload: json!({
          "ok": true,
          "os": std::env::consts::OS,
          "arch": std::env::consts::ARCH,
          "hostname": hostname,
          "username": username,
          "node_version": MUSE_NODE_VERSION,
          "home_dir": home_dir,
          "desktop_dir": desktop_dir,
          "downloads_dir": downloads_dir,
          "documents_dir": documents_dir,
          "temp_dir": temp_dir,
          "available_tools": available_tools,
          "drives": drives,
        }),
        files: vec![],
      }
    }
    "net.fetch" => {
      let Some(url_str) = param_str(&req.params, &["url"]) else {
        return node_err("missing_arg", "net.fetch requires \"url\"");
      };
      let save_to = param_str(&req.params, &["save_to"]).and_then(expand_pc_path);
      match fetch_public_http(url_str, 1024 * 1024, save_to.as_deref()) {
        Ok(v) => NodeInvokeOutcome::Ok {
          payload: v,
          files: vec![],
        },
        Err((code, message)) => node_err(&code, message),
      }
    }
    "browser.navigate" => {
      let Some(url_str) = param_str(&req.params, &["url"]) else {
        return node_err("missing_arg", "browser.navigate requires \"url\"");
      };
      let Ok(parsed) = url::Url::parse(url_str) else {
        return node_err("invalid_params", "url 格式无效");
      };
      if !is_public_http_url(&parsed) {
        return node_err("permission_denied", "Only public http and https addresses are allowed.");
      }
      match open::that(parsed.as_str()) {
        Ok(()) => NodeInvokeOutcome::Ok {
          payload: json!({ "ok": true, "url": parsed.as_str() }),
          files: vec![],
        },
        Err(e) => node_err("internal_error", format!("打开默认浏览器失败: {e}")),
      }
    }
    "connection.health" => {
      let st = global_muse_node().status();
      let healthy = st.running && st.connected && st.registered;
      NodeInvokeOutcome::Ok {
        payload: json!({
          "ok": true,
          "healthy": healthy,
          "registered": st.registered,
          "seconds_since_contact": st.last_invoke_at.map(|ts| now_unix_secs().saturating_sub(ts)),
          "invocations_served": st.invoke_count,
          "summary": if healthy {
            "This Windows node is connected and registered with the VM."
          } else {
            "This Windows node is not currently connected to the VM."
          },
        }),
        files: vec![],
      }
    }
    other => NodeInvokeOutcome::Err {
      code: "unknown_command".to_string(),
      message: format!("Unknown node command: {other}"),
    },
  }
}

#[cfg(any(target_os = "android", target_os = "ios"))]
fn execute_command_sync(
  _state: &Arc<Mutex<NodeSessionState>>,
  req: &NodeInvokeRequest,
) -> NodeInvokeOutcome {
  NodeInvokeOutcome::Err {
    code: "unsupported_platform".to_string(),
    message: format!("PC node command {} is not supported on mobile", req.command_id),
  }
}

/// 对 `vm_path` 做 URL 路径段编码（保留 `/`，便于 `/fs/raw/` 与 `/fs/stat` 拼接）。
fn percent_encode_vm_path(rel: &str) -> String {
  let mut out = String::with_capacity(rel.len() + 16);
  for b in rel.bytes() {
    if b.is_ascii_alphanumeric() || matches!(b, b'/' | b'-' | b'_' | b'.' | b'~') {
      out.push(b as char);
    } else {
      out.push_str(&format!("%{b:02X}"));
    }
  }
  out
}

#[allow(clippy::too_many_arguments)]
fn vm_fs_error(status: u64, body: &[u8], action: &str) -> NodeInvokeOutcome {
  let text = String::from_utf8_lossy(body).to_string();
  let code = match status {
    400 => "invalid_vm_path",
    401 | 403 => "permission_denied",
    404 => "not_found",
    413 => "too_large",
    429 => "rate_limited",
    _ => "temporarily_unavailable",
  };
  node_err(code, format!("{action} 失败 (HTTP {status}): {}", text.trim()))
}

async fn vm_fs_auth_headers(
  proxy_url: Option<&url::Url>,
  cookie_header: &str,
) -> Result<Vec<(String, String)>, NodeInvokeOutcome> {
  let Some(token) = muse_gateway_auth_token(proxy_url, cookie_header).await else {
    return Err(node_err(
      "temporarily_unavailable",
      "无法获取 VM 文件服务鉴权令牌，请稍后重试。",
    ));
  };
  Ok(vec![("authorization".to_string(), format!("Bearer {token}"))])
}

/// 官方 `files.upload` / `files.download`：通过 Noise 网关的 `/fs/*` 与 VM 交换文件。
/// 必须在持有 `MuseNoiseConn` 的异步循环中执行，因为 `/fs/*` 是加密 Noise RPC。
async fn execute_vm_file_command_async(
  conn: &mut MuseNoiseConn,
  req: &NodeInvokeRequest,
  proxy_url: Option<&url::Url>,
  cookie_header: &str,
) -> NodeInvokeOutcome {
  const MAX_VM_FILE_BYTES: usize = 50 * 1024 * 1024;

  match req.command_id.as_str() {
    "files.upload" => {
      let Some(raw) = param_str(&req.params, &["path"]) else {
        return node_err("missing_arg", "files.upload requires \"path\"");
      };
      let Some(path) = expand_pc_path(raw) else {
        return node_err("invalid_params", "files.upload requires an absolute path (or ~ path)");
      };
      if let Err(e) = check_pc_path_allowed(&path, "files.upload") {
        return e;
      }
      let meta = match std::fs::metadata(&path) {
        Ok(m) if m.is_file() => m,
        Ok(_) => return node_err("invalid_params", "files.upload only accepts a regular file"),
        Err(e) => return node_err("not_found", format!("读取文件失败: {e}")),
      };
      if meta.len() as usize > MAX_VM_FILE_BYTES {
        return node_err("too_large", "files.upload 仅支持不超过 50 MB 的文件");
      }
      let contents = match tokio::fs::read(&path).await {
        Ok(b) => b,
        Err(e) => return node_err("io_error", format!("读取文件失败: {e}")),
      };
      let file_name = path
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "file".to_string());
      let (content_type, body, vm_path) = multipart_upload_body(&file_name, &contents, "uploads");
      let headers = match vm_fs_auth_headers(proxy_url, cookie_header).await {
        Ok(h) => h,
        Err(e) => return e,
      };
      match conn
        .unary_raw_with_headers(
          SERVICE_DAEMON,
          "POST",
          "/fs/upload",
          &headers,
          Some(&content_type),
          &body,
          Duration::from_secs(20),
          Duration::from_secs(180),
        )
        .await
      {
        Ok((status, resp)) if (200..300).contains(&status) => {
          let parsed: Value = serde_json::from_slice(&resp).unwrap_or(json!({}));
          let uploaded_path = parsed
            .get("path")
            .and_then(|v| v.as_str())
            .map(str::to_string)
            .unwrap_or(vm_path);
          NodeInvokeOutcome::Ok {
            payload: json!({
              "ok": true,
              "path": raw,
              "uploaded_path": uploaded_path,
              "size_bytes": contents.len(),
            }),
            files: vec![],
          }
        }
        Ok((status, resp)) => vm_fs_error(status, &resp, "files.upload"),
        Err(e) => node_err("temporarily_unavailable", e),
      }
    }
    "files.download" => {
      let Some(vm_raw) = param_str(&req.params, &["vm_path"]) else {
        return node_err("missing_arg", "files.download requires \"vm_path\"");
      };
      let Some(rel) = normalize_vm_path(vm_raw) else {
        return node_err("invalid_vm_path", "vm_path must name one file relative to the VM home, such as outputs/report.pdf");
      };
      let Some(dest_raw) = param_str(&req.params, &["path"]) else {
        return node_err("missing_arg", "files.download requires \"path\"");
      };
      let Some(dest) = expand_pc_path(dest_raw) else {
        return node_err("invalid_params", "files.download requires an absolute destination path");
      };
      if let Err(e) = check_pc_path_allowed(&dest, "files.download") {
        return e;
      }
      if dest.exists() {
        return node_err("invalid_params", "files.download never overwrites: destination already exists");
      }
      if is_dangerous_download_name(&dest) {
        return node_err("permission_denied", "Programs and scripts can't be saved from the VM to this PC.");
      }
      let encoded = percent_encode_vm_path(&rel);
      let stat_path = format!("/fs/stat?path={encoded}");
      let headers = match vm_fs_auth_headers(proxy_url, cookie_header).await {
        Ok(h) => h,
        Err(e) => return e,
      };
      let stat_headers = vec![
        headers[0].clone(),
        ("accept".to_string(), "application/json".to_string()),
      ];
      let (status, stat_body) = match conn
        .unary_raw_with_headers(
          SERVICE_DAEMON,
          "GET",
          &stat_path,
          &stat_headers,
          None,
          b"",
          Duration::from_secs(15),
          Duration::from_secs(45),
        )
        .await
      {
        Ok(v) => v,
        Err(e) => return node_err("temporarily_unavailable", e),
      };
      if !(200..300).contains(&status) {
        return vm_fs_error(status, &stat_body, "files.download");
      }
      let stat: Value = serde_json::from_slice(&stat_body).unwrap_or(json!({}));
      if stat.get("kind").and_then(|v| v.as_str()) == Some("directory") {
        return node_err("invalid_params", "files.download requires a file, not a directory");
      }
      let size = stat.get("size").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
      if size > MAX_VM_FILE_BYTES {
        return node_err("too_large", "files.download 仅支持不超过 50 MB 的文件");
      }
      if let Some(parent) = dest.parent() {
        if !parent.as_os_str().is_empty() {
          if let Err(e) = std::fs::create_dir_all(parent) {
            return node_err("io_error", format!("创建目标目录失败: {e}"));
          }
        }
      }
      let mut file = match tokio::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&dest)
        .await
      {
        Ok(f) => f,
        Err(e) => return node_err("io_error", format!("创建目标文件失败: {e}")),
      };
      use tokio::io::AsyncWriteExt as _;
      let chunk_size: usize = 256 * 1024;
      let mut offset = 0usize;
      let raw_path = format!("/fs/raw/{encoded}");
      while offset < size {
        let end = (offset + chunk_size - 1).min(size - 1);
        let range_headers = vec![
          headers[0].clone(),
          ("range".to_string(), format!("bytes={offset}-{end}")),
        ];
        let (st, chunk) = match conn
          .unary_raw_with_headers(
            SERVICE_DAEMON,
            "GET",
            &raw_path,
            &range_headers,
            None,
            b"",
            Duration::from_secs(20),
            Duration::from_secs(120),
          )
          .await
        {
          Ok(v) => v,
          Err(e) => {
            drop(file);
            let _ = tokio::fs::remove_file(&dest).await;
            return node_err("temporarily_unavailable", e);
          }
        };
        if !(200..300).contains(&st) {
          drop(file);
          let _ = tokio::fs::remove_file(&dest).await;
          return vm_fs_error(st, &chunk, "files.download");
        }
        if chunk.is_empty() {
          break;
        }
        // 服务器忽略 Range 返回 200 全量时，先校验体积上限再只写一次并结束。
        if st == 200 {
          if chunk.len() > MAX_VM_FILE_BYTES {
            drop(file);
            let _ = tokio::fs::remove_file(&dest).await;
            return node_err("too_large", "files.download 仅支持不超过 50 MB 的文件");
          }
          if let Err(e) = file.write_all(&chunk).await {
            drop(file);
            let _ = tokio::fs::remove_file(&dest).await;
            return node_err("io_error", format!("写入目标文件失败: {e}"));
          }
          offset = chunk.len();
          break;
        }
        let expected = end - offset + 1;
        if chunk.len() > expected {
          drop(file);
          let _ = tokio::fs::remove_file(&dest).await;
          return node_err("short_range", "VM 文件服务返回的分块超出请求范围");
        }
        if let Err(e) = file.write_all(&chunk).await {
          drop(file);
          let _ = tokio::fs::remove_file(&dest).await;
          return node_err("io_error", format!("写入目标文件失败: {e}"));
        }
        offset += chunk.len();
      }
      let _ = file.flush().await;
      drop(file);
      if offset != size {
        let _ = tokio::fs::remove_file(&dest).await;
        return node_err("short_range", format!("仅下载了 {offset}/{size} 字节"));
      }
      let quarantined = mark_windows_zone_identifier(&dest);
      NodeInvokeOutcome::Ok {
        payload: json!({
          "ok": true,
          "vm_path": rel,
          "path": dest_raw,
          "size_bytes": offset,
          "quarantined": quarantined,
        }),
        files: vec![],
      }
    }
    _ => node_err("unsupported_command", format!("{} is not a VM file command", req.command_id)),
  }
}

fn set_phase(status: Option<&Arc<Mutex<MuseNodeStatus>>>, phase: &str) {
  if let Some(st_arc) = status {
    if let Ok(mut st) = st_arc.lock() {
      st.phase = phase.to_string();
    }
  }
}

/// 处理 7.19 订阅流上的非 invoke 控制事件：
/// - `node.unpaired`：节点被服务端解除配对，返回 `Some(true)` 让调用方停止节点；
/// - `service.notice`：服务端通知（`payload.code`），记录到状态后返回 `Some(false)`；
/// - 其他事件返回 `None`。
fn handle_node_control_event(
  val: &Value,
  node_id: &str,
  status: Option<&Arc<Mutex<MuseNodeStatus>>>,
) -> Option<bool> {
  let ev = val
    .get("event")
    .or_else(|| val.get("type"))
    .or_else(|| val.get("method"))
    .and_then(|v| v.as_str())
    .unwrap_or("");
  let payload = val
    .get("payload")
    .or_else(|| val.get("params"))
    .unwrap_or(val);
  if ev == "node.unpaired" {
    let target = payload
      .get("node_id")
      .and_then(|v| v.as_str())
      .map(str::trim)
      .unwrap_or("");
    if target.is_empty() || target == node_id {
      if let Some(st) = status {
        if let Ok(mut st) = st.lock() {
          st.last_error = Some("节点已被服务端解除配对 (node.unpaired)".to_string());
          st.phase = "已被服务端解除配对".to_string();
        }
      }
      return Some(true);
    }
    return Some(false);
  }
  if ev == "service.notice" {
    let code = payload
      .get("code")
      .and_then(|v| v.as_str())
      .map(str::trim)
      .filter(|s| !s.is_empty())
      .unwrap_or("(unknown)")
      .to_string();
    if let Some(st) = status {
      if let Ok(mut st) = st.lock() {
        st.service_notice = Some(code);
      }
    }
    return Some(false);
  }
  None
}

async fn establish_and_register_node(
  proxy_url: Option<&url::Url>,
  cookie_header: &str,
  node_id: &str,
  display_name: &str,
  status: Option<&Arc<Mutex<MuseNodeStatus>>>,
) -> Result<(MuseNoiseConn, Vec<String>, Vec<String>, Value), String> {
  set_phase(status, "正在初始化 HTTP/代理通道...");
  let client = build_protocol_http_client(proxy_url, 15)?;

  set_phase(status, "正在连接 Muse Noise 网关...");
  let mut conn = match connect_muse_noise_with_app_id(
    &client,
    proxy_url,
    cookie_header,
    MUSE_WIN_APP_ID,
    false,
  )
  .await
  {
    ProtocolOutcome::Ok(c) => c,
    ProtocolOutcome::NeedsAuth(m) => return Err(format!("Muse 鉴权失效: {m}")),
    ProtocolOutcome::FallbackWebView(m) => return Err(format!("Muse Noise 建连失败: {m}")),
    ProtocolOutcome::NeedsApproval { .. } => unreachable!(),
  };

  // Step 1: Open /chat/subscribe on stream 1 (mirrors Muse.Core.Node.NodeClient::StartAsync)
  set_phase(status, "正在打开事件流 /chat/subscribe...");
  let sub_body = serde_json::to_string(&json!({})).unwrap_or_else(|_| "{}".to_string());
  conn
    .send_request_with_id(1, SERVICE_DAEMON, "POST", "/chat/subscribe", sub_body.as_bytes())
    .await?;
  conn.await_subscribe_ack(Duration::from_secs(3)).await?;

  // Step 2: Register capabilities via POST /client/register-capabilities
  set_phase(status, "正在注册电脑控制能力...");
  let reg_payload = build_register_capabilities_payload(node_id, display_name);
  let advertised_cmds: Vec<String> = reg_payload["capabilities"]["device_commands"]
    .as_object()
    .map(|m| m.keys().cloned().collect())
    .unwrap_or_default();
  let reg_bytes = serde_json::to_vec(&reg_payload).map_err(|e| format!("序列化注册参数失败: {e}"))?;
  let (status_code, reg_resp) = conn
    .unary_json(
      SERVICE_DAEMON,
      "POST",
      "/client/register-capabilities",
      &reg_bytes,
      Duration::from_secs(12),
    )
    .await?;
  if !(200..300).contains(&status_code) {
    return Err(format!(
      "register-capabilities 返回 HTTP {status_code}: {}",
      reg_resp.to_string().chars().take(300).collect::<String>()
    ));
  }

  let rejected_ids: Vec<String> = reg_resp
    .get("rejected_ids")
    .or_else(|| reg_resp.get("result").and_then(|r| r.get("rejected_ids")))
    .and_then(|v| v.as_array())
    .map(|arr| {
      arr
        .iter()
        .filter_map(|x| x.as_str().map(ToString::to_string))
        .collect()
    })
    .unwrap_or_default();

  let rejected_set: HashSet<&str> = rejected_ids.iter().map(String::as_str).collect();
  let accepted_cmds: Vec<String> = advertised_cmds
    .into_iter()
    .filter(|c| !rejected_set.contains(c.as_str()))
    .collect();

  // Step 3: Report runtime state (best-effort)
  // 原生 `Muse.Core.dll` `SERVICE_DAEMON` 使用 `/client/runtime-state`；若返回 404/405 再回退 Web 端 `/api/client/runtime-state`。
  set_phase(status, "正在上报节点活跃状态...");
  let rt_bytes = serde_json::to_vec(&json!({ "app_visibility": "active" })).unwrap_or_default();
  match conn
    .unary_json(
      SERVICE_DAEMON,
      "POST",
      RUNTIME_STATE_PATH_LEGACY,
      &rt_bytes,
      Duration::from_secs(6),
    )
    .await
  {
    Ok((st, _)) if st == 404 || st == 405 => {
      let _ = conn
        .unary_json(
          SERVICE_DAEMON,
          "POST",
          RUNTIME_STATE_PATH_V719,
          &rt_bytes,
          Duration::from_secs(6),
        )
        .await;
    }
    _ => {}
  }

  Ok((conn, accepted_cmds, rejected_ids, reg_resp))
}

static GUI_CONTROL_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

fn gui_lock() -> &'static Mutex<()> {
  GUI_CONTROL_LOCK.get_or_init(|| Mutex::new(()))
}

struct ActiveNodeEntry {
  status: Arc<Mutex<MuseNodeStatus>>,
  stop_tx: watch::Sender<bool>,
}

pub struct MuseNodeManager {
  nodes: Mutex<HashMap<String, ActiveNodeEntry>>,
}

static GLOBAL_MUSE_NODE: OnceLock<MuseNodeManager> = OnceLock::new();

pub fn global_muse_node() -> &'static MuseNodeManager {
  GLOBAL_MUSE_NODE.get_or_init(|| MuseNodeManager {
    nodes: Mutex::new(HashMap::new()),
  })
}

impl MuseNodeManager {
  pub fn list_statuses(&self) -> Vec<MuseNodeStatus> {
    let entries: Vec<Arc<Mutex<MuseNodeStatus>>> = {
      let guard = self.nodes.lock().unwrap_or_else(|e| e.into_inner());
      guard.values().map(|e| Arc::clone(&e.status)).collect()
    };
    let mut out: Vec<MuseNodeStatus> = entries
      .into_iter()
      .map(|s| s.lock().unwrap_or_else(|e| e.into_inner()).clone())
      .collect();
    out.sort_by(|a, b| {
      b.running
        .cmp(&a.running)
        .then_with(|| a.account_name.cmp(&b.account_name))
    });
    out
  }

  pub fn status(&self) -> MuseNodeStatus {
    let list = self.list_statuses();
    list
      .into_iter()
      .next()
      .unwrap_or_else(|| MuseNodeStatus {
        display_name: default_display_name(),
        ..Default::default()
      })
  }

  pub fn stop_account(&self, account_uuid: Option<&str>) -> MuseNodeStatus {
    let target_uuid = account_uuid.map(str::trim).filter(|s| !s.is_empty());
    let mut guard = self.nodes.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(uuid) = target_uuid {
      if let Some(entry) = guard.get(uuid) {
        let _ = entry.stop_tx.send(true);
        let mut st = entry.status.lock().unwrap_or_else(|e| e.into_inner());
        st.running = false;
        st.phase = "已停止".to_string();
        st.connected = false;
        st.registered = false;
        st.active_session_id = None;
        return st.clone();
      }
      return MuseNodeStatus {
        account_uuid: Some(uuid.to_string()),
        display_name: default_display_name(),
        phase: "已停止".to_string(),
        ..Default::default()
      };
    }
    for entry in guard.values() {
      let _ = entry.stop_tx.send(true);
      let mut st = entry.status.lock().unwrap_or_else(|e| e.into_inner());
      st.running = false;
      st.phase = "已停止".to_string();
      st.connected = false;
      st.registered = false;
      st.active_session_id = None;
    }
    guard.clear();
    MuseNodeStatus {
      display_name: default_display_name(),
      phase: "已停止".to_string(),
      ..Default::default()
    }
  }

  pub fn stop(&self) -> MuseNodeStatus {
    self.stop_account(None)
  }

  pub fn start(
    &self,
    account_uuid: String,
    account_name: String,
    proxy_url: Option<url::Url>,
    cookie_header: String,
  ) -> Result<MuseNodeStatus, String> {
    if cookie_header.trim().is_empty() {
      return Err("该 Muse 账号缺少有效 Cookie，请先完成登录".to_string());
    }
    // Only stop previous instance of the SAME account, allowing multiple Muse nodes concurrently
    let _ = self.stop_account(Some(&account_uuid));

    let node_id = stable_node_id(&account_uuid);
    let display_name = default_display_name();
    let (stop_tx, mut stop_rx) = watch::channel(false);

    let initial_status = MuseNodeStatus {
      running: true,
      account_uuid: Some(account_uuid.clone()),
      account_name: Some(account_name),
      node_id: node_id.clone(),
      display_name: display_name.clone(),
      phase: "正在启动节点...".to_string(),
      connected: false,
      registered: false,
      registered_commands: vec![],
      rejected_ids: vec![],
      active_session_id: None,
      selected_window_title: None,
      invoke_count: 0,
      last_invoke_command: None,
      last_invoke_at: None,
      last_error: None,
      service_notice: None,
    };
    let status_arc = Arc::new(Mutex::new(initial_status.clone()));
    self.nodes.lock().unwrap_or_else(|e| e.into_inner()).insert(
      account_uuid.clone(),
      ActiveNodeEntry {
        status: Arc::clone(&status_arc),
        stop_tx,
      },
    );

    let session_state = Arc::new(Mutex::new(NodeSessionState::default()));

    tokio::spawn(async move {
      let mut backoff_secs = 2u64;
      let mut server_unpaired = false;
      loop {
        if *stop_rx.borrow() || server_unpaired {
          break;
        }
        match establish_and_register_node(
          proxy_url.as_ref(),
          &cookie_header,
          &node_id,
          &display_name,
          Some(&status_arc),
        )
        .await
        {
          Ok((mut conn, accepted_cmds, rejected_ids, _reg_resp)) => {
            backoff_secs = 2;
            {
              let mut st = status_arc.lock().unwrap_or_else(|e| e.into_inner());
              st.connected = true;
              st.registered = true;
              st.phase = format!("已注册就绪 ({} 条命令)", accepted_cmds.len());
              st.registered_commands = accepted_cmds;
              st.rejected_ids = rejected_ids;
              st.last_error = None;
            }
            let mut last_ping = Instant::now();
            let mut seen_invokes: HashSet<String> = HashSet::new();

            loop {
              if *stop_rx.borrow() {
                break;
              }
              let mut unpaired_this_conn = false;
              // Drain any queued subscribe lines first
              while let Some(line) = conn.pop_sub_line() {
                if let Ok(val) = serde_json::from_str::<Value>(&line) {
                  // 7.19 控制事件：node.unpaired / service.notice
                  if let Some(unpaired) =
                    handle_node_control_event(&val, &node_id, Some(&status_arc))
                  {
                    if unpaired {
                      unpaired_this_conn = true;
                      break;
                    }
                    continue;
                  }
                  if let Some(req) = parse_client_invoke(&val) {
                    if !seen_invokes.insert(req.invoke_id.clone()) {
                      continue;
                    }
                    if seen_invokes.len() > 256 {
                      seen_invokes.clear();
                      seen_invokes.insert(req.invoke_id.clone());
                    }
                    // 7.19 设备审批绑定：携带 device_approval_binding 时先开卡并等待用户决定。
                    let approval_block: Option<(String, String)> =
                      match await_device_approval(&mut conn, &req).await {
                        Ok(None) | Ok(Some(NodeApprovalDecision::Allowed)) => None,
                        Ok(Some(NodeApprovalDecision::Denied { code, message })) => {
                          Some((code, message))
                        }
                        Err(e) => Some(("temporarily_unavailable".to_string(), e)),
                      };
                    let outcome = if let Some((code, message)) = approval_block {
                      NodeInvokeOutcome::Err { code, message }
                    } else if matches!(req.command_id.as_str(), "files.upload" | "files.download") {
                      execute_vm_file_command_async(
                        &mut conn,
                        &req,
                        proxy_url.as_ref(),
                        &cookie_header,
                      )
                      .await
                    } else {
                      let ss = Arc::clone(&session_state);
                      let req_clone = req.clone();
                      tokio::task::spawn_blocking(move || {
                        execute_command_sync(&ss, &req_clone)
                      })
                      .await
                      .unwrap_or_else(|e| NodeInvokeOutcome::Err {
                        code: "internal_error".to_string(),
                        message: format!("命令执行线程异常: {e}"),
                      })
                    };

                    {
                      let ss_guard = session_state.lock().unwrap_or_else(|e| e.into_inner());
                      let mut st = status_arc.lock().unwrap_or_else(|e| e.into_inner());
                      st.invoke_count = st.invoke_count.saturating_add(1);
                      st.last_invoke_command = Some(req.command_id.clone());
                      st.last_invoke_at = Some(now_unix_secs());
                      st.active_session_id = ss_guard.session_id.clone();
                      st.selected_window_title =
                        ss_guard.selected_window.as_ref().map(|w| w.title.clone());
                    }

                    let res_body = build_invoke_result_payload(&node_id, &req, &outcome);
                    if let Ok(res_bytes) = serde_json::to_vec(&res_body) {
                      if let Err(e) = conn
                        .unary_json(
                          SERVICE_DAEMON,
                          "POST",
                          "/client/invoke-result",
                          &res_bytes,
                          Duration::from_secs(15),
                        )
                        .await
                      {
                        status_arc.lock().unwrap_or_else(|e| e.into_inner()).last_error =
                          Some(format!("回传 invoke-result 失败: {e}"));
                      }
                    }
                  }
                }
              }
              if unpaired_this_conn {
                server_unpaired = true;
                break;
              }

              if last_ping.elapsed() >= HEARTBEAT_INTERVAL {
                last_ping = Instant::now();
                let ping_res = conn
                  .unary_json(SERVICE_DAEMON, "POST", "/api/ping", b"{}", Duration::from_secs(8))
                  .await;
                if let Err(e) = ping_res {
                  status_arc.lock().unwrap_or_else(|e| e.into_inner()).last_error = Some(format!("心跳断开: {e}"));
                  break;
                }
              }

              tokio::select! {
                _ = stop_rx.changed() => {
                  if *stop_rx.borrow() {
                    break;
                  }
                }
                ev = conn.read_next_event(Duration::from_secs(2)) => {
                  match ev {
                    Ok(MuseStreamEvent::Response { stream_id, body, end_body, .. }) => {
                      conn.push_stream_bytes(stream_id, &body, end_body);
                    }
                    Ok(MuseStreamEvent::BodyChunk { stream_id, data, end_body }) => {
                      conn.push_stream_bytes(stream_id, &data, end_body);
                    }
                    Ok(MuseStreamEvent::Reset { stream_id: 1, code, reason }) => {
                      status_arc.lock().unwrap_or_else(|e| e.into_inner()).last_error =
                        Some(format!("事件流被服务端重置({code}): {reason}"));
                      break;
                    }
                    Ok(MuseStreamEvent::Reset { .. }) => {}
                    Err(MuseReadErr::Timeout) => {}
                    Err(MuseReadErr::Fatal(e)) => {
                      status_arc.lock().unwrap_or_else(|e| e.into_inner()).last_error = Some(e);
                      break;
                    }
                  }
                }
              }
            }

            {
              let mut st = status_arc.lock().unwrap_or_else(|e| e.into_inner());
              st.connected = false;
              st.registered = false;
            }
          }
          Err(e) => {
            let mut st = status_arc.lock().unwrap_or_else(|e| e.into_inner());
            st.connected = false;
            st.registered = false;
            st.phase = format!("连接失败，{backoff_secs}s 后重试...");
            st.last_error = Some(e);
          }
        }

        if *stop_rx.borrow() || server_unpaired {
          break;
        }
        tokio::select! {
          _ = stop_rx.changed() => {
            if *stop_rx.borrow() {
              break;
            }
          }
          _ = tokio::time::sleep(Duration::from_secs(backoff_secs)) => {}
        }
        backoff_secs = (backoff_secs * 2).min(30);
      }

      let mut st = status_arc.lock().unwrap_or_else(|e| e.into_inner());
      st.running = false;
      st.connected = false;
      st.registered = false;
    });

    Ok(initial_status)
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn register_payload_matches_official_wire_schema() {
    let payload = build_register_capabilities_payload("win-test-node", "TEST-PC");
    assert_eq!(payload["client_id"], "win-test-node");
    assert_eq!(payload["platform"], "windows");
    assert_eq!(payload["device_metadata"]["device_family"], "PC");
    assert_eq!(payload["device_metadata"]["delivery_app"], "hatch");
    let cmds = payload["capabilities"]["device_commands"].as_object().unwrap();
    assert!(cmds.contains_key("computer.session"));
    assert!(cmds.contains_key("screen.snap"));
    assert!(cmds.contains_key("computer.observe"));
    assert!(cmds.contains_key("computer.control"));
    assert!(cmds.contains_key("files.mkdir"));
    assert!(cmds.contains_key("files.copy"));
    assert!(cmds.contains_key("files.rename"));
    assert!(cmds.contains_key("files.delete"));
    assert!(cmds.contains_key("files.trash"));
    assert!(cmds.contains_key("files.search"));
    assert!(cmds.contains_key("clipboard.read"));
    assert!(cmds.contains_key("clipboard.write"));
    assert!(cmds.contains_key("clipboard.restore"));
    assert!(cmds.contains_key("process.kill"));
    assert!(cmds.contains_key("system.notify"));
    assert!(cmds.contains_key("environment.describe"));
    assert_eq!(payload["version"], "7.19.0.0");
    let perms = payload["enabled_permissions"].as_array().unwrap();
    assert!(perms.iter().any(|p| p == "files"));
    assert!(perms.iter().any(|p| p == "system"));
  }

  #[test]
  fn parse_client_invoke_reads_device_approval_binding() {
    let ev = json!({
      "type": "event",
      "event": "client.invoke",
      "payload": {
        "invoke_id": "inv-approval-1",
        "command_id": "files.write",
        "params": { "path": "C:/tmp/a.txt", "content": "hi" },
        "device_approval_binding": {
          "bindingEnabled": true,
          "reservation_id": "res-123"
        }
      }
    });
    let r = parse_client_invoke(&ev).expect("should parse invoke with binding");
    let binding = r.approval_binding.expect("binding should be captured");
    assert_eq!(extract_approval_reservation_id(&binding).as_deref(), Some("res-123"));
  }

  #[test]
  fn node_control_events_handle_unpair_and_service_notice() {
    let status = Arc::new(Mutex::new(MuseNodeStatus::default()));
    let notice = json!({
      "type": "event",
      "event": "service.notice",
      "payload": { "code": "storage_full" }
    });
    assert_eq!(handle_node_control_event(&notice, "win-1", Some(&status)), Some(false));
    assert_eq!(
      status.lock().unwrap().service_notice.as_deref(),
      Some("storage_full")
    );

    let other_unpair = json!({
      "event": "node.unpaired",
      "payload": { "node_id": "win-other" }
    });
    assert_eq!(
      handle_node_control_event(&other_unpair, "win-1", Some(&status)),
      Some(false)
    );

    let unpair = json!({
      "event": "node.unpaired",
      "payload": { "node_id": "win-1" }
    });
    assert_eq!(handle_node_control_event(&unpair, "win-1", Some(&status)), Some(true));
    assert!(status
      .lock()
      .unwrap()
      .last_error
      .as_deref()
      .unwrap_or("")
      .contains("node.unpaired"));
  }

  #[test]
  fn approval_record_state_parses_nested_and_flat_records() {
    let flat = json!({ "approval_id": "a-1", "status": "approved", "decision": "allow_once" });
    assert_eq!(extract_approval_id(&flat).as_deref(), Some("a-1"));
    let (st, dc) = approval_record_state(&flat);
    assert!(approval_allowed(&st, &dc));

    let nested = json!({ "approval": { "id": "a-2", "status": "denied", "decision": "deny_always" } });
    assert_eq!(extract_approval_id(&nested).as_deref(), Some("a-2"));
    let (st, dc) = approval_record_state(&nested);
    assert!(approval_denied(&st, &dc));

    let pending = json!({ "approval": { "approval_id": "a-3", "status": "pending" } });
    let (st, dc) = approval_record_state(&pending);
    assert!(!approval_allowed(&st, &dc));
    assert!(!approval_denied(&st, &dc));
  }

  #[test]
  fn approval_binding_requires_enabled_flag_and_guid_reservation_id() {
    assert!(!approval_binding_enabled(&json!({ "bindingEnabled": false })));
    assert!(!approval_binding_enabled(&json!({})));
    assert!(approval_binding_enabled(&json!({ "bindingEnabled": true })));
    assert!(is_guid_dashed("2f1c9a4e-8b7d-4c3a-9e21-0a6b5c4d3e2f"));
    assert!(!is_guid_dashed("not-a-guid"));
    assert!(!is_guid_dashed("2f1c9a4e8b7d4c3a9e210a6b5c4d3e2f"));
    assert!(!is_guid_dashed("2f1c9a4e-8b7d-4c3a-9e21-0a6b5c4d3e2g"));
    // 缺少 reservation_id 且绑定启用 → 官方 UnsupportedBinding（unsupported_command）
    match unsupported_binding_denial() {
      NodeApprovalDecision::Denied { code, message } => {
        assert_eq!(code, "unsupported_command");
        assert!(message.contains("approval_binding_unsupported"));
      }
      _ => panic!("expected denied"),
    }
  }

  #[test]
  fn parse_client_invoke_supports_object_and_params_json() {
    let ev1 = json!({
      "type": "event",
      "event": "client.invoke",
      "payload": {
        "invoke_id": "inv-1",
        "command_id": "computer.control",
        "params": { "action": "list_windows" }
      }
    });
    let r1 = parse_client_invoke(&ev1).expect("should parse object params");
    assert_eq!(r1.invoke_id, "inv-1");
    assert_eq!(r1.command_id, "computer.control");
    assert_eq!(r1.params["action"], "list_windows");

    let ev2 = json!({
      "method": "client.invoke",
      "params": {
        "request_id": "inv-2",
        "command": "screen.snap",
        "params_json": "{\"annotate\":true}"
      }
    });
    let r2 = parse_client_invoke(&ev2).expect("should parse params_json");
    assert_eq!(r2.invoke_id, "inv-2");
    assert_eq!(r2.command_id, "screen.snap");
    assert_eq!(r2.params["annotate"], true);
  }

  #[test]
  fn invoke_result_payload_builds_ok_and_error_envelopes() {
    let req = NodeInvokeRequest {
      invoke_id: "inv-42".to_string(),
      command_id: "screen.snap".to_string(),
      params: json!({}),
      timeout_ms: None,
      approval_binding: None,
    };
    let ok = build_invoke_result_payload(
      "win-1",
      &req,
      &NodeInvokeOutcome::Ok {
        payload: json!({ "ok": true }),
        files: vec![NodeInvokeFile {
          data_base64: "AAAA".to_string(),
          mime_type: "image/jpeg".to_string(),
          name: "screenshot.jpg".to_string(),
        }],
      },
    );
    assert_eq!(ok["ok"], true);
    assert_eq!(ok["client_id"], "win-1");
    assert_eq!(ok["invoke_id"], "inv-42");
    assert_eq!(ok["command"], "screen.snap");
    assert_eq!(ok["files"][0]["mime_type"], "image/jpeg");

    let err = build_invoke_result_payload(
      "win-1",
      &req,
      &NodeInvokeOutcome::Err {
        code: "invalid_params".to_string(),
        message: "bad".to_string(),
      },
    );
    assert_eq!(err["ok"], false);
    assert_eq!(err["error"]["code"], "invalid_params");
  }

  #[test]
  fn normalized_coords_clamp_and_scale() {
    assert_eq!(normalized_to_pixel(0.0, 100, 1000), 100);
    assert_eq!(normalized_to_pixel(500.0, 100, 1001), 600);
    assert_eq!(normalized_to_pixel(1000.0, 100, 1000), 1099);
    assert_eq!(normalized_to_pixel(-50.0, 100, 1000), 100);
  }

  #[test]
  fn format_observation_tree_and_som_annotation() {
    let win = WindowInfo {
      window_id: "1".to_string(),
      title: "Demo".to_string(),
      app: "demo.exe".to_string(),
      pid: 100,
      x: 0,
      y: 0,
      width: 400,
      height: 300,
      is_focused: true,
    };
    let elements = vec![UiElementInfo {
      number: 1,
      name: "Send".to_string(),
      role: "Button".to_string(),
      automation_id: "btnSend".to_string(),
      x: 100,
      y: 120,
      width: 80,
      height: 32,
      norm_center: [350, 453],
      is_enabled: true,
      is_interactive: true,
      value: String::new(),
      states: vec!["enabled".to_string()],
    }];
    let tree = format_observation_tree(&elements);
    assert_eq!(tree, "[1] Button \"Send\" @(350, 453)");

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
      let mut img = image::RgbImage::new(200, 150);
      annotate_rgb_with_som(&mut img, &win, &elements);
      // Border pixel at scaled (50, 60) should be red
      assert_eq!(img.get_pixel(50, 60).0, [210, 30, 30]);
    }
  }

  #[test]
  fn register_payload_matches_v719_catalog_and_actions() {
    let payload = build_register_capabilities_payload("win-test-node", "TEST-PC");
    let cmds = payload["capabilities"]["device_commands"].as_object().unwrap();
    for cmd in [
      "computer.session", "computer.observe", "screen.snap", "computer.control",
      "environment.describe", "system.notify", "system.which", "process.list", "process.kill",
      "files.list", "files.search", "files.read", "files.upload", "files.download",
      "files.write", "files.edit", "files.mkdir", "files.rename", "files.copy",
      "files.delete", "files.trash", "files.restore",
      "clipboard.read", "clipboard.write", "clipboard.restore",
      "net.fetch", "browser.navigate", "connection.health",
    ] {
      assert!(cmds.contains_key(cmd), "missing official 7.19 command: {cmd}");
    }
    let ctrl_desc = cmds["computer.control"]["description"].as_str().unwrap();
    for action in COMPUTER_CONTROL_ACTIONS {
      assert!(ctrl_desc.contains(action), "computer.control descriptor missing action: {action}");
    }
    assert!(cmds["computer.control"]["optional"].get("actions").is_some());
    assert!(cmds["files.upload"]["required"].get("path").is_some());
    assert!(cmds["files.download"]["required"].get("vm_path").is_some());
    assert!(cmds["net.fetch"]["required"].get("url").is_some());
    assert!(cmds["browser.navigate"]["required"].get("url").is_some());
    assert!(cmds["files.restore"]["required"].get("path").is_some());
  }

  #[test]
  fn normalize_vm_path_rejects_traversal_and_invisibles() {
    assert_eq!(normalize_vm_path("outputs/report.pdf"), Some("outputs/report.pdf".to_string()));
    assert_eq!(normalize_vm_path("~/outputs/report.pdf"), Some("outputs/report.pdf".to_string()));
    assert_eq!(normalize_vm_path("/home/hatch/a.txt"), Some("a.txt".to_string()));
    assert_eq!(normalize_vm_path("a/../b.txt"), None);
    assert_eq!(normalize_vm_path("a\\b.txt"), None);
    assert_eq!(normalize_vm_path("/tmp/a.txt"), None);
    assert_eq!(normalize_vm_path("a\u{2800}b"), None);
    assert_eq!(normalize_vm_path("a\u{3164}b"), None);
    assert_eq!(normalize_vm_path(""), None);
  }

  #[test]
  fn multipart_upload_body_matches_v719_vm_file_server() {
    let (ct, body, vm_path) = multipart_upload_body("my report#1.pdf", b"hello", "uploads");
    let (_, _, vm_path2) = multipart_upload_body("my report#1.pdf", b"hello", "uploads");
    assert!(ct.starts_with("multipart/form-data; boundary="));
    assert!(vm_path.starts_with("uploads/") && vm_path.ends_with("-my_report_1.pdf"));
    assert_ne!(vm_path, vm_path2, "repeated uploads of same filename must get unique VM paths");
    let text = String::from_utf8_lossy(&body);
    assert!(text.contains("name=\"file\"; filename=\"my_report_1.pdf\""), "multipart field must be `file`");
    assert!(text.contains(&format!("name=\"path\"\r\n\r\n{vm_path}")));
    assert!(text.contains("name=\"create_parent\"\r\n\r\ntrue"));
    assert!(text.contains("name=\"overwrite\"\r\n\r\nfalse"));
    assert!(text.contains("hello"));
  }

  #[test]
  fn percent_encode_vm_path_escapes_unsafe_bytes() {
    assert_eq!(percent_encode_vm_path("outputs/my report.pdf"), "outputs/my%20report.pdf");
    assert_eq!(percent_encode_vm_path("a/b-c_d.e~"), "a/b-c_d.e~");
  }

  #[test]
  fn receipt_payload_matches_v719_fields() {
    let real_obs = observation_payload("obs-next", Some("cc-1"), None, "compact", &[], None, None);
    assert_eq!(real_obs["ok"], true, "observation_payload must include top-level ok: true");
    let v = receipt_payload(
      "click",
      true,
      "dispatched",
      Some("obs-next"),
      Some(real_obs),
      json!({"action_id": "act-1"}),
    );
    assert_eq!(v["ok"], true);
    assert_eq!(v["action"], "click");
    assert_eq!(v["state"], "observed");
    assert_eq!(v["side_effect"], "dispatched");
    assert_eq!(v["observed_effect"], true);
    assert_eq!(v["target_closed"], false);
    assert_eq!(v["next_observation_id"], "obs-next");
    assert_eq!(v["observation"]["ok"], true);
    assert_eq!(v["action_id"], "act-1");

    let unconf = receipt_payload("key", false, "dispatched", None, None, json!({}));
    assert_eq!(unconf["state"], "dispatched_unconfirmed");
  }

  #[test]
  fn compute_changes_detects_added_and_removed_controls() {
    let mk = |number: usize, name: &str, role: &str, value: &str| UiElementInfo {
      number,
      name: name.to_string(),
      role: role.to_string(),
      automation_id: String::new(),
      x: 10,
      y: 10,
      width: 20,
      height: 20,
      norm_center: [100, 100],
      is_enabled: true,
      is_interactive: true,
      value: value.to_string(),
      states: vec!["enabled".to_string()],
    };
    let prev = ObservationRecord {
      window: None,
      elements: vec![mk(1, "Send", "Button", ""), mk(2, "Old", "Text", "")],
      created_at: Instant::now(),
    };
    let cur = vec![mk(1, "Send", "Button", "done"), mk(3, "New", "Text", "")];
    let changes = compute_changes(&prev, &cur);
    assert!(changes["status"] == "changes_observed" || changes["status"] == "baseline");
    let changed = changes["changed_controls"].as_array().unwrap();
    assert_eq!(changed.len(), 1);
    assert_eq!(changed[0]["number"], 1);
    assert_eq!(changed[0]["changes"][0], "value changed");
    let gone = changes["no_longer_observed_controls"].as_array().unwrap();
    assert!(gone.iter().any(|s| s.as_str().unwrap_or("").contains("Old")));
    assert!(changes["newly_listed_elements"].as_array().unwrap().len() >= 1);
  }

  #[test]
  fn node_session_state_records_observation_and_retained_evidence() {
    let mut st = NodeSessionState::default();
    let sid = st.start_session(Some("open notes"));
    assert!(st.active_session().is_some());
    assert_eq!(st.session_task.as_deref(), Some("open notes"));
    let oid = st.record_observation(None, vec![]);
    assert!(st.observation_fresh(&oid).is_some());
    let aid = st.record_action_evidence(&oid, None, vec![], Some(json!({"status": "baseline"})));
    assert!(st.get_action_evidence(&aid).is_some());
    assert_eq!(st.get_action_evidence(&aid).unwrap().observation_id, oid);
    assert_eq!(st.get_action_evidence(&aid).unwrap().changes.as_ref().unwrap()["status"], "baseline");
    st.end_session();
    assert_eq!(st.active_session(), None);
    assert!(st.observation_fresh(&oid).is_none());
    assert!(st.get_action_evidence(&aid).is_none());
    assert!(st.session_id.is_none());
    assert_eq!(sid.starts_with("cc-"), true);
  }

  #[test]
  fn audit_regressions_coords_batch20_open_app_ssrf_and_sandbox() {
    let el = UiElementInfo {
      number: 7,
      name: "Search".to_string(),
      role: "Edit".to_string(),
      automation_id: String::new(),
      x: 1400,
      y: 620,
      width: 200,
      height: 40,
      norm_center: [500, 300],
      is_enabled: true,
      is_interactive: true,
      value: String::new(),
      states: vec!["enabled".to_string()],
    };
    assert_eq!(element_screen_center(&el), (1500, 640));
    assert!(matches!(parse_mouse_button(Some("center")), enigo::Button::Middle));
    assert!(matches!(parse_mouse_button(Some("RIGHT")), enigo::Button::Right));

    let st = Arc::new(Mutex::new(NodeSessionState::default()));
    let initial_oid = {
      let mut g = st.lock().unwrap();
      g.start_session(Some("batch20"));
      g.record_observation(None, vec![])
    };
    let steps: Vec<Value> = (0..20).map(|_| json!({"action": "wait", "duration_ms": 50})).collect();
    let batch_req = NodeInvokeRequest {
      invoke_id: "inv-batch-20".to_string(),
      command_id: "computer.control".to_string(),
      params: json!({ "observation_id": initial_oid, "actions": steps }),
      timeout_ms: None,
      approval_binding: None,
    };
    match execute_computer_control(&st, &batch_req) {
      NodeInvokeOutcome::Ok { payload, .. } => {
        assert_eq!(payload["ok"], true);
        assert_eq!(payload["count"], 20);
      }
      NodeInvokeOutcome::Err { code, message } => panic!("20-step batch failed: {code}: {message}"),
    }

    let act_req = NodeInvokeRequest {
      invoke_id: "inv-act-empty".to_string(),
      command_id: "computer.control".to_string(),
      params: json!({ "action": "activate" }),
      timeout_ms: None,
      approval_binding: None,
    };
    match execute_computer_control(&st, &act_req) {
      NodeInvokeOutcome::Err { code, .. } => assert_eq!(code, "missing_arg"),
      _ => panic!("empty activate must fail with missing_arg"),
    }

    assert!(launch_open_app_safely("notepad & calc").is_err());
    assert!(launch_open_app_safely("\\\\10.0.0.1\\share\\p.exe").is_err());
    assert!(launch_open_app_safely("http://127.0.0.1:19732/mcp").is_err());
    assert!(launch_open_app_safely("file:///C:/Windows/System32/calc.exe").is_err());
    assert!(launch_open_app_safely("C:\\temp\\run.bat").is_err());

    assert!(send_public_http_checked("http://127.0.0.1:8080/secret", 1024).is_err());
    assert!(send_public_http_checked("http://169.254.169.254/latest/meta-data", 1024).is_err());

    assert!(check_pc_path_allowed(Path::new("C:\\$Recycle.Bin\\S-1-5\\$R123"), "files.read").is_err());
    assert!(check_pc_path_allowed(Path::new("C:\\Users\\u\\.ssh\\id_ed25519"), "files.upload").is_err());
    assert!(check_pc_path_allowed(Path::new("C:\\Users\\u\\AppData\\Roaming\\com.ldjx.accountmanager\\accounts.db"), "files.read").is_err());

    let tmp_dir = std::env::temp_dir().join(format!("maam-audit-fs-{}", Uuid::new_v4().simple()));
    std::fs::create_dir_all(&tmp_dir).unwrap();
    let fpath = tmp_dir.join("lines.txt");
    std::fs::write(&fpath, "L1\nL2\nL3\nL4\nL5\n").unwrap();
    let read_req = NodeInvokeRequest {
      invoke_id: "inv-read".to_string(),
      command_id: "files.read".to_string(),
      params: json!({ "path": fpath.display().to_string(), "offset": 2, "limit": 2 }),
      timeout_ms: None,
      approval_binding: None,
    };
    match execute_command_sync(&st, &read_req) {
      NodeInvokeOutcome::Ok { payload, .. } => {
        assert_eq!(payload["content"], "L2\nL3");
        assert_eq!(payload["truncated"], true);
      }
      other => panic!("unexpected files.read outcome: {other:?}"),
    }
    let _ = std::fs::remove_dir_all(&tmp_dir);
  }

  #[test]
  fn computer_control_batch_rejects_both_action_and_actions() {
    let st = Arc::new(Mutex::new(NodeSessionState::default()));
    let req = NodeInvokeRequest {
      invoke_id: "inv-1".to_string(),
      command_id: "computer.control".to_string(),
      params: json!({"action": "wait", "actions": [{"action": "wait"}]}),
      timeout_ms: None,
      approval_binding: None,
    };
    match execute_computer_control(&st, &req) {
      NodeInvokeOutcome::Err { code, .. } => assert_eq!(code, "unknown_arg"),
      _ => panic!("expected unknown_arg for conflicting action and actions"),
    }
  }

  #[test]
  fn parse_recycle_bin_index_decodes_v2_utf16_path() {
    let mut bytes = vec![0u8; 28];
    bytes[0..8].copy_from_slice(&2u64.to_le_bytes());
    let path = "C:\\Users\\test\\old.txt";
    let units: Vec<u16> = path.encode_utf16().collect();
    bytes[24..28].copy_from_slice(&(units.len() as u32).to_le_bytes());
    for u in &units {
      bytes.extend_from_slice(&u.to_le_bytes());
    }
    let dir = std::env::temp_dir().join(format!("maam-recycle-test-{}", Uuid::new_v4().simple()));
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join("$I12345");
    std::fs::write(&file, &bytes).unwrap();
    assert_eq!(parse_recycle_bin_index(&file).as_deref(), Some(path));
    let _ = std::fs::remove_dir_all(&dir);
  }

  /// Live integration test: verifies real Muse Noise connection + `/chat/subscribe` + `/client/register-capabilities`.
  /// Run manually with:
  ///   MUSE_NODE_TEST_COOKIE_JSON=... [MUSE_NODE_TEST_PROXY=http://...] cargo test --manifest-path src-tauri/Cargo.toml live_muse_node_register -- --ignored --nocapture
  #[tokio::test]
  #[ignore]
  async fn live_muse_node_register() {
    let cookie_path = std::env::var("MUSE_NODE_TEST_COOKIE_JSON")
      .expect("set MUSE_NODE_TEST_COOKIE_JSON to a Muse cookie JSON file");
    let raw = std::fs::read_to_string(&cookie_path).expect("read cookie json");
    let arr: Vec<Value> = serde_json::from_str(&raw).expect("parse cookie json array");
    let cookie_header = arr
      .iter()
      .filter_map(|c| {
        let name = c.get("name")?.as_str()?;
        let val = c.get("value")?.as_str()?;
        Some(format!("{name}={val}"))
      })
      .collect::<Vec<_>>()
      .join("; ");
    let proxy_url = std::env::var("MUSE_NODE_TEST_PROXY")
      .ok()
      .and_then(|s| url::Url::parse(s.trim()).ok());
    let node_id = stable_node_id("live-test");
    let display_name = default_display_name();
    let (_conn, accepted, rejected, raw_resp) = establish_and_register_node(
      proxy_url.as_ref(),
      &cookie_header,
      &node_id,
      &display_name,
      None,
    )
    .await
    .expect("establish_and_register_node should succeed");
    println!(
      "[LIVE OK] node_id={node_id} accepted={accepted:?} rejected={rejected:?} raw_resp={raw_resp}"
    );
    assert!(!accepted.is_empty(), "expected at least one accepted command");
  }
}

#[cfg(test)]
mod hardening_tests {
  use super::*;

  #[test]
  fn is_public_ip_rejects_ipv4_mapped_private_and_loopback() {
    let mapped_loopback: std::net::IpAddr = "::ffff:127.0.0.1".parse().unwrap();
    let mapped_meta: std::net::IpAddr = "::ffff:169.254.169.254".parse().unwrap();
    let mapped_private: std::net::IpAddr = "::ffff:10.0.0.5".parse().unwrap();
    let mapped_public: std::net::IpAddr = "::ffff:8.8.8.8".parse().unwrap();
    assert!(!is_public_ip(mapped_loopback));
    assert!(!is_public_ip(mapped_meta));
    assert!(!is_public_ip(mapped_private));
    assert!(is_public_ip(mapped_public));
  }
}
