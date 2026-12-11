/**
 * Bridged, redacting logger for `discord.js` `Client` diagnostics (`error`, `warn`, `debug`).
 *
 * `discord.js` emits `Provided token: …`, Gateway heartbeat/session frames, and interaction URLs
 * on `debug` / `warn` / `error`. Bridging into `@zhin.js/logger` enforces level gating via
 * `logLevel`, redacts bot tokens and webhook/interaction callback tokens, and escapes newlines.
 */
import { inspect } from 'node:util';
import { redactSecretText, truncatePreview } from '@zhin.js/logger';

export const DISCORD_SDK_LOG_LEVELS = ['off', 'error', 'warn', 'debug'] as const;
export type DiscordSdkLogLevel = typeof DISCORD_SDK_LOG_LEVELS[number];
export const DEFAULT_DISCORD_SDK_LOG_LEVEL: DiscordSdkLogLevel = 'warn';

export function isDiscordSdkLogLevel(value: unknown): value is DiscordSdkLogLevel {
  return typeof value === 'string' && (DISCORD_SDK_LOG_LEVELS as readonly string[]).includes(value);
}

export interface DiscordSdkLogTarget {
  debug(message: string): unknown;
  warn(message: string): unknown;
  error(message: string): unknown;
  withLevel?(level: string): Pick<DiscordSdkLogTarget, 'debug' | 'warn' | 'error'>;
}

export interface DiscordSdkLogBridge {
  readonly level: DiscordSdkLogLevel;
  readonly errorEnabled: boolean;
  readonly warnEnabled: boolean;
  readonly debugEnabled: boolean;
  error(error: unknown): void;
  warn(info: unknown): void;
  debug(info: unknown): void;
}

const SDK_LINE_MAX_LENGTH = 2000;

function sdkArgText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return value.stack ?? value.message;
  try {
    return inspect(value, { depth: 3, breakLength: Infinity });
  } catch {
    return String(value);
  }
}

/** Redacts explicit bot tokens, Discord token shapes, webhook/interaction callback tokens, and secrets. */
export function redactDiscordLogText(text: string, secrets: readonly (string | undefined)[] = []): string {
  let out = text;
  for (const secret of [...secrets].sort((a, b) => (b?.length ?? 0) - (a?.length ?? 0))) {
    if (secret && secret.length >= 4) out = out.split(secret).join('[redacted]');
  }
  out = out
    .replace(/\b(Provided token:\s*)\S+/giu, '$1[redacted]')
    .replace(/\b(Bot)\s+[A-Za-z0-9._~+/-]{8,}/giu, '$1 [redacted]')
    .replace(/\b[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{20,}\b/gu, '[redacted]')
    .replace(/(\/(?:webhooks|interactions)\/[^/\s]+\/)[^/\s?#]+/giu, '$1[redacted]');
  return redactSecretText(out);
}

/** Creates a level-gated, secret-redacting log bridge for `discord.js` Client events. */
export function createDiscordSdkLogBridge(
  target: DiscordSdkLogTarget,
  level: DiscordSdkLogLevel = DEFAULT_DISCORD_SDK_LOG_LEVEL,
  secrets: readonly (string | undefined)[] = [],
): DiscordSdkLogBridge {
  const effectiveLevel: DiscordSdkLogLevel = isDiscordSdkLogLevel(level) ? level : DEFAULT_DISCORD_SDK_LOG_LEVEL;
  const emitTarget = target.withLevel ? target.withLevel(effectiveLevel) : target;
  const errorEnabled = effectiveLevel !== 'off';
  const warnEnabled = effectiveLevel === 'warn' || effectiveLevel === 'debug';
  const debugEnabled = effectiveLevel === 'debug';

  const format = (prefix: string, value: unknown): string => {
    const raw = prefix ? `${prefix} ${sdkArgText(value)}` : sdkArgText(value);
    return truncatePreview(redactDiscordLogText(raw, secrets), SDK_LINE_MAX_LENGTH);
  };

  return Object.freeze({
    level: effectiveLevel,
    errorEnabled,
    warnEnabled,
    debugEnabled,
    error(err: unknown) {
      if (!errorEnabled) return;
      emitTarget.error(format('Discord client error:', err));
    },
    warn(info: unknown) {
      if (!warnEnabled) return;
      emitTarget.warn(format('Discord client warning:', info));
    },
    debug(info: unknown) {
      if (!debugEnabled) return;
      emitTarget.debug(format('Discord client debug:', info));
    },
  });
}
