import { describe, expect, it, vi } from 'vitest';
import type { ToolExecutionContext } from '@zhin.js/tool';
import {
  createScheduleTools,
  type ScheduleManager,
} from '../src/schedule-manager.js';
import { runWithAgentTurnConfiguration } from '../src/turn/agent-turn-context.js';

const context = {
  signal: new AbortController().signal,
  traceId: 'trace-schedule',
  turnId: 'turn-schedule',
  sessionKey: 'im:qq:bot:private:u1',
  origin: { kind: 'im', platform: 'qq', endpoint: 'bot', scope: 'private', sceneId: 'u1' },
  principal: { subjectId: 'u1', displayName: 'Alice', roles: ['owner'] },
} as ToolExecutionContext;

function manager(listJobs: ScheduleManager['engine'] extends infer _T ? () => Promise<unknown[]> : never): ScheduleManager {
  return {
    scheduleFeature: { getStatus: () => [] },
    engine: {
      listJobs,
    } as unknown as NonNullable<ScheduleManager['engine']>,
  };
}

function tool(managerValue: ScheduleManager, name: string) {
  return createScheduleTools(managerValue).find((entry) => entry.name === name)!.definition;
}

describe('canonical schedule tools', () => {
  it('captures the invocation principal and IM target when adding a job', async () => {
    const addJob = vi.fn(async (input) => ({
      ...input,
      createdAt: 1,
      updatedAt: 1,
      state: {},
    }));
    const value = {
      scheduleFeature: { getStatus: () => [] },
      engine: { addJob },
    } as unknown as ScheduleManager;

    const result = await tool(value, 'schedule_add').execute({
      delay_minutes: 5,
      prompt: 'remind me',
      notify_channel: 'im',
    }, context) as Record<string, unknown>;

    expect(result.success).toBe(true);
    expect(addJob).toHaveBeenCalledWith(expect.objectContaining({
      createdBy: { userId: 'u1', name: 'Alice', roles: ['owner'] },
      notify: {
        channel: 'im',
        target: {
          channel: 'im',
          scene: {
            platform: 'qq', endpointKey: 'bot', sceneId: 'u1', kind: 'private', senderId: 'u1',
          },
        },
      },
    }));
  });

  it('keeps each definition bound to its own generation manager', async () => {
    const previous = manager(async () => [{
      id: 'previous', enabled: true, schedule: { kind: 'at', atMs: 1 },
      action: { kind: 'agent', prompt: 'old' }, notify: { channel: 'silent' },
      createdAt: 1, updatedAt: 1, state: {},
    }]);
    const next = manager(async () => [{
      id: 'next', enabled: true, schedule: { kind: 'at', atMs: 2 },
      action: { kind: 'agent', prompt: 'new' }, notify: { channel: 'silent' },
      createdAt: 2, updatedAt: 2, state: {},
    }]);
    const previousTool = tool(previous, 'schedule_list');
    tool(next, 'schedule_list');

    const result = await previousTool.execute({}, context) as { persistent: Array<{ id: string }> };
    expect(result.persistent.map((job) => job.id)).toEqual(['previous']);
  });
});

