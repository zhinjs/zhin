import { defineCommand } from 'zhin.js/command';
import { gameFeatureId, type GameIndex } from '../../../src/kit/index.js';
import { createTranslator } from 'zhin.js/i18n';
import { buildGameHubListing } from '../../../src/hub-launcher.js';
import localeZhCN from '../../../src/locales/zh-CN.json' with { type: 'json' };
import localeEn from '../../../src/locales/en.json' with { type: 'json' };

const messages = createTranslator({ "zh-CN": localeZhCN.commands.games.__action__, en: localeEn.commands.games.__action__ });

export default defineCommand({
  description: '游戏大厅：列出已加载的游戏',
  descriptionI18n: { en: 'Game hub: list loaded games' },
  // Not bare `游戏`: with an optional argument it would swallow everyday group chat
  // (`游戏 好玩吗`) when no command prefix is configured.
  alias: ['游戏大厅', '游戏列表'],
  preferredAliasI18n: { 'zh-CN': '游戏大厅' },
  params: { action: { type: 'string', default: '' } },
  async execute({ params, project, locale, formatCommand }) {
    const games = project<GameIndex>(gameFeatureId);
    const action = String(params.action ?? '').trim();
    if (action) {
      const game = games.get(action);
      if (game) {
        const command = games.formatCommand(game.id, formatCommand);
        const quickStart = game.quickStartI18n?.[locale] ?? game.quickStart;
        const start = quickStart ? ` ${quickStart}` : '';
        if (command) return messages(locale)('start', { command: command + start,
          title: game.titleI18n?.[locale] ?? game.title });
      }
    }
    return buildGameHubListing(games, { locale, formatCommand, project });
  },
});
