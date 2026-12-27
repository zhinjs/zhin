import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { dnsLookupMock } = vi.hoisted(() => ({
  dnsLookupMock: vi.fn(async () => [{ address: '93.184.216.34', family: 4 }]),
}));

vi.mock('node:dns/promises', () => ({
  lookup: dnsLookupMock,
}));

/** Addresses each request was allowed to connect to; the response comes from the stubbed `fetch`. */
const { pinnedAddresses } = vi.hoisted(() => ({ pinnedAddresses: [] as string[][] }));
vi.mock('@zhin.js/kernel', async importOriginal => ({
  ...await importOriginal<typeof import('@zhin.js/kernel')>(),
  pinnedFetch: async (url: URL, addresses: string[], init: RequestInit) => {
    pinnedAddresses.push([...addresses]);
    return globalThis.fetch(url.href, init);
  },
}));

import {
  TimerScheduler,
  createScheduleJobStoreFromConfig,
  createNotificationRouter,
  executeDeterministicAction,
  type ScheduleJob,
} from '../../src/assistant/index.js';
import { encodeScheduleJob, decodeScheduleJob } from '../../src/assistant/job-storage.js';

function createTempDir(): string {
  return mkdtempSync(join(tmpdir(), 'zhin-deterministic-sched-'));
}

