/**
 * Lark/Feishu webhook HTTP: signature → decrypt → verification token → challenge/event → admit.
 */
import type { LarkCardAction } from './cards.js';
import { isLarkReactionEventType, type LarkReactionEvent, type LarkReactionEventType } from './reaction.js';
import { verifyProtocolAccessToken, type HttpHost, type HttpRouteRegistration } from '@zhin.js/http';
import { readTextBody } from '@zhin.js/http/contract';
import { formatCompact, getLogger } from '@zhin.js/logger';
import {
  decryptLarkEvent,
  headerValue,
  verifySignature,
  verifyToken,
  type LarkEventBody,
  type LarkMessage,
  type ResolvedLarkConfig,
} from './protocol.js';

const logger = getLogger('lark');

export interface LarkWebhookHandler {
  readonly config: ResolvedLarkConfig;
  readonly isOpen: boolean;
  admitPlatform(name: string, event: unknown): void;
  admit(msg: LarkMessage, nativeEvent?: unknown): void;
  /** Changes when input opens, closes, or the transport disconnects. */
  inboundEpoch?(): number;
  /**
   * Queue a message that arrives before input opens, and admit it once open.
   * `overflow` and `stale` must not be acknowledged: the platform should retry.
   */
  offerInbound?(msg: LarkMessage, nativeEvent?: unknown, platformName?: string, epoch?: number): 'queued' | 'admitted' | 'dropped' | 'overflow' | 'stale';
  admitCardAction?(event: LarkCardAction): void;
  admitReaction?(event: LarkReactionEvent, type: LarkReactionEventType, eventId?: string): void;
}

export function registerLarkWebhookRoutes(
  http: HttpHost,
  handler: LarkWebhookHandler,
): HttpRouteRegistration[] {
  const path = handler.config.webhookPath;
  return [
    http.route('POST', path, (request, { remoteAddress }) => handleLarkWebhookRequest(request, handler, remoteAddress), { summary: 'Lark/Feishu event webhook', tags: ['lark'] }),
  ];
}

export async function handleLarkWebhookRequest(
  request: Request,
  handler: LarkWebhookHandler,
  remoteAddress?: string,
): Promise<Response> {
  const unavailable = () => new Response(JSON.stringify({ code: -1, msg: 'unavailable' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
  try {
    if (!handler.config.encryptKey && !handler.config.verificationToken
      && !verifyProtocolAccessToken(undefined, { headers: request.headers, url: request.url, remoteAddress })) {
      // Nothing proves the caller is Lark, so only direct loopback callers (local debugging) are admitted.
      logger.warn(formatCompact({ op: 'webhook', ok: false, error: 'rejected: configure verificationToken or encryptKey' }));
      return new Response('Forbidden', { status: 403, headers: { 'Content-Type': 'text/plain' } });
    }
    const epoch = handler.inboundEpoch?.();
    const rawBody = await readTextBody(request);

    let event: LarkEventBody;
    try {
      event = JSON.parse(rawBody) as LarkEventBody;
    } catch {
      return new Response(JSON.stringify({ code: 0, msg: 'success' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    // Signature first: it covers the raw (possibly encrypted) body.
    if (handler.config.encryptKey) {
      const timestamp = headerValue(request.headers, 'x-lark-request-timestamp');
      const nonce = headerValue(request.headers, 'x-lark-request-nonce');
      const signature = headerValue(request.headers, 'x-lark-signature');
      if (
        !timestamp
        || !nonce
        || !signature
        || !verifySignature(handler.config.encryptKey, timestamp, nonce, rawBody, signature)
      ) {
        logger.warn(formatCompact({ op: 'webhook', ok: false, error: 'invalid signature' }));
        return new Response('Forbidden', { status: 403, headers: { 'Content-Type': 'text/plain' } });
      }
    }

    if (typeof event?.encrypt === 'string') {
      if (!handler.config.encryptKey) {
        logger.warn(formatCompact({ op: 'webhook', ok: false, error: 'encrypted event received but encryptKey is not configured' }));
        return new Response(JSON.stringify({ code: -1, msg: 'Encrypt key is not configured' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
      }
      try {
        event = JSON.parse(decryptLarkEvent(handler.config.encryptKey, event.encrypt)) as LarkEventBody;
      } catch {
        logger.warn(formatCompact({ op: 'webhook', ok: false, error: 'event decryption failed' }));
        return new Response(JSON.stringify({ code: -1, msg: 'Decryption failed' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
      }
    }

    if (!event || typeof event !== 'object') {
      return new Response(JSON.stringify({ code: 0, msg: 'success' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    // Token and challenge live inside the decrypted event.
    if (handler.config.verificationToken) {
      const bodyToken = (event as LarkEventBody & { header?: { token?: unknown } }).header?.token ?? event.token;
      const token = typeof bodyToken === 'string' ? bodyToken : headerValue(request.headers, 'x-lark-request-token');
      if (!verifyToken(token, handler.config.verificationToken)) {
        logger.warn(formatCompact({ op: 'webhook', ok: false, error: 'invalid verification token' }));
        return new Response('Forbidden', { status: 403, headers: { 'Content-Type': 'text/plain' } });
      }
    }

    if (handler.inboundEpoch && epoch !== handler.inboundEpoch()) return unavailable();

    const eventName = event.type === 'event_callback'
      ? String(event.event?.type ?? event.type)
      : String(event.type ?? 'event');
    const headerEventType = (event as LarkEventBody & { header?: { event_type?: string } }).header?.event_type;
    const messageEvent = (event.type === 'event_callback' || headerEventType === 'im.message.receive_v1') && event.event?.message
      ? {
        ...event.event.message,
        sender: event.event.message.sender ?? event.event.sender,
      } satisfies LarkMessage
      : undefined;

    if (event.type === 'url_verification') {
      if (handler.isOpen) handler.admitPlatform(eventName, event);
      return new Response(JSON.stringify({ challenge: event.challenge }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    if (headerEventType === 'card.action.trigger' && handler.isOpen) handler.admitCardAction?.(event.event as LarkCardAction);
    if (isLarkReactionEventType(headerEventType) && handler.isOpen) {
      const eventId = (event as LarkEventBody & { header?: { event_id?: unknown } }).header?.event_id;
      handler.admitReaction?.(event.event as LarkReactionEvent, headerEventType, typeof eventId === 'string' ? eventId : undefined);
    }

    if (messageEvent) {
      // Pre-admission deliveries must survive until open. A handler without a queue keeps the old drop.
      const outcome = handler.offerInbound?.(messageEvent, event, eventName, epoch);
      if (outcome === 'overflow' || outcome === 'stale') return unavailable();
      if (outcome === undefined && handler.isOpen) {
        handler.admitPlatform(eventName, event);
        handler.admit(messageEvent, event);
      }
    } else if (handler.isOpen) handler.admitPlatform(eventName, event);

    return new Response(JSON.stringify({ code: 0, msg: 'success' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } catch (error) {
    logger.error('Webhook error:', error);
    return new Response(JSON.stringify({ code: -1, msg: 'Internal Server Error' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  }
}
