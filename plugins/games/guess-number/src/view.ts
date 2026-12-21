import { createTranslator } from 'zhin.js/i18n';
import { buildChoiceKeyboard } from '@zhin.js/game-kit';
import type { SendContent } from '@zhin.js/core/runtime';
import type { GuessSessionRow } from './models.js';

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

const messages = createTranslator({
  "zh-CN": {
    text1: "🔢 **猜数字**",
    text2: "答案：**{p0}** · 共猜 {p1} 次",
    text3: "范围：**{p0} ~ {p1}**",
    text4: "🎉 **猜对了！**",
    text5: "💀 **机会用完了。**",
    text6: "🏳️ 本局已结束。",
    text7: "机会：**{p0}** 次 · 已猜 {p1} 次",
    text8: "直接回复范围内的整数。",
    text9: "🔄 再来一局",
    text10: "🏳️ 放弃",
  },
  en: {
    text1: "🔢 **Guess the Number**",
    text2: "Answer: **{p0}** · {p1} guesses",
    text3: "Range: **{p0} ~ {p1}**",
    text4: "🎉 **Correct!**",
    text5: "💀 **No guesses left.**",
    text6: "🏳️ This game has ended.",
    text7: "Guesses remaining: **{p0}** · Used: {p1}",
    text8: "Reply with an integer in the range.",
    text9: "🔄 Play again",
    text10: "🏳️ Quit",
  },
});
