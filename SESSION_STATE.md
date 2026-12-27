# 当前会话状态与断点记录 (SESSION_STATE.md)

> 最后更新：2026-12-27 (+08:00)。
> 当前仓库：`e:\projects\github\multi-agent-account-manager\原作者\multi-agent-account-manager`（fork remote: `myfork` -> `git@github.com:xusofty-cyber/multi-agent-account-manager.git`，upstream: `origin`）
> 当前分支：`codex/local-custom`（基线 `0.9.15`，前序大功能提交 `170fa40` 已推送 `myfork`）。

---

## 零、最新断点：Muse 7.19 协议同步（未提交）

- **范围**：对照官方 `C:\Program Files\WindowsApps\Facebook.Muse_7.19.0.0_x64__8xx8rvfyw5nnt\` 同步 P0/P1 协议；**按用户要求未加 `X-Hatch-Client-Timezone` 请求头**（官方未开放中国大陆地区，加时区头会出问题）；未做 P2（TigonNoise / PrivateAuth / CVM delegation）。
- **`src-tauri/src/protocol_muse.rs`**：
  - 新增 `MUSE_CHAT_STREAM_CAPABILITIES`（`chat_cancel`/`delta_stream`/`custom_reactions`/`custom_reactions_facebook_thumbs_up_v1`）与 `MUSE_CHAT_SUBSCRIBE_CAPABILITIES`（追加 `voice_reply_captions`/`voice_user_live_transcript`），统一由 `muse_chat_subscribe_body()` / `muse_chat_stream_body()` 构造 `/chat/subscribe`、`/chat/stream` 请求体（全量替换原 `{"delta_stream":true}` 与 `capabilities:{}`/`["delta_stream"]`）。
  - Noise 握手 query 增加 `app_version=HatchWindows/7.19.0.0`。
  - `/api/hatch/token` 支持 `force_refresh`，响应兼容 `authToken`，校验 `vmId` 与请求 VM 一致，解析 `notaryTokenExpirationTs`（`parse_muse_epoch_secs`，毫秒/秒归一），缓存 TTL 不超过 notary 过期前 30s。
  - 新增 `MuseNoiseConn::cancel_chat`（`POST /chat/cancel {session_id}` → `{cancelled}`）与 `pub async fn cancel_muse_chat`；followup watcher 三处取消检查点在 break 前 best-effort 调用 `cancel_chat`。
  - `await_subscribe_ack` 增加 7.19 `{subscribed:false}` 判定并报错。
- **`src-tauri/src/muse_node.rs`**：
  - `MUSE_NODE_VERSION = "7.19.0.0"`；`enabled_permissions` 追加 `files`、`system`（未声明 `browser`/`network`/`input`/`full_disk_access`）。
  - `client.runtime_state` 先打 7.19 路由 `POST /api/client/runtime-state`，404/405 回退 `/client/runtime-state`。
  - `client.invoke` 解析 `device_approval_binding`；`await_device_approval` 按官方 `DeviceApprovalRoute::For`/`ApprovalBroker` 语义：`bindingEnabled` 缺省/false → 不审批直接执行；启用时 `reservation_id` 须为 GUID(`D`) 否则 `unsupported_command`+`approval_binding_unsupported`；`POST /nodes/device-approval` 开卡（`SERVICE_SENTINEL` 先、`SERVICE_DAEMON` 回退 404/405），`GET /approvals/{approval_id}` 700ms 轮询；拒绝/超时 → `permission_denied`（`hitl_denied`/`approval_unattended`）；开卡 400/401/403/404/405/422 → `unsupported_command`。
  - 订阅流控制事件：`node.unpaired` → 标记 `server_unpaired` 并退出节点主循环；`service.notice` → 写 `MuseNodeStatus.service_notice`。
- **`src-tauri/src/muse_auto_relogin.rs`**：
  - 新增 7.19 原生认证 `relogin_via_hatch_native`（`https://hatch-api.meta.ai`：`/hatch/auth/start` → `/send_otp {contact_point, region}` → `/confirm_otp {otp_code, auth_state?, supports_muse_link_transparency}` → `/two_factor`；头 `Authorization: Bearer`、`X-API-Version: 1.0.0`、UA `HatchWindows/7.19.0.0`）。
  - 旧链路 `muse.ai/api/auth/native/*` 保留为 `relogin_via_legacy_native`，仅在 hatch 链路不可用（`fallback_legacy`）时回退；`find_frl_access_token` 递归查找 `frl_access_token` 后继续 `auth.meta.com/hatch/session/bootstrap/` 换 Cookie。
