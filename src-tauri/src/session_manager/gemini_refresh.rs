//! Only static reason codes reach the audit log. Never log the plugin response.
pub(super) const PROVIDER: &str = "plugin.community.gemini_pro";
pub(super) const PENDING: &str =
  "Gemini 页面信息不完整，暂时无法确认登录。请刷新连接状态，若网页要求登录再重新登录。";

// Only a known parser failure is inconclusive. HTTP rejections and future
// plugin errors must never silently acquire this exception.
pub(super) fn incomplete(provider: &str, message: &str) -> bool {
  provider == PROVIDER && message.trim().starts_with("未提取到 Gemini 会话令牌 (SNlM0e)")
}

pub(super) fn recheck(provider: &str, message: &str, was_authenticated: bool) -> bool {
  was_authenticated && incomplete(provider, message)
}

pub(super) fn reason(message: &str) -> &'static str {
  if message.contains("未提取到 Gemini 会话令牌") {
    "gemini_refresh_session_marker_missing"
  } else if message.contains("Gemini 登录态已失效") {
    "gemini_refresh_login_page"
  } else {
    "gemini_refresh_needs_auth"
  }
}

pub(super) fn is_current(started_with: u64, current: Option<u64>) -> bool {
  current == Some(started_with)
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn missing_marker_only_applies_to_this_plugin() {
    let marker = "未提取到 Gemini 会话令牌 (SNlM0e)，请重新登录";
    assert!(incomplete(PROVIDER, marker));
    assert!(!incomplete("plugin.other", marker));
  }

  #[test]
  fn only_a_previously_verified_session_gets_one_parser_recheck() {
    let msg = "未提取到 Gemini 会话令牌 (SNlM0e)，请重新登录";
    assert!(recheck(PROVIDER, msg, true));
    assert!(!recheck(PROVIDER, msg, false));
    assert!(!recheck(PROVIDER, &format!("HTTP 403: {msg}"), true));
    assert!(!recheck("plugin.other", msg, true));
  }

  #[test]
  fn login_and_access_denials_are_not_missing_markers() {
    for msg in ["Gemini 登录态已失效，请在网页或指纹浏览器中重新登录", "HTTP 401", "HTTP 403", "", "SNlM0e"] {
      assert!(!incomplete(PROVIDER, msg));
    }
  }

  #[test]
  fn an_older_failure_cannot_log_out_a_newer_import() {
    assert!(is_current(20, Some(20)));
    assert!(!is_current(20, Some(21)));
    assert!(!is_current(20, None));
  }

  #[test]
  fn audit_never_echoes_arbitrary_details() {
    assert_eq!(reason("Gemini 登录态已失效，请重新登录"), "gemini_refresh_login_page");
    assert_eq!(reason("未提取到 Gemini 会话令牌 (SNlM0e)"), "gemini_refresh_session_marker_missing");
    assert_eq!(reason("arbitrary user-specific data"), "gemini_refresh_needs_auth");
  }
}
