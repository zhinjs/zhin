import { createEndpointHarness, createTestEventGateway, createTestEndpointEventGateway } from '../../test-utils/endpoint.js';
import { capabilityId, featureId, rootPluginId } from 'zhin.js';
import { LarkEndpoint } from '../src/endpoint.js';
import { formatOutboundBody, resolveLarkConfig } from '../src/protocol.js';

it('encodes ordered text, share title/description/url and native callback buttons', () => {
  const body = formatOutboundBody([
    { type: 'text', data: { text: '**bold** & < >' } },
    { type: 'share', data: { title: 'Zhin', description: '描述', url: 'https://zhin.dev' } },
    { type: 'keyboard', data: { rows: [[{ id: 'confirm', label: '确认', payload: 'accbtn:123' }]] } },
  ]);
  expect(body.msg_type).toBe('interactive');
  expect(JSON.parse(body.content).elements).toEqual([
    { tag: 'div', text: { tag: 'plain_text', content: '**bold** & < >' } },
    { tag: 'div', text: { tag: 'plain_text', content: 'Zhin' } },
    { tag: 'div', text: { tag: 'plain_text', content: '描述' } },
    { tag: 'action', actions: [{ tag: 'button', text: { tag: 'plain_text', content: '打开链接' }, url: 'https://zhin.dev' }] },
    { tag: 'action', actions: [{ tag: 'button', text: { tag: 'plain_text', content: '确认' }, value: { zhin_payload: 'accbtn:123', zhin_button_id: 'confirm' } }] },
  ]);
});
it.each(['share', 'keyboard'])('rejects malformed %s without a placeholder', type => {
  expect(() => formatOutboundBody([{ type, data: {} }])).toThrow('malformed');
});
it('correlates actual card action to original full conversation, source and actor', async () => {
  const emit = vi.fn(async (_name: string, _payload: unknown) => undefined);
  const endpoint = await createEndpointHarness(() => new LarkEndpoint({ id: capabilityId(rootPluginId(), featureId('zhin.adapter'), 'lark'),
    config: resolveLarkConfig({ id: 'bot', appId: 'fixture', appSecret: 'fixture', mode: 'websocket' }),
    longConnectionFactory: () => ({ connect: async () => {}, close: () => {} }),
    fetch: async url => ({ ok: true, status: 200, text: async () => '', json: async () => url.includes('/auth/') ? { code: 0, tenant_access_token: 'fixture', expire: 7200 } : { code: 0, data: { message_id: 'om_sent' } } }),
  }), { gateway: createTestEndpointEventGateway({ receive: event => emit(event.name, event.payload) }), capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'] });
  await endpoint.start(); endpoint.open();
  const conversation = { endpoint: { id: 'endpoint', adapter: 'lark' }, kind: 'private' as const, id: 'oc_chat', threadId: 'thread' };
  await endpoint.send({ conversation, payload: [{ type: 'keyboard', data: { rows: [[{ label: '确认', payload: 'confirm' }]] } }] });
  const event = { token: 'click1', context: { open_message_id: 'om_sent', open_chat_id: 'oc_chat' }, operator: { open_id: 'ou_actor' }, action: { tag: 'button', value: { zhin_payload: 'confirm' } } };
  endpoint.endpoint.admitCardAction({ ...event, context: { ...event.context, open_chat_id: 'wrong' } });
  endpoint.endpoint.admitCardAction({ ...event, context: { ...event.context, open_message_id: 'unknown' } });
  expect(emit).not.toHaveBeenCalled();
  endpoint.endpoint.admitCardAction(event); endpoint.endpoint.admitCardAction(event);
  await vi.waitFor(() => expect(emit).toHaveBeenCalledTimes(1));
  expect(emit).toHaveBeenCalledWith('message.receive', expect.objectContaining({ conversation, sender: { id: 'ou_actor' }, segments: [{ type: 'action', data: { payload: 'confirm' } }], metadata: { eventType: 'card.action.trigger', sourceMessageId: 'om_sent' } }));
  await endpoint.stop(); endpoint.endpoint.admitCardAction(event); expect(emit).toHaveBeenCalledTimes(1);
});

it('routes v2 card actions over authenticated HTTP and immediately acknowledges', async () => {
  const { webhookRequest } = await import('../../test-utils/http.js');
  const { handleLarkWebhookRequest } = await import('../src/webhook.js');
  const { verifySignature } = await import('../src/protocol.js');
  const { createHash } = await import('node:crypto');
  const config = resolveLarkConfig({ id: 'bot', appId: 'fixture', appSecret: 'fixture', encryptKey: 'fixture-key', verificationToken: 'fixture-token' });
  const event = { context: { open_message_id: 'om1', open_chat_id: 'oc1' }, operator: { open_id: 'ou1' }, action: { tag: 'button', value: { zhin_payload: 'confirm' } } };
  const body = JSON.stringify({ schema: '2.0', header: { event_type: 'card.action.trigger', token: config.verificationToken }, event });
  const timestamp = String(Math.floor(Date.now() / 1000)); const nonce = 'nonce';
  const signature = createHash('sha256').update(`${timestamp}${nonce}${config.encryptKey}${body}`).digest('hex');
  expect(verifySignature(config.encryptKey!, timestamp, nonce, body, signature)).toBe(true);
  const headers = { 'x-lark-request-token': config.verificationToken, 'x-lark-request-timestamp': timestamp, 'x-lark-request-nonce': nonce, 'x-lark-signature': signature };
  const handler = { config, isOpen: true, admit: vi.fn(), admitPlatform: vi.fn(), admitCardAction: vi.fn() };
  const accepted = await handleLarkWebhookRequest(webhookRequest(body, headers), handler);
  expect(handler.admitCardAction).toHaveBeenCalledWith(event);
  expect(accepted.status).toBe(200);
  const invalid = await handleLarkWebhookRequest(webhookRequest(body, { ...headers, 'x-lark-signature': 'invalid' }), handler);
  expect(handler.admitCardAction).toHaveBeenCalledTimes(1);
  expect(invalid.status).toBe(403);
});

it('uses JSON 2.0 native markdown for inline code rather than v1 lark_md', () => {
  const body = formatOutboundBody([{ type: 'markdown', data: { content: '**bold** `acceptance` & < >' } }]);
  expect(JSON.parse(body.content)).toEqual({ schema: '2.0', body: { elements: [{ tag: 'markdown', content: '**bold** `acceptance` & < >' }] } });
});

it('splits a row wider than one action module', () => {
  const row = Array.from({ length: 6 }, (_, index) => ({ id: `${index}`, label: `${index}`, payload: `p${index}` }));
  const card = JSON.parse(formatOutboundBody([{ type: 'keyboard', data: { rows: [row] } }]).content);
  expect(card.elements.map((element: { actions: unknown[] }) => element.actions.length)).toEqual([5, 1]);
});

it('sends a Markdown prompt with buttons as one action card and disables disabled buttons', () => {
  const body = formatOutboundBody([
    { type: 'markdown', data: { content: '### **确认**操作\n\n```sh\n# comment\n```' } },
    { type: 'keyboard', data: { rows: [[{ id: 'a', label: '确认', payload: 'yes' }, { id: 'b', label: '取消', payload: 'no', disabled: true }]] } },
  ]);
  const card = JSON.parse(body.content);
  expect(card.schema).toBeUndefined();
  expect(card.elements).toEqual([
    { tag: 'div', text: { tag: 'lark_md', content: '**确认操作**\n\n```sh\n# comment\n```' } },
    { tag: 'action', actions: [
      { tag: 'button', text: { tag: 'plain_text', content: '确认' }, value: { zhin_payload: 'yes', zhin_button_id: 'a' } },
      { tag: 'button', text: { tag: 'plain_text', content: '取消' }, disabled: true, value: { zhin_payload: 'no', zhin_button_id: 'b' } },
    ] },
  ]);
});
