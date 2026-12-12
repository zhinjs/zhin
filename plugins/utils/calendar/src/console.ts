import { randomUUID } from 'node:crypto';
import {
  definePluginConsoleRpc,
  PluginConsoleRpcError,
  type PluginConsoleRpc,
  type PluginConsoleRpcCall,
  type PluginConsoleRpcInput,
  type PluginConsoleRpcJson,
} from 'zhin.js';
import { DEFAULT_OAUTH_CALLBACK_PATH } from './chat-auth.js';
import type { CalendarConfig } from './config.js';
import { calendarRuntimeToken, type CalendarRuntime } from './runtime.js';
import { parseDateTimeInZone } from './time.js';
import type { CalendarEvent } from './types.js';

export const CALENDAR_CONSOLE_PAGE = 'index';
export const CALENDAR_READ_PERMISSION = 'calendar:read';
export const CALENDAR_WRITE_PERMISSION = 'calendar:write';

export type CalendarConsoleEventSource = 'provider' | 'local';

export type CalendarConsoleEventItem = {
  readonly id: string;
  readonly title: string;
  readonly date: string;
  readonly time: string;
  readonly endTime?: string;
  readonly repeat: string;
  readonly source: CalendarConsoleEventSource;
  readonly location?: string;
  readonly description?: string;
  readonly allDay?: boolean;
  readonly createdAt: string;
};

export type CalendarConnectionStatus = {
  readonly id: 'google' | 'microsoft' | 'caldav' | 'local';
  readonly label: string;
  readonly enabled: boolean;
  readonly configured: boolean;
  readonly active: boolean;
  readonly detail: string;
};

export type CalendarConsoleStatus = {
  readonly provider: CalendarConfig['provider'];
  readonly timezone: string;
  readonly ready: boolean;
  readonly oauthCallbackPath: string;
  readonly workingHours: string;
  readonly connections: readonly CalendarConnectionStatus[];
  readonly lastSyncedAt?: string;
  readonly lastSyncError?: string;
  readonly eventCount?: number;
  readonly events?: readonly CalendarConsoleEventItem[];
};

export type CalendarConsoleSyncResult = {
  readonly syncedAt: string;
  readonly syncError?: string;
  readonly providerReady: boolean;
  readonly scope: 'upcoming' | 'all';
  readonly totalCount: number;
  readonly events: readonly CalendarConsoleEventItem[];
  readonly status: CalendarConsoleStatus;
};

type CalendarRuntimeLookup = {
  readonly use?: (token: typeof calendarRuntimeToken) => CalendarRuntime | undefined;
};

type ExtendedCalendarConfig = CalendarConfig & {
  readonly workday_start_hour?: number;
  readonly workday_end_hour?: number;
};

type DeletableProvider = {
  deleteEvent?: (id: string, signal?: AbortSignal) => Promise<void>;
  updateEvent?: (
    id: string,
    input: {
      readonly title: string;
      readonly start: Date;
      readonly end: Date;
      readonly location?: string;
      readonly description?: string;
      readonly all_day?: boolean;
    },
    signal?: AbortSignal,
  ) => Promise<CalendarEvent>;
};

const DAY_MS = 24 * 60 * 60 * 1000;

function resolveCalendarRuntime(call: PluginConsoleRpcCall, fallback?: CalendarRuntime): CalendarRuntime {
  const runtime = (call.runtime as CalendarRuntimeLookup | undefined)?.use?.(calendarRuntimeToken) ?? fallback;
  if (!runtime) {
    throw new PluginConsoleRpcError('unavailable', 'Calendar runtime is not initialized');
  }
  return runtime;
}

function safeHostFromUrl(rawUrl: string | undefined): string {
  const trimmed = rawUrl?.trim() ?? '';
  if (!trimmed) return '';
  try {
    return new URL(trimmed).host;
  } catch {
    return 'configured';
  }
}

function formatDateInZone(date: Date, timezone: string): { readonly date: string; readonly time: string } {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(date);
    const get = (type: string) => parts.find(p => p.type === type)?.value ?? '';
    const hour = get('hour') === '24' ? '00' : get('hour');
    return {
      date: `${get('year')}-${get('month')}-${get('day')}`,
      time: `${hour}:${get('minute')}`,
    };
  } catch {
    const iso = date.toISOString();
    return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
  }
}

