import { t } from "../i18n.ts";
import { sameAccountKey } from "../account_key.ts";
import type { AccountKey } from "../types.ts";

export function isAsciiWordChar(ch: string | undefined): boolean {
  return Boolean(ch && /^[A-Za-z0-9_]$/.test(ch));
}

const ALL_MENTION_KEYWORDS = ["全体成员", "所有人", "全体", "all"];

export function memberProviderTag(providerId: string): string {
  if (providerId === "muse") return "Muse";
  if (providerId === "hark") return "Hark";
  if (providerId === "cue") return "Cue";
  if (providerId === "xiaodou") return t("小豆");
  if (providerId === "dot") return "Dot";
  if (providerId === "gemini") return "Gemini";
  if (providerId === "api") return "API";
  if (providerId === "cli") return "CLI";
  return providerId;
}

export function scanTextMentions<T extends { alias: string; providerShort?: string; key?: AccountKey }>(
  text: string,
  members: T[]
): Array<{ start: number; end: number; isAll: boolean; member?: T }> {
  const tokenEntries: Array<{ token: string; member: T }> = [];
  for (const m of members) {
    const trimmed = m.alias.trim();
    if (!trimmed) continue;
    const tag = m.providerShort ?? (m.key ? memberProviderTag(m.key.providerId) : "");
    if (tag) {
      if (m.key) {
        const shortId = m.key.uuid.slice(0, 6);
        if (shortId) {
          tokenEntries.push({ token: `${trimmed}(${tag}#${shortId})`, member: m });
          tokenEntries.push({ token: `${trimmed}#${shortId}`, member: m });
        }
      }
      tokenEntries.push({ token: `${trimmed}(${tag})`, member: m });
      tokenEntries.push({ token: `${tag}:${trimmed}`, member: m });
    }
    tokenEntries.push({ token: trimmed, member: m });
  }
  tokenEntries.sort((a, b) => b.token.length - a.token.length);
  const hits: Array<{ start: number; end: number; isAll: boolean; member?: T }> = [];
  let i = 0;
  while (i < text.length) {
    if (text[i] !== "@" || (i > 0 && isAsciiWordChar(text[i - 1]))) {
      i += 1;
      continue;
    }
    const rest = text.slice(i + 1);
    const openChar = rest[0];
    if (openChar === "「" || openChar === "『") {
      const closeChar = openChar === "「" ? "」" : "』";
      const closeIdx = rest.indexOf(closeChar, 1);
      if (closeIdx > 1 && closeIdx <= 81) {
        const inner = rest.slice(1, closeIdx);
        if (!inner.includes("\n")) {
          const innerLower = inner.toLowerCase();
          if (ALL_MENTION_KEYWORDS.includes(innerLower)) {
            hits.push({ start: i, end: i + 1 + closeIdx + 1, isAll: true });
            i += 1 + closeIdx + 1;
            continue;
          }
          const bracketMatch = tokenEntries.find((item) => item.token.toLowerCase() === innerLower);
          if (bracketMatch) {
            hits.push({ start: i, end: i + 1 + closeIdx + 1, isAll: false, member: bracketMatch.member });
            i += 1 + closeIdx + 1;
            continue;
          }
        }
      }
    }
    const restLower = rest.toLowerCase();
    let matched = false;
    for (const kw of ALL_MENTION_KEYWORDS) {
      if (restLower.startsWith(kw)) {
        const after = rest[kw.length];
        if (!isAsciiWordChar(after)) {
          hits.push({ start: i, end: i + 1 + kw.length, isAll: true });
          i += 1 + kw.length;
          matched = true;
          break;
        }
      }
    }
    if (matched) continue;
    for (const item of tokenEntries) {
      const alias = item.token;
      if (restLower.startsWith(alias.toLowerCase())) {
        const after = rest[alias.length];
        const lastAliasChar = alias[alias.length - 1];
        if (!(isAsciiWordChar(lastAliasChar) && isAsciiWordChar(after))) {
          hits.push({ start: i, end: i + 1 + alias.length, isAll: false, member: item.member });
          i += 1 + alias.length;
          matched = true;
          break;
        }
      }
    }
    if (!matched) {
      i += 1;
    }
  }
  return hits;
}

export function formatDisambiguatedMentionLabel(
  alias: string,
  tag: string,
  uuid: string | undefined,
  members: Array<{ alias: string; providerShort?: string; key?: AccountKey }>
): string {
  const cleanAlias = alias.trim();
  const aliasLow = cleanAlias.toLowerCase();
  const sameAliasCount = members.filter((m) => m.alias.trim().toLowerCase() === aliasLow).length;
  if (sameAliasCount <= 1 || !tag) {
    return cleanAlias;
  }
  const sameProviderAliasCount = members.filter((m) => {
    const mTag = m.providerShort ?? (m.key ? memberProviderTag(m.key.providerId) : "");
    return m.alias.trim().toLowerCase() === aliasLow && mTag === tag;
  }).length;
  if (sameProviderAliasCount <= 1 || !uuid) {
    return `${cleanAlias}(${tag})`;
  }
  return `${cleanAlias}(${tag}#${uuid.slice(0, 6)})`;
}

export function extractComposerAtMentions(
  text: string,
  members: Array<{ key: AccountKey; alias: string; providerShort?: string }>
): { hasMention: boolean; isAll: boolean; targets: AccountKey[]; labels: string[] } {
  const hits = scanTextMentions(text, members);
  if (hits.length === 0) {
    return { hasMention: false, isAll: false, targets: [], labels: [] };
  }
  if (hits.some((h) => h.isAll)) {
    return { hasMention: true, isAll: true, targets: [], labels: [t("全体成员")] };
  }
  const targets: AccountKey[] = [];
  const labels: string[] = [];
  for (const h of hits) {
    if (h.member && !targets.some((t) => sameAccountKey(t, h.member!.key))) {
      targets.push(h.member.key);
      const tag = h.member.providerShort ?? memberProviderTag(h.member.key.providerId);
      labels.push(
        formatDisambiguatedMentionLabel(h.member.alias, tag, h.member.key.uuid, members)
      );
    }
  }
  return { hasMention: targets.length > 0, isAll: false, targets, labels };
}
