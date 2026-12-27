import { segment } from 'zhin.js';
import { defineCommand } from 'zhin.js/command';
import { DEFAULT_CARD_THEME } from '@zhin.js/components';
import { sixtySClientToken } from '../../src/client.js';
import { fetchGoldPriceData, formatGoldPriceText } from '../../src/handlers/gold-price.js';
import { BRIEFING_CARD_WIDTH, buildGoldCardHtml } from '../../src/cards.js';

export default defineCommand({
  alias: ['今日金价'],
  preferredAliasI18n: { 'zh-CN': '今日金价' },
  description: '今日金价', descriptionI18n: { en: "Today's gold prices" },
  async execute({ use, locale }) {
    const data = await fetchGoldPriceData(use(sixtySClientToken), locale);
    const text = formatGoldPriceText(data, locale);
    const html = await buildGoldCardHtml(data, locale);
    return segment.html({
      html,
      text,
      width: BRIEFING_CARD_WIDTH,
      backgroundColor: DEFAULT_CARD_THEME.canvas,
      fileName: 'gold-price.png',
    });
  },
});