- **全量对齐追加（用户要求「请尽可能全量对齐」）**：
  - `src-tauri/src/muse_node.rs` 对齐官方 7.19 `NodeCatalog::Register` 的电脑控制与文件/连接器子系统：
    - 状态机：`NodeSessionState` 增加 `SESSION_IDLE_TIMEOUT=300s`、`OBSERVATION_TTL=180s`、`EVIDENCE_TTL=120s`、`MAX_ACTION_EVIDENCE=16`、按窗口最近观测记录、`ActionEvidence`/`TrashedRecord`。
    - `computer.session` / `computer.observe` / `screen.snap` / `computer.control` 对齐官方回执（`{ok, action, state, side_effect, observed_effect, target_closed, next_observation_id, observation}`）、`view=compact|full|controls|changes|image`、`mode=retained` + `action_id`、`changes` 差异、`observation_tree`、foreground/遮挡/无响应/过期观测拒绝、浏览器窗口不传图、`image_digest`、UIA 直接 `Invoke`/`Toggle`/`Select`/`Expand`/`Collapse`/`ValuePattern`。
    - `COMPUTER_CONTROL_ACTIONS` 29 个动作 + `actions` 批量（1–20）+ 窗口布局 + `hold_key`/`release_key`/`left_mouse_down`/`left_mouse_up`/`left_press`/`download`/`choose_file`/`save_file`。
    - 新增/对齐注册命令（共 28 个）：`files.upload`/`files.download`/`files.restore`、`net.fetch`、`browser.navigate`、`connection.health`；官方参数别名（`from_path`/`to_path`、`old_text`/`new_text`、`paths_json`、`limit`、`recursive`）已在执行分支兼容；`shell.exec` 保留为项目私有扩展。
    - `files.upload` / `files.download` 通过 `protocol_muse::unary_raw_with_headers` 走 Noise `/fs/upload`（multipart `file` 字段 + `path`/`create_parent`/`overwrite`）、`/fs/stat?path=`、`/fs/raw/<path>`（`Range` 分块 + 不覆盖 + 危险扩展名拒绝 + `Zone.Identifier`），Bearer token 由 `muse_gateway_auth_token` 获取；`files.restore` 按 `files.trash` 记录的回收站 `$I`/`$R` 恢复，拒绝非本节点回收项（`not_trashed_by_node`）。
  - `src-tauri/src/protocol_muse.rs` 新增 `encrypt_noise_request_ex` / `unary_raw_with_headers`（自定义头与 content-type）、`muse_gateway_auth_token`。
  - `src-tauri/Cargo.toml` `reqwest` 启用 `blocking`。
- **未做（推迟/有意留空）**：
  - `X-Hatch-Client-Timezone` 按用户要求不加；P2（TigonNoise / PrivateAuth / CVM `delegation.`）不做。
  - 官方 4 个依赖 WinRT 应用能力的命令未注册：`camera.snap`、`location.get`、`calendar.search`、`contacts.search`（本机 Win32 节点无对应应用能力，实测 WinRT 请求挂起/拒绝）。
  - 真实账号、真实 PC Node、真实网关 `/nodes/device-approval`、`/fs/*` 路由均未做实机联调。
