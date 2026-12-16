import { describe, expect, it } from 'vitest';
import type { Client } from '@icqqjs/icqq';
import type { EndpointContentResolveContext } from 'zhin.js/adapter';
import type { ConversationMessage, ConversationReference } from '@zhin.js/im-contract';

import { IcqqContentResolver } from '../src/content-resolver.js';

const conversation = Object.freeze({
  endpoint: 'icqq:10000',
  kind: 'group' as const,
  id: '999999',
});

function createMessage(id: string, text = `msg-${id}`): ConversationMessage {
  return Object.freeze({
    ref: Object.freeze({ conversation, id }),
    segments: Object.freeze([Object.freeze({ type: 'text', data: Object.freeze({ text }) })]),
  });
}

function createMessageReference(id: string): ConversationReference {
  return Object.freeze({
    kind: 'message' as const,
    message: Object.freeze({ conversation, id }),
  });
}

function createResolveContext(): EndpointContentResolveContext {
  return {
    signal: new AbortController().signal,
    maxDepth: 2,
    maxEntries: 20,
  };
}

const dummyClient = {} as Client;

describe('IcqqContentResolver', () => {
  it('resolves remembered messages and returns not_found for unknown ids', async () => {
    const resolver = new IcqqContentResolver(dummyClient, { maxEntries: 10, ttlMs: 10_000, now: () => 0 });
    const msg = createMessage('m1', 'hello');
    resolver.remember('m1', msg);

    const hit = await resolver.port.resolve(createMessageReference('m1'), createResolveContext());
    expect(hit).toEqual({
      status: 'resolved',
      reference: createMessageReference('m1'),
      value: msg,
    });

    const miss = await resolver.port.resolve(createMessageReference('missing'), createResolveContext());
    expect(miss).toEqual({
      status: 'not_found',
      code: 'icqq_message_not_observed',
    });
  });

  it('evicts the least-recently-used entry when capacity is exceeded', async () => {
    const resolver = new IcqqContentResolver(dummyClient, { maxEntries: 2, ttlMs: 60_000, now: () => 1_000 });
    const m1 = createMessage('m1');
    const m2 = createMessage('m2');
    const m3 = createMessage('m3');

    resolver.remember('m1', m1);
    resolver.remember('m2', m2);
    resolver.remember('m3', m3);

    const ctx = createResolveContext();
    expect(await resolver.port.resolve(createMessageReference('m1'), ctx)).toEqual({
      status: 'not_found',
      code: 'icqq_message_not_observed',
    });
    expect(await resolver.port.resolve(createMessageReference('m2'), ctx)).toMatchObject({
      status: 'resolved',
      value: m2,
    });
    expect(await resolver.port.resolve(createMessageReference('m3'), ctx)).toMatchObject({
      status: 'resolved',
      value: m3,
    });
  });

  it('refreshes LRU recency on lookup so recently read entries are retained', async () => {
    const resolver = new IcqqContentResolver(dummyClient, { maxEntries: 2, ttlMs: 60_000, now: () => 1_000 });
    const m1 = createMessage('m1');
    const m2 = createMessage('m2');
    const m3 = createMessage('m3');
    const ctx = createResolveContext();

    resolver.remember('m1', m1);
    resolver.remember('m2', m2);

    // Touch m1 via lookup so m2 becomes the least-recently-used entry.
    expect(await resolver.port.resolve(createMessageReference('m1'), ctx)).toMatchObject({
      status: 'resolved',
      value: m1,
    });

    resolver.remember('m3', m3);

    expect(await resolver.port.resolve(createMessageReference('m2'), ctx)).toEqual({
      status: 'not_found',
      code: 'icqq_message_not_observed',
    });
    expect(await resolver.port.resolve(createMessageReference('m1'), ctx)).toMatchObject({
      status: 'resolved',
      value: m1,
    });
    expect(await resolver.port.resolve(createMessageReference('m3'), ctx)).toMatchObject({
      status: 'resolved',
      value: m3,
    });
  });

  it('refreshes LRU recency, payload, and TTL when remembering an existing id', async () => {
    let now = 0;
    const resolver = new IcqqContentResolver(dummyClient, { maxEntries: 2, ttlMs: 1_000, now: () => now });
    const m1Old = createMessage('m1', 'old');
    const m1New = createMessage('m1', 'new');
    const m2 = createMessage('m2');
    const m3 = createMessage('m3');
    const ctx = createResolveContext();

    resolver.remember('m1', m1Old);
    now = 500;
    resolver.remember('m2', m2);
    now = 800;
    // Re-writing m1 refreshes both its recency (ahead of m2) and its TTL (expires at 1800).
    resolver.remember('m1', m1New);
    resolver.remember('m3', m3);

    expect(await resolver.port.resolve(createMessageReference('m2'), ctx)).toEqual({
      status: 'not_found',
      code: 'icqq_message_not_observed',
    });

    // Past the original m1 TTL (1000), m1 is still valid because its write refreshed TTL to 1800.
    now = 1_200;
    expect(await resolver.port.resolve(createMessageReference('m1'), ctx)).toMatchObject({
      status: 'resolved',
      value: m1New,
    });
  });

  it('expires entries after TTL on lookup and removes them', async () => {
    let now = 1_000;
    const resolver = new IcqqContentResolver(dummyClient, { maxEntries: 10, ttlMs: 500, now: () => now });
    const m1 = createMessage('m1');
    const ctx = createResolveContext();

    resolver.remember('m1', m1);

    now = 1_499;
    expect(await resolver.port.resolve(createMessageReference('m1'), ctx)).toMatchObject({
      status: 'resolved',
      value: m1,
    });

    now = 1_500;
    expect(await resolver.port.resolve(createMessageReference('m1'), ctx)).toEqual({
      status: 'not_found',
      code: 'icqq_message_not_observed',
    });

    // Even if clock moves backwards after deletion, the expired entry was removed.
    now = 1_100;
    expect(await resolver.port.resolve(createMessageReference('m1'), ctx)).toEqual({
      status: 'not_found',
      code: 'icqq_message_not_observed',
    });
  });

  it('evicts expired entries before evicting still-valid LRU entries on overflow', async () => {
    let now = 0;
    const resolver = new IcqqContentResolver(dummyClient, { maxEntries: 2, ttlMs: 1_000, now: () => now });
    const m1 = createMessage('m1');
    const m2 = createMessage('m2');
    const m3 = createMessage('m3');
    const ctx = createResolveContext();

    resolver.remember('m1', m1); // expires at 1000
    now = 500;
    resolver.remember('m2', m2); // expires at 1500
    now = 800;
    // Lookup m1 moves it to MRU (order: m2, m1), while keeping m1's expiresAt = 1000.
    expect(await resolver.port.resolve(createMessageReference('m1'), ctx)).toMatchObject({
      status: 'resolved',
      value: m1,
    });

    now = 1_100;
    // m1 is now expired while m2 is still valid. Remembering m3 should evict expired m1 and keep m2.
    resolver.remember('m3', m3);

    expect(await resolver.port.resolve(createMessageReference('m1'), ctx)).toEqual({
      status: 'not_found',
      code: 'icqq_message_not_observed',
    });
    expect(await resolver.port.resolve(createMessageReference('m2'), ctx)).toMatchObject({
      status: 'resolved',
      value: m2,
    });
    expect(await resolver.port.resolve(createMessageReference('m3'), ctx)).toMatchObject({
      status: 'resolved',
      value: m3,
    });
  });

  it('does not retain entries when maxEntries or ttlMs is 0', async () => {
    const zeroCap = new IcqqContentResolver(dummyClient, { maxEntries: 0, ttlMs: 10_000, now: () => 0 });
    zeroCap.remember('m1', createMessage('m1'));
    expect(await zeroCap.port.resolve(createMessageReference('m1'), createResolveContext())).toEqual({
      status: 'not_found',
      code: 'icqq_message_not_observed',
    });

    const zeroTtl = new IcqqContentResolver(dummyClient, { maxEntries: 10, ttlMs: 0, now: () => 0 });
    zeroTtl.remember('m1', createMessage('m1'));
    expect(await zeroTtl.port.resolve(createMessageReference('m1'), createResolveContext())).toEqual({
      status: 'not_found',
      code: 'icqq_message_not_observed',
    });
  });

  it('enforces default capacity cap (2000) when constructed without options', async () => {
    const resolver = new IcqqContentResolver(dummyClient);
    for (let i = 0; i < 2_005; i += 1) {
      resolver.remember(`m-${i}`, createMessage(`m-${i}`));
    }

    const ctx = createResolveContext();
    expect(await resolver.port.resolve(createMessageReference('m-0'), ctx)).toEqual({
      status: 'not_found',
      code: 'icqq_message_not_observed',
    });
    expect(await resolver.port.resolve(createMessageReference('m-4'), ctx)).toEqual({
      status: 'not_found',
      code: 'icqq_message_not_observed',
    });
    expect(await resolver.port.resolve(createMessageReference('m-5'), ctx)).toMatchObject({
      status: 'resolved',
    });
    expect(await resolver.port.resolve(createMessageReference('m-2004'), ctx)).toMatchObject({
      status: 'resolved',
    });
  });
});
