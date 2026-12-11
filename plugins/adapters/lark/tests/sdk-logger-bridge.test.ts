import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import * as larkSdk from '@larksuiteoapi/node-sdk';
import { describe, expect, it, vi } from 'vitest';
import { addTransport, getAdapterLogger, getLevel, LogLevel, parseLogLine, removeTransport, setLevel } from '@zhin.js/logger';
import {
  bridgeLarkSdkLogger,
  DEFAULT_LARK_SDK_LOG_LEVEL,
  isBridgedLarkSdkLogger,
  LARK_SDK_LOG_LEVELS,
  toLarkLoggerLevel,
} from '../src/sdk-logger.js';
import { resolveLarkConfig } from '../src/protocol.js';
import { LarkClient } from '../src/client.js';
import { createLarkLongConnection } from '../src/long-connection.js';
import { larkConsoleSpec } from '../src/console-spec.js';
import { LarkAdapter } from '../src/adapter.js';

function target() {
  return { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

describe('Lark SDK logger bridge', () => {
  it('defaults to error, maps LoggerLevel, and gates messages by configured level', () => {
    expect(DEFAULT_LARK_SDK_LOG_LEVEL).toBe('error');
    expect(toLarkLoggerLevel('fatal')).toBe(larkSdk.LoggerLevel.fatal);
    expect(toLarkLoggerLevel('error')).toBe(larkSdk.LoggerLevel.error);
    expect(toLarkLoggerLevel('warn')).toBe(larkSdk.LoggerLevel.warn);
    expect(toLarkLoggerLevel('info')).toBe(larkSdk.LoggerLevel.info);
    expect(toLarkLoggerLevel('debug')).toBe(larkSdk.LoggerLevel.debug);
    expect(toLarkLoggerLevel('trace')).toBe(larkSdk.LoggerLevel.trace);

    const zhin = target();
    const sdk = bridgeLarkSdkLogger(zhin, 'warn');
    sdk.info('suppressed info');
    sdk.debug('suppressed debug');
    sdk.warn(['LoggerProxy wrapped warning\nnext line']);
    sdk.error(new Error('boom'));
    expect(zhin.info).not.toHaveBeenCalled();
    expect(zhin.debug).not.toHaveBeenCalled();
    expect(zhin.warn).toHaveBeenCalledWith('LoggerProxy wrapped warning⏎next line');
    expect(zhin.error).toHaveBeenCalledWith(expect.stringContaining('Error: boom'));
  });

  it('redacts appSecret, encryptKey, verificationToken, and tenant/bearer tokens', () => {
    const zhin = target();
    const sdk = bridgeLarkSdkLogger(zhin, 'trace', ['secret-app-value', 'secret-encrypt-key', 'secret-verify-tok']);
    sdk.trace('token=t-abc1234567890123456 appSecret=secret-app-value encrypt=secret-encrypt-key verify=secret-verify-tok Bearer abcdefghijk');
    const line = String(zhin.debug.mock.calls[0]![0]);
    expect(line).not.toContain('t-abc1234567890123456');
    expect(line).not.toContain('secret-app-value');
    expect(line).not.toContain('secret-encrypt-key');
    expect(line).not.toContain('secret-verify-tok');
    expect(line).not.toContain('abcdefghijk');
    expect(line).toContain('[redacted]');
  });

  it('passes bridged logger and loggerLevel to LarkClient and WSClient', async () => {
    const config = resolveLarkConfig({
      id: 'lark-1',
      appId: 'cli_0123456789abcdef',
      appSecret: 'secret-value-1234',
      logLevel: 'debug',
    });
    const client = new LarkClient({ id: 'lark:lark-1' as never, config });
    const proxyLogger = (client as unknown as { logger: { level: number; logger: unknown } }).logger;
    expect(proxyLogger.level).toBe(larkSdk.LoggerLevel.debug);
    expect(isBridgedLarkSdkLogger(proxyLogger.logger)).toBe(true);

    const startSpy = vi.spyOn(larkSdk.WSClient.prototype, 'start').mockResolvedValue(undefined as never);
    const closeSpy = vi.spyOn(larkSdk.WSClient.prototype, 'close').mockImplementation(() => undefined as never);
    try {
      const ws = createLarkLongConnection({
        config,
        receive: () => {},
        disconnected: () => {},
      });
      const connecting = ws.connect().catch(() => {});
      await vi.waitFor(() => expect(startSpy).toHaveBeenCalledTimes(1));
      const wsInstance = startSpy.mock.contexts[0] as unknown as { logger?: { level: number; logger: unknown } } | undefined;
      expect(wsInstance?.logger?.level).toBe(larkSdk.LoggerLevel.debug);
      expect(isBridgedLarkSdkLogger(wsInstance?.logger?.logger)).toBe(true);
      ws.close();
      await connecting;
    } finally {
      startSpy.mockRestore();
      closeSpy.mockRestore();
    }
  });

  it('emits debug and trace SDK logs through Zhin transport when root logger is at default info threshold', async () => {
    const previousLevel = getLevel();
    setLevel(LogLevel.INFO, undefined, true);
    const lines: string[] = [];
    const transport = { write: (formatted: string) => { lines.push(formatted); } };
    addTransport(transport);
    const startSpy = vi.spyOn(larkSdk.WSClient.prototype, 'start').mockResolvedValue(undefined as never);
    const closeSpy = vi.spyOn(larkSdk.WSClient.prototype, 'close').mockImplementation(() => undefined as never);
    try {
      const traceConfig = resolveLarkConfig({
        id: 'lark-zhin-trace',
        appId: 'cli_0123456789abcdef',
        appSecret: 'secret-value-1234',
        logLevel: 'trace',
      });
      const client = new LarkClient({ id: 'lark:lark-zhin-trace' as never, config: traceConfig });
      const clientProxy = (client as unknown as { logger: { trace(msg: string): void; debug(msg: string): void } }).logger;
      clientProxy.trace('client trace visible');
      clientProxy.debug('client debug visible');

      const ws = createLarkLongConnection({
        config: traceConfig,
        receive: () => {},
        disconnected: () => {},
      });
      const connecting = ws.connect().catch(() => {});
      await vi.waitFor(() => expect(startSpy).toHaveBeenCalledTimes(1));
      const wsInstance = startSpy.mock.contexts[0] as unknown as { logger?: { trace(msg: string): void; debug(msg: string): void } } | undefined;
      wsInstance?.logger?.trace('ws trace visible');
      wsInstance?.logger?.debug('ws debug visible');
      ws.close();
      await connecting;

      const parsed = lines.map(line => parseLogLine(line));
      expect(parsed).toEqual(expect.arrayContaining([
        expect.objectContaining({ level: 'debug', category: 'lark:lark-zhin-trace', message: 'client trace visible' }),
        expect.objectContaining({ level: 'debug', category: 'lark:lark-zhin-trace', message: 'client debug visible' }),
        expect.objectContaining({ level: 'debug', category: 'lark:lark-zhin-trace', message: 'ws trace visible' }),
        expect.objectContaining({ level: 'debug', category: 'lark:lark-zhin-trace', message: 'ws debug visible' }),
      ]));
      expect(getAdapterLogger('lark', 'lark-zhin-trace').getLevel()).toBe(LogLevel.INFO);
    } finally {
      startSpy.mockRestore();
      closeSpy.mockRestore();
      removeTransport(transport);
      setLevel(previousLevel, undefined, true);
    }
  });
});

describe('Lark logLevel config, schema, and console-spec', () => {
  it('defaults to error and rejects invalid levels', () => {
    expect(resolveLarkConfig({ id: 'lark-1', appId: 'cli_a', appSecret: 'sec' }).logLevel).toBe('error');
    expect(resolveLarkConfig({ id: 'lark-1', appId: 'cli_a', appSecret: 'sec', logLevel: 'info' }).logLevel).toBe('info');
    expect(() => resolveLarkConfig({ id: 'lark-1', appId: 'cli_a', appSecret: 'sec', logLevel: 'off' as never })).toThrow(/logLevel/u);
  });

  it('exposes logLevel options and i18n in console-spec, adapter, and schema.json', () => {
    const field = larkConsoleSpec.fields.find((item) => item.key === 'logLevel');
    expect(field).toBeDefined();
    expect(field?.labelI18n?.en).toBeTruthy();
    expect(field?.descriptionI18n?.en).toBeTruthy();
    expect(field?.options?.map((opt) => opt.value)).toEqual([...LARK_SDK_LOG_LEVELS]);
    for (const option of field?.options ?? []) {
      expect(option.labelI18n?.en).toBeTruthy();
    }
    const adapter = new LarkAdapter({} as never);
    expect(adapter.configurationUpdateFields).toContain('logLevel');

    const require = createRequire(new URL('../../../../packages/im/runtime/package.json', import.meta.url));
    const Ajv2020 = require('ajv/dist/2020.js').default;
    const schema = JSON.parse(readFileSync(new URL('../schema.json', import.meta.url), 'utf8'));
    const validate = new Ajv2020({ strict: false }).compile(schema);
    expect(validate({ logLevel: 'warn', endpoints: [{ id: 'lark-1', appId: 'cli_a', appSecret: 'sec', logLevel: 'trace' }] })).toBe(true);
    expect(validate({ endpoints: [{ id: 'lark-1', appId: 'cli_a', appSecret: 'sec', logLevel: 'invalid' }] })).toBe(false);
  });
});
