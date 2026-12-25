import { describe, expect, it, vi } from 'vitest';
import type { InstanceToGatewayMessage } from '@zhin.js/http/bridge';
import { createPluginQuarantine, undeclaredRequiredPlugins } from '../../src/instance/plugin-quarantine-reporter.js';

const plugin = { instanceKey: 'bad', packageName: 'zhin.js-bad', stage: 'setup', error: 'boom', at: 1 } as const;
const supported = { ZHIN_PLUGIN_QUARANTINE: '1' };

describe('createPluginQuarantine', () => {
  it('keeps the strict start without a gateway, for --once, and under a gateway that would not notice', () => {
    const channel = { send: () => undefined };
    const logError = () => undefined;
    expect(createPluginQuarantine({ channel: undefined, once: false, migrating: false, environment: supported, logError })).toBeUndefined();
    expect(createPluginQuarantine({ channel, once: true, migrating: false, environment: supported, logError })).toBeUndefined();
    expect(createPluginQuarantine({ channel, once: false, migrating: true, environment: supported, logError })).toBeUndefined();
    expect(createPluginQuarantine({ channel, once: false, migrating: false, environment: {}, logError })).toBeUndefined();
    expect(createPluginQuarantine({ channel, once: false, migrating: false, environment: supported, logError })).toBeDefined();
  });

  it('logs the error with its stack and reports the list to the gateway', () => {
    const send = vi.fn<(message: InstanceToGatewayMessage) => void>();
    const logs: string[] = [];
    const quarantine = createPluginQuarantine({ channel: { send }, once: false, migrating: false, environment: supported, logError: text => { logs.push(text); } })!;
    quarantine.onQuarantined!(plugin, new Error('boom'));
    expect(logs[0]).toContain('插件 bad（zhin.js-bad）启动失败，已在没有它的情况下启动：boom');
    expect(logs[0]).toContain('zhin disable bad');
    expect(logs[0]).toContain('plugin-quarantine-reporter.test.ts');
    quarantine.onChange!([{ ...plugin, error: 'connect postgres://bot:hunter2@db failed, token=abc123' }]);
    expect(send).toHaveBeenCalledWith({ type: 'quarantine', payload: { plugins: [{ ...plugin, error: 'connect postgres://***@db failed, token=***' }] } });
  });
});

it('finds required_plugins entries that name no instance', () => {
  expect(undeclaredRequiredPlugins({ plugins: { guard: 'g' }, required_plugins: ['guard', 'gaurd'] })).toEqual(['gaurd']);
  expect(undeclaredRequiredPlugins({})).toEqual([]);
});
