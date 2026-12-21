import zhCN from '../locales/zh-CN.json' with { type: 'json' };
import en from '../locales/en.json' with { type: 'json' };

/**
 * Built-in UI copy of `@zhin.js/ui` (ADR 0063 决策 1 第 5 条 / ADR 0071).
 * Keys are stable ids stored in `client/locales/<locale>.json`.
 */
export const CONSOLE_UI_LOCALES = Object.freeze(['zh-CN', 'zh-TW', 'en', 'ja', 'ko'] as const);

export type ConsoleUiBuiltInLocale = (typeof CONSOLE_UI_LOCALES)[number];
export type ConsoleUiLocale = ConsoleUiBuiltInLocale | (string & {});

export const DEFAULT_CONSOLE_UI_LOCALE: ConsoleUiLocale = 'zh-CN';

export type ConsoleUiMessageKey = keyof typeof zhCN;
export type ConsoleUiMessages = Readonly<Record<ConsoleUiMessageKey, string>>;

export const CONSOLE_UI_MESSAGES: Readonly<
  Partial<Record<ConsoleUiLocale, ConsoleUiMessages>> & {
    readonly 'zh-CN': ConsoleUiMessages;
    readonly en: ConsoleUiMessages;
  }
> = Object.freeze({
  'zh-CN': Object.freeze(zhCN),
  en: Object.freeze(en),
});

/**
 * Maps any BCP 47 tag onto a built-in locale: `zh*` → zh-CN, `en*` → en, otherwise the default.
 */
export function resolveConsoleUiLocale(locale: string | undefined | null): ConsoleUiLocale {
  if (!locale) return DEFAULT_CONSOLE_UI_LOCALE;
  const lower = locale.toLowerCase();
  if (lower.startsWith('zh')) return 'zh-CN';
  if (lower.startsWith('en')) return 'en';
  return DEFAULT_CONSOLE_UI_LOCALE;
}

export function formatConsoleUiMessage(template: string, values?: readonly unknown[]): string {
  if (!values || values.length === 0) return template;
  return template.replace(/\{(\d+)\}/gu, (match, index: string) => {
    const value = values[Number(index)];
    return value === undefined ? match : String(value);
  });
}
