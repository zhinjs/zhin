import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { parseCommandDefinition } from 'zhin.js/command';
import { parseAgentToolDefinition } from '@zhin.js/tool';
import { PageChromeProvider, createPageChromeStore } from '@zhin.js/ui';
import { TypeScriptClientBuilder, extractPageMetadata } from '@zhin.js/pagemanager/client-build';
import { checkPluginPageUi } from '../../../../basic/cli/src/plugin-check/page-checks.js';
import plugin from '../plugin.ts';
import statusCommand from '../commands/process-status/index.ts';
import statusTool from '../skills/process-monitor/tools/process-status/index.ts';
import pageComponent, { meta as pageMeta } from '../pages/index/index.js';
import {
  classifyStartup,
  createProcessMonitorConsoleRpc,
  formatUptime,
  maskNotifyTarget,
  ProcessMonitor,
  processMonitorToken,
  resolveProcessMonitorConfig,
} from '../src/index.js';
import { HEARTBEAT_MS } from '../src/monitor.js';

(globalThis as { React?: typeof React }).React = React;

describe('@zhin.js/process-monitor runtime', () => {
  it('defines a valid Plugin Runtime entry', () => {
    expect(plugin.name).toBe('process-monitor');
  });

  it('publishes process status through an on-demand Skill', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../package.json'), 'utf8'));
    expect(pkg.files).toContain('skills');
    expect(pkg.files).not.toContain('tools');
    expect(pkg.zhin.features.map((entry: { package: string }) => entry.package))
      .toContain('@zhin.js/skill');
  });

  it('brands process-status command and tool', () => {
    expect(parseCommandDefinition(statusCommand)).toBe(statusCommand);
    expect(parseAgentToolDefinition(statusTool)).toBe(statusTool);
  });

  it('resolves default config', () => {
    expect(resolveProcessMonitorConfig({}).enabled).toBe(true);
  });

  it('formats uptime and status', () => {
    expect(formatUptime(65_000)).toContain('分钟');
    expect(new ProcessMonitor().formatStatus()).toContain('进程监控状态');
  });

  it('localizes command and tool status while preserving the same counters', async () => {
    let now = 0;
    const monitor = new ProcessMonitor({}, { now: () => now });
    now = 3_665_000;
    const context = { owner: {} as never, generation: 0, locale: 'en' as const, config: {},
      use: () => monitor as never, args: [], params: {}, input: undefined, formatCommand: () => undefined };
    const command = await statusCommand.execute(context);
    const tool = await statusTool.execute({}, context as never);
    for (const result of [command, tool]) {
      expect(result).toContain('Process status');
      expect(result).toContain('Uptime: 1h 1m');
      expect(result).toContain('Total restarts: 0');
      expect(result).not.toMatch(/\p{Script=Han}/u);
    }
    expect(monitor.state).toEqual({ restartCount: 0, crashCount: 0, totalUptime: 0 });
    expect(formatUptime(86_400_000, 'en')).toBe('1d 0h');
  });

  it('classifies hot reload (same pid) as start, not crash', () => {
    const now = Date.now();
    const state = {
      lastPid: process.pid,
      lastStartTime: now - 10_000,
      restartCount: 0,
      crashCount: 0,
      totalUptime: 0,
    };
    expect(classifyStartup(state, process.pid, now)).toEqual({ reason: 'start' });
  });

  it('classifies a quick relaunch without clean exit as crash', () => {
    const now = Date.now();
    const state = {
      lastPid: process.pid + 1,
      lastStartTime: now - 60_000,
      restartCount: 0,
      crashCount: 0,
      totalUptime: 0,
    };
    expect(classifyStartup(state, process.pid, now)).toEqual({ reason: 'crash', uptime: 60_000 });
  });

  it('classifies a quick relaunch after SIGTERM (cleanExit) as restart', () => {
    const now = Date.now();
    const state = {
      lastPid: process.pid + 1,
      lastStartTime: now - 60_000,
      cleanExit: true,
      restartCount: 0,
      crashCount: 0,
      totalUptime: 0,
    };
    expect(classifyStartup(state, process.pid, now)).toEqual({ reason: 'restart', uptime: 60_000 });
  });

  it('classifies a slow relaunch as restart', () => {
    const now = Date.now();
    const state = {
      lastPid: process.pid + 1,
      lastStartTime: now - 10 * 60_000,
      restartCount: 0,
      crashCount: 0,
      totalUptime: 0,
    };
    expect(classifyStartup(state, process.pid, now).reason).toBe('restart');
  });

  it('classifies a long run that stopped beating without a clean exit as crash', () => {
    const now = Date.now();
    const state = { lastPid: process.pid + 1, lastStartTime: now - 24 * 3_600_000, lastAliveTime: now - 30_000,
      cleanExit: false, restartCount: 0, crashCount: 0, totalUptime: 0 };
    expect(classifyStartup(state, process.pid, now)).toEqual({ reason: 'crash', uptime: 24 * 3_600_000 - 30_000 });
  });

  it('beats while running and marks a clean exit after dispose only for exit code 0', () => {
    vi.useFakeTimers();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhin-process-monitor-'));
    const stateFile = path.join(dir, 'state.json');
    const read = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    const before = new Set(process.listeners('exit'));
    let now = 1_000_000;
    try {
      const monitor = new ProcessMonitor({}, { stateFile, now: () => now });
      monitor.start();
      now += HEARTBEAT_MS;
      vi.advanceTimersByTime(HEARTBEAT_MS);
      expect(read()).toMatchObject({ lastAliveTime: now, cleanExit: false });
      monitor.dispose();
      const added = process.listeners('exit').filter(listener => !before.has(listener));
      expect(added).toHaveLength(1);
      const exit = added[0] as (code: number) => void;
      exit(1);
      expect(read().cleanExit).toBe(false);
      now += 5_000;
      exit(0);
      expect(read()).toMatchObject({ cleanExit: true, lastAliveTime: now });
      expect(fs.readdirSync(dir)).toEqual(['state.json']);
      fs.rmSync(stateFile);
      exit(0);
      expect(fs.existsSync(stateFile)).toBe(false);
      // A reload replaces the listener instead of adding one per generation.
      const reloaded = new ProcessMonitor({}, { stateFile, now: () => now });
      reloaded.start(); reloaded.dispose();
      expect(process.listeners('exit').filter(listener => !before.has(listener))).toHaveLength(1);
    } finally {
      vi.useRealTimers();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('notifies every webhook on a restart, bounded in time, even when one fails', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhin-process-monitor-'));
    const stateFile = path.join(dir, 'state.json');
    fs.writeFileSync(stateFile, JSON.stringify({ lastPid: process.pid + 1, lastStartTime: 1_000, lastAliveTime: 2_000,
      cleanExit: false, restartCount: 0, crashCount: 0, totalUptime: 0 }));
    const calls: [string, RequestInit | undefined][] = [];
    const monitor = new ProcessMonitor({ notifyChannels: [
      { type: 'webhook', target: 'https://dead.example/hook' }, { type: 'webhook', target: 'https://live.example/hook' },
    ] }, { stateFile, now: () => 60_000, fetch: (async (url: string, init?: RequestInit) => {
      calls.push([url, init]);
      if (url.includes('dead')) throw new Error('connect refused');
      return new Response('ok');
    }) as never });
    try {
      monitor.start();
      await vi.waitFor(() => expect(calls).toHaveLength(2));
      for (const [, init] of calls) expect(init!.signal).toBeInstanceOf(AbortSignal);
    } finally {
      monitor.dispose();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('process-status command returns status text', async () => {
    const monitor = new ProcessMonitor();
    const result = await statusCommand.execute({
      owner: {} as never,
      generation: 0,
      locale: 'zh-CN',
      formatCommand: () => undefined,
      config: {},
      use: () => monitor as never,
      args: [],
      params: {},
      input: undefined,
    });
    expect(String(result)).toContain('PID');
  });

  it('owns state and signal listeners per monitor instance', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhin-process-monitor-'));
    const beforeTerm = process.listenerCount('SIGTERM');
    const beforeInt = process.listenerCount('SIGINT');
    const left = new ProcessMonitor({}, { stateFile: path.join(dir, 'left.json') });
    const right = new ProcessMonitor({}, { stateFile: path.join(dir, 'right.json') });

    left.start();
    right.start();
    expect(left.started).toBe(true);
    expect(right.started).toBe(true);
    expect(process.listenerCount('SIGTERM')).toBe(beforeTerm + 2);
    expect(process.listenerCount('SIGINT')).toBe(beforeInt + 2);

    left.dispose();
    right.dispose();
    expect(process.listenerCount('SIGTERM')).toBe(beforeTerm);
    expect(process.listenerCount('SIGINT')).toBe(beforeInt);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('exposes Console RPC status snapshot via createProcessMonitorConsoleRpc', async () => {
    let now = 1_000;
    const monitor = new ProcessMonitor({}, { now: () => now });
    now = 66_000;
    const rpc = createProcessMonitorConsoleRpc();
    const statusMethod = rpc.methods.get('status');
    expect(statusMethod).toBeDefined();
    expect(statusMethod?.page).toBe('index');
    expect(statusMethod?.requiredPermissions).toContain('process-monitor:read');

    const snapshot = await statusMethod?.handler(
      {},
      {
        signal: new AbortController().signal,
        runtime: {
          owner: 'root/process-monitor' as never,
          generation: 1,
          operator: true,
          project: () => undefined,
          use: (token: unknown) => (token === processMonitorToken ? monitor : undefined),
        } as never,
      },
    ) as Record<string, unknown>;

    expect(snapshot).toMatchObject({
      pid: process.pid,
      uptime: formatUptime(65_000),
      restartCount: 0,
      healthy: true,
    });
    expect(typeof snapshot.rssMb).toBe('number');
    expect(typeof snapshot.heapUsedMb).toBe('number');
    expect(typeof snapshot.heapTotalMb).toBe('number');
    expect(typeof snapshot.externalMb).toBe('number');
    expect(typeof snapshot.cpuUserMs).toBe('number');
    expect(Array.isArray(snapshot.cpuLoadAvg)).toBe(true);
    expect(snapshot.notifyConfig).toMatchObject({ enabled: true, channelsCount: 0 });
  });

  it('exposes refresh and test-notify RPCs with masked webhook targets', async () => {
    const mockFetch = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    let now = 10_000;
    const monitor = new ProcessMonitor(
      {
        notifyChannels: [
          { type: 'webhook', target: 'https://hooks.example.com/services/secret-token-123?token=abc' },
        ],
      },
      { now: () => now, fetch: mockFetch as typeof fetch },
    );
    const rpc = createProcessMonitorConsoleRpc();
    const call = {
      signal: new AbortController().signal,
      runtime: {
        owner: 'root/process-monitor' as never,
        generation: 1,
        operator: true,
        project: () => undefined,
        use: (token: unknown) => (token === processMonitorToken ? monitor : undefined),
      } as never,
    };

    now = 25_000;
    const refreshMethod = rpc.methods.get('refresh');
    expect(refreshMethod).toBeDefined();
    const refreshed = await refreshMethod?.handler({}, call) as Record<string, unknown>;
    expect(refreshed.uptimeMs).toBe(15_000);
    expect((refreshed.notifyConfig as { channels: Array<{ target: string }> }).channels[0]?.target).not.toContain('token=abc');
    expect(maskNotifyTarget('https://hooks.example.com/hooks/abcd1234?secret=xyz')).toBe('https://hooks.example.com/hooks/***?***');

    const notifyMethod = rpc.methods.get('test-notify');
    expect(notifyMethod?.requiredPermissions).toContain('process-monitor:write');
    const notifyResult = await notifyMethod?.handler({}, call) as Record<string, unknown>;
    expect(notifyResult).toMatchObject({
      ok: true,
      sentCount: 1,
      failedCount: 0,
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toMatchObject({ event: 'process_monitor_test' });
  });

  it('redacts untrusted webhook path segments, sanitizes fetch errors, and omits raw error details from readonly status', async () => {
    expect(maskNotifyTarget('https://hooks.example.com/TOKEN/send?secret=xyz')).toBe('https://hooks.example.com/***?***');
    expect(maskNotifyTarget('https://hooks.example.com/TOKEN')).toBe('https://hooks.example.com/***');
    expect(maskNotifyTarget('https://hooks.example.com/notify?secret=1')).toBe('https://hooks.example.com/notify?***');

    const failingFetch = vi.fn(async (url: string | URL | Request) => {
      throw new Error(`request to ${String(url)} failed: connect ECONNREFUSED 10.0.0.5:8080`);
    });
    const monitor = new ProcessMonitor(
      {
        notifyChannels: [
          { type: 'webhook', target: 'https://hooks.example.com/SECRET_TOKEN/send?token=abc' },
        ],
      },
      { fetch: failingFetch as unknown as typeof fetch },
    );
    const rpc = createProcessMonitorConsoleRpc(monitor);
    const call = { signal: new AbortController().signal };

    const notifyResult = await rpc.methods.get('test-notify')!.handler({}, call) as {
      ok: boolean;
      failedCount: number;
      results: Array<{ target: string; error?: string }>;
    };
    expect(notifyResult.ok).toBe(false);
    expect(notifyResult.failedCount).toBe(1);
    expect(notifyResult.results[0]?.target).toBe('https://hooks.example.com/***?***');
    expect(notifyResult.results[0]?.error).not.toContain('SECRET_TOKEN');
    expect(notifyResult.results[0]?.error).not.toContain('token=abc');
    expect(notifyResult.results[0]?.error).toContain('https://hooks.example.com/***?***');

    const statusSnapshot = rpc.methods.get('status')!.handler({}, call) as {
      lastTestNotify?: { message: string; results: Array<Record<string, unknown>> };
    };
    expect(statusSnapshot.lastTestNotify).toBeDefined();
    expect(statusSnapshot.lastTestNotify?.message).toBe('Sent 0, failed 1');
    expect(statusSnapshot.lastTestNotify?.results[0]?.error).toBeUndefined();
    expect(JSON.stringify(statusSnapshot)).not.toContain('ECONNREFUSED');
    expect(JSON.stringify(statusSnapshot)).not.toContain('10.0.0.5');
    expect(JSON.stringify(statusSnapshot)).not.toContain('SECRET_TOKEN');
  });

  it('defines standalone TSX Console workbench metadata, renders UI components, and compiles cleanly', async () => {
    expect(pageMeta).toMatchObject({
      title: '进程监控',
      titleI18n: { en: 'Process Monitor' },
      icon: 'Activity',
      order: 56,
      requiredPermissions: ['process-monitor:read'],
    });
    expect(typeof pageComponent).toBe('function');

    const pagePath = path.join(import.meta.dirname, '../pages/index/index.tsx');
    const source = fs.readFileSync(pagePath, 'utf8');
    expect(extractPageMetadata(source, pagePath)).toMatchObject({
      title: '进程监控',
      icon: 'Activity',
    });

    const monitor = new ProcessMonitor({
      notifyChannels: [{ type: 'webhook', target: 'https://hooks.example.com/notify?secret=1' }],
    });
    const snapshot = monitor.getConsoleSnapshot('zh-CN');
    const html = renderToStaticMarkup(
      React.createElement(
        PageChromeProvider,
        { store: createPageChromeStore() },
        React.createElement(pageComponent, { initialData: snapshot }),
      ),
    );
    expect(html).not.toContain('data-slot="workbench-hero"');
    expect(html).toContain('data-slot="stat-grid"');
    expect(html).toContain('data-slot="stat-card"');
    expect(html).not.toMatch(/<(button|input|select|textarea|table|dialog|h1)\b(?![^>]*console-)/u);

    const eventLoopHtml = renderToStaticMarkup(
      React.createElement(
        PageChromeProvider,
        { store: createPageChromeStore() },
        React.createElement(pageComponent, { initialData: snapshot, initialTab: 'eventloop' }),
      ),
    );
    expect(eventLoopHtml).toContain('事件循环利用率');
    expect(eventLoopHtml).toContain('data-slot="table"');

    const diagHtml = renderToStaticMarkup(
      React.createElement(
        PageChromeProvider,
        { store: createPageChromeStore() },
        React.createElement(pageComponent, { initialData: snapshot, initialTab: 'diagnostics' }),
      ),
    );
    expect(diagHtml).toContain('https://hooks.example.com/notify?***');

    const uiReport = checkPluginPageUi(path.join(import.meta.dirname, '..'));
    expect(uiReport.findings).toEqual([]);
    expect(uiReport.directiveProblems).toEqual([]);

    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhin-pm-client-build-'));
    try {
      const builder = new TypeScriptClientBuilder({
        outDir,
        projectRoot: path.join(import.meta.dirname, '..'),
      });
      const loaded = await builder.load<{ module: string; hash: string; metadata: Record<string, unknown> }>(pagePath, {
        owner: 'process-monitor',
        localName: 'index',
        feature: 'zhin.page',
        generation: 1,
      });
      expect(loaded.hash).toMatch(/^[0-9a-f]+$/u);
      expect(loaded.metadata).toMatchObject({ title: '进程监控', icon: 'Activity' });
      const writtenFiles = fs.readdirSync(outDir).filter(file => file.endsWith('.js'));
      expect(writtenFiles.length).toBe(1);
      const compiled = fs.readFileSync(path.join(outDir, writtenFiles[0]!), 'utf8');
      expect(compiled.length).toBeGreaterThan(100);
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });

  it('updates runtime alert policy via update-policy Console RPC', () => {
    const monitor = new ProcessMonitor({ enabled: true, notifyOnStart: true });
    const rpc = createProcessMonitorConsoleRpc(monitor);
    const updateMethod = rpc.methods.get('update-policy');
    expect(updateMethod).toBeDefined();
    expect(updateMethod?.requiredPermissions).toContain('process-monitor:write');
    const updated = updateMethod?.handler(
      { enabled: false, notifyOnCrash: false, heapWarnPercent: 75, rssWarnMb: 512, eventLoopWarnMs: 25 },
      { signal: new AbortController().signal },
    ) as Record<string, unknown>;
    expect(updated.healthy).toBe(false);
    expect(updated.notifyConfig).toMatchObject({ enabled: false, notifyOnCrash: false });
    expect(updated.alertPolicy).toEqual({ heapWarnPercent: 75, rssWarnMb: 512, eventLoopWarnMs: 25 });
  });

  it('renders ProcessMonitorWorkbench safely with empty {} or null payload', () => {
    for (const initialTab of ['resources', 'eventloop', 'diagnostics'] as const) {
      const emptyHtml = renderToStaticMarkup(
        React.createElement(
          PageChromeProvider,
          { store: createPageChromeStore() },
          React.createElement(pageComponent, { initialData: {}, initialTab }),
        ),
      );
      expect(emptyHtml).not.toContain('data-slot="workbench-hero"');
      expect(emptyHtml).toContain('data-slot="stat-grid"');
      if (initialTab === 'resources' || initialTab === 'diagnostics') {
        expect(emptyHtml).toContain('0 / 0');
      }
    }

    const nullHtml = renderToStaticMarkup(
      React.createElement(
        PageChromeProvider,
        { store: createPageChromeStore() },
        React.createElement(pageComponent, { initialData: null }),
      ),
    );
    expect(nullHtml.length).toBeGreaterThan(0);
  });
});
