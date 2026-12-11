import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { PluginConsoleRpcError, type PluginConsoleRpcCall } from 'zhin.js';
import { TypeScriptClientBuilder, extractPageMetadata } from '@zhin.js/pagemanager/client-build';
import {
  CalendarAuthService,
  calendarRuntimeToken,
  createCalendarConsoleRpc,
  todayDateString,
  type CalendarConfig,
  type CalendarConsoleStatus,
  type CalendarConsoleSyncResult,
  type CalendarProvider,
  type CalendarRuntime,
} from '../src/index.js';
import CalendarPage, { meta } from '../pages/index/index.js';

const pkgRoot = fs.existsSync(path.join(process.cwd(), 'pages/index/index.tsx'))
  ? process.cwd()
  : path.resolve(process.cwd(), 'plugins/utils/calendar');
(globalThis as { React?: typeof React }).React = React;

function createCall(runtime?: CalendarRuntime): PluginConsoleRpcCall {
  return {
    signal: new AbortController().signal,
    runtime: runtime
      ? ({
          owner: 'root/calendar',
          generation: 1,
          operator: true,
          project: () => undefined,
          use: (token: unknown) => (token === calendarRuntimeToken ? runtime : undefined),
        } as unknown as NonNullable<PluginConsoleRpcCall['runtime']>)
      : undefined,
  };
}

function makeConfig(overrides: Partial<CalendarConfig> = {}): CalendarConfig {
  return {
    provider: 'google',
    timezone: 'Asia/Shanghai',
    work_day_start: '09:30',
    work_day_end: '18:30',
    oauth_redirect_base_url: '',
    oauth_callback_path: '',
    caldav: { enabled: false, calendar_url: 'https://user:secret@dav.example.com/cal', username: 'u', password: 'pw' },
    google: {
      enabled: true,
      client_id: 'cid',
      client_secret: 'csec',
      refresh_token: 'rtok',
      calendar_id: 'primary',
      token_file: '',
    },
    microsoft: {
      enabled: false,
      client_id: '',
      client_secret: '',
      refresh_token: '',
      tenant: 'common',
      calendar_id: '',
      token_file: '',
    },
    ...overrides,
  };
}

