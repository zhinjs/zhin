import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { Client } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { addTransport, getAdapterLogger, getLevel, LogLevel, parseLogLine, removeTransport, setLevel } from '@zhin.js/logger';
import {
  createDiscordSdkLogBridge,
  DEFAULT_DISCORD_SDK_LOG_LEVEL,
  DISCORD_SDK_LOG_LEVELS,
  redactDiscordLogText,
} from '../src/sdk-logger.js';
import { connectDiscordGatewayClient } from '../src/gateway.js';
import { resolveDiscordConfig, type ResolvedDiscordGatewayConfig } from '../src/protocol.js';
import { discordConsoleSpec } from '../src/console-spec.js';
import { DiscordAdapter } from '../src/adapter.js';

function target() {
  return { debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

describe('Discord SDK logger bridge', () => {
  it('redacts bot tokens, three-part token shapes, and webhook/interaction callback tokens', () => {
    const fakeThreePart = ['MTIzNDU2Nzg5MDEyMzQ1Njc4OQ', 'Gh1234', 'abcdefghijklmnopqrstuvwxyz12345'].join('.');
    const raw = [
      'Provided token: synthetic-secret-bot-token',
      `Authorization: Bot ${fakeThreePart}`,
      'POST https://discord.com/api/v10/webhooks/123456/secret-webhook-token-xyz?wait=true',
      'POST https://discord.com/api/v10/interactions/999/secret-interaction-token/callback',
    ].join('\n');
    const redacted = redactDiscordLogText(raw, ['synthetic-secret-bot-token']);
    expect(redacted).not.toContain('synthetic-secret-bot-token');
    expect(redacted).not.toContain('MTIzNDU2Nzg5MDEyMzQ1Njc4OQ');
    expect(redacted).not.toContain('secret-webhook-token-xyz');
    expect(redacted).not.toContain('secret-interaction-token');
    expect(redacted).toContain('/webhooks/123456/[redacted]');
    expect(redacted).toContain('/interactions/999/[redacted]');
  });

  it('wires warn only at warn/debug and debug only at debug while keeping error handling safe', async () => {
    const cases: Array<{ level: 'off' | 'error' | 'warn' | 'debug'; expectWarn: boolean; expectDebug: boolean; expectError: boolean }> = [
      { level: 'off', expectWarn: false, expectDebug: false, expectError: false },
      { level: 'error', expectWarn: false, expectDebug: false, expectError: true },
      { level: 'warn', expectWarn: true, expectDebug: false, expectError: true },
      { level: 'debug', expectWarn: true, expectDebug: true, expectError: true },
    ];

    for (const tc of cases) {
      const zhin = target();
      const client = new Client({ intents: [] });
      vi.spyOn(client, 'login').mockImplementation(async () => {
        queueMicrotask(() => client.emit('clientReady', client));
        return 'synthetic';
      });
      const config = resolveDiscordConfig({
        id: 'dc-1',
        token: 'synthetic-secret-bot-token',
        connection: 'gateway',
        logLevel: tc.level,
      }) as ResolvedDiscordGatewayConfig;

      await connectDiscordGatewayClient(client, config, {
        receive: async (action) => action(),
        logger: zhin,
        onPlatformEvent: vi.fn(),
        onMessage: vi.fn(),
        onButton: vi.fn(),
      });

      client.emit('warn', 'warn event token=synthetic-secret-bot-token');
      client.emit('debug', 'Provided token: synthetic-secret-bot-token\nheartbeat ack');
      client.emit('error', new Error('error with synthetic-secret-bot-token'));

      if (tc.expectWarn) {
        expect(zhin.warn).toHaveBeenCalledTimes(1);
        expect(String(zhin.warn.mock.calls[0]![0])).not.toContain('synthetic-secret-bot-token');
      } else {
        expect(zhin.warn).not.toHaveBeenCalled();
      }
      if (tc.expectDebug) {
        expect(zhin.debug).toHaveBeenCalled();
        const combined = zhin.debug.mock.calls.map((c) => String(c[0])).join(' ');
        expect(combined).not.toContain('synthetic-secret-bot-token');
        expect(combined).toContain('heartbeat ack');
        expect(combined).not.toMatch(/[\r\n]/u);
      } else {
        expect(zhin.debug).not.toHaveBeenCalled();
      }
      if (tc.expectError) {
        expect(zhin.error).toHaveBeenCalledTimes(1);
        expect(String(zhin.error.mock.calls[0]![0])).not.toContain('synthetic-secret-bot-token');
      } else {
        expect(zhin.error).not.toHaveBeenCalled();
      }
      await client.destroy();
    }
  });

  it('defaults bridge to warn', () => {
    const zhin = target();
    const bridge = createDiscordSdkLogBridge(zhin);
    expect(DEFAULT_DISCORD_SDK_LOG_LEVEL).toBe('warn');
    expect(bridge.warnEnabled).toBe(true);
    expect(bridge.debugEnabled).toBe(false);
  });

  it('emits debug SDK logs through Zhin transport when root logger is at default info threshold', async () => {
    const previousLevel = getLevel();
    setLevel(LogLevel.INFO, undefined, true);
    const lines: string[] = [];
    const transport = { write: (formatted: string) => { lines.push(formatted); } };
    addTransport(transport);
    const client = new Client({ intents: [] });
    try {
      vi.spyOn(client, 'login').mockImplementation(async () => {
        queueMicrotask(() => client.emit('clientReady', client));
        return 'synthetic';
      });
      const config = resolveDiscordConfig({
        id: 'dc-zhin-debug',
        token: 'synthetic-secret-bot-token',
        connection: 'gateway',
        logLevel: 'debug',
      }) as ResolvedDiscordGatewayConfig;

      await connectDiscordGatewayClient(client, config, {
        receive: async (action) => action(),
        onPlatformEvent: vi.fn(),
        onMessage: vi.fn(),
        onButton: vi.fn(),
      });

      client.emit('debug', 'gateway heartbeat ack');
      const parsed = lines.map(line => parseLogLine(line));
      expect(parsed).toEqual([
        expect.objectContaining({ level: 'debug', category: 'discord:dc-zhin-debug', message: 'Discord client debug: gateway heartbeat ack' }),
      ]);
      expect(getAdapterLogger('discord', 'dc-zhin-debug').getLevel()).toBe(LogLevel.INFO);
    } finally {
      await client.destroy();
      removeTransport(transport);
      setLevel(previousLevel, undefined, true);
    }
  });
});

describe('Discord logLevel config, schema, and console-spec', () => {
  it('defaults to warn and rejects invalid levels', () => {
    expect(resolveDiscordConfig({ id: 'dc-1', token: 'tok' }).logLevel).toBe('warn');
    expect(resolveDiscordConfig({ id: 'dc-1', token: 'tok', logLevel: 'debug' }).logLevel).toBe('debug');
    expect(() => resolveDiscordConfig({ id: 'dc-1', token: 'tok', logLevel: 'info' as never })).toThrow(/logLevel/u);
  });

  it('exposes logLevel options and i18n in console-spec, adapter, and schema.json', () => {
    const field = discordConsoleSpec.fields.find((item) => item.key === 'logLevel');
    expect(field).toBeDefined();
    expect(field?.labelI18n?.en).toBeTruthy();
    expect(field?.descriptionI18n?.en).toBeTruthy();
    expect(field?.options?.map((opt) => opt.value)).toEqual([...DISCORD_SDK_LOG_LEVELS]);
    for (const option of field?.options ?? []) {
      expect(option.labelI18n?.en).toBeTruthy();
    }
    const adapter = new DiscordAdapter({} as never);
    expect(adapter.configurationUpdateFields).toContain('logLevel');

    const require = createRequire(new URL('../../../../packages/im/runtime/package.json', import.meta.url));
    const Ajv2020 = require('ajv/dist/2020.js').default;
    const schema = JSON.parse(readFileSync(new URL('../schema.json', import.meta.url), 'utf8'));
    const validate = new Ajv2020({ strict: false }).compile(schema);
    expect(validate({ logLevel: 'error', endpoints: [{ id: 'dc-1', token: 'tok', logLevel: 'debug' }] })).toBe(true);
    expect(validate({ endpoints: [{ id: 'dc-1', token: 'tok', logLevel: 'info' }] })).toBe(false);
  });
});
