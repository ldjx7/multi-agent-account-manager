# Multi-TG 多账号 Telegram 客户端架构与实现方案

## 1. 设计目标与防风控核心原则

本方案旨在单台本地计算机上稳定运行多个 Telegram 账号客户端，实现**网络出口隔离、设备指纹独立、本地存储沙箱化、运行时行为去关联**，从而在单机多开场景下规避 Telegram 风控系统检测。

### 1.1 防风控四大铁律

1. **网络出口物理隔离（禁止混流与直连回退）**
   - 严禁使用 TUN 模式或系统全局代理（会导致多账号流量混流、本地 DNS 泄露或 UDP 泄露）。
   - 采用单进程 `sing-box` 监听多个本地 `127.0.0.1` 回环端口（如 `10801`、`10802`...），通过 `route.rules` 按 `inbound` 标签一对一路由到各自独立的外部节点（独享静态住宅 IP / ISP / 独立 VPS）。
   - 配置独立的远端 DNS 解析（绑定对应 `outbound`），阻断本地 DNS 泄露；路由 `final` 设为 `block`，确保节点断线时绝不回退到本机真实 IP 直连。

2. **指纹真实性与跨维度一致性**
   - `api_id` / `api_hash` 必须与 `device_model`、`system_version`、`application_version` 逻辑自洽（例如 Windows 桌面端参数不能混用 iOS 设备型号）。
   - **时空与语言匹配**：`system_language_code` 应与出口 IP 所属国家/地区一致（如美国节点配 `en`，日本节点配 `ja`）。

3. **指纹“首次生成即永久锁定”**
   - 每个账号首次创建时从设备指纹池抽取一套参数，写入本地配置文件持久化。后续重启必须复用同一套指纹和同一出口节点，避免设备参数或跨国 IP 频繁漂移触发二次校验或封禁。

4. **沙箱隔离与错峰调度**
   - 每个账号拥有独立的 TDLib `database_directory` 与 `files_directory`（`sandboxes/<account_id>/db` 与 `files`），禁止共享任何密钥或缓存目录。
   - 多账号批量启动时加入随机延迟队列（Jitter 3~8 秒），禁止同一秒内并发发起大量 MTProto 握手。

---

## 2. 技术栈选型与总体架构

### 2.1 技术栈

- **桌面壳与后端核心**：**Tauri v2 + Rust (Tokio)**
  - 利用原生 WebView2 渲染 UI，内存占用极低；Rust 后端负责生命周期管理、TDLib 多实例并发调度与 `sing-box` Sidecar 进程托管。
- **前端界面**：**TypeScript + Vite**（可基于开源 React/TS Telegram UI 改造）
  - 仅负责纯界面展示与本地 IPC 交互，**不直接发起任何外网请求**，彻底避开浏览器指纹（Canvas、WebGL、AudioContext、WebRTC、TLS JA3）检测。
- **协议引擎**：**TDLib (`tdjson.dll` / `libtdjson.so`)**
  - 弃用第三方逆向协议库（如 Telethon / Pyrogram / GramJS），直接调用官方 C++ 核心库，确保 MTProto 握手、加密层、心跳与 Layer 版本 100% 与官方客户端一致。
- **网络路由层**：**sing-box（Sidecar 单进程多路由模式）**

### 2.2 系统分层架构图

