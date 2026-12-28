import { invoke } from "@tauri-apps/api/core";

export interface MuseAutoReloginConfig {
  enabled: boolean;
  mailApiBaseUrl: string;
  mailApiEmail: string;
  mailApiPassword: string;
  mailApiToken: string;
  sshHost: string;
  otpTimeoutSecs: number;
  cooldownSecs: number;
  totpSecrets: Record<string, string>;
}

export interface MuseReloginAttempt {
  accountUuid: string;
  alias: string;
  email: string;
  ok: boolean;
  status: string;
  detail: string;
  finishedAtSecs: number;
  elapsedMs: number;
}

export interface MuseAutoReloginStatus {
  enabled: boolean;
  hasCredentials: boolean;
  inFlightUuids: string[];
  recent: MuseReloginAttempt[];
}

export interface MuseMailTestResult {
  ok: boolean;
  message: string;
  adminMailboxes: number;
  remoteTotpAccounts: number;
  elapsedMs: number;
}

const STORAGE_KEY = "maam.museAutoRelogin.v1";

let cachedStatus: MuseAutoReloginStatus = {
  enabled: false,
  hasCredentials: false,
  inFlightUuids: [],
  recent: [],
};

let mailTestFeedback = "";
let mailTestBusy = false;
let batchReloginBusy = false;
let cachedConfig: MuseAutoReloginConfig | null = null;
let reloginStatusTimer: number | null = null;

const manualInFlight = new Set<string>();

function ensureReloginStatusPolling(onRerender: () => void): void {
  if (cachedStatus.inFlightUuids.length === 0) {
    if (reloginStatusTimer !== null) {
      window.clearInterval(reloginStatusTimer);
      reloginStatusTimer = null;
    }
    return;
  }
  if (reloginStatusTimer !== null) return;
  reloginStatusTimer = window.setInterval(() => {
    if (!document.querySelector("#muse-relogin-refresh-btn")) {
      if (reloginStatusTimer !== null) {
        window.clearInterval(reloginStatusTimer);
        reloginStatusTimer = null;
      }
      return;
    }
    void refreshMuseAutoReloginStatus().then(() => {
      if (cachedStatus.inFlightUuids.length === 0 && reloginStatusTimer !== null) {
        window.clearInterval(reloginStatusTimer);
        reloginStatusTimer = null;
      }
      onRerender();
    });
  }, 2500);
}

export function defaultMuseAutoReloginConfig(): MuseAutoReloginConfig {
  return {
    enabled: false,
    mailApiBaseUrl: "https://blog.ulife.vip/api",
    mailApiEmail: "",
    mailApiPassword: "",
    mailApiToken: "",
    sshHost: "",
    otpTimeoutSecs: 50,
    cooldownSecs: 1800,
    totpSecrets: {},
  };
}

export function loadMuseAutoReloginConfig(): MuseAutoReloginConfig {
  if (cachedConfig) {
    return { ...cachedConfig, totpSecrets: { ...cachedConfig.totpSecrets } };
  }
  const def = defaultMuseAutoReloginConfig();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      cachedConfig = def;
      return def;
    }
    const p = JSON.parse(raw) as Partial<MuseAutoReloginConfig>;
    const totpSecrets: Record<string, string> = {};
    if (p.totpSecrets && typeof p.totpSecrets === "object") {
      for (const [k, v] of Object.entries(p.totpSecrets)) {
        if (typeof k === "string" && typeof v === "string" && k.trim() && v.trim()) {
          totpSecrets[k.trim().toLowerCase()] = v.trim();
        }
      }
    }
    const loaded: MuseAutoReloginConfig = {
      enabled: Boolean(p.enabled),
      mailApiBaseUrl: typeof p.mailApiBaseUrl === "string" && p.mailApiBaseUrl.trim() ? p.mailApiBaseUrl.trim() : def.mailApiBaseUrl,
      mailApiEmail: typeof p.mailApiEmail === "string" ? p.mailApiEmail.trim() : "",
      mailApiPassword: typeof p.mailApiPassword === "string" ? p.mailApiPassword : "",
      mailApiToken: typeof p.mailApiToken === "string" ? p.mailApiToken.trim() : "",
      sshHost: typeof p.sshHost === "string" ? p.sshHost.trim() : "",
      otpTimeoutSecs: Math.max(15, Math.min(120, Number(p.otpTimeoutSecs ?? def.otpTimeoutSecs) || def.otpTimeoutSecs)),
      cooldownSecs: Math.max(60, Math.min(86400, Number(p.cooldownSecs ?? def.cooldownSecs) || def.cooldownSecs)),
      totpSecrets,
    };
    cachedConfig = loaded;
    return { ...loaded, totpSecrets: { ...loaded.totpSecrets } };
  } catch {
    cachedConfig = def;
    return def;
  }
}