describe('schedule tools empty-plan and unattended hints (#1250 b33)', () => {
  function adding() {
    const addJob = vi.fn(async (input: Record<string, unknown>) => ({ ...input, createdAt: 1, updatedAt: 1, state: {} }));
    return { addJob, value: { scheduleFeature: { getStatus: () => [] }, engine: { addJob } } as unknown as ScheduleManager };
  }

  it('accepts a plan without tools or skills but warns that tools will be chosen from the prompt', async () => {
    const { addJob, value } = adding();
    const result = await tool(value, 'schedule_add').execute({
      cron: '0 0 9 * * *', schedule_kind: 'workday', prompt: '天气早报', notify_channel: 'im',
      execution_plan: { prompt: '查询上海天气并发早报' },
    }, context) as Record<string, unknown>;
    expect(result.success).toBe(true);
    expect(addJob).toHaveBeenCalledOnce();
    expect(result.warning).toContain('schedule_preview');
  });

  it('states a one-off job time in the repository date format (#1250)', async () => {
    const { value } = adding();
    const result = await tool(value, 'schedule_add').execute({ delay_minutes: 5, prompt: '天气', notify_channel: 'im' }, context) as Record<string, unknown>;
    expect(result.message).toMatch(/^已安排一次性任务，将在 \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} 执行$/u);
  });

  it('does not warn when the plan names tools, or when there is no plan', async () => {
    const withTools = adding();
    const named = await tool(withTools.value, 'schedule_add').execute({
      delay_minutes: 5, prompt: '天气', notify_channel: 'im', tools: 'weather',
    }, context) as Record<string, unknown>;
    expect(named.warning).toBeUndefined();
    const plain = adding();
    const none = await tool(plain.value, 'schedule_add').execute({ delay_minutes: 5, prompt: '天气', notify_channel: 'im' }, context) as Record<string, unknown>;
    expect(none.warning).toBeUndefined();
  });

  it('lists in schedule_preview the tools an unattended run cannot use freely', async () => {
    const previewTask = vi.fn(async () => ({
      success: true, responseText: '上海晴', executionPlan: { prompt: 'p', tools: ['weather', 'kick'] },
      audit: { unattendedApproval: { review: 'none', denied: ['weather', 'kick'], reviewed: [] } },
    }));
    const value = { scheduleFeature: { getStatus: () => [] }, engine: null, previewTask } as unknown as ScheduleManager;
    const result = await tool(value, 'schedule_preview').execute({ prompt: '天气' }, context) as Record<string, unknown>;
    expect(result.unattended_approval).toEqual({ review: 'none', denied: ['weather', 'kick'], reviewed: [] });
    expect(result.message).toContain('无人值守执行时，这些工具会被拒绝：`weather`、`kick`');
  });

  it('names reviewed tools under auto review and stays quiet when nothing needs approval', async () => {
    const reviewed = vi.fn(async () => ({ success: true, responseText: 'ok', audit: {
      unattendedApproval: { review: 'auto', denied: [], reviewed: ['weather'] } } }));
    const value = { scheduleFeature: { getStatus: () => [] }, engine: null, previewTask: reviewed } as unknown as ScheduleManager;
    const result = await tool(value, 'schedule_preview').execute({ prompt: '天气' }, context) as Record<string, unknown>;
    expect(result.message).toContain('交给自动审核');
    const quiet = vi.fn(async () => ({ success: true, responseText: 'ok', audit: {
      unattendedApproval: { review: 'auto', denied: [], reviewed: [] } } }));
    const plain = await tool({ ...value, previewTask: quiet } as ScheduleManager, 'schedule_preview').execute({ prompt: '天气' }, context) as Record<string, unknown>;
    expect(plain).not.toHaveProperty('unattended_approval');
  });

  describe('agent (#1250 b52)', () => {
    function agentManager() {
      const addJob = vi.fn(async (input) => ({ ...input, createdAt: 1, updatedAt: 1, state: {} }));
      const value = {
        scheduleFeature: { getStatus: () => [] },
        engine: { addJob },
        agents: () => ['zhin', 'news', 'secret'],
      } as unknown as ScheduleManager;
      return { addJob, add: tool(value, 'schedule_add') };
    }
    // The Agents the caller's turn can see, as `@name` routing offers them (`capabilities.agents`).
    const inTurn = <T>(visible: readonly string[], run: () => Promise<T>) =>
      runWithAgentTurnConfiguration({ availableAgents: visible }, run);

    it('stores an Agent visible in the caller\'s turn; without `agent` the job has none, as before', async () => {
      const { addJob, add } = agentManager();
      const result = await inTurn(['news'], () => add.execute({ delay_minutes: 5, prompt: '早报', notify_channel: 'silent', agent: 'news' }, context)) as Record<string, unknown>;
      expect(result.success).toBe(true);
      expect(addJob.mock.calls[0]![0].action).toEqual({ kind: 'agent', prompt: '早报', agent: 'news' });
      await inTurn(['news'], () => add.execute({ delay_minutes: 5, prompt: '早报', notify_channel: 'silent' }, context));
      expect(addJob.mock.calls[1]![0].action).toEqual({ kind: 'agent', prompt: '早报' });
      // The default Agent needs no visibility.
      await inTurn([], () => add.execute({ delay_minutes: 5, prompt: '早报', notify_channel: 'silent', agent: 'zhin' }, context));
      expect(addJob.mock.calls[2]![0].action).toEqual({ kind: 'agent', prompt: '早报', agent: 'zhin' });
    });

    it('refuses an Agent the caller cannot use, without revealing it, and an unknown one', async () => {
      const { addJob, add } = agentManager();
      const hidden = await inTurn(['news'], () => add.execute({ delay_minutes: 5, prompt: 'x', notify_channel: 'silent', agent: 'secret' }, context)) as Record<string, unknown>;
      expect(hidden.error).toBe('Agent 不存在或无权使用：secret。可用的 Agent：zhin、news');
      const unknown = await inTurn(['news', 'ghost'], () => add.execute({ delay_minutes: 5, prompt: 'x', notify_channel: 'silent', agent: 'ghost' }, context)) as Record<string, unknown>;
      expect(unknown.error).toContain('Agent 不存在或无权使用：ghost');
      // Outside a runtime turn nothing is known about the caller's access: the default only.
      const outside = await add.execute({ delay_minutes: 5, prompt: 'x', notify_channel: 'silent', agent: 'news' }, context) as Record<string, unknown>;
      expect(outside.error).toBe('Agent 不存在或无权使用：news。可用的 Agent：zhin');
      expect(addJob).not.toHaveBeenCalled();
    });

    it('schedule_list shows the Agent of each persistent job', async () => {
      const value = manager(async () => [
        { id: 'a', enabled: true, schedule: { kind: 'at', atMs: 1 }, action: { kind: 'agent', prompt: 'p', agent: 'news' }, notify: { channel: 'silent' }, createdAt: 1, updatedAt: 1, state: {} },
        { id: 'b', enabled: true, schedule: { kind: 'at', atMs: 1 }, action: { kind: 'agent', prompt: 'p' }, notify: { channel: 'silent' }, createdAt: 1, updatedAt: 1, state: {} },
      ]);
      const result = await inTurn(['news'], () => tool(value, 'schedule_list').execute({}, context)) as { persistent: Record<string, unknown>[] };
      expect(result.persistent[0]).toMatchObject({ id: 'a', agent: 'news' });
      expect(result.persistent[1]).not.toHaveProperty('agent');
      expect(result.persistent[0]).not.toHaveProperty('agent_missing');
    });

    it('schedule_list flags a job whose Agent was removed from ai.agents', async () => {
      const value = { ...manager(async () => [
        { id: 'gone', enabled: true, schedule: { kind: 'at', atMs: 1 }, action: { kind: 'agent', prompt: 'p', agent: 'deleted' }, notify: { channel: 'silent' }, createdAt: 1, updatedAt: 1, state: {} },
        { id: 'ok', enabled: true, schedule: { kind: 'at', atMs: 1 }, action: { kind: 'agent', prompt: 'p', agent: 'news' }, notify: { channel: 'silent' }, createdAt: 1, updatedAt: 1, state: {} },
      ]), agents: () => ['zhin', 'news'] };
      const result = await tool(value, 'schedule_list').execute({}, context) as { persistent: Record<string, unknown>[] };
      expect(result.persistent[0]).toMatchObject({ id: 'gone', agent: 'deleted', agent_missing: true });
      expect(result.persistent[1]).not.toHaveProperty('agent_missing');
    });

    it('schedule_list does not name a removed Agent to anyone but an owner', async () => {
      const value = { ...manager(async () => [
        { id: 'gone', enabled: true, schedule: { kind: 'at', atMs: 1 }, action: { kind: 'agent', prompt: 'p', agent: 'deleted' },
          notify: { channel: 'im', target: { channel: 'im', scene: { platform: 'qq', endpointKey: 'bot', sceneId: 'u1', kind: 'private' } } },
          createdAt: 1, updatedAt: 1, state: {} },
      ]), agents: () => ['zhin', 'news'] };
      const member = { ...context, principal: { subjectId: 'u2', roles: ['user'] } } as ToolExecutionContext;
      const result = await tool(value, 'schedule_list').execute({}, member) as { persistent: Record<string, unknown>[] };
      expect(result.persistent[0]).toMatchObject({ id: 'gone', agent: '其他 Agent', agent_missing: true });
      expect(JSON.stringify(result.persistent[0])).not.toContain('deleted');
    });

    it('schedule_list includes resolved delivery target and warnings cleanly while preserving existing fields', async () => {
      const value = {
        ...manager(async () => [
          {
            id: 'ok-im',
            enabled: true,
            schedule: { kind: 'workday', cron: '0 0 9 * * *' },
            action: { kind: 'agent', prompt: 'morning' },
            notify: { channel: 'im', target: { channel: 'im', scene: { platform: 'qq', endpointKey: 'bot', sceneId: 'u1', kind: 'private' } } },
            createdAt: 1,
            updatedAt: 1,
            state: {},
          },
          {
            id: 'bad-ha',
            enabled: true,
            schedule: { kind: 'at', atMs: 1 },
            action: { kind: 'agent', prompt: 'ring' },
            notify: { channel: 'ha', target: 'phone_1' },
            createdAt: 1,
            updatedAt: 1,
            state: {},
          },
        ]),
        endpointLookup: (_platform: string, key: string) => (key === 'bot' ? { available: true, name: '主号' } : null),
      } as ScheduleManager;

      const result = await tool(value, 'schedule_list').execute({}, context) as { persistent: Record<string, unknown>[] };
      expect(result.persistent[0]).toMatchObject({
        type: 'persistent',
        id: 'ok-im',
        prompt: 'morning',
        enabled: true,
        target: {
          channel: 'im',
          resolved: true,
          platform: 'qq',
          endpointKey: 'bot',
          endpointName: '主号',
          kind: 'private',
          targetId: 'u1',
          endpointAvailable: true,
        },
      });
      expect((result.persistent[0]!.target as { display: string }).display).toContain('主号(bot)');
      expect(result.persistent[1]).toMatchObject({
        type: 'persistent',
        id: 'bad-ha',
        target: {
          channel: 'ha',
          resolved: false,
          reason: 'incomplete_target',
          targetId: 'phone_1',
        },
      });
      expect((result.persistent[1]!.target as { display: string }).display).toContain('⚠');
    });
  });
});

