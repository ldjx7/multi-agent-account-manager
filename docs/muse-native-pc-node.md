# Muse 原生 Windows PC 节点（Route A）实现思路与技术方案

本文档完整记录在 `multi-agent-account-manager` 中移植 Windows 应用商店版 Muse 原生「电脑控制（Computer Use）」能力的背景、协议分析、架构设计、实现细节与验证方法。

---

## 1. 问题背景与路线选型

### 1.1 为什么原有电脑控制方案不好用？
原项目内置的电脑控制（`desktop_tools.rs`）基于 **WebView 注入 + Prompt 文本解析** 驱动：
- 依赖在聊天提示词里注入大量工具说明，让模型输出特定 JSON 代码块，再由前端/后端拦截解析；
- 缺少原生协议级事件通道、截图附件规范和结构化 UI 控件树（UIA），模型在 Muse 网页/协议模式下极易忽略工具格式或直接操作云端 Linux 容器（`/home/hatch`）而非本机 Windows。

### 1.2 为什么选择「路线 A：原生 Muse Node RPC 移植」？
通过对本机 Windows 应用商店安装的官方 Muse 客户端（`Facebook.Muse_6.36.100.0_x64__8xx8rvfyw5nnt`）中的托管程序集 `Muse.Core.dll`、`Muse.Automation.dll`、`Muse.Node.Abstractions.dll` 进行 .NET PE Metadata 与 IL 分析，发现：
- 官方桌面端并不是靠 Prompt 拼装，而是通过与云端 VM 复用**同一条 Noise WebSocket 加密隧道**，将本机注册为一个原生 **PC Node**；
- `multi-agent-account-manager` 的 `src-tauri/src/protocol_muse.rs` 已经完整实现了 `MuseNoiseConn`（`Noise_XX_25519_AESGCM_SHA256` 握手、分片重组、`SERVICE_DAEMON = 0` 多路复用流、代理隧道与 `lease-vm` 鉴权）。

因此，直接采用 **路线 A（原生 Node RPC 完整移植）** 可以：
1. 100% 走 Muse VM 官方原生工具调用通道（`client.invoke` / `client.invoke.result`），模型原生感知本机 Windows 节点；
2. 零外部桥接进程、零 Prompt 污染；
3. 支持在多账号管理器中**按需指派任意 1 个已登录 Muse 账号**接管本机电脑（与系统商店版 Muse 互不干扰，也避免 100+ 账号同时抢占键鼠）。

---

## 2. 官方 Muse Windows Node 协议逆向结论

从 `Muse.Core.Node.NodeProtocol`、`Muse.Core.Node.GatewayRoutes`、`Muse.Core.Node.NodeClient` 与 `Muse.Node.Abstractions.NodeArgType` 中还原出的精确协议如下：

### 2.1 传输层与连接顺序
- **网关地址**：`wss://hatch.metaaivm.com/v1/noise`（通过 `lease-vm` 获取 `vm_id`、`auth_token`、`notary_token`）。
- **App ID**：官方 Windows 客户端使用 `app_id=1831149514895559`（与网页端 `hatch-web` 同属 Noise 网关）。
- **服务号**：`SERVICE_DAEMON = 0`。
- **启动握手顺序**：
  1. 在 Stream `1` 上发送 `POST /chat/subscribe`（Body `{}`），建立服务端下行 NDJSON 事件流；
  2. 发送 `POST /client/register-capabilities` 注册本机节点身份、权限与 `device_commands` 清单；
  3. 发送 `POST /client/runtime-state`（`{"app_visibility":"active"}`）上报节点活跃状态；
  4. 持续监听 Stream `1` 下行的 `client.invoke` 事件，并每 30 秒发送 `POST /api/ping` 维持心跳。

### 2.2 `POST /client/register-capabilities` Wire Schema
```json
{
  "client_id": "win-<24-hex>",
  "platform": "windows",
  "display_name": "<COMPUTERNAME>",
  "version": "6.36.100.0",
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
    "clipboard"
  ],
  "capabilities": {
    "data_sources": {},
    "device_commands": {
      "<command_id>": {
        "description": "...",
        "required": {
          "<arg_name>": { "type": 1, "description": "..." }
        },
        "optional": { ... },
        "permissions": ["accessibility"],
        "timeout_ms": 30000,
        "supports_background_execution": false
      }
    },
    "hatch_app_commands": {}
  }
}
```
> **关键细节（经实测验证）**：参数定义中的 `type` 必须是 `NodeArgType` 的 **`i32` 整数枚举**，而非 JSON Schema 字符串：
> `1 = String`, `2 = Integer`, `3 = Number`, `4 = Boolean`, `5 = Object`, `6 = Array`。
> 传字符串会触发服务端 `HTTP 400 invalid_params: invalid type: string, expected i32`。

