import { definePage, createDeclarativePage, type DeclarativeColumnSpec } from '@zhin.js/console-contract';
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
    zh: '查看已加载小游戏清单、积分排行榜与玩家历史战绩（getUserStats）',
    en: 'Browse registered mini-games, score leaderboards, and player stats',
  },
  stats: [
    {
      key: 'gameCount',
      label: { zh: '已注册游戏数', en: 'Registered Games' },
      value: 'gameCount',
    },
    {
      key: 'leaderboardCount',
      label: { zh: '排行榜上榜数', en: 'Leaderboard Entries' },
      value: 'leaderboardCount',
    },
    {
      key: 'userStatsCount',
      label: { zh: '玩家战绩条数', en: 'Player Stat Rows' },
      value: 'userStatsCount',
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
      emptyText: { zh: '暂无已注册的游戏插件', en: 'No game plugins registered' },
      items: 'games',
      columns: [
        {
          key: 'name',
          label: { zh: '游戏名称', en: 'Name' },
          sortable: true,
        },
        {
          key: 'aliases',
          label: { zh: '别名', en: 'Aliases' },
          type: 'tags',
        },
        {
          key: 'minPlayers',
          label: { zh: '最少人数', en: 'Min Players' },
          type: 'number',
          align: 'right',
          sortable: true,
        },
        {
          key: 'maxPlayers',
          label: { zh: '最多人数', en: 'Max Players' },
          type: 'number',
          align: 'right',
          sortable: true,
        },
        {
          key: 'description',
          label: { zh: '简介', en: 'Description' },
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
      emptyText: { zh: '暂无排行榜记录，可在群内游玩后刷新或通过上方「查询会话排行」按会话查看', en: 'No leaderboard entries yet; play in a conversation or use “Query Leaderboard” above' },
      items: 'leaderboard',
      columns: [
        { key: 'rank', label: { zh: '排名', en: 'Rank' }, type: 'number', align: 'right', sortable: true },
        { key: 'gameName', label: { zh: '游戏', en: 'Game' }, sortable: true },
        { key: 'userName', label: { zh: '玩家', en: 'Player' }, sortable: true },
        { key: 'userId', label: { zh: '玩家 ID', en: 'Player ID' }, type: 'code', copyable: true },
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
        zh: '基于 getUserStats 汇总上榜玩家各游戏战绩；也可通过「查询玩家战绩」按玩家 ID 检索',
        en: 'Aggregated from getUserStats; use “Query Player Stats” to look up any player ID',
      },
      emptyText: { zh: '暂无玩家战绩数据，可通过上方「查询玩家战绩」输入玩家 ID 查询', en: 'No player stats loaded yet; use “Query Player Stats” above' },
      items: 'userStats',
      columns: [
        { key: 'userName', label: { zh: '玩家', en: 'Player' }, sortable: true },
        { key: 'userId', label: { zh: '玩家 ID', en: 'Player ID' }, type: 'code', copyable: true },
        { key: 'gameName', label: { zh: '游戏', en: 'Game' }, sortable: true },
        { key: 'wins', label: { zh: '胜', en: 'W' }, type: 'number', align: 'right', sortable: true },
        { key: 'losses', label: { zh: '负', en: 'L' }, type: 'number', align: 'right', sortable: true },
        { key: 'draws', label: { zh: '平', en: 'D' }, type: 'number', align: 'right', sortable: true },
        { key: 'games', label: { zh: '总场次', en: 'Games' }, type: 'number', align: 'right', sortable: true },
        { key: 'winRate', label: { zh: '胜率', en: 'Win Rate' }, type: 'progress', sortable: true },
        { key: 'totalScore', label: { zh: '积分', en: 'Score' }, type: 'number', align: 'right', sortable: true },
      ] satisfies readonly DeclarativeColumnSpec<GameHubConsoleUserStatRow, GameHubConsoleStatus>[],
    },
  ],
});
