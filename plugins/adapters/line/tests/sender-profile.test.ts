import { expect, it, vi } from 'vitest';
import { createHttpHost } from '@zhin.js/host-http/node';
import { capabilityId, featureId, rootPluginId } from 'zhin.js';
import { createEndpointHarness, createTestEventGateway } from '../../test-utils/endpoint.js';
import { LineEndpoint } from '../src/endpoint.js';
import { resolveLineConfig, type LineMessageEvent } from '../src/protocol.js';

it('names a group sender and shows their picture from the group member profile (cached, never blocking)', async () => {
  const http = createHttpHost({ host: '127.0.0.1', port: 0 }), receive = vi.fn(async (_message: unknown) => undefined);
  const config = resolveLineConfig({ id: 'synthetic-bot', channelSecret: 'synthetic-secret', channelAccessToken: 'synthetic-token' });
  const fetch = vi.fn(async (url: string) => ({
    ok: true, status: 200, text: async () => '',
    json: async () => (url.includes('/member/') ? { displayName: 'Alice', pictureUrl: 'https://profile.line-scdn.net/alice' } : {}),
  }));
  const harness = await createEndpointHarness(() => new LineEndpoint({ id: capabilityId(rootPluginId(), featureId('zhin.adapter'), 'line'), config, http,
    fetch: fetch as never }), { gateway: createTestEventGateway({ receive }) });
  try {
    await harness.start(); harness.open();
    const event = (id: string): LineMessageEvent => ({ type: 'message', replyToken: `reply-${id}`, timestamp: 1,
      source: { type: 'group', groupId: 'G1', userId: 'U1' }, message: { id, type: 'text', text: 'hi' } });
    harness.endpoint.admit(event('m1'));
    await vi.waitFor(() => expect(receive).toHaveBeenCalledTimes(1));
    expect(receive.mock.calls[0]![0]).toMatchObject({ sender: { id: 'U1' } });
    expect(fetch.mock.calls.map(([url]) => String(url))).toContain('https://api.line.me/v2/bot/group/G1/member/U1');
    await new Promise((resolve) => setTimeout(resolve, 20)); // the background lookup settles
    harness.endpoint.admit(event('m2'));
    await vi.waitFor(() => expect(receive).toHaveBeenCalledTimes(2));
    expect(receive.mock.calls[1]![0]).toMatchObject({ sender: { id: 'U1', name: 'Alice', avatar: 'https://profile.line-scdn.net/alice' } });
    expect(fetch.mock.calls.filter(([url]) => String(url).includes('/member/'))).toHaveLength(1);
  } finally { await harness.stop(); await http.close(); }
});
