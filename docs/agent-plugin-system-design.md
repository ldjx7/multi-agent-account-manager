# 叠号 Agent 插件系统开发设计文档（DAP v1）

- 文档状态：设计定稿（待实施）
- 适用范围：`multi-agent-account-manager`（macOS / Windows / Android / iOS）、`diehao-pro`、`diehao-server`
- 协议版本：`dap/1`（Diehao Agent Plugin v1）

---

## 1. 设计目标与架构取舍

### 1.1 核心目标
将“具体 AI 平台适配逻辑”（登录态校验、额度提取、对话收发、流式解析、线程列表）从主程序发版周期中彻底解耦。开发者与社区用户只需提交符合 `DAP v1` 规范的轻量插件包，即可让叠号接入新的 AI Agent，并自动继承叠号的多号隔离、代理池、群聊接力、内置大脑、创作工作台与 API 网关能力。

### 1.2 为什么不直接搬运 DSH（Cordis）插件体系
| 维度 | DSH（DeepSeek Harness / Cordis） | 叠号（Tauri + Rust + 四端） | 结论 |
|---|---|---|---|
| **运行时底座** | Node.js 进程内 IoC 容器，插件直接挂载系统与 UI 钩子 | Rust 原生核心 + WebView，无内置 Node.js，且需兼顾 Android / iOS | **不可直接跑**：强依赖 Node API 与宿主私有生命周期 |
| **安全与隔离** | 同进程 JS 共享内存与文件系统权限 | 多号 Cookie/Token 为核心资产，且需保护 Pro 授权边界 | **禁止进程内任意 JS 注入** |
| **核心痛点匹配** | 通用 Agent Harness（CLI / 工具 / UI 换肤） | 多账号托管、原生协议轻量对话、多平台适配、四端同步 | **聚焦 Agent 适配插件，不重造 Cordis** |
| **工具生态复用** | 社区有大量工具插件（搜索、OCR、数据库等） | 已有 MCP 基础设施（`local_mcp` / 外部 MCP） | 桌面端可用独立子进程 **DSH-to-MCP Bridge** 间接桥接工具能力 |

---

## 2. 总体架构与宿主对接

### 2.1 系统分层架构

```mermaid
flowchart TD
    Caller["上层业务模块: 直连对话 / 多AI群聊 / 内置大脑 / 创作画布 / API网关"] --> Runtime["Rust AgentRuntime 统一调度契约"]
    Runtime --> Builtin["内置原生协议: Muse / Hark / Cue / Xiaodou / Dot"]
    Runtime --> PluginMgr["agent_plugin 模块: 生命周期 / 权限校验 / 沙箱调度"]
    PluginMgr --> WebEngine["Web DOM 引擎: 复用 WebView 隔离 + SiteAdapterConfig"]
    PluginMgr --> ProtoEngine["Protocol JS 引擎: rquickjs 无JIT沙箱 (~1MB)"]
    PluginMgr --> BridgeEngine["Local Bridge 引擎: 仅桌面端受控本地 HTTP 桥"]
    ProtoEngine --> HostCap["受控宿主能力: 域名锁死HTTP/WS + 账号代理池 + 隔离CookieJar"]
    Registry["diehao-plugins-registry (GitHub PR + CI体检)"] --> Server["diehao-server: /v1/plugins/index (Ed25519 DHPLG1签名)"]
    Server --> PluginMgr
```

### 2.2 与现有模块集成点
- **`src-tauri/src/providers.rs`**：扩展 `ProviderId` 识别 `plugin.<plugin_id>`（如 `plugin.community.deepseek`），动态合成 `ProviderSpec` 与前端展示列表。
- **`src-tauri/src/site_adapters.rs`**：Web DOM 模式插件直接映射到增强版 `SiteAdapterConfig`，保留内置与服务端签名覆盖机制。
- **`src-tauri/src/session_manager/`**：将 `direct_chat.rs`、`group_execution.rs`、`accounts_proxy.rs` 中按 `provider_id` 分发的 `match` 逐步收敛到统一 `AgentRuntime` trait；账号网络层统一经由 `proxy_bridge.rs` / `singbox_sidecar.rs` / `singbox_mobile.rs` 出网。
- **`src-tauri/src/sync_bundle.rs` & `cloud_sync.rs`**：将已安装插件清单（`id` + `version` + `enabled`）作为同步元数据，跨端同步时自动按索引拉取匹配插件。
- **`diehao-pro`**：不需为单个社区插件写定制代码；所有 `plugin.*` 账号与内置协议账号平等接入创作工作台（`studio_canvas`）、API 网关池（`local_gateway`）、多屏工作台（`multi_pane`）。
- **`diehao-server`**：在 `config_dist.rs` 复用 `kv_configs` 与 Ed25519 私钥，新增插件索引下发、后台发布与紧急吊销接口。

