import { describe, expect, it, vi } from 'vitest';
import { createExtendedConsoleRpcContext } from '../../../src/instance/console/rpc-extended-context.js';

function makeRpcContext(jobs: Record<string, unknown>[], updateImpl = vi.fn(async (id: string, patch: unknown) => ({ id, patch }))) {
  const composition = {
    projectRoot: '/project',
    scheduleHost: { list: () => [] },
    im: undefined,
    databaseHost: undefined,
  };
  const agent = {
    assistant: {
      jobs: {
        list: vi.fn(async () => jobs),
        add: vi.fn(),
        remove: vi.fn(),
        pause: vi.fn(),
        resume: vi.fn(),
        update: updateImpl,
      },
    },
  };
  const ctx = createExtendedConsoleRpcContext(composition as never, agent as never, undefined);
  return { engine: ctx.resolveScheduleEngine!()!, updateImpl };
}

describe('rpc-extended-context resolveScheduleEngine.updateJob', () => {
  it('rejects updating profile jobs with schedule_update_profile', async () => {
    const { engine, updateImpl } = makeRpcContext([
      {
        id: 'prof-1',
        source: 'profile',
        schedule: { kind: 'solar', cron: '0 0 8 * * *' },
        action: { kind: 'agent', prompt: 'brief' },
        notify: { channel: 'silent' },
      },
    ]);

    await expect(engine.updateJob!('prof-1', { label: 'new' })).rejects.toMatchObject({
      code: 'schedule_update_profile',
    });
    expect(updateImpl).not.toHaveBeenCalled();
  });

  it('returns null when target job does not exist', async () => {
    const { engine, updateImpl } = makeRpcContext([]);
    expect(await engine.updateJob!('missing', { cronExpression: '0 0 9 * * *' })).toBeNull();
    expect(updateImpl).not.toHaveBeenCalled();
  });

  it('rejects cronExpression patch when existing schedule.kind is not a cron kind', async () => {
    for (const schedule of [
      { kind: 'every', everyMs: 60_000 },
      { kind: 'at', atMs: Date.now() + 60_000 },
      { kind: 'scatter', intervalMs: 60_000 },
    ]) {
      const { engine, updateImpl } = makeRpcContext([
        {
          id: 'non-cron',
          schedule,
          action: { kind: 'template', template: 'hi' },
          notify: { channel: 'silent' },
        },
      ]);
      await expect(engine.updateJob!('non-cron', { cronExpression: '0 0 9 * * *' })).rejects.toMatchObject({
        code: 'schedule_invalid',
      });
      expect(updateImpl).not.toHaveBeenCalled();
    }
  });

  it('preserves existing cron schedule kind when updating cronExpression across all 5 cron kinds', async () => {
    for (const kind of ['solar', 'lunar', 'workday', 'freeDay', 'holiday'] as const) {
      const { engine, updateImpl } = makeRpcContext([
        {
          id: `cron-${kind}`,
          schedule: { kind, cron: '0 0 8 * * *' },
          action: { kind: 'template', template: 'hi' },
          notify: { channel: 'silent' },
        },
      ]);
      await engine.updateJob!(`cron-${kind}`, { cronExpression: '0 30 9 * * *' });
      expect(updateImpl).toHaveBeenCalledWith(`cron-${kind}`, {
        schedule: { kind, cron: '0 30 9 * * *' },
      });
    }
  });

  it('switches scheduleKind without requiring cronExpression and normalizes calendar crons', async () => {
    const { engine, updateImpl } = makeRpcContext([
      {
        id: 'solar-1',
        schedule: { kind: 'solar', cron: '0 0 8 * * 1-5' },
        action: { kind: 'agent', prompt: 'brief' },
        notify: { channel: 'silent' },
      },
      {
        id: 'workday-1',
        schedule: { kind: 'workday', cron: '0 0 8 * * *' },
        action: { kind: 'agent', prompt: 'brief' },
        notify: { channel: 'silent' },
      },
    ]);

    await engine.updateJob!('solar-1', { scheduleKind: 'workday' });
    expect(updateImpl).toHaveBeenNthCalledWith(1, 'solar-1', {
      schedule: { kind: 'workday', cron: '0 0 8 * * *' },
    });

    await engine.updateJob!('workday-1', { scheduleKind: 'solar', cronExpression: '0 30 9 * * 1-5' });
    expect(updateImpl).toHaveBeenNthCalledWith(2, 'workday-1', {
      schedule: { kind: 'solar', cron: '0 30 9 * * 1-5' },
    });

    await engine.updateJob!('solar-1', { scheduleKind: 'freeDay', cronExpression: '15 10 * * 0,6' });
    expect(updateImpl).toHaveBeenNthCalledWith(3, 'solar-1', {
      schedule: { kind: 'freeDay', cron: '0 15 10 * * *' },
    });
  });

  it('rejects invalid target scheduleKind or switching non-cron job scheduleKind', async () => {
    const { engine, updateImpl } = makeRpcContext([
      {
        id: 'solar-1',
        schedule: { kind: 'solar', cron: '0 0 8 * * *' },
        action: { kind: 'agent', prompt: 'brief' },
        notify: { channel: 'silent' },
      },
      {
        id: 'every-1',
        schedule: { kind: 'every', everyMs: 60_000 },
        action: { kind: 'template', template: 'hi' },
        notify: { channel: 'silent' },
      },
    ]);

    await expect(engine.updateJob!('solar-1', { scheduleKind: 'invalid' as never })).rejects.toMatchObject({
      code: 'schedule_invalid',
    });
    await expect(engine.updateJob!('every-1', { scheduleKind: 'workday' })).rejects.toMatchObject({
      code: 'schedule_invalid',
    });
    expect(updateImpl).not.toHaveBeenCalled();
  });

  it('runs concurrent edits of one job one after another, each on the job the previous one wrote', async () => {
    const jobs = [{ id: 'j', schedule: { kind: 'solar', cron: '0 30 9 1 * 1', tz: 'Asia/Shanghai' }, action: { kind: 'template', template: 'hi' } }];
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const updateImpl = vi.fn(async (id: string, patch: { schedule?: Record<string, unknown> }) => {
      if (updateImpl.mock.calls.length === 1) await gate;
      if (patch.schedule) jobs[0] = { ...jobs[0]!, schedule: patch.schedule as typeof jobs[0]['schedule'] };
      return { id, patch };
    });
    const { engine } = makeRpcContext(jobs, updateImpl as never);
    const first = engine.updateJob!('j', { cronExpression: '0 0 7 1 * 1' });
    const second = engine.updateJob!('j', { scheduleKind: 'lunar' });
    await vi.waitFor(() => expect(updateImpl).toHaveBeenCalledTimes(1));
    await new Promise(resolve => setTimeout(resolve, 10));
    // The second edit waits for the first one's write.
    expect(updateImpl).toHaveBeenCalledTimes(1);
    release();
    await Promise.all([first, second]);
    // The calendar change keeps the cron the first edit wrote.
    expect(updateImpl).toHaveBeenLastCalledWith('j', { schedule: { kind: 'lunar', cron: '0 0 7 1 * 1', tz: 'Asia/Shanghai' } });
  });
});
