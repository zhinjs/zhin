import { createTranslator, formatList } from 'zhin.js/i18n';
import type { GamePlayer } from '@zhin.js/plugin-game-hub/kit';
import type { RouletteConfig } from './config.js';
import { MIN_ROULETTE_PLAYERS, currentPlayer, loserOf, remainingChambers, survivorsOf,
  type RoulettePlayer, type RouletteState } from './engine.js';
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };

type Presentation = Pick<GamePlayer, 'locale' | 'formatCommand'>;
const messages = createTranslator({ "zh-CN": localeZhCN.view, en: localeEn.view });
export const ROULETTE_TITLE = messages('zh-CN')('title');

/** 子命令与命令名同一种语言（plugins/games/README.md「命令命名约定」）。 */
function sub(command: string, en: 'join' | 'start' | 'fire'): string {
  const zh = { join: '加入', start: '开始', fire: '开枪' } as const;
  return `${command} ${/\p{Script=Han}/u.test(command) ? zh[en] : en}`;
}

export function describeLobby(state: RouletteState, config: RouletteConfig, presentation: Presentation = {}): string {
  const locale = presentation.locale;
  const host = state.players.find(player => player.id === state.hostId);
  const command = presentation.formatCommand?.('roulette');
  return [messages(locale)('lobby', { title: messages(locale)('title'), count: state.players.length, max: config.maxPlayers }),
    messages(locale)('players', { players: listNames(state.players, presentation) }),
    ...(command === undefined ? [] : [messages(locale)('joinStart', { join: sub(command, 'join'), start: sub(command, 'start'), host: host?.name ?? messages(locale)('host'), min: MIN_ROULETTE_PLAYERS })]),
    messages(locale)('lobbyExpiry', { seconds: config.lobbyTimeoutSeconds }),
  ].join('\n');
}

export function describeRoundStart(state: RouletteState, config: RouletteConfig, presentation: Presentation = {}): string {
  return [messages(presentation.locale)('started', { title: messages(presentation.locale)('title'), chambers: state.chamberCount }),
    messages(presentation.locale)('order'), ...state.players.map((player, index) => `${index + 1}. ${player.name}`),
    describeTurn(state, config, presentation),
  ].join('\n');
}

export function describeTurn(state: RouletteState, config: RouletteConfig, presentation: Presentation = {}): string {
  const shooter = currentPlayer(state);
  if (!shooter) return '';
  const command = presentation.formatCommand?.('roulette');
  return messages(presentation.locale)('turn', { name: shooter.name, seconds: config.turnTimeoutSeconds,
    chambers: remainingChambers(state), instruction: command === undefined ? ''
      : messages(presentation.locale)('fire', { command: sub(command, 'fire') }) });
}

export function describeClick(shooter: RoulettePlayer, state: RouletteState, config: RouletteConfig, presentation: Presentation = {}): string {
  return [messages(presentation.locale)('click', { name: shooter.name }), describeTurn(state, config, presentation)].join('\n');
}

export function describeEnding(state: RouletteState, presentation: Presentation = {}): string {
  const loser = loserOf(state);
  if (!loser) return describeAbort(state, presentation);
  const key = state.endReason === 'turn-timeout' ? 'timeout' : state.endReason === 'forfeit' ? 'forfeit' : 'shot';
  return [messages(presentation.locale)(key, { name: loser.name, pulls: state.pullsMade }),
    messages(presentation.locale)('survived', { names: listNames(survivorsOf(state), presentation) }),
    messages(presentation.locale)('leaderboard'),
  ].join('\n');
}

export function describeAbort(state: RouletteState, presentation: Presentation = {}): string {
  return messages(presentation.locale)(state.endReason === 'lobby-expired' ? 'expired' : state.endReason === 'lobby-empty' ? 'empty' : 'aborted', { title: messages(presentation.locale)('title') });
}

export function describeStatus(state: RouletteState, config: RouletteConfig, presentation: Presentation = {}): string {
  if (state.phase === 'lobby') return describeLobby(state, config, presentation);
  return [messages(presentation.locale)('status', { title: messages(presentation.locale)('title'), pulls: state.pullsMade }),
    messages(presentation.locale)('players', { players: listNames(state.players, presentation) }),
    describeTurn(state, config, presentation),
  ].join('\n');
}

function listNames(players: readonly RoulettePlayer[], presentation: Presentation): string {
  return players.length ? formatList(presentation.locale, players.map(player => player.name)) : messages(presentation.locale)('none');
}
