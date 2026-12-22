import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Adapter,
  AdapterIndex,
  AdapterManagementError,
  adapterFeatureId,
  createEndpointSpecification,
  defineAdapter,
  endpointEventGatewayToken,
  endpointSpec,
  type Endpoint,
  type EndpointDesiredRepository,
  type EndpointDesiredSnapshot,
} from '@zhin.js/adapter';
import { CommandIndex, commandFeatureId, defineCommand } from '@zhin.js/command';
import {
  SnapshotStore,
  childPluginId,
  createCapabilitySlot,
  createSnapshotView,
  rootPluginId,
  type CapabilityId,
  type CapabilitySlot,
  type FeatureId,
  type PluginId,
  type SnapshotState,
} from '@zhin.js/kernel';
import { Message } from '../../src/plugin-runtime/im/contracts.js';
import {
  MessageDispatcher,
  defaultCommandPrefixResolver,
} from '../../src/plugin-runtime/im/message-dispatcher.js';

class TestEndpoint implements Endpoint {
  readonly connect = vi.fn(async () => undefined);
  readonly disconnect = vi.fn(async () => undefined);
  readonly [endpointSpec] = createEndpointSpecification(this, {
    start: () => this.connect(),
    open() {},
    close() {},
    stop: () => this.disconnect(),
    send: async () => 'mid-1',
  });
}

class TestAdapter extends Adapter<TestEndpoint> {
  readonly created: TestEndpoint[] = [];
  protected createEndpoint(): TestEndpoint {
    const endpoint = new TestEndpoint();
    this.created.push(endpoint);
    return endpoint;
  }
}

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function createPrefixFixture(options: {
  readonly yamlConfig: Record<string, unknown>;
  readonly initialPersisted?: (adapterId: CapabilityId) => EndpointDesiredSnapshot;
  readonly noDatabase?: boolean;
}) {
  const root = rootPluginId();
  const owner = childPluginId(root, 'qq');
  const adapter = new TestAdapter();
  const adapterSlot = createCapabilitySlot({
    owner,
    feature: adapterFeatureId,
    localName: 'qq',
    source: '/qq/adapters/qq/index.ts',
    definition: defineAdapter({ capabilities: ['inbound', 'outbound'], createAdapter: () => adapter }),
  });
  const ping = createCapabilitySlot({
    owner: root,
    feature: commandFeatureId,
    localName: 'ping',
    source: '/commands/ping/index.ts',
    definition: defineCommand({ execute: () => 'pong' }),
  });
  let saved = options.initialPersisted ? structuredClone(options.initialPersisted(adapterSlot.id)) : undefined;
  const repository: EndpointDesiredRepository = {
    load: vi.fn(async () => (saved ? structuredClone(saved) : undefined)),
    compareAndSet: vi.fn(async (_id, expected, endpoints, commitId) => {
      if ((saved?.revision ?? null) !== expected) throw new AdapterManagementError('conflict', 'conflict');
      saved = structuredClone({ revision: (expected ?? 0) + 1, endpoints, ...(commitId ? { commitId } : {}) });
      return structuredClone(saved);
    }),
  };
  const state: SnapshotState = {
    root,
    tree: new Map([
      [root, { id: root, instanceKey: 'root', packageName: '@test/root', packageRoot: '/project', children: [owner] }],
      [owner, { id: owner, instanceKey: 'qq', packageName: '@test/qq', packageRoot: '/qq', parent: root, children: [] }],
    ]),
    config: new Map<PluginId, unknown>([[root, {}], [owner, options.yamlConfig]]),
    resources: new Map<PluginId, Map<string, unknown>>([
      [root, new Map()],
      [owner, new Map([[endpointEventGatewayToken.id, { receive: async () => undefined }]])],
    ]) as SnapshotState['resources'],
    capabilities: new Map<CapabilityId, CapabilitySlot>([[adapterSlot.id, adapterSlot], [ping.id, ping]]),
    projections: new Map(),
  };
  const base = createSnapshotView(1, state);
  const index = await AdapterIndex.create(
    [adapterSlot],
    base,
    new AbortController().signal,
    options.noDatabase ? {} : { repository },
  );
  await index.activate(new AbortController().signal);
  const snapshot = createSnapshotView(1, {
    ...state,
    projections: new Map<FeatureId, unknown>([
      [adapterFeatureId, index],
      [commandFeatureId, new CommandIndex([ping], base)],
    ]),
  });
  const store = new SnapshotStore({
    ...state,
    projections: snapshot.projections as SnapshotState['projections'],
  });
  cleanup.push(() => store.close(), () => index.stop());

  const makeMessage = (canonicalId: CapabilityId, content: string, endpointId?: string, activeSnapshot = snapshot) => new Message(
    {
      conversation: {
        endpoint: { id: String(canonicalId), adapter: 'qq' },
        kind: 'group',
        id: 'group-1',
      },
      content,
      ...(endpointId ? { endpointId } : {}),
    },
    { generation: activeSnapshot.generation, snapshot: activeSnapshot, reply: async () => ({ status: 'sent' as const }) },
  );

  return { root, owner, adapter, adapterSlot, index, store, snapshot, state, makeMessage };
}

