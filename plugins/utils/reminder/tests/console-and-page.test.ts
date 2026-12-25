import { describe, expect, it, vi } from 'vitest';
import type { PluginConsoleRpcCall, PluginStateStore } from 'zhin.js';
import { createReminderConsoleRpc } from '../src/console.js';
import { reminderServiceToken } from '../src/runtime.js';
import { ReminderTimezone } from '../src/timezone.js';
import { ReminderService } from '../src/service.js';
import ReminderPage, { meta as reminderPageMeta } from '../pages/index/index.js';

function createMemoryStateStore(): PluginStateStore {
  const store = new Map<string, unknown>();
  return {
    async get<T>(key: string): Promise<T | undefined> {
      return store.get(key) as T | undefined;
    },
    async set<T>(key: string, value: T): Promise<void> {
      store.set(key, value);
    },
    async delete(key: string): Promise<boolean> {
      return store.delete(key);
    },
    async update<T>(key: string, updater: (current: T | undefined) => T | undefined): Promise<T | undefined> {
      const next = updater(store.get(key) as T | undefined);
      if (next === undefined) {
        store.delete(key);
      } else {
        store.set(key, next);
      }
      return next;
    },
  };
}

describe('reminder Console RPC and declarative page', () => {
  it('returns active reminders and quota configuration from Console RPC status', async () => {
    const start = Date.UTC(2026, 9, 21, 10, 0, 0);
    vi.spyOn(Date, 'now').mockReturnValue(start);

    const state = createMemoryStateStore();
    const outbound = {
      send: vi.fn().mockResolvedValue(null),
      sendTarget: vi.fn().mockResolvedValue('msg-1'),
    };
    const service = new ReminderService(
      state,
      outbound,
      {
        timezone: 'Asia/Shanghai',
        maxTasks: 20,
        adminMaxTasks: 20,
        maxTasksPerSender: 8,
        batchSize: 5,
        missedGraceSeconds: 15,
      },
      'zh-CN',
    );

    const actor = {
      senderId: 'alice',
      target: {
        endpoint: { adapter: 'sandbox', id: 'bot' },
        kind: 'private' as const,
        id: 'alice',
      },
      locale: 'zh-CN' as const,
    };

    const task1 = await service.add(actor, '喝水', start + 60_000, null);
    const task2 = await service.add(actor, '站起来活动', start + 120_000, 60_000);
    await service.cancel(actor, task1.id);

    const rpc = createReminderConsoleRpc(service);
    const statusMethod = rpc.methods.get('status');
    expect(statusMethod?.page).toBe('index');
    expect(statusMethod?.requiredPermissions).toEqual(['reminder:read']);

    const call: PluginConsoleRpcCall = {
      signal: new AbortController().signal,
    };
    const snapshot = await statusMethod!.handler({}, call);
    expect(snapshot).toEqual({
      timezone: 'Asia/Shanghai',
      timezoneSource: 'config',
      maxPerUser: 8,
      activeCount: 1,
      totalCount: 2,
      completedCount: 1,
      attentionCount: 0,
      nextFireAt: new Date(start + 120_000).toISOString(),
      adminReminders: [],
      reminders: [
        {
          id: task2.id,
          text: '站起来活动',
          nextFireAt: new Date(start + 120_000).toISOString(),
          intervalMs: 60_000,
          status: 'pending',
          conversation: actor.target,
          when: '2026-10-21 18:02',
          repeat: 'custom',
        },
        {
          id: task1.id,
          text: '喝水',
          nextFireAt: new Date(start + 60_000).toISOString(),
          intervalMs: null,
          status: 'cancelled',
          conversation: actor.target,
          detail: '用户取消；已经开始的投递无法撤销',
          when: '2026-10-21 18:01',
          repeat: 'none',
        },
      ],
    });

    const runtimeRpc = createReminderConsoleRpc();
    const runtimeCall = {
      signal: new AbortController().signal,
      runtime: {
        owner: 'root',
        generation: 1,
        operator: true,
        project: () => undefined,
        use: (token: unknown) => (token === reminderServiceToken ? service : undefined),
      },
    } as unknown as PluginConsoleRpcCall;
    const runtimeSnapshot = await runtimeRpc.methods.get('status')!.handler({}, runtimeCall);
    expect(runtimeSnapshot).toEqual(snapshot);

    // Create via conversation picker payload & cancel via RPC
    const createdRes = (await rpc.methods.get('create')!.handler(
      {
        content: '开会提醒',
        minutes: '15',
        conversation: JSON.stringify(actor.target),
      },
      call,
    )) as { ok: boolean; id: string };
    expect(createdRes.ok).toBe(true);
    expect((await statusMethod!.handler({}, call) as { activeCount: number }).activeCount).toBe(2);

    const cancelRes = (await rpc.methods.get('cancel')!.handler({ id: createdRes.id }, call)) as { ok: boolean };
    expect(cancelRes.ok).toBe(true);
    const afterCancel = (await statusMethod!.handler({}, call)) as { activeCount: number; reminders: { id: string; status: string }[] };
    expect(afterCancel.activeCount).toBe(1);
    expect(afterCancel.reminders.find(r => r.id === createdRes.id)?.status).toBe('cancelled');

    service.stop();
    vi.restoreAllMocks();
  });

  it('keeps the browser timezone of the first reminder made on the page, and lets an operator change it', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 9, 21, 10, 0, 0));
    const state = createMemoryStateStore();
    const config = { maxTasks: 20, adminMaxTasks: 20, maxTasksPerSender: 8, batchSize: 5, missedGraceSeconds: 15 };
    const outbound = { send: vi.fn().mockResolvedValue(null), sendTarget: vi.fn().mockResolvedValue('msg-1') };
    const service = new ReminderService(state, outbound, config, 'zh-CN', undefined, new ReminderTimezone(undefined, state));
    const rpc = createReminderConsoleRpc(service);
    const run = (name: string, input: Record<string, unknown>) => rpc.methods.get(name)!.handler(input, { signal: new AbortController().signal }) as Promise<Record<string, unknown>>;
    const conversation = JSON.stringify({ endpoint: { adapter: 'sandbox', id: 'bot' }, kind: 'group', id: 'g1' });
    // A form that failed saves nothing.
    await expect(run('create', { content: 'x', when: '下辈子', conversation, timezone: 'Asia/Shanghai' })).rejects.toMatchObject({ code: 'invalid_input' });
    expect(await service.getConsoleSnapshot()).toMatchObject({ timezone: 'UTC', timezoneSource: 'default' });
    await run('create', { content: '站会', when: '明天 9 点', conversation, timezone: 'Asia/Shanghai' });
    expect(await service.getConsoleSnapshot()).toMatchObject({ timezone: 'Asia/Shanghai', timezoneSource: 'saved', reminders: [{ nextFireAt: '2026-10-22T01:00:00.000Z' }] });
    // Someone else's browser does not move a timezone that is already set; only the explicit action does.
    await run('create', { content: '周会', when: '明天 10 点', conversation, timezone: 'Europe/Berlin' });
    expect((await service.getConsoleSnapshot()).timezone).toBe('Asia/Shanghai');
    await expect(run('set-timezone', { timezone: 'Mars/Base' })).rejects.toMatchObject({ code: 'invalid_input' });
    await run('set-timezone', { timezone: 'Europe/Berlin' });
    expect(await service.getConsoleSnapshot()).toMatchObject({ timezone: 'Europe/Berlin', reminders: [{ nextFireAt: '2026-10-22T01:00:00.000Z' }, {}] });
    const pinned = createReminderConsoleRpc(new ReminderService(state, outbound, { ...config, timezone: 'UTC' }));
    await expect(pinned.methods.get('set-timezone')!.handler({ timezone: 'Asia/Shanghai' }, { signal: new AbortController().signal })).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('creates with a natural time and repeat, and edits a pending reminder from the Console', async () => {
    const start = Date.UTC(2026, 9, 21, 10, 0, 0); // 18:00 in Asia/Shanghai
    vi.spyOn(Date, 'now').mockReturnValue(start);
    const service = new ReminderService(
      createMemoryStateStore(),
      { send: vi.fn().mockResolvedValue(null), sendTarget: vi.fn().mockResolvedValue('msg-1') },
      { timezone: 'Asia/Shanghai', maxTasks: 20, adminMaxTasks: 20, maxTasksPerSender: 8, batchSize: 5, missedGraceSeconds: 15 },
      'zh-CN',
    );
    const rpc = createReminderConsoleRpc(service);
    const call: PluginConsoleRpcCall = { signal: new AbortController().signal };
    const run = (name: string, input: Record<string, unknown>) => rpc.methods.get(name)!.handler(input, call) as Promise<Record<string, unknown>>;
    const target = JSON.stringify({ endpoint: { adapter: 'sandbox', id: 'bot' }, kind: 'group', id: 'g1' });

    const { id } = await run('create', { content: '站会', when: '明天 9 点半', repeat: 'daily', conversation: target }) as { id: string };
    let [row] = (await service.getConsoleSnapshot()).reminders;
    expect(row).toMatchObject({ id, when: '2026-10-22 09:30', intervalMs: 86_400_000, repeat: 'daily' });
    // The same wall-clock form the page shows is accepted back, in the configured timezone.
    await run('create', { content: '周报', when: '2026-10-23 17:00', conversation: target });
    expect((await service.getConsoleSnapshot()).reminders.map(item => item.when)).toEqual(['2026-10-22 09:30', '2026-10-23 17:00']);
    await expect(run('create', { content: 'x', when: '下辈子', conversation: target })).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(run('create', { content: 'x', when: '10 分钟后', repeat: 'yearly', conversation: target })).rejects.toMatchObject({ code: 'invalid_input' });

    await run('update', { id, text: '晨会', when: '2026-10-22 10:00', repeat: 'weekly' });
    [row] = (await service.getConsoleSnapshot()).reminders;
    expect(row).toMatchObject({ id, text: '晨会', when: '2026-10-22 10:00', repeat: 'weekly' });
    // `custom` keeps an interval set in chat that the form cannot show.
    await service.updateById(id, { text: '晨会', at: start + 3_600_000, intervalMs: 90 * 60_000 });
    await run('update', { id, text: '晨会', when: '2026-10-22 10:00', repeat: 'custom' });
    expect((await service.getConsoleSnapshot()).reminders.find(item => item.id === id)).toMatchObject({ intervalMs: 90 * 60_000, repeat: 'custom' });
    await expect(run('update', { id, text: '晨会', when: '2020-01-01 10:00' })).rejects.toMatchObject({ code: 'invalid_input' });

    // Sending the row's own time back keeps the exact instant, even seconds before it fires.
    const exact = start + 90_500;
    await service.updateById(id, { text: '晨会', at: exact, intervalMs: null });
    const shown = (await service.getConsoleSnapshot()).reminders.find(item => item.id === id)!.when;
    vi.mocked(Date.now).mockReturnValue(start + 90_000);
    await run('update', { id, text: '早会', when: shown, repeat: 'none' });
    expect((await service.getConsoleSnapshot()).reminders.find(item => item.id === id)).toMatchObject({ text: '早会', nextFireAt: new Date(exact).toISOString() });
    // English input reports the English grammar's reason.
    await expect(run('update', { id, text: '早会', when: 'tomorrow at 25:00' })).rejects.toMatchObject({ code: 'invalid_input', message: expect.stringMatching(/^[^\u4e00-\u9fff]+$/u) });

    await run('cancel', { id });
    await expect(run('update', { id, text: '晨会', when: '2026-10-22 10:00' })).rejects.toMatchObject({ code: 'conflict' });
    service.stop();
    vi.restoreAllMocks();
  });

  it('includes delivered (mapped as completed) and failed tasks in getConsoleSnapshot', async () => {
    const start = Date.UTC(2026, 9, 21, 10, 0, 0);
    vi.spyOn(Date, 'now').mockReturnValue(start);
    const state = createMemoryStateStore();
    const outbound = {
      send: vi.fn().mockResolvedValue(null),
      sendTarget: vi.fn().mockResolvedValue('msg-1'),
    };
    const service = new ReminderService(
      state,
      outbound,
      { timezone: 'Asia/Shanghai', maxTasks: 20, adminMaxTasks: 20, maxTasksPerSender: 8, batchSize: 5, missedGraceSeconds: 15 },
      'zh-CN',
    );
    const target = { endpoint: { adapter: 'sandbox', id: 'bot' }, kind: 'private' as const, id: 'alice' };
    await state.set('reminders/v1', {
      version: 1,
      tasks: [
        { id: 't-done', senderId: 'alice', target, locale: 'zh-CN', text: '已发送', createdAt: start - 1000, nextRunAt: start - 500, intervalMs: null, status: 'delivered', claimId: 'c1', lastRunAt: start - 500, detail: '已送达' },
        { id: 't-fail', senderId: 'alice', target, locale: 'zh-CN', text: '失败了', createdAt: start - 2000, nextRunAt: start - 1000, intervalMs: null, status: 'failed', claimId: 'c2', lastRunAt: start - 1000, detail: '投递失败' },
      ],
    });
    const snap = await service.getConsoleSnapshot();
    expect(snap.activeCount).toBe(0);
    expect(snap.totalCount).toBe(2);
    expect(snap.completedCount).toBe(2);
    expect(snap.reminders.map(r => [r.id, r.status])).toEqual([
      ['t-done', 'completed'],
      ['t-fail', 'failed'],
    ]);
    service.stop();
    vi.restoreAllMocks();
  });

  it('exports declarative page metadata and component with modal conversation creation', () => {
    expect(reminderPageMeta).toMatchObject({
      title: '持久提醒',
      titleI18n: { en: 'Reminders' },
      icon: 'Bell',
      order: 51,
      requiredPermissions: ['reminder:read'],
    });
    expect(typeof ReminderPage).toBe('function');
    const bp = (ReminderPage as unknown as { spec: { actions: readonly { name: string; modal?: boolean; fields?: readonly { key: string; type?: string }[] }[]; sections: readonly { rowActions?: readonly { name: string }[] }[] } }).spec;
    const createAction = bp.actions.find(a => a.name === 'create')!;
    expect(createAction.modal).toBe(true);
    expect(createAction.fields?.map(f => f.key)).toEqual(['content', 'when', 'repeat', 'conversation']);
    expect(createAction.fields?.find(f => f.key === 'conversation')?.type).toBe('conversation');
    expect(bp.sections[0]?.rowActions?.map(a => a.name)).toEqual(['update', 'cancel', 'delete']);
  });
});
