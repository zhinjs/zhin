import { describe, expect, it } from 'vitest';
import { BiliApiError } from '../src/api.js';
import { createBilibiliConsoleRpc } from '../src/console.js';
import { getBiliState, getBiliSubs } from '../src/store.js';
import page, { meta } from '../pages/index/index.js';
import { harness } from './fixtures.js';

const group = { endpoint: { adapter: 'sandbox', id: 'bot' }, kind: 'group', id: 'g1' };

function setup(config = {}) {
  const h = harness(config);
  const rpc = createBilibiliConsoleRpc(h.runtime);
  const call = { signal: new AbortController().signal, runtime: { owner: 'root/bilibili', generation: 1, operator: true } as never };
  const invoke = async (method: string, input: Record<string, unknown> = {}) =>
    await rpc.methods.get(method)!.handler(input as never, call) as Record<string, unknown>;
  return { ...h, invoke };
}

describe('bilibili Console RPC', () => {
  it('subscribes, changes, lists and removes a creator', async () => {
    const { invoke, db, watcher } = setup();
    expect(await invoke('subscribe', { uid: 'https://space.bilibili.com/1', kinds: 'live', conversation: JSON.stringify(group), locale: 'en' }))
      .toEqual({ ok: true, created: true, uname: '测试UP' });
    const [row] = await getBiliSubs(db)!.select();
    expect(row).toMatchObject({ uid: '1', uname: '测试UP', kinds: 'live', creator_id: 'console', locale: 'en', channel_type: 'group', channel_id: 'g1' });

    // Subscribing again changes what is pushed instead of adding a row.
    expect(await invoke('subscribe', { uid: '1', kinds: 'all', conversation: group })).toMatchObject({ created: false });
    expect(await getBiliSubs(db)!.select()).toHaveLength(1);

    await getBiliState(db)!.insert({ uid: '1', live_status: 1 });
    const status = await invoke('status');
    expect(status).toMatchObject({ canPush: true, subscriptionCount: 1, upCount: 1, liveCount: 1, lastSuccessAt: '', checkHealth: 'pending' });
    const listed = (status.subscriptions as Record<string, unknown>[])[0]!;
    expect(listed).toMatchObject({ uid: '1', kinds: 'all', liveState: 'live', conversation: { id: 'g1' } });

    expect(await invoke('update', { id: listed.id, kinds: 'dynamic' })).toEqual({ ok: true });
    expect((await getBiliSubs(db)!.select())[0]).toMatchObject({ kinds: 'dynamic' });

    let forgotten = '';
    watcher.forget = (uid: string) => { forgotten = uid; };
    expect(await invoke('unsubscribe', { id: listed.id })).toEqual({ ok: true });
    expect(await getBiliSubs(db)!.select()).toEqual([]);
    expect(await getBiliState(db)!.select()).toEqual([]);
    expect(forgotten).toBe('1');
    await expect(invoke('unsubscribe', { id: listed.id })).rejects.toMatchObject({ code: 'not_found' });
  });

  it('rejects bad input, unknown creators and the per-chat limit', async () => {
    const { invoke, client } = setup({ maxPerChannel: 1 });
    await expect(invoke('subscribe', { uid: 'abc', conversation: group })).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(invoke('subscribe', { uid: '1', kinds: 'video', conversation: group })).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(invoke('subscribe', { uid: '1', conversation: { ...group, threadId: 't' } })).rejects.toMatchObject({ code: 'invalid_input' });
    client.card = new BiliApiError('not_found', 'missing');
    await expect(invoke('subscribe', { uid: '9', conversation: group })).rejects.toMatchObject({ code: 'not_found' });
    client.card = { uid: '1', name: 'A' };
    await invoke('subscribe', { uid: '1', conversation: group });
    await expect(invoke('subscribe', { uid: '2', conversation: group })).rejects.toMatchObject({ code: 'conflict' });
  });

  it('lists a legacy row without a target but refuses to edit it', async () => {
    const { invoke, db } = setup();
    await getBiliSubs(db)!.insert({ uid: '5', uname: 'Old', kinds: 'all', adapter_name: 'sandbox', endpoint_id: 'bot', channel_type: 'group', channel_id: 'g9', target_json: null });
    const status = await invoke('status');
    const row = (status.subscriptions as Record<string, unknown>[])[0]!;
    expect(row).toMatchObject({ conversation: null, targetState: 'legacy', liveState: 'unknown', place: 'sandbox / group / g9' });
    await expect(invoke('update', { id: row.id, kinds: 'live' })).rejects.toMatchObject({ code: 'conflict' });
    await expect(invoke('unsubscribe', { id: row.id })).rejects.toMatchObject({ code: 'conflict' });
  });

  it('marks live state only for watched creators and keeps the language on re-subscribe', async () => {
    const { invoke, db } = setup();
    await invoke('subscribe', { uid: '1', kinds: 'dynamic', conversation: group });
    await getBiliState(db)!.insert({ uid: '1', live_status: 1 });
    let status = await invoke('status');
    expect(status).toMatchObject({ liveCount: 0, pushMode: 'on', subscriptions: [{ liveState: 'unwatched' }] });
    await invoke('subscribe', { uid: '1', kinds: 'all', conversation: group, locale: 'en' });
    expect((await getBiliSubs(db)!.select())[0]).toMatchObject({ kinds: 'all', locale: 'en' });
    await getBiliState(db)!.update({ live_status: 2 }).where({ uid: '1' });
    status = await invoke('status');
    expect(status).toMatchObject({ liveCount: 0, subscriptions: [{ liveState: 'replay' }] });
    await getBiliSubs(db)!.insert({ uid: '7', kinds: 'all', adapter_name: 'a', endpoint_id: 'b', channel_type: 'group', channel_id: 'c', target_json: '{bad' });
    status = await invoke('status');
    expect((status.subscriptions as Record<string, unknown>[]).find((row) => row.uid === '7')).toMatchObject({ targetState: 'corrupt', liveState: 'unknown' });
    const off = setup({ live: false, dynamic: false });
    expect(await off.invoke('status')).toMatchObject({ pushMode: 'off' });
  });

  it('declares the page', () => {
    expect(meta).toMatchObject({ requiredPermissions: ['bilibili:read'] });
    const spec = (page as unknown as { spec: { actions: readonly { name: string }[]; sections: readonly { rowActions?: readonly { name: string }[] }[] } }).spec;
    expect(spec.actions.map((action) => action.name)).toEqual(['subscribe']);
    expect(spec.sections[0]!.rowActions!.map((action) => action.name)).toEqual(['update', 'unsubscribe']);
  });
});
