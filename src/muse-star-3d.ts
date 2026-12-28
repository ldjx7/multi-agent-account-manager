import { invoke } from "@tauri-apps/api/core";
import { escapeHtml, t, tHtml } from "./i18n";
import type { AccountRecord, GroupChatRecord } from "./types";

export interface StarGroupChat {
  id: string;
  name: string;
  members: Array<{ providerId: string; uuid: string }>;
}

interface StarTopoL0Item {
  code?: string;
  role?: string;
  uuid: string;
  alias?: string;
  email?: string;
}

interface StarTopoMember {
  uuid: string;
  alias?: string;
  email?: string;
}

interface StarTopoGroup {
  id: string;
  name: string;
  manager?: StarTopoMember;
  deputy?: StarTopoMember;
  members?: StarTopoMember[];
}

interface StarTopoEdge {
  layer?: string;
  hostUuid: string;
  hostAlias?: string;
  peerUuid: string;
  peerAlias?: string;
}

export interface MuseStarTopologyPayload {
  totalAccounts?: number;
  l0?: StarTopoL0Item[];
  groups?: StarTopoGroup[];
  edges?: StarTopoEdge[];
  path?: string;
  source?: string;
}

export interface StarNode3D {
  uuid: string;
  alias: string;
  email: string;
  remoteUserId: string;
  avatarUrl: string;
  quotaText: string;
  quotaPercent: number | null;
  authState: string;
  tier: "l0" | "manager" | "deputy" | "member";
  tierLabel: string;
  groupId: string;
  groupTitle: string;
  x: number;
  y: number;
  z: number;
  baseRadius: number;
  color: string;
  degree: number;
  neighbors: Set<string>;
}

interface ProjectedNode {
  node: StarNode3D;
  sx: number;
  sy: number;
  scale: number;
  depth: number;
  r: number;
}

export interface OpenMuseStar3DOptions {
  accounts: AccountRecord[];
  groupChats: StarGroupChat[];
  activeAccountUuid?: string | null;
  focusUserGroup?: boolean;
  onJumpAccount: (uuid: string) => void | Promise<void>;
  onJumpGroup: (groupId: string) => void | Promise<void>;
  onSyncGroups?: () => Promise<void>;
  onClose?: () => void;
}

const GROUP_COLORS = [
  "#8b5cf6",
  "#06b6d4",
  "#ec4899",
  "#3b82f6",
  "#10b981",
  "#f59e0b",
  "#a855f7",
  "#14b8a6",
  "#f43f5e",
  "#6366f1",
  "#22c55e",
  "#eab308",
];

const avatarCache = new Map<string, HTMLImageElement | "failed">();

function getCachedAvatar(url: string): HTMLImageElement | null {
  if (!url) return null;
  const cached = avatarCache.get(url);
  if (cached === "failed") return null;
  if (cached) return cached.complete && cached.naturalWidth > 0 ? cached : null;
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.onload = () => {
    avatarCache.set(url, img);
  };
  img.onerror = () => {
    avatarCache.set(url, "failed");
  };
  img.src = url;
  avatarCache.set(url, img);
  return null;
}

function buildStarNodesAndEdges(
  topo: MuseStarTopologyPayload,
  accounts: AccountRecord[]
): { nodes: StarNode3D[]; edges: StarTopoEdge[]; groups: StarTopoGroup[] } {
  const accMap = new Map<string, AccountRecord>();
  for (const a of accounts) {
    if (a.providerId === "muse") accMap.set(a.uuid, a);
  }

  const nodeMap = new Map<string, StarNode3D>();
  const ensureNode = (
    uuid: string,
    fallbackAlias: string,
    fallbackEmail: string,
    tier: StarNode3D["tier"],
    tierLabel: string,
    groupId: string,
    groupTitle: string,
    x: number,
    y: number,
    z: number,
    color: string
  ): StarNode3D => {
    const existing = nodeMap.get(uuid);
    if (existing) return existing;
    const acc = accMap.get(uuid);
    const n: StarNode3D = {
      uuid,
      alias: (acc?.alias || fallbackAlias || uuid.slice(0, 8)).trim(),
      email: (acc?.accountEmail || fallbackEmail || "").trim(),
      remoteUserId: (acc?.remoteUserId || "").trim(),
      avatarUrl: (acc?.avatarUrl || "").trim(),
      quotaText: (acc?.quotaText || "").trim(),
      quotaPercent: acc?.quotaPercent ?? null,
      authState: acc?.authState || "unknown",
      tier,
      tierLabel,
      groupId,
      groupTitle,
      x,
      y,
      z,
      baseRadius: tier === "l0" ? 27 : tier === "manager" ? 20 : tier === "deputy" ? 17 : 13,
      color,
      degree: 0,
      neighbors: new Set(),
    };
    nodeMap.set(uuid, n);
    return n;
  };

  const l0 = topo.l0 ?? [];
  const l0Count = Math.max(1, l0.length);
  l0.forEach((item, idx) => {
    const angle = (idx / l0Count) * Math.PI * 2 - Math.PI / 2;
    const r = l0Count === 1 ? 0 : 92;
    ensureNode(
      item.uuid,
      item.alias || "",
      item.email || "",
      "l0",
      `${item.code || `C${idx + 1}`} · ${item.role || "总控"}`,
      "L0",
      "星网·L0总控环",
      Math.cos(angle) * r,
      -155,
      Math.sin(angle) * r,
      "#f472b6"
    );
  });

  const groups = topo.groups ?? [];
  const gCount = Math.max(1, groups.length);
  groups.forEach((g, gi) => {
    const baseAngle = (gi / gCount) * Math.PI * 2 - Math.PI / 2;
    const color = GROUP_COLORS[gi % GROUP_COLORS.length];
    const gTitle = `${g.id} · ${g.name}`;

    if (g.manager?.uuid) {
      ensureNode(
        g.manager.uuid,
        g.manager.alias || "",
        g.manager.email || "",
        "manager",
        `${g.id} 主管`,
        g.id,
        gTitle,
        Math.cos(baseAngle) * 215,
        -25,
        Math.sin(baseAngle) * 215,
        color
      );
    }

    if (g.deputy?.uuid) {
      const depAngle = baseAngle + Math.min(0.24, (Math.PI * 2) / (gCount * 3));
      ensureNode(
        g.deputy.uuid,
        g.deputy.alias || "",
        g.deputy.email || "",
        "deputy",
        `${g.id} 副主管`,
        g.id,
        gTitle,
        Math.cos(depAngle) * 255,
        15,
        Math.sin(depAngle) * 255,
        color
      );
    }

    const members = g.members ?? [];
    const sectorSpan = Math.min(0.46, (Math.PI * 2) / Math.max(4, gCount * 1.15));
    members.forEach((m, mi) => {
      if (!m.uuid) return;
      const frac = members.length <= 1 ? 0 : mi / (members.length - 1) - 0.5;
      const ringOffset = mi % 2 === 0 ? 355 : 410;
      const yOffset = 95 + (mi % 3) * 28 - 28;
      const a = baseAngle + frac * sectorSpan;
      ensureNode(
        m.uuid,
        m.alias || "",
        m.email || "",
        "member",
        `${g.id} 组员`,
        g.id,
        gTitle,
        Math.cos(a) * ringOffset,
        yOffset,
        Math.sin(a) * ringOffset,
        color
      );
    });
  });

  const validEdges: StarTopoEdge[] = [];
  for (const e of topo.edges ?? []) {
    const a = nodeMap.get(e.hostUuid);
    const b = nodeMap.get(e.peerUuid);
    if (!a || !b || a.uuid === b.uuid) continue;
    a.neighbors.add(b.uuid);
    b.neighbors.add(a.uuid);
    validEdges.push(e);
  }
  for (const n of nodeMap.values()) {
    n.degree = n.neighbors.size;
  }

  return {
    nodes: Array.from(nodeMap.values()),
    edges: validEdges,
    groups,
  };
}

