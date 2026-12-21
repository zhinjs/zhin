import { createTranslator } from '@zhin.js/kernel';
import localeZhCN from '../../locales/zh-CN.json' with { type: 'json' };
import localeEn from '../../locales/en.json' with { type: 'json' };

/**
 * #1250: bilingual text of the IM approval cards and of the `approve` / `deny` replies. The command
 * spellings are not part of the catalog: they come from the recipient's real command prefix.
 */
export const toolApprovalImMessages = createTranslator({ "zh-CN": localeZhCN["plugin-runtime"].host["tool-approval-im-messages"], en: localeEn["plugin-runtime"].host["tool-approval-im-messages"] });
