import { invoke } from "@tauri-apps/api/core";

export interface MultiGridAccountOption {
  providerId: string;
  uuid: string;
  alias: string;
  providerShortName: string;
  authenticated: boolean;
  isWebView: boolean;
}

export interface MultiGridPane {
  providerId: string;
  uuid: string;
  zoomPercent: number;
  weight: number;
}

export interface MultiGridColumn {
  weight: number;
  panes: MultiGridPane[];
}

export interface MultiGridState {
  enabled: boolean;
  columns: MultiGridColumn[];
  maximizedKey?: string | null;
}

export type MultiGridPreset = "2col" | "3col" | "2x2" | "1+2" | "1+1+2";

export interface MultiGridCallbacks {
  escapeHtml: (s: string) => string;
  getAccounts: () => MultiGridAccountOption[];
  getActiveAccountKey: () => { providerId: string; uuid: string } | null;
  shouldHideWebviews: () => boolean;
  onStateChanged: () => void;
  onFocusSingleAccount: (providerId: string, uuid: string) => void;
  isMusePcControlRunning: (uuid: string) => boolean;
  isMusePcControlBusy: () => boolean;
  onToggleMusePcControl: (uuid: string, alias: string, currentlyRunning: boolean) => void;
}

interface DesktopWebviewRectSpecPayload {
  providerId: string;
  uuid: string;
  x: number;
  y: number;
  width: number;
  height: number;
  zoomPercent: number;
}

const STORAGE_KEY = "maam.multiGrid.v1";
const MIN_ZOOM = 50;
const MAX_ZOOM = 150;
const DEFAULT_ZOOM = 85;
const MAX_PANES = 9;

let state: MultiGridState = loadState();
let pickerOpen = false;
let pickerQuery = "";
let lastSentSignature = "";
let syncTimer: number | null = null;
let resizeObserver: ResizeObserver | null = null;
let draggingExternalAccount: { providerId: string; uuid: string } | null = null;
let globalDragListenersBound = false;

function ensureGlobalDragCleanup(cb: MultiGridCallbacks): void {
  if (globalDragListenersBound || typeof window === "undefined") return;
  globalDragListenersBound = true;
  window.addEventListener("dragend", () => clearMultiGridDragAccount(cb));
  window.addEventListener("drop", () => clearMultiGridDragAccount(cb));
}

function clampZoom(v: number): number {
  if (!Number.isFinite(v)) return DEFAULT_ZOOM;
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(v / 5) * 5));
}

function clampWeight(v: number): number {
  if (!Number.isFinite(v) || v <= 0) return 1;
  return Math.max(0.15, Math.min(20, v));
}

function loadState(): MultiGridState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { enabled: false, columns: [] };
    const parsed = JSON.parse(raw) as Partial<MultiGridState>;
    const columns: MultiGridColumn[] = [];
    if (Array.isArray(parsed.columns)) {
      for (const col of parsed.columns) {
        if (!col || !Array.isArray(col.panes)) continue;
        const panes: MultiGridPane[] = [];
        for (const p of col.panes) {
          if (!p || typeof p.providerId !== "string" || typeof p.uuid !== "string") continue;
          if (!p.providerId.trim() || !p.uuid.trim()) continue;
          panes.push({
            providerId: p.providerId,
            uuid: p.uuid,
            zoomPercent: clampZoom(Number(p.zoomPercent ?? DEFAULT_ZOOM)),
            weight: clampWeight(Number(p.weight ?? 1)),
          });
        }
        if (panes.length > 0) {
          columns.push({
            weight: clampWeight(Number(col.weight ?? 1)),
            panes,
          });
        }
      }
    }
    return {
      enabled: Boolean(parsed.enabled),
      columns,
      maximizedKey: typeof parsed.maximizedKey === "string" && parsed.maximizedKey.trim()
        ? parsed.maximizedKey
        : null,
    };
  } catch {
    return { enabled: false, columns: [], maximizedKey: null };
  }
}

function saveState(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore quota errors
  }
}

function paneKey(providerId: string, uuid: string): string {
  return `${providerId}::${uuid}`;
}

export function isMultiGridActive(): boolean {
  return state.enabled;
}

export function getMultiGridPaneCount(): number {
  let total = 0;
  for (const col of state.columns) total += col.panes.length;
  return total;
}

function flattenPanes(): MultiGridPane[] {
  const out: MultiGridPane[] = [];
  for (const col of state.columns) {
    for (const p of col.panes) out.push(p);
  }
  return out;
}

function pruneInvalidPanes(accounts: MultiGridAccountOption[]): boolean {
  const valid = new Set(accounts.filter((a) => a.isWebView).map((a) => paneKey(a.providerId, a.uuid)));
  if (valid.size === 0) return false;
  let changed = false;
  const nextCols: MultiGridColumn[] = [];
  for (const col of state.columns) {
    const nextPanes = col.panes.filter((p) => valid.has(paneKey(p.providerId, p.uuid)));
    if (nextPanes.length !== col.panes.length) changed = true;
    if (nextPanes.length > 0) {
      nextCols.push({ weight: col.weight, panes: nextPanes });
    } else if (col.panes.length > 0) {
      changed = true;
    }
  }
  if (changed) {
    state.columns = nextCols;
    saveState();
  }
  return changed;
}

