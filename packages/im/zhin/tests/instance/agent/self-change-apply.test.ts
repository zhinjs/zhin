import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AiControlPlane,
  SelfChangeApplier,
  SelfChangeStore,
  createHostProtectedPaths,
  type SelfChangeOrigin,
  type SelfChangeRecord,
} from '@zhin.js/agent';
import { attributePluginFailure, type PluginId } from '@zhin.js/kernel';
import type { ConsoleConfigPatchRequest, ConsoleConfigPatchResult } from '@zhin.js/console';
import {
  HostSelfChangeApply,
  createSelfChangeConfigPort,
  type SelfChangeApplyHostOptions,
} from '../../../src/instance/self-change-apply.js';
import { ConfigCommitRefusedError } from '../../../src/instance/console/module.js';
import { createSelfChangeGenerationPorts, type SelfChangeReportTarget } from '@zhin.js/agent/runtime';

const origin: SelfChangeOrigin = { platform: 'icqq', sceneId: 'group:1001', userId: '42', endpoint: 'bot-1' };

let project: string;

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), 'zhin-change-host-'));
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

function record(overrides: Partial<SelfChangeRecord> = {}): SelfChangeRecord {
  return {
    id: 'chg_1',
    files: [{ path: 'commands/ping.ts', op: 'write', sha256: 'x', bytes: 1 }],
    configPatch: null,
    ...overrides,
  } as unknown as SelfChangeRecord;
}

function hostOptions(overrides: Partial<SelfChangeApplyHostOptions> = {}): SelfChangeApplyHostOptions & { reloaded: string[][]; restarts: number } {
  const options = {
    reloaded: [] as string[][],
    restarts: 0,
    projectRoot: project,
    reload: async (sources: readonly string[]) => {
      options.reloaded.push([...sources]);
      return 'reloaded' as const;
    },
    restart: () => { options.restarts += 1; },
    snapshot: () => ({ generation: 2, tree: new Map<string, unknown>([['app', {}]]) }),
    ...overrides,
  };
  return options;
}

const noGeneration = {
  emergencyStop: async () => undefined,
  report: async () => 'sent' as const,
};

