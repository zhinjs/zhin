import { replyGameOperation, gamePlayerFromInput } from '@zhin.js/plugin-game-hub/kit';
import { defineCommand } from 'zhin.js/command';
import {
  getDungeonHelp,
  normalizeDungeonAction,
  runDungeonCommand,
} from '../../../src/dungeon-command.js';
import { resolveGameServices } from '../../../src/runtime-store.js';

export default defineCommand({
  description: '地牢远征：多人组队探索地牢',
  descriptionI18n: { en: 'Multiplayer dungeon expedition' },
  alias: ['地牢远征', '地牢'],
  preferredAliasI18n: { 'zh-CN': '地牢远征' },
  params: { action: { type: 'string', default: '',
    // 近似指令提示里列出真实子命令，而不是 `[action]`（#1250）。
    suggestions: ['start', 'join', 'status', 'quit'], suggestionsI18n: { 'zh-CN': ['开始', '加入', '状态', '放弃'] } } },
  async execute({ params, input, use, locale, formatCommand, session }) {
    const rawAction = String(params.action ?? '');
    if (normalizeDungeonAction(rawAction) === 'help') return getDungeonHelp({ locale, formatCommand });
    const service = resolveGameServices({ use });
    const player = gamePlayerFromInput(input, { locale, formatCommand });
    await replyGameOperation({ session: service, player, reply: session?.reply,
      run: () => runDungeonCommand(service, player, rawAction) });
  },
});
