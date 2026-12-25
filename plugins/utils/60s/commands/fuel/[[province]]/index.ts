import { defineCommand } from 'zhin.js/command';
import { sixtySClientToken } from '../../../src/client.js';
import handler from '../../../src/handlers/fuel-price.js';

export default defineCommand({
  alias: ['今日油价'],
  preferredAliasI18n: { 'zh-CN': '今日油价' },
  description: '今日油价', descriptionI18n: { en: "Today's fuel prices" },
  params: { province: { type: 'string', optional: true } },
  execute: ({ params, use, locale }) => handler(use(sixtySClientToken), { province: params.province != null ? String(params.province) : undefined }, locale),
});
