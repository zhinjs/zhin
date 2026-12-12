import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Database,
  Dices,
  History,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Ticket,
} from 'lucide-react';
import { definePage } from '@zhin.js/console-contract';
import {
  pluginRpc,
  resolveSyncPluginId,
  useLocale,
  usePluginData,
} from '@zhin.js/client';
import {
  Badge,
  Banner,
  BotRailItem,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CodeText,
  ContentStack,
  Disclosure,
  EmptyState,
  ErrorAlert,
  Grid,
  KeyValueList,
  LoadingBlock,
  MasterDetailWorkbench,
  ProgressMeter,
  RefreshControl,
  Segmented,
  Separator,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tile,
  WorkbenchHero,
  usePageChrome,
  useToast,
  type KeyValueItem,
  type WorkbenchHeroMetric,
  type WorkbenchHeroStatus,
} from '@zhin.js/console-ui';
import type {
  LotteryConsoleDrawRow,
  LotteryConsoleGenerateResult,
  LotteryConsoleStatus,
  LotteryConsoleSyncResult,
} from '../../src/console.js';
import type { DrawNumbers, GameId } from '../../src/types.js';
import { lotteryWorkbenchStyles } from './styles.js';

export const meta = definePage({
  title: '彩票分析',
  titleI18n: { en: 'Lottery Analysis' },
  icon: 'Ticket',
  order: 57,
  requiredPermissions: ['lottery:read'],
  keywords: {
    'zh-CN': ['彩票', '双色球', '大乐透', '快乐8', '开奖', '推荐', '回测'],
    en: ['lottery', 'ssq', 'dlt', 'kl8', 'draws', 'recommendation', 'backtest'],
  },
});

type BallTone = 'red' | 'blue' | 'brand';
type SimStrategy = 'weighted' | 'random' | 'hot';

interface GameRuleMeta {
  readonly zhName: string;
  readonly enName: string;
  readonly source: 'fucai' | 'ticai';
  readonly zhFormat: string;
  readonly enFormat: string;
  readonly zhSchedule: string;
  readonly enSchedule: string;
}

const GAME_RULES: Readonly<Record<string, GameRuleMeta>> = {
  ssq: {
    zhName: '双色球',
    enName: 'Union Lotto (SSQ)',
    source: 'fucai',
    zhFormat: '红球 01–33 选 6 枚 + 蓝球 01–16 选 1 枚',
    enFormat: '6 Red (01–33) + 1 Blue (01–16)',
    zhSchedule: '每周二、四、日 21:15 开奖',
    enSchedule: 'Tue / Thu / Sun 21:15',
  },
  dlt: {
    zhName: '超级大乐透',
    enName: 'Super Lotto (DLT)',
    source: 'ticai',
    zhFormat: '前区 01–35 选 5 枚 + 后区 01–12 选 2 枚',
    enFormat: '5 Front (01–35) + 2 Back (01–12)',
    zhSchedule: '每周一、三、六 21:25 开奖',
    enSchedule: 'Mon / Wed / Sat 21:25',
  },
  kl8: {
    zhName: '快乐8',
    enName: 'Keno 8 (KL8)',
    source: 'fucai',
    zhFormat: '01–80 开出 20 枚基准号，支持多策略组合选号',
    enFormat: '20 drawn from 01–80; multi-strategy pick',
    zhSchedule: '每日 21:30 开奖',
    enSchedule: 'Daily 21:30',
  },
  fc3d: {
    zhName: '福彩3D',
    enName: 'Fucai 3D',
    source: 'fucai',
    zhFormat: '百位 / 十位 / 个位各 0–9 独立选号',
    enFormat: '3 positional digits (0–9 each)',
    zhSchedule: '每日 21:15 开奖',
    enSchedule: 'Daily 21:15',
  },
  pl3: {
    zhName: '排列3',
    enName: 'Pick 3 (PL3)',
    source: 'ticai',
    zhFormat: '百位 / 十位 / 个位各 0–9 独立选号',
    enFormat: '3 positional digits (0–9 each)',
    zhSchedule: '每日 21:25 开奖',
    enSchedule: 'Daily 21:25',
  },
  pl5: {
    zhName: '排列5',
    enName: 'Pick 5 (PL5)',
    source: 'ticai',
    zhFormat: '万位 / 千位 / 百位 / 十位 / 个位各 0–9 选号',
    enFormat: '5 positional digits (0–9 each)',
    zhSchedule: '每日 21:25 开奖',
    enSchedule: 'Daily 21:25',
  },
};

function padBall(num: number, padTwo: boolean): string {
  return padTwo ? String(num).padStart(2, '0') : String(num);
}

function BallPill({ value, tone, padTwo }: { readonly value: number; readonly tone: BallTone; readonly padTwo: boolean }) {
  return (
    <span className="zhin-lot-ball rounded-full" data-ball={tone}>
      {padBall(value, padTwo)}
    </span>
  );
}

