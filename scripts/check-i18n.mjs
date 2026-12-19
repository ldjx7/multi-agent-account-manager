// Locale dictionary sanity check: duplicate keys, empty values,
// placeholder parity with the source string, and missing keys across locales.
// Run: node scripts/check-i18n.mjs [locales-dir]
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2] ?? "src/locales";
const files = readdirSync(dir).filter((f) => f.endsWith(".ts")).sort();
if (files.length === 0) {
  console.error(`No locale files found in ${dir}`);
  process.exit(1);
}

// Matches one "key": "value" entry per line, the style used in src/locales.
const entryRe = /^\s*"((?:[^"\\]|\\.)*)"\s*:\s*"((?:[^"\\]|\\.)*)"\s*,?\s*$/;
const placeholders = (s) => [...s.matchAll(/\{(\d+)\}/g)].map((m) => m[1]).sort().join(",");

let failed = false;
const locales = new Map();
for (const file of files) {
  const entries = new Map();
  const lines = readFileSync(join(dir, file), "utf8").split("\n");
  lines.forEach((line, i) => {
    const m = line.match(entryRe);
    if (!m) return;
    const [, key, value] = m;
    if (entries.has(key)) {
      console.error(`${file}:${i + 1} duplicate key: ${key}`);
      failed = true;
    }
    if (value.trim() === "") {
      console.error(`${file}:${i + 1} empty value for key: ${key}`);
      failed = true;
    }
    if (placeholders(key) !== placeholders(value)) {
      console.error(`${file}:${i + 1} placeholder mismatch: ${key} -> ${value}`);
      failed = true;
    }
    entries.set(key, value);
  });
  locales.set(file, entries);
  console.log(`${file}: ${entries.size} entries`);
}

const [first, ...rest] = [...locales.entries()];
for (const [file, entries] of rest) {
  const missing = [...first[1].keys()].filter((k) => !entries.has(k));
  const extra = [...entries.keys()].filter((k) => !first[1].has(k));
  if (missing.length || extra.length) {
    console.error(`${file}: ${missing.length} missing / ${extra.length} extra keys vs ${first[0]}`);
    for (const k of missing.slice(0, 10)) console.error(`  missing: ${k}`);
    for (const k of extra.slice(0, 10)) console.error(`  extra: ${k}`);
    failed = true;
  }
}

if (failed) process.exit(1);
console.log("i18n check OK");
