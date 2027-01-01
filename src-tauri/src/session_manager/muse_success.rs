//! Direct completion and remote sync can finish in either order. Only claim
//! a reply once, under the same InnerState lock as the timestamp update.
use std::collections::HashMap;

#[derive(Default)]
pub(super) struct MuseSuccesses {
  // MCP task handles are process-local. Never persist message IDs in accounts.
  replies: HashMap<(String, String), u64>,
}

impl MuseSuccesses {
  pub(super) fn claim(&mut self, account: &str, reply: &str, now: u64, window: u64) -> bool {
    self.replies.retain(|_, ts| now.saturating_sub(*ts) < window);
    // A malformed response must not suppress all subsequent unkeyed videos.
    if reply.trim().is_empty() {
      return true;
    }
    match self.replies.entry((account.to_owned(), reply.to_owned())) {
      std::collections::hash_map::Entry::Occupied(_) => false,
      std::collections::hash_map::Entry::Vacant(entry) => {
        entry.insert(now);
        true
      }
    }
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  const WEEK: u64 = 7 * 86_400_000;

  #[test]
  fn only_repeated_replies_on_the_same_account_are_suppressed() {
    for (first, second) in [(1_000, 1_000), (1_000, 6_000)] {
      let mut seen = MuseSuccesses::default();
      assert!(seen.claim("a", "original", first, WEEK));
      assert!(!seen.claim("a", "original", second, WEEK));
      assert!(!seen.claim("a", "original", second + 30_000, WEEK));
      assert!(seen.claim("a", "other", second + 30_000, WEEK));
      assert!(seen.claim("b", "original", second + 30_000, WEEK));
    }
  }

  #[test]
  fn missing_ids_do_not_merge_unrelated_replies() {
    let mut seen = MuseSuccesses::default();
    assert!(seen.claim("a", "", 1, WEEK));
    assert!(seen.claim("a", "", 1, WEEK));
    assert!(seen.replies.is_empty());
  }

  #[test]
  fn concurrent_claims_have_one_winner() {
    use std::sync::{Arc, Barrier, Mutex};
    let seen = Arc::new(Mutex::new(MuseSuccesses::default()));
    let start = Arc::new(Barrier::new(8));
    let workers: Vec<_> = (0..8).map(|_| {
      let (seen, start) = (seen.clone(), start.clone());
      std::thread::spawn(move || {
        start.wait();
        seen.lock().unwrap().claim("a", "r", 1, WEEK)
      })
    }).collect();
    assert_eq!(workers.into_iter().map(|t| t.join().unwrap()).filter(|won| *won).count(), 1);
  }

  #[test]
  fn duplicates_do_not_extend_retention() {
    let mut seen = MuseSuccesses::default();
    assert!(seen.claim("a", "r", 1, WEEK));
    assert!(!seen.claim("a", "r", WEEK, WEEK));
    assert!(seen.claim("a", "new", WEEK + 1, WEEK));
    assert_eq!(seen.replies.len(), 1);
  }
}
