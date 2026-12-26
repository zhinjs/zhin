import { defineCommand } from 'zhin.js/command';
import { segment } from 'zhin.js';
import type { Message, SendContent } from '@zhin.js/core/runtime';
import { groupSuiteConfigFor, type GroupSuiteConfig } from '../../src/config.js';
import { buildCheckinHtml, embedAvatar } from '../../src/checkin-card.js';
import { CARD_WIDTH, cardThemeFor } from '../../src/card-layout.js';
import { checkIn } from '../../src/checkin-lib.js';
import { resolveGroupSuiteRuntime } from '../../src/runtime-state.js';

export default defineCommand<GroupSuiteConfig, SendContent, Message>({
  description: '每日签到获得积分', descriptionI18n: { en: "Check in daily to earn points" },
  alias: ['checkin do', '签到'],
  preferredAliasI18n: { 'zh-CN': '签到' },
  async execute({ config, input, owner, use, has, locale }) {
    const cfg = groupSuiteConfigFor({ config, has, use }, input);
    const { text, receipt } = await checkIn({ ...input, locale }, cfg, resolveGroupSuiteRuntime({ owner, use }));
    if (!receipt) return text;
    // Platforms without pictures, and projects without a renderer, still get the plain text.
    const html = await buildCheckinHtml(receipt, await embedAvatar(receipt.avatar), locale, cfg.cardSkin);
    return segment.html({ html, text, width: CARD_WIDTH, backgroundColor: cardThemeFor(cfg.cardSkin).palette.canvas, fileName: 'checkin.png' });
  },
});
