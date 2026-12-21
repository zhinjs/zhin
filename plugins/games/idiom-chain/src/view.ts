import { createTranslator } from 'zhin.js/i18n';
import { buildChoiceKeyboard } from '@zhin.js/game-kit';
import type { SendContent } from '@zhin.js/core/runtime';
import type { ChainSessionRow } from './models.js';
import { CHAIN_PREFIX, getGloss, idiomCount, modeLabel, promptLine } from './engine.js';

const MAX_WRONG = 3;

function sessionMode(session: ChainSessionRow): 'char' | 'pinyin' {
  return session.match_mode === 'char' ? 'char' : 'pinyin';
}

export function buildChainView(
  session: ChainSessionRow,
  eventLines: string[] = [],
  channelType?: string,
): SendContent {
  const terminal = session.status !== 'active';
  const mode = sessionMode(session);
  const lines = [
    messages(session.locale ?? undefined)('text1', { p0: modeLabel(mode, session.locale ?? undefined) }),
    '',
    messages(session.locale ?? undefined)('text2', { p0: idiomCount(), p1: session.player_score, p2: session.bot_score, p3: session.streak, p4: session.best_streak }),
  ];

  if (session.last_idiom) {
    const gloss = getGloss(session.last_idiom);
    lines.push('', messages(session.locale ?? undefined)('text3', { p0: session.last_idiom }) + (gloss ? `（${gloss}）` : ''));
    lines.push(promptLine(session.last_idiom, mode, session.locale ?? undefined));
  }

  if (session.wrong_count > 0 && session.status === 'active') {
    lines.push(messages(session.locale ?? undefined)('text4', { p0: session.wrong_count, p1: MAX_WRONG }));
  }

  if (eventLines.length) {
    lines.push('', ...eventLines);
  }

  if (terminal) {
    lines.push('');
    if (session.status === 'won') lines.push(messages(session.locale ?? undefined)('text5'));
    else if (session.status === 'lost') lines.push(messages(session.locale ?? undefined)('text6'));
  } else {
    lines.push('', messages(session.locale ?? undefined)('text7'));
  }

  const choices = terminal
    ? [{ id: 'restart', label: messages(session.locale ?? undefined)('text8'), style: 'primary' as const, keepEnabledWhenTerminal: true }]
    : [
        { id: 'hint', label: messages(session.locale ?? undefined)('text9'), style: 'secondary' as const },
        { id: 'skip', label: messages(session.locale ?? undefined)('text10'), style: 'secondary' as const },
        { id: 'quit', label: messages(session.locale ?? undefined)('text11'), style: 'danger' as const },
      ];

  return buildChoiceKeyboard({
    gamePrefix: CHAIN_PREFIX,
    sessionId: session.id,
    narrative: lines.join('\n'),
    choices,
    terminal,
    buttonsPerRow: 3,
    fallbackHint: messages(session.locale ?? undefined)('text12'),
    locale: session.locale ?? undefined,
    interactionProfile: terminal ? 'terminal' : 'gameplay',
    channelType,
  });
}

export { MAX_WRONG };

const messages = createTranslator({
  "zh-CN": {
    text1: "📜 **成语接龙** · {p0}",
    text2: "词库 **{p0}** 条 · 局分 {p1}:{p2} · 连击 **{p3}**（最佳 {p4}）",
    text3: "上一句：**{p0}**",
    text4: "⚠️ 失误 {p0}/{p1}",
    text5: "🏆 **你赢了本局！** 机器人接不上啦。",
    text6: "💀 **机器人获胜。** 点击「再来一局」重新开始。",
    text7: "直接回复四字成语，或点下方按钮：",
    text8: "🔄 再来一局",
    text9: "💡 提示",
    text10: "⏭️ 跳过",
    text11: "🏳️ 认输",
    text12: "直接回复成语接龙",
  },
  en: {
    text1: "📜 **Chinese Idiom Chain** · {p0}",
    text2: "Dictionary **{p0}** entries · Score {p1}:{p2} · Streak **{p3}** (best {p4})",
    text3: "Last idiom: **{p0}**",
    text4: "⚠️ Mistakes: {p0}/{p1}",
    text5: "🏆 **You won!** The bot has no next idiom.",
    text6: "💀 **The bot won.** Choose “Play again” to start again.",
    text7: "Reply with a four-character Chinese idiom, or choose an option:",
    text8: "🔄 Play again",
    text9: "💡 Hint",
    text10: "⏭️ Skip",
    text11: "🏳️ Concede",
    text12: "Reply with an idiom to continue the chain",
  },
});
