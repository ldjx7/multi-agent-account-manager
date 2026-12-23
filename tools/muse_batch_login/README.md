# Muse 网页版独立后台批量登录工具

## 特性
- **纯协议高并发**：直接走 `https://muse.ai/api/auth/native/*` + `https://auth.meta.com/hatch/session/bootstrap/` + `https://muse.ai/api/auth/check`，无需打开网页或模拟器。
- **自动独立代理池**：自动拉取 Clash 订阅节点，调用本机 `verge-mihomo.exe` 启动独立临时进程（不干扰现有 Clash Verge `7897` 端口），为每个节点映射独立的本地 HTTP 端口并测活。
- **防风控隔离**：每个账号使用独立空 Cookie 容器、`impersonate` 多浏览器 TLS 指纹轮换、独立 `X-Hatch-Waterfall-Id` 与节点出口轮询；失败自动换节点重试。
- **完整代理与凭证落盘**：
  - `output/cookies/<email>.json`：标准 JSON Cookie 数组（可直接粘贴到本客户端导入）。
  - `output/summary.csv`：记录每个账号的登录状态、**代理节点名**、**代理服务器地址**、**出口 IP**、Cookie 文件路径。
  - `output/failed_emails.csv`：失败账号及原因明细。
  - 支持断点续跑：重新运行会自动跳过 `output/results.jsonl` 中已成功的账号。

## 使用步骤
1. 复制 `.env.example` 为 `.env`，填入 `ulife.vip` 的取码凭据（博客后台 API 或 IMAP 主用户二选一）。
2. 先做 Dry-Run（测活订阅节点并预览待跑数量，不发登录请求）：
   ```bash
   python tools/muse_batch_login/batch_login.py
   ```
3. 先小批量试跑 3 个账号验证全链路：
   ```bash
   python tools/muse_batch_login/batch_login.py --limit 3 --concurrency 3 --execute
   ```
4. 确认无误后全量运行：
   ```bash
   python tools/muse_batch_login/batch_login.py --concurrency 6 --execute
   ```
