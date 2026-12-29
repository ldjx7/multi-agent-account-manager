import { invoke } from "@tauri-apps/api/core";

export interface RelayAccountOption {
  uuid: string;
  alias: string;
  providerId: string;
  authenticated: boolean;
}

export interface RelayParticipant {
  accountUuid: string;
  alias: string;
  providerId: string;
  role: string;
  systemHint: string;
}

export interface RelayTurnRecord {
  round: number;
  step: number;
  accountUuid: string;
  alias: string;
  role: string;
  promptSent: string;
  reply: string;
  mediaPaths: string[];
  status: string;
  error: string | null;
  elapsedMs: number;
  finishedAtSecs: number;
}

export interface RelayRunStatus {
  runId: string;
  topic: string;
  maxRounds: number;
  currentRound: number;
  currentStep: number;
  running: boolean;
  stopRequested: boolean;
  participants: RelayParticipant[];
  turns: RelayTurnRecord[];
  finalReply: string | null;
  error: string | null;
  startedAtSecs: number;
  finishedAtSecs: number | null;
}

interface DraftRow {
  accountUuid: string;
  role: string;
  systemHint: string;
}

let draftTopic = "";
let draftRounds = 2;
let draftRows: DraftRow[] = [
  { accountUuid: "", role: "策划", systemHint: "提出完整可执行的初始方案" },
  { accountUuid: "", role: "审核优化", systemHint: "找出漏洞、补充细节并给出改进版" },
];
let activeRun: RelayRunStatus | null = null;
let relayBusy = false;
let relayPollTimer: number | null = null;
let relayListSynced = false;

function stopPoll(): void {
  if (relayPollTimer !== null) {
    window.clearInterval(relayPollTimer);
    relayPollTimer = null;
  }
}

export function ensureMuseRelayPolling(isVisible: boolean, onRerender: () => void): void {
  if (!isVisible) {
    relayListSynced = false;
    stopPoll();
    return;
  }
  if (!activeRun && !relayListSynced) {
    relayListSynced = true;
    void invoke<RelayRunStatus[]>("list_muse_relays")
      .then((runs) => {
        if (!Array.isArray(runs) || runs.length === 0) return;
        const latest = runs.find((r) => r.running) ?? runs[0];
        if (latest) {
          activeRun = latest;
          if (latest.running) {
            ensureMuseRelayPolling(true, onRerender);
          }
          onRerender();
        }
      })
      .catch(() => {});
  }
  if (!activeRun?.running) {
    stopPoll();
    return;
  }
  if (relayPollTimer !== null) return;
  relayPollTimer = window.setInterval(async () => {
    if (!activeRun?.running) {
      stopPoll();
      return;
    }
    try {
      activeRun = await invoke<RelayRunStatus>("get_muse_relay_status", {
        runId: activeRun.runId,
      });
      if (!activeRun.running) {
        stopPoll();
      }
      onRerender();
    } catch {
      stopPoll();
    }
  }, 1500);
}

