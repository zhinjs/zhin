import { defineGamePlugin, type InMemoryGameDb } from '@zhin.js/plugin-game-hub/kit';
import { defineHostTables } from './src/models.js';
import { gameServicesToken } from './src/runtime-store.js';
import {
  createServices,
  type GuessDatabase,
  type SessionService,
} from './src/session-service.js';
import { runGuessCommand } from './src/guess-command.js';
import { handleGuessChoice } from './src/game-flow.js';

/**
 * Plugin Runtime:
 * - Commands under `commands/` are authoritative (help + start/quit via in-memory DB).
 * - DB: prefer databaseHostToken; else in-memory SessionService.
 * - Digit middleware under `middlewares/` handles bare-number guesses.
 */
export default defineGamePlugin<SessionService>({
  name: 'guess-number',
  game: {
    commandPath: 'guess',
    titleI18n: { en: 'Guess the Number' },
    descriptionI18n: { en: 'Guess the secret number from 1 to 100 in seven tries' },
    quickStartI18n: { en: 'start' },
    id: 'guess',
    title: '猜数字',
    icon: '🔢',
    description: '1~100 七步猜中神秘数',
    quickStart: '开始',
    aliases: ['guess', '猜数'],
    menus: [
      { id: 'start', label: '🎮 开始新局' },
      { id: 'help', label: '📖 玩法说明' },
    ],
  },
  tables: ['guess_sessions'],
  servicesToken: gameServicesToken,
  defineHostTables,
  createServices: (database: InMemoryGameDb) =>
    createServices(database as unknown as GuessDatabase),
  session: (services) => services,
  textWords: {
    quit: ({ services, player }) => runGuessCommand(services, player, 'quit'),
    restart: {
      run: ({ services, player, session, choiceId }) => handleGuessChoice(services, player, session.id, choiceId),
    },
  },
});