function findGroupChatForNode(node: StarNode3D, groupChats: StarGroupChat[]): StarGroupChat | null {
  if (node.tier === "l0") {
    return (
      groupChats.find((g) => g.name.includes("L0总控环")) ||
      groupChats.find((g) => g.name.includes("L1主管指挥部")) ||
      null
    );
  }
  const byGroupId = groupChats.find(
    (g) => g.name.startsWith(`星网·${node.groupId}`) || g.name.includes(`${node.groupId}·`)
  );
  if (byGroupId) return byGroupId;
  const byMember = groupChats.find((g) =>
    g.members.some((m) => m.providerId === "muse" && m.uuid === node.uuid)
  );
  return byMember || null;
}

let activeStar3DCleanup: (() => void) | null = null;

export async function openMuseStar3DModal(opts: OpenMuseStar3DOptions): Promise<void> {
  activeStar3DCleanup?.();
  document.getElementById("muse-star-3d-overlay")?.remove();

  const overlay = document.createElement("div");
  overlay.id = "muse-star-3d-overlay";
  overlay.className = "star3d-overlay";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");

  overlay.innerHTML = `
    <div class="star3d-shell">
      <div class="star3d-topbar">
        <div class="star3d-brand">
          <span class="star3d-title">${tHtml("3D 星链组织架构图")}</span>
          <span id="star3d-summary" class="star3d-summary">${tHtml("正在加载星网拓扑...")}</span>
        </div>
        <div class="star3d-controls">
          <select id="star3d-filter-select" class="star3d-select">
            <option value="all">${tHtml("全部星网节点")}</option>
            <option value="backbone">${tHtml("仅看 L0总控 + L1主管")}</option>
          </select>
          <input id="star3d-search-input" class="star3d-input" placeholder="${tHtml("搜索 Muse 名称 / user_id")}" />
          <button id="star3d-pause-btn" class="star3d-icon-btn" type="button" title="${tHtml("暂停/继续自转")}">⏸</button>
          <button id="star3d-reset-btn" class="star3d-icon-btn" type="button" title="${tHtml("重置视角")}">↺</button>
          <button id="star3d-close-btn" class="star3d-icon-btn star3d-close-btn" type="button" title="${tHtml("关闭")}">✕</button>
        </div>
      </div>

      <div class="star3d-main">
        <div class="star3d-canvas-wrap">
          <canvas id="star3d-canvas" class="star3d-canvas"></canvas>
          <div class="star3d-hint">${tHtml("拖动旋转 · 滚轮缩放 · 点击节点查看详情与跳转账号/群聊")}</div>
          <div id="star3d-detail-card" class="star3d-detail-card hidden"></div>
        </div>
        <aside class="star3d-sidebar">
          <div class="star3d-sidebar-head">
            <span>${tHtml("星网成员列表")}</span>
            <span id="star3d-list-count" class="star3d-list-count">0</span>
          </div>
          <div id="star3d-member-list" class="star3d-member-list"></div>
        </aside>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  let destroyed = false;
  let rafId = 0;
  let onWindowMouseMove: ((e: MouseEvent) => void) | null = null;
  let onWindowMouseUp: (() => void) | null = null;
  const cleanup = () => {
    if (destroyed) return;
    destroyed = true;
    if (activeStar3DCleanup === cleanup) activeStar3DCleanup = null;
    if (rafId) cancelAnimationFrame(rafId);
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("resize", resizeCanvas);
    if (onWindowMouseMove) window.removeEventListener("mousemove", onWindowMouseMove);
    if (onWindowMouseUp) window.removeEventListener("mouseup", onWindowMouseUp);
    overlay.remove();
    opts.onClose?.();
  };
  activeStar3DCleanup = cleanup;
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") cleanup();
  };
  window.addEventListener("keydown", onKeyDown);
  overlay.querySelector("#star3d-close-btn")?.addEventListener("click", cleanup);

  let topo: MuseStarTopologyPayload;
  try {
    topo = await invoke<MuseStarTopologyPayload>("get_muse_star_topology");
  } catch (err) {
    const summaryEl = overlay.querySelector("#star3d-summary");
    if (summaryEl) summaryEl.textContent = t("加载拓扑失败：{0}", String(err));
    return;
  }
  if (destroyed) return;

  const { nodes, edges, groups } = buildStarNodesAndEdges(topo, opts.accounts);
  const nodeByUuid = new Map(nodes.map((n) => [n.uuid, n]));

  const filterSelect = overlay.querySelector<HTMLSelectElement>("#star3d-filter-select")!;
  for (const g of groups) {
    const opt = document.createElement("option");
    opt.value = g.id;
    opt.textContent = `${g.id} · ${g.name}`;
    filterSelect.appendChild(opt);
  }

  const summaryEl = overlay.querySelector("#star3d-summary")!;
  summaryEl.textContent = t(
    "共 {0} 个 Muse · {1} 个业务组 · {2} 条互连边",
    String(nodes.length),
    String(groups.length),
    String(edges.length)
  );

  const canvas = overlay.querySelector<HTMLCanvasElement>("#star3d-canvas")!;
  const ctx = canvas.getContext("2d")!;
  const detailCard = overlay.querySelector<HTMLElement>("#star3d-detail-card")!;
  const memberListEl = overlay.querySelector<HTMLElement>("#star3d-member-list")!;
  const listCountEl = overlay.querySelector<HTMLElement>("#star3d-list-count")!;
  const searchInput = overlay.querySelector<HTMLInputElement>("#star3d-search-input")!;
  const pauseBtn = overlay.querySelector<HTMLButtonElement>("#star3d-pause-btn")!;

  let yaw = 0.25;
  let pitch = 0.28;
  let zoom = 1.0;
  let autoRotate = true;
  let filterMode = "all";
  let searchQuery = "";
  let selectedUuid: string | null = opts.activeAccountUuid && nodeByUuid.has(opts.activeAccountUuid)
    ? opts.activeAccountUuid
    : nodes.find((n) => n.tier === "l0")?.uuid ?? nodes[0]?.uuid ?? null;
  if (opts.focusUserGroup && selectedUuid) {
    const selNode = nodeByUuid.get(selectedUuid);
    if (selNode && selNode.groupId && selNode.groupId !== "L0") {
      filterMode = selNode.groupId;
      filterSelect.value = filterMode;
    }
  }
  let hoveredUuid: string | null = null;
  let lastProjected: ProjectedNode[] = [];

  const stars = Array.from({ length: 130 }, () => ({
    x: Math.random(),
    y: Math.random(),
    r: Math.random() * 1.6 + 0.4,
    a: Math.random() * 0.65 + 0.2,
    phase: Math.random() * Math.PI * 2,
  }));

  const getFilteredNodes = (): StarNode3D[] => {
    const q = searchQuery.trim().toLowerCase();
    return nodes.filter((n) => {
      if (filterMode === "backbone" && n.tier === "member") return false;
      if (filterMode !== "all" && filterMode !== "backbone" && n.groupId !== filterMode && n.tier !== "l0") {
        return false;
      }
      if (!q) return true;
      return (
        n.alias.toLowerCase().includes(q) ||
        n.email.toLowerCase().includes(q) ||
        n.remoteUserId.toLowerCase().includes(q) ||
        n.tierLabel.toLowerCase().includes(q)
      );
    });
  };

  const renderDetailCard = () => {
    const node = selectedUuid ? nodeByUuid.get(selectedUuid) : undefined;
    if (!node) {
      detailCard.classList.add("hidden");
      detailCard.innerHTML = "";
      return;
    }
    const matchedGroup = findGroupChatForNode(node, opts.groupChats);
    const uidLine = node.remoteUserId
      ? `<div class="star3d-detail-meta">user_id: ${escapeHtml(node.remoteUserId)}</div>`
      : "";
    const emailLine = node.email
      ? `<div class="star3d-detail-meta">${escapeHtml(node.email)}</div>`
      : "";
    const quotaLine = node.quotaText
      ? `<div class="star3d-detail-meta">${tHtml("额度：{0}", escapeHtml(node.quotaText))}</div>`
      : "";
    detailCard.classList.remove("hidden");
    detailCard.innerHTML = `
      <div class="star3d-detail-head">
        <div class="star3d-detail-avatar">
          ${
            node.avatarUrl
              ? `<img src="${escapeHtml(node.avatarUrl)}" alt="" />`
              : `<span>${escapeHtml(Array.from(node.alias)[0] || "M")}</span>`
          }
        </div>
        <div class="star3d-detail-info">
          <div class="star3d-detail-name">${escapeHtml(node.alias)}</div>
          <div class="star3d-detail-role">${escapeHtml(node.tierLabel)} · ${escapeHtml(node.groupTitle)}</div>
          ${uidLine}
          ${emailLine}
          ${quotaLine}
          <div class="star3d-detail-meta">${tHtml("已连接 {0} 个节点", String(node.degree))}</div>
        </div>
      </div>
      <div class="star3d-detail-actions">
        <button id="star3d-jump-account-btn" class="btn primary" type="button">${tHtml("跳转到该账号")}</button>
        ${
          matchedGroup
            ? `<button id="star3d-jump-group-btn" class="btn" type="button">${tHtml("进入群聊：{0}", escapeHtml(matchedGroup.name))}</button>`
            : `<button id="star3d-sync-jump-group-btn" class="btn" type="button">${tHtml("同步星网群聊并进入")}</button>`
        }
      </div>
    `;
    detailCard.querySelector("#star3d-jump-account-btn")?.addEventListener("click", async () => {
      cleanup();
      await opts.onJumpAccount(node.uuid);
    });
    detailCard.querySelector("#star3d-jump-group-btn")?.addEventListener("click", async () => {
      if (!matchedGroup) return;
      cleanup();
      await opts.onJumpGroup(matchedGroup.id);
    });
    detailCard.querySelector("#star3d-sync-jump-group-btn")?.addEventListener("click", async () => {
      if (opts.onSyncGroups) {
        await opts.onSyncGroups();
      }
      cleanup();
    });
  };

  const renderSidebarList = () => {
    const visible = getFilteredNodes();
    listCountEl.textContent = String(visible.length);
    memberListEl.innerHTML = visible
      .slice(0, 140)
      .map((n) => {
        const active = n.uuid === selectedUuid ? "is-active" : "";
        const grp = findGroupChatForNode(n, opts.groupChats);
        return `
          <div class="star3d-member-row ${active}" data-star3d-uuid="${escapeHtml(n.uuid)}">
            <div class="star3d-member-avatar">
              ${
                n.avatarUrl
                  ? `<img src="${escapeHtml(n.avatarUrl)}" alt="" />`
                  : `<span>${escapeHtml(Array.from(n.alias)[0] || "M")}</span>`
              }
            </div>
            <div class="star3d-member-meta">
              <div class="star3d-member-name">${escapeHtml(n.alias)}</div>
              <div class="star3d-member-sub">${escapeHtml(n.tierLabel)}${n.quotaText ? ` · ${escapeHtml(n.quotaText)}` : ""}</div>
            </div>
            <div class="star3d-member-btns">
              <button class="mini-btn" data-star3d-go-acc="${escapeHtml(n.uuid)}" type="button">${tHtml("账号")}</button>
              ${
                grp
                  ? `<button class="mini-btn" data-star3d-go-grp="${escapeHtml(grp.id)}" type="button">${tHtml("群聊")}</button>`
                  : ""
              }
            </div>
          </div>
        `;
      })
      .join("");

    memberListEl.querySelectorAll<HTMLElement>("[data-star3d-uuid]").forEach((row) => {
      row.addEventListener("click", (ev) => {
        const target = ev.target as HTMLElement | null;
        if (target?.closest("button")) return;
        const uid = row.dataset.star3dUuid || "";
        if (!uid) return;
        selectedUuid = uid;
        renderDetailCard();
        renderSidebarList();
      });
    });
    memberListEl.querySelectorAll<HTMLElement>("[data-star3d-go-acc]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const uid = btn.dataset.star3dGoAcc || "";
        if (!uid) return;
        cleanup();
        await opts.onJumpAccount(uid);
      });
    });
    memberListEl.querySelectorAll<HTMLElement>("[data-star3d-go-grp]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const gid = btn.dataset.star3dGoGrp || "";
        if (!gid) return;
        cleanup();
        await opts.onJumpGroup(gid);
      });
    });
  };

  function resizeCanvas() {
    const wrap = canvas.parentElement;
    if (!wrap) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(320, wrap.clientWidth);
    const h = Math.max(320, wrap.clientHeight);
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resizeCanvas();
  window.addEventListener("resize", resizeCanvas);

  let dragging = false;
  let dragMoved = false;
  let lastX = 0;
  let lastY = 0;

  canvas.addEventListener("mousedown", (e) => {
    dragging = true;
    dragMoved = false;
    lastX = e.clientX;
    lastY = e.clientY;
  });
  onWindowMouseMove = (e: MouseEvent) => {
    if (!dragging || destroyed) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) dragMoved = true;
    yaw += dx * 0.0065;
    pitch = Math.max(-1.15, Math.min(1.15, pitch + dy * 0.0055));
    lastX = e.clientX;
    lastY = e.clientY;
  };
  onWindowMouseUp = () => {
    dragging = false;
  };
  window.addEventListener("mousemove", onWindowMouseMove);
  window.addEventListener("mouseup", onWindowMouseUp);
  canvas.addEventListener("mousemove", (e) => {
    if (dragging) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    let hit: string | null = null;
    for (let i = lastProjected.length - 1; i >= 0; i--) {
      const p = lastProjected[i];
      const dx = mx - p.sx;
      const dy = my - p.sy;
      if (dx * dx + dy * dy <= (p.r + 6) * (p.r + 6)) {
        hit = p.node.uuid;
        break;
      }
    }
    hoveredUuid = hit;
    canvas.style.cursor = hit ? "pointer" : "grab";
  });
  canvas.addEventListener("click", (e) => {
    if (dragMoved) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    let hit: string | null = null;
    for (let i = lastProjected.length - 1; i >= 0; i--) {
      const p = lastProjected[i];
      const dx = mx - p.sx;
      const dy = my - p.sy;
      if (dx * dx + dy * dy <= (p.r + 6) * (p.r + 6)) {
        hit = p.node.uuid;
        break;
      }
    }
    if (hit) {
      selectedUuid = hit;
      renderDetailCard();
      renderSidebarList();
    }
  });
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const factor = e.deltaY > 0 ? 0.92 : 1.08;
      zoom = Math.max(0.45, Math.min(2.6, zoom * factor));
    },
    { passive: false }
  );

  pauseBtn.addEventListener("click", () => {
    autoRotate = !autoRotate;
    pauseBtn.textContent = autoRotate ? "⏸" : "▶";
  });
  overlay.querySelector("#star3d-reset-btn")?.addEventListener("click", () => {
    yaw = 0.25;
    pitch = 0.28;
    zoom = 1.0;
  });
  filterSelect.addEventListener("change", () => {
    filterMode = filterSelect.value || "all";
    renderSidebarList();
  });
  searchInput.addEventListener("input", () => {
    searchQuery = searchInput.value || "";
    renderSidebarList();
  });

  renderDetailCard();
  renderSidebarList();

  const drawFrame = (ts: number) => {
    if (destroyed) return;
    if (autoRotate && !dragging) {
      yaw += 0.0018;
    }

    const wrap = canvas.parentElement;
    const w = wrap ? wrap.clientWidth : 800;
    const h = wrap ? wrap.clientHeight : 600;
    const cx = w / 2;
    const cy = h / 2 + 16;

    // Cosmic background
    const bgGrad = ctx.createRadialGradient(cx, cy - 40, 40, cx, cy, Math.max(w, h) * 0.78);
    bgGrad.addColorStop(0, "#1c1338");
    bgGrad.addColorStop(0.55, "#0d0b1a");
    bgGrad.addColorStop(1, "#06050d");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // Twinkling stars
    for (const st of stars) {
      const alpha = st.a * (0.65 + 0.35 * Math.sin(ts * 0.002 + st.phase));
      ctx.fillStyle = `rgba(226, 232, 255, ${alpha.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(st.x * w, st.y * h, st.r, 0, Math.PI * 2);
      ctx.fill();
    }

    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const cosX = Math.cos(pitch);
    const sinX = Math.sin(pitch);
    const fov = 720 * zoom;

    const project = (x: number, y: number, z: number) => {
      const x1 = x * cosY - z * sinY;
      const z1 = x * sinY + z * cosY;
      const y2 = y * cosX - z1 * sinX;
      const z2 = y * sinX + z1 * cosX;
      const denom = Math.max(180, 740 + z2);
      const scale = fov / denom;
      return { sx: cx + x1 * scale, sy: cy + y2 * scale, scale, depth: z2 };
    };

    // Draw subtle orbital rings
    for (const ring of [
      { r: 92, y: -155, col: "rgba(244, 114, 182, 0.16)" },
      { r: 225, y: -15, col: "rgba(139, 92, 246, 0.14)" },
      { r: 380, y: 95, col: "rgba(56, 189, 248, 0.10)" },
    ]) {
      ctx.strokeStyle = ring.col;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i <= 64; i++) {
        const a = (i / 64) * Math.PI * 2;
        const p = project(Math.cos(a) * ring.r, ring.y, Math.sin(a) * ring.r);
        if (i === 0) ctx.moveTo(p.sx, p.sy);
        else ctx.lineTo(p.sx, p.sy);
      }
      ctx.stroke();
    }

    const visibleNodes = getFilteredNodes();
    const visibleSet = new Set(visibleNodes.map((n) => n.uuid));
    const projMap = new Map<string, ProjectedNode>();
    const projected: ProjectedNode[] = [];
    for (const n of visibleNodes) {
      const p = project(n.x, n.y, n.z);
      const item: ProjectedNode = {
        node: n,
        sx: p.sx,
        sy: p.sy,
        scale: p.scale,
        depth: p.depth,
        r: Math.max(7, n.baseRadius * p.scale),
      };
      projMap.set(n.uuid, item);
      projected.push(item);
    }

    const focusUuid = hoveredUuid || selectedUuid;

    // Draw edges
    for (const e of edges) {
      if (!visibleSet.has(e.hostUuid) || !visibleSet.has(e.peerUuid)) continue;
      const a = projMap.get(e.hostUuid);
      const b = projMap.get(e.peerUuid);
      if (!a || !b) continue;
      const isFocused = focusUuid && (e.hostUuid === focusUuid || e.peerUuid === focusUuid);
      const isBackbone = (e.layer || "").includes("L0");
      if (focusUuid && !isFocused && !isBackbone) {
        ctx.strokeStyle = "rgba(139, 92, 246, 0.06)";
        ctx.lineWidth = 0.6;
      } else if (isFocused) {
        ctx.strokeStyle = "rgba(56, 189, 248, 0.72)";
        ctx.lineWidth = 1.8;
      } else if (isBackbone) {
        ctx.strokeStyle = "rgba(232, 121, 249, 0.34)";
        ctx.lineWidth = 1.25;
      } else {
        ctx.strokeStyle = "rgba(167, 139, 250, 0.16)";
        ctx.lineWidth = 0.8;
      }
      ctx.beginPath();
      ctx.moveTo(a.sx, a.sy);
      ctx.lineTo(b.sx, b.sy);
      ctx.stroke();
    }

    // Painter's algorithm back-to-front
    projected.sort((a, b) => b.depth - a.depth);
    lastProjected = projected;

    const focusNode = focusUuid ? nodeByUuid.get(focusUuid) : null;
    for (const item of projected) {
      const { node, sx, sy, r } = item;
      const isSelected = node.uuid === selectedUuid;
      const isNeighbor = Boolean(focusNode && focusNode.neighbors.has(node.uuid));
      const dimmed = Boolean(focusNode && !isSelected && !isNeighbor && node.tier === "member");

      ctx.save();
      if (dimmed) ctx.globalAlpha = 0.35;

      // Halo for L0 / selected
      if (isSelected || node.tier === "l0") {
        ctx.strokeStyle = isSelected ? "#38bdf8" : "rgba(244, 114, 182, 0.75)";
        ctx.lineWidth = isSelected ? 2.6 : 1.8;
        ctx.beginPath();
        ctx.ellipse(sx, sy, r + 6, (r + 6) * 0.62, -0.18, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Node circle + avatar
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fillStyle = "#1e1b3a";
      ctx.fill();
      ctx.lineWidth = isSelected ? 2.5 : 1.6;
      ctx.strokeStyle = isSelected ? "#38bdf8" : node.color;
      ctx.stroke();

      const img = getCachedAvatar(node.avatarUrl);
      if (img) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(2, r - 1.5), 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(img, sx - r, sy - r, r * 2, r * 2);
        ctx.restore();
      } else {
        ctx.fillStyle = "#f8fafc";
        ctx.font = `600 ${Math.max(10, Math.round(r * 0.85))}px system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(Array.from(node.alias)[0] || "M", sx, sy);
      }

      // Label pill (always for L0/manager/selected/hovered/neighbor, or when zoomed in)
      if (
        node.tier !== "member" ||
        isSelected ||
        isNeighbor ||
        item.scale > 0.92 ||
        filterMode !== "all" ||
        searchQuery.trim().length > 0
      ) {
        const label = node.alias;
        const sub = node.tier === "l0" || isSelected ? node.tierLabel : node.quotaText;
        ctx.font = `600 ${node.tier === "l0" ? 12 : 11}px system-ui, sans-serif`;
        const w1 = ctx.measureText(label).width;
        ctx.font = `400 10px system-ui, sans-serif`;
        const w2 = sub ? ctx.measureText(sub).width : 0;
        const boxW = Math.max(w1, w2) + 14;
        const boxH = sub ? 32 : 20;
        const bx = sx - boxW / 2;
        const by = sy + r + 5;

        ctx.fillStyle = isSelected ? "rgba(15, 23, 42, 0.92)" : "rgba(15, 12, 32, 0.78)";
        ctx.strokeStyle = isSelected ? "rgba(56, 189, 248, 0.75)" : "rgba(255, 255, 255, 0.14)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(bx, by, boxW, boxH, 7);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = "#f8fafc";
        ctx.font = `600 ${node.tier === "l0" ? 12 : 11}px system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        ctx.fillText(label, sx, by + 4);
        if (sub) {
          ctx.fillStyle = "rgba(203, 213, 225, 0.85)";
          ctx.font = `400 10px system-ui, sans-serif`;
          ctx.fillText(sub, sx, by + 18);
        }
      }

      ctx.restore();
    }

    rafId = requestAnimationFrame(drawFrame);
  };

  rafId = requestAnimationFrame(drawFrame);
}

