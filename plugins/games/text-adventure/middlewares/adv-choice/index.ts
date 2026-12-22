import {
  replyGameOperation,
  buildChoiceFallbackMap,
  channelKey,
  gamePlayerFromInput,
  parseChoicePayload,
  resolveGameTextPayload,
} from '@zhin.js/plugin-game-hub/kit';
import { defineMiddleware } from 'zhin.js/middleware';
import type { Message } from '@zhin.js/core/runtime';
import { resolveGameServices } from '../../src/runtime-store.js';
import { handleChoice } from '../../src/game-flow.js';
import { ADV_PREFIX, getScene, stateFromSession, visibleChoices } from '../../src/story.js';

/**
 * 文本入口：按钮 payload（`adv:session:choiceId`）与数字 fallback
 * （按当前场景可见选项编号，对应视图提示用户回复数字选分支）。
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
    if (payloadFromText?.startsWith(`${ADV_PREFIX}:`)) {
      const parsed = parseChoicePayload(payloadFromText, ADV_PREFIX);
      if (parsed) {
        const session = await services.sessions.getById(parsed.sessionId);
        if (session?.channel_key === ch) {
          await replyGameOperation({ session: services.sessions, player: message, reply: content => context.input.$reply(content), input: context.input,
      run: () => handleChoice(services, message, parsed.sessionId, parsed.choiceId) });
          return;
        }
      }
      await next();
      return;
    }

    const session = await services.sessions.getActiveForUser(ch, message.sender.id);
    if (!session) {
      await next();
      return;
    }

    const scene = getScene(session.scene_id);
    if (!scene) {
      await next();
      return;
    }
    const state = stateFromSession(session);
    const choices = visibleChoices(scene, state);
    const map = buildChoiceFallbackMap(ADV_PREFIX, session.id, choices);
    const payload = resolveGameTextPayload(raw, map);
    const parsed = payload ? parseChoicePayload(payload, ADV_PREFIX) : null;
    if (!parsed || parsed.sessionId !== session.id) {
      await next();
      return;
    }

    await replyGameOperation({ session: services.sessions, player: message, reply: content => context.input.$reply(content), input: context.input,
      run: () => handleChoice(services, message, session.id, parsed.choiceId) });
  },
});
