use crate::storage::AccountKey;
use serde::Deserialize;
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct CommanderWorkerStatus {
  pub quota_remaining_pct: Option<u8>,
  pub quota_depleted: bool,
  pub busy: bool,
  pub in_cooldown: bool,
  pub video_cooldown: bool,
  pub note_hint: Option<String>,
  pub completed_count: usize,
  pub activity_state: String,
}

impl CommanderWorkerStatus {
  pub fn is_empty(&self) -> bool {
    self.quota_remaining_pct.is_none()
      && !self.quota_depleted
      && !self.busy
      && !self.in_cooldown
      && !self.video_cooldown
      && self.completed_count == 0
      && self.activity_state.is_empty()
      && self.note_hint.as_deref().map(str::trim).unwrap_or("").is_empty()
  }

  pub fn summary_tags(&self, is_hark: bool) -> Vec<String> {
    let mut tags = Vec::new();
    if self.quota_depleted {
      tags.push("额度已耗尽-勿派重任务".to_string());
    } else if let Some(pct) = self.quota_remaining_pct {
      if !is_hark {
        tags.push(format!("剩余额度 {pct}%"));
      }
    }
    if self.video_cooldown && !is_hark {
      tags.push("视频冷却中-勿派视频".to_string());
    }
    if self.in_cooldown {
      tags.push("短暂冷却中".to_string());
    }
    match self.activity_state.as_str() {
      "working" => tags.push("执行中".to_string()),
      "thinking" => tags.push("排队思考中".to_string()),
      _ if self.busy => tags.push("当前忙碌".to_string()),
      _ => {}
    }
    if self.completed_count > 0 && !is_hark {
      tags.push(format!("已完成 {} 单", self.completed_count));
    }
    if let Some(note) = self.note_hint.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
      let clipped: String = note.chars().take(48).collect();
      tags.push(format!("适用/备注:{clipped}"));
    }
    tags
  }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommanderWorker {
  pub key: AccountKey,
  pub slot: String,
  pub alias: String,
  pub provider_short: String,
  pub display_tag: String,
  pub role: Option<String>,
  pub status: CommanderWorkerStatus,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommanderDispatch {
  pub id: String,
  pub target_member: AccountKey,
  pub target_slot: String,
  pub target_alias: String,
  pub target_display_tag: String,
  pub instruction: String,
  pub depends_on: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CommanderPlan {
  Dispatch {
    summary: String,
    tasks: Vec<CommanderDispatch>,
  },
  FinalAnswer(String),
}

#[derive(Debug, Deserialize)]
struct DispatchEnvelope {
  #[serde(default)]
  summary: Option<String>,
  tasks: Vec<DispatchItem>,
}

#[derive(Debug, Deserialize)]
struct DispatchItem {
  #[serde(default)]
  id: Option<String>,
  #[serde(default, alias = "target", alias = "name")]
  member: String,
  #[serde(default, alias = "instruction", alias = "prompt")]
  task: String,
  #[serde(default, alias = "dependsOn", alias = "after")]
  depends_on: Vec<String>,
}

const MAX_DISPATCHES_PER_ROUND: usize = 12;

pub fn slot_label(index: usize) -> String {
  if index < 26 {
    ((b'A' + index as u8) as char).to_string()
  } else {
    format!("M{}", index + 1)
  }
}

pub fn build_commander_system_instruction(
  round: u8,
  max_rounds: u8,
  user_goal: &str,
  workers: &[CommanderWorker],
  is_hark: bool,
) -> String {
  build_commander_system_instruction_with_ledger(round, max_rounds, user_goal, workers, &[], is_hark)
}

pub fn build_commander_system_instruction_with_ledger(
  round: u8,
  max_rounds: u8,
  user_goal: &str,
  workers: &[CommanderWorker],
  active_ledger_topics: &[String],
  is_hark: bool,
) -> String {
  let goal_trim = user_goal.trim();
  if workers.is_empty() {
    return goal_trim.to_string();
  }

  let ledger_block = if active_ledger_topics.is_empty() {
    String::new()
  } else {
    let lines = active_ledger_topics
      .iter()
      .take(12)
      .map(|t| format!("- {}", t.trim()))
      .collect::<Vec<_>>()
      .join("\n");
    format!("\n\n当前团队已认领/进行中的任务台账（分配时严禁重复撞车）：\n{lines}")
  };

  let first_slot = workers[0].slot.as_str();
  if is_hark {
    let example_lines = if workers.len() >= 2 {
      let second_slot = workers[1].slot.as_str();
      format!(
        "@{first_slot}: 给协作者{first_slot}的具体分工内容与产出要求\n@{second_slot}: 给协作者{second_slot}的具体分工内容与产出要求"
      )
    } else {
      format!("@{first_slot}: 给协作者{first_slot}的具体分工内容与产出要求")
    };
    let roster = workers
      .iter()
      .map(|w| {
        let mut extras = Vec::new();
        if let Some(r) = w.role.as_deref().map(str::trim).filter(|r| !r.is_empty()) {
          extras.push(format!("擅长：{r}"));
        }
        extras.extend(w.status.summary_tags(true));
        if extras.is_empty() {
          format!("- 协作者{}", w.slot)
        } else {
          format!("- 协作者{}（{}）", w.slot, extras.join("；"))
        }
      })
      .collect::<Vec<_>>()
      .join("\n");

    return format!(
      "请帮我先把下面这个需求拆解成可并行推进的分工任务，分别交给我身边的同事去完成：\n\n需求：{goal_trim}\n\n可协助的同事：\n{roster}{ledger_block}\n\n请按以下要求整理分工：\n1. 这一步只需要你拆解任务并分配给他们，不要代替他们直接把全部成品写出来；优先把任务分配给空闲且状态正常的同事。\n2. 请直接用以下格式逐行写出每个人的具体任务与产出要求：\n{example_lines}\n3. 仅当用户只是纯打招呼（例如「你好」）而没有任何实际需求时，才直接简短回复。\n4. 不要自行访问外部链接或向用户弹出交互确认卡，直接拆解任务并按格式分配即可。"
    );
  }

  let worker_tag = |w: &CommanderWorker| -> String {
    let tag = w.display_tag.trim().trim_start_matches('@');
    if !tag.is_empty() {
      return tag.to_string();
    }
    let alias = w.alias.trim();
    if !alias.is_empty() {
      alias.to_string()
    } else {
      w.provider_short.trim().to_string()
    }
  };

  let first_tag = worker_tag(&workers[0]);
  let example_lines = if workers.len() >= 2 {
    let second_tag = worker_tag(&workers[1]);
    format!(
      "@{first_tag}: 给 {first_tag} 的具体分工内容与产出要求\n@{second_tag}: 给 {second_tag} 的具体分工内容与产出要求"
    )
  } else {
    format!("@{first_tag}: 给 {first_tag} 的具体分工内容与产出要求")
  };

  let roster = workers
    .iter()
    .map(|w| {
      let tag = worker_tag(w);
      let mut extras = Vec::new();
      if let Some(r) = w.role.as_deref().map(str::trim).filter(|r| !r.is_empty()) {
        extras.push(format!("分工：{r}"));
      }
      extras.extend(w.status.summary_tags(false));
      if extras.is_empty() {
        format!("- @{tag}")
      } else {
        format!("- @{tag}（{}）", extras.join(" | "))
      }
    })
    .collect::<Vec<_>>()
    .join("\n");

  format!(
    "请担任本次协作的任务统筹（第 {round}/{max_rounds} 轮），根据下方目标为团队成员拆解并分配子任务。\n\n用户目标：\n{goal_trim}\n\n可分配的协作者：\n{roster}{ledger_block}\n\n执行规则：\n1. 这一步请重点做好拆解与分工，不要代替协作者直接把最终成品全部写完；优先分配给额度充足且空闲的成员，避开额度耗尽或冷却中的成员。\n2. 并行分工请按下面格式为每位被分配任务的协作者单独写一行指令（原样保留 @ 后的完整成员标识，不要改用 A/B 等字母代号）：\n{example_lines}\n3. 如果子任务之间存在前后依赖（例如先产出脚本再交给下一位生成素材），可在末尾输出 ```dispatch JSON 块，每项支持 id、member、task、depends_on（如 {{\"id\":\"t2\",\"member\":\"@{first_tag}\",\"depends_on\":[\"t1\"],\"task\":\"基于 {{{{t1}}}} 继续处理\"}}），系统会自动按拓扑顺序分层执行。\n4. 仅当用户只是纯打招呼（例如「你好」）而没有任何实质任务时，才直接简短回复。\n5. 不要自行访问外部链接或向用户弹出交互确认卡，直接拆解任务并按格式分配即可。"
  )
}

pub fn build_worker_task_instruction(
  commander_alias: &str,
  user_goal: &str,
  subtask: &str,
  is_hark: bool,
) -> String {
  build_worker_task_instruction_with_ledger(commander_alias, user_goal, subtask, &[], is_hark)
}

pub fn build_worker_task_instruction_with_ledger(
  _commander_alias: &str,
  user_goal: &str,
  subtask: &str,
  peer_topics: &[String],
  is_hark: bool,
) -> String {
  let goal_clip: String = user_goal.trim().chars().take(1200).collect();
  let task_clip: String = subtask.trim().chars().take(6000).collect();
  let anti_collision = if peer_topics.is_empty() {
    String::new()
  } else {
    let lines = peer_topics
      .iter()
      .take(10)
      .map(|t| format!("- {}", t.trim()))
      .collect::<Vec<_>>()
      .join("\n");
    format!("\n\n[防撞车提醒：同组其他成员正在负责以下内容，请勿重复]\n{lines}")
  };
  if is_hark {
    format!(
      "整体需求：\n{goal_clip}\n\n请你重点完成下面这一部分任务：\n{task_clip}{anti_collision}\n\n不要向用户弹出交互确认卡或选择题；遇到需要登录、付费或受限拦截的网站请直接跳过并如实记录现状，直接输出最终整理结果。"
    )
  } else {
    format!(
      "整体目标：\n{goal_clip}\n\n你负责的专项子任务：\n{task_clip}{anti_collision}\n\n请专注完成你的子任务并给出清晰、完整的结果。不要向用户弹出交互确认卡或选择题；遇到需要登录、付费或受限拦截的网站请直接跳过并如实记录现状，直接输出最终整理结果。"
    )
  }
}

fn is_url_stop_char(ch: char) -> bool {
  ch.is_whitespace()
    || matches!(
      ch,
      '<' | '>'
        | '"'
        | '\''
        | '`'
        | '，'
        | '。'
        | '；'
        | '：'
        | '！'
        | '？'
        | '、'
        | '（'
        | '）'
        | '「'
        | '」'
        | '『'
        | '』'
        | '《'
        | '》'
        | '【'
        | '】'
    )
}

fn trim_bare_url_tail(raw: &str) -> (&str, &str) {
  let mut end = raw.len();
  while end > 0 {
    let ch = raw[..end].chars().next_back().unwrap();
    if matches!(ch, ',' | '.' | ';' | ':' | '!' | '?') {
      end -= ch.len_utf8();
      continue;
    }
    if ch == ')' {
      let opens = raw[..end].matches('(').count();
      let closes = raw[..end].matches(')').count();
      if closes > opens {
        end -= 1;
        continue;
      }
    }
    if ch == ']' {
      let opens = raw[..end].matches('[').count();
      let closes = raw[..end].matches(']').count();
      if closes > opens {
        end -= 1;
        continue;
      }
    }
    break;
  }
  (&raw[..end], &raw[end..])
}

pub fn neutralize_links_for_commander(raw: &str) -> String {
  let mut out = String::with_capacity(raw.len() + 32);
  let mut i = 0usize;
  let bytes = raw.as_bytes();
  let len = bytes.len();

  while i < len {
    if raw[i..].starts_with("```") {
      out.push_str("```");
      i += 3;
      if let Some(rel) = raw[i..].find("```") {
        out.push_str(&raw[i..i + rel + 3]);
        i += rel + 3;
      } else {
        out.push_str(&raw[i..]);
        break;
      }
      continue;
    }

    if bytes[i] == b'`' {
      out.push('`');
      i += 1;
      if let Some(rel) = raw[i..].find('`') {
        out.push_str(&raw[i..i + rel + 1]);
        i += rel + 1;
      } else {
        out.push_str(&raw[i..]);
        break;
      }
      continue;
    }

    if bytes[i] == b'[' {
      if let Some(close_bracket_rel) = raw[i + 1..].find(']') {
        let label = &raw[i + 1..i + 1 + close_bracket_rel];
        let after_bracket = i + 1 + close_bracket_rel + 1;
        if !label.contains('\n') && raw[after_bracket..].starts_with('(') {
          let url_start = after_bracket + 1;
          let rest = &raw[url_start..];
          if rest.starts_with("https://") || rest.starts_with("http://") {
            let mut paren_depth = 1usize;
            let mut url_end = None;
            for (rel_idx, ch) in rest.char_indices() {
              if ch.is_whitespace() || ch == '\n' {
                break;
              }
              if ch == '(' {
                paren_depth += 1;
              } else if ch == ')' {
                paren_depth -= 1;
                if paren_depth == 0 {
                  url_end = Some(rel_idx);
                  break;
                }
              }
            }
            if let Some(end_rel) = url_end {
              let url = &rest[..end_rel];
              let label_trim = label.trim();
              if label_trim.is_empty() {
                out.push('`');
                out.push_str(url);
                out.push('`');
              } else {
                out.push_str(label_trim);
                out.push_str("（`");
                out.push_str(url);
                out.push_str("`）");
              }
              i = url_start + end_rel + 1;
              continue;
            }
          }
        }
      }
    }

    if raw[i..].starts_with("https://") || raw[i..].starts_with("http://") {
      let rest = &raw[i..];
      let mut stop_rel = rest.len();
      for (rel_idx, ch) in rest.char_indices() {
        if is_url_stop_char(ch) {
          stop_rel = rel_idx;
          break;
        }
      }
      let (url, tail) = trim_bare_url_tail(&rest[..stop_rel]);
      if !url.is_empty() {
        out.push('`');
        out.push_str(url);
        out.push('`');
        out.push_str(tail);
        i += stop_rel;
        continue;
      }
    }

    let ch = raw[i..].chars().next().unwrap();
    out.push(ch);
    i += ch.len_utf8();
  }

  out
}

pub fn build_commander_synthesis_instruction(
  round: u8,
  max_rounds: u8,
  user_goal: &str,
  results: &[(String, String, Result<String, String>)],
  is_hark: bool,
) -> String {
  let goal_clip: String = user_goal.trim().chars().take(1000).collect();
  let mut parts = Vec::with_capacity(results.len());
  let per_worker_limit = (18_000usize / results.len().max(1)).clamp(3_000, 8_000);
  for (slot, label, res) in results {
    let header = if is_hark {
      format!("### 协作者{slot} 提交的内容")
    } else {
      let clean_label = label.trim().trim_start_matches('@');
      if clean_label.is_empty() {
        format!("### 协作者 @{slot} 产出")
      } else {
        format!("### @{clean_label} 产出")
      }
    };
    match res {
      Ok(txt) => {
        let trimmed_txt = txt.trim();
        let total_chars = trimmed_txt.chars().count();
        let mut body: String = trimmed_txt.chars().take(per_worker_limit).collect();
        if total_chars > per_worker_limit {
          body.push_str(&format!("\n...(共 {total_chars} 字，已按预算截取前 {per_worker_limit} 字)"));
        }
        let safe_body = neutralize_links_for_commander(&body);
        parts.push(format!("{header}\n{safe_body}"));
      }
      Err(err) => {
        parts.push(format!("{header}\n[执行失败: {err}]"));
      }
    }
  }
  let joined = parts.join("\n\n");
  let has_worker_media = results
    .iter()
    .any(|(_, _, r)| r.as_ref().is_ok_and(|t| t.contains("[已附带产出文件:")));
  let no_fetch_rule = "协作者提交内容中的网址仅供参考引用，汇总阶段严禁自行打开、访问或抓取这些链接，也不要向用户发起交互确认卡或额外工具授权；请直接基于已有文本与附件完成整理输出。";

  if is_hark {
    let media_note = if has_worker_media {
      "\n（附：上述协作者提交的媒体文件已随本消息一并附上，可直接查看分析。）"
    } else {
      ""
    };
    let round_hint = if round < max_rounds {
      "如果以上内容已经足以回应需求，请直接为我整合成最终完整的成品答案（此时不要再写 `@A:` 分配行）；只有当某位同事执行失败或仍缺关键信息时，才用 `@A: 补充任务` 格式单独追补一句。"
    } else {
      "请直接综合以上各位同事提交的内容，为我整理输出最终完整的成品答案（不要再写 `@A:` 分配行）。"
    };
    return format!(
      "原始需求：\n{goal_clip}\n\n各位协作者提交的内容如下：\n{joined}\n\n{round_hint}\n{no_fetch_rule}{media_note}"
    );
  }

  let first_example = results
    .first()
    .map(|(_, lbl, _)| lbl.trim().trim_start_matches('@'))
    .filter(|s| !s.is_empty())
    .unwrap_or("成员名");
  let media_note = if has_worker_media {
    "\n（注：协作者产出的图片/视频/文件已作为本轮附件同步传入你的输入/工作区，可直接读取、分析或进一步处理；若需继续交给其他成员处理，追派时也会自动传递这些附件。）"
  } else {
    ""
  };
  let round_hint = if round < max_rounds {
    format!(
      "当前为第 {round}/{max_rounds} 轮结果验收：若结果已齐备，请直接整合输出最终完整答案（不要再写 `@{first_example}:` 分配行）；仅当某位协作者执行失败或仍缺关键信息时，才用 `@{first_example}: 补充任务` 格式继续追派。"
    )
  } else {
    format!(
      "已达本轮协作上限（第 {round}/{max_rounds} 轮），请直接综合以上成员产出，向用户给出最终完整结论（不要再写 `@{first_example}:` 分配行）。"
    )
  };
  format!(
    "用户目标：\n{goal_clip}\n\n各协作者回传结果：\n{joined}\n\n{round_hint}\n{no_fetch_rule}{media_note}"
  )
}

fn strip_trailing_parens(raw: &str) -> &str {
  let trimmed = raw.trim();
  for (open, close) in [('（', '）'), ('(', ')')] {
    if trimmed.ends_with(close) {
      if let Some(pos) = trimmed.rfind(open) {
        let prefix = trimmed[..pos].trim();
        if !prefix.is_empty() {
          return prefix;
        }
      }
    }
  }
  trimmed
}

fn normalize_parens(raw: &str) -> String {
  raw.replace('（', "(").replace('）', ")")
}

fn match_worker<'a>(
  raw_name: &str,
  workers: &'a [CommanderWorker],
  commander_key: &AccountKey,
  allow_bare_slot: bool,
) -> Option<&'a CommanderWorker> {
  let trimmed = raw_name
    .trim()
    .trim_matches(['*', '_', '`'])
    .trim();
  if trimmed.is_empty() {
    return None;
  }

  let has_at = trimmed.starts_with('@');
  let clean = trimmed.trim_start_matches('@').trim();
  if clean.is_empty() {
    return None;
  }

  let norm_clean = normalize_parens(clean);
  if let Some(found) = workers.iter().find(|w| {
    if w.key == *commander_key {
      return false;
    }
    let tag = w.display_tag.trim().trim_start_matches('@');
    !tag.is_empty()
      && (tag.eq_ignore_ascii_case(clean)
        || normalize_parens(tag).eq_ignore_ascii_case(&norm_clean))
  }) {
    return Some(found);
  }

  let base_candidate = strip_trailing_parens(clean);
  let slot_candidate = if let Some(rest) = base_candidate.strip_prefix("协作者") {
    Some(rest.trim())
  } else if has_at || allow_bare_slot {
    Some(base_candidate)
  } else {
    None
  };

  // 1. Unique slot match (e.g. @A, 协作者A, @协作者A, or bare A when allow_bare_slot=true)
  if let Some(slot_cand) = slot_candidate {
    if !slot_cand.is_empty() {
      if let Some(found) = workers
        .iter()
        .find(|w| w.key != *commander_key && w.slot.eq_ignore_ascii_case(slot_cand))
      {
        return Some(found);
      }
    }
  }

  // 2. Exact alias match
  if let Some(found) = workers.iter().find(|w| {
    w.key != *commander_key
      && (w.alias.trim().eq_ignore_ascii_case(clean)
        || w.alias.trim().eq_ignore_ascii_case(base_candidate))
  }) {
    return Some(found);
  }

  // 3. Unique prefix match (e.g. Cue role name before "·" or partial unique prefix)
  let lower = base_candidate.to_ascii_lowercase();
  if lower.chars().count() >= 2 {
    let prefix_matches: Vec<&CommanderWorker> = workers
      .iter()
      .filter(|w| {
        if w.key == *commander_key {
          return false;
        }
        let a_trim = w.alias.trim();
        let a_low = a_trim.to_ascii_lowercase();
        !a_low.is_empty() && a_low.starts_with(&lower)
      })
      .collect();
    if prefix_matches.len() == 1 {
      return Some(prefix_matches[0]);
    }
  }
  None
}

