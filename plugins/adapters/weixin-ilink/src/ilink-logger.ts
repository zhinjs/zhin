/**
 * Scoped, redacting logger for `weixin-ilink` protocol modules.
 *
 * Bridges protocol diagnostics into `@zhin.js/logger` (`getAdapterLogger`), gates output by the
 * endpoint's configured `logLevel`, redacts credentials (`botToken`, `context_token`, Bearer
 * headers), and keeps lines single-line escaped via `truncatePreview`.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { getAdapterLogger, redactSecretText, truncatePreview } from '@zhin.js/logger';

export const WEIXIN_ILINK_SDK_LOG_LEVELS = ['off', 'error', 'warn', 'info', 'debug'] as const;
export type WeixinIlinkSdkLogLevel = typeof WEIXIN_ILINK_SDK_LOG_LEVELS[number];
export const DEFAULT_WEIXIN_ILINK_SDK_LOG_LEVEL: WeixinIlinkSdkLogLevel = 'warn';

export function isWeixinIlinkSdkLogLevel(value: unknown): value is WeixinIlinkSdkLogLevel {
  return typeof value === 'string' && (WEIXIN_ILINK_SDK_LOG_LEVELS as readonly string[]).includes(value);
}

export interface IlinkLogTarget {
  debug(message: string): unknown;
  info(message: string): unknown;
  warn(message: string): unknown;
  error(message: string): unknown;
  withLevel?(level: string): Pick<IlinkLogTarget, 'debug' | 'info' | 'warn' | 'error'>;
}

export type IlinkLogger = {
  debug: (msg: string) => void;
  info: (msg: string) => void;
  warn: (msg: string) => void;
  error: (msg: string) => void;
  withAccount: (accountId: string) => IlinkLogger;
};

export interface CreateIlinkLoggerOptions {
  readonly accountId?: string;
  readonly logLevel?: WeixinIlinkSdkLogLevel;
  readonly target?: IlinkLogTarget;
  readonly secrets?: readonly (string | undefined)[] | (() => readonly (string | undefined)[]);
}

const SDK_LINE_MAX_LENGTH = 2000;
const scopedLoggerStorage = new AsyncLocalStorage<IlinkLogger>();

function resolveSecrets(
  secrets?: readonly (string | undefined)[] | (() => readonly (string | undefined)[]),
): readonly (string | undefined)[] {
  return typeof secrets === 'function' ? secrets() : (secrets ?? []);
}

/** Redacts explicit iLink bot tokens, JSON/KV context tokens, and secret-shaped text. */
export function redactIlinkLogText(text: string, secrets: readonly (string | undefined)[] = []): string {
  let out = text;
  for (const secret of [...secrets].sort((a, b) => (b?.length ?? 0) - (a?.length ?? 0))) {
    if (secret && secret.length >= 4) out = out.split(secret).join('[redacted]');
  }
  out = out.replace(
    /("(?:context_token|bot_token|typing_ticket)"\s*:\s*)"(?:[^"\\]|\\.)*"/giu,
    '$1"[redacted]"',
  );
  return redactSecretText(out);
}

function shouldEmit(configured: WeixinIlinkSdkLogLevel, method: 'debug' | 'info' | 'warn' | 'error'): boolean {
  switch (configured) {
    case 'off': return false;
    case 'error': return method === 'error';
    case 'warn': return method === 'warn' || method === 'error';
    case 'info': return method === 'info' || method === 'warn' || method === 'error';
    case 'debug': return true;
  }
}

export function createIlinkLogger(options: CreateIlinkLoggerOptions = {}): IlinkLogger {
  const effectiveLevel = isWeixinIlinkSdkLogLevel(options.logLevel)
    ? options.logLevel
    : DEFAULT_WEIXIN_ILINK_SDK_LOG_LEVEL;
  const scope = (base: IlinkLogTarget): IlinkLogTarget =>
    (base.withLevel ? base.withLevel(effectiveLevel) : base);
  const fixedTarget = options.target ? scope(options.target) : undefined;
  const resolveTarget = (): IlinkLogTarget =>
    fixedTarget ?? scope(getAdapterLogger('weixin-ilink', options.accountId ?? ''));
  const formatLine = (msg: string): string => truncatePreview(
    redactIlinkLogText(String(msg ?? ''), resolveSecrets(options.secrets)),
    SDK_LINE_MAX_LENGTH,
  );

  return Object.freeze({
    debug: (msg: string) => {
      if (shouldEmit(effectiveLevel, 'debug')) resolveTarget().debug(formatLine(msg));
    },
    info: (msg: string) => {
      if (shouldEmit(effectiveLevel, 'info')) resolveTarget().info(formatLine(msg));
    },
    warn: (msg: string) => {
      if (shouldEmit(effectiveLevel, 'warn')) resolveTarget().warn(formatLine(msg));
    },
    error: (msg: string) => {
      if (shouldEmit(effectiveLevel, 'error')) resolveTarget().error(formatLine(msg));
    },
    withAccount(accountId: string) {
      return createIlinkLogger({
        ...options,
        accountId,
        target: options.target ?? getAdapterLogger('weixin-ilink', accountId),
      });
    },
  });
}

/** Runs `fn` with `scopedLogger` bound as the active module `logger` across async continuations. */
export function runWithIlinkLogger<T>(scopedLogger: IlinkLogger, fn: () => T): T {
  return scopedLoggerStorage.run(scopedLogger, fn);
}

const defaultLogger: IlinkLogger = createIlinkLogger();

function activeLogger(): IlinkLogger {
  return scopedLoggerStorage.getStore() ?? defaultLogger;
}

export const logger: IlinkLogger = Object.freeze({
  debug: (msg: string) => activeLogger().debug(msg),
  info: (msg: string) => activeLogger().info(msg),
  warn: (msg: string) => activeLogger().warn(msg),
  error: (msg: string) => activeLogger().error(msg),
  withAccount: (accountId: string) => activeLogger().withAccount(accountId),
});
