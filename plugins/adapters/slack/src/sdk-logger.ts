/**
 * Bridged, redacting logger for `@slack/web-api` (`WebClient`) and `@slack/socket-mode`
 * (`SocketModeClient`).
 *
 * Slack SDKs default to `@slack/logger`'s `ConsoleLogger`, writing unredacted HTTP/Socket debug
 * lines straight to stdout/stderr. Bridging into `@zhin.js/logger` ensures single-line escaping,
 * token/secret redaction (`xoxb-*`, `xapp-*`, `signingSecret`), and level gating via `logLevel`.
 */
import { inspect } from 'node:util';
import { LogLevel, type Logger as SlackSdkLogger } from '@slack/web-api';
import { redactSecretText, truncatePreview } from '@zhin.js/logger';

export const SLACK_SDK_LOG_LEVELS = ['error', 'warn', 'info', 'debug'] as const;
export type SlackSdkLogLevel = typeof SLACK_SDK_LOG_LEVELS[number];
export const DEFAULT_SLACK_SDK_LOG_LEVEL: SlackSdkLogLevel = 'warn';

export function isSlackSdkLogLevel(value: unknown): value is SlackSdkLogLevel {
  return typeof value === 'string' && (SLACK_SDK_LOG_LEVELS as readonly string[]).includes(value);
}

export function toSlackLogLevel(level: SlackSdkLogLevel = DEFAULT_SLACK_SDK_LOG_LEVEL): LogLevel {
  switch (level) {
    case 'error': return LogLevel.ERROR;
    case 'warn': return LogLevel.WARN;
    case 'info': return LogLevel.INFO;
    case 'debug': return LogLevel.DEBUG;
  }
}

export interface SlackSdkLogTarget {
  debug(message: string): unknown;
  info(message: string): unknown;
  warn(message: string): unknown;
  error(message: string): unknown;
  withLevel?(level: string): Pick<SlackSdkLogTarget, 'debug' | 'info' | 'warn' | 'error'>;
}

const SDK_LINE_MAX_LENGTH = 2000;
const BRIDGED = Symbol('slack.bridged-logger');

function sdkArgText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return value.stack ?? value.message;
  try {
    return inspect(value, { depth: 3, breakLength: Infinity });
  } catch {
    return String(value);
  }
}

/** Redacts explicit Slack credentials, `xox*`/`xapp-*` tokens, and secret-shaped text. */
export function redactSlackLogText(text: string, secrets: readonly (string | undefined)[] = []): string {
  let out = text;
  for (const secret of [...secrets].sort((a, b) => (b?.length ?? 0) - (a?.length ?? 0))) {
    if (secret && secret.length >= 4) out = out.split(secret).join('[redacted]');
  }
  out = out.replace(/\b(?:xox[abpr]|xapp)-[A-Za-z0-9-]{8,}\b/gu, '[redacted]');
  // Socket Mode gateway URLs carry a one-time ticket.
  out = out.replace(/([?&]ticket=)[^&\s'"]+/gu, '$1[redacted]');
  return redactSecretText(out);
}

/** Bridges `@slack/logger`'s `Logger` contract into a Zhin adapter logger. */
export function bridgeSlackSdkLogger(
  target: SlackSdkLogTarget,
  level: SlackSdkLogLevel = DEFAULT_SLACK_SDK_LOG_LEVEL,
  secrets: readonly (string | undefined)[] = [],
): SlackSdkLogger {
  let current: SlackSdkLogLevel = isSlackSdkLogLevel(level) ? level : DEFAULT_SLACK_SDK_LOG_LEVEL;
  let emitTarget = target.withLevel ? target.withLevel(current) : target;
  let loggerName: string | undefined;

  const emit = (msgLevel: SlackSdkLogLevel, args: unknown[]) => {
    // SLACK_SDK_LOG_LEVELS is ordered most-severe to least-severe: error (0) .. debug (3).
    if (SLACK_SDK_LOG_LEVELS.indexOf(msgLevel) > SLACK_SDK_LOG_LEVELS.indexOf(current)) return;
    const raw = args.map(sdkArgText).join(' ');
    const prefixed = loggerName ? `[${loggerName}] ${raw}` : raw;
    const text = redactSlackLogText(prefixed, secrets);
    const line = truncatePreview(text, SDK_LINE_MAX_LENGTH);
    if (msgLevel === 'error') emitTarget.error(line);
    else if (msgLevel === 'warn') emitTarget.warn(line);
    else if (msgLevel === 'info') emitTarget.info(line);
    else emitTarget.debug(line);
  };

  const bridge: SlackSdkLogger = {
    debug: (...msg: unknown[]) => emit('debug', msg),
    info: (...msg: unknown[]) => emit('info', msg),
    warn: (...msg: unknown[]) => emit('warn', msg),
    error: (...msg: unknown[]) => emit('error', msg),
    setLevel: (next: LogLevel) => {
      const normalized = typeof next === 'string' ? next.toLowerCase() : next;
      if (isSlackSdkLogLevel(normalized)) {
        current = normalized;
        emitTarget = target.withLevel ? target.withLevel(current) : target;
      }
    },
    getLevel: () => toSlackLogLevel(current),
    setName: (name: string) => {
      loggerName = name ? String(name).trim() || undefined : undefined;
    },
  };
  Object.defineProperty(bridge, BRIDGED, { value: true });
  return bridge;
}

export function isBridgedSlackSdkLogger(value: unknown): boolean {
  return Boolean(value && typeof value === 'object' && (value as { [BRIDGED]?: true })[BRIDGED]);
}
