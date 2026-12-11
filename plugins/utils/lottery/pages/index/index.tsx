import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  Database,
  History,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Ticket,
  TrendingUp,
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
  ProgressMeter,
  RefreshControl,
  Separator,
  StatCard,
  StatGrid,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Tile,
  usePageChrome,
  useToast,
  type KeyValueItem,
} from '@zhin.js/console-ui';
import type {
  LotteryConsoleGenerateResult,
  LotteryConsoleStatus,
  LotteryConsoleSyncResult,
} from '../../src/console.js';
import type { DrawNumbers, GameId } from '../../src/types.js';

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

function ballStyle(tone: BallTone): React.CSSProperties {
  if (tone === 'red') {
    return {
      width: '2rem',
      height: '2rem',
      fontSize: 'var(--console-text-xs)',
      fontWeight: 'var(--console-weight-strong)',
      background: 'hsl(var(--console-tint-3))',
      color: 'hsl(var(--console-danger))',
      border: '1px solid hsl(var(--console-danger) / 0.35)',
    };
  }
  if (tone === 'blue') {
    return {
      width: '2rem',
      height: '2rem',
      fontSize: 'var(--console-text-xs)',
      fontWeight: 'var(--console-weight-strong)',
      background: 'hsl(var(--console-tint-4))',
      color: 'hsl(var(--console-accent-4))',
      border: '1px solid hsl(var(--console-accent-4) / 0.35)',
    };
  }
  return {
    width: '2rem',
    height: '2rem',
    fontSize: 'var(--console-text-xs)',
    fontWeight: 'var(--console-weight-strong)',
    background: 'hsl(var(--console-brand-tint))',
    color: 'hsl(var(--console-brand-text))',
    border: '1px solid hsl(var(--console-brand) / 0.45)',
  };
}

function padBall(num: number, padTwo: boolean): string {
  return padTwo ? String(num).padStart(2, '0') : String(num);
}

function BallPill({ value, tone, padTwo }: { readonly value: number; readonly tone: BallTone; readonly padTwo: boolean }) {
  return (
    <span
      className="inline-flex items-center justify-center rounded-full shrink-0 tabular-nums"
      style={ballStyle(tone)}
    >
      {padBall(value, padTwo)}
    </span>
  );
}

function LotteryBallGroup({ numbers }: { readonly numbers: DrawNumbers }) {
  const groups: Array<{ readonly key: string; readonly list: readonly number[]; readonly tone: BallTone; readonly padTwo: boolean }> = [];
  if (numbers.red?.length) groups.push({ key: 'red', list: numbers.red, tone: 'red', padTwo: true });
  if (numbers.blue?.length) groups.push({ key: 'blue', list: numbers.blue, tone: 'blue', padTwo: true });
  if (numbers.front?.length) groups.push({ key: 'front', list: numbers.front, tone: 'red', padTwo: true });
  if (numbers.back?.length) groups.push({ key: 'back', list: numbers.back, tone: 'blue', padTwo: true });
  if (numbers.main?.length) groups.push({ key: 'main', list: numbers.main, tone: 'brand', padTwo: true });
  if (numbers.digits?.length) groups.push({ key: 'digits', list: numbers.digits, tone: 'brand', padTwo: false });

  if (!groups.length) {
    return <span className="text-xs text-muted-foreground">-</span>;
  }

  return (
    <div className="flex flex-wrap items-center gap-1">
      {groups.map((group) =>
        group.list.map((value, idx) => (
          <BallPill key={`${group.key}-${idx}-${value}`} value={value} tone={group.tone} padTwo={group.padTwo} />
        )),
      )}
    </div>
  );
}

export interface LotteryWorkbenchProps {
  readonly initialData?: LotteryConsoleStatus;
}

