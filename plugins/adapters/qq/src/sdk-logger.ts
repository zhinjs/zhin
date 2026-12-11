/**
 * Bridged, redacting logger for `qq-official-bot` (`Client.logger`).
 *
 * `qq-official-bot` uses `log4js` internally and logs full gateway frames, tokens (`QQBot <token>`
 * inside WebSocket Identify packets), and HTTP error payloads at `debug`/`error` levels.
 * Bridging into `@zhin.js/logger` ensures single-line escaping, secret redaction, and level gating.
 */
import { inspect } from 'node:util';
import { redactSecretText, truncatePreview } from '@zhin.js/logger';

const LEVELS = ['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'mark'] as const;
type Level = typeof LEVELS[number];

export const QQ_SDK_LOG_LEVELS = ['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'mark', 'off'] as const;
export type QqSdkLogLevel = typeof QQ_SDK_LOG_LEVELS[number];
export const DEFAULT_QQ_SDK_LOG_LEVEL: QqSdkLogLevel = 'off';

export function isQqSdkLogLevel(value: unknown): value is QqSdkLogLevel {
  return typeof value === 'string' && (QQ_SDK_LOG_LEVELS as readonly string[]).includes(value);
}

export interface QqSdkLogTarget {
  debug(message: string): unknown;
  info(message: string): unknown;
  warn(message: string): unknown;
  error(message: string): unknown;
  withLevel?(level: string): Pick<QqSdkLogTarget, 'debug' | 'info' | 'warn' | 'error'>;
}

export interface QqSdkLogger {
  level: unknown;
  trace(...args: unknown[]): unknown;
  debug(...args: unknown[]): unknown;
  info(...args: unknown[]): unknown;
  warn(...args: unknown[]): unknown;
  error(...args: unknown[]): unknown;
  fatal(...args: unknown[]): unknown;
  mark(...args: unknown[]): unknown;
}

const SDK_LINE_MAX_LENGTH = 2000;
const BRIDGED = Symbol('qq.bridged-logger');

function sdkArgText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return value.stack ?? value.message;
  try {
    return inspect(value, { depth: 3, breakLength: Infinity });
  } catch {
    return String(value);
  }
}

/** Redacts explicit app secrets, `QQBot <token>` credentials, and secret-shaped text. */
export function redactQqLogText(text: string, secrets: readonly (string | undefined)[] = []): string {
  let out = text;
  for (const secret of [...secrets].sort((a, b) => (b?.length ?? 0) - (a?.length ?? 0))) {
    if (secret && secret.length >= 4) out = out.split(secret).join('[redacted]');
  }
  out = out.replace(/\bQQBot\s+[A-Za-z0-9._+/=-]{8,}/giu, 'QQBot [redacted]');
  return redactSecretText(out);
}

/** Bridges `qq-official-bot`'s `log4js` logger surface into a Zhin adapter logger. */
export function bridgeQqSdkLogger(
  target: QqSdkLogTarget,
  level: QqSdkLogLevel = DEFAULT_QQ_SDK_LOG_LEVEL,
  secrets: readonly (string | undefined)[] = [],
): QqSdkLogger {
  let current: QqSdkLogLevel = isQqSdkLogLevel(level) ? level : DEFAULT_QQ_SDK_LOG_LEVEL;
  let emitTarget = target.withLevel ? target.withLevel(current) : target;
  const enabled = (at: number): boolean => current !== 'off' && at >= QQ_SDK_LOG_LEVELS.indexOf(current);
  const bridge = Object.create(null) as Record<Level, (...args: unknown[]) => void>;
  for (const sdkLevel of LEVELS) {
    bridge[sdkLevel] = (...args: unknown[]) => {
      if (!enabled(QQ_SDK_LOG_LEVELS.indexOf(sdkLevel))) return;
      const text = redactQqLogText(args.map(sdkArgText).join(' '), secrets);
      const line = truncatePreview(text, SDK_LINE_MAX_LENGTH);
      if (sdkLevel === 'trace' || sdkLevel === 'debug') emitTarget.debug(line);
      else if (sdkLevel === 'info' || sdkLevel === 'mark') emitTarget.info(line);
      else if (sdkLevel === 'warn') emitTarget.warn(line);
      else emitTarget.error(line);
    };
  }
  Object.defineProperty(bridge, 'level', {
    get: () => current,
    set: (value: unknown) => {
      if (isQqSdkLogLevel(value)) {
        current = value;
        emitTarget = target.withLevel ? target.withLevel(current) : target;
      }
    },
    enumerable: true,
  });
  Object.defineProperty(bridge, BRIDGED, { value: true });
  return bridge as unknown as QqSdkLogger;
}

export function isBridgedQqSdkLogger(value: unknown): boolean {
  return Boolean(value && typeof value === 'object' && (value as { [BRIDGED]?: true })[BRIDGED]);
}
