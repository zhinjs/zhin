import { segment } from 'zhin.js';
import { defineCommand } from 'zhin.js/command';
import { DEFAULT_CARD_THEME } from '@zhin.js/components';
import { sixtySClientToken } from '../../src/client.js';
import { fetchNewsData, formatNewsText } from '../../src/handlers/60s-news.js';
import { BRIEFING_CARD_WIDTH, buildNewsCardHtml } from '../../src/cards.js';

export default defineCommand({
  alias: ['每日早报'],
  preferredAliasI18n: { 'zh-CN': '每日早报' },
  description: '每日60秒新闻', descriptionI18n: { en: "Daily 60-second news" },
  async execute({ use, locale }) {
    const data = await fetchNewsData(use(sixtySClientToken), locale);
    const text = formatNewsText(data, locale);
    const html = await buildNewsCardHtml(data, locale);
    return segment.html({
      html,
      text,
      width: BRIEFING_CARD_WIDTH,
      backgroundColor: DEFAULT_CARD_THEME.canvas,
      fileName: '60s-news.png',
    });
  },
});
