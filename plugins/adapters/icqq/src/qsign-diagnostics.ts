import type { LookupAddress } from 'node:dns';
import { lookup as defaultDnsLookup } from 'node:dns/promises';
import type * as http from 'node:http';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import type { QsignProbeItem } from './ops-types.js';

export interface QsignResolvedAddress {
  readonly address: string;
  readonly family: number;
}

export type QsignDnsLookup = (
  hostname: string,
  options: { readonly all: true; readonly verbatim: true },
) => Promise<readonly QsignResolvedAddress[]>;

export type QsignFetch = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

export interface QsignPinnedHopResult {
  readonly status: number;
  readonly location: string | null;
}

export type PinnedQsignRequest = (
  url: URL,
  addresses: readonly QsignResolvedAddress[],
  headers: Readonly<Record<string, string>>,
  signal: AbortSignal,
) => Promise<QsignPinnedHopResult>;

export interface QsignProbeOptions {
  readonly endpointId?: string;
  readonly protocol?: QsignProbeItem['protocol'];
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly lookup?: QsignDnsLookup;
  readonly fetch?: QsignFetch;
  readonly pinnedRequest?: PinnedQsignRequest;
}

const DEFAULT_QSIGN_TIMEOUT_MS = 5_000;
const MIN_QSIGN_TIMEOUT_MS = 200;
const MAX_QSIGN_TIMEOUT_MS = 10_000;
const MAX_REDIRECT_HOPS = 2;

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata',
  'metadata.google.internal',
  'metadata.google.com',
  'metadata.goog',
  'instance-data',
]);

const BLOCKED_HOSTNAME_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.localdomain',
  '.home.arpa',
  '.onion',
];

/** Host-internal endpoints inside otherwise public IPv4 space (Azure WireServer / Alibaba metadata). */
const HOST_INTERNAL_IPV4: ReadonlySet<string> = new Set(['168.63.129.16', '100.100.100.200']);

/**
 * IPv6 is an allow-list matching `@zhin.js/kernel`'s `isBlockedIpAddress`:
 * only global unicast (2000::/3) is public, minus ranges that embed/tunnel IPv4 or are non-routable.
 * NAT64 (`64:ff9b::/96`, `64:ff9b:1::/48`), IPv4-compatible `::/96`, site-local `fec0::/10`,
 * discard `100::/64`, ULA, link-local, and multicast are all refused.
 */
const GLOBAL_IPV6 = new BlockList();
GLOBAL_IPV6.addSubnet('2000::', 3, 'ipv6');
const SPECIAL_GLOBAL_IPV6 = new BlockList();
for (const [base, bits] of [
  ['2001::', 32],
  ['2001:2::', 48],
  ['2001:10::', 28],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
] as const) {
  SPECIAL_GLOBAL_IPV6.addSubnet(base, bits, 'ipv6');
}

function stripZoneId(address: string): string {
  const idx = address.indexOf('%');
  return idx >= 0 ? address.slice(0, idx) : address;
}

export function isBlockedIpAddress(address: string): boolean {
  const normalized = stripZoneId(address.trim()).toLowerCase().replace(/^\[|\]$/gu, '');
  const family = isIP(normalized);
  if (family === 4) {
    const octets = normalized.split('.').map(Number);
    const [a, b, c] = octets;
    return a === 0
      || a === 10
      || a === 127
      || (a === 100 && b! >= 64 && b! <= 127)
      || (a === 169 && b === 254)
      || (a === 172 && b! >= 16 && b! <= 31)
      || (a === 192 && b === 0)
      || (a === 192 && b === 88 && c === 99)
      || (a === 192 && b === 168)
      || (a === 198 && (b === 18 || b === 19))
      || (a === 198 && b === 51 && c === 100)
      || (a === 203 && b === 0 && c === 113)
      || a! >= 224
      || HOST_INTERNAL_IPV4.has(normalized);
  }
  if (family === 6) {
    if (normalized === '::' || normalized === '::1') return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(normalized)?.[1];
    if (mapped) return isBlockedIpAddress(mapped);
    let canonical: string;
    try {
      canonical = new URL(`http://[${normalized}]/`).hostname.slice(1, -1);
    } catch {
      return true;
    }
    if (canonical === '::' || canonical === '::1') return true;
    const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(canonical);
    if (mappedHex) {
      const high = Number.parseInt(mappedHex[1]!, 16);
      const low = Number.parseInt(mappedHex[2]!, 16);
      return isBlockedIpAddress([high >>> 8, high & 255, low >>> 8, low & 255].join('.'));
    }
    return !GLOBAL_IPV6.check(canonical, 'ipv6') || SPECIAL_GLOBAL_IPV6.check(canonical, 'ipv6');
  }
  return true;
}

