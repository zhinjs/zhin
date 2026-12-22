import { replyGameOperation, channelKey, gamePlayerFromInput, matchesGameTextFallback, parseChoicePayload, resolveGameTextPayload } from '@zhin.js/game-kit';
import { defineMiddleware } from 'zhin.js/middleware';
import type { Message } from '@zhin.js/core/runtime';
import { withButtonCapability } from '../../src/ttt-player.js';
import { resolveGameServices } from '../../src/runtime-store.js';
import { buildFallbackMap, TTT_PREFIX, parseTttPayload } from '../../src/board-view.js';
import { emptyBoard, parseBoard } from '../../src/engine.js';
import { handleMove, restartFromTerminal } from '../../src/game-flow.js';

/** 空棋盘的映射含全部格子号，是任何棋盘映射的键并集：命中不了它，就不查会话表。 */
const TTT_TEXT_PROBE = buildFallbackMap('probe', emptyBoard());

/**
 * 文本入口：按钮 payload（`ttt:session:0-8` 或 `ttt:session:restart`）
 * 与裸数字 fallback（按空格 1-9 编号落子，对应视图『落子：回复数字 1-9（仅空格）』）。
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
    const payload = resolveGameTextPayload(raw);
    if (payload?.startsWith(`${TTT_PREFIX}:`)) {
      const restart = parseChoicePayload(payload, TTT_PREFIX);
      if (restart?.choiceId === 'restart') {
        const session = await services.session.getById(restart.sessionId);
        if (session?.channel_key === ch) {
          await replyGameOperation({ session: services.session, player: message, reply: content => context.input.$reply(content), input: context.input,
      run: () => restartFromTerminal(services, withButtonCapability(context, message), restart.sessionId) });
          return;
        }
      }
      const move = parseTttPayload(payload);
      if (move) {
        const session = await services.session.getById(move.sessionId);
        if (session?.channel_key === ch) {
          await replyGameOperation({ session: services.session, player: message, reply: content => context.input.$reply(content), input: context.input,
      run: () => handleMove(services, withButtonCapability(context, message), move.sessionId, move.cell) });
          return;
        }
      }
      await next();
      return;
    }

    // 裸数字：按当前棋盘空格编号映射落子
    if (!matchesGameTextFallback(raw, TTT_TEXT_PROBE)) {
      await next();
      return;
    }
    const session = await services.session.getActiveForUser(ch, message.sender.id);
    if (!session || session.channel_key !== ch) {
      await next();
      return;
    }
    const map = buildFallbackMap(session.id, parseBoard(session.board));
    const payloadFromDigit = resolveGameTextPayload(raw, map);
    const move = payloadFromDigit ? parseTttPayload(payloadFromDigit) : null;
    if (!move || move.sessionId !== session.id) {
      await next();
      return;
    }
    await replyGameOperation({ session: services.session, player: message, reply: content => context.input.$reply(content), input: context.input,
      run: () => handleMove(services, withButtonCapability(context, message), session.id, move.cell) });
  },
});
