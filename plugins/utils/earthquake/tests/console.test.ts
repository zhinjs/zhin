import { describe, expect, it, vi } from 'vitest';
import { resolveEarthquakeConfig } from '../src/config.js';
import { createEarthquakeConsoleRpc, consoleMagnitude, consoleRegions } from '../src/console.js';
import { EarthquakeService, type PushSender } from '../src/service.js';
import { createMemoryState, SubscriptionStore, subscriptionKey } from '../src/subscriptions.js';
import page, { meta } from '../pages/index/index.js';
import {
  createRoutedFetch,
  jsonResponse,
  MIRROR_URL,
  NOW,
  OFFICIAL_URL,
  SICHUAN_USGS,
  statusResponse,
  USGS_URL,
  usgsBody,
} from './fixtures.js';

function setup(usgs: () => Response = () => statusResponse(503), maxSubscriptions = 10) {
  const fetch = createRoutedFetch({
    [MIRROR_URL]: () => statusResponse(503),
    [OFFICIAL_URL]: () => statusResponse(503),
    [USGS_URL]: usgs,
  });
  const config = resolveEarthquakeConfig({ maxRetries: 0, sources: ['usgs'], maxSubscriptions });
  const store = new SubscriptionStore(createMemoryState(), { maxSubscriptions });
  const push = vi.fn<PushSender>(async () => undefined);
  const service = new EarthquakeService({
    config,
    store,
    push,
    deps: { fetch, sleep: async () => undefined, now: () => NOW, random: () => 0 },
  });
  const rpc = createEarthquakeConsoleRpc(service);
  const call = { signal: new AbortController().signal, runtime: { owner: 'root/earthquake', generation: 1, operator: true } as never };
  const invoke = async (method: string, input: Record<string, unknown> = {}) =>
    await rpc.methods.get(method)!.handler(input as never, call) as Record<string, unknown>;
  return { service, store, invoke };
}

const group = { endpoint: { adapter: 'sandbox', id: 'bot' }, kind: 'group', id: 'g1' };