export function redactSignUrl(url: URL): string {
  return `${url.origin}${url.pathname}`;
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new Error('The operation was aborted');
}

function raceAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    promise.catch(() => undefined);
    return Promise.reject(abortReason(signal));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortReason(signal));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

export async function validateSafeQsignUrl(
  rawUrl: string,
  lookup: QsignDnsLookup = defaultDnsLookup,
  signal?: AbortSignal,
): Promise<
  | {
      readonly ok: true;
      readonly url: URL;
      readonly urlDisplay: string;
      readonly host: string;
      readonly addresses: readonly QsignResolvedAddress[];
    }
  | {
      readonly ok: false;
      readonly urlDisplay?: string;
      readonly host?: string;
      readonly blocked: boolean;
      readonly message: string;
    }
> {
  signal?.throwIfAborted();
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, blocked: false, message: '签名服务地址为空' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, blocked: true, message: '签名服务地址格式无效，请提供完整 http/https URL' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, blocked: true, message: `不允许的协议 ${parsed.protocol}，仅支持 http 或 https` };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, host: parsed.host, urlDisplay: redactSignUrl(parsed), blocked: true, message: '签名服务地址不得包含内嵌用户名或密码' };
  }

  const urlDisplay = redactSignUrl(parsed);
  const rawHost = parsed.hostname.replace(/^\[(.*)\]$/u, '$1').replace(/\.+$/u, '').toLowerCase();
  if (!rawHost) {
    return { ok: false, urlDisplay, blocked: true, message: '签名服务地址缺少有效主机名' };
  }
  if (BLOCKED_HOSTNAMES.has(rawHost) || BLOCKED_HOSTNAME_SUFFIXES.some(suffix => rawHost.endsWith(suffix))) {
    return {
      ok: false,
      host: parsed.host,
      urlDisplay,
      blocked: true,
      message: `已拦截受限主机 ${parsed.host}（SSRF 安全策略禁止探测本机/内网域名）`,
    };
  }

  const cleanHostIp = stripZoneId(rawHost);
  const literalFamily = isIP(cleanHostIp);
  if (literalFamily) {
    if (isBlockedIpAddress(cleanHostIp)) {
      return {
        ok: false,
        host: parsed.host,
        urlDisplay,
        blocked: true,
        message: `已拦截受限 IP ${parsed.host}（SSRF 安全策略禁止探测回环/内网/元数据地址）`,
      };
    }
    return {
      ok: true,
      url: parsed,
      urlDisplay,
      host: parsed.host,
      addresses: [{ address: cleanHostIp, family: literalFamily }],
    };
  }

  let addresses: readonly QsignResolvedAddress[];
  try {
    addresses = await raceAbort(lookup(rawHost, { all: true, verbatim: true }), signal);
  } catch (error) {
    if (signal?.aborted) throw error;
    return {
      ok: false,
      host: parsed.host,
      urlDisplay,
      blocked: false,
      message: `域名解析失败：无法解析 ${parsed.host}`,
    };
  }

  if (!addresses || addresses.length === 0) {
    return {
      ok: false,
      host: parsed.host,
      urlDisplay,
      blocked: false,
      message: `域名解析结果为空：${parsed.host}`,
    };
  }

  const normalizedAddresses: QsignResolvedAddress[] = [];
  for (const entry of addresses) {
    const clean = stripZoneId((entry?.address ?? '').trim());
    const family = entry?.family === 4 || entry?.family === 6 ? entry.family : isIP(clean);
    if (!clean || !family || isBlockedIpAddress(clean)) {
      return {
        ok: false,
        host: parsed.host,
        urlDisplay,
        blocked: true,
        message: `已拦截解析至内网/回环地址的主机 ${parsed.host}（SSRF 防护）`,
      };
    }
    normalizedAddresses.push({ address: clean, family });
  }

  return { ok: true, url: parsed, urlDisplay, host: parsed.host, addresses: normalizedAddresses };
}

