import type { WorkbenchLocale } from './types.js';

export { useCurrentLocale, useTranslations } from '@zhin.js/client';

export function pickText(locale: WorkbenchLocale, zh: string, en: string): string {
  return locale === 'en' ? en : zh;
}

export function pickFieldText(
  locale: WorkbenchLocale,
  fallback: string | undefined,
  i18n?: Readonly<Record<string, string>>,
): string | undefined {
  if (i18n) {
    const direct = i18n[locale] ?? i18n[locale === 'en' ? 'en' : 'zh-CN'];
    if (direct) return direct;
  }
  return fallback;
}