describe('HostSelfChangeApply ports', () => {
  it('reloads the written files as absolute sources, plus the root config file for a config patch', async () => {
    const options = hostOptions({ configFile: join(project, 'zhin.config.yml') });
    const ports = new HostSelfChangeApply(options).ports(noGeneration);
    expect(await ports.reload({ record: record(), changed: ['commands/ping.ts'] })).toBe('reloaded');
    expect(options.reloaded[0]).toEqual([join(project, 'commands', 'ping.ts')]);
    await ports.reload({ record: record({ configPatch: { expectedRevision: 'r1', patches: [] } }), changed: [] });
    expect(options.reloaded[1]).toEqual([join(project, 'zhin.config.yml')]);
    await ports.requestRestart(record());
    expect(options.restarts).toBe(1);
  });

  it('exposes whether a controlled restart brings the process back (#1051 F1)', () => {
    const supervised = new HostSelfChangeApply(hostOptions());
    expect(supervised.restartSupported).toBe(true);
    expect(supervised.ports(noGeneration).restartSupported?.()).toBe(true);
    const unsupervised = new HostSelfChangeApply(hostOptions({ restartSupported: false }));
    expect(unsupervised.restartSupported).toBe(false);
    expect(unsupervised.ports(noGeneration).restartSupported?.()).toBe(false);
  });

  it('is unhealthy when a runtime error was reported after the change started applying', async () => {
    const host = new HostSelfChangeApply(hostOptions());
    host.noteError(); // before the change: does not count
    const health = host.ports(noGeneration).health;
    let during: unknown;
    host.bind({
      apply: async () => {
        expect(await health({ record: record(), restarted: false, signal: new AbortController().signal })).toEqual({ ok: true });
        host.noteError();
        during = await health({ record: record(), restarted: false, signal: new AbortController().signal });
      },
      recover: async () => 0,
      resumeApproved: async () => undefined,
    });
    await host.apply('chg_1');
    expect(during).toMatchObject({ ok: false, error: expect.stringContaining('1 runtime error') });
  });

  it('waits until config writes are possible before applying or recovering a change', async () => {
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const host = new HostSelfChangeApply(hostOptions({
      waitForConfigWrites: async () => { order.push('wait'); await gate; order.push('free'); },
    }));
    host.bind({
      apply: async id => { order.push(`apply ${id}`); },
      recover: async () => { order.push('recover'); return 0; },
      resumeApproved: async () => undefined,
    }, async () => []);
    const recovered = host.started();
    const applied = host.apply('chg_1');
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(order).toEqual(['wait']);
    release();
    await Promise.all([recovered, applied]);
    expect(order).toEqual(['wait', 'free', 'recover', 'wait', 'free', 'apply chg_1']);
  });

  it('applies with the generation bound when the wait ends', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const host = new HostSelfChangeApply(hostOptions({ waitForConfigWrites: () => gate }));
    const used: string[] = [];
    const applier = (name: string) => ({ apply: async () => { used.push(name); }, recover: async () => 0, resumeApproved: async () => undefined });
    host.bind(applier('old'));
    const applied = host.apply('chg_1');
    host.bind(applier('new'));
    release();
    await applied;
    expect(used).toEqual(['new']);
  });

  it('after a restart counts every error of this process', async () => {
    const host = new HostSelfChangeApply(hostOptions());
    const health = host.ports(noGeneration).health;
    expect(await health({ record: record(), restarted: true, signal: new AbortController().signal })).toEqual({ ok: true });
    host.noteError();
    expect(await health({ record: record(), restarted: true, signal: new AbortController().signal })).toMatchObject({ ok: false });
  });

  it('is unhealthy when the plugin whose configuration it changed no longer starts (ADR 0072)', async () => {
    const health = new HostSelfChangeApply(hostOptions({ quarantined: () => [{ instanceKey: 'game', error: 'boom' }] })).ports(noGeneration).health;
    const patched = (key: string) => record({ configPatch: { expectedRevision: 'r1', patches: [{ op: 'set', path: [key, 'size'], value: 1 }] } });
    const input = { restarted: true, signal: new AbortController().signal };
    expect(await health({ record: patched('game'), ...input })).toMatchObject({ ok: false, error: expect.stringContaining('boom') });
    expect(await health({ record: patched('other'), ...input })).toEqual({ ok: true });
  });

  it('is unhealthy when any plugin stopped starting since the change, not when it was broken before (ADR 0072)', async () => {
    const health = new HostSelfChangeApply(hostOptions({ quarantined: () => [{ instanceKey: 'second', error: 'boom' }] })).ports(noGeneration).health;
    const input = { restarted: true, signal: new AbortController().signal };
    const applied = (failedPlugins: readonly string[]) => record({ apply: { phase: 'forward', mode: 'process', restarts: 1, failure: null, failedPlugins } });
    expect(await health({ record: applied([]), ...input })).toMatchObject({ ok: false, error: expect.stringContaining('second') });
    expect(await health({ record: applied(['second']), ...input })).toEqual({ ok: true });
  });

  it('is unhealthy when the plugin owning a changed file is not assembled, or no generation is committed', async () => {
    const ownership = { ownersForPath: (source: string) => (source.endsWith('ping.ts') ? ['missing-plugin'] : []) };
    const health = new HostSelfChangeApply(hostOptions({ ownership: () => ownership })).ports(noGeneration).health;
    expect(await health({ record: record(), restarted: true, signal: new AbortController().signal }))
      .toMatchObject({ ok: false, error: expect.stringContaining('missing-plugin') });
    const none = new HostSelfChangeApply(hostOptions({ snapshot: () => { throw new Error('not started'); } })).ports(noGeneration).health;
    expect(await none({ record: record(), restarted: true, signal: new AbortController().signal }))
      .toMatchObject({ ok: false, error: expect.stringContaining('no committed generation') });
  });
});