---

## 3. 插件包格式与 `manifest.json` 规范

### 3.1 包形态与目录结构
支持两种导入形式：
1. **标准 `.dhpkg` 包**（ZIP 归档，推荐用于市场分发与本地分享）。
2. **开发者目录**（仅桌面端开发者模式加载，支持文件变更热重载）。

```text
community.deepseek/
├── manifest.json     # 必填：元数据、运行模式、能力、权限白名单、平台支持
├── icon.svg          # 选填：<= 64KB，仅限 png / webp / svg（服务端校验剔除 script/foreignObject）
├── adapter.json      # web 模式必填（protocol 模式可选作登录态与兜底选择器）
└── protocol.js       # protocol 模式必填（ES Module，UTF-8，<= 512KB）
```

### 3.2 `manifest.json` 完整字段规范

```json
{
  "schema": "dap/1",
  "id": "community.deepseek",
  "version": "1.0.0",
  "minAppVersion": "0.9.2",
  "name": "DeepSeek",
  "shortName": "DeepSeek",
  "description": "DeepSeek 网页端原生轻协议适配器",
  "author": {
    "name": "ldjx",
    "github": "ldjx7",
    "repo": "https://github.com/example/diehao-plugin-deepseek"
  },
  "license": "MIT",
  "platforms": ["desktop", "android", "ios"],
  "mode": "protocol",
  "entryUrl": "https://chat.deepseek.com/",
  "homepageUrl": "https://chat.deepseek.com/",
  "capabilities": ["chat", "stream", "thinking", "image_in", "quota", "threads"],
  "auth": {
    "type": "webview_cookie",
    "loginUrl": "https://chat.deepseek.com/",
    "callbackOrigins": ["https://chat.deepseek.com"],
    "requiredCookieNames": ["ds_session_id"],
    "readableCookieNames": []
  },
  "permissions": {
    "allowedHosts": ["chat.deepseek.com", "static.deepseek.com"],
    "cookieHosts": ["chat.deepseek.com"],
    "mediaDownloadHosts": ["cdn.deepseek.com"],
    "allowLocalBridge": false
  },
  "entry": "protocol.js",
  "adapter": "adapter.json",
  "sha256": "<上架构建时自动生成>"
}
```

### 3.3 命名与版本约束
- **ID 规则**：`^[a-z0-9][a-z0-9-]{1,24}\.[a-z0-9][a-z0-9_-]{1,32}$`。
  - `official.*` 保留给官方插件（客户端强制校验 `DHPLG1` 签名 + `trustLevel === "official"`，未签名的 `official.*` 一律拒绝加载）。
  - 社区插件须使用 `<author>.<slug>`，内部映射为 `ProviderId("plugin.<id>")`。
- **版本号**：严格 SemVer（`MAJOR.MINOR.PATCH`），市场更新与 PR 门禁要求严格递增。
- **体积上限**：单个 `.dhpkg` 解压前 `<= 2MB`，解压后总大小 `<= 4MB`。

---

## 4. 运行引擎与标准契约

### 4.1 模式一：Web DOM 引擎（低门槛，四端复用）
直接扩展 `SiteAdapterConfig`（写入插件 `adapter.json`），增加结构化提取规则与可选 WebView 内注入钩子：
- `authCheck`：URL/Cookie/DOM 存在性判定是否已登录，及用户名/头像 CSS 选择器。
- `quotaExtract`：页面额度文本选择器与限额关键字匹配规则。
- `composerSelectors` / `sendButtonSelectors` / `stopButtonSelectors` / `assistantMessageSelectors`。
- `hooks.js`（可选，仅在对应账号隔离 WebView 页面域内执行）：补充复杂富文本上传或自定义消息提取。