function seedDefaultPanesIfEmpty(cb: MultiGridCallbacks): void {
  if (getMultiGridPaneCount() > 0) return;
  const webviewAccounts = cb.getAccounts().filter((a) => a.isWebView);
  if (webviewAccounts.length === 0) return;

  const activeKey = cb.getActiveAccountKey();
  const picked: MultiGridAccountOption[] = [];
  const seen = new Set<string>();
  const push = (a: MultiGridAccountOption | undefined) => {
    if (!a) return;
    const k = paneKey(a.providerId, a.uuid);
    if (seen.has(k)) return;
    seen.add(k);
    picked.push(a);
  };

  if (activeKey) {
    push(webviewAccounts.find((a) => a.providerId === activeKey.providerId && a.uuid === activeKey.uuid));
  }
  for (const a of webviewAccounts) {
    if (picked.length >= 3) break;
    if (a.authenticated) push(a);
  }
  for (const a of webviewAccounts) {
    if (picked.length >= 2) break;
    push(a);
  }

  if (picked.length === 0) return;
  const panes: MultiGridPane[] = picked.map((a) => ({
    providerId: a.providerId,
    uuid: a.uuid,
    zoomPercent: DEFAULT_ZOOM,
    weight: 1,
  }));

  if (panes.length === 1) {
    state.columns = [{ weight: 1, panes }];
  } else if (panes.length === 2) {
    state.columns = [
      { weight: 1, panes: [panes[0]] },
      { weight: 1, panes: [panes[1]] },
    ];
  } else {
    state.columns = [
      { weight: 1.1, panes: [panes[0]] },
      { weight: 1, panes: [panes[1], panes[2]] },
    ];
  }
  saveState();
}

export function toggleMultiGrid(cb: MultiGridCallbacks, force?: boolean): void {
  const next = typeof force === "boolean" ? force : !state.enabled;
  if (state.enabled === next) return;
  state.enabled = next;
  pickerOpen = false;
  if (next) {
    pruneInvalidPanes(cb.getAccounts());
    seedDefaultPanesIfEmpty(cb);
  } else {
    void clearExtraDesktopWebviews();
  }
  saveState();
  cb.onStateChanged();
}

export function addAccountToMultiGrid(providerId: string, uuid: string, cb: MultiGridCallbacks): boolean {
  const existing = flattenPanes();
  if (existing.some((p) => p.providerId === providerId && p.uuid === uuid)) {
    return false;
  }
  if (existing.length >= MAX_PANES) {
    return false;
  }
  const pane: MultiGridPane = {
    providerId,
    uuid,
    zoomPercent: DEFAULT_ZOOM,
    weight: 1,
  };
  if (state.columns.length < 3) {
    state.columns.push({ weight: 1, panes: [pane] });
  } else {
    // Stack into the column with fewest panes
    let targetCol = state.columns[state.columns.length - 1];
    for (const col of state.columns) {
      if (col.panes.length < targetCol.panes.length) {
        targetCol = col;
      }
    }
    targetCol.panes.push(pane);
  }
  saveState();
  cb.onStateChanged();
  return true;
}

function findMaximizedPane(): { colIdx: number; paneIdx: number; pane: MultiGridPane } | null {
  const key = state.maximizedKey;
  if (!key) return null;
  for (let colIdx = 0; colIdx < state.columns.length; colIdx++) {
    const col = state.columns[colIdx];
    for (let paneIdx = 0; paneIdx < col.panes.length; paneIdx++) {
      const pane = col.panes[paneIdx];
      if (paneKey(pane.providerId, pane.uuid) === key) {
        return { colIdx, paneIdx, pane };
      }
    }
  }
  return null;
}

export function setMultiGridDragAccount(
  acc: { providerId: string; uuid: string } | null,
  cb: MultiGridCallbacks,
  dt?: DataTransfer | null
): void {
  draggingExternalAccount = acc;
  ensureGlobalDragCleanup(cb);
  if (acc && dt) {
    try {
      dt.setData("application/x-maam-mg-account", JSON.stringify(acc));
      dt.effectAllowed = "copyMove";
    } catch {
      // ignore
    }
  }
  const ws = document.querySelector<HTMLElement>(".mg-workspace");
  if (ws) {
    ws.classList.toggle("is-drop-active", Boolean(acc));
  }
  if (state.enabled) {
    syncMultiGridWebviews(cb, true);
  }
}

export function clearMultiGridDragAccount(cb: MultiGridCallbacks): void {
  if (!draggingExternalAccount) return;
  draggingExternalAccount = null;
  const ws = document.querySelector<HTMLElement>(".mg-workspace");
  if (ws) {
    ws.classList.remove("is-drop-active");
    ws.querySelectorAll(".mg-pane.is-drop-target").forEach((el) => el.classList.remove("is-drop-target"));
  }
  if (state.enabled) {
    syncMultiGridWebviews(cb, true);
  }
}

function findPaneLocation(providerId: string, uuid: string): { colIdx: number; paneIdx: number } | null {
  for (let colIdx = 0; colIdx < state.columns.length; colIdx++) {
    const panes = state.columns[colIdx].panes;
    for (let paneIdx = 0; paneIdx < panes.length; paneIdx++) {
      if (panes[paneIdx].providerId === providerId && panes[paneIdx].uuid === uuid) {
        return { colIdx, paneIdx };
      }
    }
  }
  return null;
}

function maximizePane(providerId: string, uuid: string, cb: MultiGridCallbacks): void {
  const key = paneKey(providerId, uuid);
  if (state.maximizedKey === key) {
    state.maximizedKey = null;
  } else {
    state.maximizedKey = key;
  }
  saveState();
  cb.onStateChanged();
}

function restoreMultiGridLayout(cb: MultiGridCallbacks): void {
  if (!state.maximizedKey) return;
  state.maximizedKey = null;
  saveState();
  cb.onStateChanged();
}