export function todayDateString(timezone: string, now = new Date()): string {
  return formatDateInZone(now, timezone).date;
}

function startOfDayInZone(dateStr: string, timezone: string): Date {
  try {
    return parseDateTimeInZone(dateStr, timezone || 'UTC');
  } catch {
    return new Date(`${dateStr}T00:00:00Z`);
  }
}

function normalizeProviderEvent(event: CalendarEvent, timezone: string): CalendarConsoleEventItem {
  const allDay = Boolean(event.all_day || (/^\d{4}-\d{2}-\d{2}$/u.test(event.start.trim())));
  let date = '';
  let time = '00:00';
  let endTime = '';

  const startDate = new Date(event.start);
  if (!Number.isNaN(startDate.getTime()) && !allDay) {
    const formatted = formatDateInZone(startDate, timezone);
    date = formatted.date;
    time = formatted.time;
  } else {
    date = event.start.trim().slice(0, 10);
  }

  if (event.end && !allDay) {
    const parsedEnd = new Date(event.end);
    if (!Number.isNaN(parsedEnd.getTime())) {
      endTime = formatDateInZone(parsedEnd, timezone).time;
    }
  }

  return {
    id: event.id,
    title: event.title || 'Untitled',
    date,
    time: allDay ? '00:00' : time,
    ...(endTime ? { endTime } : {}),
    repeat: 'none',
    source: 'provider',
    ...(event.location ? { location: event.location } : {}),
    ...(event.description ? { description: event.description } : {}),
    allDay,
    createdAt: event.start,
  };
}

function buildConnections(runtime: CalendarRuntime): CalendarConnectionStatus[] {
  const cfg = runtime.config;
  const active = cfg.provider ?? 'none';
  const googleActive = active === 'google' && Boolean(runtime.provider);
  const msActive = active === 'microsoft' && Boolean(runtime.provider);
  const caldavActive = active === 'caldav' && Boolean(runtime.provider);
  const googleConfigured = googleActive || Boolean(cfg.google?.client_id?.trim() && cfg.google?.refresh_token?.trim());
  const msConfigured = msActive || Boolean(cfg.microsoft?.client_id?.trim() && cfg.microsoft?.refresh_token?.trim());
  const caldavConfigured = caldavActive || Boolean(cfg.caldav?.calendar_url?.trim());

  return [
    {
      id: 'google',
      label: 'Google Calendar',
      enabled: Boolean(cfg.google?.enabled) || googleActive,
      configured: googleConfigured,
      active: googleActive,
      detail: googleConfigured ? (cfg.google?.calendar_id || 'primary') : '',
    },
    {
      id: 'microsoft',
      label: 'Microsoft Outlook',
      enabled: Boolean(cfg.microsoft?.enabled) || msActive,
      configured: msConfigured,
      active: msActive,
      detail: msConfigured ? (cfg.microsoft?.calendar_id || cfg.microsoft?.tenant || 'common') : '',
    },
    {
      id: 'caldav',
      label: 'CalDAV',
      enabled: Boolean(cfg.caldav?.enabled) || caldavActive,
      configured: caldavConfigured,
      active: caldavActive,
      detail: caldavConfigured ? (safeHostFromUrl(cfg.caldav?.calendar_url) || 'configured') : '',
    },
    {
      id: 'local',
      label: 'Console Local Drafts',
      enabled: true,
      configured: true,
      active: active === 'none' || !runtime.provider,
      detail: cfg.timezone || 'UTC',
    },
  ];
}