```text
+-------------------------------------------------------------------+
|               TypeScript + Vite 前端 UI 层 (Tauri WebView2)        |
|        纯界面渲染，无直接联网；通过 invoke / event 与 Rust 通信      |
+-------------------------------------------------------------------+
           |  account_id: acc_01             |  account_id: acc_02
           v                                 v
+-------------------------------------------------------------------+
|                  Rust 后端核心调度层 (Tauri Core)                   |
|  +-----------------------------+   +---------------------------+  |
|  |   TDLib Client #1           |   |   TDLib Client #2         |  |
|  |   - 沙箱: sandboxes/acc_01  |   |   - 沙箱: sandboxes/acc_02 |  |
|  |   - 锁定指纹 A              |   |   - 锁定指纹 B            |  |
|  |   - 代理: 127.0.0.1:10801   |   |   - 代理: 127.0.0.1:10802 |  |
|  +-----------------------------+   +---------------------------+  |
+-------------------------------------------------------------------+
           | SOCKS5 (10801)                  | SOCKS5 (10802)
           v                                 v
+-------------------------------------------------------------------+
|               sing-box Sidecar 核心路由进程 (单实例)               |
|  - Inbound: in-acc_01 (10801) ---> Outbound: out-acc_01 (US IP)   |
|  - Inbound: in-acc_02 (10802) ---> Outbound: out-acc_02 (JP IP)   |
|  - DNS: 各账号绑定独立远端 DoH + detour，final 全部 block 兜底      |
+-------------------------------------------------------------------+
```

---

## 3. GitHub 开源项目复用与开发提速路线

为大幅缩短开发周期，建议直接复用以下开源项目模块：

### 3.1 路线 A：Tauri v2 拼装复用（推荐：单窗口集中管理多账号）

| 层级 | 参考开源项目 | 复用方式与改造要点 |
| :--- | :--- | :--- |
| **前端 UI 层** | `evgeny-nadymov/telegram-react` | 完整开源的 React + TDLib 客户端。剥离其自带的 WASM `TdLibController.js`，将 JSON 指令收发替换为 Tauri 的 `invoke('td_send_cmd')` 与 `listen('tdlib-event')`，外层增加账号切换侧边栏即可复用全部聊天 UI。 |
| **前端 UI 备选** | `Ajaxy/telegram-tt` (Web A) / `morethanwords/tweb` (Web K) | TypeScript/Vite 编写，UI 极度还原官方。可抽离组件层，底层通讯仍对接 Rust TDLib。 |
| **Rust TDLib 层** | `paper-plane-developers/tdlib-rs`、`paper-plane-developers/paper-plane` | 参考 `paper-plane` 的多账号 Session 切换、目录隔离与认证状态机设计；生产环境可直接用 `libloading` 动态加载 `tdjson.dll` 以避免 Windows MSVC 静态链接障碍。 |
| **Sidecar 托管** | `clash-verge-rev/clash-verge-rev`、`OneBox` | 参考 Tauri v2 下如何封装 `sing-box` 的配置生成、日志流捕获及 Windows 异常退出进程清理。 |

### 3.2 路线 B：轻魔改官方 C++ 客户端 + Tauri 启动器（最快落地）

| 对比维度 | 路线 A（Tauri + `telegram-react` + Rust TDLib） | 路线 B（Tauri 控制台 + 魔改 `tdesktop` / `AyuGramDesktop`） |
| :--- | :--- | :--- |
| **开发周期** | 1~2 周（需对接前端状态层与多账号切换栏） | 极快（仅需修改几十行 C++ 指纹读取逻辑 + 写启动器） |
| **核心改法** | 全套逻辑收敛在单 Tauri 应用内 | 修改 `tdesktop` 的 `Platform::DeviceModelPretty()` 与 `SystemVersionPretty()`，使其从 `-workdir` 下的 `fingerprint.json` 读取参数，再由 Tauri 注入端口拉起多进程 |
| **资源占用** | 极低（单进程多实例，30 账号约 1GB 内存） | 较高（20 个号即 20 个 Qt 窗口，约 3~5GB 内存） |
| **适用场景** | 需要单窗口集中操作、消息聚合、自动化扩展 | 只需要最快速度多开独立原版窗口 |

---

## 4. 工程目录结构与核心配置（路线 A 完整实现）

### 4.1 目录结构

