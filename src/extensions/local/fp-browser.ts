import { invoke } from "@tauri-apps/api/core";
import type { DesktopExtension, DesktopExtensionContext } from "../index";

interface SocialFingerprintProfile {
  id: string;
  name: string;
  entryUrl: string;
  proxyUrl: string;
  osPlatform: string;
  locale: string;
  screenMetrics: string;
  notes: string;
  createdAtMs: number;
  updatedAtMs: number;
}

interface FpBrowserProfileStatus {
  profile: SocialFingerprintProfile;
  running: boolean;
  pid?: number | null;
  cdpPort?: number | null;
  startedAtMs?: number | null;
}

interface FpBrowserState {
  kernelPath?: string | null;
  kernelExists: boolean;
  kernelVersion?: string | null;
  recommendedVersion: string;
  recommendedUrl: string;
  profiles: FpBrowserProfileStatus[];
}

interface CdpTargetInfo {
  id: string;
  title: string;
  url: string;
  type: string;
}

interface SlotCdpStatus {
  running: boolean;
  cdpPort?: number | null;
  targets: CdpTargetInfo[];
}

let fpState: FpBrowserState | null = null;
let fpLoading = false;
let fpDownloading = false;
let fpSelectedId: string | null = null;
let fpEditorOpen = false;
let fpEditId = "";
let fpEditName = "";
let fpEditUrl = "https://x.com";
let fpEditProxy = "";
let fpEditOs = "Win32";
let fpEditLocale = "en-US";
let fpEditScreen = "1920,1080,1920,1040,24,1";
let fpEditNotes = "";
let fpKernelPathDraft = "";
let fpCdpResult: SlotCdpStatus | null = null;
let fpExtractedCookiesJson = "";
let fpStatusMsg = "";

async function refreshFpState(ctx?: DesktopExtensionContext): Promise<void> {
  if (fpLoading) return;
  fpLoading = true;
  try {
    const res = await invoke<FpBrowserState>("plugin:pro|get_fp_browser_state");
    fpState = res;
    fpKernelPathDraft = res.kernelPath ?? "";
    if (!fpSelectedId && res.profiles.length > 0) {
      fpSelectedId = res.profiles[0].profile.id;
    } else if (fpSelectedId && !res.profiles.some((p) => p.profile.id === fpSelectedId)) {
      fpSelectedId = res.profiles[0]?.profile.id ?? null;
    }
  } catch (err) {
    fpStatusMsg = String(err);
  } finally {
    fpLoading = false;
    ctx?.rerender();
  }
}

function openNewEditor(): void {
  fpEditorOpen = true;
  fpEditId = "";
  fpEditName = "";
  fpEditUrl = "https://x.com";
  fpEditProxy = "";
  fpEditOs = "Win32";
  fpEditLocale = "en-US";
  fpEditScreen = "1920,1080,1920,1040,24,1";
  fpEditNotes = "";
}

function openEditProfile(p: SocialFingerprintProfile): void {
  fpEditorOpen = true;
  fpEditId = p.id;
  fpEditName = p.name;
  fpEditUrl = p.entryUrl;
  fpEditProxy = p.proxyUrl;
  fpEditOs = p.osPlatform || "Win32";
  fpEditLocale = p.locale || "en-US";
  fpEditScreen = p.screenMetrics || "1920,1080,1920,1040,24,1";
  fpEditNotes = p.notes || "";
}