function LotteryBallGroup({ numbers }: { readonly numbers?: DrawNumbers | null }) {
  const groups: Array<{ readonly key: string; readonly list: readonly number[]; readonly tone: BallTone; readonly padTwo: boolean }> = [];
  if (Array.isArray(numbers?.red) && numbers.red.length) groups.push({ key: 'red', list: numbers.red, tone: 'red', padTwo: true });
  if (Array.isArray(numbers?.blue) && numbers.blue.length) groups.push({ key: 'blue', list: numbers.blue, tone: 'blue', padTwo: true });
  if (Array.isArray(numbers?.front) && numbers.front.length) groups.push({ key: 'front', list: numbers.front, tone: 'red', padTwo: true });
  if (Array.isArray(numbers?.back) && numbers.back.length) groups.push({ key: 'back', list: numbers.back, tone: 'blue', padTwo: true });
  if (Array.isArray(numbers?.main) && numbers.main.length) groups.push({ key: 'main', list: numbers.main, tone: 'brand', padTwo: true });
  if (Array.isArray(numbers?.digits) && numbers.digits.length) groups.push({ key: 'digits', list: numbers.digits, tone: 'brand', padTwo: false });

  if (!groups.length) {
    return <span className="zhin-lot-muted">-</span>;
  }

  return (
    <div className="zhin-lot-balls">
      {groups.map((group) =>
        group.list.map((value, idx) => (
          <BallPill key={`${group.key}-${idx}-${value}`} value={value} tone={group.tone} padTwo={group.padTwo} />
        )),
      )}
    </div>
  );
}

function sampleUnique(
  min: number,
  max: number,
  count: number,
  weightsMap?: ReadonlyMap<number, number>,
): number[] {
  const pool: Array<{ num: number; weight: number }> = [];
  for (let n = min; n <= max; n += 1) {
    const w = weightsMap?.get(n) ?? 1;
    pool.push({ num: n, weight: Math.max(0.1, w) });
  }
  const picked: number[] = [];
  while (picked.length < count && pool.length > 0) {
    const totalWeight = pool.reduce((sum, item) => sum + item.weight, 0);
    let cursor = Math.random() * totalWeight;
    let chosenIdx = pool.length - 1;
    for (let i = 0; i < pool.length; i += 1) {
      cursor -= pool[i]!.weight;
      if (cursor <= 0) {
        chosenIdx = i;
        break;
      }
    }
    picked.push(pool[chosenIdx]!.num);
    pool.splice(chosenIdx, 1);
  }
  return picked.sort((a, b) => a - b);
}

function buildFrequencyWeightMap(
  draws: readonly LotteryConsoleDrawRow[],
  extract: (numbers: DrawNumbers) => readonly number[] | undefined,
  strategy: SimStrategy,
): Map<number, number> {
  const map = new Map<number, number>();
  if (strategy === 'random' || draws.length === 0) return map;
  const counts = new Map<number, number>();
  for (const draw of draws) {
    const nums = extract(draw.numbers);
    if (!Array.isArray(nums)) continue;
    for (const num of nums) {
      counts.set(num, (counts.get(num) ?? 0) + 1);
    }
  }
  for (const [num, count] of counts) {
    map.set(num, strategy === 'hot' ? 1 + count * 1.5 : 1 + count * 0.6);
  }
  return map;
}

function simulateTicket(
  gameId: string,
  pickCount: number,
  draws: readonly LotteryConsoleDrawRow[],
  strategy: SimStrategy,
): DrawNumbers {
  switch (gameId) {
    case 'ssq':
      return {
        red: sampleUnique(1, 33, 6, buildFrequencyWeightMap(draws, (n) => n.red, strategy)),
        blue: sampleUnique(1, 16, 1, buildFrequencyWeightMap(draws, (n) => n.blue, strategy)),
      };
    case 'dlt':
      return {
        front: sampleUnique(1, 35, 5, buildFrequencyWeightMap(draws, (n) => n.front, strategy)),
        back: sampleUnique(1, 12, 2, buildFrequencyWeightMap(draws, (n) => n.back, strategy)),
      };
    case 'kl8':
      return {
        main: sampleUnique(
          1,
          80,
          Math.max(1, Math.min(10, pickCount || 5)),
          buildFrequencyWeightMap(draws, (n) => n.main, strategy),
        ),
      };
    case 'pl5':
      return {
        digits: Array.from({ length: 5 }, () => Math.floor(Math.random() * 10)),
      };
    case 'fc3d':
    case 'pl3':
    default:
      return {
        digits: Array.from({ length: 3 }, () => Math.floor(Math.random() * 10)),
      };
  }
}

export interface LotteryWorkbenchProps {
  readonly initialData?: Partial<LotteryConsoleStatus> | null;
  readonly locale?: 'zh-CN' | 'en';
}

