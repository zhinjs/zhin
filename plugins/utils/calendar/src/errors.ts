import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };
import { createTranslator, type Locale } from 'zhin.js/i18n';

const messages = createTranslator({ 'zh-CN': localeZhCN.errors, en: localeEn.errors });

/** Calendar-owned failures retain their code and raw parameters until presentation. */
export class CalendarError extends Error {
  readonly code: keyof typeof localeZhCN.errors;
  readonly params: Readonly<Record<string, string | number>>;

  constructor(code: keyof typeof localeZhCN.errors, params: Readonly<Record<string, string | number>> = {}, locale?: Locale) {
    super(messages(locale)(code, params));
    this.name = 'CalendarError';
    this.code = code;
    this.params = params;
  }
  format(locale?: Locale): string { return messages(locale)(this.code, this.params); }
}
