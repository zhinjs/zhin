import { createTranslator } from 'zhin.js/i18n';
import { gameCommandHint, channelKey, type GamePlayer, type GameReply } from '@zhin.js/plugin-game-hub/kit';
import {
  continueDungeon,
  handleDungeonChoice,
  startDungeon,
} from './game-flow.js';
import type { SessionService } from './session-service.js';
import { dungeonSessionToken } from './view.js';
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };

const messages = createTranslator({ "zh-CN": localeZhCN["dungeon-command"], en: localeEn["dungeon-command"] });
export function getDungeonHelp(message: Pick<GamePlayer, 'locale' | 'formatCommand'> = {}): string {
  const command = message.formatCommand?.('dungeon');
  const actions = ['start', 'join', 'ready', 'go', 'explore', 'attack', 'defend', 'potion', 'status', 'leave', 'abort'] as const;
  // 子命令与命令名同一种语言（plugins/games/README.md「命令命名约定」）：`地牢远征 开始` / `dungeon start`。
  const zh = command !== undefined && /\p{Script=Han}/u.test(command);
  return [messages(message.locale)('title'), ...(command === undefined ? [] : actions.map(action =>
    `${command} ${zh ? ZH_ACTION_NAMES[action] : action} — ${messages(message.locale)(action)}`))].join('\n');
}
export const DUNGEON_HELP = getDungeonHelp();

/** 中文命令名下显示的子命令（都在 {@link ACTION_ALIASES} 里）。 */
const ZH_ACTION_NAMES = {
  start: '开始', join: '加入', ready: '准备', go: '出发', explore: '探索', attack: '攻击', defend: '防御',
  potion: '药水', status: '状态', leave: '离开', abort: '放弃',
} as const;

const ACTION_ALIASES: Readonly<Record<string, string>> = {
  '': 'status',
  help: 'help',
  帮助: 'help',
  start: 'create',
  开始: 'create',
  create: 'create',
  创建: 'create',
  status: 'status',
  状态: 'status',
  continue: 'status',
  继续: 'status',
  join: 'join',
  加入: 'join',
  ready: 'ready',
  准备: 'ready',
  go: 'start',
  出发: 'start',
  explore: 'explore',
  探索: 'explore',
  attack: 'attack',
  攻击: 'attack',
  defend: 'defend',
  防御: 'defend',
  potion: 'potion',
  药水: 'potion',
  leave: 'leave',
  离开: 'leave',
  退出: 'leave',
  quit: 'abort',
  abort: 'abort',
  结束: 'abort',
  放弃: 'abort',
};

export function normalizeDungeonAction(action: string): string | null {
  return ACTION_ALIASES[action.trim().toLowerCase()] ?? null;
}

export async function runDungeonCommand(
  service: SessionService,
  message: GamePlayer,
  rawAction: string,
): Promise<GameReply> {
  return service.runInScope({ scope: channelKey(message), run: async () => {
    const action = normalizeDungeonAction(rawAction);
    if (!action || action === 'help') return getDungeonHelp(message);
    if (action === 'create') return startDungeon(service, message);
    if (action === 'status') {
      // #1250: with no party here, the bare command explains how to start one instead of a dead end.
      if (!(await service.getActiveByChannel(channelKey(message)))) {
        return [messages(message.locale)('empty'), '', getDungeonHelp(message), gameCommandHint(message, 'dungeon')]
          .filter((line, index) => index < 3 || line).join('\n');
      }
      return continueDungeon(service, message);
    }

    const session = await service.getActiveByChannel(channelKey(message));
    if (!session) return messages(message.locale)('empty') + gameCommandHint(message, 'dungeon');
    return handleDungeonChoice(
      service,
      message,
      dungeonSessionToken(session),
      action,
    );
  } });
}
