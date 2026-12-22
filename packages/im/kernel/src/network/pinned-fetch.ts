/**
 * `fetch` for one hop to addresses the caller has already checked (DNS pinning).
 *
 * `fetch` resolves the name again when it connects, so a check made before it can be bypassed by an
 * answer that changes in between. This connects to the checked addresses only, while `Host`, SNI and
 * certificate verification keep using the URL's host name. The body streams, so callers keep their own
 * size limits. Redirects are returned, never followed: each hop has to be checked by the caller.
 */
import type * as http from 'node:http';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { isIPv4 } from 'node:net';
import { normalizeHeaders, sniHostName } from './pinned-transport.js';

export interface PinnedFetchInit {
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly signal?: AbortSignal;
}

/** Statuses for which `Response` refuses a body. */
const NULL_BODY_STATUSES: ReadonlySet<number> = new Set([204, 205, 304]);

/** Sends one request for `url`, connecting only to `addresses` (IPv4 first, the next when a connection fails). */
export async function pinnedFetch(url: URL, addresses: readonly string[], init: PinnedFetchInit = {}): Promise<Response> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new TypeError(`Unsupported protocol ${url.protocol}`);
  if (addresses.length === 0) throw new TypeError('pinnedFetch needs at least one checked address');
  const ordered = [...addresses].sort((a, b) => Number(isIPv4(b)) - Number(isIPv4(a)));
  let failure: unknown;
  for (const address of ordered) {
    try {
      return await fetchFromAddress(url, address, init);
    } catch (error) {
      failure = error;
      // Only a connection that was never established is safe to repeat.
      if (init.signal?.aborted || (error as NodeJS.ErrnoException).syscall !== 'connect') throw error;
    }
  }
  throw failure;
}

async function fetchFromAddress(url: URL, address: string, init: PinnedFetchInit): Promise<Response> {
  init.signal?.throwIfAborted();
  const { Readable } = await import('node:stream');
  const send = (url.protocol === 'https:' ? (await import('node:https')).request : (await import('node:http')).request) as typeof http.request;
  const servername = url.protocol === 'https:' ? sniHostName(url) : undefined;
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(init.headers ?? {})) {
    if (!/^(?:host|accept-encoding|content-length|transfer-encoding|connection)$/iu.test(name)) headers[name] = value;
  }
  return new Promise<Response>((resolve, reject) => {
    const request = send({
      protocol: url.protocol,
      hostname: address,
      port: url.port || undefined,
      path: `${url.pathname}${url.search}`,
      method: init.method ?? 'GET',
      headers: {
        ...headers,
        Host: url.host,
        'Accept-Encoding': 'identity',
        ...(init.body !== undefined ? { 'Content-Length': String(Buffer.byteLength(init.body)) } : {}),
      },
      // A pooled socket could have been opened by a request that was not pinned.
      agent: false,
      ...(init.signal ? { signal: init.signal } : {}),
      ...(servername ? { servername } : {}),
    }, (response) => {
      const status = response.statusCode ?? 0;
      const empty = NULL_BODY_STATUSES.has(status) || init.method === 'HEAD';
      if (empty) response.resume();
      try {
        resolve(new Response(empty ? null : Readable.toWeb(response) as NodeReadableStream as unknown as ReadableStream, {
          status,
          statusText: response.statusMessage ?? '',
          headers: normalizeHeaders(response.headers),
        }));
      } catch (error) {
        response.destroy();
        reject(error);
      }
    });
    request.once('error', error => reject(init.signal?.aborted ? init.signal.reason ?? error : error));
    request.end(init.body);
  });
}
