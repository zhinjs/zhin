import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  CopyPlus,
  Link2,
  MapPin,
  Pencil,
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
  BotRailItem,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  CodeText,
  ConfirmDialog,
  ContentStack,
  DateField,
  EmptyState,
  ErrorAlert,
  FormField,
  Grid,
  Input,
  KeyValueList,
  ListGroup,
  ListItemButton,
  ListRow,
  LoadingBlock,
  MasterDetailWorkbench,
  RefreshControl,
  Segmented,
  StatusBadge,
  Switch,
  Textarea,
  Tile,
  WorkbenchDrawer,
  WorkbenchHero,
  addMonths,
  calendarMonth,
  formatDateValue,
  parseDateValue,
  usePageChrome,
  useToast,
  type KeyValueItem,
  type WorkbenchHeroMetric,
  type WorkbenchHeroStatus,
} from '@zhin.js/console-ui';
import type {
  CalendarConsoleEventItem,
  CalendarConsoleStatus,
  CalendarConsoleSyncResult,
} from '../../src/console.js';
import { formatLunarInfo, formatWeekdayLabel, getSolarTermInfo } from './lunar-solar.js';
import { calendarWorkbenchStyles } from './styles.js';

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
type RailViewMode = 'list' | 'month';
type DrawerMode = 'create' | 'edit' | null;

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

function formatSyncTime(iso?: string): string {
  if (!iso) return '-';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString();
}

export interface CalendarWorkbenchProps {
  readonly initialStatus?: CalendarConsoleStatus | null;
  readonly initialEvents?: CalendarConsoleSyncResult | null;
  readonly locale?: 'zh-CN' | 'en';
}

