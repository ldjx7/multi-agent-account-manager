import { invoke } from "@tauri-apps/api/core";
import type {
  AgentPluginsSnapshot,
  GrantedPluginPermissions,
  LocalPluginPreview,
  PluginFingerprintEnvStatus,
  PluginMarketIndexSnapshot,
} from "../types";

export function getAgentPluginsSnapshot(): Promise<AgentPluginsSnapshot> {
  return invoke<AgentPluginsSnapshot>("get_agent_plugins_snapshot");
}

export function fetchPluginMarketIndex(
  sourceUrl: string | null,
  force: boolean
): Promise<PluginMarketIndexSnapshot> {
  return invoke<PluginMarketIndexSnapshot>("fetch_plugin_market_index", {
    sourceUrl,
    force,
  });
}

export function setAgentPluginEnabled(
  pluginId: string,
  enabled: boolean
): Promise<AgentPluginsSnapshot> {
  return invoke<AgentPluginsSnapshot>("set_agent_plugin_enabled", {
    pluginId,
    enabled,
  });
}

export function reloadDevAgentPlugin(
  pluginId: string
): Promise<AgentPluginsSnapshot> {
  return invoke<AgentPluginsSnapshot>("reload_dev_agent_plugin", { pluginId });
}

export function uninstallAgentPlugin(
  pluginId: string
): Promise<AgentPluginsSnapshot> {
  return invoke<AgentPluginsSnapshot>("uninstall_agent_plugin", { pluginId });
}

export function installAgentPluginFromMarket(
  pluginId: string,
  sourceUrl: string | null,
  granted: GrantedPluginPermissions
): Promise<AgentPluginsSnapshot> {
  return invoke<AgentPluginsSnapshot>("install_agent_plugin_from_market", {
    pluginId,
    sourceUrl,
    granted,
  });
}

export function importAgentPluginPackage(
  filePath: string,
  granted: GrantedPluginPermissions
): Promise<AgentPluginsSnapshot> {
  return invoke<AgentPluginsSnapshot>("import_agent_plugin_package", {
    filePath,
    granted,
  });
}

export function mountDevAgentPlugin(
  dirPath: string,
  granted: GrantedPluginPermissions
): Promise<AgentPluginsSnapshot> {
  return invoke<AgentPluginsSnapshot>("mount_dev_agent_plugin", {
    dirPath,
    granted,
  });
}

export function pickAgentPluginPackage(): Promise<string | null> {
  return invoke<string | null>("pick_agent_plugin_package");
}

export function pickAgentPluginDirectory(
  currentDirectory: string | null
): Promise<string | null> {
  return invoke<string | null>("pick_agent_plugin_directory", {
    currentDirectory,
  });
}

export function previewLocalAgentPlugin(
  filePath: string
): Promise<LocalPluginPreview> {
  return invoke<LocalPluginPreview>("preview_local_agent_plugin", { filePath });
}

export function previewDevAgentPlugin(
  dirPath: string
): Promise<LocalPluginPreview> {
  return invoke<LocalPluginPreview>("preview_dev_agent_plugin", { dirPath });
}

export function upsertThirdPartyPluginSource(
  name: string,
  url: string
): Promise<AgentPluginsSnapshot> {
  return invoke<AgentPluginsSnapshot>("upsert_third_party_plugin_source", {
    name,
    url,
  });
}

export function removeThirdPartyPluginSource(
  sourceId: string
): Promise<AgentPluginsSnapshot> {
  return invoke<AgentPluginsSnapshot>("remove_third_party_plugin_source", {
    sourceId,
  });
}

export function getPluginFingerprintEnvStatus(): Promise<PluginFingerprintEnvStatus> {
  return invoke<PluginFingerprintEnvStatus>("get_plugin_fingerprint_env_status");
}