```text
multi-tg/
├── package.json
├── vite.config.ts
├── docs/
│   └── ARCHITECTURE.md
├── src/                                  # TypeScript + Vite 前端
│   ├── main.ts
│   └── tgClient.ts
└── src-tauri/
    ├── Cargo.toml
    ├── tauri.conf.json
    ├── capabilities/
    │   └── default.json                  # Tauri v2 Sidecar 权限声明
    ├── binaries/
    │   └── sing-box-x86_64-pc-windows-msvc.exe
    ├── libs/
    │   └── tdjson.dll                    # 连同 libssl / libcrypto / zlib1 一并放入
    └── src/
        ├── main.rs
        ├── lib.rs
        ├── fingerprint.rs                # 设备指纹池与持久化锁定
        ├── singbox.rs                    # sing-box 配置生成 + Sidecar + Windows Job Object
        └── tdlib_pool.rs                 # TDLib 多实例异步调度池
```

### 4.2 `src-tauri/Cargo.toml`

```toml
[package]
name = "multi-tg"
version = "0.1.0"
edition = "2021"

[build-dependencies]
tauri-build = { version = "2", features = [] }

[dependencies]
tauri = { version = "2", features = [] }
tauri-plugin-shell = "2"
serde = { version = "1.0", features = ["derive"] }
serde_json = "1.0"
tokio = { version = "1", features = ["full"] }
rand = "0.8"
libloading = "0.8"
anyhow = "1.0"

[target.'cfg(windows)'.dependencies]
windows-sys = { version = "0.59", features = [
    "Win32_Foundation",
    "Win32_System_JobObjects",
    "Win32_System_Threading",
] }
```

### 4.3 `src-tauri/tauri.conf.json` 与权限配置

`src-tauri/tauri.conf.json` 关键配置：

```json
{
  "bundle": {
    "active": true,
    "externalBin": ["binaries/sing-box"],
    "resources": ["libs/*"]
  }
}
```

`src-tauri/capabilities/default.json`（Tauri v2 必须显式授权 Sidecar 执行权限）：

```json
{
  "$schema": "../gen/schemas/desktop-schema.json",
  "identifier": "default",
  "description": "Allow sing-box sidecar execution",
  "windows": ["main"],
  "permissions": [
    "core:default",
    {
      "identifier": "shell:allow-execute",
      "allow": [
        {
          "name": "binaries/sing-box",
          "sidecar": true,
          "args": true
        }
      ]
    }
  ]
}
```

---

## 5. Rust 后端核心模块代码

### 5.1 `src-tauri/src/fingerprint.rs`（指纹模板池与持久化锁定）

```rust
use rand::seq::SliceRandom;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Fingerprint {
    pub api_id: i32,
    pub api_hash: String,
    pub device_model: String,
    pub system_version: String,
    pub application_version: String,
    pub system_language_code: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccountProfile {
    pub account_id: String,
    pub local_port: u16,
    pub outbound: serde_json::Value,
    pub fingerprint: Fingerprint,
}

fn template_pool() -> Vec<(&'static str, i32, &'static str, &'static str, &'static str, &'static str)> {
    vec![
        ("desktop_win", 2040, "b18441a1ff607e10a989891a5462e627", "Desktop", "Windows 11", "5.8.3 x64"),
        ("desktop_win", 2040, "b18441a1ff607e10a989891a5462e627", "ASUS ROG Strix G16", "Windows 10", "5.7.2 x64"),
        ("desktop_mac", 2834, "68875f756c9b237a1fa9163f74863f6f", "MacBook Pro M3", "macOS 14.6.1", "11.2.1"),
        ("android", 6, "eb06d4abfb49dc3eeb1aeb98ae0f581e", "Samsung SM-S928B", "SDK 34", "11.3.0 (5352)"),
        ("android", 6, "eb06d4abfb49dc3eeb1aeb98ae0f581e", "Google Pixel 8 Pro", "SDK 34", "11.2.2 (5290)"),
    ]
}

pub fn load_or_create_profile(
    store_path: &Path,
    account_id: &str,
    local_port: u16,
    outbound: serde_json::Value,
    lang_code: &str,
) -> anyhow::Result<Vec<AccountProfile>> {
    let mut profiles: Vec<AccountProfile> = if store_path.exists() {
        let raw = fs::read_to_string(store_path)?;
        serde_json::from_str(&raw).unwrap_or_default()
    } else {
        Vec::new()
    };

    if !profiles.iter().any(|p| p.account_id == account_id) {
        let pool = template_pool();
        let mut rng = rand::thread_rng();
        let (_, api_id, api_hash, dev, sys, app_ver) = pool.choose(&mut rng).unwrap();

        profiles.push(AccountProfile {
            account_id: account_id.to_string(),
            local_port,
            outbound,
            fingerprint: Fingerprint {
                api_id: *api_id,
                api_hash: (*api_hash).to_string(),
                device_model: (*dev).to_string(),
                system_version: (*sys).to_string(),
                application_version: (*app_ver).to_string(),
                system_language_code: lang_code.to_string(),
            },
        });

        if let Some(parent) = store_path.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(store_path, serde_json::to_string_pretty(&profiles)?)?;
    }

    Ok(profiles)
}
```

