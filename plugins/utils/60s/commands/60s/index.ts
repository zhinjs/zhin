import { defineCommand } from 'zhin.js/command';
import { sixtySClientToken } from '../../src/client.js';
import handler from '../../src/handlers/60s-news.js';

export default defineCommand({
  alias: ['每日早报'],
  preferredAliasI18n: { 'zh-CN': '每日早报' },
  description: '每日60秒新闻', descriptionI18n: { en: "Daily 60-second news" },
  execute: ({ use, locale }) => handler(use(sixtySClientToken), locale),
});
