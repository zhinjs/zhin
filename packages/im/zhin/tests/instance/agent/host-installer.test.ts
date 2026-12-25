import { agentHostToken } from '@zhin.js/agent/runtime';
import { imOperationResourcesToken, ingressRouteToken, RuntimeMessage } from '@zhin.js/core/runtime';
import { CommandIndex, commandFeatureId, type CommandDefinition } from '@zhin.js/command';
import {
  Scope,
  SnapshotStore,
  createCapabilitySlot,
  rootPluginId,
  type RuntimeSnapshot,
  definePlugin,
  createPluginEventChannel,
} from '@zhin.js/kernel';
import { RootRuntime, createConfigDocument } from '@zhin.js/runtime';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHostToolApprovalConsoleRpc } from '../../../src/instance/console/tool-approvals.js';
import { dispatchPluginConsoleRpcRequest } from '../../../src/instance/console/plugin-console-rpc.js';
import { agentToolApprovalQueueToken } from '../../../src/instance/console/tool-approvals.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDatabaseHost } from '@zhin.js/core/runtime';
import { HostInference } from '@zhin.js/agent/runtime';
import { publishAgentToolFeatures } from '@zhin.js/agent/runtime';
import type { ModelRuntimeServiceOptions } from '@zhin.js/agent/model-runtime';

// Holds the next candidate Foundation composition so a test can observe the live Host mid-reload.
const candidateGate: { current?: () => Promise<void> } = {};
const publishHost = vi.hoisted(() => vi.fn());
// Real ZhinAgent so the test exercises its actual SessionSystem persistence latch.
const agentRef: { current?: InstanceType<typeof import('@zhin.js/agent/runtime').ZhinAgent> } = {};

vi.mock('@zhin.js/agent/runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@zhin.js/agent/runtime')>();
  return {
    ...actual,
    AgentRuntimeFoundation: {
      create: vi.fn(async (options: { modelRuntime: ModelRuntimeServiceOptions }) => {
        const gate = candidateGate.current;
        candidateGate.current = undefined;
        await gate?.();
        const { AIService } = await import('@zhin.js/agent');
        const service = new AIService({ agents: { zhin: {} } });
        await service.prepareModelRuntime(options.modelRuntime);
        return {
          service,
          agent: agentRef.current,
          knowledgeIndex: undefined,
          semanticMemory: null,
          scheduleTools: [],
          schedule: { start: vi.fn() },
          homeTools: [],
          assistantEnabled: false,
          listBindings: () => [],
        };
      }),
    },
    publishAgentToolFeatures: vi.fn(),
    AgentHostPublicationCoordinator: class {
      constructor(options: { resources: Scope }) {
        publishHost(options);
        options.resources.provide(actual.agentHostToken, {} as never);
      }
    },
  };
});

const { installAgentHost } = await import('../../../src/instance/agent/host-installer.js');
const { ZhinAgent } = await import('@zhin.js/agent/runtime');
let defaultProjectRoot: string;
let database: ReturnType<typeof createDatabaseHost>;
const inferenceHosts = new Map<string, { host: HostInference; snapshots: SnapshotStore }>();
function inferenceFor(projectRoot: string) {
  const existing = inferenceHosts.get(projectRoot);
  if (existing) return existing.host;
  const root = rootPluginId();
  const snapshots = new SnapshotStore({
    root,
    tree: new Map([
      [
        root,
        {
          id: root,
          instanceKey: 'root',
          packageName: 'host-installer-fixture',
          packageRoot: projectRoot,
          children: [],
        },
      ],
    ]),
    config: new Map(),
    resources: new Map(),
    capabilities: new Map(),
    projections: new Map(),
  });
  const host = new HostInference({
    projectRoot,
    database,
    snapshots: () => snapshots,
    resolveSource: () => {
      throw new Error('Lifecycle fixture never resolves credentials');
    },
    personalOwners: [],
  });
  inferenceHosts.set(projectRoot, { host, snapshots });
  return host;
}
const disposers: Array<() => void | Promise<void>> = [];

