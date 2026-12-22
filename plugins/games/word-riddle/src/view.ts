import { createTranslator } from 'zhin.js/i18n';
import { buildChoiceKeyboard } from '@zhin.js/plugin-game-hub/kit';
import type { SendContent } from '@zhin.js/core/runtime';
import { getRiddleById, RIDDLE_PREFIX, typeLabel } from './engine.js';
import type { RiddleSessionRow } from './models.js';
import { currentRiddleId, parseQueue } from './session-service.js';
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };

const MAX_WRONG = 3;

export function buildRiddleView(
  session: RiddleSessionRow,
  eventLines: string[] = [],
  channelType?: string,
): SendContent | string {
  const queue = parseQueue(session.queue);
  const terminal = session.status !== 'active';
  const riddleId = currentRiddleId(session);
  const entry = riddleId ? getRiddleById(riddleId) : undefined;

  const lines = [
    `🧩 **${typeLabel(session.mode as 'char' | 'idiom', session.locale ?? undefined)}**`,
    '',
    messages(session.locale ?? undefined)('text1', { p0: Math.min(session.index + 1, queue.length), p1: queue.length, p2: session.score, p3: session.streak, p4: session.best_streak }),
  ];

  if (terminal) {
    lines.push('', messages(session.locale ?? undefined)('text2'), messages(session.locale ?? undefined)('text3', { p0: session.score }));
  } else if (entry) {
    lines.push('', `❓ ${entry.question}`);
    if (session.wrong_count > 0) {
      lines.push(messages(session.locale ?? undefined)('text4', { p0: session.wrong_count, p1: MAX_WRONG }));
    }
    lines.push('', session.mode === 'char' ? messages(session.locale ?? undefined)('text5') : messages(session.locale ?? undefined)('text6'));
  }

  if (eventLines.length) lines.push('', ...eventLines);

  if (!entry && !terminal) return messages(session.locale ?? undefined)('text7');

  const choices = terminal
    ? [
        { id: 'restart_char', label: messages(session.locale ?? undefined)('text8'), style: 'primary' as const, keepEnabledWhenTerminal: true },
        { id: 'restart_idiom', label: messages(session.locale ?? undefined)('text9'), style: 'primary' as const, keepEnabledWhenTerminal: true },
      ]
    : [
        { id: 'hint', label: messages(session.locale ?? undefined)('text10'), style: 'secondary' as const },
        { id: 'skip', label: messages(session.locale ?? undefined)('text11'), style: 'secondary' as const },
        { id: 'quit', label: messages(session.locale ?? undefined)('text12'), style: 'danger' as const },
      ];

  return buildChoiceKeyboard({
    gamePrefix: RIDDLE_PREFIX,
    sessionId: session.id,
    narrative: lines.join('\n'),
    choices,
    terminal,
    buttonsPerRow: terminal ? 2 : 3,
    fallbackHint: messages(session.locale ?? undefined)('text13'),
    locale: session.locale ?? undefined,
    interactionProfile: terminal ? 'terminal' : 'gameplay',
    channelType,
  });
}

export { MAX_WRONG };

const messages = createTranslator({ "zh-CN": localeZhCN.view, en: localeEn.view });
