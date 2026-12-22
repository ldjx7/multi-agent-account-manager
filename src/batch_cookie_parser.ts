export type BatchCookieItemDraft = {
  alias: string;
  rawCookies: string;
};

/**
 * Parse the supported batch-cookie formats into normalized account drafts.
 * Uploaded files are kept first so the UI's existing import order is stable.
 */
export function parseBatchCookieItems(
  rawText: string,
  uploadedFiles: BatchCookieItemDraft[] = [],
): BatchCookieItemDraft[] {
  const out: BatchCookieItemDraft[] = uploadedFiles
    .filter((file) => file.rawCookies.trim().length > 0)
    .map((file) => ({ alias: file.alias.trim(), rawCookies: file.rawCookies.trim() }));
  const trimmed = rawText.trim();
  if (!trimmed) return out;

  const parseLineWithAlias = (line: string): BatchCookieItemDraft | null => {
    const clean = line.trim();
    if (!clean) return null;

    const dashIdx = clean.indexOf("----");
    if (dashIdx > 0 && clean.slice(dashIdx + 4).includes("=")) {
      return {
        alias: clean.slice(0, dashIdx).trim(),
        rawCookies: clean.slice(dashIdx + 4).trim(),
      };
    }

    const pipeIdx = clean.indexOf("|");
    if (pipeIdx > 0 && clean.slice(pipeIdx + 1).includes("=") && !clean.slice(0, pipeIdx).includes("=")) {
      return {
        alias: clean.slice(0, pipeIdx).trim(),
        rawCookies: clean.slice(pipeIdx + 1).trim(),
      };
    }

    return { alias: "", rawCookies: clean };
  };

  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) {
        if (parsed.length > 0 && parsed.every((item) => Array.isArray(item))) {
          for (const cookies of parsed) {
            out.push({ alias: "", rawCookies: JSON.stringify(cookies) });
          }
          return out;
        }

        if (
          parsed.length > 0 &&
          parsed.every(
            (item) =>
              item !== null &&
              typeof item === "object" &&
              Array.isArray((item as { cookies?: unknown }).cookies),
          )
        ) {
          for (const item of parsed as Array<{ alias?: unknown; name?: unknown; cookies: unknown[] }>) {
            const alias =
              typeof item.alias === "string"
                ? item.alias.trim()
                : typeof item.name === "string"
                  ? item.name.trim()
                  : "";
            out.push({ alias, rawCookies: JSON.stringify(item.cookies) });
          }
          return out;
        }
      }

      out.push({ alias: "", rawCookies: trimmed });
      return out;
    } catch {
      // Incomplete JSON falls back to the line/block formats below.
    }
  }

  if (/^\s*(?:---+|===+)\s*$/m.test(trimmed)) {
    const blocks = trimmed.split(/^\s*(?:---+|===+)\s*$/m);
    for (const block of blocks) {
      const cleanBlock = block.trim();
      if (!cleanBlock) continue;

      const lines = cleanBlock.split(/\r?\n/);
      const firstLine = lines[0]?.trim() || "";
      const isAliasHeader =
        firstLine.startsWith("#") &&
        !firstLine.startsWith("#HttpOnly_") &&
        !/^#\s*Netscape\b/i.test(firstLine) &&
        lines.length > 1;

      if (isAliasHeader) {
        const cookies = lines.slice(1).join("\n").trim();
        if (cookies) {
          out.push({ alias: firstLine.replace(/^#+\s*/, "").trim(), rawCookies: cookies });
        }
      } else if (lines.length === 1) {
        const parsed = parseLineWithAlias(firstLine);
        if (parsed) out.push(parsed);
      } else {
        out.push({ alias: "", rawCookies: cleanBlock });
      }
    }
    return out;
  }

  const isNetscape = /^[^\r\n]*\t[^\r\n]*\t[^\r\n]*\t[^\r\n]*\t[^\r\n]*\t[^\r\n]*\t/m.test(trimmed);
  if (isNetscape) {
    out.push({ alias: "", rawCookies: trimmed });
    return out;
  }

  for (const line of trimmed.split(/\r?\n/)) {
    const parsed = parseLineWithAlias(line);
    if (parsed) out.push(parsed);
  }
  return out;
}
