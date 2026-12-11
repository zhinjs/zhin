import {
  definePluginConsoleRpc,
  PluginConsoleRpcError,
  type PluginConsoleRpc,
  type PluginConsoleRpcCall,
  type PluginConsoleRpcInput,
  type PluginConsoleRpcJson,
} from 'zhin.js';
import {
  lotteryEnabledGames,
  lotteryKl8,
  resolveLotteryConfig,
} from './config.js';
import { createInMemoryLotteryDb } from './memory-db.js';
import {
  DRAWS_TABLE,
  REPORTS_TABLE,
  fetchGameDraws,
  loadDraws,
  parseStoredJson,
  syncGame,
  type LotteryDb,
} from './db.js';
import { getGameMeta, parseGameId } from './games/registry.js';
import { loadAccuracySnapshot, loadGameWeights, cancelTodayPendingPredictions } from './evaluate/tracker.js';
import { runLotteryPipeline } from './pipeline.js';
import { lotteryRuntimeToken, type LotteryRuntime } from './runtime-state.js';
import type {
  AccuracySnapshot,
  DailyReport,
  DrawNumbers,
  GameId,
  ScoreWeights,
} from './types.js';

export const LOTTERY_CONSOLE_PAGE = 'index';
export const LOTTERY_READ_PERMISSION = 'lottery:read';
export const LOTTERY_WRITE_PERMISSION = 'lottery:write';

export type LotteryConsoleDrawRow = {
  readonly gameId: GameId;
  readonly gameName: string;
  readonly issue: string;
  readonly drawTime: string;
  readonly numbers: DrawNumbers;
  readonly source: string;
};

export type LotteryConsoleGameStats = {
  readonly gameId: GameId;
  readonly name: string;
  readonly source: string;
  readonly totalDraws: number;
  readonly latestIssue: string;
  readonly latestDrawTime: string;
  readonly evalCount: number;
  readonly avgHitRate: number;
  readonly recent5: string;
  readonly weights: ScoreWeights;
};

export type LotteryConsoleReportPick = {
  readonly gameId: GameId;
  readonly label: string;
  readonly numbers: DrawNumbers;
  readonly weights: ScoreWeights;
  readonly statsDetail: string;
  readonly hot: readonly string[];
  readonly cold: readonly string[];
  readonly accuracy?: AccuracySnapshot;
  readonly kl8Groups?: ReadonlyArray<{
    readonly index: number;
    readonly strategy: string;
    readonly label: string;
    readonly numbers: readonly number[];
  }>;
};

export type LotteryConsoleReportSummary = {
  readonly date: string;
  readonly createdAt: string;
  readonly aiExplanation: string;
  readonly accuracyOverview: string;
  readonly backtestOverview: string;
  readonly disclaimer: string;
  readonly picks: readonly LotteryConsoleReportPick[];
};

export type LotteryConsoleStatus = {
  readonly enabledGames: readonly GameId[];
  readonly enabledGamesCount: number;
  readonly pickCount: number;
  readonly historyLimit: number;
  readonly scheduleEnabled: boolean;
  readonly scheduleCron: string;
  readonly backtestEnabled: boolean;
  readonly backtestWindow: number;
  readonly totalDrawsCount: number;
  readonly totalEvalCount: number;
  readonly drawsByGame: Readonly<Record<string, readonly LotteryConsoleDrawRow[]>>;
  readonly gameStats: readonly LotteryConsoleGameStats[];
  readonly reports: readonly LotteryConsoleReportSummary[];
  readonly todayReport: LotteryConsoleReportSummary | null;
};

export type LotteryConsoleSyncResult = {
  readonly syncedAt: string;
  readonly totalInserted: number;
  readonly results: ReadonlyArray<{
    readonly gameId: GameId;
    readonly gameName: string;
    readonly ok: boolean;
    readonly insertedCount: number;
    readonly error?: string;
  }>;
  readonly status: LotteryConsoleStatus;
};

export type LotteryConsoleGenerateResult = {
  readonly generatedAt: string;
  readonly ok: boolean;
  readonly message: string;
  readonly sync: string;
  readonly review: string;
  readonly recommend: string;
  readonly reportText: string;
  readonly status: LotteryConsoleStatus;
};

export interface LotteryConsoleRpcOptions {
  readonly fetchDraws?: typeof fetchGameDraws;
}

type RuntimeWithTokenUse = {
  use?: <T>(token: unknown) => T | undefined;
};

function resolveLotteryRuntime(call: PluginConsoleRpcCall, fallback?: LotteryRuntime): LotteryRuntime {
  const runtime = call.runtime as RuntimeWithTokenUse | undefined;
  if (typeof runtime?.use === 'function') {
    const provided = runtime.use<LotteryRuntime>(lotteryRuntimeToken);
    if (provided) return provided;
  }
  if (fallback) return fallback;
  const config = resolveLotteryConfig({});
  return {
    locale: 'zh-CN',
    db: createInMemoryLotteryDb(),
    config,
    enabledGames: lotteryEnabledGames(config),
    outbound: null,
  };
}

