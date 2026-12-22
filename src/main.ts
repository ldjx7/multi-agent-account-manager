/// <reference types="vite/client" />
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { escapeHtml, getLanguage, setLanguage, t, tBackend, tHtml } from "./i18n";

function localizeProviderName(prov: Pick<ProviderInfo, "name"> | null | undefined): string {
  const raw = prov?.name ?? "";
  return raw ? t(raw) : "";
}

function localizeProviderShortName(prov: Pick<ProviderInfo, "shortName"> | null | undefined): string {
  const raw = prov?.shortName ?? "";
  return raw ? t(raw) : "";
}

function localizeAccountAlias(alias: string | null | undefined): string {
  const clean = (alias ?? "").trim();
  return clean === "已登录账号" ? t("已登录账号") : (alias ?? "");
}

function trackFeature(feature: string): void {
  const clean = feature.trim().toLowerCase().replace(/[^a-z0-9._-]/g, "_").slice(0, 64);
  if (!clean) return;
  void invoke("record_telemetry_feature", { feature: clean }).catch(() => {});
}

function logClientDiagnostic(level: "INFO" | "WARN" | "ERROR", category: string, message: string): void {
  const trimmed = String(message ?? "").trim().slice(0, 500);
  if (!trimmed) return;
  void invoke("record_client_diagnostic_log", {
    level,
    category,
    message: trimmed,
  }).catch(() => {});
}

if (typeof window !== "undefined") {
  window.addEventListener("error", (ev) => {
    const msg = ev?.error instanceof Error
      ? `${ev.error.name}: ${ev.error.message}`
      : String(ev?.message || "window error");
    const loc = ev?.filename ? ` (${ev.filename}:${ev.lineno ?? 0})` : "";
    logClientDiagnostic("ERROR", "frontend", `${msg}${loc}`);
  });
  window.addEventListener("unhandledrejection", (ev) => {
    const reason = ev?.reason;
    const msg = reason instanceof Error
      ? `${reason.name}: ${reason.message}`
      : String(reason ?? "unhandled rejection");
    logClientDiagnostic("ERROR", "frontend", `unhandledrejection: ${msg}`);
  });
}
import "./styles.css";
import {
  attachLiquidLens,
  animateModalMorphClose,
  animateModalMorphOpen,
  ensureGooFilter,
  isLiquidPerfMode,
} from "./liquid_glass";
import {
  closeActiveExtensionModal,
  collectExtensionPreservedInputIds,
  findDesktopExtensionTab,
  getDesktopExtensions,
  getDesktopExtensionTabs,
  hasActiveExtensionModal,
  hasProExtensions,
  type DesktopExtensionContext,
  type DesktopExtensionTab,
  type ExtensionUnreadTarget,
} from "./extensions";
import type {
  AccountKey,
  AccountRecord,
  AiReplyNotificationPayload,
  AppearanceConfig,
  AppearanceDensity,
  BrowserBridgeStatus,
  CachedMediaPayload,
  ComputerUseApprovalMode,
  DesktopControlProgressPayload,
  DesktopPermissionStatus,
  DesktopQueueStatus,
  DiagnosticPreview,
  DiagnosticSubmitResult,
  DirectUploadAttachment,
  DownloadNoticeEvent,
  ExternalAgentKind,
  ExternalAgentRecord,
  ExportSyncBundleResponse,
  GroupAutomationConfig,
  GroupChatMessage,
  GroupChatRecord,
  GroupMemberRole,
  GroupRelayTemplateStep,
  GroupSharedSkill,
  GroupTaskCardStatus,
  GroupWorkflowMode,
  ImChannelConfig,
  ImChannelKind,
  ImChannelReplyMode,
  ImChannelRuntimeStatus,
  ImChannelSaveResponse,
  ImChannelTargetKind,
  ImWechatQrPollResult,
  ImWechatQrStartResult,
  InstallUpdateOutcome,
  CloudSyncConfigQrResult,
  CloudSyncProvider,
  LanSyncShareInfo,
  ManagerSnapshot,
  NotificationClickTarget,
  LocalMcpStatus,
  LocalGatewayPoolTestResult,
  LocalGatewayStatus,
  GatewayRoutingStrategy,
  McpToolTestResult,
  McpTransportKind,
  ProLicenseStatusSnapshot,
  ProviderId,
  ProviderInfo,
  ProxyPool,
  ProxyTestResult,
  QuotaDetail,
  SelfHostedDeviceInfo,
  SiteAdaptersSnapshot,
  SubscriptionNode,
  SyncImportSummary,
  ThemeMode,
  UpdateCheckResult,
  UpdateProgressEvent,
} from "./types";
import { parseBatchCookieItems, type BatchCookieItemDraft } from "./batch_cookie_parser";
import { sameAccountKey } from "./account_key";
import {
  extractComposerAtMentions,
  formatDisambiguatedMentionLabel,
  isAsciiWordChar,
  memberProviderTag,
} from "./group_chat/mentions";
import { formatMessageTextForCopy, renderMessageTextWithMentions } from "./group_chat/markdown";
import { renderModal } from "./modal_renderer";
import { bindEvents } from "./event_bindings";
import { renderGroupRightStage, renderDesktopDetailDrawer, renderDirectChatShell, renderGroupMessagesHtml, renderMobileMessagesTab, renderDesktopChatsTab, renderMobileMeTab, renderAccountRowHtml, renderMobileContactsTab, renderRightStage, renderDesktopStageArea } from "./render_sections";

export type BatchImportAccountsUiResult = {
  total: number;
  succeeded: number;
  failed: number;
  results: Array<{
    index: number;
    alias: string;
    ok: boolean;
    uuid?: string;
    error?: string;
  }>;
};
type AccountDraft = {
  draft: string;
  proxyDraft: string;
  proxyViaRelayDraft?: boolean;
  proxyPoolIdDraft: string;
  proxyPoolNodeIdDraft: string;
  timezoneDraft: string;
  cookieDraft?: string;
  cookieImporting?: boolean;
  batchMode?: boolean;
  batchTextDraft?: string;
  batchFiles?: BatchCookieItemDraft[];
  batchResult?: BatchImportAccountsUiResult | null;
  error?: string;
  saving?: boolean;
  proxyTesting?: boolean;
  proxyRotating?: boolean;
  proxyTestResult?: ProxyTestResult | null;
  confirmClear?: boolean;
  lightweightChat?: boolean;
};

const TIMEZONE_PRESETS: Array<{ label: string; value: string }> = [
  { label: "跟随系统", value: "" },
  { label: "纽约", value: "America/New_York" },
  { label: "洛杉矶", value: "America/Los_Angeles" },
  { label: "伦敦", value: "Europe/London" },
  { label: "东京", value: "Asia/Tokyo" },
  { label: "新加坡", value: "Asia/Singapore" },
  { label: "上海", value: "Asia/Shanghai" },
  { label: "UTC", value: "UTC" },
];

export type ProxyPoolNodeTestResult = {
  nodeId?: string;
  proxy: string;
  ok: boolean;
  latencyMs: number;
  message: string;
};

export type ProxyPoolSubLatency = {
  ok: boolean;
  latencyMs: number;
  message: string;
};

type AccountProxyHealthResult = {
  providerId: ProviderId;
  uuid: string;
  configured: boolean;
  ok: boolean;
  latencyMs: number | null;
  message: string;
  routeLabel?: string;
};

const proxyHealthMap = new Map<string, AccountProxyHealthResult>();
let proxyHealthInFlight = false;

function proxyHealthKey(providerId: ProviderId, uuid: string): string {
  return `${providerId}:${uuid}`;
}

function resolvePoolNodeDisplayName(pool: ProxyPool, nodeId: string | null | undefined): string | null {
  const clean = (nodeId ?? "").trim();
  if (!clean) return null;
  if (clean.startsWith("manual:")) {
    return clean.slice("manual:".length);
  }
  const found = (pool.subscriptionNodes ?? []).find((n) => n.enabled && n.id === clean);
  return found ? found.name : null;
}

function resolveAccountPoolSummary(
  snapshot: ManagerSnapshot,
  acc: AccountRecord
): { poolName: string; pinnedNodeName: string | null } | null {
  if (!acc.proxyPoolId) return null;
  const pool = (snapshot.proxyPools ?? []).find((pl) => pl.id === acc.proxyPoolId);
  if (!pool) return null;
  return {
    poolName: pool.name,
    pinnedNodeName: resolvePoolNodeDisplayName(pool, acc.proxyPoolNodeId),
  };
}

function resolveProxyPoolTestProviderId(
  selected: AccountKey[],
  fallback: ProviderId,
  isSubTab: boolean,
  providers: ProviderInfo[]
): ProviderId {
  if (selected.length > 0) {
    const overseas = selected.find((a) => a.providerId !== "xiaodou");
    return overseas ? overseas.providerId : selected[0].providerId;
  }
  if (isSubTab && fallback === "xiaodou") {
    const overseasProvider = providers.find((p) => p.id !== "xiaodou");
    return overseasProvider ? overseasProvider.id : fallback;
  }
  return fallback;
}

async function refreshProxyHealth(providerId: ProviderId): Promise<void> {
  if (proxyHealthInFlight) return;
  proxyHealthInFlight = true;
  try {
    const list = await invoke<AccountProxyHealthResult[]>("check_accounts_proxy_health", {
      providerId,
    });
    for (const item of list) {
      proxyHealthMap.set(proxyHealthKey(item.providerId, item.uuid), item);
    }
    if (modal.kind === "none") {
      rerenderPreservingScroll();
    }
  } catch {
  } finally {
    proxyHealthInFlight = false;
  }
}

const ICON_PROXY_STATUS = `<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="6"/><path d="M2.3 8h11.4"/><path d="M8 2a8.6 8.6 0 0 1 2.4 6A8.6 8.6 0 0 1 8 14a8.6 8.6 0 0 1-2.4-6A8.6 8.6 0 0 1 8 2z"/></svg>`;

export type SettingsTab = "general" | "appearance" | "automation" | "broadcast" | "notifications" | "integrations" | "network";

const BROADCAST_PROMPT_STORAGE_KEY = "diehao_broadcast_prompt";
const BROADCAST_CHANNEL_STORAGE_KEY = "diehao_broadcast_channel";
const BROADCAST_DEFAULT_PROMPT = "你好";
const BROADCAST_PROTOCOL_PROVIDERS: readonly ProviderId[] = ["muse", "hark", "cue", "xiaodou", "dot", "gemini"];

export type ModalMode =
  | { kind: "none" }
  | ({ kind: "add"; providerId: ProviderId } & AccountDraft)
  | ({ kind: "rename"; account: AccountRecord } & AccountDraft)
  | { kind: "remove"; account: AccountRecord }
  | {
      kind: "proxy-pool";
      poolId: string | null;
      createOnly?: boolean;
      nameDraft: string;
      proxiesDraft: string;
      timezoneDraft: string;
      bypassTunDraft: boolean;
      dynamicRotatingDraft: boolean;
      selectedAccounts: AccountKey[];
      sourceTab: "sub" | "manual";
      subUrlDraft: string;
      subFilterDraft: string;
      subNodes: SubscriptionNode[];
      subFetching?: boolean;
      subError?: string;
      subTestMap?: Record<string, ProxyPoolSubLatency>;
      testTargetProviderId?: string;
      testing?: boolean;
      testResults?: ProxyPoolNodeTestResult[];
      saving?: boolean;
      error?: string;
      relayEnabledDraft: boolean;
      relayPoolIdDraft: string;
      relayNodeIdDraft: string;
      relayManualUrlDraft: string;
      relayBypassTunDraft: boolean;
      relayEnableIpv6Draft: boolean;
      relaySaving?: boolean;
      relayError?: string;
      relaySavedMsg?: string;
    }
  | {
      kind: "group";
      group?: GroupChatRecord;
      nameDraft: string;
      selectedMembers: AccountKey[];
      error?: string;
      saving?: boolean;
    }
  | {
      kind: "group-knowledge";
      group: GroupChatRecord;
      tab: "context" | "skills" | "roles" | "templates" | "automation" | "adapters";
      contextDraft: string;
      skillsDraft: GroupSharedSkill[];
      rolesDraft: GroupMemberRole[];
      skillNameDraft: string;
      skillDescDraft: string;
      skillContentDraft: string;
      editingSkillId: string | null;
      editingTemplateId: string | null;
      tplNameDraft: string;
      tplDescDraft: string;
      tplStepsDraft: GroupRelayTemplateStep[];
      autoDraft: GroupAutomationConfig;
      adaptersSnap?: SiteAdaptersSnapshot | null;
      adaptersJsonDraft: string;
      adaptersLoaded?: boolean;
      error?: string;
      saving?: boolean;
    }
  | {
      kind: "brain";
      tab: "model" | "computer" | "mcp" | "gateway";
      nameDraft: string;
      baseUrlDraft: string;
      apiKeyDraft: string;
      modelDraft: string;
      providerPresetDraft: string;
      supportsVisionDraft: boolean;
      fetchedModels: string[];
      fetchingModels?: boolean;
      cuEnabledDraft: boolean;
      cuApprovalModeDraft: ComputerUseApprovalMode;
      cuMaxStepsDraft: number;
      cuBlocklistDraft: string;
      cuAllowRemoteControlDraft: boolean;
      cuSerializeShellFileDraft: boolean;
      cuQueueStatus?: DesktopQueueStatus | null;
      localBrainIdDraft: string;
      localBrainKeysDraft: string[];
      cuPerms?: DesktopPermissionStatus | null;
      localMcpEnabledDraft: boolean;
      localMcpPortDraft: number;
      localMcpStatus?: LocalMcpStatus | null;
      mcpNameDraft: string;
      mcpTransportDraft: McpTransportKind;
      mcpCommandDraft: string;
      mcpArgsDraft: string;
      mcpUrlDraft: string;
      mcpTokenDraft: string;
      mcpTestingId?: string | null;
      mcpTestResults: Record<string, McpToolTestResult>;
      gwEnabledDraft: boolean;
      gwPortDraft: number;
      gwAllowLanDraft: boolean;
      gwShowKey?: boolean;
      gwStatus?: LocalGatewayStatus | null;
      gwEditingPoolId?: string | null;
      gwPoolNameDraft: string;
      gwPoolAliasDraft: string;
      gwPoolStrategyDraft: GatewayRoutingStrategy;
      gwPoolKeysDraft: string[];
      gwPoolTestingId?: string | null;
      gwPoolTestResults: Record<string, LocalGatewayPoolTestResult>;
      error?: string;
      saving?: boolean;
    }
  | {
      kind: "external-agents";
      editingId: string | null;
      formKind: ExternalAgentKind;
      nameDraft: string;
      baseUrlDraft: string;
      apiKeyDraft: string;
      modelDraft: string;
      commandDraft: string;
      argsDraft: string;
      workdirDraft: string;
      providerPresetDraft: string;
      supportsVisionDraft: boolean;
      enableComputerUseDraft: boolean;
      fetchedModels: string[];
      fetchingModels?: boolean;
      error?: string;
      saving?: boolean;
    }
  | {
      kind: "chat-filter-config";
      orderDraft: string[];
      hiddenDraft: string[];
    }
  | { kind: "delete-group"; group: GroupChatRecord }
  | { kind: "notes-mobile"; query: string }
  | {
      kind: "note-editor";
      noteId: string | null;
      titleDraft: string;
      contentDraft: string;
      tagsDraft: string;
      pinnedDraft: boolean;
      sourceLabelDraft: string | null;
      previewMode: boolean;
      error?: string;
      saving?: boolean;
    }
  | {
      kind: "note-picker";
      target: "direct" | "group";
      query: string;
    }
  | {
      kind: "settings";
      tab: SettingsTab;
      minimizeToTray: boolean;
      preventSleep: boolean;
      telemetryEnabled: boolean;
      diagSummary: string;
      diagPreview?: DiagnosticPreview | null;
      diagBusy?: boolean;
      diagResult?: DiagnosticSubmitResult | null;
      diagError?: string | null;
      globalShortcut: string;
      autoApprove: boolean;
      isolateSameProxyKeepAlive: boolean;
      maxWarmDesktopViews: number;
      idleReclaimMins: number;
      silentSyncIntervalMins: number;
      enableProtocolTransport: boolean;
      uiZoomPercent: number;
      downloadDirectory: string;
      pickingDownloadDirectory?: boolean;
      replyNotificationEnabled: boolean;
      replySoundEnabled: boolean;
      replySoundPreset: string;
      replySoundVolume: number;
      replySoundCustomName: string | null;
      replySoundCustomDataUrl: string | null;
      clearReplySoundCustom: boolean;
      notifyOnlyWhenBackground: boolean;
      bridgeEnabled: boolean;
      bridgePort: number;
      bridgeMaxSteps: number;
      bridgeRequireApproval: boolean;
      bridgeStatus?: BrowserBridgeStatus | null;
      bridgeSaving?: boolean;
      bridgeMessage?: string | null;
      imStatuses?: ImChannelRuntimeStatus[];
      imEditing?: ImChannelConfig | null;
      imSaving?: boolean;
      imMessage?: string | null;
      imWechatQr?: ImWechatQrStartResult | null;
      imWechatQrStatus?: string | null;
      imWechatQrPolling?: boolean;
      translationEngine: string;
      translationTargetLang: string;
      translationSecondaryLang: string;
      translationMuseUuids: string[];
      broadcastChannel: string;
      broadcastPrompt: string;
      broadcastSending?: boolean;
      broadcastProgress?: { total: number; done: number; succeeded: number; failed: number; errors: string[] } | null;
      error?: string;
      saving?: boolean;
    }
  | {
      kind: "sync";
      tab: "lan" | "webdav" | "file";
      includeProxy: boolean;
      includeFullConfig: boolean;
      selectedAccountKeys: string[];
      accountPickerExpanded: boolean;
      relayEnabled: boolean;
      relayUrlDraft: string;
      lanSharePassDraft: string;
      lanShareInfo?: LanSyncShareInfo | null;
      lanShareBusy?: boolean;
      lanPullAddrDraft: string;
      lanPullPassDraft: string;
      lanPullBusy?: boolean;
      lanScanBusy?: boolean;
      cloudMode: "official" | "self_hosted" | "webdav";
      cloudProvider: CloudSyncProvider;
      cloudDraftsByProvider?: Partial<
        Record<
          "official" | CloudSyncProvider,
          {
            url: string;
            username: string;
            password: string;
            filename: string;
            authHeaderName: string;
            authToken: string;
            gistId: string;
            slotId: string;
          }
        >
      >;
      webdavUrlDraft: string;
      webdavUserDraft: string;
      webdavPassDraft: string;
      webdavFilenameDraft: string;
      cloudAuthHeaderDraft: string;
      cloudAuthTokenDraft: string;
      cloudGistIdDraft: string;
      cloudSlotIdDraft: string;
      webdavSyncPassDraft: string;
      webdavAutoEnabled: boolean;
      webdavAutoPullStartup: boolean;
      cloudAutoPushOnAuth: boolean;
      cloudAutoPullOnResume: boolean;
      webdavAutoIntervalMins: number;
      webdavAutoIncludeProxy: boolean;
      webdavAutoIncludeFullConfig: boolean;
      selfHostedAuthMode: "login" | "register";
      selfHostedPassDraft: string;
      selfHostedInviteDraft: string;
      selfHostedRealtimeEnabled: boolean;
      selfHostedAuthBusy?: boolean;
      selfHostedPullEventsBusy?: boolean;
      selfHostedDevicesBusy?: boolean;
      selfHostedDevicesOpen?: boolean;
      selfHostedDevices?: SelfHostedDeviceInfo[] | null;
      selfHostedRevokingId?: string | null;
      selfHostedLogoutBusy?: boolean;
      webdavTestBusy?: boolean;
      webdavPushBusy?: boolean;
      webdavPullBusy?: boolean;
      webdavAutoSaving?: boolean;
      cloudConfigQr?: CloudSyncConfigQrResult | null;
      cloudConfigQrBusy?: boolean;
      cloudConfigImportDraft: string;
      cloudConfigImportBusy?: boolean;
      webdavHint?: string;
      fileExportPassDraft: string;
      fileExportResult?: ExportSyncBundleResponse | null;
      fileExportBusy?: boolean;
      fileImportJsonDraft: string;
      fileImportFileName?: string;
      fileImportPassDraft: string;
      fileImportBusy?: boolean;
      importSummary?: SyncImportSummary | null;
      copyHint?: string;
      error?: string;
    }
  | { kind: "update" }
  | { kind: "cue-auth"; providerId?: ProviderId; uuid: string }
  | {
      kind: "custom-provider";
      nameDraft: string;
      shortNameDraft: string;
      entryUrlDraft: string;
      allowedHostsDraft: string;
      saving?: boolean;
      error?: string;
    }
  | {
      kind: "prompt-templates";
      editingId: string | null;
      shortcutDraft: string;
      titleDraft: string;
      contentDraft: string;
      saving?: boolean;
      error?: string;
    }
  | {
      kind: "dashboard";
      providerFilter: string;
      statusFilter: "all" | "alerts" | "available";
      refreshingAll?: boolean;
    }
  | {
      kind: "media-preview";
      mediaKind: "image" | "video" | "audio" | "document" | "file";
      url: string;
      localPath?: string | null;
      mimeType?: string | null;
      name: string;
      textPreview?: string | null;
      sizeBytes?: number | null;
      loading?: boolean;
      loadedText?: string | null;
      loadedBlobUrl?: string | null;
      pdfPages?: string[] | null;
      pdfPageCount?: number | null;
      error?: string | null;
    }
  | {
      kind: "command-palette";
      query: string;
    }
  | {
      kind: "account";
      authTab: "login" | "register";
      username: string;
      password: string;
      confirmPassword: string;
      inviteCode: string;
      serverUrl: string;
      showAdvancedServer: boolean;
      proCode: string;
      busy: boolean;
      proBusy: boolean;
      devicesBusy: boolean;
      revokingDeviceId: string | null;
      devices: SelfHostedDeviceInfo[] | null;
      maxDevices: number;
      error?: string;
      hint?: string;
    };

const groupApprovalInputDrafts: Record<string, string> = {};
const mediaObjectUrlCache = new Map<string, string>();
const mediaLoadingPromises = new Map<string, Promise<CachedMediaPayload>>();
const mediaImageDimensions = new Map<string, { width: number; height: number }>();
const mediaVideoDimensions = new Map<string, { width: number; height: number }>();
const pdfPreviewPagesCache = new Map<string, { pageCount: number; pages: string[] }>();
const pdfPreviewLoadingPromises = new Map<string, Promise<{ pageCount: number; pages: string[] }>>();

function isSafeExternalHttpUrl(raw: string): boolean {
  return /^https?:\/\//i.test(raw.trim());
}

function base64ToUint8Array(dataBase64: string): Uint8Array {
  const binStr = atob(dataBase64);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i += 1) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return bytes;
}

async function renderPdfPagesFromBytes(
  cacheKey: string,
  bytes: Uint8Array
): Promise<{ pageCount: number; pages: string[] }> {
  const cached = pdfPreviewPagesCache.get(cacheKey);
  if (cached) {
    setPdfPreviewCached(cacheKey, cached);
    return cached;
  }
  const inflight = pdfPreviewLoadingPromises.get(cacheKey);
  if (inflight) return inflight;
  const taskPromise = (async () => {
    const { renderPdfPages } = await import("./pdf_preview");
    const result = await renderPdfPages(bytes);
    setPdfPreviewCached(cacheKey, result);
    return result;
  })().finally(() => {
    pdfPreviewLoadingPromises.delete(cacheKey);
  });
  pdfPreviewLoadingPromises.set(cacheKey, taskPromise);
  return taskPromise;
}

async function extractPdfTextFromBytes(bytes: Uint8Array): Promise<string> {
  try {
    const { extractPdfText } = await import("./pdf_preview");
    return await extractPdfText(bytes);
  } catch {
    return "";
  }
}
async function extractPdfTextFromBase64(dataBase64: string): Promise<string> {
  if (!dataBase64.trim()) return "";
  return extractPdfTextFromBytes(base64ToUint8Array(dataBase64));
}

async function renderPdfPagesFromBase64(
  cacheKey: string,
  dataBase64: string
): Promise<{ pageCount: number; pages: string[] }> {
  const cached = pdfPreviewPagesCache.get(cacheKey);
  if (cached) return cached;
  return renderPdfPagesFromBytes(cacheKey, base64ToUint8Array(dataBase64));
}

async function renderPdfPagesFromUrl(
  url: string
): Promise<{ pageCount: number; pages: string[] }> {
  const cached = pdfPreviewPagesCache.get(url);
  if (cached) return cached;
  if (url.startsWith("data:")) {
    const commaIdx = url.indexOf(",");
    if (commaIdx > 0 && url.slice(0, commaIdx).includes(";base64")) {
      return renderPdfPagesFromBase64(url, url.slice(commaIdx + 1));
    }
  }
  const resp = await fetch(url);
  const buf = await resp.arrayBuffer();
  return renderPdfPagesFromBytes(url, new Uint8Array(buf));
}

function computeMediaImgDisplaySize(
  naturalWidth: number,
  naturalHeight: number
): { width: number; height: number } {
  if (!naturalWidth || !naturalHeight || naturalWidth <= 0 || naturalHeight <= 0) {
    return { width: 260, height: 180 };
  }
  const scale = Math.min(260 / naturalWidth, 220 / naturalHeight, 1);
  return {
    width: Math.max(1, Math.round(naturalWidth * scale)),
    height: Math.max(1, Math.round(naturalHeight * scale)),
  };
}

function fetchCachedMediaPayload(cacheFile: string): Promise<CachedMediaPayload> {
  const existing = mediaLoadingPromises.get(cacheFile);
  if (existing) return existing;
  const p = invoke<CachedMediaPayload>("load_cached_media", { cacheFile }).finally(() => {
    mediaLoadingPromises.delete(cacheFile);
  });
  mediaLoadingPromises.set(cacheFile, p);
  return p;
}

async function rebuildAttachmentsFromMessageMedia(
  media?: GroupChatMessage["media"]
): Promise<DirectUploadAttachment[]> {
  if (!media || media.length === 0) return [];
  const out: DirectUploadAttachment[] = [];
  for (const m of media) {
    if (m.textPreview?.startsWith("本地大文件路径：")) {
      const absPath = m.textPreview.slice("本地大文件路径：".length).trim();
      if (absPath) {
        out.push({
          name: m.name?.trim() || "attachment",
          mimeType: m.mimeType || "application/octet-stream",
          dataBase64: "",
          size: m.sizeBytes ?? 0,
          localPath: absPath,
        });
        continue;
      }
    }
    if (m.localPath) {
      const payload = await fetchCachedMediaPayload(m.localPath);
      if (payload.dataBase64) {
        out.push({
          name: m.name?.trim() || payload.filename || "attachment",
          mimeType: payload.mimeType || m.mimeType || "application/octet-stream",
          dataBase64: payload.dataBase64,
          size: payload.sizeBytes || m.sizeBytes || Math.floor((payload.dataBase64.length * 3) / 4),
        });
      }
      continue;
    }
    if (m.url.startsWith("data:")) {
      const comma = m.url.indexOf(",");
      if (comma > 5) {
        const meta = m.url.slice(5, comma);
        const mime = meta.split(";")[0]?.trim() || m.mimeType || "application/octet-stream";
        const b64 = m.url.slice(comma + 1).trim();
        if (b64) {
          out.push({
            name: m.name?.trim() || "attachment",
            mimeType: mime,
            dataBase64: b64,
            size: m.sizeBytes ?? Math.floor((b64.length * 3) / 4),
          });
        }
      }
    }
  }
  return out;
}

function setMediaObjectUrlCached(cacheFile: string, blobUrl: string): void {
  if (mediaObjectUrlCache.has(cacheFile)) {
    mediaObjectUrlCache.delete(cacheFile);
  }
  mediaObjectUrlCache.set(cacheFile, blobUrl);
  if (mediaObjectUrlCache.size <= 60) return;

  const activeCacheFiles = new Set<string>();
  document.querySelectorAll<HTMLElement>("[data-cache-file]").forEach((el) => {
    const cf = el.dataset.cacheFile;
    if (cf) activeCacheFiles.add(cf);
  });
  if (modal.kind === "media-preview" && modal.localPath) {
    activeCacheFiles.add(modal.localPath);
  }
  for (const [k, url] of mediaObjectUrlCache) {
    if (mediaObjectUrlCache.size <= 60) break;
    if (k === cacheFile || activeCacheFiles.has(k)) continue;
    mediaObjectUrlCache.delete(k);
    URL.revokeObjectURL(url);
  }
}

function setPdfPreviewCached(
  cacheKey: string,
  value: { pageCount: number; pages: string[] }
): void {
  if (pdfPreviewPagesCache.has(cacheKey)) {
    pdfPreviewPagesCache.delete(cacheKey);
  }
  pdfPreviewPagesCache.set(cacheKey, value);
  if (pdfPreviewPagesCache.size <= 12) return;

  const activeKey =
    modal.kind === "media-preview" ? modal.localPath || modal.url : "";
  for (const [k, entry] of pdfPreviewPagesCache) {
    if (pdfPreviewPagesCache.size <= 12) break;
    if (k === cacheKey || k === activeKey) continue;
    pdfPreviewPagesCache.delete(k);
    for (const pageUrl of entry.pages) {
      if (pageUrl.startsWith("blob:")) {
        URL.revokeObjectURL(pageUrl);
      }
    }
  }
}

async function getOrCreateMediaBlobUrl(cacheFile: string): Promise<string> {
  const cached = mediaObjectUrlCache.get(cacheFile);
  if (cached) {
    setMediaObjectUrlCached(cacheFile, cached);
    return cached;
  }
  const payload = await fetchCachedMediaPayload(cacheFile);
  const binStr = atob(payload.dataBase64);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i += 1) {
    bytes[i] = binStr.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: payload.mimeType || "application/octet-stream" });
  const blobUrl = URL.createObjectURL(blob);
  setMediaObjectUrlCached(cacheFile, blobUrl);
  return blobUrl;
}

function hydrateCachedMediaElements(): void {
  document.querySelectorAll<HTMLElement>("[data-cache-file]").forEach((el) => {
    const cacheFile = el.dataset.cacheFile;
    if (!cacheFile) return;
    if (
      (el instanceof HTMLImageElement ||
        el instanceof HTMLVideoElement ||
        el instanceof HTMLAudioElement) &&
      !el.getAttribute("src")
    ) {
      const readyUrl = mediaObjectUrlCache.get(cacheFile);
      if (readyUrl) {
        el.src = readyUrl;
        return;
      }
      if (el.dataset.cacheLoading === "1") return;
      el.dataset.cacheLoading = "1";
      void getOrCreateMediaBlobUrl(cacheFile)
        .then((blobUrl) => {
          if (el.isConnected) {
            el.src = blobUrl;
          }
        })
        .catch((err) => {
          console.warn("[media-cache] hydrate failed:", cacheFile, err);
        })
        .finally(() => {
          if (el.isConnected) {
            delete el.dataset.cacheLoading;
          }
        });
    }
  });
}

function formatFileBytes(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function mediaFileExtBadge(item: { name?: string | null; url: string; mimeType?: string | null; kind: string }): string {
  const raw = (item.name || item.url.split("?")[0] || "").trim();
  const dot = raw.lastIndexOf(".");
  if (dot >= 0 && dot < raw.length - 1 && raw.length - dot <= 10) {
    return raw.slice(dot + 1).toUpperCase();
  }
  const mime = (item.mimeType || "").toLowerCase();
  if (mime.includes("pdf")) return "PDF";
  if (mime.includes("json")) return "JSON";
  if (mime.includes("markdown")) return "MD";
  if (mime.includes("csv")) return "CSV";
  if (mime.startsWith("text/")) return "TXT";
  return item.kind === "document" ? "DOC" : "FILE";
}

function isMediaPreviewableDoc(item: {
  textPreview?: string | null;
  mimeType?: string | null;
  name?: string | null;
  url: string;
}): boolean {
  if (item.textPreview) return true;
  const mime = (item.mimeType || "").toLowerCase();
  if (
    mime.startsWith("text/") ||
    mime.includes("pdf") ||
    mime.includes("json") ||
    mime.includes("xml") ||
    mime.includes("yaml") ||
    mime.includes("csv")
  ) {
    return true;
  }
  const probe = `${item.name || ""} ${item.url.split(/[?#]/)[0] || ""}`.toLowerCase();
  return /\.(txt|md|markdown|pdf|csv|tsv|json|xml|ya?ml|log|html?|py|rs|tsx?|jsx?|css|sql|sh|toml|ini|conf)$/.test(
    probe
  );
}

export type DirectDraftAttachment = {
  name: string;
  mimeType: string;
  size: number;
  isBinary: boolean;
  textContent?: string;
  dataBase64?: string;
  previewDataUrl?: string;
  localPath?: string;
  extractedText?: string;
};

async function buildUploadAttachmentsWithPdfText(
  files: DirectDraftAttachment[]
): Promise<DirectUploadAttachment[]> {
  return Promise.all(
    files.map(async (f) => {
      const b64 = f.dataBase64 ?? (f.textContent != null ? utf8ToBase64(f.textContent) : "");
      let extractedText = f.extractedText;
      const isPdf =
        f.mimeType.toLowerCase().includes("pdf") || f.name.toLowerCase().endsWith(".pdf");
      if (isPdf && !extractedText && b64) {
        const txt = await extractPdfTextFromBase64(b64);
        if (txt.trim()) {
          extractedText = txt;
          f.extractedText = txt;
        }
      }
      return {
        name: f.name,
        mimeType: f.mimeType,
        dataBase64: b64,
        size: f.size,
        localPath: f.localPath,
        ...(extractedText ? { extractedText } : {}),
      };
    })
  );
}

function inferImageMimeFromName(name: string): string | null {
  const dot = name.lastIndexOf(".");
  if (dot < 0) return null;
  const ext = name.slice(dot + 1).trim().toLowerCase();
  const map: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    bmp: "image/bmp",
    svg: "image/svg+xml",
    avif: "image/avif",
    ico: "image/x-icon",
    heic: "image/heic",
    heif: "image/heif",
  };
  return map[ext] ?? null;
}

function isHeicMimeOrName(name: string, mime: string): boolean {
  const m = mime.trim().toLowerCase();
  if (m === "image/heic" || m === "image/heif" || m === "image/heic-sequence" || m === "image/heif-sequence") {
    return true;
  }
  const lower = name.trim().toLowerCase();
  return lower.endsWith(".heic") || lower.endsWith(".heif");
}

function replaceExtWithJpg(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? `${name.slice(0, dot)}.jpg` : `${name || "image"}.jpg`;
}

function canPreviewImageMime(mime: string, platform: string): boolean {
  const m = mime.trim().toLowerCase();
  if (m === "image/heic" || m === "image/heif") {
    return platform === "macos" || platform === "ios";
  }
  return m.startsWith("image/");
}

function convertBlobToJpegInBrowser(file: Blob): Promise<{ dataUrl: string; base64: string; size: number } | null> {
  return new Promise((resolve) => {
    const objUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) {
          URL.revokeObjectURL(objUrl);
          resolve(null);
          return;
        }
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          URL.revokeObjectURL(objUrl);
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.92);
        URL.revokeObjectURL(objUrl);
        if (!dataUrl.startsWith("data:image/jpeg;base64,")) {
          resolve(null);
          return;
        }
        const base64 = dataUrl.slice("data:image/jpeg;base64,".length);
        resolve({
          dataUrl,
          base64,
          size: Math.floor((base64.length * 3) / 4),
        });
      } catch {
        URL.revokeObjectURL(objUrl);
        resolve(null);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      resolve(null);
    };
    img.src = objUrl;
  });
}

function hasTransferFiles(dt: DataTransfer | null): boolean {
  if (!dt) return false;
  if (dt.files && dt.files.length > 0) return true;
  if (dt.items && Array.from(dt.items).some((it) => it.kind === "file")) return true;
  if (dt.types && Array.from(dt.types).includes("Files")) return true;
  return false;
}

function extractClipboardFiles(cd: DataTransfer | null): File[] {
  if (!cd) return [];
  const raw: File[] = [];
  if (cd.items?.length) {
    for (const item of Array.from(cd.items)) {
      if (item.kind === "file") {
        const f = item.getAsFile();
        if (f && (f.size > 0 || f.name.trim().length > 0)) {
          raw.push(f);
        }
      }
    }
  }
  if (raw.length === 0 && cd.files?.length) {
    for (const f of Array.from(cd.files)) {
      if (f && (f.size > 0 || f.name.trim().length > 0)) {
        raw.push(f);
      }
    }
  }
  return raw.map((f, idx) => {
    const trimmedName = (f.name || "").trim();
    const hasExt = trimmedName.includes(".") && !trimmedName.endsWith(".");
    const rawSub = (f.type.split("/")[1] || "png").split(";")[0].trim().toLowerCase();
    const ext = rawSub === "jpeg" ? "jpg" : rawSub || "png";
    if (trimmedName && hasExt) return f;
    const finalName = trimmedName ? `${trimmedName}.${ext}` : `screenshot-${Date.now()}-${idx}.${ext}`;
    return new File([f], finalName, {
      type: f.type || inferImageMimeFromName(finalName) || "image/png",
    });
  });
}

function bindComposerDropZone(stageEl: HTMLElement | null, onFiles: (files: File[]) => void): void {
  if (!stageEl) return;
  let dragDepth = 0;
  stageEl.addEventListener("dragenter", (ev) => {
    if (!hasTransferFiles(ev.dataTransfer)) return;
    ev.preventDefault();
    dragDepth += 1;
    stageEl.classList.add("chat-drop-active");
  });
  stageEl.addEventListener("dragover", (ev) => {
    if (!hasTransferFiles(ev.dataTransfer)) return;
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = "copy";
    stageEl.classList.add("chat-drop-active");
  });
  stageEl.addEventListener("dragleave", (ev) => {
    if (!stageEl.classList.contains("chat-drop-active")) return;
    if (ev.relatedTarget && stageEl.contains(ev.relatedTarget as Node)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      stageEl.classList.remove("chat-drop-active");
    }
  });
  stageEl.addEventListener("drop", (ev) => {
    dragDepth = 0;
    stageEl.classList.remove("chat-drop-active");
    if (!hasTransferFiles(ev.dataTransfer)) return;
    ev.preventDefault();
    ev.stopPropagation();
    const dropped = extractClipboardFiles(ev.dataTransfer);
    if (dropped.length > 0) {
      onFiles(dropped);
    }
  });
}

let activeComposerPasteHandler: ((ev: ClipboardEvent) => void) | null = null;

function readFileAsBase64(file: File): Promise<{ dataUrl: string; base64: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : "";
      const comma = dataUrl.indexOf(",");
      resolve({
        dataUrl,
        base64: comma >= 0 ? dataUrl.slice(comma + 1) : "",
      });
    };
    reader.onerror = () => reject(reader.error ?? new Error("read_failed"));
    reader.readAsDataURL(file);
  });
}

function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function autoResizeComposerTextarea(el: HTMLTextAreaElement | null): void {
  if (!el) return;
  el.style.height = "auto";
  const next = Math.min(Math.max(el.scrollHeight, 36), 132);
  el.style.height = `${next}px`;
}

function renderComposerAttachTray(files: DirectDraftAttachment[], removeAttr: string): string {
  if (!files || files.length === 0) return "";
  const cards = files
    .map((f, idx) => {
      if (f.previewDataUrl) {
        return `
          <div class="composer-attach-img-card">
            <img
              class="composer-attach-img-thumb"
              src="${escapeHtml(f.previewDataUrl)}"
              alt="${escapeHtml(f.name)}"
              title="${escapeHtml(f.name)}"
              data-media-preview-btn="1"
              data-media-kind="image"
              data-media-url="${escapeHtml(f.previewDataUrl)}"
              data-media-mime="${escapeHtml(f.mimeType)}"
              data-media-name="${escapeHtml(f.name)}"
            />
            <button class="composer-attach-del" ${removeAttr}="${idx}" type="button" aria-label="${tHtml("移除附件")}">×</button>
          </div>
        `;
      }
      const extBadge = mediaFileExtBadge({
        name: f.name,
        url: f.name,
        mimeType: f.mimeType,
        kind: f.isBinary ? "file" : "document",
      });
      const sizeText = formatFileBytes(f.size);
      const sizeLabel =
        f.localPath && !f.dataBase64
          ? `${sizeText ? `${sizeText} · ` : ""}${t("路径")}`
          : sizeText;
      return `
        <div class="composer-attach-file-card" title="${escapeHtml(f.localPath || f.name)}">
          <span class="composer-attach-file-ext">${escapeHtml(extBadge)}</span>
          <div class="composer-attach-file-meta">
            <span class="composer-attach-file-name">${escapeHtml(f.name)}</span>
            ${sizeLabel ? `<span class="composer-attach-file-size">${escapeHtml(sizeLabel)}</span>` : ""}
          </div>
          <button class="composer-attach-del" ${removeAttr}="${idx}" type="button" aria-label="${tHtml("移除附件")}">×</button>
        </div>
      `;
    })
    .join("");
  return `<div class="composer-attach-tray">${cards}</div>`;
}

function renderMessageMediaHtml(
  mediaItems: Array<{
    kind: string;
    url: string;
    mimeType?: string | null;
    name?: string | null;
    localPath?: string | null;
    textPreview?: string | null;
    sizeBytes?: number | null;
  }>,
  ctx?: { providerId?: string | null; accountUuid?: string | null }
): string {
  if (!mediaItems || mediaItems.length === 0) return "";
  const isMobile = isMobilePlatform(snapshot?.platform);
  const saveMediaUrlAttrs = (safeUrl: string, safeName: string, safeMime: string) => {
    const pid = ctx?.providerId ? ` data-media-save-provider="${escapeHtml(ctx.providerId)}"` : "";
    const uid = ctx?.accountUuid ? ` data-media-save-account="${escapeHtml(ctx.accountUuid)}"` : "";
    return `data-media-save-url="${safeUrl}" data-media-save-name="${safeName}" data-media-save-mime="${safeMime}"${pid}${uid}`;
  };
  const canSaveRawUrl = (raw: string) =>
    isSafeExternalHttpUrl(raw) || raw.trim().toLowerCase().startsWith("data:");
  const imgSaveLabel = isMobile ? tHtml("保存到相册") : tHtml("保存");
  const videoSaveLabel = isMobile ? tHtml("保存到相册") : tHtml("保存到下载");
  const cards = mediaItems
    .map((m) => {
      const displayName = m.name?.trim() || t("附件");
      const safeName = escapeHtml(displayName);
      const safeUrl = escapeHtml(m.url);
      const safeCache = m.localPath ? escapeHtml(m.localPath) : "";
      const safeMime = m.mimeType ? escapeHtml(m.mimeType) : "";
      const safePreview = m.textPreview ? escapeHtml(m.textPreview.slice(0, 1500)) : "";
      const sizeStr = formatFileBytes(m.sizeBytes);
      const readyBlob = m.localPath ? mediaObjectUrlCache.get(m.localPath) ?? "" : "";
      const imgSrc = readyBlob || m.url;
      const dimKey = m.localPath || m.url;
      const cachedDim = dimKey ? mediaImageDimensions.get(dimKey) : undefined;
      const dimAttrs = cachedDim
        ? ` width="${cachedDim.width}" height="${cachedDim.height}" style="width:${cachedDim.width}px;height:${cachedDim.height}px"`
        : "";

      if (m.kind === "image") {
        const imgTag = m.localPath
          ? `<img class="group-media-img" ${imgSrc ? `src="${escapeHtml(imgSrc)}"` : ""} data-cache-file="${safeCache}" data-dim-key="${escapeHtml(dimKey)}"${dimAttrs} alt="${escapeHtml(m.name || t("生成图片"))}" />`
          : `<img class="group-media-img" src="${safeUrl}" data-dim-key="${escapeHtml(dimKey)}"${dimAttrs} alt="${escapeHtml(m.name || t("生成图片"))}" />`;
        return `
          <div class="group-media-thumb-wrap">
            <button
              class="group-media-img-btn"
              type="button"
              data-media-preview-btn="1"
              data-media-kind="image"
              data-media-url="${safeUrl}"
              data-media-cache="${safeCache}"
              data-media-mime="${safeMime}"
              data-media-name="${safeName}"
              title="${escapeHtml(m.name || t("点击查看大图"))}"
            >${imgTag}</button>
            ${
              m.localPath
                ? `<div class="group-media-doc-ops"><button class="mini-link-btn" data-media-save-cache="${safeCache}" data-media-save-name="${safeName}" type="button">${imgSaveLabel}</button></div>`
                : canSaveRawUrl(m.url)
                  ? `<div class="group-media-doc-ops"><button class="mini-link-btn" ${saveMediaUrlAttrs(safeUrl, safeName, safeMime)} type="button">${imgSaveLabel}</button></div>`
                  : ""
            }
          </div>
        `;
      }

      if (m.kind === "video") {
        const videoKey = m.localPath || m.url;
        const cachedVideoDim = videoKey ? mediaVideoDimensions.get(videoKey) : undefined;
        const videoStyleAttr = cachedVideoDim
          ? ` style="width:${cachedVideoDim.width}px;height:${cachedVideoDim.height}px"`
          : "";
        const srcAttr = m.localPath
          ? `${readyBlob ? `src="${escapeHtml(readyBlob)}" ` : ""}data-cache-file="${safeCache}"`
          : `src="${safeUrl}"`;
        return `
          <div class="group-media-video-wrap">
            <video class="group-media-video" data-video-key="${escapeHtml(videoKey)}"${videoStyleAttr} ${srcAttr} controls preload="metadata"></video>
            <div class="group-media-doc-ops">
              ${
                m.localPath
                  ? `<button class="mini-btn" data-media-save-cache="${safeCache}" data-media-save-name="${safeName}" type="button">${videoSaveLabel}</button>`
                  : canSaveRawUrl(m.url)
                    ? `<button class="mini-btn" ${saveMediaUrlAttrs(safeUrl, safeName, safeMime)} type="button">${videoSaveLabel}</button>`
                    : ""
              }
              ${!m.localPath && isSafeExternalHttpUrl(m.url) ? `<a class="mini-btn" href="${safeUrl}" target="_blank" rel="noopener noreferrer">${tHtml("打开链接")}</a>` : ""}
            </div>
          </div>
        `;
      }

      if (m.kind === "audio") {
        const srcAttr = m.localPath
          ? `${readyBlob ? `src="${escapeHtml(readyBlob)}" ` : ""}data-cache-file="${safeCache}"`
          : `src="${safeUrl}"`;
        return `
          <div class="group-media-audio-wrap">
            <audio class="group-media-audio" ${srcAttr} controls preload="metadata"></audio>
            ${m.localPath ? `<button class="mini-btn" data-media-save-cache="${safeCache}" data-media-save-name="${safeName}" type="button">${tHtml("保存")}</button>` : ""}
          </div>
        `;
      }

      const extBadge = mediaFileExtBadge(m);
      const canPreview = isMediaPreviewableDoc(m);
      const snippet = m.textPreview
        ? m.textPreview.trim().slice(0, 140)
        : "";
      const previewUrl = m.localPath && m.url.startsWith("data:") ? "" : safeUrl;
      return `
        <div class="group-media-doc-card">
          <div class="group-media-doc-head">
            <span class="group-media-ext-badge">${escapeHtml(extBadge)}</span>
            <div class="group-media-doc-meta">
              <span class="group-media-doc-name" title="${safeName}">${safeName}</span>
              ${sizeStr ? `<span class="group-media-doc-size">${escapeHtml(sizeStr)}</span>` : ""}
            </div>
          </div>
          ${snippet ? `<div class="group-media-doc-snippet">${escapeHtml(snippet)}</div>` : ""}
          <div class="group-media-doc-ops">
            ${
              canPreview
                ? `<button class="mini-btn primary-text" type="button" data-media-preview-btn="1" data-media-kind="${escapeHtml(m.kind === "document" ? "document" : "file")}" data-media-url="${previewUrl}" data-media-cache="${safeCache}" data-media-mime="${safeMime}" data-media-name="${safeName}" data-media-preview-text="${safePreview}" data-media-size="${m.sizeBytes ?? ""}">${tHtml("预览")}</button>`
                : ""
            }
            ${
              m.localPath
                ? `<button class="mini-btn" type="button" data-media-save-cache="${safeCache}" data-media-save-name="${safeName}">${tHtml("保存")}</button>`
                : ""
            }
            ${
              !m.localPath && isSafeExternalHttpUrl(m.url)
                ? `<a class="mini-btn" href="${safeUrl}" target="_blank" rel="noopener noreferrer">${tHtml("打开")}</a>`
                : ""
            }
          </div>
        </div>
      `;
    })
    .join("");
  return `<div class="group-msg-media">${cards}</div>`;
}

let directTopicsOpen = false;
let pendingScrollMessageId: string | null = null;
let dashboardProviderFilter = "all";
let dashboardStatusFilter: "all" | "alerts" | "available" = "all";
let dashboardRefreshingAll = false;

const UNREAD_STORAGE_KEY = "maam_unread_counts_v2";
let unreadCountsMap: Record<string, number> = loadUnreadCountsMap();

function loadUnreadCountsMap(): Record<string, number> {
  try {
    localStorage.removeItem("maam_unread_counts_v1");
    const raw = localStorage.getItem(UNREAD_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const out: Record<string, number> = {};
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === "number" && v > 0) {
            out[k] = Math.floor(v);
          }
        }
        return out;
      }
    }
  } catch {
  }
  return {};
}

function saveUnreadCountsMap(): void {
  try {
    localStorage.setItem(UNREAD_STORAGE_KEY, JSON.stringify(unreadCountsMap));
  } catch {
  }
}

function unreadKeyForGroup(groupId: string): string {
  return `group:${groupId}`;
}

function unreadKeyForAccount(providerId: string, uuid: string): string {
  return `acc:${providerId}:${uuid}`;
}

function getUnreadCount(key: string): number {
  return unreadCountsMap[key] ?? 0;
}

function reconcileUnreadCounts(state: ManagerSnapshot | null): void {
  if (!state) return;
  const enabledProviders = new Set(
    state.providers.filter((p) => p.enabled).map((p) => p.id)
  );
  const validKeys = new Set<string>();
  for (const g of state.groupChats) {
    validKeys.add(unreadKeyForGroup(g.id));
  }
  for (const a of state.accounts) {
    if (!enabledProviders.has(a.providerId)) continue;
    validKeys.add(unreadKeyForAccount(a.providerId, a.uuid));
  }
  for (const ext of getDirectListExternalAgents(state)) {
    const pid = ext.kind === "openai_api" ? "api" : "cli";
    validKeys.add(unreadKeyForAccount(pid, ext.id));
  }
  let changed = false;
  for (const k of Object.keys(unreadCountsMap)) {
    if (!validKeys.has(k)) {
      delete unreadCountsMap[k];
      changed = true;
    }
  }
  if (changed) {
    saveUnreadCountsMap();
  }
}

function totalUnreadCount(): number {
  reconcileUnreadCounts(snapshot);
  let sum = 0;
  for (const v of Object.values(unreadCountsMap)) {
    sum += v;
  }
  return sum;
}

function clearUnreadForTarget(key: string): boolean {
  if (!unreadCountsMap[key]) return false;
  delete unreadCountsMap[key];
  saveUnreadCountsMap();
  return true;
}

function incrementUnreadForTarget(key: string): void {
  unreadCountsMap[key] = (unreadCountsMap[key] ?? 0) + 1;
  saveUnreadCountsMap();
}

function clearUnreadForActiveSelection(state: ManagerSnapshot | null): boolean {
  if (!state) return false;
  if (viewMode === "groups" && state.activeGroupId) {
    return clearUnreadForTarget(unreadKeyForGroup(state.activeGroupId));
  }
  if (viewMode === "provider" && state.activeAccount) {
    return clearUnreadForTarget(
      unreadKeyForAccount(state.activeAccount.providerId, state.activeAccount.uuid)
    );
  }
  return false;
}

function renderUnreadBadgeHtml(count: number, cls = "wx-unread-badge"): string {
  if (count <= 0) return "";
  return `<span class="${cls}">${count > 99 ? "99+" : count}</span>`;
}

let cueStageBusy = false;
let cueTokenDraft = "";
let cueStageError = "";
let cueShowTokenPaste = false;
let cueDirectSending = false;
let dotCallbackDraft = "";
let dotShowManualPaste = false;
let geminiCookieDraft = "";
let geminiShowCookiePaste = false;
type XiaodouQrState = {
  uuid: string;
  token: string;
  qrDataUrl: string;
  status: "loading" | "new" | "scanned" | "confirmed" | "expired" | "refused" | "error";
  message?: string;
};
let xiaodouQrState: XiaodouQrState | null = null;
let xiaodouQrPollTimer: number | null = null;
let xiaodouQrPollingInflight = false;
let xiaodouCookieDraft = "";
let xiaodouLoginTab: "sms" | "qr" | "cookie" = "sms";
let xiaodouSmsHint = "";

function clearXiaodouAuthDrafts(): void {
  stopXiaodouQrPolling();
  xiaodouQrState = null;
  xiaodouCookieDraft = "";
  xiaodouSmsHint = "";
}

function stopXiaodouQrPolling(): void {
  if (xiaodouQrPollTimer !== null) {
    window.clearInterval(xiaodouQrPollTimer);
    xiaodouQrPollTimer = null;
  }
  xiaodouQrPollingInflight = false;
}

async function loadXiaodouQrCode(uuid: string): Promise<void> {
  stopXiaodouQrPolling();
  xiaodouQrState = {
    uuid,
    token: "",
    qrDataUrl: "",
    status: "loading",
  };
  rerenderPreservingScroll();
  try {
    const res = await invoke<{ token: string; qrDataUrl: string; expireTime: number }>(
      "start_xiaodou_qr_login",
      { uuid }
    );
    if (xiaodouQrState?.uuid !== uuid) return;
    xiaodouQrState = {
      uuid,
      token: res.token,
      qrDataUrl: res.qrDataUrl,
      status: "new",
    };
    rerenderPreservingScroll();
  } catch (err) {
    if (xiaodouQrState?.uuid !== uuid) return;
    xiaodouQrState = {
      uuid,
      token: "",
      qrDataUrl: "",
      status: "error",
      message: String(err),
    };
    rerenderPreservingScroll();
  }
}

function ensureXiaodouQrLifecycle(
  target:
    | {
        providerId: ProviderId;
        uuid: string;
        account?: AccountRecord;
      }
    | null
): void {
  const needsQr = Boolean(
    target &&
      target.providerId === "xiaodou" &&
      target.account &&
      target.account.authState !== "authenticated" &&
      xiaodouLoginTab === "qr"
  );
  if (!needsQr || !target) {
    stopXiaodouQrPolling();
    return;
  }
  const uuid = target.uuid;
  if (!xiaodouQrState || xiaodouQrState.uuid !== uuid) {
    void loadXiaodouQrCode(uuid);
    return;
  }
  if (xiaodouQrState.status !== "new" && xiaodouQrState.status !== "scanned") {
    stopXiaodouQrPolling();
    return;
  }
  if (xiaodouQrPollTimer !== null) {
    return;
  }
  xiaodouQrPollTimer = window.setInterval(async () => {
    if (
      xiaodouQrPollingInflight ||
      !xiaodouQrState ||
      xiaodouQrState.uuid !== uuid ||
      !xiaodouQrState.token ||
      (xiaodouQrState.status !== "new" && xiaodouQrState.status !== "scanned")
    ) {
      return;
    }
    xiaodouQrPollingInflight = true;
    const tok = xiaodouQrState.token;
    try {
      const res = await invoke<{
        status: "new" | "scanned" | "confirmed" | "expired" | "refused" | "error";
        message?: string | null;
        snapshot?: ManagerSnapshot | null;
      }>("poll_xiaodou_qr_login", { uuid, token: tok });
      if (!xiaodouQrState || xiaodouQrState.uuid !== uuid || xiaodouQrState.token !== tok) {
        return;
      }
      if (res.status === "confirmed") {
        clearXiaodouAuthDrafts();
        cueStageError = "";
        if (res.snapshot) {
          snapshot = res.snapshot;
        }
        rerenderPreservingScroll();
        return;
      }
      const changed =
        xiaodouQrState.status !== res.status ||
        (xiaodouQrState.message ?? "") !== (res.message ?? "");
      xiaodouQrState.status = res.status;
      if (res.message !== undefined) {
        xiaodouQrState.message = res.message ?? undefined;
      }
      if (res.status === "expired" || res.status === "refused" || res.status === "error") {
        stopXiaodouQrPolling();
      }
      if (changed) {
        rerenderPreservingScroll();
      }
    } catch (err) {
      stopXiaodouQrPolling();
      if (xiaodouQrState && xiaodouQrState.uuid === uuid) {
        xiaodouQrState.status = "error";
        xiaodouQrState.message = String(err);
        rerenderPreservingScroll();
      }
    } finally {
      xiaodouQrPollingInflight = false;
    }
  }, 2000);
}
let harkStageBusy = false;
let harkStageError = "";
let directSearchOpen = false;
let directSearchQuery = "";
let groupSearchOpen = false;
let groupSearchQuery = "";
let groupRoundExpanded = false;
const cueDirectDrafts: Record<string, string> = {};
const directAttachedFiles: Record<string, DirectDraftAttachment[]> = {};

type ProviderLogoSpec = { src: string; fullBleed: boolean; monoDark?: boolean };

const PROVIDER_LOGOS: Record<string, ProviderLogoSpec> = {
  muse: { src: "/logos/muse.png", fullBleed: true },
  hark: { src: "/logos/hark.svg", fullBleed: false, monoDark: true },
  cue: { src: "/logos/cue.png", fullBleed: true },
  xiaodou: { src: "/logos/xiaodou.png", fullBleed: true },
  dot: { src: "/logos/dot.png", fullBleed: false },
  gemini: { src: "/logos/gemini.svg", fullBleed: true },
};

const UNSUPPORTED_BUILTIN_PROVIDER_IDS = new Set(["grok", "instinct", "gemini"]);

function isUnsupportedProvider(provider?: ProviderInfo | null): boolean {
  if (!provider) return false;
  return !provider.enabled || (!provider.isCustom && UNSUPPORTED_BUILTIN_PROVIDER_IDS.has(provider.id));
}

function isUnsupportedProviderId(
  providerId?: string | null,
  state?: ManagerSnapshot | null
): boolean {
  if (!providerId) return false;
  const prov = state?.providers.find((p) => p.id === providerId);
  if (prov) return isUnsupportedProvider(prov);
  return UNSUPPORTED_BUILTIN_PROVIDER_IDS.has(providerId);
}

const GROUP_SKILL_PRESETS: Array<Omit<GroupSharedSkill, "id" | "enabled">> = [
  {
    name: "极致简洁中文",
    description: "约束各成员直接给结论和关键点，禁止寒暄和铺垫。",
    content: "统一使用简体中文回复；直接给结论、关键依据和可执行方案，禁止客套和冗余铺垫。",
  },
  {
    name: "架构与风险评审",
    description: "从稳定性、边界情况、安全性和性能四个维度输出意见。",
    content: "分析技术方案时优先检查边界情况、并发竞争、权限安全与资源占用，明确指出取舍与潜在风险。",
  },
  {
    name: "交叉事实核查",
    description: "要求先指出前序发言或前提中的漏洞，再补充新结论。",
    content: "若共享上下文或前序成员发言存在矛盾、假设漏洞或遗漏，请先指出修正，再给出补充判断。",
  },
];

const BUILTIN_BRAIN_AGENT_ID = "00000000-0000-4000-8000-000000000b01";
const MOBILE_BRAIN_AGENT_ID = "00000000-0000-4000-8000-000000000b02";

const BRAIN_MODEL_PRESETS: Array<{
  presetId: string;
  label: string;
  name: string;
  baseUrl: string;
  model: string;
  supportsVision: boolean;
}> = [
  {
    presetId: "magpie",
    label: "Magpie 本地",
    name: "内置大脑",
    baseUrl: "http://127.0.0.1:3425/v1",
    model: "claude-sonnet-4",
    supportsVision: true,
  },
  {
    presetId: "openai",
    label: "OpenAI",
    name: "内置大脑",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o",
    supportsVision: true,
  },
  {
    presetId: "openrouter",
    label: "OpenRouter",
    name: "内置大脑",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "anthropic/claude-sonnet-4",
    supportsVision: true,
  },
  {
    presetId: "gemini",
    label: "Gemini 兼容",
    name: "内置大脑",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-2.5-pro",
    supportsVision: true,
  },
  {
    presetId: "deepseek",
    label: "DeepSeek",
    name: "内置大脑",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    supportsVision: false,
  },
  {
    presetId: "ollama",
    label: "Ollama 本地",
    name: "内置大脑",
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "qwen2.5vl:7b",
    supportsVision: true,
  },
];

const EXTERNAL_AGENT_PRESETS: Array<{
  presetId: string;
  label: string;
  kind: ExternalAgentKind;
  name: string;
  baseUrl: string;
  model: string;
  command: string;
  args: string;
  supportsVision: boolean;
}> = [
  {
    presetId: "openai",
    label: "OpenAI",
    kind: "openai_api",
    name: "GPT-4o",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o",
    command: "",
    args: "",
    supportsVision: true,
  },
  {
    presetId: "deepseek",
    label: "DeepSeek",
    kind: "openai_api",
    name: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    command: "",
    args: "",
    supportsVision: false,
  },
  {
    presetId: "openrouter",
    label: "OpenRouter",
    kind: "openai_api",
    name: "OpenRouter-Claude",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "anthropic/claude-sonnet-4",
    command: "",
    args: "",
    supportsVision: true,
  },
  {
    presetId: "gemini",
    label: "Gemini 兼容",
    kind: "openai_api",
    name: "Gemini-2.5-Pro",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-2.5-pro",
    command: "",
    args: "",
    supportsVision: true,
  },
  {
    presetId: "ollama",
    label: "Ollama 本地",
    kind: "openai_api",
    name: "Ollama-Qwen",
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "qwen2.5vl:7b",
    command: "",
    args: "",
    supportsVision: true,
  },
  {
    presetId: "claude_cli",
    label: "Claude CLI",
    kind: "local_cli",
    name: "Claude-Code",
    baseUrl: "",
    model: "",
    command: "claude",
    args: "-p",
    supportsVision: false,
  },
  {
    presetId: "codex_cli",
    label: "Codex CLI",
    kind: "local_cli",
    name: "Codex-CLI",
    baseUrl: "",
    model: "",
    command: "codex",
    args: "exec {prompt}",
    supportsVision: false,
  },
];

const ICON_REFRESH = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"/></svg>`;
const ICON_COMPUTER_CONTROL = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>`;
const ICON_EDIT = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>`;
const ICON_TRASH = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>`;
const ICON_USER_PLUS = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" y1="8" x2="19" y2="14"/><line x1="22" y1="11" x2="16" y2="11"/></svg>`;
const ICON_UPDATE = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`;
const ICON_SETTINGS = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`;
const ICON_THEME_DARK = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`;
const ICON_THEME_LIGHT = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><line x1="12" y1="2" x2="12" y2="4"/><line x1="12" y1="20" x2="12" y2="22"/><line x1="4.93" y1="4.93" x2="6.34" y2="6.34"/><line x1="17.66" y1="17.66" x2="19.07" y2="19.07"/><line x1="2" y1="12" x2="4" y2="12"/><line x1="20" y1="12" x2="22" y2="12"/><line x1="6.34" y1="17.66" x2="4.93" y2="19.07"/><line x1="19.07" y1="4.93" x2="17.66" y2="6.34"/></svg>`;
const ICON_THEME_SYSTEM = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>`;
const ICON_BOLT = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`;
const ICON_SORT = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M6 12h12"/><path d="M10 18h4"/></svg>`;
const ICON_GROUP = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="7.5" r="3"/><path d="M6.8 20v-1.6A4.6 4.6 0 0 1 11.4 13.8h1.2a4.6 4.6 0 0 1 4.6 4.6V20"/><circle cx="5.2" cy="10" r="2.2"/><path d="M2 19.5v-.9a3.2 3.2 0 0 1 2.7-3.15"/><circle cx="18.8" cy="10" r="2.2"/><path d="M22 19.5v-.9a3.2 3.2 0 0 0-2.7-3.15"/></svg>`;
const ICON_PIN = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/><line x1="12" x2="12" y1="7" y2="13"/><line x1="15" x2="9" y1="10" y2="10"/></svg>`;
const ICON_SYNC = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 2l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>`;
const ICON_QR_SCAN = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><line x1="7" x2="17" y1="12" y2="12"/></svg>`;
const ICON_COPY = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;
const ICON_QUOTE = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 17H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v6a4 4 0 0 1-4 4Z"/><path d="M20 17h-4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v6a4 4 0 0 1-4 4Z"/></svg>`;
const ICON_SEARCH = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>`;
const ICON_EXPORT = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>`;
const ICON_CONTACTS = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`;
const ICON_ME = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M20 21a8 8 0 0 0-16 0"/></svg>`;
const ICON_PLUS = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`;
const ICON_GRIP_SIX = `<svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="5.5" cy="3.5" r="1.3"/><circle cx="10.5" cy="3.5" r="1.3"/><circle cx="5.5" cy="8" r="1.3"/><circle cx="10.5" cy="8" r="1.3"/><circle cx="5.5" cy="12.5" r="1.3"/><circle cx="10.5" cy="12.5" r="1.3"/></svg>`;
const ICON_CHAT_BUBBLE = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>`;
const ICON_MORE_DOTS = `<svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>`;
const ICON_PANEL_LEFT_CLOSE = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><line x1="9" y1="3" x2="9" y2="21"/><polyline points="14 9 11 12 14 15"/></svg>`;
const ICON_PANEL_RIGHT_OPEN = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><line x1="15" y1="3" x2="15" y2="21"/><polyline points="11 9 8 12 11 15"/></svg>`;
const ICON_PANEL_RIGHT_CLOSE = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><line x1="15" y1="3" x2="15" y2="21"/><polyline points="10 9 13 12 10 15"/></svg>`;
const ICON_CHEVRON_DOWN = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`;
const ICON_CHEVRON_RIGHT = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>`;
const ICON_WIN_MIN = `<svg width="10" height="10" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.4"><line x1="2" y1="6" x2="10" y2="6"/></svg>`;
const ICON_WIN_MAX = `<svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.2"><rect x="2.5" y="2.5" width="7" height="7" rx="0.8"/></svg>`;
const ICON_WIN_CLOSE = `<svg width="10" height="10" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><line x1="2.5" y1="2.5" x2="9.5" y2="9.5"/><line x1="9.5" y1="2.5" x2="2.5" y2="9.5"/></svg>`;
const ICON_DASHBOARD = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/></svg>`;
const ICON_TEMPLATE = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/></svg>`;
const ICON_HISTORY = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg>`;
const ICON_BRAIN = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z"/><path d="M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z"/><path d="M15 13a4.5 4.5 0 0 1-3-4 4.5 4.5 0 0 1-3 4"/><path d="M17.599 6.5a3 3 0 0 0 .399-1.375"/><path d="M6.003 5.125A3 3 0 0 0 6.401 6.5"/><path d="M3.477 10.896a4 4 0 0 1 .585-.396"/><path d="M19.938 10.5a4 4 0 0 1 .585.396"/><path d="M6 18a4 4 0 0 1-1.967-.516"/><path d="M19.967 17.484A4 4 0 0 1 18 18"/></svg>`;
const ICON_NOTEBOOK_SM = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/><line x1="8" y1="7" x2="15" y2="7"/></svg>`;

const CUSTOM_SITE_PRESETS: Array<{ name: string; shortName: string; entryUrl: string; allowedHosts: string }> = [
  { name: "ChatGPT", shortName: "GPT", entryUrl: "https://chatgpt.com/", allowedHosts: "auth.openai.com, openai.com" },
  { name: "Claude", shortName: "Claude", entryUrl: "https://claude.ai/", allowedHosts: "accounts.google.com" },
  { name: "Gemini", shortName: "Gemini", entryUrl: "https://gemini.google.com/", allowedHosts: "accounts.google.com" },
  { name: "DeepSeek", shortName: "DS", entryUrl: "https://chat.deepseek.com/", allowedHosts: "" },
  { name: "Kimi", shortName: "Kimi", entryUrl: "https://kimi.moonshot.cn/", allowedHosts: "kimi.com" },
  { name: "Grok", shortName: "Grok", entryUrl: "https://grok.com/", allowedHosts: "x.ai, accounts.x.ai" },
];

function customProviderBadgeColor(providerId: string): string {
  const palette = ["#2563eb", "#7c3aed", "#059669", "#d97706", "#db2777", "#0891b2"];
  let hash = 0;
  for (let i = 0; i < providerId.length; i += 1) {
    hash = (hash * 31 + providerId.charCodeAt(i)) >>> 0;
  }
  return palette[hash % palette.length];
}

function findBestAvailableAccount(
  state: ManagerSnapshot,
  providerId: string,
  excludeUuid?: string
): AccountRecord | null {
  const candidates = state.accounts.filter((a) => {
    if (a.providerId !== providerId) return false;
    if (excludeUuid && a.uuid === excludeUuid) return false;
    if (a.authState !== "authenticated") return false;
    if (findAccountPageError(state, a)) return false;
    const presence = resolveAccountPresence(state, a);
    if (presence.state === "limited" || presence.state === "offline") return false;
    return true;
  });
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const ra = typeof a.quotaPercent === "number" ? Math.max(0, 100 - a.quotaPercent) : 50;
    const rb = typeof b.quotaPercent === "number" ? Math.max(0, 100 - b.quotaPercent) : 50;
    return rb - ra;
  });
  return candidates[0];
}

interface GlobalSearchHit {
  kind: "group" | "direct";
  groupId?: string;
  providerId?: string;
  accountUuid?: string;
  topicId?: string | null;
  msgId: string;
  title: string;
  badge: string;
  snippet: string;
  createdAtMs: number;
}

function makeSearchSnippet(content: string, queryLower: string): string {
  const flat = content.replace(/\s+/g, " ").trim();
  const idx = flat.toLowerCase().indexOf(queryLower);
  if (idx < 0) return flat.slice(0, 72);
  const start = Math.max(0, idx - 18);
  const end = Math.min(flat.length, idx + queryLower.length + 46);
  return `${start > 0 ? "…" : ""}${flat.slice(start, end)}${end < flat.length ? "…" : ""}`;
}

function searchAllMessages(state: ManagerSnapshot, rawQuery: string, limit = 24): GlobalSearchHit[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return [];
  const hits: GlobalSearchHit[] = [];
  const provMap = new Map(state.providers.map((p) => [p.id, p]));
  const accMap = new Map(state.accounts.map((a) => [`${a.providerId}:${a.uuid}`, a]));
  const extMap = new Map((state.externalAgents ?? []).map((e) => [e.id, e]));

  for (const g of state.groupChats) {
    for (let i = g.messages.length - 1; i >= 0; i -= 1) {
      const m = g.messages[i];
      if (!m.content || !m.content.toLowerCase().includes(q)) continue;
      hits.push({
        kind: "group",
        groupId: g.id,
        msgId: m.id,
        title: g.name,
        badge: m.senderName || (m.role === "user" ? t("我") : t("群聊")),
        snippet: makeSearchSnippet(m.content, q),
        createdAtMs: m.createdAtMs,
      });
    }
  }

  for (const dc of state.cueDirectChats ?? []) {
    const pid = dc.providerId ?? "cue";
    const acc = accMap.get(`${pid}:${dc.accountUuid}`);
    const ext = extMap.get(dc.accountUuid);
    const prov = provMap.get(pid);
    const title = acc?.alias || ext?.name || dc.accountUuid;
    const badge = prov?.shortName || pid;

    for (let i = dc.messages.length - 1; i >= 0; i -= 1) {
      const m = dc.messages[i];
      if (!m.content || !m.content.toLowerCase().includes(q)) continue;
      hits.push({
        kind: "direct",
        providerId: pid,
        accountUuid: dc.accountUuid,
        topicId: null,
        msgId: m.id,
        title,
        badge,
        snippet: makeSearchSnippet(m.content, q),
        createdAtMs: m.createdAtMs,
      });
    }
    for (const topic of dc.archivedTopics ?? []) {
      for (let i = topic.messages.length - 1; i >= 0; i -= 1) {
        const m = topic.messages[i];
        if (!m.content || !m.content.toLowerCase().includes(q)) continue;
        hits.push({
          kind: "direct",
          providerId: pid,
          accountUuid: dc.accountUuid,
          topicId: topic.id,
          msgId: m.id,
          title: `${title} · ${topic.title}`,
          badge,
          snippet: makeSearchSnippet(m.content, q),
          createdAtMs: m.createdAtMs,
        });
      }
    }
  }

  hits.sort((a, b) => b.createdAtMs - a.createdAtMs);
  return hits.slice(0, limit);
}

function collectDashboardAlertItems(state: ManagerSnapshot): Array<{
  acc: AccountRecord;
  providerName: string;
  issueType: "logged_out" | "limited" | "cookie_expired" | "cookie_expiring" | "error";
  issueText: string;
  replacement: AccountRecord | null;
}> {
  const enabledProviders = new Map(
    state.providers.filter((p) => p.enabled).map((p) => [p.id, p])
  );
  const items: Array<{
    acc: AccountRecord;
    providerName: string;
    issueType: "logged_out" | "limited" | "cookie_expired" | "cookie_expiring" | "error";
    issueText: string;
    replacement: AccountRecord | null;
  }> = [];

  for (const acc of state.accounts) {
    const prov = enabledProviders.get(acc.providerId);
    if (!prov) continue;
    const pageError = findAccountPageError(state, acc);
    const presence = resolveAccountPresence(state, acc);
    const cookieInfo = formatCookieExpiry(acc);

    if (prov.isCustom) {
      if (pageError) {
        items.push({
          acc,
          providerName: localizeProviderShortName(prov),
          issueType: "error",
          issueText: tBackend(pageError),
          replacement: findBestAvailableAccount(state, acc.providerId, acc.uuid),
        });
      }
      continue;
    }

    if (acc.authState === "logged_out") {
      items.push({
        acc,
        providerName: localizeProviderShortName(prov),
        issueType: "logged_out",
        issueText: t("登录已失效"),
        replacement: findBestAvailableAccount(state, acc.providerId, acc.uuid),
      });
    } else if (pageError) {
      items.push({
        acc,
        providerName: localizeProviderShortName(prov),
        issueType: "error",
        issueText: tBackend(pageError),
        replacement: findBestAvailableAccount(state, acc.providerId, acc.uuid),
      });
    } else if (presence.state === "limited") {
      items.push({
        acc,
        providerName: localizeProviderShortName(prov),
        issueType: "limited",
        issueText: t("额度耗尽{0}", presence.resetText ? ` (${presence.resetText})` : ""),
        replacement: findBestAvailableAccount(state, acc.providerId, acc.uuid),
      });
    } else if (cookieInfo && (cookieInfo.tone === "expired" || cookieInfo.tone === "critical")) {
      items.push({
        acc,
        providerName: localizeProviderShortName(prov),
        issueType: cookieInfo.tone === "expired" ? "cookie_expired" : "cookie_expiring",
        issueText: cookieInfo.shortText,
        replacement: findBestAvailableAccount(state, acc.providerId, acc.uuid),
      });
    }
  }
  return items;
}

const syncingMsgIds = new Set<string>();

const THEME_STORAGE_KEY = "maam_theme_mode";
const systemDarkQuery = window.matchMedia("(prefers-color-scheme: dark)");
let themeMode: ThemeMode = loadSavedThemeMode();
let nativeLanguageUpdate = Promise.resolve();

function syncNativeLanguage(): Promise<void> {
  const language = getLanguage();
  document.title = t("叠号");
  nativeLanguageUpdate = nativeLanguageUpdate
    .then(() => invoke<void>("set_app_language", { language }))
    .catch(() => {});
  return nativeLanguageUpdate;
}

function loadSavedThemeMode(): ThemeMode {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === "light" || raw === "dark" || raw === "system") {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return "system";
}

function effectiveTheme(): "light" | "dark" {
  if (themeMode === "system") {
    return systemDarkQuery.matches ? "dark" : "light";
  }
  return themeMode;
}

function applyTheme(): void {
  const effective = effectiveTheme();
  document.documentElement.dataset.theme = effective;
  void invoke("set_app_theme", {
    mode: themeMode,
    effectiveDark: effective === "dark",
  }).catch(() => {});
}

function themeLabel(mode: ThemeMode): string {
  if (mode === "dark") return t("深色");
  if (mode === "light") return t("浅色");
  return t("跟随");
}

function themeIcon(mode: ThemeMode): string {
  if (mode === "dark") return ICON_THEME_DARK;
  if (mode === "light") return ICON_THEME_LIGHT;
  return ICON_THEME_SYSTEM;
}

function cycleThemeMode(): void {
  themeMode = themeMode === "system" ? "light" : themeMode === "light" ? "dark" : "system";
  try {
    localStorage.setItem(THEME_STORAGE_KEY, themeMode);
  } catch {
    // ignore storage errors
  }
  applyTheme();
  rerenderPreservingScroll();
}

applyTheme();

const APPEARANCE_STORAGE_KEY = "maam_appearance_v1";
const ACCENT_PRESETS: Array<{ label: string; color: string }> = [
  { label: "紫罗兰", color: "#6d28d9" },
  { label: "科技蓝", color: "#2563eb" },
  { label: "青碧", color: "#0891b2" },
  { label: "翠绿", color: "#10b981" },
  { label: "暖橙", color: "#f97316" },
  { label: "霓虹粉", color: "#ec4899" },
  { label: "极简灰", color: "#64748b" },
];

const DEFAULT_APPEARANCE: AppearanceConfig = {
  accent: "#2563eb",
  density: "comfortable",
  glassBlurPx: 28,
  reduceMotion: false,
  performanceMode: false,
};

function loadAppearanceConfig(): AppearanceConfig {
  try {
    const raw = localStorage.getItem(APPEARANCE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_APPEARANCE };
    const parsed = JSON.parse(raw) as Partial<AppearanceConfig>;
    const accent =
      typeof parsed.accent === "string" && /^#[0-9a-fA-F]{6}$/.test(parsed.accent.trim())
        ? parsed.accent.trim()
        : DEFAULT_APPEARANCE.accent;
    const density: AppearanceDensity = parsed.density === "compact" ? "compact" : "comfortable";
    const glassBlurPx = Number.isFinite(Number(parsed.glassBlurPx))
      ? Math.max(0, Math.min(60, Math.round(Number(parsed.glassBlurPx))))
      : DEFAULT_APPEARANCE.glassBlurPx;
    return {
      accent,
      density,
      glassBlurPx,
      reduceMotion: Boolean(parsed.reduceMotion),
      performanceMode: Boolean(parsed.performanceMode),
    };
  } catch {
    return { ...DEFAULT_APPEARANCE };
  }
}

let appearanceConfig: AppearanceConfig = loadAppearanceConfig();

function darkenHex(hex: string, ratio = 0.14): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return hex;
  const r = Math.max(0, Math.round(parseInt(clean.slice(0, 2), 16) * (1 - ratio)));
  const g = Math.max(0, Math.round(parseInt(clean.slice(2, 4), 16) * (1 - ratio)));
  const b = Math.max(0, Math.round(parseInt(clean.slice(4, 6), 16) * (1 - ratio)));
  return `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return `rgba(37, 99, 235, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function applyAppearance(): void {
  const rootEl = document.documentElement;
  rootEl.style.setProperty("--primary", appearanceConfig.accent);
  rootEl.style.setProperty("--primary-hover", darkenHex(appearanceConfig.accent, 0.14));
  rootEl.style.setProperty("--primary-soft", hexToRgba(appearanceConfig.accent, 0.14));
  rootEl.style.setProperty("--accent", appearanceConfig.accent);
  rootEl.style.setProperty("--glass-blur", `${appearanceConfig.glassBlurPx}px`);
  rootEl.dataset.density = appearanceConfig.density;
  rootEl.dataset.reduceMotion = appearanceConfig.reduceMotion ? "true" : "false";
  const forcePerf = Boolean((window as unknown as { __maamForcePerfMode?: boolean }).__maamForcePerfMode);
  rootEl.dataset.perfMode = appearanceConfig.performanceMode || forcePerf ? "true" : "false";
}

function updateAppearanceConfig(patch: Partial<AppearanceConfig>, rerender = true): void {
  appearanceConfig = {
    ...appearanceConfig,
    ...patch,
    glassBlurPx: Math.max(
      0,
      Math.min(60, Math.round(Number(patch.glassBlurPx ?? appearanceConfig.glassBlurPx)))
    ),
  };
  try {
    localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(appearanceConfig));
  } catch {
    // ignore storage errors
  }
  applyAppearance();
  if (rerender && snapshot) {
    rerenderPreservingScroll();
  }
}

applyAppearance();

systemDarkQuery.addEventListener("change", () => {
  if (themeMode === "system") {
    applyTheme();
    if (snapshot) {
      rerenderPreservingScroll();
    }
  }
});

const inFlightGroupApprovals = new Set<string>();
let snapshotEventSeq = 0;

let snapshot: ManagerSnapshot | null = null;
function isSnapshotNewerOrEqual(nextSnap: ManagerSnapshot): boolean {
  return !(
    snapshot &&
    typeof snapshot.stateVersion === "number" &&
    typeof nextSnap.stateVersion === "number" &&
    nextSnap.stateVersion < snapshot.stateVersion
  );
}
function acceptSnapshot(nextSnap: ManagerSnapshot): boolean {
  if (!isSnapshotNewerOrEqual(nextSnap)) {
    return false;
  }
  snapshot = nextSnap;
  return true;
}
let proLicenseStatus: ProLicenseStatusSnapshot | null = null;
let proPluginAvailable = false;
let accountAuthOpSeq = 0;
let hoverPrewarmTimer: number | null = null;

function sameSyncOrigin(a: string | undefined, b: string | undefined): boolean {
  const cleanA = (a || "").trim().replace(/\/+$/, "").toLowerCase();
  const cleanB = (b || "").trim().replace(/\/+$/, "").toLowerCase();
  return Boolean(cleanA && cleanB && cleanA === cleanB);
}

function shouldShowOfficialSyncPanel(state: ManagerSnapshot): boolean {
  const acct = state.cloudAccount;
  if (!acct?.loggedIn || !acct.isOfficial) return false;
  const w = state.settings.webdav;
  if (!w || !w.url?.trim()) return true;
  if (w.provider === "self_hosted" && sameSyncOrigin(w.url, acct.serverUrl)) return true;
  const hasOtherCreds = Boolean(w.authToken?.trim() || w.password?.trim() || w.autoSyncEnabled);
  return !hasOtherCreds;
}

async function syncProLicenseStatus(syncFromAccount = false): Promise<ProLicenseStatusSnapshot | null> {
  try {
    const cmd = syncFromAccount
      ? "plugin:pro|sync_pro_license_from_account"
      : "plugin:pro|get_pro_license_status";
    const status = await invoke<ProLicenseStatusSnapshot>(cmd);
    proPluginAvailable = true;
    proLicenseStatus = status;
    return status;
  } catch (err) {
    const msg = String(err || "");
    if (syncFromAccount && proPluginAvailable) {
      return proLicenseStatus;
    }
    if (!msg.includes("plugin:pro") && !msg.includes("not found") && !msg.includes("unknown")) {
      proPluginAvailable = true;
    }
    return null;
  }
}

function isEffectiveAccountPro(state: ManagerSnapshot): boolean {
  const acct = state.cloudAccount;
  const acctPro =
    Boolean(acct?.loggedIn) &&
    acct?.plan?.toLowerCase() === "pro" &&
    (!acct.planExpiresAtMs || acct.planExpiresAtMs > Date.now());
  const licPro = Boolean(proLicenseStatus?.mode === "licensed" && proLicenseStatus?.active);
  return acctPro || licPro;
}

function shouldShowProAccountUi(_state: ManagerSnapshot): boolean {
  return Boolean(
    proLicenseStatus?.showProUi ||
      proLicenseStatus?.enforced ||
      proLicenseStatus?.mode === "locked"
  );
}

function formatAccountExpiryLabel(ms: number | null | undefined): string {
  if (!ms || ms <= 0) return "";
  try {
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleDateString();
  } catch {
    return "";
  }
}

function formatDevicePlatformTag(raw: string): string {
  const clean = (raw || "").trim().toLowerCase();
  if (clean === "macos") return "macOS";
  if (clean === "windows") return "Windows";
  if (clean === "android") return "Android";
  if (clean === "ios") return "iOS";
  if (clean === "linux") return "Linux";
  return raw || "-";
}

function formatLastSeenTime(ms: number): string {
  if (!ms || ms <= 0) return "";
  const diff = Math.max(0, Date.now() - ms);
  if (diff < 60_000) return t("刚刚");
  if (diff < 3_600_000) return t("{0} 分钟前", Math.floor(diff / 60_000));
  if (diff < 86_400_000) return t("{0} 小时前", Math.floor(diff / 3_600_000));
  return t("{0} 天前", Math.floor(diff / 86_400_000));
}

function clearHoverPrewarmTimer(): void {
  if (hoverPrewarmTimer !== null) {
    window.clearTimeout(hoverPrewarmTimer);
    hoverPrewarmTimer = null;
  }
}

let modal: ModalMode = { kind: "none" };
let modalReturnStack: ModalMode[] = [];
let optimisticSwitching: AccountKey | null = null;
let busy = false;
let viewMode: "provider" | "groups" = "provider";
let mobileGroupListOpen = false;
export type MobileTab = "messages" | "contacts" | "me";
let mobileTab: MobileTab = "messages";
let mobileQuickMenuOpen = false;
let mobileContactQuery = "";
let mobileMessagesQuery = "";
let mobileGroupToolsOpen = false;
const MOBILE_COLLAPSED_GROUPS_KEY = "maam.mobile.collapsedGroups";
const DESKTOP_COLLAPSED_GROUPS_KEY = "maam.desktop.collapsedGroups";
const DESKTOP_PINNED_IDS_KEY = "maam.desktop.pinnedIds";
const DESKTOP_CHAT_SORT_MODE_KEY = "maam.desktop.chatSortMode";
const DESKTOP_CHAT_ORDER_KEY = "maam.desktop.chatOrder";
const CHAT_LAST_TOUCH_MS_KEY = "maam.chat.lastTouchMs";
const DESKTOP_SIDEBAR_LAYOUT_KEY = "maam_desktop_sidebar_layout_v1";
const DESKTOP_SPLIT_SOCIAL_KEY = "maam_desktop_split_social_v1";
const DESKTOP_SPLIT_VIEW_MODE_KEY = "maam_desktop_split_view_mode_v1";
const DESKTOP_SPLIT_WIDTH_KEY = "maam_desktop_split_width_v1";
const DESKTOP_SPLIT_SOCIAL_LIST_KEY = "maam_desktop_split_social_list_v1";
const DESKTOP_SOCIAL_SWITCH_MODE_KEY = "maam_desktop_social_switch_mode_v1";
const DESKTOP_SOCIAL_ENABLED_KEY = "maam_desktop_social_enabled_v1";
const SYNC_INCLUDE_PROXY_KEY = "maam_sync_include_proxy";
const SYNC_INCLUDE_FULL_CONFIG_KEY = "maam_sync_include_full_config_v1";
const DESKTOP_RAIL_DEFAULT_W = 60;
const DESKTOP_RAIL_MIN_W = 52;
const DESKTOP_RAIL_MAX_W = 124;
const DESKTOP_RAIL_COLLAPSE_THRESHOLD = 36;
const DESKTOP_LIST_DEFAULT_W = 268;
const DESKTOP_LIST_MIN_W = 180;
const DESKTOP_LIST_MAX_W = 400;
const DESKTOP_LIST_COLLAPSE_THRESHOLD = 130;

const REPLY_SOUND_PRESETS = [
  { id: "crystal", label: "清脆琉璃", src: "/sounds/crystal.mp3" },
  { id: "pop", label: "轻快气泡", src: "/sounds/pop.mp3" },
  { id: "marimba", label: "温暖木琴", src: "/sounds/marimba.mp3" },
  { id: "piano", label: "柔和钢琴", src: "/sounds/piano.mp3" },
] as const;

function resolveReplySoundPreset(id?: string | null) {
  const normalized = (id || "").trim().toLowerCase();
  return REPLY_SOUND_PRESETS.find((item) => item.id === normalized) ?? REPLY_SOUND_PRESETS[0];
}

let sharedNotifyAudioCtx: AudioContext | null = null;
let sharedNotifyAudioEl: HTMLAudioElement | null = null;
let sharedNotifyAudioStopTimer: number | null = null;
let lastReplySoundAt = 0;

function ensureNotifyAudioContext(): AudioContext | null {
  try {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    if (!sharedNotifyAudioCtx || sharedNotifyAudioCtx.state === "closed") {
      sharedNotifyAudioCtx = new Ctor();
    }
    if (sharedNotifyAudioCtx.state === "suspended") {
      void sharedNotifyAudioCtx.resume().catch(() => {});
    }
    return sharedNotifyAudioCtx;
  } catch {
    return null;
  }
}

async function playBuiltInChime(vol: number): Promise<void> {
  const ctx = ensureNotifyAudioContext();
  if (!ctx || vol <= 0) return;
  if (ctx.state === "suspended") {
    try {
      await ctx.resume();
    } catch {
    }
  }
  const t0 = ctx.currentTime;
  const master = ctx.createGain();
  master.gain.setValueAtTime(1, t0);
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.setValueAtTime(-12, t0);
  compressor.knee.setValueAtTime(12, t0);
  compressor.ratio.setValueAtTime(6, t0);
  master.connect(compressor);
  compressor.connect(ctx.destination);

  const playNote = (
    freq: number,
    startOffset: number,
    duration: number,
    mainPeak: number,
    harmonicPeak: number
  ) => {
    const osc = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const g1 = ctx.createGain();
    const g2 = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, t0 + startOffset);
    osc2.type = "sine";
    osc2.frequency.setValueAtTime(freq * 2, t0 + startOffset);

    g1.gain.setValueAtTime(0.0001, t0 + startOffset);
    g1.gain.exponentialRampToValueAtTime(Math.max(0.001, mainPeak), t0 + startOffset + 0.014);
    g1.gain.exponentialRampToValueAtTime(0.0001, t0 + startOffset + duration);

    g2.gain.setValueAtTime(0.0001, t0 + startOffset);
    g2.gain.exponentialRampToValueAtTime(Math.max(0.001, harmonicPeak), t0 + startOffset + 0.012);
    g2.gain.exponentialRampToValueAtTime(0.0001, t0 + startOffset + duration * 0.85);

    osc.connect(g1);
    osc2.connect(g2);
    g1.connect(master);
    g2.connect(master);
    osc.start(t0 + startOffset);
    osc2.start(t0 + startOffset);
    osc.stop(t0 + startOffset + duration + 0.03);
    osc2.stop(t0 + startOffset + duration + 0.03);
  };

  playNote(880, 0, 0.18, 0.58 * vol, 0.24 * vol);
  playNote(1318.51, 0.11, 0.28, 0.62 * vol, 0.24 * vol);
}

function playReplyNotificationSound(
  force = false,
  override?: { volume?: number; preset?: string | null; customDataUrl?: string | null }
): void {
  const now = Date.now();
  if (!force && now - lastReplySoundAt < 1200) return;
  lastReplySoundAt = now;

  const rawVol = override?.volume ?? snapshot?.settings?.replySoundVolume ?? 85;
  const vol = Math.max(0, Math.min(100, rawVol)) / 100;
  if (vol <= 0) return;

  const customDataUrl =
    override && "customDataUrl" in override
      ? override.customDataUrl ?? null
      : snapshot?.settings?.replySoundCustomDataUrl ?? null;

  const preset = resolveReplySoundPreset(
    override && "preset" in override ? override.preset : snapshot?.settings?.replySoundPreset
  );
  const audioSrc =
    customDataUrl && customDataUrl.startsWith("data:audio/") ? customDataUrl : preset.src;

  void (async () => {
    try {
      if (sharedNotifyAudioStopTimer !== null) {
        clearTimeout(sharedNotifyAudioStopTimer);
        sharedNotifyAudioStopTimer = null;
      }
      if (sharedNotifyAudioEl) {
        sharedNotifyAudioEl.pause();
        sharedNotifyAudioEl.currentTime = 0;
      }
      const audio = new Audio(audioSrc);
      audio.volume = vol;
      sharedNotifyAudioEl = audio;
      sharedNotifyAudioStopTimer = window.setTimeout(() => {
        if (sharedNotifyAudioEl === audio) {
          audio.pause();
          audio.currentTime = 0;
        }
        sharedNotifyAudioStopTimer = null;
      }, 4000);
      await audio.play();
      return;
    } catch {
    }
    try {
      const ctx = ensureNotifyAudioContext();
      if (ctx) {
        if (ctx.state === "suspended") await ctx.resume();
        const res = await fetch(audioSrc);
        const buf = await res.arrayBuffer();
        const decoded = await ctx.decodeAudioData(buf);
        const src = ctx.createBufferSource();
        src.buffer = decoded;
        const gain = ctx.createGain();
        gain.gain.value = vol;
        src.connect(gain);
        gain.connect(ctx.destination);
        src.start(0, 0, Math.min(4, decoded.duration || 4));
        return;
      }
    } catch {
    }
    await playBuiltInChime(vol);
  })();
}

type DesktopSidebarLayout = {
  railVisible: boolean;
  listVisible: boolean;
  railWidth: number;
  listWidth: number;
};

function loadDesktopSidebarLayout(): DesktopSidebarLayout {
  const def: DesktopSidebarLayout = {
    railVisible: true,
    listVisible: true,
    railWidth: DESKTOP_RAIL_DEFAULT_W,
    listWidth: DESKTOP_LIST_DEFAULT_W,
  };
  try {
    const raw = localStorage.getItem(DESKTOP_SIDEBAR_LAYOUT_KEY);
    if (!raw) return def;
    const p = JSON.parse(raw) as Partial<DesktopSidebarLayout>;
    return {
      railVisible: typeof p.railVisible === "boolean" ? p.railVisible : true,
      listVisible: typeof p.listVisible === "boolean" ? p.listVisible : true,
      railWidth:
        typeof p.railWidth === "number" && Number.isFinite(p.railWidth)
          ? Math.max(DESKTOP_RAIL_MIN_W, Math.min(DESKTOP_RAIL_MAX_W, Math.round(p.railWidth)))
          : DESKTOP_RAIL_DEFAULT_W,
      listWidth:
        typeof p.listWidth === "number" && Number.isFinite(p.listWidth)
          ? Math.max(DESKTOP_LIST_MIN_W, Math.min(DESKTOP_LIST_MAX_W, Math.round(p.listWidth)))
          : DESKTOP_LIST_DEFAULT_W,
    };
  } catch {
    return def;
  }
}

let desktopSidebarLayout: DesktopSidebarLayout = loadDesktopSidebarLayout();
let desktopLayoutAnimTimer: number | null = null;
let desktopBackendWidthRaf: number | null = null;
let desktopStageResizeObserver: ResizeObserver | null = null;
let observedDesktopStageEl: HTMLElement | null = null;
let lastSyncedDesktopLayoutKey = "";

function attachDesktopStageResizeObserver(): void {
  if (typeof ResizeObserver === "undefined" || !snapshot || isMobilePlatform(snapshot.platform)) {
    return;
  }
  const stageEl =
    document.querySelector<HTMLElement>(".wx-workspace-body > .wx-stage") ??
    document.querySelector<HTMLElement>(".glass-split-stage > .wx-stage") ??
    document.querySelector<HTMLElement>(".wx-stage");
  if (!stageEl) {
    desktopStageResizeObserver?.disconnect();
    observedDesktopStageEl = null;
    return;
  }
  if (observedDesktopStageEl === stageEl && desktopStageResizeObserver) return;
  desktopStageResizeObserver?.disconnect();
  desktopStageResizeObserver = new ResizeObserver(() => {
    syncDesktopLeftPaneWidthToBackend(false);
  });
  desktopStageResizeObserver.observe(stageEl);
  observedDesktopStageEl = stageEl;
}

function saveDesktopSidebarLayout(): void {
  try {
    localStorage.setItem(DESKTOP_SIDEBAR_LAYOUT_KEY, JSON.stringify(desktopSidebarLayout));
  } catch {
  }
}

function getEffectiveRailWidth(): number {
  return desktopSidebarLayout.railVisible ? 62 : 0;
}

function getEffectiveListWidth(): number {
  const raw = desktopSidebarLayout.listVisible ? desktopSidebarLayout.listWidth : 0;
  if (raw <= 0) return 0;
  const vw = window.innerWidth;
  if (Number.isFinite(vw) && vw > 320) {
    const rw = getEffectiveRailWidth();
    const maxList = Math.max(0, Math.floor(vw - rw - 260));
    return Math.min(raw, maxList);
  }
  return raw;
}

function getDesktopLeftPaneWidth(): number {
  return getEffectiveRailWidth() + getEffectiveListWidth();
}

const UI_ZOOM_MIN = 70;
const UI_ZOOM_MAX = 150;
const UI_ZOOM_STEP = 5;
const UI_ZOOM_PRESETS = [80, 90, 100, 110, 125] as const;

function clampUiZoomPercent(v?: number | null): number {
  const raw = Number(v);
  if (!Number.isFinite(raw)) return 100;
  return Math.max(UI_ZOOM_MIN, Math.min(UI_ZOOM_MAX, Math.round(raw)));
}

function syncAndroidDocumentZoom(zoomPercent: number): void {
  if (snapshot?.platform !== "android") return;
  const clamped = Math.max(75, Math.min(140, clampUiZoomPercent(zoomPercent)));
  document.documentElement.style.zoom = clamped === 100 ? "" : String(clamped / 100);
}

function scheduleDesktopLayoutSyncAfterZoom(): void {
  if (!snapshot || isMobilePlatform(snapshot.platform)) return;
  lastSyncedDesktopLayoutKey = "";
  requestAnimationFrame(() => {
    syncDesktopLeftPaneWidthToBackend(true);
  });
  window.setTimeout(() => {
    lastSyncedDesktopLayoutKey = "";
    syncDesktopLeftPaneWidthToBackend(true);
  }, 80);
}

async function applyFrontendUiZoom(zoomPercent: number, persist: boolean): Promise<void> {
  const clamped = clampUiZoomPercent(zoomPercent);
  syncAndroidDocumentZoom(clamped);
  try {
    const nextSnap = await invoke<ManagerSnapshot>("set_ui_zoom", {
      zoomPercent: clamped,
      persist,
    });
    if (persist) {
      snapshot = nextSnap;
      syncViewModeFromSnapshot(nextSnap);
      if (modal.kind === "settings") {
        modal.uiZoomPercent = clamped;
      }
      rerenderPreservingScroll();
    }
  } catch {
  }
  scheduleDesktopLayoutSyncAfterZoom();
}

function syncDesktopLeftPaneWidthToBackend(immediate = false): void {
  if (!snapshot || isMobilePlatform(snapshot.platform)) return;
  const push = () => {
    desktopBackendWidthRaf = null;
    if (!snapshot || isMobilePlatform(snapshot.platform)) return;
    const stageEl =
      document.querySelector<HTMLElement>(".wx-workspace-body > .wx-stage") ??
      document.querySelector<HTMLElement>(".glass-split-stage > .wx-stage") ??
      document.querySelector<HTMLElement>(".wx-stage");
    const headerEl =
      stageEl?.querySelector<HTMLElement>(".wx-stage-header") ??
      document.querySelector<HTMLElement>(".wx-stage-header") ??
      document.querySelector<HTMLElement>(".glass-topbar");
    const stageRect = stageEl ? stageEl.getBoundingClientRect() : null;
    const vw = Number.isFinite(window.innerWidth) ? window.innerWidth : 0;
    const vh = Number.isFinite(window.innerHeight) ? window.innerHeight : 0;
    if (document.visibilityState === "hidden" || vw < 200 || vh < 200) {
      return;
    }
    if (stageRect && (stageRect.width < 40 || stageRect.height < 40)) {
      return;
    }
    if (window.scrollX !== 0 || window.scrollY !== 0) {
      window.scrollTo(0, 0);
    }
    if (document.documentElement.scrollTop !== 0) {
      document.documentElement.scrollTop = 0;
    }
    if (document.body.scrollTop !== 0) {
      document.body.scrollTop = 0;
    }
    const rawWidth = stageRect ? stageRect.left + 1 : getDesktopLeftPaneWidth();
    const headerBottom = headerEl ? headerEl.getBoundingClientRect().bottom : 130;
    const rawTop = stageRect ? Math.max(headerBottom, stageRect.top + 1) : headerBottom;
    const rawRightInset = stageRect && vw > 0 ? vw - stageRect.right + 1 : 15;
    const rawBottomInset = stageRect && vh > 0 ? vh - stageRect.bottom + 1 : 15;
    const width = Number.isFinite(rawWidth) ? Math.max(0, rawWidth) : getDesktopLeftPaneWidth();
    const topOffset = Number.isFinite(rawTop) && rawTop > 0 ? rawTop : 130;
    const rightInset = Number.isFinite(rawRightInset) ? Math.max(0, rawRightInset) : 15;
    const bottomInset = Number.isFinite(rawBottomInset) ? Math.max(0, rawBottomInset) : 15;
    const key = `${width.toFixed(1)}|${topOffset.toFixed(1)}|${rightInset.toFixed(1)}|${bottomInset.toFixed(1)}|${vw.toFixed(1)}|${vh.toFixed(1)}`;
    if (lastSyncedDesktopLayoutKey === key) return;
    lastSyncedDesktopLayoutKey = key;
    void invoke<void>("set_desktop_left_pane_width", {
      width,
      topOffset,
      rightInset,
      bottomInset,
      viewportWidth: vw > 0 ? vw : undefined,
      viewportHeight: vh > 0 ? vh : undefined,
    }).catch(() => {});
  };
  if (immediate) {
    if (desktopBackendWidthRaf !== null) {
      cancelAnimationFrame(desktopBackendWidthRaf);
      desktopBackendWidthRaf = null;
    }
    push();
    return;
  }
  if (desktopBackendWidthRaf === null) {
    desktopBackendWidthRaf = requestAnimationFrame(push);
  }
}

function applyDesktopSidebarDom(animate = false): void {
  const shell = document.querySelector<HTMLElement>(".desktop-shell.wx-desktop");
  if (!shell) return;
  if (desktopLayoutAnimTimer !== null) {
    clearTimeout(desktopLayoutAnimTimer);
    desktopLayoutAnimTimer = null;
  }
  if (animate) {
    shell.classList.add("wx-layout-animating");
    desktopLayoutAnimTimer = window.setTimeout(() => {
      shell.classList.remove("wx-layout-animating");
      desktopLayoutAnimTimer = null;
      lastSyncedDesktopLayoutKey = "";
      syncDesktopLeftPaneWidthToBackend(true);
    }, 180);
  } else {
    shell.classList.remove("wx-layout-animating");
  }

  const rw = getEffectiveRailWidth();
  const lw = getEffectiveListWidth();
  const isMac = snapshot?.platform === "macos";
  const topbarPl = isMac ? 92 : 14;
  const listSearchPl = 10;
  const stageHeaderPl = 14;

  shell.style.setProperty("--wx-rail-w", `${rw}px`);
  shell.style.setProperty("--wx-list-w", `${lw}px`);
  shell.style.setProperty("--wx-topbar-pl", `${topbarPl}px`);
  shell.style.setProperty("--wx-list-search-pl", `${listSearchPl}px`);
  shell.style.setProperty("--wx-stage-header-pl", `${stageHeaderPl}px`);

  const rail = shell.querySelector<HTMLElement>(".wx-left-rail");
  if (rail) {
    rail.classList.toggle("is-collapsed", !desktopSidebarLayout.railVisible);
    rail.classList.toggle("is-compact", rw > 0 && rw <= 58);
    rail.classList.toggle("is-wide", rw >= 95);
  }
  const railResizer = shell.querySelector<HTMLElement>("#wx-rail-resizer");
  if (railResizer) {
    railResizer.style.display = desktopSidebarLayout.railVisible ? "" : "none";
  }

  const listCol = shell.querySelector<HTMLElement>(".wx-middle-col");
  if (listCol) {
    listCol.classList.toggle("is-collapsed", !desktopSidebarLayout.listVisible);
    listCol.classList.toggle("is-narrow", lw > 0 && lw < 215);
  }
  const listResizer = shell.querySelector<HTMLElement>("#wx-list-resizer");
  if (listResizer) {
    listResizer.style.display = desktopSidebarLayout.listVisible ? "" : "none";
  }

  shell.querySelectorAll<HTMLElement>("[data-toggle-desktop-pane='rail']").forEach((btn) => {
    btn.classList.toggle("active", desktopSidebarLayout.railVisible);
  });
  shell.querySelectorAll<HTMLElement>("[data-toggle-desktop-pane='list']").forEach((btn) => {
    const visible = desktopSidebarLayout.listVisible;
    const label = visible ? t("收起左侧列表") : t("展开左侧列表");
    btn.classList.toggle("active", visible);
    btn.setAttribute("aria-expanded", String(visible));
    btn.setAttribute("aria-label", label);
    btn.title = label;
  });
  attachDesktopStageResizeObserver();
}

function loadStringSetStorage(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function saveStringSetStorage(key: string, values: Set<string>): void {
  try {
    localStorage.setItem(key, JSON.stringify([...values]));
  } catch {
    // ignore storage errors
  }
}

const CHAT_PLATFORM_FILTER_KEY = "maam_chat_platform_filter_v1";
const CHAT_FILTER_PREFS_STORAGE_KEY = "maam_chat_filter_prefs_v1";
type ChatFilterPrefs = {
  order: string[];
  hidden: string[];
};
let chatPlatformFilter: string = (() => {
  try {
    return localStorage.getItem(CHAT_PLATFORM_FILTER_KEY) || "all";
  } catch {
    return "all";
  }
})();
let chatFilterPrefs: ChatFilterPrefs = (() => {
  try {
    const raw = localStorage.getItem(CHAT_FILTER_PREFS_STORAGE_KEY);
    if (!raw) return { order: [], hidden: [] };
    const parsed = JSON.parse(raw) as Partial<ChatFilterPrefs> | null;
    return {
      order: Array.isArray(parsed?.order)
        ? parsed.order.filter((x): x is string => typeof x === "string" && x !== "all")
        : [],
      hidden: Array.isArray(parsed?.hidden)
        ? parsed.hidden.filter((x): x is string => typeof x === "string" && x !== "all")
        : [],
    };
  } catch {
    return { order: [], hidden: [] };
  }
})();
let lastChatFilterBarScrollLeft = 0;

function saveChatFilterPrefs(next: ChatFilterPrefs): void {
  chatFilterPrefs = {
    order: next.order.filter((x) => x !== "all"),
    hidden: next.hidden.filter((x) => x !== "all"),
  };
  try {
    localStorage.setItem(CHAT_FILTER_PREFS_STORAGE_KEY, JSON.stringify(chatFilterPrefs));
  } catch {
    // ignore storage errors
  }
}

function setChatPlatformFilter(next: string): void {
  chatPlatformFilter = next;
  try {
    localStorage.setItem(CHAT_PLATFORM_FILTER_KEY, next);
  } catch {
    // ignore storage errors
  }
}

const mobileCollapsedGroups = new Set<string>(loadStringSetStorage(MOBILE_COLLAPSED_GROUPS_KEY));
export type DesktopTab = "chats" | "contacts" | "pools" | "notes" | (string & {});
let desktopTab: DesktopTab = "chats";
let desktopSearchQuery = "";
let desktopQuickMenuOpen = false;
let desktopDrawerOpen = false;
export type DesktopSplitViewMode = "both" | "left" | "right";
let desktopSplitViewMode: DesktopSplitViewMode = (() => {
  try {
    const saved = localStorage.getItem(DESKTOP_SPLIT_VIEW_MODE_KEY);
    if (saved === "both" || saved === "left" || saved === "right") return saved;
    return localStorage.getItem(DESKTOP_SPLIT_SOCIAL_KEY) === "0" ? "left" : "both";
  } catch {
    return "both";
  }
})();
let desktopSplitSocialWidth = (() => {
  try {
    const n = Number(localStorage.getItem(DESKTOP_SPLIT_WIDTH_KEY));
    return Number.isFinite(n) ? Math.max(320, Math.min(960, Math.round(n))) : 460;
  } catch {
    return 460;
  }
})();
let desktopSplitSocialListVisible = (() => {
  try {
    const raw = localStorage.getItem(DESKTOP_SPLIT_SOCIAL_LIST_KEY);
    if (raw === "1") return true;
    if (raw === "0") return false;
  } catch {}
  return typeof window !== "undefined" ? window.innerWidth >= 1120 : true;
})();
let desktopSplitSocialSearchQuery = "";
export type DesktopSocialSwitchMode = "split" | "rail";
let desktopSocialEnabled = (() => {
  try {
    return localStorage.getItem(DESKTOP_SOCIAL_ENABLED_KEY) === "1";
  } catch {
    return false;
  }
})();
let desktopSocialSwitchMode: DesktopSocialSwitchMode = (() => {
  try {
    return localStorage.getItem(DESKTOP_SOCIAL_SWITCH_MODE_KEY) === "rail" ? "rail" : "split";
  } catch {
    return "split";
  }
})();
function setDesktopSocialEnabled(enabled: boolean): void {
  if (desktopSocialEnabled === enabled) return;
  desktopSocialEnabled = enabled;
  try {
    localStorage.setItem(DESKTOP_SOCIAL_ENABLED_KEY, enabled ? "1" : "0");
  } catch {}
  const rawSplitTab = findRawSplitExtensionTab();
  if (!enabled) {
    if (rawSplitTab && desktopTab === rawSplitTab.id) {
      changeDesktopTab("chats");
    }
  } else if (desktopSocialSwitchMode === "split" && snapshot && isDesktopSplitSocialActive()) {
    rawSplitTab?.onSplitActivate?.(buildDesktopExtensionContext(snapshot));
  }
  desktopRailAiPage = 0;
  lastSyncedDesktopLayoutKey = "";
  syncDesktopOverlayActive();
  rerenderPreservingScroll();
  syncDesktopLeftPaneWidthToBackend(true);
}
function setDesktopSocialSwitchMode(next: DesktopSocialSwitchMode): void {
  if (desktopSocialSwitchMode === next) return;
  desktopSocialSwitchMode = next;
  try {
    localStorage.setItem(DESKTOP_SOCIAL_SWITCH_MODE_KEY, next);
  } catch {}
  const splitTab = findSplitExtensionTab();
  if (next === "rail") {
    if (splitTab && desktopTab === "chats" && desktopSplitViewMode === "right") {
      changeDesktopTab(splitTab.id);
      if (snapshot) {
        splitTab.onSelect?.(buildDesktopExtensionContext(snapshot));
      }
    }
  } else {
    if (splitTab && desktopTab === splitTab.id) {
      changeDesktopTab("chats");
      if (desktopSplitViewMode === "left") {
        desktopSplitViewMode = "both";
        saveDesktopSplitSocialState();
      }
    }
    if (snapshot && splitTab && isDesktopSplitSocialActive()) {
      splitTab.onSplitActivate?.(buildDesktopExtensionContext(snapshot));
    }
  }
  desktopRailAiPage = 0;
  lastSyncedDesktopLayoutKey = "";
  syncDesktopOverlayActive();
  rerenderPreservingScroll();
  syncDesktopLeftPaneWidthToBackend(true);
}
function saveDesktopSplitSocialState(): void {
  try {
    localStorage.setItem(DESKTOP_SPLIT_VIEW_MODE_KEY, desktopSplitViewMode);
    localStorage.setItem(DESKTOP_SPLIT_SOCIAL_KEY, desktopSplitViewMode === "left" ? "0" : "1");
    localStorage.setItem(DESKTOP_SPLIT_WIDTH_KEY, String(desktopSplitSocialWidth));
    localStorage.setItem(DESKTOP_SPLIT_SOCIAL_LIST_KEY, desktopSplitSocialListVisible ? "1" : "0");
  } catch {}
}
function changeDesktopTab(next: DesktopTab): void {
  const prev = desktopTab;
  desktopTab = next;
  if (prev !== next && snapshot) {
    findDesktopExtensionTab(prev)?.onDeselect?.(buildDesktopExtensionContext(snapshot));
  }
}

function findRawSplitExtensionTab() {
  return getDesktopExtensionTabs().find((tab) => typeof tab.renderSplitStage === "function");
}

function findSplitExtensionTab() {
  return desktopSocialEnabled ? findRawSplitExtensionTab() : undefined;
}

function findRailExtensionTab() {
  if (!desktopSocialEnabled) return undefined;
  return getDesktopExtensionTabs().find((tab) => typeof tab.renderRailItems === "function");
}

function isDesktopSplitWorkspaceActive(): boolean {
  if (!snapshot || isMobilePlatform(snapshot.platform)) return false;
  if (desktopSocialSwitchMode === "rail") return false;
  const splitTab = findSplitExtensionTab();
  if (!splitTab || desktopTab !== "chats") {
    return false;
  }
  return window.innerWidth >= 880;
}
function isDesktopSplitLeftVisible(): boolean {
  return !isDesktopSplitWorkspaceActive() || desktopSplitViewMode !== "right";
}
function isDesktopSplitRightVisible(): boolean {
  return isDesktopSplitWorkspaceActive() && desktopSplitViewMode !== "left";
}
function isDesktopSplitSocialActive(): boolean {
  return isDesktopSplitRightVisible();
}
function setDesktopSplitViewMode(next: DesktopSplitViewMode): void {
  if (!snapshot || isMobilePlatform(snapshot.platform)) return;
  if (next !== "left" && window.innerWidth < 880) {
    snapshot = { ...snapshot, notice: t("当前窗口较窄，请拉宽窗口后使用分屏") };
    rerenderPreservingScroll();
    return;
  }
  const splitTab = findSplitExtensionTab();
  if (desktopTab !== "chats") {
    changeDesktopTab("chats");
  }
  desktopSplitViewMode = next;
  saveDesktopSplitSocialState();
  if (next !== "left" && splitTab) {
    splitTab.onSplitActivate?.(buildDesktopExtensionContext(snapshot));
  }
  lastSyncedDesktopLayoutKey = "";
  syncDesktopOverlayActive();
  rerenderPreservingScroll();
  syncDesktopLeftPaneWidthToBackend(true);
}
function computeDesktopSplitLayout(): {
  effectiveListVisible: boolean;
  rightExtra: number;
  maxAllowed: number;
  minPaneW: number;
  splitWidth: number;
} {
  const rightRailSpace = 76;
  if (!isDesktopSplitRightVisible()) {
    return {
      effectiveListVisible: false,
      rightExtra: rightRailSpace,
      maxAllowed: 960,
      minPaneW: 260,
      splitWidth: desktopSplitSocialWidth,
    };
  }
  const leftVisible = isDesktopSplitLeftVisible();
  const leftW = leftVisible ? getDesktopLeftPaneWidth() : 0;
  const minStageW = leftVisible ? 280 : 0;
  const availWithList = window.innerWidth - leftW - minStageW - rightRailSpace - 230;
  const effectiveListVisible = desktopSplitSocialListVisible && availWithList >= 260;
  const rightExtra = rightRailSpace + (effectiveListVisible ? 230 : 0);
  const avail = window.innerWidth - leftW - minStageW - rightExtra;
  const maxAllowed = Math.max(220, Math.min(960, avail));
  const minPaneW = Math.min(260, maxAllowed);
  const splitWidth = Math.max(minPaneW, Math.min(desktopSplitSocialWidth, maxAllowed));
  return { effectiveListVisible, rightExtra, maxAllowed, minPaneW, splitWidth };
}
let groupTargetPopoverOpen = false;
const groupTaskSummaryExpanded: Record<string, boolean> = {};
let groupStoppingId = "";
export type DesktopChatSortMode = "manual" | "recent";
function loadDesktopChatSortMode(): DesktopChatSortMode {
  try {
    return localStorage.getItem(DESKTOP_CHAT_SORT_MODE_KEY) === "manual" ? "manual" : "recent";
  } catch {
    return "recent";
  }
}
function saveDesktopChatSortMode(mode: DesktopChatSortMode): void {
  try {
    localStorage.setItem(DESKTOP_CHAT_SORT_MODE_KEY, mode);
  } catch {}
}
function loadChatLastTouchMap(): Record<string, number> {
  try {
    const raw = localStorage.getItem(CHAT_LAST_TOUCH_MS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "number" && Number.isFinite(v) && v > 0) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}
let chatLastTouchMs: Record<string, number> = loadChatLastTouchMap();
function touchChatActivity(entryId: string, ts = Date.now()): void {
  if (!entryId || !Number.isFinite(ts) || ts <= 0) return;
  if ((chatLastTouchMs[entryId] ?? 0) >= ts) return;
  chatLastTouchMs[entryId] = ts;
  const entries = Object.entries(chatLastTouchMs);
  if (entries.length > 200) {
    entries.sort((a, b) => b[1] - a[1]);
    chatLastTouchMs = Object.fromEntries(entries.slice(0, 200));
  }
  try {
    localStorage.setItem(CHAT_LAST_TOUCH_MS_KEY, JSON.stringify(chatLastTouchMs));
  } catch {}
}
function latestMessageTimestamp(messages?: Array<{ createdAtMs?: number }>): number {
  if (!messages || messages.length === 0) return 0;
  let maxTs = 0;
  for (const m of messages) {
    if (typeof m.createdAtMs === "number" && m.createdAtMs > maxTs) {
      maxTs = m.createdAtMs;
    }
  }
  return maxTs;
}
function loadDesktopChatOrder(): string[] {
  try {
    const raw = localStorage.getItem(DESKTOP_CHAT_ORDER_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
function saveDesktopChatOrder(order: string[]): void {
  try {
    localStorage.setItem(DESKTOP_CHAT_ORDER_KEY, JSON.stringify(order));
  } catch {}
}

function collectAllChatEntryIds(state: ManagerSnapshot | null | undefined): string[] {
  if (!state) return [];
  const ids: string[] = [];
  for (const g of state.groupChats) ids.push(`group:${g.id}`);
  for (const acc of state.accounts) ids.push(`acc:${acc.providerId}:${acc.uuid}`);
  for (const ext of getDirectListExternalAgents(state)) ids.push(`ext:${ext.id}`);
  return ids;
}

function sortChatEntries<
  T extends { id: string; pinned: boolean; orderRank: number; timeMs: number; activityMs: number }
>(entries: T[]): void {
  const orderIndexMap = new Map<string, number>();
  desktopChatOrder.forEach((entryId, idx) => orderIndexMap.set(entryId, idx));
  const compareManual = (a: T, b: T): number => {
    const ai = orderIndexMap.get(a.id);
    const bi = orderIndexMap.get(b.id);
    if (ai !== undefined && bi !== undefined) return ai - bi;
    if (ai !== undefined) return -1;
    if (bi !== undefined) return 1;
    if (a.orderRank !== b.orderRank) return a.orderRank - b.orderRank;
    return 0;
  };
  entries.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (a.pinned) return compareManual(a, b);
    if (desktopChatSortMode === "recent") {
      if (a.activityMs !== b.activityMs) return b.activityMs - a.activityMs;
      const ai = orderIndexMap.get(a.id);
      const bi = orderIndexMap.get(b.id);
      if (ai !== undefined && bi !== undefined) return ai - bi;
      if (ai !== undefined) return -1;
      if (bi !== undefined) return 1;
      if (a.timeMs !== b.timeMs) return b.timeMs - a.timeMs;
      return a.orderRank - b.orderRank;
    }
    return compareManual(a, b);
  });
}

function applyChatOrderReorder(visibleIds: string[], reorderedVisible: string[]): void {
  if (visibleIds.length === 0 || visibleIds.length !== reorderedVisible.length) return;
  const visibleSet = new Set(reorderedVisible);
  const baseOrder = [...desktopChatOrder];
  const fullPool = snapshot ? collectAllChatEntryIds(snapshot) : visibleIds;
  for (const id of fullPool) {
    if (!baseOrder.includes(id)) baseOrder.push(id);
  }
  for (const id of visibleIds) {
    if (!baseOrder.includes(id)) baseOrder.push(id);
  }
  let visCursor = 0;
  const merged = baseOrder.map((id) => (visibleSet.has(id) ? reorderedVisible[visCursor++] : id));
  desktopChatOrder = merged;
  saveDesktopChatOrder(merged);
}

const desktopCollapsedGroups = new Set<string>(loadStringSetStorage(DESKTOP_COLLAPSED_GROUPS_KEY));
const desktopPinnedIds = new Set<string>(loadStringSetStorage(DESKTOP_PINNED_IDS_KEY));
let desktopChatSortMode: DesktopChatSortMode = loadDesktopChatSortMode();
let desktopChatOrder: string[] = loadDesktopChatOrder();
let draggingChatEntryId: string | null = null;
let draggingChatEntryPinned = false;
let desktopRailAiPage = 0;
let desktopSplitRightRailPage = 0;
let lastDockNavAvailHeight = 0;
let lastSplitRightNavAvailHeight = 0;
let lastDockWheelAt = 0;

function computeDockNavAvailableHeight(selector = ".wx-left-rail.lg-dock-rail"): number {
  const isRight = selector.includes("wx-split-right-rail");
  const rail = document.querySelector<HTMLElement>(selector);
  if (rail && rail.clientHeight > 120) {
    const footer = rail.querySelector<HTMLElement>(".wx-rail-footer");
    const domain = rail.querySelector<HTMLElement>(
      ".lg-dock-domain-stack, .lg-dock-domain-switch, .wx-rail-dock-toggle"
    );
    const used = (footer?.offsetHeight ?? (isRight ? 194 : 236)) + (domain ? domain.offsetHeight + 8 : 0) + 40;
    const avail = Math.max(96, rail.clientHeight - used);
    if (isRight) lastSplitRightNavAvailHeight = avail;
    else lastDockNavAvailHeight = avail;
    return avail;
  }
  if (isRight && lastSplitRightNavAvailHeight > 96) return lastSplitRightNavAvailHeight;
  if (!isRight && lastDockNavAvailHeight > 96) return lastDockNavAvailHeight;
  return Math.max(96, window.innerHeight - (isRight ? 360 : 340));
}

let lastSyncedDesktopOverlayActive = false;
let desktopOverlaySyncSeq = 0;

function waitNextFramePainted(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => resolve());
    });
  });
}

function computeDesktopOverlayShouldHide(): boolean {
  return (
    modal.kind !== "none" ||
    hasActiveExtensionModal() ||
    Boolean(findDesktopExtensionTab(desktopTab)?.hidesNativeWebview) ||
    !isDesktopSplitLeftVisible()
  );
}

function unreadKeyForExtensionTarget(target: ExtensionUnreadTarget): string {
  return target.kind === "group"
    ? unreadKeyForGroup(target.groupId)
    : unreadKeyForAccount(target.providerId, target.uuid);
}

function patchDesktopUnreadBadgesInDom(state: ManagerSnapshot | null): void {
  if (!state || isMobilePlatform(state.platform)) return;
  const splitActive = isDesktopSplitWorkspaceActive();
  const railExtTab = findRailExtensionTab();
  if (!splitActive && railExtTab && desktopTab === railExtTab.id) return;
  const unreadTotal = totalUnreadCount();
  const aiPills = buildChatPlatformFilterPills(state);
  for (const p of aiPills) {
    const btn = document.querySelector<HTMLElement>(
      `.wx-desktop .wx-rail-btn[data-chat-filter="${CSS.escape(p.id)}"] .wx-rail-icon`
    );
    if (!btn) continue;
    if (p.id === "all") {
      const curDot = btn.querySelector<HTMLElement>(".wx-badge-dot");
      if (unreadTotal > 0) {
        const txt = unreadTotal > 99 ? "99+" : String(unreadTotal);
        if (curDot) {
          curDot.textContent = txt;
        } else {
          const span = document.createElement("span");
          span.className = "wx-badge-dot";
          span.textContent = txt;
          btn.appendChild(span);
        }
      } else if (curDot) {
        curDot.remove();
      }
      continue;
    }
    const curUnread = btn.querySelector<HTMLElement>(".lg-dock-dot.unread");
    const curAlert = btn.querySelector<HTMLElement>(".lg-dock-dot.alert");
    if (p.hasUnread) {
      if (curAlert) curAlert.remove();
      if (!curUnread) {
        const dot = document.createElement("span");
        dot.className = "lg-dock-dot unread";
        dot.setAttribute("aria-hidden", "true");
        btn.appendChild(dot);
      }
    } else {
      if (curUnread) curUnread.remove();
      if (p.hasAlert && !curAlert) {
        const dot = document.createElement("span");
        dot.className = "lg-dock-dot alert";
        dot.setAttribute("aria-hidden", "true");
        btn.appendChild(dot);
      } else if (!p.hasAlert && curAlert) {
        curAlert.remove();
      }
    }
  }
}

function buildDesktopExtensionContext(state: ManagerSnapshot): DesktopExtensionContext {
  return {
    snapshot: state,
    activeTab: desktopTab,
    searchQuery: desktopSearchQuery,
    splitLeftVisible: isDesktopSplitLeftVisible(),
    splitRightVisible: isDesktopSplitRightVisible(),
    hasOverlayModal: modal.kind !== "none" || hasActiveExtensionModal(),
    ensureSplitRightVisible() {
      if (isDesktopSplitWorkspaceActive() && desktopSplitViewMode === "left") {
        desktopSplitViewMode = "both";
        saveDesktopSplitSocialState();
        lastSyncedDesktopLayoutKey = "";
        syncDesktopOverlayActive();
        if (snapshot) {
          findSplitExtensionTab()?.onSplitActivate?.(buildDesktopExtensionContext(snapshot));
        }
        syncDesktopLeftPaneWidthToBackend(true);
      }
    },
    setActiveTab(tab: string) {
      changeDesktopTab(tab);
      desktopQuickMenuOpen = false;
      if (snapshot) {
        findDesktopExtensionTab(tab)?.onSelect?.(buildDesktopExtensionContext(snapshot));
      }
      syncDesktopOverlayActive();
      rerenderPreservingScroll();
    },
    rerender: rerenderPreservingScroll,
    syncOverlay: syncDesktopOverlayActive,
    async closeHostModal() {
      await setModal({ kind: "none" });
    },
    clearUnread(target: ExtensionUnreadTarget): boolean {
      const changed = clearUnreadForTarget(unreadKeyForExtensionTarget(target));
      if (changed) {
        patchDesktopUnreadBadgesInDom(snapshot);
      }
      return changed;
    },
    getUnreadCount(target: ExtensionUnreadTarget): number {
      return getUnreadCount(unreadKeyForExtensionTarget(target));
    },
    t,
    tHtml,
    escapeHtml,
    modalOverlayClass,
    showToast(message: string) {
      if (!snapshot) return;
      snapshot = { ...snapshot, notice: message };
      rerenderPreservingScroll();
    },
  };
}

function syncDesktopOverlayActive(): void {
  if (!snapshot || isMobilePlatform(snapshot.platform)) return;
  const shouldHide = computeDesktopOverlayShouldHide();
  if (lastSyncedDesktopOverlayActive === shouldHide) return;
  lastSyncedDesktopOverlayActive = shouldHide;
  desktopOverlaySyncSeq += 1;
  const seq = desktopOverlaySyncSeq;
  if (shouldHide) {
    if (snapshot) {
      snapshot = { ...snapshot, modalActive: true };
    }
    void invoke<void>("set_modal_active", { active: true }).catch(() => {
      if (seq === desktopOverlaySyncSeq) {
        lastSyncedDesktopOverlayActive = false;
      }
    });
  } else {
    if (snapshot) {
      snapshot = { ...snapshot, modalActive: false };
    }
    void waitNextFramePainted().then(() => {
      if (seq !== desktopOverlaySyncSeq || computeDesktopOverlayShouldHide()) return;
      return invoke<void>("set_modal_active", { active: false }).catch(() => {
        if (seq === desktopOverlaySyncSeq) {
          lastSyncedDesktopOverlayActive = true;
        }
      });
    });
  }
}

function canShowDesktopDrawer(): boolean {
  if (!isDesktopSplitLeftVisible()) return false;
  const splitExtra = isDesktopSplitWorkspaceActive()
    ? isDesktopSplitRightVisible()
      ? (() => {
          const sl = computeDesktopSplitLayout();
          return sl.splitWidth + 22 + sl.rightExtra;
        })()
      : 76
    : 0;
  return desktopDrawerOpen && window.innerWidth - getDesktopLeftPaneWidth() - splitExtra >= 605;
}

async function setDesktopDrawerOpen(open: boolean): Promise<void> {
  desktopDrawerOpen = open;
  try {
    await invoke<void>("set_desktop_drawer_open", { open });
  } catch {
  }
  rerenderPreservingScroll();
}

function saveCollapsedMobileGroups(): void {
  saveStringSetStorage(MOBILE_COLLAPSED_GROUPS_KEY, mobileCollapsedGroups);
}

function resolveElementProviderId(el: HTMLElement | null, fallback: ProviderId): ProviderId {
  const pid =
    el?.dataset.providerId ||
    el?.closest<HTMLElement>("[data-provider-id]")?.dataset.providerId;
  return (pid as ProviderId) || fallback;
}
let lastGroupListScroll = 0;
let shouldAnimateModal = false;
let suppressStateChangedRenderDuringSetModal = false;
let modalOverlayScrollTop = 0;
let groupMemberPickerScrollTop = 0;
let modalCardScrollTop = 0;
let lastRenderedModalKind: ModalMode["kind"] = "none";
let modalInnerScrollTops: Record<string, number> = {};
const MODAL_INNER_SCROLL_SELECTORS = [
  ".group-member-picker",
  ".tpl-list",
  ".ext-list",
  ".pool-list",
  ".dashboard-body",
  ".note-preview-box",
  ".group-knowledge-body",
  ".settings-tab-body",
];

function modalOverlayClass(): string {
  return shouldAnimateModal ? "inline-modal animate-in" : "inline-modal";
}
const groupDrafts: Record<string, string> = {};
const groupReplyToMsgId: Record<string, string | null> = {};
const groupAttachedFiles: Record<string, DirectDraftAttachment[]> = {};
const groupTargets: Record<string, AccountKey[]> = {};
const groupAutoChannels: Record<string, string[]> = {};
const groupSelectedTemplateIds: Record<string, string> = {};
let groupTaskFilter: "all" | GroupTaskCardStatus = "all";
let drawerTaskFormOpen = false;
let drawerTaskTitleDraft = "";
let drawerTaskOwnerDraft = "";
let drawerTaskStepDraft = "";
let drawerTaskDeliverableDraft = "";
let newTopicConfirmGroupId: string | null = null;
type ChatScrollState = {
  scrollTop: number;
  atBottom: boolean;
};
const chatScrollStates: Record<string, ChatScrollState> = {};
const forceChatScrollBottomKeys = new Set<string>();
let groupSending = false;
let imeComposing = false;
let lastCompositionEndMs = 0;
let pendingRenderAfterComposition = false;
let pendingFullRenderAfterBlur = false;

function isImeComposingKeyEvent(ev: KeyboardEvent): boolean {
  return (
    ev.isComposing ||
    imeComposing ||
    ev.keyCode === 229 ||
    Date.now() - lastCompositionEndMs < 120
  );
}
let lastRenderedUpdateStage: string | null = null;
const copyingCookies = new Set<string>();
let downloadToast: DownloadNoticeEvent | null = null;
let downloadToastTimer: number | undefined;
let lastDesktopNoticeText: string | null = null;
let desktopNoticeTimer: number | undefined;
let desktopNoticeHovering = false;
let desktopControlProgress: DesktopControlProgressPayload | null = null;
let draggingAccountUuid: string | null = null;
let draggingAccountProviderId: ProviderId | null = null;

function clearDesktopNoticeTimer(): void {
  if (desktopNoticeTimer !== undefined) {
    window.clearTimeout(desktopNoticeTimer);
    desktopNoticeTimer = undefined;
  }
}

function dismissDesktopNoticeNow(): void {
  clearDesktopNoticeTimer();
  desktopNoticeHovering = false;
  lastDesktopNoticeText = null;
  if (snapshot?.notice) {
    snapshot = { ...snapshot, notice: null };
    rerenderPreservingScroll();
  }
  void invoke("dismiss_notice").catch(() => {});
}

function showInlineNotice(text: string): void {
  if (!snapshot) return;
  snapshot = { ...snapshot, notice: text };
  rerenderPreservingScroll();
}

function scheduleDesktopNoticeDismiss(text: string): void {
  clearDesktopNoticeTimer();
  const isErr = /失败|错误|异常|拒绝|无法|失效|超时|failed|error|denied|invalid|expired|timeout|forbidden/i.test(text);
  const delayMs = isErr ? 5000 : 2800;
  desktopNoticeTimer = window.setTimeout(() => {
    desktopNoticeTimer = undefined;
    if (desktopNoticeHovering) return;
    if (snapshot?.notice?.trim() === text) {
      dismissDesktopNoticeNow();
    }
  }, delayMs);
}

function syncDesktopNoticeAutoDismiss(state: ManagerSnapshot): void {
  const cur = state.notice?.trim() || null;
  if (!cur) {
    clearDesktopNoticeTimer();
    desktopNoticeHovering = false;
    lastDesktopNoticeText = null;
    return;
  }
  if (cur !== lastDesktopNoticeText) {
    lastDesktopNoticeText = cur;
    desktopNoticeHovering = false;
    scheduleDesktopNoticeDismiss(cur);
  }
}

function renderDesktopNoticeToast(state: ManagerSnapshot): string {
  const rawText = state.notice?.trim();
  if (!rawText) return "";
  const text = tBackend(rawText);
  const isErr = /失败|错误|异常|拒绝|无法|失效|超时|failed|error|denied|invalid|expired|timeout|forbidden/i.test(rawText);
  return `
    <div id="wx-top-toast" class="wx-top-toast ${isErr ? "is-error" : "is-info"}" role="status" aria-live="polite">
      <span class="wx-top-toast-dot" aria-hidden="true"></span>
      <span class="wx-top-toast-text" title="${escapeHtml(text)}">${escapeHtml(text)}</span>
      <button id="dismiss-notice-btn" class="wx-top-toast-close" type="button" title="${tHtml("关闭提示")}" aria-label="${tHtml("关闭提示")}">×</button>
    </div>
  `;
}

function clearDownloadToastTimer(): void {
  if (downloadToastTimer !== undefined) {
    window.clearTimeout(downloadToastTimer);
    downloadToastTimer = undefined;
  }
}

function scheduleDownloadToastDismiss(): void {
  clearDownloadToastTimer();
  if (!downloadToast || downloadToast.status === "started") return;
  downloadToastTimer = window.setTimeout(() => {
    downloadToast = null;
    rerenderPreservingScroll();
  }, 12000);
}

const updateState: {
  checking: boolean;
  installing: boolean;
  result: UpdateCheckResult | null;
  progress: UpdateProgressEvent | null;
  error: string | null;
  outcomeStatus: string | null;
  outcomeMessage: string | null;
  lastCheckedAt: number;
  lastFailedAt: number;
} = {
  checking: false,
  installing: false,
  result: null,
  progress: null,
  error: null,
  outcomeStatus: null,
  outcomeMessage: null,
  lastCheckedAt: 0,
  lastFailedAt: 0,
};

const scrollOffsets: Record<string, number> = {};

function toggleDesktopPin(itemId: string): void {
  if (desktopPinnedIds.has(itemId)) {
    desktopPinnedIds.delete(itemId);
  } else {
    desktopPinnedIds.add(itemId);
  }
  saveStringSetStorage(DESKTOP_PINNED_IDS_KEY, desktopPinnedIds);
}

function toggleDesktopCollapsedGroup(groupKey: string): void {
  if (desktopCollapsedGroups.has(groupKey)) {
    desktopCollapsedGroups.delete(groupKey);
  } else {
    desktopCollapsedGroups.add(groupKey);
  }
  saveStringSetStorage(DESKTOP_COLLAPSED_GROUPS_KEY, desktopCollapsedGroups);
}

type AccountPresenceState = "online" | "low" | "limited" | "offline" | "unknown";

function isCustomProviderId(providerId: string): boolean {
  return providerId.startsWith("custom-");
}

function resolveAccountPresence(
  state: ManagerSnapshot,
  acc: AccountRecord
): {
  state: AccountPresenceState;
  label: string;
  resetText: string;
} {
  const pageError = findAccountPageError(state, acc);
  if (isCustomProviderId(acc.providerId)) {
    if (pageError) {
      return {
        state: "offline",
        label: t("异常"),
        resetText: "",
      };
    }
    return {
      state: "online",
      label: t("已就绪"),
      resetText: "",
    };
  }
  if (acc.authState === "logged_out" || Boolean(pageError)) {
    return {
      state: "offline",
      label: pageError ? t("异常") : t("需重登"),
      resetText: "",
    };
  }
  const quotaState = resolveQuotaState(acc);
  const resetText = formatShortResetText(acc.quotaDetail?.planSubtext ?? null);
  if (quotaState.status === "critical") {
    return {
      state: "limited",
      label: quotaState.label || t("已限额"),
      resetText,
    };
  }
  if (quotaState.status === "low") {
    return {
      state: "low",
      label: quotaState.label || t("偏低"),
      resetText,
    };
  }
  if (acc.authState === "authenticated") {
    return {
      state: "online",
      label: t("在线可聊"),
      resetText,
    };
  }
  return {
    state: "unknown",
    label: t("待检测"),
    resetText,
  };
}

function renderPresencePip(presence: { state: AccountPresenceState; label: string; resetText: string }): string {
  const title = presence.resetText
    ? `${presence.label} · ${presence.resetText}`
    : presence.label;
  if (presence.state === "limited") {
    return `<span class="wx-presence-dot limited" title="${escapeHtml(title)}">${tHtml("限")}</span>`;
  }
  if (presence.state === "offline") {
    return `<span class="wx-presence-dot offline" title="${escapeHtml(title)}">!</span>`;
  }
  if (presence.state === "low") {
    return `<span class="wx-presence-dot low" title="${escapeHtml(title)}"></span>`;
  }
  if (presence.state === "online") {
    return `<span class="wx-presence-dot online" title="${escapeHtml(title)}"></span>`;
  }
  return `<span class="wx-presence-dot unknown" title="${escapeHtml(title)}"></span>`;
}

type SidebarQuotaTone = "normal" | "extra" | "low" | "limited";

interface SidebarQuotaSummary {
  tone: SidebarQuotaTone;
  barPct: number | null;
  wideText: string;
  narrowText: string;
  resetText: string;
  title: string;
}

function formatCompactSidebarReset(raw: string | null): string {
  const short = formatShortResetText(raw);
  if (!short) return "";
  if (!/(重置|有效|后|天|小时|分|秒|reset|expire|valid|\d)/i.test(short)) {
    return "";
  }
  return short.replace(/^约\s*/, "").trim();
}

function buildSidebarQuotaSummary(
  acc: AccountRecord,
  presence: { state: AccountPresenceState; label: string; resetText: string },
  quotaState: { status: QuotaStatus; label: string; extraDepleted: boolean }
): SidebarQuotaSummary | null {
  if (presence.state === "offline") return null;
  const d = acc.quotaDetail;
  const hasAnyQuota = Boolean(
    d || (acc.quotaText && acc.quotaText.trim()) || typeof acc.quotaPercent === "number"
  );
  if (!hasAnyQuota) return null;

  const tone: SidebarQuotaTone =
    presence.state === "limited"
      ? "limited"
      : quotaState.status === "extra"
        ? "extra"
        : quotaState.status === "low" || presence.state === "low"
          ? "low"
          : "normal";

  const resetText = formatCompactSidebarReset(d?.planSubtext ?? null);

  if (tone === "limited") {
    const limitedLabel =
      quotaState.label && quotaState.label !== t("用尽") ? quotaState.label : t("已限额");
    return {
      tone: "limited",
      barPct: 100,
      wideText: limitedLabel,
      narrowText: t("已限额"),
      resetText,
      title: [acc.quotaText ? tBackend(acc.quotaText) : limitedLabel, d?.planSubtext ? tBackend(d.planSubtext) : ""].filter(Boolean).join(" · "),
    };
  }

  if (d) {
    const extraIsCap = Boolean(d.extraLabel && /月|周|monthly|weekly/i.test(d.extraLabel));
    if (extraIsCap) {
      const primaryPct =
        typeof d.planUsedPercent === "number"
          ? Math.max(0, Math.min(100, d.planUsedPercent))
          : null;
      const secondaryPct =
        typeof d.extraUsedPercent === "number"
          ? Math.max(0, Math.min(100, d.extraUsedPercent))
          : null;
      const primaryKey = /5小时|5h/i.test(d.planLabel) ? "5h {0}%" : "日 {0}%";
      const secondaryKey = /周|weekly/i.test(d.extraLabel || "") ? "周 {0}%" : "月 {0}%";
      const parts: string[] = [];
      if (primaryPct !== null) parts.push(t(primaryKey, primaryPct));
      if (secondaryPct !== null) parts.push(t(secondaryKey, secondaryPct));
      const fallback = tBackend(splitQuotaValue(d.planValue).main || acc.quotaText || "");
      const wideText = parts.length > 0 ? parts.join(" · ") : fallback;
      const narrowText = primaryPct !== null ? t(primaryKey, primaryPct) : fallback;
      return {
        tone,
        barPct: primaryPct,
        wideText,
        narrowText,
        resetText,
        title: [acc.quotaText ? tBackend(acc.quotaText) : wideText, d.planSubtext ? tBackend(d.planSubtext) : ""].filter(Boolean).join(" · "),
      };
    }

    if (quotaState.status === "extra") {
      const shortExtra = formatShortExtraText(d, quotaState.extraDepleted) || t("用额外");
      const extraPct =
        typeof d.extraUsedPercent === "number"
          ? Math.max(0, Math.min(100, d.extraUsedPercent))
          : null;
      return {
        tone: "extra",
        barPct: extraPct ?? 100,
        wideText: shortExtra,
        narrowText: extraPct !== null ? t("额外 {0}%", extraPct) : t("用额外"),
        resetText: formatCompactSidebarReset(d.extraSubtext ?? d.planSubtext ?? null),
        title:
          [
            d.extraLabel ? tBackend(d.extraLabel) : "",
            d.extraValue ? tBackend(d.extraValue) : "",
            d.extraSubtext ? tBackend(d.extraSubtext) : "",
          ].filter(Boolean).join(" · ") || shortExtra,
      };
    }

    if (typeof d.planUsedPercent === "number") {
      const usedPct = Math.max(0, Math.min(100, d.planUsedPercent));
      const hasUsableExtra =
        Boolean(d.extraLabel || d.extraValue || d.extraUsedPercent !== null) &&
        !quotaState.extraDepleted;
      const baseText = t("已用 {0}%", usedPct);
      const wideText = hasUsableExtra ? `${baseText} · ${t("+额外")}` : baseText;
      return {
        tone,
        barPct: usedPct,
        wideText,
        narrowText: `${usedPct}%`,
        resetText,
        title: [acc.quotaText ? tBackend(acc.quotaText) : wideText, d.planSubtext ? tBackend(d.planSubtext) : ""].filter(Boolean).join(" · "),
      };
    }

    const parsedMain = tBackend(splitQuotaValue(d.planValue).main || acc.quotaText || "");
    const pct =
      typeof acc.quotaPercent === "number"
        ? Math.max(0, Math.min(100, acc.quotaPercent))
        : null;
    return {
      tone,
      barPct: pct,
      wideText: parsedMain,
      narrowText: parsedMain,
      resetText,
      title: [acc.quotaText ? tBackend(acc.quotaText) : parsedMain, d.planSubtext ? tBackend(d.planSubtext) : ""].filter(Boolean).join(" · "),
    };
  }

  const remPct =
    typeof acc.quotaPercent === "number"
      ? Math.max(0, Math.min(100, acc.quotaPercent))
      : null;
  const usedBar = remPct !== null ? Math.max(0, Math.min(100, 100 - remPct)) : null;
  const text =
    (acc.quotaText ? tBackend(acc.quotaText.trim()) : "") || (usedBar !== null ? t("已用 {0}%", usedBar) : "");
  if (!text) return null;
  return {
    tone,
    barPct: usedBar,
    wideText: text,
    narrowText: usedBar !== null ? `${usedBar}%` : text,
    resetText: "",
    title: text,
  };
}

function renderSidebarQuotaStrip(acc: AccountRecord, summary: SidebarQuotaSummary | null): string {
  if (!summary) return "";
  const barHtml =
    summary.barPct !== null
      ? `<span class="wx-quota-bar ${summary.tone}"><i style="width:${summary.barPct}%"></i></span>`
      : "";
  const resetHtml = summary.resetText
    ? `<span class="wx-quota-reset">${escapeHtml(summary.resetText)}</span>`
    : "";
  return `
    <div class="wx-quota-strip ${summary.tone}" data-quota-hover-provider="${escapeHtml(acc.providerId)}" data-quota-hover-uuid="${escapeHtml(acc.uuid)}">
      ${barHtml}
      <span class="wx-quota-text wx-quota-text-wide">${escapeHtml(summary.wideText)}</span>
      <span class="wx-quota-text wx-quota-text-narrow">${escapeHtml(summary.narrowText)}</span>
      ${resetHtml}
    </div>
  `;
}

let activeQuotaHoverKey = "";
let activeQuotaHoverHtml = "";
const QUOTA_HOVER_DELAY_MS = 2000;
let pendingQuotaHoverKey = "";
let quotaHoverShowTimer: number | null = null;
let suppressQuotaScrollHideUntil = 0;

function cancelQuotaHoverTimer(): void {
  if (quotaHoverShowTimer !== null) {
    window.clearTimeout(quotaHoverShowTimer);
    quotaHoverShowTimer = null;
  }
  pendingQuotaHoverKey = "";
}

function hideQuotaHoverPopover(): void {
  cancelQuotaHoverTimer();
  activeQuotaHoverKey = "";
  activeQuotaHoverHtml = "";
  const el = document.querySelector<HTMLElement>("#wx-quota-hover-popover");
  if (el) {
    el.style.display = "none";
  }
}

function showQuotaHoverPopover(stripEl: HTMLElement, fromRerender = false): void {
  if (!snapshot || isMobilePlatform(snapshot.platform) || modal.kind !== "none") {
    hideQuotaHoverPopover();
    return;
  }
  const providerId = stripEl.dataset.quotaHoverProvider;
  const uuid = stripEl.dataset.quotaHoverUuid;
  if (!providerId || !uuid) {
    hideQuotaHoverPopover();
    return;
  }
  const acc = snapshot.accounts.find((a) => a.providerId === providerId && a.uuid === uuid);
  if (!acc || (!acc.quotaDetail && !acc.quotaText)) {
    hideQuotaHoverPopover();
    return;
  }
  const key = `${providerId}:${uuid}`;

  let pop = document.querySelector<HTMLElement>("#wx-quota-hover-popover");
  if (!pop) {
    pop = document.createElement("div");
    pop.id = "wx-quota-hover-popover";
    pop.className = "wx-quota-popover";
    document.body.appendChild(pop);
  }

  const prov = snapshot.providers.find((p) => p.id === acc.providerId);
  const quotaState = resolveQuotaState(acc);
  const presence = resolveAccountPresence(snapshot, acc);
  const badgeTone =
    presence.state === "limited"
      ? "limited"
      : quotaState.status === "extra"
        ? "extra"
        : quotaState.status === "low" || presence.state === "low"
          ? "low"
          : "normal";
  const badgeText =
    badgeTone === "limited"
      ? t("已限额")
      : badgeTone === "extra"
        ? t("用额外")
        : badgeTone === "low"
          ? t("额度偏低")
          : t("在线可用");
  const detailHtml = acc.quotaDetail
    ? `${renderQuotaDetailPanel(acc.quotaDetail, quotaState.status, quotaState.extraDepleted)}${
        acc.quotaDetail.extraSubtext
          ? `<div class="wx-quota-popover-note">${escapeHtml(tBackend(acc.quotaDetail.extraSubtext))}</div>`
          : ""
      }`
    : `<div class="wx-quota-popover-fallback">${escapeHtml(tBackend(acc.quotaText || ""))}</div>`;

  const nextHtml = `
    <div class="wx-quota-popover-head">
      <div class="wx-quota-popover-title-wrap">
        <span class="wx-quota-popover-title">${escapeHtml(localizeAccountAlias(acc.alias))}</span>
        <span class="wx-quota-popover-sub">${escapeHtml(prov ? localizeProviderShortName(prov) : acc.providerId)}</span>
      </div>
      <span class="wx-quota-popover-badge ${badgeTone}"><i></i>${escapeHtml(badgeText)}</span>
    </div>
    <div class="wx-quota-popover-body">${detailHtml}</div>
  `;

  const rowRect = (stripEl.closest<HTMLElement>(".wx-chat-row, .wx-contact-row") || stripEl).getBoundingClientRect();
  const middleCol = stripEl.closest<HTMLElement>(".wx-middle-col");
  const colRect = middleCol?.getBoundingClientRect() ?? rowRect;
  const left = Math.max(8, Math.round(colRect.left + 8));
  const width = Math.max(168, Math.round(colRect.width - 16));
  const wasVisible = pop.style.display === "block" && pop.style.visibility !== "hidden";

  if (wasVisible && activeQuotaHoverKey === key && activeQuotaHoverHtml === nextHtml && !fromRerender) {
    return;
  }

  activeQuotaHoverKey = key;
  if (activeQuotaHoverHtml !== nextHtml) {
    pop.innerHTML = nextHtml;
    activeQuotaHoverHtml = nextHtml;
  }

  pop.style.left = `${left}px`;
  pop.style.width = `${width}px`;
  if (!wasVisible) {
    pop.style.visibility = "hidden";
    pop.style.display = "block";
  }

  const popHeight = pop.offsetHeight || 96;
  const top =
    rowRect.bottom + 6 + popHeight <= window.innerHeight - 8
      ? Math.round(rowRect.bottom + 6)
      : Math.max(8, Math.round(rowRect.top - popHeight - 6));
  pop.style.top = `${top}px`;
  pop.style.visibility = "visible";
}

function renderGroupAvatarGrid(
  state: ManagerSnapshot,
  group: GroupChatRecord,
  sizeClass = ""
): string {
  const members = group.members.slice(0, 4);
  if (members.length === 0) {
    return `<div class="wx-group-grid-empty ${sizeClass}">${tHtml("群")}</div>`;
  }
  const cells = members
    .map((m) => {
      const meta = resolveMemberMeta(state, m);
      const avUrl = resolveAccountAvatarUrl(meta.acc);
      if (avUrl) {
        return `<span class="wx-gg-cell"><img src="${escapeHtml(avUrl)}" alt="" /></span>`;
      }
      const ch = Array.from((meta.alias || "A").trim())[0] || "A";
      const pid = m.providerId;
      const tone =
        pid === "cue"
          ? "cue"
          : pid === "hark"
            ? "hark"
            : pid === "muse"
              ? "muse"
              : pid === "xiaodou"
                ? "xiaodou"
                : pid === "dot"
                  ? "dot"
                  : pid === "gemini"
                    ? "cue"
                    : pid === "api" || pid === "cli"
                  ? "ext"
                  : "default";
      return `<span class="wx-gg-cell ${tone}">${escapeHtml(ch.toUpperCase())}</span>`;
    })
    .join("");
  return `<div class="wx-group-grid count-${members.length} ${sizeClass}">${cells}</div>`;
}

let topbarRefreshing = false;

function renderAppLogoSvg(className: string): string {
  return `<svg class="${className}" viewBox="0 0 512 512" aria-label="${tHtml("叠号")}" role="img"><rect x="20" y="20" width="472" height="472" rx="112" fill="#1556E8"/><rect x="127" y="130" width="302" height="210" rx="36" fill="#65DED0"/><rect x="83" y="172" width="302" height="210" rx="36" fill="#F7FAFF"/><circle cx="234" cy="247" r="33" fill="#1556E8"/><path d="M 167 333 C 167 308 190 290 220 290 H 248 C 278 290 301 308 301 333 Q 301 342 292 342 H 176 Q 167 342 167 333 Z" fill="#1556E8"/></svg>`;
}

function normalizeCloudProviderUi(provider?: CloudSyncProvider | null): "self_hosted" | "webdav" {
  return provider === "webdav" ? "webdav" : "self_hosted";
}

function loadSavedIncludeProxy(fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(SYNC_INCLUDE_PROXY_KEY);
    if (raw === "1") return true;
    if (raw === "0") return false;
  } catch {
  }
  return fallback;
}

function loadSavedIncludeFullConfig(fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(SYNC_INCLUDE_FULL_CONFIG_KEY);
    if (raw === "1") return true;
    if (raw === "0") return false;
  } catch {
  }
  return fallback;
}

function getCloudSyncIndicator(state: ManagerSnapshot): {
  dotClass: "online" | "connecting" | "idle";
  badgeClass: "online" | "connecting" | "offline";
  badgeText: string;
  subtitle: string;
  tooltip: string;
} | null {
  const w = state.settings.webdav;
  if (!w) return null;
  if (w.provider === "self_hosted" && w.authToken) {
    const st = state.selfHostedSyncStatus;
    const connected = Boolean(st?.connected);
    const connecting = Boolean(st?.connecting);
    const badgeText = connected
      ? t("已实时连接")
      : connecting
        ? t("连接中...")
        : t("未实时连接");
    let host = w.url || "";
    try {
      host = new URL(w.url).host || host;
    } catch {
    }
    const userLabel = w.username || "-";
    return {
      dotClass: connected ? "online" : connecting ? "connecting" : "idle",
      badgeClass: connected ? "online" : connecting ? "connecting" : "offline",
      badgeText,
      subtitle: host ? `${userLabel} · ${host}` : userLabel,
      tooltip: t(
        "自建实时同步 · {0} ({1}) · {2}",
        userLabel,
        host || "-",
        badgeText
      ),
    };
  }
  if (w.provider === "webdav" && w.autoSyncEnabled) {
    let host = w.url || "";
    try {
      host = new URL(w.url).host || host;
    } catch {
    }
    return {
      dotClass: "online",
      badgeClass: "online",
      badgeText: t("WebDAV 已启用"),
      subtitle: host || t("WebDAV 自动同步"),
      tooltip: t("WebDAV 自动同步 · {0}", host || "-"),
    };
  }
  return null;
}

function renderDesktopLeftRail(state: ManagerSnapshot): string {
  const unreadTotal = totalUnreadCount();

  const allAiPills = buildAllChatPlatformFilterPills(state);
  const aiPills = buildChatPlatformFilterPills(state);
  const effectiveAiFilter = resolveEffectiveChatFilter(aiPills);

  const extCtx = buildDesktopExtensionContext(state);
  const splitActive = isDesktopSplitWorkspaceActive();
  const railExtTab = findRailExtensionTab();
  const showingExtRail = Boolean(!splitActive && railExtTab && desktopTab === railExtTab.id);

  const navAriaLabel = showingExtRail
    ? railExtTab!.railAriaLabel?.(extCtx) || railExtTab!.label(extCtx)
    : t("AI 助手子分类");
  type DockNavEntry = { html: string; hasAlert: boolean };
  const dockEntries: DockNavEntry[] = showingExtRail
    ? (railExtTab!.renderRailItems?.(extCtx) ?? []).map((item) => ({
        html: item.html,
        hasAlert: Boolean(item.hasAlert),
      }))
    : aiPills.map((p) => {
    const active = desktopTab === "chats" && isDesktopSplitLeftVisible() && effectiveAiFilter === p.id;
    const prov =
      p.id !== "all" && p.id !== "group" && p.id !== "external"
        ? state.providers.find((x) => x.id === p.id)
        : undefined;
    const unsupported = Boolean(prov && isUnsupportedProvider(prov));
    const baseTip = p.count > 0 ? `${p.label} (${p.count})` : p.label;
    const tip = unsupported ? `${baseTip} · ${t("暂未支持")}` : baseTip;
    let iconInner = "";
    if (p.id === "all") {
      iconInner = `
        ${ICON_CHAT_BUBBLE}
        ${unreadTotal > 0 ? `<span class="wx-badge-dot">${unreadTotal > 99 ? "99+" : unreadTotal}</span>` : ""}
      `;
    } else if (p.id === "group") {
      iconInner = `
        ${ICON_GROUP}
        ${p.hasUnread ? `<span class="lg-dock-dot unread" aria-hidden="true"></span>` : p.hasAlert ? `<span class="lg-dock-dot alert" aria-hidden="true"></span>` : ""}
      `;
    } else if (p.id === "external") {
      iconInner = `
        <span class="lg-dock-app-tile ext-api">API</span>
        ${p.hasUnread ? `<span class="lg-dock-dot unread" aria-hidden="true"></span>` : p.hasAlert ? `<span class="lg-dock-dot alert" aria-hidden="true"></span>` : ""}
      `;
    } else {
      const logoHtml = prov
        ? renderProviderLogo(prov, "lg-dock-provider-logo")
        : `<span class="lg-dock-provider-fallback">${escapeHtml(Array.from(p.label.trim())[0] ?? "A")}</span>`;
      iconInner = `
        <span class="lg-dock-app-tile ai-prov ${unsupported ? "is-unsupported" : ""}">${logoHtml}</span>
        ${p.hasUnread ? `<span class="lg-dock-dot unread" aria-hidden="true"></span>` : p.hasAlert ? `<span class="lg-dock-dot alert" aria-hidden="true"></span>` : ""}
      `;
    }
    return {
      hasAlert: Boolean(p.hasUnread || p.hasAlert || (p.id === "all" && unreadTotal > 0)),
      html: `
        <button class="wx-rail-btn ${active ? "active" : ""} ${unsupported ? "is-unsupported" : ""}" data-chat-filter="${escapeHtml(p.id)}" title="${escapeHtml(tip)}" type="button" ${unsupported ? `disabled aria-disabled="true"` : ""}>
          <span class="wx-rail-icon">${iconInner}</span>
        </button>
      `,
    };
  });

  const aiDomainIconSvg = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/><path d="M19 3v3M20.5 4.5h-3"/></svg>`;
  const extDomainIconSvg =
    railExtTab?.railIconSvg ||
    `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3.6 9h16.8M3.6 15h16.8"/><path d="M12 3a13.5 13.5 0 0 1 0 18M12 3a13.5 13.5 0 0 0 0 18"/></svg>`;
  const splitDockIconSvg = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="12" y1="4" x2="12" y2="20"/><polyline points="15 10 17 12 15 14"/><polyline points="9 10 7 12 9 14"/></svg>`;
  const splitDockBtnHtml =
    window.innerWidth >= 880
      ? `<button class="wx-rail-dock-toggle" data-toggle-social-rail-dock="split" title="${tHtml("拆分到两侧（左 AI / 右社交）")}" aria-label="${tHtml("拆分到两侧")}" type="button">${splitDockIconSvg}</button>`
      : "";
  const domainSwitchHtml =
    railExtTab && !splitActive
      ? `
      <div class="lg-dock-domain-stack">
        <div class="lg-dock-domain-switch" role="tablist" aria-label="${tHtml("工作区切换")}">
          <button class="lg-dock-domain-btn ${!showingExtRail ? "active" : ""}" data-dock-domain="ai" title="${tHtml("AI 助手")}" aria-label="${tHtml("AI 助手")}" type="button">${aiDomainIconSvg}</button>
          <button class="lg-dock-domain-btn ${showingExtRail ? "active" : ""}" data-dock-domain="${escapeHtml(railExtTab.id)}" title="${escapeHtml(railExtTab.label(extCtx))}" aria-label="${escapeHtml(railExtTab.label(extCtx))}" type="button">${extDomainIconSvg}</button>
        </div>
        ${splitDockBtnHtml}
      </div>
    `
      : "";

  const availNavH = computeDockNavAvailableHeight(".wx-left-rail.lg-dock-rail");
  const maxFitDirect = Math.max(2, Math.floor((availNavH + 6) / 48));
  let visibleEntries = dockEntries;
  let pagerHtml = "";
  if (dockEntries.length > maxFitDirect) {
    const pageSize = Math.max(2, Math.floor((availNavH - 36 + 6) / 48));
    const totalPages = Math.max(1, Math.ceil(dockEntries.length / pageSize));
    const curPage = Math.max(0, Math.min(totalPages - 1, desktopRailAiPage));
    desktopRailAiPage = curPage;
    const start = curPage * pageSize;
    const end = start + pageSize;
    visibleEntries = dockEntries.slice(start, end);
    const otherPageHasAlert = dockEntries.some(
      (entry, idx) => (idx < start || idx >= end) && entry.hasAlert
    );
    const isLastPage = curPage >= totalPages - 1;
    const chevronSvg = isLastPage
      ? `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 15 12 9 6 15"/></svg>`
      : `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`;
    pagerHtml = `
      <button id="dock-rail-pager-btn" class="lg-dock-pager-btn" data-dock-pager-total="${totalPages}" title="${tHtml("切换平台页（第 {0}/{1} 页，点击翻页）", curPage + 1, totalPages)}" type="button">
        ${chevronSvg}
        <span class="lg-dock-pager-text">${curPage + 1}/${totalPages}</span>
        ${otherPageHasAlert ? `<span class="lg-dock-dot unread" aria-hidden="true"></span>` : ""}
      </button>
    `;
  } else {
    desktopRailAiPage = 0;
  }
  const navItemsHtml = visibleEntries.map((e) => e.html).join("");

  return `
    <aside class="wx-rail wx-left-rail lg-dock-rail" data-wx-drag="1">
      ${domainSwitchHtml}
      <nav class="wx-rail-nav" aria-label="${escapeHtml(navAriaLabel)}">
        ${navItemsHtml}
      </nav>
      ${pagerHtml}
      <div class="wx-rail-footer">
        <button id="rail-brain-btn" class="wx-rail-util-btn ${modal.kind === "brain" ? "active" : ""}" title="${tHtml("内置大脑 · 接入第三方模型与控制电脑")}" type="button">
          <span class="wx-rail-icon">
            ${ICON_BRAIN}
            ${state.settings.computerUse?.enabled ? `<span class="brain-rail-dot" aria-hidden="true"></span>` : ""}
          </span>
        </button>
        ${
          allAiPills.length > 2
            ? `<button id="chat-filter-config-btn" class="wx-rail-util-btn" title="${tHtml("自定义分类显示与排序")}" type="button">
                 <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg>
               </button>`
            : ""
        }
        <button id="settings-btn" class="wx-rail-util-btn ${state.globalShortcutError || updateState.result?.hasUpdate ? "has-warn" : ""}" title="${state.globalShortcutError ? escapeHtml(state.globalShortcutError) : t("设置与外观")}" type="button">
          ${ICON_SETTINGS}
          ${state.globalShortcutError || updateState.result?.hasUpdate ? `<span class="warn-dot" aria-hidden="true"></span>` : ""}
        </button>
      </div>
    </aside>
  `;
}

function renderDesktopSplitRightRail(
  _state: ManagerSnapshot,
  socialExtTab: DesktopExtensionTab,
  splitExtCtx: DesktopExtensionContext
): string {
  const dockEntries = (socialExtTab.renderRailItems?.(splitExtCtx) ?? []).map((item) => ({
    html: item.html,
    hasAlert: Boolean(item.hasAlert),
  }));
  const availNavH = computeDockNavAvailableHeight(".wx-split-right-rail.lg-dock-rail");
  const maxFitDirect = Math.max(2, Math.floor((availNavH + 6) / 48));
  let visibleEntries = dockEntries;
  let pagerHtml = "";
  if (dockEntries.length > maxFitDirect) {
    const pageSize = Math.max(2, Math.floor((availNavH - 36 + 6) / 48));
    const totalPages = Math.max(1, Math.ceil(dockEntries.length / pageSize));
    const curPage = Math.max(0, Math.min(totalPages - 1, desktopSplitRightRailPage));
    desktopSplitRightRailPage = curPage;
    const start = curPage * pageSize;
    const end = start + pageSize;
    visibleEntries = dockEntries.slice(start, end);
    const otherPageHasAlert = dockEntries.some(
      (entry, idx) => (idx < start || idx >= end) && entry.hasAlert
    );
    const isLastPage = curPage >= totalPages - 1;
    const chevronSvg = isLastPage
      ? `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 15 12 9 6 15"/></svg>`
      : `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`;
    pagerHtml = `
      <button id="dock-split-right-pager-btn" class="lg-dock-pager-btn" data-split-pager-total="${totalPages}" title="${tHtml("切换平台页（第 {0}/{1} 页，点击翻页）", curPage + 1, totalPages)}" type="button">
        ${chevronSvg}
        <span class="lg-dock-pager-text">${curPage + 1}/${totalPages}</span>
        ${otherPageHasAlert ? `<span class="lg-dock-dot unread" aria-hidden="true"></span>` : ""}
      </button>
    `;
  } else {
    desktopSplitRightRailPage = 0;
  }
  const navAriaLabel =
    socialExtTab.railAriaLabel?.(splitExtCtx) || socialExtTab.label(splitExtCtx);
  const expandIcon = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>`;
  const mergeLeftIcon = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="9" y1="4" x2="9" y2="20"/><polyline points="16 9 13 12 16 15"/></svg>`;
  const leftVisible = isDesktopSplitLeftVisible();
  const rightVisible = isDesktopSplitRightVisible();
  const expandTip = leftVisible ? tHtml("全屏查看社交平台") : tHtml("切回左右分屏");
  return `
    <aside class="wx-rail wx-split-right-rail lg-dock-rail" data-wx-drag="1">
      <button class="wx-rail-dock-toggle" data-toggle-social-rail-dock="rail" title="${tHtml("收归到左侧栏（合并双侧栏）")}" aria-label="${tHtml("收归到左侧栏")}" type="button">${mergeLeftIcon}</button>
      <nav class="wx-rail-nav" aria-label="${escapeHtml(navAriaLabel)}">
        ${visibleEntries.map((e) => e.html).join("")}
      </nav>
      ${pagerHtml}
      <div class="wx-rail-footer">
        <button id="fp-split-rail-new-btn" class="wx-rail-util-btn" title="${tHtml("添加社交账号")}" aria-label="${tHtml("添加社交账号")}" type="button">
          ${ICON_PLUS}
        </button>
        <button id="fp-split-rail-edit-btn" class="wx-rail-util-btn" title="${tHtml("编辑当前社交账号")}" aria-label="${tHtml("编辑当前社交账号")}" type="button">
          ${ICON_EDIT}
        </button>
        <button id="fp-split-rail-expand-btn" class="wx-rail-util-btn ${!leftVisible ? "active" : ""}" title="${expandTip}" aria-label="${expandTip}" type="button">
          ${expandIcon}
        </button>
        ${
          !leftVisible
            ? `<button id="settings-btn" class="wx-rail-util-btn ${_state.globalShortcutError || updateState.result?.hasUpdate ? "has-warn" : ""}" title="${_state.globalShortcutError ? escapeHtml(_state.globalShortcutError) : t("设置与外观")}" type="button">
                 ${ICON_SETTINGS}
                 ${_state.globalShortcutError || updateState.result?.hasUpdate ? `<span class="warn-dot" aria-hidden="true"></span>` : ""}
               </button>`
            : rightVisible
              ? `<button class="wx-rail-util-btn" data-collapse-split-side="right" title="${tHtml("收起右侧内容")}" aria-label="${tHtml("收起右侧内容")}" type="button">${ICON_PANEL_RIGHT_CLOSE}</button>`
              : `<button class="wx-rail-util-btn active" data-expand-split-side="right" title="${tHtml("展开右侧社交内容")}" aria-label="${tHtml("展开右侧社交内容")}" type="button">${ICON_PANEL_RIGHT_OPEN}</button>`
        }
      </div>
    </aside>
  `;
}

function renderDesktopSplitSocialListCol(
  socialExtTab: DesktopExtensionTab,
  splitExtCtx: DesktopExtensionContext
): string {
  if (!computeDesktopSplitLayout().effectiveListVisible) return "";
  const listHtml = socialExtTab.renderList({
    ...splitExtCtx,
    searchQuery: desktopSplitSocialSearchQuery,
  });
  return `
    <section class="wx-split-social-list-col">
      <div class="wx-search-bar" data-wx-drag="1">
        <div class="wx-search-box">
          <span class="wx-search-icon">${ICON_SEARCH}</span>
          <input id="fp-split-list-search" class="wx-search-input" type="text" placeholder="${tHtml("搜索社交账号...")}" value="${escapeHtml(desktopSplitSocialSearchQuery)}" autocomplete="off" />
          ${desktopSplitSocialSearchQuery ? `<button id="fp-split-list-search-clear" class="wx-search-clear" title="${tHtml("清除搜索")}" type="button">×</button>` : ""}
        </div>
        <button id="fp-split-list-plus-btn" class="wx-plus-btn" title="${escapeHtml(socialExtTab.plusTitle(splitExtCtx))}" type="button">${ICON_PLUS}</button>
      </div>
      <div class="wx-list-scroll account-list">
        ${listHtml}
      </div>
    </section>
  `;
}

function renderDesktopTopCapsuleBar(state: ManagerSnapshot): string {
  const isMac = state.platform === "macos";
  const kbdText = isMac ? "⌘K" : "Ctrl K";
  const syncInd = getCloudSyncIndicator(state);
  const remoteCount = (state.remoteHosts ?? []).length;
  const winControls = renderWindowsCaptionControls(state.platform);

  const extCtx = buildDesktopExtensionContext(state);
  const rawSplitTab = findRawSplitExtensionTab();
  const extTabs = getDesktopExtensionTabs().filter((tab) => tab.id !== rawSplitTab?.id);
  const splitExtTab = findSplitExtensionTab();
  const activeExtTab = findDesktopExtensionTab(desktopTab);
  const splitSegActive = desktopTab === "chats";
  const splitModeControlHtml = !splitExtTab || activeExtTab?.fullWidthStage || desktopSocialSwitchMode === "rail"
    ? ""
    : desktopTab === splitExtTab.id
      ? `<button class="lg-topbar-chip" data-split-view-mode="both" title="${tHtml("回到左右分屏")}" type="button">${tHtml("分屏")}</button>`
      : `
        <div class="glass-seg-pill wx-split-mode-seg" role="group" aria-label="${tHtml("分屏布局")}">
          <button class="glass-seg-btn ${splitSegActive && desktopSplitViewMode === "left" ? "active" : ""}" data-split-view-mode="left" title="${tHtml("仅看左侧 AI（收起右侧）")}" type="button">${tHtml("助手")}</button>
          <button class="glass-seg-btn ${splitSegActive && desktopSplitViewMode === "both" ? "active" : ""}" data-split-view-mode="both" title="${tHtml("左右分屏并行")}" type="button">${tHtml("分屏")}</button>
          <button class="glass-seg-btn ${splitSegActive && desktopSplitViewMode === "right" ? "active" : ""}" data-split-view-mode="right" title="${tHtml("仅看右侧内容（收起左侧）")}" type="button">${escapeHtml(t(splitExtTab.railLabel?.(extCtx) ?? splitExtTab.label(extCtx)))}</button>
        </div>
      `;
  const extTabsHtml = extTabs
    .map(
      (tab) =>
        `<button class="lg-topbar-chip ${desktopTab === tab.id ? "active" : ""}" data-desktop-tab="${escapeHtml(tab.id)}" type="button">${escapeHtml(t(tab.label(extCtx)))}</button>`
    )
    .join("");

  return `
    <header class="glass-topbar" data-wx-drag="1">
      <div class="glass-topbar-left" data-wx-drag="1">
        ${renderAppLogoSvg("glass-topbar-brand-img")}
        <span class="glass-topbar-title">${tHtml("叠号")}</span>
        <div class="lg-topbar-nav-chips">
          <button class="lg-topbar-chip ${desktopTab === "contacts" ? "active" : ""}" data-desktop-tab="contacts" type="button">${tHtml("通讯录")}</button>
          <button class="lg-topbar-chip ${desktopTab === "pools" ? "active" : ""}" data-desktop-tab="pools" type="button">${tHtml("代理池")}</button>
          <button class="lg-topbar-chip ${desktopTab === "notes" ? "active" : ""}" data-desktop-tab="notes" type="button">${tHtml("笔记本")}</button>
          ${extTabsHtml}
          ${splitModeControlHtml}
        </div>
      </div>
      <div class="glass-topbar-right">
        ${(() => {
          const cuEnabled = Boolean(state.settings.computerUse?.enabled);
          if (!cuEnabled && remoteCount <= 0) return "";
          const hostCount = remoteCount + (cuEnabled ? 1 : 0);
          const tip = cuEnabled
            ? remoteCount > 0
              ? t("电脑控制已开启 · 共 {0} 台电脑在线（点击管理）", String(hostCount))
              : t("电脑控制已开启（点击管理设置）")
            : t("{0} 台远程电脑在线（点击管理）", String(remoteCount));
          const activeClass = modal.kind === "brain" && modal.tab === "computer" ? "active" : "";
          const badgeHtml =
            hostCount > 1
              ? `<span class="computer-control-count">${hostCount}</span>`
              : `<span class="computer-control-dot" aria-hidden="true"></span>`;
          return `<button id="topbar-computer-control-btn" class="glass-icon-pill computer-control-pill ${activeClass}" title="${escapeHtml(tip)}" type="button">${ICON_COMPUTER_CONTROL}${badgeHtml}</button>`;
        })()}
        <button id="topbar-refresh-btn" class="glass-icon-pill ${topbarRefreshing ? "spinning" : ""}" title="${tHtml("立即刷新云端配置（账号状态）")}" type="button" ${topbarRefreshing ? "disabled" : ""}>${ICON_REFRESH}</button>
        <button id="glass-cmd-palette-btn" class="glass-cmd-pill" title="${tHtml("打开快速命令与搜索")}" type="button">
          <span>${tHtml("命令")}</span>
          <span class="glass-cmd-kbd">${kbdText}</span>
        </button>
        <div class="glass-seg-pill" data-lg-lens="theme-seg" role="group" aria-label="${tHtml("主题切换")}">
          <button class="glass-seg-btn icon-pill ${themeMode === "light" ? "active" : ""}" data-appearance-theme="light" title="${tHtml("白天")}" type="button">${ICON_THEME_LIGHT}</button>
          <button class="glass-seg-btn icon-pill ${themeMode === "dark" ? "active" : ""}" data-appearance-theme="dark" title="${tHtml("夜晚")}" type="button">${ICON_THEME_DARK}</button>
          <button class="glass-seg-btn icon-pill ${themeMode === "system" ? "active" : ""}" data-appearance-theme="system" title="${tHtml("跟随系统")}" type="button">${ICON_THEME_SYSTEM}</button>
        </div>
        ${(() => {
          const acct = state.cloudAccount;
          const loggedIn = Boolean(acct?.loggedIn);
          const acctName = acct?.username?.trim() || "";
          const initial = acctName ? acctName[0].toUpperCase() : "U";
          const isPro = isEffectiveAccountPro(state);
          const showProUi = shouldShowProAccountUi(state);
          if (!loggedIn) {
            return `<button id="open-account-btn" class="glass-account-pill" title="${tHtml("登录或注册叠号账号")}" type="button"><span class="glass-account-icon">${ICON_ME}</span><span>${tHtml("登录")}</span></button>`;
          }
          return `<button id="open-account-btn" class="glass-account-pill is-logged-in" title="${tHtml("管理叠号账号：{0}", acctName)}" type="button"><span class="glass-account-avatar">${escapeHtml(initial)}</span><span class="glass-account-name">${escapeHtml(acctName)}</span>${showProUi && isPro ? `<span class="account-pro-badge">PRO</span>` : ""}</button>`;
        })()}
        <button id="sync-btn" class="glass-icon-pill ${syncInd?.dotClass === "online" ? "active" : ""}" title="${escapeHtml(syncInd ? syncInd.tooltip : t("多端加密同步"))}" type="button">${ICON_SYNC}</button>
        ${updateState.result?.hasUpdate ? `<button id="check-update-btn" class="lg-topbar-chip active" title="${tHtml("发现新版本")}" type="button">${tHtml("更新")}</button>` : ""}
        ${winControls}
      </div>
    </header>
  `;
}

function renderDesktopPaneToggleGroup(): string {
  return "";
}

function renderDesktopQuickMenu(state: ManagerSnapshot): string {
  if (!desktopQuickMenuOpen) return "";
  const enabledProviders = state.providers.filter((p) => p.enabled);
  return `
    <div id="desktop-quick-backdrop" class="wx-plus-backdrop"></div>
    <div class="wx-plus-menu" role="menu">
      <button class="wx-plus-item" data-desktop-quick-action="create-group" type="button">
        <span class="wx-plus-icon">${ICON_GROUP}</span>
        <span>${tHtml("发起多 AI 群聊")}</span>
      </button>
      <div class="wx-plus-divider"></div>
      ${enabledProviders
        .map((p) => {
          const unsupported = isUnsupportedProvider(p);
          return `
        <button class="wx-plus-item ${unsupported ? "is-unsupported" : ""}" data-desktop-quick-add="${escapeHtml(p.id)}" ${unsupported ? `title="${tHtml("暂未支持")}" disabled aria-disabled="true"` : ""} type="button">
          <span class="wx-plus-icon">${renderProviderLogo(p, "wx-plus-logo")}</span>
          <span>${tHtml("新增 {0} 账号", escapeHtml(localizeProviderShortName(p)))}</span>
        </button>
      `;
        })
        .join("")}
      <div class="wx-plus-divider"></div>
      <button class="wx-plus-item" data-desktop-quick-action="custom-provider" type="button">
        <span class="wx-plus-icon">${ICON_PLUS}</span>
        <span>${tHtml("添加自定义 AI 站点")}</span>
      </button>
      <button class="wx-plus-item" data-desktop-quick-action="external" type="button">
        <span class="wx-plus-icon">${ICON_CONTACTS}</span>
        <span>${tHtml("管理 API / CLI 成员")}</span>
      </button>
    </div>
  `;
}

type ChatFilterPill = {
  id: string;
  label: string;
  count: number;
  hasUnread: boolean;
  hasAlert: boolean;
};

function buildDefaultChatPlatformFilterPills(state: ManagerSnapshot): ChatFilterPill[] {
  const pills: ChatFilterPill[] = [
    { id: "all", label: t("全部"), count: 0, hasUnread: false, hasAlert: false },
  ];
  if (state.groupChats.length > 0) {
    pills.push({
      id: "group",
      label: t("群聊"),
      count: state.groupChats.length,
      hasUnread: state.groupChats.some((g) => getUnreadCount(unreadKeyForGroup(g.id)) > 0),
      hasAlert: state.groupChats.some((g) => groupHasNeedsAuth(g)),
    });
  }
  const byProvider = new Map<string, AccountRecord[]>();
  for (const acc of state.accounts) {
    const arr = byProvider.get(acc.providerId);
    if (arr) arr.push(acc);
    else byProvider.set(acc.providerId, [acc]);
  }
  for (const prov of state.providers) {
    if (!prov.enabled) continue;
    const accs = byProvider.get(prov.id) ?? [];
    if (prov.isCustom && accs.length === 0) continue;
    pills.push({
      id: prov.id,
      label: localizeProviderShortName(prov),
      count: accs.length,
      hasUnread: accs.some((a) => getUnreadCount(unreadKeyForAccount(a.providerId, a.uuid)) > 0),
      hasAlert: accs.some((a) => {
        const p = resolveAccountPresence(state, a);
        return p.state === "offline" || p.state === "limited";
      }),
    });
  }
  const exts = state.externalAgents ?? [];
  if (exts.length > 0) {
    pills.push({
      id: "external",
      label: "API/CLI",
      count: exts.length,
      hasUnread: exts.some((e) =>
        getUnreadCount(unreadKeyForAccount(e.kind === "openai_api" ? "api" : "cli", e.id)) > 0
      ),
      hasAlert: false,
    });
  }
  return pills;
}

function buildAllChatPlatformFilterPills(state: ManagerSnapshot): ChatFilterPill[] {
  const defaults = buildDefaultChatPlatformFilterPills(state);
  if (chatFilterPrefs.order.length === 0) return defaults;
  const allPill = defaults[0];
  const rest = defaults.slice(1);
  const rankMap = new Map<string, number>();
  chatFilterPrefs.order.forEach((id, idx) => {
    if (!rankMap.has(id)) rankMap.set(id, idx);
  });
  const sorted = [...rest].sort((a, b) => {
    const ra = rankMap.get(a.id);
    const rb = rankMap.get(b.id);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return 0;
  });
  return [allPill, ...sorted];
}

function buildChatPlatformFilterPills(state: ManagerSnapshot): ChatFilterPill[] {
  const hiddenSet = new Set(chatFilterPrefs.hidden);
  return buildAllChatPlatformFilterPills(state).filter(
    (p) => p.id === "all" || !hiddenSet.has(p.id)
  );
}

function resolveEffectiveChatFilter(pills: ChatFilterPill[]): string {
  if (isUnsupportedProviderId(chatPlatformFilter, snapshot)) return "all";
  return pills.some((p) => p.id === chatPlatformFilter) ? chatPlatformFilter : "all";
}

function matchesChatFilterForHit(hit: GlobalSearchHit, filter: string): boolean {
  if (filter === "all") return true;
  if (filter === "group") return hit.kind === "group";
  if (filter === "external") {
    return hit.kind !== "group" && (hit.providerId === "api" || hit.providerId === "cli");
  }
  return hit.kind !== "group" && hit.providerId === filter;
}

function renderChatPlatformFilterBar(state: ManagerSnapshot, variant: "desktop" | "mobile"): string {
  const allPills = buildAllChatPlatformFilterPills(state);
  if (allPills.length <= 2) return "";
  const rawPills = buildChatPlatformFilterPills(state);
  const pills = variant === "mobile" ? rawPills.filter((p) => !isUnsupportedProviderId(p.id, state)) : rawPills;
  const activeId = resolveEffectiveChatFilter(pills);
  return `
    <div class="wx-chat-filter-bar ${variant === "mobile" ? "is-mobile" : ""}" ${variant === "mobile" ? `data-lg-lens-axis="x"` : ""} role="tablist">
      ${pills
        .map((p) => {
          const unsupported = isUnsupportedProviderId(p.id, state);
          const active = !unsupported && p.id === activeId;
          const dotHtml =
            !active && !unsupported && p.hasUnread
              ? `<span class="wx-filter-dot unread"></span>`
              : !active && !unsupported && p.hasAlert
                ? `<span class="wx-filter-dot alert"></span>`
                : "";
          return `<button class="wx-chat-filter-pill ${active ? "active" : ""} ${unsupported ? "is-unsupported" : ""}" data-chat-filter="${escapeHtml(p.id)}" role="tab" aria-selected="${active}" type="button" ${unsupported ? `disabled aria-disabled="true" title="${tHtml("暂未支持")}"` : ""}>${escapeHtml(p.label)}${dotHtml}</button>`;
        })
        .join("")}
      <button id="chat-filter-config-btn" class="wx-chat-filter-config-btn" type="button" title="${tHtml("自定义显示与排序")}" aria-label="${tHtml("自定义显示与排序")}">${ICON_SETTINGS}</button>
    </div>
  `;
}



function renderDesktopContactsTab(
  state: ManagerSnapshot,
  provider: ProviderInfo,
  query: string
): string {
  const q = query.trim().toLowerCase();
  const enabledProviders = state.providers.filter((p) => p.enabled);
  const canReorder =
    modal.kind === "none" && state.conflicts.length === 0 && !busy;

  const sectionsHtml = enabledProviders
    .map((p, pIdx) => {
      const pAccounts = state.accounts.filter((a) => a.providerId === p.id);
      const filtered = q
        ? pAccounts.filter(
            (a) =>
              a.alias.toLowerCase().includes(q) ||
              p.name.toLowerCase().includes(q) ||
              p.shortName.toLowerCase().includes(q) ||
              (a.proxyUrl ?? "").toLowerCase().includes(q)
          )
        : pAccounts;
      if (q && filtered.length === 0 && !p.name.toLowerCase().includes(q)) {
        return "";
      }
      const groupKey = `provider:${p.id}`;
      const collapsed = !q && desktopCollapsedGroups.has(groupKey);
      const isSelectedProv = p.id === provider.id;
      const canReorderProv = !q && canReorder && enabledProviders.length > 1;
      const canReorderAccs = !q && canReorder && filtered.length > 1;

      return `
        <div class="wx-contact-section ${isSelectedProv ? "current-prov" : ""} ${isUnsupportedProvider(p) ? "is-unsupported" : ""}">
          <div class="wx-group-head" data-toggle-desktop-group="${escapeHtml(groupKey)}">
            <span class="wx-chevron">${collapsed ? ICON_CHEVRON_RIGHT : ICON_CHEVRON_DOWN}</span>
            <span class="wx-group-logo-wrap">${renderProviderLogo(p, "wx-group-logo")}</span>
            <span class="wx-group-title">${escapeHtml(localizeProviderName(p))}</span>
            <span class="wx-group-count">${filtered.length}</span>
            ${canReorderProv ? `
              <div class="reorder-stack section-reorder-stack">
                <button class="reorder-btn" data-move-provider-id="${escapeHtml(p.id)}" data-move-dir="up" title="${tHtml("上移")}" aria-label="${tHtml("上移")}" type="button" ${pIdx === 0 ? "disabled" : ""}>▲</button>
                <button class="reorder-btn" data-move-provider-id="${escapeHtml(p.id)}" data-move-dir="down" title="${tHtml("下移")}" aria-label="${tHtml("下移")}" type="button" ${pIdx === enabledProviders.length - 1 ? "disabled" : ""}>▼</button>
              </div>
            ` : ""}
            ${p.isCustom ? `<button class="wx-group-add-btn danger" data-delete-custom-provider="${escapeHtml(p.id)}" title="${tHtml("删除自定义站点「{0}」", escapeHtml(localizeProviderName(p)))}" type="button">${ICON_TRASH}</button>` : ""}
            <button class="wx-group-add-btn ${isUnsupportedProvider(p) ? "is-unsupported" : ""}" data-desktop-add-provider="${escapeHtml(p.id)}" title="${isUnsupportedProvider(p) ? tHtml("暂未支持") : tHtml("新增 {0} 账号", escapeHtml(localizeProviderShortName(p)))}" type="button" ${isUnsupportedProvider(p) ? `disabled aria-disabled="true"` : ""}>${ICON_PLUS}</button>
          </div>
          ${
            collapsed
              ? ""
              : `<div class="wx-contact-items">
                  ${
                    filtered.length === 0
                      ? isUnsupportedProvider(p)
                        ? `<div class="wx-contact-empty is-unsupported">${tHtml("暂未支持")}</div>`
                        : `<div class="wx-contact-empty" data-desktop-add-provider="${escapeHtml(p.id)}">${tHtml("点击添加第一个 {0} 账号", escapeHtml(localizeProviderShortName(p)))}</div>`
                      : filtered
                          .map((acc, aIdx) => {
                            const active = viewMode === "provider" && isSameKey(state.activeAccount, acc);
                            const switching = isSameKey(effectiveSwitchingKey(state), acc);
                            const quotaState = resolveQuotaState(acc);
                            const pageError = findAccountPageError(state, acc);
                            const presence = resolveAccountPresence(state, acc);
                            const sidebarQuota = buildSidebarQuotaSummary(acc, presence, quotaState);
                            const isAlertSub = presence.state === "offline" || presence.state === "limited";
                            const poolSummary = resolveAccountPoolSummary(state, acc);
                            const poolRouteText = poolSummary
                              ? poolSummary.pinnedNodeName
                                ? t("池:{0}·{1}", poolSummary.poolName, poolSummary.pinnedNodeName)
                                : t("池:{0}", poolSummary.poolName)
                              : acc.proxyUrl
                                ? t("独立代理")
                                : "";
                            const statusSub =
                              presence.state === "offline"
                                ? (pageError ? tBackend(pageError) : t("需重登"))
                                : !sidebarQuota
                                  ? presence.state === "limited"
                                    ? t("已限额{0}", presence.resetText ? ` · ${presence.resetText}` : "")
                                    : acc.quotaText ? tBackend(acc.quotaText) : ""
                                  : "";
                            const subParts = [
                              statusSub,
                              poolRouteText,
                              usesNativeDirectStage(acc) ? t("⚡协议") : t("网页"),
                            ].filter(Boolean);
                            return `
                              <div class="wx-contact-row account-row ${active ? "active" : ""} ${switching ? "switching" : ""} ${presence.state === "limited" ? "is-limited" : ""}" data-provider-id="${escapeHtml(acc.providerId)}" data-switch-uuid="${escapeHtml(acc.uuid)}" ${canReorderAccs ? `draggable="true"` : ""}>
                                ${(() => {
                                  const av = resolveAccountAvatarUrl(acc);
                                  return `<div class="wx-contact-avatar ${av ? "has-photo" : ""} ${isAlertSub ? "warn" : ""}">
                                  ${av ? `<img src="${escapeHtml(av)}" alt="" class="wx-avatar-img" data-avatar-fallback="${escapeHtml(computeAvatarText(acc))}" />` : `<span>${escapeHtml(computeAvatarText(acc))}</span>`}
                                  ${renderPresencePip(presence)}
                                </div>`;
                                })()}
                                <div class="wx-contact-meta">
                                  <div class="wx-contact-name-row">
                                    <span class="wx-contact-name">${escapeHtml(localizeAccountAlias(acc.alias))}</span>
                                  </div>
                                  <div class="wx-contact-sub ${presence.state === "limited" ? "limited" : isAlertSub ? "warn" : ""}">${escapeHtml(subParts.join(" · ") || t("点击打开会话"))}</div>
                                  ${renderSidebarQuotaStrip(acc, sidebarQuota)}
                                </div>
                                <div class="wx-row-ops row-ops">
                                  ${canReorderAccs ? `
                                    <div class="reorder-stack">
                                      <button class="reorder-btn" data-provider-id="${escapeHtml(acc.providerId)}" data-move-uuid="${escapeHtml(acc.uuid)}" data-move-dir="up" title="${tHtml("上移")}" aria-label="${tHtml("上移")}" type="button" ${aIdx === 0 ? "disabled" : ""}>▲</button>
                                      <button class="reorder-btn" data-provider-id="${escapeHtml(acc.providerId)}" data-move-uuid="${escapeHtml(acc.uuid)}" data-move-dir="down" title="${tHtml("下移")}" aria-label="${tHtml("下移")}" type="button" ${aIdx === filtered.length - 1 ? "disabled" : ""}>▼</button>
                                    </div>
                                  ` : ""}
                                  <button class="wx-row-op-btn" data-provider-id="${escapeHtml(acc.providerId)}" data-rename-uuid="${escapeHtml(acc.uuid)}" title="${tHtml("编辑")}" type="button">${ICON_EDIT}</button>
                                  <button class="wx-row-op-btn danger" data-provider-id="${escapeHtml(acc.providerId)}" data-remove-uuid="${escapeHtml(acc.uuid)}" title="${tHtml("移除")}" type="button">${ICON_TRASH}</button>
                                </div>
                              </div>
                            `;
                          })
                          .join("")
                  }
                </div>`
          }
        </div>
      `;
    })
    .join("");

  const extAgents = getDirectListExternalAgents(state).filter(
    (e) =>
      !q ||
      e.name.toLowerCase().includes(q) ||
      (e.model || "").toLowerCase().includes(q) ||
      (e.command || "").toLowerCase().includes(q)
  );
  const extCollapsed = !q && desktopCollapsedGroups.has("ext:all");
  const extSectionHtml = `
    <div class="wx-contact-section">
      <div class="wx-group-head" data-toggle-desktop-group="ext:all">
        <span class="wx-chevron">${extCollapsed ? ICON_CHEVRON_RIGHT : ICON_CHEVRON_DOWN}</span>
        <span class="wx-group-icon-pill ext">AI</span>
        <span class="wx-group-title">${tHtml("内置大脑 · API / CLI")}</span>
        <span class="wx-group-count">${extAgents.length}</span>
        <button class="wx-group-add-btn" data-desktop-quick-action="external" title="${tHtml("管理 API / CLI")}" type="button">${ICON_EDIT}</button>
      </div>
      ${
        extCollapsed
          ? ""
          : `<div class="wx-contact-items">
              ${
                extAgents.length === 0
                  ? `<div class="wx-contact-empty" data-desktop-quick-action="external">${tHtml("点击接入 OpenAI API 或本地 CLI")}</div>`
                  : extAgents
                      .map((e) => {
                        const pid: ProviderId = e.kind === "openai_api" ? "api" : "cli";
                        const active =
                          viewMode === "provider" &&
                          state.activeAccount?.providerId === pid &&
                          state.activeAccount?.uuid === e.id;
                        return `
                          <div class="wx-contact-row ${active ? "active" : ""}" data-desktop-ext-id="${escapeHtml(e.id)}">
                            <div class="wx-contact-avatar wx-ext-avatar">
                              <span>${escapeHtml(Array.from(e.name.trim())[0] || "A")}</span>
                              ${active ? `<span class="wx-online-pip"></span>` : ""}
                            </div>
                            <div class="wx-contact-meta">
                              <div class="wx-contact-name-row">
                                <span class="wx-contact-name">${escapeHtml(e.name)}</span>
                                <span class="wx-brand-tag ext">${e.kind === "openai_api" ? "API" : "CLI"}</span>
                                ${renderExternalAgentLocationBadges(state, e)}
                              </div>
                              <div class="wx-contact-sub">${escapeHtml(e.kind === "openai_api" ? e.model || e.baseUrl : [e.command, ...e.args].join(" "))}</div>
                            </div>
                          </div>
                        `;
                      })
                      .join("")
              }
            </div>`
      }
    </div>
  `;

  const matchedGroups = state.groupChats.filter(
    (g) => !q || g.name.toLowerCase().includes(q)
  );
  const groupsCollapsed = !q && desktopCollapsedGroups.has("groups:all");
  const groupsSectionHtml = `
    <div class="wx-contact-section">
      <div class="wx-group-head" data-toggle-desktop-group="groups:all">
        <span class="wx-chevron">${groupsCollapsed ? ICON_CHEVRON_RIGHT : ICON_CHEVRON_DOWN}</span>
        <span class="wx-group-icon-pill group">${ICON_GROUP}</span>
        <span class="wx-group-title">${tHtml("多 AI 协同群聊")}</span>
        <span class="wx-group-count">${matchedGroups.length}</span>
        <button class="wx-group-add-btn" data-desktop-quick-action="create-group" title="${tHtml("发起新群聊")}" type="button">${ICON_PLUS}</button>
      </div>
      ${
        groupsCollapsed
          ? ""
          : `<div class="wx-contact-items">
              ${
                matchedGroups.length === 0
                  ? `<div class="wx-contact-empty" data-desktop-quick-action="create-group">${tHtml("点击发起第一个多 AI 群聊")}</div>`
                  : matchedGroups
                      .map((g, gIdx) => {
                        const active = viewMode === "groups" && state.activeGroupId === g.id;
                        const canReorderGroups = !q && canReorder && matchedGroups.length > 1;
                        return `
                          <div class="wx-contact-row group-row ${active ? "active" : ""}" data-select-group-id="${escapeHtml(g.id)}">
                            <div class="wx-contact-avatar wx-group-avatar-wrap">
                              ${renderGroupAvatarGrid(state, g, "mini")}
                            </div>
                            <div class="wx-contact-meta">
                              <div class="wx-contact-name-row">
                                <span class="wx-contact-name">${escapeHtml(g.name)}</span>
                              </div>
                              <div class="wx-contact-sub">${tHtml("{0} 个成员 · {1} 条消息", g.members.length, g.messages.length + (state.historyStarts?.[`group:${g.id}`] ?? 0))}</div>
                            </div>
                            ${canReorderGroups ? `
                              <div class="wx-row-ops row-ops">
                                <div class="reorder-stack">
                                  <button class="reorder-btn" data-move-group-id="${escapeHtml(g.id)}" data-move-dir="up" title="${tHtml("上移")}" aria-label="${tHtml("上移")}" type="button" ${gIdx === 0 ? "disabled" : ""}>▲</button>
                                  <button class="reorder-btn" data-move-group-id="${escapeHtml(g.id)}" data-move-dir="down" title="${tHtml("下移")}" aria-label="${tHtml("下移")}" type="button" ${gIdx === matchedGroups.length - 1 ? "disabled" : ""}>▼</button>
                                </div>
                              </div>
                            ` : ""}
                          </div>
                        `;
                      })
                      .join("")
              }
            </div>`
      }
    </div>
  `;

  const alertCount = collectDashboardAlertItems(state).length;
  return `
    <div class="wx-contacts-toolbar">
      <button id="smart-switch-btn" class="wx-tool-chip" title="${tHtml("智能切到 {0} 最高额度账号", escapeHtml(localizeProviderShortName(provider)))}" type="button">${ICON_BOLT}<span>${tHtml("智能切号")}</span></button>
      <button id="sort-quota-btn" class="wx-tool-chip" title="${tHtml("按剩余额度降序排列 {0}", escapeHtml(localizeProviderShortName(provider)))}" type="button">${ICON_SORT}<span>${tHtml("额度排序")}</span></button>
      <button id="sync-all-btn" class="wx-tool-chip" title="${tHtml("刷新全平台可用额度")}" type="button">${ICON_REFRESH}<span>${tHtml("刷额度")}</span></button>
      <button id="open-dashboard-btn" class="wx-tool-chip ${alertCount > 0 ? "has-alert" : ""}" title="${tHtml("额度与登录态总览看板")}" type="button"><span>${tHtml("总览")}</span>${alertCount > 0 ? `<span class="wx-tool-alert-dot">${alertCount > 99 ? "99+" : alertCount}</span>` : ""}</button>
      <button class="wx-tool-chip" data-desktop-quick-action="custom-provider" title="${tHtml("添加自定义隔离网页站点")}" type="button">${ICON_PLUS}<span>${tHtml("自定义站点")}</span></button>
    </div>
    <div class="wx-contacts-scroll-body">
      ${sectionsHtml}
      ${extSectionHtml}
      ${groupsSectionHtml}
    </div>
  `;
}

function renderDesktopPoolsTab(state: ManagerSnapshot, query: string): string {
  const pools = state.proxyPools ?? [];
  const q = query.trim().toLowerCase();
  const filtered = q
    ? pools.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.proxies.some((x) => x.toLowerCase().includes(q)) ||
          (p.subscriptionUrl ?? "").toLowerCase().includes(q) ||
          (p.subscriptionNodes ?? []).some((n) => n.name.toLowerCase().includes(q)) ||
          (p.timezone ?? "").toLowerCase().includes(q)
      )
    : pools;
  const boundCountByPool = new Map<string, AccountRecord[]>();
  for (const acc of state.accounts) {
    if (acc.proxyPoolId) {
      const arr = boundCountByPool.get(acc.proxyPoolId) ?? [];
      arr.push(acc);
      boundCountByPool.set(acc.proxyPoolId, arr);
    }
  }
  const directCustomProxies = state.accounts.filter(
    (a) =>
      !a.proxyPoolId &&
      a.proxyUrl &&
      (!q ||
        a.alias.toLowerCase().includes(q) ||
        a.proxyUrl.toLowerCase().includes(q))
  );

  return `
    <div class="wx-pools-col">
      <div class="wx-pools-head-card">
        <div>
          <div class="wx-pools-title">${tHtml("全局代理池")}</div>
          <div class="wx-pools-sub">${tHtml("共 {0} 个代理池 · 自动健康检查与轮询隔离", pools.length)}</div>
        </div>
        <button id="proxy-pool-btn" class="wx-pill-btn primary" type="button">${tHtml("管理代理池")}</button>
      </div>
      ${
        filtered.length === 0
          ? `<div class="wx-empty-col">
               <div class="wx-empty-text">${q ? t("未找到匹配的代理池") : t("尚未创建代理池")}</div>
               <button class="wx-pill-btn primary" data-desktop-quick-action="proxy-pool-create" type="button">${tHtml("+ 新建代理池")}</button>
             </div>`
          : `<div class="wx-pool-list">
              ${filtered
                .map((pool) => {
                  const bound = boundCountByPool.get(pool.id) ?? [];
                  const subCount = (pool.subscriptionNodes ?? []).filter((n) => n.enabled).length;
                  const totalNodes = pool.proxies.length + subCount;
                  return `
                    <div class="wx-pool-card" data-edit-proxy-pool-id="${escapeHtml(pool.id)}">
                      <div class="wx-pool-card-top">
                        <span class="wx-pool-name">${escapeHtml(pool.name)}</span>
                        <span class="wx-brand-tag">${tHtml("{0} 节点{1}", totalNodes, subCount > 0 ? t(" · 含订阅") : "")}</span>
                      </div>
                      <div class="wx-pool-meta">
                        <span>${tHtml("时区: {0}", escapeHtml(pool.timezone || t("跟随系统")))}</span>
                        <span>${tHtml("已绑 {0} 账号", bound.length)}</span>
                      </div>
                      ${
                        bound.length > 0
                          ? `<div class="wx-pool-accounts">${bound
                              .slice(0, 4)
                              .map((a) => `<span class="wx-pool-acc-chip">${escapeHtml(a.alias)}</span>`)
                              .join("")}${bound.length > 4 ? `<span class="wx-pool-acc-chip">+${bound.length - 4}</span>` : ""}</div>`
                          : ""
                      }
                    </div>
                  `;
                })
                .join("")}
            </div>`
      }
      ${
        directCustomProxies.length > 0
          ? `<div class="wx-pool-standalone">
               <div class="wx-group-title">${tHtml("独立代理账号 ({0})", directCustomProxies.length)}</div>
               ${directCustomProxies
                 .map(
                   (a) => `
                 <div class="wx-contact-row" data-provider-id="${escapeHtml(a.providerId)}" data-switch-uuid="${escapeHtml(a.uuid)}">
                   <div class="wx-contact-avatar"><span>${escapeHtml(computeAvatarText(a))}</span></div>
                   <div class="wx-contact-meta">
                     <div class="wx-contact-name">${escapeHtml(a.alias)}</div>
                     <div class="wx-contact-sub">${escapeHtml(a.proxyUrl || "")}</div>
                   </div>
                 </div>
               `
                 )
                 .join("")}
             </div>`
          : ""
      }
    </div>
  `;
}

function renderDesktopNotesTab(state: ManagerSnapshot, query: string): string {
  const notes = state.notes ?? [];
  const q = query.trim().toLowerCase();
  const filtered = q
    ? notes.filter(
        (n) =>
          n.title.toLowerCase().includes(q) ||
          n.content.toLowerCase().includes(q) ||
          (n.tags ?? []).some((tg) => tg.toLowerCase().includes(q)) ||
          (n.sourceLabel ?? "").toLowerCase().includes(q)
      )
    : notes;
  return `
    <div class="wx-pools-col">
      <div class="wx-pools-head-card">
        <div>
          <div class="wx-pools-title">${tHtml("全局笔记本")}</div>
          <div class="wx-pools-sub">${tHtml("共 {0} 篇笔记 · 支持随账号加密云同步", notes.length)}</div>
        </div>
        <button id="notes-new-btn" class="wx-pill-btn primary" type="button">${tHtml("+ 新建笔记")}</button>
      </div>
      <label class="ai-note-toggle-row ${state.settings.aiNoteAccessEnabled ? "is-on" : ""}">
        <span class="ai-note-toggle-text">
          <strong>${tHtml("允许 AI 读写笔记本")}</strong>
          <small>${state.settings.aiNoteAccessEnabled ? tHtml("已开启：单聊与群聊 AI 可读取目录、新建/追加或申请改写笔记") : tHtml("已关闭：AI 不会感知或修改你的笔记")}</small>
        </span>
        <input type="checkbox" class="setting-checkbox" data-ai-note-access-toggle="1" ${state.settings.aiNoteAccessEnabled ? "checked" : ""} />
      </label>
      ${
        filtered.length === 0
          ? `<div class="wx-empty-col">
               <div class="wx-empty-text">${q ? t("未找到匹配的笔记") : t("暂无笔记，可从 AI 回复一键收藏或点击新建")}</div>
               ${!q ? `<button class="wx-pill-btn primary" data-desktop-quick-action="new-note" type="button">${tHtml("+ 新建第一篇笔记")}</button>` : ""}
             </div>`
          : `<div class="wx-note-list">
              ${filtered
                .map((n) => {
                  const preview = n.content.replace(/\s+/g, " ").trim().slice(0, 90);
                  const tagsHtml = (n.tags ?? [])
                    .slice(0, 3)
                    .map((tg) => `<span class="wx-note-tag">#${escapeHtml(tg)}</span>`)
                    .join("");
                  return `
                    <div class="wx-note-card ${n.pinned ? "is-pinned" : ""}" data-open-note-id="${escapeHtml(n.id)}">
                      <div class="wx-note-card-top">
                        <span class="wx-note-title">${n.pinned ? `<span class="wx-note-pin" title="${tHtml("已置顶")}">★</span>` : ""}${escapeHtml(n.title)}</span>
                        <span class="wx-note-time">${escapeHtml(formatShortTime(n.updatedAtMs))}</span>
                      </div>
                      ${preview ? `<div class="wx-note-preview">${escapeHtml(preview)}</div>` : ""}
                      ${tagsHtml || n.sourceLabel ? `<div class="wx-note-meta">${tagsHtml}${n.sourceLabel ? `<span class="wx-note-src">${escapeHtml(n.sourceLabel)}</span>` : ""}</div>` : ""}
                    </div>
                  `;
                })
                .join("")}
            </div>`
      }
    </div>
  `;
}

function renderDesktopMiddleColumn(state: ManagerSnapshot, provider: ProviderInfo): string {
  const extTab = findDesktopExtensionTab(desktopTab);
  const extCtx = extTab ? buildDesktopExtensionContext(state) : null;
  let bodyHtml = "";
  if (extTab && extCtx) {
    bodyHtml = extTab.renderList(extCtx);
  } else if (desktopTab === "chats") {
    bodyHtml = renderDesktopChatsTab(mainRuntimeContext, state, desktopSearchQuery);
  } else if (desktopTab === "contacts") {
    bodyHtml = renderDesktopContactsTab(state, provider, desktopSearchQuery);
  } else if (desktopTab === "notes") {
    bodyHtml = renderDesktopNotesTab(state, desktopSearchQuery);
  } else {
    bodyHtml = renderDesktopPoolsTab(state, desktopSearchQuery);
  }
  const placeholder =
    extTab && extCtx
      ? t(extTab.searchPlaceholder(extCtx))
      : desktopTab === "chats"
        ? t("搜索会话、AI 或群聊...")
        : desktopTab === "contacts"
          ? t("搜索平台、账号、代理...")
          : desktopTab === "notes"
            ? t("搜索笔记标题、正文或标签...")
            : t("搜索代理池或节点...");

  let plusTitle = t("快速新建");
  if (extTab && extCtx) {
    plusTitle = t(extTab.plusTitle(extCtx));
  } else if (desktopTab === "notes") {
    plusTitle = t("新建笔记");
  } else if (desktopTab === "pools") {
    plusTitle = t("新建代理池");
  } else if (desktopTab === "chats") {
    const effective = resolveEffectiveChatFilter(buildChatPlatformFilterPills(state));
    if (effective === "group") {
      plusTitle = t("发起群聊");
    } else if (effective === "external") {
      plusTitle = t("管理 API / CLI 成员");
    } else if (effective !== "all") {
      const targetProv = state.providers.find((p) => p.id === effective);
      plusTitle = targetProv
        ? t("新增 {0} 账号", localizeProviderShortName(targetProv))
        : t("新增账号");
    }
  }

  return `
    <section class="middle-column wx-middle-col">
      <div class="wx-search-bar" data-wx-drag="1">
        <div class="wx-search-box">
          <span class="wx-search-icon">${ICON_SEARCH}</span>
          <input id="desktop-search-input" class="wx-search-input" type="text" placeholder="${placeholder}" value="${escapeHtml(desktopSearchQuery)}" autocomplete="off" />
          ${desktopSearchQuery ? `<button id="desktop-search-clear" class="wx-search-clear" title="${tHtml("清除搜索")}" type="button">×</button>` : ""}
        </div>
        ${
          desktopTab === "chats"
            ? `<button id="desktop-chat-sort-toggle-btn" class="wx-plus-btn wx-sort-toggle-btn ${desktopChatSortMode === "recent" ? "active" : ""}" data-chat-sort-toggle="1" title="${desktopChatSortMode === "recent" ? tHtml("当前：新消息置前（点击切回固定顺序）") : tHtml("当前：固定顺序，可拖动排序（点击切为新消息置前）")}" aria-label="${tHtml("消息列表排序")}" type="button">${ICON_SORT}</button>`
            : ""
        }
        <button id="desktop-quick-plus-btn" class="wx-plus-btn ${desktopQuickMenuOpen ? "active" : ""}" title="${escapeHtml(plusTitle)}" type="button">${ICON_PLUS}</button>
      </div>
      ${renderDesktopQuickMenu(state)}
      ${renderConflictsHtml(state)}
      <div class="wx-list-scroll account-list">
        ${bodyHtml}
      </div>
      <div id="wx-list-resizer" class="wx-col-resizer wx-list-resizer" title="${tHtml("拖拽缩放账号列表宽度（双击恢复默认，拖至最左收起）")}"></div>
    </section>
  `;
}



function renderWindowsCaptionControls(platform: ManagerSnapshot["platform"]): string {
  if (platform !== "windows") return "";
  return `
    <div class="wx-win-controls">
      <button id="win-minimize-btn" class="wx-win-btn" title="${tHtml("最小化")}" aria-label="${tHtml("最小化")}" type="button">${ICON_WIN_MIN}</button>
      <button id="win-maximize-btn" class="wx-win-btn" title="${tHtml("最大化 / 还原")}" aria-label="${tHtml("最大化")}" type="button">${ICON_WIN_MAX}</button>
      <button id="win-close-btn" class="wx-win-btn close" title="${tHtml("关闭")}" aria-label="${tHtml("关闭")}" type="button">${ICON_WIN_CLOSE}</button>
    </div>
  `;
}

function renderDesktopLeftStageSplitBtn(): string {
  if (!isDesktopSplitWorkspaceActive()) return "";
  if (desktopSplitViewMode === "both") {
    return `<button class="wx-hdr-btn icon-only" data-collapse-split-side="left" title="${tHtml("收起左侧内容")}" aria-label="${tHtml("收起左侧内容")}" type="button">${ICON_PANEL_LEFT_CLOSE}</button>`;
  }
  if (desktopSplitViewMode === "left") {
    return `<button class="wx-hdr-btn icon-only" data-expand-split-side="right" title="${tHtml("展开右侧社交")}" aria-label="${tHtml("展开右侧社交")}" type="button">${ICON_PANEL_RIGHT_OPEN}</button>`;
  }
  return "";
}



function isSameKey(a: AccountKey | null, b: AccountRecord): boolean {
  return Boolean(a && a.providerId === b.providerId && a.uuid === b.uuid);
}


function isMobilePlatform(platform: ManagerSnapshot["platform"] | undefined): boolean {
  return platform === "android" || platform === "ios";
}

function syncViewModeFromSnapshot(state: ManagerSnapshot | null): void {
  if (!state) return;
  if (state.activeGroupId) {
    viewMode = "groups";
  } else if (state.activeAccount || state.switchingAccount) {
    viewMode = "provider";
  }
}

function parseCueRoleUuid(rawUuid: string): { baseUuid: string; roleUid: string | null } {
  const trimmed = (rawUuid ?? "").trim();
  const idx = trimmed.indexOf("#");
  if (idx > 0) {
    const baseUuid = trimmed.slice(0, idx).trim();
    const roleUid = trimmed.slice(idx + 1).trim();
    return { baseUuid, roleUid: roleUid || null };
  }
  return { baseUuid: trimmed, roleUid: null };
}

function baseMemberKey(key: AccountKey): AccountKey {
  if (key.providerId === "cue") {
    const { baseUuid } = parseCueRoleUuid(key.uuid);
    return { providerId: key.providerId, uuid: baseUuid };
  }
  return key;
}

function findAccountPageError(
  state: ManagerSnapshot | null,
  key: AccountKey
): string | null {
  if (!state?.accountErrors) return null;
  const bk = baseMemberKey(key);
  const hit = state.accountErrors.find(
    (e) => e.providerId === bk.providerId && e.uuid === bk.uuid
  );
  return hit && hit.message.trim() ? hit.message.trim() : null;
}

function isAccountGroupEligible(state: ManagerSnapshot, acc: AccountRecord): boolean {
  const provider = state.providers.find((p) => p.id === acc.providerId);
  if (!provider || !provider.enabled) return false;
  if (acc.authState !== "authenticated") return false;
  if (typeof acc.cookieExpiresAtMs === "number" && acc.cookieExpiresAtMs <= Date.now()) {
    return false;
  }
  if (findAccountPageError(state, acc)) return false;
  return true;
}

function formatShortTime(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatChatDividerTime(ms: number): string {
  const d = new Date(ms);
  const now = new Date();
  const timeStr = formatShortTime(ms);
  const sameYear = d.getFullYear() === now.getFullYear();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const targetStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((todayStart - targetStart) / 86_400_000);
  if (diffDays === 0) return timeStr;
  if (diffDays === 1) return t("昨天 {0}", timeStr);
  if (sameYear) return t("{0}月{1}日 {2}", d.getMonth() + 1, d.getDate(), timeStr);
  return t("{0}年{1}月{2}日 {3}", d.getFullYear(), d.getMonth() + 1, d.getDate(), timeStr);
}

function shouldShowChatTimeDivider(prevMs: number | null, currMs: number): boolean {
  if (prevMs === null) return true;
  if (currMs - prevMs >= 5 * 60 * 1000) return true;
  const p = new Date(prevMs);
  const c = new Date(currMs);
  return (
    p.getFullYear() !== c.getFullYear() ||
    p.getMonth() !== c.getMonth() ||
    p.getDate() !== c.getDate()
  );
}

function renderUserAvatarHtml(): string {
  return `<div class="chat-user-avatar" aria-hidden="true">${ICON_ME}</div>`;
}

function groupHasNeedsAuth(group: GroupChatRecord): boolean {
  return group.messages.some((m) => m.status === "needs_auth");
}

function isExternalProviderId(providerId: ProviderId): boolean {
  return providerId === "api" || providerId === "cli";
}

function isLocalhostApiUrl(rawUrl: string): boolean {
  const clean = rawUrl.trim();
  if (!clean) return false;
  try {
    const u = new URL(clean.includes("://") ? clean : `https://${clean}`);
    const h = u.hostname.toLowerCase();
    if (
      h === "localhost" ||
      h === "127.0.0.1" ||
      h === "::1" ||
      h === "0.0.0.0" ||
      h.endsWith(".local") ||
      h.endsWith(".localhost")
    ) {
      return true;
    }
    if (/^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h)) {
      return true;
    }
  } catch {}
  return false;
}

function isRemoteHostedAgent(state: ManagerSnapshot, ext: ExternalAgentRecord): boolean {
  const hostId = ext.hostDeviceId?.trim();
  if (!hostId) return false;
  const localId = state.localDeviceId?.trim();
  if (localId) return hostId !== localId;
  return isMobilePlatform(state.platform);
}

function getRemoteHostStatus(
  state: ManagerSnapshot,
  ext: ExternalAgentRecord
):
  | { isRemote: false }
  | { isRemote: true; allowed: boolean; hostName: string; online: boolean; remoteControlEnabled: boolean } {
  if (!isRemoteHostedAgent(state, ext)) return { isRemote: false };
  const allowed = Boolean(state.remoteControlSyncAllowed);
  const host = allowed ? (state.remoteHosts ?? []).find((h) => h.deviceId === ext.hostDeviceId) : undefined;
  const online = Boolean(allowed && host && Date.now() - host.lastSeenMs <= 120_000);
  const remoteControlEnabled = Boolean(allowed && host?.remoteControlEnabled);
  const hostName = ext.hostDeviceName || host?.deviceName || t("远程电脑");
  return { isRemote: true, allowed, hostName, online, remoteControlEnabled };
}

const BRAIN_PROTOCOL_PROVIDERS: ReadonlySet<ProviderId> = new Set([
  "muse",
  "hark",
  "cue",
  "xiaodou",
  "dot",
  "gemini",
]);

function getBrainProviderShortLabel(providerId: ProviderId, state?: ManagerSnapshot): string {
  if (providerId === "muse") return "Muse";
  if (providerId === "hark") return "Hark";
  if (providerId === "cue") return "Cue";
  if (providerId === "xiaodou") return t("小豆");
  if (providerId === "dot") return "Dot";
  if (providerId === "gemini") return "Gemini";
  const prov = state?.providers.find((p) => p.id === providerId);
  return prov ? localizeProviderShortName(prov) : providerId;
}

function makeBrainKeyForAccount(providerId: ProviderId, uuid: string): string {
  return `${providerId}:${uuid}`;
}

function makeBrainKeyForExternalAgent(ext: ExternalAgentRecord): string {
  return `${ext.kind === "local_cli" ? "cli" : "api"}:${ext.id}`;
}

function getBrainEligibleProtocolAccounts(
  state: ManagerSnapshot,
  selectedKeys: string[] = []
): AccountRecord[] {
  const pickedSet = new Set(selectedKeys);
  const eligible = state.accounts.filter((a) => {
    const key = makeBrainKeyForAccount(a.providerId, a.uuid);
    if (pickedSet.has(key)) return true;
    return a.authState !== "logged_out";
  });
  return eligible.sort((a, b) => {
    const aAuth = a.authState === "authenticated" ? 0 : 1;
    const bAuth = b.authState === "authenticated" ? 0 : 1;
    if (aAuth !== bAuth) return aAuth - bAuth;
    const aProto = BRAIN_PROTOCOL_PROVIDERS.has(a.providerId) ? 0 : 1;
    const bProto = BRAIN_PROTOCOL_PROVIDERS.has(b.providerId) ? 0 : 1;
    if (aProto !== bProto) return aProto - bProto;
    return a.alias.localeCompare(b.alias);
  });
}

function resolveLocalBrainTarget(
  state: ManagerSnapshot,
  rawKey: string
):
  | {
      kind: "account";
      key: string;
      providerId: ProviderId;
      uuid: string;
      tag: string;
      label: string;
    }
  | {
      kind: "external";
      key: string;
      providerId: "api" | "cli";
      uuid: string;
      tag: string;
      label: string;
    }
  | null {
  const idx = rawKey.indexOf(":");
  if (idx <= 0) return null;
  const prefix = rawKey.slice(0, idx).trim();
  const id = rawKey.slice(idx + 1).trim();
  if (!id) return null;
  if (prefix === "api" || prefix === "cli") {
    const ext = (state.externalAgents ?? []).find((e) => e.id === id);
    if (!ext) return null;
    if (isMobilePlatform(state.platform) && ext.kind === "local_cli") return null;
    const providerId = ext.kind === "local_cli" ? "cli" : "api";
    return {
      kind: "external",
      key: makeBrainKeyForExternalAgent(ext),
      providerId,
      uuid: ext.id,
      tag: providerId === "cli" ? "CLI" : "API",
      label: ext.name,
    };
  }
  const acc = state.accounts.find(
    (a) => a.providerId === prefix && a.uuid === id
  );
  if (!acc) return null;
  return {
    kind: "account",
    key: makeBrainKeyForAccount(acc.providerId, acc.uuid),
    providerId: acc.providerId,
    uuid: acc.uuid,
    tag: getBrainProviderShortLabel(acc.providerId, state),
    label: localizeAccountAlias(acc.alias),
  };
}

function getConfiguredLocalBrainKeys(state: ManagerSnapshot): string[] {
  const raw = state.settings.computerUse?.localBrainAgentKeys ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const k of raw) {
    const resolved = resolveLocalBrainTarget(state, k);
    if (resolved && !seen.has(resolved.key)) {
      seen.add(resolved.key);
      out.push(resolved.key);
    }
  }
  return out;
}

function getLocalBrainCandidates(state: ManagerSnapshot): ExternalAgentRecord[] {
  const isMobile = isMobilePlatform(state.platform);
  return (state.externalAgents ?? []).filter((ext) => {
    if (ext.kind !== "openai_api") return false;
    if (isRemoteHostedAgent(state, ext)) return false;
    if (isMobile && isLocalhostApiUrl(ext.baseUrl)) {
      return false;
    }
    return true;
  });
}

function getConfiguredLocalBrainAgent(state: ManagerSnapshot): ExternalAgentRecord | undefined {
  const candidates = getLocalBrainCandidates(state);
  const pickedId = state.settings.computerUse?.localBrainAgentId;
  if (pickedId) {
    const matched = candidates.find((a) => a.id === pickedId);
    if (matched) return matched;
  }
  const preferredId = isMobilePlatform(state.platform)
    ? MOBILE_BRAIN_AGENT_ID
    : BUILTIN_BRAIN_AGENT_ID;
  return candidates.find((a) => a.id === preferredId);
}

function getConfiguredLocalBrainSummary(state: ManagerSnapshot): string {
  const keys = getConfiguredLocalBrainKeys(state);
  const targets = keys
    .map((k) => resolveLocalBrainTarget(state, k))
    .filter((x): x is NonNullable<typeof x> => Boolean(x));
  const lb = getConfiguredLocalBrainAgent(state);
  if (targets.length === 1 && !lb) {
    return `${targets[0].tag} · ${targets[0].label}`;
  }
  if (targets.length > 0) {
    const total = targets.length + (lb && !keys.includes(makeBrainKeyForExternalAgent(lb)) ? 1 : 0);
    if (total === 1) return `${targets[0].tag} · ${targets[0].label}`;
    return t("已选 {0} 个 Agent（{1} 等）", total, targets[0].label);
  }
  if (lb) {
    return `${lb.name} · ${lb.model || t("已配置")}`;
  }
  return "";
}

function getLocalBrainChannelId(state: ManagerSnapshot): string {
  return isMobilePlatform(state.platform) ? MOBILE_BRAIN_AGENT_ID : BUILTIN_BRAIN_AGENT_ID;
}

function getLocalBrainPrimaryTarget(state: ManagerSnapshot) {
  const keys = getConfiguredLocalBrainKeys(state);
  return keys
    .map((k) => resolveLocalBrainTarget(state, k))
    .find((x): x is NonNullable<typeof x> => Boolean(x)) ?? null;
}

function buildVirtualLocalBrainAgent(state: ManagerSnapshot): ExternalAgentRecord | null {
  const channelId = getLocalBrainChannelId(state);
  if ((state.externalAgents ?? []).some((e) => e.id === channelId)) {
    return null;
  }
  const keys = getConfiguredLocalBrainKeys(state);
  if (keys.length === 0) return null;
  const targets = keys
    .map((k) => resolveLocalBrainTarget(state, k))
    .filter((x): x is NonNullable<typeof x> => Boolean(x));
  if (targets.length === 0) return null;
  const isMobile = isMobilePlatform(state.platform);
  const first = targets[0];
  const modelText =
    first.kind === "account" && first.providerId === "muse"
      ? t("Muse 旁聊 · {0}", first.label)
      : targets.length > 1
        ? t("已选 {0} 个 Agent（{1} 等）", targets.length, first.label)
        : `${first.tag} · ${first.label}`;
  return {
    id: channelId,
    kind: "openai_api",
    name: isMobile ? t("本机内置大脑") : t("内置大脑"),
    baseUrl: "",
    apiKey: "",
    model: modelText,
    command: "",
    args: [],
    workdir: null,
    createdAtMs: 0,
    providerPreset: "brain-channel",
    supportsVision: true,
    enableComputerUse: !isMobile && Boolean(state.settings.computerUse?.enabled),
    hostDeviceId: state.localDeviceId || null,
    hostDeviceName: null,
  };
}

function getDirectListExternalAgents(state: ManagerSnapshot): ExternalAgentRecord[] {
  const list = [...(state.externalAgents ?? [])];
  const virtualBrain = buildVirtualLocalBrainAgent(state);
  if (virtualBrain) {
    list.unshift(virtualBrain);
  }
  return list;
}

function findDirectExternalAgentById(
  state: ManagerSnapshot,
  id: string | undefined | null
): ExternalAgentRecord | undefined {
  if (!id) return undefined;
  const exact = (state.externalAgents ?? []).find((e) => e.id === id);
  if (exact) return exact;
  const virtualBrain = buildVirtualLocalBrainAgent(state);
  return virtualBrain && virtualBrain.id === id ? virtualBrain : undefined;
}

function renderExternalAgentLocationBadges(
  state: ManagerSnapshot,
  ext: ExternalAgentRecord
): string {
  const remote = getRemoteHostStatus(state, ext);
  if (remote.isRemote) {
    const cls = remote.online
      ? remote.remoteControlEnabled
        ? "ok"
        : "warn"
      : "offline";
    const statusText = remote.online
      ? remote.remoteControlEnabled
        ? t("远程在线")
        : t("未开远程权限")
      : t("离线");
    return `<span class="ext-host-tag">💻 ${escapeHtml(remote.hostName)}</span><span class="ext-remote-pill ${cls}">${escapeHtml(statusText)}</span>`;
  }
  const isMobile = isMobilePlatform(state.platform);
  const localChannelId = getLocalBrainChannelId(state);
  const localBrain = getConfiguredLocalBrainAgent(state);
  const brainKeys = getConfiguredLocalBrainKeys(state);
  const primaryTarget = getLocalBrainPrimaryTarget(state);
  if (ext.id === localChannelId) {
    const modePill =
      primaryTarget?.kind === "account" && primaryTarget.providerId === "muse"
        ? `<span class="ext-remote-pill ok">${tHtml("Muse 旁聊")}</span>`
        : primaryTarget?.kind === "account"
          ? `<span class="ext-remote-pill ok">${tHtml("协议直连")}</span>`
          : "";
    return `<span class="ext-local-pill">${tHtml("本机大脑")}</span>${modePill}`;
  }
  if (isMobile && ext.id === BUILTIN_BRAIN_AGENT_ID) {
    return `<span class="ext-host-tag">💻 ${tHtml("电脑端大脑")}</span>`;
  }
  if (!isMobile && ext.id === MOBILE_BRAIN_AGENT_ID) {
    return `<span class="ext-host-tag">📱 ${tHtml("手机端大脑")}</span>`;
  }
  if (localBrain?.id === ext.id || brainKeys.includes(makeBrainKeyForExternalAgent(ext))) {
    return `<span class="ext-local-pill">${tHtml("本机大脑")}</span>`;
  }
  if (ext.hostDeviceId && state.localDeviceId && ext.hostDeviceId === state.localDeviceId) {
    return `<span class="ext-local-pill">${tHtml("本机")}</span>`;
  }
  return "";
}

function findAccountRecord(state: ManagerSnapshot, key: AccountKey | null): AccountRecord | undefined {
  if (!key || isExternalProviderId(key.providerId)) return undefined;
  const bk = baseMemberKey(key);
  return state.accounts.find((a) => a.providerId === bk.providerId && a.uuid === bk.uuid);
}

function findExternalAgent(state: ManagerSnapshot, key: AccountKey | null): ExternalAgentRecord | undefined {
  if (!key || !isExternalProviderId(key.providerId)) return undefined;
  return (state.externalAgents ?? []).find((e) => e.id === key.uuid);
}

function resolveMemberMeta(
  state: ManagerSnapshot,
  key: AccountKey
): {
  key: AccountKey;
  isExternal: boolean;
  acc?: AccountRecord;
  ext?: ExternalAgentRecord;
  alias: string;
  providerShort: string;
  loggedOut: boolean;
  pageError: string | null;
  warm: boolean;
} {
  if (isExternalProviderId(key.providerId)) {
    const ext = findExternalAgent(state, key);
    return {
      key,
      isExternal: true,
      ext,
      alias: ext?.name ?? key.uuid.slice(0, 6),
      providerShort: key.providerId === "api" ? "API" : "CLI",
      loggedOut: !ext,
      pageError: null,
      warm: Boolean(ext),
    };
  }
  const acc = findAccountRecord(state, key);
  const pInfo = state.providers.find((p) => p.id === key.providerId);
  const loggedOut = !acc || (!isCustomProviderId(key.providerId) && acc.authState === "logged_out");
  const { roleUid } = key.providerId === "cue" ? parseCueRoleUuid(key.uuid) : { roleUid: null };
  const cueRole = roleUid ? (acc?.cueAgents ?? []).find((p) => p.agentUid === roleUid) : undefined;
  const baseAlias = acc?.alias ?? key.uuid.slice(0, 6);
  const displayAlias = cueRole?.name ? `${cueRole.name}·${baseAlias}` : baseAlias;
  return {
    key,
    isExternal: false,
    acc,
    alias: displayAlias,
    providerShort: pInfo?.shortName ?? key.providerId.toUpperCase(),
    loggedOut,
    pageError: loggedOut ? null : findAccountPageError(state, key),
    warm: state.warmAccounts.some((w) => sameAccountKey(w, baseMemberKey(key))),
  };
}

function resolveMemberCategory(
  state: ManagerSnapshot,
  key: AccountKey
): { id: string; label: string } {
  if (key.providerId === "api") {
    return { id: "api", label: "OpenAI API" };
  }
  if (key.providerId === "cli") {
    return { id: "cli", label: t("本地 CLI") };
  }
  const pInfo = state.providers.find((p) => p.id === key.providerId);
  return {
    id: pInfo?.id ?? key.providerId,
    label: pInfo?.shortName ?? key.providerId.toUpperCase(),
  };
}

function groupByMemberCategory<T extends { key: AccountKey }>(
  state: ManagerSnapshot,
  items: T[]
): Array<{ id: string; label: string; items: T[] }> {
  const buckets = new Map<string, { id: string; label: string; items: T[] }>();
  for (const item of items) {
    const cat = resolveMemberCategory(state, item.key);
    let bucket = buckets.get(cat.id);
    if (!bucket) {
      bucket = { ...cat, items: [] };
      buckets.set(cat.id, bucket);
    }
    bucket.items.push(item);
  }
  const orderedIds: string[] = [
    ...state.providers.map((p) => p.id),
    "api",
    "cli",
  ];
  const result: Array<{ id: string; label: string; items: T[] }> = [];
  for (const id of orderedIds) {
    const b = buckets.get(id);
    if (b && b.items.length > 0) {
      result.push(b);
      buckets.delete(id);
    }
  }
  for (const b of buckets.values()) {
    if (b.items.length > 0) {
      result.push(b);
    }
  }
  return result;
}

function resolveGroupMessageSenderName(state: ManagerSnapshot, msg: GroupChatMessage): string {
  if (msg.sender && isExternalProviderId(msg.sender.providerId)) {
    return findExternalAgent(state, msg.sender)?.name || msg.senderName;
  }
  if (msg.sender) {
    const meta = resolveMemberMeta(state, msg.sender);
    if (meta.acc) return meta.alias;
  }
  return msg.senderName;
}

const cutoutAvatarCache = new Map<string, string>();
const cutoutAvatarPending = new Set<string>();

function isApngDataUrl(dataUrl: string): boolean {
  if (!dataUrl.startsWith("data:image/png;base64,")) return false;
  try {
    const b64 = dataUrl.slice("data:image/png;base64,".length, "data:image/png;base64,".length + 128);
    const pad = b64.length % 4 === 0 ? b64 : b64.slice(0, b64.length - (b64.length % 4));
    return atob(pad).includes("acTL");
  } catch {
    return false;
  }
}

function drawImageSteppedSquare(
  src: CanvasImageSource,
  sw: number,
  sh: number,
  targetSize: number
): HTMLCanvasElement {
  const side = Math.min(sw, sh);
  const sx = (sw - side) / 2;
  const sy = (sh - side) / 2;
  let curSize = side;
  let curCanvas: HTMLCanvasElement | null = null;
  if (curSize > targetSize * 2) {
    let step = Math.max(targetSize, Math.round(curSize / 2));
    const first = document.createElement("canvas");
    first.width = step;
    first.height = step;
    const fCtx = first.getContext("2d");
    if (fCtx) {
      fCtx.imageSmoothingEnabled = true;
      fCtx.imageSmoothingQuality = "high";
      fCtx.drawImage(src, sx, sy, side, side, 0, 0, step, step);
      curCanvas = first;
      curSize = step;
      while (curSize > targetSize * 2) {
        step = Math.max(targetSize, Math.round(curSize / 2));
        const next = document.createElement("canvas");
        next.width = step;
        next.height = step;
        const nCtx = next.getContext("2d");
        if (!nCtx) break;
        nCtx.imageSmoothingEnabled = true;
        nCtx.imageSmoothingQuality = "high";
        nCtx.drawImage(curCanvas, 0, 0, curSize, curSize, 0, 0, step, step);
        curCanvas = next;
        curSize = step;
      }
    }
  }
  const canvas = document.createElement("canvas");
  canvas.width = targetSize;
  canvas.height = targetSize;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    if (curCanvas) {
      ctx.drawImage(curCanvas, 0, 0, curSize, curSize, 0, 0, targetSize, targetSize);
    } else {
      ctx.drawImage(src, sx, sy, side, side, 0, 0, targetSize, targetSize);
    }
  }
  return canvas;
}

function processMuseCutoutAvatarAsync(rawUrl: string): void {
  if (cutoutAvatarCache.has(rawUrl) || cutoutAvatarPending.has(rawUrl)) return;
  cutoutAvatarPending.add(rawUrl);
  const img = new Image();
  img.onload = () => {
    try {
      const nw = img.naturalWidth || img.width || 192;
      const nh = img.naturalHeight || img.height || 192;
      const size = Math.max(128, Math.min(256, Math.min(nw, nh)));
      const canvas = drawImageSteppedSquare(img, nw, nh, size);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("no ctx");
      const imgData = ctx.getImageData(0, 0, size, size);
      const px = imgData.data;
      let borderTotal = 0;
      let borderDark = 0;
      const isDark = (i: number) =>
        px[i + 3] > 20 && Math.max(px[i], px[i + 1], px[i + 2]) <= 20;
      for (let x = 0; x < size; x++) {
        for (const y of [0, size - 1]) {
          const i = (y * size + x) * 4;
          if (px[i + 3] > 20) {
            borderTotal++;
            if (isDark(i)) borderDark++;
          }
        }
      }
      for (let y = 1; y < size - 1; y++) {
        for (const x of [0, size - 1]) {
          const i = (y * size + x) * 4;
          if (px[i + 3] > 20) {
            borderTotal++;
            if (isDark(i)) borderDark++;
          }
        }
      }
      let outUrl = rawUrl;
      if (borderTotal >= 8 && borderDark / borderTotal >= 0.65) {
        const total = size * size;
        const visited = new Uint8Array(total);
        const queue = new Int32Array(total);
        let head = 0;
        let tail = 0;
        const pushIfBg = (x: number, y: number) => {
          const p = y * size + x;
          if (visited[p]) return;
          const idx = p * 4;
          if (px[idx + 3] === 0) {
            visited[p] = 1;
            queue[tail++] = p;
            return;
          }
          const maxC = Math.max(px[idx], px[idx + 1], px[idx + 2]);
          const minC = Math.min(px[idx], px[idx + 1], px[idx + 2]);
          if (maxC <= 18 && maxC - minC <= 14) {
            visited[p] = 1;
            queue[tail++] = p;
          }
        };
        for (let x = 0; x < size; x++) {
          pushIfBg(x, 0);
          pushIfBg(x, size - 1);
        }
        for (let y = 1; y < size - 1; y++) {
          pushIfBg(0, y);
          pushIfBg(size - 1, y);
        }
        while (head < tail) {
          const p = queue[head++];
          const x = p % size;
          const y = (p - x) / size;
          px[p * 4 + 3] = 0;
          if (x > 0) pushIfBg(x - 1, y);
          if (x + 1 < size) pushIfBg(x + 1, y);
          if (y > 0) pushIfBg(x, y - 1);
          if (y + 1 < size) pushIfBg(x, y + 1);
        }
        const edgeRing = new Uint8Array(total);
        let minX = size, minY = size, maxX = -1, maxY = -1;
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            const p = y * size + x;
            const idx = p * 4;
            if (!visited[p] && px[idx + 3] > 0) {
              const touchesBg =
                (x > 0 && visited[p - 1]) ||
                (x + 1 < size && visited[p + 1]) ||
                (y > 0 && visited[p - size]) ||
                (y + 1 < size && visited[p + size]);
              if (touchesBg) {
                edgeRing[p] = 1;
                const maxC = Math.max(px[idx], px[idx + 1], px[idx + 2]);
                if (maxC <= 46) {
                  px[idx + 3] = Math.round(px[idx + 3] * Math.max(0.08, (maxC - 12) / 36));
                }
              }
            }
          }
        }
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            const p = y * size + x;
            const idx = p * 4;
            if (!visited[p] && !edgeRing[p] && px[idx + 3] > 0) {
              const nearEdge =
                (x > 0 && edgeRing[p - 1]) ||
                (x + 1 < size && edgeRing[p + 1]) ||
                (y > 0 && edgeRing[p - size]) ||
                (y + 1 < size && edgeRing[p + size]);
              if (nearEdge) {
                const maxC = Math.max(px[idx], px[idx + 1], px[idx + 2]);
                if (maxC <= 32) {
                  px[idx + 3] = Math.round(px[idx + 3] * Math.max(0.45, (maxC - 8) / 28));
                }
              }
            }
            if (px[idx + 3] > 24) {
              if (x < minX) minX = x;
              if (y < minY) minY = y;
              if (x > maxX) maxX = x;
              if (y > maxY) maxY = y;
            }
          }
        }
        ctx.putImageData(imgData, 0, 0);
        const outCanvas = document.createElement("canvas");
        outCanvas.width = size;
        outCanvas.height = size;
        const outCtx = outCanvas.getContext("2d");
        if (outCtx && maxX >= minX && maxY >= minY) {
          outCtx.imageSmoothingEnabled = true;
          outCtx.imageSmoothingQuality = "high";
          const cx = (minX + maxX + 1) / 2;
          const cy = (minY + maxY + 1) / 2;
          const span = Math.max(maxX - minX + 1, maxY - minY + 1, Math.round(size * 0.4));
          const padSpan = Math.min(size, Math.round(span * 1.12));
          const half = padSpan / 2;
          const sx0 = Math.max(0, Math.floor(cx - half));
          const sy0 = Math.max(0, Math.floor(cy - half));
          const sx1 = Math.min(size, Math.ceil(cx + half));
          const sy1 = Math.min(size, Math.ceil(cy + half));
          const sw = Math.max(1, sx1 - sx0);
          const sh = Math.max(1, sy1 - sy0);
          const scale = size / padSpan;
          outCtx.drawImage(canvas, sx0, sy0, sw, sh, (sx0 - (cx - half)) * scale, (sy0 - (cy - half)) * scale, sw * scale, sh * scale);
          const encoded = outCanvas.toDataURL("image/webp", 0.92) || outCanvas.toDataURL("image/png");
          if (encoded.startsWith("data:image/")) outUrl = encoded;
        }
      }
      if (cutoutAvatarCache.size > 64) cutoutAvatarCache.clear();
      cutoutAvatarCache.set(rawUrl, outUrl);
      if (outUrl !== rawUrl) {
        document.querySelectorAll<HTMLImageElement>("img").forEach((el) => {
          if (el.getAttribute("src") === rawUrl) el.src = outUrl;
        });
      }
    } catch {
      cutoutAvatarCache.set(rawUrl, rawUrl);
    } finally {
      cutoutAvatarPending.delete(rawUrl);
    }
  };
  img.onerror = () => {
    cutoutAvatarPending.delete(rawUrl);
  };
  img.src = rawUrl;
}

function resolveAccountAvatarUrl(
  acc?: { providerId?: string; avatarUrl?: string | null } | null
): string | undefined {
  if (acc?.avatarUrl) {
    if (
      acc.providerId === "muse" &&
      acc.avatarUrl.startsWith("data:image/") &&
      !isApngDataUrl(acc.avatarUrl)
    ) {
      const cached = cutoutAvatarCache.get(acc.avatarUrl);
      if (cached) return cached;
      processMuseCutoutAvatarAsync(acc.avatarUrl);
    }
    return acc.avatarUrl;
  }
  if (acc?.providerId === "dot") return "/logos/dot.png";
  return undefined;
}

function renderMemberAvatarNode(
  _state: ManagerSnapshot,
  acc: AccountRecord | undefined,
  fallbackName: string,
  extraClass = "",
  externalKind?: ExternalAgentKind
): string {
  if (externalKind) {
    const extCls = externalKind === "openai_api" ? "ext-api" : "ext-cli";
    const badge = externalKind === "openai_api" ? "API" : "CLI";
    return `<div class="avatar ${extCls} ${escapeHtml(extraClass)}">${badge}</div>`;
  }
  const avUrl = resolveAccountAvatarUrl(acc);
  const cls = acc ? acc.providerId : "custom";
  const initial = Array.from((acc?.alias || fallbackName).trim())[0]?.toUpperCase() || "#";
  if (avUrl) {
    return `<div class="avatar has-photo ${escapeHtml(extraClass)}"><img src="${escapeHtml(avUrl)}" class="avatar-photo" alt="" draggable="false" data-avatar-fallback="${escapeHtml(initial)}" /></div>`;
  }
  return `<div class="avatar ${cls} ${escapeHtml(extraClass)}">${escapeHtml(initial)}</div>`;
}

function effectiveSwitchingKey(state: ManagerSnapshot): AccountKey | null {
  return state.switchingAccount ?? optimisticSwitching;
}

function renderProviderLogo(provider: ProviderInfo, extraClass = ""): string {
  const unsupportedCls = isUnsupportedProvider(provider) ? "icon-unsupported" : "";
  const cfg = PROVIDER_LOGOS[provider.id];
  if (cfg) {
    const cls = `${extraClass} ${cfg.fullBleed ? "full-bleed" : ""} ${cfg.monoDark ? "mono-dark-logo" : ""} ${unsupportedCls}`.trim();
    return `<img src="${cfg.src}" alt="${escapeHtml(provider.shortName)}" class="${cls}" draggable="false" />`;
  }
  const initial = Array.from(provider.shortName.trim())[0]?.toUpperCase() || "A";
  const color = provider.isCustom ? customProviderBadgeColor(provider.id) : "";
  const styleAttr = color ? ` style="background:${color};color:#fff"` : "";
  const tagCls = `group-provider-tag ${extraClass} ${unsupportedCls}`.trim();
  return `<span class="${escapeHtml(tagCls)}"${styleAttr}>${escapeHtml(initial)}</span>`;
}

function renderCategoryIcon(
  state: ManagerSnapshot,
  cat: { id: string; label: string }
): string {
  if (cat.id === "api") {
    return `<span class="cat-ext-icon ext-api" aria-hidden="true">API</span>`;
  }
  if (cat.id === "cli") {
    return `<span class="cat-ext-icon ext-cli" aria-hidden="true">&gt;_</span>`;
  }
  const provider = state.providers.find((p) => p.id === cat.id);
  if (provider) {
    return renderProviderLogo(provider, "cat-logo-img");
  }
  const initial = Array.from(cat.label.trim())[0]?.toUpperCase() || "A";
  return `<span class="group-provider-tag">${escapeHtml(initial)}</span>`;
}

function computeAvatarText(acc: AccountRecord): string {
  if (acc.autoAlias) {
    return "@";
  }
  const clean = acc.alias.trim();
  const first = Array.from(clean)[0];
  return first ? first.toUpperCase() : "#";
}

function splitQuotaValue(raw: string): { main: string; note: string | null } {
  const m = raw.trim().match(/^(.*?)\s*[（(]([^）)]+)[）)]\s*$/);
  if (m && m[1].trim()) {
    return { main: m[1].trim(), note: m[2].trim() };
  }
  return { main: raw.trim(), note: null };
}

export type QuotaStatus = "normal" | "extra" | "low" | "critical";

function resolveQuotaState(acc: AccountRecord): {
  status: QuotaStatus;
  label: string;
  extraDepleted: boolean;
} {
  if (acc.quotaDetail) {
    const d = acc.quotaDetail;
    const planUsed = d.planUsedPercent;
    const planVal = d.planValue || "";
    const planDepleted =
      (planUsed !== null && planUsed >= 100) ||
      planVal.includes("用尽") ||
      planVal.includes("DEPLETED");
    const planLow =
      !planDepleted &&
      ((planUsed !== null && planUsed >= 85) ||
        planVal.includes("偏低") ||
        planVal.includes("LOW"));
    const hasExtra = Boolean(
      d.extraLabel || d.extraValue || d.extraUsedPercent !== null
    );
    const extraUsed = d.extraUsedPercent;
    const extraVal = d.extraValue || "";
    const extraDepleted =
      hasExtra &&
      ((extraUsed !== null && extraUsed >= 100) ||
        extraVal.includes("用尽") ||
        extraVal.includes("耗尽") ||
        extraVal.includes("DEPLETED") ||
        /剩余\s*0(\s|个|口|$)/.test(extraVal));
    const extraLow =
      hasExtra &&
      !extraDepleted &&
      ((extraUsed !== null && extraUsed >= 85) ||
        extraVal.includes("偏低") ||
        extraVal.includes("LOW"));
    const extraIsCap = Boolean(d.extraLabel && /月|周|monthly|weekly/i.test(d.extraLabel));

    if (extraIsCap) {
      if (planDepleted) {
        return {
          status: "critical",
          label: /5小时|5h/i.test(d.planLabel) ? t("已限额") : t("日满"),
          extraDepleted,
        };
      }
      if (extraDepleted) {
        return {
          status: "critical",
          label: d.extraLabel && /周|weekly/i.test(d.extraLabel) ? t("周满") : t("月满"),
          extraDepleted,
        };
      }
      if (planLow || extraLow) {
        return { status: "low", label: t("偏低"), extraDepleted };
      }
      return { status: "normal", label: "", extraDepleted };
    }

    if (planDepleted) {
      if (!hasExtra || extraDepleted) {
        return { status: "critical", label: t("用尽"), extraDepleted };
      }
      if (extraLow) {
        return { status: "low", label: t("偏低"), extraDepleted };
      }
      return { status: "extra", label: t("用额外"), extraDepleted };
    }
    if (planLow) {
      if (!hasExtra || extraDepleted) {
        return { status: "low", label: t("偏低"), extraDepleted };
      }
      return { status: "normal", label: "", extraDepleted };
    }
    return { status: "normal", label: "", extraDepleted };
  }

  if (acc.quotaPercent === 0 || Boolean(acc.quotaText?.includes("用尽"))) {
    return { status: "critical", label: t("用尽"), extraDepleted: false };
  }
  if (
    (typeof acc.quotaPercent === "number" && acc.quotaPercent <= 15) ||
    Boolean(acc.quotaText?.includes("偏低"))
  ) {
    return { status: "low", label: t("偏低"), extraDepleted: false };
  }
  return { status: "normal", label: "", extraDepleted: false };
}

function scoreAccountAvailability(
  acc: AccountRecord,
  pageError?: string | null
): {
  tier: number;
  score: number;
  available: boolean;
} {
  if (acc.authState === "logged_out" || pageError) {
    return { tier: 0, score: -1, available: false };
  }
  const q = resolveQuotaState(acc);
  if (q.status === "critical") {
    return { tier: 1, score: 0, available: false };
  }
  const d = acc.quotaDetail;
  if (d) {
    if (d.planUsedPercent === null && /无限|UNLIMITED/i.test(d.planValue)) {
      return { tier: 6, score: 100, available: true };
    }
    const extraIsCap = Boolean(d.extraLabel && /月|周|monthly|weekly/i.test(d.extraLabel));
    if (q.status === "extra") {
      const extraRem =
        typeof d.extraUsedPercent === "number" ? Math.max(0, 100 - d.extraUsedPercent) : 50;
      return { tier: 2, score: 200 + extraRem, available: true };
    }
    let rem =
      typeof d.planUsedPercent === "number"
        ? Math.max(0, 100 - d.planUsedPercent)
        : typeof acc.quotaPercent === "number"
          ? acc.quotaPercent
          : 50;
    if (extraIsCap && typeof d.extraUsedPercent === "number") {
      rem = Math.min(rem, Math.max(0, 100 - d.extraUsedPercent));
    }
    return { tier: q.status === "low" ? 3 : 5, score: rem, available: true };
  }
  if (typeof acc.quotaPercent === "number") {
    return { tier: q.status === "low" ? 3 : 5, score: acc.quotaPercent, available: true };
  }
  if (acc.authState === "authenticated") {
    return { tier: 4, score: 50, available: true };
  }
  return { tier: 2, score: 50, available: true };
}

function compareAccountAvailability(
  a: AccountRecord,
  b: AccountRecord,
  state?: ManagerSnapshot | null
): number {
  const sa = scoreAccountAvailability(a, state ? findAccountPageError(state, a) : null);
  const sb = scoreAccountAvailability(b, state ? findAccountPageError(state, b) : null);
  if (sb.tier !== sa.tier) return sb.tier - sa.tier;
  return sb.score - sa.score;
}

function formatShortResetText(raw: string | null): string {
  const clean = (raw ?? "").trim();
  if (!clean) return "";
  const m = clean.match(/^(?:每周限额将在|周限额重置时间[:：]?|将在)\s*(.+?)\s*$/);
  if (m && m[1]) {
    const inner = m[1].trim();
    const zhReset = inner.endsWith("重置") ? inner : t("{0}重置", inner);
    return tBackend(zhReset);
  }
  return tBackend(clean);
}

function formatShortExtraText(
  detail: QuotaDetail,
  extraDepleted: boolean
): string | null {
  if (
    !detail.extraLabel &&
    !detail.extraValue &&
    detail.extraUsedPercent === null
  ) {
    return null;
  }
  const prefix =
    detail.extraLabel && /月|monthly/i.test(detail.extraLabel)
      ? t("月")
      : detail.extraLabel && /周|weekly/i.test(detail.extraLabel)
        ? t("周")
        : t("额外");
  if (extraDepleted) {
    return t("{0} 100% · 已耗尽", prefix);
  }
  const parsed = splitQuotaValue(detail.extraValue ?? "");
  const pctPart =
    typeof detail.extraUsedPercent === "number"
      ? `${detail.extraUsedPercent}%`
      : tBackend(parsed.main.replace(/^已使用\s*/, "").trim());
  const rawNote = parsed.note
    ? parsed.note
        .replace(/个?口令$/, "")
        .replace(/\s*tokens?$/i, "")
        .trim()
    : "";
  const remMatch = rawNote.match(/^剩余\s*(.+)$/);
  const notePart = remMatch ? t("余 {0}", remMatch[1].trim()) : tBackend(rawNote);
  if (pctPart && notePart) {
    return `${prefix} ${pctPart} · ${notePart}`;
  }
  if (notePart) {
    return `${prefix} · ${notePart}`;
  }
  if (pctPart) {
    return `${prefix} ${pctPart}`;
  }
  return detail.extraLabel ? tBackend(detail.extraLabel) : t("额外额度");
}

type CookieExpiryTone = "normal" | "warn" | "critical" | "expired" | "session";

interface CookieExpiryDisplay {
  tone: CookieExpiryTone;
  shortText: string;
  detailText: string;
  tooltip: string;
}

function formatLocalDateTime(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatCookieExpiry(acc: AccountRecord): CookieExpiryDisplay | null {
  if (isCustomProviderId(acc.providerId) || acc.authState === "logged_out") return null;

  if (typeof acc.cookieExpiresAtMs === "number") {
    const diffMs = acc.cookieExpiresAtMs - Date.now();
    const absStr = formatLocalDateTime(acc.cookieExpiresAtMs);
    if (diffMs <= 0) {
      return {
        tone: "expired",
        shortText: t("Cookie 已过期"),
        detailText: t("Cookie 已于 {0} 过期（需重新登录或刷新）", absStr),
        tooltip: t("Cookie 过期时间：{0}", absStr),
      };
    }

    const days = Math.floor(diffMs / 86_400_000);
    const hours = Math.floor((diffMs % 86_400_000) / 3_600_000);
    const mins = Math.max(1, Math.floor((diffMs % 3_600_000) / 60_000));

    const shortText =
      days >= 365
        ? t("Cookie 约 {0} 年", (days / 365).toFixed(1).replace(/\.0$/, ""))
        : days >= 1
          ? t("Cookie 剩 {0} 天", days)
          : hours >= 1
            ? t("Cookie 剩 {0} 小时", hours)
            : t("Cookie 剩 {0} 分钟", mins);

    const fullRem =
      days >= 1 && hours > 0
        ? t("{0} 天 {1} 小时", days, hours)
        : days >= 1
          ? t("{0} 天", days)
          : hours >= 1
            ? t("{0} 小时 {1} 分钟", hours, mins)
            : t("{0} 分钟", mins);

    const tone: CookieExpiryTone =
      diffMs <= 24 * 3_600_000
        ? "critical"
        : diffMs <= 7 * 86_400_000
          ? "warn"
          : "normal";

    return {
      tone,
      shortText,
      detailText: t("Cookie 有效期至 {0}（剩余 {1}）", absStr, fullRem),
      tooltip: t("Cookie 有效期至 {0}", absStr),
    };
  }

  if (acc.cookieSessionOnly) {
    return {
      tone: "session",
      shortText: t("仅本次会话有效"),
      detailText: t("会话级 Cookie（关闭应用后可能需重新登录）"),
      tooltip: t("浏览器会话级 Cookie，未设置固定过期时间"),
    };
  }

  return null;
}

function renderQuotaDetailPanel(
  detail: QuotaDetail,
  status: QuotaStatus,
  extraDepleted: boolean
): string {
  const shortVal =
    typeof detail.planUsedPercent === "number"
      ? `${detail.planUsedPercent}%`
      : tBackend(splitQuotaValue(detail.planValue).main);
  const clamped =
    typeof detail.planUsedPercent === "number"
      ? Math.max(0, Math.min(100, detail.planUsedPercent))
      : null;
  const barHtml =
    clamped !== null
      ? `<div class="quota-bar-track ${status}"><div class="quota-bar-fill ${status} ${clamped > 0 ? "has-fill" : ""}" style="width:${clamped}%"></div></div>`
      : `<div class="quota-compact-spacer"></div>`;

  const rawReset = tBackend(detail.planSubtext ?? "");
  const shortReset = formatShortResetText(detail.planSubtext ?? null);
  const shortExtra = formatShortExtraText(detail, extraDepleted);
  const fullExtraTitle = [
    detail.extraLabel ? tBackend(detail.extraLabel) : "",
    detail.extraValue ? tBackend(detail.extraValue) : "",
    detail.extraSubtext ? tBackend(detail.extraSubtext) : "",
  ]
    .filter(Boolean)
    .join(" · ");

  const metaHtml =
    shortReset || shortExtra
      ? `
        <div class="quota-compact-meta">
          <span class="quota-sub-text" title="${escapeHtml(rawReset)}">${escapeHtml(shortReset)}</span>
          ${shortExtra ? `<span class="quota-extra-pill ${status}" title="${escapeHtml(fullExtraTitle)}">${escapeHtml(shortExtra)}</span>` : ""}
        </div>
      `
      : "";

  return `
    <div class="quota-compact-main">
      <span class="quota-plan-label ${status}">${escapeHtml(tBackend(detail.planLabel))}</span>
      ${barHtml}
      <span class="quota-val ${status}">${escapeHtml(shortVal)}</span>
    </div>
    ${metaHtml}
  `;
}

function setChatScrollTopProgrammatically(
  msgEl: HTMLElement,
  targetTop: number,
  atBottom: boolean
): void {
  const key = msgEl.dataset.chatScrollKey;
  delete msgEl.dataset.userInteracted;
  msgEl.scrollTop = targetTop;
  msgEl.dataset.progScrollExpected = String(msgEl.scrollTop);
  if (key && msgEl.clientHeight > 0) {
    chatScrollStates[key] = {
      scrollTop: atBottom ? msgEl.scrollTop : targetTop,
      atBottom,
    };
  }
}

function reconcileChatScrollAfterMediaLoad(imgEl: HTMLElement): void {
  const msgEl = imgEl.closest<HTMLElement>(".group-messages[data-chat-scroll-key]");
  if (!msgEl || msgEl.clientHeight <= 0) return;
  const key = msgEl.dataset.chatScrollKey;
  if (!key) return;
  const saved = chatScrollStates[key];
  const forceBottom = forceChatScrollBottomKeys.has(key);
  if (forceBottom || !saved || saved.atBottom) {
    setChatScrollTopProgrammatically(msgEl, msgEl.scrollHeight, true);
  } else if (msgEl.dataset.userScrolled !== "1") {
    setChatScrollTopProgrammatically(msgEl, saved.scrollTop, false);
  }
}

function bindChatMessageScrollTracking(): void {
  document.querySelectorAll<HTMLElement>(".group-messages[data-chat-scroll-key]").forEach((msgEl) => {
    const key = msgEl.dataset.chatScrollKey;
    if (!key) return;
    const markUserIntent = () => {
      msgEl.dataset.userInteracted = "1";
    };
    msgEl.addEventListener("wheel", markUserIntent, { passive: true });
    msgEl.addEventListener("touchstart", markUserIntent, { passive: true });
    msgEl.addEventListener("pointerdown", markUserIntent, { passive: true });
    msgEl.addEventListener("scroll", () => {
      const expectedRaw = msgEl.dataset.progScrollExpected;
      if (
        msgEl.dataset.userInteracted !== "1" &&
        expectedRaw !== undefined &&
        Math.abs(msgEl.scrollTop - Number(expectedRaw)) <= 2
      ) {
        delete msgEl.dataset.progScrollExpected;
        return;
      }
      delete msgEl.dataset.progScrollExpected;
      if (msgEl.dataset.userInteracted !== "1") {
        return;
      }
      msgEl.dataset.userScrolled = "1";
      const atBottom = msgEl.scrollHeight - msgEl.scrollTop - msgEl.clientHeight <= 96;
      if (atBottom) {
        delete msgEl.dataset.userScrolled;
        delete msgEl.dataset.userInteracted;
      }
      chatScrollStates[key] = {
        scrollTop: msgEl.scrollTop,
        atBottom,
      };
      if (!atBottom) {
        forceChatScrollBottomKeys.delete(key);
      }
    });
  });

  document.querySelectorAll<HTMLImageElement>(".group-messages img.group-media-img").forEach((img) => {
    const recordDimAndReconcile = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        const size = computeMediaImgDisplaySize(img.naturalWidth, img.naturalHeight);
        const dimKey = img.dataset.dimKey;
        if (dimKey) {
          mediaImageDimensions.set(dimKey, size);
        }
        if (!img.style.width || !img.style.height) {
          img.style.width = `${size.width}px`;
          img.style.height = `${size.height}px`;
        }
        reconcileChatScrollAfterMediaLoad(img);
      }
    };
    if (img.complete && img.naturalWidth > 0) {
      recordDimAndReconcile();
    }
    img.addEventListener("load", recordDimAndReconcile);
  });

  document.querySelectorAll<HTMLVideoElement>(".group-messages video.group-media-video").forEach((video) => {
    if (video.dataset.metaBound === "1") return;
    video.dataset.metaBound = "1";
    const onVideoMeta = () => {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        const scale = Math.min(320 / video.videoWidth, 240 / video.videoHeight, 1);
        const dim = {
          width: Math.max(120, Math.round(video.videoWidth * scale)),
          height: Math.max(80, Math.round(video.videoHeight * scale)),
        };
        const vk = video.dataset.videoKey;
        if (vk) {
          mediaVideoDimensions.set(vk, dim);
        }
        video.style.width = `${dim.width}px`;
        video.style.height = `${dim.height}px`;
      }
      reconcileChatScrollAfterMediaLoad(video);
    };
    if (video.readyState >= 1) {
      onVideoMeta();
    }
    video.addEventListener("loadedmetadata", onVideoMeta);
  });
}

function saveChatMessageScrollPositions(): void {
  document.querySelectorAll<HTMLElement>(".group-messages[data-chat-scroll-key]").forEach((msgEl) => {
    const key = msgEl.dataset.chatScrollKey;
    if (!key || msgEl.clientHeight <= 0) return;
    if (chatScrollStates[key]?.atBottom && msgEl.dataset.userInteracted !== "1") {
      return;
    }
    if (chatScrollStates[key] && msgEl.dataset.userScrolled !== "1") {
      return;
    }
    const atBottom = msgEl.scrollHeight - msgEl.scrollTop - msgEl.clientHeight <= 96;
    chatScrollStates[key] = {
      scrollTop: msgEl.scrollTop,
      atBottom,
    };
  });
}

function restoreChatMessageScrollPositions(): void {
  document.querySelectorAll<HTMLElement>(".group-messages[data-chat-scroll-key]").forEach((msgEl) => {
    const key = msgEl.dataset.chatScrollKey;
    if (!key) return;
    const saved = chatScrollStates[key];
    const forceBottom = forceChatScrollBottomKeys.has(key);
    if (forceBottom || !saved || saved.atBottom) {
      setChatScrollTopProgrammatically(msgEl, msgEl.scrollHeight, true);
      if (forceBottom && msgEl.clientHeight > 0) {
        forceChatScrollBottomKeys.delete(key);
      }
      if (msgEl.clientHeight > 0) {
        requestAnimationFrame(() => {
          if (
            msgEl.isConnected &&
            msgEl.dataset.userScrolled !== "1" &&
            (chatScrollStates[key]?.atBottom ?? true) &&
            msgEl.scrollHeight - msgEl.scrollTop - msgEl.clientHeight > 2
          ) {
            setChatScrollTopProgrammatically(msgEl, msgEl.scrollHeight, true);
          }
        });
      }
    } else {
      setChatScrollTopProgrammatically(msgEl, saved.scrollTop, false);
    }
  });
  if (pendingScrollMessageId) {
    const targetId = pendingScrollMessageId;
    const hitEl = document.querySelector<HTMLElement>(`.group-msg[data-msg-id="${CSS.escape(targetId)}"]`);
    if (hitEl) {
      pendingScrollMessageId = null;
      hitEl.scrollIntoView({ behavior: "smooth", block: "center" });
      hitEl.classList.add("is-search-hit");
      window.setTimeout(() => {
        hitEl.classList.remove("is-search-hit");
      }, 2200);
    }
  }
}

function saveScrollPosition(preserveModalScroll = true): void {
  if (!snapshot) return;
  const listEl = document.querySelector<HTMLElement>(".account-list");
  if (listEl) {
    if (viewMode === "groups") {
      lastGroupListScroll = listEl.scrollTop;
    } else {
      scrollOffsets[snapshot.selectedProviderId] = listEl.scrollTop;
    }
  }
  const mobileScrollEl = document.querySelector<HTMLElement>(".mobile-im-scroll");
  if (mobileScrollEl) {
    scrollOffsets[`mobile:${mobileTab}`] = mobileScrollEl.scrollTop;
  }
  const desktopScrollEl = document.querySelector<HTMLElement>(".wx-list-scroll");
  if (desktopScrollEl) {
    scrollOffsets[`desktop:${desktopTab}`] = desktopScrollEl.scrollTop;
  }
  const chatFilterBarEl = document.querySelector<HTMLElement>(".wx-chat-filter-bar");
  if (chatFilterBarEl) {
    lastChatFilterBarScrollLeft = chatFilterBarEl.scrollLeft;
  }
  saveChatMessageScrollPositions();
  if (preserveModalScroll) {
    const modalOverlayEl = document.querySelector<HTMLElement>(".inline-modal");
    if (modalOverlayEl) {
      modalOverlayScrollTop = modalOverlayEl.scrollTop;
    }
    const pickerEl = document.querySelector<HTMLElement>(".group-member-picker");
    if (pickerEl) {
      groupMemberPickerScrollTop = pickerEl.scrollTop;
    }
    const modalCardEl = document.querySelector<HTMLElement>(".modal-card");
    if (modalCardEl) {
      modalCardScrollTop = modalCardEl.scrollTop;
    }
    const nextInner: Record<string, number> = {};
    for (const sel of MODAL_INNER_SCROLL_SELECTORS) {
      const el = document.querySelector<HTMLElement>(sel);
      if (el) {
        nextInner[sel] = el.scrollTop;
      }
    }
    modalInnerScrollTops = nextInner;
  } else {
    modalOverlayScrollTop = 0;
    groupMemberPickerScrollTop = 0;
    modalCardScrollTop = 0;
    modalInnerScrollTops = {};
  }
}

function restoreScrollPosition(): void {
  if (!snapshot) return;
  suppressQuotaScrollHideUntil = Date.now() + 180;
  const listEl = document.querySelector<HTMLElement>(".account-list");
  if (listEl) {
    listEl.scrollTop =
      viewMode === "groups"
        ? lastGroupListScroll
        : (scrollOffsets[snapshot.selectedProviderId] ?? 0);
  }
  const mobileScrollEl = document.querySelector<HTMLElement>(".mobile-im-scroll");
  if (mobileScrollEl) {
    mobileScrollEl.scrollTop = scrollOffsets[`mobile:${mobileTab}`] ?? 0;
  }
  const desktopScrollEl = document.querySelector<HTMLElement>(".wx-list-scroll");
  if (desktopScrollEl) {
    desktopScrollEl.scrollTop = scrollOffsets[`desktop:${desktopTab}`] ?? 0;
  }
  const chatFilterBarEl = document.querySelector<HTMLElement>(".wx-chat-filter-bar");
  if (chatFilterBarEl) {
    chatFilterBarEl.scrollLeft = lastChatFilterBarScrollLeft;
  }
  restoreChatMessageScrollPositions();
  if (modal.kind !== "none") {
    const modalOverlayEl = document.querySelector<HTMLElement>(".inline-modal");
    if (modalOverlayEl) {
      modalOverlayEl.scrollTop = modalOverlayScrollTop;
    }
    const pickerEl = document.querySelector<HTMLElement>(".group-member-picker");
    if (pickerEl) {
      pickerEl.scrollTop = groupMemberPickerScrollTop;
    }
    const modalCardEl = document.querySelector<HTMLElement>(".modal-card");
    if (modalCardEl) {
      modalCardEl.scrollTop = modalCardScrollTop;
    }
    for (const sel of MODAL_INNER_SCROLL_SELECTORS) {
      const saved = modalInnerScrollTops[sel];
      if (typeof saved === "number") {
        const el = document.querySelector<HTMLElement>(sel);
        if (el) {
          el.scrollTop = saved;
        }
      }
    }
  }
}

function rerenderPreservingScroll(): void {
  render();
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return idx === 0 ? `${Math.round(val)} B` : `${val.toFixed(1)} ${units[idx]}`;
}

function formatProgressSummary(evt: UpdateProgressEvent): string {
  if (evt.stage === "verifying") return t("校验中");
  if (evt.stage === "installing") return t("正在替换");
  if (evt.stage === "ready") return t("完成");
  if (evt.stage === "needs_permission") return t("待授权");
  const pct = typeof evt.percent === "number" ? `${evt.percent}%` : "";
  const transferred = evt.total
    ? `${formatBytes(evt.downloaded)} / ${formatBytes(evt.total)}`
    : evt.downloaded > 0
      ? formatBytes(evt.downloaded)
      : "";
  if (pct && transferred) return `${pct} · ${transferred}`;
  return pct || transferred;
}

async function runCheckForUpdates(silent: boolean): Promise<void> {
  if (updateState.checking || updateState.installing) return;
  updateState.checking = true;
  if (!silent) {
    updateState.error = null;
    updateState.outcomeStatus = null;
    updateState.outcomeMessage = null;
    if (modal.kind === "update") {
      rerenderPreservingScroll();
    }
  }
  try {
    const res = await invoke<UpdateCheckResult>("check_for_updates");
    updateState.result = res;
    updateState.error = null;
    updateState.lastCheckedAt = Date.now();
    updateState.lastFailedAt = 0;
  } catch (err) {
    updateState.lastFailedAt = Date.now();
    if (!silent) {
      updateState.error = String(err);
    }
  } finally {
    updateState.checking = false;
    if (!silent || updateState.result?.hasUpdate || modal.kind === "update") {
      rerenderPreservingScroll();
    }
  }
}

async function maybeAutoCheckForUpdates(): Promise<void> {
  if (updateState.checking || updateState.installing) return;
  const now = Date.now();
  if (updateState.lastCheckedAt === 0) {
    if (updateState.lastFailedAt === 0 || now - updateState.lastFailedAt >= 2 * 60 * 1000) {
      await runCheckForUpdates(true);
    }
    return;
  }
  const interval = updateState.result?.hasUpdate ? 2 * 60 * 60 * 1000 : 30 * 60 * 1000;
  if (now - updateState.lastCheckedAt >= interval) {
    await runCheckForUpdates(true);
  }
}

async function runDownloadAndInstall(): Promise<void> {
  const res = updateState.result;
  if (!res?.downloadUrl || updateState.checking || updateState.installing) return;
  updateState.installing = true;
  updateState.error = null;
  updateState.outcomeStatus = null;
  updateState.outcomeMessage = null;
  lastRenderedUpdateStage = "downloading";
  updateState.progress = {
    stage: "downloading",
    downloaded: 0,
    total: res.size,
    percent: 0,
    message: t("正在准备下载..."),
  };
  rerenderPreservingScroll();
  try {
    const outcome = await invoke<InstallUpdateOutcome>("download_and_install_update", {
      request: {
        version: res.latestVersion,
        downloadUrl: res.downloadUrl,
        sha256: res.sha256,
        filename: res.filename,
      },
    });
    updateState.outcomeStatus = outcome.status;
    updateState.outcomeMessage = outcome.message;
  } catch (err) {
    updateState.error = String(err);
  } finally {
    updateState.installing = false;
    rerenderPreservingScroll();
  }
}

function isModalCloseBlocked(m: ModalMode): boolean {
  if (m.kind === "none") return false;
  if (m.kind === "update") return updateState.installing;
  if (
    m.kind === "add" ||
    m.kind === "rename" ||
    m.kind === "group" ||
    m.kind === "group-knowledge" ||
    m.kind === "brain" ||
    m.kind === "external-agents" ||
    m.kind === "custom-provider" ||
    m.kind === "prompt-templates" ||
    m.kind === "note-editor"
  ) {
    return Boolean(m.saving);
  }
  if (m.kind === "settings") {
    return Boolean(m.saving || m.bridgeSaving || m.imSaving);
  }
  if (m.kind === "sync") {
    return Boolean(
      m.lanShareBusy ||
        m.lanPullBusy ||
        m.lanScanBusy ||
        m.webdavTestBusy ||
        m.webdavPushBusy ||
        m.webdavPullBusy ||
        m.webdavAutoSaving ||
        m.selfHostedAuthBusy ||
        m.selfHostedPullEventsBusy ||
        m.selfHostedDevicesBusy ||
        m.selfHostedLogoutBusy ||
        m.selfHostedRevokingId ||
        m.cloudConfigQrBusy ||
        m.cloudConfigImportBusy ||
        m.fileExportBusy ||
        m.fileImportBusy
    );
  }
  return false;
}

let lastModalTriggerRect: DOMRect | null = null;
let closingCurrentModal = false;
if (typeof document !== "undefined") {
  document.addEventListener(
    "pointerdown",
    (ev) => {
      const target = (ev.target as HTMLElement | null)?.closest<HTMLElement>(
        "button, .wx-rail-btn, .wx-rail-util-btn, .account-row, [role='button']"
      );
      if (target && !target.closest(".inline-modal")) {
        lastModalTriggerRect = target.getBoundingClientRect();
      }
    },
    true
  );
}

async function closeCurrentModal(): Promise<void> {
  if (closingCurrentModal) return;
  closingCurrentModal = true;
  try {
    const prev = modalReturnStack.pop();
    if (prev) {
      await setModal(prev, { preserveReturnStack: true });
      return;
    }
    if (snapshot && !isMobilePlatform(snapshot.platform)) {
      const card = document.querySelector<HTMLElement>(".wx-desktop > .inline-modal .modal-card");
      if (card) {
        await animateModalMorphClose(card, lastModalTriggerRect);
      }
    }
    await setModal({ kind: "none" });
  } finally {
    closingCurrentModal = false;
  }
}

async function setModal(
  next: ModalMode,
  opts?: { preserveReturnStack?: boolean }
): Promise<void> {
  if (modal.kind === "sync" && next.kind !== "sync" && modal.lanShareInfo) {
    void invoke("stop_lan_sync_share").catch(() => {});
  }
  if (!opts?.preserveReturnStack) {
    const isParentModal = modal.kind === "cue-auth" || modal.kind === "notes-mobile";
    const isChildModal =
      next.kind === "media-preview" ||
      next.kind === "note-picker" ||
      next.kind === "note-editor";
    if (isParentModal && isChildModal) {
      modalReturnStack.push(modal);
    } else if (next.kind === "none") {
      modalReturnStack = [];
    }
  }
  const prevKind = modal.kind;
  const wasActive = prevKind !== "none";
  const isActive = next.kind !== "none";
  if (isActive) {
    hideQuotaHoverPopover();
  }
  if (prevKind === "cue-auth" && next.kind !== "cue-auth") {
    cueStageBusy = false;
    cueDirectSending = false;
  }
  if (next.kind !== prevKind) {
    if (prevKind === "settings" && modal.kind === "settings" && next.kind !== "settings") {
      imQrPollSeq += 1;
      stopImStatusPolling();
      const savedZoom = clampUiZoomPercent(snapshot?.settings?.uiZoomPercent);
      if (modal.uiZoomPercent !== savedZoom) {
        void applyFrontendUiZoom(savedZoom, false);
      }
    }
    shouldAnimateModal = isActive;
    modalOverlayScrollTop = 0;
    groupMemberPickerScrollTop = 0;
    modalCardScrollTop = 0;
    modalInnerScrollTops = {};
  }
  const isDesktopEnv = Boolean(snapshot && !isMobilePlatform(snapshot.platform));
  imeComposing = false;
  pendingRenderAfterComposition = false;
  modal = next;
  const targetOverlay = isDesktopEnv ? computeDesktopOverlayShouldHide() : isActive;
  const overlayChanged = wasActive !== isActive || lastSyncedDesktopOverlayActive !== targetOverlay;

  if (overlayChanged && targetOverlay) {
    desktopOverlaySyncSeq += 1;
    const seq = desktopOverlaySyncSeq;
    lastSyncedDesktopOverlayActive = true;
    if (snapshot) {
      snapshot = { ...snapshot, modalActive: true };
    }
    render();
    void invoke<void>("set_modal_active", { active: true }).catch((err) => {
      if (seq === desktopOverlaySyncSeq) {
        lastSyncedDesktopOverlayActive = false;
      }
      if (snapshot) {
        snapshot = { ...snapshot, notice: String(err) };
        render();
      }
    });
  } else if (overlayChanged && !targetOverlay) {
    desktopOverlaySyncSeq += 1;
    const seq = desktopOverlaySyncSeq;
    lastSyncedDesktopOverlayActive = false;
    if (snapshot) {
      snapshot = { ...snapshot, modalActive: false };
    }
    render();
    if (isDesktopEnv) {
      await waitNextFramePainted();
      if (seq !== desktopOverlaySyncSeq || computeDesktopOverlayShouldHide()) {
        return;
      }
    }
    suppressStateChangedRenderDuringSetModal = true;
    try {
      await invoke<void>("set_modal_active", { active: false });
    } catch (err) {
      if (seq === desktopOverlaySyncSeq) {
        lastSyncedDesktopOverlayActive = true;
      }
      if (snapshot) {
        snapshot = { ...snapshot, notice: String(err) };
      }
    } finally {
      suppressStateChangedRenderDuringSetModal = false;
    }
  } else {
    render();
  }
  if (next.kind === "add" || next.kind === "rename") {
    const input = document.querySelector<HTMLInputElement>("#modal-alias-input");
    if (input) {
      input.focus();
      input.select();
    }
  } else if (next.kind === "group") {
    const input = document.querySelector<HTMLInputElement>("#modal-group-name-input");
    if (input) {
      input.focus();
      input.select();
    }
  } else if (next.kind === "group-knowledge") {
    document.querySelector<HTMLTextAreaElement>("#modal-group-context-input")?.focus();
  } else if (next.kind === "settings" && snapshot?.platform !== "windows") {
    document.querySelector<HTMLInputElement>("#modal-shortcut-input")?.focus();
  } else if (next.kind === "remove" || next.kind === "delete-group") {
    document.querySelector<HTMLButtonElement>("#modal-confirm-btn")?.focus();
  }
}

let navSwitchGen = 0;

async function callCommand(
  cmd: string,
  args: Record<string, unknown> = {},
  optimisticTarget: AccountKey | null = null
): Promise<boolean> {
  const isNavCmd =
    cmd === "switch_account" || cmd === "select_group_chat" || cmd === "select_provider";
  const isGroupSendCmd = cmd === "send_group_message";
  if (isNavCmd) {
    const myGen = ++navSwitchGen;
    saveScrollPosition();
    if (optimisticTarget) {
      optimisticSwitching = optimisticTarget;
      if (snapshot) {
        snapshot = { ...snapshot, activeAccount: null };
      }
      render();
      restoreScrollPosition();
    }
    try {
      const nextSnap = await invoke<ManagerSnapshot>(cmd, args);
      if (myGen !== navSwitchGen) return true;
      if (acceptSnapshot(nextSnap)) {
        syncViewModeFromSnapshot(snapshot!);
      }
      return true;
    } catch (err) {
      if (myGen === navSwitchGen && snapshot) {
        snapshot = { ...snapshot, notice: String(err) };
      }
      return false;
    } finally {
      if (myGen === navSwitchGen) {
        optimisticSwitching = null;
        render();
        restoreScrollPosition();
      }
    }
  }
  if (isGroupSendCmd) {
    saveScrollPosition();
    try {
      const nextSnap = await invoke<ManagerSnapshot>(cmd, args);
      if (acceptSnapshot(nextSnap)) {
        syncViewModeFromSnapshot(snapshot!);
      }
      return true;
    } catch (err) {
      if (snapshot) {
        snapshot = { ...snapshot, notice: String(err) };
      }
      return false;
    } finally {
      render();
      restoreScrollPosition();
    }
  }
  if (busy) return false;
  busy = true;
  saveScrollPosition();
  if (optimisticTarget) {
    optimisticSwitching = optimisticTarget;
    if (snapshot) {
      snapshot = { ...snapshot, activeAccount: null };
    }
    render();
    restoreScrollPosition();
  }
  try {
    const nextSnap = await invoke<ManagerSnapshot>(cmd, args);
    if (acceptSnapshot(nextSnap)) {
      syncViewModeFromSnapshot(snapshot!);
    }
    return true;
  } catch (err) {
    if (
      (cmd === "add_account" && modal.kind === "add") ||
      (cmd === "rename_account" && modal.kind === "rename") ||
      (cmd === "clear_account_data" && modal.kind === "rename") ||
      (cmd === "import_account_cookies" && modal.kind === "rename") ||
      ((cmd === "create_group_chat" || cmd === "update_group_chat") && modal.kind === "group") ||
      ((cmd === "update_group_knowledge" ||
        cmd === "reset_group_thread_binding" ||
        cmd === "plugin:pro|save_group_relay_template" ||
        cmd === "plugin:pro|delete_group_relay_template" ||
        cmd === "plugin:pro|update_group_automation" ||
        cmd === "plugin:pro|trigger_group_daily_report") &&
        modal.kind === "group-knowledge") ||
      ((cmd === "upsert_external_agent" || cmd === "delete_external_agent") &&
        (modal.kind === "external-agents" || modal.kind === "brain")) ||
      (cmd === "update_app_settings" && modal.kind === "settings")
    ) {
      modal.error = String(err);
    } else if (snapshot) {
      snapshot = { ...snapshot, notice: String(err) };
    }
    return false;
  } finally {
    optimisticSwitching = null;
    busy = false;
    render();
    restoreScrollPosition();
  }
}

function currentProvider(state: ManagerSnapshot): ProviderInfo {
  return (
    state.providers.find((p) => p.id === state.selectedProviderId) ??
    state.providers[0]
  );
}

function renderUpdateModal(): string {
  const res = updateState.result;
  const curVer = res ? res.currentVersion : "...";
  const hasUpdate = Boolean(res?.hasUpdate);
  const title = hasUpdate
    ? t("发现新版本 v{0}", escapeHtml(res!.latestVersion))
    : t("检查更新");

  const versionRow = res
    ? `
      <div class="update-version-row">
        <span class="update-version-pill">${tHtml("当前 v{0}", escapeHtml(curVer))}</span>
        ${
          hasUpdate
            ? `<span>→</span><span class="update-version-pill latest">${tHtml("最新 v{0}", escapeHtml(res.latestVersion))}</span>`
            : ""
        }
        ${res.size ? `<span class="update-size-label">${escapeHtml(formatBytes(res.size))}</span>` : ""}
      </div>
    `
    : `<div class="modal-desc">${tHtml("正在连接 GitHub Releases 检查版本信息...")}</div>`;

  let bodyHtml = "";
  if (updateState.checking && !res) {
    bodyHtml = `
      <div class="update-progress-wrap">
        <div class="update-progress-track"><div class="update-progress-fill indeterminate"></div></div>
      </div>
    `;
  } else if (res) {
    const noteText = res.releaseNotes.trim();
    if (hasUpdate) {
      bodyHtml += `<div class="update-notes">${escapeHtml(noteText || t("包含稳定性改进与问题修复。"))}</div>`;
      if (!res.downloadUrl) {
        bodyHtml += `<div class="modal-desc">${tHtml("当前发布尚未包含本平台自动安装包，请点击「发布页」手动下载。")}</div>`;
      }
    } else {
      bodyHtml += `<div class="modal-desc">${escapeHtml(noteText || t("当前已是最新版本。"))}</div>`;
    }
  }

  const prog = updateState.progress;
  const showProgress =
    prog &&
    prog.stage !== "error" &&
    (updateState.installing ||
      updateState.outcomeStatus === "restarting" ||
      prog.stage === "ready");
  if (showProgress) {
    lastRenderedUpdateStage = prog.stage;
    const isIndeterminate = prog.percent === null;
    const widthStyle = isIndeterminate ? "" : `style="width:${Math.max(0, Math.min(100, prog.percent!))}%"`;
    bodyHtml += `
      <div class="update-progress-wrap">
        <div class="update-progress-meta">
          <span id="update-progress-text">${escapeHtml(tBackend(prog.message))}</span>
          <span id="update-progress-pct" class="update-progress-pct">${escapeHtml(formatProgressSummary(prog))}</span>
        </div>
        <div class="update-progress-track">
          <div id="update-progress-bar" class="update-progress-fill ${isIndeterminate ? "indeterminate" : ""}" ${widthStyle}></div>
        </div>
      </div>
    `;
  }

  if (updateState.outcomeMessage) {
    bodyHtml += `<div class="update-outcome-box">${escapeHtml(tBackend(updateState.outcomeMessage))}</div>`;
  }
  if (updateState.error) {
    bodyHtml += `<div class="update-error-box">${escapeHtml(tBackend(updateState.error))}</div>`;
  }

  const canInstall = hasUpdate && Boolean(res?.downloadUrl);
  const disablePrimary =
    updateState.checking ||
    updateState.installing ||
    updateState.outcomeStatus === "restarting";
  const primaryBtn = canInstall
    ? `<button id="update-install-btn" class="btn primary" type="button" ${disablePrimary ? "disabled" : ""}>${
        updateState.installing
          ? t("更新中...")
          : updateState.outcomeStatus === "needs_permission"
            ? t("已授权，继续安装")
            : snapshot?.platform === "ios"
              ? t("前往下载 IPA")
              : t("立即下载并更新")
      }</button>`
    : `<button id="update-recheck-btn" class="btn primary" type="button" ${disablePrimary ? "disabled" : ""}>${
        updateState.checking ? t("检查中...") : t("重新检查")
      }</button>`;

  const pageBtn = res?.releasePageUrl
    ? `<button id="update-open-page-btn" class="btn" type="button">${tHtml("发布页")}</button>`
    : "";

  return `
    <div class="${modalOverlayClass()}" role="dialog" aria-modal="true">
      <div class="modal-card">
        <div class="modal-title">${title}</div>
        ${versionRow}
        ${bodyHtml}
        <div class="modal-footer">
          <button id="modal-cancel-btn" class="btn" type="button" ${updateState.installing ? "disabled" : ""}>${tHtml("关闭")}</button>
          ${pageBtn}
          ${primaryBtn}
        </div>
      </div>
    </div>
  `;
}

function supportsAccountProxy(platform: ManagerSnapshot["platform"]): boolean {
  return (
    platform === "macos" ||
    platform === "windows" ||
    platform === "ios" ||
    platform === "android"
  );
}

function formatGroupPickerHint(
  eligibleCount: number,
  ineligibleCount: number,
  selectedCount: number,
  hasPickerContent: boolean
): string {
  if (eligibleCount === 0 && !hasPickerContent) {
    return t("暂无可用成员，请先登录网页账号或添加 API / CLI 成员。");
  }
  if (ineligibleCount > 0) {
    return t("已自动过滤 {0} 个未登录或登录失效网页账号（已选 {1}/30）。", ineligibleCount, selectedCount);
  }
  return t("支持网页账号与 API / CLI 混合协同（已选 {0}/30）。", selectedCount);
}





function renderConflictsHtml(state: ManagerSnapshot): string {
  return state.conflicts
    .map(
      (c) => `
      <div class="conflict-box">
        <div>${tHtml("检测到 UUID 归属冲突（{0}…），请选择保留归属服务：", escapeHtml(c.uuid.slice(0, 8)))}</div>
        <div class="conflict-actions">
          ${c.providers
            .map(
              (pid) =>
                `<button class="mini-btn" data-resolve-uuid="${escapeHtml(c.uuid)}" data-resolve-provider="${escapeHtml(pid)}" type="button">${tHtml("归属 {0}", escapeHtml(pid.toUpperCase()))}</button>`
            )
            .join("")}
        </div>
      </div>
    `
    )
    .join("");
}

function renderMobileQuickMenu(state: ManagerSnapshot): string {
  if (!mobileQuickMenuOpen) return "";
  const enabledProviders = state.providers.filter((p) => p.enabled);
  return `
    <div id="mobile-quick-backdrop" class="mobile-quick-backdrop"></div>
    <div class="mobile-quick-menu" role="menu">
      <button class="mobile-quick-item" data-quick-action="create-group" type="button">${ICON_GROUP}<span>${tHtml("发起群聊")}</span></button>
      ${enabledProviders
        .map((p) => {
          const unsupported = isUnsupportedProvider(p);
          return `<button class="mobile-quick-item ${unsupported ? "is-unsupported" : ""}" data-quick-add-provider="${escapeHtml(p.id)}" ${unsupported ? `title="${tHtml("暂未支持")}" disabled aria-disabled="true"` : ""} type="button">${renderProviderLogo(p, "mobile-quick-logo")}<span>${tHtml("新增 {0} 账号", escapeHtml(localizeProviderShortName(p)))}</span></button>`;
        })
        .join("")}
      <button class="mobile-quick-item" data-quick-action="external" type="button">${ICON_USER_PLUS}<span>${tHtml("API / CLI 成员")}</span></button>
      <button class="mobile-quick-item" data-quick-action="sync" type="button">${ICON_SYNC}<span>${tHtml("多端加密同步")}</span></button>
    </div>
  `;
}







function renderDownloadToast(): string {
  if (!downloadToast) return "";
  const isStarted = downloadToast.status === "started";
  const isDone = downloadToast.status === "completed";
  const isFail = downloadToast.status === "failed";
  const label = isStarted
    ? t("正在下载：{0}", downloadToast.filename)
    : isDone
      ? t("下载完成：{0}", downloadToast.filename)
      : t("下载失败：{0}{1}", downloadToast.filename, downloadToast.error ? `（${downloadToast.error}）` : "");
  return `
    <div id="download-toast" class="download-toast ${isFail ? "error" : isDone ? "success" : ""}" role="status" aria-live="polite">
      <span class="download-toast-text" title="${escapeHtml(label)}">${escapeHtml(label)}</span>
      ${isDone ? `<button id="download-reveal-btn" class="download-toast-action" data-download-id="${downloadToast.id}" type="button">${tHtml("在文件夹中显示")}</button>` : ""}
      <button id="download-close-btn" class="download-toast-close" type="button" aria-label="${tHtml("关闭下载提示")}">✕</button>
    </div>
  `;
}

function formatDesktopControlLabel(p: DesktopControlProgressPayload): string {
  const name = p.targetName || t("助手");
  const action = p.action || t("执行中");
  return p.maxSteps > 0
    ? t("正在控制电脑（{0} · 第 {1}/{2} 步）：{3}", name, p.step, p.maxSteps, action)
    : t("正在控制电脑（{0} · 第 {1} 步）：{2}", name, p.step, action);
}

function renderDesktopControlFloatingBar(): string {
  const p = desktopControlProgress;
  if (!p || !p.active) return "";
  const label = formatDesktopControlLabel(p);
  return `
    <div id="desktop-control-bar" class="desktop-control-bar" role="status" aria-live="polite">
      <span class="desktop-control-dot" aria-hidden="true"></span>
      <span class="desktop-control-text" title="${escapeHtml(label)}">${escapeHtml(label)}</span>
      <button id="desktop-control-stop-btn" class="desktop-control-stop-btn" type="button">${tHtml("停止控制 (Cmd/Ctrl+Shift+Esc)")}</button>
    </div>
  `;
}

function usesNativeDirectStage(acc: AccountRecord | undefined): boolean {
  if (!acc) return false;
  if (acc.providerId === "cue" || acc.providerId === "dot" || acc.providerId === "gemini") return true;
  if (acc.providerId === "xiaodou") {
    return Boolean(acc.lightweightChat) || isMobilePlatform(snapshot?.platform);
  }
  if (acc.authState !== "authenticated") return false;
  return (acc.providerId === "hark" || acc.providerId === "muse") && Boolean(acc.lightweightChat);
}

export type DirectShellConfig = {
  providerId: ProviderId;
  uuid: string;
  displayName: string;
  avatarHtml: string;
  badgeHtml: string;
  subHtml: string;
  presenceDotHtml?: string;
  modeSegHtml?: string;
  quotaPillHtml?: string;
  limitBannerHtml?: string;
  cueAgentBarHtml?: string;
  extraHeaderActionsHtml: string;
  drawerHtml?: string;
  emptyTitle: string;
  emptyDesc: string;
  isModal: boolean;
  canSwitchWebView: boolean;
  logoutBtnHtml?: string;
};

async function copyTextWithFlash(text: string, btn: HTMLElement | null, doneLabel = t("已复制")): Promise<void> {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    if (btn) {
      const prev = btn.textContent;
      btn.textContent = doneLabel;
      setTimeout(() => {
        if (btn.isConnected && prev !== null) {
          btn.textContent = prev;
        }
      }, 1200);
    }
  } catch {
    // ignore clipboard failures in restricted views
  }
}

function formatConversationMarkdown(title: string, messages: GroupChatMessage[]): string {
  const exportedAt = new Date().toLocaleString(getLanguage());
  const lines: string[] = [`# ${title}`, "", t("> 导出时间：{0}", exportedAt), ""];
  for (const m of messages) {
    const timeStr = new Date(m.createdAtMs).toLocaleString(getLanguage());
    const who = m.role === "user" ? t("我") : m.senderName || t("助手");
    lines.push(`### ${who}（${timeStr}）`, "");
    if (m.content.trim()) {
      lines.push(m.content.trim(), "");
    }
    if ((m.media ?? []).length > 0) {
      for (const att of m.media ?? []) {
        lines.push(t("- 附件：{0} ({1})", att.name || att.kind, att.url));
      }
      lines.push("");
    }
    if (m.error) {
      lines.push(t("> 状态说明：{0}", tBackend(m.error)), "");
    }
    lines.push("---", "");
  }
  return lines.join("\n");
}

async function exportConversationMarkdown(
  filename: string,
  title: string,
  messages: GroupChatMessage[],
  owner: string,
  onStatus?: (msg: string) => void
): Promise<void> {
  if (messages.length === 0) return;
  try {
    let before = snapshot?.historyStarts?.[owner] ?? 0;
    const pages = [messages];
    while (before > 0) {
      const page = await invoke<GroupChatMessage[]>("load_chat_history", { owner, before });
      if (!page.length) throw new Error(t("历史消息读取不完整"));
      pages.push(page);
      before -= page.length;
    }
    const content = formatConversationMarkdown(title, pages.reverse().flat());
    const res = await invoke<{
      filename: string;
      savedPath: string | null;
      downloadId: number | null;
    }>("export_chat_markdown", { filename, content });
    if (res.savedPath) {
      if (snapshot) {
        snapshot.notice = t("已导出至：{0}", res.savedPath);
        rerenderPreservingScroll();
      }
      return;
    }
    const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = res.filename || filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    await navigator.clipboard.writeText(content).catch(() => {});
    if (snapshot) {
      snapshot.notice = t("已导出 Markdown（并复制到剪贴板）");
      rerenderPreservingScroll();
    }
  } catch (err) {
    (onStatus ?? showInlineNotice)(String(err));
  }
}

let cueRoleComposerOpen = false;
let cueRoleNameDraft = "";
let cueRoleSessionDraft = "";
let cueRolePromptDraft = "";

function stripNoteActionBlocksForDisplay(text: string): string {
  return text
    .replace(/```\s*(?:note_action|note-action|noteaction)\b[^\n]*\r?\n[\s\S]*?```/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractDiehaoWorkflowSpecs(text: string): Array<{
  name: string;
  nodes: Array<{ kind: string; title?: string; prompt?: string; [k: string]: unknown }>;
  edges?: Array<{ from: string; to: string; [k: string]: unknown }>;
  rawJson: string;
}> {
  if (!text || !text.includes("diehao-workflow")) return [];
  const results: Array<{
    name: string;
    nodes: Array<{ kind: string; title?: string; prompt?: string; [k: string]: unknown }>;
    edges?: Array<{ from: string; to: string; [k: string]: unknown }>;
    rawJson: string;
  }> = [];
  const re = /```\s*diehao-workflow\b[^\n]*\r?\n([\s\S]*?)```/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const raw = (m[1] ?? "").trim();
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw) as {
        name?: unknown;
        nodes?: unknown;
        edges?: unknown;
      };
      if (Array.isArray(parsed.nodes) && parsed.nodes.length > 0) {
        results.push({
          name: typeof parsed.name === "string" && parsed.name.trim() ? parsed.name.trim() : "AI 生成工作流",
          nodes: parsed.nodes as Array<{ kind: string; title?: string; prompt?: string }>,
          edges: Array.isArray(parsed.edges) ? (parsed.edges as Array<{ from: string; to: string }>) : undefined,
          rawJson: raw,
        });
      }
    } catch {
      // ignore invalid JSON while streaming
    }
  }
  return results;
}

function renderChatWorkflowActionsHtml(text: string): string {
  if (snapshot && isMobilePlatform(snapshot.platform)) return "";
  const specs = extractDiehaoWorkflowSpecs(text);
  if (specs.length === 0) return "";
  const kindLabel = (k: string): string => {
    switch (k) {
      case "text": return t("文本");
      case "asset": return t("参考图");
      case "ai_write": return t("AI 写作");
      case "ai_image": return t("AI 出图");
      case "pick_image": return t("选图");
      case "ai_video": return t("AI 视频");
      case "export": return t("导出");
      default: return k;
    }
  };
  return specs
    .map((spec) => {
      const chain = spec.nodes
        .map((n) => escapeHtml(n.title?.trim() || kindLabel(String(n.kind || ""))))
        .join(" → ");
      const encoded = escapeHtml(spec.rawJson);
      return `
        <div class="direct-approval-card" style="margin-top:8px;">
          <div class="direct-approval-title">✨ ${tHtml("创意工作台工作流提案")} · ${escapeHtml(spec.name)}</div>
          <div class="direct-approval-summary">${chain}</div>
          <div class="direct-approval-actions">
            <button class="btn mini-test-btn" data-apply-workflow-spec="${encoded}" data-apply-workflow-run="0" type="button">${tHtml("生成到工作台")}</button>
            <button class="btn mini-test-btn primary" data-apply-workflow-spec="${encoded}" data-apply-workflow-run="1" type="button">${tHtml("生成并运行")}</button>
          </div>
        </div>
      `;
    })
    .join("");
}

function renderAiNoteActionsHtml(
  state: ManagerSnapshot,
  scope: "direct" | "group",
  targetId: string,
  msg: GroupChatMessage
): string {
  const actions = msg.noteActions ?? [];
  if (actions.length === 0) return "";
  const noteIds = new Set((state.notes ?? []).map((n) => n.id));
  const kindLabel = (k: string): string => {
    switch (k) {
      case "create":
        return t("新建笔记");
      case "append":
        return t("追加笔记");
      case "replace":
        return t("改写笔记");
      case "delete":
        return t("删除笔记");
      case "read":
        return t("读取笔记");
      default:
        return k;
    }
  };
  const statusLabel = (s: string): { text: string; cls: string } => {
    switch (s) {
      case "executed":
        return { text: t("已执行"), cls: "is-executed" };
      case "pending_approval":
        return { text: t("待确认"), cls: "is-pending" };
      case "rejected":
        return { text: t("已忽略"), cls: "is-rejected" };
      case "undone":
        return { text: t("已撤销"), cls: "is-undone" };
      default:
        return { text: t("失败"), cls: "is-error" };
    }
  };

  return `<div class="ai-note-actions-list">
    ${actions
      .map((act) => {
        const st = statusLabel(act.status);
        const canOpen = Boolean(act.noteId && noteIds.has(act.noteId) && !(act.kind === "delete" && act.status === "executed"));
        const canApprove = act.status === "pending_approval";
        const canUndo = act.status === "executed" && act.kind !== "read";
        const detail = act.error
          ? tBackend(act.error)
          : act.summary
            ? tBackend(act.summary)
            : "";
        return `
          <div class="ai-note-action-card ${st.cls}">
            <div class="ai-note-action-head">
              <span class="ai-note-kind-badge">${escapeHtml(kindLabel(act.kind))}</span>
              <span class="ai-note-action-title">${escapeHtml(act.title || t("未命名笔记"))}</span>
              <span class="ai-note-status-badge ${st.cls}">${escapeHtml(st.text)}</span>
            </div>
            ${detail ? `<div class="ai-note-action-sub">${escapeHtml(detail)}</div>` : ""}
            ${
              canApprove && act.kind === "replace" && act.content
                ? `<div class="ai-note-action-preview">${escapeHtml(act.content.slice(0, 200))}${act.content.length > 200 ? "…" : ""}</div>`
                : ""
            }
            ${
              canOpen || canApprove || canUndo
                ? `<div class="ai-note-action-ops">
                    ${canApprove ? `<button class="mini-btn primary-text" data-ai-note-approve="${escapeHtml(act.id)}" data-ai-note-scope="${escapeHtml(scope)}" data-ai-note-target="${escapeHtml(targetId)}" data-ai-note-msg="${escapeHtml(msg.id)}" type="button">${tHtml("确认执行")}</button><button class="mini-btn" data-ai-note-reject="${escapeHtml(act.id)}" data-ai-note-scope="${escapeHtml(scope)}" data-ai-note-target="${escapeHtml(targetId)}" data-ai-note-msg="${escapeHtml(msg.id)}" type="button">${tHtml("忽略")}</button>` : ""}
                    ${canOpen ? `<button class="mini-btn" data-ai-note-open="${escapeHtml(act.noteId!)}" type="button">${canApprove ? tHtml("查看原笔记") : tHtml("打开笔记")}</button>` : ""}
                    ${canUndo ? `<button class="mini-btn warn-text" data-ai-note-undo="${escapeHtml(act.id)}" data-ai-note-scope="${escapeHtml(scope)}" data-ai-note-target="${escapeHtml(targetId)}" data-ai-note-msg="${escapeHtml(msg.id)}" type="button">${tHtml("撤销")}</button>` : ""}
                  </div>`
                : ""
            }
          </div>
        `;
      })
      .join("")}
  </div>`;
}

let earlierMessages: {
  owner: string;
  from: number;
  to: number;
  messages: GroupChatMessage[];
  lastRecent: GroupChatMessage[];
} | null = null;

function getRecentMessagesForOwner(state: ManagerSnapshot, owner: string): GroupChatMessage[] {
  if (owner.startsWith("group:")) {
    const gid = owner.slice("group:".length);
    return state.groupChats.find((g) => g.id === gid)?.messages ?? [];
  }
  if (owner.startsWith("direct:")) {
    const rest = owner.slice("direct:".length);
    const firstColon = rest.indexOf(":");
    const secondColon = firstColon >= 0 ? rest.indexOf(":", firstColon + 1) : -1;
    if (firstColon > 0 && secondColon > firstColon) {
      const pid = rest.slice(0, firstColon);
      const uuid = rest.slice(firstColon + 1, secondColon);
      const topicId = rest.slice(secondColon + 1);
      const chat = (state.cueDirectChats ?? []).find(
        (c) => (c.providerId ?? "cue") === pid && c.accountUuid === uuid
      );
      if (!chat) return [];
      if ((chat.activeTopicId ?? "") === topicId) return chat.messages;
      return chat.archivedTopics?.find((t) => t.id === topicId)?.messages ?? [];
    }
  }
  return [];
}

function chatPage(state: ManagerSnapshot, owner: string, recent: GroupChatMessage[], query: string) {
  const start = state.historyStarts?.[owner] ?? 0;
  if (earlierMessages && earlierMessages.owner !== owner) {
    earlierMessages = null;
  }
  if (earlierMessages) {
    if (start < earlierMessages.from || start < earlierMessages.to) {
      earlierMessages = null;
    } else if (start > earlierMessages.to) {
      const delta = start - earlierMessages.to;
      if (delta <= earlierMessages.lastRecent.length) {
        const existingIds = new Set(earlierMessages.messages.map((m) => m.id));
        const recentIds = new Set(recent.map((m) => m.id));
        const slid = earlierMessages.lastRecent
          .slice(0, delta)
          .filter((m) => !existingIds.has(m.id) && !recentIds.has(m.id));
        earlierMessages = {
          owner,
          from: earlierMessages.from,
          to: start,
          messages: slid.length ? [...earlierMessages.messages, ...slid] : earlierMessages.messages,
          lastRecent: recent.slice(),
        };
      } else {
        earlierMessages = null;
      }
    } else {
      earlierMessages.lastRecent = recent.slice();
    }
  }
  const loaded = earlierMessages?.messages ?? [];
  const before = earlierMessages ? earlierMessages.from : start;
  const matches = (m: GroupChatMessage) =>
    m.content.toLowerCase().includes(query) || (m.senderName ?? "").toLowerCase().includes(query);
  const messages = query ? recent.filter(matches) : recent;
  const history = query ? loaded.filter(matches) : loaded;
  return {
    owner, messages, history, before,
    visible: messages.length + history.length, total: recent.length + loaded.length,
  };
}

function renderHistory({ owner, before, history }: ReturnType<typeof chatPage>): string {
  const button = before > 0
    ? `<button class="mini-link-btn" type="button" data-history-owner="${escapeHtml(owner)}" data-history-before="${before}">${tHtml("加载更早的消息")}</button>`
    : "";
  return button + history.map((message) => {
    const name = message.role === "user" ? t("我") : message.senderName;
    const role = message.role === "user" ? "user" : "assistant";
    const content = message.noteActions?.length ? stripNoteActionBlocksForDisplay(message.content) : message.content;
    return `<div class="group-msg ${role}" data-msg-id="${escapeHtml(message.id)}">
      <div class="group-msg-col">
        <div class="group-msg-head">${escapeHtml(name)} · ${escapeHtml(formatChatDividerTime(message.createdAtMs))}</div>
        <div class="group-bubble ${role}">
          <div class="group-msg-text md-rendered">${renderMessageTextWithMentions(content || message.error || "", [])}</div>
          ${renderMessageMediaHtml(message.media ?? [])}
        </div>
      </div>
    </div>`;
  }).join("");
}

async function loadHistory(button: HTMLButtonElement): Promise<void> {
  const owner = button.dataset.historyOwner;
  const before = Number(button.dataset.historyBefore);
  const container = button.closest<HTMLElement>("[data-chat-scroll-key]");
  const start = owner && snapshot?.historyStarts?.[owner];
  if (!owner || !start || !container || button.disabled) return;
  const prevRecent = snapshot ? getRecentMessagesForOwner(snapshot, owner).slice() : [];
  button.disabled = true;
  try {
    const page = await invoke<GroupChatMessage[]>("load_chat_history", { owner, before });
    if (!button.isConnected || !page.length) return;
    const curStart = snapshot?.historyStarts?.[owner] ?? 0;
    const curRecent = snapshot ? getRecentMessagesForOwner(snapshot, owner) : [];
    const height = container.scrollHeight;
    const top = container.scrollTop;
    const key = container.dataset.chatScrollKey!;
    if (earlierMessages?.owner === owner && earlierMessages.from === before) {
      earlierMessages = {
        ...earlierMessages,
        from: Math.max(0, before - page.length),
        messages: [...page, ...earlierMessages.messages],
      };
    } else if (!earlierMessages && curStart >= before) {
      const delta = curStart - before;
      if (delta > prevRecent.length) return;
      const curRecentIds = new Set(curRecent.map((m) => m.id));
      const pageIds = new Set(page.map((m) => m.id));
      const slid = prevRecent
        .slice(0, delta)
        .filter((m) => !curRecentIds.has(m.id) && !pageIds.has(m.id));
      earlierMessages = {
        owner,
        from: Math.max(0, before - page.length),
        to: curStart,
        messages: slid.length ? [...page, ...slid] : page,
        lastRecent: curRecent.slice(),
      };
    } else {
      return;
    }
    rerenderPreservingScroll();
    const updated = document.querySelector<HTMLElement>(`[data-chat-scroll-key="${CSS.escape(key)}"]`);
    if (updated) setChatScrollTopProgrammatically(updated, top + updated.scrollHeight - height, false);
  } catch (error) {
    showInlineNotice(String(error));
  } finally {
    button.disabled = false;
  }
}



function renderExternalDirectStageCard(
  state: ManagerSnapshot,
  ext: ExternalAgentRecord,
  isModal: boolean
): string {
  const pid: ProviderId = ext.kind === "openai_api" ? "api" : "cli";
  const remoteSt = getRemoteHostStatus(state, ext);
  const isLocalBrainChannel = ext.id === getLocalBrainChannelId(state);
  const configuredKeys = isLocalBrainChannel ? getConfiguredLocalBrainKeys(state) : [];
  const primaryBrainTarget = isLocalBrainChannel ? getLocalBrainPrimaryTarget(state) : null;
  const hasBrainKeys = configuredKeys.length > 0 && Boolean(primaryBrainTarget);
  const badgeHtml = remoteSt.isRemote
    ? !remoteSt.allowed
      ? `<span class="cue-proto-pill offline">💻 ${escapeHtml(remoteSt.hostName)} · ${tHtml("需官方 Pro 同步")}</span>`
      : `<span class="cue-proto-pill ${remoteSt.online ? (remoteSt.remoteControlEnabled ? "ok" : "warn") : "offline"}">💻 ${escapeHtml(remoteSt.hostName)} · ${
          remoteSt.online
            ? remoteSt.remoteControlEnabled
              ? tHtml("远程控制 · 端到端加密")
              : tHtml("未开远程权限")
            : tHtml("目标电脑离线")
        }</span>`
    : hasBrainKeys && primaryBrainTarget
      ? primaryBrainTarget.kind === "account" && primaryBrainTarget.providerId === "muse"
        ? `<span class="cue-proto-pill ok">${tHtml("Muse 旁聊 · 独立会话")}</span>`
        : `<span class="cue-proto-pill ok">${tHtml("内置大脑 · 协议直连")}</span>`
      : `<span class="cue-proto-pill ok">${ext.kind === "openai_api" ? t("OpenAI API 直连") : t("本地 CLI 直连")}</span>`;
  const subLabel = remoteSt.isRemote
    ? remoteSt.allowed
      ? t("通过官方 Pro 端到端加密通道远程控制 {0}", remoteSt.hostName)
      : t("跨设备远程控制电脑仅限官方 Pro 同步服务")
    : hasBrainKeys
      ? getConfiguredLocalBrainSummary(state) || ext.model || ext.baseUrl
      : ext.kind === "openai_api"
        ? `${ext.model} · ${ext.baseUrl}`
        : `${ext.command} ${ext.args.join(" ")}`.trim();
  const limitBannerHtml = remoteSt.isRemote
    ? !remoteSt.allowed
      ? `<div class="wx-limit-banner warn">${tHtml("开源版与自建同步不支持跨设备远程控制电脑（仅支持同步账号、Cookie、代理池与聊天记录），请切换官方 Pro 同步服务后使用。")}</div>`
      : !remoteSt.online
        ? `<div class="wx-limit-banner warn">${tHtml("目标电脑「{0}」当前离线，请保持电脑端叠号运行并连接官方实时同步。", escapeHtml(remoteSt.hostName))}</div>`
        : !remoteSt.remoteControlEnabled
          ? `<div class="wx-limit-banner warn">${tHtml("目标电脑「{0}」未开启「允许远程控制」，请在电脑端 内置大脑 → 电脑控制 中勾选。", escapeHtml(remoteSt.hostName))}</div>`
          : ""
    : "";
  const avatarHtml = renderMemberAvatarNode(state, undefined, ext.name, "mini", ext.kind);
  return renderDirectChatShell(mainRuntimeContext, state, {
    providerId: pid,
    uuid: ext.id,
    displayName: ext.name,
    avatarHtml,
    badgeHtml,
    subHtml: `<span>${escapeHtml(subLabel)}</span>`,
    limitBannerHtml,
    extraHeaderActionsHtml: remoteSt.isRemote
      ? ""
      : `<button id="ext-direct-edit-btn" class="btn" type="button" ${cueStageBusy ? "disabled" : ""}>${tHtml("配置")}</button>`,
    emptyTitle: t("{0} 单聊已就绪", ext.name),
    emptyDesc: remoteSt.isRemote
      ? remoteSt.allowed
        ? t("通过官方 Pro 端到端加密通道远程控制 {0}", remoteSt.hostName)
        : t("跨设备远程控制电脑仅限官方 Pro 同步服务")
      : ext.kind === "openai_api"
        ? t("直接与该 OpenAI 兼容接口流式对话，支持多轮上下文、Markdown 渲染与文件附件。")
        : t("直接调用本地 CLI 成员对话（桌面端支持实时输出与停止中断）。"),
    isModal,
    canSwitchWebView: false,
  });
}

function renderNativeDirectStageCard(
  state: ManagerSnapshot,
  provider: ProviderInfo,
  acc: AccountRecord,
  isModal: boolean
): string {
  const isCue = acc.providerId === "cue";
  const isXiaodou = acc.providerId === "xiaodou";
  const isDot = acc.providerId === "dot";
  const isGemini = acc.providerId === "gemini";
  const isPureNative = isCue || isXiaodou || isDot || isGemini;
  const canSwitchWebView = !isPureNative || (isXiaodou && !isMobilePlatform(state.platform));
  const supportsNativeSheet =
    state.platform === "macos" ||
    state.platform === "windows" ||
    state.platform === "ios" ||
    state.platform === "android";
  const isAuthed = acc.authState === "authenticated";
  const cookieInfo = formatCookieExpiry(acc);
  const boundPool = acc.proxyPoolId
    ? (state.proxyPools ?? []).find((p) => p.id === acc.proxyPoolId)
    : undefined;
  const effectiveProxy = boundPool
    ? t("代理池：{0}", boundPool.name)
    : acc.proxyUrl ?? "";
  const stageAvatarUrl = resolveAccountAvatarUrl(acc);
  const avatarHtml = stageAvatarUrl
    ? `<img src="${escapeHtml(stageAvatarUrl)}" alt="" class="cue-stage-avatar-img" />`
    : `<div class="stage-logo-tile">${renderProviderLogo(provider)}</div>`;

  const authBadge = isAuthed
    ? `<span class="cue-proto-pill ok">${isPureNative ? t("协议通道已连接") : t("轻量协议模式")}</span>`
    : `<span class="cue-proto-pill warn">${isXiaodou ? (xiaodouLoginTab === "qr" ? t("待扫码登录") : xiaodouLoginTab === "cookie" ? t("待导入 Cookie") : t("待验证登录")) : t("待授权登录")}</span>`;

  const pasteSection =
    isCue && (!isAuthed || cueShowTokenPaste)
      ? `
        <div class="cue-token-box">
          <div class="cue-token-head">
            <span>${tHtml("粘贴 Cue Token / 回调 URL / Cookie")}</span>
            ${isAuthed ? `<button id="cue-toggle-paste-btn" class="mini-link-btn" type="button">${tHtml("收起")}</button>` : ""}
          </div>
          <textarea id="cue-token-input" class="modal-textarea compact-cookie-textarea" rows="2" placeholder="${tHtml("粘贴 cue://...token=...、cue_session_id 或 Cookie JSON")}" ${cueStageBusy ? "disabled" : ""}>${escapeHtml(cueTokenDraft)}</textarea>
          <div class="cue-token-actions">
            <button id="cue-import-token-btn" class="btn mini-test-btn" type="button" ${cueStageBusy ? "disabled" : ""}>${cueStageBusy ? t("验证中...") : t("验证并写入")}</button>
          </div>
        </div>
      `
      : "";

  const dotPasteSection =
    isDot && dotShowManualPaste
      ? `
        <div class="cue-token-box">
          <div class="cue-token-head">
            <span>${tHtml("粘贴回调 URL / OpenAI Token")}</span>
            <button id="dot-toggle-paste-btn" class="mini-link-btn" type="button">${tHtml("收起")}</button>
          </div>
          <textarea id="dot-callback-input" class="modal-textarea compact-cookie-textarea" rows="2" placeholder="${tHtml("粘贴 http://localhost:1455/auth/callback?code=... 或 Access Token")}" ${cueStageBusy ? "disabled" : ""}>${escapeHtml(dotCallbackDraft)}</textarea>
          <div class="cue-token-actions">
            <button id="dot-complete-callback-btn" class="btn mini-test-btn" type="button" ${cueStageBusy ? "disabled" : ""}>${cueStageBusy ? t("验证中...") : t("验证并写入")}</button>
          </div>
        </div>
      `
      : "";

  const geminiPasteSection =
    isGemini && geminiShowCookiePaste
      ? `
        <div class="cue-token-box">
          <div class="cue-token-head">
            <span>${tHtml("导入 / 更新 Gemini Cookie")}</span>
            <button id="gemini-toggle-paste-btn" class="mini-link-btn" type="button">${tHtml("收起")}</button>
          </div>
          <textarea id="gemini-cookie-input" class="modal-textarea compact-cookie-textarea" rows="3" placeholder="${tHtml("粘贴包含 __Secure-1PSID / __Secure-1PSIDTS 的 Cookie（Header / Netscape / JSON）")}" ${cueStageBusy ? "disabled" : ""}>${escapeHtml(geminiCookieDraft)}</textarea>
          <div class="cue-token-actions">
            <button id="gemini-import-cookie-btn" class="btn mini-test-btn" type="button" ${cueStageBusy ? "disabled" : ""}>${cueStageBusy ? t("验证中...") : t("验证并更新")}</button>
          </div>
        </div>
      `
      : "";

  if (isAuthed) {
    const headerAvatarUrl = resolveAccountAvatarUrl(acc);
    const headerAvatar = headerAvatarUrl
      ? `<img src="${escapeHtml(headerAvatarUrl)}" alt="" class="cue-direct-avatar" />`
      : `<div class="cue-direct-logo">${renderProviderLogo(provider)}</div>`;
    const cueQuotaLabel = acc.quotaDetail
      ? [
          tBackend(acc.quotaDetail.planLabel),
          tBackend(acc.quotaDetail.planSubtext || acc.quotaDetail.planValue),
          acc.quotaDetail.extraValue ? t("额外 {0}", tBackend(acc.quotaDetail.extraValue)) : "",
        ]
          .filter(Boolean)
          .join(" · ")
      : acc.quotaText && acc.quotaText !== "协议已连接"
        ? tBackend(acc.quotaText)
        : "";
    const cueQuotaTitle = acc.quotaDetail?.extraSubtext
      ? tBackend(acc.quotaDetail.extraSubtext)
      : cueQuotaLabel;
    const subHtml = [
      cookieInfo
        ? `<span class="cue-sub-pill ${cookieInfo.tone}" title="${escapeHtml(cookieInfo.detailText)}">${escapeHtml(cookieInfo.shortText)}</span>`
        : "",
      cueQuotaLabel
        ? `<span class="cue-sub-pill" title="${escapeHtml(cueQuotaTitle)}">${escapeHtml(cueQuotaLabel)}</span>`
        : "",
      effectiveProxy ? `<span>${tHtml("代理：{0}", escapeHtml(effectiveProxy))}</span>` : "",
    ]
      .filter(Boolean)
      .join("");
    const isDesktopBar = !isMobilePlatform(state.platform) && !isModal;
    const desktopDesktopExtraActions = `
      <button id="cue-refresh-status-btn" class="btn" type="button" title="${cueStageBusy ? t("校验中...") : t("刷新额度与连接状态")}" ${cueStageBusy ? "disabled" : ""}>${ICON_REFRESH}</button>
    `;
    const extraActions = isDesktopBar
      ? desktopDesktopExtraActions
      : `
      <button id="cue-refresh-status-btn" class="wx-hdr-btn icon-only" type="button" title="${cueStageBusy ? t("校验中...") : t("刷新额度与连接状态")}" ${cueStageBusy ? "disabled" : ""}>${ICON_REFRESH}</button>
      ${
        isCue
          ? `
            <button id="cue-browser-login-btn" class="wx-hdr-btn" type="button" ${cueStageBusy ? "disabled" : ""}>${tHtml("重授")}</button>
            <button id="cue-toggle-paste-btn" class="wx-hdr-btn" type="button">Token</button>
          `
          : ""
      }
    `;
    const presence = resolveAccountPresence(state, acc);
    const presenceDotHtml = `<span class="wx-hdr-presence ${presence.state}" title="${escapeHtml(presence.label)}"></span>`;
    const modeSegHtml = !canSwitchWebView
      ? `<span class="wx-stage-mode-pill proto" title="${tHtml("{0} 原生协议通道", isCue ? "Cue" : isDot ? "Dot" : t("小豆"))}">${tHtml("⚡ 原生协议")}</span>`
      : `
        <div class="wx-mode-seg" role="group" aria-label="${tHtml("对话模式切换")}">
          <span class="wx-mode-opt active">${tHtml("⚡ 协议")}</span>
          <button id="direct-switch-webview-btn" class="wx-mode-opt" type="button" title="${tHtml("切换为网页隔离模式")}" ${cueStageBusy ? "disabled" : ""}>${tHtml("网页")}</button>
        </div>
      `;
    const quotaPillHtml =
      presence.state === "limited"
        ? `<span class="wx-stage-quota-pill critical">${tHtml("已限额{0}", presence.resetText ? ` · ${escapeHtml(presence.resetText)}` : "")}</span>`
        : cueQuotaLabel
          ? `<span class="wx-stage-quota-pill ${presence.state === "low" ? "low" : ""}" title="${escapeHtml(cueQuotaTitle)}">${escapeHtml(cueQuotaLabel)}</span>`
          : "";
    const limitBannerHtml =
      presence.state === "limited"
        ? `
          <div class="wx-limit-banner">
            <span>${tHtml("当前账号额度已耗尽{0}，建议切换同平台有余量账号。", presence.resetText ? `（${escapeHtml(presence.resetText)}）` : "")}</span>
            <button class="wx-limit-switch-btn" data-smart-switch-provider="${escapeHtml(acc.providerId)}" type="button">${tHtml("一键智能切号")}</button>
          </div>
        `
        : "";

    const cueAgents = isCue ? (acc.cueAgents ?? []) : [];
    const activeCueUid =
      acc.activeCueAgentUid && cueAgents.some((p) => p.agentUid === acc.activeCueAgentUid)
        ? acc.activeCueAgentUid
        : cueAgents[0]?.agentUid ?? "";
    const cueAgentBarHtml = isCue
      ? `
        <div class="cue-agent-bar">
          <div class="cue-agent-pills">
            <span class="cue-agent-bar-label">${tHtml("角色")}</span>
            ${
              cueAgents.length === 0
                ? `<span class="cue-agent-empty">${tHtml("未拉取 Agent，点右侧同步或直接发送自动创建")}</span>`
                : cueAgents
                    .map((ag) => {
                      const active = ag.agentUid === activeCueUid;
                      const kindTag = ag.isCustom ? t("自定义") : ag.isManus ? "Manus" : "Agent";
                      return `
                        <div class="cue-agent-pill-wrap ${active ? "active" : ""}">
                          <button class="cue-agent-pill-btn ${active ? "active" : ""}" data-select-cue-agent="${escapeHtml(ag.agentUid)}" type="button" title="${escapeHtml(ag.rolePrompt || ag.description || ag.name)}" ${cueStageBusy ? "disabled" : ""}>
                            <span class="cue-agent-tag">${escapeHtml(kindTag)}</span>
                            <span>${escapeHtml(ag.name)}</span>
                          </button>
                          ${
                            ag.isCustom
                              ? `<button class="cue-agent-del-btn" data-delete-cue-role="${escapeHtml(ag.agentUid)}" type="button" title="${tHtml("删除自定义角色")}" ${cueStageBusy ? "disabled" : ""}>×</button>`
                              : ""
                          }
                        </div>
                      `;
                    })
                    .join("")
            }
          </div>
          <div class="cue-agent-bar-ops">
            <button id="cue-sync-agents-btn" class="mini-link-btn" type="button" ${cueStageBusy ? "disabled" : ""}>${tHtml("同步 Agent")}</button>
            <button id="cue-toggle-role-form-btn" class="mini-link-btn" type="button" ${cueStageBusy ? "disabled" : ""}>${cueRoleComposerOpen ? t("收起") : t("+ 角色")}</button>
          </div>
        </div>
        ${
          cueRoleComposerOpen
            ? `
              <div class="cue-role-composer">
                <div class="cue-role-composer-row">
                  <input id="cue-role-name-input" class="modal-input" maxlength="48" placeholder="${tHtml("角色名称（如：产品经理 / 审计员）")}" value="${escapeHtml(cueRoleNameDraft)}" ${cueStageBusy ? "disabled" : ""} />
                  ${
                    cueAgents.filter((a) => !a.isCustom).length > 0
                      ? `
                        <select id="cue-role-session-select" class="modal-input modal-select" ${cueStageBusy ? "disabled" : ""}>
                          <option value="">${tHtml("复用当前 Agent 会话")}</option>
                          ${cueAgents
                            .filter((a) => !a.isCustom)
                            .map(
                              (a) =>
                                `<option value="${escapeHtml(a.sessionUid)}" ${cueRoleSessionDraft === a.sessionUid ? "selected" : ""}>${tHtml("绑定 Agent：{0}", escapeHtml(a.name))}</option>`
                            )
                            .join("")}
                        </select>
                      `
                      : ""
                  }
                </div>
                <textarea id="cue-role-prompt-input" class="modal-textarea" rows="2" maxlength="2000" placeholder="${tHtml("角色设定指令（选填，例如：请始终站在严谨代码审计角度指出边界隐患与性能瓶颈）")}" ${cueStageBusy ? "disabled" : ""}>${escapeHtml(cueRolePromptDraft)}</textarea>
                <div class="cue-role-composer-actions">
                  <button id="cue-role-cancel-btn" class="mini-btn" type="button">${tHtml("取消")}</button>
                  <button id="cue-role-save-btn" class="btn mini-test-btn primary" type="button" ${cueStageBusy ? "disabled" : ""}>${tHtml("创建并切换")}</button>
                </div>
              </div>
            `
            : ""
        }
      `
      : "";

    return renderDirectChatShell(mainRuntimeContext, state, {
      providerId: acc.providerId,
      uuid: acc.uuid,
      displayName: localizeAccountAlias(acc.alias),
      avatarHtml: headerAvatar,
      badgeHtml: authBadge,
      subHtml,
      presenceDotHtml,
      modeSegHtml,
      quotaPillHtml,
      limitBannerHtml,
      cueAgentBarHtml,
      extraHeaderActionsHtml: extraActions,
      drawerHtml:
        isCue && cueShowTokenPaste
          ? `<div class="cue-direct-drawer">${pasteSection}</div>`
          : isDot && dotShowManualPaste
            ? `<div class="cue-direct-drawer">${dotPasteSection}</div>`
            : isGemini && geminiShowCookiePaste
              ? `<div class="cue-direct-drawer">${geminiPasteSection}</div>`
              : "",
      emptyTitle: isPureNative
        ? t("{0} 原生单聊已就绪", localizeProviderShortName(provider))
        : t("{0} 原生轻量单聊已就绪", localizeProviderShortName(provider)),
      emptyDesc: isCue
        ? t("直接发送消息即可与当前账号一对一对话，支持流式协议回复；也可切到左侧「群聊」多模型协同。")
        : isXiaodou
          ? t("已直连小豆 App 原生协议，支持实时流式单聊与多 Agent 群聊协作；无需打开任何网页。")
          : isDot
            ? t("已通过 OpenAI 官方 OAuth 授权直连 ChatGPT Dot，支持实时流式单聊与多 AI 群聊协同；无需打开网页。")
            : isGemini
              ? t("已接入 Gemini 原生协议（无内置 WebView 避免封控），支持流式对话、附件上传、多图生成与群聊协同。")
              : t("当前已关闭右侧网页视图以节省内存并避免跳转遮挡；涉及授权确认或复杂网页操作时，可随时点击右上角「切回网页端」。"),
      isModal,
      canSwitchWebView,
      logoutBtnHtml: isDesktopBar
        ? ""
        : isCue
          ? `<button id="cue-logout-btn" class="btn danger-outline" type="button" ${cueStageBusy ? "disabled" : ""}>${tHtml("退出")}</button>`
          : isXiaodou
            ? `<button id="xiaodou-logout-btn" class="btn danger-outline" type="button" ${cueStageBusy ? "disabled" : ""}>${tHtml("退出")}</button>`
            : isDot
              ? `<button id="dot-logout-btn" class="btn danger-outline" type="button" ${cueStageBusy ? "disabled" : ""}>${tHtml("退出")}</button>`
              : isGemini
                ? `<button id="gemini-logout-btn" class="btn danger-outline" type="button" ${cueStageBusy ? "disabled" : ""}>${tHtml("退出")}</button>`
                : "",
    });
  }

  if (isGemini) {
    const isWaiting = state.geminiBrowserWaitingUuid === acc.uuid;
    const isMobile = isMobilePlatform(state.platform);
    const geminiManualBoxHtml =
      geminiShowCookiePaste || isMobile
        ? `
          <div class="cue-token-box">
            <div class="cue-token-head">
              <span>${tHtml("导入 Cookie（需含 __Secure-1PSID / __Secure-1PSIDTS）")}</span>
              ${!isMobile ? `<button id="gemini-toggle-paste-btn" class="mini-link-btn" type="button">${tHtml("收起")}</button>` : ""}
            </div>
            <textarea id="gemini-cookie-input" class="modal-textarea compact-cookie-textarea" rows="3" placeholder="${tHtml("粘贴 Cookie 请求头（__Secure-1PSID=...; __Secure-1PSIDTS=...）、Netscape cookies.txt 或 JSON 数组...")}" ${cueStageBusy ? "disabled" : ""}>${escapeHtml(geminiCookieDraft)}</textarea>
            <div class="cue-stage-actions">
              <button id="gemini-import-cookie-btn" class="btn primary" type="button" ${cueStageBusy ? "disabled" : ""}>${cueStageBusy ? t("验证中...") : t("导入 Cookie 并验证")}</button>
              ${isMobile ? `<button id="gemini-open-browser-btn" class="btn" type="button" ${cueStageBusy ? "disabled" : ""}>${tHtml("在外部浏览器打开 Gemini")}</button>` : ""}
            </div>
          </div>
        `
        : "";
    return `
      <div class="${isModal ? "modal-card cue-stage-modal" : "stage-card cue-stage-card"}" data-gemini-uuid="${escapeHtml(acc.uuid)}">
        ${isModal ? `<div class="cue-modal-top"><span class="cue-modal-title">${tHtml("Gemini · 原生协议账号")}</span><button id="modal-cancel-btn" class="ghost-icon-btn" type="button" aria-label="${tHtml("关闭")}">✕</button></div>` : ""}
        ${
          isWaiting
            ? `<div class="stage-logo-orbit"><span class="stage-orbit-ring"></span>${avatarHtml}</div>`
            : avatarHtml
        }
        <div class="cue-stage-heading">
          <div class="placeholder-title">${escapeHtml(localizeAccountAlias(acc.alias))}</div>
          ${authBadge}
        </div>
        <div class="placeholder-desc">
          ${
            isMobile
              ? t("为防止内置 WebView 触发 Google 风控封号，Gemini 采用纯原生协议直连。请在系统浏览器登录 gemini.google.com 后导入 Cookie 接入，建议固定代理线路使用。")
              : isWaiting
                ? t("已在系统默认浏览器打开 Google 账号选择页，选择已登录账号进入 Gemini 后将自动回填 Cookie。")
                : t("为防止内置 WebView 触发 Google 风控封号，Gemini 采用纯原生协议直连。点击下方按钮将在系统默认浏览器打开 Google 账号选择页，可直接选择已登录账号并自动回填 Cookie。")
          }
        </div>
        ${isWaiting ? `<div class="progress-track"><div class="progress-bar"></div></div>` : ""}
        <div class="cue-meta-rows">
          ${effectiveProxy ? `<div class="modal-hint">${tHtml("协议代理：")}<code>${escapeHtml(effectiveProxy)}</code></div>` : ""}
        </div>
        ${cueStageError ? `<div class="update-error-box" role="alert">${escapeHtml(tBackend(cueStageError))}</div>` : ""}
        ${
          !isMobile
            ? `
              <div class="cue-stage-actions">
                ${
                  isWaiting
                    ? `<button id="gemini-start-browser-login-btn" class="btn primary" type="button" ${cueStageBusy ? "disabled" : ""}>${tHtml("重新打开登录页")}</button>
                       <button id="gemini-cancel-browser-login-btn" class="btn" type="button" ${cueStageBusy ? "disabled" : ""}>${tHtml("取消等待")}</button>`
                    : `<button id="gemini-start-browser-login-btn" class="btn primary" type="button" ${cueStageBusy ? "disabled" : ""}>${cueStageBusy ? t("正在启动登录浏览器...") : t("在外部浏览器登录 Gemini")}</button>
                       <button id="gemini-toggle-paste-btn" class="btn" type="button">${tHtml("手动粘贴 Cookie")}</button>`
                }
              </div>
              ${isWaiting && !geminiShowCookiePaste ? `<div class="cue-stage-actions"><button id="gemini-toggle-paste-btn" class="mini-link-btn" type="button">${tHtml("无法自动吸取？手动粘贴 Cookie")}</button></div>` : ""}
            `
            : ""
        }
        ${geminiManualBoxHtml}
        <div class="cue-stage-danger-row"><button class="mini-link-btn danger" data-provider-id="${escapeHtml(acc.providerId)}" data-remove-uuid="${escapeHtml(acc.uuid)}" type="button">${tHtml("移除该账号")}</button></div>
      </div>
    `;
  }

  if (isDot) {
    const isWaiting = state.dotBrowserWaitingUuid === acc.uuid;
    return `
      <div class="${isModal ? "modal-card cue-stage-modal" : "stage-card cue-stage-card"}" data-dot-uuid="${escapeHtml(acc.uuid)}">
        ${isModal ? `<div class="cue-modal-top"><span class="cue-modal-title">${tHtml("ChatGPT · Dot 协议账号")}</span><button id="modal-cancel-btn" class="ghost-icon-btn" type="button" aria-label="${tHtml("关闭")}">✕</button></div>` : ""}
        ${
          isWaiting
            ? `<div class="stage-logo-orbit"><span class="stage-orbit-ring"></span>${avatarHtml}</div>`
            : avatarHtml
        }
        <div class="cue-stage-heading">
          <div class="placeholder-title">${escapeHtml(localizeAccountAlias(acc.alias))}</div>
          ${authBadge}
        </div>
        <div class="placeholder-desc">
          ${
            isWaiting
              ? t("请在打开的系统浏览器中完成 OpenAI / ChatGPT 登录授权；完成后将自动回调 localhost:1455 并接入 Dot 原生协议。")
              : t("OpenAI 已禁止内嵌 WebView 登录；点击下方按钮将在系统浏览器完成官方 OAuth 授权并自动回传凭据（支持多号无痕登录与代理线路）。")
          }
        </div>
        ${isWaiting ? `<div class="progress-track"><div class="progress-bar"></div></div>` : ""}
        <div class="cue-meta-rows">
          ${effectiveProxy ? `<div class="modal-hint">${tHtml("协议代理：")}<code>${escapeHtml(effectiveProxy)}</code></div>` : ""}
        </div>
        ${cueStageError ? `<div class="update-error-box" role="alert">${escapeHtml(tBackend(cueStageError))}</div>` : ""}
        <div class="cue-stage-actions">
          ${
            isWaiting
              ? `<button id="dot-browser-login-btn" class="btn primary" type="button" ${cueStageBusy ? "disabled" : ""}>${tHtml("重新打开浏览器")}</button>
                 ${state.dotOauthAuthorizeUrl ? `<button id="dot-copy-oauth-url-btn" class="btn" type="button" ${cueStageBusy ? "disabled" : ""}>${tHtml("复制授权链接（无痕多号）")}</button>` : ""}
                 <button id="dot-cancel-waiting-btn" class="btn" type="button" ${cueStageBusy ? "disabled" : ""}>${tHtml("取消等待")}</button>`
              : `<button id="dot-browser-login-btn" class="btn primary" type="button" ${cueStageBusy ? "disabled" : ""}>${cueStageBusy ? t("正在发起授权...") : t("打开系统浏览器授权登录")}</button>
                 <button id="dot-toggle-paste-btn" class="btn" type="button">${tHtml("手动粘贴回调 / Token")}</button>`
          }
          ${canSwitchWebView ? `<button class="btn" data-provider-id="${escapeHtml(acc.providerId)}" data-toggle-lightweight-uuid="${escapeHtml(acc.uuid)}" data-lightweight-enabled="1" type="button">${tHtml("切换网页隔离模式")}</button>` : ""}
        </div>
        ${isWaiting && !dotShowManualPaste ? `<div class="cue-stage-actions"><button id="dot-toggle-paste-btn" class="mini-link-btn" type="button">${tHtml("浏览器未自动跳回？手动粘贴回调链接 / Token")}</button></div>` : ""}
        ${dotPasteSection}
        <div class="cue-stage-danger-row"><button class="mini-link-btn danger" data-provider-id="${escapeHtml(acc.providerId)}" data-remove-uuid="${escapeHtml(acc.uuid)}" type="button">${tHtml("移除该账号")}</button></div>
      </div>
    `;
  }

  if (isXiaodou) {
    const qr = xiaodouQrState?.uuid === acc.uuid ? xiaodouQrState : null;
    const qrStatus = qr?.status ?? "loading";
    const qrFailed = qrStatus === "expired" || qrStatus === "refused" || qrStatus === "error";
    const qrStatusLabel =
      qrStatus === "scanned"
        ? t("已扫码，请在手机端确认登录")
        : qrStatus === "confirmed"
          ? t("正在同步小豆账号信息…")
          : qr?.message
            ? tBackend(qr.message)
            : qrStatus === "loading"
              ? t("正在获取小豆登录二维码…")
              : t("请使用手机抖音 / 豆包 / 小豆 App 扫码");
    const smsTabHtml = `
      <div class="xiaodou-sms-form">
        <div class="cue-stage-desc" style="margin:0;">${tHtml("点击下方按钮打开小豆官方安全认证窗口，使用手机号 + 验证码登录；成功后自动关闭窗口并切入纯原生小豆对话。")}</div>
        ${xiaodouSmsHint ? `<div id="xiaodou-sms-hint" class="xiaodou-sms-hint">${escapeHtml(tBackend(xiaodouSmsHint))}</div>` : ""}
        <div class="cue-stage-actions">
          <button id="xiaodou-sso-login-btn" class="btn primary" type="button" ${cueStageBusy ? "disabled" : ""}>${tHtml("手机号 + 验证码登录")}</button>
          <button id="xiaodou-check-login-btn" class="btn" type="button" ${cueStageBusy ? "disabled" : ""}>${tHtml("已完成登录，立即同步")}</button>
        </div>
      </div>
    `;
    const qrTabHtml = `
      <div class="xiaodou-qr-wrap">
        <div class="xiaodou-qr-box">
          ${
            qr?.qrDataUrl
              ? `<img src="${escapeHtml(qr.qrDataUrl)}" alt="${tHtml("小豆登录二维码")}" class="xiaodou-qr-img" draggable="false" />`
              : `<div class="xiaodou-qr-loading"><span class="avatar-spinner"></span><span>${tHtml("加载中…")}</span></div>`
          }
          ${
            qrStatus === "scanned"
              ? `<div class="xiaodou-qr-mask"><span>${tHtml("✓ 已扫码")}</span><span>${tHtml("请在手机确认")}</span></div>`
              : qrFailed
                ? `<div class="xiaodou-qr-mask"><span>${qrStatus === "expired" ? t("二维码已过期") : qrStatus === "refused" ? t("已取消登录") : t("获取失败")}</span></div>`
                : ""
          }
        </div>
        <div class="xiaodou-qr-status ${qrFailed ? "err" : ""}">${escapeHtml(qrStatusLabel)}</div>
      </div>
      <div class="cue-stage-actions">
        <button id="xiaodou-qr-refresh-btn" class="btn primary" type="button" ${cueStageBusy ? "disabled" : ""}>${tHtml("刷新二维码")}</button>
      </div>
    `;
    const cookieTabHtml = `
      <div class="cue-token-box">
        <div class="cue-token-head">
          <span>${tHtml("导入 Cookie（支持 Netscape / JSON / Cookie Header）")}</span>
        </div>
        <textarea id="xiaodou-cookie-input" class="modal-textarea compact-cookie-textarea" rows="3" placeholder="${tHtml("粘贴包含 sessionid / sid_tt 的 Cookie...")}" ${cueStageBusy ? "disabled" : ""}>${escapeHtml(xiaodouCookieDraft)}</textarea>
        <div class="cue-stage-actions">
          <button id="xiaodou-import-cookie-btn" class="btn primary" type="button" ${cueStageBusy ? "disabled" : ""}>${cueStageBusy ? t("验证中...") : t("验证并登录")}</button>
        </div>
      </div>
    `;
    const tabBodyHtml =
      xiaodouLoginTab === "qr"
        ? qrTabHtml
        : xiaodouLoginTab === "cookie"
          ? cookieTabHtml
          : smsTabHtml;
    return `
      <div class="${isModal ? "modal-card cue-stage-modal" : "stage-card cue-stage-card"}" data-xiaodou-uuid="${escapeHtml(acc.uuid)}">
        ${isModal ? `<div class="cue-modal-top"><span class="cue-modal-title">${tHtml("小豆协议账号")}</span><button id="modal-cancel-btn" class="ghost-icon-btn" type="button" aria-label="${tHtml("关闭")}">✕</button></div>` : ""}
        ${avatarHtml}
        <div class="cue-stage-heading">
          <div class="placeholder-title">${escapeHtml(localizeAccountAlias(acc.alias))}</div>
          ${authBadge}
        </div>
        <div class="placeholder-desc">
          ${tHtml("小豆为纯原生协议通道（无需打开豆包网页端）。请选择手机号验证码、手机扫码或导入 Cookie 完成登录。")}
        </div>
        <div class="xiaodou-login-tabs" role="tablist" aria-label="${tHtml("小豆登录方式")}">
          <button class="xiaodou-login-tab ${xiaodouLoginTab === "sms" ? "active" : ""}" data-xiaodou-tab="sms" type="button" ${cueStageBusy ? "disabled" : ""}>${tHtml("手机验证码")}</button>
          <button class="xiaodou-login-tab ${xiaodouLoginTab === "qr" ? "active" : ""}" data-xiaodou-tab="qr" type="button" ${cueStageBusy ? "disabled" : ""}>${tHtml("扫码登录")}</button>
          <button class="xiaodou-login-tab ${xiaodouLoginTab === "cookie" ? "active" : ""}" data-xiaodou-tab="cookie" type="button" ${cueStageBusy ? "disabled" : ""}>${tHtml("Cookie 导入")}</button>
        </div>
        ${tabBodyHtml}
        <div class="cue-meta-rows">
          ${effectiveProxy ? `<div class="modal-hint">${tHtml("协议代理：")}<code>${escapeHtml(effectiveProxy)}</code></div>` : ""}
        </div>
        ${cueStageError ? `<div class="update-error-box" role="alert">${escapeHtml(tBackend(cueStageError))}</div>` : ""}
        ${
          canSwitchWebView
            ? `<div class="cue-stage-actions"><button class="btn" data-provider-id="${escapeHtml(acc.providerId)}" data-toggle-lightweight-uuid="${escapeHtml(acc.uuid)}" data-lightweight-enabled="1" type="button">${tHtml("切换网页隔离模式")}</button></div>`
            : ""
        }
        <div class="cue-stage-danger-row"><button class="mini-link-btn danger" data-provider-id="${escapeHtml(acc.providerId)}" data-remove-uuid="${escapeHtml(acc.uuid)}" type="button">${tHtml("移除该账号")}</button></div>
      </div>
    `;
  }

  const primaryActions = supportsNativeSheet
    ? `
        <div class="cue-stage-actions">
          <button id="cue-browser-login-btn" class="btn primary" type="button" ${cueStageBusy ? "disabled" : ""}>${cueStageBusy ? t("正在等待默认浏览器授权...") : t("打开默认浏览器登录")}</button>
          <button id="cue-open-ext-btn" class="btn" type="button" ${cueStageBusy ? "disabled" : ""}>${tHtml("手动打开登录页")}</button>
        </div>
      `
    : `
        <div class="cue-stage-actions">
          <button id="cue-open-ext-btn" class="btn primary" type="button" ${cueStageBusy ? "disabled" : ""}>${tHtml("打开系统浏览器登录")}</button>
        </div>
      `;

  return `
    <div class="${isModal ? "modal-card cue-stage-modal" : "stage-card cue-stage-card"}" data-cue-uuid="${escapeHtml(acc.uuid)}">
      ${isModal ? `<div class="cue-modal-top"><span class="cue-modal-title">${tHtml("Cue 协议账号")}</span><button id="modal-cancel-btn" class="ghost-icon-btn" type="button" aria-label="${tHtml("关闭")}">✕</button></div>` : ""}
      ${avatarHtml}
      <div class="cue-stage-heading">
        <div class="placeholder-title">${escapeHtml(localizeAccountAlias(acc.alias))}</div>
        ${authBadge}
      </div>
      <div class="placeholder-desc">
        ${
          supportsNativeSheet
            ? state.platform === "ios"
              ? t("Cue 无网页端应用；点击下方按钮将拉起系统授权弹窗，完成后自动回传凭据。")
              : t("Cue 无网页端应用；点击下方按钮将在系统默认浏览器新建标签页授权（可复用 Chrome 已登录的 Google 账号），完成后自动回传凭据。")
            : t("Cue 无网页端应用；请先点击打开系统浏览器完成登录，再粘贴 cue_session_id 或回调链接接入协议通道。")
        }
      </div>
      <div class="cue-meta-rows">
        ${cookieInfo ? `<div class="cookie-detail-box ${cookieInfo.tone}" title="${escapeHtml(cookieInfo.tooltip)}"><span class="cookie-expiry-dot"></span><span>${escapeHtml(cookieInfo.detailText)}</span></div>` : ""}
        ${effectiveProxy ? `<div class="modal-hint">${tHtml("协议代理：")}<code>${escapeHtml(effectiveProxy)}</code></div>` : ""}
      </div>
      ${cueStageError ? `<div class="update-error-box" role="alert">${escapeHtml(tBackend(cueStageError))}</div>` : ""}
      ${primaryActions}
      ${pasteSection}
      <div class="cue-stage-danger-row"><button class="mini-link-btn danger" data-provider-id="${escapeHtml(acc.providerId)}" data-remove-uuid="${escapeHtml(acc.uuid)}" type="button">${tHtml("移除该账号")}</button></div>
    </div>
  `;
}



async function openCreateGroupModal(state: ManagerSnapshot): Promise<void> {
  await setModal({
    kind: "group",
    nameDraft: t("群聊 {0}", state.groupChats.length + 1),
    selectedMembers: [],
  });
}

async function openEditGroupModal(group: GroupChatRecord): Promise<void> {
  await setModal({
    kind: "group",
    group,
    nameDraft: group.name,
    selectedMembers: group.members.map((m) => ({ providerId: m.providerId, uuid: m.uuid })),
  });
}

async function openGroupKnowledgeModal(
  group: GroupChatRecord,
  tab: "context" | "skills" | "roles" | "templates" | "automation" | "adapters" = "context"
): Promise<void> {
  const safeTab =
    !hasProExtensions() && (tab === "templates" || tab === "automation") ? "context" : tab;
  const firstMember = group.members[0];
  await setModal({
    kind: "group-knowledge",
    group,
    tab: safeTab,
    contextDraft: group.sharedContext ?? "",
    skillsDraft: (group.sharedSkills ?? []).map((s) => ({ ...s })),
    rolesDraft: (group.memberRoles ?? []).map((r) => ({
      member: { ...r.member },
      role: r.role,
      cueAgentUid: r.cueAgentUid ?? null,
      workNote: r.workNote ?? "",
      workNoteUpdatedAtMs: r.workNoteUpdatedAtMs ?? 0,
    })),
    skillNameDraft: "",
    skillDescDraft: "",
    skillContentDraft: "",
    editingSkillId: null,
    editingTemplateId: null,
    tplNameDraft: "",
    tplDescDraft: "",
    tplStepsDraft: firstMember
      ? [{ member: { ...firstMember }, stagePrompt: "", expectedDeliverable: "" }]
      : [],
    autoDraft: {
      stallRemindEnabled: Boolean(group.automation?.stallRemindEnabled),
      stallRemindMins: group.automation?.stallRemindMins ?? 30,
      stallEscalateMins: group.automation?.stallEscalateMins ?? 30,
      dndEnabled: Boolean(group.automation?.dndEnabled),
      dndStart: group.automation?.dndStart ?? "23:00",
      dndEnd: group.automation?.dndEnd ?? "08:00",
      dailyReportEnabled: Boolean(group.automation?.dailyReportEnabled),
      dailyReportTime: group.automation?.dailyReportTime ?? "20:00",
      dailyReportUseBrain: Boolean(group.automation?.dailyReportUseBrain),
      dailyReportPushIm: Boolean(group.automation?.dailyReportPushIm),
      lastDailyReportDate: group.automation?.lastDailyReportDate ?? null,
    },
    adaptersSnap: null,
    adaptersJsonDraft: "",
    adaptersLoaded: false,
  });
}

async function openBrainModal(initialTab: "model" | "computer" | "mcp" | "gateway" = "model"): Promise<void> {
  const cu = snapshot?.settings.computerUse;
  const lm = snapshot?.settings.localMcp;
  const gw = snapshot?.settings.localGateway;
  const isDesktop = !isMobilePlatform(snapshot?.platform);
  const brain = snapshot
    ? getConfiguredLocalBrainAgent(snapshot)
    : undefined;
  const defaultBrainId = isDesktop ? BUILTIN_BRAIN_AGENT_ID : MOBILE_BRAIN_AGENT_ID;
  const targetModal: Extract<ModalMode, { kind: "brain" }> = {
    kind: "brain",
    tab: !isDesktop || (!hasProExtensions() && initialTab === "gateway") ? "model" : initialTab,
    nameDraft: brain?.name ?? (isDesktop ? t("内置大脑") : t("本机内置大脑")),
    baseUrlDraft: brain?.baseUrl ?? "",
    apiKeyDraft: brain?.apiKey ?? "",
    modelDraft: brain?.model ?? "",
    providerPresetDraft: brain?.providerPreset ?? "",
    supportsVisionDraft: brain ? Boolean(brain.supportsVision) : true,
    fetchedModels: [],
    cuEnabledDraft: Boolean(cu?.enabled),
    cuApprovalModeDraft: cu?.approvalMode ?? "auto_gui_ask_shell",
    cuMaxStepsDraft: cu?.maxSteps ?? 0,
    cuBlocklistDraft: (cu?.appBlocklist ?? [
      "Keychain Access",
      "1Password",
      "Bitwarden",
      "Passwords",
      "System Settings",
    ]).join("\n"),
    cuAllowRemoteControlDraft: Boolean(cu?.allowRemoteControl),
    cuSerializeShellFileDraft: Boolean(cu?.serializeShellAndFile),
    cuQueueStatus: null,
    localBrainIdDraft: brain?.id ?? defaultBrainId,
    localBrainKeysDraft: [...(cu?.localBrainAgentKeys ?? [])],
    cuPerms: null,
    localMcpEnabledDraft: Boolean(lm?.enabled),
    localMcpPortDraft: lm?.port ?? 19732,
    localMcpStatus: null,
    mcpNameDraft: "",
    mcpTransportDraft: "stdio",
    mcpCommandDraft: "",
    mcpArgsDraft: "",
    mcpUrlDraft: "",
    mcpTokenDraft: "",
    mcpTestResults: {},
    gwEnabledDraft: Boolean(gw?.enabled),
    gwPortDraft: gw?.port ?? 19735,
    gwAllowLanDraft: Boolean(gw?.allowLan),
    gwShowKey: false,
    gwStatus: null,
    gwEditingPoolId: null,
    gwPoolNameDraft: "",
    gwPoolAliasDraft: "",
    gwPoolStrategyDraft: "round_robin",
    gwPoolKeysDraft: [],
    gwPoolTestingId: null,
    gwPoolTestResults: {},
  };
  await setModal(targetModal);
  if (!isMobilePlatform(snapshot?.platform)) {
    try {
      const [perms, queueSt, mcpSt, gwSt] = await Promise.all([
        invoke<DesktopPermissionStatus>("check_desktop_control_permissions"),
        invoke<DesktopQueueStatus>("get_desktop_queue_status"),
        invoke<LocalMcpStatus>("get_local_mcp_status"),
        hasProExtensions()
          ? invoke<LocalGatewayStatus>("plugin:pro|get_local_gateway_status")
          : Promise.resolve<LocalGatewayStatus | null>(null),
      ]);
      if (modal === targetModal) {
        targetModal.cuPerms = perms;
        targetModal.cuQueueStatus = queueSt;
        targetModal.localMcpStatus = mcpSt;
        targetModal.localMcpEnabledDraft = mcpSt.enabled;
        targetModal.localMcpPortDraft = mcpSt.port;
        if (gwSt) {
          targetModal.gwStatus = gwSt;
          targetModal.gwEnabledDraft = gwSt.enabled;
          targetModal.gwPortDraft = gwSt.port;
          targetModal.gwAllowLanDraft = gwSt.allowLan;
        }
        rerenderPreservingScroll();
      }
    } catch {}
  }
}

async function openExternalAgentsModal(editAgent?: ExternalAgentRecord): Promise<void> {
  const targetModal: Extract<ModalMode, { kind: "external-agents" }> = {
    kind: "external-agents",
    editingId: editAgent?.id ?? null,
    formKind: editAgent?.kind ?? "openai_api",
    nameDraft: editAgent?.name ?? "",
    baseUrlDraft: editAgent?.baseUrl ?? "",
    apiKeyDraft: editAgent?.apiKey ?? "",
    modelDraft: editAgent?.model ?? "",
    commandDraft: editAgent?.command ?? "",
    argsDraft: editAgent ? editAgent.args.join(" ") : "",
    workdirDraft: editAgent?.workdir ?? "",
    providerPresetDraft: editAgent?.providerPreset ?? "",
    supportsVisionDraft: Boolean(editAgent?.supportsVision),
    enableComputerUseDraft: Boolean(editAgent?.enableComputerUse),
    fetchedModels: [],
  };
  await setModal(targetModal);
}

function formatReviewStageChain(labels: string[]): string {
  if (labels.length < 2) return "";
  return labels
    .map((label, idx) => {
      const stage =
        idx === 0
          ? t("初稿")
          : idx === labels.length - 1 && labels.length >= 3
            ? t("综合定稿")
            : t("交叉评审");
      return `${label}（${stage}）`;
    })
    .join(" → ");
}

function formatComposerHintText(
  draft: string,
  selectedTargets: AccountKey[],
  members: Array<{ key: AccountKey; alias: string; categoryId: string }>,
  workflowMode: GroupWorkflowMode = "parallel",
  maxRelayHops = 2,
  selectedAutoChannels: Array<{ id: string; label: string }> = []
): string {
  const inline = extractComposerAtMentions(draft, members);
  const modeSuffix =
    workflowMode === "commander"
      ? t(" · 指挥官派活（最多 {0} 轮）", maxRelayHops)
      : workflowMode === "review"
        ? t(" · 评审流（初稿 → 评审 → 定稿）")
        : workflowMode === "a2a_relay"
          ? t(" · A2A接力（最多 {0} 跳）", maxRelayHops)
          : "";
  if (inline.hasMention) {
    if (inline.isAll) {
      return t("检测到 @全体成员：将按排队限流向全员转发{0}", modeSuffix);
    }
    const inlineCats = new Set(
      inline.targets
        .map((tk) => members.find((m) => sameAccountKey(m.key, tk))?.categoryId)
        .filter((x): x is string => Boolean(x))
    );
    const extraAuto = selectedAutoChannels.filter((c) => !inlineCats.has(c.id));
    if (workflowMode === "review") {
      const reviewLabels = [
        ...inline.labels.map((l) => `@${l}`),
        ...extraAuto.map((c) => t("{0}(自动)", c.label)),
      ];
      if (reviewLabels.length >= 2) {
        return t("检测到正文 @，评审流顺序：{0}", formatReviewStageChain(reviewLabels));
      }
    }
    if (extraAuto.length > 0) {
      return t("检测到正文 @{0}：将同时转发给 {1}{2}", inline.labels.join("、@"), extraAuto
        .map((c) => t("{0}(自动选号)", c.label))
        .join("、"), modeSuffix);
    }
    return t("检测到正文 @{0}：将仅转发给被提及成员{1}", inline.labels.join("、@"), modeSuffix);
  }
  const hasExplicit = selectedTargets.length > 0;
  const hasAuto = selectedAutoChannels.length > 0;
  if (hasExplicit || hasAuto) {
    const parts: string[] = [];
    for (const t of selectedTargets) {
      parts.push(
        `@${members.find((m) => sameAccountKey(m.key, t))?.alias ?? t.uuid.slice(0, 6)}`
      );
    }
    for (const ac of selectedAutoChannels) {
      parts.push(t("{0}(自动按额度选号)", ac.label));
    }
    if (workflowMode === "review" && parts.length >= 2) {
      return t("评审流顺序：{0}", formatReviewStageChain(parts));
    }
    return t("仅向 {0} 发送{1}", parts.join("、"), modeSuffix);
  }
  if (workflowMode === "commander") {
    return t("指挥官模式：默认由指挥官拆解任务并并行派发给其他成员执行，完成后自动汇总验收（最多 {0} 轮）；可用 @ 手动直达指定成员", maxRelayHops);
  }
  if (workflowMode === "review") {
    return t("评审流模式：按成员顺序串行执行（初稿 → 交叉评审 → 综合定稿）；按顺序点选上方成员或在正文按顺序 @ 可自定义先后顺序");
  }
  if (workflowMode === "a2a_relay") {
    return t("A2A 接力模式：成员回复正文包含 @成员 将自动触发下一跳（上限 {0} 跳）", maxRelayHops);
  }
  return t("向全体成员发送（输入 @ 可点名，Enter 发送，Shift+Enter 换行）");
}

function getLatestRoundCompletedReplies(
  state: ManagerSnapshot,
  group: GroupChatRecord
): { userText: string; replies: Array<{ speaker: string; text: string }> } | null {
  let lastUserIdx = -1;
  for (let i = group.messages.length - 1; i >= 0; i -= 1) {
    if (group.messages[i].role === "user") {
      lastUserIdx = i;
      break;
    }
  }
  if (lastUserIdx < 0) return null;
  const replies = group.messages
    .slice(lastUserIdx + 1)
    .filter((m) => m.role === "assistant" && m.status === "done" && m.content.trim().length > 0)
    .map((m) => ({
      speaker: resolveGroupMessageSenderName(state, m),
      text: m.content.trim(),
    }));
  if (replies.length === 0) return null;
  return { userText: group.messages[lastUserIdx].content.trim(), replies };
}

function computeGroupMemberAliasesForRender(
  state: ManagerSnapshot,
  activeGroup: GroupChatRecord
): string[] {
  const memberEntries = activeGroup.members.map((m) => {
    const meta = resolveMemberMeta(state, m);
    return {
      key: m,
      providerShort: meta.providerShort,
      alias: meta.alias,
    };
  });
  return Array.from(
    new Set(
      memberEntries.flatMap((m) => {
        const tag = memberProviderTag(m.key.providerId);
        const shortId = m.key.uuid.slice(0, 6);
        const variants = [
          `${m.alias}(${tag})`,
          `${tag}:${m.alias}`,
          m.alias,
        ];
        if (m.providerShort && m.providerShort !== tag) {
          variants.unshift(`${m.alias}(${m.providerShort})`);
        }
        if (shortId) {
          variants.unshift(`${m.alias}(${tag}#${shortId})`, `${m.alias}#${shortId}`);
        }
        return variants;
      })
    )
  );
}

function hasActiveGroupRelay(group: GroupChatRecord): boolean {
  return group.messages.some(
    (m) =>
      m.role === "assistant" &&
      (m.status === "queued" ||
        m.status === "sending" ||
        m.status === "streaming" ||
        m.status === "waiting_approval")
  );
}

function renderGroupStopButtonHtml(group: GroupChatRecord, inline = false): string {
  if (!hasActiveGroupRelay(group)) return "";
  const stopping = groupStoppingId === group.id;
  return `<button ${inline ? 'data-stop-group-relay="1"' : 'id="group-stop-relay-btn"'} class="wx-toolbar-chip danger" type="button" title="${tHtml("立即中止当前群聊所有进行中与排队接力")}" ${stopping ? "disabled" : ""}>${stopping ? tHtml("停止中...") : tHtml("停止")}</button>`;
}

function renderGroupTaskSummaryBarHtml(state: ManagerSnapshot, group: GroupChatRecord): string {
  if (!hasProExtensions()) return "";
  const cards = group.taskCards ?? [];
  if (cards.length === 0) return "";
  let runningCount = 0;
  let doneCount = 0;
  let isolatedCount = 0;
  for (const c of cards) {
    if (c.status === "done") doneCount += 1;
    else if (c.status === "blocked") isolatedCount += 1;
    else runningCount += 1;
  }
  const expanded = Boolean(groupTaskSummaryExpanded[group.id]);
  const isMobile = isMobilePlatform(state.platform);
  const recentCards = expanded
    ? [...cards].sort((a, b) => b.updatedAtMs - a.updatedAtMs).slice(0, 8)
    : [];
  const listHtml = expanded
    ? `<div class="group-task-summary-list">
        ${recentCards
          .map((c) => {
            const nextStatus: GroupTaskCardStatus = c.status === "done" ? "in_progress" : "done";
            const metaText = c.status === "blocked" && c.lastError
              ? c.lastError
              : c.stepLabel || (c.currentOwnerName ? `@${c.currentOwnerName}` : "");
            const delivCount = c.deliverables?.length ?? 0;
            return `<div class="group-task-summary-row status-${escapeHtml(c.status)}">
              <span class="group-task-summary-dot"></span>
              <span class="group-task-summary-title" title="${escapeHtml(c.title)}">${escapeHtml(c.title)}</span>
              ${c.currentOwnerName ? `<span class="group-task-summary-owner">${escapeHtml(c.currentOwnerName)}</span>` : ""}
              ${metaText ? `<span class="group-task-summary-meta" title="${escapeHtml(metaText)}">${escapeHtml(metaText)}</span>` : ""}
              ${delivCount > 0 ? `<span class="group-task-summary-deliv">${delivCount}</span>` : ""}
              <button class="group-task-summary-act" data-summary-card-toggle-id="${escapeHtml(c.id)}" data-summary-card-next-status="${nextStatus}" type="button">${c.status === "done" ? tHtml("重开") : tHtml("完成")}</button>
            </div>`;
          })
          .join("")}
      </div>`
    : "";
  return `
    <div class="group-task-summary-bar ${expanded ? "expanded" : ""}">
      <div class="group-task-summary-head">
        <button id="group-task-summary-toggle" class="group-task-summary-toggle" type="button" title="${tHtml("展开或收起群任务汇总")}">
          <span class="group-task-summary-caret">${expanded ? "▼" : "▶"}</span>
          <span class="group-task-summary-label">${tHtml("群任务")}</span>
          ${runningCount > 0 ? `<span class="group-summary-pill running">${tHtml("进行中")} ${runningCount}</span>` : ""}
          ${doneCount > 0 ? `<span class="group-summary-pill done">${tHtml("已完成")} ${doneCount}</span>` : ""}
          ${isolatedCount > 0 ? `<span class="group-summary-pill isolated">${tHtml("已隔离")} ${isolatedCount}</span>` : ""}
        </button>
        ${!isMobile ? `<button id="group-summary-open-drawer-btn" class="group-task-summary-manage" type="button">${tHtml("管理")}</button>` : ""}
      </div>
      ${listHtml}
    </div>
  `;
}

function renderGroupRoundStatusBarHtml(state: ManagerSnapshot, group: GroupChatRecord): string {
  let lastUserIdx = -1;
  for (let i = group.messages.length - 1; i >= 0; i -= 1) {
    if (group.messages[i].role === "user") {
      lastUserIdx = i;
      break;
    }
  }
  if (lastUserIdx < 0) return "";
  const lastUser = group.messages[lastUserIdx];
  const byUserMsg = group.messages.filter(
    (m) => m.role === "assistant" && m.task?.userMsgId === lastUser.id
  );
  const roundMsgs =
    byUserMsg.length > 0
      ? byUserMsg
      : group.messages.slice(lastUserIdx + 1).filter((m) => m.role === "assistant");
  if (roundMsgs.length === 0) return "";

  const latestByMember = new Map<string, GroupChatMessage>();
  for (const m of roundMsgs) {
    const key = m.sender ? `${m.sender.providerId}::${m.sender.uuid}` : m.id;
    latestByMember.set(key, m);
  }
  const entries = Array.from(latestByMember.values());
  const visible = entries.slice(0, 8);
  const overflow = entries.length - visible.length;
  const chipsHtml = visible
    .map((m) => {
      const name = resolveGroupMessageSenderName(state, m);
      let cls = "done";
      let badge = t("已说完");
      if (m.status === "queued") {
        cls = "active queued";
        badge = t("候场中");
      } else if (m.status === "sending") {
        cls = "active";
        badge = t("思考中");
      } else if (m.status === "streaming") {
        cls = "active";
        badge = t("输入中");
      } else if (m.status === "waiting_approval" || m.status === "needs_auth") {
        cls = "warn";
        badge = t("待确认");
      } else if (m.status === "error") {
        const stopped = m.stageLabel === "已手动停止" || Boolean(m.error?.includes("停止"));
        cls = "err";
        badge = stopped ? t("已停止") : t("受阻");
      } else if (m.stageLabel === "已拦截空转") {
        cls = "warn";
        badge = t("已拦截空转");
      }
      return `<span class="group-round-chip ${cls}"><span class="group-round-name">${escapeHtml(name)}</span><span class="group-round-badge">${escapeHtml(badge)}</span></span>`;
    })
    .join("");
  const quickStop = renderGroupStopButtonHtml(group, true);
  if (isMobilePlatform(state.platform)) {
    const activeN = entries.filter((m) => m.status === "sending" || m.status === "streaming" || m.status === "queued").length;
    const warnN = entries.filter((m) => m.status === "waiting_approval" || m.status === "needs_auth" || m.stageLabel === "已拦截空转").length;
    const errN = entries.filter((m) => m.status === "error").length;
    const doneN = entries.length - activeN - warnN - errN;
    const parts = [
      activeN > 0 ? `<span class="group-round-sum active">${escapeHtml(t("{0} 进行中", activeN))}</span>` : "",
      warnN > 0 ? `<span class="group-round-sum warn">${escapeHtml(t("{0} 待确认", warnN))}</span>` : "",
      errN > 0 ? `<span class="group-round-sum err">${escapeHtml(t("{0} 受阻", errN))}</span>` : "",
    ].join("");
    return `
    <div class="group-round-status-bar compact${groupRoundExpanded ? " expanded" : ""}">
      <button class="group-round-toggle" type="button" aria-expanded="${groupRoundExpanded ? "true" : "false"}">
        <span class="group-round-label">${tHtml("本轮")} ${doneN}/${entries.length}</span>
        ${parts}
        <span class="group-round-caret">${groupRoundExpanded ? "▴" : "▾"}</span>
      </button>
      ${quickStop ? `<div class="group-round-ops">${quickStop}</div>` : ""}
      ${groupRoundExpanded ? `<div class="group-round-chips">${chipsHtml}${overflow > 0 ? `<span class="group-round-more">+${overflow}</span>` : ""}</div>` : ""}
    </div>
  `;
  }
  return `
    <div class="group-round-status-bar">
      <span class="group-round-label">${tHtml("本轮状态")}</span>
      <div class="group-round-chips">
        ${chipsHtml}
        ${overflow > 0 ? `<span class="group-round-more">+${overflow}</span>` : ""}
      </div>
      ${quickStop ? `<div class="group-round-ops">${quickStop}</div>` : ""}
    </div>
  `;
}

function renderGroupLiveStatusSlotHtml(state: ManagerSnapshot, group: GroupChatRecord): string {
  return renderGroupTaskSummaryBarHtml(state, group) + renderGroupRoundStatusBarHtml(state, group);
}



function resolveEffectiveActiveGroup(state: ManagerSnapshot): GroupChatRecord | undefined {
  return (
    (state.activeGroupId
      ? state.groupChats.find((g) => g.id === state.activeGroupId)
      : undefined) ?? state.groupChats[0]
  );
}



function render(): void {
  const root = document.querySelector<HTMLElement>("#app");
  if (!root || !snapshot) return;
  if (imeComposing) {
    const ae = document.activeElement;
    const isEditing =
      ae instanceof HTMLInputElement ||
      ae instanceof HTMLTextAreaElement ||
      (ae instanceof HTMLElement && ae.isContentEditable);
    if (isEditing) {
      pendingRenderAfterComposition = true;
      return;
    }
    imeComposing = false;
    pendingRenderAfterComposition = false;
  }
  document.documentElement.dataset.platform = snapshot.platform;
  const sameModal = modal.kind !== "none" && modal.kind === lastRenderedModalKind;
  saveScrollPosition(sameModal);

  const focusedInput = document.activeElement;
  const preservedInputIds = new Set([
    "modal-alias-input",
    "modal-proxy-input",
    "modal-timezone-input",
    "modal-shortcut-input",
    "modal-diag-summary-input",
    "modal-broadcast-prompt",
    "modal-max-warm-input",
    "modal-idle-reclaim-input",
    "modal-sync-interval-input",
    "modal-bridge-port-input",
    "modal-bridge-steps-input",
    "modal-im-name-input",
    "modal-im-whitelist-input",
    "modal-im-wx-url-input",
    "modal-im-qq-appid-input",
    "modal-im-qq-secret-input",
    "modal-group-name-input",
    "modal-group-context-input",
    "modal-skill-name-input",
    "modal-skill-desc-input",
    "modal-skill-content-input",
    "modal-tpl-name-input",
    "modal-tpl-desc-input",
    "drawer-task-title-input",
    "drawer-task-step-input",
    "drawer-task-deliv-input",
    "modal-adapters-json-input",
    "note-title-input",
    "note-tags-input",
    "note-content-input",
    "note-picker-search-input",
    "notes-mobile-search-input",
    "ext-agent-name-input",
    "ext-agent-url-input",
    "ext-agent-key-input",
    "ext-agent-model-input",
    "ext-agent-cmd-input",
    "ext-agent-args-input",
    "ext-agent-workdir-input",
    "group-chat-input",
    "group-search-input",
    "cue-direct-input",
    "direct-search-input",
    "cue-token-input",
    "gemini-cookie-input",
    "mobile-messages-search",
    "mobile-contact-search",
    "desktop-search-input",
    "fp-split-list-search",
    "custom-site-name",
    "custom-site-short",
    "custom-site-url",
    "custom-site-hosts",
    "tpl-shortcut-input",
    "tpl-title-input",
    "tpl-content-input",
    "pool-name-input",
    "pool-proxies-input",
    "pool-timezone-input",
    "pool-sub-url-input",
    "pool-sub-filter-input",
    "cmd-palette-input",
    "account-username-input",
    "account-password-input",
    "account-password-confirm-input",
    "account-invite-input",
    "account-server-url-input",
    "account-pro-code-input",
    "brain-name-input",
    "brain-url-input",
    "brain-key-input",
    "brain-model-input",
    "cu-max-steps-input",
    "cu-blocklist-input",
    "mcp-local-port",
    "mcp-srv-name",
    "mcp-srv-cmd",
    "mcp-srv-args",
    "mcp-srv-url",
    "mcp-srv-token",
    "gw-port-input",
    "gw-pool-name-input",
    "gw-pool-alias-input",
    "sync-relay-url",
    "sync-lan-share-pass",
    "sync-lan-pull-addr",
    "sync-lan-pull-pass",
    "sync-cloud-cfg-input",
    "sync-webdav-url",
    "sync-webdav-user",
    "sync-webdav-pass",
    "sync-webdav-filename",
    "sync-webdav-sync-pass",
    "sync-sh-pass",
    "sync-sh-invite",
    "sync-sh-e2ee-pass",
    "sync-file-export-pass",
    "sync-file-import-json",
    "sync-file-import-pass",
    ...collectExtensionPreservedInputIds(),
  ]);
  const accountInputSelection =
    (focusedInput instanceof HTMLInputElement || focusedInput instanceof HTMLTextAreaElement) &&
    (preservedInputIds.has(focusedInput.id) || focusedInput.id.startsWith("group-approval-input-"))
      ? {
          id: focusedInput.id,
          start: focusedInput.selectionStart,
          end: focusedInput.selectionEnd,
          direction: focusedInput.selectionDirection,
        }
      : null;

  const provider = currentProvider(snapshot);
  const isMobile = isMobilePlatform(snapshot.platform);
  const isGroupsView = viewMode === "groups";
  const anyGroupNeedsAuth = snapshot.groupChats.some(groupHasNeedsAuth);
  const unreadTotal = totalUnreadCount();
  const hasAppUpdate = Boolean(updateState.result?.hasUpdate);
  const showMobileGroupStage =
    isMobile &&
    isGroupsView &&
    !mobileGroupListOpen &&
    Boolean(snapshot.activeGroupId && snapshot.groupChats.some((g) => g.id === snapshot!.activeGroupId));

  const preservedVideos = new Map<string, HTMLVideoElement[]>();
  root.querySelectorAll<HTMLVideoElement>("video.group-media-video[data-video-key]").forEach((v) => {
    const vk = v.dataset.videoKey;
    if (!vk || !v.getAttribute("src")) return;
    const queue = preservedVideos.get(vk);
    if (queue) queue.push(v);
    else preservedVideos.set(vk, [v]);
  });

  if (isMobile) {
    syncDesktopNoticeAutoDismiss(snapshot);
    if (showMobileGroupStage) {
      root.innerHTML = `
        <div class="mobile-shell wx-mobile">
          <div class="lg-blobs lg-blobs-mobile" aria-hidden="true">
            <div class="lg-blob lg-blob-1"></div>
            <div class="lg-blob lg-blob-2"></div>
            <div class="lg-blob lg-blob-3"></div>
          </div>
          ${renderGroupRightStage(mainRuntimeContext, snapshot)}
          ${renderDesktopNoticeToast(snapshot)}
          ${renderDownloadToast()}
          ${renderModal(mainRuntimeContext, snapshot, provider)}
        </div>
      `;
    } else {
      const mobileBodyHtml =
        mobileTab === "messages"
          ? renderMobileMessagesTab(mainRuntimeContext, snapshot)
          : mobileTab === "me"
            ? renderMobileMeTab(mainRuntimeContext, snapshot)
            : renderMobileContactsTab(mainRuntimeContext, snapshot);
      root.innerHTML = `
        <div class="mobile-shell mobile-im-shell wx-mobile">
          <div class="lg-blobs lg-blobs-mobile" aria-hidden="true">
            <div class="lg-blob lg-blob-1"></div>
            <div class="lg-blob lg-blob-2"></div>
            <div class="lg-blob lg-blob-3"></div>
          </div>
          <div class="mobile-im-body">${mobileBodyHtml}</div>
          <nav class="mobile-bottom-nav" data-lg-lens-axis="x" aria-label="${tHtml("主导航")}">
            <button class="mobile-nav-item ${mobileTab === "messages" ? "active" : ""}" data-mobile-tab="messages" type="button">
              <span class="mobile-nav-icon">${ICON_CHAT_BUBBLE}${unreadTotal > 0 ? renderUnreadBadgeHtml(unreadTotal, "wx-unread-badge mobile-nav-badge") : anyGroupNeedsAuth ? `<span class="warn-dot" aria-hidden="true"></span>` : ""}</span>
              <span class="mobile-nav-label">${tHtml("消息")}</span>
            </button>
            <button class="mobile-nav-item ${mobileTab === "contacts" ? "active" : ""}" data-mobile-tab="contacts" type="button">
              <span class="mobile-nav-icon">${ICON_CONTACTS}</span>
              <span class="mobile-nav-label">${tHtml("联系人")}</span>
            </button>
            <button class="mobile-nav-item ${mobileTab === "me" ? "active" : ""}" data-mobile-tab="me" type="button">
              <span class="mobile-nav-icon">${ICON_ME}${hasAppUpdate ? `<span class="update-dot" aria-hidden="true"></span>` : ""}</span>
              <span class="mobile-nav-label">${tHtml("我")}</span>
            </button>
          </nav>
          ${renderDesktopNoticeToast(snapshot)}
          ${renderDownloadToast()}
          ${renderModal(mainRuntimeContext, snapshot, provider)}
        </div>
      `;
    }
  } else {
    syncDesktopNoticeAutoDismiss(snapshot);
    const activeExtTab = findDesktopExtensionTab(desktopTab);
    const fullWidthExtStage = Boolean(activeExtTab?.fullWidthStage);
    const splitWorkspaceActive = isDesktopSplitWorkspaceActive();
    const splitLeftVisible = isDesktopSplitLeftVisible();
    const splitRightVisible = isDesktopSplitRightVisible();
    const splitBothVisible = splitLeftVisible && splitRightVisible;
    const socialExtTab = splitWorkspaceActive ? findSplitExtensionTab() : undefined;
    const splitExtCtx = splitWorkspaceActive && socialExtTab?.renderSplitStage
      ? buildDesktopExtensionContext(snapshot)
      : null;
    root.innerHTML = `
      <div class="desktop-shell wx-desktop ${snapshot.platform === "windows" ? "is-windows" : snapshot.platform === "macos" ? "is-macos" : ""}">
        <div class="lg-blobs" aria-hidden="true">
          <div class="lg-blob lg-blob-1"></div>
          <div class="lg-blob lg-blob-2"></div>
          <div class="lg-blob lg-blob-3"></div>
        </div>
        <div class="wx-top-edge-drag" data-wx-drag="1" aria-hidden="true"></div>
        ${renderDesktopTopCapsuleBar(snapshot)}
        <div class="wx-workspace-body">
          ${splitLeftVisible ? renderDesktopLeftRail(snapshot) : ""}
          ${
            splitLeftVisible
              ? `<div class="wx-seam-toggle-slot is-left">
                  ${
                    fullWidthExtStage
                      ? ""
                      : `<button class="wx-seam-toggle-btn is-left ${desktopSidebarLayout.listVisible ? "active" : ""}" data-toggle-desktop-pane="list" title="${desktopSidebarLayout.listVisible ? tHtml("收起左侧列表") : tHtml("展开左侧列表")}" aria-label="${desktopSidebarLayout.listVisible ? tHtml("收起左侧列表") : tHtml("展开左侧列表")}" aria-expanded="${desktopSidebarLayout.listVisible ? "true" : "false"}" type="button">
                           <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 6 15 12 9 18"/></svg>
                         </button>`
                  }
                </div>`
              : ""
          }
          ${!fullWidthExtStage && splitLeftVisible ? renderDesktopMiddleColumn(snapshot, provider) : ""}
          ${splitLeftVisible ? renderDesktopStageArea(mainRuntimeContext, snapshot, provider, isGroupsView) : ""}
          ${
            splitWorkspaceActive && splitRightVisible && socialExtTab?.renderSplitStage && splitExtCtx
              ? (() => {
                  const { effectiveListVisible, minPaneW, splitWidth: effectiveSplitW } = computeDesktopSplitLayout();
                  const rightStageHtml = splitBothVisible
                    ? `
                      <div id="wx-split-resizer" class="wx-split-resizer" title="${tHtml("拖动调整分屏宽度")}"></div>
                      <section class="wx-split-social-pane" style="width:${effectiveSplitW}px;min-width:${minPaneW}px;flex:0 0 ${effectiveSplitW}px;">
                        ${socialExtTab.renderSplitStage(splitExtCtx)}
                      </section>
                      ${renderDesktopSplitSocialListCol(socialExtTab, splitExtCtx)}
                    `
                    : `
                      <section class="wx-split-social-pane is-expanded" style="flex:1 1 0%;width:auto;min-width:0;">
                        ${socialExtTab.renderSplitStage(splitExtCtx)}
                      </section>
                      ${renderDesktopSplitSocialListCol(socialExtTab, splitExtCtx)}
                    `;
                  const rightSeamBtn = `<button id="fp-split-seam-list-toggle-btn" class="wx-seam-toggle-btn is-right ${effectiveListVisible ? "active" : ""}" data-toggle-split-social-list="1" title="${effectiveListVisible ? tHtml("收起社交账号列表") : tHtml("展开社交账号列表")}" aria-label="${effectiveListVisible ? tHtml("收起社交账号列表") : tHtml("展开社交账号列表")}" aria-expanded="${effectiveListVisible ? "true" : "false"}" type="button">
                         <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 6 9 12 15 18"/></svg>
                       </button>`;
                  return `
                    ${rightStageHtml}
                    <div class="wx-seam-toggle-slot is-right">
                      ${rightSeamBtn}
                    </div>
                    ${renderDesktopSplitRightRail(snapshot, socialExtTab, splitExtCtx)}
                  `;
                })()
              : ""
          }
        </div>
        ${renderDesktopControlFloatingBar()}
        ${renderDesktopNoticeToast(snapshot)}
        ${renderDownloadToast()}
        ${renderModal(mainRuntimeContext, snapshot, provider)}
      </div>
    `;
    applyDesktopSidebarDom(false);
    syncDesktopLeftPaneWidthToBackend(false);
  }

  bindEvents(mainRuntimeContext, snapshot, provider);
  if (!isMobilePlatform(snapshot.platform)) {
    if (!isLiquidPerfMode()) ensureGooFilter();
    attachLiquidLens(
      document.querySelector<HTMLElement>(".wx-left-rail .wx-rail-nav"),
      "rail-ai",
      {
        axis: "y",
        goo: true,
        itemSelector: ".wx-rail-btn",
        activeSelector: ".wx-rail-btn.active",
        iconSelector: ".wx-rail-icon",
        onSelect: (el) => el.click(),
      }
    );
    attachLiquidLens(
      document.querySelector<HTMLElement>(".wx-split-right-rail .wx-rail-nav"),
      "rail-social-split",
      {
        axis: "y",
        goo: true,
        itemSelector: ".wx-rail-btn",
        activeSelector: ".wx-rail-btn.active",
        iconSelector: ".wx-rail-icon",
        onSelect: (el) => el.click(),
      }
    );
    attachLiquidLens(
      document.querySelector<HTMLElement>(".glass-seg-pill[data-lg-lens='theme-seg']"),
      "theme-seg",
      {
        axis: "x",
        goo: false,
        itemSelector: ".glass-seg-btn",
        activeSelector: ".glass-seg-btn.active",
        onSelect: (el) => el.click(),
      }
    );
    attachLiquidLens(document.querySelector<HTMLElement>(".settings-nav-col"), "settings-nav", {
      axis: "y",
      goo: false,
      itemSelector: ".settings-nav-item",
      activeSelector: ".settings-nav-item.active",
      iconSelector: ".settings-nav-dot",
      onSelect: (el) => el.click(),
    });
    if (shouldAnimateModal && modal.kind !== "none") {
      const cardEl = document.querySelector<HTMLElement>(".wx-desktop > .inline-modal .modal-card");
      animateModalMorphOpen(cardEl, lastModalTriggerRect);
    }
  } else {
    attachLiquidLens(
      document.querySelector<HTMLElement>(".mobile-bottom-nav"),
      "mobile-bottom-nav",
      {
        axis: "x",
        goo: false,
        itemSelector: ".mobile-nav-item",
        activeSelector: ".mobile-nav-item.active",
        iconSelector: ".mobile-nav-icon",
        onSelect: (el) => el.click(),
      }
    );
    attachLiquidLens(
      document.querySelector<HTMLElement>(".wx-chat-filter-bar.is-mobile"),
      "mobile-filter-pills",
      {
        axis: "x",
        goo: false,
        magnify: false,
        itemSelector: ".wx-chat-filter-pill",
        activeSelector: ".wx-chat-filter-pill.active",
        onSelect: (el) => el.click(),
      }
    );
  }
  if (preservedVideos.size > 0) {
    root.querySelectorAll<HTMLVideoElement>("video.group-media-video[data-video-key]").forEach((newVideo) => {
      const vk = newVideo.dataset.videoKey;
      if (!vk) return;
      const queue = preservedVideos.get(vk);
      const oldVideo = queue?.shift();
      if (!oldVideo) return;
      if (newVideo.style.width) oldVideo.style.width = newVideo.style.width;
      if (newVideo.style.height) oldVideo.style.height = newVideo.style.height;
      newVideo.replaceWith(oldVideo);
    });
  }
  hydrateCachedMediaElements();
  if (accountInputSelection) {
    const input = document.getElementById(accountInputSelection.id) as
      | HTMLInputElement
      | HTMLTextAreaElement
      | null;
    input?.focus({ preventScroll: true });
    if (
      input &&
      (input instanceof HTMLTextAreaElement ||
        (input instanceof HTMLInputElement && input.type !== "number"))
    ) {
      try {
        input.setSelectionRange(
          accountInputSelection.start,
          accountInputSelection.end,
          accountInputSelection.direction ?? undefined
        );
      } catch {}
    }
  }
  restoreScrollPosition();
  lastRenderedModalKind = modal.kind;
  shouldAnimateModal = false;
  if (
    activeQuotaHoverKey &&
    snapshot &&
    !isMobilePlatform(snapshot.platform) &&
    modal.kind === "none"
  ) {
    const colonIdx = activeQuotaHoverKey.indexOf(":");
    const hoverPid = colonIdx > 0 ? activeQuotaHoverKey.slice(0, colonIdx) : "";
    const hoverUuid = colonIdx > 0 ? activeQuotaHoverKey.slice(colonIdx + 1) : "";
    const hoveredStrip = Array.from(
      document.querySelectorAll<HTMLElement>("[data-quota-hover-provider][data-quota-hover-uuid]")
    ).find(
      (el) => el.dataset.quotaHoverProvider === hoverPid && el.dataset.quotaHoverUuid === hoverUuid
    );
    if (hoveredStrip) {
      showQuotaHoverPopover(hoveredStrip, true);
    } else {
      hideQuotaHoverPopover();
    }
  } else if (activeQuotaHoverKey) {
    hideQuotaHoverPopover();
  }
}

let suppressMobileRowClickUntilMs = 0;

function bindGroupLiveStatusEvents(): void {
  const gid = snapshot?.activeGroupId;
  if (!gid) return;
  const activeGroup = snapshot?.groupChats.find((g) => g.id === gid);

  document.querySelector<HTMLButtonElement>("#group-task-summary-toggle")?.addEventListener("click", () => {
    groupTaskSummaryExpanded[gid] = !groupTaskSummaryExpanded[gid];
    if (snapshot && activeGroup) {
      const liveSlot = document.querySelector<HTMLElement>("#group-live-status-slot");
      if (liveSlot) {
        liveSlot.innerHTML = renderGroupLiveStatusSlotHtml(snapshot, activeGroup);
        bindGroupLiveStatusEvents();
        return;
      }
    }
    rerenderPreservingScroll();
  });

  document.querySelector<HTMLButtonElement>("#group-summary-open-drawer-btn")?.addEventListener("click", () => {
    void setDesktopDrawerOpen(!desktopDrawerOpen);
  });

  document.querySelectorAll<HTMLButtonElement>("[data-summary-card-toggle-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const cid = btn.dataset.summaryCardToggleId;
      const nextStatus = btn.dataset.summaryCardNextStatus as GroupTaskCardStatus | undefined;
      if (!cid || !nextStatus) return;
      await callCommand("plugin:pro|update_group_task_card_status", {
        groupId: gid,
        cardId: cid,
        status: nextStatus,
        owner: null,
      });
    });
  });

  document.querySelectorAll<HTMLButtonElement>("#group-stop-relay-btn, [data-stop-group-relay]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (groupStoppingId === gid) return;
      groupStoppingId = gid;
      if (snapshot && activeGroup) {
        const liveSlot = document.querySelector<HTMLElement>("#group-live-status-slot");
        if (liveSlot) liveSlot.innerHTML = renderGroupLiveStatusSlotHtml(snapshot, activeGroup);
        const stopWrap = document.querySelector<HTMLElement>(".wx-toolbar-stop-wrap");
        if (stopWrap) stopWrap.innerHTML = renderGroupStopButtonHtml(activeGroup);
        bindGroupLiveStatusEvents();
      }
      try {
        await callCommand("stop_group_relay", { groupId: gid });
      } finally {
        if (groupStoppingId === gid) {
          groupStoppingId = "";
        }
        rerenderPreservingScroll();
      }
    });
  });
}

function bindGroupMessageRegionEvents(
  state: ManagerSnapshot,
  scopeRoot: ParentNode
): void {
  scopeRoot.querySelectorAll<HTMLElement>("[data-open-ext-agent-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (modal.kind !== "none") return;
      const eid = btn.dataset.openExtAgentId;
      const ext = (state.externalAgents ?? []).find((a) => a.id === eid);
      if (ext) {
        await openExternalAgentsModal(ext);
      }
    });
  });

  scopeRoot.querySelectorAll<HTMLButtonElement>("[data-pin-msg-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const activeGroup = resolveEffectiveActiveGroup(state);
      if (modal.kind !== "none" || !activeGroup) return;
      const msgId = btn.dataset.pinMsgId;
      const msg = activeGroup.messages.find((m) => m.id === msgId);
      if (!msg || !msg.content.trim()) return;
      const prefix =
        msg.role === "user"
          ? t("[用户]")
          : `[${resolveGroupMessageSenderName(state, msg)}]`;
      await callCommand("append_group_shared_context", {
        groupId: activeGroup.id,
        snippet: `${prefix}: ${msg.content.trim()}`,
      });
    });
  });

  scopeRoot.querySelectorAll<HTMLButtonElement>("[data-retry-msg-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const effectiveGroupId = resolveEffectiveActiveGroup(state)?.id ?? null;
      if (modal.kind !== "none" || !effectiveGroupId) return;
      const msgId = btn.dataset.retryMsgId;
      if (!msgId) return;
      delete groupApprovalInputDrafts[msgId];
      await callCommand("retry_group_message", {
        groupId: effectiveGroupId,
        msgId,
        resumeCommander: btn.hasAttribute("data-continue-commander"),
        forceRetry: btn.hasAttribute("data-force-retry"),
      });
    });
  });

  const submitGroupApproval = async (msgId: string, decision: string) => {
    const effectiveGroupId = resolveEffectiveActiveGroup(state)?.id ?? null;
    if (!effectiveGroupId || !msgId || !decision) return;
    if (inFlightGroupApprovals.has(msgId)) return;
    inFlightGroupApprovals.add(msgId);
    const inp = scopeRoot.querySelector<HTMLInputElement>(
      `[data-group-approval-input="${CSS.escape(msgId)}"]`
    );
    const inputText = inp ? inp.value : groupApprovalInputDrafts[msgId];
    delete groupApprovalInputDrafts[msgId];
    if (inp) inp.value = "";
    const seqBefore = snapshotEventSeq;
    try {
      const nextSnap = await invoke<ManagerSnapshot>("resolve_group_approval", {
        groupId: effectiveGroupId,
        msgId,
        decision,
        inputText: inputText != null ? inputText : null,
      });
      if (snapshotEventSeq === seqBefore) {
        snapshot = nextSnap;
      }
      rerenderPreservingScroll();
    } catch (err) {
      showInlineNotice(String(err));
    } finally {
      inFlightGroupApprovals.delete(msgId);
    }
  };

  scopeRoot.querySelectorAll<HTMLInputElement>("[data-group-approval-input]").forEach((inp) => {
    const msgId = inp.dataset.groupApprovalInput ?? "";
    if (!msgId) return;
    inp.addEventListener("input", () => {
      groupApprovalInputDrafts[msgId] = inp.value;
    });
    inp.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && !isImeComposingKeyEvent(ev)) {
        ev.preventDefault();
        void submitGroupApproval(msgId, "submit");
      }
    });
  });

  scopeRoot.querySelectorAll<HTMLButtonElement>("[data-group-approve-msg-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const msgId = btn.dataset.groupApproveMsgId ?? "";
      const decision = btn.dataset.groupApproveDecision ?? "";
      if (!msgId || !decision) return;
      void submitGroupApproval(msgId, decision);
    });
  });

  scopeRoot.querySelectorAll<HTMLElement>("[data-media-preview-btn]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (modal.kind !== "none") return;
      const mediaKind = (btn.dataset.mediaKind || "file") as
        | "image"
        | "video"
        | "audio"
        | "document"
        | "file";
      const url = btn.dataset.mediaUrl || "";
      const localPath = btn.dataset.mediaCache || null;
      const mimeType = btn.dataset.mediaMime || null;
      const name = btn.dataset.mediaName || t("附件");
      const textPreview = btn.dataset.mediaPreviewText || null;
      const sizeRaw = btn.dataset.mediaSize ? Number(btn.dataset.mediaSize) : null;
      const isPdf =
        (mimeType || "").toLowerCase().includes("pdf") ||
        name.toLowerCase().endsWith(".pdf");
      const cachedPdf = localPath ? pdfPreviewPagesCache.get(localPath) : url ? pdfPreviewPagesCache.get(url) : undefined;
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
        loadedBlobUrl: localPath ? mediaObjectUrlCache.get(localPath) ?? null : null,
        pdfPages: cachedPdf?.pages ?? null,
        pdfPageCount: cachedPdf?.pageCount ?? null,
        error: null as string | null,
      };
      await setModal(previewModal);
      if (localPath) {
        try {
          const payload = await fetchCachedMediaPayload(localPath);
          const payloadIsPdf = isPdf || (payload.mimeType || "").toLowerCase().includes("pdf");
          if (payloadIsPdf) {
            const rendered = await renderPdfPagesFromBase64(localPath, payload.dataBase64);
            if ((modal as unknown) === previewModal) {
              previewModal.loading = false;
              previewModal.loadedText = payload.textContent ?? previewModal.textPreview ?? null;
              previewModal.pdfPages = rendered.pages;
              previewModal.pdfPageCount = rendered.pageCount;
              if (!previewModal.mimeType) previewModal.mimeType = payload.mimeType;
              render();
            }
          } else {
            const blobUrl = await getOrCreateMediaBlobUrl(localPath);
            if ((modal as unknown) === previewModal) {
              previewModal.loading = false;
              previewModal.loadedText = payload.textContent ?? previewModal.textPreview ?? null;
              previewModal.loadedBlobUrl = blobUrl;
              if (!previewModal.mimeType) previewModal.mimeType = payload.mimeType;
              render();
            }
          }
        } catch (err) {
          if ((modal as unknown) === previewModal) {
            previewModal.loading = false;
            previewModal.error = String(err);
            render();
          }
        }
      } else if (isPdf && url) {
        try {
          const rendered = await renderPdfPagesFromUrl(url);
          if ((modal as unknown) === previewModal) {
            previewModal.loading = false;
            previewModal.pdfPages = rendered.pages;
            previewModal.pdfPageCount = rendered.pageCount;
            render();
          }
        } catch (err) {
          if ((modal as unknown) === previewModal) {
            previewModal.loading = false;
            previewModal.error = String(err);
            render();
          }
        }
      }
    });
  });

  scopeRoot.querySelectorAll<HTMLElement>("[data-media-save-cache]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const cacheFile = btn.dataset.mediaSaveCache;
      const suggestedName = btn.dataset.mediaSaveName || null;
      if (!cacheFile) return;
      try {
        const savedPath = await invoke<string>("save_cached_media_to_downloads", {
          cacheFile,
          suggestedName,
        });
        showInlineNotice(t("已保存：{0}", savedPath));
      } catch (err) {
        showInlineNotice(String(err));
      }
    });
  });

  scopeRoot.querySelectorAll<HTMLButtonElement>("[data-media-save-url]").forEach((btn) => {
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
      btn.textContent = t("保存中…");
      try {
        const savedPath = await invoke<string>("save_media_url_to_downloads", {
          url,
          suggestedName,
          mimeType,
          providerId,
          accountUuid,
        });
        showInlineNotice(t("已保存：{0}", savedPath));
      } catch (err) {
        showInlineNotice(String(err));
      } finally {
        btn.disabled = false;
        if (prevText !== null) btn.textContent = prevText;
      }
    });
  });

  scopeRoot.querySelectorAll<HTMLButtonElement>("[data-sync-msg-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const effectiveGroupId = resolveEffectiveActiveGroup(state)?.id ?? null;
      if (modal.kind !== "none" || !effectiveGroupId || busy) return;
      const msgId = btn.dataset.syncMsgId;
      if (!msgId || syncingMsgIds.has(msgId)) return;
      syncingMsgIds.add(msgId);
      rerenderPreservingScroll();
      try {
        await callCommand("sync_group_message_reply", {
          groupId: effectiveGroupId,
          msgId,
        });
      } finally {
        syncingMsgIds.delete(msgId);
        rerenderPreservingScroll();
      }
    });
  });

  scopeRoot.querySelectorAll<HTMLButtonElement>("[data-resend-group-msg-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const activeGroup = resolveEffectiveActiveGroup(state);
      const gid = activeGroup?.id ?? null;
      if (!gid || !activeGroup || groupSending) return;
      const mid = btn.dataset.resendGroupMsgId;
      const msg = activeGroup.messages.find((m) => m.id === mid);
      if (!msg) return;
      groupSending = true;
      forceChatScrollBottomKeys.add(`group:${gid}`);
      render();
      restoreScrollPosition();
      try {
        const uploadAttachments = await rebuildAttachmentsFromMessageMedia(msg.media);
        if (!msg.content.trim() && uploadAttachments.length === 0) return;
        const validTargets = (msg.targets ?? []).filter((t) =>
          activeGroup.members.some((m) => sameAccountKey(m, t))
        );
        const targetMembers =
          validTargets.length > 0 && validTargets.length < activeGroup.members.length
            ? validTargets
            : null;
        await callCommand("send_group_message", {
          groupId: gid,
          content: msg.content,
          targetMembers,
          autoChannels: null,
          attachments: uploadAttachments.length > 0 ? uploadAttachments : undefined,
          replyToId: msg.replyToId ?? null,
        });
      } catch (err) {
        if (snapshot) snapshot.notice = String(err);
      } finally {
        groupSending = false;
        render();
        restoreScrollPosition();
      }
    });
  });

  scopeRoot.querySelectorAll<HTMLButtonElement>("[data-quote-group-msg-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const effectiveGroupId = resolveEffectiveActiveGroup(state)?.id ?? null;
      if (modal.kind !== "none" || !effectiveGroupId) return;
      const mid = btn.dataset.quoteGroupMsgId ?? "";
      if (!mid) return;
      groupReplyToMsgId[effectiveGroupId] = mid;
      rerenderPreservingScroll();
      const input = document.querySelector<HTMLTextAreaElement>("#group-chat-input");
      if (input) {
        input.focus();
      }
    });
  });

  scopeRoot.querySelectorAll<HTMLButtonElement>("[data-copy-group-msg-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mid = btn.dataset.copyGroupMsgId;
      const activeGroup = resolveEffectiveActiveGroup(state);
      const msg = activeGroup?.messages.find((m) => m.id === mid);
      if (msg?.content) {
        void copyTextWithFlash(formatMessageTextForCopy(msg.content), null);
      }
    });
  });

  scopeRoot.querySelectorAll<HTMLButtonElement>("[data-save-note-group-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const mid = btn.dataset.saveNoteGroupId;
      const activeGroup = resolveEffectiveActiveGroup(state);
      const msg = activeGroup?.messages.find((m) => m.id === mid);
      if (!activeGroup || !msg?.content?.trim()) return;
      const senderName =
        msg.role === "user" ? t("我") : resolveGroupMessageSenderName(state, msg);
      const cleanContent = formatMessageTextForCopy(msg.content);
      if (!cleanContent) return;
      const firstLine = cleanContent
        .split(/\r?\n/)[0]
        .replace(/^#+\s*/, "")
        .slice(0, 36);
      const saved = await callCommand("upsert_note", {
        id: null,
        title: firstLine || `${activeGroup.name} · ${senderName}`,
        content: cleanContent,
        tags: [activeGroup.name],
        pinned: false,
        sourceLabel: `${activeGroup.name} · ${senderName}`,
      });
      if (saved && snapshot) {
        snapshot.notice = t("已收藏到笔记本");
        rerenderPreservingScroll();
      }
    });
  });

  scopeRoot.querySelectorAll<HTMLButtonElement>(".md-copy-code-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const codeEl = btn.closest(".md-code-block")?.querySelector("code");
      if (codeEl?.textContent) {
        void copyTextWithFlash(codeEl.textContent, btn);
      }
    });
  });

  scopeRoot.querySelectorAll<HTMLElement>("[data-jump-provider]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (modal.kind !== "none") return;
      const pid = btn.dataset.jumpProvider;
      const rawUuid = btn.dataset.jumpUuid;
      if (!pid || !rawUuid) return;
      const uuid = pid === "cue" ? parseCueRoleUuid(rawUuid).baseUuid : rawUuid;
      viewMode = "provider";
      const alreadyWarm = state.warmAccounts.some(
        (k) => k.providerId === pid && k.uuid === uuid
      );
      const ok = await callCommand(
        "switch_account",
        { providerId: pid, uuid },
        alreadyWarm ? null : { providerId: pid, uuid }
      );
      if (ok && isMobilePlatform(state.platform)) {
        const refreshed = snapshot?.accounts.find(
          (a) => a.providerId === pid && a.uuid === uuid
        );
        if (usesNativeDirectStage(refreshed)) {
          await setModal({ kind: "cue-auth", providerId: pid as ProviderId, uuid });
        }
      }
    });
  });

  scopeRoot.querySelectorAll<HTMLButtonElement>("[data-ai-note-open]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nid = btn.dataset.aiNoteOpen;
      if (!nid) return;
      const note = (state.notes ?? []).find((n) => n.id === nid);
      if (!note) {
        if (snapshot) {
          snapshot.notice = t("该笔记已被移除");
          rerenderPreservingScroll();
        }
        return;
      }
      void setModal({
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

  scopeRoot.querySelectorAll<HTMLButtonElement>("[data-ai-note-approve], [data-ai-note-reject]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const approve = Boolean(btn.dataset.aiNoteApprove);
      const actionId = btn.dataset.aiNoteApprove || btn.dataset.aiNoteReject;
      const scope = btn.dataset.aiNoteScope;
      const targetId = btn.dataset.aiNoteTarget;
      const msgId = btn.dataset.aiNoteMsg;
      if (!actionId || !scope || !targetId || !msgId) return;
      try {
        snapshot = await invoke<ManagerSnapshot>("resolve_ai_note_action", {
          scope,
          targetId,
          msgId,
          actionId,
          approve,
        });
        rerenderPreservingScroll();
      } catch (err) {
        if (snapshot) {
          snapshot.notice = String(err);
          rerenderPreservingScroll();
        }
      }
    });
  });

  scopeRoot.querySelectorAll<HTMLButtonElement>("[data-ai-note-undo]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const actionId = btn.dataset.aiNoteUndo;
      const scope = btn.dataset.aiNoteScope;
      const targetId = btn.dataset.aiNoteTarget;
      const msgId = btn.dataset.aiNoteMsg;
      if (!actionId || !scope || !targetId || !msgId) return;
      try {
        snapshot = await invoke<ManagerSnapshot>("undo_ai_note_action", {
          scope,
          targetId,
          msgId,
          actionId,
        });
        snapshot.notice = t("已撤销 AI 笔记修改");
        rerenderPreservingScroll();
      } catch (err) {
        if (snapshot) {
          snapshot.notice = String(err);
          rerenderPreservingScroll();
        }
      }
    });
  });
}



function groupModalVisualSignature(s: ManagerSnapshot): string {
  return JSON.stringify({
    selectedProviderId: s.selectedProviderId,
    activeGroupId: s.activeGroupId,
    notice: s.notice,
    conflicts: s.conflicts,
    providers: s.providers.map((p) => [p.id, p.enabled, p.shortName]),
    accounts: s.accounts.map((a) => [
      a.providerId,
      a.uuid,
      a.alias,
      a.authState,
      a.avatarUrl,
      a.cookieExpiresAtMs,
      a.cookieSessionOnly,
    ]),
    accountErrors: s.accountErrors,
    externalAgents: (s.externalAgents ?? []).map((e) => [
      e.id,
      e.kind,
      e.name,
      e.model,
      e.command,
    ]),
    groupChats: s.groupChats.map((g) => [
      g.id,
      g.name,
      g.members.length,
      g.messages.length,
      g.messages.slice(-5).map((m) => [m.id, m.status, m.content.length, m.media?.length ?? 0]),
    ]),
  });
}

function accountModalVisualSignature(s: ManagerSnapshot): string {
  const acct = s.cloudAccount;
  return JSON.stringify({
    officialServerUrl: s.officialServerUrl ?? "",
    cloudAccount: acct
      ? [
          acct.loggedIn,
          acct.username,
          acct.isOfficial,
          acct.serverUrl,
          acct.planExpiresAtMs,
          acct.maxDevices,
        ]
      : null,
  });
}

function brainModalVisualSignature(s: ManagerSnapshot): string {
  return JSON.stringify({
    accounts: s.accounts.map((a) => [a.providerId, a.uuid, a.alias, a.authState]),
    externalAgents: (s.externalAgents ?? []).map((e) => [
      e.id,
      e.name,
      e.kind,
      e.model,
      e.hostDeviceId ?? "",
    ]),
    mcpServers: (s.settings.mcpServers ?? []).map((m) => [m.id, m.name, m.enabled, m.transport]),
    remoteControlSyncAllowed: Boolean(s.remoteControlSyncAllowed),
  });
}

function syncModalVisualSignature(s: ManagerSnapshot): string {
  const wd = s.settings.webdav;
  const acct = s.cloudAccount;
  const sh = s.selfHostedSyncStatus;
  return JSON.stringify({
    accountsCount: s.accounts.length,
    cloudAccount: acct
      ? [acct.loggedIn, acct.username, acct.isOfficial, acct.serverUrl, acct.planExpiresAtMs]
      : null,
    webdav: wd
      ? [
          wd.provider,
          wd.url,
          wd.username,
          wd.autoSyncEnabled,
          wd.lastSyncAtMs,
          wd.lastSyncStatus,
        ]
      : null,
    selfHosted: sh
      ? [sh.connected, sh.connecting, sh.latestSeq, sh.lastError]
      : null,
  });
}

function externalAgentsModalVisualSignature(s: ManagerSnapshot): string {
  return JSON.stringify(
    (s.externalAgents ?? []).map((e) => [e.id, e.kind, e.name, e.baseUrl, e.model, e.command, e.hostDeviceId ?? ""])
  );
}

const INPUT_FORM_MODAL_KINDS: ReadonlySet<ModalMode["kind"]> = new Set([
  "add",
  "rename",
  "settings",
  "custom-provider",
  "prompt-templates",
  "proxy-pool",
  "group-knowledge",
  "note-editor",
]);

function patchSyncModalStatusInPlace(nextSnap: ManagerSnapshot): boolean {
  if (modal.kind !== "sync" || !snapshot) return false;
  const card = document.querySelector<HTMLElement>("[data-sync-status-card]");
  if (!card) return false;
  const prevWd = snapshot.settings.webdav;
  const nextWd = nextSnap.settings.webdav;
  const prevAcct = snapshot.cloudAccount;
  const nextAcct = nextSnap.cloudAccount;
  const coreSame =
    snapshot.accounts.length === nextSnap.accounts.length &&
    Boolean(prevAcct?.loggedIn) === Boolean(nextAcct?.loggedIn) &&
    (prevAcct?.username ?? "") === (nextAcct?.username ?? "") &&
    Boolean(prevAcct?.isOfficial) === Boolean(nextAcct?.isOfficial) &&
    (prevWd?.provider ?? "") === (nextWd?.provider ?? "") &&
    Boolean(prevWd?.autoSyncEnabled) === Boolean(nextWd?.autoSyncEnabled) &&
    Boolean(prevWd?.authToken) === Boolean(nextWd?.authToken);
  if (!coreSame) return false;

  const mode = card.dataset.syncStatusCard;
  const shStatus = nextSnap.selfHostedSyncStatus;
  const syncActive = mode === "official" ? Boolean(nextWd?.autoSyncEnabled) : true;
  const badgeClass = !syncActive
    ? "offline"
    : shStatus?.connected
      ? "online"
      : shStatus?.connecting
        ? "connecting"
        : "offline";
  const badgeLabel = !syncActive
    ? t("未开启")
    : shStatus?.connected
      ? t("已实时连接")
      : shStatus?.connecting
        ? t("连接中...")
        : t("未实时连接");
  const seqVal = shStatus?.latestSeq ?? nextWd?.syncEventsCursor ?? 0;

  const badgeEl = card.querySelector<HTMLElement>("[data-sync-badge]");
  if (badgeEl) {
    badgeEl.className = `self-hosted-badge ${badgeClass}`;
    badgeEl.textContent = `${badgeLabel}${syncActive ? ` · seq #${seqVal}` : ""}`;
  }
  const errEl = card.querySelector<HTMLElement>("[data-sync-err]");
  if (errEl) {
    const errText = shStatus?.lastError ? tBackend(shStatus.lastError) : "";
    errEl.textContent = errText;
    errEl.style.display = errText ? "" : "none";
  }
  const lastEl = card.querySelector<HTMLElement>("[data-sync-last]");
  if (lastEl) {
    const statusText = nextWd?.lastSyncStatus ? tBackend(nextWd.lastSyncStatus) : "";
    lastEl.textContent = statusText
      ? t(
          "最近同步：{0}{1}",
          statusText,
          nextWd?.lastSyncAtMs ? ` (${formatLocalDateTime(nextWd.lastSyncAtMs)})` : ""
        )
      : "";
    lastEl.style.display = statusText ? "" : "none";
  }
  return true;
}

function shouldDeferStateChangedWhileModalOpen(
  prevSnapshot: ManagerSnapshot | null,
  nextSnapshot: ManagerSnapshot
): boolean {
  if (suppressStateChangedRenderDuringSetModal) return true;
  if (modal.kind === "none") return false;
  if (
    modal.kind === "group" &&
    !modal.saving &&
    prevSnapshot &&
    groupModalVisualSignature(prevSnapshot) === groupModalVisualSignature(nextSnapshot)
  ) {
    return true;
  }
  if (
    modal.kind === "account" &&
    !modal.busy &&
    !modal.proBusy &&
    !modal.devicesBusy &&
    prevSnapshot &&
    accountModalVisualSignature(prevSnapshot) === accountModalVisualSignature(nextSnapshot)
  ) {
    return true;
  }
  if (
    modal.kind === "brain" &&
    !modal.saving &&
    prevSnapshot &&
    brainModalVisualSignature(prevSnapshot) === brainModalVisualSignature(nextSnapshot)
  ) {
    return true;
  }
  if (modal.kind === "sync") {
    const ae = document.activeElement;
    const focusedInsideModal = Boolean(
      ae &&
        (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.tagName === "SELECT") &&
        ae.closest(".inline-modal")
    );
    if (focusedInsideModal) return true;
    if (prevSnapshot && syncModalVisualSignature(prevSnapshot) === syncModalVisualSignature(nextSnapshot)) {
      return true;
    }
    if (patchSyncModalStatusInPlace(nextSnapshot)) {
      return true;
    }
    return false;
  }
  if (modal.kind === "external-agents") {
    const ae = document.activeElement;
    const focusedInsideModal = Boolean(
      ae &&
        (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.tagName === "SELECT") &&
        ae.closest(".inline-modal")
    );
    if (focusedInsideModal) return true;
    if (
      prevSnapshot &&
      externalAgentsModalVisualSignature(prevSnapshot) === externalAgentsModalVisualSignature(nextSnapshot)
    ) {
      return true;
    }
    return false;
  }
  if (INPUT_FORM_MODAL_KINDS.has(modal.kind)) {
    const ae = document.activeElement;
    const focusedInsideModal = Boolean(
      ae &&
        (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.tagName === "SELECT") &&
        ae.closest(".inline-modal")
    );
    const mobileIdleSheet = isMobilePlatform(nextSnapshot.platform) && !isModalCloseBlocked(modal);
    if (focusedInsideModal || mobileIdleSheet) {
      return true;
    }
  }
  return false;
}

function withBootTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error(`${label} timed out after ${ms}ms`));
    }, ms);
    promise.then(
      (val) => {
        window.clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function renderFatalBootstrapError(error: unknown): void {
  (window as unknown as { __maamAppMounted?: boolean }).__maamAppMounted = true;
  const root = document.getElementById("app");
  const errText = String(error);
  logClientDiagnostic("ERROR", "bootstrap", errText);
  if (!root) return;
  root.innerHTML = `
    <div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box;">
      <div style="max-width:520px;width:100%;background:var(--wx-panel-bg,#fff);border:1px solid var(--wx-border,rgba(0,0,0,0.12));border-radius:14px;padding:22px 24px;box-shadow:0 12px 32px rgba(0,0,0,0.08);">
        <div style="font-size:16px;font-weight:700;margin-bottom:8px;">${tHtml("本地账号数据加载失败")}</div>
        <div style="font-size:12.5px;color:var(--wx-text-sub,#666);line-height:1.55;margin-bottom:12px;">
          ${tHtml("为防止数据被覆盖，应用已停止写入并保留原有 accounts.db / accounts.json.bak 文件。请确认没有其他进程占用或检查磁盘权限后重试。")}
        </div>
        <pre style="margin:0 0 14px;padding:10px 12px;border-radius:8px;background:rgba(220,38,38,0.08);color:#b91c1c;font-size:12px;white-space:pre-wrap;word-break:break-word;">${escapeHtml(errText)}</pre>
        <div style="display:flex;gap:8px;justify-content:flex-end;">
          <button id="boot-copy-err-btn" class="btn" type="button">${tHtml("复制错误信息")}</button>
          <button id="boot-retry-btn" class="btn primary" type="button">${tHtml("重试加载")}</button>
        </div>
      </div>
    </div>
  `;
  document.getElementById("boot-retry-btn")?.addEventListener("click", () => {
    window.location.reload();
  });
  document.getElementById("boot-copy-err-btn")?.addEventListener("click", () => {
    void navigator.clipboard?.writeText(errText);
  });
}

async function bootstrap(): Promise<void> {
  try {
  document.addEventListener(
    "compositionstart",
    () => {
      imeComposing = true;
    },
    true
  );
  const finishComposition = (): void => {
    if (!imeComposing) return;
    imeComposing = false;
    lastCompositionEndMs = Date.now();
    if (pendingRenderAfterComposition) {
      pendingRenderAfterComposition = false;
      queueMicrotask(() => render());
    }
  };
  document.addEventListener("compositionend", finishComposition, true);
  document.addEventListener("focusout", finishComposition, true);
  document.addEventListener(
    "keydown",
    (ev) => {
      if (imeComposing && !ev.isComposing && ev.keyCode !== 229 && ev.key !== "Process") {
        finishComposition();
      }
    },
    true
  );
  let lastManagerFocusReqMs = 0;
  const ensureDesktopManagerInputFocus = (ev: Event): void => {
    if (snapshot && isMobilePlatform(snapshot.platform)) return;
    if (document.hasFocus()) return;
    const target = ev.target;
    if (!(target instanceof HTMLElement)) return;
    const editable =
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target.isContentEditable
        ? target
        : target.closest<HTMLElement>("input, textarea, [contenteditable]");
    if (!editable) return;
    const now = Date.now();
    if (now - lastManagerFocusReqMs < 200) return;
    lastManagerFocusReqMs = now;
    void invoke<void>("focus_manager_webview")
      .then(() => {
        if (editable.isConnected && document.hasFocus() && document.activeElement !== editable) {
          editable.focus({ preventScroll: true });
        }
      })
      .catch(() => {});
  };
  document.addEventListener("pointerdown", ensureDesktopManagerInputFocus, true);
  window.addEventListener("dragover", (ev) => {
    if (hasTransferFiles(ev.dataTransfer)) {
      ev.preventDefault();
    }
  });
  window.addEventListener("drop", (ev) => {
    if (hasTransferFiles(ev.dataTransfer)) {
      ev.preventDefault();
    }
  });
  document.addEventListener("paste", (ev) => {
    if (!activeComposerPasteHandler || modal.kind !== "none" || hasActiveExtensionModal()) return;
    const target = ev.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.isContentEditable)
    ) {
      return;
    }
    activeComposerPasteHandler(ev);
  });

  const STREAM_RENDER_INTERVAL_MS = 100;
  const streamRenderStates = new Map<string, { timer: number | null; lastPaintMs: number }>();
  const clearPendingStreamRenders = (): void => {
    for (const st of streamRenderStates.values()) {
      if (st.timer !== null) {
        window.clearTimeout(st.timer);
        st.timer = null;
      }
    }
    streamRenderStates.clear();
  };
  const paintStreamMessageNow = (key: string, id: string): void => {
    if (!snapshot) return;
    const group = snapshot.groupChats.find((entry) => `group:${entry.id}` === key);
    const chat = group
      ? undefined
      : snapshot.cueDirectChats?.find(
          (entry) => `direct:${entry.providerId ?? "cue"}:${entry.accountUuid}` === key
        );
    const message =
      (group ?? chat)?.messages.find((entry) => entry.id === id) ??
      chat?.archivedTopics?.flatMap((topic) => topic.messages).find((entry) => entry.id === id);
    if (!message || !["streaming", "queued", "sending"].includes(message.status)) return;
    const container = document.querySelector<HTMLElement>(
      `.group-messages[data-chat-scroll-key="${CSS.escape(key)}"]`
    );
    if (!container) return;
    const body = container.querySelector<HTMLElement>(
      `.group-msg[data-msg-id="${CSS.escape(id)}"] .group-msg-text`
    );
    if (!body || (group ? groupSearchQuery : directSearchQuery)) {
      if (imeComposing) pendingRenderAfterComposition = true;
      else rerenderPreservingScroll();
      return;
    }
    const atBottom = chatScrollStates[key]?.atBottom ?? true;
    body.innerHTML = renderMessageTextWithMentions(
      message.content,
      group ? computeGroupMemberAliasesForRender(snapshot, group) : []
    );
    if (atBottom) setChatScrollTopProgrammatically(container, container.scrollHeight, true);
  };

  await Promise.allSettled([
    withBootTimeout(
      listen<[string, string, string]>("manager-stream-text", ({ payload: [key, id, content] }) => {
    if (!snapshot) return;
    const group = snapshot.groupChats.find((entry) => `group:${entry.id}` === key);
    const chat = group ? undefined : snapshot.cueDirectChats?.find(
      (entry) => `direct:${entry.providerId ?? "cue"}:${entry.accountUuid}` === key
    );
    const message = (group ?? chat)?.messages.find((entry) => entry.id === id)
      ?? chat?.archivedTopics?.flatMap((topic) => topic.messages).find((entry) => entry.id === id);
    if (!message || !["streaming", "queued", "sending"].includes(message.status)) return;
    if (message.status !== "streaming") {
      message.status = "streaming";
    }
    message.content = content;
    const stateKey = `${key}:${id}`;
    const now = Date.now();
    let st = streamRenderStates.get(stateKey);
    if (!st) {
      st = { timer: null, lastPaintMs: 0 };
      streamRenderStates.set(stateKey, st);
    }
    const elapsed = now - st.lastPaintMs;
    if (elapsed >= STREAM_RENDER_INTERVAL_MS) {
      if (st.timer !== null) {
        window.clearTimeout(st.timer);
        st.timer = null;
      }
      st.lastPaintMs = now;
      paintStreamMessageNow(key, id);
    } else if (st.timer === null) {
      st.timer = window.setTimeout(() => {
        const cur = streamRenderStates.get(stateKey);
        if (cur) {
          cur.timer = null;
          cur.lastPaintMs = Date.now();
        }
        paintStreamMessageNow(key, id);
      }, STREAM_RENDER_INTERVAL_MS - elapsed);
    }
      }, { target: "manager" }),
      3000,
      "listen:manager-stream-text"
    ),
    withBootTimeout(
      listen<ManagerSnapshot>("manager-state-changed", (event) => {
    snapshotEventSeq += 1;
    const prevSnapshot = snapshot;
    const nextSnapshot = event.payload;
    if (!isSnapshotNewerOrEqual(nextSnapshot)) {
      return;
    }
    if (imeComposing) {
      const ae = document.activeElement;
      if (!ae || (ae.tagName !== "INPUT" && ae.tagName !== "TEXTAREA")) {
        imeComposing = false;
        pendingRenderAfterComposition = false;
      }
    }
    if (shouldDeferStateChangedWhileModalOpen(prevSnapshot, nextSnapshot)) {
      if (acceptSnapshot(nextSnapshot)) {
        syncViewModeFromSnapshot(snapshot!);
        if (snapshot!.activeAccount || !snapshot!.switchingAccount) {
          optimisticSwitching = null;
        }
      }
      return;
    }
    if (imeComposing) {
      if (acceptSnapshot(nextSnapshot)) {
        syncViewModeFromSnapshot(snapshot!);
        if (snapshot!.activeAccount || !snapshot!.switchingAccount) {
          optimisticSwitching = null;
        }
      }
      pendingRenderAfterComposition = true;
      return;
    }
    clearPendingStreamRenders();
    if (
      modal.kind === "none" &&
      document.activeElement?.id === "group-chat-input" &&
      viewMode === "groups" &&
      prevSnapshot &&
      prevSnapshot.activeGroupId &&
      prevSnapshot.activeGroupId === nextSnapshot.activeGroupId
    ) {
      const prevGroup = prevSnapshot.groupChats.find((g) => g.id === prevSnapshot.activeGroupId);
      const nextGroup = nextSnapshot.groupChats.find((g) => g.id === nextSnapshot.activeGroupId);
      const groupMetaSame =
        prevGroup &&
        nextGroup &&
        prevGroup.name === nextGroup.name &&
        prevGroup.members.length === nextGroup.members.length &&
        (prevGroup.workflowMode ?? "parallel") === (nextGroup.workflowMode ?? "parallel") &&
        (prevGroup.maxRelayHops ?? 2) === (nextGroup.maxRelayHops ?? 2) &&
        (prevGroup.crossMemberContext !== false) === (nextGroup.crossMemberContext !== false);
      const msgContainer = nextGroup
        ? document.querySelector<HTMLElement>(
            `.group-messages[data-chat-scroll-key="group:${CSS.escape(nextGroup.id)}"]`
          )
        : null;
      if (groupMetaSame && nextGroup && msgContainer) {
        saveScrollPosition();
        acceptSnapshot(nextSnapshot);
        syncViewModeFromSnapshot(snapshot!);
        if (snapshot!.activeAccount || !snapshot!.switchingAccount) {
          optimisticSwitching = null;
        }
        const memberAliases = computeGroupMemberAliasesForRender(snapshot!, nextGroup);
        msgContainer.innerHTML = renderGroupMessagesHtml(mainRuntimeContext, snapshot!, nextGroup, memberAliases);
        bindGroupMessageRegionEvents(snapshot!, msgContainer);
        const liveSlot = document.querySelector<HTMLElement>("#group-live-status-slot");
        if (liveSlot) {
          liveSlot.innerHTML = renderGroupLiveStatusSlotHtml(snapshot!, nextGroup);
        }
        const stopWrap = document.querySelector<HTMLElement>(".wx-toolbar-stop-wrap");
        if (stopWrap) {
          stopWrap.innerHTML = renderGroupStopButtonHtml(nextGroup);
        }
        bindGroupLiveStatusEvents();
        bindChatMessageScrollTracking();
        restoreScrollPosition();
        pendingFullRenderAfterBlur = true;
        return;
      }
    }
    if (
      modal.kind === "none" &&
      !hasActiveExtensionModal() &&
      prevSnapshot
    ) {
      const nextCtx = buildDesktopExtensionContext(nextSnapshot);
      if (getDesktopExtensions().some((ext) => ext.patchOnSnapshot?.(prevSnapshot, nextCtx))) {
        acceptSnapshot(nextSnapshot);
        syncAndroidDocumentZoom(clampUiZoomPercent(snapshot!.settings.uiZoomPercent));
        syncViewModeFromSnapshot(snapshot!);
        if (snapshot!.activeAccount || !snapshot!.switchingAccount) {
          optimisticSwitching = null;
        }
        patchDesktopUnreadBadgesInDom(snapshot!);
        return;
      }
    }
    saveScrollPosition();
    acceptSnapshot(nextSnapshot);
    syncAndroidDocumentZoom(clampUiZoomPercent(snapshot!.settings.uiZoomPercent));
    syncViewModeFromSnapshot(snapshot!);
    if (snapshot!.activeAccount || !snapshot!.switchingAccount) {
      optimisticSwitching = null;
    }
    render();
    restoreScrollPosition();
      }),
      3000,
      "listen:manager-state-changed"
    ),
    withBootTimeout(
      listen<DownloadNoticeEvent>("download-event", (event) => {
    downloadToast = event.payload;
    clearDownloadToastTimer();
    rerenderPreservingScroll();
    scheduleDownloadToastDismiss();
      }),
      3000,
      "listen:download-event"
    ),
  ]);

  const navigateNotificationTarget = async (target: NotificationClickTarget) => {
    if (!target) return;
    if (modal.kind !== "none") {
      await setModal({ kind: "none" });
    }
    if (target.kind === "group" && target.groupId) {
      clearUnreadForTarget(unreadKeyForGroup(target.groupId));
      viewMode = "groups";
      if (snapshot && isMobilePlatform(snapshot.platform)) {
        mobileTab = "messages";
        mobileGroupListOpen = false;
      } else {
        changeDesktopTab("chats");
      }
      forceChatScrollBottomKeys.add(`group:${target.groupId}`);
      await callCommand("select_group_chat", { groupId: target.groupId });
      return;
    }
    if ((target.kind === "direct" || target.kind === "alert") && target.providerId && target.accountUuid) {
      const pid = target.providerId as ProviderId;
      clearUnreadForTarget(unreadKeyForAccount(pid, target.accountUuid));
      viewMode = "provider";
      directTopicsOpen = false;
      if (snapshot && !isMobilePlatform(snapshot.platform)) {
        changeDesktopTab("chats");
        syncDesktopOverlayActive();
      }
      const ok = await callCommand("switch_account", {
        providerId: pid,
        uuid: target.accountUuid,
      });
      if (ok && snapshot && isMobilePlatform(snapshot.platform)) {
        const refreshed = snapshot.accounts.find(
          (a) => a.providerId === pid && a.uuid === target.accountUuid
        );
        const ext = findDirectExternalAgentById(snapshot, target.accountUuid);
        if (usesNativeDirectStage(refreshed) || ext) {
          await setModal({ kind: "cue-auth", providerId: pid, uuid: target.accountUuid });
        }
      }
    }
  };

  await Promise.allSettled([
    withBootTimeout(
      listen<NotificationClickTarget>("notification-open-target", (event) => {
    void navigateNotificationTarget(event.payload);
      }),
      3000,
      "listen:notification-open-target"
    ),
    withBootTimeout(
      listen<AiReplyNotificationPayload>("ai-reply-notify", (event) => {
    const p = event.payload;
    const isFocused = Boolean(p.windowFocused) || document.hasFocus();
    const viewingSameGroup = Boolean(
      snapshot &&
        p.kind === "group" &&
        p.groupId &&
        viewMode === "groups" &&
        snapshot.activeGroupId === p.groupId &&
        (!isMobilePlatform(snapshot.platform) || !mobileGroupListOpen)
    );
    const viewingSameDirect = Boolean(
      snapshot &&
        p.kind === "direct" &&
        p.providerId &&
        p.accountUuid &&
        viewMode === "provider" &&
        snapshot.activeAccount?.providerId === p.providerId &&
        snapshot.activeAccount?.uuid === p.accountUuid &&
        (!isMobilePlatform(snapshot.platform) || modal.kind === "cue-auth")
    );
    const extNotifyTarget: ExtensionUnreadTarget | null =
      p.kind === "group" && p.groupId
        ? { kind: "group", groupId: p.groupId }
        : p.kind === "direct" && p.providerId && p.accountUuid
          ? { kind: "account", providerId: p.providerId, uuid: p.accountUuid }
          : null;
    const viewingInFocusedExtPane = Boolean(
      snapshot &&
        !isMobilePlatform(snapshot.platform) &&
        extNotifyTarget &&
        getDesktopExtensions().some((ext) => ext.isSourceFocused?.(extNotifyTarget))
    );
    if (p.kind !== "test") {
      const shouldAddUnread =
        isFocused && viewingInFocusedExtPane
          ? false
          : p.kind === "group"
            ? !(isFocused && viewingSameGroup)
            : p.kind === "direct"
              ? !(isFocused && viewingSameDirect)
              : false;
      if (shouldAddUnread) {
        const useInPlaceExtUnread = Boolean(
          snapshot &&
            !isMobilePlatform(snapshot.platform) &&
            findDesktopExtensionTab(desktopTab)?.fullWidthStage
        );
        if (p.kind === "group" && p.groupId) {
          incrementUnreadForTarget(unreadKeyForGroup(p.groupId));
          if (useInPlaceExtUnread && snapshot) {
            patchDesktopUnreadBadgesInDom(snapshot);
            const extCtx = buildDesktopExtensionContext(snapshot);
            getDesktopExtensions().forEach((ext) => ext.refreshUnreadIndicators?.(extCtx));
          } else {
            rerenderPreservingScroll();
          }
        } else if (p.kind === "direct" && p.providerId && p.accountUuid) {
          incrementUnreadForTarget(unreadKeyForAccount(p.providerId, p.accountUuid));
          if (useInPlaceExtUnread && snapshot) {
            patchDesktopUnreadBadgesInDom(snapshot);
            const extCtx = buildDesktopExtensionContext(snapshot);
            getDesktopExtensions().forEach((ext) => ext.refreshUnreadIndicators?.(extCtx));
          } else {
            rerenderPreservingScroll();
          }
        }
      }
    }
    if (p.kind !== "test" && p.onlyWhenBackground && isFocused && (viewingSameGroup || viewingSameDirect || viewingInFocusedExtPane)) {
      return;
    }
    if (p.playSound) {
      playReplyNotificationSound(p.kind === "test");
    }
      }),
      3000,
      "listen:ai-reply-notify"
    ),
    withBootTimeout(
      listen<DesktopControlProgressPayload>("desktop-control-progress", (event) => {
    const evt = event.payload;
    desktopControlProgress = evt.active ? evt : null;
    const existing = document.querySelector<HTMLElement>("#desktop-control-bar");
    if (evt.active) {
      if (existing) {
        const textEl = existing.querySelector<HTMLElement>(".desktop-control-text");
        if (textEl) {
          const label = formatDesktopControlLabel(evt);
          textEl.textContent = label;
          textEl.title = label;
        }
      } else {
        rerenderPreservingScroll();
      }
    } else if (existing) {
      existing.remove();
    }
      }),
      3000,
      "listen:desktop-control-progress"
    ),
    withBootTimeout(
      listen<UpdateProgressEvent>("update-progress", (event) => {
    const evt = event.payload;
    updateState.progress = evt;
    if (evt.stage === "error") {
      updateState.error = evt.message;
    }
    if (modal.kind !== "update") {
      return;
    }
    const barEl = document.querySelector<HTMLElement>("#update-progress-bar");
    const textEl = document.querySelector<HTMLElement>("#update-progress-text");
    const pctEl = document.querySelector<HTMLElement>("#update-progress-pct");
    if (barEl && textEl && pctEl && lastRenderedUpdateStage === evt.stage && evt.stage !== "error") {
      textEl.textContent = tBackend(evt.message);
      pctEl.textContent = formatProgressSummary(evt);
      if (evt.percent === null) {
        barEl.classList.add("indeterminate");
        barEl.style.width = "";
      } else {
        barEl.classList.remove("indeterminate");
        barEl.style.width = `${Math.max(0, Math.min(100, evt.percent))}%`;
      }
      return;
    }
    lastRenderedUpdateStage = evt.stage;
    rerenderPreservingScroll();
      }),
      3000,
      "listen:update-progress"
    ),
  ]);

  document.addEventListener("click", (ev) => {
    const target = ev.target as HTMLElement | null;
    if (target?.closest(".group-round-toggle")) {
      groupRoundExpanded = !groupRoundExpanded;
      const liveSlot = document.querySelector<HTMLElement>("#group-live-status-slot");
      const grp = snapshot?.groupChats.find((g) => g.id === snapshot?.activeGroupId);
      if (liveSlot && snapshot && grp) liveSlot.innerHTML = renderGroupLiveStatusSlotHtml(snapshot, grp);
      return;
    }
    const choiceBtn = target?.closest<HTMLButtonElement>(".muse-choice-btn");
    if (choiceBtn) {
      const choiceText = choiceBtn.dataset.museChoiceText?.trim() ?? "";
      const scrollBox = choiceBtn.closest<HTMLElement>("[data-chat-scroll-key]");
      const scrollKey = scrollBox?.dataset.chatScrollKey ?? "";
      const allowedInCurrentModal =
        modal.kind === "none" ||
        (modal.kind === "cue-auth" && scrollKey.startsWith("direct:"));
      if (!choiceText || !snapshot || !allowedInCurrentModal) return;
      if (scrollKey.startsWith("group:")) {
        if (groupSending) return;
        const gid = scrollKey.slice("group:".length);
        const activeGroup = snapshot.groupChats.find((g) => g.id === gid);
        if (!activeGroup) return;
        const msgId = choiceBtn.closest<HTMLElement>("[data-msg-id]")?.dataset.msgId ?? "";
        const msg = msgId ? activeGroup.messages.find((m) => m.id === msgId) : undefined;
        const sender = msg?.sender;
        const senderInGroup = Boolean(
          sender && activeGroup.members.some((m) => sameAccountKey(m, sender))
        );
        const targetMembers = sender && senderInGroup ? [sender] : null;
        const content =
          sender && senderInGroup
            ? `@${resolveMemberMeta(snapshot, sender).alias} ${choiceText}`
            : choiceText;
        groupSending = true;
        forceChatScrollBottomKeys.add(scrollKey);
        render();
        void (async () => {
          try {
            await callCommand("send_group_message", {
              groupId: gid,
              content,
              targetMembers,
              autoChannels: null,
              replyToId: msg?.id ?? null,
            });
          } catch (err) {
            if (snapshot) snapshot.notice = String(err);
          } finally {
            groupSending = false;
            render();
            restoreScrollPosition();
          }
        })();
        return;
      }
      if (scrollKey.startsWith("direct:")) {
        if (cueDirectSending) return;
        const rest = scrollKey.slice("direct:".length);
        const colonIdx = rest.indexOf(":");
        if (colonIdx <= 0) return;
        const providerId = rest.slice(0, colonIdx);
        const uuid = rest.slice(colonIdx + 1);
        if (!uuid) return;
        cueDirectSending = true;
        cueStageError = "";
        forceChatScrollBottomKeys.add(scrollKey);
        rerenderPreservingScroll();
        void (async () => {
          try {
            acceptSnapshot(
              await invoke<ManagerSnapshot>("send_direct_message", {
                providerId,
                uuid,
                content: choiceText,
              })
            );
            forceChatScrollBottomKeys.add(scrollKey);
          } catch (err) {
            cueStageError = String(err);
          } finally {
            cueDirectSending = false;
            rerenderPreservingScroll();
          }
        })();
        return;
      }
      return;
    }
    const historyButton = target?.closest<HTMLButtonElement>("button[data-history-owner]");
    if (historyButton) {
      void loadHistory(historyButton);
      return;
    }
    const insertWfBtn = target?.closest<HTMLButtonElement>("button[data-insert-workflow-prompt]");
    if (insertWfBtn) {
      const mode = insertWfBtn.dataset.insertWorkflowPrompt;
      const inputEl = document.querySelector<HTMLTextAreaElement>(
        mode === "group" ? "#group-chat-input" : "#cue-direct-input"
      );
      if (inputEl) {
        const tpl = [
          "请帮我设计一个叠号创意工作台工作流，并用以下格式输出 JSON：",
          "```diehao-workflow",
          '{"name":"工作流名称","nodes":[{"key":"n1","kind":"text","title":"脚本","prompt":"..."},{"key":"n2","kind":"ai_image","title":"出图","prompt":"...","candidate_count":2,"aspect_ratio":"9:16"},{"key":"n3","kind":"ai_video","title":"图生视频","prompt":"...","duration_secs":10,"aspect_ratio":"9:16"},{"key":"n4","kind":"export","title":"导出"}],"edges":[{"from":"n1","to":"n2"},{"from":"n2","to":"n3"},{"from":"n3","to":"n4"}]}',
          "```",
          "我的需求是：",
        ].join("\n");
        inputEl.value = inputEl.value.trim() ? `${inputEl.value.trim()}\n\n${tpl}` : tpl;
        inputEl.dispatchEvent(new Event("input", { bubbles: true }));
        inputEl.focus();
      }
      return;
    }
    const wfBtn = target?.closest<HTMLButtonElement>("button[data-apply-workflow-spec]");
    if (wfBtn && !wfBtn.disabled) {
      const rawSpec = wfBtn.dataset.applyWorkflowSpec ?? "";
      const autoRun = wfBtn.dataset.applyWorkflowRun === "1";
      void (async () => {
        try {
          const spec = JSON.parse(rawSpec) as Record<string, unknown>;
          wfBtn.disabled = true;
          const prev = wfBtn.textContent;
          wfBtn.textContent = autoRun ? t("创建并运行中…") : t("创建中…");
          const res = await invoke<{ ok?: boolean; name?: string; run_id?: string | null }>(
            "apply_studio_workflow_from_chat",
            { spec, autoRun }
          );
          showInlineNotice(
            autoRun && res.run_id
              ? t("已生成并启动工作流「{0}」，可在创作工作台查看进度", res.name || "")
              : t("已生成工作流「{0}」到创作工作台", res.name || "")
          );
          if (prev !== null) wfBtn.textContent = prev;
        } catch (err) {
          showInlineNotice(String(err));
        } finally {
          wfBtn.disabled = false;
        }
      })();
      return;
    }
    const anchor = target?.closest<HTMLAnchorElement>("a.md-link[href], a.group-media-file[href], a.group-media-img-link[href], .group-media-doc-ops a[href], .modal-footer a.btn[href]");
    if (!anchor) return;
    const href = anchor.getAttribute("href") ?? "";
    if (/^https?:\/\//i.test(href)) {
      ev.preventDefault();
      void invoke("open_external_url", { url: href });
    }
  });

  window.addEventListener("keydown", async (ev) => {
    if (
      snapshot &&
      !isMobilePlatform(snapshot.platform) &&
      (ev.metaKey || ev.ctrlKey) &&
      !ev.altKey
    ) {
      if (!ev.shiftKey && ev.key.toLowerCase() === "k") {
        ev.preventDefault();
        if (modal.kind === "command-palette") {
          await setModal({ kind: "none" });
        } else {
          await setModal({ kind: "command-palette", query: "" });
          document.querySelector<HTMLInputElement>("#cmd-palette-input")?.focus();
        }
        return;
      }
      const isZoomIn =
        ev.key === "=" || ev.key === "+" || ev.code === "Equal" || ev.code === "NumpadAdd";
      const isZoomOut =
        ev.key === "-" || ev.key === "_" || ev.code === "Minus" || ev.code === "NumpadSubtract";
      const isZoomReset = ev.key === "0" || ev.code === "Digit0" || ev.code === "Numpad0";
      if ((isZoomIn || isZoomOut || isZoomReset) && (!ev.shiftKey || isZoomIn)) {
        ev.preventDefault();
        const baseZoom =
          modal.kind === "settings"
            ? modal.uiZoomPercent
            : clampUiZoomPercent(snapshot.settings.uiZoomPercent);
        const nextZoom = isZoomReset
          ? 100
          : clampUiZoomPercent(baseZoom + (isZoomIn ? UI_ZOOM_STEP : -UI_ZOOM_STEP));
        if (modal.kind === "settings") {
          modal.uiZoomPercent = nextZoom;
          const slider = document.querySelector<HTMLInputElement>("#modal-ui-zoom-slider");
          if (slider) slider.value = String(nextZoom);
          const pctEl = document.querySelector("#modal-ui-zoom-pct");
          if (pctEl) pctEl.textContent = `${nextZoom}%`;
          document.querySelectorAll<HTMLButtonElement>("[data-ui-zoom-preset]").forEach((btn) => {
            btn.classList.toggle("active", Number(btn.dataset.uiZoomPreset) === nextZoom);
          });
        }
        void applyFrontendUiZoom(nextZoom, true);
        return;
      }
    }
    if (modal.kind !== "none") {
      if (ev.key === "Escape" && !isModalCloseBlocked(modal)) {
        ev.preventDefault();
        await closeCurrentModal();
      }
      return;
    }
    if (ev.key === "Escape" && closeActiveExtensionModal()) {
      ev.preventDefault();
      syncDesktopOverlayActive();
      rerenderPreservingScroll();
      return;
    }
    const target = ev.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.isContentEditable)
    ) {
      return;
    }
    if ((ev.metaKey || ev.ctrlKey) && !ev.shiftKey && !ev.altKey) {
      const digit = parseInt(ev.key, 10);
      if (!isNaN(digit) && digit >= 1 && digit <= 9) {
        ev.preventDefault();
        if (!snapshot) return;
        const providerAccounts = snapshot.accounts.filter(
          (a) => a.providerId === snapshot!.selectedProviderId
        );
        const targetAcc = providerAccounts[digit - 1];
        if (targetAcc && !isSameKey(snapshot.activeAccount, targetAcc)) {
          const alreadyWarm = snapshot.warmAccounts.some(
            (k) =>
              k.providerId === targetAcc.providerId && k.uuid === targetAcc.uuid
          );
          await callCommand(
            "switch_account",
            { providerId: targetAcc.providerId, uuid: targetAcc.uuid },
            alreadyWarm ? null : { providerId: targetAcc.providerId, uuid: targetAcc.uuid }
          );
        }
        return;
      }
      if (
        ev.key === "ArrowUp" ||
        ev.key === "ArrowDown" ||
        ev.key === "[" ||
        ev.key === "]"
      ) {
        ev.preventDefault();
        if (!snapshot) return;
        const providerAccounts = snapshot.accounts.filter(
          (a) => a.providerId === snapshot!.selectedProviderId
        );
        if (providerAccounts.length <= 1) return;
        const curIdx = providerAccounts.findIndex((a) =>
          isSameKey(snapshot!.activeAccount, a)
        );
        const delta = ev.key === "ArrowUp" || ev.key === "[" ? -1 : 1;
        const nextIdx =
          (curIdx + delta + providerAccounts.length) % providerAccounts.length;
        const targetAcc = providerAccounts[nextIdx];
        if (targetAcc && !isSameKey(snapshot.activeAccount, targetAcc)) {
          const alreadyWarm = snapshot.warmAccounts.some(
            (k) =>
              k.providerId === targetAcc.providerId && k.uuid === targetAcc.uuid
          );
          await callCommand(
            "switch_account",
            { providerId: targetAcc.providerId, uuid: targetAcc.uuid },
            alreadyWarm ? null : { providerId: targetAcc.providerId, uuid: targetAcc.uuid }
          );
        }
      }
    }
  });

  void listen<ProLicenseStatusSnapshot>("pro-license-updated", (event) => {
    const prevSig = JSON.stringify(proLicenseStatus ?? null);
    const nextSig = JSON.stringify(event.payload ?? null);
    proPluginAvailable = true;
    proLicenseStatus = event.payload;
    if (snapshot && prevSig !== nextSig) {
      if (modal.kind !== "none" && modal.kind !== "account") {
        return;
      }
      rerenderPreservingScroll();
    }
  });

  try {
    snapshot = await withBootTimeout(
      invoke<ManagerSnapshot>("get_manager_state"),
      12000,
      "get_manager_state"
    );
  } catch (error) {
    renderFatalBootstrapError(error);
    return;
  }
  document.documentElement.dataset.platform = snapshot.platform;
  syncAndroidDocumentZoom(clampUiZoomPercent(snapshot.settings.uiZoomPercent));
  applyTheme();
  applyAppearance();
  await withBootTimeout(syncNativeLanguage(), 2000, "syncNativeLanguage").catch(() => {});
  syncViewModeFromSnapshot(snapshot);
  if (isMobilePlatform(snapshot.platform)) {
    const syncIosViewport = () => {
      const vv = window.visualViewport;
      if (!vv) return;
      const activeEl = document.activeElement as HTMLElement | null;
      const hasEditableFocus = Boolean(
        activeEl &&
          (activeEl.tagName === "INPUT" ||
            activeEl.tagName === "TEXTAREA" ||
            activeEl.isContentEditable)
      );
      const keyboardVisible = hasEditableFocus && vv.height < window.innerHeight - 150;
      if (keyboardVisible) {
        document.documentElement.classList.add("ios-kb-open");
        document.documentElement.style.setProperty("--ios-vv-height", `${Math.round(vv.height)}px`);
        document.documentElement.style.setProperty(
          "--ios-vv-top",
          `${Math.max(0, Math.round(vv.offsetTop))}px`
        );
      } else {
        document.documentElement.classList.remove("ios-kb-open");
        document.documentElement.style.removeProperty("--ios-vv-height");
        document.documentElement.style.removeProperty("--ios-vv-top");
      }
    };
    const handleRotateOrResize = () => {
      window.scrollTo(0, 0);
      syncIosViewport();
    };
    syncIosViewport();
    window.visualViewport?.addEventListener("resize", syncIosViewport);
    window.visualViewport?.addEventListener("scroll", syncIosViewport);
    window.addEventListener("resize", handleRotateOrResize);
    window.addEventListener("pageshow", handleRotateOrResize);
    window.addEventListener("orientationchange", () => {
      handleRotateOrResize();
      window.setTimeout(handleRotateOrResize, 120);
      window.setTimeout(handleRotateOrResize, 350);
    });
    document.addEventListener("focusin", () => {
      window.setTimeout(syncIosViewport, 80);
    });
    document.addEventListener("focusout", () => {
      window.setTimeout(handleRotateOrResize, 60);
    });
  }
  clearUnreadForActiveSelection(snapshot);
  if (!isMobilePlatform(snapshot.platform)) {
    document.addEventListener("contextmenu", (ev) => {
      if (ev.defaultPrevented) return;
      const target = ev.target as HTMLElement | null;
      const inputEl = target?.closest("textarea, input, [contenteditable='true']");
      if (inputEl) {
        if (inputEl instanceof HTMLTextAreaElement || inputEl.getAttribute("contenteditable") === "true") {
          return;
        }
        if (
          inputEl instanceof HTMLInputElement &&
          ["text", "search", "url", "email", "password", "tel", "number"].includes(inputEl.type || "text")
        ) {
          return;
        }
      }
      if ((window.getSelection()?.toString() || "").trim().length > 0) {
        return;
      }
      ev.preventDefault();
    });
    for (const ext of getDesktopExtensions()) {
      ext.init?.({
        rerender: rerenderPreservingScroll,
        syncOverlay: syncDesktopOverlayActive,
      });
    }
  }
  render();
  (window as unknown as { __maamAppMounted?: boolean }).__maamAppMounted = true;
  if (!isMobilePlatform(snapshot.platform)) {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const shell =
          document.querySelector<HTMLElement>(".desktop-shell") ??
          document.getElementById("app");
        const rect = shell?.getBoundingClientRect();
        if (rect && rect.width > 100 && rect.height > 100) {
          void invoke<void>("mark_manager_ui_painted").catch(() => {});
        }
      });
    });
  }
  syncDesktopLeftPaneWidthToBackend(true);
  scheduleDesktopLayoutSyncAfterZoom();
  void (async () => {
    await syncProLicenseStatus(Boolean(snapshot?.cloudAccount?.loggedIn));
    if (snapshot?.cloudAccount?.loggedIn) {
      try {
        snapshot = await invoke<ManagerSnapshot>("account_refresh_profile");
        await syncProLicenseStatus(true);
      } catch {
      }
    }
    if (snapshot) {
      rerenderPreservingScroll();
    }
  })();
  if (!isMobilePlatform(snapshot.platform) && isDesktopSplitSocialActive()) {
    const socialTab = findSplitExtensionTab();
    socialTab?.onSplitActivate?.(buildDesktopExtensionContext(snapshot));
  }
  let lastDesktopDrawerEligible = canShowDesktopDrawer();
  let lastDesktopSplitEligible = isDesktopSplitSocialActive();
  let lastDesktopSplitListVisible = computeDesktopSplitLayout().effectiveListVisible;
  let lastDockCapacity = Math.floor((computeDockNavAvailableHeight() + 6) / 48);
  const handleDesktopLayoutChange = () => {
    if (!snapshot || isMobilePlatform(snapshot.platform)) return;
    const nextEligible = canShowDesktopDrawer();
    const nextSplitEligible = isDesktopSplitSocialActive();
    const nextSplitListVisible = computeDesktopSplitLayout().effectiveListVisible;
    const wasSplitEligible = lastDesktopSplitEligible;
    const nextDockCapacity = Math.floor((computeDockNavAvailableHeight() + 6) / 48);
    if (
      nextEligible !== lastDesktopDrawerEligible ||
      nextSplitEligible !== lastDesktopSplitEligible ||
      nextSplitListVisible !== lastDesktopSplitListVisible ||
      nextDockCapacity !== lastDockCapacity
    ) {
      lastDesktopDrawerEligible = nextEligible;
      lastDesktopSplitEligible = nextSplitEligible;
      lastDesktopSplitListVisible = nextSplitListVisible;
      lastDockCapacity = nextDockCapacity;
      if (nextSplitEligible !== wasSplitEligible) {
        syncDesktopOverlayActive();
      }
      rerenderPreservingScroll();
      if (nextSplitEligible && !wasSplitEligible) {
        findSplitExtensionTab()?.onSplitActivate?.(buildDesktopExtensionContext(snapshot));
      }
    } else {
      applyDesktopSidebarDom(false);
    }
    syncDesktopLeftPaneWidthToBackend(false);
  };
  window.addEventListener("resize", handleDesktopLayoutChange);
  window.visualViewport?.addEventListener("resize", handleDesktopLayoutChange);
  requestAnimationFrame(handleDesktopLayoutChange);
  const runInitialProxyHealthCheck = () => {
    if (!snapshot) return;
    void refreshProxyHealth(snapshot.selectedProviderId);
  };
  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(runInitialProxyHealthCheck, { timeout: 1500 });
  } else {
    window.setTimeout(runInitialProxyHealthCheck, 1000);
  }
  setTimeout(() => {
    void runCheckForUpdates(true);
  }, 3000);
  window.setInterval(() => {
    void maybeAutoCheckForUpdates();
  }, 30 * 60 * 1000);
  window.addEventListener("focus", () => {
    if (clearUnreadForActiveSelection(snapshot)) {
      rerenderPreservingScroll();
    }
    if (snapshot && !isMobilePlatform(snapshot.platform)) {
      lastSyncedDesktopLayoutKey = "";
      syncDesktopLeftPaneWidthToBackend(false);
    }
    void maybeAutoCheckForUpdates();
  });
  window.addEventListener("blur", () => {
    hideQuotaHoverPopover();
  });
  document.addEventListener("mousedown", () => {
    hideQuotaHoverPopover();
  });
  document.addEventListener(
    "error",
    (ev) => {
      const target = ev.target;
      if (!(target instanceof HTMLImageElement)) return;
      if (
        !target.classList.contains("wx-avatar-img") &&
        !target.classList.contains("avatar-photo")
      ) {
        return;
      }
      const src = target.getAttribute("src") || "";
      if (src.startsWith("/logos/")) return;
      const fallbackText = (target.dataset.avatarFallback || "#").trim() || "#";
      const parent = target.parentElement;
      if (!parent) return;
      if (parent.classList.contains("avatar")) {
        parent.classList.remove("has-photo");
        parent.textContent = fallbackText;
      } else {
        const span = document.createElement("span");
        span.textContent = fallbackText;
        target.replaceWith(span);
      }
    },
    true
  );
  document.addEventListener(
    "scroll",
    (ev) => {
      if (!activeQuotaHoverKey || Date.now() < suppressQuotaScrollHideUntil) return;
      const target = ev.target as HTMLElement | null;
      if (target && target.closest?.(".wx-list-scroll, .account-list")) {
        hideQuotaHoverPopover();
      }
    },
    true
  );
  document.addEventListener("pointerdown", () => {
    if (activeQuotaHoverKey || pendingQuotaHoverKey) {
      hideQuotaHoverPopover();
    }
  });
  document.addEventListener("mouseover", (ev) => {
    if (!snapshot || isMobilePlatform(snapshot.platform)) return;
    const row = (ev.target as HTMLElement | null)?.closest<HTMLElement>(
      ".wx-chat-row, .wx-contact-row"
    );
    const strip =
      row?.querySelector<HTMLElement>(
        "[data-quota-hover-provider][data-quota-hover-uuid]"
      ) ?? null;
    if (!row || !strip) return;
    const providerId = strip.dataset.quotaHoverProvider ?? "";
    const uuid = strip.dataset.quotaHoverUuid ?? "";
    if (!providerId || !uuid) return;
    const key = `${providerId}:${uuid}`;
    if (activeQuotaHoverKey === key || pendingQuotaHoverKey === key) return;
    hideQuotaHoverPopover();
    pendingQuotaHoverKey = key;
    quotaHoverShowTimer = window.setTimeout(() => {
      quotaHoverShowTimer = null;
      if (pendingQuotaHoverKey !== key) return;
      const freshStrip = Array.from(
        document.querySelectorAll<HTMLElement>(
          "[data-quota-hover-provider][data-quota-hover-uuid]"
        )
      ).find(
        (el) =>
          el.dataset.quotaHoverProvider === providerId &&
          el.dataset.quotaHoverUuid === uuid
      );
      if (freshStrip) {
        pendingQuotaHoverKey = "";
        showQuotaHoverPopover(freshStrip);
      } else if (row.isConnected) {
        pendingQuotaHoverKey = "";
        showQuotaHoverPopover(strip);
      } else {
        pendingQuotaHoverKey = "";
      }
    }, QUOTA_HOVER_DELAY_MS);
  });
  document.addEventListener("mouseout", (ev) => {
    if (!activeQuotaHoverKey && !pendingQuotaHoverKey) return;
    const row = (ev.target as HTMLElement | null)?.closest<HTMLElement>(
      ".wx-chat-row, .wx-contact-row"
    );
    if (!row) return;
    const rel = ev.relatedTarget as HTMLElement | null;
    if (rel && row.contains(rel)) return;
    hideQuotaHoverPopover();
  });

  let lastSilentSyncPullAt = 0;
  const triggerSilentSelfHostedPull = () => {
    const webdav = snapshot?.settings?.webdav;
    if (
      !webdav ||
      webdav.provider !== "self_hosted" ||
      !webdav.url?.trim() ||
      !webdav.authToken?.trim() ||
      (webdav.syncPassphrase?.trim().length ?? 0) < 4
    ) {
      return;
    }
    const now = Date.now();
    if (now - lastSilentSyncPullAt < 5000) return;
    lastSilentSyncPullAt = now;
    void invoke<ManagerSnapshot>("self_hosted_sync_pull_events_now")
      .then((nextSnap) => {
        if (nextSnap && isSnapshotNewerOrEqual(nextSnap)) {
          acceptSnapshot(nextSnap);
          rerenderPreservingScroll();
        }
      })
      .catch(() => {});
  };

  window.addEventListener("online", () => {
    void maybeAutoCheckForUpdates();
    triggerSilentSelfHostedPull();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      if (snapshot && !isMobilePlatform(snapshot.platform)) {
        lastSyncedDesktopLayoutKey = "";
        syncDesktopLeftPaneWidthToBackend(false);
      }
      if (clearUnreadForActiveSelection(snapshot)) {
        rerenderPreservingScroll();
      }
      void maybeAutoCheckForUpdates();
      triggerSilentSelfHostedPull();
    }
  });
  } catch (err) {
    renderFatalBootstrapError(err);
  }
}

let imQrPollSeq = 0;
let imStatusPollTimer: number | null = null;

function stopImStatusPolling(): void {
  if (imStatusPollTimer !== null) {
    window.clearInterval(imStatusPollTimer);
    imStatusPollTimer = null;
  }
}

function startImStatusPolling(targetModal: Extract<ModalMode, { kind: "settings" }>): void {
  stopImStatusPolling();
  imStatusPollTimer = window.setInterval(() => {
    if (modal !== targetModal || modal.kind !== "settings" || isMobilePlatform(snapshot?.platform ?? "")) {
      stopImStatusPolling();
      return;
    }
    if (modal.tab !== "integrations") return;
    void invoke<ImChannelRuntimeStatus[]>("get_im_channel_statuses")
      .then((list) => {
        if (modal !== targetModal || modal.kind !== "settings" || modal.tab !== "integrations") return;
        if (JSON.stringify(list) !== JSON.stringify(targetModal.imStatuses ?? [])) {
          targetModal.imStatuses = list;
          render();
        }
      })
      .catch(() => {});
  }, 2000);
}

function parseWhitelistInput(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[\n,，]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
}

function createDraftImChannel(kind: ImChannelKind, state: ManagerSnapshot): ImChannelConfig {
  const firstGroup = state.groupChats[0];
  const firstAcc = state.accounts.find((a) => a.authState === "authenticated") ?? state.accounts[0];
  const firstExt = state.externalAgents[0];
  const fallbackAcc: AccountKey | null = firstAcc
    ? { providerId: firstAcc.providerId, uuid: firstAcc.uuid }
    : firstExt
    ? { providerId: firstExt.kind === "openai_api" ? "api" : "cli", uuid: firstExt.id }
    : null;
  return {
    id: "",
    name: kind === "wechat_ilink" ? t("微信 iLink 助手") : t("QQ 机器人"),
    kind,
    enabled: false,
    targetKind: firstGroup ? "group" : "direct",
    targetGroupId: firstGroup?.id ?? null,
    targetAccount: fallbackAcc,
    replyMode: "summary",
    allowAllSenders: false,
    allowedSenders: [],
    wechatBaseUrl: "https://ilinkai.weixin.qq.com",
    wechatBotToken: "",
    wechatBotId: "",
    wechatUserId: "",
    wechatUpdatesBuf: "",
    qqAppId: "",
    qqClientSecret: "",
    qqSandbox: false,
  };
}

function renderImChannelsSettingsCard(
  m: Extract<ModalMode, { kind: "settings" }>,
  state: ManagerSnapshot
): string {
  const channels = state.settings.imChannels ?? [];
  const statusMap = new Map<string, ImChannelRuntimeStatus>();
  for (const st of m.imStatuses ?? []) {
    statusMap.set(st.id, st);
  }
  const saving = Boolean(m.saving) || Boolean(m.imSaving);

  const directOptions: { val: string; label: string }[] = [];
  for (const acc of state.accounts) {
    const prov = state.providers.find((p) => p.id === acc.providerId);
    const pname = prov ? localizeProviderShortName(prov) : acc.providerId;
    directOptions.push({
      val: `${acc.providerId}::${acc.uuid}`,
      label: `${pname} · ${localizeAccountAlias(acc.alias)}`,
    });
  }
  for (const ext of state.externalAgents) {
    const pid = ext.kind === "openai_api" ? "api" : "cli";
    directOptions.push({
      val: `${pid}::${ext.id}`,
      label: `${ext.kind === "openai_api" ? "API" : "CLI"} · ${ext.name}`,
    });
  }

  const listHtml = channels.length
    ? `<div class="im-channel-list">
        ${channels
          .map((ch) => {
            const st = statusMap.get(ch.id);
            const pillCls = st?.connected ? "ok" : st?.lastError ? "err" : "";
            const pillTxt = st?.stateLabel || (ch.enabled ? t("正在运行") : t("已停用"));
            const kindLbl = ch.kind === "wechat_ilink" ? t("微信 iLink") : t("QQ 机器人");
            let targetDesc = t("绑定：未选择目标");
            if (ch.targetKind === "group" && ch.targetGroupId) {
              const g = state.groupChats.find((x) => x.id === ch.targetGroupId);
              targetDesc = g ? t("绑定：群聊「{0}」", g.name) : t("绑定：未选择目标");
            } else if (ch.targetKind === "direct" && ch.targetAccount) {
              const k = `${ch.targetAccount.providerId}::${ch.targetAccount.uuid}`;
              const matched = directOptions.find((d) => d.val === k);
              targetDesc = t("绑定：单聊「{0}」", matched ? matched.label : k);
            }
            const lastSender = st?.lastSenderId ?? "";
            const canQuickAllow =
              Boolean(lastSender) &&
              !ch.allowAllSenders &&
              !ch.allowedSenders.includes(lastSender);
            return `
              <div class="im-channel-item">
                <div class="im-channel-item-head">
                  <div class="im-channel-item-meta">
                    <strong>${escapeHtml(ch.name)}</strong>
                    <span class="shortcut-status-pill">${escapeHtml(kindLbl)}</span>
                    <span class="shortcut-status-pill ${pillCls}" title="${escapeHtml(st?.lastError ?? "")}">${escapeHtml(pillTxt)}</span>
                  </div>
                  <div class="bridge-actions-row">
                    <button class="btn mini-test-btn" data-im-toggle-id="${escapeHtml(ch.id)}" type="button" ${saving ? "disabled" : ""}>${ch.enabled ? t("停用") : t("启用")}</button>
                    <button class="btn mini-test-btn" data-im-edit-id="${escapeHtml(ch.id)}" type="button" ${saving ? "disabled" : ""}>${tHtml("编辑")}</button>
                    <button class="btn mini-test-btn danger" data-im-del-id="${escapeHtml(ch.id)}" type="button" ${saving ? "disabled" : ""}>${tHtml("删除")}</button>
                  </div>
                </div>
                <div class="im-channel-item-meta">
                  <span>${escapeHtml(targetDesc)}</span>
                  <span>·</span>
                  <span>${tHtml("已处理 {0} 条", st?.handledCount ?? 0)}</span>
                  ${
                    lastSender
                      ? `<span>·</span><span>${tHtml("最近访客：{0}", escapeHtml(lastSender))}</span>`
                      : ""
                  }
                  ${
                    canQuickAllow
                      ? `<button class="btn mini-test-btn" data-im-allow-id="${escapeHtml(ch.id)}" data-im-allow-sender="${escapeHtml(lastSender)}" type="button" ${saving ? "disabled" : ""}>${tHtml("加入白名单")}</button>`
                      : ""
                  }
                </div>
                ${st?.lastError ? `<div class="modal-hint error-hint">${escapeHtml(st.lastError)}</div>` : ""}
              </div>
            `;
          })
          .join("")}
      </div>`
    : `<div class="modal-hint">${tHtml("暂未配置外部消息通道。接入后可在微信或 QQ 里直接给叠号群聊或单聊账号发指令并接收回复。")}</div>`;

  const ed = m.imEditing;
  const editorHtml = ed
    ? (() => {
        const isWx = ed.kind === "wechat_ilink";
        const edTitle = ed.id
          ? t("编辑通道：{0}", ed.name)
          : t("新建通道：{0}", isWx ? t("微信 iLink") : t("QQ 机器人"));
        const targetSelectHtml =
          ed.targetKind === "group"
            ? `<select id="modal-im-target-select" class="modal-input" ${saving ? "disabled" : ""}>
                ${
                  state.groupChats.length
                    ? state.groupChats
                        .map(
                          (g) =>
                            `<option value="${escapeHtml(g.id)}" ${ed.targetGroupId === g.id ? "selected" : ""}>${escapeHtml(g.name)}</option>`
                        )
                        .join("")
                    : `<option value="">${tHtml("未发现可用群聊")}</option>`
                }
              </select>`
            : `<select id="modal-im-target-select" class="modal-input" ${saving ? "disabled" : ""}>
                ${
                  directOptions.length
                    ? directOptions
                        .map((d) => {
                          const cur = ed.targetAccount
                            ? `${ed.targetAccount.providerId}::${ed.targetAccount.uuid}`
                            : "";
                          return `<option value="${escapeHtml(d.val)}" ${cur === d.val ? "selected" : ""}>${escapeHtml(d.label)}</option>`;
                        })
                        .join("")
                    : `<option value="">${tHtml("未发现可用账号")}</option>`
                }
              </select>`;

        const wxHtml = `
          <div class="bridge-actions-row">
            <button id="modal-im-wx-qr-btn" class="btn mini-test-btn" type="button" ${saving || m.imWechatQrPolling ? "disabled" : ""}>${
              m.imWechatQrPolling
                ? t("正在获取二维码...")
                : ed.wechatBotToken
                ? t("重新扫码")
                : t("微信扫码绑定")
            }</button>
            <span class="shortcut-status-pill ${ed.wechatBotToken ? "ok" : ""}">${
              ed.wechatBotToken ? tHtml("微信已登录") : tHtml("尚未扫码绑定")
            }</span>
            ${ed.wechatUserId ? `<span class="modal-hint">${escapeHtml(ed.wechatUserId)}</span>` : ""}
          </div>
          ${
            m.imWechatQr
              ? `<div class="im-qr-box">
                  <img src="${escapeHtml(m.imWechatQr.qrSvgDataUrl)}" alt="WeChat QR" />
                  <div>
                    <div class="modal-hint">${escapeHtml(m.imWechatQrStatus || t("请使用微信扫描上方二维码"))}</div>
                  </div>
                </div>`
              : m.imWechatQrStatus
              ? `<div class="modal-hint ok-hint">${escapeHtml(m.imWechatQrStatus)}</div>`
              : ""
          }
          <div>
            <label class="bridge-sub-label" for="modal-im-wx-url-input">${tHtml("iLink 服务地址（默认官方）")}</label>
            <input id="modal-im-wx-url-input" class="modal-input" type="text" value="${escapeHtml(ed.wechatBaseUrl)}" ${saving ? "disabled" : ""} />
          </div>
        `;

        const qqHtml = `
          <div class="bridge-grid">
            <div>
              <label class="bridge-sub-label" for="modal-im-qq-appid-input">${tHtml("AppID")}</label>
              <input id="modal-im-qq-appid-input" class="modal-input" type="text" value="${escapeHtml(ed.qqAppId)}" ${saving ? "disabled" : ""} />
            </div>
            <div>
              <label class="bridge-sub-label" for="modal-im-qq-secret-input">${tHtml("AppSecret")}</label>
              <input id="modal-im-qq-secret-input" class="modal-input" type="password" value="${escapeHtml(ed.qqClientSecret)}" ${saving ? "disabled" : ""} />
            </div>
          </div>
          <label class="setting-row" for="modal-im-qq-sandbox-checkbox">
            <span class="setting-label">${tHtml("使用 QQ 沙箱环境")}</span>
            <input id="modal-im-qq-sandbox-checkbox" class="setting-checkbox" type="checkbox" ${ed.qqSandbox ? "checked" : ""} ${saving ? "disabled" : ""} />
          </label>
        `;

        return `
          <div class="im-channel-editor">
            <div class="setting-field-head">
              <strong>${escapeHtml(edTitle)}</strong>
              <button id="modal-im-cancel-edit-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${tHtml("收起")}</button>
            </div>
            <div class="bridge-grid">
              <div>
                <label class="bridge-sub-label" for="modal-im-name-input">${tHtml("通道名称")}</label>
                <input id="modal-im-name-input" class="modal-input" type="text" value="${escapeHtml(ed.name)}" ${saving ? "disabled" : ""} />
              </div>
              <div>
                <label class="bridge-sub-label" for="modal-im-reply-mode-select">${tHtml("回复回推模式")}</label>
                <select id="modal-im-reply-mode-select" class="modal-input" ${saving ? "disabled" : ""}>
                  <option value="summary" ${ed.replyMode === "summary" ? "selected" : ""}>${tHtml("智能汇总（推荐）")}</option>
                  <option value="all" ${ed.replyMode === "all" ? "selected" : ""}>${tHtml("全部成员回复")}</option>
                </select>
              </div>
            </div>
            <div class="bridge-grid">
              <div>
                <label class="bridge-sub-label" for="modal-im-target-kind-select">${tHtml("转发目标类型")}</label>
                <select id="modal-im-target-kind-select" class="modal-input" ${saving ? "disabled" : ""}>
                  <option value="group" ${ed.targetKind === "group" ? "selected" : ""}>${tHtml("群聊")}</option>
                  <option value="direct" ${ed.targetKind === "direct" ? "selected" : ""}>${tHtml("单聊账号")}</option>
                </select>
              </div>
              <div>
                <label class="bridge-sub-label" for="modal-im-target-select">${ed.targetKind === "group" ? tHtml("目标群聊") : tHtml("目标账号")}</label>
                ${targetSelectHtml}
              </div>
            </div>
            <label class="setting-row" for="modal-im-enabled-checkbox">
              <span class="setting-label">${tHtml("启用该外部消息通道")}</span>
              <input id="modal-im-enabled-checkbox" class="setting-checkbox" type="checkbox" ${ed.enabled ? "checked" : ""} ${saving ? "disabled" : ""} />
            </label>
            ${isWx ? wxHtml : qqHtml}
            <label class="setting-row" for="modal-im-allow-all-checkbox">
              <span class="setting-label">${tHtml("放行所有发送者（关闭则仅限白名单，建议仅测试开启）")}</span>
              <input id="modal-im-allow-all-checkbox" class="setting-checkbox" type="checkbox" ${ed.allowAllSenders ? "checked" : ""} ${saving ? "disabled" : ""} />
            </label>
            <div>
              <label class="bridge-sub-label" for="modal-im-whitelist-input">${tHtml("发送者白名单（每行一个或逗号分隔 openid / wxid）")}</label>
              <textarea id="modal-im-whitelist-input" class="modal-input" rows="2" ${saving ? "disabled" : ""}>${escapeHtml(ed.allowedSenders.join("\n"))}</textarea>
            </div>
            <div class="bridge-actions-row">
              <button id="modal-im-save-btn" class="btn mini-test-btn primary" type="button" ${saving ? "disabled" : ""}>${m.imSaving ? t("保存中...") : t("保存通道")}</button>
            </div>
          </div>
        `;
      })()
    : "";

  return `
    <div class="setting-field bridge-settings-card">
      <div class="setting-field-head">
        <span class="modal-desc">${tHtml("外部消息通道（微信 iLink / QQ 机器人）")}</span>
        <div class="bridge-actions-row">
          <button id="modal-im-add-wx-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${tHtml("+ 添加微信 iLink")}</button>
          <button id="modal-im-add-qq-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${tHtml("+ 添加 QQ 机器人")}</button>
        </div>
      </div>
      ${listHtml}
      ${editorHtml}
      ${m.imMessage ? `<div class="modal-hint ok-hint">${escapeHtml(m.imMessage)}</div>` : ""}
    </div>
  `;
}

async function saveImChannelFromSettings(
  cur: Extract<ModalMode, { kind: "settings" }>,
  cfg: ImChannelConfig,
  noticeMsg: string,
  closeEditor: boolean
): Promise<void> {
  cur.imSaving = true;
  cur.error = undefined;
  cur.imMessage = null;
  render();
  try {
    const res = await invoke<ImChannelSaveResponse>("save_im_channel", { channel: cfg });
    snapshot = res.snapshot;
    if (modal === cur) {
      cur.imStatuses = res.statuses;
      cur.imMessage = noticeMsg;
      if (closeEditor) {
        imQrPollSeq += 1;
        cur.imEditing = null;
        cur.imWechatQr = null;
        cur.imWechatQrStatus = null;
        cur.imWechatQrPolling = false;
      }
      window.setTimeout(() => {
        if (modal !== cur || modal.kind !== "settings") return;
        void invoke<ImChannelRuntimeStatus[]>("get_im_channel_statuses")
          .then((list) => {
            if (modal === cur && modal.kind === "settings" && JSON.stringify(list) !== JSON.stringify(cur.imStatuses ?? [])) {
              cur.imStatuses = list;
              render();
            }
          })
          .catch(() => {});
      }, 500);
    }
  } catch (err) {
    if (modal === cur) {
      cur.error = String(err);
    }
  } finally {
    if (modal === cur) {
      cur.imSaving = false;
      render();
    }
  }
}

function bindImChannelEvents(): void {
  const openEditorForKind = (kind: ImChannelKind) => {
    if (modal.kind !== "settings" || !snapshot) return;
    imQrPollSeq += 1;
    modal.imEditing = createDraftImChannel(kind, snapshot);
    modal.imWechatQr = null;
    modal.imWechatQrStatus = null;
    modal.imWechatQrPolling = false;
    modal.error = undefined;
    render();
  };

  document.querySelector("#modal-im-add-wx-btn")?.addEventListener("click", () => {
    openEditorForKind("wechat_ilink");
  });
  document.querySelector("#modal-im-add-qq-btn")?.addEventListener("click", () => {
    openEditorForKind("qq_bot");
  });

  document.querySelectorAll<HTMLElement>("[data-im-edit-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "settings" || !snapshot) return;
      const found = (snapshot.settings.imChannels ?? []).find((c) => c.id === btn.dataset.imEditId);
      if (!found) return;
      imQrPollSeq += 1;
      modal.imEditing = { ...found, allowedSenders: [...found.allowedSenders] };
      modal.imWechatQr = null;
      modal.imWechatQrStatus = null;
      modal.imWechatQrPolling = false;
      modal.error = undefined;
      render();
    });
  });

  document.querySelectorAll<HTMLElement>("[data-im-toggle-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "settings" || !snapshot || modal.imSaving) return;
      const found = (snapshot.settings.imChannels ?? []).find((c) => c.id === btn.dataset.imToggleId);
      if (!found) return;
      const next = { ...found, enabled: !found.enabled, allowedSenders: [...found.allowedSenders] };
      void saveImChannelFromSettings(modal, next, t("已保存通道「{0}」", next.name), false);
    });
  });

  document.querySelectorAll<HTMLElement>("[data-im-allow-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "settings" || !snapshot || modal.imSaving) return;
      const found = (snapshot.settings.imChannels ?? []).find((c) => c.id === btn.dataset.imAllowId);
      const sid = btn.dataset.imAllowSender ?? "";
      if (!found || !sid) return;
      const nextList = Array.from(new Set([...found.allowedSenders, sid]));
      const next = { ...found, allowedSenders: nextList };
      void saveImChannelFromSettings(modal, next, t("已将 {0} 加入白名单并保存", sid), false);
    });
  });

  document.querySelectorAll<HTMLElement>("[data-im-del-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const cur = modal;
      if (cur.kind !== "settings" || cur.imSaving) return;
      const cid = btn.dataset.imDelId ?? "";
      if (!cid) return;
      cur.imSaving = true;
      cur.error = undefined;
      render();
      try {
        const res = await invoke<ImChannelSaveResponse>("delete_im_channel", { channelId: cid });
        snapshot = res.snapshot;
        if (modal === cur) {
          cur.imStatuses = res.statuses;
          if (cur.imEditing?.id === cid) cur.imEditing = null;
          cur.imMessage = t("已删除通道");
        }
      } catch (err) {
        if (modal === cur) cur.error = String(err);
      } finally {
        if (modal === cur) {
          cur.imSaving = false;
          render();
        }
      }
    });
  });

  document.querySelector("#modal-im-cancel-edit-btn")?.addEventListener("click", () => {
    if (modal.kind !== "settings") return;
    imQrPollSeq += 1;
    modal.imEditing = null;
    modal.imWechatQr = null;
    modal.imWechatQrStatus = null;
    modal.imWechatQrPolling = false;
    render();
  });

  document.querySelector<HTMLInputElement>("#modal-im-name-input")?.addEventListener("input", (ev) => {
    if (modal.kind === "settings" && modal.imEditing) {
      modal.imEditing.name = (ev.currentTarget as HTMLInputElement).value;
    }
  });
  document.querySelector<HTMLSelectElement>("#modal-im-reply-mode-select")?.addEventListener("change", (ev) => {
    if (modal.kind === "settings" && modal.imEditing) {
      modal.imEditing.replyMode = (ev.currentTarget as HTMLSelectElement).value as ImChannelReplyMode;
    }
  });
  document.querySelector<HTMLSelectElement>("#modal-im-target-kind-select")?.addEventListener("change", (ev) => {
    if (modal.kind !== "settings" || !modal.imEditing || !snapshot) return;
    const tk = (ev.currentTarget as HTMLSelectElement).value as ImChannelTargetKind;
    modal.imEditing.targetKind = tk;
    if (tk === "group" && !modal.imEditing.targetGroupId && snapshot.groupChats[0]) {
      modal.imEditing.targetGroupId = snapshot.groupChats[0].id;
    }
    if (tk === "direct" && !modal.imEditing.targetAccount) {
      const firstAcc = snapshot.accounts[0];
      const firstExt = snapshot.externalAgents[0];
      if (firstAcc) {
        modal.imEditing.targetAccount = { providerId: firstAcc.providerId, uuid: firstAcc.uuid };
      } else if (firstExt) {
        modal.imEditing.targetAccount = {
          providerId: firstExt.kind === "openai_api" ? "api" : "cli",
          uuid: firstExt.id,
        };
      }
    }
    render();
  });
  document.querySelector<HTMLSelectElement>("#modal-im-target-select")?.addEventListener("change", (ev) => {
    if (modal.kind !== "settings" || !modal.imEditing) return;
    const val = (ev.currentTarget as HTMLSelectElement).value;
    if (modal.imEditing.targetKind === "group") {
      modal.imEditing.targetGroupId = val || null;
    } else if (val.includes("::")) {
      const idx = val.indexOf("::");
      modal.imEditing.targetAccount = {
        providerId: val.slice(0, idx),
        uuid: val.slice(idx + 2),
      };
    }
  });
  document.querySelector<HTMLInputElement>("#modal-im-enabled-checkbox")?.addEventListener("change", (ev) => {
    if (modal.kind === "settings" && modal.imEditing) {
      modal.imEditing.enabled = (ev.currentTarget as HTMLInputElement).checked;
    }
  });
  document.querySelector<HTMLInputElement>("#modal-im-allow-all-checkbox")?.addEventListener("change", (ev) => {
    if (modal.kind === "settings" && modal.imEditing) {
      modal.imEditing.allowAllSenders = (ev.currentTarget as HTMLInputElement).checked;
    }
  });
  document.querySelector<HTMLTextAreaElement>("#modal-im-whitelist-input")?.addEventListener("input", (ev) => {
    if (modal.kind === "settings" && modal.imEditing) {
      modal.imEditing.allowedSenders = parseWhitelistInput(
        (ev.currentTarget as HTMLTextAreaElement).value
      );
    }
  });
  document.querySelector<HTMLInputElement>("#modal-im-wx-url-input")?.addEventListener("input", (ev) => {
    if (modal.kind === "settings" && modal.imEditing) {
      modal.imEditing.wechatBaseUrl = (ev.currentTarget as HTMLInputElement).value;
    }
  });
  document.querySelector<HTMLInputElement>("#modal-im-qq-appid-input")?.addEventListener("input", (ev) => {
    if (modal.kind === "settings" && modal.imEditing) {
      modal.imEditing.qqAppId = (ev.currentTarget as HTMLInputElement).value;
    }
  });
  document.querySelector<HTMLInputElement>("#modal-im-qq-secret-input")?.addEventListener("input", (ev) => {
    if (modal.kind === "settings" && modal.imEditing) {
      modal.imEditing.qqClientSecret = (ev.currentTarget as HTMLInputElement).value;
    }
  });
  document.querySelector<HTMLInputElement>("#modal-im-qq-sandbox-checkbox")?.addEventListener("change", (ev) => {
    if (modal.kind === "settings" && modal.imEditing) {
      modal.imEditing.qqSandbox = (ev.currentTarget as HTMLInputElement).checked;
    }
  });

  document.querySelector("#modal-im-wx-qr-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "settings" || !cur.imEditing || cur.imWechatQrPolling) return;
    const seq = ++imQrPollSeq;
    cur.imWechatQrPolling = true;
    cur.error = undefined;
    cur.imWechatQrStatus = t("正在获取二维码...");
    render();
    try {
      const start = await invoke<ImWechatQrStartResult>("start_wechat_ilink_qr_login", {
        baseUrl: cur.imEditing.wechatBaseUrl || "https://ilinkai.weixin.qq.com",
      });
      if (modal !== cur || imQrPollSeq !== seq || !cur.imEditing) return;
      cur.imWechatQr = start;
      cur.imWechatQrPolling = false;
      cur.imWechatQrStatus = t("请使用微信扫描上方二维码");
      render();

      for (let i = 0; i < 45; i++) {
        if (modal !== cur || imQrPollSeq !== seq || !cur.imEditing) return;
        const poll = await invoke<ImWechatQrPollResult>("poll_wechat_ilink_qr_login", {
          baseUrl: start.baseUrl,
          qrcode: start.qrcode,
        });
        if (modal !== cur || imQrPollSeq !== seq || !cur.imEditing) return;
        const prevStatusMsg: string | null | undefined = cur.imWechatQrStatus;
        if (poll.message) cur.imWechatQrStatus = poll.message;
        if (poll.status === "confirmed" && poll.botToken) {
          cur.imEditing.wechatBotToken = poll.botToken;
          if (poll.botId) cur.imEditing.wechatBotId = poll.botId;
          if (poll.userId) {
            cur.imEditing.wechatUserId = poll.userId;
            if (!cur.imEditing.allowedSenders.includes(poll.userId)) {
              cur.imEditing.allowedSenders.push(poll.userId);
            }
          }
          if (poll.baseUrl) cur.imEditing.wechatBaseUrl = poll.baseUrl;
          cur.imEditing.enabled = true;
          cur.imWechatQr = null;
          render();
          return;
        }
        if (poll.status === "expired") {
          cur.imWechatQr = null;
          render();
          return;
        }
        if (cur.imWechatQrStatus !== prevStatusMsg) {
          render();
        }
        await new Promise((r) => setTimeout(r, 800));
      }
      if (modal === cur && imQrPollSeq === seq) {
        cur.imWechatQr = null;
        cur.imWechatQrStatus = t("二维码已过期，请重新生成");
        render();
      }
    } catch (err) {
      if (modal === cur && imQrPollSeq === seq) {
        cur.imWechatQrPolling = false;
        cur.error = String(err);
        render();
      }
    }
  });

  document.querySelector("#modal-im-save-btn")?.addEventListener("click", () => {
    if (modal.kind !== "settings" || !modal.imEditing || modal.imSaving) return;
    const wlEl = document.querySelector<HTMLTextAreaElement>("#modal-im-whitelist-input");
    if (wlEl) {
      modal.imEditing.allowedSenders = parseWhitelistInput(wlEl.value);
    }
    const ed = { ...modal.imEditing, allowedSenders: [...modal.imEditing.allowedSenders] };
    if (ed.enabled && ed.kind === "wechat_ilink" && !ed.wechatBotToken.trim()) {
      modal.error = t("请先扫描微信二维码完成绑定");
      render();
      return;
    }
    void saveImChannelFromSettings(modal, ed, t("已保存通道「{0}」", ed.name), true);
  });
}

(window as unknown as { __maamHandleAndroidBack?: () => boolean }).__maamHandleAndroidBack =
  (): boolean => {
    if (mobileQuickMenuOpen) {
      mobileQuickMenuOpen = false;
      render();
      return true;
    }
    if (modal.kind === "cue-auth") {
      if (directTopicsOpen) {
        directTopicsOpen = false;
        rerenderPreservingScroll();
        return true;
      }
      if (directSearchOpen) {
        directSearchOpen = false;
        directSearchQuery = "";
        rerenderPreservingScroll();
        return true;
      }
    }
    if (modal.kind !== "none") {
      if (isModalCloseBlocked(modal)) {
        return true;
      }
      void closeCurrentModal();
      return true;
    }
    if (snapshot && isMobilePlatform(snapshot.platform)) {
      const showGroupStage =
        viewMode === "groups" &&
        !mobileGroupListOpen &&
        Boolean(
          snapshot.activeGroupId &&
            snapshot.groupChats.some((g) => g.id === snapshot!.activeGroupId)
        );
      if (showGroupStage) {
        if (mobileGroupToolsOpen) {
          mobileGroupToolsOpen = false;
          rerenderPreservingScroll();
          return true;
        }
        if (groupSearchOpen) {
          groupSearchOpen = false;
          groupSearchQuery = "";
          rerenderPreservingScroll();
          return true;
        }
        mobileGroupToolsOpen = false;
        groupSearchOpen = false;
        mobileGroupListOpen = true;
        render();
        return true;
      }
      if (mobileTab !== "messages") {
        if (mobileTab === "contacts" && mobileContactQuery.trim().length > 0) {
          mobileContactQuery = "";
          render();
          return true;
        }
        mobileTab = "messages";
        mobileQuickMenuOpen = false;
        render();
        return true;
      }
      if (mobileMessagesQuery.trim().length > 0) {
        mobileMessagesQuery = "";
        render();
        return true;
      }
    }
    return false;
  };


function createMainRuntimeContext() {
  return {
    get ACCENT_PRESETS() { return ACCENT_PRESETS; },
    get acceptSnapshot() { return acceptSnapshot; },
    get accountAuthOpSeq() { return accountAuthOpSeq; },
    set accountAuthOpSeq(value: typeof accountAuthOpSeq) { accountAuthOpSeq = value; },
    get activeComposerPasteHandler() { return activeComposerPasteHandler; },
    set activeComposerPasteHandler(value: typeof activeComposerPasteHandler) { activeComposerPasteHandler = value; },
    get appearanceConfig() { return appearanceConfig; },
    set appearanceConfig(value: typeof appearanceConfig) { appearanceConfig = value; },
    get applyChatOrderReorder() { return applyChatOrderReorder; },
    get applyDesktopSidebarDom() { return applyDesktopSidebarDom; },
    get applyFrontendUiZoom() { return applyFrontendUiZoom; },
    get applyTheme() { return applyTheme; },
    get autoResizeComposerTextarea() { return autoResizeComposerTextarea; },
    get bindChatMessageScrollTracking() { return bindChatMessageScrollTracking; },
    get bindComposerDropZone() { return bindComposerDropZone; },
    get bindGroupLiveStatusEvents() { return bindGroupLiveStatusEvents; },
    get bindImChannelEvents() { return bindImChannelEvents; },
    get BRAIN_MODEL_PRESETS() { return BRAIN_MODEL_PRESETS; },
    get BRAIN_PROTOCOL_PROVIDERS() { return BRAIN_PROTOCOL_PROVIDERS; },
    get BROADCAST_CHANNEL_STORAGE_KEY() { return BROADCAST_CHANNEL_STORAGE_KEY; },
    get BROADCAST_DEFAULT_PROMPT() { return BROADCAST_DEFAULT_PROMPT; },
    get BROADCAST_PROMPT_STORAGE_KEY() { return BROADCAST_PROMPT_STORAGE_KEY; },
    get BROADCAST_PROTOCOL_PROVIDERS() { return BROADCAST_PROTOCOL_PROVIDERS; },
    get buildAllChatPlatformFilterPills() { return buildAllChatPlatformFilterPills; },
    get buildChatPlatformFilterPills() { return buildChatPlatformFilterPills; },
    get buildDefaultChatPlatformFilterPills() { return buildDefaultChatPlatformFilterPills; },
    get buildDesktopExtensionContext() { return buildDesktopExtensionContext; },
    get buildSidebarQuotaSummary() { return buildSidebarQuotaSummary; },
    get buildUploadAttachmentsWithPdfText() { return buildUploadAttachmentsWithPdfText; },
    get BUILTIN_BRAIN_AGENT_ID() { return BUILTIN_BRAIN_AGENT_ID; },
    get busy() { return busy; },
    set busy(value: typeof busy) { busy = value; },
    get callCommand() { return callCommand; },
    get canPreviewImageMime() { return canPreviewImageMime; },
    get canShowDesktopDrawer() { return canShowDesktopDrawer; },
    get changeDesktopTab() { return changeDesktopTab; },
    get chatFilterPrefs() { return chatFilterPrefs; },
    set chatFilterPrefs(value: typeof chatFilterPrefs) { chatFilterPrefs = value; },
    get chatLastTouchMs() { return chatLastTouchMs; },
    set chatLastTouchMs(value: typeof chatLastTouchMs) { chatLastTouchMs = value; },
    get chatPage() { return chatPage; },
    get chatPlatformFilter() { return chatPlatformFilter; },
    set chatPlatformFilter(value: typeof chatPlatformFilter) { chatPlatformFilter = value; },
    get clampUiZoomPercent() { return clampUiZoomPercent; },
    get clearDesktopNoticeTimer() { return clearDesktopNoticeTimer; },
    get clearDownloadToastTimer() { return clearDownloadToastTimer; },
    get clearHoverPrewarmTimer() { return clearHoverPrewarmTimer; },
    get clearUnreadForTarget() { return clearUnreadForTarget; },
    get clearXiaodouAuthDrafts() { return clearXiaodouAuthDrafts; },
    get closeCurrentModal() { return closeCurrentModal; },
    get collectDashboardAlertItems() { return collectDashboardAlertItems; },
    get compareAccountAvailability() { return compareAccountAvailability; },
    get computeAvatarText() { return computeAvatarText; },
    get computeDesktopSplitLayout() { return computeDesktopSplitLayout; },
    get convertBlobToJpegInBrowser() { return convertBlobToJpegInBrowser; },
    get copyingCookies() { return copyingCookies; },
    get copyTextWithFlash() { return copyTextWithFlash; },
    get cueDirectDrafts() { return cueDirectDrafts; },
    get cueDirectSending() { return cueDirectSending; },
    set cueDirectSending(value: typeof cueDirectSending) { cueDirectSending = value; },
    get cueRoleComposerOpen() { return cueRoleComposerOpen; },
    set cueRoleComposerOpen(value: typeof cueRoleComposerOpen) { cueRoleComposerOpen = value; },
    get cueRoleNameDraft() { return cueRoleNameDraft; },
    set cueRoleNameDraft(value: typeof cueRoleNameDraft) { cueRoleNameDraft = value; },
    get cueRolePromptDraft() { return cueRolePromptDraft; },
    set cueRolePromptDraft(value: typeof cueRolePromptDraft) { cueRolePromptDraft = value; },
    get cueRoleSessionDraft() { return cueRoleSessionDraft; },
    set cueRoleSessionDraft(value: typeof cueRoleSessionDraft) { cueRoleSessionDraft = value; },
    get cueShowTokenPaste() { return cueShowTokenPaste; },
    set cueShowTokenPaste(value: typeof cueShowTokenPaste) { cueShowTokenPaste = value; },
    get cueStageBusy() { return cueStageBusy; },
    set cueStageBusy(value: typeof cueStageBusy) { cueStageBusy = value; },
    get cueStageError() { return cueStageError; },
    set cueStageError(value: typeof cueStageError) { cueStageError = value; },
    get cueTokenDraft() { return cueTokenDraft; },
    set cueTokenDraft(value: typeof cueTokenDraft) { cueTokenDraft = value; },
    get CUSTOM_SITE_PRESETS() { return CUSTOM_SITE_PRESETS; },
    get customProviderBadgeColor() { return customProviderBadgeColor; },
    get cycleThemeMode() { return cycleThemeMode; },
    get dashboardProviderFilter() { return dashboardProviderFilter; },
    set dashboardProviderFilter(value: typeof dashboardProviderFilter) { dashboardProviderFilter = value; },
    get dashboardRefreshingAll() { return dashboardRefreshingAll; },
    set dashboardRefreshingAll(value: typeof dashboardRefreshingAll) { dashboardRefreshingAll = value; },
    get dashboardStatusFilter() { return dashboardStatusFilter; },
    set dashboardStatusFilter(value: typeof dashboardStatusFilter) { dashboardStatusFilter = value; },
    get DESKTOP_LIST_COLLAPSE_THRESHOLD() { return DESKTOP_LIST_COLLAPSE_THRESHOLD; },
    get DESKTOP_LIST_DEFAULT_W() { return DESKTOP_LIST_DEFAULT_W; },
    get DESKTOP_LIST_MAX_W() { return DESKTOP_LIST_MAX_W; },
    get DESKTOP_LIST_MIN_W() { return DESKTOP_LIST_MIN_W; },
    get DESKTOP_RAIL_COLLAPSE_THRESHOLD() { return DESKTOP_RAIL_COLLAPSE_THRESHOLD; },
    get DESKTOP_RAIL_DEFAULT_W() { return DESKTOP_RAIL_DEFAULT_W; },
    get DESKTOP_RAIL_MAX_W() { return DESKTOP_RAIL_MAX_W; },
    get DESKTOP_RAIL_MIN_W() { return DESKTOP_RAIL_MIN_W; },
    get desktopChatSortMode() { return desktopChatSortMode; },
    set desktopChatSortMode(value: typeof desktopChatSortMode) { desktopChatSortMode = value; },
    get desktopDrawerOpen() { return desktopDrawerOpen; },
    set desktopDrawerOpen(value: typeof desktopDrawerOpen) { desktopDrawerOpen = value; },
    get desktopNoticeHovering() { return desktopNoticeHovering; },
    set desktopNoticeHovering(value: typeof desktopNoticeHovering) { desktopNoticeHovering = value; },
    get desktopPinnedIds() { return desktopPinnedIds; },
    get desktopQuickMenuOpen() { return desktopQuickMenuOpen; },
    set desktopQuickMenuOpen(value: typeof desktopQuickMenuOpen) { desktopQuickMenuOpen = value; },
    get desktopRailAiPage() { return desktopRailAiPage; },
    set desktopRailAiPage(value: typeof desktopRailAiPage) { desktopRailAiPage = value; },
    get desktopSearchQuery() { return desktopSearchQuery; },
    set desktopSearchQuery(value: typeof desktopSearchQuery) { desktopSearchQuery = value; },
    get desktopSidebarLayout() { return desktopSidebarLayout; },
    set desktopSidebarLayout(value: typeof desktopSidebarLayout) { desktopSidebarLayout = value; },
    get desktopSocialEnabled() { return desktopSocialEnabled; },
    set desktopSocialEnabled(value: typeof desktopSocialEnabled) { desktopSocialEnabled = value; },
    get desktopSocialSwitchMode() { return desktopSocialSwitchMode; },
    set desktopSocialSwitchMode(value: typeof desktopSocialSwitchMode) { desktopSocialSwitchMode = value; },
    get desktopSplitRightRailPage() { return desktopSplitRightRailPage; },
    set desktopSplitRightRailPage(value: typeof desktopSplitRightRailPage) { desktopSplitRightRailPage = value; },
    get desktopSplitSocialListVisible() { return desktopSplitSocialListVisible; },
    set desktopSplitSocialListVisible(value: typeof desktopSplitSocialListVisible) { desktopSplitSocialListVisible = value; },
    get desktopSplitSocialSearchQuery() { return desktopSplitSocialSearchQuery; },
    set desktopSplitSocialSearchQuery(value: typeof desktopSplitSocialSearchQuery) { desktopSplitSocialSearchQuery = value; },
    get desktopSplitSocialWidth() { return desktopSplitSocialWidth; },
    set desktopSplitSocialWidth(value: typeof desktopSplitSocialWidth) { desktopSplitSocialWidth = value; },
    get desktopSplitViewMode() { return desktopSplitViewMode; },
    set desktopSplitViewMode(value: typeof desktopSplitViewMode) { desktopSplitViewMode = value; },
    get desktopTab() { return desktopTab; },
    set desktopTab(value: typeof desktopTab) { desktopTab = value; },
    get directAttachedFiles() { return directAttachedFiles; },
    get directSearchOpen() { return directSearchOpen; },
    set directSearchOpen(value: typeof directSearchOpen) { directSearchOpen = value; },
    get directSearchQuery() { return directSearchQuery; },
    set directSearchQuery(value: typeof directSearchQuery) { directSearchQuery = value; },
    get directTopicsOpen() { return directTopicsOpen; },
    set directTopicsOpen(value: typeof directTopicsOpen) { directTopicsOpen = value; },
    get dismissDesktopNoticeNow() { return dismissDesktopNoticeNow; },
    get dotCallbackDraft() { return dotCallbackDraft; },
    set dotCallbackDraft(value: typeof dotCallbackDraft) { dotCallbackDraft = value; },
    get dotShowManualPaste() { return dotShowManualPaste; },
    set dotShowManualPaste(value: typeof dotShowManualPaste) { dotShowManualPaste = value; },
    get downloadToast() { return downloadToast; },
    set downloadToast(value: typeof downloadToast) { downloadToast = value; },
    get draggingAccountProviderId() { return draggingAccountProviderId; },
    set draggingAccountProviderId(value: typeof draggingAccountProviderId) { draggingAccountProviderId = value; },
    get draggingAccountUuid() { return draggingAccountUuid; },
    set draggingAccountUuid(value: typeof draggingAccountUuid) { draggingAccountUuid = value; },
    get draggingChatEntryId() { return draggingChatEntryId; },
    set draggingChatEntryId(value: typeof draggingChatEntryId) { draggingChatEntryId = value; },
    get draggingChatEntryPinned() { return draggingChatEntryPinned; },
    set draggingChatEntryPinned(value: typeof draggingChatEntryPinned) { draggingChatEntryPinned = value; },
    get drawerTaskDeliverableDraft() { return drawerTaskDeliverableDraft; },
    set drawerTaskDeliverableDraft(value: typeof drawerTaskDeliverableDraft) { drawerTaskDeliverableDraft = value; },
    get drawerTaskFormOpen() { return drawerTaskFormOpen; },
    set drawerTaskFormOpen(value: typeof drawerTaskFormOpen) { drawerTaskFormOpen = value; },
    get drawerTaskOwnerDraft() { return drawerTaskOwnerDraft; },
    set drawerTaskOwnerDraft(value: typeof drawerTaskOwnerDraft) { drawerTaskOwnerDraft = value; },
    get drawerTaskStepDraft() { return drawerTaskStepDraft; },
    set drawerTaskStepDraft(value: typeof drawerTaskStepDraft) { drawerTaskStepDraft = value; },
    get drawerTaskTitleDraft() { return drawerTaskTitleDraft; },
    set drawerTaskTitleDraft(value: typeof drawerTaskTitleDraft) { drawerTaskTitleDraft = value; },
    get effectiveSwitchingKey() { return effectiveSwitchingKey; },
    get ensureNotifyAudioContext() { return ensureNotifyAudioContext; },
    get ensureXiaodouQrLifecycle() { return ensureXiaodouQrLifecycle; },
    get escapeHtml() { return escapeHtml; },
    get exportConversationMarkdown() { return exportConversationMarkdown; },
    get EXTERNAL_AGENT_PRESETS() { return EXTERNAL_AGENT_PRESETS; },
    get extractClipboardFiles() { return extractClipboardFiles; },
    get extractComposerAtMentions() { return extractComposerAtMentions; },
    get fetchCachedMediaPayload() { return fetchCachedMediaPayload; },
    get findAccountPageError() { return findAccountPageError; },
    get findAccountRecord() { return findAccountRecord; },
    get findDesktopExtensionTab() { return findDesktopExtensionTab; },
    get findDirectExternalAgentById() { return findDirectExternalAgentById; },
    get findExternalAgent() { return findExternalAgent; },
    get findRawSplitExtensionTab() { return findRawSplitExtensionTab; },
    get findSplitExtensionTab() { return findSplitExtensionTab; },
    get forceChatScrollBottomKeys() { return forceChatScrollBottomKeys; },
    get formatAccountExpiryLabel() { return formatAccountExpiryLabel; },
    get formatChatDividerTime() { return formatChatDividerTime; },
    get formatComposerHintText() { return formatComposerHintText; },
    get formatCookieExpiry() { return formatCookieExpiry; },
    get formatDevicePlatformTag() { return formatDevicePlatformTag; },
    get formatDisambiguatedMentionLabel() { return formatDisambiguatedMentionLabel; },
    get formatGroupPickerHint() { return formatGroupPickerHint; },
    get formatLastSeenTime() { return formatLastSeenTime; },
    get formatLocalDateTime() { return formatLocalDateTime; },
    get formatMessageTextForCopy() { return formatMessageTextForCopy; },
    get formatShortTime() { return formatShortTime; },
    get geminiCookieDraft() { return geminiCookieDraft; },
    set geminiCookieDraft(value: typeof geminiCookieDraft) { geminiCookieDraft = value; },
    get geminiShowCookiePaste() { return geminiShowCookiePaste; },
    set geminiShowCookiePaste(value: typeof geminiShowCookiePaste) { geminiShowCookiePaste = value; },
    get getBrainEligibleProtocolAccounts() { return getBrainEligibleProtocolAccounts; },
    get getBrainProviderShortLabel() { return getBrainProviderShortLabel; },
    get getCloudSyncIndicator() { return getCloudSyncIndicator; },
    get getConfiguredLocalBrainAgent() { return getConfiguredLocalBrainAgent; },
    get getConfiguredLocalBrainKeys() { return getConfiguredLocalBrainKeys; },
    get getConfiguredLocalBrainSummary() { return getConfiguredLocalBrainSummary; },
    get getDesktopExtensions() { return getDesktopExtensions; },
    get getDirectListExternalAgents() { return getDirectListExternalAgents; },
    get getLanguage() { return getLanguage; },
    get getLatestRoundCompletedReplies() { return getLatestRoundCompletedReplies; },
    get getLocalBrainCandidates() { return getLocalBrainCandidates; },
    get getLocalBrainChannelId() { return getLocalBrainChannelId; },
    get getOrCreateMediaBlobUrl() { return getOrCreateMediaBlobUrl; },
    get getUnreadCount() { return getUnreadCount; },
    get GROUP_SKILL_PRESETS() { return GROUP_SKILL_PRESETS; },
    get groupApprovalInputDrafts() { return groupApprovalInputDrafts; },
    get groupAttachedFiles() { return groupAttachedFiles; },
    get groupAutoChannels() { return groupAutoChannels; },
    get groupByMemberCategory() { return groupByMemberCategory; },
    get groupDrafts() { return groupDrafts; },
    get groupHasNeedsAuth() { return groupHasNeedsAuth; },
    get groupReplyToMsgId() { return groupReplyToMsgId; },
    get groupSearchOpen() { return groupSearchOpen; },
    set groupSearchOpen(value: typeof groupSearchOpen) { groupSearchOpen = value; },
    get groupSearchQuery() { return groupSearchQuery; },
    set groupSearchQuery(value: typeof groupSearchQuery) { groupSearchQuery = value; },
    get groupSelectedTemplateIds() { return groupSelectedTemplateIds; },
    get groupSending() { return groupSending; },
    set groupSending(value: typeof groupSending) { groupSending = value; },
    get groupTargetPopoverOpen() { return groupTargetPopoverOpen; },
    set groupTargetPopoverOpen(value: typeof groupTargetPopoverOpen) { groupTargetPopoverOpen = value; },
    get groupTargets() { return groupTargets; },
    get groupTaskFilter() { return groupTaskFilter; },
    set groupTaskFilter(value: typeof groupTaskFilter) { groupTaskFilter = value; },
    get harkStageBusy() { return harkStageBusy; },
    set harkStageBusy(value: typeof harkStageBusy) { harkStageBusy = value; },
    get harkStageError() { return harkStageError; },
    set harkStageError(value: typeof harkStageError) { harkStageError = value; },
    get hasProExtensions() { return hasProExtensions; },
    get hoverPrewarmTimer() { return hoverPrewarmTimer; },
    set hoverPrewarmTimer(value: typeof hoverPrewarmTimer) { hoverPrewarmTimer = value; },
    get ICON_BOLT() { return ICON_BOLT; },
    get ICON_BRAIN() { return ICON_BRAIN; },
    get ICON_COPY() { return ICON_COPY; },
    get ICON_DASHBOARD() { return ICON_DASHBOARD; },
    get ICON_EDIT() { return ICON_EDIT; },
    get ICON_EXPORT() { return ICON_EXPORT; },
    get ICON_GRIP_SIX() { return ICON_GRIP_SIX; },
    get ICON_GROUP() { return ICON_GROUP; },
    get ICON_HISTORY() { return ICON_HISTORY; },
    get ICON_MORE_DOTS() { return ICON_MORE_DOTS; },
    get ICON_NOTEBOOK_SM() { return ICON_NOTEBOOK_SM; },
    get ICON_PIN() { return ICON_PIN; },
    get ICON_PLUS() { return ICON_PLUS; },
    get ICON_PROXY_STATUS() { return ICON_PROXY_STATUS; },
    get ICON_QR_SCAN() { return ICON_QR_SCAN; },
    get ICON_QUOTE() { return ICON_QUOTE; },
    get ICON_REFRESH() { return ICON_REFRESH; },
    get ICON_SEARCH() { return ICON_SEARCH; },
    get ICON_SETTINGS() { return ICON_SETTINGS; },
    get ICON_SORT() { return ICON_SORT; },
    get ICON_SYNC() { return ICON_SYNC; },
    get ICON_TEMPLATE() { return ICON_TEMPLATE; },
    get ICON_TRASH() { return ICON_TRASH; },
    get ICON_UPDATE() { return ICON_UPDATE; },
    get ICON_USER_PLUS() { return ICON_USER_PLUS; },
    get ICON_WIN_CLOSE() { return ICON_WIN_CLOSE; },
    get imeComposing() { return imeComposing; },
    set imeComposing(value: typeof imeComposing) { imeComposing = value; },
    get inferImageMimeFromName() { return inferImageMimeFromName; },
    get inFlightGroupApprovals() { return inFlightGroupApprovals; },
    get invoke() { return invoke; },
    get isAccountGroupEligible() { return isAccountGroupEligible; },
    get isAsciiWordChar() { return isAsciiWordChar; },
    get isCustomProviderId() { return isCustomProviderId; },
    get isDesktopSplitLeftVisible() { return isDesktopSplitLeftVisible; },
    get isEffectiveAccountPro() { return isEffectiveAccountPro; },
    get isExternalProviderId() { return isExternalProviderId; },
    get isHeicMimeOrName() { return isHeicMimeOrName; },
    get isImeComposingKeyEvent() { return isImeComposingKeyEvent; },
    get isMobilePlatform() { return isMobilePlatform; },
    get isModalCloseBlocked() { return isModalCloseBlocked; },
    get isRemoteHostedAgent() { return isRemoteHostedAgent; },
    get isSafeExternalHttpUrl() { return isSafeExternalHttpUrl; },
    get isSameKey() { return isSameKey; },
    get isUnsupportedProvider() { return isUnsupportedProvider; },
    get isUnsupportedProviderId() { return isUnsupportedProviderId; },
    get lastChatFilterBarScrollLeft() { return lastChatFilterBarScrollLeft; },
    set lastChatFilterBarScrollLeft(value: typeof lastChatFilterBarScrollLeft) { lastChatFilterBarScrollLeft = value; },
    get lastDockWheelAt() { return lastDockWheelAt; },
    set lastDockWheelAt(value: typeof lastDockWheelAt) { lastDockWheelAt = value; },
    get lastSyncedDesktopLayoutKey() { return lastSyncedDesktopLayoutKey; },
    set lastSyncedDesktopLayoutKey(value: typeof lastSyncedDesktopLayoutKey) { lastSyncedDesktopLayoutKey = value; },
    get latestMessageTimestamp() { return latestMessageTimestamp; },
    get loadSavedIncludeFullConfig() { return loadSavedIncludeFullConfig; },
    get loadSavedIncludeProxy() { return loadSavedIncludeProxy; },
    get loadXiaodouQrCode() { return loadXiaodouQrCode; },
    get localizeAccountAlias() { return localizeAccountAlias; },
    get localizeProviderName() { return localizeProviderName; },
    get localizeProviderShortName() { return localizeProviderShortName; },
    get makeBrainKeyForAccount() { return makeBrainKeyForAccount; },
    get makeBrainKeyForExternalAgent() { return makeBrainKeyForExternalAgent; },
    get matchesChatFilterForHit() { return matchesChatFilterForHit; },
    get mediaObjectUrlCache() { return mediaObjectUrlCache; },
    get memberProviderTag() { return memberProviderTag; },
    get MOBILE_BRAIN_AGENT_ID() { return MOBILE_BRAIN_AGENT_ID; },
    get mobileCollapsedGroups() { return mobileCollapsedGroups; },
    get mobileContactQuery() { return mobileContactQuery; },
    set mobileContactQuery(value: typeof mobileContactQuery) { mobileContactQuery = value; },
    get mobileGroupListOpen() { return mobileGroupListOpen; },
    set mobileGroupListOpen(value: typeof mobileGroupListOpen) { mobileGroupListOpen = value; },
    get mobileGroupToolsOpen() { return mobileGroupToolsOpen; },
    set mobileGroupToolsOpen(value: typeof mobileGroupToolsOpen) { mobileGroupToolsOpen = value; },
    get mobileMessagesQuery() { return mobileMessagesQuery; },
    set mobileMessagesQuery(value: typeof mobileMessagesQuery) { mobileMessagesQuery = value; },
    get mobileQuickMenuOpen() { return mobileQuickMenuOpen; },
    set mobileQuickMenuOpen(value: typeof mobileQuickMenuOpen) { mobileQuickMenuOpen = value; },
    get mobileTab() { return mobileTab; },
    set mobileTab(value: typeof mobileTab) { mobileTab = value; },
    get modal() { return modal; },
    set modal(value: typeof modal) { modal = value; },
    get modalInnerScrollTops() { return modalInnerScrollTops; },
    set modalInnerScrollTops(value: typeof modalInnerScrollTops) { modalInnerScrollTops = value; },
    get modalOverlayClass() { return modalOverlayClass; },
    get newTopicConfirmGroupId() { return newTopicConfirmGroupId; },
    set newTopicConfirmGroupId(value: typeof newTopicConfirmGroupId) { newTopicConfirmGroupId = value; },
    get normalizeCloudProviderUi() { return normalizeCloudProviderUi; },
    get openBrainModal() { return openBrainModal; },
    get openCreateGroupModal() { return openCreateGroupModal; },
    get openEditGroupModal() { return openEditGroupModal; },
    get openExternalAgentsModal() { return openExternalAgentsModal; },
    get openGroupKnowledgeModal() { return openGroupKnowledgeModal; },
    get parseBatchCookieItems() { return parseBatchCookieItems; },
    get parseCueRoleUuid() { return parseCueRoleUuid; },
    get pdfPreviewPagesCache() { return pdfPreviewPagesCache; },
    get pendingFullRenderAfterBlur() { return pendingFullRenderAfterBlur; },
    set pendingFullRenderAfterBlur(value: typeof pendingFullRenderAfterBlur) { pendingFullRenderAfterBlur = value; },
    get pendingScrollMessageId() { return pendingScrollMessageId; },
    set pendingScrollMessageId(value: typeof pendingScrollMessageId) { pendingScrollMessageId = value; },
    get playReplyNotificationSound() { return playReplyNotificationSound; },
    get proLicenseStatus() { return proLicenseStatus; },
    set proLicenseStatus(value: typeof proLicenseStatus) { proLicenseStatus = value; },
    get proPluginAvailable() { return proPluginAvailable; },
    set proPluginAvailable(value: typeof proPluginAvailable) { proPluginAvailable = value; },
    get proxyHealthKey() { return proxyHealthKey; },
    get proxyHealthMap() { return proxyHealthMap; },
    get readFileAsBase64() { return readFileAsBase64; },
    get rebuildAttachmentsFromMessageMedia() { return rebuildAttachmentsFromMessageMedia; },
    get refreshProxyHealth() { return refreshProxyHealth; },
    get render() { return render; },
    get renderAccountRowHtml() { return renderAccountRowHtml; },
    get renderAiNoteActionsHtml() { return renderAiNoteActionsHtml; },
    get renderAppLogoSvg() { return renderAppLogoSvg; },
    get renderCategoryIcon() { return renderCategoryIcon; },
    get renderChatPlatformFilterBar() { return renderChatPlatformFilterBar; },
    get renderChatWorkflowActionsHtml() { return renderChatWorkflowActionsHtml; },
    get renderComposerAttachTray() { return renderComposerAttachTray; },
    get renderConflictsHtml() { return renderConflictsHtml; },
    get renderDesktopDetailDrawer() { return renderDesktopDetailDrawer; },
    get renderDesktopLeftStageSplitBtn() { return renderDesktopLeftStageSplitBtn; },
    get renderDesktopPaneToggleGroup() { return renderDesktopPaneToggleGroup; },
    get renderExternalAgentLocationBadges() { return renderExternalAgentLocationBadges; },
    get renderExternalDirectStageCard() { return renderExternalDirectStageCard; },
    get renderGroupAvatarGrid() { return renderGroupAvatarGrid; },
    get renderGroupLiveStatusSlotHtml() { return renderGroupLiveStatusSlotHtml; },
    get renderGroupMessagesHtml() { return renderGroupMessagesHtml; },
    get renderGroupRightStage() { return renderGroupRightStage; },
    get renderGroupStopButtonHtml() { return renderGroupStopButtonHtml; },
    get renderHistory() { return renderHistory; },
    get renderImChannelsSettingsCard() { return renderImChannelsSettingsCard; },
    get renderMemberAvatarNode() { return renderMemberAvatarNode; },
    get renderMessageMediaHtml() { return renderMessageMediaHtml; },
    get renderMessageTextWithMentions() { return renderMessageTextWithMentions; },
    get renderMobileQuickMenu() { return renderMobileQuickMenu; },
    get renderNativeDirectStageCard() { return renderNativeDirectStageCard; },
    get renderPdfPagesFromBase64() { return renderPdfPagesFromBase64; },
    get renderPdfPagesFromUrl() { return renderPdfPagesFromUrl; },
    get renderPresencePip() { return renderPresencePip; },
    get renderProviderLogo() { return renderProviderLogo; },
    get renderQuotaDetailPanel() { return renderQuotaDetailPanel; },
    get renderRightStage() { return renderRightStage; },
    get renderSidebarQuotaStrip() { return renderSidebarQuotaStrip; },
    get renderUnreadBadgeHtml() { return renderUnreadBadgeHtml; },
    get renderUpdateModal() { return renderUpdateModal; },
    get renderUserAvatarHtml() { return renderUserAvatarHtml; },
    get replaceExtWithJpg() { return replaceExtWithJpg; },
    get REPLY_SOUND_PRESETS() { return REPLY_SOUND_PRESETS; },
    get rerenderPreservingScroll() { return rerenderPreservingScroll; },
    get resolveAccountAvatarUrl() { return resolveAccountAvatarUrl; },
    get resolveAccountPoolSummary() { return resolveAccountPoolSummary; },
    get resolveAccountPresence() { return resolveAccountPresence; },
    get resolveEffectiveActiveGroup() { return resolveEffectiveActiveGroup; },
    get resolveEffectiveChatFilter() { return resolveEffectiveChatFilter; },
    get resolveElementProviderId() { return resolveElementProviderId; },
    get resolveGroupMessageSenderName() { return resolveGroupMessageSenderName; },
    get resolveMemberCategory() { return resolveMemberCategory; },
    get resolveMemberMeta() { return resolveMemberMeta; },
    get resolvePoolNodeDisplayName() { return resolvePoolNodeDisplayName; },
    get resolveProxyPoolTestProviderId() { return resolveProxyPoolTestProviderId; },
    get resolveQuotaState() { return resolveQuotaState; },
    get resolveReplySoundPreset() { return resolveReplySoundPreset; },
    get restoreScrollPosition() { return restoreScrollPosition; },
    get runCheckForUpdates() { return runCheckForUpdates; },
    get runDownloadAndInstall() { return runDownloadAndInstall; },
    get sameAccountKey() { return sameAccountKey; },
    get sameSyncOrigin() { return sameSyncOrigin; },
    get saveChatFilterPrefs() { return saveChatFilterPrefs; },
    get saveCollapsedMobileGroups() { return saveCollapsedMobileGroups; },
    get saveDesktopChatSortMode() { return saveDesktopChatSortMode; },
    get saveDesktopSidebarLayout() { return saveDesktopSidebarLayout; },
    get saveDesktopSplitSocialState() { return saveDesktopSplitSocialState; },
    get saveScrollPosition() { return saveScrollPosition; },
    get scheduleDesktopNoticeDismiss() { return scheduleDesktopNoticeDismiss; },
    get scheduleDownloadToastDismiss() { return scheduleDownloadToastDismiss; },
    get scoreAccountAvailability() { return scoreAccountAvailability; },
    get scrollOffsets() { return scrollOffsets; },
    get searchAllMessages() { return searchAllMessages; },
    get setChatPlatformFilter() { return setChatPlatformFilter; },
    get setDesktopDrawerOpen() { return setDesktopDrawerOpen; },
    get setDesktopSocialEnabled() { return setDesktopSocialEnabled; },
    get setDesktopSocialSwitchMode() { return setDesktopSocialSwitchMode; },
    get setDesktopSplitViewMode() { return setDesktopSplitViewMode; },
    get setLanguage() { return setLanguage; },
    get setModal() { return setModal; },
    get shouldShowChatTimeDivider() { return shouldShowChatTimeDivider; },
    get shouldShowOfficialSyncPanel() { return shouldShowOfficialSyncPanel; },
    get shouldShowProAccountUi() { return shouldShowProAccountUi; },
    get showInlineNotice() { return showInlineNotice; },
    get snapshot() { return snapshot; },
    set snapshot(value: typeof snapshot) { snapshot = value; },
    get snapshotEventSeq() { return snapshotEventSeq; },
    set snapshotEventSeq(value: typeof snapshotEventSeq) { snapshotEventSeq = value; },
    get sortChatEntries() { return sortChatEntries; },
    get startImStatusPolling() { return startImStatusPolling; },
    get stripNoteActionBlocksForDisplay() { return stripNoteActionBlocksForDisplay; },
    get supportsAccountProxy() { return supportsAccountProxy; },
    get suppressMobileRowClickUntilMs() { return suppressMobileRowClickUntilMs; },
    set suppressMobileRowClickUntilMs(value: typeof suppressMobileRowClickUntilMs) { suppressMobileRowClickUntilMs = value; },
    get SYNC_INCLUDE_FULL_CONFIG_KEY() { return SYNC_INCLUDE_FULL_CONFIG_KEY; },
    get SYNC_INCLUDE_PROXY_KEY() { return SYNC_INCLUDE_PROXY_KEY; },
    get syncDesktopLeftPaneWidthToBackend() { return syncDesktopLeftPaneWidthToBackend; },
    get syncDesktopOverlayActive() { return syncDesktopOverlayActive; },
    get syncingMsgIds() { return syncingMsgIds; },
    get syncNativeLanguage() { return syncNativeLanguage; },
    get syncProLicenseStatus() { return syncProLicenseStatus; },
    get syncViewModeFromSnapshot() { return syncViewModeFromSnapshot; },
    get t() { return t; },
    get tBackend() { return tBackend; },
    get THEME_STORAGE_KEY() { return THEME_STORAGE_KEY; },
    get themeIcon() { return themeIcon; },
    get themeLabel() { return themeLabel; },
    get themeMode() { return themeMode; },
    set themeMode(value: typeof themeMode) { themeMode = value; },
    get tHtml() { return tHtml; },
    get TIMEZONE_PRESETS() { return TIMEZONE_PRESETS; },
    get toggleDesktopCollapsedGroup() { return toggleDesktopCollapsedGroup; },
    get toggleDesktopPin() { return toggleDesktopPin; },
    get topbarRefreshing() { return topbarRefreshing; },
    set topbarRefreshing(value: typeof topbarRefreshing) { topbarRefreshing = value; },
    get touchChatActivity() { return touchChatActivity; },
    get trackFeature() { return trackFeature; },
    get UI_ZOOM_MAX() { return UI_ZOOM_MAX; },
    get UI_ZOOM_MIN() { return UI_ZOOM_MIN; },
    get UI_ZOOM_PRESETS() { return UI_ZOOM_PRESETS; },
    get UI_ZOOM_STEP() { return UI_ZOOM_STEP; },
    get unreadKeyForAccount() { return unreadKeyForAccount; },
    get unreadKeyForGroup() { return unreadKeyForGroup; },
    get updateAppearanceConfig() { return updateAppearanceConfig; },
    get updateState() { return updateState; },
    get usesNativeDirectStage() { return usesNativeDirectStage; },
    get viewMode() { return viewMode; },
    set viewMode(value: typeof viewMode) { viewMode = value; },
    get xiaodouCookieDraft() { return xiaodouCookieDraft; },
    set xiaodouCookieDraft(value: typeof xiaodouCookieDraft) { xiaodouCookieDraft = value; },
    get xiaodouLoginTab() { return xiaodouLoginTab; },
    set xiaodouLoginTab(value: typeof xiaodouLoginTab) { xiaodouLoginTab = value; },
    get xiaodouSmsHint() { return xiaodouSmsHint; },
    set xiaodouSmsHint(value: typeof xiaodouSmsHint) { xiaodouSmsHint = value; }
  };
}
const mainRuntimeContext = createMainRuntimeContext();
export type MainRuntimeContext = ReturnType<typeof createMainRuntimeContext>;

void bootstrap();
