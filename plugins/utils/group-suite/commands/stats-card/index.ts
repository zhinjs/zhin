import { messages as t } from '../../src/i18n.js';
import { defineCommand } from 'zhin.js/command';
import { segment } from 'zhin.js';
import type { Message, SendContent } from '@zhin.js/core/runtime';
import { groupSuiteConfigFor, type GroupSuiteConfig } from '../../src/config.js';
import { resolveGroupSuiteRuntime } from '../../src/runtime-state.js';
import { flushStatsBuffer, queryStats, resolveGroupId } from '../../src/stats-lib.js';
import { buildStatsRankReportData } from '../../src/stats-data.js';
import { buildStatsRankHtml } from '../../src/stats-card.js';
import { CARD_WIDTH, cardThemeFor } from '../../src/card-layout.js';
import { todayStr, resolveSender } from '../../src/shared-runtime.js';

export default defineCommand<GroupSuiteConfig, SendContent, Message>({
  description: '查看今日群消息统计卡片（不支持图片时显示文本）', descriptionI18n: { en: "View today's group statistics card, with a text fallback" },
  alias: ['stats card', '群统计'],
  preferredAliasI18n: { 'zh-CN': '群统计', en: 'stats card' },
  permit: ['group()'],
  async execute(context) {
    if (!context.input) throw new Error('Group statistics require an incoming message');
    const runtime = resolveGroupSuiteRuntime(context);
    await flushStatsBuffer(runtime);
    const stats = await queryStats(resolveGroupId(context.input), todayStr(), runtime);
    const cfg = groupSuiteConfigFor(context, context.input);
    const data = buildStatsRankReportData(stats, t(context.locale)('statsTodayGroup'),
      cfg.rankSize, resolveSender(context.input).id);
    return segment.html({
      html: await buildStatsRankHtml(data, context.locale, cfg.cardSkin),
      width: CARD_WIDTH,
      backgroundColor: cardThemeFor(cfg.cardSkin).palette.canvas,
      fileName: 'group-stats.png',
    });
  },
});
