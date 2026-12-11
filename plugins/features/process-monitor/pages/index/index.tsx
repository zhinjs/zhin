import React, { useCallback, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Clock,
  Cpu,
  HardDrive,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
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
  CardFooter,
  CardHeader,
  CardTitle,
  CodeText,
  ContentStack,
  EmptyState,
  ErrorAlert,
  Grid,
  KeyValueList,
  ListGroup,
  ListRow,
  LoadingBlock,
  ProgressMeter,
  RefreshControl,
  Separator,
  StatCard,
  StatGrid,
  StatusBadge,
  Tile,
  Timeline,
  usePageChrome,
  useToast,
  type KeyValueItem,
  type TimelineItem,
} from '@zhin.js/console-ui';
import type {
  ProcessMonitorConsoleSnapshot,
  ProcessMonitorNotifyTestResult,
} from '../../src/monitor.js';

export const meta = definePage({
  title: '进程监控',
  titleI18n: { en: 'Process Monitor' },
  icon: 'Activity',
  order: 56,
  requiredPermissions: ['process-monitor:read'],
  keywords: {
    'zh-CN': ['系统监控', '内存', '运行时间', '崩溃', '重启'],
    en: ['system monitor', 'memory', 'uptime', 'crash', 'restart'],
  },
});

function formatReasonLabel(reason: ProcessMonitorConsoleSnapshot['startReason'], isZh: boolean): string {
  switch (reason) {
    case 'start':
      return isZh ? '正常启动' : 'Clean start';
    case 'restart':
      return isZh ? '有序重启' : 'Restart';
    case 'crash':
      return isZh ? '异常崩溃恢复' : 'Crash recovery';
    default:
      return isZh ? '未知' : 'Unknown';
  }
}

function formatIsoTime(iso?: string): string {
  if (!iso) return '-';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString();
}

export interface ProcessMonitorWorkbenchProps {
  readonly initialData?: Partial<ProcessMonitorConsoleSnapshot> | null;
}

