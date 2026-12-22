import { telegramFixture } from './fixture.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHttpHost, type HttpHost } from '@zhin.js/http/node';
import { capabilityId, featureId, rootPluginId } from 'zhin.js';
import type { TelegramFetch } from '../src/endpoint.js';
import { resolveTelegramConfig, type TelegramMessage } from '../src/protocol.js';
import { telegramWebhookSecret } from '../src/webhook.js';

const adapterFeature = featureId('zhin.adapter');
const hosts: HttpHost[] = [];

afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.close()));
});

function apiFetch(): TelegramFetch {
  return async () => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ ok: true, result: { id: 1, username: 'fixture_bot', first_name: 'Fixture' } }),
    json: async () => ({ ok: true, result: true }),
  });
}

function textMessage(): TelegramMessage {
  return {
    message_id: 42,
    date: 1_700_000_000,
    chat: { id: 1001, type: 'private' },
    from: { id: 7, first_name: 'Alice', username: 'alice' },
    text: 'webhook hello',
  };
}

function webhookConfig(id: string, path: string, secretToken: string | undefined) {
  return resolveTelegramConfig({
    id,
    token: '123456:SYNTHETIC',
    apiBaseUrl: 'https://api.telegram.test',
    polling: false,
    webhook: { domain: 'https://fixture.invalid', path, secretToken },
  });
}

async function startWebhook(
  http: HttpHost,
  id: string,
  path: string,
  secretToken: string | undefined,
  receive: (payload: unknown) => unknown,
) {
  const endpoint = await telegramFixture({
    id: capabilityId(rootPluginId(), adapterFeature, id),
    http,
    config: webhookConfig(id, path, secretToken),
    fetch: apiFetch(),
  }, { receive, send: vi.fn(async () => 'sent') });
  await endpoint.start();
  endpoint.open();
  return endpoint;
}

describe('telegram webhook host routing and replay', () => {
  it('authenticates callbacks with a derived secret when none is configured', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const receive = vi.fn(async () => undefined);
    const config = webhookConfig('hook-derived', '/telegram/derived', undefined);
    const secret = telegramWebhookSecret(config);
    // Telegram accepts 1–256 characters of A-Z, a-z, 0-9, _ and -.
    expect(secret).toMatch(/^[\w-]{1,256}$/);
    expect(secret).not.toContain('SYNTHETIC');
    const registered: unknown[] = [];
    const api = apiFetch();
    const endpoint = await telegramFixture({
      id: capabilityId(rootPluginId(), adapterFeature, 'hook-derived'), http, config,
      fetch: async (url, init) => {
        if (String(url).endsWith('/setWebhook')) registered.push(JSON.parse(String(init?.body)));
        return api(url, init);
      },
    }, { receive, send: vi.fn(async () => 'sent') });
    await endpoint.start();
    endpoint.open();
    const { port } = await http.listen();
    const post = (headers: Record<string, string>) => fetch(`http://127.0.0.1:${port}/telegram/derived`, {
      method: 'POST', headers, body: JSON.stringify({ update_id: 1, message: textMessage() }),
    });
    expect(registered).toEqual([expect.objectContaining({ secret_token: secret })]);
    expect((await post({})).status).toBe(403);
    expect(receive).not.toHaveBeenCalled();
    expect((await post({ 'x-telegram-bot-api-secret-token': secret })).status).toBe(200);
    await endpoint.stop();
  });

  it('accepts each secret only on its own path', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const left = vi.fn(async () => undefined);
    const right = vi.fn(async () => undefined);
    const alpha = await startWebhook(http, 'hook-a', '/telegram/a', 'secret-a', left);
    const beta = await startWebhook(http, 'hook-b', '/telegram/b', 'secret-b', right);
    const { port } = await http.listen();
    const post = (path: string, secret: string | undefined, updateId: number) => fetch(`http://127.0.0.1:${port}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(secret ? { 'x-telegram-bot-api-secret-token': secret } : {}),
      },
      body: JSON.stringify({ update_id: updateId, message: textMessage() }),
    });

    expect((await post('/telegram/a', 'secret-b', 1)).status).toBe(403);
    expect((await post('/telegram/a', undefined, 2)).status).toBe(403);
    expect((await post('/telegram/missing', 'secret-a', 3)).status).toBe(404);
    expect(left).not.toHaveBeenCalled();
    expect(right).not.toHaveBeenCalled();

    expect((await post('/telegram/a', 'secret-a', 7)).status).toBe(200);
    await vi.waitFor(() => expect(left).toHaveBeenCalledTimes(1));
    expect(left).toHaveBeenCalledWith(expect.objectContaining({ content: 'webhook hello' }));
    expect(right).not.toHaveBeenCalled();

    expect((await post('/telegram/b', 'secret-b', 7)).status).toBe(200);
    await vi.waitFor(() => expect(right).toHaveBeenCalledTimes(1));
    expect(left).toHaveBeenCalledTimes(1);
    await alpha.stop();
    await beta.stop();
  });

  it('acks a repeated update once per generation and admits it again after restart', async () => {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const receive = vi.fn(async () => undefined);
    const create = () => startWebhook(http, 'hook-replay', '/telegram/replay', 'secret-replay', receive);
    let endpoint = await create();
    const { port } = await http.listen();
    const post = () => fetch(`http://127.0.0.1:${port}/telegram/replay`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-telegram-bot-api-secret-token': 'secret-replay',
      },
      body: JSON.stringify({ update_id: 42, message: textMessage() }),
    });

    expect((await post()).status).toBe(200);
    await vi.waitFor(() => expect(receive).toHaveBeenCalledTimes(1));
    expect((await post()).status).toBe(200);
    await new Promise((done) => setImmediate(done));
    expect(receive).toHaveBeenCalledTimes(1);

    await endpoint.stop();
    expect((await post()).status).toBe(404);
    expect(receive).toHaveBeenCalledTimes(1);

    endpoint = await create();
    expect((await post()).status).toBe(200);
    await vi.waitFor(() => expect(receive).toHaveBeenCalledTimes(2));
    await endpoint.stop();
  });
});
