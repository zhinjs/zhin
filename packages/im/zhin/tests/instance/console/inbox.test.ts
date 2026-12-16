import { describe, expect, it } from 'vitest';
import { dispatchExtendedConsoleRpc } from '@zhin.js/host-http';
import type { RuntimeMessageEvent } from '@zhin.js/core/runtime';
import {
  INBOX_TABLE_MESSAGE,
  INBOX_TABLE_REQUEST,
  type DatabaseHost,
  type DatabaseHostModel,
} from '@zhin.js/plugin-runtime';
import {
  buildInboxMessageRow,
  conversationToInboxChannel,
  InboxMessageRecorder,
  type InboxRuntimePort,
} from '../../../src/instance/console/inbox.js';

/** 内存假 DatabaseHost：行存 Map，select/insert/update 按 where 等值匹配。 */
function fakeDatabaseHost(tableNames: string[]): {
  host: DatabaseHost;
  rows: Map<string, Record<string, unknown>[]>;
} {
  const rows = new Map<string, Record<string, unknown>[]>();
  let nextId = 1;
  const match = (row: Record<string, unknown>, query: Record<string, unknown>) =>
    Object.entries(query).every(([key, value]) => row[key] === value);
  const host = {
    dialect: 'sqlite',
    started: true,
    define(name: string) {
      if (!rows.has(name)) rows.set(name, []);
    },
    tables: () => [...rows.keys()],
    models: {
      get(name: string): DatabaseHostModel | undefined {
        const table = rows.get(name);
        if (!table) return undefined;
        return {
          insert: async (row: Record<string, unknown>) => {
            table.push({ id: nextId++, ...row });
          },
          select: () => ({
            where: async (query: Record<string, unknown>) =>
              table.filter((row) => match(row, query)),
            then: (onfulfilled?: ((value: Record<string, unknown>[]) => unknown) | null) =>
              Promise.resolve(table).then(onfulfilled),
          }),
          delete: () => ({
            where: async (query: Record<string, unknown>) => {
              const before = table.length;
              for (let index = table.length - 1; index >= 0; index -= 1) {
                if (match(table[index]!, query)) table.splice(index, 1);
              }
              return before - table.length;
            },
          }),
          update: (patch: Record<string, unknown>) => ({
            where: async (query: Record<string, unknown>) => {
              let count = 0;
              for (const row of table) {
                if (match(row, query)) {
                  Object.assign(row, patch);
                  count += 1;
                }
              }
              return count;
            },
          }),
        } as DatabaseHostModel;
      },
    },
  } as unknown as DatabaseHost;
  for (const name of tableNames) rows.set(name, []);
  return { host, rows };
}

function fakeIm(endpointId?: string): { readonly im: InboxRuntimePort } {
  return {
    im: {
      endpoints: { get: () => (endpointId ? { name: endpointId } : null) },
    },
  };
}

const capabilityId = 'root\0zhin.adapter\0icqq';

function inboundEvent(overrides: Partial<RuntimeMessageEvent> = {}): RuntimeMessageEvent {
  return {
    direction: 'inbound',
    conversation: {
      endpoint: { id: capabilityId, adapter: 'icqq' },
      kind: 'group',
      id: '888',
    },
    sender: { id: '10001' },
    contentPreview: 'hello',
    messageId: 'm-1',
    timestamp: 1_700_000_000_000,
    ...overrides,
  };
}

describe('conversationToInboxChannel', () => {
  it('maps group / private kinds and group/guild parents', () => {
    expect(conversationToInboxChannel({
      endpoint: { id: capabilityId, adapter: 'icqq' }, kind: 'group', id: '888',
    })).toEqual({
      channelType: 'group', channelId: '888', parentType: null, parentId: null,
    });
    expect(conversationToInboxChannel({
      endpoint: { id: capabilityId, adapter: 'icqq' }, kind: 'private', id: '10001',
    })).toEqual({
      channelType: 'private', channelId: '10001', parentType: null, parentId: null,
    });
    expect(conversationToInboxChannel({
      endpoint: { id: capabilityId, adapter: 'icqq' }, kind: 'private', id: '2',
      parent: { kind: 'group', id: '100' },
    })).toEqual({
      channelType: 'private', channelId: '2', parentType: 'group', parentId: '100',
    });
    expect(conversationToInboxChannel({
      endpoint: { id: capabilityId, adapter: 'icqq' }, kind: 'channel', id: 'c-1',
      parent: { kind: 'channel', id: 'g-1' },
    })).toEqual({
      channelType: 'channel', channelId: 'c-1', parentType: 'guild', parentId: 'g-1',
    });
  });
});

