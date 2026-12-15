/**
 * PostDeck ↔ zhin wire protocol (v1). PostDeck (a browser extension) dials zhin over WebSocket,
 * reports events and answers commands; the factory (自影) may post the same event JSON over HTTP.
 * Everything that arrives here is untrusted: it is validated, trimmed and never executed.
 */
export const PROTOCOL_VERSION = 1;

export type EventLevel = 'urgent' | 'normal' | 'quiet';
export const EVENT_LEVELS: readonly EventLevel[] = ['urgent', 'normal', 'quiet'];

/** Event kinds known to this version; unknown kinds are still accepted and shown generically. */
export const EVENT_KIND_LABELS: Readonly<Record<string, string>> = {
  'run.filled': '已填好，等你点发布',
  'run.published': '已发布',
  'run.failed': '发布失败',
  'run.blocked': '需要过验证',
  'run.unknown': '结果不明，请到平台确认',
  'run.missed': '错过了发布时间',
  'login.expired': '登录失效',
  'mailbox.new': '信箱来了新的一期',
  'mailbox.error': '读信箱出错',
  'run.skipped': '已跳过',
  'factory.produced': '自影出片了',
  'factory.failed': '自影出片失败',
  'factory.warn': '自影出片有提醒',
};

export type EventOrigin = 'postdeck' | 'factory';

export interface HubEventSource {
  readonly tag?: string;
  readonly jobId?: string;
  readonly runId?: string;
  readonly order?: string;
}

/** A button PostDeck suggests: open a link, or send a command back unchanged (zhin adds id/expiresAt). */
export type EventAction =
  | { readonly label: string; readonly url: string }
  | { readonly label: string; readonly command: { readonly name: string; readonly args: Readonly<Record<string, unknown>> } };

export interface HubEvent {
  readonly id: string;
  readonly kind: string;
  readonly level: EventLevel;
  /** Milliseconds since the epoch (protocol); ISO strings from older senders are converted. */
  readonly time: number;
  readonly origin: EventOrigin;
  readonly platform?: string;
  readonly account?: string;
  readonly title?: string;
  readonly url?: string;
  readonly reason?: string;
  readonly source?: HubEventSource;
  readonly actions?: readonly EventAction[];
}

export interface PlatformState {
  readonly id: string;
  readonly name: string;
  readonly login: string;
  readonly autoPublish: boolean;
}

export interface HelloInfo {
  readonly client: string;
  readonly version: string;
  readonly timezone?: string;
  readonly platforms: readonly PlatformState[];
  /** Events PostDeck could not keep while offline (its outbox holds 500 / 7 days). */
  readonly droppedEvents: number;
}

export type InboundMessage =
  | { readonly type: 'hello'; readonly hello: HelloInfo }
  | { readonly type: 'event'; readonly seq?: number; readonly event: HubEvent }
  | { readonly type: 'result'; readonly id: string; readonly ok: boolean; readonly data?: unknown; readonly error?: string }
  | { readonly type: 'ping' }
  | { readonly type: 'pong' };

export class ProtocolError extends Error {
  override readonly name = 'ProtocolError';
}

/** A frame of another protocol version; a `hello` of this kind is answered with `hello.reject`. */
export class ProtocolVersionError extends ProtocolError {
  constructor(readonly type: unknown, version: unknown) { super(`不支持的协议版本 ${String(version)}`); }
}

/** Protocol cap for one message (PostDeck trims or drops anything larger). */
const MAX_FRAME = 64 * 1024;

export function parseInbound(raw: string | Uint8Array): InboundMessage {
  if (typeof raw !== 'string' && raw.byteLength > MAX_FRAME) throw new ProtocolError('消息过大');
  const text = typeof raw === 'string' ? raw : new TextDecoder().decode(raw);
  if (typeof raw === 'string' && Buffer.byteLength(raw) > MAX_FRAME) throw new ProtocolError('消息过大');
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new ProtocolError('不是合法的 JSON'); }
  const message = record(value, '消息');
  if (message.v !== PROTOCOL_VERSION) throw new ProtocolVersionError(message.type, message.v);
  switch (message.type) {
    case 'hello': return { type: 'hello', hello: parseHello(message) };
    case 'event': return { type: 'event', event: parseEvent(message.event, 'postdeck'),
      ...(Number.isSafeInteger(message.seq) ? { seq: message.seq as number } : {}) };
    case 'result': {
      const id = text1(message.id, 128);
      if (!id) throw new ProtocolError('result 缺少 id');
      return { type: 'result', id, ok: message.ok === true, data: message.data,
        ...(message.ok === true ? {} : { error: text1(message.error, 500) ?? '未知错误' }) };
    }
    case 'ping': return { type: 'ping' };
    case 'pong': return { type: 'pong' };
    default: throw new ProtocolError(`未知消息类型 ${String(message.type)}`);
  }
}

