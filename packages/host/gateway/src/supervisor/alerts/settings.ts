/**
 * `gateway.alerts`: who the gateway notifies when the instance crashes or a bot account stays
 * offline, and how. Parsed from the project configuration after `${ENV}` expansion; an invalid
 * entry is reported through `warn` and skipped, so a typo never keeps the gateway down.
 */
import { GATEWAY_ALERT_WEBHOOK_FORMATS, type GatewayAlertWebhookFormat } from './channels.js';

/** Events a project can subscribe to (`gateway.alerts.events`). */
export const GATEWAY_ALERT_EVENTS = ['crash', 'offline', 'memory', 'recovery'] as const;
export type GatewayAlertEvent = (typeof GATEWAY_ALERT_EVENTS)[number];

export interface GatewayAlertWebhookChannel {
  readonly type: 'webhook';
  readonly url: string;
  readonly format: GatewayAlertWebhookFormat;
  /** DingTalk / Feishu signing secret (加签). */
  readonly secret?: string;
  /** Extra request headers (generic `json` receivers that want a token). */
  readonly headers?: Readonly<Record<string, string>>;
}

export interface GatewayAlertBotChannel {
  readonly type: 'bot';
  /** Adapter of the sending account, as in the Console (`icqq`, `telegram`, …). */
  readonly adapter: string;
  /** Sending account name (endpoint key). */
  readonly endpoint: string;
  readonly kind: 'private' | 'group' | 'channel';
  /** User, group or channel id that receives the alert. */
  readonly to: string;
}

export type GatewayAlertChannel = GatewayAlertWebhookChannel | GatewayAlertBotChannel;

export interface GatewayAlertSettings {
  /** Label of this deployment in every alert; default: the project directory name. */
  readonly name?: string;
  readonly events: ReadonlySet<GatewayAlertEvent>;
  /** An account that is not online for this long is reported. */
  readonly offlineAfterMs: number;
  /** A restarting instance that is not back after this long is reported as down. */
  readonly downAfterMs: number;
  /** Repeated alerts about the same subject within this window are folded into the next one. */
  readonly cooldownMs: number;
  /** Instance log lines attached to a crash alert (already masked by the gateway). */
  readonly logLines: number;
  readonly channels: readonly GatewayAlertChannel[];
}

export const DEFAULT_ALERT_OFFLINE_AFTER_S = 120;
export const DEFAULT_ALERT_DOWN_AFTER_S = 300;
export const DEFAULT_ALERT_COOLDOWN_S = 600;
export const DEFAULT_ALERT_LOG_LINES = 5;
const MAX_CHANNELS = 16;
const MAX_HEADERS = 16;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function seconds(value: unknown, fallback: number, min: number, max: number, key: string, warn: (key: string, hint: string) => void): number {
  if (value === undefined) return fallback * 1000;
  if (typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max) return value * 1000;
  warn(key, `integer seconds ${min}-${max}; using ${fallback}`);
  return fallback * 1000;
}

function nonEmpty(value: unknown, max = 512): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max;
}

function parseChannel(value: unknown, index: number, warn: (key: string, hint: string) => void): GatewayAlertChannel | undefined {
  const key = `gateway.alerts.channels[${index}]`;
  if (!isRecord(value)) {
    warn(key, 'must be an object; channel skipped');
    return undefined;
  }
  if (value.type === 'webhook') {
    let url: URL | undefined;
    try { url = typeof value.url === 'string' ? new URL(value.url.trim()) : undefined; } catch { url = undefined; }
    if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:')) {
      // The URL usually carries the receiver's key: never log it.
      warn(`${key}.url`, 'an http(s) URL is required (an unset ${ENV} expands to empty); channel skipped');
      return undefined;
    }
    const format = value.format ?? 'json';
    if (!(GATEWAY_ALERT_WEBHOOK_FORMATS as readonly unknown[]).includes(format)) {
      warn(`${key}.format`, `one of ${GATEWAY_ALERT_WEBHOOK_FORMATS.join(', ')}; channel skipped`);
      return undefined;
    }
    let headers: Record<string, string> | undefined;
    if (value.headers !== undefined) {
      const entries = isRecord(value.headers) ? Object.entries(value.headers) : undefined;
      if (!entries || entries.length > MAX_HEADERS || !entries.every(([name, header]) => /^[A-Za-z0-9-]{1,64}$/u.test(name) && typeof header === 'string' && header.length <= 4096 && /^[\t\x20-\x7e\x80-\xff]*$/u.test(header))) {
        warn(`${key}.headers`, `up to ${MAX_HEADERS} string headers without line breaks or control characters; channel skipped`);
        return undefined;
      }
      headers = Object.freeze(Object.fromEntries(entries as [string, string][]));
    }
    const secret = typeof value.secret === 'string' && value.secret.trim() ? value.secret.trim() : undefined;
    return Object.freeze({
      type: 'webhook' as const,
      url: url.toString(),
      format: format as GatewayAlertWebhookFormat,
      ...(secret ? { secret } : {}),
      ...(headers ? { headers } : {}),
    });
  }
  if (value.type === 'bot') {
    const kind = value.kind ?? 'private';
    const to = typeof value.to === 'number' ? String(value.to) : value.to;
    const endpoint = typeof value.endpoint === 'number' ? String(value.endpoint) : value.endpoint;
    if (!nonEmpty(value.adapter, 256) || !nonEmpty(endpoint, 256) || !nonEmpty(to, 256)
      || (kind !== 'private' && kind !== 'group' && kind !== 'channel')) {
      warn(key, 'type: bot needs adapter, endpoint, to and kind private / group / channel; channel skipped');
      return undefined;
    }
    return Object.freeze({ type: 'bot' as const, adapter: value.adapter.trim(), endpoint: endpoint.trim(), kind, to: to.trim() });
  }
  warn(`${key}.type`, 'webhook or bot; channel skipped');
  return undefined;
}