function removePaneAt(colIdx: number, paneIdx: number, cb: MultiGridCallbacks): void {
  const col = state.columns[colIdx];
  if (!col) return;
  const [removed] = col.panes.splice(paneIdx, 1);
  if (col.panes.length === 0) {
    state.columns.splice(colIdx, 1);
  }
  if (removed && state.maximizedKey === paneKey(removed.providerId, removed.uuid)) {
    state.maximizedKey = null;
  }
  saveState();
  cb.onStateChanged();
}

function adjustPaneZoom(colIdx: number, paneIdx: number, delta: number, reset: boolean, cb: MultiGridCallbacks): void {
  const pane = state.columns[colIdx]?.panes[paneIdx];
  if (!pane) return;
  pane.zoomPercent = reset ? 100 : clampZoom(pane.zoomPercent + delta);
  saveState();
  cb.onStateChanged();
}

function togglePaneColumnSplit(colIdx: number, paneIdx: number, cb: MultiGridCallbacks): void {
  const col = state.columns[colIdx];
  if (!col) return;
  const pane = col.panes[paneIdx];
  if (!pane) return;

  if (col.panes.length > 1) {
    // Pop this pane into its own new column to the right
    col.panes.splice(paneIdx, 1);
    state.columns.splice(colIdx + 1, 0, {
      weight: 1,
      panes: [{ ...pane, weight: 1 }],
    });
  } else if (state.columns.length > 1) {
    // Merge single-pane column into previous column (or next if colIdx === 0)
    const targetIdx = colIdx > 0 ? colIdx - 1 : 1;
    state.columns[targetIdx].panes.push({ ...pane, weight: 1 });
    state.columns.splice(colIdx, 1);
  }
  saveState();
  cb.onStateChanged();
}

function applyPreset(preset: MultiGridPreset, cb: MultiGridCallbacks): void {
  const panes = flattenPanes().map((p) => ({ ...p, weight: 1 }));
  if (panes.length === 0) {
    seedDefaultPanesIfEmpty(cb);
    cb.onStateChanged();
    return;
  }

  const nextCols: MultiGridColumn[] = [];
  if (preset === "2col") {
    const colCount = Math.min(2, panes.length);
    for (let i = 0; i < colCount; i++) nextCols.push({ weight: 1, panes: [] });
    panes.forEach((p, idx) => nextCols[idx % colCount].panes.push(p));
  } else if (preset === "3col") {
    const colCount = Math.min(3, panes.length);
    for (let i = 0; i < colCount; i++) nextCols.push({ weight: 1, panes: [] });
    panes.forEach((p, idx) => nextCols[idx % colCount].panes.push(p));
  } else if (preset === "2x2") {
    const colCount = Math.min(2, panes.length);
    for (let i = 0; i < colCount; i++) nextCols.push({ weight: 1, panes: [] });
    panes.forEach((p, idx) => nextCols[idx % colCount].panes.push(p));
  } else if (preset === "1+2") {
    if (panes.length === 1) {
      nextCols.push({ weight: 1, panes: [panes[0]] });
    } else {
      nextCols.push({ weight: 1.15, panes: [panes[0]] });
      nextCols.push({ weight: 1, panes: panes.slice(1) });
    }
  } else if (preset === "1+1+2") {
    if (panes.length <= 2) {
      for (const p of panes) nextCols.push({ weight: 1, panes: [p] });
    } else {
      nextCols.push({ weight: 1, panes: [panes[0]] });
      nextCols.push({ weight: 1, panes: [panes[1]] });
      nextCols.push({ weight: 1.25, panes: panes.slice(2) });
    }
  }

  state.columns = nextCols.filter((c) => c.panes.length > 0);
  saveState();
  cb.onStateChanged();
}

function equalizeWeights(cb: MultiGridCallbacks): void {
  for (const col of state.columns) {
    col.weight = 1;
    for (const p of col.panes) {
      p.weight = 1;
    }
  }
  saveState();
  cb.onStateChanged();
}

export async function clearExtraDesktopWebviews(): Promise<void> {
  if (syncTimer !== null) {
    window.clearTimeout(syncTimer);
    syncTimer = null;
  }
  if (lastSentSignature === "EMPTY") return;
  lastSentSignature = "EMPTY";
  try {
    await invoke<void>("set_extra_desktop_webviews", { specs: [], hidden: true });
  } catch {
    lastSentSignature = "";
  }
}

export function syncMultiGridWebviews(cb: MultiGridCallbacks, immediate = false, force = false): void {
  if (!state.enabled) {
    void clearExtraDesktopWebviews();
    return;
  }
  const run = () => {
    syncTimer = null;
    if (!state.enabled) {
      void clearExtraDesktopWebviews();
      return;
    }
    const hidden = cb.shouldHideWebviews() || draggingExternalAccount !== null;
    const specs: DesktopWebviewRectSpecPayload[] = [];
    const bodies = document.querySelectorAll<HTMLElement>(".mg-pane-body[data-mg-provider][data-mg-uuid]");
    bodies.forEach((el) => {
      const providerId = el.dataset.mgProvider ?? "";
      const uuid = el.dataset.mgUuid ?? "";
      const zoomPercent = clampZoom(Number(el.dataset.mgZoom ?? DEFAULT_ZOOM));
      if (!providerId || !uuid) return;
      const rect = el.getBoundingClientRect();
      if (rect.width > 24 && rect.height > 24) {
        specs.push({
          providerId,
          uuid,
          x: Math.round(rect.left),
          y: Math.round(rect.top),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          zoomPercent,
        });
      }
    });

    const sig = JSON.stringify({ hidden, specs });
    if (!force && sig === lastSentSignature) return;
    lastSentSignature = sig;
    void invoke<void>("set_extra_desktop_webviews", { specs, hidden }).catch(() => {
      lastSentSignature = "";
    });
  };

  if (immediate) {
    if (syncTimer !== null) {
      window.clearTimeout(syncTimer);
      syncTimer = null;
    }
    requestAnimationFrame(run);
    return;
  }
  if (syncTimer !== null) return;
  syncTimer = window.setTimeout(run, 48);
}

