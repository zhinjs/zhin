/**
 * Bridged, redacting logger for `@larksuiteoapi/node-sdk` (`Client` and `WSClient`).
 *
 * The SDK defaults to printing via `console.*` through its internal `LoggerProxy`, which passes
 * argument arrays (`logger.error(msgArray)`). Bridging into `@zhin.js/logger` ensures single-line
 * escaping, secret redaction (`appSecret`, `encryptKey`, `verificationToken`, bearer tokens), and
 * level gating configured via `logLevel`.
 */
import { inspect } from 'node:util';
import { LoggerLevel, type Logger as LarkSdkLogger } from '@larksuiteoapi/node-sdk';
import { redactSecretText, truncatePreview } from '@zhin.js/logger';

export const LARK_SDK_LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace'] as const;
export type LarkSdkLogLevel = typeof LARK_SDK_LOG_LEVELS[number];
export const DEFAULT_LARK_SDK_LOG_LEVEL: LarkSdkLogLevel = 'error';

export function isLarkSdkLogLevel(value: unknown): value is LarkSdkLogLevel {
  return typeof value === 'string' && (LARK_SDK_LOG_LEVELS as readonly string[]).includes(value);
}

export function toLarkLoggerLevel(level: LarkSdkLogLevel = DEFAULT_LARK_SDK_LOG_LEVEL): LoggerLevel {
  switch (level) {
    case 'fatal': return LoggerLevel.fatal;
    case 'error': return LoggerLevel.error;
    case 'warn': return LoggerLevel.warn;
    case 'info': return LoggerLevel.info;
    case 'debug': return LoggerLevel.debug;
    case 'trace': return LoggerLevel.trace;
  }
}

export interface LarkSdkLogTarget {
  debug(message: string): unknown;
  info(message: string): unknown;
  warn(message: string): unknown;
  error(message: string): unknown;
  withLevel?(level: string): Pick<LarkSdkLogTarget, 'debug' | 'info' | 'warn' | 'error'>;
}

const SDK_LINE_MAX_LENGTH = 2000;
const BRIDGED = Symbol('lark.bridged-logger');

function sdkArgText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return value.stack ?? value.message;
  try {
    return inspect(value, { depth: 3, breakLength: Infinity });
  } catch {
    return String(value);
  }
}

/** Redacts explicit Lark credentials, tenant/app access tokens, and secret-shaped text. */
export function redactLarkLogText(text: string, secrets: readonly (string | undefined)[] = []): string {
  let out = text;
  for (const secret of [...secrets].sort((a, b) => (b?.length ?? 0) - (a?.length ?? 0))) {
    if (secret && secret.length >= 4) out = out.split(secret).join('[redacted]');
  }
  out = out.replace(/\b(?:t|u)-[A-Za-z0-9_.-]{16,}\b/gu, '[redacted]');
  return redactSecretText(out);
}

/** Bridges `@larksuiteoapi/node-sdk` `Logger` calls into a Zhin adapter logger. */
export function bridgeLarkSdkLogger(
  target: LarkSdkLogTarget,
  level: LarkSdkLogLevel = DEFAULT_LARK_SDK_LOG_LEVEL,
  secrets: readonly (string | undefined)[] = [],
): LarkSdkLogger {
  const effectiveLevel = isLarkSdkLogLevel(level) ? level : DEFAULT_LARK_SDK_LOG_LEVEL;
  const maxRank = LARK_SDK_LOG_LEVELS.indexOf(effectiveLevel);
  const emitTarget = target.withLevel ? target.withLevel(effectiveLevel) : target;
  const emit = (sdkLevel: 'error' | 'warn' | 'info' | 'debug' | 'trace', args: unknown[]) => {
    if (LARK_SDK_LOG_LEVELS.indexOf(sdkLevel) > maxRank) return;
    // LoggerProxy forwards `...msg` wrapped in a single outer array.
    const parts = args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
    const text = redactLarkLogText(parts.map(sdkArgText).join(' '), secrets);
    const line = truncatePreview(text, SDK_LINE_MAX_LENGTH);
    if (sdkLevel === 'error') emitTarget.error(line);
    else if (sdkLevel === 'warn') emitTarget.warn(line);
    else if (sdkLevel === 'info') emitTarget.info(line);
    else emitTarget.debug(line);
  };

  const bridge: LarkSdkLogger = {
    error: (...msg: unknown[]) => emit('error', msg),
    warn: (...msg: unknown[]) => emit('warn', msg),
    info: (...msg: unknown[]) => emit('info', msg),
    debug: (...msg: unknown[]) => emit('debug', msg),
    trace: (...msg: unknown[]) => emit('trace', msg),
  };
  Object.defineProperty(bridge, BRIDGED, { value: true });
  return bridge;
}

export function isBridgedLarkSdkLogger(value: unknown): boolean {
  return Boolean(value && typeof value === 'object' && (value as { [BRIDGED]?: true })[BRIDGED]);
}