适用场景：有反爬签名、需完整浏览器 JS 环境、或仅需快速适配新网页站点的场景。

### 4.2 模式二：Protocol JS 引擎（`rquickjs` 沙箱，推荐主力）
Rust 侧集成 `rquickjs`（QuickJS 解释器，无 JIT，四端可编译），每个协议调用创建受控异步上下文。**不提供 `fs`、`os`、`process`、`eval`、`Function`、`XMLHttpRequest`、`fetch`**，仅注入 `host` API。

#### 宿主注入接口契约（`host`）
```ts
export interface HostHttpRequest {
  method: "GET" | "POST" | "PUT" | "DELETE";
  url: string; // 必须为 https，且 Host 命中 manifest.permissions.allowedHosts
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  stream?: boolean; // true 时按行/SSE 块返回并配合 host.emit 流式输出
  timeoutMs?: number; // 上限由宿主限制（桌面 60s / 移动 45s）
}

export interface HostHttpResponse {
  status: number;
  headers: Record<string, string>;
  bodyText?: string;
  bodyBytes?: Uint8Array;
}

export interface HostWsOptions {
  url: string; // 必须为 wss，且 Host 命中 allowedHosts
  headers?: Record<string, string>;
}

export type StreamEmitEvent =
  | { type: "thinking"; text: string }
  | { type: "delta"; text: string }
  | { type: "media"; kind: "image" | "video" | "file"; url: string; filename?: string; headers?: Record<string, string> }
  | { type: "thread"; threadId: string; title?: string }
  | { type: "error"; code: string; message: string; retryable?: boolean }
  | { type: "done"; finalText?: string };

export interface PluginHost {
  http(req: HostHttpRequest): Promise<HostHttpResponse>;
  httpStream(req: HostHttpRequest, onChunk: (chunk: string) => void): Promise<{ status: number }>;
  wsConnect(opts: HostWsOptions, onMessage: (data: string) => void): Promise<{ send(data: string): Promise<void>; close(): Promise<void> }>;
  emit(event: StreamEmitEvent): void;
  kv: {
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<void>;
    delete(key: string): Promise<void>;
  };
  crypto: {
    sha256Hex(input: string | Uint8Array): string;
    hmacSha256Hex(key: string | Uint8Array, data: string | Uint8Array): string;
    randomUuid(): string;
  };
  log(level: "info" | "warn" | "error", message: string): void;
}
```

#### 插件必须导出的契约（`protocol.js`）
```ts
export interface PluginContext {
  accountUuid: string;
  alias: string;
  locale: string;
  platform: "desktop" | "android" | "ios";
  cookies: Record<string, string>; // 仅包含 manifest.auth.readableCookieNames 声明的键
  host: PluginHost;
}

export interface SendMessageInput {
  threadId?: string | null;
  prompt: string;
  model?: string | null;
  attachments?: Array<{ filename: string; mime: string; base64?: string }>;
}

export interface AuthCheckResult {
  authenticated: boolean;
  displayName?: string;
  avatarUrl?: string;
  reason?: string;
}

export interface QuotaCheckResult {
  status: "available" | "limited" | "unknown";
  summary: string;
  resetAtMs?: number;
}

export interface ThreadSummary {
  threadId: string;
  title: string;
  updatedAtMs?: number;
}

export async function checkAuth(ctx: PluginContext): Promise<AuthCheckResult>;
export async function fetchQuota?(ctx: PluginContext): Promise<QuotaCheckResult>;
export async function listThreads?(ctx: PluginContext): Promise<ThreadSummary[]>;
export async function sendMessage(ctx: PluginContext, input: SendMessageInput): Promise<{ threadId?: string; text: string }>;
export async function abort?(ctx: PluginContext, threadId?: string): Promise<void>;
```

### 4.3 模式三：Local Bridge（仅桌面端）
针对需要自定义 TLS 指纹（uTLS）或 WASM/本地二进制签名的特殊站点，允许桌面端插件通过本地回环 HTTP 服务（`127.0.0.1:<随机端口>`）暴露 `/v1/health`、`/v1/auth/check`、`/v1/quota`、`/v1/chat`（SSE）标准接口。需用户显式二次确认开启，默认禁止且不参与移动端同步执行。