export interface SubnetTaskItem {
  title: string;
  detail: string;
  timeMs: number;
  source: "card" | "message";
}

export interface SubnetMemberTasks {
  approval: SubnetTaskItem[];
  inProgress: SubnetTaskItem[];
  todo: SubnetTaskItem[];
  done: SubnetTaskItem[];
}

export interface OpenGroupSubnet3DOptions {
  group: GroupChatRecord;
  accounts: AccountRecord[];
  onJumpAccount: (providerId: string, uuid: string) => void | Promise<void>;
  onClose?: () => void;
}

interface SubnetNode3D {
  key: string;
  providerId: string;
  uuid: string;
  alias: string;
  email: string;
  remoteUserId: string;
  avatarUrl: string;
  quotaText: string;
  duty: string;
  workNote: string;
  isCommander: boolean;
  isDeputy: boolean;
  tasks: SubnetMemberTasks;
  x: number;
  y: number;
  z: number;
  baseRadius: number;
  color: string;
  neighbors: Set<string>;
}

function summarizeTaskText(raw: string, maxLen = 46): string {
  const clean = String(raw || "").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  return clean.length > maxLen ? `${clean.slice(0, maxLen)}…` : clean;
}

function formatShortTime(ms: number): string {
  if (!ms || ms <= 0) return "";
  try {
    const d = new Date(ms);
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    return `${hh}:${mm}`;
  } catch {
    return "";
  }
}

