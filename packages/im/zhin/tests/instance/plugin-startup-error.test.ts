import { describe, expect, it } from 'vitest';
import type { PluginId } from '@zhin.js/kernel';
import { PluginStartupError, pluginStartupStack } from '../../src/instance/plugin-startup-error.js';

const owner = (value: string) => value as PluginId;

describe('PluginStartupError', () => {
  it('names the plugin, its package and the way to disable it', () => {
    const error = new PluginStartupError({ owner: owner('root/badplug'), stage: 'setup', packageName: 'zhin.js-badplug' }, new Error('boom'));
    expect(error.message).toBe([
      '插件 badplug（zhin.js-badplug）启动失败：boom',
      '可以先停用它再启动：zhin disable badplug（修好后 zhin enable badplug）',
    ].join('\n'));
    expect(pluginStartupStack(error)).toContain('plugin-startup-error.test.ts');
  });

  it('does not suggest disabling the project itself', () => {
    const error = new PluginStartupError({ owner: owner('root'), stage: 'load' }, new Error('boom'));
    expect(error.message).toBe('项目自身的插件加载失败：boom');
  });

  it('prints stacks, not the properties of the error', () => {
    const cause = Object.assign(new Error('inner'), { config: { headers: { authorization: 'Bearer s3cret' } } });
    const error = new PluginStartupError({ owner: owner('root/a'), stage: 'setup' }, new Error('outer', { cause }));
    expect(pluginStartupStack(error)).toMatch(/Error: outer[\s\S]+Caused by: Error: inner/u);
    expect(pluginStartupStack(error)).not.toContain('s3cret');
  });

  it('prints no stack for errors that already say what to fix', () => {
    const error = new PluginStartupError({ owner: owner('root/a'), stage: 'resolve' }, new Error('not installed'));
    expect(pluginStartupStack(error)).toBeUndefined();
  });
});
