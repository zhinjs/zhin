import { describe, expect, it } from 'vitest';
import { commandFeatureId, parseCommandDefinition } from 'zhin.js/command';
import { parseAgentToolDefinition } from '@zhin.js/tool';
import { childPluginId, createCapabilitySlot, rootPluginId } from 'zhin.js';
import {
  channelKey,
  defineGame,
  gameFeatureId,
  GameIndex,
  type GameRecordPort,
  type RuntimeRegisteredGame,
  type GameSessionProvider,
} from '../src/kit/index.js';
import plugin from '../plugin.ts';
import gamesCommand from '../commands/games/[[action]]/index.ts';
import statsCommand from '../commands/战绩/index.ts';
import leaderboardCommand from '../commands/排行/[[query]]/index.ts';
import gameCatalogTool from '../skills/game-hub/tools/game_catalog/index.ts';
import pageComponent, { meta as pageMeta } from '../pages/index/index.ts';
import {
  createGameHubConsoleRpc,
  createGameHubScopeTracker,
  gameHubScopeStore,
  gameIndexToken,
} from '../src/index.js';

function index(games: RuntimeRegisteredGame[] = [], records?: Partial<GameRecordPort>): GameIndex {
  const port: GameRecordPort = {
    record: async () => undefined,
    getUserStats: async () => [],
    getLeaderboard: async () => [],
    ...records,
  };
  const session = (gameId: string): GameSessionProvider => ({
    gameId,
    getActiveForUser: async () => null,
    bindAvailability: () => undefined,
  });
  return new GameIndex(games.map((game) => createCapabilitySlot({
    owner: childPluginId(rootPluginId(), game.id),
    feature: gameFeatureId,
    localName: game.id,
    source: 'test',
    origin: 'setup',
    definition: defineGame(game, port, session(game.id)),
  })));
}

function commandContext(games: GameIndex) {
  return {
    locale: 'zh-CN' as const,
    formatCommand: (path: string) => `!!mounted ${path}`,
    owner: {} as never,
    generation: 1,
    config: {},
    signal: new AbortController().signal,
    use: () => { throw new Error('unused'); },
    project: (feature: unknown) => {
      if (feature === gameFeatureId) return games;
      throw new Error('unexpected feature');
    },
    args: [] as string[],
    params: {} as Record<string, string | number | boolean>,
    input: { conversation: { endpoint: { adapter: 'synthetic', id: 'test-account' }, kind: 'private', id: 'alice' }, sender: { id: 'alice', name: 'Alice' }, content: '' } as never,
  };
}

const guess: RuntimeRegisteredGame = {
  id: 'guess', title: '猜数字', icon: '🔢', description: '1~100 七步猜中神秘数',
  commandPath: 'guess', quickStart: '开始', quickStartI18n: { en: 'start' }, aliases: ['guess'],
};

