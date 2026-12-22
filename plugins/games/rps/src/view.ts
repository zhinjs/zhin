import { createTranslator } from 'zhin.js/i18n';
import { buildChoiceKeyboard } from '@zhin.js/plugin-game-hub/kit';
import type { SendContent } from '@zhin.js/core/runtime';
import type { RpsSessionRow } from './models.js';
import { moveLabel, RPS_PREFIX, WIN_TARGET, type RpsMove } from './engine.js';
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };

export function buildRpsView(
  session: RpsSessionRow,
  lastRound?: { player: RpsMove; bot: RpsMove; result: 0 | 1 | 2 },
  channelType?: string,
): SendContent {
  const terminal = session.status !== 'active';
  const lines = [
    messages(session.locale ?? undefined)('text1'),
    '',
    messages(session.locale ?? undefined)('text2', { p0: session.player_wins, p1: session.bot_wins, p2: WIN_TARGET }),
  ];

  if (lastRound) {
    lines.push('');
    lines.push(messages(session.locale ?? undefined)('text3', { p0: moveLabel(lastRound.player, session.locale), p1: moveLabel(lastRound.bot, session.locale) }));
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
  } else if (!lastRound) {
    lines.push('', messages(session.locale ?? undefined)('text10'));
  } else {
    lines.push('', messages(session.locale ?? undefined)('text11'));
  }

  const choices = terminal
    ? [{ id: 'restart', label: messages(session.locale ?? undefined)('text12'), style: 'primary' as const, keepEnabledWhenTerminal: true }]
    : [
        ...(['rock', 'paper', 'scissors'] as RpsMove[]).map((m) => ({
          id: m,
          label: moveLabel(m, session.locale),
          style: 'secondary' as const,
        })),
        { id: 'quit', label: messages(session.locale ?? undefined)('text13'), style: 'danger' as const },
      ];

  return buildChoiceKeyboard({
    gamePrefix: RPS_PREFIX,
    sessionId: session.id,
    narrative: lines.join('\n'),
    choices,
    terminal,
    buttonsPerRow: 3,
    locale: session.locale ?? undefined,
    interactionProfile: terminal ? 'terminal' : 'gameplay',
    channelType,
  });
}

const messages = createTranslator({ "zh-CN": localeZhCN.view, en: localeEn.view });
