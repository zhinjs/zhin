import { createTranslator, type Locale } from 'zhin.js/i18n';
import { secureRandomItem } from '@zhin.js/plugin-game-hub/kit';
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };

export const RPS_PREFIX = 'rps';

export type RpsMove = 'rock' | 'paper' | 'scissors';

export const MOVE_LABELS: Record<RpsMove, string> = {
  rock: '✊ 石头',
  paper: '✋ 布',
  scissors: '✌️ 剪刀',
};

const BEATS: Record<RpsMove, RpsMove> = {
  rock: 'scissors',
  paper: 'rock',
  scissors: 'paper',
};

export function randomBotMove(): RpsMove {
  const moves: RpsMove[] = ['rock', 'paper', 'scissors'];
  return secureRandomItem(moves);
}

/** 1=玩家胜 2=机器人胜 0=平局 */
export function resolveRound(player: RpsMove, bot: RpsMove): 0 | 1 | 2 {
  if (player === bot) return 0;
  return BEATS[player] === bot ? 1 : 2;
}

const MOVE_WORDS: Readonly<Record<string, RpsMove>> = {
  rock: 'rock',
  paper: 'paper',
  scissors: 'scissors',
  石头: 'rock',
  布: 'paper',
  剪刀: 'scissors',
  r: 'rock',
  p: 'paper',
  s: 'scissors',
};

export function parseMove(raw: string): RpsMove | null {
  return MOVE_WORDS[raw.trim().toLowerCase()] ?? null;
}

/** Move words a short entry (`猜拳 石头`) accepts: single letters stay chat (`猜拳 s`). */
export const RPS_ENTRY_MOVE_WORDS: readonly string[] = Object.freeze(Object.keys(MOVE_WORDS).filter((word) => word.length > 1));

export const WIN_TARGET = 3;

const moveMessages = createTranslator({ "zh-CN": localeZhCN.engine, en: localeEn.engine });
export function moveLabel(move: RpsMove, locale?: Locale | null): string { return moveMessages(locale ?? undefined)(move); }
