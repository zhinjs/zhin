import { createTranslator } from '@zhin.js/kernel';
import localeZhCN from '../locales/zh-CN.json' with { type: 'json' };
import localeEn from '../locales/en.json' with { type: 'json' };

export const interactionMessages = createTranslator({ "zh-CN": localeZhCN.built["interaction-messages"], en: localeEn.built["interaction-messages"] });
