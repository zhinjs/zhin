import { createTranslator } from 'zhin.js/i18n';
import { buildChoiceKeyboard } from '@zhin.js/game-kit';
import type { SendContent } from '@zhin.js/core/runtime';
import type { RpsSessionRow } from './models.js';
import { moveLabel, RPS_PREFIX, WIN_TARGET, type RpsMove } from './engine.js';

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

const messages = createTranslator({
  "zh-CN": {
    text1: "✊✋✌️ **猜拳对决**",
    text2: "比分 · 你 **{p0}** : **{p1}** 机器人（先 {p2} 胜）",
    text3: "你出 {p0}，机器人出 {p1}",
    text4: "🤝 平局！",
    text5: "🎉 你赢了这一局！",
    text6: "😅 机器人赢了这一局。",
    text7: "🏆 **你赢得比赛！**",
    text8: "💀 **机器人赢得比赛。**",
    text9: "🏳️ **本局已放弃。**",
    text10: "出拳吧！",
    text11: "继续出拳：",
    text12: "🔄 再来一局",
    text13: "🏳️ 放弃",
  },
  en: {
    text1: "✊✋✌️ **Rock Paper Scissors**",
    text2: "Score · You **{p0}** : **{p1}** Bot (first to {p2} wins)",
    text3: "You played {p0}; the bot played {p1}",
    text4: "🤝 Draw!",
    text5: "🎉 You won this round!",
    text6: "😅 The bot won this round.",
    text7: "🏆 **You won the match!**",
    text8: "💀 **The bot won the match.**",
    text9: "🏳️ **You quit this match.**",
    text10: "Choose your move!",
    text11: "Choose your next move:",
    text12: "🔄 Play again",
    text13: "🏳️ Quit",
  },
});
