import { messages as t } from '../../src/i18n.js';
import { defineCommand } from 'zhin.js/command';
import type { Message, SendContent } from '@zhin.js/core/runtime';
import { groupSuiteConfigFor, type GroupSuiteConfig } from '../../src/config.js';
import { monthStartStr, resolveGroupId, statsRankCard } from '../../src/stats-lib.js';
import { resolveGroupSuiteRuntime } from '../../src/runtime-state.js';

export default defineCommand<GroupSuiteConfig, SendContent, Message>({
  description: '查看本月话唠排行', descriptionI18n: { en: "View this month's most active members" },
  alias: ['stats rank', '话唠排行'],
  preferredAliasI18n: { 'zh-CN': '话唠排行', en: 'stats rank' },
  execute({ config, input, owner, use, has, locale }) {
    const groupId = resolveGroupId({ ...input, locale });
    const title = groupId ? t(locale)('statsMonthGroup') : t(locale)('statsMonthAll');
    return statsRankCard(
      { ...input, locale },
      groupSuiteConfigFor({ config, has, use }, input),
      monthStartStr(),
      title,
      resolveGroupSuiteRuntime({ owner, use }),
    );
  },
});