describe('buildInboxMessageRow', () => {
  const resolveEndpoint = () => '1234';

  it('maps inbound events: sender is the platform user', () => {
    const row = buildInboxMessageRow(inboundEvent(), resolveEndpoint);
    expect(row).toEqual({
      direction: 'inbound', endpoint_adapter_id: 'k1:icqq',
      endpoint_capability_id: 'k1:root%00zhin.adapter%00icqq', thread_id: null, query_version: 1,
      adapter: 'icqq',
      endpoint_id: '1234',
      platform_message_id: 'm-1',
      channel_id: '888',
      channel_type: 'group',
      channel_name: null,
      channel_parent_type: null,
      channel_parent_id: null,
      sender_id: '10001',
      sender_name: null,
      sender_payload: '{}',
      content: 'hello',
      raw: JSON.stringify({ $console: 'zhin.message-observation/1', direction: 'inbound', conversation: inboundEvent().conversation }),
      created_at: 1_700_000_000_000,
    });
  });

  it('keeps the inbound sender avatar in sender_payload (never for outbound rows)', () => {
    const avatar = 'https://cdn.example.test/u/10001.png';
    expect(buildInboxMessageRow(inboundEvent({ sender: { id: '10001', avatar } }), resolveEndpoint).sender_payload)
      .toBe(JSON.stringify({ avatar }));
    expect(buildInboxMessageRow(inboundEvent({ direction: 'outbound', sender: { id: '10001', avatar } }), resolveEndpoint).sender_payload)
      .toBe('{}');
  });

  it('maps outbound events: sender is the endpoint itself', () => {
    const rendering = { forms: ['text'] as const, fallbacks: ['interactive_text_policy'] as const };
    const row = buildInboxMessageRow(
      inboundEvent({ direction: 'outbound', sender: undefined, messageId: undefined, rendering }),
      resolveEndpoint,
    );
    expect(row.sender_id).toBe('1234');
    expect(row.platform_message_id).toBe('local:1700000000000');
    expect(JSON.parse(String(row.raw))).toMatchObject({ direction: 'outbound', rendering });
  });

  it('stores the canonical platform independently of expanded capability encoding', () => {
    const row = buildInboxMessageRow(inboundEvent({
      conversation: {
        endpoint: {id: 'root\0zhin.adapter\0sandbox~local-console', adapter: 'sandbox'},
        kind: 'private', id: 'local-user',
      },
    }), () => 'local-console');
    expect(row).toMatchObject({adapter: 'sandbox', endpoint_id: 'local-console'});
  });

  it('maps group-parented private conversations to private channel with group parent', () => {
    const row = buildInboxMessageRow(
      inboundEvent({
        conversation: {
          endpoint: { id: capabilityId, adapter: 'icqq' },
          kind: 'private',
          id: '2',
          parent: { kind: 'group', id: '100' },
        },
      }),
      resolveEndpoint,
    );
    expect(row.channel_type).toBe('private');
    expect(row.channel_id).toBe('2');
    expect(row.channel_parent_type).toBe('group');
    expect(row.channel_parent_id).toBe('100');
  });
});