describe('deterministic schedule actions (template / tool / webhook)', () => {
  const tempDirs: string[] = [];

  beforeEach(() => {
    dnsLookupMock.mockReset();
    dnsLookupMock.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    while (tempDirs.length) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it('round-trips agent.tools, template, tool, and webhook actions through SQLite row encoding', () => {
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
      { ...base, id: 'j-agent', action: { kind: 'agent', prompt: 'check weather', agent: 'news', tools: ['weather', 'search'] } },
      { ...base, id: 'j-agent-no-tools', action: { kind: 'agent', prompt: 'hello' } },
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
    const templates: unknown[] = [];
    const router = createNotificationRouter({
      resolveAdapter: () => undefined,
      sendIm: async (_notify, content, _source, options) => {
        sent.push(content);
        templates.push(options?.template);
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
    expect(templates).toEqual([true]);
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
    const templates: unknown[] = [];
    const router = createNotificationRouter({
      resolveAdapter: () => undefined,
      sendIm: async (_notify, content, _source, options) => {
        sent.push(content);
        templates.push(options?.template);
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
    // Tool output is data, not a template.
    expect(templates).toEqual([undefined]);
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
    const templates: unknown[] = [];
    const router = createNotificationRouter({
      resolveAdapter: () => undefined,
      sendIm: async (_notify, content, _source, options) => {
        sent.push(content);
        templates.push(options?.template);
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
    expect(fetchMock).toHaveBeenCalledWith(
      'https://example.com/hook',
      expect.objectContaining({
        method: 'POST',
        body: '{"ping":1}',
      }),
    );
    // The request may only connect to the address that was checked.
    expect(pinnedAddresses.at(-1)).toEqual(['93.184.216.34']);
    expect(sent).toEqual(['ok-body']);
    expect(templates).toEqual([undefined]);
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

  it('treats notify.channel === "log" as successful delivery for deterministic actions (#16)', async () => {
    const dir = createTempDir();
    tempDirs.push(dir);
    const store = createScheduleJobStoreFromConfig(dir);
    const router = createNotificationRouter({
      resolveAdapter: () => undefined,
      sendIm: async () => ({ status: 'sent' }),
    });
    const scheduler = new TimerScheduler({
      store,
      due: { run: vi.fn() },
      router,
    });
    await scheduler.addJob({
      id: 'log-tpl',
      enabled: true,
      schedule: { kind: 'solar', cron: '0 0 9 * * *' },
      action: { kind: 'template', template: '只写日志也算成功' },
      notify: { channel: 'log' },
    });

    await scheduler.runJobNow('log-tpl');
    const updated = (await scheduler.listJobs()).find(j => j.id === 'log-tpl');
    expect(updated?.state.lastStatus).toBe('ok');
    expect(updated?.state.lastError).toBeUndefined();
    scheduler.unload();
    await scheduler.stop();
  });

  it('blocks SSRF webhook targets (protocols, literals, DNS private IPs, and redirects)', async () => {
    const router = createNotificationRouter({ resolveAdapter: () => undefined });
    const fetchMock = vi.fn(async () => new Response('should-not-happen', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const baseJob: ScheduleJob = {
      id: 'wh-ssrf',
      enabled: true,
      schedule: { kind: 'solar', cron: '0 0 9 * * *' },
      action: { kind: 'template', template: '' },
      notify: { channel: 'silent' },
      createdAt: 1,
      updatedAt: 1,
      state: {},
    };

    const baseAttempt = {
      identity: { runId: 'r-test', jobId: baseJob.id, attemptId: 'att-1', number: 1, startedAt: Date.now() },
      evidence: {},
      history: {},
    } as never;

    const blockedUrls = [
      'ftp://example.com/hook',
      'file:///etc/passwd',
      'http://localhost/hook',
      'http://127.0.0.1/hook',
      'http://10.0.0.1/hook',
      'http://172.16.0.1/hook',
      'http://192.168.1.1/hook',
      'http://169.254.169.254/latest/meta-data',
      'http://0.0.0.1/hook',
      'http://[::1]/hook',
      'http://[fc00::1]/hook',
      'http://[fe80::1]/hook',
      'http://[::ffff:127.0.0.1]/hook',
    ];
    for (const url of blockedUrls) {
      const res = await executeDeterministicAction({
        job: baseJob,
        action: { kind: 'webhook', url },
        source: 'manual',
        runId: 'r-url',
        attempt: baseAttempt,
        signal: new AbortController().signal,
        router,
      });
      expect(res.success).toBe(false);
    }

    for (const resolvedIp of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '::1', '::ffff:192.168.1.10']) {
      const res = await executeDeterministicAction({
        job: baseJob,
        action: { kind: 'webhook', url: 'https://evil.example/hook' },
        source: 'manual',
        runId: 'r-dns',
        attempt: baseAttempt,
        signal: new AbortController().signal,
        router,
        lookup: async () => [{ address: resolvedIp }],
      });
      expect(res.success).toBe(false);
      expect(res.error).toContain('SSRF');
    }
    expect(fetchMock).not.toHaveBeenCalled();

    // Redirect targeting private IP is blocked before fetching destination.
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/admin' } }));
    const redirectBlocked = await executeDeterministicAction({
      job: baseJob,
      action: { kind: 'webhook', url: 'https://public.example/start', headers: { Authorization: 'Bearer secret' } },
      source: 'manual',
      runId: 'r-redir-ssrf',
      attempt: baseAttempt,
      signal: new AbortController().signal,
      router,
      lookup: async () => [{ address: '93.184.216.34' }],
    });
    expect(redirectBlocked.success).toBe(false);
    expect(redirectBlocked.error).toContain('SSRF');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Cross-origin public redirect strips auth headers and completes.
    fetchMock.mockReset();
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'https://cdn.example.org/final' } }))
      .mockResolvedValueOnce(new Response('redirected-ok', { status: 200 }));
    const redirectOk = await executeDeterministicAction({
      job: baseJob,
      action: {
        kind: 'webhook',
        url: 'https://public.example/start',
        headers: { Authorization: 'Bearer secret', 'X-Custom': 'keep' },
      },
      source: 'manual',
      runId: 'r-redir-ok',
      attempt: baseAttempt,
      signal: new AbortController().signal,
      router,
      lookup: async () => [{ address: '93.184.216.34' }],
    });
    expect(redirectOk.success).toBe(true);
    expect(redirectOk.output).toBe('redirected-ok');
    expect(fetchMock).toHaveBeenNthCalledWith(2, 'https://cdn.example.org/final', expect.objectContaining({
      method: 'GET',
      headers: { 'X-Custom': 'keep' },
    }));

    // More than 5 redirects fail cleanly.
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => new Response(null, { status: 302, headers: { location: 'https://public.example/hop' } }));
    const tooManyRedirects = await executeDeterministicAction({
      job: baseJob,
      action: { kind: 'webhook', url: 'https://public.example/hop' },
      source: 'manual',
      runId: 'r-redir-limit',
      attempt: baseAttempt,
      signal: new AbortController().signal,
      router,
      lookup: async () => [{ address: '93.184.216.34' }],
    });
    expect(tooManyRedirects.success).toBe(false);
    expect(tooManyRedirects.error).toContain('重定向次数');
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it('streams webhook response with bounded 4000-char / 64KB cap and cancels reader', async () => {
    const router = createNotificationRouter({ resolveAdapter: () => undefined });
    const cancelSpy = vi.fn(async () => undefined);
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new TextEncoder().encode('a'.repeat(1500)));
      },
      cancel() {
        return cancelSpy();
      },
    });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(stream, { status: 200 })));

    const baseAttempt = {
      identity: { runId: 'r-stream', jobId: 'wh-stream', attemptId: 'att-1', number: 1, startedAt: Date.now() },
      evidence: {},
      history: {},
    } as never;

    const res = await executeDeterministicAction({
      job: {
        id: 'wh-stream',
        enabled: true,
        schedule: { kind: 'solar', cron: '0 0 9 * * *' },
        action: { kind: 'webhook', url: 'https://public.example/stream' },
        notify: { channel: 'silent' },
        createdAt: 1,
        updatedAt: 1,
        state: {},
      },
      action: { kind: 'webhook', url: 'https://public.example/stream' },
      source: 'manual',
      runId: 'r-stream',
      attempt: baseAttempt,
      signal: new AbortController().signal,
      router,
      lookup: async () => [{ address: '93.184.216.34' }],
    });
    expect(res.success).toBe(true);
    expect(res.output.length).toBe(4000);
    expect(pulled).toBeLessThanOrEqual(4);
    expect(cancelSpy).toHaveBeenCalledTimes(1);

    // Byte cap (64KB) with multi-byte UTF-8 characters triggers before 4000? Not with 4-byte emoji (16KB),
    // so test a large body with 2KB ASCII chunks is already covered by 4000 chars, and test custom huge multibyte stream?
    // Verify 64KB byte cap when first chunk alone exceeds 64KB of multi-byte or ASCII.
    const cancelByteSpy = vi.fn(async () => undefined);
    const largeChunk = new Uint8Array(70 * 1024).fill(0x62); // 'b'
    const byteStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(largeChunk);
      },
      cancel() {
        return cancelByteSpy();
      },
    });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(byteStream, { status: 200 })));
    const byteRes = await executeDeterministicAction({
      job: {
        id: 'wh-bytes',
        enabled: true,
        schedule: { kind: 'solar', cron: '0 0 9 * * *' },
        action: { kind: 'webhook', url: 'https://public.example/large' },
        notify: { channel: 'silent' },
        createdAt: 1,
        updatedAt: 1,
        state: {},
      },
      action: { kind: 'webhook', url: 'https://public.example/large' },
      source: 'manual',
      runId: 'r-bytes',
      attempt: {
        identity: { runId: 'r-bytes', jobId: 'wh-bytes', attemptId: 'att-2', number: 1, startedAt: Date.now() },
        evidence: {},
        history: {},
      } as never,
      signal: new AbortController().signal,
      router,
      lookup: async () => [{ address: '93.184.216.34' }],
    });
    expect(byteRes.success).toBe(true);
    expect(byteRes.output.length).toBe(4000);
    expect(cancelByteSpy).toHaveBeenCalledTimes(1);
  });

  it('triggerJob returns the generated runId recorded in execution history', async () => {
    const dir = createTempDir();
    tempDirs.push(dir);
    const store = createScheduleJobStoreFromConfig(dir);
    const recordedRunIds: string[] = [];
    const history = {
      observe: vi.fn((event: { type: string; run?: { runId: string } }) => {
        if (event.type === 'run_queued' && event.run) {
          recordedRunIds.push(event.run.runId);
        }
      }),
    };
    const scheduler = new TimerScheduler({
      store,
      due: { run: vi.fn() },
      router: createNotificationRouter({ resolveAdapter: () => undefined }),
      history: history as never,
    });
    await scheduler.addJob({
      id: 'runid-1',
      enabled: true,
      schedule: { kind: 'solar', cron: '0 0 9 * * *' },
      action: { kind: 'template', template: 'hi' },
      notify: { channel: 'silent' },
    });

    const triggered = await scheduler.triggerJob('runid-1');
    expect(triggered.ok).toBe(true);
    expect(triggered.runId).toBeTruthy();
    scheduler.unload();
    await scheduler.stop();
    expect(recordedRunIds).toEqual([triggered.runId!]);
  });
});