### 5.2 `src-tauri/src/singbox.rs`（多路由配置生成 + Sidecar + Windows Job Object）

通过 Windows `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` 绑定 `sing-box` 进程，确保主程序异常崩溃或被强杀时不会留下占用端口的孤儿进程。

```rust
use crate::fingerprint::AccountProfile;
use serde_json::{json, Value};
use std::fs;
use std::path::Path;
use std::sync::Mutex;
use tauri::{AppHandle, Manager};
use tauri_plugin_shell::process::CommandChild;
use tauri_plugin_shell::ShellExt;

pub struct SingBoxState {
    pub child: Mutex<Option<CommandChild>>,
    #[cfg(windows)]
    pub job_handle: Mutex<Option<isize>>,
}

impl Default for SingBoxState {
    fn default() -> Self {
        Self {
            child: Mutex::new(None),
            #[cfg(windows)]
            job_handle: Mutex::new(None),
        }
    }
}

pub fn build_singbox_config(profiles: &[AccountProfile]) -> Value {
    let mut inbounds = Vec::new();
    let mut outbounds = Vec::new();
    let mut rules = vec![json!({ "protocol": "dns", "outbound": "dns-out" })];
    let mut dns_servers = Vec::new();
    let mut dns_rules = Vec::new();

    for acc in profiles {
        let in_tag = format!("in-{}", acc.account_id);
        let out_tag = format!("out-{}", acc.account_id);
        let dns_tag = format!("dns-{}", acc.account_id);

        inbounds.push(json!({
            "type": "socks",
            "tag": in_tag,
            "listen": "127.0.0.1",
            "listen_port": acc.local_port,
            "sniff": false
        }));

        let mut out_obj = acc.outbound.clone();
        if let Some(map) = out_obj.as_object_mut() {
            map.insert("tag".to_string(), json!(out_tag));
        }
        outbounds.push(out_obj);

        rules.push(json!({
            "inbound": [in_tag],
            "outbound": out_tag
        }));

        dns_servers.push(json!({
            "tag": dns_tag,
            "address": "https://1.1.1.1/dns-query",
            "detour": out_tag
        }));

        dns_rules.push(json!({
            "inbound": [in_tag],
            "server": dns_tag
        }));
    }

    outbounds.push(json!({ "type": "block", "tag": "block" }));
    outbounds.push(json!({ "type": "dns", "tag": "dns-out" }));
    dns_servers.push(json!({ "tag": "dns-block", "address": "rcode://refused" }));

    json!({
        "log": { "level": "warn", "timestamp": true },
        "dns": {
            "servers": dns_servers,
            "rules": dns_rules,
            "final": "dns-block",
            "strategy": "ipv4_only"
        },
        "inbounds": inbounds,
        "outbounds": outbounds,
        "route": {
            "rules": rules,
            "final": "block"
        }
    })
}

#[cfg(windows)]
fn attach_to_kill_on_close_job(pid: u32, state: &SingBoxState) {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_ALL_ACCESS};

    unsafe {
        let mut job_guard = state.job_handle.lock().unwrap();
        let job = if let Some(h) = *job_guard {
            h as *mut core::ffi::c_void
        } else {
            let h = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            SetInformationJobObject(
                h,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const core::ffi::c_void,
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            );
            *job_guard = Some(h as isize);
            h
        };

        let proc_handle = OpenProcess(PROCESS_ALL_ACCESS, 0, pid);
        if !proc_handle.is_null() {
            AssignProcessToJobObject(job, proc_handle);
            CloseHandle(proc_handle);
        }
    }
}

pub fn start_singbox(app: &AppHandle, profiles: &[AccountProfile], config_path: &Path) -> anyhow::Result<()> {
    let state = app.state::<SingBoxState>();
    stop_singbox(app);

    let cfg = build_singbox_config(profiles);
    fs::write(config_path, serde_json::to_string_pretty(&cfg)?)?;

    let cmd = app
        .shell()
        .sidecar("sing-box")?
        .args(["run", "-c", config_path.to_str().unwrap()]);

    let (_rx, child) = cmd.spawn()?;
    #[cfg(windows)]
    attach_to_kill_on_close_job(child.pid(), &state);

    let mut guard = state.child.lock().unwrap();
    *guard = Some(child);
    Ok(())
}

pub fn stop_singbox(app: &AppHandle) {
    let state = app.state::<SingBoxState>();
    let mut guard = state.child.lock().unwrap();
    if let Some(child) = guard.take() {
        let _ = child.kill();
    }
}
```

