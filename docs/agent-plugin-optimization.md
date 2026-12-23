# DAP 插件系统优化方案

- 适用分支：`feat/agent-plugin-system`
- 基线提交：`6220d0d`
- 状态：✅ 全部优化已实施并验证通过
- 目标：在保留现有安全模型（JS 纯编解码、Rust 掌控网络与凭据）的前提下，解决宿主耦合、模块臃肿、协议表达力不足、沙箱资源失控四类问题。

---

## 0. 现状评估

| 维度 | 评价 | 说明 |
|---|---|---|
| 安全模型 | ✅ 优秀 | 插件无网络、无凭据访问，仅返回请求描述，Rust 侧做白名单/重定向/Cookie 注入 |
| 可行性验证 | ✅ 已验证 | `protocol_gemini.rs`（2682 行）已完整迁移为 `community.gemini` 插件 |
| 宿主集成 | ❌ 耦合 | `is_plugin()` / `is_protocol_capable()` 等判断散落 39 处，内置协议与插件双轨并行 |
| 模块结构 | ❌ 臃肿 | `agent_plugins.rs` 4916 行、`main.ts` 新增 1865 行 |
| 协议表达力 | ⚠️ 受限 | 单钩子 = 单请求；复杂流程靠扩充 `ProtocolRequestSpec`（已 20 个字段） |
| 沙箱资源 | ⚠️ 风险 | 无内存上限、超时不可中断、每次调用重新解析脚本 |
| 文档一致性 | ⚠️ 脱节 | 设计文档写 rquickjs + 异步 `host` API，实际为 Boa + 同步编解码钩子 |

---

## 1. P0：统一 `AgentBackend` 抽象，消除分支散落

### 1.1 问题
`direct_chat.rs`（7 处）、`group_execution.rs`（8 处）、`session_manager/mod.rs`（5 处）等位置存在如下模式：

```rust
} else if key.provider_id.is_plugin() && crate::agent_plugins::is_protocol_capable(&key.provider_id) {
  crate::agent_plugins::send_plugin_protocol_reply(...)
}
```

每新增一种能力（线程列表、上传、取消等），需同步修改所有调用点，且内置协议与插件的行为容易漂移。

### 1.2 方案

```rust
#[async_trait]
pub trait AgentBackend: Send + Sync {
  fn capabilities(&self) -> BackendCapabilities;
  fn requirements(&self) -> BackendRequirements;
  async fn check_auth(&self, ctx: &AccountCtx) -> Result<AuthStatus, BackendError>;
  async fn fetch_quota(&self, ctx: &AccountCtx) -> Result<Option<QuotaStatus>, BackendError>;
  async fn upload(&self, ctx: &AccountCtx, file: UploadInput) -> Result<UploadedRef, BackendError>;
  async fn send(&self, ctx: &AccountCtx, req: SendRequest, sink: EventSink) -> Result<SendOutcome, BackendError>;
}

pub struct BackendCapabilities { pub protocol: bool, pub stream: bool, pub thinking: bool, pub upload: bool, pub threads: bool }
pub struct BackendRequirements { pub fingerprint_browser: bool, pub webview_login: bool }

pub fn resolve_backend(provider_id: &ProviderId) -> Option<Arc<dyn AgentBackend>>;
```

- 内置协议（Muse / Hark / Cue / Xiaodou / Dot）各自实现 `AgentBackend`。
- 插件统一由 `PluginBackend { runtime: LoadedPluginRuntime }` 实现。
- 调用方统一改为：

```rust
let Some(backend) = resolve_backend(&key.provider_id) else { return fallback_webview(...) };
if backend.capabilities().protocol { backend.send(&ctx, req, sink).await? }
```

### 1.3 收益
- 调用点从“按 provider 分支”变为“按能力分支”。
- 新增能力只需扩展 trait + 各实现，不触碰业务模块。
- `requires_fingerprint_browser` 等特例下沉为 `requirements()`，不再泄漏到核心路径。

### 1.4 验收
- `grep -r "is_plugin()" src-tauri/src/session_manager` 结果仅保留展示/同步类用途（≤ 3 处）。
- 内置协议与插件走同一条 `send` 调用链。

---

## 2. P0：拆分 `agent_plugins.rs`

### 2.1 目标结构