export function renderMultiGridStage(cb: MultiGridCallbacks): string {
  const esc = cb.escapeHtml;
  const accounts = cb.getAccounts();
  pruneInvalidPanes(accounts);
  const accountMap = new Map<string, MultiGridAccountOption>();
  for (const a of accounts) {
    accountMap.set(paneKey(a.providerId, a.uuid), a);
  }
  const activeKeys = new Set(flattenPanes().map((p) => paneKey(p.providerId, p.uuid)));
  const webviewAccounts = accounts.filter((a) => a.isWebView);
  const paneCount = activeKeys.size;
  const maxMatch = findMaximizedPane();
  if (state.maximizedKey && !maxMatch) {
    state.maximizedKey = null;
    saveState();
  }

  const pickerHtml = pickerOpen
    ? (() => {
        const q = pickerQuery.trim().toLowerCase();
        const filtered = webviewAccounts.filter((a) => {
          if (!q) return true;
          return (
            a.alias.toLowerCase().includes(q) ||
            a.providerShortName.toLowerCase().includes(q) ||
            a.providerId.toLowerCase().includes(q)
          );
        });
        const itemsHtml =
          filtered.length === 0
            ? `<div class="mg-picker-empty">没有可添加的网页模式账号</div>`
            : filtered
                .slice(0, 40)
                .map((a) => {
                  const added = activeKeys.has(paneKey(a.providerId, a.uuid));
                  return `
                    <button
                      type="button"
                      class="mg-picker-chip ${added ? "is-added" : ""}"
                      data-mg-add-provider="${esc(a.providerId)}"
                      data-mg-add-uuid="${esc(a.uuid)}"
                      ${added || paneCount >= MAX_PANES ? "disabled" : ""}
                      title="${esc(`${a.alias} (${a.providerShortName})`)}"
                    >
                      <span class="mg-dot ${a.authenticated ? "is-on" : ""}"></span>
                      <span class="mg-picker-name">${esc(a.alias)}</span>
                      <span class="mg-picker-prov">${esc(a.providerShortName)}</span>
                      ${added ? `<span class="mg-picker-tag">已打开</span>` : `<span class="mg-picker-plus">+</span>`}
                    </button>
                  `;
                })
                .join("");
        return `
          <div class="mg-picker-bar">
            <div class="mg-picker-bar-head">
              <input
                id="mg-picker-search"
                class="mg-picker-search"
                type="text"
                value="${esc(pickerQuery)}"
                placeholder="搜索要加入多宫格的账号（仅支持网页模式账号，最多 ${MAX_PANES} 格）..."
              />
              <button type="button" class="mg-tool-btn" data-mg-action="close-picker">收起</button>
            </div>
            <div class="mg-picker-list">${itemsHtml}</div>
          </div>
        `;
      })()
    : "";

  const renderPaneCard = (
    colIdx: number,
    paneIdx: number,
    pane: MultiGridPane,
    isMaxMode: boolean,
    canSplitOut: boolean,
    canMerge: boolean
  ): string => {
    const info = accountMap.get(paneKey(pane.providerId, pane.uuid));
    const alias = info?.alias ?? pane.uuid.slice(0, 8);
    const provName = info?.providerShortName ?? pane.providerId;
    const authCls = info?.authenticated ? "is-on" : "";
    const moveBtnTitle = canSplitOut ? "拆分为独立列" : "合并到相邻列";
    const moveBtnLabel = canSplitOut ? "拆列" : "并列";
    const isMuse = pane.providerId === "muse";
    const pcRunning = isMuse && cb.isMusePcControlRunning(pane.uuid);
    const pcBusy = cb.isMusePcControlBusy();
    const pcBtnHtml = isMuse
      ? `<button
          type="button"
          class="mg-pc-btn ${pcRunning ? "is-on" : ""}"
          data-mg-pc-uuid="${esc(pane.uuid)}"
          data-mg-pc-alias="${esc(alias)}"
          data-mg-pc-running="${pcRunning ? "1" : "0"}"
          ${pcBusy ? "disabled" : ""}
          title="${pcRunning ? "正在控制电脑，点击取消控制" : "点击为该 Muse 开启电脑控制"}"
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>
          <span>${pcRunning ? "控制中" : "控电脑"}</span>
        </button>`
      : "";
    const maxToggleHtml = isMaxMode
      ? `<button type="button" class="mg-pane-btn mg-pane-btn-text active" data-mg-action="restore-grid" title="切回多宫格布局">返回多宫格</button>`
      : `<button type="button" class="mg-pane-btn mg-pane-btn-text" data-mg-maximize="${esc(pane.providerId)}::${esc(pane.uuid)}" title="占满多宫格区域放大显示（可随时切回）">放大</button>`;
    return `
      <section
        class="mg-pane ${isMaxMode ? "is-maximized" : ""}"
        data-mg-col-idx="${colIdx}"
        data-mg-pane-idx="${paneIdx}"
      >
        <header class="mg-pane-header">
          <div class="mg-pane-title">
            <span class="mg-dot ${authCls}"></span>
            <span class="mg-pane-alias" title="${esc(alias)}">${esc(alias)}</span>
            <span class="mg-pane-prov">${esc(provName)}</span>
            ${pcBtnHtml}
          </div>
          <div class="mg-pane-actions">
            <button type="button" class="mg-pane-btn" data-mg-zoom="${colIdx}:${paneIdx}:-10" title="缩小">−</button>
            <button type="button" class="mg-pane-zoom-val" data-mg-zoom="${colIdx}:${paneIdx}:reset" title="点击重置为 100%">${pane.zoomPercent}%</button>
            <button type="button" class="mg-pane-btn" data-mg-zoom="${colIdx}:${paneIdx}:10" title="放大">+</button>
            ${
              !isMaxMode && (canSplitOut || canMerge)
                ? `<button type="button" class="mg-pane-btn mg-pane-btn-text" data-mg-split-toggle="${colIdx}:${paneIdx}" title="${esc(moveBtnTitle)}">${moveBtnLabel}</button>`
                : ""
            }
            ${maxToggleHtml}
            <button type="button" class="mg-pane-btn mg-pane-btn-text" data-mg-focus="${esc(pane.providerId)}::${esc(pane.uuid)}" title="退出多宫格并切换到普通单窗模式">单窗</button>
            <button type="button" class="mg-pane-btn is-close" data-mg-remove="${colIdx}:${paneIdx}" title="移出多宫格">×</button>
          </div>
        </header>
        <div
          class="mg-pane-body"
          data-mg-provider="${esc(pane.providerId)}"
          data-mg-uuid="${esc(pane.uuid)}"
          data-mg-zoom="${pane.zoomPercent}"
        >
          <span class="mg-pane-placeholder">正在加载 ${esc(alias)} ...</span>
        </div>
      </section>
    `;
  };

  const gridBodyHtml =
    state.columns.length === 0
      ? `
        <div class="mg-empty">
          <div class="mg-empty-title">多宫格工作台</div>
          <div class="mg-empty-sub">添加多个网页模式账号（或从左侧账号列表直接拖入），同屏并行查看和交互。</div>
          <button type="button" class="mg-tool-btn is-primary" data-mg-action="toggle-picker">+ 添加账号</button>
        </div>
      `
      : maxMatch
        ? `<div class="mg-col is-maximized" data-mg-col="${maxMatch.colIdx}">
            ${renderPaneCard(maxMatch.colIdx, maxMatch.paneIdx, maxMatch.pane, true, false, false)}
          </div>`
        : state.columns
            .map((col, colIdx) => {
              const panesHtml = col.panes
                .map((pane, paneIdx) => {
                  const canSplitOut = col.panes.length > 1;
                  const canMerge = col.panes.length === 1 && state.columns.length > 1;
                  const hSplitter =
                    paneIdx < col.panes.length - 1
                      ? `<div class="mg-splitter-h" data-mg-split-row="${colIdx}:${paneIdx}" title="拖动调整上下高度"><span class="mg-splitter-grip"></span></div>`
                      : "";
                  return `
                    ${renderPaneCard(colIdx, paneIdx, pane, false, canSplitOut, canMerge)}
                    ${hSplitter}
                  `;
                })
                .join("");

              const vSplitter =
                colIdx < state.columns.length - 1
                  ? `<div class="mg-splitter-v" data-mg-split-col="${colIdx}" title="拖动调整左右宽度"><span class="mg-splitter-grip"></span></div>`
                  : "";

              return `
                <div class="mg-col" data-mg-col="${colIdx}">
                  ${panesHtml}
                </div>
                ${vSplitter}
              `;
            })
            .join("");

  const maxSwitcherHtml = maxMatch
    ? `<button type="button" class="mg-tool-btn is-primary" data-mg-action="restore-grid" title="恢复全部多宫格布局">↩ 返回多宫格</button>
       <div class="mg-max-switcher" role="group" aria-label="多宫格快速切换">
         ${flattenPanes()
           .map((p) => {
             const k = paneKey(p.providerId, p.uuid);
             const info = accountMap.get(k);
             const alias = info?.alias ?? p.uuid.slice(0, 8);
             const isCur = k === state.maximizedKey;
             return `<button type="button" class="mg-tool-btn mg-max-chip ${isCur ? "active" : ""}" data-mg-maximize="${esc(p.providerId)}::${esc(p.uuid)}" title="${isCur ? "点击返回多宫格" : `放大查看 ${esc(alias)}`}">${esc(alias)}</button>`;
           })
           .join("")}
       </div>`
    : `<div class="mg-preset-group" role="group" aria-label="布局预设">
         <button type="button" class="mg-tool-btn" data-mg-preset="2col" title="两列并排">2列</button>
         <button type="button" class="mg-tool-btn" data-mg-preset="3col" title="三列并排">3列</button>
         <button type="button" class="mg-tool-btn" data-mg-preset="2x2" title="四宫格">2×2</button>
         <button type="button" class="mg-tool-btn" data-mg-preset="1+2" title="左 1 右 2">左1右2</button>
         <button type="button" class="mg-tool-btn" data-mg-preset="1+1+2" title="左两列 + 右上下两格">1+1+2</button>
         <button type="button" class="mg-tool-btn" data-mg-action="equalize" title="重置所有分隔比例为均分">均分</button>
       </div>`;

  return `
    <main class="wx-stage mg-workspace">
      <div class="mg-toolbar">
        <div class="mg-toolbar-left">
          <span class="mg-toolbar-title">多宫格</span>
          <span class="mg-toolbar-count">${paneCount}/${MAX_PANES}</span>
          ${maxSwitcherHtml}
        </div>
        <div class="mg-toolbar-right">
          <button type="button" class="mg-tool-btn is-primary ${pickerOpen ? "active" : ""}" data-mg-action="toggle-picker">+ 添加账号</button>
          <button type="button" class="mg-tool-btn" data-mg-action="exit">退出多宫格</button>
        </div>
      </div>
      ${pickerHtml}
      <div id="mg-grid-canvas" class="mg-grid">
        ${gridBodyHtml}
      </div>
      <div class="mg-drop-overlay" aria-hidden="true">松手将账号加入多宫格（悬停已有格子可互换或替换）</div>
    </main>
  `;
}

