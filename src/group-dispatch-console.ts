import { invoke } from "@tauri-apps/api/core";
import { escapeHtml } from "./i18n";
import type { AccountKey, GroupChatRecord, GroupTaskCard, ManagerSnapshot } from "./types";

interface DispatchWorkerInfo {
  key: AccountKey;
  slot: string;
  alias: string;
  displayTag: string;
  role?: string | null;
  quotaRemainingPct?: number | null;
  quotaDepleted: boolean;
  busy: boolean;
  inCooldown: boolean;
  videoCooldown: boolean;
  completedCount?: number;
  activityState?: "working" | "thinking" | "idle" | string;
}

interface PreviewDispatchItem {
  id: string;
  targetMember: AccountKey;
  targetAlias: string;
  instruction: string;
  dependsOn: string[];
  collisionWarning?: string | null;
}

interface CommanderDispatchPreview {
  commanderKey?: AccountKey | null;
  commanderAlias: string;
  sourceMsgId?: string | null;
  sourceReplyPreview: string;
  workers: DispatchWorkerInfo[];
  parsedItems: PreviewDispatchItem[];
  activeLedger: GroupTaskCard[];
}

interface GroupPatrolReport {
  runningCount: number;
  waitingApprovalCount: number;
  doneCount: number;
  errorCount: number;
  activeCardCount: number;
  reconciledCount?: number;
  quotaWarnMembers: string[];
  summaryMsgId?: string | null;
  snapshot?: ManagerSnapshot | null;
}

interface LocalSkillEntry {
  name: string;
  description: string;
  path: string;
  content: string;
}

interface ProxyRegionSummary {
  region: string;
  count: number;
  timezone: string;
}

interface RegionAssignResult {
  assignedCount: number;
  skippedCount: number;
  timezoneAlignedCount: number;
  snapshot: ManagerSnapshot;
}

interface TimezoneAlignResult {
  alignedCount: number;
  snapshot: ManagerSnapshot;
}

interface DesktopAiTarget {
  id: string;
  name: string;
  windowTitle: string;
  running: boolean;
}

interface EditableDispatchRow {
  id: string;
  memberKeyStr: string;
  instruction: string;
  dependsOnStr: string;
  collisionWarning?: string | null;
}

export interface GroupDispatchConsoleOptions {
  group: GroupChatRecord;
  state?: ManagerSnapshot | null;
  detached?: boolean;
  onSnapshot?: (snap: ManagerSnapshot) => void;
  onNotice?: (msg: string, kind?: "info" | "error") => void;
}

function encodeKey(k: AccountKey): string {
  return `${k.providerId}::${k.uuid}`;
}

function decodeKey(s: string): AccountKey | null {
  const idx = s.indexOf("::");
  if (idx <= 0) return null;
  return { providerId: s.slice(0, idx), uuid: s.slice(idx + 2) };
}

function computeDagLayers(rows: EditableDispatchRow[]): EditableDispatchRow[][] {
  if (rows.length === 0) return [];
  const validIds = new Set(rows.map((r) => r.id.trim()).filter(Boolean));
  const done = new Set<string>();
  let remaining = [...rows];
  const layers: EditableDispatchRow[][] = [];
  while (remaining.length > 0) {
    const ready: EditableDispatchRow[] = [];
    const deferred: EditableDispatchRow[] = [];
    for (const r of remaining) {
      const deps = r.dependsOnStr
        .split(",")
        .map((s) => s.trim())
        .filter((d) => d && validIds.has(d) && d !== r.id.trim());
      if (deps.every((d) => done.has(d))) ready.push(r);
      else deferred.push(r);
    }
    if (ready.length === 0) {
      layers.push(deferred);
      break;
    }
    for (const r of ready) done.add(r.id.trim());
    layers.push(ready);
    remaining = deferred;
  }
  return layers;
}

function ensureConsoleStyles(): void {
  if (document.getElementById("gdc-console-styles")) return;
  const style = document.createElement("style");
  style.id = "gdc-console-styles";
  style.textContent = `
    .gdc-backdrop {
      position: fixed; inset: 0; z-index: 9800;
      background: rgba(10, 14, 24, 0.62); backdrop-filter: blur(4px);
      display: flex; align-items: center; justify-content: center; padding: 20px;
    }
    .gdc-backdrop.detached {
      padding: 0; background: var(--bg-panel, #161b26); backdrop-filter: none;
    }
    .gdc-modal {
      width: min(1040px, 95vw); max-height: 90vh; display: flex; flex-direction: column;
      background: var(--bg-panel, #161b26); color: var(--text-primary, #e6edf3);
      border: 1px solid var(--border-color, rgba(255,255,255,0.12));
      border-radius: 14px; box-shadow: 0 24px 64px rgba(0,0,0,0.45); overflow: hidden;
      font-size: 13px;
    }
    .gdc-backdrop.detached .gdc-modal {
      width: 100vw; height: 100vh; max-height: 100vh; border-radius: 0; border: none; box-shadow: none;
    }
    .gdc-header {
      display: flex; align-items: center; justify-content: space-between;
      padding: 12px 16px; border-bottom: 1px solid var(--border-color, rgba(255,255,255,0.1));
    }
    .gdc-title { font-weight: 600; font-size: 15px; display: flex; align-items: center; gap: 10px; }
    .gdc-tabs { display: flex; gap: 6px; padding: 8px 16px 0; border-bottom: 1px solid var(--border-color, rgba(255,255,255,0.08)); flex-wrap: wrap; }
    .gdc-tab {
      padding: 7px 13px; border: none; background: transparent; color: var(--text-secondary, #9aa4b2);
      cursor: pointer; border-bottom: 2px solid transparent; font-size: 13px; font-weight: 500;
    }
    .gdc-tab.active { color: var(--accent, #4f8cff); border-bottom-color: var(--accent, #4f8cff); }
    .gdc-body { padding: 14px 16px; overflow-y: auto; flex: 1; display: flex; flex-direction: column; gap: 12px; }
    .gdc-card {
      background: var(--bg-card, rgba(255,255,255,0.03));
      border: 1px solid var(--border-color, rgba(255,255,255,0.09));
      border-radius: 10px; padding: 12px;
    }
    .gdc-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .gdc-workers { display: flex; flex-wrap: wrap; gap: 6px; }
    .gdc-chip {
      padding: 4px 9px; border-radius: 999px; font-size: 12px;
      background: rgba(79,140,255,0.12); border: 1px solid rgba(79,140,255,0.28);
      display: inline-flex; align-items: center; gap: 5px; cursor: pointer;
    }
    .gdc-chip.warn { background: rgba(245,158,11,0.14); border-color: rgba(245,158,11,0.35); color: #f59e0b; }
    .gdc-chip.danger { background: rgba(239,68,68,0.14); border-color: rgba(239,68,68,0.35); color: #ef4444; }
    .gdc-chip.active { background: rgba(79,140,255,0.32); border-color: #4f8cff; font-weight: 600; }
    .gdc-btn {
      padding: 6px 12px; border-radius: 7px; border: 1px solid var(--border-color, rgba(255,255,255,0.15));
      background: var(--bg-elevated, rgba(255,255,255,0.06)); color: inherit; cursor: pointer; font-size: 12px;
    }
    .gdc-btn:hover { filter: brightness(1.12); }
    .gdc-btn.primary { background: var(--accent, #4f8cff); border-color: transparent; color: #fff; font-weight: 600; }
    .gdc-input, .gdc-textarea, .gdc-select {
      background: var(--bg-input, rgba(0,0,0,0.22)); color: inherit;
      border: 1px solid var(--border-color, rgba(255,255,255,0.14)); border-radius: 7px; padding: 6px 9px; font-size: 12px;
    }
    .gdc-textarea { width: 100%; min-height: 76px; resize: vertical; font-family: inherit; }
    .gdc-task-item {
      display: grid; grid-template-columns: 56px 170px 1fr 90px 32px; gap: 8px; align-items: start;
      padding: 8px; border-radius: 8px; background: rgba(255,255,255,0.025);
      border: 1px solid var(--border-color, rgba(255,255,255,0.08));
    }
    .gdc-warn-line { grid-column: 1 / -1; color: #f59e0b; font-size: 11px; }
    .gdc-kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; }
    .gdc-kpi {
      padding: 10px 12px; border-radius: 9px; background: rgba(255,255,255,0.03);
      border: 1px solid var(--border-color, rgba(255,255,255,0.09));
    }
    .gdc-kpi-num { font-size: 20px; font-weight: 700; margin-top: 2px; }
    .gdc-skill-list { max-height: 220px; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; }
    .gdc-skill-item {
      padding: 8px 10px; border-radius: 8px; cursor: pointer;
      border: 1px solid var(--border-color, rgba(255,255,255,0.08));
    }
    .gdc-skill-item.selected { border-color: var(--accent, #4f8cff); background: rgba(79,140,255,0.12); }
    .gdc-dag-wrap {
      position: relative; overflow: auto; min-height: 280px; padding: 16px;
      border-radius: 10px; border: 1px solid var(--border-color, rgba(255,255,255,0.1));
      background-image: radial-gradient(rgba(255,255,255,0.08) 1px, transparent 1px);
      background-size: 18px 18px;
    }
    .gdc-dag-svg { position: absolute; inset: 0; pointer-events: none; }
    .gdc-dag-node {
      position: absolute; width: 210px; padding: 9px; border-radius: 10px;
      background: var(--bg-panel, #1b2230); border: 1px solid rgba(79,140,255,0.42);
      box-shadow: 0 6px 18px rgba(0,0,0,0.28); display: flex; flex-direction: column; gap: 6px;
    }
  `;
  document.head.appendChild(style);
}

