import { createTranslator } from 'zhin.js/i18n';
import { buildChoiceKeyboard } from '@zhin.js/game-kit';
import type { SendContent } from '@zhin.js/core/runtime';
import { BJ_PREFIX, formatHand, handValue, isBlackjack, TARGET } from './engine.js';
import type { BjSessionRow } from './models.js';
import { parseCards } from './session-service.js';

export function buildBjView(
  session: BjSessionRow,
  terminal = false,
  revealDealer = false,
  channelType?: string,
): SendContent {
  const player = parseCards(session.player_cards_json);
  const dealer = parseCards(session.dealer_cards_json);
  const lines = [
    messages(session.locale ?? undefined)('text1'),
    '',
    messages(session.locale ?? undefined)('text2', { p0: formatHand(player) }),
    messages(session.locale ?? undefined)('text3', { p0: revealDealer || terminal ? formatHand(dealer) : formatHand(dealer, true) }),
    '',
  ];

  if (terminal) {
    if (session.status === 'won') lines.push(messages(session.locale ?? undefined)('text4'));
    else if (session.status === 'lost') lines.push(messages(session.locale ?? undefined)('text5'));
    else if (session.status === 'draw') lines.push(messages(session.locale ?? undefined)('text6'));
    else lines.push(messages(session.locale ?? undefined)('text7'));
    lines.push('', messages(session.locale ?? undefined)('text8'));
  } else {
    lines.push(messages(session.locale ?? undefined)('text9', { p0: TARGET }));
  }

  const choices = terminal
    ? [{ id: 'restart', label: messages(session.locale ?? undefined)('text10'), style: 'primary' as const, keepEnabledWhenTerminal: true }]
    : [
        { id: 'hit', label: messages(session.locale ?? undefined)('text11'), style: 'primary' as const },
        { id: 'stand', label: messages(session.locale ?? undefined)('text12'), style: 'secondary' as const },
        { id: 'quit', label: messages(session.locale ?? undefined)('text13'), style: 'danger' as const },
      ];

  return buildChoiceKeyboard({
    gamePrefix: BJ_PREFIX,
    sessionId: session.id,
    narrative: lines.join('\n'),
    choices,
    terminal,
    locale: session.locale ?? undefined,
    interactionProfile: terminal ? 'terminal' : 'gameplay',
    channelType,
  });
}

export function checkNaturalBlackjack(session: BjSessionRow): boolean {
  const player = parseCards(session.player_cards_json);
  const dealer = parseCards(session.dealer_cards_json);
  return isBlackjack(player) || isBlackjack(dealer);
}

export function naturalOutcome(session: BjSessionRow): 'won' | 'lost' | 'draw' | null {
  const player = parseCards(session.player_cards_json);
  const dealer = parseCards(session.dealer_cards_json);
  const pbj = isBlackjack(player);
  const dbj = isBlackjack(dealer);
  if (!pbj && !dbj) return null;
  if (pbj && dbj) return 'draw';
  if (pbj) return 'won';
  return 'lost';
}

export function playerBust(session: BjSessionRow): boolean {
  return handValue(parseCards(session.player_cards_json)) > TARGET;
}

const messages = createTranslator({
  "zh-CN": {
    text1: "🃏 **21 点**",
    text2: "你的牌：{p0}",
    text3: "庄家：{p0}",
    text4: "🎉 **你赢了！**",
    text5: "💀 **你输了**",
    text6: "🤝 **平局**",
    text7: "🏳️ **本局已放弃。**",
    text8: "点击「再来一局」开始新局。",
    text9: "目标：尽量接近 {p0} 且不超过。",
    text10: "🔄 再来一局",
    text11: "➕ 要牌",
    text12: "✋ 停牌",
    text13: "🏳️ 放弃",
  },
  en: {
    text1: "🃏 **Blackjack**",
    text2: "Your hand: {p0}",
    text3: "Dealer: {p0}",
    text4: "🎉 **You won!**",
    text5: "💀 **You lost**",
    text6: "🤝 **Draw**",
    text7: "🏳️ **You quit this game.**",
    text8: "Choose “Play again” to start a new game.",
    text9: "Get as close to {p0} as possible without going over.",
    text10: "🔄 Play again",
    text11: "➕ Hit",
    text12: "✋ Stand",
    text13: "🏳️ Quit",
  },
});
