import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };
import { createTranslator, formatList, type Locale } from 'zhin.js/i18n';

const translate = createTranslator({ 'zh-CN': localeZhCN.messages, en: localeEn.messages });

export type NettoolsMessageKey = keyof typeof localeZhCN.messages;
export type NettoolsMessageValue = string | number | NettoolsMessage | readonly (string | NettoolsMessage)[];
export interface NettoolsMessage {
  readonly key: NettoolsMessageKey;
  readonly values: Readonly<Record<string, NettoolsMessageValue>>;
}

/** Stable source keys preserve nested provider/target reasons until the caller chooses a language. */
export function message(key: NettoolsMessageKey, values: Readonly<Record<string, NettoolsMessageValue>> = {}): NettoolsMessage {
  return { key, values };
}

export function formatMessage(detail: NettoolsMessage, locale: Locale = 'zh-CN'): string {
  const value = (item: NettoolsMessageValue): string | number => {
    if (typeof item === 'string' || typeof item === 'number') return item;
    if (Array.isArray(item)) return formatList(locale, item.map((part) => String(value(part))), { separator: 'semicolon' });
    return formatMessage(item as NettoolsMessage, locale);
  };
  return translate(locale)(detail.key, Object.fromEntries(Object.entries(detail.values).map(([key, item]) => [key, value(item)])));
}
