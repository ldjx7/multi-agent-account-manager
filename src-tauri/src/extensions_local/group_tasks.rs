use crate::session_manager::SessionManager;
use crate::storage::{
  AccountKey, GroupAutomationConfig, GroupMediaAttachment, GroupRelayTemplate,
  GroupRelayTemplateStep, GroupTaskCard, GroupTaskCardStatus, TaskDeliverable,
};
use crate::ManagerSnapshot;
use std::sync::Arc;
use tauri::{AppHandle, Manager};

pub async fn is_group_automation_allowed(_app: &AppHandle) -> bool {
  true
}

pub fn clean_task_card_title(raw: &str) -> String {
  let collapsed = raw.split_whitespace().collect::<Vec<_>>().join(" ");
  let trimmed = collapsed.trim();
  let mut chars = trimmed.chars();
  let head: String = chars.by_ref().take(48).collect();
  if chars.next().is_some() {
    format!("{head}…")
  } else {
    head
  }
}

pub fn extract_deliverables_from_reply(
  _content: &str,
  media: &[GroupMediaAttachment],
  owner: Option<&AccountKey>,
  owner_name: &str,
  now_ms: u64,
) -> Vec<TaskDeliverable> {
  media
    .iter()
    .filter(|m| {
      m.name.as_deref().is_some_and(|s| !s.trim().is_empty())
        || !m.url.trim().is_empty()
        || m.local_path.as_deref().is_some_and(|p| !p.trim().is_empty())
    })
    .map(|m| {
      let path_or_url = m
        .local_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(m.url.trim())
        .to_string();
      let label = m
        .name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&m.kind)
        .to_string();
      TaskDeliverable {
        id: format!("deliv_{}", uuid::Uuid::new_v4().simple()),
        kind: m.kind.clone(),
        label,
        path_or_url,
        from_member: owner.cloned(),
        from_name: owner_name.to_string(),
        created_at_ms: now_ms,
      }
    })
    .collect()
}

fn now_ms() -> u64 {
  std::time::SystemTime::now()
    .duration_since(std::time::UNIX_EPOCH)
    .map(|d| d.as_millis() as u64)
    .unwrap_or(0)
}

#[tauri::command]
pub async fn upsert_group_task_card(
  app: AppHandle,
  group_id: String,
  card: GroupTaskCard,
) -> Result<ManagerSnapshot, String> {
  let mgr = app.state::<Arc<SessionManager>>().inner().clone();
  let mut locked = mgr.inner.lock().await;
  let g = locked
    .store
    .group_chats
    .iter_mut()
    .find(|g| g.id == group_id)
    .ok_or_else(|| "未找到目标群聊".to_string())?;
  let mut next = card;
  if next.id.trim().is_empty() {
    next.id = format!("card_{}", uuid::Uuid::new_v4().simple());
  }
  if next.created_at_ms == 0 {
    next.created_at_ms = now_ms();
  }
  next.updated_at_ms = now_ms();
  if let Some(pos) = g.task_cards.iter().position(|c| c.id == next.id) {
    g.task_cards[pos] = next;
  } else {
    g.task_cards.push(next);
  }
  let _ = locked.persist_metadata();
  drop(locked);
  Ok(mgr.get_snapshot().await)
}

#[tauri::command]
pub async fn update_group_task_card_status(
  app: AppHandle,
  group_id: String,
  card_id: String,
  status: GroupTaskCardStatus,
) -> Result<ManagerSnapshot, String> {
  let mgr = app.state::<Arc<SessionManager>>().inner().clone();
  let mut locked = mgr.inner.lock().await;
  let g = locked
    .store
    .group_chats
    .iter_mut()
    .find(|g| g.id == group_id)
    .ok_or_else(|| "未找到目标群聊".to_string())?;
  let card = g
    .task_cards
    .iter_mut()
    .find(|c| c.id == card_id)
    .ok_or_else(|| "未找到任务卡".to_string())?;
  card.status = status;
  card.updated_at_ms = now_ms();
  let _ = locked.persist_metadata();
  drop(locked);
  Ok(mgr.get_snapshot().await)
}

#[tauri::command]
pub async fn delete_group_task_card(
  app: AppHandle,
  group_id: String,
  card_id: String,
) -> Result<ManagerSnapshot, String> {
  let mgr = app.state::<Arc<SessionManager>>().inner().clone();
  let mut locked = mgr.inner.lock().await;
  let g = locked
    .store
    .group_chats
    .iter_mut()
    .find(|g| g.id == group_id)
    .ok_or_else(|| "未找到目标群聊".to_string())?;
  g.task_cards.retain(|c| c.id != card_id);
  let _ = locked.persist_metadata();
  drop(locked);
  Ok(mgr.get_snapshot().await)
}