describe('InboxMessageRecorder', () => {
  it('writes inbound and outbound events into unified_inbox_message', async () => {
    const { host, rows } = fakeDatabaseHost([INBOX_TABLE_MESSAGE]);
    const { im } = fakeIm('1234');
    const recorder = new InboxMessageRecorder(im, host);

    recorder.record(inboundEvent());
    recorder.record(inboundEvent({ direction: 'outbound', sender: undefined, timestamp: 1_700_000_000_001 }));
    await new Promise((resolve) => setTimeout(resolve, 0));

    const table = rows.get(INBOX_TABLE_MESSAGE)!;
    expect(table).toHaveLength(2);
    expect(table[0]).toMatchObject({
      adapter: 'icqq', endpoint_id: '1234', sender_id: '10001', channel_id: '888',
    });
    expect(table[1]).toMatchObject({ sender_id: '1234' });
  });

  it('does not cache an unresolved display name and retries canonical lookup', async () => {
    const { host, rows } = fakeDatabaseHost([INBOX_TABLE_MESSAGE]);
    let endpointId: string | null = null;
    let getEndpointCalls = 0;
    const im = {
      endpoints: {
        get: () => {
          getEndpointCalls += 1;
          return endpointId ? { name: endpointId } : null;
        },
      },
    } satisfies InboxRuntimePort;
    const recorder = new InboxMessageRecorder(im, host);

    // 启动早期名称未解析：留空，不把内部 ID 当展示名称缓存。
    recorder.record(inboundEvent({ timestamp: 1_700_000_000_000 }));
    // endpoint 上线后：应解析出 live 名而不是被固化的回退值。
    endpointId = '8596238';
    recorder.record(inboundEvent({ timestamp: 1_700_000_000_001 }));
    // 命中后写缓存：之后即使 getEndpoint 不再可用也用缓存值。
    endpointId = null;
    recorder.record(inboundEvent({ timestamp: 1_700_000_000_002 }));
    await new Promise((resolve) => setTimeout(resolve, 0));

    const table = rows.get(INBOX_TABLE_MESSAGE)!;
    expect(table.map((row) => row.endpoint_id)).toEqual(['', '8596238', '8596238']);
    expect(getEndpointCalls).toBe(2);
  });

  it('end-to-end: the stored sender avatar comes back on inbox.messages', async () => {
    const { host } = fakeDatabaseHost([INBOX_TABLE_MESSAGE]);
    const recorder = new InboxMessageRecorder(fakeIm('1234').im, host);
    const avatar = 'https://cdn.example.test/u/10001.png';
    recorder.record(inboundEvent({ sender: { id: '10001', name: '张三', avatar } }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const result = await dispatchExtendedConsoleRpc(
      'inbox.messages',
      { adapter: 'icqq', endpointKey: '1234', channelId: '888', channelType: 'group' },
      { fullScope: true, projectRoot: '/tmp/project', databaseHost: { models: host.models } },
    );
    const data = (result as { data: { messages: Record<string, unknown>[] } }).data;
    expect(data.messages[0]!.sender).toEqual({ id: '10001', name: '张三', avatar });
  });

  it('end-to-end: rows written by the recorder are readable via console-rpc-extended', async () => {
    const { host, rows } = fakeDatabaseHost([INBOX_TABLE_MESSAGE, INBOX_TABLE_REQUEST]);
    const { im } = fakeIm('1234');
    const recorder = new InboxMessageRecorder(im, host);
    recorder.record(inboundEvent());
    await new Promise((resolve) => setTimeout(resolve, 0));

    rows.get(INBOX_TABLE_REQUEST)!.push({
      id: 1,
      adapter: 'icqq',
      endpoint_id: '1234',
      platform_request_id: 'flag-1',
      type: 'friend',
      scene_type: null,
      scene_id: '10001',
      sub_type: null,
      actor_id: '10001',
      actor_name: '张三',
      comment: '加个好友',
      created_at: 1_700_000_000_000,
      resolved: 0,
      resolved_at: null,
      consumed: 0,
      consumed_at: null,
    });

    const ctx = {
      fullScope: true,
      projectRoot: '/tmp/project',
      databaseHost: { models: host.models },
    };

    const messages = await dispatchExtendedConsoleRpc(
      'inbox.messages',
      { adapter: 'icqq', endpointKey: '1234', channelId: '888', channelType: 'group' },
      ctx,
    );
    expect(messages).toHaveProperty('data');
    const messageData = (messages as { data: { messages: Record<string, unknown>[]; inboxEnabled: boolean } }).data;
    expect(messageData.inboxEnabled).toBe(true);
    expect(messageData.messages).toHaveLength(1);
    expect(messageData.messages[0]).toMatchObject({
      platformMessageId: 'm-1',
      sender: { id: '10001' },
      content: 'hello',
      channel: { id: '888', type: 'group' },
    });

    const requests = await dispatchExtendedConsoleRpc(
      'request.list',
      { adapter: 'icqq', endpointKey: '1234' },
      ctx,
    );
    const requestData = (requests as { data: { requests: Record<string, unknown>[] } }).data;
    expect(requestData.requests).toHaveLength(1);
    expect(requestData.requests[0]).toMatchObject({
      platformRequestId: 'flag-1',
      actor: { id: '10001', name: '张三' },
    });

    // consumed 写路径端到端：标记后行 consumed=1
    const consumed = await dispatchExtendedConsoleRpc(
      'request.consumed',
      { rowIds: [1] },
      ctx,
    );
    expect(consumed).toEqual({ data: { success: true, updated: 1 } });
    expect(rows.get(INBOX_TABLE_REQUEST)![0]).toMatchObject({ consumed: 1 });
  });
});

it('records a runtime-added account display name while preserving its complete canonical scene identity', async () => {
  const { Adapter, AdapterIndex, adapterFeatureId, createEndpointSpecification, defineAdapter, endpointSpec, endpointEventGatewayToken } = await import('@zhin.js/adapter');
  const { ImRuntime } = await import('@zhin.js/core/runtime');
  const { SnapshotStore, createCapabilitySlot, createSnapshotView, rootPluginId } = await import('@zhin.js/plugin-runtime');
  const { MemoryDesiredRepository } = await import('../../../../../../plugins/adapters/test-utils/desired-repository.js');
  const root = rootPluginId(), im = new ImRuntime();
  class TestEndpoint {
    readonly [endpointSpec] = createEndpointSpecification(this, { start() {}, open() {}, close() {}, stop() {}, send: () => 'sent' });
  }
  class TestAdapter extends Adapter<TestEndpoint> { protected createEndpoint() { return new TestEndpoint(); } }
  const adapter = new TestAdapter();
  const slot = createCapabilitySlot({ owner: root, feature: adapterFeatureId, localName: 'icqq', source: '/fixture/adapters/icqq/index.ts',
    definition: defineAdapter({ capabilities: ['outbound'], createAdapter: () => adapter }) });
  const state = { root, tree: new Map([[root, { id: root, instanceKey: 'root', packageName: '@zhin.js/adapter-icqq', packageRoot: '/fixture', children: [] }]]),
    config: new Map(), capabilities: new Map([[slot.id, slot]]), projections: new Map(),
    resources: new Map([[root, new Map([[endpointEventGatewayToken.id, im.endpointEvents]])]]) };
  const index = await AdapterIndex.create([slot], createSnapshotView(0, state), new AbortController().signal,
    { repository: new MemoryDesiredRepository() });
  const snapshots = new SnapshotStore({ ...state, projections: new Map([[adapterFeatureId, index]]) });
  im.attach(snapshots);
  try {
    await index.start(new AbortController().signal);
    await adapter.add(adapter.revision, { endpointId: '8596238', config: { id: '8596238' } });
    const account = adapter.list()[0]!;
    expect(account.canonicalId).toContain(account.instanceId);
    expect(account.instanceId).not.toBe('8596238');
    const { host, rows } = fakeDatabaseHost([INBOX_TABLE_MESSAGE]);
    const recorder = new InboxMessageRecorder(im, host);
    recorder.record(inboundEvent({ direction: 'outbound', conversation: {
      endpoint: { adapter: 'icqq', id: account.canonicalId }, kind: 'channel', id: 'room',
      parent: { kind: 'channel', id: 'guild' }, threadId: 'topic',
    } }));
    await vi.waitFor(() => expect(rows.get(INBOX_TABLE_MESSAGE)).toHaveLength(1));
    expect(rows.get(INBOX_TABLE_MESSAGE)![0]).toMatchObject({ adapter: 'icqq', endpoint_id: '8596238', sender_id: '8596238',
      endpoint_capability_id: `k1:${encodeURIComponent(account.canonicalId)}`, endpoint_adapter_id: 'k1:icqq',
      channel_parent_id: 'guild', thread_id: 'k1:topic' });
    expect(adapter.list()[0]!.started).toBe(false);
  } finally { await index.stop(); await snapshots.close(); }
});
