/**
 * Inbound media directories and protocol-server origins an Endpoint owns (#1250).
 *
 * An inbound `MediaRef kind: 'path'` names a file on this host. The Agent reads one only when the
 * Endpoint that produced the message declared the directory it writes its own downloads into, and
 * the file's real path (symbolic links resolved) lies inside that directory. Every other local path
 * in an inbound message — a platform field, a parsed text code, a forwarded node — is never read.
 */
export interface EndpointFetchedMedia {
  readonly bytes: Uint8Array;
  readonly contentType?: string;
}

export interface EndpointInboundMediaPort {
  /**
   * Directories this Endpoint writes downloaded inbound media into (absolute, or relative to the
   * process working directory). Read at the time a Turn is built, so it may follow configuration.
   * Declare only directories the Endpoint itself fills; never a project, data or home directory.
   */
  roots?(): readonly string[];
  /**
   * #1250 第 48 批: the protocol server this Endpoint is configured to talk to (`https://host:5140`,
   * `wss://host:3001`, …), when it hands out media URLs on its own port. A media download from a
   * platform message then keeps that exact origin's port; every other non-default port is still
   * refused, and the private-host and scheme checks still apply. Declare only the server address from
   * the Endpoint's own configuration, never an address taken from a message.
   */
  origins?(): readonly string[];
  /**
   * Optional platform-agnostic hook to refresh an expired or inaccessible media URL (for example a
   * time-limited CDN link) using the Endpoint's active session. Returns a fresh URL to retry, or
   * `undefined` when the URL cannot be refreshed.
   */
  refreshMediaUrl?(url: string): Promise<string | undefined>;
  /**
   * Optional platform-agnostic hook to fetch authenticated/private inbound media bytes using the
   * Endpoint's active credentials (for example a bot token or tenant access token). Implementations
   * must only send credentials to verified platform-owned media hosts and return `undefined` for
   * unrecognized URLs.
   */
  fetchMedia?(url: string): Promise<EndpointFetchedMedia | undefined>;
}

/** The Endpoint's inbound media port; a missing, malformed or throwing declaration is none. */
export function endpointInboundMediaOf(endpoint: unknown): EndpointInboundMediaPort | undefined {
  if (!endpoint || typeof endpoint !== 'object') return undefined;
  try {
    const port = (endpoint as { readonly inboundMedia?: unknown }).inboundMedia;
    if (!port || typeof port !== 'object') return undefined;
    const declared = port as {
      readonly roots?: unknown;
      readonly origins?: unknown;
      readonly refreshMediaUrl?: unknown;
      readonly fetchMedia?: unknown;
    };
    return typeof declared.roots === 'function'
      || typeof declared.origins === 'function'
      || typeof declared.refreshMediaUrl === 'function'
      || typeof declared.fetchMedia === 'function'
      ? port as EndpointInboundMediaPort
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Optional media-URL refresher declared on the Endpoint's `inboundMedia` port or directly on the
 * Endpoint instance. A missing or throwing declaration returns `undefined`.
 */
export function endpointRefreshMediaUrl(
  endpoint: unknown,
): ((url: string) => Promise<string | undefined>) | undefined {
  const port = endpointInboundMediaOf(endpoint);
  if (typeof port?.refreshMediaUrl === 'function') {
    const fn = port.refreshMediaUrl;
    return (url: string) => fn.call(port, url);
  }
  if (!endpoint || typeof endpoint !== 'object') return undefined;
  try {
    const direct = (endpoint as { readonly refreshMediaUrl?: unknown }).refreshMediaUrl;
    if (typeof direct === 'function') {
      return (url: string) => (direct as (u: string) => Promise<string | undefined>).call(endpoint, url);
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/**
 * Optional authenticated media fetcher declared on the Endpoint's `inboundMedia` port or directly
 * on the Endpoint instance. A missing or throwing declaration returns `undefined`.
 */
export function endpointFetchMedia(
  endpoint: unknown,
): ((url: string) => Promise<EndpointFetchedMedia | undefined>) | undefined {
  const port = endpointInboundMediaOf(endpoint);
  if (typeof port?.fetchMedia === 'function') {
    const fn = port.fetchMedia;
    return (url: string) => fn.call(port, url);
  }
  if (!endpoint || typeof endpoint !== 'object') return undefined;
  try {
    const direct = (endpoint as { readonly fetchMedia?: unknown }).fetchMedia;
    if (typeof direct === 'function') {
      return (url: string) => (direct as (u: string) => Promise<EndpointFetchedMedia | undefined>).call(endpoint, url);
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/** The declared roots, trimmed; a malformed or throwing port declares none. */
export function endpointInboundMediaRoots(endpoint: unknown): readonly string[] {
  const port = endpointInboundMediaOf(endpoint);
  if (!port?.roots) return Object.freeze([]);
  try {
    const roots = port.roots();
    if (!Array.isArray(roots)) return Object.freeze([]);
    return Object.freeze(roots.filter((root): root is string => typeof root === 'string' && root.trim() !== '')
      .map(root => root.trim()));
  } catch {
    return Object.freeze([]);
  }
}

const ORIGIN_SCHEMES: Readonly<Record<string, string>> = Object.freeze({ 'http:': 'http:', 'https:': 'https:', 'ws:': 'http:', 'wss:': 'https:' });

/**
 * The declared protocol-server origins as `URL.origin` writes them (`ws:` → `http:`, `wss:` → `https:`,
 * default ports dropped), without duplicates; anything that is not an http(s) / ws(s) URL, or a
 * malformed or throwing port, declares none.
 */
export function endpointInboundMediaOrigins(endpoint: unknown): readonly string[] {
  const port = endpointInboundMediaOf(endpoint);
  if (!port?.origins) return Object.freeze([]);
  try {
    const declared = port.origins();
    if (!Array.isArray(declared)) return Object.freeze([]);
    const origins = new Set<string>();
    for (const value of declared) {
      if (typeof value !== 'string' || !value.trim()) continue;
      let url: URL;
      try { url = new URL(value.trim()); } catch { continue; }
      const scheme = ORIGIN_SCHEMES[url.protocol];
      if (!scheme || !url.hostname) continue;
      if (scheme !== url.protocol) url = new URL(`${scheme}//${url.host}`);
      origins.add(url.origin);
    }
    return Object.freeze([...origins]);
  } catch {
    return Object.freeze([]);
  }
}
