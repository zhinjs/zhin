import {
  defineGamePlugin,
  type InMemoryGameDb,
} from '@zhin.js/plugin-game-hub/kit';
import { defineHostTables } from './src/models.js';
import { runDungeonCommand } from './src/dungeon-command.js';
import { startDungeon } from './src/game-flow.js';
import { gameServicesToken } from './src/runtime-store.js';
import { createTranslator } from 'zhin.js/i18n';
import {
  createServices,
  type DungeonDatabase,
  type SessionService,
} from './src/session-service.js';
import localeZhCN from './src/locales/zh-CN.json' with { type: 'json' };
import localeEn from './src/locales/en.json' with { type: 'json' };

export default defineGamePlugin<SessionService>({
  name: 'dungeon-expedition',
  game: {
    commandPath: 'dungeon',
    titleI18n: { en: 'Dungeon Expedition' },
    descriptionI18n: { en: 'Explore a dungeon and battle monsters' },
    quickStartI18n: { en: 'start' },
    id: 'dungeon',
    title: '地牢远征',
    icon: '⚔️',
    description: '1-4 人组队，三层地牢，确定性回合冒险',
    quickStart: '开始',
    aliases: ['dungeon', '地牢'],
    menus: [
      { id: 'create', label: '创建远征队' },
      { id: 'join', label: '加入队伍' },
      { id: 'status', label: '当前状态' },
      { id: 'help', label: '玩法说明' },
    ],
  },
  tables: ['dungeon_sessions'],
  servicesToken: gameServicesToken,
  defineHostTables,
  createServices: (database: InMemoryGameDb) =>
    createServices(database as unknown as DungeonDatabase),
  session: (service) => service,
  textWords: {
    quit: ({ services, player }) => runDungeonCommand(services, player, 'leave'),
    restart: {
      run: ({ services, player }) => startDungeon(services, player),
    },
  },
  stale: {
    idleMs: 30 * 60_000,
    message: row => messages(row.locale ?? undefined)('timeout'),
  },
});

const messages = createTranslator({ "zh-CN": localeZhCN.plugin, en: localeEn.plugin });
