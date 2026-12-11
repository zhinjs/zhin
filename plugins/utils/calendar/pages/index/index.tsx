import React, { useCallback, useMemo, useState } from 'react';
import {
  Calendar,
  CalendarClock,
  CheckCircle2,
  Cloud,
  Link2,
  MapPin,
  Plus,
  RefreshCw,
  Trash2,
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
  ConfirmDialog,
  ContentStack,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  ErrorAlert,
  FormField,
  Grid,
  Input,
  ListGroup,
  ListRow,
  LoadingBlock,
  RefreshControl,
  Segmented,
  SelectField,
  StatCard,
  StatGrid,
  StatusBadge,
  Textarea,
  Tile,
  usePageChrome,
  useToast,
} from '@zhin.js/console-ui';
import type {
  CalendarConsoleEventItem,
  CalendarConsoleStatus,
  CalendarConsoleSyncResult,
} from '../../src/console.js';

export const meta = definePage({
  title: '日历日程',
  titleI18n: { en: 'Calendar' },
  icon: 'Calendar',
  order: 53,
  requiredPermissions: ['calendar:read'],
  keywords: {
    'zh-CN': ['日程', '日历', 'CalDAV', 'Google 日历', 'Outlook'],
    en: ['schedule', 'events', 'caldav', 'google calendar', 'outlook'],
  },
});

type EventBucket = 'today' | 'week' | 'later';

function formatLocalToday(timezone?: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || undefined,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const y = parts.find(p => p.type === 'year')?.value ?? '';
    const m = parts.find(p => p.type === 'month')?.value ?? '';
    const d = parts.find(p => p.type === 'day')?.value ?? '';
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // Fallback to UTC date below when timezone is invalid
  }
  return new Date().toISOString().slice(0, 10);
}

