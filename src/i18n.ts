import { english } from "./locales/en";
import { indonesian } from "./locales/id";

export type AppLanguage = "zh-CN" | "en" | "id";

const LANGUAGE_STORAGE_KEY = "maam_language";
const catalogs: Partial<Record<AppLanguage, Readonly<Record<string, string>>>> = {
  en: english,
  id: indonesian,
};

function loadLanguage(): AppLanguage {
  try {
    const saved = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (saved === "zh-CN" || saved === "en" || saved === "id") return saved;
  } catch {
  }
  if (/^zh(?:-|$)/i.test(navigator.language)) return "zh-CN";
  if (/^id(?:-|$)/i.test(navigator.language)) return "id";
  return "en";
}

const englishCatalog: Readonly<Record<string, string>> = english;

function lookup(source: string): string | undefined {
  const catalog = catalogs[language];
  if (catalog && Object.hasOwn(catalog, source)) return catalog[source];
  if (language !== "en" && Object.hasOwn(englishCatalog, source)) return englishCatalog[source];
  return undefined;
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
  const message = lookup(source) ?? source;
  return interpolate(message, values);
}

export function tHtml(source: string, ...values: MessageValue[]): string {
  const translated = lookup(source);
  const message = translated === undefined ? source : escapeHtml(translated);
  return interpolate(message, values);
}
