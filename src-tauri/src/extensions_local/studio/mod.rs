pub mod commands;
pub mod database;
pub mod executor;

pub fn is_manual_approval(_approval_id: &str, _session_id: Option<&str>) -> bool {
  false
}