---

## 5. 安全沙箱与信任分级

### 5.1 核心安全边界
1. **Cookie 零明文自动托管**：
   - `host.http` / `host.httpStream` / `host.wsConnect` 由 Rust 宿主按 `permissions.cookieHosts` 自动匹配账号隔离 `CookieJar` 并写入 `Cookie` 请求头。
   - **禁止向插件暴露全量 Cookie 读取接口**；仅当目标站点需要读取特定非 HttpOnly 的 CSRF/Token Cookie 放到自定义 Header 时，必须在 `auth.readableCookieNames` 显式列出（安装授权页向用户高亮展示）。
2. **严格域名锁死（含防 302 逃逸）**：
   - 请求发起前及每次 HTTP 重定向前，校验目标协议为 `https:` / `wss:` 且 Host 精确匹配或子域匹配 `permissions.allowedHosts`；禁止访问私网 IP（`127.0.0.0/8`、`10.0.0.0/8`、`192.168.0.0/16`、`169.254.0.0/16`）防止 SSRF。
   - 媒体回传下载强制校验 `url.host ∈ (allowedHosts ∪ mediaDownloadHosts)`。
3. **沙箱资源配额**：
   - 内存上限：桌面端单上下文 `32MB`，移动端 `16MB`。
   - 运行超时：单次 `checkAuth`/`fetchQuota` 上限 `15s`，单轮 `sendMessage` 无流式输出超时 `90s`；支持宿主随时 `abort` 终止 JS 虚拟机执行（QuickJS interrupt handler）。
   - `host.kv` 配额：单账号单插件总容量上限 `256KB`。
4. **静态代码禁止项（安装校验 + CI 门禁双检）**：
   - 禁用 `eval`、`new Function`、动态 `import(...)`；禁用 SVG 内 `<script>`、`<foreignObject>`、`onload=` 等事件属性。

### 5.2 三级信任体系与签名算法
复用现有 `diehao-server` 与客户端内嵌的 `PRO_PUBLIC_KEY_B64`（Ed25519 公钥），新增独立域分离签名格式 **`DHPLG1`**：
- 签名输入：`DHPLG1.{indexVersion}.{canonicalJsonOfIndex}`

| 信任等级 | 标识 | 来源 | 安装与运行策略 |
|---|---|---|---|
| `official` | 蓝标（官方） | 官方维护并经 `DHPLG1` 签名 | 可使用 `official.*` ID，全平台默认放行 |
| `verified` | 绿标（社区精选） | `diehao-plugins-registry` 审核通过并由 `diehao-server` 二次签名 | 安装时展示 `allowedHosts` 权限摘要；支持远程熔断下架 |
| `unverified` | 灰标 / 警示 | 用户本地导入 `.dhpkg` 或订阅第三方源 | 默认禁用高敏权限（`allowLocalBridge`、`readableCookieNames` 需手动逐项放行），弹窗提示“自担风险”；App Store 版不可用 |

---

## 6. 插件上架、审核、分发与熔断下架

### 6.1 上架与审核流程（GitHub PR + 自动门禁 + 服务端签名）

```mermaid
flowchart LR
    Dev["开发者本地调试: 开发者模式加载目录热重载"] --> PR["向 diehao-plugins-registry 提交 PR"]
    PR --> CI["PR Check: Schema校验 / 版本递增 / JS安全扫描 / SVG净化"]
    CI --> Review["维护者复核: allowedHosts合理性 / 无外传逻辑"]
    Review --> Merge["Merge 到 main"]
    Merge --> Pack["Release Action: 打包 .dhpkg + sha256 上传CDN"]
    Pack --> Push["PUT /v1/admin/plugins/index -> diehao-server 签名并发布"]
```

#### 仓库结构（`diehao-plugins-registry`）
```text
diehao-plugins-registry/
├── registry.json              # 自动汇总生成，禁止手改
├── scripts/
│   ├── validate-pr.mjs        # Schema / SemVer / 静态扫描 / ID防抢占
│   └── build-release.mjs      # 打 .dhpkg、算 sha256、上传资产并调用 diehao-server
└── plugins/
    ├── official.gemini/
    ├── community.deepseek/
    └── community.kimi/
```