function bareUrlHost(url: URL): string {
  return url.hostname.replace(/^\[|\]$/gu, '');
}

/** SNI carries a host name without the trailing root dot (RFC 6066 §3); omitted for IP literals. */
function sniHostName(url: URL): string | undefined {
  const host = bareUrlHost(url);
  if (isIP(host)) return undefined;
  const name = host.replace(/\.+$/u, '');
  return name || undefined;
}

function createPinnedLookup(addresses: readonly QsignResolvedAddress[]): LookupFunction {
  const normalized: readonly LookupAddress[] = addresses.map((entry) => ({
    address: entry.address,
    family: entry.family === 4 || entry.family === 6 ? entry.family : isIP(entry.address),
  }));
  return (_hostname, options, callback) => {
    const cb = (typeof options === 'function' ? options : callback) as (
      err: NodeJS.ErrnoException | null,
      address: string | LookupAddress[],
      family?: number,
    ) => void;
    const opts = typeof options === 'function' ? undefined : options;
    const requestedFamily = opts?.family === 4 || opts?.family === 6 ? opts.family : 0;
    const matches = requestedFamily
      ? normalized.filter((entry) => entry.family === requestedFamily)
      : normalized;

    queueMicrotask(() => {
      if (matches.length === 0) {
        const err = new Error('No pinned IP address matches requested address family') as NodeJS.ErrnoException;
        err.code = 'ENOTFOUND';
        cb(err, '');
        return;
      }
      if (opts?.all) {
        cb(null, matches.map((entry) => ({ address: entry.address, family: entry.family })));
        return;
      }
      const first = matches[0]!;
      cb(null, first.address, first.family);
    });
  };
}

export interface PinnedQsignTlsOptions {
  readonly ca?: string | Buffer;
}

/**
 * Connects strictly to the pre-validated IP address(es) without re-resolving DNS (anti-DNS-rebinding),
 * while preserving the original hostname in TLS SNI and the `Host` request header.
 */
export function createPinnedQsignRequest(tls: PinnedQsignTlsOptions = {}): PinnedQsignRequest {
  return async (url, addresses, headers, signal) => {
    signal.throwIfAborted();
    if (addresses.length === 0) {
      throw new Error(`No validated addresses available for ${url.hostname}`);
    }
    const send = (
      url.protocol === 'https:' ? (await import('node:https')).request : (await import('node:http')).request
    ) as typeof http.request;
    return new Promise<QsignPinnedHopResult>((resolve, reject) => {
      let settled = false;
      const host = bareUrlHost(url);
      const servername = url.protocol === 'https:' ? sniHostName(url) : undefined;
      const onAbort = () => fail(abortReason(signal));
      const request = send(
        {
          protocol: url.protocol,
          hostname: host,
          port: url.port || undefined,
          path: `${url.pathname}${url.search}`,
          method: 'GET',
          headers: { ...headers, Host: url.host },
          agent: false,
          lookup: createPinnedLookup(addresses),
          signal,
          ...(servername ? { servername } : {}),
          ...(tls.ca !== undefined ? { ca: tls.ca } : {}),
        },
        (response) => {
          if (settled) {
            response.destroy();
            return;
          }
          settled = true;
          signal.removeEventListener('abort', onAbort);
          const status = response.statusCode ?? 0;
          const rawLocation = response.headers.location;
          const location = Array.isArray(rawLocation) ? rawLocation[0] ?? null : rawLocation ?? null;
          response.destroy();
          resolve({ status, location });
        },
      );
      const fail = (error: unknown) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        reject(error);
        try {
          request.destroy();
        } catch {
          // already destroyed
        }
      };
      signal.addEventListener('abort', onAbort, { once: true });
      request.once('error', fail);
      request.end();
    });
  };
}