export function renderMuseRelaySection(
  accounts: RelayAccountOption[],
  escapeHtml: (s: string) => string
): string {
  const museAccounts = accounts.filter((a) => a.providerId === "muse" && a.authenticated);
  const pool = museAccounts.length >= 2 ? museAccounts : accounts.filter((a) => a.authenticated);

  // Auto-fill empty draft slots with distinct accounts when available
  const used = new Set(draftRows.map((r) => r.accountUuid).filter(Boolean));
  for (const row of draftRows) {
    if (!row.accountUuid) {
      const cand = pool.find((a) => !used.has(a.uuid)) ?? pool[0];
      if (cand) {
        row.accountUuid = cand.uuid;
        used.add(cand.uuid);
      }
    }
  }

  const rowsHtml = draftRows
    .map((row, idx) => {
      const opts = pool
        .map((a) => {
          const sel = a.uuid === row.accountUuid ? "selected" : "";
          return `<option value="${escapeHtml(a.uuid)}" ${sel}>${escapeHtml(a.alias)} (${escapeHtml(a.providerId)})</option>`;
        })
        .join("");
      return `
        <div class="muse-relay-row">
          <select class="modal-input muse-relay-acc" data-relay-acc="${idx}">
            ${opts || `<option value="">暂无已登录账号</option>`}
          </select>
          <input class="modal-input muse-relay-role" data-relay-role="${idx}" type="text" value="${escapeHtml(row.role)}" placeholder="角色（如：策划/审核/总结）" />
          <input class="modal-input muse-relay-hint" data-relay-hint="${idx}" type="text" value="${escapeHtml(row.systemHint)}" placeholder="角色提示（可选）" />
          ${
            draftRows.length > 2
              ? `<button class="mini-btn" data-relay-del="${idx}" type="button">删</button>`
              : ""
          }
        </div>
      `;
    })
    .join("");

  const turnsHtml = activeRun
    ? `
      <div class="muse-relay-turns-wrap">
        <div class="muse-relay-turns-head">
          <span class="modal-hint muse-no-margin">
            ${
              activeRun.running
                ? `接力进行中：第 ${activeRun.currentRound}/${activeRun.maxRounds} 轮 · 第 ${activeRun.currentStep}/${activeRun.participants.length} 棒`
                : activeRun.error
                  ? `接力异常结束：${escapeHtml(activeRun.error)}`
                  : `接力已完成（共 ${activeRun.turns.length} 棒发言）`
            }
          </span>
          <span class="modal-hint muse-no-margin">ID: ${escapeHtml(activeRun.runId)}</span>
        </div>
        <div class="muse-relay-turns-list">
          ${activeRun.turns
            .map((t) => {
              const sec = (t.elapsedMs / 1000).toFixed(1);
              return `
                <div class="muse-relay-turn-card">
                  <div class="muse-relay-turn-meta">
                    <strong>第 ${t.round} 轮 · ${escapeHtml(t.alias)}（${escapeHtml(t.role)}）</strong>
                    <span>${escapeHtml(t.status)} · ${sec}s${t.mediaPaths.length > 0 ? ` · ${t.mediaPaths.length} 附件` : ""}</span>
                  </div>
                  <div class="muse-relay-turn-body">${escapeHtml(
                    t.reply || t.error || "(无内容)"
                  )}</div>
                </div>
              `;
            })
            .join("")}
        </div>
      </div>
    `
    : "";

  return `
    <div class="muse-relogin-card muse-relay-card">
      <div class="muse-relogin-card-head">
        <strong>多 Muse 接力协作对话（A → B → C 纯协议多轮互聊）</strong>
        <span class="field-hint">无需切号，多个 Muse 按顺序自动传递上一棒回复与生成的媒体文件附件，适合方案评审、多视角辩论与接力创作。</span>
      </div>
      <div class="muse-relay-rows">
        ${rowsHtml}
        <div class="muse-relay-controls">
          ${
            draftRows.length < 6
              ? `<button id="muse-relay-add-row-btn" class="mini-btn" type="button">+ 添加参与账号</button>`
              : ""
          }
          <label class="modal-hint muse-relay-rounds-label">
            接力轮次：
            <input id="muse-relay-rounds-input" class="modal-input muse-relay-rounds-input" type="number" min="1" max="5" value="${draftRounds}" />
          </label>
        </div>
      </div>
      <div class="field">
        <label for="muse-relay-topic-input">协作主题 / 初始任务</label>
        <textarea id="muse-relay-topic-input" rows="2" placeholder="例如：请围绕「自动化批量运营工作流」给出方案，第二位负责挑刺和风控评审">${escapeHtml(draftTopic)}</textarea>
      </div>
      <div class="muse-relogin-actions">
        <button id="muse-relay-start-btn" class="wx-pill-btn primary" type="button" ${relayBusy || activeRun?.running || pool.length < 2 ? "disabled" : ""}>
          ${activeRun?.running ? "接力运行中..." : "启动多 Muse 接力对话"}
        </button>
        ${
          activeRun?.running
            ? `<button id="muse-relay-stop-btn" class="wx-pill-btn" type="button">停止接力</button>`
            : ""
        }
      </div>
      ${turnsHtml}
    </div>
  `;
}