export default function CalendarWorkbench({
  initialStatus,
  initialEvents,
  locale: localeOverride,
}: CalendarWorkbenchProps = {}) {
  const { locale: detectedLocale } = useLocale();
  const locale = localeOverride ?? detectedLocale;
  const isZh = locale === 'zh-CN';
  const { toast } = useToast();

  const [pollMs, setPollMs] = useState(0);
  const [scope, setScope] = useState<'upcoming' | 'all'>('upcoming');
  const [railView, setRailView] = useState<RailViewMode>('list');
  const [syncing, setSyncing] = useState(false);

  const defaultToday = useMemo(() => formatLocalToday(initialStatus?.timezone), [initialStatus?.timezone]);
  const [monthCursor, setMonthCursor] = useState(() => parseDateValue(defaultToday) ?? { year: 2026, month: 12, day: 1 });
  const [selectedDayIso, setSelectedDayIso] = useState<string | null>(null);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);

  const [drawerMode, setDrawerMode] = useState<DrawerMode>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [drawerError, setDrawerError] = useState<Error | null>(null);
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(() => defaultToday);
  const [time, setTime] = useState('09:00');
  const [allDay, setAllDay] = useState(false);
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

  const events = useMemo(
    () => (Array.isArray(syncData?.events) ? syncData.events : Array.isArray(status?.events) ? status.events : []),
    [syncData?.events, status?.events],
  );

  useEffect(() => {
    if (!selectedEventId && events.length > 0) {
      setSelectedEventId(events[0]!.id);
    }
  }, [selectedEventId, events]);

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

  const openCreateDrawer = useCallback((prefillDate?: string, template?: CalendarConsoleEventItem) => {
    setDrawerError(null);
    setEditingId(null);
    setTitle(template ? template.title : '');
    setDate(prefillDate ?? template?.date ?? formatLocalToday(status?.timezone));
    setTime(template?.time || '09:00');
    setAllDay(Boolean(template?.allDay));
    setLocation(template?.location ?? '');
    setDescription(template?.description ?? '');
    setDrawerMode('create');
  }, [status?.timezone]);

  const openEditDrawer = useCallback((ev: CalendarConsoleEventItem) => {
    setDrawerError(null);
    setEditingId(ev.id);
    setTitle(ev.title);
    setDate(ev.date);
    setTime(ev.time || '09:00');
    setAllDay(Boolean(ev.allDay));
    setLocation(ev.location ?? '');
    setDescription(ev.description ?? '');
    setDrawerMode('edit');
  }, []);

  const handleSaveEvent = useCallback(async () => {
    if (!title.trim() || !date.trim()) return;
    setSubmitting(true);
    setDrawerError(null);
    try {
      if (drawerMode === 'edit' && editingId) {
        await pluginRpc(pluginId, 'update', {
          id: editingId,
          title: title.trim(),
          date: date.trim(),
          time: allDay ? '00:00' : (time.trim() || '09:00'),
          allDay,
          ...(location.trim() ? { location: location.trim() } : {}),
          ...(description.trim() ? { description: description.trim() } : {}),
        });
        toast(isZh ? '日程已更新' : 'Event updated');
      } else {
        await pluginRpc(pluginId, 'create', {
          title: title.trim(),
          date: date.trim(),
          time: allDay ? '00:00' : (time.trim() || '09:00'),
          repeat: 'none',
          allDay,
          ...(location.trim() ? { location: location.trim() } : {}),
          ...(description.trim() ? { description: description.trim() } : {}),
        });
        toast(isZh ? '日程已创建' : 'Event created');
      }
      setDrawerMode(null);
      setDrawerError(null);
      setEditingId(null);
      await handleSyncNow(scope);
    } catch (caught) {
      setDrawerError(caught instanceof Error ? caught : new Error(String(caught)));
    } finally {
      setSubmitting(false);
    }
  }, [drawerMode, editingId, pluginId, title, date, time, allDay, location, description, scope, handleSyncNow, toast, isZh]);

  const handleConfirmDelete = useCallback(async () => {
    if (!deleteTarget) return;
    const deletedId = deleteTarget.id;
    await pluginRpc(pluginId, 'delete', { id: deletedId });
    setDeleteTarget(null);
    if (selectedEventId === deletedId) setSelectedEventId(null);
    await handleSyncNow(scope);
    toast(isZh ? '日程已删除' : 'Event deleted');
  }, [deleteTarget, pluginId, selectedEventId, scope, handleSyncNow, toast, isZh]);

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
    title: isZh ? '日历日程' : 'Calendar',
    refresh: refreshProps,
  });

  const timezone = status?.timezone || 'UTC';
  const todayIso = useMemo(() => formatLocalToday(timezone), [timezone]);
  const lunar = useMemo(() => formatLunarInfo(todayIso, isZh), [todayIso, isZh]);
  const solarTerm = useMemo(() => getSolarTermInfo(todayIso, isZh), [todayIso, isZh]);
  const weekdayLabel = useMemo(() => formatWeekdayLabel(todayIso, isZh), [todayIso, isZh]);

  const monthWeeks = useMemo(
    () => calendarMonth(monthCursor.year, monthCursor.month, isZh ? 1 : 0),
    [monthCursor.year, monthCursor.month, isZh],
  );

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

  const grouped: Record<EventBucket, CalendarConsoleEventItem[]> = {
    today: [],
    week: [],
    later: [],
  };
  const eventsByDate = new Map<string, CalendarConsoleEventItem[]>();
  for (const ev of events) {
    grouped[bucketForDate(ev.date, todayIso)].push(ev);
    const list = eventsByDate.get(ev.date) ?? [];
    list.push(ev);
    eventsByDate.set(ev.date, list);
  }

  const visibleEvents = selectedDayIso ? (eventsByDate.get(selectedDayIso) ?? []) : events;
  const selectedEvent =
    events.find(ev => ev.id === selectedEventId)
    ?? visibleEvents[0]
    ?? events[0]
    ?? null;

  const connections = Array.isArray(status.connections) ? status.connections : [];
  const configuredCount = connections.filter(c => c.id !== 'local' && c.configured).length;
  const upcomingCount = events.filter(ev => ev.date >= todayIso).length;

  const heroStatus: WorkbenchHeroStatus = status.ready
    ? { label: isZh ? `已连接 ${status.provider}` : `Connected (${status.provider})`, tone: 'online', pulse: true }
    : { label: isZh ? '本地日程模式' : 'Local Draft Mode', tone: 'idle', pulse: false };

  const heroMetrics: WorkbenchHeroMetric[] = [
    {
      label: isZh ? '今日日期' : 'Today Date',
      value: todayIso,
      hint: `${weekdayLabel} · ${timezone}`,
    },
    {
      label: isZh ? '今日农历' : 'Lunar Calendar',
      value: lunar.monthDay,
      hint: lunar.yearGanZhi || '-',
      tone: 'primary',
    },
    {
      label: isZh ? '节气提示' : 'Solar Term',
      value: solarTerm.currentTerm,
      hint: solarTerm.hint,
      tone: solarTerm.isTodayTerm ? 'success' : 'default',
    },
    {
      label: isZh ? '即将到来日程' : 'Upcoming Events',
      value: upcomingCount,
      hint: isZh
        ? `今日 ${grouped.today.length} · 本周 ${grouped.week.length}`
        : `Today ${grouped.today.length} · Week ${grouped.week.length}`,
      tone: grouped.today.length > 0 ? 'success' : 'default',
    },
  ];

  const bucketSections: Array<{ readonly key: EventBucket; readonly title: string; readonly tone: 1 | 2 | 4 | 'neutral' }> = [
    { key: 'today', title: isZh ? `今天 (${todayIso})` : `Today (${todayIso})`, tone: 4 },
    { key: 'week', title: isZh ? '本周内（未来 7 天）' : 'This Week (Next 7 Days)', tone: 1 },
    { key: 'later', title: scope === 'all' ? (isZh ? '后续与历史日程' : 'Later & Past') : (isZh ? '后续日程' : 'Upcoming Later'), tone: 'neutral' },
  ];

  const monthTitle = (() => {
    try {
      return new Intl.DateTimeFormat(isZh ? 'zh-CN' : 'en-US', { year: 'numeric', month: 'long' })
        .format(new Date(monthCursor.year, monthCursor.month - 1, 1));
    } catch {
      return `${monthCursor.year}-${String(monthCursor.month).padStart(2, '0')}`;
    }
  })();

  const weekdayHeaders = isZh
    ? ['一', '二', '三', '四', '五', '六', '日']
    : ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

  const selectedEventKv: KeyValueItem[] = selectedEvent
    ? [
        { key: 'date', label: isZh ? '日程日期' : 'Date', value: <CodeText>{selectedEvent.date}</CodeText> },
        {
          key: 'time',
          label: isZh ? '时间范围' : 'Time',
          value: selectedEvent.allDay
            ? (isZh ? '全天日程' : 'All day')
            : `${selectedEvent.time}${selectedEvent.endTime ? ` - ${selectedEvent.endTime}` : ''}`,
        },
        {
          key: 'source',
          label: isZh ? '数据来源' : 'Source',
          value: (
            <Badge variant={selectedEvent.source === 'provider' ? 'info' : 'neutral'}>
              {selectedEvent.source === 'provider' ? (isZh ? '远端日历同步' : 'Provider Sync') : (isZh ? '控制台本地' : 'Console Local')}
            </Badge>
          ),
        },
        {
          key: 'location',
          label: isZh ? '地点 / 链接' : 'Location',
          value: selectedEvent.location || '-',
        },
      ]
    : [];

  return (
    <ContentStack gap="section" className="zhin-cal-wb">
      <style>{calendarWorkbenchStyles}</style>

      <WorkbenchHero
        tone="emerald"
        icon={<Calendar />}
        title={isZh ? '日历与日程工作台' : 'Calendar & Schedule Workbench'}
        subtitle={
          isZh
            ? '聚合 CalDAV、Google Calendar、Outlook 与本地日程，融合农历节气月视图与快捷日程编辑'
            : 'Unified CalDAV, Google, Outlook and local schedules with lunar/solar calendar and quick editing'
        }
        status={heroStatus}
        badges={(
          <>
            <Badge variant="outline">{timezone}</Badge>
            <Badge variant="neutral">{status.workingHours || '09:00 - 18:00'}</Badge>
          </>
        )}
        actions={(
          <>
            <Button
              type="button"
              variant="white"
              size="sm"
              loading={syncing}
              onClick={() => void handleSyncNow()}
              className="console-touch"
            >
              <RefreshCw />
              {isZh ? '刷新同步' : 'Sync Now'}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => openCreateDrawer(selectedDayIso ?? todayIso)}
              className="console-touch"
            >
              <Plus />
              {isZh ? '新建日程' : 'New Event'}
            </Button>
          </>
        )}
        metrics={heroMetrics}
      />

      {!hasShell ? (
        <div className="zhin-cal-card-head-row">
          <RefreshControl {...refreshProps} />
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

      <MasterDetailWorkbench
        railWidth="wide"
        railHeader={(
          <div className="zhin-cal-rail-head">
            <div className="zhin-cal-rail-title-row">
              <span className="zhin-cal-rail-title">{isZh ? '日程导航' : 'Schedule Explorer'}</span>
              <Badge variant="neutral">{events.length}</Badge>
            </div>
            <Segmented
              aria-label={isZh ? '左侧视图切换' : 'Explorer view'}
              value={railView}
              onValueChange={(val) => setRailView(val === 'month' ? 'month' : 'list')}
              options={[
                { value: 'list', label: isZh ? '日程列表' : 'List View' },
                { value: 'month', label: isZh ? '日历月视图' : 'Month Grid' },
              ]}
            />
          </div>
        )}
        rail={
          railView === 'month' ? (
            <ContentStack gap="stack">
              <div className="zhin-cal-month-nav">
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={isZh ? '上一月' : 'Previous month'}
                  onClick={() => setMonthCursor(prev => addMonths(prev, -1))}
                  className="console-touch"
                >
                  <ChevronLeft />
                </Button>
                <span className="zhin-cal-month-label">{monthTitle}</span>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={isZh ? '下一月' : 'Next month'}
                  onClick={() => setMonthCursor(prev => addMonths(prev, 1))}
                  className="console-touch"
                >
                  <ChevronRight />
                </Button>
              </div>

              <div className="zhin-cal-month-grid">
                {weekdayHeaders.map((wd) => (
                  <span key={wd} className="zhin-cal-weekday">{wd}</span>
                ))}
                {monthWeeks.flat().map((cell) => {
                  const iso = formatDateValue(cell);
                  const outside = cell.month !== monthCursor.month;
                  const isToday = iso === todayIso;
                  const isSelected = iso === selectedDayIso;
                  const hasEvents = (eventsByDate.get(iso)?.length ?? 0) > 0;
                  return (
                    <ListItemButton
                      key={iso}
                      aria-label={iso}
                      aria-pressed={isSelected}
                      data-outside={outside ? 'true' : undefined}
                      data-today={isToday ? 'true' : undefined}
                      data-selected={isSelected ? 'true' : undefined}
                      className="zhin-cal-day console-touch"
                      onClick={() => {
                        const next = selectedDayIso === iso ? null : iso;
                        setSelectedDayIso(next);
                        if (next) {
                          const dayEvents = eventsByDate.get(next);
                          if (dayEvents && dayEvents.length > 0) {
                            setSelectedEventId(dayEvents[0]!.id);
                          }
                        }
                      }}
                    >
                      <span>{cell.day}</span>
                      {hasEvents ? <span className="zhin-cal-day-dot" aria-hidden="true" /> : null}
                    </ListItemButton>
                  );
                })}
              </div>

              {selectedDayIso ? (
                <div className="zhin-cal-card-head-row">
                  <span className="zhin-cal-muted">
                    {isZh ? `已选 ${selectedDayIso}` : `Selected ${selectedDayIso}`}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setSelectedDayIso(null)}
                    className="console-touch"
                  >
                    {isZh ? '显示全部' : 'Show All'}
                  </Button>
                </div>
              ) : null}
            </ContentStack>
          ) : events.length > 0 ? (
            <ContentStack gap="tight">
              {events.map((ev) => {
                const bucket = bucketForDate(ev.date, todayIso);
                return (
                  <BotRailItem
                    key={ev.id}
                    icon={<CalendarClock />}
                    title={ev.title}
                    subtitle={`${ev.date} · ${ev.allDay ? (isZh ? '全天' : 'All day') : ev.time}`}
                    status={{
                      tone: bucket === 'today' ? 'online' : bucket === 'week' ? 'warning' : 'idle',
                      pulse: bucket === 'today',
                      label: ev.title,
                    }}
                    badge={(
                      <Badge variant={ev.source === 'provider' ? 'info' : 'neutral'}>
                        {ev.source === 'provider' ? (isZh ? '同步' : 'Sync') : (isZh ? '本地' : 'Local')}
                      </Badge>
                    )}
                    selected={selectedEvent?.id === ev.id}
                    onClick={() => setSelectedEventId(ev.id)}
                  />
                );
              })}
            </ContentStack>
          ) : (
            <EmptyState
              compact
              icon={Calendar}
              title={isZh ? '暂无日程记录' : 'No events scheduled'}
              description={isZh ? '切换范围或点击下方新建。' : 'Switch scope or create a new event.'}
            />
          )
        }
        railFooter={(
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => openCreateDrawer(selectedDayIso ?? todayIso)}
            className="w-full console-touch"
          >
            <Plus />
            {selectedDayIso
              ? (isZh ? `在 ${selectedDayIso} 新建` : `New on ${selectedDayIso}`)
              : (isZh ? '快捷新建日程' : 'Quick Create')}
          </Button>
        )}
        stage={(
          <ContentStack gap="stack">
            <Card>
              <CardHeader>
                <div className="zhin-cal-card-head-row">
                  <div className="zhin-cal-card-identity">
                    <Tile tone={4} size="sm">
                      <CalendarClock />
                    </Tile>
                    <div>
                      <CardTitle>
                        {selectedEvent ? selectedEvent.title : (isZh ? '日程详情与快捷操作' : 'Event Details & Quick Actions')}
                      </CardTitle>
                      <CardDescription>
                        {selectedEvent
                          ? `${selectedEvent.date} · ${selectedEvent.allDay ? (isZh ? '全天' : 'All day') : selectedEvent.time}`
                          : (isZh ? '从左侧列表或月视图选择日程查看详情' : 'Select an event from the list or month grid')}
                      </CardDescription>
                    </div>
                  </div>
                  {selectedEvent ? (
                    <div className="zhin-cal-actions-row">
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => openEditDrawer(selectedEvent)}
                        className="console-touch"
                      >
                        <Pencil />
                        {isZh ? '编辑' : 'Edit'}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => openCreateDrawer(selectedEvent.date, selectedEvent)}
                        className="console-touch"
                      >
                        <CopyPlus />
                        {isZh ? '复制日程' : 'Duplicate'}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="danger-text"
                        onClick={() => setDeleteTarget(selectedEvent)}
                        className="console-touch"
                      >
                        <Trash2 />
                        {isZh ? '删除' : 'Delete'}
                      </Button>
                    </div>
                  ) : null}
                </div>
              </CardHeader>
              <CardContent>
                {selectedEvent ? (
                  <ContentStack gap="stack">
                    <KeyValueList items={selectedEventKv} columns={2} />
                    {selectedEvent.description ? (
                      <p className="zhin-cal-detail-desc">{selectedEvent.description}</p>
                    ) : null}
                  </ContentStack>
                ) : (
                  <EmptyState
                    compact
                    icon={Calendar}
                    title={isZh ? '当前暂无选中日程' : 'No event selected'}
                    description={isZh ? '点击新建日程快速安排本地或远端同步日程。' : 'Create a new schedule entry to get started.'}
                    action={
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => openCreateDrawer(selectedDayIso ?? todayIso)}
                        className="console-touch"
                      >
                        <Plus />
                        {isZh ? '创建日程' : 'Create Event'}
                      </Button>
                    }
                  />
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <div className="zhin-cal-card-head-row">
                  <div>
                    <CardTitle>
                      {selectedDayIso
                        ? (isZh ? `${selectedDayIso} 日程明细` : `Events on ${selectedDayIso}`)
                        : (isZh ? '日程时间轴' : 'Schedule Timeline')}
                    </CardTitle>
                    <CardDescription>
                      {isZh
                        ? '按今天 / 本周 / 后续时间排序展示，点击任意行查看或编辑'
                        : 'Sorted chronologically across Today, This Week, and Later'}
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
                {visibleEvents.length > 0 ? (
                  <ContentStack gap="stack">
                    {bucketSections.map(bucket => {
                      const items = visibleEvents.filter(ev => bucketForDate(ev.date, todayIso) === bucket.key);
                      if (!items.length) return null;
                      return (
                        <ContentStack key={bucket.key} gap="tight">
                          <div className="zhin-cal-bucket-head">
                            <Badge variant={bucket.key === 'today' ? 'info' : 'outline'}>{bucket.title}</Badge>
                            <span className="zhin-cal-muted">
                              {items.length} {isZh ? '条' : 'events'}
                            </span>
                          </div>
                          <ListGroup>
                            {items.map(item => (
                              <ListRow
                                key={item.id}
                                selected={selectedEvent?.id === item.id}
                                icon={
                                  <Tile tone={bucket.tone} size="sm">
                                    <CalendarClock />
                                  </Tile>
                                }
                                title={
                                  <div className="zhin-cal-row-title">
                                    <span>{item.title}</span>
                                    <Badge variant={item.source === 'provider' ? 'info' : 'neutral'}>
                                      {item.source === 'provider' ? (isZh ? '同步日历' : 'Provider') : (isZh ? '本地' : 'Local')}
                                    </Badge>
                                  </div>
                                }
                                description={
                                  <div className="zhin-cal-row-desc">
                                    <CodeText>
                                      {item.date} {item.allDay ? (isZh ? '全天' : 'All day') : `${item.time}${item.endTime ? ` - ${item.endTime}` : ''}`}
                                    </CodeText>
                                    {item.location ? (
                                      <span className="zhin-cal-inline-meta">
                                        <MapPin className="size-3" />
                                        {item.location}
                                      </span>
                                    ) : null}
                                  </div>
                                }
                                end={
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="secondary"
                                    onClick={() => setSelectedEventId(item.id)}
                                    className="console-touch"
                                  >
                                    {isZh ? '查看' : 'Inspect'}
                                  </Button>
                                }
                              />
                            ))}
                          </ListGroup>
                        </ContentStack>
                      );
                    })}
                  </ContentStack>
                ) : (
                  <EmptyState
                    icon={Calendar}
                    title={isZh ? '当前范围内暂无日程' : 'No scheduled events'}
                    description={
                      isZh
                        ? '点击右上角「新建日程」添加，或切换到「全部日程」再刷新同步。'
                        : 'Create an event or switch to All and sync from your configured provider.'
                    }
                    action={
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => openCreateDrawer(selectedDayIso ?? todayIso)}
                        className="console-touch"
                      >
                        <Plus />
                        {isZh ? '添加日程' : 'Add Event'}
                      </Button>
                    }
                  />
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <div className="zhin-cal-card-head-row">
                  <div className="zhin-cal-card-identity">
                    <Tile tone={1} size="sm">
                      <Link2 />
                    </Tile>
                    <div>
                      <CardTitle>{isZh ? '外部日历后端连接状态' : 'Calendar Provider Connections'}</CardTitle>
                      <CardDescription>
                        {isZh
                          ? `已配置 ${configuredCount} 个外部后端 · 最近同步 ${formatSyncTime(syncData?.syncedAt ?? status.lastSyncedAt)}`
                          : `${configuredCount} external backend(s) · Last sync ${formatSyncTime(syncData?.syncedAt ?? status.lastSyncedAt)}`}
                      </CardDescription>
                    </div>
                  </div>
                  {status.oauthCallbackPath ? (
                    <Badge variant="outline">
                      <CodeText>{status.oauthCallbackPath}</CodeText>
                    </Badge>
                  ) : null}
                </div>
              </CardHeader>
              <CardContent>
                <div className="zhin-cal-conn-grid">
                  {connections.map(conn => (
                    <div key={conn.id} className="zhin-cal-conn-tile">
                      <div className="zhin-cal-card-identity">
                        <Tile tone={conn.active ? 4 : 'neutral'} size="sm">
                          <Calendar />
                        </Tile>
                        <div>
                          <div className="zhin-cal-switch-title">{conn.label}</div>
                          <div className="zhin-cal-muted">{conn.detail || (isZh ? '未配置凭证' : 'Not configured')}</div>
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
                  ))}
                </div>
              </CardContent>
              <CardFooter>
                <span className="zhin-cal-muted">
                  {isZh
                    ? `工作时段基准 ${status.workingHours || '09:00 - 18:00'} · OAuth 授权可在 IM 对话中执行 calendar auth 完成`
                    : `Working hours ${status.workingHours || '09:00 - 18:00'}`}
                </span>
              </CardFooter>
            </Card>
          </ContentStack>
        )}
      />

      <WorkbenchDrawer
        open={drawerMode !== null}
        onOpenChange={(open) => {
          if (!open && !submitting) {
            setDrawerMode(null);
            setDrawerError(null);
          }
        }}
        title={drawerMode === 'edit' ? (isZh ? '编辑日程' : 'Edit Event') : (isZh ? '新建日程' : 'Create Calendar Event')}
        description={
          drawerMode === 'edit'
            ? (isZh ? '修改日程标题、时间、全天标记与地点备注。' : 'Update event title, date/time, all-day state, or notes.')
            : status.ready
              ? (isZh ? '将同步写入当前已连接的日历后端及时间轴（单次日程）。' : 'Creates a single event on your configured backend and console timeline.')
              : (isZh ? '将保存为控制台本地单次日程。' : 'Saves a single event to the console local timeline.')
        }
        footer={(
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={submitting}
              onClick={() => {
                setDrawerError(null);
                setDrawerMode(null);
              }}
              className="console-touch"
            >
              {isZh ? '取消' : 'Cancel'}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={!title.trim() || !date.trim()}
              loading={submitting}
              onClick={() => void handleSaveEvent()}
              className="console-touch"
            >
              {drawerMode === 'edit' ? (isZh ? '保存修改' : 'Save Changes') : (isZh ? '保存日程' : 'Create')}
            </Button>
          </>
        )}
      >
        <ContentStack gap="stack">
          {drawerError ? <ErrorAlert error={drawerError.message} /> : null}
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
              <DateField
                id="cal-date"
                value={date}
                onValueChange={setDate}
                clearable={false}
              />
            </FormField>
            <FormField label={isZh ? '开始时间' : 'Start Time'} htmlFor="cal-time">
              <Input
                id="cal-time"
                type="time"
                disabled={allDay}
                value={time}
                onChange={event => setTime(event.target.value)}
              />
            </FormField>
          </Grid>
          <div className="zhin-cal-switch-row">
            <div className="zhin-cal-switch-copy">
              <span className="zhin-cal-switch-title">{isZh ? '全天日程' : 'All-day Event'}</span>
              <span className="zhin-cal-muted">
                {isZh ? '开启后忽略具体开始时刻' : 'Ignore start time when enabled'}
              </span>
            </div>
            <Switch
              checked={allDay}
              aria-label={isZh ? '全天日程' : 'All-day Event'}
              onCheckedChange={setAllDay}
            />
          </div>
          <FormField label={isZh ? '地点（可选）' : 'Location'} htmlFor="cal-location">
            <Input
              id="cal-location"
              value={location}
              placeholder={isZh ? '会议室 / 线上链接' : 'Room or meeting link'}
              onChange={event => setLocation(event.target.value)}
            />
          </FormField>
          <FormField label={isZh ? '备注说明（可选）' : 'Notes'} htmlFor="cal-desc">
            <Textarea
              id="cal-desc"
              value={description}
              placeholder={isZh ? '补充议程或提醒要点...' : 'Optional agenda or notes'}
              onChange={event => setDescription(event.target.value)}
            />
          </FormField>
        </ContentStack>
      </WorkbenchDrawer>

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