describe('@zhin.js/plugin-game-hub runtime', () => {
  it('defines a valid Plugin Runtime entry and commands', () => {
    expect(plugin.name).toBe('game-hub');
    expect(parseCommandDefinition(gamesCommand)).toBe(gamesCommand);
    expect(parseCommandDefinition(statsCommand)).toBe(statsCommand);
    expect(parseCommandDefinition(leaderboardCommand)).toBe(leaderboardCommand);
  });

  it('reads the generation GameIndex for help and action hints', async () => {
    const empty = await gamesCommand.execute({ ...commandContext(index()), params: {} });
    expect(String(empty)).toContain('暂无已加载的游戏插件');
    const context = commandContext(index([guess]));
    expect(String(await gamesCommand.execute({ ...context, params: {} }))).toContain('猜数字');
    expect(String(await gamesCommand.execute({ ...context, params: { action: 'guess' } })))
      .toContain('!!mounted guess 开始');
  });

  it('aggregates stats through the selected game record port', async () => {
    const games = index([guess], {
      getUserStats: async () => [{
        gameId: 'guess', wins: 2, losses: 1, draws: 0, totalScore: 8, games: 3,
      }],
    });
    const text = await statsCommand.execute({
      ...commandContext(games), input: smokeGameMessage() as never,
    });
    expect(String(text)).toContain('猜数字');
    expect(String(text)).toContain('2 胜 1 负');
  });

  it('queries the selected game leaderboard and diagnoses unknown games', async () => {
    const games = index([guess], {
      getLeaderboard: async () => [{ userId: 'u1', userName: 'User', wins: 1, totalScore: 2, games: 1 }],
    });
    const text = await leaderboardCommand.execute({
      ...commandContext(games), params: { query: '猜数字' }, input: smokeGameMessage() as never,
    });
    expect(String(text)).toContain('User');
    const missing = await leaderboardCommand.execute({
      ...commandContext(games), params: { query: '扫雷' }, input: smokeGameMessage() as never,
    });
    expect(String(missing)).toContain('未找到游戏「扫雷」');
  });

  it('validates and executes the game_catalog AI tool', async () => {
    expect(parseAgentToolDefinition(gameCatalogTool)).toBe(gameCatalogTool);
    expect(gameCatalogTool.readOnly).toBe(true);

    const games = index([guess]);
    const allResult = await gameCatalogTool.execute(
      {},
      {
        use: (token: unknown) => (token === gameIndexToken ? games : undefined),
        project: (feature: unknown) => (feature === gameFeatureId ? games : undefined),
      } as never,
    );
    expect(allResult.count).toBe(1);
    expect(allResult.games[0]).toMatchObject({
      id: 'guess',
      name: '猜数字',
      aliases: ['guess'],
      minPlayers: 1,
      maxPlayers: 1,
      description: '1~100 七步猜中神秘数',
      // No command index in this context: the command path, without any prefix (#1250 第 82 批).
      startCommand: 'guess 开始',
    });

    // With the command index the entry carries the command as the `games` command writes it,
    // never a hard-coded `/`: a tool turn has no prefix, so none is added.
    const formatted: unknown[] = [];
    const commands = {
      $projection: 'zhin.command-index/1',
      formatCommand: (...args: unknown[]) => { formatted.push(args); return `${String(args[2])}猜数字`; },
    };
    const indexed = await gameCatalogTool.execute(
      {},
      {
        locale: 'en',
        use: (token: unknown) => (token === gameIndexToken ? games : undefined),
        project: (feature: unknown) => (feature === gameFeatureId ? games : feature === commandFeatureId ? commands : undefined),
      } as never,
    );
    expect(indexed.games[0]?.startCommand).toBe('猜数字 start');
    expect(formatted).toEqual([[childPluginId(rootPluginId(), 'guess'), 'guess', '', 'en']]);

    const filtered = await gameCatalogTool.execute(
      { game: 'nonexistent' },
      {
        use: (token: unknown) => (token === gameIndexToken ? games : undefined),
      } as never,
    );
    expect(filtered.count).toBe(0);
    expect(filtered.games).toEqual([]);
  });

  it('exposes Console RPC status, getUserStats, and cross-channel leaderboard queries without calling getLeaderboard with empty channelKey', async () => {
    const group1Target = {
      endpoint: { adapter: 'sandbox', id: 'bot-1' },
      kind: 'group' as const,
      id: 'group-1',
    };
    const group2Target = {
      endpoint: { adapter: 'sandbox', id: 'bot-1' },
      kind: 'group' as const,
      id: 'group-2',
    };
    const group1Key = channelKey({ target: group1Target });
    const group2Key = channelKey({ target: group2Target });
    const leaderboardCalls: string[] = [];

    const games = index([guess], {
      // Simulate real GameRecordStore behavior: empty channelKey returns [] (exact equality check).
      getLeaderboard: async (_gameId, chKey) => {
        leaderboardCalls.push(chKey);
        if (chKey === '') return [];
        if (chKey === group1Key) {
          return [{ userId: 'u1', userName: 'Alice', wins: 2, totalScore: 10, games: 3 }];
        }
        if (chKey === group2Key) {
          return [
            { userId: 'u1', userName: 'Alice', wins: 1, totalScore: 5, games: 1 },
            { userId: 'u2', userName: 'Bob', wins: 1, totalScore: 4, games: 2 },
          ];
        }
        return [];
      },
      getUserStats: async (userId, chKey) => {
        if (userId === 'u1') {
          if (chKey === group1Key) {
            return [{ gameId: 'guess', wins: 2, losses: 1, draws: 0, totalScore: 10, games: 3 }];
          }
          if (chKey === group2Key) {
            return [{ gameId: 'guess', wins: 1, losses: 0, draws: 0, totalScore: 5, games: 1 }];
          }
          if (!chKey) {
            return [{ gameId: 'guess', wins: 3, losses: 1, draws: 0, totalScore: 15, games: 4 }];
          }
        }
        if (userId === 'u2' && (!chKey || chKey === group2Key)) {
          return [{ gameId: 'guess', wins: 1, losses: 1, draws: 0, totalScore: 4, games: 2 }];
        }
        return [];
      },
    });
    const tracker = createGameHubScopeTracker();
    tracker.recordTarget(group1Target, { id: 'u1', name: 'Alice' });
    tracker.recordTarget(group2Target, { id: 'u2', name: 'Bob' });

    const rpc = createGameHubConsoleRpc();
    const statusMethod = rpc.methods.get('status');
    expect(statusMethod).toBeDefined();
    expect(statusMethod?.page).toBe('index');
    expect(statusMethod?.requiredPermissions).toContain('game-hub:read');

    const call = {
      signal: new AbortController().signal,
      runtime: {
        owner: 'root/game-hub' as never,
        generation: 1,
        operator: true,
        project: (feature: unknown) => (feature === gameFeatureId ? games : undefined),
        use: (token: unknown) => {
          if (token === gameIndexToken) return games;
          if (token === gameHubScopeStore) return tracker;
          return undefined;
        },
      } as never,
    };

    const snapshot = await statusMethod?.handler({}, call) as Record<string, unknown>;
    expect(leaderboardCalls).not.toContain('');
    expect(leaderboardCalls).toContain(group1Key);
    expect(leaderboardCalls).toContain(group2Key);

    expect(snapshot).toEqual({
      gameCount: 1,
      playerCount: 2,
      topPlayer: { userName: 'Alice', gameName: '猜数字', totalScore: 15 },
      games: [
        {
          id: 'guess',
          name: '猜数字',
          icon: '🔢',
          aliases: 'guess',
          minPlayers: 1,
          maxPlayers: 1,
          description: '1~100 七步猜中神秘数',
          startCommand: 'guess 开始',
        },
      ],
      leaderboardCount: 2,
      leaderboard: [
        {
          id: 'guess:u1:1',
          rank: 1,
          gameId: 'guess',
          gameName: '猜数字',
          userId: 'u1',
          userName: 'Alice',
          wins: 3,
          games: 4,
          winRate: 75,
          totalScore: 15,
        },
        {
          id: 'guess:u2:2',
          rank: 2,
          gameId: 'guess',
          gameName: '猜数字',
          userId: 'u2',
          userName: 'Bob',
          wins: 1,
          games: 2,
          winRate: 50,
          totalScore: 4,
        },
      ],
      userStatsCount: 2,
      userStats: [
        {
          id: 'u1:guess',
          userId: 'u1',
          userName: 'Alice',
          gameId: 'guess',
          gameName: '猜数字',
          wins: 3,
          losses: 1,
          draws: 0,
          games: 4,
          winRate: 75,
          totalScore: 15,
        },
        {
          id: 'u2:guess',
          userId: 'u2',
          userName: 'Bob',
          gameId: 'guess',
          gameName: '猜数字',
          wins: 1,
          losses: 1,
          draws: 0,
          games: 2,
          winRate: 50,
          totalScore: 4,
        },
      ],
    });

    // Scoped status query by explicit conversation only queries that channel.
    const scopedSnapshot = await statusMethod?.handler(
      { conversation: JSON.stringify(group1Target) },
      call,
    ) as Record<string, unknown>;
    expect(scopedSnapshot).toMatchObject({
      leaderboardCount: 1,
      leaderboard: [{ userId: 'u1', wins: 2, games: 3, totalScore: 10 }],
      userStatsCount: 1,
      userStats: [{ userId: 'u1', wins: 2, games: 3, totalScore: 10 }],
    });

    // Cross-channel fallback via knownPlayers works even when no channelKey was tracked yet.
    const playerOnlyRpc = createGameHubConsoleRpc(games, {
      knownPlayers: () => [{ userId: 'u1', userName: 'Alice' }],
    });
    const playerOnlyCall = {
      signal: new AbortController().signal,
      runtime: {
        owner: 'root/game-hub' as never,
        generation: 1,
        operator: true,
        project: (feature: unknown) => (feature === gameFeatureId ? games : undefined),
        use: (token: unknown) => (token === gameIndexToken ? games : undefined),
      } as never,
    };
    const playerOnlyStatus = playerOnlyRpc.methods.get('status');
    const playerOnlySnapshot = await playerOnlyStatus?.handler({}, playerOnlyCall) as Record<string, unknown>;
    expect(playerOnlySnapshot).toMatchObject({
      leaderboardCount: 1,
      leaderboard: [{ userId: 'u1', wins: 3, games: 4, totalScore: 15 }],
      userStatsCount: 1,
    });

    const statsMethod = rpc.methods.get('query-stats');
    expect(statsMethod).toBeDefined();
    const statsRes = await statsMethod?.handler({ userId: 'u1' }, call) as Record<string, unknown>;
    expect(statsRes).toMatchObject({
      ok: true,
      userId: 'u1',
      totalGames: 4,
      totalWins: 3,
      totalScore: 15,
      winRate: '75%',
    });

    const boardMethod = rpc.methods.get('query-leaderboard');
    expect(boardMethod).toBeDefined();
    const boardRes = await boardMethod?.handler(
      {
        conversation: JSON.stringify(group1Target),
      },
      call,
    ) as Record<string, unknown>;
    expect(boardRes).toMatchObject({
      ok: true,
      totalEntries: 1,
    });
  });

  it('defines declarative Console page metadata and component with stats and leaderboard tabs', () => {
    expect(pageMeta).toMatchObject({
      title: '游戏大厅',
      titleI18n: { en: 'Game Hub' },
      icon: 'Gamepad2',
      order: 57,
      requiredPermissions: ['game-hub:read'],
    });
    expect(typeof pageComponent).toBe('function');
    const bp = (pageComponent as unknown as {
      spec: {
        actions?: readonly { name: string; modal?: boolean }[];
        sections?: readonly { id?: string }[];
      };
    }).spec;
    expect(bp.actions?.map(a => a.name)).toEqual(['query-stats', 'query-leaderboard']);
    expect(bp.actions?.every(a => a.modal)).toBe(true);
    expect(bp.sections?.map(s => s.id)).toEqual(['games', 'leaderboard', 'userStats']);

    type Render = (value: unknown, row: Record<string, unknown>, ctx: { locale: string }) => unknown;
    const full = (pageComponent as unknown as {
      spec: {
        stats: readonly { key: string; value: unknown }[];
        sections: readonly { id: string; emptyAction?: string; columns: readonly { key: string; render?: Render }[] }[];
      };
    }).spec;
    const gameColumns = full.sections[0]!.columns;
    const players = gameColumns.find(c => c.key === 'minPlayers')!.render!;
    expect(players(1, { minPlayers: 1, maxPlayers: 1 }, { locale: 'zh-CN' })).toBe('1 人');
    expect(players(2, { minPlayers: 2, maxPlayers: 4 }, { locale: 'en' })).toBe('2–4');
    const name = gameColumns.find(c => c.key === 'name')!.render!;
    expect(name('猜数字', { name: '猜数字', icon: '🔢' }, { locale: 'zh-CN' })).toBe('🔢 猜数字');
    const record = full.sections[2]!.columns.find(c => c.key === 'wins')!.render!;
    expect(record(3, { wins: 3, losses: 1, draws: 0 }, { locale: 'zh-CN' })).toBe('3 / 1 / 0');
    expect(full.sections.map(s => s.emptyAction)).toEqual([undefined, 'query-leaderboard', 'query-stats']);
    const top = full.stats.find(s => s.key === 'topPlayer')!.value as (data: unknown, ctx: { locale: string }) => unknown;
    expect(top({ topPlayer: null }, { locale: 'zh-CN' })).toBe('还没有人上榜');
    expect(top({ topPlayer: null }, { locale: 'en' })).toBe('Nobody yet');
    expect(players(1, { minPlayers: 1, maxPlayers: 1 }, { locale: 'en' })).toBe('1');
    expect(name('Guess', { name: 'Guess', icon: '' }, { locale: 'en' })).toBe('Guess');
    expect(top({ topPlayer: { userName: 'Alice', gameName: '猜数字', totalScore: 15 } }, { locale: 'zh-CN' })).toBe('Alice');
  });
});

