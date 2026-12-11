import {
  createDeliveryTarget,
  definePluginConsoleRpc,
  PluginConsoleRpcError,
  type DeliveryTarget,
  type NormalizedPluginConsoleRpcMethod,
  type PluginConsoleRpc,
  type PluginConsoleRpcCall,
  type PluginConsoleRpcInput,
  type PluginConsoleRpcJson,
} from 'zhin.js';
import {
  channelKey,
  type GameIndex,
  type LeaderboardEntry,
  type UserGameStats,
} from '@zhin.js/game-kit';
import {
  resolveGameIndex,
  toGameCatalogEntry,
} from './catalog.js';

export const GAME_HUB_CONSOLE_PAGE = 'index';
export const GAME_HUB_READ_PERMISSION = 'game-hub:read';

export interface GameHubConsoleGameRow {
  readonly id: string;
  readonly name: string;
  readonly aliases: string;
  readonly minPlayers: number;
  readonly maxPlayers: number;
  readonly description: string;
}

export interface GameHubConsoleLeaderboardRow {
  readonly id: string;
  readonly rank: number;
  readonly gameId: string;
  readonly gameName: string;
  readonly userId: string;
  readonly userName: string;
  readonly wins: number;
  readonly games: number;
  readonly winRate: number;
  readonly totalScore: number;
}

export interface GameHubConsoleUserStatRow {
  readonly id: string;
  readonly userId: string;
  readonly userName: string;
  readonly gameId: string;
  readonly gameName: string;
  readonly wins: number;
  readonly losses: number;
  readonly draws: number;
  readonly games: number;
  readonly winRate: number;
  readonly totalScore: number;
}

export interface GameHubConsoleStatus {
  readonly gameCount: number;
  readonly games: readonly GameHubConsoleGameRow[];
  readonly leaderboardCount: number;
  readonly leaderboard: readonly GameHubConsoleLeaderboardRow[];
  readonly userStatsCount: number;
  readonly userStats: readonly GameHubConsoleUserStatRow[];
}

function parseChannelKeyFilter(input: PluginConsoleRpcInput): string {
  if (typeof input.channelKey === 'string' && input.channelKey.trim()) {
    return input.channelKey.trim();
  }
  if (input.conversation !== undefined && input.conversation !== '') {
    let raw: unknown = input.conversation;
    if (typeof raw === 'string') {
      try {
        raw = JSON.parse(raw) as unknown;
      } catch {
        throw new PluginConsoleRpcError('invalid_input', '会话格式无效，请重新选择');
      }
    }
    try {
      const target = createDeliveryTarget({ conversation: raw as DeliveryTarget });
      return channelKey({ target });
    } catch {
      throw new PluginConsoleRpcError('invalid_input', '会话格式无效，请重新选择');
    }
  }
  return '';
}

function calcWinRate(wins: number, games: number): number {
  return games > 0 ? Math.round((wins / games) * 100) : 0;
}

async function collectLeaderboard(
  index: GameIndex | undefined,
  gameFilter: string | undefined,
  chKey: string,
): Promise<GameHubConsoleLeaderboardRow[]> {
  if (!index) return [];
  const games = index.list();
  const targetGames = gameFilter
    ? games.filter((g) => g.id === gameFilter || g.title.includes(gameFilter) || g.aliases?.some((a) => a.includes(gameFilter)))
    : games;
  const perGame = await Promise.all(
    targetGames.map(async (g) => {
      let entries: LeaderboardEntry[] = [];
      try {
        entries = await index.getLeaderboard(g.id, chKey, 10);
      } catch {
        entries = [];
      }
      return entries.map((e) => ({
        gameId: g.id,
        gameName: g.title,
        userId: e.userId,
        userName: e.userName || e.userId,
        wins: e.wins,
        games: e.games,
        winRate: calcWinRate(e.wins, e.games),
        totalScore: e.totalScore,
      }));
    }),
  );
  const sorted = perGame
    .flat()
    .sort((a, b) => (b.totalScore - a.totalScore) || (b.wins - a.wins) || a.gameId.localeCompare(b.gameId));
  return sorted.map((row, idx) => ({
    id: `${row.gameId}:${row.userId}:${idx + 1}`,
    rank: idx + 1,
    ...row,
  }));
}

async function collectUserStats(
  index: GameIndex | undefined,
  players: readonly { readonly userId: string; readonly userName: string }[],
  chKey?: string,
): Promise<GameHubConsoleUserStatRow[]> {
  if (!index || players.length === 0) return [];
  const all = await Promise.all(
    players.map(async (player) => {
      let stats: UserGameStats[] = [];
      try {
        stats = await index.getUserStats(player.userId, chKey || undefined);
      } catch {
        stats = [];
      }
      return stats.map((s) => {
        const game = index.get(s.gameId);
        return {
          id: `${player.userId}:${s.gameId}`,
          userId: player.userId,
          userName: player.userName || player.userId,
          gameId: s.gameId,
          gameName: game?.title ?? s.gameId,
          wins: s.wins,
          losses: s.losses,
          draws: s.draws,
          games: s.games,
          winRate: calcWinRate(s.wins, s.games),
          totalScore: s.totalScore,
        };
      });
    }),
  );
  return all.flat().sort((a, b) => (b.totalScore - a.totalScore) || (b.wins - a.wins));
}