describe('HostSelfChangeApply lifecycle', () => {
  it('serializes applies across generations and reports activity', async () => {
    const host = new HostSelfChangeApply(hostOptions());
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    host.bind({
      apply: async (id) => {
        order.push(`start ${id}`);
        if (id === 'a') await gate;
        order.push(`end ${id}`);
      },
      recover: async () => 0,
      resumeApproved: async () => undefined,
    });
    const first = host.apply('a');
    const second = host.apply('b');
    await Promise.resolve();
    expect(host.active).toBe(true);
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(['start a', 'end a', 'start b', 'end b']);
    expect(host.active).toBe(false);
  });

  it('reports instead of throwing when no generation is bound', async () => {
    const errors: unknown[] = [];
    await new HostSelfChangeApply(hostOptions()).apply('chg_1', error => errors.push(error));
    expect(String(errors[0])).toContain('no Agent generation');
  });

  it('keeps resuming the other leftover approvals when one throws, then surfaces the error', async () => {
    const host = new HostSelfChangeApply(hostOptions());
    const resumed: string[] = [];
    host.bind({
      apply: async () => undefined,
      recover: async () => 0,
      resumeApproved: async (id: string) => {
        resumed.push(id);
        if (id === 'chg_bad') throw new Error('boom');
      },
    }, async () => ['chg_bad', 'chg_ok']);
    await expect(host.started()).rejects.toThrow('boom');
    expect(resumed).toEqual(['chg_bad', 'chg_ok']);
  });

  it('recovers once per process after start, then applies changes approved but never applied', async () => {
    const host = new HostSelfChangeApply(hostOptions());
    const calls: string[] = [];
    const applier = {
      apply: async (id: string) => { calls.push(`apply ${id}`); },
      recover: async () => { calls.push('recover'); return 1; },
      resumeApproved: async (id: string) => { calls.push(`apply ${id}`); },
    };
    const unbind = host.bind(applier, async () => ['chg_left']);
    expect(calls).toEqual([]); // not before the first generation has started
    await host.started();
    expect(calls).toEqual(['recover', 'apply chg_left']);
    unbind();
    // A later generation (reload) does not recover again.
    host.bind(applier, async () => ['chg_left']);
    await host.apply('chg_2');
    expect(calls).toEqual(['recover', 'apply chg_left', 'apply chg_2']);
  });
});