export function saveMuseAutoReloginConfig(cfg: MuseAutoReloginConfig): void {
  cachedConfig = { ...cfg, totpSecrets: { ...cfg.totpSecrets } };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage errors; in-memory cachedConfig still holds latest values
  }
}

export function parseTotpSecretsText(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim().toLowerCase();
    const val = trimmed.slice(eqIdx + 1).trim();
    if (key && val) {
      out[key] = val;
    }
  }
  return out;
}

export function formatTotpSecretsText(map: Record<string, string>): string {
  return Object.entries(map)
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
}

export async function syncMuseAutoReloginConfigToBackend(
  cfg?: MuseAutoReloginConfig
): Promise<MuseAutoReloginStatus> {
  const target = cfg ?? loadMuseAutoReloginConfig();
  try {
    cachedStatus = await invoke<MuseAutoReloginStatus>("set_muse_auto_relogin_config", {
      config: target,
    });
  } catch {
    // ignore on unsupported platforms
  }
  return cachedStatus;
}

export async function refreshMuseAutoReloginStatus(): Promise<MuseAutoReloginStatus> {
  try {
    cachedStatus = await invoke<MuseAutoReloginStatus>("get_muse_auto_relogin_status");
  } catch {
    // ignore
  }
  return cachedStatus;
}

export function isMuseReloggingIn(uuid: string): boolean {
  return manualInFlight.has(uuid) || cachedStatus.inFlightUuids.includes(uuid);
}

export async function triggerManualMuseRelogin(
  accountUuid: string,
  alias: string,
  onNotice: (msg: string) => void,
  onRerender: () => void
): Promise<void> {
  if (manualInFlight.has(accountUuid)) return;
  manualInFlight.add(accountUuid);
  onNotice(`正在为「${alias}」执行自动重登（发码 + 邮箱取码 + 注入 Cookie）...`);
  onRerender();
  try {
    const attempt = await invoke<MuseReloginAttempt>("relogin_muse_account", { accountUuid });
    await refreshMuseAutoReloginStatus();
    if (attempt.ok) {
      onNotice(`「${alias}」自动重登成功（耗时 ${(attempt.elapsedMs / 1000).toFixed(1)}s）`);
    } else {
      onNotice(`「${alias}」自动重登失败（${attempt.status}）：${attempt.detail}`);
    }
  } catch (err) {
    onNotice(`「${alias}」自动重登失败：${String(err)}`);
  } finally {
    manualInFlight.delete(accountUuid);
    onRerender();
  }
}

