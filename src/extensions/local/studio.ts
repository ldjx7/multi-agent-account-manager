import { invoke } from "@tauri-apps/api/core";
import type { DesktopExtension, DesktopExtensionContext } from "../index";

interface StudioNode {
  id: string;
  kind: string;
  title: string;
  prompt: string;
  x: number;
  y: number;
  accountKey?: string | null;
  status: string;
  outputText: string;
  error?: string | null;
}

interface StudioEdge {
  id: string;
  source: string;
  target: string;
}

interface StudioProject {
  id: string;
  name: string;
  nodes: StudioNode[];
  edges: StudioEdge[];
  createdAtMs: number;
  updatedAtMs: number;
}

interface StudioAccountOption {
  accountKey: string;
  alias: string;
  providerId: string;
}

interface StudioBootstrapPayload {
  projects: StudioProject[];
  accounts: StudioAccountOption[];
}

let studioBoot: StudioBootstrapPayload | null = null;
let studioLoading = false;
let selectedProjectId: string | null = null;
let selectedNodeId: string | null = null;
let studioStatusMsg = "";
let studioPollingTimer: number | null = null;

async function refreshStudio(ctx?: DesktopExtensionContext): Promise<void> {
  if (studioLoading) return;
  studioLoading = true;
  try {
    const res = await invoke<StudioBootstrapPayload>("plugin:pro|studio_bootstrap");
    studioBoot = res;
    if (!selectedProjectId && res.projects.length > 0) {
      selectedProjectId = res.projects[0].id;
    } else if (selectedProjectId && !res.projects.some((p) => p.id === selectedProjectId)) {
      selectedProjectId = res.projects[0]?.id ?? null;
    }
    const curProj = res.projects.find((p) => p.id === selectedProjectId);
    if (curProj && (!selectedNodeId || !curProj.nodes.some((n) => n.id === selectedNodeId))) {
      selectedNodeId = curProj.nodes[0]?.id ?? null;
    }
    const hasRunning = Boolean(curProj?.nodes.some((n) => n.status === "running"));
    if (hasRunning && ctx && studioPollingTimer === null) {
      studioPollingTimer = window.setTimeout(() => {
        studioPollingTimer = null;
        void refreshStudio(ctx);
      }, 1200);
    }
  } catch (err) {
    studioStatusMsg = String(err);
  } finally {
    studioLoading = false;
    ctx?.rerender();
  }
}