#### PR 自动门禁检查清单
1. **目录一致性**：PR 仅允许修改 `plugins/<plugin_id>/` 下文件（禁止跨插件篡改他人目录）。
2. **ID 所有权校验**：若插件已存在，检查新 PR 作者与原 `author.github` 匹配（或由官方维护者批准接管）。
3. **版本严格递增**：`newVersion > currentVersion`。
4. **安全静态扫描**：AST 扫描 `protocol.js`，阻断动态执行、可疑硬编码 URL（非 `allowedHosts` 域名）、超限体积。
5. **沙箱冒烟测试**：使用 Rust CLI / QuickJS runner 加载模块，验证必需导出函数存在且无初始化崩溃。

### 6.2 `diehao-server` 接口设计

复用 `src/config_dist.rs` 的 `kv_configs` 存储模式（`KEY_PLUGIN_REGISTRY = "plugin_registry"`）：

| 接口 | 鉴权 | 说明 |
|---|---|---|
| `GET /v1/plugins/index` | 公开（支持 `ETag` / `If-None-Match` -> `304`） | 返回签名后的插件市场索引，含 `version`、`signature`（`DHPLG1`）、`rawPayload`、`registry: { updatedAtMs, plugins: [...], revokedIds: [...] }` |
| `PUT /v1/admin/plugins/index` | `require_admin` | 由 CI Release Action 或 `/admin` 后台提交最新索引，自动递增 `version` 并用 Ed25519 私钥签名持久化 |
| `POST /v1/admin/plugins/:id/revoke` | `require_admin` | 紧急熔断：传入 `reason` 与 `minSafeVersion`（或 `"*"` 全版本吊销），立即写入 `revokedIds` 并重签发布 |

**索引载荷示例：**
```json
{
  "ok": true,
  "version": 12,
  "updatedAtMs": 1797500000000,
  "signature": "<base64url Ed25519 signature over DHPLG1.12.{rawPayload}>",
  "rawPayload": "...",
  "registry": {
    "plugins": [
      {
        "id": "community.deepseek",
        "version": "1.0.0",
        "minAppVersion": "0.9.2",
        "trustLevel": "verified",
        "mode": "protocol",
        "platforms": ["desktop", "android", "ios"],
        "name": "DeepSeek",
        "shortName": "DeepSeek",
        "description": "DeepSeek 网页端原生轻协议适配器",
        "iconUrl": "https://cdn.example.com/plugins/community.deepseek/icon.svg",
        "downloadUrl": "https://cdn.example.com/plugins/community.deepseek/1.0.0.dhpkg",
        "sha256": "e3b0c442...",
        "permissions": {
          "allowedHosts": ["chat.deepseek.com", "static.deepseek.com"],
          "cookieHosts": ["chat.deepseek.com"],
          "readableCookieNames": []
        },
        "author": { "name": "ldjx", "github": "ldjx7" },
        "updatedAtMs": 1797500000000
      }
    ],
    "revokedIds": [
      { "id": "community.bad-plugin", "versions": "*", "reason": "存在未授权域名请求" }
    ]
  }
}
```

### 6.3 紧急熔断与客户端强制下架
客户端每次拉取 `/v1/plugins/index`（启动时静默校验 + 每 6 小时或用户打开市场时刷新）：
1. 若签名校验通过，读取 `revokedIds`。
2. 对命中吊销列表的已安装插件：**立即标记 `revoked = true` 并停止调度执行**，向用户弹窗/横幅提示吊销原因与一键卸载按钮。

### 6.4 客户端分发通道
- **官方市场源**（默认启用）：拉取 `diehao-server` 签名索引。
- **第三方源订阅**（桌面端 / 非 App Store 移动端）：用户可粘贴第三方 `index.json` HTTPS 地址，界面单独分区标 `unverified`。
- **本地导入与调试**：支持拖入 `.dhpkg` 安装；桌面端「设置 -> 开发者选项」支持指定本地插件目录，跳过签名校验但仅在本地可见，提供日志面板查看 `host.http` 请求耗时、状态码与 `host.log` 输出。

---

## 7. 移动端（Android / iOS）兼顾方案