function buildSubnetMemberTasks(group: GroupChatRecord): Map<string, SubnetMemberTasks> {
  const map = new Map<string, SubnetMemberTasks>();
  const ensure = (key: string): SubnetMemberTasks => {
    let cur = map.get(key);
    if (!cur) {
      cur = { approval: [], inProgress: [], todo: [], done: [] };
      map.set(key, cur);
    }
    return cur;
  };
  for (const m of group.members) {
    ensure(`${m.providerId}::${m.uuid}`);
  }

  for (const card of group.taskCards ?? []) {
    if (!card.currentOwner) continue;
    const key = `${card.currentOwner.providerId}::${card.currentOwner.uuid}`;
    const bucket = ensure(key);
    const item: SubnetTaskItem = {
      title: summarizeTaskText(card.title || card.stepLabel || "群任务"),
      detail: summarizeTaskText(card.lastError || card.stepLabel || "", 60),
      timeMs: card.updatedAtMs || card.createdAtMs || 0,
      source: "card",
    };
    if (card.status === "blocked") bucket.approval.push(item);
    else if (card.status === "in_progress") bucket.inProgress.push(item);
    else if (card.status === "todo") bucket.todo.push(item);
    else if (card.status === "done") bucket.done.push(item);
  }

  for (const msg of group.messages ?? []) {
    if (msg.role === "user" || !msg.sender) continue;
    const key = `${msg.sender.providerId}::${msg.sender.uuid}`;
    const bucket = ensure(key);
    const label =
      msg.pendingApproval?.summary ||
      msg.stageLabel ||
      summarizeTaskText(msg.content) ||
      (msg.status === "waiting_approval" ? "等待人工审批" : "群聊协作任务");
    const item: SubnetTaskItem = {
      title: summarizeTaskText(label),
      detail: summarizeTaskText(msg.error || msg.content || "", 60),
      timeMs: msg.createdAtMs || 0,
      source: "message",
    };
    if (msg.status === "waiting_approval" || msg.pendingApproval) {
      bucket.approval.push(item);
    } else if (msg.status === "sending" || msg.status === "streaming") {
      bucket.inProgress.push(item);
    } else if (msg.status === "queued") {
      bucket.todo.push(item);
    } else if (msg.status === "done") {
      bucket.done.push(item);
    }
  }

  for (const b of map.values()) {
    b.approval.sort((a, c) => c.timeMs - a.timeMs);
    b.inProgress.sort((a, c) => c.timeMs - a.timeMs);
    b.todo.sort((a, c) => c.timeMs - a.timeMs);
    b.done.sort((a, c) => c.timeMs - a.timeMs);
  }
  return map;
}

