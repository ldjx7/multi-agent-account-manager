import type { GrantedPluginPermissions } from "../types";
import {
  fetchPluginMarketIndex,
  getAgentPluginsSnapshot,
  importAgentPluginPackage,
  installAgentPluginFromMarket,
  mountDevAgentPlugin,
  pickAgentPluginDirectory,
  pickAgentPluginPackage,
  previewDevAgentPlugin,
  previewLocalAgentPlugin,
  reloadDevAgentPlugin,
  removeThirdPartyPluginSource,
  setAgentPluginEnabled,
  uninstallAgentPlugin,
  upsertThirdPartyPluginSource,
} from "./api";
import type { PluginsModalState } from "./types";

export interface BindPluginsModalEventsDeps {
  getModal: () => PluginsModalState | null;
  isModalClosed: () => boolean;
  openPluginsModal: (initialTab?: "installed" | "market" | "import") => Promise<void>;
  onAddAccountForPlugin: (providerId: string) => Promise<void>;
  t: (key: string, ...args: Array<string | number>) => string;
  render: () => void;
}

export function bindPluginsModalEvents(deps: BindPluginsModalEventsDeps): void {
  const { getModal, isModalClosed, openPluginsModal, onAddAccountForPlugin, t, render } = deps;

  document.querySelector("#rail-plugins-btn")?.addEventListener("click", () => {
    if (!isModalClosed()) return;
    void openPluginsModal("installed");
  });

  document.querySelector("#topbar-plugins-btn")?.addEventListener("click", () => {
    if (!isModalClosed()) return;
    void openPluginsModal("installed");
  });

  document.querySelector("#open-plugins-btn")?.addEventListener("click", () => {
    if (!isModalClosed()) return;
    void openPluginsModal("installed");
  });

  document.querySelectorAll<HTMLButtonElement>("[data-plugins-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const m = getModal();
      if (!m || m.loading || m.busy) return;
      const tab = btn.dataset.pluginsTab as "installed" | "market" | "import" | undefined;
      if (!tab) return;
      m.tab = tab;
      m.pendingConfirm = null;
      m.error = undefined;
      render();
    });
  });

  document.querySelector<HTMLInputElement>("#plugin-market-search")?.addEventListener("input", (ev) => {
    const m = getModal();
    if (m) {
      m.searchQuery = (ev.currentTarget as HTMLInputElement).value;
      render();
    }
  });
  document.querySelector<HTMLInputElement>("#plugin-import-path")?.addEventListener("input", (ev) => {
    const m = getModal();
    if (m) m.importPathDraft = (ev.currentTarget as HTMLInputElement).value;
  });
  document.querySelector<HTMLInputElement>("#plugin-dev-dir")?.addEventListener("input", (ev) => {
    const m = getModal();
    if (m) m.devDirDraft = (ev.currentTarget as HTMLInputElement).value;
  });
  document.querySelector<HTMLInputElement>("#plugin-source-name")?.addEventListener("input", (ev) => {
    const m = getModal();
    if (m) m.sourceNameDraft = (ev.currentTarget as HTMLInputElement).value;
  });
  document.querySelector<HTMLInputElement>("#plugin-source-url")?.addEventListener("input", (ev) => {
    const m = getModal();
    if (m) m.sourceUrlDraft = (ev.currentTarget as HTMLInputElement).value;
  });

  const refreshPluginsMarket = async (force: boolean) => {
    const m = getModal();
    if (!m || m.busy) return;
    m.loading = true;
    m.error = undefined;
    render();
    try {
      const mkt = await fetchPluginMarketIndex(m.selectedSourceUrl || null, force);
      const snap = await getAgentPluginsSnapshot();
      const cur = getModal();
      if (cur) {
        cur.market = mkt;
        cur.snapshot = snap;
      }
    } catch (err) {
      const cur = getModal();
      if (cur) cur.error = String(err);
    } finally {
      const cur = getModal();
      if (cur) {
        cur.loading = false;
        render();
      }
    }
  };

  document.querySelector<HTMLSelectElement>("#plugin-market-source-select")?.addEventListener("change", (ev) => {
    const m = getModal();
    if (!m) return;
    m.selectedSourceUrl = (ev.currentTarget as HTMLSelectElement).value;
    void refreshPluginsMarket(true);
  });
  document.querySelector("#plugin-market-refresh-btn")?.addEventListener("click", () => {
    void refreshPluginsMarket(true);
  });

  document.querySelectorAll<HTMLButtonElement>("[data-plugin-toggle]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const m = getModal();
      if (!m || m.busy) return;
      const pluginId = btn.dataset.pluginToggle;
      const nextEnabled = btn.dataset.pluginNext === "1";
      if (!pluginId) return;
      m.busy = true;
      m.error = undefined;
      render();
      try {
        const nextSnap = await setAgentPluginEnabled(pluginId, nextEnabled);
        const cur = getModal();
        if (cur) {
          cur.snapshot = nextSnap;
          cur.notice = nextEnabled ? t("插件已启用") : t("插件已停用");
        }
      } catch (err) {
        const cur = getModal();
        if (cur) cur.error = String(err);
      } finally {
        const cur = getModal();
        if (cur) {
          cur.busy = false;
          render();
        }
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-plugin-add-account]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const m = getModal();
      if (!m || m.busy) return;
      const targetPid = btn.dataset.pluginAddAccount;
      if (!targetPid) return;
      await onAddAccountForPlugin(targetPid);
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-plugin-reload]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const m = getModal();
      if (!m || m.busy) return;
      const pluginId = btn.dataset.pluginReload;
      if (!pluginId) return;
      m.busy = true;
      m.error = undefined;
      render();
      try {
        const nextSnap = await reloadDevAgentPlugin(pluginId);
        const cur = getModal();
        if (cur) {
          cur.snapshot = nextSnap;
          cur.notice = t("开发插件已热重载");
        }
      } catch (err) {
        const cur = getModal();
        if (cur) cur.error = String(err);
      } finally {
        const cur = getModal();
        if (cur) {
          cur.busy = false;
          render();
        }
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-plugin-uninstall]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const m = getModal();
      if (!m || m.busy) return;
      const pluginId = btn.dataset.pluginUninstall;
      if (!pluginId) return;
      m.busy = true;
      m.error = undefined;
      render();
      try {
        const nextSnap = await uninstallAgentPlugin(pluginId);
        const cur = getModal();
        if (cur) {
          cur.snapshot = nextSnap;
          cur.notice = t("插件已卸载");
        }
      } catch (err) {
        const cur = getModal();
        if (cur) cur.error = String(err);
      } finally {
        const cur = getModal();
        if (cur) {
          cur.busy = false;
          render();
        }
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-plugin-market-install]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const m = getModal();
      if (!m || m.busy || !m.market) return;
      const pid = btn.dataset.pluginMarketInstall;
      const item = m.market.plugins.find((p) => p.id === pid);
      if (!item) return;
      const inst = m.snapshot?.installed.find((p) => p.id === item.id);
      const addedAllowedHosts = inst
        ? (item.permissions.allowedHosts ?? []).filter(
            (h) => !(inst.manifest.permissions.allowedHosts ?? []).includes(h)
          )
        : [];
      const addedCookieHosts = inst
        ? (item.permissions.cookieHosts ?? []).filter(
            (h) => !(inst.manifest.permissions.cookieHosts ?? []).includes(h)
          )
        : [];
      const addedReadableCookies = inst
        ? (item.auth.readableCookieNames ?? []).filter(
            (c) => !(inst.grantedReadableCookies ?? []).includes(c)
          )
        : [];
      const addedLocalBridge = Boolean(
        inst && item.permissions.allowLocalBridge && !inst.grantedLocalBridge
      );
      m.pendingConfirm = {
        action: "market",
        pluginId: item.id,
        sourceUrl: m.selectedSourceUrl || undefined,
        name: item.name,
        version: item.version,
        alreadyInstalledVersion: inst?.version ?? null,
        trustLevel: item.trustLevel,
        mode: item.mode,
        allowedHosts: item.permissions.allowedHosts ?? [],
        cookieHosts: item.permissions.cookieHosts ?? [],
        readableCookieNames: item.auth.readableCookieNames ?? [],
        allowLocalBridge: Boolean(item.permissions.allowLocalBridge),
        prefersFingerprintBrowser: Boolean(
          item.requirements?.fingerprintBrowser ||
            item.auth.requireFingerprintBrowser ||
            (item.capabilities ?? []).some((c) => c.toLowerCase() === "fingerprint_browser")
        ),
        addedAllowedHosts,
        addedCookieHosts,
        addedReadableCookies,
        addedLocalBridge,
        grantedCookies: inst
          ? (item.auth.readableCookieNames ?? []).filter((c) =>
              (inst.grantedReadableCookies ?? []).includes(c)
            )
          : [],
        grantedLocalBridge: Boolean(inst?.grantedLocalBridge && item.permissions.allowLocalBridge),
      };
      m.error = undefined;
      render();
    });
  });

  document.querySelectorAll<HTMLInputElement>("[data-plugin-grant-cookie]").forEach((chk) => {
    chk.addEventListener("change", () => {
      const m = getModal();
      if (!m || !m.pendingConfirm) return;
      const ck = chk.dataset.pluginGrantCookie ?? "";
      if (!ck) return;
      const set = new Set(m.pendingConfirm.grantedCookies);
      if (chk.checked) set.add(ck);
      else set.delete(ck);
      m.pendingConfirm.grantedCookies = Array.from(set);
    });
  });
  document.querySelector<HTMLInputElement>("#plugin-grant-bridge-chk")?.addEventListener("change", (ev) => {
    const m = getModal();
    if (m && m.pendingConfirm) {
      m.pendingConfirm.grantedLocalBridge = (ev.currentTarget as HTMLInputElement).checked;
    }
  });
  document.querySelector("#plugin-confirm-cancel-btn")?.addEventListener("click", () => {
    const m = getModal();
    if (m && !m.busy) {
      m.pendingConfirm = null;
      render();
    }
  });
  document.querySelector("#plugin-confirm-install-btn")?.addEventListener("click", async () => {
    const m = getModal();
    if (!m || m.busy || !m.pendingConfirm) return;
    const pc = m.pendingConfirm;
    const granted: GrantedPluginPermissions = {
      readableCookies: pc.grantedCookies,
      allowLocalBridge: pc.grantedLocalBridge,
    };
    m.busy = true;
    m.error = undefined;
    render();
    try {
      const nextSnap =
        pc.action === "market"
          ? await installAgentPluginFromMarket(pc.pluginId ?? "", pc.sourceUrl ?? null, granted)
          : pc.action === "import"
            ? await importAgentPluginPackage(pc.filePath ?? "", granted)
            : await mountDevAgentPlugin(pc.dirPath ?? "", granted);
      const cur = getModal();
      if (cur) {
        cur.snapshot = nextSnap;
        cur.pendingConfirm = null;
        if (pc.action === "import") cur.importPathDraft = "";
        if (pc.action === "dev") cur.devDirDraft = "";
        cur.tab = "installed";
        cur.notice = t("插件「{0}」安装成功", pc.name);
      }
    } catch (err) {
      const cur = getModal();
      if (cur) cur.error = String(err);
    } finally {
      const cur = getModal();
      if (cur) {
        cur.busy = false;
        render();
      }
    }
  });

  document.querySelector("#plugin-pick-file-btn")?.addEventListener("click", async () => {
    const currentModal = getModal();
    if (!currentModal || currentModal.busy) return;
    currentModal.busy = true;
    currentModal.error = undefined;
    render();
    try {
      const picked = await pickAgentPluginPackage();
      if (getModal() === currentModal && picked) {
        currentModal.importPathDraft = picked;
      }
    } catch (err) {
      if (getModal() === currentModal) currentModal.error = String(err);
    } finally {
      if (getModal() === currentModal) {
        currentModal.busy = false;
        render();
      }
    }
  });

  document.querySelector("#plugin-pick-dir-btn")?.addEventListener("click", async () => {
    const currentModal = getModal();
    if (!currentModal || currentModal.busy) return;
    currentModal.busy = true;
    currentModal.error = undefined;
    render();
    try {
      const picked = await pickAgentPluginDirectory(currentModal.devDirDraft.trim() || null);
      if (getModal() === currentModal && picked) {
        currentModal.devDirDraft = picked;
      }
    } catch (err) {
      if (getModal() === currentModal) currentModal.error = String(err);
    } finally {
      if (getModal() === currentModal) {
        currentModal.busy = false;
        render();
      }
    }
  });

  document.querySelector("#plugin-import-btn")?.addEventListener("click", async () => {
    const m = getModal();
    if (!m || m.busy) return;
    const fp = m.importPathDraft.trim();
    if (!fp) {
      m.error = t("请先输入插件包文件路径");
      render();
      return;
    }
    m.busy = true;
    m.error = undefined;
    render();
    try {
      const preview = await previewLocalAgentPlugin(fp);
      const cur = getModal();
      if (cur) {
        const inst = cur.snapshot?.installed.find((p) => p.id === preview.id);
        cur.pendingConfirm = {
          action: "import",
          pluginId: preview.id,
          filePath: fp,
          name: preview.name,
          version: preview.version,
          alreadyInstalledVersion: preview.alreadyInstalledVersion ?? null,
          trustLevel: "unverified",
          mode: preview.mode,
          allowedHosts: preview.allowedHosts ?? [],
          cookieHosts: preview.cookieHosts ?? [],
          readableCookieNames: preview.readableCookieNames ?? [],
          allowLocalBridge: Boolean(preview.allowLocalBridge),
          prefersFingerprintBrowser: Boolean(preview.prefersFingerprintBrowser),
          hasProtocolScript: Boolean(preview.hasProtocolScript),
          settingsFieldCount: preview.settingsFieldCount ?? 0,
          addedAllowedHosts: preview.addedAllowedHosts ?? [],
          addedCookieHosts: preview.addedCookieHosts ?? [],
          addedReadableCookies: preview.addedReadableCookies ?? [],
          addedLocalBridge: Boolean(preview.addedLocalBridge),
          grantedCookies: inst
            ? (preview.readableCookieNames ?? []).filter((c) =>
                (inst.grantedReadableCookies ?? []).includes(c)
              )
            : [],
          grantedLocalBridge: Boolean(inst?.grantedLocalBridge && preview.allowLocalBridge),
        };
      }
    } catch (err) {
      const cur = getModal();
      if (cur) cur.error = String(err);
    } finally {
      const cur = getModal();
      if (cur) {
        cur.busy = false;
        render();
      }
    }
  });

  document.querySelector("#plugin-dev-mount-btn")?.addEventListener("click", async () => {
    const m = getModal();
    if (!m || m.busy) return;
    const dp = m.devDirDraft.trim();
    if (!dp) {
      m.error = t("请先输入开发目录路径");
      render();
      return;
    }
    m.busy = true;
    m.error = undefined;
    render();
    try {
      const preview = await previewDevAgentPlugin(dp);
      const cur = getModal();
      if (cur) {
        const inst = cur.snapshot?.installed.find((p) => p.id === preview.id);
        cur.pendingConfirm = {
          action: "dev",
          pluginId: preview.id,
          dirPath: dp,
          name: preview.name,
          version: preview.version,
          alreadyInstalledVersion: preview.alreadyInstalledVersion ?? null,
          trustLevel: "unverified",
          mode: preview.mode,
          allowedHosts: preview.allowedHosts ?? [],
          cookieHosts: preview.cookieHosts ?? [],
          readableCookieNames: preview.readableCookieNames ?? [],
          allowLocalBridge: Boolean(preview.allowLocalBridge),
          prefersFingerprintBrowser: Boolean(preview.prefersFingerprintBrowser),
          hasProtocolScript: Boolean(preview.hasProtocolScript),
          settingsFieldCount: preview.settingsFieldCount ?? 0,
          addedAllowedHosts: preview.addedAllowedHosts ?? [],
          addedCookieHosts: preview.addedCookieHosts ?? [],
          addedReadableCookies: preview.addedReadableCookies ?? [],
          addedLocalBridge: Boolean(preview.addedLocalBridge),
          grantedCookies: inst
            ? (preview.readableCookieNames ?? []).filter((c) =>
                (inst.grantedReadableCookies ?? []).includes(c)
              )
            : [],
          grantedLocalBridge: Boolean(inst?.grantedLocalBridge && preview.allowLocalBridge),
        };
      }
    } catch (err) {
      const cur = getModal();
      if (cur) cur.error = String(err);
    } finally {
      const cur = getModal();
      if (cur) {
        cur.busy = false;
        render();
      }
    }
  });

  document.querySelector("#plugin-source-add-btn")?.addEventListener("click", async () => {
    const m = getModal();
    if (!m || m.busy) return;
    const name = m.sourceNameDraft.trim();
    const url = m.sourceUrlDraft.trim();
    if (!name || !url) {
      m.error = t("请输入源名称和 HTTPS 地址");
      render();
      return;
    }
    m.busy = true;
    m.error = undefined;
    render();
    try {
      const nextSnap = await upsertThirdPartyPluginSource(name, url);
      const cur = getModal();
      if (cur) {
        cur.snapshot = nextSnap;
        cur.sourceNameDraft = "";
        cur.sourceUrlDraft = "";
        cur.notice = t("已添加第三方插件源");
      }
    } catch (err) {
      const cur = getModal();
      if (cur) cur.error = String(err);
    } finally {
      const cur = getModal();
      if (cur) {
        cur.busy = false;
        render();
      }
    }
  });

  document.querySelectorAll<HTMLButtonElement>("[data-plugin-source-remove]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const m = getModal();
      if (!m || m.busy) return;
      const sourceId = btn.dataset.pluginSourceRemove;
      if (!sourceId) return;
      m.busy = true;
      m.error = undefined;
      render();
      try {
        const nextSnap = await removeThirdPartyPluginSource(sourceId);
        const cur = getModal();
        if (cur) {
          cur.snapshot = nextSnap;
          const curSourceUrl = cur.selectedSourceUrl;
          if (curSourceUrl && !nextSnap.sources.some((s) => s.url === curSourceUrl)) {
            cur.selectedSourceUrl = "";
          }
        }
      } catch (err) {
        const cur = getModal();
        if (cur) cur.error = String(err);
      } finally {
        const cur = getModal();
        if (cur) {
          cur.busy = false;
          render();
        }
      }
    });
  });
}
