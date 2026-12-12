/**
 * Bridged, redacting logger for `kook-client` (`BaseClient.logger`).
 *
 * `kook-client` defaults to a raw `log4js` logger and logs full inbound/outbound chat payloads
 * (`recv from Channel(…)` / `send to Channel(…)`) at `info` level. Bridging into Zhin's
 * `@zhin.js/logger` ensures consistent formatting, single-line escaping, secret redaction, and
 * level gating configured via `logLevel`.
 */
import { inspect } from 'node:util';
import { LOG_CONTENT_MAX_LENGTH, redactSecretText, truncatePreview } from '@zhin.js/logger';

const LEVELS = ['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'mark'] as const;
type Level = typeof LEVELS[number];

export const KOOK_SDK_LOG_LEVELS = ['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'mark', 'off'] as const;
export type KookSdkLogLevel = typeof KOOK_SDK_LOG_LEVELS[number];
export const DEFAULT_KOOK_SDK_LOG_LEVEL: KookSdkLogLevel = 'info';

export function isKookSdkLogLevel(value: unknown): value is KookSdkLogLevel {
  return typeof value === 'string' && (KOOK_SDK_LOG_LEVELS as readonly string[]).includes(value);
}

export interface KookSdkLogTarget {
  debug(message: string): unknown;
  info(message: string): unknown;
  warn(message: string): unknown;
  error(message: string): unknown;
  withLevel?(level: string): Pick<KookSdkLogTarget, 'debug' | 'info' | 'warn' | 'error'>;
}

export interface KookSdkLogger {
  level: unknown;
  trace(...args: unknown[]): unknown;
  debug(...args: unknown[]): unknown;
  info(...args: unknown[]): unknown;
  warn(...args: unknown[]): unknown;
  error(...args: unknown[]): unknown;
  fatal(...args: unknown[]): unknown;
  mark(...args: unknown[]): unknown;
}

const MESSAGE_DUMP = /^\s*(?:recv from|send to)\b/iu;
const SDK_LINE_MAX_LENGTH = 2000;
const BRIDGED = Symbol('kook.bridged-logger');

function sdkArgText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return value.stack ?? value.message;
  try {
    return inspect(value, { depth: 3, breakLength: Infinity });
  } catch {
    return String(value);
  }
}

/** Redacts explicit account secrets, `Bot <token>` headers, and secret-shaped text. */
export function redactKookLogText(text: string, secrets: readonly (string | undefined)[] = []): string {
  let out = text;
  for (const secret of [...secrets].sort((a, b) => (b?.length ?? 0) - (a?.length ?? 0))) {
    if (secret && secret.length >= 4) out = out.split(secret).join('[redacted]');
  }
  out = out.replace(/\bBot\s+[A-Za-z0-9_./+=:-]{8,}/giu, 'Bot [redacted]');
  return redactSecretText(out);
}

/** Bridges `kook-client`'s `log4js` logger surface into a Zhin adapter logger. */
export function bridgeKookSdkLogger(
  target: KookSdkLogTarget,
  level: KookSdkLogLevel = DEFAULT_KOOK_SDK_LOG_LEVEL,
  secrets: readonly (string | undefined)[] = [],
): KookSdkLogger {
  let current: KookSdkLogLevel = isKookSdkLogLevel(level) ? level : DEFAULT_KOOK_SDK_LOG_LEVEL;
  let emitTarget = target.withLevel ? target.withLevel(current) : target;
  const enabled = (at: number): boolean => current !== 'off' && at >= KOOK_SDK_LOG_LEVELS.indexOf(current);
  const bridge = Object.create(null) as Record<Level, (...args: unknown[]) => void>;
  for (const sdkLevel of LEVELS) {
    bridge[sdkLevel] = (...args: unknown[]) => {
      const text = redactKookLogText(args.map(sdkArgText).join(' '), secrets);
      const dump = MESSAGE_DUMP.test(text);
      if (!enabled(dump ? KOOK_SDK_LOG_LEVELS.indexOf('debug') : KOOK_SDK_LOG_LEVELS.indexOf(sdkLevel))) return;
      const line = truncatePreview(text, dump ? LOG_CONTENT_MAX_LENGTH : SDK_LINE_MAX_LENGTH);
      if (dump || sdkLevel === 'trace' || sdkLevel === 'debug') emitTarget.debug(line);
      else if (sdkLevel === 'info' || sdkLevel === 'mark') emitTarget.info(line);
      else if (sdkLevel === 'warn') emitTarget.warn(line);
      else emitTarget.error(line);
    };
  }
  Object.defineProperty(bridge, 'level', {
    get: () => current,
    set: (value: unknown) => {
      if (isKookSdkLogLevel(value)) {
        current = value;
        emitTarget = target.withLevel ? target.withLevel(current) : target;
      }
    },
    enumerable: true,
  });
  Object.defineProperty(bridge, BRIDGED, { value: true });
  return bridge as unknown as KookSdkLogger;
}

export function isBridgedKookSdkLogger(value: unknown): boolean {
  return Boolean(value && typeof value === 'object' && (value as { [BRIDGED]?: true })[BRIDGED]);
}
