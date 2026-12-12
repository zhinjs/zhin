import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { addTransport, getAdapterLogger, getLevel, LogLevel, parseLogLine, removeTransport, setLevel } from '@zhin.js/logger';
import {
  bridgeQqSdkLogger,
  DEFAULT_QQ_SDK_LOG_LEVEL,
  isBridgedQqSdkLogger,
  QQ_SDK_LOG_LEVELS,
} from '../src/sdk-logger.js';
import { resolveQqConfig, type ResolvedQqHttpConfig, type ResolvedQqWebsocketConfig } from '../src/protocol.js';
import { qqWebsocketBotOptions } from '../src/ws.js';
import { qqHttpBotOptions } from '../src/webhook.js';
import { QqHttpEndpoint, QqWebsocketEndpoint } from '../src/endpoint.js';
import { qqConsoleSpec } from '../src/qq-console-spec.js';
import { QqAdapter } from '../src/adapter.js';
import type { HttpHost } from '@zhin.js/host-http';

function target() {
  return { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

describe('QQ SDK logger bridge', () => {
  it('defaults to off and gates messages by configured level', () => {
    const zhin = target();
    const sdk = bridgeQqSdkLogger(zhin);
    expect(DEFAULT_QQ_SDK_LOG_LEVEL).toBe('off');
    sdk.fatal('suppressed at off');
    expect(zhin.error).not.toHaveBeenCalled();

    sdk.level = 'warn';
    sdk.info('suppressed info');
    sdk.warn('ws reconnect');
    sdk.error(new Error('auth failed\nline2'));
    expect(zhin.info).not.toHaveBeenCalled();
    expect(zhin.warn).toHaveBeenCalledWith('ws reconnect');
    expect(String(zhin.error.mock.calls[0]![0])).not.toMatch(/[\r\n]/u);
    expect(String(zhin.error.mock.calls[0]![0])).toContain('Error: auth failed⏎line2');
  });

  it('redacts QQBot tokens, app secret, and URL credentials', () => {
    const zhin = target();
    const sdk = bridgeQqSdkLogger(zhin, 'debug', ['synthetic-app-secret-value']);
    sdk.debug('[WebSocketReceiver] 发送消息', {
      op: 2,
      d: { token: 'QQBot synthetic-access-token-123456', intents: 1 },
    });
    sdk.error('request failed secret=synthetic-app-secret-value auth: QQBot rawAccessTokenValue123 https://user:synthetic-app-secret-value@example.com proxy=https://proxy:url-secret-pass@example.org');
    const debugLine = String(zhin.debug.mock.calls[0]![0]);
    const errorLine = String(zhin.error.mock.calls[0]![0]);
    expect(debugLine).not.toContain('synthetic-access-token-123456');
    expect(errorLine).not.toContain('synthetic-app-secret-value');
    expect(errorLine).not.toContain('rawAccessTokenValue123');
    expect(errorLine).not.toContain('url-secret-pass');
    expect(errorLine).toContain('QQBot [redacted]');
    expect(errorLine).toContain('https://user:[redacted]@example.com');
    expect(errorLine).toContain('https://proxy:[redacted]@example.org');
  });

  it('forwards logLevel into websocket/http bot options and installs bridged logger on endpoints', () => {
    const wsConfig = resolveQqConfig({ id: 'qq-ws', appid: 'app1', secret: 'sec1234', logLevel: 'debug' }) as ResolvedQqWebsocketConfig;
    const httpConfig = resolveQqConfig({ id: 'qq-http', appid: 'app1', secret: 'sec1234', mode: 'webhook', logLevel: 'warn' }) as ResolvedQqHttpConfig;
    expect(qqWebsocketBotOptions(wsConfig).logLevel).toBe('debug');
    expect(qqHttpBotOptions(httpConfig).logLevel).toBe('warn');

    const wsEndpoint = new QqWebsocketEndpoint({ id: 'qq:qq-ws' as never, config: wsConfig });
    const httpEndpoint = new QqHttpEndpoint({ id: 'qq:qq-http' as never, config: httpConfig, http: {} as HttpHost });
    expect(isBridgedQqSdkLogger(wsEndpoint.logger)).toBe(true);
    expect(wsEndpoint.logger.level).toBe('debug');
    expect(isBridgedQqSdkLogger(httpEndpoint.logger)).toBe(true);
    expect(httpEndpoint.logger.level).toBe('warn');
  });

  it('emits debug and trace SDK logs through Zhin transport when root logger is at default info threshold', () => {
    const previousLevel = getLevel();
    setLevel(LogLevel.INFO, undefined, true);
    const lines: string[] = [];
    const transport = { write: (formatted: string) => { lines.push(formatted); } };
    addTransport(transport);
    try {
      const traceConfig = resolveQqConfig({ id: 'qq-zhin-trace', appid: 'app1', secret: 'sec1234', logLevel: 'trace' }) as ResolvedQqWebsocketConfig;
      const endpoint = new QqWebsocketEndpoint({ id: 'qq:qq-zhin-trace' as never, config: traceConfig });
      endpoint.logger.trace('qq trace visible');
      endpoint.logger.debug('qq debug visible');

      const offConfig = resolveQqConfig({ id: 'qq-zhin-off', appid: 'app1', secret: 'sec1234', logLevel: 'off' }) as ResolvedQqWebsocketConfig;
      new QqWebsocketEndpoint({ id: 'qq:qq-zhin-off' as never, config: offConfig }).logger.error('qq off suppressed');
      getAdapterLogger('qq', 'qq-zhin-off').info('qq adapter info still visible');

      const parsed = lines.map(line => parseLogLine(line));
      expect(parsed).toEqual([
        expect.objectContaining({ level: 'debug', category: 'qq:qq-zhin-trace', message: 'qq trace visible' }),
        expect.objectContaining({ level: 'debug', category: 'qq:qq-zhin-trace', message: 'qq debug visible' }),
        expect.objectContaining({ level: 'info', category: 'qq:qq-zhin-off', message: 'qq adapter info still visible' }),
      ]);
      expect(getAdapterLogger('qq', 'qq-zhin-trace').getLevel()).toBe(LogLevel.INFO);
    } finally {
      removeTransport(transport);
      setLevel(previousLevel, undefined, true);
    }
  });
});

describe('QQ logLevel config, schema, and console-spec', () => {
  it('defaults to off and rejects invalid levels', () => {
    expect(resolveQqConfig({ id: 'qq-1', appid: 'app1', secret: 'sec1' }).logLevel).toBe('off');
    expect(resolveQqConfig({ id: 'qq-1', appid: 'app1', secret: 'sec1', logLevel: 'info' }).logLevel).toBe('info');
    expect(() => resolveQqConfig({ id: 'qq-1', appid: 'app1', secret: 'sec1', logLevel: 'verbose' as never })).toThrow(/logLevel/u);
  });

  it('exposes logLevel options and i18n in console-spec, adapter, and schema.json', () => {
    const field = qqConsoleSpec.fields.find((item) => item.key === 'logLevel');
    expect(field).toBeDefined();
    expect(field?.labelI18n?.en).toBeTruthy();
    expect(field?.descriptionI18n?.en).toBeTruthy();
    expect(field?.options?.map((opt) => opt.value)).toEqual([...QQ_SDK_LOG_LEVELS]);
    for (const option of field?.options ?? []) {
      expect(option.labelI18n?.en).toBeTruthy();
    }
    const adapter = new QqAdapter({} as never);
    expect(adapter.configurationUpdateFields).toContain('logLevel');

    const require = createRequire(new URL('../../../../packages/im/runtime/package.json', import.meta.url));
    const Ajv2020 = require('ajv/dist/2020.js').default;
    const schema = JSON.parse(readFileSync(new URL('../schema.json', import.meta.url), 'utf8'));
    const validate = new Ajv2020({ strict: false }).compile(schema);
    expect(validate({ logLevel: 'warn', endpoints: [{ id: 'qq-1', appid: 'a', secret: 's', logLevel: 'debug' }] })).toBe(true);
    expect(validate({ endpoints: [{ id: 'qq-1', appid: 'a', secret: 's', logLevel: 'invalid' }] })).toBe(false);
  });
});
