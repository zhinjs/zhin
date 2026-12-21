import { createTranslator } from '@zhin.js/kernel';
import localeZhCN from '../../locales/zh-CN.json' with { type: 'json' };
import localeEn from '../../locales/en.json' with { type: 'json' };

/**
 * #1250: bilingual text of the group-rule card, notices and `rule …` replies. Command spellings are not
 * part of the catalog: they come from the group Endpoint's real command prefix.
 */
export const groupRuleMessages = createTranslator({ "zh-CN": localeZhCN["plugin-runtime"].ingress["group-rule-messages"], en: localeEn["plugin-runtime"].ingress["group-rule-messages"] });
