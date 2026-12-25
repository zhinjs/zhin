import { defineGamePlugin, type InMemoryGameDb } from '@zhin.js/plugin-game-hub/kit';
import { defineHostTables, type RiddleSessionRow } from './src/models.js';
import { gameServicesToken } from './src/runtime-store.js';
import {
  createServices,
  type RiddleDatabase,
  type SessionService,
} from './src/session-service.js';
import { runRiddleCommand } from './src/riddle-command.js';
import { handleChoice } from './src/game-flow.js';

/**
 * Plugin Runtime:
 * - Commands under `commands/` are authoritative (help + start/continue/quit via in-memory DB).
 * - DB: prefer databaseHostToken; else in-memory SessionService.
 * - Text middleware under `middlewares/` handles answer payloads.
 */
export default defineGamePlugin<SessionService, RiddleSessionRow>({
  name: 'word-riddle',
  game: {
    commandPath: 'riddle',
    titleI18n: { en: 'Word Riddle' },
    descriptionI18n: { en: 'Solve Chinese character and idiom riddles' },
    quickStartI18n: { en: 'start' },
    id: 'riddle',
    title: '猜谜',
    icon: '🧩',
    description: '字谜 + 成语猜谜',
    quickStart: '开始',
    aliases: ['riddle', '猜谜'],
    menus: [
      { id: 'char', label: '🔤 字谜模式' },
      { id: 'idiom', label: '📜 成语模式' },
      { id: 'continue', label: '🔄 继续' },
      { id: 'help', label: '📖 玩法说明' },
    ],
  },
  tables: ['word_riddle_sessions'],
  servicesToken: gameServicesToken,
  defineHostTables,
  createServices: (database: InMemoryGameDb) =>
    createServices(database as unknown as RiddleDatabase),
  session: (services) => services,
  textWords: {
    quit: ({ services, player }) => runRiddleCommand(services, player, 'quit'),
    restart: {
      words: { 再来字谜: 'restart_char', 再来成语: 'restart_idiom' },
      // 只说「再来一局」：接着玩刚才那一种。
      run: ({ services, player, session, choiceId }) => handleChoice(services, player, session.id,
        choiceId === 'restart' ? `restart_${session.mode}` : choiceId),
    },
  },
});