describe('schedule job ownership in chat (#1250 b55)', () => {
  const conversation = (adapter: string, endpoint: string, id: string, kind: 'private' | 'group' = 'group') =>
    ({ endpoint: { adapter, id: endpoint }, kind, id });
  const caller = (subjectId: string, roles: string[], sceneId = 'g1', endpoint = 'bot') => ({
    ...context,
    origin: { kind: 'im', platform: 'qq', endpoint, scope: 'group', sceneId, conversation: conversation('qq', endpoint, sceneId) },
    principal: { subjectId, roles },
  }) as ToolExecutionContext;
  const owner = caller('boss', ['owner', 'admin', 'trusted']);
  const alice = caller('alice', ['user']);
  const aliceElsewhere = caller('alice', ['user'], 'g1', 'other-bot');
  const bob = caller('bob', ['user'], 'g2');
  const groupAdmin = caller('carol', ['admin', 'trusted'], 'g2');
  const imNotify = (sceneId: string) => ({ channel: 'im', target: { channel: 'im', scene: { platform: 'qq', endpointKey: 'bot', sceneId, kind: 'group' } } });
  const createdBy = (userId: string, endpoint = 'bot', sceneId = 'g1') => ({ userId, roles: ['user'], chat: { conversation: conversation('qq', endpoint, sceneId), endpointId: endpoint } });
  const job = (id: string, extra: Record<string, unknown>) => ({
    id, enabled: true, schedule: { kind: 'at', atMs: 1 }, action: { kind: 'agent', prompt: `secret ${id}` },
    notify: { channel: 'silent' }, createdAt: 1, updatedAt: 1, state: {}, ...extra,
  });
  const rows = () => [
    job('mine', { createdBy: createdBy('alice'), notify: imNotify('g1') }),
    job('bobs', { createdBy: createdBy('bob', 'bot', 'g2'), notify: imNotify('g1') }),
    job('bobs-quiet', { createdBy: createdBy('bob', 'bot', 'g2') }),
    job('console', {}),
    job('cli-to-g2', { notify: imNotify('g2') }),
    job('assistant-profile-morning-brief', { source: 'profile', notify: imNotify('g2') }),
  ];
  function engineManager() {
    const engine = {
      listJobs: vi.fn(async () => rows()),
      removeJob: vi.fn(async () => true),
      pauseJob: vi.fn(async () => true),
      resumeJob: vi.fn(async () => true),
    };
    const value = { scheduleFeature: { getStatus: () => [] }, engine } as unknown as ScheduleManager;
    return { engine, value };
  }
  const listIds = async (value: ScheduleManager, who: ToolExecutionContext) =>
    ((await tool(value, 'schedule_list').execute({}, who)) as { persistent: Array<{ id: string }> }).persistent.map(row => row.id);

  it('schedule_list: an owner sees every job', async () => {
    const { value } = engineManager();
    expect(await listIds(value, owner)).toEqual(rows().map(row => row.id));
  });

  it('schedule_list: anyone else sees their own jobs and those delivering to this conversation', async () => {
    const { value } = engineManager();
    // alice in g1: her own job, and bob's job that delivers to g1; not bob's quiet job, not Console / CLI / profile jobs elsewhere.
    expect(await listIds(value, alice)).toEqual(['mine', 'bobs']);
    // bob in g2: his own jobs (wherever they deliver), and the CLI job and profile routine delivering to g2.
    expect(await listIds(value, bob)).toEqual(['bobs', 'bobs-quiet', 'cli-to-g2', 'assistant-profile-morning-brief']);
    // The same user id on another account is somebody else.
    expect(await listIds(value, aliceElsewhere)).toEqual([]);
    // Group admins get no wider view.
    expect(await listIds(value, groupAdmin)).toEqual(['cli-to-g2', 'assistant-profile-morning-brief']);
  });

  it('schedule_list names only Agents visible in this turn (plus the default), others as 其他 Agent', async () => {
    const value = {
      scheduleFeature: { getStatus: () => [] },
      engine: { listJobs: async () => [
        job('news', { action: { kind: 'agent', prompt: 'p', agent: 'news' } }),
        job('hidden', { action: { kind: 'agent', prompt: 'p', agent: 'secret' } }),
        job('zhin', { action: { kind: 'agent', prompt: 'p', agent: 'zhin' } }),
      ] },
      agents: () => ['zhin', 'news', 'secret'],
    } as unknown as ScheduleManager;
    const result = await runWithAgentTurnConfiguration({ availableAgents: ['news'] },
      () => tool(value, 'schedule_list').execute({}, owner)) as { persistent: Record<string, unknown>[] };
    expect(result.persistent[0]).toMatchObject({ id: 'news', agent: 'news' });
    expect(result.persistent[1]).toMatchObject({ id: 'hidden', agent: '其他 Agent', agent_hidden: true });
    expect(JSON.stringify(result.persistent[1])).not.toContain('secret');
    expect(result.persistent[2]).toMatchObject({ id: 'zhin', agent: 'zhin' });
    expect(result.persistent[2]).not.toHaveProperty('agent_hidden');
  });

  for (const operation of ['remove', 'pause', 'resume'] as const) {
    const engineMethod = `${operation}Job` as 'removeJob' | 'pauseJob' | 'resumeJob';

    it(`schedule_${operation}: the creator and an owner may; others, group admins included, may not`, async () => {
      const { engine, value } = engineManager();
      const run = (id: string, who: ToolExecutionContext) => tool(value, `schedule_${operation}`).execute({ id }, who) as Promise<Record<string, unknown>>;
      expect(await run('mine', alice)).toEqual({ success: true });
      expect(await run('bobs', owner)).toEqual({ success: true });
      const refused = await run('bobs', alice);
      expect(refused).toEqual({ error: '未找到你能管理的任务：bobs' });
      expect(JSON.stringify(refused)).not.toContain('secret');
      // A missing job and someone else's read the same to a non-owner.
      expect(await run('ghost', alice)).toEqual({ error: '未找到你能管理的任务：ghost' });
      expect((await run('mine', aliceElsewhere)).error).toBe('未找到你能管理的任务：mine');
      expect((await run('bobs', groupAdmin)).error).toBe('未找到你能管理的任务：bobs');
      // Jobs created outside chat (Console, CLI) belong to the owner only.
      expect((await run('console', alice)).error).toBe('未找到你能管理的任务：console');
      expect(await run('console', owner)).toEqual({ success: true });
      expect(await run('ghost', owner)).toEqual({ error: '未找到' });
      expect(engine[engineMethod].mock.calls.map(call => call[0])).toEqual(['mine', 'bobs', 'console']);
    });

    it(`schedule_${operation}: a profile routine is changed in the Profile file, even by an owner`, async () => {
      const { engine, value } = engineManager();
      const result = await tool(value, `schedule_${operation}`).execute({ id: 'assistant-profile-morning-brief' }, owner) as Record<string, unknown>;
      expect(result.error).toContain('assistant.profile.yml');
      expect(result.error).toContain('assistant.profile.file');
      // Someone else is only told it is not theirs.
      const other = await tool(value, `schedule_${operation}`).execute({ id: 'assistant-profile-morning-brief' }, bob) as Record<string, unknown>;
      expect(other.error).toBe('未找到你能管理的任务：assistant-profile-morning-brief');
      expect(engine[engineMethod]).not.toHaveBeenCalled();
    });
  }

  it('a job created through schedule_add is managed by its creator afterwards', async () => {
    const stored: Record<string, unknown>[] = [];
    const engine = {
      addJob: vi.fn(async (input: Record<string, unknown>) => { const full = { ...input, createdAt: 1, updatedAt: 1, state: {} }; stored.push(full); return full; }),
      listJobs: vi.fn(async () => stored),
      pauseJob: vi.fn(async () => true),
    };
    const value = { scheduleFeature: { getStatus: () => [] }, engine } as unknown as ScheduleManager;
    const added = await tool(value, 'schedule_add').execute({ delay_minutes: 5, prompt: 'p', notify_channel: 'silent' }, alice) as { id: string };
    expect(await listIds(value, alice)).toEqual([added.id]);
    expect(await listIds(value, bob)).toEqual([]);
    expect(await tool(value, 'schedule_pause').execute({ id: added.id }, alice)).toEqual({ success: true });
    expect((await tool(value, 'schedule_pause').execute({ id: added.id }, bob) as Record<string, unknown>).error).toBe(`未找到你能管理的任务：${added.id}`);
  });

  describe('creators outside IM are identified by nobody but an owner', () => {
    // Shared or self-reported subject ids: every A2A caller is `a2a-client`, every MCP caller
    // `mcp-client`, a due run `schedule`; a remote mail peer reports its own id.
    const nonIm = (kind: string, subjectId: string) => ({
      ...context, origin: { kind }, principal: { subjectId, roles: ['user'] },
    }) as unknown as ToolExecutionContext;
    const a2a = nonIm('a2a', 'a2a-client');
    const mcp = nonIm('mcp', 'mcp-client');
    const due = nonIm('schedule', 'schedule');
    const offIm = (id: string, userId: string) => job(id, { createdBy: { userId, roles: ['user'] } });
    const value = {
      scheduleFeature: { getStatus: () => [] },
      engine: {
        listJobs: async () => [offIm('by-a2a', 'a2a-client'), offIm('by-mcp', 'mcp-client'), offIm('by-run', 'schedule')],
        removeJob: vi.fn(async () => true), pauseJob: vi.fn(async () => true), resumeJob: vi.fn(async () => true),
      },
    } as unknown as ScheduleManager;

    it('lists them to an owner only', async () => {
      expect(await listIds(value, owner)).toEqual(['by-a2a', 'by-mcp', 'by-run']);
      for (const who of [a2a, mcp, due]) expect(await listIds(value, who)).toEqual([]);
      // An IM user whose id happens to match is not their creator either.
      expect(await listIds(value, caller('a2a-client', ['user']))).toEqual([]);
    });

    it('lets nobody but an owner change them, not even the same non-IM subject', async () => {
      for (const [id, who] of [['by-a2a', a2a], ['by-a2a', mcp], ['by-mcp', mcp], ['by-mcp', a2a], ['by-run', due], ['by-run', a2a]] as const) {
        expect(await tool(value, 'schedule_pause').execute({ id }, who)).toEqual({ error: `未找到你能管理的任务：${id}` });
      }
      expect(await tool(value, 'schedule_pause').execute({ id: 'by-a2a' }, caller('a2a-client', ['user'])))
        .toEqual({ error: '未找到你能管理的任务：by-a2a' });
      expect(await tool(value, 'schedule_pause').execute({ id: 'by-a2a' }, owner)).toEqual({ success: true });
    });

    it('an IM creator is not matched from a non-IM origin with the same subject id', async () => {
      const imJob = { ...value, engine: { ...(value.engine as object), listJobs: async () => [job('im', { createdBy: createdBy('alice') })] } } as unknown as ScheduleManager;
      expect(await listIds(imJob, nonIm('a2a', 'alice'))).toEqual([]);
      expect(await tool(imJob, 'schedule_remove').execute({ id: 'im' }, nonIm('mcp', 'alice'))).toEqual({ error: '未找到你能管理的任务：im' });
    });
  });

  it('the same user id on another platform, or another endpoint of the same platform, is not the creator', async () => {
    const onPlatform = (adapter: string, endpoint: string) => ({
      ...context,
      origin: { kind: 'im', platform: adapter, endpoint, scope: 'group', sceneId: 'g1', conversation: conversation(adapter, endpoint, 'g1') },
      principal: { subjectId: 'alice', roles: ['user'] },
    }) as ToolExecutionContext;
    const value = {
      scheduleFeature: { getStatus: () => [] },
      engine: { listJobs: async () => [job('mine', { createdBy: createdBy('alice') })], pauseJob: vi.fn(async () => true) },
    } as unknown as ScheduleManager;
    expect(await listIds(value, onPlatform('qq', 'bot'))).toEqual(['mine']);
    for (const who of [onPlatform('telegram', 'bot'), onPlatform('qq', 'other-bot')]) {
      expect(await listIds(value, who)).toEqual([]);
      expect(await tool(value, 'schedule_pause').execute({ id: 'mine' }, who)).toEqual({ error: '未找到你能管理的任务：mine' });
    }
    expect(await tool(value, 'schedule_pause').execute({ id: 'mine' }, onPlatform('qq', 'bot'))).toEqual({ success: true });
  });
});

