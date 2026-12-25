import {
  replyGameOperation,
  buildChoiceFallbackMap,
  channelKey,
  gamePlayerFromInput,
  parseChoicePayload,
  matchesGameTextFallback,
  resolveGameTextPayload,
} from '@zhin.js/plugin-game-hub/kit';
import type { Message } from '@zhin.js/core/runtime';
import { defineMiddleware } from 'zhin.js/middleware';
import { handleGuessChoice } from '../../src/game-flow.js';
import { resolveGameServices } from '../../src/runtime-store.js';
import { GUESS_PREFIX } from '../../src/view.js';

/** 文字入口只认按钮文字（数字留给 guess-digit）；普通聊天命中不了这些文字，就不查会话表。 */
const GUESS_LABEL_PROBE = labelsOnly(buildChoiceFallbackMap(GUESS_PREFIX, 'probe', [
  { id: 'quit', label: '放弃' },
]));

function labelsOnly(map: Record<string, string>): Record<string, string> {
  for (const key of Object.keys(map)) if (/^\d+$/u.test(key)) delete map[key];
  return map;
}

/**
 * 按钮 payload（`guess:session:quit|restart`）与按钮文字「放弃」（#1250）；「再来一局」由 `textWords` 处理。
 * 数字是猜测本身（guess-digit），这里不接受序号。
 */
export default defineMiddleware<Message>({
  target: 'inbound',
  async handle(context, next) {
    if (!context.input.sender?.id) { await next(); return; }
    const raw = context.input.content?.trim() ?? '';
    if (!raw || /^\d+$/u.test(raw)) { await next(); return; }
    const services = resolveGameServices(context);
    const message = gamePlayerFromInput(context.input);
    let payload = resolveGameTextPayload(raw);
    if (!payload?.startsWith(`${GUESS_PREFIX}:`)) {
      if (!matchesGameTextFallback(raw, GUESS_LABEL_PROBE)) { await next(); return; }
      const session = await services.getActiveForUser(channelKey(message), message.sender.id);
      if (!session) { await next(); return; }
      payload = resolveGameTextPayload(raw, labelsOnly(buildChoiceFallbackMap(GUESS_PREFIX, session.id, [{ id: 'quit', label: '放弃' }])));
      if (!payload) { await next(); return; }
    }
    const parsed = parseChoicePayload(payload, GUESS_PREFIX);
    if (!parsed || (parsed.choiceId !== 'quit' && parsed.choiceId !== 'restart')) {
      await next();
      return;
    }
    await replyGameOperation({ session: services, player: message, reply: content => context.input.$reply(content), input: context.input,
      run: () => handleGuessChoice(
      services,
      message,
      parsed.sessionId,
      parsed.choiceId,
    ) });
  },
});
