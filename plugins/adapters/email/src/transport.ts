/**
 * Email SMTP/IMAP transport factories (nodemailer + imap).
 */
import { Socket } from 'node:net';
import nodemailer from 'nodemailer';
import Imap from 'imap';
import { getAdapterLogger, truncatePreview } from '@zhin.js/logger';
import type { ResolvedEmailConfig } from './protocol.js';
import {
  bridgeEmailSdkLogger,
  collectEmailSecrets,
  DEFAULT_EMAIL_SDK_LOG_LEVEL,
  redactEmailLogText,
  type EmailSdkLogLevel,
  type EmailSdkLogTarget,
} from './sdk-logger.js';

/** Longer than the 5-minute IDLE refresh of `imap`, so a healthy quiet connection never hits it. */
const IMAP_SOCKET_TIMEOUT_MS = 6 * 60_000;

export interface EmailTransportLogOptions {
  readonly logLevel?: EmailSdkLogLevel;
  readonly endpointId?: string;
  readonly logger?: EmailSdkLogTarget;
  readonly secrets?: readonly (string | undefined)[];
}

export interface EmailSmtpResult {
  readonly messageId?: string;
  readonly accepted?: readonly (string | { readonly address: string })[];
  readonly rejected?: readonly (string | { readonly address: string })[];
  readonly pending?: readonly unknown[];
  readonly envelope?: { readonly to?: readonly string[] };
}

export interface EmailSmtpTransport {
  verify(): Promise<unknown>;
  sendMail(options: unknown): Promise<EmailSmtpResult>;
  close(): void;
}

export interface EmailImapTransport {
  once(event: 'ready' | 'error', listener: (...args: unknown[]) => void): void;
  on(event: string, listener: (...args: unknown[]) => void): void;
  connect(): void;
  end(): void;
  destroy?(): void;
  openBox(
    mailbox: string,
    openReadWrite: boolean,
    callback: (error: Error | null, box?: unknown) => void,
  ): void;
  search(
    criteria: string[],
    callback: (error: Error | null, results: number[]) => void,
  ): void;
  fetch(
    results: number[],
    options: { bodies: string; markSeen?: boolean },
  ): {
    on(event: 'message', listener: (msg: EmailImapFetchMessage, seqno: number) => void): void;
    once(event: 'error' | 'end', listener: (error?: Error) => void): void;
  };
}

export interface EmailImapFetchMessage {
  on(event: 'body', listener: (stream: NodeJS.ReadableStream) => void): void;
  once(event: 'attributes', listener: (attrs: { uid?: number }) => void): void;
  once(event: 'end', listener: () => void): void;
}

export function defaultCreateSmtp(
  config: ResolvedEmailConfig['smtp'],
  options: EmailTransportLogOptions = {},
): EmailSmtpTransport {
  const logLevel = options.logLevel ?? DEFAULT_EMAIL_SDK_LOG_LEVEL;
  const secrets = [...collectEmailSecrets(config), ...(options.secrets ?? [])];
  const target = options.logger ?? getAdapterLogger('email', options.endpointId ?? '');
  const transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    ...(config.serverName ? { tls: { servername: config.serverName } } : {}),
    auth: { user: config.auth.user, pass: config.auth.pass },
    ...(logLevel !== 'off'
      ? {
          logger: bridgeEmailSdkLogger(target, logLevel, secrets),
          debug: logLevel === 'debug',
        }
      : {}),
  });
  return transporter;
}

export function defaultCreateImap(
  config: ResolvedEmailConfig['imap'],
  options: EmailTransportLogOptions = {},
): EmailImapTransport {
  const logLevel = options.logLevel ?? DEFAULT_EMAIL_SDK_LOG_LEVEL;
  const secrets = [...collectEmailSecrets(undefined, config), ...(options.secrets ?? [])];
  const target = options.logger ?? getAdapterLogger('email', options.endpointId ?? '');
  const debugTarget = logLevel === 'debug' && target.withLevel ? target.withLevel('debug') : target;
  // With TLS, `imap` arms the timer on this raw socket but listens on the TLS wrapper, which never emits
  // it. Closing the raw socket ends both; `imap` then reports `close` and the endpoint reconnects.
  const socket = new Socket();
  socket.on('timeout', () => { socket.destroy(); });
  // `@types/imap` declares neither `socket` nor `socketTimeout`, which `imap` 0.8 reads.
  const imapConfig: Imap.Config & { readonly socketTimeout: number; readonly socket: Socket } = {
    user: config.user,
    password: config.password,
    host: config.host,
    port: config.port,
    tls: config.tls,
    socket,
    // Off by default: on a dead link the pending command would never return and no mail is checked again.
    socketTimeout: IMAP_SOCKET_TIMEOUT_MS,
    ...(config.serverName ? { tlsOptions: { servername: config.serverName } } : {}),
    ...(logLevel === 'debug'
      ? { debug: (msg: string) => debugTarget.debug(truncatePreview(redactEmailLogText(msg, secrets), 2000)) }
      : {}),
  };
  return new Imap(imapConfig) as unknown as EmailImapTransport;
}
