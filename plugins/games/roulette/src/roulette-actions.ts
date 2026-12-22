import { createTranslator } from 'zhin.js/i18n';
import type { GamePlayer } from '@zhin.js/plugin-game-hub/kit';
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };
export type RouletteCommandAction =
  | 'help'
  | 'open'
  | 'join'
  | 'start'
  | 'fire'
  | 'leave'
  | 'cancel'
  | 'status'
  | 'penalty-on'
  | 'penalty-off'
  | 'penalty-status';

const ACTION_WORDS: Readonly<Record<string, RouletteCommandAction>> = {
  help: 'help',
  帮助: 'help',
  规则: 'help',
  open: 'open',
  开局: 'open',
  创建: 'open',
  join: 'join',
  加入: 'join',
  start: 'start',
  开始: 'start',
  fire: 'fire',
  shoot: 'fire',
  开枪: 'fire',
  扣动扳机: 'fire',
  leave: 'leave',
  退出: 'leave',
  离开: 'leave',
  认输: 'leave',
  cancel: 'cancel',
  取消: 'cancel',
  status: 'status',
  状态: 'status',
  'mute-on': 'penalty-on',
  开启禁言: 'penalty-on',
  'mute-off': 'penalty-off',
  关闭禁言: 'penalty-off',
  mute: 'penalty-status',
  禁言: 'penalty-status',
};

/** Every action word the short entry (`轮盘 开枪`) accepts. */
export const ROULETTE_ACTION_WORDS: readonly string[] = Object.freeze(Object.keys(ACTION_WORDS));

/** Empty input means help; unknown words return null so normal chat is never hijacked. */
export function normalizeRouletteAction(raw: string): RouletteCommandAction | null {
  const word = raw.trim();
  if (!word) return 'help';
  return ACTION_WORDS[word] ?? ACTION_WORDS[word.toLowerCase()] ?? null;
}


const messages = createTranslator({ "zh-CN": localeZhCN["roulette-actions"], en: localeEn["roulette-actions"] });
export function getRouletteHelp(message: Pick<GamePlayer, 'locale' | 'formatCommand'> = {}): string {
  const command = message.formatCommand?.('roulette');
  const actions = ['open', 'join', 'start', 'fire', 'leave', 'cancel', 'status', 'mute', 'mute-on', 'mute-off'] as const;
  // 子命令与命令名同一种语言（plugins/games/README.md「命令命名约定」）：`俄罗斯轮盘 开局` / `roulette open`。
  const zh = command !== undefined && /\p{Script=Han}/u.test(command);
  return [messages(message.locale)('title'),
    ...(command === undefined ? [] : actions.map(action =>
      `${command} ${zh ? ZH_ACTION_NAMES[action] : action} — ${messages(message.locale)(action)}`)),
    '', messages(message.locale)('rules')].join('\n');
}
export const ROULETTE_HELP = getRouletteHelp();

/** 中文命令名下显示的子命令（都在 ACTION_WORDS 里）。 */
const ZH_ACTION_NAMES = {
  open: '开局', join: '加入', start: '开始', fire: '开枪', leave: '离开', cancel: '取消', status: '状态',
  mute: '禁言', 'mute-on': '开启禁言', 'mute-off': '关闭禁言',
} as const;
