import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { addTransport, getAdapterLogger, getLevel, LogLevel, parseLogLine, removeTransport, setLevel } from '@zhin.js/logger';
import {
  bridgeKookSdkLogger,
  DEFAULT_KOOK_SDK_LOG_LEVEL,
  isBridgedKookSdkLogger,
  KOOK_SDK_LOG_LEVELS,
  redactKookLogText,
} from '../src/sdk-logger.js';
import { resolveKookConfig } from '../src/protocol.js';
import { RuntimeKookClient } from '../src/ws.js';
import { kookConsoleSpec } from '../src/console-spec.js';
import { KookAdapter } from '../src/adapter.js';

function target() {
  return { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

describe('KOOK SDK logger bridge', () => {
  it('routes chat dumps to debug while keeping standard info/warn/error at default info level', () => {
    const zhin = target();
    const sdk = bridgeKookSdkLogger(zhin);
    expect(DEFAULT_KOOK_SDK_LOG_LEVEL).toBe('info');
    sdk.info('recv from Channel(123): secret message\nline2');
    sdk.info('send to User(456): reply');
    expect(zhin.debug).not.toHaveBeenCalled();
    expect(zhin.info).not.toHaveBeenCalled();

    sdk.info('WebSocket connected successfully');
    sdk.warn('rate limit warning');
    sdk.error(new Error('gateway failure'));
    expect(zhin.info).toHaveBeenCalledWith('WebSocket connected successfully');
    expect(zhin.warn).toHaveBeenCalledWith('rate limit warning');
    expect(zhin.error).toHaveBeenCalledWith(expect.stringContaining('Error: gateway failure'));
  });

  it('logs message dumps at debug with single-line escaping', () => {
    const zhin = target();
    const sdk = bridgeKookSdkLogger(zhin, 'debug');
    sdk.info('recv from Channel(123): hello\nforged [ERROR] line');
    expect(zhin.info).not.toHaveBeenCalled();
    expect(zhin.debug).toHaveBeenCalledTimes(1);
    const line = String(zhin.debug.mock.calls[0]![0]);
    expect(line).not.toMatch(/[\r\n]/u);
    expect(line).toContain('hello⏎forged [ERROR] line');
  });

  it('redacts Bot tokens, explicit secrets, and URL credentials', () => {
    const zhin = target();
    const sdk = bridgeKookSdkLogger(zhin, 'debug', ['synthetic-kook-token-1234', 'synthetic-verify-key']);
    sdk.warn('Authorization: Bot 1/MTIzNDU=/abcdefg token=synthetic-kook-token-1234 verify=synthetic-verify-key url=https://kook-user:kook-url-pass@example.com');
    const line = String(zhin.warn.mock.calls[0]![0]);
    expect(line).not.toContain('MTIzNDU');
    expect(line).not.toContain('synthetic-kook-token-1234');
    expect(line).not.toContain('synthetic-verify-key');
    expect(line).not.toContain('kook-url-pass');
    expect(line).toContain('https://kook-user:[redacted]@example.com');
    expect(line).toContain('[redacted]');
    expect(redactKookLogText('Bot 1/secret/token')).toBe('Bot [redacted]');
  });

  it('respects off and dynamic level updates', () => {
    const zhin = target();
    const sdk = bridgeKookSdkLogger(zhin, 'off');
    sdk.fatal('suppressed');
    expect(zhin.error).not.toHaveBeenCalled();
    sdk.level = 'warn';
    sdk.info('still suppressed');
    sdk.warn('visible warning');
    expect(zhin.info).not.toHaveBeenCalled();
    expect(zhin.warn).toHaveBeenCalledWith('visible warning');
    sdk.level = 'invalid';
    expect(sdk.level).toBe('warn');
  });

  it('installs the bridged logger onto RuntimeKookClient', () => {
    const client = new RuntimeKookClient({ token: '1/synthetic/token', mode: 'websocket', logLevel: 'warn' });
    expect(isBridgedKookSdkLogger(client.logger)).toBe(true);
    expect(client.logger.level).toBe('warn');
  });

  it('emits debug and trace SDK logs through Zhin transport when root logger is at default info threshold', () => {
    const previousLevel = getLevel();
    setLevel(LogLevel.INFO, undefined, true);
    const lines: string[] = [];
    const transport = { write: (formatted: string) => { lines.push(formatted); } };
    addTransport(transport);
    try {
      const client = new RuntimeKookClient(
        { token: '1/synthetic/token', mode: 'websocket', logLevel: 'trace' },
        { name: 'kook-zhin-trace' },
      );
      client.logger.trace('kook trace visible');
      client.logger.debug('kook debug visible');

      const parsed = lines.map(line => parseLogLine(line));
      expect(parsed).toEqual([
        expect.objectContaining({ level: 'debug', category: 'kook:kook-zhin-trace', message: 'kook trace visible' }),
        expect.objectContaining({ level: 'debug', category: 'kook:kook-zhin-trace', message: 'kook debug visible' }),
      ]);
      expect(getAdapterLogger('kook', 'kook-zhin-trace').getLevel()).toBe(LogLevel.INFO);
    } finally {
      removeTransport(transport);
      setLevel(previousLevel, undefined, true);
    }
  });
});

describe('KOOK logLevel config, schema, and console-spec', () => {
  it('defaults to info and validates logLevel in resolveKookConfig', () => {
    expect(resolveKookConfig({ id: 'bot', token: 'tok' }).logLevel).toBe('info');
    expect(resolveKookConfig({ id: 'bot', token: 'tok', logLevel: 'debug' }).logLevel).toBe('debug');
    expect(() => resolveKookConfig({ id: 'bot', token: 'tok', logLevel: 'verbose' as never })).toThrow(/logLevel/u);
  });

  it('exposes logLevel options and i18n in console-spec, adapter, and schema.json', () => {
    const field = kookConsoleSpec.fields.find((item) => item.key === 'logLevel');
    expect(field).toBeDefined();
    expect(field?.labelI18n?.en).toBeTruthy();
    expect(field?.descriptionI18n?.en).toBeTruthy();
    expect(field?.options?.map((opt) => opt.value)).toEqual([...KOOK_SDK_LOG_LEVELS]);
    for (const option of field?.options ?? []) {
      expect(option.labelI18n?.en).toBeTruthy();
    }
    const adapter = new KookAdapter({} as never);
    expect(adapter.configurationUpdateFields).toContain('logLevel');

    const require = createRequire(new URL('../../../../packages/im/runtime/package.json', import.meta.url));
    const Ajv2020 = require('ajv/dist/2020.js').default;
    const schema = JSON.parse(readFileSync(new URL('../schema.json', import.meta.url), 'utf8'));
    const validate = new Ajv2020({ strict: false }).compile(schema);
    expect(validate({ logLevel: 'debug', endpoints: [{ id: 'bot', token: 'tok', logLevel: 'warn' }] })).toBe(true);
    expect(validate({ endpoints: [{ id: 'bot', token: 'tok', logLevel: 'invalid' }] })).toBe(false);
  });
});
