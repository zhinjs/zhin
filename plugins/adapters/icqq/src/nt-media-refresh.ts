/**
 * QQNT media download URL parsing & rkey refresh helper.
 *
 * QQNT image/media URLs (e.g. `https://multimedia.nt.qq.com.cn/download?appid=1407&fileid=...&rkey=...&spec=0`)
 * embed a time-limited `rkey` token. When Console's media proxy receives a non-2xx error on an
 * expired link, it calls `EndpointInboundMediaPort.refreshMediaUrl(url)`, which refreshes the
 * `rkey` via `@icqqjs/icqq`'s `Client#refreshNTPicRkey` without disturbing base64 characters
 * (such as `+`) inside `fileid`.
 */

const NT_MEDIA_DOWNLOAD_HOSTS = new Set([
  'multimedia.nt.qq.com.cn',
  'gchat.qpic.cn',
  'c2cpicdw.qpic.cn',
]);

/** QQNT private/C2C media appids use rkey type 10; group media appids use rkey type 20. */
const NT_C2C_APPIDS = new Set(['1402', '1406', '1413']);
const NT_GROUP_APPIDS = new Set(['1403', '1407', '1415']);

export interface RawQueryParam {
  readonly key: string;
  readonly rawValue: string;
}

export interface ParsedNtMediaUrl {
  readonly host: string;
  readonly pathname: string;
  readonly fileid: string;
  readonly appid?: string;
  readonly rkey?: string;
  readonly rawParams: readonly RawQueryParam[];
}

export interface NtRkeyInfo {
  /** `@icqqjs/icqq`'s `.d.ts` declares `rkey: String` (boxed), so accept `unknown` here. */
  readonly rkey?: unknown;
  readonly expire_time?: number;
}

export interface NtRkeyClientLike {
  isOnline(): boolean;
  refreshNTPicRkey?(force?: boolean): Promise<Record<number, NtRkeyInfo | undefined> | undefined>;
}

/**
 * Parse a QQNT media download URL using raw query splitting (NOT `URLSearchParams`) so base64
 * `+` characters in `fileid` are never decoded into spaces.
 */
export function parseNtMediaDownloadUrl(rawUrl: string): ParsedNtMediaUrl | null {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (parsed.username || parsed.password) return null;
  const hostname = parsed.hostname.toLowerCase();
  if (!NT_MEDIA_DOWNLOAD_HOSTS.has(hostname)) return null;
  if (parsed.pathname !== '/download') return null;

  const query = parsed.search.startsWith('?') ? parsed.search.slice(1) : '';
  if (!query) return null;

  const rawParams: RawQueryParam[] = [];
  let fileid: string | undefined;
  let appid: string | undefined;
  let rkey: string | undefined;

  for (const pair of query.split('&')) {
    if (!pair) continue;
    const eqIndex = pair.indexOf('=');
    const key = eqIndex >= 0 ? pair.slice(0, eqIndex) : pair;
    const rawValue = eqIndex >= 0 ? pair.slice(eqIndex + 1) : '';
    if (!key) continue;
    rawParams.push({ key, rawValue });
    const lowerKey = key.toLowerCase();
    if (lowerKey === 'fileid' && rawValue) {
      fileid = rawValue;
    } else if (lowerKey === 'appid' && rawValue) {
      appid = rawValue;
    } else if (lowerKey === 'rkey' && rawValue) {
      rkey = rawValue;
    }
  }

  if (!fileid) return null;

  return {
    host: parsed.host.toLowerCase(),
    pathname: parsed.pathname,
    fileid,
    ...(appid ? { appid } : {}),
    ...(rkey ? { rkey } : {}),
    rawParams,
  };
}

function normalizeRkeyValue(raw: unknown): string | undefined {
  const str = typeof raw === 'string'
    ? raw
    : raw instanceof String
      ? raw.valueOf()
      : undefined;
  if (typeof str !== 'string') return undefined;
  let value = str.trim();
  if (!value) return undefined;
  if (value.startsWith('&rkey=')) value = value.slice('&rkey='.length).trim();
  else if (value.startsWith('rkey=')) value = value.slice('rkey='.length).trim();
  if (!value || /[\s&#?]/.test(value)) return undefined;
  return value;
}

export function selectNtRkeyForAppid(
  rkeys: Record<number, NtRkeyInfo | undefined> | undefined,
  appid?: string,
): string | undefined {
  if (!rkeys || typeof rkeys !== 'object') return undefined;
  const order = appid && NT_C2C_APPIDS.has(appid)
    ? [10, 20, 34]
    : appid && NT_GROUP_APPIDS.has(appid)
      ? [20, 10, 34]
      : [20, 10, 34];

  for (const type of order) {
    const candidate = normalizeRkeyValue(rkeys[type]?.rkey);
    if (candidate) return candidate;
  }
  return undefined;
}

export function rebuildNtMediaDownloadUrl(
  parsed: ParsedNtMediaUrl,
  newRkey: string,
): string {
  let replaced = false;
  const parts: string[] = [];
  for (const param of parsed.rawParams) {
    if (param.key.toLowerCase() === 'rkey') {
      if (!replaced) {
        parts.push(`rkey=${newRkey}`);
        replaced = true;
      }
      continue;
    }
    parts.push(`${param.key}=${param.rawValue}`);
  }
  if (!replaced) {
    parts.push(`rkey=${newRkey}`);
  }
  return `https://${parsed.host}${parsed.pathname}?${parts.join('&')}`;
}

/**
 * Refresh an expired QQNT media download URL using the active ICQQ client's `refreshNTPicRkey`.
 * Returns `undefined` gracefully for non-NT URLs, offline/unsupported clients, or refresh failures.
 */
export async function refreshIcqqNtMediaUrl(
  client: NtRkeyClientLike,
  rawUrl: string,
): Promise<string | undefined> {
  const parsed = parseNtMediaDownloadUrl(rawUrl);
  if (!parsed) return undefined;
  if (!client.isOnline() || typeof client.refreshNTPicRkey !== 'function') {
    return undefined;
  }

  try {
    const cached = await client.refreshNTPicRkey(false);
    let nextRkey = selectNtRkeyForAppid(cached, parsed.appid);
    if (!nextRkey || (parsed.rkey && nextRkey === parsed.rkey)) {
      const forced = await client.refreshNTPicRkey(true);
      nextRkey = selectNtRkeyForAppid(forced, parsed.appid);
    }
    if (!nextRkey || (parsed.rkey && nextRkey === parsed.rkey)) {
      return undefined;
    }
    return rebuildNtMediaDownloadUrl(parsed, nextRkey);
  } catch {
    return undefined;
  }
}