export default function ProcessMonitorWorkbench({ initialData }: ProcessMonitorWorkbenchProps = {}) {
  const { locale } = useLocale();
  const isZh = locale === 'zh-CN';
  const { toast } = useToast();
  const [pollMs, setPollMs] = useState(10_000);
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const [testingNotify, setTestingNotify] = useState(false);
  const [latestTestResult, setLatestTestResult] = useState<ProcessMonitorNotifyTestResult | undefined>(undefined);
  const [actionError, setActionError] = useState<Error | null>(null);

  const resolvedId = resolveSyncPluginId();
  const pluginId = resolvedId === 'unknown' ? 'process-monitor' : resolvedId;

  const { state, data: queriedData, error, lastSuccessAt, refreshing, refresh, mutate } = usePluginData<ProcessMonitorConsoleSnapshot>(
    'status',
    undefined,
    { pollMs },
  );
  const data = queriedData ?? initialData;

  const handleRefreshSnapshot = useCallback(async () => {
    setManualRefreshing(true);
    setActionError(null);
    try {
      const fresh = await pluginRpc<ProcessMonitorConsoleSnapshot>(pluginId, 'refresh');
      mutate(fresh);
      toast(isZh ? '快照已刷新' : 'Snapshot refreshed');
    } catch (caught) {
      const err = caught instanceof Error ? caught : new Error(String(caught));
      setActionError(err);
      await refresh();
    } finally {
      setManualRefreshing(false);
    }
  }, [pluginId, mutate, toast, isZh, refresh]);

  const handleTestNotify = useCallback(async () => {
    setTestingNotify(true);
    setActionError(null);
    try {
      const result = await pluginRpc<ProcessMonitorNotifyTestResult>(pluginId, 'test-notify');
      setLatestTestResult(result);
      mutate(prev => (prev ? { ...prev, lastTestNotify: result } : prev));
      toast(
        result.ok
          ? (isZh ? `测试告警已送达 ${result.sentCount} 个通道` : `Test alert sent to ${result.sentCount} channel(s)`)
          : result.message,
      );
    } catch (caught) {
      setActionError(caught instanceof Error ? caught : new Error(String(caught)));
    } finally {
      setTestingNotify(false);
    }
  }, [pluginId, mutate, toast, isZh]);

  const refreshProps = useMemo(
    () => ({
      onRefresh: handleRefreshSnapshot,
      onAutoRefresh: refresh,
      updatedAt: lastSuccessAt,
      refreshing: refreshing || manualRefreshing,
      intervalMs: pollMs,
      onIntervalChange: setPollMs,
    }),
    [handleRefreshSnapshot, refresh, lastSuccessAt, refreshing, manualRefreshing, pollMs],
  );

  const hasShell = usePageChrome({
    title: isZh ? '进程监控' : 'Process Monitor',
    description: isZh
      ? '实时进程资源占用、历史重启崩溃时间线与 Webhook 告警通道状态'
      : 'Live process telemetry, restart/crash timeline, and webhook alert channels',
    refresh: refreshProps,
    actions: (
      <Button
        size="sm"
        variant="outline"
        loading={manualRefreshing}
        onClick={() => void handleRefreshSnapshot()}
      >
        <RefreshCw />
        {isZh ? '刷新快照' : 'Refresh Snapshot'}
      </Button>
    ),
  });

  const timelineItems = useMemo<TimelineItem[]>(() => {
    const events = Array.isArray(data?.events) ? data.events : [];
    if (!events.length) return [];
    return events.map((event, idx) => ({
      id: `${event.at}-${idx}`,
      tone: event.reason === 'crash' ? 'danger' : 'warning',
      title: event.reason === 'crash'
        ? (isZh ? '检测到异常崩溃并拉起' : 'Crash detected and recovered')
        : (isZh ? '进程有序重启' : 'Graceful process restart'),
      badge: (
        <Badge variant={event.reason === 'crash' ? 'destructive' : 'warning'}>
          {event.reason === 'crash' ? (isZh ? '崩溃' : 'Crash') : (isZh ? '重启' : 'Restart')}
        </Badge>
      ),
      time: formatIsoTime(event.iso),
      description: isZh ? '写入持久化状态文件并触发对应通知策略' : 'Recorded in process-state.json and evaluated for alerts',
    }));
  }, [data?.events, isZh]);

  if (state === 'loading' && !data) {
    return <LoadingBlock label={isZh ? '正在读取进程状态...' : 'Loading process telemetry...'} />;
  }

  if (!data) {
    const activeErr = error ?? actionError;
    return (
      <ErrorAlert
        error={activeErr ? activeErr.message : (isZh ? '未获取到进程状态' : 'Process status unavailable')}
        onRetry={() => void refresh()}
      />
    );
  }

  const heapUsedMb = typeof data.heapUsedMb === 'number' ? data.heapUsedMb : 0;
  const heapTotalMb = typeof data.heapTotalMb === 'number' ? data.heapTotalMb : 0;
  const rssMb = typeof data.rssMb === 'number' ? data.rssMb : 0;
  const externalMb = typeof data.externalMb === 'number' ? data.externalMb : 0;
  const systemTotalMemMb = typeof data.systemTotalMemMb === 'number' ? data.systemTotalMemMb : 0;
  const systemFreeMemMb = typeof data.systemFreeMemMb === 'number' ? data.systemFreeMemMb : 0;

  const heapRatio = heapTotalMb > 0 ? Math.round((heapUsedMb / heapTotalMb) * 100) : 0;
  const sysUsedMb = Math.max(0, systemTotalMemMb - systemFreeMemMb);
  const sysRatio = systemTotalMemMb > 0 ? Math.round((sysUsedMb / systemTotalMemMb) * 100) : 0;
  const activeTestResult = latestTestResult ?? data.lastTestNotify;
  const localeKey = isZh ? 'zh-CN' : 'en';
  const uptimeDisplay = data.uptimeI18n?.[localeKey] ?? data.uptime ?? '-';
  const totalUptimeDisplay = data.totalUptimeI18n?.[localeKey] ?? data.totalUptime ?? '-';
  const sinceText = data.trackingSince
    ? `${data.trackingSince}${data.trackingSinceEstimated ? (isZh ? ' (估算)' : ' (est.)') : ''}`
    : (isZh ? '本次起' : 'This run');
  const cpuLoadAvg = Array.isArray(data.cpuLoadAvg) ? data.cpuLoadAvg : [];
  const notifyConfig = data.notifyConfig;
  const notifyEnabled = notifyConfig?.enabled ?? false;
  const notifyOnStart = notifyConfig?.notifyOnStart ?? false;
  const notifyOnRestart = notifyConfig?.notifyOnRestart ?? false;
  const notifyOnCrash = notifyConfig?.notifyOnCrash ?? false;
  const notifyChannels = Array.isArray(notifyConfig?.channels) ? notifyConfig.channels : [];
  const notifyChannelsCount = typeof notifyConfig?.channelsCount === 'number'
    ? notifyConfig.channelsCount
    : notifyChannels.length;
  const restartCount = typeof data.restartCount === 'number' ? data.restartCount : 0;
  const crashCount = typeof data.crashCount === 'number' ? data.crashCount : 0;
  const restartsLast24h = typeof data.restartsLast24h === 'number' ? data.restartsLast24h : 0;
  const crashesLast24h = typeof data.crashesLast24h === 'number' ? data.crashesLast24h : 0;
  const eventsTotal = typeof data.eventsTotal === 'number' ? data.eventsTotal : 0;

  const runtimeKv: KeyValueItem[] = [
    { key: 'hostname', label: isZh ? '主机名' : 'Hostname', value: <CodeText>{data.hostname || '-'}</CodeText> },
    { key: 'platform', label: isZh ? '系统架构' : 'Platform', value: data.platform || '-' },
    { key: 'node', label: 'Node.js', value: <CodeText>{data.nodeVersion || '-'}</CodeText> },
    { key: 'startedAt', label: isZh ? '本次启动时间' : 'Started At', value: formatIsoTime(data.startedAt) },
    {
      key: 'cpuTime',
      label: isZh ? '累计 CPU 耗时' : 'CPU Time',
      value: `${data.cpuUserMs ?? 0} ms / ${data.cpuSystemMs ?? 0} ms`,
      hint: isZh ? '用户态 / 内核态' : 'User / System',
    },
    {
      key: 'loadAvg',
      label: isZh ? '系统负载 (1/5/15m)' : 'Load Avg (1/5/15m)',
      value: cpuLoadAvg.length > 0 ? cpuLoadAvg.join(' · ') : '-',
    },
    {
      key: 'sysMem',
      label: isZh ? '宿主机内存使用' : 'Host Memory',
      value: `${sysUsedMb} / ${systemTotalMemMb} MB (${sysRatio}%)`,
    },
    {
      key: 'totalUptime',
      label: isZh ? '历史累计运行' : 'Cumulative Uptime',
      value: totalUptimeDisplay,
      hint: `${isZh ? '自' : 'Since'} ${sinceText}`,
    },
  ];

  const notifyPolicyKv: KeyValueItem[] = [
    {
      key: 'enabled',
      label: isZh ? '监控总开关' : 'Monitor Enabled',
      value: (
        <StatusBadge status={notifyEnabled ? 'ok' : 'neutral'}>
          {notifyEnabled ? (isZh ? '已启用' : 'Enabled') : (isZh ? '已停用' : 'Disabled')}
        </StatusBadge>
      ),
    },
    {
      key: 'onStart',
      label: isZh ? '首次启动通知' : 'Notify on Start',
      value: (
        <Badge variant={notifyOnStart ? 'info' : 'neutral'}>
          {notifyOnStart ? (isZh ? '开启' : 'On') : (isZh ? '关闭' : 'Off')}
        </Badge>
      ),
      muted: !notifyOnStart,
    },
    {
      key: 'onRestart',
      label: isZh ? '重启事件通知' : 'Notify on Restart',
      value: (
        <Badge variant={notifyOnRestart ? 'warning' : 'neutral'}>
          {notifyOnRestart ? (isZh ? '开启' : 'On') : (isZh ? '关闭' : 'Off')}
        </Badge>
      ),
      muted: !notifyOnRestart,
    },
    {
      key: 'onCrash',
      label: isZh ? '崩溃事件通知' : 'Notify on Crash',
      value: (
        <Badge variant={notifyOnCrash ? 'destructive' : 'neutral'}>
          {notifyOnCrash ? (isZh ? '开启' : 'On') : (isZh ? '关闭' : 'Off')}
        </Badge>
      ),
      muted: !notifyOnCrash,
    },
  ];

  return (
    <ContentStack>
      {!hasShell ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <RefreshControl {...refreshProps} />
          <Button
            size="sm"
            variant="outline"
            loading={manualRefreshing}
            onClick={() => void handleRefreshSnapshot()}
          >
            <RefreshCw />
            {isZh ? '刷新快照' : 'Refresh Snapshot'}
          </Button>
        </div>
      ) : null}

      {error || actionError ? (
        <ErrorAlert
          error={(actionError ?? error)?.message ?? (isZh ? '请求告警' : 'Request failed')}
          onRetry={() => void handleRefreshSnapshot()}
        />
      ) : null}

      <StatGrid label={isZh ? '进程关键指标' : 'Key Process Metrics'}>
        <StatCard
          icon={Clock}
          label={isZh ? '本次运行时长' : 'Current Uptime'}
          value={uptimeDisplay}
          badge={
            <StatusBadge status={data.healthy ? 'ok' : 'warn'}>
              {data.healthy ? (isZh ? '健康运行' : 'Healthy') : (isZh ? '需关注' : 'Attention')}
            </StatusBadge>
          }
          sub={`PID ${data.pid ?? '-'} · ${formatReasonLabel(data.startReason, isZh)}`}
        />

        <StatCard
          icon={HardDrive}
          label={isZh ? 'V8 堆内存占用' : 'Heap Memory'}
          value={heapUsedMb}
          unit="MB"
          tone={heapRatio > 85 ? 'danger' : heapRatio > 70 ? 'warning' : undefined}
          footer={
            <ProgressMeter
              value={heapUsedMb}
              max={Math.max(heapTotalMb, 1)}
              tone={heapRatio > 85 ? 'danger' : heapRatio > 70 ? 'warning' : 'primary'}
              showValue
              label={isZh ? '堆内存使用率' : 'Heap utilization'}
            />
          }
          sub={`RSS ${rssMb} MB · Heap ${heapTotalMb} MB · Ext ${externalMb} MB`}
        />

        <StatCard
          icon={RotateCcw}
          label={isZh ? '重启 / 崩溃计数' : 'Restarts / Crashes'}
          value={`${restartCount} / ${crashCount}`}
          tone={crashCount > 0 || crashesLast24h > 0 ? 'warning' : undefined}
          sub={
            isZh
              ? `近24h: 重启 ${restartsLast24h} · 崩溃 ${crashesLast24h}`
              : `24h: ${restartsLast24h} restarts · ${crashesLast24h} crashes`
          }
        />

        <StatCard
          icon={Bell}
          label={isZh ? 'Webhook 告警通道' : 'Alert Channels'}
          value={notifyChannelsCount}
          unit={isZh ? '个' : 'ch'}
          badge={
            <Badge variant={notifyChannelsCount > 0 ? 'info' : 'neutral'}>
              {notifyChannelsCount > 0
                ? (isZh ? '已配置' : 'Active')
                : (isZh ? '未配置' : 'None')}
            </Badge>
          }
          sub={
            notifyChannelsCount > 0
              ? (isZh ? '支持启动、重启与崩溃告警' : 'Start, restart and crash alerts')
              : (isZh ? '可在配置文件添加 notifyChannels' : 'Configure notifyChannels to enable')
          }
        />
      </StatGrid>

      <Grid min="24rem">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Tile tone={4} size="sm">
                  <Cpu />
                </Tile>
                <div>
                  <CardTitle>{isZh ? '运行环境与事件时间线' : 'Runtime & Event Timeline'}</CardTitle>
                  <CardDescription>
                    {isZh
                      ? `保留近 30 天记录（共 ${eventsTotal} 条${data.eventsSince ? `，自 ${data.eventsSince}` : ''}）`
                      : `30-day history (${eventsTotal} events${data.eventsSince ? ` since ${data.eventsSince}` : ''})`}
                  </CardDescription>
                </div>
              </div>
              <Badge variant="outline">
                {data.last24hComplete
                  ? (isZh ? '24h 样本完整' : '24h Complete')
                  : (isZh ? '24h 累计中' : '24h Partial')}
              </Badge>
            </div>
          </CardHeader>
          <CardContent>
            <ContentStack>
              <KeyValueList items={runtimeKv} columns={2} />
              <Separator />
              {timelineItems.length > 0 ? (
                <Timeline items={timelineItems} />
              ) : (
                <EmptyState
                  icon={ShieldCheck}
                  title={isZh ? '暂无重启或崩溃事件' : 'No restart or crash events'}
                  description={
                    isZh
                      ? '进程保持平稳运行，发生重启或异常退出时将按时间倒序展示于此。'
                      : 'Process has been stable. Restarts or unexpected exits appear here in reverse chronological order.'
                  }
                />
              )}
            </ContentStack>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Tile tone={1} size="sm">
                  <Activity />
                </Tile>
                <div>
                  <CardTitle>{isZh ? '告警策略与通知通道' : 'Alert Policy & Channels'}</CardTitle>
                  <CardDescription>
                    {isZh ? 'Webhook URL 敏感参数已自动脱敏显示' : 'Sensitive webhook tokens are redacted'}
                  </CardDescription>
                </div>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <ContentStack>
              <KeyValueList items={notifyPolicyKv} columns={2} />
              <Separator />
              {notifyChannels.length > 0 ? (
                <ListGroup>
                  {notifyChannels.map(channel => (
                    <ListRow
                      key={channel.index}
                      icon={
                        <Tile tone={channel.configured ? 4 : 'neutral'} size="sm">
                          <Bell />
                        </Tile>
                      }
                      title={<CodeText>{channel.target || '-'}</CodeText>}
                      description={
                        isZh
                          ? `通道 #${channel.index + 1} · 类型 ${channel.type}`
                          : `Channel #${channel.index + 1} · ${channel.type}`
                      }
                      end={
                        <Badge variant={channel.configured ? 'success' : 'warning'}>
                          {channel.configured ? (isZh ? '就绪' : 'Ready') : (isZh ? '无效目标' : 'Invalid')}
                        </Badge>
                      }
                    />
                  ))}
                </ListGroup>
              ) : (
                <EmptyState
                  icon={AlertTriangle}
                  title={isZh ? '尚未配置告警通道' : 'No alert channels configured'}
                  description={
                    isZh
                      ? '在 zhin.config.yml 的 process-monitor.notifyChannels 中填入 webhook 地址即可启用推送。'
                      : 'Add webhook targets under process-monitor.notifyChannels in config to receive alerts.'
                  }
                />
              )}

              {activeTestResult ? (
                <Banner tone={activeTestResult.ok ? 'neutral' : 'danger'}>
                  <div className="flex flex-col gap-1">
                    <span className="font-medium">
                      {isZh ? '最近一次测试通知：' : 'Last test alert: '}
                      {activeTestResult.message}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {formatIsoTime(activeTestResult.testedAt)}
                    </span>
                  </div>
                </Banner>
              ) : null}
            </ContentStack>
          </CardContent>
          <CardFooter>
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">
                {isZh ? '向所有配置通道发送测试 JSON 载荷' : 'Dispatch a test JSON payload to configured channels'}
              </span>
              <Button
                variant="primary"
                size="sm"
                loading={testingNotify}
                onClick={() => void handleTestNotify()}
              >
                <Send />
                {isZh ? '测试告警通知' : 'Test Alert'}
              </Button>
            </div>
          </CardFooter>
        </Card>
      </Grid>
    </ContentStack>
  );
}