export function bindMultiGridEvents(cb: MultiGridCallbacks): void {
  if (resizeObserver) {
    resizeObserver.disconnect();
    resizeObserver = null;
  }
  if (!state.enabled) {
    void clearExtraDesktopWebviews();
    return;
  }

  // Apply persisted column/pane flex weights via CSSOM (Tauri release CSP strips inline style="..." attributes)
  const maxMatch = findMaximizedPane();
  if (maxMatch) {
    const colEl = document.querySelector<HTMLElement>(`.mg-col.is-maximized`);
    if (colEl) colEl.style.flex = "1 1 0px";
    const paneEl = document.querySelector<HTMLElement>(`.mg-pane.is-maximized`);
    if (paneEl) paneEl.style.flex = "1 1 0px";
  } else {
    state.columns.forEach((col, colIdx) => {
      const colEl = document.querySelector<HTMLElement>(`.mg-col[data-mg-col="${colIdx}"]`);
      if (colEl) {
        colEl.style.flex = `${col.weight} 1 0px`;
      }
      col.panes.forEach((pane, paneIdx) => {
        const paneEl = document.querySelector<HTMLElement>(
          `.mg-pane[data-mg-col-idx="${colIdx}"][data-mg-pane-idx="${paneIdx}"]`
        );
        if (paneEl) {
          paneEl.style.flex = `${pane.weight} 1 0px`;
        }
      });
    });
  }

  const canvas = document.querySelector<HTMLElement>("#mg-grid-canvas");
  if (canvas && typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(() => {
      syncMultiGridWebviews(cb, false);
    });
    resizeObserver.observe(canvas);
  }

  // Toolbar actions
  document.querySelectorAll<HTMLButtonElement>("[data-mg-action]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const action = btn.dataset.mgAction;
      if (action === "toggle-picker") {
        pickerOpen = !pickerOpen;
        cb.onStateChanged();
      } else if (action === "close-picker") {
        pickerOpen = false;
        cb.onStateChanged();
      } else if (action === "equalize") {
        equalizeWeights(cb);
      } else if (action === "restore-grid") {
        restoreMultiGridLayout(cb);
      } else if (action === "exit") {
        toggleMultiGrid(cb, false);
      }
    });
  });

  // Maximize / switch maximized pane inside multi-grid
  document.querySelectorAll<HTMLButtonElement>("[data-mg-maximize]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const raw = btn.dataset.mgMaximize ?? "";
      const sep = raw.indexOf("::");
      if (sep <= 0) return;
      const providerId = raw.slice(0, sep);
      const uuid = raw.slice(sep + 2);
      maximizePane(providerId, uuid, cb);
    });
  });

  // Drag & drop from left account list into multi-grid workspace
  const workspaceEl = document.querySelector<HTMLElement>(".mg-workspace");
  if (workspaceEl) {
    const readDragAccount = (dt: DataTransfer | null): { providerId: string; uuid: string } | null => {
      if (dt) {
        try {
          const raw = dt.getData("application/x-maam-mg-account");
          if (raw) {
            const parsed = JSON.parse(raw) as Partial<{ providerId: string; uuid: string }>;
            if (typeof parsed.providerId === "string" && typeof parsed.uuid === "string" && parsed.providerId && parsed.uuid) {
              return { providerId: parsed.providerId, uuid: parsed.uuid };
            }
          }
        } catch {
          // ignore
        }
      }
      return draggingExternalAccount;
    };

    const isAccountDragEvent = (ev: DragEvent): boolean => {
      if (draggingExternalAccount) return true;
      const types = ev.dataTransfer?.types;
      return Boolean(types && Array.from(types).includes("application/x-maam-mg-account"));
    };

    workspaceEl.addEventListener("dragover", (ev: DragEvent) => {
      if (!isAccountDragEvent(ev)) return;
      ev.preventDefault();
      if (ev.dataTransfer) {
        ev.dataTransfer.dropEffect = "copy";
      }
      workspaceEl.classList.add("is-drop-active");
      const hoverPane = (ev.target as HTMLElement | null)?.closest<HTMLElement>(".mg-pane[data-mg-col-idx][data-mg-pane-idx]");
      workspaceEl.querySelectorAll<HTMLElement>(".mg-pane.is-drop-target").forEach((el) => {
        if (el !== hoverPane) el.classList.remove("is-drop-target");
      });
      if (hoverPane) {
        hoverPane.classList.add("is-drop-target");
      }
    });

    workspaceEl.addEventListener("dragleave", (ev: DragEvent) => {
      if (workspaceEl.contains(ev.relatedTarget as Node | null)) return;
      workspaceEl.querySelectorAll<HTMLElement>(".mg-pane.is-drop-target").forEach((el) => {
        el.classList.remove("is-drop-target");
      });
    });

    workspaceEl.addEventListener("drop", (ev: DragEvent) => {
      if (!isAccountDragEvent(ev)) return;
      ev.preventDefault();
      ev.stopPropagation();
      const acc = readDragAccount(ev.dataTransfer);
      const hoverPane = (ev.target as HTMLElement | null)?.closest<HTMLElement>(".mg-pane[data-mg-col-idx][data-mg-pane-idx]");
      const targetColIdx = hoverPane ? Number(hoverPane.dataset.mgColIdx) : NaN;
      const targetPaneIdx = hoverPane ? Number(hoverPane.dataset.mgPaneIdx) : NaN;
      clearMultiGridDragAccount(cb);
      if (!acc) return;
      const validAcc = cb.getAccounts().find((a) => a.providerId === acc.providerId && a.uuid === acc.uuid && a.isWebView);
      if (!validAcc) return;

      if (state.maximizedKey) {
        state.maximizedKey = null;
      }
      const existingLoc = findPaneLocation(acc.providerId, acc.uuid);
      if (existingLoc) {
        if (
          Number.isInteger(targetColIdx) &&
          Number.isInteger(targetPaneIdx) &&
          state.columns[targetColIdx]?.panes[targetPaneIdx] &&
          (existingLoc.colIdx !== targetColIdx || existingLoc.paneIdx !== targetPaneIdx)
        ) {
          const srcPane = state.columns[existingLoc.colIdx].panes[existingLoc.paneIdx];
          const dstPane = state.columns[targetColIdx].panes[targetPaneIdx];
          state.columns[existingLoc.colIdx].panes[existingLoc.paneIdx] = { ...dstPane, weight: srcPane.weight };
          state.columns[targetColIdx].panes[targetPaneIdx] = { ...srcPane, weight: dstPane.weight };
          saveState();
          cb.onStateChanged();
        } else {
          saveState();
          cb.onStateChanged();
        }
        return;
      }

      if (getMultiGridPaneCount() < MAX_PANES) {
        addAccountToMultiGrid(acc.providerId, acc.uuid, cb);
        return;
      }

      if (
        Number.isInteger(targetColIdx) &&
        Number.isInteger(targetPaneIdx) &&
        state.columns[targetColIdx]?.panes[targetPaneIdx]
      ) {
        const oldPane = state.columns[targetColIdx].panes[targetPaneIdx];
        state.columns[targetColIdx].panes[targetPaneIdx] = {
          providerId: acc.providerId,
          uuid: acc.uuid,
          zoomPercent: oldPane.zoomPercent,
          weight: oldPane.weight,
        };
        saveState();
        cb.onStateChanged();
      }
    });
  }

  // Layout presets
  document.querySelectorAll<HTMLButtonElement>("[data-mg-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const preset = btn.dataset.mgPreset as MultiGridPreset | undefined;
      if (preset) applyPreset(preset, cb);
    });
  });

  // Picker search
  const pickerInput = document.querySelector<HTMLInputElement>("#mg-picker-search");
  if (pickerInput) {
    pickerInput.addEventListener("input", () => {
      pickerQuery = pickerInput.value;
      const pos = pickerInput.selectionStart ?? pickerQuery.length;
      cb.onStateChanged();
      requestAnimationFrame(() => {
        const next = document.querySelector<HTMLInputElement>("#mg-picker-search");
        if (next) {
          next.focus();
          try {
            next.setSelectionRange(pos, pos);
          } catch {
            // ignore
          }
        }
      });
    });
  }

  // Add account chips
  document.querySelectorAll<HTMLButtonElement>("[data-mg-add-provider][data-mg-add-uuid]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const providerId = btn.dataset.mgAddProvider ?? "";
      const uuid = btn.dataset.mgAddUuid ?? "";
      if (providerId && uuid) {
        addAccountToMultiGrid(providerId, uuid, cb);
      }
    });
  });

  // Zoom buttons
  document.querySelectorAll<HTMLButtonElement>("[data-mg-zoom]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const parts = (btn.dataset.mgZoom ?? "").split(":");
      const colIdx = Number(parts[0]);
      const paneIdx = Number(parts[1]);
      const mode = parts[2];
      if (!Number.isInteger(colIdx) || !Number.isInteger(paneIdx)) return;
      if (mode === "reset") {
        adjustPaneZoom(colIdx, paneIdx, 0, true, cb);
      } else {
        adjustPaneZoom(colIdx, paneIdx, Number(mode), false, cb);
      }
    });
  });

  // Split/merge column toggle
  document.querySelectorAll<HTMLButtonElement>("[data-mg-split-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const [cStr, pStr] = (btn.dataset.mgSplitToggle ?? "").split(":");
      const colIdx = Number(cStr);
      const paneIdx = Number(pStr);
      if (Number.isInteger(colIdx) && Number.isInteger(paneIdx)) {
        togglePaneColumnSplit(colIdx, paneIdx, cb);
      }
    });
  });

  // Focus single account
  document.querySelectorAll<HTMLButtonElement>("[data-mg-focus]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const raw = btn.dataset.mgFocus ?? "";
      const sep = raw.indexOf("::");
      if (sep <= 0) return;
      const providerId = raw.slice(0, sep);
      const uuid = raw.slice(sep + 2);
      toggleMultiGrid(cb, false);
      cb.onFocusSingleAccount(providerId, uuid);
    });
  });

  // Remove pane
  document.querySelectorAll<HTMLButtonElement>("[data-mg-remove]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const [cStr, pStr] = (btn.dataset.mgRemove ?? "").split(":");
      const colIdx = Number(cStr);
      const paneIdx = Number(pStr);
      if (Number.isInteger(colIdx) && Number.isInteger(paneIdx)) {
        removePaneAt(colIdx, paneIdx, cb);
      }
    });
  });

  // Per-pane Muse PC control toggle
  document.querySelectorAll<HTMLButtonElement>("[data-mg-pc-uuid]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const uuid = btn.dataset.mgPcUuid ?? "";
      const alias = btn.dataset.mgPcAlias ?? "";
      const running = btn.dataset.mgPcRunning === "1";
      if (!uuid) return;
      cb.onToggleMusePcControl(uuid, alias, running);
    });
  });

  // Vertical splitters (resize columns horizontally)
  document.querySelectorAll<HTMLElement>("[data-mg-split-col]").forEach((splitter) => {
    splitter.addEventListener("pointerdown", (ev: PointerEvent) => {
      const colIdx = Number(splitter.dataset.mgSplitCol);
      const colA = state.columns[colIdx];
      const colB = state.columns[colIdx + 1];
      if (!colA || !colB) return;
      const elA = document.querySelector<HTMLElement>(`.mg-col[data-mg-col="${colIdx}"]`);
      const elB = document.querySelector<HTMLElement>(`.mg-col[data-mg-col="${colIdx + 1}"]`);
      if (!elA || !elB) return;

      ev.preventDefault();
      splitter.setPointerCapture(ev.pointerId);
      splitter.classList.add("is-dragging");

      const startX = ev.clientX;
      const startWA = colA.weight;
      const startWB = colB.weight;
      const sumW = startWA + startWB;
      const totalPx = Math.max(1, elA.getBoundingClientRect().width + elB.getBoundingClientRect().width);
      const minRatio = 0.16;

      const onMove = (moveEv: PointerEvent) => {
        const dx = moveEv.clientX - startX;
        const deltaW = (dx / totalPx) * sumW;
        const nextA = Math.max(sumW * minRatio, Math.min(sumW * (1 - minRatio), startWA + deltaW));
        const nextB = sumW - nextA;
        colA.weight = Number(nextA.toFixed(4));
        colB.weight = Number(nextB.toFixed(4));
        elA.style.flex = `${colA.weight} 1 0px`;
        elB.style.flex = `${colB.weight} 1 0px`;
        syncMultiGridWebviews(cb, false);
      };

      const onUp = () => {
        splitter.classList.remove("is-dragging");
        try {
          splitter.releasePointerCapture(ev.pointerId);
        } catch {
          // ignore
        }
        splitter.removeEventListener("pointermove", onMove);
        splitter.removeEventListener("pointerup", onUp);
        splitter.removeEventListener("pointercancel", onUp);
        saveState();
        syncMultiGridWebviews(cb, true);
      };

      splitter.addEventListener("pointermove", onMove);
      splitter.addEventListener("pointerup", onUp);
      splitter.addEventListener("pointercancel", onUp);
    });
  });

  // Horizontal splitters (resize panes vertically inside a column)
  document.querySelectorAll<HTMLElement>("[data-mg-split-row]").forEach((splitter) => {
    splitter.addEventListener("pointerdown", (ev: PointerEvent) => {
      const [cStr, pStr] = (splitter.dataset.mgSplitRow ?? "").split(":");
      const colIdx = Number(cStr);
      const paneIdx = Number(pStr);
      const col = state.columns[colIdx];
      const paneA = col?.panes[paneIdx];
      const paneB = col?.panes[paneIdx + 1];
      if (!paneA || !paneB) return;
      const elA = document.querySelector<HTMLElement>(
        `.mg-pane[data-mg-col-idx="${colIdx}"][data-mg-pane-idx="${paneIdx}"]`
      );
      const elB = document.querySelector<HTMLElement>(
        `.mg-pane[data-mg-col-idx="${colIdx}"][data-mg-pane-idx="${paneIdx + 1}"]`
      );
      if (!elA || !elB) return;

      ev.preventDefault();
      splitter.setPointerCapture(ev.pointerId);
      splitter.classList.add("is-dragging");

      const startY = ev.clientY;
      const startWA = paneA.weight;
      const startWB = paneB.weight;
      const sumW = startWA + startWB;
      const totalPx = Math.max(1, elA.getBoundingClientRect().height + elB.getBoundingClientRect().height);
      const minRatio = 0.16;

      const onMove = (moveEv: PointerEvent) => {
        const dy = moveEv.clientY - startY;
        const deltaW = (dy / totalPx) * sumW;
        const nextA = Math.max(sumW * minRatio, Math.min(sumW * (1 - minRatio), startWA + deltaW));
        const nextB = sumW - nextA;
        paneA.weight = Number(nextA.toFixed(4));
        paneB.weight = Number(nextB.toFixed(4));
        elA.style.flex = `${paneA.weight} 1 0px`;
        elB.style.flex = `${paneB.weight} 1 0px`;
        syncMultiGridWebviews(cb, false);
      };

      const onUp = () => {
        splitter.classList.remove("is-dragging");
        try {
          splitter.releasePointerCapture(ev.pointerId);
        } catch {
          // ignore
        }
        splitter.removeEventListener("pointermove", onMove);
        splitter.removeEventListener("pointerup", onUp);
        splitter.removeEventListener("pointercancel", onUp);
        saveState();
        syncMultiGridWebviews(cb, true);
      };

      splitter.addEventListener("pointermove", onMove);
      splitter.addEventListener("pointerup", onUp);
      splitter.addEventListener("pointercancel", onUp);
    });
  });

  syncMultiGridWebviews(cb, true);
}
