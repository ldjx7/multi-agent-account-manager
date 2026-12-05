// src/i18n.ts — versi Bahasa Indonesia (ganti file asli dengan isi ini)
// Perubahan dari versi upstream:
// - AppLanguage bertambah "id"
// - import { indonesian } dari "./locales/id"
// - translations menjadi peta per bahasa (zh-CN memakai string sumber apa adanya)
// - loadLanguage() menerima "id" yang tersimpan dan mendeteksi bahasa browser id-ID
// - t() / tHtml() memakai peta bahasa aktif, bukan hanya saat bahasa = "en"

import { english } from "./locales/en";
import { indonesian } from "./locales/id";

export type AppLanguage = "zh-CN" | "en" | "id";

const LANGUAGE_STORAGE_KEY = "maam_language";
const translations: Readonly<Record<AppLanguage, Readonly<Record<string, string>>>> = {
  "zh-CN": {},
  en: english,
  id: indonesian,
};

function loadLanguage(): AppLanguage {
  try {
    const saved = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (saved === "zh-CN" || saved === "en" || saved === "id") return saved;
  } catch {
  }
  if (/^id(?:-|$)/i.test(navigator.language)) return "id";
  return /^zh(?:-|$)/i.test(navigator.language) ? "zh-CN" : "en";
}

let language = loadLanguage();
document.documentElement.lang = language;

export function getLanguage(): AppLanguage {
  return language;
}

export function setLanguage(next: AppLanguage): void {
  language = next;
  document.documentElement.lang = next;
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
  } catch {
  }
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

type MessageValue = string | number | boolean | null | undefined;

function interpolate(message: string, values: MessageValue[]): string {
  if (values.length === 0) return message;
  return message.replace(/\{(\d+)\}/g, (placeholder, index) =>
    Number(index) < values.length ? String(values[Number(index)]) : placeholder
  );
}

export function t(source: string, ...values: MessageValue[]): string {
  const table = translations[language];
  const message = language !== "zh-CN" && Object.hasOwn(table, source) ? table[source] : source;
  return interpolate(message, values);
}

export function tHtml(source: string, ...values: MessageValue[]): string {
  const table = translations[language];
  const message = language !== "zh-CN" && Object.hasOwn(table, source) ? escapeHtml(table[source]) : source;
  return interpolate(message, values);
}