function summarizeReport(
  row: {
    readonly date: string;
    readonly report_json?: string | DailyReport;
    readonly ai_explanation?: string;
    readonly created_at?: string;
  },
): LotteryConsoleReportSummary | null {
  const parsed = parseStoredJson<DailyReport | null>(row.report_json, null);
  if (!parsed || (!parsed.picks?.length && !parsed.body?.trim())) return null;
  return {
    date: parsed.date || String(row.date),
    createdAt: String(row.created_at ?? ''),
    aiExplanation: String(row.ai_explanation ?? ''),
    accuracyOverview: parsed.accuracyOverview ?? '',
    backtestOverview: parsed.backtestOverview ?? '',
    disclaimer: parsed.disclaimer ?? '',
    picks: (parsed.picks ?? []).map(pick => ({
      gameId: pick.gameId,
      label: pick.label || getGameMeta(pick.gameId).name,
      numbers: pick.numbers ?? {},
      weights: pick.weights,
      statsDetail: pick.stats?.detail ?? '',
      hot: pick.stats?.hot ?? [],
      cold: pick.stats?.cold ?? [],
      ...(pick.stats?.accuracy ? { accuracy: pick.stats.accuracy } : {}),
      ...(pick.kl8Groups?.length
        ? {
            kl8Groups: pick.kl8Groups.map(group => ({
              index: group.index,
              strategy: group.strategy,
              label: group.label,
              numbers: [...group.numbers],
            })),
          }
        : {}),
    })),
  };
}

async function loadRecentReports(db: LotteryDb, limit = 7): Promise<LotteryConsoleReportSummary[]> {
  const model = db.models.get(REPORTS_TABLE);
  if (!model) return [];
  const rows = (await model.select().where({})) as Array<{
    date: string;
    report_json?: string | DailyReport;
    ai_explanation?: string;
    created_at?: string;
  }>;
  const sorted = [...rows].sort((a, b) => {
    const byDate = String(b.date ?? '').localeCompare(String(a.date ?? ''));
    if (byDate !== 0) return byDate;
    return String(b.created_at ?? '').localeCompare(String(a.created_at ?? ''));
  });
  const summaries: LotteryConsoleReportSummary[] = [];
  const seenDates = new Set<string>();
  for (const row of sorted) {
    const summary = summarizeReport(row);
    if (!summary || seenDates.has(summary.date)) continue;
    seenDates.add(summary.date);
    summaries.push(summary);
    if (summaries.length >= limit) break;
  }
  return summaries;
}

export async function buildLotteryConsoleStatus(runtime: LotteryRuntime): Promise<LotteryConsoleStatus> {
  const { config, db, enabledGames } = runtime;
  const drawsModel = db.models.get(DRAWS_TABLE);
  const drawsByGame: Record<string, LotteryConsoleDrawRow[]> = {};
  const gameStats: LotteryConsoleGameStats[] = [];
  let totalDrawsCount = 0;
  let totalEvalCount = 0;

  for (const gameId of enabledGames) {
    const meta = getGameMeta(gameId);
    const allGameRows = drawsModel
      ? ((await drawsModel.select().where({ game_id: gameId })) as Array<{ issue: string }>)
      : [];
    const totalDraws = allGameRows.length;
    totalDrawsCount += totalDraws;

    const recentDraws = await loadDraws(db, gameId, 15);
    drawsByGame[gameId] = recentDraws.map(draw => ({
      gameId: draw.gameId,
      gameName: meta.name,
      issue: draw.issue,
      drawTime: draw.drawTime,
      numbers: draw.numbers,
      source: draw.source,
    }));

    const accuracy = await loadAccuracySnapshot(db, gameId);
    const weights = await loadGameWeights(db, gameId);
    const evalCount = accuracy?.evalCount ?? 0;
    totalEvalCount += evalCount;

    gameStats.push({
      gameId,
      name: meta.name,
      source: meta.source,
      totalDraws,
      latestIssue: recentDraws[0]?.issue ?? '',
      latestDrawTime: recentDraws[0]?.drawTime ?? '',
      evalCount,
      avgHitRate: accuracy?.avgHitRate ?? 0,
      recent5: accuracy?.recent5 ?? '',
      weights,
    });
  }

  const reports = await loadRecentReports(db, 7);

  return {
    enabledGames: [...enabledGames],
    enabledGamesCount: enabledGames.length,
    pickCount: config.pickCount,
    historyLimit: config.historyLimit,
    scheduleEnabled: Boolean(config.scheduleEnabled),
    scheduleCron: config.scheduleCron || '0 0 18 * * *',
    backtestEnabled: Boolean(config.backtestEnabled),
    backtestWindow: config.backtestWindow,
    totalDrawsCount,
    totalEvalCount,
    drawsByGame,
    gameStats,
    reports,
    todayReport: reports[0] ?? null,
  };
}

