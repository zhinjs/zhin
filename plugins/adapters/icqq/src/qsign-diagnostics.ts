import { lookup as defaultDnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import type { QsignProbeItem } from './ops-types.js';

export type QsignDnsLookup = (
  hostname: string,
  options: { readonly all: true; readonly verbatim: true },
) => Promise<readonly { readonly address: string; readonly family: number }[]>;

export type QsignFetch = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

export interface QsignProbeOptions {
  readonly endpointId?: string;
  readonly protocol?: QsignProbeItem['protocol'];
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly lookup?: QsignDnsLookup;
  readonly fetch?: QsignFetch;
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

function stripZoneId(address: string): string {
  const idx = address.indexOf('%');
  return idx >= 0 ? address.slice(0, idx) : address;
}

function parseIpv4Int(ip: string): number | undefined {
  const parts = ip.split('.');
  if (parts.length !== 4) return undefined;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/u.test(part)) return undefined;
    const num = Number(part);
    if (!Number.isInteger(num) || num < 0 || num > 255) return undefined;
    value = ((value << 8) | num) >>> 0;
  }
  return value;
}

function isBlockedIpv4(ip: string): boolean {
  const addr = parseIpv4Int(ip);
  if (addr === undefined) return true;
  const a = (addr >>> 24) & 0xff;
  const b = (addr >>> 16) & 0xff;
  const c = (addr >>> 8) & 0xff;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8 RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 IETF protocol
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true; // 224.0.0.0/4 multicast & 240.0.0.0/4 reserved/broadcast
  return false;
}

function expandIpv6Groups(raw: string): number[] | undefined {
  const lower = stripZoneId(raw).toLowerCase();
  const mappedDotted = lower.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/u);
  let normalized = lower;
  if (mappedDotted) {
    const ipv4Int = parseIpv4Int(mappedDotted[2]!);
    if (ipv4Int === undefined) return undefined;
    const hi = ((ipv4Int >>> 16) & 0xffff).toString(16);
    const lo = (ipv4Int & 0xffff).toString(16);
    normalized = `${mappedDotted[1]}${hi}:${lo}`;
  }
  const halves = normalized.split('::');
  if (halves.length > 2) return undefined;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && missing !== 0) return undefined;
  if (halves.length === 2 && missing < 0) return undefined;
  const groups = [
    ...left,
    ...Array.from({ length: Math.max(0, missing) }, () => '0'),
    ...right,
  ];
  if (groups.length !== 8) return undefined;
  const nums: number[] = [];
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/u.test(group)) return undefined;
    nums.push(Number.parseInt(group, 16));
  }
  return nums;
}

function isBlockedIpv6(ip: string): boolean {
  const g = expandIpv6Groups(ip);
  if (!g) return true;
  const allZeroPrefix = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0;
  // ::/128 and ::1/128
  if (allZeroPrefix && g[5] === 0 && g[6] === 0 && (g[7] === 0 || g[7] === 1)) return true;
  // ::ffff:0:0/96 IPv4-mapped IPv6
  if (allZeroPrefix && g[5] === 0xffff) {
    const hi = g[6]!;
    const lo = g[7]!;
    const ipv4 = `${(hi >>> 8) & 0xff}.${hi & 0xff}.${(lo >>> 8) & 0xff}.${lo & 0xff}`;
    return isBlockedIpv4(ipv4);
  }
  // fc00::/7 ULA (fc00..fdff), fe80::/10 link-local, ff00::/8 multicast
  if ((g[0]! & 0xfe00) === 0xfc00) return true;
  if ((g[0]! & 0xffc0) === 0xfe80) return true;
  if ((g[0]! & 0xff00) === 0xff00) return true;
  // 100::/64 discard
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true;
  // 2001:db8::/32 documentation
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true;
  return false;
}

export function isBlockedIpAddress(ip: string): boolean {
  const clean = stripZoneId(ip.trim());
  const family = isIP(clean);
  if (family === 4) return isBlockedIpv4(clean);
  if (family === 6) return isBlockedIpv6(clean);
  return true;
}

export function redactSignUrl(url: URL): string {
  return `${url.origin}${url.pathname}`;
}

export async function validateSafeQsignUrl(
  rawUrl: string,
  lookup: QsignDnsLookup = defaultDnsLookup,
): Promise<
  | { readonly ok: true; readonly url: URL; readonly urlDisplay: string; readonly host: string }
  | { readonly ok: false; readonly urlDisplay?: string; readonly host?: string; readonly blocked: boolean; readonly message: string }