export function createGameHubConsoleRpc(
  fallbackIndex?: GameIndex,
): PluginConsoleRpc {
  const rpc = definePluginConsoleRpc({
    status: {
      page: GAME_HUB_CONSOLE_PAGE,
      requiredPermissions: [GAME_HUB_READ_PERMISSION],
      async handler(input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): Promise<PluginConsoleRpcJson> {
        const index = resolveGameIndex(call.runtime as never) ?? fallbackIndex;
        const registered = index ? index.list() : [];
        const games = registered.map((game) => {
          const entry = toGameCatalogEntry(game);
          return {
            id: entry.id,
            name: entry.name,
            aliases: entry.aliases.join(', '),
            minPlayers: entry.minPlayers,
            maxPlayers: entry.maxPlayers,
            description: entry.description,
          };
        });
        const chKey = parseChannelKeyFilter(input);
        const gameFilter = typeof input.gameId === 'string' && input.gameId.trim() ? input.gameId.trim() : undefined;
        const leaderboard = await collectLeaderboard(index, gameFilter, chKey);
        const requestedUserId = typeof input.userId === 'string' && input.userId.trim() ? input.userId.trim() : '';
        const players = requestedUserId
          ? [{ userId: requestedUserId, userName: requestedUserId }]
          : Array.from(
              new Map(leaderboard.map((row) => [row.userId, { userId: row.userId, userName: row.userName }])).values(),
            ).slice(0, 10);
        const userStats = await collectUserStats(index, players, chKey || undefined);

        return {
          gameCount: games.length,
          games: games as unknown as PluginConsoleRpcJson,
          leaderboardCount: leaderboard.length,
          leaderboard: leaderboard as unknown as PluginConsoleRpcJson,
          userStatsCount: userStats.length,
          userStats: userStats as unknown as PluginConsoleRpcJson,
        };
      },
    },
    actions: {
      'query-stats': {
        page: GAME_HUB_CONSOLE_PAGE,
        requiredPermissions: [GAME_HUB_READ_PERMISSION],
        async handler(input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): Promise<PluginConsoleRpcJson> {
          const index = resolveGameIndex(call.runtime as never) ?? fallbackIndex;
          if (!index) {
            throw new PluginConsoleRpcError('unavailable', '游戏索引尚未就绪');
          }
          const userId = typeof input.userId === 'string' ? input.userId.trim() : '';
          if (!userId) {
            throw new PluginConsoleRpcError('invalid_input', '请输入要查询的玩家 ID');
          }
          const chKey = parseChannelKeyFilter(input);
          const stats = await collectUserStats(index, [{ userId, userName: userId }], chKey || undefined);
          const totalGames = stats.reduce((sum, s) => sum + s.games, 0);
          const totalWins = stats.reduce((sum, s) => sum + s.wins, 0);
          const totalLosses = stats.reduce((sum, s) => sum + s.losses, 0);
          const totalDraws = stats.reduce((sum, s) => sum + s.draws, 0);
          const totalScore = stats.reduce((sum, s) => sum + s.totalScore, 0);
          const winRate = calcWinRate(totalWins, totalGames);
          const summary = stats.length > 0
            ? stats.map((s) => `${s.gameName}: ${s.wins}胜${s.losses}负${s.draws ? `${s.draws}平` : ''} (${s.totalScore}分)`).join('；')
            : '暂无战绩记录';
          return {
            ok: true,
            userId,
            totalGames,
            totalWins,
            totalLosses,
            totalDraws,
            totalScore,
            winRate: `${winRate}%`,
            summary,
            stats: stats as unknown as PluginConsoleRpcJson,
            message: stats.length > 0
              ? `${userId} 共 ${totalGames} 局（${totalWins} 胜 · 总分 ${totalScore}）`
              : `未找到玩家 ${userId} 的战绩记录`,
          };
        },
      },
      'query-leaderboard': {
        page: GAME_HUB_CONSOLE_PAGE,
        requiredPermissions: [GAME_HUB_READ_PERMISSION],
        async handler(input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): Promise<PluginConsoleRpcJson> {
          const index = resolveGameIndex(call.runtime as never) ?? fallbackIndex;
          if (!index) {
            throw new PluginConsoleRpcError('unavailable', '游戏索引尚未就绪');
          }
          const gameFilter = typeof input.gameId === 'string' && input.gameId.trim() ? input.gameId.trim() : undefined;
          const chKey = parseChannelKeyFilter(input);
          const entries = await collectLeaderboard(index, gameFilter, chKey);
          const matchedGame = gameFilter
            ? index.list().find((g) => g.id === gameFilter || g.title.includes(gameFilter) || g.aliases?.some((a) => a.includes(gameFilter)))
            : undefined;
          const gameName = matchedGame?.title ?? (gameFilter || '全部游戏');
          const summary = entries.length > 0
            ? entries.slice(0, 5).map((e) => `#${e.rank} ${e.userName} [${e.gameName}] ${e.wins}胜/${e.games}局 (${e.totalScore}分)`).join('；')
            : '该会话暂无排行记录';
          return {
            ok: true,
            gameName,
            totalEntries: entries.length,
            summary,
            entries: entries as unknown as PluginConsoleRpcJson,
            message: `${gameName} 共 ${entries.length} 条排行记录`,
          };
        },
      },
    },
  });

  const methods = rpc.methods as Map<string, NormalizedPluginConsoleRpcMethod>;
  const origGet = methods.get.bind(methods);
  const origHas = methods.has.bind(methods);
  const normalizeKey = (key: string) =>
    key === 'queryStats'
      ? 'query-stats'
      : key === 'queryLeaderboard'
        ? 'query-leaderboard'
        : key;
  methods.get = (key: string) => origGet(normalizeKey(key));
  methods.has = (key: string) => origHas(normalizeKey(key));
  return rpc;
}
