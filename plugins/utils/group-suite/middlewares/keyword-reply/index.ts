import { defineMiddleware } from 'zhin.js/middleware';
import type { Message } from '@zhin.js/core/runtime';
import { groupSuiteConfigFor, type GroupSuiteConfig } from '../../src/config.js';
import { matchKeyword } from '../../src/keyword-store.js';
import { keywords } from '../../src/keywords.js';

/** This plugin's own keyword commands on an account without a command prefix. */
const KEYWORD_COMMAND = /^(?:\S+\s+)?keyword[- ](?:add|remove)\s/u;

/**
 * Keyword auto-reply (enabled via config.keywordReply).
 * Uses Runtime Message.content / metadata (legacy used $raw / $channel).
 */
export default defineMiddleware<Message, GroupSuiteConfig>({
  target: 'inbound',
  async handle(context, next) {
    const config = groupSuiteConfigFor(context, context.input);
    if (!config.keywordReply) {
      await next();
      return;
    }
    if (context.input.conversation.kind !== 'group') {
      await next();
      return;
    }
    const text = typeof context.input.content === 'string' ? context.input.content.trim() : '';
    if (!text) {
      await next();
      return;
    }
    // Keywords match anywhere in the text, so `/keyword-remove 链接` would be answered instead of run.
    const prefix = context.input.commandPrefix;
    // A command may follow a mention of the bot, like in the command router.
    const command = text.replace(/^(?:@\S+\s+)+/u, '');
    if (prefix ? command.startsWith(prefix) : KEYWORD_COMMAND.test(command)) {
      await next();
      return;
    }
    const reply = matchKeyword(text, new Map(await keywords(context.input, context).read()));
    if (reply) {
      await context.input.$reply(reply);
      return;
    }
    await next();
  },
});
