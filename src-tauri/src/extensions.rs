#[cfg(has_local_extensions)]
#[path = "extensions_local/mod.rs"]
mod local;

#[cfg_attr(not(has_local_extensions), allow(dead_code))]
pub struct InboundRemoteToolCall {
  pub call_id: String,
  pub source_device_id: String,
  pub tool: String,
  pub args: serde_json::Value,
  pub approved_by_user: bool,
}

pub fn is_remote_control_sync_allowed(sync_url: &str) -> bool {
  #[cfg(has_local_extensions)]
  {
    local::remote_control::is_official_sync_server(sync_url)
  }
  #[cfg(not(has_local_extensions))]
  {
    let _ = sync_url;
    false
  }
}

pub async fn verify_remote_control_sync_access(
  app: &tauri::AppHandle,
  sync_url: &str,
) -> Result<(), String> {
  #[cfg(has_local_extensions)]
  {
    local::remote_control::verify_access(app, sync_url).await
  }
  #[cfg(not(has_local_extensions))]
  {
    let _ = (app, sync_url);
    Err("当前同步服务暂不支持远程指令控制电脑，仅支持同步账号、Cookie、代理池与聊天记录".to_string())
  }
}

#[cfg_attr(not(has_local_extensions), allow(dead_code))]
pub fn spawn_inbound_remote_tool_call(
  app: tauri::AppHandle,
  webdav: crate::storage::WebDavConfig,
  rt: std::sync::Arc<crate::self_hosted_sync::SelfHostedRealtimeRuntime>,
  cu_settings: crate::storage::ComputerUseSettings,
  local_dev_id: String,
  call: InboundRemoteToolCall,
) {
  #[cfg(has_local_extensions)]
  {
    local::remote_control::spawn_inbound_tool_call(app, webdav, rt, cu_settings, local_dev_id, call);
  }
  #[cfg(not(has_local_extensions))]
  {
    let _ = (app, webdav, rt, cu_settings, local_dev_id, call);
  }
}

pub async fn is_group_automation_available(app: &tauri::AppHandle) -> bool {
  #[cfg(has_local_extensions)]
  {
    local::group_tasks::is_group_automation_allowed(app).await
  }
  #[cfg(not(has_local_extensions))]
  {
    let _ = app;
    false
  }
}

pub async fn start_pro_background_services(
  app: tauri::AppHandle,
  mgr: std::sync::Arc<crate::session_manager::SessionManager>,
) {
  #[cfg(has_local_extensions)]
  {
    local::start_background_services(app, mgr).await;
  }
  #[cfg(not(has_local_extensions))]
  {
    let _ = (app, mgr);
  }
}

pub fn clean_task_card_title(raw: &str) -> String {
  #[cfg(has_local_extensions)]
  {
    local::group_tasks::clean_task_card_title(raw)
  }
  #[cfg(not(has_local_extensions))]
  {
    let _ = raw;
    String::new()
  }
}

pub fn extract_deliverables_from_reply(
  content: &str,
  media: &[crate::storage::GroupMediaAttachment],
  owner: Option<&crate::storage::AccountKey>,
  owner_name: &str,
  now_ms: u64,
) -> Vec<crate::storage::TaskDeliverable> {
  #[cfg(has_local_extensions)]
  {
    local::group_tasks::extract_deliverables_from_reply(content, media, owner, owner_name, now_ms)
  }
  #[cfg(not(has_local_extensions))]
  {
    let _ = (content, media, owner, owner_name, now_ms);
    Vec::new()
  }
}

pub fn is_studio_manual_approval(approval_id: &str, session_id: Option<&str>) -> bool {
  #[cfg(has_local_extensions)]
  {
    local::studio::is_manual_approval(approval_id, session_id)
  }
  #[cfg(not(has_local_extensions))]
  {
    let _ = (approval_id, session_id);
    false
  }
}

pub fn register_plugins(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
  #[cfg(has_local_extensions)]
  {
    local::register_plugins(builder)
  }
  #[cfg(not(has_local_extensions))]
  {
    builder
  }
}