/**
 * Parses an expanded `gateway.alerts` block. `undefined` when the block is absent or has no
 * usable channel (alerts off).
 */
export function parseGatewayAlertSettings(
  block: unknown,
  warn: (key: string, hint: string) => void,
): GatewayAlertSettings | undefined {
  if (block === undefined || block === null) return undefined;
  if (!isRecord(block)) {
    warn('gateway.alerts', 'must be an object; alerts off');
    return undefined;
  }
  if (block.enabled === false) return undefined;
  const rawChannels = block.channels;
  if (!Array.isArray(rawChannels) || rawChannels.length === 0) {
    warn('gateway.alerts.channels', 'at least one channel is required; alerts off');
    return undefined;
  }
  const channels = rawChannels.slice(0, MAX_CHANNELS)
    .map((channel, index) => parseChannel(channel, index, warn))
    .filter((channel): channel is GatewayAlertChannel => channel !== undefined);
  if (rawChannels.length > MAX_CHANNELS) warn('gateway.alerts.channels', `at most ${MAX_CHANNELS}; the rest are skipped`);
  if (channels.length === 0) return undefined;
  let events: ReadonlySet<GatewayAlertEvent> = new Set(GATEWAY_ALERT_EVENTS);
  if (block.events !== undefined) {
    const list = Array.isArray(block.events) ? block.events : undefined;
    const known = list?.filter((event): event is GatewayAlertEvent => (GATEWAY_ALERT_EVENTS as readonly unknown[]).includes(event));
    if (!list || !known || known.length !== list.length) {
      warn('gateway.alerts.events', `a list of ${GATEWAY_ALERT_EVENTS.join(', ')}; unknown entries are ignored`);
    }
    if (known) events = new Set(known);
  }
  let name: string | undefined;
  if (block.name !== undefined) {
    if (nonEmpty(block.name, 128)) name = block.name.trim();
    else warn('gateway.alerts.name', 'a non-empty string up to 128 characters; using the project directory name');
  }
  let logLines = DEFAULT_ALERT_LOG_LINES;
  if (block.logLines !== undefined) {
    if (typeof block.logLines === 'number' && Number.isInteger(block.logLines) && block.logLines >= 0 && block.logLines <= 20) logLines = block.logLines;
    else warn('gateway.alerts.logLines', `integer 0-20; using ${DEFAULT_ALERT_LOG_LINES}`);
  }
  return Object.freeze({
    ...(name ? { name } : {}),
    events,
    offlineAfterMs: seconds(block.offlineAfter, DEFAULT_ALERT_OFFLINE_AFTER_S, 10, 86_400, 'gateway.alerts.offlineAfter', warn),
    downAfterMs: seconds(block.downAfter, DEFAULT_ALERT_DOWN_AFTER_S, 30, 86_400, 'gateway.alerts.downAfter', warn),
    cooldownMs: seconds(block.cooldown, DEFAULT_ALERT_COOLDOWN_S, 0, 86_400, 'gateway.alerts.cooldown', warn),
    logLines,
    channels: Object.freeze(channels),
  });
}
