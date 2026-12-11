/**
 * #1250: the ICQQ SDK wrote every chat message in full into the log (`recv from: …` at info),
 * multi-line texts became several log lines without a timestamp (forgeable), with log4js colours
 * even off a terminal. The bridge routes the SDK through the Zhin logger.
 */
import { describe, expect, it, vi } from 'vitest';
import { addTransport, getAdapterLogger, getLevel, LogLevel, parseLogLine, removeTransport, setLevel } from '@zhin.js/logger';
import { bridgeIcqqSdkLogger, DEFAULT_ICQQ_SDK_LOG_LEVEL, ICQQ_SDK_LOG_LEVELS } from '../src/sdk-logger.js';
import { resolveIcqqConfig } from '../src/protocol.js';
import { icqqConsoleSpec } from '../src/console-spec.js';
import { IcqqAdapter } from '../src/adapter.js';

function target() {
  return { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

describe('ICQQ SDK logger bridge', () => {
  it('drops the per-message lines at the default level warn', () => {
    const zhin = target();
    const sdk = bridgeIcqqSdkLogger(zhin);
    expect(DEFAULT_ICQQ_SDK_LOG_LEVEL).toBe('warn');
    sdk.info('recv from: [Group: 测试群(123), Member: 张三(456)] 第一行\n第二行');
    sdk.info('succeed to send: [Group(123)] hi');
    sdk.info('Welcome, bot!');
    expect(zhin.debug).not.toHaveBeenCalled();
    expect(zhin.info).not.toHaveBeenCalled();
    sdk.warn('heartbeat timeout');
    sdk.error(new Error('boom'));
    sdk.mark('Package Version: icqq@1.12.3');
    expect(zhin.warn).toHaveBeenCalledWith('heartbeat timeout');
    expect(zhin.error).toHaveBeenCalledWith(expect.stringContaining('Error: boom'));
    expect(zhin.info).toHaveBeenCalledWith('Package Version: icqq@1.12.3');
  });

  it('logs message dumps at debug only, escaped onto one line and capped', () => {
    const zhin = target();
    const sdk = bridgeIcqqSdkLogger(zhin, 'debug');
    sdk.info('recv from: [Group: g(1), Member: m(2)] hi\n[10:00:00.000][ERROR] [gateway] forged\r\nbye');
    expect(zhin.info).not.toHaveBeenCalled();
    expect(zhin.debug).toHaveBeenCalledTimes(1);
    const line = String(zhin.debug.mock.calls[0]![0]);
    expect(line).not.toMatch(/[\r\n]/u);
    expect(line).toContain('hi⏎[10:00:00.000][ERROR] [gateway] forged⏎bye');
    sdk.info(`recv from: [Private: 1(friend)] ${'x'.repeat(5000)}`);
    expect(String(zhin.debug.mock.calls[1]![0]).length).toBeLessThan(400);
  });

  it('escapes ANSI escapes and keeps other SDK lines on one line', () => {
    const zhin = target();
    const sdk = bridgeIcqqSdkLogger(zhin, 'info');
    sdk.info('\u001b[32mcolored\u001b[0m', { a: 1 });
    expect(zhin.info).toHaveBeenCalledWith('\\u001b[32mcolored\\u001b[0m { a: 1 }');
    sdk.error(new Error('multi\nline'));
    expect(String(zhin.error.mock.calls[0]![0])).not.toMatch(/\n/u);
  });

  it('still redacts verification links and phone numbers', () => {
    const zhin = target();
    const sdk = bridgeIcqqSdkLogger(zhin);
    sdk.mark('请访问：https://ssl.captcha.qq.com/x?sid=LEAK 密保手机号：138****0000');
    expect(zhin.info).toHaveBeenCalledWith('请访问：https://ssl.captcha.qq.com/x?… 密保手机号：***');
  });

  it('honours level changes made by the SDK and off', () => {
    const zhin = target();
    const sdk = bridgeIcqqSdkLogger(zhin, 'off');
    sdk.fatal('nothing');
    expect(zhin.error).not.toHaveBeenCalled();
    sdk.level = 'info';
    sdk.info('now visible');
    expect(zhin.info).toHaveBeenCalledWith('now visible');
    sdk.level = 'nonsense';
    expect(sdk.level).toBe('info');
  });

  it('emits debug and trace SDK logs through Zhin transport when root logger is at default info threshold', () => {
    const previousLevel = getLevel();
    setLevel(LogLevel.INFO, undefined, true);
    const lines: string[] = [];
    const transport = { write: (formatted: string) => { lines.push(formatted); } };
    addTransport(transport);
    try {
      const adapterLogger = getAdapterLogger('icqq', '10001-zhin-trace');
      const sdk = bridgeIcqqSdkLogger(adapterLogger, 'trace');
      sdk.trace('icqq trace visible');
      sdk.info('recv from: [Group: g(1), Member: m(2)] hello');

      const parsed = lines.map(line => parseLogLine(line));
      expect(parsed).toEqual([
        expect.objectContaining({ level: 'debug', category: 'icqq:10001-zhin-trace', message: 'icqq trace visible' }),
        expect.objectContaining({ level: 'debug', category: 'icqq:10001-zhin-trace', message: 'recv from: [Group: g(1), Member: m(2)] hello' }),
      ]);
      expect(adapterLogger.getLevel()).toBe(LogLevel.INFO);
    } finally {
      removeTransport(transport);
      setLevel(previousLevel, undefined, true);
    }
  });
});

describe('logLevel configuration', () => {
  it('defaults to warn and rejects unknown levels', () => {
    expect(resolveIcqqConfig({ id: '10001' }).logLevel).toBe('warn');
    expect(resolveIcqqConfig({ id: '10001', logLevel: 'debug' }).logLevel).toBe('debug');
    expect(() => resolveIcqqConfig({ id: '10001', logLevel: 'verbose' as never })).toThrow(/logLevel/u);
  });

  it('exposes logLevel in console-spec with ICQQ_SDK_LOG_LEVELS options and i18n, and marks it updatable', () => {
    const field = icqqConsoleSpec.fields.find((item) => item.key === 'logLevel');
    expect(field).toBeDefined();
    expect(field?.labelI18n?.en).toBeTruthy();
    expect(field?.descriptionI18n?.en).toBeTruthy();
    expect(field?.options?.map((opt) => opt.value)).toEqual([...ICQQ_SDK_LOG_LEVELS]);
    for (const option of field?.options ?? []) {
      expect(option.labelI18n?.en).toBeTruthy();
    }
    const adapter = new IcqqAdapter({} as never);
    expect(adapter.configurationUpdateFields).toContain('logLevel');
  });
});