describe('defaultCommandPrefixResolver · DB desired config precedence (#account-commandPrefix)', () => {
  it('prefers DB-persisted commandPrefix (including explicit empty string) over YAML config and updates live without restart', async () => {
    const f = await createPrefixFixture({
      yamlConfig: {
        commandPrefix: '/',
        endpoints: [
          { id: 'bot-a', commandPrefix: '#' },
          { id: 'bot-b' },
        ],
      },
      initialPersisted: (adapterId) => ({
        revision: 1,
        endpoints: [
          {
            instanceId: 'inst-a',
            canonicalId: `${adapterId}~inst-a` as CapabilityId,
            endpointId: 'bot-a',
            revision: 1,
            desiredEnabled: true,
            config: { id: 'bot-a', commandPrefix: '!' },
          },
          {
            instanceId: 'inst-b',
            canonicalId: `${adapterId}~inst-b` as CapabilityId,
            endpointId: 'bot-b',
            revision: 1,
            desiredEnabled: true,
            config: { id: 'bot-b', commandPrefix: '' },
          },
          {
            instanceId: 'inst-c',
            canonicalId: `${adapterId}~inst-c` as CapabilityId,
            endpointId: 'bot-c',
            revision: 1,
            desiredEnabled: true,
            config: { id: 'bot-c' },
          },
        ],
      }),
    });

    const idA = f.index.resolve(String(f.owner), 'bot-a')!;
    const idB = f.index.resolve(String(f.owner), 'bot-b')!;
    const idC = f.index.resolve(String(f.owner), 'bot-c')!;

    // bot-a: DB "!" overrides YAML entry "#" and top-level "/".
    expect(defaultCommandPrefixResolver(f.makeMessage(idA, '!ping'), f.snapshot)).toBe('!');
    await expect(new MessageDispatcher().dispatch(f.makeMessage(idA, '!ping'), f.snapshot))
      .resolves.toMatchObject({ matched: true, value: 'pong' });
    await expect(new MessageDispatcher().dispatch(f.makeMessage(idA, '#ping'), f.snapshot))
      .resolves.toMatchObject({ matched: false });

    // bot-b: DB "" explicitly disables prefix requirement even when YAML top-level has "/".
    expect(defaultCommandPrefixResolver(f.makeMessage(idB, 'ping'), f.snapshot)).toBe('');
    await expect(new MessageDispatcher().dispatch(f.makeMessage(idB, 'ping'), f.snapshot))
      .resolves.toMatchObject({ matched: true, value: 'pong' });
    await expect(new MessageDispatcher().dispatch(f.makeMessage(idB, '/ping'), f.snapshot))
      .resolves.toMatchObject({ matched: false });

    // bot-c: DB commandPrefix is unset -> falls back to YAML top-level "/".
    expect(defaultCommandPrefixResolver(f.makeMessage(idC, '/ping'), f.snapshot)).toBe('/');
    await expect(new MessageDispatcher().dispatch(f.makeMessage(idC, '/ping'), f.snapshot))
      .resolves.toMatchObject({ matched: true, value: 'pong' });

    // Live patch via patchConfiguration updates resolved prefix immediately without disconnecting endpoint.
    const liveA = f.adapter.getEndpoint('inst-a')!;
    await f.adapter.patchConfiguration('inst-a', f.adapter.revision, { commandPrefix: '$' });
    expect(liveA.disconnect).not.toHaveBeenCalled();
    expect(defaultCommandPrefixResolver(f.makeMessage(idA, '$ping'), f.snapshot)).toBe('$');
    await expect(new MessageDispatcher().dispatch(f.makeMessage(idA, '$ping'), f.snapshot))
      .resolves.toMatchObject({ matched: true, value: 'pong' });

    // Clearing DB override via null falls back to YAML entry "#".
    await f.adapter.patchConfiguration('inst-a', f.adapter.revision, { commandPrefix: null });
    expect(defaultCommandPrefixResolver(f.makeMessage(idA, '#ping'), f.snapshot)).toBe('#');
  });

  it('uses DB commandPrefix for Console-added accounts even when YAML owner config is absent', async () => {
    const f = await createPrefixFixture({
      yamlConfig: {},
      initialPersisted: (adapterId) => ({
        revision: 1,
        endpoints: [
          {
            instanceId: 'inst-console',
            canonicalId: `${adapterId}~inst-console` as CapabilityId,
            endpointId: 'console-bot',
            revision: 1,
            desiredEnabled: true,
            origin: 'console',
            config: { id: 'console-bot', commandPrefix: '%' },
          },
        ],
      }),
    });
    const stateWithoutOwnerConfig: SnapshotState = {
      ...f.state,
      config: new Map([[f.root, {}]]),
      projections: f.snapshot.projections as SnapshotState['projections'],
    };
    const noOwnerConfigSnapshot = createSnapshotView(2, stateWithoutOwnerConfig);
    const id = f.index.resolve(String(f.owner), 'console-bot')!;
    expect(defaultCommandPrefixResolver(f.makeMessage(id, '%ping', 'console-bot', noOwnerConfigSnapshot), noOwnerConfigSnapshot)).toBe('%');
  });

  it('tracks live YAML config updates when adapter has no persisted snapshot yet (revision === null)', async () => {
    const f = await createPrefixFixture({
      yamlConfig: {
        commandPrefix: '/',
        endpoints: [{ id: 'bot-a' }],
      },
      noDatabase: true,
    });
    const id = f.index.resolve(String(f.owner), 'bot-a')!;
    expect(defaultCommandPrefixResolver(f.makeMessage(id, '/ping'), f.snapshot)).toBe('/');

    const updatedConfig = new Map<PluginId, unknown>([
      [f.root, {}],
      [f.owner, { commandPrefix: '!', endpoints: [{ id: 'bot-a' }] }],
    ]);
    const nextSnapshot = createSnapshotView(2, {
      ...f.state,
      config: updatedConfig,
      projections: f.snapshot.projections as SnapshotState['projections'],
    });
    const nextIndex = f.index.prepareConfigUpdate(nextSnapshot, [f.owner])!;
    expect(nextIndex).toBeDefined();
    const effectiveSnapshot = createSnapshotView(2, {
      ...f.state,
      config: updatedConfig,
      projections: new Map<FeatureId, unknown>([
        [adapterFeatureId, nextIndex],
        [commandFeatureId, f.snapshot.projections.get(commandFeatureId)],
      ]),
    });
    expect(defaultCommandPrefixResolver(f.makeMessage(id, '!ping', 'bot-a', effectiveSnapshot), effectiveSnapshot)).toBe('!');
  });
});