pub async fn sync_restored_local_gateway(
  app: tauri::AppHandle,
  mgr: std::sync::Arc<crate::session_manager::SessionManager>,
  enabled: bool,
) {
  #[cfg(all(has_local_extensions, desktop))]
  {
    if enabled {
      local::local_gateway::start_if_enabled(app, mgr).await;
    } else {
      local::local_gateway::stop_global();
    }
  }
  #[cfg(not(all(has_local_extensions, desktop)))]
  {
    let _ = (app, mgr, enabled);
  }
}

pub async fn is_fingerprint_browser_available(app: &tauri::AppHandle) -> bool {
  #[cfg(all(desktop, has_local_extensions))]
  {
    use tauri::Manager;
    let Some(lic) = app.try_state::<std::sync::Arc<local::license::ProLicenseManager>>() else {
      return false;
    };
    lic.verify_feature("social_fp").await.is_ok()
  }
  #[cfg(not(all(desktop, has_local_extensions)))]
  {
    let _ = app;
    false
  }
}

pub async fn get_plugin_fingerprint_env_status(
  app: &tauri::AppHandle,
) -> crate::agent_plugins::PluginFingerprintEnvStatus {
  #[cfg(all(desktop, has_local_extensions))]
  {
    use tauri::Manager;
    let Some(lic) = app.try_state::<std::sync::Arc<local::license::ProLicenseManager>>() else {
      return crate::agent_plugins::PluginFingerprintEnvStatus {
        pro_enabled: true,
        license_active: false,
        kernel_installed: false,
        is_fingerprint_chromium: false,
        kernel_label: None,
        reason: Some("指纹浏览器授权尚未激活，请在设置中完成授权后再使用指纹浏览器登录".to_string()),
      };
    };
    if let Err(err) = lic.verify_feature("social_fp").await {
      return crate::agent_plugins::PluginFingerprintEnvStatus {
        pro_enabled: true,
        license_active: false,
        kernel_installed: false,
        is_fingerprint_chromium: false,
        kernel_label: None,
        reason: Some(err),
      };
    }
    let Some(pro) = app.try_state::<std::sync::Arc<local::store::ProSocialManager>>() else {
      return crate::agent_plugins::PluginFingerprintEnvStatus {
        pro_enabled: true,
        license_active: true,
        kernel_installed: false,
        is_fingerprint_chromium: false,
        kernel_label: None,
        reason: Some("指纹浏览器模块尚未就绪".to_string()),
      };
    };
    let fp_state = pro.get_fp_browser_state().await;
    let kernel_installed = fp_state
      .kernel
      .detected_path
      .as_deref()
      .is_some_and(|p| !p.trim().is_empty());
    let reason = if !kernel_installed {
      Some("未检测到指纹浏览器内核，请点击「一键下载指纹浏览器」安装后再登录".to_string())
    } else if !fp_state.kernel.is_fingerprint_chromium {
      Some("当前仅为普通浏览器内核，建议点击「一键下载指纹浏览器」切换为专用指纹 Chromium 以降低 Google 风控".to_string())
    } else {
      None
    };
    crate::agent_plugins::PluginFingerprintEnvStatus {
      pro_enabled: true,
      license_active: true,
      kernel_installed,
      is_fingerprint_chromium: fp_state.kernel.is_fingerprint_chromium,
      kernel_label: Some(fp_state.kernel.kernel_label),
      reason,
    }
  }
  #[cfg(not(all(desktop, has_local_extensions)))]
  {
    let _ = app;
    crate::agent_plugins::PluginFingerprintEnvStatus {
      pro_enabled: false,
      license_active: false,
      kernel_installed: false,
      is_fingerprint_chromium: false,
      kernel_label: None,
      reason: Some("当前构建未内置指纹浏览器模块，请使用完整桌面版或展开下方手动导入 Cookie".to_string()),
    }
  }
}

