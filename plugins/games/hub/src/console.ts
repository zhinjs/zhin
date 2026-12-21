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
  type Token,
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
import {
  gameHubScopeStore,
  type GameHubScopeTracker,
  type KnownGamePlayer,
} from './scope-tracker.js';

export const GAME_HUB_CONSOLE_PAGE = 'index';
export const GAME_HUB_READ_PERMISSION = 'game-hub:read';

export interface GameHubConsoleGameRow {
  readonly id: string;
  readonly name: string;
  readonly icon: string;
  readonly aliases: string;
  readonly minPlayers: number;
  readonly maxPlayers: number;
  readonly description: string;
  /** Start command as the `games` command writes it, without the conversation's command prefix. */
  readonly startCommand: string;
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

export interface GameHubConsoleTopPlayer {
  readonly userName: string;
  readonly gameName: string;
  readonly totalScore: number;
}

export interface GameHubConsoleStatus {
  readonly gameCount: number;
  /** Distinct players on the leaderboard or in the player stats shown. */
  readonly playerCount: number;
  /** First leaderboard row, or null when nobody has played yet. */
  readonly topPlayer: GameHubConsoleTopPlayer | null;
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

type GameIndexWithGlobalLeaderboard = GameIndex & {
  getGlobalLeaderboard?: (gameId: string, limit?: number) => Promise<LeaderboardEntry[]>;
};

export interface GameHubConsoleOptions {
  /** Scope tracker collecting known channel keys and players for default cross-channel views. */
  readonly tracker?: GameHubScopeTracker;
  /** Optional explicit channel keys supplier (useful in tests or custom hosts). */
  readonly knownChannels?: () => readonly string[] | Promise<readonly string[]>;
  /** Optional explicit players supplier (useful in tests or custom hosts). */
  readonly knownPlayers?: () => readonly KnownGamePlayer[] | Promise<readonly KnownGamePlayer[]>;
}

function resolveScopeTracker(
  call: PluginConsoleRpcCall,
  fallbackTracker?: GameHubScopeTracker,
): GameHubScopeTracker | undefined {
  const runtimeWithUse = call.runtime as { use?: <T>(token: Token<T>) => T } | undefined;
  if (typeof runtimeWithUse?.use === 'function') {
    try {
      const resolved = runtimeWithUse.use(gameHubScopeStore);
      if (resolved) return resolved;
    } catch {
      // Fall back to plugin setup tracker when call.runtime.use is unavailable.
    }
  }
  return fallbackTracker;
}

async function resolveKnownChannelKeys(
  input: PluginConsoleRpcInput,
  tracker: GameHubScopeTracker | undefined,
  options: GameHubConsoleOptions,
): Promise<readonly string[]> {
  const set = new Set<string>();
  if (Array.isArray(input.channelKeys)) {
    for (const item of input.channelKeys) {
      if (typeof item === 'string' && item.trim()) set.add(item.trim());
    }
  }
  try {
    for (const item of (await options.knownChannels?.()) ?? []) {
      if (typeof item === 'string' && item.trim()) set.add(item.trim());
    }
  } catch {
    // Ignore supplier errors.
  }
  try {
    for (const item of (await tracker?.listChannels()) ?? []) {
      if (typeof item === 'string' && item.trim()) set.add(item.trim());
    }
  } catch {
    // Ignore tracker errors.
  }
  return [...set];
}

async function resolveKnownPlayers(
  tracker: GameHubScopeTracker | undefined,
  options: GameHubConsoleOptions,
  extra: readonly KnownGamePlayer[] = [],
): Promise<readonly KnownGamePlayer[]> {
  const byId = new Map<string, string>();
  const add = (userId: string, userName?: string) => {
    const id = userId.trim();
    if (!id) return;
    const name = userName?.trim() || id;
    const existing = byId.get(id);
    if (!existing || (existing === id && name !== id)) {
      byId.set(id, name);
    }
  };
  for (const p of extra) add(p.userId, p.userName);
  try {
    for (const p of (await options.knownPlayers?.()) ?? []) add(p.userId, p.userName);
  } catch {
    // Ignore supplier errors.
  }
  try {
    for (const p of (await tracker?.listPlayers()) ?? []) add(p.userId, p.userName);
  } catch {
    // Ignore tracker errors.
  }
  return [...byId.entries()].map(([userId, userName]) => ({ userId, userName }));
}

async function collectLeaderboard(
  index: GameIndex | undefined,
  gameFilter: string | undefined,
  chKey: string,
  knownChannels: readonly string[] = [],
  knownPlayers: readonly KnownGamePlayer[] = [],
): Promise<GameHubConsoleLeaderboardRow[]> {
  if (!index) return [];
  const games = index.list();
  const targetGames = gameFilter
    ? games.filter((g) => g.id === gameFilter || g.title.includes(gameFilter) || g.aliases?.some((a) => a.includes(gameFilter)))
    : games;

  // Scoped query: exact channelKey provided.
  if (chKey) {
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

  // Default all-channel aggregation: NEVER pass '' to scoped getLeaderboard(gameId, channelKey).
  const globalIndex = index as GameIndexWithGlobalLeaderboard;
  const getGlobalLeaderboard = globalIndex.getGlobalLeaderboard;
  if (typeof getGlobalLeaderboard === 'function') {
    const perGame = await Promise.all(
      targetGames.map(async (g) => {
        let entries: LeaderboardEntry[] = [];
        try {
          entries = await getGlobalLeaderboard.call(globalIndex, g.id, 10);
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

  const targetGameIds = new Set(targetGames.map((g) => g.id));
  const gameTitleById = new Map(targetGames.map((g) => [g.id, g.title]));
  type Aggregated = {
    gameId: string;
    gameName: string;
    userId: string;
    userName: string;
    wins: number;
    games: number;
    totalScore: number;
  };
  const byGameUser = new Map<string, Aggregated>();

  // 1) Aggregate across all known non-empty channels (distinct channels are disjoint scopes).
  if (knownChannels.length > 0) {
    await Promise.all(
      targetGames.map(async (g) => {
        const channelBoards = await Promise.all(
          knownChannels.map(async (channel) => {
            try {
              return await index.getLeaderboard(g.id, channel, 10);
            } catch {
              return [] as LeaderboardEntry[];
            }
          }),
        );
        for (const entries of channelBoards) {
          for (const e of entries) {
            const key = `${g.id}\u0000${e.userId}`;
            const cur = byGameUser.get(key);
            if (cur) {
              cur.wins += e.wins;
              cur.games += e.games;
              cur.totalScore += e.totalScore;
              if (e.userName && cur.userName === cur.userId) cur.userName = e.userName;
            } else {
              byGameUser.set(key, {
                gameId: g.id,
                gameName: g.title,
                userId: e.userId,
                userName: e.userName || e.userId,
                wins: e.wins,
                games: e.games,
                totalScore: e.totalScore,
              });
            }
          }
        }
      }),
    );
  }

  // 2) Enrich from cross-channel getUserStats(userId, undefined) for known players so records
  //    from untracked channels or historical sessions are also reflected without double counting.
  if (knownPlayers.length > 0) {
    await Promise.all(
      knownPlayers.slice(0, 50).map(async (player) => {
        let stats: UserGameStats[] = [];
        try {
          stats = await index.getUserStats(player.userId, undefined);
        } catch {
          stats = [];
        }
        for (const s of stats) {
          if (!targetGameIds.has(s.gameId) || s.games <= 0) continue;
          const key = `${s.gameId}\u0000${player.userId}`;
          const cur = byGameUser.get(key);
          if (!cur) {
            byGameUser.set(key, {
              gameId: s.gameId,
              gameName: gameTitleById.get(s.gameId) ?? s.gameId,
              userId: player.userId,
              userName: player.userName || player.userId,
              wins: s.wins,
              games: s.games,
              totalScore: s.totalScore,
            });
          } else if (s.games > cur.games) {
            cur.wins = s.wins;
            cur.games = s.games;
            cur.totalScore = s.totalScore;
          }
        }
      }),
    );
  }

  const perGameGrouped = new Map<string, Aggregated[]>();
  for (const item of byGameUser.values()) {
    const list = perGameGrouped.get(item.gameId) ?? [];
    list.push(item);
    perGameGrouped.set(item.gameId, list);
  }
  const topPerGame = [...perGameGrouped.values()].flatMap((list) =>
    list
      .sort((a, b) => (b.wins - a.wins) || (b.totalScore - a.totalScore) || a.userId.localeCompare(b.userId))
      .slice(0, 10),
  );

  const sorted = topPerGame
    .sort((a, b) => (b.totalScore - a.totalScore) || (b.wins - a.wins) || a.gameId.localeCompare(b.gameId))
    .map((item) => ({
      ...item,
      winRate: calcWinRate(item.wins, item.games),
    }));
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
      return stats.filter((s) => s.games > 0).map((s) => {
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
  options: GameHubConsoleOptions = {},
): PluginConsoleRpc {
  const rpc = definePluginConsoleRpc({
    status: {
      page: GAME_HUB_CONSOLE_PAGE,
      requiredPermissions: [GAME_HUB_READ_PERMISSION],
      async handler(input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): Promise<PluginConsoleRpcJson> {
        const index = resolveGameIndex(call.runtime as never) ?? fallbackIndex;
        const tracker = resolveScopeTracker(call, options.tracker);
        const registered = index ? index.list() : [];
        const games = registered.map((game) => {
          const entry = toGameCatalogEntry(game);
          return {
            id: entry.id,
            name: entry.name,
            icon: entry.icon ?? '',
            aliases: entry.aliases.join(', '),
            minPlayers: entry.minPlayers,
            maxPlayers: entry.maxPlayers,
            description: entry.description,
            startCommand: entry.startCommand,
          };
        });
        const chKey = parseChannelKeyFilter(input);
        if (chKey) tracker?.recordChannel(chKey);
        const requestedUserId = typeof input.userId === 'string' && input.userId.trim() ? input.userId.trim() : '';
        if (requestedUserId) tracker?.recordPlayer(requestedUserId);
        const gameFilter = typeof input.gameId === 'string' && input.gameId.trim() ? input.gameId.trim() : undefined;
        const knownChannels = chKey ? [] : await resolveKnownChannelKeys(input, tracker, options);
        const knownPlayers = chKey
          ? []
          : await resolveKnownPlayers(
              tracker,
              options,
              requestedUserId ? [{ userId: requestedUserId, userName: requestedUserId }] : [],
            );
        const leaderboard = await collectLeaderboard(index, gameFilter, chKey, knownChannels, knownPlayers);
        const leaderboardPlayers = leaderboard.map((row) => ({ userId: row.userId, userName: row.userName }));
        const players = requestedUserId
          ? [{ userId: requestedUserId, userName: requestedUserId }]
          : Array.from(
              new Map(
                [...leaderboardPlayers, ...knownPlayers].map((p) => [p.userId, p]),
              ).values(),
            ).slice(0, 10);
        const userStats = await collectUserStats(index, players, chKey || undefined);
        const playerCount = new Set([
          ...leaderboard.map((row) => row.userId),
          ...userStats.map((row) => row.userId),
        ]).size;
        const top = leaderboard[0];

        return {
          gameCount: games.length,
          playerCount,
          topPlayer: top
            ? { userName: top.userName, gameName: top.gameName, totalScore: top.totalScore }
            : null,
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
          const tracker = resolveScopeTracker(call, options.tracker);
          tracker?.recordPlayer(userId);
          if (chKey) tracker?.recordChannel(chKey);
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
          const tracker = resolveScopeTracker(call, options.tracker);
          if (chKey) tracker?.recordChannel(chKey);
          const knownChannels = chKey ? [] : await resolveKnownChannelKeys(input, tracker, options);
          const knownPlayers = chKey ? [] : await resolveKnownPlayers(tracker, options);
          const entries = await collectLeaderboard(index, gameFilter, chKey, knownChannels, knownPlayers);
          const matchedGame = gameFilter
            ? index.list().find((g) => g.id === gameFilter || g.title.includes(gameFilter) || g.aliases?.some((a) => a.includes(gameFilter)))
            : undefined;
          const gameName = matchedGame?.title ?? (gameFilter || '全部游戏');
          const summary = entries.length > 0
            ? entries.slice(0, 5).map((e) => `#${e.rank} ${e.userName} [${e.gameName}] ${e.wins}胜/${e.games}局 (${e.totalScore}分)`).join('；')
            : (chKey ? '该会话暂无排行记录' : '暂无排行记录');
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
