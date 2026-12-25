import { defineGamePlugin, type InMemoryGameDb } from '@zhin.js/plugin-game-hub/kit';
import { defineHostTables } from './src/models.js';
import { gameServicesToken } from './src/runtime-store.js';
import {
  createServices,
  type AdvDatabase,
  type GameServices,
} from './src/session-service.js';
import { runAdvCommand } from './src/adv-command.js';
import { handleChoice } from './src/game-flow.js';

/**
 * Plugin Runtime:
 * - Commands under `commands/` are authoritative (help + start/continue/…).
 * - DB: prefer databaseHostToken; else in-memory GameServices.
 * - Choice middleware under `middlewares/` handles adv choice payloads (Sandbox action→text).
 */
export default defineGamePlugin<GameServices>({
  name: 'text-adventure',
  game: {
    commandPath: 'adv',
    titleI18n: { en: 'Text Adventure' },
    descriptionI18n: { en: 'Make choices in a branching story' },
    quickStartI18n: { en: 'start' },
    id: 'adv',
    title: '秘境探险',
    icon: '🗺️',
    description: '文字冒险，31 区域 · 15 结局 · 成就收集',
    quickStart: '开始',
    aliases: ['adv', '秘境', '冒险'],
    menus: [
      { id: 'start', label: '🚪 开始冒险' },
      { id: 'continue', label: '🔄 继续冒险' },
      { id: 'map', label: '🗺️ 探索进度' },
      { id: 'achievements', label: '🏅 成就' },
      { id: 'help', label: '📖 玩法说明' },
    ],
  },
  tables: ['adv_sessions', 'adv_profiles'],
  servicesToken: gameServicesToken,
  defineHostTables,
  createServices: (database: InMemoryGameDb) =>
    createServices(database as unknown as AdvDatabase),
  session: (services) => services.sessions,
  textWords: {
    quit: ({ services, player }) => runAdvCommand(services, player, 'quit'),
    restart: {
      run: ({ services, player, session, choiceId }) => handleChoice(services, player, session.id, choiceId),
    },
  },
});
