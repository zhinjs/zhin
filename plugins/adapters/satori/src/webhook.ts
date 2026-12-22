/**
 * Satori webhook HTTP: token → opcode → parse → admit.
 */
import { timingSafeEqual } from 'node:crypto';
import { verifyProtocolAccessToken, type HttpHost, type HttpRouteRegistration } from '@zhin.js/http';
import { getLogger } from '@zhin.js/logger';
import {
  SatoriOpcode,
  type ResolvedSatoriWebhookConfig,
} from './protocol.js';

const logger = getLogger('satori');

export interface SatoriWebhookHandler {
  readonly config: ResolvedSatoriWebhookConfig;
  readonly isOpen: boolean;
  acceptHttp(request: Request): Promise<Response>;
}

export function registerSatoriWebhookRoutes(
  http: HttpHost,
  handler: SatoriWebhookHandler,
): HttpRouteRegistration[] {
  const path = handler.config.path;
  return [
    http.route('POST', path, (request, { remoteAddress }) => handleSatoriWebhookRequest(request, handler, remoteAddress), { summary: 'Satori webhook callback', tags: ['satori'] }),
  ];
}

export async function handleSatoriWebhookRequest(
  request: Request,
  handler: SatoriWebhookHandler,
  remoteAddress?: string,
): Promise<Response> {
  try {
    if (!verifySatoriToken(handler.config.token, { headers: request.headers, remoteAddress })) {
      return new Response(JSON.stringify({ message: 'Unauthorized' }), { status: 403, headers: { 'Content-Type': 'application/json' } });
    }
    const opcode = resolveSatoriOpcode(request);
    if (opcode !== SatoriOpcode.EVENT && opcode !== SatoriOpcode.META) {
      return new Response(JSON.stringify({ message: 'OK' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (handler.isOpen) return await handler.acceptHttp(request);
    return new Response(JSON.stringify({ status: 'ok' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } catch (error) {
    logger.error('Satori webhook error:', error);
    return new Response(JSON.stringify({ message: 'Internal Server Error' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  }
}

export function resolveSatoriOpcode(request: { readonly headers: Headers }): number | undefined {
  const value = request.headers.get('satori-opcode');
  if (value == null || value === '') return undefined;
  const parsed = Number.parseInt(String(value), 10);
  return Number.isNaN(parsed) ? undefined : parsed;
}

/** Without a configured token only direct loopback callers are admitted. */
export function verifySatoriToken(
  token: string | undefined,
  request: { readonly headers: Headers; readonly remoteAddress?: string },
): boolean {
  if (!token) return verifyProtocolAccessToken(undefined, { url: '/', ...request });
  const auth = request.headers.get('authorization') ?? '';
  const expected = Buffer.from(`Bearer ${token}`, 'utf8');
  const actual = Buffer.from(auth, 'utf8');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