export const studioExtension: DesktopExtension = {
  id: "local-studio-canvas",
  preservedInputIds: ["studio-node-title", "studio-node-prompt", "studio-project-name"],
  desktopTabs: [
    {
      id: "studio-canvas",
      label: () => "创作工坊",
      searchPlaceholder: () => "搜索工作流工程...",
      plusTitle: () => "新建工作流工程",
      hidesNativeWebview: true,
      onSelect: (ctx) => {
        void refreshStudio(ctx);
      },
      onPlusClick: async (ctx) => {
        try {
          const created = await invoke<StudioProject>("plugin:pro|studio_create_project", {
            name: `工作流 ${(studioBoot?.projects.length ?? 0) + 1}`,
          });
          selectedProjectId = created.id;
          selectedNodeId = created.nodes[0]?.id ?? null;
          await refreshStudio(ctx);
        } catch (err) {
          studioStatusMsg = String(err);
          ctx.rerender();
        }
      },
      renderList: (ctx) => {
        const esc = ctx.escapeHtml;
        const projects = studioBoot?.projects ?? [];
        const q = ctx.searchQuery.trim().toLowerCase();
        const filtered = projects.filter((p) => !q || p.name.toLowerCase().includes(q));
        if (filtered.length === 0) {
          return `<div class="wx-empty-hint" style="padding:18px 12px;">暂无工作流工程，点击右上角「+」新建</div>`;
        }
        return filtered
          .map((p) => {
            const active = p.id === selectedProjectId;
            return `
              <div class="wx-chat-row ${active ? "active" : ""}" data-studio-proj-id="${esc(p.id)}" style="cursor:pointer;">
                <div class="wx-chat-avatar"><span>W</span></div>
                <div class="wx-chat-main">
                  <div class="wx-chat-top">
                    <span class="wx-chat-name">${esc(p.name)}</span>
                    <span class="wx-chat-time">${p.nodes.length} 节点</span>
                  </div>
                  <div class="wx-chat-sub">${esc(p.id)}</div>
                </div>
              </div>
            `;
          })
          .join("");
      },
      renderStage: (ctx) => {
        const esc = ctx.escapeHtml;
        if (!studioBoot && !studioLoading) {
          void refreshStudio(ctx);
        }
        const proj = studioBoot?.projects.find((p) => p.id === selectedProjectId) ?? null;
        if (!proj) {
          return `
            <main class="wx-stage" style="padding:20px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;">
              <h2 style="margin:0;">AI 创作工坊（节点编排）</h2>
              <div class="modal-hint">支持多节点串并联编排，自动调度本地 AI 账号依次执行并汇聚输出结果。</div>
              <button id="studio-empty-create-btn" class="btn primary" type="button">+ 新建工作流工程</button>
            </main>
          `;
        }
        const selNode = proj.nodes.find((n) => n.id === selectedNodeId) ?? proj.nodes[0] ?? null;
        const accounts = studioBoot?.accounts ?? [];
        const nodesHtml = proj.nodes
          .map((n, idx) => {
            const isSel = selNode?.id === n.id;
            const badge =
              n.status === "running"
                ? "执行中"
                : n.status === "done"
                  ? "已完成"
                  : n.status === "error"
                    ? "失败"
                    : "待命";
            return `
              <div
                data-studio-node-id="${esc(n.id)}"
                style="min-width:200px;max-width:240px;padding:10px 12px;border-radius:10px;cursor:pointer;border:2px solid ${isSel ? "#2563eb" : "rgba(148,163,184,0.3)"};background:rgba(255,255,255,0.06);"
              >
                <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                  <strong>${idx + 1}. ${esc(n.title)}</strong>
                  <span style="font-size:11px;opacity:0.8;">${esc(badge)}</span>
                </div>
                <div class="modal-hint" style="margin-top:4px;">类型: ${esc(n.kind)}</div>
                ${n.outputText ? `<div class="modal-hint" style="margin-top:6px;max-height:54px;overflow:hidden;">${esc(n.outputText.slice(0, 90))}</div>` : ""}
                ${n.error ? `<div class="modal-hint error-hint" style="margin-top:6px;">${esc(n.error)}</div>` : ""}
              </div>
              ${idx < proj.nodes.length - 1 ? `<div style="align-self:center;font-weight:700;opacity:0.6;">→</div>` : ""}
            `;
          })
          .join("");

        const inspectorHtml = selNode
          ? `
            <div class="setting-field" style="margin-top:12px;padding:12px;border-radius:10px;border:1px solid rgba(148,163,184,.2);">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                <strong>节点属性：${esc(selNode.title)}</strong>
                <div style="display:flex;gap:6px;">
                  <button id="studio-run-node-btn" class="btn mini-test-btn" type="button">仅运行此节点</button>
                  <button id="studio-del-node-btn" class="btn mini-test-btn" type="button">删除节点</button>
                </div>
              </div>
              <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;">
                <input id="studio-node-title" class="input" type="text" value="${esc(selNode.title)}" placeholder="节点标题" />
                <select id="studio-node-kind" class="input">
                  <option value="text" ${selNode.kind === "text" ? "selected" : ""}>文本输入 (text)</option>
                  <option value="ai_write" ${selNode.kind === "ai_write" ? "selected" : ""}>AI 写作 (ai_write)</option>
                  <option value="ai_image" ${selNode.kind === "ai_image" ? "selected" : ""}>AI 绘图 (ai_image)</option>
                  <option value="ai_video" ${selNode.kind === "ai_video" ? "selected" : ""}>AI 视频 (ai_video)</option>
                  <option value="export" ${selNode.kind === "export" ? "selected" : ""}>导出汇聚 (export)</option>
                </select>
                <select id="studio-node-account" class="input">
                  <option value="">自动优选账号</option>
                  ${accounts
                    .map(
                      (a) =>
                        `<option value="${esc(a.accountKey)}" ${selNode.accountKey === a.accountKey ? "selected" : ""}>${esc(a.alias)} (${esc(a.providerId)})</option>`
                    )
                    .join("")}
                </select>
              </div>
              <textarea id="studio-node-prompt" class="input" rows="3" style="width:100%;margin-top:8px;" placeholder="输入节点提示词或文本...">${esc(selNode.prompt)}</textarea>
              ${
                selNode.outputText
                  ? `<div style="margin-top:8px;">
                      <strong>节点输出</strong>
                      <textarea class="input" rows="5" readonly style="width:100%;margin-top:4px;font-size:12px;">${esc(selNode.outputText)}</textarea>
                    </div>`
                  : ""
              }
            </div>
          `
          : "";

        return `
          <main class="wx-stage" style="padding:14px;overflow-y:auto;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
              <div style="display:flex;align-items:center;gap:8px;">
                <input id="studio-project-name" class="input" type="text" value="${esc(proj.name)}" style="font-weight:600;width:220px;" />
                <button id="studio-save-proj-btn" class="btn mini-test-btn" type="button">保存工程</button>
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button id="studio-add-node-btn" class="btn mini-test-btn" type="button">+ 追加节点</button>
                <button id="studio-run-all-btn" class="btn primary mini-test-btn" type="button">运行全部</button>
                <button id="studio-cancel-run-btn" class="btn mini-test-btn" type="button">停止</button>
                <button id="studio-del-proj-btn" class="btn mini-test-btn" type="button">删除工程</button>
              </div>
            </div>
            ${studioStatusMsg ? `<div class="modal-hint" style="margin-bottom:8px;">${esc(studioStatusMsg)}</div>` : ""}
            <div style="display:flex;align-items:stretch;gap:10px;overflow-x:auto;padding:12px;border-radius:12px;border:1px dashed rgba(148,163,184,0.35);">
              ${nodesHtml}
            </div>
            ${inspectorHtml}
          </main>
        `;
      },
    },
  ],
  bindEvents: (ctx) => {
    if (ctx.activeTab !== "studio-canvas") return;

    const getCurProj = () => studioBoot?.projects.find((p) => p.id === selectedProjectId) ?? null;

    document.querySelector("#studio-empty-create-btn")?.addEventListener("click", async () => {
      try {
        const created = await invoke<StudioProject>("plugin:pro|studio_create_project", { name: "新建工作流 1" });
        selectedProjectId = created.id;
        selectedNodeId = created.nodes[0]?.id ?? null;
        await refreshStudio(ctx);
      } catch (err) {
        studioStatusMsg = String(err);
        ctx.rerender();
      }
    });

    document.querySelectorAll<HTMLElement>("[data-studio-proj-id]").forEach((el) => {
      el.addEventListener("click", () => {
        selectedProjectId = el.dataset.studioProjId ?? null;
        const proj = getCurProj();
        selectedNodeId = proj?.nodes[0]?.id ?? null;
        ctx.rerender();
      });
    });

    document.querySelectorAll<HTMLElement>("[data-studio-node-id]").forEach((el) => {
      el.addEventListener("click", () => {
        selectedNodeId = el.dataset.studioNodeId ?? null;
        ctx.rerender();
      });
    });

    const syncNodeDraftToProj = (proj: StudioProject) => {
      const nameInput = document.querySelector<HTMLInputElement>("#studio-project-name");
      if (nameInput && nameInput.value.trim()) {
        proj.name = nameInput.value.trim();
      }
      const node = proj.nodes.find((n) => n.id === selectedNodeId);
      if (node) {
        const t = document.querySelector<HTMLInputElement>("#studio-node-title")?.value;
        const k = document.querySelector<HTMLSelectElement>("#studio-node-kind")?.value;
        const a = document.querySelector<HTMLSelectElement>("#studio-node-account")?.value;
        const p = document.querySelector<HTMLTextAreaElement>("#studio-node-prompt")?.value;
        if (typeof t === "string" && t.trim()) node.title = t.trim();
        if (typeof k === "string" && k) node.kind = k;
        if (typeof a === "string") node.accountKey = a || null;
        if (typeof p === "string") node.prompt = p;
      }
    };

    document.querySelector("#studio-save-proj-btn")?.addEventListener("click", async () => {
      const proj = getCurProj();
      if (!proj) return;
      syncNodeDraftToProj(proj);
      try {
        await invoke("plugin:pro|studio_save_project", { project: proj });
        studioStatusMsg = "工程已保存";
        await refreshStudio(ctx);
      } catch (err) {
        studioStatusMsg = String(err);
        ctx.rerender();
      }
    });

    document.querySelector("#studio-add-node-btn")?.addEventListener("click", async () => {
      const proj = getCurProj();
      if (!proj) return;
      syncNodeDraftToProj(proj);
      const id = `node_${Date.now().toString(36)}`;
      const prev = proj.nodes[proj.nodes.length - 1];
      proj.nodes.push({
        id,
        kind: "ai_write",
        title: `步骤 ${proj.nodes.length + 1}`,
        prompt: "",
        x: 60 + proj.nodes.length * 260,
        y: 100,
        accountKey: null,
        status: "idle",
        outputText: "",
        error: null,
      });
      if (prev) {
        proj.edges.push({ id: `edge_${Date.now().toString(36)}`, source: prev.id, target: id });
      }
      selectedNodeId = id;
      try {
        await invoke("plugin:pro|studio_save_project", { project: proj });
        await refreshStudio(ctx);
      } catch (err) {
        studioStatusMsg = String(err);
        ctx.rerender();
      }
    });

    document.querySelector("#studio-del-node-btn")?.addEventListener("click", async () => {
      const proj = getCurProj();
      if (!proj || !selectedNodeId) return;
      proj.nodes = proj.nodes.filter((n) => n.id !== selectedNodeId);
      proj.edges = proj.edges.filter((e) => e.source !== selectedNodeId && e.target !== selectedNodeId);
      selectedNodeId = proj.nodes[0]?.id ?? null;
      try {
        await invoke("plugin:pro|studio_save_project", { project: proj });
        await refreshStudio(ctx);
      } catch (err) {
        studioStatusMsg = String(err);
        ctx.rerender();
      }
    });

    document.querySelector("#studio-run-all-btn")?.addEventListener("click", async () => {
      const proj = getCurProj();
      if (!proj) return;
      syncNodeDraftToProj(proj);
      try {
        await invoke("plugin:pro|studio_save_project", { project: proj });
        await invoke("plugin:pro|studio_start_run", { projectId: proj.id, scope: "full_canvas" });
        studioStatusMsg = "工作流已开始运行...";
        await refreshStudio(ctx);
      } catch (err) {
        studioStatusMsg = String(err);
        ctx.rerender();
      }
    });

    document.querySelector("#studio-run-node-btn")?.addEventListener("click", async () => {
      const proj = getCurProj();
      if (!proj || !selectedNodeId) return;
      syncNodeDraftToProj(proj);
      try {
        await invoke("plugin:pro|studio_save_project", { project: proj });
        await invoke("plugin:pro|studio_start_run", {
          projectId: proj.id,
          scope: "single_node",
          targetNodeId: selectedNodeId,
        });
        studioStatusMsg = "单节点任务已启动...";
        await refreshStudio(ctx);
      } catch (err) {
        studioStatusMsg = String(err);
        ctx.rerender();
      }
    });

    document.querySelector("#studio-cancel-run-btn")?.addEventListener("click", async () => {
      const proj = getCurProj();
      if (!proj) return;
      await invoke("plugin:pro|studio_cancel_run", { projectId: proj.id }).catch(() => {});
      studioStatusMsg = "已发送停止信号";
      await refreshStudio(ctx);
    });

    document.querySelector("#studio-del-proj-btn")?.addEventListener("click", async () => {
      const proj = getCurProj();
      if (!proj) return;
      await invoke("plugin:pro|studio_delete_project", { projectId: proj.id }).catch(() => {});
      selectedProjectId = null;
      selectedNodeId = null;
      studioStatusMsg = "工程已删除";
      await refreshStudio(ctx);
    });
  },
};
