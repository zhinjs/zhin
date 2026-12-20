/**
 * Instance side of the gateway's `gateway.alerts` (crash / offline notifications):
 *
 * - `endpoints`: the instance reports the connection state of its bot accounts after `ready` and
 *   whenever it changes, so the gateway can notify when an account stays offline;
 * - `alert.send`: the gateway asks the instance to deliver one notification as plain text through
 *   one of its bot accounts (`type: bot` channel). The text goes through the regular outbound send
 *   chain (`EndpointRuntime.send` → OutboundRenderer → outbound middleware → Endpoint).
 */
import { untrustedContent, type SendContent } from '@zhin.js/core';
import {
  INSTANCE_BRIDGE_FEATURES,
  type AlertSendPayload,
  type AlertSendResultPayload,
  type GatewayToInstanceMessage,
  type InstanceEndpointState,
  type InstanceToGatewayMessage,
} from '@zhin.js/host-http/bridge';

/** `ready.features` entry of an instance that answers `alert.send`. */
export const ALERT_SEND_FEATURE = INSTANCE_BRIDGE_FEATURES.ALERT_SEND;

/** Interval between endpoint state checks; a report is only sent when something changed. */
export const ENDPOINT_STATE_CHECK_INTERVAL_MS = 10_000;

/** What the reporter reads of one account (`ImRuntime.endpoints.list()` rows). */
export interface AlertEndpointRow {
  readonly id: string;
  readonly name: string;
  readonly adapter: string;
  readonly status: 'online' | 'offline';
  readonly phase: string;
  readonly transportState?: string;
  readonly lastError?: Readonly<{ category: string; message: string }>;
  readonly startFailure?: Readonly<{ code: string }>;
}

export interface AlertChannelPort {
  onMessage(listener: (message: GatewayToInstanceMessage) => void): () => void;
  send(message: InstanceToGatewayMessage): void;
}

export interface EndpointStateReporterOptions {
  readonly channel: AlertChannelPort;
  /** Current accounts; may throw while the Runtime is not ready (the round is skipped). */
  readonly endpoints: () => readonly AlertEndpointRow[];
  readonly intervalMs?: number;
}

const MAX_ERROR_LENGTH = 300;

/** The compact state the gateway receives for one account. */
export function endpointState(row: AlertEndpointRow): InstanceEndpointState {
  const error = row.lastError
    ? `${row.lastError.category}: ${row.lastError.message}`
    : row.startFailure?.code;
  return Object.freeze({
    id: row.id,
    adapter: row.adapter,
    name: row.name,
    online: row.status === 'online',
    phase: row.phase,
    ...(row.transportState === 'stopped' ? { stopped: true } : {}),
    ...(error ? { error: error.slice(0, MAX_ERROR_LENGTH) } : {}),
  });
}

/**
 * Sends `endpoints` now and then whenever the reported state changes (checked every
 * `intervalMs`, unref'd). Returns the stop function.
 */
export function startEndpointStateReporter(options: EndpointStateReporterOptions): () => void {
  let last: string | undefined;
  const report = (): void => {
    let endpoints: readonly InstanceEndpointState[];
    try {
      endpoints = options.endpoints().map(endpointState);
    } catch {
      return;
    }
    const key = JSON.stringify(endpoints);
    if (key === last) return;
    last = key;
    options.channel.send({ type: 'endpoints', payload: { endpoints } });
  };
  report();
  const timer = setInterval(report, options.intervalMs ?? ENDPOINT_STATE_CHECK_INTERVAL_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}

export interface AlertSendChannelOptions {
  readonly channel: AlertChannelPort;
  /** Sends plain text through the account (`ImRuntime.endpoints.send`). */
  readonly send: (input: Readonly<{
    adapter: string;
    endpointKey: string;
    conversation: Readonly<{ kind: AlertSendPayload['kind']; id: string }>;
    content: SendContent;
  }>) => Promise<unknown>;
}

const MAX_RESULT_MESSAGE_LENGTH = 512;
const ALERT_TRUST = Object.freeze({ source: 'gateway:alert' });

/** Answers `alert.send`; returns the unsubscribe function. */
export function installAlertSendChannel(options: AlertSendChannelOptions): () => void {
  let disposed = false;
  const unsubscribe = options.channel.onMessage((message) => {
    if (message.type !== 'alert.send') return;
    const { id, payload } = message;
    void deliverAlert(options, payload).then((result) => {
      if (!disposed) options.channel.send({ type: 'alert.send.result', id, payload: result });
    });
  });
  return () => {
    disposed = true;
    unsubscribe();
  };
}

async function deliverAlert(options: AlertSendChannelOptions, payload: AlertSendPayload): Promise<AlertSendResultPayload> {
  try {
    await options.send({
      adapter: payload.adapter,
      endpointKey: payload.endpoint,
      conversation: Object.freeze({ kind: payload.kind, id: payload.to }),
      // Literal text: log lines in an alert must never be compiled as `${…}` templates.
      content: untrustedContent(payload.text, ALERT_TRUST),
    });
    return Object.freeze({ outcome: 'sent' });
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    return Object.freeze({ outcome: 'failed', message: text.slice(0, MAX_RESULT_MESSAGE_LENGTH) });
  }
}
