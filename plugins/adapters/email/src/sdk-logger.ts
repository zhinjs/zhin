/**
 * Bridged, redacting logger for `nodemailer` (and optional `imap` debug output).
 *
 * Nodemailer accepts a Bunyan-compatible `logger` (`level`, `trace`, `debug`, `info`, `warn`,
 * `error`, `fatal`) and `debug: boolean`. Bridging into `@zhin.js/logger` enforces level gating
 * via `logLevel`, redacts SMTP/IMAP credentials (including base64 SASL blobs and `LOGIN`/`PASS`
 * lines), and escapes multi-line protocol dumps onto a single line.
 */
import { format, inspect } from 'node:util';
import { redactSecretText, truncatePreview } from '@zhin.js/logger';

export const EMAIL_SDK_LOG_LEVELS = ['off', 'error', 'warn', 'info', 'debug'] as const;
export type EmailSdkLogLevel = typeof EMAIL_SDK_LOG_LEVELS[number];
export const DEFAULT_EMAIL_SDK_LOG_LEVEL: EmailSdkLogLevel = 'off';

export function isEmailSdkLogLevel(value: unknown): value is EmailSdkLogLevel {
  return typeof value === 'string' && (EMAIL_SDK_LOG_LEVELS as readonly string[]).includes(value);
}

export type NodemailerLoggerLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal';

export interface EmailNodemailerLogger {
  level(level: NodemailerLoggerLevel): void;
  trace(...params: unknown[]): void;
  debug(...params: unknown[]): void;
  info(...params: unknown[]): void;
  warn(...params: unknown[]): void;
  error(...params: unknown[]): void;
  fatal(...params: unknown[]): void;
}

export interface EmailSdkLogTarget {
  debug(message: string): unknown;
  info(message: string): unknown;
  warn(message: string): unknown;
  error(message: string): unknown;
  withLevel?(level: string): Pick<EmailSdkLogTarget, 'debug' | 'info' | 'warn' | 'error'>;
}

const SDK_LINE_MAX_LENGTH = 2000;
const BRIDGED = Symbol('email.bridged-logger');

function isBunyanEntry(value: unknown): value is Record<string, unknown> {
  return Boolean(
    value
    && typeof value === 'object'
    && !Array.isArray(value)
    && !(value instanceof Error)
    && !(value instanceof Date)
    && !(value instanceof RegExp),
  );
}

function entryPrefix(entry: Record<string, unknown>): string {
  let prefix = '';
  if (entry.tnx === 'server') prefix = 'S: ';
  else if (entry.tnx === 'client') prefix = 'C: ';
  if (entry.sid != null && String(entry.sid)) prefix = `[${String(entry.sid)}] ${prefix}`;
  if (entry.cid != null && String(entry.cid)) prefix = `[#${String(entry.cid)}] ${prefix}`;
  if (!prefix && typeof entry.component === 'string' && entry.component) prefix = `[${entry.component}] `;
  return prefix;
}

function formatNodemailerParams(params: unknown[]): string {
  if (params.length === 0) return '';
  if (isBunyanEntry(params[0])) {
    const [entry, ...rest] = params;
    const prefix = entryPrefix(entry);
    if (rest.length === 0) return `${prefix}${inspect(entry, { depth: 3, breakLength: Infinity })}`;
    return `${prefix}${format(...rest)}`;
  }
  return format(...params);
}

/** Redacts explicit mail passwords/secrets, SASL AUTH/LOGIN/PASS payloads, and secret-shaped text. */
export function redactEmailLogText(text: string, secrets: readonly (string | undefined)[] = []): string {
  let out = text;
  const expanded = new Set<string>();
  for (const secret of secrets) {
    if (!secret || secret.length < 4) continue;
    expanded.add(secret);
    const b64 = Buffer.from(secret, 'utf8').toString('base64');
    if (b64.length >= 6) expanded.add(b64);
  }
  for (const secret of [...expanded].sort((a, b) => b.length - a.length)) {
    out = out.split(secret).join('[redacted]');
  }
  out = out
    .replace(/(?:^|\b)(AUTH\s+[A-Z0-9_-]+)\s+\S+/gu, '$1 [redacted]')
    .replace(/(?:^|\b)(LOGIN)\s+"[^"]*"\s+"[^"]*"/gu, '$1 "[redacted]" "[redacted]"')
    .replace(/(?:^|\b)(PASS)\s+\S+/gu, '$1 [redacted]');
  return redactSecretText(out);
}

/**
 * Collects SMTP/IMAP secrets (plus SASL PLAIN base64 token) for log redaction.
 */
export function collectEmailSecrets(
  smtp?: { readonly auth?: { readonly user?: string; readonly pass?: string } },
  imap?: { readonly user?: string; readonly password?: string },
): string[] {
  const out: string[] = [];
  if (smtp?.auth?.pass) {
    out.push(smtp.auth.pass);
    if (smtp.auth.user) {
      out.push(Buffer.from(`\0${smtp.auth.user}\0${smtp.auth.pass}`, 'utf8').toString('base64'));
    }
  }
  if (imap?.password) out.push(imap.password);
  return out;
}

function shouldEmit(configured: EmailSdkLogLevel, method: NodemailerLoggerLevel): boolean {
  switch (configured) {
    case 'off': return false;
    case 'error': return method === 'error' || method === 'fatal';
    case 'warn': return method === 'warn' || method === 'error' || method === 'fatal';
    case 'info': return method === 'info' || method === 'warn' || method === 'error' || method === 'fatal';
    case 'debug': return true;
  }
}

/** Bridges nodemailer's bunyan-compatible logger contract into a Zhin adapter logger. */
export function bridgeEmailSdkLogger(
  target: EmailSdkLogTarget,
  level: EmailSdkLogLevel = DEFAULT_EMAIL_SDK_LOG_LEVEL,
  secrets: readonly (string | undefined)[] = [],
): EmailNodemailerLogger {
  let current: EmailSdkLogLevel = isEmailSdkLogLevel(level) ? level : DEFAULT_EMAIL_SDK_LOG_LEVEL;
  let emitTarget = target.withLevel ? target.withLevel(current) : target;

  const emit = (method: NodemailerLoggerLevel, params: unknown[]) => {
    if (!shouldEmit(current, method)) return;
    const formatted = formatNodemailerParams(params);
    const line = truncatePreview(redactEmailLogText(formatted, secrets), SDK_LINE_MAX_LENGTH);
    if (method === 'error' || method === 'fatal') emitTarget.error(line);
    else if (method === 'warn') emitTarget.warn(line);
    else if (method === 'info') emitTarget.info(line);
    else emitTarget.debug(line);
  };

  const bridge: EmailNodemailerLogger = {
    level(next: NodemailerLoggerLevel) {
      if (next === 'trace' || next === 'debug') current = 'debug';
      else if (next === 'info' || next === 'warn' || next === 'error') current = next;
      else if (next === 'fatal') current = 'error';
      emitTarget = target.withLevel ? target.withLevel(current) : target;
    },
    trace: (...params: unknown[]) => emit('trace', params),
    debug: (...params: unknown[]) => emit('debug', params),
    info: (...params: unknown[]) => emit('info', params),
    warn: (...params: unknown[]) => emit('warn', params),
    error: (...params: unknown[]) => emit('error', params),
    fatal: (...params: unknown[]) => emit('fatal', params),
  };
  Object.defineProperty(bridge, BRIDGED, { value: true });
  return bridge;
}

export function isBridgedEmailSdkLogger(value: unknown): boolean {
  return Boolean(value && typeof value === 'object' && (value as { [BRIDGED]?: true })[BRIDGED]);
}