- **专家审查与二轮加固（对照官方 `Facebook.Muse_7.19.0.0` 程序集全量复核）**：
  - 修复 **C-1**：`scroll`/`fill`/`type`/`paste` 按 `element_number` 点击时改用真实屏幕像素中心 `element_screen_center()`（不再误传 `0..1000` 归一化坐标），`click`/`move` 未命中控件时显式返回 `stale_observation`（不再静默点击窗口中心）。
  - 修复 **C-2**：`observation_payload()` 补齐顶层 `"ok": true`；`ActionEvidence` 记录真实 `changes`，`mode=retained` 按请求返回 `compact`/`changes`。
  - 修复 **C-3**：`open_app` 移除 `cmd /C start` 防命令注入，拦截 Shell 元字符、UNC 路径、脚本扩展名与非公网 URL。
  - 修复 **I-1 ~ I-6 & M-1 ~ M-2**：观测/证据缓存扩容至 32 并自动串联 20 步批处理的 `next_observation_id`；补齐 `activate` 无参校验与 `focus=false`、`button=center`、`hold_key`/`release_key` 的 `chord`、`files.upload` 唯一 `uploads/<tag>-<name>`、`files.list`/`files.read` 的 `offset`/`limit` 有界流式读取与全套 `files.*` 的 `~` 展开 + 敏感凭据/回收站沙箱拦截（`check_pc_path_allowed`）；`net.fetch`/`download` 改为逐跳公网校验 + `.resolve_to_addrs()` 防 DNS Rebinding + `.no_proxy()` + `Read::take` 有界流；`direct_chat.rs` 停止生成接线 `cancel_active_muse_chat`；`muse_auto_relogin.rs` 补齐官方 7.19 `registration_state` 枚举分类与 `/hatch/auth/two_factor/send_code`；`SERVICE_DAEMON` 优先走原生 `/client/runtime-state`。
- **验证**：`cargo check --manifest-path src-tauri/Cargo.toml --all-targets` 通过（0 error，`cancel_muse_chat` 死代码告警已消除）；`cargo test --manifest-path src-tauri/Cargo.toml --lib` **265 passed / 0 failed / 1 ignored**（新增 `audit_regressions_coords_batch20_open_app_ssrf_and_sandbox` 与 `hatch_v719_registration_states_and_two_factor_methods_parse_cleanly` 回归单测）；Critical/Important 缺陷清零。

---

## 一、当前任务概览

- **主线目标**：完成 3D 星链架构图与群 3D 子网图、Muse 自动重登 2FA 持久化与表单防丢失、内置 `muse2api` 兼容网关 + 《AI解华章 v2.3.12》720p 短视频自动化工坊（含本地照片目录读取）、以及群聊多 Muse 电脑控制按成员隔离步数计数修复，并同步更新项目记忆文档推送 `myfork`。

---

## 二、本轮已完成工作

1. **星链架构可视化与界面降噪（提交 `170fa40`）**
   - 默认关闭同 IP 网络分流提醒条与 `{N}号同IP` 徽标（`storage.rs` `shared_ip_warning_enabled: false`，`src/main.ts` 严格 `=== true`）。
   - 新增 3D 星链组织架构图与群聊 **「3D子网图」**（含成员职责及 4 类任务板：需审批/正办/待办/已办），并在账号主舞台顶栏展示所属群快捷标签与个人 **「3D星网」** 入口（`src/muse-star-3d.ts`、`src/main.ts`、`src/styles.css`、`get_muse_star_topology`）。
   - 新增 `[profile.release-fast]` 与 `npm run build:fast` / `build:fast:bundle` 快速构建路径。

2. **Muse 自动重登 2FA 云同步与配置持久化（提交 `170fa40`）**
   - `AccountRecord` 新增 `totpSecret` 并接入 E2EE 云同步（`storage.rs`、`cloud_sync.rs`、`types.ts`）；`muse_auto_relogin.rs` 优先使用账号绑定的 `totp_secret` 与托管邮箱验证码接口。
   - 修复设置页自动重登表单在重渲染或测试连接时清空输入的问题（`src/muse-auto-relogin.ts` 表单草稿缓存 + `<app_data_dir>/muse-auto-relogin.json` 磁盘持久化）。

