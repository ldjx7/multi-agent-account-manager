import type {
  AgentPluginsSnapshot,
  PluginMarketIndexSnapshot,
} from "../types";

export type PluginTrustLevel = "official" | "verified" | "unverified";

export interface PluginPendingConfirm {
  action: "market" | "import" | "dev";
  pluginId?: string;
  sourceUrl?: string;
  filePath?: string;
  dirPath?: string;
  name: string;
  version: string;
  alreadyInstalledVersion?: string | null;
  trustLevel: PluginTrustLevel;
  mode: string;
  allowedHosts: string[];
  cookieHosts: string[];
  readableCookieNames: string[];
  allowLocalBridge: boolean;
  prefersFingerprintBrowser?: boolean;
  hasProtocolScript?: boolean;
  settingsFieldCount?: number;
  addedAllowedHosts: string[];
  addedCookieHosts: string[];
  addedReadableCookies: string[];
  addedLocalBridge: boolean;
  grantedCookies: string[];
  grantedLocalBridge: boolean;
}

export interface PluginsModalState {
  kind: "plugins";
  tab: "installed" | "market" | "import";
  loading: boolean;
  busy: boolean;
  snapshot: AgentPluginsSnapshot | null;
  market: PluginMarketIndexSnapshot | null;
  selectedSourceUrl: string;
  searchQuery: string;
  importPathDraft: string;
  devDirDraft: string;
  sourceNameDraft: string;
  sourceUrlDraft: string;
  pendingConfirm?: PluginPendingConfirm | null;
  error?: string;
  notice?: string;
}

export interface PluginsUiDeps {
  t: (key: string, ...args: Array<string | number>) => string;
  tHtml: (key: string, ...args: Array<string | number>) => string;
  tBackend: (msg: string) => string;
  escapeHtml: (raw: string) => string;
  modalOverlayClass: () => string;
  isMobilePlatform: (platform?: string) => boolean;
  render: () => void;
}