let activePatrolTimer: number | null = null;

export async function openGroupDispatchConsoleModal(opts: GroupDispatchConsoleOptions): Promise<void> {
  ensureConsoleStyles();
  const existing = document.getElementById("gdc-console-backdrop");
  if (existing) existing.remove();
  if (activePatrolTimer !== null) {
    window.clearInterval(activePatrolTimer);
    activePatrolTimer = null;
  }

  let currentState: ManagerSnapshot | null = opts.state ?? null;
  let activeTab: "dispatch" | "dag" | "patrol" | "skills" | "tools" = "dispatch";
  let preview: CommanderDispatchPreview | null = null;
  let patrol: GroupPatrolReport | null = null;
  let localSkills: LocalSkillEntry[] = [];
  let selectedSkillPath = "";
  let skillSearch = "";
  let selectedSkillMembers = new Set<string>();
  let rows: EditableDispatchRow[] = [];
  let attachAntiCollision = true;
  let registerTaskCards = true;
  let autoPatrolEnabled = false;
  let splitLinesText = "";
  let splitTemplateText = "{{item}}";
  let statusBanner = "";

  // Toolbox state (Batch 1 & Batch 3)
  let selectedPoolId = currentState?.proxyPools?.[0]?.id ?? "";
  let selectedProviderId = "muse";
  let poolRegions: ProxyRegionSummary[] = [];
  let selectedRegions = new Set<string>();
  let onlyUnassignedProxy = true;
  let alignTimezoneOnAssign = true;
  let desktopAiTargets: DesktopAiTarget[] = [];
  let desktopAiText = "";
  let sharedIpEnabled = Boolean(currentState?.settings?.sharedIpWarningEnabled);
  let sharedIpThreshold = currentState?.settings?.sharedIpWarningThreshold ?? 3;
  let fpGuardEnabled = currentState?.settings?.fingerprintGuardEnabled !== false;
  let webrtcGuardEnabled = currentState?.settings?.webrtcLeakGuardEnabled !== false;

  const backdrop = document.createElement("div");
  backdrop.id = "gdc-console-backdrop";
  backdrop.className = opts.detached ? "gdc-backdrop detached" : "gdc-backdrop";
  document.body.appendChild(backdrop);

  const closeModal = (): void => {
    if (activePatrolTimer !== null) {
      window.clearInterval(activePatrolTimer);
      activePatrolTimer = null;
    }
    if (!opts.detached) {
      backdrop.remove();
    }
  };

  const applySnapshot = (snap: ManagerSnapshot): void => {
    currentState = snap;
    sharedIpEnabled = Boolean(snap.settings?.sharedIpWarningEnabled);
    sharedIpThreshold = snap.settings?.sharedIpWarningThreshold ?? 3;
    fpGuardEnabled = snap.settings?.fingerprintGuardEnabled !== false;
    webrtcGuardEnabled = snap.settings?.webrtcLeakGuardEnabled !== false;
    if (!selectedPoolId && snap.proxyPools?.length) {
      selectedPoolId = snap.proxyPools[0].id;
    }
    opts.onSnapshot?.(snap);
  };

  const notify = (msg: string, kind: "info" | "error" = "info"): void => {
    statusBanner = msg;
    opts.onNotice?.(msg, kind);
    render();
  };

  const loadPreview = async (): Promise<void> => {
    try {
      preview = await invoke<CommanderDispatchPreview>("preview_commander_dispatch_from_last_reply", {
        groupId: opts.group.id,
      });
      if (!desktopAiText && preview.sourceReplyPreview) {
        desktopAiText = preview.sourceReplyPreview;
      }
      if (selectedSkillMembers.size === 0 && preview.workers.length > 0) {
        for (const w of preview.workers) selectedSkillMembers.add(encodeKey(w.key));
      }
      if (rows.length === 0 && preview.parsedItems.length > 0) {
        rows = preview.parsedItems.map((it) => ({
          id: it.id,
          memberKeyStr: encodeKey(it.targetMember),
          instruction: it.instruction,
          dependsOnStr: it.dependsOn.join(","),
          collisionWarning: it.collisionWarning,
        }));
      }
    } catch (err) {
      notify(`加载派单预览失败: ${String(err)}`, "error");
    }
  };

  const loadPatrol = async (summarize = false): Promise<void> => {
    try {
      patrol = await invoke<GroupPatrolReport>("patrol_and_nudge_group_tasks", {
        groupId: opts.group.id,
        summarizeToCommander: summarize,
      });
      if (patrol.snapshot) applySnapshot(patrol.snapshot);
      if (summarize) notify("已触发总管巡检汇总，请查看群聊消息");
    } catch (err) {
      notify(`巡检失败: ${String(err)}`, "error");
    }
  };

  const loadSkills = async (): Promise<void> => {
    try {
      localSkills = await invoke<LocalSkillEntry[]>("scan_local_skills");
      if (!selectedSkillPath && localSkills.length > 0) selectedSkillPath = localSkills[0].path;
    } catch (err) {
      notify(`扫描本地技能失败: ${String(err)}`, "error");
    }
  };

  const loadToolsData = async (): Promise<void> => {
    try {
      if (!currentState) {
        const fresh = await invoke<ManagerSnapshot>("get_manager_state");
        applySnapshot(fresh);
      }
      desktopAiTargets = await invoke<DesktopAiTarget[]>("list_desktop_ai_targets");
      if (selectedPoolId) {
        poolRegions = await invoke<ProxyRegionSummary[]>("list_proxy_pool_regions", {
          poolId: selectedPoolId,
        });
      }
    } catch (err) {
      notify(`加载工具箱数据失败: ${String(err)}`, "error");
    }
  };

  const buildWorkerOptionsHtml = (selectedKeyStr: string): string => {
    const workers = preview?.workers ?? [];
    return workers
      .map((w) => {
        const k = encodeKey(w.key);
        const flags = [
          w.quotaDepleted ? "耗尽" : w.quotaRemainingPct != null ? `${w.quotaRemainingPct}%` : "",
          w.videoCooldown ? "视频冷却" : "",
          w.busy ? "忙" : "",
        ]
          .filter(Boolean)
          .join("/");
        const label = flags ? `${w.alias} (${flags})` : w.alias;
        return `<option value="${escapeHtml(k)}" ${k === selectedKeyStr ? "selected" : ""}>${escapeHtml(label)}</option>`;
      })
      .join("");
  };

  const renderDispatchTab = (): string => {
    const workers = preview?.workers ?? [];
    const workerChips = workers
      .map((w) => {
        const cls = w.quotaDepleted
          ? "gdc-chip danger"
          : w.videoCooldown || w.inCooldown || w.busy
            ? "gdc-chip warn"
            : "gdc-chip";
        const stateTag =
          w.activityState === "working"
            ? "执行中"
            : w.activityState === "thinking"
              ? "排队中"
              : w.busy
                ? "忙碌"
                : "空闲";
        const tags = [
          w.role ? w.role : "",
          stateTag,
          w.completedCount && w.completedCount > 0 ? `已办 ${w.completedCount}` : "",
          w.quotaDepleted
            ? "额度耗尽"
            : w.quotaRemainingPct != null
              ? `余 ${w.quotaRemainingPct}%`
              : "",
          w.videoCooldown ? "视频冷却" : "",
        ]
          .filter(Boolean)
          .join(" · ");
        return `<span class="${cls}"><b>${escapeHtml(w.alias)}</b>${tags ? ` <span>${escapeHtml(tags)}</span>` : ""}</span>`;
      })
      .join("");

    const taskRowsHtml =
      rows.length === 0
        ? `<div style="opacity:0.7;padding:8px 0;">暂无待派发任务。点击「抓总管末条拆单」、切到「DAG 节点画布」选模板，或在下方按行粘贴选题。</div>`
        : rows
            .map(
              (r, idx) => `
          <div class="gdc-task-item" data-row-idx="${idx}">
            <input class="gdc-input" data-field="id" value="${escapeHtml(r.id)}" title="任务 ID（用于 DAG 依赖）" />
            <select class="gdc-select" data-field="member">${buildWorkerOptionsHtml(r.memberKeyStr)}</select>
            <input class="gdc-input" data-field="instruction" value="${escapeHtml(r.instruction)}" placeholder="子任务指令" />
            <input class="gdc-input" data-field="deps" value="${escapeHtml(r.dependsOnStr)}" placeholder="依赖如 t1" title="前置任务 ID，逗号分隔" />
            <button class="gdc-btn" data-action="remove-row" data-idx="${idx}" title="删除">x</button>
            ${r.collisionWarning ? `<div class="gdc-warn-line">防撞车预警：${escapeHtml(r.collisionWarning)}</div>` : ""}
          </div>
        `,
            )
            .join("");

    const recentWorkerMsgs = opts.group.messages
      .filter((m) => m.role === "assistant" && m.sender && (m.status === "error" || m.status === "needs_auth" || m.status === "done"))
      .slice(-4)
      .reverse();

    const reassignHtml = recentWorkerMsgs
      .map(
        (m) => `
        <div class="gdc-row" style="justify-content:space-between;padding:5px 0;border-bottom:1px dashed rgba(255,255,255,0.08);">
          <span style="max-width:46%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
            [${escapeHtml(m.status)}] <b>${escapeHtml(m.senderName)}</b>: ${escapeHtml((m.error || m.content || "").slice(0, 60))}
          </span>
          <div class="gdc-row">
            <select class="gdc-select" data-reassign-select="${escapeHtml(m.id)}">${buildWorkerOptionsHtml(m.sender ? encodeKey(m.sender) : "")}</select>
            <button class="gdc-btn" data-action="reassign-msg" data-msg-id="${escapeHtml(m.id)}">换号重派</button>
          </div>
        </div>
      `,
      )
      .join("");

    return `
      <div class="gdc-card">
        <div class="gdc-row" style="justify-content:space-between;margin-bottom:8px;">
          <b>协作者实时状态画像（总管：${escapeHtml(preview?.commanderAlias || "未指定")}）</b>
          <div class="gdc-row">
            <button class="gdc-btn" data-action="grab-last">抓总管末条拆单</button>
            <button class="gdc-btn" data-action="add-row">+ 手动加一行</button>
          </div>
        </div>
        <div class="gdc-workers">${workerChips || "<span>当前群聊暂无可用副号</span>"}</div>
      </div>

      <div class="gdc-card">
        <div style="font-weight:600;margin-bottom:6px;">按行一对一拆单 / {{item}} 模板分片</div>
        <div class="gdc-row" style="margin-bottom:6px;">
          <input class="gdc-input" style="flex:1;" data-bind="split-template" value="${escapeHtml(splitTemplateText)}" placeholder="模板（含 {{item}}，例如：请针对「{{item}}」完成调研）" />
          <button class="gdc-btn" data-action="apply-split">按行分配给空闲副号</button>
        </div>
        <textarea class="gdc-textarea" data-bind="split-lines" placeholder="每行粘贴 1 个选题或子任务，系统自动轮询分配给额度充足且空闲的副号...">${escapeHtml(splitLinesText)}</textarea>
      </div>

      <div class="gdc-card">
        <div class="gdc-row" style="justify-content:space-between;margin-bottom:8px;">
          <b>待派发任务清单（支持 depends_on 拓扑分层 DAG）</b>
          <div class="gdc-row">
            <label><input type="checkbox" data-bind="anti-collision" ${attachAntiCollision ? "checked" : ""} /> 附带防撞车台账</label>
            <label><input type="checkbox" data-bind="register-cards" ${registerTaskCards ? "checked" : ""} /> 同步 3D 任务板</label>
            <button class="gdc-btn primary" data-action="execute-batch">一键派发（${rows.length} 项）</button>
          </div>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px;">${taskRowsHtml}</div>
      </div>

      ${
        recentWorkerMsgs.length > 0
          ? `<div class="gdc-card"><div style="font-weight:600;margin-bottom:6px;">近期成员任务快速换号重派</div>${reassignHtml}</div>`
          : ""
      }
    `;
  };

  const renderDagTab = (): string => {
    const layers = computeDagLayers(rows);
    const colW = 260;
    const rowH = 148;
    const nodePos = new Map<string, { x: number; y: number }>();
    let maxRows = 1;
    layers.forEach((layer, colIdx) => {
      if (layer.length > maxRows) maxRows = layer.length;
      layer.forEach((node, rowIdx) => {
        nodePos.set(node.id.trim(), { x: 18 + colIdx * colW, y: 18 + rowIdx * rowH });
      });
    });
    const canvasW = Math.max(760, layers.length * colW + 40);
    const canvasH = Math.max(280, maxRows * rowH + 40);

    const edgesSvg: string[] = [];
    for (const r of rows) {
      const dst = nodePos.get(r.id.trim());
      if (!dst) continue;
      const deps = r.dependsOnStr
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      for (const dep of deps) {
        const src = nodePos.get(dep);
        if (!src) continue;
        const x1 = src.x + 210;
        const y1 = src.y + 52;
        const x2 = dst.x;
        const y2 = dst.y + 52;
        const cx = (x1 + x2) / 2;
        edgesSvg.push(
          `<path d="M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}" fill="none" stroke="#4f8cff" stroke-width="2" stroke-opacity="0.75" />`,
        );
      }
    }

    const nodesHtml = rows
      .map((r, idx) => {
        const pos = nodePos.get(r.id.trim()) ?? { x: 18, y: 18 };
        return `
          <div class="gdc-dag-node" style="left:${pos.x}px;top:${pos.y}px;" data-dag-idx="${idx}">
            <div class="gdc-row" style="justify-content:space-between;">
              <b>节点 ${escapeHtml(r.id)}</b>
              <span style="font-size:11px;opacity:0.75;">${r.dependsOnStr ? `依赖: ${escapeHtml(r.dependsOnStr)}` : "起始层"}</span>
            </div>
            <select class="gdc-select" data-dag-member="${idx}">${buildWorkerOptionsHtml(r.memberKeyStr)}</select>
            <input class="gdc-input" data-dag-inst="${idx}" value="${escapeHtml(r.instruction)}" placeholder="节点执行提示词" />
          </div>
        `;
      })
      .join("");

    return `
      <div class="gdc-card">
        <div class="gdc-row" style="justify-content:space-between;">
          <div class="gdc-row">
            <b>内置多 Muse DAG 模板：</b>
            <button class="gdc-btn" data-dag-tpl="story">短片故事 4 节点</button>
            <button class="gdc-btn" data-dag-tpl="research">并行调研 + 汇总</button>
            <button class="gdc-btn" data-dag-tpl="vertical30s">30s 竖屏多镜头</button>
          </div>
          <button class="gdc-btn primary" data-action="execute-batch">执行整条 DAG 流水线（${rows.length} 节点）</button>
        </div>
      </div>

      <div class="gdc-dag-wrap" style="min-height:${canvasH}px;">
        <div style="position:relative;width:${canvasW}px;height:${canvasH}px;">
          <svg class="gdc-dag-svg" width="${canvasW}" height="${canvasH}">${edgesSvg.join("")}</svg>
          ${
            rows.length === 0
              ? `<div style="padding:40px;opacity:0.7;">点击上方模板一键生成多 Muse 拓扑连线画布，或在「拆单派发」添加节点。</div>`
              : nodesHtml
          }
        </div>
      </div>
    `;
  };

  const renderPatrolTab = (): string => {
    const p = patrol;
    const ledger = preview?.activeLedger ?? [];
    const ledgerHtml =
      ledger.length === 0
        ? `<div style="opacity:0.7;">当前无进行中台账任务。</div>`
        : ledger
            .map(
              (c) => `
          <div class="gdc-row" style="justify-content:space-between;padding:6px 0;border-bottom:1px dashed rgba(255,255,255,0.08);">
            <span>[${escapeHtml(c.status)}] <b>${escapeHtml(c.title)}</b></span>
            <span style="opacity:0.8;">负责：${escapeHtml(c.currentOwnerName || "未指派")} · ${escapeHtml(c.stepLabel || "")}</span>
          </div>
        `,
            )
            .join("");

    return `
      <div class="gdc-kpi-grid">
        <div class="gdc-kpi"><div>进行中</div><div class="gdc-kpi-num">${p?.runningCount ?? 0}</div></div>
        <div class="gdc-kpi"><div>待审批</div><div class="gdc-kpi-num">${p?.waitingApprovalCount ?? 0}</div></div>
        <div class="gdc-kpi"><div>已完成</div><div class="gdc-kpi-num">${p?.doneCount ?? 0}</div></div>
        <div class="gdc-kpi"><div>失败 / 需登录</div><div class="gdc-kpi-num">${p?.errorCount ?? 0}</div></div>
      </div>

      <div class="gdc-card">
        <div class="gdc-row" style="justify-content:space-between;">
          <div class="gdc-row">
            <label><input type="checkbox" data-bind="auto-patrol" ${autoPatrolEnabled ? "checked" : ""} /> 开启 60 秒自动巡检</label>
            <button class="gdc-btn" data-action="patrol-now">立即巡检</button>
          </div>
          <button class="gdc-btn primary" data-action="patrol-summarize">一键催报 -> 汇总回总管</button>
        </div>
        ${
          p && p.reconciledCount && p.reconciledCount > 0
            ? `<div style="margin-top:8px;color:#38bdf8;">巡检自动对账：已纠偏 ${p.reconciledCount} 张卡死/僵尸任务卡</div>`
            : ""
        }
        ${
          p && p.quotaWarnMembers.length > 0
            ? `<div style="margin-top:8px;color:#f59e0b;">额度 / 冷却告警：${escapeHtml(p.quotaWarnMembers.join("、"))}</div>`
            : `<div style="margin-top:8px;opacity:0.75;">成员额度与冷却状态正常。</div>`
        }
      </div>

      <div class="gdc-card">
        <div style="font-weight:600;margin-bottom:6px;">跨成员共享防撞车台账（活跃 ${ledger.length} 条）</div>
        ${ledgerHtml}
      </div>
    `;
  };

  const renderSkillsTab = (): string => {
    const filtered = localSkills.filter(
      (s) =>
        !skillSearch.trim() ||
        s.name.toLowerCase().includes(skillSearch.toLowerCase()) ||
        s.description.toLowerCase().includes(skillSearch.toLowerCase()),
    );
    const workers = preview?.workers ?? [];
    const memberChecks = workers
      .map((w) => {
        const k = encodeKey(w.key);
        return `<label class="gdc-chip"><input type="checkbox" data-skill-member="${escapeHtml(k)}" ${selectedSkillMembers.has(k) ? "checked" : ""} /> ${escapeHtml(w.alias)}</label>`;
      })
      .join("");

    const skillListHtml =
      filtered.length === 0
        ? `<div style="opacity:0.7;">未扫描到本地 SKILL.md，请点击「扫描本地技能」。</div>`
        : filtered
            .map(
              (s) => `
          <div class="gdc-skill-item ${s.path === selectedSkillPath ? "selected" : ""}" data-select-skill="${escapeHtml(s.path)}">
            <div><b>${escapeHtml(s.name)}</b></div>
            <div style="opacity:0.75;font-size:12px;">${escapeHtml(s.description || s.path)}</div>
          </div>
        `,
            )
            .join("");

    return `
      <div class="gdc-card">
        <div class="gdc-row" style="justify-content:space-between;margin-bottom:8px;">
          <input class="gdc-input" style="flex:1;" data-bind="skill-search" value="${escapeHtml(skillSearch)}" placeholder="搜索本地 SKILL.md 技能..." />
          <button class="gdc-btn" data-action="scan-skills">扫描本地技能</button>
        </div>
        <div class="gdc-skill-list">${skillListHtml}</div>
      </div>

      <div class="gdc-card">
        <div style="font-weight:600;margin-bottom:8px;">选择目标成员并批量下发</div>
        <div class="gdc-workers" style="margin-bottom:10px;">${memberChecks || "<span>暂无可选成员</span>"}</div>
        <div class="gdc-row" style="justify-content:flex-end;">
          <button class="gdc-btn" data-action="deploy-skill-silent">仅写入群共享技能库</button>
          <button class="gdc-btn primary" data-action="deploy-skill-notify">写入并批量通知选中成员加载</button>
        </div>
      </div>
    `;
  };

  const renderToolsTab = (): string => {
    const pools = currentState?.proxyPools ?? [];
    const poolOpts = pools
      .map(
        (p) =>
          `<option value="${escapeHtml(p.id)}" ${p.id === selectedPoolId ? "selected" : ""}>${escapeHtml(p.name)} (${p.subscriptionNodes?.length ?? 0} 节点)</option>`,
      )
      .join("");
    const regionChips = poolRegions
      .map(
        (r) =>
          `<span class="gdc-chip ${selectedRegions.has(r.region) ? "active" : ""}" data-toggle-region="${escapeHtml(r.region)}">${escapeHtml(r.region)} (${r.count})</span>`,
      )
      .join("");

    const aiBtns = desktopAiTargets
      .map(
        (t) =>
          `<button class="gdc-btn ${t.running ? "primary" : ""}" data-send-desktop-ai="${escapeHtml(t.id)}" title="${escapeHtml(t.windowTitle || "未检测到窗口，仅复制剪贴板")}">${escapeHtml(t.name)}${t.running ? " (运行中)" : ""}</button>`,
      )
      .join("");

    return `
      <div class="gdc-card">
        <div class="gdc-row" style="justify-content:space-between;margin-bottom:8px;">
          <b>代理池多地区分配 & IP 自动对齐时区</b>
          <button class="gdc-btn" data-action="align-all-tz">一键全员按代理对齐时区</button>
        </div>
        <div class="gdc-row" style="margin-bottom:8px;">
          <select class="gdc-select" data-bind="tool-pool">${poolOpts || '<option value="">暂无代理池</option>'}</select>
          <select class="gdc-select" data-bind="tool-provider">
            <option value="muse" ${selectedProviderId === "muse" ? "selected" : ""}>Muse</option>
            <option value="hark" ${selectedProviderId === "hark" ? "selected" : ""}>Hark</option>
            <option value="cue" ${selectedProviderId === "cue" ? "selected" : ""}>Cue</option>
            <option value="gemini" ${selectedProviderId === "gemini" ? "selected" : ""}>Gemini</option>
          </select>
          <label><input type="checkbox" data-bind="only-unassigned" ${onlyUnassignedProxy ? "checked" : ""} /> 仅补全未分配</label>
          <label><input type="checkbox" data-bind="align-tz" ${alignTimezoneOnAssign ? "checked" : ""} /> 同步对齐时区</label>
          <button class="gdc-btn primary" data-action="assign-by-region">按所选地区分配</button>
        </div>
        <div class="gdc-workers">${regionChips || '<span style="opacity:0.7;">当前代理池无订阅节点地区标签</span>'}</div>
      </div>

      <div class="gdc-card">
        <div class="gdc-row" style="justify-content:space-between;margin-bottom:8px;">
          <b>防风控指纹隔离 & 同 IP 告警阈值</b>
          <button class="gdc-btn primary" data-action="save-guard-settings">保存防风控配置</button>
        </div>
        <div class="gdc-row">
          <label><input type="checkbox" data-bind="fp-guard" ${fpGuardEnabled ? "checked" : ""} /> 账号独立指纹扰动 (Canvas/WebGL/Audio)</label>
          <label><input type="checkbox" data-bind="webrtc-guard" ${webrtcGuardEnabled ? "checked" : ""} /> WebRTC 防真实 IP 泄漏</label>
          <label><input type="checkbox" data-bind="shared-ip-en" ${sharedIpEnabled ? "checked" : ""} /> 启用同 IP 告警</label>
          <label>同 IP 允许上限 <input class="gdc-input" type="number" min="2" max="50" style="width:60px;" data-bind="shared-ip-th" value="${sharedIpThreshold}" /></label>
        </div>
      </div>

      <div class="gdc-card">
        <div style="font-weight:600;margin-bottom:6px;">本地桌面 AI 一键唤起桥（写入剪贴板 + 置顶目标窗口，零 Shell 执行）</div>
        <textarea class="gdc-textarea" data-bind="desktop-ai-text" placeholder="粘贴或编辑要投递给 Antigravity / Cursor / Claude 桌面端的文本...">${escapeHtml(desktopAiText)}</textarea>
        <div class="gdc-row" style="margin-top:8px;">${aiBtns || "<span>点击刷新扫描本机桌面 AI 窗口</span>"}</div>
      </div>
    `;
  };

  const render = (): void => {
    backdrop.innerHTML = `
      <div class="gdc-modal" role="dialog" aria-label="总管派单台">
        <div class="gdc-header">
          <div class="gdc-title">总管派单台 · ${escapeHtml(opts.group.name)}</div>
          <div class="gdc-row">
            ${
              opts.detached
                ? ""
                : `<button class="gdc-btn" data-action="popout-window" title="弹出为独立系统窗口并拖到副屏">弹出副屏窗口</button>`
            }
            ${opts.detached ? "" : `<button class="gdc-btn" data-action="close">关闭</button>`}
          </div>
        </div>
        <div class="gdc-tabs">
          <button class="gdc-tab ${activeTab === "dispatch" ? "active" : ""}" data-tab="dispatch">拆单派发 & 防撞车</button>
          <button class="gdc-tab ${activeTab === "dag" ? "active" : ""}" data-tab="dag">DAG 节点画布</button>
          <button class="gdc-tab ${activeTab === "patrol" ? "active" : ""}" data-tab="patrol">60s 巡检 & 台账</button>
          <button class="gdc-tab ${activeTab === "skills" ? "active" : ""}" data-tab="skills">本地技能批量下发</button>
          <button class="gdc-tab ${activeTab === "tools" ? "active" : ""}" data-tab="tools">运营工具箱</button>
        </div>
        <div class="gdc-body">
          ${statusBanner ? `<div class="gdc-card" style="padding:8px 12px;border-color:rgba(79,140,255,0.4);">${escapeHtml(statusBanner)}</div>` : ""}
          ${
            activeTab === "dispatch"
              ? renderDispatchTab()
              : activeTab === "dag"
                ? renderDagTab()
                : activeTab === "patrol"
                  ? renderPatrolTab()
                  : activeTab === "skills"
                    ? renderSkillsTab()
                    : renderToolsTab()
          }
        </div>
      </div>
    `;

    backdrop.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((btn) => {
      btn.onclick = () => {
        activeTab = btn.dataset.tab as typeof activeTab;
        if (activeTab === "patrol" && !patrol) void loadPatrol(false).then(render);
        else if (activeTab === "skills" && localSkills.length === 0) void loadSkills().then(render);
        else if (activeTab === "tools") void loadToolsData().then(render);
        else render();
      };
    });

    backdrop.querySelector<HTMLButtonElement>('[data-action="close"]')?.addEventListener("click", closeModal);
    backdrop.querySelector<HTMLButtonElement>('[data-action="popout-window"]')?.addEventListener("click", async () => {
      try {
        await invoke<string>("open_detached_tool_window", {
          view: "dispatch-console",
          groupId: opts.group.id,
          title: `叠号 · 总管派单台 · ${opts.group.name}`,
        });
        notify("已弹出独立副屏窗口");
      } catch (err) {
        notify(`弹出独立窗口失败: ${String(err)}`, "error");
      }
    });
    if (!opts.detached) {
      backdrop.onclick = (e) => {
        if (e.target === backdrop) closeModal();
      };
    }

    backdrop.querySelector<HTMLInputElement>('[data-bind="split-template"]')?.addEventListener("input", (e) => {
      splitTemplateText = (e.target as HTMLInputElement).value;
    });
    backdrop.querySelector<HTMLTextAreaElement>('[data-bind="split-lines"]')?.addEventListener("input", (e) => {
      splitLinesText = (e.target as HTMLTextAreaElement).value;
    });
    backdrop.querySelector<HTMLInputElement>('[data-bind="anti-collision"]')?.addEventListener("change", (e) => {
      attachAntiCollision = (e.target as HTMLInputElement).checked;
    });
    backdrop.querySelector<HTMLInputElement>('[data-bind="register-cards"]')?.addEventListener("change", (e) => {
      registerTaskCards = (e.target as HTMLInputElement).checked;
    });
    backdrop.querySelector<HTMLInputElement>('[data-bind="skill-search"]')?.addEventListener("input", (e) => {
      skillSearch = (e.target as HTMLInputElement).value;
      render();
    });

    backdrop.querySelector<HTMLInputElement>('[data-bind="auto-patrol"]')?.addEventListener("change", (e) => {
      autoPatrolEnabled = (e.target as HTMLInputElement).checked;
      if (activePatrolTimer !== null) {
        window.clearInterval(activePatrolTimer);
        activePatrolTimer = null;
      }
      if (autoPatrolEnabled) {
        activePatrolTimer = window.setInterval(() => {
          void loadPatrol(false).then(render);
        }, 60_000);
        notify("已开启 60 秒自动巡检");
      } else {
        notify("已关闭自动巡检");
      }
    });

    backdrop.querySelectorAll<HTMLElement>(".gdc-task-item").forEach((el) => {
      const idx = Number(el.dataset.rowIdx);
      el.querySelector<HTMLInputElement>('[data-field="id"]')?.addEventListener("input", (e) => {
        rows[idx].id = (e.target as HTMLInputElement).value;
      });
      el.querySelector<HTMLSelectElement>('[data-field="member"]')?.addEventListener("change", (e) => {
        rows[idx].memberKeyStr = (e.target as HTMLSelectElement).value;
      });
      el.querySelector<HTMLInputElement>('[data-field="instruction"]')?.addEventListener("input", (e) => {
        rows[idx].instruction = (e.target as HTMLInputElement).value;
      });
      el.querySelector<HTMLInputElement>('[data-field="deps"]')?.addEventListener("input", (e) => {
        rows[idx].dependsOnStr = (e.target as HTMLInputElement).value;
      });
    });

    backdrop.querySelectorAll<HTMLSelectElement>("[data-dag-member]").forEach((sel) => {
      const idx = Number(sel.dataset.dagMember);
      sel.onchange = () => {
        rows[idx].memberKeyStr = sel.value;
      };
    });
    backdrop.querySelectorAll<HTMLInputElement>("[data-dag-inst]").forEach((inp) => {
      const idx = Number(inp.dataset.dagInst);
      inp.oninput = () => {
        rows[idx].instruction = inp.value;
      };
    });

    backdrop.querySelectorAll<HTMLButtonElement>("[data-dag-tpl]").forEach((btn) => {
      btn.onclick = () => {
        const workers = preview?.workers ?? [];
        const pick = (i: number) => (workers.length > 0 ? encodeKey(workers[i % workers.length].key) : "");
        const tpl = btn.dataset.dagTpl;
        if (tpl === "story") {
          rows = [
            { id: "t1", memberKeyStr: pick(0), instruction: "创作 30 秒爆款短片分镜脚本与对白", dependsOnStr: "" },
            { id: "t2", memberKeyStr: pick(1), instruction: "根据 {{t1}} 生成主角基准锚点图与首帧关键帧", dependsOnStr: "t1" },
            { id: "t3", memberKeyStr: pick(2), instruction: "基于 {{t2}} 生成 720p 动态分镜视频", dependsOnStr: "t2" },
            { id: "t4", memberKeyStr: pick(0), instruction: "综合 {{t1}} 与 {{t3}} 输出成片发布标题与质检报告", dependsOnStr: "t1,t3" },
          ];
        } else if (tpl === "research") {
          rows = [
            { id: "t1", memberKeyStr: pick(0), instruction: "调研竞品核心功能与定价策略", dependsOnStr: "" },
            { id: "t2", memberKeyStr: pick(1), instruction: "梳理用户差评痛点与差异化切入点", dependsOnStr: "" },
            { id: "t3", memberKeyStr: pick(2), instruction: "综合 {{t1}} 与 {{t2}} 输出完整决策简报", dependsOnStr: "t1,t2" },
          ];
        } else {
          rows = [
            { id: "t1", memberKeyStr: pick(0), instruction: "拆解 30s 竖屏三幕镜头表（开场钩子/中段反转/结尾金句）", dependsOnStr: "" },
            { id: "t2", memberKeyStr: pick(1), instruction: "基于 {{t1}} 生成前两幕画面提示词与首帧图", dependsOnStr: "t1" },
            { id: "t3", memberKeyStr: pick(2), instruction: "基于 {{t1}} 生成第三幕画面提示词与高潮镜头", dependsOnStr: "t1" },
            { id: "t4", memberKeyStr: pick(0), instruction: "整合 {{t2}} 与 {{t3}} 产出最终剪辑与字幕时间轴", dependsOnStr: "t2,t3" },
          ];
        }
        notify(`已载入 DAG 模板（${rows.length} 节点）`);
      };
    });

    backdrop.querySelectorAll<HTMLButtonElement>('[data-action="remove-row"]').forEach((btn) => {
      btn.onclick = () => {
        rows.splice(Number(btn.dataset.idx), 1);
        render();
      };
    });

    backdrop.querySelector<HTMLButtonElement>('[data-action="add-row"]')?.addEventListener("click", () => {
      const firstWorker = preview?.workers.find((w) => !w.quotaDepleted) ?? preview?.workers[0];
      rows.push({
        id: `t${rows.length + 1}`,
        memberKeyStr: firstWorker ? encodeKey(firstWorker.key) : "",
        instruction: "",
        dependsOnStr: "",
      });
      render();
    });

    backdrop.querySelector<HTMLButtonElement>('[data-action="grab-last"]')?.addEventListener("click", async () => {
      rows = [];
      await loadPreview();
      notify(rows.length === 0 ? "总管最近回复中未解析到拆单条目，可在下方按行粘贴拆单" : `已从总管末条回复解析 ${rows.length} 条任务`);
    });

    backdrop.querySelector<HTMLButtonElement>('[data-action="apply-split"]')?.addEventListener("click", () => {
      const lines = splitLinesText.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      const workers = preview?.workers ?? [];
      if (lines.length === 0 || workers.length === 0) {
        notify("请先粘贴至少一行选题，且确保群内有可用副号", "error");
        return;
      }
      const healthy = workers.filter((w) => !w.quotaDepleted && !w.inCooldown);
      const pool = healthy.length > 0 ? healthy : workers;
      const tpl = splitTemplateText.trim() || "{{item}}";
      const ledger = preview?.activeLedger ?? [];
      rows = lines.slice(0, 12).map((line, idx) => {
        const w = pool[idx % pool.length];
        const inst = tpl.includes("{{item}}") ? tpl.replace(/\{\{item\}\}/g, line) : `${tpl}\n${line}`;
        const hit = ledger.find((c) => c.title && line.toLowerCase().includes(c.title.toLowerCase().slice(0, 8)));
        return {
          id: `t${idx + 1}`,
          memberKeyStr: encodeKey(w.key),
          instruction: inst,
          dependsOnStr: "",
          collisionWarning: hit ? `疑似与台账「${hit.title}」撞车` : null,
        };
      });
      notify(`已按行分配 ${rows.length} 条任务给 ${Math.min(pool.length, rows.length)} 位空闲副号`);
    });

    backdrop.querySelector<HTMLButtonElement>('[data-action="execute-batch"]')?.addEventListener("click", async () => {
      const payload = rows
        .map((r) => {
          const key = decodeKey(r.memberKeyStr);
          if (!key || !r.instruction.trim()) return null;
          const deps = r.dependsOnStr.split(",").map((s) => s.trim()).filter(Boolean);
          return { id: r.id.trim() || undefined, targetMember: key, instruction: r.instruction.trim(), dependsOn: deps };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);
      if (payload.length === 0) {
        notify("请先准备至少一条有效任务", "error");
        return;
      }
      try {
        const snap = await invoke<ManagerSnapshot>("batch_dispatch_group_tasks", {
          groupId: opts.group.id,
          items: payload,
          attachAntiCollision,
          registerTaskCards,
        });
        applySnapshot(snap);
        notify(`已成功派发 ${payload.length} 条任务`);
        if (!opts.detached) closeModal();
      } catch (err) {
        notify(`派发失败: ${String(err)}`, "error");
      }
    });

    backdrop.querySelectorAll<HTMLButtonElement>('[data-action="reassign-msg"]').forEach((btn) => {
      btn.onclick = async () => {
        const msgId = btn.dataset.msgId || "";
        const sel = backdrop.querySelector<HTMLSelectElement>(`[data-reassign-select="${CSS.escape(msgId)}"]`);
        const newMember = sel ? decodeKey(sel.value) : null;
        if (!msgId || !newMember) return;
        try {
          const snap = await invoke<ManagerSnapshot>("reassign_group_task_message", {
            groupId: opts.group.id,
            msgId,
            newMember,
            newInstruction: null,
          });
          applySnapshot(snap);
          notify("已换号重派该任务");
        } catch (err) {
          notify(`换号重派失败: ${String(err)}`, "error");
        }
      };
    });

    backdrop.querySelector<HTMLButtonElement>('[data-action="patrol-now"]')?.addEventListener("click", () => {
      void loadPatrol(false).then(render);
    });
    backdrop.querySelector<HTMLButtonElement>('[data-action="patrol-summarize"]')?.addEventListener("click", () => {
      void loadPatrol(true).then(render);
    });
    backdrop.querySelector<HTMLButtonElement>('[data-action="scan-skills"]')?.addEventListener("click", () => {
      void loadSkills().then(render);
    });

    backdrop.querySelectorAll<HTMLElement>("[data-select-skill]").forEach((el) => {
      el.onclick = () => {
        selectedSkillPath = el.dataset.selectSkill || "";
        render();
      };
    });
    backdrop.querySelectorAll<HTMLInputElement>("[data-skill-member]").forEach((cb) => {
      cb.onchange = () => {
        const k = cb.dataset.skillMember || "";
        if (cb.checked) selectedSkillMembers.add(k);
        else selectedSkillMembers.delete(k);
      };
    });

    const deploySkill = async (notifyMembers: boolean): Promise<void> => {
      const skill = localSkills.find((s) => s.path === selectedSkillPath);
      if (!skill) {
        notify("请先选择一个本地技能", "error");
        return;
      }
      const members = Array.from(selectedSkillMembers).map(decodeKey).filter((k): k is AccountKey => k !== null);
      try {
        const snap = await invoke<ManagerSnapshot>("batch_deploy_skill_to_members", {
          groupId: opts.group.id,
          members,
          skillName: skill.name,
          skillDescription: skill.description,
          skillContent: skill.content,
          notifyMembers,
        });
        applySnapshot(snap);
        notify(
          notifyMembers
            ? `已将技能《${skill.name}》写入群共享库并通知 ${members.length} 位成员加载`
            : `已将技能《${skill.name}》写入群共享库`,
        );
      } catch (err) {
        notify(`下发技能失败: ${String(err)}`, "error");
      }
    };
    backdrop.querySelector<HTMLButtonElement>('[data-action="deploy-skill-silent"]')?.addEventListener("click", () => {
      void deploySkill(false);
    });
    backdrop.querySelector<HTMLButtonElement>('[data-action="deploy-skill-notify"]')?.addEventListener("click", () => {
      void deploySkill(true);
    });

    // Tools tab bindings
    backdrop.querySelector<HTMLSelectElement>('[data-bind="tool-pool"]')?.addEventListener("change", async (e) => {
      selectedPoolId = (e.target as HTMLSelectElement).value;
      selectedRegions.clear();
      if (selectedPoolId) {
        poolRegions = await invoke<ProxyRegionSummary[]>("list_proxy_pool_regions", { poolId: selectedPoolId }).catch(() => []);
      } else {
        poolRegions = [];
      }
      render();
    });
    backdrop.querySelector<HTMLSelectElement>('[data-bind="tool-provider"]')?.addEventListener("change", (e) => {
      selectedProviderId = (e.target as HTMLSelectElement).value;
    });
    backdrop.querySelector<HTMLInputElement>('[data-bind="only-unassigned"]')?.addEventListener("change", (e) => {
      onlyUnassignedProxy = (e.target as HTMLInputElement).checked;
    });
    backdrop.querySelector<HTMLInputElement>('[data-bind="align-tz"]')?.addEventListener("change", (e) => {
      alignTimezoneOnAssign = (e.target as HTMLInputElement).checked;
    });
    backdrop.querySelectorAll<HTMLElement>("[data-toggle-region]").forEach((el) => {
      el.onclick = () => {
        const reg = el.dataset.toggleRegion || "";
        if (selectedRegions.has(reg)) selectedRegions.delete(reg);
        else selectedRegions.add(reg);
        render();
      };
    });
    backdrop.querySelector<HTMLButtonElement>('[data-action="assign-by-region"]')?.addEventListener("click", async () => {
      if (!selectedPoolId) {
        notify("请先选择代理池", "error");
        return;
      }
      try {
        const res = await invoke<RegionAssignResult>("assign_proxy_pool_by_regions", {
          poolId: selectedPoolId,
          providerId: selectedProviderId,
          regions: Array.from(selectedRegions),
          onlyUnassigned: onlyUnassignedProxy,
          alignTimezone: alignTimezoneOnAssign,
        });
        applySnapshot(res.snapshot);
        notify(`已分配 ${res.assignedCount} 个账号（跳过 ${res.skippedCount} 个，对齐时区 ${res.timezoneAlignedCount} 个）`);
      } catch (err) {
        notify(`按地区分配失败: ${String(err)}`, "error");
      }
    });
    backdrop.querySelector<HTMLButtonElement>('[data-action="align-all-tz"]')?.addEventListener("click", async () => {
      try {
        const res = await invoke<TimezoneAlignResult>("align_account_timezones_from_proxies", { providerId: null });
        applySnapshot(res.snapshot);
        notify(`已为 ${res.alignedCount} 个账号对齐代理所在地区时区`);
      } catch (err) {
        notify(`时区对齐失败: ${String(err)}`, "error");
      }
    });
    backdrop.querySelector<HTMLInputElement>('[data-bind="fp-guard"]')?.addEventListener("change", (e) => {
      fpGuardEnabled = (e.target as HTMLInputElement).checked;
    });
    backdrop.querySelector<HTMLInputElement>('[data-bind="webrtc-guard"]')?.addEventListener("change", (e) => {
      webrtcGuardEnabled = (e.target as HTMLInputElement).checked;
    });
    backdrop.querySelector<HTMLInputElement>('[data-bind="shared-ip-en"]')?.addEventListener("change", (e) => {
      sharedIpEnabled = (e.target as HTMLInputElement).checked;
    });
    backdrop.querySelector<HTMLInputElement>('[data-bind="shared-ip-th"]')?.addEventListener("input", (e) => {
      sharedIpThreshold = Math.max(2, Math.min(50, Number((e.target as HTMLInputElement).value) || 3));
    });
    backdrop.querySelector<HTMLButtonElement>('[data-action="save-guard-settings"]')?.addEventListener("click", async () => {
      try {
        const snap = await invoke<ManagerSnapshot>("update_aihub_guard_settings", {
          sharedIpWarningEnabled: sharedIpEnabled,
          sharedIpWarningThreshold: sharedIpThreshold,
          fingerprintGuardEnabled: fpGuardEnabled,
          webrtcLeakGuardEnabled: webrtcGuardEnabled,
        });
        applySnapshot(snap);
        notify("防风控与同 IP 阈值配置已保存（新加载账号页面立即生效）");
      } catch (err) {
        notify(`保存配置失败: ${String(err)}`, "error");
      }
    });
    backdrop.querySelector<HTMLTextAreaElement>('[data-bind="desktop-ai-text"]')?.addEventListener("input", (e) => {
      desktopAiText = (e.target as HTMLTextAreaElement).value;
    });
    backdrop.querySelectorAll<HTMLButtonElement>("[data-send-desktop-ai]").forEach((btn) => {
      btn.onclick = async () => {
        const appId = btn.dataset.sendDesktopAi || "";
        try {
          const msg = await invoke<string>("send_text_to_desktop_ai", { appId, text: desktopAiText });
          notify(msg);
        } catch (err) {
          notify(`唤起桌面 AI 失败: ${String(err)}`, "error");
        }
      };
    });
  };

  render();
  await Promise.all([loadPreview(), loadPatrol(false)]);
  render();
}
