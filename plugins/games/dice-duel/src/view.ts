import { createTranslator } from 'zhin.js/i18n';
import { buildChoiceKeyboard } from '@zhin.js/plugin-game-hub/kit';
import type { SendContent } from '@zhin.js/core/runtime';
import type { DiceSessionRow } from './models.js';
import { DICE_PREFIX, diceEmoji, WIN_TARGET } from './engine.js';
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };

export function buildDiceView(
  session: DiceSessionRow,
  lastRound?: { player: number; bot: number; result: 0 | 1 | 2 },
  channelType?: string,
): SendContent {
  const terminal = session.status !== 'active';
  const lines = [
    messages(session.locale ?? undefined)('text1'),
    '',
    messages(session.locale ?? undefined)('text2', { p0: session.player_wins, p1: session.bot_wins }),
  ];

  if (lastRound) {
    lines.push('');
    lines.push(messages(session.locale ?? undefined)('text3', { p0: diceEmoji(lastRound.player), p1: lastRound.player, p2: diceEmoji(lastRound.bot), p3: lastRound.bot }));
    lines.push(
      lastRound.result === 0
        ? messages(session.locale ?? undefined)('text4')
        : lastRound.result === 1
          ? messages(session.locale ?? undefined)('text5')
          : messages(session.locale ?? undefined)('text6'),
    );
  }

  if (terminal) {
    lines.push('');
    if (session.status === 'won') lines.push(messages(session.locale ?? undefined)('text7'));
    else if (session.status === 'lost') lines.push(messages(session.locale ?? undefined)('text8'));
    else lines.push(messages(session.locale ?? undefined)('text9'));
  } else {
    lines.push('', lastRound ? messages(session.locale ?? undefined)('text10') : messages(session.locale ?? undefined)('text11'));
  }

  const choices = terminal
    ? [{ id: 'restart', label: messages(session.locale ?? undefined)('text12'), style: 'primary' as const, keepEnabledWhenTerminal: true }]
    : [
        { id: 'roll', label: messages(session.locale ?? undefined)('text13'), style: 'primary' as const },
        { id: 'quit', label: messages(session.locale ?? undefined)('text14'), style: 'danger' as const },
      ];

  return buildChoiceKeyboard({
    gamePrefix: DICE_PREFIX,
    sessionId: session.id,
    narrative: lines.join('\n'),
    choices,
    terminal,
    locale: session.locale ?? undefined,
    interactionProfile: terminal ? 'terminal' : 'gameplay',
    channelType,
  });
}

const messages = createTranslator({ "zh-CN": localeZhCN.view, en: localeEn.view });
