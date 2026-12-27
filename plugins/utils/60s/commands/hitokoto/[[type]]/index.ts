import { defineCommand } from 'zhin.js/command';
import { sixtySClientToken } from '../../../src/client.js';
import handler from '../../../src/handlers/hitokoto.js';

export default defineCommand({
  alias: ['随机一言'],
  preferredAliasI18n: { 'zh-CN': '随机一言' },
  description: '随机一言', descriptionI18n: { en: "Random quotation" },
  params: { type: { type: 'string', optional: true } },
  execute: ({ params, use, locale }) => handler(use(sixtySClientToken), { type: params.type != null ? String(params.type) : undefined }, locale),
});
