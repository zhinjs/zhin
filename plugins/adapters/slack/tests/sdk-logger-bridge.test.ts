import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { LogLevel } from '@slack/web-api';
import { describe, expect, it, vi } from 'vitest';
import { addTransport, getAdapterLogger, getLevel, LogLevel as ZhinLogLevel, parseLogLine, removeTransport, setLevel } from '@zhin.js/logger';
import {
  bridgeSlackSdkLogger,
  redactSlackLogText,
  DEFAULT_SLACK_SDK_LOG_LEVEL,
  isBridgedSlackSdkLogger,
  SLACK_SDK_LOG_LEVELS,
} from '../src/sdk-logger.js';
import { resolveSlackConfig } from '../src/protocol.js';
import { SlackEndpoint, type SlackSocketLike, type SlackWebClientLike } from '../src/endpoint.js';
import { slackConsoleSpec } from '../src/console-spec.js';
import { SlackAdapter } from '../src/adapter.js';
import { slackFixture } from './fixture.js';

function target() {
  return { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

describe('Slack SDK logger bridge', () => {
  it('defaults to warn, respects setLevel/getLevel/setName, and gates messages', () => {
    const zhin = target();
    const sdk = bridgeSlackSdkLogger(zhin);
    expect(DEFAULT_SLACK_SDK_LOG_LEVEL).toBe('warn');
    expect(sdk.getLevel()).toBe(LogLevel.WARN);

    sdk.setName('web-api:test');
    sdk.info('suppressed info');
    sdk.debug('suppressed debug');
    sdk.warn('rate limit warning\nnext line');
    sdk.error(new Error('slack api failed'));
    expect(zhin.info).not.toHaveBeenCalled();
    expect(zhin.debug).not.toHaveBeenCalled();
    expect(zhin.warn).toHaveBeenCalledWith('[web-api:test] rate limit warning⏎next line');
    expect(zhin.error).toHaveBeenCalledWith(expect.stringContaining('[web-api:test] Error: slack api failed'));

    sdk.setLevel(LogLevel.DEBUG);
    expect(sdk.getLevel()).toBe(LogLevel.DEBUG);
    sdk.debug('visible debug');
    expect(zhin.debug).toHaveBeenCalledWith('[web-api:test] visible debug');
  });

  it('redacts the one-time ticket of a Socket Mode gateway URL', () => {
    expect(redactSlackLogText("WebSocket connection to 'wss://wss-primary.slack.com/link/?ticket=one-time&app_id=A1' failed"))
      .toBe("WebSocket connection to 'wss://wss-primary.slack.com/link/?ticket=[redacted]&app_id=A1' failed");
  });

  it('redacts xoxb/xapp tokens, signingSecret, and URL credentials', () => {
    const zhin = target();
    const sdk = bridgeSlackSdkLogger(zhin, 'debug', ['synthetic-signing-secret-1234']);
    sdk.debug('xoxb-1234567890-secret xapp-1-A123-secret-token sig=synthetic-signing-secret-1234 url=https://alice:pa55word@example.com/path');
    const line = String(zhin.debug.mock.calls[0]![0]);
    expect(line).not.toContain('1234567890-secret');
    expect(line).not.toContain('A123-secret-token');
    expect(line).not.toContain('synthetic-signing-secret-1234');
    expect(line).not.toContain('pa55word');
    expect(line).toContain('https://alice:[redacted]@example.com/path');
    expect(line).toContain('[redacted]');
  });

  it('wires bridged logger into WebClient and SocketModeClient options on SlackEndpoint', async () => {
    const config = resolveSlackConfig({
      id: 'slack-1',
      token: 'xoxb-test-token-1234',
      appToken: 'xapp-1-test-app-token-1234',
      logLevel: 'debug',
    });
    const receivedSocketOpts: unknown[] = [];
    const socket = {
      on: vi.fn(),
      start: vi.fn(async () => undefined),
      disconnect: vi.fn(async () => undefined),
    };
    const harness = await slackFixture(
      {
        id: 'slack:slack-1' as never,
        config,
        createSocket: (opts) => {
          receivedSocketOpts.push(opts);
          return socket as unknown as SlackSocketLike;
        },
      },
      () => ({ auth: { test: async () => ({ user_id: 'U_BOT' }) } }) as SlackWebClientLike,
    );
    try {
      await harness.start();
      const webLogger = (harness.endpoint as unknown as { logger: { getLevel(): LogLevel } }).logger;
      expect(isBridgedSlackSdkLogger(webLogger)).toBe(true);
      expect(webLogger.getLevel()).toBe(LogLevel.DEBUG);

      const socketLogger = (receivedSocketOpts[0] as { logger?: { getLevel(): LogLevel } } | undefined)?.logger;
      expect(isBridgedSlackSdkLogger(socketLogger)).toBe(true);
      expect(socketLogger?.getLevel()).toBe(LogLevel.DEBUG);
    } finally {
      await harness.stop();
    }
  });

  it('emits debug SDK logs through Zhin transport when root logger is at default info threshold', async () => {
    const previousLevel = getLevel();
    setLevel(ZhinLogLevel.INFO, undefined, true);
    const lines: string[] = [];
    const transport = { write: (formatted: string) => { lines.push(formatted); } };
    addTransport(transport);
    try {
      const config = resolveSlackConfig({
        id: 'slack-zhin-debug',
        token: 'xoxb-test-token-1234',
        appToken: 'xapp-1-test-app-token-1234',
        logLevel: 'debug',
      });
      const endpoint = new SlackEndpoint({ id: 'slack:slack-zhin-debug' as never, config });
      const webLogger = (endpoint as unknown as { logger: { debug(msg: string): void } }).logger;
      webLogger.debug('slack web debug visible');

      const parsed = lines.map(line => parseLogLine(line));
      expect(parsed).toEqual(expect.arrayContaining([
        expect.objectContaining({ level: 'debug', category: 'slack:slack-zhin-debug', message: 'slack web debug visible' }),
      ]));
      expect(getAdapterLogger('slack', 'slack-zhin-debug').getLevel()).toBe(ZhinLogLevel.INFO);
    } finally {
      removeTransport(transport);
      setLevel(previousLevel, undefined, true);
    }
  });
});

describe('Slack logLevel config, schema, and console-spec', () => {
  it('defaults to warn and rejects invalid levels', () => {
    expect(resolveSlackConfig({ id: 'slack-1', token: 'xoxb-1', appToken: 'xapp-1' }).logLevel).toBe('warn');
    expect(resolveSlackConfig({ id: 'slack-1', token: 'xoxb-1', appToken: 'xapp-1', logLevel: 'info' }).logLevel).toBe('info');
    expect(() => resolveSlackConfig({ id: 'slack-1', token: 'xoxb-1', appToken: 'xapp-1', logLevel: 'trace' as never })).toThrow(/logLevel/u);
  });

  it('exposes logLevel options and i18n in console-spec, adapter, and schema.json', () => {
    const field = slackConsoleSpec.fields.find((item) => item.key === 'logLevel');
    expect(field).toBeDefined();
    expect(field?.labelI18n?.en).toBeTruthy();
    expect(field?.descriptionI18n?.en).toBeTruthy();
    expect(field?.options?.map((opt) => opt.value)).toEqual([...SLACK_SDK_LOG_LEVELS]);
    for (const option of field?.options ?? []) {
      expect(option.labelI18n?.en).toBeTruthy();
    }
    const adapter = new SlackAdapter({} as never);
    expect(adapter.configurationUpdateFields).toContain('logLevel');

    const require = createRequire(new URL('../../../../packages/im/runtime/package.json', import.meta.url));
    const Ajv2020 = require('ajv/dist/2020.js').default;
    const schema = JSON.parse(readFileSync(new URL('../schema.json', import.meta.url), 'utf8'));
    const validate = new Ajv2020({ strict: false }).compile(schema);
    expect(validate({ logLevel: 'error', endpoints: [{ id: 's1', token: 'xoxb-1', appToken: 'xapp-1', logLevel: 'debug' }] })).toBe(true);
    expect(validate({ endpoints: [{ id: 's1', token: 'xoxb-1', appToken: 'xapp-1', logLevel: 'invalid' }] })).toBe(false);
  });
});
