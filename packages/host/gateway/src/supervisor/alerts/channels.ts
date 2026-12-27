/**
 * Delivery of `gateway.alerts` notifications: HTTP webhooks (generic JSON or the body of a known
 * receiver) sent by the gateway itself, so they still work while the instance is down, and
 * `type: bot` channels sent by the running instance through one of its accounts.
 */
import { createHmac } from 'node:crypto';
import type { AlertSendPayload } from '@zhin.js/http/bridge';
import type { InstanceAlertSendResult } from '../instance-supervisor.js';
import type { GatewayAlertBotChannel, GatewayAlertChannel, GatewayAlertEvent, GatewayAlertWebhookChannel } from './settings.js';

export type GatewayAlertKind =
  | 'instance.crash'
  | 'instance.down'
  | 'instance.crashed'
  | 'instance.recovered'
  | 'plugin.quarantined'
  | 'endpoint.offline'
  | 'endpoint.recovered'
  | 'memory.high'
  | 'memory.recovered'
  | 'test';

export type GatewayAlertLevel = 'critical' | 'warning' | 'info';

/** One notification, before it is shaped for a channel. */
export interface GatewayAlert {
  readonly kind: GatewayAlertKind;
  /** Subscription group (`gateway.alerts.events`); `test` alerts ignore it. */
  readonly event: GatewayAlertEvent | 'test';
  readonly level: GatewayAlertLevel;
  /** Deployment label (`gateway.alerts.name` or the project directory name). */
  readonly project: string;
  readonly host: string;
  /** One-line summary. */
  readonly title: string;
  /** Detail lines (reason, account, log tail …). */
  readonly lines: readonly string[];
  /** Epoch ms. */
  readonly at: number;
  /** Machine-readable facts for `json` receivers. */
  readonly details: Readonly<Record<string, string | number | boolean>>;
}

export interface GatewayAlertDelivery {
  /** Channel label without secrets, e.g. `webhook#1 (wecom)`, `bot#2 (icqq/main → private:10001)`. */
  readonly channel: string;
  readonly ok: boolean;
  readonly error?: string;
}

export type AlertFetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{
  readonly ok: boolean;
  readonly status: number;
  text(): Promise<string>;
}>;

export interface AlertDeliveryPorts {
  readonly fetch?: AlertFetch;
  /** `type: bot` channels: the supervisor's {@link InstanceSupervisor.sendAlert}. */
  readonly sendThroughInstance?: (request: AlertSendPayload) => Promise<InstanceAlertSendResult>;
  readonly timeoutMs?: number;
}

const DEFAULT_WEBHOOK_TIMEOUT_MS = 10_000;
const MAX_ERROR_LENGTH = 200;

const LEVEL_TAG: Readonly<Record<GatewayAlertLevel, string>> = Object.freeze({
  critical: '【zhin 告警】',
  warning: '【zhin 提醒】',
  info: '【zhin 恢复】',
});

function localTime(at: number): string {
  const date = new Date(at);
  const pad = (value: number): string => String(value).padStart(2, '0');
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  const zone = `${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())} (UTC${zone})`;
}

/** Title line shared by every channel. */
export function alertTitle(alert: GatewayAlert): string {
  return `${LEVEL_TAG[alert.level]}${alert.project}：${alert.title}`;
}

/** Plain-text body below the title. */
export function alertBody(alert: GatewayAlert): string {
  return [...alert.lines, `主机：${alert.host}`, `时间：${localTime(alert.at)}`].join('\n');
}

/** The whole notification as plain text (bot accounts, text-only webhooks). */
export function alertText(alert: GatewayAlert): string {
  return `${alertTitle(alert)}\n${alertBody(alert)}`;
}

/** Label of a channel for logs and `zhin alert test`; never contains a URL or secret. */
export function channelLabel(channel: GatewayAlertChannel, index: number): string {
  return channel.type === 'webhook'
    ? `webhook#${index + 1} (${channel.format})`
    : `bot#${index + 1} (${channel.adapter}/${channel.endpoint} → ${channel.kind}:${channel.to})`;
}

interface WebhookRequest { readonly url: string; readonly body: unknown }

/**
 * How a webhook receiver wants its request, and how it reports a refused one in an HTTP 200 body:
 * `errcode` (WeCom / DingTalk), `code` 0 (Feishu / ServerChan), `code` 200 (Bark), or not at all.
 */
interface WebhookReceiver {
  request(channel: GatewayAlertWebhookChannel, alert: GatewayAlert, now: number): WebhookRequest;
  readonly okCode?: 0 | 200;
}

const plainText = (content: (text: string) => unknown): WebhookReceiver['request'] => (channel, alert) => ({ url: channel.url, body: content(alertText(alert)) });

/**
 * `gateway.alerts` webhook body formats. The keys are request-body formats of webhook receivers
 * (WeCom / DingTalk / Feishu group bots, ServerChan, Bark, Slack / Discord incoming webhooks); the
 * gateway never branches on the adapter of an IM account here.
 */
