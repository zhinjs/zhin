import { describe, expect, it, vi } from 'vitest';
import { TimerScheduler } from '../../src/assistant/timer-scheduler.js';
import type { ScheduleJobStore } from '../../src/assistant/job-store.js';
import type { ScheduleJob } from '../../src/assistant/types.js';
import type { NotificationRouter } from '../../src/assistant/notification-router.js';
import type { TaskExecutionResult, TaskExecutor } from '../../src/task-executor.js';
import { createScheduleAuditRecord } from '../../src/schedule-domain/audit-logger.js';

function createMemoryStore(initial: ScheduleJob[]): ScheduleJobStore & {
  updateJobState: ReturnType<typeof vi.fn>;
  removeJob: ReturnType<typeof vi.fn>;
  upsertJob: ReturnType<typeof vi.fn>;
} {
  const map = new Map(initial.map((j) => [j.id, structuredClone(j)]));
  return {
    getDataDir: () => '/tmp/dry-run-test',
    listJobs: async () => [...map.values()].map((j) => structuredClone(j)),
    getJob: async (id) => {
      const found = map.get(id);
      return found ? structuredClone(found) : undefined;
    },
    upsertJob: vi.fn(async (job) => {
      map.set(job.id, structuredClone(job));
    }),
    updateJobState: vi.fn(async (id, patch) => {
      const current = map.get(id);
      if (current) current.state = { ...current.state, ...patch };
    }),
    removeJob: vi.fn(async (id) => map.delete(id)),
    load: async () => {},
    close: async () => {},
  } as unknown as ScheduleJobStore & {
    updateJobState: ReturnType<typeof vi.fn>;
    removeJob: ReturnType<typeof vi.fn>;
    upsertJob: ReturnType<typeof vi.fn>;
  };
}

function createFakeRouter(): NotificationRouter & { deliver: ReturnType<typeof vi.fn> } {
  return {
    deliver: vi.fn(async () => ({ delivered: true, channel: 'im' as const })),
    resolveEffectiveNotify: (notify, fallback) => notify ?? fallback ?? { channel: 'silent' },
  } as unknown as NotificationRouter & { deliver: ReturnType<typeof vi.fn> };
}

function makeTaskResult(jobId: string, overrides: Partial<TaskExecutionResult> = {}): TaskExecutionResult {
  return {
    success: true,
    status: 'succeeded',
    output: 'preview output',
    responseText: 'preview output',
    durationMs: 42,
    toolsUsed: ['weather'],
    tokenUsage: { input: 10, output: 20 },
    audit: createScheduleAuditRecord({
      jobId,
      executionId: 'exec-1',
      timestamp: Date.now(),
      prompt: 'check weather',
      toolsResolved: ['weather'],
      toolsResolvedBy: 'execution-plan',
      skillsResolved: [],
      missingTools: [],
      missingSkills: [],
      toolsUsed: ['weather'],
      tokenUsage: { input: 10, output: 20 },
      durationMs: 42,
      securityDenials: [],
      success: true,
      outputLength: 14,
      outputStripped: [],
      unattendedApproval: 'reviewer',
    }),
    ...overrides,
  };
}

