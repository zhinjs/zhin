import { createTranslator } from 'zhin.js/i18n';
import { formatGameHelp, gameCommandHint, gameCommandFeedback, channelKey, type GamePlayer, type GameReply } from '@zhin.js/plugin-game-hub/kit';
import { formatPlayerWithMark, formatRosterLine } from './player-label.js';
import { startBotGame, startPvpGame } from './game-flow.js';
import type { SessionServices } from './session-service.js';
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };

export function getTttHelp(message: Pick<GamePlayer, 'locale' | 'formatCommand'> = {}): string {
  return formatGameHelp({ presentation: message, title: { 'zh-CN': '井字棋', en: 'Tic-Tac-Toe' }, commandPath: 'ttt', actions: ['bot', 'join', 'leave', 'forfeit', 'spectate'], footer: { 'zh-CN': '群聊排队满 2 人自动开局；私聊可选择人机对战。', en: 'The group queue starts a match when two players join. In private chats, play against the bot.' } });
}
export const TTT_HELP = getTttHelp();

export async function runTttCommand(
  services: SessionServices,
  message: GamePlayer,
  action: string,
): Promise<GameReply> {
  return services.session.runInScope({ scope: channelKey(message), run: async () => {
    const ch = channelKey(message);
    const userId = message.sender.id;

    if (!action || action === 'help') {
      const active = await services.session.getActiveByChannel(ch);
      const q = await services.queue.count(ch);
      const lines = [getTttHelp(message), ''];
      if (active) lines.push(messages(message.locale)('text1', { p0: formatRosterLine(active) }));
      if (q > 0) lines.push(messages(message.locale)('text2', { p0: q }));
      if (!active && q === 0) lines.push(gameCommandFeedback(message, 'noGame'), gameCommandHint(message, 'ttt', 'bot'));
      return lines.join('\n');
    }

    if (action === 'join') {
      if (message.target.kind === 'private') {
        return gameCommandHint(message, 'ttt', 'bot') || getTttHelp(message);
      }
      const inGame = await services.session.getActiveForUser(ch, userId);
      if (inGame) return messages(message.locale)('text3');
      // Someone still in another game cannot be matched, so they do not take a place in the queue.
      await services.session.assertPlayersAvailable(ch, [userId]);
      await services.queue.join(ch, userId, message.sender.name);
      const pair = await services.queue.tryMatch(ch, id => services.session.isPlayerFree(ch, id));
      if (pair) {
        const [px, po] = pair;
        const board = await startPvpGame(services, message, px, po);
        const matchLine = messages(message.locale)('text4', { p0: formatPlayerWithMark(px.id, px.displayName, '✕'), p1: formatPlayerWithMark(po.id, po.displayName, '○') });
        return board
          ? Array.isArray(board)
            ? [matchLine, '\n\n', ...board]
            : [matchLine, '\n\n', board]
          : matchLine;
      }
      const position = (await services.queue.list(ch)).indexOf(userId) + 1;
      return messages(message.locale)('text5', { p0: position });
    }

    if (action === 'leave') {
      const ok = await services.queue.leave(ch, userId);
      return ok ? messages(message.locale)('text6') : messages(message.locale)('text7');
    }

    if (action === 'bot') {
      return startBotGame(services, message);
    }

    if (action === 'quit') {
      const row = await services.session.getActiveForUser(ch, userId);
      if (!row) return messages(message.locale)('text8');
      await services.session.updateSession(row.id, { status: 'aborted', winner: 0 });
      return messages(row.locale ?? undefined)('text9');
    }

    if (action === 'spectate') {
      const active = await services.session.getActiveByChannel(ch);
      if (!active) return messages(message.locale)('text10');
      await services.session.addSpectator(active.id, userId);
      return messages(message.locale)('text11', { p0: active.id });
    }

    return gameCommandFeedback(message, 'unknown', action) + '\n\n' + getTttHelp(message);
  } });
}

const messages = createTranslator({ "zh-CN": localeZhCN["ttt-command"], en: localeEn["ttt-command"] });
