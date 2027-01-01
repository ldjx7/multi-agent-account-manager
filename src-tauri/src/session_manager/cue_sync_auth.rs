//! A failed message read is not an account-level authentication check.
#[derive(Debug, PartialEq, Eq)]
pub(super) enum SessionCheck {
  Valid,
  Rejected,
  Unavailable,
}

#[derive(Debug, PartialEq, Eq)]
pub(super) enum Action {
  Ignore,
  LogOut,
  Report(&'static str),
}

pub(super) const SYNC_DENIED: &str = "Cue 账号校验通过，但消息同步未获授权。请检查会话权限。";
pub(super) const SYNC_UNVERIFIED: &str = "Cue 消息同步失败，暂时无法确认登录状态。请刷新连接状态。";

pub(super) fn decide(started: u64, active: Option<u64>, check: SessionCheck) -> Action {
  if active != Some(started) {
    return Action::Ignore;
  }
  match check {
    SessionCheck::Valid => Action::Report(SYNC_DENIED),
    SessionCheck::Unavailable => Action::Report(SYNC_UNVERIFIED),
    SessionCheck::Rejected => Action::LogOut,
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn denied_message_read_does_not_invalidate_verified_identity() {
    assert_eq!(decide(1, Some(1), SessionCheck::Valid), Action::Report(SYNC_DENIED));
  }

  #[test]
  fn rejected_identity_still_logs_out() {
    assert_eq!(decide(1, Some(1), SessionCheck::Rejected), Action::LogOut);
  }

  #[test]
  fn failed_network_check_is_inconclusive() {
    assert_eq!(decide(1, Some(1), SessionCheck::Unavailable), Action::Report(SYNC_UNVERIFIED));
  }

  #[test]
  fn stale_failures_never_overwrite_a_new_login_or_removed_account() {
    for state in [Some(2), None] {
      assert_eq!(decide(1, state, SessionCheck::Rejected), Action::Ignore);
      assert_eq!(decide(1, state, SessionCheck::Valid), Action::Ignore);
    }
  }
}