### 5.3 `src-tauri/src/tdlib_pool.rs`（TDLib 多实例异步调度池）

```rust
use crate::fingerprint::AccountProfile;
use libloading::{Library, Symbol};
use rand::Rng;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::ffi::{CStr, CString};
use std::os::raw::{c_char, c_double, c_int};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

type FnCreateClient = unsafe extern "C" fn() -> c_int;
type FnSend = unsafe extern "C" fn(c_int, *const c_char);
type FnReceive = unsafe extern "C" fn(c_double) -> *const c_char;
type FnExecute = unsafe extern "C" fn(*const c_char) -> *const c_char;

pub struct TdLibPool {
    lib: Arc<Library>,
    clients: Arc<Mutex<HashMap<i32, AccountProfile>>>,
    data_root: PathBuf,
}

impl TdLibPool {
    pub fn new(dll_path: PathBuf, data_root: PathBuf) -> anyhow::Result<Self> {
        let lib = unsafe { Library::new(dll_path)? };
        let pool = Self {
            lib: Arc::new(lib),
            clients: Arc::new(Mutex::new(HashMap::new())),
            data_root,
        };
        pool.execute(json!({ "@type": "setLogVerbosityLevel", "new_verbosity_level": 1 }));
        Ok(pool)
    }

    pub fn execute(&self, req: Value) -> Option<Value> {
        let c_req = CString::new(req.to_string()).ok()?;
        unsafe {
            let func: Symbol<FnExecute> = self.lib.get(b"td_execute\0").ok()?;
            let res_ptr = func(c_req.as_ptr());
            if res_ptr.is_null() {
                return None;
            }
            let s = CStr::from_ptr(res_ptr).to_str().ok()?;
            serde_json::from_str(s).ok()
        }
    }

    pub fn send(&self, client_id: i32, req: Value) {
        if let Ok(c_req) = CString::new(req.to_string()) {
            unsafe {
                if let Ok(func) = self.lib.get::<FnSend>(b"td_send\0") {
                    func(client_id, c_req.as_ptr());
                }
            }
        }
    }

    pub fn start_event_loop(self: &Arc<Self>, app: AppHandle) {
        let pool = Arc::clone(self);
        std::thread::spawn(move || loop {
            let event_opt: Option<Value> = unsafe {
                let Ok(func) = pool.lib.get::<FnReceive>(b"td_receive\0") else {
                    break;
                };
                let ptr = func(1.0);
                if ptr.is_null() {
                    None
                } else {
                    CStr::from_ptr(ptr)
                        .to_str()
                        .ok()
                        .and_then(|s| serde_json::from_str(s).ok())
                }
            };

            let Some(event) = event_opt else { continue };
            let Some(client_id) = event.get("@client_id").and_then(|v| v.as_i64()).map(|v| v as i32) else {
                continue;
            };

            let profile_opt = pool.clients.lock().unwrap().get(&client_id).cloned();
            let Some(profile) = profile_opt else { continue };

            if event.get("@type").and_then(|v| v.as_str()) == Some("updateAuthorizationState") {
                if event["authorization_state"]["@type"].as_str() == Some("authorizationStateWaitTdlibParameters") {
                    pool.init_account_session(client_id, &profile);
                }
            }

            let _ = app.emit(
                "tdlib-event",
                json!({
                    "account_id": profile.account_id,
                    "client_id": client_id,
                    "payload": event
                }),
            );
        });
    }

    fn init_account_session(&self, client_id: i32, profile: &AccountProfile) {
        let sandbox = self.data_root.join("sandboxes").join(&profile.account_id);
        let db_dir = sandbox.join("db");
        let files_dir = sandbox.join("files");
        let _ = std::fs::create_dir_all(&db_dir);
        let _ = std::fs::create_dir_all(&files_dir);

        // 1. 先强制绑定该账号在 sing-box 中的专属 SOCKS5 端口
        self.send(
            client_id,
            json!({
                "@type": "addProxy",
                "server": "127.0.0.1",
                "port": profile.local_port,
                "enable": true,
                "type": {
                    "@type": "proxyTypeSocks5",
                    "username": "",
                    "password": ""
                }
            }),
        );

        // 2. 下发锁定指纹与独立沙箱目录
        let fp = &profile.fingerprint;
        self.send(
            client_id,
            json!({
                "@type": "setTdlibParameters",
                "use_test_dc": false,
                "database_directory": db_dir.to_string_lossy(),
                "files_directory": files_dir.to_string_lossy(),
                "database_encryption_key": "",
                "use_file_database": true,
                "use_chat_info_database": true,
                "use_message_database": true,
                "use_secret_chats": true,
                "api_id": fp.api_id,
                "api_hash": fp.api_hash,
                "system_language_code": fp.system_language_code,
                "device_model": fp.device_model,
                "system_version": fp.system_version,
                "application_version": fp.application_version
            }),
        );
    }

    pub async fn launch_staggered(self: &Arc<Self>, profiles: Vec<AccountProfile>) {
        for (idx, profile) in profiles.into_iter().enumerate() {
            if idx > 0 {
                let jitter_ms = rand::thread_rng().gen_range(3000..=8000);
                tokio::time::sleep(Duration::from_millis(jitter_ms)).await;
            }

            let client_id = unsafe {
                let func: Symbol<FnCreateClient> = self.lib.get(b"td_create_client_id\0").unwrap();
                func()
            };
            self.clients.lock().unwrap().insert(client_id, profile);
            self.send(client_id, json!({ "@type": "getOption", "name": "version" }));
        }
    }
}
```