### 7.1 四端统一引擎可行性
- **Web DOM 模式**：直接复用 `plugins/account-session` 已有 Android（`AccountWebActivity`）与 iOS（`AccountWebViewController`）隔离 WebView 及 `site_adapters` 脚本注入通路。
- **Protocol JS 模式**：`rquickjs` 采用纯解释执行（**无 JIT 编译**），完全符合 iOS 禁止动态可执行内存（`W^X` / `CS_ENFORCEMENT`）的系统要求，且体积仅约 1MB，在手机上相比多开 WebView 显著降低内存杀后台概率。
- **平台过滤**：`manifest.platforms` 不含当前运行平台，或 `mode === "local_bridge"` 时，移动端市场自动置灰提示“仅支持桌面端”。

### 7.2 移动端登录态获取（3 级免登与兜底）
由于移动端无法安装浏览器扩展自动吸取 Cookie，按以下优先级闭环：
1. **跨端加密同步（最优免登路径）**：
   - 现有 `sync_bundle.rs` / `cloud_sync.rs` 同步账号 Cookie 与加密快照，同时同步 `installedPlugins: [{ id, version, source }]`。
   - 电脑端安装插件并登录账号后，手机端拉取同步包时自动补装对应插件并直接携带 Cookie 运行 `protocol.js`，无需手机重新登录。
2. **内置隔离 WebView 登录获取 Cookie**：
   - 若手机端单独新增插件账号且 `auth.type === "webview_cookie"`，拉起 `account-session` 隔离 WebView 打开 `auth.loginUrl`，登录成功命中 `callbackOrigins` / `requiredCookieNames` 后提取 `cookieHosts` Cookie 存入当前账号 `CookieJar` 并关闭销毁 WebView。
3. **手动导入 / 扫码**：保留 `cookie` 文本粘贴与登录二维码弹窗支持。

### 7.3 iOS App Store 审核合规开关
为规避 Apple App Store 审核指南 2.5.2（禁止下载与运行未签名外部可执行代码）：
- 引入构建期/配置开关 `ENABLE_UNVERIFIED_PLUGINS`（桌面端 / Android / iOS 侧载为 `true`；iOS App Store 渠道为 `false`）：
  - 为 `false` 时隐藏“本地导入 `.dhpkg`”与“订阅第三方插件源”，仅允许从官方签名源更新**站点配置与经过官方审核签名的适配器**，文案统一表述为「站点兼容适配器」。

### 7.4 移动端网络与后台生命周期
- **统一代理出网**：移动端 `host.http` / `host.ws` 通过现有 `proxy_bridge` + `singbox_mobile` 本地 SOCKS/HTTP 通道出网，与内置账号代理行为完全一致。
- **省内存与断线续传**：移动端 `rquickjs` 单实例内存限制压至 `16MB`；App 进入后台时挂起/关闭插件 WS 长连接，恢复前台（`tauri::RunEvent::Resumed`）时按需触发 `checkAuth` 与拉取未完消息。

---

## 8. 开源版与 Pro 版功能边界

| 能力项 | 开源版 | Pro 版 | 说明 |
|---|---|---|---|
| 安装/运行 `official` & `verified` Agent 插件 | ✅ | ✅ | 扩大社区生态，保证装机量与社区贡献动力 |
| 本地导入 `.dhpkg` / 开发者热重载调试 | ✅（App Store 除外） | ✅ | 降低社区开发者适配门槛 |
| 第三方插件源订阅 | ✅（App Store 除外） | ✅ | 保持去中心化灵活性 |
| 插件 Agent 接入创作工作台节点（`studio_canvas`） | ❌ | ✅ | 复用 `FEATURE_STUDIO_CANVAS` 门控 |
| 插件 Agent 挂载本地 API 网关池（`local_gateway`） | ❌ | ✅ | 插件可直接暴露为标准 OpenAI API 供外部 IDE 调用 |
| 插件 Agent 加入多屏工作台（`multi_pane`）与群聊定时任务 | ❌ | ✅ | 复用现有 Pro 功能门控 |
| 跨端自动同步已装插件列表并自动补装 | ❌（仅保留基础备份） | ✅ | 提升多端 Pro 留存体验 |

---

## 9. 客户端数据结构与接口设计