function context(resources: Scope, events = createPluginEventChannel().events) {
  return {
    generation: 1,
    events,
    signal: new AbortController().signal,
    resources,
    lifecycle: {
      add: vi.fn((dispose: () => void | Promise<void>) => {
        disposers.push(dispose);
      }),
    },
    handoff: { add: vi.fn() },
    config: {
      get: (key: string) => (key === 'ai' ? { enabled: true, sessions: { useDatabase: false } } : undefined),
    },
    addFeature: vi.fn(),
  } as never;
}

function install() {
  return installAgentHost({
    runtime: {} as never,
    im: {} as never,
    projectRoot: defaultProjectRoot,
    inference: inferenceFor(defaultProjectRoot),
  });
}

describe('installAgentHost', () => {
  beforeEach(async () => {
    defaultProjectRoot = await mkdtemp(join(tmpdir(), 'zhin-agent-installer-'));
    database = createDatabaseHost({ dialect: 'sqlite', filename: ':memory:' });
    inferenceFor(defaultProjectRoot);
    await database.start();
    candidateGate.current = undefined;
    publishHost.mockClear();
    // Offline provider: never called, the installer only composes the Agent.
    agentRef.current = new ZhinAgent({ config: { sessions: { useDatabase: false } } });
  });
  afterEach(async () => {
    vi.useRealTimers();
    for (const dispose of disposers.splice(0).reverse()) await dispose();
    await agentRef.current?.dispose();
    for (const { host, snapshots } of inferenceHosts.values()) {
      await host.close();
      await snapshots.close();
    }
    inferenceHosts.clear();
    await database.stop();
    await rm(defaultProjectRoot, { recursive: true, force: true });
  });

  it('starts the Agent and publishes agentHostToken and ingressRouteToken', async () => {
    const resources = new Scope(rootPluginId());
    await install()(context(resources));

    expect(resources.has(agentHostToken)).toBe(true);
    expect(resources.has(ingressRouteToken)).toBe(true);
  });

  it('publishes only the ingress hooks under ingressRouteToken: no route object, options, SnapshotStore or management path (#1250 第 85 批)', async () => {
    const resources = new Scope(rootPluginId());
    await install()(context(resources));
    // What any plugin scope reading the token gets.
    const published = resources.use(ingressRouteToken) as unknown as Record<PropertyKey, unknown>;
    expect(Object.isFrozen(published)).toBe(true);
    expect(Object.getPrototypeOf(published)).toBe(Object.prototype);
    expect(Reflect.ownKeys(published).sort()).toEqual(['preRoute', 'route', 'shouldRouteBeforeDispatch']);
    for (const key of ['options', 'runtime', 'snapshots', 'clearAsCommand', 'runManagementOperation', 'hostMailbox', 'dispose']) {
      expect(published[key]).toBeUndefined();
    }
    // The hooks are plain closures: neither they nor their prototype lead back to the route.
    for (const key of ['preRoute', 'route', 'shouldRouteBeforeDispatch']) {
      const hook = published[key] as Record<PropertyKey, unknown>;
      expect(typeof hook).toBe('function');
      expect(Reflect.ownKeys(hook).filter(own => own !== 'length' && own !== 'name')).toEqual([]);
    }
    // Writing a field onto it (to swap a hook, say) does nothing.
    expect(Reflect.set(published, 'route', () => true)).toBe(false);
  });

  it('registers the Agent management commands as Root commands when the Command Feature is present (#1250 第 83 批)', async () => {
    const withCommands = { ...(context(new Scope(rootPluginId())) as object), hasFeature: (feature: string) => feature === 'zhin.command' };
    await install()(withCommands as never);
    const added = vi.mocked((withCommands as unknown as { addFeature: (...args: unknown[]) => void }).addFeature).mock.calls
      .filter(([feature]) => feature === 'zhin.command').map(([, name]) => name);
    // Semantic memory is off in this fixture: `memory` / `memory forget` are not registered.
    expect(added).toEqual(['models', 'health', 'tree', 'fork', 'compact', 'reset']);
    const without = context(new Scope(rootPluginId()));
    await install()(without);
    expect(vi.mocked((without as unknown as { addFeature: (...args: unknown[]) => void }).addFeature).mock.calls
      .filter(([feature]) => feature === 'zhin.command')).toEqual([]);
  });

  it('declares its operation resources to the management commands: a caller\'s resourceless operation gets the direct-send request (#1250 第 85 批)', async () => {
    const root = rootPluginId();
    const resources = new Scope(root);
    const withCommands = { ...(context(resources) as object), hasFeature: (feature: string) => feature === 'zhin.command' };
    await install()(withCommands as never);
    resources.seal();
    // The Host provided its IM operation resources under the Root-private token: the Root reads them,
    // but they are not in the public resources the run-time snapshot is assembled from.
    expect(resources.has(imOperationResourcesToken)).toBe(true);
    const published = resources.snapshot();
    expect(published.has(imOperationResourcesToken.id)).toBe(false);
    expect(published.has(ingressRouteToken.id)).toBe(false);
    const added = vi.mocked((withCommands as unknown as { addFeature: (...args: unknown[]) => void }).addFeature).mock.calls
      .filter(([feature]) => feature === 'zhin.command') as unknown as Array<[string, string, CommandDefinition]>;
    const slots = added.map(([, name, definition]) => createCapabilitySlot({ owner: root, feature: commandFeatureId, localName: name,
      source: `/agent/${name}`, definition }));
    // The run-time snapshot carries the Root Scope's public resources, as the assembler builds it.
    const snapshot = { generation: 1, root, tree: new Map([[root, { id: root, instanceKey: 'root', packageName: 'app', packageRoot: defaultProjectRoot, children: [] }]]),
      config: new Map(), resources: new Map([[root, published]]), capabilities: new Map(slots.map(slot => [slot.id, slot])), projections: new Map() } as unknown as RuntimeSnapshot;
    const signal = new AbortController().signal;
    const message = new RuntimeMessage({ conversation: { endpoint: { adapter: 'root', id: 'root\0zhin.adapter\0qq' }, kind: 'group', id: 'group' },
      content: 'reset', endpointId: 'account', sender: { id: 'alice', roles: ['user'] } },
      { generation: snapshot.generation, snapshot, clientAdapter: 'qq', signal, reply: vi.fn() });
    // A caller's own `operation` factory that opens no resources at all.
    const operation = { signal, create: ({ signal: own }: { signal: AbortSignal }) => ({ signal: own, resources: undefined }) };
    const result = await new CommandIndex(slots, snapshot).dispatch({ input: 'reset', source: message, operation, locale: 'en' });
    expect(result).toMatchObject({ matched: true, status: 'executed', refused: true, refusalReason: 'direct_command_required' });
  });

  it('captures each real bootstrap source before formatting its headings', async () => {
    const root = await mkdtemp(join(tmpdir(), 'zhin-bootstrap-files-'));
    try {
      const agents = '# Rules\n## SOUL.md\nKeep these release instructions.';
      await writeFile(join(root, 'SOUL.md'), 'Main persona.');
      await writeFile(join(root, 'AGENTS.md'), agents);
      await installAgentHost({
        runtime: {} as never,
        im: {} as never,
        projectRoot: root,
        inference: inferenceFor(root),
      })(context(new Scope(rootPluginId())));
      expect(publishHost).toHaveBeenCalledWith(
        expect.objectContaining({
          bootstrapText: `## SOUL.md\nMain persona.\n\n## AGENTS.md\n${agents}`,
          contextFiles: [
            { path: 'SOUL.md', content: 'Main persona.' },
            { path: 'AGENTS.md', content: agents },
          ],
        })
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('reads BOT.md instead of AGENTS.md and picks up an edit on the next Root generation (#1250)', async () => {
    const root = await mkdtemp(join(tmpdir(), 'zhin-bootstrap-bot-'));
    const installAt = () => installAgentHost({
      runtime: {} as never,
      im: {} as never,
      projectRoot: root,
      inference: inferenceFor(root),
    })(context(new Scope(rootPluginId())));
    try {
      await writeFile(join(root, 'SOUL.md'), 'Main persona.');
      await writeFile(join(root, 'AGENTS.md'), 'Developer rules.');
      await writeFile(join(root, 'BOT.md'), 'Bot rules v1.');
      await installAt();
      expect(publishHost).toHaveBeenLastCalledWith(expect.objectContaining({
        bootstrapText: '## SOUL.md\nMain persona.\n\n## BOT.md\nBot rules v1.',
        contextFiles: [
          { path: 'SOUL.md', content: 'Main persona.' },
          { path: 'BOT.md', content: 'Bot rules v1.' },
        ],
      }));

      // A Root generation rebuild (what an edited root file triggers) re-runs the installer.
      await writeFile(join(root, 'BOT.md'), 'Bot rules v2.');
      await installAt();
      expect(publishHost).toHaveBeenLastCalledWith(expect.objectContaining({
        bootstrapText: '## SOUL.md\nMain persona.\n\n## BOT.md\nBot rules v2.',
      }));

      // Emptying BOT.md hands the slot back to AGENTS.md.
      await writeFile(join(root, 'BOT.md'), '  \n');
      await installAt();
      expect(publishHost).toHaveBeenLastCalledWith(expect.objectContaining({
        bootstrapText: '## SOUL.md\nMain persona.\n\n## AGENTS.md\nDeveloper rules.',
      }));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('ignores a data/BOT.md: only the project-root BOT.md replaces AGENTS.md (#1250)', async () => {
    const root = await mkdtemp(join(tmpdir(), 'zhin-bootstrap-data-bot-'));
    try {
      await mkdir(join(root, 'data'), { recursive: true });
      await writeFile(join(root, 'AGENTS.md'), 'Developer rules.');
      await writeFile(join(root, 'data', 'BOT.md'), 'Bot rules from data.');
      await installAgentHost({
        runtime: {} as never,
        im: {} as never,
        projectRoot: root,
        inference: inferenceFor(root),
      })(context(new Scope(rootPluginId())));
      expect(publishHost).toHaveBeenLastCalledWith(expect.objectContaining({
        bootstrapText: '## AGENTS.md\nDeveloper rules.',
        contextFiles: [{ path: 'AGENTS.md', content: 'Developer rules.' }],
      }));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('re-reads edited bootstrap files in place through its project file watch (#1250)', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'zhin-bootstrap-watch-')));
    try {
      await writeFile(join(root, 'AGENTS.md'), 'Rules v1');
      const watches: Array<{ patterns: readonly string[]; onChange(change: { files: readonly string[] }): void | Promise<void> }> = [];
      await installAgentHost({
        runtime: {} as never,
        im: {} as never,
        projectRoot: root,
        inference: inferenceFor(root),
      })({ ...(context(new Scope(rootPluginId())) as object), watchProjectFiles: (watch: (typeof watches)[number]) => { watches.push(watch); } } as never);
      expect(watches.map((watch) => watch.patterns)).toEqual([['SOUL.md', 'AGENTS.md', 'TOOLS.md', 'BOT.md']]);
      const published = publishHost.mock.calls.at(-1)?.[0] as {
        bootstrap(): { bootstrapContext: string; contextFiles?: readonly { path: string; content: string }[] };
      };
      expect(published.bootstrap().bootstrapContext).toBe('## AGENTS.md\nRules v1');

      await writeFile(join(root, 'AGENTS.md'), 'Rules v2');
      await watches[0]!.onChange({ files: [join(root, 'AGENTS.md')] });
      expect(published.bootstrap()).toEqual({
        bootstrapContext: '## AGENTS.md\nRules v2',
        contextFiles: [{ path: 'AGENTS.md', content: 'Rules v2' }],
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('re-reads an edited root BOT.md in place through the same watch (#1250)', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'zhin-bootstrap-bot-watch-')));
    try {
      await writeFile(join(root, 'AGENTS.md'), 'Developer rules.');
      await writeFile(join(root, 'BOT.md'), 'Bot rules v1.');
      const watches: Array<{ patterns: readonly string[]; onChange(change: { files: readonly string[] }): void | Promise<void> }> = [];
      await installAgentHost({
        runtime: {} as never,
        im: {} as never,
        projectRoot: root,
        inference: inferenceFor(root),
      })({ ...(context(new Scope(rootPluginId())) as object), watchProjectFiles: (watch: (typeof watches)[number]) => { watches.push(watch); } } as never);
      const watch = watches.find((entry) => entry.patterns.includes('BOT.md'));
      expect(watch).toBeDefined();
      const published = publishHost.mock.calls.at(-1)?.[0] as {
        bootstrap(): { bootstrapContext: string; contextFiles?: readonly { path: string; content: string }[] };
      };
      expect(published.bootstrap().bootstrapContext).toBe('## BOT.md\nBot rules v1.');

      await writeFile(join(root, 'BOT.md'), 'Bot rules v2.');
      await watch!.onChange({ files: [join(root, 'BOT.md')] });
      expect(published.bootstrap()).toEqual({
        bootstrapContext: '## BOT.md\nBot rules v2.',
        contextFiles: [{ path: 'BOT.md', content: 'Bot rules v2.' }],
      });

      // Emptying the root BOT.md hands the slot back to AGENTS.md, still without a new generation.
      await writeFile(join(root, 'BOT.md'), '  \n');
      await watch!.onChange({ files: [join(root, 'BOT.md')] });
      expect(published.bootstrap().bootstrapContext).toBe('## AGENTS.md\nDeveloper rules.');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('marks Agent persistence ready so the first turn does not wait for the timeout (#857)', async () => {
    const resources = new Scope(rootPluginId());
    await install()(context(resources));

    // Before the fix nothing opened the latch: this wait only settled when the
    // SessionSystem fallback timer fired (5 s in production) and logged a warning.
    vi.useFakeTimers();
    let settled = false;
    void agentRef.current!.waitForMemoryPersistence().then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps transient cards through rejected or reused Root outcomes and closes only its own committed replacement', async () => {
    const channel = createPluginEventChannel(),
      resources = new Scope(rootPluginId());
    await install()(context(resources, channel.events));
    const queue = agentRef.current!.toolApprovals;
    const card = queue.enqueue({
      toolName: 'group_kick',
      category: 'member',
      sessionKey: 'session',
      turnId: 'turn',
      args: {},
    });
    try {
      for (const [outcome, state] of [
        ['rejected', 'current'],
        ['cancelled', 'current'],
        ['unchanged', 'current'],
        ['committed', 'current'],
      ] as const) {
        await channel.dispatch('hmr.resume', {
          signal: new AbortController().signal,
          details: {
            trigger: 'source',
            changed: ['/fixture/other-slot.ts'],
            planned: { fullRoot: false, plugins: [], capabilities: [] },
            previousGeneration: 1,
            activeGeneration: 2,
            receiver: { owner: rootPluginId(), creationGeneration: 1, state },
            outcome,
            replaced: [],
          },
        });
        expect(queue.closed).toBe(false);
        expect(queue.get(card.id)?.status).toBe('pending');
      }
      await channel.dispatch('hmr.resume', {
        signal: new AbortController().signal,
        details: {
          trigger: 'manual',
          changed: [],
          planned: { fullRoot: true, plugins: [rootPluginId()], capabilities: [] },
          previousGeneration: 1,
          activeGeneration: 2,
          receiver: { owner: rootPluginId(), creationGeneration: 1, state: 'replaced' },
          outcome: 'committed',
          replaced: [rootPluginId()],
        },
      });
      expect(queue.closed).toBe(true);
      expect(queue.get(card.id)?.status).toBe('expired');
    } finally {
      queue.dispose();
      channel.dispose();
    }
  });

  it('keeps the committed approval queue visible while a real Root candidate is held and rejected', async () => {
    const project = await realpath(await mkdtemp(join(tmpdir(), 'zhin-approval-publication-')));
    await writeFile(
      join(project, 'package.json'),
      JSON.stringify({
        name: 'approval-fixture',
        zhin: { protocol: 1, type: 'plugin', entry: './plugin.ts' },
      })
    );
    await writeFile(join(project, 'plugin.ts'), '');
    const oldAgent = agentRef.current!;
    const candidateAgent = new ZhinAgent({ config: { sessions: { useDatabase: false } } });
    const replacementAgent = new ZhinAgent({ config: { sessions: { useDatabase: false } } });
    const runtime = new RootRuntime({
      projectRoot: project,
      config: { configVersion: 2, ai: { enabled: true, sessions: { useDatabase: false } } },
      environment: { name: 'test', mode: 'test', platform: 'node' },
      modules: {
        async load<T>() {
          return { default: definePlugin({ name: 'approval-fixture' }) } as T;
        },
        async close() {},
      },
      installResources: installAgentHost({
        runtime: {} as never,
        im: {} as never,
        projectRoot: project,
        inference: inferenceFor(project),
      }),
    });
    const call = (type = 'tool-approvals', data?: Record<string, string>) =>
      dispatchPluginConsoleRpcRequest(
        { type: `plugin.root.${type}`, ...(data ? { data } : {}) },
        {
          snapshots: runtime.snapshots,
          access: { unrestricted: true, permissions: [], roles: [] },
          hostRpc: (lease) => createHostToolApprovalConsoleRpc({ snapshots: runtime.snapshots, lease }),
        }
      );
    let release!: () => void, enter!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    let reload: Promise<unknown> | undefined;
    try {
      await runtime.start();
      expect(runtime.snapshot.resources.get(rootPluginId())?.has(agentToolApprovalQueueToken.id)).toBe(false);
      const card = oldAgent.toolApprovals.enqueue({
        toolName: 'group_kick',
        category: 'member',
        sessionKey: 'session',
        turnId: 'turn',
        args: { target: 'member' },
      });
      expect(await call()).toMatchObject({ status: 200, body: { data: { pending: [{ id: card.id }] } } });
      agentRef.current = candidateAgent;
      candidateGate.current = async () => {
        enter();
        await held;
      };
      vi.mocked(publishAgentToolFeatures).mockImplementationOnce(() => {
        throw new Error('candidate refused');
      });
      reload = runtime.reload();
      void reload.catch(() => undefined);
      await entered;
      expect(await call()).toMatchObject({ status: 200, body: { data: { pending: [{ id: card.id }] } } });
      release();
      await expect(reload).rejects.toThrow('candidate refused');
      expect(oldAgent.toolApprovals.closed).toBe(false);
      expect(candidateAgent.toolApprovals.closed).toBe(true);
      expect(await call()).toMatchObject({ status: 200, body: { data: { pending: [{ id: card.id }] } } });
      expect(await call('resolve-tool-approval', { id: card.id, decision: 'approve' })).toMatchObject({
        status: 200,
        body: { data: { id: card.id, status: 'approved' } },
      });
      expect(oldAgent.toolApprovals.consumeApproved('session', 'group_kick', { target: 'member' })?.id).toBe(
        card.id
      );
      expect(
        oldAgent.toolApprovals.consumeApproved('session', 'group_kick', { target: 'member' })
      ).toBeUndefined();
      const pending = oldAgent.toolApprovals.enqueue({
        toolName: 'group_kick',
        category: 'member',
        sessionKey: 'pending',
        turnId: 'pending',
        args: { target: 'other' },
      });
      const originalLease = runtime.snapshots.acquire();
      const settled = oldAgent.toolApprovals.wait(pending.id).finally(() => originalLease.release());
      agentRef.current = replacementAgent;
      await runtime.reload();
      await expect(settled).resolves.toBe('expired');
      expect(oldAgent.toolApprovals.get(pending.id)?.status).toBe('expired');
      expect(() =>
        oldAgent.toolApprovals.enqueue({
          toolName: 'group_kick',
          category: 'member',
          sessionKey: 'stale',
          turnId: 'stale',
          args: {},
        })
      ).toThrow(/closed/);
      expect(await call()).toMatchObject({ status: 200, body: { data: { pending: [] } } });
      const fresh = replacementAgent.toolApprovals.enqueue({
        toolName: 'group_kick',
        category: 'member',
        sessionKey: 'fresh',
        turnId: 'fresh',
        args: {},
      });
      expect(await call()).toMatchObject({ status: 200, body: { data: { pending: [{ id: fresh.id }] } } });
      await runtime.stop();
      expect(replacementAgent.toolApprovals.closed).toBe(true);
      expect(replacementAgent.toolApprovals.get(fresh.id)?.status).toBe('expired');
    } finally {
      release();
      await reload?.catch(() => undefined);
      await runtime.stop();
      oldAgent.toolApprovals.dispose();
      candidateAgent.toolApprovals.dispose();
      replacementAgent.toolApprovals.dispose();
      await oldAgent.dispose();
      await candidateAgent.dispose();
      await replacementAgent.dispose();
      await rm(project, { recursive: true, force: true });
    }
  });

  it('applies ai.budget on commit, restores the previous one on rollback and refuses a budget that does not parse', async () => {
    const { spend } = inferenceFor(defaultProjectRoot);
    const start = async (budget: unknown) => {
      const handlers: { activateNext(): Promise<void>; deactivateNext(): Promise<void> }[] = [];
      const resources = new Scope(rootPluginId());
      await install()({
        ...(context(resources) as Record<string, unknown>),
        handoff: { add: (handler: (typeof handlers)[number]) => handlers.push(handler) },
        config: { get: (key: string) => key === 'ai' ? { enabled: true, sessions: { useDatabase: false }, budget } : undefined },
      } as never);
      return handlers[0]!;
    };
    await (await start({ maxTokens: 10 })).activateNext();
    expect(spend.settings?.limit).toEqual({ tokens: 10 });
    const next = await start({ maxTokens: 20 });
    expect(spend.settings?.limit).toEqual({ tokens: 10 });
    await next.activateNext();
    expect(spend.settings?.limit).toEqual({ tokens: 20 });
    await next.deactivateNext();
    expect(spend.settings?.limit).toEqual({ tokens: 10 });
    await expect(start({ maxCosts: 5 })).rejects.toThrow('maxCosts');
  });

  it('auto-seeds initial inference graph from ai.plan.yml when the database graph is empty', async () => {
    const project = await realpath(await mkdtemp(join(tmpdir(), 'zhin-ai-plan-seed-')));
    try {
      await writeFile(
        join(project, 'ai.plan.yml'),
        [
          'version: 1',
          'services:',
          '  openai:',
          '    driver: openai',
          '    models:',
          '      gpt-4o:',
          '        id: gpt-4o',
          '        kinds: [language]',
          '        protocol: openai-chat',
          '        input: [text]',
          'accounts:',
          '  openai:',
          '    service: openai',
          '    auth:',
          '      method: api-key',
          '      source: env://AI_API_KEY',
          'profiles:',
          '  openai:gpt-4o:',
          '    account: openai',
          '    model: gpt-4o',
          'purposes:',
          '  chat:',
          '    profile: openai:gpt-4o',
          '',
        ].join('\n'),
        'utf8',
      );
      const inference = inferenceFor(project);
      expect(await inference.repository.readGraph({ rootId: inference.rootId })).toBeUndefined();
      const installer = installAgentHost({
        runtime: {} as never,
        im: {} as never,
        projectRoot: project,
        inference,
      });
      await installer(context(new Scope()));
      const seeded = await inference.repository.readGraph({ rootId: inference.rootId });
      expect(seeded).toBeDefined();
      expect(seeded?.revision).toBe(1);
      expect(Object.values(seeded?.services ?? {}).map(s => s.driver.id)).toEqual(['openai']);
    } finally {
      await rm(project, { recursive: true, force: true });
    }
  });

  it('converts an old-key write of ai.trigger.ambient.mode into purposes.ambient on the next generation (ADR 0066 review N4)', async () => {
    const project = await realpath(await mkdtemp(join(tmpdir(), 'zhin-ambient-trigger-')));
    try {
      await writeFile(join(project, 'ai.plan.yml'), [
        'version: 1',
        'services:', '  openai:', '    driver: openai', '    models:', '      gpt-4o:', '        id: gpt-4o', '        kinds: [language]', '        protocol: openai-chat', '        input: [text]',
        'accounts:', '  openai:', '    service: openai', '    auth:', '      method: api-key', '      source: env://AI_API_KEY',
        'profiles:', '  judge:', '    account: openai', '    model: gpt-4o',
        'purposes:', '  chat:', '    profile: judge', '  ambient: judge', '',
      ].join('\n'), 'utf8');
      const configFile = join(project, 'zhin.config.yml');
      await writeFile(configFile, 'ai:\n  enabled: true\n  sessions:\n    useDatabase: false\n  trigger:\n    ambient:\n      conversations: ["*"]\n      minConfidence: 0.75\n', 'utf8');
      const document = createConfigDocument(configFile);
      const inference = inferenceFor(project);
      // One Root generation: the installer composes with the configuration file's `ai`, then activates.
      const generation = async () => {
        const ai = ((await document.read()).document as { ai?: unknown }).ai;
        const activations: Array<{ activateNext(signal: AbortSignal): Promise<void> }> = [];
        const base = context(new Scope(rootPluginId())) as unknown as Record<string, unknown>;
        await installAgentHost({ runtime: {} as never, im: {} as never, projectRoot: project, inference })({
          ...base, handoff: { add: (handler: { activateNext(signal: AbortSignal): Promise<void> }) => activations.push(handler) },
          config: { get: (key: string) => (key === 'ai' ? ai : undefined) },
          admission: { onActivate: () => () => undefined },
        } as never);
        for (const handler of activations) await handler.activateNext?.(new AbortController().signal);
        return inference.repository.readGraph({ rootId: inference.rootId });
      };
      // Seeded ambient judge + yml threshold: the first generation migrates and keeps 0.75.
      const first = await generation();
      const judge = Object.values(first?.profiles ?? {})[0]!.id;
      expect(first?.purposes.ambient).toEqual({ profile: judge, minConfidence: 0.75 });
      // An older Console writes `ai.trigger.ambient.mode: shadow` through the configuration document (config:patch).
      const snapshot = await document.read();
      await (await document.prepare(snapshot, [{ op: 'set', path: ['ai', 'trigger', 'ambient', 'mode'], value: 'shadow' }])).commit();
      const second = await generation();
      expect(second?.purposes.ambient).toEqual({ profile: judge, minConfidence: 0.75, mode: 'shadow' });
      // The same file again on the next generation changes nothing.
      const third = await generation();
      expect(third?.revision).toBe(second?.revision);
    } finally {
      await rm(project, { recursive: true, force: true });
    }
  });
});