export async function openGroupSubnet3DModal(opts: OpenGroupSubnet3DOptions): Promise<void> {
  activeStar3DCleanup?.();
  document.getElementById("muse-star-3d-overlay")?.remove();

  const { group, accounts } = opts;
  const accMap = new Map<string, AccountRecord>();
  for (const a of accounts) {
    accMap.set(`${a.providerId}::${a.uuid}`, a);
  }
  const roleMap = new Map<string, { role: string; workNote: string }>();
  for (const r of group.memberRoles ?? []) {
    roleMap.set(`${r.member.providerId}::${r.member.uuid}`, {
      role: (r.role || "").trim(),
      workNote: (r.workNote || "").trim(),
    });
  }
  const tasksMap = buildSubnetMemberTasks(group);

  const commanderKey = group.commander
    ? `${group.commander.providerId}::${group.commander.uuid}`
    : group.members[0]
      ? `${group.members[0].providerId}::${group.members[0].uuid}`
      : "";

  const rawMembers = group.members.map((m) => {
    const key = `${m.providerId}::${m.uuid}`;
    const acc = accMap.get(key);
    const r = roleMap.get(key);
    const duty = r?.role || (key === commanderKey ? "主管 / 指挥官" : "成员");
    const isCommander = key === commanderKey;
    const isDeputy = !isCommander && /副主管|热备|调度/.test(duty);
    return {
      key,
      providerId: m.providerId,
      uuid: m.uuid,
      alias: (acc?.alias || m.uuid.slice(0, 8)).trim(),
      email: (acc?.accountEmail || "").trim(),
      remoteUserId: (acc?.remoteUserId || "").trim(),
      avatarUrl: (acc?.avatarUrl || "").trim(),
      quotaText: (acc?.quotaText || "").trim(),
      duty,
      workNote: r?.workNote || "",
      isCommander,
      isDeputy,
      tasks: tasksMap.get(key) || { approval: [], inProgress: [], todo: [], done: [] },
    };
  });

  const others = rawMembers.filter((m) => !m.isCommander && !m.isDeputy);
  const deputies = rawMembers.filter((m) => m.isDeputy);

  const nodes: SubnetNode3D[] = [];
  for (const m of rawMembers) {
    let x = 0;
    let y = 0;
    let z = 0;
    let baseRadius = 18;
    let color = "#8b5cf6";
    if (m.isCommander) {
      x = 0;
      y = -110;
      z = 0;
      baseRadius = 28;
      color = "#f472b6";
    } else if (m.isDeputy) {
      const idx = deputies.findIndex((d) => d.key === m.key);
      const a = (idx / Math.max(1, deputies.length)) * Math.PI * 2 - Math.PI / 3;
      x = Math.cos(a) * 145;
      y = -20;
      z = Math.sin(a) * 145;
      baseRadius = 22;
      color = "#06b6d4";
    } else {
      const idx = others.findIndex((o) => o.key === m.key);
      const a = (idx / Math.max(1, others.length)) * Math.PI * 2 - Math.PI / 2;
      const r = others.length > 10 ? (idx % 2 === 0 ? 230 : 285) : 235;
      x = Math.cos(a) * r;
      y = 60 + (idx % 3) * 18 - 18;
      z = Math.sin(a) * r;
      baseRadius = 17;
      color = GROUP_COLORS[idx % GROUP_COLORS.length];
    }
    nodes.push({
      ...m,
      x,
      y,
      z,
      baseRadius,
      color,
      neighbors: new Set(),
    });
  }

  const nodeByKey = new Map(nodes.map((n) => [n.key, n]));
  const edges: Array<{ a: string; b: string; primary: boolean }> = [];
  const seenEdge = new Set<string>();
  const addEdge = (a: string, b: string, primary: boolean) => {
    if (a === b || !nodeByKey.has(a) || !nodeByKey.has(b)) return;
    const ek = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (seenEdge.has(ek)) return;
    seenEdge.add(ek);
    nodeByKey.get(a)!.neighbors.add(b);
    nodeByKey.get(b)!.neighbors.add(a);
    edges.push({ a, b, primary });
  };

  // Try official topology edges inside this subnet; also ensure commander links + intra-group mesh
  try {
    const topo = await invoke<MuseStarTopologyPayload>("get_muse_star_topology");
    for (const e of topo.edges ?? []) {
      addEdge(`muse::${e.hostUuid}`, `muse::${e.peerUuid}`, (e.layer || "").includes("L0"));
    }
  } catch {
    // Fallback to structural group edges below
  }
  if (commanderKey && nodeByKey.has(commanderKey)) {
    for (const n of nodes) {
      if (n.key !== commanderKey) addEdge(commanderKey, n.key, true);
    }
  }
  if (nodes.length <= 16) {
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        addEdge(nodes[i].key, nodes[j].key, false);
      }
    }
  }

  let totalApproval = 0;
  let totalInProgress = 0;
  let totalTodo = 0;
  let totalDone = 0;
  for (const n of nodes) {
    totalApproval += n.tasks.approval.length;
    totalInProgress += n.tasks.inProgress.length;
    totalTodo += n.tasks.todo.length;
    totalDone += n.tasks.done.length;
  }

  const overlay = document.createElement("div");
  overlay.id = "muse-star-3d-overlay";
  overlay.className = "star3d-overlay";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");

  overlay.innerHTML = `
    <div class="star3d-shell">
      <div class="star3d-topbar">
        <div class="star3d-brand">
          <span class="star3d-title">${tHtml("子网 3D 关系与任务看板 · {0}", escapeHtml(group.name))}</span>
          <span class="star3d-summary">
            <span class="star3d-pill is-approval">${tHtml("需审批 {0}", String(totalApproval))}</span>
            <span class="star3d-pill is-progress">${tHtml("正办 {0}", String(totalInProgress))}</span>
            <span class="star3d-pill is-todo">${tHtml("待办 {0}", String(totalTodo))}</span>
            <span class="star3d-pill is-done">${tHtml("已办 {0}", String(totalDone))}</span>
          </span>
        </div>
        <div class="star3d-controls">
          <select id="star3d-filter-select" class="star3d-select">
            <option value="all">${tHtml("全部成员 ({0})", String(nodes.length))}</option>
            <option value="approval">${tHtml("仅看需审批")}</option>
            <option value="inProgress">${tHtml("仅看正办")}</option>
            <option value="todo">${tHtml("仅看待办")}</option>
            <option value="done">${tHtml("仅看已办")}</option>
          </select>
          <input id="star3d-search-input" class="star3d-input" placeholder="${tHtml("搜索成员 / 职责 / user_id")}" />
          <button id="star3d-pause-btn" class="star3d-icon-btn" type="button" title="${tHtml("暂停/继续自转")}">⏸</button>
          <button id="star3d-reset-btn" class="star3d-icon-btn" type="button" title="${tHtml("重置视角")}">↺</button>
          <button id="star3d-close-btn" class="star3d-icon-btn star3d-close-btn" type="button" title="${tHtml("关闭")}">✕</button>
        </div>
      </div>

      <div class="star3d-main">
        <div class="star3d-canvas-wrap">
          <canvas id="star3d-canvas" class="star3d-canvas"></canvas>
          <div class="star3d-hint">${tHtml("拖动旋转 · 滚轮缩放 · 点击节点查看职责与已办/待办/正办/需审批任务")}</div>
          <div id="star3d-detail-card" class="star3d-detail-card star3d-subnet-detail hidden"></div>
        </div>
        <aside class="star3d-sidebar star3d-subnet-sidebar">
          <div class="star3d-sidebar-head">
            <span>${tHtml("成员职责与任务状态")}</span>
            <span id="star3d-list-count" class="star3d-list-count">${nodes.length}</span>
          </div>
          <div id="star3d-member-list" class="star3d-member-list"></div>
        </aside>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  let destroyed = false;
  let rafId = 0;
  let onWindowMouseMove: ((e: MouseEvent) => void) | null = null;
  let onWindowMouseUp: (() => void) | null = null;
  const cleanup = () => {
    if (destroyed) return;
    destroyed = true;
    if (activeStar3DCleanup === cleanup) activeStar3DCleanup = null;
    if (rafId) cancelAnimationFrame(rafId);
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("resize", resizeCanvas);
    if (onWindowMouseMove) window.removeEventListener("mousemove", onWindowMouseMove);
    if (onWindowMouseUp) window.removeEventListener("mouseup", onWindowMouseUp);
    overlay.remove();
    opts.onClose?.();
  };
  activeStar3DCleanup = cleanup;
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") cleanup();
  };
  window.addEventListener("keydown", onKeyDown);
  overlay.querySelector("#star3d-close-btn")?.addEventListener("click", cleanup);

  const canvas = overlay.querySelector<HTMLCanvasElement>("#star3d-canvas")!;
  const ctx = canvas.getContext("2d")!;
  const detailCard = overlay.querySelector<HTMLElement>("#star3d-detail-card")!;
  const memberListEl = overlay.querySelector<HTMLElement>("#star3d-member-list")!;
  const listCountEl = overlay.querySelector<HTMLElement>("#star3d-list-count")!;
  const filterSelect = overlay.querySelector<HTMLSelectElement>("#star3d-filter-select")!;
  const searchInput = overlay.querySelector<HTMLInputElement>("#star3d-search-input")!;
  const pauseBtn = overlay.querySelector<HTMLButtonElement>("#star3d-pause-btn")!;

  let yaw = 0.25;
  let pitch = 0.26;
  let zoom = 1.05;
  let autoRotate = true;
  let filterMode = "all";
  let searchQuery = "";
  let selectedKey: string | null = commanderKey || nodes[0]?.key || null;
  let activeTaskTab: "approval" | "inProgress" | "todo" | "done" =
    totalApproval > 0 ? "approval" : totalInProgress > 0 ? "inProgress" : totalTodo > 0 ? "todo" : "done";
  let hoveredKey: string | null = null;
  let lastProjected: Array<{ node: SubnetNode3D; sx: number; sy: number; scale: number; depth: number; r: number }> = [];

  const stars = Array.from({ length: 110 }, () => ({
    x: Math.random(),
    y: Math.random(),
    r: Math.random() * 1.5 + 0.4,
    a: Math.random() * 0.6 + 0.2,
    phase: Math.random() * Math.PI * 2,
  }));

  const getFilteredNodes = (): SubnetNode3D[] => {
    const q = searchQuery.trim().toLowerCase();
    return nodes.filter((n) => {
      if (filterMode === "approval" && n.tasks.approval.length === 0) return false;
      if (filterMode === "inProgress" && n.tasks.inProgress.length === 0) return false;
      if (filterMode === "todo" && n.tasks.todo.length === 0) return false;
      if (filterMode === "done" && n.tasks.done.length === 0) return false;
      if (!q) return true;
      return (
        n.alias.toLowerCase().includes(q) ||
        n.duty.toLowerCase().includes(q) ||
        n.remoteUserId.toLowerCase().includes(q) ||
        n.email.toLowerCase().includes(q)
      );
    });
  };

  const renderDetailCard = () => {
    const node = selectedKey ? nodeByKey.get(selectedKey) : undefined;
    if (!node) {
      detailCard.classList.add("hidden");
      detailCard.innerHTML = "";
      return;
    }
    const items = node.tasks[activeTaskTab];
    detailCard.classList.remove("hidden");
    detailCard.innerHTML = `
      <div class="star3d-detail-head">
        <div class="star3d-detail-avatar">
          ${
            node.avatarUrl
              ? `<img src="${escapeHtml(node.avatarUrl)}" alt="" />`
              : `<span>${escapeHtml(Array.from(node.alias)[0] || "M")}</span>`
          }
        </div>
        <div class="star3d-detail-info">
          <div class="star3d-detail-name">${escapeHtml(node.alias)}</div>
          <div class="star3d-detail-role">${tHtml("职责：{0}", escapeHtml(node.duty))}</div>
          ${node.workNote ? `<div class="star3d-detail-meta">${tHtml("备忘：{0}", escapeHtml(node.workNote))}</div>` : ""}
          ${node.remoteUserId ? `<div class="star3d-detail-meta">user_id: ${escapeHtml(node.remoteUserId)}</div>` : ""}
        </div>
      </div>

      <div class="star3d-task-tabs">
        <button class="star3d-tab-btn is-approval ${activeTaskTab === "approval" ? "active" : ""}" data-subnet-tab="approval" type="button">${tHtml("需审批 ({0})", String(node.tasks.approval.length))}</button>
        <button class="star3d-tab-btn is-progress ${activeTaskTab === "inProgress" ? "active" : ""}" data-subnet-tab="inProgress" type="button">${tHtml("正办 ({0})", String(node.tasks.inProgress.length))}</button>
        <button class="star3d-tab-btn is-todo ${activeTaskTab === "todo" ? "active" : ""}" data-subnet-tab="todo" type="button">${tHtml("待办 ({0})", String(node.tasks.todo.length))}</button>
        <button class="star3d-tab-btn is-done ${activeTaskTab === "done" ? "active" : ""}" data-subnet-tab="done" type="button">${tHtml("已办 ({0})", String(node.tasks.done.length))}</button>
      </div>

      <div class="star3d-task-list">
        ${
          items.length === 0
            ? `<div class="star3d-task-empty">${tHtml("当前分类暂无任务记录")}</div>`
            : items
                .slice(0, 8)
                .map(
                  (it) => `<div class="star3d-task-item">
                    <div class="star3d-task-item-top">
                      <span class="star3d-task-item-title">${escapeHtml(it.title)}</span>
                      <span class="star3d-task-item-time">${escapeHtml(formatShortTime(it.timeMs))}</span>
                    </div>
                    ${it.detail && it.detail !== it.title ? `<div class="star3d-task-item-sub">${escapeHtml(it.detail)}</div>` : ""}
                  </div>`
                )
                .join("")
        }
      </div>

      <div class="star3d-detail-actions">
        <button id="star3d-jump-account-btn" class="btn primary" type="button">${tHtml("跳转到该账号")}</button>
        <button id="star3d-back-group-btn" class="btn" type="button">${tHtml("返回本群聊")}</button>
      </div>
    `;

    detailCard.querySelectorAll<HTMLElement>("[data-subnet-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tab = btn.dataset.subnetTab;
        if (tab === "approval" || tab === "inProgress" || tab === "todo" || tab === "done") {
          activeTaskTab = tab;
          renderDetailCard();
        }
      });
    });
    detailCard.querySelector("#star3d-jump-account-btn")?.addEventListener("click", async () => {
      cleanup();
      await opts.onJumpAccount(node.providerId, node.uuid);
    });
    detailCard.querySelector("#star3d-back-group-btn")?.addEventListener("click", () => {
      cleanup();
    });
  };

  const renderSidebarList = () => {
    const visible = getFilteredNodes();
    listCountEl.textContent = String(visible.length);
    memberListEl.innerHTML = visible
      .map((n) => {
        const active = n.key === selectedKey ? "is-active" : "";
        return `
          <div class="star3d-member-row star3d-subnet-row ${active}" data-subnet-key="${escapeHtml(n.key)}">
            <div class="star3d-member-avatar">
              ${
                n.avatarUrl
                  ? `<img src="${escapeHtml(n.avatarUrl)}" alt="" />`
                  : `<span>${escapeHtml(Array.from(n.alias)[0] || "M")}</span>`
              }
            </div>
            <div class="star3d-member-meta">
              <div class="star3d-member-name">${escapeHtml(n.alias)}</div>
              <div class="star3d-member-sub">${escapeHtml(n.duty)}</div>
              <div class="star3d-mini-pills">
                <span class="star3d-pill is-approval">${tHtml("审 {0}", String(n.tasks.approval.length))}</span>
                <span class="star3d-pill is-progress">${tHtml("办 {0}", String(n.tasks.inProgress.length))}</span>
                <span class="star3d-pill is-todo">${tHtml("待 {0}", String(n.tasks.todo.length))}</span>
                <span class="star3d-pill is-done">${tHtml("完 {0}", String(n.tasks.done.length))}</span>
              </div>
            </div>
            <button class="mini-btn" data-subnet-go="${escapeHtml(n.key)}" type="button">${tHtml("账号")}</button>
          </div>
        `;
      })
      .join("");

    memberListEl.querySelectorAll<HTMLElement>("[data-subnet-key]").forEach((row) => {
      row.addEventListener("click", (ev) => {
        if ((ev.target as HTMLElement | null)?.closest("button")) return;
        const k = row.dataset.subnetKey || "";
        if (!k) return;
        selectedKey = k;
        renderDetailCard();
        renderSidebarList();
      });
    });
    memberListEl.querySelectorAll<HTMLElement>("[data-subnet-go]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const k = btn.dataset.subnetGo || "";
        const n = nodeByKey.get(k);
        if (!n) return;
        cleanup();
        await opts.onJumpAccount(n.providerId, n.uuid);
      });
    });
  };

  function resizeCanvas() {
    const wrap = canvas.parentElement;
    if (!wrap) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(320, wrap.clientWidth);
    const h = Math.max(320, wrap.clientHeight);
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resizeCanvas();
  window.addEventListener("resize", resizeCanvas);

  let dragging = false;
  let dragMoved = false;
  let lastX = 0;
  let lastY = 0;

  canvas.addEventListener("mousedown", (e) => {
    dragging = true;
    dragMoved = false;
    lastX = e.clientX;
    lastY = e.clientY;
  });
  onWindowMouseMove = (e: MouseEvent) => {
    if (!dragging || destroyed) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) dragMoved = true;
    yaw += dx * 0.0065;
    pitch = Math.max(-1.15, Math.min(1.15, pitch + dy * 0.0055));
    lastX = e.clientX;
    lastY = e.clientY;
  };
  onWindowMouseUp = () => {
    dragging = false;
  };
  window.addEventListener("mousemove", onWindowMouseMove);
  window.addEventListener("mouseup", onWindowMouseUp);
  canvas.addEventListener("mousemove", (e) => {
    if (dragging) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    let hit: string | null = null;
    for (let i = lastProjected.length - 1; i >= 0; i--) {
      const p = lastProjected[i];
      const dx = mx - p.sx;
      const dy = my - p.sy;
      if (dx * dx + dy * dy <= (p.r + 6) * (p.r + 6)) {
        hit = p.node.key;
        break;
      }
    }
    hoveredKey = hit;
    canvas.style.cursor = hit ? "pointer" : "grab";
  });
  canvas.addEventListener("click", (e) => {
    if (dragMoved) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    let hit: string | null = null;
    for (let i = lastProjected.length - 1; i >= 0; i--) {
      const p = lastProjected[i];
      const dx = mx - p.sx;
      const dy = my - p.sy;
      if (dx * dx + dy * dy <= (p.r + 6) * (p.r + 6)) {
        hit = p.node.key;
        break;
      }
    }
    if (hit) {
      selectedKey = hit;
      renderDetailCard();
      renderSidebarList();
    }
  });
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      zoom = Math.max(0.5, Math.min(2.6, zoom * (e.deltaY > 0 ? 0.92 : 1.08)));
    },
    { passive: false }
  );

  pauseBtn.addEventListener("click", () => {
    autoRotate = !autoRotate;
    pauseBtn.textContent = autoRotate ? "⏸" : "▶";
  });
  overlay.querySelector("#star3d-reset-btn")?.addEventListener("click", () => {
    yaw = 0.25;
    pitch = 0.26;
    zoom = 1.05;
  });
  filterSelect.addEventListener("change", () => {
    filterMode = filterSelect.value || "all";
    renderSidebarList();
  });
  searchInput.addEventListener("input", () => {
    searchQuery = searchInput.value || "";
    renderSidebarList();
  });

  renderDetailCard();
  renderSidebarList();

  const drawFrame = (ts: number) => {
    if (destroyed) return;
    if (autoRotate && !dragging) yaw += 0.002;

    const wrap = canvas.parentElement;
    const w = wrap ? wrap.clientWidth : 800;
    const h = wrap ? wrap.clientHeight : 600;
    const cx = w / 2;
    const cy = h / 2 + 12;

    const bgGrad = ctx.createRadialGradient(cx, cy - 30, 30, cx, cy, Math.max(w, h) * 0.78);
    bgGrad.addColorStop(0, "#1c1338");
    bgGrad.addColorStop(0.55, "#0d0b1a");
    bgGrad.addColorStop(1, "#06050d");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    for (const st of stars) {
      const alpha = st.a * (0.65 + 0.35 * Math.sin(ts * 0.002 + st.phase));
      ctx.fillStyle = `rgba(226, 232, 255, ${alpha.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(st.x * w, st.y * h, st.r, 0, Math.PI * 2);
      ctx.fill();
    }

    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const cosX = Math.cos(pitch);
    const sinX = Math.sin(pitch);
    const fov = 700 * zoom;

    const project = (x: number, y: number, z: number) => {
      const x1 = x * cosY - z * sinY;
      const z1 = x * sinY + z * cosY;
      const y2 = y * cosX - z1 * sinX;
      const z2 = y * sinX + z1 * cosX;
      const scale = fov / Math.max(180, 680 + z2);
      return { sx: cx + x1 * scale, sy: cy + y2 * scale, scale, depth: z2 };
    };

    const visibleNodes = getFilteredNodes();
    const visibleSet = new Set(visibleNodes.map((n) => n.key));
    const projMap = new Map<string, { node: SubnetNode3D; sx: number; sy: number; scale: number; depth: number; r: number }>();
    const projected: Array<{ node: SubnetNode3D; sx: number; sy: number; scale: number; depth: number; r: number }> = [];
    for (const n of visibleNodes) {
      const p = project(n.x, n.y, n.z);
      const item = { node: n, sx: p.sx, sy: p.sy, scale: p.scale, depth: p.depth, r: Math.max(9, n.baseRadius * p.scale) };
      projMap.set(n.key, item);
      projected.push(item);
    }

    const focusKey = hoveredKey || selectedKey;
    for (const e of edges) {
      if (!visibleSet.has(e.a) || !visibleSet.has(e.b)) continue;
      const pa = projMap.get(e.a);
      const pb = projMap.get(e.b);
      if (!pa || !pb) continue;
      const isFocused = focusKey && (e.a === focusKey || e.b === focusKey);
      ctx.strokeStyle = isFocused
        ? "rgba(56, 189, 248, 0.78)"
        : e.primary
          ? "rgba(232, 121, 249, 0.36)"
          : "rgba(139, 92, 246, 0.16)";
      ctx.lineWidth = isFocused ? 1.8 : e.primary ? 1.2 : 0.75;
      ctx.beginPath();
      ctx.moveTo(pa.sx, pa.sy);
      ctx.lineTo(pb.sx, pb.sy);
      ctx.stroke();
    }

    projected.sort((a, b) => b.depth - a.depth);
    lastProjected = projected;

    for (const item of projected) {
      const { node, sx, sy, r } = item;
      const isSelected = node.key === selectedKey;
      const hasApproval = node.tasks.approval.length > 0;
      const hasProgress = node.tasks.inProgress.length > 0;
      const ringColor = hasApproval
        ? "#f59e0b"
        : hasProgress
          ? "#38bdf8"
          : isSelected
            ? "#38bdf8"
            : node.color;

      ctx.save();
      if (isSelected || node.isCommander || hasApproval || hasProgress) {
        ctx.strokeStyle = ringColor;
        ctx.lineWidth = isSelected ? 2.6 : 1.8;
        ctx.beginPath();
        ctx.ellipse(sx, sy, r + 6, (r + 6) * 0.64, -0.18, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fillStyle = "#1e1b3a";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = ringColor;
      ctx.stroke();

      const img = getCachedAvatar(node.avatarUrl);
      if (img) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(2, r - 1.5), 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(img, sx - r, sy - r, r * 2, r * 2);
        ctx.restore();
      } else {
        ctx.fillStyle = "#f8fafc";
        ctx.font = `600 ${Math.max(10, Math.round(r * 0.85))}px system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(Array.from(node.alias)[0] || "M", sx, sy);
      }

      // Status dot badge for 需审批 / 正办
      if (hasApproval || hasProgress) {
        const bx = sx + r * 0.72;
        const by = sy - r * 0.72;
        ctx.beginPath();
        ctx.arc(bx, by, 7, 0, Math.PI * 2);
        ctx.fillStyle = hasApproval ? "#f59e0b" : "#0ea5e9";
        ctx.fill();
        ctx.fillStyle = "#0b0a16";
        ctx.font = "700 9px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(hasApproval ? "审" : "办", bx, by + 0.5);
      }

      const label = node.alias;
      const sub = `${node.duty} · 审${node.tasks.approval.length} 办${node.tasks.inProgress.length} 待${node.tasks.todo.length} 完${node.tasks.done.length}`;
      ctx.font = "600 11px system-ui, sans-serif";
      const w1 = ctx.measureText(label).width;
      ctx.font = "400 10px system-ui, sans-serif";
      const w2 = ctx.measureText(sub).width;
      const boxW = Math.max(w1, w2) + 14;
      const boxH = 32;
      const bx = sx - boxW / 2;
      const by = sy + r + 5;

      ctx.fillStyle = isSelected ? "rgba(15, 23, 42, 0.94)" : "rgba(15, 12, 32, 0.82)";
      ctx.strokeStyle = isSelected ? "rgba(56, 189, 248, 0.8)" : "rgba(255, 255, 255, 0.14)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(bx, by, boxW, boxH, 7);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#f8fafc";
      ctx.font = "600 11px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillText(label, sx, by + 4);
      ctx.fillStyle = "rgba(203, 213, 225, 0.86)";
      ctx.font = "400 10px system-ui, sans-serif";
      ctx.fillText(sub, sx, by + 18);
      ctx.restore();
    }

    rafId = requestAnimationFrame(drawFrame);
  };

  rafId = requestAnimationFrame(drawFrame);
}
