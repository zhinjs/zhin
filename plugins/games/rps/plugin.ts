import { defineGamePlugin, type InMemoryGameDb } from '@zhin.js/plugin-game-hub/kit';
import { defineHostTables } from './src/models.js';
import { gameServicesToken } from './src/runtime-store.js';
import {
  createServices,
  type RpsDatabase,
  type SessionService,
} from './src/session-service.js';
import { runRpsCommand } from './src/rps-command.js';
import { handleChoice } from './src/game-flow.js';

/**
 * Plugin Runtime:
 * - Commands under `commands/` are authoritative (help + start/continue/quit via in-memory DB).
 * - DB: prefer databaseHostToken; else in-memory SessionService.
 * - Choice middleware under `middlewares/` handles RPS choice payloads (Sandbox action→text).
 */
export default defineGamePlugin<SessionService>({
  name: 'rps',
  game: {
    commandPath: 'rps',
    titleI18n: { en: 'Rock Paper Scissors' },
    descriptionI18n: { en: 'Play rock, paper, scissors against the bot' },
    quickStartI18n: { en: 'start' },
    id: 'rps',
    title: '猜拳对决',
    icon: '✊',
    description: '石头剪刀布，五局三胜',
    quickStart: '开始',
    aliases: ['rps', '猜拳'],
    menus: [
      { id: 'start', label: '🎮 开始对局' },
      { id: 'continue', label: '🔄 继续' },
      { id: 'help', label: '📖 玩法说明' },
    ],
  },
  tables: ['rps_sessions'],
  servicesToken: gameServicesToken,
  defineHostTables,
  createServices: (database: InMemoryGameDb) =>
    createServices(database as unknown as RpsDatabase),
  session: (services) => services,
  textWords: {
    quit: ({ services, player }) => runRpsCommand(services, player, 'quit'),
    restart: {
      run: ({ services, player, session, choiceId }) => handleChoice(services, player, session.id, choiceId),
    },
  },
});
