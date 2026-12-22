import { createTranslator, type Locale } from 'zhin.js/i18n';
import { defineCommand } from 'zhin.js/command';
import {
  channelKey,
  gameFeatureId,
  gamePlayerFromInput,
  type GameIndex,
  type UserGameStats,
} from '../../src/kit/index.js';
import { gameHubScopeStore } from '../../src/scope-tracker.js';
import localeZhCN from '../../src/locales/zh-CN.json' with { type: 'json' };
import localeEn from '../../src/locales/en.json' with { type: 'json' };

function formatStats(index: GameIndex, stats: UserGameStats[], locale: Locale, menu?: string): string {
  if (!stats.length) return messages(locale)('empty') + (menu ? messages(locale)('menu', { command: menu }) : '');
  const lines = stats.map((s) => {
    const g = index.get(s.gameId);
    const title = g ? `${g.icon} ${g.titleI18n?.[locale] ?? g.title}` : s.gameId;
    return messages(locale)('record', { title, wins: s.wins, losses: s.losses, draws: s.draws ? messages(locale)('draws', { count: s.draws }) : '', games: s.games, score: s.totalScore });
  });
  return [messages(locale)('title'), '', ...lines].join('\n');
}

export default defineCommand({
  alias: ['game-stats', 'game stats'],
  preferredAliasI18n: { en: 'game stats' },
  description: '查看本人在本群的游戏战绩', descriptionI18n: { en: "View your game statistics in this group" },
  async execute({ input, project, has, use, locale, formatCommand }) {
    const index = project<GameIndex>(gameFeatureId);
    const message = gamePlayerFromInput(input, { locale, formatCommand });
    const scope = channelKey(message);
    if (has?.(gameHubScopeStore)) {
      const tracker = use(gameHubScopeStore);
      tracker.recordChannel(scope);
      tracker.recordPlayer(message.sender.id, message.sender.name);
    }
    const stats = await index.getUserStats(message.sender.id, scope);
    return formatStats(index, stats, locale, formatCommand?.('games'));
  },
});

const messages = createTranslator({ "zh-CN": localeZhCN.commands["战绩"], en: localeEn.commands["战绩"] });
