import { describe, expect, it } from 'vitest';
import type { RuntimeMessageEvent, RuntimeSceneEventSignal } from '@zhin.js/core/runtime';
import { INBOX_TABLE_REACTION, type DatabaseHost } from '@zhin.js/plugin-runtime';
import { createConsoleEventHub } from '@zhin.js/host-http';
import {
  ConsoleMessageBindings,
  type ConsoleMessageRuntimePort,
} from '../../../src/instance/console/message-bindings.js';

function createMessageSource(): {
  readonly im: ConsoleMessageRuntimePort;
  readonly emit: (event: RuntimeMessageEvent) => void;
  readonly listenerCount: () => number;
} {
  const listeners = new Set<(event: RuntimeMessageEvent) => void>();
  return {
    im: {
      messageEvents: {
        subscribe(listener: (event: RuntimeMessageEvent) => void) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
      endpoints: { get: () => null },
    },
    emit(event) {
      for (const listener of listeners) listener(event);
    },
    listenerCount: () => listeners.size,
  };
}

const message: RuntimeMessageEvent = {
  direction: 'inbound',
  conversation: {
    endpoint: { id: 'root\0zhin.adapter\0sandbox', adapter: 'root' },
    kind: 'private',
    id: 'alice',
  },
  sender: { id: 'alice' },
  contentPreview: 'hello',
  timestamp: 1_700_000_000_000,
};

describe('ConsoleMessageBindings', () => {
  it('shares one subscription across overlapping generations and releases it at the last owner', () => {
    const hub = createConsoleEventHub({ runtimeId: 'message-bindings-test' });
    const source = createMessageSource();
    const bindings = new ConsoleMessageBindings({ hub });

    const releaseFirst = bindings.acquire(source.im);
    const releaseSecond = bindings.acquire(source.im);
    expect(source.listenerCount()).toBe(1);

    releaseFirst();
    expect(source.listenerCount()).toBe(1);
    source.emit(message);
    expect(hub.history({ after: 0 }).items).toHaveLength(1);

    releaseSecond();
    expect(source.listenerCount()).toBe(0);
    source.emit(message);
    expect(hub.history({ after: 0 }).items).toHaveLength(1);
  });
});

describe('ConsoleMessageBindings reactions', () => {
  it('pushes and records message reactions under the account name, keying the account itself by it', async () => {
    const hub = createConsoleEventHub({ runtimeId: 'message-reactions-test' });
    const sceneListeners = new Set<(signal: RuntimeSceneEventSignal) => void>();
    const inserted: Record<string, unknown>[] = [];
    const databaseHost = {
      models: new Map([[INBOX_TABLE_REACTION, { insert: async (row: Record<string, unknown>) => { inserted.push(row); } }]]),
    } as unknown as DatabaseHost;
    const bindings = new ConsoleMessageBindings({ hub, databaseHost });
    const source = createMessageSource();
    const release = bindings.acquire({
      ...source.im,
      endpoints: { get: () => ({ name: '10001' }) },
      sceneEvents: {
        subscribe(listener) {
          sceneListeners.add(listener);
          return () => sceneListeners.delete(listener);
        },
      },
    });
    const conversation = { endpoint: { id: 'root\0zhin.adapter\0bot', adapter: 'icqq' }, kind: 'group', id: '888' } as const;
    const emit = (actorId: string, operation: 'added' | 'removed') => {
      for (const listener of sceneListeners) listener({
        sequence: 1,
        selfIds: ['99999'],
        event: {
          type: 'message.reaction_changed', eventId: `e-${actorId}-${operation}`, conversation, timestamp: 5000,
          message: { conversation, id: 'm1' }, actor: { id: actorId, displayName: 'A' }, reaction: '66', operation,
        },
      });
    };
    emit('20002', 'added');
    emit('99999', 'removed');
    await Promise.resolve();

    const items = hub.history({ after: 0 }).items;
    expect(items.map(item => item.type)).toEqual(['message.reaction', 'message.reaction']);
    expect(items[0]!.data).toMatchObject({
      adapter: 'icqq', endpointKey: '10001', channelType: 'group', channelId: '888',
      messageId: 'm1', actor: { id: '20002', name: 'A' }, reaction: '66', operation: 'added', timestamp: 5000,
    });
    expect(items[1]!.data).toMatchObject({ actor: { id: '10001' }, operation: 'removed' });
    expect(inserted).toEqual([
      expect.objectContaining({ adapter: 'icqq', endpoint_id: '10001', channel_id: '888', channel_type: 'group', platform_message_id: 'm1', actor_id: '20002', actor_name: 'A', reaction: '66', operation: 'added', created_at: 5000 }),
      expect.objectContaining({ actor_id: '10001', operation: 'removed' }),
    ]);

    release();
    expect(sceneListeners.size).toBe(0);
  });
});
