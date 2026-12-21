import { createTranslator } from 'zhin.js/i18n';
import { buildChoiceKeyboard } from '@zhin.js/game-kit';
import type { SendContent } from '@zhin.js/core/runtime';
import type { DiceSessionRow } from './models.js';
import { DICE_PREFIX, diceEmoji, WIN_TARGET } from './engine.js';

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

const messages = createTranslator({
  "zh-CN": {
    text1: "🎲 **骰子对决**",
    text2: "比分 · 你 **{p0}** : **{p1}** 机器人（三局两胜）",
    text3: "你 {p0}({p1})  vs  机器人 {p2}({p3})",
    text4: "🤝 平局，再来！",
    text5: "🎉 你赢本局！",
    text6: "😅 机器人赢本局。",
    text7: "🏆 **你赢得比赛！**",
    text8: "💀 **机器人赢得比赛。**",
    text9: "🏳️ **本局已放弃。**",
    text10: "点击继续掷骰：",
    text11: "点击掷骰开始！",
    text12: "🔄 再来一局",
    text13: "🎲 掷骰",
    text14: "🏳️ 放弃",
  },
  en: {
    text1: "🎲 **Dice Duel**",
    text2: "Score · You **{p0}** : **{p1}** Bot (best of three)",
    text3: "You {p0}({p1}) vs Bot {p2}({p3})",
    text4: "🤝 Draw — roll again!",
    text5: "🎉 You won this round!",
    text6: "😅 The bot won this round.",
    text7: "🏆 **You won the match!**",
    text8: "💀 **The bot won the match.**",
    text9: "🏳️ **You quit this match.**",
    text10: "Roll again:",
    text11: "Roll the dice to start!",
    text12: "🔄 Play again",
    text13: "🎲 Roll",
    text14: "🏳️ Quit",
  },
});
