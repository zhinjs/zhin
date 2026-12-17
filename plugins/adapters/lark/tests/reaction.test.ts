import { createEndpointHarness, createTestEventGateway } from '../../test-utils/endpoint.js';
import { capabilityId, rootPluginId } from 'zhin.js';
import { LarkEndpoint } from '../src/endpoint.js';
import { resolveLarkConfig } from '../src/protocol.js';
import type { LarkLongConnectionOptions } from '../src/long-connection.js';
import { larkReactionNotice, larkReactionValue, toLarkEmojiType } from '../src/reaction.js';

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

describe('Lark message reactions', () => {
  it('maps emoji_type to and from the emoji, keeping the ones it cannot map', () => {
    expect(toLarkEmojiType('👍')).toBe('THUMBSUP');
    expect(toLarkEmojiType('❤')).toBe('HEART');
    expect(toLarkEmojiType('JIAYI')).toBe('JIAYI');
    expect(larkReactionValue('THUMBSUP')).toBe('👍');
    expect(larkReactionValue('JIAYI')).toBe('JIAYI');
    for (const emoji of ['👍', '❤️', '😆', '🎉', '🙏']) expect(larkReactionValue(toLarkEmojiType(emoji))).toBe(emoji);
  });

  it('builds a notice in the message\'s chat', () => {
    const notice = larkReactionNotice({
      event: { message_id: 'om1', reaction_type: { emoji_type: 'THUMBSUP' }, operator_type: 'user', action_time: '1700000000000' },
      type: 'im.message.reaction.deleted_v1', endpointId: 'bot', chat: { id: 'oc1', kind: 'group' }, actorId: 'ou_1', eventId: 'e1',
    });
    expect(notice).toMatchObject({ id: 'lark:reaction:e1', name: 'notice.group.emoji_reaction', conversation: { kind: 'group', id: 'oc1' },
      actor: { id: 'ou_1' }, messageId: 'om1', reaction: '👍', operation: 'removed', timestamp: 1700000000000 });
  });

  async function setup() {
    const receiveNotice = vi.fn(async (_notice: unknown) => undefined);
    const requests: Array<{ url: string; method?: string; body?: unknown }> = [];
    const sessions: LarkLongConnectionOptions[] = [];
    const fetch = vi.fn(async (url: string, init?: { method?: string; body?: unknown }) => {
      requests.push({ url, method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.includes('/auth/v3/tenant_access_token')) return json({ code: 0, tenant_access_token: 't', expire: 7200 });
      if (url.endsWith('/bot/v3/info')) return json({ code: 0, bot: { open_id: 'ou_bot' } });
      if (url.includes('/reactions') && init?.method === 'POST') return json({ code: 0, data: { reaction_id: 'r1' } });
      if (url.includes('/reactions/')) return json({ code: 0, data: {} });
      if (url.endsWith('/im/v1/messages/om9')) return json({ code: 0, data: { items: [{ chat_id: 'oc9' }] } });
      if (url.endsWith('/im/v1/chats/oc9')) return json({ code: 0, data: { chat_mode: 'p2p' } });
      return json({ code: 0, data: {} });
    });
    const endpoint = await createEndpointHarness(() => new LarkEndpoint({
      id: capabilityId(rootPluginId('test'), 'adapter', 'lark'),
      config: resolveLarkConfig({ id: 'bot', appId: 'cli_app', appSecret: 'secret', mode: 'websocket' }),
      fetch: fetch as never,
      longConnectionFactory: (options) => { sessions.push(options); return { connect: async () => {}, close: () => {} }; },
    }), { gateway: createTestEventGateway(undefined, { receiveNotice }), capabilities: ['inbound', 'outbound'], operations: ['recall', 'reaction'] });
    await endpoint.start(); endpoint.open();
    return { endpoint, receiveNotice, requests, session: () => sessions[0]! };
  }

  it('puts a reaction on a seen message into its chat, and the app\'s own as the bot', async () => {
    const { endpoint, receiveNotice, session } = await setup();
    try {
      session().receive({ message_id: 'om1', chat_id: 'oc1', chat_type: 'group', message_type: 'text', content: '{"text":"hi"}' });
      session().reaction!({ message_id: 'om1', reaction_type: { emoji_type: 'HEART' }, operator_type: 'app', app_id: 'cli_app' },
        'im.message.reaction.created_v1', 'e1');
      session().reaction!({ message_id: 'om1', reaction_type: { emoji_type: 'HEART' }, operator_type: 'app', app_id: 'cli_app' },
        'im.message.reaction.created_v1', 'e1');
      await vi.waitFor(() => expect(receiveNotice).toHaveBeenCalledTimes(1));
      expect(receiveNotice.mock.calls[0]![0]).toMatchObject({ conversation: { kind: 'group', id: 'oc1' }, actor: { id: 'ou_bot' },
        reaction: '❤️', operation: 'added', messageId: 'om1' });
    } finally { await endpoint.stop(); }
  });

  it('looks up the chat of a message it never saw', async () => {
    const { endpoint, receiveNotice, session } = await setup();
    try {
      session().reaction!({ message_id: 'om9', reaction_type: { emoji_type: 'JIAYI' }, operator_type: 'user', user_id: { open_id: 'ou_2' } },
        'im.message.reaction.deleted_v1', 'e2');
      await vi.waitFor(() => expect(receiveNotice).toHaveBeenCalledTimes(1));
      expect(receiveNotice.mock.calls[0]![0]).toMatchObject({ conversation: { kind: 'private', id: 'oc9' }, actor: { id: 'ou_2' },
        reaction: 'JIAYI', operation: 'removed' });
    } finally { await endpoint.stop(); }
  });

  it('adds and removes a reaction through the message reactions API', async () => {
    const { endpoint, requests } = await setup();
    try {
      const control = endpoint.index.control(endpoint.canonicalId, 'reaction');
      const message = { conversation: { endpoint: { adapter: 'lark', id: endpoint.canonicalId }, kind: 'group' as const, id: 'oc1' }, id: 'om1' };
      await expect(control.addReaction!({ message, emoji: '👍' })).resolves.toBe('r1');
      await control.removeReaction!({ message, reactionId: 'r1' });
      const calls = requests.filter((request) => request.url.includes('/reactions'));
      expect(calls).toEqual([
        { url: expect.stringMatching(/\/im\/v1\/messages\/om1\/reactions$/), method: 'POST', body: { reaction_type: { emoji_type: 'THUMBSUP' } } },
        { url: expect.stringMatching(/\/im\/v1\/messages\/om1\/reactions\/r1$/), method: 'DELETE', body: undefined },
      ]);
    } finally { await endpoint.stop(); }
  });
});

it('hands a webhook reaction event to the endpoint with its event id', async () => {
  const { handleLarkWebhookRequest } = await import('../src/webhook.js');
  const config = resolveLarkConfig({ id: 'bot', appId: 'fixture', appSecret: 'fixture', verificationToken: 'fixture-token', mode: 'webhook' });
  const event = { message_id: 'om1', reaction_type: { emoji_type: 'OK' }, operator_type: 'user', user_id: { open_id: 'ou1' } };
  const body = JSON.stringify({ schema: '2.0', header: { event_id: 'e7', event_type: 'im.message.reaction.created_v1', token: 'fixture-token' }, event });
  const handler = { config, isOpen: true, admit: vi.fn(), admitPlatform: vi.fn(), admitReaction: vi.fn() };
  const response = await handleLarkWebhookRequest(new Request('http://localhost/lark', { method: 'POST', body }), handler);
  expect(response.status).toBe(200);
  expect(handler.admitReaction).toHaveBeenCalledWith(event, 'im.message.reaction.created_v1', 'e7');
});
