import { defineCommand } from 'zhin.js/command';
import { sixtySClientToken } from '../../src/client.js';
import handler from '../../src/handlers/bing-image.js';

export default defineCommand({
  alias: ['每日壁纸', '必应壁纸'],
  preferredAliasI18n: { 'zh-CN': '每日壁纸' },
  description: 'Bing 每日壁纸', descriptionI18n: { en: "Bing daily wallpaper" },
  execute: ({ use, locale }) => handler(use(sixtySClientToken), locale),
});
