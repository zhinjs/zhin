import { definePage, createDeclarativePage, type DeclarativeColumnSpec } from '@zhin.js/console/plugin';
import type {
  GameHubConsoleGameRow,
  GameHubConsoleLeaderboardRow,
  GameHubConsoleStatus,
  GameHubConsoleUserStatRow,
} from '../../src/console.js';

export const meta = definePage({
  title: '游戏大厅',
  titleI18n: { en: 'Game Hub' },
  icon: 'Gamepad2',
  order: 57,
  requiredPermissions: ['game-hub:read'],
  keywords: { 'zh-CN': ['小游戏', '游戏', '排行榜', '战绩'], en: ['games', 'mini games', 'leaderboard', 'stats'] },
});

export default createDeclarativePage<GameHubConsoleStatus>({
  title: { zh: '游戏大厅', en: 'Game Hub' },
  description: {
    zh: '已加载小游戏、积分排行榜与玩家战绩',
    en: 'Mini-games, score leaderboards, and player stats',
  },
  stats: [
    {
      key: 'gameCount',
      label: { zh: '可玩的游戏', en: 'Games' },
      value: 'gameCount',
      hint: {
        zh: '在群里发 games 看开局方法',
        en: 'Send games in a chat to see how to start one',
      },
    },
    {
      key: 'playerCount',
      label: { zh: '有战绩的玩家', en: 'Players with records' },
      value: 'playerCount',
      hint: {
        zh: '排行榜和战绩表里列出的玩家',
        en: 'Players listed on the leaderboard and stats tables',
      },
    },
    {
      key: 'topPlayer',
      label: { zh: '榜首', en: 'Top score' },
      value: (data, ctx) => {
        const top = data.topPlayer;
        if (!top) return ctx.locale === 'en' ? 'Nobody yet' : '还没有人上榜';
        return top.userName;
      },
      hint: {
        $format: { zh: '{0} · {1} 分', en: '{0} · {1} pts' },
        args: ['topPlayer.gameName', 'topPlayer.totalScore'],
      },
    },
  ],
  actions: [
    {
      name: 'query-stats',
      label: { zh: '查询玩家战绩', en: 'Query Player Stats' },
      variant: 'primary',
      modal: true,
      display: 'dialog',
      fields: [
        {
          key: 'userId',
          label: { zh: '玩家 ID', en: 'Player ID' },
          type: 'text',
          placeholder: '输入玩家账号 / QQ号 / 用户 ID',
          required: true,
        },
        {
          key: 'conversation',
          label: { zh: '限定会话（可选）', en: 'Conversation (Optional)' },
          type: 'conversation',
          hint: {
            zh: '留空查询全渠道汇总战绩；选择会话则仅统计该群聊/私聊',
            en: 'Leave blank for global stats across channels, or select one conversation',
          },
        },
      ],
      result: {
        title: { zh: '玩家战绩结果', en: 'Player Stats Result' },
        tone: 'success',
        entries: [
          { label: { zh: '玩家 ID', en: 'Player ID' }, value: 'userId' },
          { label: { zh: '总局数', en: 'Total Games' }, value: 'totalGames' },
          { label: { zh: '胜场', en: 'Wins' }, value: 'totalWins' },
          { label: { zh: '总积分', en: 'Total Score' }, value: 'totalScore' },
          { label: { zh: '胜率', en: 'Win Rate' }, value: 'winRate' },
          { label: { zh: '分项战绩', en: 'Breakdown' }, value: 'summary' },
        ],
      },
    },
    {
      name: 'query-leaderboard',
      label: { zh: '查询会话排行', en: 'Query Leaderboard' },
      variant: 'secondary',
      modal: true,
      display: 'dialog',
      fields: [
        {
          key: 'conversation',
          label: { zh: '目标会话', en: 'Conversation' },
          type: 'conversation',
          required: true,
          hint: {
            zh: '选择要查看积分排行的群聊或会话',
            en: 'Choose the conversation to inspect leaderboard rankings',
          },
        },
        {
          key: 'gameId',
          label: { zh: '游戏 ID / 名称（可选）', en: 'Game ID / Name (Optional)' },
          type: 'text',
          placeholder: '留空汇总全部游戏',
        },
      ],
      result: {
        title: { zh: '会话排行榜结果', en: 'Leaderboard Result' },
        tone: 'success',
        entries: [
          { label: { zh: '游戏范围', en: 'Game Scope' }, value: 'gameName' },
          { label: { zh: '上榜人数', en: 'Entries' }, value: 'totalEntries' },
          { label: { zh: '前五榜单', en: 'Top 5' }, value: 'summary' },
        ],
      },
    },
  ],
  sections: [
    {
      id: 'games',
      tab: { zh: '游戏清单', en: 'Games' },
      title: { zh: '已加载游戏', en: 'Registered Games' },
      layout: 'table',
      rowKey: 'id',
      description: {
        zh: '开局指令不含指令前缀；会话设了前缀（比如 /）时，发送前要加上',
        en: 'Start commands are shown without a command prefix; add it if the chat uses one (such as /)',
      },
      emptyText: { zh: '还没有装小游戏', en: 'No games installed yet' },
      emptyDescription: {
        zh: '在「插件市场」装一个小游戏插件（比如猜数字），装好后会出现在这里',
        en: 'Install a game plugin (for example Guess the Number) from the plugin market and it shows up here',
      },
      items: 'games',
      renderExpandedRow: (row, _index, ctx) => {
        const en = ctx.locale === 'en';
        const lines = [`${en ? 'Game ID' : '游戏 ID'}: ${row.id}`];
        return lines.join('\n');
      },
      columns: [
        {
          key: 'name',
          label: { zh: '游戏', en: 'Game' },
          sortable: true,
          render: (_value, row) => (row.icon ? `${row.icon} ${row.name}` : row.name),
        },
        {
          key: 'minPlayers',
          label: { zh: '人数', en: 'Players' },
          sortable: true,
          render: (_value, row, ctx) => {
            const range = row.minPlayers === row.maxPlayers
              ? `${row.minPlayers}`
              : `${row.minPlayers}–${row.maxPlayers}`;
            return ctx.locale === 'en' ? range : `${range} 人`;
          },
        },
        {
          key: 'startCommand',
          label: { zh: '开局指令', en: 'Start command' },
          type: 'code',
          copyable: true,
        },
        {
          key: 'aliases',
          label: { zh: '别名', en: 'Aliases' },
        },
        {
          key: 'description',
          label: { zh: '玩法', en: 'How to play' },
        },
      ] satisfies readonly DeclarativeColumnSpec<GameHubConsoleGameRow, GameHubConsoleStatus>[],
    },
    {
      id: 'leaderboard',
      tab: { zh: '积分排行榜', en: 'Leaderboard' },
      title: { zh: '游戏积分排行榜', en: 'Game Score Leaderboard' },
      layout: 'table',
      rowKey: 'id',
      description: {
        zh: '汇总已记录会话与玩家的全频道积分榜；如需查看指定群聊排行，请点击上方「查询会话排行」',
        en: 'Aggregated leaderboard across observed conversations and players; use “Query Leaderboard” above to inspect a specific conversation',
      },
      emptyText: { zh: '还没有人上榜', en: 'Nobody on the board yet' },
      emptyDescription: {
        zh: '在群里玩一局小游戏后刷新；只想看某个群，点「查询会话排行」',
        en: 'Play a game in a chat, then refresh. To see one chat only, use “Query Leaderboard”',
      },
      emptyAction: 'query-leaderboard',
      items: 'leaderboard',
      renderExpandedRow: (row, _index, ctx) => `${ctx.locale === 'en' ? 'Player ID' : '玩家 ID'}: ${row.userId}`,
      columns: [
        { key: 'rank', label: { zh: '排名', en: 'Rank' }, type: 'number', align: 'right', sortable: true },
        { key: 'gameName', label: { zh: '游戏', en: 'Game' }, sortable: true },
        { key: 'userName', label: { zh: '玩家', en: 'Player' }, sortable: true },
        { key: 'wins', label: { zh: '胜场', en: 'Wins' }, type: 'number', align: 'right', sortable: true },
        { key: 'games', label: { zh: '对局数', en: 'Games' }, type: 'number', align: 'right', sortable: true },
        { key: 'winRate', label: { zh: '胜率', en: 'Win Rate' }, type: 'progress', sortable: true },
        { key: 'totalScore', label: { zh: '总积分', en: 'Score' }, type: 'number', align: 'right', sortable: true },
      ] satisfies readonly DeclarativeColumnSpec<GameHubConsoleLeaderboardRow, GameHubConsoleStatus>[],
    },
    {
      id: 'userStats',
      tab: { zh: '玩家战绩', en: 'Player Stats' },
      title: { zh: '玩家战绩概览', en: 'Player Statistics' },
      layout: 'table',
      rowKey: 'id',
      description: {
        zh: '汇总上榜玩家各游戏战绩，或通过「查询玩家战绩」按玩家 ID 检索',
        en: 'Aggregated player stats across games; use “Query Player Stats” to look up any player ID',
      },
      emptyText: { zh: '还没有玩家战绩', en: 'No player stats yet' },
      emptyDescription: {
        zh: '有人玩过后会列在这里；也可以点「查询玩家战绩」按玩家 ID 查',
        en: 'Players show up here once they play. You can also look one up with “Query Player Stats”',
      },
      emptyAction: 'query-stats',
      items: 'userStats',
      columns: [
        { key: 'userName', label: { zh: '玩家', en: 'Player' }, sortable: true },
        { key: 'userId', label: { zh: '玩家 ID', en: 'Player ID' }, type: 'code', copyable: true },
        { key: 'gameName', label: { zh: '游戏', en: 'Game' }, sortable: true },
        {
          key: 'wins',
          label: { zh: '胜 / 负 / 平', en: 'W / L / D' },
          render: (_value, row) => `${row.wins} / ${row.losses} / ${row.draws}`,
        },
        { key: 'games', label: { zh: '总场次', en: 'Games' }, type: 'number', align: 'right', sortable: true },
        { key: 'winRate', label: { zh: '胜率', en: 'Win Rate' }, type: 'progress', sortable: true },
        { key: 'totalScore', label: { zh: '积分', en: 'Score' }, type: 'number', align: 'right', sortable: true },
      ] satisfies readonly DeclarativeColumnSpec<GameHubConsoleUserStatRow, GameHubConsoleStatus>[],
    },
  ],
});
