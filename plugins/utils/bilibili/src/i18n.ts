import { createTranslator, type Locale } from 'zhin.js/i18n';
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };
export const messages = createTranslator({ "zh-CN": localeZhCN.i18n, en: localeEn.i18n });
export function kindText(kind: unknown, locale: Locale = 'zh-CN'): string {
  return messages(locale)(kind === 'live' || kind === 'dynamic' ? kind : 'all');
}
export function commandHint(locale: Locale, invocation: string | undefined, args: string): string {
  return invocation === undefined ? '' : '\n' + messages(locale)('usage', { command: `${invocation} ${args}` });
}