describe('Calendar Console RPC & TSX Workbench', () => {
  it('returns status from createCalendarConsoleRpc without leaking credentials', () => {
    const config = makeConfig();
    const fakeProvider: CalendarProvider = {
      name: 'google',
      listEvents: async () => [],
      createEvent: async () => ({ id: '1', title: 'Test', start: '', end: '' }),
    };
    const auth = new CalendarAuthService({
      config,
      managers: {},
      credentials: undefined,
      notify: undefined,
      resolveRedirectUri: () => undefined,
    });
    const runtime: CalendarRuntime = {
      config,
      provider: fakeProvider,
      auth,
    };

    const rpc = createCalendarConsoleRpc();
    const statusMethod = rpc.methods.get('status')!;
    expect(statusMethod.page).toBe('index');
    expect(statusMethod.requiredPermissions).toEqual(['calendar:read']);

    const status = statusMethod.handler({}, createCall(runtime)) as CalendarConsoleStatus;
    expect(status).toMatchObject({
      provider: 'google',
      timezone: 'Asia/Shanghai',
      ready: true,
      oauthCallbackPath: '/calendar/oauth/callback',
      workingHours: '09:30 - 18:30',
    });
    expect(status.connections.length).toBe(4);
    expect(status.connections.find(c => c.id === 'google')?.active).toBe(true);
    expect(status.connections.find(c => c.id === 'caldav')?.detail).toBe('dav.example.com');
    const serialized = JSON.stringify(status);
    expect(serialized).not.toContain('csec');
    expect(serialized).not.toContain('rtok');
    expect(serialized).not.toContain('secret');
    expect(serialized).not.toContain('pw');
  });

  it('throws PluginConsoleRpcError when runtime is missing', () => {
    const rpc = createCalendarConsoleRpc();
    const statusMethod = rpc.methods.get('status')!;
    expect(() => statusMethod.handler({}, createCall())).toThrow(PluginConsoleRpcError);
  });

  it('syncs provider events + local events, filters upcoming vs all, and supports deleting both', async () => {
    const config = makeConfig();
    const today = todayDateString('Asia/Shanghai');
    const listEvents = vi.fn(async () => [
      {
        id: 'prov-past',
        title: 'Past Retro',
        start: '2020-01-05T09:00:00+08:00',
        end: '2020-01-05T10:00:00+08:00',
      },
      {
        id: 'prov-today',
        title: 'Provider Standup',
        start: `${today}T14:00:00+08:00`,
        end: `${today}T14:30:00+08:00`,
        location: 'Room A',
      },
    ]);
    const fakeProvider: CalendarProvider = {
      name: 'google',
      listEvents,
      createEvent: async (input) => ({
        id: 'created-1',
        title: input.title,
        start: input.start.toISOString(),
        end: input.end.toISOString(),
      }),
    };
    const runtime: CalendarRuntime = {
      config,
      provider: fakeProvider,
      auth: {} as CalendarRuntime['auth'],
    };

    const rpc = createCalendarConsoleRpc();
    const syncMethod = rpc.methods.get('sync')!;
    const createMethod = rpc.methods.get('create')!;
    const deleteMethod = rpc.methods.get('delete')!;

    await createMethod.handler(
      { title: 'Morning Sync', date: today, time: '09:00', repeat: 'weekly', location: 'Online' },
      createCall(runtime),
    );

    const upcoming = await syncMethod.handler({ scope: 'upcoming' }, createCall(runtime)) as CalendarConsoleSyncResult;
    expect(listEvents).toHaveBeenCalledTimes(1);
    expect(upcoming.events.map(e => e.title)).toEqual(['Morning Sync', 'Provider Standup']);

    const all = await syncMethod.handler({ scope: 'all' }, createCall(runtime)) as CalendarConsoleSyncResult;
    expect(all.events.map(e => e.title)).toEqual(['Past Retro', 'Morning Sync', 'Provider Standup']);

    const delProv = await deleteMethod.handler({ id: 'prov-today' }, createCall(runtime)) as { ok: boolean };
    expect(delProv.ok).toBe(true);
    const delLocal = await deleteMethod.handler({ id: 'created-1' }, createCall(runtime)) as { ok: boolean };
    expect(delLocal.ok).toBe(true);
  });

  it('accepts picker times and rejects malformed ones', async () => {
    const runtime = { config: { timezone: 'Asia/Shanghai' }, provider: undefined, auth: undefined } as unknown as CalendarRuntime;
    const create = createCalendarConsoleRpc().methods.get('create')!;
    const created = await create.handler({ title: 'Standup', date: '2026-11-20', time: '10:30:00' }, createCall(runtime)) as Record<string, unknown>;
    expect(created.time).toBe('10:30');
    expect(created.message).toBeUndefined();
    await expect(Promise.resolve().then(() => create.handler({ title: 'x', date: '2026-11-20', time: '25:00' }, createCall(runtime))))
      .rejects.toBeInstanceOf(PluginConsoleRpcError);
  });

  it('exports TSX workbench metadata, renders schedule groups without raw controls, and compiles cleanly', async () => {
    expect(meta).toMatchObject({
      title: '日历日程',
      titleI18n: { en: 'Calendar' },
      icon: 'Calendar',
      order: 53,
      requiredPermissions: ['calendar:read'],
    });
    expect(typeof CalendarPage).toBe('function');

    const config = makeConfig();
    const today = todayDateString('Asia/Shanghai');
    const rpc = createCalendarConsoleRpc();
    const runtime: CalendarRuntime = {
      config,
      provider: {
        name: 'google',
        listEvents: async () => [
          { id: 'p-1', title: 'Architecture Review', start: `${today}T11:00:00+08:00`, end: `${today}T12:00:00+08:00` },
        ],
        createEvent: async (input) => ({ id: 'l-1', title: input.title, start: input.start.toISOString(), end: input.end.toISOString() }),
      },
      auth: {} as CalendarRuntime['auth'],
    };
    const synced = await rpc.methods.get('sync')!.handler({ scope: 'upcoming' }, createCall(runtime)) as CalendarConsoleSyncResult;

    const html = renderToStaticMarkup(
      React.createElement(CalendarPage, { initialStatus: synced.status, initialEvents: synced }),
    );
    expect(html).toContain('console-stat-card');
    expect(html).toContain('Architecture Review');
    expect(html).toContain('Google Calendar');

    const pagePath = path.join(pkgRoot, 'pages/index/index.tsx');
    const source = fs.readFileSync(pagePath, 'utf8');
    expect(source).not.toMatch(/<(button|input|select|textarea|table|dialog|h1)\b/u);
    expect(source.match(/variant="destructive"/gu)).toHaveLength(1);
    expect(extractPageMetadata(source, pagePath)).toMatchObject({ title: '日历日程', icon: 'Calendar' });

    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhin-cal-client-build-'));
    try {
      const builder = new TypeScriptClientBuilder({
        outDir,
        projectRoot: pkgRoot,
      });
      const built = await builder.load<{ hash: string; metadata: Record<string, unknown> }>(pagePath, {
        owner: 'calendar',
        localName: 'index',
        feature: 'zhin.page',
        generation: 1,
      });
      expect(built.hash).toMatch(/^[0-9a-f]+$/u);
      expect(built.metadata).toMatchObject({ title: '日历日程', icon: 'Calendar' });
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });
});
