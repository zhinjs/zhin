import { defineCommand } from 'zhin.js/command';
import { sixtySClientToken } from '../../../src/client.js';
import handler, { readTranslation } from '../../../src/handlers/translate.js';

export default defineCommand({
  alias: ['翻译'],
  preferredAliasI18n: { 'zh-CN': '翻译' },
  description: '文本翻译', descriptionI18n: { en: "Translate text" },
  params: { text: { type: 'string' } },
  execute: ({ params, args, use, locale }) => handler(use(sixtySClientToken), readTranslation([params.text, ...args].map(String)), locale),
});
