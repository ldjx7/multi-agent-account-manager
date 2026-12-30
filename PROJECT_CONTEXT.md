# 项目上下文与长期事实 (PROJECT_CONTEXT.md)

> 记录 `multi-agent-account-manager` 本地个性化分支的长期事实与约束。会话断点见 `SESSION_STATE.md`。最后核实：2026-12-30（基线版本 `v0.9.19`，分支标签 `v0.9.19-starnet.1`）。

---

## 一、项目定位与核心业务

- **系统名称**：`multi-agent-account-manager`（产品名「叠号」）
- **业务领域**：多 AI Agent 平台多账号的隔离登录、保活、额度查看、协议直连与群聊协作客户端。
- **核心业务矩阵**：
  1. **账号会话管理**（`src-tauri/src/session_manager.rs`）：每账号独立 WebView、预热池、切号、加载与绘制就绪判定、自动审批脚本注入。
  2. **协议直连**（`src-tauri/src/protocol_*.rs`）：Muse / Hark / Cue / 小豆 RPC 直连，失败回退 WebView。
  3. **前端管理界面**（`src/main.ts`、`src/styles.css`、`src/types.ts`）：导航栏、账号列表、设置、群聊、大脑等。
  4. **同步与代理**：代理池、WebDAV / 自建 / CF 零知识同步（`sync-server*`、`relay-worker`）。

---

## 二、代码仓库与技术栈

- **上游仓库**：`git@github.com:ldjx7/multi-agent-account-manager.git`（remote `upstream`，分支 `main`）
- **个人 Fork 仓库**：`git@github-xusofty:xusofty-cyber/multi-agent-account-manager.git`（remote `origin`，使用 `~/.ssh/id_ed25519_xusofty`）
- **本地开发分支**：`local-custom`（合并上游 `upstream/main` 或版本 tag 并推送至 `origin/codex/local-custom`，禁止推送到 `upstream`）。
- **运行环境**：Windows 桌面为主；Android / iOS 壳随上游。

| 层级 | 技术栈 | 说明 |
|---|---|---|
| 前端 | TypeScript 5.7 + Vite 6 | 无框架，字符串模板渲染 + 事件绑定 |
| 桌面壳 | Tauri 2（runtime 2.12.3 / wry 0.57.2）+ WebView2 | 命令在 `src-tauri/src/lib.rs` |
| 后端 | Rust + reqwest + tokio | 测试 `cargo test --lib` |

---

## 三、核心架构要点

- 账号「加载完成」依据：快照 `activeAccount` 等于目标且 `switchingAccount` 为空（后端 `active_slot.committed`，由 `wait_paint_and_finalize_desktop` 在页面加载完成且绘制就绪后置位）。
- `set_modal_active(true)` 会隐藏右侧账号 WebView 并冻结输入；弹窗、锁屏都复用此机制。
- 自动审批是注入账号页面的 JS（`WEBVIEW_AUTO_APPROVE_WATCHER_JS`），按按钮文字正则 + 高危词过滤匹配。

---

## 四、关键约束与红线

1. 最小实现，不随意新增依赖。
2. 不在日志/代码中写入 Token、Cookie、密码；锁定密码只存 SHA-256 哈希。
3. 只暂存明确路径；禁止 force push；不推送到上游。
4. 不运行全仓库 `cargo fmt`（基线即不符合 rustfmt 默认格式）。
5. 不暴露 Cue 高风险配置项（如 `SKIP_AUTHORIZATION=26`）。

---

## 五、决策记录

