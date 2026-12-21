import { createTranslator } from '@zhin.js/kernel';
import localeZhCN from '../locales/zh-CN.json' with { type: 'json' };
import localeEn from '../locales/en.json' with { type: 'json' };

export const turnReplyMessages = createTranslator({ "zh-CN": localeZhCN.core["turn-reply-messages"], en: localeEn.core["turn-reply-messages"] });
