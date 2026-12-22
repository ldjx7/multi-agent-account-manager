import { escapeHtml, tHtml } from "../i18n.ts";
import { scanTextMentions } from "./mentions.ts";

function renderCodeBlock(lang: string, code: string): string {
  return `<div class="md-code-block"><div class="md-code-head"><span class="md-code-lang">${escapeHtml(lang)}</span><button class="md-copy-code-btn" type="button">${tHtml("复制代码")}</button></div><pre class="md-pre"><code>${escapeHtml(code)}</code></pre></div>`;
}

function renderPlainTextWithMentions(content: string, memberAliases: string[]): string {
  const hits = scanTextMentions(
    content,
    memberAliases.map((alias) => ({ alias }))
  );
  if (hits.length === 0) {
    return escapeHtml(content);
  }
  let out = "";
  let cursor = 0;
  for (const hit of hits) {
    if (hit.start > cursor) {
      out += escapeHtml(content.slice(cursor, hit.start));
    }
    out += `<span class="group-mention-tag">${escapeHtml(content.slice(hit.start, hit.end))}</span>`;
    cursor = hit.end;
  }
  if (cursor < content.length) {
    out += escapeHtml(content.slice(cursor));
  }
  return out;
}

function renderInlineMarkdown(text: string, memberAliases: string[]): string {
  const codeSegments = text.split(/(`[^`\n]+`)/g);
  return codeSegments
    .map((seg) => {
      if (seg.startsWith("`") && seg.endsWith("`") && seg.length >= 2) {
        return `<code class="md-inline-code">${escapeHtml(seg.slice(1, -1))}</code>`;
      }
      const linkSegments = seg.split(/(\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/g);
      return linkSegments
        .map((part) => {
          const lm = /^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(part);
          if (lm) {
            return `<a class="md-link" href="${escapeHtml(lm[2])}" target="_blank" rel="noopener noreferrer">${renderPlainTextWithMentions(lm[1], memberAliases)}</a>`;
          }
          const urlSegments = part.split(/(https?:\/\/[^\s<>\]"']+)/g);
          return urlSegments
            .map((uSeg) => {
              if (/^https?:\/\//i.test(uSeg)) {
                let cleanUrl = uSeg;
                let tail = "";
                const punctMatch = /([.,;:!?。，；：！？】）》」』>]+)$/.exec(cleanUrl);
                if (punctMatch) {
                  cleanUrl = cleanUrl.slice(0, -punctMatch[1].length);
                  tail = punctMatch[1];
                }
                while (cleanUrl.endsWith(")")) {
                  const opens = (cleanUrl.match(/\(/g) ?? []).length;
                  const closes = (cleanUrl.match(/\)/g) ?? []).length;
                  if (closes > opens) {
                    cleanUrl = cleanUrl.slice(0, -1);
                    tail = ")" + tail;
                  } else {
                    break;
                  }
                }
                if (/^https?:\/\/\S+$/i.test(cleanUrl)) {
                  return `<a class="md-link" href="${escapeHtml(cleanUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(cleanUrl)}</a>${escapeHtml(tail)}`;
                }
              }
              let html = renderPlainTextWithMentions(uSeg, memberAliases);
              html = html.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
              html = html.replace(/~~([^~\n]+)~~/g, "<del>$1</del>");
              html = html.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
              return html;
            })
            .join("");
        })
        .join("");
    })
    .join("");
}

function renderMarkdownBlocks(segment: string, memberAliases: string[]): string {
  const lines = segment.split("\n");
  const out: string[] = [];
  let i = 0;
  const isTableRow = (s: string) => /^\s*\|.+\|\s*$/.test(s);
  const isTableSep = (s: string) => /^\s*\|?[\s:|-]+\|\s*$/.test(s);

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    if (/^\s*(?:-{3,}|_{3,}|\*{3,})\s*$/.test(line)) {
      out.push(`<hr class="md-hr" />`);
      i++;
      continue;
    }
    const hm = /^\s*(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (hm) {
      const level = hm[1].length;
      out.push(`<h${level} class="md-h md-h${level}">${renderInlineMarkdown(hm[2], memberAliases)}</h${level}>`);
      i++;
      continue;
    }
    if (i + 1 < lines.length && isTableRow(line) && isTableSep(lines[i + 1])) {
      const parseRow = (r: string) =>
        r
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => c.trim());
      const headers = parseRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && isTableRow(lines[i])) {
        rows.push(parseRow(lines[i]));
        i++;
      }
      out.push(
        `<div class="md-table-wrap"><table class="md-table"><thead><tr>${headers
          .map((h) => `<th>${renderInlineMarkdown(h, memberAliases)}</th>`)
          .join("")}</tr></thead><tbody>${rows
          .map(
            (r) =>
              `<tr>${headers
                .map((_, idx) => `<td>${renderInlineMarkdown(r[idx] ?? "", memberAliases)}</td>`)
                .join("")}</tr>`
          )
          .join("")}</tbody></table></div>`
      );
      continue;
    }
    if (/^\s*>\s?/.test(line)) {
      const qLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        qLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      out.push(`<blockquote class="md-quote">${renderInlineMarkdown(qLines.join("\n"), memberAliases)}</blockquote>`);
      continue;
    }
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*+]\s+/, ""));
        i++;
      }
      out.push(
        `<ul class="md-list">${items
          .map((it) => `<li>${renderInlineMarkdown(it, memberAliases)}</li>`)
          .join("")}</ul>`
      );
      continue;
    }
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
        i++;
      }
      out.push(
        `<ol class="md-list">${items
          .map((it) => `<li>${renderInlineMarkdown(it, memberAliases)}</li>`)
          .join("")}</ol>`
      );
      continue;
    }
    const pLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*(?:#{1,6}\s+\S|>\s?|[-*+]\s+|\d+\.\s+|(?:-{3,}|_{3,}|\*{3,})\s*$)/.test(lines[i]) &&
      !(i + 1 < lines.length && isTableRow(lines[i]) && isTableSep(lines[i + 1]))
    ) {
      pLines.push(lines[i]);
      i++;
    }
    if (pLines.length === 0) {
      pLines.push(lines[i]);
      i++;
    }
    out.push(`<p class="md-p">${renderInlineMarkdown(pLines.join("\n"), memberAliases)}</p>`);
  }
  return out.join("");
}