export function bindMuseRelayEvents(
  onNotice: (msg: string) => void,
  onRerender: () => void
): void {
  document.querySelectorAll<HTMLSelectElement>("[data-relay-acc]").forEach((el) => {
    el.addEventListener("change", () => {
      const idx = Number(el.dataset.relayAcc);
      if (draftRows[idx]) draftRows[idx].accountUuid = el.value;
    });
  });
  document.querySelectorAll<HTMLInputElement>("[data-relay-role]").forEach((el) => {
    el.addEventListener("input", () => {
      const idx = Number(el.dataset.relayRole);
      if (draftRows[idx]) draftRows[idx].role = el.value;
    });
  });
  document.querySelectorAll<HTMLInputElement>("[data-relay-hint]").forEach((el) => {
    el.addEventListener("input", () => {
      const idx = Number(el.dataset.relayHint);
      if (draftRows[idx]) draftRows[idx].systemHint = el.value;
    });
  });
  document.querySelectorAll<HTMLButtonElement>("[data-relay-del]").forEach((el) => {
    el.addEventListener("click", () => {
      const idx = Number(el.dataset.relayDel);
      if (draftRows.length > 2 && draftRows[idx]) {
        draftRows.splice(idx, 1);
        onRerender();
      }
    });
  });
  document.querySelector("#muse-relay-add-row-btn")?.addEventListener("click", () => {
    if (draftRows.length < 6) {
      draftRows.push({ accountUuid: "", role: `成员${draftRows.length + 1}`, systemHint: "" });
      onRerender();
    }
  });
  document.querySelector<HTMLInputElement>("#muse-relay-rounds-input")?.addEventListener("change", (ev) => {
    draftRounds = Math.max(1, Math.min(5, Number((ev.currentTarget as HTMLInputElement).value) || 2));
  });
  document.querySelector<HTMLTextAreaElement>("#muse-relay-topic-input")?.addEventListener("input", (ev) => {
    draftTopic = (ev.currentTarget as HTMLTextAreaElement).value;
  });

  document.querySelector("#muse-relay-start-btn")?.addEventListener("click", async () => {
    if (relayBusy) return;
    const topic = draftTopic.trim();
    if (!topic) {
      onNotice("请先输入多 Muse 协作主题");
      return;
    }
    const participants = draftRows
      .filter((r) => r.accountUuid.trim())
      .map((r) => ({
        accountUuid: r.accountUuid.trim(),
        role: r.role.trim() || undefined,
        systemHint: r.systemHint.trim() || undefined,
      }));
    if (participants.length < 2) {
      onNotice("至少需要 2 个已登录账号参与接力对话");
      return;
    }
    relayBusy = true;
    onRerender();
    try {
      activeRun = await invoke<RelayRunStatus>("start_muse_relay", {
        topic,
        participants,
        maxRounds: draftRounds,
        perTurnTimeoutSecs: 120,
      });
      onNotice(`多 Muse 接力对话已启动（${participants.length} 个账号，共 ${draftRounds} 轮）`);
      ensureMuseRelayPolling(true, onRerender);
    } catch (err) {
      onNotice(`启动接力对话失败：${String(err)}`);
    } finally {
      relayBusy = false;
      onRerender();
    }
  });

  document.querySelector("#muse-relay-stop-btn")?.addEventListener("click", async () => {
    if (!activeRun) return;
    try {
      activeRun = await invoke<RelayRunStatus>("stop_muse_relay", { runId: activeRun.runId });
      onNotice("已请求停止多 Muse 接力对话（将在当前棒结束后停止）");
      onRerender();
    } catch (err) {
      onNotice(`停止失败：${String(err)}`);
    }
  });
}
