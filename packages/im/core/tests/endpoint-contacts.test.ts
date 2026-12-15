import { describe, expect, it, vi } from 'vitest';
import {
  Adapter,
  AdapterIndex,
  adapterFeatureId,
  createEndpointSpecification,
  defineAdapter,
  endpointEventGatewayToken,
  endpointSpec,
  type Endpoint,
  type EndpointManagement,
  type EndpointTransportState,
} from '@zhin.js/adapter';
import {
  SnapshotStore,
  createCapabilitySlot,
  createSnapshotView,
  rootPluginId,
  type FeatureId,
  type SnapshotState,
} from '@zhin.js/plugin-runtime';
import { ImRuntime } from '../src/plugin-runtime/im/index.js';

interface RosterEndpointConfig {
  readonly id: string;
  readonly online?: boolean;
  readonly management?: EndpointManagement;
}

class RosterEndpoint implements Endpoint {
  readonly [endpointSpec];

  constructor(private readonly cfg: RosterEndpointConfig) {
    this[endpointSpec] = createEndpointSpecification(this, {
      start: () => undefined,
      open: () => undefined,
      close: () => undefined,
      stop: () => undefined,
      send: () => 'ok',
      get transportState(): EndpointTransportState {
        return cfg.online === false ? 'stopped' : 'open';
      },
      ...(cfg.management ? { management: cfg.management } : {}),
    });
  }
}

class RosterAdapter extends Adapter<RosterEndpoint> {
  constructor(private readonly configs: ReadonlyMap<string, RosterEndpointConfig>) {
    super();
  }

  protected createEndpoint(config: Readonly<Record<string, unknown>>) {
    const id = String(config.id);
    return new RosterEndpoint(this.configs.get(id) ?? { id });
  }
}

async function createContactsFixture(configs: readonly RosterEndpointConfig[]) {
  const root = rootPluginId();
  const im = new ImRuntime();
  const byId = new Map(configs.map((c) => [c.id, c]));
  const adapter = new RosterAdapter(byId);
  const slot = createCapabilitySlot({
    owner: root,
    feature: adapterFeatureId,
    localName: 'roster-adapter',
    source: '/fixture/roster-adapter.ts',
    definition: defineAdapter({
      capabilities: ['inbound', 'outbound'],
      createAdapter: () => adapter,
    }),
  });
  const base: SnapshotState = {
    root,
    tree: new Map([[root, { id: root, instanceKey: 'root', packageName: '@zhin.js/adapter-roster', packageRoot: '/fixture', children: [] }]]),
    config: new Map([[root, { endpoints: configs.map((c) => ({ id: c.id })) }]]),
    resources: new Map([[root, new Map([[endpointEventGatewayToken.id, im.endpointEvents]])]]),
    capabilities: new Map([[slot.id, slot]]),
    projections: new Map(),
  };
  const view = createSnapshotView(0, base);
  const index = await AdapterIndex.create([slot], view, new AbortController().signal);
  const store = new SnapshotStore({
    ...base,
    projections: new Map<FeatureId, unknown>([[adapterFeatureId, index]]),
  });
  im.attach(store);
  await index.start();
  index.open();
  return {
    im,
    close: async () => {
      await index.stop();
      await store.close();
    },
  };
}

describe('EndpointRuntime contacts warmup', () => {
  it('populates contacts via non-blocking warmProfiles without blocking list()/get()', async () => {
    let resolveFriends!: (value: readonly { id: string }[]) => void;
    const listFriends = vi.fn(() => new Promise<readonly { id: string }[]>((resolve) => {
      resolveFriends = resolve;
    }));
    const listGroups = vi.fn(async () => [{ id: 'g1' }, { id: 'g2' }, { id: 'g3' }]);
    const listChannels = vi.fn(async () => [{ id: 'c1' }]);
    const offlineListFriends = vi.fn(async () => [{ id: 'f9' }]);

    const f = await createContactsFixture([
      {
        id: 'online-bot',
        online: true,
        management: { listFriends, listGroups, listChannels },
      },
      {
        id: 'offline-bot',
        online: false,
        management: { listFriends: offlineListFriends },
      },
    ]);

    try {
      // Trigger non-blocking warmup; list() returns immediately even while listFriends is still pending
      f.im.endpoints.warmProfiles();
      const before = f.im.endpoints.list();
      expect(before.find((row) => row.name === 'online-bot')?.contacts).toBeUndefined();
      expect(listFriends).toHaveBeenCalledTimes(1);
      expect(offlineListFriends).not.toHaveBeenCalled();

      // Calling warmProfiles() again while in-flight must not duplicate requests
      f.im.endpoints.warmProfiles();
      expect(listFriends).toHaveBeenCalledTimes(1);

      resolveFriends([{ id: 'f1' }, { id: 'f2' }]);
      await vi.waitFor(() => {
        expect(f.im.endpoints.list().find((row) => row.name === 'online-bot')?.contacts).toEqual({
          friends: 2,
          groups: 3,
          channels: 1,
        });
      });

      const detail = f.im.endpoints.get('roster', 'online-bot');
      expect(detail?.contacts).toEqual({ friends: 2, groups: 3, channels: 1 });
      expect(f.im.endpoints.get('roster', 'offline-bot')?.contacts).toBeUndefined();

      // Within TTL, another warmProfiles() must not re-fetch
      f.im.endpoints.warmProfiles();
      expect(listFriends).toHaveBeenCalledTimes(1);
    } finally {
      await f.close();
    }
  });

  it('silently catches partial roster failures and still publishes succeeded counts', async () => {
    const f = await createContactsFixture([
      {
        id: 'partial-bot',
        online: true,
        management: {
          listFriends: async () => [{ id: 'f1' }],
          listGroups: async () => { throw new Error('upstream timeout'); },
          listChannels: async () => [{ id: 'c1' }, { id: 'c2' }],
        },
      },
    ]);

    try {
      f.im.endpoints.warmProfiles();
      await vi.waitFor(() => {
        expect(f.im.endpoints.get('roster', 'partial-bot')?.contacts).toEqual({
          friends: 1,
          channels: 2,
        });
      });
    } finally {
      await f.close();
    }
  });
});
