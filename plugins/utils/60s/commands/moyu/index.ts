import { defineCommand } from 'zhin.js/command';
import { sixtySClientToken } from '../../src/client.js';
import handler from '../../src/handlers/moyu.js';

export default defineCommand({
  alias: ['摸鱼日历'],
  preferredAliasI18n: { 'zh-CN': '摸鱼日历' },
  description: '摸鱼日历', descriptionI18n: { en: "Daily leisure calendar" },
  execute: ({ use, locale }) => handler(use(sixtySClientToken), locale),
});