export default function LotteryWorkbench({ initialData }: LotteryWorkbenchProps = {}) {
  const { locale } = useLocale();
  const isZh = locale === 'zh-CN';
  const { toast } = useToast();
  const [pollMs, setPollMs] = useState(0);
  const [selectedGame, setSelectedGame] = useState<string>('');
  const [syncing, setSyncing] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [actionError, setActionError] = useState<Error | null>(null);

  const resolvedId = resolveSyncPluginId();
  const pluginId = resolvedId === 'unknown' ? 'lottery' : resolvedId;

  const { state, data: queriedData, error, lastSuccessAt, refreshing, refresh, mutate } = usePluginData<LotteryConsoleStatus>(
    'status',
    undefined,
    { pollMs },
  );
  const data = queriedData ?? initialData;

  const gameIds = data?.enabledGames ?? [];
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
    title: isZh ? '彩票分析工作台' : 'Lottery Workbench',
    description: isZh
      ? '官方开奖同步、历史命中率跟踪、每日选号推荐与回测检验'
      : 'Official draw sync, hit-rate tracking, daily picks and backtest reports',
    refresh: refreshProps,
    actions: (
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" loading={syncing} onClick={() => void handleSync()}>
          <RefreshCw />
          {isZh ? '立即同步开奖' : 'Sync Draws'}
        </Button>
        <Button size="sm" variant="primary" loading={generating} onClick={() => void handleGenerate(true)}>
          <Sparkles />
          {isZh ? '生成今日推荐' : 'Generate Picks'}
        </Button>
      </div>
    ),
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

  const evaluatedGames = data.gameStats.filter(item => item.evalCount > 0);
  const avgRatePct = evaluatedGames.length > 0
    ? `${((evaluatedGames.reduce((acc, g) => acc + g.avgHitRate, 0) / evaluatedGames.length) * 100).toFixed(1)}%`
    : '--';
  const currentStats = data.gameStats.find(item => item.gameId === activeGame) ?? data.gameStats[0];
  const currentDraws = data.drawsByGame[activeGame] ?? [];
  const currentTodayPick = data.todayReport?.picks.find(p => p.gameId === activeGame);

  const configItems: KeyValueItem[] = [
    { key: 'pickCount', label: isZh ? '默认选号基准' : 'Base Pick Count', value: `${data.pickCount} ${isZh ? '注/码' : 'nums'}` },
    { key: 'historyLimit', label: isZh ? '历史保留上限' : 'History Limit', value: `${data.historyLimit} ${isZh ? '期/彩种' : 'draws/game'}` },
    {
      key: 'backtest',
      label: isZh ? '自适应回测' : 'Backtest Guard',
      value: (
        <Badge variant={data.backtestEnabled ? 'info' : 'neutral'}>
          {data.backtestEnabled
            ? (isZh ? `开启 (窗口 ${data.backtestWindow} 期)` : `On (win ${data.backtestWindow})`)
            : (isZh ? '关闭' : 'Off')}
        </Badge>
      ),
    },
    {
      key: 'scheduleSwitch',
      label: isZh ? '定时推送开关' : 'Scheduled Push',
      value: (
        <StatusBadge status={data.scheduleEnabled ? 'ok' : 'neutral'}>
          {data.scheduleEnabled ? (isZh ? '已启用' : 'Enabled') : (isZh ? '未启用' : 'Disabled')}
        </StatusBadge>
      ),
    },
    {
      key: 'scheduleCron',
      label: isZh ? '调度 Cron 表达式' : 'Schedule Cron',
      value: <CodeText>{data.scheduleCron}</CodeText>,
      muted: !data.scheduleEnabled,
    },
  ];

  return (
    <ContentStack>
      {!hasShell ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <RefreshControl {...refreshProps} />
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" loading={syncing} onClick={() => void handleSync()}>
              <RefreshCw />
              {isZh ? '立即同步开奖' : 'Sync Draws'}
            </Button>
            <Button size="sm" variant="primary" loading={generating} onClick={() => void handleGenerate(true)}>
              <Sparkles />
              {isZh ? '生成今日推荐' : 'Generate Picks'}
            </Button>
          </div>
        </div>
      ) : null}

      {error || actionError ? (
        <ErrorAlert
          error={(actionError ?? error)?.message ?? (isZh ? '操作提示' : 'Request failed')}
          onRetry={() => void refresh()}
        />
      ) : null}

      <StatGrid label={isZh ? '彩票统计总览' : 'Lottery Overview'}>
        <StatCard
          icon={Ticket}
          label={isZh ? '启用彩种' : 'Enabled Games'}
          value={data.enabledGamesCount}
          unit={isZh ? '种' : 'games'}
          sub={data.gameStats.map(g => g.name).join(' · ') || '-'}
        />

        <StatCard
          icon={Database}
          label={isZh ? '已同步开奖期数' : 'Synced Draws'}
          value={data.totalDrawsCount}
          unit={isZh ? '期' : 'draws'}
          sub={data.todayReport ? `${isZh ? '最新推荐：' : 'Latest report: '}${data.todayReport.date}` : (isZh ? '今日尚未生成推荐' : 'No picks generated today')}
        />

        <StatCard
          icon={TrendingUp}
          label={isZh ? '综合评估命中率' : 'Avg Hit Rate'}
          value={avgRatePct}
          sub={`${isZh ? '累计完成评估' : 'Evaluated'} ${data.totalEvalCount} ${isZh ? '条预测' : 'predictions'}`}
        />

        <StatCard
          icon={CalendarClock}
          label={isZh ? '每日定时推送' : 'Daily Schedule'}
          value={data.scheduleEnabled ? (isZh ? '已启用' : 'Enabled') : (isZh ? '未启用' : 'Disabled')}
          badge={
            <StatusBadge status={data.scheduleEnabled ? 'ok' : 'neutral'}>
              {data.scheduleEnabled ? (isZh ? '自动运行' : 'Auto') : (isZh ? '手动模式' : 'Manual')}
            </StatusBadge>
          }
          sub={data.scheduleCron}
        />
      </StatGrid>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>{isZh ? '分彩种开奖与模型透视' : 'Draws & Model Metrics by Game'}</CardTitle>
              <CardDescription>
                {isZh ? '切换不同彩种查看近期开奖号码球、模型权重与今日选号' : 'Switch games to inspect recent draws, weights and today picks'}
              </CardDescription>
            </div>
            <Button
              size="sm"
              variant="secondary"
              loading={syncing}
              onClick={() => void handleSync(activeGame)}
            >
              <RefreshCw />
              {isZh ? '同步当前彩种' : 'Sync Current Game'}
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <Tabs value={activeGame} onValueChange={setSelectedGame}>
            <TabsList>
              {data.gameStats.map(stat => (
                <TabsTrigger key={stat.gameId} value={stat.gameId}>
                  <span>{stat.name}</span>
                  <Badge variant="neutral">{stat.totalDraws}</Badge>
                </TabsTrigger>
              ))}
            </TabsList>

            <TabsContent value={activeGame}>
              <Grid min="22rem" className="mt-3">
                <Card>
                  <CardHeader>
                    <CardTitle>{currentStats?.name ?? activeGame} · {isZh ? '近期开奖记录' : 'Recent Draws'}</CardTitle>
                    <CardDescription>
                      {currentStats?.latestIssue
                        ? `${isZh ? '最新期号' : 'Latest'} ${currentStats.latestIssue} (${currentStats.latestDrawTime || '-'})`
                        : (isZh ? '暂无开奖历史' : 'No draw records yet')}
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {currentDraws.length > 0 ? (
                      <Table>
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
                              <TableCell className="text-xs text-muted-foreground">{draw.drawTime || '-'}</TableCell>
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
                          <Button size="sm" variant="secondary" loading={syncing} onClick={() => void handleSync(activeGame)}>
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
                    <CardTitle>{isZh ? '模型权重与今日推荐' : 'Model Weights & Today Pick'}</CardTitle>
                    <CardDescription>
                      {isZh
                        ? `评估次数 ${currentStats?.evalCount ?? 0} · 近5期 ${currentStats?.recent5 || '-'}`
                        : `Evaluations ${currentStats?.evalCount ?? 0} · Recent5 ${currentStats?.recent5 || '-'}`}
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <ContentStack>
                      {currentStats ? (
                        <div className="flex flex-col gap-3">
                          <div className="flex flex-col gap-1">
                            <span className="text-xs text-muted-foreground">
                              {isZh ? '频率权重 (Freq)' : 'Frequency Weight'}
                            </span>
                            <ProgressMeter
                              value={Math.round(currentStats.weights.freq * 100)}
                              max={100}
                              tone="primary"
                              showValue
                              label="Frequency weight"
                            />
                          </div>
                          <div className="flex flex-col gap-1">
                            <span className="text-xs text-muted-foreground">
                              {isZh ? '遗漏权重 (Omit)' : 'Omission Weight'}
                            </span>
                            <ProgressMeter
                              value={Math.round(currentStats.weights.omit * 100)}
                              max={100}
                              tone="warning"
                              showValue
                              label="Omission weight"
                            />
                          </div>
                          <div className="flex flex-col gap-1">
                            <span className="text-xs text-muted-foreground">
                              {isZh ? '趋势权重 (Trend)' : 'Trend Weight'}
                            </span>
                            <ProgressMeter
                              value={Math.round(currentStats.weights.trend * 100)}
                              max={100}
                              tone="success"
                              showValue
                              label="Trend weight"
                            />
                          </div>
                        </div>
                      ) : null}

                      <Separator />

                      {currentTodayPick ? (
                        <div className="flex flex-col gap-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium">
                              {isZh ? `今日选号推荐 (${data.todayReport?.date})` : `Today Pick (${data.todayReport?.date})`}
                            </span>
                            <Badge variant="success">{isZh ? '已生成' : 'Generated'}</Badge>
                          </div>
                          <LotteryBallGroup numbers={currentTodayPick.numbers} />
                          {currentTodayPick.statsDetail ? (
                            <span className="text-xs text-muted-foreground">{currentTodayPick.statsDetail}</span>
                          ) : null}
                          {currentTodayPick.kl8Groups?.length ? (
                            <Disclosure summary={isZh ? `展开快乐8 多策略组合 (${currentTodayPick.kl8Groups.length} 组)` : `KL8 Strategy Groups (${currentTodayPick.kl8Groups.length})`}>
                              <div className="flex flex-col gap-2 pt-2">
                                {currentTodayPick.kl8Groups.map(group => (
                                  <div key={group.index} className="flex flex-wrap items-center justify-between gap-2">
                                    <Badge variant="outline">{group.label}</Badge>
                                    <LotteryBallGroup numbers={{ main: [...group.numbers] }} />
                                  </div>
                                ))}
                              </div>
                            </Disclosure>
                          ) : null}
                        </div>
                      ) : (
                        <EmptyState
                          icon={Sparkles}
                          title={isZh ? '今日尚未生成选号推荐' : 'No picks generated today'}
                          description={isZh ? '确保已有开奖数据后，点击右上角「生成今日推荐」。' : 'Sync draws first, then generate today picks.'}
                        />
                      )}
                    </ContentStack>
                  </CardContent>
                </Card>
              </Grid>
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>

      <Grid min="22rem">
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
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
            <ContentStack>
              {data.reports.length > 0 ? (
                data.reports.map((report, index) => (
                  <div key={report.date} className="flex flex-col gap-2">
                    {index > 0 ? <Separator /> : null}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Badge variant="info">{report.date}</Badge>
                        <span className="text-xs text-muted-foreground">
                          {report.picks.length} {isZh ? '个彩种' : 'games'}
                        </span>
                      </div>
                      {report.accuracyOverview ? (
                        <Badge variant="outline">{report.accuracyOverview}</Badge>
                      ) : null}
                    </div>
                    {report.backtestOverview ? (
                      <span className="text-xs text-muted-foreground">{report.backtestOverview}</span>
                    ) : null}
                    <div className="flex flex-col gap-2">
                      {report.picks.map(pick => (
                        <div key={`${report.date}-${pick.gameId}`} className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium">{pick.label}</span>
                          <LotteryBallGroup numbers={pick.numbers} />
                        </div>
                      ))}
                    </div>
                    {report.aiExplanation ? (
                      <Disclosure summary={isZh ? 'AI 解读详情' : 'AI Commentary'}>
                        <span className="text-xs text-muted-foreground">{report.aiExplanation}</span>
                      </Disclosure>
                    ) : null}
                  </div>
                ))
              ) : (
                <EmptyState
                  icon={History}
                  title={isZh ? '暂无每日推荐报告' : 'No daily reports recorded'}
                  description={isZh ? '点击「生成今日推荐」运行完整统计回测流水线。' : 'Run recommendation generation to store your first report.'}
                />
              )}

              {data.reports[0]?.disclaimer ? (
                <Banner tone="neutral">{data.reports[0].disclaimer}</Banner>
              ) : null}
            </ContentStack>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Tile tone={2} size="sm"><SlidersHorizontal /></Tile>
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
    </ContentStack>
  );
}