3. **内置 `muse2api` 兼容网关 + 《AI解华章 v2.3.12》720p 短视频工坊（提交 `170fa40`）**
   - **`src-tauri/src/muse_bus.rs` & `short_video_studio.rs`**：内置 OpenAI / `muse2api` 兼容路由（`/v1/models`、`/v1/chat/completions`、`/v1/images/generations`、`/v1/videos`、`GET /v1/videos/{id}`），自动轮换 Muse 账号池并避开视频冷却。
   - **顶部独立标签页**：重构为顶部「短视频工坊」标签（`src/short-video-studio.ts`、`src/main.ts`），后台运行不遮挡聊天/群聊。
   - **动态环境识别与目录打开**：`resolve_ffmpeg_binary()` / `resolve_edge_tts_binary()` 动态查询进程 `PATH` 与 Windows 注册表 `HKCU`/`HKLM` `Path` 并静默执行（`CREATE_NO_WINDOW`）；新增 `open_short_video_output_dir` 专用命令打开输出目录。
   - **v2.3.12 720p 工业流水线**：黄金三段对白驱动脚本 -> `edge-tts` 多音色分角色合成与 `ffprobe` 实测音频驱动时间轴（`-14 LUFS` + 可选 BGM `-20dB` 闪避）-> 单期角色基准锚点图 `char_ref` 垫图关键帧 -> 720p 禁口型穿帮图生视频 -> `-an` 剥离 AI 原声、按实测时长裁剪/补帧（缺镜自动 Ken Burns 兜底）+ 流金卡拉 OK ASS 字幕（`Primary=&H002BD4FF`、`Secondary=&H00FFFFFF`、`MarginV=267`、`≤14字/行`、`≤2行/屏`）+ `REVIEW.md`。
   - **本地照片目录读取**：支持选定本地照片目录（均匀抽样），提供「实拍直出（跳过 AI 生图、保留真实面貌直接图生视频）」与「参考垫图」双模式。

4. **群聊多 Muse 电脑控制步数隔离修复（本次提交）**
   - 定位到用户在群聊遇到 `[已达到最大控制步数（1 步）]` 的双重根因：① 本地 `accounts.db` 中 `computerUse.maxSteps` 被设为 `1`（在「设置 → 电脑控制 → 单次最大轮次」改为 `0` 即不限可立解）；② 群聊桌面控制原先所有成员共用同一个 `group:{group_id}` 计数器导致并行抢额度。
   - **`src-tauri/src/desktop_tools.rs`、`notes_desktop_tools.rs`、`group_chat.rs`**：群聊桌面控制 key 改为按成员隔离 `group:{group_id}:{provider}:{uuid}`，并在新回合时按前缀 `reset_chat_desktop_sessions_with_prefix` 重置全群成员步数。

5. **总管派活引擎与「总管派单台」全套升级（借鉴 AIHUB，待本地构建验证）**
   - **协议与调度层（`src-tauri/src/group_orchestrator.rs`、`session_manager/group_execution.rs`）**：
     - `CommanderWorker` 新增 `CommanderWorkerStatus` 实时状态画像（剩余额度/耗尽/忙碌/冷却/视频冷却/工作备注），自动注入总管 Prompt。
     - `parse_commander_plan` 升级为多级宽容解析（` ```dispatch``` ` JSON 含 `id`/`depends_on` + `[[SEND:...]]`/`[[AIHUB_SEND:...]]` 总线标签 + Markdown 表格/标题/列表 `@成员:`），单轮上限扩至 12 项；新增 `reply_suggests_unparsed_dispatch` 与一次自动格式修正重试，避免总管派单静默退化。
     - 新增 `partition_dispatch_layers` 拓扑分层 DAG 执行器与 `render_task_instruction_with_upstream`（支持 `{{t1}}` 上游注入），汇总阶段动态放宽每成员字符预算（3000–8000 字），并向总管与副号自动注入活跃台账防撞车提醒。
   - **半自动派单台、60s 巡检与本地技能批量下发（`src-tauri/src/session_manager/group_dispatch_console.rs`、`src/group-dispatch-console.ts`、`src/main.ts`、`lib.rs`、`build.rs`、`capabilities/manager.json`、`permissions/autogenerated/*.toml`）**：
     - 新增 6 个 Tauri 命令：`preview_commander_dispatch_from_last_reply`、`batch_dispatch_group_tasks`、`reassign_group_task_message`、`patrol_and_nudge_group_tasks`、`scan_local_skills`、`batch_deploy_skill_to_members`。
     - 群聊顶栏新增「派单台」入口：支持抓总管末条拆单、按行一对一 / `{{item}}` 模板分片分配给空闲副号、防撞车预警、同步登记 3D 任务板、换号重派、60 秒自动巡检 + 一键催报汇总回总管、扫描本地 `SKILL.md` 并批量下发至群成员。

