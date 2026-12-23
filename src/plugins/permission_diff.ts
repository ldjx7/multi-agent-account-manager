import type {
  PluginPendingConfirm,
  PluginTrustLevel,
  PluginsUiDeps,
} from "./types";

export function renderTrustBadge(
  trust: PluginTrustLevel,
  tHtml: PluginsUiDeps["tHtml"]
): string {
  if (trust === "official") {
    return `<span class="plugin-trust-badge official">${tHtml("官方签名")}</span>`;
  }
  if (trust === "verified") {
    return `<span class="plugin-trust-badge verified">${tHtml("官方精选")}</span>`;
  }
  return `<span class="plugin-trust-badge unverified">${tHtml("未验证")}</span>`;
}

export function pluginModeLabel(
  mode: string,
  t: PluginsUiDeps["t"]
): string {
  return mode === "protocol"
    ? t("原生协议")
    : mode === "local_bridge"
      ? t("本地桥")
      : t("网页隔离");
}

export function renderPluginPermissionConfirm(
  pc: PluginPendingConfirm,
  busy: boolean,
  fingerprintBrowserAvailable: boolean,
  deps: Pick<PluginsUiDeps, "t" | "tHtml" | "escapeHtml">
): string {
  const { t, tHtml, escapeHtml } = deps;
  const hasPermissionExpansion =
    pc.addedAllowedHosts.length > 0 ||
    pc.addedCookieHosts.length > 0 ||
    pc.addedReadableCookies.length > 0 ||
    pc.addedLocalBridge;

  return `
    <div class="plugin-perm-box">
      <div style="font-weight:600;font-size:14px">${tHtml("权限审查确认：{0}", escapeHtml(pc.name))} <span class="plugin-card-ver">v${escapeHtml(pc.version)}</span> ${renderTrustBadge(pc.trustLevel, tHtml)}</div>
      ${
        pc.alreadyInstalledVersion
          ? `<div class="modal-hint">${tHtml("当前已安装 v{0}，将覆盖更新至 v{1}。", escapeHtml(pc.alreadyInstalledVersion), escapeHtml(pc.version))}</div>`
          : ""
      }
      ${
        hasPermissionExpansion
          ? `<div class="update-error-box" style="margin:2px 0">
              <strong>${tHtml("检测到新增权限申请，请仔细核对后再确认：")}</strong>
              ${pc.addedAllowedHosts.length > 0 ? `<div>${tHtml("新增访问域名：")}${pc.addedAllowedHosts.map((h) => `<code>${escapeHtml(h)}</code>`).join(", ")}</div>` : ""}
              ${pc.addedCookieHosts.length > 0 ? `<div>${tHtml("新增 Cookie 域名：")}${pc.addedCookieHosts.map((h) => `<code>${escapeHtml(h)}</code>`).join(", ")}</div>` : ""}
              ${pc.addedReadableCookies.length > 0 ? `<div>${tHtml("新增敏感 Cookie 读取：")}${pc.addedReadableCookies.map((c) => `<code>${escapeHtml(c)}</code>`).join(", ")}</div>` : ""}
              ${pc.addedLocalBridge ? `<div>${tHtml("新增权限：请求本机回环协议桥 (127.0.0.1 / localhost)")}</div>` : ""}
            </div>`
          : ""
      }
      <div>${tHtml("模式：{0}。安装前请核对以下域名与数据权限：", escapeHtml(pluginModeLabel(pc.mode, t)))}</div>
      <div><strong>${tHtml("允许访问域名 (allowedHosts)：")}</strong></div>
      <div class="plugin-perm-hosts">
        ${pc.allowedHosts.map((h) => `<span class="plugin-perm-host-chip">${escapeHtml(h)}</span>`).join("")}
      </div>
      ${
        pc.cookieHosts.length > 0
          ? `<div><strong>${tHtml("自动附带隔离 Cookie 域名 (cookieHosts)：")}</strong></div>
             <div class="plugin-perm-hosts">${pc.cookieHosts.map((h) => `<span class="plugin-perm-host-chip">${escapeHtml(h)}</span>`).join("")}</div>`
          : `<div class="modal-hint">${tHtml("该插件不自动携带账号 Cookie，且无法读取全量 Cookie。")}</div>`
      }
      ${
        pc.readableCookieNames.length > 0
          ? `<div><strong>${tHtml("请求读取特定 Cookie（仅在需要 CSRF Header 时勾选）：")}</strong></div>
             <div style="display:flex;flex-wrap:wrap;gap:10px">
               ${pc.readableCookieNames
                 .map(
                   (ck) => `
                 <label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer">
                   <input type="checkbox" data-plugin-grant-cookie="${escapeHtml(ck)}" ${pc.grantedCookies.includes(ck) ? "checked" : ""} ${busy ? "disabled" : ""} />
                   <code>${escapeHtml(ck)}</code>
                 </label>`
                 )
                 .join("")}
             </div>`
          : ""
      }
      ${
        pc.allowLocalBridge
          ? `<label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer">
               <input type="checkbox" id="plugin-grant-bridge-chk" ${pc.grantedLocalBridge ? "checked" : ""} ${busy ? "disabled" : ""} />
               <span>${tHtml("允许该插件请求本机回环协议桥（127.0.0.1 / localhost）")}</span>
             </label>`
          : ""
      }
      ${
        pc.prefersFingerprintBrowser
          ? `<div class="modal-hint">${
              fingerprintBrowserAvailable
                ? tHtml("该插件声明支持指纹浏览器隔离：安装后可在插件账号中一键以指纹容器打开并同步 Cookie。")
                : tHtml("该插件声明推荐使用指纹浏览器隔离：当前未就绪时将自动使用标准隔离模式或手动导入 Cookie。")
            }</div>`
          : ""
      }
      ${
        pc.hasProtocolScript
          ? `<div class="modal-hint">${tHtml("该插件包含 protocol.js 协议编解码沙箱脚本：仅执行纯数据编解码，无网络直连、无文件访问、无法读取未授权 Cookie。")}</div>`
          : ""
      }
      ${
        (pc.settingsFieldCount ?? 0) > 0
          ? `<div class="modal-hint">${tHtml("该插件声明了 {0} 个账号级自定义配置项，将在账号创建/设置弹窗中由宿主自动渲染。", String(pc.settingsFieldCount))}</div>`
          : ""
      }
      ${
        pc.trustLevel === "unverified"
          ? `<div class="modal-hint" style="color:#b45309">${tHtml("未验证来源插件未经过官方签名审查，请仅安装来自可信作者的插件包。")}</div>`
          : ""
      }
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:4px">
        <button id="plugin-confirm-cancel-btn" class="btn" type="button" ${busy ? "disabled" : ""}>${tHtml("返回")}</button>
        <button id="plugin-confirm-install-btn" class="btn primary" type="button" ${busy ? "disabled" : ""}>${busy ? t("安装中...") : t("确认授权并安装")}</button>
      </div>
    </div>
  `;
}
