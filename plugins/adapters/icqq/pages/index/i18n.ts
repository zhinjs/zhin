import { useMemo } from 'react';
import { createTranslator, KIT_MESSAGES, useCurrentLocale, type IntlTranslator } from '@zhin.js/client';
import localeEn from './locales/en.json' with { type: 'json' };
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };

/** Looks up a page text by its Chinese source; `{0}`, `{1}`… take the values in order. */
export type IcqqText = (zh: string, ...values: readonly (string | number)[]) => string;

const translatorFactory = createTranslator({
  'zh-CN': { ...KIT_MESSAGES['zh-CN'], ...localeZhCN },
  en: { ...KIT_MESSAGES.en, ...localeEn },
});

export function createIcqqText(locale: string): IcqqText {
  const translator = translatorFactory(locale) as IntlTranslator;
  return (zh, ...values) => (
    values.length === 0 ? translator(zh) : translator(zh, Object.fromEntries(values.entries()))
  );
}

/** The Chinese source text, for callers without a page locale. */
export const icqqSourceText = createIcqqText('zh-CN');

export function useIcqqText(): IcqqText {
  const locale = useCurrentLocale();
  return useMemo(() => createIcqqText(locale), [locale]);
}