fn strip_list_prefix(line: &str) -> &str {
  let mut s = line.trim_start();
  loop {
    let before = s;
    for marker in ["#### ", "### ", "## ", "# ", "- ", "* ", "• ", "> "] {
      if let Some(rest) = s.strip_prefix(marker) {
        s = rest.trim_start();
      }
    }
    let digit_len = s.bytes().take_while(|b| b.is_ascii_digit()).count();
    if digit_len > 0 && digit_len <= 2 {
      let after_digits = &s[digit_len..];
      if let Some(rest) = after_digits
        .strip_prefix('.')
        .or_else(|| after_digits.strip_prefix(')'))
        .or_else(|| after_digits.strip_prefix('、'))
      {
        if !rest.is_empty() {
          s = rest.trim_start();
        }
      }
    }
    if s == before {
      break;
    }
  }
  s
}

fn parse_table_directive_line<'a>(
  raw_line: &str,
  workers: &'a [CommanderWorker],
  commander_key: &AccountKey,
) -> Option<(&'a CommanderWorker, String)> {
  let trimmed = raw_line.trim();
  if !trimmed.starts_with('|') || !trimmed.ends_with('|') {
    return None;
  }
  let cells: Vec<&str> = trimmed
    .trim_matches('|')
    .split('|')
    .map(str::trim)
    .collect();
  if cells.len() < 2 {
    return None;
  }
  // Skip markdown separator rows like |---|---|
  if cells.iter().all(|c| !c.is_empty() && c.chars().all(|ch| ch == '-' || ch == ':' || ch.is_whitespace())) {
    return None;
  }
  for idx in 0..cells.len().saturating_sub(1).min(2) {
    let cand = cells[idx].trim_matches(['*', '_', '`']).trim();
    if !(cand.starts_with('@') || cand.starts_with("协作者")) {
      continue;
    }
    if let Some(worker) = match_worker(cand, workers, commander_key, false) {
      let body = cells[idx + 1..]
        .iter()
        .copied()
        .filter(|c| !c.is_empty())
        .collect::<Vec<_>>()
        .join(" | ");
      if !body.is_empty() {
        return Some((worker, body));
      }
    }
  }
  None
}

