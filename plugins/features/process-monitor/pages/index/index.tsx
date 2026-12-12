import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Cpu,
  Gauge,
  HardDrive,
  MemoryStick,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  SlidersHorizontal,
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
  FormField,
  Grid,
  Input,
  KeyValueList,
  ListGroup,
  ListRow,
  LoadingBlock,
  ProgressMeter,
  RefreshControl,
  Separator,
  Sparkline,
  StatusBadge,
  Switch,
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
  Timeline,
  WorkbenchDrawer,
  WorkbenchHero,
  usePageChrome,
  useToast,
  type KeyValueItem,
  type TimelineItem,
  type WorkbenchHeroMetric,
  type WorkbenchHeroStatus,
} from '@zhin.js/console-ui';
import type {
  ProcessMonitorConsoleSnapshot,
  ProcessMonitorNotifyTestResult,
} from '../../src/monitor.js';
import { processMonitorStyles } from './styles.js';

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

export type ProcessMonitorTab = 'resources' | 'eventloop' | 'diagnostics';

interface SamplePoint {
  readonly cpuPct: number;
  readonly rssMb: number;
  readonly heapMb: number;
  readonly eluPct: number;
}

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
  readonly initialTab?: ProcessMonitorTab;
  readonly locale?: 'zh-CN' | 'en';
}

