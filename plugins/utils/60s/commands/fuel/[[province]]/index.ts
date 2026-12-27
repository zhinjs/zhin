import { segment } from 'zhin.js';
import { defineCommand } from 'zhin.js/command';
import { DEFAULT_CARD_THEME } from '@zhin.js/components';
import { sixtySClientToken } from '../../../src/client.js';
import { fetchFuelPriceData, formatFuelPriceText } from '../../../src/handlers/fuel-price.js';
import { BRIEFING_CARD_WIDTH, buildFuelCardHtml } from '../../../src/cards.js';

export default defineCommand({
  alias: ['今日油价'],
  preferredAliasI18n: { 'zh-CN': '今日油价' },
  description: '今日油价', descriptionI18n: { en: "Today's fuel prices" },
  params: { province: { type: 'string', optional: true } },
  async execute({ params, use, locale }) {
    const province = params.province != null ? String(params.province) : undefined;
    const data = await fetchFuelPriceData(use(sixtySClientToken), { province }, locale);
    const text = formatFuelPriceText(data, locale);
    const html = await buildFuelCardHtml(data, locale);
    return segment.html({
      html,
      text,
      width: BRIEFING_CARD_WIDTH,
      backgroundColor: DEFAULT_CARD_THEME.canvas,
      fileName: 'fuel-price.png',
    });
  },
});