fn parse_bus_send_tags<'a>(
  reply: &str,
  workers: &'a [CommanderWorker],
  commander_key: &AccountKey,
) -> (Vec<CommanderDispatch>, String) {
  let mut tasks: Vec<CommanderDispatch> = Vec::new();
  let mut seen_keys: Vec<(AccountKey, Vec<String>)> = Vec::new();
  let mut summary_parts: Vec<String> = Vec::new();
  let mut cursor = 0usize;

  while cursor < reply.len() {
    let rest = &reply[cursor..];
    let next_tag = ["[[SEND:", "[[AIHUB_SEND:"]
      .iter()
      .filter_map(|prefix| rest.find(prefix).map(|pos| (pos, *prefix)))
      .min_by_key(|(pos, _)| *pos);

    let Some((rel_pos, prefix)) = next_tag else {
      summary_parts.push(rest.to_string());
      break;
    };

    summary_parts.push(rest[..rel_pos].to_string());
    let inner_start = cursor + rel_pos + prefix.len();
    let Some(close_rel) = reply[inner_start..].find("]]") else {
      summary_parts.push(rest[rel_pos..].to_string());
      break;
    };
    let inner = reply[inner_start..inner_start + close_rel].trim();
    cursor = inner_start + close_rel + 2;

    let parts: Vec<&str> = inner.splitn(3, '|').map(str::trim).collect();
    if parts.len() < 2 {
      continue;
    }
    let member_raw = parts[0];
    let mut depends_on: Vec<String> = Vec::new();
    let mut task_text = parts[1].to_string();
    if let Some(third) = parts.get(2) {
      if let Some(after_list) = third
        .strip_prefix("after:")
        .or_else(|| third.strip_prefix("depends_on:"))
      {
        depends_on = after_list
          .split(',')
          .map(str::trim)
          .filter(|s| !s.is_empty())
          .map(ToString::to_string)
          .collect();
      } else if !third.is_empty() {
        task_text.push_str(" | ");
        task_text.push_str(third);
      }
    }
    if task_text.is_empty() {
      continue;
    }
    if let Some(w) = match_worker(member_raw, workers, commander_key, true) {
      let dedup_key = (w.key.clone(), depends_on.clone());
      if !seen_keys.contains(&dedup_key) && tasks.len() < MAX_DISPATCHES_PER_ROUND {
        seen_keys.push(dedup_key);
        let id = format!("t{}", tasks.len() + 1);
        tasks.push(CommanderDispatch {
          id,
          target_member: w.key.clone(),
          target_slot: w.slot.clone(),
          target_alias: w.alias.clone(),
          target_display_tag: w.display_tag.clone(),
          instruction: task_text,
          depends_on,
        });
      }
    }
  }

  let summary = summary_parts
    .join("")
    .lines()
    .map(str::trim)
    .filter(|l| !l.is_empty())
    .collect::<Vec<_>>()
    .join("\n");
  (tasks, summary)
}

