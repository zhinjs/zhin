import { messages as t } from '../../../src/i18n.js';
import { defineCommand } from 'zhin.js/command';
import type { Message, SendContent } from '@zhin.js/core/runtime';
import type { GroupSuiteConfig } from '../../../src/config.js';
import { keywordsForCommand } from '../../../src/keywords.js';
import { echoReply } from '../../../src/echo.js';

export default defineCommand<GroupSuiteConfig, SendContent, Message>({
  permit: ['group()', 'trusted'],
  description: '添加关键词回复：消息里带这个词就自动回复（需要管理员先开启关键词回复）', descriptionI18n: { en: "Add a keyword reply in this group: replies when a message contains the keyword (needs keywordReply); use teach for whole-message Q&A" },
  alias: ['keyword add', '添加关键词'],
  preferredAliasI18n: { 'zh-CN': '添加关键词', en: 'keyword add' },
  params: { keyword: { type: 'string' } },
  async execute(context) {
    const keyword = String(context.params.keyword ?? '');
    const reply = context.args.join(' ').trim();
    if (!keyword || !reply) return t(context.locale)('keywordRequired');
    const repository = keywordsForCommand(context.input, context);
    if (typeof repository === 'string') return repository;
    await repository.update(store => { store.set(keyword, reply); });
    // The stored reply is a template for the auto-reply; quoted here it is shown as written.
    return echoReply(mark => t(context.locale)('keywordAdded', { keyword: mark(keyword), reply: mark(reply) }));
  },
});
