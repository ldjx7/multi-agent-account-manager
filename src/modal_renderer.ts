import type { MainRuntimeContext, SettingsTab } from "./main";
import type { ManagerSnapshot, ProviderInfo, ExternalAgentKind, SubscriptionNode, CustomProviderRecord, PromptTemplate } from "./types";

export function renderModal(__mainRuntimeContext: MainRuntimeContext, state: ManagerSnapshot, provider: ProviderInfo): string {
  const platform = state.platform;
  if (__mainRuntimeContext.modal.kind === "none") {
    if (!__mainRuntimeContext.isMobilePlatform(platform)) {
      const extCtx = __mainRuntimeContext.buildDesktopExtensionContext(state);
      for (const ext of __mainRuntimeContext.getDesktopExtensions()) {
        const html = ext.renderModal?.(extCtx);
        if (html) return html;
      }
    }
    return "";
  }
  if (__mainRuntimeContext.modal.kind === "update") {
    return __mainRuntimeContext.renderUpdateModal();
  }
  if (__mainRuntimeContext.modal.kind === "sync") {
    const busyAny = Boolean(
      __mainRuntimeContext.modal.lanShareBusy ||
        __mainRuntimeContext.modal.lanPullBusy ||
        __mainRuntimeContext.modal.lanScanBusy ||
        __mainRuntimeContext.modal.webdavTestBusy ||
        __mainRuntimeContext.modal.webdavPushBusy ||
        __mainRuntimeContext.modal.webdavPullBusy ||
        __mainRuntimeContext.modal.webdavAutoSaving ||
        __mainRuntimeContext.modal.selfHostedAuthBusy ||
        __mainRuntimeContext.modal.selfHostedPullEventsBusy ||
        __mainRuntimeContext.modal.selfHostedDevicesBusy ||
        __mainRuntimeContext.modal.selfHostedLogoutBusy ||
        Boolean(__mainRuntimeContext.modal.selfHostedRevokingId) ||
        __mainRuntimeContext.modal.cloudConfigQrBusy ||
        __mainRuntimeContext.modal.cloudConfigImportBusy ||
        __mainRuntimeContext.modal.fileExportBusy ||
        __mainRuntimeContext.modal.fileImportBusy
    );
    const shareInfo = __mainRuntimeContext.modal.lanShareInfo;
    const isRelayActive = shareInfo?.mode === "relay";
    const exportRes = __mainRuntimeContext.modal.fileExportResult;
    const summary = __mainRuntimeContext.modal.importSummary;
    const selectedKeySet = new Set(__mainRuntimeContext.modal.selectedAccountKeys.map((k) => k.toLowerCase()));
    const totalSyncAccounts = state.accounts.length;
    const selectedSyncAccounts = state.accounts.filter((a) =>
      selectedKeySet.has(`${a.providerId}:${a.uuid}`.toLowerCase())
    ).length;
    const syncAccountPickerHtml =
      totalSyncAccounts > 0
        ? `
          <div class="sync-account-picker">
            <div class="sync-account-picker-head">
              <span id="sync-account-picker-count">${__mainRuntimeContext.tHtml("同步 / 导出账号：{0}", selectedSyncAccounts === totalSyncAccounts ? __mainRuntimeContext.t("全部 {0} 个", totalSyncAccounts) : __mainRuntimeContext.t("已选 {0} / {1} 个", selectedSyncAccounts, totalSyncAccounts))}</span>
              <button id="sync-account-picker-toggle" class="mini-btn" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.modal.accountPickerExpanded ? __mainRuntimeContext.t("收起") : __mainRuntimeContext.t("选择账号")}</button>
            </div>
            ${
              __mainRuntimeContext.modal.accountPickerExpanded
                ? `
              <div class="sync-account-picker-actions">
                <button id="sync-account-select-all" class="mini-btn" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.tHtml("全选")}</button>
                <button id="sync-account-select-none" class="mini-btn" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.tHtml("清空")}</button>
              </div>
              <div class="sync-account-picker-list">
                ${state.accounts
                  .map((acc) => {
                    const key = `${acc.providerId}:${acc.uuid}`;
                    const checked = selectedKeySet.has(key.toLowerCase());
                    const provInfo = state.providers.find((p) => p.id === acc.providerId);
                    const providerLabel = provInfo
                      ? __mainRuntimeContext.localizeProviderShortName(provInfo)
                      : acc.providerId === "muse"
                        ? "Muse"
                        : acc.providerId === "hark"
                          ? "Hark"
                          : acc.providerId === "cue"
                            ? "Cue"
                            : acc.providerId === "xiaodou"
                              ? __mainRuntimeContext.t("小豆")
                              : acc.providerId === "dot"
                                ? "Dot"
                                : acc.providerId === "gemini"
                                  ? "Gemini"
                                  : acc.providerId;
                    const isCustom = __mainRuntimeContext.isCustomProviderId(acc.providerId);
                    const authLabel = isCustom
                      ? __mainRuntimeContext.t("免校验")
                      : acc.authState === "authenticated"
                        ? __mainRuntimeContext.t("已登录")
                        : __mainRuntimeContext.t("未登录");
                    return `
                      <label class="sync-account-pick-item">
                        <input class="sync-account-pick-cb" type="checkbox" data-account-key="${__mainRuntimeContext.escapeHtml(key)}" ${checked ? "checked" : ""} ${busyAny ? "disabled" : ""} />
                        <span class="sync-account-pick-tag">${__mainRuntimeContext.escapeHtml(providerLabel)}</span>
                        <span class="sync-account-pick-name">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.localizeAccountAlias(acc.alias))}</span>
                        <span class="sync-account-pick-auth ${isCustom || acc.authState === "authenticated" ? "ok" : ""}">${authLabel}</span>
                      </label>
                    `;
                  })
                  .join("")}
              </div>
            `
                : ""
            }
          </div>
        `
        : "";
    const tabBody =
      __mainRuntimeContext.modal.tab === "lan"
        ? `
          <div class="sync-section">
            <div class="sync-section-title">${__mainRuntimeContext.tHtml("作为发送端（生成临时加密共享）")}</div>
            <label class="sync-relay-toggle">
              <input id="sync-relay-toggle" type="checkbox" ${__mainRuntimeContext.modal.relayEnabled ? "checked" : ""} ${busyAny ? "disabled" : ""} />
              <span>${__mainRuntimeContext.tHtml("启用官网 / Cloudflare 加密中转通道（默认关闭，跨网或开代理时可选）")}</span>
            </label>
            ${
              __mainRuntimeContext.modal.relayEnabled
                ? `
              <div class="sync-privacy-note">${__mainRuntimeContext.tHtml("不收集任何用户数据：每次同步均在本地随机生成一次性 256-bit 密钥进行 AES-256-GCM 端到端加密，密钥仅包含在二维码/同步串中，绝不上传服务端；服务端仅临时暂存纯密文，无法解密，3 分钟或拉取完成后立即销毁。")}</div>
              <div class="sync-inline-row">
                <input id="sync-relay-url" class="modal-input" maxlength="260" placeholder="${__mainRuntimeContext.tHtml("官网或自建 Cloudflare Worker 地址（https://...）")}" value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.relayUrlDraft)}" autocomplete="off" spellcheck="false" ${busyAny ? "disabled" : ""} />
                <button id="sync-lan-start-btn" class="btn primary" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.modal.lanShareBusy ? __mainRuntimeContext.t("上传密文中...") : isRelayActive ? __mainRuntimeContext.t("重新生成") : __mainRuntimeContext.t("生成随机加密中转码")}</button>
              </div>
            `
                : `
              <div class="modal-hint">${__mainRuntimeContext.tHtml("默认仅通过本地局域网点对点直连（3 分钟或最多 3 次拉取后自动关闭）。")}</div>
              <div class="sync-inline-row">
                <input id="sync-lan-share-pass" class="modal-input" maxlength="64" placeholder="${__mainRuntimeContext.tHtml("同步口令（留空自动生成 6 位数字 PIN）")}" value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.lanSharePassDraft)}" autocomplete="off" spellcheck="false" ${busyAny ? "disabled" : ""} />
                <button id="sync-lan-start-btn" class="btn primary" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.modal.lanShareBusy ? __mainRuntimeContext.t("开启中...") : shareInfo && !isRelayActive ? __mainRuntimeContext.t("重新开启") : __mainRuntimeContext.t("开启共享")}</button>
              </div>
            `
            }
            ${
              shareInfo
                ? `
              <div class="sync-qr-wrap">
                <div class="sync-qr-box">${shareInfo.qrSvg}</div>
                <div class="sync-meta-grid">
                  <span class="sync-meta-label">${isRelayActive ? __mainRuntimeContext.t("中转通道") : __mainRuntimeContext.t("局域网地址")}</span>
                  <span class="sync-meta-val">${__mainRuntimeContext.escapeHtml(shareInfo.address)}</span>
                  <span class="sync-meta-label">${isRelayActive ? __mainRuntimeContext.t("端到端加密") : __mainRuntimeContext.t("同步口令")}</span>
                  <span class="sync-meta-val">${__mainRuntimeContext.escapeHtml(shareInfo.passphrase)}</span>
                  <span class="sync-meta-label">${__mainRuntimeContext.tHtml("打包内容")}</span>
                  <span>${__mainRuntimeContext.tHtml("{0} 个账号（含 {1} 个登录态）", shareInfo.accountCount, shareInfo.cookieAccountCount)}</span>
                  <span class="sync-meta-label">${isRelayActive ? __mainRuntimeContext.t("销毁策略") : __mainRuntimeContext.t("有效期")}</span>
                  <span>${__mainRuntimeContext.tHtml("约 3 分钟 / 最多 {0} 次拉取{1}", shareInfo.maxDownloads, isRelayActive ? __mainRuntimeContext.t("后自动销毁") : "")}</span>
                </div>
                <div class="sync-ops-row">
                  <button id="sync-lan-copy-uri-btn" class="mini-btn" type="button">${__mainRuntimeContext.tHtml("复制同步串")}</button>
                  <button id="sync-lan-stop-btn" class="mini-btn danger-btn" type="button">${isRelayActive ? __mainRuntimeContext.t("立即销毁并停止") : __mainRuntimeContext.t("停止共享")}</button>
                </div>
              </div>
            `
                : ""
            }
          </div>
          <div class="sync-section">
            <div class="sync-section-title">${__mainRuntimeContext.tHtml("作为接收端（扫码或输入同步串拉取）")}</div>
            ${
              __mainRuntimeContext.isMobilePlatform(state.platform)
                ? `<button id="sync-lan-scan-btn" class="btn primary sync-scan-btn" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.ICON_QR_SCAN}<span>${__mainRuntimeContext.modal.lanScanBusy ? __mainRuntimeContext.t("正在识别并同步...") : __mainRuntimeContext.t("扫码直接同步")}</span></button>`
                : ""
            }
            <input id="sync-lan-pull-addr" class="modal-input" maxlength="512" placeholder="${__mainRuntimeContext.tHtml("输入局域网地址或粘贴 maam-sync:// 同步串（支持局域网与中转码）")}" value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.lanPullAddrDraft)}" autocomplete="off" spellcheck="false" ${busyAny ? "disabled" : ""} />
            <div class="sync-inline-row">
              <input id="sync-lan-pull-pass" class="modal-input" maxlength="128" placeholder="${__mainRuntimeContext.tHtml("口令或二维码自动填入的端到端密钥片段")}" value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.lanPullPassDraft)}" autocomplete="off" spellcheck="false" ${busyAny ? "disabled" : ""} />
              <button id="sync-lan-pull-btn" class="btn primary" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.modal.lanPullBusy ? __mainRuntimeContext.t("拉取中...") : __mainRuntimeContext.t("拉取并合并")}</button>
            </div>
          </div>
        `
        : __mainRuntimeContext.modal.tab === "webdav"
          ? (() => {
              const syncModal = __mainRuntimeContext.modal;
              const qrDetailsHtml = (summaryText: string, showGen: boolean) => `
          <details class="sync-section sync-collapse-box" ${syncModal.cloudConfigQr ? "open" : ""}>
            <summary class="sync-collapse-summary">${summaryText}</summary>
            <div class="sync-collapse-body">
              <div class="modal-hint">${__mainRuntimeContext.tHtml("配置码包含当前服务地址、账号凭据与端到端加密口令，仅限本人设备间绑定。")}</div>
              <div class="sync-ops-row">
                ${showGen ? `<button id="sync-cloud-cfg-gen-btn" class="btn" type="button" ${busyAny ? "disabled" : ""}>${syncModal.cloudConfigQrBusy ? __mainRuntimeContext.t("生成中...") : __mainRuntimeContext.t("生成配置二维码")}</button>` : ""}
                ${
                  __mainRuntimeContext.isMobilePlatform(state.platform)
                    ? `<button id="sync-cloud-cfg-scan-btn" class="btn primary" type="button" ${busyAny ? "disabled" : ""}>${syncModal.cloudConfigImportBusy ? __mainRuntimeContext.t("识别中...") : __mainRuntimeContext.t("扫码导入云配置")}</button>`
                    : ""
                }
              </div>
              ${
                syncModal.cloudConfigQr
                  ? `
                <div class="sync-qr-wrap">
                  <div class="sync-qr-box">${syncModal.cloudConfigQr.qrSvg}</div>
                  <div class="sync-ops-row">
                    <button id="sync-cloud-cfg-copy-btn" class="mini-btn" type="button">${__mainRuntimeContext.tHtml("复制配置串")}</button>
                  </div>
                </div>
              `
                  : ""
              }
              <div class="sync-inline-row">
                <input id="sync-cloud-cfg-input" class="modal-input" maxlength="8192" placeholder="${__mainRuntimeContext.tHtml("粘贴另一台设备生成的 maam-cloud-cfg://... 配置串")}" value="${__mainRuntimeContext.escapeHtml(syncModal.cloudConfigImportDraft)}" autocomplete="off" spellcheck="false" ${busyAny ? "disabled" : ""} />
                <button id="sync-cloud-cfg-import-btn" class="btn primary" type="button" ${busyAny ? "disabled" : ""}>${syncModal.cloudConfigImportBusy ? __mainRuntimeContext.t("导入中...") : __mainRuntimeContext.t("导入并拉取同步")}</button>
              </div>
            </div>
          </details>
        `;
              const hasOfficial = Boolean(
                state.cloudAccount?.loggedIn && state.cloudAccount.isOfficial
              );
              const officialAcct = hasOfficial ? state.cloudAccount : null;
              const providerTabsHtml = hasOfficial
                ? `
            <div class="cloud-provider-tabs">
              <button class="cloud-provider-tab ${syncModal.cloudMode === "official" ? "active" : ""}" data-cloud-mode="official" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.tHtml("官方云同步")}</button>
              <button class="cloud-provider-tab ${syncModal.cloudMode === "webdav" ? "active" : ""}" data-cloud-mode="webdav" type="button" ${busyAny ? "disabled" : ""}>WebDAV</button>
              <button class="cloud-provider-tab ${syncModal.cloudMode === "self_hosted" ? "active" : ""}" data-cloud-mode="self_hosted" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.tHtml("自建同步服务")}</button>
            </div>
        `
                : `
            <div class="cloud-provider-tabs">
              <button class="cloud-provider-tab ${syncModal.cloudMode === "self_hosted" ? "active" : ""}" data-cloud-mode="self_hosted" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.tHtml("自建同步服务")}</button>
              <button class="cloud-provider-tab ${syncModal.cloudMode === "webdav" ? "active" : ""}" data-cloud-mode="webdav" type="button" ${busyAny ? "disabled" : ""}>WebDAV</button>
            </div>
        `;
              if (syncModal.cloudMode === "official" && officialAcct) {
                const shStatus = state.selfHostedSyncStatus;
                const linkedToOfficial =
                  state.settings.webdav?.provider === "self_hosted" &&
                  Boolean(state.settings.webdav?.authToken);
                const syncActive = Boolean(state.settings.webdav?.autoSyncEnabled);
                const badgeClass = !syncActive
                  ? "offline"
                  : shStatus?.connected
                    ? "online"
                    : shStatus?.connecting
                      ? "connecting"
                      : "offline";
                const badgeLabel = !syncActive
                  ? __mainRuntimeContext.t("未开启")
                  : shStatus?.connected
                    ? __mainRuntimeContext.t("已实时连接")
                    : shStatus?.connecting
                      ? __mainRuntimeContext.t("连接中...")
                      : __mainRuntimeContext.t("未实时连接");
                const seqVal =
                  shStatus?.latestSeq ?? state.settings.webdav?.syncEventsCursor ?? 0;
                const hasPassphrase =
                  (__mainRuntimeContext.modal.webdavSyncPassDraft.trim().length >= 4) ||
                  ((state.settings.webdav?.syncPassphrase ?? "").trim().length >= 4);
                return `
          <div class="sync-section">
            ${providerTabsHtml}
            <div class="self-hosted-status-card" data-sync-status-card="official">
              <div class="self-hosted-status-head">
                <div>
                  <div class="self-hosted-account-label">${__mainRuntimeContext.tHtml("官方账号：{0}", __mainRuntimeContext.escapeHtml(officialAcct.username))}</div>
                  <div class="self-hosted-server-url">${__mainRuntimeContext.tHtml("官方端到端加密实时同步 · 本地加密上传，服务端仅存密文")}</div>
                </div>
                <span class="self-hosted-badge ${badgeClass}" data-sync-badge>${__mainRuntimeContext.escapeHtml(badgeLabel)}${syncActive ? ` · seq #${seqVal}` : ""}</span>
              </div>
              <div class="modal-hint" data-sync-err ${shStatus?.lastError ? "" : 'style="display:none"'}>${shStatus?.lastError ? __mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(shStatus.lastError)) : ""}</div>
              <div class="modal-hint" data-sync-last ${state.settings.webdav?.lastSyncStatus ? "" : 'style="display:none"'}>${state.settings.webdav?.lastSyncStatus ? __mainRuntimeContext.tHtml("最近同步：{0}{1}", __mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(state.settings.webdav.lastSyncStatus)), state.settings.webdav.lastSyncAtMs ? ` (${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.formatLocalDateTime(state.settings.webdav.lastSyncAtMs))})` : "") : ""}</div>
              ${
                linkedToOfficial && hasPassphrase
                  ? `
                <div class="sync-ops-row">
                  <button id="sync-sh-pull-events-btn" class="btn primary" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.modal.selfHostedPullEventsBusy ? __mainRuntimeContext.t("同步中...") : __mainRuntimeContext.t("立即同步")}</button>
                  <button id="sync-webdav-push-btn" class="btn" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.modal.webdavPushBusy ? __mainRuntimeContext.t("上传中...") : __mainRuntimeContext.t("上传快照")}</button>
                  <button id="sync-webdav-pull-btn" class="btn" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.modal.webdavPullBusy ? __mainRuntimeContext.t("拉取中...") : __mainRuntimeContext.t("拉取全量快照")}</button>
                </div>
              `
                  : ""
              }
            </div>
            ${__mainRuntimeContext.modal.webdavHint ? `<div class="modal-hint">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(__mainRuntimeContext.modal.webdavHint))}</div>` : ""}
          </div>
          <div class="sync-section">
            <div class="sync-section-title">${__mainRuntimeContext.tHtml("实时同步与端到端加密口令")}</div>
            <label class="sync-relay-toggle">
              <input id="sync-sh-realtime" type="checkbox" ${__mainRuntimeContext.modal.selfHostedRealtimeEnabled ? "checked" : ""} ${busyAny ? "disabled" : ""} />
              <span>${__mainRuntimeContext.tHtml("开启官方实时同步（消息 / 笔记 / 账号 / 加密附件）")}</span>
            </label>
            <label class="sync-relay-toggle">
              <input id="sync-webdav-auto-full" type="checkbox" ${__mainRuntimeContext.modal.webdavAutoIncludeFullConfig ? "checked" : ""} ${busyAny ? "disabled" : ""} />
              <span>${__mainRuntimeContext.tHtml("后台自动备份包含全量配置（Cookie + 内置大脑 + MCP + 网关 / IM + 代理池）")}</span>
            </label>
            <div class="sync-inline-row">
              <input id="sync-webdav-sync-pass" class="modal-input" type="password" maxlength="128" placeholder="${__mainRuntimeContext.tHtml("设置端到端加密口令（至少 4 位，本机加密不传服务端）")}" value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.webdavSyncPassDraft)}" autocomplete="off" ${busyAny ? "disabled" : ""} />
              <button id="sync-webdav-auto-save-btn" class="btn primary" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.modal.webdavAutoSaving ? __mainRuntimeContext.t("保存中...") : syncActive ? __mainRuntimeContext.t("保存设置") : __mainRuntimeContext.t("开启官方同步")}</button>
            </div>
          </div>
          ${linkedToOfficial ? qrDetailsHtml(__mainRuntimeContext.tHtml("跨设备一键绑定（二维码 / 配置串）"), false) : ""}
        `;
              }
              if (syncModal.cloudMode === "self_hosted") {
                const shLoggedIn =
                  state.settings.webdav?.provider === "self_hosted" &&
                  Boolean(state.settings.webdav?.authToken);
                const shStatus = state.selfHostedSyncStatus;
                const badgeClass = shStatus?.connected
                  ? "online"
                  : shStatus?.connecting
                    ? "connecting"
                    : "offline";
                const badgeLabel = shStatus?.connected
                  ? __mainRuntimeContext.t("已实时连接")
                  : shStatus?.connecting
                    ? __mainRuntimeContext.t("连接中...")
                    : __mainRuntimeContext.t("未实时连接");
                const seqVal =
                  shStatus?.latestSeq ?? state.settings.webdav?.syncEventsCursor ?? 0;
                const revokingId = __mainRuntimeContext.modal.selfHostedRevokingId;
                const devicesHtml =
                  __mainRuntimeContext.modal.selfHostedDevicesOpen && __mainRuntimeContext.modal.selfHostedDevices
                    ? `<div class="self-hosted-device-list">
                        ${
                          __mainRuntimeContext.modal.selfHostedDevices.length === 0
                            ? `<div class="modal-hint">${__mainRuntimeContext.tHtml("暂无其他设备记录")}</div>`
                            : __mainRuntimeContext.modal.selfHostedDevices
                                .map(
                                  (dev) => `
                              <div class="self-hosted-device-row">
                                <div class="self-hosted-device-meta">
                                  <div class="self-hosted-device-name">${__mainRuntimeContext.escapeHtml(dev.deviceName)} ${dev.current ? `<span class="self-hosted-badge online">${__mainRuntimeContext.tHtml("本机")}</span>` : ""}</div>
                                  <div class="self-hosted-device-sub">${__mainRuntimeContext.escapeHtml(dev.platform)} · ${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.formatLocalDateTime(dev.lastSeenMs))}</div>
                                </div>
                                <button class="mini-btn danger" data-revoke-device="${__mainRuntimeContext.escapeHtml(dev.deviceId)}" type="button" ${busyAny ? "disabled" : ""}>${revokingId === dev.deviceId ? __mainRuntimeContext.t("处理中...") : __mainRuntimeContext.t("踢出")}</button>
                              </div>
                            `
                                )
                                .join("")
                        }
                      </div>`
                    : "";
                if (shLoggedIn) {
                  return `
          <div class="sync-section">
            ${providerTabsHtml}
            <div class="self-hosted-status-card" data-sync-status-card="self_hosted">
              <div class="self-hosted-status-head">
                <div>
                  <div class="self-hosted-account-label">${__mainRuntimeContext.tHtml("已登录：{0}", __mainRuntimeContext.escapeHtml(state.settings.webdav?.username || "-"))}</div>
                  <div class="self-hosted-server-url">${__mainRuntimeContext.escapeHtml(state.settings.webdav?.url || "")}</div>
                </div>
                <span class="self-hosted-badge ${badgeClass}" data-sync-badge>${__mainRuntimeContext.escapeHtml(badgeLabel)} · seq #${seqVal}</span>
              </div>
              <div class="modal-hint" data-sync-err ${shStatus?.lastError ? "" : 'style="display:none"'}>${shStatus?.lastError ? __mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(shStatus.lastError)) : ""}</div>
              <div class="modal-hint" data-sync-last ${state.settings.webdav?.lastSyncStatus ? "" : 'style="display:none"'}>${state.settings.webdav?.lastSyncStatus ? __mainRuntimeContext.tHtml("最近同步：{0}{1}", __mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(state.settings.webdav.lastSyncStatus)), state.settings.webdav.lastSyncAtMs ? ` (${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.formatLocalDateTime(state.settings.webdav.lastSyncAtMs))})` : "") : ""}</div>
              <div class="sync-ops-row">
                <button id="sync-sh-pull-events-btn" class="btn primary" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.modal.selfHostedPullEventsBusy ? __mainRuntimeContext.t("同步中...") : __mainRuntimeContext.t("立即同步")}</button>
                <button id="sync-webdav-push-btn" class="btn" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.modal.webdavPushBusy ? __mainRuntimeContext.t("上传中...") : __mainRuntimeContext.t("上传快照")}</button>
                <button id="sync-webdav-pull-btn" class="btn" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.modal.webdavPullBusy ? __mainRuntimeContext.t("拉取中...") : __mainRuntimeContext.t("拉取全量快照")}</button>
                <button id="sync-sh-devices-btn" class="btn" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.modal.selfHostedDevicesBusy ? __mainRuntimeContext.t("加载中...") : __mainRuntimeContext.t("已登录设备")}</button>
                <button id="sync-sh-logout-btn" class="btn danger" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.modal.selfHostedLogoutBusy ? __mainRuntimeContext.t("退出中...") : __mainRuntimeContext.t("退出账号")}</button>
              </div>
              ${devicesHtml}
            </div>
            ${__mainRuntimeContext.modal.webdavHint ? `<div class="modal-hint">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(__mainRuntimeContext.modal.webdavHint))}</div>` : ""}
          </div>
          <div class="sync-section">
            <div class="sync-section-title">${__mainRuntimeContext.tHtml("实时同步与端到端加密设置")}</div>
            <label class="sync-relay-toggle">
              <input id="sync-sh-realtime" type="checkbox" ${__mainRuntimeContext.modal.selfHostedRealtimeEnabled ? "checked" : ""} ${busyAny ? "disabled" : ""} />
              <span>${__mainRuntimeContext.tHtml("开启 WebSocket 毫秒级实时推拉（消息 / 笔记 / 账号 / 附件）")}</span>
            </label>
            <label class="sync-relay-toggle">
              <input id="sync-webdav-auto-full" type="checkbox" ${__mainRuntimeContext.modal.webdavAutoIncludeFullConfig ? "checked" : ""} ${busyAny ? "disabled" : ""} />
              <span>${__mainRuntimeContext.tHtml("后台自动备份包含全量配置（Cookie + 内置大脑 + MCP + 网关 / IM + 代理池）")}</span>
            </label>
            <div class="sync-inline-row">
              <input id="sync-webdav-sync-pass" class="modal-input" type="password" maxlength="128" placeholder="${__mainRuntimeContext.tHtml("端到端加密口令（至少 4 位，本机加密不传服务端）")}" value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.webdavSyncPassDraft)}" autocomplete="off" ${busyAny ? "disabled" : ""} />
              <button id="sync-webdav-auto-save-btn" class="btn primary" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.modal.webdavAutoSaving ? __mainRuntimeContext.t("保存中...") : __mainRuntimeContext.t("保存设置")}</button>
            </div>
          </div>
          ${qrDetailsHtml(__mainRuntimeContext.tHtml("跨设备一键绑定（二维码 / 配置串）"), true)}
        `;
                }
                return `
          <div class="sync-section">
            ${providerTabsHtml}
            <div class="modal-hint">${__mainRuntimeContext.tHtml("连接你自己部署的同步服务端（Docker 或 Cloudflare），基于 WebSocket 实时同步群聊、单聊、笔记、账号与加密附件，服务端只存密文。")}</div>
            <input id="sync-webdav-url" class="modal-input" maxlength="512" placeholder="${__mainRuntimeContext.tHtml("自建服务端地址（如 https://hub.example.com 或 http://127.0.0.1:8787）")}" value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.webdavUrlDraft)}" autocomplete="off" spellcheck="false" ${busyAny ? "disabled" : ""} />
            <div class="self-hosted-auth-card">
              <div class="self-hosted-mode-tabs">
                <button class="cloud-provider-tab ${__mainRuntimeContext.modal.selfHostedAuthMode === "login" ? "active" : ""}" data-sh-auth-mode="login" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.tHtml("登录已有账号")}</button>
                <button class="cloud-provider-tab ${__mainRuntimeContext.modal.selfHostedAuthMode === "register" ? "active" : ""}" data-sh-auth-mode="register" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.tHtml("注册新账号")}</button>
              </div>
              <div class="sync-inline-row">
                <input id="sync-webdav-user" class="modal-input" maxlength="64" placeholder="${__mainRuntimeContext.tHtml("同步用户名（3~64 位）")}" value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.webdavUserDraft)}" autocomplete="off" spellcheck="false" ${busyAny ? "disabled" : ""} />
                <input id="sync-sh-pass" class="modal-input" type="password" maxlength="256" placeholder="${__mainRuntimeContext.tHtml("账号登录密码（至少 6 位）")}" value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.selfHostedPassDraft)}" autocomplete="off" ${busyAny ? "disabled" : ""} />
              </div>
              ${
                __mainRuntimeContext.modal.selfHostedAuthMode === "register"
                  ? `<input id="sync-sh-invite" class="modal-input" maxlength="128" placeholder="${__mainRuntimeContext.tHtml("注册邀请码（若服务端未设置 INVITE_CODE 可留空）")}" value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.selfHostedInviteDraft)}" autocomplete="off" spellcheck="false" ${busyAny ? "disabled" : ""} />`
                  : ""
              }
              <input id="sync-sh-e2ee-pass" class="modal-input" type="password" maxlength="128" placeholder="${__mainRuntimeContext.tHtml("端到端加密口令（至少 4 位，本机加密不传服务端）")}" value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.webdavSyncPassDraft)}" autocomplete="off" ${busyAny ? "disabled" : ""} />
              <div class="sync-ops-row">
                <button id="sync-sh-submit-btn" class="btn primary" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.modal.selfHostedAuthBusy ? __mainRuntimeContext.t("连接中...") : __mainRuntimeContext.modal.selfHostedAuthMode === "register" ? __mainRuntimeContext.t("注册并连接同步") : __mainRuntimeContext.t("登录并连接同步")}</button>
              </div>
            </div>
            ${__mainRuntimeContext.modal.webdavHint ? `<div class="modal-hint">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(__mainRuntimeContext.modal.webdavHint))}</div>` : ""}
          </div>
          ${qrDetailsHtml(__mainRuntimeContext.tHtml("已有设备？扫码或粘贴配置串快速接入"), false)}
        `;
              }
              return `
          <div class="sync-section">
            <div class="sync-section-title">${__mainRuntimeContext.tHtml("WebDAV 私有云配置")}</div>
            <div class="modal-hint">${__mainRuntimeContext.tHtml("支持坚果云、Nextcloud、AList / OpenList、NAS 等标准 WebDAV，所有数据均在本机 AES-256-GCM 端到端加密后上传。")}</div>
            ${providerTabsHtml}
            <input id="sync-webdav-url" class="modal-input" maxlength="512" placeholder="${__mainRuntimeContext.tHtml("WebDAV 地址（如 https://dav.jianguoyun.com/dav/diehao/）")}" value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.webdavUrlDraft)}" autocomplete="off" spellcheck="false" ${busyAny ? "disabled" : ""} />
            <div class="sync-inline-row">
              <input id="sync-webdav-user" class="modal-input" maxlength="128" placeholder="${__mainRuntimeContext.tHtml("用户名 / 邮箱")}" value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.webdavUserDraft)}" autocomplete="off" spellcheck="false" ${busyAny ? "disabled" : ""} />
              <input id="sync-webdav-pass" class="modal-input" type="password" maxlength="256" placeholder="${__mainRuntimeContext.tHtml("应用密码")}" value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.webdavPassDraft)}" autocomplete="off" ${busyAny ? "disabled" : ""} />
            </div>
            <div class="sync-inline-row">
              <input id="sync-webdav-filename" class="modal-input" maxlength="128" placeholder="${__mainRuntimeContext.tHtml("同步文件名（默认 maam-sync.maam）")}" value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.webdavFilenameDraft)}" autocomplete="off" spellcheck="false" ${busyAny ? "disabled" : ""} />
              <button id="sync-webdav-test-btn" class="btn" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.modal.webdavTestBusy ? __mainRuntimeContext.t("测试中...") : __mainRuntimeContext.t("测试连接")}</button>
            </div>
            ${__mainRuntimeContext.modal.webdavHint ? `<div class="modal-hint">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(__mainRuntimeContext.modal.webdavHint))}</div>` : ""}
          </div>
          <div class="sync-section">
            <div class="sync-section-title">${__mainRuntimeContext.tHtml("端到端加密上传与合并")}</div>
            <input id="sync-webdav-sync-pass" class="modal-input" type="password" maxlength="128" placeholder="${__mainRuntimeContext.tHtml("设置/输入端到端加密口令（至少 4 位，两端需一致）")}" value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.webdavSyncPassDraft)}" autocomplete="off" ${busyAny ? "disabled" : ""} />
            <div class="sync-ops-row">
              <button id="sync-webdav-push-btn" class="btn primary" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.modal.webdavPushBusy ? __mainRuntimeContext.t("加密上传中...") : __mainRuntimeContext.t("加密上传到云端")}</button>
              <button id="sync-webdav-pull-btn" class="btn" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.modal.webdavPullBusy ? __mainRuntimeContext.t("拉取解密中...") : __mainRuntimeContext.t("从云端拉取并合并")}</button>
            </div>
          </div>
          <div class="sync-section webdav-auto-box">
            <div class="sync-section-title">${__mainRuntimeContext.tHtml("WebDAV 定时自动同步")}</div>
            <label class="sync-relay-toggle">
              <input id="sync-webdav-auto-enabled" type="checkbox" ${__mainRuntimeContext.modal.webdavAutoEnabled ? "checked" : ""} ${busyAny ? "disabled" : ""} />
              <span>${__mainRuntimeContext.tHtml("开启后台定时自动推送变更")}</span>
            </label>
            <label class="sync-relay-toggle">
              <input id="sync-webdav-auto-pull" type="checkbox" ${__mainRuntimeContext.modal.webdavAutoPullStartup ? "checked" : ""} ${busyAny ? "disabled" : ""} />
              <span>${__mainRuntimeContext.tHtml("应用启动时自动从云端拉取并合并")}</span>
            </label>
            <label class="sync-relay-toggle">
              <input id="sync-cloud-auto-push-auth" type="checkbox" ${__mainRuntimeContext.modal.cloudAutoPushOnAuth ? "checked" : ""} ${busyAny ? "disabled" : ""} />
              <span>${__mainRuntimeContext.tHtml("账号登录 / 导入 Cookie 后即时自动推送最新登录态")}</span>
            </label>
            <label class="sync-relay-toggle">
              <input id="sync-cloud-auto-pull-resume" type="checkbox" ${__mainRuntimeContext.modal.cloudAutoPullOnResume ? "checked" : ""} ${busyAny ? "disabled" : ""} />
              <span>${__mainRuntimeContext.tHtml("切回前台或切到失效账号时自动拉取云端最新登录态恢复")}</span>
            </label>
            <label class="sync-relay-toggle">
              <input id="sync-webdav-auto-proxy" type="checkbox" ${__mainRuntimeContext.modal.webdavAutoIncludeProxy ? "checked" : ""} ${busyAny ? "disabled" : ""} />
              <span>${__mainRuntimeContext.tHtml("自动同步中包含代理与代理池配置")}</span>
            </label>
            <label class="sync-relay-toggle">
              <input id="sync-webdav-auto-full" type="checkbox" ${__mainRuntimeContext.modal.webdavAutoIncludeFullConfig ? "checked" : ""} ${busyAny ? "disabled" : ""} />
              <span>${__mainRuntimeContext.tHtml("自动同步中包含全量配置（内置大脑 / MCP / 网关 / IM / 应用设置）")}</span>
            </label>
            <div class="sync-inline-row">
              <label class="modal-desc" for="sync-webdav-auto-interval">${__mainRuntimeContext.tHtml("定时同步间隔（分钟）")}</label>
              <select id="sync-webdav-auto-interval" class="modal-input webdav-interval-select" ${busyAny ? "disabled" : ""}>
                ${(() => {
                  const intervalMins = __mainRuntimeContext.modal.webdavAutoIntervalMins;
                  return [5, 15, 30, 60]
                    .map(
                      (m) =>
                        `<option value="${m}" ${intervalMins === m ? "selected" : ""}>${__mainRuntimeContext.tHtml("每 {0} 分钟", m)}</option>`
                    )
                    .join("");
                })()}
              </select>
              <button id="sync-webdav-auto-save-btn" class="btn primary" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.modal.webdavAutoSaving ? __mainRuntimeContext.t("保存中...") : __mainRuntimeContext.t("保存自动同步设置")}</button>
            </div>
            ${
              state.settings.webdav?.lastSyncStatus
                ? `<div class="modal-hint">${__mainRuntimeContext.tHtml("最近同步：{0}{1}", __mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(state.settings.webdav.lastSyncStatus)), state.settings.webdav.lastSyncAtMs ? ` (${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.formatLocalDateTime(state.settings.webdav.lastSyncAtMs))})` : "")}</div>`
                : ""
            }
          </div>
          ${qrDetailsHtml(__mainRuntimeContext.tHtml("跨设备一键绑定（二维码 / 配置串）"), true)}
        `;
            })()
          : `
          <div class="sync-section">
            <div class="sync-section-title">${__mainRuntimeContext.tHtml("导出加密备份（.maam）")}</div>
            <div class="modal-hint">${__mainRuntimeContext.tHtml("AES-256-GCM 端到端加密包含所有账号、时区、群聊与 Cookie 登录态（代理配置按上方开关决定）。")}</div>
            <div class="sync-inline-row">
              <input id="sync-file-export-pass" class="modal-input" type="password" maxlength="128" placeholder="${__mainRuntimeContext.tHtml("设置加密口令（至少 4 位）")}" value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.fileExportPassDraft)}" autocomplete="off" ${busyAny ? "disabled" : ""} />
              <button id="sync-file-export-btn" class="btn primary" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.modal.fileExportBusy ? __mainRuntimeContext.t("导出中...") : __mainRuntimeContext.t("导出备份")}</button>
            </div>
            ${
              exportRes
                ? `
              <div class="modal-hint">${__mainRuntimeContext.tHtml("已加密 {0} 个账号（{1} 个含 Cookie）。{2}", exportRes.accountCount, exportRes.cookieAccountCount, exportRes.savedPath ? `<br/>${__mainRuntimeContext.tHtml("已保存：")}<code>${__mainRuntimeContext.escapeHtml(exportRes.savedPath)}</code>` : "")}</div>
              <div class="sync-ops-row">
                ${exportRes.downloadId != null ? `<button id="sync-file-reveal-btn" class="mini-btn" type="button">${__mainRuntimeContext.tHtml("打开文件位置")}</button>` : ""}
                ${!exportRes.savedPath ? `<button id="sync-file-download-btn" class="mini-btn" type="button">${__mainRuntimeContext.tHtml("保存 .maam 文件")}</button>` : ""}
                <button id="sync-file-copy-btn" class="mini-btn" type="button">${__mainRuntimeContext.tHtml("复制密文")}</button>
              </div>
            `
                : ""
            }
          </div>
          <div class="sync-section">
            <div class="sync-section-title">${__mainRuntimeContext.tHtml("导入并解密备份")}</div>
            <input id="sync-file-picker" class="sync-file-input" type="file" accept=".maam,.json,application/json,text/plain" ${busyAny ? "disabled" : ""} />
            ${__mainRuntimeContext.modal.fileImportFileName ? `<div class="modal-hint">${__mainRuntimeContext.tHtml("已读取文件：{0}", __mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.fileImportFileName))}${__mainRuntimeContext.modal.fileImportJsonDraft.length > 262144 ? ` (${(__mainRuntimeContext.modal.fileImportJsonDraft.length / (1024 * 1024)).toFixed(1)} MB)` : ""}</div>` : ""}
            <textarea id="sync-file-import-json" class="modal-textarea compact-cookie-textarea" rows="3" placeholder="${__mainRuntimeContext.modal.fileImportFileName && __mainRuntimeContext.modal.fileImportJsonDraft.length > 262144 ? __mainRuntimeContext.tHtml("已从文件载入大体积备份，直接输入口令点击「解密并导入」即可") : __mainRuntimeContext.tHtml("或直接在此粘贴 .maam 加密备份全文")}" spellcheck="false" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.modal.fileImportFileName && __mainRuntimeContext.modal.fileImportJsonDraft.length > 262144 ? "" : __mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.fileImportJsonDraft)}</textarea>
            <div class="sync-inline-row">
              <input id="sync-file-import-pass" class="modal-input" type="password" maxlength="128" placeholder="${__mainRuntimeContext.tHtml("输入备份时的解密口令")}" value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.fileImportPassDraft)}" autocomplete="off" ${busyAny ? "disabled" : ""} />
              <button id="sync-file-import-btn" class="btn primary" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.modal.fileImportBusy ? __mainRuntimeContext.t("导入中...") : __mainRuntimeContext.t("解密并导入")}</button>
            </div>
          </div>
        `;
    return `
      <div class="${__mainRuntimeContext.modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card sync-modal-card">
          <div class="settings-mobile-head">
            <div class="modal-title">${__mainRuntimeContext.tHtml("多端加密同步")}</div>
            <button id="sync-close-x-btn" class="ghost-icon-btn modal-close-x" type="button" aria-label="${__mainRuntimeContext.tHtml("关闭")}" title="${__mainRuntimeContext.tHtml("关闭")}" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.ICON_WIN_CLOSE}</button>
          </div>
          <div class="sync-tabs">
            <button id="sync-tab-lan" class="sync-tab-btn ${__mainRuntimeContext.modal.tab === "lan" ? "active" : ""}" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.tHtml("扫码 / 局域网")}</button>
            <button id="sync-tab-webdav" class="sync-tab-btn ${__mainRuntimeContext.modal.tab === "webdav" ? "active" : ""}" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.tHtml("云端自动同步")}</button>
            <button id="sync-tab-file" class="sync-tab-btn ${__mainRuntimeContext.modal.tab === "file" ? "active" : ""}" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.tHtml("加密备份文件")}</button>
          </div>
          <label class="sync-relay-toggle">
            <input id="sync-full-config-toggle" type="checkbox" ${__mainRuntimeContext.modal.includeFullConfig ? "checked" : ""} ${busyAny ? "disabled" : ""} />
            <span>${__mainRuntimeContext.tHtml("一键全量备份 / 恢复（总开关：Cookie 登录态 + 内置大脑 + MCP + 网关 / IM + 代理池 + 应用设置）")}</span>
          </label>
          <label class="sync-relay-toggle">
            <input id="sync-include-proxy-toggle" type="checkbox" ${(__mainRuntimeContext.modal.includeProxy || __mainRuntimeContext.modal.includeFullConfig) ? "checked" : ""} ${(busyAny || __mainRuntimeContext.modal.includeFullConfig) ? "disabled" : ""} />
            <span>${__mainRuntimeContext.modal.includeFullConfig ? __mainRuntimeContext.tHtml("已由全量总开关自动包含账号代理与代理池配置") : __mainRuntimeContext.tHtml("同步 / 导出时包含账号代理与代理池配置（默认关闭，跨设备建议关闭）")}</span>
          </label>
          ${syncAccountPickerHtml}
          ${tabBody}
          ${
            summary
              ? `<div class="sync-summary-box">${__mainRuntimeContext.tHtml("同步成功：新增 {0} 个账号，更新 {1} 个账号，写入 {2} 个登录态{3}{4}{5}{6}", summary.addedAccounts, summary.updatedAccounts, summary.importedCookieAccounts, summary.mergedGroups > 0 ? __mainRuntimeContext.t("，合并 {0} 个群聊", summary.mergedGroups) : "", (summary.mergedProxyPools ?? 0) > 0 ? __mainRuntimeContext.t("，合并 {0} 个代理池", summary.mergedProxyPools ?? 0) : "", summary.restoredAppConfig ? __mainRuntimeContext.t("，已恢复全量配置{0}", (summary.mergedMcpServers ?? 0) > 0 ? __mainRuntimeContext.t("（含 {0} 个 MCP）", summary.mergedMcpServers ?? 0) : "") : "", summary.skippedCookieAccounts > 0 ? __mainRuntimeContext.t("（{0} 个 Cookie 写入跳过）", summary.skippedCookieAccounts) : "")}</div>`
              : ""
          }
          ${__mainRuntimeContext.modal.copyHint ? `<div class="modal-hint">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(__mainRuntimeContext.modal.copyHint))}</div>` : ""}
          ${__mainRuntimeContext.modal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(__mainRuntimeContext.modal.error))}</div>` : ""}
          <div class="modal-footer">
            <button id="modal-cancel-btn" class="btn" type="button" ${busyAny ? "disabled" : ""}>${__mainRuntimeContext.tHtml("关闭")}</button>
          </div>
        </div>
      </div>
    `;
  }
  if (__mainRuntimeContext.modal.kind === "settings") {
    const saving = Boolean(__mainRuntimeContext.modal.saving);
    const shortcutPresets = [
      { label: __mainRuntimeContext.t("默认"), val: "CommandOrControl+Shift+M" },
      { label: "Alt+Space", val: "Alt+Space" },
      { label: "Cmd/Ctrl+Alt+A", val: "CommandOrControl+Alt+A" },
      { label: __mainRuntimeContext.t("禁用"), val: "" },
    ];
    const statusText = state.globalShortcutActive
      ? __mainRuntimeContext.t("快捷键已生效")
      : state.globalShortcutError
        ? state.globalShortcutError
        : state.settings.globalShortcut
          ? __mainRuntimeContext.t("未激活")
          : __mainRuntimeContext.t("已禁用");
    const intervalPresets = [
      { label: __mainRuntimeContext.t("5 分钟"), val: 5 },
      { label: __mainRuntimeContext.t("15 分钟"), val: 15 },
      { label: __mainRuntimeContext.t("30 分钟"), val: 30 },
      { label: __mainRuntimeContext.t("仅手动"), val: 0 },
    ];
    const maxWarmPresets = [
      { label: __mainRuntimeContext.t("4 省内存"), val: 4 },
      { label: __mainRuntimeContext.t("10 均衡"), val: 10 },
      { label: __mainRuntimeContext.t("16 高保活"), val: 16 },
      { label: __mainRuntimeContext.t("24 极限"), val: 24 },
    ];
    const idleReclaimPresets = [
      { label: __mainRuntimeContext.t("不回收"), val: 0 },
      { label: __mainRuntimeContext.t("15 分钟"), val: 15 },
      { label: __mainRuntimeContext.t("30 分钟"), val: 30 },
      { label: __mainRuntimeContext.t("60 分钟"), val: 60 },
    ];
    const mhAccounts = state.accounts.filter(
      (a) => a.providerId === "muse" || a.providerId === "hark"
    );
    const mhLightweightCount = mhAccounts.filter((a) => Boolean(a.lightweightChat)).length;
    const mhWebCount = mhAccounts.length - mhLightweightCount;
    const isMobile = __mainRuntimeContext.isMobilePlatform(state.platform);
    const supportsProxy = __mainRuntimeContext.supportsAccountProxy(state.platform);
    const settingsTabs: Array<{ id: SettingsTab; label: string }> = [
      { id: "general", label: __mainRuntimeContext.t("常规") },
      { id: "appearance", label: __mainRuntimeContext.t("外观") },
      { id: "automation", label: __mainRuntimeContext.t("智能与保活") },
      { id: "broadcast" as const, label: __mainRuntimeContext.t("一键群发") },
      { id: "notifications", label: __mainRuntimeContext.t("消息提醒") },
      ...(!isMobile ? [{ id: "integrations" as const, label: __mainRuntimeContext.t("扩展与通道") }] : []),
      { id: "network" as const, label: __mainRuntimeContext.t("网络与诊断") },
    ];
    const requestedTab = __mainRuntimeContext.modal.tab;
    const activeTab: SettingsTab = settingsTabs.some((tb) => tb.id === requestedTab)
      ? requestedTab
      : "general";

    const generalTabHtml = `
      <label class="setting-row" for="modal-language-select">
        <span class="setting-label">${__mainRuntimeContext.tHtml("界面语言")}</span>
        <select id="modal-language-select" class="modal-input setting-select">
          <option value="zh-CN" lang="zh-CN" ${__mainRuntimeContext.getLanguage() === "zh-CN" ? "selected" : ""}>简体中文</option>
          <option value="en" lang="en" ${__mainRuntimeContext.getLanguage() === "en" ? "selected" : ""}>English</option>
        </select>
      </label>
      <div class="appearance-section">
        <div class="appearance-row-head">
          <div>
            <div class="appearance-title">${__mainRuntimeContext.tHtml("消息列表排序")}</div>
            <div class="appearance-sub">${__mainRuntimeContext.desktopChatSortMode === "recent" ? __mainRuntimeContext.tHtml("有新消息自动跳到最上方；置顶会话始终优先") : isMobile ? __mainRuntimeContext.tHtml("保持手动长按拖动排定的顺序，不随新消息跳动；置顶会话始终优先") : __mainRuntimeContext.tHtml("保持手动拖拽排定的顺序，不随新消息跳动；置顶会话始终优先")}</div>
          </div>
          <div class="appearance-seg" role="group">
            <button class="appearance-seg-btn ${__mainRuntimeContext.desktopChatSortMode === "manual" ? "active" : ""}" data-chat-sort-mode="manual" type="button">${__mainRuntimeContext.tHtml("固定顺序")}</button>
            <button class="appearance-seg-btn ${__mainRuntimeContext.desktopChatSortMode === "recent" ? "active" : ""}" data-chat-sort-mode="recent" type="button">${__mainRuntimeContext.tHtml("新消息置前")}</button>
          </div>
        </div>
      </div>
      <div class="appearance-section">
        <div class="appearance-row-head">
          <div>
            <div class="appearance-title">${__mainRuntimeContext.tHtml("翻译与 Agent 账号")}</div>
            <div class="appearance-sub">${__mainRuntimeContext.tHtml("社交指纹容器右键翻译时使用的引擎与目标语言；选协议翻译可指定 Muse（独立旁聊）、Hark、Cue、小豆、Dot 及 API/CLI 成员多号轮询。")}</div>
          </div>
        </div>
        <label class="setting-row" for="modal-translation-engine">
          <span class="setting-label">${__mainRuntimeContext.tHtml("翻译引擎")}</span>
          <select id="modal-translation-engine" class="modal-input setting-select" ${saving ? "disabled" : ""}>
            <option value="free" ${__mainRuntimeContext.modal.translationEngine === "free" ? "selected" : ""}>${__mainRuntimeContext.tHtml("免费翻译（免配置）")}</option>
            <option value="muse_side_chat" ${__mainRuntimeContext.modal.translationEngine === "muse_side_chat" ? "selected" : ""}>${__mainRuntimeContext.tHtml("AI 助手协议翻译（支持全部 Agent 账号）")}</option>
            <option value="brain" ${__mainRuntimeContext.modal.translationEngine === "brain" ? "selected" : ""}>${__mainRuntimeContext.tHtml("本机内置大脑 / API")}</option>
          </select>
        </label>
        <label class="setting-row" for="modal-translation-lang">
          <span class="setting-label">${__mainRuntimeContext.tHtml("接收消息默认译为")}</span>
          <select id="modal-translation-lang" class="modal-input setting-select" ${saving ? "disabled" : ""}>
            <option value="zh-CN" ${__mainRuntimeContext.modal.translationTargetLang === "zh-CN" ? "selected" : ""}>简体中文 (zh-CN)</option>
            <option value="en" ${__mainRuntimeContext.modal.translationTargetLang === "en" ? "selected" : ""}>English (en)</option>
            <option value="ja" ${__mainRuntimeContext.modal.translationTargetLang === "ja" ? "selected" : ""}>日本語 (ja)</option>
            <option value="ko" ${__mainRuntimeContext.modal.translationTargetLang === "ko" ? "selected" : ""}>한국어 (ko)</option>
            <option value="es" ${__mainRuntimeContext.modal.translationTargetLang === "es" ? "selected" : ""}>Español (es)</option>
          </select>
        </label>
        <label class="setting-row" for="modal-translation-secondary-lang">
          <span class="setting-label">${__mainRuntimeContext.tHtml("已是默认语言时互译为（含输入框）")}</span>
          <select id="modal-translation-secondary-lang" class="modal-input setting-select" ${saving ? "disabled" : ""}>
            <option value="en" ${__mainRuntimeContext.modal.translationSecondaryLang === "en" ? "selected" : ""}>English (en)</option>
            <option value="zh-CN" ${__mainRuntimeContext.modal.translationSecondaryLang === "zh-CN" ? "selected" : ""}>简体中文 (zh-CN)</option>
            <option value="ja" ${__mainRuntimeContext.modal.translationSecondaryLang === "ja" ? "selected" : ""}>日本語 (ja)</option>
            <option value="ko" ${__mainRuntimeContext.modal.translationSecondaryLang === "ko" ? "selected" : ""}>한국어 (ko)</option>
            <option value="es" ${__mainRuntimeContext.modal.translationSecondaryLang === "es" ? "selected" : ""}>Español (es)</option>
          </select>
        </label>
        ${(() => {
          if (__mainRuntimeContext.modal.translationEngine !== "muse_side_chat") return "";
          const selectedUuids = __mainRuntimeContext.modal.translationMuseUuids;
          const protoProviders = new Set(["muse", "hark", "cue", "xiaodou", "dot", "gemini"]);
          const providerTagMap: Record<string, string> = {
            muse: "Muse",
            hark: "Hark",
            cue: "Cue",
            xiaodou: __mainRuntimeContext.t("小豆"),
            dot: "Dot",
            gemini: "Gemini",
          };
          const items: Array<{ id: string; tag: string; label: string }> = [];
          for (const a of state.accounts) {
            if (!protoProviders.has(a.providerId)) continue;
            items.push({
              id: a.uuid,
              tag: providerTagMap[a.providerId] ?? a.providerId,
              label: __mainRuntimeContext.localizeAccountAlias(a.alias),
            });
          }
          for (const ext of state.externalAgents ?? []) {
            if (isMobile && ext.kind === "local_cli") continue;
            items.push({
              id: `ext:${ext.id}`,
              tag: ext.kind === "local_cli" ? "CLI" : "API",
              label: ext.name,
            });
          }
          if (items.length === 0) {
            return `<div class="modal-hint">${__mainRuntimeContext.tHtml("当前尚未添加可用的 Agent 账号，请先在 AI 助手中登录 Muse / Hark / Cue / 小豆 / Dot 或配置 API 成员。")}</div>`;
          }
          return `
            <div class="setting-field">
              <div class="setting-field-head">
                <span class="modal-desc">${__mainRuntimeContext.tHtml("指定用于翻译的 Agent 账号（多选自动轮询，全不选则自动使用全部已登录 Agent 及 API 成员）")}</span>
              </div>
              <div class="preset-chips">
                ${(() => {
                  const selectedLower = new Set(selectedUuids.map((s) => s.toLowerCase()));
                  return items
                    .map((item) => {
                      const checked = selectedLower.has(item.id.toLowerCase());
                      return `<label class="preset-chip" style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;">
                        <input type="checkbox" data-translation-muse-uuid="${__mainRuntimeContext.escapeHtml(item.id)}" ${checked ? "checked" : ""} ${saving ? "disabled" : ""} />
                        <span class="wx-brand-tag">${__mainRuntimeContext.escapeHtml(item.tag)}</span>
                        <span>${__mainRuntimeContext.escapeHtml(item.label)}</span>
                      </label>`;
                    })
                    .join("");
                })()}
              </div>
            </div>
          `;
        })()}
      </div>
      ${!isMobile ? `
      <label class="setting-row" for="modal-tray-checkbox">
        <span class="setting-label">${__mainRuntimeContext.tHtml("关闭主窗口时最小化到系统托盘")}</span>
        <input id="modal-tray-checkbox" class="setting-checkbox" type="checkbox" ${__mainRuntimeContext.modal.minimizeToTray ? "checked" : ""} ${saving ? "disabled" : ""} />
      </label>
      <label class="setting-row" for="modal-prevent-sleep-checkbox">
        <span class="setting-label">${__mainRuntimeContext.tHtml("防止电脑休眠（运行期间保持系统唤醒）")}</span>
        <input id="modal-prevent-sleep-checkbox" class="setting-checkbox" type="checkbox" ${__mainRuntimeContext.modal.preventSleep ? "checked" : ""} ${saving ? "disabled" : ""} />
      </label>
      <div class="setting-field">
        <div class="setting-field-head">
          <label class="modal-desc" for="modal-download-directory">${__mainRuntimeContext.tHtml("文件下载位置")}</label>
        </div>
        <input id="modal-download-directory" class="modal-input" readonly value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.downloadDirectory || __mainRuntimeContext.t("系统默认下载目录"))}" />
        <div class="preset-chips">
          <button id="modal-pick-download-directory" class="btn mini-test-btn" type="button" ${saving || __mainRuntimeContext.modal.pickingDownloadDirectory ? "disabled" : ""}>${__mainRuntimeContext.tHtml("选择文件夹")}</button>
          <button id="modal-reset-download-directory" class="btn mini-test-btn" type="button" ${saving || __mainRuntimeContext.modal.pickingDownloadDirectory || !__mainRuntimeContext.modal.downloadDirectory ? "disabled" : ""}>${__mainRuntimeContext.tHtml("恢复默认")}</button>
        </div>
      </div>
      <div class="setting-field">
        <div class="setting-field-head">
          <label class="modal-desc" for="modal-shortcut-input">${__mainRuntimeContext.tHtml("全局呼出 / 隐藏快捷键")}</label>
          <span class="shortcut-status-pill ${state.globalShortcutActive ? "ok" : state.globalShortcutError ? "err" : ""}" title="${__mainRuntimeContext.escapeHtml(statusText)}">${__mainRuntimeContext.escapeHtml(state.globalShortcutActive ? __mainRuntimeContext.t("已生效") : state.globalShortcutError ? __mainRuntimeContext.t("注册失败") : __mainRuntimeContext.t("未启用"))}</span>
        </div>
        <input id="modal-shortcut-input" class="modal-input" maxlength="80" placeholder="${__mainRuntimeContext.tHtml("CommandOrControl+Shift+M（留空禁用）")}" value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.globalShortcut)}" autocomplete="off" spellcheck="false" ${saving ? "disabled" : ""} />
        <div class="preset-chips">
          ${shortcutPresets
            .map(
              (p) =>
                `<button class="preset-chip" data-shortcut-preset="${__mainRuntimeContext.escapeHtml(p.val)}" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.escapeHtml(p.label)}</button>`
            )
            .join("")}
        </div>
        ${state.globalShortcutError && !__mainRuntimeContext.modal.error ? `<div class="modal-hint error-hint">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(state.globalShortcutError))}</div>` : `<div class="modal-hint">${__mainRuntimeContext.tHtml("在任意应用中按下快捷键即可显示或隐藏主窗口；托盘菜单可完全退出。")}</div>`}
      </div>
      ` : ""}
    `;

    const automationTabHtml = `
      <label class="setting-row" for="modal-auto-approve-checkbox">
        <span class="setting-label">${isMobile ? __mainRuntimeContext.t("自动审批权限请求（协议模式）") : __mainRuntimeContext.t("自动审批权限请求（前台与后台保活账号）")}</span>
        <input id="modal-auto-approve-checkbox" class="setting-checkbox" type="checkbox" ${__mainRuntimeContext.modal.autoApprove ? "checked" : ""} ${saving ? "disabled" : ""} />
      </label>
      <div class="modal-hint">${isMobile ? __mainRuntimeContext.t("开启后，单聊/群聊协议模式的工具授权请求将自动允许，并跳过删除/退出/支付等高危操作。") : __mainRuntimeContext.t("开启后，单聊/群聊协议模式与保活网页的工具授权请求将自动允许，并跳过删除/退出/支付等高危操作。")}</div>
      <label class="setting-row" for="modal-protocol-transport-checkbox">
        <span class="setting-label">${__mainRuntimeContext.tHtml("启用协议直连加速（Hark / Muse / Cue / 小豆，失败自动回退 WebView）")}</span>
        <input id="modal-protocol-transport-checkbox" class="setting-checkbox" type="checkbox" ${__mainRuntimeContext.modal.enableProtocolTransport ? "checked" : ""} ${saving ? "disabled" : ""} />
      </label>
      <label class="setting-row" for="modal-ai-note-access-checkbox">
        <span class="setting-label">${__mainRuntimeContext.tHtml("允许 AI 读写全局笔记本（单聊与群聊）")}</span>
        <input id="modal-ai-note-access-checkbox" class="setting-checkbox" type="checkbox" data-ai-note-access-toggle="1" ${state.settings.aiNoteAccessEnabled ? "checked" : ""} ${saving ? "disabled" : ""} />
      </label>
      <div class="modal-hint">${__mainRuntimeContext.tHtml("开启后，所有单聊与群聊成员可自动新建/追加/读取笔记；改写或删除整篇笔记前仍需你点击确认。")}</div>
      ${!isMobile ? `
      <label class="setting-row" for="modal-isolate-proxy-checkbox">
        <span class="setting-label">${__mainRuntimeContext.tHtml("同代理仅保活当前账号（防多号同 IP 限流）")}</span>
        <input id="modal-isolate-proxy-checkbox" class="setting-checkbox" type="checkbox" ${__mainRuntimeContext.modal.isolateSameProxyKeepAlive ? "checked" : ""} ${saving ? "disabled" : ""} />
      </label>
      <div class="modal-hint">${__mainRuntimeContext.tHtml("开启后，未配独立代理或共用同一代理的同平台账号仅保持当前活跃窗口，切号自动释放旧窗口；关闭则恢复全部后台预热保活。")}</div>
      <div class="setting-field">
        <div class="setting-field-head">
          <label class="modal-desc" for="modal-max-warm-input">${__mainRuntimeContext.tHtml("后台保活窗口上限")}</label>
        </div>
        <input id="modal-max-warm-input" class="modal-input" type="number" min="2" max="24" step="1" value="${__mainRuntimeContext.escapeHtml(String(__mainRuntimeContext.modal.maxWarmDesktopViews))}" ${saving ? "disabled" : ""} />
        <div class="preset-chips">
          ${maxWarmPresets
            .map(
              (p) =>
                `<button class="preset-chip" data-max-warm-preset="${p.val}" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.escapeHtml(p.label)}</button>`
            )
            .join("")}
        </div>
        <div class="modal-hint">${__mainRuntimeContext.tHtml("同时保留在后台的网页实例数（2–24）。常用账号多可调大至 16–24；调大将增加内存占用。")}</div>
      </div>
      <div class="setting-field">
        <div class="setting-field-head">
          <label class="modal-desc" for="modal-idle-reclaim-input">${__mainRuntimeContext.tHtml("后台空闲自动回收（分钟）")}</label>
        </div>
        <input id="modal-idle-reclaim-input" class="modal-input" type="number" min="0" max="180" step="1" value="${__mainRuntimeContext.escapeHtml(String(__mainRuntimeContext.modal.idleReclaimMins))}" ${saving ? "disabled" : ""} />
        <div class="preset-chips">
          ${idleReclaimPresets
            .map(
              (p) =>
                `<button class="preset-chip" data-idle-reclaim-preset="${p.val}" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.escapeHtml(p.label)}</button>`
            )
            .join("")}
        </div>
        <div class="modal-hint">${__mainRuntimeContext.tHtml("超过此时长未使用的后台网页将自动释放（最低保留一半热槽位，切入群聊不再清空）；设为 0 表示不自动回收。")}</div>
      </div>
      ${
        mhAccounts.length > 0
          ? `
        <div class="setting-field">
          <div class="setting-field-head">
            <span class="modal-desc">${__mainRuntimeContext.tHtml("Muse / Hark 原生轻量模式")}</span>
            <span class="modal-hint">${__mainRuntimeContext.tHtml("{0} 个网页端 · {1} 个轻量", mhWebCount, mhLightweightCount)}</span>
          </div>
          <div class="preset-chips">
            <button id="modal-batch-lightweight-on-btn" class="btn mini-test-btn" type="button" ${saving || mhWebCount === 0 ? "disabled" : ""}>${__mainRuntimeContext.tHtml("一键全部切轻量")}</button>
            <button id="modal-batch-lightweight-off-btn" class="btn mini-test-btn" type="button" ${saving || mhLightweightCount === 0 ? "disabled" : ""}>${__mainRuntimeContext.tHtml("全部切回网页")}</button>
          </div>
          <div class="modal-hint">${__mainRuntimeContext.tHtml("轻量模式不启网页视图、不占保活名额，几十个账号也能秒切并收发消息；遇到风控验证时点「切回网页端」即可。")}</div>
        </div>
      `
          : ""
      }
      <div class="setting-field">
        <div class="setting-field-head">
          <label class="modal-desc" for="modal-sync-interval-input">${__mainRuntimeContext.tHtml("后台静默保活 / 额度检测间隔（分钟）")}</label>
        </div>
        <input id="modal-sync-interval-input" class="modal-input" type="number" min="0" max="120" step="1" value="${__mainRuntimeContext.escapeHtml(String(__mainRuntimeContext.modal.silentSyncIntervalMins))}" ${saving ? "disabled" : ""} />
        <div class="preset-chips">
          ${intervalPresets
            .map(
              (p) =>
                `<button class="preset-chip" data-sync-interval-preset="${p.val}" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.escapeHtml(p.label)}</button>`
            )
            .join("")}
        </div>
        <div class="modal-hint">${__mainRuntimeContext.tHtml("窗口切回与定时检查均受此间隔限制；设为 0 则仅手动刷新。")}</div>
      </div>
      ` : ""}
    `;

    const notificationsTabHtml = `
      <div class="setting-field">
        <div class="setting-field-head">
          <span class="modal-desc">${__mainRuntimeContext.tHtml("消息提醒与提示音（协议直聊 / 群聊回复）")}</span>
          <button id="modal-test-notify-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("测试通知")}</button>
        </div>
        <label class="setting-row" for="modal-reply-notification-checkbox">
          <span class="setting-label">${__mainRuntimeContext.tHtml("AI 回复时弹出系统通知")}</span>
          <input id="modal-reply-notification-checkbox" class="setting-checkbox" type="checkbox" ${__mainRuntimeContext.modal.replyNotificationEnabled ? "checked" : ""} ${saving ? "disabled" : ""} />
        </label>
        <label class="setting-row" for="modal-reply-sound-checkbox">
          <span class="setting-label">${__mainRuntimeContext.tHtml("AI 回复时播放提示音")}</span>
          <input id="modal-reply-sound-checkbox" class="setting-checkbox" type="checkbox" ${__mainRuntimeContext.modal.replySoundEnabled ? "checked" : ""} ${saving ? "disabled" : ""} />
        </label>
        <div class="notify-sound-panel">
          <div class="notify-sound-row">
            <span class="notify-sound-label">${__mainRuntimeContext.tHtml("提示音音量")}</span>
            <div class="notify-sound-controls">
              <input id="modal-reply-sound-volume" class="notify-volume-slider" type="range" min="10" max="100" step="5" value="${__mainRuntimeContext.escapeHtml(String(__mainRuntimeContext.modal.replySoundVolume))}" ${saving ? "disabled" : ""} />
              <span id="modal-reply-sound-volume-pct" class="notify-volume-pct">${__mainRuntimeContext.escapeHtml(String(__mainRuntimeContext.modal.replySoundVolume))}%</span>
              <button id="modal-preview-sound-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("试听")}</button>
            </div>
          </div>
          <div class="notify-sound-row">
            <span class="notify-sound-label">${__mainRuntimeContext.tHtml("内置音效")}</span>
            <div class="notify-sound-presets">
              ${(() => {
                const currentPreset = __mainRuntimeContext.modal.replySoundPreset;
                const hasCustomSound = Boolean(__mainRuntimeContext.modal.replySoundCustomDataUrl);
                return __mainRuntimeContext.REPLY_SOUND_PRESETS.map((preset) => {
                  const active = !hasCustomSound && currentPreset === preset.id;
                  return `<button class="notify-preset-btn${active ? " active" : ""}" type="button" data-reply-sound-preset="${preset.id}" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml(preset.label)}</button>`;
                }).join("");
              })()}
            </div>
          </div>
          <div class="notify-sound-row">
            <span class="notify-sound-label">${__mainRuntimeContext.tHtml("通知音效")}</span>
            ${(() => {
              const soundTitle = __mainRuntimeContext.modal.replySoundCustomDataUrl
                ? __mainRuntimeContext.modal.replySoundCustomName || __mainRuntimeContext.t("自定义通知音")
                : `${__mainRuntimeContext.t("内置")} · ${__mainRuntimeContext.t(__mainRuntimeContext.resolveReplySoundPreset(__mainRuntimeContext.modal.replySoundPreset).label)}`;
              return `<span class="notify-sound-name" title="${__mainRuntimeContext.escapeHtml(soundTitle)}">${__mainRuntimeContext.escapeHtml(soundTitle)}</span>`;
            })()}
            <div class="notify-sound-actions">
              <input id="modal-reply-sound-file" type="file" accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac,.flac,.webm" hidden />
              <button id="modal-pick-sound-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("选择音频")}</button>
              ${__mainRuntimeContext.modal.replySoundCustomDataUrl ? `<button id="modal-clear-sound-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("恢复默认")}</button>` : ""}
            </div>
          </div>
          <div class="modal-hint">${__mainRuntimeContext.tHtml("内置 4 套通知音效，也可上传 MP3 / WAV / M4A / OGG 自定义音频（2MB 以内）。")}</div>
        </div>
        <label class="setting-row" for="modal-notify-background-only-checkbox">
          <span class="setting-label">${__mainRuntimeContext.tHtml("仅窗口后台或非当前会话时提醒")}</span>
          <input id="modal-notify-background-only-checkbox" class="setting-checkbox" type="checkbox" ${__mainRuntimeContext.modal.notifyOnlyWhenBackground ? "checked" : ""} ${saving ? "disabled" : ""} />
        </label>
        <div class="modal-hint">${__mainRuntimeContext.tHtml("覆盖协议直聊与群聊 AI 回复，可随时关闭通知或声音；网页模式不触发。")}</div>
      </div>
    `;

    const integrationsTabHtml = !isMobile
      ? `
      <div class="setting-field bridge-settings-card">
        <div class="setting-field-head">
          <span class="modal-desc">${__mainRuntimeContext.tHtml("Chrome 浏览器伴侣（多账号操控 Chrome）")}</span>
          ${(() => {
            const st = __mainRuntimeContext.modal.bridgeStatus;
            const badgeCls = st?.running
              ? "ok"
              : st?.lastError
              ? "err"
              : "";
            const badgeTxt = st?.running
              ? __mainRuntimeContext.t("监听中 · {0} 个扩展已连接", st.connectedClients)
              : st?.lastError
              ? __mainRuntimeContext.t("启动失败")
              : __mainRuntimeContext.t("未启用");
            return `<span class="shortcut-status-pill ${badgeCls}" title="${__mainRuntimeContext.escapeHtml(st?.lastError ?? "")}">${__mainRuntimeContext.escapeHtml(badgeTxt)}</span>`;
          })()}
        </div>
        <label class="setting-row" for="modal-bridge-enabled-checkbox">
          <span class="setting-label">${__mainRuntimeContext.tHtml("启用桌面端本地桥接服务（仅限 127.0.0.1 扩展连接）")}</span>
          <input id="modal-bridge-enabled-checkbox" class="setting-checkbox" type="checkbox" ${__mainRuntimeContext.modal.bridgeEnabled ? "checked" : ""} ${saving || __mainRuntimeContext.modal.bridgeSaving ? "disabled" : ""} />
        </label>
        <div class="bridge-grid">
          <div>
            <label class="bridge-sub-label" for="modal-bridge-port-input">${__mainRuntimeContext.tHtml("本地端口（1024–65535）")}</label>
            <input id="modal-bridge-port-input" class="modal-input" type="number" min="1024" max="65535" value="${__mainRuntimeContext.escapeHtml(String(__mainRuntimeContext.modal.bridgePort))}" ${saving || __mainRuntimeContext.modal.bridgeSaving ? "disabled" : ""} />
          </div>
          <div>
            <label class="bridge-sub-label" for="modal-bridge-steps-input">${__mainRuntimeContext.tHtml("自动执行最大步数（1–30）")}</label>
            <input id="modal-bridge-steps-input" class="modal-input" type="number" min="1" max="30" value="${__mainRuntimeContext.escapeHtml(String(__mainRuntimeContext.modal.bridgeMaxSteps))}" ${saving || __mainRuntimeContext.modal.bridgeSaving ? "disabled" : ""} />
          </div>
        </div>
        <label class="setting-row" for="modal-bridge-approval-checkbox">
          <span class="setting-label">${__mainRuntimeContext.tHtml("高危操作（密码框/付款/删除/提交）前人工确认")}</span>
          <input id="modal-bridge-approval-checkbox" class="setting-checkbox" type="checkbox" ${__mainRuntimeContext.modal.bridgeRequireApproval ? "checked" : ""} ${saving || __mainRuntimeContext.modal.bridgeSaving ? "disabled" : ""} />
        </label>
        <div>
          <span class="bridge-sub-label">${__mainRuntimeContext.tHtml("配对密钥")}</span>
          <div class="bridge-token-row">
            <input id="modal-bridge-token-input" class="modal-input" type="text" readonly value="${__mainRuntimeContext.escapeHtml(state.settings.browserBridge?.token ?? "")}" placeholder="${__mainRuntimeContext.tHtml("点击「应用并启用」自动生成")}" />
            <button id="modal-bridge-copy-token-btn" class="btn mini-test-btn" type="button" ${!(state.settings.browserBridge?.token ?? "").trim() ? "disabled" : ""}>${__mainRuntimeContext.tHtml("复制密钥")}</button>
            <button id="modal-bridge-regen-token-btn" class="btn mini-test-btn" type="button" ${saving || __mainRuntimeContext.modal.bridgeSaving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("重置密钥")}</button>
          </div>
        </div>
        <div class="bridge-actions-row">
          <button id="modal-bridge-apply-btn" class="btn mini-test-btn primary" type="button" ${saving || __mainRuntimeContext.modal.bridgeSaving ? "disabled" : ""}>${__mainRuntimeContext.modal.bridgeSaving ? __mainRuntimeContext.t("处理中...") : __mainRuntimeContext.modal.bridgeEnabled ? __mainRuntimeContext.t("应用并启用") : __mainRuntimeContext.t("保存配置")}</button>
          <button id="modal-bridge-open-ext-btn" class="btn mini-test-btn" type="button" ${saving || __mainRuntimeContext.modal.bridgeSaving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("一键准备扩展目录")}</button>
          <button id="modal-bridge-copy-chrome-url-btn" class="btn mini-test-btn" type="button">${__mainRuntimeContext.tHtml("复制 chrome://extensions")}</button>
        </div>
        ${__mainRuntimeContext.modal.bridgeStatus?.lastError ? `<div class="modal-hint error-hint">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(__mainRuntimeContext.modal.bridgeStatus.lastError))}</div>` : ""}
        ${__mainRuntimeContext.modal.bridgeMessage ? `<div class="modal-hint ok-hint">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.bridgeMessage)}</div>` : ""}
        <div class="modal-hint">${__mainRuntimeContext.tHtml(
          "安装步骤：① 点「一键准备扩展目录」（自动定位并选中 {0} 文件夹）；② 点「复制 chrome://extensions」在 Chrome / Edge 打开并开启右上角「开发者模式」；③ 直接把选中的 {0} 文件夹拖进扩展页面（或点「加载未打包的扩展程序」选中该文件夹），再把上方端口与配对密钥填入扩展。",
          "<code>browser-extension</code>"
        )}</div>
      </div>
      ${__mainRuntimeContext.renderImChannelsSettingsCard(__mainRuntimeContext.modal, state)}
      ${(() => {
        const extCtx = __mainRuntimeContext.buildDesktopExtensionContext(state);
        return __mainRuntimeContext.getDesktopExtensions()
          .map((ext) => ext.renderSettingsSection?.(extCtx) ?? "")
          .join("");
      })()}
      `
      : "";

    const networkTabHtml = `
      ${supportsProxy ? `
      <div class="setting-field">
        <div class="setting-field-head">
          <span class="modal-desc">${__mainRuntimeContext.tHtml("多账号独立代理池（路由器模式）")}</span>
          <button id="settings-open-proxy-pool-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("管理代理池 ({0})", (state.proxyPools ?? []).length)}</button>
        </div>
        <div class="modal-hint">${__mainRuntimeContext.tHtml("也可在账号列表顶部工具栏直接点击「代理池」，支持 HTTP / SOCKS5（含账密）与故障自动切换。")}</div>
      </div>
      ` : ""}
      ${!isMobile ? `
      <div class="setting-field">
        <label class="setting-row" for="modal-proto-capture-checkbox">
          <span class="setting-label">${__mainRuntimeContext.tHtml("协议接口抓包诊断（调试授权弹窗与上传）")}</span>
          <input id="modal-proto-capture-checkbox" class="setting-checkbox" type="checkbox" ${state.protocolCaptureEnabled ? "checked" : ""} ${saving ? "disabled" : ""} />
        </label>
        <div class="setting-field-head">
          <span class="modal-hint">${__mainRuntimeContext.tHtml("开启后在右侧账号页面触发一次「允许/拒绝」或图片上传，再点击导出（自动脱敏 Cookie 与密钥）。")}</span>
          <button id="modal-export-proto-capture-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("导出抓包")}</button>
        </div>
      </div>
      ` : ""}
      <div class="setting-field">
        <label class="setting-row" for="modal-telemetry-enabled-checkbox">
          <span class="setting-label">${__mainRuntimeContext.tHtml("匿名使用统计（帮助改进常用功能与稳定性）")}</span>
          <input id="modal-telemetry-enabled-checkbox" class="setting-checkbox" type="checkbox" ${__mainRuntimeContext.modal.telemetryEnabled ? "checked" : ""} ${saving ? "disabled" : ""} />
        </label>
        <div class="modal-hint">${__mainRuntimeContext.tHtml("仅上报功能计数、版本号与平台等匿名指标，不包含账号、Cookie、聊天记录、提示词或代理地址；取消勾选后立即停止统计。")}</div>
      </div>
      <div class="setting-field">
        <div class="setting-field-head">
          <span class="modal-desc">${__mainRuntimeContext.tHtml("一键收集并上报脱敏日志")}</span>
        </div>
        <div class="modal-hint" style="margin-bottom:6px;">${__mainRuntimeContext.tHtml("遇到闪退、掉线或报错时可手动收集运行日志；已自动剥离 Cookie、Token、密钥、邮箱、手机号与本机用户名，决不会自动上传。")}</div>
        <input id="modal-diag-summary-input" class="modal-input" maxlength="300" placeholder="${__mainRuntimeContext.tHtml("补充遇到的问题简述（选填，例如：macOS 切号闪退 / 群聊报 TLS 错误）")}" value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.diagSummary)}" ${saving || __mainRuntimeContext.modal.diagBusy ? "disabled" : ""} />
        <div class="preset-chips" style="margin-top:8px;">
          <button id="modal-diag-preview-btn" class="btn mini-test-btn" type="button" ${saving || __mainRuntimeContext.modal.diagBusy ? "disabled" : ""}>${__mainRuntimeContext.modal.diagBusy ? __mainRuntimeContext.tHtml("生成中...") : __mainRuntimeContext.tHtml("预览脱敏日志")}</button>
          <button id="modal-diag-submit-btn" class="btn primary mini-test-btn" type="button" ${saving || __mainRuntimeContext.modal.diagBusy ? "disabled" : ""}>${__mainRuntimeContext.tHtml("一键上报日志")}</button>
          <button id="modal-diag-export-btn" class="btn mini-test-btn" type="button" ${saving || __mainRuntimeContext.modal.diagBusy ? "disabled" : ""}>${__mainRuntimeContext.tHtml("导出本地日志")}</button>
        </div>
        ${__mainRuntimeContext.modal.diagError ? `<div class="update-error-box" style="margin-top:8px;" role="alert">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(__mainRuntimeContext.modal.diagError))}</div>` : ""}
        ${
          __mainRuntimeContext.modal.diagResult
            ? `<div class="diag-result-box">
                <div>
                  ${__mainRuntimeContext.modal.diagResult.reportId ? `<span>${__mainRuntimeContext.tHtml("工单号：")}</span><code class="mono">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.diagResult.reportId)}</code>` : ""}
                  <div class="modal-hint" style="margin-top:2px;">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(__mainRuntimeContext.modal.diagResult.message))}</div>
                </div>
                ${__mainRuntimeContext.modal.diagResult.reportId ? `<button id="modal-diag-copy-id-btn" class="btn mini-test-btn" type="button">${__mainRuntimeContext.tHtml("复制工单号")}</button>` : ""}
              </div>`
            : ""
        }
        ${
          __mainRuntimeContext.modal.diagPreview
            ? `<div class="diag-preview-box">
                <div class="modal-hint">${__mainRuntimeContext.tHtml("环境摘要（已脱敏）")}</div>
                <pre class="diag-preview-pre">${__mainRuntimeContext.escapeHtml(JSON.stringify(__mainRuntimeContext.modal.diagPreview.meta, null, 2))}</pre>
                <div class="modal-hint" style="margin-top:6px;">${__mainRuntimeContext.tHtml("脱敏日志预览（{0} 行 · {1} KB）", __mainRuntimeContext.modal.diagPreview.logLines, Math.max(0.1, Number((__mainRuntimeContext.modal.diagPreview.byteSize / 1024).toFixed(1))))}</div>
                <pre class="diag-preview-pre">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.diagPreview.logsPreview || "(empty)")}</pre>
              </div>`
            : ""
        }
      </div>
    `;

    const appearanceTabHtml = `
      <div class="appearance-section">
        <div class="appearance-row-head">
          <div>
            <div class="appearance-title">${__mainRuntimeContext.tHtml("主题模式")}</div>
            <div class="appearance-sub">${__mainRuntimeContext.tHtml("全局浅色 / 深色毛玻璃画布")}</div>
          </div>
          <div class="appearance-seg" role="group">
            ${(["light", "dark", "system"] as const)
              .map(
                (m) =>
                  `<button class="appearance-seg-btn ${__mainRuntimeContext.themeMode === m ? "active" : ""}" data-appearance-theme="${m}" type="button">${m === "light" ? __mainRuntimeContext.tHtml("白天") : m === "dark" ? __mainRuntimeContext.tHtml("夜晚") : __mainRuntimeContext.tHtml("跟随系统")}</button>`
              )
              .join("")}
          </div>
        </div>
      </div>
      <div class="appearance-section">
        <div>
          <div class="appearance-title">${__mainRuntimeContext.tHtml("强调色")}</div>
          <div class="appearance-sub">${__mainRuntimeContext.tHtml("仅作用于按钮、气泡与选中状态，不改变背景画布")}</div>
        </div>
        <div class="appearance-swatches">
          ${__mainRuntimeContext.ACCENT_PRESETS.map(
            (p) =>
              `<button class="appearance-swatch ${__mainRuntimeContext.appearanceConfig.accent.toLowerCase() === p.color.toLowerCase() ? "active" : ""}" style="background:${p.color};" title="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.t(p.label))}" data-appearance-accent="${p.color}" type="button">${__mainRuntimeContext.appearanceConfig.accent.toLowerCase() === p.color.toLowerCase() ? "✓" : ""}</button>`
          ).join("")}
          <label class="appearance-custom-color-label" title="${__mainRuntimeContext.tHtml("自定义强调色")}">
            <input id="appearance-custom-accent" class="appearance-custom-color-input" type="color" value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.appearanceConfig.accent)}" />
          </label>
        </div>
      </div>
      <div class="appearance-section">
        <div class="appearance-row-head">
          <div class="appearance-title">${__mainRuntimeContext.tHtml("界面密度")}</div>
          <div class="appearance-seg" role="group">
            <button class="appearance-seg-btn ${__mainRuntimeContext.appearanceConfig.density === "comfortable" ? "active" : ""}" data-appearance-density="comfortable" type="button">${__mainRuntimeContext.tHtml("舒适")}</button>
            <button class="appearance-seg-btn ${__mainRuntimeContext.appearanceConfig.density === "compact" ? "active" : ""}" data-appearance-density="compact" type="button">${__mainRuntimeContext.tHtml("紧凑")}</button>
          </div>
        </div>
        <div class="notify-sound-row">
          <span class="notify-sound-label">${__mainRuntimeContext.tHtml("界面缩放")}</span>
          <div class="notify-sound-controls">
            <input id="modal-ui-zoom-slider" class="notify-volume-slider" type="range" min="${__mainRuntimeContext.UI_ZOOM_MIN}" max="${__mainRuntimeContext.UI_ZOOM_MAX}" step="${__mainRuntimeContext.UI_ZOOM_STEP}" value="${__mainRuntimeContext.escapeHtml(String(__mainRuntimeContext.modal.uiZoomPercent))}" ${saving ? "disabled" : ""} />
            <span id="modal-ui-zoom-pct" class="notify-volume-pct">${__mainRuntimeContext.escapeHtml(String(__mainRuntimeContext.modal.uiZoomPercent))}%</span>
            <button id="modal-ui-zoom-reset-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("重置")}</button>
          </div>
        </div>
        <div class="notify-sound-row">
          <span class="notify-sound-label">${__mainRuntimeContext.tHtml("常用档位")}</span>
          <div class="notify-sound-presets">
            ${(() => {
              const currentZoom = __mainRuntimeContext.modal.uiZoomPercent;
              return __mainRuntimeContext.UI_ZOOM_PRESETS.map((pct) => {
                const active = currentZoom === pct;
                return `<button class="notify-preset-btn${active ? " active" : ""}" type="button" data-ui-zoom-preset="${pct}" ${saving ? "disabled" : ""}>${pct}%</button>`;
              }).join("");
            })()}
          </div>
        </div>
        <div class="notify-sound-row">
          <span class="notify-sound-label">${__mainRuntimeContext.tHtml("毛玻璃模糊强度")}</span>
          <div class="notify-sound-controls">
            <input id="appearance-blur-slider" class="notify-volume-slider" type="range" min="0" max="60" step="2" value="${__mainRuntimeContext.appearanceConfig.glassBlurPx}" />
            <span id="appearance-blur-val" class="notify-volume-pct">${__mainRuntimeContext.appearanceConfig.glassBlurPx}px</span>
          </div>
        </div>
      </div>
      ${!isMobile && __mainRuntimeContext.findRawSplitExtensionTab() ? `
      <div class="appearance-section">
        <label class="setting-row" style="padding:0;" for="appearance-social-enabled">
          <div>
            <div class="appearance-title">${__mainRuntimeContext.tHtml("启用社交账号功能")}</div>
            <div class="appearance-sub">${__mainRuntimeContext.tHtml("开启后展示社交侧栏、指纹容器与协议接入入口；关闭可保持界面简洁")}</div>
          </div>
          <input id="appearance-social-enabled" class="setting-checkbox" type="checkbox" ${__mainRuntimeContext.desktopSocialEnabled ? "checked" : ""} />
        </label>
        ${__mainRuntimeContext.desktopSocialEnabled ? `
        <div class="appearance-row-head" style="padding-top:10px;border-top:1px solid var(--wx-border);margin-top:8px;">
          <div>
            <div class="appearance-title">${__mainRuntimeContext.tHtml("侧栏停靠位置")}</div>
            <div class="appearance-sub">${__mainRuntimeContext.tHtml("两侧分栏在宽屏默认并排显示；收归左侧栏将在左侧导航栏顶部切换，也可在侧栏顶部一键互切")}</div>
          </div>
          <div class="appearance-seg" role="group">
            <button class="appearance-seg-btn ${__mainRuntimeContext.desktopSocialSwitchMode === "split" ? "active" : ""}" data-appearance-social-switch="split" type="button">${__mainRuntimeContext.tHtml("两侧分栏")}</button>
            <button class="appearance-seg-btn ${__mainRuntimeContext.desktopSocialSwitchMode === "rail" ? "active" : ""}" data-appearance-social-switch="rail" type="button">${__mainRuntimeContext.tHtml("收归左侧栏")}</button>
          </div>
        </div>
        ` : ""}
      </div>
      ` : ""}
      <div class="appearance-section">
        <label class="setting-row" style="padding:0;" for="appearance-reduce-motion">
          <div>
            <div class="appearance-title">${__mainRuntimeContext.tHtml("减少动态效果")}</div>
            <div class="appearance-sub">${__mainRuntimeContext.tHtml("关闭滑动与淡入过渡动画")}</div>
          </div>
          <input id="appearance-reduce-motion" class="setting-checkbox" type="checkbox" ${__mainRuntimeContext.appearanceConfig.reduceMotion ? "checked" : ""} />
        </label>
        <label class="setting-row" style="padding:4px 0 0;" for="appearance-perf-mode">
          <div>
            <div class="appearance-title">${__mainRuntimeContext.tHtml("性能模式")}</div>
            <div class="appearance-sub">${__mainRuntimeContext.tHtml("多开会话窗口时关闭毛玻璃与环境光晕以节省 GPU")}</div>
          </div>
          <input id="appearance-perf-mode" class="setting-checkbox" type="checkbox" ${__mainRuntimeContext.appearanceConfig.performanceMode ? "checked" : ""} />
        </label>
      </div>
      <div class="modal-hint">${__mainRuntimeContext.tHtml("本页外观与毛玻璃选项即时生效并自动保存在本地；其余分页设置请点击右下角「保存」。")}</div>
    `;

    const availableBroadcastChannels = __mainRuntimeContext.BROADCAST_PROTOCOL_PROVIDERS.map((pid) => ({
      providerId: pid,
      label: __mainRuntimeContext.getBrainProviderShortLabel(pid, state),
      accounts: state.accounts.filter((a) => a.providerId === pid && a.authState === "authenticated"),
    })).filter((item) => item.accounts.length > 0);
    const totalBroadcastAccounts = availableBroadcastChannels.reduce((sum, item) => sum + item.accounts.length, 0);
    const validBroadcastChannelValues = new Set<string>([
      ...(availableBroadcastChannels.length >= 2 ? ["all"] : []),
      ...availableBroadcastChannels.map((item) => item.providerId),
    ]);
    const effectiveBroadcastChannel = validBroadcastChannelValues.has(__mainRuntimeContext.modal.broadcastChannel)
      ? __mainRuntimeContext.modal.broadcastChannel
      : availableBroadcastChannels.length >= 2
      ? "all"
      : availableBroadcastChannels[0]?.providerId ?? "";
    const broadcastTargets =
      effectiveBroadcastChannel === "all"
        ? availableBroadcastChannels.flatMap((item) => item.accounts)
        : availableBroadcastChannels.find((item) => item.providerId === effectiveBroadcastChannel)?.accounts ?? [];
    const broadcastSending = Boolean(__mainRuntimeContext.modal.broadcastSending);
    const broadcastProg = __mainRuntimeContext.modal.broadcastProgress ?? null;
    const broadcastPreviewNames = broadcastTargets
      .slice(0, 6)
      .map((a) => a.alias || a.uuid)
      .join("、");
    const broadcastPreviewSuffix =
      broadcastTargets.length > 6 ? __mainRuntimeContext.t(" 等 {0} 个", String(broadcastTargets.length)) : "";
    const broadcastPromptIsDefault = (__mainRuntimeContext.modal.broadcastPrompt.trim() || __mainRuntimeContext.BROADCAST_DEFAULT_PROMPT) === __mainRuntimeContext.BROADCAST_DEFAULT_PROMPT && __mainRuntimeContext.modal.broadcastPrompt === __mainRuntimeContext.BROADCAST_DEFAULT_PROMPT;
    const broadcastTabHtml = `
      <div class="appearance-section">
        <div class="appearance-row-head">
          <div>
            <div class="appearance-title">${__mainRuntimeContext.tHtml("一键群发消息")}</div>
            <div class="appearance-sub">${__mainRuntimeContext.tHtml("手动触发，同时向所选渠道下的所有已登录账号发送一条消息；未登录渠道自动隐藏。")}</div>
          </div>
        </div>
        <label class="setting-row broadcast-channel-row" for="modal-broadcast-channel">
          <span class="setting-label">${__mainRuntimeContext.tHtml("发送渠道")}</span>
          <select id="modal-broadcast-channel" class="modal-input setting-select" ${broadcastSending || availableBroadcastChannels.length === 0 ? "disabled" : ""}>
            ${
              availableBroadcastChannels.length === 0
                ? `<option value="" disabled selected>${__mainRuntimeContext.tHtml("暂无已登录渠道")}</option>`
                : `${
                    availableBroadcastChannels.length >= 2
                      ? `<option value="all" ${effectiveBroadcastChannel === "all" ? "selected" : ""}>${__mainRuntimeContext.tHtml("全部已登录渠道（共 {0} 个账号）", String(totalBroadcastAccounts))}</option>`
                      : ""
                  }${availableBroadcastChannels
                    .map(
                      (item) =>
                        `<option value="${__mainRuntimeContext.escapeHtml(item.providerId)}" ${effectiveBroadcastChannel === item.providerId ? "selected" : ""}>${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.t("{0}（{1} 个已登录）", item.label, String(item.accounts.length)))}</option>`
                    )
                    .join("")}`
            }
          </select>
        </label>
        <div class="appearance-sub" style="margin-top:6px;">
          ${
            broadcastTargets.length > 0
              ? `${__mainRuntimeContext.tHtml("目标账号（{0}）：", String(broadcastTargets.length))}${__mainRuntimeContext.escapeHtml(broadcastPreviewNames)}${__mainRuntimeContext.escapeHtml(broadcastPreviewSuffix)}`
              : __mainRuntimeContext.tHtml("当前没有可发送的已登录协议渠道账号，请先完成对应渠道登录。")
          }
        </div>
      </div>
      <div class="appearance-section">
        <div class="appearance-row-head">
          <div>
            <div class="appearance-title">${__mainRuntimeContext.tHtml("发送内容")}</div>
            <div class="appearance-sub">${__mainRuntimeContext.tHtml("预置为「你好」，可直接修改；留空时仍默认发送「你好」。")}</div>
          </div>
          <button id="modal-broadcast-reset-btn" class="btn" type="button" ${broadcastSending || broadcastPromptIsDefault ? "disabled" : ""}>${__mainRuntimeContext.tHtml("恢复默认")}</button>
        </div>
        <textarea id="modal-broadcast-prompt" class="modal-input" rows="3" style="width:100%;margin-top:8px;resize:vertical;" placeholder="${__mainRuntimeContext.tHtml("留空默认发送：你好")}" ${broadcastSending ? "disabled" : ""}>${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.broadcastPrompt)}</textarea>
        <div class="broadcast-send-actions">
          <button id="modal-broadcast-send-btn" class="btn primary" type="button" ${broadcastSending || broadcastTargets.length === 0 ? "disabled" : ""}>
            ${
              broadcastSending && broadcastProg
                ? __mainRuntimeContext.tHtml("发送中 ({0}/{1})...", String(broadcastProg.done), String(broadcastProg.total))
                : __mainRuntimeContext.tHtml("一键发送（{0} 个账号）", String(broadcastTargets.length))
            }
          </button>
        </div>
        ${
          broadcastProg
            ? `
              <div class="modal-hint" style="margin-top:10px;">
                ${
                  broadcastSending
                    ? __mainRuntimeContext.tHtml("正在派发：{0} / {1}（成功 {2}，失败 {3}）", String(broadcastProg.done), String(broadcastProg.total), String(broadcastProg.succeeded), String(broadcastProg.failed))
                    : __mainRuntimeContext.tHtml("已完成：成功 {0} 个，失败 {1} 个", String(broadcastProg.succeeded), String(broadcastProg.failed))
                }
              </div>
              ${
                broadcastProg.errors.length > 0
                  ? `<div class="update-error-box" style="margin-top:6px;white-space:pre-wrap;">${__mainRuntimeContext.escapeHtml(broadcastProg.errors.join("\n"))}</div>`
                  : ""
              }
            `
            : ""
        }
      </div>
      <div class="modal-hint">${__mainRuntimeContext.tHtml("发送渠道与提示词自动保存在本地；点击「一键发送」后后台并发执行各账号回复。")}</div>
    `;

    const tabBodyHtml =
      activeTab === "appearance"
        ? appearanceTabHtml
        : activeTab === "automation"
        ? automationTabHtml
        : activeTab === "broadcast"
        ? broadcastTabHtml
        : activeTab === "notifications"
        ? notificationsTabHtml
        : activeTab === "integrations" && !isMobile
        ? integrationsTabHtml
        : activeTab === "network"
        ? networkTabHtml
        : generalTabHtml;

    const activeTabObj = settingsTabs.find((tb) => tb.id === activeTab) ?? settingsTabs[0];

    if (!isMobile) {
      return `
        <div class="${__mainRuntimeContext.modalOverlayClass()}" role="dialog" aria-modal="true">
          <div class="modal-card settings-modal-card is-two-col">
            <div class="settings-shell">
              <aside class="settings-nav-col" role="tablist" aria-label="${__mainRuntimeContext.tHtml("设置分类")}">
                <div class="settings-nav-title">${__mainRuntimeContext.tHtml("设置")}</div>
                ${settingsTabs
                  .map(
                    (tb) => `
                      <button class="settings-nav-item${activeTab === tb.id ? " active" : ""}" type="button" role="tab" aria-selected="${activeTab === tb.id ? "true" : "false"}" data-settings-tab="${tb.id}" ${saving ? "disabled" : ""}>
                        <span class="settings-nav-dot" aria-hidden="true"></span>
                        <span>${__mainRuntimeContext.escapeHtml(tb.label)}</span>
                      </button>
                    `
                  )
                  .join("")}
                <div class="settings-nav-footer">
                  <button id="settings-update-btn" class="settings-nav-link" type="button">
                    <span class="settings-nav-link-icon">${__mainRuntimeContext.ICON_UPDATE}</span>
                    <span>${__mainRuntimeContext.tHtml("检查更新")}</span>
                    ${__mainRuntimeContext.updateState.result?.hasUpdate ? `<span class="settings-nav-badge">v${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.updateState.result.latestVersion)}</span>` : ""}
                  </button>
                </div>
              </aside>
              <div class="settings-content-col">
                <div class="settings-content-head">
                  <span>${__mainRuntimeContext.escapeHtml(activeTabObj.label)}</span>
                  <button id="settings-close-x-btn" class="ghost-icon-btn modal-close-x" type="button" aria-label="${__mainRuntimeContext.tHtml("关闭")}" title="${__mainRuntimeContext.tHtml("关闭")}" ${saving ? "disabled" : ""}>${__mainRuntimeContext.ICON_WIN_CLOSE}</button>
                </div>
                <div class="settings-tab-body" role="tabpanel">
                  ${tabBodyHtml}
                </div>
                ${__mainRuntimeContext.modal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(__mainRuntimeContext.modal.error))}</div>` : ""}
                <div class="settings-content-footer">
                  <span class="modal-hint">${__mainRuntimeContext.tHtml("外观与主题即时生效；其余选项点「保存」应用")}</span>
                  <div style="display:flex;gap:8px;flex-shrink:0;">
                    <button id="modal-cancel-btn" class="btn" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("关闭")}</button>
                    <button id="modal-confirm-btn" class="btn primary" type="button" ${saving ? "disabled" : ""}>${saving ? __mainRuntimeContext.t("保存中...") : __mainRuntimeContext.t("保存")}</button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      `;
    }

    return `
      <div class="${__mainRuntimeContext.modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card settings-modal-card">
          <div class="settings-mobile-head">
            <div class="modal-title">${__mainRuntimeContext.t("应用设置")}</div>
            <button id="settings-close-x-btn" class="ghost-icon-btn modal-close-x" type="button" aria-label="${__mainRuntimeContext.tHtml("关闭")}" title="${__mainRuntimeContext.tHtml("关闭")}" ${saving ? "disabled" : ""}>${__mainRuntimeContext.ICON_WIN_CLOSE}</button>
          </div>
          <div class="settings-tabs" role="tablist">
            ${settingsTabs
              .map(
                (tb) =>
                  `<button class="settings-tab-btn${activeTab === tb.id ? " active" : ""}" type="button" role="tab" aria-selected="${activeTab === tb.id ? "true" : "false"}" data-settings-tab="${tb.id}" ${saving ? "disabled" : ""}>${__mainRuntimeContext.escapeHtml(tb.label)}</button>`
              )
              .join("")}
          </div>
          <div class="settings-tab-body" role="tabpanel">
            ${tabBodyHtml}
          </div>
          ${__mainRuntimeContext.modal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(__mainRuntimeContext.modal.error))}</div>` : ""}
          <div class="modal-footer">
            <button id="modal-cancel-btn" class="btn" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("取消")}</button>
            <button id="modal-confirm-btn" class="btn primary" type="button" ${saving ? "disabled" : ""}>${saving ? __mainRuntimeContext.t("保存中...") : __mainRuntimeContext.t("保存")}</button>
          </div>
        </div>
      </div>
    `;
  }
  if (__mainRuntimeContext.modal.kind === "add" || __mainRuntimeContext.modal.kind === "rename") {
    const creating = __mainRuntimeContext.modal.kind === "add";
    const saving = Boolean(__mainRuntimeContext.modal.saving);
    const proxyTesting = Boolean(__mainRuntimeContext.modal.proxyTesting);
    const supportsProxy = __mainRuntimeContext.supportsAccountProxy(platform);
    const targetProviderId = __mainRuntimeContext.modal.kind === "add" ? __mainRuntimeContext.modal.providerId : null;
    const targetProvider = targetProviderId
      ? (state.providers.find((p) => p.id === targetProviderId) ?? provider)
      : provider;
    const title = creating
      ? __mainRuntimeContext.t("新增 {0} 账号", __mainRuntimeContext.escapeHtml(__mainRuntimeContext.localizeProviderShortName(targetProvider)))
      : __mainRuntimeContext.t("账号设置");
    const aliasPlaceholder = creating
      ? __mainRuntimeContext.t("备注名称（留空则自动获取登录邮箱）")
      : __mainRuntimeContext.t("备注名称（留空保留原备注）");
    const testRes = __mainRuntimeContext.modal.proxyTestResult;
    const proxyRotating = Boolean(__mainRuntimeContext.modal.proxyRotating);
    const renameAcc = __mainRuntimeContext.modal.kind === "rename" ? __mainRuntimeContext.modal.account : null;
    const currentAcc = renameAcc
      ? (state.accounts.find(
          (a) => a.providerId === renameAcc.providerId && a.uuid === renameAcc.uuid
        ) ?? renameAcc)
      : null;
    const cookieInfo = currentAcc ? __mainRuntimeContext.formatCookieExpiry(currentAcc) : null;
    const accountModal = __mainRuntimeContext.modal;
    const isBatch = __mainRuntimeContext.hasProExtensions() && creating && Boolean(accountModal.batchMode);
    const batchItems = isBatch
      ? __mainRuntimeContext.parseBatchCookieItems(accountModal.batchTextDraft ?? "", accountModal.batchFiles ?? [])
      : [];
    const pools = state.proxyPools ?? [];
    const selectedPool = accountModal.proxyPoolIdDraft
      ? pools.find((pl) => pl.id === accountModal.proxyPoolIdDraft) ?? null
      : null;
    const hasSessionTemplate = selectedPool
      ? selectedPool.proxies.some((p) => /\{session\}|%7bsession%7d/i.test(p))
      : /\{session\}|%7bsession%7d/i.test(__mainRuntimeContext.modal.proxyDraft);
    const poolNodeOptions = selectedPool
      ? [
          ...(selectedPool.subscriptionNodes ?? [])
            .filter((n) => n.enabled)
            .map((n) => ({
              id: n.id,
              label: `[${n.protocol.toUpperCase()}] ${n.name}`,
            })),
          ...selectedPool.proxies.map((p) => ({
            id: `manual:${p}`,
            label: __mainRuntimeContext.t("[手动] {0}", p),
          })),
        ]
      : [];
    return `
      <div class="${__mainRuntimeContext.modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card">
          <div class="modal-title">${title}</div>
          ${creating && __mainRuntimeContext.hasProExtensions() ? `
            <div class="settings-tabs" role="tablist" style="margin-bottom:10px;">
              <button class="settings-tab-btn${!isBatch ? " active" : ""}" type="button" data-add-mode="single" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("单个创建")}</button>
              <button class="settings-tab-btn${isBatch ? " active" : ""}" type="button" data-add-mode="batch" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("批量导入 Cookie")}</button>
            </div>
          ` : ""}
          ${!isBatch ? `<input id="modal-alias-input" class="modal-input" maxlength="60" placeholder="${aliasPlaceholder}" aria-label="${__mainRuntimeContext.tHtml("备注名称")}" value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.draft)}" ${saving ? "disabled" : ""} />` : ""}
          ${supportsProxy ? `
            ${pools.length > 0 ? `
              <label class="modal-desc" for="modal-proxy-pool-select">${__mainRuntimeContext.tHtml("代理方式（绑定代理池或使用独立代理）")}</label>
              <select id="modal-proxy-pool-select" class="modal-input modal-select" ${saving || proxyTesting ? "disabled" : ""}>
                <option value="" ${!selectedPool ? "selected" : ""}>${__mainRuntimeContext.tHtml("不使用代理池（独立代理 / 系统直连）")}</option>
                ${pools
                  .map(
                    (pl) =>
                      `<option value="${__mainRuntimeContext.escapeHtml(pl.id)}" ${accountModal.proxyPoolIdDraft === pl.id ? "selected" : ""}>${__mainRuntimeContext.tHtml(pl.dynamicRotating ? "代理池 · {0} [动态]" : "代理池 · {0}", __mainRuntimeContext.escapeHtml(pl.name))}</option>`
                  )
                  .join("")}
              </select>
            ` : ""}
            ${
              selectedPool
                ? `
                  <label class="modal-desc" for="modal-proxy-pool-node-select">${__mainRuntimeContext.tHtml("池内指定节点（可选，默认按账号自动分散）")}</label>
                  <div class="proxy-input-row">
                    <select id="modal-proxy-pool-node-select" class="modal-input modal-select" ${saving || proxyTesting ? "disabled" : ""}>
                      <option value="" ${!accountModal.proxyPoolNodeIdDraft ? "selected" : ""}>${__mainRuntimeContext.tHtml("自动分配（故障自动切换）")}</option>
                      ${poolNodeOptions
                        .map(
                          (opt) =>
                            `<option value="${__mainRuntimeContext.escapeHtml(opt.id)}" ${accountModal.proxyPoolNodeIdDraft === opt.id ? "selected" : ""}>${__mainRuntimeContext.escapeHtml(opt.label)}</option>`
                        )
                        .join("")}
                    </select>
                    ${!creating && hasSessionTemplate ? `<button id="proxy-rotate-session-btn" class="btn mini-test-btn" type="button" ${saving || proxyTesting || proxyRotating ? "disabled" : ""}>${proxyRotating ? __mainRuntimeContext.t("切换中...") : __mainRuntimeContext.t("换 IP")}</button>` : ""}
                    <button id="proxy-test-btn" class="btn mini-test-btn" type="button" ${saving || proxyTesting || proxyRotating ? "disabled" : ""}>${proxyTesting ? __mainRuntimeContext.t("探测中...") : __mainRuntimeContext.t("测速查IP")}</button>
                  </div>
                `
                : `
                  <label class="modal-desc" for="modal-proxy-input">${__mainRuntimeContext.tHtml("独立代理（HTTP / HTTPS / SOCKS5，留空使用系统网络）")}</label>
                  <div class="proxy-input-row">
                    <input id="modal-proxy-input" class="modal-input" maxlength="512" placeholder="${__mainRuntimeContext.tHtml("http:// / https:// / socks5://user:pass@ip:port")}" value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.proxyDraft)}" autocomplete="off" spellcheck="false" ${saving ? "disabled" : ""} />
                    ${!creating && hasSessionTemplate ? `<button id="proxy-rotate-session-btn" class="btn mini-test-btn" type="button" ${saving || proxyTesting || proxyRotating ? "disabled" : ""}>${proxyRotating ? __mainRuntimeContext.t("切换中...") : __mainRuntimeContext.t("换 IP")}</button>` : ""}
                    <button id="proxy-test-btn" class="btn mini-test-btn" type="button" ${saving || proxyTesting || proxyRotating ? "disabled" : ""}>${proxyTesting ? __mainRuntimeContext.t("探测中...") : __mainRuntimeContext.t("测速查IP")}</button>
                  </div>
                  ${
                    !__mainRuntimeContext.isMobilePlatform(state.platform)
                      ? `
                        <label class="modal-check-row">
                          <input id="modal-proxy-via-relay-toggle" class="setting-checkbox" type="checkbox" ${__mainRuntimeContext.modal.proxyViaRelayDraft ? "checked" : ""} ${saving || proxyTesting ? "disabled" : ""} />
                          <span>${__mainRuntimeContext.tHtml("经全局前置线路中转（二级链式代理：前置线路 → 落地 IP）")}</span>
                        </label>
                        ${
                          __mainRuntimeContext.modal.proxyViaRelayDraft
                            ? `<div class="modal-hint">${
                                state.settings.relayProxy?.enabled
                                  ? __mainRuntimeContext.tHtml("当前已启用前置线路；开启后本机无需运行 Clash / 小火箭即可完成「前置线路 → 落地 IP」双层链式访问。")
                                  : __mainRuntimeContext.tHtml("尚未在「代理池」中启用全局前置线路；SOCKS5 模式将自动回退经系统代理连接落地 SOCKS5，也可在「代理池」配置专用前置。")
                              }</div>`
                            : /^\s*socks5h?:\/\//i.test(__mainRuntimeContext.modal.proxyDraft || "")
                              ? `<div class="modal-hint">${__mainRuntimeContext.tHtml("SOCKS5 模式默认先经系统代理连接 SOCKS5 服务器，最终出口 IP 为 SOCKS5 配置；如需指定专用前置线路，可勾选上方前置中转。")}</div>`
                              : ""
                        }
                      `
                      : ""
                  }
                `
            }
            ${testRes ? `<div id="proxy-test-result" class="proxy-test-box ${testRes.ok ? "ok" : "err"}">${__mainRuntimeContext.escapeHtml(testRes.message)}</div>` : ""}
            <div class="modal-hint">${
              selectedPool
                ? __mainRuntimeContext.tHtml("固定节点后该账号优先走所选节点；若全部池节点挂掉则拦截直连。点击「测速查IP」可实时验证命中节点与出口 IP。")
                : __mainRuntimeContext.tHtml(
                    "仅作用于内嵌页面与协议直连（外部浏览器与更新检查不走此代理）；支持 Resin 粘性模板 {0}、{1}、{2}。",
                    "<code>{account}</code>",
                    "<code>{provider}</code>",
                    "<code>{short_uuid}</code>"
                  )
            }</div>
          ` : ""}
          <label class="modal-desc" for="modal-timezone-input">${__mainRuntimeContext.tHtml("自定义时区（留空跟随系统）")}</label>
          <input id="modal-timezone-input" class="modal-input" maxlength="64" placeholder="${__mainRuntimeContext.tHtml("IANA 时区（例如 America/New_York、Asia/Tokyo）")}" value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.timezoneDraft)}" autocomplete="off" spellcheck="false" ${saving ? "disabled" : ""} />
          <div class="preset-chips">
            ${__mainRuntimeContext.TIMEZONE_PRESETS.map(
              (p) =>
                `<button class="preset-chip" data-timezone-preset="${__mainRuntimeContext.escapeHtml(p.value)}" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.t(p.label))}</button>`
            ).join("")}
          </div>
          <div class="modal-hint">${platform === "windows" ? __mainRuntimeContext.t("通过 WebView2 原生接口按账号独立生效，留空则使用系统时区。") : __mainRuntimeContext.t("文档加载前注入该账号独立页面，支持夏令时，留空则使用系统时区。")}</div>
          ${!creating && (currentAcc?.providerId === "hark" || currentAcc?.providerId === "muse") ? `
            <label class="modal-check-row">
              <input id="modal-lightweight-toggle" class="setting-checkbox" type="checkbox" ${__mainRuntimeContext.modal.lightweightChat ? "checked" : ""} ${saving ? "disabled" : ""} />
              <span>${__mainRuntimeContext.tHtml("原生轻量单聊模式（直接用协议卡片对话并释放右侧 WebView 内存；遇到授权确认或复杂网页操作时可随时切回网页端）")}</span>
            </label>
          ` : ""}
          ${cookieInfo ? `<div class="cookie-detail-box ${cookieInfo.tone}" title="${__mainRuntimeContext.escapeHtml(cookieInfo.tooltip)}"><span class="cookie-expiry-dot"></span><span>${__mainRuntimeContext.escapeHtml(cookieInfo.detailText)}</span></div>` : ""}
          ${isBatch ? `
            <div class="cookie-import-section">
              <div class="setting-field-head" style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
                <label class="modal-desc" for="modal-batch-cookie-input" style="margin:0;">${__mainRuntimeContext.tHtml("批量粘贴或导入多份 Cookie（每行 1 个账号，或用 --- 分隔 Netscape / JSON）")}</label>
                <div style="display:flex;gap:6px;flex-shrink:0;">
                  <input id="modal-batch-cookie-files" type="file" multiple accept=".json,.txt" style="display:none" />
                  <button id="modal-batch-file-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("选择多个文件")}</button>
                  ${(accountModal.batchFiles?.length ?? 0) > 0 ? `<button id="modal-batch-file-clear" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("清空文件 ({0})", String(accountModal.batchFiles?.length ?? 0))}</button>` : ""}
                </div>
              </div>
              <textarea id="modal-batch-cookie-input" class="modal-textarea compact-cookie-textarea" rows="5" placeholder="${__mainRuntimeContext.tHtml("每行一条：a=1; b=2 或 备注----a=1; b=2\n多份 Netscape / JSON 可用独立行 --- 分隔，或直接点右上角批量选择多个 Cookie 文件")}" ${saving ? "disabled" : ""}>${__mainRuntimeContext.escapeHtml(accountModal.batchTextDraft ?? "")}</textarea>
              <div class="modal-hint" id="modal-batch-count-hint">${__mainRuntimeContext.tHtml("已识别 {0} 个待导入账号（将统一应用上方代理与时区设置，备注留空自动提取登录邮箱）", String(batchItems.length))}</div>
              ${accountModal.batchResult ? `
                <div class="cookie-detail-box ${accountModal.batchResult.failed > 0 ? "warn" : "ok"}" style="margin-top:8px;flex-direction:column;align-items:flex-start;gap:4px;">
                  <div><strong>${__mainRuntimeContext.tHtml("导入结果：成功 {0} 个，失败 {1} 个", String(accountModal.batchResult.succeeded), String(accountModal.batchResult.failed))}</strong></div>
                  ${accountModal.batchResult.results
                    .filter((r) => !r.ok)
                    .slice(0, 6)
                    .map((r) => `<div style="font-size:11.5px;">#${r.index + 1} ${__mainRuntimeContext.escapeHtml(r.alias)}：${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(r.error || "导入失败"))}</div>`)
                    .join("")}
                </div>
              ` : ""}
            </div>
          ` : `
          <div class="cookie-import-section">
            <label class="modal-desc" for="modal-cookie-import-input">${creating ? __mainRuntimeContext.t("导入 Cookie（可选，支持从 Chrome 等浏览器登录后粘贴）") : __mainRuntimeContext.t("导入 Cookie（支持从 Chrome 等浏览器登录后粘贴）")}</label>
            <textarea id="modal-cookie-import-input" class="modal-textarea compact-cookie-textarea" rows="3" placeholder="${__mainRuntimeContext.tHtml("粘贴 Cookie 请求头（a=1; b=2）、Netscape cookies.txt 或浏览器导出的 JSON 数组...")}" ${saving ? "disabled" : ""}>${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.cookieDraft ?? "")}</textarea>
            ${creating ? `
              <div class="modal-hint">${__mainRuntimeContext.tHtml("留空则创建后手动登录；粘贴 Cookie 后点击「创建并打开」将直接导入并登录。")}</div>
            ` : `
              <div class="cookie-import-actions">
                <span class="modal-hint">${__mainRuntimeContext.tHtml("适用于 Google OAuth 无法在内置窗口直接登录的场景；导入后自动刷新当前账号。")}</span>
                <button id="modal-import-cookie-btn" class="btn mini-test-btn" type="button" ${saving || __mainRuntimeContext.modal.cookieImporting ? "disabled" : ""}>${__mainRuntimeContext.modal.cookieImporting ? __mainRuntimeContext.t("导入中...") : __mainRuntimeContext.t("导入 Cookie")}</button>
              </div>
            `}
          </div>
          `}
          ${__mainRuntimeContext.modal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(__mainRuntimeContext.modal.error))}</div>` : ""}
          <div class="modal-footer">
            ${!creating && currentAcc ? `<div class="modal-footer-left"><button id="modal-clear-data-btn" class="btn danger-outline" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.modal.confirmClear ? __mainRuntimeContext.t("确认清空？") : __mainRuntimeContext.t("清空登录缓存")}</button><button class="btn danger-outline" data-provider-id="${__mainRuntimeContext.escapeHtml(currentAcc.providerId)}" data-remove-uuid="${__mainRuntimeContext.escapeHtml(currentAcc.uuid)}" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("移除账号")}</button></div>` : ""}
            <button id="modal-cancel-btn" class="btn" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("取消")}</button>
            <button id="modal-confirm-btn" class="btn primary" type="button" ${saving ? "disabled" : ""}>${isBatch ? (saving ? __mainRuntimeContext.t("批量导入中...") : __mainRuntimeContext.t("开始批量导入 ({0} 个)", String(batchItems.length))) : (saving ? (creating ? __mainRuntimeContext.t("创建中...") : __mainRuntimeContext.t("保存中...")) : (creating ? __mainRuntimeContext.t("创建并打开") : __mainRuntimeContext.t("保存")))}</button>
          </div>
        </div>
      </div>
    `;
  }
  if (__mainRuntimeContext.modal.kind === "group") {
    const gModal = __mainRuntimeContext.modal;
    const editing = Boolean(gModal.group);
    const saving = Boolean(gModal.saving);
    const extAgents = state.externalAgents ?? [];
    const eligibleCount =
      state.accounts.filter((a) => __mainRuntimeContext.isAccountGroupEligible(state, a)).length + extAgents.length;
    const ineligibleCount = state.accounts.length + extAgents.length - eligibleCount;

    const providerGroupsHtml = state.providers
      .filter((p) => p.enabled)
      .map((p) => {
        const accs = state.accounts.filter((a) => {
          if (a.providerId !== p.id) return false;
          if (__mainRuntimeContext.isAccountGroupEligible(state, a)) return true;
          return Boolean(
            editing &&
              a.authState !== "logged_out" &&
              gModal.selectedMembers.some((m) => m.providerId === a.providerId && m.uuid === a.uuid)
          );
        });
        if (accs.length === 0) return "";
        return `
          <div class="group-picker-section">
            <div class="group-picker-provider">${__mainRuntimeContext.renderProviderLogo(p, "group-picker-plogo")}<span>${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.localizeProviderShortName(p))}</span></div>
            <div class="group-member-list">
              ${accs
                .map((acc) => {
                  const checked = gModal.selectedMembers.some(
                    (m) => m.providerId === acc.providerId && m.uuid === acc.uuid
                  );
                  const cookieHint = __mainRuntimeContext.formatCookieExpiry(acc);
                  const cueRoles = acc.providerId === "cue" ? (acc.cueAgents ?? []) : [];
                  const subRolesHtml =
                    cueRoles.length > 0
                      ? `<div class="cue-subroles-box">
                          <div class="cue-subroles-tip">${__mainRuntimeContext.tHtml("可选 Cue 角色作为独立成员入群：")}</div>
                          <div class="cue-subroles-grid">
                            ${cueRoles
                              .map((ag) => {
                                const compUuid = `${acc.uuid}#${ag.agentUid}`;
                                const subChecked = gModal.selectedMembers.some(
                                  (m) => m.providerId === "cue" && m.uuid === compUuid
                                );
                                return `
                                  <button
                                    class="cue-subrole-chip ${subChecked ? "selected" : ""}"
                                    data-toggle-group-member="1"
                                    data-member-provider="cue"
                                    data-member-uuid="${__mainRuntimeContext.escapeHtml(compUuid)}"
                                    title="${__mainRuntimeContext.escapeHtml(ag.rolePrompt || ag.description || ag.name)}"
                                    type="button"
                                    ${saving ? "disabled" : ""}
                                  >
                                    <span class="cue-subrole-check">${subChecked ? "✓" : "+"}</span>
                                    <span>${__mainRuntimeContext.escapeHtml(ag.name)}</span>
                                  </button>
                                `;
                              })
                              .join("")}
                          </div>
                        </div>`
                      : "";
                  return `
                    <div class="group-member-wrap">
                      <button
                        class="group-member-option ${checked ? "selected" : ""}"
                        data-toggle-group-member="1"
                        data-member-provider="${__mainRuntimeContext.escapeHtml(acc.providerId)}"
                        data-member-uuid="${__mainRuntimeContext.escapeHtml(acc.uuid)}"
                        type="button"
                        ${saving ? "disabled" : ""}
                      >
                        <span class="group-check-box">${checked ? "✓" : ""}</span>
                        ${__mainRuntimeContext.renderMemberAvatarNode(state, acc, acc.alias, "mini")}
                        <span class="group-option-meta">
                          <span class="group-option-name">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.localizeAccountAlias(acc.alias))}</span>
                          ${cookieHint ? `<span class="group-option-sub">${__mainRuntimeContext.escapeHtml(cookieHint.shortText)}</span>` : ""}
                        </span>
                      </button>
                      ${subRolesHtml}
                    </div>
                  `;
                })
                .join("")}
            </div>
          </div>
        `;
      })
      .filter(Boolean)
      .join("");

    const extKindGroups: Array<{ kind: ExternalAgentKind; title: string; pid: "api" | "cli" }> = [
      { kind: "openai_api", title: "OpenAI API", pid: "api" },
      { kind: "local_cli", title: __mainRuntimeContext.t("本地 CLI"), pid: "cli" },
    ];
    const externalGroupHtml = extKindGroups
      .map(({ kind, title, pid }) => {
        const list = extAgents.filter((e) => e.kind === kind);
        if (list.length === 0) return "";
        return `
          <div class="group-picker-section">
            <div class="group-picker-provider"><span>${__mainRuntimeContext.escapeHtml(title)}</span><span class="group-provider-tag">${__mainRuntimeContext.tHtml("直连")}</span></div>
            <div class="group-member-list">
              ${list
                .map((ext) => {
                  const checked = gModal.selectedMembers.some(
                    (m) => m.providerId === pid && m.uuid === ext.id
                  );
                  const sub =
                    ext.kind === "openai_api"
                      ? ext.model
                      : ext.command;
                  return `
                    <button
                      class="group-member-option ${checked ? "selected" : ""}"
                      data-toggle-group-member="1"
                      data-member-provider="${pid}"
                      data-member-uuid="${__mainRuntimeContext.escapeHtml(ext.id)}"
                      type="button"
                      ${saving ? "disabled" : ""}
                    >
                      <span class="group-check-box">${checked ? "✓" : ""}</span>
                      ${__mainRuntimeContext.renderMemberAvatarNode(state, undefined, ext.name, "mini", ext.kind)}
                      <span class="group-option-meta">
                        <span class="group-option-name">${__mainRuntimeContext.escapeHtml(ext.name)}</span>
                        <span class="group-option-sub">${__mainRuntimeContext.escapeHtml(sub)}</span>
                      </span>
                    </button>
                  `;
                })
                .join("")}
            </div>
          </div>
        `;
      })
      .filter(Boolean)
      .join("");

    const pickerContent = `${providerGroupsHtml}${externalGroupHtml}`;
    const hintText = __mainRuntimeContext.formatGroupPickerHint(
      eligibleCount,
      ineligibleCount,
      gModal.selectedMembers.length,
      Boolean(pickerContent)
    );

    return `
      <div class="${__mainRuntimeContext.modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card group-modal-card">
          <div class="modal-title">${editing ? __mainRuntimeContext.t("编辑「{0}」", __mainRuntimeContext.escapeHtml(gModal.group!.name)) : __mainRuntimeContext.t("创建群聊")}</div>
          <input id="modal-group-name-input" class="modal-input" maxlength="32" placeholder="${__mainRuntimeContext.tHtml("群聊名称（如：产品头脑风暴）")}" aria-label="${__mainRuntimeContext.tHtml("群聊名称")}" value="${__mainRuntimeContext.escapeHtml(gModal.nameDraft)}" ${saving ? "disabled" : ""} />
          <div class="group-picker-head-row">
            <div class="modal-desc">${__mainRuntimeContext.tHtml("选择参与群聊的网页账号或 API / CLI 成员")}</div>
            <button id="open-external-agents-from-group-btn" class="mini-btn primary-text" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("+ 管理 API/CLI")}</button>
          </div>
          <div class="group-member-picker">
            ${pickerContent || `<div class="group-picker-empty">${__mainRuntimeContext.tHtml("当前没有可用成员，可登录网页或点击右上角添加 API / CLI")}</div>`}
          </div>
          <div id="modal-group-hint" class="modal-hint">${__mainRuntimeContext.escapeHtml(hintText)}</div>
          ${gModal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(gModal.error))}</div>` : ""}
          <div class="modal-footer">
            <button id="modal-cancel-btn" class="btn" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("取消")}</button>
            <button id="modal-confirm-btn" class="btn primary" type="button" ${saving || gModal.selectedMembers.length === 0 ? "disabled" : ""}>${saving ? (editing ? __mainRuntimeContext.t("保存中...") : __mainRuntimeContext.t("创建中...")) : (editing ? __mainRuntimeContext.t("保存") : __mainRuntimeContext.t("创建群聊"))}</button>
          </div>
        </div>
      </div>
    `;
  }
  if (__mainRuntimeContext.modal.kind === "group-knowledge") {
    const kModal = __mainRuntimeContext.modal;
    const saving = Boolean(kModal.saving);
    const enabledCount = kModal.skillsDraft.filter((s) => s.enabled).length;
    const latestGroup = state.groupChats.find((g) => g.id === kModal.group.id) ?? kModal.group;

    let tabBody = "";
    if (kModal.tab === "context") {
      tabBody = `
        <div class="modal-desc">${__mainRuntimeContext.tHtml("所有被 @ 唤醒的成员在首次进入或配置变更后自动增量同步此上下文，API / CLI 成员每轮自动携带。")}</div>
        <textarea
          id="modal-group-context-input"
          class="modal-textarea"
          rows="8"
          maxlength="8000"
          placeholder="${__mainRuntimeContext.tHtml("例如：项目采用 Tauri + Rust + TypeScript；核心约束是低内存；当前正在排查…")}"
          ${saving ? "disabled" : ""}
        >${__mainRuntimeContext.escapeHtml(kModal.contextDraft)}</textarea>
        <div class="modal-hint"><span id="modal-group-context-count">${kModal.contextDraft.length}</span>${__mainRuntimeContext.tHtml("/8000 字符 · 也可点消息「沉淀上下文」或顶部「沉淀本轮结论」")}</div>
      `;
    } else if (kModal.tab === "skills") {
      const presetsHtml = __mainRuntimeContext.GROUP_SKILL_PRESETS.map((p, idx) => {
        const added = kModal.skillsDraft.some((s) => s.name === p.name);
        return `<button class="skill-preset-chip" data-add-skill-preset="${idx}" type="button" title="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.t(p.description))}" ${saving || added ? "disabled" : ""}>${added ? "✓" : "+"} ${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.t(p.name))}</button>`;
      }).join("");

      const skillsHtml =
        kModal.skillsDraft.length === 0
          ? `<div class="group-picker-empty">${__mainRuntimeContext.tHtml("暂未添加共享技能，可点击上方预设或下方自定义添加。")}</div>`
          : kModal.skillsDraft
              .map(
                (s) => `
              <div class="skill-card ${s.enabled ? "" : "disabled"}">
                <div class="skill-card-head">
                  <label class="skill-toggle-label">
                    <input type="checkbox" data-toggle-skill-id="${__mainRuntimeContext.escapeHtml(s.id)}" ${s.enabled ? "checked" : ""} ${saving ? "disabled" : ""} />
                    <span class="skill-card-name">${__mainRuntimeContext.escapeHtml(s.name)}</span>
                  </label>
                  <div class="skill-card-ops">
                    <button class="mini-btn" data-edit-skill-id="${__mainRuntimeContext.escapeHtml(s.id)}" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("编辑")}</button>
                    <button class="mini-btn danger-text" data-delete-skill-id="${__mainRuntimeContext.escapeHtml(s.id)}" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("删除")}</button>
                  </div>
                </div>
                <div class="skill-card-desc">${__mainRuntimeContext.escapeHtml(s.description || s.content)}</div>
              </div>
            `
              )
              .join("");

      tabBody = `
        <div class="skill-presets-row">
          <span class="skill-presets-label">${__mainRuntimeContext.tHtml("预设：")}</span>
          ${presetsHtml}
        </div>
        <div class="skills-list">${skillsHtml}</div>
        <div class="skill-editor-box">
          <div class="skill-editor-title">${kModal.editingSkillId ? __mainRuntimeContext.t("编辑共享技能") : __mainRuntimeContext.t("添加自定义技能")}</div>
          <input id="modal-skill-name-input" class="modal-input" maxlength="48" placeholder="${__mainRuntimeContext.tHtml("技能名称（如：代码审查规范）")}" value="${__mainRuntimeContext.escapeHtml(kModal.skillNameDraft)}" ${saving ? "disabled" : ""} />
          <input id="modal-skill-desc-input" class="modal-input" maxlength="120" placeholder="${__mainRuntimeContext.tHtml("简短说明（选填）")}" value="${__mainRuntimeContext.escapeHtml(kModal.skillDescDraft)}" ${saving ? "disabled" : ""} />
          <textarea id="modal-skill-content-input" class="modal-textarea" rows="3" maxlength="2000" placeholder="${__mainRuntimeContext.tHtml("输入注入给各 AI 成员的技能指令原文…")}" ${saving ? "disabled" : ""}>${__mainRuntimeContext.escapeHtml(kModal.skillContentDraft)}</textarea>
          <div class="skill-editor-actions">
            ${kModal.editingSkillId ? `<button id="modal-skill-cancel-edit-btn" class="mini-btn" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("取消编辑")}</button>` : ""}
            <button id="modal-skill-save-btn" class="mini-btn primary-text" type="button" ${saving ? "disabled" : ""}>${kModal.editingSkillId ? __mainRuntimeContext.t("更新技能") : __mainRuntimeContext.t("+ 添加技能")}</button>
          </div>
        </div>
      `;
    } else if (kModal.tab === "roles") {
      const roleRowsHtml = latestGroup.members
        .map((m) => {
          const meta = __mainRuntimeContext.resolveMemberMeta(state, m);
          const roleRec = kModal.rolesDraft.find((r) => __mainRuntimeContext.sameAccountKey(r.member, m));
          const curRole = roleRec?.role ?? "";
          const curWorkNote = roleRec?.workNote ?? "";
          const curCueAgentUid = roleRec?.cueAgentUid ?? "";
          const cueAgentsList =
            !meta.isExternal && meta.acc?.providerId === "cue" ? (meta.acc.cueAgents ?? []) : [];
          const cueRoleSelectHtml =
            cueAgentsList.length > 0
              ? `
                <select
                  class="modal-input modal-select role-cue-agent-select"
                  data-role-cue-agent-provider="${__mainRuntimeContext.escapeHtml(m.providerId)}"
                  data-role-cue-agent-uuid="${__mainRuntimeContext.escapeHtml(m.uuid)}"
                  ${saving ? "disabled" : ""}
                >
                  <option value="" ${!curCueAgentUid ? "selected" : ""}>${__mainRuntimeContext.tHtml("默认 Cue Agent（按群聊会话自动）")}</option>
                  ${cueAgentsList
                    .map(
                      (ag) =>
                        `<option value="${__mainRuntimeContext.escapeHtml(ag.agentUid)}" ${curCueAgentUid === ag.agentUid ? "selected" : ""}>${__mainRuntimeContext.tHtml("Cue 角色：{0}", __mainRuntimeContext.escapeHtml(ag.name))}</option>`
                    )
                    .join("")}
                </select>
              `
              : "";
          const binding = !meta.isExternal
            ? (latestGroup.threadBindings ?? []).find((tb) => __mainRuntimeContext.sameAccountKey(tb.member, m))
            : undefined;
          let boundShort = "";
          if (binding) {
            try {
              const u = new URL(binding.threadUrl);
              boundShort = `${u.hostname}${u.pathname}`;
            } catch {
              boundShort = binding.threadUrl;
            }
          }
          const bindingHtml = meta.isExternal
            ? `<div class="role-thread-row"><span class="thread-stateless-tag">${__mainRuntimeContext.tHtml("无状态直连（每轮携带完整上下文）")}</span></div>`
            : binding
              ? `
                <div class="role-thread-row">
                  <span class="thread-bound-pill" title="${__mainRuntimeContext.escapeHtml(binding.threadUrl)}">${__mainRuntimeContext.tHtml("已绑定专属会话 · {0}", __mainRuntimeContext.escapeHtml(boundShort))}</span>
                  <button class="mini-btn" data-reset-thread-provider="${__mainRuntimeContext.escapeHtml(m.providerId)}" data-reset-thread-uuid="${__mainRuntimeContext.escapeHtml(m.uuid)}" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("重置会话")}</button>
                </div>
              `
              : `<div class="role-thread-row"><span class="thread-unbound-tag">${__mainRuntimeContext.tHtml("首次发消息时自动创建专属会话（不污染日常聊天）")}</span></div>`;

          return `
            <div class="role-row">
              <div class="role-member-meta">
                ${__mainRuntimeContext.renderMemberAvatarNode(state, meta.acc, meta.alias, "mini", meta.ext?.kind)}
                <span class="role-member-name">${__mainRuntimeContext.escapeHtml(meta.alias)}</span>
                <span class="group-provider-tag">${__mainRuntimeContext.escapeHtml(meta.providerShort)}</span>
              </div>
              <input
                class="modal-input role-input"
                maxlength="120"
                data-role-provider="${__mainRuntimeContext.escapeHtml(m.providerId)}"
                data-role-uuid="${__mainRuntimeContext.escapeHtml(m.uuid)}"
                placeholder="${__mainRuntimeContext.tHtml("成员分工（如：前端性能优化与交互评审）")}"
                value="${__mainRuntimeContext.escapeHtml(curRole)}"
                ${saving ? "disabled" : ""}
              />
              <textarea
                class="modal-textarea role-worknote-input"
                rows="2"
                maxlength="4000"
                data-worknote-provider="${__mainRuntimeContext.escapeHtml(m.providerId)}"
                data-worknote-uuid="${__mainRuntimeContext.escapeHtml(m.uuid)}"
                placeholder="${__mainRuntimeContext.tHtml("个人长期工作笔记（派活/重开新聊天自动带上，不丢失）")}"
                ${saving ? "disabled" : ""}
              >${__mainRuntimeContext.escapeHtml(curWorkNote)}</textarea>
              ${cueRoleSelectHtml}
              ${bindingHtml}
            </div>
          `;
        })
        .join("");

      tabBody = `
        <div class="modal-desc">${__mainRuntimeContext.tHtml("配置各成员分工指令与长期工作笔记（换新会话自动携带），并可重置绑定的专属会话 URL。")}</div>
        <div class="role-list">${roleRowsHtml || `<div class="group-picker-empty">${__mainRuntimeContext.tHtml("暂无成员")}</div>`}</div>
      `;
    } else if (kModal.tab === "templates") {
      const existingTpls = latestGroup.relayTemplates ?? [];
      const tplsHtml =
        existingTpls.length === 0
          ? `<div class="group-picker-empty">${__mainRuntimeContext.tHtml("暂未保存接力模板。可在下方编排多步流程，或从任务卡一键「存为模板」。")}</div>`
          : existingTpls
              .map(
                (tpl) => `
                  <div class="skill-card">
                    <div class="skill-card-head">
                      <span class="skill-card-name">${__mainRuntimeContext.escapeHtml(tpl.name)}（${__mainRuntimeContext.tHtml("{0} 步", tpl.steps.length)}）</span>
                      <div class="skill-card-ops">
                        <button class="mini-btn" data-edit-relay-tpl-id="${__mainRuntimeContext.escapeHtml(tpl.id)}" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("编辑")}</button>
                        <button class="mini-btn danger-text" data-delete-relay-tpl-id="${__mainRuntimeContext.escapeHtml(tpl.id)}" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("删除")}</button>
                      </div>
                    </div>
                    <div class="skill-card-desc">${__mainRuntimeContext.escapeHtml(
                      tpl.steps
                        .map((st, idx) => `${idx + 1}. ${__mainRuntimeContext.resolveMemberMeta(state, st.member).alias}`)
                        .join(" → ")
                    )}</div>
                  </div>
                `
              )
              .join("");
      const stepsHtml = kModal.tplStepsDraft
        .map((st, idx) => {
          const opts = latestGroup.members
            .map((m) => {
              const meta = __mainRuntimeContext.resolveMemberMeta(state, m);
              const val = `${m.providerId}::${m.uuid}`;
              const sel = __mainRuntimeContext.sameAccountKey(st.member, m) ? "selected" : "";
              return `<option value="${__mainRuntimeContext.escapeHtml(val)}" ${sel}>${__mainRuntimeContext.escapeHtml(meta.alias)} (${__mainRuntimeContext.escapeHtml(meta.providerShort)})</option>`;
            })
            .join("");
          return `
            <div class="tpl-step-row">
              <div class="tpl-step-head">
                <span class="tpl-step-badge">${__mainRuntimeContext.tHtml("第 {0} 步", idx + 1)}</span>
                <select class="modal-input modal-select tpl-step-member" data-tpl-step-member-idx="${idx}" ${saving ? "disabled" : ""}>${opts}</select>
                <button class="mini-btn danger-text" data-tpl-step-del-idx="${idx}" type="button" ${saving || kModal.tplStepsDraft.length <= 1 ? "disabled" : ""}>${__mainRuntimeContext.tHtml("移除")}</button>
              </div>
              <input class="modal-input" maxlength="600" data-tpl-step-prompt-idx="${idx}" placeholder="${__mainRuntimeContext.tHtml("本步要求（可选，如：起草初稿 / 审查边界）")}" value="${__mainRuntimeContext.escapeHtml(st.stagePrompt)}" ${saving ? "disabled" : ""} />
              <input class="modal-input" maxlength="120" data-tpl-step-deliv-idx="${idx}" placeholder="${__mainRuntimeContext.tHtml("期望交付物（可选，如：md 文件路径或截图）")}" value="${__mainRuntimeContext.escapeHtml(st.expectedDeliverable)}" ${saving ? "disabled" : ""} />
            </div>
          `;
        })
        .join("");
      tabBody = `
        <div class="skills-list">${tplsHtml}</div>
        <div class="skill-editor-box">
          <div class="skill-editor-title">${kModal.editingTemplateId ? __mainRuntimeContext.t("编辑接力模板") : __mainRuntimeContext.t("新建接力模板")}</div>
          <input id="modal-tpl-name-input" class="modal-input" maxlength="48" placeholder="${__mainRuntimeContext.tHtml("模板名称（如：内容生产 5 步流水线）")}" value="${__mainRuntimeContext.escapeHtml(kModal.tplNameDraft)}" ${saving ? "disabled" : ""} />
          <input id="modal-tpl-desc-input" class="modal-input" maxlength="160" placeholder="${__mainRuntimeContext.tHtml("适用说明（选填）")}" value="${__mainRuntimeContext.escapeHtml(kModal.tplDescDraft)}" ${saving ? "disabled" : ""} />
          <div class="tpl-steps-list">${stepsHtml}</div>
          <div class="skill-editor-actions">
            <button id="modal-tpl-add-step-btn" class="mini-btn" type="button" ${saving || latestGroup.members.length === 0 ? "disabled" : ""}>${__mainRuntimeContext.tHtml("+ 添加步骤")}</button>
            ${kModal.editingTemplateId ? `<button id="modal-tpl-cancel-edit-btn" class="mini-btn" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("取消编辑")}</button>` : ""}
            <button id="modal-tpl-save-btn" class="mini-btn primary-text" type="button" ${saving ? "disabled" : ""}>${kModal.editingTemplateId ? __mainRuntimeContext.t("更新模板") : __mainRuntimeContext.t("保存模板")}</button>
          </div>
        </div>
      `;
    } else if (kModal.tab === "automation") {
      const ad = kModal.autoDraft;
      tabBody = `
        <div class="modal-desc">${__mainRuntimeContext.tHtml("后台每分钟检测群任务卡停滞状态并按配置提醒；触发每日汇报时将把进度汇总写入群聊。")}</div>
        <div class="appearance-section">
          <label class="modal-check-row">
            <input id="modal-auto-stall-enabled" class="setting-checkbox" type="checkbox" ${ad.stallRemindEnabled ? "checked" : ""} ${saving ? "disabled" : ""} />
            <span>${__mainRuntimeContext.tHtml("开启卡住自动提醒与升级通知主人")}</span>
          </label>
          <div class="cu-grid-row">
            <div class="cu-field">
              <label class="modal-desc" for="modal-auto-remind-mins">${__mainRuntimeContext.tHtml("超过未动提醒成员（分钟）")}</label>
              <input id="modal-auto-remind-mins" class="modal-input" type="number" min="1" max="1440" value="${ad.stallRemindMins}" ${saving ? "disabled" : ""} />
            </div>
            <div class="cu-field">
              <label class="modal-desc" for="modal-auto-escalate-mins">${__mainRuntimeContext.tHtml("提醒后再无动静通知主人（分钟）")}</label>
              <input id="modal-auto-escalate-mins" class="modal-input" type="number" min="1" max="1440" value="${ad.stallEscalateMins}" ${saving ? "disabled" : ""} />
            </div>
          </div>
          <label class="modal-check-row">
            <input id="modal-auto-dnd-enabled" class="setting-checkbox" type="checkbox" ${ad.dndEnabled ? "checked" : ""} ${saving ? "disabled" : ""} />
            <span>${__mainRuntimeContext.tHtml("启用免打扰时段（时段内暂停催办和弹窗）")}</span>
          </label>
          <div class="cu-grid-row">
            <div class="cu-field">
              <label class="modal-desc" for="modal-auto-dnd-start">${__mainRuntimeContext.tHtml("免打扰开始 (HH:MM)")}</label>
              <input id="modal-auto-dnd-start" class="modal-input" maxlength="5" value="${__mainRuntimeContext.escapeHtml(ad.dndStart)}" ${saving ? "disabled" : ""} />
            </div>
            <div class="cu-field">
              <label class="modal-desc" for="modal-auto-dnd-end">${__mainRuntimeContext.tHtml("免打扰结束 (HH:MM)")}</label>
              <input id="modal-auto-dnd-end" class="modal-input" maxlength="5" value="${__mainRuntimeContext.escapeHtml(ad.dndEnd)}" ${saving ? "disabled" : ""} />
            </div>
          </div>
        </div>
        <div class="appearance-section" style="margin-top:10px;">
          <label class="modal-check-row">
            <input id="modal-auto-report-enabled" class="setting-checkbox" type="checkbox" ${ad.dailyReportEnabled ? "checked" : ""} ${saving ? "disabled" : ""} />
            <span>${__mainRuntimeContext.tHtml("开启每日定时汇报（汇总今日已完成 / 卡住 / 明日待办）")}</span>
          </label>
          <div class="cu-grid-row">
            <div class="cu-field">
              <label class="modal-desc" for="modal-auto-report-time">${__mainRuntimeContext.tHtml("每日汇报时间 (HH:MM)")}</label>
              <input id="modal-auto-report-time" class="modal-input" maxlength="5" value="${__mainRuntimeContext.escapeHtml(ad.dailyReportTime)}" ${saving ? "disabled" : ""} />
            </div>
            <div class="cu-field" style="display:flex;align-items:flex-end;">
              <button id="modal-trigger-daily-report-btn" class="mini-btn primary-text" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("立即生成今日汇报")}</button>
            </div>
          </div>
          <label class="modal-check-row">
            <input id="modal-auto-report-brain" class="setting-checkbox" type="checkbox" ${ad.dailyReportUseBrain ? "checked" : ""} ${saving ? "disabled" : ""} />
            <span>${__mainRuntimeContext.tHtml("调用本机内置大脑润色汇报（未配置时自动直出结构化汇总）")}</span>
          </label>
        </div>
      `;
    } else {
      const snap = kModal.adaptersSnap;
      const chipsHtml = (snap?.adapters ?? [])
        .map(
          (a) =>
            `<span class="adapter-chip" title="${__mainRuntimeContext.escapeHtml(a.hostPatterns.join(", "))}">${__mainRuntimeContext.escapeHtml(a.name)} (${__mainRuntimeContext.escapeHtml(a.id)})</span>`
        )
        .join("");
      tabBody = `
        <div class="modal-desc">${__mainRuntimeContext.tHtml("声明式网站适配器（内置 Muse / Hark 规则，可按需热覆盖选择器）与 Fetch/SSE 只读挂钩协同工作。")}</div>
        <div class="adapter-chip-row">${chipsHtml || `<span class="modal-hint">${__mainRuntimeContext.tHtml("正在读取规则…")}</span>`}</div>
        <div class="modal-hint">${__mainRuntimeContext.tHtml("覆盖规则文件（保存即热生效，无需重编译）：")}<code>${__mainRuntimeContext.escapeHtml(snap?.overridePath ?? "site_adapters.json")}</code></div>
        <textarea
          id="modal-adapters-json-input"
          class="modal-textarea code"
          rows="7"
          placeholder='${__mainRuntimeContext.tHtml("可选：输入 JSON 数组覆盖内置规则，例如 [{\"id\":\"muse\",\"name\":\"Muse\",\"hostPatterns\":[\"muse.ai\"],\"composerSelectors\":[\"textarea\"]}]")}'
          ${saving ? "disabled" : ""}
        >${__mainRuntimeContext.escapeHtml(kModal.adaptersJsonDraft)}</textarea>
        <div class="skill-editor-actions">
          <button id="modal-adapters-reset-btn" class="mini-btn" type="button" ${saving || !snap?.hasOverrides ? "disabled" : ""}>${__mainRuntimeContext.tHtml("恢复内置默认")}</button>
        </div>
      `;
    }

    const confirmLabel =
      kModal.tab === "adapters"
        ? saving ? __mainRuntimeContext.t("保存中...") : __mainRuntimeContext.t("保存并热生效")
        : saving ? __mainRuntimeContext.t("保存中...") : __mainRuntimeContext.t("保存配置");

    return `
      <div class="${__mainRuntimeContext.modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card group-knowledge-modal-card">
          <div class="modal-title">${__mainRuntimeContext.tHtml("共享上下文 & 技能 · {0}", __mainRuntimeContext.escapeHtml(latestGroup.name))}</div>
          <div class="knowledge-tabs">
            <button class="knowledge-tab ${kModal.tab === "context" ? "active" : ""}" data-knowledge-tab="context" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("共享上下文")}</button>
            <button class="knowledge-tab ${kModal.tab === "skills" ? "active" : ""}" data-knowledge-tab="skills" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("共享技能 ({0})", enabledCount)}</button>
            <button class="knowledge-tab ${kModal.tab === "roles" ? "active" : ""}" data-knowledge-tab="roles" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("分工 &amp; 笔记")}</button>
            ${__mainRuntimeContext.hasProExtensions() ? `
              <button class="knowledge-tab ${kModal.tab === "templates" ? "active" : ""}" data-knowledge-tab="templates" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("接力模板 ({0})", (latestGroup.relayTemplates ?? []).length)}</button>
              <button class="knowledge-tab ${kModal.tab === "automation" ? "active" : ""}" data-knowledge-tab="automation" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("自动化")}</button>
            ` : ""}
            <button class="knowledge-tab ${kModal.tab === "adapters" ? "active" : ""}" data-knowledge-tab="adapters" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("站点规则{0}", kModal.adaptersSnap?.hasOverrides ? " *" : "")}</button>
          </div>
          ${tabBody}
          ${kModal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(kModal.error))}</div>` : ""}
          <div class="modal-footer">
            <button id="modal-cancel-btn" class="btn" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("取消")}</button>
            <button id="modal-confirm-btn" class="btn primary" type="button" ${saving ? "disabled" : ""}>${confirmLabel}</button>
          </div>
        </div>
      </div>
    `;
  }
  if (__mainRuntimeContext.modal.kind === "brain") {
    const bModal = __mainRuntimeContext.modal;
    const saving = Boolean(bModal.saving);
    const fetchingModels = Boolean(bModal.fetchingModels);
    const isDesktop = !__mainRuntimeContext.isMobilePlatform(state.platform);
    const activeTab = isDesktop ? (!__mainRuntimeContext.hasProExtensions() && bModal.tab === "gateway" ? "model" : bModal.tab) : "model";
    const localBrainCandidates = __mainRuntimeContext.getLocalBrainCandidates(state);
    const configuredBrainKeys = __mainRuntimeContext.getConfiguredLocalBrainKeys(state);
    const hasSavedBrain =
      configuredBrainKeys.length > 0 || Boolean(__mainRuntimeContext.getConfiguredLocalBrainAgent(state));
    const brainAccountOptions: Array<{
      key: string;
      tag: string;
      label: string;
      offline: boolean;
    }> = [];
    for (const acc of __mainRuntimeContext.getBrainEligibleProtocolAccounts(state, bModal.localBrainKeysDraft)) {
      brainAccountOptions.push({
        key: __mainRuntimeContext.makeBrainKeyForAccount(acc.providerId, acc.uuid),
        tag: __mainRuntimeContext.getBrainProviderShortLabel(acc.providerId, state),
        label: __mainRuntimeContext.localizeAccountAlias(acc.alias),
        offline: acc.authState === "logged_out",
      });
    }
    for (const ext of state.externalAgents ?? []) {
      if (!isDesktop && ext.kind === "local_cli") continue;
      if (__mainRuntimeContext.isRemoteHostedAgent(state, ext)) continue;
      brainAccountOptions.push({
        key: __mainRuntimeContext.makeBrainKeyForExternalAgent(ext),
        tag: ext.kind === "local_cli" ? "CLI" : "API",
        label: ext.name,
        offline: false,
      });
    }
    const brainAccountsPickerHtml = `
      <div class="setting-field">
        <div class="setting-field-head" style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <label class="modal-desc">${__mainRuntimeContext.tHtml("选择已登录 Agent 账号（支持多选，自动轮询兜底，已选 {0} 个）", bModal.localBrainKeysDraft.length)}</label>
          <div style="display:inline-flex;gap:6px;">
            <button id="brain-keys-select-all-btn" class="mini-btn" type="button" ${saving || brainAccountOptions.length === 0 ? "disabled" : ""}>${__mainRuntimeContext.tHtml("全选已登录")}</button>
            <button id="brain-keys-clear-btn" class="mini-btn" type="button" ${saving || bModal.localBrainKeysDraft.length === 0 ? "disabled" : ""}>${__mainRuntimeContext.tHtml("清空")}</button>
          </div>
        </div>
        ${
          brainAccountOptions.length > 0
            ? `<div class="preset-chips">
                ${brainAccountOptions
                  .map((item) => {
                    const checked = bModal.localBrainKeysDraft.includes(item.key);
                    return `<label class="preset-chip" style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;">
                      <input type="checkbox" data-brain-account-key="${__mainRuntimeContext.escapeHtml(item.key)}" ${checked ? "checked" : ""} ${saving ? "disabled" : ""} />
                      <span class="wx-brand-tag">${__mainRuntimeContext.escapeHtml(item.tag)}</span>
                      <span>${__mainRuntimeContext.escapeHtml(item.label)}</span>
                      ${item.offline ? `<span class="ext-remote-pill offline">${__mainRuntimeContext.tHtml("离线")}</span>` : ""}
                    </label>`;
                  })
                  .join("")}
              </div>`
            : `<div class="modal-hint">${__mainRuntimeContext.tHtml("暂无已登录的 Agent 账号（支持 Muse / Hark / Cue / 小豆 / Dot 及外部 API/CLI），可先登录后在此勾选，或直接在下方配置 OpenAI 兼容 API。")}</div>`
        }
      </div>
    `;
    const presetsHtml = __mainRuntimeContext.BRAIN_MODEL_PRESETS.filter(
      (p) => isDesktop || p.presetId !== "magpie"
    )
      .map(
        (p) =>
          `<button class="skill-preset-chip ${bModal.providerPresetDraft === p.presetId ? "active" : ""}" data-brain-preset-id="${__mainRuntimeContext.escapeHtml(p.presetId)}" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.t(p.label))}</button>`
      )
      .join("");
    const selectableRemoteOrSharedBrains = localBrainCandidates.filter(
      (c) => c.id !== __mainRuntimeContext.MOBILE_BRAIN_AGENT_ID
    );
    const mobilePickHtml =
      !isDesktop && selectableRemoteOrSharedBrains.length > 0
        ? `
          <div class="setting-field">
            <label class="modal-desc" for="brain-local-pick-select">${__mainRuntimeContext.tHtml("从已同步公网 API 选用")}</label>
            <select id="brain-local-pick-select" class="modal-input" ${saving ? "disabled" : ""}>
              <option value="${__mainRuntimeContext.MOBILE_BRAIN_AGENT_ID}" ${bModal.localBrainIdDraft === __mainRuntimeContext.MOBILE_BRAIN_AGENT_ID ? "selected" : ""}>${__mainRuntimeContext.tHtml("自定义 / 独立配置本机大脑")}</option>
              ${selectableRemoteOrSharedBrains
                .map(
                  (c) =>
                    `<option value="${__mainRuntimeContext.escapeHtml(c.id)}" ${bModal.localBrainIdDraft === c.id ? "selected" : ""}>${__mainRuntimeContext.escapeHtml(`${c.name} · ${c.model || c.baseUrl}`)}</option>`
                )
                .join("")}
            </select>
          </div>
        `
        : "";
    const modelOptionsHtml =
      bModal.fetchedModels.length > 0
        ? `
          <select id="brain-model-select" class="modal-input ext-model-select" ${saving || fetchingModels ? "disabled" : ""}>
            <option value="">${__mainRuntimeContext.tHtml("从拉取的 {0} 个模型中快速选择…", bModal.fetchedModels.length)}</option>
            ${bModal.fetchedModels
              .map(
                (m) =>
                  `<option value="${__mainRuntimeContext.escapeHtml(m)}" ${bModal.modelDraft === m ? "selected" : ""}>${__mainRuntimeContext.escapeHtml(m)}</option>`
              )
              .join("")}
          </select>
        `
        : "";
    const macPermsHtml =
      isDesktop && state.platform === "macos"
        ? `
          <div class="cu-perms-row">
            <span class="cu-perm-pill ${bModal.cuPerms?.screenRecording ? "ok" : "warn"}">${__mainRuntimeContext.tHtml("屏幕录制")}: ${bModal.cuPerms ? (bModal.cuPerms.screenRecording ? __mainRuntimeContext.tHtml("已授权") : __mainRuntimeContext.tHtml("未授权")) : __mainRuntimeContext.tHtml("检测中")}</span>
            <span class="cu-perm-pill ${bModal.cuPerms?.accessibility ? "ok" : "warn"}">${__mainRuntimeContext.tHtml("辅助功能")}: ${bModal.cuPerms ? (bModal.cuPerms.accessibility ? __mainRuntimeContext.tHtml("已授权") : __mainRuntimeContext.tHtml("未授权")) : __mainRuntimeContext.tHtml("检测中")}</span>
            <button id="cu-refresh-perms-btn" class="mini-btn" type="button">${__mainRuntimeContext.tHtml("刷新权限")}</button>
            ${!bModal.cuPerms?.screenRecording ? `<button id="cu-open-screen-perm-btn" class="mini-btn" type="button">${__mainRuntimeContext.tHtml("授权录屏")}</button>` : ""}
            ${!bModal.cuPerms?.accessibility ? `<button id="cu-open-ax-perm-btn" class="mini-btn" type="button">${__mainRuntimeContext.tHtml("授权辅助功能")}</button>` : ""}
          </div>
        `
        : "";

    const modelTabHtml = `
      ${
        !isDesktop
          ? `<div class="brain-mobile-note">${__mainRuntimeContext.tHtml("本机内置大脑仅在当前设备生效，不会覆盖电脑端大脑（如 Magpie）；远程控电脑请直接点击消息列表中的 💻 电脑 Agent。")}</div>${mobilePickHtml}`
          : ""
      }
      ${brainAccountsPickerHtml}
      <div class="setting-field-head" style="margin-top:6px;">
        <span class="modal-desc">${__mainRuntimeContext.tHtml("或自定义 OpenAI 兼容 API（可选，支持原生视觉控电脑）")}</span>
      </div>
      <div class="skill-presets-row">
        <span class="skill-presets-label">${__mainRuntimeContext.tHtml("快速填充：")}</span>
        ${presetsHtml}
      </div>
      <div class="setting-field">
        <label class="modal-desc" for="brain-name-input">${__mainRuntimeContext.tHtml("显示名称")}</label>
        <input id="brain-name-input" class="modal-input" maxlength="40" placeholder="${__mainRuntimeContext.tHtml("例如：内置大脑")}" value="${__mainRuntimeContext.escapeHtml(bModal.nameDraft)}" ${saving ? "disabled" : ""} />
      </div>
      <div class="setting-field">
        <label class="modal-desc" for="brain-url-input">Base URL</label>
        <input id="brain-url-input" class="modal-input" maxlength="260" placeholder="${__mainRuntimeContext.tHtml("例如 http://127.0.0.1:3425/v1 或 https://api.openai.com/v1")}" value="${__mainRuntimeContext.escapeHtml(bModal.baseUrlDraft)}" ${saving ? "disabled" : ""} />
      </div>
      <div class="setting-field">
        <label class="modal-desc" for="brain-key-input">API Key</label>
        <input id="brain-key-input" class="modal-input" maxlength="512" type="password" placeholder="${__mainRuntimeContext.tHtml("本机 Magpie / Ollama 无鉴权可留空")}" value="${__mainRuntimeContext.escapeHtml(bModal.apiKeyDraft)}" ${saving ? "disabled" : ""} />
      </div>
      <div class="setting-field">
        <label class="modal-desc" for="brain-model-input">${__mainRuntimeContext.tHtml("模型名称")}</label>
        <div class="ext-model-row">
          <input id="brain-model-input" class="modal-input" maxlength="120" placeholder="${__mainRuntimeContext.tHtml("例如 gpt-4o / claude-sonnet-4 / qwen2.5vl:7b")}" value="${__mainRuntimeContext.escapeHtml(bModal.modelDraft)}" ${saving ? "disabled" : ""} />
          <button id="brain-fetch-models-btn" class="mini-btn" type="button" ${saving || fetchingModels ? "disabled" : ""}>${fetchingModels ? __mainRuntimeContext.t("拉取中...") : __mainRuntimeContext.t("拉取模型")}</button>
        </div>
        ${modelOptionsHtml}
      </div>
      <label class="modal-check-row ext-cap-check">
        <input id="brain-vision-checkbox" class="setting-checkbox" type="checkbox" ${bModal.supportsVisionDraft ? "checked" : ""} ${saving ? "disabled" : ""} />
        <span>${__mainRuntimeContext.tHtml("支持视觉识图 (Vision · 控电脑截屏识图必需)")}</span>
      </label>
    `;

    const remoteAllowed = Boolean(__mainRuntimeContext.snapshot?.remoteControlSyncAllowed);
    const computerTabHtml = `
      <label class="modal-check-row">
        <input id="cu-enabled-checkbox" class="setting-checkbox" type="checkbox" ${bModal.cuEnabledDraft ? "checked" : ""} ${saving ? "disabled" : ""} />
        <span>${__mainRuntimeContext.tHtml("允许叠号中的 AI 助手控制当前电脑（Muse / Hark / Cue / 内置大脑均可用，无需强制配置大脑）")}</span>
      </label>
      ${
        remoteAllowed
          ? `<label class="modal-check-row">
        <input id="cu-remote-control-checkbox" class="setting-checkbox" type="checkbox" ${bModal.cuAllowRemoteControlDraft ? "checked" : ""} ${saving ? "disabled" : ""} />
        <span>${__mainRuntimeContext.tHtml("允许已同步设备远程控制本机（默认关闭，仅限官方 Pro 端到端加密实时同步）")}</span>
      </label>`
          : `<div class="modal-desc">${__mainRuntimeContext.tHtml("跨设备远程指令控制电脑仅限官方 Pro 同步服务；开源版与自建同步支持账号、Cookie、代理池、笔记与聊天记录同步。")}</div>`
      }
      ${macPermsHtml}
      ${
        isDesktop
          ? `<div class="cu-perms-row">
              <span class="cu-perm-pill ${bModal.cuQueueStatus?.busy ? "warn" : "ok"}">${
                bModal.cuQueueStatus?.busy
                  ? __mainRuntimeContext.tHtml(
                      "控制队列：执行中 {0} ({1}) · 排队 {2}",
                      __mainRuntimeContext.escapeHtml(bModal.cuQueueStatus.activeTool || "desktop"),
                      __mainRuntimeContext.escapeHtml(bModal.cuQueueStatus.activeCaller || "-"),
                      bModal.cuQueueStatus.waitingCount ?? 0
                    )
                  : __mainRuntimeContext.tHtml("控制队列：空闲")
              }</span>
              <button id="cu-refresh-queue-btn" class="mini-btn" type="button">${__mainRuntimeContext.tHtml("刷新队列")}</button>
            </div>
            <label class="modal-check-row">
              <input id="cu-serialize-shell-file-checkbox" class="setting-checkbox" type="checkbox" ${bModal.cuSerializeShellFileDraft ? "checked" : ""} ${saving ? "disabled" : ""} />
              <span>${__mainRuntimeContext.tHtml("Shell 与文件读写也加入全局串行队列（防止多成员并发跑命令抢资源）")}</span>
            </label>`
          : ""
      }
      <div class="cu-grid-row">
        <div class="cu-field">
          <label class="modal-desc" for="cu-approval-select">${__mainRuntimeContext.tHtml("安全审批策略")}</label>
          <select id="cu-approval-select" class="modal-input" ${saving ? "disabled" : ""}>
            <option value="auto_gui_ask_shell" ${bModal.cuApprovalModeDraft === "auto_gui_ask_shell" ? "selected" : ""}>${__mainRuntimeContext.tHtml("键鼠自动 · Shell/写文件审批（推荐）")}</option>
            <option value="always_ask" ${bModal.cuApprovalModeDraft === "always_ask" ? "selected" : ""}>${__mainRuntimeContext.tHtml("每步操作前都确认")}</option>
            <option value="auto_all" ${bModal.cuApprovalModeDraft === "auto_all" ? "selected" : ""}>${__mainRuntimeContext.tHtml("全部自动执行（仅黑名单拦截）")}</option>
          </select>
        </div>
        <div class="cu-field cu-field-sm">
          <label class="modal-desc" for="cu-max-steps-input">${__mainRuntimeContext.tHtml("单次最大轮次（0 = 不限）")}</label>
          <input id="cu-max-steps-input" class="modal-input" type="number" min="0" max="100" list="cu-max-steps-presets" value="${bModal.cuMaxStepsDraft}" ${saving ? "disabled" : ""} />
          <datalist id="cu-max-steps-presets">
            <option value="0"></option>
            <option value="20"></option>
            <option value="40"></option>
            <option value="80"></option>
          </datalist>
        </div>
      </div>
      <div class="setting-field">
        <label class="modal-desc" for="cu-blocklist-input">${__mainRuntimeContext.tHtml("安全黑名单（禁止在这些前台应用内执行键鼠操作，每行一个）")}</label>
        <textarea id="cu-blocklist-input" class="modal-input" rows="3" ${saving ? "disabled" : ""}>${__mainRuntimeContext.escapeHtml(bModal.cuBlocklistDraft)}</textarea>
      </div>
      <div class="modal-hint">${__mainRuntimeContext.tHtml("急停快捷键：Cmd/Ctrl+Shift+Esc（执行中可随时一键中止）")}</div>
    `;

    const localMcpSt = bModal.localMcpStatus;
    const mcpServers = state.settings.mcpServers ?? [];
    const mcpListHtml =
      mcpServers.length === 0
        ? `<div class="group-picker-empty">${__mainRuntimeContext.tHtml("暂未接入外部 MCP 工具，可点击下方预设或手动添加。")}</div>`
        : mcpServers
            .map((srv) => {
              const summary =
                srv.transport === "stdio"
                  ? `${srv.command} ${srv.args.join(" ")}`.trim()
                  : srv.url;
              const testing = bModal.mcpTestingId === srv.id;
              const testRes = bModal.mcpTestResults[srv.id];
              const testBadge = testRes
                ? testRes.ok
                  ? `<div class="mcp-test-ok">${__mainRuntimeContext.tHtml("已发现 {0} 个工具：{1}", testRes.tools.length, __mainRuntimeContext.escapeHtml(testRes.tools.map((x) => x.name).slice(0, 6).join(", ")))}</div>`
                  : `<div class="mcp-test-err">${__mainRuntimeContext.escapeHtml(testRes.error || __mainRuntimeContext.t("连接失败"))}</div>`
                : "";
              return `
                <div class="ext-agent-card mcp-server-row">
                  <div class="ext-agent-main">
                    <div class="ext-agent-meta">
                      <div class="ext-agent-name">${__mainRuntimeContext.escapeHtml(srv.name)} <span class="ext-cap-badge">${srv.transport === "http" ? "HTTP" : "Stdio"}</span></div>
                      <div class="ext-agent-desc">${__mainRuntimeContext.escapeHtml(summary)}</div>
                      ${testBadge}
                    </div>
                  </div>
                  <div class="ext-agent-actions">
                    <label class="mcp-toggle-label">
                      <input type="checkbox" class="setting-checkbox" data-mcp-toggle-id="${__mainRuntimeContext.escapeHtml(srv.id)}" ${srv.enabled ? "checked" : ""} ${saving ? "disabled" : ""} />
                      <span>${__mainRuntimeContext.tHtml("启用")}</span>
                    </label>
                    <button class="mini-btn" data-mcp-test-id="${__mainRuntimeContext.escapeHtml(srv.id)}" type="button" ${saving || testing ? "disabled" : ""}>${testing ? __mainRuntimeContext.t("测试中...") : __mainRuntimeContext.t("测试连接")}</button>
                    <button class="mini-link-btn danger" data-mcp-del-id="${__mainRuntimeContext.escapeHtml(srv.id)}" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("删除")}</button>
                  </div>
                </div>
              `;
            })
            .join("");

    const mcpTabHtml = `
      <div class="mcp-section-box">
        <div class="mcp-section-head">
          <span class="mcp-section-title">${__mainRuntimeContext.tHtml("本地 MCP Server（开放叠号能力给 Claude Code / Codex）")}</span>
          <span class="cu-perm-pill ${localMcpSt?.running ? "ok" : "warn"}">${localMcpSt?.running ? __mainRuntimeContext.tHtml("运行中") : __mainRuntimeContext.tHtml("未启动")}</span>
        </div>
        <label class="modal-check-row">
          <input id="mcp-local-enabled" class="setting-checkbox" type="checkbox" ${bModal.localMcpEnabledDraft ? "checked" : ""} ${saving ? "disabled" : ""} />
          <span>${__mainRuntimeContext.tHtml("开启本地 HTTP MCP 服务（仅监听 127.0.0.1，支持外部 Agent 识别在线账号并调用多平台/群聊/笔记，不暴露 Cookie）")}</span>
        </label>
        <div class="cu-grid-row">
          <div class="cu-field cu-field-sm">
            <label class="modal-desc" for="mcp-local-port">${__mainRuntimeContext.tHtml("监听端口")}</label>
            <input id="mcp-local-port" class="modal-input" type="number" min="1024" max="65535" value="${bModal.localMcpPortDraft}" ${saving ? "disabled" : ""} />
          </div>
          <div class="cu-field">
            <label class="modal-desc">${__mainRuntimeContext.tHtml("服务地址")}</label>
            <input class="modal-input" readonly value="${__mainRuntimeContext.escapeHtml(localMcpSt?.endpoint || `http://127.0.0.1:${bModal.localMcpPortDraft}/mcp`)}" />
          </div>
        </div>
        <div class="mcp-btn-row">
          <button id="mcp-local-save-btn" class="mini-btn primary" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("保存本地服务")}</button>
          <button id="mcp-local-regen-btn" class="mini-btn" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("重置密钥")}</button>
          <button id="mcp-local-copy-cfg-btn" class="mini-btn" type="button">${__mainRuntimeContext.tHtml("复制 Claude / Codex 配置")}</button>
        </div>
        ${localMcpSt?.lastError ? `<div class="mcp-test-err">${__mainRuntimeContext.escapeHtml(localMcpSt.lastError)}</div>` : ""}
      </div>

      <div class="mcp-section-box">
        <div class="mcp-section-title">${__mainRuntimeContext.tHtml("接入外部 MCP 工具（内置大脑自动调用）")}</div>
        <div class="skill-presets-row">
          <span class="skill-presets-label">${__mainRuntimeContext.tHtml("预设：")}</span>
          <button class="skill-preset-chip" data-mcp-preset="playwright" type="button">+ Playwright ${__mainRuntimeContext.tHtml("浏览器")}</button>
          <button class="skill-preset-chip" data-mcp-preset="filesystem" type="button">+ ${__mainRuntimeContext.tHtml("桌面文件")}</button>
          <button class="skill-preset-chip" data-mcp-preset="http" type="button">+ HTTP MCP</button>
        </div>
        <div class="cu-grid-row">
          <div class="cu-field">
            <input id="mcp-srv-name" class="modal-input" maxlength="40" placeholder="${__mainRuntimeContext.tHtml("扩展名称（如：Playwright）")}" value="${__mainRuntimeContext.escapeHtml(bModal.mcpNameDraft)}" ${saving ? "disabled" : ""} />
          </div>
          <div class="cu-field cu-field-sm">
            <select id="mcp-srv-transport" class="modal-input" ${saving ? "disabled" : ""}>
              <option value="stdio" ${bModal.mcpTransportDraft === "stdio" ? "selected" : ""}>Stdio</option>
              <option value="http" ${bModal.mcpTransportDraft === "http" ? "selected" : ""}>HTTP</option>
            </select>
          </div>
        </div>
        ${
          bModal.mcpTransportDraft === "stdio"
            ? `
              <div class="cu-grid-row">
                <div class="cu-field cu-field-sm">
                  <input id="mcp-srv-cmd" class="modal-input" placeholder="${__mainRuntimeContext.tHtml("命令（如 npx）")}" value="${__mainRuntimeContext.escapeHtml(bModal.mcpCommandDraft)}" ${saving ? "disabled" : ""} />
                </div>
                <div class="cu-field">
                  <input id="mcp-srv-args" class="modal-input" placeholder="${__mainRuntimeContext.tHtml("参数（空格分隔，如 @playwright/mcp@latest）")}" value="${__mainRuntimeContext.escapeHtml(bModal.mcpArgsDraft)}" ${saving ? "disabled" : ""} />
                </div>
              </div>
            `
            : `
              <div class="cu-grid-row">
                <div class="cu-field">
                  <input id="mcp-srv-url" class="modal-input" placeholder="http://127.0.0.1:8931/mcp" value="${__mainRuntimeContext.escapeHtml(bModal.mcpUrlDraft)}" ${saving ? "disabled" : ""} />
                </div>
                <div class="cu-field cu-field-sm">
                  <input id="mcp-srv-token" class="modal-input" type="password" placeholder="${__mainRuntimeContext.tHtml("Bearer Token（可选）")}" value="${__mainRuntimeContext.escapeHtml(bModal.mcpTokenDraft)}" ${saving ? "disabled" : ""} />
                </div>
              </div>
            `
        }
        <div class="mcp-btn-row">
          <button id="mcp-srv-add-btn" class="mini-btn primary" type="button" ${saving ? "disabled" : ""}>+ ${__mainRuntimeContext.tHtml("添加 MCP 扩展")}</button>
        </div>
        <div class="mcp-list-wrap">${mcpListHtml}</div>
      </div>
    `;

    const gwSt = bModal.gwStatus;
    const gwCfg = state.settings.localGateway;
    const gwPools = gwCfg?.pools ?? [];
    const gwEndpoint = gwSt?.baseUrl || `http://127.0.0.1:${bModal.gwPortDraft || 19735}/v1`;
    const gwApiKey = gwSt?.apiKey || gwCfg?.apiKey || "";
    const gwMaskedKey = gwApiKey
      ? bModal.gwShowKey
        ? gwApiKey
        : `${gwApiKey.slice(0, 10)}••••••${gwApiKey.slice(-4)}`
      : __mainRuntimeContext.t("保存后自动生成");
    const gwEligibleAccounts = state.accounts
      .filter((a) => __mainRuntimeContext.BRAIN_PROTOCOL_PROVIDERS.has(a.providerId) && a.authState !== "logged_out")
      .sort((a, b) => a.alias.localeCompare(b.alias));
    const gwAccountMap = new Map(
      state.accounts.map((a) => [__mainRuntimeContext.makeBrainKeyForAccount(a.providerId, a.uuid), a])
    );

    const gwPoolsListHtml =
      gwPools.length === 0
        ? `<div class="group-picker-empty">${__mainRuntimeContext.tHtml("暂未创建网关账号池，可在下方勾选已登录协议账号组建并发/容灾池。")}</div>`
        : gwPools
            .map((pool) => {
              const testing = bModal.gwPoolTestingId === pool.id;
              const testRes = bModal.gwPoolTestResults[pool.id];
              const testHtml = testRes
                ? testRes.ok
                  ? `<div class="mcp-test-ok">${__mainRuntimeContext.tHtml("连通正常：{0}（{1}ms）· {2}", __mainRuntimeContext.escapeHtml(testRes.accountLabel || ""), testRes.latencyMs, __mainRuntimeContext.escapeHtml(testRes.replyPreview || "OK"))}</div>`
                  : `<div class="mcp-test-err">${__mainRuntimeContext.escapeHtml(testRes.error || __mainRuntimeContext.t("测试失败"))}</div>`
                : "";
              const membersHtml = pool.accountKeys
                .map((k) => {
                  const acc = gwAccountMap.get(k);
                  if (!acc) {
                    return `<span class="preset-chip"><span class="ext-remote-pill offline">${__mainRuntimeContext.escapeHtml(k)} · ${__mainRuntimeContext.tHtml("已移除")}</span></span>`;
                  }
                  const tag = __mainRuntimeContext.getBrainProviderShortLabel(acc.providerId, state);
                  const sideHint = acc.providerId === "muse" ? ` · ${__mainRuntimeContext.tHtml("旁聊")}` : "";
                  const off = acc.authState === "logged_out";
                  return `<span class="preset-chip" style="display:inline-flex;align-items:center;gap:4px;"><span class="wx-brand-tag">${__mainRuntimeContext.escapeHtml(tag)}${__mainRuntimeContext.escapeHtml(sideHint)}</span><span>${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.localizeAccountAlias(acc.alias))}</span>${off ? `<span class="ext-remote-pill offline">${__mainRuntimeContext.tHtml("离线")}</span>` : ""}</span>`;
                })
                .join("");
              return `
                <div class="ext-agent-card mcp-server-row">
                  <div class="ext-agent-main">
                    <div class="ext-agent-meta">
                      <div class="ext-agent-name">
                        ${__mainRuntimeContext.escapeHtml(pool.name)}
                        <span class="ext-cap-badge">${__mainRuntimeContext.escapeHtml(pool.modelAlias)}</span>
                        <span class="ext-cap-badge">${pool.strategy === "failover" ? __mainRuntimeContext.tHtml("主备") : __mainRuntimeContext.tHtml("轮询")}</span>
                      </div>
                      <div class="preset-chips" style="margin-top:4px;">${membersHtml}</div>
                      ${testHtml}
                    </div>
                  </div>
                  <div class="ext-agent-actions">
                    <label class="mcp-toggle-label">
                      <input type="checkbox" class="setting-checkbox" data-gw-pool-toggle-id="${__mainRuntimeContext.escapeHtml(pool.id)}" ${pool.enabled ? "checked" : ""} ${saving ? "disabled" : ""} />
                      <span>${__mainRuntimeContext.tHtml("启用")}</span>
                    </label>
                    <button class="mini-btn" data-gw-pool-test-id="${__mainRuntimeContext.escapeHtml(pool.id)}" type="button" ${saving || testing ? "disabled" : ""}>${testing ? __mainRuntimeContext.t("测试中...") : __mainRuntimeContext.t("测试")}</button>
                    <button class="mini-btn" data-gw-pool-edit-id="${__mainRuntimeContext.escapeHtml(pool.id)}" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("编辑")}</button>
                    <button class="mini-link-btn danger" data-gw-pool-del-id="${__mainRuntimeContext.escapeHtml(pool.id)}" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("删除")}</button>
                  </div>
                </div>
              `;
            })
            .join("");

    const gatewayTabHtml = `
      <div class="mcp-section-box">
        <div class="mcp-section-head">
          <span class="mcp-section-title">${__mainRuntimeContext.tHtml("本地 OpenAI 兼容网关（仅暴露已登录协议账号，Muse 走旁聊）")}</span>
          <span class="cu-perm-pill ${gwSt?.running ? "ok" : "warn"}">${
            gwSt?.running
              ? __mainRuntimeContext.tHtml("运行中 · {0} 次请求", gwSt.totalRequests)
              : __mainRuntimeContext.tHtml("未启动")
          }</span>
        </div>
        <label class="modal-check-row">
          <input id="gw-enabled-checkbox" class="setting-checkbox" type="checkbox" ${bModal.gwEnabledDraft ? "checked" : ""} ${saving ? "disabled" : ""} />
          <span>${__mainRuntimeContext.tHtml("开启本地 HTTP API 网关（对外提供 /v1/models 与 /v1/chat/completions，支持流式 SSE）")}</span>
        </label>
        <div class="cu-grid-row">
          <div class="cu-field cu-field-sm">
            <label class="modal-desc" for="gw-port-input">${__mainRuntimeContext.tHtml("监听端口")}</label>
            <input id="gw-port-input" class="modal-input" type="number" min="1024" max="65535" value="${bModal.gwPortDraft}" ${saving ? "disabled" : ""} />
          </div>
          <div class="cu-field">
            <label class="modal-desc">${__mainRuntimeContext.tHtml("Base URL（OpenAI 接口地址）")}</label>
            <input class="modal-input" readonly value="${__mainRuntimeContext.escapeHtml(gwEndpoint)}" />
          </div>
        </div>
        <label class="modal-check-row">
          <input id="gw-allow-lan-checkbox" class="setting-checkbox" type="checkbox" ${bModal.gwAllowLanDraft ? "checked" : ""} ${saving ? "disabled" : ""} />
          <span>${__mainRuntimeContext.tHtml("允许局域网设备访问（绑定 0.0.0.0，配合下方 API Key 鉴权）")}</span>
        </label>
        ${
          gwSt?.lanUrls && gwSt.lanUrls.length > 0
            ? `<div class="modal-hint">${__mainRuntimeContext.tHtml("局域网访问地址：")}${__mainRuntimeContext.escapeHtml(gwSt.lanUrls.join(" · "))}</div>`
            : ""
        }
        <div class="setting-field">
          <label class="modal-desc">${__mainRuntimeContext.tHtml("API Key（Bearer / X-API-Key 鉴权）")}</label>
          <input class="modal-input" readonly value="${__mainRuntimeContext.escapeHtml(gwMaskedKey)}" />
        </div>
        <div class="mcp-btn-row">
          <button id="gw-save-btn" class="mini-btn primary" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("保存网关配置")}</button>
          <button id="gw-copy-url-btn" class="mini-btn" type="button">${__mainRuntimeContext.tHtml("复制 Base URL")}</button>
          <button id="gw-toggle-key-btn" class="mini-btn" type="button">${bModal.gwShowKey ? __mainRuntimeContext.tHtml("隐藏 Key") : __mainRuntimeContext.tHtml("显示 Key")}</button>
          <button id="gw-copy-key-btn" class="mini-btn" type="button">${__mainRuntimeContext.tHtml("复制 Key")}</button>
          <button id="gw-regen-key-btn" class="mini-btn" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("重置密钥")}</button>
          <button id="gw-copy-curl-btn" class="mini-btn" type="button">${__mainRuntimeContext.tHtml("复制 curl 示例")}</button>
        </div>
        ${gwSt?.lastError ? `<div class="mcp-test-err">${__mainRuntimeContext.escapeHtml(gwSt.lastError)}</div>` : ""}
      </div>

      <div class="mcp-section-box">
        <div class="mcp-section-title">${__mainRuntimeContext.tHtml("自定义协议账号池（从已登录协议 Agent 中勾选组建模型池）")}</div>
        <div class="cu-grid-row">
          <div class="cu-field">
            <label class="modal-desc" for="gw-pool-name-input">${__mainRuntimeContext.tHtml("池名称")}</label>
            <input id="gw-pool-name-input" class="modal-input" maxlength="60" placeholder="${__mainRuntimeContext.tHtml("如：Muse 旁聊主力池")}" value="${__mainRuntimeContext.escapeHtml(bModal.gwPoolNameDraft)}" ${saving ? "disabled" : ""} />
          </div>
          <div class="cu-field">
            <label class="modal-desc" for="gw-pool-alias-input">${__mainRuntimeContext.tHtml("对外 Model 别名")}</label>
            <input id="gw-pool-alias-input" class="modal-input" maxlength="80" placeholder="${__mainRuntimeContext.tHtml("如：muse-pool（调用时传 model）")}" value="${__mainRuntimeContext.escapeHtml(bModal.gwPoolAliasDraft)}" ${saving ? "disabled" : ""} />
          </div>
          <div class="cu-field cu-field-sm">
            <label class="modal-desc" for="gw-pool-strategy-select">${__mainRuntimeContext.tHtml("调度策略")}</label>
            <select id="gw-pool-strategy-select" class="modal-input" ${saving ? "disabled" : ""}>
              <option value="round_robin" ${bModal.gwPoolStrategyDraft === "round_robin" ? "selected" : ""}>${__mainRuntimeContext.tHtml("轮询负载均衡")}</option>
              <option value="failover" ${bModal.gwPoolStrategyDraft === "failover" ? "selected" : ""}>${__mainRuntimeContext.tHtml("顺序主备兜底")}</option>
            </select>
          </div>
        </div>
        <div class="setting-field">
          <div class="setting-field-head" style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <label class="modal-desc">${__mainRuntimeContext.tHtml("勾选池内协议账号（仅支持 Muse / Hark / Cue / 小豆 / Dot，Muse 自动旁聊；已选 {0} 个）", bModal.gwPoolKeysDraft.length)}</label>
            <div style="display:inline-flex;gap:6px;">
              <button id="gw-pool-select-all-btn" class="mini-btn" type="button" ${saving || gwEligibleAccounts.length === 0 ? "disabled" : ""}>${__mainRuntimeContext.tHtml("全选协议号")}</button>
              <button id="gw-pool-clear-btn" class="mini-btn" type="button" ${saving || bModal.gwPoolKeysDraft.length === 0 ? "disabled" : ""}>${__mainRuntimeContext.tHtml("清空")}</button>
            </div>
          </div>
          ${
            gwEligibleAccounts.length > 0
              ? `<div class="preset-chips">
                  ${gwEligibleAccounts
                    .map((acc) => {
                      const k = __mainRuntimeContext.makeBrainKeyForAccount(acc.providerId, acc.uuid);
                      const checked = bModal.gwPoolKeysDraft.includes(k);
                      const tag = __mainRuntimeContext.getBrainProviderShortLabel(acc.providerId, state);
                      const sideBadge = acc.providerId === "muse" ? ` · ${__mainRuntimeContext.tHtml("旁聊")}` : "";
                      return `<label class="preset-chip" style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;">
                        <input type="checkbox" data-gw-account-key="${__mainRuntimeContext.escapeHtml(k)}" ${checked ? "checked" : ""} ${saving ? "disabled" : ""} />
                        <span class="wx-brand-tag">${__mainRuntimeContext.escapeHtml(tag)}${__mainRuntimeContext.escapeHtml(sideBadge)}</span>
                        <span>${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.localizeAccountAlias(acc.alias))}</span>
                      </label>`;
                    })
                    .join("")}
                </div>`
              : `<div class="modal-hint">${__mainRuntimeContext.tHtml("暂无已登录的协议账号，请先登录 Muse / Hark / Cue / 小豆 / Dot 账号后再建池。")}</div>`
          }
        </div>
        <div class="mcp-btn-row">
          <button id="gw-pool-submit-btn" class="mini-btn primary" type="button" ${saving || gwEligibleAccounts.length === 0 ? "disabled" : ""}>${bModal.gwEditingPoolId ? __mainRuntimeContext.tHtml("更新账号池") : `+ ${__mainRuntimeContext.tHtml("添加账号池")}`}</button>
          ${bModal.gwEditingPoolId ? `<button id="gw-pool-cancel-edit-btn" class="mini-btn" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("取消编辑")}</button>` : ""}
        </div>
        <div class="mcp-list-wrap">${gwPoolsListHtml}</div>
      </div>
    `;

    return `
      <div class="${__mainRuntimeContext.modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card brain-modal-card">
          <div class="modal-title">${__mainRuntimeContext.tHtml("内置大脑")}</div>
          <div class="modal-desc">${__mainRuntimeContext.tHtml("为叠号配置唯一的主大模型（支持视觉识图与控制电脑），可用于单聊与群聊协作。")}</div>
          ${
            isDesktop
              ? `
                <div class="settings-tabs" role="tablist">
                  <button class="settings-tab-btn${activeTab === "model" ? " active" : ""}" data-brain-tab="model" type="button" role="tab" aria-selected="${activeTab === "model" ? "true" : "false"}" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("模型配置")}</button>
                  <button class="settings-tab-btn${activeTab === "computer" ? " active" : ""}" data-brain-tab="computer" type="button" role="tab" aria-selected="${activeTab === "computer" ? "true" : "false"}" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("电脑控制")}</button>
                  <button class="settings-tab-btn${activeTab === "mcp" ? " active" : ""}" data-brain-tab="mcp" type="button" role="tab" aria-selected="${activeTab === "mcp" ? "true" : "false"}" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("MCP 扩展")}</button>
                  ${__mainRuntimeContext.hasProExtensions() ? `<button class="settings-tab-btn${activeTab === "gateway" ? " active" : ""}" data-brain-tab="gateway" type="button" role="tab" aria-selected="${activeTab === "gateway" ? "true" : "false"}" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("API 网关")}</button>` : ""}
                </div>
              `
              : ""
          }
          <div class="settings-tab-body" role="tabpanel">
            ${activeTab === "computer" ? computerTabHtml : activeTab === "mcp" ? mcpTabHtml : activeTab === "gateway" ? gatewayTabHtml : modelTabHtml}
          </div>
          ${bModal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(bModal.error))}</div>` : ""}
          <div class="modal-footer brain-footer">
            <div class="brain-footer-left">
              ${hasSavedBrain ? `<button id="brain-open-direct-btn" class="mini-btn primary-text" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("开始单聊")}</button>` : ""}
              <button id="brain-open-external-btn" class="mini-link-btn" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("其他外部 API/CLI →")}</button>
            </div>
            <div class="brain-footer-right">
              <button id="modal-cancel-btn" class="btn" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("取消")}</button>
              <button id="brain-save-btn" class="btn primary" type="button" ${saving ? "disabled" : ""}>${saving ? __mainRuntimeContext.t("保存中...") : __mainRuntimeContext.t("保存")}</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }
  if (__mainRuntimeContext.modal.kind === "chat-filter-config") {
    const cfModal = __mainRuntimeContext.modal;
    const allItems = __mainRuntimeContext.buildAllChatPlatformFilterPills(state).filter((p) => p.id !== "all");
    const byId = new Map(allItems.map((p) => [p.id, p]));
    const hiddenSet = new Set(cfModal.hiddenDraft);
    const orderedIds = [
      ...cfModal.orderDraft.filter((id) => byId.has(id)),
      ...allItems.map((p) => p.id).filter((id) => !cfModal.orderDraft.includes(id)),
    ];
    const rowsHtml = orderedIds
      .map((id, idx) => {
        const item = byId.get(id)!;
        const checked = !hiddenSet.has(id);
        return `
          <div class="filter-cfg-row">
            <label class="filter-cfg-check">
              <input class="setting-checkbox" type="checkbox" data-filter-toggle-id="${__mainRuntimeContext.escapeHtml(id)}" ${checked ? "checked" : ""} />
              <span class="filter-cfg-name">${__mainRuntimeContext.escapeHtml(item.label)}</span>
              <span class="filter-cfg-count">${__mainRuntimeContext.tHtml("{0} 项", item.count)}</span>
            </label>
            <div class="reorder-stack filter-cfg-ops">
              <button class="reorder-btn" data-filter-move-id="${__mainRuntimeContext.escapeHtml(id)}" data-filter-move-dir="up" type="button" title="${__mainRuntimeContext.tHtml("上移")}" aria-label="${__mainRuntimeContext.tHtml("上移")}" ${idx === 0 ? "disabled" : ""}>▲</button>
              <button class="reorder-btn" data-filter-move-id="${__mainRuntimeContext.escapeHtml(id)}" data-filter-move-dir="down" type="button" title="${__mainRuntimeContext.tHtml("下移")}" aria-label="${__mainRuntimeContext.tHtml("下移")}" ${idx === orderedIds.length - 1 ? "disabled" : ""}>▼</button>
            </div>
          </div>
        `;
      })
      .join("");
    return `
      <div class="${__mainRuntimeContext.modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card filter-cfg-modal-card">
          <div class="modal-title">${__mainRuntimeContext.tHtml("自定义顶部筛选标签")}</div>
          <div class="modal-desc">${__mainRuntimeContext.tHtml("勾选要显示的平台或分组，使用上下按钮调整先后顺序（「全部」固定在首位）。")}</div>
          <div class="filter-cfg-list">${rowsHtml}</div>
          <div class="modal-footer brain-footer">
            <div class="brain-footer-left">
              <button id="chat-filter-reset-btn" class="mini-link-btn" type="button">${__mainRuntimeContext.tHtml("恢复默认")}</button>
            </div>
            <div class="brain-footer-right">
              <button id="modal-cancel-btn" class="btn" type="button">${__mainRuntimeContext.tHtml("取消")}</button>
              <button id="chat-filter-save-btn" class="btn primary" type="button">${__mainRuntimeContext.tHtml("保存")}</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }
  if (__mainRuntimeContext.modal.kind === "external-agents") {
    const eModal = __mainRuntimeContext.modal;
    const saving = Boolean(eModal.saving);
    const agents = state.externalAgents ?? [];
    const presetsHtml = __mainRuntimeContext.EXTERNAL_AGENT_PRESETS.map(
      (p, idx) =>
        `<button class="skill-preset-chip" data-ext-preset-idx="${idx}" type="button" ${saving ? "disabled" : ""}>+ ${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.t(p.label))}</button>`
    ).join("");
    const listHtml =
      agents.length === 0
        ? `<div class="group-picker-empty">${__mainRuntimeContext.tHtml("暂未配置 API 或本地 CLI 成员，可点击下方预设或手动添加。")}</div>`
        : agents
            .map((ext) => {
              const desc =
                ext.kind === "openai_api"
                  ? `${ext.model} · ${ext.baseUrl}`
                  : `${ext.command} ${ext.args.join(" ")}`.trim();
              const isRemote = __mainRuntimeContext.isRemoteHostedAgent(state, ext);
              const badges = [
                ext.supportsVision ? `<span class="ext-cap-badge">${__mainRuntimeContext.tHtml("视觉")}</span>` : "",
                ext.enableComputerUse ? `<span class="ext-cap-badge cu">${__mainRuntimeContext.tHtml("控电脑")}</span>` : "",
                __mainRuntimeContext.renderExternalAgentLocationBadges(state, ext),
              ]
                .filter(Boolean)
                .join("");
              return `
                <div class="ext-agent-card">
                  <div class="ext-agent-main">
                    ${__mainRuntimeContext.renderMemberAvatarNode(state, undefined, ext.name, "mini", ext.kind)}
                    <div class="ext-agent-meta">
                      <div class="ext-agent-name">${__mainRuntimeContext.escapeHtml(ext.name)} ${badges}</div>
                      <div class="ext-agent-sub">${__mainRuntimeContext.escapeHtml(desc)}</div>
                    </div>
                  </div>
                  <div class="skill-card-ops">
                    <button class="mini-btn primary-text" data-ext-direct-id="${__mainRuntimeContext.escapeHtml(ext.id)}" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("单聊")}</button>
                    ${isRemote ? "" : `<button class="mini-btn" data-edit-ext-id="${__mainRuntimeContext.escapeHtml(ext.id)}" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("编辑")}</button>`}
                    <button class="mini-btn danger-text" data-delete-ext-id="${__mainRuntimeContext.escapeHtml(ext.id)}" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("删除")}</button>
                  </div>
                </div>
              `;
            })
            .join("");

    const isDesktop = !__mainRuntimeContext.isMobilePlatform(state.platform);
    const fetchingModels = Boolean(eModal.fetchingModels);
    const modelOptionsHtml =
      eModal.fetchedModels.length > 0
        ? `
          <select id="ext-agent-model-select" class="modal-input ext-model-select" ${saving || fetchingModels ? "disabled" : ""}>
            <option value="">${__mainRuntimeContext.tHtml("从拉取的 {0} 个模型中快速选择…", eModal.fetchedModels.length)}</option>
            ${eModal.fetchedModels
              .map(
                (m) =>
                  `<option value="${__mainRuntimeContext.escapeHtml(m)}" ${eModal.modelDraft === m ? "selected" : ""}>${__mainRuntimeContext.escapeHtml(m)}</option>`
              )
              .join("")}
          </select>
        `
        : "";

    const fieldsHtml =
      eModal.formKind === "openai_api"
        ? `
          <input id="ext-agent-url-input" class="modal-input" maxlength="260" placeholder="${__mainRuntimeContext.tHtml("Base URL（例如 https://api.deepseek.com/v1 或 http://127.0.0.1:11434/v1）")}" value="${__mainRuntimeContext.escapeHtml(eModal.baseUrlDraft)}" ${saving ? "disabled" : ""} />
          <input id="ext-agent-key-input" class="modal-input" maxlength="512" type="password" placeholder="${__mainRuntimeContext.tHtml("API Key（本机 Ollama 可留空）")}" value="${__mainRuntimeContext.escapeHtml(eModal.apiKeyDraft)}" ${saving ? "disabled" : ""} />
          <div class="ext-model-row">
            <input id="ext-agent-model-input" class="modal-input" maxlength="120" placeholder="${__mainRuntimeContext.tHtml("模型名称（例如 gpt-4o / deepseek-chat / qwen2.5:14b）")}" value="${__mainRuntimeContext.escapeHtml(eModal.modelDraft)}" ${saving ? "disabled" : ""} />
            <button id="ext-agent-fetch-models-btn" class="mini-btn" type="button" ${saving || fetchingModels ? "disabled" : ""}>${fetchingModels ? __mainRuntimeContext.t("拉取中...") : __mainRuntimeContext.t("拉取模型")}</button>
          </div>
          ${modelOptionsHtml}
          <div class="ext-caps-row">
            <label class="modal-check-row ext-cap-check">
              <input id="ext-agent-vision-checkbox" class="setting-checkbox" type="checkbox" ${eModal.supportsVisionDraft ? "checked" : ""} ${saving ? "disabled" : ""} />
              <span>${__mainRuntimeContext.tHtml("支持视觉识图 (Vision)")}</span>
            </label>
            ${isDesktop ? `
              <label class="modal-check-row ext-cap-check">
                <input id="ext-agent-cu-checkbox" class="setting-checkbox" type="checkbox" ${eModal.enableComputerUseDraft ? "checked" : ""} ${saving ? "disabled" : ""} />
                <span>${__mainRuntimeContext.tHtml("启用控制电脑 (Computer Use)")}</span>
              </label>
            ` : ""}
          </div>
        `
        : `
          <input id="ext-agent-cmd-input" class="modal-input" maxlength="260" placeholder="${__mainRuntimeContext.tHtml("CLI 命令（例如 claude / codex / gemini）")}" value="${__mainRuntimeContext.escapeHtml(eModal.commandDraft)}" ${saving ? "disabled" : ""} />
          <input id="ext-agent-args-input" class="modal-input" maxlength="400" placeholder="${__mainRuntimeContext.tHtml("命令参数，空格分隔（例如 -p 或 exec {prompt}；无 {prompt} 时走 stdin）")}" value="${__mainRuntimeContext.escapeHtml(eModal.argsDraft)}" ${saving ? "disabled" : ""} />
          <input id="ext-agent-workdir-input" class="modal-input" maxlength="260" placeholder="${__mainRuntimeContext.tHtml("工作目录（选填，例如 /Users/name/project）")}" value="${__mainRuntimeContext.escapeHtml(eModal.workdirDraft)}" ${saving ? "disabled" : ""} />
        `;

    return `
      <div class="${__mainRuntimeContext.modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card group-knowledge-modal-card">
          <div class="modal-title">${__mainRuntimeContext.tHtml("外部 API / 本地 CLI 成员")}</div>
          <div class="modal-desc">${__mainRuntimeContext.tHtml("配置额外的 OpenAI 兼容接口或本地 CLI（如 Claude Code / Codex），与网页端账号混编入同一个群聊。")}</div>
          <div class="ext-agent-list">${listHtml}</div>
          <div class="skill-presets-row">
            <span class="skill-presets-label">${__mainRuntimeContext.tHtml("快速填充：")}</span>
            ${presetsHtml}
          </div>
          <div class="skill-editor-box">
            <div class="ext-form-head">
              <span class="skill-editor-title">${eModal.editingId ? __mainRuntimeContext.t("编辑成员") : __mainRuntimeContext.t("新增直连成员")}</span>
              <div class="ext-kind-switch">
                <button class="mini-btn ${eModal.formKind === "openai_api" ? "primary-text" : ""}" data-ext-kind="openai_api" type="button" ${saving ? "disabled" : ""}>OpenAI API</button>
                <button class="mini-btn ${eModal.formKind === "local_cli" ? "primary-text" : ""}" data-ext-kind="local_cli" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("本地 CLI")}</button>
              </div>
            </div>
            <input id="ext-agent-name-input" class="modal-input" maxlength="40" placeholder="${__mainRuntimeContext.tHtml("群聊显示名称（如：GPT-4o / Claude-Code / DeepSeek）")}" value="${__mainRuntimeContext.escapeHtml(eModal.nameDraft)}" ${saving ? "disabled" : ""} />
            ${fieldsHtml}
            <div class="skill-editor-actions">
              ${eModal.editingId ? `<button id="ext-agent-cancel-edit-btn" class="mini-btn" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("取消编辑")}</button>` : ""}
              <button id="ext-agent-save-btn" class="mini-btn primary-text" type="button" ${saving ? "disabled" : ""}>${saving ? __mainRuntimeContext.t("保存中...") : eModal.editingId ? __mainRuntimeContext.t("更新成员") : __mainRuntimeContext.t("+ 保存成员")}</button>
            </div>
          </div>
          ${eModal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(eModal.error))}</div>` : ""}
          <div class="modal-footer">
            <button id="modal-cancel-btn" class="btn primary" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("完成")}</button>
          </div>
        </div>
      </div>
    `;
  }
  if (__mainRuntimeContext.modal.kind === "delete-group") {
    return `
      <div class="${__mainRuntimeContext.modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card">
          <div class="modal-title">${__mainRuntimeContext.tHtml("删除群聊「{0}」", __mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.group.name))}</div>
          <div class="modal-desc">${__mainRuntimeContext.tHtml("将删除该群聊及本地群聊记录。各成员账号与原生网页历史不受影响。")}</div>
          <div class="modal-footer">
            <button id="modal-cancel-btn" class="btn" type="button">${__mainRuntimeContext.tHtml("取消")}</button>
            <button id="modal-confirm-btn" class="btn danger" type="button">${__mainRuntimeContext.tHtml("确认删除")}</button>
          </div>
        </div>
      </div>
    `;
  }
  if (__mainRuntimeContext.modal.kind === "proxy-pool") {
    const ppModal = __mainRuntimeContext.modal;
    const pools = state.proxyPools ?? [];
    const saving = Boolean(ppModal.saving);
    const testing = Boolean(ppModal.testing);
    const subFetching = Boolean(ppModal.subFetching);
    const busyPool = saving || testing || subFetching;
    const editing = Boolean(ppModal.poolId);
    const poolAccounts = state.accounts;
    const providerMap = new Map(state.providers.map((p) => [p.id, __mainRuntimeContext.localizeProviderShortName(p)]));
    const isDesktop = !__mainRuntimeContext.isMobilePlatform(platform);
    const activeTab = ppModal.sourceTab;
    const testTargetProviderId =
      ppModal.testTargetProviderId ??
      __mainRuntimeContext.resolveProxyPoolTestProviderId(
        ppModal.selectedAccounts,
        provider.id,
        activeTab === "sub",
        state.providers
      );
    const testTargetShortName =
      testTargetProviderId === "generic"
        ? __mainRuntimeContext.t("通用(204)")
        : (providerMap.get(testTargetProviderId) ?? testTargetProviderId);
    const testTargetOptions = [
      `<option value="generic" ${testTargetProviderId === "generic" ? "selected" : ""}>${__mainRuntimeContext.tHtml("通用(204)")}</option>`,
      ...state.providers
        .filter((p) => p.id !== "external")
        .map(
          (p) =>
            `<option value="${__mainRuntimeContext.escapeHtml(p.id)}" ${testTargetProviderId === p.id ? "selected" : ""}>${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.localizeProviderShortName(p))}</option>`
        ),
    ].join("");
    const manualCount = ppModal.proxiesDraft
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => s && !s.startsWith("#")).length;
    const filterTerms = ppModal.subFilterDraft
      .split(/[|,，\s]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const matchesSubFilter = (name: string) =>
      filterTerms.length === 0 || filterTerms.some((term) => name.toLowerCase().includes(term));
    const visibleSubNodes = ppModal.subNodes.filter((n) => matchesSubFilter(n.name));
    const enabledSubCount = ppModal.subNodes.filter((n) => n.enabled).length;
    const hasSubLatencies = Object.keys(ppModal.subTestMap ?? {}).length > 0;
    const renderSubLatency = (n: SubscriptionNode) => {
      if (testing && n.enabled) {
        return `<span class="pool-sub-latency pending">${__mainRuntimeContext.tHtml("测速中")}</span>`;
      }
      const result = ppModal.subTestMap?.[n.id];
      if (!result) return "";
      if (result.ok) {
        const cls = result.latencyMs < 300 ? "fast" : result.latencyMs <= 1000 ? "medium" : "slow";
        return `<span class="pool-sub-latency ${cls}" title="${__mainRuntimeContext.escapeHtml(result.message || `${result.latencyMs}ms`)}">${result.latencyMs}ms</span>`;
      }
      const shortErr = /403|451|受限|封锁|拦截/.test(result.message)
        ? __mainRuntimeContext.t("受限")
        : /429|限流/.test(result.message)
          ? __mainRuntimeContext.t("限流")
          : /407|鉴权/.test(result.message)
            ? __mainRuntimeContext.t("鉴权")
            : /\btimeout\b(?!\s*=)|超时/i.test(result.message)
              ? __mainRuntimeContext.t("超时")
              : __mainRuntimeContext.t("失败");
      return `<span class="pool-sub-latency err" title="${__mainRuntimeContext.escapeHtml(result.message)}">${shortErr}</span>`;
    };

    const relayPool = ppModal.relayPoolIdDraft
      ? pools.find((p) => p.id === ppModal.relayPoolIdDraft) ?? null
      : null;
    const relayPoolNodeOpts = relayPool
      ? [
          ...(relayPool.subscriptionNodes ?? [])
            .filter((n) => n.enabled)
            .map((n) => ({
              id: n.id,
              label: `[${n.protocol.toUpperCase()}] ${n.name}`,
            })),
          ...relayPool.proxies.map((p) => ({
            id: `manual:${p}`,
            label: __mainRuntimeContext.t("[手动] {0}", p),
          })),
        ]
      : [];
    const relayBusy = Boolean(ppModal.relaySaving);

    return `
      <div class="${__mainRuntimeContext.modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card proxy-pool-modal">
          <div class="proxy-pool-modal-head">
            <div class="modal-title">${ppModal.createOnly ? __mainRuntimeContext.tHtml("新建代理池") : __mainRuntimeContext.tHtml("路由器代理池（多对多绑定）")}</div>
            <button id="proxy-pool-close-x-btn" class="ghost-icon-btn modal-close-x" type="button" aria-label="${__mainRuntimeContext.tHtml("关闭")}" title="${__mainRuntimeContext.tHtml("关闭")}" ${saving ? "disabled" : ""}>${__mainRuntimeContext.ICON_WIN_CLOSE}</button>
          </div>
          ${
            isDesktop
              ? `
                <div class="relay-proxy-card">
                  <div class="relay-proxy-head">
                    <label class="relay-proxy-title-row">
                      <input id="relay-enabled-checkbox" type="checkbox" ${ppModal.relayEnabledDraft ? "checked" : ""} ${relayBusy ? "disabled" : ""} />
                      <span>${__mainRuntimeContext.tHtml("全局前置线路代理（二级中转，免开本机系统代理）")}</span>
                    </label>
                    <button id="relay-save-btn" class="btn mini-test-btn" type="button" ${relayBusy ? "disabled" : ""}>${relayBusy ? __mainRuntimeContext.t("保存中...") : __mainRuntimeContext.t("保存前置线路")}</button>
                  </div>
                  <div class="relay-proxy-grid">
                    <div>
                      <label class="modal-desc" for="relay-pool-select">${__mainRuntimeContext.tHtml("选择中转代理池或手填节点")}</label>
                      <select id="relay-pool-select" class="modal-input modal-select" ${relayBusy ? "disabled" : ""}>
                        <option value="" ${!relayPool ? "selected" : ""}>${__mainRuntimeContext.tHtml("手填节点地址")}</option>
                        ${pools
                          .map(
                            (p) =>
                              `<option value="${__mainRuntimeContext.escapeHtml(p.id)}" ${ppModal.relayPoolIdDraft === p.id ? "selected" : ""}>${__mainRuntimeContext.tHtml("代理池 · {0}", __mainRuntimeContext.escapeHtml(p.name))}</option>`
                          )
                          .join("")}
                      </select>
                    </div>
                    ${
                      relayPool
                        ? `
                          <div>
                            <label class="modal-desc" for="relay-node-select">${__mainRuntimeContext.tHtml("前置池内节点（可选）")}</label>
                            <select id="relay-node-select" class="modal-input modal-select" ${relayBusy ? "disabled" : ""}>
                              <option value="" ${!ppModal.relayNodeIdDraft ? "selected" : ""}>${__mainRuntimeContext.tHtml("自动选择池内首个可用节点")}</option>
                              ${relayPoolNodeOpts
                                .map(
                                  (opt) =>
                                    `<option value="${__mainRuntimeContext.escapeHtml(opt.id)}" ${ppModal.relayNodeIdDraft === opt.id ? "selected" : ""}>${__mainRuntimeContext.escapeHtml(opt.label)}</option>`
                                )
                                .join("")}
                            </select>
                          </div>
                        `
                        : `
                          <div>
                            <label class="modal-desc" for="relay-manual-url-input">${__mainRuntimeContext.tHtml("手填节点地址")}</label>
                            <input id="relay-manual-url-input" class="modal-input" maxlength="512" placeholder="http:// / https:// / socks5://..." value="${__mainRuntimeContext.escapeHtml(ppModal.relayManualUrlDraft)}" autocomplete="off" spellcheck="false" ${relayBusy ? "disabled" : ""} />
                          </div>
                        `
                    }
                  </div>
                  <label class="pool-bypass-tun-row" style="margin-top:0">
                    <input id="relay-bypass-tun-checkbox" type="checkbox" ${ppModal.relayBypassTunDraft ? "checked" : ""} ${relayBusy ? "disabled" : ""} />
                    <span>${__mainRuntimeContext.tHtml("绕过系统 TUN 直连节点（避免与小火箭/Clash 双层代理）")}</span>
                  </label>
                  <label class="pool-bypass-tun-row" style="margin-top:0">
                    <input id="relay-enable-ipv6-checkbox" type="checkbox" ${ppModal.relayEnableIpv6Draft ? "checked" : ""} ${relayBusy ? "disabled" : ""} />
                    <span>${__mainRuntimeContext.tHtml("开启 IPv6 双栈支持（允许节点与 DNS 解析 IPv6）")}</span>
                  </label>
                  ${ppModal.relayError ? `<div class="update-error-box" role="alert">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(ppModal.relayError))}</div>` : ""}
                  ${ppModal.relaySavedMsg ? `<div class="relay-proxy-status">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(ppModal.relaySavedMsg))}</div>` : ""}
                </div>
              `
              : ""
          }
          ${
            !ppModal.createOnly && pools.length > 0
              ? `
                <div class="pool-tabs-row">
                  ${pools
                    .map((p) => {
                      const cnt = p.proxies.length + (p.subscriptionNodes ?? []).filter((n) => n.enabled).length;
                      return `<button class="pool-tab-btn ${ppModal.poolId === p.id ? "active" : ""}" data-select-pool="${__mainRuntimeContext.escapeHtml(p.id)}" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.escapeHtml(p.name)} <span>(${cnt})</span></button>`;
                    })
                    .join("")}
                  <button id="pool-new-tab-btn" class="pool-tab-btn ${!ppModal.poolId ? "active" : ""}" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("+ 新建池")}</button>
                </div>
              `
              : ""
          }
          <div class="proxy-pool-grid">
            <div class="proxy-pool-col">
              <label class="modal-desc" for="pool-name-input">${__mainRuntimeContext.tHtml("代理池名称")}</label>
              <input id="pool-name-input" class="modal-input" maxlength="40" placeholder="${__mainRuntimeContext.tHtml("例如：美西住宅池")}" value="${__mainRuntimeContext.escapeHtml(ppModal.nameDraft)}" ${saving ? "disabled" : ""} />
              <div class="pool-source-box">
                <div class="pool-source-header">
                  <div class="pool-source-tabs" role="tablist">
                    <button class="pool-source-tab ${activeTab === "sub" ? "active" : ""}" data-pool-source-tab="sub" type="button" role="tab" aria-selected="${activeTab === "sub"}" ${busyPool ? "disabled" : ""}>${__mainRuntimeContext.tHtml("订阅节点")} <span>(${enabledSubCount})</span></button>
                    <button class="pool-source-tab ${activeTab === "manual" ? "active" : ""}" data-pool-source-tab="manual" type="button" role="tab" aria-selected="${activeTab === "manual"}" ${busyPool ? "disabled" : ""}>${__mainRuntimeContext.tHtml("手动节点")} <span id="pool-manual-count">(${manualCount})</span></button>
                  </div>
                  <div class="pool-source-actions">
                    <select id="pool-test-target-select" class="mini-select" title="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.t("选择测速目标平台"))}" ${busyPool ? "disabled" : ""}>${testTargetOptions}</select>
                    <button id="pool-test-btn" class="btn mini-test-btn" type="button" title="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.t("按「{0}」入口真实测速", testTargetShortName))}" ${busyPool ? "disabled" : ""}>${testing ? __mainRuntimeContext.t("测速中...") : __mainRuntimeContext.t("测速")}</button>
                  </div>
                </div>
                ${
                  activeTab === "sub"
                    ? `
                      <div class="sync-inline-row">
                        <input id="pool-sub-url-input" class="modal-input" maxlength="2048" placeholder="${__mainRuntimeContext.tHtml("粘贴机场订阅链接（Clash / Base64）或 vless:// / ss:// 节点链接")}" value="${__mainRuntimeContext.escapeHtml(ppModal.subUrlDraft)}" autocomplete="off" spellcheck="false" ${busyPool ? "disabled" : ""} />
                        <button id="pool-sub-fetch-btn" class="btn mini-test-btn" type="button" ${busyPool ? "disabled" : ""}>${subFetching ? __mainRuntimeContext.t("解析中...") : __mainRuntimeContext.t("拉取解析")}</button>
                      </div>
                      ${
                        ppModal.subError
                          ? `<div class="update-error-box pool-sub-error" role="alert">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(ppModal.subError))}</div>`
                          : ""
                      }
                      ${
                        ppModal.subNodes.length > 0
                          ? `
                            <div class="sync-inline-row pool-sub-filter-row">
                              <input id="pool-sub-filter-input" class="modal-input" maxlength="80" placeholder="${__mainRuntimeContext.tHtml("按地区/关键词过滤，如：美国|日本|新加坡")}" value="${__mainRuntimeContext.escapeHtml(ppModal.subFilterDraft)}" ${busyPool ? "disabled" : ""} />
                              <button id="pool-sub-select-matched-btn" class="mini-link-btn" type="button" ${busyPool ? "disabled" : ""}>${__mainRuntimeContext.tHtml("仅选匹配")}</button>
                              <button id="pool-sub-select-all-btn" class="mini-link-btn" type="button" ${busyPool ? "disabled" : ""}>${__mainRuntimeContext.tHtml("全选")}</button>
                              <button id="pool-sub-clear-btn" class="mini-link-btn" type="button" ${busyPool ? "disabled" : ""}>${__mainRuntimeContext.tHtml("清空")}</button>
                              ${hasSubLatencies ? `<button id="pool-sub-keep-ok-btn" class="mini-link-btn" type="button" ${busyPool ? "disabled" : ""}>${__mainRuntimeContext.tHtml("仅留可用")}</button><button id="pool-sub-sort-btn" class="mini-link-btn" type="button" ${busyPool ? "disabled" : ""}>${__mainRuntimeContext.tHtml("按延迟")}</button>` : ""}
                            </div>
                            <div class="pool-sub-list">
                              ${
                                visibleSubNodes.length === 0
                                  ? `<div class="modal-hint">${__mainRuntimeContext.tHtml("无匹配「{0}」的节点", __mainRuntimeContext.escapeHtml(ppModal.subFilterDraft))}</div>`
                                  : visibleSubNodes
                                      .map(
                                        (n) => `
                                      <label class="pool-sub-item ${n.enabled ? "checked" : ""}">
                                        <input type="checkbox" data-sub-node-id="${__mainRuntimeContext.escapeHtml(n.id)}" ${n.enabled ? "checked" : ""} ${busyPool ? "disabled" : ""} />
                                        <span class="pool-proto-tag">${__mainRuntimeContext.escapeHtml(n.protocol.toUpperCase())}</span>
                                        <span class="pool-sub-name" title="${__mainRuntimeContext.escapeHtml(`${n.server}:${n.port}`)}">${__mainRuntimeContext.escapeHtml(n.name)}</span>
                                        ${renderSubLatency(n)}
                                      </label>
                                    `
                                      )
                                      .join("")
                              }
                            </div>
                          `
                          : `<div class="modal-hint">${__mainRuntimeContext.tHtml("支持 vmess / vless / ss / trojan / hysteria2 / tuic / anytls。仅监听本机随机端口供绑定账号使用，不改系统代理。")}</div>`
                      }
                    `
                    : `
                      <textarea id="pool-proxies-input" class="modal-input pool-textarea" rows="4" placeholder="http://{account}:TOKEN@127.0.0.1:2260&#10;https://user:pass@proxy.example.com:8443&#10;http://127.0.0.1:17891-17895&#10;socks5://user:pass@1.2.3.4:1080" spellcheck="false" ${saving ? "disabled" : ""}>${__mainRuntimeContext.escapeHtml(ppModal.proxiesDraft)}</textarea>
                      <div class="modal-hint">${__mainRuntimeContext.tHtml("支持纯动态入口（如 socks5://user:pass@host:1000）及模板占位符：{0}（按账号粘性会话，可一键换 IP）、{1}（按连接随机换 IP）", "<code>{session}</code>", "<code>{rand}</code>")}</div>
                      ${
                        ppModal.testResults && ppModal.testResults.length > 0
                          ? `<div class="pool-test-list">
                              ${ppModal.testResults
                                .map(
                                  (r) =>
                                    `<div class="pool-test-item ${r.ok ? "ok" : "err"}"><span class="pool-test-url">${__mainRuntimeContext.escapeHtml(r.proxy)}</span><span>${r.ok ? `${r.latencyMs}ms` : __mainRuntimeContext.escapeHtml(r.message)}</span></div>`
                                )
                                .join("")}
                            </div>`
                          : ""
                      }
                    `
                }
              </div>
              ${ppModal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(ppModal.error))}</div>` : ""}
              <label class="modal-desc" for="pool-timezone-input">${__mainRuntimeContext.tHtml("联动默认时区（可选）")}</label>
              <input id="pool-timezone-input" class="modal-input" maxlength="64" placeholder="${__mainRuntimeContext.tHtml("如 America/Los_Angeles（新绑定账号自动应用）")}" value="${__mainRuntimeContext.escapeHtml(ppModal.timezoneDraft)}" ${saving ? "disabled" : ""} />
              <div class="preset-chips">
                ${__mainRuntimeContext.TIMEZONE_PRESETS.map(
                  (p) =>
                    `<button class="preset-chip" data-pool-timezone-preset="${__mainRuntimeContext.escapeHtml(p.value)}" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.t(p.label))}</button>`
                ).join("")}
              </div>
              ${isDesktop ? `<label class="pool-bypass-tun-row">
                <input id="pool-bypass-tun-checkbox" type="checkbox" ${ppModal.bypassTunDraft ? "checked" : ""} ${saving ? "disabled" : ""} />
                <span>${__mainRuntimeContext.tHtml("绕过系统 TUN 直连节点（避免与小火箭/Clash 双层代理）")}</span>
              </label>` : `<label class="pool-bypass-tun-row">
                <input id="pool-enable-ipv6-checkbox" type="checkbox" ${ppModal.relayEnableIpv6Draft ? "checked" : ""} ${saving ? "disabled" : ""} />
                <span>${__mainRuntimeContext.tHtml("开启 IPv6 双栈支持（允许节点与 DNS 解析 IPv6）")}</span>
              </label>`}
              <label class="pool-bypass-tun-row">
                <input id="pool-dynamic-rotating-checkbox" type="checkbox" ${ppModal.dynamicRotatingDraft ? "checked" : ""} ${saving ? "disabled" : ""} />
                <span>${__mainRuntimeContext.tHtml("动态轮换模式（按请求/连接自动换 IP，适配住宅动态代理；同代理保活不冲突）")}</span>
              </label>
            </div>
            <div class="proxy-pool-col">
              <div class="pool-label-row">
                <span class="modal-desc">${__mainRuntimeContext.tHtml("批量绑定账号（已选 {0} / {1}）", ppModal.selectedAccounts.length, poolAccounts.length)}</span>
                <div class="pool-quick-actions">
                  <button id="pool-select-all-btn" class="mini-link-btn" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("全选")}</button>
                  <button id="pool-select-unassigned-btn" class="mini-link-btn" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("仅未配代理")}</button>
                  <button id="pool-clear-select-btn" class="mini-link-btn" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("清空")}</button>
                </div>
              </div>
              <div class="pool-account-list">
                ${
                  poolAccounts.length === 0
                    ? `<div class="modal-hint">${__mainRuntimeContext.tHtml("暂无可绑定账号")}</div>`
                    : poolAccounts
                        .map((acc) => {
                          const checked = ppModal.selectedAccounts.some((k) => __mainRuntimeContext.isSameKey(k, acc));
                          const pShort = providerMap.get(acc.providerId) ?? acc.providerId;
                          const currentPoolObj = ppModal.poolId
                            ? pools.find((p) => p.id === ppModal.poolId)
                            : undefined;
                          const pinnedName =
                            acc.proxyPoolId === ppModal.poolId && currentPoolObj
                              ? __mainRuntimeContext.resolvePoolNodeDisplayName(currentPoolObj, acc.proxyPoolNodeId)
                              : null;
                          const otherPool =
                            acc.proxyPoolId && acc.proxyPoolId !== ppModal.poolId
                              ? pools.find((p) => p.id === acc.proxyPoolId)?.name
                              : null;
                          const badge = otherPool
                            ? `<span class="pool-acc-tag">${__mainRuntimeContext.tHtml("池:{0}", __mainRuntimeContext.escapeHtml(otherPool))}</span>`
                            : pinnedName
                              ? `<span class="pool-acc-tag" title="${__mainRuntimeContext.tHtml("已在账号设置中固定此节点")}">${__mainRuntimeContext.tHtml("固定:{0}", __mainRuntimeContext.escapeHtml(pinnedName))}</span>`
                              : acc.proxyUrl
                                ? `<span class="pool-acc-tag">${__mainRuntimeContext.tHtml("独立代理")}</span>`
                                : "";
                          return `
                            <label class="pool-account-item ${checked ? "checked" : ""}">
                              <input type="checkbox" data-pool-account-provider="${__mainRuntimeContext.escapeHtml(acc.providerId)}" data-pool-account-uuid="${__mainRuntimeContext.escapeHtml(acc.uuid)}" ${checked ? "checked" : ""} ${saving ? "disabled" : ""} />
                              <span class="pool-acc-tag">${__mainRuntimeContext.escapeHtml(pShort)}</span>
                              <span class="pool-acc-name">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.localizeAccountAlias(acc.alias))}</span>
                              ${badge}
                            </label>
                          `;
                        })
                        .join("")
                }
              </div>
              <div class="modal-hint">${__mainRuntimeContext.tHtml(
                "支持端口区间与 Resin 粘性会话模板：用户名可用 {0}（自动派生为 {1}）、{2}、{3}、{4}。故障时自动切换池内节点，全部不可用时拦截保护不走直连。",
                "<code>{account}</code>",
                `<code>${__mainRuntimeContext.tHtml("平台.账号ID")}</code>`,
                "<code>{provider}</code>",
                "<code>{short_uuid}</code>",
                "<code>{alias}</code>"
              )}</div>
            </div>
          </div>
          <div class="modal-footer">
            ${editing ? `<button id="pool-delete-btn" class="btn danger-outline left-action" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("删除此池")}</button>` : ""}
            <button id="modal-cancel-btn" class="btn" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("取消")}</button>
            <button id="modal-confirm-btn" class="btn primary" type="button" ${saving ? "disabled" : ""}>${saving ? __mainRuntimeContext.t("保存中...") : __mainRuntimeContext.t("保存并应用")}</button>
          </div>
        </div>
      </div>
    `;
  }
  if (__mainRuntimeContext.modal.kind === "custom-provider") {
    const cpModal = __mainRuntimeContext.modal;
    const saving = Boolean(cpModal.saving);
    const customList: CustomProviderRecord[] = state.customProviders ?? [];
    return `
      <div class="${__mainRuntimeContext.modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card group-knowledge-modal-card">
          <div class="modal-title">${__mainRuntimeContext.tHtml("自定义隔离网页站点")}</div>
          <div class="modal-desc">${__mainRuntimeContext.tHtml("添加任意 AI 网站（需 HTTPS），享受多号 Cookie 隔离与独立代理路由。")}</div>
          <div class="skill-presets-row custom-site-presets">
            <span class="skill-presets-label">${__mainRuntimeContext.tHtml("常用站点预设：")}</span>
            ${__mainRuntimeContext.CUSTOM_SITE_PRESETS.map(
              (preset, idx) =>
                `<button class="preset-chip" data-custom-site-preset="${idx}" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.escapeHtml(preset.name)}</button>`
            ).join("")}
          </div>
          <div class="skill-editor-box">
            <div class="sync-inline-row">
              <input id="custom-site-name" class="modal-input" maxlength="32" placeholder="${__mainRuntimeContext.tHtml("站点名称（如 ChatGPT）")}" value="${__mainRuntimeContext.escapeHtml(cpModal.nameDraft)}" ${saving ? "disabled" : ""} />
              <input id="custom-site-short" class="modal-input" maxlength="12" placeholder="${__mainRuntimeContext.tHtml("简称（如 GPT）")}" value="${__mainRuntimeContext.escapeHtml(cpModal.shortNameDraft)}" ${saving ? "disabled" : ""} />
            </div>
            <input id="custom-site-url" class="modal-input" maxlength="256" placeholder="${__mainRuntimeContext.tHtml("入口网址（如 https://chatgpt.com/）")}" value="${__mainRuntimeContext.escapeHtml(cpModal.entryUrlDraft)}" ${saving ? "disabled" : ""} />
            <input id="custom-site-hosts" class="modal-input" maxlength="256" placeholder="${__mainRuntimeContext.tHtml("附加 OAuth 登录域名（逗号分隔，如 accounts.google.com，可选）")}" value="${__mainRuntimeContext.escapeHtml(cpModal.allowedHostsDraft)}" ${saving ? "disabled" : ""} />
            <div class="skill-editor-actions">
              <button id="custom-site-save-btn" class="btn primary" type="button" ${saving ? "disabled" : ""}>${saving ? __mainRuntimeContext.t("添加中...") : __mainRuntimeContext.t("+ 添加自定义站点")}</button>
            </div>
          </div>
          ${
            customList.length > 0
              ? `<div class="ext-agent-list">
                  ${customList
                    .map(
                      (cp) => `
                    <div class="ext-agent-item">
                      <div class="ext-agent-main">
                        <div class="ext-agent-title">
                          <span>${__mainRuntimeContext.escapeHtml(cp.name)}</span>
                          <span class="group-provider-tag" style="background:${__mainRuntimeContext.customProviderBadgeColor(cp.id)};color:#fff">${__mainRuntimeContext.escapeHtml(cp.shortName)}</span>
                        </div>
                        <div class="ext-agent-sub">${__mainRuntimeContext.escapeHtml(cp.entryUrl)}</div>
                      </div>
                      <button class="mini-btn danger" data-delete-custom-provider="${__mainRuntimeContext.escapeHtml(cp.id)}" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("删除")}</button>
                    </div>
                  `
                    )
                    .join("")}
                </div>`
              : `<div class="modal-hint">${__mainRuntimeContext.tHtml("暂未添加自定义站点")}</div>`
          }
          ${cpModal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(cpModal.error))}</div>` : ""}
          <div class="modal-footer">
            <button id="modal-cancel-btn" class="btn primary" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("完成")}</button>
          </div>
        </div>
      </div>
    `;
  }
  if (__mainRuntimeContext.modal.kind === "prompt-templates") {
    const tModal = __mainRuntimeContext.modal;
    const saving = Boolean(tModal.saving);
    const templates: PromptTemplate[] = state.promptTemplates ?? [];
    return `
      <div class="${__mainRuntimeContext.modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card group-knowledge-modal-card">
          <div class="modal-title">${__mainRuntimeContext.tHtml("Prompt 快捷指令模板")}</div>
          <div class="modal-desc">${__mainRuntimeContext.tHtml("在直聊或群聊输入框键入")} <code>/</code> ${__mainRuntimeContext.tHtml("即可按指令缩写过滤并一键插入模板内容。")}</div>
          <div class="tpl-list">
            ${
              templates.length === 0
                ? `<div class="modal-hint">${__mainRuntimeContext.tHtml("暂无模板，可在下方新增。")}</div>`
                : templates
                    .map(
                      (t) => `
                    <div class="tpl-item">
                      <div class="tpl-item-main">
                        <div class="tpl-item-head">
                          <code class="tpl-shortcut">/${__mainRuntimeContext.escapeHtml(t.shortcut)}</code>
                          <span class="tpl-title">${__mainRuntimeContext.escapeHtml(t.title)}</span>
                        </div>
                        <div class="tpl-preview">${__mainRuntimeContext.escapeHtml(t.content)}</div>
                      </div>
                      <div class="tpl-item-ops">
                        <button class="mini-btn" data-edit-tpl-id="${__mainRuntimeContext.escapeHtml(t.id)}" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("编辑")}</button>
                        <button class="mini-btn danger" data-delete-tpl-id="${__mainRuntimeContext.escapeHtml(t.id)}" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("删除")}</button>
                      </div>
                    </div>
                  `
                    )
                    .join("")
            }
          </div>
          <div class="skill-editor-box">
            <div class="ext-form-head">
              <span class="skill-editor-title">${tModal.editingId ? __mainRuntimeContext.t("编辑模板") : __mainRuntimeContext.t("新增模板")}</span>
            </div>
            <div class="sync-inline-row">
              <input id="tpl-shortcut-input" class="modal-input" maxlength="24" placeholder="${__mainRuntimeContext.tHtml("指令缩写（如 sum / tr / code）")}" value="${__mainRuntimeContext.escapeHtml(tModal.shortcutDraft)}" ${saving ? "disabled" : ""} />
              <input id="tpl-title-input" class="modal-input" maxlength="40" placeholder="${__mainRuntimeContext.tHtml("模板名称（如 总结要点）")}" value="${__mainRuntimeContext.escapeHtml(tModal.titleDraft)}" ${saving ? "disabled" : ""} />
            </div>
            <textarea id="tpl-content-input" class="modal-textarea" rows="3" maxlength="2000" placeholder="${__mainRuntimeContext.tHtml("输入提示词正文内容…")}" ${saving ? "disabled" : ""}>${__mainRuntimeContext.escapeHtml(tModal.contentDraft)}</textarea>
            <div class="skill-editor-actions">
              ${tModal.editingId ? `<button id="tpl-cancel-edit-btn" class="mini-btn" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("取消编辑")}</button>` : ""}
              <button id="tpl-save-btn" class="btn primary" type="button" ${saving ? "disabled" : ""}>${saving ? __mainRuntimeContext.t("保存中...") : tModal.editingId ? __mainRuntimeContext.t("保存修改") : __mainRuntimeContext.t("+ 新增模板")}</button>
            </div>
          </div>
          ${tModal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(tModal.error))}</div>` : ""}
          <div class="modal-footer">
            <button id="modal-cancel-btn" class="btn primary" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("完成")}</button>
          </div>
        </div>
      </div>
    `;
  }
  if (__mainRuntimeContext.modal.kind === "notes-mobile") {
    const nm = __mainRuntimeContext.modal;
    const notes = state.notes ?? [];
    const q = nm.query.trim().toLowerCase();
    const filtered = q
      ? notes.filter(
          (n) =>
            n.title.toLowerCase().includes(q) ||
            n.content.toLowerCase().includes(q) ||
            (n.tags ?? []).some((tg) => tg.toLowerCase().includes(q))
        )
      : notes;
    return `
      <div class="${__mainRuntimeContext.modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card group-knowledge-modal-card">
          <div class="ext-form-head">
            <div class="modal-title">${__mainRuntimeContext.tHtml("全局笔记本 ({0})", notes.length)}</div>
            <button id="notes-new-btn" class="btn primary" type="button">${__mainRuntimeContext.tHtml("+ 新建")}</button>
          </div>
          <label class="ai-note-toggle-row ${state.settings.aiNoteAccessEnabled ? "is-on" : ""}">
            <span class="ai-note-toggle-text">
              <strong>${__mainRuntimeContext.tHtml("允许 AI 读写笔记本")}</strong>
              <small>${state.settings.aiNoteAccessEnabled ? __mainRuntimeContext.tHtml("单聊与群聊 AI 可读取、新建或追加") : __mainRuntimeContext.tHtml("关闭状态：AI 不会读取或修改笔记")}</small>
            </span>
            <input type="checkbox" class="setting-checkbox" data-ai-note-access-toggle="1" ${state.settings.aiNoteAccessEnabled ? "checked" : ""} />
          </label>
          <input id="notes-mobile-search-input" class="modal-input" placeholder="${__mainRuntimeContext.tHtml("搜索笔记标题、正文或标签...")}" value="${__mainRuntimeContext.escapeHtml(nm.query)}" />
          <div class="tpl-list">
            ${
              filtered.length === 0
                ? `<div class="modal-hint">${q ? __mainRuntimeContext.t("未找到匹配的笔记") : __mainRuntimeContext.t("暂无笔记")}</div>`
                : filtered
                    .map(
                      (n) => `
                  <div class="tpl-item" data-open-note-id="${__mainRuntimeContext.escapeHtml(n.id)}" style="cursor:pointer;">
                    <div class="tpl-item-main">
                      <div class="tpl-item-head">
                        ${n.pinned ? `<span class="wx-note-pin">★</span>` : ""}
                        <span class="tpl-title">${__mainRuntimeContext.escapeHtml(n.title)}</span>
                        <span class="wx-chat-time">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.formatShortTime(n.updatedAtMs))}</span>
                      </div>
                      <div class="tpl-preview">${__mainRuntimeContext.escapeHtml(n.content.replace(/\s+/g, " ").trim().slice(0, 100))}</div>
                    </div>
                  </div>
                `
                    )
                    .join("")
            }
          </div>
          <div class="modal-footer">
            <button id="modal-cancel-btn" class="btn" type="button">${__mainRuntimeContext.tHtml("关闭")}</button>
          </div>
        </div>
      </div>
    `;
  }
  if (__mainRuntimeContext.modal.kind === "note-editor") {
    const nModal = __mainRuntimeContext.modal;
    const saving = Boolean(nModal.saving);
    const isNew = !nModal.noteId;
    const activeGrp = state.activeGroupId
      ? state.groupChats.find((g) => g.id === state.activeGroupId)
      : undefined;
    const canInsertChat =
      __mainRuntimeContext.viewMode === "groups" ||
      (__mainRuntimeContext.viewMode === "provider" && Boolean(state.activeAccount));
    const parsedTags = nModal.tagsDraft
      .split(/[,，、\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const previewMetaHtml =
      parsedTags.length > 0 || nModal.sourceLabelDraft
        ? `<div class="sync-inline-row">${parsedTags
            .map((tg) => `<span class="note-tag-pill">#${__mainRuntimeContext.escapeHtml(tg)}</span>`)
            .join("")}${
            nModal.sourceLabelDraft
              ? `<span class="group-provider-tag" title="${__mainRuntimeContext.escapeHtml(nModal.sourceLabelDraft)}">${__mainRuntimeContext.escapeHtml(nModal.sourceLabelDraft)}</span>`
              : ""
          }</div>`
        : "";
    return `
      <div class="${__mainRuntimeContext.modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card group-knowledge-modal-card note-editor-card">
          <div class="ext-form-head">
            <div class="modal-title">${__mainRuntimeContext.escapeHtml(
              nModal.previewMode
                ? nModal.titleDraft.trim() || __mainRuntimeContext.t("未命名笔记")
                : isNew
                ? __mainRuntimeContext.t("新建笔记")
                : __mainRuntimeContext.t("编辑笔记")
            )}</div>
            <div class="note-editor-head-ops">
              <button id="note-pin-toggle-btn" class="mini-btn ${nModal.pinnedDraft ? "primary-text" : ""}" type="button" ${saving ? "disabled" : ""}>${nModal.pinnedDraft ? __mainRuntimeContext.t("★ 已置顶") : __mainRuntimeContext.t("☆ 置顶")}</button>
              <button id="note-preview-toggle-btn" class="mini-btn" type="button">${nModal.previewMode ? __mainRuntimeContext.t("编辑模式") : __mainRuntimeContext.t("Markdown 预览")}</button>
            </div>
          </div>
          ${
            nModal.previewMode
              ? `${previewMetaHtml}<div class="note-preview-box md-rendered">${__mainRuntimeContext.renderMessageTextWithMentions(nModal.contentDraft || __mainRuntimeContext.t("（暂无正文）"), [])}</div>`
              : `<input id="note-title-input" class="modal-input" maxlength="120" placeholder="${__mainRuntimeContext.tHtml("笔记标题（留空将自动取正文首行）")}" value="${__mainRuntimeContext.escapeHtml(nModal.titleDraft)}" ${saving ? "disabled" : ""} />
          <div class="sync-inline-row">
            <input id="note-tags-input" class="modal-input" maxlength="200" placeholder="${__mainRuntimeContext.tHtml("标签（逗号分隔，如：方案, 待办）")}" value="${__mainRuntimeContext.escapeHtml(nModal.tagsDraft)}" ${saving ? "disabled" : ""} />
            ${nModal.sourceLabelDraft ? `<span class="group-provider-tag" title="${__mainRuntimeContext.escapeHtml(nModal.sourceLabelDraft)}">${__mainRuntimeContext.escapeHtml(nModal.sourceLabelDraft)}</span>` : ""}
          </div>
          <textarea id="note-content-input" class="modal-textarea note-content-textarea" rows="10" maxlength="50000" placeholder="${__mainRuntimeContext.tHtml("记录思路、要点或 AI 产出（支持 Markdown）…")}" ${saving ? "disabled" : ""}>${__mainRuntimeContext.escapeHtml(nModal.contentDraft)}</textarea>`
          }
          ${nModal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(nModal.error))}</div>` : ""}
          <div class="note-linkage-row">
            <button id="note-copy-btn" class="mini-btn" type="button" ${!nModal.contentDraft.trim() ? "disabled" : ""}>${__mainRuntimeContext.tHtml("复制正文")}</button>
            ${!isNew ? `<button id="note-export-md-btn" class="mini-btn" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("导出 .md")}</button>` : ""}
            ${canInsertChat ? `<button id="note-insert-chat-btn" class="mini-btn primary-text" type="button" ${!nModal.contentDraft.trim() ? "disabled" : ""}>${__mainRuntimeContext.tHtml("发给当前对话")}</button>` : ""}
            ${activeGrp && __mainRuntimeContext.viewMode === "groups" ? `<button id="note-push-group-ctx-btn" class="mini-btn" type="button" ${saving || !nModal.contentDraft.trim() ? "disabled" : ""}>${__mainRuntimeContext.tHtml("写入群共享上下文")}</button>` : ""}
            ${!isNew ? `<button id="note-delete-btn" class="mini-btn danger" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("删除")}</button>` : ""}
          </div>
          <div class="modal-footer">
            <button id="modal-cancel-btn" class="btn" type="button" ${saving ? "disabled" : ""}>${__mainRuntimeContext.tHtml("取消")}</button>
            <button id="note-save-btn" class="btn primary" type="button" ${saving ? "disabled" : ""}>${saving ? __mainRuntimeContext.t("保存中...") : __mainRuntimeContext.t("保存笔记")}</button>
          </div>
        </div>
      </div>
    `;
  }
  if (__mainRuntimeContext.modal.kind === "note-picker") {
    const pModal = __mainRuntimeContext.modal;
    const notes = state.notes ?? [];
    const q = pModal.query.trim().toLowerCase();
    const filtered = q
      ? notes.filter(
          (n) =>
            n.title.toLowerCase().includes(q) ||
            n.content.toLowerCase().includes(q) ||
            (n.tags ?? []).some((tg) => tg.toLowerCase().includes(q))
        )
      : notes;
    return `
      <div class="${__mainRuntimeContext.modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card group-knowledge-modal-card">
          <div class="modal-title">${__mainRuntimeContext.tHtml("从笔记本引用内容")}</div>
          <input id="note-picker-search-input" class="modal-input" placeholder="${__mainRuntimeContext.tHtml("搜索笔记标题或关键字...")}" value="${__mainRuntimeContext.escapeHtml(pModal.query)}" />
          <div class="tpl-list">
            ${
              filtered.length === 0
                ? `<div class="modal-hint">${q ? __mainRuntimeContext.t("未找到匹配的笔记") : __mainRuntimeContext.t("暂无可引用笔记")}</div>`
                : filtered
                    .map(
                      (n) => `
                  <div class="tpl-item">
                    <div class="tpl-item-main">
                      <div class="tpl-item-head">
                        ${n.pinned ? `<span class="wx-note-pin">★</span>` : ""}
                        <span class="tpl-title">${__mainRuntimeContext.escapeHtml(n.title)}</span>
                      </div>
                      <div class="tpl-preview">${__mainRuntimeContext.escapeHtml(n.content.replace(/\s+/g, " ").trim().slice(0, 100))}</div>
                    </div>
                    <div class="tpl-item-ops">
                      <button class="mini-btn primary-text" data-pick-note-id="${__mainRuntimeContext.escapeHtml(n.id)}" type="button">${__mainRuntimeContext.tHtml("引用")}</button>
                    </div>
                  </div>
                `
                    )
                    .join("")
            }
          </div>
          <div class="modal-footer">
            <button id="modal-cancel-btn" class="btn" type="button">${__mainRuntimeContext.tHtml("关闭")}</button>
          </div>
        </div>
      </div>
    `;
  }
  if (__mainRuntimeContext.modal.kind === "dashboard") {
    const dModal = __mainRuntimeContext.modal;
    const enabledProvs = state.providers.filter((p) => p.enabled);
    const enabledSet = new Set(enabledProvs.map((p) => p.id));
    const provMap = new Map(enabledProvs.map((p) => [p.id, p]));
    const allAccs = state.accounts.filter((a) => enabledSet.has(a.providerId));
    const alerts = __mainRuntimeContext.collectDashboardAlertItems(state);
    let availableCount = 0;
    let alertAccCount = 0;
    let expiringCookieCount = 0;

    for (const a of allAccs) {
      const pres = __mainRuntimeContext.resolveAccountPresence(state, a);
      const err = __mainRuntimeContext.findAccountPageError(state, a);
      const ck = __mainRuntimeContext.formatCookieExpiry(a);
      const isCustom = Boolean(provMap.get(a.providerId)?.isCustom || __mainRuntimeContext.isCustomProviderId(a.providerId));
      if ((isCustom || a.authState === "authenticated") && !err && pres.state !== "limited") {
        availableCount += 1;
      } else {
        alertAccCount += 1;
      }
      if (!isCustom && ck && (ck.tone === "critical" || ck.tone === "expired")) {
        expiringCookieCount += 1;
      }
    }

    const filteredAccs = allAccs.filter((a) => {
      if (dModal.providerFilter !== "all" && a.providerId !== dModal.providerFilter) {
        return false;
      }
      const pres = __mainRuntimeContext.resolveAccountPresence(state, a);
      const err = __mainRuntimeContext.findAccountPageError(state, a);
      const ck = __mainRuntimeContext.formatCookieExpiry(a);
      const isCustom = Boolean(provMap.get(a.providerId)?.isCustom || __mainRuntimeContext.isCustomProviderId(a.providerId));
      const hasIssue =
        (!isCustom && a.authState !== "authenticated") ||
        Boolean(err) ||
        pres.state === "limited" ||
        (!isCustom && Boolean(ck && (ck.tone === "critical" || ck.tone === "expired")));
      if (dModal.statusFilter === "alerts") return Boolean(hasIssue);
      if (dModal.statusFilter === "available") {
        return (isCustom || a.authState === "authenticated") && !err && pres.state !== "limited";
      }
      return true;
    });

    return `
      <div class="${__mainRuntimeContext.modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card dashboard-modal-card">
          <div class="dash-head-row">
            <div>
              <div class="modal-title">${__mainRuntimeContext.tHtml("额度与登录态总览看板")}</div>
              <div class="modal-desc">${__mainRuntimeContext.tHtml("集中监控全平台账号额度、重置时间与 Cookie 有效期，异常状态支持一键切到最佳可用号。")}</div>
            </div>
            <button id="dash-refresh-all-btn" class="btn primary" type="button" ${dModal.refreshingAll ? "disabled" : ""}>${dModal.refreshingAll ? __mainRuntimeContext.t("刷新中...") : __mainRuntimeContext.t("刷新全部额度")}</button>
          </div>
          <div class="dash-kpi-grid">
            <div class="dash-kpi-card">
              <div class="dash-kpi-label">${__mainRuntimeContext.tHtml("总账号")}</div>
              <div class="dash-kpi-val">${allAccs.length}</div>
            </div>
            <div class="dash-kpi-card ok">
              <div class="dash-kpi-label">${__mainRuntimeContext.tHtml("可用账号")}</div>
              <div class="dash-kpi-val">${availableCount}</div>
            </div>
            <div class="dash-kpi-card ${alertAccCount > 0 ? "warn" : ""}">
              <div class="dash-kpi-label">${__mainRuntimeContext.tHtml("限额 / 异常")}</div>
              <div class="dash-kpi-val">${alertAccCount}</div>
            </div>
            <div class="dash-kpi-card ${expiringCookieCount > 0 ? "danger" : ""}">
              <div class="dash-kpi-label">${__mainRuntimeContext.tHtml("Cookie 临期/过期")}</div>
              <div class="dash-kpi-val">${expiringCookieCount}</div>
            </div>
          </div>
          ${
            alerts.length > 0
              ? `
                <div class="dash-alerts-box">
                  <div class="dash-alerts-title">${__mainRuntimeContext.tHtml("需要关注的账号 ({0})", alerts.length)}</div>
                  <div class="dash-alerts-list">
                    ${alerts
                      .map(
                        (al) => `
                      <div class="dash-alert-item">
                        <div class="dash-alert-info">
                          <span class="wx-brand-tag">${__mainRuntimeContext.escapeHtml(al.providerName)}</span>
                          <span class="dash-alert-alias">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.localizeAccountAlias(al.acc.alias))}</span>
                          <span class="dash-alert-msg">${__mainRuntimeContext.escapeHtml(al.issueText)}</span>
                        </div>
                        <div class="dash-alert-ops">
                          ${
                            al.replacement
                              ? `<button class="btn mini-test-btn primary" data-dash-switch-provider="${__mainRuntimeContext.escapeHtml(al.replacement.providerId)}" data-dash-switch-uuid="${__mainRuntimeContext.escapeHtml(al.replacement.uuid)}" type="button">${__mainRuntimeContext.tHtml("一键切至「{0}」", __mainRuntimeContext.escapeHtml(__mainRuntimeContext.localizeAccountAlias(al.replacement.alias)))}</button>`
                              : `<button class="btn mini-test-btn" data-dash-switch-provider="${__mainRuntimeContext.escapeHtml(al.acc.providerId)}" data-dash-switch-uuid="${__mainRuntimeContext.escapeHtml(al.acc.uuid)}" type="button">${__mainRuntimeContext.tHtml("去处理")}</button>`
                          }
                          <button class="btn mini-test-btn danger-outline" data-provider-id="${__mainRuntimeContext.escapeHtml(al.acc.providerId)}" data-remove-uuid="${__mainRuntimeContext.escapeHtml(al.acc.uuid)}" type="button">${__mainRuntimeContext.tHtml("移除")}</button>
                        </div>
                      </div>
                    `
                      )
                      .join("")}
                  </div>
                </div>
              `
              : ""
          }
          <div class="dash-filters-row">
            <div class="dash-filter-group">
              <button class="wx-tool-chip ${dModal.statusFilter === "all" ? "active" : ""}" data-dash-status="all" type="button">${__mainRuntimeContext.tHtml("全部状态")}</button>
              <button class="wx-tool-chip ${dModal.statusFilter === "available" ? "active" : ""}" data-dash-status="available" type="button">${__mainRuntimeContext.tHtml("仅可用")}</button>
              <button class="wx-tool-chip ${dModal.statusFilter === "alerts" ? "active" : ""}" data-dash-status="alerts" type="button">${__mainRuntimeContext.tHtml("仅告警 ({0})", alerts.length)}</button>
            </div>
            <div class="dash-filter-group">
              <button class="wx-tool-chip ${dModal.providerFilter === "all" ? "active" : ""}" data-dash-provider="all" type="button">${__mainRuntimeContext.tHtml("全平台")}</button>
              ${enabledProvs
                .map(
                  (p) =>
                    `<button class="wx-tool-chip ${dModal.providerFilter === p.id ? "active" : ""}" data-dash-provider="${__mainRuntimeContext.escapeHtml(p.id)}" type="button">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.localizeProviderShortName(p))}</button>`
                )
                .join("")}
            </div>
          </div>
          <div class="dash-table-wrap">
            ${
              filteredAccs.length === 0
                ? `<div class="modal-hint">${__mainRuntimeContext.tHtml("当前筛选条件下暂无账号。")}</div>`
                : `<table class="dash-table">
                    <thead>
                      <tr>
                        <th>${__mainRuntimeContext.tHtml("平台 / 账号")}</th>
                        <th>${__mainRuntimeContext.tHtml("登录态")}</th>
                        <th>${__mainRuntimeContext.tHtml("额度 / 重置")}</th>
                        <th>${__mainRuntimeContext.tHtml("Cookie 有效期")}</th>
                        <th>${__mainRuntimeContext.tHtml("操作")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${filteredAccs
                        .map((acc) => {
                          const prov = provMap.get(acc.providerId);
                          const pres = __mainRuntimeContext.resolveAccountPresence(state, acc);
                          const err = __mainRuntimeContext.findAccountPageError(state, acc);
                          const ck = __mainRuntimeContext.formatCookieExpiry(acc);
                          const isCustom = Boolean(prov?.isCustom || __mainRuntimeContext.isCustomProviderId(acc.providerId));
                          const statusTxt =
                            !isCustom && acc.authState === "logged_out"
                              ? __mainRuntimeContext.t("已失效")
                              : err
                                ? __mainRuntimeContext.t("状态异常")
                                : pres.state === "limited"
                                  ? __mainRuntimeContext.t("已限额")
                                  : isCustom
                                    ? __mainRuntimeContext.t("免校验")
                                    : __mainRuntimeContext.t("正常");
                          const statusCls =
                            (!isCustom && acc.authState === "logged_out") || err
                              ? "err"
                              : pres.state === "limited"
                                ? "warn"
                                : "ok";
                          return `
                            <tr>
                              <td>
                                <div class="dash-acc-cell">
                                  <span class="wx-brand-tag">${__mainRuntimeContext.escapeHtml(prov ? __mainRuntimeContext.localizeProviderShortName(prov) : acc.providerId)}</span>
                                  <span>${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.localizeAccountAlias(acc.alias))}</span>
                                </div>
                              </td>
                              <td><span class="dash-status-pill ${statusCls}">${__mainRuntimeContext.escapeHtml(statusTxt)}</span></td>
                              <td>
                                <div>${__mainRuntimeContext.escapeHtml(acc.quotaText ? __mainRuntimeContext.tBackend(acc.quotaText) : pres.state === "limited" ? __mainRuntimeContext.t("已耗尽") : "—")}</div>
                                ${pres.resetText ? `<div class="dash-sub-note">${__mainRuntimeContext.tHtml("重置: {0}", __mainRuntimeContext.escapeHtml(pres.resetText))}</div>` : ""}
                              </td>
                              <td><span class="dash-cookie-pill ${ck?.tone ?? "normal"}">${__mainRuntimeContext.escapeHtml(isCustom ? __mainRuntimeContext.t("不校验") : ck?.shortText ?? (acc.authState === "logged_out" ? __mainRuntimeContext.t("未登录") : __mainRuntimeContext.t("有效/未知")))}</span></td>
                              <td>
                                <div class="dash-ops-cell">
                                  <button class="mini-btn" data-dash-switch-provider="${__mainRuntimeContext.escapeHtml(acc.providerId)}" data-dash-switch-uuid="${__mainRuntimeContext.escapeHtml(acc.uuid)}" type="button">${__mainRuntimeContext.tHtml("切换")}</button>
                                  <button class="mini-btn danger" data-provider-id="${__mainRuntimeContext.escapeHtml(acc.providerId)}" data-remove-uuid="${__mainRuntimeContext.escapeHtml(acc.uuid)}" type="button">${__mainRuntimeContext.tHtml("移除")}</button>
                                </div>
                              </td>
                            </tr>
                          `;
                        })
                        .join("")}
                    </tbody>
                  </table>`
            }
          </div>
          <div class="modal-footer">
            <button id="modal-cancel-btn" class="btn primary" type="button">${__mainRuntimeContext.tHtml("关闭")}</button>
          </div>
        </div>
      </div>
    `;
  }
  if (__mainRuntimeContext.modal.kind === "cue-auth") {
    const cueModal = __mainRuntimeContext.modal;
    const modalPid = cueModal.providerId ?? "cue";
    const fullscreenOverlay = __mainRuntimeContext.isMobilePlatform(state.platform)
      ? "direct-fullscreen-overlay"
      : "";
    if (modalPid === "api" || modalPid === "cli") {
      const ext = __mainRuntimeContext.findDirectExternalAgentById(state, cueModal.uuid);
      if (!ext) return "";
      return `
        <div class="${__mainRuntimeContext.modalOverlayClass()} ${fullscreenOverlay}" role="dialog" aria-modal="true">
          ${__mainRuntimeContext.renderExternalDirectStageCard(state, ext, true)}
        </div>
      `;
    }
    const acc = state.accounts.find(
      (a) => a.providerId === modalPid && a.uuid === cueModal.uuid
    );
    if (!acc) return "";
    const accProvider = state.providers.find((p) => p.id === acc.providerId) ?? provider;
    const directOverlay =
      acc.authState === "authenticated" ? fullscreenOverlay : "";
    return `
      <div class="${__mainRuntimeContext.modalOverlayClass()} ${directOverlay}" role="dialog" aria-modal="true">
        ${__mainRuntimeContext.renderNativeDirectStageCard(state, accProvider, acc, true)}
      </div>
    `;
  }
  if (__mainRuntimeContext.modal.kind === "command-palette") {
    const q = __mainRuntimeContext.modal.query.trim().toLowerCase();
    const items: Array<{ label: string; tag: string; action: string; payload?: string }> = [];
    for (const acc of state.accounts) {
      const prov = state.providers.find((p) => p.id === acc.providerId);
      const label = `${acc.alias || acc.uuid} (${prov?.shortName || acc.providerId})`;
      if (!q || label.toLowerCase().includes(q)) {
        items.push({
          label,
          tag: __mainRuntimeContext.t("AI 账号"),
          action: "switch-account",
          payload: `${acc.providerId}::${acc.uuid}`,
        });
      }
    }
    for (const grp of state.groupChats) {
      if (!q || grp.name.toLowerCase().includes(q)) {
        items.push({ label: grp.name, tag: __mainRuntimeContext.t("群聊"), action: "select-group", payload: grp.id });
      }
    }
    const quickCmds: Array<{ label: string; tag: string; action: string }> = [
      { label: state.cloudAccount?.loggedIn ? __mainRuntimeContext.t("管理叠号账号与设备") : __mainRuntimeContext.t("登录 / 注册叠号账号"), tag: __mainRuntimeContext.t("账号"), action: "open-account" },
      { label: __mainRuntimeContext.t("打开外观与毛玻璃设置"), tag: __mainRuntimeContext.t("设置"), action: "open-appearance" },
      { label: __mainRuntimeContext.t("切换浅色 / 深色主题"), tag: __mainRuntimeContext.t("主题"), action: "cycle-theme" },
    ];
    for (const qc of quickCmds) {
      if (!q || qc.label.toLowerCase().includes(q)) {
        items.push(qc);
      }
    }
    if (!__mainRuntimeContext.isMobilePlatform(state.platform)) {
      const extCtx = __mainRuntimeContext.buildDesktopExtensionContext(state);
      for (const ext of __mainRuntimeContext.getDesktopExtensions()) {
        const extra = ext.commandPaletteItems?.(extCtx, q);
        if (extra?.length) items.push(...extra);
      }
    }
    return `
      <div class="${__mainRuntimeContext.modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card cmd-palette-card">
          <input id="cmd-palette-input" class="modal-input" placeholder="${__mainRuntimeContext.tHtml("搜索账号、群聊或快捷命令...")}" value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.query)}" autocomplete="off" />
          <div class="cmd-palette-list">
            ${
              items.length === 0
                ? `<div class="modal-hint" style="padding:14px;text-align:center;">${__mainRuntimeContext.tHtml("没有匹配的账号或命令")}</div>`
                : items
                    .slice(0, 24)
                    .map(
                      (it) => `
                        <button class="cmd-palette-item" data-cmd-action="${__mainRuntimeContext.escapeHtml(it.action)}" data-cmd-payload="${__mainRuntimeContext.escapeHtml(it.payload ?? "")}" type="button">
                          <span>${__mainRuntimeContext.escapeHtml(it.label)}</span>
                          <span class="cmd-palette-tag">${__mainRuntimeContext.escapeHtml(it.tag)}</span>
                        </button>
                      `
                    )
                    .join("")
            }
          </div>
          <div class="modal-footer" style="margin-top:0;">
            <button id="modal-cancel-btn" class="btn" type="button">${__mainRuntimeContext.tHtml("关闭 (Esc)")}</button>
          </div>
        </div>
      </div>
    `;
  }
  if (__mainRuntimeContext.modal.kind === "account") {
    const aModal = __mainRuntimeContext.modal;
    const acct = state.cloudAccount;
    const loggedIn = Boolean(acct?.loggedIn);
    const hasOfficial = Boolean(state.officialServerUrl?.trim());
    const anyBusy = aModal.busy || aModal.proBusy || aModal.devicesBusy || Boolean(aModal.revokingDeviceId);

    if (!loggedIn) {
      const isReg = aModal.authTab === "register";
      return `
        <div class="${__mainRuntimeContext.modalOverlayClass()}" role="dialog" aria-modal="true">
          <div class="modal-card account-modal-card">
            <div class="account-modal-head">
              ${__mainRuntimeContext.renderAppLogoSvg("account-modal-logo")}
              <div class="account-modal-head-meta">
                <div class="modal-title">${__mainRuntimeContext.tHtml(isReg ? "注册叠号账号" : "登录叠号账号")}</div>
                <div class="modal-desc">${__mainRuntimeContext.tHtml(__mainRuntimeContext.shouldShowProAccountUi(state) ? "四端通用账号，用于多端云同步、远程控制与 Pro 会员权益漫游" : "四端通用账号，用于多端云同步、远程控制与登录设备管理")}</div>
              </div>
            </div>
            <div class="account-auth-tabs" role="tablist">
              <button class="account-auth-tab ${aModal.authTab === "login" ? "active" : ""}" data-account-auth-tab="login" type="button" ${anyBusy ? "disabled" : ""}>${__mainRuntimeContext.tHtml("账号登录")}</button>
              <button class="account-auth-tab ${aModal.authTab === "register" ? "active" : ""}" data-account-auth-tab="register" type="button" ${anyBusy ? "disabled" : ""}>${__mainRuntimeContext.tHtml("注册新账号")}</button>
            </div>
            <div class="account-form-grid">
              <label class="modal-field">
                <span>${__mainRuntimeContext.tHtml("用户名")}</span>
                <input id="account-username-input" class="modal-input" maxlength="64" autocomplete="username" autocapitalize="none" placeholder="${__mainRuntimeContext.tHtml("3~64 位字母、数字或 . _ - @")}" value="${__mainRuntimeContext.escapeHtml(aModal.username)}" ${anyBusy ? "disabled" : ""} />
              </label>
              <label class="modal-field">
                <span>${__mainRuntimeContext.tHtml("密码")}</span>
                <input id="account-password-input" class="modal-input" type="password" maxlength="256" autocomplete="${isReg ? "new-password" : "current-password"}" placeholder="${__mainRuntimeContext.tHtml("至少 6 位字符")}" value="${__mainRuntimeContext.escapeHtml(aModal.password)}" ${anyBusy ? "disabled" : ""} />
              </label>
              ${
                isReg
                  ? `
                <label class="modal-field">
                  <span>${__mainRuntimeContext.tHtml("确认密码")}</span>
                  <input id="account-password-confirm-input" class="modal-input" type="password" maxlength="256" autocomplete="new-password" placeholder="${__mainRuntimeContext.tHtml("再次输入登录密码")}" value="${__mainRuntimeContext.escapeHtml(aModal.confirmPassword)}" ${anyBusy ? "disabled" : ""} />
                </label>
                <label class="modal-field">
                  <span>${__mainRuntimeContext.tHtml("邀请码（可选）")}</span>
                  <input id="account-invite-input" class="modal-input" maxlength="64" autocomplete="off" autocapitalize="none" placeholder="${__mainRuntimeContext.tHtml("若服务端开启邀请注册则填写")}" value="${__mainRuntimeContext.escapeHtml(aModal.inviteCode)}" ${anyBusy ? "disabled" : ""} />
                </label>
              `
                  : ""
              }
              ${
                hasOfficial
                  ? `
                <div class="account-advanced-toggle-row">
                  <button id="account-toggle-server-btn" class="mini-btn" type="button" ${anyBusy ? "disabled" : ""}>
                    ${aModal.showAdvancedServer ? __mainRuntimeContext.tHtml("▾ 收起自定义服务器") : __mainRuntimeContext.tHtml("▸ 高级：连接自建服务器")}
                  </button>
                </div>
              `
                  : ""
              }
              ${
                !hasOfficial || aModal.showAdvancedServer
                  ? `
                <label class="modal-field">
                  <span>${__mainRuntimeContext.tHtml("服务器地址")}</span>
                  <input id="account-server-url-input" class="modal-input" maxlength="260" autocomplete="url" autocapitalize="none" placeholder="${__mainRuntimeContext.tHtml("https://sync.example.com 或 http://127.0.0.1:8787")}" value="${__mainRuntimeContext.escapeHtml(aModal.serverUrl)}" ${anyBusy ? "disabled" : ""} />
                </label>
              `
                  : ""
              }
            </div>
            ${aModal.hint ? `<div class="update-hint-box">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(aModal.hint))}</div>` : ""}
            ${aModal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(aModal.error))}</div>` : ""}
            <div class="modal-footer">
              <button id="modal-cancel-btn" class="btn" type="button" ${anyBusy ? "disabled" : ""}>${__mainRuntimeContext.tHtml("取消")}</button>
              <button id="account-auth-submit-btn" class="btn primary" type="button" ${anyBusy ? "disabled" : ""}>${
                aModal.busy
                  ? __mainRuntimeContext.tHtml(isReg ? "注册中..." : "登录中...")
                  : __mainRuntimeContext.tHtml(isReg ? "立即注册并登录" : "立即登录")
              }</button>
            </div>
          </div>
        </div>
      `;
    }

    const uname = acct?.username || "";
    const initial = uname ? uname[0].toUpperCase() : "U";
    const isPro = __mainRuntimeContext.isEffectiveAccountPro(state);
    const showProUi = __mainRuntimeContext.shouldShowProAccountUi(state);
    const expMs = acct?.planExpiresAtMs || __mainRuntimeContext.proLicenseStatus?.expiresAtMs || 0;
    const expLabel = __mainRuntimeContext.formatAccountExpiryLabel(expMs);
    const maxDevs = aModal.maxDevices || acct?.maxDevices || 0;
    const devList = aModal.devices ?? [];
    const syncInd = __mainRuntimeContext.getCloudSyncIndicator(state);
    const licMode = __mainRuntimeContext.proLicenseStatus?.mode || "preview";

    return `
      <div class="${__mainRuntimeContext.modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card account-modal-card">
          <div class="account-profile-banner">
            <div class="account-banner-avatar">${__mainRuntimeContext.escapeHtml(initial)}</div>
            <div class="account-banner-main">
              <div class="account-banner-title-row">
                <span class="account-banner-name">${__mainRuntimeContext.escapeHtml(uname)}</span>
                ${
                  showProUi
                    ? `<span class="account-pro-badge ${isPro ? "is-pro" : "is-free"}">${isPro ? __mainRuntimeContext.tHtml("Pro 会员") : __mainRuntimeContext.tHtml("免费版")}</span>`
                    : ""
                }
              </div>
              <div class="account-banner-sub">
                ${__mainRuntimeContext.escapeHtml(acct?.isOfficial ? __mainRuntimeContext.t("官方服务") : acct?.serverUrl || "")}
                ${showProUi && expLabel ? ` · ${__mainRuntimeContext.tHtml("到期：{0}", expLabel)}` : ""}
              </div>
            </div>
            <button id="account-refresh-btn" class="mini-btn" type="button" ${anyBusy ? "disabled" : ""}>${aModal.devicesBusy ? __mainRuntimeContext.tHtml("刷新中") : __mainRuntimeContext.tHtml("刷新")}</button>
          </div>

          ${
            __mainRuntimeContext.proPluginAvailable && showProUi
              ? `
            <div class="account-panel-section">
              <div class="account-section-head">
                <span class="account-section-title">${__mainRuntimeContext.tHtml("Pro 会员授权")}</span>
                <span class="account-section-meta">${
                  licMode === "licensed"
                    ? __mainRuntimeContext.tHtml("本机已激活（{0}）", __mainRuntimeContext.proLicenseStatus?.plan || "Pro")
                    : licMode === "locked"
                      ? __mainRuntimeContext.tHtml("待激活")
                      : __mainRuntimeContext.tHtml("内测可用")
                }</span>
              </div>
              ${__mainRuntimeContext.proLicenseStatus?.policyNotice ? `<div class="modal-hint" style="margin-bottom:6px;">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.proLicenseStatus.policyNotice)}</div>` : ""}
              <div class="account-pro-redeem-row">
                <input id="account-pro-code-input" class="modal-input" maxlength="512" autocomplete="off" autocapitalize="characters" placeholder="${__mainRuntimeContext.tHtml("输入 Pro 兑换码（DH-XXXX…）或 DHPRO1. 授权码")}" value="${__mainRuntimeContext.escapeHtml(aModal.proCode)}" ${anyBusy ? "disabled" : ""} />
                <button id="account-pro-activate-btn" class="btn primary" type="button" ${anyBusy ? "disabled" : ""}>${aModal.proBusy ? __mainRuntimeContext.tHtml("激活中...") : __mainRuntimeContext.tHtml("激活")}</button>
                ${
                  licMode === "licensed"
                    ? `<button id="account-pro-unbind-btn" class="btn" type="button" ${anyBusy ? "disabled" : ""}>${__mainRuntimeContext.tHtml("解绑本机")}</button>`
                    : ""
                }
              </div>
            </div>
          `
              : ""
          }

          <div class="account-panel-section">
            <div class="account-section-head">
              <span class="account-section-title">${__mainRuntimeContext.tHtml("多端云同步")}</span>
              <button id="account-open-sync-btn" class="mini-btn primary-text" type="button" ${anyBusy ? "disabled" : ""}>${__mainRuntimeContext.tHtml("同步设置")}</button>
            </div>
            <div class="account-section-sub">${__mainRuntimeContext.escapeHtml(syncInd ? syncInd.subtitle : __mainRuntimeContext.t("已绑定账号令牌，可前往同步设置填写加密口令开启多端同步"))}</div>
          </div>

          <div class="account-panel-section">
            <div class="account-section-head">
              <span class="account-section-title">${__mainRuntimeContext.tHtml("已登录设备")}${maxDevs > 0 ? ` (${devList.length}/${maxDevs})` : devList.length > 0 ? ` (${devList.length})` : ""}</span>
              <span class="account-section-meta">${__mainRuntimeContext.escapeHtml(state.localDeviceName || "")}</span>
            </div>
            <div class="account-device-list">
              ${
                aModal.devicesBusy && devList.length === 0
                  ? `<div class="modal-hint">${__mainRuntimeContext.tHtml("正在加载设备列表…")}</div>`
                  : devList.length === 0
                    ? `<div class="modal-hint">${__mainRuntimeContext.tHtml("暂无在线设备记录")}</div>`
                    : devList
                        .map((dev) => {
                          const revoking = aModal.revokingDeviceId === dev.deviceId;
                          return `
                            <div class="account-device-row ${dev.current ? "is-current" : ""}">
                              <div class="account-device-info">
                                <div class="account-device-name-row">
                                  <span class="account-device-name">${__mainRuntimeContext.escapeHtml(dev.deviceName || dev.deviceId)}</span>
                                  <span class="account-device-plat">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.formatDevicePlatformTag(dev.platform))}</span>
                                  ${dev.current ? `<span class="account-device-cur-tag">${__mainRuntimeContext.tHtml("本机")}</span>` : ""}
                                </div>
                                <div class="account-device-time">${__mainRuntimeContext.tHtml("最近活跃：{0}", __mainRuntimeContext.formatLastSeenTime(dev.lastSeenMs) || "-")}</div>
                              </div>
                              ${
                                dev.current
                                  ? ""
                                  : `<button class="mini-btn danger" data-account-revoke-device="${__mainRuntimeContext.escapeHtml(dev.deviceId)}" type="button" ${anyBusy ? "disabled" : ""}>${revoking ? __mainRuntimeContext.tHtml("下线中") : __mainRuntimeContext.tHtml("下线")}</button>`
                              }
                            </div>
                          `;
                        })
                        .join("")
              }
            </div>
          </div>

          ${aModal.hint ? `<div class="update-hint-box">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(aModal.hint))}</div>` : ""}
          ${aModal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(aModal.error))}</div>` : ""}

          <div class="modal-footer">
            <button id="account-logout-btn" class="btn danger" type="button" ${anyBusy ? "disabled" : ""}>${aModal.busy ? __mainRuntimeContext.tHtml("退出中...") : __mainRuntimeContext.tHtml("退出登录")}</button>
            <button id="modal-cancel-btn" class="btn primary" type="button" ${anyBusy ? "disabled" : ""}>${__mainRuntimeContext.tHtml("关闭")}</button>
          </div>
        </div>
      </div>
    `;
  }
  if (__mainRuntimeContext.modal.kind === "media-preview") {
    const mp = __mainRuntimeContext.modal;
    const readyUrl = mp.loadedBlobUrl || (mp.localPath ? __mainRuntimeContext.mediaObjectUrlCache.get(mp.localPath) : "") || mp.url;
    const isPdf =
      (mp.mimeType || "").toLowerCase().includes("pdf") ||
      mp.name.toLowerCase().endsWith(".pdf");
    const previewText = mp.loadedText ?? mp.textPreview ?? "";
    let bodyHtml = "";
    if (isPdf) {
      if (mp.pdfPages && mp.pdfPages.length > 0) {
        const total = mp.pdfPageCount ?? mp.pdfPages.length;
        const pageImgs = mp.pdfPages
          .map(
            (pageUrl, idx) => `
              <div class="media-preview-pdf-page">
                <img class="media-preview-pdf-page-img" src="${__mainRuntimeContext.escapeHtml(pageUrl)}" alt="${__mainRuntimeContext.escapeHtml(mp.name)} #${idx + 1}" />
                <div class="media-preview-pdf-page-num">${idx + 1} / ${total}</div>
              </div>
            `
          )
          .join("");
        const truncHint =
          total > mp.pdfPages.length
            ? `<div class="modal-hint">${__mainRuntimeContext.tHtml("已渲染前 {0} 页（共 {1} 页），完整内容请保存到下载后查看。", mp.pdfPages.length, total)}</div>`
            : "";
        bodyHtml = `<div class="media-preview-pdf-list">${pageImgs}${truncHint}</div>`;
      } else if (mp.loading) {
        bodyHtml = `<div class="modal-hint">${__mainRuntimeContext.tHtml("正在渲染 PDF 预览…")}</div>`;
      } else if (mp.error) {
        bodyHtml = `<div class="update-error-box" role="alert">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(mp.error))}</div>`;
      } else if (previewText) {
        bodyHtml = `<pre class="media-preview-text">${__mainRuntimeContext.escapeHtml(previewText)}</pre>`;
      } else {
        bodyHtml = `<div class="modal-hint">${__mainRuntimeContext.tHtml("无法加载 PDF 预览，可保存到下载目录打开。")}</div>`;
      }
    } else if (mp.loading && !previewText && !readyUrl) {
      bodyHtml = `<div class="modal-hint">${__mainRuntimeContext.tHtml("正在加载预览内容…")}</div>`;
    } else if (mp.error && !previewText) {
      bodyHtml = `<div class="update-error-box" role="alert">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(mp.error))}</div>`;
    } else if (mp.mediaKind === "image") {
      bodyHtml = `<img class="media-preview-img" src="${__mainRuntimeContext.escapeHtml(readyUrl)}" alt="${__mainRuntimeContext.escapeHtml(mp.name)}" />`;
    } else if (mp.mediaKind === "video") {
      bodyHtml = `<video class="media-preview-video" src="${__mainRuntimeContext.escapeHtml(readyUrl)}" controls autoplay></video>`;
    } else if (previewText) {
      bodyHtml = `<pre class="media-preview-text">${__mainRuntimeContext.escapeHtml(previewText)}</pre>`;
    } else {
      bodyHtml = `<div class="modal-hint">${__mainRuntimeContext.tHtml("当前格式暂不支持内置全文预览，可保存到下载目录打开。")}</div>`;
    }
    return `
      <div class="${__mainRuntimeContext.modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card media-preview-modal-card">
          <div class="modal-title">${__mainRuntimeContext.escapeHtml(mp.name)}</div>
          <div class="media-preview-stage">${bodyHtml}</div>
          <div class="modal-footer">
            ${previewText ? `<button id="media-preview-copy-btn" class="btn" type="button">${__mainRuntimeContext.tHtml("复制全文")}</button>` : ""}
            ${
              mp.localPath
                ? `<button class="btn primary" data-media-save-cache="${__mainRuntimeContext.escapeHtml(mp.localPath)}" data-media-save-name="${__mainRuntimeContext.escapeHtml(mp.name)}" type="button">${__mainRuntimeContext.isMobilePlatform(__mainRuntimeContext.snapshot?.platform) && (mp.mediaKind === "image" || mp.mediaKind === "video") ? __mainRuntimeContext.tHtml("保存到相册") : __mainRuntimeContext.tHtml("保存到下载")}</button>`
                : __mainRuntimeContext.isSafeExternalHttpUrl(mp.url) || mp.url.trim().toLowerCase().startsWith("data:")
                  ? `<button class="btn primary" data-media-save-url="${__mainRuntimeContext.escapeHtml(mp.url)}" data-media-save-name="${__mainRuntimeContext.escapeHtml(mp.name)}" data-media-save-mime="${__mainRuntimeContext.escapeHtml(mp.mimeType ?? "")}" type="button">${__mainRuntimeContext.isMobilePlatform(__mainRuntimeContext.snapshot?.platform) && (mp.mediaKind === "image" || mp.mediaKind === "video") ? __mainRuntimeContext.tHtml("保存到相册") : __mainRuntimeContext.tHtml("保存到下载")}</button>`
                  : ""
            }
            ${!mp.localPath && __mainRuntimeContext.isSafeExternalHttpUrl(mp.url) ? `<a class="btn" href="${__mainRuntimeContext.escapeHtml(mp.url)}" target="_blank" rel="noopener noreferrer">${__mainRuntimeContext.tHtml("打开原链接")}</a>` : ""}
            <button id="modal-cancel-btn" class="btn" type="button">${__mainRuntimeContext.tHtml("关闭")}</button>
          </div>
        </div>
      </div>
    `;
  }
  return `
    <div class="${__mainRuntimeContext.modalOverlayClass()}" role="dialog" aria-modal="true">
      <div class="modal-card">
        <div class="modal-title">${__mainRuntimeContext.tHtml("移除「{0}」", __mainRuntimeContext.escapeHtml(__mainRuntimeContext.modal.account.alias))}</div>
        <div class="modal-desc">${__mainRuntimeContext.tHtml("将关闭该视图并彻底清除本机独立浏览资料（Cookie 与存储）。云端账号及历史对话仍由官方保留。")}</div>
        <div class="modal-footer">
          <button id="modal-cancel-btn" class="btn" type="button">${__mainRuntimeContext.tHtml("取消")}</button>
          <button id="modal-confirm-btn" class="btn danger" type="button">${__mainRuntimeContext.tHtml("确认移除")}</button>
        </div>
      </div>
    </div>
  `;
}