fn parse_directive_line<'a>(
  raw_line: &str,
  workers: &'a [CommanderWorker],
  commander_key: &AccountKey,
) -> Option<(&'a CommanderWorker, String)> {
  let after_list = strip_list_prefix(raw_line);
  let s = after_list.trim_start_matches(['*', '_', '`']).trim_start();
  if !(s.starts_with('@') || s.starts_with("协作者")) {
    return None;
  }

  let (colon_pos, colon_len) = match (s.find(':'), s.find('：')) {
    (Some(a), Some(b)) => {
      if a < b {
        (a, 1)
      } else {
        (b, '：'.len_utf8())
      }
    }
    (Some(a), None) => (a, 1),
    (None, Some(b)) => (b, '：'.len_utf8()),
    (None, None) => return None,
  };

  let before = s[..colon_pos].trim().trim_end_matches(['*', '_', '`']).trim();
  if before.is_empty()
    || before.chars().count() > 96
    || before.contains(['。', '！', '？', '，', ','])
  {
    return None;
  }

  let worker = match_worker(before, workers, commander_key, false)?;
  let after = s[colon_pos + colon_len..]
    .trim_start_matches(['*', '_', '`'])
    .trim();
  Some((worker, after.to_string()))
}

fn extract_dispatch_fenced_block(reply: &str) -> Option<(&str, &str)> {
  let mut fenced: Vec<(usize, String, &str)> = Vec::new();
  let mut offset = 0usize;
  while let Some(rel_start) = reply[offset..].find("```") {
    let start = offset + rel_start;
    let after_open = &reply[start + 3..];
    let Some(nl) = after_open.find('\n') else {
      break;
    };
    let lang = after_open[..nl].trim().to_ascii_lowercase();
    let body_offset = start + 3 + nl + 1;
    let Some(rel_end) = reply[body_offset..].find("```") else {
      break;
    };
    let block = reply[body_offset..body_offset + rel_end].trim();
    fenced.push((start, lang, block));
    offset = body_offset + rel_end + 3;
  }

  for target_lang in ["dispatch", "json", ""] {
    for (pos, lang, block) in fenced.iter().rev() {
      if lang == target_lang && serde_json::from_str::<DispatchEnvelope>(block).is_ok() {
        return Some((reply[..*pos].trim(), *block));
      }
    }
  }
  None
}

pub fn dot_dispatch_instruction(instruction: &str) -> String {
  format!(
    "{instruction}\n\n请在末尾附上完整的 ```dispatch 代码块，正文为 JSON。JSON 必须包含 tasks 数组，数组元素包含 member 和 task。member 保留上述完整成员标识，task 写出具体任务。直接答复时，把完整答复放在代码块前，tasks 留空。"
  )
}

pub fn has_complete_dispatch(reply: &str) -> bool {
  extract_dispatch_fenced_block(reply).is_some()
}