describe('TimerScheduler.dryRunJob', () => {
  const imNotify = {
    channel: 'im' as const,
    target: {
      channel: 'im' as const,
      scene: { platform: 'icqq', endpointKey: 'bot-1', kind: 'group' as const, sceneId: 'g1' },
    },
  };

  it('returns not-found error when job does not exist', async () => {
    const store = createMemoryStore([]);
    const router = createFakeRouter();
    const scheduler = new TimerScheduler({
      store,
      due: { run: vi.fn() },
      router,
    });

    const res = await scheduler.dryRunJob('missing-job');
    expect(res).toEqual({
      ok: false,
      dryRun: true,
      error: '任务不存在: missing-job',
    });
    expect(router.deliver).not.toHaveBeenCalled();
  });

  it('previews agent job via TaskExecutor with silent notify without mutating state or deleting deleteAfterRun job', async () => {
    const now = Date.now();
    const job: ScheduleJob = {
      id: 'agent-1',
      label: 'Morning brief',
      enabled: true,
      schedule: { kind: 'at', atMs: now + 60_000, deleteAfterRun: true },
      action: { kind: 'agent', prompt: 'check weather' },
      notify: imNotify,
      createdAt: now,
      updatedAt: now,
      state: { nextRunAtMs: now + 60_000 },
    };
    const store = createMemoryStore([job]);
    const router = createFakeRouter();
    const execute = vi.fn(async () => makeTaskResult('agent-1'));
    const scheduler = new TimerScheduler({
      store,
      due: { run: vi.fn() },
      executor: { execute } as Pick<TaskExecutor, 'execute'>,
      router,
    });

    const res = await scheduler.dryRunJob('agent-1');

    expect(execute).toHaveBeenCalledTimes(1);
    const [calledJob, calledOpts] = execute.mock.calls[0]!;
    expect(calledJob.notify).toEqual({ channel: 'silent' });
    expect(calledOpts?.previewSource?.sessionKey).toBe('schedule:dry-run:agent-1');
    expect(res).toEqual({
      ok: true,
      dryRun: true,
      text: 'preview output',
      status: 'succeeded',
      toolCalls: ['weather'],
      unattendedApproval: 'reviewer',
      deliveryPreview: {
        channel: 'im',
        target: 'icqq:bot-1:group:g1',
        wouldSend: false,
      },
    });
    expect(router.deliver).not.toHaveBeenCalled();
    expect(store.updateJobState).not.toHaveBeenCalled();
    expect(store.upsertJob).not.toHaveBeenCalled();
    expect(store.removeJob).not.toHaveBeenCalled();
    expect((await store.getJob('agent-1'))?.state).toEqual({ nextRunAtMs: now + 60_000 });
  });

  it('previews heartbeat job via TaskExecutor without mutating state', async () => {
    const now = Date.now();
    const job: ScheduleJob = {
      id: 'hb-1',
      enabled: true,
      schedule: { kind: 'every', everyMs: 60_000 },
      action: { kind: 'heartbeat', prompt: 'heartbeat check' },
      notify: { channel: 'log' },
      createdAt: now,
      updatedAt: now,
      state: {},
    };
    const store = createMemoryStore([job]);
    const router = createFakeRouter();
    const execute = vi.fn(async () => makeTaskResult('hb-1', { responseText: 'all clear', output: 'all clear', toolsUsed: [] }));
    const scheduler = new TimerScheduler({
      store,
      due: { run: vi.fn() },
      executor: { execute } as Pick<TaskExecutor, 'execute'>,
      router,
    });

    const res = await scheduler.dryRunJob('hb-1');
    expect(res.ok).toBe(true);
    expect(res.dryRun).toBe(true);
    expect(res.text).toBe('all clear');
    expect(res.deliveryPreview).toEqual({ channel: 'log', wouldSend: false });
    expect(router.deliver).not.toHaveBeenCalled();
    expect(store.updateJobState).not.toHaveBeenCalled();
  });

  it('previews deterministic template job without delivering', async () => {
    const now = Date.now();
    const job: ScheduleJob = {
      id: 'tpl-1',
      enabled: true,
      schedule: { kind: 'every', everyMs: 60_000 },
      action: { kind: 'template', template: '记得喝水' },
      notify: imNotify,
      createdAt: now,
      updatedAt: now,
      state: {},
    };
    const store = createMemoryStore([job]);
    const router = createFakeRouter();
    const scheduler = new TimerScheduler({
      store,
      due: { run: vi.fn() },
      router,
    });

    const res = await scheduler.dryRunJob('tpl-1');
    expect(res).toEqual({
      ok: true,
      dryRun: true,
      text: '记得喝水',
      status: 'succeeded',
      deliveryPreview: {
        channel: 'im',
        target: 'icqq:bot-1:group:g1',
        wouldSend: false,
      },
    });
    expect(router.deliver).not.toHaveBeenCalled();
    expect(store.updateJobState).not.toHaveBeenCalled();
  });

  it('returns previewOnly for deterministic webhook and tool jobs without live side effects', async () => {
    const now = Date.now();
    const webhookJob: ScheduleJob = {
      id: 'wh-1',
      enabled: true,
      schedule: { kind: 'every', everyMs: 60_000 },
      action: { kind: 'webhook', url: 'https://example.com/hook', method: 'POST', body: '{}' },
      notify: imNotify,
      createdAt: now,
      updatedAt: now,
      state: {},
    };
    const toolJob: ScheduleJob = {
      id: 'tool-1',
      enabled: true,
      schedule: { kind: 'every', everyMs: 60_000 },
      action: { kind: 'tool', tool: 'weather', args: { city: 'Beijing' } },
      notify: { channel: 'silent' },
      createdAt: now,
      updatedAt: now,
      state: {},
    };
    const store = createMemoryStore([webhookJob, toolJob]);
    const router = createFakeRouter();
    const invokeTool = vi.fn(async () => ({ ok: true, output: 'should not run' }));
    const scheduler = new TimerScheduler({
      store,
      due: { run: vi.fn() },
      router,
      invokeTool,
    });

    const whRes = await scheduler.dryRunJob('wh-1');
    expect(whRes).toMatchObject({
      ok: true,
      dryRun: true,
      previewOnly: true,
      deliveryPreview: { channel: 'im', target: 'icqq:bot-1:group:g1', wouldSend: false },
    });

    const toolRes = await scheduler.dryRunJob('tool-1');
    expect(toolRes).toMatchObject({
      ok: true,
      dryRun: true,
      previewOnly: true,
      deliveryPreview: { channel: 'silent', wouldSend: false },
    });
    expect(invokeTool).not.toHaveBeenCalled();
    expect(router.deliver).not.toHaveBeenCalled();
    expect(store.updateJobState).not.toHaveBeenCalled();
  });
});
