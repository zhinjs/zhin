import { describe, expect, it } from 'vitest';
import {
  Adapter,
  AdapterIndex,
  adapterFeatureId,
  createEndpointSpecification,
  defineAdapter,
  endpointEventGatewayToken,
  endpointSpec,
  type Endpoint,
  type EndpointSendRequest,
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
import { ImRuntime, type IncomingMessage } from '../src/plugin-runtime/im/index.js';

class StatsEndpoint implements Endpoint {
  failSend = false;
  readonly sent: EndpointSendRequest[] = [];
  readonly [endpointSpec];

  constructor(readonly account: string, readonly nickname: string, readonly avatar: string) {
    const self = this;
    this[endpointSpec] = createEndpointSpecification(this, {
      start: () => undefined,
      open: () => undefined,
      close: () => undefined,
      stop: () => undefined,
      get transportState(): EndpointTransportState { return 'open'; },
      profile: {
        writableFields: [],
        get current() {
          return { nickname: self.nickname, avatar: self.avatar };
        },
        read: async () => ({ nickname: self.nickname, avatar: self.avatar }),
      },
      send: (request) => {
        if (self.failSend) throw new Error('send_failed');
        self.sent.push(request);
        return `msg-${self.sent.length}`;
      },
    });
  }

  receiveMessage(input: IncomingMessage) {
    return this[endpointSpec].events.emit('message.receive', input);
  }
}

class StatsAdapter extends Adapter<StatsEndpoint> {
  protected createEndpoint(config: Readonly<Record<string, unknown>>) {
    const id = String(config.id);
    return new StatsEndpoint(id, `Bot-${id}`, `https://example.com/${id}.png`);
  }
}

async function createRuntimeFixture() {
  const root = rootPluginId();
  const im = new ImRuntime();
  const adapter = new StatsAdapter();
  const slot = createCapabilitySlot({
    owner: root,
    feature: adapterFeatureId,
    localName: 'stats-adapter',
    source: '/fixture/adapter.ts',
    definition: defineAdapter({
      capabilities: ['inbound', 'outbound'],
      createAdapter: () => adapter,
    }),
  });
  const base: SnapshotState = {
    root,
    tree: new Map([[root, { id: root, instanceKey: 'root', packageName: '@zhin.js/adapter-stats', packageRoot: '/fixture', children: [] }]]),
    config: new Map([[root, { endpoints: [{ id: 'one' }, { id: 'two' }] }]]),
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
  const rows = adapter.list();
  const one = adapter.getEndpoint(rows[0]!.instanceId)!;
  const two = adapter.getEndpoint(rows[1]!.instanceId)!;
  return { im, index, store, one, two, close: async () => { await index.stop(); await store.close(); } };
}

describe('EndpointRuntime identity and messageStats', () => {
  it('forwards nickname, avatarUrl, connectedAt and tracks per-endpoint sent/received counts', async () => {
    const f = await createRuntimeFixture();
    try {
      const initialList = f.im.endpoints.list();
      expect(initialList).toHaveLength(2);
      const oneInit = initialList.find((row) => row.name === 'one')!;
      const twoInit = initialList.find((row) => row.name === 'two')!;

      expect(oneInit.nickname).toBe('Bot-one');
      expect(oneInit.avatarUrl).toBe('https://example.com/one.png');
      expect(oneInit.connectedAt).toBeTypeOf('number');
      expect(oneInit.messageStats).toEqual({ sent: 0, received: 0 });
      expect(twoInit.messageStats).toEqual({ sent: 0, received: 0 });

      // Receive 2 messages on endpoint "one"
      await f.one.receiveMessage({
        conversation: { kind: 'private', id: 'user-1' },
        sender: { id: 'user-1', name: 'Alice' },
        content: 'hello 1',
      });
      await f.one.receiveMessage({
        conversation: { kind: 'private', id: 'user-1' },
        sender: { id: 'user-1', name: 'Alice' },
        content: 'hello 2',
      });

      // Send 1 message on endpoint "one"
      await f.im.endpoints.send({
        adapter: 'stats',
        endpointKey: 'one',
        conversation: { kind: 'private', id: 'user-1' },
        content: 'reply 1',
      });

      // Failed send on endpoint "two" must not increment sent
      f.two.failSend = true;
      await expect(f.im.endpoints.send({
        adapter: 'stats',
        endpointKey: 'two',
        conversation: { kind: 'private', id: 'user-2' },
        content: 'will fail',
      })).rejects.toThrow();

      const oneDetail = f.im.endpoints.get('stats', 'one')!;
      const twoDetail = f.im.endpoints.get('stats', 'two')!;
      expect(oneDetail.nickname).toBe('Bot-one');
      expect(oneDetail.avatarUrl).toBe('https://example.com/one.png');
      expect(oneDetail.connectedAt).toBeTypeOf('number');
      expect(oneDetail.messageStats).toEqual({ sent: 1, received: 2 });
      expect(twoDetail.messageStats).toEqual({ sent: 0, received: 0 });
    } finally {
      await f.close();
    }
  });
});
