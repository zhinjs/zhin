import { messages as t } from '../../src/i18n.js';
import { defineCommand } from 'zhin.js/command';
import type { Message, SendContent } from '@zhin.js/core/runtime';
import { groupSuiteConfigFor, type GroupSuiteConfig } from '../../src/config.js';
import { todayStr } from '../../src/shared-runtime.js';
import { resolveGroupId, statsRankCard } from '../../src/stats-lib.js';
import { resolveGroupSuiteRuntime } from '../../src/runtime-state.js';

export default defineCommand<GroupSuiteConfig, SendContent, Message>({
  alias: ['今日发言'],
  preferredAliasI18n: { 'zh-CN': '今日发言' },
  description: '查看今日消息统计', descriptionI18n: { en: "View today's message statistics" },
  execute({ config, input, owner, use, has, locale }) {
    const groupId = resolveGroupId({ ...input, locale });
    const title = groupId ? t(locale)('statsTodayGroup') : t(locale)('statsTodayAll');
    return statsRankCard(
      { ...input, locale },
      groupSuiteConfigFor({ config, has, use }, input),
      todayStr(),
      title,
      resolveGroupSuiteRuntime({ owner, use }),
    );
  },
});
