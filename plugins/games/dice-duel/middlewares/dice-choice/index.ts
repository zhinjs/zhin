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
import { DICE_PREFIX, handleChoice } from '../../src/game-flow.js';

const DICE_CHOICES = [
  { id: 'roll', label: '掷骰' },
  { id: 'quit', label: '放弃' },
];
/** 只看键、不看会话的探测映射：普通聊天命中不了它，就不查会话表。 */
const DICE_TEXT_PROBE = buildChoiceFallbackMap(DICE_PREFIX, 'probe', DICE_CHOICES);

/**
 * 文本入口：按钮 payload（`dice:session:roll|restart`）与数字 fallback
 * （『回复 1 掷骰』，对应 view 的 fallbackHint）。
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
    if (payloadFromText?.startsWith(`${DICE_PREFIX}:`)) {
      const parsed = parseChoicePayload(payloadFromText, DICE_PREFIX);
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

    if (!matchesGameTextFallback(raw, DICE_TEXT_PROBE)) {
      await next();
      return;
    }

    const session = await services.getActiveForUser(ch, message.sender.id);
    if (!session || session.status !== 'active') {
      await next();
      return;
    }

    const map = buildChoiceFallbackMap(DICE_PREFIX, session.id, DICE_CHOICES);
    const payload = resolveGameTextPayload(raw, map);
    const parsed = payload ? parseChoicePayload(payload, DICE_PREFIX) : null;
    if (!parsed || parsed.sessionId !== session.id) {
      await next();
      return;
    }

    await replyGameOperation({ session: services, player: message, reply: content => context.input.$reply(content), input: context.input,
      run: () => handleChoice(services, message, session.id, parsed.choiceId) });
  },
});