pub fn parse_commander_plan(
  reply: &str,
  workers: &[CommanderWorker],
  commander_key: &AccountKey,
) -> CommanderPlan {
  let trimmed = reply.trim();
  if trimmed.is_empty() {
    return CommanderPlan::FinalAnswer(String::new());
  }

  let mut tasks: Vec<CommanderDispatch> = Vec::new();
  let mut seen_keys: Vec<AccountKey> = Vec::new();

  // Strategy 1: Structured JSON ```dispatch``` / ```json``` block
  if let Some((lead_text, json_block)) = extract_dispatch_fenced_block(trimmed) {
    if let Ok(env) = serde_json::from_str::<DispatchEnvelope>(json_block) {
      let mut seen_scoped: Vec<(AccountKey, Vec<String>)> = Vec::new();
      let mut used_ids: HashSet<String> = HashSet::new();
      for item in env.tasks {
        let inst = item.task.trim().to_string();
        if inst.is_empty() {
          continue;
        }
        if let Some(w) = match_worker(&item.member, workers, commander_key, true) {
          let deps: Vec<String> = item
            .depends_on
            .into_iter()
            .map(|d| d.trim().to_string())
            .filter(|d| !d.is_empty())
            .collect();
          let dedup_key = (w.key.clone(), deps.clone());
          let is_dup = if deps.is_empty() && item.id.is_none() {
            seen_keys.contains(&w.key)
          } else {
            seen_scoped.contains(&dedup_key)
          };
          if !is_dup {
            seen_keys.push(w.key.clone());
            seen_scoped.push(dedup_key);
            let mut tid = item
              .id
              .as_deref()
              .map(str::trim)
              .filter(|s| !s.is_empty())
              .map(ToString::to_string)
              .unwrap_or_else(|| format!("t{}", tasks.len() + 1));
            let mut next_seq = tasks.len() + 1;
            while !used_ids.insert(tid.clone()) {
              next_seq += 1;
              tid = format!("t{next_seq}");
            }
            tasks.push(CommanderDispatch {
              id: tid,
              target_member: w.key.clone(),
              target_slot: w.slot.clone(),
              target_alias: w.alias.clone(),
              target_display_tag: w.display_tag.clone(),
              instruction: inst,
              depends_on: deps,
            });
            if tasks.len() >= MAX_DISPATCHES_PER_ROUND {
              break;
            }
          }
        }
      }
      if !tasks.is_empty() {
        let summary = env
          .summary
          .as_deref()
          .map(str::trim)
          .filter(|s| !s.is_empty())
          .unwrap_or(lead_text)
          .to_string();
        return CommanderPlan::Dispatch { summary, tasks };
      }
      if commander_key.provider_id.is_dot() {
        return CommanderPlan::FinalAnswer(env.summary.unwrap_or_else(|| lead_text.to_string()));
      }
    }
  }

  // Strategy 1.5: Explicit bus tags [[SEND:@member|task]] / [[AIHUB_SEND:@member|task]]
  if trimmed.contains("[[SEND:") || trimmed.contains("[[AIHUB_SEND:") {
    let (bus_tasks, bus_summary) = parse_bus_send_tags(trimmed, workers, commander_key);
    if !bus_tasks.is_empty() {
      return CommanderPlan::Dispatch {
        summary: bus_summary,
        tasks: bus_tasks,
      };
    }
  }

  // Strategy 2: Inline slot / collaborator / alias directives (including markdown, headings, tables & multi-line continuation)
  let mut summary_lines: Vec<String> = Vec::new();
  let mut active_directive_open = false;
  let mut in_code_fence = false;

  for line in trimmed.lines() {
    let l = line.trim();
    if l.starts_with("```") {
      in_code_fence = !in_code_fence;
      active_directive_open = false;
      summary_lines.push(l.to_string());
      continue;
    }
    if in_code_fence {
      summary_lines.push(line.to_string());
      continue;
    }
    if l.is_empty() {
      active_directive_open = false;
      continue;
    }

    if let Some((w, body)) = parse_directive_line(l, workers, commander_key)
      .or_else(|| parse_table_directive_line(l, workers, commander_key))
    {
      active_directive_open = false;
      if !seen_keys.contains(&w.key) && tasks.len() < MAX_DISPATCHES_PER_ROUND {
        seen_keys.push(w.key.clone());
        let tid = format!("t{}", tasks.len() + 1);
        tasks.push(CommanderDispatch {
          id: tid,
          target_member: w.key.clone(),
          target_slot: w.slot.clone(),
          target_alias: w.alias.clone(),
          target_display_tag: w.display_tag.clone(),
          instruction: body,
          depends_on: Vec::new(),
        });
        active_directive_open = !l.starts_with('|');
      }
      continue;
    }

    if active_directive_open {
      if let Some(last) = tasks.last_mut() {
        if last.instruction.is_empty() {
          last.instruction.push_str(l);
        } else {
          last.instruction.push('\n');
          last.instruction.push_str(l);
        }
        continue;
      }
    }

    summary_lines.push(l.to_string());
  }

  tasks.retain(|t| !t.instruction.trim().is_empty());

  if !tasks.is_empty() {
    return CommanderPlan::Dispatch {
      summary: summary_lines.join("\n"),
      tasks,
    };
  }

  CommanderPlan::FinalAnswer(trimmed.to_string())
}

fn is_word_boundary_char(ch: char) -> bool {
  ch.is_ascii_alphanumeric() || ch == '_'
}

pub fn replace_slot_mentions_for_display(reply: &str, workers: &[CommanderWorker]) -> String {
  if reply.is_empty() || workers.is_empty() {
    return reply.to_string();
  }
  let mut ordered: Vec<(&str, String)> = workers
    .iter()
    .filter_map(|w| {
      let slot = w.slot.trim();
      if slot.is_empty() {
        return None;
      }
      let tag = w.display_tag.trim().trim_start_matches('@');
      let label = if !tag.is_empty() {
        tag.to_string()
      } else {
        w.alias.trim().to_string()
      };
      if label.is_empty() {
        return None;
      }
      Some((slot, format!("@{label}")))
    })
    .collect();
  ordered.sort_by(|a, b| b.0.len().cmp(&a.0.len()));

  let mut out = String::with_capacity(reply.len() + 32);
  let mut idx = 0;
  let bytes = reply.as_bytes();
  while idx < bytes.len() {
    let rest = &reply[idx..];
    let mut matched = false;
    if rest.starts_with('@') {
      let prev_ok = reply[..idx]
        .chars()
        .next_back()
        .map(|c| !is_word_boundary_char(c))
        .unwrap_or(true);
      if prev_ok {
        let after_at = &rest[1..];
        for prefix in ["协作者", ""] {
          if let Some(after_prefix) = after_at.strip_prefix(prefix) {
            for (slot, rep) in &ordered {
              if after_prefix.starts_with(slot) {
                let after_slot = &after_prefix[slot.len()..];
                let next_ok = after_slot
                  .chars()
                  .next()
                  .map(|c| !is_word_boundary_char(c))
                  .unwrap_or(true);
                if next_ok {
                  out.push_str(rep);
                  idx += 1 + prefix.len() + slot.len();
                  matched = true;
                  break;
                }
              }
            }
          }
          if matched {
            break;
          }
        }
      }
    } else if let Some(after_prefix) = rest.strip_prefix("协作者") {
      for (slot, rep) in &ordered {
        if after_prefix.starts_with(slot) {
          let after_slot = &after_prefix[slot.len()..];
          let next_ok = after_slot
            .chars()
            .next()
            .map(|c| !is_word_boundary_char(c))
            .unwrap_or(true);
          if next_ok {
            out.push_str(rep);
            idx += "协作者".len() + slot.len();
            matched = true;
            break;
          }
        }
      }
    }

    if !matched {
      if let Some(ch) = rest.chars().next() {
        out.push(ch);
        idx += ch.len_utf8();
      } else {
        break;
      }
    }
  }
  out
}

