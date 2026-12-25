import {
  replyGameOperation,
  buildChoiceFallbackMap,
  channelKey,
  gamePlayerFromInput,
  parseChoicePayload,
  matchesGameTextFallback,
  resolveGameTextPayload,
} from '@zhin.js/plugin-game-hub/kit';
import { defineMiddleware } from 'zhin.js/middleware';
import type { Message } from '@zhin.js/core/runtime';
import { resolveGameServices } from '../../src/runtime-store.js';
import { BJ_PREFIX, handleChoice } from '../../src/game-flow.js';

const BJ_ACTIVE_CHOICES = [
  { id: 'hit', label: '要牌' },
  { id: 'stand', label: '停牌' },
  { id: 'quit', label: '放弃' },
];
/** 只看键、不看会话的探测映射：普通聊天命中不了它，就不查会话表。 */
const BJ_TEXT_PROBE = buildChoiceFallbackMap(BJ_PREFIX, 'probe', BJ_ACTIVE_CHOICES);

/**
 * 文本入口：按钮 payload（`bj:session:hit|stand|restart`）与数字 fallback
 * （『1 要牌 2 停牌』，对应 view 的选项）。终局的「再来一局」由 `textWords` 处理。
 */
export default defineMiddleware<Message>({
  target: 'inbound',
  async handle(context, next) {
    if (!context.input.sender?.id) { await next(); return; }
    const raw = context.input.content?.trim() ?? '';
    if (!raw) {
      await next();
      return;
    }
    const services = resolveGameServices(context);
    const message = gamePlayerFromInput(context.input);
    const ch = channelKey(message);

    // 直接 payload（QQ 指令预填 / Sandbox action→text）
    const payloadFromText = resolveGameTextPayload(raw);
    if (payloadFromText?.startsWith(`${BJ_PREFIX}:`)) {
      const parsed = parseChoicePayload(payloadFromText, BJ_PREFIX);
      if (parsed) {
        const session = await services.getById(parsed.sessionId);
        if (session?.channel_key === ch) {
          await replyGameOperation({ session: services, player: message, reply: content => context.input.$reply(content), input: context.input,
      run: () => handleChoice(services, message, parsed.sessionId, parsed.choiceId) });
          return;
        }
      }
      await next();
      return;
    }

    if (!matchesGameTextFallback(raw, BJ_TEXT_PROBE)) {
      await next();
      return;
    }

    const session = await services.getActiveForUser(ch, message.sender.id);
    if (!session) {
      await next();
      return;
    }

    const map = buildChoiceFallbackMap(BJ_PREFIX, session.id, BJ_ACTIVE_CHOICES);
    const payload = resolveGameTextPayload(raw, map);
    const parsed = payload ? parseChoicePayload(payload, BJ_PREFIX) : null;
    if (!parsed || parsed.sessionId !== session.id) {
      await next();
      return;
    }

    await replyGameOperation({ session: services, player: message, reply: content => context.input.$reply(content), input: context.input,
      run: () => handleChoice(services, message, session.id, parsed.choiceId) });
  },
});
