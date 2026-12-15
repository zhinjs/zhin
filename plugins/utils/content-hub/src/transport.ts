import { verifyProtocolAccessToken, type HttpHost } from '@zhin.js/host-http';
import type { ResolvedContentHubConfig } from './config.js';
import type { ContentHub } from './hub.js';
import type { PostDeckLink } from './link.js';
import { PROTOCOL_VERSION, ProtocolError, parseEvent } from './protocol.js';

const MAX_WEBHOOK_BYTES = 64 * 1024;

/**
 * Mount the PostDeck socket and the event webhook on the shared HTTP Host. Both authenticate
 * themselves with the plugin's own token (`auth: 'protocol'`); without a token only loopback
 * peers are admitted, so an unconfigured hub is never public.
 */
export function mountContentHub(http: Pick<HttpHost, 'ws' | 'route'>, config: ResolvedContentHubConfig,
  link: PostDeckLink, hub: ContentHub, warn: (message: string) => void): () => void {
  const socket = http.ws(config.postdeckPath, { auth: 'protocol' });
  const offConnection = socket.onConnection(connection => {
    if (!verifyProtocolAccessToken(config.postdeckToken, connection)) {
      connection.close(4401, 'unauthorized');
      return;
    }
    link.accept(connection);
  });
  const releaseRoute = http.route('POST', config.eventsPath, async (request, context) => {
    if (!verifyProtocolAccessToken(config.eventsToken, { headers: request.headers, url: context.url, remoteAddress: context.remoteAddress })) {
      return json(401, { ok: false, error: 'unauthorized' });
    }
    const length = Number(request.headers.get('content-length') ?? '0');
    if (length > MAX_WEBHOOK_BYTES) return json(413, { ok: false, error: 'too large' });
    try {
      const text = await request.text();
      if (text.length > MAX_WEBHOOK_BYTES) return json(413, { ok: false, error: 'too large' });
      const body = JSON.parse(text) as Record<string, unknown>;
      const wrapped = body && body.type === 'event' && body.v === PROTOCOL_VERSION;
      const raw = wrapped ? body.event : body;
      const kind = raw && typeof raw === 'object' ? (raw as Record<string, unknown>).kind : undefined;
      const origin = typeof kind === 'string' && kind.startsWith('factory.') ? 'factory' : 'postdeck';
      const fresh = await hub.receive(parseEvent(raw, origin));
      return json(200, { ok: true, duplicate: !fresh });
    } catch (error) {
      if (error instanceof ProtocolError || error instanceof SyntaxError) return json(400, { ok: false, error: error.message });
      warn(`内容中枢 webhook 处理失败：${error instanceof Error ? error.message : String(error)}`);
      return json(500, { ok: false, error: 'internal error' });
    }
  }, { summary: 'Content hub event webhook (PostDeck / 自影)', tags: ['content-hub'] });
  return () => {
    offConnection();
    socket.close();
    releaseRoute();
  };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}
