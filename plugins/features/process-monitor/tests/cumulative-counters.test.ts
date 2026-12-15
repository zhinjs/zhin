import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import page from '../pages/index/index.js';
import { EVENT_RETENTION_MS, ProcessMonitor } from '../src/index.js';

(globalThis as { React?: typeof React }).React = React;

const HOUR = 60 * 60 * 1000;
const dirs: string[] = [];
function stateFile(content?: unknown): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhin-pm-cumulative-'));
  dirs.push(dir);
  const file = path.join(dir, 'process-state.json');
  if (content !== undefined) fs.writeFileSync(file, JSON.stringify(content));
  return file;
}
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

async function started(monitor: ProcessMonitor): Promise<void> {
  monitor.start();
  await new Promise(resolve => setTimeout(resolve, 0));
  monitor.dispose();
}

describe('process monitor: this run vs cumulative (#1250)', () => {
  it('keeps legacy counters, estimates their start from the file, and starts timestamped events', async () => {
    const now = Date.UTC(2026, 10, 14, 12);
    const file = stateFile({ lastPid: process.pid + 1, lastStartTime: now - 60_000, restartCount: 367, crashCount: 1125, totalUptime: 87 * 24 * HOUR });
    const birth = new Date(Date.UTC(2026, 0, 2, 12));
    fs.utimesSync(file, birth, birth);
    const monitor = new ProcessMonitor({ notifyOnCrash: false, notifyOnRestart: false, notifyOnStart: false }, { stateFile: file, now: () => now });
    await started(monitor);

    const status = monitor.getStatus('en');
    expect(status.crashCount).toBe(1126);
    expect(status.restartCount).toBe(367);
    expect(status.trackingSinceEstimated).toBe(true);
    expect(status.trackingSince).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
    expect(status.startReason).toBe('crash');
    // Only the crash seen after the upgrade has a timestamp; the window is still partial.
    expect(status.crashesLast24h).toBe(1);
    expect(status.restartsLast24h).toBe(0);
    expect(status.last24hComplete).toBe(false);
    expect(status.uptimeI18n.en).not.toMatch(/\p{Script=Han}/u);
    expect(status.totalUptimeI18n['zh-CN']).toContain('87天');

    const persisted = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
    expect(persisted).toMatchObject({ crashCount: 1126, restartCount: 367, trackingSinceEstimated: true });
    expect(persisted.events).toEqual([{ reason: 'crash', at: now }]);
  });

  it('counts only the last 24 hours and drops events past retention', async () => {
    const now = Date.UTC(2026, 10, 14, 12);
    const file = stateFile({
      lastPid: process.pid + 1, lastStartTime: now - 10 * 60_000, cleanExit: true,
      restartCount: 3, crashCount: 2, totalUptime: 0, trackingSince: now - 40 * 24 * HOUR, eventsSince: now - 40 * 24 * HOUR,
      events: [
        { reason: 'crash', at: now - EVENT_RETENTION_MS - HOUR },
        { reason: 'crash', at: now - 30 * HOUR },
        { reason: 'crash', at: now - 2 * HOUR },
        { reason: 'restart', at: now - HOUR },
      ],
    });
    const monitor = new ProcessMonitor({ notifyOnCrash: false, notifyOnRestart: false, notifyOnStart: false }, { stateFile: file, now: () => now });
    await started(monitor);
    const status = monitor.getStatus();
    expect(status.startReason).toBe('restart');
    expect(status.crashesLast24h).toBe(1);
    expect(status.restartsLast24h).toBe(2);
    expect(status.last24hComplete).toBe(true);
    expect(status.trackingSinceEstimated).toBe(false);
    expect(monitor.state.events?.some(event => event.at < now - EVENT_RETENTION_MS)).toBe(false);
  });

  it('dates trackingSince by the local day of the process zone (#1250)', async () => {
    const previous = process.env.TZ;
    process.env.TZ = 'Asia/Shanghai';
    try {
      const now = Date.UTC(2026, 10, 14, 12);
      const since = Date.parse('2026-01-05T17:00:00Z');
      const file = stateFile({ lastPid: process.pid + 1, lastStartTime: now - 60_000, cleanExit: true, restartCount: 0, crashCount: 0, totalUptime: 0, trackingSince: since, eventsSince: since, events: [] });
      const monitor = new ProcessMonitor({ notifyOnCrash: false, notifyOnRestart: false, notifyOnStart: false }, { stateFile: file, now: () => now });
      await started(monitor);
      expect(monitor.getStatus('en').trackingSince).toBe('2026-01-06');
    } finally {
      if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous;
    }
  });

  it('treats a non-finite trackingSince / eventsSince (1e999 parses to Infinity) as missing', async () => {
    const now = Date.UTC(2026, 10, 14, 12);
    const file = stateFile();
    fs.writeFileSync(file, '{"restartCount":1,"crashCount":0,"totalUptime":0,"trackingSince":1e999,"eventsSince":-1e999,"events":[]}');
    const monitor = new ProcessMonitor({ notifyOnCrash: false, notifyOnRestart: false, notifyOnStart: false }, { stateFile: file, now: () => now });
    await started(monitor);
    const status = monitor.getStatus('en');
    expect(status.trackingSinceEstimated).toBe(true);
    expect(status.trackingSince).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
    const persisted = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
    expect(Number.isFinite(persisted.trackingSince)).toBe(true);
    expect(persisted.eventsSince).toBe(now);
  });

  it('a fresh state file records its own start', async () => {
    const now = Date.UTC(2026, 10, 14, 12);
    const file = stateFile();
    const monitor = new ProcessMonitor({ notifyOnStart: false }, { stateFile: file, now: () => now });
    await started(monitor);
    expect(monitor.getStatus()).toMatchObject({ trackingSinceEstimated: false, restartCount: 0, crashCount: 0, startReason: 'start' });
    expect(monitor.formatStatus('zh-CN')).toContain('以上累计自');
  });

  it('renders this run, cumulative counters, and event timeline in the TSX workbench', async () => {
    const now = Date.UTC(2026, 10, 14, 12);
    const file = stateFile({
      lastPid: process.pid + 1,
      lastStartTime: now - 60_000,
      restartCount: 5,
      crashCount: 2,
      totalUptime: 36 * HOUR,
      trackingSince: Date.UTC(2026, 0, 2, 12),
      eventsSince: Date.UTC(2026, 0, 2, 12),
      events: [{ reason: 'restart', at: now - HOUR }],
    });
    const monitor = new ProcessMonitor({ notifyOnCrash: false, notifyOnRestart: false, notifyOnStart: false }, { stateFile: file, now: () => now });
    await started(monitor);

    const snapshot = monitor.getConsoleSnapshot('zh-CN');
    expect(snapshot.restartCount).toBe(5);
    expect(snapshot.crashCount).toBe(3);
    expect(snapshot.events.length).toBe(2);
    expect(snapshot.events[0]?.reason).toBe('crash');

    const html = renderToStaticMarkup(React.createElement(page, { initialData: snapshot }));
    expect(html).not.toContain('data-slot="workbench-hero"');
    expect(html).toContain('data-slot="stat-grid"');
    expect(html).toContain('本次运行时长');
    expect(html).toContain(snapshot.uptimeI18n['zh-CN']);
    expect(html).toContain('历史累计运行');
    expect(html).toContain(snapshot.totalUptimeI18n['zh-CN']);
    expect(html).toContain('自 2026-01-02');
    expect(html).toContain('重启 / 崩溃计数');
    expect(html).toContain('5 / 3');

    const diagHtml = renderToStaticMarkup(React.createElement(page, { initialData: snapshot, initialTab: 'diagnostics' }));
    expect(diagHtml).toContain('5 / 3');
    expect(diagHtml).toContain('console-timeline');
  });
});