```text
src-tauri/src/agent_plugins/
├── mod.rs            # 对外 API 与 re-export
├── manifest.rs       # AgentPluginManifest、校验、semver、权限规范化
├── package.rs        # .dhpkg / 单 JSON / 开发目录解析、图标清洗、路径校验
├── market.rs         # 市场索引、第三方源、下载、签名验证、吊销
├── store.rs          # 安装/卸载/启用、快照、同步引用、reconcile
├── settings.rs       # settingsSchema、账号设置、KV、API Key
├── http.rs           # 无重定向客户端、逐跳校验、Cookie 选择、模板渲染、JSON 路径
├── runtime.rs        # PluginBackend：check_auth / fetch_quota / upload / send
├── stream.rs         # 流式行解析、StreamLineKind、媒体提取
├── fingerprint.rs    # 指纹浏览器环境、内核下载、Cookie 同步
└── sandbox.rs        # 原 plugin_codec_sandbox.rs
```

### 2.2 约束
- 单文件 ≤ 800 行；`send_plugin_protocol_reply`（约 730 行）需拆为“构建请求 → 上传附件 → 执行请求 → 流式/非流式解析 → 结果组装”五个函数。
- 纯函数（模板渲染、JSON 路径、manifest 校验）保持无 IO，便于单测。

### 2.3 前端同步拆分
`main.ts` 中插件相关代码迁出：

```text
src/plugins/
├── market_view.ts
├── installed_view.ts
├── permission_diff.ts
├── account_settings.ts
└── api.ts            # invoke 封装与类型
```

---

## 3. P1：协议钩子升级为“多步请求计划”

### 3.1 问题
当前每个钩子只能产出一次 HTTP 请求。以下场景只能靠在 Rust 侧扩充声明式字段：
- 先取 token / nonce 再发送（Gemini 的 `SNlM0e` 已属此类）；
- 先上传附件拿 ID 再发送；
- 分页拉取线程列表；
- 鉴权失败后刷新再重试。

### 3.2 方案：Step 循环（JS 仍为纯函数）

```ts
type Step =
  | { type: "request"; request: HttpRequestPlan; state: any }
  | { type: "stream"; request: HttpRequestPlan; state: any }
  | { type: "done"; result: any; kv?: Record<string, string> }
  | { type: "error"; code: string; message: string; retryable?: boolean };

function sendMessage(input: { ctx, state, response? }): Step;
```

宿主执行器：

```rust
let mut state = Value::Null;
let mut response = None;
for _ in 0..MAX_STEPS {
  match sandbox.call(hook, json!({ "ctx": ctx, "state": state, "response": response }))? {
    Step::Request { request, state: s } => { response = Some(http.exec(validate(request)?).await?); state = s; }
    Step::Stream  { request, state: s } => { response = Some(stream_exec(request, &sink).await?); state = s; }
    Step::Done { result, kv } => return finish(result, kv),
    Step::Error(e) => return Err(e.into()),
  }
}
```

### 3.3 兼容策略
- 保留现有 `buildXxxRequest / parseXxxResponse` 钩子，宿主自动包装为单步 Step。
- `ProtocolRequestSpec` 冻结，不再新增字段；新需求一律走 Step 模式。
- `manifest.schema` 升级为 `dap/1.1`，旧插件无需改动。

### 3.4 验收
- Gemini 插件的 `SNlM0e` 获取 + 发送合并为一个 `sendMessage` 多步流程，删除 Rust 侧对应的特殊处理。

---

## 4. P1：沙箱加固

| 问题 | 现状 | 方案 |
|---|---|---|
| 内存无上限 | Boa 无堆限制，`"x".repeat(1e9)` 可致宿主 OOM | 切换 `rquickjs`，使用 `set_memory_limit` |
| 超时不可中断 | `tokio::timeout` 仅放弃等待，`spawn_blocking` 线程继续跑 | `set_interrupt_handler` 按截止时间中断，并限制全局并发 |
| 重复解析 | 每次 `invoke_hook_json` 都 `build_sandbox_context` 并重新 eval 脚本 | 按 `(plugin_id, version, sha256)` 缓存已编译上下文/字节码，池化复用 |
| `Function` 屏蔽可绕过 | `(function(){}).constructor` 仍可用 | 引擎级禁用：rquickjs 不加载 eval 内建 |
| 循环上限过低 | 固定 50k，解析大响应可能误伤 | 改为基于时间/指令预算，而非循环次数 |
| 线程占用 | 流式会话长期占用一个 blocking 线程 | 会话结束显式 drop；设置全局并发上限 |