### 2.3 下行 `client.invoke` 与回传 `POST /client/invoke-result`
- **下行事件**（来自 `/chat/subscribe` NDJSON 流）：
  ```json
  {
    "type": "event",
    "event": "client.invoke",
    "payload": {
      "invoke_id": "...",
      "command_id": "computer.control",
      "params": { "action": "list_windows" }
    }
  }
  ```
  同时兼容 `method` / `request_id` / `command` / `params_json`（字符串形式 JSON）。
- **成功回传**（`POST /client/invoke-result`）：
  ```json
  {
    "client_id": "win-...",
    "invoke_id": "...",
    "command": "screen.snap",
    "ok": true,
    "payload_json": "{\"ok\":true,...}",
    "files": [
      {
        "data_base64": "<base64-jpeg>",
        "mime_type": "image/jpeg",
        "name": "screenshot.jpg"
      }
    ]
  }
  ```
- **错误回传**：
  ```json
  {
    "client_id": "win-...",
    "invoke_id": "...",
    "command": "...",
    "ok": false,
    "error": { "code": "invalid_params", "message": "..." }
  }
  ```

---

## 3. 分阶段架构与核心实现

### Milestone 1：原生 Node RPC 闭环与生命周期管理
- **`src-tauri/src/protocol_muse.rs`**：最小化导出 `MuseNoiseConn`、`MuseStreamEvent`、`MuseReadErr`、`SERVICE_DAEMON` 与 `connect_muse_noise_with_app_id`，复用现有代理池/Cookie/Noise 加密基础设施，不影响原有聊天链路。
- **`src-tauri/src/muse_node.rs`**：
  - `MuseNodeManager` 全局单例（`OnceLock`）：强制同一时间仅允许 **1 个** 指定 Muse 账号接管本机 PC Node；切换账号时自动停止旧节点再启动新节点；
  - 后台异步循环支持实时 `phase` 阶段汇报、30 秒 `/api/ping` 心跳、`invoke_id` 去重、断线指数退避重连（2s → 30s）以及 `watch::channel` 优雅退出；
  - 命令执行放到 `tokio::task::spawn_blocking`，避免阻塞 Noise 事件循环。

### Milestone 2：Windows `IUIAutomation` 控件树 + Set-of-Marks 截图编号标注
- **Windows UIA 控件树读取（`read_window_uia_elements`）**：
  - 在 `Cargo.toml` 启用 `windows` crate 的 `Win32_UI_Accessibility`、`Win32_System_Variant`、`Win32_System_Ole`；
  - 通过 COM `CUIAutomation` + `ControlViewWalker` 对目标窗口 `HWND` 执行有界 BFS（最多访问 450 节点、最大深度 8、最多收集 80 个控件），过滤离屏、越界和过小元素，保留按钮/输入框/复选框/菜单项/标签页/列表项/链接/滑块/文本等；
  - 按视觉顺序 `(y / 12, x)` 编号 `1..=N`，计算相对目标窗口的归一化中心坐标 `norm_center: [0..1000, 0..1000]`，并缓存在 `ObservationRecord`（按 `observation_id` 索引，保留最近 16 次、3 分钟有效期）。
- **Set-of-Marks 纯 Rust 截图编号标注（`annotate_rgb_with_som`）**：
  - 内置 5×7 像素数字点阵字模（零外部字体依赖），在 `screen.snap` / `computer.observe(view="image")` 输出的 JPEG 图像（最大宽 1280、质量 82）上直接绘制红框与编号标签；
  - `computer.control` 的 `click_element` 支持按 `observation_id` + `element_number` 或 `label` 子串精确定位并点击控件中心，同时支持 `focus`、`click`、`move`、`drag`、`scroll`、`type`、`fill`、`paste`（剪贴板备份/粘贴/恢复租借机制，完美支持中文输入）、`key` 组合键、`wait`。
- **Windows 只读系统与文件命令**：
  - 补齐 `files.list`（列目录并附带 `Get-PSDrive` 本地盘符已用/可用空间）、`files.read`（最大 64KB UTF-8 文本）、`process.list`（按内存排序前 80 进程）与 `system.which`（`where.exe`），使模型可以直接处理「分析 C 盘空间」「查看本机文件/进程」等非 GUI 请求，而不会误查云端 Linux 容器。