export const fpBrowserExtension: DesktopExtension = {
  id: "local-fp-browser",
  preservedInputIds: [
    "fp-kernel-path-input",
    "fp-edit-name",
    "fp-edit-url",
    "fp-edit-proxy",
    "fp-edit-locale",
    "fp-edit-screen",
    "fp-edit-notes",
  ],
  desktopTabs: [
    {
      id: "fp-browser",
      label: () => "指纹浏览",
      searchPlaceholder: () => "搜索指纹环境名称、网址或代理...",
      plusTitle: () => "新建 Moltskin 指纹环境",
      hidesNativeWebview: true,
      onSelect: (ctx) => {
        void refreshFpState(ctx);
      },
      onPlusClick: (ctx) => {
        openNewEditor();
        ctx.rerender();
      },
      renderList: (ctx) => {
        const esc = ctx.escapeHtml;
        const profiles = fpState?.profiles ?? [];
        const q = ctx.searchQuery.trim().toLowerCase();
        const filtered = profiles.filter((item) => {
          if (!q) return true;
          const p = item.profile;
          return (
            p.name.toLowerCase().includes(q) ||
            p.entryUrl.toLowerCase().includes(q) ||
            p.proxyUrl.toLowerCase().includes(q)
          );
        });
        if (filtered.length === 0) {
          return `<div class="wx-empty-hint" style="padding:18px 12px;">暂无指纹环境，点击右上角「+」新建</div>`;
        }
        return filtered
          .map((item) => {
            const p = item.profile;
            const active = fpSelectedId === p.id;
            const sub = item.running
              ? `运行中 · CDP:${item.cdpPort ?? "-"}`
              : p.proxyUrl || p.entryUrl || p.osPlatform;
            return `
              <div class="wx-chat-row ${active ? "active" : ""}" data-fp-select-id="${esc(p.id)}" style="cursor:pointer;">
                <div class="wx-chat-avatar">
                  <span>${esc(Array.from(p.name.trim())[0] || "F")}</span>
                  <span class="presence-pip ${item.running ? "online" : "offline"}"></span>
                </div>
                <div class="wx-chat-main">
                  <div class="wx-chat-top">
                    <span class="wx-chat-name">${esc(p.name)}</span>
                    <span class="wx-chat-time">${esc(item.running ? "在线" : "已停")}</span>
                  </div>
                  <div class="wx-chat-sub">${esc(sub)}</div>
                </div>
              </div>
            `;
          })
          .join("");
      },
      renderStage: (ctx) => {
        const esc = ctx.escapeHtml;
        if (!fpState && !fpLoading) {
          void refreshFpState(ctx);
        }
        const st = fpState;
        const selected = st?.profiles.find((p) => p.profile.id === fpSelectedId) ?? st?.profiles[0] ?? null;

        const kernelHtml = `
          <div class="setting-field" style="margin-bottom:14px;padding:12px 14px;border-radius:12px;border:1px solid rgba(148,163,184,.2);">
            <div class="setting-field-head" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
              <div>
                <strong>Moltskin-Browser 反检测 Chromium 内核</strong>
                <div class="modal-hint" style="margin-top:4px;">
                  ${
                    st?.kernelExists
                      ? `已就绪（${esc(st.kernelVersion || "custom")}）：${esc(st.kernelPath || "")}`
                      : `未配置内核（推荐：${esc(st?.recommendedVersion || "Chromium 159.0.8154.113 (v120)")}）`
                  }
                </div>
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button id="fp-download-kernel-btn" class="btn primary mini-test-btn" type="button" ${fpDownloading ? "disabled" : ""}>
                  ${fpDownloading ? "正在下载解压 (~202MB)..." : "一键下载 Moltskin 内核"}
                </button>
                <button id="fp-pick-kernel-btn" class="btn mini-test-btn" type="button">选择本地内核</button>
                <button id="fp-stop-all-btn" class="btn mini-test-btn" type="button">全部停止</button>
              </div>
            </div>
            <div style="display:flex;gap:8px;margin-top:8px;">
              <input id="fp-kernel-path-input" class="input" type="text" value="${esc(fpKernelPathDraft)}" placeholder="或直接粘贴 chrome.exe / moltskin.exe 路径..." style="flex:1;" />
              <button id="fp-save-kernel-path-btn" class="btn mini-test-btn" type="button">保存路径</button>
            </div>
            ${fpStatusMsg ? `<div class="modal-hint" style="margin-top:6px;">${esc(fpStatusMsg)}</div>` : ""}
          </div>
        `;

        const editorHtml = fpEditorOpen
          ? `
            <div class="setting-field" style="margin-bottom:14px;padding:12px 14px;border-radius:12px;border:1px solid rgba(59,130,246,.35);">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
                <strong>${fpEditId ? "编辑指纹环境" : "新建 Moltskin 指纹环境"}</strong>
                <button id="fp-close-editor-btn" class="btn mini-test-btn" type="button">收起</button>
              </div>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                <input id="fp-edit-name" class="input" type="text" value="${esc(fpEditName)}" placeholder="环境名称（如：X-主号01）" />
                <input id="fp-edit-url" class="input" type="text" value="${esc(fpEditUrl)}" placeholder="默认打开网址（如：https://x.com）" />
                <input id="fp-edit-proxy" class="input" type="text" value="${esc(fpEditProxy)}" placeholder="代理地址（如：http://127.0.0.1:7890 或 socks5://...）" />
                <select id="fp-edit-os" class="input">
                  <option value="Win32" ${fpEditOs === "Win32" ? "selected" : ""}>Windows (Win32)</option>
                  <option value="MacIntel" ${fpEditOs === "MacIntel" ? "selected" : ""}>macOS (MacIntel)</option>
                  <option value="Linux x86_64" ${fpEditOs === "Linux x86_64" ? "selected" : ""}>Linux (x86_64)</option>
                </select>
                <input id="fp-edit-locale" class="input" type="text" value="${esc(fpEditLocale)}" placeholder="语言区域（如：en-US / zh-CN）" />
                <input id="fp-edit-screen" class="input" type="text" value="${esc(fpEditScreen)}" placeholder="屏幕参数（1920,1080,1920,1040,24,1）" />
              </div>
              <input id="fp-edit-notes" class="input" type="text" value="${esc(fpEditNotes)}" placeholder="备注..." style="margin-top:8px;width:100%;" />
              <div style="margin-top:10px;display:flex;justify-content:flex-end;gap:8px;">
                <button id="fp-save-profile-btn" class="btn primary mini-test-btn" type="button">保存环境</button>
              </div>
            </div>
          `
          : "";

        const detailHtml = selected
          ? (() => {
              const p = selected.profile;
              return `
                <div class="setting-field" style="padding:14px;border-radius:12px;border:1px solid rgba(148,163,184,.2);">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
                    <div>
                      <h3 style="margin:0;font-size:16px;">${esc(p.name)}</h3>
                      <div class="modal-hint" style="margin-top:4px;">
                        ID: ${esc(p.id)} · OS: ${esc(p.osPlatform)} · 语言: ${esc(p.locale)} · 代理: ${esc(p.proxyUrl || "直连")}
                      </div>
                    </div>
                    <div style="display:flex;gap:6px;flex-wrap:wrap;">
                      ${
                        selected.running
                          ? `<button id="fp-stop-one-btn" data-fp-id="${esc(p.id)}" class="btn mini-test-btn" type="button">停止 (${selected.cdpPort ?? "-"})</button>`
                          : `<button id="fp-launch-one-btn" data-fp-id="${esc(p.id)}" class="btn primary mini-test-btn" type="button">启动指纹浏览器</button>`
                      }
                      <button id="fp-edit-one-btn" data-fp-id="${esc(p.id)}" class="btn mini-test-btn" type="button">编辑</button>
                      <button id="fp-cdp-tabs-btn" data-fp-id="${esc(p.id)}" class="btn mini-test-btn" type="button" ${!selected.running ? "disabled" : ""}>CDP 标签页</button>
                      <button id="fp-extract-cookies-btn" data-fp-id="${esc(p.id)}" class="btn mini-test-btn" type="button" ${!selected.running ? "disabled" : ""}>提取全量 Cookie</button>
                      <button id="fp-inject-translate-btn" data-fp-id="${esc(p.id)}" class="btn mini-test-btn" type="button" ${!selected.running ? "disabled" : ""}>CDP 注入标记</button>
                      <button id="fp-delete-one-btn" data-fp-id="${esc(p.id)}" class="btn mini-test-btn" type="button">删除</button>
                    </div>
                  </div>
                  ${
                    fpCdpResult
                      ? `<div style="margin-top:12px;">
                          <strong>CDP 调试标签页（端口 ${fpCdpResult.cdpPort ?? "-"}）</strong>
                          <div class="modal-hint" style="margin-top:4px;">
                            ${
                              fpCdpResult.targets.length === 0
                                ? "暂无打开页面"
                                : fpCdpResult.targets
                                    .map((t) => `<div>• ${esc(t.title || "(无标题)")} — ${esc(t.url)}</div>`)
                                    .join("")
                            }
                          </div>
                        </div>`
                      : ""
                  }
                  ${
                    fpExtractedCookiesJson
                      ? `<div style="margin-top:12px;">
                          <strong>提取到的 Cookie JSON（已尝试复制到剪贴板）</strong>
                          <textarea class="input" rows="6" readonly style="width:100%;margin-top:6px;font-family:monospace;font-size:11px;">${esc(fpExtractedCookiesJson)}</textarea>
                        </div>`
                      : ""
                  }
                </div>
              `;
            })()
          : `<div class="wx-empty-hint" style="padding:24px;">请在左侧选择或点击「+ 新建环境」创建一个 Moltskin 独立指纹浏览器窗口。</div>`;

        return `
          <main class="wx-stage" style="padding:14px;overflow-y:auto;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
              <h2 style="margin:0;font-size:16px;">Moltskin 指纹浏览器工作台</h2>
              <button id="fp-new-profile-btn" class="btn primary mini-test-btn" type="button">+ 新建环境</button>
            </div>
            ${kernelHtml}
            ${editorHtml}
            ${detailHtml}
          </main>
        `;
      },
    },
  ],
  renderSettingsSection: (ctx) => {
    const esc = ctx.escapeHtml;
    const ready = fpState?.kernelExists;
    return `
      <div class="setting-field">
        <div class="setting-field-head">
          <span class="modal-desc">Moltskin-Browser 反检测指纹浏览器内核</span>
          <button id="fp-settings-open-tab-btn" class="btn mini-test-btn" type="button">打开指纹浏览工作台</button>
        </div>
        <div class="modal-hint">${ready ? `已就绪：${esc(fpState?.kernelPath || "")}` : "支持一键下载 Moltskin Chromium 159 (v120) 内核或指定本地浏览器路径。"}</div>
      </div>
    `;
  },
  bindEvents: (ctx) => {
    document.querySelector("#fp-settings-open-tab-btn")?.addEventListener("click", async () => {
      await ctx.closeHostModal();
      ctx.setActiveTab("fp-browser");
      void refreshFpState(ctx);
    });

    if (ctx.activeTab !== "fp-browser") return;

    document.querySelectorAll<HTMLElement>("[data-fp-select-id]").forEach((el) => {
      el.addEventListener("click", () => {
        fpSelectedId = el.dataset.fpSelectId ?? null;
        fpCdpResult = null;
        fpExtractedCookiesJson = "";
        ctx.rerender();
      });
    });

    document.querySelector("#fp-new-profile-btn")?.addEventListener("click", () => {
      openNewEditor();
      ctx.rerender();
    });
    document.querySelector("#fp-close-editor-btn")?.addEventListener("click", () => {
      fpEditorOpen = false;
      ctx.rerender();
    });

    document.querySelector("#fp-download-kernel-btn")?.addEventListener("click", async () => {
      if (fpDownloading) return;
      fpDownloading = true;
      fpStatusMsg = "正在从 GitHub 下载并校验 Moltskin Chromium 159 内核...";
      ctx.rerender();
      try {
        fpState = await invoke<FpBrowserState>("plugin:pro|download_fp_browser_kernel");
        fpKernelPathDraft = fpState.kernelPath ?? "";
        fpStatusMsg = "Moltskin 内核安装完成";
      } catch (err) {
        fpStatusMsg = `下载失败: ${String(err)}`;
      } finally {
        fpDownloading = false;
        ctx.rerender();
      }
    });

    document.querySelector("#fp-pick-kernel-btn")?.addEventListener("click", async () => {
      try {
        fpState = await invoke<FpBrowserState>("plugin:pro|pick_fp_browser_kernel_binary");
        fpKernelPathDraft = fpState.kernelPath ?? "";
        fpStatusMsg = fpState.kernelExists ? "内核路径已更新" : "未选择文件";
      } catch (err) {
        fpStatusMsg = String(err);
      }
      ctx.rerender();
    });

    document.querySelector("#fp-save-kernel-path-btn")?.addEventListener("click", async () => {
      const val = document.querySelector<HTMLInputElement>("#fp-kernel-path-input")?.value ?? "";
      fpKernelPathDraft = val;
      try {
        fpState = await invoke<FpBrowserState>("plugin:pro|save_fp_browser_kernel_path", { path: val });
        fpStatusMsg = "内核路径已保存";
      } catch (err) {
        fpStatusMsg = String(err);
      }
      ctx.rerender();
    });

    document.querySelector("#fp-stop-all-btn")?.addEventListener("click", async () => {
      try {
        fpState = await invoke<FpBrowserState>("plugin:pro|stop_all_social_profiles");
        fpStatusMsg = "已停止全部指纹浏览器";
      } catch (err) {
        fpStatusMsg = String(err);
      }
      ctx.rerender();
    });

    document.querySelector("#fp-save-profile-btn")?.addEventListener("click", async () => {
      const name = document.querySelector<HTMLInputElement>("#fp-edit-name")?.value ?? "";
      const entryUrl = document.querySelector<HTMLInputElement>("#fp-edit-url")?.value ?? "";
      const proxyUrl = document.querySelector<HTMLInputElement>("#fp-edit-proxy")?.value ?? "";
      const osPlatform = document.querySelector<HTMLSelectElement>("#fp-edit-os")?.value ?? "Win32";
      const locale = document.querySelector<HTMLInputElement>("#fp-edit-locale")?.value ?? "en-US";
      const screenMetrics = document.querySelector<HTMLInputElement>("#fp-edit-screen")?.value ?? "";
      const notes = document.querySelector<HTMLInputElement>("#fp-edit-notes")?.value ?? "";
      try {
        fpState = await invoke<FpBrowserState>("plugin:pro|upsert_social_profile", {
          profile: {
            id: fpEditId,
            name,
            entryUrl,
            proxyUrl,
            osPlatform,
            locale,
            screenMetrics,
            notes,
            createdAtMs: 0,
            updatedAtMs: 0,
          },
        });
        fpEditorOpen = false;
        fpStatusMsg = "环境配置已保存";
        if (!fpSelectedId && fpState.profiles.length > 0) {
          fpSelectedId = fpState.profiles[fpState.profiles.length - 1].profile.id;
        }
      } catch (err) {
        fpStatusMsg = String(err);
      }
      ctx.rerender();
    });

    document.querySelector<HTMLButtonElement>("#fp-launch-one-btn")?.addEventListener("click", async (ev) => {
      const pid = (ev.currentTarget as HTMLButtonElement).dataset.fpId ?? "";
      if (!pid) return;
      try {
        fpState = await invoke<FpBrowserState>("plugin:pro|launch_social_profile", { profileId: pid });
        fpStatusMsg = "指纹浏览器已启动";
      } catch (err) {
        fpStatusMsg = String(err);
      }
      ctx.rerender();
    });

    document.querySelector<HTMLButtonElement>("#fp-stop-one-btn")?.addEventListener("click", async (ev) => {
      const pid = (ev.currentTarget as HTMLButtonElement).dataset.fpId ?? "";
      if (!pid) return;
      try {
        fpState = await invoke<FpBrowserState>("plugin:pro|stop_social_profile", { profileId: pid });
        fpCdpResult = null;
        fpStatusMsg = "指纹浏览器已停止";
      } catch (err) {
        fpStatusMsg = String(err);
      }
      ctx.rerender();
    });

    document.querySelector<HTMLButtonElement>("#fp-edit-one-btn")?.addEventListener("click", (ev) => {
      const pid = (ev.currentTarget as HTMLButtonElement).dataset.fpId ?? "";
      const found = fpState?.profiles.find((p) => p.profile.id === pid)?.profile;
      if (found) {
        openEditProfile(found);
        ctx.rerender();
      }
    });

    document.querySelector<HTMLButtonElement>("#fp-delete-one-btn")?.addEventListener("click", async (ev) => {
      const pid = (ev.currentTarget as HTMLButtonElement).dataset.fpId ?? "";
      if (!pid) return;
      try {
        fpState = await invoke<FpBrowserState>("plugin:pro|delete_social_profile", { profileId: pid });
        if (fpSelectedId === pid) fpSelectedId = fpState.profiles[0]?.profile.id ?? null;
        fpStatusMsg = "环境已删除";
      } catch (err) {
        fpStatusMsg = String(err);
      }
      ctx.rerender();
    });

    document.querySelector<HTMLButtonElement>("#fp-cdp-tabs-btn")?.addEventListener("click", async (ev) => {
      const pid = (ev.currentTarget as HTMLButtonElement).dataset.fpId ?? "";
      if (!pid) return;
      try {
        fpCdpResult = await invoke<SlotCdpStatus>("plugin:pro|get_slot_cdp_status", { profileId: pid });
      } catch (err) {
        fpStatusMsg = String(err);
      }
      ctx.rerender();
    });

    document.querySelector<HTMLButtonElement>("#fp-extract-cookies-btn")?.addEventListener("click", async (ev) => {
      const pid = (ev.currentTarget as HTMLButtonElement).dataset.fpId ?? "";
      if (!pid) return;
      try {
        const cookies = await invoke<unknown>("plugin:pro|extract_slot_all_cookies", { profileId: pid });
        fpExtractedCookiesJson = JSON.stringify(cookies, null, 2);
        try {
          await navigator.clipboard.writeText(fpExtractedCookiesJson);
          fpStatusMsg = "已提取 Cookie 并复制到剪贴板";
        } catch {
          fpStatusMsg = "已提取 Cookie";
        }
      } catch (err) {
        fpStatusMsg = String(err);
      }
      ctx.rerender();
    });

    document.querySelector<HTMLButtonElement>("#fp-inject-translate-btn")?.addEventListener("click", async (ev) => {
      const pid = (ev.currentTarget as HTMLButtonElement).dataset.fpId ?? "";
      if (!pid) return;
      try {
        const res = await invoke<string>("plugin:pro|eval_slot_translate_inject", {
          profileId: pid,
          targetLang: "zh-CN",
        });
        fpStatusMsg = `CDP 注入成功: ${res}`;
      } catch (err) {
        fpStatusMsg = String(err);
      }
      ctx.rerender();
    });
  },
};