describe('createSelfChangeConfigPort', () => {
  it('patches one section per request, Host sections without instanceKey, chaining revisions', async () => {
    const requests: ConsoleConfigPatchRequest[] = [];
    const port = createSelfChangeConfigPort({
      readSource: async () => ({ source: 'a: 1\n', revision: 'r1' }),
      patch: async (request) => {
        requests.push(request);
        return { status: 'saved', revision: `${request.expectedRevision}+`, restartRequired: request.instanceKey === undefined, paths: [], missingEnv: [], message: 'ok' } as ConsoleConfigPatchResult;
      },
      replaceSource: async (_source, expectedRevision) => ({ revision: `${expectedRevision}!`, restartRequired: false }),
    });
    expect(await port.read()).toEqual({ source: 'a: 1\n', revision: 'r1' });
    const result = await port.patch('r1', [
      { op: 'set', path: ['weather', 'unit'], value: 'C' },
      { op: 'set', path: ['http', 'port'], value: 8087 },
      { op: 'remove', path: ['weather', 'city'] },
    ]);
    expect(requests.map(request => [request.instanceKey, request.expectedRevision, request.patches.length]))
      .toEqual([['weather', 'r1', 2], [undefined, 'r1+', 1]]);
    expect(result).toEqual({ status: 'saved', revision: 'r1++', restartRequired: true });
    expect(await port.restore('a: 1\n', 'r9')).toEqual({ revision: 'r9!', restartRequired: false });
  });

  it('answers a commit refused by the dependency transaction lock as definitely not saved', async () => {
    const refused = () => { throw new ConfigCommitRefusedError(new Error('dependency transaction in progress')); };
    let calls = 0;
    const port = createSelfChangeConfigPort({
      readSource: async () => ({ source: '', revision: 'r1' }),
      patch: async (request) => {
        calls += 1;
        if (calls === 2) refused();
        return { status: 'saved', revision: `${request.expectedRevision}+`, restartRequired: false, paths: [], missingEnv: [], message: 'ok' } as ConsoleConfigPatchResult;
      },
      replaceSource: async () => refused(),
    });
    // `invalid` rolls the change back; `unconfirmed` would leave it waiting for a manual check.
    expect(await port.patch('r1', [{ op: 'set', path: ['a', 'x'], value: 1 }]).then(() => port.patch('r1', [{ op: 'set', path: ['a', 'x'], value: 1 }])))
      .toMatchObject({ status: 'invalid', message: expect.stringContaining('dependency transaction in progress') });
    calls = 0;
    expect(await port.patch('r1', [{ op: 'set', path: ['a', 'x'], value: 1 }, { op: 'set', path: ['b', 'y'], value: 2 }]))
      .toMatchObject({ status: 'invalid', revision: 'r1+' });
    expect(await port.restore('', 'r1')).toEqual({ restartRequired: false, application: 'blocked' });
  });

  it('stops at the first section that is not saved', async () => {
    let calls = 0;
    const port = createSelfChangeConfigPort({
      readSource: async () => ({ source: '', revision: 'r1' }),
      patch: async () => {
        calls += 1;
        return { status: 'conflict', revision: 'r2', current: [], message: 'changed elsewhere' } as ConsoleConfigPatchResult;
      },
      replaceSource: async () => ({ revision: 'r', restartRequired: false }),
    });
    expect(await port.patch('r1', [
      { op: 'set', path: ['a', 'x'], value: 1 },
      { op: 'set', path: ['b', 'y'], value: 2 },
    ])).toEqual({ status: 'conflict', message: 'changed elsewhere' });
    expect(calls).toBe(1);
  });

  it.each([true, false])('trusts a restart-pending receipt only when the save also requires a restart (restartRequired=%s)', async restartRequired => {
    const receipt = (revision: string) => ({ operationId: 'self-change-config', sourceRevision: revision, saved: true as const, generation: 2,
      applicationRevision: 1, groups: [
        { id: 'ambient', paths: [['ai', 'trigger', 'ambient']], effect: 'in-place' as const, status: 'applied' as const, dependsOn: [] },
        { id: 'http', paths: [['http', 'port']], effect: 'restart-process' as const, status: 'restart-pending' as const, dependsOn: [] },
      ] });
    const port = createSelfChangeConfigPort({
      readSource: async () => ({ source: '', revision: 'r1' }),
      patch: async request => ({ status: 'saved', revision: `${request.expectedRevision}+`, restartRequired, paths: [], missingEnv: [],
        message: 'ok', application: receipt(`${request.expectedRevision}+`) }) as ConsoleConfigPatchResult,
      replaceSource: async (_source, expectedRevision) => ({ revision: `${expectedRevision}!`, restartRequired,
        application: receipt(`${expectedRevision}!`) }),
    });
    const expected = restartRequired ? 'restart-pending' : 'unconfirmed';
    expect(await port.patch('r1', [{ op: 'set', path: ['http', 'port'], value: 8087 }]))
      .toEqual({ status: 'saved', revision: 'r1+', restartRequired, application: expected });
    expect(await port.restore('a: 1\n', 'r9')).toEqual({ revision: 'r9!', restartRequired, application: expected });
  });
});

