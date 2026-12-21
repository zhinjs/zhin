import { createTranslator } from '@zhin.js/kernel';
import localeZhCN from '../locales/zh-CN.json' with { type: 'json' };
import localeEn from '../locales/en.json' with { type: 'json' };

export const managementMessages = createTranslator({ "zh-CN": localeZhCN.init["management-messages"], en: localeEn.init["management-messages"] });
