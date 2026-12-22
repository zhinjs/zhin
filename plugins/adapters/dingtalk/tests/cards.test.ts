import { EventEmitter } from 'node:events';
import { createEndpointHarness, createTestEventGateway } from '../../test-utils/endpoint.js';
import { DingTalkCards } from '../src/cards.js';
import { formatOutboundBody, resolveDingTalkConfig } from '../src/protocol.js';
import { adapterFeatureId } from '@zhin.js/adapter';
import { projectOutboundPayload } from '../../../../packages/im/core/src/plugin-runtime/im/outbound-renderer.js';
import adapter from '../adapters/dingtalk/index.js';
const config = resolveDingTalkConfig({ id: 'bot', appKey: 'key', appSecret: 'secret', mode: 'stream', cardTemplateId: 'template.schema', cardButtonCount: 2 });
const conversation = { endpoint: { id: 'bot', adapter: 'root/ding' }, kind: 'private' as const, id: 'private-conversation' };
const payload = [{ type: 'text', data: { text: 'question' } }, { type: 'keyboard', data: { rows: [[{ label: 'Yes', payload: 'answer' }]] } }];
function setup() {
  const cards = new DingTalkCards(); cards.remember(conversation, { senderStaffId: 'staff', senderId: 'sender', senderCorpId: 'corp' });
  const prepared = cards.prepare(config, conversation, payload)!;
  const success = { success: true, result: { outTrackId: prepared.id, deliverResults: [{ spaceType: 'IM_ROBOT', spaceId: 'staff', success: true }] } };
  const callback = { outTrackId: prepared.id, spaceType: 'IM_ROBOT', spaceId: 'staff', userId: 'staff', userIdType: 1, corpId: 'corp', content: JSON.stringify({ cardPrivateData: { params: { action: 'answer' } } }) };
  return { cards, prepared, success, callback };
}
it('builds a fixed card contract and confirms the exact target before accepting a callback', () => {
  const { cards, prepared, success, callback } = setup();
  expect(prepared.body).toMatchObject({ callbackType: 'STREAM', openSpaceId: 'dtv1.card//IM_ROBOT.staff', cardData: { cardParamMap: { title: '消息', text: 'question', button0_label: 'Yes', button0_payload: 'answer', button0_visible: 'true', button1_visible: 'false' } } });
  expect(() => cards.resolve(callback)).toThrow(); cards.confirm(prepared, success);
  expect(cards.resolve(callback)).toMatchObject({ conversation, payload: 'answer', senderId: 'sender', sourceMessageId: prepared.id });
  cards.clear(); expect(() => cards.resolve(callback)).toThrow();
});
it.each([{ userId: 'another' }, { userIdType: 2 }, { corpId: 'another' }, { spaceId: 'another' }, { outTrackId: 'another' }, { content: JSON.stringify({ cardPrivateData: { params: { action: 'another' } } }) }])('rejects a mismatching card actor/source/space/payload %j', mismatch => {
  const { cards, prepared, success, callback } = setup(); cards.confirm(prepared, success); expect(() => cards.resolve({ ...callback, ...mismatch })).toThrow();
});
it('does not confirm HTTP success without exact delivery success', () => {
  const { cards, prepared, success } = setup();
  expect(() => cards.confirm(prepared, { success: true, result: { outTrackId: prepared.id } })).toThrow('unconfirmed');
  expect(() => cards.confirm(prepared, { ...success, result: { ...success.result, deliverResults: [{ spaceType: 'IM_ROBOT', spaceId: 'staff', success: false }] } })).toThrow('rejected');
});
it('uses group context and bounds keyboard to the actual template', () => {
  const cards = new DingTalkCards(); const group = { ...conversation, kind: 'group' as const, id: 'cid-group' }; cards.remember(group, { senderStaffId: 'staff', senderCorpId: 'corp' });
  expect(cards.prepare(config, group, payload)?.body).toMatchObject({ openSpaceId: 'dtv1.card//IM_GROUP.cid-group', imGroupOpenDeliverModel: { robotCode: 'key' } });
  expect(() => cards.prepare({ ...config, cardButtonCount: 1 }, group, [{ type: 'keyboard', data: { rows: [[{ label: '1', payload: '1' }, { label: '2', payload: '2' }]] } }])).toThrow('fixed template');
  expect(() => cards.prepare({ ...config, cardTemplateId: undefined }, group, payload)).toThrow('configured');
});