function parseHello(message: Record<string, unknown>): HelloInfo {
  const platforms = Array.isArray(message.platforms) ? message.platforms.slice(0, 100).flatMap((item): PlatformState[] => {
    if (!item || typeof item !== 'object') return [];
    const p = item as Record<string, unknown>;
    const id = text1(p.id, 64);
    if (!id) return [];
    return [{ id, name: text1(p.name, 64) ?? id, login: text1(p.login, 32) ?? 'unknown', autoPublish: p.autoPublish === true }];
  }) : [];
  const events = message.events && typeof message.events === 'object' ? message.events as Record<string, unknown> : {};
  const dropped = Number(events.dropped);
  return compact({
    client: text1(message.client, 64) ?? 'unknown', version: text1(message.version, 32) ?? '?',
    timezone: text1(message.timezone, 64), platforms,
    droppedEvents: Number.isSafeInteger(dropped) && dropped > 0 ? dropped : 0,
  }) as HelloInfo;
}

/** Validate one event from either PostDeck (WebSocket / webhook) or the factory (webhook). */
/** The `event.id` of a frame that failed validation, so it can still be acknowledged and leave PostDeck's outbox. */
export function rejectedEventId(raw: string | Uint8Array): string | undefined {
  try {
    if (typeof raw !== 'string' && raw.byteLength > MAX_FRAME) return undefined;
    const frame = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw)) as Record<string, unknown>;
    const event = frame?.type === 'event' && frame.event && typeof frame.event === 'object' ? frame.event as Record<string, unknown> : undefined;
    return typeof event?.id === 'string' && event.id.length <= 128 ? event.id : undefined;
  } catch { return undefined; }
}

export function parseEvent(value: unknown, origin: EventOrigin): HubEvent {
  const event = record(value, '事件');
  const id = text1(event.id, 128);
  const kind = text1(event.kind, 64);
  if (!id) throw new ProtocolError('事件缺少 id');
  if (!kind || !/^[a-z][a-z0-9_.-]*$/u.test(kind)) throw new ProtocolError('事件 kind 不合法');
  const level = EVENT_LEVELS.includes(event.level as EventLevel) ? event.level as EventLevel : 'normal';
  const parsedTime = typeof event.time === 'number' ? event.time : typeof event.time === 'string' ? Date.parse(event.time) : Number.NaN;
  const source = event.source && typeof event.source === 'object' ? event.source as Record<string, unknown> : undefined;
  const parsedSource: HubEventSource | undefined = source ? compact({
    tag: text1(source.tag, 128), jobId: text1(source.jobId, 128), runId: text1(source.runId, 128), order: text1(source.order, 128),
  }) : undefined;
  return compact({
    id, kind, level, origin,
    time: Number.isSafeInteger(parsedTime) && parsedTime > 0 ? parsedTime : Date.now(),
    platform: text1(event.platform, 64),
    account: text1(event.account, 128),
    title: text1(event.title, 200),
    url: httpUrl(event.url),
    reason: text1(event.reason, 500),
    source: parsedSource && Object.keys(parsedSource).length ? parsedSource : undefined,
    actions: parseActions(event.actions),
  }) as HubEvent;
}

const COMMAND_NAME = /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*)*$/u;

function parseActions(value: unknown): readonly EventAction[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const actions = value.slice(0, 5).flatMap((item): EventAction[] => {
    if (!item || typeof item !== 'object') return [];
    const action = item as Record<string, unknown>;
    const label = text1(action.label, 16);
    if (!label) return [];
    const url = httpUrl(action.url);
    if (url) return [{ label, url }];
    const command = action.command && typeof action.command === 'object' ? action.command as Record<string, unknown> : undefined;
    const name = text1(command?.name, 64);
    const args = command?.args && typeof command.args === 'object' && !Array.isArray(command.args) ? command.args as Record<string, unknown> : {};
    if (!name || !COMMAND_NAME.test(name) || JSON.stringify(args).length > 2048) return [];
    return [{ label, command: { name, args } }];
  });
  return actions.length ? actions : undefined;
}

export interface CommandFrame {
  readonly v: typeof PROTOCOL_VERSION;
  readonly type: 'command';
  readonly id: string;
  readonly name: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly expiresAt?: number;
}

function record(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ProtocolError(`${name}必须是对象`);
  return value as Record<string, unknown>;
}

function text1(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  // Collapse control, line-separator and bidi characters so a title cannot forge extra lines or
  // reorder a chat notification.
  // eslint-disable-next-line no-control-regex -- stripping control characters is the point
  const cleaned = value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim();
  if (!cleaned) return undefined;
  return cleaned.length > max ? `${cleaned.slice(0, max - 1)}…` : cleaned;
}

function httpUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2048) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : undefined;
  } catch { return undefined; }
}

function compact<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}
