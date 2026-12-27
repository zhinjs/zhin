import { createTranslator, resolveLocale, type Locale } from 'zhin.js/i18n';
import type { SendContent } from '@zhin.js/core/runtime';
import {
  buildChoiceKeyboard,
  type ChoiceOption,
} from '@zhin.js/plugin-game-hub/kit';
import { activePlayer, type DungeonState } from './engine.js';
import type { DungeonSessionRow } from './models.js';
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };

export const DUNGEON_PREFIX = 'dungeon';

export function dungeonSessionToken(session: DungeonSessionRow): string {
  return `${session.id}@${session.revision}`;
}

export function parseDungeonSessionToken(
  token: string,
): { sessionId: string; revision: number } | null {
  const match = /^(.+)@(\d+)$/.exec(token);
  if (!match?.[1] || match[2] === undefined) return null;
  return { sessionId: match[1], revision: Number(match[2]) };
}

/**
 * Buttons for the current state. A group card is shared by the whole channel, so every viewer gets
 * the same buttons in the same order (#1250): the lobby always offers 加入 / 准备 / 开始 / 解散,
 * and a number means the same action for everyone. 加入 has no number: 「1」 in a group is chatter. Who may do what is checked when the action
 * arrives (a non-leader's 开始 or 解散 is refused with a reason).
 */
export function choicesForState(state: Readonly<DungeonState>, locale?: Locale): ChoiceOption[] {
  return allChoicesForState(state, locale);
}

/** The leader's end-confirmation choices (#1250); numbered 1 / 2 like the confirmation card. */
export function abortConfirmChoices(locale?: Locale): ChoiceOption[] {
  return [
    { id: 'abort_confirm', label: messages(locale)('confirmEndYes'), style: 'danger' },
    { id: 'status', label: messages(locale)('confirmEndNo'), style: 'secondary' },
  ];
}

/** Whether `state` carries a leader's end request made at the session's current revision. */
export function hasPendingAbort(session: Pick<DungeonSessionRow, 'revision'>, state: Readonly<DungeonState>): boolean {
  return state.pendingAbortRevision !== undefined && state.pendingAbortRevision === session.revision;
}

/** Party size limit (engine `joinParty`). */
const MAX_PARTY = 4;

/** Leader's confirmation before the expedition ends (#1250). */
export function buildDungeonAbortConfirm(session: DungeonSessionRow, state: Readonly<DungeonState>, channelType?: string): SendContent {
  const locale = resolveLocale(session.locale);
  return buildChoiceKeyboard({
    gamePrefix: DUNGEON_PREFIX,
    sessionId: dungeonSessionToken(session),
    narrative: [messages(locale)('confirmEnd'), summaryLine(state, locale)].join('\n'),
    choices: abortConfirmChoices(locale),
    buttonsPerRow: 2,
    locale,
    interactionProfile: 'gameplay',
    channelType,
  });
}

function summaryLine(state: Readonly<DungeonState>, locale?: Locale): string {
  const gold = state.players.reduce((sum, player) => sum + player.gold, 0);
  return messages(locale)('summary', { floor: state.floor, rooms: state.roomsCleared, gold });
}

function allChoicesForState(state: Readonly<DungeonState>, locale?: Locale): ChoiceOption[] {
  if (state.phase === 'completed') {
    return [{
      id: 'restart',
      label: messages(locale)('text1'),
      style: 'primary',
      keepEnabledWhenTerminal: true,
    }];
  }
  if (state.phase === 'lobby') {
    return [
      // Anyone in the group sees this card, so joining takes the words, never a bare number.
      { id: 'join', label: messages(locale)('text2'), style: 'secondary', numbered: false, words: ['加入', 'join'] },
      { id: 'ready', label: messages(locale)('text3'), style: 'secondary', words: ['准备', 'ready'] },
      { id: 'start', label: messages(locale)('text4'), style: 'primary', words: ['开始', '出发'] },
      { id: 'abort', label: messages(locale)('text5'), style: 'danger' },
    ];
  }
  if (state.phase === 'combat') {
    return [
      { id: 'attack', label: messages(locale)('text6'), style: 'primary' },
      { id: 'defend', label: messages(locale)('text7'), style: 'secondary' },
      { id: 'potion', label: messages(locale)('text8'), style: 'secondary' },
      { id: 'abort', label: messages(locale)('text9'), style: 'danger' },
    ];
  }
  return [
    { id: 'explore', label: messages(locale)('text10'), style: 'primary', words: ['探索'] },
    { id: 'potion', label: messages(locale)('text11'), style: 'secondary', words: ['药水'] },
    { id: 'abort', label: messages(locale)('text9'), style: 'danger' },
  ];
}

export function buildDungeonView(
  session: DungeonSessionRow,
  state: Readonly<DungeonState>,
  channelType?: string,
): SendContent {
  const locale = resolveLocale(session.locale);
  const current = activePlayer(state);
  const lines = [
    messages(locale)('text12', { p0: state.floor, p1: 3, p2: state.room, p3: 4 }),
    messages(locale)('text13', { p0: phaseLabel(state, locale) }),
    '',
    ...state.players.map((player, index) => {
      const turn = current?.id === player.id && state.phase !== 'lobby' ? messages(locale)('text14') : '';
      const ready = state.phase === 'lobby' ? player.ready ? messages(locale)('text15') : messages(locale)('text16') : '';
      return `${index + 1}. ${player.name}${ready} HP ${player.hp}/${player.maxHp}`
        + messages(locale)('text17', { p0: player.potions, p1: player.gold, p2: turn });
    }),
  ];
  if (state.enemy) {
    lines.push(
      '',
      `${state.enemy.boss ? messages(locale)('text18') : messages(locale)('text19')}：${state.enemy.name}`,
      messages(locale)('text20', { p0: state.enemy.hp, p1: state.enemy.maxHp, p2: state.enemy.attack }),
    );
  }
  lines.push('', messages(locale)('text21'), ...state.log.slice(-4).map((line) => `- ${line}`));
  if (state.phase === 'completed') {
    lines.push(
      '',
      state.result === 'victory'
        ? messages(locale)('text22')
        : state.result === 'aborted'
          ? messages(locale)('text23')
          : messages(locale)('text24'),
      summaryLine(state, locale),
    );
  }
  if (state.phase === 'lobby' && state.players.length < MAX_PARTY) lines.push('', messages(locale)('joinHint'));

  const choices = choicesForState(state, locale);
  return buildChoiceKeyboard({
    gamePrefix: DUNGEON_PREFIX,
    sessionId: dungeonSessionToken(session),
    narrative: lines.join('\n'),
    choices,
    terminal: state.phase === 'completed',
    buttonsPerRow: 2,
    locale,
    interactionProfile: state.phase === 'completed' ? 'terminal' : 'gameplay',
    channelType,
  });
}

function phaseLabel(state: Readonly<DungeonState>, locale?: Locale): string {
  if (state.phase === 'lobby') return messages(locale)('text25');
  if (state.phase === 'exploring') return messages(locale)('text26');
  if (state.phase === 'combat') return messages(locale)('text27');
  if (state.result === 'victory') return messages(locale)('text28');
  if (state.result === 'aborted') return messages(locale)('text29');
  return messages(locale)('text30');
}

const messages = createTranslator({ "zh-CN": localeZhCN.view, en: localeEn.view });
