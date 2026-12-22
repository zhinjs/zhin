import {
  replyGameOperation,
  buildChoiceFallbackMap,
  channelKey,
  gamePlayerFromInput,
  parseChoicePayload,
  resolveGameTextPayload,
  routesToGameCommand,
} from '@zhin.js/plugin-game-hub/kit';
import { defineMiddleware } from 'zhin.js/middleware';
import type { Message } from '@zhin.js/core/runtime';
import { resolveGameServices } from '../../src/runtime-store.js';
import { RIDDLE_COMMAND_TEXT } from '../../src/command-entry.js';
import { handleChoice, processAnswerText, RIDDLE_PREFIX } from '../../src/game-flow.js';

/**
 * 文本入口：按钮 payload（`riddle:session:choiceId`）、数字 fallback
 * （『1提示 2跳过 3结束』，对应 view 的 fallbackHint），其余按谜底作答。
 */
export default defineMiddleware<Message>({
  target: 'inbound',
  async handle(context, next) {
    if (!context.input.sender?.id) { await next(); return; }
    const raw = context.input.content?.trim() ?? '';
    // This game's own command text (`猜谜`, with this conversation's prefix) is the command, not an
    // answer: before command dispatch, leave it to the command (#1250 第 82 批).
    if (!raw || routesToGameCommand(context.input, RIDDLE_COMMAND_TEXT)) {
      await next();
      return;
    }
    const services = resolveGameServices(context);
    const message = gamePlayerFromInput(context.input);
    const ch = channelKey(message);

    // 直接 payload（QQ 指令预填 / Sandbox action→text）
    const payloadFromText = resolveGameTextPayload(raw);
    if (payloadFromText?.startsWith(`${RIDDLE_PREFIX}:`)) {
      const parsed = parseChoicePayload(payloadFromText, RIDDLE_PREFIX);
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

    const session = await services.getActiveForUser(ch, message.sender.id);
    if (!session) {
      await next();
      return;
    }

    if (session.status === 'active') {
      // Numbers, the button labels (提示 / 跳过 / 结束, b34 label matching) and their English words.
      const map = {
        ...buildChoiceFallbackMap(RIDDLE_PREFIX, session.id, [
          { id: 'hint', label: 'hint' }, { id: 'skip', label: 'skip' }, { id: 'quit', label: 'end' },
        ]),
        ...buildChoiceFallbackMap(RIDDLE_PREFIX, session.id, [
          { id: 'hint', label: '提示' }, { id: 'skip', label: '跳过' }, { id: 'quit', label: '结束' },
        ]),
      };
      const payload = resolveGameTextPayload(raw, map);
      const parsed = payload ? parseChoicePayload(payload, RIDDLE_PREFIX) : null;
      if (parsed?.sessionId === session.id) {
        await replyGameOperation({ session: services, player: message, reply: content => context.input.$reply(content), input: context.input,
      run: () => handleChoice(services, message, session.id, parsed.choiceId) });
        return;
      }
    }

    // 仅把 1-8 个汉字的纯文本当谜底作答，其余放行
    if (/^[\u4e00-\u9fff]{1,8}$/.test(raw)) {
      const consumed = await replyGameOperation({ session: services, player: message, reply: content => context.input.$reply(content), input: context.input,
      run: () => processAnswerText(services, message, raw) });
      if (consumed) return;
    }

    await next();
  },
});
