import { createTranslator, type Locale } from 'zhin.js/i18n';
import type { MusicSource } from './types.js';
import { SOURCE_DISPLAY_NAME } from './config.js';
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };
export const messages = createTranslator({ "zh-CN": localeZhCN.i18n, en: localeEn.i18n });
const EN_SOURCE_NAMES: Record<MusicSource, string> = { qq: 'QQ Music', netease: 'NetEase Cloud Music', kuwo: 'Kuwo', kugou: 'Kugou' };
export function sourceName(source: MusicSource, locale: Locale = 'zh-CN'): string {
  return locale === 'en' ? EN_SOURCE_NAMES[source] : SOURCE_DISPLAY_NAME[source];
}
export function usage(locale: Locale, command: string | undefined): string {
  return command === undefined ? '' : messages(locale)('usage', { command });
}
