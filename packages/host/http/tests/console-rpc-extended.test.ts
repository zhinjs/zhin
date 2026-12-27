import { describe, expect, it, vi } from 'vitest';
import {
  dispatchExtendedConsoleRpc,
  normalizeImDeliveryTarget,
  type ConsoleRpcExtendedCtx,
} from '../src/console-rpc-extended/index.js';
import { authorizeConsoleRpc } from '../src/access-control.js';
import { isConsoleEndpointCapabilityUnsupported } from '@zhin.js/console';
import { VIEWER } from './fixtures/principals.js';

function makeCtx(overrides: Partial<ConsoleRpcExtendedCtx> = {}): ConsoleRpcExtendedCtx {
  return {
    fullScope: true,
    projectRoot: '/tmp/project',
    ...overrides,
  };
}

function makeInboxDb(tables: Record<string, Record<string, unknown>[] | Error>) {
  return {
    models: {
      get(name: string) {
        const entry = tables[name];
        if (entry === undefined) return undefined;
        return {
          select: () => ({
            where: async (query: Record<string, unknown>) => {
              if (entry instanceof Error) throw entry;
              return entry.filter((row) => Object.entries(query).every(([key, value]) =>
                value !== null && typeof value === 'object'
                  ? Number(row[key]) < Number((value as { $lt: number }).$lt)
                  : row[key] === value));
            },
          }),
          update: (patch: Record<string, unknown>) => ({
            where: async (query: Record<string, unknown>) => {
              if (entry instanceof Error) throw entry;
              let count = 0;
              for (const row of entry) {
                if (Object.entries(query).every(([key, value]) => row[key] === value)) {
                  Object.assign(row, patch);
                  count += 1;
                }
              }
              return count;
            },
          }),
        };
      },
    },
  };
}

function makePagedInboxDb(
  rows: Record<string, unknown>[],
  observed: { limit?: number; offset?: number },
) {
  return {
    models: {
      get() {
        return {
          select: () => {
            let selected = rows.slice();
            let limit = selected.length;
            let offset = 0;
            const selection = {
              where(query: Record<string, unknown>) {
                selected = selected.filter((row) =>
                  Object.entries(query).every(([key, value]) => row[key] === value));
                return selection;
              },
              orderBy(field: string, direction: 'ASC' | 'DESC' = 'ASC') {
                selected.sort((left, right) => {
                  const delta = Number(left[field] ?? 0) - Number(right[field] ?? 0);
                  return direction === 'DESC' ? -delta : delta;
                });
                return selection;
              },
              limit(count: number) {
                observed.limit = count;
                limit = count;
                return selection;
              },
              offset(count: number) {
                observed.offset = count;
                offset = count;
                return selection;
              },
              then<TResult1 = Record<string, unknown>[], TResult2 = never>(
                onfulfilled?: ((value: Record<string, unknown>[]) => TResult1 | PromiseLike<TResult1>) | null,
                onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
              ) {
                return Promise.resolve(selected.slice(offset, offset + limit)).then(onfulfilled, onrejected);
              },
            };
            return selection;
          },
        };
      },
    },
  };
}

