import type { ConsoleLocale } from '@zhin.js/console';
import localeZhCN from '../locales/zh-CN.json' with { type: 'json' };
import localeEn from '../locales/en.json' with { type: 'json' };
import { createTranslator, detectDocumentLocale, resolveLocaleChain, type IntlMessageTree } from '../ui/intl.js';

const adapterConsoleTranslator = createTranslator<IntlMessageTree>({
  'zh-CN': { ...localeZhCN.kit, ...localeZhCN.adapterConsole },
  en: { ...localeEn.kit, ...localeEn.adapterConsole },
});

export function adapterConsoleText(
  locale: ConsoleLocale,
  zh: string,
  ...values: (string | number)[]
): string {
  if (values.length === 0) return adapterConsoleTranslator(locale)(zh);
  const map: Record<string, string | number> = {};
  for (let i = 0; i < values.length; i++) map[String(i)] = values[i]!;
  return adapterConsoleTranslator(locale)(zh, map);
}

export const adapterConsoleLocale = detectDocumentLocale;

/**
 * 按语言挑选服务端返回的 i18n 文案；缺失时保留原文。
 * 原文就是中文：语言链走到 zh-CN 就返回原文，不再落到末尾的 en 兜底。
 */
export function pickI18n(
  locale: ConsoleLocale,
  original: string | undefined,
  i18n: Readonly<Record<string, string>> | undefined,
): string | undefined {
  if (!original || !i18n) return original;
  for (const tag of resolveLocaleChain(locale)) {
    const hit = i18n[tag];
    if (hit) return hit;
    if (tag === 'zh-CN') return original;
  }
  return original;
}
