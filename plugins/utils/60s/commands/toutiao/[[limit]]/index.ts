import { defineCommand } from 'zhin.js/command';
import { sixtySClientToken } from '../../../src/client.js';
import handler from '../../../src/handlers/toutiao-hot.js';

export default defineCommand({
  alias: ['头条热搜'],
  preferredAliasI18n: { 'zh-CN': '头条热搜' },
  description: '头条热搜', descriptionI18n: { en: "Toutiao trending topics" },
  params: { limit: { type: 'number', default: 10 } },
  execute: ({ params, use, locale }) => handler(use(sixtySClientToken), { limit: Number(params.limit) }, locale),
});