describe('dispatchExtendedConsoleRpc', () => {
  it('returns undefined for unknown types so the caller can continue the chain', async () => {
    await expect(
      dispatchExtendedConsoleRpc('ping', {}, makeCtx()),
    ).resolves.toBeUndefined();
    await expect(
      dispatchExtendedConsoleRpc('endpoint.send_message', {}, makeCtx()),
    ).resolves.toBeUndefined();
  });

  describe('Workroom Profile authority control', () => {
    it('routes one full-scope typed command without caller-carried identity or approval', async () => {
      const publishProfile = vi.fn(async (command) => ({ saved: command.projectId }));
      const ctx = makeCtx({
        authenticatedPrincipal: { principalId: 'sponsor:alpha' },
        workroomProfileControl: {
          getPlanningStatus: vi.fn(), bootstrapPlanning: vi.fn(),
          publishPack: vi.fn(), publishProfile, publishRollback: vi.fn(), publishPlanningPolicy: vi.fn(),
        },
      });
      await expect(dispatchExtendedConsoleRpc('workroom.profile.publish', {
        operationId: 'console:profile:1', projectId: 'alpha', expectedRegistryRevision: -1,
        overlay: { version: 1 }, activate: true,
      }, ctx)).resolves.toEqual({ data: { saved: 'alpha' } });
      expect(publishProfile).toHaveBeenCalledWith({
        operationId: 'console:profile:1', projectId: 'alpha', expectedRegistryRevision: -1,
        overlay: { version: 1 }, activate: true,
      }, { principalId: 'sponsor:alpha' });
    });

    it('rejects caller-carried principal/authority facts before control invocation', async () => {
      const publishPack = vi.fn();
      const control = {
        getPlanningStatus: vi.fn(), bootstrapPlanning: vi.fn(),
        publishPack, publishProfile: vi.fn(), publishRollback: vi.fn(), publishPlanningPolicy: vi.fn(),
      };
      await expect(dispatchExtendedConsoleRpc('workroom.profile.pack.publish', {
        operationId: 'console:pack:1', pack: {}, authenticatedPrincipalId: 'sponsor:forged',
      }, makeCtx({ workroomProfileControl: control }))).resolves.toEqual({
        error: 'Console Workroom Profile request cannot carry authenticatedPrincipalId',
      });
      expect(publishPack).not.toHaveBeenCalled();
    });

    it('diagnoses and bootstraps Planning through authenticated narrow ports', async () => {
      const getPlanningStatus = vi.fn(async (_projectId, principal) => ({
        projectId: 'alpha', principalId: principal?.principalId, ready: false,
      }));
      const bootstrapPlanning = vi.fn(async command => ({
        projectId: command.projectId, ready: true,
      }));
      const ctx = makeCtx({
        authenticatedPrincipal: { principalId: 'sponsor:alpha' },
        workroomProfileControl: {
          getPlanningStatus, bootstrapPlanning,
          publishPack: vi.fn(), publishProfile: vi.fn(), publishRollback: vi.fn(),
          publishPlanningPolicy: vi.fn(),
        },
      });
      await expect(dispatchExtendedConsoleRpc('workroom.profile.status', {
        projectId: 'alpha',
      }, ctx)).resolves.toEqual({
        data: { projectId: 'alpha', principalId: 'sponsor:alpha', ready: false },
      });
      expect(getPlanningStatus).toHaveBeenCalledWith('alpha', { principalId: 'sponsor:alpha' });
      await expect(dispatchExtendedConsoleRpc('workroom.profile.status', {
        projectId: 'alpha', principalId: 'sponsor:forged',
      }, ctx)).resolves.toEqual({
        error: 'Console Workroom Profile request cannot carry principalId',
      });
      expect(getPlanningStatus).toHaveBeenCalledTimes(1);

      await expect(dispatchExtendedConsoleRpc('workroom.profile.bootstrap', {
        operationId: 'bootstrap:1', projectId: 'alpha', expectedRegistryRevision: -1,
        includeTools: ['bash'], includeSkills: [],
      }, ctx)).resolves.toEqual({ data: { projectId: 'alpha', ready: true } });
      expect(bootstrapPlanning).toHaveBeenCalledWith({
        operationId: 'bootstrap:1', projectId: 'alpha', expectedRegistryRevision: -1,
        includeTools: ['bash'], includeSkills: [],
      }, { principalId: 'sponsor:alpha' });
    });
  });

  describe('Workroom Knowledge control', () => {
    it('injects the authenticated principal and rejects body/authority claims', async () => {
      const publish = vi.fn(async () => ({ revision: 0 }));
      const control = { read: vi.fn(), publish, rollback: vi.fn() };
      const ctx = makeCtx({
        authenticatedPrincipal: { principalId: 'sponsor:alpha' },
        workroomKnowledgeControl: control,
      });
      const entries = [{ version: 1, projectId: 'alpha', knowledgeId: 'memory:1' }];
      await expect(dispatchExtendedConsoleRpc('workroom.knowledge.publish', {
        operationId: 'knowledge:1', projectId: 'alpha', expectedRevision: -1, entries,
      }, ctx)).resolves.toEqual({ data: { revision: 0 } });
      expect(publish).toHaveBeenCalledWith({
        operationId: 'knowledge:1', projectId: 'alpha', expectedRevision: -1, entries,
      }, { principalId: 'sponsor:alpha' });
      await expect(dispatchExtendedConsoleRpc('workroom.knowledge.publish', {
        operationId: 'knowledge:2', projectId: 'alpha', expectedRevision: 0, entries, body: 'secret',
      }, ctx)).resolves.toEqual({
        error: 'Console Workroom Knowledge request cannot carry body',
      });
      expect(publish).toHaveBeenCalledTimes(1);
    });
  });

  describe('cron / schedule', () => {
    it('reports 未配置 when scheduleHost is missing', async () => {
      await expect(
        dispatchExtendedConsoleRpc('schedule:list', {}, makeCtx()),
      ).resolves.toEqual({ error: '调度服务未配置（scheduleHost 未挂载）' });
    });

    it('lists memory jobs from ScheduleHost and keeps persistent empty', async () => {
      const ctx = makeCtx({
        scheduleHost: {
          list: () => [
            { id: 'job-1', cron: '0 0 8 * * *', description: '早安' },
            { id: 'job-2', cron: '0 */5 * * * *' },
            { bogus: true },
          ],
        },
      });
      await expect(
        dispatchExtendedConsoleRpc('schedule:list', {}, ctx),
      ).resolves.toEqual({
        data: {
          memory: [
            { id: 'job-1', cron: '0 0 8 * * *', description: '早安', kind: 'plugin-internal', displayName: '早安', expression: '0 0 8 * * *', running: true },
            { id: 'job-2', cron: '0 */5 * * * *', kind: 'plugin-internal', displayName: 'job-2', expression: '0 */5 * * * *', running: true },
          ],
          persistent: [],
          capabilities: { persistent: false },
        },
      });
    });

    it('advertises persistent writes only for a mounted engine and full scope, and reports read failures', async () => {
      const engine = { listJobs: vi.fn().mockResolvedValue([]), addJob: vi.fn(), removeJob: vi.fn(), pauseJob: vi.fn(), resumeJob: vi.fn() };
      const ctx = makeCtx({ scheduleHost: { list: () => [] }, resolveScheduleEngine: () => engine });
      expect(await dispatchExtendedConsoleRpc('schedule:list', {}, ctx)).toMatchObject({ data: { capabilities: { persistent: true } } });
      expect(await dispatchExtendedConsoleRpc('schedule:list', {}, { ...ctx, fullScope: false })).toMatchObject({ data: { capabilities: { persistent: false } } });
      engine.listJobs.mockRejectedValueOnce(new Error('storage unavailable'));
      expect(await dispatchExtendedConsoleRpc('schedule:list', {}, ctx)).toEqual({ error: '读取持久化任务失败: storage unavailable' });
      expect(engine.addJob).not.toHaveBeenCalled();
    });

    it('classifies plugin jobs, localizes titles and reports the last real run (#1250)', async () => {
      const ctx = makeCtx({
        scheduleHost: {
          list: () => [
            { id: 'rss/poll_feeds', cron: '0 */5 * * * *', description: 'Poll RSS subscriptions', title: '轮询 RSS 订阅',
              titleI18n: { en: 'Poll RSS feeds' }, kind: 'plugin-internal',
              lastRun: { startedAt: 1_000, finishedAt: 1_250, status: 'failed', error: 'feed timeout' } },
            { id: 'reminder/poll', cron: '*/5 * * * * *', title: '扫描到期提醒', kind: 'user-task',
              lastRun: { startedAt: 2_000, finishedAt: 2_010, status: 'succeeded' } },
          ],
        },
      });
      const zh = await dispatchExtendedConsoleRpc('schedule:list', {}, ctx) as { data: { memory: Record<string, unknown>[] } };
      expect(zh.data.memory[0]).toMatchObject({
        kind: 'plugin-internal', title: '轮询 RSS 订阅', displayName: '轮询 RSS 订阅', titleI18n: { en: 'Poll RSS feeds' },
        lastExecutedAt: 1_000, lastFinishedAt: 1_250, lastDurationMs: 250, lastStatus: 'failed', lastError: 'feed timeout',
      });
      expect(zh.data.memory[1]).toMatchObject({ kind: 'user-task', title: '扫描到期提醒', lastStatus: 'succeeded', lastExecutedAt: 2_000 });
      expect(zh.data.memory[1]).not.toHaveProperty('lastError');
      const en = await dispatchExtendedConsoleRpc('schedule:list', { locale: 'en-US' }, ctx) as { data: { memory: Record<string, unknown>[] } };
      expect(en.data.memory[0]).toMatchObject({ title: 'Poll RSS feeds', displayName: 'Poll RSS feeds' });
      expect(en.data.memory[1]).toMatchObject({ title: '扫描到期提醒' });
      const persistent = { listJobs: vi.fn().mockResolvedValue([{ id: 'p1', schedule: { cron: '0 0 9 * * *' }, action: { prompt: 'x' } }]),
        addJob: vi.fn(), removeJob: vi.fn(), pauseJob: vi.fn(), resumeJob: vi.fn() };
      expect(await dispatchExtendedConsoleRpc('schedule:list', {}, { ...ctx, resolveScheduleEngine: () => persistent }))
        .toMatchObject({ data: { persistent: [{ id: 'p1', kind: 'user-task' }] } });
    });

    it('formats clean and legacy plugin schedule IDs and displayName fallback in schedule:list', async () => {
      const ctx = makeCtx({
        scheduleHost: {
          list: () => [
            {
              id: 'group-suite:flush-stats',
              cron: '0 */5 * * * *',
              plugin: 'root/group-suite',
            },
            {
              id: '__zhin_plugin__4_root_11_group-suite___flush-stats',
              cron: '0 */10 * * * *',
              plugin: 'root/group-suite',
            },
          ],
        },
      });
      const result = await dispatchExtendedConsoleRpc('schedule:list', {}, ctx) as {
        data: { memory: Record<string, unknown>[] };
      };
      expect(result.data.memory).toEqual([
        {
          id: 'group-suite:flush-stats',
          cron: '0 */5 * * * *',
          kind: 'plugin-internal',
          displayName: 'group-suite:flush-stats',
          expression: '0 */5 * * * *',
          running: true,
          plugin: 'group-suite',
        },
        {
          id: 'group-suite:flush-stats',
          cron: '0 */10 * * * *',
          kind: 'plugin-internal',
          displayName: 'group-suite:flush-stats',
          expression: '0 */10 * * * *',
          running: true,
          plugin: 'group-suite',
        },
      ]);
    });

    it('adds the resolved delivery target and next run to persistent rows (#1250)', async () => {
      const notify = { channel: 'im', target: { channel: 'im', scene: { platform: 'sandbox', endpointKey: 'gone', sceneId: 'u1', kind: 'private' } } };
      const persistent = { listJobs: vi.fn().mockResolvedValue([{ id: 'p1', enabled: true, schedule: { kind: 'workday', cron: '0 0 9 * * *' },
        action: { prompt: 'x' }, notify, state: { nextRunAtMs: 42 } }]), addJob: vi.fn(), removeJob: vi.fn(), pauseJob: vi.fn(), resumeJob: vi.fn() };
      const describeScheduleTarget = vi.fn(() => ({ resolved: false, reason: 'endpoint_not_found', display: 'gone（sandbox）· 私聊 u1' }));
      const result = await dispatchExtendedConsoleRpc('schedule:list', {}, {
        fullScope: true, projectRoot: '/tmp', scheduleHost: { list: () => [] }, resolveScheduleEngine: () => persistent, describeScheduleTarget,
      });
      expect(result).toMatchObject({ data: { persistent: [{ id: 'p1', nextExecution: 42,
        target: { resolved: false, reason: 'endpoint_not_found', display: 'gone（sandbox）· 私聊 u1' } }] } });
      expect(describeScheduleTarget).toHaveBeenCalledWith(notify);
    });

    it('rejects invalid create requests before writing to the persistent engine', async () => {
      const engine = { listJobs: vi.fn(), addJob: vi.fn(), removeJob: vi.fn(), pauseJob: vi.fn(), resumeJob: vi.fn() };
      expect(await dispatchExtendedConsoleRpc('schedule:add', { cronExpression: '99 99 * * * *', prompt: 'fixture' }, makeCtx({ resolveScheduleEngine: () => engine }))).toMatchObject({ error: expect.stringContaining('Cron 表达式无效') });
      expect(engine.addJob).not.toHaveBeenCalled();
    });

    it('requires endpoint.operate on the delivery account for a schedule:add target (#1250)', async () => {
      const engine = { listJobs: vi.fn(), addJob: vi.fn(async (job: unknown) => job), removeJob: vi.fn(), pauseJob: vi.fn(), resumeJob: vi.fn() };
      const canOperateEndpoint = vi.fn((adapter: string, endpoint: string) => adapter === 'sandbox' && endpoint === 'bot-a');
      const ctx = makeCtx({ resolveScheduleEngine: () => engine, canOperateEndpoint });
      const scene = (endpointKey: string) => ({ channel: 'im', scene: { platform: 'sandbox', endpointKey, sceneId: 'g1', kind: 'group' } });
      const add = (target: unknown) => dispatchExtendedConsoleRpc('schedule:add', { cronExpression: '0 0 9 * * *', prompt: 'p', context: { target } }, ctx);

      expect(await add(scene('bot-b'))).toMatchObject({ error: expect.stringContaining('endpoint.operate') });
      expect(await add('sandbox:bot-b:group:g1')).toMatchObject({ error: expect.stringContaining('endpoint.operate') });
      expect(await add({ channel: 'im' })).toMatchObject({ error: expect.stringContaining('endpointKey') });
      expect(engine.addJob).not.toHaveBeenCalled();

      expect(await add(scene('bot-a'))).toMatchObject({ data: { success: true } });
      expect(await add('sandbox:bot-a:group:g1')).toMatchObject({ data: { success: true } });
      expect(canOperateEndpoint).toHaveBeenCalledWith('sandbox', 'bot-a');
      // No target: ops.schedule.write (checked by the permission map) is enough.
      expect(await dispatchExtendedConsoleRpc('schedule:add', { cronExpression: '0 0 9 * * *', prompt: 'p' }, ctx)).toMatchObject({ data: { success: true } });
      expect(engine.addJob).toHaveBeenCalledTimes(3);
    });

    it('validates the actual six-field scheduler grammar without creating tasks', async () => {
      const ctx = makeCtx({ fullScope: false });
      expect(await dispatchExtendedConsoleRpc('schedule:validate', { cronExpression: '0 0 9 * * *' }, ctx)).toEqual({ data: { valid: true } });
      expect(await dispatchExtendedConsoleRpc('schedule:validate', { cronExpression: '0 9 * * *' }, ctx)).toMatchObject({ data: { valid: false } });
      expect(await dispatchExtendedConsoleRpc('schedule:validate', { cronExpression: '99 99 * * * *' }, ctx)).toMatchObject({ data: { valid: false } });
    });

    it('schedule:add stores a configured Agent, rejects an unknown one and lists the Agents (#1250 b52)', async () => {
      const engine = { listJobs: vi.fn().mockResolvedValue([]), addJob: vi.fn(async (job: unknown) => job), removeJob: vi.fn(),
        pauseJob: vi.fn(), resumeJob: vi.fn(), listAgents: () => ['zhin', 'news'] };
      const ctx = makeCtx({ scheduleHost: { list: () => [] }, resolveScheduleEngine: () => engine });
      const add = (agent?: unknown) => dispatchExtendedConsoleRpc('schedule:add',
        { cronExpression: '0 0 9 * * *', prompt: 'p', ...(agent === undefined ? {} : { agent }) }, ctx);
      expect(await add('ghost')).toEqual({ error: 'Agent 不存在：ghost。可用的 Agent：zhin、news',
        data: { code: 'schedule_agent_not_found', agent: 'ghost', available: ['zhin', 'news'] } });
      expect(await add(7)).toMatchObject({ error: expect.stringContaining('Agent 名称') });
      expect(engine.addJob).not.toHaveBeenCalled();
      await add('news');
      expect(engine.addJob.mock.calls[0]![0]).toMatchObject({ action: { kind: 'agent', prompt: 'p', agent: 'news' } });
      await add();
      expect((engine.addJob.mock.calls[1]![0] as { action: unknown }).action).toEqual({ kind: 'agent', prompt: 'p' });
      expect(await dispatchExtendedConsoleRpc('schedule:list', {}, ctx)).toMatchObject({ data: { agents: ['zhin', 'news'] } });
      // An engine of an older Agent package only accepts the default.
      const older = { ...engine, listAgents: undefined };
      expect(await dispatchExtendedConsoleRpc('schedule:add', { cronExpression: '0 0 9 * * *', prompt: 'p', agent: 'news' },
        makeCtx({ resolveScheduleEngine: () => older }))).toMatchObject({ error: expect.stringContaining('可用的 Agent：zhin') });
    });

    it('lists each persistent job\'s Agent and changes it with schedule:set-agent (#1250 b52)', async () => {
      const rows = [{ id: 'p1', schedule: { cron: '0 0 9 * * *' }, action: { kind: 'agent', prompt: 'x', agent: 'news' } },
        { id: 'hb', schedule: { cron: '0 0 9 * * *' }, action: { kind: 'heartbeat', prompt: 'x' } }];
      const engine = { listJobs: vi.fn().mockResolvedValue(rows), addJob: vi.fn(), removeJob: vi.fn(), pauseJob: vi.fn(), resumeJob: vi.fn(),
        listAgents: () => ['zhin', 'news'], setJobAgent: vi.fn(async (id: string, agent?: string) => ({ id, agent })) };
      const ctx = makeCtx({ scheduleHost: { list: () => [] }, resolveScheduleEngine: () => engine });
      const listed = await dispatchExtendedConsoleRpc('schedule:list', {}, ctx) as { data: { persistent: Record<string, unknown>[] } };
      expect(listed.data.persistent[0]).toMatchObject({ id: 'p1', agent: 'news' });
      expect(listed.data.persistent[1]).not.toHaveProperty('agent');
      const set = (data: Record<string, unknown>) => dispatchExtendedConsoleRpc('schedule:set-agent', data, ctx);
      expect(await set({ id: 'p1', agent: 'zhin' })).toMatchObject({ data: { success: true } });
      expect(engine.setJobAgent).toHaveBeenLastCalledWith('p1', 'zhin');
      expect(await set({ id: 'p1', agent: null })).toMatchObject({ data: { success: true } });
      expect(engine.setJobAgent).toHaveBeenLastCalledWith('p1', undefined);
      expect(await set({ id: 'p1', agent: 'ghost' })).toEqual({ error: 'Agent 不存在：ghost。可用的 Agent：zhin、news',
        data: { code: 'schedule_agent_not_found', agent: 'ghost', available: ['zhin', 'news'] } });
      expect(await set({ id: 'p1' })).toMatchObject({ error: expect.stringContaining('agent is required') });
      expect(await set({ id: 'ghost', agent: 'news' })).toEqual({ error: '任务不存在: ghost' });
      expect(await set({ id: 'hb', agent: 'news' })).toMatchObject({ error: expect.stringContaining('心跳任务') });
      expect(engine.setJobAgent).toHaveBeenCalledTimes(2);
      expect(await dispatchExtendedConsoleRpc('schedule:set-agent', { id: 'p1', agent: 'news' },
        makeCtx({ resolveScheduleEngine: () => ({ ...engine, setJobAgent: undefined }) }))).toMatchObject({ data: { code: 'unsupported' } });
    });

    it('schedule:set-agent needs endpoint.operate on the job\'s delivery account, like schedule:add (#1250 b52)', async () => {
      const scene = (endpointKey: string) => ({ channel: 'im', scene: { platform: 'sandbox', endpointKey, sceneId: 'g1', kind: 'group' } });
      const rows = [
        { id: 'a', action: { kind: 'agent', prompt: 'x' }, notify: { channel: 'im', target: scene('bot-a') } },
        { id: 'b', action: { kind: 'agent', prompt: 'x' }, notify: { channel: 'im', target: scene('bot-b') } },
        { id: 'quiet', action: { kind: 'agent', prompt: 'x' }, notify: { channel: 'silent' } },
      ];
      const engine = { listJobs: vi.fn().mockResolvedValue(rows), addJob: vi.fn(), removeJob: vi.fn(), pauseJob: vi.fn(), resumeJob: vi.fn(),
        listAgents: () => ['zhin', 'news'], setJobAgent: vi.fn(async (id: string, agent?: string) => ({ id, agent })) };
      const canOperateEndpoint = vi.fn((adapter: string, endpoint: string) => adapter === 'sandbox' && endpoint === 'bot-a');
      const ctx = makeCtx({ resolveScheduleEngine: () => engine, canOperateEndpoint });
      const set = (id: string) => dispatchExtendedConsoleRpc('schedule:set-agent', { id, agent: 'news' }, ctx);
      expect(await set('b')).toEqual({
        error: '没有向该账号投递的权限：需要 sandbox / bot-b 上的 endpoint.operate',
        data: { code: 'schedule_target_forbidden', status: 403 },
      });
      expect(engine.setJobAgent).not.toHaveBeenCalled();
      expect(await set('a')).toMatchObject({ data: { success: true } });
      expect(await set('quiet')).toMatchObject({ data: { success: true } });
      expect(engine.setJobAgent.mock.calls.map(call => call[0])).toEqual(['a', 'quiet']);
    });

    it('schedule:resume needs endpoint.operate on the job\'s delivery account; pause and remove do not (#1250 b55)', async () => {
      const scene = (endpointKey: string) => ({ channel: 'im', scene: { platform: 'sandbox', endpointKey, sceneId: 'g1', kind: 'group' } });
      const rows = [
        { id: 'a', action: { kind: 'agent', prompt: 'x' }, notify: { channel: 'im', target: scene('bot-a') } },
        { id: 'b', action: { kind: 'agent', prompt: 'x' }, notify: { channel: 'im', target: scene('bot-b') } },
        { id: 'quiet', action: { kind: 'agent', prompt: 'x' }, notify: { channel: 'silent' } },
      ];
      const engine = { listJobs: vi.fn().mockResolvedValue(rows), addJob: vi.fn(), removeJob: vi.fn(async () => true),
        pauseJob: vi.fn(async () => true), resumeJob: vi.fn(async () => true) };
      const canOperateEndpoint = vi.fn((adapter: string, endpoint: string) => adapter === 'sandbox' && endpoint === 'bot-a');
      const ctx = makeCtx({ resolveScheduleEngine: () => engine, canOperateEndpoint });
      const run = (type: string, id: string) => dispatchExtendedConsoleRpc(type, { id }, ctx);
      expect(await run('schedule:resume', 'b')).toEqual({
        error: '没有向该账号投递的权限：需要 sandbox / bot-b 上的 endpoint.operate',
        data: { code: 'schedule_target_forbidden', status: 403 },
      });
      expect(engine.resumeJob).not.toHaveBeenCalled();
      expect(await run('schedule:resume', 'ghost')).toEqual({ error: '任务不存在: ghost' });
      expect(await run('schedule:resume', 'a')).toEqual({ data: { success: true } });
      expect(await run('schedule:resume', 'quiet')).toEqual({ data: { success: true } });
      expect(engine.resumeJob.mock.calls.map(call => call[0])).toEqual(['a', 'quiet']);
      // Pausing and removing stop deliveries: ops.schedule.write (the permission map) is enough.
      expect(await run('schedule:pause', 'b')).toEqual({ data: { success: true } });
      expect(await run('schedule:remove', 'b')).toEqual({ data: { success: true } });
      // A trusted in-process caller (no endpoint check) resumes anything.
      expect(await dispatchExtendedConsoleRpc('schedule:resume', { id: 'b' }, makeCtx({ resolveScheduleEngine: () => engine })))
        .toEqual({ data: { success: true } });
    });

    it('schedule:set-agent passes on the scheduler\'s refusal of a profile routine with its code (#1250 b52)', async () => {
      const engine = { listJobs: vi.fn().mockResolvedValue([{ id: 'assistant-profile-morning-brief', source: 'profile', action: { kind: 'agent', prompt: 'x' } }]),
        addJob: vi.fn(), removeJob: vi.fn(), pauseJob: vi.fn(), resumeJob: vi.fn(), listAgents: () => ['zhin', 'news'],
        setJobAgent: vi.fn(async () => { throw Object.assign(new Error('请在 Profile 文件中该 routine 的 agent 字段修改'), { code: 'schedule_agent_profile' }); }) };
      expect(await dispatchExtendedConsoleRpc('schedule:set-agent', { id: 'assistant-profile-morning-brief', agent: 'news' },
        makeCtx({ resolveScheduleEngine: () => engine }))).toEqual({
        error: '请在 Profile 文件中该 routine 的 agent 字段修改', data: { code: 'schedule_agent_profile' } });
    });

    it('schedule:list marks a job whose Agent is no longer configured (#1250 b52)', async () => {
      const rows = [{ id: 'gone', schedule: { cron: '0 0 9 * * *' }, action: { kind: 'agent', prompt: 'x', agent: 'deleted' } },
        { id: 'ok', schedule: { cron: '0 0 9 * * *' }, action: { kind: 'agent', prompt: 'x', agent: 'news' } },
        { id: 'plain', schedule: { cron: '0 0 9 * * *' }, action: { kind: 'agent', prompt: 'x' } }];
      const engine = { listJobs: vi.fn().mockResolvedValue(rows), addJob: vi.fn(), removeJob: vi.fn(), pauseJob: vi.fn(), resumeJob: vi.fn(),
        listAgents: () => ['zhin', 'news'] };
      const listed = await dispatchExtendedConsoleRpc('schedule:list', {}, makeCtx({ scheduleHost: { list: () => [] }, resolveScheduleEngine: () => engine })) as {
        data: { persistent: Record<string, unknown>[] } };
      expect(listed.data.persistent[0]).toMatchObject({ id: 'gone', agent: 'deleted', agentMissing: true });
      expect(listed.data.persistent[1]).not.toHaveProperty('agentMissing');
      expect(listed.data.persistent[2]).not.toHaveProperty('agentMissing');
      // An engine that does not list its Agents: unknown, not flagged.
      const older = await dispatchExtendedConsoleRpc('schedule:list', {}, makeCtx({ scheduleHost: { list: () => [] },
        resolveScheduleEngine: () => ({ ...engine, listAgents: undefined }) })) as { data: { persistent: Record<string, unknown>[] } };
      expect(older.data.persistent[0]).not.toHaveProperty('agentMissing');
    });

    it('surfaces tools in schedule:list and accepts optional tools in schedule:add', async () => {
      const rows = [
        { id: 'p1', schedule: { cron: '0 0 9 * * *' }, action: { kind: 'agent', prompt: 'x', tools: ['weather', 'search'] } },
        { id: 'p2', schedule: { cron: '0 0 10 * * *' }, action: { kind: 'agent', prompt: 'y' }, executionPlan: { prompt: 'y', tools: ['news'] } },
        { id: 'p3', schedule: { cron: '0 0 11 * * *' }, action: { kind: 'agent', prompt: 'z' } },
      ];
      const engine = {
        listJobs: vi.fn().mockResolvedValue(rows),
        addJob: vi.fn(async (job: unknown) => job),
        removeJob: vi.fn(),
        pauseJob: vi.fn(),
        resumeJob: vi.fn(),
      };
      const ctx = makeCtx({ scheduleHost: { list: () => [] }, resolveScheduleEngine: () => engine });
      const listed = await dispatchExtendedConsoleRpc('schedule:list', {}, ctx) as {
        data: { persistent: Record<string, unknown>[] };
      };
      expect(listed.data.persistent[0]).toMatchObject({ id: 'p1', tools: ['weather', 'search'] });
      expect(listed.data.persistent[1]).toMatchObject({ id: 'p2', tools: ['news'] });
      expect(listed.data.persistent[2]).not.toHaveProperty('tools');

      expect(await dispatchExtendedConsoleRpc('schedule:add', {
        cronExpression: '0 0 9 * * *', prompt: 'p', tools: [' weather ', '', 'weather', 'news'],
      }, ctx)).toMatchObject({ data: { success: true } });
      expect(engine.addJob.mock.calls[0]![0]).toMatchObject({
        action: { kind: 'agent', prompt: 'p', tools: ['weather', 'news'] },
        executionPlan: { prompt: 'p', tools: ['weather', 'news'], confirmed: true },
      });
      expect(await dispatchExtendedConsoleRpc('schedule:add', {
        cronExpression: '0 0 9 * * *', prompt: 'p', tools: 'weather',
      }, ctx)).toMatchObject({ error: expect.stringContaining('tools') });
    });

    it('schedule:update validates fields, checks permissions on existing & new targets, and updates job', async () => {
      const scene = (endpointKey: string) => ({ channel: 'im', scene: { platform: 'sandbox', endpointKey, sceneId: 'g1', kind: 'group' } });
      const rows = [
        { id: 'a', schedule: { cron: '0 0 9 * * *' }, action: { kind: 'agent', prompt: 'old' }, notify: { channel: 'im', target: scene('bot-a') } },
        { id: 'b', schedule: { cron: '0 0 9 * * *' }, action: { kind: 'agent', prompt: 'old' }, notify: { channel: 'im', target: scene('bot-b') } },
        { id: 'hb', schedule: { cron: '0 0 9 * * *' }, action: { kind: 'heartbeat', prompt: 'hb' }, notify: { channel: 'silent' } },
      ];
      const engine = {
        listJobs: vi.fn().mockResolvedValue(rows),
        addJob: vi.fn(),
        removeJob: vi.fn(),
        pauseJob: vi.fn(),
        resumeJob: vi.fn(),
        listAgents: () => ['zhin', 'news'],
        updateJob: vi.fn(async (id: string, patch: Record<string, unknown>) => ({ id, ...patch })),
      };
      const canOperateEndpoint = vi.fn((adapter: string, endpoint: string) => adapter === 'sandbox' && endpoint === 'bot-a');
      const ctx = makeCtx({ resolveScheduleEngine: () => engine, canOperateEndpoint });

      // Validation errors
      expect(await dispatchExtendedConsoleRpc('schedule:update', {}, ctx)).toEqual({ error: 'id is required' });
      expect(await dispatchExtendedConsoleRpc('schedule:update', { id: 'a' }, ctx)).toMatchObject({ error: expect.stringContaining('没有要修改的字段') });
      expect(await dispatchExtendedConsoleRpc('schedule:update', { id: 'a', cronExpression: '99 99 * * * *' }, ctx)).toMatchObject({ error: expect.stringContaining('Cron 表达式无效') });
      expect(await dispatchExtendedConsoleRpc('schedule:update', { id: 'a', agent: 'ghost' }, ctx)).toMatchObject({ data: { code: 'schedule_agent_not_found' } });
      expect(await dispatchExtendedConsoleRpc('schedule:update', { id: 'hb', agent: 'news' }, ctx)).toMatchObject({ data: { code: 'schedule_agent_heartbeat' } });
      expect(await dispatchExtendedConsoleRpc('schedule:update', { id: 'missing', label: 'x' }, ctx)).toEqual({ error: '任务不存在: missing' });

      // Existing target permission check
      expect(await dispatchExtendedConsoleRpc('schedule:update', { id: 'b', label: 'new' }, ctx)).toEqual({
        error: '没有向该账号投递的权限：需要 sandbox / bot-b 上的 endpoint.operate',
        data: { code: 'schedule_target_forbidden', status: 403 },
      });
      // New target permission check
      expect(await dispatchExtendedConsoleRpc('schedule:update', { id: 'a', context: { target: scene('bot-b') } }, ctx)).toEqual({
        error: '没有向该账号投递的权限：需要 sandbox / bot-b 上的 endpoint.operate',
        data: { code: 'schedule_target_forbidden', status: 403 },
      });
      expect(engine.updateJob).not.toHaveBeenCalled();

      // Successful update
      expect(await dispatchExtendedConsoleRpc('schedule:update', {
        id: 'a',
        cronExpression: '0 30 8 * * *',
        prompt: 'new prompt',
        label: 'Morning',
        agent: 'news',
        tools: ['weather'],
        context: { target: scene('bot-a') },
      }, ctx)).toMatchObject({
        data: {
          success: true,
          job: {
            id: 'a',
            cronExpression: '0 30 8 * * *',
            prompt: 'new prompt',
            label: 'Morning',
            agent: 'news',
            tools: ['weather'],
            notify: { channel: 'im', target: scene('bot-a') },
          },
        },
      });
      expect(await dispatchExtendedConsoleRpc('schedule:update', { id: 'a', agent: null }, ctx)).toMatchObject({
        data: { success: true, job: { id: 'a', agent: null } },
      });

      // Unsupported older engine
      expect(await dispatchExtendedConsoleRpc('schedule:update', { id: 'a', label: 'x' },
        makeCtx({ resolveScheduleEngine: () => ({ ...engine, updateJob: undefined }) }))).toMatchObject({ data: { code: 'unsupported' } });
    });

    it('schedule:run checks target permission, handles missing job and triggers immediate run', async () => {
      const scene = (endpointKey: string) => ({ channel: 'im', scene: { platform: 'sandbox', endpointKey, sceneId: 'g1', kind: 'group' } });
      const rows = [
        { id: 'a', action: { kind: 'agent', prompt: 'x' }, notify: { channel: 'im', target: scene('bot-a') } },
        { id: 'b', action: { kind: 'agent', prompt: 'x' }, notify: { channel: 'im', target: scene('bot-b') } },
        { id: 'quiet', action: { kind: 'agent', prompt: 'x' }, notify: { channel: 'silent' } },
      ];
      const engine = {
        listJobs: vi.fn().mockResolvedValue(rows),
        addJob: vi.fn(),
        removeJob: vi.fn(),
        pauseJob: vi.fn(),
        resumeJob: vi.fn(),
        runJob: vi.fn(async (id: string) => ({ ok: true, runId: `run-${id}` })),
      };
      const canOperateEndpoint = vi.fn((adapter: string, endpoint: string) => adapter === 'sandbox' && endpoint === 'bot-a');
      const ctx = makeCtx({ resolveScheduleEngine: () => engine, canOperateEndpoint });

      expect(await dispatchExtendedConsoleRpc('schedule:run', {}, ctx)).toEqual({ error: 'id is required' });
      expect(await dispatchExtendedConsoleRpc('schedule:run', { id: 'ghost' }, ctx)).toEqual({ error: '任务不存在: ghost' });
      expect(await dispatchExtendedConsoleRpc('schedule:run', { id: 'b' }, ctx)).toEqual({
        error: '没有向该账号投递的权限：需要 sandbox / bot-b 上的 endpoint.operate',
        data: { code: 'schedule_target_forbidden', status: 403 },
      });
      expect(engine.runJob).not.toHaveBeenCalled();

      expect(await dispatchExtendedConsoleRpc('schedule:run', { id: 'a' }, ctx)).toEqual({
        data: { success: true, id: 'a', runId: 'run-a' },
      });
      expect(await dispatchExtendedConsoleRpc('schedule:run', { id: 'quiet' }, ctx)).toEqual({
        data: { success: true, id: 'quiet', runId: 'run-quiet' },
      });
      expect(engine.runJob).toHaveBeenCalledTimes(2);

      // Unsupported older engine
      expect(await dispatchExtendedConsoleRpc('schedule:run', { id: 'a' },
        makeCtx({ resolveScheduleEngine: () => ({ ...engine, runJob: undefined }) }))).toMatchObject({ data: { code: 'unsupported' } });
    });

    it('schedule:run supports dryRun: true with permission checks and unsupported fallback', async () => {
      const scene = (endpointKey: string) => ({ channel: 'im', scene: { platform: 'sandbox', endpointKey, sceneId: 'g1', kind: 'group' } });
      const rows = [
        { id: 'a', action: { kind: 'agent', prompt: 'x' }, notify: { channel: 'im', target: scene('bot-a') } },
        { id: 'b', action: { kind: 'agent', prompt: 'x' }, notify: { channel: 'im', target: scene('bot-b') } },
        { id: 'fail-job', action: { kind: 'agent', prompt: 'x' }, notify: { channel: 'silent' } },
      ];
      const engine = {
        listJobs: vi.fn().mockResolvedValue(rows),
        addJob: vi.fn(),
        removeJob: vi.fn(),
        pauseJob: vi.fn(),
        resumeJob: vi.fn(),
        runJob: vi.fn(async (id: string) => ({ ok: true, runId: `run-${id}` })),
        dryRunJob: vi.fn(async (id: string) => (
          id === 'fail-job'
            ? { ok: false, dryRun: true as const, error: 'model failed' }
            : {
                ok: true,
                dryRun: true as const,
                text: `preview:${id}`,
                status: 'succeeded',
                toolCalls: ['weather'],
                unattendedApproval: 'reviewer',
                deliveryPreview: { channel: 'im', target: 'sandbox:bot-a:group:g1', wouldSend: false as const },
              }
        )),
      };
      const canOperateEndpoint = vi.fn((adapter: string, endpoint: string) => adapter === 'sandbox' && endpoint === 'bot-a');
      const ctx = makeCtx({ resolveScheduleEngine: () => engine, canOperateEndpoint });

      // Unsupported older engine
      expect(await dispatchExtendedConsoleRpc('schedule:run', { id: 'a', dryRun: true },
        makeCtx({ resolveScheduleEngine: () => ({ ...engine, dryRunJob: undefined }) }))).toEqual({
        error: '当前 Host 暂不支持定时任务试运行预览',
        data: { code: 'unsupported' },
      });

      // Missing job & permission check
      expect(await dispatchExtendedConsoleRpc('schedule:run', { id: 'ghost', dryRun: true }, ctx)).toEqual({ error: '任务不存在: ghost' });
      expect(await dispatchExtendedConsoleRpc('schedule:run', { id: 'b', dryRun: true }, ctx)).toEqual({
        error: '没有向该账号投递的权限：需要 sandbox / bot-b 上的 endpoint.operate',
        data: { code: 'schedule_target_forbidden', status: 403 },
      });
      expect(engine.dryRunJob).not.toHaveBeenCalled();

      // Successful dry-run preview
      const res = await dispatchExtendedConsoleRpc('schedule:run', { id: 'a', dryRun: true }, ctx) as {
        data: Record<string, unknown>;
      };
      expect(res.data).toMatchObject({
        success: true,
        id: 'a',
        dryRun: true,
        text: 'preview:a',
        toolCalls: ['weather'],
        resolvedTools: ['weather'],
        unattendedApproval: 'reviewer',
        deliveryPreview: { channel: 'im', target: 'sandbox:bot-a:group:g1', wouldSend: false },
        status: 'succeeded',
      });
      expect(typeof res.data.durationMs).toBe('number');
      expect(engine.runJob).not.toHaveBeenCalled();

      // Failed dry-run returns error
      expect(await dispatchExtendedConsoleRpc('schedule:run', { id: 'fail-job', dryRun: true }, ctx)).toEqual({
        error: 'model failed',
      });
    });

    it('supports zero-LLM action kinds (template, tool, webhook) in list, add, update, and run', async () => {
      const rows = [
        { id: 't1', schedule: { cron: '0 0 9 * * *' }, action: { kind: 'template', template: '早安 {{date}} <card>Hi</card>' }, notify: { channel: 'silent' } },
        { id: 'tl1', schedule: { cron: '0 0 10 * * *' }, action: { kind: 'tool', tool: 'weather', args: { city: 'Beijing' } }, notify: { channel: 'silent' } },
        { id: 'wh1', schedule: { cron: '0 0 11 * * *' }, action: { kind: 'webhook', url: 'https://example.com/hook', method: 'POST', headers: { 'X-Key': '1' }, body: '{"ok":true}' }, notify: { channel: 'silent' } },
      ];
      const engine = {
        listJobs: vi.fn().mockResolvedValue(rows),
        addJob: vi.fn(async (job: unknown) => job),
        removeJob: vi.fn(),
        pauseJob: vi.fn(),
        resumeJob: vi.fn(),
        updateJob: vi.fn(async (id: string, patch: Record<string, unknown>) => ({ id, ...patch })),
        runJob: vi.fn(async (id: string) => ({ ok: true, runId: `run-${id}` })),
      };
      const ctx = makeCtx({ scheduleHost: { list: () => [] }, resolveScheduleEngine: () => engine });

      // schedule:list exposes actionKind and kind-specific fields
      const listed = await dispatchExtendedConsoleRpc('schedule:list', {}, ctx) as {
        data: { persistent: Record<string, unknown>[] };
      };
      expect(listed.data.persistent[0]).toMatchObject({ id: 't1', actionKind: 'template', template: '早安 {{date}} <card>Hi</card>' });
      expect(listed.data.persistent[1]).toMatchObject({ id: 'tl1', actionKind: 'tool', tool: 'weather', toolArgs: { city: 'Beijing' } });
      expect(listed.data.persistent[2]).toMatchObject({
        id: 'wh1',
        actionKind: 'webhook',
        webhook: { url: 'https://example.com/hook', method: 'POST', headers: { 'X-Key': '***' }, body: '{"ok":true}' },
      });

      // schedule:add validation & creation for each deterministic kind
      expect(await dispatchExtendedConsoleRpc('schedule:add', { cronExpression: '0 0 9 * * *', actionKind: 'template' }, ctx)).toEqual({ error: 'template is required' });
      expect(await dispatchExtendedConsoleRpc('schedule:add', { cronExpression: '0 0 9 * * *', actionKind: 'tool' }, ctx)).toEqual({ error: 'tool is required' });
      expect(await dispatchExtendedConsoleRpc('schedule:add', { cronExpression: '0 0 9 * * *', actionKind: 'webhook', webhook: { url: 'ftp://bad.example' } }, ctx))
        .toMatchObject({ error: expect.stringContaining('http://') });

      await dispatchExtendedConsoleRpc('schedule:add', { cronExpression: '0 0 9 * * *', actionKind: 'template', template: 'Hi {{date}}' }, ctx);
      expect(engine.addJob.mock.calls[0]![0]).toMatchObject({ action: { kind: 'template', template: 'Hi {{date}}' } });

      await dispatchExtendedConsoleRpc('schedule:add', { cronExpression: '0 0 9 * * *', actionKind: 'tool', tool: 'weather', toolArgs: { city: 'Shanghai' } }, ctx);
      expect(engine.addJob.mock.calls[1]![0]).toMatchObject({ action: { kind: 'tool', tool: 'weather', args: { city: 'Shanghai' } } });

      await dispatchExtendedConsoleRpc('schedule:add', { cronExpression: '0 0 9 * * *', actionKind: 'webhook', webhook: { url: 'https://example.com/ping', method: 'get' } }, ctx);
      expect(engine.addJob.mock.calls[2]![0]).toMatchObject({ action: { kind: 'webhook', url: 'https://example.com/ping', method: 'GET' } });

      // schedule:update works for deterministic kinds and rejects missing required field when switching kind
      expect(await dispatchExtendedConsoleRpc('schedule:update', { id: 't1', actionKind: 'tool' }, ctx)).toEqual({ error: 'tool is required' });
      expect(await dispatchExtendedConsoleRpc('schedule:update', { id: 't1', template: 'Updated {{label}}' }, ctx))
        .toMatchObject({ data: { success: true, job: { id: 't1', template: 'Updated {{label}}' } } });
      expect(await dispatchExtendedConsoleRpc('schedule:update', { id: 'tl1', actionKind: 'webhook', webhook: { url: 'https://example.com/v2', method: 'PUT' } }, ctx))
        .toMatchObject({ data: { success: true, job: { id: 'tl1', actionKind: 'webhook', webhook: { url: 'https://example.com/v2', method: 'PUT' } } } });

      // schedule:run works for all deterministic kinds
      for (const id of ['t1', 'tl1', 'wh1']) {
        expect(await dispatchExtendedConsoleRpc('schedule:run', { id }, ctx)).toEqual({ data: { success: true, id, runId: `run-${id}` } });
      }
    });

    it('supports scheduleKind (solar, workday, freeDay, holiday, lunar) in list, add, and update', async () => {
      const rows = [
        { id: 's-default', schedule: { cron: '0 0 9 * * *' }, action: { kind: 'agent', prompt: 'a' }, notify: { channel: 'silent' } },
        { id: 's-workday', schedule: { kind: 'workday', cron: '0 0 8 * * *' }, action: { kind: 'agent', prompt: 'b' }, notify: { channel: 'silent' } },
        { id: 's-freeday', schedule: { kind: 'freeDay', cron: '0 30 9 * * *' }, action: { kind: 'agent', prompt: 'c' }, notify: { channel: 'silent' } },
        { id: 's-holiday', schedule: { kind: 'holiday', cron: '0 0 10 * * *' }, action: { kind: 'agent', prompt: 'd' }, notify: { channel: 'silent' } },
        { id: 's-lunar', schedule: { kind: 'lunar', cron: '0 0 9 15 8 *' }, action: { kind: 'agent', prompt: 'e' }, notify: { channel: 'silent' } },
      ];
      const engine = {
        listJobs: vi.fn().mockResolvedValue(rows),
        addJob: vi.fn(async (job: unknown) => job),
        removeJob: vi.fn(),
        pauseJob: vi.fn(),
        resumeJob: vi.fn(),
        updateJob: vi.fn(async (id: string, patch: Record<string, unknown>) => ({ id, ...patch })),
      };
      const ctx = makeCtx({ scheduleHost: { list: () => [] }, resolveScheduleEngine: () => engine });

      // schedule:list exposes scheduleKind (defaulting missing kind to 'solar')
      const listed = await dispatchExtendedConsoleRpc('schedule:list', {}, ctx) as {
        data: { persistent: Record<string, unknown>[] };
      };
      expect(listed.data.persistent.map(item => [item.id, item.scheduleKind])).toEqual([
        ['s-default', 'solar'],
        ['s-workday', 'workday'],
        ['s-freeday', 'freeDay'],
        ['s-holiday', 'holiday'],
        ['s-lunar', 'lunar'],
      ]);

      // schedule:add accepts workday/freeDay (case-insensitive)/holiday/lunar and normalizes calendar crons
      expect(await dispatchExtendedConsoleRpc('schedule:add', {
        cronExpression: '30 8 * * 1-5',
        scheduleKind: 'workday',
        prompt: 'workday brief',
      }, ctx)).toMatchObject({ data: { success: true } });
      expect(engine.addJob.mock.calls[0]![0]).toMatchObject({
        schedule: { kind: 'workday', cron: '0 30 8 * * *' },
      });

      expect(await dispatchExtendedConsoleRpc('schedule:add', {
        cronExpression: '0 15 10 * * 0,6',
        scheduleKind: 'freeday',
        prompt: 'rest day',
      }, ctx)).toMatchObject({ data: { success: true } });
      expect(engine.addJob.mock.calls[1]![0]).toMatchObject({
        schedule: { kind: 'freeDay', cron: '0 15 10 * * *' },
      });

      expect(await dispatchExtendedConsoleRpc('schedule:add', {
        cronExpression: '0 0 9 1 1 *',
        scheduleKind: 'holiday',
        prompt: 'holiday greeting',
      }, ctx)).toMatchObject({ data: { success: true } });
      expect(engine.addJob.mock.calls[2]![0]).toMatchObject({
        schedule: { kind: 'holiday', cron: '0 0 9 * * *' },
      });

      expect(await dispatchExtendedConsoleRpc('schedule:add', {
        cronExpression: '0 0 9 15 8 *',
        scheduleKind: 'lunar',
        prompt: 'mid-autumn',
      }, ctx)).toMatchObject({ data: { success: true } });
      expect(engine.addJob.mock.calls[3]![0]).toMatchObject({
        schedule: { kind: 'lunar', cron: '0 0 9 15 8 *' },
      });

      // Reject invalid scheduleKind in add & update
      expect(await dispatchExtendedConsoleRpc('schedule:add', {
        cronExpression: '0 0 9 * * *',
        scheduleKind: 'every',
        prompt: 'bad',
      }, ctx)).toMatchObject({ error: expect.stringContaining('scheduleKind') });
      expect(await dispatchExtendedConsoleRpc('schedule:update', {
        id: 's-default',
        scheduleKind: 'unknown',
      }, ctx)).toMatchObject({ error: expect.stringContaining('scheduleKind') });

      // schedule:update allows switching scheduleKind alone (without cronExpression)
      expect(await dispatchExtendedConsoleRpc('schedule:update', {
        id: 's-default',
        scheduleKind: 'workday',
      }, ctx)).toMatchObject({
        data: { success: true, job: { id: 's-default', scheduleKind: 'workday' } },
      });

      // schedule:update normalizes cronExpression when both scheduleKind and cronExpression are provided
      expect(await dispatchExtendedConsoleRpc('schedule:update', {
        id: 's-default',
        scheduleKind: 'workday',
        cronExpression: '0 9 * * 1-5',
      }, ctx)).toMatchObject({
        data: { success: true, job: { id: 's-default', scheduleKind: 'workday', cronExpression: '0 0 9 * * *' } },
      });

      expect(await dispatchExtendedConsoleRpc('schedule:update', {
        id: 's-workday',
        scheduleKind: 'solar',
        cronExpression: '0 0 8 * * 1-5',
      }, ctx)).toMatchObject({
        data: { success: true, job: { id: 's-workday', scheduleKind: 'solar', cronExpression: '0 0 8 * * 1-5' } },
      });
    });

    it('redacts sensitive webhook headers case-insensitively in schedule:list while preserving benign headers', async () => {
      const engine = {
        listJobs: vi.fn().mockResolvedValue([
          {
            id: 'wh-redact',
            schedule: { cron: '0 0 12 * * *' },
            action: {
              kind: 'webhook',
              url: 'https://example.com/hook',
              method: 'POST',
              headers: {
                Authorization: 'Bearer secret-jwt',
                'proxy-authorization': 'Basic abc',
                Cookie: 'sid=123',
                'Set-Cookie': 'sid=456',
                'X-Api-Key': 'key-1',
                'API-KEY': 'key-2',
                'x-auth-token': 'tok-1',
                'X-Custom-Token': 'tok-2',
                'X-Webhook-Secret': 'sec-1',
                'X-User-Password': 'pwd-1',
                'Content-Type': 'application/json',
                'X-Source': 'zhin',
              },
            },
            notify: { channel: 'silent' },
          },
        ]),
      };
      const ctx = makeCtx({ scheduleHost: { list: () => [] }, resolveScheduleEngine: () => engine as never });
      const listed = await dispatchExtendedConsoleRpc('schedule:list', {}, ctx) as {
        data: { persistent: Array<{ webhook?: { headers?: Record<string, string> } }> };
      };
      expect(listed.data.persistent[0]?.webhook?.headers).toEqual({
        Authorization: '***',
        'proxy-authorization': '***',
        Cookie: '***',
        'Set-Cookie': '***',
        'X-Api-Key': '***',
        'API-KEY': '***',
        'x-auth-token': '***',
        'X-Custom-Token': '***',
        'X-Webhook-Secret': '***',
        'X-User-Password': '***',
        'Content-Type': 'application/json',
        'X-Source': 'zhin',
      });
    });

    it('keeps stored secrets when schedule:update sends redacted webhook headers back unchanged', async () => {
      const rows = [
        {
          id: 'wh-edit',
          schedule: { cron: '0 0 12 * * *' },
          action: {
            kind: 'webhook',
            url: 'https://example.com/hook',
            method: 'POST',
            headers: { Authorization: 'Bearer secret-jwt', 'x-api-key': 'key-1', 'X-Source': 'zhin' },
          },
          notify: { channel: 'silent' },
        },
        { id: 'tpl', schedule: { cron: '0 0 9 * * *' }, action: { kind: 'template', template: 'hi' }, notify: { channel: 'silent' } },
      ];
      const engine = {
        listJobs: vi.fn().mockResolvedValue(rows),
        updateJob: vi.fn(async (id: string, patch: Record<string, unknown>) => ({ id, ...patch })),
      };
      const ctx = makeCtx({ scheduleHost: { list: () => [] }, resolveScheduleEngine: () => engine as never });
      const listed = await dispatchExtendedConsoleRpc('schedule:list', {}, ctx) as {
        data: { persistent: Array<{ webhook?: { url: string; method?: string; headers?: Record<string, string> } }> };
      };
      const shown = listed.data.persistent[0]!.webhook!;
      expect(shown.headers).toEqual({ Authorization: '***', 'x-api-key': '***', 'X-Source': 'zhin' });

      // The edit form sends every header back; only the URL and a benign header changed.
      await dispatchExtendedConsoleRpc('schedule:update', {
        id: 'wh-edit',
        webhook: { ...shown, url: 'https://example.com/v2', headers: { ...shown.headers, 'X-Source': 'console', 'X-API-KEY': '***' } },
      }, ctx);
      // `X-API-KEY` differs from the stored `x-api-key` only in case: it keeps the stored value too.
      expect(engine.updateJob).toHaveBeenLastCalledWith('wh-edit', {
        webhook: {
          url: 'https://example.com/v2',
          method: 'POST',
          headers: { Authorization: 'Bearer secret-jwt', 'x-api-key': 'key-1', 'X-Source': 'console', 'X-API-KEY': 'key-1' },
        },
      });

      // A new secret value replaces the stored one; a benign header may literally be `***`.
      await dispatchExtendedConsoleRpc('schedule:update', {
        id: 'wh-edit',
        webhook: { url: 'https://example.com/hook', headers: { Authorization: 'Bearer new', 'X-Source': '***' } },
      }, ctx);
      expect(engine.updateJob).toHaveBeenLastCalledWith('wh-edit', {
        webhook: { url: 'https://example.com/hook', headers: { Authorization: 'Bearer new', 'X-Source': '***' } },
      });

      // A placeholder with nothing stored to keep is refused instead of saving `***` as the secret.
      engine.updateJob.mockClear();
      expect(await dispatchExtendedConsoleRpc('schedule:update', {
        id: 'wh-edit',
        webhook: { url: 'https://example.com/hook', headers: { 'X-Webhook-Secret': '***' } },
      }, ctx)).toMatchObject({ error: expect.stringContaining('X-Webhook-Secret') });
      expect(await dispatchExtendedConsoleRpc('schedule:update', {
        id: 'tpl',
        actionKind: 'webhook',
        webhook: { url: 'https://example.com/hook', headers: { Authorization: '***' } },
      }, ctx)).toMatchObject({ error: expect.stringContaining('Authorization') });
      // Moving the URL to another origin does not carry the stored secret along.
      expect(await dispatchExtendedConsoleRpc('schedule:update', {
        id: 'wh-edit',
        webhook: { url: 'https://attacker.example/hook', headers: { Authorization: '***' } },
      }, ctx)).toMatchObject({ error: expect.stringContaining('别的站点') });
      expect(engine.updateJob).not.toHaveBeenCalled();
    });

    it('refuses a redacted placeholder as a sensitive header value in schedule:add', async () => {
      const engine = { listJobs: vi.fn().mockResolvedValue([]), addJob: vi.fn(async (job: unknown) => job) };
      const ctx = makeCtx({ scheduleHost: { list: () => [] }, resolveScheduleEngine: () => engine as never });
      expect(await dispatchExtendedConsoleRpc('schedule:add', {
        cronExpression: '0 0 9 * * *',
        actionKind: 'webhook',
        webhook: { url: 'https://example.com/hook', headers: { 'X-Api-Key': '***' } },
      }, ctx)).toMatchObject({ error: expect.stringContaining('X-Api-Key') });
      expect(engine.addJob).not.toHaveBeenCalled();
    });

    it('normalizes canonical, Console, flat and string IM delivery targets and rejects incomplete ones', () => {
      const canonical = {
        channel: 'im',
        scene: {
          platform: 'qq',
          endpointKey: 'bot1',
          sceneId: 'ch1',
          kind: 'channel',
          senderId: 'user1',
          parent: { kind: 'guild' as const, sceneId: 'guild1' },
        },
        threadId: 'thread-1',
        quoteId: 'quote-1',
      };
      expect(normalizeImDeliveryTarget(canonical)).toEqual({ target: canonical });

      // Real Console payload: missing channel, scene.sceneType instead of kind, plus redundant flat keys
      const consoleTarget = {
        platform: 'icqq',
        botId: '8596238',
        endpointId: '8596238',
        sceneType: 'group',
        sceneId: '742600824',
        scene: {
          platform: 'icqq',
          endpointKey: '8596238',
          sceneType: 'group',
          sceneId: '742600824',
        },
      };
      expect(normalizeImDeliveryTarget(consoleTarget)).toEqual({
        target: {
          channel: 'im',
          scene: {
            platform: 'icqq',
            endpointKey: '8596238',
            sceneId: '742600824',
            kind: 'group',
          },
        },
      });

      // Top-level flat payload without nested scene (botId / endpointId + sceneType + optional fields)
      expect(normalizeImDeliveryTarget({
        platform: 'icqq',
        botId: '8596238',
        sceneType: 'private',
        sceneId: '10001',
        threadId: 't-2',
        quoteId: 'q-2',
      })).toEqual({
        target: {
          channel: 'im',
          scene: {
            platform: 'icqq',
            endpointKey: '8596238',
            sceneId: '10001',
            kind: 'private',
          },
          threadId: 't-2',
          quoteId: 'q-2',
        },
      });
      expect(normalizeImDeliveryTarget({
        platform: 'sandbox',
        endpointId: 'bot-a',
        kind: 'group',
        sceneId: 'g1',
      })).toEqual({
        target: {
          channel: 'im',
          scene: {
            platform: 'sandbox',
            endpointKey: 'bot-a',
            sceneId: 'g1',
            kind: 'group',
          },
        },
      });

      // Colon-delimited spec string (sceneId may itself contain ':')
      expect(normalizeImDeliveryTarget('qq:bot1:channel:guild:sub')).toEqual({
        target: {
          channel: 'im',
          scene: {
            platform: 'qq',
            endpointKey: 'bot1',
            sceneId: 'guild:sub',
            kind: 'channel',
          },
        },
      });

      // Incomplete or invalid payloads
      expect(normalizeImDeliveryTarget({ channel: 'im' })).toMatchObject({
        error: expect.stringContaining('scene.endpointKey'),
      });
      expect(normalizeImDeliveryTarget({
        platform: 'icqq',
        sceneType: 'group',
        sceneId: '742600824',
      })).toMatchObject({
        error: expect.stringContaining('scene.endpointKey'),
      });
      expect(normalizeImDeliveryTarget({
        platform: 'icqq',
        botId: '8596238',
        sceneType: 'group',
        sceneId: '',
      })).toMatchObject({
        error: expect.stringContaining('scene.sceneId'),
      });
      expect(normalizeImDeliveryTarget({ channel: 'webhook', scene: { platform: 'icqq', endpointKey: '1', sceneId: '2', kind: 'group' } })).toMatchObject({
        error: expect.stringContaining('channel'),
      });
      expect(normalizeImDeliveryTarget('sandbox:bot-a')).toMatchObject({
        error: expect.stringContaining('endpointKey'),
      });

      // Unsupported scene.kind (both string spec and object shapes)
      for (const badKind of ['guild', 'room', 'dm', 'GROUP']) {
        expect(normalizeImDeliveryTarget(`qq:bot1:${badKind}:ch1`)).toMatchObject({
          error: expect.stringContaining('scene.kind'),
        });
        expect(normalizeImDeliveryTarget({
          channel: 'im',
          scene: { platform: 'qq', endpointKey: 'bot1', sceneId: 'ch1', kind: badKind },
        })).toMatchObject({
          error: expect.stringContaining('scene.kind'),
        });
        expect(normalizeImDeliveryTarget({
          platform: 'icqq',
          botId: '8596238',
          sceneType: badKind,
          sceneId: '742600824',
        })).toMatchObject({
          error: expect.stringContaining('scene.kind'),
        });
      }
      expect(normalizeImDeliveryTarget({
        platform: 'icqq',
        botId: '8596238',
        kind: 123,
        sceneId: '742600824',
      })).toMatchObject({
        error: expect.stringContaining('scene.kind'),
      });

      // Valid optional/null parent and legacy channel -> guild normalization
      expect(normalizeImDeliveryTarget({
        channel: 'im',
        scene: {
          platform: 'qq',
          endpointKey: 'bot1',
          sceneId: 'ch1',
          kind: 'channel',
          parent: null,
        },
      })).toEqual({
        target: {
          channel: 'im',
          scene: {
            platform: 'qq',
            endpointKey: 'bot1',
            sceneId: 'ch1',
            kind: 'channel',
          },
        },
      });
      expect(normalizeImDeliveryTarget({
        platform: 'qq',
        endpointKey: 'bot1',
        sceneId: 'ch1',
        kind: 'channel',
        parent: { type: 'channel', id: 'guild-2' },
      })).toEqual({
        target: {
          channel: 'im',
          scene: {
            platform: 'qq',
            endpointKey: 'bot1',
            sceneId: 'ch1',
            kind: 'channel',
            parent: { kind: 'guild', sceneId: 'guild-2' },
          },
        },
      });

      // Invalid parent objects (both top-level and nested inside scene) must be rejected explicitly
      const invalidParents: unknown[] = [
        'guild-1',
        123,
        ['guild', 'g1'],
        {},
        { sceneId: 'g1' },
        { kind: 'private', sceneId: 'u1' },
        { kind: 'room', sceneId: 'r1' },
        { kind: 123, sceneId: 'g1' },
        { kind: 'guild' },
        { kind: 'guild', sceneId: '' },
        { type: 'channel', id: '   ' },
      ];
      for (const badParent of invalidParents) {
        expect(normalizeImDeliveryTarget({
          channel: 'im',
          scene: {
            platform: 'qq',
            endpointKey: 'bot1',
            sceneId: 'ch1',
            kind: 'channel',
            parent: badParent,
          },
        })).toMatchObject({
          error: expect.stringContaining('scene.parent'),
        });
        expect(normalizeImDeliveryTarget({
          platform: 'qq',
          endpointKey: 'bot1',
          sceneId: 'ch1',
          kind: 'channel',
          parent: badParent,
        })).toMatchObject({
          error: expect.stringContaining('scene.parent'),
        });
      }
      expect(normalizeImDeliveryTarget({
        channel: 'im',
        scene: {
          platform: 'qq',
          endpointKey: 'bot1',
          sceneId: 'ch1',
          kind: 'channel',
          parent: { kind: 'guild', sceneId: 'g1' },
        },
        parent: { kind: 'private', sceneId: 'u1' },
      })).toMatchObject({
        error: expect.stringContaining('scene.parent'),
      });
    });

    it('normalizes real Console context.target in schedule:add and schedule:update and enforces endpoint.operate', async () => {
      const consoleTarget = {
        platform: 'icqq',
        botId: '8596238',
        endpointId: '8596238',
        sceneType: 'group',
        sceneId: '742600824',
        scene: {
          platform: 'icqq',
          endpointKey: '8596238',
          sceneType: 'group',
          sceneId: '742600824',
        },
      };
      const expectedCanonicalTarget = {
        channel: 'im',
        scene: {
          platform: 'icqq',
          endpointKey: '8596238',
          sceneId: '742600824',
          kind: 'group',
        },
      };
      const flatAllowedTarget = {
        platform: 'icqq',
        botId: '8596238',
        sceneType: 'group',
        sceneId: '742600824',
      };
      const flatForbiddenTarget = {
        platform: 'icqq',
        endpointId: '9999999',
        sceneType: 'group',
        sceneId: '742600824',
      };

      const rows = [
        {
          id: 'job-1',
          schedule: { cron: '0 0 9 * * *' },
          action: { kind: 'agent', prompt: 'old' },
          notify: { channel: 'im', target: expectedCanonicalTarget },
        },
        {
          id: 'legacy-forbidden',
          schedule: { cron: '0 0 9 * * *' },
          action: { kind: 'agent', prompt: 'old' },
          notify: { channel: 'im', target: flatForbiddenTarget },
        },
      ];
      const engine = {
        listJobs: vi.fn().mockResolvedValue(rows),
        addJob: vi.fn(async (job: unknown) => job),
        removeJob: vi.fn(),
        pauseJob: vi.fn(),
        resumeJob: vi.fn(),
        updateJob: vi.fn(async (id: string, patch: Record<string, unknown>) => ({ id, ...patch })),
      };
      const canOperateEndpoint = vi.fn((adapter: string, endpoint: string) => adapter === 'icqq' && endpoint === '8596238');
      const ctx = makeCtx({ resolveScheduleEngine: () => engine, canOperateEndpoint });

      // schedule:add with real Console target
      const added = await dispatchExtendedConsoleRpc('schedule:add', {
        cronExpression: '0 0 9 * * *',
        prompt: '早报',
        context: { target: consoleTarget },
      }, ctx);
      expect(added).toMatchObject({
        data: {
          success: true,
          job: {
            notify: { channel: 'im', target: expectedCanonicalTarget },
          },
        },
      });
      expect(canOperateEndpoint).toHaveBeenCalledWith('icqq', '8596238');

      // schedule:update with real Console target
      const updated = await dispatchExtendedConsoleRpc('schedule:update', {
        id: 'job-1',
        cronExpression: '0 30 9 * * *',
        prompt: '早报',
        context: { target: consoleTarget },
      }, ctx);
      expect(updated).toMatchObject({
        data: {
          success: true,
          job: {
            id: 'job-1',
            notify: { channel: 'im', target: expectedCanonicalTarget },
          },
        },
      });
      expect(engine.updateJob).toHaveBeenLastCalledWith('job-1', expect.objectContaining({
        notify: { channel: 'im', target: expectedCanonicalTarget },
      }));

      // schedule:add & schedule:update with flat Console target (allowed vs forbidden)
      expect(await dispatchExtendedConsoleRpc('schedule:add', {
        cronExpression: '0 0 9 * * *',
        prompt: '早报',
        context: { target: flatAllowedTarget },
      }, ctx)).toMatchObject({
        data: {
          success: true,
          job: { notify: { channel: 'im', target: expectedCanonicalTarget } },
        },
      });
      expect(await dispatchExtendedConsoleRpc('schedule:add', {
        cronExpression: '0 0 9 * * *',
        prompt: '早报',
        context: { target: flatForbiddenTarget },
      }, ctx)).toEqual({
        error: '没有向该账号投递的权限：需要 icqq / 9999999 上的 endpoint.operate',
        data: { code: 'schedule_target_forbidden', status: 403 },
      });
      expect(await dispatchExtendedConsoleRpc('schedule:update', {
        id: 'job-1',
        context: { target: flatForbiddenTarget },
      }, ctx)).toEqual({
        error: '没有向该账号投递的权限：需要 icqq / 9999999 上的 endpoint.operate',
        data: { code: 'schedule_target_forbidden', status: 403 },
      });
      expect(await dispatchExtendedConsoleRpc('schedule:update', {
        id: 'legacy-forbidden',
        label: 'rename',
      }, ctx)).toEqual({
        error: '没有向该账号投递的权限：需要 icqq / 9999999 上的 endpoint.operate',
        data: { code: 'schedule_target_forbidden', status: 403 },
      });

      // Incomplete target is rejected before mutating
      expect(await dispatchExtendedConsoleRpc('schedule:update', {
        id: 'job-1',
        context: { target: { platform: 'icqq', sceneType: 'group', sceneId: '742600824' } },
      }, ctx)).toMatchObject({
        error: expect.stringContaining('scene.endpointKey'),
      });
      // Unsupported kind and invalid nested/flat parent are rejected in schedule:add and schedule:update
      expect(await dispatchExtendedConsoleRpc('schedule:add', {
        cronExpression: '0 0 9 * * *',
        prompt: '早报',
        context: { target: 'icqq:8596238:room:742600824' },
      }, ctx)).toMatchObject({
        error: expect.stringContaining('scene.kind'),
      });
      expect(await dispatchExtendedConsoleRpc('schedule:update', {
        id: 'job-1',
        context: { target: { platform: 'icqq', botId: '8596238', kind: 'guild', sceneId: '742600824' } },
      }, ctx)).toMatchObject({
        error: expect.stringContaining('scene.kind'),
      });
      expect(await dispatchExtendedConsoleRpc('schedule:add', {
        cronExpression: '0 0 9 * * *',
        prompt: '早报',
        context: {
          target: {
            channel: 'im',
            scene: {
              platform: 'icqq',
              endpointKey: '8596238',
              sceneId: '742600824',
              kind: 'channel',
              parent: { kind: 'private', sceneId: '10001' },
            },
          },
        },
      }, ctx)).toMatchObject({
        error: expect.stringContaining('scene.parent'),
      });
      expect(await dispatchExtendedConsoleRpc('schedule:update', {
        id: 'job-1',
        context: {
          target: {
            platform: 'icqq',
            endpointKey: '8596238',
            sceneId: '742600824',
            kind: 'channel',
            parent: { kind: 'guild' },
          },
        },
      }, ctx)).toMatchObject({
        error: expect.stringContaining('scene.parent'),
      });
      expect(engine.addJob).toHaveBeenCalledTimes(2);
      expect(engine.updateJob).toHaveBeenCalledTimes(1);
    });

    it('schedule write ops report 未接线 without a schedule engine', async () => {
      for (const type of ['schedule:add', 'schedule:update', 'schedule:run', 'schedule:set-agent', 'schedule:remove', 'schedule:pause', 'schedule:resume']) {
        const full = await dispatchExtendedConsoleRpc(type, {}, makeCtx());
        expect(full).toHaveProperty('error');
        expect((full as { error: string }).error).toContain('未接线');
      }
    });
  });

  describe('endpoint inbox reads', () => {
    const requestRows = [
      {
        id: 1,
        adapter: 'icqq',
        endpoint_id: '1234',
        platform_request_id: 'req-1',
        type: 'friend',
        scene_type: null,
        scene_id: '10001',
        sub_type: null,
        actor_id: '10001',
        actor_name: '张三',
        comment: '加个好友',
        created_at: 1000,
        resolved: 0,
        resolved_at: null,
      },
      {
        id: 2,
        adapter: 'icqq',
        endpoint_id: '1234',
        platform_request_id: 'req-2',
        type: 'group',
        scene_type: 'group',
        scene_id: '888',
        sub_type: 'invite',
        actor_id: '10002',
        actor_name: null,
        comment: null,
        created_at: 2000,
        resolved: 1,
        resolved_at: 3000,
      },
      {
        id: 3,
        adapter: 'qq',
        endpoint_id: 'bot-1',
        platform_request_id: 'req-3',
        type: 'friend',
        scene_type: null,
        scene_id: '42',
        sub_type: null,
        actor_id: '42',
        actor_name: '李四',
        comment: null,
        created_at: 1500,
        resolved: 0,
        resolved_at: null,
      },
    ];

    it('degrades to empty arrays with inboxEnabled=false when tables are missing', async () => {
      const ctx = makeCtx(); // no databaseHost at all
      await expect(
        dispatchExtendedConsoleRpc(
          'inbox.requests',
          { adapter: 'icqq', endpointKey: '1234' },
          ctx,
        ),
      ).resolves.toEqual({ data: { requests: [], inboxEnabled: false } });

      const ctxThrow = makeCtx({
        databaseHost: makeInboxDb({ unified_inbox_notice: new Error('no such table') }),
      });
      await expect(
        dispatchExtendedConsoleRpc(
          'inbox.notices',
          { adapter: 'icqq', endpointKey: '1234' },
          ctxThrow,
        ),
      ).resolves.toEqual({ data: { notices: [], inboxEnabled: false } });
    });

    it('request.list returns only unresolved rows for the endpoint, oldest first', async () => {
      const ctx = makeCtx({
        databaseHost: makeInboxDb({ unified_inbox_request: requestRows }),
      });
      const result = await dispatchExtendedConsoleRpc(
        'request.list',
        { adapter: 'icqq', endpointKey: '1234' },
        ctx,
      );
      expect(result).toEqual({
        data: {
          inboxEnabled: true,
          source: 'inbox',
          requests: [
            {
              id: 1,
              platformRequestId: 'req-1',
              type: 'friend',
              subType: undefined,
              actor: { id: '10001', name: '张三' },
              comment: '加个好友',
              channel: { id: '10001', type: '' },
              timestamp: 1000,
              resolved: false,
              resolvedAt: undefined,
            },
          ],
        },
      });
    });

    it('request.list prefers management.listRequests when available', async () => {
      const listRequests = vi.fn().mockResolvedValue([
        {
          platform_request_id: 'live-1',
          type: 'friend',
          scene_id: '20002',
          actor_id: '20002',
          actor_name: '李四',
          comment: 'hi',
          created_at: 2000,
        },
      ]);
      const ctx = makeCtx({
        databaseHost: makeInboxDb({ unified_inbox_request: requestRows }),
        withEndpointManagement: async (_adapter, _endpointKey, run) => run({ listRequests }),
      });
      const result = await dispatchExtendedConsoleRpc(
        'request.list',
        { adapter: 'icqq', endpointKey: '1234' },
        ctx,
      );
      expect(listRequests).toHaveBeenCalled();
      expect(result).toEqual({
        data: {
          inboxEnabled: false,
          source: 'endpoint',
          requests: [
            expect.objectContaining({
              platformRequestId: 'live-1',
              type: 'friend',
              actor: {id: '20002', name: '李四'},
              comment: 'hi',
              timestamp: 2000,
              resolved: false,
            }),
          ],
        },
      });
    });

    it('inbox.notices can rebuild the durable unread projection', async () => {
      const noticeRows = [
        {
          id: 7,
          adapter: 'icqq',
          endpoint_id: '1234',
          platform_notice_id: 'notice-7',
          type: 'group.increase',
          scene_type: 'group',
          scene_id: '888',
          sub_type: null,
          actor_id: '10001',
          actor_name: '张三',
          target_id: '10002',
          target_name: '李四',
          payload: '{"welcome":true}',
          created_at: 7000,
          consumed: 0,
          consumed_at: null,
        },
        {
          id: 8,
          adapter: 'icqq',
          endpoint_id: '1234',
          platform_notice_id: 'notice-8',
          type: 'group.decrease',
          scene_type: 'group',
          scene_id: '888',
          sub_type: null,
          actor_id: null,
          actor_name: null,
          target_id: '10003',
          target_name: null,
          payload: '{}',
          created_at: 8000,
          consumed: 1,
          consumed_at: 8100,
        },
      ];
      const ctx = makeCtx({
        databaseHost: makeInboxDb({ unified_inbox_notice: noticeRows }),
      });

      const result = await dispatchExtendedConsoleRpc('inbox.notices', {
        adapter: 'icqq', endpointKey: '1234', unreadOnly: true,
      }, ctx);
      expect(result).toEqual({
        data: {
          inboxEnabled: true,
          notices: [expect.objectContaining({
            id: 7,
            noticeType: 'group.increase',
            channel: { id: '888', type: 'group' },
            payload: '{"welcome":true}',
            timestamp: 7000,
            consumed: false,
            consumedAt: undefined,
          })],
        },
      });
    });

    it('bounds inbox pagination and pushes the safe window into the database', async () => {
      const observed: { limit?: number; offset?: number } = {};
      const ctx = makeCtx({
        databaseHost: makePagedInboxDb([], observed),
      });

      await dispatchExtendedConsoleRpc('inbox.notices', {
        adapter: 'icqq', endpointKey: '1234', limit: -1, offset: Number.MAX_VALUE,
      }, ctx);
      expect(observed).toEqual({ limit: 1, offset: 10_000 });
    });

    it('login.list / login.submit round-trip via LoginAssist', async () => {
      const tasks = [
        {
          id: 'login-1',
          adapter: 'icqq',
          endpointKey: '10001',
          type: 'qrcode',
          payload: { message: 'scan' },
          createdAt: 1,
        },
      ];
      const submit = vi.fn().mockReturnValue(true);
      const ctx = makeCtx({
        loginAssist: {
          listPending: () => tasks,
          submit,
          cancel: vi.fn().mockReturnValue(true),
        },
      });
      await expect(dispatchExtendedConsoleRpc('login.list', {}, ctx)).resolves.toEqual({
        data: { tasks, count: 1 },
      });
      await expect(dispatchExtendedConsoleRpc(
        'login.submit',
        { taskId: 'login-1', value: 'ok' },
        ctx,
      )).resolves.toEqual({ data: { success: true } });
      expect(submit).toHaveBeenCalledWith('login-1', 'ok');
    });

    it('inbox.requests pages newest first with limit/offset', async () => {
      const ctx = makeCtx({
        databaseHost: makeInboxDb({ unified_inbox_request: requestRows }),
      });
      const result = await dispatchExtendedConsoleRpc(
        'inbox.requests',
        { adapter: 'icqq', endpointKey: '1234', limit: 1, offset: 1 },
        ctx,
      );
      const data = (result as { data: { requests: { id: number }[]; inboxEnabled: boolean } }).data;
      expect(data.inboxEnabled).toBe(true);
      expect(data.requests.map((r) => r.id)).toEqual([1]);
    });

    it('inbox.requests pushes sort/limit down to the model when supported', async () => {
      const orderByCalls: Array<{ field: string; direction?: string }> = [];
      const limitCalls: number[] = [];
      const rows = requestRows.filter((row) => row.adapter === 'icqq' && row.endpoint_id === '1234');
      const selection: Record<string, unknown> = {};
      selection.where = () => selection;
      selection.orderBy = (field: string, direction?: string) => {
        orderByCalls.push({ field, direction });
        return selection;
      };
      selection.limit = (count: number) => {
        limitCalls.push(count);
        return selection;
      };
      selection.then = (onfulfilled: (value: unknown) => unknown) =>
        Promise.resolve(rows).then(onfulfilled);
      const ctx = makeCtx({
        databaseHost: { models: { get: () => ({ select: () => selection }) } },
      });
      const result = await dispatchExtendedConsoleRpc(
        'inbox.requests',
        { adapter: 'icqq', endpointKey: '1234', limit: 5, offset: 3 },
        ctx,
      );
      // sort/limit 下推：created_at DESC，limit = offset + limit
      expect(orderByCalls).toEqual([{ field: 'created_at', direction: 'DESC' }]);
      expect(limitCalls).toEqual([8]);
      const data = (result as { data: { requests: unknown[]; inboxEnabled: boolean } }).data;
      expect(data.inboxEnabled).toBe(true);
    });

    it('restores recorded delivery direction and diagnostics without inventing evidence for older rows', async () => {
      const conversation = { endpoint: { adapter: 'icqq', id: 'exact-capability' }, kind: 'private', id: 'friend', threadId: 'thread-1' };
      const rendering = { forms: ['text'], fallbacks: ['interactive_text_policy'] };
      const base = { adapter: 'icqq', endpoint_id: 'bot', channel_id: 'friend', channel_type: 'private', sender_id: 'bot', content: 'button', created_at: 7000 };
      const result = await dispatchExtendedConsoleRpc('inbox.messages', { adapter: 'icqq', endpointKey: 'bot', channelId: 'friend', channelType: 'private' }, makeCtx({ databaseHost: makeInboxDb({ unified_inbox_message: [
        { ...base, id: 1, platform_message_id: 'actual-id', raw: JSON.stringify({ $console: 'zhin.message-observation/1', direction: 'outbound', conversation, rendering, segments: [{ type: 'text', data: { text: 'hello' } }] }) },
        { ...base, id: 2, raw: null },
        { ...base, id: 3, raw: '{malformed' },
      ] }) }));
      const rows = (result as { data: { messages: Record<string, unknown>[] } }).data.messages;
      expect(rows.find(row => row.id === 1)).toMatchObject({ platformMessageId: 'actual-id', direction: 'outbound', conversation, rendering, segments: [{ type: 'text', data: { text: 'hello' } }], timestamp: 7000 });
      for (const row of rows.filter(row => row.id !== 1)) {
        expect(row).not.toHaveProperty('direction');
        expect(row).not.toHaveProperty('rendering');
        expect(row).not.toHaveProperty('segments');
      }
    });

    it('inbox.messages carries each message\'s current reactions', async () => {
      const base = { adapter: 'icqq', endpoint_id: 'bot', channel_id: '888', channel_type: 'group', sender_id: 'u1', content: 'x', raw: null };
      const reaction = { adapter: 'icqq', endpoint_id: 'bot', channel_id: '888', channel_type: 'group', channel_parent_type: null, channel_parent_id: null };
      const result = await dispatchExtendedConsoleRpc('inbox.messages', { adapter: 'icqq', endpointKey: 'bot', channelId: '888', channelType: 'group' }, makeCtx({ databaseHost: makeInboxDb({
        unified_inbox_message: [
          { ...base, id: 1, platform_message_id: 'm1', created_at: 1000 },
          { ...base, id: 2, platform_message_id: 'm2', created_at: 2000 },
        ],
        unified_inbox_reaction: [
          { ...reaction, id: 1, platform_message_id: 'm1', actor_id: 'a', actor_name: 'Alice', reaction: '66', operation: 'added', created_at: 1100 },
          { ...reaction, id: 2, platform_message_id: 'm1', actor_id: 'b', reaction: '66', operation: 'added', created_at: 1200 },
          // the same person twice counts once
          { ...reaction, id: 3, platform_message_id: 'm1', actor_id: 'a', reaction: '66', operation: 'added', created_at: 1300 },
          { ...reaction, id: 4, platform_message_id: 'm1', actor_id: 'b', reaction: '76', operation: 'added', created_at: 1400 },
          { ...reaction, id: 5, platform_message_id: 'm1', actor_id: 'b', reaction: '76', operation: 'removed', created_at: 1500 },
          { ...reaction, id: 6, platform_message_id: 'other', actor_id: 'b', reaction: '66', operation: 'added', created_at: 1600 },
        ],
      }) }));
      const rows = (result as { data: { messages: Record<string, unknown>[] } }).data.messages;
      expect(rows.find(row => row.platformMessageId === 'm1')?.reactions).toEqual([
        { emoji: '66', count: 2, actors: [{ id: 'a', name: 'Alice' }, { id: 'b' }] },
      ]);
      expect(rows.find(row => row.platformMessageId === 'm2')).not.toHaveProperty('reactions');
    });

    it('drops a malformed stored conversation but keeps the recorded direction', async () => {
      const base = { adapter: 'icqq', endpoint_id: 'bot', channel_id: 'friend', channel_type: 'private', sender_id: 'bot', content: 'x', created_at: 8000 };
      const bad = [
        { endpoint: { id: 1, adapter: 'icqq' }, kind: 'private', id: 'friend' },
        { endpoint: { id: 'a', adapter: 'icqq' }, kind: 'private' },
        { endpoint: { id: 'a', adapter: 'icqq' }, kind: 'private', id: 'friend', parent: { kind: 'group' } },
        'not-an-object',
      ];
      const result = await dispatchExtendedConsoleRpc('inbox.messages', { adapter: 'icqq', endpointKey: 'bot', channelId: 'friend', channelType: 'private' }, makeCtx({ databaseHost: makeInboxDb({ unified_inbox_message: bad.map((conversation, index) => ({
        ...base, id: index + 1, raw: JSON.stringify({ $console: 'zhin.message-observation/1', direction: 'inbound', conversation }),
      })) }) }));
      const rows = (result as { data: { messages: Record<string, unknown>[] } }).data.messages;
      expect(rows).toHaveLength(bad.length);
      for (const row of rows) {
        expect(row).toMatchObject({ direction: 'inbound' });
        expect(row).not.toHaveProperty('conversation');
      }
    });

    it('inbox.messages filters by channel, parent and before cursors', async () => {
      const messageRows = [
        {
          id: 5,
          adapter: 'icqq',
          endpoint_id: '1234',
          platform_message_id: 'm5',
          channel_id: '888',
          channel_type: 'group',
          channel_name: '测试群',
          channel_parent_type: null,
          channel_parent_id: null,
          sender_id: '10001',
          sender_name: '张三',
          content: '[]',
          raw: null,
          created_at: 5000,
        },
        {
          id: 6,
          adapter: 'icqq',
          endpoint_id: '1234',
          platform_message_id: 'm6',
          channel_id: '888',
          channel_type: 'group',
          channel_name: null,
          channel_parent_type: 'guild',
          channel_parent_id: 'g-1',
          sender_id: '10002',
          sender_name: null,
          content: '[]',
          raw: null,
          created_at: 6000,
        },
      ];
      const ctx = makeCtx({
        databaseHost: makeInboxDb({ unified_inbox_message: messageRows }),
      });

      const missing = await dispatchExtendedConsoleRpc(
        'inbox.messages',
        { adapter: 'icqq', endpointKey: '1234' },
        ctx,
      );
      expect(missing).toEqual({
        error: 'adapter, endpointKey, channelId, and channelType are required',
      });

      const all = await dispatchExtendedConsoleRpc(
        'inbox.messages',
        { adapter: 'icqq', endpointKey: '1234', channelId: '888', channelType: 'group' },
        ctx,
      );
      const allData = (all as { data: { messages: { id: number }[] } }).data;
      expect(allData.messages.map((m) => m.id)).toEqual([6, 5]);

      const beforeCursor = await dispatchExtendedConsoleRpc(
        'inbox.messages',
        {
          adapter: 'icqq',
          endpointKey: '1234',
          channelId: '888',
          channelType: 'group',
          beforeId: 6,
        },
        ctx,
      );
      const cursorData = (beforeCursor as { data: { messages: { id: number }[] } }).data;
      expect(cursorData.messages.map((m) => m.id)).toEqual([5]);

      const byParent = await dispatchExtendedConsoleRpc(
        'inbox.messages',
        {
          adapter: 'icqq',
          endpointKey: '1234',
          channelId: '888',
          channelType: 'group',
          parent: { type: 'guild', id: 'g-1' },
        },
        ctx,
      );
      const parentData = (byParent as {
        data: { messages: { id: number; channel: { parent?: { type: string; id: string } } }[] };
      }).data;
      expect(parentData.messages.map((m) => m.id)).toEqual([6]);
      expect(parentData.messages[0]?.channel.parent).toEqual({ type: 'guild', id: 'g-1' });
    });

    it('inbox.messages enriches reply segments with senderName and summary from the conversation', async () => {
      const base = {
        adapter: 'icqq',
        endpoint_id: 'bot',
        channel_id: 'group-1',
        channel_type: 'group',
        channel_parent_type: null,
        channel_parent_id: null,
      };
      const rows = [
        {
          ...base,
          id: 1,
          platform_message_id: 'orig-1',
          sender_id: '10001',
          sender_name: 'Alice',
          content: 'Original message that scrolled off-page',
          raw: JSON.stringify({
            $console: 'zhin.message-observation/1',
            direction: 'inbound',
            segments: [{ type: 'text', data: { text: 'Original message that scrolled off-page' } }],
          }),
          created_at: 1000,
        },
        {
          ...base,
          id: 2,
          platform_message_id: 'reply-2',
          sender_id: '10002',
          sender_name: 'Bob',
          content: 'Replying to Alice',
          raw: JSON.stringify({
            $console: 'zhin.message-observation/1',
            direction: 'inbound',
            segments: [
              { type: 'reply', data: { message_id: 'orig-1' } },
              { type: 'text', data: { text: 'Replying to Alice' } },
            ],
          }),
          created_at: 2000,
        },
        {
          ...base,
          id: 3,
          platform_message_id: 'reply-3',
          sender_id: '10003',
          sender_name: 'Carol',
          content: 'Already has summary',
          raw: JSON.stringify({
            $console: 'zhin.message-observation/1',
            direction: 'inbound',
            segments: [
              { type: 'reply', data: { message_id: 'orig-1', senderName: 'Custom', summary: 'Preset summary' } },
              { type: 'text', data: { text: 'Already has summary' } },
            ],
          }),
          created_at: 3000,
        },
      ];

      // limit=2 excludes id=1 from the returned page, yet reply-2 still gets enriched by looking the message up.
      const res = await dispatchExtendedConsoleRpc(
        'inbox.messages',
        { adapter: 'icqq', endpointKey: 'bot', channelId: 'group-1', channelType: 'group', limit: 2 },
        makeCtx({ databaseHost: makeInboxDb({ unified_inbox_message: rows }) }),
      );
      const msgs = (res as { data: { messages: Array<{ id: number; segments?: Array<{ type: string; data: Record<string, unknown> }> }> } }).data.messages;
      expect(msgs.map((m) => m.id)).toEqual([3, 2]);
      expect(msgs.find((m) => m.id === 2)?.segments?.[0]).toEqual({
        type: 'reply',
        data: {
          message_id: 'orig-1',
          senderName: 'Alice',
          summary: 'Original message that scrolled off-page',
        },
      });
      // Existing senderName & summary are preserved unchanged.
      expect(msgs.find((m) => m.id === 3)?.segments?.[0]).toEqual({
        type: 'reply',
        data: {
          message_id: 'orig-1',
          senderName: 'Custom',
          summary: 'Preset summary',
        },
      });
    });

    it('inbox.recent returns routable cross-endpoint rows for Mobile Console', async () => {
      const messageRows = [
        {
          id: 7, adapter: 'telegram', endpoint_id: 'bot-a', platform_message_id: 'm7',
          channel_id: 'chat-a', channel_type: 'private', channel_name: 'Alice',
          channel_parent_type: null, channel_parent_id: null,
          sender_id: 'alice', sender_name: 'Alice', content: 'hello', raw: null, created_at: 7000,
        },
        {
          id: 8, adapter: 'discord', endpoint_id: 'bot-b', platform_message_id: 'm8',
          channel_id: 'channel-b', channel_type: 'channel', channel_name: 'general',
          channel_parent_type: 'guild', channel_parent_id: 'guild-b',
          sender_id: 'bob', sender_name: 'Bob', content: 'world', raw: null, created_at: 8000,
        },
      ];
      const requestRows = [{
        id: 9, adapter: 'icqq', endpoint_id: 'bot-c', platform_request_id: 'flag-9',
        type: 'friend', scene_type: 'private', scene_id: '10009', actor_id: '10009',
        actor_name: 'Carol', comment: '请求添加好友', created_at: 9000, resolved: 0,
      }, {
        id: 10, adapter: 'icqq', endpoint_id: 'bot-c', platform_request_id: 'flag-10',
        type: 'friend', scene_type: 'private', scene_id: '10010', actor_id: '10010',
        actor_name: 'Resolved', comment: null, created_at: 10000, resolved: 1,
      }];
      const result = await dispatchExtendedConsoleRpc(
        'inbox.recent', {limit: 10},
        makeCtx({databaseHost: makeInboxDb({
          unified_inbox_message: messageRows, unified_inbox_request: requestRows,
        })}),
      );
      expect(result).toEqual({data: {inboxEnabled: true, requests: [expect.objectContaining({
        id: 9, adapter: 'icqq', endpointKey: 'bot-c', platformRequestId: 'flag-9',
        actor: {id: '10009', name: 'Carol'}, comment: '请求添加好友',
      })], messages: [
        expect.objectContaining({
          id: 8, adapter: 'discord', endpointKey: 'bot-b', platformMessageId: 'm8',
          channel: expect.objectContaining({type: 'channel', id: 'channel-b', name: 'general'}),
        }),
        expect.objectContaining({
          id: 7, adapter: 'telegram', endpointKey: 'bot-a', platformMessageId: 'm7',
          channel: {type: 'private', id: 'chat-a', name: 'Alice'},
        }),
      ]}});
    });
  });

  describe('endpoint request actions', () => {
    it('requestConsumed / noticeConsumed report 未接线 without a database', async () => {
      for (const type of ['request.consumed', 'notice.consumed']) {
        const full = await dispatchExtendedConsoleRpc(
          type,
          { rowIds: [1] },
          makeCtx(),
        );
        expect((full as { error: string }).error).toContain('未接线');
      }
    });

    it('requestConsumed / noticeConsumed update consumed=1 on matching rows', async () => {
      const requestRows = [
        { id: 1, adapter: 'icqq', endpoint_id: '1234', consumed: 0, consumed_at: null },
        { id: 2, adapter: 'icqq', endpoint_id: '1234', consumed: 0, consumed_at: null },
      ];
      const noticeRows = [
        { id: 7, adapter: 'icqq', endpoint_id: '1234', consumed: 0, consumed_at: null },
      ];
      const ctx = makeCtx({
        databaseHost: makeInboxDb({
          unified_inbox_request: requestRows,
          unified_inbox_notice: noticeRows,
        }),
      });

      await expect(
        dispatchExtendedConsoleRpc('request.consumed', { rowIds: [1, 2] }, ctx),
      ).resolves.toEqual({ data: { success: true, updated: 2 } });
      expect(requestRows[0]?.consumed).toBe(1);
      expect(requestRows[1]?.consumed).toBe(1);
      expect(typeof requestRows[0]?.consumed_at).toBe('number');

      await expect(
        dispatchExtendedConsoleRpc('notice.consumed', { rowIds: [7] }, ctx),
      ).resolves.toEqual({ data: { success: true, updated: 1 } });
      expect(noticeRows[0]?.consumed).toBe(1);
    });

    it('request.consumed requires rowIds and reports 未接线 when the table is missing', async () => {
      const ctx = makeCtx({
        databaseHost: makeInboxDb({ unified_inbox_notice: [] }),
      });
      await expect(
        dispatchExtendedConsoleRpc('request.consumed', {}, ctx),
      ).resolves.toEqual({ error: 'rowIds is required' });
      const missing = await dispatchExtendedConsoleRpc(
        'request.consumed',
        { rowIds: [1] },
        ctx,
      );
      expect((missing as { error: string }).error).toContain('未接线');
    });

    it('approve/reject call endpoint methods when present', async () => {
      const approveRequest = vi.fn().mockResolvedValue(undefined);
      const rejectRequest = vi.fn().mockResolvedValue(undefined);
      const requestRows = [
        {adapter: 'icqq', endpoint_id: '1234', platform_request_id: 'req-1', resolved: 0, resolved_at: null},
        {adapter: 'icqq', endpoint_id: '1234', platform_request_id: 'req-2', resolved: 0, resolved_at: null},
      ];
      const ctx = makeCtx({
        databaseHost: makeInboxDb({unified_inbox_request: requestRows}),
        withEndpointManagement: async (_adapter, _endpointKey, run) => run({ approveRequest, rejectRequest }),
      });
      await expect(
        dispatchExtendedConsoleRpc(
          'request.approve',
          { adapter: 'icqq', endpointKey: '1234', platformRequestId: 'req-1', remark: '欢迎' },
          ctx,
        ),
      ).resolves.toEqual({ data: { success: true } });
      expect(approveRequest).toHaveBeenCalledWith({ requestId: 'req-1', remark: '欢迎' });
      expect(requestRows[0]).toMatchObject({resolved: 1, resolved_at: expect.any(Number)});

      await expect(
        dispatchExtendedConsoleRpc(
          'request.reject',
          { adapter: 'icqq', endpointKey: '1234', platformRequestId: 'req-2', reason: 'spam' },
          ctx,
        ),
      ).resolves.toEqual({ data: { success: true } });
      expect(rejectRequest).toHaveBeenCalledWith({ requestId: 'req-2', reason: 'spam' });
      expect(requestRows[1]).toMatchObject({resolved: 1, resolved_at: expect.any(Number)});
    });

    it('approve reports 未接线 when the endpoint lacks approval methods', async () => {
      const ctx = makeCtx({ withEndpointManagement: async (_adapter, _endpointKey, run) => run({}) });
      const result = await dispatchExtendedConsoleRpc(
        'request.approve',
        { adapter: 'sandbox', endpointKey: 'bot', platformRequestId: 'req-1' },
        ctx,
      );
      expect((result as { error: string }).error).toContain('请求审批未接线');
      expect((result as { error: string }).error).toContain('sandbox');
    });

    it('approve requires its canonical endpoint address and request id', async () => {
      const ctx = makeCtx({ withEndpointManagement: async (_adapter, _endpointKey, run) => run({}) });
      await expect(
        dispatchExtendedConsoleRpc(
          'request.approve',
          { adapter: 'icqq' },
          ctx,
        ),
      ).resolves.toEqual({
        error: 'adapter, endpointKey, and platformRequestId are required',
      });
    });
  });

  describe('endpoint social reads', () => {
    it('friends consumes the normalized endpoint management port', async () => {
      const ctx = makeCtx({
        withEndpointManagement: async (_adapter, _endpointKey, run) => run({
          listFriends: async () => [
            { user_id: 10001, nickname: '张三', remark: '老张' },
            { user_id: 10002, nickname: '李四', remark: '' },
          ],
        }),
      });
      await expect(
        dispatchExtendedConsoleRpc(
          'endpoint.friends',
          { adapter: 'icqq', endpointKey: '1234' },
          ctx,
        ),
      ).resolves.toEqual({
        data: {
          friends: [
            { user_id: 10001, nickname: '张三', remark: '老张' },
            { user_id: 10002, nickname: '李四', remark: '' },
          ],
          count: 2,
        },
      });
    });

    it('friends/groups/channels/groupMembers report unsupported status (not an error) without methods', async () => {
      const ctx = makeCtx({ withEndpointManagement: async (_adapter, _endpointKey, run) => run({}) });
      const base = { adapter: 'sandbox', endpointKey: 'bot' };
      await expect(
        dispatchExtendedConsoleRpc('endpoint.friends', base, ctx),
      ).resolves.toEqual({ data: {
        friends: [], count: 0, status: 'unsupported', capability: 'listFriends', message: '当前适配器（sandbox）不支持好友列表',
      } });
      await expect(
        dispatchExtendedConsoleRpc('endpoint.groups', base, ctx),
      ).resolves.toEqual({ data: {
        groups: [], count: 0, status: 'unsupported', capability: 'listGroups', message: '当前适配器（sandbox）不支持群列表',
      } });
      const channels = await dispatchExtendedConsoleRpc('endpoint.channels', base, ctx);
      expect(channels).not.toHaveProperty('error');
      expect(channels).toEqual({ data: {
        channels: [], count: 0, status: 'unsupported', capability: 'listChannels', message: '当前适配器（sandbox）不支持频道列表',
      } });
      expect(isConsoleEndpointCapabilityUnsupported((channels as { data: unknown }).data)).toBe(true);
      await expect(
        dispatchExtendedConsoleRpc('endpoint.group_members', { ...base, groupId: '888' }, ctx),
      ).resolves.toEqual({ data: {
        members: [], count: 0, status: 'unsupported', capability: 'listGroupMembers', message: '当前适配器（sandbox）不支持群成员列表',
      } });
    });

    it('groups consumes normalized adapter data', async () => {
      const ctx = makeCtx({
        withEndpointManagement: async (_adapter, _endpointKey, run) => run({
          listGroups: async () => [{ group_id: 888, name: '测试群' }],
        }),
      });
      await expect(
        dispatchExtendedConsoleRpc(
          'endpoint.groups',
          { adapter: 'icqq', endpointKey: '1234' },
          ctx,
        ),
      ).resolves.toEqual({
        data: { groups: [{ group_id: 888, name: '测试群' }], count: 1 },
      });
    });

    it('channels combines getGuilds + getChannels with guild parent', async () => {
      const ctx = makeCtx({
        withEndpointManagement: async (_adapter, _endpointKey, run) => run({
          listChannels: async () => [{
            id: 'c-1',
            name: '子频道',
            parent: { type: 'guild', id: 'g-1', name: '频道一' },
          }],
        }),
      });
      await expect(
        dispatchExtendedConsoleRpc(
          'endpoint.channels',
          { adapter: 'qq', endpointKey: 'bot' },
          ctx,
        ),
      ).resolves.toEqual({
        data: {
          channels: [
            { id: 'c-1', name: '子频道', parent: { type: 'guild', id: 'g-1', name: '频道一' } },
          ],
          count: 1,
        },
      });
    });

    it('groupMembers returns arrays from getGroupMemberList', async () => {
      const getGroupMemberList = vi.fn().mockResolvedValue([{ user_id: 1 }, { user_id: 2 }]);
      const ctx = makeCtx({
        withEndpointManagement: async (_adapter, _endpointKey, run) => run({ listGroupMembers: getGroupMemberList }),
      });
      const result = await dispatchExtendedConsoleRpc(
        'endpoint.group_members',
        { adapter: 'icqq', endpointKey: '1234', groupId: '888' },
        ctx,
      );
      expect(result).toEqual({
        data: { members: [{ user_id: 1 }, { user_id: 2 }], count: 2 },
      });
      expect(getGroupMemberList).toHaveBeenCalledWith({ groupId: '888' });
    });

    it('social reads are allowed in demo scope', async () => {
      const ctx = makeCtx({
        fullScope: false,
        withEndpointManagement: async (_adapter, _endpointKey, run) => run({
          listFriends: async () => [{ user_id: 1, nickname: 'a', remark: '' }],
        }),
      });
      const result = await dispatchExtendedConsoleRpc(
        'endpoint.friends',
        { adapter: 'icqq', endpointKey: '1' },
        ctx,
      );
      expect(result).toHaveProperty('data');
    });

    it('reports endpoint resolution failures', async () => {
      await expect(
        dispatchExtendedConsoleRpc(
          'endpoint.friends',
          { adapter: 'icqq', endpointKey: '1234' },
          makeCtx(),
        ),
      ).resolves.toEqual({ error: 'Endpoint registry is not configured' });

      await expect(
        dispatchExtendedConsoleRpc(
          'endpoint.friends',
          { adapter: 'icqq', endpointKey: '9999' },
          makeCtx({ withEndpointManagement: async () => null }),
        ),
      ).resolves.toEqual({ error: 'endpoint not found' });

      await expect(
        dispatchExtendedConsoleRpc(
          'endpoint.friends',
          {},
          makeCtx({ withEndpointManagement: async (_adapter, _endpointKey, run) => run({}) }),
        ),
      ).resolves.toEqual({ error: 'adapter and endpointKey are required' });
    });
  });

  describe('endpoint social writes', () => {
    const writeCases: Array<{
      type: string;
      data: Record<string, unknown>;
      method: string;
      expectedRequest: Record<string, unknown>;
      unsupported: string;
    }> = [
      {
        type: 'endpoint.group_kick',
        data: { adapter: 'icqq', endpointKey: '1', groupId: '888', userId: '10001' },
        method: 'kickGroupMember',
        expectedRequest: { groupId: '888', userId: '10001' },
        unsupported: '当前适配器（icqq）不支持踢出群成员',
      },
      {
        type: 'endpoint.group_mute',
        data: { adapter: 'icqq', endpointKey: '1', groupId: '888', userId: '10001' },
        method: 'muteGroupMember',
        expectedRequest: { groupId: '888', userId: '10001', durationSeconds: 600 },
        unsupported: '当前适配器（icqq）不支持禁言群成员',
      },
      {
        type: 'endpoint.group_mute',
        data: { adapter: 'icqq', endpointKey: '1', groupId: '888', userId: '10001', duration: 3600 },
        method: 'muteGroupMember',
        expectedRequest: { groupId: '888', userId: '10001', durationSeconds: 3600 },
        unsupported: '当前适配器（icqq）不支持禁言群成员',
      },
      {
        type: 'endpoint.group_admin',
        data: { adapter: 'icqq', endpointKey: '1', groupId: '888', userId: '10001', enable: false },
        method: 'setGroupAdmin',
        expectedRequest: { groupId: '888', userId: '10001', enabled: false },
        unsupported: '当前适配器（icqq）不支持设置群管理员',
      },
      {
        type: 'endpoint.delete_friend',
        data: { adapter: 'icqq', endpointKey: '1', userId: '10001' },
        method: 'deleteFriend',
        expectedRequest: { userId: '10001' },
        unsupported: '当前适配器暂不支持删除好友',
      },
    ];

    it('full scope invokes endpoint methods with normalized args', async () => {
      for (const c of writeCases) {
        const fn = vi.fn().mockResolvedValue(undefined);
        const ctx = makeCtx({ withEndpointManagement: async (_adapter, _endpointKey, run) => run({ [c.method]: fn }) });
        await expect(
          dispatchExtendedConsoleRpc(c.type, c.data, ctx),
        ).resolves.toEqual({ data: { success: true } });
        expect(fn).toHaveBeenCalledWith(c.expectedRequest);
      }
    });

    it('full scope reports 该平台不支持 when methods are absent', async () => {
      for (const c of writeCases) {
        const ctx = makeCtx({ withEndpointManagement: async (_adapter, _endpointKey, run) => run({}) });
        const result = await dispatchExtendedConsoleRpc(c.type, c.data, ctx);
        expect(result).toEqual({ error: c.unsupported });
      }
    });

    it('a viewer is denied every social write op by the permission map', async () => {
      for (const c of writeCases) {
        expect(authorizeConsoleRpc(VIEWER, { type: c.type, ...c.data })).toMatchObject({ allowed: false, code: 'forbidden' });
      }
    });

    it('write ops validate required fields', async () => {
      const ctx = makeCtx({ withEndpointManagement: async (_adapter, _endpointKey, run) => run({}) });
      await expect(
        dispatchExtendedConsoleRpc(
          'endpoint.group_kick',
          { adapter: 'icqq', endpointKey: '1' },
          ctx,
        ),
      ).resolves.toEqual({ error: 'adapter, endpointKey, and groupId are required' });
      await expect(
        dispatchExtendedConsoleRpc(
          'endpoint.group_kick',
          { adapter: 'icqq', endpointKey: '1', groupId: '888' },
          ctx,
        ),
      ).resolves.toEqual({ error: 'userId is required' });
      await expect(
        dispatchExtendedConsoleRpc(
          'endpoint.delete_friend',
          { adapter: 'icqq', endpointKey: '1' },
          ctx,
        ),
      ).resolves.toEqual({ error: 'adapter, endpointKey, and userId are required' });
    });
  });
});