export function renderMuseAutoReloginSettingsSection(escapeHtml: (s: string) => string): string {
  const cfg = loadMuseAutoReloginConfig();
  const totpText = formatTotpSecretsText(cfg.totpSecrets);
  const recentHtml =
    cachedStatus.recent.length === 0
      ? `<div class="field-hint">暂无自动重登记录。</div>`
      : `<div class="muse-relogin-log-list">
          ${cachedStatus.recent
            .slice(0, 6)
            .map((r) => {
              const timeStr = r.finishedAtSecs
                ? new Date(r.finishedAtSecs * 1000).toLocaleTimeString()
                : "";
              const cls = r.ok ? "is-ok" : "is-err";
              return `<div class="muse-relogin-log-row ${cls}">
                <span class="muse-relogin-log-badge">${r.ok ? "成功" : "失败"}</span>
                <span class="muse-relogin-log-name">${escapeHtml(r.alias)} (${escapeHtml(r.email)})</span>
                <span class="muse-relogin-log-detail">${escapeHtml(r.detail || r.status)}</span>
                <span class="muse-relogin-log-time">${escapeHtml(timeStr)}</span>
              </div>`;
            })
            .join("")}
        </div>`;

  return `
    <div class="muse-relogin-card">
      <div class="muse-relogin-card-head">
        <strong>Muse 登录失效自动重登（支持 ulife.vip / QQ / 163 邮箱 + 2FA）</strong>
        <span class="field-hint">自动对接邮局后台 /admin/mailboxes（ulife.vip）、/admin/mail（QQ/163/Foxmail/yeah.net）与 /admin/muse（自动读取云端 2FA 动态码）；所有凭据仅存本机，不参与云同步</span>
      </div>
      <label class="toggle-row" for="muse-relogin-enabled">
        <span>启用 Muse 登录失效自动重登</span>
        <input id="muse-relogin-enabled" type="checkbox" ${cfg.enabled ? "checked" : ""} />
      </label>
      <div class="field">
        <label for="muse-relogin-api-url">邮局 API 地址</label>
        <input id="muse-relogin-api-url" type="text" value="${escapeHtml(cfg.mailApiBaseUrl)}" placeholder="https://blog.ulife.vip/api" />
      </div>
      <div class="field-row-2">
        <div class="field">
          <label for="muse-relogin-api-email">邮局管理员邮箱（可选）</label>
          <input id="muse-relogin-api-email" type="text" value="${escapeHtml(cfg.mailApiEmail)}" placeholder="admin@example.com" />
        </div>
        <div class="field">
          <label for="muse-relogin-api-pass">邮局管理员密码（可选）</label>
          <input id="muse-relogin-api-pass" type="password" value="${escapeHtml(cfg.mailApiPassword)}" placeholder="留空则使用 Token 或 SSH" />
        </div>
      </div>
      <div class="field-row-2">
        <div class="field">
          <label for="muse-relogin-api-token">邮局 Bearer Token（可选）</label>
          <input id="muse-relogin-api-token" type="password" value="${escapeHtml(cfg.mailApiToken)}" placeholder="直接填 Token 可跳过登录" />
        </div>
        <div class="field">
          <label for="muse-relogin-ssh-host">SSH 取 Token 主机别名（可选）</label>
          <input id="muse-relogin-ssh-host" type="text" value="${escapeHtml(cfg.sshHost)}" placeholder="如 oracle-osaka" />
        </div>
      </div>
      <div class="field-row-2">
        <div class="field">
          <label for="muse-relogin-otp-timeout">取码超时（秒，15-120）</label>
          <input id="muse-relogin-otp-timeout" type="number" min="15" max="120" value="${cfg.otpTimeoutSecs}" />
        </div>
        <div class="field">
          <label for="muse-relogin-cooldown">单账号失败冷却（秒，60-86400）</label>
          <input id="muse-relogin-cooldown" type="number" min="60" max="86400" value="${cfg.cooldownSecs}" />
        </div>
      </div>
      <div class="field">
        <label for="muse-relogin-totp-secrets">本地 2FA TOTP 密钥覆盖（可选；未填时自动从后台 /admin/muse 拉取实时 2FA 码）</label>
        <textarea id="muse-relogin-totp-secrets" rows="3" placeholder="user1@ulife.vip=JBSWY3DPEHPK3PXP&#10;user2@qq.com=otpauth://totp/Muse:user2?secret=JBSWY3DPEHPK3PXP">${escapeHtml(totpText)}</textarea>
      </div>
      <div class="muse-relogin-actions">
        <button id="muse-relogin-save-btn" class="wx-pill-btn primary" type="button">保存自动重登配置</button>
        <button id="muse-relogin-test-btn" class="wx-pill-btn" type="button" ${mailTestBusy ? "disabled" : ""}>${mailTestBusy ? "测试中..." : "测试邮局连接"}</button>
        <button id="muse-relogin-batch-btn" class="wx-pill-btn" type="button" ${batchReloginBusy ? "disabled" : ""}>${batchReloginBusy ? "排队中..." : "一键重登全部失效 Muse"}</button>
        <button id="muse-relogin-refresh-btn" class="wx-pill-btn" type="button">刷新日志${cachedStatus.inFlightUuids.length > 0 ? ` (${cachedStatus.inFlightUuids.length} 进行中)` : ""}</button>
      </div>
      ${mailTestFeedback ? `<div class="field-hint">${escapeHtml(mailTestFeedback)}</div>` : ""}
      ${recentHtml}
    </div>
  `;
}

