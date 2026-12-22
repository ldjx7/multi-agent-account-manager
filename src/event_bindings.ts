import type { MainRuntimeContext, ModalMode, SettingsTab, MobileTab, DesktopTab, DesktopSplitViewMode, DesktopChatSortMode, DirectDraftAttachment, ProxyPoolNodeTestResult, ProxyPoolSubLatency, BatchImportAccountsUiResult, DesktopSocialSwitchMode } from "./main";
import type { ManagerSnapshot, ProviderInfo, ExternalAgentKind, SubscriptionNode, PromptTemplate, CloudAccountDevicesResponse, CloudSyncProvider, ProviderId, ExternalAgentRecord, AccountKey, GroupTaskCardStatus, GroupWorkflowMode, PickedLocalAttachment, BrowserBridgeStatus, ImChannelRuntimeStatus, ProLicenseStatusSnapshot, SelfHostedDeviceInfo, CloudSyncTestResult, CloudSyncPushResult, ImportSyncBundleResponse, CloudSyncConfigQrResult, ScanQrResult, LanSyncShareInfo, ExportSyncBundleResponse, ProxyPool, ProxyTestResult, DiagnosticPreview, DiagnosticSubmitResult, BrowserBridgeUpdateResponse, SiteAdaptersSnapshot, GroupRelayTemplate, DesktopQueueStatus, ComputerUseApprovalMode, DesktopPermissionStatus, LocalMcpStatus, McpTransportKind, McpServerConfig, McpToolTestResult, LocalGatewayPool, LocalGatewayConfig, LocalGatewayStatus, GatewayRoutingStrategy, LocalGatewayPoolTestResult, ThemeMode, AppearanceDensity } from "./types";
import type { BatchCookieItemDraft } from "./batch_cookie_parser";

export function bindEvents(__mainRuntimeContext: MainRuntimeContext, state: ManagerSnapshot, provider: ProviderInfo): void {
  const openAccountModal = async () => {
    if (__mainRuntimeContext.modal.kind !== "none") return;
    const acct = __mainRuntimeContext.snapshot?.cloudAccount;
    const loggedIn = Boolean(acct?.loggedIn);
    const defaultUrl =
      acct?.serverUrl?.trim() ||
      __mainRuntimeContext.snapshot?.officialServerUrl?.trim() ||
      (__mainRuntimeContext.snapshot?.settings.webdav?.provider === "self_hosted"
        ? __mainRuntimeContext.snapshot.settings.webdav.url?.trim() || ""
        : "");
    const nextModal: Extract<ModalMode, { kind: "account" }> = {
      kind: "account",
      authTab: "login",
      username: acct?.username || "",
      password: "",
      confirmPassword: "",
      inviteCode: "",
      serverUrl: defaultUrl,
      showAdvancedServer: !__mainRuntimeContext.snapshot?.officialServerUrl?.trim() && Boolean(defaultUrl),
      proCode: "",
      busy: false,
      proBusy: false,
      devicesBusy: loggedIn,
      revokingDeviceId: null,
      devices: null,
      maxDevices: acct?.maxDevices || 0,
    };
    await __mainRuntimeContext.setModal(nextModal);
    if (loggedIn) {
      const opSeq = __mainRuntimeContext.accountAuthOpSeq;
      await __mainRuntimeContext.syncProLicenseStatus(true);
      if (opSeq !== __mainRuntimeContext.accountAuthOpSeq) return;
      try {
        const res = await __mainRuntimeContext.invoke<CloudAccountDevicesResponse>("account_list_devices");
        const freshSnap = await __mainRuntimeContext.invoke<ManagerSnapshot>("get_manager_state");
        if (opSeq !== __mainRuntimeContext.accountAuthOpSeq || !freshSnap.cloudAccount?.loggedIn) return;
        __mainRuntimeContext.snapshot = freshSnap;
        if ((__mainRuntimeContext.modal as ModalMode) === nextModal) {
          nextModal.devices = res.devices;
          nextModal.maxDevices = res.maxDevices;
          nextModal.devicesBusy = false;
          __mainRuntimeContext.render();
        }
      } catch (err) {
        if (opSeq !== __mainRuntimeContext.accountAuthOpSeq) return;
        if ((__mainRuntimeContext.modal as ModalMode) === nextModal) {
          nextModal.devicesBusy = false;
          nextModal.error = String(err);
          __mainRuntimeContext.render();
        }
      }
    } else {
      const opSeq = __mainRuntimeContext.accountAuthOpSeq;
      const prevProSig = JSON.stringify(__mainRuntimeContext.proLicenseStatus ?? null);
      void __mainRuntimeContext.syncProLicenseStatus(false).then((nextPro) => {
        if (opSeq !== __mainRuntimeContext.accountAuthOpSeq || (__mainRuntimeContext.modal as ModalMode) !== nextModal) return;
        if (JSON.stringify(nextPro ?? null) !== prevProSig) {
          __mainRuntimeContext.render();
        }
      });
    }
  };

  const openSyncModal = async () => {
    if (__mainRuntimeContext.modal.kind !== "none") return;
    __mainRuntimeContext.trackFeature("modal.sync");
    let savedRelay = "";
    try {
      savedRelay = localStorage.getItem("maam_sync_relay_url") || "";
    } catch {
    }
    const w = state.settings.webdav;
    const savedIncludeProxy = __mainRuntimeContext.loadSavedIncludeProxy(Boolean(w?.autoIncludeProxy));
    const savedIncludeFullConfig = __mainRuntimeContext.loadSavedIncludeFullConfig(Boolean(w?.autoIncludeFullConfig));
    const initialCloudMode: "official" | "self_hosted" | "webdav" = __mainRuntimeContext.shouldShowOfficialSyncPanel(state)
      ? "official"
      : __mainRuntimeContext.normalizeCloudProviderUi(w?.provider);
    const initialCloudProvider: CloudSyncProvider =
      initialCloudMode === "webdav" ? "webdav" : "self_hosted";
    const preferCloudTab = Boolean(
      (w?.provider === "self_hosted" && (w.url?.trim() || w.authToken?.trim())) ||
        w?.autoSyncEnabled
    );
    await __mainRuntimeContext.setModal({
      kind: "sync",
      tab: preferCloudTab ? "webdav" : "lan",
      includeProxy: savedIncludeFullConfig ? true : savedIncludeProxy,
      includeFullConfig: savedIncludeFullConfig,
      selectedAccountKeys: state.accounts.map((a) => `${a.providerId}:${a.uuid}`),
      accountPickerExpanded: false,
      relayEnabled: false,
      relayUrlDraft: savedRelay || __mainRuntimeContext.snapshot?.officialRelayUrl || "",
      lanSharePassDraft: "",
      lanShareInfo: null,
      lanPullAddrDraft: "",
      lanPullPassDraft: "",
      cloudMode: initialCloudMode,
      cloudProvider: initialCloudProvider,
      webdavUrlDraft:
        initialCloudMode === "official" && state.cloudAccount?.loggedIn
          ? state.cloudAccount.serverUrl
          : state.settings.webdav?.url || state.officialServerUrl || "",
      webdavUserDraft:
        initialCloudMode === "official" && state.cloudAccount?.loggedIn
          ? state.cloudAccount.username
          : state.settings.webdav?.username ?? "",
      webdavPassDraft: state.settings.webdav?.password ?? "",
      webdavFilenameDraft: state.settings.webdav?.filename || "maam-sync.maam",
      cloudAuthHeaderDraft: state.settings.webdav?.authHeaderName ?? "",
      cloudAuthTokenDraft: state.settings.webdav?.authToken ?? "",
      cloudGistIdDraft: state.settings.webdav?.gistId ?? "",
      cloudSlotIdDraft: state.settings.webdav?.slotId || "default",
      webdavSyncPassDraft: state.settings.webdav?.syncPassphrase ?? "",
      webdavAutoEnabled: Boolean(state.settings.webdav?.autoSyncEnabled),
      webdavAutoPullStartup: state.settings.webdav?.autoPullOnStartup ?? true,
      cloudAutoPushOnAuth: state.settings.webdav?.autoPushOnAuth ?? true,
      cloudAutoPullOnResume: state.settings.webdav?.autoPullOnResume ?? true,
      webdavAutoIntervalMins: state.settings.webdav?.autoPushIntervalMins ?? 15,
      webdavAutoIncludeProxy: savedIncludeFullConfig ? true : savedIncludeProxy,
      webdavAutoIncludeFullConfig: savedIncludeFullConfig,
      selfHostedAuthMode: "login",
      selfHostedPassDraft: "",
      selfHostedInviteDraft: "",
      selfHostedRealtimeEnabled: state.settings.webdav?.syncRealtimeEnabled ?? true,
      selfHostedDevicesOpen: false,
      selfHostedDevices: null,
      cloudConfigQr: null,
      cloudConfigImportDraft: "",
      webdavHint: undefined,
      fileExportPassDraft: "",
      fileExportResult: null,
      fileImportJsonDraft: "",
      fileImportPassDraft: "",
      importSummary: null,
    });
  };

  const openAddModalForProvider = async (targetPid: ProviderId) => {
    if (__mainRuntimeContext.isUnsupportedProviderId(targetPid, state)) return;
    await __mainRuntimeContext.setModal({
      kind: "add",
      providerId: targetPid,
      draft: "",
      proxyDraft: "",
      proxyViaRelayDraft: false,
      proxyPoolIdDraft: "",
      proxyPoolNodeIdDraft: "",
      timezoneDraft: "",
      cookieDraft: "",
    });
  };

  const openAccountSession = async (targetPid: ProviderId, uuid: string) => {
    if (__mainRuntimeContext.modal.kind !== "none" || state.conflicts.length > 0) return;
    __mainRuntimeContext.clearUnreadForTarget(__mainRuntimeContext.unreadKeyForAccount(targetPid, uuid));
    __mainRuntimeContext.touchChatActivity(
      targetPid === "api" || targetPid === "cli"
        ? `ext:${uuid}`
        : `acc:${targetPid}:${uuid}`
    );
    __mainRuntimeContext.directTopicsOpen = false;
    if (
      __mainRuntimeContext.viewMode === "provider" &&
      !state.activeGroupId &&
      state.activeAccount?.providerId === targetPid &&
      state.activeAccount?.uuid === uuid &&
      !__mainRuntimeContext.isMobilePlatform(state.platform)
    ) {
      __mainRuntimeContext.rerenderPreservingScroll();
      return;
    }
    const targetAccount = state.accounts.find(
      (a) => a.providerId === targetPid && a.uuid === uuid
    );
    const alreadyWarm = state.warmAccounts.some(
      (k) => k.providerId === targetPid && k.uuid === uuid
    );
    if (__mainRuntimeContext.usesNativeDirectStage(targetAccount)) {
      __mainRuntimeContext.cueStageError = "";
    }
    const ok = await __mainRuntimeContext.callCommand(
      "switch_account",
      { providerId: targetPid, uuid },
      alreadyWarm || __mainRuntimeContext.usesNativeDirectStage(targetAccount)
        ? null
        : { providerId: targetPid, uuid }
    );
    if (ok && __mainRuntimeContext.isMobilePlatform(state.platform)) {
      const refreshed = __mainRuntimeContext.snapshot?.accounts.find(
        (a) => a.providerId === targetPid && a.uuid === uuid
      );
      if (__mainRuntimeContext.usesNativeDirectStage(refreshed)) {
        await __mainRuntimeContext.setModal({ kind: "cue-auth", providerId: targetPid, uuid });
      }
    }
  };

  const openExternalDirectSession = async (ext: ExternalAgentRecord) => {
    const pid: ProviderId = ext.kind === "openai_api" ? "api" : "cli";
    __mainRuntimeContext.clearUnreadForTarget(__mainRuntimeContext.unreadKeyForAccount(pid, ext.id));
    __mainRuntimeContext.directTopicsOpen = false;
    __mainRuntimeContext.cueStageError = "";
    __mainRuntimeContext.viewMode = "provider";
    const ok = await __mainRuntimeContext.callCommand("switch_account", { providerId: pid, uuid: ext.id }, null);
    if (ok) {
      await __mainRuntimeContext.setModal({ kind: "cue-auth", providerId: pid, uuid: ext.id });
    }
  };

  document.querySelectorAll<HTMLElement>("[data-mobile-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.dataset.mobileTab as MobileTab | undefined;
      if (!next || __mainRuntimeContext.mobileTab === next) return;
      __mainRuntimeContext.mobileTab = next;
      __mainRuntimeContext.mobileQuickMenuOpen = false;
      __mainRuntimeContext.mobileGroupToolsOpen = false;
      __mainRuntimeContext.mobileGroupListOpen = true;
      __mainRuntimeContext.render();
    });
  });

  document.querySelectorAll<HTMLElement>("[data-toggle-qq-group]").forEach((head) => {
    head.addEventListener("click", (ev) => {
      if ((ev.target as HTMLElement | null)?.closest(".reorder-stack")) return;
      const groupKey = head.dataset.toggleQqGroup;
      if (!groupKey) return;
      if (__mainRuntimeContext.mobileCollapsedGroups.has(groupKey)) {
        __mainRuntimeContext.mobileCollapsedGroups.delete(groupKey);
      } else {
        __mainRuntimeContext.mobileCollapsedGroups.add(groupKey);
      }
      __mainRuntimeContext.saveCollapsedMobileGroups();
      __mainRuntimeContext.rerenderPreservingScroll();
    });
  });

  document.querySelector("#mobile-quick-menu-btn")?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    __mainRuntimeContext.mobileQuickMenuOpen = !__mainRuntimeContext.mobileQuickMenuOpen;
    __mainRuntimeContext.rerenderPreservingScroll();
  });

  document.querySelector("#mobile-quick-backdrop")?.addEventListener("click", () => {
    __mainRuntimeContext.mobileQuickMenuOpen = false;
    __mainRuntimeContext.rerenderPreservingScroll();
  });

  document.querySelectorAll<HTMLElement>("[data-quick-add-provider]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const targetPid = btn.dataset.quickAddProvider as ProviderId | undefined;
      __mainRuntimeContext.mobileQuickMenuOpen = false;
      if (!targetPid) return;
      await openAddModalForProvider(targetPid);
    });
  });

  document.querySelectorAll<HTMLElement>("[data-quick-action]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const action = btn.dataset.quickAction;
      __mainRuntimeContext.mobileQuickMenuOpen = false;
      if (action === "create-group") {
        await __mainRuntimeContext.openCreateGroupModal(state);
      } else if (action === "external") {
        await __mainRuntimeContext.openExternalAgentsModal();
      } else if (action === "sync") {
        await openSyncModal();
      }
    });
  });

  const mobileMsgSearchInput = document.querySelector<HTMLInputElement>("#mobile-messages-search");
  mobileMsgSearchInput?.addEventListener("input", () => {
    __mainRuntimeContext.mobileMessagesQuery = mobileMsgSearchInput.value;
    __mainRuntimeContext.rerenderPreservingScroll();
  });

  document.querySelector("#mobile-messages-search-clear")?.addEventListener("click", () => {
    __mainRuntimeContext.mobileMessagesQuery = "";
    __mainRuntimeContext.rerenderPreservingScroll();
  });

  const mobileSearchInput = document.querySelector<HTMLInputElement>("#mobile-contact-search");
  mobileSearchInput?.addEventListener("input", () => {
    __mainRuntimeContext.mobileContactQuery = mobileSearchInput.value;
    __mainRuntimeContext.rerenderPreservingScroll();
  });

  document.querySelector("#mobile-contact-search-clear")?.addEventListener("click", () => {
    __mainRuntimeContext.mobileContactQuery = "";
    __mainRuntimeContext.rerenderPreservingScroll();
  });

  document.querySelector("#mobile-goto-contacts-btn")?.addEventListener("click", () => {
    __mainRuntimeContext.mobileTab = "contacts";
    __mainRuntimeContext.render();
  });

  document.querySelectorAll<HTMLElement>("[data-mobile-ext-chat-id]").forEach((row) => {
    row.addEventListener("click", async (ev) => {
      if (
        (ev.target as HTMLElement | null)?.closest(".mob-drag-handle, [data-desktop-pin-id]") ||
        Date.now() < __mainRuntimeContext.suppressMobileRowClickUntilMs
      ) {
        return;
      }
      if (__mainRuntimeContext.modal.kind !== "none") return;
      const eid = row.dataset.mobileExtChatId;
      const ext = __mainRuntimeContext.findDirectExternalAgentById(state, eid);
      if (ext) {
        await openExternalDirectSession(ext);
      }
    });
  });

    document.querySelectorAll<HTMLElement>("[data-desktop-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.dataset.desktopTab as DesktopTab | undefined;
      if (!next) return;
      __mainRuntimeContext.trackFeature(`tab.${next}`);
      __mainRuntimeContext.changeDesktopTab(next);
      __mainRuntimeContext.desktopRailAiPage = 0;
      __mainRuntimeContext.desktopQuickMenuOpen = false;
      const extTab = __mainRuntimeContext.findDesktopExtensionTab(next);
      if (extTab && __mainRuntimeContext.snapshot) {
        extTab.onSelect?.(__mainRuntimeContext.buildDesktopExtensionContext(__mainRuntimeContext.snapshot));
      }
      __mainRuntimeContext.lastSyncedDesktopLayoutKey = "";
      __mainRuntimeContext.syncDesktopOverlayActive();
      __mainRuntimeContext.rerenderPreservingScroll();
      __mainRuntimeContext.syncDesktopLeftPaneWidthToBackend(true);
    });
  });

  document.querySelectorAll<HTMLElement>("[data-split-view-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.dataset.splitViewMode as DesktopSplitViewMode | undefined;
      if (mode === "both" || mode === "left" || mode === "right") {
        __mainRuntimeContext.setDesktopSplitViewMode(mode);
      }
    });
  });

  document.querySelectorAll<HTMLElement>("[data-collapse-split-side]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const side = btn.dataset.collapseSplitSide;
      if (side === "left") {
        __mainRuntimeContext.setDesktopSplitViewMode("right");
      } else if (side === "right") {
        __mainRuntimeContext.setDesktopSplitViewMode("left");
      }
    });
  });

  document.querySelectorAll<HTMLElement>("[data-expand-split-side]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      __mainRuntimeContext.setDesktopSplitViewMode("both");
    });
  });

  document.querySelectorAll<HTMLElement>("#desktop-close-split-social-btn, [data-close-split-social='1']").forEach((btn) => {
    btn.addEventListener("click", () => {
      __mainRuntimeContext.setDesktopSplitViewMode("left");
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-toggle-split-social-list='1']").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      __mainRuntimeContext.desktopSplitSocialListVisible = !__mainRuntimeContext.desktopSplitSocialListVisible;
      __mainRuntimeContext.saveDesktopSplitSocialState();
      __mainRuntimeContext.lastSyncedDesktopLayoutKey = "";
      __mainRuntimeContext.rerenderPreservingScroll();
      __mainRuntimeContext.syncDesktopLeftPaneWidthToBackend(true);
    });
  });

  document.querySelector<HTMLInputElement>("#fp-split-list-search")?.addEventListener("input", (ev) => {
    __mainRuntimeContext.desktopSplitSocialSearchQuery = (ev.currentTarget as HTMLInputElement).value;
    __mainRuntimeContext.rerenderPreservingScroll();
  });

  document.querySelector("#fp-split-list-search-clear")?.addEventListener("click", () => {
    __mainRuntimeContext.desktopSplitSocialSearchQuery = "";
    __mainRuntimeContext.rerenderPreservingScroll();
  });

  document.querySelector("#fp-split-list-plus-btn")?.addEventListener("click", () => {
    const socialTab = __mainRuntimeContext.findSplitExtensionTab();
    if (socialTab && __mainRuntimeContext.snapshot) {
      socialTab.onPlusClick(__mainRuntimeContext.buildDesktopExtensionContext(__mainRuntimeContext.snapshot));
    }
  });

  document.querySelector("#fp-split-rail-expand-btn")?.addEventListener("click", () => {
    if (!__mainRuntimeContext.snapshot || __mainRuntimeContext.isMobilePlatform(__mainRuntimeContext.snapshot.platform)) return;
    __mainRuntimeContext.setDesktopSplitViewMode(__mainRuntimeContext.desktopSplitViewMode === "right" ? "both" : "right");
  });

  const splitResizerEl = document.querySelector<HTMLElement>("#wx-split-resizer");
  if (splitResizerEl) {
    splitResizerEl.addEventListener("pointerdown", (startEv) => {
      if (startEv.button !== 0 || __mainRuntimeContext.modal.kind !== "none") return;
      startEv.preventDefault();
      startEv.stopPropagation();
      const paneEl = document.querySelector<HTMLElement>(".wx-split-social-pane");
      if (!paneEl) return;
      const pointerId = startEv.pointerId;
      try {
        splitResizerEl.setPointerCapture(pointerId);
      } catch {}
      const startX = startEv.clientX;
      const measuredW = paneEl.getBoundingClientRect().width;
      const startWidth = measuredW > 0 ? measuredW : __mainRuntimeContext.computeDesktopSplitLayout().splitWidth;
      document.body.classList.add("wx-split-dragging");
      let cleaned = false;
      const onMove = (moveEv: PointerEvent) => {
        const delta = startX - moveEv.clientX;
        const { maxAllowed, minPaneW } = __mainRuntimeContext.computeDesktopSplitLayout();
        __mainRuntimeContext.desktopSplitSocialWidth = Math.max(minPaneW, Math.min(maxAllowed, Math.round(startWidth + delta)));
        paneEl.style.width = `${__mainRuntimeContext.desktopSplitSocialWidth}px`;
        paneEl.style.minWidth = `${minPaneW}px`;
        paneEl.style.flex = `0 0 ${__mainRuntimeContext.desktopSplitSocialWidth}px`;
        __mainRuntimeContext.lastSyncedDesktopLayoutKey = "";
        __mainRuntimeContext.syncDesktopLeftPaneWidthToBackend(false);
      };
      const cleanupDrag = () => {
        if (cleaned) return;
        cleaned = true;
        splitResizerEl.removeEventListener("pointermove", onMove);
        splitResizerEl.removeEventListener("pointerup", cleanupDrag);
        splitResizerEl.removeEventListener("pointercancel", cleanupDrag);
        window.removeEventListener("blur", cleanupDrag);
        try {
          if (splitResizerEl.hasPointerCapture(pointerId)) {
            splitResizerEl.releasePointerCapture(pointerId);
          }
        } catch {}
        document.body.classList.remove("wx-split-dragging");
        __mainRuntimeContext.saveDesktopSplitSocialState();
        __mainRuntimeContext.lastSyncedDesktopLayoutKey = "";
        __mainRuntimeContext.syncDesktopLeftPaneWidthToBackend(true);
      };
      splitResizerEl.addEventListener("pointermove", onMove);
      splitResizerEl.addEventListener("pointerup", cleanupDrag);
      splitResizerEl.addEventListener("pointercancel", cleanupDrag);
      window.addEventListener("blur", cleanupDrag);
    });
  }

  document.querySelectorAll<HTMLElement>("[data-dock-domain]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const domain = btn.dataset.dockDomain;
      if (!domain) return;
      __mainRuntimeContext.desktopQuickMenuOpen = false;
      __mainRuntimeContext.desktopRailAiPage = 0;
      if (domain === "ai") {
        if (__mainRuntimeContext.findDesktopExtensionTab(__mainRuntimeContext.desktopTab)) {
          __mainRuntimeContext.changeDesktopTab("chats");
        }
      } else {
        __mainRuntimeContext.changeDesktopTab(domain);
        const extTab = __mainRuntimeContext.findDesktopExtensionTab(domain);
        if (extTab && __mainRuntimeContext.snapshot) {
          extTab.onSelect?.(__mainRuntimeContext.buildDesktopExtensionContext(__mainRuntimeContext.snapshot));
        }
      }
      __mainRuntimeContext.lastSyncedDesktopLayoutKey = "";
      __mainRuntimeContext.syncDesktopOverlayActive();
      __mainRuntimeContext.rerenderPreservingScroll();
      __mainRuntimeContext.syncDesktopLeftPaneWidthToBackend(true);
    });
  });

  document.querySelectorAll<HTMLElement>("[data-toggle-social-rail-dock]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.toggleSocialRailDock;
      if (target === "split" || target === "rail") {
        __mainRuntimeContext.setDesktopSocialSwitchMode(target);
      }
    });
  });

  document.querySelector("#glass-cmd-palette-btn")?.addEventListener("click", () => {
    void __mainRuntimeContext.setModal({ kind: "command-palette", query: "" }).then(() => {
      document.querySelector<HTMLInputElement>("#cmd-palette-input")?.focus();
    });
  });

  document.querySelectorAll<HTMLElement>("[data-chat-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.dataset.chatFilter;
      if (!next || __mainRuntimeContext.isUnsupportedProviderId(next, __mainRuntimeContext.snapshot)) return;
      const isDesktop = Boolean(__mainRuntimeContext.snapshot && !__mainRuntimeContext.isMobilePlatform(__mainRuntimeContext.snapshot.platform));
      const leftWasCollapsed = isDesktop && !__mainRuntimeContext.isDesktopSplitLeftVisible();
      const listWasCollapsed = isDesktop && !__mainRuntimeContext.desktopSidebarLayout.listVisible;
      const needSwitchFromOtherTab = isDesktop && __mainRuntimeContext.desktopTab !== "chats";
      const curSnap = __mainRuntimeContext.snapshot;

      type FilterSwitch =
        | { kind: "group"; groupId: string }
        | {
            kind: "account";
            providerId: ProviderId;
            uuid: string;
            warm: boolean;
          }
        | null;
      const resolveTargetSwitch = (): FilterSwitch => {
        if (!isDesktop || !curSnap || next === "all") return null;
        if (next === "group") {
          const activeExists = curSnap.groupChats.some((g) => g.id === curSnap.activeGroupId);
          if (__mainRuntimeContext.viewMode === "groups" && activeExists) return null;
          const firstGroup = curSnap.groupChats[0];
          return firstGroup ? { kind: "group", groupId: firstGroup.id } : null;
        }
        if (next === "external") {
          if (__mainRuntimeContext.viewMode === "provider" && curSnap.activeAccount && __mainRuntimeContext.isExternalProviderId(curSnap.activeAccount.providerId)) {
            return null;
          }
          const firstExt = (curSnap.externalAgents ?? [])[0];
          if (!firstExt) return null;
          const pid: ProviderId = firstExt.kind === "openai_api" ? "api" : "cli";
          return { kind: "account", providerId: pid, uuid: firstExt.id, warm: true };
        }
        if (
          __mainRuntimeContext.viewMode === "provider" &&
          curSnap.activeAccount?.providerId === next &&
          curSnap.activeAccount
        ) {
          return null;
        }
        const candidates = curSnap.accounts.filter((a) => a.providerId === next);
        const picked =
          candidates.find((a) => a.authState === "authenticated") ?? candidates[0];
        if (!picked) return null;
        const alreadyWarm = curSnap.warmAccounts.some(
          (k) => k.providerId === picked.providerId && k.uuid === picked.uuid
        );
        return {
          kind: "account",
          providerId: picked.providerId,
          uuid: picked.uuid,
          warm: alreadyWarm || __mainRuntimeContext.usesNativeDirectStage(picked),
        };
      };

      const targetSwitch = resolveTargetSwitch();
      if (
        __mainRuntimeContext.chatPlatformFilter === next &&
        !needSwitchFromOtherTab &&
        !leftWasCollapsed &&
        !listWasCollapsed &&
        !targetSwitch
      ) {
        return;
      }
      __mainRuntimeContext.saveScrollPosition();
      const bar = btn.closest<HTMLElement>(".wx-chat-filter-bar");
      if (bar) __mainRuntimeContext.lastChatFilterBarScrollLeft = bar.scrollLeft;
      if (isDesktop) {
        __mainRuntimeContext.changeDesktopTab("chats");
        __mainRuntimeContext.desktopQuickMenuOpen = false;
        if (__mainRuntimeContext.desktopSplitViewMode === "right") {
          __mainRuntimeContext.desktopSplitViewMode = "both";
          __mainRuntimeContext.saveDesktopSplitSocialState();
        }
        if (!__mainRuntimeContext.desktopSidebarLayout.listVisible) {
          __mainRuntimeContext.desktopSidebarLayout.listVisible = true;
          __mainRuntimeContext.saveDesktopSidebarLayout();
        }
        __mainRuntimeContext.syncDesktopOverlayActive();
      }
      __mainRuntimeContext.setChatPlatformFilter(next);
      if (isDesktop && targetSwitch?.kind === "group") {
        __mainRuntimeContext.viewMode = "groups";
        __mainRuntimeContext.cueStageError = "";
        if (__mainRuntimeContext.snapshot) {
          __mainRuntimeContext.snapshot = { ...__mainRuntimeContext.snapshot, activeGroupId: targetSwitch.groupId, activeAccount: null };
        }
      }
      __mainRuntimeContext.scrollOffsets["desktop:chats"] = 0;
      __mainRuntimeContext.scrollOffsets["mobile:messages"] = 0;
      __mainRuntimeContext.render();
      __mainRuntimeContext.restoreScrollPosition();
      if (isDesktop) {
        __mainRuntimeContext.lastSyncedDesktopLayoutKey = "";
        __mainRuntimeContext.syncDesktopLeftPaneWidthToBackend(true);
        if (targetSwitch?.kind === "group") {
          void __mainRuntimeContext.callCommand("select_group_chat", { groupId: targetSwitch.groupId }, null);
        } else if (targetSwitch?.kind === "account") {
          __mainRuntimeContext.viewMode = "provider";
          __mainRuntimeContext.cueStageError = "";
          void __mainRuntimeContext.callCommand(
            "switch_account",
            { providerId: targetSwitch.providerId, uuid: targetSwitch.uuid },
            targetSwitch.warm
              ? null
              : { providerId: targetSwitch.providerId, uuid: targetSwitch.uuid }
          );
        }
      }
    });
  });

  document.querySelector("#chat-filter-config-btn")?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    const orderDraft = __mainRuntimeContext.buildAllChatPlatformFilterPills(state)
      .filter((p) => p.id !== "all")
      .map((p) => p.id);
    const hiddenDraft = __mainRuntimeContext.chatFilterPrefs.hidden.filter((id) => orderDraft.includes(id));
    void __mainRuntimeContext.setModal({
      kind: "chat-filter-config",
      orderDraft,
      hiddenDraft,
    });
  });

  document.querySelectorAll<HTMLInputElement>("[data-filter-toggle-id]").forEach((cb) => {
    cb.addEventListener("change", () => {
      if (__mainRuntimeContext.modal.kind !== "chat-filter-config") return;
      const id = cb.dataset.filterToggleId;
      if (!id) return;
      const nextHidden = new Set(__mainRuntimeContext.modal.hiddenDraft);
      if (cb.checked) nextHidden.delete(id);
      else nextHidden.add(id);
      __mainRuntimeContext.modal.hiddenDraft = [...nextHidden];
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-filter-move-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "chat-filter-config") return;
      const id = btn.dataset.filterMoveId;
      const dir = btn.dataset.filterMoveDir;
      if (!id || (dir !== "up" && dir !== "down")) return;
      const idx = __mainRuntimeContext.modal.orderDraft.indexOf(id);
      if (idx === -1) return;
      const targetIdx = dir === "up" ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= __mainRuntimeContext.modal.orderDraft.length) return;
      const next = [...__mainRuntimeContext.modal.orderDraft];
      [next[idx], next[targetIdx]] = [next[targetIdx], next[idx]];
      __mainRuntimeContext.modal.orderDraft = next;
      __mainRuntimeContext.rerenderPreservingScroll();
    });
  });

  document.querySelector("#chat-filter-reset-btn")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "chat-filter-config") return;
    __mainRuntimeContext.modal.orderDraft = __mainRuntimeContext.buildDefaultChatPlatformFilterPills(state)
      .filter((p) => p.id !== "all")
      .map((p) => p.id);
    __mainRuntimeContext.modal.hiddenDraft = [];
    __mainRuntimeContext.rerenderPreservingScroll();
  });

  document.querySelector("#chat-filter-save-btn")?.addEventListener("click", async () => {
    if (__mainRuntimeContext.modal.kind !== "chat-filter-config") return;
    __mainRuntimeContext.saveChatFilterPrefs({
      order: __mainRuntimeContext.modal.orderDraft,
      hidden: __mainRuntimeContext.modal.hiddenDraft,
    });
    if (__mainRuntimeContext.chatPlatformFilter !== "all" && __mainRuntimeContext.chatFilterPrefs.hidden.includes(__mainRuntimeContext.chatPlatformFilter)) {
      __mainRuntimeContext.setChatPlatformFilter("all");
    }
    await __mainRuntimeContext.setModal({ kind: "none" });
    __mainRuntimeContext.showInlineNotice(__mainRuntimeContext.t("已保存筛选栏设置"));
  });

  const desktopSearchInput = document.querySelector<HTMLInputElement>("#desktop-search-input");
  desktopSearchInput?.addEventListener("input", () => {
    __mainRuntimeContext.desktopSearchQuery = desktopSearchInput.value;
    __mainRuntimeContext.rerenderPreservingScroll();
  });

  document.querySelector("#desktop-search-clear")?.addEventListener("click", () => {
    __mainRuntimeContext.desktopSearchQuery = "";
    __mainRuntimeContext.rerenderPreservingScroll();
  });

  document.querySelector("#desktop-quick-plus-btn")?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    const extTab = __mainRuntimeContext.findDesktopExtensionTab(__mainRuntimeContext.desktopTab);
    if (extTab) {
      __mainRuntimeContext.desktopQuickMenuOpen = false;
      extTab.onPlusClick(__mainRuntimeContext.buildDesktopExtensionContext(state));
      return;
    }
    if (__mainRuntimeContext.desktopTab === "notes") {
      __mainRuntimeContext.desktopQuickMenuOpen = false;
      void __mainRuntimeContext.setModal({
        kind: "note-editor",
        noteId: null,
        titleDraft: "",
        contentDraft: "",
        tagsDraft: "",
        pinnedDraft: false,
        sourceLabelDraft: null,
        previewMode: false,
      });
      return;
    }
    if (__mainRuntimeContext.desktopTab === "pools") {
      __mainRuntimeContext.desktopQuickMenuOpen = false;
      void openProxyPoolModal({ createNew: true });
      return;
    }
    if (__mainRuntimeContext.desktopTab === "chats") {
      const effective = __mainRuntimeContext.resolveEffectiveChatFilter(__mainRuntimeContext.buildChatPlatformFilterPills(state));
      if (effective === "group") {
        __mainRuntimeContext.desktopQuickMenuOpen = false;
        void __mainRuntimeContext.openCreateGroupModal(state);
        return;
      }
      if (effective === "external") {
        __mainRuntimeContext.desktopQuickMenuOpen = false;
        void __mainRuntimeContext.openExternalAgentsModal();
        return;
      }
      if (effective !== "all") {
        __mainRuntimeContext.desktopQuickMenuOpen = false;
        void openAddModalForProvider(effective as ProviderId);
        return;
      }
    }
    __mainRuntimeContext.desktopQuickMenuOpen = !__mainRuntimeContext.desktopQuickMenuOpen;
    __mainRuntimeContext.rerenderPreservingScroll();
  });

  document.querySelector("#desktop-quick-backdrop")?.addEventListener("click", () => {
    __mainRuntimeContext.desktopQuickMenuOpen = false;
    __mainRuntimeContext.rerenderPreservingScroll();
  });

  document.querySelectorAll<HTMLElement>("[data-desktop-quick-add]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const targetPid = btn.dataset.desktopQuickAdd as ProviderId | undefined;
      __mainRuntimeContext.desktopQuickMenuOpen = false;
      if (!targetPid) return;
      await openAddModalForProvider(targetPid);
    });
  });

  document.querySelectorAll<HTMLElement>("[data-desktop-add-provider]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const targetPid = btn.dataset.desktopAddProvider as ProviderId | undefined;
      if (!targetPid) return;
      await openAddModalForProvider(targetPid);
    });
  });

  document.querySelectorAll<HTMLElement>("[data-desktop-quick-action]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const action = btn.dataset.desktopQuickAction;
      __mainRuntimeContext.desktopQuickMenuOpen = false;
      if (action === "create-group") {
        await __mainRuntimeContext.openCreateGroupModal(state);
      } else if (action === "new-note") {
        await __mainRuntimeContext.setModal({
          kind: "note-editor",
          noteId: null,
          titleDraft: "",
          contentDraft: "",
          tagsDraft: "",
          pinnedDraft: false,
          sourceLabelDraft: null,
          previewMode: false,
        });
      } else if (action === "custom-provider") {
        await __mainRuntimeContext.setModal({
          kind: "custom-provider",
          nameDraft: "",
          shortNameDraft: "",
          entryUrlDraft: "",
          allowedHostsDraft: "",
        });
      } else if (action === "external") {
        await __mainRuntimeContext.openExternalAgentsModal();
      } else if (action === "proxy-pool-create") {
        await openProxyPoolModal({ createNew: true });
      } else if (action === "proxy-pool") {
        await openProxyPoolModal();
      } else if (action === "sync") {
        await openSyncModal();
      }
    });
  });

  document.querySelectorAll<HTMLElement>("[data-edit-proxy-pool-id]").forEach((card) => {
    card.addEventListener("click", () => {
      const pid = card.dataset.editProxyPoolId;
      void openProxyPoolModal(pid ? { poolId: pid } : undefined);
    });
  });

  document.querySelectorAll<HTMLElement>("[data-toggle-desktop-group]").forEach((head) => {
    head.addEventListener("click", (ev) => {
      if ((ev.target as HTMLElement | null)?.closest(".reorder-stack")) return;
      const groupKey = head.dataset.toggleDesktopGroup;
      if (!groupKey) return;
      __mainRuntimeContext.toggleDesktopCollapsedGroup(groupKey);
      __mainRuntimeContext.rerenderPreservingScroll();
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-chat-sort-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next: DesktopChatSortMode = btn.dataset.chatSortMode === "recent" ? "recent" : "manual";
      if (__mainRuntimeContext.desktopChatSortMode === next) return;
      __mainRuntimeContext.desktopChatSortMode = next;
      __mainRuntimeContext.saveDesktopChatSortMode(next);
      __mainRuntimeContext.rerenderPreservingScroll();
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-chat-sort-toggle]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const next: DesktopChatSortMode = __mainRuntimeContext.desktopChatSortMode === "recent" ? "manual" : "recent";
      __mainRuntimeContext.desktopChatSortMode = next;
      __mainRuntimeContext.saveDesktopChatSortMode(next);
      __mainRuntimeContext.rerenderPreservingScroll();
    });
  });

  document.querySelector("#dock-rail-pager-btn")?.addEventListener("click", (ev) => {
    const btn = ev.currentTarget as HTMLButtonElement;
    const total = Math.max(1, Number(btn.dataset.dockPagerTotal || "1"));
    const delta = (ev as MouseEvent).shiftKey ? -1 : 1;
    __mainRuntimeContext.desktopRailAiPage = (__mainRuntimeContext.desktopRailAiPage + delta + total) % total;
    __mainRuntimeContext.rerenderPreservingScroll();
  });

  document.querySelector<HTMLElement>(".wx-left-rail .wx-rail-nav")?.addEventListener(
    "wheel",
    (ev) => {
      const pager = document.querySelector<HTMLButtonElement>("#dock-rail-pager-btn");
      if (!pager || Math.abs(ev.deltaY) < 8) return;
      const now = Date.now();
      if (now - __mainRuntimeContext.lastDockWheelAt < 180) return;
      __mainRuntimeContext.lastDockWheelAt = now;
      ev.preventDefault();
      const total = Math.max(1, Number(pager.dataset.dockPagerTotal || "1"));
      const delta = ev.deltaY > 0 ? 1 : -1;
      __mainRuntimeContext.desktopRailAiPage = (__mainRuntimeContext.desktopRailAiPage + delta + total) % total;
      __mainRuntimeContext.rerenderPreservingScroll();
    },
    { passive: false }
  );

  document.querySelector("#dock-split-right-pager-btn")?.addEventListener("click", (ev) => {
    const btn = ev.currentTarget as HTMLButtonElement;
    const total = Math.max(1, Number(btn.dataset.splitPagerTotal || "1"));
    const delta = (ev as MouseEvent).shiftKey ? -1 : 1;
    __mainRuntimeContext.desktopSplitRightRailPage = (__mainRuntimeContext.desktopSplitRightRailPage + delta + total) % total;
    __mainRuntimeContext.rerenderPreservingScroll();
  });

  document.querySelector<HTMLElement>(".wx-split-right-rail .wx-rail-nav")?.addEventListener(
    "wheel",
    (ev) => {
      const pager = document.querySelector<HTMLButtonElement>("#dock-split-right-pager-btn");
      if (!pager || Math.abs(ev.deltaY) < 8) return;
      const now = Date.now();
      if (now - __mainRuntimeContext.lastDockWheelAt < 180) return;
      __mainRuntimeContext.lastDockWheelAt = now;
      ev.preventDefault();
      const total = Math.max(1, Number(pager.dataset.splitPagerTotal || "1"));
      const delta = ev.deltaY > 0 ? 1 : -1;
      __mainRuntimeContext.desktopSplitRightRailPage = (__mainRuntimeContext.desktopSplitRightRailPage + delta + total) % total;
      __mainRuntimeContext.rerenderPreservingScroll();
    },
    { passive: false }
  );

  document.querySelectorAll<HTMLElement>(".wx-chat-row[data-chat-entry-id]").forEach((row) => {
    row.addEventListener("dragstart", (ev) => {
      if (
        row.getAttribute("draggable") !== "true" ||
        __mainRuntimeContext.isMobilePlatform(state.platform) ||
        __mainRuntimeContext.modal.kind !== "none" ||
        __mainRuntimeContext.busy
      ) {
        ev.preventDefault();
        return;
      }
      const entryId = row.dataset.chatEntryId;
      if (!entryId) {
        ev.preventDefault();
        return;
      }
      __mainRuntimeContext.draggingChatEntryId = entryId;
      __mainRuntimeContext.draggingChatEntryPinned = row.dataset.chatPinned === "1";
      if (ev.dataTransfer) {
        ev.dataTransfer.effectAllowed = "move";
        ev.dataTransfer.setData("text/plain", entryId);
      }
      requestAnimationFrame(() => row.classList.add("dragging"));
    });

    row.addEventListener("dragover", (ev) => {
      if (!__mainRuntimeContext.draggingChatEntryId) return;
      const targetId = row.dataset.chatEntryId;
      const targetPinned = row.dataset.chatPinned === "1";
      if (!targetId || targetId === __mainRuntimeContext.draggingChatEntryId || targetPinned !== __mainRuntimeContext.draggingChatEntryPinned) {
        return;
      }
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move";
      const rect = row.getBoundingClientRect();
      const insertBefore = ev.clientY < rect.top + rect.height / 2;
      row.classList.toggle("drag-over-top", insertBefore);
      row.classList.toggle("drag-over-bottom", !insertBefore);
    });

    row.addEventListener("dragleave", (ev) => {
      if (row.contains(ev.relatedTarget as Node | null)) return;
      row.classList.remove("drag-over-top", "drag-over-bottom");
    });

    row.addEventListener("drop", (ev) => {
      if (!__mainRuntimeContext.draggingChatEntryId) return;
      ev.preventDefault();
      ev.stopPropagation();
      const srcId = __mainRuntimeContext.draggingChatEntryId;
      const srcPinned = __mainRuntimeContext.draggingChatEntryPinned;
      const targetId = row.dataset.chatEntryId;
      const targetPinned = row.dataset.chatPinned === "1";
      const insertBefore = row.classList.contains("drag-over-top");
      row.classList.remove("drag-over-top", "drag-over-bottom");
      __mainRuntimeContext.draggingChatEntryId = null;
      if (!targetId || targetId === srcId || targetPinned !== srcPinned) return;

      const visibleIds = Array.from(
        document.querySelectorAll<HTMLElement>(".wx-chat-row[data-chat-entry-id]")
      )
        .map((el) => el.dataset.chatEntryId)
        .filter((x): x is string => Boolean(x));

      const reorderedVisible = [...visibleIds];
      const fromVis = reorderedVisible.indexOf(srcId);
      if (fromVis === -1) return;
      reorderedVisible.splice(fromVis, 1);
      const toVis = reorderedVisible.indexOf(targetId);
      if (toVis === -1) return;
      reorderedVisible.splice(insertBefore ? toVis : toVis + 1, 0, srcId);

      __mainRuntimeContext.applyChatOrderReorder(visibleIds, reorderedVisible);
      __mainRuntimeContext.rerenderPreservingScroll();
    });

    row.addEventListener("dragend", () => {
      __mainRuntimeContext.draggingChatEntryId = null;
      document
        .querySelectorAll<HTMLElement>(".wx-chat-row.dragging, .wx-chat-row.drag-over-top, .wx-chat-row.drag-over-bottom")
        .forEach((el) => el.classList.remove("dragging", "drag-over-top", "drag-over-bottom"));
    });
  });

  document.querySelectorAll<HTMLElement>("[data-desktop-pin-id]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const itemId = btn.dataset.desktopPinId;
      if (!itemId) return;
      __mainRuntimeContext.toggleDesktopPin(itemId);
      __mainRuntimeContext.rerenderPreservingScroll();
    });
  });

  document.querySelectorAll<HTMLElement>("[data-desktop-brain-pid]").forEach((row) => {
    row.addEventListener("click", async () => {
      if (__mainRuntimeContext.modal.kind !== "none") return;
      const channelId = __mainRuntimeContext.getLocalBrainChannelId(state);
      __mainRuntimeContext.clearUnreadForTarget(__mainRuntimeContext.unreadKeyForAccount("api", channelId));
      __mainRuntimeContext.directTopicsOpen = false;
      __mainRuntimeContext.cueStageError = "";
      __mainRuntimeContext.viewMode = "provider";
      await __mainRuntimeContext.callCommand("switch_account", { providerId: "api", uuid: channelId }, null);
    });
  });

  document.querySelectorAll<HTMLElement>("[data-desktop-ext-id]").forEach((row) => {
    row.addEventListener("click", async () => {
      if (__mainRuntimeContext.modal.kind !== "none") return;
      const eid = row.dataset.desktopExtId;
      const ext = __mainRuntimeContext.findDirectExternalAgentById(state, eid);
      if (!ext) return;
      const pid: ProviderId = ext.kind === "openai_api" ? "api" : "cli";
      __mainRuntimeContext.clearUnreadForTarget(__mainRuntimeContext.unreadKeyForAccount(pid, ext.id));
      __mainRuntimeContext.touchChatActivity(`ext:${ext.id}`);
      __mainRuntimeContext.directTopicsOpen = false;
      __mainRuntimeContext.cueStageError = "";
      __mainRuntimeContext.viewMode = "provider";
      await __mainRuntimeContext.callCommand("switch_account", { providerId: pid, uuid: ext.id }, null);
    });
  });

  document.querySelector("#desktop-drawer-toggle-btn")?.addEventListener("click", () => {
    void __mainRuntimeContext.setDesktopDrawerOpen(!__mainRuntimeContext.desktopDrawerOpen);
  });

  document.querySelector("#desktop-drawer-close-btn")?.addEventListener("click", () => {
    void __mainRuntimeContext.setDesktopDrawerOpen(false);
  });

  const syncDrawerIfNeeded = () => {
    if (!__mainRuntimeContext.desktopDrawerOpen) return;
    const hasDrawerEl = Boolean(document.querySelector(".wx-detail-drawer"));
    if (__mainRuntimeContext.canShowDesktopDrawer() !== hasDrawerEl) {
      __mainRuntimeContext.rerenderPreservingScroll();
    }
  };

  document.querySelectorAll<HTMLButtonElement>("[data-toggle-desktop-pane]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const pane = btn.dataset.toggleDesktopPane;
      if (pane === "rail") {
        __mainRuntimeContext.desktopSidebarLayout.railVisible = !__mainRuntimeContext.desktopSidebarLayout.railVisible;
      } else if (pane === "list") {
        __mainRuntimeContext.desktopSidebarLayout.listVisible = !__mainRuntimeContext.desktopSidebarLayout.listVisible;
      } else {
        return;
      }
      __mainRuntimeContext.saveDesktopSidebarLayout();
      __mainRuntimeContext.applyDesktopSidebarDom(false);
      __mainRuntimeContext.lastSyncedDesktopLayoutKey = "";
      __mainRuntimeContext.syncDesktopLeftPaneWidthToBackend(true);
      requestAnimationFrame(() => {
        __mainRuntimeContext.lastSyncedDesktopLayoutKey = "";
        __mainRuntimeContext.syncDesktopLeftPaneWidthToBackend(true);
      });
      syncDrawerIfNeeded();
    });
  });

  const attachColResizer = (
    el: HTMLElement | null,
    onMove: (dx: number, startRail: number, startList: number) => void,
    onReset: () => void
  ) => {
    if (!el) return;
    el.addEventListener("dblclick", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      onReset();
      __mainRuntimeContext.saveDesktopSidebarLayout();
      __mainRuntimeContext.applyDesktopSidebarDom(false);
      __mainRuntimeContext.lastSyncedDesktopLayoutKey = "";
      __mainRuntimeContext.syncDesktopLeftPaneWidthToBackend(true);
      requestAnimationFrame(() => {
        __mainRuntimeContext.lastSyncedDesktopLayoutKey = "";
        __mainRuntimeContext.syncDesktopLeftPaneWidthToBackend(true);
      });
      syncDrawerIfNeeded();
    });
    el.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0 || __mainRuntimeContext.modal.kind !== "none") return;
      ev.preventDefault();
      ev.stopPropagation();
      el.setPointerCapture(ev.pointerId);
      el.classList.add("dragging");
      document.body.classList.add("wx-col-resizing");
      const startX = ev.clientX;
      const startRail = __mainRuntimeContext.desktopSidebarLayout.railWidth;
      const startList = __mainRuntimeContext.desktopSidebarLayout.listWidth;
      const handleMove = (mv: PointerEvent) => {
        onMove(mv.clientX - startX, startRail, startList);
        __mainRuntimeContext.applyDesktopSidebarDom(false);
        __mainRuntimeContext.syncDesktopLeftPaneWidthToBackend(false);
      };
      const handleUp = () => {
        el.classList.remove("dragging");
        document.body.classList.remove("wx-col-resizing");
        el.removeEventListener("pointermove", handleMove);
        el.removeEventListener("pointerup", handleUp);
        el.removeEventListener("pointercancel", handleUp);
        __mainRuntimeContext.saveDesktopSidebarLayout();
        __mainRuntimeContext.applyDesktopSidebarDom(false);
        __mainRuntimeContext.syncDesktopLeftPaneWidthToBackend(true);
        syncDrawerIfNeeded();
      };
      el.addEventListener("pointermove", handleMove);
      el.addEventListener("pointerup", handleUp);
      el.addEventListener("pointercancel", handleUp);
    });
  };

  attachColResizer(
    document.querySelector<HTMLElement>("#wx-rail-resizer"),
    (dx, startRail) => {
      const raw = startRail + dx;
      if (raw < __mainRuntimeContext.DESKTOP_RAIL_COLLAPSE_THRESHOLD) {
        __mainRuntimeContext.desktopSidebarLayout.railVisible = false;
      } else {
        __mainRuntimeContext.desktopSidebarLayout.railVisible = true;
        __mainRuntimeContext.desktopSidebarLayout.railWidth = Math.max(
          __mainRuntimeContext.DESKTOP_RAIL_MIN_W,
          Math.min(__mainRuntimeContext.DESKTOP_RAIL_MAX_W, Math.round(raw))
        );
      }
    },
    () => {
      __mainRuntimeContext.desktopSidebarLayout.railVisible = true;
      __mainRuntimeContext.desktopSidebarLayout.railWidth = __mainRuntimeContext.DESKTOP_RAIL_DEFAULT_W;
    }
  );

  attachColResizer(
    document.querySelector<HTMLElement>("#wx-list-resizer"),
    (dx, _startRail, startList) => {
      const raw = startList + dx;
      if (raw < __mainRuntimeContext.DESKTOP_LIST_COLLAPSE_THRESHOLD) {
        __mainRuntimeContext.desktopSidebarLayout.listVisible = false;
      } else {
        __mainRuntimeContext.desktopSidebarLayout.listVisible = true;
        __mainRuntimeContext.desktopSidebarLayout.listWidth = Math.max(
          __mainRuntimeContext.DESKTOP_LIST_MIN_W,
          Math.min(__mainRuntimeContext.DESKTOP_LIST_MAX_W, Math.round(raw))
        );
      }
    },
    () => {
      __mainRuntimeContext.desktopSidebarLayout.listVisible = true;
      __mainRuntimeContext.desktopSidebarLayout.listWidth = __mainRuntimeContext.DESKTOP_LIST_DEFAULT_W;
    }
  );

  document.querySelector("#drawer-group-edit-btn")?.addEventListener("click", async () => {
    const g =
      state.groupChats.find((x) => x.id === state.activeGroupId) ??
      state.groupChats[0];
    if (g) await __mainRuntimeContext.openEditGroupModal(g);
  });

  document.querySelector("#drawer-group-edit-add-btn")?.addEventListener("click", async () => {
    const g =
      state.groupChats.find((x) => x.id === state.activeGroupId) ??
      state.groupChats[0];
    if (g) await __mainRuntimeContext.openEditGroupModal(g);
  });

  document.querySelector("#drawer-group-knowledge-btn")?.addEventListener("click", async () => {
    const g =
      state.groupChats.find((x) => x.id === state.activeGroupId) ??
      state.groupChats[0];
    if (g) await __mainRuntimeContext.openGroupKnowledgeModal(g);
  });

  document.querySelector("#drawer-task-new-toggle-btn")?.addEventListener("click", () => {
    __mainRuntimeContext.drawerTaskFormOpen = !__mainRuntimeContext.drawerTaskFormOpen;
    __mainRuntimeContext.rerenderPreservingScroll();
  });

  document.querySelector<HTMLInputElement>("#drawer-task-title-input")?.addEventListener("input", (ev) => {
    __mainRuntimeContext.drawerTaskTitleDraft = (ev.currentTarget as HTMLInputElement).value;
  });
  document.querySelector<HTMLSelectElement>("#drawer-task-owner-select")?.addEventListener("change", (ev) => {
    __mainRuntimeContext.drawerTaskOwnerDraft = (ev.currentTarget as HTMLSelectElement).value;
  });
  document.querySelector<HTMLInputElement>("#drawer-task-step-input")?.addEventListener("input", (ev) => {
    __mainRuntimeContext.drawerTaskStepDraft = (ev.currentTarget as HTMLInputElement).value;
  });
  document.querySelector<HTMLInputElement>("#drawer-task-deliv-input")?.addEventListener("input", (ev) => {
    __mainRuntimeContext.drawerTaskDeliverableDraft = (ev.currentTarget as HTMLInputElement).value;
  });

  document.querySelector("#drawer-task-create-submit-btn")?.addEventListener("click", async () => {
    const gid = state.activeGroupId;
    if (!gid || !__mainRuntimeContext.drawerTaskTitleDraft.trim()) {
      if (__mainRuntimeContext.snapshot) {
        __mainRuntimeContext.snapshot = { ...__mainRuntimeContext.snapshot, notice: __mainRuntimeContext.t("请填写任务卡标题") };
        __mainRuntimeContext.rerenderPreservingScroll();
      }
      return;
    }
    let owner: AccountKey | null = null;
    const sep = __mainRuntimeContext.drawerTaskOwnerDraft.indexOf("::");
    if (sep > 0) {
      owner = {
        providerId: __mainRuntimeContext.drawerTaskOwnerDraft.slice(0, sep) as ProviderId,
        uuid: __mainRuntimeContext.drawerTaskOwnerDraft.slice(sep + 2),
      };
    }
    const ok = await __mainRuntimeContext.callCommand("plugin:pro|upsert_group_task_card", {
      groupId: gid,
      cardId: null,
      title: __mainRuntimeContext.drawerTaskTitleDraft.trim(),
      owner,
      stepLabel: __mainRuntimeContext.drawerTaskStepDraft.trim() || null,
      deliverablePath: __mainRuntimeContext.drawerTaskDeliverableDraft.trim() || null,
    });
    if (ok) {
      __mainRuntimeContext.drawerTaskTitleDraft = "";
      __mainRuntimeContext.drawerTaskStepDraft = "";
      __mainRuntimeContext.drawerTaskDeliverableDraft = "";
      __mainRuntimeContext.drawerTaskFormOpen = false;
      __mainRuntimeContext.rerenderPreservingScroll();
    }
  });

  document.querySelectorAll<HTMLButtonElement>("[data-task-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const f = btn.dataset.taskFilter as "all" | GroupTaskCardStatus | undefined;
      if (f) {
        __mainRuntimeContext.groupTaskFilter = f;
        __mainRuntimeContext.rerenderPreservingScroll();
      }
    });
  });

  document.querySelectorAll<HTMLSelectElement>("[data-task-card-status-id]").forEach((sel) => {
    sel.addEventListener("change", async () => {
      const gid = state.activeGroupId;
      const cid = sel.dataset.taskCardStatusId;
      if (!gid || !cid) return;
      await __mainRuntimeContext.callCommand("plugin:pro|update_group_task_card_status", {
        groupId: gid,
        cardId: cid,
        status: sel.value as GroupTaskCardStatus,
        owner: null,
      });
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-copy-deliverable]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const val = btn.dataset.copyDeliverable ?? "";
      if (val) {
        void __mainRuntimeContext.copyTextWithFlash(val, btn);
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-save-task-template-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const gid = state.activeGroupId;
      const cid = btn.dataset.saveTaskTemplateId;
      if (!gid || !cid) return;
      const ok = await __mainRuntimeContext.callCommand("plugin:pro|save_task_as_relay_template", {
        groupId: gid,
        cardId: cid,
        templateName: null,
      });
      if (ok && __mainRuntimeContext.snapshot) {
        __mainRuntimeContext.snapshot = { ...__mainRuntimeContext.snapshot, notice: __mainRuntimeContext.t("已将接力链路保存为模板") };
        __mainRuntimeContext.rerenderPreservingScroll();
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-delete-task-card-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const gid = state.activeGroupId;
      const cid = btn.dataset.deleteTaskCardId;
      if (!gid || !cid) return;
      await __mainRuntimeContext.callCommand("plugin:pro|delete_group_task_card", { groupId: gid, cardId: cid });
    });
  });

  document.querySelector("#drawer-group-export-btn")?.addEventListener("click", () => {
    const g =
      state.groupChats.find((x) => x.id === state.activeGroupId) ??
      state.groupChats[0];
    if (g && g.messages.length > 0) {
      void __mainRuntimeContext.exportConversationMarkdown(`${g.name}.md`, __mainRuntimeContext.t("群聊：{0}", g.name), g.messages, `group:${g.id}`);
    }
  });

  document.querySelector("#drawer-group-clear-btn")?.addEventListener("click", async () => {
    const g =
      state.groupChats.find((x) => x.id === state.activeGroupId) ??
      state.groupChats[0];
    if (g) await __mainRuntimeContext.callCommand("clear_group_messages", { groupId: g.id });
  });

  document.querySelector("#drawer-group-delete-btn")?.addEventListener("click", async () => {
    const g =
      state.groupChats.find((x) => x.id === state.activeGroupId) ??
      state.groupChats[0];
    if (g) await __mainRuntimeContext.setModal({ kind: "delete-group", group: g });
  });

  document.querySelector("#drawer-ext-edit-btn")?.addEventListener("click", async () => {
    const ext = __mainRuntimeContext.findExternalAgent(state, state.activeAccount);
    if (ext) await __mainRuntimeContext.openExternalAgentsModal(ext);
  });

  document.querySelector("#wx-group-target-popover-btn")?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    __mainRuntimeContext.groupTargetPopoverOpen = !__mainRuntimeContext.groupTargetPopoverOpen;
    __mainRuntimeContext.rerenderPreservingScroll();
  });

  document.querySelector("#wx-target-popover-close")?.addEventListener("click", () => {
    __mainRuntimeContext.groupTargetPopoverOpen = false;
    __mainRuntimeContext.rerenderPreservingScroll();
  });

  document.querySelector("#settings-update-btn")?.addEventListener("click", async () => {
    await __mainRuntimeContext.setModal({ kind: "update" });
    const stale =
      !__mainRuntimeContext.updateState.result ||
      (!__mainRuntimeContext.updateState.result.hasUpdate && Date.now() - __mainRuntimeContext.updateState.lastCheckedAt > 5 * 60 * 1000);
    if (stale && !__mainRuntimeContext.updateState.checking && !__mainRuntimeContext.updateState.installing) {
      await __mainRuntimeContext.runCheckForUpdates(false);
    }
  });

  document.querySelector("#topbar-computer-control-btn")?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    void __mainRuntimeContext.openBrainModal("computer");
  });

  document.querySelector("#topbar-refresh-btn")?.addEventListener("click", async () => {
    if (__mainRuntimeContext.topbarRefreshing) return;
    __mainRuntimeContext.topbarRefreshing = true;
    __mainRuntimeContext.render();
    try {
      await Promise.all([
        __mainRuntimeContext.snapshot?.cloudAccount?.loggedIn
          ? __mainRuntimeContext.invoke<ManagerSnapshot>("account_refresh_profile")
              .then((nextSnap) => {
                __mainRuntimeContext.acceptSnapshot(nextSnap);
              })
              .catch(() => {})
          : Promise.resolve(),
      ]);
    } finally {
      __mainRuntimeContext.topbarRefreshing = false;
      __mainRuntimeContext.render();
    }
  });

  document.querySelectorAll<HTMLElement>("[data-wx-drag]").forEach((el) => {
    el.addEventListener("mousedown", (ev) => {
      if (__mainRuntimeContext.isMobilePlatform(state.platform) || ev.button !== 0 || __mainRuntimeContext.modal.kind !== "none") return;
      const target = ev.target as HTMLElement | null;
      if (
        target?.closest(
          "button, a, input, textarea, select, [role='button'], [role='menu'], .wx-search-box, .wx-mode-seg, .wx-pane-toggle-group, .wx-col-resizer"
        )
      ) {
        return;
      }
      if (ev.detail === 2) {
        void __mainRuntimeContext.invoke("window_control", { action: "toggle_maximize" }).catch(() => {});
      } else {
        void __mainRuntimeContext.invoke("window_control", { action: "start_dragging" }).catch(() => {});
      }
    });
  });

  document.querySelector("#win-minimize-btn")?.addEventListener("click", () => {
    void __mainRuntimeContext.invoke("window_control", { action: "minimize" }).catch(() => {});
  });
  document.querySelector("#win-maximize-btn")?.addEventListener("click", () => {
    void __mainRuntimeContext.invoke("window_control", { action: "toggle_maximize" }).catch(() => {});
  });
  document.querySelector("#win-close-btn")?.addEventListener("click", () => {
    void __mainRuntimeContext.invoke("window_control", { action: "close" }).catch(() => {});
  });

  document.querySelector("#group-chat-rail-btn")?.addEventListener("click", async () => {
    if (__mainRuntimeContext.viewMode === "groups") {
      if (__mainRuntimeContext.isMobilePlatform(state.platform) && !__mainRuntimeContext.mobileGroupListOpen) {
        __mainRuntimeContext.mobileGroupListOpen = true;
        __mainRuntimeContext.render();
      }
      return;
    }
    if (__mainRuntimeContext.modal.kind !== "none") {
      await __mainRuntimeContext.setModal({ kind: "none" });
    }
    __mainRuntimeContext.viewMode = "groups";
    __mainRuntimeContext.mobileGroupListOpen = __mainRuntimeContext.isMobilePlatform(state.platform) && !state.activeGroupId;
    const targetId = state.activeGroupId ?? state.groupChats[0]?.id ?? null;
    await __mainRuntimeContext.callCommand("select_group_chat", { groupId: targetId });
  });

  document.querySelector("#mobile-group-back-btn")?.addEventListener("click", () => {
    __mainRuntimeContext.mobileGroupToolsOpen = false;
    __mainRuntimeContext.mobileGroupListOpen = true;
    __mainRuntimeContext.render();
  });

  document.querySelector("#mobile-group-tools-toggle-btn")?.addEventListener("click", () => {
    __mainRuntimeContext.mobileGroupToolsOpen = !__mainRuntimeContext.mobileGroupToolsOpen;
    __mainRuntimeContext.rerenderPreservingScroll();
  });

  document.querySelectorAll<HTMLElement>("[data-provider]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const nextId = btn.dataset.provider as ProviderId;
      if (!nextId || (__mainRuntimeContext.viewMode === "provider" && nextId === state.selectedProviderId)) return;
      if (__mainRuntimeContext.modal.kind !== "none") {
        await __mainRuntimeContext.setModal({ kind: "none" });
      }
      __mainRuntimeContext.viewMode = "provider";
      await __mainRuntimeContext.callCommand("select_provider", { providerId: nextId });
    });
  });

  const handleOpenCreateGroup = async (ev: Event) => {
    ev.stopPropagation();
    await __mainRuntimeContext.openCreateGroupModal(state);
  };
  document.querySelector("#create-group-btn")?.addEventListener("click", handleOpenCreateGroup);
  document.querySelector("#stage-create-group-btn")?.addEventListener("click", handleOpenCreateGroup);

  const handleOpenExternalAgents = async (ev: Event) => {
    ev.stopPropagation();
    await __mainRuntimeContext.openExternalAgentsModal();
  };
  document
    .querySelector("#manage-external-agents-btn")
    ?.addEventListener("click", handleOpenExternalAgents);
  document.querySelector("#rail-brain-btn")?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    void __mainRuntimeContext.openBrainModal("model");
  });
  document.querySelector("#open-brain-mobile-btn")?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    void __mainRuntimeContext.openBrainModal("model");
  });
  document
    .querySelector("#open-external-agents-from-group-btn")
    ?.addEventListener("click", handleOpenExternalAgents);

  document.querySelectorAll<HTMLElement>("[data-open-ext-agent-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (__mainRuntimeContext.modal.kind !== "none") return;
      const eid = btn.dataset.openExtAgentId;
      const ext = (state.externalAgents ?? []).find((a) => a.id === eid);
      if (ext) {
        await __mainRuntimeContext.openExternalAgentsModal(ext);
      }
    });
  });

  document.querySelectorAll<HTMLElement>("[data-edit-group-id]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const gid = btn.dataset.editGroupId;
      const g = state.groupChats.find((x) => x.id === gid);
      if (g) {
        await __mainRuntimeContext.openEditGroupModal(g);
      }
    });
  });

  document.querySelectorAll<HTMLElement>("[data-delete-group-id]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const gid = btn.dataset.deleteGroupId;
      const g = state.groupChats.find((x) => x.id === gid);
      if (g) {
        await __mainRuntimeContext.setModal({ kind: "delete-group", group: g });
      }
    });
  });

  document.querySelectorAll<HTMLElement>("[data-select-group-id]").forEach((row) => {
    row.addEventListener("click", async (ev) => {
      if (
        (ev.target as HTMLElement | null)?.closest(".reorder-stack, .mob-drag-handle, [data-desktop-pin-id]") ||
        Date.now() < __mainRuntimeContext.suppressMobileRowClickUntilMs
      ) {
        return;
      }
      if (__mainRuntimeContext.modal.kind !== "none") return;
      const gid = row.dataset.selectGroupId;
      if (!gid) return;
      const wasGroupsView = __mainRuntimeContext.viewMode === "groups";
      const wasChatsTab = __mainRuntimeContext.desktopTab === "chats";
      const prevActiveGroupId = state.activeGroupId;
      const hadActiveAccount = Boolean(state.activeAccount);
      __mainRuntimeContext.clearUnreadForTarget(__mainRuntimeContext.unreadKeyForGroup(gid));
      __mainRuntimeContext.touchChatActivity(`group:${gid}`);
      __mainRuntimeContext.viewMode = "groups";
      if (__mainRuntimeContext.isMobilePlatform(state.platform)) {
        __mainRuntimeContext.mobileQuickMenuOpen = false;
        __mainRuntimeContext.mobileGroupListOpen = false;
      } else {
        __mainRuntimeContext.changeDesktopTab("chats");
        __mainRuntimeContext.desktopQuickMenuOpen = false;
        if (__mainRuntimeContext.desktopSplitViewMode === "right") {
          __mainRuntimeContext.desktopSplitViewMode = "both";
          __mainRuntimeContext.saveDesktopSplitSocialState();
        }
        __mainRuntimeContext.syncDesktopOverlayActive();
        __mainRuntimeContext.cueStageError = "";
      }
      if (wasGroupsView && wasChatsTab && !hadActiveAccount && gid === prevActiveGroupId) {
        __mainRuntimeContext.render();
        return;
      }
      if (__mainRuntimeContext.snapshot) {
        __mainRuntimeContext.snapshot = { ...__mainRuntimeContext.snapshot, activeGroupId: gid, activeAccount: null };
      }
      __mainRuntimeContext.forceChatScrollBottomKeys.add(`group:${gid}`);
      __mainRuntimeContext.render();
      __mainRuntimeContext.restoreScrollPosition();
      await __mainRuntimeContext.callCommand("select_group_chat", { groupId: gid });
    });
  });

  document.querySelector("#group-knowledge-btn")?.addEventListener("click", async () => {
    const activeGroup = state.activeGroupId
      ? state.groupChats.find((g) => g.id === state.activeGroupId)
      : undefined;
    if (activeGroup) {
      await __mainRuntimeContext.openGroupKnowledgeModal(activeGroup);
    }
  });

  document.querySelectorAll<HTMLButtonElement>("[data-pin-msg-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (__mainRuntimeContext.modal.kind !== "none" || !state.activeGroupId) return;
      const msgId = btn.dataset.pinMsgId;
      const activeGroup = state.groupChats.find((g) => g.id === state.activeGroupId);
      const msg = activeGroup?.messages.find((m) => m.id === msgId);
      if (!msg || !msg.content.trim()) return;
      const prefix =
        msg.role === "user"
          ? __mainRuntimeContext.t("[用户]")
          : `[${__mainRuntimeContext.resolveGroupMessageSenderName(state, msg)}]`;
      await __mainRuntimeContext.callCommand("append_group_shared_context", {
        groupId: state.activeGroupId,
        snippet: `${prefix}: ${msg.content.trim()}`,
      });
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-retry-msg-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (__mainRuntimeContext.modal.kind !== "none" || !state.activeGroupId) return;
      const msgId = btn.dataset.retryMsgId;
      if (!msgId) return;
      delete __mainRuntimeContext.groupApprovalInputDrafts[msgId];
      await __mainRuntimeContext.callCommand("retry_group_message", {
        groupId: state.activeGroupId,
        msgId,
        resumeCommander: btn.hasAttribute("data-continue-commander"),
        forceRetry: btn.hasAttribute("data-force-retry"),
      });
    });
  });

  const submitGroupApproval = async (msgId: string, decision: string) => {
    if (!state.activeGroupId || !msgId || !decision) return;
    if (__mainRuntimeContext.inFlightGroupApprovals.has(msgId)) return;
    __mainRuntimeContext.inFlightGroupApprovals.add(msgId);
    const inp = document.querySelector<HTMLInputElement>(
      `[data-group-approval-input="${CSS.escape(msgId)}"]`
    );
    const inputText = inp ? inp.value : __mainRuntimeContext.groupApprovalInputDrafts[msgId];
    delete __mainRuntimeContext.groupApprovalInputDrafts[msgId];
    if (inp) inp.value = "";
    const seqBefore = __mainRuntimeContext.snapshotEventSeq;
    try {
      const nextSnap = await __mainRuntimeContext.invoke<ManagerSnapshot>("resolve_group_approval", {
        groupId: state.activeGroupId,
        msgId,
        decision,
        inputText: inputText != null ? inputText : null,
      });
      if (__mainRuntimeContext.snapshotEventSeq === seqBefore) {
        __mainRuntimeContext.snapshot = nextSnap;
      }
      __mainRuntimeContext.rerenderPreservingScroll();
    } catch (err) {
      __mainRuntimeContext.showInlineNotice(String(err));
    } finally {
      __mainRuntimeContext.inFlightGroupApprovals.delete(msgId);
    }
  };

  document.querySelectorAll<HTMLInputElement>("[data-group-approval-input]").forEach((inp) => {
    const msgId = inp.dataset.groupApprovalInput ?? "";
    if (!msgId) return;
    inp.addEventListener("input", () => {
      __mainRuntimeContext.groupApprovalInputDrafts[msgId] = inp.value;
    });
    inp.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && !__mainRuntimeContext.isImeComposingKeyEvent(ev)) {
        ev.preventDefault();
        void submitGroupApproval(msgId, "submit");
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-group-approve-msg-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const msgId = btn.dataset.groupApproveMsgId ?? "";
      const decision = btn.dataset.groupApproveDecision ?? "";
      if (!msgId || !decision) return;
      void submitGroupApproval(msgId, decision);
    });
  });

  document.querySelectorAll<HTMLElement>("[data-media-preview-btn]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (__mainRuntimeContext.modal.kind !== "none") return;
      const mediaKind = (btn.dataset.mediaKind || "file") as
        | "image"
        | "video"
        | "audio"
        | "document"
        | "file";
      const url = btn.dataset.mediaUrl || "";
      const localPath = btn.dataset.mediaCache || null;
      const mimeType = btn.dataset.mediaMime || null;
      const name = btn.dataset.mediaName || __mainRuntimeContext.t("附件");
      const textPreview = btn.dataset.mediaPreviewText || null;
      const sizeRaw = btn.dataset.mediaSize ? Number(btn.dataset.mediaSize) : null;
      const isPdf =
        (mimeType || "").toLowerCase().includes("pdf") ||
        name.toLowerCase().endsWith(".pdf");
      const cachedPdf = localPath ? __mainRuntimeContext.pdfPreviewPagesCache.get(localPath) : url ? __mainRuntimeContext.pdfPreviewPagesCache.get(url) : undefined;
      const previewModal = {
        kind: "media-preview" as const,
        mediaKind,
        url,
        localPath,
        mimeType,
        name,
        textPreview,
        sizeBytes: Number.isFinite(sizeRaw) ? sizeRaw : null,
        loading: isPdf ? !cachedPdf && Boolean(localPath || url) : Boolean(localPath),
        loadedText: null as string | null,
        loadedBlobUrl: localPath ? __mainRuntimeContext.mediaObjectUrlCache.get(localPath) ?? null : null,
        pdfPages: cachedPdf?.pages ?? null,
        pdfPageCount: cachedPdf?.pageCount ?? null,
        error: null as string | null,
      };
      await __mainRuntimeContext.setModal(previewModal);
      if (localPath) {
        try {
          const payload = await __mainRuntimeContext.fetchCachedMediaPayload(localPath);
          const payloadIsPdf = isPdf || (payload.mimeType || "").toLowerCase().includes("pdf");
          if (payloadIsPdf) {
            const rendered = await __mainRuntimeContext.renderPdfPagesFromBase64(localPath, payload.dataBase64);
            if ((__mainRuntimeContext.modal as unknown) === previewModal) {
              previewModal.loading = false;
              previewModal.loadedText = payload.textContent ?? previewModal.textPreview ?? null;
              previewModal.pdfPages = rendered.pages;
              previewModal.pdfPageCount = rendered.pageCount;
              if (!previewModal.mimeType) previewModal.mimeType = payload.mimeType;
              __mainRuntimeContext.render();
            }
          } else {
            const blobUrl = await __mainRuntimeContext.getOrCreateMediaBlobUrl(localPath);
            if ((__mainRuntimeContext.modal as unknown) === previewModal) {
              previewModal.loading = false;
              previewModal.loadedText = payload.textContent ?? previewModal.textPreview ?? null;
              previewModal.loadedBlobUrl = blobUrl;
              if (!previewModal.mimeType) previewModal.mimeType = payload.mimeType;
              __mainRuntimeContext.render();
            }
          }
        } catch (err) {
          if ((__mainRuntimeContext.modal as unknown) === previewModal) {
            previewModal.loading = false;
            previewModal.error = String(err);
            __mainRuntimeContext.render();
          }
        }
      } else if (isPdf && url) {
        try {
          const rendered = await __mainRuntimeContext.renderPdfPagesFromUrl(url);
          if ((__mainRuntimeContext.modal as unknown) === previewModal) {
            previewModal.loading = false;
            previewModal.pdfPages = rendered.pages;
            previewModal.pdfPageCount = rendered.pageCount;
            __mainRuntimeContext.render();
          }
        } catch (err) {
          if ((__mainRuntimeContext.modal as unknown) === previewModal) {
            previewModal.loading = false;
            previewModal.error = String(err);
            __mainRuntimeContext.render();
          }
        }
      }
    });
  });

  document.querySelectorAll<HTMLElement>("[data-media-save-cache]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const cacheFile = btn.dataset.mediaSaveCache;
      const suggestedName = btn.dataset.mediaSaveName || null;
      if (!cacheFile) return;
      try {
        const savedPath = await __mainRuntimeContext.invoke<string>("save_cached_media_to_downloads", {
          cacheFile,
          suggestedName,
        });
        __mainRuntimeContext.showInlineNotice(__mainRuntimeContext.t("已保存：{0}", savedPath));
      } catch (err) {
        __mainRuntimeContext.showInlineNotice(String(err));
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-media-save-url]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (btn.disabled) return;
      const url = btn.dataset.mediaSaveUrl;
      if (!url) return;
      const suggestedName = btn.dataset.mediaSaveName || null;
      const mimeType = btn.dataset.mediaSaveMime || null;
      const providerId = btn.dataset.mediaSaveProvider || null;
      const accountUuid = btn.dataset.mediaSaveAccount || null;
      btn.disabled = true;
      const prevText = btn.textContent;
      btn.textContent = __mainRuntimeContext.t("保存中…");
      try {
        const savedPath = await __mainRuntimeContext.invoke<string>("save_media_url_to_downloads", {
          url,
          suggestedName,
          mimeType,
          providerId,
          accountUuid,
        });
        __mainRuntimeContext.showInlineNotice(__mainRuntimeContext.t("已保存：{0}", savedPath));
      } catch (err) {
        __mainRuntimeContext.showInlineNotice(String(err));
      } finally {
        btn.disabled = false;
        if (prevText !== null) btn.textContent = prevText;
      }
    });
  });

  document.querySelector("#media-preview-copy-btn")?.addEventListener("click", async () => {
    if (__mainRuntimeContext.modal.kind !== "media-preview") return;
    const text = __mainRuntimeContext.modal.loadedText ?? __mainRuntimeContext.modal.textPreview ?? "";
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      __mainRuntimeContext.showInlineNotice(__mainRuntimeContext.t("已复制全文"));
    } catch {
    }
  });

  document.querySelectorAll<HTMLButtonElement>("[data-sync-msg-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (__mainRuntimeContext.modal.kind !== "none" || !state.activeGroupId || __mainRuntimeContext.busy) return;
      const msgId = btn.dataset.syncMsgId;
      if (!msgId || __mainRuntimeContext.syncingMsgIds.has(msgId)) return;
      __mainRuntimeContext.syncingMsgIds.add(msgId);
      __mainRuntimeContext.rerenderPreservingScroll();
      try {
        await __mainRuntimeContext.callCommand("sync_group_message_reply", {
          groupId: state.activeGroupId,
          msgId,
        });
      } finally {
        __mainRuntimeContext.syncingMsgIds.delete(msgId);
        __mainRuntimeContext.rerenderPreservingScroll();
      }
    });
  });

  document.querySelector("#group-edit-members-btn")?.addEventListener("click", async () => {
    const activeGroup = state.activeGroupId
      ? state.groupChats.find((g) => g.id === state.activeGroupId)
      : undefined;
    if (activeGroup) {
      await __mainRuntimeContext.openEditGroupModal(activeGroup);
    }
  });

  document.querySelector("#group-clear-msgs-btn")?.addEventListener("click", async () => {
    if (!state.activeGroupId) return;
    await __mainRuntimeContext.callCommand("clear_group_messages", { groupId: state.activeGroupId });
  });

  document.querySelector("#group-search-toggle-btn")?.addEventListener("click", () => {
    __mainRuntimeContext.groupSearchOpen = !__mainRuntimeContext.groupSearchOpen;
    if (!__mainRuntimeContext.groupSearchOpen) {
      __mainRuntimeContext.groupSearchQuery = "";
    }
    __mainRuntimeContext.rerenderPreservingScroll();
    if (__mainRuntimeContext.groupSearchOpen) {
      document.querySelector<HTMLInputElement>("#group-search-input")?.focus();
    }
  });

  document.querySelector<HTMLInputElement>("#group-search-input")?.addEventListener("input", (ev) => {
    __mainRuntimeContext.groupSearchQuery = (ev.currentTarget as HTMLInputElement).value;
    __mainRuntimeContext.rerenderPreservingScroll();
  });

  document.querySelector("#group-search-clear-btn")?.addEventListener("click", () => {
    __mainRuntimeContext.groupSearchOpen = false;
    __mainRuntimeContext.groupSearchQuery = "";
    __mainRuntimeContext.rerenderPreservingScroll();
  });

  document.querySelector("#group-export-md-btn")?.addEventListener("click", () => {
    const activeGroup = state.activeGroupId
      ? state.groupChats.find((g) => g.id === state.activeGroupId)
      : undefined;
    if (!activeGroup) return;
    void __mainRuntimeContext.exportConversationMarkdown(
      `${activeGroup.name}.md`,
      __mainRuntimeContext.t("群聊：{0}", activeGroup.name),
      activeGroup.messages,
      `group:${activeGroup.id}`
    );
  });

  document.querySelectorAll<HTMLButtonElement>("[data-resend-group-msg-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const gid = state.activeGroupId;
      if (!gid || __mainRuntimeContext.groupSending) return;
      const mid = btn.dataset.resendGroupMsgId;
      const activeGroup = state.groupChats.find((g) => g.id === gid);
      const msg = activeGroup?.messages.find((m) => m.id === mid);
      if (!activeGroup || !msg) return;
      __mainRuntimeContext.groupSending = true;
      __mainRuntimeContext.forceChatScrollBottomKeys.add(`group:${gid}`);
      __mainRuntimeContext.render();
      __mainRuntimeContext.restoreScrollPosition();
      try {
        const uploadAttachments = await __mainRuntimeContext.rebuildAttachmentsFromMessageMedia(msg.media);
        if (!msg.content.trim() && uploadAttachments.length === 0) return;
        const validTargets = (msg.targets ?? []).filter((t) =>
          activeGroup.members.some((m) => __mainRuntimeContext.sameAccountKey(m, t))
        );
        const targetMembers =
          validTargets.length > 0 && validTargets.length < activeGroup.members.length
            ? validTargets
            : null;
        await __mainRuntimeContext.callCommand("send_group_message", {
          groupId: gid,
          content: msg.content,
          targetMembers,
          autoChannels: null,
          attachments: uploadAttachments.length > 0 ? uploadAttachments : undefined,
          replyToId: msg.replyToId ?? null,
        });
      } catch (err) {
        if (__mainRuntimeContext.snapshot) __mainRuntimeContext.snapshot.notice = String(err);
      } finally {
        __mainRuntimeContext.groupSending = false;
        __mainRuntimeContext.render();
        __mainRuntimeContext.restoreScrollPosition();
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-quote-group-msg-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "none" || !state.activeGroupId) return;
      const mid = btn.dataset.quoteGroupMsgId ?? "";
      if (!mid) return;
      __mainRuntimeContext.groupReplyToMsgId[state.activeGroupId] = mid;
      __mainRuntimeContext.rerenderPreservingScroll();
      const input = document.querySelector<HTMLTextAreaElement>("#group-chat-input");
      if (input) {
        input.focus();
      }
    });
  });

  document.querySelector("#group-quote-clear-btn")?.addEventListener("click", () => {
    if (!state.activeGroupId) return;
    __mainRuntimeContext.groupReplyToMsgId[state.activeGroupId] = null;
    __mainRuntimeContext.rerenderPreservingScroll();
  });

  document.querySelectorAll<HTMLButtonElement>("[data-copy-group-msg-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mid = btn.dataset.copyGroupMsgId;
      const activeGroup = state.activeGroupId
        ? state.groupChats.find((g) => g.id === state.activeGroupId)
        : undefined;
      const msg = activeGroup?.messages.find((m) => m.id === mid);
      if (msg?.content) {
        void __mainRuntimeContext.copyTextWithFlash(__mainRuntimeContext.formatMessageTextForCopy(msg.content), null);
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-save-note-group-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const mid = btn.dataset.saveNoteGroupId;
      const activeGroup = state.activeGroupId
        ? state.groupChats.find((g) => g.id === state.activeGroupId)
        : undefined;
      const msg = activeGroup?.messages.find((m) => m.id === mid);
      if (!activeGroup || !msg?.content?.trim()) return;
      const senderName =
        msg.role === "user" ? __mainRuntimeContext.t("我") : __mainRuntimeContext.resolveGroupMessageSenderName(state, msg);
      const cleanContent = __mainRuntimeContext.formatMessageTextForCopy(msg.content);
      if (!cleanContent) return;
      const firstLine = cleanContent
        .split(/\r?\n/)[0]
        .replace(/^#+\s*/, "")
        .slice(0, 36);
      const saved = await __mainRuntimeContext.callCommand("upsert_note", {
        id: null,
        title: firstLine || `${activeGroup.name} · ${senderName}`,
        content: cleanContent,
        tags: [activeGroup.name],
        pinned: false,
        sourceLabel: `${activeGroup.name} · ${senderName}`,
      });
      if (saved && __mainRuntimeContext.snapshot) {
        __mainRuntimeContext.snapshot.notice = __mainRuntimeContext.t("已收藏到笔记本");
        __mainRuntimeContext.rerenderPreservingScroll();
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>(".md-copy-code-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const codeEl = btn.closest(".md-code-block")?.querySelector("code");
      if (codeEl?.textContent) {
        void __mainRuntimeContext.copyTextWithFlash(codeEl.textContent, btn);
      }
    });
  });

  document.querySelector("#group-new-topic-btn")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "none" || !state.activeGroupId) return;
    __mainRuntimeContext.newTopicConfirmGroupId = state.activeGroupId;
    __mainRuntimeContext.rerenderPreservingScroll();
  });

  document.querySelector("#group-new-topic-cancel-btn")?.addEventListener("click", () => {
    __mainRuntimeContext.newTopicConfirmGroupId = null;
    __mainRuntimeContext.rerenderPreservingScroll();
  });

  const startNewTopic = async (keepSharedContext: boolean) => {
    const gid = state.activeGroupId;
    __mainRuntimeContext.newTopicConfirmGroupId = null;
    if (!gid) return;
    __mainRuntimeContext.groupDrafts[gid] = "";
    __mainRuntimeContext.groupTargets[gid] = [];
    __mainRuntimeContext.groupAutoChannels[gid] = [];
    await __mainRuntimeContext.callCommand("start_group_new_topic", { groupId: gid, keepSharedContext });
  };

  document.querySelector("#group-new-topic-keep-btn")?.addEventListener("click", () => {
    void startNewTopic(true);
  });

  document.querySelector("#group-new-topic-clean-btn")?.addEventListener("click", () => {
    void startNewTopic(false);
  });

  document.querySelector("#group-pin-round-btn")?.addEventListener("click", async () => {
    if (__mainRuntimeContext.modal.kind !== "none" || !state.activeGroupId) return;
    const activeGroup = state.groupChats.find((g) => g.id === state.activeGroupId);
    if (!activeGroup) return;
    const round = __mainRuntimeContext.getLatestRoundCompletedReplies(state, activeGroup);
    if (!round) return;
    const head = round.userText
      ? __mainRuntimeContext.t("已有结论（议题：{0}）", round.userText.replace(/\s+/g, " ").slice(0, 80))
      : __mainRuntimeContext.t("已有结论");
    const lines = round.replies.map(
      (r, i) => __mainRuntimeContext.t("- 观点{0}: {1}", i + 1, r.text.replace(/\s+/g, " ").slice(0, 280))
    );
    const snippet = `${head}\n${lines.join("\n")}`.slice(0, 1800);
    await __mainRuntimeContext.callCommand("append_group_shared_context", {
      groupId: state.activeGroupId,
      snippet,
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-workflow-mode]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (__mainRuntimeContext.modal.kind !== "none" || !state.activeGroupId) return;
      const mode = btn.dataset.workflowMode as GroupWorkflowMode | undefined;
      const activeGroup = state.groupChats.find((g) => g.id === state.activeGroupId);
      if (!mode || !activeGroup || (activeGroup.workflowMode ?? "parallel") === mode) return;
      await __mainRuntimeContext.callCommand("update_group_workflow", {
        groupId: activeGroup.id,
        workflowMode: mode,
        maxRelayHops: activeGroup.maxRelayHops ?? 2,
        commander: activeGroup.commander ?? null,
      });
    });
  });

  document.querySelector<HTMLSelectElement>("#group-commander-select")?.addEventListener("change", async (ev) => {
    if (__mainRuntimeContext.modal.kind !== "none" || !state.activeGroupId) return;
    const raw = (ev.currentTarget as HTMLSelectElement).value;
    const sep = raw.indexOf("::");
    if (sep <= 0) return;
    const activeGroup = state.groupChats.find((g) => g.id === state.activeGroupId);
    if (!activeGroup) return;
    await __mainRuntimeContext.callCommand("update_group_workflow", {
      groupId: activeGroup.id,
      workflowMode: activeGroup.workflowMode ?? "commander",
      maxRelayHops: activeGroup.maxRelayHops ?? 2,
      commander: { providerId: raw.slice(0, sep) as ProviderId, uuid: raw.slice(sep + 2) },
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-relay-hops]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (__mainRuntimeContext.modal.kind !== "none" || !state.activeGroupId) return;
      const hops = Number(btn.dataset.relayHops ?? "2");
      const activeGroup = state.groupChats.find((g) => g.id === state.activeGroupId);
      if (!activeGroup || !Number.isFinite(hops) || (activeGroup.maxRelayHops ?? 2) === hops) {
        return;
      }
      await __mainRuntimeContext.callCommand("update_group_workflow", {
        groupId: activeGroup.id,
        workflowMode: activeGroup.workflowMode ?? "a2a_relay",
        maxRelayHops: hops,
        commander: activeGroup.commander ?? null,
      });
    });
  });

  document.querySelector<HTMLInputElement>("#group-max-hops-input")?.addEventListener("change", async (ev) => {
    if (__mainRuntimeContext.modal.kind !== "none" || !state.activeGroupId) return;
    const activeGroup = state.groupChats.find((g) => g.id === state.activeGroupId);
    if (!activeGroup) return;
    const raw = Number((ev.currentTarget as HTMLInputElement).value);
    const hops = Math.max(1, Math.min(15, Number.isFinite(raw) ? Math.round(raw) : (activeGroup.maxRelayHops ?? 2)));
    await __mainRuntimeContext.callCommand("update_group_workflow", {
      groupId: activeGroup.id,
      workflowMode: activeGroup.workflowMode ?? "a2a_relay",
      maxRelayHops: hops,
      commander: activeGroup.commander ?? null,
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-toggle-relay-return]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (__mainRuntimeContext.modal.kind !== "none" || !state.activeGroupId) return;
      const activeGroup = state.groupChats.find((g) => g.id === state.activeGroupId);
      if (!activeGroup) return;
      const cur = activeGroup.allowRelayReturn !== false;
      await __mainRuntimeContext.callCommand("update_group_workflow", {
        groupId: activeGroup.id,
        workflowMode: activeGroup.workflowMode ?? "a2a_relay",
        maxRelayHops: activeGroup.maxRelayHops ?? 2,
        commander: activeGroup.commander ?? null,
        allowRelayReturn: !cur,
      });
    });
  });

  document.querySelector<HTMLSelectElement>("#group-relay-template-select")?.addEventListener("change", (ev) => {
    if (!state.activeGroupId) return;
    const val = (ev.currentTarget as HTMLSelectElement).value.trim();
    if (val) __mainRuntimeContext.groupSelectedTemplateIds[state.activeGroupId] = val;
    else delete __mainRuntimeContext.groupSelectedTemplateIds[state.activeGroupId];
  });

  document.querySelector("#group-open-tasks-drawer-btn")?.addEventListener("click", () => {
    void __mainRuntimeContext.setDesktopDrawerOpen(!__mainRuntimeContext.desktopDrawerOpen);
  });

  __mainRuntimeContext.bindGroupLiveStatusEvents();

  document.querySelectorAll<HTMLButtonElement>("[data-toggle-cross-ctx]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (__mainRuntimeContext.modal.kind !== "none" || !state.activeGroupId) return;
      const activeGroup = state.groupChats.find((g) => g.id === state.activeGroupId);
      if (!activeGroup) return;
      const current = activeGroup.crossMemberContext !== false;
      await __mainRuntimeContext.callCommand("update_group_workflow", {
        groupId: activeGroup.id,
        workflowMode: activeGroup.workflowMode ?? "parallel",
        maxRelayHops: activeGroup.maxRelayHops ?? 2,
        commander: activeGroup.commander ?? null,
        crossMemberContext: !current,
      });
    });
  });

  document.querySelectorAll<HTMLElement>("[data-jump-provider]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (__mainRuntimeContext.modal.kind !== "none") return;
      const pid = btn.dataset.jumpProvider;
      const rawUuid = btn.dataset.jumpUuid;
      if (!pid || !rawUuid) return;
      const uuid = pid === "cue" ? __mainRuntimeContext.parseCueRoleUuid(rawUuid).baseUuid : rawUuid;
      __mainRuntimeContext.viewMode = "provider";
      const alreadyWarm = state.warmAccounts.some(
        (k) => k.providerId === pid && k.uuid === uuid
      );
      const ok = await __mainRuntimeContext.callCommand(
        "switch_account",
        { providerId: pid, uuid },
        alreadyWarm ? null : { providerId: pid, uuid }
      );
      if (ok && __mainRuntimeContext.isMobilePlatform(state.platform)) {
        const refreshed = __mainRuntimeContext.snapshot?.accounts.find(
          (a) => a.providerId === pid && a.uuid === uuid
        );
        if (__mainRuntimeContext.usesNativeDirectStage(refreshed)) {
          await __mainRuntimeContext.setModal({ kind: "cue-auth", providerId: pid as ProviderId, uuid });
        }
      }
    });
  });

  document.querySelector('[data-group-target="all"]')?.addEventListener("click", () => {
    if (!state.activeGroupId) return;
    __mainRuntimeContext.groupTargets[state.activeGroupId] = [];
    __mainRuntimeContext.groupAutoChannels[state.activeGroupId] = [];
    __mainRuntimeContext.rerenderPreservingScroll();
  });

  document.querySelectorAll<HTMLElement>("[data-group-target-auto]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const gid = state.activeGroupId;
      const catId = btn.dataset.groupTargetAuto;
      if (!gid || !catId) return;
      const currentAuto = [...(__mainRuntimeContext.groupAutoChannels[gid] ?? [])];
      const idx = currentAuto.indexOf(catId);
      if (idx >= 0) {
        currentAuto.splice(idx, 1);
      } else {
        currentAuto.push(catId);
        // Same-channel mutual exclusion: enabling channel auto clears any @account in that channel
        __mainRuntimeContext.groupTargets[gid] = (__mainRuntimeContext.groupTargets[gid] ?? []).filter(
          (t) => __mainRuntimeContext.resolveMemberCategory(state, t).id !== catId
        );
      }
      __mainRuntimeContext.groupAutoChannels[gid] = currentAuto;
      __mainRuntimeContext.rerenderPreservingScroll();
    });
  });

  document.querySelectorAll<HTMLElement>("[data-group-target-cat]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const gid = state.activeGroupId;
      const catId = btn.dataset.groupTargetCat;
      if (!gid || !catId) return;
      const activeGroup = state.groupChats.find((g) => g.id === gid);
      if (!activeGroup) return;
      const catMembers = activeGroup.members.filter((m) => {
        const meta = __mainRuntimeContext.resolveMemberMeta(state, m);
        return !meta.loggedOut && __mainRuntimeContext.resolveMemberCategory(state, m).id === catId;
      });
      if (catMembers.length === 0) return;
      const current = [...(__mainRuntimeContext.groupTargets[gid] ?? [])];
      const allSelected = catMembers.every((cm) =>
        current.some((cur) => __mainRuntimeContext.sameAccountKey(cur, cm))
      );
      if (allSelected) {
        __mainRuntimeContext.groupTargets[gid] = current.filter(
          (cur) => !catMembers.some((cm) => __mainRuntimeContext.sameAccountKey(cur, cm))
        );
      } else {
        for (const cm of catMembers) {
          if (!current.some((cur) => __mainRuntimeContext.sameAccountKey(cur, cm))) {
            current.push({ providerId: cm.providerId, uuid: cm.uuid });
          }
        }
        __mainRuntimeContext.groupTargets[gid] = current;
        __mainRuntimeContext.groupAutoChannels[gid] = (__mainRuntimeContext.groupAutoChannels[gid] ?? []).filter((c) => c !== catId);
      }
      __mainRuntimeContext.rerenderPreservingScroll();
    });
  });

  document.querySelectorAll<HTMLElement>("[data-group-target-provider]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const gid = state.activeGroupId;
      const pid = btn.dataset.groupTargetProvider;
      const uuid = btn.dataset.groupTargetUuid;
      if (!gid || !pid || !uuid) return;
      const current = [...(__mainRuntimeContext.groupTargets[gid] ?? [])];
      const idx = current.findIndex((k) => k.providerId === pid && k.uuid === uuid);
      if (idx >= 0) {
        current.splice(idx, 1);
      } else {
        current.push({ providerId: pid, uuid });
        const catId = __mainRuntimeContext.resolveMemberCategory(state, { providerId: pid, uuid }).id;
        __mainRuntimeContext.groupAutoChannels[gid] = (__mainRuntimeContext.groupAutoChannels[gid] ?? []).filter((c) => c !== catId);
      }
      __mainRuntimeContext.groupTargets[gid] = current;
      __mainRuntimeContext.rerenderPreservingScroll();
    });
  });

  const appendComposerFiles = async (
    files: FileList | File[] | null,
    store: Record<string, DirectDraftAttachment[]>,
    key: string,
    onError: (msg: string) => void
  ) => {
    if (!files || files.length === 0) return;
    const maxSize = 50 * 1024 * 1024;
    const current = [...(store[key] ?? [])];
    for (const file of Array.from(files)) {
      if (current.length >= 6) {
        onError(__mainRuntimeContext.t("单次最多附加 6 个文件"));
        break;
      }
      if (file.size > maxSize) {
        if (!__mainRuntimeContext.isMobilePlatform(state.platform) && file.size <= 500 * 1024 * 1024) {
          try {
            __mainRuntimeContext.showInlineNotice(__mainRuntimeContext.t("正在暂存大文件「{0}」…", file.name));
            const uploadId = `drop-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
            const chunkSize = 4 * 1024 * 1024;
            const inferredMime = (file.type || "").trim() || __mainRuntimeContext.inferImageMimeFromName(file.name) || "application/octet-stream";
            let staged: PickedLocalAttachment | null = null;
            for (let offset = 0; offset < file.size; offset += chunkSize) {
              const end = Math.min(file.size, offset + chunkSize);
              const ab = await file.slice(offset, end).arrayBuffer();
              const bytes = new Uint8Array(ab);
              let binary = "";
              for (let i = 0; i < bytes.length; i += 0x8000) {
                binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
              }
              const chunkBase64 = btoa(binary);
              const isLast = end >= file.size;
              staged = await __mainRuntimeContext.invoke<PickedLocalAttachment | null>("stage_dropped_attachment_chunk", {
                uploadId,
                fileName: file.name || `video-${Date.now()}.bin`,
                mimeType: inferredMime,
                chunkBase64,
                append: offset > 0,
                isLast,
              });
            }
            if (staged) {
              current.push({
                name: staged.name,
                mimeType: staged.mimeType,
                size: staged.size,
                isBinary: true,
                localPath: staged.localPath,
              });
              __mainRuntimeContext.showInlineNotice(__mainRuntimeContext.t("已附加本地文件：{0}", staged.name));
            }
          } catch (err) {
            const msg = __mainRuntimeContext.t("附加文件「{0}」失败：{1}", file.name, String(err));
            onError(msg);
            __mainRuntimeContext.showInlineNotice(msg);
          }
          continue;
        }
        const msg = __mainRuntimeContext.isMobilePlatform(state.platform)
          ? __mainRuntimeContext.t("文件「{0}」超过 {1} 限制", file.name, "50MB")
          : __mainRuntimeContext.t("文件「{0}」超过 500MB 上限", file.name);
        onError(msg);
        __mainRuntimeContext.showInlineNotice(msg);
        continue;
      }
      const rawMime = (file.type || "").trim();
      const inferredImgMime = __mainRuntimeContext.inferImageMimeFromName(file.name);
      const mime = rawMime || inferredImgMime || "application/octet-stream";
      const lowerMime = mime.toLowerCase();
      const isImg = lowerMime.startsWith("image/") || Boolean(inferredImgMime);
      const isMedia =
        isImg || lowerMime.startsWith("video/") || lowerMime.startsWith("audio/");
      try {
        if (!isMedia && file.size <= 60 * 1024) {
          const text = await file.text();
          if (!text.includes("\u0000")) {
            current.push({
              name: file.name,
              mimeType: mime,
              size: file.size,
              isBinary: false,
              textContent: text,
            });
            continue;
          }
        }
        const { dataUrl, base64 } = await __mainRuntimeContext.readFileAsBase64(file);
        const fallbackExt = isImg ? "png" : "bin";
        let finalName = file.name || `${isImg ? "image" : "file"}-${Date.now()}.${fallbackExt}`;
        let finalMime = isImg && !lowerMime.startsWith("image/") ? inferredImgMime || "image/png" : mime;
        let finalSize = file.size;
        let finalBase64 = base64;
        let finalPreview: string | undefined =
          __mainRuntimeContext.canPreviewImageMime(finalMime, state.platform) && file.size <= 12 * 1024 * 1024
            ? dataUrl
            : undefined;

        if (__mainRuntimeContext.isHeicMimeOrName(finalName, finalMime)) {
          let converted = false;
          if (!__mainRuntimeContext.isMobilePlatform(state.platform)) {
            try {
              const nativeRes = await __mainRuntimeContext.invoke<PickedLocalAttachment | null>("convert_heic_to_jpeg", {
                name: finalName,
                dataBase64: base64,
              });
              if (nativeRes && nativeRes.dataBase64) {
                finalName = nativeRes.name;
                finalMime = nativeRes.mimeType;
                finalSize = nativeRes.size;
                finalBase64 = nativeRes.dataBase64;
                finalPreview = nativeRes.previewDataUrl;
                converted = true;
              }
            } catch {
              // fall through to browser decode or original HEIC
            }
          }
          if (!converted) {
            const browserRes = await __mainRuntimeContext.convertBlobToJpegInBrowser(file);
            if (browserRes) {
              finalName = __mainRuntimeContext.replaceExtWithJpg(finalName);
              finalMime = "image/jpeg";
              finalSize = browserRes.size;
              finalBase64 = browserRes.base64;
              finalPreview = browserRes.size <= 12 * 1024 * 1024 ? browserRes.dataUrl : undefined;
            }
          }
        }

        current.push({
          name: finalName,
          mimeType: finalMime,
          size: finalSize,
          isBinary: true,
          dataBase64: finalBase64,
          previewDataUrl: finalPreview,
        });
      } catch {
        onError(__mainRuntimeContext.t("读取文件「{0}」失败", file.name));
      }
    }
    store[key] = current;
    __mainRuntimeContext.rerenderPreservingScroll();
  };

  __mainRuntimeContext.activeComposerPasteHandler = null;

  const tryPasteNativeClipboardImage = async (
    store: Record<string, DirectDraftAttachment[]>,
    key: string,
    onError: (msg: string) => void
  ): Promise<boolean> => {
    if (__mainRuntimeContext.isMobilePlatform(state.platform)) return false;
    const current = [...(store[key] ?? [])];
    if (current.length >= 6) {
      onError(__mainRuntimeContext.t("单次最多附加 6 个文件"));
      __mainRuntimeContext.rerenderPreservingScroll();
      return false;
    }
    try {
      const img = await __mainRuntimeContext.invoke<PickedLocalAttachment | null>("read_clipboard_image");
      if (!img || !img.dataBase64) return false;
      current.push({
        name: img.name,
        mimeType: img.mimeType,
        size: img.size,
        isBinary: true,
        dataBase64: img.dataBase64,
        previewDataUrl: img.previewDataUrl,
      });
      store[key] = current;
      __mainRuntimeContext.rerenderPreservingScroll();
      return true;
    } catch {
      return false;
    }
  };

  const appendGroupFiles = async (files: FileList | File[] | null) => {
    const gid = state.activeGroupId;
    if (!gid) return;
    await appendComposerFiles(files, __mainRuntimeContext.groupAttachedFiles, gid, (msg) => {
      if (__mainRuntimeContext.snapshot) __mainRuntimeContext.snapshot.notice = msg;
    });
  };

  const pickDesktopComposerFiles = async (
    store: Record<string, DirectDraftAttachment[]>,
    key: string,
    fallbackInputSel: string,
    onError: (msg: string) => void
  ) => {
    if (__mainRuntimeContext.isMobilePlatform(state.platform)) {
      document.querySelector<HTMLInputElement>(fallbackInputSel)?.click();
      return;
    }
    const current = [...(store[key] ?? [])];
    const remaining = 6 - current.length;
    if (remaining <= 0) {
      onError(__mainRuntimeContext.t("单次最多附加 6 个文件"));
      __mainRuntimeContext.rerenderPreservingScroll();
      return;
    }
    try {
      const picked = await __mainRuntimeContext.invoke<PickedLocalAttachment[]>("pick_local_attachment_files", {
        maxCount: remaining,
      });
      if (!picked || picked.length === 0) return;
      for (const item of picked) {
        if (current.length >= 6) break;
        current.push({
          name: item.name,
          mimeType: item.mimeType,
          size: item.size,
          isBinary: item.isBinary,
          textContent: item.textContent,
          dataBase64: item.dataBase64,
          previewDataUrl: item.previewDataUrl,
          localPath: item.localPath,
        });
      }
      store[key] = current;
      __mainRuntimeContext.rerenderPreservingScroll();
    } catch (err) {
      onError(String(err));
      __mainRuntimeContext.rerenderPreservingScroll();
    }
  };

  document.querySelector("#group-attach-btn")?.addEventListener("click", () => {
    const gid = state.activeGroupId;
    if (!gid) return;
    void pickDesktopComposerFiles(__mainRuntimeContext.groupAttachedFiles, gid, "#group-file-input", (msg) => {
      if (__mainRuntimeContext.snapshot) __mainRuntimeContext.snapshot.notice = msg;
    });
  });
  document.querySelector<HTMLInputElement>("#group-file-input")?.addEventListener("change", (ev) => {
    const input = ev.currentTarget as HTMLInputElement;
    const picked = Array.from(input.files ?? []);
    input.value = "";
    if (picked.length > 0) {
      void appendGroupFiles(picked);
    }
  });
  document.querySelectorAll<HTMLButtonElement>("[data-remove-group-attach-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const gid = state.activeGroupId;
      if (!gid) return;
      const idx = Number(btn.dataset.removeGroupAttachIdx ?? "-1");
      const arr = __mainRuntimeContext.groupAttachedFiles[gid] ?? [];
      if (idx >= 0 && idx < arr.length) {
        arr.splice(idx, 1);
        __mainRuntimeContext.groupAttachedFiles[gid] = arr;
        __mainRuntimeContext.rerenderPreservingScroll();
      }
    });
  });

  const submitGroupMessage = async () => {
    const group = __mainRuntimeContext.resolveEffectiveActiveGroup(state);
    const gid = group?.id ?? null;
    if (!gid || __mainRuntimeContext.groupSending) return;
    const raw = (__mainRuntimeContext.groupDrafts[gid] ?? "").trim();
    const files = __mainRuntimeContext.groupAttachedFiles[gid] ?? [];
    if (!raw && files.length === 0) return;
    __mainRuntimeContext.groupSending = true;
    let replyToId: string | null = null;
    let ok = false;
    try {
      const textFiles = files.filter((f) => !f.isBinary && f.textContent != null);
      const binFiles = files.filter((f) => f.isBinary && (f.dataBase64 != null || Boolean(f.localPath)));
      const attachBlock = textFiles
        .map((f) => {
          const ext = f.name.includes(".") ? f.name.split(".").pop()?.toLowerCase() ?? "text" : "text";
          return `${__mainRuntimeContext.t("[附件: {0}]", f.name)}\n\`\`\`${ext}\n${(f.textContent ?? "").trimEnd()}\n\`\`\``;
        })
        .join("\n\n");
      const combinedContent = [raw, attachBlock].filter(Boolean).join("\n\n");
      const uploadAttachments = await __mainRuntimeContext.buildUploadAttachmentsWithPdfText(binFiles);
      const group = state.groupChats.find((g) => g.id === gid);
      const chosen = (__mainRuntimeContext.groupTargets[gid] ?? []).filter((t) =>
        group?.members.some((m) => __mainRuntimeContext.sameAccountKey(m, t))
      );
      const membersForMention = (group?.members ?? []).map((m) => ({
        key: m,
        alias: __mainRuntimeContext.resolveMemberMeta(state, m).alias,
        providerShort: __mainRuntimeContext.memberProviderTag(m.providerId),
      }));
      const inline = __mainRuntimeContext.extractComposerAtMentions(combinedContent, membersForMention);
      let chosenAutoChannels: string[] = [];
      if (!inline.isAll) {
        const explicitForConflict = inline.hasMention ? inline.targets : chosen;
        const conflictCats = new Set(
          explicitForConflict.map((t) => __mainRuntimeContext.resolveMemberCategory(state, t).id)
        );
        chosenAutoChannels = (__mainRuntimeContext.groupAutoChannels[gid] ?? []).filter(
          (catId) =>
            !conflictCats.has(catId) &&
            (group?.members ?? []).some((m) => {
              const meta = __mainRuntimeContext.resolveMemberMeta(state, m);
              return !meta.loggedOut && __mainRuntimeContext.resolveMemberCategory(state, m).id === catId;
            })
        );
        __mainRuntimeContext.groupAutoChannels[gid] = chosenAutoChannels;
      }
      replyToId = __mainRuntimeContext.groupReplyToMsgId[gid] ?? null;
      __mainRuntimeContext.forceChatScrollBottomKeys.add(`group:${gid}`);
      __mainRuntimeContext.groupDrafts[gid] = "";
      __mainRuntimeContext.groupAttachedFiles[gid] = [];
      __mainRuntimeContext.groupReplyToMsgId[gid] = null;
      __mainRuntimeContext.render();
      __mainRuntimeContext.restoreScrollPosition();
      ok = await __mainRuntimeContext.callCommand("send_group_message", {
        groupId: gid,
        content: combinedContent,
        targetMembers: chosen.length > 0 ? chosen : null,
        autoChannels: chosenAutoChannels.length > 0 ? chosenAutoChannels : null,
        attachments: uploadAttachments.length > 0 ? uploadAttachments : undefined,
        replyToId,
        templateId: __mainRuntimeContext.groupSelectedTemplateIds[gid] || null,
      });
      if (ok) {
        __mainRuntimeContext.forceChatScrollBottomKeys.add(`group:${gid}`);
      }
    } finally {
      __mainRuntimeContext.groupSending = false;
      if (!ok) {
        if (!__mainRuntimeContext.groupDrafts[gid] && raw) __mainRuntimeContext.groupDrafts[gid] = raw;
        if ((__mainRuntimeContext.groupAttachedFiles[gid] ?? []).length === 0 && files.length > 0) {
          __mainRuntimeContext.groupAttachedFiles[gid] = files;
        }
        if (!__mainRuntimeContext.groupReplyToMsgId[gid] && replyToId) {
          __mainRuntimeContext.groupReplyToMsgId[gid] = replyToId;
        }
      }
      __mainRuntimeContext.render();
      __mainRuntimeContext.restoreScrollPosition();
    }
  };

  const bindSlashTemplateMenu = (
    inputEl: HTMLTextAreaElement | null,
    menuEl: HTMLElement | null,
    onDraftChange: (nextVal: string) => void
  ): { isOpen: () => boolean; handleKeyDown: (ev: KeyboardEvent) => boolean } => {
    const templates = state.promptTemplates ?? [];
    let activeStart = -1;
    let activeIdx = 0;
    let filtered: PromptTemplate[] = [];

    const hide = () => {
      activeStart = -1;
      activeIdx = 0;
      filtered = [];
      if (menuEl) {
        menuEl.hidden = true;
        menuEl.innerHTML = "";
      }
    };

    const applyCandidate = (idx: number) => {
      const picked = filtered[idx];
      if (!picked || !inputEl || activeStart < 0) return;
      const cursor = inputEl.selectionStart ?? inputEl.value.length;
      const val = inputEl.value;
      const nextVal = val.slice(0, activeStart) + picked.content + val.slice(cursor);
      inputEl.value = nextVal;
      onDraftChange(nextVal);
      const nextCursor = activeStart + picked.content.length;
      inputEl.setSelectionRange(nextCursor, nextCursor);
      hide();
    };

    const renderMenu = () => {
      if (!menuEl || filtered.length === 0) {
        hide();
        return;
      }
      if (activeIdx >= filtered.length) activeIdx = 0;
      if (activeIdx < 0) activeIdx = filtered.length - 1;
      menuEl.innerHTML =
        `<div class="group-mention-group-title">${__mainRuntimeContext.tHtml("快捷指令模板（↑↓选择 · Enter插入）")}</div>` +
        filtered
          .map(
            (t, i) => `
          <button class="group-mention-item ${i === activeIdx ? "active" : ""}" data-slash-idx="${i}" type="button">
            <span class="group-mention-item-label">/${__mainRuntimeContext.escapeHtml(t.shortcut)} · ${__mainRuntimeContext.escapeHtml(t.title)}</span>
            <span class="group-mention-item-sub">${__mainRuntimeContext.escapeHtml(t.content.slice(0, 48))}</span>
          </button>
        `
          )
          .join("");
      menuEl.hidden = false;
      menuEl.querySelectorAll<HTMLButtonElement>("[data-slash-idx]").forEach((btn) => {
        btn.addEventListener("mousedown", (ev) => {
          ev.preventDefault();
          const idx = Number(btn.dataset.slashIdx ?? "-1");
          if (idx >= 0) applyCandidate(idx);
        });
      });
      menuEl
        .querySelector<HTMLElement>(".group-mention-item.active")
        ?.scrollIntoView({ block: "nearest" });
    };

    const sync = () => {
      if (!inputEl || !menuEl || templates.length === 0) {
        hide();
        return;
      }
      const cursor = inputEl.selectionStart ?? inputEl.value.length;
      const before = inputEl.value.slice(0, cursor);
      const m = /(?:^|\s)\/([^\s]*)$/.exec(before);
      if (!m) {
        hide();
        return;
      }
      const queryLower = m[1].toLowerCase();
      const slashStart = m.index + (m[0].startsWith("/") ? 0 : 1);
      const matched = templates.filter(
        (t) =>
          !queryLower ||
          t.shortcut.toLowerCase().includes(queryLower) ||
          t.title.toLowerCase().includes(queryLower) ||
          t.content.toLowerCase().includes(queryLower)
      );
      if (matched.length === 0) {
        hide();
        return;
      }
      activeStart = slashStart;
      filtered = matched.slice(0, 12);
      activeIdx = 0;
      renderMenu();
    };

    inputEl?.addEventListener("input", sync);
    inputEl?.addEventListener("click", sync);
    inputEl?.addEventListener("blur", () => {
      window.setTimeout(hide, 120);
    });

    return {
      isOpen: () => Boolean(menuEl && !menuEl.hidden && filtered.length > 0),
      handleKeyDown: (ev: KeyboardEvent) => {
        if (!menuEl || menuEl.hidden || filtered.length === 0) return false;
        if (ev.key === "ArrowDown") {
          ev.preventDefault();
          activeIdx = (activeIdx + 1) % filtered.length;
          renderMenu();
          return true;
        }
        if (ev.key === "ArrowUp") {
          ev.preventDefault();
          activeIdx = (activeIdx - 1 + filtered.length) % filtered.length;
          renderMenu();
          return true;
        }
        if ((ev.key === "Enter" && !__mainRuntimeContext.isImeComposingKeyEvent(ev)) || ev.key === "Tab") {
          ev.preventDefault();
          applyCandidate(activeIdx);
          return true;
        }
        if (ev.key === "Escape") {
          ev.preventDefault();
          ev.stopPropagation();
          hide();
          return true;
        }
        return false;
      },
    };
  };

  const groupInputEl = document.querySelector<HTMLTextAreaElement>("#group-chat-input");
  const effectiveActiveGroup = __mainRuntimeContext.resolveEffectiveActiveGroup(state);
  if (groupInputEl && effectiveActiveGroup) {
    const activeGid = effectiveActiveGroup.id;
    const activeGroup = effectiveActiveGroup;
    const mentionMenuEl = document.querySelector<HTMLElement>("#group-mention-menu");
    const targetHintEl = document.querySelector<HTMLElement>("#group-target-hint");

    type MentionCandidate = { label: string; sub: string; insert: string; groupLabel?: string };
    const composerMembers = (activeGroup?.members ?? []).map((m) => ({
      key: m,
      alias: __mainRuntimeContext.resolveMemberMeta(state, m).alias,
      providerShort: __mainRuntimeContext.memberProviderTag(m.providerId),
      categoryId: __mainRuntimeContext.resolveMemberCategory(state, m).id,
    }));
    const activeWorkflowMode: GroupWorkflowMode = activeGroup?.workflowMode ?? "parallel";
    const activeRelayHops = activeGroup?.maxRelayHops ?? 2;
    const composerCategories = activeGroup
      ? __mainRuntimeContext.groupByMemberCategory(
          state,
          activeGroup.members
            .filter((m) => !__mainRuntimeContext.resolveMemberMeta(state, m).loggedOut)
            .map((m) => ({ key: m }))
        )
      : [];
    const mentionCandidates: MentionCandidate[] = activeGroup
      ? [
          {
            label: __mainRuntimeContext.t("全体成员"),
            sub: __mainRuntimeContext.t("向全部有效成员转发"),
            insert: __mainRuntimeContext.getLanguage() === "en" ? "all" : "全体成员",
          },
          ...__mainRuntimeContext.groupByMemberCategory(
            state,
            activeGroup.members.map((m) => ({ key: m }))
          ).flatMap((cat) =>
            cat.items.map(({ key: m }) => {
              const meta = __mainRuntimeContext.resolveMemberMeta(state, m);
              const tag = __mainRuntimeContext.memberProviderTag(m.providerId);
              const disambig = __mainRuntimeContext.formatDisambiguatedMentionLabel(
                meta.alias,
                tag,
                m.uuid,
                composerMembers
              );
              const roleText = (activeGroup.memberRoles ?? []).find((r) =>
                __mainRuntimeContext.sameAccountKey(r.member, m)
              )?.role;
              return {
                label: disambig,
                sub: meta.loggedOut
                  ? __mainRuntimeContext.t("{0} · 未登录", cat.label)
                  : meta.pageError
                    ? __mainRuntimeContext.t("{0} · 状态异常", cat.label)
                    : roleText
                      ? `${cat.label} · ${roleText}`
                      : cat.label,
                insert: disambig,
                groupLabel: cat.label,
              };
            })
          ),
        ]
      : [];

    let filteredMentions: MentionCandidate[] = [];
    let activeMentionStart = -1;
    let activeMentionIdx = 0;

    const findActiveAtQuery = (
      val: string,
      cursor: number
    ): { start: number; query: string } | null => {
      const before = val.slice(0, cursor);
      for (let i = before.length - 1; i >= 0; i -= 1) {
        const ch = before[i];
        if (/\s/.test(ch)) return null;
        if (ch === "@") {
          if (i > 0 && __mainRuntimeContext.isAsciiWordChar(before[i - 1])) return null;
          return { start: i, query: before.slice(i + 1) };
        }
      }
      return null;
    };

    const syncInlineMentionAutoExclusion = () => {
      if (!activeGroup) return;
      const inline = __mainRuntimeContext.extractComposerAtMentions(groupInputEl.value, composerMembers);
      if (!inline.hasMention) return;
      const prevAuto = __mainRuntimeContext.groupAutoChannels[activeGid] ?? [];
      if (prevAuto.length === 0) return;

      let nextAuto = prevAuto;
      if (inline.isAll) {
        nextAuto = [];
      } else {
        const conflictCats = new Set(
          inline.targets.map((t) => __mainRuntimeContext.resolveMemberCategory(state, t).id)
        );
        nextAuto = prevAuto.filter((catId) => !conflictCats.has(catId));
      }

      if (nextAuto.length !== prevAuto.length) {
        __mainRuntimeContext.groupAutoChannels[activeGid] = nextAuto;
        const removed = prevAuto.filter((c) => !nextAuto.includes(c));
        for (const catId of removed) {
          document
            .querySelector(`[data-group-target-auto="${CSS.escape(catId)}"]`)
            ?.classList.remove("active");
          const catInfo = composerCategories.find((c) => c.id === catId);
          const allSelected = Boolean(
            catInfo &&
              catInfo.items.length > 0 &&
              catInfo.items.every((m) =>
                (__mainRuntimeContext.groupTargets[activeGid] ?? []).some((t) => __mainRuntimeContext.sameAccountKey(t, m.key))
              )
          );
          if (!allSelected) {
            document
              .querySelector(`[data-group-target-cat="${CSS.escape(catId)}"]`)
              ?.classList.remove("active");
          }
        }
        const validSelected = (__mainRuntimeContext.groupTargets[activeGid] ?? []).filter((t) =>
          activeGroup.members.some((m) => __mainRuntimeContext.sameAccountKey(m, t))
        );
        if (validSelected.length === 0 && nextAuto.length === 0) {
          document.querySelector('[data-group-target="all"]')?.classList.add("active");
        }
      }
    };

    const updateComposerHint = () => {
      if (!targetHintEl || !activeGroup) return;
      const validSelected = (__mainRuntimeContext.groupTargets[activeGid] ?? []).filter((t) =>
        activeGroup.members.some((m) => __mainRuntimeContext.sameAccountKey(m, t))
      );
      const validAutoLabels = (__mainRuntimeContext.groupAutoChannels[activeGid] ?? [])
        .map((id) => {
          const cat = composerCategories.find((c) => c.id === id);
          return cat ? { id: cat.id, label: cat.label } : null;
        })
        .filter((x): x is { id: string; label: string } => Boolean(x));
      targetHintEl.textContent = __mainRuntimeContext.formatComposerHintText(
        groupInputEl.value,
        validSelected,
        composerMembers,
        activeWorkflowMode,
        activeRelayHops,
        validAutoLabels
      );
    };

    const hideMentionMenu = () => {
      filteredMentions = [];
      activeMentionStart = -1;
      activeMentionIdx = 0;
      if (mentionMenuEl) {
        mentionMenuEl.hidden = true;
        mentionMenuEl.innerHTML = "";
      }
    };

    const applyMentionCandidate = (idx: number) => {
      const picked = filteredMentions[idx];
      if (!picked || activeMentionStart < 0) return;
      const cursor = groupInputEl.selectionStart ?? groupInputEl.value.length;
      const val = groupInputEl.value;
      const inserted = `@${picked.insert} `;
      const nextVal = val.slice(0, activeMentionStart) + inserted + val.slice(cursor);
      groupInputEl.value = nextVal;
      __mainRuntimeContext.groupDrafts[activeGid] = nextVal;
      const nextCursor = activeMentionStart + inserted.length;
      groupInputEl.setSelectionRange(nextCursor, nextCursor);
      hideMentionMenu();
      syncInlineMentionAutoExclusion();
      updateComposerHint();
    };

    const renderMentionMenu = () => {
      if (!mentionMenuEl || filteredMentions.length === 0) {
        hideMentionMenu();
        return;
      }
      if (activeMentionIdx >= filteredMentions.length) activeMentionIdx = 0;
      if (activeMentionIdx < 0) activeMentionIdx = filteredMentions.length - 1;
      let prevGroup = "";
      mentionMenuEl.innerHTML = filteredMentions
        .map((c, i) => {
          let headerHtml = "";
          if (c.groupLabel && c.groupLabel !== prevGroup) {
            prevGroup = c.groupLabel;
            headerHtml = `<div class="group-mention-group-title">${__mainRuntimeContext.escapeHtml(c.groupLabel)}</div>`;
          }
          return `
            ${headerHtml}
            <button
              class="group-mention-item ${i === activeMentionIdx ? "active" : ""}"
              data-mention-idx="${i}"
              type="button"
            >
              <span class="group-mention-item-label">@${__mainRuntimeContext.escapeHtml(c.label)}</span>
              <span class="group-mention-item-sub">${__mainRuntimeContext.escapeHtml(c.sub)}</span>
            </button>
          `;
        })
        .join("");
      mentionMenuEl.hidden = false;
      mentionMenuEl.querySelectorAll<HTMLButtonElement>("[data-mention-idx]").forEach((btn) => {
        btn.addEventListener("mousedown", (ev) => {
          ev.preventDefault();
          const idx = Number(btn.dataset.mentionIdx ?? "-1");
          if (idx >= 0) applyMentionCandidate(idx);
        });
      });
      mentionMenuEl
        .querySelector<HTMLElement>(".group-mention-item.active")
        ?.scrollIntoView({ block: "nearest" });
    };

    const syncMentionMenu = () => {
      if (!mentionMenuEl || mentionCandidates.length === 0) {
        hideMentionMenu();
        return;
      }
      const cursor = groupInputEl.selectionStart ?? groupInputEl.value.length;
      const activeAt = findActiveAtQuery(groupInputEl.value, cursor);
      if (!activeAt) {
        hideMentionMenu();
        return;
      }
      const q = activeAt.query.trim().toLowerCase();
      const matched = mentionCandidates.filter(
        (c) =>
          !q ||
          c.label.toLowerCase().includes(q) ||
          c.sub.toLowerCase().includes(q)
      );
      if (matched.length === 0) {
        hideMentionMenu();
        return;
      }
      activeMentionStart = activeAt.start;
      filteredMentions = matched;
      activeMentionIdx = 0;
      renderMentionMenu();
    };

    const groupSlashMenuCtrl = bindSlashTemplateMenu(
      groupInputEl,
      document.querySelector<HTMLElement>("#group-slash-menu"),
      (nextVal) => {
        __mainRuntimeContext.groupDrafts[activeGid] = nextVal;
        __mainRuntimeContext.autoResizeComposerTextarea(groupInputEl);
      }
    );

    __mainRuntimeContext.autoResizeComposerTextarea(groupInputEl);
    groupInputEl.addEventListener("input", () => {
      __mainRuntimeContext.groupDrafts[activeGid] = groupInputEl.value;
      __mainRuntimeContext.autoResizeComposerTextarea(groupInputEl);
      syncInlineMentionAutoExclusion();
      updateComposerHint();
      syncMentionMenu();
    });
    groupInputEl.addEventListener("click", () => {
      syncMentionMenu();
    });
    groupInputEl.addEventListener("blur", () => {
      window.setTimeout(hideMentionMenu, 120);
    });
    const handleGroupPaste = (ev: ClipboardEvent) => {
      const pasted = __mainRuntimeContext.extractClipboardFiles(ev.clipboardData);
      if (pasted.length > 0) {
        ev.preventDefault();
        void appendGroupFiles(pasted);
        return;
      }
      const plainText = ev.clipboardData?.getData("text/plain") ?? "";
      if (!plainText && activeGid && !__mainRuntimeContext.isMobilePlatform(state.platform)) {
        const gid = activeGid;
        void tryPasteNativeClipboardImage(__mainRuntimeContext.groupAttachedFiles, gid, (msg) => {
          if (__mainRuntimeContext.snapshot) __mainRuntimeContext.snapshot.notice = msg;
        });
      }
    };
    const groupStageEl = groupInputEl.closest<HTMLElement>(".group-chat-stage");
    __mainRuntimeContext.bindComposerDropZone(groupStageEl, (files) => {
      void appendGroupFiles(files);
    });
    groupInputEl.addEventListener("paste", handleGroupPaste);
    __mainRuntimeContext.activeComposerPasteHandler = handleGroupPaste;
    groupInputEl.addEventListener("keydown", (ev) => {
      if (mentionMenuEl && !mentionMenuEl.hidden && filteredMentions.length > 0) {
        if (ev.key === "ArrowDown") {
          ev.preventDefault();
          activeMentionIdx = (activeMentionIdx + 1) % filteredMentions.length;
          renderMentionMenu();
          return;
        }
        if (ev.key === "ArrowUp") {
          ev.preventDefault();
          activeMentionIdx =
            (activeMentionIdx - 1 + filteredMentions.length) % filteredMentions.length;
          renderMentionMenu();
          return;
        }
        if ((ev.key === "Enter" && !__mainRuntimeContext.isImeComposingKeyEvent(ev)) || ev.key === "Tab") {
          ev.preventDefault();
          applyMentionCandidate(activeMentionIdx);
          return;
        }
        if (ev.key === "Escape") {
          ev.preventDefault();
          ev.stopPropagation();
          hideMentionMenu();
          return;
        }
      }
      if (groupSlashMenuCtrl.handleKeyDown(ev)) {
        return;
      }
      if (ev.key === "Enter" && !__mainRuntimeContext.isImeComposingKeyEvent(ev) && (!ev.shiftKey || ev.metaKey || ev.ctrlKey)) {
        ev.preventDefault();
        void submitGroupMessage();
      }
    });
  }

  groupInputEl?.addEventListener("blur", () => {
    if (__mainRuntimeContext.pendingFullRenderAfterBlur) {
      __mainRuntimeContext.pendingFullRenderAfterBlur = false;
      requestAnimationFrame(() => {
        if (!__mainRuntimeContext.imeComposing && document.activeElement?.id !== "group-chat-input") {
          __mainRuntimeContext.render();
        }
      });
    }
  });

  document.querySelector("#group-send-btn")?.addEventListener("click", () => {
    void submitGroupMessage();
  });

  document.querySelector("#theme-toggle-btn")?.addEventListener("click", () => {
    __mainRuntimeContext.cycleThemeMode();
  });

  const openSettingsModal = async (initialTab: SettingsTab = "general") => {
    if (__mainRuntimeContext.modal.kind !== "none") return;
    const bridgeCfg = state.settings.browserBridge;
    const openingModal: ModalMode = {
      kind: "settings",
      tab: initialTab,
      minimizeToTray: state.settings.minimizeToTray,
      preventSleep: Boolean(state.settings.preventSleep),
      telemetryEnabled: state.settings.telemetryEnabled ?? true,
      diagSummary: "",
      diagPreview: null,
      diagBusy: false,
      diagResult: null,
      diagError: null,
      globalShortcut: state.settings.globalShortcut,
      autoApprove: Boolean(state.settings.autoApprove),
      isolateSameProxyKeepAlive: Boolean(state.settings.isolateSameProxyKeepAlive),
      maxWarmDesktopViews: Math.max(
        2,
        Math.min(
          24,
          state.settings.maxWarmDesktopViews ?? (state.platform === "windows" ? 4 : 10)
        )
      ),
      idleReclaimMins: Math.max(0, Math.min(180, state.settings.idleReclaimMins ?? 30)),
      silentSyncIntervalMins: state.settings.silentSyncIntervalMins ?? 15,
      enableProtocolTransport: state.settings.enableProtocolTransport ?? true,
      uiZoomPercent: __mainRuntimeContext.clampUiZoomPercent(state.settings.uiZoomPercent),
      downloadDirectory: state.settings.downloadDirectory ?? "",
      replyNotificationEnabled: state.settings.replyNotificationEnabled ?? true,
      replySoundEnabled: state.settings.replySoundEnabled ?? true,
      replySoundPreset: __mainRuntimeContext.resolveReplySoundPreset(state.settings.replySoundPreset).id,
      replySoundVolume: Math.max(10, Math.min(100, state.settings.replySoundVolume ?? 85)),
      replySoundCustomName: state.settings.replySoundCustomName ?? null,
      replySoundCustomDataUrl: state.settings.replySoundCustomDataUrl ?? null,
      clearReplySoundCustom: false,
      notifyOnlyWhenBackground: Boolean(state.settings.notifyOnlyWhenBackground),
      bridgeEnabled: Boolean(bridgeCfg?.enabled),
      bridgePort: bridgeCfg?.port && bridgeCfg.port >= 1024 ? bridgeCfg.port : 17865,
      bridgeMaxSteps: bridgeCfg?.maxAgentSteps && bridgeCfg.maxAgentSteps >= 1 ? bridgeCfg.maxAgentSteps : 12,
      bridgeRequireApproval: bridgeCfg?.requireApprovalForSensitive ?? true,
      bridgeStatus: null,
      bridgeSaving: false,
      bridgeMessage: null,
      imStatuses: [],
      imEditing: null,
      imSaving: false,
      imMessage: null,
      imWechatQr: null,
      imWechatQrStatus: null,
      imWechatQrPolling: false,
      translationEngine: state.settings.translationEngine || "free",
      translationTargetLang: state.settings.translationTargetLang || "zh-CN",
      translationSecondaryLang: state.settings.translationSecondaryLang || "en",
      translationMuseUuids: [...(state.settings.translationMuseUuids ?? [])],
      broadcastChannel: (() => {
        try {
          return localStorage.getItem(__mainRuntimeContext.BROADCAST_CHANNEL_STORAGE_KEY) ?? "";
        } catch {
          return "";
        }
      })(),
      broadcastPrompt: (() => {
        try {
          const saved = localStorage.getItem(__mainRuntimeContext.BROADCAST_PROMPT_STORAGE_KEY);
          return saved !== null ? saved : __mainRuntimeContext.BROADCAST_DEFAULT_PROMPT;
        } catch {
          return __mainRuntimeContext.BROADCAST_DEFAULT_PROMPT;
        }
      })(),
      broadcastSending: false,
      broadcastProgress: null,
    };
    await __mainRuntimeContext.setModal(openingModal);
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(`.settings-tabs [data-settings-tab="${initialTab}"]`)?.scrollIntoView({ block: "nearest", inline: "center" });
    });
    if (!__mainRuntimeContext.isMobilePlatform(state.platform)) {
      __mainRuntimeContext.invoke<BrowserBridgeStatus>("get_browser_bridge_status")
        .then((st) => {
          if (__mainRuntimeContext.modal === openingModal && __mainRuntimeContext.modal.kind === "settings") {
            __mainRuntimeContext.modal.bridgeStatus = st;
            if (__mainRuntimeContext.modal.tab === "integrations") __mainRuntimeContext.render();
          }
        })
        .catch(() => {});
      __mainRuntimeContext.invoke<ImChannelRuntimeStatus[]>("get_im_channel_statuses")
        .then((list) => {
          if (__mainRuntimeContext.modal === openingModal && __mainRuntimeContext.modal.kind === "settings") {
            __mainRuntimeContext.modal.imStatuses = list;
            if (__mainRuntimeContext.modal.tab === "integrations") __mainRuntimeContext.render();
          }
        })
        .catch(() => {});
      __mainRuntimeContext.startImStatusPolling(openingModal);
    }
  };

  document.querySelector("#settings-btn")?.addEventListener("click", () => {
    void openSettingsModal();
  });
  document.querySelectorAll<HTMLElement>("[data-open-im-settings]").forEach((btn) => {
    btn.addEventListener("click", () => {
      void openSettingsModal("integrations");
    });
  });
  document.querySelectorAll<HTMLElement>("[data-open-broadcast-settings]").forEach((btn) => {
    btn.addEventListener("click", () => {
      void openSettingsModal("broadcast");
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-settings-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "settings" || __mainRuntimeContext.modal.saving) return;
      const nextTab = btn.dataset.settingsTab as SettingsTab | undefined;
      if (!nextTab || __mainRuntimeContext.modal.tab === nextTab) return;
      __mainRuntimeContext.modal.tab = nextTab;
      __mainRuntimeContext.modalInnerScrollTops[".settings-tab-body"] = 0;
      __mainRuntimeContext.render();
      const bodyEl = document.querySelector<HTMLElement>(".settings-tab-body");
      if (bodyEl) bodyEl.scrollTop = 0;
    });
  });

  document.querySelector<HTMLSelectElement>("#modal-language-select")?.addEventListener("change", (event) => {
    const value = (event.currentTarget as HTMLSelectElement).value;
    if (value !== "zh-CN" && value !== "en") return;
    __mainRuntimeContext.setLanguage(value);
    void __mainRuntimeContext.syncNativeLanguage();
    __mainRuntimeContext.rerenderPreservingScroll();
    document.querySelector<HTMLSelectElement>("#modal-language-select")?.focus({ preventScroll: true });
  });

  document.querySelector("#modal-pick-download-directory")?.addEventListener("click", async () => {
    const currentModal = __mainRuntimeContext.modal;
    if (currentModal.kind !== "settings" || currentModal.saving || currentModal.pickingDownloadDirectory) return;
    currentModal.pickingDownloadDirectory = true;
    currentModal.error = undefined;
    __mainRuntimeContext.rerenderPreservingScroll();
    try {
      const directory = await __mainRuntimeContext.invoke<string | null>("pick_download_directory", {
        currentDirectory: currentModal.downloadDirectory || null,
      });
      if (directory) currentModal.downloadDirectory = directory;
    } catch (err) {
      currentModal.error = String(err);
    } finally {
      currentModal.pickingDownloadDirectory = false;
      if (__mainRuntimeContext.modal === currentModal) __mainRuntimeContext.rerenderPreservingScroll();
    }
  });
  document.querySelector("#modal-reset-download-directory")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "settings" || __mainRuntimeContext.modal.saving || __mainRuntimeContext.modal.pickingDownloadDirectory) return;
    __mainRuntimeContext.modal.downloadDirectory = "";
    __mainRuntimeContext.modal.error = undefined;
    __mainRuntimeContext.rerenderPreservingScroll();
  });

  const syncZoomControlsDom = (zoomVal: number) => {
    const slider = document.querySelector<HTMLInputElement>("#modal-ui-zoom-slider");
    if (slider) slider.value = String(zoomVal);
    const pctEl = document.querySelector("#modal-ui-zoom-pct");
    if (pctEl) pctEl.textContent = `${zoomVal}%`;
    document.querySelectorAll<HTMLButtonElement>("[data-ui-zoom-preset]").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.uiZoomPreset) === zoomVal);
    });
  };
  document.querySelector<HTMLInputElement>("#modal-ui-zoom-slider")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "settings") return;
    const val = __mainRuntimeContext.clampUiZoomPercent(Number((ev.currentTarget as HTMLInputElement).value));
    __mainRuntimeContext.modal.uiZoomPercent = val;
    syncZoomControlsDom(val);
    void __mainRuntimeContext.applyFrontendUiZoom(val, false);
  });
  document.querySelectorAll<HTMLButtonElement>("[data-ui-zoom-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "settings" || __mainRuntimeContext.modal.saving) return;
      const val = __mainRuntimeContext.clampUiZoomPercent(Number(btn.dataset.uiZoomPreset));
      __mainRuntimeContext.modal.uiZoomPercent = val;
      syncZoomControlsDom(val);
      void __mainRuntimeContext.applyFrontendUiZoom(val, false);
    });
  });
  document.querySelector("#modal-ui-zoom-reset-btn")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "settings" || __mainRuntimeContext.modal.saving) return;
    __mainRuntimeContext.modal.uiZoomPercent = 100;
    syncZoomControlsDom(100);
    void __mainRuntimeContext.applyFrontendUiZoom(100, false);
  });

  document.querySelector("#open-account-btn")?.addEventListener("click", () => {
    void openAccountModal();
  });

  document.querySelector("#sync-btn")?.addEventListener("click", () => {
    void openSyncModal();
  });

  if (__mainRuntimeContext.modal.kind === "account") {
    const refreshAccountDevicesInModal = async (cur: Extract<ModalMode, { kind: "account" }>) => {
      const opSeq = __mainRuntimeContext.accountAuthOpSeq;
      cur.devicesBusy = true;
      __mainRuntimeContext.render();
      try {
        const res = await __mainRuntimeContext.invoke<CloudAccountDevicesResponse>("account_list_devices");
        const freshSnap = await __mainRuntimeContext.invoke<ManagerSnapshot>("get_manager_state");
        if (opSeq !== __mainRuntimeContext.accountAuthOpSeq || !freshSnap.cloudAccount?.loggedIn) return;
        __mainRuntimeContext.snapshot = freshSnap;
        if (__mainRuntimeContext.modal === cur) {
          cur.devices = res.devices;
          cur.maxDevices = res.maxDevices;
        }
      } catch (err) {
        if (opSeq !== __mainRuntimeContext.accountAuthOpSeq) return;
        if (__mainRuntimeContext.modal === cur) cur.error = String(err);
      } finally {
        if (opSeq === __mainRuntimeContext.accountAuthOpSeq && __mainRuntimeContext.modal === cur) {
          cur.devicesBusy = false;
          __mainRuntimeContext.render();
        }
      }
    };

    const submitAccountAuth = async () => {
      const cur = __mainRuntimeContext.modal;
      if (cur.kind !== "account" || cur.busy) return;
      const username = cur.username.trim();
      const password = cur.password;
      const isReg = cur.authTab === "register";
      if (!username) {
        cur.error = __mainRuntimeContext.t("请输入用户名");
        __mainRuntimeContext.render();
        return;
      }
      if (!password) {
        cur.error = __mainRuntimeContext.t("请输入密码");
        __mainRuntimeContext.render();
        return;
      }
      if (isReg && password !== cur.confirmPassword) {
        cur.error = __mainRuntimeContext.t("两次输入的密码不一致");
        __mainRuntimeContext.render();
        return;
      }
      const hasOfficial = Boolean(__mainRuntimeContext.snapshot?.officialServerUrl?.trim());
      const targetUrl =
        !hasOfficial || cur.showAdvancedServer
          ? cur.serverUrl.trim() || null
          : __mainRuntimeContext.snapshot?.officialServerUrl?.trim() || null;

      const opSeq = ++__mainRuntimeContext.accountAuthOpSeq;
      cur.busy = true;
      cur.error = undefined;
      cur.hint = undefined;
      __mainRuntimeContext.render();
      try {
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("account_auth", {
          serverUrl: targetUrl,
          username,
          password,
          inviteCode: isReg && cur.inviteCode.trim() ? cur.inviteCode.trim() : null,
          isRegister: isReg,
        });
        if (opSeq !== __mainRuntimeContext.accountAuthOpSeq) return;
        __mainRuntimeContext.syncViewModeFromSnapshot(__mainRuntimeContext.snapshot);
        await __mainRuntimeContext.syncProLicenseStatus(true);
        if (opSeq !== __mainRuntimeContext.accountAuthOpSeq) return;
        if (__mainRuntimeContext.modal === cur) {
          cur.password = "";
          cur.confirmPassword = "";
          cur.inviteCode = "";
          cur.hint = isReg ? __mainRuntimeContext.t("注册并登录成功") : __mainRuntimeContext.t("登录成功");
          cur.busy = false;
          await refreshAccountDevicesInModal(cur);
        }
      } catch (err) {
        if (__mainRuntimeContext.modal === cur) {
          cur.busy = false;
          cur.error = String(err);
          __mainRuntimeContext.render();
        }
      }
    };

    document.querySelectorAll<HTMLButtonElement>("[data-account-auth-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (__mainRuntimeContext.modal.kind !== "account" || __mainRuntimeContext.modal.busy) return;
        const tab = btn.dataset.accountAuthTab === "register" ? "register" : "login";
        __mainRuntimeContext.modal.authTab = tab;
        __mainRuntimeContext.modal.error = undefined;
        __mainRuntimeContext.modal.hint = undefined;
        __mainRuntimeContext.render();
      });
    });

    document.querySelector("#account-toggle-server-btn")?.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "account" || __mainRuntimeContext.modal.busy) return;
      __mainRuntimeContext.modal.showAdvancedServer = !__mainRuntimeContext.modal.showAdvancedServer;
      __mainRuntimeContext.render();
    });

    document.querySelector<HTMLInputElement>("#account-username-input")?.addEventListener("input", (ev) => {
      if (__mainRuntimeContext.modal.kind === "account") {
        __mainRuntimeContext.modal.username = (ev.currentTarget as HTMLInputElement).value;
        __mainRuntimeContext.modal.error = undefined;
      }
    });
    document.querySelector<HTMLInputElement>("#account-password-input")?.addEventListener("input", (ev) => {
      if (__mainRuntimeContext.modal.kind === "account") {
        __mainRuntimeContext.modal.password = (ev.currentTarget as HTMLInputElement).value;
        __mainRuntimeContext.modal.error = undefined;
      }
    });
    document.querySelector<HTMLInputElement>("#account-password-confirm-input")?.addEventListener("input", (ev) => {
      if (__mainRuntimeContext.modal.kind === "account") {
        __mainRuntimeContext.modal.confirmPassword = (ev.currentTarget as HTMLInputElement).value;
        __mainRuntimeContext.modal.error = undefined;
      }
    });
    document.querySelector<HTMLInputElement>("#account-invite-input")?.addEventListener("input", (ev) => {
      if (__mainRuntimeContext.modal.kind === "account") {
        __mainRuntimeContext.modal.inviteCode = (ev.currentTarget as HTMLInputElement).value;
        __mainRuntimeContext.modal.error = undefined;
      }
    });
    document.querySelector<HTMLInputElement>("#account-server-url-input")?.addEventListener("input", (ev) => {
      if (__mainRuntimeContext.modal.kind === "account") {
        __mainRuntimeContext.modal.serverUrl = (ev.currentTarget as HTMLInputElement).value;
        __mainRuntimeContext.modal.error = undefined;
      }
    });
    document.querySelector<HTMLInputElement>("#account-pro-code-input")?.addEventListener("input", (ev) => {
      if (__mainRuntimeContext.modal.kind === "account") {
        __mainRuntimeContext.modal.proCode = (ev.currentTarget as HTMLInputElement).value;
        __mainRuntimeContext.modal.error = undefined;
      }
    });

    ["#account-username-input", "#account-password-input", "#account-password-confirm-input", "#account-invite-input", "#account-server-url-input"].forEach(
      (sel) => {
        document.querySelector<HTMLInputElement>(sel)?.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter" && !__mainRuntimeContext.isImeComposingKeyEvent(ev)) {
            ev.preventDefault();
            void submitAccountAuth();
          }
        });
      }
    );

    document.querySelector("#account-auth-submit-btn")?.addEventListener("click", () => {
      void submitAccountAuth();
    });

    document.querySelector("#account-refresh-btn")?.addEventListener("click", () => {
      const cur = __mainRuntimeContext.modal;
      if (cur.kind !== "account" || cur.devicesBusy) return;
      const opSeq = __mainRuntimeContext.accountAuthOpSeq;
      cur.error = undefined;
      cur.hint = undefined;
      void __mainRuntimeContext.syncProLicenseStatus(true).then(() => {
        if (opSeq === __mainRuntimeContext.accountAuthOpSeq && __mainRuntimeContext.modal === cur) {
          return refreshAccountDevicesInModal(cur);
        }
        return undefined;
      });
    });

    document.querySelector("#account-pro-activate-btn")?.addEventListener("click", async () => {
      const cur = __mainRuntimeContext.modal;
      if (cur.kind !== "account" || cur.proBusy) return;
      const code = cur.proCode.trim();
      if (!code) {
        cur.error = __mainRuntimeContext.t("请输入 Pro 兑换码或授权码");
        __mainRuntimeContext.render();
        return;
      }
      cur.proBusy = true;
      cur.error = undefined;
      cur.hint = undefined;
      __mainRuntimeContext.render();
      try {
        __mainRuntimeContext.proLicenseStatus = await __mainRuntimeContext.invoke<ProLicenseStatusSnapshot>("plugin:pro|activate_pro_license", {
          token: code,
        });
        __mainRuntimeContext.proPluginAvailable = true;
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("account_refresh_profile");
        if (__mainRuntimeContext.modal === cur) {
          cur.proCode = "";
          cur.hint = __mainRuntimeContext.t("Pro 会员授权激活成功");
          await refreshAccountDevicesInModal(cur);
        }
      } catch (err) {
        if (__mainRuntimeContext.modal === cur) cur.error = String(err);
      } finally {
        if (__mainRuntimeContext.modal === cur) {
          cur.proBusy = false;
          __mainRuntimeContext.render();
        }
      }
    });

    document.querySelector("#account-pro-unbind-btn")?.addEventListener("click", async () => {
      const cur = __mainRuntimeContext.modal;
      if (cur.kind !== "account" || cur.proBusy) return;
      cur.proBusy = true;
      cur.error = undefined;
      cur.hint = undefined;
      __mainRuntimeContext.render();
      try {
        __mainRuntimeContext.proLicenseStatus = await __mainRuntimeContext.invoke<ProLicenseStatusSnapshot>("plugin:pro|clear_pro_license");
        if (__mainRuntimeContext.modal === cur) {
          cur.hint = __mainRuntimeContext.t("已解除本机授权绑定");
        }
      } catch (err) {
        if (__mainRuntimeContext.modal === cur) cur.error = String(err);
      } finally {
        if (__mainRuntimeContext.modal === cur) {
          cur.proBusy = false;
          __mainRuntimeContext.render();
        }
      }
    });

    document.querySelector("#account-open-sync-btn")?.addEventListener("click", async () => {
      await __mainRuntimeContext.setModal({ kind: "none" });
      await openSyncModal();
    });

    document.querySelectorAll<HTMLButtonElement>("[data-account-revoke-device]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const cur = __mainRuntimeContext.modal;
        const devId = btn.dataset.accountRevokeDevice || "";
        if (cur.kind !== "account" || !devId || cur.revokingDeviceId) return;
        cur.revokingDeviceId = devId;
        cur.error = undefined;
        cur.hint = undefined;
        __mainRuntimeContext.render();
        try {
          const devs = await __mainRuntimeContext.invoke<SelfHostedDeviceInfo[]>("account_revoke_device", {
            deviceId: devId,
          });
          __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("get_manager_state");
          if (__mainRuntimeContext.modal === cur) {
            cur.devices = devs;
            cur.hint = __mainRuntimeContext.t("已下线指定设备");
          }
        } catch (err) {
          if (__mainRuntimeContext.modal === cur) cur.error = String(err);
        } finally {
          if (__mainRuntimeContext.modal === cur) {
            cur.revokingDeviceId = null;
            __mainRuntimeContext.render();
          }
        }
      });
    });

    document.querySelector("#account-logout-btn")?.addEventListener("click", async () => {
      const cur = __mainRuntimeContext.modal;
      if (cur.kind !== "account" || cur.busy) return;
      __mainRuntimeContext.accountAuthOpSeq += 1;
      cur.busy = true;
      cur.devicesBusy = false;
      cur.error = undefined;
      cur.hint = undefined;
      __mainRuntimeContext.render();
      try {
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("account_logout");
        __mainRuntimeContext.syncViewModeFromSnapshot(__mainRuntimeContext.snapshot);
        await __mainRuntimeContext.syncProLicenseStatus(false);
        if (__mainRuntimeContext.modal === cur) {
          cur.devices = null;
          cur.password = "";
          cur.confirmPassword = "";
          cur.inviteCode = "";
          cur.hint = __mainRuntimeContext.t("已退出当前账号");
        }
      } catch (err) {
        if (__mainRuntimeContext.modal === cur) cur.error = String(err);
      } finally {
        if (__mainRuntimeContext.modal === cur) {
          cur.busy = false;
          __mainRuntimeContext.render();
        }
      }
    });
  }

  document.querySelector("#sync-account-picker-toggle")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    __mainRuntimeContext.modal.accountPickerExpanded = !__mainRuntimeContext.modal.accountPickerExpanded;
    __mainRuntimeContext.render();
  });

  document.querySelector("#sync-account-select-all")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    __mainRuntimeContext.modal.selectedAccountKeys = state.accounts.map((a) => `${a.providerId}:${a.uuid}`);
    __mainRuntimeContext.modal.error = undefined;
    __mainRuntimeContext.render();
  });

  document.querySelector("#sync-account-select-none")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    __mainRuntimeContext.modal.selectedAccountKeys = [];
    __mainRuntimeContext.modal.error = undefined;
    __mainRuntimeContext.render();
  });

  document.querySelectorAll<HTMLInputElement>(".sync-account-pick-cb").forEach((cb) => {
    cb.addEventListener("change", (ev) => {
      if (__mainRuntimeContext.modal.kind !== "sync") return;
      const el = ev.currentTarget as HTMLInputElement;
      const key = (el.dataset.accountKey || "").trim();
      if (!key) return;
      const lower = key.toLowerCase();
      const next = __mainRuntimeContext.modal.selectedAccountKeys.filter((k) => k.toLowerCase() !== lower);
      if (el.checked) {
        next.push(key);
      }
      __mainRuntimeContext.modal.selectedAccountKeys = next;
      __mainRuntimeContext.modal.error = undefined;
      const countEl = document.querySelector("#sync-account-picker-count");
      if (countEl) {
        const set = new Set(next.map((k) => k.toLowerCase()));
        const total = state.accounts.length;
        const selected = state.accounts.filter((a) =>
          set.has(`${a.providerId}:${a.uuid}`.toLowerCase())
        ).length;
        countEl.textContent =
          selected === total ? __mainRuntimeContext.t("同步 / 导出账号：全部 {0} 个", total) : __mainRuntimeContext.t("同步 / 导出账号：已选 {0} / {1} 个", selected, total);
      }
    });
  });

  document.querySelector<HTMLInputElement>("#sync-full-config-toggle")?.addEventListener("change", (ev) => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "sync") return;
    const checked = Boolean((ev.currentTarget as HTMLInputElement).checked);
    cur.includeFullConfig = checked;
    cur.webdavAutoIncludeFullConfig = checked;
    try {
      localStorage.setItem(__mainRuntimeContext.SYNC_INCLUDE_FULL_CONFIG_KEY, checked ? "1" : "0");
    } catch {
    }
    if (checked) {
      cur.includeProxy = true;
      cur.webdavAutoIncludeProxy = true;
      try {
        localStorage.setItem(__mainRuntimeContext.SYNC_INCLUDE_PROXY_KEY, "1");
      } catch {
      }
    }
    cur.error = undefined;
    cur.copyHint = undefined;
    if (state.settings.webdav?.provider === "self_hosted" && state.settings.webdav?.authToken) {
      void __mainRuntimeContext.invoke<ManagerSnapshot>("update_cloud_sync_config", {
        config: buildCloudRequestConfig(cur),
        syncPassphrase: cur.webdavSyncPassDraft,
        autoSyncEnabled: cur.selfHostedRealtimeEnabled,
        autoPullOnStartup: true,
        autoPushOnAuth: true,
        autoPullOnResume: true,
        autoPushIntervalMins: cur.webdavAutoIntervalMins,
        autoIncludeProxy: cur.includeProxy,
        autoIncludeFullConfig: checked,
      })
        .then((nextSnap) => {
          __mainRuntimeContext.snapshot = nextSnap;
          __mainRuntimeContext.syncViewModeFromSnapshot(__mainRuntimeContext.snapshot);
        })
        .catch(() => {});
    }
    __mainRuntimeContext.render();
  });

  document.querySelector<HTMLInputElement>("#sync-include-proxy-toggle")?.addEventListener("change", (ev) => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "sync") return;
    const checked = Boolean((ev.currentTarget as HTMLInputElement).checked);
    cur.includeProxy = checked;
    cur.webdavAutoIncludeProxy = checked;
    try {
      localStorage.setItem(__mainRuntimeContext.SYNC_INCLUDE_PROXY_KEY, checked ? "1" : "0");
    } catch {
    }
    const autoProxyEl = document.querySelector<HTMLInputElement>("#sync-webdav-auto-proxy");
    if (autoProxyEl) autoProxyEl.checked = checked;
    cur.error = undefined;
    cur.copyHint = undefined;
    if (state.settings.webdav?.provider === "self_hosted" && state.settings.webdav?.authToken) {
      void __mainRuntimeContext.invoke<ManagerSnapshot>("update_cloud_sync_config", {
        config: buildCloudRequestConfig(cur),
        syncPassphrase: cur.webdavSyncPassDraft,
        autoSyncEnabled: cur.selfHostedRealtimeEnabled,
        autoPullOnStartup: true,
        autoPushOnAuth: true,
        autoPullOnResume: true,
        autoPushIntervalMins: cur.webdavAutoIntervalMins,
        autoIncludeProxy: checked,
        autoIncludeFullConfig: cur.includeFullConfig,
      })
        .then((nextSnap) => {
          __mainRuntimeContext.snapshot = nextSnap;
          __mainRuntimeContext.syncViewModeFromSnapshot(__mainRuntimeContext.snapshot);
        })
        .catch(() => {});
    }
  });

  document.querySelector<HTMLInputElement>("#sync-relay-toggle")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    __mainRuntimeContext.modal.relayEnabled = Boolean((ev.currentTarget as HTMLInputElement).checked);
    __mainRuntimeContext.modal.error = undefined;
    __mainRuntimeContext.modal.copyHint = undefined;
    __mainRuntimeContext.render();
  });

  document.querySelector<HTMLInputElement>("#sync-relay-url")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    const val = (ev.currentTarget as HTMLInputElement).value;
    __mainRuntimeContext.modal.relayUrlDraft = val;
    try {
      const trimmed = val.trim();
      if (trimmed) {
        localStorage.setItem("maam_sync_relay_url", trimmed);
      } else {
        localStorage.removeItem("maam_sync_relay_url");
      }
    } catch {
    }
    __mainRuntimeContext.modal.error = undefined;
  });

  document.querySelector("#sync-tab-lan")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    __mainRuntimeContext.modal.tab = "lan";
    __mainRuntimeContext.modal.error = undefined;
    __mainRuntimeContext.modal.copyHint = undefined;
    __mainRuntimeContext.modal.webdavHint = undefined;
    __mainRuntimeContext.render();
  });

  document.querySelector("#sync-tab-webdav")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    __mainRuntimeContext.modal.tab = "webdav";
    __mainRuntimeContext.modal.error = undefined;
    __mainRuntimeContext.modal.copyHint = undefined;
    __mainRuntimeContext.modal.webdavHint = undefined;
    __mainRuntimeContext.render();
  });

  document.querySelector("#sync-tab-file")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    __mainRuntimeContext.modal.tab = "file";
    __mainRuntimeContext.modal.error = undefined;
    __mainRuntimeContext.modal.copyHint = undefined;
    __mainRuntimeContext.modal.webdavHint = undefined;
    __mainRuntimeContext.render();
  });

  const buildCloudRequestConfig = (cur: Extract<ModalMode, { kind: "sync" }>) => {
    const officialAcct =
      cur.cloudMode === "official" && state.cloudAccount?.loggedIn && state.cloudAccount.isOfficial
        ? state.cloudAccount
        : null;
    if (officialAcct) {
      return {
        provider: "self_hosted" as const,
        url: officialAcct.serverUrl,
        username: officialAcct.username,
        password: "",
        filename: cur.webdavFilenameDraft.trim() || null,
        authHeaderName: "",
        authToken: cur.cloudAuthTokenDraft.trim() || state.settings.webdav?.authToken || "",
        gistId: "",
        slotId: cur.cloudSlotIdDraft.trim() || "default",
        syncRealtimeEnabled: cur.selfHostedRealtimeEnabled,
      };
    }
    return {
      provider: cur.cloudProvider,
      url: cur.webdavUrlDraft.trim(),
      username: cur.webdavUserDraft.trim(),
      password: cur.webdavPassDraft,
      filename: cur.webdavFilenameDraft.trim() || null,
      authHeaderName: cur.cloudAuthHeaderDraft.trim(),
      authToken: cur.cloudAuthTokenDraft.trim(),
      gistId: cur.cloudGistIdDraft.trim(),
      slotId: cur.cloudSlotIdDraft.trim() || "default",
      syncRealtimeEnabled: cur.selfHostedRealtimeEnabled,
    };
  };

  const syncCloudModalDrafts = (
    cur: Extract<ModalMode, { kind: "sync" }>,
    snap: ManagerSnapshot
  ) => {
    const w = snap.settings.webdav;
    if (!w) return;
    const savedUiProvider = __mainRuntimeContext.normalizeCloudProviderUi(w.provider);
    const nextMode: "official" | "self_hosted" | "webdav" =
      savedUiProvider === "webdav"
        ? "webdav"
        : __mainRuntimeContext.shouldShowOfficialSyncPanel(snap)
          ? "official"
          : "self_hosted";
    const officialAcct =
      nextMode === "official" && snap.cloudAccount?.loggedIn ? snap.cloudAccount : null;
    cur.cloudMode = nextMode;
    cur.cloudProvider = savedUiProvider;
    cur.cloudDraftsByProvider = {};
    cur.webdavUrlDraft = officialAcct ? officialAcct.serverUrl : (w.url ?? "");
    cur.webdavUserDraft = officialAcct ? officialAcct.username : (w.username ?? "");
    cur.webdavPassDraft = w.password ?? "";
    cur.webdavFilenameDraft = w.filename || "maam-sync.maam";
    cur.cloudAuthHeaderDraft = w.authHeaderName ?? "";
    cur.cloudAuthTokenDraft = w.authToken ?? "";
    cur.cloudGistIdDraft = w.gistId ?? "";
    cur.cloudSlotIdDraft = w.slotId || "default";
    cur.webdavSyncPassDraft = w.syncPassphrase ?? "";
    cur.webdavAutoEnabled = Boolean(w.autoSyncEnabled);
    cur.webdavAutoPullStartup = w.autoPullOnStartup ?? true;
    cur.cloudAutoPushOnAuth = w.autoPushOnAuth ?? true;
    cur.cloudAutoPullOnResume = w.autoPullOnResume ?? true;
    cur.webdavAutoIntervalMins = w.autoPushIntervalMins ?? 15;
    const savedFull = __mainRuntimeContext.loadSavedIncludeFullConfig(Boolean(w.autoIncludeFullConfig));
    const savedProxy = __mainRuntimeContext.loadSavedIncludeProxy(Boolean(w.autoIncludeProxy));
    cur.webdavAutoIncludeFullConfig = savedFull;
    cur.includeFullConfig = savedFull;
    cur.webdavAutoIncludeProxy = savedFull ? true : savedProxy;
    cur.includeProxy = savedFull ? true : savedProxy;
    cur.selfHostedRealtimeEnabled = w.syncRealtimeEnabled ?? true;
  };

  document.querySelectorAll<HTMLButtonElement>("[data-cloud-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "sync") return;
      const raw = btn.dataset.cloudMode;
      const nextMode: "official" | "self_hosted" | "webdav" =
        raw === "official" || raw === "webdav" || raw === "self_hosted" ? raw : "webdav";
      if (nextMode === __mainRuntimeContext.modal.cloudMode) return;
      __mainRuntimeContext.modal.cloudDraftsByProvider ??= {};
      __mainRuntimeContext.modal.cloudDraftsByProvider[__mainRuntimeContext.modal.cloudMode] = {
        url: __mainRuntimeContext.modal.webdavUrlDraft,
        username: __mainRuntimeContext.modal.webdavUserDraft,
        password: __mainRuntimeContext.modal.webdavPassDraft,
        filename: __mainRuntimeContext.modal.webdavFilenameDraft,
        authHeaderName: __mainRuntimeContext.modal.cloudAuthHeaderDraft,
        authToken: __mainRuntimeContext.modal.cloudAuthTokenDraft,
        gistId: __mainRuntimeContext.modal.cloudGistIdDraft,
        slotId: __mainRuntimeContext.modal.cloudSlotIdDraft,
      };
      const savedProvider = state.settings.webdav?.provider ?? "webdav";
      const targetProvider: CloudSyncProvider =
        nextMode === "webdav" ? "webdav" : "self_hosted";
      const restored =
        __mainRuntimeContext.modal.cloudDraftsByProvider[nextMode] ??
        (nextMode === "official" && state.cloudAccount?.loggedIn
          ? {
              url: state.cloudAccount.serverUrl,
              username: state.cloudAccount.username,
              password: "",
              filename: state.settings.webdav?.filename || "maam-sync.maam",
              authHeaderName: "",
              authToken: state.settings.webdav?.authToken ?? "",
              gistId: "",
              slotId: state.settings.webdav?.slotId || "default",
            }
          : targetProvider === savedProvider &&
              state.settings.webdav &&
              !(
                nextMode === "self_hosted" &&
                state.cloudAccount?.loggedIn &&
                state.cloudAccount.isOfficial &&
                __mainRuntimeContext.sameSyncOrigin(state.settings.webdav.url, state.cloudAccount.serverUrl)
              )
            ? {
                url: state.settings.webdav.url ?? "",
                username: state.settings.webdav.username ?? "",
                password: state.settings.webdav.password ?? "",
                filename: state.settings.webdav.filename || "maam-sync.maam",
                authHeaderName: state.settings.webdav.authHeaderName ?? "",
                authToken: state.settings.webdav.authToken ?? "",
                gistId: state.settings.webdav.gistId ?? "",
                slotId: state.settings.webdav.slotId || "default",
              }
            : {
                url: "",
                username: "",
                password: "",
                filename: "maam-sync.maam",
                authHeaderName: "",
                authToken: "",
                gistId: "",
                slotId: "default",
              });
      __mainRuntimeContext.modal.cloudMode = nextMode;
      __mainRuntimeContext.modal.cloudProvider = targetProvider;
      __mainRuntimeContext.modal.webdavUrlDraft = restored.url;
      __mainRuntimeContext.modal.webdavUserDraft = restored.username;
      __mainRuntimeContext.modal.webdavPassDraft = restored.password;
      __mainRuntimeContext.modal.webdavFilenameDraft = restored.filename;
      __mainRuntimeContext.modal.cloudAuthHeaderDraft = restored.authHeaderName;
      __mainRuntimeContext.modal.cloudAuthTokenDraft = restored.authToken;
      __mainRuntimeContext.modal.cloudGistIdDraft = restored.gistId;
      __mainRuntimeContext.modal.cloudSlotIdDraft = restored.slotId;
      __mainRuntimeContext.modal.cloudConfigQr = null;
      __mainRuntimeContext.modal.webdavHint = undefined;
      __mainRuntimeContext.modal.error = undefined;
      __mainRuntimeContext.render();
    });
  });

  document.querySelector<HTMLInputElement>("#sync-webdav-url")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    __mainRuntimeContext.modal.webdavUrlDraft = (ev.currentTarget as HTMLInputElement).value;
    __mainRuntimeContext.modal.error = undefined;
    __mainRuntimeContext.modal.webdavHint = undefined;
  });

  document.querySelector<HTMLInputElement>("#sync-webdav-user")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    __mainRuntimeContext.modal.webdavUserDraft = (ev.currentTarget as HTMLInputElement).value;
    __mainRuntimeContext.modal.error = undefined;
  });

  document.querySelector<HTMLInputElement>("#sync-webdav-pass")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    __mainRuntimeContext.modal.webdavPassDraft = (ev.currentTarget as HTMLInputElement).value;
    __mainRuntimeContext.modal.error = undefined;
  });

  document.querySelector<HTMLInputElement>("#sync-webdav-filename")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    __mainRuntimeContext.modal.webdavFilenameDraft = (ev.currentTarget as HTMLInputElement).value;
    __mainRuntimeContext.modal.error = undefined;
  });

  document.querySelector<HTMLInputElement>("#sync-cloud-header")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    __mainRuntimeContext.modal.cloudAuthHeaderDraft = (ev.currentTarget as HTMLInputElement).value;
    __mainRuntimeContext.modal.error = undefined;
  });

  document.querySelector<HTMLInputElement>("#sync-cloud-token")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    __mainRuntimeContext.modal.cloudAuthTokenDraft = (ev.currentTarget as HTMLInputElement).value;
    __mainRuntimeContext.modal.error = undefined;
  });

  document.querySelector<HTMLInputElement>("#sync-cloud-gist-id")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    __mainRuntimeContext.modal.cloudGistIdDraft = (ev.currentTarget as HTMLInputElement).value;
    __mainRuntimeContext.modal.error = undefined;
  });

  document.querySelector<HTMLInputElement>("#sync-cloud-slot")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    __mainRuntimeContext.modal.cloudSlotIdDraft = (ev.currentTarget as HTMLInputElement).value;
    __mainRuntimeContext.modal.error = undefined;
  });

  document.querySelector<HTMLInputElement>("#sync-webdav-sync-pass")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    __mainRuntimeContext.modal.webdavSyncPassDraft = (ev.currentTarget as HTMLInputElement).value;
    const mirror = document.querySelector<HTMLInputElement>("#sync-sh-e2ee-pass");
    if (mirror && mirror.value !== __mainRuntimeContext.modal.webdavSyncPassDraft) {
      mirror.value = __mainRuntimeContext.modal.webdavSyncPassDraft;
    }
    __mainRuntimeContext.modal.error = undefined;
  });

  document.querySelectorAll<HTMLButtonElement>("[data-sh-auth-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "sync") return;
      const mode = btn.dataset.shAuthMode === "register" ? "register" : "login";
      if (__mainRuntimeContext.modal.selfHostedAuthMode === mode) return;
      __mainRuntimeContext.modal.selfHostedAuthMode = mode;
      __mainRuntimeContext.modal.error = undefined;
      __mainRuntimeContext.render();
    });
  });

  document.querySelector<HTMLInputElement>("#sync-sh-pass")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    __mainRuntimeContext.modal.selfHostedPassDraft = (ev.currentTarget as HTMLInputElement).value;
    __mainRuntimeContext.modal.error = undefined;
  });

  document.querySelector<HTMLInputElement>("#sync-sh-invite")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    __mainRuntimeContext.modal.selfHostedInviteDraft = (ev.currentTarget as HTMLInputElement).value;
    __mainRuntimeContext.modal.error = undefined;
  });

  document.querySelector<HTMLInputElement>("#sync-sh-e2ee-pass")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    __mainRuntimeContext.modal.webdavSyncPassDraft = (ev.currentTarget as HTMLInputElement).value;
    const mirror = document.querySelector<HTMLInputElement>("#sync-webdav-sync-pass");
    if (mirror && mirror.value !== __mainRuntimeContext.modal.webdavSyncPassDraft) {
      mirror.value = __mainRuntimeContext.modal.webdavSyncPassDraft;
    }
    __mainRuntimeContext.modal.error = undefined;
  });

  document.querySelector<HTMLInputElement>("#sync-sh-realtime")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    __mainRuntimeContext.modal.selfHostedRealtimeEnabled = (ev.currentTarget as HTMLInputElement).checked;
  });

  document.querySelector("#sync-sh-submit-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "sync" || cur.selfHostedAuthBusy) return;
    cur.selfHostedAuthBusy = true;
    cur.error = undefined;
    cur.webdavHint = undefined;
    __mainRuntimeContext.render();
    try {
      __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("self_hosted_sync_auth", {
        url: cur.webdavUrlDraft.trim(),
        username: cur.webdavUserDraft.trim(),
        password: cur.selfHostedPassDraft,
        inviteCode:
          cur.selfHostedAuthMode === "register" && cur.selfHostedInviteDraft.trim()
            ? cur.selfHostedInviteDraft.trim()
            : null,
        syncPassphrase: cur.webdavSyncPassDraft,
        isRegister: cur.selfHostedAuthMode === "register",
        syncRealtimeEnabled: cur.selfHostedRealtimeEnabled,
      });
      __mainRuntimeContext.syncViewModeFromSnapshot(__mainRuntimeContext.snapshot);
      if (__mainRuntimeContext.modal === cur) {
        syncCloudModalDrafts(cur, __mainRuntimeContext.snapshot);
        cur.selfHostedPassDraft = "";
        cur.selfHostedInviteDraft = "";
        cur.webdavHint =
          cur.selfHostedAuthMode === "register"
            ? __mainRuntimeContext.t("自建同步账号注册并连接成功")
            : __mainRuntimeContext.t("自建同步账号登录成功");
      }
    } catch (err) {
      if (__mainRuntimeContext.modal === cur) cur.error = String(err);
    } finally {
      if (__mainRuntimeContext.modal === cur) {
        cur.selfHostedAuthBusy = false;
        __mainRuntimeContext.render();
      }
    }
  });

  document.querySelector("#sync-sh-pull-events-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "sync" || cur.selfHostedPullEventsBusy) return;
    cur.selfHostedPullEventsBusy = true;
    cur.error = undefined;
    cur.webdavHint = undefined;
    __mainRuntimeContext.render();
    try {
      __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("self_hosted_sync_pull_events_now");
      __mainRuntimeContext.syncViewModeFromSnapshot(__mainRuntimeContext.snapshot);
      if (__mainRuntimeContext.modal === cur) {
        cur.webdavHint = __mainRuntimeContext.snapshot.settings.webdav?.lastSyncStatus || __mainRuntimeContext.t("实时消息同步完成");
      }
    } catch (err) {
      if (__mainRuntimeContext.modal === cur) cur.error = String(err);
    } finally {
      if (__mainRuntimeContext.modal === cur) {
        cur.selfHostedPullEventsBusy = false;
        __mainRuntimeContext.render();
      }
    }
  });

  document.querySelector("#sync-sh-devices-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "sync" || cur.selfHostedDevicesBusy) return;
    if (cur.selfHostedDevicesOpen && cur.selfHostedDevices) {
      cur.selfHostedDevicesOpen = false;
      __mainRuntimeContext.render();
      return;
    }
    cur.selfHostedDevicesBusy = true;
    cur.error = undefined;
    __mainRuntimeContext.render();
    try {
      const devices = await __mainRuntimeContext.invoke<SelfHostedDeviceInfo[]>("self_hosted_sync_list_devices");
      if (__mainRuntimeContext.modal === cur) {
        cur.selfHostedDevices = devices;
        cur.selfHostedDevicesOpen = true;
      }
    } catch (err) {
      if (__mainRuntimeContext.modal === cur) cur.error = String(err);
    } finally {
      if (__mainRuntimeContext.modal === cur) {
        cur.selfHostedDevicesBusy = false;
        __mainRuntimeContext.render();
      }
    }
  });

  document.querySelectorAll<HTMLButtonElement>("[data-revoke-device]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const cur = __mainRuntimeContext.modal;
      const devId = btn.dataset.revokeDevice || "";
      if (cur.kind !== "sync" || !devId || cur.selfHostedRevokingId) return;
      cur.selfHostedRevokingId = devId;
      cur.error = undefined;
      __mainRuntimeContext.render();
      try {
        const nextDevices = await __mainRuntimeContext.invoke<SelfHostedDeviceInfo[]>(
          "self_hosted_sync_revoke_device",
          { deviceId: devId }
        );
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("get_manager_state");
        __mainRuntimeContext.syncViewModeFromSnapshot(__mainRuntimeContext.snapshot);
        if (__mainRuntimeContext.modal === cur) {
          cur.selfHostedDevices = nextDevices;
          if (nextDevices.length === 0) {
            cur.selfHostedDevicesOpen = false;
            syncCloudModalDrafts(cur, __mainRuntimeContext.snapshot);
          }
          cur.webdavHint = __mainRuntimeContext.t("已踢出指定设备");
        }
      } catch (err) {
        if (__mainRuntimeContext.modal === cur) cur.error = String(err);
      } finally {
        if (__mainRuntimeContext.modal === cur) {
          cur.selfHostedRevokingId = null;
          __mainRuntimeContext.render();
        }
      }
    });
  });

  document.querySelector("#sync-sh-logout-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "sync" || cur.selfHostedLogoutBusy) return;
    cur.selfHostedLogoutBusy = true;
    cur.error = undefined;
    __mainRuntimeContext.render();
    try {
      __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("self_hosted_sync_logout");
      __mainRuntimeContext.syncViewModeFromSnapshot(__mainRuntimeContext.snapshot);
      if (__mainRuntimeContext.modal === cur) {
        syncCloudModalDrafts(cur, __mainRuntimeContext.snapshot);
        cur.selfHostedDevices = null;
        cur.selfHostedDevicesOpen = false;
        cur.webdavHint = __mainRuntimeContext.t("已退出自建同步账号");
      }
    } catch (err) {
      if (__mainRuntimeContext.modal === cur) cur.error = String(err);
    } finally {
      if (__mainRuntimeContext.modal === cur) {
        cur.selfHostedLogoutBusy = false;
        __mainRuntimeContext.render();
      }
    }
  });

  document.querySelector("#sync-webdav-test-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "sync" || cur.webdavTestBusy) return;
    cur.webdavTestBusy = true;
    cur.error = undefined;
    cur.webdavHint = undefined;
    __mainRuntimeContext.render();
    try {
      const res = await __mainRuntimeContext.invoke<CloudSyncTestResult>("test_cloud_sync", {
        config: buildCloudRequestConfig(cur),
      });
      if (__mainRuntimeContext.modal === cur) {
        if (res.resolvedGistId && !cur.cloudGistIdDraft.trim()) {
          cur.cloudGistIdDraft = res.resolvedGistId;
        }
        cur.webdavHint = res.message;
      }
    } catch (err) {
      if (__mainRuntimeContext.modal === cur) cur.error = String(err);
    } finally {
      if (__mainRuntimeContext.modal === cur) {
        cur.webdavTestBusy = false;
        __mainRuntimeContext.render();
      }
    }
  });

  document.querySelector("#sync-webdav-push-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "sync" || cur.webdavPushBusy || cur.webdavPullBusy) return;
    if ((__mainRuntimeContext.snapshot?.accounts.length ?? 0) > 0 && cur.selectedAccountKeys.length === 0) {
      cur.error = __mainRuntimeContext.t("请至少选择一个要同步的账号");
      __mainRuntimeContext.render();
      return;
    }
    cur.webdavPushBusy = true;
    cur.error = undefined;
    cur.webdavHint = undefined;
    cur.importSummary = null;
    __mainRuntimeContext.render();
    try {
      const res = await __mainRuntimeContext.invoke<CloudSyncPushResult>("push_cloud_sync", {
        config: buildCloudRequestConfig(cur),
        passphrase: cur.webdavSyncPassDraft,
        includeProxy: cur.includeProxy,
        accountKeys: cur.selectedAccountKeys,
        includeFullConfig: cur.includeFullConfig,
      });
      if (__mainRuntimeContext.modal === cur) {
        const kb = Math.max(1, Math.round(res.sizeBytes / 1024));
        const gistNote =
          res.resolvedGistId && !cur.cloudGistIdDraft.trim()
            ? __mainRuntimeContext.t("（已自动创建私有 Gist：{0}）", res.resolvedGistId)
            : "";
        if (res.resolvedGistId) {
          cur.cloudGistIdDraft = res.resolvedGistId;
        }
        cur.webdavHint =
          __mainRuntimeContext.t("已加密上传 {0} 个账号（含 {1} 个登录态，约 {2} KB）", res.accountCount, res.cookieAccountCount, kb) +
          gistNote;
      }
    } catch (err) {
      if (__mainRuntimeContext.modal === cur) cur.error = String(err);
    } finally {
      if (__mainRuntimeContext.modal === cur) {
        cur.webdavPushBusy = false;
        __mainRuntimeContext.render();
      }
    }
  });

  document.querySelector("#sync-webdav-pull-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "sync" || cur.webdavPullBusy || cur.webdavPushBusy) return;
    cur.webdavPullBusy = true;
    cur.error = undefined;
    cur.webdavHint = undefined;
    cur.importSummary = null;
    __mainRuntimeContext.render();
    try {
      const res = await __mainRuntimeContext.invoke<ImportSyncBundleResponse>("pull_cloud_sync", {
        config: buildCloudRequestConfig(cur),
        passphrase: cur.webdavSyncPassDraft,
        includeProxy: cur.includeProxy,
        includeFullConfig: cur.includeFullConfig,
      });
      __mainRuntimeContext.snapshot = res.snapshot;
      __mainRuntimeContext.syncViewModeFromSnapshot(__mainRuntimeContext.snapshot);
      if (__mainRuntimeContext.modal === cur) {
        cur.importSummary = res.summary;
      }
    } catch (err) {
      if (__mainRuntimeContext.modal === cur) cur.error = String(err);
    } finally {
      if (__mainRuntimeContext.modal === cur) {
        cur.webdavPullBusy = false;
        __mainRuntimeContext.render();
      }
    }
  });

  document.querySelector<HTMLInputElement>("#sync-webdav-auto-enabled")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    __mainRuntimeContext.modal.webdavAutoEnabled = (ev.currentTarget as HTMLInputElement).checked;
  });
  document.querySelector<HTMLInputElement>("#sync-webdav-auto-pull")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    __mainRuntimeContext.modal.webdavAutoPullStartup = (ev.currentTarget as HTMLInputElement).checked;
  });
  document.querySelector<HTMLInputElement>("#sync-cloud-auto-push-auth")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    __mainRuntimeContext.modal.cloudAutoPushOnAuth = (ev.currentTarget as HTMLInputElement).checked;
  });
  document.querySelector<HTMLInputElement>("#sync-cloud-auto-pull-resume")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    __mainRuntimeContext.modal.cloudAutoPullOnResume = (ev.currentTarget as HTMLInputElement).checked;
  });
  document.querySelector<HTMLInputElement>("#sync-webdav-auto-proxy")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    const checked = (ev.currentTarget as HTMLInputElement).checked;
    __mainRuntimeContext.modal.webdavAutoIncludeProxy = checked;
    __mainRuntimeContext.modal.includeProxy = checked;
    try {
      localStorage.setItem(__mainRuntimeContext.SYNC_INCLUDE_PROXY_KEY, checked ? "1" : "0");
    } catch {
    }
    const topEl = document.querySelector<HTMLInputElement>("#sync-include-proxy-toggle");
    if (topEl) topEl.checked = checked;
  });
  document.querySelector<HTMLInputElement>("#sync-webdav-auto-full")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    const checked = (ev.currentTarget as HTMLInputElement).checked;
    __mainRuntimeContext.modal.webdavAutoIncludeFullConfig = checked;
    __mainRuntimeContext.modal.includeFullConfig = checked;
    try {
      localStorage.setItem(__mainRuntimeContext.SYNC_INCLUDE_FULL_CONFIG_KEY, checked ? "1" : "0");
    } catch {
    }
    if (checked) {
      __mainRuntimeContext.modal.includeProxy = true;
      __mainRuntimeContext.modal.webdavAutoIncludeProxy = true;
      try {
        localStorage.setItem(__mainRuntimeContext.SYNC_INCLUDE_PROXY_KEY, "1");
      } catch {
      }
    }
    __mainRuntimeContext.render();
  });
  document.querySelector<HTMLSelectElement>("#sync-webdav-auto-interval")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    __mainRuntimeContext.modal.webdavAutoIntervalMins = Number((ev.currentTarget as HTMLSelectElement).value) || 15;
  });
  document.querySelector("#sync-webdav-auto-save-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "sync" || cur.webdavAutoSaving) return;
    cur.webdavAutoSaving = true;
    cur.error = undefined;
    cur.webdavHint = undefined;
    __mainRuntimeContext.render();
    try {
      const isSelfHosted = cur.cloudMode !== "webdav";
      __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("update_cloud_sync_config", {
        config: buildCloudRequestConfig(cur),
        syncPassphrase: cur.webdavSyncPassDraft,
        autoSyncEnabled: isSelfHosted ? cur.selfHostedRealtimeEnabled : cur.webdavAutoEnabled,
        autoPullOnStartup: isSelfHosted ? true : cur.webdavAutoPullStartup,
        autoPushOnAuth: isSelfHosted ? true : cur.cloudAutoPushOnAuth,
        autoPullOnResume: isSelfHosted ? true : cur.cloudAutoPullOnResume,
        autoPushIntervalMins: cur.webdavAutoIntervalMins,
        autoIncludeProxy: isSelfHosted ? cur.includeProxy : cur.webdavAutoIncludeProxy,
        autoIncludeFullConfig: isSelfHosted ? cur.includeFullConfig : cur.webdavAutoIncludeFullConfig,
      });
      __mainRuntimeContext.syncViewModeFromSnapshot(__mainRuntimeContext.snapshot);
      if (__mainRuntimeContext.modal === cur) {
        cur.webdavHint = __mainRuntimeContext.t("同步设置已保存");
      }
    } catch (err) {
      if (__mainRuntimeContext.modal === cur) cur.error = String(err);
    } finally {
      if (__mainRuntimeContext.modal === cur) {
        cur.webdavAutoSaving = false;
        __mainRuntimeContext.render();
      }
    }
  });

  document.querySelector("#sync-cloud-cfg-gen-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "sync" || cur.cloudConfigQrBusy) return;
    cur.cloudConfigQrBusy = true;
    cur.error = undefined;
    __mainRuntimeContext.render();
    try {
      const qr = await __mainRuntimeContext.invoke<CloudSyncConfigQrResult>("export_cloud_sync_config_qr", {
        config: buildCloudRequestConfig(cur),
        syncPassphrase: cur.webdavSyncPassDraft,
        autoSyncEnabled: cur.webdavAutoEnabled,
        autoPullOnStartup: cur.webdavAutoPullStartup,
        autoPushOnAuth: cur.cloudAutoPushOnAuth,
        autoPullOnResume: cur.cloudAutoPullOnResume,
        autoPushIntervalMins: cur.webdavAutoIntervalMins,
        autoIncludeProxy: cur.webdavAutoIncludeProxy,
      });
      if (__mainRuntimeContext.modal === cur) {
        cur.cloudConfigQr = qr;
      }
    } catch (err) {
      if (__mainRuntimeContext.modal === cur) cur.error = String(err);
    } finally {
      if (__mainRuntimeContext.modal === cur) {
        cur.cloudConfigQrBusy = false;
        __mainRuntimeContext.render();
      }
    }
  });

  document.querySelector("#sync-cloud-cfg-copy-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "sync" || !cur.cloudConfigQr) return;
    try {
      await navigator.clipboard.writeText(cur.cloudConfigQr.configUri);
      cur.webdavHint = __mainRuntimeContext.t("已复制配置串");
    } catch {
      cur.webdavHint = __mainRuntimeContext.t("复制失败，请手动复制配置串");
    }
    __mainRuntimeContext.render();
  });

  document.querySelector<HTMLInputElement>("#sync-cloud-cfg-input")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    __mainRuntimeContext.modal.cloudConfigImportDraft = (ev.currentTarget as HTMLInputElement).value;
    __mainRuntimeContext.modal.error = undefined;
  });

  const applyCloudConfigUri = async (
    cur: Extract<ModalMode, { kind: "sync" }>,
    rawUri: string
  ) => {
    const uri = rawUri.trim();
    if (!uri) {
      cur.error = __mainRuntimeContext.t("请先粘贴 maam-cloud-cfg:// 配置串");
      __mainRuntimeContext.render();
      return;
    }
    cur.cloudConfigImportBusy = true;
    cur.error = undefined;
    cur.webdavHint = undefined;
    __mainRuntimeContext.render();
    try {
      __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("import_cloud_sync_config_uri", {
        configUri: uri,
        pullNow: true,
      });
      __mainRuntimeContext.syncViewModeFromSnapshot(__mainRuntimeContext.snapshot);
      if (__mainRuntimeContext.modal === cur) {
        cur.tab = "webdav";
        cur.cloudConfigImportDraft = "";
        syncCloudModalDrafts(cur, __mainRuntimeContext.snapshot);
        cur.webdavHint = __mainRuntimeContext.t("已导入云端同步配置并完成首轮同步");
      }
    } catch (err) {
      if (__mainRuntimeContext.modal === cur) cur.error = String(err);
    } finally {
      if (__mainRuntimeContext.modal === cur) {
        cur.cloudConfigImportBusy = false;
        __mainRuntimeContext.render();
      }
    }
  };

  document.querySelector("#sync-cloud-cfg-import-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "sync" || cur.cloudConfigImportBusy) return;
    await applyCloudConfigUri(cur, cur.cloudConfigImportDraft);
  });

  document.querySelector("#sync-cloud-cfg-scan-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "sync" || cur.cloudConfigImportBusy) return;
    cur.cloudConfigImportBusy = true;
    cur.error = undefined;
    __mainRuntimeContext.render();
    try {
      const scanned = await __mainRuntimeContext.invoke<ScanQrResult>("scan_sync_qr_code");
      if (__mainRuntimeContext.modal !== cur || scanned.cancelled) return;
      const raw = (scanned.content || "").trim();
      if (!raw) {
        cur.error = __mainRuntimeContext.t("未识别到有效的同步二维码内容");
        return;
      }
      await applyCloudConfigUri(cur, raw);
    } catch (err) {
      if (__mainRuntimeContext.modal === cur) cur.error = String(err);
    } finally {
      if (__mainRuntimeContext.modal === cur) {
        cur.cloudConfigImportBusy = false;
        __mainRuntimeContext.render();
      }
    }
  });

  document.querySelector<HTMLInputElement>("#sync-lan-share-pass")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    __mainRuntimeContext.modal.lanSharePassDraft = (ev.currentTarget as HTMLInputElement).value;
    __mainRuntimeContext.modal.error = undefined;
  });

  document.querySelector<HTMLInputElement>("#sync-lan-pull-addr")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    const val = (ev.currentTarget as HTMLInputElement).value;
    __mainRuntimeContext.modal.lanPullAddrDraft = val;
    const hashIdx = val.indexOf("#");
    if (val.trim().startsWith("maam-sync://") && hashIdx > 0) {
      const addrPart = val.slice(0, hashIdx).trim();
      const frag = val.slice(hashIdx + 1).trim();
      if (frag) {
        try {
          __mainRuntimeContext.modal.lanPullAddrDraft = addrPart;
          __mainRuntimeContext.modal.lanPullPassDraft = decodeURIComponent(frag);
          (ev.currentTarget as HTMLInputElement).value = __mainRuntimeContext.modal.lanPullAddrDraft;
          const passEl = document.querySelector<HTMLInputElement>("#sync-lan-pull-pass");
          if (passEl) passEl.value = __mainRuntimeContext.modal.lanPullPassDraft;
        } catch {
        }
      }
    }
    __mainRuntimeContext.modal.error = undefined;
  });

  document.querySelector<HTMLInputElement>("#sync-lan-pull-pass")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    __mainRuntimeContext.modal.lanPullPassDraft = (ev.currentTarget as HTMLInputElement).value;
    __mainRuntimeContext.modal.error = undefined;
  });

  document.querySelector<HTMLInputElement>("#sync-file-export-pass")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    __mainRuntimeContext.modal.fileExportPassDraft = (ev.currentTarget as HTMLInputElement).value;
    __mainRuntimeContext.modal.error = undefined;
  });

  document.querySelector<HTMLInputElement>("#sync-file-import-pass")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    __mainRuntimeContext.modal.fileImportPassDraft = (ev.currentTarget as HTMLInputElement).value;
    __mainRuntimeContext.modal.error = undefined;
  });

  document.querySelector<HTMLTextAreaElement>("#sync-file-import-json")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "sync") return;
    __mainRuntimeContext.modal.fileImportJsonDraft = (ev.currentTarget as HTMLTextAreaElement).value;
    __mainRuntimeContext.modal.fileImportFileName = undefined;
    __mainRuntimeContext.modal.error = undefined;
  });

  document.querySelector<HTMLInputElement>("#sync-file-picker")?.addEventListener("change", async (ev) => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "sync") return;
    const inputEl = ev.currentTarget as HTMLInputElement;
    const file = inputEl.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      if (__mainRuntimeContext.modal !== cur) return;
      cur.fileImportFileName = file.name;
      cur.fileImportJsonDraft = text;
      cur.error = undefined;
      __mainRuntimeContext.render();
    } catch (err) {
      if (__mainRuntimeContext.modal !== cur) return;
      cur.error = __mainRuntimeContext.t("读取备份文件失败: {0}", String(err));
      __mainRuntimeContext.render();
    }
  });

  document.querySelector("#sync-lan-start-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "sync" || cur.lanShareBusy) return;
    if ((__mainRuntimeContext.snapshot?.accounts.length ?? 0) > 0 && cur.selectedAccountKeys.length === 0) {
      cur.error = __mainRuntimeContext.t("请至少选择一个要同步的账号");
      __mainRuntimeContext.render();
      return;
    }
    cur.lanShareBusy = true;
    cur.error = undefined;
    cur.copyHint = undefined;
    __mainRuntimeContext.render();
    try {
      const info = cur.relayEnabled
        ? await __mainRuntimeContext.invoke<LanSyncShareInfo>("start_relay_sync_share", {
            relayUrl: cur.relayUrlDraft.trim() || null,
            includeProxy: cur.includeProxy,
            accountKeys: cur.selectedAccountKeys,
            includeFullConfig: cur.includeFullConfig,
          })
        : await __mainRuntimeContext.invoke<LanSyncShareInfo>("start_lan_sync_share", {
            passphrase: cur.lanSharePassDraft.trim() || null,
            includeProxy: cur.includeProxy,
            accountKeys: cur.selectedAccountKeys,
            includeFullConfig: cur.includeFullConfig,
          });
      if (__mainRuntimeContext.modal === cur) {
        cur.lanShareInfo = info;
      }
    } catch (err) {
      if (__mainRuntimeContext.modal === cur) cur.error = String(err);
    } finally {
      if (__mainRuntimeContext.modal === cur) {
        cur.lanShareBusy = false;
        __mainRuntimeContext.render();
      }
    }
  });

  document.querySelector("#sync-lan-stop-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "sync") return;
    await __mainRuntimeContext.invoke("stop_lan_sync_share").catch(() => {});
    if (__mainRuntimeContext.modal === cur) {
      cur.lanShareInfo = null;
      cur.copyHint = undefined;
      __mainRuntimeContext.render();
    }
  });

  document.querySelector("#sync-lan-copy-uri-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "sync" || !cur.lanShareInfo) return;
    try {
      await navigator.clipboard.writeText(cur.lanShareInfo.syncUri);
      cur.copyHint = __mainRuntimeContext.t("已复制同步串（可在另一台设备地址栏直接粘贴）");
    } catch {
      cur.copyHint = __mainRuntimeContext.t("复制失败，请手动抄录地址与口令");
    }
    __mainRuntimeContext.render();
  });

  document.querySelector("#sync-lan-scan-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "sync" || cur.lanScanBusy || cur.lanPullBusy) return;
    cur.lanScanBusy = true;
    cur.error = undefined;
    cur.copyHint = undefined;
    cur.importSummary = null;
    __mainRuntimeContext.render();
    try {
      const scanned = await __mainRuntimeContext.invoke<ScanQrResult>("scan_sync_qr_code");
      if (__mainRuntimeContext.modal !== cur || scanned.cancelled) return;
      const raw = (scanned.content || "").trim();
      if (!raw) {
        cur.error = __mainRuntimeContext.t("未识别到有效的同步二维码内容");
        return;
      }
      if (raw.startsWith("maam-cloud-cfg://")) {
        await applyCloudConfigUri(cur, raw);
        return;
      }
      let parsedAddr = raw;
      let parsedPass = cur.lanPullPassDraft.trim();
      const hashIdx = raw.indexOf("#");
      if (hashIdx > 0) {
        parsedAddr = raw.slice(0, hashIdx).trim();
        const frag = raw.slice(hashIdx + 1).trim();
        if (frag) {
          try {
            parsedPass = decodeURIComponent(frag);
          } catch {
            parsedPass = frag;
          }
        }
      }
      cur.lanPullAddrDraft = parsedAddr;
      if (parsedPass) {
        cur.lanPullPassDraft = parsedPass;
      }
      if (!parsedPass) {
        cur.copyHint = __mainRuntimeContext.t("已识别同步地址，请补充输入口令后点击「拉取并合并」");
        return;
      }
      cur.lanPullBusy = true;
      __mainRuntimeContext.render();
      const res = await __mainRuntimeContext.invoke<ImportSyncBundleResponse>("pull_lan_sync_share", {
        address: parsedAddr,
        passphrase: parsedPass,
        includeProxy: cur.includeProxy,
        includeFullConfig: cur.includeFullConfig,
      });
      __mainRuntimeContext.snapshot = res.snapshot;
      __mainRuntimeContext.syncViewModeFromSnapshot(__mainRuntimeContext.snapshot);
      if (__mainRuntimeContext.modal === cur) {
        cur.importSummary = res.summary;
      }
    } catch (err) {
      if (__mainRuntimeContext.modal === cur) cur.error = String(err);
    } finally {
      if (__mainRuntimeContext.modal === cur) {
        cur.lanScanBusy = false;
        cur.lanPullBusy = false;
        __mainRuntimeContext.render();
      }
    }
  });

  document.querySelector("#sync-lan-pull-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "sync" || cur.lanPullBusy) return;
    if (cur.lanPullAddrDraft.trim().startsWith("maam-cloud-cfg://")) {
      await applyCloudConfigUri(cur, cur.lanPullAddrDraft.trim());
      return;
    }
    cur.lanPullBusy = true;
    cur.error = undefined;
    cur.importSummary = null;
    __mainRuntimeContext.render();
    try {
      const res = await __mainRuntimeContext.invoke<ImportSyncBundleResponse>("pull_lan_sync_share", {
        address: cur.lanPullAddrDraft.trim(),
        passphrase: cur.lanPullPassDraft.trim(),
        includeProxy: cur.includeProxy,
        includeFullConfig: cur.includeFullConfig,
      });
      __mainRuntimeContext.snapshot = res.snapshot;
      __mainRuntimeContext.syncViewModeFromSnapshot(__mainRuntimeContext.snapshot);
      if (__mainRuntimeContext.modal === cur) {
        cur.importSummary = res.summary;
      }
    } catch (err) {
      if (__mainRuntimeContext.modal === cur) cur.error = String(err);
    } finally {
      if (__mainRuntimeContext.modal === cur) {
        cur.lanPullBusy = false;
        __mainRuntimeContext.render();
      }
    }
  });

  document.querySelector("#sync-file-export-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "sync" || cur.fileExportBusy) return;
    if ((__mainRuntimeContext.snapshot?.accounts.length ?? 0) > 0 && cur.selectedAccountKeys.length === 0) {
      cur.error = __mainRuntimeContext.t("请至少选择一个要同步的账号");
      __mainRuntimeContext.render();
      return;
    }
    cur.fileExportBusy = true;
    cur.error = undefined;
    cur.copyHint = undefined;
    __mainRuntimeContext.render();
    try {
      const res = await __mainRuntimeContext.invoke<ExportSyncBundleResponse>("export_sync_bundle", {
        passphrase: cur.fileExportPassDraft,
        includeProxy: cur.includeProxy,
        accountKeys: cur.selectedAccountKeys,
        includeFullConfig: cur.includeFullConfig,
      });
      if (__mainRuntimeContext.modal === cur) {
        cur.fileExportResult = res;
      }
    } catch (err) {
      if (__mainRuntimeContext.modal === cur) cur.error = String(err);
    } finally {
      if (__mainRuntimeContext.modal === cur) {
        cur.fileExportBusy = false;
        __mainRuntimeContext.render();
      }
    }
  });

  document.querySelector("#sync-file-reveal-btn")?.addEventListener("click", async () => {
    if (__mainRuntimeContext.modal.kind !== "sync" || __mainRuntimeContext.modal.fileExportResult?.downloadId == null) return;
    await __mainRuntimeContext.invoke("reveal_downloaded_file", {
      downloadId: __mainRuntimeContext.modal.fileExportResult.downloadId,
    }).catch(() => {});
  });

  document.querySelector("#sync-file-download-btn")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "sync" || !__mainRuntimeContext.modal.fileExportResult) return;
    const res = __mainRuntimeContext.modal.fileExportResult;
    const blob = new Blob([res.bundleJson], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = res.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  document.querySelector("#sync-file-copy-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "sync" || !cur.fileExportResult) return;
    try {
      await navigator.clipboard.writeText(cur.fileExportResult.bundleJson);
      cur.copyHint = __mainRuntimeContext.t("已复制密文备份内容");
    } catch {
      cur.copyHint = __mainRuntimeContext.t("复制失败，请点击保存 .maam 文件");
    }
    __mainRuntimeContext.render();
  });

  document.querySelector("#sync-file-import-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "sync" || cur.fileImportBusy) return;
    cur.fileImportBusy = true;
    cur.error = undefined;
    cur.importSummary = null;
    __mainRuntimeContext.render();
    try {
      const res = await __mainRuntimeContext.invoke<ImportSyncBundleResponse>("import_sync_bundle", {
        bundleJson: cur.fileImportJsonDraft,
        passphrase: cur.fileImportPassDraft,
        includeProxy: cur.includeProxy,
        includeFullConfig: cur.includeFullConfig,
      });
      __mainRuntimeContext.snapshot = res.snapshot;
      __mainRuntimeContext.syncViewModeFromSnapshot(__mainRuntimeContext.snapshot);
      if (__mainRuntimeContext.modal === cur) {
        cur.importSummary = res.summary;
      }
    } catch (err) {
      if (__mainRuntimeContext.modal === cur) cur.error = String(err);
    } finally {
      if (__mainRuntimeContext.modal === cur) {
        cur.fileImportBusy = false;
        __mainRuntimeContext.render();
      }
    }
  });

  const defaultProxyPoolSourceTab = (pool?: ProxyPool): "sub" | "manual" => {
    if (!pool) return "sub";
    const hasSub =
      (pool.subscriptionNodes?.length ?? 0) > 0 || Boolean(pool.subscriptionUrl?.trim());
    if (hasSub || pool.proxies.length === 0) return "sub";
    return "manual";
  };

  const openProxyPoolModal = async (opts?: { createNew?: boolean; poolId?: string }) => {
    __mainRuntimeContext.trackFeature("modal.proxy_pool");
    const pools = state.proxyPools ?? [];
    const createOnly = Boolean(opts?.createNew);
    const targetPool: ProxyPool | undefined = createOnly
      ? undefined
      : opts?.poolId
        ? pools.find((p) => p.id === opts.poolId) ?? pools[0]
        : pools[0];
    const selectedAccounts = targetPool
      ? state.accounts
          .filter((a) => a.proxyPoolId === targetPool.id)
          .map((a) => ({ providerId: a.providerId, uuid: a.uuid }))
      : [];
    const relayCfg = state.settings.relayProxy;
    await __mainRuntimeContext.setModal({
      kind: "proxy-pool",
      poolId: targetPool ? targetPool.id : null,
      createOnly,
      nameDraft: targetPool
        ? targetPool.name
        : pools.length === 0
          ? __mainRuntimeContext.t("默认代理池")
          : __mainRuntimeContext.t("代理池 {0}", pools.length + 1),
      proxiesDraft: targetPool ? targetPool.proxies.join("\n") : "",
      timezoneDraft: targetPool?.timezone ?? "",
      bypassTunDraft: targetPool?.bypassTun ?? true,
      dynamicRotatingDraft: Boolean(targetPool?.dynamicRotating),
      selectedAccounts,
      sourceTab: defaultProxyPoolSourceTab(targetPool),
      subUrlDraft: targetPool?.subscriptionUrl ?? "",
      subFilterDraft: targetPool?.nodeFilter ?? "",
      subNodes: (targetPool?.subscriptionNodes ?? []).map((n) => ({ ...n })),
      relayEnabledDraft: Boolean(relayCfg?.enabled),
      relayPoolIdDraft: relayCfg?.poolId ?? "",
      relayNodeIdDraft: relayCfg?.nodeId ?? "",
      relayManualUrlDraft: relayCfg?.manualUrl ?? "",
      relayBypassTunDraft: relayCfg?.bypassTun ?? true,
      relayEnableIpv6Draft: Boolean(relayCfg?.enableIpv6),
    });
  };

  document.querySelector("#proxy-pool-btn")?.addEventListener("click", () => {
    void openProxyPoolModal();
  });
  document.querySelector("#settings-open-proxy-pool-btn")?.addEventListener("click", () => {
    void openProxyPoolModal();
  });

  if (__mainRuntimeContext.modal.kind === "proxy-pool") {
    document.querySelector<HTMLInputElement>("#relay-enabled-checkbox")?.addEventListener("change", (ev) => {
      if (__mainRuntimeContext.modal.kind !== "proxy-pool" || __mainRuntimeContext.modal.relaySaving) return;
      __mainRuntimeContext.modal.relayEnabledDraft = (ev.currentTarget as HTMLInputElement).checked;
      __mainRuntimeContext.modal.relayError = undefined;
      __mainRuntimeContext.modal.relaySavedMsg = undefined;
      __mainRuntimeContext.render();
    });
    document.querySelector<HTMLSelectElement>("#relay-pool-select")?.addEventListener("change", (ev) => {
      if (__mainRuntimeContext.modal.kind !== "proxy-pool" || __mainRuntimeContext.modal.relaySaving) return;
      __mainRuntimeContext.modal.relayPoolIdDraft = (ev.currentTarget as HTMLSelectElement).value;
      __mainRuntimeContext.modal.relayNodeIdDraft = "";
      __mainRuntimeContext.modal.relayError = undefined;
      __mainRuntimeContext.modal.relaySavedMsg = undefined;
      __mainRuntimeContext.render();
    });
    document.querySelector<HTMLSelectElement>("#relay-node-select")?.addEventListener("change", (ev) => {
      if (__mainRuntimeContext.modal.kind !== "proxy-pool" || __mainRuntimeContext.modal.relaySaving) return;
      __mainRuntimeContext.modal.relayNodeIdDraft = (ev.currentTarget as HTMLSelectElement).value;
      __mainRuntimeContext.modal.relayError = undefined;
      __mainRuntimeContext.modal.relaySavedMsg = undefined;
    });
    document.querySelector<HTMLInputElement>("#relay-manual-url-input")?.addEventListener("input", (ev) => {
      if (__mainRuntimeContext.modal.kind !== "proxy-pool" || __mainRuntimeContext.modal.relaySaving) return;
      __mainRuntimeContext.modal.relayManualUrlDraft = (ev.currentTarget as HTMLInputElement).value;
      __mainRuntimeContext.modal.relayError = undefined;
      __mainRuntimeContext.modal.relaySavedMsg = undefined;
    });
    document.querySelector<HTMLInputElement>("#relay-bypass-tun-checkbox")?.addEventListener("change", (ev) => {
      if (__mainRuntimeContext.modal.kind !== "proxy-pool" || __mainRuntimeContext.modal.relaySaving) return;
      __mainRuntimeContext.modal.relayBypassTunDraft = (ev.currentTarget as HTMLInputElement).checked;
      __mainRuntimeContext.modal.relayError = undefined;
      __mainRuntimeContext.modal.relaySavedMsg = undefined;
    });
    document.querySelector<HTMLInputElement>("#relay-enable-ipv6-checkbox")?.addEventListener("change", (ev) => {
      if (__mainRuntimeContext.modal.kind !== "proxy-pool" || __mainRuntimeContext.modal.relaySaving) return;
      __mainRuntimeContext.modal.relayEnableIpv6Draft = (ev.currentTarget as HTMLInputElement).checked;
      __mainRuntimeContext.modal.relayError = undefined;
      __mainRuntimeContext.modal.relaySavedMsg = undefined;
    });
    document.querySelector("#relay-save-btn")?.addEventListener("click", async () => {
      const cur = __mainRuntimeContext.modal;
      if (cur.kind !== "proxy-pool" || cur.relaySaving) return;
      cur.relaySaving = true;
      cur.relayError = undefined;
      cur.relaySavedMsg = undefined;
      __mainRuntimeContext.render();
      try {
        const nextState = await __mainRuntimeContext.invoke<ManagerSnapshot>("update_relay_proxy_settings", {
          enabled: cur.relayEnabledDraft,
          poolId: cur.relayPoolIdDraft.trim() || null,
          nodeId: cur.relayPoolIdDraft.trim() ? (cur.relayNodeIdDraft.trim() || null) : null,
          manualUrl: cur.relayPoolIdDraft.trim() ? null : (cur.relayManualUrlDraft.trim() || null),
          bypassTun: cur.relayBypassTunDraft,
          enableIpv6: cur.relayEnableIpv6Draft,
        });
        __mainRuntimeContext.snapshot = nextState;
        if (__mainRuntimeContext.modal === cur) {
          cur.relaySavedMsg = __mainRuntimeContext.t("全局前置线路已保存");
        }
      } catch (err) {
        if (__mainRuntimeContext.modal === cur) {
          cur.relayError = String(err);
        }
      } finally {
        cur.relaySaving = false;
        if (__mainRuntimeContext.modal === cur) {
          __mainRuntimeContext.render();
        }
      }
    });

    document.querySelectorAll<HTMLButtonElement>("[data-select-pool]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (__mainRuntimeContext.modal.kind !== "proxy-pool" || __mainRuntimeContext.modal.saving || __mainRuntimeContext.modal.subFetching) return;
        const pid = btn.dataset.selectPool;
        const found = (state.proxyPools ?? []).find((p) => p.id === pid);
        if (!found) return;
        __mainRuntimeContext.modal = {
          kind: "proxy-pool",
          poolId: found.id,
          nameDraft: found.name,
          proxiesDraft: found.proxies.join("\n"),
          timezoneDraft: found.timezone ?? "",
          bypassTunDraft: found.bypassTun ?? true,
          dynamicRotatingDraft: Boolean(found.dynamicRotating),
          selectedAccounts: state.accounts
            .filter((a) => a.proxyPoolId === found.id)
            .map((a) => ({ providerId: a.providerId, uuid: a.uuid })),
          sourceTab: defaultProxyPoolSourceTab(found),
          subUrlDraft: found.subscriptionUrl ?? "",
          subFilterDraft: found.nodeFilter ?? "",
          subNodes: (found.subscriptionNodes ?? []).map((n) => ({ ...n })),
          relayEnabledDraft: __mainRuntimeContext.modal.relayEnabledDraft,
          relayPoolIdDraft: __mainRuntimeContext.modal.relayPoolIdDraft,
          relayNodeIdDraft: __mainRuntimeContext.modal.relayNodeIdDraft,
          relayManualUrlDraft: __mainRuntimeContext.modal.relayManualUrlDraft,
          relayBypassTunDraft: __mainRuntimeContext.modal.relayBypassTunDraft,
          relayEnableIpv6Draft: __mainRuntimeContext.modal.relayEnableIpv6Draft,
          relaySavedMsg: __mainRuntimeContext.modal.relaySavedMsg,
        };
        __mainRuntimeContext.render();
      });
    });

    document.querySelector("#pool-new-tab-btn")?.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "proxy-pool" || __mainRuntimeContext.modal.saving || __mainRuntimeContext.modal.subFetching) return;
      __mainRuntimeContext.modal = {
        kind: "proxy-pool",
        poolId: null,
        createOnly: false,
        nameDraft: __mainRuntimeContext.t("代理池 {0}", (state.proxyPools ?? []).length + 1),
        proxiesDraft: "",
        timezoneDraft: "",
        bypassTunDraft: true,
        dynamicRotatingDraft: false,
        selectedAccounts: [],
        sourceTab: defaultProxyPoolSourceTab(),
        subUrlDraft: "",
        subFilterDraft: "",
        subNodes: [],
        relayEnabledDraft: __mainRuntimeContext.modal.relayEnabledDraft,
        relayPoolIdDraft: __mainRuntimeContext.modal.relayPoolIdDraft,
        relayNodeIdDraft: __mainRuntimeContext.modal.relayNodeIdDraft,
        relayManualUrlDraft: __mainRuntimeContext.modal.relayManualUrlDraft,
        relayBypassTunDraft: __mainRuntimeContext.modal.relayBypassTunDraft,
        relayEnableIpv6Draft: __mainRuntimeContext.modal.relayEnableIpv6Draft,
        relaySavedMsg: __mainRuntimeContext.modal.relaySavedMsg,
      };
      __mainRuntimeContext.render();
    });

    document.querySelectorAll<HTMLButtonElement>("[data-pool-source-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (__mainRuntimeContext.modal.kind !== "proxy-pool" || __mainRuntimeContext.modal.saving || __mainRuntimeContext.modal.testing || __mainRuntimeContext.modal.subFetching) {
          return;
        }
        const tab = btn.dataset.poolSourceTab === "manual" ? "manual" : "sub";
        if (__mainRuntimeContext.modal.sourceTab === tab) return;
        __mainRuntimeContext.modal.sourceTab = tab;
        __mainRuntimeContext.modal.error = undefined;
        __mainRuntimeContext.render();
      });
    });

    document.querySelector<HTMLInputElement>("#pool-sub-url-input")?.addEventListener("input", (ev) => {
      if (__mainRuntimeContext.modal.kind === "proxy-pool") {
        __mainRuntimeContext.modal.subUrlDraft = (ev.currentTarget as HTMLInputElement).value;
        __mainRuntimeContext.modal.subError = undefined;
        __mainRuntimeContext.modal.error = undefined;
      }
    });
    document.querySelector<HTMLInputElement>("#pool-sub-filter-input")?.addEventListener("input", (ev) => {
      if (__mainRuntimeContext.modal.kind !== "proxy-pool") return;
      __mainRuntimeContext.modal.subFilterDraft = (ev.currentTarget as HTMLInputElement).value;
      __mainRuntimeContext.render();
    });
    document.querySelector("#pool-sub-fetch-btn")?.addEventListener("click", async () => {
      const cur = __mainRuntimeContext.modal;
      if (cur.kind !== "proxy-pool" || cur.subFetching || cur.saving || cur.testing) return;
      const source = cur.subUrlDraft.trim();
      if (!source) {
        cur.subError = __mainRuntimeContext.t("请先输入订阅链接或分享节点内容");
        __mainRuntimeContext.render();
        return;
      }
      cur.subFetching = true;
      cur.subError = undefined;
      cur.error = undefined;
      __mainRuntimeContext.render();
      try {
        let timerId: ReturnType<typeof setTimeout> | undefined;
        const fetched = await Promise.race([
          __mainRuntimeContext.invoke<SubscriptionNode[]>("fetch_subscription_nodes", { source }),
          new Promise<never>((_, reject) => {
            timerId = setTimeout(
              () => reject(new Error(__mainRuntimeContext.t("拉取订阅超时（30秒），请检查网络或订阅链接"))),
              30000
            );
          }),
        ]).finally(() => {
          if (timerId !== undefined) clearTimeout(timerId);
        });
        const terms = cur.subFilterDraft
          .split(/[|,，\s]+/)
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean);
        const mapped = fetched.map((n, idx) => ({
          ...n,
          enabled:
            terms.length > 0
              ? terms.some((t) => n.name.toLowerCase().includes(t))
              : idx < 40,
        }));
        if (__mainRuntimeContext.modal === cur) {
          cur.subNodes = mapped;
          cur.subTestMap = undefined;
        }
      } catch (err) {
        if (__mainRuntimeContext.modal === cur) cur.subError = String(err);
      } finally {
        if (__mainRuntimeContext.modal === cur) {
          cur.subFetching = false;
          __mainRuntimeContext.render();
        }
      }
    });
    document.querySelector("#pool-sub-select-matched-btn")?.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "proxy-pool") return;
      const terms = __mainRuntimeContext.modal.subFilterDraft
        .split(/[|,，\s]+/)
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      __mainRuntimeContext.modal.subNodes = __mainRuntimeContext.modal.subNodes.map((n) => ({
        ...n,
        enabled:
          terms.length === 0 || terms.some((t) => n.name.toLowerCase().includes(t)),
      }));
      __mainRuntimeContext.render();
    });
    document.querySelector("#pool-sub-select-all-btn")?.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "proxy-pool") return;
      __mainRuntimeContext.modal.subNodes = __mainRuntimeContext.modal.subNodes.map((n) => ({ ...n, enabled: true }));
      __mainRuntimeContext.render();
    });
    document.querySelector("#pool-sub-clear-btn")?.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "proxy-pool") return;
      __mainRuntimeContext.modal.subNodes = __mainRuntimeContext.modal.subNodes.map((n) => ({ ...n, enabled: false }));
      __mainRuntimeContext.render();
    });
    document.querySelector("#pool-sub-keep-ok-btn")?.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "proxy-pool") return;
      const map = __mainRuntimeContext.modal.subTestMap ?? {};
      __mainRuntimeContext.modal.subNodes = __mainRuntimeContext.modal.subNodes.map((n) => ({
        ...n,
        enabled: Boolean(map[n.id]?.ok),
      }));
      __mainRuntimeContext.render();
    });
    document.querySelector("#pool-sub-sort-btn")?.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "proxy-pool") return;
      const map = __mainRuntimeContext.modal.subTestMap ?? {};
      const rank = (n: SubscriptionNode) => {
        const r = map[n.id];
        if (!r) return Number.MAX_SAFE_INTEGER;
        if (!r.ok) return Number.MAX_SAFE_INTEGER - 1;
        return r.latencyMs;
      };
      __mainRuntimeContext.modal.subNodes = [...__mainRuntimeContext.modal.subNodes].sort((a, b) => rank(a) - rank(b));
      __mainRuntimeContext.render();
    });
    document.querySelectorAll<HTMLInputElement>("[data-sub-node-id]").forEach((cb) => {
      cb.addEventListener("change", () => {
        if (__mainRuntimeContext.modal.kind !== "proxy-pool") return;
        const nid = cb.dataset.subNodeId;
        const node = __mainRuntimeContext.modal.subNodes.find((n) => n.id === nid);
        if (node) {
          node.enabled = cb.checked;
        }
        __mainRuntimeContext.render();
      });
    });

    document.querySelector<HTMLInputElement>("#pool-name-input")?.addEventListener("input", (e) => {
      if (__mainRuntimeContext.modal.kind === "proxy-pool") {
        __mainRuntimeContext.modal.nameDraft = (e.currentTarget as HTMLInputElement).value;
      }
    });
    document.querySelector<HTMLTextAreaElement>("#pool-proxies-input")?.addEventListener("input", (e) => {
      if (__mainRuntimeContext.modal.kind === "proxy-pool") {
        __mainRuntimeContext.modal.proxiesDraft = (e.currentTarget as HTMLTextAreaElement).value;
        __mainRuntimeContext.modal.testResults = undefined;
        const cntEl = document.querySelector("#pool-manual-count");
        if (cntEl) {
          const cnt = __mainRuntimeContext.modal.proxiesDraft
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter((s) => s && !s.startsWith("#")).length;
          cntEl.textContent = `(${cnt})`;
        }
      }
    });
    document.querySelector<HTMLInputElement>("#pool-timezone-input")?.addEventListener("input", (e) => {
      if (__mainRuntimeContext.modal.kind === "proxy-pool") {
        __mainRuntimeContext.modal.timezoneDraft = (e.currentTarget as HTMLInputElement).value;
      }
    });
    document
      .querySelector<HTMLInputElement>("#pool-bypass-tun-checkbox")
      ?.addEventListener("change", (e) => {
        if (__mainRuntimeContext.modal.kind === "proxy-pool") {
          __mainRuntimeContext.modal.bypassTunDraft = (e.currentTarget as HTMLInputElement).checked;
        }
      });
    document
      .querySelector<HTMLInputElement>("#pool-enable-ipv6-checkbox")
      ?.addEventListener("change", (e) => {
        if (__mainRuntimeContext.modal.kind === "proxy-pool") {
          __mainRuntimeContext.modal.relayEnableIpv6Draft = (e.currentTarget as HTMLInputElement).checked;
        }
      });
    document
      .querySelector<HTMLInputElement>("#pool-dynamic-rotating-checkbox")
      ?.addEventListener("change", (e) => {
        if (__mainRuntimeContext.modal.kind === "proxy-pool") {
          __mainRuntimeContext.modal.dynamicRotatingDraft = (e.currentTarget as HTMLInputElement).checked;
        }
      });
    document.querySelectorAll<HTMLButtonElement>("[data-pool-timezone-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (__mainRuntimeContext.modal.kind !== "proxy-pool") return;
        __mainRuntimeContext.modal.timezoneDraft = btn.dataset.poolTimezonePreset ?? "";
        __mainRuntimeContext.render();
      });
    });

    document.querySelector("#pool-select-all-btn")?.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "proxy-pool") return;
      __mainRuntimeContext.modal.selectedAccounts = state.accounts.map((a) => ({
        providerId: a.providerId,
        uuid: a.uuid,
      }));
      __mainRuntimeContext.render();
    });
    document.querySelector("#pool-select-unassigned-btn")?.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "proxy-pool") return;
      __mainRuntimeContext.modal.selectedAccounts = state.accounts
        .filter((a) => !a.proxyPoolId && !a.proxyUrl)
        .map((a) => ({ providerId: a.providerId, uuid: a.uuid }));
      __mainRuntimeContext.render();
    });
    document.querySelector("#pool-clear-select-btn")?.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "proxy-pool") return;
      __mainRuntimeContext.modal.selectedAccounts = [];
      __mainRuntimeContext.render();
    });

    document.querySelectorAll<HTMLInputElement>("[data-pool-account-uuid]").forEach((cb) => {
      cb.addEventListener("change", () => {
        if (__mainRuntimeContext.modal.kind !== "proxy-pool") return;
        const uuid = cb.dataset.poolAccountUuid ?? "";
        const pid = (cb.dataset.poolAccountProvider as ProviderId) || provider.id;
        const key: AccountKey = { providerId: pid, uuid };
        if (cb.checked) {
          if (!__mainRuntimeContext.modal.selectedAccounts.some((k) => k.providerId === key.providerId && k.uuid === key.uuid)) {
            __mainRuntimeContext.modal.selectedAccounts = [...__mainRuntimeContext.modal.selectedAccounts, key];
          }
        } else {
          __mainRuntimeContext.modal.selectedAccounts = __mainRuntimeContext.modal.selectedAccounts.filter(
            (k) => !(k.providerId === key.providerId && k.uuid === key.uuid)
          );
        }
        __mainRuntimeContext.render();
      });
    });

    document.querySelector<HTMLSelectElement>("#pool-test-target-select")?.addEventListener("change", (ev) => {
      if (__mainRuntimeContext.modal.kind !== "proxy-pool") return;
      __mainRuntimeContext.modal.testTargetProviderId = (ev.currentTarget as HTMLSelectElement).value || "generic";
    });

    document.querySelector("#pool-test-btn")?.addEventListener("click", async () => {
      const cur = __mainRuntimeContext.modal;
      if (cur.kind !== "proxy-pool" || cur.testing || cur.subFetching) return;
      const targetTab = cur.sourceTab;
      if (targetTab === "sub") {
        if (!cur.subNodes.some((n) => n.enabled)) {
          cur.subError = __mainRuntimeContext.t("请先勾选至少 1 个订阅节点");
          __mainRuntimeContext.render();
          return;
        }
      } else {
        const lines = cur.proxiesDraft
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter((s) => s && !s.startsWith("#"));
        if (lines.length === 0) {
          cur.error = __mainRuntimeContext.t("请先输入至少一条代理地址");
          __mainRuntimeContext.render();
          return;
        }
      }
      const targetProviderId =
        cur.testTargetProviderId ??
        __mainRuntimeContext.resolveProxyPoolTestProviderId(
          cur.selectedAccounts,
          provider.id,
          targetTab === "sub",
          state.providers
        );
      cur.testing = true;
      cur.error = undefined;
      if (targetTab === "sub") {
        cur.subError = undefined;
      }
      __mainRuntimeContext.render();
      try {
        if (targetTab === "sub") {
          const res = await __mainRuntimeContext.invoke<ProxyPoolNodeTestResult[]>("test_proxy_pool", {
            providerId: targetProviderId,
            rawProxies: [],
            subscriptionNodes: cur.subNodes,
            bypassTun: cur.bypassTunDraft,
            enableIpv6: cur.relayEnableIpv6Draft,
          });
          if (__mainRuntimeContext.modal === cur) {
            const nextMap: Record<string, ProxyPoolSubLatency> = {};
            for (const r of res) {
              if (r.nodeId) {
                nextMap[r.nodeId] = {
                  ok: r.ok,
                  latencyMs: r.latencyMs,
                  message: r.message,
                };
              }
            }
            cur.subTestMap = nextMap;
          }
        } else {
          const lines = cur.proxiesDraft.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
          const res = await __mainRuntimeContext.invoke<ProxyPoolNodeTestResult[]>("test_proxy_pool", {
            providerId: targetProviderId,
            rawProxies: lines,
            subscriptionNodes: null,
            bypassTun: cur.bypassTunDraft,
            enableIpv6: cur.relayEnableIpv6Draft,
          });
          if (__mainRuntimeContext.modal === cur) {
            cur.testResults = res;
          }
        }
      } catch (err) {
        if (__mainRuntimeContext.modal === cur) {
          if (targetTab === "sub") {
            cur.subError = String(err);
          } else {
            cur.error = String(err);
          }
        }
      } finally {
        if (__mainRuntimeContext.modal === cur) {
          cur.testing = false;
          __mainRuntimeContext.render();
          if (cur.error) {
            document.querySelector("#modal-error-box")?.scrollIntoView({ block: "nearest" });
          }
        }
      }
    });

    document.querySelector("#pool-delete-btn")?.addEventListener("click", async () => {
      if (__mainRuntimeContext.modal.kind !== "proxy-pool" || !__mainRuntimeContext.modal.poolId || __mainRuntimeContext.modal.saving) return;
      __mainRuntimeContext.modal.saving = true;
      __mainRuntimeContext.render();
      const ok = await __mainRuntimeContext.callCommand("delete_proxy_pool", { poolId: __mainRuntimeContext.modal.poolId });
      if (ok) {
        await __mainRuntimeContext.setModal({ kind: "none" });
      } else if (__mainRuntimeContext.modal.kind === "proxy-pool") {
        __mainRuntimeContext.modal.saving = false;
        __mainRuntimeContext.render();
      }
    });
  }

  const handleSmartSwitchProvider = async (targetPid: ProviderId) => {
    if (__mainRuntimeContext.modal.kind !== "none" || state.conflicts.length > 0) return;
    const candidates = state.accounts.filter((a) => a.providerId === targetPid);
    if (candidates.length === 0) return;
    const ranked = [...candidates]
      .filter((a) => __mainRuntimeContext.scoreAccountAvailability(a, __mainRuntimeContext.findAccountPageError(state, a)).available)
      .sort((a, b) => __mainRuntimeContext.compareAccountAvailability(a, b, state));
    const best = ranked[0];
    if (!best) {
      if (__mainRuntimeContext.snapshot) {
        __mainRuntimeContext.snapshot = { ...__mainRuntimeContext.snapshot, notice: __mainRuntimeContext.t("暂无可用在线账号，请先登录或等待同步") };
        __mainRuntimeContext.rerenderPreservingScroll();
      }
      return;
    }
    if (__mainRuntimeContext.isSameKey(state.activeAccount, best)) {
      if (__mainRuntimeContext.snapshot) {
        __mainRuntimeContext.snapshot = {
          ...__mainRuntimeContext.snapshot,
          notice: __mainRuntimeContext.t("当前账号已是可用余量最多的账号"),
        };
        __mainRuntimeContext.rerenderPreservingScroll();
      }
      return;
    }
    const alreadyWarm = state.warmAccounts.some(
      (k) => k.providerId === best.providerId && k.uuid === best.uuid
    );
    await __mainRuntimeContext.callCommand(
      "switch_account",
      { providerId: best.providerId, uuid: best.uuid },
      alreadyWarm ? null : { providerId: best.providerId, uuid: best.uuid }
    );
  };

  document.querySelector("#smart-switch-btn")?.addEventListener("click", async () => {
    await handleSmartSwitchProvider(provider.id);
  });

  document.querySelectorAll<HTMLElement>("[data-smart-switch-provider]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const targetPid = (btn.dataset.smartSwitchProvider as ProviderId) || provider.id;
      await handleSmartSwitchProvider(targetPid);
    });
  });

  document.querySelector("#sort-quota-btn")?.addEventListener("click", async () => {
    if (__mainRuntimeContext.modal.kind !== "none" || state.conflicts.length > 0) return;
    const candidates = state.accounts.filter((a) => a.providerId === provider.id);
    if (candidates.length <= 1) return;
    const sorted = [...candidates].sort((a, b) => __mainRuntimeContext.compareAccountAvailability(a, b, state));
    const orderedUuids = sorted.map((a) => a.uuid);
    const changed = orderedUuids.some((u, idx) => u !== candidates[idx].uuid);
    if (!changed) {
      if (__mainRuntimeContext.snapshot) {
        __mainRuntimeContext.snapshot = {
          ...__mainRuntimeContext.snapshot,
          notice: __mainRuntimeContext.t("当前已是按可用余量降序排列"),
        };
        __mainRuntimeContext.rerenderPreservingScroll();
      }
      return;
    }
    await __mainRuntimeContext.callCommand("reorder_accounts", {
      providerId: provider.id,
      orderedUuids,
    });
  });

  const openOfficial = async () => {
    await __mainRuntimeContext.callCommand("open_official_site", { providerId: provider.id });
  };
  document.querySelector("#open-site-btn")?.addEventListener("click", openOfficial);
  document.querySelector("#stage-open-site-btn")?.addEventListener("click", openOfficial);

  document.querySelector("#sync-all-btn")?.addEventListener("click", async () => {
    const btn = document.querySelector("#sync-all-btn");
    btn?.classList.add("spinning");
    try {
      await __mainRuntimeContext.callCommand("trigger_quota_sync");
    } finally {
      setTimeout(() => btn?.classList.remove("spinning"), 650);
    }
  });

  const openAddModal = async () => {
    await __mainRuntimeContext.setModal({ kind: "add", providerId: provider.id, draft: "", proxyDraft: "", proxyViaRelayDraft: false, proxyPoolIdDraft: "", proxyPoolNodeIdDraft: "", timezoneDraft: "", cookieDraft: "" });
  };
  document.querySelector("#add-account-btn")?.addEventListener("click", openAddModal);
  document.querySelector("#stage-add-btn")?.addEventListener("click", openAddModal);

  const cueAuthModal = __mainRuntimeContext.modal.kind === "cue-auth" ? __mainRuntimeContext.modal : null;
  const activeDirectTarget = (() => {
    if (cueAuthModal) {
      const pid = cueAuthModal.providerId ?? "cue";
      if (pid === "api" || pid === "cli") {
        const ext = __mainRuntimeContext.findDirectExternalAgentById(state, cueAuthModal.uuid);
        return ext
          ? {
              providerId: pid as ProviderId,
              uuid: ext.id,
              displayName: ext.name,
              isExternal: true,
              externalAgent: ext,
            }
          : null;
      }
      const acc = state.accounts.find((a) => a.providerId === pid && a.uuid === cueAuthModal.uuid);
      return acc
        ? {
            providerId: acc.providerId,
            uuid: acc.uuid,
            displayName: acc.alias,
            isExternal: false,
            account: acc,
          }
        : null;
    }
    if (!state.activeAccount) return null;
    if (state.activeAccount.providerId === "api" || state.activeAccount.providerId === "cli") {
      const ext = __mainRuntimeContext.findDirectExternalAgentById(state, state.activeAccount?.uuid);
      return ext
        ? {
            providerId: state.activeAccount.providerId,
            uuid: ext.id,
            displayName: ext.name,
            isExternal: true,
            externalAgent: ext,
          }
        : null;
    }
    const candidate = state.accounts.find(
      (a) =>
        a.providerId === state.activeAccount?.providerId &&
        a.uuid === state.activeAccount?.uuid
    );
    if (!candidate) return null;
    if (candidate.providerId === "cue" || candidate.providerId === "xiaodou" || __mainRuntimeContext.usesNativeDirectStage(candidate)) {
      return {
        providerId: candidate.providerId,
        uuid: candidate.uuid,
        displayName: candidate.alias,
        isExternal: false,
        account: candidate,
      };
    }
    return null;
  })();

  if (activeDirectTarget) {
    const activeCueUuid = activeDirectTarget.uuid;
    const activeDirectPid = activeDirectTarget.providerId;
    const activeDraftKey = `${activeDirectPid}:${activeCueUuid}`;
    const runCueStageAction = async (fn: () => Promise<void>) => {
      if (__mainRuntimeContext.cueStageBusy) return;
      __mainRuntimeContext.cueStageBusy = true;
      __mainRuntimeContext.cueStageError = "";
      __mainRuntimeContext.rerenderPreservingScroll();
      try {
        await fn();
      } catch (err) {
        __mainRuntimeContext.cueStageError = String(err);
      } finally {
        __mainRuntimeContext.cueStageBusy = false;
        __mainRuntimeContext.rerenderPreservingScroll();
      }
    };

    document.querySelector("#direct-search-toggle-btn")?.addEventListener("click", () => {
      __mainRuntimeContext.directSearchOpen = !__mainRuntimeContext.directSearchOpen;
      if (!__mainRuntimeContext.directSearchOpen) {
        __mainRuntimeContext.directSearchQuery = "";
      }
      __mainRuntimeContext.rerenderPreservingScroll();
      if (__mainRuntimeContext.directSearchOpen) {
        document.querySelector<HTMLInputElement>("#direct-search-input")?.focus();
      }
    });
    document.querySelector<HTMLInputElement>("#direct-search-input")?.addEventListener("input", (ev) => {
      __mainRuntimeContext.directSearchQuery = (ev.currentTarget as HTMLInputElement).value;
      __mainRuntimeContext.rerenderPreservingScroll();
    });
    document.querySelector("#direct-search-clear-btn")?.addEventListener("click", () => {
      __mainRuntimeContext.directSearchOpen = false;
      __mainRuntimeContext.directSearchQuery = "";
      __mainRuntimeContext.rerenderPreservingScroll();
    });
    document.querySelector("#direct-export-md-btn")?.addEventListener("click", () => {
      const chat = (state.cueDirectChats ?? []).find(
        (c) => (c.providerId ?? "cue") === activeDirectPid && c.accountUuid === activeCueUuid
      );
      if (!chat || chat.messages.length === 0) return;
      void __mainRuntimeContext.exportConversationMarkdown(
        __mainRuntimeContext.t("{0}-对话记录.md", activeDirectTarget.displayName),
        __mainRuntimeContext.t("{0} 单聊记录", activeDirectTarget.displayName),
        chat.messages,
        `direct:${activeDirectPid}:${activeCueUuid}:${chat.activeTopicId ?? ""}`,
        (err) => {
          __mainRuntimeContext.cueStageError = err;
          __mainRuntimeContext.rerenderPreservingScroll();
        }
      );
    });
    document.querySelectorAll<HTMLButtonElement>("[data-copy-direct-msg-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mid = btn.dataset.copyDirectMsgId;
        const chat = (state.cueDirectChats ?? []).find(
          (c) => (c.providerId ?? "cue") === activeDirectPid && c.accountUuid === activeCueUuid
        );
        const msg = chat?.messages.find((m) => m.id === mid);
        if (msg?.content) {
          void __mainRuntimeContext.copyTextWithFlash(__mainRuntimeContext.formatMessageTextForCopy(msg.content), btn);
        }
      });
    });
    document.querySelectorAll<HTMLButtonElement>("[data-save-note-direct-id]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const mid = btn.dataset.saveNoteDirectId;
        const chat = (state.cueDirectChats ?? []).find(
          (c) => (c.providerId ?? "cue") === activeDirectPid && c.accountUuid === activeCueUuid
        );
        const msg = chat?.messages.find((m) => m.id === mid);
        if (!msg?.content?.trim()) return;
        const firstLine = msg.content
          .trim()
          .split(/\r?\n/)[0]
          .replace(/^#+\s*/, "")
          .slice(0, 36);
        try {
          __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("upsert_note", {
            id: null,
            title: firstLine || activeDirectTarget.displayName,
            content: msg.content.trim(),
            tags: [activeDirectPid],
            pinned: false,
            sourceLabel: activeDirectTarget.displayName,
          });
          __mainRuntimeContext.snapshot.notice = __mainRuntimeContext.t("已收藏到笔记本");
          __mainRuntimeContext.rerenderPreservingScroll();
        } catch (err) {
          __mainRuntimeContext.cueStageError = String(err);
          __mainRuntimeContext.rerenderPreservingScroll();
        }
      });
    });
    document.querySelectorAll<HTMLButtonElement>("[data-resend-direct-msg-id]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (__mainRuntimeContext.cueDirectSending) return;
        const mid = btn.dataset.resendDirectMsgId;
        const chat = (state.cueDirectChats ?? []).find(
          (c) => (c.providerId ?? "cue") === activeDirectPid && c.accountUuid === activeCueUuid
        );
        const msg = chat?.messages.find((m) => m.id === mid);
        if (!msg) return;
        const directScrollKey = `direct:${activeDirectPid}:${activeCueUuid}`;
        __mainRuntimeContext.cueDirectSending = true;
        __mainRuntimeContext.cueStageError = "";
        __mainRuntimeContext.forceChatScrollBottomKeys.add(directScrollKey);
        __mainRuntimeContext.rerenderPreservingScroll();
        try {
          const uploadAttachments = await __mainRuntimeContext.rebuildAttachmentsFromMessageMedia(msg.media);
          if (!msg.content.trim() && uploadAttachments.length === 0) return;
          __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("send_direct_message", {
            providerId: activeDirectPid,
            uuid: activeCueUuid,
            content: msg.content,
            attachments: uploadAttachments.length > 0 ? uploadAttachments : undefined,
          });
          __mainRuntimeContext.forceChatScrollBottomKeys.add(directScrollKey);
        } catch (err) {
          __mainRuntimeContext.cueStageError = String(err);
        } finally {
          __mainRuntimeContext.cueDirectSending = false;
          __mainRuntimeContext.rerenderPreservingScroll();
        }
      });
    });
    document.querySelector("#ext-direct-edit-btn")?.addEventListener("click", async () => {
      const ext = activeDirectTarget.externalAgent;
      if (!ext) return;
      if (ext.id === __mainRuntimeContext.getLocalBrainChannelId(state)) {
        await __mainRuntimeContext.openBrainModal("model");
        return;
      }
      await __mainRuntimeContext.openExternalAgentsModal(ext);
    });

    const appendDirectFiles = async (files: FileList | File[] | null) => {
      await appendComposerFiles(files, __mainRuntimeContext.directAttachedFiles, activeDraftKey, (msg) => {
        __mainRuntimeContext.cueStageError = msg;
      });
    };
    document.querySelector("#direct-attach-btn")?.addEventListener("click", () => {
      void pickDesktopComposerFiles(__mainRuntimeContext.directAttachedFiles, activeDraftKey, "#direct-file-input", (msg) => {
        __mainRuntimeContext.cueStageError = msg;
      });
    });
    document.querySelector<HTMLInputElement>("#direct-file-input")?.addEventListener("change", (ev) => {
      const input = ev.currentTarget as HTMLInputElement;
      const picked = Array.from(input.files ?? []);
      input.value = "";
      if (picked.length > 0) {
        void appendDirectFiles(picked);
      }
    });
    document.querySelectorAll<HTMLButtonElement>("[data-remove-attach-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.removeAttachIdx ?? "-1");
        const arr = __mainRuntimeContext.directAttachedFiles[activeDraftKey] ?? [];
        if (idx >= 0 && idx < arr.length) {
          arr.splice(idx, 1);
          __mainRuntimeContext.directAttachedFiles[activeDraftKey] = arr;
          __mainRuntimeContext.rerenderPreservingScroll();
        }
      });
    });

    document.querySelector("#cue-browser-login-btn")?.addEventListener("click", () => {
      void runCueStageAction(async () => {
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("start_cue_browser_login", {
          uuid: activeCueUuid,
        });
      });
    });

    document.querySelector("#cue-open-ext-btn")?.addEventListener("click", async () => {
      try {
        await __mainRuntimeContext.invoke<void>("open_external_url", {
          url: "https://cue.im/login",
        });
      } catch (err) {
        __mainRuntimeContext.cueStageError = String(err);
        __mainRuntimeContext.rerenderPreservingScroll();
      }
    });

    const cueTokenInput = document.querySelector<HTMLTextAreaElement>("#cue-token-input");
    cueTokenInput?.addEventListener("input", () => {
      __mainRuntimeContext.cueTokenDraft = cueTokenInput.value;
      __mainRuntimeContext.cueStageError = "";
    });

    document.querySelector("#cue-import-token-btn")?.addEventListener("click", () => {
      const raw = __mainRuntimeContext.cueTokenDraft.trim();
      if (!raw) {
        __mainRuntimeContext.cueStageError = __mainRuntimeContext.t("请先粘贴 Cue Token、回调链接或 Cookie");
        __mainRuntimeContext.rerenderPreservingScroll();
        return;
      }
      void runCueStageAction(async () => {
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("import_cue_token_or_cookies", {
          uuid: activeCueUuid,
          rawInput: raw,
        });
        __mainRuntimeContext.cueTokenDraft = "";
        __mainRuntimeContext.cueShowTokenPaste = false;
      });
    });

    document.querySelector("#cue-toggle-paste-btn")?.addEventListener("click", () => {
      __mainRuntimeContext.cueShowTokenPaste = !__mainRuntimeContext.cueShowTokenPaste;
      __mainRuntimeContext.cueStageError = "";
      __mainRuntimeContext.rerenderPreservingScroll();
    });

    document.querySelector("#cue-refresh-status-btn")?.addEventListener("click", () => {
      void runCueStageAction(async () => {
        if (activeDirectPid === "cue") {
          __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("refresh_cue_account_status", {
            uuid: activeCueUuid,
          });
        } else {
          __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("reload_account", {
            providerId: activeDirectPid,
            uuid: activeCueUuid,
          });
        }
      });
    });

    const switchBackToWebView = async () => {
      if (__mainRuntimeContext.modal.kind === "cue-auth") {
        await __mainRuntimeContext.setModal({ kind: "none" });
      }
      await runCueStageAction(async () => {
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("set_account_lightweight_chat", {
          providerId: activeDirectPid,
          uuid: activeCueUuid,
          enabled: false,
        });
      });
    };

    document.querySelector("#direct-switch-webview-btn")?.addEventListener("click", () => {
      void switchBackToWebView();
    });
    document.querySelectorAll<HTMLButtonElement>(".direct-switch-webview-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        void switchBackToWebView();
      });
    });

    const cancelDirectMsg = (msgId: string) => {
      if (!msgId) return;
      void runCueStageAction(async () => {
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("cancel_direct_message", {
          providerId: activeDirectPid,
          uuid: activeCueUuid,
          msgId,
        });
      });
    };
    document.querySelector("#cue-direct-stop-btn")?.addEventListener("click", (ev) => {
      const msgId = (ev.currentTarget as HTMLButtonElement).dataset.stopMsgId ?? "";
      cancelDirectMsg(msgId);
    });
    document.querySelectorAll<HTMLButtonElement>("[data-direct-cancel-msg-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        cancelDirectMsg(btn.dataset.directCancelMsgId ?? "");
      });
    });
    document.querySelectorAll<HTMLButtonElement>("[data-direct-retry-msg-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const msgId = btn.dataset.directRetryMsgId ?? "";
        if (!msgId) return;
        void runCueStageAction(async () => {
          __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("retry_direct_message", {
            providerId: activeDirectPid,
            uuid: activeCueUuid,
            msgId,
          });
        });
      });
    });
    document.querySelectorAll<HTMLButtonElement>("[data-approve-msg-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const msgId = btn.dataset.approveMsgId ?? "";
        const decision = btn.dataset.approveDecision ?? "";
        if (!msgId || !decision) return;
        void runCueStageAction(async () => {
          __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("resolve_direct_approval", {
            providerId: activeDirectPid,
            uuid: activeCueUuid,
            msgId,
            decision,
          });
        });
      });
    });

    document.querySelector("#cue-goto-group-btn")?.addEventListener("click", async () => {
      if (__mainRuntimeContext.modal.kind === "cue-auth") {
        await __mainRuntimeContext.setModal({ kind: "none" });
      }
      if (__mainRuntimeContext.isMobilePlatform(state.platform)) {
        __mainRuntimeContext.mobileTab = "messages";
        __mainRuntimeContext.mobileGroupListOpen = true;
      }
      __mainRuntimeContext.viewMode = "groups";
      __mainRuntimeContext.rerenderPreservingScroll();
    });

    document.querySelector("#cue-cancel-waiting-btn")?.addEventListener("click", async () => {
      try {
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("cancel_cue_browser_waiting", {
          uuid: activeCueUuid,
        });
        __mainRuntimeContext.cueStageError = "";
      } catch (err) {
        __mainRuntimeContext.cueStageError = String(err);
      }
      __mainRuntimeContext.rerenderPreservingScroll();
    });

    document.querySelector("#cue-toggle-paste-btn-close")?.addEventListener("click", () => {
      __mainRuntimeContext.cueShowTokenPaste = false;
      __mainRuntimeContext.cueStageError = "";
      __mainRuntimeContext.rerenderPreservingScroll();
    });

    document.querySelector("#cue-logout-btn")?.addEventListener("click", () => {
      void runCueStageAction(async () => {
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("logout_cue_account", {
          uuid: activeCueUuid,
        });
      });
    });

    document.querySelector("#cue-sync-agents-btn")?.addEventListener("click", () => {
      void runCueStageAction(async () => {
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("sync_cue_agents", {
          uuid: activeCueUuid,
        });
      });
    });

    document.querySelector("#cue-toggle-role-form-btn")?.addEventListener("click", () => {
      __mainRuntimeContext.cueRoleComposerOpen = !__mainRuntimeContext.cueRoleComposerOpen;
      __mainRuntimeContext.cueStageError = "";
      __mainRuntimeContext.rerenderPreservingScroll();
    });

    document.querySelector("#cue-role-cancel-btn")?.addEventListener("click", () => {
      __mainRuntimeContext.cueRoleComposerOpen = false;
      __mainRuntimeContext.cueRoleNameDraft = "";
      __mainRuntimeContext.cueRoleSessionDraft = "";
      __mainRuntimeContext.cueRolePromptDraft = "";
      __mainRuntimeContext.rerenderPreservingScroll();
    });

    document.querySelector<HTMLInputElement>("#cue-role-name-input")?.addEventListener("input", (ev) => {
      __mainRuntimeContext.cueRoleNameDraft = (ev.currentTarget as HTMLInputElement).value;
    });
    document.querySelector<HTMLSelectElement>("#cue-role-session-select")?.addEventListener("change", (ev) => {
      __mainRuntimeContext.cueRoleSessionDraft = (ev.currentTarget as HTMLSelectElement).value;
    });
    document.querySelector<HTMLTextAreaElement>("#cue-role-prompt-input")?.addEventListener("input", (ev) => {
      __mainRuntimeContext.cueRolePromptDraft = (ev.currentTarget as HTMLTextAreaElement).value;
    });

    document.querySelector("#cue-role-save-btn")?.addEventListener("click", () => {
      const roleName = __mainRuntimeContext.cueRoleNameDraft.trim();
      if (!roleName) {
        __mainRuntimeContext.cueStageError = __mainRuntimeContext.t("角色名称不能为空");
        __mainRuntimeContext.rerenderPreservingScroll();
        return;
      }
      void runCueStageAction(async () => {
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("save_cue_custom_role", {
          uuid: activeCueUuid,
          roleId: null,
          name: roleName,
          sessionUid: __mainRuntimeContext.cueRoleSessionDraft.trim() || null,
          rolePrompt: __mainRuntimeContext.cueRolePromptDraft.trim() || null,
        });
        __mainRuntimeContext.cueRoleComposerOpen = false;
        __mainRuntimeContext.cueRoleNameDraft = "";
        __mainRuntimeContext.cueRoleSessionDraft = "";
        __mainRuntimeContext.cueRolePromptDraft = "";
      });
    });

    document.querySelectorAll<HTMLButtonElement>("[data-select-cue-agent]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const agentUid = btn.dataset.selectCueAgent;
        if (!agentUid) return;
        void runCueStageAction(async () => {
          __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("select_cue_agent", {
            uuid: activeCueUuid,
            agentUid,
          });
        });
      });
    });

    document.querySelectorAll<HTMLButtonElement>("[data-delete-cue-role]").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const roleId = btn.dataset.deleteCueRole;
        if (!roleId) return;
        void runCueStageAction(async () => {
          __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("delete_cue_custom_role", {
            uuid: activeCueUuid,
            roleId,
          });
        });
      });
    });

    document.querySelector("#xiaodou-logout-btn")?.addEventListener("click", () => {
      void runCueStageAction(async () => {
        __mainRuntimeContext.clearXiaodouAuthDrafts();
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("logout_xiaodou_account", {
          uuid: activeCueUuid,
        });
      });
    });

    document.querySelectorAll<HTMLButtonElement>("[data-xiaodou-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tab = btn.dataset.xiaodouTab as "sms" | "qr" | "cookie" | undefined;
        if (!tab || __mainRuntimeContext.xiaodouLoginTab === tab) return;
        __mainRuntimeContext.xiaodouLoginTab = tab;
        __mainRuntimeContext.cueStageError = "";
        __mainRuntimeContext.rerenderPreservingScroll();
      });
    });

    document.querySelector("#xiaodou-sso-login-btn")?.addEventListener("click", () => {
      void runCueStageAction(async () => {
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("open_xiaodou_sso_login", {
          uuid: activeCueUuid,
        });
        __mainRuntimeContext.xiaodouSmsHint = __mainRuntimeContext.t("已打开小豆官方认证窗口，完成手机号验证码登录后将自动同步");
      });
    });

    document.querySelector("#xiaodou-check-login-btn")?.addEventListener("click", () => {
      void runCueStageAction(async () => {
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("check_xiaodou_login_status", {
          uuid: activeCueUuid,
        });
        const synced = __mainRuntimeContext.snapshot.accounts.find(
          (a) => a.providerId === "xiaodou" && a.uuid === activeCueUuid
        );
        if (synced?.authState === "authenticated") {
          __mainRuntimeContext.clearXiaodouAuthDrafts();
        }
      });
    });

    document.querySelector("#xiaodou-qr-refresh-btn")?.addEventListener("click", () => {
      void __mainRuntimeContext.loadXiaodouQrCode(activeCueUuid);
    });

    const xdCookieInput = document.querySelector<HTMLTextAreaElement>("#xiaodou-cookie-input");
    xdCookieInput?.addEventListener("input", () => {
      __mainRuntimeContext.xiaodouCookieDraft = xdCookieInput.value;
      __mainRuntimeContext.cueStageError = "";
    });

    document.querySelector("#xiaodou-import-cookie-btn")?.addEventListener("click", () => {
      const raw = __mainRuntimeContext.xiaodouCookieDraft.trim();
      if (!raw) {
        __mainRuntimeContext.cueStageError = __mainRuntimeContext.t("请先粘贴包含 sessionid / sid_tt 的 Cookie");
        __mainRuntimeContext.rerenderPreservingScroll();
        return;
      }
      void runCueStageAction(async () => {
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("import_account_cookies", {
          providerId: "xiaodou",
          uuid: activeCueUuid,
          rawCookies: raw,
        });
        __mainRuntimeContext.clearXiaodouAuthDrafts();
      });
    });

    document.querySelector("#dot-browser-login-btn")?.addEventListener("click", () => {
      void runCueStageAction(async () => {
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("start_dot_browser_login", {
          uuid: activeCueUuid,
        });
      });
    });

    document.querySelector("#dot-cancel-waiting-btn")?.addEventListener("click", () => {
      void runCueStageAction(async () => {
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("cancel_dot_browser_login", {
          uuid: activeCueUuid,
        });
      });
    });

    document.querySelector("#dot-copy-oauth-url-btn")?.addEventListener("click", async () => {
      const url = __mainRuntimeContext.snapshot?.dotOauthAuthorizeUrl;
      if (!url) return;
      try {
        await navigator.clipboard.writeText(url);
        if (__mainRuntimeContext.snapshot) {
          __mainRuntimeContext.snapshot = { ...__mainRuntimeContext.snapshot, notice: __mainRuntimeContext.t("已复制 OpenAI 授权链接，可粘贴到无痕窗口登录") };
          __mainRuntimeContext.rerenderPreservingScroll();
        }
      } catch (err) {
        __mainRuntimeContext.cueStageError = String(err);
        __mainRuntimeContext.rerenderPreservingScroll();
      }
    });

    document.querySelector("#dot-toggle-paste-btn")?.addEventListener("click", () => {
      __mainRuntimeContext.dotShowManualPaste = !__mainRuntimeContext.dotShowManualPaste;
      __mainRuntimeContext.cueStageError = "";
      __mainRuntimeContext.rerenderPreservingScroll();
    });

    const dotCallbackInput = document.querySelector<HTMLTextAreaElement>("#dot-callback-input");
    dotCallbackInput?.addEventListener("input", () => {
      __mainRuntimeContext.dotCallbackDraft = dotCallbackInput.value;
      __mainRuntimeContext.cueStageError = "";
    });

    document.querySelector("#dot-complete-callback-btn")?.addEventListener("click", () => {
      const raw = __mainRuntimeContext.dotCallbackDraft.trim();
      if (!raw) {
        __mainRuntimeContext.cueStageError = __mainRuntimeContext.t("请先粘贴回调 URL 或 OpenAI Access Token");
        __mainRuntimeContext.rerenderPreservingScroll();
        return;
      }
      void runCueStageAction(async () => {
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("complete_dot_oauth_callback", {
          uuid: activeCueUuid,
          input: raw,
        });
        __mainRuntimeContext.dotCallbackDraft = "";
        __mainRuntimeContext.dotShowManualPaste = false;
      });
    });

    document.querySelector("#dot-logout-btn")?.addEventListener("click", () => {
      void runCueStageAction(async () => {
        __mainRuntimeContext.dotCallbackDraft = "";
        __mainRuntimeContext.dotShowManualPaste = false;
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("logout_dot_account", {
          uuid: activeCueUuid,
        });
      });
    });

    document.querySelector("#gemini-start-browser-login-btn")?.addEventListener("click", () => {
      void runCueStageAction(async () => {
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("start_gemini_browser_login", {
          uuid: activeCueUuid,
        });
      });
    });

    document.querySelector("#gemini-cancel-browser-login-btn")?.addEventListener("click", () => {
      void runCueStageAction(async () => {
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("cancel_gemini_browser_login", {
          uuid: activeCueUuid,
        });
      });
    });

    document.querySelector("#gemini-open-browser-btn")?.addEventListener("click", () => {
      void __mainRuntimeContext.invoke("open_external_url", { url: "https://gemini.google.com/app" }).catch((err) => {
        __mainRuntimeContext.cueStageError = String(err);
        __mainRuntimeContext.rerenderPreservingScroll();
      });
    });

    document.querySelector("#gemini-toggle-paste-btn")?.addEventListener("click", () => {
      __mainRuntimeContext.geminiShowCookiePaste = !__mainRuntimeContext.geminiShowCookiePaste;
      __mainRuntimeContext.cueStageError = "";
      __mainRuntimeContext.rerenderPreservingScroll();
    });

    const geminiCookieInput = document.querySelector<HTMLTextAreaElement>("#gemini-cookie-input");
    geminiCookieInput?.addEventListener("input", () => {
      __mainRuntimeContext.geminiCookieDraft = geminiCookieInput.value;
      __mainRuntimeContext.cueStageError = "";
    });

    document.querySelector("#gemini-import-cookie-btn")?.addEventListener("click", () => {
      const raw = __mainRuntimeContext.geminiCookieDraft.trim();
      if (!raw) {
        __mainRuntimeContext.cueStageError = __mainRuntimeContext.t("请先粘贴包含 __Secure-1PSID 的 Gemini Cookie");
        __mainRuntimeContext.rerenderPreservingScroll();
        return;
      }
      void runCueStageAction(async () => {
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("import_account_cookies", {
          providerId: "gemini",
          uuid: activeCueUuid,
          rawCookies: raw,
        });
        __mainRuntimeContext.geminiCookieDraft = "";
        __mainRuntimeContext.geminiShowCookiePaste = false;
      });
    });

    document.querySelector("#gemini-logout-btn")?.addEventListener("click", () => {
      void runCueStageAction(async () => {
        __mainRuntimeContext.geminiCookieDraft = "";
        __mainRuntimeContext.geminiShowCookiePaste = false;
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("clear_account_data", {
          providerId: "gemini",
          uuid: activeCueUuid,
        });
      });
    });

    const cueDirectInput = document.querySelector<HTMLTextAreaElement>("#cue-direct-input");
    const submitCueDirect = async () => {
      if (__mainRuntimeContext.cueDirectSending || document.querySelector("#cue-direct-stop-btn")) return;
      const baseText = (__mainRuntimeContext.cueDirectDrafts[activeDraftKey] ?? cueDirectInput?.value ?? "").trim();
      const files = __mainRuntimeContext.directAttachedFiles[activeDraftKey] ?? [];
      if (!baseText && files.length === 0) return;
      const uploadAllAsBinary = activeDirectPid === "muse";
      const textFiles = uploadAllAsBinary ? [] : files.filter((f) => !f.isBinary && f.textContent != null);
      const binFiles = uploadAllAsBinary
        ? files.filter((f) => f.dataBase64 != null || f.textContent != null || Boolean(f.localPath))
        : files.filter((f) => f.isBinary && (f.dataBase64 != null || Boolean(f.localPath)));
      const attachBlock = textFiles
        .map((f) => {
          const ext = f.name.includes(".") ? f.name.split(".").pop()?.toLowerCase() ?? "text" : "text";
          return `${__mainRuntimeContext.t("[附件: {0}]", f.name)}\n\`\`\`${ext}\n${(f.textContent ?? "").trimEnd()}\n\`\`\``;
        })
        .join("\n\n");
      const text = [baseText, attachBlock].filter(Boolean).join("\n\n");
      const uploadAttachments = await __mainRuntimeContext.buildUploadAttachmentsWithPdfText(binFiles);
      const directScrollKey = `direct:${activeDirectPid}:${activeCueUuid}`;
      __mainRuntimeContext.cueDirectSending = true;
      __mainRuntimeContext.cueStageError = "";
      __mainRuntimeContext.forceChatScrollBottomKeys.add(directScrollKey);
      __mainRuntimeContext.rerenderPreservingScroll();
      try {
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("send_direct_message", {
          providerId: activeDirectPid,
          uuid: activeCueUuid,
          content: text,
          attachments: uploadAttachments.length > 0 ? uploadAttachments : undefined,
        });
        __mainRuntimeContext.forceChatScrollBottomKeys.add(directScrollKey);
        __mainRuntimeContext.cueDirectDrafts[activeDraftKey] = "";
        __mainRuntimeContext.directAttachedFiles[activeDraftKey] = [];
      } catch (err) {
        __mainRuntimeContext.cueStageError = String(err);
      } finally {
        __mainRuntimeContext.cueDirectSending = false;
        __mainRuntimeContext.rerenderPreservingScroll();
      }
    };

    __mainRuntimeContext.autoResizeComposerTextarea(cueDirectInput);
    cueDirectInput?.addEventListener("input", () => {
      __mainRuntimeContext.cueDirectDrafts[activeDraftKey] = cueDirectInput.value;
      __mainRuntimeContext.autoResizeComposerTextarea(cueDirectInput);
    });
    const handleDirectPaste = (e: ClipboardEvent) => {
      const pasted = __mainRuntimeContext.extractClipboardFiles(e.clipboardData);
      if (pasted.length > 0) {
        e.preventDefault();
        void appendDirectFiles(pasted);
        return;
      }
      const plainText = e.clipboardData?.getData("text/plain") ?? "";
      if (!plainText && !__mainRuntimeContext.isMobilePlatform(state.platform)) {
        void tryPasteNativeClipboardImage(__mainRuntimeContext.directAttachedFiles, activeDraftKey, (msg) => {
          __mainRuntimeContext.cueStageError = msg;
        });
      }
    };
    const directStageEl = cueDirectInput?.closest<HTMLElement>(".cue-direct-stage") ?? null;
    __mainRuntimeContext.bindComposerDropZone(directStageEl, (files) => {
      void appendDirectFiles(files);
    });
    cueDirectInput?.addEventListener("paste", handleDirectPaste);
    if (cueDirectInput) {
      __mainRuntimeContext.activeComposerPasteHandler = handleDirectPaste;
    }
    const cueSlashCtrl = bindSlashTemplateMenu(
      cueDirectInput,
      document.querySelector<HTMLElement>("#direct-slash-menu"),
      (nextVal) => {
        __mainRuntimeContext.cueDirectDrafts[activeDraftKey] = nextVal;
        __mainRuntimeContext.autoResizeComposerTextarea(cueDirectInput);
      }
    );
    cueDirectInput?.addEventListener("keydown", (e) => {
      if (cueSlashCtrl.handleKeyDown(e)) {
        return;
      }
      if (e.key === "Enter" && !e.shiftKey && !__mainRuntimeContext.isImeComposingKeyEvent(e)) {
        e.preventDefault();
        void submitCueDirect();
      }
    });
    document.querySelector("#cue-direct-send-btn")?.addEventListener("click", () => {
      void submitCueDirect();
    });
    document.querySelector("#direct-topics-toggle-btn")?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      __mainRuntimeContext.directTopicsOpen = !__mainRuntimeContext.directTopicsOpen;
      __mainRuntimeContext.rerenderPreservingScroll();
    });
    document.querySelector("#direct-topics-close-btn")?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      __mainRuntimeContext.directTopicsOpen = false;
      __mainRuntimeContext.rerenderPreservingScroll();
    });
    document.querySelectorAll<HTMLElement>("[data-switch-topic-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const topicId = btn.dataset.switchTopicId;
        if (!topicId) return;
        __mainRuntimeContext.directTopicsOpen = false;
        void runCueStageAction(async () => {
          __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("switch_direct_chat_topic", {
            providerId: activeDirectPid,
            uuid: activeCueUuid,
            topicId,
          });
        });
      });
    });
    document.querySelectorAll<HTMLElement>("[data-delete-topic-id]").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const topicId = btn.dataset.deleteTopicId;
        if (!topicId) return;
        void runCueStageAction(async () => {
          __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("delete_direct_chat_topic", {
            providerId: activeDirectPid,
            uuid: activeCueUuid,
            topicId,
          });
          if (topicId === "__current__") {
            __mainRuntimeContext.directTopicsOpen = false;
          }
        });
      });
    });
    document.querySelector("#cue-direct-new-topic-btn")?.addEventListener("click", () => {
      __mainRuntimeContext.directTopicsOpen = false;
      void runCueStageAction(async () => {
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("clear_direct_chat", {
          providerId: activeDirectPid,
          uuid: activeCueUuid,
        });
      });
    });
  }

  __mainRuntimeContext.ensureXiaodouQrLifecycle(activeDirectTarget);

  const activeHarkUuid =
    provider.id === "hark" && state.activeAccount?.providerId === "hark"
      ? state.activeAccount.uuid
      : null;

  if (activeHarkUuid) {
    const runHarkStageAction = async (fn: () => Promise<void>) => {
      if (__mainRuntimeContext.harkStageBusy) return;
      __mainRuntimeContext.harkStageBusy = true;
      __mainRuntimeContext.harkStageError = "";
      __mainRuntimeContext.rerenderPreservingScroll();
      try {
        await fn();
      } catch (err) {
        __mainRuntimeContext.harkStageError = String(err);
      } finally {
        __mainRuntimeContext.harkStageBusy = false;
        __mainRuntimeContext.rerenderPreservingScroll();
      }
    };

    document.querySelector("#hark-reopen-browser-btn")?.addEventListener("click", () => {
      void runHarkStageAction(async () => {
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("reopen_hark_browser_login", {
          uuid: activeHarkUuid,
        });
      });
    });

    document.querySelector("#hark-cancel-waiting-btn")?.addEventListener("click", () => {
      void runHarkStageAction(async () => {
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("cancel_hark_browser_waiting", {
          uuid: activeHarkUuid,
        });
      });
    });
  }

  document.querySelector("#dismiss-notice-btn")?.addEventListener("click", () => {
    __mainRuntimeContext.dismissDesktopNoticeNow();
  });

  const topToastEl = document.querySelector("#wx-top-toast");
  if (topToastEl) {
    topToastEl.addEventListener("mouseenter", () => {
      __mainRuntimeContext.desktopNoticeHovering = true;
      __mainRuntimeContext.clearDesktopNoticeTimer();
    });
    topToastEl.addEventListener("mouseleave", () => {
      __mainRuntimeContext.desktopNoticeHovering = false;
      const cur = __mainRuntimeContext.snapshot?.notice?.trim();
      if (cur) {
        __mainRuntimeContext.scheduleDesktopNoticeDismiss(cur);
      }
    });
  }

  const toastEl = document.querySelector("#download-toast");
  if (toastEl) {
    toastEl.addEventListener("mouseenter", () => {
      __mainRuntimeContext.clearDownloadToastTimer();
    });
    toastEl.addEventListener("mouseleave", () => {
      __mainRuntimeContext.scheduleDownloadToastDismiss();
    });
  }
  document.querySelector<HTMLButtonElement>("#download-reveal-btn")?.addEventListener("click", async (ev) => {
    const rawId = (ev.currentTarget as HTMLButtonElement).dataset.downloadId;
    const downloadId = rawId ? Number(rawId) : NaN;
    if (!Number.isFinite(downloadId)) return;
    try {
      await __mainRuntimeContext.invoke<void>("reveal_downloaded_file", { downloadId });
    } catch (err) {
      if (__mainRuntimeContext.snapshot) {
        __mainRuntimeContext.snapshot = { ...__mainRuntimeContext.snapshot, notice: String(err) };
        __mainRuntimeContext.rerenderPreservingScroll();
      }
    }
  });
  document.querySelector("#download-close-btn")?.addEventListener("click", () => {
    __mainRuntimeContext.clearDownloadToastTimer();
    __mainRuntimeContext.downloadToast = null;
    __mainRuntimeContext.rerenderPreservingScroll();
  });

  document.querySelector("#check-update-btn")?.addEventListener("click", async () => {
    if (__mainRuntimeContext.modal.kind !== "none") return;
    await __mainRuntimeContext.setModal({ kind: "update" });
    const stale =
      !__mainRuntimeContext.updateState.result ||
      (!__mainRuntimeContext.updateState.result.hasUpdate && Date.now() - __mainRuntimeContext.updateState.lastCheckedAt > 5 * 60 * 1000);
    if (stale && !__mainRuntimeContext.updateState.checking && !__mainRuntimeContext.updateState.installing) {
      await __mainRuntimeContext.runCheckForUpdates(false);
    }
  });

  document.querySelector("#update-recheck-btn")?.addEventListener("click", async () => {
    await __mainRuntimeContext.runCheckForUpdates(false);
  });

  document.querySelector("#update-install-btn")?.addEventListener("click", async () => {
    await __mainRuntimeContext.runDownloadAndInstall();
  });

  document.querySelector("#update-open-page-btn")?.addEventListener("click", async () => {
    const pageUrl = __mainRuntimeContext.updateState.result?.releasePageUrl;
    if (!pageUrl) return;
    try {
      await __mainRuntimeContext.invoke("open_external_url", { url: pageUrl });
    } catch (err) {
      __mainRuntimeContext.updateState.error = String(err);
      __mainRuntimeContext.rerenderPreservingScroll();
    }
  });

  document.querySelectorAll<HTMLElement>("[data-resolve-uuid]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const uuid = btn.dataset.resolveUuid;
      const keepProviderId = btn.dataset.resolveProvider;
      if (uuid && keepProviderId) {
        await __mainRuntimeContext.callCommand("resolve_uuid_conflict", { keepProviderId, uuid });
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-copy-cookie-uuid]").forEach((button) => {
    let feedbackTimer: number | undefined;
    button.addEventListener("click", async (event) => {
      event.stopPropagation();
      const uuid = button.dataset.copyCookieUuid;
      if (!uuid) return;
      const targetPid = __mainRuntimeContext.resolveElementProviderId(button, provider.id);
      const copyKey = `${targetPid}:${uuid}`;
      if (__mainRuntimeContext.copyingCookies.has(copyKey)) return;
      __mainRuntimeContext.copyingCookies.add(copyKey);
      window.clearTimeout(feedbackTimer);
      const isIconBtn = button.classList.contains("copy-cookie-btn");
      const defaultText = button.dataset.origLabel ?? (button.textContent?.trim() || __mainRuntimeContext.t("复制 Cookie"));
      if (!isIconBtn && !button.dataset.origLabel) {
        button.dataset.origLabel = defaultText;
      }
      button.classList.remove("copied");
      button.dataset.copyLabel = __mainRuntimeContext.t("复制中…");
      if (!isIconBtn) button.textContent = __mainRuntimeContext.t("复制中…");
      try {
        await __mainRuntimeContext.invoke<void>("copy_account_cookie", { providerId: targetPid, uuid });
        button.dataset.copyLabel = __mainRuntimeContext.t("已复制 Cookie");
        if (!isIconBtn) button.textContent = __mainRuntimeContext.t("已复制 Cookie");
        button.classList.add("copied");
        feedbackTimer = window.setTimeout(() => {
          button.classList.remove("copied");
          button.dataset.copyLabel = __mainRuntimeContext.t("复制 Cookie");
          if (!isIconBtn) button.textContent = defaultText;
        }, 1800);
      } catch (err) {
        button.dataset.copyLabel = __mainRuntimeContext.t("复制 Cookie");
        if (!isIconBtn) button.textContent = defaultText;
        if (__mainRuntimeContext.snapshot) {
          __mainRuntimeContext.snapshot = { ...__mainRuntimeContext.snapshot, notice: String(err) };
          __mainRuntimeContext.rerenderPreservingScroll();
        }
      } finally {
        __mainRuntimeContext.copyingCookies.delete(copyKey);
      }
    });
  });

  document.querySelectorAll<HTMLElement>("[data-reload-uuid]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const uuid = btn.dataset.reloadUuid;
      if (!uuid) return;
      const targetPid = __mainRuntimeContext.resolveElementProviderId(btn, provider.id);
      const isActive =
        __mainRuntimeContext.snapshot?.activeAccount?.providerId === targetPid &&
        __mainRuntimeContext.snapshot?.activeAccount?.uuid === uuid;
      const optimistic = isActive ? { providerId: targetPid, uuid } : null;
      await __mainRuntimeContext.callCommand("reload_account", { providerId: targetPid, uuid }, optimistic);
    });
  });

  document.querySelectorAll<HTMLElement>("[data-relogin-uuid]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const uuid = btn.dataset.reloginUuid;
      if (!uuid) return;
      const targetPid = __mainRuntimeContext.resolveElementProviderId(btn, provider.id);
      await __mainRuntimeContext.callCommand(
        "clear_account_data",
        { providerId: targetPid, uuid },
        { providerId: targetPid, uuid }
      );
    });
  });

  document.querySelectorAll<HTMLElement>("[data-rename-uuid]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const uuid = btn.dataset.renameUuid;
      const targetPid = __mainRuntimeContext.resolveElementProviderId(btn, provider.id);
      const acc = state.accounts.find((a) => a.providerId === targetPid && a.uuid === uuid);
      if (acc) {
        await __mainRuntimeContext.setModal({
          kind: "rename",
          account: acc,
          draft: acc.autoAlias ? "" : acc.alias,
          proxyDraft: acc.proxyUrl ?? "",
          proxyViaRelayDraft: Boolean(acc.proxyViaRelay),
          proxyPoolIdDraft: acc.proxyPoolId ?? "",
          proxyPoolNodeIdDraft: acc.proxyPoolNodeId ?? "",
          timezoneDraft: acc.timezone ?? "",
          cookieDraft: "",
          lightweightChat: Boolean(acc.lightweightChat),
        });
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-toggle-lightweight-uuid]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const uuid = btn.dataset.toggleLightweightUuid;
      if (!uuid) return;
      const targetPid = __mainRuntimeContext.resolveElementProviderId(btn, provider.id);
      const enabled = btn.dataset.lightweightEnabled !== "1";
      __mainRuntimeContext.cueStageError = "";
      await __mainRuntimeContext.callCommand("set_account_lightweight_chat", {
        providerId: targetPid,
        uuid,
        enabled,
      });
    });
  });

  document.querySelectorAll<HTMLElement>("[data-remove-uuid]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const uuid = btn.dataset.removeUuid;
      const targetPid = __mainRuntimeContext.resolveElementProviderId(btn, provider.id);
      const acc = state.accounts.find((a) => a.providerId === targetPid && a.uuid === uuid);
      if (acc) {
        await __mainRuntimeContext.setModal({ kind: "remove", account: acc });
      }
    });
  });

  document.querySelectorAll<HTMLElement>(".row-ops").forEach((ops) => {
    ops.addEventListener("click", (ev) => {
      ev.stopPropagation();
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-move-provider-id]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      if (__mainRuntimeContext.modal.kind !== "none" || state.conflicts.length > 0) return;
      const pid = btn.dataset.moveProviderId;
      const dir = btn.dataset.moveDir;
      if (!pid || (dir !== "up" && dir !== "down")) return;
      const enabledIds = state.providers.filter((p) => p.enabled).map((p) => p.id);
      const disabledIds = state.providers.filter((p) => !p.enabled).map((p) => p.id);
      const idx = enabledIds.indexOf(pid as ProviderId);
      if (idx === -1) return;
      const targetIdx = dir === "up" ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= enabledIds.length) return;
      [enabledIds[idx], enabledIds[targetIdx]] = [enabledIds[targetIdx], enabledIds[idx]];
      await __mainRuntimeContext.callCommand("reorder_providers", {
        orderedProviderIds: [...enabledIds, ...disabledIds],
      });
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-move-group-id]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      if (__mainRuntimeContext.modal.kind !== "none" || state.conflicts.length > 0) return;
      const gid = btn.dataset.moveGroupId;
      const dir = btn.dataset.moveDir;
      if (!gid || (dir !== "up" && dir !== "down")) return;
      const ordered = state.groupChats.map((g) => g.id);
      const idx = ordered.indexOf(gid);
      if (idx === -1) return;
      const targetIdx = dir === "up" ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= ordered.length) return;
      [ordered[idx], ordered[targetIdx]] = [ordered[targetIdx], ordered[idx]];
      await __mainRuntimeContext.callCommand("reorder_group_chats", {
        orderedGroupIds: ordered,
      });
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-move-uuid]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      if (__mainRuntimeContext.modal.kind !== "none" || state.conflicts.length > 0) return;
      const uuid = btn.dataset.moveUuid;
      const dir = btn.dataset.moveDir;
      if (!uuid || (dir !== "up" && dir !== "down")) return;
      const targetPid = __mainRuntimeContext.resolveElementProviderId(btn, provider.id);
      const ordered = state.accounts
        .filter((a) => a.providerId === targetPid)
        .map((a) => a.uuid);
      const idx = ordered.indexOf(uuid);
      if (idx === -1) return;
      const targetIdx = dir === "up" ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= ordered.length) return;
      [ordered[idx], ordered[targetIdx]] = [ordered[targetIdx], ordered[idx]];
      await __mainRuntimeContext.callCommand("reorder_accounts", {
        providerId: targetPid,
        orderedUuids: ordered,
      });
    });
  });

  document.querySelectorAll<HTMLElement>("[data-switch-uuid]").forEach((row) => {
    row.addEventListener("dragstart", (ev) => {
      if (row.classList.contains("wx-chat-row")) return;
      if (
        row.getAttribute("draggable") !== "true" ||
        __mainRuntimeContext.isMobilePlatform(state.platform) ||
        __mainRuntimeContext.modal.kind !== "none" ||
        state.conflicts.length > 0 ||
        __mainRuntimeContext.busy
      ) {
        ev.preventDefault();
        return;
      }
      const uuid = row.dataset.switchUuid;
      if (!uuid) {
        ev.preventDefault();
        return;
      }
      __mainRuntimeContext.draggingAccountUuid = uuid;
      __mainRuntimeContext.draggingAccountProviderId = __mainRuntimeContext.resolveElementProviderId(row, provider.id);
      if (ev.dataTransfer) {
        ev.dataTransfer.effectAllowed = "move";
        ev.dataTransfer.setData("text/plain", uuid);
      }
      requestAnimationFrame(() => row.classList.add("dragging"));
    });

    row.addEventListener("dragover", (ev) => {
      if (row.classList.contains("wx-chat-row")) return;
      if (!__mainRuntimeContext.draggingAccountUuid || !__mainRuntimeContext.draggingAccountProviderId) return;
      const targetUuid = row.dataset.switchUuid;
      const targetPid = __mainRuntimeContext.resolveElementProviderId(row, provider.id);
      if (!targetUuid || targetUuid === __mainRuntimeContext.draggingAccountUuid || targetPid !== __mainRuntimeContext.draggingAccountProviderId) return;
      ev.preventDefault();
      if (ev.dataTransfer) {
        ev.dataTransfer.dropEffect = "move";
      }
      const rect = row.getBoundingClientRect();
      const insertBefore = ev.clientY < rect.top + rect.height / 2;
      row.classList.toggle("drag-over-top", insertBefore);
      row.classList.toggle("drag-over-bottom", !insertBefore);
    });

    row.addEventListener("dragleave", (ev) => {
      if (row.contains(ev.relatedTarget as Node | null)) return;
      row.classList.remove("drag-over-top", "drag-over-bottom");
    });

    row.addEventListener("drop", async (ev) => {
      if (!__mainRuntimeContext.draggingAccountUuid || !__mainRuntimeContext.draggingAccountProviderId) return;
      ev.preventDefault();
      ev.stopPropagation();
      const srcUuid = __mainRuntimeContext.draggingAccountUuid;
      const targetPid = __mainRuntimeContext.draggingAccountProviderId;
      const targetUuid = row.dataset.switchUuid;
      const rowPid = __mainRuntimeContext.resolveElementProviderId(row, provider.id);
      const insertBefore = row.classList.contains("drag-over-top");
      row.classList.remove("drag-over-top", "drag-over-bottom");
      if (!targetUuid || targetUuid === srcUuid || rowPid !== targetPid) return;
      const ordered = state.accounts
        .filter((a) => a.providerId === targetPid)
        .map((a) => a.uuid);
      const fromIdx = ordered.indexOf(srcUuid);
      if (fromIdx === -1) return;
      ordered.splice(fromIdx, 1);
      const toIdx = ordered.indexOf(targetUuid);
      if (toIdx === -1) return;
      ordered.splice(insertBefore ? toIdx : toIdx + 1, 0, srcUuid);
      __mainRuntimeContext.draggingAccountUuid = null;
      __mainRuntimeContext.draggingAccountProviderId = null;
      await __mainRuntimeContext.callCommand("reorder_accounts", {
        providerId: targetPid,
        orderedUuids: ordered,
      });
    });

    row.addEventListener("dragend", () => {
      __mainRuntimeContext.draggingAccountUuid = null;
      __mainRuntimeContext.draggingAccountProviderId = null;
      document
        .querySelectorAll<HTMLElement>(".account-row.dragging, .account-row.drag-over-top, .account-row.drag-over-bottom")
        .forEach((el) => {
          el.classList.remove("dragging", "drag-over-top", "drag-over-bottom");
        });
    });

    row.addEventListener("mouseenter", () => {
      __mainRuntimeContext.clearHoverPrewarmTimer();
      if (__mainRuntimeContext.isMobilePlatform(state.platform) || __mainRuntimeContext.modal.kind !== "none" || __mainRuntimeContext.busy) return;
      const uuid = row.dataset.switchUuid;
      if (!uuid) return;
      const targetPid = __mainRuntimeContext.resolveElementProviderId(row, provider.id);
      if (
        targetPid === "cue" ||
        targetPid === "xiaodou" ||
        targetPid === "dot" ||
        targetPid === "api" ||
        targetPid === "cli"
      ) {
        return;
      }
      const acc = state.accounts.find((a) => a.providerId === targetPid && a.uuid === uuid);
      if (!acc || acc.lightweightChat) return;
      const isActive =
        state.activeAccount?.providerId === targetPid && state.activeAccount?.uuid === uuid;
      const isWarm = state.warmAccounts.some(
        (w) => w.providerId === targetPid && w.uuid === uuid
      );
      if (isActive || isWarm) return;
      __mainRuntimeContext.hoverPrewarmTimer = window.setTimeout(() => {
        __mainRuntimeContext.hoverPrewarmTimer = null;
        void __mainRuntimeContext.invoke("prewarm_account", { providerId: targetPid, uuid }).catch(() => {});
      }, 260);
    });

    row.addEventListener("mouseleave", __mainRuntimeContext.clearHoverPrewarmTimer);
    row.addEventListener("mousedown", __mainRuntimeContext.clearHoverPrewarmTimer);

    row.addEventListener("click", async (ev) => {
      if (
        (ev.target as HTMLElement | null)?.closest(".reorder-stack, .mob-drag-handle, [data-desktop-pin-id]") ||
        Date.now() < __mainRuntimeContext.suppressMobileRowClickUntilMs
      ) {
        return;
      }
      __mainRuntimeContext.clearHoverPrewarmTimer();
      const uuid = row.dataset.switchUuid;
      if (!uuid) return;
      const targetPid = __mainRuntimeContext.resolveElementProviderId(row, provider.id);
      await openAccountSession(targetPid, uuid);
    });
  });

  if (__mainRuntimeContext.isMobilePlatform(state.platform) && __mainRuntimeContext.modal.kind === "none" && state.conflicts.length === 0) {
    document.querySelectorAll<HTMLButtonElement>(".mob-drag-handle").forEach((handle) => {
      let pressTimer: number | null = null;
      let startX = 0;
      let startY = 0;
      let dragActive = false;
      let dragCancelled = false;
      let dragRow: HTMLElement | null = null;
      let dragParent: HTMLElement | null = null;
      let dragPid: ProviderId | null = null;
      let dragChatId: string | null = null;
      let dragChatPinned = false;
      let dragOrigVisibleIds: string[] = [];

      const clearPressTimer = () => {
        if (pressTimer !== null) {
          window.clearTimeout(pressTimer);
          pressTimer = null;
        }
      };

      const finishDrag = async (commit: boolean) => {
        clearPressTimer();
        if (!dragActive || !dragRow || !dragParent || (!dragPid && !dragChatId)) {
          dragActive = false;
          return;
        }
        dragActive = false;
        dragRow.classList.remove("mob-dragging");
        dragParent.classList.remove("mob-drag-active");
        __mainRuntimeContext.suppressMobileRowClickUntilMs = Date.now() + 350;

        if (dragChatId) {
          const allVisible = Array.from(dragParent.children)
            .filter((el): el is HTMLElement => el instanceof HTMLElement && Boolean(el.dataset.chatEntryId))
            .map((el) => el.dataset.chatEntryId || "")
            .filter(Boolean);
          const origVisible = dragOrigVisibleIds;
          dragRow = null;
          dragParent = null;
          dragChatId = null;
          dragOrigVisibleIds = [];
          if (
            commit &&
            allVisible.length === origVisible.length &&
            allVisible.some((id, i) => id !== origVisible[i])
          ) {
            __mainRuntimeContext.applyChatOrderReorder(origVisible, allVisible);
            __mainRuntimeContext.rerenderPreservingScroll();
          } else {
            __mainRuntimeContext.rerenderPreservingScroll();
          }
          return;
        }

        const pid = dragPid!;
        const siblings = Array.from(dragParent.children).filter(
          (el): el is HTMLElement =>
            el instanceof HTMLElement &&
            el.dataset.providerId === pid &&
            Boolean(el.dataset.switchUuid)
        );
        const orderedUuids = siblings
          .map((el) => el.dataset.switchUuid || "")
          .filter(Boolean);
        const origUuids = state.accounts
          .filter((a) => a.providerId === pid)
          .map((a) => a.uuid);
        dragRow = null;
        dragParent = null;
        dragPid = null;
        if (
          commit &&
          orderedUuids.length === origUuids.length &&
          orderedUuids.some((u, i) => u !== origUuids[i])
        ) {
          await __mainRuntimeContext.callCommand("reorder_accounts", {
            providerId: pid,
            orderedUuids,
          });
        }
      };

      handle.addEventListener("click", (ev) => {
        ev.stopPropagation();
        ev.preventDefault();
      });

      handle.addEventListener(
        "touchstart",
        (ev) => {
          if (ev.touches.length !== 1 || __mainRuntimeContext.busy) return;
          ev.stopPropagation();
          const chatId = handle.dataset.mobChatDragId;
          if (chatId) {
            const row = handle.closest<HTMLElement>("[data-chat-entry-id]");
            const parent = row?.parentElement;
            if (!row || !parent) return;
            dragRow = row;
            dragParent = parent;
            dragPid = null;
            dragChatId = chatId;
            dragChatPinned = handle.dataset.mobChatPinned === "1";
            dragOrigVisibleIds = Array.from(parent.children)
              .filter((el): el is HTMLElement => el instanceof HTMLElement && Boolean(el.dataset.chatEntryId))
              .map((el) => el.dataset.chatEntryId || "")
              .filter(Boolean);
          } else {
            const row = handle.closest<HTMLElement>("[data-switch-uuid]");
            const parent = row?.parentElement;
            const pid = handle.dataset.mobDragProvider as ProviderId | undefined;
            if (!row || !parent || !pid) return;
            dragRow = row;
            dragParent = parent;
            dragPid = pid;
            dragChatId = null;
            dragOrigVisibleIds = [];
          }
          dragActive = false;
          dragCancelled = false;
          startX = ev.touches[0].clientX;
          startY = ev.touches[0].clientY;
          clearPressTimer();
          pressTimer = window.setTimeout(() => {
            pressTimer = null;
            if (dragCancelled || !dragRow || !dragParent) return;
            dragActive = true;
            dragRow.classList.add("mob-dragging");
            dragParent.classList.add("mob-drag-active");
            try {
              navigator.vibrate?.(15);
            } catch {}
          }, 350);
        },
        { passive: true }
      );

      handle.addEventListener(
        "touchmove",
        (ev) => {
          if (ev.touches.length !== 1) return;
          const touch = ev.touches[0];
          if (!dragActive) {
            if (Math.hypot(touch.clientX - startX, touch.clientY - startY) > 8) {
              dragCancelled = true;
              clearPressTimer();
            }
            return;
          }
          ev.preventDefault();
          ev.stopPropagation();
          if (!dragRow || !dragParent || (!dragPid && !dragChatId)) return;
          const siblings = dragChatId
            ? Array.from(dragParent.children).filter(
                (el): el is HTMLElement =>
                  el instanceof HTMLElement &&
                  Boolean(el.dataset.chatEntryId) &&
                  (el.dataset.chatPinned === "1") === dragChatPinned
              )
            : Array.from(dragParent.children).filter(
                (el): el is HTMLElement =>
                  el instanceof HTMLElement &&
                  el.dataset.providerId === dragPid &&
                  Boolean(el.dataset.switchUuid)
              );
          const dragIdx = siblings.indexOf(dragRow);
          if (dragIdx === -1) return;
          const y = touch.clientY;
          for (let i = 0; i < siblings.length; i++) {
            const sib = siblings[i];
            if (sib === dragRow) continue;
            const rect = sib.getBoundingClientRect();
            const mid = rect.top + rect.height / 2;
            if (i < dragIdx && y < mid) {
              dragParent.insertBefore(dragRow, sib);
              break;
            }
            if (i > dragIdx && y > mid) {
              dragParent.insertBefore(dragRow, sib.nextElementSibling);
              break;
            }
          }
        },
        { passive: false }
      );

      handle.addEventListener("touchend", (ev) => {
        if (dragActive) {
          ev.stopPropagation();
          ev.preventDefault();
        }
        void finishDrag(true);
      });

      handle.addEventListener("touchcancel", () => {
        dragCancelled = true;
        void finishDrag(false);
      });
    });
  }

  document.querySelectorAll<HTMLButtonElement>("[data-shortcut-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "settings" || __mainRuntimeContext.modal.saving) return;
      __mainRuntimeContext.modal.globalShortcut = btn.dataset.shortcutPreset ?? "";
      __mainRuntimeContext.modal.error = undefined;
      __mainRuntimeContext.render();
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-timezone-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if ((__mainRuntimeContext.modal.kind !== "add" && __mainRuntimeContext.modal.kind !== "rename") || __mainRuntimeContext.modal.saving) return;
      __mainRuntimeContext.modal.timezoneDraft = btn.dataset.timezonePreset ?? "";
      __mainRuntimeContext.modal.error = undefined;
      __mainRuntimeContext.render();
    });
  });

  document.querySelector<HTMLSelectElement>("#modal-proxy-pool-select")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "add" && __mainRuntimeContext.modal.kind !== "rename") return;
    __mainRuntimeContext.modal.proxyPoolIdDraft = (ev.currentTarget as HTMLSelectElement).value;
    __mainRuntimeContext.modal.proxyPoolNodeIdDraft = "";
    __mainRuntimeContext.modal.proxyTestResult = null;
    __mainRuntimeContext.modal.error = undefined;
    __mainRuntimeContext.render();
  });

  document.querySelector<HTMLSelectElement>("#modal-proxy-pool-node-select")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "add" && __mainRuntimeContext.modal.kind !== "rename") return;
    __mainRuntimeContext.modal.proxyPoolNodeIdDraft = (ev.currentTarget as HTMLSelectElement).value;
    __mainRuntimeContext.modal.proxyTestResult = null;
    __mainRuntimeContext.modal.error = undefined;
    __mainRuntimeContext.render();
  });

  document.querySelector<HTMLInputElement>("#modal-proxy-via-relay-toggle")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "add" && __mainRuntimeContext.modal.kind !== "rename") return;
    __mainRuntimeContext.modal.proxyViaRelayDraft = (ev.currentTarget as HTMLInputElement).checked;
    __mainRuntimeContext.modal.proxyTestResult = null;
    __mainRuntimeContext.modal.error = undefined;
    __mainRuntimeContext.render();
  });

  document.querySelector("#proxy-rotate-session-btn")?.addEventListener("click", async () => {
    const currentModal = __mainRuntimeContext.modal;
    if (currentModal.kind !== "rename" || currentModal.saving || currentModal.proxyTesting || currentModal.proxyRotating) {
      return;
    }
    currentModal.proxyRotating = true;
    currentModal.proxyTestResult = null;
    currentModal.error = undefined;
    __mainRuntimeContext.render();
    try {
      const nextState = await __mainRuntimeContext.invoke<ManagerSnapshot>("rotate_account_proxy_session", {
        providerId: currentModal.account.providerId,
        uuid: currentModal.account.uuid,
      });
      __mainRuntimeContext.snapshot = nextState;
      __mainRuntimeContext.syncViewModeFromSnapshot(__mainRuntimeContext.snapshot);
      if (__mainRuntimeContext.modal === currentModal) {
        currentModal.proxyTestResult = {
          ok: true,
          latencyMs: 0,
          statusCode: null,
          targetHost: "",
          usedProxy: true,
          message: __mainRuntimeContext.t("已为当前账号分配新会话标识，可点击「测速查IP」验证新出口"),
        };
      }
    } catch (err) {
      if (__mainRuntimeContext.modal === currentModal) {
        currentModal.error = String(err);
      }
    } finally {
      currentModal.proxyRotating = false;
      if (__mainRuntimeContext.modal === currentModal) {
        __mainRuntimeContext.render();
      }
    }
  });

  document.querySelector("#proxy-test-btn")?.addEventListener("click", async () => {
    const currentModal = __mainRuntimeContext.modal;
    if (currentModal.kind !== "add" && currentModal.kind !== "rename") return;
    if (currentModal.saving || currentModal.proxyTesting) return;
    const pid =
      currentModal.kind === "add" ? currentModal.providerId : currentModal.account.providerId;
    currentModal.proxyTesting = true;
    currentModal.proxyTestResult = null;
    currentModal.error = undefined;
    __mainRuntimeContext.render();
    try {
      const res = await __mainRuntimeContext.invoke<ProxyTestResult>("test_account_proxy", {
        providerId: pid,
        proxyUrl: currentModal.proxyDraft.trim(),
        accountUuid: currentModal.kind === "rename" ? currentModal.account.uuid : null,
        proxyPoolId: currentModal.proxyPoolIdDraft.trim() || null,
        proxyPoolNodeId: currentModal.proxyPoolNodeIdDraft.trim() || null,
        proxyViaRelay: Boolean(currentModal.proxyViaRelayDraft),
      });
      if (__mainRuntimeContext.modal === currentModal) {
        currentModal.proxyTestResult = res;
      }
    } catch (err) {
      if (__mainRuntimeContext.modal === currentModal) {
        currentModal.error = String(err);
      }
    } finally {
      currentModal.proxyTesting = false;
      if (__mainRuntimeContext.modal === currentModal) {
        __mainRuntimeContext.render();
      }
    }
  });

  document.querySelector("#modal-clear-data-btn")?.addEventListener("click", async () => {
    const currentModal = __mainRuntimeContext.modal;
    if (currentModal.kind !== "rename" || currentModal.saving) return;
    if (!currentModal.confirmClear) {
      currentModal.confirmClear = true;
      __mainRuntimeContext.render();
      return;
    }
    currentModal.error = undefined;
    currentModal.saving = true;
    __mainRuntimeContext.render();
    let cleared = false;
    try {
      cleared = await __mainRuntimeContext.callCommand("clear_account_data", {
        providerId: currentModal.account.providerId,
        uuid: currentModal.account.uuid,
      });
    } finally {
      currentModal.saving = false;
      if (__mainRuntimeContext.modal === currentModal && !cleared) {
        currentModal.confirmClear = false;
        __mainRuntimeContext.render();
      }
    }
    if (cleared && __mainRuntimeContext.modal === currentModal) {
      await __mainRuntimeContext.setModal({ kind: "none" });
    }
  });

  document.querySelector<HTMLInputElement>("#modal-tray-checkbox")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind === "settings") {
      __mainRuntimeContext.modal.minimizeToTray = (ev.currentTarget as HTMLInputElement).checked;
    }
  });

  document.querySelector<HTMLInputElement>("#modal-prevent-sleep-checkbox")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind === "settings") {
      __mainRuntimeContext.modal.preventSleep = (ev.currentTarget as HTMLInputElement).checked;
    }
  });

  document.querySelector<HTMLInputElement>("#modal-telemetry-enabled-checkbox")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind === "settings") {
      __mainRuntimeContext.modal.telemetryEnabled = (ev.currentTarget as HTMLInputElement).checked;
    }
  });

  document.querySelector<HTMLInputElement>("#modal-diag-summary-input")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind === "settings") {
      __mainRuntimeContext.modal.diagSummary = (ev.currentTarget as HTMLInputElement).value;
    }
  });

  document.querySelector("#modal-diag-preview-btn")?.addEventListener("click", async () => {
    if (__mainRuntimeContext.modal.kind !== "settings" || __mainRuntimeContext.modal.saving || __mainRuntimeContext.modal.diagBusy) return;
    __mainRuntimeContext.modal.diagBusy = true;
    __mainRuntimeContext.modal.diagError = null;
    __mainRuntimeContext.render();
    try {
      const preview = await __mainRuntimeContext.invoke<DiagnosticPreview>("build_diagnostic_preview");
      if (__mainRuntimeContext.modal.kind === "settings") {
        __mainRuntimeContext.modal.diagPreview = preview;
      }
    } catch (err) {
      if (__mainRuntimeContext.modal.kind === "settings") {
        __mainRuntimeContext.modal.diagError = String(err);
      }
    } finally {
      if (__mainRuntimeContext.modal.kind === "settings") {
        __mainRuntimeContext.modal.diagBusy = false;
        __mainRuntimeContext.render();
      }
    }
  });

  document.querySelector("#modal-diag-submit-btn")?.addEventListener("click", async () => {
    if (__mainRuntimeContext.modal.kind !== "settings" || __mainRuntimeContext.modal.saving || __mainRuntimeContext.modal.diagBusy) return;
    const summaryText = __mainRuntimeContext.modal.diagSummary.trim();
    __mainRuntimeContext.modal.diagBusy = true;
    __mainRuntimeContext.modal.diagError = null;
    __mainRuntimeContext.render();
    try {
      const res = await __mainRuntimeContext.invoke<DiagnosticSubmitResult>("submit_diagnostic_report", {
        summary: summaryText ? summaryText : null,
      });
      if (__mainRuntimeContext.modal.kind === "settings") {
        __mainRuntimeContext.modal.diagResult = res;
      }
    } catch (err) {
      if (__mainRuntimeContext.modal.kind === "settings") {
        __mainRuntimeContext.modal.diagError = String(err);
      }
    } finally {
      if (__mainRuntimeContext.modal.kind === "settings") {
        __mainRuntimeContext.modal.diagBusy = false;
        __mainRuntimeContext.render();
      }
    }
  });

  document.querySelector("#modal-diag-export-btn")?.addEventListener("click", async () => {
    if (__mainRuntimeContext.modal.kind !== "settings" || __mainRuntimeContext.modal.saving || __mainRuntimeContext.modal.diagBusy) return;
    const summaryText = __mainRuntimeContext.modal.diagSummary.trim();
    __mainRuntimeContext.modal.diagBusy = true;
    __mainRuntimeContext.modal.diagError = null;
    __mainRuntimeContext.render();
    try {
      const res = await __mainRuntimeContext.invoke<DiagnosticSubmitResult>("export_diagnostic_bundle", {
        summary: summaryText ? summaryText : null,
      });
      if (__mainRuntimeContext.modal.kind === "settings") {
        __mainRuntimeContext.modal.diagResult = res;
      }
    } catch (err) {
      if (__mainRuntimeContext.modal.kind === "settings") {
        __mainRuntimeContext.modal.diagError = String(err);
      }
    } finally {
      if (__mainRuntimeContext.modal.kind === "settings") {
        __mainRuntimeContext.modal.diagBusy = false;
        __mainRuntimeContext.render();
      }
    }
  });

  document.querySelector("#modal-diag-copy-id-btn")?.addEventListener("click", async () => {
    if (__mainRuntimeContext.modal.kind !== "settings" || !__mainRuntimeContext.modal.diagResult?.reportId) return;
    try {
      await navigator.clipboard.writeText(__mainRuntimeContext.modal.diagResult.reportId);
      if (__mainRuntimeContext.snapshot) {
        __mainRuntimeContext.snapshot.notice = `${__mainRuntimeContext.t("已复制工单号")}: ${__mainRuntimeContext.modal.diagResult.reportId}`;
        __mainRuntimeContext.render();
      }
    } catch {
    }
  });

  document.querySelector<HTMLInputElement>("#modal-auto-approve-checkbox")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind === "settings") {
      __mainRuntimeContext.modal.autoApprove = (ev.currentTarget as HTMLInputElement).checked;
    }
  });
  document.querySelector<HTMLSelectElement>("#modal-broadcast-channel")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "settings") return;
    const val = (ev.currentTarget as HTMLSelectElement).value;
    __mainRuntimeContext.modal.broadcastChannel = val;
    __mainRuntimeContext.modal.broadcastProgress = null;
    try {
      localStorage.setItem(__mainRuntimeContext.BROADCAST_CHANNEL_STORAGE_KEY, val);
    } catch {}
    __mainRuntimeContext.render();
  });
  document.querySelector<HTMLTextAreaElement>("#modal-broadcast-prompt")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "settings") return;
    const val = (ev.currentTarget as HTMLTextAreaElement).value;
    __mainRuntimeContext.modal.broadcastPrompt = val;
    try {
      localStorage.setItem(__mainRuntimeContext.BROADCAST_PROMPT_STORAGE_KEY, val);
    } catch {}
  });
  document.querySelector<HTMLButtonElement>("#modal-broadcast-reset-btn")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "settings" || __mainRuntimeContext.modal.broadcastSending) return;
    __mainRuntimeContext.modal.broadcastPrompt = __mainRuntimeContext.BROADCAST_DEFAULT_PROMPT;
    try {
      localStorage.setItem(__mainRuntimeContext.BROADCAST_PROMPT_STORAGE_KEY, __mainRuntimeContext.BROADCAST_DEFAULT_PROMPT);
    } catch {}
    __mainRuntimeContext.render();
  });
  document.querySelector<HTMLButtonElement>("#modal-broadcast-send-btn")?.addEventListener("click", async () => {
    const currentModal = __mainRuntimeContext.modal;
    if (currentModal.kind !== "settings" || currentModal.broadcastSending || !__mainRuntimeContext.snapshot) return;
    const available = __mainRuntimeContext.BROADCAST_PROTOCOL_PROVIDERS.map((pid) => ({
      providerId: pid,
      accounts: __mainRuntimeContext.snapshot!.accounts.filter((a) => a.providerId === pid && a.authState === "authenticated"),
    })).filter((item) => item.accounts.length > 0);
    if (available.length === 0) return;
    const validVals = new Set<string>([
      ...(available.length >= 2 ? ["all"] : []),
      ...available.map((item) => item.providerId),
    ]);
    const channel = validVals.has(currentModal.broadcastChannel)
      ? currentModal.broadcastChannel
      : available.length >= 2
      ? "all"
      : available[0].providerId;
    const targets =
      channel === "all"
        ? available.flatMap((item) => item.accounts)
        : available.find((item) => item.providerId === channel)?.accounts ?? [];
    if (targets.length === 0) return;
    const content = currentModal.broadcastPrompt.trim() || __mainRuntimeContext.BROADCAST_DEFAULT_PROMPT;
    const progress = { total: targets.length, done: 0, succeeded: 0, failed: 0, errors: [] as string[] };
    currentModal.broadcastSending = true;
    currentModal.broadcastProgress = progress;
    __mainRuntimeContext.render();
    try {
      for (const acc of targets) {
        try {
          const nextSnap = await __mainRuntimeContext.invoke<ManagerSnapshot>("send_direct_message", {
            providerId: acc.providerId,
            uuid: acc.uuid,
            content,
          });
          __mainRuntimeContext.snapshot = nextSnap;
          progress.succeeded += 1;
        } catch (err) {
          progress.failed += 1;
          progress.errors.push(`${acc.alias || acc.uuid}: ${String(err)}`);
        } finally {
          progress.done += 1;
          if (__mainRuntimeContext.modal === currentModal) __mainRuntimeContext.render();
        }
      }
    } finally {
      currentModal.broadcastSending = false;
      if (__mainRuntimeContext.modal === currentModal) __mainRuntimeContext.render();
    }
  });
  document.querySelector<HTMLSelectElement>("#modal-translation-engine")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind === "settings") {
      __mainRuntimeContext.modal.translationEngine = (ev.currentTarget as HTMLSelectElement).value;
      __mainRuntimeContext.render();
    }
  });
  document.querySelector<HTMLSelectElement>("#modal-translation-lang")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind === "settings") {
      __mainRuntimeContext.modal.translationTargetLang = (ev.currentTarget as HTMLSelectElement).value;
    }
  });
  document.querySelector<HTMLSelectElement>("#modal-translation-secondary-lang")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind === "settings") {
      __mainRuntimeContext.modal.translationSecondaryLang = (ev.currentTarget as HTMLSelectElement).value;
    }
  });
  document.querySelectorAll<HTMLInputElement>("[data-translation-muse-uuid]").forEach((cb) => {
    cb.addEventListener("change", () => {
      if (__mainRuntimeContext.modal.kind !== "settings") return;
      const uuid = (cb.dataset.translationMuseUuid || "").trim().toLowerCase();
      if (!uuid) return;
      const set = new Set(__mainRuntimeContext.modal.translationMuseUuids.map((s) => s.trim().toLowerCase()).filter(Boolean));
      if (cb.checked) set.add(uuid);
      else set.delete(uuid);
      __mainRuntimeContext.modal.translationMuseUuids = [...set];
    });
  });

  document.querySelector<HTMLInputElement>("#modal-isolate-proxy-checkbox")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind === "settings") {
      __mainRuntimeContext.modal.isolateSameProxyKeepAlive = (ev.currentTarget as HTMLInputElement).checked;
    }
  });
  document.querySelector<HTMLInputElement>("#modal-protocol-transport-checkbox")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind === "settings") {
      __mainRuntimeContext.modal.enableProtocolTransport = (ev.currentTarget as HTMLInputElement).checked;
    }
  });
  document.querySelector<HTMLInputElement>("#modal-reply-notification-checkbox")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind === "settings") {
      __mainRuntimeContext.modal.replyNotificationEnabled = (ev.currentTarget as HTMLInputElement).checked;
    }
  });
  document.querySelector<HTMLInputElement>("#modal-reply-sound-checkbox")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind === "settings") {
      __mainRuntimeContext.modal.replySoundEnabled = (ev.currentTarget as HTMLInputElement).checked;
      if (__mainRuntimeContext.modal.replySoundEnabled) __mainRuntimeContext.ensureNotifyAudioContext();
    }
  });
  document.querySelector<HTMLInputElement>("#modal-reply-sound-volume")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "settings") return;
    const val = Math.max(10, Math.min(100, Number((ev.currentTarget as HTMLInputElement).value) || 85));
    __mainRuntimeContext.modal.replySoundVolume = val;
    const pctEl = document.querySelector("#modal-reply-sound-volume-pct");
    if (pctEl) pctEl.textContent = `${val}%`;
  });
  document.querySelectorAll<HTMLButtonElement>("[data-reply-sound-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "settings" || __mainRuntimeContext.modal.saving) return;
      const presetId = __mainRuntimeContext.resolveReplySoundPreset(btn.dataset.replySoundPreset).id;
      __mainRuntimeContext.modal.replySoundPreset = presetId;
      __mainRuntimeContext.modal.replySoundCustomName = null;
      __mainRuntimeContext.modal.replySoundCustomDataUrl = null;
      __mainRuntimeContext.modal.clearReplySoundCustom = true;
      __mainRuntimeContext.modal.replySoundEnabled = true;
      __mainRuntimeContext.modal.error = undefined;
      __mainRuntimeContext.ensureNotifyAudioContext();
      __mainRuntimeContext.render();
      __mainRuntimeContext.playReplyNotificationSound(true, {
        volume: __mainRuntimeContext.modal.replySoundVolume,
        preset: presetId,
        customDataUrl: null,
      });
    });
  });
  document.querySelector("#modal-preview-sound-btn")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "settings") return;
    __mainRuntimeContext.ensureNotifyAudioContext();
    __mainRuntimeContext.playReplyNotificationSound(true, {
      volume: __mainRuntimeContext.modal.replySoundVolume,
      preset: __mainRuntimeContext.modal.replySoundPreset,
      customDataUrl: __mainRuntimeContext.modal.replySoundCustomDataUrl,
    });
  });
  document.querySelector("#modal-pick-sound-btn")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "settings" || __mainRuntimeContext.modal.saving) return;
    document.querySelector<HTMLInputElement>("#modal-reply-sound-file")?.click();
  });
  document.querySelector<HTMLInputElement>("#modal-reply-sound-file")?.addEventListener("change", (ev) => {
    const input = ev.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    const currentModal = __mainRuntimeContext.modal;
    if (!file || currentModal.kind !== "settings") return;
    const isAudioMime = file.type.toLowerCase().startsWith("audio/");
    const hasAudioExt = /\.(mp3|wav|ogg|m4a|aac|flac|webm|opus)$/i.test(file.name);
    if (!isAudioMime && !hasAudioExt) {
      currentModal.error = __mainRuntimeContext.t("请选择 MP3 / WAV / OGG / M4A 等常见音频文件");
      __mainRuntimeContext.render();
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      currentModal.error = __mainRuntimeContext.t("自定义通知音文件过大，请选择 2MB 以内的音频");
      __mainRuntimeContext.render();
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (__mainRuntimeContext.modal !== currentModal) return;
      const result = typeof reader.result === "string" ? reader.result : "";
      const b64Idx = result.indexOf(",");
      if (!result.startsWith("data:") || b64Idx === -1) {
        currentModal.error = __mainRuntimeContext.t("读取音频文件失败，请重试");
        __mainRuntimeContext.render();
        return;
      }
      let normalized = result;
      if (!result.startsWith("data:audio/")) {
        const ext = file.name.split(".").pop()?.toLowerCase();
        const mime =
          ext === "wav"
            ? "audio/wav"
            : ext === "ogg" || ext === "opus"
              ? "audio/ogg"
              : ext === "m4a"
                ? "audio/mp4"
                : ext === "flac"
                  ? "audio/flac"
                  : ext === "webm"
                    ? "audio/webm"
                    : "audio/mpeg";
        normalized = `data:${mime};base64,${result.slice(b64Idx + 1)}`;
      }
      currentModal.error = undefined;
      currentModal.replySoundCustomName = file.name;
      currentModal.replySoundCustomDataUrl = normalized;
      currentModal.clearReplySoundCustom = false;
      currentModal.replySoundEnabled = true;
      __mainRuntimeContext.render();
      __mainRuntimeContext.playReplyNotificationSound(true, {
        volume: currentModal.replySoundVolume,
        customDataUrl: normalized,
      });
    };
    reader.onerror = () => {
      if (__mainRuntimeContext.modal !== currentModal) return;
      currentModal.error = __mainRuntimeContext.t("读取音频文件失败，请重试");
      __mainRuntimeContext.render();
    };
    reader.readAsDataURL(file);
  });
  document.querySelector("#modal-clear-sound-btn")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "settings" || __mainRuntimeContext.modal.saving) return;
    __mainRuntimeContext.modal.replySoundCustomName = null;
    __mainRuntimeContext.modal.replySoundCustomDataUrl = null;
    __mainRuntimeContext.modal.clearReplySoundCustom = true;
    __mainRuntimeContext.modal.error = undefined;
    __mainRuntimeContext.render();
  });
  document.querySelector<HTMLInputElement>("#modal-notify-background-only-checkbox")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind === "settings") {
      __mainRuntimeContext.modal.notifyOnlyWhenBackground = (ev.currentTarget as HTMLInputElement).checked;
    }
  });
  document.querySelector("#modal-test-notify-btn")?.addEventListener("click", async () => {
    const currentModal = __mainRuntimeContext.modal;
    if (currentModal.kind !== "settings" || currentModal.saving) return;
    currentModal.error = undefined;
    if (currentModal.replySoundEnabled) {
      __mainRuntimeContext.ensureNotifyAudioContext();
      __mainRuntimeContext.playReplyNotificationSound(true, {
        volume: currentModal.replySoundVolume,
        preset: currentModal.replySoundPreset,
        customDataUrl: currentModal.replySoundCustomDataUrl,
      });
    }
    try {
      await __mainRuntimeContext.invoke("test_reply_notification", {
        enablePopup: currentModal.replyNotificationEnabled,
        enableSound: false,
      });
    } catch (err) {
      if (__mainRuntimeContext.modal === currentModal) {
        currentModal.error = String(err);
        __mainRuntimeContext.render();
      }
    }
  });
  const applyBridgeConfig = async (regenerateToken: boolean) => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "settings" || cur.bridgeSaving) return;
    cur.bridgeSaving = true;
    cur.bridgeMessage = null;
    cur.error = undefined;
    __mainRuntimeContext.render();
    try {
      const res = await __mainRuntimeContext.invoke<BrowserBridgeUpdateResponse>("update_browser_bridge_config", {
        enabled: cur.bridgeEnabled,
        port: Math.min(65535, Math.max(1024, Math.trunc(cur.bridgePort || 17865))),
        maxAgentSteps: Math.min(30, Math.max(1, Math.trunc(cur.bridgeMaxSteps || 12))),
        requireApprovalForSensitive: cur.bridgeRequireApproval,
        regenerateToken,
      });
      __mainRuntimeContext.snapshot = res.snapshot;
      __mainRuntimeContext.syncViewModeFromSnapshot(__mainRuntimeContext.snapshot);
      if (__mainRuntimeContext.modal === cur) {
        cur.bridgeStatus = res.status;
        cur.bridgeMessage = regenerateToken
          ? __mainRuntimeContext.t("密钥已重置，请在扩展侧栏重新粘贴连接")
          : __mainRuntimeContext.t("浏览器伴侣配置已更新");
      }
    } catch (err) {
      if (__mainRuntimeContext.modal === cur) {
        cur.error = String(err);
      }
    } finally {
      if (__mainRuntimeContext.modal === cur) {
        cur.bridgeSaving = false;
        __mainRuntimeContext.render();
      }
    }
  };
  document.querySelector<HTMLInputElement>("#modal-bridge-enabled-checkbox")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind === "settings") {
      __mainRuntimeContext.modal.bridgeEnabled = (ev.currentTarget as HTMLInputElement).checked;
    }
  });
  document.querySelector<HTMLInputElement>("#modal-bridge-port-input")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind === "settings") {
      const parsed = Number.parseInt((ev.currentTarget as HTMLInputElement).value, 10);
      if (Number.isFinite(parsed)) __mainRuntimeContext.modal.bridgePort = parsed;
    }
  });
  document.querySelector<HTMLInputElement>("#modal-bridge-steps-input")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind === "settings") {
      const parsed = Number.parseInt((ev.currentTarget as HTMLInputElement).value, 10);
      if (Number.isFinite(parsed)) __mainRuntimeContext.modal.bridgeMaxSteps = parsed;
    }
  });
  document.querySelector<HTMLInputElement>("#modal-bridge-approval-checkbox")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind === "settings") {
      __mainRuntimeContext.modal.bridgeRequireApproval = (ev.currentTarget as HTMLInputElement).checked;
    }
  });
  document.querySelector("#modal-bridge-copy-token-btn")?.addEventListener("click", (ev) => {
    const token = __mainRuntimeContext.snapshot?.settings.browserBridge?.token ?? "";
    void __mainRuntimeContext.copyTextWithFlash(token, ev.currentTarget as HTMLElement);
  });
  document.querySelector("#modal-bridge-regen-token-btn")?.addEventListener("click", () => {
    void applyBridgeConfig(true);
  });
  document.querySelector("#modal-bridge-apply-btn")?.addEventListener("click", () => {
    void applyBridgeConfig(false);
  });
  document.querySelector("#modal-bridge-copy-chrome-url-btn")?.addEventListener("click", (ev) => {
    void __mainRuntimeContext.copyTextWithFlash("chrome://extensions", ev.currentTarget as HTMLElement);
  });
  document.querySelector("#modal-bridge-open-ext-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "settings" || cur.bridgeSaving) return;
    cur.error = undefined;
    try {
      const dir = await __mainRuntimeContext.invoke<string>("open_browser_extension_dir");
      let copied = false;
      try {
        await navigator.clipboard.writeText(dir);
        copied = true;
      } catch {
      }
      if (__mainRuntimeContext.modal === cur) {
        cur.bridgeMessage = copied
          ? __mainRuntimeContext.t("已定位 browser-extension 文件夹（路径已复制，可直接拖进 Chrome 扩展页）：{0}", dir)
          : __mainRuntimeContext.t("已定位扩展文件夹：{0}", dir);
        __mainRuntimeContext.render();
      }
    } catch (err) {
      if (__mainRuntimeContext.modal === cur) {
        cur.error = String(err);
        __mainRuntimeContext.render();
      }
    }
  });

  __mainRuntimeContext.bindImChannelEvents();

  document.querySelector<HTMLInputElement>("#modal-proto-capture-checkbox")?.addEventListener("change", async (ev) => {
    const enabled = (ev.currentTarget as HTMLInputElement).checked;
    await __mainRuntimeContext.callCommand("set_protocol_capture_enabled", { enabled });
  });
  document.querySelector("#modal-export-proto-capture-btn")?.addEventListener("click", async () => {
    if (__mainRuntimeContext.modal.kind !== "settings" || __mainRuntimeContext.modal.saving) return;
    __mainRuntimeContext.trackFeature("diag.protocol_capture");
    __mainRuntimeContext.modal.saving = true;
    __mainRuntimeContext.modal.error = undefined;
    __mainRuntimeContext.render();
    try {
      const res = await __mainRuntimeContext.invoke<{
        filename: string;
        savedPath: string | null;
        appDataPath: string;
        entryCount: number;
        scriptHintCount: number;
      }>("export_protocol_capture");
      if (__mainRuntimeContext.snapshot) {
        __mainRuntimeContext.snapshot.notice = __mainRuntimeContext.t("已导出抓包（{0} 条请求/帧，{1} 条脚本线索）：{2}", res.entryCount, res.scriptHintCount, res.savedPath || res.appDataPath);
      }
      await __mainRuntimeContext.setModal({ kind: "none" });
    } catch (err) {
      if (__mainRuntimeContext.modal.kind === "settings") {
        __mainRuntimeContext.modal.error = String(err);
      }
    } finally {
      if (__mainRuntimeContext.modal.kind === "settings") {
        __mainRuntimeContext.modal.saving = false;
        __mainRuntimeContext.render();
      }
    }
  });

  document.querySelector<HTMLInputElement>("#modal-max-warm-input")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind === "settings") {
      const parsed = Number.parseInt((ev.currentTarget as HTMLInputElement).value, 10);
      __mainRuntimeContext.modal.maxWarmDesktopViews = Number.isFinite(parsed)
        ? Math.min(24, Math.max(2, parsed))
        : 10;
    }
  });

  document.querySelectorAll<HTMLElement>("[data-max-warm-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "settings" || __mainRuntimeContext.modal.saving) return;
      const parsed = Number.parseInt(btn.dataset.maxWarmPreset ?? "10", 10);
      __mainRuntimeContext.modal.maxWarmDesktopViews = Number.isFinite(parsed)
        ? Math.min(24, Math.max(2, parsed))
        : 10;
      const input = document.querySelector<HTMLInputElement>("#modal-max-warm-input");
      if (input) input.value = String(__mainRuntimeContext.modal.maxWarmDesktopViews);
    });
  });

  document.querySelector<HTMLInputElement>("#modal-idle-reclaim-input")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind === "settings") {
      const parsed = Number.parseInt((ev.currentTarget as HTMLInputElement).value, 10);
      __mainRuntimeContext.modal.idleReclaimMins = Number.isFinite(parsed)
        ? Math.min(180, Math.max(0, parsed))
        : 30;
    }
  });

  document.querySelectorAll<HTMLElement>("[data-idle-reclaim-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "settings" || __mainRuntimeContext.modal.saving) return;
      const parsed = Number.parseInt(btn.dataset.idleReclaimPreset ?? "30", 10);
      __mainRuntimeContext.modal.idleReclaimMins = Number.isFinite(parsed)
        ? Math.min(180, Math.max(0, parsed))
        : 30;
      const input = document.querySelector<HTMLInputElement>("#modal-idle-reclaim-input");
      if (input) input.value = String(__mainRuntimeContext.modal.idleReclaimMins);
    });
  });

  document.querySelector("#modal-batch-lightweight-on-btn")?.addEventListener("click", async () => {
    const currentModal = __mainRuntimeContext.modal;
    if (currentModal.kind !== "settings" || currentModal.saving) return;
    currentModal.saving = true;
    __mainRuntimeContext.render();
    try {
      await __mainRuntimeContext.callCommand("batch_set_lightweight_chat", { enabled: true });
    } finally {
      if (__mainRuntimeContext.modal === currentModal) {
        currentModal.saving = false;
        __mainRuntimeContext.render();
      }
    }
  });

  document.querySelector("#modal-batch-lightweight-off-btn")?.addEventListener("click", async () => {
    const currentModal = __mainRuntimeContext.modal;
    if (currentModal.kind !== "settings" || currentModal.saving) return;
    currentModal.saving = true;
    __mainRuntimeContext.render();
    try {
      await __mainRuntimeContext.callCommand("batch_set_lightweight_chat", { enabled: false });
    } finally {
      if (__mainRuntimeContext.modal === currentModal) {
        currentModal.saving = false;
        __mainRuntimeContext.render();
      }
    }
  });

  document.querySelector<HTMLInputElement>("#modal-sync-interval-input")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind === "settings") {
      const parsed = Number.parseInt((ev.currentTarget as HTMLInputElement).value, 10);
      __mainRuntimeContext.modal.silentSyncIntervalMins = Number.isFinite(parsed)
        ? Math.min(120, Math.max(0, parsed))
        : 0;
    }
  });

  document.querySelectorAll<HTMLElement>("[data-sync-interval-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "settings" || __mainRuntimeContext.modal.saving) return;
      const parsed = Number.parseInt(btn.dataset.syncIntervalPreset ?? "15", 10);
      __mainRuntimeContext.modal.silentSyncIntervalMins = Number.isFinite(parsed)
        ? Math.min(120, Math.max(0, parsed))
        : 15;
      const input = document.querySelector<HTMLInputElement>("#modal-sync-interval-input");
      if (input) input.value = String(__mainRuntimeContext.modal.silentSyncIntervalMins);
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-add-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "add" || __mainRuntimeContext.modal.saving) return;
      __mainRuntimeContext.modal.batchMode = btn.dataset.addMode === "batch";
      __mainRuntimeContext.modal.error = undefined;
      __mainRuntimeContext.render();
    });
  });

  document.querySelector("#modal-batch-file-btn")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "add" || __mainRuntimeContext.modal.saving) return;
    document.querySelector<HTMLInputElement>("#modal-batch-cookie-files")?.click();
  });

  document.querySelector<HTMLInputElement>("#modal-batch-cookie-files")?.addEventListener("change", async (ev) => {
    const currentModal = __mainRuntimeContext.modal;
    if (currentModal.kind !== "add" || currentModal.saving) return;
    const files = Array.from((ev.currentTarget as HTMLInputElement).files ?? []);
    if (files.length === 0) return;
    const loaded: BatchCookieItemDraft[] = [];
    for (const f of files) {
      const text = await f.text();
      if (!text.trim()) continue;
      const baseName = f.name.replace(/\.(json|txt)$/i, "").trim();
      loaded.push({ alias: baseName, rawCookies: text.trim() });
    }
    if (__mainRuntimeContext.modal === currentModal) {
      currentModal.batchFiles = [...(currentModal.batchFiles ?? []), ...loaded];
      currentModal.batchResult = null;
      currentModal.error = undefined;
      __mainRuntimeContext.render();
    }
  });

  document.querySelector("#modal-batch-file-clear")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "add" || __mainRuntimeContext.modal.saving) return;
    __mainRuntimeContext.modal.batchFiles = [];
    __mainRuntimeContext.modal.batchResult = null;
    __mainRuntimeContext.render();
  });

  document.querySelector<HTMLTextAreaElement>("#modal-batch-cookie-input")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "add") return;
    __mainRuntimeContext.modal.batchTextDraft = (ev.currentTarget as HTMLTextAreaElement).value;
    __mainRuntimeContext.modal.batchResult = null;
    if (__mainRuntimeContext.modal.error) {
      __mainRuntimeContext.modal.error = undefined;
      document.querySelector("#modal-error-box")?.remove();
    }
    const items = __mainRuntimeContext.parseBatchCookieItems(__mainRuntimeContext.modal.batchTextDraft ?? "", __mainRuntimeContext.modal.batchFiles ?? []);
    const hint = document.querySelector("#modal-batch-count-hint");
    if (hint) {
      hint.textContent = __mainRuntimeContext.t("已识别 {0} 个待导入账号（将统一应用上方代理与时区设置，备注留空自动提取登录邮箱）", String(items.length));
    }
    const confirmBtn = document.querySelector<HTMLButtonElement>("#modal-confirm-btn");
    if (confirmBtn && __mainRuntimeContext.modal.batchMode && !__mainRuntimeContext.modal.saving) {
      confirmBtn.textContent = __mainRuntimeContext.t("开始批量导入 ({0} 个)", String(items.length));
    }
  });

  document.querySelector<HTMLTextAreaElement>("#modal-cookie-import-input")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind === "add" || __mainRuntimeContext.modal.kind === "rename") {
      __mainRuntimeContext.modal.cookieDraft = (ev.currentTarget as HTMLTextAreaElement).value;
      if (__mainRuntimeContext.modal.error) {
        __mainRuntimeContext.modal.error = undefined;
        document.querySelector("#modal-error-box")?.remove();
      }
    }
  });

  document.querySelector("#modal-import-cookie-btn")?.addEventListener("click", async () => {
    const currentModal = __mainRuntimeContext.modal;
    if (currentModal.kind !== "rename" || currentModal.saving || currentModal.cookieImporting) return;
    const raw = (currentModal.cookieDraft ?? "").trim();
    if (!raw) {
      currentModal.error = __mainRuntimeContext.t("请先粘贴要导入的 Cookie 内容");
      __mainRuntimeContext.render();
      return;
    }
    currentModal.error = undefined;
    currentModal.saving = true;
    currentModal.cookieImporting = true;
    __mainRuntimeContext.render();
    let imported = false;
    try {
      imported = await __mainRuntimeContext.callCommand("import_account_cookies", {
        providerId: currentModal.account.providerId,
        uuid: currentModal.account.uuid,
        rawCookies: raw,
      });
    } finally {
      currentModal.saving = false;
      currentModal.cookieImporting = false;
      if (__mainRuntimeContext.modal === currentModal && !imported) {
        __mainRuntimeContext.render();
      }
    }
    if (imported && __mainRuntimeContext.modal === currentModal) {
      await __mainRuntimeContext.setModal({ kind: "none" });
    }
  });

  document.querySelectorAll<HTMLButtonElement>("[data-toggle-group-member]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "group" || __mainRuntimeContext.modal.saving) return;
      const pid = btn.dataset.memberProvider;
      const uuid = btn.dataset.memberUuid;
      if (!pid || !uuid) return;
      const idx = __mainRuntimeContext.modal.selectedMembers.findIndex(
        (m) => m.providerId === pid && m.uuid === uuid
      );
      let nowChecked = false;
      if (idx >= 0) {
        __mainRuntimeContext.modal.selectedMembers.splice(idx, 1);
        nowChecked = false;
      } else {
        if (__mainRuntimeContext.modal.selectedMembers.length >= 30) {
          __mainRuntimeContext.modal.error = __mainRuntimeContext.t("单个群聊最多支持 30 个成员");
          __mainRuntimeContext.rerenderPreservingScroll();
          return;
        }
        __mainRuntimeContext.modal.selectedMembers.push({ providerId: pid, uuid });
        nowChecked = true;
      }
      __mainRuntimeContext.modal.error = undefined;
      btn.classList.toggle("selected", nowChecked);
      const checkBoxEl = btn.querySelector<HTMLElement>(".group-check-box");
      if (checkBoxEl) {
        checkBoxEl.textContent = nowChecked ? "✓" : "";
      }
      const subCheckEl = btn.querySelector<HTMLElement>(".cue-subrole-check");
      if (subCheckEl) {
        subCheckEl.textContent = nowChecked ? "✓" : "+";
      }
      const hintEl = document.querySelector<HTMLElement>("#modal-group-hint");
      if (hintEl) {
        const extCount = (state.externalAgents ?? []).length;
        const eligibleCount =
          state.accounts.filter((a) => __mainRuntimeContext.isAccountGroupEligible(state, a)).length + extCount;
        const ineligibleCount = state.accounts.length + extCount - eligibleCount;
        hintEl.textContent = __mainRuntimeContext.formatGroupPickerHint(
          eligibleCount,
          ineligibleCount,
          __mainRuntimeContext.modal.selectedMembers.length,
          true
        );
      }
      const confirmBtn = document.querySelector<HTMLButtonElement>("#modal-confirm-btn");
      if (confirmBtn) {
        confirmBtn.disabled = __mainRuntimeContext.modal.selectedMembers.length === 0;
      }
      document.querySelector("#modal-error-box")?.remove();
    });
  });

  const commitKnowledgeSkillDraft = (
    kModal: Extract<ModalMode, { kind: "group-knowledge" }>
  ): boolean => {
    const name = kModal.skillNameDraft.trim();
    const desc = kModal.skillDescDraft.trim();
    const content = kModal.skillContentDraft.trim();
    if (!name || !content) {
      kModal.error = !name ? __mainRuntimeContext.t("请填写技能名称") : __mainRuntimeContext.t("请填写技能指令内容");
      return false;
    }
    if (kModal.editingSkillId) {
      const idx = kModal.skillsDraft.findIndex((s) => s.id === kModal.editingSkillId);
      if (idx >= 0) {
        kModal.skillsDraft[idx] = {
          ...kModal.skillsDraft[idx],
          name,
          description: desc,
          content,
        };
      }
    } else {
      if (kModal.skillsDraft.length >= 30) {
        kModal.error = __mainRuntimeContext.t("单个群聊最多支持 30 个共享技能");
        return false;
      }
      kModal.skillsDraft.push({
        id: `skill_${Date.now()}_${kModal.skillsDraft.length}`,
        name,
        description: desc,
        content,
        enabled: true,
      });
    }
    kModal.skillNameDraft = "";
    kModal.skillDescDraft = "";
    kModal.skillContentDraft = "";
    kModal.editingSkillId = null;
    kModal.error = undefined;
    return true;
  };

  document.querySelectorAll<HTMLButtonElement>("[data-knowledge-tab]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (__mainRuntimeContext.modal.kind !== "group-knowledge" || __mainRuntimeContext.modal.saving) return;
      const nextTab = btn.dataset.knowledgeTab as
        | "context"
        | "skills"
        | "roles"
        | "templates"
        | "automation"
        | "adapters"
        | undefined;
      if (nextTab && __mainRuntimeContext.modal.tab !== nextTab) {
        __mainRuntimeContext.modal.tab = nextTab;
        __mainRuntimeContext.modal.error = undefined;
        __mainRuntimeContext.render();
        if (nextTab === "adapters" && !__mainRuntimeContext.modal.adaptersLoaded) {
          const currentModal = __mainRuntimeContext.modal;
          try {
            const snap = await __mainRuntimeContext.invoke<SiteAdaptersSnapshot>("get_site_adapters");
            if (__mainRuntimeContext.modal === currentModal) {
              currentModal.adaptersSnap = snap;
              currentModal.adaptersJsonDraft = snap.overrideJson ?? "";
              currentModal.adaptersLoaded = true;
              __mainRuntimeContext.render();
            }
          } catch (err) {
            if (__mainRuntimeContext.modal === currentModal) {
              currentModal.error = String(err);
              currentModal.adaptersLoaded = true;
              __mainRuntimeContext.render();
            }
          }
        }
      }
    });
  });

  const contextInputEl = document.querySelector<HTMLTextAreaElement>("#modal-group-context-input");
  contextInputEl?.addEventListener("input", () => {
    if (__mainRuntimeContext.modal.kind !== "group-knowledge") return;
    __mainRuntimeContext.modal.contextDraft = contextInputEl.value;
    const countEl = document.querySelector<HTMLElement>("#modal-group-context-count");
    if (countEl) {
      countEl.textContent = String(contextInputEl.value.length);
    }
    if (__mainRuntimeContext.modal.error) {
      __mainRuntimeContext.modal.error = undefined;
      document.querySelector("#modal-error-box")?.remove();
    }
  });

  document.querySelectorAll<HTMLButtonElement>("[data-add-skill-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "group-knowledge" || __mainRuntimeContext.modal.saving) return;
      const idx = Number(btn.dataset.addSkillPreset ?? "-1");
      const preset = __mainRuntimeContext.GROUP_SKILL_PRESETS[idx];
      if (!preset) return;
      if (__mainRuntimeContext.modal.skillsDraft.some((s) => s.name === preset.name)) return;
      if (__mainRuntimeContext.modal.skillsDraft.length >= 30) {
        __mainRuntimeContext.modal.error = __mainRuntimeContext.t("单个群聊最多支持 30 个共享技能");
        __mainRuntimeContext.render();
        return;
      }
      __mainRuntimeContext.modal.skillsDraft.push({
        id: `skill_${Date.now()}_${idx}`,
        name: preset.name,
        description: preset.description,
        content: preset.content,
        enabled: true,
      });
      __mainRuntimeContext.modal.error = undefined;
      __mainRuntimeContext.render();
    });
  });

  document.querySelectorAll<HTMLInputElement>("[data-toggle-skill-id]").forEach((cb) => {
    cb.addEventListener("change", () => {
      if (__mainRuntimeContext.modal.kind !== "group-knowledge" || __mainRuntimeContext.modal.saving) return;
      const sid = cb.dataset.toggleSkillId;
      const target = __mainRuntimeContext.modal.skillsDraft.find((s) => s.id === sid);
      if (target) {
        target.enabled = cb.checked;
        __mainRuntimeContext.modal.error = undefined;
        __mainRuntimeContext.render();
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-edit-skill-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "group-knowledge" || __mainRuntimeContext.modal.saving) return;
      const sid = btn.dataset.editSkillId;
      const target = __mainRuntimeContext.modal.skillsDraft.find((s) => s.id === sid);
      if (!target) return;
      __mainRuntimeContext.modal.editingSkillId = target.id;
      __mainRuntimeContext.modal.skillNameDraft = target.name;
      __mainRuntimeContext.modal.skillDescDraft = target.description;
      __mainRuntimeContext.modal.skillContentDraft = target.content;
      __mainRuntimeContext.modal.error = undefined;
      __mainRuntimeContext.render();
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-delete-skill-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "group-knowledge" || __mainRuntimeContext.modal.saving) return;
      const sid = btn.dataset.deleteSkillId;
      __mainRuntimeContext.modal.skillsDraft = __mainRuntimeContext.modal.skillsDraft.filter((s) => s.id !== sid);
      if (__mainRuntimeContext.modal.editingSkillId === sid) {
        __mainRuntimeContext.modal.editingSkillId = null;
        __mainRuntimeContext.modal.skillNameDraft = "";
        __mainRuntimeContext.modal.skillDescDraft = "";
        __mainRuntimeContext.modal.skillContentDraft = "";
      }
      __mainRuntimeContext.modal.error = undefined;
      __mainRuntimeContext.render();
    });
  });

  document
    .querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
      "#modal-skill-name-input, #modal-skill-desc-input, #modal-skill-content-input"
    )
    .forEach((el) => {
      el.addEventListener("input", () => {
        if (__mainRuntimeContext.modal.kind !== "group-knowledge") return;
        if (el.id === "modal-skill-name-input") __mainRuntimeContext.modal.skillNameDraft = el.value;
        else if (el.id === "modal-skill-desc-input") __mainRuntimeContext.modal.skillDescDraft = el.value;
        else __mainRuntimeContext.modal.skillContentDraft = el.value;
        if (__mainRuntimeContext.modal.error) {
          __mainRuntimeContext.modal.error = undefined;
          document.querySelector("#modal-error-box")?.remove();
        }
      });
    });

  document.querySelector("#modal-skill-save-btn")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "group-knowledge" || __mainRuntimeContext.modal.saving) return;
    commitKnowledgeSkillDraft(__mainRuntimeContext.modal);
    __mainRuntimeContext.render();
  });

  document.querySelector("#modal-skill-cancel-edit-btn")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "group-knowledge" || __mainRuntimeContext.modal.saving) return;
    __mainRuntimeContext.modal.editingSkillId = null;
    __mainRuntimeContext.modal.skillNameDraft = "";
    __mainRuntimeContext.modal.skillDescDraft = "";
    __mainRuntimeContext.modal.skillContentDraft = "";
    __mainRuntimeContext.modal.error = undefined;
    __mainRuntimeContext.render();
  });

  document.querySelectorAll<HTMLInputElement>("[data-role-provider]").forEach((input) => {
    input.addEventListener("input", () => {
      if (__mainRuntimeContext.modal.kind !== "group-knowledge") return;
      const pid = input.dataset.roleProvider;
      const uuid = input.dataset.roleUuid;
      if (!pid || !uuid) return;
      const key: AccountKey = { providerId: pid, uuid };
      const existing = __mainRuntimeContext.modal.rolesDraft.find((r) => __mainRuntimeContext.sameAccountKey(r.member, key));
      if (existing) {
        existing.role = input.value;
      } else {
        __mainRuntimeContext.modal.rolesDraft.push({ member: key, role: input.value, cueAgentUid: null });
      }
      if (__mainRuntimeContext.modal.error) {
        __mainRuntimeContext.modal.error = undefined;
        document.querySelector("#modal-error-box")?.remove();
      }
    });
  });

  document.querySelectorAll<HTMLSelectElement>("[data-role-cue-agent-provider]").forEach((sel) => {
    sel.addEventListener("change", () => {
      if (__mainRuntimeContext.modal.kind !== "group-knowledge") return;
      const pid = sel.dataset.roleCueAgentProvider;
      const uuid = sel.dataset.roleCueAgentUuid;
      if (!pid || !uuid) return;
      const key: AccountKey = { providerId: pid, uuid };
      const nextUid = sel.value.trim() || null;
      const existing = __mainRuntimeContext.modal.rolesDraft.find((r) => __mainRuntimeContext.sameAccountKey(r.member, key));
      if (existing) {
        existing.cueAgentUid = nextUid;
      } else {
        __mainRuntimeContext.modal.rolesDraft.push({ member: key, role: "", cueAgentUid: nextUid });
      }
    });
  });

  document.querySelectorAll<HTMLTextAreaElement>("[data-worknote-provider]").forEach((ta) => {
    ta.addEventListener("input", () => {
      if (__mainRuntimeContext.modal.kind !== "group-knowledge") return;
      const pid = ta.dataset.worknoteProvider;
      const uuid = ta.dataset.worknoteUuid;
      if (!pid || !uuid) return;
      const key: AccountKey = { providerId: pid, uuid };
      const existing = __mainRuntimeContext.modal.rolesDraft.find((r) => __mainRuntimeContext.sameAccountKey(r.member, key));
      if (existing) {
        existing.workNote = ta.value;
      } else {
        __mainRuntimeContext.modal.rolesDraft.push({ member: key, role: "", cueAgentUid: null, workNote: ta.value });
      }
      if (__mainRuntimeContext.modal.error) {
        __mainRuntimeContext.modal.error = undefined;
        document.querySelector("#modal-error-box")?.remove();
      }
    });
  });

  document.querySelector<HTMLInputElement>("#modal-tpl-name-input")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind === "group-knowledge") __mainRuntimeContext.modal.tplNameDraft = (ev.currentTarget as HTMLInputElement).value;
  });
  document.querySelector<HTMLInputElement>("#modal-tpl-desc-input")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind === "group-knowledge") __mainRuntimeContext.modal.tplDescDraft = (ev.currentTarget as HTMLInputElement).value;
  });
  document.querySelectorAll<HTMLSelectElement>("[data-tpl-step-member-idx]").forEach((sel) => {
    sel.addEventListener("change", () => {
      if (__mainRuntimeContext.modal.kind !== "group-knowledge") return;
      const idx = Number(sel.dataset.tplStepMemberIdx ?? "-1");
      const val = sel.value;
      const sep = val.indexOf("::");
      if (idx >= 0 && idx < __mainRuntimeContext.modal.tplStepsDraft.length && sep > 0) {
        __mainRuntimeContext.modal.tplStepsDraft[idx].member = {
          providerId: val.slice(0, sep) as ProviderId,
          uuid: val.slice(sep + 2),
        };
      }
    });
  });
  document.querySelectorAll<HTMLInputElement>("[data-tpl-step-prompt-idx]").forEach((inp) => {
    inp.addEventListener("input", () => {
      if (__mainRuntimeContext.modal.kind !== "group-knowledge") return;
      const idx = Number(inp.dataset.tplStepPromptIdx ?? "-1");
      if (idx >= 0 && idx < __mainRuntimeContext.modal.tplStepsDraft.length) {
        __mainRuntimeContext.modal.tplStepsDraft[idx].stagePrompt = inp.value;
      }
    });
  });
  document.querySelectorAll<HTMLInputElement>("[data-tpl-step-deliv-idx]").forEach((inp) => {
    inp.addEventListener("input", () => {
      if (__mainRuntimeContext.modal.kind !== "group-knowledge") return;
      const idx = Number(inp.dataset.tplStepDelivIdx ?? "-1");
      if (idx >= 0 && idx < __mainRuntimeContext.modal.tplStepsDraft.length) {
        __mainRuntimeContext.modal.tplStepsDraft[idx].expectedDeliverable = inp.value;
      }
    });
  });
  document.querySelectorAll<HTMLButtonElement>("[data-tpl-step-del-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "group-knowledge" || __mainRuntimeContext.modal.saving) return;
      const idx = Number(btn.dataset.tplStepDelIdx ?? "-1");
      if (idx >= 0 && __mainRuntimeContext.modal.tplStepsDraft.length > 1) {
        __mainRuntimeContext.modal.tplStepsDraft.splice(idx, 1);
        __mainRuntimeContext.render();
      }
    });
  });
  document.querySelector("#modal-tpl-add-step-btn")?.addEventListener("click", () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "group-knowledge" || cur.saving) return;
    const g = state.groupChats.find((x) => x.id === cur.group.id) ?? cur.group;
    const defMember = g.members[cur.tplStepsDraft.length % Math.max(1, g.members.length)];
    if (!defMember) return;
    cur.tplStepsDraft.push({ member: { ...defMember }, stagePrompt: "", expectedDeliverable: "" });
    __mainRuntimeContext.render();
  });
  document.querySelector("#modal-tpl-cancel-edit-btn")?.addEventListener("click", () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "group-knowledge" || cur.saving) return;
    const g = state.groupChats.find((x) => x.id === cur.group.id) ?? cur.group;
    cur.editingTemplateId = null;
    cur.tplNameDraft = "";
    cur.tplDescDraft = "";
    cur.tplStepsDraft = g.members[0] ? [{ member: { ...g.members[0] }, stagePrompt: "", expectedDeliverable: "" }] : [];
    __mainRuntimeContext.render();
  });
  document.querySelector("#modal-tpl-save-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "group-knowledge" || cur.saving) return;
    if (!cur.tplNameDraft.trim()) {
      cur.error = __mainRuntimeContext.t("请填写接力模板名称");
      __mainRuntimeContext.render();
      return;
    }
    cur.saving = true;
    cur.error = undefined;
    __mainRuntimeContext.render();
    try {
      const ok = await __mainRuntimeContext.callCommand("plugin:pro|save_group_relay_template", {
        groupId: cur.group.id,
        template: {
          id: cur.editingTemplateId ?? "",
          name: cur.tplNameDraft.trim(),
          description: cur.tplDescDraft.trim(),
          steps: cur.tplStepsDraft,
          createdAtMs: 0,
          updatedAtMs: 0,
        } satisfies GroupRelayTemplate,
      });
      if (ok && __mainRuntimeContext.modal === cur) {
        const g = state.groupChats.find((x) => x.id === cur.group.id) ?? cur.group;
        cur.editingTemplateId = null;
        cur.tplNameDraft = "";
        cur.tplDescDraft = "";
        cur.tplStepsDraft = g.members[0] ? [{ member: { ...g.members[0] }, stagePrompt: "", expectedDeliverable: "" }] : [];
      }
    } finally {
      cur.saving = false;
      if (__mainRuntimeContext.modal === cur) __mainRuntimeContext.render();
    }
  });
  document.querySelectorAll<HTMLButtonElement>("[data-edit-relay-tpl-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cur = __mainRuntimeContext.modal;
      if (cur.kind !== "group-knowledge" || cur.saving) return;
      const g = state.groupChats.find((x) => x.id === cur.group.id) ?? cur.group;
      const tpl = (g.relayTemplates ?? []).find((x) => x.id === btn.dataset.editRelayTplId);
      if (!tpl) return;
      cur.editingTemplateId = tpl.id;
      cur.tplNameDraft = tpl.name;
      cur.tplDescDraft = tpl.description;
      cur.tplStepsDraft = tpl.steps.map((s) => ({ member: { ...s.member }, stagePrompt: s.stagePrompt, expectedDeliverable: s.expectedDeliverable }));
      cur.error = undefined;
      __mainRuntimeContext.render();
    });
  });
  document.querySelectorAll<HTMLButtonElement>("[data-delete-relay-tpl-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const cur = __mainRuntimeContext.modal;
      if (cur.kind !== "group-knowledge" || cur.saving) return;
      const tid = btn.dataset.deleteRelayTplId;
      if (!tid) return;
      cur.saving = true;
      __mainRuntimeContext.render();
      try {
        await __mainRuntimeContext.callCommand("plugin:pro|delete_group_relay_template", { groupId: cur.group.id, templateId: tid });
      } finally {
        cur.saving = false;
        if (__mainRuntimeContext.modal === cur) __mainRuntimeContext.render();
      }
    });
  });

  document.querySelector<HTMLInputElement>("#modal-auto-stall-enabled")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind === "group-knowledge") __mainRuntimeContext.modal.autoDraft.stallRemindEnabled = (ev.currentTarget as HTMLInputElement).checked;
  });
  document.querySelector<HTMLInputElement>("#modal-auto-remind-mins")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind === "group-knowledge") __mainRuntimeContext.modal.autoDraft.stallRemindMins = Math.max(1, Number((ev.currentTarget as HTMLInputElement).value) || 30);
  });
  document.querySelector<HTMLInputElement>("#modal-auto-escalate-mins")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind === "group-knowledge") __mainRuntimeContext.modal.autoDraft.stallEscalateMins = Math.max(1, Number((ev.currentTarget as HTMLInputElement).value) || 30);
  });
  document.querySelector<HTMLInputElement>("#modal-auto-dnd-enabled")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind === "group-knowledge") __mainRuntimeContext.modal.autoDraft.dndEnabled = (ev.currentTarget as HTMLInputElement).checked;
  });
  document.querySelector<HTMLInputElement>("#modal-auto-dnd-start")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind === "group-knowledge") __mainRuntimeContext.modal.autoDraft.dndStart = (ev.currentTarget as HTMLInputElement).value;
  });
  document.querySelector<HTMLInputElement>("#modal-auto-dnd-end")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind === "group-knowledge") __mainRuntimeContext.modal.autoDraft.dndEnd = (ev.currentTarget as HTMLInputElement).value;
  });
  document.querySelector<HTMLInputElement>("#modal-auto-report-enabled")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind === "group-knowledge") __mainRuntimeContext.modal.autoDraft.dailyReportEnabled = (ev.currentTarget as HTMLInputElement).checked;
  });
  document.querySelector<HTMLInputElement>("#modal-auto-report-time")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind === "group-knowledge") __mainRuntimeContext.modal.autoDraft.dailyReportTime = (ev.currentTarget as HTMLInputElement).value;
  });
  document.querySelector<HTMLInputElement>("#modal-auto-report-brain")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind === "group-knowledge") __mainRuntimeContext.modal.autoDraft.dailyReportUseBrain = (ev.currentTarget as HTMLInputElement).checked;
  });
  document.querySelector("#modal-trigger-daily-report-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "group-knowledge" || cur.saving) return;
    cur.saving = true;
    __mainRuntimeContext.render();
    try {
      const ok = await __mainRuntimeContext.callCommand("plugin:pro|trigger_group_daily_report", { groupId: cur.group.id });
      if (ok && __mainRuntimeContext.snapshot) {
        __mainRuntimeContext.snapshot = { ...__mainRuntimeContext.snapshot, notice: __mainRuntimeContext.t("已生成今日汇报并写入群聊") };
      }
    } finally {
      cur.saving = false;
      if (__mainRuntimeContext.modal === cur) __mainRuntimeContext.render();
    }
  });

  document.querySelectorAll<HTMLButtonElement>("[data-reset-thread-provider]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (__mainRuntimeContext.modal.kind !== "group-knowledge" || __mainRuntimeContext.modal.saving) return;
      const providerId = btn.dataset.resetThreadProvider;
      const uuid = btn.dataset.resetThreadUuid;
      if (!providerId || !uuid) return;
      const currentModal = __mainRuntimeContext.modal;
      currentModal.saving = true;
      currentModal.error = undefined;
      __mainRuntimeContext.render();
      try {
        await __mainRuntimeContext.callCommand("reset_group_thread_binding", {
          groupId: currentModal.group.id,
          member: { providerId, uuid },
        });
      } finally {
        currentModal.saving = false;
        __mainRuntimeContext.render();
      }
    });
  });

  const adaptersJsonEl = document.querySelector<HTMLTextAreaElement>("#modal-adapters-json-input");
  adaptersJsonEl?.addEventListener("input", () => {
    if (__mainRuntimeContext.modal.kind !== "group-knowledge") return;
    __mainRuntimeContext.modal.adaptersJsonDraft = adaptersJsonEl.value;
    if (__mainRuntimeContext.modal.error) {
      __mainRuntimeContext.modal.error = undefined;
      document.querySelector("#modal-error-box")?.remove();
    }
  });

  document.querySelector("#modal-adapters-reset-btn")?.addEventListener("click", async () => {
    if (__mainRuntimeContext.modal.kind !== "group-knowledge" || __mainRuntimeContext.modal.saving) return;
    const currentModal = __mainRuntimeContext.modal;
    currentModal.saving = true;
    currentModal.error = undefined;
    __mainRuntimeContext.render();
    try {
      const snap = await __mainRuntimeContext.invoke<SiteAdaptersSnapshot>("reset_site_adapter_overrides");
      if (__mainRuntimeContext.modal === currentModal) {
        currentModal.adaptersSnap = snap;
        currentModal.adaptersJsonDraft = snap.overrideJson ?? "";
      }
    } catch (err) {
      if (__mainRuntimeContext.modal === currentModal) {
        currentModal.error = String(err);
      }
    } finally {
      currentModal.saving = false;
      __mainRuntimeContext.render();
    }
  });

  document.querySelectorAll<HTMLButtonElement>("[data-ext-kind]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "external-agents" || __mainRuntimeContext.modal.saving) return;
      const nextKind = btn.dataset.extKind as ExternalAgentKind | undefined;
      if (nextKind && __mainRuntimeContext.modal.formKind !== nextKind) {
        __mainRuntimeContext.modal.formKind = nextKind;
        __mainRuntimeContext.modal.error = undefined;
        __mainRuntimeContext.render();
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-brain-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "brain" || __mainRuntimeContext.modal.saving) return;
      const next = btn.dataset.brainTab as "model" | "computer" | "mcp" | "gateway" | undefined;
      if (next && __mainRuntimeContext.modal.tab !== next) {
        __mainRuntimeContext.modal.tab = next;
        __mainRuntimeContext.modal.error = undefined;
        __mainRuntimeContext.rerenderPreservingScroll();
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-brain-preset-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "brain" || __mainRuntimeContext.modal.saving) return;
      const pid = btn.dataset.brainPresetId ?? "";
      const preset = __mainRuntimeContext.BRAIN_MODEL_PRESETS.find((p) => p.presetId === pid);
      if (!preset) return;
      if (!__mainRuntimeContext.modal.nameDraft.trim()) __mainRuntimeContext.modal.nameDraft = __mainRuntimeContext.t(preset.name);
      __mainRuntimeContext.modal.baseUrlDraft = preset.baseUrl;
      __mainRuntimeContext.modal.modelDraft = preset.model;
      __mainRuntimeContext.modal.providerPresetDraft = preset.presetId;
      __mainRuntimeContext.modal.supportsVisionDraft = preset.supportsVision;
      __mainRuntimeContext.modal.fetchedModels = [];
      __mainRuntimeContext.modal.error = undefined;
      __mainRuntimeContext.rerenderPreservingScroll();
    });
  });

  document.querySelectorAll<HTMLInputElement>("[data-brain-account-key]").forEach((input) => {
    input.addEventListener("change", () => {
      if (__mainRuntimeContext.modal.kind !== "brain" || __mainRuntimeContext.modal.saving) return;
      const key = input.dataset.brainAccountKey?.trim();
      if (!key) return;
      if (input.checked) {
        if (!__mainRuntimeContext.modal.localBrainKeysDraft.includes(key)) {
          __mainRuntimeContext.modal.localBrainKeysDraft = [...__mainRuntimeContext.modal.localBrainKeysDraft, key];
        }
      } else {
        __mainRuntimeContext.modal.localBrainKeysDraft = __mainRuntimeContext.modal.localBrainKeysDraft.filter((k) => k !== key);
      }
      __mainRuntimeContext.rerenderPreservingScroll();
    });
  });

  document.querySelector("#brain-keys-select-all-btn")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "brain" || __mainRuntimeContext.modal.saving || !__mainRuntimeContext.snapshot) return;
    const isDesktop = !__mainRuntimeContext.isMobilePlatform(__mainRuntimeContext.snapshot.platform);
    const next = new Set(__mainRuntimeContext.modal.localBrainKeysDraft);
    for (const acc of __mainRuntimeContext.getBrainEligibleProtocolAccounts(__mainRuntimeContext.snapshot, [])) {
      next.add(__mainRuntimeContext.makeBrainKeyForAccount(acc.providerId, acc.uuid));
    }
    for (const ext of __mainRuntimeContext.snapshot.externalAgents ?? []) {
      if (!isDesktop && ext.kind === "local_cli") continue;
      if (__mainRuntimeContext.isRemoteHostedAgent(__mainRuntimeContext.snapshot, ext)) continue;
      next.add(__mainRuntimeContext.makeBrainKeyForExternalAgent(ext));
    }
    __mainRuntimeContext.modal.localBrainKeysDraft = Array.from(next);
    __mainRuntimeContext.rerenderPreservingScroll();
  });

  document.querySelector("#brain-keys-clear-btn")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "brain" || __mainRuntimeContext.modal.saving) return;
    if (__mainRuntimeContext.modal.localBrainKeysDraft.length === 0) return;
    __mainRuntimeContext.modal.localBrainKeysDraft = [];
    __mainRuntimeContext.rerenderPreservingScroll();
  });

  document.querySelector<HTMLSelectElement>("#brain-local-pick-select")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "brain") return;
    const picked = (ev.currentTarget as HTMLSelectElement).value || __mainRuntimeContext.MOBILE_BRAIN_AGENT_ID;
    __mainRuntimeContext.modal.localBrainIdDraft = picked;
    const found = (__mainRuntimeContext.snapshot?.externalAgents ?? []).find((a) => a.id === picked);
    if (found) {
      __mainRuntimeContext.modal.nameDraft = found.name;
      __mainRuntimeContext.modal.baseUrlDraft = found.baseUrl;
      __mainRuntimeContext.modal.apiKeyDraft = found.apiKey;
      __mainRuntimeContext.modal.modelDraft = found.model;
      __mainRuntimeContext.modal.providerPresetDraft = found.providerPreset ?? "";
      __mainRuntimeContext.modal.supportsVisionDraft = Boolean(found.supportsVision);
    } else {
      __mainRuntimeContext.modal.nameDraft = __mainRuntimeContext.t("本机内置大脑");
      __mainRuntimeContext.modal.baseUrlDraft = "";
      __mainRuntimeContext.modal.apiKeyDraft = "";
      __mainRuntimeContext.modal.modelDraft = "";
      __mainRuntimeContext.modal.providerPresetDraft = "";
      __mainRuntimeContext.modal.supportsVisionDraft = true;
    }
    __mainRuntimeContext.modal.fetchedModels = [];
    __mainRuntimeContext.modal.error = undefined;
    __mainRuntimeContext.rerenderPreservingScroll();
  });

  document
    .querySelectorAll<HTMLInputElement>(
      "#brain-name-input, #brain-url-input, #brain-key-input, #brain-model-input"
    )
    .forEach((input) => {
      input.addEventListener("input", () => {
        if (__mainRuntimeContext.modal.kind !== "brain") return;
        if (input.id === "brain-name-input") __mainRuntimeContext.modal.nameDraft = input.value;
        else if (input.id === "brain-url-input") __mainRuntimeContext.modal.baseUrlDraft = input.value;
        else if (input.id === "brain-key-input") __mainRuntimeContext.modal.apiKeyDraft = input.value;
        else if (input.id === "brain-model-input") __mainRuntimeContext.modal.modelDraft = input.value;
        if (__mainRuntimeContext.modal.error) {
          __mainRuntimeContext.modal.error = undefined;
          document.querySelector("#modal-error-box")?.remove();
        }
      });
    });

  document.querySelector("#brain-fetch-models-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "brain" || cur.saving || cur.fetchingModels) return;
    cur.fetchingModels = true;
    cur.error = undefined;
    __mainRuntimeContext.rerenderPreservingScroll();
    try {
      const models = await __mainRuntimeContext.invoke<string[]>("fetch_openai_models", {
        baseUrl: cur.baseUrlDraft.trim(),
        apiKey: cur.apiKeyDraft.trim(),
      });
      if (__mainRuntimeContext.modal === cur) {
        cur.fetchedModels = models;
        if (!cur.modelDraft.trim() && models.length > 0) {
          cur.modelDraft = models[0];
        }
      }
    } catch (err) {
      if (__mainRuntimeContext.modal === cur) cur.error = String(err);
    } finally {
      cur.fetchingModels = false;
      if (__mainRuntimeContext.modal === cur) __mainRuntimeContext.rerenderPreservingScroll();
    }
  });

  document.querySelector<HTMLSelectElement>("#brain-model-select")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "brain") return;
    const picked = (ev.currentTarget as HTMLSelectElement).value.trim();
    if (picked) {
      __mainRuntimeContext.modal.modelDraft = picked;
      const inp = document.querySelector<HTMLInputElement>("#brain-model-input");
      if (inp) inp.value = picked;
    }
  });

  document.querySelector<HTMLInputElement>("#brain-vision-checkbox")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "brain") return;
    __mainRuntimeContext.modal.supportsVisionDraft = (ev.currentTarget as HTMLInputElement).checked;
  });

  document.querySelector("#brain-open-direct-btn")?.addEventListener("click", async () => {
    if (__mainRuntimeContext.modal.kind !== "brain" || __mainRuntimeContext.modal.saving) return;
    const channelId = __mainRuntimeContext.getLocalBrainChannelId(state);
    __mainRuntimeContext.cueStageError = "";
    __mainRuntimeContext.viewMode = "provider";
    await __mainRuntimeContext.setModal({ kind: "none" });
    const ok = await __mainRuntimeContext.callCommand("switch_account", { providerId: "api", uuid: channelId }, null);
    if (ok && __mainRuntimeContext.isMobilePlatform(state.platform)) {
      await __mainRuntimeContext.setModal({ kind: "cue-auth", providerId: "api", uuid: channelId });
    }
  });

  document.querySelector("#brain-open-external-btn")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "brain" || __mainRuntimeContext.modal.saving) return;
    void __mainRuntimeContext.openExternalAgentsModal();
  });

  document.querySelector("#brain-save-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "brain" || cur.saving) return;
    const hasModelInput = Boolean(cur.baseUrlDraft.trim() || cur.modelDraft.trim());
    if (hasModelInput && (!cur.baseUrlDraft.trim() || !cur.modelDraft.trim())) {
      cur.tab = "model";
      cur.error = __mainRuntimeContext.t("请填写完整的 Base URL 和模型名称");
      __mainRuntimeContext.rerenderPreservingScroll();
      return;
    }
    cur.saving = true;
    cur.error = undefined;
    __mainRuntimeContext.rerenderPreservingScroll();
    try {
      const isDesktop = !__mainRuntimeContext.isMobilePlatform(state.platform);
      const targetBrainId =
        cur.localBrainIdDraft?.trim() || (isDesktop ? __mainRuntimeContext.BUILTIN_BRAIN_AGENT_ID : __mainRuntimeContext.MOBILE_BRAIN_AGENT_ID);
      if (hasModelInput) {
        const saved = await __mainRuntimeContext.callCommand("upsert_external_agent", {
          id: targetBrainId,
          kind: "openai_api",
          name: cur.nameDraft.trim() || (isDesktop ? __mainRuntimeContext.t("内置大脑") : __mainRuntimeContext.t("本机内置大脑")),
          baseUrl: cur.baseUrlDraft.trim(),
          apiKey: cur.apiKeyDraft.trim(),
          model: cur.modelDraft.trim(),
          command: "",
          args: [],
          workdir: null,
          providerPreset: cur.providerPresetDraft || null,
          supportsVision: cur.supportsVisionDraft,
          enableComputerUse: isDesktop ? cur.cuEnabledDraft : false,
        });
        if (!saved) return;
      }
      if (isDesktop) {
        const blocklist = cur.cuBlocklistDraft
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("update_computer_use_settings", {
          settings: {
            enabled: cur.cuEnabledDraft,
            approvalMode: cur.cuApprovalModeDraft,
            maxSteps: cur.cuMaxStepsDraft,
            appBlocklist: blocklist,
            appAllowlist: __mainRuntimeContext.snapshot?.settings.computerUse?.appAllowlist ?? [],
            allowRemoteControl: cur.cuAllowRemoteControlDraft,
            serializeShellAndFile: cur.cuSerializeShellFileDraft,
            localBrainAgentId: hasModelInput ? targetBrainId : (cur.localBrainIdDraft || null),
            localBrainAgentKeys: cur.localBrainKeysDraft,
          },
        });
      } else {
        const prevCu = __mainRuntimeContext.snapshot?.settings.computerUse;
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("update_computer_use_settings", {
          settings: {
            enabled: prevCu?.enabled ?? false,
            approvalMode: prevCu?.approvalMode ?? "auto_gui_ask_shell",
            maxSteps: prevCu?.maxSteps ?? 0,
            appBlocklist: prevCu?.appBlocklist ?? [],
            appAllowlist: prevCu?.appAllowlist ?? [],
            allowRemoteControl: prevCu?.allowRemoteControl ?? false,
            serializeShellAndFile: prevCu?.serializeShellAndFile ?? false,
            localBrainAgentId: hasModelInput ? targetBrainId : (cur.localBrainIdDraft || null),
            localBrainAgentKeys: cur.localBrainKeysDraft,
          },
        });
      }
      if (__mainRuntimeContext.modal === cur) {
        await __mainRuntimeContext.setModal({ kind: "none" });
        __mainRuntimeContext.showInlineNotice(__mainRuntimeContext.t("内置大脑配置已保存"));
      }
    } catch (err) {
      if (__mainRuntimeContext.modal === cur) cur.error = String(err);
    } finally {
      cur.saving = false;
      if (__mainRuntimeContext.modal === cur) __mainRuntimeContext.rerenderPreservingScroll();
    }
  });

  document.querySelectorAll<HTMLButtonElement>("[data-ext-preset-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "external-agents" || __mainRuntimeContext.modal.saving) return;
      const idx = Number(btn.dataset.extPresetIdx ?? "-1");
      const preset = __mainRuntimeContext.EXTERNAL_AGENT_PRESETS[idx];
      if (!preset) return;
      __mainRuntimeContext.modal.formKind = preset.kind;
      __mainRuntimeContext.modal.nameDraft = preset.name;
      __mainRuntimeContext.modal.baseUrlDraft = preset.baseUrl ?? "";
      __mainRuntimeContext.modal.modelDraft = preset.model ?? "";
      __mainRuntimeContext.modal.commandDraft = preset.command ?? "";
      __mainRuntimeContext.modal.argsDraft = preset.args ?? "";
      __mainRuntimeContext.modal.providerPresetDraft = preset.presetId;
      __mainRuntimeContext.modal.supportsVisionDraft = preset.supportsVision;
      __mainRuntimeContext.modal.fetchedModels = [];
      __mainRuntimeContext.modal.error = undefined;
      __mainRuntimeContext.render();
    });
  });

  document.querySelector("#ext-agent-fetch-models-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "external-agents" || cur.saving || cur.fetchingModels) return;
    cur.fetchingModels = true;
    cur.error = undefined;
    __mainRuntimeContext.rerenderPreservingScroll();
    try {
      const models = await __mainRuntimeContext.invoke<string[]>("fetch_openai_models", {
        baseUrl: cur.baseUrlDraft.trim(),
        apiKey: cur.apiKeyDraft.trim(),
      });
      if (__mainRuntimeContext.modal === cur) {
        cur.fetchedModels = models;
        if (!cur.modelDraft.trim() && models.length > 0) {
          cur.modelDraft = models[0];
        }
      }
    } catch (err) {
      if (__mainRuntimeContext.modal === cur) cur.error = String(err);
    } finally {
      cur.fetchingModels = false;
      if (__mainRuntimeContext.modal === cur) __mainRuntimeContext.rerenderPreservingScroll();
    }
  });

  document.querySelector<HTMLSelectElement>("#ext-agent-model-select")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "external-agents") return;
    const picked = (ev.currentTarget as HTMLSelectElement).value.trim();
    if (picked) {
      __mainRuntimeContext.modal.modelDraft = picked;
      const inp = document.querySelector<HTMLInputElement>("#ext-agent-model-input");
      if (inp) inp.value = picked;
    }
  });

  document.querySelector<HTMLInputElement>("#ext-agent-vision-checkbox")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "external-agents") return;
    __mainRuntimeContext.modal.supportsVisionDraft = (ev.currentTarget as HTMLInputElement).checked;
  });

  document.querySelector<HTMLInputElement>("#ext-agent-cu-checkbox")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "external-agents") return;
    __mainRuntimeContext.modal.enableComputerUseDraft = (ev.currentTarget as HTMLInputElement).checked;
  });

  document.querySelector<HTMLInputElement>("#cu-enabled-checkbox")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "brain") return;
    __mainRuntimeContext.modal.cuEnabledDraft = (ev.currentTarget as HTMLInputElement).checked;
  });

  document.querySelector<HTMLInputElement>("#cu-remote-control-checkbox")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "brain") return;
    __mainRuntimeContext.modal.cuAllowRemoteControlDraft = (ev.currentTarget as HTMLInputElement).checked;
  });

  document.querySelector<HTMLInputElement>("#cu-serialize-shell-file-checkbox")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "brain") return;
    __mainRuntimeContext.modal.cuSerializeShellFileDraft = (ev.currentTarget as HTMLInputElement).checked;
  });

  document.querySelector("#cu-refresh-queue-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "brain") return;
    try {
      const q = await __mainRuntimeContext.invoke<DesktopQueueStatus>("get_desktop_queue_status");
      if (__mainRuntimeContext.modal === cur) {
        cur.cuQueueStatus = q;
        __mainRuntimeContext.rerenderPreservingScroll();
      }
    } catch {}
  });

  document.querySelector<HTMLSelectElement>("#cu-approval-select")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "brain") return;
    __mainRuntimeContext.modal.cuApprovalModeDraft = (ev.currentTarget as HTMLSelectElement).value as ComputerUseApprovalMode;
  });

  document.querySelector<HTMLInputElement>("#cu-max-steps-input")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "brain") return;
    const raw = (ev.currentTarget as HTMLInputElement).value.trim();
    if (!raw) {
      __mainRuntimeContext.modal.cuMaxStepsDraft = 0;
      return;
    }
    const val = Number(raw);
    if (Number.isFinite(val)) __mainRuntimeContext.modal.cuMaxStepsDraft = Math.max(0, Math.min(100, Math.round(val)));
  });

  document.querySelector<HTMLTextAreaElement>("#cu-blocklist-input")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "brain") return;
    __mainRuntimeContext.modal.cuBlocklistDraft = (ev.currentTarget as HTMLTextAreaElement).value;
  });

  document.querySelector("#cu-refresh-perms-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "brain") return;
    try {
      const perms = await __mainRuntimeContext.invoke<DesktopPermissionStatus>("check_desktop_control_permissions");
      if (__mainRuntimeContext.modal === cur) {
        cur.cuPerms = perms;
        __mainRuntimeContext.rerenderPreservingScroll();
      }
    } catch (err) {
      if (__mainRuntimeContext.modal === cur) {
        cur.error = String(err);
        __mainRuntimeContext.rerenderPreservingScroll();
      }
    }
  });

  document.querySelector("#cu-open-screen-perm-btn")?.addEventListener("click", () => {
    void __mainRuntimeContext.invoke("open_desktop_permission_settings", { kind: "screen_recording" }).catch(() => {});
  });

  document.querySelector("#cu-open-ax-perm-btn")?.addEventListener("click", () => {
    void __mainRuntimeContext.invoke("open_desktop_permission_settings", { kind: "accessibility" }).catch(() => {});
  });

  document.querySelector("#desktop-control-stop-btn")?.addEventListener("click", () => {
    void __mainRuntimeContext.invoke("stop_desktop_control").catch(() => {});
  });

  document.querySelector<HTMLInputElement>("#mcp-local-enabled")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "brain") return;
    __mainRuntimeContext.modal.localMcpEnabledDraft = (ev.currentTarget as HTMLInputElement).checked;
  });
  document.querySelector<HTMLInputElement>("#mcp-local-port")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "brain") return;
    const val = Number((ev.currentTarget as HTMLInputElement).value);
    if (Number.isFinite(val)) __mainRuntimeContext.modal.localMcpPortDraft = Math.round(val);
  });
  const saveLocalMcp = async (regenerateToken: boolean) => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "brain" || cur.saving) return;
    cur.saving = true;
    cur.error = undefined;
    __mainRuntimeContext.rerenderPreservingScroll();
    try {
      const st = await __mainRuntimeContext.invoke<LocalMcpStatus>("update_local_mcp_server", {
        enabled: cur.localMcpEnabledDraft,
        port: Math.max(1024, Math.min(65535, cur.localMcpPortDraft || 19732)),
        regenerateToken,
      });
      if (__mainRuntimeContext.modal === cur) {
        cur.localMcpStatus = st;
        cur.localMcpEnabledDraft = st.enabled;
        cur.localMcpPortDraft = st.port;
        __mainRuntimeContext.showInlineNotice(regenerateToken ? __mainRuntimeContext.t("本地 MCP 密钥已重置") : __mainRuntimeContext.t("本地 MCP 服务配置已保存"));
      }
    } catch (err) {
      if (__mainRuntimeContext.modal === cur) cur.error = String(err);
    } finally {
      cur.saving = false;
      if (__mainRuntimeContext.modal === cur) __mainRuntimeContext.rerenderPreservingScroll();
    }
  };
  document.querySelector("#mcp-local-save-btn")?.addEventListener("click", () => {
    void saveLocalMcp(false);
  });
  document.querySelector("#mcp-local-regen-btn")?.addEventListener("click", () => {
    void saveLocalMcp(true);
  });
  document.querySelector("#mcp-local-copy-cfg-btn")?.addEventListener("click", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "brain") return;
    const st = __mainRuntimeContext.modal.localMcpStatus;
    const endpoint = st?.endpoint || `http://127.0.0.1:${__mainRuntimeContext.modal.localMcpPortDraft || 19732}/mcp`;
    const token = st?.token || "";
    const jsonSnippet = JSON.stringify(
      {
        mcpServers: {
          "diehao-desktop": {
            type: "http",
            url: endpoint,
            headers: token ? { Authorization: `Bearer ${token}` } : {},
          },
        },
      },
      null,
      2
    );
    void __mainRuntimeContext.copyTextWithFlash(jsonSnippet, ev.currentTarget as HTMLButtonElement);
    __mainRuntimeContext.showInlineNotice(__mainRuntimeContext.t("已复制 MCP 配置 JSON"));
  });

  document.querySelectorAll<HTMLButtonElement>("[data-mcp-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "brain" || __mainRuntimeContext.modal.saving) return;
      const kind = btn.dataset.mcpPreset;
      if (kind === "playwright") {
        __mainRuntimeContext.modal.mcpNameDraft = "Playwright";
        __mainRuntimeContext.modal.mcpTransportDraft = "stdio";
        __mainRuntimeContext.modal.mcpCommandDraft = "npx";
        __mainRuntimeContext.modal.mcpArgsDraft = "-y @playwright/mcp@latest";
      } else if (kind === "filesystem") {
        __mainRuntimeContext.modal.mcpNameDraft = "Filesystem";
        __mainRuntimeContext.modal.mcpTransportDraft = "stdio";
        __mainRuntimeContext.modal.mcpCommandDraft = "npx";
        __mainRuntimeContext.modal.mcpArgsDraft = "-y @modelcontextprotocol/server-filesystem ~/Desktop";
      } else if (kind === "http") {
        __mainRuntimeContext.modal.mcpNameDraft = "HTTP MCP";
        __mainRuntimeContext.modal.mcpTransportDraft = "http";
        __mainRuntimeContext.modal.mcpUrlDraft = "http://127.0.0.1:8931/mcp";
        __mainRuntimeContext.modal.mcpTokenDraft = "";
      }
      __mainRuntimeContext.modal.error = undefined;
      __mainRuntimeContext.rerenderPreservingScroll();
    });
  });

  document.querySelector<HTMLSelectElement>("#mcp-srv-transport")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "brain") return;
    __mainRuntimeContext.modal.mcpTransportDraft = (ev.currentTarget as HTMLSelectElement).value as McpTransportKind;
    __mainRuntimeContext.rerenderPreservingScroll();
  });
  document
    .querySelectorAll<HTMLInputElement>("#mcp-srv-name, #mcp-srv-cmd, #mcp-srv-args, #mcp-srv-url, #mcp-srv-token")
    .forEach((inp) => {
      inp.addEventListener("input", () => {
        if (__mainRuntimeContext.modal.kind !== "brain") return;
        if (inp.id === "mcp-srv-name") __mainRuntimeContext.modal.mcpNameDraft = inp.value;
        else if (inp.id === "mcp-srv-cmd") __mainRuntimeContext.modal.mcpCommandDraft = inp.value;
        else if (inp.id === "mcp-srv-args") __mainRuntimeContext.modal.mcpArgsDraft = inp.value;
        else if (inp.id === "mcp-srv-url") __mainRuntimeContext.modal.mcpUrlDraft = inp.value;
        else if (inp.id === "mcp-srv-token") __mainRuntimeContext.modal.mcpTokenDraft = inp.value;
      });
    });

  document.querySelector("#mcp-srv-add-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "brain" || cur.saving) return;
    cur.saving = true;
    cur.error = undefined;
    __mainRuntimeContext.rerenderPreservingScroll();
    try {
      const cfg: McpServerConfig = {
        id: "",
        name: cur.mcpNameDraft.trim(),
        enabled: true,
        transport: cur.mcpTransportDraft,
        command: cur.mcpCommandDraft.trim(),
        args: cur.mcpArgsDraft.trim() ? cur.mcpArgsDraft.trim().split(/\s+/) : [],
        url: cur.mcpUrlDraft.trim(),
        bearerToken: cur.mcpTokenDraft.trim(),
      };
      __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("upsert_mcp_server", { config: cfg });
      if (__mainRuntimeContext.modal === cur) {
        cur.mcpNameDraft = "";
        cur.mcpCommandDraft = "";
        cur.mcpArgsDraft = "";
        cur.mcpUrlDraft = "";
        cur.mcpTokenDraft = "";
      }
    } catch (err) {
      if (__mainRuntimeContext.modal === cur) cur.error = String(err);
    } finally {
      cur.saving = false;
      if (__mainRuntimeContext.modal === cur) __mainRuntimeContext.rerenderPreservingScroll();
    }
  });

  document.querySelectorAll<HTMLInputElement>("[data-mcp-toggle-id]").forEach((cb) => {
    cb.addEventListener("change", async () => {
      const cur = __mainRuntimeContext.modal;
      if (cur.kind !== "brain" || cur.saving) return;
      const id = cb.dataset.mcpToggleId;
      const srv = state.settings.mcpServers?.find((s) => s.id === id);
      if (!srv) return;
      try {
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("upsert_mcp_server", {
          config: { ...srv, enabled: cb.checked },
        });
        if (__mainRuntimeContext.modal === cur) __mainRuntimeContext.rerenderPreservingScroll();
      } catch (err) {
        if (__mainRuntimeContext.modal === cur) {
          cur.error = String(err);
          __mainRuntimeContext.rerenderPreservingScroll();
        }
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-mcp-test-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const cur = __mainRuntimeContext.modal;
      if (cur.kind !== "brain") return;
      const id = btn.dataset.mcpTestId;
      const srv = state.settings.mcpServers?.find((s) => s.id === id);
      if (!srv || cur.mcpTestingId) return;
      cur.mcpTestingId = srv.id;
      cur.error = undefined;
      __mainRuntimeContext.rerenderPreservingScroll();
      try {
        const res = await __mainRuntimeContext.invoke<McpToolTestResult>("test_mcp_server", { config: srv });
        if (__mainRuntimeContext.modal === cur) cur.mcpTestResults[srv.id] = res;
      } catch (err) {
        if (__mainRuntimeContext.modal === cur) {
          cur.mcpTestResults[srv.id] = { ok: false, tools: [], error: String(err) };
        }
      } finally {
        if (__mainRuntimeContext.modal === cur) {
          cur.mcpTestingId = null;
          __mainRuntimeContext.rerenderPreservingScroll();
        }
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-mcp-del-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const cur = __mainRuntimeContext.modal;
      if (cur.kind !== "brain" || cur.saving) return;
      const id = btn.dataset.mcpDelId;
      if (!id) return;
      try {
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("delete_mcp_server", { id });
        if (__mainRuntimeContext.modal === cur) __mainRuntimeContext.rerenderPreservingScroll();
      } catch (err) {
        if (__mainRuntimeContext.modal === cur) {
          cur.error = String(err);
          __mainRuntimeContext.rerenderPreservingScroll();
        }
      }
    });
  });

  const persistLocalGateway = async (
    poolsOverride?: LocalGatewayPool[],
    regenerateKey = false,
    successNotice?: string
  ): Promise<boolean> => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "brain" || cur.saving) return false;
    cur.saving = true;
    cur.error = undefined;
    __mainRuntimeContext.rerenderPreservingScroll();
    try {
      const existingGw = __mainRuntimeContext.snapshot?.settings.localGateway;
      const cfg: LocalGatewayConfig = {
        enabled: cur.gwEnabledDraft,
        port: Math.max(1024, Math.min(65535, cur.gwPortDraft || 19735)),
        allowLan: cur.gwAllowLanDraft,
        apiKey: cur.gwStatus?.apiKey || existingGw?.apiKey || "",
        pools: poolsOverride ?? existingGw?.pools ?? [],
      };
      const st = await __mainRuntimeContext.invoke<LocalGatewayStatus>("plugin:pro|update_local_gateway_config", {
        config: cfg,
        regenerateKey,
      });
      __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("get_manager_state");
      if (__mainRuntimeContext.modal === cur) {
        cur.gwStatus = st;
        cur.gwEnabledDraft = st.enabled;
        cur.gwPortDraft = st.port;
        cur.gwAllowLanDraft = st.allowLan;
        __mainRuntimeContext.showInlineNotice(successNotice || (regenerateKey ? __mainRuntimeContext.t("网关密钥已重置") : __mainRuntimeContext.t("网关配置已保存")));
      }
      return true;
    } catch (err) {
      if (__mainRuntimeContext.modal === cur) cur.error = String(err);
      return false;
    } finally {
      cur.saving = false;
      if (__mainRuntimeContext.modal === cur) __mainRuntimeContext.rerenderPreservingScroll();
    }
  };

  document.querySelector<HTMLInputElement>("#gw-enabled-checkbox")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "brain") return;
    __mainRuntimeContext.modal.gwEnabledDraft = (ev.currentTarget as HTMLInputElement).checked;
  });
  document.querySelector<HTMLInputElement>("#gw-allow-lan-checkbox")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "brain") return;
    __mainRuntimeContext.modal.gwAllowLanDraft = (ev.currentTarget as HTMLInputElement).checked;
  });
  document.querySelector<HTMLInputElement>("#gw-port-input")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "brain") return;
    const val = Number((ev.currentTarget as HTMLInputElement).value);
    if (Number.isFinite(val)) __mainRuntimeContext.modal.gwPortDraft = Math.round(val);
  });
  document.querySelector("#gw-save-btn")?.addEventListener("click", () => {
    void persistLocalGateway(undefined, false);
  });
  document.querySelector("#gw-regen-key-btn")?.addEventListener("click", () => {
    void persistLocalGateway(undefined, true);
  });
  document.querySelector("#gw-toggle-key-btn")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "brain") return;
    __mainRuntimeContext.modal.gwShowKey = !__mainRuntimeContext.modal.gwShowKey;
    __mainRuntimeContext.rerenderPreservingScroll();
  });
  document.querySelector("#gw-copy-url-btn")?.addEventListener("click", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "brain") return;
    const url = __mainRuntimeContext.modal.gwStatus?.baseUrl || `http://127.0.0.1:${__mainRuntimeContext.modal.gwPortDraft || 19735}/v1`;
    void __mainRuntimeContext.copyTextWithFlash(url, ev.currentTarget as HTMLButtonElement);
    __mainRuntimeContext.showInlineNotice(__mainRuntimeContext.t("已复制网关 Base URL"));
  });
  document.querySelector("#gw-copy-key-btn")?.addEventListener("click", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "brain") return;
    const key = __mainRuntimeContext.modal.gwStatus?.apiKey || state.settings.localGateway?.apiKey || "";
    if (!key) {
      __mainRuntimeContext.showInlineNotice(__mainRuntimeContext.t("请先点击「保存网关配置」生成密钥"));
      return;
    }
    void __mainRuntimeContext.copyTextWithFlash(key, ev.currentTarget as HTMLButtonElement);
    __mainRuntimeContext.showInlineNotice(__mainRuntimeContext.t("已复制网关 API Key"));
  });
  document.querySelector("#gw-copy-curl-btn")?.addEventListener("click", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "brain") return;
    const base = __mainRuntimeContext.modal.gwStatus?.baseUrl || `http://127.0.0.1:${__mainRuntimeContext.modal.gwPortDraft || 19735}/v1`;
    const key = __mainRuntimeContext.modal.gwStatus?.apiKey || state.settings.localGateway?.apiKey || "YOUR_API_KEY";
    const poolAlias = state.settings.localGateway?.pools.find((p) => p.enabled)?.modelAlias || "muse-pool";
    const snippet = `curl ${base}/chat/completions \\\n  -H "Authorization: Bearer ${key}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${poolAlias}","stream":true,"messages":[{"role":"user","content":"你好，请简短自我介绍"}]}'`;
    void __mainRuntimeContext.copyTextWithFlash(snippet, ev.currentTarget as HTMLButtonElement);
    __mainRuntimeContext.showInlineNotice(__mainRuntimeContext.t("已复制 curl 调用示例"));
  });

  document.querySelector<HTMLInputElement>("#gw-pool-name-input")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "brain") return;
    __mainRuntimeContext.modal.gwPoolNameDraft = (ev.currentTarget as HTMLInputElement).value;
  });
  document.querySelector<HTMLInputElement>("#gw-pool-alias-input")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "brain") return;
    __mainRuntimeContext.modal.gwPoolAliasDraft = (ev.currentTarget as HTMLInputElement).value;
  });
  document.querySelector<HTMLSelectElement>("#gw-pool-strategy-select")?.addEventListener("change", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "brain") return;
    __mainRuntimeContext.modal.gwPoolStrategyDraft = (ev.currentTarget as HTMLSelectElement).value as GatewayRoutingStrategy;
  });
  document.querySelectorAll<HTMLInputElement>("[data-gw-account-key]").forEach((cb) => {
    cb.addEventListener("change", () => {
      if (__mainRuntimeContext.modal.kind !== "brain" || __mainRuntimeContext.modal.saving) return;
      const k = cb.dataset.gwAccountKey?.trim();
      if (!k) return;
      if (cb.checked) {
        if (!__mainRuntimeContext.modal.gwPoolKeysDraft.includes(k)) {
          __mainRuntimeContext.modal.gwPoolKeysDraft = [...__mainRuntimeContext.modal.gwPoolKeysDraft, k];
        }
      } else {
        __mainRuntimeContext.modal.gwPoolKeysDraft = __mainRuntimeContext.modal.gwPoolKeysDraft.filter((x) => x !== k);
      }
      __mainRuntimeContext.rerenderPreservingScroll();
    });
  });
  document.querySelector("#gw-pool-select-all-btn")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "brain" || __mainRuntimeContext.modal.saving) return;
    __mainRuntimeContext.modal.gwPoolKeysDraft = state.accounts
      .filter((a) => __mainRuntimeContext.BRAIN_PROTOCOL_PROVIDERS.has(a.providerId) && a.authState !== "logged_out")
      .map((a) => __mainRuntimeContext.makeBrainKeyForAccount(a.providerId, a.uuid));
    __mainRuntimeContext.rerenderPreservingScroll();
  });
  document.querySelector("#gw-pool-clear-btn")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "brain" || __mainRuntimeContext.modal.saving || __mainRuntimeContext.modal.gwPoolKeysDraft.length === 0) return;
    __mainRuntimeContext.modal.gwPoolKeysDraft = [];
    __mainRuntimeContext.rerenderPreservingScroll();
  });
  document.querySelector("#gw-pool-cancel-edit-btn")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "brain" || __mainRuntimeContext.modal.saving) return;
    __mainRuntimeContext.modal.gwEditingPoolId = null;
    __mainRuntimeContext.modal.gwPoolNameDraft = "";
    __mainRuntimeContext.modal.gwPoolAliasDraft = "";
    __mainRuntimeContext.modal.gwPoolStrategyDraft = "round_robin";
    __mainRuntimeContext.modal.gwPoolKeysDraft = [];
    __mainRuntimeContext.modal.error = undefined;
    __mainRuntimeContext.rerenderPreservingScroll();
  });
  document.querySelector("#gw-pool-submit-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "brain" || cur.saving) return;
    const alias = cur.gwPoolAliasDraft.trim();
    const name = cur.gwPoolNameDraft.trim() || alias;
    if (!alias) {
      cur.error = __mainRuntimeContext.t("请填写对外 Model 别名（如 muse-pool）");
      __mainRuntimeContext.rerenderPreservingScroll();
      return;
    }
    if (cur.gwPoolKeysDraft.length === 0) {
      cur.error = __mainRuntimeContext.t("请至少勾选 1 个已登录协议账号");
      __mainRuntimeContext.rerenderPreservingScroll();
      return;
    }
    const oldPools = [...(__mainRuntimeContext.snapshot?.settings.localGateway?.pools ?? [])];
    const nextPool: LocalGatewayPool = {
      id: cur.gwEditingPoolId || `pool-${Date.now().toString(36)}`,
      name,
      modelAlias: alias,
      enabled: true,
      strategy: cur.gwPoolStrategyDraft,
      accountKeys: [...cur.gwPoolKeysDraft],
    };
    const idx = cur.gwEditingPoolId ? oldPools.findIndex((p) => p.id === cur.gwEditingPoolId) : -1;
    if (idx >= 0) {
      nextPool.enabled = oldPools[idx].enabled;
      oldPools[idx] = nextPool;
    } else {
      oldPools.push(nextPool);
    }
    const ok = await persistLocalGateway(
      oldPools,
      false,
      idx >= 0 ? __mainRuntimeContext.t("网关账号池已更新") : __mainRuntimeContext.t("已添加网关账号池")
    );
    if (ok && __mainRuntimeContext.modal === cur) {
      cur.gwEditingPoolId = null;
      cur.gwPoolNameDraft = "";
      cur.gwPoolAliasDraft = "";
      cur.gwPoolStrategyDraft = "round_robin";
      cur.gwPoolKeysDraft = [];
      __mainRuntimeContext.rerenderPreservingScroll();
    }
  });

  document.querySelectorAll<HTMLInputElement>("[data-gw-pool-toggle-id]").forEach((cb) => {
    cb.addEventListener("change", async () => {
      if (__mainRuntimeContext.modal.kind !== "brain" || __mainRuntimeContext.modal.saving) return;
      const id = cb.dataset.gwPoolToggleId;
      const oldPools = __mainRuntimeContext.snapshot?.settings.localGateway?.pools ?? [];
      const nextPools = oldPools.map((p) => (p.id === id ? { ...p, enabled: cb.checked } : p));
      await persistLocalGateway(nextPools, false, __mainRuntimeContext.t("网关账号池状态已更新"));
    });
  });
  document.querySelectorAll<HTMLButtonElement>("[data-gw-pool-edit-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "brain" || __mainRuntimeContext.modal.saving) return;
      const id = btn.dataset.gwPoolEditId;
      const pool = __mainRuntimeContext.snapshot?.settings.localGateway?.pools.find((p) => p.id === id);
      if (!pool) return;
      __mainRuntimeContext.modal.gwEditingPoolId = pool.id;
      __mainRuntimeContext.modal.gwPoolNameDraft = pool.name;
      __mainRuntimeContext.modal.gwPoolAliasDraft = pool.modelAlias;
      __mainRuntimeContext.modal.gwPoolStrategyDraft = pool.strategy;
      __mainRuntimeContext.modal.gwPoolKeysDraft = [...pool.accountKeys];
      __mainRuntimeContext.modal.error = undefined;
      __mainRuntimeContext.rerenderPreservingScroll();
    });
  });
  document.querySelectorAll<HTMLButtonElement>("[data-gw-pool-del-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (__mainRuntimeContext.modal.kind !== "brain" || __mainRuntimeContext.modal.saving) return;
      const id = btn.dataset.gwPoolDelId;
      const nextPools = (__mainRuntimeContext.snapshot?.settings.localGateway?.pools ?? []).filter((p) => p.id !== id);
      if (__mainRuntimeContext.modal.gwEditingPoolId === id) {
        __mainRuntimeContext.modal.gwEditingPoolId = null;
      }
      await persistLocalGateway(nextPools, false, __mainRuntimeContext.t("已删除网关账号池"));
    });
  });
  document.querySelectorAll<HTMLButtonElement>("[data-gw-pool-test-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const cur = __mainRuntimeContext.modal;
      if (cur.kind !== "brain" || cur.gwPoolTestingId) return;
      const id = btn.dataset.gwPoolTestId;
      if (!id) return;
      cur.gwPoolTestingId = id;
      cur.error = undefined;
      __mainRuntimeContext.rerenderPreservingScroll();
      try {
        const res = await __mainRuntimeContext.invoke<LocalGatewayPoolTestResult>("plugin:pro|test_local_gateway_pool", {
          poolId: id,
        });
        if (__mainRuntimeContext.modal === cur) cur.gwPoolTestResults[id] = res;
      } catch (err) {
        if (__mainRuntimeContext.modal === cur) {
          cur.gwPoolTestResults[id] = {
            ok: false,
            latencyMs: 0,
            error: String(err),
          };
        }
      } finally {
        if (__mainRuntimeContext.modal === cur) {
          cur.gwPoolTestingId = null;
          __mainRuntimeContext.rerenderPreservingScroll();
        }
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-ext-direct-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (__mainRuntimeContext.modal.kind !== "external-agents" || __mainRuntimeContext.modal.saving) return;
      const eid = btn.dataset.extDirectId;
      const ext = (state.externalAgents ?? []).find((a) => a.id === eid);
      if (!ext) return;
      const pid: ProviderId = ext.kind === "openai_api" ? "api" : "cli";
      __mainRuntimeContext.cueStageError = "";
      __mainRuntimeContext.viewMode = "provider";
      await __mainRuntimeContext.setModal({ kind: "none" });
      const ok = await __mainRuntimeContext.callCommand("switch_account", { providerId: pid, uuid: ext.id }, null);
      if (ok && __mainRuntimeContext.isMobilePlatform(state.platform)) {
        await __mainRuntimeContext.setModal({ kind: "cue-auth", providerId: pid, uuid: ext.id });
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-edit-ext-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "external-agents" || __mainRuntimeContext.modal.saving) return;
      const eid = btn.dataset.editExtId;
      const ext = (state.externalAgents ?? []).find((a) => a.id === eid);
      if (!ext) return;
      __mainRuntimeContext.modal.editingId = ext.id;
      __mainRuntimeContext.modal.formKind = ext.kind;
      __mainRuntimeContext.modal.nameDraft = ext.name;
      __mainRuntimeContext.modal.baseUrlDraft = ext.baseUrl;
      __mainRuntimeContext.modal.apiKeyDraft = ext.apiKey;
      __mainRuntimeContext.modal.modelDraft = ext.model;
      __mainRuntimeContext.modal.commandDraft = ext.command;
      __mainRuntimeContext.modal.argsDraft = ext.args.join(" ");
      __mainRuntimeContext.modal.workdirDraft = ext.workdir ?? "";
      __mainRuntimeContext.modal.providerPresetDraft = ext.providerPreset ?? "";
      __mainRuntimeContext.modal.supportsVisionDraft = Boolean(ext.supportsVision);
      __mainRuntimeContext.modal.enableComputerUseDraft = Boolean(ext.enableComputerUse);
      __mainRuntimeContext.modal.fetchedModels = [];
      __mainRuntimeContext.modal.error = undefined;
      __mainRuntimeContext.render();
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-delete-ext-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (__mainRuntimeContext.modal.kind !== "external-agents" || __mainRuntimeContext.modal.saving) return;
      const eid = btn.dataset.deleteExtId;
      if (!eid) return;
      const currentModal = __mainRuntimeContext.modal;
      currentModal.saving = true;
      currentModal.error = undefined;
      __mainRuntimeContext.render();
      try {
        const deleted = await __mainRuntimeContext.callCommand("delete_external_agent", { id: eid });
        if (deleted && __mainRuntimeContext.modal === currentModal && currentModal.editingId === eid) {
          currentModal.editingId = null;
          currentModal.nameDraft = "";
          currentModal.baseUrlDraft = "";
          currentModal.apiKeyDraft = "";
          currentModal.modelDraft = "";
          currentModal.commandDraft = "";
          currentModal.argsDraft = "";
          currentModal.workdirDraft = "";
        }
      } finally {
        currentModal.saving = false;
        __mainRuntimeContext.render();
      }
    });
  });

  document.querySelector("#ext-agent-cancel-edit-btn")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "external-agents" || __mainRuntimeContext.modal.saving) return;
    __mainRuntimeContext.modal.editingId = null;
    __mainRuntimeContext.modal.nameDraft = "";
    __mainRuntimeContext.modal.baseUrlDraft = "";
    __mainRuntimeContext.modal.apiKeyDraft = "";
    __mainRuntimeContext.modal.modelDraft = "";
    __mainRuntimeContext.modal.commandDraft = "";
    __mainRuntimeContext.modal.argsDraft = "";
    __mainRuntimeContext.modal.workdirDraft = "";
    __mainRuntimeContext.modal.error = undefined;
    __mainRuntimeContext.render();
  });

  document
    .querySelector<HTMLInputElement>("#modal-lightweight-toggle")
    ?.addEventListener("change", (ev) => {
      if (__mainRuntimeContext.modal.kind !== "rename") return;
      __mainRuntimeContext.modal.lightweightChat = (ev.target as HTMLInputElement).checked;
    });

  document
    .querySelectorAll<HTMLInputElement>(
      "#ext-agent-name-input, #ext-agent-url-input, #ext-agent-key-input, #ext-agent-model-input, #ext-agent-cmd-input, #ext-agent-args-input, #ext-agent-workdir-input"
    )
    .forEach((input) => {
      input.addEventListener("input", () => {
        if (__mainRuntimeContext.modal.kind !== "external-agents") return;
        if (input.id === "ext-agent-name-input") __mainRuntimeContext.modal.nameDraft = input.value;
        else if (input.id === "ext-agent-url-input") __mainRuntimeContext.modal.baseUrlDraft = input.value;
        else if (input.id === "ext-agent-key-input") __mainRuntimeContext.modal.apiKeyDraft = input.value;
        else if (input.id === "ext-agent-model-input") __mainRuntimeContext.modal.modelDraft = input.value;
        else if (input.id === "ext-agent-cmd-input") __mainRuntimeContext.modal.commandDraft = input.value;
        else if (input.id === "ext-agent-args-input") __mainRuntimeContext.modal.argsDraft = input.value;
        else if (input.id === "ext-agent-workdir-input") __mainRuntimeContext.modal.workdirDraft = input.value;
        if (__mainRuntimeContext.modal.error) {
          __mainRuntimeContext.modal.error = undefined;
          document.querySelector("#modal-error-box")?.remove();
        }
      });
    });

  document.querySelector("#ext-agent-save-btn")?.addEventListener("click", async () => {
    if (__mainRuntimeContext.modal.kind !== "external-agents" || __mainRuntimeContext.modal.saving) return;
    const currentModal = __mainRuntimeContext.modal;
    currentModal.saving = true;
    currentModal.error = undefined;
    __mainRuntimeContext.render();
    try {
      const args = currentModal.argsDraft.trim()
        ? currentModal.argsDraft.trim().split(/\s+/)
        : [];
      const saved = await __mainRuntimeContext.callCommand("upsert_external_agent", {
        id: currentModal.editingId,
        kind: currentModal.formKind,
        name: currentModal.nameDraft.trim(),
        baseUrl: currentModal.baseUrlDraft.trim(),
        apiKey: currentModal.apiKeyDraft.trim(),
        model: currentModal.modelDraft.trim(),
        command: currentModal.commandDraft.trim(),
        args,
        workdir: currentModal.workdirDraft.trim() || null,
        providerPreset: currentModal.providerPresetDraft || null,
        supportsVision: currentModal.supportsVisionDraft,
        enableComputerUse: currentModal.enableComputerUseDraft,
      });
      if (saved && __mainRuntimeContext.modal === currentModal) {
        currentModal.editingId = null;
        currentModal.nameDraft = "";
        currentModal.baseUrlDraft = "";
        currentModal.apiKeyDraft = "";
        currentModal.modelDraft = "";
        currentModal.commandDraft = "";
        currentModal.argsDraft = "";
        currentModal.workdirDraft = "";
        currentModal.providerPresetDraft = "";
        currentModal.supportsVisionDraft = false;
        currentModal.enableComputerUseDraft = false;
        currentModal.fetchedModels = [];
      }
    } finally {
      currentModal.saving = false;
      __mainRuntimeContext.render();
    }
  });

  document
    .querySelectorAll<HTMLInputElement>(
      "#modal-alias-input, #modal-proxy-input, #modal-timezone-input, #modal-shortcut-input, #modal-group-name-input"
    )
    .forEach((input) => {
      input.addEventListener("input", () => {
        if (__mainRuntimeContext.modal.kind === "add" || __mainRuntimeContext.modal.kind === "rename") {
          if (input.id === "modal-proxy-input") {
            __mainRuntimeContext.modal.proxyDraft = input.value;
            __mainRuntimeContext.modal.proxyTestResult = null;
            document.querySelector("#proxy-test-result")?.remove();
          } else if (input.id === "modal-timezone-input") {
            __mainRuntimeContext.modal.timezoneDraft = input.value;
          } else {
            __mainRuntimeContext.modal.draft = input.value;
          }
          if (__mainRuntimeContext.modal.error) {
            __mainRuntimeContext.modal.error = undefined;
            document.querySelector("#modal-error-box")?.remove();
          }
        } else if (__mainRuntimeContext.modal.kind === "group") {
          __mainRuntimeContext.modal.nameDraft = input.value;
          if (__mainRuntimeContext.modal.error) {
            __mainRuntimeContext.modal.error = undefined;
            document.querySelector("#modal-error-box")?.remove();
          }
        } else if (__mainRuntimeContext.modal.kind === "settings") {
          __mainRuntimeContext.modal.globalShortcut = input.value;
          if (__mainRuntimeContext.modal.error) {
            __mainRuntimeContext.modal.error = undefined;
            document.querySelector("#modal-error-box")?.remove();
          }
        }
      });
      input.addEventListener("keydown", async (ev) => {
        if (ev.key === "Enter" && !__mainRuntimeContext.isImeComposingKeyEvent(ev)) {
          ev.preventDefault();
          document.querySelector<HTMLButtonElement>("#modal-confirm-btn")?.click();
        } else if (ev.key === "Escape") {
          if (
            (__mainRuntimeContext.modal.kind === "add" ||
              __mainRuntimeContext.modal.kind === "rename" ||
              __mainRuntimeContext.modal.kind === "group" ||
              __mainRuntimeContext.modal.kind === "settings") &&
            __mainRuntimeContext.modal.saving
          ) {
            return;
          }
          ev.preventDefault();
          ev.stopPropagation();
          await __mainRuntimeContext.setModal({ kind: "none" });
        }
      });
    });

  const handleCloseModalClick = async () => {
    if (__mainRuntimeContext.isModalCloseBlocked(__mainRuntimeContext.modal)) return;
    await __mainRuntimeContext.closeCurrentModal();
  };
  document.querySelector("#modal-cancel-btn")?.addEventListener("click", handleCloseModalClick);
  document.querySelector("#settings-close-x-btn")?.addEventListener("click", handleCloseModalClick);
  document.querySelector("#sync-close-x-btn")?.addEventListener("click", handleCloseModalClick);
  document.querySelector("#proxy-pool-close-x-btn")?.addEventListener("click", handleCloseModalClick);

  document.querySelector("#modal-confirm-btn")?.addEventListener("click", async () => {
    const currentModal = __mainRuntimeContext.modal;
    if (currentModal.kind === "add" || currentModal.kind === "rename") {
      if (currentModal.saving) return;
      const supportsProxy = __mainRuntimeContext.supportsAccountProxy(state.platform);
      const alias = currentModal.draft.trim();
      const proxyPoolId = supportsProxy ? currentModal.proxyPoolIdDraft.trim() : undefined;
      const proxyPoolNodeId =
        supportsProxy && proxyPoolId ? currentModal.proxyPoolNodeIdDraft.trim() : undefined;
      const proxyUrl =
        supportsProxy && !proxyPoolId ? currentModal.proxyDraft.trim() : undefined;
      const timezone = currentModal.timezoneDraft.trim();

      if (currentModal.kind === "add" && currentModal.batchMode) {
        const items = __mainRuntimeContext.parseBatchCookieItems(
          currentModal.batchTextDraft ?? "",
          currentModal.batchFiles ?? []
        );
        if (items.length === 0) {
          currentModal.error = __mainRuntimeContext.t("请先粘贴批量 Cookie 或选择 Cookie 文件");
          __mainRuntimeContext.render();
          return;
        }
        if (items.length > 100) {
          currentModal.error = __mainRuntimeContext.t("单次批量导入最多支持 100 个账号");
          __mainRuntimeContext.render();
          return;
        }
        currentModal.error = undefined;
        currentModal.batchResult = null;
        currentModal.saving = true;
        __mainRuntimeContext.render();
        const proxyViaRelay = supportsProxy && !proxyPoolId ? Boolean(currentModal.proxyViaRelayDraft) : undefined;
        let done = false;
        try {
          const res = await __mainRuntimeContext.invoke<BatchImportAccountsUiResult & { snapshot: ManagerSnapshot }>(
            "plugin:pro|batch_import_accounts",
            {
              providerId: currentModal.providerId,
              items,
              proxyUrl: proxyUrl ?? "",
              timezone,
              proxyPoolId: proxyPoolId || undefined,
              proxyPoolNodeId: proxyPoolNodeId || undefined,
              proxyViaRelay,
            }
          );
          __mainRuntimeContext.snapshot = res.snapshot;
          __mainRuntimeContext.syncViewModeFromSnapshot(__mainRuntimeContext.snapshot);
          currentModal.batchResult = {
            total: res.total,
            succeeded: res.succeeded,
            failed: res.failed,
            results: res.results,
          };
          done = res.failed === 0;
        } catch (err) {
          currentModal.error = String(err);
        } finally {
          currentModal.saving = false;
          if (__mainRuntimeContext.modal === currentModal) {
            __mainRuntimeContext.render();
            if (!done) {
              document.querySelector("#modal-error-box")?.scrollIntoView({ block: "nearest" });
            }
          }
        }
        if (done && __mainRuntimeContext.modal === currentModal) {
          await __mainRuntimeContext.setModal({ kind: "none" });
        }
        return;
      }

      currentModal.error = undefined;
      currentModal.saving = true;
      __mainRuntimeContext.render();
      let saved = false;
      try {
        const rawCookies = (currentModal.cookieDraft ?? "").trim();
        const proxyViaRelay = supportsProxy && !proxyPoolId ? Boolean(currentModal.proxyViaRelayDraft) : undefined;
        saved = currentModal.kind === "add"
          ? await __mainRuntimeContext.callCommand("add_account", {
            providerId: currentModal.providerId,
            alias,
            proxyUrl: proxyUrl ?? "",
            timezone,
            rawCookies: rawCookies || undefined,
            proxyPoolId: proxyPoolId || undefined,
            proxyPoolNodeId: proxyPoolNodeId || undefined,
            proxyViaRelay,
          })
          : await __mainRuntimeContext.callCommand("rename_account", {
            providerId: currentModal.account.providerId,
            uuid: currentModal.account.uuid,
            alias,
            proxyUrl: proxyUrl ?? "",
            timezone,
            proxyPoolId: supportsProxy ? proxyPoolId ?? "" : undefined,
            proxyPoolNodeId: supportsProxy ? proxyPoolNodeId ?? "" : undefined,
            proxyViaRelay,
          });
        if (
          saved &&
          currentModal.kind === "rename" &&
          (currentModal.account.providerId === "hark" ||
            currentModal.account.providerId === "muse" ||
            currentModal.account.providerId === "dot") &&
          Boolean(currentModal.lightweightChat) !== Boolean(currentModal.account.lightweightChat)
        ) {
          saved = await __mainRuntimeContext.callCommand("set_account_lightweight_chat", {
            providerId: currentModal.account.providerId,
            uuid: currentModal.account.uuid,
            enabled: Boolean(currentModal.lightweightChat),
          });
        }
        if (saved && currentModal.kind === "rename" && rawCookies) {
          saved = await __mainRuntimeContext.callCommand("import_account_cookies", {
            providerId: currentModal.account.providerId,
            uuid: currentModal.account.uuid,
            rawCookies,
          });
        }
      } finally {
        currentModal.saving = false;
        if (__mainRuntimeContext.modal === currentModal && !saved) {
          __mainRuntimeContext.render();
          document.querySelector("#modal-error-box")?.scrollIntoView({ block: "nearest" });
        }
      }
      if (saved && __mainRuntimeContext.modal === currentModal) {
        await __mainRuntimeContext.setModal({ kind: "none" });
      }
    } else if (currentModal.kind === "settings") {
      if (currentModal.saving || currentModal.pickingDownloadDirectory) return;
      currentModal.error = undefined;
      currentModal.saving = true;
      __mainRuntimeContext.render();
      let saved = false;
      try {
        const curBridge = __mainRuntimeContext.snapshot?.settings.browserBridge;
        const bridgeChanged =
          Boolean(__mainRuntimeContext.snapshot) &&
          !__mainRuntimeContext.isMobilePlatform(__mainRuntimeContext.snapshot!.platform) &&
          (Boolean(curBridge?.enabled) !== currentModal.bridgeEnabled ||
            (curBridge?.port ?? 17865) !== currentModal.bridgePort ||
            (curBridge?.maxAgentSteps ?? 12) !== currentModal.bridgeMaxSteps ||
            (curBridge?.requireApprovalForSensitive ?? true) !==
              currentModal.bridgeRequireApproval);
        saved = await __mainRuntimeContext.callCommand("update_app_settings", {
          minimizeToTray: currentModal.minimizeToTray,
          preventSleep: currentModal.preventSleep,
          telemetryEnabled: currentModal.telemetryEnabled,
          globalShortcut: currentModal.globalShortcut.trim(),
          autoApprove: currentModal.autoApprove,
          isolateSameProxyKeepAlive: currentModal.isolateSameProxyKeepAlive,
          maxWarmDesktopViews: currentModal.maxWarmDesktopViews,
          idleReclaimMins: currentModal.idleReclaimMins,
          silentSyncIntervalMins: currentModal.silentSyncIntervalMins,
          enableProtocolTransport: currentModal.enableProtocolTransport,
          uiZoomPercent: currentModal.uiZoomPercent,
          replyNotificationEnabled: currentModal.replyNotificationEnabled,
          replySoundEnabled: currentModal.replySoundEnabled,
          replySoundPreset: currentModal.replySoundPreset,
          replySoundVolume: currentModal.replySoundVolume,
          replySoundCustomName: currentModal.clearReplySoundCustom
            ? null
            : currentModal.replySoundCustomName,
          replySoundCustomDataUrl: currentModal.clearReplySoundCustom
            ? null
            : currentModal.replySoundCustomDataUrl,
          clearReplySoundCustom: currentModal.clearReplySoundCustom,
          notifyOnlyWhenBackground: currentModal.notifyOnlyWhenBackground,
          downloadDirectory: !__mainRuntimeContext.isMobilePlatform(state.platform) &&
            currentModal.downloadDirectory !== (__mainRuntimeContext.snapshot?.settings.downloadDirectory ?? "")
            ? currentModal.downloadDirectory
            : undefined,
          translationEngine: currentModal.translationEngine,
          translationTargetLang: currentModal.translationTargetLang,
          translationSecondaryLang: currentModal.translationSecondaryLang,
          translationMuseUuids: currentModal.translationMuseUuids,
        });
        if (saved && bridgeChanged) {
          try {
            const bridgeRes = await __mainRuntimeContext.invoke<BrowserBridgeUpdateResponse>(
              "update_browser_bridge_config",
              {
                enabled: currentModal.bridgeEnabled,
                port: currentModal.bridgePort,
                maxAgentSteps: currentModal.bridgeMaxSteps,
                requireApprovalForSensitive: currentModal.bridgeRequireApproval,
                regenerateToken: false,
              }
            );
            __mainRuntimeContext.snapshot = bridgeRes.snapshot;
            currentModal.bridgeStatus = bridgeRes.status;
          } catch (bridgeErr) {
            currentModal.error = String(bridgeErr);
            saved = false;
          }
        }
      } finally {
        currentModal.saving = false;
        if (__mainRuntimeContext.modal === currentModal && !saved) {
          __mainRuntimeContext.render();
          document.querySelector("#modal-error-box")?.scrollIntoView({ block: "nearest" });
        }
      }
      if (saved && __mainRuntimeContext.modal === currentModal) {
        await __mainRuntimeContext.setModal({ kind: "none" });
      }
    } else if (currentModal.kind === "group") {
      if (currentModal.saving) return;
      currentModal.error = undefined;
      currentModal.saving = true;
      __mainRuntimeContext.render();
      let saved = false;
      try {
        if (currentModal.group) {
          saved = await __mainRuntimeContext.callCommand("update_group_chat", {
            groupId: currentModal.group.id,
            name: currentModal.nameDraft.trim(),
            members: currentModal.selectedMembers,
          });
        } else {
          __mainRuntimeContext.viewMode = "groups";
          saved = await __mainRuntimeContext.callCommand("create_group_chat", {
            name: currentModal.nameDraft.trim(),
            members: currentModal.selectedMembers,
          });
        }
      } finally {
        currentModal.saving = false;
        if (__mainRuntimeContext.modal === currentModal && !saved) {
          __mainRuntimeContext.render();
          document.querySelector("#modal-error-box")?.scrollIntoView({ block: "nearest" });
        }
      }
      if (saved && __mainRuntimeContext.modal === currentModal) {
        await __mainRuntimeContext.setModal({ kind: "none" });
      }
    } else if (currentModal.kind === "group-knowledge") {
      if (currentModal.saving) return;
      if (currentModal.tab === "adapters") {
        currentModal.saving = true;
        currentModal.error = undefined;
        __mainRuntimeContext.render();
        let saved = false;
        try {
          const snap = await __mainRuntimeContext.invoke<SiteAdaptersSnapshot>("save_site_adapter_overrides", {
            rawJson: currentModal.adaptersJsonDraft,
          });
          if (__mainRuntimeContext.modal === currentModal) {
            currentModal.adaptersSnap = snap;
            currentModal.adaptersJsonDraft = snap.overrideJson ?? "";
            saved = true;
          }
        } catch (err) {
          if (__mainRuntimeContext.modal === currentModal) {
            currentModal.error = String(err);
          }
        } finally {
          currentModal.saving = false;
          if (__mainRuntimeContext.modal === currentModal && !saved) {
            __mainRuntimeContext.render();
          }
        }
        if (saved && __mainRuntimeContext.modal === currentModal) {
          await __mainRuntimeContext.setModal({ kind: "none" });
        }
        return;
      }
      const hasTemplateDraft =
        currentModal.tplNameDraft.trim().length > 0 || Boolean(currentModal.editingTemplateId);
      if (hasTemplateDraft && !currentModal.tplNameDraft.trim()) {
        currentModal.tab = "templates";
        currentModal.error = __mainRuntimeContext.t("请填写接力模板名称");
        __mainRuntimeContext.render();
        return;
      }
      if (currentModal.skillNameDraft.trim() || currentModal.skillContentDraft.trim()) {
        if (!commitKnowledgeSkillDraft(currentModal)) {
          __mainRuntimeContext.render();
          return;
        }
      }
      currentModal.saving = true;
      currentModal.error = undefined;
      __mainRuntimeContext.render();
      let saved = false;
      try {
        if (__mainRuntimeContext.hasProExtensions() && hasTemplateDraft) {
          const tplOk = await __mainRuntimeContext.callCommand("plugin:pro|save_group_relay_template", {
            groupId: currentModal.group.id,
            template: {
              id: currentModal.editingTemplateId ?? "",
              name: currentModal.tplNameDraft.trim(),
              description: currentModal.tplDescDraft.trim(),
              steps: currentModal.tplStepsDraft,
              createdAtMs: 0,
              updatedAtMs: 0,
            } satisfies GroupRelayTemplate,
          });
          if (!tplOk) {
            return;
          }
          if (__mainRuntimeContext.modal === currentModal) {
            const g = state.groupChats.find((x) => x.id === currentModal.group.id) ?? currentModal.group;
            currentModal.editingTemplateId = null;
            currentModal.tplNameDraft = "";
            currentModal.tplDescDraft = "";
            currentModal.tplStepsDraft = g.members[0] ? [{ member: { ...g.members[0] }, stagePrompt: "", expectedDeliverable: "" }] : [];
          }
        }
        const knowledgeOk = await __mainRuntimeContext.callCommand("update_group_knowledge", {
          groupId: currentModal.group.id,
          sharedContext: currentModal.contextDraft.trim(),
          sharedSkills: currentModal.skillsDraft,
          memberRoles: currentModal.rolesDraft
            .map((r) => ({
              member: r.member,
              role: r.role.trim(),
              cueAgentUid: r.cueAgentUid || null,
              workNote: (r.workNote ?? "").trim(),
              workNoteUpdatedAtMs: r.workNoteUpdatedAtMs ?? 0,
            }))
            .filter((r) => r.role.length > 0 || Boolean(r.cueAgentUid) || r.workNote.length > 0),
        });
        if (!knowledgeOk) {
          return;
        }
        if (__mainRuntimeContext.hasProExtensions()) {
          const latestGroup =
            state.groupChats.find((x) => x.id === currentModal.group.id) ?? currentModal.group;
          const origAuto = latestGroup.automation;
          const nextAuto = currentModal.autoDraft;
          const autoChanged =
            nextAuto.stallRemindEnabled !== Boolean(origAuto?.stallRemindEnabled) ||
            nextAuto.stallRemindMins !== (origAuto?.stallRemindMins ?? 30) ||
            nextAuto.stallEscalateMins !== (origAuto?.stallEscalateMins ?? 30) ||
            nextAuto.dndEnabled !== Boolean(origAuto?.dndEnabled) ||
            nextAuto.dndStart !== (origAuto?.dndStart ?? "23:00") ||
            nextAuto.dndEnd !== (origAuto?.dndEnd ?? "08:00") ||
            nextAuto.dailyReportEnabled !== Boolean(origAuto?.dailyReportEnabled) ||
            nextAuto.dailyReportTime !== (origAuto?.dailyReportTime ?? "20:00") ||
            nextAuto.dailyReportUseBrain !== Boolean(origAuto?.dailyReportUseBrain) ||
            nextAuto.dailyReportPushIm !== Boolean(origAuto?.dailyReportPushIm);
          if (currentModal.tab === "automation" || autoChanged) {
            saved = await __mainRuntimeContext.callCommand("plugin:pro|update_group_automation", {
              groupId: currentModal.group.id,
              automation: currentModal.autoDraft,
            });
          } else {
            saved = true;
          }
        } else {
          saved = true;
        }
      } finally {
        currentModal.saving = false;
        if (__mainRuntimeContext.modal === currentModal && !saved) {
          __mainRuntimeContext.render();
          document.querySelector("#modal-error-box")?.scrollIntoView({ block: "nearest" });
        }
      }
      if (saved && __mainRuntimeContext.modal === currentModal) {
        await __mainRuntimeContext.setModal({ kind: "none" });
      }
    } else if (currentModal.kind === "delete-group") {
      await __mainRuntimeContext.setModal({ kind: "none" });
      await __mainRuntimeContext.callCommand("delete_group_chat", { groupId: currentModal.group.id });
    } else if (currentModal.kind === "proxy-pool") {
      if (currentModal.saving) return;
      const lines = currentModal.proxiesDraft
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      currentModal.error = undefined;
      currentModal.saving = true;
      __mainRuntimeContext.render();
      let saved = false;
      try {
        saved = await __mainRuntimeContext.callCommand("save_proxy_pool", {
          id: currentModal.poolId,
          name: currentModal.nameDraft.trim(),
          rawProxies: lines,
          timezone: currentModal.timezoneDraft.trim() || null,
          accountKeys: currentModal.selectedAccounts,
          subscriptionUrl: currentModal.subUrlDraft.trim() || null,
          nodeFilter: currentModal.subFilterDraft.trim() || null,
          subscriptionNodes:
            currentModal.subNodes.length > 0 ? currentModal.subNodes : null,
          bypassTun: currentModal.bypassTunDraft,
          dynamicRotating: currentModal.dynamicRotatingDraft,
          enableIpv6: currentModal.relayEnableIpv6Draft,
        });
      } finally {
        currentModal.saving = false;
        if (__mainRuntimeContext.modal === currentModal && !saved) {
          __mainRuntimeContext.render();
          document.querySelector("#modal-error-box")?.scrollIntoView({ block: "nearest" });
        }
      }
      if (saved && __mainRuntimeContext.modal === currentModal) {
        await __mainRuntimeContext.setModal({ kind: "none" });
        void __mainRuntimeContext.refreshProxyHealth(provider.id);
      }
    } else if (currentModal.kind === "remove") {
      await __mainRuntimeContext.setModal({ kind: "none" });
      await __mainRuntimeContext.callCommand("remove_account", {
        providerId: currentModal.account.providerId,
        uuid: currentModal.account.uuid,
      });
    }
  });

  const openDashboardModal = async () => {
    if (__mainRuntimeContext.modal.kind !== "none") return;
    await __mainRuntimeContext.setModal({
      kind: "dashboard",
      providerFilter: __mainRuntimeContext.dashboardProviderFilter,
      statusFilter: __mainRuntimeContext.dashboardStatusFilter,
      refreshingAll: __mainRuntimeContext.dashboardRefreshingAll,
    });
  };

  const openCustomProviderModal = async () => {
    if (__mainRuntimeContext.modal.kind !== "none") return;
    await __mainRuntimeContext.setModal({
      kind: "custom-provider",
      nameDraft: "",
      shortNameDraft: "",
      entryUrlDraft: "",
      allowedHostsDraft: "",
    });
  };

  const openPromptTemplatesModal = async () => {
    if (__mainRuntimeContext.modal.kind !== "none") return;
    await __mainRuntimeContext.setModal({
      kind: "prompt-templates",
      editingId: null,
      shortcutDraft: "",
      titleDraft: "",
      contentDraft: "",
    });
  };

  document.querySelector("#open-dashboard-btn")?.addEventListener("click", () => {
    void openDashboardModal();
  });
  document.querySelector("#open-custom-provider-btn")?.addEventListener("click", () => {
    void openCustomProviderModal();
  });
  document.querySelector("#open-prompt-templates-btn")?.addEventListener("click", () => {
    void openPromptTemplatesModal();
  });
  document.querySelector("#direct-template-btn")?.addEventListener("click", () => {
    void openPromptTemplatesModal();
  });
  document.querySelector("#group-template-btn")?.addEventListener("click", () => {
    void openPromptTemplatesModal();
  });
  document.querySelector("#direct-note-btn")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "none") return;
    void __mainRuntimeContext.setModal({ kind: "note-picker", target: "direct", query: "" });
  });
  document.querySelector("#group-note-btn")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "none") return;
    void __mainRuntimeContext.setModal({ kind: "note-picker", target: "group", query: "" });
  });
  document.querySelector("#open-notes-mobile-btn")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "none") return;
    void __mainRuntimeContext.setModal({ kind: "notes-mobile", query: "" });
  });
  document.querySelector("#notes-new-btn")?.addEventListener("click", () => {
    void __mainRuntimeContext.setModal({
      kind: "note-editor",
      noteId: null,
      titleDraft: "",
      contentDraft: "",
      tagsDraft: "",
      pinnedDraft: false,
      sourceLabelDraft: null,
      previewMode: false,
    });
  });
  document.querySelectorAll<HTMLElement>("[data-open-note-id]").forEach((el) => {
    el.addEventListener("click", () => {
      const nid = el.dataset.openNoteId;
      const note = (state.notes ?? []).find((n) => n.id === nid);
      if (!note) return;
      void __mainRuntimeContext.setModal({
        kind: "note-editor",
        noteId: note.id,
        titleDraft: note.title,
        contentDraft: note.content,
        tagsDraft: (note.tags ?? []).join(", "),
        pinnedDraft: note.pinned,
        sourceLabelDraft: note.sourceLabel ?? null,
        previewMode: true,
      });
    });
  });
  document.querySelector<HTMLInputElement>("#notes-mobile-search-input")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind === "notes-mobile") {
      __mainRuntimeContext.modal.query = (ev.currentTarget as HTMLInputElement).value;
      __mainRuntimeContext.render();
    }
  });
  document.querySelector<HTMLInputElement>("#note-picker-search-input")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind === "note-picker") {
      __mainRuntimeContext.modal.query = (ev.currentTarget as HTMLInputElement).value;
      __mainRuntimeContext.render();
    }
  });
  document.querySelectorAll<HTMLButtonElement>("[data-pick-note-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (__mainRuntimeContext.modal.kind !== "note-picker") return;
      const note = (state.notes ?? []).find((n) => n.id === btn.dataset.pickNoteId);
      if (!note) return;
      const snippet = `[${__mainRuntimeContext.t("笔记")}: ${note.title}]\n${note.content}`;
      if (__mainRuntimeContext.modal.target === "group" && state.activeGroupId) {
        const cur = __mainRuntimeContext.groupDrafts[state.activeGroupId] ?? "";
        __mainRuntimeContext.groupDrafts[state.activeGroupId] = cur.trim() ? `${cur}\n\n${snippet}` : snippet;
      } else if (state.activeAccount) {
        const key = `${state.activeAccount.providerId}:${state.activeAccount.uuid}`;
        const cur = __mainRuntimeContext.cueDirectDrafts[key] ?? "";
        __mainRuntimeContext.cueDirectDrafts[key] = cur.trim() ? `${cur}\n\n${snippet}` : snippet;
      }
      await __mainRuntimeContext.setModal({ kind: "none" });
    });
  });
  document.querySelector<HTMLInputElement>("#note-title-input")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind === "note-editor") __mainRuntimeContext.modal.titleDraft = (ev.currentTarget as HTMLInputElement).value;
  });
  document.querySelector<HTMLInputElement>("#note-tags-input")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind === "note-editor") __mainRuntimeContext.modal.tagsDraft = (ev.currentTarget as HTMLInputElement).value;
  });
  document.querySelector<HTMLTextAreaElement>("#note-content-input")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind === "note-editor") {
      const val = (ev.currentTarget as HTMLTextAreaElement).value;
      __mainRuntimeContext.modal.contentDraft = val;
      const isEmpty = !val.trim();
      const copyBtn = document.querySelector<HTMLButtonElement>("#note-copy-btn");
      if (copyBtn) copyBtn.disabled = isEmpty;
      const insertBtn = document.querySelector<HTMLButtonElement>("#note-insert-chat-btn");
      if (insertBtn) insertBtn.disabled = isEmpty;
      const pushBtn = document.querySelector<HTMLButtonElement>("#note-push-group-ctx-btn");
      if (pushBtn) pushBtn.disabled = Boolean(__mainRuntimeContext.modal.saving) || isEmpty;
    }
  });
  document.querySelector("#note-pin-toggle-btn")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "note-editor" || __mainRuntimeContext.modal.saving) return;
    __mainRuntimeContext.modal.pinnedDraft = !__mainRuntimeContext.modal.pinnedDraft;
    __mainRuntimeContext.render();
  });
  document.querySelector("#note-preview-toggle-btn")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "note-editor") return;
    __mainRuntimeContext.modal.previewMode = !__mainRuntimeContext.modal.previewMode;
    __mainRuntimeContext.render();
  });
  document.querySelector("#note-copy-btn")?.addEventListener("click", (ev) => {
    if (__mainRuntimeContext.modal.kind !== "note-editor") return;
    void __mainRuntimeContext.copyTextWithFlash(__mainRuntimeContext.modal.contentDraft, ev.currentTarget as HTMLElement);
  });
  document.querySelector("#note-export-md-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "note-editor" || cur.saving || !cur.noteId) return;
    cur.saving = true;
    cur.error = undefined;
    __mainRuntimeContext.render();
    try {
      const res = await __mainRuntimeContext.invoke<{ savedPath: string | null }>("export_note_markdown", { noteId: cur.noteId });
      if (res.savedPath) __mainRuntimeContext.showInlineNotice(__mainRuntimeContext.t("已导出至：{0}", res.savedPath));
    } catch (err) {
      if (__mainRuntimeContext.modal === cur) cur.error = String(err);
    } finally {
      if (__mainRuntimeContext.modal === cur) {
        cur.saving = false;
        __mainRuntimeContext.render();
      }
    }
  });
  document.querySelectorAll<HTMLInputElement>("[data-ai-note-access-toggle]").forEach((cb) => {
    cb.addEventListener("change", async () => {
      const enabled = cb.checked;
      try {
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("set_ai_note_access", { enabled });
        __mainRuntimeContext.snapshot.notice = enabled
          ? __mainRuntimeContext.t("已开启 AI 读写全局笔记本")
          : __mainRuntimeContext.t("已关闭 AI 读写全局笔记本");
        __mainRuntimeContext.rerenderPreservingScroll();
      } catch (err) {
        cb.checked = !enabled;
        if (__mainRuntimeContext.snapshot) {
          __mainRuntimeContext.snapshot.notice = String(err);
          __mainRuntimeContext.rerenderPreservingScroll();
        }
      }
    });
  });
  document.querySelectorAll<HTMLButtonElement>("[data-ai-note-open]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nid = btn.dataset.aiNoteOpen;
      if (!nid) return;
      const note = (state.notes ?? []).find((n) => n.id === nid);
      if (!note) {
        if (__mainRuntimeContext.snapshot) {
          __mainRuntimeContext.snapshot.notice = __mainRuntimeContext.t("该笔记已被移除");
          __mainRuntimeContext.rerenderPreservingScroll();
        }
        return;
      }
      void __mainRuntimeContext.setModal({
        kind: "note-editor",
        noteId: note.id,
        titleDraft: note.title,
        contentDraft: note.content,
        tagsDraft: (note.tags ?? []).join(", "),
        pinnedDraft: note.pinned,
        sourceLabelDraft: note.sourceLabel ?? null,
        previewMode: true,
      });
    });
  });
  document.querySelectorAll<HTMLButtonElement>("[data-ai-note-approve], [data-ai-note-reject]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const approve = Boolean(btn.dataset.aiNoteApprove);
      const actionId = btn.dataset.aiNoteApprove || btn.dataset.aiNoteReject;
      const scope = btn.dataset.aiNoteScope;
      const targetId = btn.dataset.aiNoteTarget;
      const msgId = btn.dataset.aiNoteMsg;
      if (!actionId || !scope || !targetId || !msgId) return;
      try {
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("resolve_ai_note_action", {
          scope,
          targetId,
          msgId,
          actionId,
          approve,
        });
        __mainRuntimeContext.rerenderPreservingScroll();
      } catch (err) {
        if (__mainRuntimeContext.snapshot) {
          __mainRuntimeContext.snapshot.notice = String(err);
          __mainRuntimeContext.rerenderPreservingScroll();
        }
      }
    });
  });
  document.querySelectorAll<HTMLButtonElement>("[data-ai-note-undo]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const actionId = btn.dataset.aiNoteUndo;
      const scope = btn.dataset.aiNoteScope;
      const targetId = btn.dataset.aiNoteTarget;
      const msgId = btn.dataset.aiNoteMsg;
      if (!actionId || !scope || !targetId || !msgId) return;
      try {
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("undo_ai_note_action", {
          scope,
          targetId,
          msgId,
          actionId,
        });
        __mainRuntimeContext.snapshot.notice = __mainRuntimeContext.t("已撤销 AI 笔记修改");
        __mainRuntimeContext.rerenderPreservingScroll();
      } catch (err) {
        if (__mainRuntimeContext.snapshot) {
          __mainRuntimeContext.snapshot.notice = String(err);
          __mainRuntimeContext.rerenderPreservingScroll();
        }
      }
    });
  });
  document.querySelector("#note-insert-chat-btn")?.addEventListener("click", async () => {
    if (__mainRuntimeContext.modal.kind !== "note-editor") return;
    const title = __mainRuntimeContext.modal.titleDraft.trim() || __mainRuntimeContext.t("笔记");
    const snippet = `[${title}]\n${__mainRuntimeContext.modal.contentDraft.trim()}`;
    if (__mainRuntimeContext.viewMode === "groups" && state.activeGroupId) {
      const cur = __mainRuntimeContext.groupDrafts[state.activeGroupId] ?? "";
      __mainRuntimeContext.groupDrafts[state.activeGroupId] = cur.trim() ? `${cur}\n\n${snippet}` : snippet;
    } else if (state.activeAccount) {
      const key = `${state.activeAccount.providerId}:${state.activeAccount.uuid}`;
      const cur = __mainRuntimeContext.cueDirectDrafts[key] ?? "";
      __mainRuntimeContext.cueDirectDrafts[key] = cur.trim() ? `${cur}\n\n${snippet}` : snippet;
    }
    await __mainRuntimeContext.setModal({ kind: "none" });
  });
  document.querySelector("#note-push-group-ctx-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "note-editor" || cur.saving || !state.activeGroupId) return;
    cur.saving = true;
    cur.error = undefined;
    __mainRuntimeContext.render();
    try {
      const title = cur.titleDraft.trim() || __mainRuntimeContext.t("笔记");
      const snippet = `【${title}】\n${cur.contentDraft.trim()}`.slice(0, 1800);
      __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("append_group_shared_context", {
        groupId: state.activeGroupId,
        snippet,
      });
      __mainRuntimeContext.snapshot.notice = __mainRuntimeContext.t("已写入当前群共享上下文");
      await __mainRuntimeContext.setModal({ kind: "none" });
    } catch (err) {
      if (__mainRuntimeContext.modal === cur) cur.error = String(err);
    } finally {
      if (__mainRuntimeContext.modal === cur) {
        cur.saving = false;
        __mainRuntimeContext.render();
      }
    }
  });
  document.querySelector("#note-delete-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "note-editor" || cur.saving || !cur.noteId) return;
    cur.saving = true;
    cur.error = undefined;
    __mainRuntimeContext.render();
    try {
      __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("delete_note", { noteId: cur.noteId });
      await __mainRuntimeContext.setModal({ kind: "none" });
    } catch (err) {
      if (__mainRuntimeContext.modal === cur) cur.error = String(err);
    } finally {
      if (__mainRuntimeContext.modal === cur) {
        cur.saving = false;
        __mainRuntimeContext.render();
      }
    }
  });
  document.querySelector("#note-save-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "note-editor" || cur.saving) return;
    cur.saving = true;
    cur.error = undefined;
    __mainRuntimeContext.render();
    try {
      const tags = cur.tagsDraft
        .split(/[,，、\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("upsert_note", {
        id: cur.noteId,
        title: cur.titleDraft,
        content: cur.contentDraft,
        tags,
        pinned: cur.pinnedDraft,
        sourceLabel: cur.sourceLabelDraft,
      });
      await __mainRuntimeContext.setModal({ kind: "none" });
    } catch (err) {
      if (__mainRuntimeContext.modal === cur) cur.error = String(err);
    } finally {
      if (__mainRuntimeContext.modal === cur) {
        cur.saving = false;
        __mainRuntimeContext.render();
      }
    }
  });

  document.querySelectorAll<HTMLElement>("[data-delete-custom-provider]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const providerId = btn.dataset.deleteCustomProvider;
      if (!providerId) return;
      if (__mainRuntimeContext.modal.kind === "custom-provider") {
        if (__mainRuntimeContext.modal.saving) return;
        __mainRuntimeContext.modal.saving = true;
        __mainRuntimeContext.modal.error = undefined;
        __mainRuntimeContext.render();
        try {
          __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("delete_custom_provider", { providerId });
          __mainRuntimeContext.syncViewModeFromSnapshot(__mainRuntimeContext.snapshot);
        } catch (err) {
          if (__mainRuntimeContext.modal.kind === "custom-provider") __mainRuntimeContext.modal.error = String(err);
        } finally {
          if (__mainRuntimeContext.modal.kind === "custom-provider") {
            __mainRuntimeContext.modal.saving = false;
            __mainRuntimeContext.render();
          }
        }
      } else {
        await __mainRuntimeContext.callCommand("delete_custom_provider", { providerId });
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-custom-site-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "custom-provider" || __mainRuntimeContext.modal.saving) return;
      const idx = Number(btn.dataset.customSitePreset ?? "-1");
      const preset = __mainRuntimeContext.CUSTOM_SITE_PRESETS[idx];
      if (!preset) return;
      __mainRuntimeContext.modal.nameDraft = preset.name;
      __mainRuntimeContext.modal.shortNameDraft = preset.shortName;
      __mainRuntimeContext.modal.entryUrlDraft = preset.entryUrl;
      __mainRuntimeContext.modal.allowedHostsDraft = preset.allowedHosts;
      __mainRuntimeContext.modal.error = undefined;
      __mainRuntimeContext.render();
    });
  });
  document.querySelector<HTMLInputElement>("#custom-site-name")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind === "custom-provider") __mainRuntimeContext.modal.nameDraft = (ev.currentTarget as HTMLInputElement).value;
  });
  document.querySelector<HTMLInputElement>("#custom-site-short")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind === "custom-provider") __mainRuntimeContext.modal.shortNameDraft = (ev.currentTarget as HTMLInputElement).value;
  });
  document.querySelector<HTMLInputElement>("#custom-site-url")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind === "custom-provider") __mainRuntimeContext.modal.entryUrlDraft = (ev.currentTarget as HTMLInputElement).value;
  });
  document.querySelector<HTMLInputElement>("#custom-site-hosts")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind === "custom-provider") __mainRuntimeContext.modal.allowedHostsDraft = (ev.currentTarget as HTMLInputElement).value;
  });
  document.querySelector("#custom-site-save-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "custom-provider" || cur.saving) return;
    cur.saving = true;
    cur.error = undefined;
    __mainRuntimeContext.render();
    try {
      const hosts = cur.allowedHostsDraft
        .split(/[\s,，]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("add_custom_provider", {
        name: cur.nameDraft.trim(),
        shortName: cur.shortNameDraft.trim(),
        entryUrl: cur.entryUrlDraft.trim(),
        allowedHosts: hosts,
      });
      __mainRuntimeContext.syncViewModeFromSnapshot(__mainRuntimeContext.snapshot);
      if (__mainRuntimeContext.modal === cur) {
        cur.nameDraft = "";
        cur.shortNameDraft = "";
        cur.entryUrlDraft = "";
        cur.allowedHostsDraft = "";
      }
    } catch (err) {
      if (__mainRuntimeContext.modal === cur) cur.error = String(err);
    } finally {
      if (__mainRuntimeContext.modal === cur) {
        cur.saving = false;
        __mainRuntimeContext.render();
      }
    }
  });

  document.querySelector<HTMLInputElement>("#tpl-shortcut-input")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind === "prompt-templates") __mainRuntimeContext.modal.shortcutDraft = (ev.currentTarget as HTMLInputElement).value;
  });
  document.querySelector<HTMLInputElement>("#tpl-title-input")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind === "prompt-templates") __mainRuntimeContext.modal.titleDraft = (ev.currentTarget as HTMLInputElement).value;
  });
  document.querySelector<HTMLTextAreaElement>("#tpl-content-input")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind === "prompt-templates") __mainRuntimeContext.modal.contentDraft = (ev.currentTarget as HTMLTextAreaElement).value;
  });
  document.querySelector("#tpl-cancel-edit-btn")?.addEventListener("click", () => {
    if (__mainRuntimeContext.modal.kind !== "prompt-templates" || __mainRuntimeContext.modal.saving) return;
    __mainRuntimeContext.modal.editingId = null;
    __mainRuntimeContext.modal.shortcutDraft = "";
    __mainRuntimeContext.modal.titleDraft = "";
    __mainRuntimeContext.modal.contentDraft = "";
    __mainRuntimeContext.modal.error = undefined;
    __mainRuntimeContext.render();
  });
  document.querySelectorAll<HTMLButtonElement>("[data-edit-tpl-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "prompt-templates" || __mainRuntimeContext.modal.saving) return;
      const tpl = (state.promptTemplates ?? []).find((t) => t.id === btn.dataset.editTplId);
      if (!tpl) return;
      __mainRuntimeContext.modal.editingId = tpl.id;
      __mainRuntimeContext.modal.shortcutDraft = tpl.shortcut;
      __mainRuntimeContext.modal.titleDraft = tpl.title;
      __mainRuntimeContext.modal.contentDraft = tpl.content;
      __mainRuntimeContext.modal.error = undefined;
      __mainRuntimeContext.render();
    });
  });
  document.querySelectorAll<HTMLButtonElement>("[data-delete-tpl-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const cur = __mainRuntimeContext.modal;
      if (cur.kind !== "prompt-templates" || cur.saving) return;
      const id = btn.dataset.deleteTplId;
      if (!id) return;
      cur.saving = true;
      cur.error = undefined;
      __mainRuntimeContext.render();
      try {
        __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("delete_prompt_template", { id });
        if (cur.editingId === id) {
          cur.editingId = null;
          cur.shortcutDraft = "";
          cur.titleDraft = "";
          cur.contentDraft = "";
        }
      } catch (err) {
        if (__mainRuntimeContext.modal === cur) cur.error = String(err);
      } finally {
        if (__mainRuntimeContext.modal === cur) {
          cur.saving = false;
          __mainRuntimeContext.render();
        }
      }
    });
  });
  document.querySelector("#tpl-save-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "prompt-templates" || cur.saving) return;
    cur.saving = true;
    cur.error = undefined;
    __mainRuntimeContext.render();
    try {
      __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("save_prompt_template", {
        id: cur.editingId,
        shortcut: cur.shortcutDraft.trim(),
        title: cur.titleDraft.trim(),
        content: cur.contentDraft.trim(),
      });
      if (__mainRuntimeContext.modal === cur) {
        cur.editingId = null;
        cur.shortcutDraft = "";
        cur.titleDraft = "";
        cur.contentDraft = "";
      }
    } catch (err) {
      if (__mainRuntimeContext.modal === cur) cur.error = String(err);
    } finally {
      if (__mainRuntimeContext.modal === cur) {
        cur.saving = false;
        __mainRuntimeContext.render();
      }
    }
  });

  document.querySelectorAll<HTMLButtonElement>("[data-dash-status]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "dashboard") return;
      const next = btn.dataset.dashStatus as "all" | "alerts" | "available" | undefined;
      if (!next) return;
      __mainRuntimeContext.dashboardStatusFilter = next;
      __mainRuntimeContext.modal.statusFilter = next;
      __mainRuntimeContext.render();
    });
  });
  document.querySelectorAll<HTMLButtonElement>("[data-dash-provider]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (__mainRuntimeContext.modal.kind !== "dashboard") return;
      const next = btn.dataset.dashProvider ?? "all";
      __mainRuntimeContext.dashboardProviderFilter = next;
      __mainRuntimeContext.modal.providerFilter = next;
      __mainRuntimeContext.render();
    });
  });
  document.querySelector("#dash-refresh-all-btn")?.addEventListener("click", async () => {
    const cur = __mainRuntimeContext.modal;
    if (cur.kind !== "dashboard" || cur.refreshingAll) return;
    __mainRuntimeContext.dashboardRefreshingAll = true;
    cur.refreshingAll = true;
    __mainRuntimeContext.render();
    try {
      __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("trigger_quota_sync");
    } catch {
    } finally {
      __mainRuntimeContext.dashboardRefreshingAll = false;
      if (__mainRuntimeContext.modal === cur) {
        cur.refreshingAll = false;
        __mainRuntimeContext.render();
      }
    }
  });
  document.querySelectorAll<HTMLElement>("[data-dash-switch-provider]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const pid = btn.dataset.dashSwitchProvider as ProviderId | undefined;
      const uuid = btn.dataset.dashSwitchUuid;
      if (!pid || !uuid) return;
      await __mainRuntimeContext.setModal({ kind: "none" });
      __mainRuntimeContext.viewMode = "provider";
      __mainRuntimeContext.clearUnreadForTarget(__mainRuntimeContext.unreadKeyForAccount(pid, uuid));
      const ok = await __mainRuntimeContext.callCommand("switch_account", { providerId: pid, uuid });
      if (ok && __mainRuntimeContext.isMobilePlatform(state.platform)) {
        const refreshed = __mainRuntimeContext.snapshot?.accounts.find((a) => a.providerId === pid && a.uuid === uuid);
        if (__mainRuntimeContext.usesNativeDirectStage(refreshed)) {
          await __mainRuntimeContext.setModal({ kind: "cue-auth", providerId: pid, uuid });
        }
      }
    });
  });

  document.querySelectorAll<HTMLElement>("[data-jump-hit-group]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const gid = btn.dataset.jumpHitGroup;
      const msgId = btn.dataset.jumpMsgId;
      if (!gid || !msgId) return;
      __mainRuntimeContext.pendingScrollMessageId = msgId;
      __mainRuntimeContext.desktopSearchQuery = "";
      __mainRuntimeContext.mobileMessagesQuery = "";
      __mainRuntimeContext.clearUnreadForTarget(__mainRuntimeContext.unreadKeyForGroup(gid));
      if (__mainRuntimeContext.isMobilePlatform(state.platform)) {
        __mainRuntimeContext.viewMode = "groups";
        __mainRuntimeContext.mobileGroupListOpen = false;
      }
      await __mainRuntimeContext.callCommand("select_group_chat", { groupId: gid });
    });
  });
  document.querySelectorAll<HTMLElement>("[data-jump-hit-provider]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const pid = btn.dataset.jumpHitProvider as ProviderId | undefined;
      const uuid = btn.dataset.jumpHitUuid;
      const topicId = btn.dataset.jumpHitTopic;
      const msgId = btn.dataset.jumpMsgId;
      if (!pid || !uuid || !msgId) return;
      __mainRuntimeContext.pendingScrollMessageId = msgId;
      __mainRuntimeContext.desktopSearchQuery = "";
      __mainRuntimeContext.mobileMessagesQuery = "";
      __mainRuntimeContext.clearUnreadForTarget(__mainRuntimeContext.unreadKeyForAccount(pid, uuid));
      __mainRuntimeContext.directTopicsOpen = false;
      if (topicId) {
        try {
          __mainRuntimeContext.snapshot = await __mainRuntimeContext.invoke<ManagerSnapshot>("switch_direct_chat_topic", {
            providerId: pid,
            uuid,
            topicId,
          });
        } catch {
        }
      }
      await __mainRuntimeContext.callCommand("switch_account", { providerId: pid, uuid });
      if (__mainRuntimeContext.isMobilePlatform(state.platform)) {
        const refreshed = __mainRuntimeContext.snapshot?.accounts.find((a) => a.providerId === pid && a.uuid === uuid);
        const ext = (__mainRuntimeContext.snapshot?.externalAgents ?? []).find((e) => e.id === uuid);
        if (__mainRuntimeContext.usesNativeDirectStage(refreshed) || ext) {
          await __mainRuntimeContext.setModal({ kind: "cue-auth", providerId: pid, uuid });
        }
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-appearance-theme]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const m = btn.dataset.appearanceTheme as ThemeMode | undefined;
      if (!m || __mainRuntimeContext.themeMode === m) return;
      __mainRuntimeContext.themeMode = m;
      try {
        localStorage.setItem(__mainRuntimeContext.THEME_STORAGE_KEY, __mainRuntimeContext.themeMode);
      } catch {}
      __mainRuntimeContext.applyTheme();
      __mainRuntimeContext.rerenderPreservingScroll();
    });
  });
  document.querySelectorAll<HTMLButtonElement>("[data-appearance-accent]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const accent = btn.dataset.appearanceAccent;
      if (accent) __mainRuntimeContext.updateAppearanceConfig({ accent });
    });
  });
  document.querySelector<HTMLInputElement>("#appearance-custom-accent")?.addEventListener("input", (ev) => {
    const val = (ev.currentTarget as HTMLInputElement).value;
    if (/^#[0-9a-fA-F]{6}$/.test(val)) {
      __mainRuntimeContext.updateAppearanceConfig({ accent: val }, false);
      document.querySelectorAll<HTMLElement>("[data-appearance-accent]").forEach((el) => {
        el.classList.remove("active");
        el.textContent = "";
      });
    }
  });
  document.querySelectorAll<HTMLButtonElement>("[data-appearance-density]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const d = btn.dataset.appearanceDensity as AppearanceDensity | undefined;
      if (d) __mainRuntimeContext.updateAppearanceConfig({ density: d });
    });
  });
  document.querySelector<HTMLInputElement>("#appearance-social-enabled")?.addEventListener("change", (ev) => {
    __mainRuntimeContext.setDesktopSocialEnabled(Boolean((ev.currentTarget as HTMLInputElement).checked));
  });
  document.querySelectorAll<HTMLButtonElement>("[data-appearance-social-switch]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.dataset.appearanceSocialSwitch as DesktopSocialSwitchMode | undefined;
      if (mode === "split" || mode === "rail") {
        __mainRuntimeContext.setDesktopSocialSwitchMode(mode);
      }
    });
  });
  document.querySelector<HTMLInputElement>("#appearance-blur-slider")?.addEventListener("input", (ev) => {
    const val = Number((ev.currentTarget as HTMLInputElement).value);
    const valEl = document.querySelector("#appearance-blur-val");
    if (valEl) valEl.textContent = `${val}px`;
    __mainRuntimeContext.updateAppearanceConfig({ glassBlurPx: val }, false);
  });
  document.querySelector<HTMLInputElement>("#appearance-reduce-motion")?.addEventListener("change", (ev) => {
    __mainRuntimeContext.updateAppearanceConfig({ reduceMotion: Boolean((ev.currentTarget as HTMLInputElement).checked) }, false);
  });
  document.querySelector<HTMLInputElement>("#appearance-perf-mode")?.addEventListener("change", (ev) => {
    __mainRuntimeContext.updateAppearanceConfig({ performanceMode: Boolean((ev.currentTarget as HTMLInputElement).checked) }, false);
  });
  document.querySelectorAll<HTMLElement>("[data-open-external]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const url = btn.dataset.openExternal;
      if (!url) return;
      await __mainRuntimeContext.invoke("open_external_url", { url }).catch(() => {});
    });
  });

  document.querySelector<HTMLInputElement>("#cmd-palette-input")?.addEventListener("input", (ev) => {
    if (__mainRuntimeContext.modal.kind === "command-palette") {
      __mainRuntimeContext.modal.query = (ev.currentTarget as HTMLInputElement).value;
      __mainRuntimeContext.render();
    }
  });

  document.querySelectorAll<HTMLButtonElement>("[data-cmd-action]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const act = btn.dataset.cmdAction;
      const payload = btn.dataset.cmdPayload || "";
      await __mainRuntimeContext.setModal({ kind: "none" });
      if (act === "open-account") {
        await openAccountModal();
      } else if (act === "switch-account") {
        const [pid, uuid] = payload.split("::");
        if (pid && uuid) {
          __mainRuntimeContext.changeDesktopTab("chats");
          __mainRuntimeContext.viewMode = "provider";
          __mainRuntimeContext.syncDesktopOverlayActive();
          await __mainRuntimeContext.callCommand("switch_account", { providerId: pid, uuid });
        }
      } else if (act === "select-group" && payload) {
        __mainRuntimeContext.changeDesktopTab("chats");
        __mainRuntimeContext.viewMode = "groups";
        __mainRuntimeContext.syncDesktopOverlayActive();
        await __mainRuntimeContext.callCommand("select_group_chat", { groupId: payload });
      } else if (act === "open-appearance") {
        await openSettingsModal("appearance");
      } else if (act === "cycle-theme") {
        __mainRuntimeContext.cycleThemeMode();
      } else if (act && __mainRuntimeContext.snapshot && !__mainRuntimeContext.isMobilePlatform(__mainRuntimeContext.snapshot.platform)) {
        const extCtx = __mainRuntimeContext.buildDesktopExtensionContext(__mainRuntimeContext.snapshot);
        for (const ext of __mainRuntimeContext.getDesktopExtensions()) {
          if (await ext.handleCommandAction?.(act, payload, extCtx)) {
            break;
          }
        }
      }
    });
  });

  if (!__mainRuntimeContext.isMobilePlatform(state.platform)) {
    const extCtx = __mainRuntimeContext.buildDesktopExtensionContext(state);
    for (const ext of __mainRuntimeContext.getDesktopExtensions()) {
      ext.bindEvents?.(extCtx);
    }
  }

  __mainRuntimeContext.bindChatMessageScrollTracking();
}
