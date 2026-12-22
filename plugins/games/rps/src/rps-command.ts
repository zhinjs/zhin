import { formatGameHelp, gameCommandFeedback, gameCommandHint, channelKey, type GamePlayer, type GameReply } from '@zhin.js/plugin-game-hub/kit';
import { createTranslator } from 'zhin.js/i18n';
import { continueGame, handleChoice, startGame } from './game-flow.js';
import { parseMove } from './engine.js';
import type { SessionService } from './session-service.js';
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };

export function getRpsHelp(message: Pick<GamePlayer, 'locale' | 'formatCommand'> = {}): string {
  return formatGameHelp({ presentation: message, title: { 'zh-CN': "✊✋✌️ 猜拳对决（三局两胜）", en: "✊✋✌️ Rock Paper Scissors (best of three)" }, commandPath: 'rps', actions: ['start', 'continue', 'quit'], footer: { 'zh-CN': "点击按钮或回复选项数字出拳。", en: "Choose a button or reply with its option number." } });
}

export const RPS_HELP = getRpsHelp();

export async function runRpsCommand(
  services: SessionService,
  message: GamePlayer,
  action: string,
): Promise<GameReply> {
  return services.runInScope({ scope: channelKey(message), run: async () => {
    const ch = channelKey(message);
    const userId = message.sender.id;

    if (!action || action === 'help') {
      const active = await services.getActiveByChannel(ch);
      const lines = [getRpsHelp(message), ''];
      if (active) {
        lines.push(messages(active.locale ?? undefined)('text1', { p0: active.player_name, p1: active.player_wins, p2: active.bot_wins }));
      } else {
        lines.push(gameCommandFeedback(message, 'noGame'), gameCommandHint(message, 'rps'));
      }
      return lines.join('\n');
    }

    if (action === 'start') return (await startGame(services, message)) ?? '';
    if (action === 'continue') return continueGame(services, message);

    if (action === 'quit') {
      const row = await services.getActiveForUser(ch, userId);
      if (!row) return gameCommandFeedback(message, 'noGame');
      return (await handleChoice(services, message, row.id, 'quit')) ?? '';
    }

    // 「玩石头剪刀布 石头」一步到位：没有对局就先开局，再出这一拳（#1250 near-miss-suggestion-param-misleading）。
    const move = parseMove(action);
    if (move) {
      let row = await services.getActiveForUser(ch, userId);
      if (!row) {
        const started = await startGame(services, message);
        row = await services.getActiveForUser(ch, userId);
        if (!row) return started ?? '';
      }
      return (await handleChoice(services, message, row.id, move)) ?? '';
    }

    return gameCommandFeedback(message, 'unknown', action) + '\n\n' + getRpsHelp(message);
  } });
}

const messages = createTranslator({ "zh-CN": localeZhCN["rps-command"], en: localeEn["rps-command"] });