#[tauri::command]
pub async fn save_task_as_relay_template(
  app: AppHandle,
  group_id: String,
  card_id: String,
  template_name: String,
) -> Result<ManagerSnapshot, String> {
  let mgr = app.state::<Arc<SessionManager>>().inner().clone();
  let mut locked = mgr.inner.lock().await;
  let g = locked
    .store
    .group_chats
    .iter_mut()
    .find(|g| g.id == group_id)
    .ok_or_else(|| "未找到目标群聊".to_string())?;
  let card = g
    .task_cards
    .iter()
    .find(|c| c.id == card_id)
    .cloned()
    .ok_or_else(|| "未找到任务卡".to_string())?;
  let name = if template_name.trim().is_empty() {
    card.title.clone()
  } else {
    template_name.trim().to_string()
  };
  let now = now_ms();
  let mut steps = Vec::new();
  if let Some(owner) = card.current_owner.clone().or_else(|| g.members.first().cloned()) {
    let stage_prompt = if !card.step_label.trim().is_empty() {
      card.step_label.trim().to_string()
    } else {
      card.title.clone()
    };
    let expected_deliverable = card
      .deliverables
      .last()
      .map(|d| d.label.clone())
      .unwrap_or_default();
    steps.push(GroupRelayTemplateStep {
      member: owner,
      stage_prompt,
      expected_deliverable,
    });
  }
  let tpl = GroupRelayTemplate {
    id: format!("tpl_{}", uuid::Uuid::new_v4().simple()),
    name,
    description: card.step_label.clone(),
    steps,
    created_at_ms: now,
    updated_at_ms: now,
  };
  g.relay_templates.push(tpl);
  let _ = locked.persist_metadata();
  drop(locked);
  Ok(mgr.get_snapshot().await)
}

#[tauri::command]
pub async fn save_group_relay_template(
  app: AppHandle,
  group_id: String,
  template: GroupRelayTemplate,
) -> Result<ManagerSnapshot, String> {
  let mgr = app.state::<Arc<SessionManager>>().inner().clone();
  let mut locked = mgr.inner.lock().await;
  let g = locked
    .store
    .group_chats
    .iter_mut()
    .find(|g| g.id == group_id)
    .ok_or_else(|| "未找到目标群聊".to_string())?;
  let now = now_ms();
  let mut next = template;
  if next.id.trim().is_empty() {
    next.id = format!("tpl_{}", uuid::Uuid::new_v4().simple());
  }
  if next.created_at_ms == 0 {
    next.created_at_ms = now;
  }
  next.updated_at_ms = now;
  if let Some(pos) = g.relay_templates.iter().position(|t| t.id == next.id) {
    g.relay_templates[pos] = next;
  } else {
    g.relay_templates.push(next);
  }
  let _ = locked.persist_metadata();
  drop(locked);
  Ok(mgr.get_snapshot().await)
}

#[tauri::command]
pub async fn delete_group_relay_template(
  app: AppHandle,
  group_id: String,
  template_id: String,
) -> Result<ManagerSnapshot, String> {
  let mgr = app.state::<Arc<SessionManager>>().inner().clone();
  let mut locked = mgr.inner.lock().await;
  let g = locked
    .store
    .group_chats
    .iter_mut()
    .find(|g| g.id == group_id)
    .ok_or_else(|| "未找到目标群聊".to_string())?;
  g.relay_templates.retain(|t| t.id != template_id);
  let _ = locked.persist_metadata();
  drop(locked);
  Ok(mgr.get_snapshot().await)
}

#[tauri::command]
pub async fn update_group_automation(
  app: AppHandle,
  group_id: String,
  automation: GroupAutomationConfig,
) -> Result<ManagerSnapshot, String> {
  let mgr = app.state::<Arc<SessionManager>>().inner().clone();
  let mut locked = mgr.inner.lock().await;
  let g = locked
    .store
    .group_chats
    .iter_mut()
    .find(|g| g.id == group_id)
    .ok_or_else(|| "未找到目标群聊".to_string())?;
  g.automation = automation;
  let _ = locked.persist_metadata();
  drop(locked);
  Ok(mgr.get_snapshot().await)
}

#[tauri::command]
pub async fn trigger_group_daily_report(
  app: AppHandle,
  group_id: String,
) -> Result<ManagerSnapshot, String> {
  let mgr = app.state::<Arc<SessionManager>>().inner().clone();
  let (group_name, total_cards, done_cards, active_cards) = {
    let locked = mgr.inner.lock().await;
    let g = locked
      .store
      .group_chats
      .iter()
      .find(|g| g.id == group_id)
      .ok_or_else(|| "未找到目标群聊".to_string())?;
    let total = g.task_cards.len();
    let done = g
      .task_cards
      .iter()
      .filter(|c| matches!(c.status, GroupTaskCardStatus::Done))
      .count();
    let active = total.saturating_sub(done);
    (g.name.clone(), total, done, active)
  };
  let summary = format!(
    "[群日报 · {group_name}] 任务卡总计 {total_cards} 项，已完成 {done_cards} 项，进行中/待处理 {active_cards} 项。"
  );
  let _ = mgr
    .append_group_shared_context(group_id, summary)
    .await;
  Ok(mgr.get_snapshot().await)
}