function addDaysToIso(isoDate: string, days: number): string {
  const parsed = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

function bucketForDate(dateStr: string, todayIso: string): EventBucket {
  if (dateStr === todayIso) return 'today';
  const weekLimit = addDaysToIso(todayIso, 7);
  if (dateStr > todayIso && dateStr <= weekLimit) return 'week';
  return 'later';
}

function repeatLabel(repeat: string, isZh: boolean): string {
  switch (repeat) {
    case 'daily':
      return isZh ? '每天' : 'Daily';
    case 'weekly':
      return isZh ? '每周' : 'Weekly';
    case 'monthly':
      return isZh ? '每月' : 'Monthly';
    case 'yearly':
      return isZh ? '每年' : 'Yearly';
    default:
      return '';
  }
}

function formatSyncTime(iso?: string): string {
  if (!iso) return '-';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString();
}

export interface CalendarWorkbenchProps {
  readonly initialStatus?: CalendarConsoleStatus;
  readonly initialEvents?: CalendarConsoleSyncResult;
}

export default function CalendarWorkbench({ initialStatus, initialEvents }: CalendarWorkbenchProps = {}) {
  const { locale } = useLocale();
  const isZh = locale === 'zh-CN';
  const { toast } = useToast();

  const [pollMs, setPollMs] = useState(0);
  const [scope, setScope] = useState<'upcoming' | 'all'>('upcoming');
  const [syncing, setSyncing] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(() => formatLocalToday());
  const [time, setTime] = useState('09:00');
  const [repeat, setRepeat] = useState('none');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<CalendarConsoleEventItem | null>(null);
  const [actionError, setActionError] = useState<Error | null>(null);

  const resolvedId = resolveSyncPluginId();
  const pluginId = resolvedId === 'unknown' ? 'calendar' : resolvedId;

  const {
    state: statusState,
    data: queriedStatus,
    error: statusError,
    refresh: refreshStatus,
    mutate: mutateStatus,
  } = usePluginData<CalendarConsoleStatus>('status', undefined, { pollMs });

  const syncParams = useMemo(() => ({ scope }), [scope]);
  const {
    state: syncState,
    data: queriedSync,
    error: syncError,
    lastSuccessAt,
    refreshing,
    refresh: refreshSync,
    mutate: mutateSync,
  } = usePluginData<CalendarConsoleSyncResult>('sync', syncParams, { pollMs });

  const status = queriedSync?.status ?? queriedStatus ?? initialEvents?.status ?? initialStatus;
  const syncData = queriedSync ?? initialEvents;

  const handleSyncNow = useCallback(async (nextScope?: 'upcoming' | 'all') => {
    const activeScope = nextScope ?? scope;
    setSyncing(true);
    setActionError(null);
    try {
      const fresh = await pluginRpc<CalendarConsoleSyncResult>(pluginId, 'sync', { scope: activeScope });
      mutateSync(fresh);
      mutateStatus(fresh.status);
      toast(isZh ? `已同步 ${fresh.totalCount} 条日程` : `Synced ${fresh.totalCount} event(s)`);
    } catch (caught) {
      setActionError(caught instanceof Error ? caught : new Error(String(caught)));
    } finally {
      setSyncing(false);
    }
  }, [pluginId, scope, mutateSync, mutateStatus, toast, isZh]);

  const handleCreateEvent = useCallback(async () => {
    if (!title.trim() || !date.trim()) return;
    setCreating(true);
    setActionError(null);
    try {
      await pluginRpc(pluginId, 'create', {
        title: title.trim(),
        date: date.trim(),
        time: time.trim() || '09:00',
        repeat,
        ...(location.trim() ? { location: location.trim() } : {}),
        ...(description.trim() ? { description: description.trim() } : {}),
      });
      setCreateOpen(false);
      setTitle('');
      setLocation('');
      setDescription('');
      setRepeat('none');
      await handleSyncNow(scope);
      toast(isZh ? '日程已创建' : 'Event created');
    } catch (caught) {
      setActionError(caught instanceof Error ? caught : new Error(String(caught)));
    } finally {
      setCreating(false);
    }
  }, [pluginId, title, date, time, repeat, location, description, scope, handleSyncNow, toast, isZh]);

  const handleConfirmDelete = useCallback(async () => {
    if (!deleteTarget) return;
    await pluginRpc(pluginId, 'delete', { id: deleteTarget.id });
    setDeleteTarget(null);
    await handleSyncNow(scope);
    toast(isZh ? '日程已删除' : 'Event deleted');
  }, [deleteTarget, pluginId, scope, handleSyncNow, toast, isZh]);

  const refreshProps = useMemo(
    () => ({
      onRefresh: async () => {
        await Promise.all([refreshStatus(), refreshSync()]);
      },
      updatedAt: lastSuccessAt,
      refreshing: refreshing || syncing,
      intervalMs: pollMs,
      onIntervalChange: setPollMs,
    }),
    [refreshStatus, refreshSync, lastSuccessAt, refreshing, syncing, pollMs],
  );

  const hasShell = usePageChrome({
    title: isZh ? '日历与日程工作台' : 'Calendar Workbench',
    description: isZh
      ? '聚合 CalDAV、Google Calendar、Outlook 与控制台本地日程，按天/周分组展示与调度'
      : 'Unified schedule across CalDAV, Google, Outlook, and local events',
    refresh: refreshProps,
    actions: (
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" loading={syncing} onClick={() => void handleSyncNow()}>
          <RefreshCw />
          {isZh ? '刷新同步' : 'Sync Now'}
        </Button>
        <Button size="sm" variant="primary" onClick={() => setCreateOpen(true)}>
          <Plus />
          {isZh ? '新建日程' : 'New Event'}
        </Button>
      </div>
    ),
  });

  if ((statusState === 'loading' || syncState === 'loading') && !status) {
    return <LoadingBlock label={isZh ? '正在同步日历后端与日程...' : 'Syncing calendar providers and events...'} />;
  }

  if (!status) {
    const activeErr = statusError ?? syncError ?? actionError;
    return (
      <ErrorAlert
        error={activeErr ? activeErr.message : (isZh ? '日历状态暂不可用' : 'Calendar unavailable')}
        onRetry={() => void refreshStatus()}
      />
    );
  }

  const events = syncData?.events ?? status.events ?? [];
  const todayIso = formatLocalToday(status.timezone);
  const grouped: Record<EventBucket, CalendarConsoleEventItem[]> = {
    today: [],
    week: [],
    later: [],
  };
  for (const ev of events) {
    grouped[bucketForDate(ev.date, todayIso)].push(ev);
  }

  const connections = status.connections ?? [];
  const configuredCount = connections.filter(c => c.id !== 'local' && c.configured).length;
  const bucketSections: Array<{ readonly key: EventBucket; readonly title: string; readonly tone: 1 | 2 | 4 | 'neutral' }> = [
    { key: 'today', title: isZh ? `今天 (${todayIso})` : `Today (${todayIso})`, tone: 4 },
    { key: 'week', title: isZh ? '本周内（未来 7 天）' : 'This Week (Next 7 Days)', tone: 1 },
    { key: 'later', title: scope === 'all' ? (isZh ? '后续与历史日程' : 'Later & Past') : (isZh ? '后续日程' : 'Upcoming Later'), tone: 'neutral' },
  ];

  return (
    <ContentStack>
      {!hasShell ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <RefreshControl {...refreshProps} />
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" loading={syncing} onClick={() => void handleSyncNow()}>
              <RefreshCw />
              {isZh ? '刷新同步' : 'Sync Now'}
            </Button>
            <Button size="sm" variant="primary" onClick={() => setCreateOpen(true)}>
              <Plus />
              {isZh ? '新建日程' : 'New Event'}
            </Button>
          </div>
        </div>
      ) : null}

      {statusError || syncError || actionError ? (
        <ErrorAlert
          error={(actionError ?? syncError ?? statusError)?.message ?? (isZh ? '操作提示' : 'Request failed')}
          onRetry={() => void handleSyncNow()}
        />
      ) : null}

      {syncData?.syncError ? (
        <Banner tone="warn">
          {isZh ? `远端日历同步提示：${syncData.syncError}` : `Remote provider sync note: ${syncData.syncError}`}
        </Banner>
      ) : null}

      <StatGrid label={isZh ? '日历概览指标' : 'Calendar Overview'}>
        <StatCard
          icon={Cloud}
          label={isZh ? '当前日历后端' : 'Active Backend'}
          value={status.provider === 'none' ? (isZh ? '本地草稿' : 'Local') : status.provider}
          badge={
            <StatusBadge status={status.ready ? 'ok' : 'warn'}>
              {status.ready ? (isZh ? '已连接' : 'Connected') : (isZh ? '仅本地' : 'Local Only')}
            </StatusBadge>
          }
          sub={`${status.timezone} · ${status.workingHours}`}
        />

        <StatCard
          icon={CalendarClock}
          label={isZh ? '当前日程总数' : 'Visible Events'}
          value={events.length}
          unit={isZh ? '条' : 'items'}
          sub={
            isZh
              ? `今天 ${grouped.today.length} · 本周 ${grouped.week.length} · 后续 ${grouped.later.length}`
              : `Today ${grouped.today.length} · Week ${grouped.week.length} · Later ${grouped.later.length}`
          }
        />

        <StatCard
          icon={CheckCircle2}
          label={isZh ? '已配置外部后端' : 'Configured Backends'}
          value={configuredCount}
          unit={isZh ? '个' : 'backends'}
          sub={
            connections.filter(c => c.id !== 'local' && c.configured).map(c => c.label).join(' · ')
            || (isZh ? '可在插件配置中启用 OAuth / CalDAV' : 'Enable Google, Outlook or CalDAV in config')
          }
        />

        <StatCard
          icon={Link2}
          label={isZh ? '最近同步 & 回调' : 'Last Sync & Callback'}
          value={formatSyncTime(syncData?.syncedAt ?? status.lastSyncedAt)}
          sub={status.oauthCallbackPath}
        />
      </StatGrid>

      <Grid min="15rem">
        {connections.map(conn => (
          <Card key={conn.id}>
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Tile tone={conn.active ? 4 : 'neutral'} size="sm">
                    <Calendar />
                  </Tile>
                  <div className="min-w-0">
                    <CardTitle>{conn.label}</CardTitle>
                    <CardDescription>{conn.detail || (isZh ? '未配置凭证' : 'Not configured')}</CardDescription>
                  </div>
                </div>
                <StatusBadge status={conn.active ? 'ok' : conn.configured ? 'info' : 'neutral'}>
                  {conn.active
                    ? (isZh ? '使用中' : 'Active')
                    : conn.configured
                      ? (isZh ? '已授权' : 'Configured')
                      : (isZh ? '未启用' : 'Off')}
                </StatusBadge>
              </div>
            </CardHeader>
          </Card>
        ))}
      </Grid>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>{isZh ? '日程时间轴' : 'Schedule Timeline'}</CardTitle>
              <CardDescription>
                {isZh
                  ? '整合远端日历提供方与控制台新建日程，按今天 / 本周 / 后续时间排序分组'
                  : 'Provider and local events sorted chronologically into Today, This Week, and Later'}
              </CardDescription>
            </div>
            <Segmented
              aria-label={isZh ? '日程范围筛选' : 'Schedule range'}
              value={scope}
              onValueChange={val => setScope(val === 'all' ? 'all' : 'upcoming')}
              options={[
                { value: 'upcoming', label: isZh ? '即将到来' : 'Upcoming' },
                { value: 'all', label: isZh ? '全部日程' : 'All' },
              ]}
            />
          </div>
        </CardHeader>
        <CardContent>
          {events.length > 0 ? (
            <ContentStack>
              {bucketSections.map(bucket => {
                const items = grouped[bucket.key];
                if (!items.length) return null;
                return (
                  <div key={bucket.key} className="flex flex-col gap-2">
                    <div className="flex items-center gap-2">
                      <Badge variant={bucket.key === 'today' ? 'info' : 'outline'}>{bucket.title}</Badge>
                      <span className="text-xs text-muted-foreground">
                        {items.length} {isZh ? '条' : 'events'}
                      </span>
                    </div>
                    <ListGroup>
                      {items.map(item => {
                        const rep = repeatLabel(item.repeat, isZh);
                        return (
                          <ListRow
                            key={item.id}
                            icon={
                              <Tile tone={bucket.tone} size="sm">
                                <CalendarClock />
                              </Tile>
                            }
                            title={
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-medium">{item.title}</span>
                                {rep ? <Badge variant="secondary">{rep}</Badge> : null}
                                <Badge variant={item.source === 'provider' ? 'info' : 'neutral'}>
                                  {item.source === 'provider' ? (isZh ? '同步日历' : 'Provider') : (isZh ? '本地' : 'Local')}
                                </Badge>
                              </div>
                            }
                            description={
                              <div className="flex flex-wrap items-center gap-3">
                                <CodeText>
                                  {item.date} {item.allDay ? (isZh ? '全天' : 'All day') : `${item.time}${item.endTime ? ` - ${item.endTime}` : ''}`}
                                </CodeText>
                                {item.location ? (
                                  <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                                    <MapPin className="size-3" />
                                    {item.location}
                                  </span>
                                ) : null}
                                {item.description ? (
                                  <span className="text-xs text-muted-foreground">{item.description}</span>
                                ) : null}
                              </div>
                            }
                            end={
                              <Button
                                size="sm"
                                variant="danger-text"
                                onClick={() => setDeleteTarget(item)}
                              >
                                <Trash2 />
                                {isZh ? '删除' : 'Delete'}
                              </Button>
                            }
                          />
                        );
                      })}
                    </ListGroup>
                  </div>
                );
              })}
            </ContentStack>
          ) : (
            <EmptyState
              icon={Calendar}
              title={isZh ? '当前范围内暂无日程' : 'No scheduled events'}
              description={
                isZh
                  ? '点击「新建日程」创建一条日程，或切换到「全部日程」并点击「刷新同步」。'
                  : 'Create an event or switch to All and sync from your configured provider.'
              }
              action={
                <Button size="sm" variant="secondary" onClick={() => setCreateOpen(true)}>
                  <Plus />
                  {isZh ? '新建日程' : 'New Event'}
                </Button>
              }
            />
          )}
        </CardContent>
      </Card>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{isZh ? '新建日程' : 'Create Calendar Event'}</DialogTitle>
            <DialogDescription>
              {status.ready
                ? (isZh ? '将同步写入当前已连接的日历后端及时间轴。' : 'Will create on your configured backend and console timeline.')
                : (isZh ? '将保存为控制台本地日程。' : 'Will save to the console local timeline.')}
            </DialogDescription>
          </DialogHeader>
          <ContentStack>
            <FormField label={isZh ? '日程标题' : 'Title'} required htmlFor="cal-title">
              <Input
                id="cal-title"
                value={title}
                placeholder={isZh ? '例如：团队周会' : 'e.g. Weekly standup'}
                onChange={event => setTitle(event.target.value)}
              />
            </FormField>
            <Grid min="10rem">
              <FormField label={isZh ? '日期' : 'Date'} required htmlFor="cal-date">
                <Input
                  id="cal-date"
                  type="date"
                  value={date}
                  onChange={event => setDate(event.target.value)}
                />
              </FormField>
              <FormField label={isZh ? '开始时间' : 'Start Time'} htmlFor="cal-time">
                <Input
                  id="cal-time"
                  type="time"
                  value={time}
                  onChange={event => setTime(event.target.value)}
                />
              </FormField>
            </Grid>
            <Grid min="10rem">
              <FormField label={isZh ? '重复规则' : 'Repeat'} htmlFor="cal-repeat">
                <SelectField
                  id="cal-repeat"
                  value={repeat}
                  onValueChange={setRepeat}
                  options={[
                    { value: 'none', label: isZh ? '不重复' : 'Once' },
                    { value: 'daily', label: isZh ? '每天' : 'Daily' },
                    { value: 'weekly', label: isZh ? '每周' : 'Weekly' },
                    { value: 'monthly', label: isZh ? '每月' : 'Monthly' },
                    { value: 'yearly', label: isZh ? '每年' : 'Yearly' },
                  ]}
                />
              </FormField>
              <FormField label={isZh ? '地点（可选）' : 'Location'} htmlFor="cal-location">
                <Input
                  id="cal-location"
                  value={location}
                  placeholder={isZh ? '会议室 / 线上链接' : 'Room or meeting link'}
                  onChange={event => setLocation(event.target.value)}
                />
              </FormField>
            </Grid>
            <FormField label={isZh ? '备注说明（可选）' : 'Notes'} htmlFor="cal-desc">
              <Textarea
                id="cal-desc"
                value={description}
                placeholder={isZh ? '补充议程或提醒要点...' : 'Optional agenda or notes'}
                onChange={event => setDescription(event.target.value)}
              />
            </FormField>
          </ContentStack>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setCreateOpen(false)}>
              {isZh ? '取消' : 'Cancel'}
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={!title.trim() || !date.trim()}
              loading={creating}
              onClick={() => void handleCreateEvent()}
            >
              {isZh ? '保存日程' : 'Create'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={open => { if (!open) setDeleteTarget(null); }}
        variant="destructive"
        title={isZh ? '确认删除该日程？' : 'Delete this event?'}
        description={
          deleteTarget
            ? `${deleteTarget.title} (${deleteTarget.date} ${deleteTarget.time})`
            : undefined
        }
        confirmLabel={isZh ? '确认删除' : 'Delete'}
        onConfirm={handleConfirmDelete}
      />
    </ContentStack>
  );
}