describe('createSelfChangeGenerationPorts', () => {
  function setup(options: { failOrigin?: boolean; owner?: string } = {}) {
    const sent: { target: SelfChangeReportTarget; text: string }[] = [];
    const control = new AiControlPlane();
    const ports = createSelfChangeGenerationPorts({
      send: async (target, text) => {
        if (options.failOrigin && target.conversation.kind !== 'private') throw new Error('bot left the group');
        sent.push({ target, text });
      },
      resolveOwner: () => options.owner,
      control: () => control,
    });
    return { sent, control, ports };
  }
  const input = (overrides: { ownerOnly?: boolean; target?: SelfChangeOrigin } = {}) => ({
    record: record(), kind: 'applied' as const, text: '已生效', target: overrides.target ?? origin, ownerOnly: overrides.ownerOnly ?? false,
  });

  it('reports to the originating conversation', async () => {
    const { sent, ports } = setup({ owner: '42' });
    expect(await ports.report(input())).toBe('sent');
    expect(sent).toEqual([{ target: { adapter: 'icqq', endpointKey: 'bot-1', conversation: { kind: 'group', id: '1001' } }, text: '已生效' }]);
  });

  it('redirects to the owner private chat when the conversation is unreachable', async () => {
    const { sent, ports } = setup({ failOrigin: true, owner: '42' });
    expect(await ports.report(input())).toBe('redirected');
    expect(sent.map(entry => entry.target.conversation)).toEqual([{ kind: 'private', id: '42' }]);
    expect(await setup({ failOrigin: true }).ports.report(input())).toBe('failed');
  });

  it('is blocked by the control plane, except owner-only emergency reports', async () => {
    const { sent, control, ports } = setup({ owner: '42' });
    await ports.emergencyStop(record(), 'still unhealthy');
    expect(control.snapshot().instance.emergency_stop).toBe(true);
    expect(control.snapshot().updatedBy).toBe('self_change:chg_1');
    expect(await ports.report(input())).toBe('blocked');
    expect(await ports.report(input({ ownerOnly: true }))).toBe('sent');
    expect(sent.map(entry => entry.target.conversation)).toEqual([{ kind: 'private', id: '42' }]);
  });

  it('fails without an endpoint to send through', async () => {
    const { ports } = setup({ owner: '42' });
    expect(await ports.report(input({ target: { ...origin, endpoint: null } }))).toBe('failed');
  });
});

