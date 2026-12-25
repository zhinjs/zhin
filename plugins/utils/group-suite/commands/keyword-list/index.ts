import { messages as t } from '../../src/i18n.js';
import { defineCommand } from 'zhin.js/command';
import type { Message, SendContent } from '@zhin.js/core/runtime';
import type { GroupSuiteConfig } from '../../src/config.js';
import { keywordsForCommand } from '../../src/keywords.js';
import { createEcho } from '../../src/echo.js';

export default defineCommand<GroupSuiteConfig, SendContent, Message>({
  permit: ['group()'],
  description: '查看本群的关键词回复（消息里带关键词就回复）', descriptionI18n: { en: "List this group's keyword replies (contains match; teach Q&A pairs are in teach-list)" },
  alias: ['keyword list', '关键词列表'],
  preferredAliasI18n: { 'zh-CN': '关键词列表', en: 'keyword list' },
  menu: 'detail',
  async execute(context) {
    const repository = keywordsForCommand(context.input, context);
    if (typeof repository === 'string') return repository;
    const entries = await repository.read();
    const hint = t(context.locale)('keywordOtherSystem');
    if (entries.length === 0) return `${t(context.locale)('keywordEmpty')}\n${hint}`;
    // Stored keywords and replies are quoted as written, never expanded as templates.
    const echo = createEcho();
    const lines = entries.map(([k, v], i) => `${i + 1}. 「${echo.mark(k)}」→「${echo.mark(v)}」`);
    return echo.content(t(context.locale)('keywordList', { count: entries.length, lines: lines.join('\n'), hint }));
  },
});