### Milestone 3：前端单账号指派与状态面板
- **Tauri 命令与权限**：
  - 在 `accounts_proxy.rs`、`lib.rs`、`build.rs`、`capabilities/manager.json` 注册 `start_muse_pc_node`、`stop_muse_pc_node`、`get_muse_pc_node_status`；
  - 自动生成 `src-tauri/permissions/autogenerated/{start,stop,get}_muse_pc_node*.toml`。
- **前端界面（`src/main.ts`）**：
  - 在 **设置 → 电脑控制** 顶部新增「Muse 原生 PC 节点」卡片；
  - 自动筛选所有 Muse 账号供下拉选择，提供启动/切换重启/停止/刷新按钮；
  - 打开该标签页且节点运行中时，自动每 2 秒轮询 `get_muse_pc_node_status`（离开标签页或停止节点自动清理定时器），实时展示 `phase` 阶段、已注册命令数、`nodeId`、当前选中窗口、已执行指令计数、最近指令及红色错误提示。

---

## 4. 已注册的 8 个官方原生命令一览

| 命令 ID | 用途 | 核心能力 |
| :--- | :--- | :--- |
| `computer.session` | 会话控制 | `start` / `end`，返回 `session_id` |
| `computer.observe` | 窗口与 UIA 观测 | 返回 `observation_id`、`elements[]`、`observation_tree`；`view="image"` 返回带标注截图 |
| `screen.snap` | 窗口/屏幕截图 | 返回 JPEG 图片附件（`files`）+ Set-of-Marks 编号标注 + `observation_id` |
| `computer.control` | 窗口与键鼠操控 | `list_windows`、`open_app`、`activate`、`click_element`、`focus`、`click`、`move`、`drag`、`scroll`、`type`、`fill`、`paste`、`key`、`wait` |
| `files.list` | 本地目录与磁盘空间 | 列目录文件/大小，附带 Windows 各盘符已用/可用空间 |
| `files.read` | 读取本地文本文件 | UTF-8 读取（最高 64 KB） |
| `process.list` | 枚举本地进程 | 进程名、PID、内存占用、是否有窗口 |
| `system.which` | 查询 PATH 可执行程序 | 通过 `where.exe` 解析本机命令路径 |

---

## 5. 涉及文件清单

- `src-tauri/src/muse_node.rs`（新增）：原生 Node RPC 协议、Windows UIA 控件树、Set-of-Marks 标注、8 个命令执行器、`MuseNodeManager` 及单元测试/线上联调测试
- `src-tauri/src/protocol_muse.rs`：导出 `MuseNoiseConn` 与 `connect_muse_noise_with_app_id`
- `src-tauri/src/session_manager/accounts_proxy.rs`：新增 `start_muse_pc_node`、`stop_muse_pc_node`、`get_muse_pc_node_status`
- `src-tauri/src/lib.rs`：声明 `mod muse_node` 并注册 3 个 Tauri 命令
- `src-tauri/build.rs`、`src-tauri/capabilities/manager.json`、`src-tauri/permissions/autogenerated/*muse_pc_node*.toml`：Tauri v2 命令权限注册
- `src-tauri/Cargo.toml`：启用 Windows UIA/COM/OLE features
- `src/main.ts`：设置页「电脑控制」顶部接入 Muse 原生 PC 节点卡片与 2 秒自动轮询
- `docs/local-custom-features.md`、`docs/muse-native-pc-node.md`：功能与实现方案文档

---

## 6. 验证方法与实测结果

1. **前端构建**：
   ```bash
   npm run build
   ```
   结果：`tsc && vite build` 零错误通过。
2. **Rust 单元测试**：
   ```bash
   cargo test --manifest-path src-tauri/Cargo.toml muse_node::tests
   ```
   覆盖 Wire Schema 校验、`client.invoke` 解析、`invoke-result` 封包、归一化坐标换算、UIA 观测树格式化与 Set-of-Marks 像素绘制（5 passed, 0 failed）。
3. **真实 Muse VM 线上注册联调（`#[ignore]`）**：
   ```bash
   MUSE_NODE_TEST_COOKIE_JSON="<path-to-muse-cookies.json>" \
     cargo test --manifest-path src-tauri/Cargo.toml live_muse_node_register -- --ignored --nocapture
   ```
   实测返回：
   ```text
   [LIVE OK] node_id=win-... accepted=["computer.control", "computer.observe", "computer.session", "files.list", "files.read", "process.list", "screen.snap", "system.which"] rejected=[]
   raw_resp={"accepted_data_sources":0,"accepted_device_commands":8,"accepted_hatch_app_commands":0,...}
   ```
