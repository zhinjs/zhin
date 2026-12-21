import localeZhCN from '../locales/zh-CN.json' with { type: 'json' };
import localeEn from '../locales/en.json' with { type: 'json' };
import type { IntlLocaleMessagesMap } from './intl.js';

/** Built-in Console client component messages loaded from `client/locales/<locale>.json`. */
export const KIT_MESSAGES: IntlLocaleMessagesMap = Object.freeze({
  'zh-CN': Object.freeze(localeZhCN.kit),
  en: Object.freeze(localeEn.kit),
});

/** Merge a flat page dictionary on top of `KIT_MESSAGES` when declarative specs supply custom overrides. */
export function mergeKitLocaleMessages(
  overrides?: Readonly<Record<string, string>>,
): IntlLocaleMessagesMap {
  if (!overrides) return KIT_MESSAGES;
  const zhExtra: Record<string, string> = {};
  for (const key of Object.keys(overrides)) zhExtra[key] = key;
  return {
    'zh-CN': { ...localeZhCN.kit, ...zhExtra },
    en: { ...localeEn.kit, ...overrides },
  };
}