function readFormConfig(): MuseAutoReloginConfig {
  const enabled = Boolean(document.querySelector<HTMLInputElement>("#muse-relogin-enabled")?.checked);
  const mailApiBaseUrl = document.querySelector<HTMLInputElement>("#muse-relogin-api-url")?.value.trim() || "https://blog.ulife.vip/api";
  const mailApiEmail = document.querySelector<HTMLInputElement>("#muse-relogin-api-email")?.value.trim() || "";
  const mailApiPassword = document.querySelector<HTMLInputElement>("#muse-relogin-api-pass")?.value || "";
  const mailApiToken = document.querySelector<HTMLInputElement>("#muse-relogin-api-token")?.value.trim() || "";
  const sshHost = document.querySelector<HTMLInputElement>("#muse-relogin-ssh-host")?.value.trim() || "";
  const otpTimeoutSecs = Math.max(
    15,
    Math.min(120, Number(document.querySelector<HTMLInputElement>("#muse-relogin-otp-timeout")?.value) || 50)
  );
  const cooldownSecs = Math.max(
    60,
    Math.min(86400, Number(document.querySelector<HTMLInputElement>("#muse-relogin-cooldown")?.value) || 1800)
  );
  const totpRaw = document.querySelector<HTMLTextAreaElement>("#muse-relogin-totp-secrets")?.value || "";
  return {
    enabled,
    mailApiBaseUrl,
    mailApiEmail,
    mailApiPassword,
    mailApiToken,
    sshHost,
    otpTimeoutSecs,
    cooldownSecs,
    totpSecrets: parseTotpSecretsText(totpRaw),
  };
}

export function bindMuseAutoReloginSettingsEvents(
  onNotice: (msg: string) => void,
  onRerender: () => void
): void {
  document.querySelector("#muse-relogin-save-btn")?.addEventListener("click", async () => {
    const cfg = readFormConfig();
    saveMuseAutoReloginConfig(cfg);
    await syncMuseAutoReloginConfigToBackend(cfg);
    const totpCount = Object.keys(cfg.totpSecrets).length;
    onNotice(
      cfg.enabled
        ? `Muse 自动重登已启用（已配置 ${totpCount} 个本地 2FA 密钥）`
        : "Muse 自动重登配置已保存（当前未启用）"
    );
    onRerender();
  });

  const persistDraft = () => {
    const cfg = readFormConfig();
    saveMuseAutoReloginConfig(cfg);
    return cfg;
  };
  [
    "#muse-relogin-enabled",
    "#muse-relogin-api-url",
    "#muse-relogin-api-email",
    "#muse-relogin-api-pass",
    "#muse-relogin-api-token",
    "#muse-relogin-ssh-host",
    "#muse-relogin-otp-timeout",
    "#muse-relogin-cooldown",
    "#muse-relogin-totp-secrets",
  ].forEach((sel) => {
    const el = document.querySelector(sel);
    if (!el) return;
    el.addEventListener("input", () => {
      persistDraft();
    });
    el.addEventListener("change", () => {
      const cfg = persistDraft();
      void syncMuseAutoReloginConfigToBackend(cfg);
    });
  });

  document.querySelector("#muse-relogin-test-btn")?.addEventListener("click", async () => {
    if (mailTestBusy) return;
    const cfg = persistDraft();
    await syncMuseAutoReloginConfigToBackend(cfg);
    mailTestBusy = true;
    mailTestFeedback = "正在测试邮局 API / 2FA 连通性...";
    onRerender();
    try {
      const res = await invoke<MuseMailTestResult>("test_muse_mail_connection", { config: cfg });
      mailTestFeedback = `${res.ok ? "✅" : "❌"} ${res.message}（${res.elapsedMs}ms）`;
      onNotice(mailTestFeedback);
    } catch (err) {
      mailTestFeedback = `❌ 测试失败：${String(err)}`;
      onNotice(mailTestFeedback);
    } finally {
      mailTestBusy = false;
      onRerender();
    }
  });

  document.querySelector("#muse-relogin-batch-btn")?.addEventListener("click", async () => {
    if (batchReloginBusy) return;
    const cfg = persistDraft();
    await syncMuseAutoReloginConfigToBackend(cfg);
    batchReloginBusy = true;
    onRerender();
    try {
      const queued = await invoke<number>("relogin_all_expired_muse_accounts");
      await refreshMuseAutoReloginStatus();
      ensureReloginStatusPolling(onRerender);
      onNotice(
        queued > 0
          ? `已将 ${queued} 个已失效 Muse 账号加入自动重登队列（最大并发 2，后台排队执行）`
          : "当前没有需要重登的已失效 Muse 账号（需已绑定邮箱）"
      );
    } catch (err) {
      onNotice(`批量重登启动失败：${String(err)}`);
    } finally {
      batchReloginBusy = false;
      onRerender();
    }
  });

  document.querySelector("#muse-relogin-refresh-btn")?.addEventListener("click", async () => {
    persistDraft();
    await refreshMuseAutoReloginStatus();
    ensureReloginStatusPolling(onRerender);
    onRerender();
  });
  ensureReloginStatusPolling(onRerender);
}