it('does not resurrect an old card correlation after stop/restart', () => {
  const { cards, prepared, success, callback } = setup(); cards.clear();
  expect(() => cards.confirm(prepared, success)).toThrow('retirement');
  expect(() => cards.resolve(callback)).toThrow();
});
it('sends the real card API request and dispatches a matching callback through the endpoint', async () => {
  const { DingTalkEndpoint } = await import('../src/endpoint.js');
  const { capabilityId, rootPluginId, featureId } = await import('zhin.js');
  const receive = vi.fn(async () => Object.freeze({ matched: true }));
  let body: any;
  const fetch = vi.fn(async (url: any, options: any) => {
    if (String(url).includes('/gateway/connections/open')) return { ok: true, status: 200, json: async () => ({ endpoint: 'wss://stream.fixture', ticket: 'synthetic' }), text: async () => '' };
    if (String(url).includes('/gettoken')) return { ok: true, status: 200, json: async () => ({ errcode: 0, access_token: 'fixture', expires_in: 7200 }), text: async () => '' };
    body = JSON.parse(options.body);
    return { ok: true, status: 200, json: async () => ({ success: true, result: { outTrackId: body.outTrackId, deliverResults: [{ spaceType: 'IM_ROBOT', spaceId: 'staff', success: true }] } }), text: async () => '' };
  });
  const endpoint = await createEndpointHarness(() => new DingTalkEndpoint({ id: capabilityId(rootPluginId(), featureId('zhin.adapter'), 'ding'), config, fetch, createStreamSocket: () => { const socket = Object.assign(new EventEmitter(), { send() {}, ping() {}, terminate() { this.emit('close'); } }); queueMicrotask(() => socket.emit('open')); return socket; }, gateway: { receive, send: vi.fn(async () => 'sent') } }), { gateway: createTestEventGateway({ receive, send: vi.fn(async () => 'sent') }, undefined), capabilities: ['inbound', 'outbound'] });
  await endpoint.start(); endpoint.open();
  await endpoint.endpoint.admit({ msgtype: 'text', msgId: 'incoming', text: { content: 'hello' }, conversationId: conversation.id, conversationType: '1', senderStaffId: 'staff', senderId: 'sender', senderCorpId: 'corp' });
  const canonical = receive.mock.calls[0][0] as any;
  const id = await endpoint.send({ conversation: canonical.conversation, payload, locale: 'en' });
  expect(body.cardData.cardParamMap).toMatchObject({ title: 'Message', text: 'question', button0_label: 'Yes', button0_payload: 'answer' });
  expect(fetch).toHaveBeenLastCalledWith('https://api.dingtalk.com/v1.0/card/instances/createAndDeliver', expect.objectContaining({ headers: expect.objectContaining({ 'x-acs-dingtalk-access-token': 'fixture' }) }));
  receive.mockClear();
  await endpoint.endpoint.admitCard({ outTrackId: id, spaceType: 'IM_ROBOT', spaceId: 'staff', userId: 'staff', userIdType: 1, corpId: 'corp', content: JSON.stringify({ cardPrivateData: { params: { action: 'answer' } } }) }, 'click');
  expect(receive).toHaveBeenCalledWith(expect.objectContaining({ conversation: canonical.conversation, sender: { id: 'sender' }, segments: [{ type: 'action', data: { id: 'click', payload: 'answer', sourceMessageId: id } }] }));
  endpoint.close(); await expect(endpoint.endpoint.admitCard({}, 'late')).rejects.toThrow('closed'); await endpoint.stop();
});
it.each([
  [403, { code: 'Forbidden.AccessDenied.AccessTokenPermission', message: 'SECRET-TOKEN https://credential.example' }, 'response', 'Forbidden.AccessDenied.AccessTokenPermission'],
  [200, { success: false, code: 'InvalidParameter' }, 'delivery', 'InvalidParameter'],
])('logs safe diagnostics for card failure HTTP %s', async (status, responseBody, stage, platformCode) => {
  const { DingTalkEndpoint } = await import('../src/endpoint.js');
  const { capabilityId, rootPluginId, featureId } = await import('zhin.js');
  const { getAdapterLogger } = await import('@zhin.js/logger');
  const warn = vi.spyOn(getAdapterLogger('dingtalk', config.id), 'warn');
  const receive = vi.fn(async () => Object.freeze({ matched: true }));
  const fetch = vi.fn(async (url: any) => String(url).includes('/gateway/connections/open') ? { ok: true, status: 200, json: async () => ({ endpoint: 'wss://stream.fixture', ticket: 'synthetic' }), text: async () => '' } : ({ ok: String(url).includes('/gettoken') || status === 200, status, json: async () => String(url).includes('/gettoken') ? { errcode: 0, access_token: 'SECRET-TOKEN', expires_in: 7200 } : responseBody, text: async () => '' }));
  const endpoint = await createEndpointHarness(() => new DingTalkEndpoint({ id: capabilityId(rootPluginId(), featureId('zhin.adapter'), 'ding'), config, fetch, createStreamSocket: () => { const socket = Object.assign(new EventEmitter(), { send() {}, ping() {}, terminate() { this.emit('close'); } }); queueMicrotask(() => socket.emit('open')); return socket; }, gateway: { receive, send: vi.fn(async () => 'sent') } }), { gateway: createTestEventGateway({ receive, send: vi.fn(async () => 'sent') }, undefined), capabilities: ['inbound', 'outbound'] });
  try {
    await endpoint.start(); endpoint.open(); await endpoint.endpoint.admit({ msgtype: 'text', conversationId: conversation.id, conversationType: '1', senderStaffId: 'staff' });
    await expect(endpoint.send({ conversation, payload })).rejects.toBeInstanceOf(Error);
    const log = JSON.stringify(warn.mock.calls);
    expect(log).toContain('dingtalk_card_delivery_failed'); expect(log).toContain(stage); expect(log).toContain(String(status)); expect(log).toContain(platformCode);
    expect(log).not.toContain('SECRET-TOKEN'); expect(log).not.toContain('credential.example'); expect(log).not.toContain('cardTemplateId');
  } finally { warn.mockRestore(); await endpoint.stop(); }
});

