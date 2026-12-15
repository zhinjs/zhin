import { createHash, timingSafeEqual } from 'node:crypto';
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
    if (!webhookAuthorized(config.eventsToken, request, context)) return json(401, { ok: false, error: 'unauthorized' });
    const length = Number(request.headers.get('content-length') ?? '0');
    if (length > MAX_WEBHOOK_BYTES) return json(413, { ok: false, error: 'too large' });
    try {
      const text = await readLimited(request, MAX_WEBHOOK_BYTES);
      if (text === undefined) return json(413, { ok: false, error: 'too large' });
      const body = JSON.parse(text) as Record<string, unknown>;
      const wrapped = body && body.type === 'event' && body.v === PROTOCOL_VERSION;
      const raw = wrapped ? body.event : body;
      const kind = raw && typeof raw === 'object' ? (raw as Record<string, unknown>).kind : undefined;
      const origin = typeof kind === 'string' && kind.startsWith('factory.') ? 'factory' : 'postdeck';
      const fresh = await hub.receive(parseEvent(raw, origin));
      return json(200, { ok: true, duplicate: !fresh });
    } catch (error) {
      // Protocol: an unreadable event is still answered 2xx, so the sender drops it instead of retrying forever.
      if (error instanceof ProtocolError || error instanceof SyntaxError) {
        warn(`内容中枢 webhook 收到无效事件：${error.message}`);
        return json(200, { ok: false, rejected: true, error: error.message });
      }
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

/**
 * The webhook takes its token only as `Authorization: Bearer` (a query-string token ends up in
 * access logs). Without a token it falls back to the loopback-only rule.
 */
function webhookAuthorized(token: string | undefined, request: Request, context: { url: URL; remoteAddress?: string }): boolean {
  if (!token) return verifyProtocolAccessToken(undefined, { headers: request.headers, url: context.url, remoteAddress: context.remoteAddress });
  const header = request.headers.get('authorization') ?? '';
  if (!header.startsWith('Bearer ')) return false;
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(header.slice(7).trim()), digest(token));
}

/** Read at most `limit` bytes; chunked bodies have no content-length to check up front. */
async function readLimited(request: Request, limit: number): Promise<string | undefined> {
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => undefined);
      return undefined;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}