- **2026-12 跟随上游 + 本地分支**：以 merge 方式同步上游 `origin/main`，本地个性化开发统一在 `codex/local-custom` 分支进行，只推送到个人 fork `myfork`，禁止推送到上游 `origin`。
- **2026-12 本地设置存 localStorage / 本机独立 JSON**：保活停留秒数、锁定密码与自动锁定时间存 `localStorage`；Muse 自动重登邮局凭据存 `<app_data_dir>/muse-auto-relogin.json`，不进入云同步。
- **2026-12 快速构建 Profile**：在 `src-tauri/Cargo.toml` 保留正式 `[profile.release]`，并新增 `[profile.release-fast]`（`opt-level=2`、`lto="thin"`、`incremental=true`）配合 `npm run build:fast` 缩短日常打包时间。
- **2026-12 Muse 7.19 协议基线**：`protocol_muse.rs`（chat 能力数组、`app_version=HatchWindows/7.19.0.0`、`/chat/cancel`、`/api/hatch/token` force_refresh 与 notary 过期、`unary_raw_with_headers` + `muse_gateway_auth_token` 支撑 `/fs/*`）、`muse_node.rs`（节点版本 `7.19.0.0`、`files`/`system` 权限、`/api/client/runtime-state`、设备审批 `device_approval_binding`、`node.unpaired`/`service.notice`、7.19 computer-use 状态机与 29 动作回执、`files.upload/download/restore` + `net.fetch`/`browser.navigate`/`connection.health` 共 28 个注册命令）、`muse_auto_relogin.rs`（`hatch-api.meta.ai/hatch/auth/*` 原生认证 + 旧链路回退）对齐官方 7.19；**不发送 `X-Hatch-Client-Timezone`**（官方未开放中国大陆地区）；TigonNoise/PrivateAuth/CVM 属 P2 不做；`camera.snap`/`location.get`/`calendar.search`/`contacts.search` 依赖 WinRT 应用能力，_win32 节点未注册；`shell.exec` 保留为项目私有扩展。

---

## 六、本地分支与上游差异（同步时必须保留）

基线：已合并上游 `v0.9.19`（标签 `v0.9.19-starnet.1`）。以下为本地分支长期维护的核心扩展功能：