export default function LotteryWorkbench({ initialData, locale: localeOverride }: LotteryWorkbenchProps = {}) {
  const { locale: detectedLocale } = useLocale();
  const locale = localeOverride ?? detectedLocale;
  const isZh = locale === 'zh-CN';
  const { toast } = useToast();

  const [pollMs, setPollMs] = useState(0);
  const [selectedGame, setSelectedGame] = useState<string>('');
  const [syncing, setSyncing] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [actionError, setActionError] = useState<Error | null>(null);

  const [simStrategy, setSimStrategy] = useState<SimStrategy>('weighted');
  const [simCount, setSimCount] = useState<'1' | '3' | '5'>('3');
  const [simTicketsByGame, setSimTicketsByGame] = useState<Record<string, readonly DrawNumbers[]>>({});

  const resolvedId = resolveSyncPluginId();
  const pluginId = resolvedId === 'unknown' ? 'lottery' : resolvedId;

  const { state, data: queriedData, error, lastSuccessAt, refreshing, refresh, mutate } = usePluginData<LotteryConsoleStatus>(
    'status',
    undefined,
    { pollMs },
  );
  const data = queriedData ?? initialData;

  const gameIds = useMemo(
    () => (Array.isArray(data?.enabledGames) ? data.enabledGames : []),
    [data?.enabledGames],
  );
  const activeGame: string = (selectedGame && gameIds.includes(selectedGame as GameId)
    ? selectedGame
    : gameIds[0]) ?? 'ssq';

  useEffect(() => {
    if (!selectedGame && gameIds.length > 0) {
      setSelectedGame(gameIds[0]!);
    }
  }, [selectedGame, gameIds]);

  const handleSync = useCallback(async (gameId?: string) => {
    setSyncing(true);
    setActionError(null);
    try {
      const res = await pluginRpc<LotteryConsoleSyncResult>(pluginId, 'sync', gameId ? { gameId } : {});
      mutate(res.status);
      toast(
        isZh
          ? `同步完成，新增 ${res.totalInserted} 期开奖`
          : `Sync finished (${res.totalInserted} new draws)`,
      );
    } catch (caught) {
      setActionError(caught instanceof Error ? caught : new Error(String(caught)));
    } finally {
      setSyncing(false);
    }
  }, [pluginId, mutate, toast, isZh]);

  const handleGenerate = useCallback(async (forceRegenerate = true) => {
    setGenerating(true);
    setActionError(null);
    try {
      const res = await pluginRpc<LotteryConsoleGenerateResult>(pluginId, 'generate', { forceRegenerate });
      mutate(res.status);
      toast(res.message);
    } catch (caught) {
      setActionError(caught instanceof Error ? caught : new Error(String(caught)));
    } finally {
      setGenerating(false);
    }
  }, [pluginId, mutate, toast]);

  const refreshProps = useMemo(
    () => ({
      onRefresh: refresh,
      updatedAt: lastSuccessAt,
      refreshing: refreshing || syncing || generating,
      intervalMs: pollMs,
      onIntervalChange: setPollMs,
    }),
    [refresh, lastSuccessAt, refreshing, syncing, generating, pollMs],
  );

  const hasShell = usePageChrome({
    title: isZh ? '彩票分析' : 'Lottery Analysis',
    refresh: refreshProps,
  });

  if (state === 'loading' && !data) {
    return <LoadingBlock label={isZh ? '正在读取彩票数据与模型权重...' : 'Loading lottery history and model stats...'} />;
  }

  if (!data) {
    const activeErr = error ?? actionError;
    return (
      <ErrorAlert
        error={activeErr ? activeErr.message : (isZh ? '无法加载彩票数据' : 'Unable to load lottery data')}
        onRetry={() => void refresh()}
      />
    );
  }

  const gameStats = Array.isArray(data.gameStats) ? data.gameStats : [];
  const evaluatedGames = gameStats.filter(item => item.evalCount > 0);
  const avgRatePct = evaluatedGames.length > 0
    ? `${((evaluatedGames.reduce((acc, g) => acc + (g.avgHitRate ?? 0), 0) / evaluatedGames.length) * 100).toFixed(1)}%`
    : '--';
  const currentStats = gameStats.find(item => item.gameId === activeGame) ?? gameStats[0];
  const drawsForGame = data.drawsByGame?.[activeGame];
  const currentDraws = Array.isArray(drawsForGame) ? drawsForGame : [];
  const latestDraw = currentDraws[0];
  const todayPicks = Array.isArray(data.todayReport?.picks) ? data.todayReport.picks : [];
  const currentTodayPick = todayPicks.find(p => p.gameId === activeGame);
  const reports = Array.isArray(data.reports) ? data.reports : [];
  const pickCount = data.pickCount ?? 5;
  const historyLimit = data.historyLimit ?? 500;
  const backtestEnabled = Boolean(data.backtestEnabled);
  const backtestWindow = data.backtestWindow ?? 50;
  const scheduleEnabled = Boolean(data.scheduleEnabled);
  const scheduleCron = data.scheduleCron ?? '-';
  const enabledGamesCount = data.enabledGamesCount ?? gameIds.length;
  const totalDrawsCount = data.totalDrawsCount ?? 0;
  const totalEvalCount = data.totalEvalCount ?? 0;

  const activeRule = GAME_RULES[activeGame] ?? GAME_RULES.ssq!;
  const activeGameName = currentStats?.name ?? (isZh ? activeRule.zhName : activeRule.enName);
  const activeSimTickets = simTicketsByGame[activeGame] ?? [];

  const handleSimulatePicks = () => {
    const total = Number(simCount) || 3;
    const generated = Array.from({ length: total }, () =>
      simulateTicket(activeGame, pickCount, currentDraws, simStrategy),
    );
    setSimTicketsByGame((prev) => ({
      ...prev,
      [activeGame]: generated,
    }));
    toast(
      isZh
        ? `已为 ${activeGameName} 生成 ${total} 注模拟选号`
        : `Generated ${total} simulated ticket(s) for ${activeGameName}`,
    );
  };

  const heroStatus: WorkbenchHeroStatus = data.todayReport
    ? { label: isZh ? '今日推荐就绪' : 'Today Picks Ready', tone: 'online', pulse: true }
    : scheduleEnabled
      ? { label: isZh ? '自动调度待开奖' : 'Scheduled Mode', tone: 'warning', pulse: true }
      : { label: isZh ? '模拟分析待机' : 'Simulator Ready', tone: 'idle', pulse: false };

  const heroMetrics: WorkbenchHeroMetric[] = [
    {
      label: isZh ? '支持彩种' : 'Supported Games',
      value: enabledGamesCount,
      hint: gameStats.map(g => g.name).slice(0, 3).join(' · ') || '-',
    },
    {
      label: isZh ? '已同步开奖' : 'Synced Draws',
      value: totalDrawsCount,
      hint: currentStats?.latestIssue ? `${activeGameName} ${currentStats.latestIssue}` : (isZh ? '待同步' : 'Pending sync'),
      tone: totalDrawsCount > 0 ? 'primary' : 'default',
    },
    {
      label: isZh ? '综合评估命中率' : 'Avg Hit Rate',
      value: avgRatePct,
      hint: `${totalEvalCount} ${isZh ? '次预测评估' : 'evaluated'}`,
      tone: evaluatedGames.length > 0 ? 'success' : 'default',
    },
    {
      label: isZh ? '今日推荐 / 定时' : 'Today / Schedule',
      value: data.todayReport?.date ?? (scheduleEnabled ? (isZh ? '已启用' : 'Enabled') : (isZh ? '未启用' : 'Disabled')),
      hint: scheduleCron,
      tone: data.todayReport ? 'success' : 'default',
    },
  ];

  const ruleKvItems: KeyValueItem[] = [
    {
      key: 'source',
      label: isZh ? '官方发行方' : 'Official Source',
      value: (currentStats?.source ?? activeRule.source) === 'fucai'
        ? (isZh ? '中国福利彩票' : 'China Welfare Lottery')
        : (isZh ? '中国体育彩票' : 'China Sports Lottery'),
    },
    {
      key: 'format',
      label: isZh ? '号码结构与规则' : 'Draw Structure',
      value: isZh ? activeRule.zhFormat : activeRule.enFormat,
    },
    {
      key: 'schedule',
      label: isZh ? '官方开奖周期' : 'Draw Schedule',
      value: isZh ? activeRule.zhSchedule : activeRule.enSchedule,
    },
    {
      key: 'recent5',
      label: isZh ? '近 5 次评估表现' : 'Recent 5 Evals',
      value: `${currentStats?.evalCount ?? 0} ${isZh ? '次' : 'evals'} · ${currentStats?.recent5 || '-'}`,
    },
  ];

  const configItems: KeyValueItem[] = [
    { key: 'pickCount', label: isZh ? '默认选号基准' : 'Base Pick Count', value: `${pickCount} ${isZh ? '注/码' : 'nums'}` },
    { key: 'historyLimit', label: isZh ? '历史保留上限' : 'History Limit', value: `${historyLimit} ${isZh ? '期/彩种' : 'draws/game'}` },
    {
      key: 'backtest',
      label: isZh ? '自适应回测' : 'Backtest Guard',
      value: (
        <Badge variant={backtestEnabled ? 'info' : 'neutral'}>
          {backtestEnabled
            ? (isZh ? `开启 (窗口 ${backtestWindow} 期)` : `On (win ${backtestWindow})`)
            : (isZh ? '关闭' : 'Off')}
        </Badge>
      ),
    },
    {
      key: 'scheduleSwitch',
      label: isZh ? '定时推送开关' : 'Scheduled Push',
      value: (
        <StatusBadge status={scheduleEnabled ? 'ok' : 'neutral'}>
          {scheduleEnabled ? (isZh ? '已启用' : 'Enabled') : (isZh ? '未启用' : 'Disabled')}
        </StatusBadge>
      ),
    },
    {
      key: 'scheduleCron',
      label: isZh ? '调度 Cron 表达式' : 'Schedule Cron',
      value: <CodeText>{scheduleCron}</CodeText>,
      muted: !scheduleEnabled,
    },
  ];

  const disclaimerText =
    reports[0]?.disclaimer
    || (isZh
      ? '免责声明：本分析与模拟选号仅基于历史开奖统计生成，不构成任何投注建议，不保证中奖，请理性娱乐。'
      : 'Disclaimer: Analysis and simulated picks are for statistical reference only and do not constitute betting advice.');

  return (
    <ContentStack gap="section" className="zhin-lot-wb">
      <style>{lotteryWorkbenchStyles}</style>

      <WorkbenchHero
        tone="amber"
        icon={<Ticket />}
        title={isZh ? '彩票分析工作台' : 'Lottery Analysis Workbench'}
        subtitle={
          isZh
            ? '分彩种开奖同步、号球可视化分布、统计加权模拟选号与回测命中率追踪'
            : 'Official draw sync, ball visualization, weighted number simulator, and backtest tracking'
        }
        status={heroStatus}
        badges={(
          <>
            <Badge variant="outline">{isZh ? `${enabledGamesCount} 个启用彩种` : `${enabledGamesCount} Active Games`}</Badge>
            <Badge variant={scheduleEnabled ? 'success' : 'neutral'}>
              {scheduleEnabled ? (isZh ? '每日定时已开启' : 'Daily Schedule On') : (isZh ? '定时未启用' : 'Schedule Off')}
            </Badge>
          </>
        )}
        actions={(
          <>
            <Button
              type="button"
              variant="white"
              size="sm"
              loading={syncing}
              onClick={() => void handleSync()}
              className="console-touch"
            >
              <RefreshCw />
              {isZh ? '同步全部开奖' : 'Sync All Draws'}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              loading={generating}
              onClick={() => void handleGenerate(true)}
              className="console-touch"
            >
              <Sparkles />
              {isZh ? '生成今日推荐' : 'Generate Today Picks'}
            </Button>
          </>
        )}
        metrics={heroMetrics}
      />

      {!hasShell ? (
        <div className="zhin-lot-card-head-row">
          <RefreshControl {...refreshProps} />
        </div>
      ) : null}

      {error || actionError ? (
        <ErrorAlert
          error={(actionError ?? error)?.message ?? (isZh ? '操作异常' : 'Request failed')}
          onRetry={() => void refresh()}
        />
      ) : null}

      <MasterDetailWorkbench
        railWidth="default"
        railHeader={(
          <div className="zhin-lot-rail-head">
            <span className="zhin-lot-rail-title">{isZh ? '彩种选择器' : 'Game Selector'}</span>
            <Badge variant="neutral">{gameStats.length}</Badge>
          </div>
        )}
        rail={
          gameStats.length > 0 ? (
            <ContentStack gap="tight">
              {gameStats.map((stat) => {
                const rule = GAME_RULES[stat.gameId];
                const label = isZh ? stat.name : (rule?.enName ?? stat.name);
                return (
                  <BotRailItem
                    key={stat.gameId}
                    icon={<Ticket />}
                    title={label}
                    subtitle={
                      stat.latestIssue
                        ? `${stat.latestIssue} · ${stat.latestDrawTime || '-'}`
                        : (isZh ? '暂未同步开奖' : 'No draws synced')
                    }
                    status={{
                      tone: stat.totalDraws > 0 ? 'online' : 'idle',
                      pulse: stat.totalDraws > 0,
                      label: stat.totalDraws > 0 ? (isZh ? '已同步' : 'Synced') : (isZh ? '无数据' : 'Empty'),
                    }}
                    badge={(
                      <Badge variant={stat.source === 'fucai' ? 'info' : 'outline'}>
                        {stat.totalDraws}
                      </Badge>
                    )}
                    selected={activeGame === stat.gameId}
                    onClick={() => setSelectedGame(stat.gameId)}
                  />
                );
              })}
            </ContentStack>
          ) : (
            <EmptyState
              compact
              icon={Ticket}
              title={isZh ? '暂无彩种统计' : 'No game stats loaded'}
              description={isZh ? '点击同步按钮拉取已配置彩种开奖记录。' : 'Sync draws to populate supported games.'}
            />
          )
        }
        railFooter={(
          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={syncing}
            onClick={() => void handleSync(activeGame)}
            className="w-full console-touch"
          >
            <RefreshCw />
            {isZh ? `同步 ${activeGameName}` : `Sync ${activeGameName}`}
          </Button>
        )}
        stage={(
          <ContentStack gap="stack">
            <div className="zhin-lot-stage-head">
              <div className="zhin-lot-stage-identity">
                <Tile tone={5} size="md">
                  <Ticket />
                </Tile>
                <div>
                  <div className="zhin-lot-stage-title-row">
                    <h2 className="zhin-lot-stage-title">{activeGameName}</h2>
                    <Badge variant={activeRule.source === 'fucai' ? 'info' : 'secondary'}>
                      {activeRule.source === 'fucai' ? (isZh ? '福彩' : 'Fucai') : (isZh ? '体彩' : 'Ticai')}
                    </Badge>
                    <Badge variant="outline">{activeGame.toUpperCase()}</Badge>
                  </div>
                  <span className="zhin-lot-muted">
                    {currentStats?.latestIssue
                      ? `${isZh ? '最新期号' : 'Latest'} ${currentStats.latestIssue} · ${currentStats.latestDrawTime || '-'}`
                      : (isZh ? '等待首次开奖同步' : 'Waiting for first draw sync')}
                  </span>
                </div>
              </div>

              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={syncing}
                onClick={() => void handleSync(activeGame)}
                className="console-touch"
              >
                <RefreshCw />
                {isZh ? '刷新当前彩种' : 'Refresh Game'}
              </Button>
            </div>

            <Grid min="20rem">
              <Card>
                <CardHeader>
                  <CardTitle>{isZh ? '号码球视觉对比' : 'Draw & Pick Ball Showcase'}</CardTitle>
                  <CardDescription>
                    {isZh ? '对比最新官方开奖号码与今日统计推荐号码' : 'Compare latest official draw balls with today statistical recommendation'}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <ContentStack gap="stack">
                    <div className="zhin-lot-showcase-box">
                      <div className="zhin-lot-showcase-head">
                        <span className="zhin-lot-showcase-label">
                          {isZh ? '最新官方开奖' : 'Latest Official Draw'}
                        </span>
                        <Badge variant="neutral">
                          {latestDraw ? `${latestDraw.issue}` : (isZh ? '暂无' : 'None')}
                        </Badge>
                      </div>
                      {latestDraw ? (
                        <LotteryBallGroup numbers={latestDraw.numbers} />
                      ) : (
                        <span className="zhin-lot-muted">
                          {isZh ? '请先同步该彩种历史开奖数据' : 'Sync draws to view latest official numbers'}
                        </span>
                      )}
                    </div>

                    <div className="zhin-lot-showcase-box">
                      <div className="zhin-lot-showcase-head">
                        <span className="zhin-lot-showcase-label">
                          {isZh
                            ? `今日统计推荐 (${data.todayReport?.date ?? '-'})`
                            : `Today Statistical Pick (${data.todayReport?.date ?? '-'})`}
                        </span>
                        <Badge variant={currentTodayPick ? 'success' : 'neutral'}>
                          {currentTodayPick ? (isZh ? '已生成' : 'Generated') : (isZh ? '未生成' : 'Pending')}
                        </Badge>
                      </div>
                      {currentTodayPick ? (
                        <>
                          <LotteryBallGroup numbers={currentTodayPick.numbers} />
                          {currentTodayPick.statsDetail ? (
                            <span className="zhin-lot-muted">{currentTodayPick.statsDetail}</span>
                          ) : null}
                          {Array.isArray(currentTodayPick.kl8Groups) && currentTodayPick.kl8Groups.length ? (
                            <Disclosure
                              summary={
                                isZh
                                  ? `展开快乐8 多策略组合 (${currentTodayPick.kl8Groups.length} 组)`
                                  : `KL8 Strategy Groups (${currentTodayPick.kl8Groups.length})`
                              }
                            >
                              <ContentStack gap="tight">
                                {currentTodayPick.kl8Groups.map((group) => (
                                  <div key={group.index} className="zhin-lot-report-pick-row">
                                    <Badge variant="outline">{group.label}</Badge>
                                    <LotteryBallGroup numbers={{ main: Array.isArray(group.numbers) ? [...group.numbers] : [] }} />
                                  </div>
                                ))}
                              </ContentStack>
                            </Disclosure>
                          ) : null}
                        </>
                      ) : (
                        <span className="zhin-lot-muted">
                          {isZh ? '同步开奖数据后，点击右上角「生成今日推荐」计算今日选号' : 'Sync draws, then generate today picks'}
                        </span>
                      )}
                    </div>
                  </ContentStack>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <div className="zhin-lot-card-head-row">
                    <div className="zhin-lot-card-identity">
                      <Tile tone={1} size="sm">
                        <Dices />
                      </Tile>
                      <div>
                        <CardTitle>{isZh ? '模拟选号生成器' : 'Simulated Pick Generator'}</CardTitle>
                        <CardDescription>
                          {isZh ? '按彩种规则生成本地演示号码组合，不写入真实记录' : 'Generate local simulated tickets by game rule without mutating reports'}
                        </CardDescription>
                      </div>
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  <ContentStack gap="stack">
                    <div className="zhin-lot-sim-toolbar">
                      <Segmented
                        aria-label={isZh ? '模拟选号策略' : 'Simulation strategy'}
                        value={simStrategy}
                        onValueChange={(val) => setSimStrategy(val as SimStrategy)}
                        options={[
                          { value: 'weighted', label: isZh ? '统计加权' : 'Weighted' },
                          { value: 'random', label: isZh ? '均衡随机' : 'Uniform' },
                          { value: 'hot', label: isZh ? '热号偏置' : 'Hot Bias' },
                        ]}
                      />
                      <Segmented
                        aria-label={isZh ? '模拟注数' : 'Ticket count'}
                        value={simCount}
                        onValueChange={(val) => setSimCount(val as '1' | '3' | '5')}
                        options={[
                          { value: '1', label: isZh ? '1 注' : '1x' },
                          { value: '3', label: isZh ? '3 注' : '3x' },
                          { value: '5', label: isZh ? '5 注' : '5x' },
                        ]}
                      />
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={handleSimulatePicks}
                        className="console-touch"
                      >
                        <Dices />
                        {isZh ? '模拟选号' : 'Simulate'}
                      </Button>
                    </div>

                    {activeSimTickets.length > 0 ? (
                      <ContentStack gap="tight">
                        {activeSimTickets.map((ticket, index) => (
                          <div key={index} className="zhin-lot-sim-row">
                            <Badge variant="outline">#{index + 1}</Badge>
                            <LotteryBallGroup numbers={ticket} />
                          </div>
                        ))}
                      </ContentStack>
                    ) : (
                      <EmptyState
                        compact
                        icon={Dices}
                        title={isZh ? '点击「模拟选号」生成演示注数' : 'Click Simulate to preview tickets'}
                        description={isZh ? '支持按历史出现频次权重或纯随机策略即时生成彩球组合。' : 'Supports frequency-weighted or uniform random number generation.'}
                      />
                    )}
                  </ContentStack>
                </CardContent>
              </Card>
            </Grid>

            <Grid min="20rem">
              <Card>
                <CardHeader>
                  <div className="zhin-lot-card-identity">
                    <Tile tone={4} size="sm">
                      <BookOpen />
                    </Tile>
                    <div>
                      <CardTitle>{isZh ? '彩种规则与打分权重' : 'Game Rules & Model Weights'}</CardTitle>
                      <CardDescription>
                        {isZh ? '开奖号码池规则及当前频率 / 遗漏 / 趋势自适应权重' : 'Official pool rules and adaptive scoring weights'}
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  <ContentStack gap="stack">
                    <KeyValueList items={ruleKvItems} columns={2} />
                    <Separator />
                    {currentStats ? (
                      <ContentStack gap="tight">
                        <div className="zhin-lot-weight-row">
                          <span className="zhin-lot-muted">
                            {isZh ? '频率权重 (Freq)' : 'Frequency Weight'}
                          </span>
                          <ProgressMeter
                            value={Math.round((currentStats.weights?.freq ?? 0) * 100)}
                            max={100}
                            tone="primary"
                            showValue
                            label="Frequency weight"
                          />
                        </div>
                        <div className="zhin-lot-weight-row">
                          <span className="zhin-lot-muted">
                            {isZh ? '遗漏权重 (Omit)' : 'Omission Weight'}
                          </span>
                          <ProgressMeter
                            value={Math.round((currentStats.weights?.omit ?? 0) * 100)}
                            max={100}
                            tone="warning"
                            showValue
                            label="Omission weight"
                          />
                        </div>
                        <div className="zhin-lot-weight-row">
                          <span className="zhin-lot-muted">
                            {isZh ? '趋势权重 (Trend)' : 'Trend Weight'}
                          </span>
                          <ProgressMeter
                            value={Math.round((currentStats.weights?.trend ?? 0) * 100)}
                            max={100}
                            tone="success"
                            showValue
                            label="Trend weight"
                          />
                        </div>
                      </ContentStack>
                    ) : null}
                  </ContentStack>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <div className="zhin-lot-card-identity">
                    <Tile tone={2} size="sm">
                      <SlidersHorizontal />
                    </Tile>
                    <div>
                      <CardTitle>{isZh ? '引擎与调度配置' : 'Engine & Schedule Config'}</CardTitle>
                      <CardDescription>
                        {isZh ? '由 zhin.config.yml 注入的运行参数' : 'Resolved configuration for draws and schedules'}
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  <KeyValueList items={configItems} columns={2} />
                </CardContent>
              </Card>
            </Grid>

            <Card>
              <CardHeader>
                <CardTitle>{activeGameName} · {isZh ? '历史开奖记录' : 'Historical Draws'}</CardTitle>
                <CardDescription>
                  {currentDraws.length > 0
                    ? (isZh ? `展示最近 ${currentDraws.length} 期已同步开奖号码球` : `Showing ${currentDraws.length} synced draw(s)`)
                    : (isZh ? '暂无已同步开奖记录' : 'No draw records yet')}
                </CardDescription>
              </CardHeader>
              <CardContent>
                {currentDraws.length > 0 ? (
                  <Table density="compact">
                    <TableHeader>
                      <TableRow>
                        <TableHead>{isZh ? '期号' : 'Issue'}</TableHead>
                        <TableHead>{isZh ? '开奖日期' : 'Draw Date'}</TableHead>
                        <TableHead>{isZh ? '开奖号码' : 'Numbers'}</TableHead>
                        <TableHead>{isZh ? '来源' : 'Source'}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {currentDraws.map(draw => (
                        <TableRow key={`${draw.gameId}-${draw.issue}`}>
                          <TableCell><CodeText>{draw.issue}</CodeText></TableCell>
                          <TableCell className="zhin-lot-muted">{draw.drawTime || '-'}</TableCell>
                          <TableCell><LotteryBallGroup numbers={draw.numbers} /></TableCell>
                          <TableCell>
                            <Badge variant={draw.source === 'fucai' ? 'info' : 'secondary'}>
                              {draw.source === 'fucai' ? (isZh ? '福彩' : 'Fucai') : (isZh ? '体彩' : 'Ticai')}
                            </Badge>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                ) : (
                  <EmptyState
                    icon={Database}
                    title={isZh ? '该彩种尚无同步记录' : 'No draws synced for this game'}
                    description={isZh ? '点击下方按钮从官方数据源同步最近开奖记录。' : 'Click below to sync recent official draws.'}
                    action={
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        loading={syncing}
                        onClick={() => void handleSync(activeGame)}
                        className="console-touch"
                      >
                        <RefreshCw />
                        {isZh ? '立即同步该彩种' : 'Sync This Game'}
                      </Button>
                    }
                  />
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <div className="zhin-lot-card-identity">
                  <Tile tone={4} size="sm"><History /></Tile>
                  <div>
                    <CardTitle>{isZh ? '每日推荐与回测报告' : 'Daily Reports & Backtest'}</CardTitle>
                    <CardDescription>
                      {isZh ? '按日期倒序展示模型准确率汇总与历史推荐记录' : 'Recent daily predictions and holdout backtest summaries'}
                    </CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <ContentStack gap="stack">
                  {reports.length > 0 ? (
                    reports.map((report, index) => {
                      const picks = Array.isArray(report.picks) ? report.picks : [];
                      return (
                        <ContentStack key={report.date} gap="tight">
                          {index > 0 ? <Separator /> : null}
                          <div className="zhin-lot-card-head-row">
                            <div className="zhin-lot-card-identity">
                              <Badge variant="info">{report.date}</Badge>
                              <span className="zhin-lot-muted">
                                {picks.length} {isZh ? '个彩种' : 'games'}
                              </span>
                            </div>
                            {report.accuracyOverview ? (
                              <Badge variant="outline">{report.accuracyOverview}</Badge>
                            ) : null}
                          </div>
                          {report.backtestOverview ? (
                            <span className="zhin-lot-muted">{report.backtestOverview}</span>
                          ) : null}
                          <ContentStack gap="tight">
                            {picks.map(pick => (
                              <div key={`${report.date}-${pick.gameId}`} className="zhin-lot-report-pick-row">
                                <span className="zhin-lot-pick-label">{pick.label}</span>
                                <LotteryBallGroup numbers={pick.numbers} />
                              </div>
                            ))}
                          </ContentStack>
                          {report.aiExplanation ? (
                            <Disclosure summary={isZh ? 'AI 解读详情' : 'AI Commentary'}>
                              <span className="zhin-lot-muted">{report.aiExplanation}</span>
                            </Disclosure>
                          ) : null}
                        </ContentStack>
                      );
                    })
                  ) : (
                    <EmptyState
                      icon={History}
                      title={isZh ? '暂无每日推荐报告' : 'No daily reports recorded'}
                      description={isZh ? '点击「生成今日推荐」运行完整统计回测流水线。' : 'Run recommendation generation to store your first report.'}
                    />
                  )}

                  <Banner tone="neutral">{disclaimerText}</Banner>
                </ContentStack>
              </CardContent>
            </Card>
          </ContentStack>
        )}
      />
    </ContentStack>
  );
}
