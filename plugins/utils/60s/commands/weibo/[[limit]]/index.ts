import { defineCommand } from 'zhin.js/command';
import { sixtySClientToken } from '../../../src/client.js';
import handler from '../../../src/handlers/weibo-hot.js';

export default defineCommand({
  alias: ['微博热搜'],
  preferredAliasI18n: { 'zh-CN': '微博热搜' },
  description: '微博热搜', descriptionI18n: { en: "Weibo trending topics" },
  params: { limit: { type: 'number', default: 10 } },
  execute: ({ params, use, locale }) => handler(use(sixtySClientToken), { limit: Number(params.limit) }, locale),
});