const WEBHOOK_RECEIVERS = {
  json: {
    request: (channel, alert) => ({
      url: channel.url,
      body: {
        kind: alert.kind,
        event: alert.event,
        level: alert.level,
        project: alert.project,
        host: alert.host,
        title: alert.title,
        text: alertText(alert),
        lines: alert.lines,
        at: new Date(alert.at).toISOString(),
        details: alert.details,
      },
    }),
  },
  wecom: { request: plainText((content) => ({ msgtype: 'text', text: { content } })), okCode: 0 },
  dingtalk: {
    request: (channel, alert, now) => {
      const target = new URL(channel.url);
      if (channel.secret) {
        target.searchParams.set('timestamp', String(now));
        target.searchParams.set('sign', createHmac('sha256', channel.secret).update(`${now}\n${channel.secret}`).digest('base64'));
      }
      return { url: channel.secret ? target.toString() : channel.url, body: { msgtype: 'text', text: { content: alertText(alert) } } };
    },
    okCode: 0,
  },
  feishu: {
    request: (channel, alert, now) => {
      const body: Record<string, unknown> = { msg_type: 'text', content: { text: alertText(alert) } };
      if (channel.secret) {
        const timestamp = Math.floor(now / 1000);
        body.timestamp = String(timestamp);
        body.sign = createHmac('sha256', `${timestamp}\n${channel.secret}`).update('').digest('base64');
      }
      return { url: channel.url, body };
    },
    okCode: 0,
  },
  serverchan: {
    request: (channel, alert) => ({ url: channel.url, body: { title: alertTitle(alert).slice(0, 32), desp: alertBody(alert).replace(/\n/gu, '\n\n') } }),
    okCode: 0,
  },
  bark: {
    request: (channel, alert) => ({
      url: channel.url,
      body: { title: alertTitle(alert), body: alertBody(alert), group: 'zhin', ...(alert.level === 'critical' ? { level: 'timeSensitive' } : {}) },
    }),
    okCode: 200,
  },
  slack: { request: plainText((text) => ({ text })) },
  discord: { request: plainText((text) => ({ content: text.slice(0, 2000) })) },
} as const satisfies Record<string, WebhookReceiver>;

export type GatewayAlertWebhookFormat = keyof typeof WEBHOOK_RECEIVERS;
/** Body formats of a `type: webhook` channel (`format`). */
export const GATEWAY_ALERT_WEBHOOK_FORMATS = Object.freeze(Object.keys(WEBHOOK_RECEIVERS) as GatewayAlertWebhookFormat[]);

/** Request URL and JSON body of a webhook channel. */
export function webhookRequest(channel: GatewayAlertWebhookChannel, alert: GatewayAlert, now = Date.now()): WebhookRequest {
  return (WEBHOOK_RECEIVERS[channel.format] as WebhookReceiver).request(channel, alert, now);
}

/**
 * Receivers that answer HTTP 200 with an error code in the body (`errcode`, `code`, `StatusCode`).
 * Returns the receiver's error, if any.
 */
export function receiverError(format: GatewayAlertWebhookFormat, text: string): string | undefined {
  const okCode = (WEBHOOK_RECEIVERS[format] as WebhookReceiver).okCode;
  if (okCode === undefined) return undefined;
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return undefined; }
  if (typeof parsed !== 'object' || parsed === null) return undefined;
  const body = parsed as Record<string, unknown>;
  const message = [body.errmsg, body.msg, body.message, body.info].find((value) => typeof value === 'string') as string | undefined;
  if (typeof body.errcode === 'number' && body.errcode !== 0) return `errcode ${body.errcode}${message ? `: ${message}` : ''}`;
  if (typeof body.code === 'number' && body.code !== okCode) return `code ${body.code}${message ? `: ${message}` : ''}`;
  if (typeof body.StatusCode === 'number' && body.StatusCode !== 0) return `StatusCode ${body.StatusCode}`;
  return undefined;
}

function errorText(error: unknown): string {
  const text = error instanceof Error ? (error.name === 'TimeoutError' ? 'timed out' : error.message) : String(error);
  return text.slice(0, MAX_ERROR_LENGTH);
}

async function deliverWebhook(channel: GatewayAlertWebhookChannel, alert: GatewayAlert, ports: AlertDeliveryPorts): Promise<string | undefined> {
  const request = webhookRequest(channel, alert);
  const fetcher: AlertFetch = ports.fetch ?? ((url, init) => fetch(url, init));
  const response = await fetcher(request.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8', ...channel.headers },
    body: JSON.stringify(request.body),
    signal: AbortSignal.timeout(ports.timeoutMs ?? DEFAULT_WEBHOOK_TIMEOUT_MS),
  });
  const text = await response.text().catch(() => '');
  if (!response.ok) return `HTTP ${response.status}`;
  return receiverError(channel.format, text);
}

async function deliverBot(channel: GatewayAlertBotChannel, alert: GatewayAlert, ports: AlertDeliveryPorts): Promise<string | undefined> {
  if (!ports.sendThroughInstance) return 'instance not available';
  const result = await ports.sendThroughInstance({
    adapter: channel.adapter,
    endpoint: channel.endpoint,
    kind: channel.kind,
    to: channel.to,
    text: alertText(alert).slice(0, 8192),
  });
  if (result.outcome === 'sent') return undefined;
  if (result.outcome === 'unsupported') return 'instance is not running (or too old to send alerts)';
  return result.message ?? 'send failed';
}

/** Sends one alert to every channel in parallel; never throws. */
export async function deliverAlert(
  channels: readonly GatewayAlertChannel[],
  alert: GatewayAlert,
  ports: AlertDeliveryPorts = {},
): Promise<readonly GatewayAlertDelivery[]> {
  return Promise.all(channels.map(async (channel, index): Promise<GatewayAlertDelivery> => {
    const label = channelLabel(channel, index);
    try {
      const error = channel.type === 'webhook' ? await deliverWebhook(channel, alert, ports) : await deliverBot(channel, alert, ports);
      return Object.freeze(error ? { channel: label, ok: false, error: error.slice(0, MAX_ERROR_LENGTH) } : { channel: label, ok: true });
    } catch (error) {
      return Object.freeze({ channel: label, ok: false, error: errorText(error) });
    }
  }));
}