export function createCalendarConsoleRpc(defaultRuntime?: CalendarRuntime): PluginConsoleRpc {
  const localEvents: CalendarConsoleEventItem[] = [];
  let cachedProviderEvents: CalendarConsoleEventItem[] = [];
  let lastSyncedAt = '';
  let lastSyncError = '';

  const mergeEvents = (scope: 'upcoming' | 'all', timezone: string): CalendarConsoleEventItem[] => {
    const byId = new Map<string, CalendarConsoleEventItem>();
    for (const item of cachedProviderEvents) {
      byId.set(item.id, item);
    }
    for (const item of localEvents) {
      byId.set(item.id, item);
    }
    const today = todayDateString(timezone);
    const merged = [...byId.values()]
      .filter(item => (scope === 'upcoming' ? item.date >= today : true))
      .sort((a, b) => {
        const keyA = `${a.date}T${a.time || '00:00'}`;
        const keyB = `${b.date}T${b.time || '00:00'}`;
        return keyA.localeCompare(keyB);
      });
    return merged;
  };

  const buildStatus = (runtime: CalendarRuntime): CalendarConsoleStatus => {
    const cfg = runtime.config as ExtendedCalendarConfig;
    const start =
      cfg.workday_start_hour !== undefined
        ? `${cfg.workday_start_hour}:00`
        : cfg.work_day_start?.trim() || '09:00';
    const end =
      cfg.workday_end_hour !== undefined
        ? `${cfg.workday_end_hour}:00`
        : cfg.work_day_end?.trim() || '18:00';
    const allMerged = mergeEvents('all', cfg.timezone || 'UTC');
    return {
      provider: cfg.provider,
      timezone: cfg.timezone,
      ready: Boolean(runtime.provider),
      oauthCallbackPath: cfg.oauth_callback_path?.trim() || DEFAULT_OAUTH_CALLBACK_PATH,
      workingHours: `${start} - ${end}`,
      connections: buildConnections(runtime),
      ...(lastSyncedAt ? { lastSyncedAt } : {}),
      ...(lastSyncError ? { lastSyncError } : {}),
      ...(allMerged.length > 0
        ? {
            eventCount: allMerged.length,
            events: allMerged,
          }
        : {}),
    };
  };

  return definePluginConsoleRpc({
    // Day-to-day edits belong to operators; `:write` would otherwise infer `manage` (ADR 0049).
    permissions: [{ id: CALENDAR_WRITE_PERMISSION, level: 'operate', description: '编辑日程' }],
    status: {
      page: CALENDAR_CONSOLE_PAGE,
      requiredPermissions: [CALENDAR_READ_PERMISSION],
      handler(_input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): PluginConsoleRpcJson {
        const runtime = resolveCalendarRuntime(call, defaultRuntime);
        return buildStatus(runtime) as unknown as PluginConsoleRpcJson;
      },
    },
    actions: {
      sync: {
        page: CALENDAR_CONSOLE_PAGE,
        requiredPermissions: [CALENDAR_READ_PERMISSION],
        async handler(input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): Promise<PluginConsoleRpcJson> {
          const runtime = resolveCalendarRuntime(call, defaultRuntime);
          const scope: 'upcoming' | 'all' = input.scope === 'all' ? 'all' : 'upcoming';
          const timezone = runtime.config?.timezone || 'UTC';
          const now = new Date();
          const daysForward = typeof input.days === 'number' && Number.isFinite(input.days) && input.days > 0
            ? Math.min(365, Math.floor(input.days))
            : (scope === 'all' ? 180 : 30);
          const from = scope === 'all'
            ? new Date(now.getTime() - 90 * DAY_MS)
            : new Date(startOfDayInZone(todayDateString(timezone, now), timezone).getTime() - DAY_MS);
          const to = new Date(now.getTime() + daysForward * DAY_MS);

          if (runtime.provider) {
            try {
              const rawEvents = await runtime.provider.listEvents(from, to, call.signal);
              cachedProviderEvents = rawEvents.map(ev => normalizeProviderEvent(ev, timezone));
              lastSyncError = '';
            } catch (caught) {
              lastSyncError = caught instanceof Error ? caught.message : String(caught);
            }
          } else {
            lastSyncError = '';
          }
          lastSyncedAt = new Date().toISOString();

          const events = mergeEvents(scope, timezone);
          const payload: CalendarConsoleSyncResult = {
            syncedAt: lastSyncedAt,
            ...(lastSyncError ? { syncError: lastSyncError } : {}),
            providerReady: Boolean(runtime.provider),
            scope,
            totalCount: events.length,
            events,
            status: buildStatus(runtime),
          };
          return payload as unknown as PluginConsoleRpcJson;
        },
      },
      create: {
        page: CALENDAR_CONSOLE_PAGE,
        requiredPermissions: [CALENDAR_WRITE_PERMISSION],
        async handler(input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): Promise<PluginConsoleRpcJson> {
          const runtime = resolveCalendarRuntime(call, defaultRuntime);
          const title = typeof input.title === 'string' ? input.title.trim() : '';
          if (!title) {
            throw new PluginConsoleRpcError('invalid_input', '请输入日程标题');
          }
          const date = typeof input.date === 'string' ? input.date.trim() : '';
          if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) {
            throw new PluginConsoleRpcError('invalid_input', '请提供 YYYY-MM-DD 格式的日期');
          }
          const rawTime = typeof input.time === 'string' ? input.time.trim() : '';
          // The page's time picker submits `HH:mm` (some browsers add `:ss`).
          const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/u.exec(rawTime);
          if (rawTime && !timeMatch) {
            throw new PluginConsoleRpcError('invalid_input', '请提供 HH:mm 格式的时间');
          }
          const time = timeMatch ? `${timeMatch[1]}:${timeMatch[2]}` : '09:00';
          const repeat =
            typeof input.repeat === 'string' &&
            ['none', 'daily', 'weekly', 'monthly', 'yearly'].includes(input.repeat)
              ? input.repeat
              : 'none';
          const location = typeof input.location === 'string' ? input.location.trim() : '';
          const description = typeof input.description === 'string' ? input.description.trim() : '';
          const allDay = input.allDay === true;

          let id = randomUUID().slice(0, 8);
          let source: CalendarConsoleEventSource = 'local';
          if (runtime.provider) {
            const timezone = runtime.config?.timezone?.trim() || 'UTC';
            try {
              const start = allDay
                ? parseDateTimeInZone(date, timezone)
                : parseDateTimeInZone(`${date}T${time}:00`, timezone);
              const end = new Date(start.getTime() + (allDay ? DAY_MS : 3600_000));
              if (!Number.isNaN(start.getTime())) {
                const created = await runtime.provider.createEvent(
                  {
                    title,
                    start,
                    end,
                    ...(location ? { location } : {}),
                    ...(description ? { description } : {}),
                    all_day: allDay,
                  },
                  call.signal,
                );
                if (created?.id) id = created.id;
                source = 'provider';
              }
            } catch {
              // Keep console event creation working even when external provider is unreachable
            }
          }

          const eventItem: CalendarConsoleEventItem = {
            id,
            title,
            date,
            time,
            repeat,
            source,
            ...(location ? { location } : {}),
            ...(description ? { description } : {}),
            allDay,
            createdAt: new Date().toISOString(),
          };
          localEvents.unshift(eventItem);
          return {
            ok: true,
            id,
            title,
            date,
            time,
            repeat,
          };
        },
      },
      delete: {
        page: CALENDAR_CONSOLE_PAGE,
        requiredPermissions: [CALENDAR_WRITE_PERMISSION],
        async handler(input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): Promise<PluginConsoleRpcJson> {
          const runtime = resolveCalendarRuntime(call, defaultRuntime);
          const id = typeof input.id === 'string' ? input.id.trim() : '';
          if (!id) {
            throw new PluginConsoleRpcError('invalid_input', '请提供要删除的日程 ID');
          }
          const idx = localEvents.findIndex((item) => item.id === id);
          const cachedIdx = cachedProviderEvents.findIndex((item) => item.id === id);
          const localItem = idx >= 0 ? localEvents[idx] : undefined;
          const cachedItem = cachedIdx >= 0 ? cachedProviderEvents[cachedIdx] : undefined;
          if (!localItem && !cachedItem) {
            return {
              ok: false,
              id,
              message: `未找到日程 ${id}`,
            };
          }

          if (cachedItem || localItem?.source === 'provider') {
            const deletable = runtime.provider as unknown as DeletableProvider | undefined;
            if (typeof deletable?.deleteEvent !== 'function') {
              throw new PluginConsoleRpcError('unsupported', '当前日历后端不支持删除远端同步日程');
            }
            await deletable.deleteEvent(id, call.signal);
          }

          if (idx >= 0) {
            localEvents.splice(idx, 1);
          }
          if (cachedIdx >= 0) {
            cachedProviderEvents.splice(cachedIdx, 1);
          }

          return {
            ok: true,
            id,
            message: `已删除日程 ${id}`,
          };
        },
      },
      update: {
        page: CALENDAR_CONSOLE_PAGE,
        requiredPermissions: [CALENDAR_WRITE_PERMISSION],
        async handler(input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): Promise<PluginConsoleRpcJson> {
          const runtime = resolveCalendarRuntime(call, defaultRuntime);
          const id = typeof input.id === 'string' ? input.id.trim() : '';
          if (!id) {
            throw new PluginConsoleRpcError('invalid_input', '请提供要更新的日程 ID');
          }
          const title = typeof input.title === 'string' ? input.title.trim() : '';
          if (!title) {
            throw new PluginConsoleRpcError('invalid_input', '请输入日程标题');
          }
          const date = typeof input.date === 'string' ? input.date.trim() : '';
          if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) {
            throw new PluginConsoleRpcError('invalid_input', '请提供 YYYY-MM-DD 格式的日期');
          }
          const rawTime = typeof input.time === 'string' ? input.time.trim() : '';
          const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/u.exec(rawTime);
          if (rawTime && !timeMatch) {
            throw new PluginConsoleRpcError('invalid_input', '请提供 HH:mm 格式的时间');
          }
          const time = timeMatch ? `${timeMatch[1]}:${timeMatch[2]}` : '09:00';
          const location = typeof input.location === 'string' ? input.location.trim() : '';
          const description = typeof input.description === 'string' ? input.description.trim() : '';
          const allDay = input.allDay === true;

          const idx = localEvents.findIndex((item) => item.id === id);
          const cachedIdx = cachedProviderEvents.findIndex((item) => item.id === id);
          const localItem = idx >= 0 ? localEvents[idx] : undefined;
          const cachedItem = cachedIdx >= 0 ? cachedProviderEvents[cachedIdx] : undefined;
          if (!localItem && !cachedItem) {
            throw new PluginConsoleRpcError('not_found', `未找到日程 ${id}`);
          }

          if (cachedItem || localItem?.source === 'provider') {
            const updatable = runtime.provider as unknown as DeletableProvider | undefined;
            if (typeof updatable?.updateEvent !== 'function') {
              throw new PluginConsoleRpcError('unsupported', '当前日历后端不支持修改远端同步日程');
            }
            const timezone = runtime.config?.timezone?.trim() || 'UTC';
            const start = allDay
              ? parseDateTimeInZone(date, timezone)
              : parseDateTimeInZone(`${date}T${time}:00`, timezone);
            const end = new Date(start.getTime() + (allDay ? DAY_MS : 3600_000));
            await updatable.updateEvent(
              id,
              {
                title,
                start,
                end,
                ...(location ? { location } : {}),
                ...(description ? { description } : {}),
                all_day: allDay,
              },
              call.signal,
            );
          }

          const base = localItem ?? cachedItem!;
          const updatedItem: CalendarConsoleEventItem = {
            ...base,
            title,
            date,
            time: allDay ? '00:00' : time,
            allDay,
            ...(location ? { location } : { location: undefined }),
            ...(description ? { description } : { description: undefined }),
          };
          const cleanItem: CalendarConsoleEventItem = {
            id: updatedItem.id,
            title: updatedItem.title,
            date: updatedItem.date,
            time: updatedItem.time,
            ...(updatedItem.endTime && !allDay ? { endTime: updatedItem.endTime } : {}),
            repeat: updatedItem.repeat,
            source: updatedItem.source,
            ...(location ? { location } : {}),
            ...(description ? { description } : {}),
            allDay,
            createdAt: updatedItem.createdAt,
          };

          if (idx >= 0) localEvents[idx] = cleanItem;
          if (cachedIdx >= 0) cachedProviderEvents[cachedIdx] = cleanItem;

          return {
            ok: true,
            id,
            item: cleanItem,
          } as unknown as PluginConsoleRpcJson;
        },
      },
    },
  });
}