pub fn partition_dispatch_layers(tasks: &[CommanderDispatch]) -> Vec<Vec<CommanderDispatch>> {
  if tasks.is_empty() {
    return Vec::new();
  }
  let valid_ids: HashSet<&str> = tasks.iter().map(|t| t.id.as_str()).collect();
  let mut completed: HashSet<String> = HashSet::new();
  let mut remaining: Vec<CommanderDispatch> = tasks.to_vec();
  let mut layers: Vec<Vec<CommanderDispatch>> = Vec::new();

  while !remaining.is_empty() {
    let mut ready = Vec::new();
    let mut deferred = Vec::new();
    for task in remaining {
      let deps_satisfied = task
        .depends_on
        .iter()
        .filter(|dep| valid_ids.contains(dep.as_str()) && dep.as_str() != task.id.as_str())
        .all(|dep| completed.contains(dep));
      if deps_satisfied {
        ready.push(task);
      } else {
        deferred.push(task);
      }
    }
    if ready.is_empty() {
      // Cycle fallback: flush all remaining tasks in one layer so execution never deadlocks.
      layers.push(deferred);
      break;
    }
    for t in &ready {
      completed.insert(t.id.clone());
    }
    layers.push(ready);
    remaining = deferred;
  }
  layers
}

pub fn render_task_instruction_with_upstream(
  task: &CommanderDispatch,
  upstream_outputs: &HashMap<String, (String, String)>,
) -> String {
  // Single-pass placeholder substitution over original instruction so upstream outputs containing
  // `{{other_id}}` are never double-substituted in arbitrary HashMap iteration order.
  let mut rendered = String::with_capacity(task.instruction.len());
  let mut referenced: HashSet<&str> = HashSet::new();
  let src = task.instruction.as_str();
  let mut pos = 0usize;
  while let Some(rel_start) = src[pos..].find("{{") {
    let start = pos + rel_start;
    rendered.push_str(&src[pos..start]);
    if let Some(rel_end) = src[start + 2..].find("}}") {
      let end = start + 2 + rel_end;
      let token = src[start + 2..end].trim();
      let dep_key = token.strip_suffix(".output").unwrap_or(token);
      if let Some((key_str, (_, output))) = upstream_outputs.get_key_value(dep_key) {
        let clipped: String = output.trim().chars().take(6000).collect();
        rendered.push_str(&clipped);
        referenced.insert(key_str.as_str());
      } else {
        rendered.push_str(&src[start..end + 2]);
      }
      pos = end + 2;
    } else {
      rendered.push_str(&src[start..]);
      pos = src.len();
      break;
    }
  }
  if pos < src.len() {
    rendered.push_str(&src[pos..]);
  }

  let mut unreferenced_blocks: Vec<String> = Vec::new();
  for dep_id in &task.depends_on {
    if referenced.contains(dep_id.as_str()) {
      continue;
    }
    if let Some((speaker, output)) = upstream_outputs.get(dep_id) {
      let clipped: String = output.trim().chars().take(6000).collect();
      if !clipped.is_empty() {
        unreferenced_blocks.push(format!("### 前置任务 {dep_id}（{speaker}）产出\n{clipped}"));
      }
    }
  }

  if !unreferenced_blocks.is_empty() {
    rendered.push_str("\n\n[前置阶段产出，请基于此继续执行]\n");
    rendered.push_str(&unreferenced_blocks.join("\n\n"));
  }
  rendered
}

pub fn reply_suggests_unparsed_dispatch(reply: &str, workers: &[CommanderWorker]) -> bool {
  if workers.is_empty() {
    return false;
  }
  let trimmed = reply.trim();
  if trimmed.chars().count() < 12 {
    return false;
  }
  let has_delegation_intent = [
    "分工", "分配", "负责", "子任务", "协作者", "安排", "任务拆解", "派单", "步骤", "交由", "交给",
  ]
  .iter()
  .any(|kw| trimmed.contains(kw));
  if !has_delegation_intent {
    return false;
  }
  let lower = trimmed.to_ascii_lowercase();
  workers.iter().any(|w| {
    let tag = w.display_tag.trim().trim_start_matches('@').to_ascii_lowercase();
    let alias = w.alias.trim().to_ascii_lowercase();
    let slot_at = format!("@{}", w.slot.to_ascii_lowercase());
    let slot_cn = format!("协作者{}", w.slot.to_ascii_lowercase());
    (!tag.is_empty() && lower.contains(&tag))
      || (alias.chars().count() >= 2 && lower.contains(&alias))
      || lower.contains(&slot_at)
      || lower.contains(&slot_cn)
  })
}

