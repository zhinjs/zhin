import { segment } from 'zhin.js';
import { defineCommand } from 'zhin.js/command';
import { DEFAULT_CARD_THEME } from '@zhin.js/components';
import { sixtySClientToken } from '../../src/client.js';
import { fetchMoyuData, formatMoyuText } from '../../src/handlers/moyu.js';
import { BRIEFING_CARD_WIDTH, buildMoyuCardHtml } from '../../src/cards.js';

export default defineCommand({
  alias: ['摸鱼日历'],
  preferredAliasI18n: { 'zh-CN': '摸鱼日历' },
  description: '摸鱼日历', descriptionI18n: { en: "Daily leisure calendar" },
  async execute({ use, locale }) {
    const data = await fetchMoyuData(use(sixtySClientToken), locale);
    const text = formatMoyuText(data, locale);
    const html = await buildMoyuCardHtml(data, locale);
    return segment.html({
      html,
      text,
      width: BRIEFING_CARD_WIDTH,
      backgroundColor: DEFAULT_CARD_THEME.canvas,
      fileName: 'moyu.png',
    });
  },
});
