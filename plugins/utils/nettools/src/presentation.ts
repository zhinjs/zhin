import { createTranslator } from 'zhin.js/i18n';
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };

export const messages = createTranslator({ "zh-CN": localeZhCN.presentation, en: localeEn.presentation });