### 5.4 `src-tauri/src/lib.rs`（Tauri 入口与 IPC 命令注册）

```rust
mod fingerprint;
mod singbox;
mod tdlib_pool;

use fingerprint::{load_or_create_profile, AccountProfile};
use serde_json::Value;
use singbox::{start_singbox, stop_singbox, SingBoxState};
use std::sync::Arc;
use tauri::{AppHandle, Manager, State};
use tdlib_pool::TdLibPool;

struct AppTdState(Arc<TdLibPool>);

#[tauri::command]
async fn boot_accounts(
    app: AppHandle,
    td_state: State<'_, AppTdState>,
    accounts_input: Vec<(String, u16, Value, String)>,
) -> Result<Vec<AccountProfile>, String> {
    let app_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let store_path = app_dir.join("accounts_store.json");
    let sb_cfg_path = app_dir.join("singbox_config.json");

    let mut all_profiles = Vec::new();
    for (acc_id, port, outbound, lang) in accounts_input {
        all_profiles = load_or_create_profile(&store_path, &acc_id, port, outbound, &lang)
            .map_err(|e| e.to_string())?;
    }

    start_singbox(&app, &all_profiles, &sb_cfg_path).map_err(|e| e.to_string())?;

    let pool = Arc::clone(&td_state.0);
    let to_launch = all_profiles.clone();
    tauri::async_runtime::spawn(async move {
        pool.launch_staggered(to_launch).await;
    });

    Ok(all_profiles)
}

#[tauri::command]
async fn td_send_cmd(
    td_state: State<'_, AppTdState>,
    client_id: i32,
    payload: Value,
) -> Result<(), String> {
    td_state.0.send(client_id, payload);
    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        .manage(SingBoxState::default())
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            let app_dir = app.path().app_data_dir()?;
            let res_dir = app.path().resource_dir()?;
            let dll_path = res_dir.join("libs").join("tdjson.dll");

            let pool = Arc::new(TdLibPool::new(dll_path, app_dir)?);
            pool.start_event_loop(app.handle().clone());
            app.manage(AppTdState(pool));
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                stop_singbox(window.app_handle());
            }
        })
        .invoke_handler(tauri::generate_handler![boot_accounts, td_send_cmd])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
```