### 9.1 本地磁盘目录（位于 `app_data_dir()`）
```text
<app_data_dir>/
└── agent_plugins/
    ├── registry.json            # 已安装插件元信息、来源、签名校验状态、启用开关
    ├── cache/
    │   └── remote_index.json    # 最近一次已验签的远程市场索引缓存
    ├── kv/
    │   └── <plugin_id>__<account_uuid>.json   # 插件私有 KV 存储
    └── installed/
        └── <plugin_id>/
            └── <version>/
                ├── manifest.json
                ├── icon.svg
                ├── adapter.json
                └── protocol.js
```

### 9.2 核心 Rust / TypeScript 模型
```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledAgentPlugin {
  pub id: String,
  pub version: String,
  pub enabled: bool,
  pub trust_level: String, // "official" | "verified" | "unverified"
  pub source_kind: String, // "official_market" | "third_party" | "local_file" | "dev_dir"
  pub source_url: Option<String>,
  pub dev_path: Option<String>,
  pub sha256: String,
  pub revoked: bool,
  pub revoke_reason: Option<String>,
  pub granted_readable_cookies: Vec<String>,
  pub granted_local_bridge: bool,
  pub installed_at_ms: u64,
  pub manifest: AgentPluginManifest,
}
```

### 9.3 新增 Tauri Commands（需同步注册 `build.rs` 与 `capabilities/manager.json`）
- `list_agent_plugins`：返回已安装插件列表与运行状态。
- `fetch_plugin_market_index(source_url, force)`：拉取并校验签名索引，标记可更新/已吊销状态。
- `install_agent_plugin_from_market(plugin_id, source_url, granted_permissions)`：下载、校验 `sha256`、验签并原子切换版本目录。
- `import_agent_plugin_package(file_path, granted_permissions)`：本地 `.dhpkg` 导入（桌面/Android）。
- `mount_dev_agent_plugin(dir_path)` / `reload_dev_agent_plugin(plugin_id)`：桌面端本地开发目录挂载与热重载。
- `set_agent_plugin_enabled(plugin_id, enabled)` / `uninstall_agent_plugin(plugin_id)`。
- `list_third_party_plugin_sources` / `upsert_third_party_plugin_source` / `remove_third_party_plugin_source`。

---

## 10. 分期落地路线与验收标准

### P1：Web DOM 插件 + 签名索引闭环（低风险快速上线）
1. 定义 `manifest.json` 校验器与 `InstalledAgentPlugin` 持久化。
2. 打通 `PluginWeb` 模式与现有 `SiteAdapterConfig` + `ProviderId("plugin.<id>")`，支持导入 `.dhpkg` 与从 `diehao-server` 拉取 `/v1/plugins/index`。
3. 完成 `diehao-server` 插件索引管理接口与 `DHPLG1` 签名及 `revokedIds` 下发。
- **验收**：不修改主程序源码，仅通过安装一个 Web 插件包即可在四端新增一个可用 AI 平台并支持发消息/收回复/代理隔离。

### P2：`rquickjs` 原生协议引擎 + 官方样板插件
1. 在 `src-tauri` 集成 `rquickjs` 并实现 `PluginHost`（域名锁死 HTTP/WS + 自动代理 + 自动 Cookie 托管 + SSE 解析 + `kv` + `crypto`）。
2. 完成桌面端「开发者热重载模式 + 日志监控面板」。
3. 将 **Gemini** 与 **DeepSeek** 制作为首批官方样板 `protocol` 插件上架验证。
- **验收**：四端可零 WebView 常驻运行 DeepSeek/Gemini 协议插件，接入多 AI 群聊、内置大脑与 Pro 创作画布/网关无异常。

### P3：社区审核流水线 + 跨端插件同步 + 工具生态桥接
1. 建立 `diehao-plugins-registry` GitHub 仓库与 PR 自动门禁/发布 Action。
2. 客户端上线完整插件市场 UI（分类筛选、权限审查弹窗、一键升级、第三方源管理、iOS 渠道开关）。
3. `sync_bundle.rs` / `cloud_sync.rs` 打通已装插件清单跨端同步补装，并视社区需求提供桌面端可选 `DSH-to-MCP Bridge`。
- **验收**：社区开发者提 PR -> CI 体检打包 -> 维护者 Merge 自动上架 -> 用户点击安装即用 -> 吊销插件后全网客户端即时停用。