| 功能 | 说明 | 主要位置 |
|---|---|---|
| 账号列表自动收起 / 悬停展开 | 打开账号页后自动收起左侧列表，悬停展开、移出收起 | `src/main.ts`、`src/styles.css` |
| 账号搜索过滤 + 排序 | 搜索框支持中文输入法（composition 处理）；额度排序 / 重置排序 | `src/main.ts` |
| Cue 云电脑查看器 | 在集成 Cue 中打开个人资料与「Cue 的电脑」 | `src/cue-cloud-viewer.ts`、`src-tauri/capabilities/cue-screen.json`、`protocol_cue.rs` |
| Cue 个人资料侧栏 | 邀请码票卡（`ListMyAgentsAppInvitationCodes`，取 `agentsAppCodeType==1`）；账户设置（语言/系统通知/个性化广告，`Get/SetUserClientConfig` 键 21/33/30） | `protocol_cue.rs`、`session_manager.rs`（`update_cue_account_settings`）、`lib.rs`、`types.ts` |
| 额度显示 | 额外额度以「B tokens」显示 | `src/main.ts` |
| 自动审批增强 | 可选「优先始终允许」；识别「此任务内允许 / 本会话允许 / 永久允许」；高危词「密码」收窄为改/重置/找回密码 | `session_manager.rs` `WEBVIEW_AUTO_APPROVE_WATCHER_JS` |
| 轮换保活 | 导航栏「保活」开关，逐个切换全部账号，确认加载并稳定 2 秒后停留 N 秒（设置 5–30 秒，默认 15）；失败/90 秒超时跳过，每轮间隔 60 秒 | `src/main.ts`（`runKeepAliveRotation`、`KEEPALIVE_*`） |
| 锁定 | 导航栏「锁定」手动锁屏；无操作 N 分钟自动锁（0–240，0 关闭）；错 5 次冷却 30 秒 | `src/main.ts`（`lockApp`、`LOCK_*`） |
| Release 优化 | `[profile.release]` strip / lto / codegen-units=1 / opt-level="s" | `src-tauri/Cargo.toml` |
| 定时保活与全屏锁屏 | 多时段定时保活（添加/删除时段，锁屏下继续执行，可手动结束当前任务）+ 全屏锁屏 | `src/main.ts` |
| 账号额度 CSV 导出 | 导出所有账号名称、邮箱、`remoteUserId`（用户ID）、额度、重置时间等 | `src/main.ts` |
| 多账号 PC Node 与多宫格增强 | 原生 Windows PC 控制（`muse_node.rs`）+ 多账号同时控电脑 + 自适应多宫格（支持从左侧会话/通讯录列表直接拖拽入格、宫格内占满主窗口放大与一键切回多宫格/快切） | `src-tauri/src/muse_node.rs`、`src/multi-grid.ts`、`src/main.ts`、`src/styles.css` |
| 本地 Pro 扩展体系（无授权纯本地） | 通过 `cfg(has_local_extensions)` 与 `src/extensions/local/` 挂载，提供本地统一 OpenAI API 网关（`local_gateway.rs`）、批量号池均衡导入（`batch_import.rs`）、`Moltskin-Browser`（Chromium 159 v120）内核管理与 CDP 控制（`fp_browser.rs`、`cdp_client.rs`、`fp-browser.ts`）、群任务卡/接力模板/定时群日报巡检（`group_tasks.rs`、`group_scheduler.rs`）、AI 创作工坊节点画布与 DAG 调度（`studio/*`、`studio.ts`） | `src-tauri/src/extensions_local/*`、`src-tauri/capabilities/extensions-local.json`、`src/extensions/local/*` |
| Muse 自动重登与 2FA 持久化 | 失效自动邮箱验证码 + 2FA TOTP 重登（`AccountRecord.totpSecret` 参与 E2EE 云同步；邮局凭据本地落盘 `muse-auto-relogin.json`、前端表单草稿防丢失） | `src-tauri/src/muse_auto_relogin.rs`、`src/muse-auto-relogin.ts`、`storage.rs`、`cloud_sync.rs` |
| Muse 唯一用户 ID (`remoteUserId`) | 从 Muse WebView/API 提取不可变 `user_id` 持久化、云同步并在导出表输出 | `storage.rs`、`webview_scripts.rs`、`webview_lifecycle.rs`、`cloud_sync.rs`、`types.ts`、`main.ts` |
| Muse Network 纯协议互通与会话 `@` 增强 | 基于 `SERVICE_DAEMON` `peers.*` RPC 实现一键纯协议互连、状态查询、`auto` 容错兜底沟通（429/503 重试 + 协议直连兜底）、`muse_relay` 退避重试，以及 Muse WebView 内 `@` 选人与发送前自动附带 `user_id` | `protocol_muse.rs`、`accounts_proxy.rs`、`muse_relay.rs`、`mcp_bridge.rs`、`webview_scripts.rs`、`webview_lifecycle.rs`、`main.ts` |
| 3D 星链架构图与群 3D 子网图 | 全局星链 3D 拓扑点击跳号/跳群；群内 3D 子网图查看成员职责与 4 类任务板；账号顶栏显示所属群与个人「3D星网」入口；默认隐藏同 IP 提醒 | `src/muse-star-3d.ts`、`src/main.ts`、`src/styles.css`、`accounts_proxy.rs`、`storage.rs` |
| 内置 `muse2api` 网关与 720p 短视频工坊 | `MuseLocalBus` 兼容 OpenAI/`muse2api` 路由；顶部独立「短视频工坊」标签页，内置《AI解华章 v2.3.12》5 阶段 720p 流水线（`edge-tts` 多音色音频驱动、角色基准锚点图垫图、`-an` 静音对齐、流金卡拉 OK ASS 字幕、本地照片目录实拍直出/垫图、动态注册表识别 FFmpeg/edge-tts、`open_short_video_output_dir`） | `src-tauri/src/short_video_studio.rs`、`src-tauri/src/muse_bus.rs`、`src/short-video-studio.ts`、`src/main.ts` |
| 群聊多 Muse 电脑控制按成员隔离步数 | 群聊桌面控制 key 使用 `group:{group_id}:{provider}:{uuid}`，新回合按前缀重置，避免多号并行争抢步数上限 | `src-tauri/src/desktop_tools.rs`、`notes_desktop_tools.rs`、`group_chat.rs` |
| 总管派活 DAG 引擎与「派单台」 | 副号实时状态画像（额度/冷却/忙碌）、多级宽容协议解析 + 格式自修复、拓扑分层 DAG + 上游传递、可视化 SVG DAG 节点画布、防撞车台账、半自动拆单/换号重派、60s 巡检催报、本地 `SKILL.md` 批量下发、独立副屏 OS 弹窗 | `src-tauri/src/group_orchestrator.rs`、`session_manager/group_execution.rs`、`session_manager/group_dispatch_console.rs`、`src/group-dispatch-console.ts`、`src/main.ts` |
| 运营与防风控增强（AIHUB 借鉴） | `.webp -> .png` 自动转存定位、代理池 20+ 地区多选分配与 IP 对齐时区、同 IP 告警阈值可配、按 UUID 确定性 Canvas/WebGL/Audio 指纹保护 + WebRTC 防泄漏、本地桌面 AI 剪贴板置顶唤起桥 | `src-tauri/src/session_manager/aihub_enhancements.rs`、`media_cache.rs`、`webview_lifecycle.rs`、`storage.rs`、`Cargo.toml`、`src/group-dispatch-console.ts`、`src/types.ts` |
| 快速构建与移动端小改 | `[profile.release-fast]` + `npm run build:fast`；Cue 相关 WebView 调整 | `src-tauri/Cargo.toml`、`package.json`、`AccountWebActivity.kt`、`AccountWebViewController.swift` |
| Pickle 原生协议与账号隔离 | 独立本地认证/会话隔离存储、设备画像与 2FA 流程对接 | `src-tauri/src/protocol_pickle.rs`、`session_manager/auth_providers.rs`、`src/main.ts` |
| 工作台 UX 与异常诊断恢复 | 顶栏恢复胶囊、抽屉诊断卡、侧边栏「需关注」分组、双模式切换 | `src/workbench-ux.ts`、`src/main.ts`、`src/styles.css` |
| 本地-云端 AI 协同与安全沙箱 | `WorkspaceGuard` 路径与凭证防护、`Hermes` SSE 网关、`Orca` CLI 桥接、`Tailscale/Cloudflare` 隧道与 MCP 房间控制 | `workspace_guard.rs`、`protocol_hermes.rs`、`protocol_orca.rs`、`dispatch_tunnel.rs`、`mcp_bridge.rs`、`desktop_tools.rs` |
| Multi-TG 原生 TDLib 多账号管理 | 动态加载 `tdjson.dll`（支持 NuGet SHA-256 校验一键安装）、独立代理零泄露、每账号物理隔离与锁定环境特征、扫码/手机号/2FA 登录与双栏聊天 | `src-tauri/src/protocol_telegram.rs`、`src/telegram-view.ts`、`providers.rs`、`storage.rs`、`src/types.ts`、`public/logos/telegram.svg` |
| Windows WebView2 持久防遮挡加固 | 直接操作 `WRY_WEBVIEW` 容器句柄、`GWLP_WNDPROC` 底层锁定、`SetWindowRgn` 物理挖空、禁用 `CalculateNativeWinOcclusion`、崩溃重载恢复与 30s 巡检 | `src-tauri/src/platform.rs`、`session_manager/mod.rs`、`session_manager/webview_lifecycle.rs` |
| 其他 | `build.rs` 命令清单、`capabilities/manager.json`、`storage.rs`、`tauri.conf.json`、`package.json` | — |

