import { createTranslator } from '@zhin.js/kernel';
import localeZhCN from '../locales/zh-CN.json' with { type: 'json' };
import localeEn from '../locales/en.json' with { type: 'json' };

export const ownerApprovalMessages = createTranslator({ "zh-CN": localeZhCN.security["owner-approval-messages"], en: localeEn.security["owner-approval-messages"] });
