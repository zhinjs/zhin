import { createTranslator } from '@zhin.js/kernel';
import localeZhCN from '../locales/zh-CN.json' with { type: 'json' };
import localeEn from '../locales/en.json' with { type: 'json' };

export const activityMessages = createTranslator({ "zh-CN": localeZhCN["activity-feedback"].messages, en: localeEn["activity-feedback"].messages });
