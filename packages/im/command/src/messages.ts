import { createTranslator, type Locale } from '@zhin.js/kernel';
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };

/** Translates only display metadata explicitly supplied by its author. */
export function commandDescription(
  value: Readonly<{ description?: string; descriptionI18n?: Readonly<Partial<Record<Locale, string>>> }>,
  locale: Locale,
): string | undefined {
  return value.descriptionI18n?.[locale] ?? value.description;
}

/** Static dictionaries; the caller supplies the operation's language. */
export const commandMessages = createTranslator({ "zh-CN": localeZhCN.messages, en: localeEn.messages });
