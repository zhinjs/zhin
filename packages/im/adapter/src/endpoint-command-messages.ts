import { createTranslator } from '@zhin.js/kernel';
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };

export const endpointCommandMessages = createTranslator({ "zh-CN": localeZhCN["endpoint-command-messages"], en: localeEn["endpoint-command-messages"] });
