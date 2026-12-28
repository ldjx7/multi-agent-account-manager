use crate::session_manager::SessionManager;
use crate::storage::GroupTaskCardStatus;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex as StdMutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::AppHandle;

static SCHEDULER_STOP: AtomicBool = AtomicBool::new(false);
static SCHEDULER_RUNNING: AtomicBool = AtomicBool::new(false);
static SENT_DAILY_REPORTS: OnceLock<StdMutex<HashSet<String>>> = OnceLock::new();
static SENT_STALL_REMINDERS: OnceLock<StdMutex<HashMap<String, u64>>> = OnceLock::new();

fn daily_sent_set() -> &'static StdMutex<HashSet<String>> {
  SENT_DAILY_REPORTS.get_or_init(|| StdMutex::new(HashSet::new()))
}

fn stall_sent_map() -> &'static StdMutex<HashMap<String, u64>> {
  SENT_STALL_REMINDERS.get_or_init(|| StdMutex::new(HashMap::new()))
}

fn now_ms() -> u64 {
  SystemTime::now()
    .duration_since(UNIX_EPOCH)
    .map(|d| d.as_millis() as u64)
    .unwrap_or(0)
}

#[cfg(target_os = "windows")]
fn local_tz_offset_secs() -> i64 {
  #[repr(C)]
  struct SystemTimeWin {
    w_year: u16,
    w_month: u16,
    w_day_of_week: u16,
    w_day: u16,
    w_hour: u16,
    w_minute: u16,
    w_second: u16,
    w_milliseconds: u16,
  }
  #[repr(C)]
  struct TimeZoneInformation {
    bias: i32,
    standard_name: [u16; 32],
    standard_date: SystemTimeWin,
    standard_bias: i32,
    daylight_name: [u16; 32],
    daylight_date: SystemTimeWin,
    daylight_bias: i32,
  }
  #[link(name = "kernel32")]
  extern "system" {
    fn GetTimeZoneInformation(lp_time_zone_information: *mut TimeZoneInformation) -> u32;
  }
  let mut tzi = std::mem::MaybeUninit::<TimeZoneInformation>::zeroed();
  let mode = unsafe { GetTimeZoneInformation(tzi.as_mut_ptr()) };
  if mode == u32::MAX {
    return 8 * 3600;
  }
  let tzi = unsafe { tzi.assume_init() };
  let total_bias_mins = match mode {
    2 => tzi.bias + tzi.daylight_bias,
    1 => tzi.bias + tzi.standard_bias,
    _ => tzi.bias,
  };
  -(total_bias_mins as i64) * 60
}

#[cfg(not(target_os = "windows"))]
fn local_tz_offset_secs() -> i64 {
  8 * 3600
}

fn local_day_and_hhmm() -> (String, String) {
  let utc_secs = SystemTime::now()
    .duration_since(UNIX_EPOCH)
    .map(|d| d.as_secs() as i64)
    .unwrap_or(0);
  let local_secs = utc_secs.saturating_add(local_tz_offset_secs()).max(0) as u64;
  let days = local_secs / 86400;
  let day_secs = local_secs % 86400;
  let hh = day_secs / 3600;
  let mm = (day_secs % 3600) / 60;
  (format!("d{days}"), format!("{hh:02}:{mm:02}"))
}

fn should_fire_daily_report(hhmm: &str, target: &str) -> bool {
  let target = target.trim();
  target.len() == 5 && hhmm >= target
}

fn in_dnd_window(hhmm: &str, start: &str, end: &str) -> bool {
  if start.len() != 5 || end.len() != 5 {
    return false;
  }
  if start <= end {
    hhmm >= start && hhmm <= end
  } else {
    hhmm >= start || hhmm <= end
  }
}

pub fn spawn_scheduler(_app: AppHandle, mgr: Arc<SessionManager>) {
  if SCHEDULER_RUNNING.swap(true, Ordering::AcqRel) {
    return;
  }
  SCHEDULER_STOP.store(false, Ordering::Relaxed);
  tokio::spawn(async move {
    loop {
      tokio::time::sleep(Duration::from_secs(20)).await;
      if SCHEDULER_STOP.load(Ordering::Relaxed) {
        break;
      }
      run_tick(&mgr).await;
    }
    SCHEDULER_RUNNING.store(false, Ordering::Release);
  });
}

pub fn stop_scheduler() {
  SCHEDULER_STOP.store(true, Ordering::Relaxed);
}

async fn run_tick(mgr: &Arc<SessionManager>) {
  let (day_key, hhmm) = local_day_and_hhmm();
  let now = now_ms();
  let mut pending_snippets: Vec<(String, String)> = Vec::new();

  {
    let locked = mgr.inner.lock().await;
    for g in &locked.store.group_chats {
      let auto = &g.automation;
      if auto.dnd_enabled && in_dnd_window(&hhmm, &auto.dnd_start, &auto.dnd_end) {
        continue;
      }

      if auto.daily_report_enabled && should_fire_daily_report(&hhmm, &auto.daily_report_time) {
        let dedup_key = format!("{}::{}", g.id, day_key);
        let should_send = daily_sent_set()
          .lock()
          .map(|mut s| s.insert(dedup_key))
          .unwrap_or(false);
        if should_send {
          let total = g.task_cards.len();
          let done = g
            .task_cards
            .iter()
            .filter(|c| matches!(c.status, GroupTaskCardStatus::Done))
            .count();
          let active = total.saturating_sub(done);
          pending_snippets.push((
            g.id.clone(),
            format!(
              "[定时群日报 · {}] 任务卡总计 {total} 项，已完成 {done} 项，进行中/待处理 {active} 项。",
              g.name
            ),
          ));
        }
      }

      if auto.stall_remind_enabled && auto.stall_remind_mins > 0 {
        let threshold_ms = (auto.stall_remind_mins as u64).saturating_mul(60_000);
        for card in &g.task_cards {
          if matches!(card.status, GroupTaskCardStatus::Done) {
            continue;
          }
          if now.saturating_sub(card.updated_at_ms) >= threshold_ms {
            let remind_key = format!("{}::{}", g.id, card.id);
            let last_reminded = stall_sent_map()
              .lock()
              .ok()
              .and_then(|m| m.get(&remind_key).copied())
              .unwrap_or(0);
            if now.saturating_sub(last_reminded) >= threshold_ms {
              if let Ok(mut m) = stall_sent_map().lock() {
                m.insert(remind_key, now);
              }
              pending_snippets.push((
                g.id.clone(),
                format!(
                  "[任务卡巡检提醒] 「{}」已超过 {} 分钟未更新，当前负责：{}。",
                  card.title,
                  auto.stall_remind_mins,
                  if card.current_owner_name.is_empty() {
                    "未分配"
                  } else {
                    &card.current_owner_name
                  }
                ),
              ));
            }
          }
        }
      }
    }
  }

  for (gid, snippet) in pending_snippets {
    let _ = mgr.append_group_shared_context(gid, snippet).await;
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn daily_report_and_dnd_helpers() {
    assert!(!should_fire_daily_report("08:59", "09:00"));
    assert!(should_fire_daily_report("09:00", "09:00"));
    assert!(should_fire_daily_report("09:02", "09:00"));
    assert!(!should_fire_daily_report("09:00", ""));
    assert!(in_dnd_window("23:30", "23:00", "08:00"));
    assert!(in_dnd_window("07:59", "23:00", "08:00"));
    assert!(!in_dnd_window("12:00", "23:00", "08:00"));
  }
}
