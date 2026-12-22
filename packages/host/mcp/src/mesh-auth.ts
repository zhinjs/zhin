/**
 * MCP Bearer auth helpers — exported for unit tests (L4 mesh-auth contract).
 */
import { timingSafeEqual } from 'node:crypto';

export interface McpAuthConfig {
  allowUnauthenticatedLocalhost?: boolean;
}

export function timingSafeEqualString(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/** What the auth helpers read from a request: its headers and the peer address. */
export interface McpAuthRequest {
  readonly headers: Headers;
  readonly remoteAddress?: string;
}

const LOCAL_AUTHORITY = /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|(?:host|gateway)\.docker\.internal)(?::\d+)?$/iu;
const LOOPBACK_ORIGIN = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/iu;

export function isLocalhost(req: McpAuthRequest): boolean {
  const addr = req.remoteAddress ?? '';
  // Proxied requests are never local, whatever the proxy's own address.
  if (req.headers.has('x-forwarded-for') || req.headers.has('forwarded')) return false;
  // Neither is a browser page from another origin, although its browser runs on this machine.
  const origin = req.headers.get('origin');
  if (origin !== null && !LOOPBACK_ORIGIN.test(origin)) return false;
  // A rebound DNS name makes a page same-origin, and same-origin GETs carry no Origin.
  const host = req.headers.get('host');
  if (host !== null && !LOCAL_AUTHORITY.test(host)) return false;
  return (
    addr === '127.0.0.1'
    || addr === '::1'
    || addr === '::ffff:127.0.0.1'
  );
}

export function mcpAuthRequired(
  _body: unknown,
  req: McpAuthRequest,
  mcpCfg: McpAuthConfig,
  isProduction: boolean,
): boolean {
  if (!isProduction && mcpCfg.allowUnauthenticatedLocalhost !== false && isLocalhost(req)) {
    return false;
  }
  return true;
}

export function verifyMcpBearer(
  req: McpAuthRequest,
  expectedToken: string,
): boolean {
  if (!expectedToken) return false;
  const auth = req.headers.get('authorization') ?? '';
  const reqToken = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  return timingSafeEqualString(expectedToken, reqToken);
}
