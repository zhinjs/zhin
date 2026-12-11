import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { addTransport, getAdapterLogger, getLevel, LogLevel, parseLogLine, removeTransport, setLevel } from '@zhin.js/logger';
import {
  createIlinkLogger,
  DEFAULT_WEIXIN_ILINK_SDK_LOG_LEVEL,
  logger,
  redactIlinkLogText,
  runWithIlinkLogger,
  WEIXIN_ILINK_SDK_LOG_LEVELS,
} from '../src/ilink-logger.js';
import { resolveWeixinIlinkConfig } from '../src/protocol.js';
import { weixinIlinkConsoleSpec } from '../src/console-spec.js';
import { WeixinIlinkAdapter } from '../src/adapter.js';

function target() {
  return { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

describe('weixin-ilink logger bridge', () => {
  it('routes to target adapter logger instead of raw console.* and filters by logLevel', () => {
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const zhin = target();
      const warnLogger = createIlinkLogger({ accountId: 'wx-1', logLevel: 'warn', target: zhin });
      warnLogger.debug('ignored debug');
      warnLogger.info('ignored info');
      warnLogger.warn('poll timeout\nretrying');
      warnLogger.error('fatal transport error');
      expect(zhin.debug).not.toHaveBeenCalled();
      expect(zhin.info).not.toHaveBeenCalled();
      expect(zhin.warn).toHaveBeenCalledWith('poll timeout⏎retrying');
      expect(zhin.error).toHaveBeenCalledWith('fatal transport error');
      expect(consoleWarn).not.toHaveBeenCalled();
      expect(consoleError).not.toHaveBeenCalled();

      const offTarget = target();
      const offLogger = createIlinkLogger({ accountId: 'wx-1', logLevel: 'off', target: offTarget });
      offLogger.error('suppressed at off');
      offLogger.warn('suppressed at off');
      expect(offTarget.error).not.toHaveBeenCalled();
      expect(offTarget.warn).not.toHaveBeenCalled();

      const debugTarget = target();
      const debugLogger = createIlinkLogger({ accountId: 'wx-1', logLevel: 'debug', target: debugTarget });
      debugLogger.debug('debug visible');
      debugLogger.info('info visible');
      expect(debugTarget.debug).toHaveBeenCalledWith('debug visible');
      expect(debugTarget.info).toHaveBeenCalledWith('info visible');
    } finally {
      consoleWarn.mockRestore();
      consoleError.mockRestore();
    }
  });

  it('redacts botToken, JSON token fields, and Bearer headers', () => {
    const zhin = target();
    const scoped = createIlinkLogger({
      accountId: 'wx-1',
      logLevel: 'debug',
      target: zhin,
      secrets: ['synthetic-ilink-bot-token'],
    });
    scoped.debug('Bearer synthetic-ilink-bot-token payload={"context_token":"ctx-secret","bot_token":"bt-secret"}');
    const line = String(zhin.debug.mock.calls[0]![0]);
    expect(line).not.toContain('synthetic-ilink-bot-token');
    expect(line).not.toContain('ctx-secret');
    expect(line).not.toContain('bt-secret');
    expect(line).toContain('[redacted]');
    expect(redactIlinkLogText('Authorization: Bearer super-secret-value')).not.toContain('super-secret-value');
  });

  it('scopes module logger via runWithIlinkLogger across async boundaries', async () => {
    const leftTarget = target();
    const rightTarget = target();
    const left = createIlinkLogger({ accountId: 'left', logLevel: 'info', target: leftTarget });
    const right = createIlinkLogger({ accountId: 'right', logLevel: 'error', target: rightTarget });

    await Promise.all([
      runWithIlinkLogger(left, async () => {
        await Promise.resolve();
        logger.info('left info');
      }),
      runWithIlinkLogger(right, async () => {
        await Promise.resolve();
        logger.info('right suppressed info');
        logger.error('right error');
      }),
    ]);

    expect(leftTarget.info).toHaveBeenCalledWith('left info');
    expect(rightTarget.info).not.toHaveBeenCalled();
    expect(rightTarget.error).toHaveBeenCalledWith('right error');
  });

  it('emits debug SDK logs through Zhin transport when root logger is at default info threshold', () => {
    const previousLevel = getLevel();
    setLevel(LogLevel.INFO, undefined, true);
    const lines: string[] = [];
    const transport = { write: (formatted: string) => { lines.push(formatted); } };
    addTransport(transport);
    try {
      const scoped = createIlinkLogger({ accountId: 'wx-zhin-debug', logLevel: 'debug' });
      scoped.debug('ilink debug visible');

      const parsed = lines.map(line => parseLogLine(line));
      expect(parsed).toEqual([
        expect.objectContaining({ level: 'debug', category: 'weixin-ilink:wx-zhin-debug', message: 'ilink debug visible' }),
      ]);
      expect(getAdapterLogger('weixin-ilink', 'wx-zhin-debug').getLevel()).toBe(LogLevel.INFO);
    } finally {
      removeTransport(transport);
      setLevel(previousLevel, undefined, true);
    }
  });
});

describe('weixin-ilink logLevel config, schema, and console-spec', () => {
  it('defaults to warn and rejects invalid levels', () => {
    expect(DEFAULT_WEIXIN_ILINK_SDK_LOG_LEVEL).toBe('warn');
    expect(resolveWeixinIlinkConfig({ id: 'wx-1' }).logLevel).toBe('warn');
    expect(resolveWeixinIlinkConfig({ id: 'wx-1', logLevel: 'debug' }).logLevel).toBe('debug');
    expect(() => resolveWeixinIlinkConfig({ id: 'wx-1', logLevel: 'trace' as never })).toThrow(/logLevel/u);
  });

  it('exposes logLevel options and i18n in console-spec, adapter, and schema.json', () => {
    const field = weixinIlinkConsoleSpec.fields.find((item) => item.key === 'logLevel');
    expect(field).toBeDefined();
    expect(field?.labelI18n?.en).toBeTruthy();
    expect(field?.descriptionI18n?.en).toBeTruthy();
    expect(field?.options?.map((opt) => opt.value)).toEqual([...WEIXIN_ILINK_SDK_LOG_LEVELS]);
    for (const option of field?.options ?? []) {
      expect(option.labelI18n?.en).toBeTruthy();
    }
    const adapter = new WeixinIlinkAdapter();
    expect(adapter.configurationUpdateFields).toContain('logLevel');

    const require = createRequire(new URL('../../../../packages/im/runtime/package.json', import.meta.url));
    const Ajv2020 = require('ajv/dist/2020.js').default;
    const schema = JSON.parse(readFileSync(new URL('../schema.json', import.meta.url), 'utf8'));
    const validate = new Ajv2020({ strict: false }).compile(schema);
    expect(validate({ logLevel: 'info', endpoints: [{ id: 'wx-1', logLevel: 'debug' }] })).toBe(true);
    expect(validate({ endpoints: [{ id: 'wx-1', logLevel: 'trace' }] })).toBe(false);
  });
});
