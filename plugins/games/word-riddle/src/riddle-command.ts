import { formatGameHelp, gameCommandFeedback, gameCommandHint, channelKey, type GamePlayer, type GameReply } from '@zhin.js/plugin-game-hub/kit';
import { createTranslator } from 'zhin.js/i18n';
import { continueGame, endRound, startGame } from './game-flow.js';
import { cachedRiddleCount, type RiddleType } from './riddle-provider.js';

import { typeLabel } from './engine.js';
import type { SessionService } from './session-service.js';
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };


const messages = createTranslator({ "zh-CN": localeZhCN["riddle-command"], en: localeEn["riddle-command"] });

export function getRiddleHelp(message: Pick<GamePlayer, 'locale' | 'formatCommand'> = {}): string {
  const locale = message.locale ?? 'zh-CN';
  const command = message.formatCommand?.('riddle');
  const counts = cachedRiddleCount();
  return [formatGameHelp({ presentation: message, title: { 'zh-CN': '🧩 猜谜（字谜 + 猜成语）', en: '🧩 Chinese Character and Idiom Riddles' }, commandPath: 'riddle', actions: ['start', 'continue', 'quit'] }),
    messages(locale)('counts', { chars: counts.char.toLocaleString(locale), idioms: counts.idiom.toLocaleString(locale) }),
    // 子命令与命令名同一种语言（plugins/games/README.md「命令命名约定」）。
    ...(command ? [messages(locale)('char', { command: command + (/\p{Script=Han}/u.test(command) ? ' 字谜' : ' char') }),
      messages(locale)('idiom', { command: command + (/\p{Script=Han}/u.test(command) ? ' 成语' : ' idiom') })] : []),
    messages(locale)('instructions'),
  ].join('\n');
}
export const RIDDLE_HELP = getRiddleHelp();

function parseMode(action: string): RiddleType | null {
  if (action === 'char' || action === '字谜') return 'char';
  if (action === 'idiom' || action === '成语') return 'idiom';
  if (action === 'start' || action === '开始') return 'char';
  return null;
}

export async function runRiddleCommand(
  services: SessionService,
  message: GamePlayer,
  action: string,
): Promise<GameReply> {
  return services.runInScope({ scope: channelKey(message), run: async () => {
    const ch = channelKey(message);
    const userId = message.sender.id;

    if (!action || action === 'help') {
      const active = await services.getActiveByChannel(ch);
      const lines = [getRiddleHelp(message), ''];
      if (active) {
        lines.push(messages(active.locale ?? undefined)('active', { mode: typeLabel(active.mode as RiddleType, active.locale ?? undefined), score: active.score, streak: active.streak }));
      } else {
        lines.push(gameCommandFeedback(message, 'noGame'), gameCommandHint(message, 'riddle'));
      }
      return lines.join('\n');
    }

    const mode = parseMode(action);
    if (mode) return (await startGame(services, message, mode)) ?? '';

    if (action === 'continue' || action === '继续') {
      return continueGame(services, message);
    }

    if (action === 'quit' || action === '放弃') {
      const row = await services.getActiveForUser(ch, userId);
      if (!row) return gameCommandFeedback(message, 'noGame');
      return endRound(services, row);
    }

    return gameCommandFeedback(message, 'unknown', action) + '\n\n' + getRiddleHelp(message);
  } });
}