describe('earthquake Console RPC', () => {
  it('subscribes a picked conversation, edits and removes it', async () => {
    const { store, invoke } = setup();
    expect(await invoke('subscribe', { conversation: JSON.stringify(group), minMagnitude: '4.5', regions: '四川、云南 四川' }))
      .toEqual({ ok: true, created: true });
    const [saved] = await store.list();
    expect(saved).toMatchObject({ adapter: 'sandbox', endpointKey: 'bot', conversationKind: 'group', conversationId: 'g1', minMagnitude: 4.5, regions: ['四川', '云南'], createdBy: 'console' });
    expect(saved!.target).toMatchObject({ kind: 'group', id: 'g1' });
    expect(saved!.locale).toBe('zh-CN');

    const status = await invoke('status');
    expect(status).toMatchObject({
      canPush: true,
      subscriptionCount: 1,
      subscriptions: [{ id: subscriptionKey(saved!), minMagnitude: 4.5, regions: '四川 云南', conversation: { id: 'g1' } }],
      sources: [{ id: 'usgs', state: 'pending' }],
      lastPollAt: '',
      lastPollNewEvents: null,
    });

    const id = subscriptionKey(saved!);
    expect(await invoke('update', { id, minMagnitude: 6, regions: '' })).toEqual({ ok: true });
    expect((await store.list())[0]).toMatchObject({ minMagnitude: 6, regions: [] });
    expect(await invoke('unsubscribe', { id })).toEqual({ ok: true });
    expect(await store.list()).toEqual([]);
    await expect(invoke('unsubscribe', { id })).rejects.toMatchObject({ code: 'not_found' });
    await expect(invoke('update', { id, minMagnitude: 5 })).rejects.toMatchObject({ code: 'not_found' });
  });

  it('uses the default magnitude and reports the limit and bad input', async () => {
    const { store, invoke } = setup(undefined, 1);
    await invoke('subscribe', { conversation: group });
    expect((await store.list())[0]).toMatchObject({ minMagnitude: 5, regions: [] });
    // The same conversation again replaces its filters instead of hitting the limit.
    expect(await invoke('subscribe', { conversation: group, minMagnitude: 3 })).toEqual({ ok: true, created: false });
    await expect(invoke('subscribe', { conversation: { ...group, id: 'g2' } })).rejects.toMatchObject({ code: 'conflict' });
    await expect(invoke('subscribe', { conversation: '{bad' })).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(invoke('subscribe', { conversation: { ...group, threadId: 't' } })).rejects.toMatchObject({ code: 'invalid_input' });
    expect(() => consoleMagnitude('11', 5)).toThrow(/0 到 10/u);
    expect(consoleMagnitude('M5.25', 5)).toBe(5.3);
    expect(() => consoleRegions('a b c d e f')).toThrow(/5/u);
  });

  it('subscribes with an English alert language', async () => {
    const { store, invoke } = setup();
    await invoke('subscribe', { conversation: group, locale: 'en' });
    expect((await store.list())[0]!.locale).toBe('en');
  });

  it('refuses to edit or remove a legacy row without an exact target', async () => {
    const { store, invoke } = setup();
    const legacy = { adapter: 'sandbox', endpointKey: 'bot', conversationKind: 'group' as const, conversationId: 'old', minMagnitude: 5, regions: [], createdBy: 'u1', createdAt: '' };
    await store.upsert(legacy);
    const id = subscriptionKey(legacy);
    const status = await invoke('status');
    expect(status.subscriptions).toMatchObject([{ id, conversation: null, place: 'sandbox / group / old' }]);
    await expect(invoke('update', { id, minMagnitude: 6 })).rejects.toMatchObject({ code: 'conflict' });
    await expect(invoke('unsubscribe', { id })).rejects.toMatchObject({ code: 'conflict' });
    expect(await store.list()).toHaveLength(1);
  });

  it('does not bring back a subscription removed while it was edited', async () => {
    const { store } = setup();
    await store.upsert({ target: undefined, adapter: 'a', endpointKey: 'b', conversationKind: 'group', conversationId: 'c', minMagnitude: 5, regions: [], createdBy: '', createdAt: '' });
    const id = subscriptionKey((await store.list())[0]!);
    const [removed, updated] = await Promise.all([store.remove(id), store.updateExisting(id, { minMagnitude: 6, regions: [] })]);
    expect(removed).toBe(true);
    expect(updated).toBe(false);
    expect(await store.list()).toEqual([]);
  });

  it('shows source health, the last poll and recent quakes', async () => {
    const { invoke, service } = setup(() => jsonResponse(usgsBody([SICHUAN_USGS])));
    await service.poll();
    const status = await invoke('status');
    expect(status).toMatchObject({ sources: [{ id: 'usgs', state: 'ok' }], sourceAttention: 0, lastPollStatus: 'ok' });
    expect(status.lastPollAt).toBe(new Date(NOW).toISOString());
    const recent = await invoke('recent', { hours: '24', minMagnitude: '3' });
    expect(recent).toMatchObject({ ok: true, total: 1, shown: 1 });
    expect(String(recent.list)).toMatch(/M\d\.\d/u);
    await expect(invoke('recent', { hours: '0' })).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('reports a failing source', async () => {
    const { invoke, service } = setup();
    await service.poll();
    const status = await invoke('status');
    expect(status.sourceAttention).toBe(1);
    expect(status.lastPollStatus).toBe('failed');
    await expect(invoke('recent')).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('declares the page', () => {
    expect(meta).toMatchObject({ requiredPermissions: ['earthquake:read'] });
    const spec = (page as unknown as { spec: { actions: readonly { name: string }[]; sections: readonly { id: string; rowActions?: readonly { name: string }[] }[] } }).spec;
    expect(spec.actions.map((action) => action.name)).toEqual(['subscribe', 'recent']);
    expect(spec.sections.map((section) => section.id)).toEqual(['subscriptions', 'sources']);
    expect(spec.sections[0]!.rowActions!.map((action) => action.name)).toEqual(['update', 'unsubscribe']);
  });
});