describe('game hub console player counts', () => {
  it('leaves out players with no games and counts the rest once', async () => {
    const game = { id: 'guess', title: '猜数字', icon: '🔢', description: 'd', commandPath: 'guess', aliases: [] };
    const stats: Record<string, { gameId: string; wins: number; losses: number; draws: number; games: number; totalScore: number }[]> = {
      u1: [{ gameId: 'guess', wins: 2, losses: 1, draws: 0, games: 3, totalScore: 9 }],
      ghost: [{ gameId: 'guess', wins: 0, losses: 0, draws: 0, games: 0, totalScore: 0 }],
    };
    const index = {
      list: () => [game],
      get: (id: string) => (id === 'guess' ? game : undefined),
      getLeaderboard: async () => [],
      getUserStats: async (userId: string) => stats[userId] ?? [],
      formatCommand: () => undefined,
    };
    const rpc = createGameHubConsoleRpc(index as never, {
      knownPlayers: () => [{ userId: 'u1', userName: 'Alice' }, { userId: 'ghost', userName: 'Ghost' }],
    });
    const call = { signal: new AbortController().signal, runtime: { owner: 'root/game-hub', generation: 1, operator: true } as never };
    const snapshot = await rpc.methods.get('status')?.handler({}, call) as Record<string, unknown>;
    expect(snapshot).toMatchObject({
      playerCount: 1,
      topPlayer: { userName: 'Alice', gameName: '猜数字', totalScore: 9 },
      userStatsCount: 1,
      userStats: [{ userId: 'u1' }],
    });
  });
});

function smokeGameMessage() { return { conversation: { endpoint: { adapter: 'synthetic', id: 'canonical-test' }, kind: 'private' as const, id: 'alice' }, sender: { id: 'alice', name: 'Alice' } }; }