> [!IMPORTANT]
> 已定：沙箱引擎由 Boa 切换为 `rquickjs`。钩子接口保持不变，现有插件无需修改；移除 `boa_engine` 依赖。

### 4.1 选型对比

| 维度 | Boa | rquickjs |
|---|---|---|
| 内存上限 | 无 | `set_memory_limit` |
| 超时中断 | 仅循环/递归/栈限制 | `set_interrupt_handler` |
| 字节码缓存 | 不支持 | 支持 |
| 构建 | 纯 Rust | 需 C 编译器，四端可编 |
| 安全风险 | 内存安全 | C 引擎，无 JIT，需跟进版本 |

不选 Boa + 限制的原因：脚本内部内存无法拦截；真正强杀需子进程，iOS 不可行。

### 4.2 迁移要点
- 重写 `sandbox.rs`（原 `plugin_codec_sandbox.rs`），保留 `validate_codec_script` / `invoke_hook_json` / `AsyncStreamCodecSession` 对外签名。
- `codec.*` 原生函数（sha256、hmac、base64、uuid、nowMs）迁移为 rquickjs `Function`。
- 每次调用：`Runtime` 设置内存上限 + 截止时间中断；按 `sha256` 缓存字节码。
- 回归：Gemini 插件全流程 + 死循环 / 超大字符串 / 深递归用例。

---

## 5. P2：Manifest 语义清理

### 5.1 问题
- `capabilities: ["fingerprint_browser"]` 把“环境要求”混入“功能能力”。
- 与 `auth.requireFingerprintBrowser` 重复表达。

### 5.2 方案

```json
{
  "capabilities": ["chat", "stream", "thinking", "image_in"],
  "requirements": {
    "fingerprintBrowser": true,
    "platforms": ["desktop", "android", "ios"]
  },
  "auth": { "type": "webview_cookie", "loginUrl": "...", "requiredCookieNames": ["__Secure-1PSID"] }
}
```

- `capabilities` 仅表示插件能做什么，对应 `BackendCapabilities`。
- `requirements` 表示运行所需环境，对应 `BackendRequirements`。
- 旧字段在 `validate_and_normalize_manifest` 中自动迁移，并给出弃用警告。

---

## 6. P2：文档与实现对齐

- 更新 `docs/agent-plugin-system-design.md`：
  - 运行时：确认为 rquickjs；
  - 契约：由异步 `host.http/ws/kv` 改为“纯编解码钩子 + Step 循环”；
  - 新增 `requirements` 字段、`dap/1.1` 兼容说明。
- 提供插件开发者最小模板（manifest + protocol.js）与本地调试流程。

---

## 7. 实施路线

```mermaid
flowchart LR
    A["P0 拆分 agent_plugins.rs"] --> B["P0 AgentBackend trait"]
    B --> C["P1 Step 多步协议"]
    B --> D["P1 沙箱加固"]
    C --> E["P2 Manifest 语义清理"]
    D --> E
    E --> F["P2 文档对齐"]
```

| 阶段 | 内容 | 状态 | 提交 |
|---|---|---|---|
| 1 | 拆分模块（`agent_plugins/` 12 个子模块 + 前端 `src/plugins/`） | ✅ 已完成 | `0f772da`, `f85659b` |
| 2 | 沙箱迁移至 `rquickjs`（32MB 内存上限、中断超时、并发 8、字节码缓存、无 Eval） | ✅ 已完成 | `e13066d` |
| 3 | 引入 `AgentBackend` trait 并拆分 `send.rs`，收敛宿主分支 | ✅ 已完成 | `4fda42e` |
| 4 | 多步 Step 协议 + Gemini `sendMessage` 状态机改写 | ✅ 已完成 | `efffb31` |
| 5 | Manifest 语义清理（`dap/1.1`、`requirements` vs `capabilities`） | ✅ 已完成 | `bbecae7` |
| 6 | 文档对齐 + warning 清理 + 全量验证 | ✅ 已完成 | 本次提交 |

> [!IMPORTANT]
> 阶段 1 必须是纯结构调整，禁止夹带行为变更，确保后续阶段的 diff 可审查。