pub fn build_commander_format_repair_instruction(
  workers: &[CommanderWorker],
  is_hark: bool,
) -> String {
  if workers.is_empty() {
    return String::new();
  }
  if is_hark {
    let example = workers
      .iter()
      .take(2)
      .map(|w| format!("@{}: 对应具体任务内容", w.slot))
      .collect::<Vec<_>>()
      .join("\n");
    return format!(
      "你刚才的分工内容系统未能自动识别。请只把你刚才拆好的分工重新按以下逐行格式输出（每行一个同事，不要写表格或多余解释）：\n{example}"
    );
  }
  let roster = workers
    .iter()
    .map(|w| {
      let tag = w.display_tag.trim().trim_start_matches('@');
      format!("@{tag}")
    })
    .collect::<Vec<_>>()
    .join("、");
  let first_tag = workers[0].display_tag.trim().trim_start_matches('@');
  format!(
    "你刚才的分工方案未能被系统自动解析为派单指令。请只将刚才的分工重新整理为标准 ```dispatch JSON 块（或逐行 `@{first_tag}: 具体任务`），可用成员标识仅限：{roster}。不要重复长篇解释，直接输出结构化分工即可。"
  )
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::providers::ProviderId;

  fn mk(pid: ProviderId, id: &str) -> AccountKey {
    AccountKey {
      provider_id: pid,
      uuid: format!("00000000-0000-4000-8000-00000000000{id}"),
    }
  }

  fn cw(key: AccountKey, slot: &str, alias: &str, provider_short: &str, role: Option<&str>) -> CommanderWorker {
    CommanderWorker {
      key,
      slot: slot.to_string(),
      alias: alias.to_string(),
      provider_short: provider_short.to_string(),
      display_tag: alias.to_string(),
      role: role.map(ToString::to_string),
      status: CommanderWorkerStatus::default(),
    }
  }

  fn cwd(
    key: AccountKey,
    slot: &str,
    alias: &str,
    provider_short: &str,
    display_tag: &str,
    role: Option<&str>,
  ) -> CommanderWorker {
    CommanderWorker {
      key,
      slot: slot.to_string(),
      alias: alias.to_string(),
      provider_short: provider_short.to_string(),
      display_tag: display_tag.to_string(),
      role: role.map(ToString::to_string),
      status: CommanderWorkerStatus::default(),
    }
  }

  #[test]
  fn parse_json_dispatch_block_extracts_tasks_dedups_and_excludes_commander() {
    let cmd = mk(ProviderId::muse(), "1");
    let w1 = mk(ProviderId::hark(), "2");
    let w2 = mk(ProviderId::cue(), "3#role_code");
    let workers = vec![
      cw(w1.clone(), "A", "Hark调研", "Hark", None),
      cw(w2.clone(), "B", "代码助手·Cue1", "Cue", None),
    ];

    let reply = r#"我将把任务拆分为两块并行推进。
```dispatch
{
  "tasks": [
    {"member": "@Muse主帅", "task": "不该派给自己"},
    {"member": "Hark调研", "task": "调研竞品价格"},
    {"member": "@代码助手·Cue1", "task": "编写解析脚本"},
    {"member": "Hark调研", "task": "重复派单应被忽略"}
  ]
}
```"#;

    let CommanderPlan::Dispatch { summary, tasks } = parse_commander_plan(reply, &workers, &cmd) else {
      panic!("expected dispatch");
    };
    assert_eq!(summary, "我将把任务拆分为两块并行推进。");
    assert_eq!(tasks.len(), 2);
    assert_eq!(tasks[0].target_member, w1);
    assert_eq!(tasks[0].target_slot, "A");
    assert_eq!(tasks[0].instruction, "调研竞品价格");
    assert_eq!(tasks[1].target_member, w2);
    assert_eq!(tasks[1].target_slot, "B");
    assert_eq!(tasks[1].instruction, "编写解析脚本");
  }

  #[test]
  fn parse_inline_at_lines_fallback_works() {
    let cmd = mk(ProviderId::muse(), "1");
    let w1 = mk(ProviderId::hark(), "2");
    let w2 = mk(ProviderId::dot(), "3");
    let workers = vec![
      cw(w1.clone(), "A", "检索员", "Hark", None),
      cw(w2.clone(), "B", "翻译官", "Dot", None),
    ];

    let reply = "分工如下：\n- @检索员：整理 2026 Q4 关键数据\n@翻译官: 把摘要译成地道英文";
    let CommanderPlan::Dispatch { summary, tasks } = parse_commander_plan(reply, &workers, &cmd) else {
      panic!("expected inline dispatch");
    };
    assert_eq!(summary, "分工如下：");
    assert_eq!(tasks.len(), 2);
    assert_eq!(tasks[0].target_member, w1);
    assert_eq!(tasks[0].instruction, "整理 2026 Q4 关键数据");
    assert_eq!(tasks[1].target_member, w2);
    assert_eq!(tasks[1].instruction, "把摘要译成地道英文");
  }

  #[test]
  fn parse_slot_directives_disambiguates_same_alias_workers_and_multiline_bullets() {
    let cmd = mk(ProviderId::cue(), "1");
    let w_muse = mk(ProviderId::muse(), "2");
    let w_hark = mk(ProviderId::hark(), "3");
    let workers = vec![
      cw(w_muse.clone(), "A", "brave.heart.jie@gmail.com", "Muse", Some("框架搭建")),
      cw(w_hark.clone(), "B", "brave.heart.jie@gmail.com", "Hark", Some("资料检索")),
    ];

    let reply = r#"拆解思路：先把框架搭出来，同时补充资料。

1. **@A（Muse）**：
- 搭建 Rust CLI 骨架
- 设计目录结构
- **协作者B**：搜集主流 Rust 学习路径与踩坑点

请按分工推进。"#;

    let CommanderPlan::Dispatch { summary, tasks } = parse_commander_plan(reply, &workers, &cmd) else {
      panic!("expected slot dispatch");
    };
    assert_eq!(tasks.len(), 2);
    assert_eq!(tasks[0].target_member, w_muse);
    assert_eq!(tasks[0].target_slot, "A");
    assert_eq!(tasks[0].instruction, "- 搭建 Rust CLI 骨架\n- 设计目录结构");
    assert_eq!(tasks[1].target_member, w_hark);
    assert_eq!(tasks[1].target_slot, "B");
    assert_eq!(tasks[1].instruction, "搜集主流 Rust 学习路径与踩坑点");
    assert_eq!(summary, "拆解思路：先把框架搭出来，同时补充资料。\n请按分工推进。");
  }

  #[test]
  fn hark_commander_prompt_avoids_wrapper_jargon_and_emails() {
    let w1 = mk(ProviderId::muse(), "2");
    let w2 = mk(ProviderId::cue(), "3");
    let workers = vec![
      cw(w1, "A", "brave.heart.jie@gmail.com", "Muse", Some("结构设计")),
      cw(w2, "B", "ldjx.tc@gmail.com", "Cue", None),
    ];

    let prompt = build_commander_system_instruction(1, 2, "帮我做一份Rust学习计划", &workers, true);
    assert!(!prompt.contains("群聊"));
    assert!(!prompt.contains("指挥官"));
    assert!(!prompt.contains("派单"));
    assert!(!prompt.contains("调度"));
    assert!(!prompt.contains("dispatch"));
    assert!(!prompt.contains("@gmail.com"));
    assert!(!prompt.contains("Muse"));
    assert!(!prompt.contains("Cue"));
    assert!(prompt.contains("协作者A（擅长：结构设计）"));
    assert!(prompt.contains("协作者B"));
    assert!(prompt.contains("@A:"));
    assert!(prompt.contains("帮我做一份Rust学习计划"));
  }

  #[test]
  fn plain_reply_with_bare_letter_colon_returns_final_answer() {
    let cmd = mk(ProviderId::muse(), "1");
    let w1 = mk(ProviderId::hark(), "2");
    let workers = vec![cw(w1, "A", "执行者", "Hark", None)];
    let reply = "综合各方意见：\nA: 方案一更稳妥\n建议选方案一。";
    assert_eq!(
      parse_commander_plan(reply, &workers, &cmd),
      CommanderPlan::FinalAnswer(reply.to_string())
    );
  }

  #[test]
  fn non_hark_commander_prompt_uses_display_tags_instead_of_slot_letters() {
    let w1 = mk(ProviderId::muse(), "2");
    let w2 = mk(ProviderId::hark(), "3");
    let workers = vec![
      cwd(
        w1,
        "A",
        "brave.heart.jie@gmail.com",
        "Muse",
        "brave.heart.jie@gmail.com(Muse)",
        Some("架构设计"),
      ),
      cwd(w2, "B", "小张", "Hark", "小张", None),
    ];

    let prompt = build_commander_system_instruction(1, 2, "设计后端", &workers, false);
    assert!(prompt.contains("@brave.heart.jie@gmail.com(Muse)"));
    assert!(prompt.contains("@小张"));
    assert!(!prompt.contains("@A:"));
    assert!(!prompt.contains("@B:"));
  }

  #[test]
  fn parse_commander_plan_matches_disambiguated_display_tags_and_fullwidth_parens() {
    let cmd = mk(ProviderId::cue(), "1");
    let w1 = mk(ProviderId::muse(), "aa1122");
    let w2 = mk(ProviderId::muse(), "bb3344");
    let w3 = mk(ProviderId::hark(), "cc5566");
    let workers = vec![
      cwd(
        w1.clone(),
        "A",
        "brave.heart.jie@gmail.com",
        "Muse",
        "brave.heart.jie@gmail.com(Muse#000000)",
        None,
      ),
      cwd(
        w2.clone(),
        "B",
        "brave.heart.jie@gmail.com",
        "Muse",
        "brave.heart.jie@gmail.com(Muse#000000-2)",
        None,
      ),
      cwd(w3.clone(), "C", "我的研究号", "Hark", "我的研究号(Hark)", None),
    ];

    let reply = "拆解如下：\n@brave.heart.jie@gmail.com(Muse#000000): 写主模块\n- **@我的研究号（Hark）**：查资料";
    let CommanderPlan::Dispatch { tasks, .. } = parse_commander_plan(reply, &workers, &cmd) else {
      panic!("expected dispatch");
    };
    assert_eq!(tasks.len(), 2);
    assert_eq!(tasks[0].target_member, w1);
    assert_eq!(tasks[0].target_display_tag, "brave.heart.jie@gmail.com(Muse#000000)");
    assert_eq!(tasks[0].instruction, "写主模块");
    assert_eq!(tasks[1].target_member, w3);
    assert_eq!(tasks[1].target_display_tag, "我的研究号(Hark)");
    assert_eq!(tasks[1].instruction, "查资料");
  }

  #[test]
  fn replace_slot_mentions_rewrites_hark_slots_safely() {
    let w1 = mk(ProviderId::muse(), "2");
    let w2 = mk(ProviderId::cue(), "3");
    let workers = vec![
      cwd(w1, "A", "brave.heart.jie@gmail.com", "Muse", "brave.heart.jie@gmail.com(Muse)", None),
      cwd(w2, "B", "小李", "Cue", "小李", None),
    ];

    let raw = "安排如下：\n@A: 负责框架\n@协作者B：负责文档\n请协作者A注意保留 @API 和 user@A.com 原样。";
    let out = replace_slot_mentions_for_display(raw, &workers);
    assert_eq!(
      out,
      "安排如下：\n@brave.heart.jie@gmail.com(Muse): 负责框架\n@小李：负责文档\n请@brave.heart.jie@gmail.com(Muse)注意保留 @API 和 user@A.com 原样。"
    );
  }

  #[test]
  fn neutralizes_links_in_commander_synthesis_instruction() {
    let raw = "参考 [官网](https://example.com/a(1))，详见 https://foo.bar/x?y=1，已包 `https://keep.me/z`。\n```\nhttps://in-code.example/\n```";
    let safe = neutralize_links_for_commander(raw);
    assert!(safe.contains("官网（`https://example.com/a(1)`）"));
    assert!(safe.contains("详见 `https://foo.bar/x?y=1`，"));
    assert!(safe.contains("已包 `https://keep.me/z`。"));
    assert!(safe.contains("```\nhttps://in-code.example/\n```"));
    assert!(!safe.contains("[官网]("));

    let results = vec![(
      "A".to_string(),
      "数据研究部".to_string(),
      Ok("见 [报告](https://data.example/r) 与 https://api.example/v1。".to_string()),
    )];
    let syn = build_commander_synthesis_instruction(1, 2, "整理资料", &results, false);
    assert!(syn.contains("报告（`https://data.example/r`）"));
    assert!(syn.contains("`https://api.example/v1`。"));
    assert!(syn.contains("严禁自行打开、访问或抓取这些链接"));
  }

  #[test]
  fn parse_bus_send_tags_and_dag_layers_work() {
    let cmd = mk(ProviderId::muse(), "1");
    let w1 = mk(ProviderId::muse(), "2");
    let w2 = mk(ProviderId::hark(), "3");
    let workers = vec![
      cw(w1.clone(), "A", "脚本师", "Muse", Some("分镜")),
      cw(w2.clone(), "B", "画师", "Hark", Some("生图")),
    ];

    let reply = "开始流水线：\n[[SEND:@脚本师|输出 3 个分镜脚本]]\n[[AIHUB_SEND:@画师|根据 {{t1}} 绘制首帧|after:t1]]";
    let CommanderPlan::Dispatch { tasks, .. } = parse_commander_plan(reply, &workers, &cmd) else {
      panic!("expected bus dispatch");
    };
    assert_eq!(tasks.len(), 2);
    assert_eq!(tasks[0].id, "t1");
    assert!(tasks[0].depends_on.is_empty());
    assert_eq!(tasks[1].id, "t2");
    assert_eq!(tasks[1].depends_on, vec!["t1".to_string()]);

    let layers = partition_dispatch_layers(&tasks);
    assert_eq!(layers.len(), 2);
    assert_eq!(layers[0].len(), 1);
    assert_eq!(layers[1].len(), 1);

    let mut upstream = HashMap::new();
    upstream.insert("t1".to_string(), ("脚本师".to_string(), "镜1: 日出".to_string()));
    let rendered = render_task_instruction_with_upstream(&layers[1][0], &upstream);
    assert!(rendered.contains("镜1: 日出"));
    assert!(!rendered.contains("{{t1}}"));
  }

  #[test]
  fn parse_markdown_table_dispatch_and_unparsed_detection() {
    let cmd = mk(ProviderId::muse(), "1");
    let w1 = mk(ProviderId::muse(), "2");
    let w2 = mk(ProviderId::cue(), "3");
    let workers = vec![
      cw(w1.clone(), "A", "小王", "Muse", None),
      cw(w2.clone(), "B", "小李", "Cue", None),
    ];

    let table_reply = "分工表如下：\n| 成员 | 任务 |\n|---|---|\n| @小王 | 整理接口文档 |\n| **@小李** | 编写单元测试 |";
    let CommanderPlan::Dispatch { tasks, .. } = parse_commander_plan(table_reply, &workers, &cmd) else {
      panic!("expected table dispatch");
    };
    assert_eq!(tasks.len(), 2);
    assert_eq!(tasks[0].target_member, w1);
    assert_eq!(tasks[1].target_member, w2);

    let unparsed = "我建议分工如下：让小王去调研竞品，小李来写总结。";
    assert!(matches!(parse_commander_plan(unparsed, &workers, &cmd), CommanderPlan::FinalAnswer(_)));
    assert!(reply_suggests_unparsed_dispatch(unparsed, &workers));
  }
}

