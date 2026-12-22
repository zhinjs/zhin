import { formatGameHelp, gameCommandFeedback, gameCommandHint, channelKey, type GamePlayer, type GameReply } from '@zhin.js/plugin-game-hub/kit';
import { createTranslator } from 'zhin.js/i18n';
import { startGame } from './game-flow.js';
import type { SessionService } from './session-service.js';
import { buildGuessView } from './view.js';
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };

export function getGuessHelp(message: Pick<GamePlayer, 'locale' | 'formatCommand'> = {}): string {
  return formatGameHelp({ presentation: message, title: { 'zh-CN': "猜数字（1~100，7 次机会）", en: "Guess the Number (1–100, seven guesses)" }, commandPath: 'guess', actions: ['start', 'quit'], footer: { 'zh-CN': "进行中直接回复范围内的整数。", en: "During a game, reply with an integer in the range." } });
}

export const GUESS_HELP = getGuessHelp();

export async function runGuessCommand(
  services: SessionService,
  message: GamePlayer,
  action: string,
): Promise<GameReply> {
  return services.runInScope({ scope: channelKey(message), run: async () => {
    const ch = channelKey(message);
    const userId = message.sender.id;

    if (!action || action === 'help') {
      const active = await services.getActiveForUser(ch, userId);
      const lines = [getGuessHelp(message), ''];
      if (active) {
        return buildGuessView(active, [getGuessHelp(message)], message.target.kind);
      } else {
        lines.push(gameCommandFeedback(message, 'noGame'), gameCommandHint(message, 'guess'));
      }
      return lines.join('\n');
    }

    if (action === 'start') return startGame(services, message);

    if (action === 'quit') {
      const row = await services.getActiveForUser(ch, userId);
      if (!row) return gameCommandFeedback(message, 'noGame');
      await services.updateSession(row.id, { status: 'aborted' });
      const updated = (await services.getById(row.id))!;
      return buildGuessView(updated, [messages(row.locale ?? undefined)('text1')], message.target.kind);
    }

    return gameCommandFeedback(message, 'unknown', action) + '\n\n' + getGuessHelp(message);
  } });
}

const messages = createTranslator({ "zh-CN": localeZhCN["guess-command"], en: localeEn["guess-command"] });
