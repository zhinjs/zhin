import { expect, it, vi } from 'vitest';
import { createHttpHost } from '@zhin.js/host-http/node';
import { capabilityId, featureId, rootPluginId } from 'zhin.js';
import { createEndpointHarness, createTestEventGateway } from '../../test-utils/endpoint.js';
import { LarkEndpoint } from '../src/endpoint.js';
import { resolveLarkConfig, type LarkMessage } from '../src/protocol.js';

it('keeps senderless Lark events and messages without inventing an unknown person or querying that person’s roles', async () => {
  const http = createHttpHost({ host: '127.0.0.1', port: 0 }), receive = vi.fn(async (_message: unknown) => undefined);
  const fetch = vi.fn(async () => ({ ok: true, status: 200, text: async () => '', json: async () => ({ code: 0, tenant_access_token: 'synthetic-token', expire: 7200 }) }));
  const harness = await createEndpointHarness(() => new LarkEndpoint({ id: capabilityId(rootPluginId(), featureId('zhin.adapter'), 'lark'), config: resolveLarkConfig({ id: 'synthetic', appId: 'synthetic-app', appSecret: 'synthetic-secret' }), http, fetch }), { gateway: createTestEventGateway({ receive }), operations: ['recall', 'reaction'] });
  try {
    await harness.start(); harness.open(); fetch.mockClear();
    const event: LarkMessage = { message_id: 'native-message', chat_id: 'actual-group', chat_type: 'group', message_type: 'text', content: '{"text":"senderless"}' };
    harness.endpoint.admit(event); await vi.waitFor(() => expect(receive).toHaveBeenCalledTimes(1));
    const message = receive.mock.calls[0]![0] as Record<string, unknown>;
    expect(message).toMatchObject({ content: 'senderless', conversation: { kind: 'group', id: 'actual-group' } }); expect(message.event).toBe(event);
    expect(message).not.toHaveProperty('sender'); expect(fetch).not.toHaveBeenCalled();
  } finally { await harness.stop(); await http.close(); }
});

// An @ of someone else in a group is not an @ of the bot: the bot's own open_id is compared.
it('marks a group message as mentioning the bot only when the bot itself is @-ed', async () => {
  const http = createHttpHost({ host: '127.0.0.1', port: 0 }), receive = vi.fn(async (_message: unknown) => undefined);
  const fetch = vi.fn(async (url: string) => ({ ok: true, status: 200, text: async () => '',
    json: async () => (String(url).endsWith('/bot/v3/info') ? { code: 0, bot: { open_id: 'ou_bot' } } : { code: 0, tenant_access_token: 'synthetic-token', expire: 7200 }) }));
  const harness = await createEndpointHarness(() => new LarkEndpoint({ id: capabilityId(rootPluginId(), featureId('zhin.adapter'), 'lark'), config: resolveLarkConfig({ id: 'synthetic', appId: 'synthetic-app', appSecret: 'synthetic-secret' }), http, fetch }), { gateway: createTestEventGateway({ receive }), operations: ['recall', 'reaction'] });
  try {
    await harness.start(); harness.open();
    const base: LarkMessage = { chat_id: 'actual-group', chat_type: 'group', message_type: 'text', content: '{"text":"hi"}' };
    harness.endpoint.admit({ ...base, message_id: 'm1', mentions: [{ key: '@_user_1', id: { open_id: 'ou_someone' } }] });
    await vi.waitFor(() => expect(receive).toHaveBeenCalledTimes(1));
    harness.endpoint.admit({ ...base, message_id: 'm2', mentions: [{ key: '@_user_1', id: { open_id: 'ou_someone' } }, { key: '@_user_2', id: { open_id: 'ou_bot' } }] });
    await vi.waitFor(() => expect(receive).toHaveBeenCalledTimes(2));
    harness.endpoint.admit({ ...base, message_id: 'm3', mentions: [{ key: '@_all' }] });
    await vi.waitFor(() => expect(receive).toHaveBeenCalledTimes(3));
    const mentioned = receive.mock.calls.map(([message]) => (message as { mentioned?: boolean }).mentioned === true);
    expect(mentioned).toEqual([false, true, false]);
    // Looked up once and cached.
    expect(fetch.mock.calls.filter(([url]) => String(url).endsWith('/bot/v3/info'))).toHaveLength(1);
  } finally { await harness.stop(); await http.close(); }
});

// cubic #1451: a failed bot open_id lookup is logged (status / platform code only), not silently swallowed.
it('logs a failed bot open_id lookup and falls back to the old any-@ rule', async () => {
  const { getAdapterLogger } = await import('@zhin.js/logger');
  const warn = vi.spyOn(getAdapterLogger('lark', 'lookup-fails'), 'warn');
  const http = createHttpHost({ host: '127.0.0.1', port: 0 }), receive = vi.fn(async (_message: unknown) => undefined);
  const fetch = vi.fn(async (url: string) => String(url).endsWith('/bot/v3/info')
    ? { ok: false, status: 403, text: async () => '', json: async () => ({ code: 99991672, msg: 'no permission' }) }
    : { ok: true, status: 200, text: async () => '', json: async () => ({ code: 0, tenant_access_token: 'synthetic-token', expire: 7200 }) });
  const harness = await createEndpointHarness(() => new LarkEndpoint({ id: capabilityId(rootPluginId(), featureId('zhin.adapter'), 'lark'), config: resolveLarkConfig({ id: 'lookup-fails', appId: 'synthetic-app', appSecret: 'synthetic-secret' }), http, fetch }), { gateway: createTestEventGateway({ receive }), operations: ['recall', 'reaction'] });
  try {
    await harness.start(); harness.open();
    harness.endpoint.admit({ chat_id: 'actual-group', chat_type: 'group', message_type: 'text', content: '{"text":"hi"}', message_id: 'm1', mentions: [{ key: '@_user_1', id: { open_id: 'ou_someone' } }] });
    await vi.waitFor(() => expect(receive).toHaveBeenCalledTimes(1));
    expect((receive.mock.calls[0]![0] as { mentioned?: boolean }).mentioned).toBe(true);
    const line = warn.mock.calls.map(([text]) => String(text)).find(text => text.includes('lark_bot_open_id_lookup_failed'));
    expect(line).toBe('lark_bot_open_id_lookup_failed | httpStatus: 403 | platformCode: 99991672');
  } finally { warn.mockRestore(); await harness.stop(); await http.close(); }
});