function resolveTargetGames(input: PluginConsoleRpcInput, enabledGames: readonly GameId[]): GameId[] {
  const rawGame = typeof input.gameId === 'string' ? input.gameId.trim() : '';
  if (!rawGame || rawGame === 'all') return [...enabledGames];
  const parsed = parseGameId(rawGame);
  if (!parsed) {
    throw new PluginConsoleRpcError('invalid_input', `不支持的彩种: ${rawGame}`);
  }
  return [parsed];
}

export function createLotteryConsoleRpc(
  defaultRuntime?: LotteryRuntime,
  options: LotteryConsoleRpcOptions = {},
): PluginConsoleRpc {
  const fetchDraws = options.fetchDraws ?? fetchGameDraws;

  return definePluginConsoleRpc({
    permissions: [
      { id: LOTTERY_WRITE_PERMISSION, level: 'operate', description: '同步开奖记录与生成每日彩票推荐' },
    ],
    status: {
      page: LOTTERY_CONSOLE_PAGE,
      requiredPermissions: [LOTTERY_READ_PERMISSION],
      async handler(_input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): Promise<PluginConsoleRpcJson> {
        const runtime = resolveLotteryRuntime(call, defaultRuntime);
        return (await buildLotteryConsoleStatus(runtime)) as unknown as PluginConsoleRpcJson;
      },
    },
    actions: {
      sync: {
        page: LOTTERY_CONSOLE_PAGE,
        requiredPermissions: [LOTTERY_WRITE_PERMISSION],
        async handler(input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): Promise<PluginConsoleRpcJson> {
          const runtime = resolveLotteryRuntime(call, defaultRuntime);
          const targets = resolveTargetGames(input, runtime.enabledGames);
          const results: Array<{
            readonly gameId: GameId;
            readonly gameName: string;
            readonly ok: boolean;
            readonly insertedCount: number;
            readonly error?: string;
          }> = [];
          let totalInserted = 0;

          for (const gameId of targets) {
            const meta = getGameMeta(gameId);
            try {
              const { count } = await syncGame(runtime.db, gameId, runtime.config.historyLimit, fetchDraws);
              totalInserted += count;
              results.push({
                gameId,
                gameName: meta.name,
                ok: true,
                insertedCount: count,
              });
            } catch (caught) {
              results.push({
                gameId,
                gameName: meta.name,
                ok: false,
                insertedCount: 0,
                error: caught instanceof Error ? caught.message : String(caught),
              });
            }
          }

          const payload: LotteryConsoleSyncResult = {
            syncedAt: new Date().toISOString(),
            totalInserted,
            results,
            status: await buildLotteryConsoleStatus(runtime),
          };
          return payload as unknown as PluginConsoleRpcJson;
        },
      },
      generate: {
        page: LOTTERY_CONSOLE_PAGE,
        requiredPermissions: [LOTTERY_WRITE_PERMISSION],
        async handler(input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): Promise<PluginConsoleRpcJson> {
          const runtime = resolveLotteryRuntime(call, defaultRuntime);
          const targets = resolveTargetGames(input, runtime.enabledGames);
          const forceRegenerate = input.forceRegenerate === true;

          if (forceRegenerate) {
            for (const gameId of targets) {
              await cancelTodayPendingPredictions(runtime.db, gameId);
            }
          }

          const pipeline = await runLotteryPipeline(
            {
              locale: runtime.locale,
              db: runtime.db,
              enabledGames: () => targets,
              historyLimit: runtime.config.historyLimit,
              pickCount: runtime.config.pickCount,
              kl8: lotteryKl8(runtime.config),
              backtest: {
                enabled: runtime.config.backtestEnabled,
                window: runtime.config.backtestWindow,
                randomTrials: runtime.config.backtestRandomTrials,
                minHistory: runtime.config.backtestMinHistory,
                adaptive: runtime.config.backtestAdaptive,
              },
              weightPersist: runtime.config.weightPersistEnabled,
              weightHoldoutFallback: runtime.config.weightHoldoutFallback,
              outbound: null,
            },
            {
              gameId: targets.length === 1 ? targets[0] : undefined,
              push: false,
            },
          );

          const status = await buildLotteryConsoleStatus(runtime);
          const ok = Boolean(pipeline.reportText.trim()) || status.todayReport !== null;
          const payload: LotteryConsoleGenerateResult = {
            generatedAt: new Date().toISOString(),
            ok,
            message: ok ? '今日推荐与回测报告已更新' : '暂无足够开奖数据，请先同步开奖记录',
            sync: pipeline.sync,
            review: pipeline.review,
            recommend: pipeline.recommend,
            reportText: pipeline.reportText,
            status,
          };
          return payload as unknown as PluginConsoleRpcJson;
        },
      },
    },
  });
}