#[cfg(test)]
mod render_hardening_tests {
  use super::*;
  use crate::providers::ProviderId;
  use crate::storage::AccountKey;

  fn dispatch(id: &str, instruction: &str, deps: &[&str]) -> CommanderDispatch {
    CommanderDispatch {
      id: id.to_string(),
      target_member: AccountKey {
        provider_id: ProviderId::muse(),
        uuid: "00000000-0000-0000-0000-000000000001".to_string(),
      },
      target_slot: "A".to_string(),
      target_alias: "tester".to_string(),
      target_display_tag: "@tester".to_string(),
      instruction: instruction.to_string(),
      depends_on: deps.iter().map(|s| s.to_string()).collect(),
    }
  }

  #[test]
  fn upstream_substitution_is_single_pass_and_never_double_substitutes() {
    let task = dispatch("t3", "merge: {{t1}} and {{t2.output}}", &["t1", "t2"]);
    let mut upstream: HashMap<String, (String, String)> = HashMap::new();
    // t1's output deliberately contains a placeholder that must NOT be expanded again.
    upstream.insert("t1".to_string(), ("A".to_string(), "alpha {{t2}}".to_string()));
    upstream.insert("t2".to_string(), ("B".to_string(), "beta".to_string()));
    for _ in 0..20 {
      let rendered = render_task_instruction_with_upstream(&task, &upstream);
      assert_eq!(rendered, "merge: alpha {{t2}} and beta");
    }
  }

  #[test]
  fn unreferenced_dependency_output_is_appended() {
    let task = dispatch("t2", "do the next step", &["t1"]);
    let mut upstream: HashMap<String, (String, String)> = HashMap::new();
    upstream.insert("t1".to_string(), ("A".to_string(), "result-one".to_string()));
    let rendered = render_task_instruction_with_upstream(&task, &upstream);
    assert!(rendered.starts_with("do the next step"));
    assert!(rendered.contains("result-one"));
  }
}
