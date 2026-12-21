import { createTranslator } from 'zhin.js/i18n';
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };

export const outboundMessages = createTranslator({ "zh-CN": localeZhCN.i18n, en: localeEn.i18n });
