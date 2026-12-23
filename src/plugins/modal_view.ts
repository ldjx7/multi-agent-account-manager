import {
  pluginModeLabel,
  renderPluginPermissionConfirm,
  renderTrustBadge,
} from "./permission_diff";
import type { PluginsModalState, PluginsUiDeps } from "./types";

function requiresFingerprint(
  requirements?: { fingerprintBrowser?: boolean },
  auth?: { requireFingerprintBrowser?: boolean },
  capabilities?: string[]
): boolean {
  return Boolean(
    requirements?.fingerprintBrowser ||
      auth?.requireFingerprintBrowser ||
      (capabilities ?? []).some((c) => c.toLowerCase() === "fingerprint_browser")
  );
}

export function renderPluginsModal(
  pModal: PluginsModalState,
  platform: string,
  deps: PluginsUiDeps
): string {
  const { t, tHtml, tBackend, escapeHtml, modalOverlayClass, isMobilePlatform } = deps;
  const snap = pModal.snapshot;
  const allowUnverified = snap?.allowUnverifiedPlugins ?? true;
  const activeTab = !allowUnverified && pModal.tab === "import" ? "installed" : pModal.tab;
  const installedList = snap?.installed ?? [];
  const installedMap = new Map(installedList.map((p) => [p.id, p]));
  const sourcesList = snap?.sources ?? [];
  const marketList = pModal.market?.plugins ?? [];
  const revokedMap = new Map(
    (pModal.market?.revokedIds ?? []).map((r) => [r.id.toLowerCase(), r])
  );
  const q = pModal.searchQuery.trim().toLowerCase();
  const busyOrLoading = pModal.loading || pModal.busy;

  let bodyHtml = "";
  if (pModal.loading) {
    bodyHtml = `<div class="community-qr-placeholder"><div class="community-spinner"></div><span>${tHtml("正在加载插件列表…")}</span></div>`;
  } else if (pModal.pendingConfirm) {
    bodyHtml = renderPluginPermissionConfirm(
      pModal.pendingConfirm,
      pModal.busy,
      Boolean(snap?.fingerprintBrowserAvailable),
      deps
    );
  } else if (activeTab === "installed") {
    const filtered = q
      ? installedList.filter(
          (p) =>
            p.manifest.name.toLowerCase().includes(q) ||
            p.id.toLowerCase().includes(q) ||
            p.manifest.description.toLowerCase().includes(q)
        )
      : installedList;
    bodyHtml =
      filtered.length === 0
        ? `<div class="modal-hint">${tHtml("暂未安装任何 Agent 插件，可切到「插件市场」浏览或从本地导入。")}</div>`
        : `<div class="plugins-scroll-list">
            ${filtered
              .map((p) => {
                const hostsText = (p.manifest.permissions.allowedHosts ?? []).join(", ");
                const fpRequired = requiresFingerprint(
                  p.manifest.requirements,
                  p.manifest.auth,
                  p.manifest.capabilities
                );
                return `
                  <div class="plugin-card ${p.revoked ? "is-revoked" : ""}">
                    <div class="plugin-card-top">
                      <div>
                        <div class="plugin-card-title-row">
                          <span class="plugin-card-name">${escapeHtml(p.manifest.name)}</span>
                          <span class="plugin-card-ver">v${escapeHtml(p.version)}</span>
                          ${renderTrustBadge(p.trustLevel, tHtml)}
                          <span class="plugin-card-ver">${escapeHtml(pluginModeLabel(p.manifest.mode, t))}</span>
                          ${p.hasProtocolScript ? `<span class="plugin-trust-badge verified">${tHtml("协议沙箱")}</span>` : ""}
                          ${(p.manifest.settingsSchema?.length ?? 0) > 0 ? `<span class="plugin-card-ver">${tHtml("配置项 ×{0}", String(p.manifest.settingsSchema?.length ?? 0))}</span>` : ""}
                          ${fpRequired ? `<span class="plugin-trust-badge verified">${tHtml("指纹浏览器")}</span>` : ""}
                          ${p.revoked ? `<span class="plugin-trust-badge revoked">${tHtml("已吊销下架")}</span>` : ""}
                          ${!p.platformSupported ? `<span class="plugin-trust-badge unverified">${tHtml("当前平台不支持")}</span>` : ""}
                        </div>
                        <div class="plugin-card-desc">${escapeHtml(p.manifest.description || p.manifest.entryUrl)}</div>
                      </div>
                      <div class="plugin-card-actions">
                        ${
                          p.enabled && !p.revoked && p.platformSupported
                            ? `<button class="mini-btn primary" data-plugin-add-account="${escapeHtml(p.providerId)}" type="button" ${busyOrLoading ? "disabled" : ""}>${tHtml("新增账号")}</button>`
                            : ""
                        }
                        ${
                          p.sourceKind === "dev_dir"
                            ? `<button class="mini-btn" data-plugin-reload="${escapeHtml(p.id)}" type="button" ${busyOrLoading ? "disabled" : ""}>${tHtml("热重载")}</button>`
                            : ""
                        }
                        ${
                          !p.revoked
                            ? `<button class="mini-btn ${p.enabled ? "" : "primary"}" data-plugin-toggle="${escapeHtml(p.id)}" data-plugin-next="${p.enabled ? "0" : "1"}" type="button" ${busyOrLoading ? "disabled" : ""}>${p.enabled ? t("停用") : t("启用")}</button>`
                            : ""
                        }
                        <button class="mini-btn danger" data-plugin-uninstall="${escapeHtml(p.id)}" type="button" ${busyOrLoading ? "disabled" : ""}>${tHtml("卸载")}</button>
                      </div>
                    </div>
                    <div class="plugin-card-meta">
                      <span>ID: <code>${escapeHtml(p.id)}</code></span>
                      <span>${tHtml("域名：")}${escapeHtml(hostsText || "-")}</span>
                    </div>
                    ${
                      p.revoked
                        ? `<div class="update-error-box" style="margin:0">${tHtml("已被远程熔断停用：{0}，请立即卸载。", escapeHtml(p.revokeReason || "安全风险"))}</div>`
                        : ""
                    }
                  </div>
                `;
              })
              .join("")}
          </div>`;
  } else if (activeTab === "market") {
    const sourceSelectHtml = allowUnverified
      ? `
        <select id="plugin-market-source-select" class="modal-input" style="max-width:220px" ${busyOrLoading ? "disabled" : ""}>
          <option value="" ${!pModal.selectedSourceUrl ? "selected" : ""}>${tHtml("官方签名市场")}</option>
          ${sourcesList
            .filter((s) => s.enabled)
            .map(
              (s) =>
                `<option value="${escapeHtml(s.url)}" ${pModal.selectedSourceUrl === s.url ? "selected" : ""}>${escapeHtml(s.name)} (${t("第三方")})</option>`
            )
            .join("")}
        </select>
      `
      : "";
    const filteredMarket = q
      ? marketList.filter(
          (m) =>
            m.name.toLowerCase().includes(q) ||
            m.id.toLowerCase().includes(q) ||
            m.description.toLowerCase().includes(q)
        )
      : marketList;
    bodyHtml = `
      <div class="sync-inline-row">
        ${sourceSelectHtml}
        <input id="plugin-market-search" class="modal-input" placeholder="${tHtml("搜索插件名称或 ID...")}" value="${escapeHtml(pModal.searchQuery)}" />
        <button id="plugin-market-refresh-btn" class="btn" type="button" ${busyOrLoading ? "disabled" : ""}>${tHtml("刷新")}</button>
      </div>
      ${
        !pModal.selectedSourceUrl && snap && !snap.officialMarketConfigured
          ? `<div class="modal-hint">${tHtml("当前构建未配置官方市场服务地址，可在「导入与开发」中导入本地插件包或订阅源。")}</div>`
          : filteredMarket.length === 0
            ? `<div class="modal-hint">${tHtml("当前源暂无可安装插件，欢迎向官方插件仓库提交 PR 上架。")}</div>`
            : `<div class="plugins-scroll-list">
                ${filteredMarket
                  .map((item) => {
                    const inst = installedMap.get(item.id);
                    const isRevoked = revokedMap.has(item.id.toLowerCase());
                    const fpRequired = requiresFingerprint(
                      item.requirements,
                      item.auth,
                      item.capabilities
                    );
                    const btnLabel = isRevoked
                      ? t("已下架")
                      : !item.platformSupported
                        ? t("不支持当前平台")
                        : inst
                          ? inst.version === item.version
                            ? t("重新安装")
                            : t("升级至 v{0}", item.version)
                          : t("安装");
                    return `
                      <div class="plugin-card ${isRevoked ? "is-revoked" : ""}">
                        <div class="plugin-card-top">
                          <div>
                            <div class="plugin-card-title-row">
                              <span class="plugin-card-name">${escapeHtml(item.name)}</span>
                              <span class="plugin-card-ver">v${escapeHtml(item.version)}</span>
                              ${renderTrustBadge(item.trustLevel, tHtml)}
                              <span class="plugin-card-ver">${escapeHtml(pluginModeLabel(item.mode, t))}</span>
                              ${fpRequired ? `<span class="plugin-trust-badge verified">${tHtml("指纹浏览器")}</span>` : ""}
                            </div>
                            <div class="plugin-card-desc">${escapeHtml(item.description || item.entryUrl)}</div>
                          </div>
                          <div class="plugin-card-actions">
                            <button class="btn primary" data-plugin-market-install="${escapeHtml(item.id)}" type="button" ${busyOrLoading || !item.platformSupported || isRevoked ? "disabled" : ""}>${escapeHtml(btnLabel)}</button>
                          </div>
                        </div>
                        <div class="plugin-card-meta">
                          <span>${tHtml("作者：")}${escapeHtml(item.author.name || "-")}</span>
                          <span>${tHtml("白名单：")}${escapeHtml((item.permissions.allowedHosts ?? []).join(", "))}</span>
                        </div>
                      </div>
                    `;
                  })
                  .join("")}
              </div>`
      }
    `;
  } else {
    bodyHtml = `
      <div class="skill-editor-box">
        <div style="font-weight:600;font-size:13px">${tHtml("1. 导入本地插件包（.dhpkg / .json）")}</div>
        <div class="sync-inline-row">
          <input id="plugin-import-path" class="modal-input" placeholder="${tHtml("选择或输入本地 .dhpkg / .json 文件路径...")}" value="${escapeHtml(pModal.importPathDraft)}" ${busyOrLoading ? "disabled" : ""} />
          ${!isMobilePlatform(platform) ? `<button id="plugin-pick-file-btn" class="btn" type="button" ${busyOrLoading ? "disabled" : ""}>${tHtml("浏览文件")}</button>` : ""}
          <button id="plugin-import-btn" class="btn primary" type="button" ${busyOrLoading ? "disabled" : ""}>${tHtml("导入")}</button>
        </div>
        ${
          !isMobilePlatform(platform)
            ? `
              <div style="font-weight:600;font-size:13px;margin-top:6px">${tHtml("2. 挂载本地开发目录（热重载调试）")}</div>
              <div class="sync-inline-row">
                <input id="plugin-dev-dir" class="modal-input" placeholder="${tHtml("选择或输入包含 manifest.json 的开发目录...")}" value="${escapeHtml(pModal.devDirDraft)}" ${busyOrLoading ? "disabled" : ""} />
                <button id="plugin-pick-dir-btn" class="btn" type="button" ${busyOrLoading ? "disabled" : ""}>${tHtml("浏览目录")}</button>
                <button id="plugin-dev-mount-btn" class="btn" type="button" ${busyOrLoading ? "disabled" : ""}>${tHtml("挂载目录")}</button>
              </div>
            `
            : ""
        }
        <div style="font-weight:600;font-size:13px;margin-top:6px">${tHtml("3. 订阅第三方插件源（HTTPS index.json，标为未验证）")}</div>
        <div class="sync-inline-row">
          <input id="plugin-source-name" class="modal-input" style="max-width:160px" placeholder="${tHtml("源名称")}" value="${escapeHtml(pModal.sourceNameDraft)}" ${busyOrLoading ? "disabled" : ""} />
          <input id="plugin-source-url" class="modal-input" placeholder="${tHtml("https://.../index.json")}" value="${escapeHtml(pModal.sourceUrlDraft)}" ${busyOrLoading ? "disabled" : ""} />
          <button id="plugin-source-add-btn" class="btn" type="button" ${busyOrLoading ? "disabled" : ""}>${tHtml("添加源")}</button>
        </div>
        ${
          sourcesList.length > 0
            ? `<div class="ext-agent-list" style="margin-top:6px">
                ${sourcesList
                  .map(
                    (s) => `
                  <div class="ext-agent-item">
                    <div class="ext-agent-main">
                      <div class="ext-agent-title"><span>${escapeHtml(s.name)}</span></div>
                      <div class="ext-agent-sub">${escapeHtml(s.url)}</div>
                    </div>
                    <button class="mini-btn danger" data-plugin-source-remove="${escapeHtml(s.id)}" type="button" ${busyOrLoading ? "disabled" : ""}>${tHtml("移除")}</button>
                  </div>`
                  )
                  .join("")}
              </div>`
            : ""
        }
      </div>
    `;
  }

  return `
    <div class="${modalOverlayClass()}" role="dialog" aria-modal="true">
      <div class="modal-card plugins-modal-card">
        <div class="modal-title">🧩 ${tHtml("Agent 插件系统")}</div>
        <div class="modal-desc">${tHtml("通过安装官方精选或社区插件扩展新 AI 平台，内置代理池、账号隔离、群聊与 Pro 画布/网关自动兼容。")}</div>
        <div class="plugins-tabs-bar">
          <button class="lg-topbar-chip ${activeTab === "installed" ? "active" : ""}" data-plugins-tab="installed" type="button">${tHtml("已安装 ({0})", installedList.length)}</button>
          <button class="lg-topbar-chip ${activeTab === "market" ? "active" : ""}" data-plugins-tab="market" type="button">${tHtml("插件市场")}</button>
          ${allowUnverified ? `<button class="lg-topbar-chip ${activeTab === "import" ? "active" : ""}" data-plugins-tab="import" type="button">${tHtml("导入与开发")}</button>` : ""}
        </div>
        ${bodyHtml}
        ${pModal.notice ? `<div class="modal-hint" style="color:#059669">${escapeHtml(pModal.notice)}</div>` : ""}
        ${pModal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${escapeHtml(tBackend(pModal.error))}</div>` : ""}
        <div class="modal-footer">
          <button id="modal-cancel-btn" class="btn primary" type="button" ${pModal.busy ? "disabled" : ""}>${tHtml("关闭")}</button>
        </div>
      </div>
    </div>
  `;
}
