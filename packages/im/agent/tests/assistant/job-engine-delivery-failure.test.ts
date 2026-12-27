/** Schedule delivery failure (`failed` / `not_sent`) must not be marked `ok` and must trigger `notifyOnFailure`. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { getLogger } from '@zhin.js/logger';
import { TimerScheduler } from '../../src/assistant/timer-scheduler.js';
import { createNotificationRouter } from '../../src/assistant/notification-router.js';
import { ScheduleJobStore } from '../../src/assistant/job-store.js';
import type { TaskDeliveryOutcome, TaskExecutor } from '../../src/task-executor.js';

const notify = {
  channel: 'im',
  target: {
    channel: 'im',
    scene: { platform: 'icqq', endpointKey: 'bot-1', sceneId: 'group-12345', kind: 'group' },
  },
} as const;

describe('TimerScheduler schedule delivery failures', () => {
  let dataDir: string;
  beforeEach(async () => { dataDir = await mkdtemp(join(tmpdir(), 'zhin-schedule-delivery-')); });
  afterEach(async () => { vi.restoreAllMocks(); await rm(dataDir, { recursive: true, force: true }); });

  async function runWithDelivery(
    delivery: TaskDeliveryOutcome,
    options: { notifyOnFailure?: boolean; sendIm?: (...args: unknown[]) => Promise<unknown> } = {},
  ) {
    const warn = vi.spyOn(getLogger('timer-scheduler'), 'warn');
    const sendIm = vi.fn(options.sendIm ?? (async () => ({ status: 'sent' })));
    const execute = vi.fn(async () => ({
      success: true,
      status: 'succeeded',
      output: '早报内容',
      responseText: '早报内容',
      durationMs: 12,
      delivery,
    }));
    const store = new ScheduleJobStore({ dataDir });
    const engine = new TimerScheduler({
      store,
      due: {
        run: (job, opts) => ({ execute } as unknown as TaskExecutor).execute(job, { signal: opts.signal, attempt: opts.attempt }),
      },
      router: createNotificationRouter({ resolveAdapter: () => undefined, sendIm: sendIm as never }),
      notifyOnFailure: options.notifyOnFailure ?? true,
      queue: { maxRetries: 0 },
    });
    try {
      await engine.addJob({
        id: 'briefing',
        label: '每日早报',
        enabled: true,
        schedule: { kind: 'every', everyMs: 3_600_000 },
        action: { kind: 'agent', prompt: 'briefing' },
        notify,
      });
      await engine.runJobNow('briefing');
      return {
        sendIm,
        state: (await store.getJob('briefing'))?.state,
        warns: warn.mock.calls.map(c => String(c[0])),
      };
    } finally {
      engine.unload();
      await engine.stop();
    }
  }

  it('marks delivery status=failed as degraded (not ok), records reason in lastError, and triggers notifyOnFailure', async () => {
    const { state, sendIm } = await runWithDelivery({
      status: 'failed',
      channel: 'im',
      message: 'endpoint_inactive: endpoint is offline',
    });
    expect(state?.lastStatus).toBe('degraded');
    expect(state?.lastStatus).not.toBe('ok');
    expect(state?.lastError).toContain('endpoint_inactive: endpoint is offline');
    expect(sendIm).toHaveBeenCalledTimes(1);
    expect(sendIm).toHaveBeenCalledWith(
      notify,
      expect.stringContaining('endpoint_inactive: endpoint is offline'),
      undefined,
      { locale: 'zh-CN' },
    );
  });

  it('marks delivery status=not_sent as degraded (not ok) and does not loop when failure notice also fails on the same target', async () => {
    const { state, sendIm, warns } = await runWithDelivery(
      { status: 'not_sent', channel: 'im', message: 'endpoint_inactive' },
      {
        sendIm: async () => ({
          status: 'rejected',
          failure: { code: 'endpoint_inactive', message: 'still offline' },
        }),
      },
    );
    expect(state?.lastStatus).toBe('degraded');
    expect(state?.lastStatus).not.toBe('ok');
    expect(state?.lastError).toContain('not_sent: endpoint_inactive');
    expect(state?.lastError).toContain('失败通知未送达（endpoint_inactive: still offline）');
    // Called once for the failure notice; never loops recursively.
    expect(sendIm).toHaveBeenCalledTimes(1);
    expect(warns.some(line => line.includes('schedule_failure_notice_undelivered'))).toBe(true);
  });

  it('keeps delivered runs as ok with no failure notice', async () => {
    const { state, sendIm } = await runWithDelivery({ status: 'delivered', channel: 'im' });
    expect(state?.lastStatus).toBe('ok');
    expect(state?.lastError).toBeUndefined();
    expect(sendIm).not.toHaveBeenCalled();
  });
});