pub async fn download_plugin_fingerprint_kernel(
  app: &tauri::AppHandle,
) -> Result<crate::agent_plugins::PluginFingerprintEnvStatus, String> {
  #[cfg(all(desktop, has_local_extensions))]
  {
    use tauri::Manager;
    let lic = app
      .try_state::<std::sync::Arc<local::license::ProLicenseManager>>()
      .ok_or_else(|| "指纹浏览器授权尚未激活，请先在设置中完成授权".to_string())?;
    lic.verify_feature("social_fp").await?;
    let pro = app
      .try_state::<std::sync::Arc<local::store::ProSocialManager>>()
      .ok_or_else(|| "指纹浏览器模块未初始化".to_string())?;
    let app_data_dir = app
      .path()
      .app_data_dir()
      .map_err(|e| format!("获取应用数据目录失败: {e}"))?;
    let kernel_path = local::fp_browser::download_fingerprint_kernel(app, &app_data_dir).await?;
    let _ = pro.save_fp_browser_kernel_path(Some(kernel_path)).await?;
    Ok(get_plugin_fingerprint_env_status(app).await)
  }
  #[cfg(not(all(desktop, has_local_extensions)))]
  {
    let _ = app;
    Err("当前构建未内置指纹浏览器模块，无法自动下载内核".to_string())
  }
}

pub async fn open_plugin_account_in_fingerprint_browser(
  app: &tauri::AppHandle,
  mgr: &std::sync::Arc<crate::session_manager::SessionManager>,
  provider_id: &str,
  account_uuid: &str,
) -> Result<crate::agent_plugins::PluginFingerprintLaunchResult, String> {
  #[cfg(all(desktop, has_local_extensions))]
  {
    use tauri::Manager;
    let lic = app
      .try_state::<std::sync::Arc<local::license::ProLicenseManager>>()
      .ok_or_else(|| "指纹浏览器授权尚未激活，请先在设置中完成授权".to_string())?;
    lic.verify_feature("social_fp").await?;
    let pro = app
      .try_state::<std::sync::Arc<local::store::ProSocialManager>>()
      .ok_or_else(|| "指纹浏览器模块未初始化".to_string())?;

    let clean_provider = provider_id.trim().to_ascii_lowercase();
    let clean_uuid = account_uuid.trim().to_string();
    let pid = crate::providers::ProviderId::parse(&clean_provider)
      .filter(|p| p.is_plugin())
      .ok_or_else(|| "仅支持为插件账号启用指纹浏览器容器".to_string())?;
    let spec = crate::providers::resolve_provider(&pid)
      .ok_or_else(|| "未找到对应的插件服务配置".to_string())?;
    let acc = mgr
      .get_account_record(&pid, &clean_uuid)
      .await
      .ok_or_else(|| "未找到对应账号".to_string())?;

    let target_url = if acc.auth_state != crate::storage::AuthState::Authenticated {
      spec
        .info
        .login_url
        .clone()
        .filter(|u| !u.trim().is_empty())
        .unwrap_or_else(|| spec.info.entry_url.clone())
    } else {
      spec.info.entry_url.clone()
    };

    let fp_state = pro.get_fp_browser_state().await;
    if fp_state
      .kernel
      .detected_path
      .as_deref()
      .map(|p| p.trim().is_empty())
      .unwrap_or(true)
    {
      return Err("未安装指纹浏览器内核，请点击「一键下载指纹浏览器」完成安装后再登录".to_string());
    }
    let existing = fp_state.profiles.iter().find(|p| {
      p.bound_accounts
        .iter()
        .any(|b| b.provider_id == clean_provider && b.account_uuid == clean_uuid)
    });

    let (slot_id, profile_name) = if let Some(slot) = existing {
      (slot.id.clone(), slot.name.clone())
    } else {
      let sid = format!("plugin-fp-{}", clean_uuid.replace('-', ""));
      let name = format!("{} · {}", spec.info.short_name, acc.alias);
      if pro.get_profile(&sid).await.is_none() {
        let profile = local::storage_types::SocialFingerprintProfile {
          id: sid.clone(),
          name: name.clone(),
          platform: "multi".to_string(),
          transport_mode: "browser".to_string(),
          protocol_config: None,
          start_url: target_url.clone(),
          seed: 0,
          os: if cfg!(target_os = "windows") {
            "windows".to_string()
          } else if cfg!(target_os = "macos") {
            "macos".to_string()
          } else {
            "linux".to_string()
          },
          language: "en-US".to_string(),
          timezone: acc
            .timezone
            .clone()
            .filter(|t| !t.trim().is_empty())
            .unwrap_or_else(|| "America/New_York".to_string()),
          user_agent: None,
          screen_width: 1440,
          screen_height: 900,
          proxy_pool_id: acc.proxy_pool_id.clone(),
          proxy_url: acc.proxy_url.clone(),
          webrtc_policy: "disable_non_proxied_udp".to_string(),
          notes: format!("插件 {} 专属指纹容器", spec.info.name),
          created_at_ms: 0,
          last_opened_at_ms: None,
          bound_accounts: Vec::new(),
          shared_container_id: None,
        };
        pro.upsert_social_profile(profile).await?;
      }
      pro
        .bind_slot_account(
          sid.clone(),
          clean_provider,
          clean_uuid,
          acc.alias.clone(),
          target_url.clone(),
        )
        .await?;
      (sid, name)
    };

    let match_hosts = spec.allowed_hosts.clone();
    let (_, tab) = pro
      .open_slot_tab(mgr, slot_id.clone(), target_url.clone(), match_hosts)
      .await?;

    Ok(crate::agent_plugins::PluginFingerprintLaunchResult {
      slot_id,
      profile_name,
      target_url,
      tab_id: Some(tab.id),
    })
  }
  #[cfg(not(all(desktop, has_local_extensions)))]
  {
    let _ = (app, mgr, provider_id, account_uuid);
    Err("当前构建未内置指纹浏览器模块，请使用完整桌面版或手动导入 Cookie".to_string())
  }
}

