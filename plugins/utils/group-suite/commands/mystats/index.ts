import { defineCommand } from 'zhin.js/command';
import type { Message, SendContent } from '@zhin.js/core/runtime';
import type { GroupSuiteConfig } from '../../src/config.js';
import { myStatsCard } from '../../src/stats-lib.js';
import { resolveGroupSuiteRuntime } from '../../src/runtime-state.js';

export default defineCommand<GroupSuiteConfig, SendContent, Message>({
  alias: ['我的发言'],
  preferredAliasI18n: { 'zh-CN': '我的发言' },
  description: '查看个人消息统计', descriptionI18n: { en: "View your message statistics" },
  execute({ input, owner, use, locale, formatCommand }) {
    return myStatsCard({ ...input, locale }, resolveGroupSuiteRuntime({ owner, use }));
  },
});