> {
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

  if (isIP(stripZoneId(rawHost))) {
    if (isBlockedIpAddress(rawHost)) {
      return {
        ok: false,
        host: parsed.host,
        urlDisplay,
        blocked: true,
        message: `已拦截受限 IP ${parsed.host}（SSRF 安全策略禁止探测回环/内网/元数据地址）`,
      };
    }
    return { ok: true, url: parsed, urlDisplay, host: parsed.host };
  }

  let addresses: readonly { readonly address: string; readonly family: number }[];
  try {
    addresses = await lookup(rawHost, { all: true, verbatim: true });
  } catch {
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

  for (const entry of addresses) {
    if (isBlockedIpAddress(entry.address)) {
      return {
        ok: false,
        host: parsed.host,
        urlDisplay,
        blocked: true,
        message: `已拦截解析至内网/回环地址的主机 ${parsed.host}（SSRF 防护）`,
      };
    }
  }

  return { ok: true, url: parsed, urlDisplay, host: parsed.host };
}

function clampTimeoutMs(timeoutMs: number | undefined): number {
  if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs)) return DEFAULT_QSIGN_TIMEOUT_MS;
  return Math.max(MIN_QSIGN_TIMEOUT_MS, Math.min(MAX_QSIGN_TIMEOUT_MS, Math.round(timeoutMs)));
}

function isRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

export async function probeQsignEndpoint(
  rawUrl: string,
  options: QsignProbeOptions = {},
): Promise<QsignProbeItem> {
  const checkedAt = Date.now();
  const lookup = options.lookup ?? defaultDnsLookup;
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = clampTimeoutMs(options.timeoutMs);

  const initial = await validateSafeQsignUrl(rawUrl, lookup);
  if (!initial.ok) {
    return {
      ...(options.endpointId ? { endpointId: options.endpointId } : {}),
      configured: Boolean(rawUrl.trim()),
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

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error('qsign_probe_timeout'));
  }, timeoutMs);
  timer.unref?.();

  const callerSignal = options.signal;
  if (callerSignal?.aborted) {
    clearTimeout(timer);
    return {
      ...(options.endpointId ? { endpointId: options.endpointId } : {}),
      configured: true,
      ok: false,
      reachable: false,
      urlDisplay: initial.urlDisplay,
      host: initial.host,
      checkedAt,
      message: '健康探测已被请求方取消',
      ...(options.protocol ? { protocol: options.protocol } : {}),
    };
  }
  const onCallerAbort = () => controller.abort(callerSignal?.reason);
  callerSignal?.addEventListener('abort', onCallerAbort, { once: true });

  const startedAt = performance.now();
  let currentUrl = initial.url;
  let currentDisplay = initial.urlDisplay;
  let currentHost = initial.host;

  try {
    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
      const response = await doFetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          accept: 'application/json, text/plain, */*',
          'user-agent': 'Zhin-ICQQ-Diagnostics/1.0',
        },
      });
      const location = response.headers.get('location');
      await response.body?.cancel().catch(() => undefined);

      if (isRedirectStatus(response.status) && location) {
        if (hop === MAX_REDIRECT_HOPS) {
          return {
            ...(options.endpointId ? { endpointId: options.endpointId } : {}),
            configured: true,
            ok: false,
            reachable: false,
            statusCode: response.status,
            latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
            urlDisplay: currentDisplay,
            host: currentHost,
            checkedAt,
            message: `探测重定向次数超过上限（HTTP ${response.status}）`,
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
            statusCode: response.status,
            latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
            urlDisplay: currentDisplay,
            host: currentHost,
            checkedAt,
            message: '探测遇到无效的重定向目标，已中止',
            ...(options.protocol ? { protocol: options.protocol } : {}),
          };
        }
        const validatedNext = await validateSafeQsignUrl(nextRaw, lookup);
        if (!validatedNext.ok) {
          return {
            ...(options.endpointId ? { endpointId: options.endpointId } : {}),
            configured: true,
            ok: false,
            reachable: false,
            blocked: validatedNext.blocked,
            statusCode: response.status,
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
        continue;
      }

      const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
      const statusCode = response.status;
      const reachable = statusCode >= 200 && statusCode < 500;
      const message = statusCode >= 200 && statusCode < 400
        ? `签名服务连通正常（HTTP ${statusCode}，${latencyMs} ms）`
        : statusCode < 500
          ? `签名服务可连通（HTTP ${statusCode}，${latencyMs} ms）`
          : `签名服务返回服务端异常（HTTP ${statusCode}，${latencyMs} ms）`;

      return {
        ...(options.endpointId ? { endpointId: options.endpointId } : {}),
        configured: true,
        ok: reachable,
        reachable,
        statusCode,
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
    return {
      ...(options.endpointId ? { endpointId: options.endpointId } : {}),
      configured: true,
      ok: false,
      reachable: false,
      ...(timedOut ? { timedOut: true } : {}),
      latencyMs,
      urlDisplay: currentDisplay,
      host: currentHost,
      checkedAt,
      message: timedOut
        ? `签名服务探测超时（>${timeoutMs} ms）`
        : callerSignal?.aborted
          ? '健康探测已取消'
          : `无法连接到签名服务 ${currentHost}（网络不可达或连接被拒绝）`,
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
    urlDisplay: currentDisplay,
    host: currentHost,
    checkedAt,
    message: '签名服务探测未能完成',
    ...(options.protocol ? { protocol: options.protocol } : {}),
  };
}