describe('keyboards the card cannot carry (projected by Core, then encoded)', () => {
  const id = 'root/ding';
  const target = { ...conversation, endpoint: { id, adapter: 'dingtalk' } };
  const board = (disabled: number[]) => [{ type: 'text', data: { text: '轮到你' } }, { type: 'keyboard', data: { rows: [0, 1, 2].map(row => [0, 1, 2].map(col => {
    const index = row * 3 + col;
    return { id: `c${index}`, label: disabled.includes(index) ? '✕' : '·', payload: `ttt:s1:${index}`, disabled: disabled.includes(index) };
  })) } }];
  async function project(input: unknown, override: Partial<typeof config>, withContext = true) {
    const cards = new DingTalkCards();
    if (withContext) cards.remember(target, { senderStaffId: 'staff' });
    const effective = { ...config, ...override };
    const snapshot = {
      root: 'root', tree: new Map(), resources: new Map([['root', new Map()]]),
      capabilities: new Map([[id, { id, definition: adapter }]]),
      projections: new Map([[adapterFeatureId, { $projection: 'zhin.adapter-index/1', interactiveLimits: () => cards.limits(effective, target) }]]),
    } as never;
    const remembered: Record<string, string>[] = [];
    const { payload: projected } = await projectOutboundPayload(input, target as never, snapshot, { rememberFallback: map => { remembered.push(map); } });
    return { projected: projected as { type: string; data: any }[], remembered, card: cards.prepare(effective, target, projected) };
  }

  it('sends a board as numbered text without a template or an inbound conversation', async () => {
    for (const [override, withContext] of [[{ cardTemplateId: undefined }, true], [{ mode: 'webhook' as const }, true], [{}, false]] as const) {
      const { projected, remembered, card } = await project(board([0]), override, withContext);
      expect(card).toBeUndefined();
      const body = JSON.stringify(formatOutboundBody(projected));
      expect(body).toContain('2. ·');
      expect(body).toContain('— ✕ (不可用)');
      expect(remembered[0]).toMatchObject({ 2: 'ttt:s1:1' });
      expect(remembered[0]).not.toHaveProperty('1');
    }
  });

  it('starts the numbered options below a Markdown prompt', async () => {
    const { projected } = await project([{ type: 'markdown', data: { content: '### 确认' } }, { type: 'keyboard', data: { rows: [[{ id: 'y', label: '是', payload: 'yes' }]] } }], { cardTemplateId: undefined });
    expect(formatOutboundBody(projected).markdown?.text).toBe('### 确认\n\n请选择（回复数字）：\n1. 是');
  });

  it('keeps enabled buttons up to the template size and writes the rest as text', async () => {
    const { card, remembered } = await project(board([0]), {});
    const params = card!.body.cardData.cardParamMap;
    expect([params.button0_payload, params.button1_payload]).toEqual(['ttt:s1:1', 'ttt:s1:2']);
    expect(params.text).toMatch(/^轮到你\n\n更多选项/u);
    expect(params.text).toContain('9. ·');
    expect(params.text).toContain('— ✕ (不可用)');
    expect(remembered).toHaveLength(1);
  });

  it('merges one-button keyboards of a menu into one card', async () => {
    const single = (label: string, disabled = false) => ({ type: 'keyboard', data: { rows: [[{ id: label, label, payload: label, disabled }]] } });
    const both = await project([single('prev'), single('next')], {});
    expect(both.card!.body.cardData.cardParamMap).toMatchObject({ button0_label: 'prev', button1_label: 'next' });
    const first = await project([single('prev', true), single('next')], {});
    expect(first.card!.body.cardData.cardParamMap).toMatchObject({ text: '— prev (不可用)', button0_label: 'next', button1_visible: 'false' });
    expect(first.remembered).toEqual([]);
    const four = await project([single('a'), { type: 'text', data: { text: '说明' } }, single('b'), single('c')], {});
    expect(four.card!.body.cardData.cardParamMap).toMatchObject({ button0_label: 'a', button1_label: 'b', text: expect.stringContaining('3. c') });
  });

  it('keeps inline text together and carries mentions and images on the card', async () => {
    const { card } = await project([{ type: 'text', data: { text: '共 ' } }, { type: 'text', data: { text: '3' } }, { type: 'text', data: { text: ' 项' } },
      { type: 'mention', data: { target: 'u1', name: 'Alice' } }, { type: 'image', data: { media: { kind: 'url', value: 'https://example.com/a.png' } } }, { type: 'keyboard', data: { rows: [[{ id: 'y', label: 'Yes', payload: 'answer' }]] } }], {});
    expect(card!.body.cardData.cardParamMap.text).toBe('共 3 项@Alice \n![](https://example.com/a.png)\n');
  });
});