export function formatMessageTextForCopy(content: string): string {
  return content
    .replace(/\[\[muse_options\]\]\s*\n?/g, "")
    .replace(/\n?\[\[\/muse_options\]\]/g, "")
    .replace(/\[\[hatch_widget:[A-Za-z0-9._:-]*\]?\]?/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function renderMarkdownWithFences(text: string, memberAliases: string[]): string {
  const fenceRegex = /```([a-zA-Z0-9_.+-]*)[ \t]*\n([\s\S]*?)```/g;
  let out = "";
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = fenceRegex.exec(text)) !== null) {
    if (match.index > cursor) {
      out += renderMarkdownBlocks(text.slice(cursor, match.index), memberAliases);
    }
    const lang = match[1]?.trim() || "text";
    const code = match[2].replace(/\n$/, "");
    out += renderCodeBlock(lang, code);
    cursor = match.index + match[0].length;
  }
  const tail = text.slice(cursor);
  const openMatch = /```([a-zA-Z0-9_.+-]*)[ \t]*\n([\s\S]*)$/.exec(tail);
  if (openMatch) {
    const before = tail.slice(0, openMatch.index);
    if (before) {
      out += renderMarkdownBlocks(before, memberAliases);
    }
    const lang = openMatch[1]?.trim() || "text";
    const code = openMatch[2];
    out += renderCodeBlock(lang, code);
  } else if (tail) {
    out += renderMarkdownBlocks(tail, memberAliases);
  }
  return out;
}

function renderPlainTextSegmentWithMuseOptions(segment: string, memberAliases: string[]): string {
  const optBlockRegex = /\[\[muse_options\]\]\s*\n([\s\S]*?)\s*\[\[\/muse_options\]\]/g;
  if (!optBlockRegex.test(segment)) {
    return renderMarkdownBlocks(segment, memberAliases);
  }
  optBlockRegex.lastIndex = 0;
  let out = "";
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = optBlockRegex.exec(segment)) !== null) {
    if (match.index > cursor) {
      out += renderMarkdownBlocks(segment.slice(cursor, match.index), memberAliases);
    }
    const opts = match[1]
      .split("\n")
      .map((line) => line.replace(/^\s*[-*•]\s*/, "").trim())
      .filter(Boolean);
    if (opts.length > 0) {
      out += `<div class="muse-choice-list">${opts
        .map(
          (opt) =>
            `<button class="muse-choice-btn" type="button" data-muse-choice-text="${escapeHtml(opt)}">${escapeHtml(opt)}</button>`
        )
        .join("")}</div>`;
    }
    cursor = match.index + match[0].length;
  }
  if (cursor < segment.length) {
    out += renderMarkdownBlocks(segment.slice(cursor), memberAliases);
  }
  return out;
}

export function renderMessageTextWithMentions(content: string, memberAliases: string[]): string {
  const normalized = content
    .replace(/\r\n/g, "\n")
    .replace(/\[\[hatch_widget:[A-Za-z0-9._:-]*\]?\]?/g, "");
  if (!normalized.includes("[[muse_options]]")) {
    const html = renderMarkdownWithFences(normalized, memberAliases);
    return html || renderPlainTextWithMentions(normalized, memberAliases);
  }
  const fenceRe = /```([^\n`]*)\n([\s\S]*?)```/g;
  let out = "";
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = fenceRe.exec(normalized)) !== null) {
    if (match.index > cursor) {
      out += renderPlainTextSegmentWithMuseOptions(normalized.slice(cursor, match.index), memberAliases);
    }
    const lang = match[1]?.trim() || "text";
    const code = match[2];
    out += renderCodeBlock(lang, code);
    cursor = match.index + match[0].length;
  }
  if (cursor < normalized.length) {
    const tail = normalized.slice(cursor);
    const openMatch = tail.match(/^([\s\S]*?)```([^\n`]*)\n([\s\S]*)$/);
    if (openMatch) {
      if (openMatch[1]) {
        out += renderPlainTextSegmentWithMuseOptions(openMatch[1], memberAliases);
      }
      const lang = openMatch[2]?.trim() || "text";
      const code = openMatch[3];
      out += renderCodeBlock(lang, code);
    } else {
      out += renderPlainTextSegmentWithMuseOptions(tail, memberAliases);
    }
  }
  return out || renderPlainTextWithMentions(normalized, memberAliases);
}