it('round-trips exact login incarnation metadata and rejects a stale target without consuming the real challenge', async () => {
  const { LoginAssist } = await import('../../../im/core/src/built/login-assist.js');
  const assist = new LoginAssist();
  const identity = { canonicalId: 'canonical', instanceId: 'instance', epoch: 1, incarnationId: 'execution-one' };
  const waiting = assist.waitForInput('icqq', 'display', 'slider', {}, { owner: {}, endpointIdentity: identity });
  try {
    const task = assist.listPending()[0]!;
    const ctx = makeCtx({ loginAssist: assist });
    await expect(dispatchExtendedConsoleRpc('login.list', {}, ctx)).resolves.toMatchObject({ data: { tasks: [{ endpointIdentity: identity }] } });
    await expect(dispatchExtendedConsoleRpc('login.submit', { taskId: task.id, value: 'ticket', endpointIdentity: { ...identity, epoch: 2, incarnationId: 'execution-two' } }, ctx)).resolves.toHaveProperty('error');
    expect(assist.listPending()).toHaveLength(1);
    await expect(dispatchExtendedConsoleRpc('login.submit', { taskId: task.id, value: 'ticket', endpointIdentity: identity }, ctx)).resolves.toEqual({ data: { success: true } });
    await expect(waiting).resolves.toBe('ticket');
  } finally { assist.dispose(); await waiting.catch(() => undefined); }
});