describe('clicked quick replies', () => {
  it.each(['', '/'])('runs the command text next to an action segment with command prefix %j', async (commandPrefix) => {
    const f = await createPrefixFixture({ yamlConfig: { commandPrefix, endpoints: [{ id: 'bot-a' }] }, noDatabase: true });
    const id = f.index.resolve(String(f.owner), 'bot-a')!;
    const payload = `${commandPrefix}ping`;
    const click = new Message({
      conversation: { endpoint: { id: String(id), adapter: 'qq' }, kind: 'group', id: 'group-1' },
      content: payload, segments: [{ type: 'action', data: { id: 'reply-1', payload } }, { type: 'text', data: { text: payload } }], endpointId: 'bot-a',
    }, { generation: f.snapshot.generation, snapshot: f.snapshot, reply: async () => ({ status: 'sent' as const }) });
    const dispatcher = new MessageDispatcher();
    expect(dispatcher.routesToCommand(click, f.snapshot)).toBe(true);
    await expect(dispatcher.dispatch(click, f.snapshot)).resolves.toMatchObject({ matched: true, value: 'pong' });
  });

  it('runs no command for a plain callback without text', async () => {
    const f = await createPrefixFixture({ yamlConfig: { endpoints: [{ id: 'bot-a' }] }, noDatabase: true });
    const id = f.index.resolve(String(f.owner), 'bot-a')!;
    const click = new Message({
      conversation: { endpoint: { id: String(id), adapter: 'qq' }, kind: 'group', id: 'group-1' },
      content: 'ping', segments: [{ type: 'action', data: { id: 'b', payload: 'ping' } }], endpointId: 'bot-a',
    }, { generation: f.snapshot.generation, snapshot: f.snapshot, reply: async () => ({ status: 'sent' as const }) });
    await expect(new MessageDispatcher().dispatch(click, f.snapshot)).resolves.toMatchObject({ matched: false });
  });
});