describe('schedule prompt argument (#1250 b55)', () => {
  it('tells the model that prompt is what runs when due, not the request to create the job', () => {
    const value = { scheduleFeature: { getStatus: () => [] }, engine: null } as unknown as ScheduleManager;
    for (const name of ['schedule_add', 'schedule_preview']) {
      const prompt = (tool(value, name).inputSchema.properties as Record<string, { description?: string }>).prompt!;
      expect(prompt.description, name).toContain('到点要执行的内容');
      expect(prompt.description, name).toContain('不是建任务的请求');
      expect(prompt.description, name).toContain('不要包含时间安排');
    }
    expect(tool(value, 'schedule_preview').description).toContain('不会创建任务');
  });
});

describe('schedule_add guidance for the model (#1250 b96)', () => {
  const value = { scheduleFeature: { getStatus: () => [] }, engine: null } as unknown as ScheduleManager;

  it('says when to use schedule_add instead of a reminder, that cron_add does not exist, and to update instead of recreate', () => {
    const description = tool(value, 'schedule_add').description;
    expect(description).toContain('reminder_create');
    expect(description).toContain('不要只写进记忆');
    expect(description).toContain('没有 cron_add');
    expect(description).toContain('schedule_update');
  });

  it('says what an omitted tools argument means when the job runs', () => {
    const tools = (tool(value, 'schedule_add').inputSchema.properties as Record<string, { description?: string }>).tools!;
    expect(tools.description).toContain('只能用这些工具');
    expect(tools.description).toContain('按 prompt 关键词自动挑选');
    expect(tools.description).toContain('只给 skills 不给 tools 时到点没有任何工具');
  });

  // cubic #1447: the description names the one combination with cron that is accepted (a 0 delay).
  it('says that a delay of 0 next to a cron counts as no delay', () => {
    const delay = (tool(value, 'schedule_add').inputSchema.properties as Record<string, { description?: string }>).delay_minutes!;
    expect(delay.description).toContain('不能与 cron 同时给');
    expect(delay.description).toContain('与 cron 同时给 0 视为未给');
  });

  it('warns when the plan names skills but no tools, since that run has no tool at all', async () => {
    const addJob = vi.fn(async (input: Record<string, unknown>) => ({ ...input, createdAt: 1, updatedAt: 1, state: {} }));
    const adding = { scheduleFeature: { getStatus: () => [] }, engine: { addJob } } as unknown as ScheduleManager;
    const result = await tool(adding, 'schedule_add').execute({
      delay_minutes: 5, prompt: '天气', notify_channel: 'im', skills: 'weather-report',
    }, context) as Record<string, unknown>;
    expect(result.success).toBe(true);
    expect(result.warning).toContain('没有任何工具');
  });
});
