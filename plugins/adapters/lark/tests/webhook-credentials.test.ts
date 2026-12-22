import { describe, expect, it, vi } from 'vitest';
import { resolveLarkConfig } from '../src/protocol.js';
import { handleLarkWebhookRequest } from '../src/webhook.js';

const body = JSON.stringify({ type: 'url_verification', challenge: 'c' });

function handler(overrides: object = {}) {
  const config = resolveLarkConfig({ id: 'bot', appId: 'fixture', appSecret: 'fixture', mode: 'webhook', ...overrides });
  return { config, isOpen: true, admit: vi.fn(), admitPlatform: vi.fn() };
}

const request = (headers: Record<string, string> = {}) => new Request('http://localhost/lark', { method: 'POST', body, headers });

describe('Lark webhook without a configured credential', () => {
  it.each([
    ['a remote caller', request(), '203.0.113.7'],
    ['an unknown caller', request(), undefined],
    ['a proxied caller', request({ 'x-forwarded-for': '203.0.113.7' }), '127.0.0.1'],
  ])('rejects %s', async (_name, incoming, remoteAddress) => {
    const target = handler();
    expect((await handleLarkWebhookRequest(incoming, target, remoteAddress)).status).toBe(403);
    expect(target.admitPlatform).not.toHaveBeenCalled();
  });

  it('still admits a direct loopback caller', async () => {
    const target = handler();
    expect((await handleLarkWebhookRequest(request(), target, '127.0.0.1')).status).toBe(200);
    expect(target.admitPlatform).toHaveBeenCalledOnce();
  });
});
