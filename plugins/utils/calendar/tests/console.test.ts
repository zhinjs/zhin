import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { PluginConsoleRpcError, type PluginConsoleRpcCall } from 'zhin.js';
import { TypeScriptClientBuilder, extractPageMetadata } from '@zhin.js/pagemanager/client-build';
import { checkPluginPageUi } from '../../../../basic/cli/src/plugin-check/page-checks.js';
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

  it('marks active DB-authorized OAuth provider as configured even when config refresh_token is empty', () => {
    const config = makeConfig({
      google: {
        enabled: true,
        client_id: 'cid',
        client_secret: 'csec',
        refresh_token: '',
        calendar_id: 'primary',
        token_file: '',
      },
    });
    const fakeProvider: CalendarProvider = {
      name: 'google',
      listEvents: async () => [],
      createEvent: async () => ({ id: '1', title: 'Test', start: '', end: '' }),
    };
    const runtime: CalendarRuntime = {
      config,
      provider: fakeProvider,
      auth: {} as CalendarRuntime['auth'],
    };

    const status = createCalendarConsoleRpc().methods.get('status')!.handler({}, createCall(runtime)) as CalendarConsoleStatus;
    const googleConn = status.connections.find(c => c.id === 'google');
    expect(googleConn).toMatchObject({
      enabled: true,
      configured: true,
      active: true,
      detail: 'primary',
    });
  });

  it('syncs provider events + local events, starts upcoming sync 1 day early, and validates provider vs local deletion', async () => {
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
        id: 'prov-early',
        title: 'Early Morning Sync',
        start: `${today}T01:00:00+08:00`,
        end: `${today}T01:30:00+08:00`,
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
    const localOnlyRuntime: CalendarRuntime = {
      config,
      provider: undefined,
      auth: {} as CalendarRuntime['auth'],
    };

    const rpc = createCalendarConsoleRpc();
    const syncMethod = rpc.methods.get('sync')!;
    const createMethod = rpc.methods.get('create')!;
    const deleteMethod = rpc.methods.get('delete')!;

    const localCreated = await createMethod.handler(
      { title: 'Morning Sync', date: today, time: '09:00', location: 'Online' },
      createCall(localOnlyRuntime),
    ) as { id: string };

    const upcoming = await syncMethod.handler({ scope: 'upcoming' }, createCall(runtime)) as CalendarConsoleSyncResult;
    expect(listEvents).toHaveBeenCalledTimes(1);
    const [fromArg] = listEvents.mock.calls[0] as unknown as [Date, Date];
    expect(fromArg.getTime()).toBeLessThanOrEqual(new Date(`${today}T00:00:00+08:00`).getTime() - 24 * 60 * 60 * 1000);
    expect(upcoming.events.map(e => e.title)).toEqual(['Early Morning Sync', 'Morning Sync', 'Provider Standup']);

    const all = await syncMethod.handler({ scope: 'all' }, createCall(runtime)) as CalendarConsoleSyncResult;
    expect(all.events.map(e => e.title)).toEqual(['Past Retro', 'Early Morning Sync', 'Morning Sync', 'Provider Standup']);

    // Provider without deleteEvent rejects with `unsupported` rather than hiding locally.
    await expect(
      Promise.resolve().then(() => deleteMethod.handler({ id: 'prov-today' }, createCall(runtime))),
    ).rejects.toMatchObject({ code: 'unsupported' });

    const delLocal = await deleteMethod.handler({ id: localCreated.id }, createCall(runtime)) as { ok: boolean };
    expect(delLocal.ok).toBe(true);

    const afterDeleteSync = await syncMethod.handler({ scope: 'all' }, createCall(runtime)) as CalendarConsoleSyncResult;
    expect(afterDeleteSync.events.map(e => e.id)).not.toContain(localCreated.id);
    expect(afterDeleteSync.events.map(e => e.id)).toContain('prov-today');

    // When provider supports deleteEvent, deleting a synced event calls remote delete and removes it.
    const deleteEventSpy = vi.fn(async () => {});
    const deletableRuntime: CalendarRuntime = {
      config,
      provider: { ...fakeProvider, deleteEvent: deleteEventSpy } as CalendarProvider,
      auth: {} as CalendarRuntime['auth'],
    };
    const delProvSupported = await deleteMethod.handler({ id: 'prov-today' }, createCall(deletableRuntime)) as { ok: boolean };
    expect(delProvSupported.ok).toBe(true);
    expect(deleteEventSpy).toHaveBeenCalledWith('prov-today', expect.any(AbortSignal));
  });

  it('interprets picker date/time in runtime.config.timezone regardless of process TZ', async () => {
    const previousTz = process.env.TZ;
    process.env.TZ = 'America/New_York';
    try {
      const config = makeConfig({ timezone: 'Asia/Shanghai' });
      const createSpy = vi.fn(async (input: { start: Date; end: Date; title: string }) => ({
        id: 'tz-1',
        title: input.title,
        start: input.start.toISOString(),
        end: input.end.toISOString(),
      }));
      const runtime: CalendarRuntime = {
        config,
        provider: {
          name: 'google',
          listEvents: async () => [],
          createEvent: createSpy,
        },
        auth: {} as CalendarRuntime['auth'],
      };

      const createMethod = createCalendarConsoleRpc().methods.get('create')!;
      await createMethod.handler({ title: 'Zoned Event', date: '2026-11-20', time: '09:00' }, createCall(runtime));
      expect(createSpy).toHaveBeenCalledTimes(1);
      const createdInput = createSpy.mock.calls[0]![0]!;
      // 09:00 Asia/Shanghai (UTC+8) == 01:00 UTC
      expect(createdInput.start.toISOString()).toBe('2026-11-20T01:00:00.000Z');
      expect(createdInput.end.toISOString()).toBe('2026-11-20T02:00:00.000Z');
    } finally {
      if (previousTz === undefined) delete process.env.TZ;
      else process.env.TZ = previousTz;
    }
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

  it('updates local events and rejects unsupported remote updates via update RPC', async () => {
    const runtime = { config: { timezone: 'Asia/Shanghai' }, provider: undefined, auth: undefined } as unknown as CalendarRuntime;
    const rpc = createCalendarConsoleRpc();
    const created = await rpc.methods.get('create')!.handler(
      { title: 'Initial Review', date: '2026-12-20', time: '14:00', location: 'Room A' },
      createCall(runtime),
    ) as { id: string };

    const updated = await rpc.methods.get('update')!.handler(
      { id: created.id, title: 'Updated Review', date: '2026-12-21', time: '15:30', allDay: false, location: 'Room B' },
      createCall(runtime),
    ) as { ok: boolean; item: { title: string; date: string; time: string; location?: string } };
    expect(updated.ok).toBe(true);
    expect(updated.item).toMatchObject({
      title: 'Updated Review',
      date: '2026-12-21',
      time: '15:30',
      location: 'Room B',
    });

    const remoteRuntime: CalendarRuntime = {
      config: makeConfig(),
      provider: {
        name: 'google',
        listEvents: async () => [
          { id: 'remote-1', title: 'Remote Sync', start: '2026-12-22T10:00:00+08:00' },
        ],
        createEvent: async (input) => ({ id: 'l-1', title: input.title, start: input.start.toISOString() }),
      },
      auth: {} as CalendarRuntime['auth'],
    };
    await rpc.methods.get('sync')!.handler({ scope: 'all' }, createCall(remoteRuntime));
    await expect(
      Promise.resolve().then(() =>
        rpc.methods.get('update')!.handler(
          { id: 'remote-1', title: 'Attempt Edit', date: '2026-12-22', time: '11:00' },
          createCall(remoteRuntime),
        ),
      ),
    ).rejects.toMatchObject({ code: 'unsupported' });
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
    expect(html).not.toContain('data-slot="workbench-hero"');
    expect(html).toContain('data-slot="stat-grid"');
    expect(html).toContain('data-slot="stat-card"');
    expect(html).toContain('data-slot="master-detail-workbench"');
    expect(html).toContain('data-slot="bot-rail-item"');
    expect(html).toContain('今日日期');
    expect(html).toContain('今日农历');
    expect(html).toContain('节气提示');
    expect(html).toContain('Architecture Review');
    expect(html).toContain('Google Calendar');

    const pagePath = path.join(pkgRoot, 'pages/index/index.tsx');
    const source = fs.readFileSync(pagePath, 'utf8');
    expect(source).not.toMatch(/<(button|input|select|textarea|table|dialog|h1)\b/u);
    expect(source).not.toContain("value: 'daily'");
    expect(source).not.toContain("value: 'weekly'");
    expect(source.match(/variant="destructive"/gu)).toHaveLength(1);
    expect(extractPageMetadata(source, pagePath)).toMatchObject({ title: '日历日程', icon: 'Calendar' });

    const uiReport = checkPluginPageUi(pkgRoot);
    expect(uiReport.findings).toEqual([]);
    expect(uiReport.directiveProblems).toEqual([]);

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

  it('renders CalendarPage safely with empty {} or null initial payload', () => {
    const emptyHtml = renderToStaticMarkup(
      React.createElement(CalendarPage, { initialStatus: {} as never, initialEvents: {} as never }),
    );
    expect(emptyHtml).not.toContain('data-slot="workbench-hero"');
    expect(emptyHtml).toContain('data-slot="stat-grid"');
    expect(emptyHtml).toContain('data-slot="master-detail-workbench"');

    const nullHtml = renderToStaticMarkup(
      React.createElement(CalendarPage, { initialStatus: null as never, initialEvents: null as never }),
    );
    expect(nullHtml).toContain('console-loading-block');

    const defaultHtml = renderToStaticMarkup(React.createElement(CalendarPage, {}));
    expect(defaultHtml).toContain('console-loading-block');
  });
});
