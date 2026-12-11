import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { addTransport, getAdapterLogger, getLevel, LogLevel, parseLogLine, removeTransport, setLevel } from '@zhin.js/logger';
import {
  bridgeEmailSdkLogger,
  collectEmailSecrets,
  DEFAULT_EMAIL_SDK_LOG_LEVEL,
  EMAIL_SDK_LOG_LEVELS,
  isBridgedEmailSdkLogger,
  redactEmailLogText,
} from '../src/sdk-logger.js';
import { resolveEmailConfig } from '../src/protocol.js';
import { defaultCreateImap, defaultCreateSmtp } from '../src/transport.js';
import { emailConsoleSpec } from '../src/console-spec.js';
import { EmailAdapter } from '../src/adapter.js';

function target() {
  return { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

const sampleSmtp = {
  host: 'smtp.example.com',
  port: 465,
  secure: true,
  auth: { user: 'bot@example.com', pass: 'smtp-super-secret' },
};

const sampleImap = {
  host: 'imap.example.com',
  port: 993,
  tls: true,
  user: 'bot@example.com',
  password: 'imap-super-secret',
};

describe('Email SDK logger bridge', () => {
  it('filters nodemailer logs by configured level and formats bunyan entries onto one line', () => {
    const zhin = target();
    const off = bridgeEmailSdkLogger(zhin, 'off');
    off.fatal({ tnx: 'client' }, 'fatal');
    expect(zhin.error).not.toHaveBeenCalled();

    const warn = bridgeEmailSdkLogger(zhin, 'warn');
    warn.info({ tnx: 'client' }, 'ignored info');
    warn.debug({ tnx: 'client' }, 'ignored debug');
    warn.warn({ tnx: 'server', cid: 12 }, 'slow banner\nsecond line');
    warn.fatal({ component: 'smtp-transport' }, 'auth failure %s', 535);
    expect(zhin.info).not.toHaveBeenCalled();
    expect(zhin.debug).not.toHaveBeenCalled();
    expect(zhin.warn).toHaveBeenCalledWith('[#12] S: slow banner⏎second line');
    expect(zhin.error).toHaveBeenCalledWith('[smtp-transport] auth failure 535');

    const dbg = bridgeEmailSdkLogger(zhin, 'debug');
    dbg.trace({ tnx: 'client' }, 'trace command');
    dbg.info({ tnx: 'client' }, 'info command');
    expect(zhin.debug).toHaveBeenCalledWith('C: trace command');
    expect(zhin.info).toHaveBeenCalledWith('C: info command');
  });

  it('redacts SMTP/IMAP credentials, base64 SASL blobs, AUTH/LOGIN/PASS commands', () => {
    const secrets = collectEmailSecrets(sampleSmtp, sampleImap);
    const saslPlain = Buffer.from('\0bot@example.com\0smtp-super-secret', 'utf8').toString('base64');
    const raw = [
      `C: AUTH PLAIN ${saslPlain}`,
      'C: LOGIN "bot@example.com" "imap-super-secret"',
      'C: PASS smtp-super-secret',
      'error: auth failed with imap-super-secret',
    ].join('\n');
    const redacted = redactEmailLogText(raw, secrets);
    expect(redacted).not.toContain('smtp-super-secret');
    expect(redacted).not.toContain('imap-super-secret');
    expect(redacted).not.toContain(saslPlain);
    expect(redacted).toContain('AUTH PLAIN [redacted]');
    expect(redacted).toContain('LOGIN "[redacted]" "[redacted]"');
    expect(redacted).toContain('PASS [redacted]');
  });

  it('passes logger and debug flags to nodemailer based on logLevel', () => {
    const offTransport = defaultCreateSmtp(sampleSmtp, { logLevel: 'off', endpointId: 'mail-1' }) as unknown as {
      options: { logger?: unknown; debug?: boolean };
    };
    expect(offTransport.options.logger).toBeUndefined();
    expect(offTransport.options.debug).toBeUndefined();

    const warnTransport = defaultCreateSmtp(sampleSmtp, { logLevel: 'warn', endpointId: 'mail-1' }) as unknown as {
      options: { logger?: unknown; debug?: boolean };
    };
    expect(isBridgedEmailSdkLogger(warnTransport.options.logger)).toBe(true);
    expect(warnTransport.options.debug).toBe(false);

    const debugTransport = defaultCreateSmtp(sampleSmtp, { logLevel: 'debug', endpointId: 'mail-1' }) as unknown as {
      options: { logger?: unknown; debug?: boolean };
    };
    expect(isBridgedEmailSdkLogger(debugTransport.options.logger)).toBe(true);
    expect(debugTransport.options.debug).toBe(true);
  });

  it('emits SMTP and IMAP debug logs through Zhin transport when root logger is at default info threshold', () => {
    const previousLevel = getLevel();
    setLevel(LogLevel.INFO, undefined, true);
    const lines: string[] = [];
    const transport = { write: (formatted: string) => { lines.push(formatted); } };
    addTransport(transport);
    try {
      const smtp = defaultCreateSmtp(sampleSmtp, { logLevel: 'debug', endpointId: 'mail-zhin-debug' }) as unknown as {
        options: { logger?: { debug(...params: unknown[]): void } };
        close?: () => void;
      };
      smtp.options.logger?.debug({ tnx: 'client' }, 'smtp debug visible');
      smtp.close?.();

      const imap = defaultCreateImap(sampleImap, { logLevel: 'debug', endpointId: 'mail-zhin-debug' }) as unknown as {
        _config?: { debug?: (msg: string) => void };
        debug?: (msg: string) => void;
        end?: () => void;
      };
      const imapDebug = imap._config?.debug ?? imap.debug;
      imapDebug?.('imap debug visible');
      imap.end?.();

      const parsed = lines.map(line => parseLogLine(line));
      expect(parsed).toEqual(expect.arrayContaining([
        expect.objectContaining({ level: 'debug', category: 'email:mail-zhin-debug', message: 'C: smtp debug visible' }),
        expect.objectContaining({ level: 'debug', category: 'email:mail-zhin-debug', message: 'imap debug visible' }),
      ]));
      expect(getAdapterLogger('email', 'mail-zhin-debug').getLevel()).toBe(LogLevel.INFO);
    } finally {
      removeTransport(transport);
      setLevel(previousLevel, undefined, true);
    }
  });
});

describe('Email logLevel config, schema, and console-spec', () => {
  it('defaults to off and rejects invalid levels', () => {
    expect(DEFAULT_EMAIL_SDK_LOG_LEVEL).toBe('off');
    expect(resolveEmailConfig({ id: 'mail-1', smtp: sampleSmtp, imap: sampleImap }).logLevel).toBe('off');
    expect(resolveEmailConfig({ id: 'mail-1', smtp: sampleSmtp, imap: sampleImap, logLevel: 'debug' }).logLevel).toBe('debug');
    expect(() => resolveEmailConfig({ id: 'mail-1', smtp: sampleSmtp, imap: sampleImap, logLevel: 'trace' as never })).toThrow(/logLevel/u);
  });

  it('exposes logLevel options and i18n in console-spec, adapter, and schema.json', () => {
    const field = emailConsoleSpec.fields.find((item) => item.key === 'logLevel');
    expect(field).toBeDefined();
    expect(field?.labelI18n?.en).toBeTruthy();
    expect(field?.descriptionI18n?.en).toBeTruthy();
    expect(field?.options?.map((opt) => opt.value)).toEqual([...EMAIL_SDK_LOG_LEVELS]);
    for (const option of field?.options ?? []) {
      expect(option.labelI18n?.en).toBeTruthy();
    }
    const adapter = new EmailAdapter();
    expect(adapter.configurationUpdateFields).toContain('logLevel');

    const require = createRequire(new URL('../../../../packages/im/runtime/package.json', import.meta.url));
    const Ajv2020 = require('ajv/dist/2020.js').default;
    const schema = JSON.parse(readFileSync(new URL('../schema.json', import.meta.url), 'utf8'));
    const validate = new Ajv2020({ strict: false }).compile(schema);
    expect(validate({
      logLevel: 'warn',
      endpoints: [{ id: 'mail-1', smtp: sampleSmtp, imap: sampleImap, logLevel: 'debug' }],
    })).toBe(true);
    expect(validate({
      endpoints: [{ id: 'mail-1', smtp: sampleSmtp, imap: sampleImap, logLevel: 'invalid' }],
    })).toBe(false);
  });
});