export default function ProcessMonitorWorkbench({
  initialData,
  initialTab = 'resources',
  locale: localeOverride,
}: ProcessMonitorWorkbenchProps = {}) {
  const { locale: detectedLocale } = useLocale();
  const locale = localeOverride ?? detectedLocale;
  const isZh = locale === 'zh-CN';
  const { toast } = useToast();

  const [pollMs, setPollMs] = useState(10_000);
  const [activeTab, setActiveTab] = useState<ProcessMonitorTab>(initialTab);
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const [testingNotify, setTestingNotify] = useState(false);
  const [latestTestResult, setLatestTestResult] = useState<ProcessMonitorNotifyTestResult | undefined>(undefined);
  const [actionError, setActionError] = useState<Error | null>(null);
  const [samples, setSamples] = useState<SamplePoint[]>([]);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [policyError, setPolicyError] = useState<Error | null>(null);
  const [formEnabled, setFormEnabled] = useState(true);
  const [formOnStart, setFormOnStart] = useState(true);
  const [formOnRestart, setFormOnRestart] = useState(true);
  const [formOnCrash, setFormOnCrash] = useState(true);
  const [formHeapWarn, setFormHeapWarn] = useState('85');
  const [formRssWarn, setFormRssWarn] = useState('1024');
  const [formElWarn, setFormElWarn] = useState('50');

  const resolvedId = resolveSyncPluginId();
  const pluginId = resolvedId === 'unknown' ? 'process-monitor' : resolvedId;

  const { state, data: queriedData, error, lastSuccessAt, refreshing, refresh, mutate } = usePluginData<ProcessMonitorConsoleSnapshot>(
    'status',
    undefined,
    { pollMs },
  );
  const data = queriedData ?? initialData;

  useEffect(() => {
    if (!data) return;
    const nextPoint: SamplePoint = {
      cpuPct: typeof data.cpuUsagePct === 'number' ? data.cpuUsagePct : 0,
      rssMb: typeof data.rssMb === 'number' ? data.rssMb : 0,
      heapMb: typeof data.heapUsedMb === 'number' ? data.heapUsedMb : 0,
      eluPct: typeof data.eventLoopUtilization === 'number' ? data.eventLoopUtilization : 0,
    };
    setSamples((prev) => [...prev.slice(-19), nextPoint]);
  }, [data]);

  const openPolicyDrawer = useCallback(() => {
    setFormEnabled(data?.notifyConfig?.enabled ?? true);
    setFormOnStart(data?.notifyConfig?.notifyOnStart ?? true);
    setFormOnRestart(data?.notifyConfig?.notifyOnRestart ?? true);
    setFormOnCrash(data?.notifyConfig?.notifyOnCrash ?? true);
    setFormHeapWarn(String(data?.alertPolicy?.heapWarnPercent ?? 85));
    setFormRssWarn(String(data?.alertPolicy?.rssWarnMb ?? 1024));
    setFormElWarn(String(data?.alertPolicy?.eventLoopWarnMs ?? 50));
    setPolicyError(null);
    setDrawerOpen(true);
  }, [data]);

  const handleSavePolicy = useCallback(async () => {
    setSavingPolicy(true);
    setPolicyError(null);
    try {
      const updated = await pluginRpc<ProcessMonitorConsoleSnapshot>(pluginId, 'update-policy', {
        enabled: formEnabled,
        notifyOnStart: formOnStart,
        notifyOnRestart: formOnRestart,
        notifyOnCrash: formOnCrash,
        heapWarnPercent: Number(formHeapWarn) || 85,
        rssWarnMb: Number(formRssWarn) || 1024,
        eventLoopWarnMs: Number(formElWarn) || 50,
      });
      mutate(updated);
      setDrawerOpen(false);
      toast(isZh ? '告警阈值与通知策略已更新' : 'Alert policy updated');
    } catch (caught) {
      setPolicyError(caught instanceof Error ? caught : new Error(String(caught)));
    } finally {
      setSavingPolicy(false);
    }
  }, [pluginId, formEnabled, formOnStart, formOnRestart, formOnCrash, formHeapWarn, formRssWarn, formElWarn, mutate, toast, isZh]);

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
    refresh: refreshProps,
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
      description: isZh ? '已写入持久化状态文件并按策略触发通知' : 'Recorded in process-state.json and evaluated for alerts',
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
  const arrayBuffersMb = typeof data.arrayBuffersMb === 'number' ? data.arrayBuffersMb : 0;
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
  const cpuPct = typeof data.cpuUsagePct === 'number' ? data.cpuUsagePct : 0;
  const cpuCores = typeof data.cpuCores === 'number' ? data.cpuCores : 1;
  const eluPct = typeof data.eventLoopUtilization === 'number' ? data.eventLoopUtilization : 0;
  const elDelayMs = typeof data.eventLoopDelayMs === 'number' ? data.eventLoopDelayMs : 0;

  const heapWarnPercent = data.alertPolicy?.heapWarnPercent ?? 85;
  const rssWarnMb = data.alertPolicy?.rssWarnMb ?? 1024;
  const eventLoopWarnMs = data.alertPolicy?.eventLoopWarnMs ?? 50;

  const notifyConfig = data.notifyConfig;
  const notifyEnabled = notifyConfig?.enabled ?? true;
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
  const heapSpaces = Array.isArray(data.heapSpaces) ? data.heapSpaces : [];

  const overThreshold = heapRatio >= heapWarnPercent || rssMb >= rssWarnMb || elDelayMs >= eventLoopWarnMs;
  const heroStatus: WorkbenchHeroStatus = !notifyEnabled
    ? { label: isZh ? '监控已暂停' : 'Monitor Paused', tone: 'idle', pulse: false }
    : data.healthy === false || overThreshold
      ? { label: isZh ? '资源需关注' : 'Attention Needed', tone: 'warning', pulse: true }
      : { label: isZh ? '健康运行' : 'Healthy', tone: 'online', pulse: true };

  const heroMetrics: WorkbenchHeroMetric[] = [
    {
      label: isZh ? 'CPU 占用' : 'CPU Usage',
      value: `${cpuPct.toFixed(1)}%`,
      hint: `${cpuLoadAvg[0] ?? 0} load · ${cpuCores} ${isZh ? '核' : 'cores'}`,
      tone: cpuPct > 80 ? 'warning' : 'primary',
    },
    {
      label: isZh ? '内存 RSS' : 'Memory RSS',
      value: `${rssMb} MB`,
      hint: `${isZh ? '阈值' : 'Limit'} ${rssWarnMb} MB · Ext ${externalMb} MB`,
      tone: rssMb >= rssWarnMb ? 'danger' : rssMb >= rssWarnMb * 0.8 ? 'warning' : 'default',
    },
    {
      label: isZh ? '堆使用' : 'Heap Used',
      value: `${heapUsedMb} / ${heapTotalMb} MB`,
      hint: `${heapRatio}% (${isZh ? '阈值' : 'Warn'} ${heapWarnPercent}%)`,
      tone: heapRatio >= heapWarnPercent ? 'danger' : heapRatio >= heapWarnPercent * 0.85 ? 'warning' : 'primary',
    },
    {
      label: isZh ? '本次运行时长' : 'Current Uptime',
      value: uptimeDisplay,
      hint: `${isZh ? '累计' : 'Total'} ${totalUptimeDisplay}`,
      tone: data.healthy === false ? 'warning' : 'success',
    },
  ];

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
    {
      key: 'restartsCrashes',
      label: isZh ? '重启 / 崩溃计数' : 'Restarts / Crashes',
      value: `${restartCount} / ${crashCount}`,
      hint: isZh ? `近24h: ${restartsLast24h} 重启 / ${crashesLast24h} 崩溃` : `24h: ${restartsLast24h} restarts / ${crashesLast24h} crashes`,
    },
  ];

  const eventLoopKv: KeyValueItem[] = [
    { key: 'elu', label: isZh ? '事件循环利用率 (ELU)' : 'Event Loop Utilization', value: `${eluPct.toFixed(1)}%` },
    { key: 'elLag', label: isZh ? '估算调度延迟' : 'Estimated Delay', value: `${elDelayMs.toFixed(2)} ms` },
    { key: 'ext', label: isZh ? 'C++ 外部内存' : 'External Memory', value: `${externalMb} MB` },
    { key: 'ab', label: 'ArrayBuffers', value: `${arrayBuffersMb} MB` },
    { key: 'maxRss', label: isZh ? '峰值驻留内存 (MaxRSS)' : 'Peak MaxRSS', value: `${data.resourceUsage?.maxRssMb ?? rssMb} MB` },
    {
      key: 'ctx',
      label: isZh ? '上下文切换 (自愿 / 抢占)' : 'Context Switches',
      value: `${data.resourceUsage?.voluntaryContextSwitches ?? 0} / ${data.resourceUsage?.involuntaryContextSwitches ?? 0}`,
    },
    {
      key: 'heapLimit',
      label: isZh ? 'V8 堆上限' : 'V8 Heap Limit',
      value: `${data.heapStats?.heapSizeLimitMb ?? heapTotalMb} MB`,
    },
    {
      key: 'malloc',
      label: isZh ? '原生堆分配 / 峰值' : 'Malloced / Peak',
      value: `${data.heapStats?.mallocedMemoryMb ?? 0} / ${data.heapStats?.peakMallocedMemoryMb ?? 0} MB`,
    },
    {
      key: 'contexts',
      label: isZh ? 'V8 上下文 (活跃 / 游离)' : 'V8 Contexts (Native / Detached)',
      value: `${data.heapStats?.nativeContexts ?? 0} / ${data.heapStats?.detachedContexts ?? 0}`,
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
    {
      key: 'thresholds',
      label: isZh ? '资源告警阈值' : 'Alert Thresholds',
      value: `Heap ≥ ${heapWarnPercent}% · RSS ≥ ${rssWarnMb} MB · EL ≥ ${eventLoopWarnMs} ms`,
    },
  ];

  const cpuSeries = samples.map((item) => item.cpuPct);
  const rssSeries = samples.map((item) => item.rssMb);
  const heapSeries = samples.map((item) => item.heapMb);
  const eluSeries = samples.map((item) => item.eluPct);

  return (
    <ContentStack gap="section" className="zhin-pm-wb">
      <style>{processMonitorStyles}</style>

      <WorkbenchHero
        tone="cyan"
        icon={<Activity />}
        title={isZh ? '进程监控工作台' : 'Process Monitor Workbench'}
        subtitle={
          isZh
            ? '实时资源遥测、事件循环与 GC 诊断、历史重启崩溃时间线与告警策略管理'
            : 'Live process telemetry, event loop & GC diagnostics, restart timeline, and alert policy'
        }
        status={heroStatus}
        badges={(
          <>
            <Badge variant="outline">PID {data.pid ?? '-'}</Badge>
            <Badge variant="neutral">{data.nodeVersion || 'Node.js'}</Badge>
            <Badge variant={data.startReason === 'crash' ? 'destructive' : 'info'}>
              {formatReasonLabel(data.startReason, isZh)}
            </Badge>
          </>
        )}
        actions={(
          <>
            <Button
              type="button"
              variant="white"
              size="sm"
              loading={manualRefreshing}
              onClick={() => void handleRefreshSnapshot()}
              className="console-touch"
            >
              <RefreshCw />
              {isZh ? '刷新快照' : 'Refresh Snapshot'}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={openPolicyDrawer}
              className="console-touch"
            >
              <SlidersHorizontal />
              {isZh ? '告警阈值配置' : 'Alert Policy'}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              loading={testingNotify}
              onClick={() => void handleTestNotify()}
              className="console-touch"
            >
              <Send />
              {isZh ? '测试告警' : 'Test Alert'}
            </Button>
          </>
        )}
        metrics={heroMetrics}
      />

      {!hasShell ? (
        <div className="zhin-pm-card-head-row">
          <RefreshControl {...refreshProps} />
        </div>
      ) : null}

      {error || actionError ? (
        <ErrorAlert
          error={(actionError ?? error)?.message ?? (isZh ? '请求失败' : 'Request failed')}
          onRetry={() => void handleRefreshSnapshot()}
        />
      ) : null}

      <Tabs value={activeTab} onValueChange={(next) => setActiveTab(next as ProcessMonitorTab)}>
        <TabsList>
          <TabsTrigger value="resources">
            {isZh ? '资源趋势与实时指标' : 'Resources & Telemetry'}
          </TabsTrigger>
          <TabsTrigger value="eventloop">
            {isZh ? '事件循环与 GC' : 'Event Loop & GC'}
          </TabsTrigger>
          <TabsTrigger value="diagnostics">
            {isZh ? '累积统计与诊断' : 'Cumulative & Diagnostics'}
            {eventsTotal > 0 ? <Badge variant="neutral">{eventsTotal}</Badge> : null}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="resources">
          <ContentStack gap="stack">
            <Card>
              <CardHeader>
                <div className="zhin-pm-card-head-row">
                  <div className="zhin-pm-card-identity">
                    <Tile tone={4} size="sm">
                      <Cpu />
                    </Tile>
                    <div>
                      <CardTitle>{isZh ? '实时资源负载与采样趋势' : 'Live Resource Load & Sample Trends'}</CardTitle>
                      <CardDescription>
                        {isZh
                          ? '随轮询周期累积内存与 CPU 变化轨迹，对比设定告警阈值'
                          : 'Tracks CPU, RSS, heap, and host memory utilization against configured thresholds'}
                      </CardDescription>
                    </div>
                  </div>
                  <Badge variant="outline">
                    {isZh ? `已采集 ${samples.length} 个样本` : `${samples.length} sample(s)`}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent>
                <Grid min="15rem">
                  <div className="zhin-pm-meter-card">
                    <div className="zhin-pm-meter-head">
                      <span className="zhin-pm-meter-title">
                        <Cpu className="size-4" />
                        {isZh ? 'CPU 综合占用' : 'CPU Utilization'}
                      </span>
                      <span className="zhin-pm-meter-value">{cpuPct.toFixed(1)}%</span>
                    </div>
                    <ProgressMeter
                      value={cpuPct}
                      max={100}
                      tone={cpuPct > 80 ? 'warning' : 'primary'}
                      label={isZh ? 'CPU 使用率' : 'CPU usage'}
                    />
                    <div className="zhin-pm-spark-row">
                      <span className="zhin-pm-muted-note">
                        Load: {cpuLoadAvg.length > 0 ? cpuLoadAvg.join(' / ') : '-'}
                      </span>
                      {cpuSeries.length >= 2 ? <Sparkline values={cpuSeries} tone="primary" /> : null}
                    </div>
                  </div>

                  <div className="zhin-pm-meter-card">
                    <div className="zhin-pm-meter-head">
                      <span className="zhin-pm-meter-title">
                        <MemoryStick className="size-4" />
                        {isZh ? '进程常驻内存 (RSS)' : 'Process RSS'}
                      </span>
                      <span className="zhin-pm-meter-value">{rssMb} MB</span>
                    </div>
                    <ProgressMeter
                      value={rssMb}
                      max={Math.max(rssWarnMb, 1)}
                      tone={rssMb >= rssWarnMb ? 'danger' : rssMb >= rssWarnMb * 0.8 ? 'warning' : 'success'}
                      showValue
                      label={isZh ? 'RSS 占阈值比例' : 'RSS vs limit'}
                    />
                    <div className="zhin-pm-spark-row">
                      <span className="zhin-pm-muted-note">
                        {isZh ? `告警阈值 ${rssWarnMb} MB` : `Threshold ${rssWarnMb} MB`}
                      </span>
                      {rssSeries.length >= 2 ? <Sparkline values={rssSeries} tone="success" /> : null}
                    </div>
                  </div>

                  <div className="zhin-pm-meter-card">
                    <div className="zhin-pm-meter-head">
                      <span className="zhin-pm-meter-title">
                        <HardDrive className="size-4" />
                        {isZh ? 'V8 堆内存使用率' : 'V8 Heap Utilization'}
                      </span>
                      <span className="zhin-pm-meter-value">{heapRatio}%</span>
                    </div>
                    <ProgressMeter
                      value={heapUsedMb}
                      max={Math.max(heapTotalMb, 1)}
                      tone={heapRatio >= heapWarnPercent ? 'danger' : heapRatio >= heapWarnPercent * 0.85 ? 'warning' : 'primary'}
                      showValue
                      label={isZh ? 'V8 堆内存' : 'V8 heap'}
                    />
                    <div className="zhin-pm-spark-row">
                      <span className="zhin-pm-muted-note">
                        {heapUsedMb} / {heapTotalMb} MB
                      </span>
                      {heapSeries.length >= 2 ? <Sparkline values={heapSeries} tone="warning" /> : null}
                    </div>
                  </div>

                  <div className="zhin-pm-meter-card">
                    <div className="zhin-pm-meter-head">
                      <span className="zhin-pm-meter-title">
                        <Gauge className="size-4" />
                        {isZh ? '宿主机内存压力' : 'Host Memory Pressure'}
                      </span>
                      <span className="zhin-pm-meter-value">{sysRatio}%</span>
                    </div>
                    <ProgressMeter
                      value={sysUsedMb}
                      max={Math.max(systemTotalMemMb, 1)}
                      tone={sysRatio > 90 ? 'danger' : sysRatio > 75 ? 'warning' : 'neutral'}
                      showValue
                      label={isZh ? '宿主机内存' : 'Host memory'}
                    />
                    <div className="zhin-pm-spark-row">
                      <span className="zhin-pm-muted-note">
                        {sysUsedMb} / {systemTotalMemMb} MB
                      </span>
                      {eluSeries.length >= 2 ? <Sparkline values={eluSeries} tone="primary" /> : null}
                    </div>
                  </div>
                </Grid>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <div className="zhin-pm-card-head-row">
                  <div className="zhin-pm-card-identity">
                    <Tile tone={1} size="sm">
                      <Activity />
                    </Tile>
                    <div>
                      <CardTitle>{isZh ? '运行环境元数据与累积摘要' : 'Runtime Metadata & Cumulative Summary'}</CardTitle>
                      <CardDescription>
                        {isZh ? '主机标识、Node 版本及本进程与跨重启累计计数' : 'Host fingerprint, Node version, and cumulative process counters'}
                      </CardDescription>
                    </div>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <KeyValueList items={runtimeKv} columns={3} />
              </CardContent>
            </Card>
          </ContentStack>
        </TabsContent>

        <TabsContent value="eventloop">
          <Grid min="22rem">
            <Card>
              <CardHeader>
                <div className="zhin-pm-card-identity">
                  <Tile tone={4} size="sm">
                    <Gauge />
                  </Tile>
                  <div>
                    <CardTitle>{isZh ? '事件循环与原生资源指标' : 'Event Loop & Resource Telemetry'}</CardTitle>
                    <CardDescription>
                      {isZh
                        ? '监控事件循环阻塞风险、原生缓冲区与系统调度切换'
                        : 'Event loop utilization, scheduling delay, external buffers, and context switches'}
                    </CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <ContentStack gap="stack">
                  <div className="zhin-pm-meter-card">
                    <div className="zhin-pm-meter-head">
                      <span className="zhin-pm-meter-title">
                        {isZh ? '事件循环利用率 (ELU)' : 'Event Loop Utilization'}
                      </span>
                      <span className="zhin-pm-meter-value">{eluPct.toFixed(1)}%</span>
                    </div>
                    <ProgressMeter
                      value={eluPct}
                      max={100}
                      tone={elDelayMs >= eventLoopWarnMs ? 'danger' : eluPct > 70 ? 'warning' : 'success'}
                      label={isZh ? '事件循环利用率' : 'ELU'}
                    />
                    <span className="zhin-pm-muted-note">
                      {isZh ? `估算调度延迟 ${elDelayMs.toFixed(2)} ms（阈值 ${eventLoopWarnMs} ms）` : `Estimated lag ${elDelayMs.toFixed(2)} ms (limit ${eventLoopWarnMs} ms)`}
                    </span>
                  </div>
                  <KeyValueList items={eventLoopKv} columns={2} />
                </ContentStack>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <div className="zhin-pm-card-identity">
                  <Tile tone={2} size="sm">
                    <HardDrive />
                  </Tile>
                  <div>
                    <CardTitle>{isZh ? 'V8 堆空间分区与 GC 分布' : 'V8 Heap Spaces & GC Breakdown'}</CardTitle>
                    <CardDescription>
                      {isZh
                        ? '新生代、老生代、代码区等 V8 内存池占用与可用容量'
                        : 'Allocated vs used sizes across V8 new/old/code heap spaces'}
                    </CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                {heapSpaces.length > 0 ? (
                  <Table density="compact">
                    <TableHeader>
                      <TableRow>
                        <TableHead>{isZh ? '内存空间' : 'Space'}</TableHead>
                        <TableHead numeric>{isZh ? '已用 (MB)' : 'Used'}</TableHead>
                        <TableHead numeric>{isZh ? '已分配 (MB)' : 'Size'}</TableHead>
                        <TableHead>{isZh ? '占用率' : 'Usage'}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {heapSpaces.map((space) => (
                        <TableRow key={space.name}>
                          <TableCell><CodeText>{space.name}</CodeText></TableCell>
                          <TableCell numeric>{space.usedMb}</TableCell>
                          <TableCell numeric>{space.sizeMb}</TableCell>
                          <TableCell>
                            <ProgressMeter
                              value={space.usedMb}
                              max={Math.max(space.sizeMb, 0.1)}
                              tone={space.sizeMb > 0 && space.usedMb / space.sizeMb > 0.85 ? 'warning' : 'primary'}
                              showValue
                              label={space.name}
                            />
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                ) : (
                  <EmptyState
                    compact
                    icon={HardDrive}
                    title={isZh ? '暂无 V8 堆空间采样' : 'No V8 heap space metrics'}
                    description={isZh ? '刷新实时快照后即可展示各 V8 堆分区容量明细。' : 'Refresh snapshot to inspect V8 heap spaces.'}
                  />
                )}
              </CardContent>
            </Card>
          </Grid>
        </TabsContent>

        <TabsContent value="diagnostics">
          <Grid min="22rem">
            <Card>
              <CardHeader>
                <div className="zhin-pm-card-head-row">
                  <div className="zhin-pm-card-identity">
                    <Tile tone={4} size="sm">
                      <RotateCcw />
                    </Tile>
                    <div>
                      <CardTitle>{isZh ? '累积统计与重启时间线' : 'Cumulative Stats & Restart Timeline'}</CardTitle>
                      <CardDescription>
                        {isZh
                          ? `近 30 天记录共 ${eventsTotal} 条${data.eventsSince ? `（自 ${data.eventsSince}）` : ''}`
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
                <ContentStack gap="stack">
                  <KeyValueList
                    columns={2}
                    items={[
                      {
                        key: 'currentRun',
                        label: isZh ? '本次运行时长' : 'Current Uptime',
                        value: uptimeDisplay,
                      },
                      {
                        key: 'totalRun',
                        label: isZh ? '历史累计运行' : 'Cumulative Uptime',
                        value: totalUptimeDisplay,
                        hint: `${isZh ? '自' : 'Since'} ${sinceText}`,
                      },
                      {
                        key: 'restartCrash',
                        label: isZh ? '重启 / 崩溃计数' : 'Restarts / Crashes',
                        value: `${restartCount} / ${crashCount}`,
                        hint: isZh
                          ? `近24h: 重启 ${restartsLast24h} · 崩溃 ${crashesLast24h}`
                          : `24h: ${restartsLast24h} restarts · ${crashesLast24h} crashes`,
                      },
                    ]}
                  />
                  <Separator />
                  {timelineItems.length > 0 ? (
                    <Timeline items={timelineItems} />
                  ) : (
                    <EmptyState
                      icon={ShieldCheck}
                      title={isZh ? '暂无重启或崩溃事件' : 'No restart or crash events'}
                      description={
                        isZh
                          ? '进程运行平稳，如发生重启或异常退出将按倒序显示于此。'
                          : 'Process has been stable. Restarts or crashes appear here in reverse chronological order.'
                      }
                    />
                  )}
                </ContentStack>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <div className="zhin-pm-card-head-row">
                  <div className="zhin-pm-card-identity">
                    <Tile tone={1} size="sm">
                      <Bell />
                    </Tile>
                    <div>
                      <CardTitle>{isZh ? '告警策略与 Webhook 通道' : 'Alert Policy & Webhook Channels'}</CardTitle>
                      <CardDescription>
                        {isZh ? 'Webhook URL 敏感参数已自动脱敏展示' : 'Sensitive webhook parameters are masked automatically'}
                      </CardDescription>
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={openPolicyDrawer}
                    className="console-touch"
                  >
                    <SlidersHorizontal />
                    {isZh ? '编辑策略' : 'Edit Policy'}
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                <ContentStack gap="stack">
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
                      <div className="zhin-pm-banner-stack">
                        <span className="zhin-pm-banner-title">
                          {isZh ? '最近一次测试通知：' : 'Last test alert: '}
                          {activeTestResult.message}
                        </span>
                        <span className="zhin-pm-muted-note">
                          {formatIsoTime(activeTestResult.testedAt)}
                        </span>
                      </div>
                    </Banner>
                  ) : null}
                </ContentStack>
              </CardContent>
              <CardFooter>
                <div className="zhin-pm-footer-row">
                  <span className="zhin-pm-muted-note">
                    {isZh ? `共 ${notifyChannelsCount} 个通道，点击右侧按钮发送测试载荷` : `${notifyChannelsCount} channel(s) configured`}
                  </span>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    loading={testingNotify}
                    onClick={() => void handleTestNotify()}
                    className="console-touch"
                  >
                    <Send />
                    {isZh ? '测试告警通知' : 'Send Test Alert'}
                  </Button>
                </div>
              </CardFooter>
            </Card>
          </Grid>
        </TabsContent>
      </Tabs>

      <WorkbenchDrawer
        open={drawerOpen}
        onOpenChange={(open) => {
          if (!savingPolicy) setDrawerOpen(open);
        }}
        title={isZh ? '编辑告警阈值与通知策略' : 'Edit Alert Thresholds & Policy'}
        description={
          isZh
            ? '调整运行时内存/事件循环告警阈值及各生命周期事件通知开关（即时生效）。'
            : 'Configure runtime memory/event-loop alert thresholds and lifecycle notification switches.'
        }
        footer={(
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={savingPolicy}
              onClick={() => setDrawerOpen(false)}
              className="console-touch"
            >
              {isZh ? '取消' : 'Cancel'}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              loading={savingPolicy}
              onClick={() => void handleSavePolicy()}
              className="console-touch"
            >
              {isZh ? '保存配置' : 'Save Policy'}
            </Button>
          </>
        )}
      >
        <ContentStack gap="stack">
          {policyError ? <ErrorAlert error={policyError.message} /> : null}

          <div className="zhin-pm-switch-row">
            <div className="zhin-pm-switch-copy">
              <span className="zhin-pm-switch-title">{isZh ? '监控总开关' : 'Monitor Enabled'}</span>
              <span className="zhin-pm-switch-desc">
                {isZh ? '停用后暂停状态健康告警' : 'Disable to pause health alert evaluation'}
              </span>
            </div>
            <Switch
              checked={formEnabled}
              aria-label={isZh ? '监控总开关' : 'Monitor Enabled'}
              onCheckedChange={setFormEnabled}
            />
          </div>

          <div className="zhin-pm-switch-row">
            <div className="zhin-pm-switch-copy">
              <span className="zhin-pm-switch-title">{isZh ? '首次启动通知' : 'Notify on Start'}</span>
              <span className="zhin-pm-switch-desc">
                {isZh ? '进程正常冷启动时推送事件' : 'Send webhook notice on cold start'}
              </span>
            </div>
            <Switch
              checked={formOnStart}
              aria-label={isZh ? '首次启动通知' : 'Notify on Start'}
              onCheckedChange={setFormOnStart}
            />
          </div>

          <div className="zhin-pm-switch-row">
            <div className="zhin-pm-switch-copy">
              <span className="zhin-pm-switch-title">{isZh ? '有序重启通知' : 'Notify on Restart'}</span>
              <span className="zhin-pm-switch-desc">
                {isZh ? '收到 SIGTERM/SIGINT 后拉起时推送' : 'Notify when relaunched after graceful exit'}
              </span>
            </div>
            <Switch
              checked={formOnRestart}
              aria-label={isZh ? '有序重启通知' : 'Notify on Restart'}
              onCheckedChange={setFormOnRestart}
            />
          </div>

          <div className="zhin-pm-switch-row">
            <div className="zhin-pm-switch-copy">
              <span className="zhin-pm-switch-title">{isZh ? '异常崩溃告警' : 'Notify on Crash'}</span>
              <span className="zhin-pm-switch-desc">
                {isZh ? '检测到异常退出并恢复后立即告警' : 'Alert immediately upon crash recovery'}
              </span>
            </div>
            <Switch
              checked={formOnCrash}
              aria-label={isZh ? '异常崩溃告警' : 'Notify on Crash'}
              onCheckedChange={setFormOnCrash}
            />
          </div>

          <Separator />

          <FormField
            label={isZh ? '堆内存告警阈值 (%)' : 'Heap Warning Threshold (%)'}
            hint={isZh ? '范围 10% – 99%，超出后 Hero 状态转为关注' : 'Range 10% – 99%'}
            htmlFor="pm-heap-warn"
          >
            <Input
              id="pm-heap-warn"
              type="number"
              min={10}
              max={99}
              value={formHeapWarn}
              onChange={(e) => setFormHeapWarn(e.target.value)}
            />
          </FormField>

          <FormField
            label={isZh ? 'RSS 内存告警阈值 (MB)' : 'RSS Memory Threshold (MB)'}
            hint={isZh ? '范围 64 – 65536 MB' : 'Range 64 – 65536 MB'}
            htmlFor="pm-rss-warn"
          >
            <Input
              id="pm-rss-warn"
              type="number"
              min={64}
              max={65536}
              value={formRssWarn}
              onChange={(e) => setFormRssWarn(e.target.value)}
            />
          </FormField>

          <FormField
            label={isZh ? '事件循环延迟阈值 (ms)' : 'Event Loop Delay Threshold (ms)'}
            hint={isZh ? '范围 1 – 10000 ms' : 'Range 1 – 10000 ms'}
            htmlFor="pm-el-warn"
          >
            <Input
              id="pm-el-warn"
              type="number"
              min={1}
              max={10000}
              value={formElWarn}
              onChange={(e) => setFormElWarn(e.target.value)}
            />
          </FormField>
        </ContentStack>
      </WorkbenchDrawer>
    </ContentStack>
  );
}