本地提交（不含 merge）：`33125a4`、`5b3e79a`、`fae5e3c`、`4562583`、`61e4e2d`、`4d787be`、`3dcc369`、`4cfbd30`。查看最新：`git log --oneline --no-merges origin/main..HEAD`。

### 同步上游步骤

```powershell
git fetch upstream --tags
git switch local-custom
git status --short        # 确保工作区干净（autogenerated 仅换行变化可 git restore）
git merge --no-ff vX.Y.Z -m "chore(sync): merge upstream vX.Y.Z"
# 冲突高发：src/main.ts、src/styles.css、session_manager/*.rs、lib.rs、build.rs、Cargo.toml、package.json
# 原则：上游逻辑为主，保持「禁止遥测」与「禁用福利/抽奖/赞助商」底线；版本号以上游为准
npm ci; npm run build; npx tsc --noEmit
cargo check --manifest-path src-tauri/Cargo.toml --quiet
cargo test --manifest-path src-tauri/Cargo.toml --lib
```

同步后按上表逐项手测：列表收起/悬停、搜索中文、Cue 云电脑、邀请码与账户设置、自动审批、保活、锁定。


## 本地定制底线（合并上游时必须保持）
- **禁止数据上报 / 遥测**：`src-tauri/src/observability.rs`（`TELEMETRY_ENABLED` 恒为 `false`、`is_telemetry_enabled()` 恒返回 `false`）、`src-tauri/src/storage.rs`（`telemetry_enabled` 默认 `false`）、`src/main.ts`（`trackFeature` 置空、移除统计设置项），绝不向其他平台上传任何统计或使用数据。
- **不显示福利/抽奖/赞助商**：`src/main.ts` 中保持 `LOCAL_DISABLE_WELFARE_AND_SPONSORS = true`，短路 `renderGlobalNoticeStrip`、`renderSponsorBannerStrip`、`hasTopbarWelfareEntry`、`refreshWelfareData`，合并上游时不得启用多活动抽奖、赞助商弹窗/横幅或拉取相关数据。