6. **AIHUB 第一/二/三批运营与防风控增强全部落地（待本地构建验证）**
   - **第一批**：`Cargo.toml` 为 `image` 开启 `webp` 特性，`media_cache.rs` 下载缓存图片自动将 `.webp` 转高清 `.png` 并定位目录；`aihub_enhancements.rs` 实现代理池 20+ 地区自动分组、按所选地区批量分配节点（支持仅补全未分配 + 自动对齐账号时区）、一键全员按代理对齐时区，以及 `AppSettings.shared_ip_warning_threshold`（2–50 可配）。
   - **第二批**：`open_detached_tool_window` + `capabilities/manager.json`（`detached-*`）+ `main.ts` `?detached=dispatch-console` 独立启动路径，支持将「总管派单台」弹出为原生系统窗口拖到副屏；`group-dispatch-console.ts` 新增「DAG 节点画布」SVG 贝塞尔连线视图与 3 套内置多 Muse 模板（短片故事 4 节点 / 并行调研汇总 / 30s 竖屏多镜头）。
   - **第三批**：`build_account_fingerprint_guard_js` 在 `webview_lifecycle.rs` 注入按 `account.uuid` 派生的确定性 Canvas/WebGL/Audio 指纹扰动与 WebRTC `iceTransportPolicy: 'relay'` 防真实 IP 泄漏（可在派单台「运营工具箱」动态开关保存）；新增本地桌面 AI 一键唤起桥（`list_desktop_ai_targets` / `send_text_to_desktop_ai`，`arboard` 写剪贴板 + Windows `EnumWindows`/`SetForegroundWindow` 置顶 Antigravity/Cursor/Claude/ChatGPT 等窗口，零 Shell 执行）。

7. **主界面 4 项精简与 QQ 风格「最近联系人 / 未读消息」列表（`src/main.ts`、`src/styles.css`）**
   - 隐藏顶栏「特别感谢」与「公告中心」按钮；移除左侧账号行中紧跟账号名的分组/群名称徽标（`.wx-group-pill`），避免遮挡账号名称。
   - 左上角带未读数字的消息气泡按钮（`#rail-all-messages-btn`）改为可点击切换「未读消息 / 最近联系」，并在会话列表顶部新增 QQ 风格快捷切换条（`全部` / `最近联系` / `未读 (N)` + `全部已读`），其中「最近联系」按最新发送/收到消息时间戳严格倒序排列。

8. **吸收 `AI-Team-Office-Muse` 派单状态机 3 项工程改进（`group_orchestrator.rs`、`group_execution.rs`、`group_dispatch_console.rs`、`group-dispatch-console.ts`）**
   - 巡检自动对账：在 `patrol_and_nudge_group_tasks` 扫描 `InProgress` 任务卡，关联消息已 `Done`/`Error` 或超 30 分钟无活跃消息时自动纠偏状态并上报 `reconciledCount`。
   - 派单幂等 `dedupeKey`：`batch_dispatch_group_tasks` 增加 5 秒内容指纹防连点防重拦截。
   - 成员派生状态与战绩画像：`CommanderWorkerStatus` 与 `DispatchWorkerInfo` 补全 `activity_state`（`working / thinking / idle`）与 `completed_count`（累计已完成单数），同步注入总管 Prompt 与派单台成员胶囊。

---

## 三、验证证据

- `npx tsc --noEmit`：通过（0 错误）。
- `cargo test --manifest-path src-tauri/Cargo.toml --lib short_video_studio`：通过（`4 passed; 0 failed`）。
- `cargo check --manifest-path src-tauri/Cargo.toml --lib`：通过（退出码 0，0 错误）。
- `npm run build:fast`：通过（`EXIT=0`，已产出 `src-tauri/target/release-fast/multi-agent-account-manager.exe`）。

---

## 四、当前风险与后续待办

- 本机运行副本 `D:\GreenSoft\multi-agent-account-manager.exe` 需在关闭旧进程后由 `target/release-fast/multi-agent-account-manager.exe` 替换生效（如需包含本次群聊步数隔离修复，可再跑一次增量 `npm run build:fast`）。
- 工作区内未跟踪的本地私有文件（`docs/muse_accounts.csv`、`docs/x-blog-mail-admin-and-oracle-deploy-20261226.md`、`.codegraph/*`、`muse-autologin-pack/`）严禁提交到任何远端仓库。