const requestPinnedQsign: PinnedQsignRequest = createPinnedQsignRequest();

function clampTimeoutMs(timeoutMs: number | undefined): number {
  if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs)) return DEFAULT_QSIGN_TIMEOUT_MS;
  return Math.max(MIN_QSIGN_TIMEOUT_MS, Math.min(MAX_QSIGN_TIMEOUT_MS, Math.round(timeoutMs)));
}

function isRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

async function executeQsignHop(
  url: URL,
  addresses: readonly QsignResolvedAddress[],
  signal: AbortSignal,
  customFetch?: QsignFetch,
  pinnedRequest: PinnedQsignRequest = requestPinnedQsign,
): Promise<QsignPinnedHopResult> {
  const headers = {
    accept: 'application/json, text/plain, */*',
    'user-agent': 'Zhin-ICQQ-Diagnostics/1.0',
  };
  if (customFetch) {
    const response = await raceAbort(
      customFetch(url.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal,
        headers,
      }),
      signal,
    );
    const location = response.headers.get('location');
    await response.body?.cancel().catch(() => undefined);
    return { status: response.status, location };
  }
  return raceAbort(pinnedRequest(url, addresses, headers, signal), signal);
}

export async function probeQsignEndpoint(
  rawUrl: string,
  options: QsignProbeOptions = {},
): Promise<QsignProbeItem> {
  const checkedAt = Date.now();
  const lookup = options.lookup ?? defaultDnsLookup;
  const timeoutMs = clampTimeoutMs(options.timeoutMs);

  if (!rawUrl.trim()) {
    return {
      ...(options.endpointId ? { endpointId: options.endpointId } : {}),
      configured: false,
      ok: false,
      reachable: false,
      checkedAt,
      message: '签名服务地址为空',
      ...(options.protocol ? { protocol: options.protocol } : {}),
    };
  }

  const callerSignal = options.signal;
  if (callerSignal?.aborted) {
    return {
      ...(options.endpointId ? { endpointId: options.endpointId } : {}),
      configured: true,
      ok: false,
      reachable: false,
      checkedAt,
      message: '健康探测已被请求方取消',
      ...(options.protocol ? { protocol: options.protocol } : {}),
    };
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error('qsign_probe_timeout'));
  }, timeoutMs);
  timer.unref?.();

  const onCallerAbort = () => controller.abort(callerSignal?.reason);
  callerSignal?.addEventListener('abort', onCallerAbort, { once: true });

  const startedAt = performance.now();
  let currentDisplay: string | undefined;
  let currentHost: string | undefined;

  try {
    const initial = await validateSafeQsignUrl(rawUrl, lookup, controller.signal);
    if (!initial.ok) {
      return {
        ...(options.endpointId ? { endpointId: options.endpointId } : {}),
        configured: true,
        ok: false,
        reachable: false,
        ...(initial.blocked ? { blocked: true } : {}),
        ...(initial.urlDisplay ? { urlDisplay: initial.urlDisplay } : {}),
        ...(initial.host ? { host: initial.host } : {}),
        checkedAt,
        message: initial.message,
        ...(options.protocol ? { protocol: options.protocol } : {}),
      };
    }

    let currentUrl = initial.url;
    currentDisplay = initial.urlDisplay;
    currentHost = initial.host;
    let currentAddresses = initial.addresses;

    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
      const { status, location } = await executeQsignHop(
        currentUrl,
        currentAddresses,
        controller.signal,
        options.fetch,
        options.pinnedRequest,
      );

      if (isRedirectStatus(status) && location) {
        if (hop === MAX_REDIRECT_HOPS) {
          return {
            ...(options.endpointId ? { endpointId: options.endpointId } : {}),
            configured: true,
            ok: false,
            reachable: false,
            statusCode: status,
            latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
            urlDisplay: currentDisplay,
            host: currentHost,
            checkedAt,
            message: `探测重定向次数超过上限（HTTP ${status}）`,
            ...(options.protocol ? { protocol: options.protocol } : {}),
          };
        }
        let nextRaw: string;
        try {
          nextRaw = new URL(location, currentUrl).toString();
        } catch {
          return {
            ...(options.endpointId ? { endpointId: options.endpointId } : {}),
            configured: true,
            ok: false,
            reachable: false,
            blocked: true,
            statusCode: status,
            latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
            urlDisplay: currentDisplay,
            host: currentHost,
            checkedAt,
            message: '探测遇到无效的重定向目标，已中止',
            ...(options.protocol ? { protocol: options.protocol } : {}),
          };
        }
        const validatedNext = await validateSafeQsignUrl(nextRaw, lookup, controller.signal);
        if (!validatedNext.ok) {
          return {
            ...(options.endpointId ? { endpointId: options.endpointId } : {}),
            configured: true,
            ok: false,
            reachable: false,
            blocked: validatedNext.blocked,
            statusCode: status,
            latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
            urlDisplay: currentDisplay,
            host: currentHost,
            checkedAt,
            message: `重定向目标未通过安全校验：${validatedNext.message}`,
            ...(options.protocol ? { protocol: options.protocol } : {}),
          };
        }
        currentUrl = validatedNext.url;
        currentDisplay = validatedNext.urlDisplay;
        currentHost = validatedNext.host;
        currentAddresses = validatedNext.addresses;
        continue;
      }

      const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
      const reachable = status >= 200 && status < 500;
      const message = status >= 200 && status < 400
        ? `签名服务连通正常（HTTP ${status}，${latencyMs} ms）`
        : status < 500
          ? `签名服务可连通（HTTP ${status}，${latencyMs} ms）`
          : `签名服务返回服务端异常（HTTP ${status}，${latencyMs} ms）`;

      return {
        ...(options.endpointId ? { endpointId: options.endpointId } : {}),
        configured: true,
        ok: reachable,
        reachable,
        statusCode: status,
        latencyMs,
        urlDisplay: currentDisplay,
        host: currentHost,
        checkedAt,
        message,
        ...(options.protocol ? { protocol: options.protocol } : {}),
      };
    }
  } catch {
    const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
    let fallbackDisplay = currentDisplay;
    let fallbackHost = currentHost;
    if (!fallbackHost) {
      try {
        const parsed = new URL(rawUrl.trim());
        fallbackDisplay = redactSignUrl(parsed);
        fallbackHost = parsed.host;
      } catch {
        // leave undefined
      }
    }
    return {
      ...(options.endpointId ? { endpointId: options.endpointId } : {}),
      configured: true,
      ok: false,
      reachable: false,
      ...(timedOut ? { timedOut: true } : {}),
      latencyMs,
      ...(fallbackDisplay ? { urlDisplay: fallbackDisplay } : {}),
      ...(fallbackHost ? { host: fallbackHost } : {}),
      checkedAt,
      message: timedOut
        ? `签名服务探测超时（>${timeoutMs} ms）`
        : callerSignal?.aborted
          ? '健康探测已取消'
          : `无法连接到签名服务 ${fallbackHost ?? '目标地址'}（网络不可达或连接被拒绝）`,
      ...(options.protocol ? { protocol: options.protocol } : {}),
    };
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener('abort', onCallerAbort);
  }

  return {
    ...(options.endpointId ? { endpointId: options.endpointId } : {}),
    configured: true,
    ok: false,
    reachable: false,
    ...(currentDisplay ? { urlDisplay: currentDisplay } : {}),
    ...(currentHost ? { host: currentHost } : {}),
    checkedAt,
    message: '签名服务探测未能完成',
    ...(options.protocol ? { protocol: options.protocol } : {}),
  };
}
