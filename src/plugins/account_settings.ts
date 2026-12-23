import type { PluginSettingField, ProviderInfo } from "../types";
import type { PluginsUiDeps } from "./types";

export interface PluginAccountSettingsRenderInput {
  targetProvider: ProviderInfo | undefined;
  saving: boolean;
  loading: boolean;
  values: Record<string, string>;
  secretConfigured: string[];
  clearSecrets: string[];
}

export function renderPluginAccountSettingsSection(
  input: PluginAccountSettingsRenderInput,
  deps: Pick<PluginsUiDeps, "t" | "tHtml" | "escapeHtml">
): string {
  const { targetProvider, saving, loading, values, secretConfigured, clearSecrets } = input;
  const schema: PluginSettingField[] = targetProvider?.pluginSettingsSchema ?? [];
  if (!targetProvider?.isPlugin || schema.length === 0) return "";
  const { t, tHtml, escapeHtml } = deps;
  const secretSet = new Set(secretConfigured);
  const clearSet = new Set(clearSecrets);

  return `
    <div class="cookie-import-section">
      <div class="modal-desc" style="margin-bottom:6px">${tHtml("插件专属配置")}${loading ? ` (${tHtml("加载中...")})` : ""}</div>
      <div style="display:flex;flex-direction:column;gap:8px">
        ${schema
          .map((field) => {
            const rawVal = values[field.key] ?? field.defaultValue ?? "";
            const fieldType = (field.type || "text").toLowerCase();
            const reqMark = field.required ? ` <span style="color:#dc2626">*</span>` : "";
            const descHtml = field.description
              ? `<div class="modal-hint" style="margin:2px 0 0">${escapeHtml(field.description)}</div>`
              : "";
            if (fieldType === "boolean") {
              const checked = ["true", "1", "yes"].includes(rawVal.trim().toLowerCase());
              return `
                <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:12.5px">
                  <input type="checkbox" data-plugin-setting-key="${escapeHtml(field.key)}" data-plugin-setting-type="boolean" ${checked ? "checked" : ""} ${saving ? "disabled" : ""} />
                  <span>${escapeHtml(field.label)}${reqMark}</span>
                </label>
                ${descHtml}
              `;
            }
            if (fieldType === "select") {
              const opts = field.options ?? [];
              return `
                <div>
                  <label class="modal-desc" style="font-size:12px;margin-bottom:3px">${escapeHtml(field.label)}${reqMark}</label>
                  <select class="modal-input" data-plugin-setting-key="${escapeHtml(field.key)}" data-plugin-setting-type="select" ${saving ? "disabled" : ""}>
                    ${!field.required ? `<option value="" ${rawVal === "" ? "selected" : ""}>${tHtml("默认")}</option>` : ""}
                    ${opts
                      .map(
                        (opt) =>
                          `<option value="${escapeHtml(opt.value)}" ${rawVal === opt.value ? "selected" : ""}>${escapeHtml(opt.label || opt.value)}</option>`
                      )
                      .join("")}
                  </select>
                  ${descHtml}
                </div>
              `;
            }
            if (fieldType === "secret") {
              const isConfigured = secretSet.has(field.key) && !clearSet.has(field.key);
              return `
                <div>
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:3px">
                    <label class="modal-desc" style="font-size:12px;margin:0">${escapeHtml(field.label)}${reqMark}${isConfigured ? ` <span class="plugin-trust-badge verified">${tHtml("已配置")}</span>` : ""}</label>
                    ${
                      isConfigured
                        ? `<label style="display:inline-flex;align-items:center;gap:4px;font-size:11.5px;cursor:pointer"><input type="checkbox" data-plugin-setting-clear="${escapeHtml(field.key)}" ${clearSet.has(field.key) ? "checked" : ""} ${saving ? "disabled" : ""} /><span>${tHtml("清空已存密钥")}</span></label>`
                        : ""
                    }
                  </div>
                  <input type="password" class="modal-input" data-plugin-setting-key="${escapeHtml(field.key)}" data-plugin-setting-type="secret" value="${escapeHtml(rawVal)}" placeholder="${escapeHtml(isConfigured ? t("已保存，留空保持不变") : field.placeholder || "")}" ${saving ? "disabled" : ""} />
                  ${descHtml}
                </div>
              `;
            }
            return `
              <div>
                <label class="modal-desc" style="font-size:12px;margin-bottom:3px">${escapeHtml(field.label)}${reqMark}</label>
                <input type="${fieldType === "number" ? "number" : "text"}" class="modal-input" data-plugin-setting-key="${escapeHtml(field.key)}" data-plugin-setting-type="${escapeHtml(fieldType)}" value="${escapeHtml(rawVal)}" placeholder="${escapeHtml(field.placeholder || "")}" ${saving ? "disabled" : ""} />
                ${descHtml}
              </div>
            `;
          })
          .join("")}
      </div>
    </div>
  `;
}

export function renderPluginFingerprintSection(
  accProvider: ProviderInfo | undefined,
  saving: boolean,
  deps: Pick<PluginsUiDeps, "tHtml">
): string {
  if (
    !accProvider?.isPlugin ||
    accProvider.pluginAuthType === "api_key" ||
    accProvider.pluginAuthType === "none"
  ) {
    return "";
  }
  const { tHtml } = deps;
  return `
    <div class="cookie-import-section">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
        <span class="modal-desc" style="margin:0">${tHtml("指纹浏览器隔离")}${accProvider.prefersFingerprintBrowser ? ` <span class="plugin-trust-badge verified">${tHtml("插件推荐")}</span>` : ""}</span>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button id="modal-plugin-fp-open-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${tHtml("指纹浏览器打开")}</button>
          <button id="modal-plugin-fp-sync-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${tHtml("同步指纹 Cookie")}</button>
        </div>
      </div>
      <div class="modal-hint">${tHtml("由指纹浏览器以独立容器打开该插件账号并沿用上方代理与时区；登录后点击「同步指纹 Cookie」回填。")}</div>
    </div>
  `;
}
