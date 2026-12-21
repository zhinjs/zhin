import { createTranslator } from 'zhin.js/i18n';
import localeZhCN from '../../src/locales/zh-CN.json' with { type: 'json' };
import localeEn from '../../src/locales/en.json' with { type: 'json' };

export const messages = createTranslator({ "zh-CN": localeZhCN.agents.telegram.messages, en: localeEn.agents.telegram.messages });