describe('approved change through the host ports', () => {
  async function approvedChange(path: string) {
    const store = new SelfChangeStore({
      root: join(project, '.zhin', 'changes'),
      projectRoot: project,
      protectedPaths: await createHostProtectedPaths({ projectRoot: project }),
    });
    const draft = await store.draft({ origin, files: [{ path, content: 'export default "pong";\n' }] });
    await store.attachPlan(draft.id, draft.contentHash, {
      version: 1, contentHash: draft.contentHash, summary: '加一个 /ping 指令', files: [],
      impact: { kind: 'generation', subtrees: ['app'], slots: [], reasons: [], estimated: false, config: null },
    });
    await store.transition(draft.id, 'trialing', { actor: 'policy', reasonCode: 'change_drafted' });
    await store.transition(draft.id, 'ready', { actor: 'policy', trial: { passed: true, checks: [] } });
    await store.transition(draft.id, 'pending', { actor: 'policy' });
    await store.transition(draft.id, 'approved', { actor: 'operator', actorId: '42', approvedBy: '42' });

    return { store, draft };
  }

  it('restores a plugin that did not start before the change either, without an emergency stop (ADR 0072)', async () => {
    const { store, draft } = await approvedChange('commands/ping.ts');
    let stopped = 0;
    const reloads: string[][] = [];
    let owner = 'root/bad';
    const options = hostOptions({
      quarantined: () => [{ instanceKey: 'bad', error: 'boom' }],
      ownership: () => ({ ownersForPath: () => ['root/bad'] }),
      reload: async (sources) => {
        reloads.push([...sources]);
        host.noteError(); // HMR reports a failed reload before rejecting it
        throw attributePluginFailure(new Error('boom'), { owner: owner as PluginId, stage: 'setup' });
      },
    });
    const host: HostSelfChangeApply = new HostSelfChangeApply(options);
    const ports = () => host.ports({ ...noGeneration, emergencyStop: async () => { stopped += 1; } });
    host.bind(new SelfChangeApplier({ store, projectRoot: project, ports: ports() }));
    await host.apply(draft.id);
    expect(reloads).toHaveLength(2);
    expect(await store.get(draft.id)).toMatchObject({ status: 'rolled_back', apply: { failedPlugins: ['bad'] } });
    expect(stopped).toBe(0);

    // Another plugin that fails while restoring is a real problem.
    owner = 'root/other';
    const second = await approvedChange('commands/pong.ts');
    host.bind(new SelfChangeApplier({ store: second.store, projectRoot: project, ports: ports() }));
    await host.apply(second.draft.id);
    expect((await second.store.get(second.draft.id))?.status).toBe('failed');
    expect(stopped).toBe(1);
  });

  it('rolls back a change that failed to reload without an emergency stop, and reports the reason redacted', async () => {
    const { store, draft } = await approvedChange('commands/ping.ts');
    let stopped = 0;
    let reloads = 0;
    const reports: string[] = [];
    const host: HostSelfChangeApply = new HostSelfChangeApply(hostOptions({
      reload: async () => {
        reloads += 1;
        if (reloads > 1) return 'reloaded';
        host.noteError();
        throw new Error('cannot connect to postgres://bot:hunter2@db.example/main');
      },
    }));
    host.bind(new SelfChangeApplier({ store, projectRoot: project, ports: host.ports({
      emergencyStop: async () => { stopped += 1; },
      report: async ({ text }) => { reports.push(text); return 'sent'; },
    }) }));
    await host.apply(draft.id);
    expect((await store.get(draft.id))?.status).toBe('rolled_back');
    expect(stopped).toBe(0);
    expect(reports.join('\n')).toContain('cannot connect to postgres://');
    expect(reports.join('\n')).not.toContain('hunter2');
    expect(JSON.stringify(await store.get(draft.id))).not.toContain('hunter2');
  });

  it('stops when the restored state reports errors of its own', async () => {
    const { store, draft } = await approvedChange('commands/ping.ts');
    let stopped = 0;
    let reloads = 0;
    const host: HostSelfChangeApply = new HostSelfChangeApply(hostOptions({
      reload: async () => {
        reloads += 1;
        host.noteError();
        if (reloads === 1) throw new Error('boom');
        return 'reloaded';
      },
    }));
    host.bind(new SelfChangeApplier({ store, projectRoot: project, ports: host.ports({ ...noGeneration, emergencyStop: async () => { stopped += 1; } }) }));
    await host.apply(draft.id);
    expect((await store.get(draft.id))?.status).toBe('failed');
    expect(stopped).toBe(1);
  });

  it('writes, reloads through the host, verifies and reports to the group', async () => {
    const { store, draft } = await approvedChange('commands/ping.ts');
    const options = hostOptions();
    const host = new HostSelfChangeApply(options);
    const sent: string[] = [];
    const generation = createSelfChangeGenerationPorts({
      send: async (target, text) => { sent.push(`${target.conversation.kind}:${target.conversation.id} ${text}`); },
      control: () => new AiControlPlane(),
    });
    host.bind(new SelfChangeApplier({ store, projectRoot: project, ports: host.ports(generation) }));
    await host.apply(draft.id);

    expect(readFileSync(join(project, 'commands', 'ping.ts'), 'utf8')).toBe('export default "pong";\n');
    expect(options.reloaded).toEqual([[join(project, 'commands', 'ping.ts')]]);
    expect((await store.get(draft.id))?.status).toBe('applied');
    expect(sent).toEqual([expect.stringMatching(/^group:1001 已生效/u)]);
  });
});

describe('HostSelfChangeApply deferred restart', () => {
  it('holds a watcher restart until the apply flow is done, and runs it at once when idle', async () => {
    const host = new HostSelfChangeApply(hostOptions());
    let restarts = 0;
    host.deferRestart(() => { restarts += 1; });
    expect(restarts).toBe(1);
    host.bind({
      apply: async () => {
        host.deferRestart(() => { restarts += 1; });
        expect(restarts).toBe(1);
      },
      recover: async () => 0,
      resumeApproved: async () => undefined,
    });
    await host.apply('chg_1');
    expect(restarts).toBe(2);
  });
});
