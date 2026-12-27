import { describe, expect, it, vi } from 'vitest';
import { getLogger } from '@zhin.js/logger';
import { createTaskExecutor } from '../src/task-executor.js';
import {
  createNotificationRouter,
  imNotifyToSendOptions,
} from '../src/assistant/notification-router.js';
import type { ScheduleJob } from '../src/assistant/types.js';

function job(notify: ScheduleJob['notify']): ScheduleJob {
  return {
    id: 'sched-1', enabled: true, schedule: { kind: 'every', everyMs: 1000 },
    action: { kind: 'agent', prompt: 'say hello' }, notify,
    createdAt: 1, updatedAt: 1, state: {},
  };
}

function domainResult(output = 'hello') {
  return {
    success: true, output, durationMs: 5, toolsUsed: [], tokenUsage: { input: 1, output: 1 },
    audit: {
      jobId: 'sched-1', executionId: 'exec-1', timestamp: 1, prompt: 'say hello',
      toolsResolved: [], toolsResolvedBy: 'affinity' as const, toolsUsed: [], toolCallCount: 0,
      tokenUsage: { input: 1, output: 1 }, durationMs: 5, securityDenials: [], success: true,
      outputLength: output.length, outputStripped: [],
    },
  };
}

function silentRouter() {
  return createNotificationRouter({ resolveAdapter: () => undefined });
}

