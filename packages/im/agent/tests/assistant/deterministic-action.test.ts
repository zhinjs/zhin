import { describe, expect, it, vi, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  TimerScheduler,
  createScheduleJobStoreFromConfig,
  createNotificationRouter,
  type ScheduleJob,
} from '../../src/assistant/index.js';
import { encodeScheduleJob, decodeScheduleJob } from '../../src/assistant/job-storage.js';

function createTempDir(): string {
  return mkdtempSync(join(tmpdir(), 'zhin-deterministic-sched-'));
}

describe('deterministic schedule actions (template / tool / webhook)', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    while (tempDirs.length) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it('round-trips template, tool, and webhook actions through SQLite row encoding', () => {
    const base = {
      id: 'j1',
      enabled: true,
      schedule: { kind: 'solar' as const, cron: '0 0 9 * * *' },
      notify: { channel: 'silent' as const },
      createdAt: 1000,
      updatedAt: 1000,
      state: {},
    };
    const jobs: ScheduleJob[] = [
      { ...base, id: 'j-tpl', action: { kind: 'template', template: 'Hi ${bot.menu}' } },
      { ...base, id: 'j-tool', action: { kind: 'tool', tool: 'weather', args: { city: 'Beijing' } } },
      { ...base, id: 'j-wh', action: { kind: 'webhook', url: 'https://example.com/hook', method: 'PUT', headers: { 'X-Token': 'abc' }, body: '{"a":1}' } },
    ];
    for (const job of jobs) {
      const encoded = encodeScheduleJob(job, 0);
      const decoded = decodeScheduleJob(encoded);
      expect(decoded.action).toEqual(job.action);
    }
  });

  it('executes template job without invoking LLM and delivers verbatim template to Zhin native outbound parser', async () => {
    const dir = createTempDir();
    tempDirs.push(dir);
    const store = createScheduleJobStoreFromConfig(dir);
    const dueRun = vi.fn();
    const sent: string[] = [];
    const router = createNotificationRouter({
      resolveAdapter: () => undefined,
      sendIm: async (_notify, content) => {
        sent.push(content);
        return { status: 'sent' };
      },
    });
    const scheduler = new TimerScheduler({
      store,
      due: { run: dueRun },
      router,
    });
    await scheduler.addJob({
      id: 'tpl-1',
      label: '喝水提醒',
      enabled: true,
      schedule: { kind: 'solar', cron: '0 0 9 * * *' },
      action: { kind: 'template', template: '早安 ${bot.prefix} <text>记得喝水</text>' },
      notify: { channel: 'im', target: { channel: 'im', scene: { platform: 'sandbox', endpointKey: 'bot1', sceneId: 'u1', kind: 'private' } } },
    });

    await scheduler.runJobNow('tpl-1');
    expect(dueRun).not.toHaveBeenCalled();
    expect(sent).toEqual(['早安 ${bot.prefix} <text>记得喝水</text>']);
    const updated = (await scheduler.listJobs()).find(j => j.id === 'tpl-1');
    expect(updated?.state.lastStatus).toBe('ok');
    expect(updated?.state.lastExecutedAt).toBeTypeOf('number');
    scheduler.unload();
    await scheduler.stop();
  });

  it('executes tool job directly, delivers output, and records error on failure', async () => {
    const dir = createTempDir();
    tempDirs.push(dir);
    const store = createScheduleJobStoreFromConfig(dir);
    const dueRun = vi.fn();
    const sent: string[] = [];
    const router = createNotificationRouter({
      resolveAdapter: () => undefined,
      sendIm: async (_notify, content) => {
        sent.push(content);
        return { status: 'sent' };
      },
    });
    const invokeTool = vi.fn(async (toolName: string, args: Record<string, unknown>) => {
      if (toolName === 'weather') return { ok: true, output: { city: args.city, temp: 22 } };
      return { ok: false, error: `工具不存在: ${toolName}` };
    });
    const scheduler = new TimerScheduler({
      store,
      due: { run: dueRun },
      router,
      invokeTool,
    });
    const imTarget = { channel: 'im' as const, target: { channel: 'im' as const, scene: { platform: 'sandbox', endpointKey: 'bot1', sceneId: 'u1', kind: 'private' as const } } };

    await scheduler.addJob({
      id: 'tool-ok',
      enabled: true,
      schedule: { kind: 'solar', cron: '0 0 9 * * *' },
      action: { kind: 'tool', tool: 'weather', args: { city: 'Beijing' } },
      notify: imTarget,
    });
    await scheduler.addJob({
      id: 'tool-bad',
      enabled: true,
      schedule: { kind: 'solar', cron: '0 0 9 * * *' },
      action: { kind: 'tool', tool: 'missing_tool' },
      notify: imTarget,
    });

    await scheduler.runJobNow('tool-ok');
    expect(dueRun).not.toHaveBeenCalled();
    expect(invokeTool).toHaveBeenCalledWith('weather', { city: 'Beijing' }, expect.objectContaining({ job: expect.objectContaining({ id: 'tool-ok' }) }));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('"city": "Beijing"');
    expect((await scheduler.listJobs()).find(j => j.id === 'tool-ok')?.state.lastStatus).toBe('ok');

    await scheduler.runJobNow('tool-bad');
    const bad = (await scheduler.listJobs()).find(j => j.id === 'tool-bad');
    expect(bad?.state.lastStatus).toBe('error');
    expect(bad?.state.lastError).toContain('工具不存在');
    scheduler.unload();
    await scheduler.stop();
  });

  it('executes webhook job with 2xx IM delivery and non-2xx error recording, and supports updateJob switching kinds', async () => {
    const dir = createTempDir();
    tempDirs.push(dir);
    const store = createScheduleJobStoreFromConfig(dir);
    const dueRun = vi.fn();
    const sent: string[] = [];
    const router = createNotificationRouter({
      resolveAdapter: () => undefined,
      sendIm: async (_notify, content) => {
        sent.push(content);
        return { status: 'sent' };
      },
    });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('ok-body', { status: 200 }))
      .mockResolvedValueOnce(new Response('upstream error', { status: 502 }));
    vi.stubGlobal('fetch', fetchMock);

    const scheduler = new TimerScheduler({
      store,
      due: { run: dueRun },
      router,
    });
    const imTarget = { channel: 'im' as const, target: { channel: 'im' as const, scene: { platform: 'sandbox', endpointKey: 'bot1', sceneId: 'u1', kind: 'private' as const } } };

    await scheduler.addJob({
      id: 'wh-1',
      enabled: true,
      schedule: { kind: 'solar', cron: '0 0 9 * * *' },
      action: { kind: 'webhook', url: 'https://example.com/hook', method: 'POST', body: '{"ping":1}' },
      notify: imTarget,
    });

    await scheduler.runJobNow('wh-1');
    expect(dueRun).not.toHaveBeenCalled();
    expect(sent).toEqual(['ok-body']);
    expect((await scheduler.listJobs()).find(j => j.id === 'wh-1')?.state.lastStatus).toBe('ok');

    await scheduler.runJobNow('wh-1');
    const failed = (await scheduler.listJobs()).find(j => j.id === 'wh-1');
    expect(failed?.state.lastStatus).toBe('error');
    expect(failed?.state.lastError).toContain('HTTP 502');

    // Switch kind via updateJob
    const switched = await scheduler.updateJob('wh-1', {
      actionKind: 'template',
      template: 'Switched ${bot.menu}',
    });
    expect(switched?.action).toEqual({ kind: 'template', template: 'Switched ${bot.menu}' });
    await scheduler.runJobNow('wh-1');
    expect(sent[1]).toBe('Switched ${bot.menu}');

    scheduler.unload();
    await scheduler.stop();
  });
});
