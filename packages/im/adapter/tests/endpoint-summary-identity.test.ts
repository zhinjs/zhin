import { describe, expect, it } from 'vitest';
import {
  createCapabilitySlot,
  createSnapshotView,
  rootPluginId,
  type SnapshotState,
} from '@zhin.js/plugin-runtime';
import {
  Adapter,
  AdapterIndex,
  adapterFeatureId,
  createEndpointSpecification,
  defineAdapter,
  endpointEventGatewayToken,
  endpointSpec,
  type Endpoint,
  type EndpointEventGateway,
  type EndpointTransportState,
} from '../src/index.js';

class SummaryTestEndpoint implements Endpoint {
  state: EndpointTransportState = 'open';
  nativeNickname?: string;
  nativeAvatar?: string;
  readonly [endpointSpec];

  constructor() {
    const self = this;
    this[endpointSpec] = createEndpointSpecification(this, {
      start: () => undefined,
      open: () => undefined,
      close: () => undefined,
      stop: () => undefined,
      send: () => 'ok',
      get transportState() { return self.state; },
      profile: {
        writableFields: [],
        get current() {
          return {
            ...(self.nativeNickname !== undefined ? { nickname: self.nativeNickname } : {}),
            ...(self.nativeAvatar !== undefined ? { avatar: self.nativeAvatar } : {}),
          };
        },
        read: async () => ({}),
      },
    });
  }
}

class SummaryTestAdapter extends Adapter<SummaryTestEndpoint> {
  readonly endpoints: SummaryTestEndpoint[] = [];
  protected createEndpoint() {
    const endpoint = new SummaryTestEndpoint();
    this.endpoints.push(endpoint);
    return endpoint;
  }
}

async function createIndex(config: Record<string, unknown> = {}) {
  const root = rootPluginId();
  const adapter = new SummaryTestAdapter();
  const slot = createCapabilitySlot({
    owner: root,
    feature: adapterFeatureId,
    localName: 'summary-test',
    source: '/fixture/adapter.ts',
    definition: defineAdapter({
      capabilities: ['inbound', 'outbound'],
      createAdapter: () => adapter,
    }),
  });
  const noopGateway: EndpointEventGateway = {
    receive: () => undefined,
  };
  const state: SnapshotState = {
    root,
    tree: new Map([[root, { id: root, instanceKey: 'root', packageName: 'fixture', packageRoot: '/fixture', children: [] }]]),
    config: new Map([[root, config]]),
    resources: new Map([[root, new Map([[endpointEventGatewayToken.id, noopGateway]])]]),
    capabilities: new Map([[slot.id, slot]]),
    projections: new Map(),
  };
  const view = createSnapshotView(0, state);
  const index = await AdapterIndex.create([slot], view, new AbortController().signal);
  return { adapter, index };
}

describe('AdapterIndex.describe identity and connectedAt', () => {
  it('exposes nickname and avatarUrl from SelfProfile and tracks connectedAt across lifecycle transitions', async () => {
    const { adapter, index } = await createIndex({
      nickname: 'ConfigBot',
      profile: { avatar: 'https://example.com/config.png' },
    });
    try {
      // Before start/open: not connected, so connectedAt is absent.
      const before = index.describe()[0]!;
      expect(before.connected).toBe(false);
      expect(before.connectedAt).toBeUndefined();
      expect(before.nickname).toBe('ConfigBot');
      expect(before.avatarUrl).toBe('https://example.com/config.png');

      // Start & open: becomes connected and records connectedAt.
      const startedBefore = Date.now();
      await index.start();
      index.open();
      const startedAfter = Date.now();

      const online = index.describe()[0]!;
      expect(online.connected).toBe(true);
      expect(online.connectedAt).toBeTypeOf('number');
      expect(online.connectedAt!).toBeGreaterThanOrEqual(startedBefore);
      expect(online.connectedAt!).toBeLessThanOrEqual(startedAfter);

      // Native profile overrides configured defaults.
      const endpoint = adapter.endpoints[0]!;
      endpoint.nativeNickname = 'LiveBot';
      endpoint.nativeAvatar = 'https://example.com/live.png';
      const withNative = index.describe()[0]!;
      expect(withNative.nickname).toBe('LiveBot');
      expect(withNative.avatarUrl).toBe('https://example.com/live.png');
      // Stable connectedAt while remaining connected.
      expect(withNative.connectedAt).toBe(online.connectedAt);

      // Disconnect clears connectedAt; reconnect sets a fresh connectedAt.
      endpoint.state = 'reconnecting';
      const reconnecting = index.describe()[0]!;
      expect(reconnecting.connected).toBe(false);
      expect(reconnecting.connectedAt).toBeUndefined();

      const reconnectBefore = Date.now();
      endpoint.state = 'open';
      const reconnected = index.describe()[0]!;
      expect(reconnected.connected).toBe(true);
      expect(reconnected.connectedAt).toBeTypeOf('number');
      expect(reconnected.connectedAt!).toBeGreaterThanOrEqual(reconnectBefore);

      // Close & reopen without an intermediate describe() still refreshes connectedAt.
      await index.close();
      await new Promise((resolve) => setTimeout(resolve, 10));
      const reopenBefore = Date.now();
      index.open();
      const reopened = index.describe()[0]!;
      expect(reopened.connected).toBe(true);
      expect(reopened.connectedAt).toBeTypeOf('number');
      expect(reopened.connectedAt!).toBeGreaterThanOrEqual(reopenBefore);
      expect(reopened.connectedAt!).toBeGreaterThan(reconnected.connectedAt!);

      // Close clears connectedAt.
      await index.close();
      const closed = index.describe()[0]!;
      expect(closed.connected).toBe(false);
      expect(closed.connectedAt).toBeUndefined();
    } finally {
      await index.stop();
    }
  });
});