---

## 6. TypeScript / Vite 前端接入示例（`src/tgClient.ts`）

```typescript
import { invoke } from '@tauri-apps/api/core';
import { listen, UnlistenFn } from '@tauri-apps/api/event';

export interface TdEventMessage {
  account_id: string;
  client_id: number;
  payload: Record<string, any>;
}

export async function bootAllAccounts() {
  return await invoke('boot_accounts', {
    accountsInput: [
      [
        'acc_us_01',
        10801,
        {
          type: 'socks',
          server: 'TARGET_US_IP',
          server_port: 10001,
          username: 'USER_1',
          password: 'PASS_1',
        },
        'en',
      ],
      [
        'acc_jp_02',
        10802,
        {
          type: 'shadowsocks',
          server: 'TARGET_JP_IP',
          server_port: 10002,
          method: 'aes-256-gcm',
          password: 'SS_PASSWORD',
        },
        'ja',
      ],
    ],
  });
}

export async function sendPhoneNumber(clientId: number, phoneNumber: string) {
  await invoke('td_send_cmd', {
    clientId,
    payload: {
      '@type': 'setAuthenticationPhoneNumber',
      phone_number: phoneNumber,
    },
  });
}

export async function sendAuthCode(clientId: number, code: string) {
  await invoke('td_send_cmd', {
    clientId,
    payload: {
      '@type': 'checkAuthenticationCode',
      code,
    },
  });
}

export async function subscribeTdEvents(
  handler: (msg: TdEventMessage) => void
): Promise<UnlistenFn> {
  return await listen<TdEventMessage>('tdlib-event', (event) => {
    handler(event.payload);
  });
}
```

---

## 7. 构建与生产环境防风控验证清单

1. **二进制与动态库准备**
   - `sing-box`：从官方 Release 下载后重命名为 `sing-box-x86_64-pc-windows-msvc.exe` 放入 `src-tauri/binaries/`。
   - `tdjson.dll`：通过 `vcpkg install tdlib:x64-windows` 或官方预编译包获取，连同 `libssl-*.dll`、`libcrypto-*.dll`、`zlib1.dll` 放入 `src-tauri/libs/`。
2. **出口 IP 与 DNS 泄露验证**
   - 启动后端后执行：
     - `curl --socks5-hostname 127.0.0.1:10801 https://api.ipify.org`
     - `curl --socks5-hostname 127.0.0.1:10802 https://api.ipify.org`
   - 确认返回各自的独立住宅/VPS 出口 IP，且关闭节点时请求立即失败而非回落本机 IP。
3. **节点与养号操作规范**
   - 严禁多个账号共用同一廉价共享机场节点；每个账号绑定独立 ISP 或干净 VPS IP。
   - 新登录或刚切换设备的账号保持静默挂机 24~48 小时（仅接收消息推送），禁止上线即高频加群、拉人或群发。
