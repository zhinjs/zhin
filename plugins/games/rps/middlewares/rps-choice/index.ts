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
import { handleChoice, RPS_PREFIX } from '../../src/game-flow.js';

const RPS_CHOICES = [
  { id: 'rock', label: '石头' },
  { id: 'paper', label: '布' },
  { id: 'scissors', label: '剪刀' },
  { id: 'quit', label: '放弃' },
];
/** 只看键、不看会话的探测映射：普通聊天命中不了它，就不查会话表。 */
const RPS_TEXT_PROBE = buildChoiceFallbackMap(RPS_PREFIX, 'probe', RPS_CHOICES);

/**
 * 文本入口：按钮 payload（`rps:session:rock|paper|scissors|restart`）与数字 fallback
 * （『1石头 2布 3剪刀』，对应 view 的 fallbackHint）。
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
    if (payloadFromText?.startsWith(`${RPS_PREFIX}:`)) {
      const parsed = parseChoicePayload(payloadFromText, RPS_PREFIX);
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

    if (!matchesGameTextFallback(raw, RPS_TEXT_PROBE)) {
      await next();
      return;
    }

    const session = await services.getActiveForUser(ch, message.sender.id);
    if (!session || session.status !== 'active') {
      await next();
      return;
    }

    const map = buildChoiceFallbackMap(RPS_PREFIX, session.id, RPS_CHOICES);
    const payload = resolveGameTextPayload(raw, map);
    const parsed = payload ? parseChoicePayload(payload, RPS_PREFIX) : null;
    if (!parsed || parsed.sessionId !== session.id) {
      await next();
      return;
    }

    await replyGameOperation({ session: services, player: message, reply: content => context.input.$reply(content), input: context.input,
      run: () => handleChoice(services, message, session.id, parsed.choiceId) });
  },
});
