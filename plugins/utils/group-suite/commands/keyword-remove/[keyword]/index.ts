import { messages as t } from '../../../src/i18n.js';
import { defineCommand } from 'zhin.js/command';
import type { Message, SendContent } from '@zhin.js/core/runtime';
import type { GroupSuiteConfig } from '../../../src/config.js';
import { keywordsForCommand } from '../../../src/keywords.js';
import { echoReply } from '../../../src/echo.js';

export default defineCommand<GroupSuiteConfig, SendContent, Message>({
  permit: ['group()', 'trusted'],
  description: '删除本群的一条关键词回复', descriptionI18n: { en: "Delete a keyword reply in this group (use forget for teach Q&A pairs)" },
  alias: ['keyword remove', '删除关键词'],
  preferredAliasI18n: { 'zh-CN': '删除关键词', en: 'keyword remove' },
  params: { keyword: { type: 'string' } },
  async execute(context) {
    const keyword = String(context.params.keyword ?? '');
    if (!keyword) return t(context.locale)('keywordRemoveRequired');
    const repository = keywordsForCommand(context.input, context);
    if (typeof repository === 'string') return repository;
    if (!(await repository.read()).some(([entry]) => entry === keyword)) return echoReply(mark => t(context.locale)('keywordMissing', { keyword: mark(keyword) }));
    await repository.update(store => { store.delete(keyword); });
    return echoReply(mark => t(context.locale)('keywordRemoved', { keyword: mark(keyword) }));
  },
});