pub async fn sync_plugin_account_cookies_from_fingerprint_browser(
  app: &tauri::AppHandle,
  mgr: &std::sync::Arc<crate::session_manager::SessionManager>,
  provider_id: &str,
  account_uuid: &str,
) -> Result<usize, String> {
  #[cfg(all(desktop, has_local_extensions))]
  {
    use tauri::Manager;
    let lic = app
      .try_state::<std::sync::Arc<local::license::ProLicenseManager>>()
      .ok_or_else(|| "指纹浏览器授权尚未激活，请先在设置中完成授权".to_string())?;
    lic.verify_feature("social_fp").await?;
    let pro = app
      .try_state::<std::sync::Arc<local::store::ProSocialManager>>()
      .ok_or_else(|| "指纹浏览器模块未初始化".to_string())?;

    let clean_provider = provider_id.trim().to_ascii_lowercase();
    let clean_uuid = account_uuid.trim().to_string();
    let fp_state = pro.get_fp_browser_state().await;
    let slot_id = fp_state
      .profiles
      .iter()
      .find(|p| {
        p.bound_accounts
          .iter()
          .any(|b| b.provider_id == clean_provider && b.account_uuid == clean_uuid)
      })
      .map(|p| p.id.clone())
      .or_else(|| {
        let fallback = format!("plugin-fp-{}", clean_uuid.replace('-', ""));
        fp_state
          .profiles
          .iter()
          .any(|p| p.id == fallback)
          .then_some(fallback)
      })
      .ok_or_else(|| "该插件账号尚未在指纹浏览器中打开，请先点击「打开指纹浏览器登录」".to_string())?;

    let res = pro
      .extract_slot_account_cookies(app, mgr, slot_id, clean_provider, clean_uuid)
      .await?;
    Ok(res.cookie_count)
  }
  #[cfg(not(all(desktop, has_local_extensions)))]
  {
    let _ = (app, mgr, provider_id, account_uuid);
    Err("当前构建未内置指纹浏览器模块，请使用完整桌面版或手动导入 Cookie".to_string())
  }
}

pub async fn execute_studio_mcp_tool(
  app: &tauri::AppHandle,
  mgr: &std::sync::Arc<crate::session_manager::SessionManager>,
  tool_name: &str,
  args: &serde_json::Value,
) -> Result<serde_json::Value, String> {
  #[cfg(has_local_extensions)]
  {
    local::studio::commands::execute_studio_tool(app, mgr, tool_name, args).await
  }
  #[cfg(not(has_local_extensions))]
  {
    let _ = (app, mgr, tool_name, args);
    Err("当前版本未启用创意工作台扩展".to_string())
  }
}

pub fn on_app_exit() {
  #[cfg(has_local_extensions)]
  local::on_app_exit();
}
