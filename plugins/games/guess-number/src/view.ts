import { createTranslator } from 'zhin.js/i18n';
import { buildChoiceKeyboard } from '@zhin.js/plugin-game-hub/kit';
import type { SendContent } from '@zhin.js/core/runtime';
import type { GuessSessionRow } from './models.js';
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };

export const GUESS_PREFIX = 'guess';

export function buildGuessView(
  session: GuessSessionRow,
  eventLines: readonly string[] = [],
  channelType?: string,
): SendContent {
  const terminal = session.status !== 'active';
  const left = Math.max(0, session.max_attempts - session.attempts);
  const lines = [
    messages(session.locale ?? undefined)('text1'),
    '',
    terminal
      ? messages(session.locale ?? undefined)('text2', { p0: session.secret, p1: session.attempts })
      : messages(session.locale ?? undefined)('text3', { p0: session.range_min, p1: session.range_max }),
  ];

  if (eventLines.length > 0) lines.push('', ...eventLines);

  if (terminal) {
    if (session.status === 'won') lines.push('', messages(session.locale ?? undefined)('text4'));
    else if (session.status === 'lost') lines.push('', messages(session.locale ?? undefined)('text5'));
    else lines.push('', messages(session.locale ?? undefined)('text6'));
  } else {
    lines.push(
      messages(session.locale ?? undefined)('text7', { p0: left, p1: session.attempts }),
      '',
      messages(session.locale ?? undefined)('text8'),
    );
  }

  return buildChoiceKeyboard({
    gamePrefix: GUESS_PREFIX,
    sessionId: session.id,
    narrative: lines.join('\n'),
    choices: terminal
      ? [{
          id: 'restart',
          label: messages(session.locale ?? undefined)('text9'),
          style: 'primary',
          keepEnabledWhenTerminal: true,
        }]
      : [{ id: 'quit', label: messages(session.locale ?? undefined)('text10'), style: 'danger' }],
    terminal,
    // 数字是猜测本身：只提示按钮文字，不提示序号（#1250）。
    replyHint: 'label',
    locale: session.locale ?? undefined,
    interactionProfile: terminal ? 'terminal' : 'gameplay',
    channelType,
  });
}

const messages = createTranslator({ "zh-CN": localeZhCN.view, en: localeEn.view });