describe('task executor outbound seam', () => {
  it('converts im notify through the queue IM field contract shape', () => {
    expect(imNotifyToSendOptions({
      channel: 'im', target: { channel: 'im', scene: {
        platform: 'qq', endpointKey: 'bot1', sceneId: 'group1', kind: 'group',
      } },
    }, 'hello')).toEqual({
      context: 'qq', endpoint: 'bot1', id: 'group1', type: 'group', content: 'hello',
    });
  });

  it('delivers validated domain output through the normalized outbound seam', async () => {
    const sendMessage = vi.fn(async () => 'msg1');
    const execute = vi.fn(async () => domainResult());
    const executor = createTaskExecutor({
      domain: { execute },
      router: createNotificationRouter({ resolveAdapter: () => ({ sendMessage }) }),
    });

    const result = await executor.execute(job({
      channel: 'im', target: { channel: 'im', scene: {
        platform: 'qq', endpointKey: 'bot1', sceneId: 'group1', kind: 'group',
      } },
    }));

    expect(result.responseText).toBe('hello');
    expect(sendMessage).toHaveBeenCalledWith({
      context: 'qq', endpoint: 'bot1', id: 'group1', type: 'group', parent: undefined,
      content: 'hello', locale: 'zh-CN',
    });
  });

  it('keeps a saved English task language and exact legacy target through execution and delivery', async () => {
    const sendMessage = vi.fn(async () => 'msg-en');
    const executor = createTaskExecutor({
      domain: { execute: vi.fn(async () => domainResult('模型输出原文')) },
      router: createNotificationRouter({ resolveAdapter: () => ({ sendMessage }) }),
    });
    try {
      await executor.execute({ ...job({
        channel: 'im', target: { channel: 'im', scene: {
          platform: 'discord', endpointKey: 'bot-en', sceneId: 'channel-1', kind: 'channel',
          parent: { kind: 'guild', sceneId: 'guild-1' },
        }, threadId: 'thread-1', quoteId: 'quote-1' },
      }), locale: 'en' });
      expect(sendMessage).toHaveBeenCalledExactlyOnceWith({
        context: 'discord', endpoint: 'bot-en', id: 'channel-1', type: 'channel',
        parent: { type: 'guild', id: 'guild-1' }, threadId: 'thread-1', quoteId: 'quote-1',
        content: '模型输出原文', locale: 'en',
      });
    } finally { await executor.dispose(); }
  });

  it.each(['en', undefined] as const)('forwards the captured schedule locale to proactive delivery (%s)', async (locale) => {
    const sendIm = vi.fn(async () => {});
    const notify = { channel: 'im', target: { channel: 'im', scene: {
      platform: 'qq', endpointKey: 'bot1', sceneId: 'group1', kind: 'group',
    } } } as const;
    const executor = createTaskExecutor({
      domain: { execute: vi.fn(async () => domainResult()) },
      router: createNotificationRouter({ resolveAdapter: () => undefined, sendIm }),
    });
    await executor.execute({ ...job(notify), locale });
    expect(sendIm).toHaveBeenCalledWith(notify, 'hello', 'scheduled', { locale: locale ?? 'zh-CN' });
    await executor.dispose();
  });

  it('publishes Schedule feedback identity explicitly instead of relying on turn ALS', async () => {
    const publish = vi.fn();
    const scheduled = {
      ...job({ channel: 'silent' }),
      activityFeedback: true,
      createdBy: { userId: 'owner', roles: ['trusted'] as const },
    };
    const executor = createTaskExecutor({
      activity: { publish },
      domain: { execute: vi.fn(async () => domainResult()) },
      router: silentRouter(),
    });

    await executor.execute(scheduled);

    expect(publish).toHaveBeenNthCalledWith(1, expect.objectContaining({
      phase: 'start', job: scheduled, notify: { channel: 'silent' },
    }));
    expect(publish).toHaveBeenNthCalledWith(2, expect.objectContaining({ phase: 'finish' }));
  });

  it('serializes schedule activity terminals with execution for the same scene', async () => {
    let releaseFirst!: () => void;
    const phases: string[] = [];
    const execute = vi.fn(async () => {
      if (execute.mock.calls.length === 1) {
        await new Promise<void>((resolve) => { releaseFirst = resolve; });
      }
      return domainResult();
    });
    const scheduled = { ...job({ channel: 'silent' }), activityFeedback: true };
    const executor = createTaskExecutor({
      activity: { publish: (event) => { phases.push(event.phase); } },
      domain: { execute },
      router: silentRouter(),
    });

    const first = executor.execute(scheduled);
    await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
    const second = executor.execute(scheduled);
    await Promise.resolve();
    expect(phases).toEqual(['start']);
    releaseFirst();
    await Promise.all([first, second]);

    expect(phases).toEqual(['start', 'finish', 'start', 'finish']);
  });

  it('does not serialize independent executor generations through module state', async () => {
    let releaseFirst!: () => void;
    const firstDomain = vi.fn(async () => {
      await new Promise<void>((resolve) => { releaseFirst = resolve; });
      return domainResult('first');
    });
    const secondDomain = vi.fn(async () => domainResult('second'));
    const notify = { channel: 'silent' as const };
    const firstExecutor = createTaskExecutor({ domain: { execute: firstDomain }, router: silentRouter() });
    const secondExecutor = createTaskExecutor({ domain: { execute: secondDomain }, router: silentRouter() });

    const first = firstExecutor.execute(job(notify));
    await vi.waitFor(() => expect(firstDomain).toHaveBeenCalledTimes(1));
    const second = secondExecutor.execute(job(notify));
    await vi.waitFor(() => expect(secondDomain).toHaveBeenCalledTimes(1));
    await expect(second).resolves.toMatchObject({ responseText: 'second' });
    releaseFirst();
    await first;
  });

  it('dispose waits for admitted execution and rejects new work', async () => {
    let release!: () => void;
    const executor = createTaskExecutor({
      domain: { execute: vi.fn(async () => {
        await new Promise<void>((resolve) => { release = resolve; });
        return domainResult();
      }) },
      router: silentRouter(),
    });
    const running = executor.execute(job({ channel: 'silent' }));
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    let settled = false;
    const disposal = executor.dispose().then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    await expect(executor.execute(job({ channel: 'silent' }))).rejects.toThrow(/disposed/i);
    release();
    await running;
    await disposal;
  });

  it('concurrent dispose callers share completion instead of returning early', async () => {
    let release!: () => void;
    const executor = createTaskExecutor({
      domain: { execute: vi.fn(async () => {
        await new Promise<void>((resolve) => { release = resolve; });
        return domainResult();
      }) },
      router: silentRouter(),
    });
    const running = executor.execute(job({ channel: 'silent' }));
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));

    const first = executor.dispose();
    let secondSettled = false;
    const repeated = executor.dispose();
    expect(repeated).toBe(first);
    const second = repeated.then(() => { secondSettled = true; });
    await Promise.resolve();
    expect(secondSettled).toBe(false);
    release();
    await Promise.all([running, first, second]);
  });

  it('fails fast when an injected execution callback awaits its own executor disposal', async () => {
    const holder: { executor?: ReturnType<typeof createTaskExecutor> } = {};
    const executor = createTaskExecutor({
      domain: {
        execute: vi.fn(async () => {
          await holder.executor!.dispose();
          return domainResult();
        }),
      },
      router: silentRouter(),
    });
    holder.executor = executor;

    const verdict = Promise.race([
      executor.execute(job({ channel: 'silent' })),
      new Promise<never>((_resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('self-dispose timed out')), 100);
        timer.unref?.();
      }),
    ]);

    await expect(verdict).rejects.toThrow(/cannot dispose.*inside|execution callback/i);
    await executor.dispose();
  });

  it('cancels scene-lock admission without entering the domain', async () => {
    let releaseFirst!: () => void;
    const execute = vi.fn(async () => {
      if (execute.mock.calls.length === 1) {
        await new Promise<void>(resolve => {
          releaseFirst = resolve;
        });
      }
      return domainResult();
    });
    const executor = createTaskExecutor({
      domain: { execute },
      router: silentRouter(),
    });
    const scheduled = job({ channel: 'silent' });

    const first = executor.execute(scheduled);
    await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
    const owner = new AbortController();
    const waiting = executor.execute(scheduled, { signal: owner.signal });
    owner.abort(new Error('generation retired'));

    await expect(waiting).rejects.toThrow('generation retired');
    expect(execute).toHaveBeenCalledTimes(1);
    releaseFirst();
    await expect(first).resolves.toMatchObject({ success: true });
  });

  it('does not deliver output when a domain ignores cancellation and returns late', async () => {
    let releaseDomain!: () => void;
    const sendMessage = vi.fn(async () => 'unexpected');
    const executor = createTaskExecutor({
      domain: {
        execute: vi.fn(async () => {
          await new Promise<void>(resolve => {
            releaseDomain = resolve;
          });
          return domainResult('late');
        }),
      },
      router: createNotificationRouter({ resolveAdapter: () => ({ sendMessage }) }),
    });
    const owner = new AbortController();
    const execution = executor.execute(job({
      channel: 'im', target: { channel: 'im', scene: {
        platform: 'qq', endpointKey: 'bot1', sceneId: 'group1', kind: 'group',
      } },
    }), { signal: owner.signal });
    await vi.waitFor(() => expect(releaseDomain).toBeTypeOf('function'));

    owner.abort(new Error('generation retired'));
    releaseDomain();

    await expect(execution).rejects.toThrow('generation retired');
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('logs a structured warning when scheduled delivery fails or is not_sent (and redacts secrets)', async () => {
    const warn = vi.spyOn(getLogger('task-executor'), 'warn');
    try {
      const notify = {
        channel: 'im' as const,
        target: {
          channel: 'im' as const,
          scene: { platform: 'icqq', endpointKey: '8596238', sceneId: 'group-99999', kind: 'group' as const },
        },
      };
      const executor = createTaskExecutor({
        domain: { execute: vi.fn(async () => domainResult('daily report')) },
        router: createNotificationRouter({
          resolveAdapter: () => undefined,
          sendIm: async () => ({
            status: 'rejected',
            failure: { code: 'endpoint_inactive', message: 'endpoint offline (Bearer secret_token_1234567890)' },
          }),
        }),
      });
      const result = await executor.execute(job(notify));
      expect(result.delivery?.status).toBe('failed');
      expect(result.delivery?.message).toContain('endpoint_inactive');
      const deliveryWarns = warn.mock.calls.map(c => String(c[0])).filter(line => line.includes('schedule_delivery_failed'));
      expect(deliveryWarns).toHaveLength(1);
      expect(deliveryWarns[0]).toContain('jobId: sched-1');
      expect(deliveryWarns[0]).toContain('status: failed');
      expect(deliveryWarns[0]).toContain('im:icqq/8596238/group:gr***');
      expect(deliveryWarns[0]).toContain('endpoint_inactive');
      expect(deliveryWarns[0]).not.toContain('secret_token_1234567890');
      expect(deliveryWarns[0]).not.toContain('group-99999');
      await executor.dispose();
    } finally {
      warn.mockRestore();
    }
  });

  it('logs a structured warning when scheduled delivery returns not_sent, and stays silent for channel=silent', async () => {
    const warn = vi.spyOn(getLogger('task-executor'), 'warn');
    try {
      const imExecutor = createTaskExecutor({
        domain: { execute: vi.fn(async () => domainResult('ping')) },
        router: createNotificationRouter({ resolveAdapter: () => undefined }),
      });
      const imResult = await imExecutor.execute(job({
        channel: 'im',
        target: {
          channel: 'im',
          scene: { platform: 'qq', endpointKey: 'bot1', sceneId: 'user-42', kind: 'private' },
        },
      }));
      expect(imResult.delivery?.status).toBe('not_sent');
      const imWarns = warn.mock.calls.map(c => String(c[0])).filter(line => line.includes('schedule_delivery_failed'));
      expect(imWarns).toHaveLength(1);
      expect(imWarns[0]).toContain('status: not_sent');
      await imExecutor.dispose();

      warn.mockClear();
      const silentExecutor = createTaskExecutor({
        domain: { execute: vi.fn(async () => domainResult('quiet')) },
        router: silentRouter(),
      });
      const silentResult = await silentExecutor.execute(job({ channel: 'silent' }));
      expect(silentResult.delivery?.status).toBe('not_requested');
      expect(warn.mock.calls.map(c => String(c[0])).filter(line => line.includes('schedule_delivery_failed'))).toHaveLength(0);
      await silentExecutor.dispose();
    } finally {
      warn.mockRestore();
    }
  });
});
