import { defineCommand } from 'zhin.js/command';
import type { Message, SendContent } from '@zhin.js/core/runtime';
import { groupSuiteConfigFor, type GroupSuiteConfig } from '../../src/config.js';
import { myStatsCard } from '../../src/stats-lib.js';
import { resolveGroupSuiteRuntime } from '../../src/runtime-state.js';

export default defineCommand<GroupSuiteConfig, SendContent, Message>({
  alias: ['我的发言'],
  preferredAliasI18n: { 'zh-CN': '我的发言' },
  description: '查看个人消息统计', descriptionI18n: { en: "View your message statistics" },
  execute({ config, input, owner, use, has, locale }) {
    const cfg = groupSuiteConfigFor({ config, has, use }, input);
    return myStatsCard({ ...input, locale }, resolveGroupSuiteRuntime({ owner, use }), cfg.cardSkin);
  },
});
