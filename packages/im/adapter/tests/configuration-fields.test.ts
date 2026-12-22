import { readConfigurationPath, writeConfigurationPath } from '../src/configuration-fields.js';

describe('declared account configuration paths', () => {
  it('updates a nested field without replacing sibling connection settings', () => {
    const config = { smtp: { port: 465, auth: { user: 'bot', pass: 'old' } }, enabled: false };
    writeConfigurationPath(config, 'smtp.auth.pass', 'new');
    expect(config).toEqual({ smtp: { port: 465, auth: { user: 'bot', pass: 'new' } }, enabled: false });
    expect(readConfigurationPath(config, 'smtp.auth.pass')).toBe('new');
    expect(readConfigurationPath(config, 'smtp.missing')).toBeUndefined();
  });
  it('does not read prototype properties or write unsafe paths', () => {
    expect(readConfigurationPath({}, 'toString')).toBeUndefined();
    const config = {};
    for (const path of ['__proto__.polluted', 'smtp.constructor.prototype', 'smtp..port']) {
      expect(() => writeConfigurationPath(config, path, true)).toThrow();
    }
    expect(config).toEqual({}); expect(Reflect.get({}, 'polluted')).toBeUndefined();
  });
});

describe('configuration path writes cannot pollute prototypes', () => {
  const polluted = () => Reflect.get(Object.prototype, 'polluted');

  it('rejects dangerous segments anywhere in the path', () => {
    for (const path of ['__proto__', 'constructor', 'prototype', 'a.__proto__.polluted', 'a.constructor.prototype.polluted', 'a.prototype.b']) {
      const config: Record<string, unknown> = {};
      expect(() => writeConfigurationPath(config, path, { polluted: true })).toThrow();
      expect(config).toEqual({});
    }
    expect(polluted()).toBeUndefined();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('defines own properties even when the key is inherited or named like a prototype member', () => {
    const config: Record<string, unknown> = {};
    writeConfigurationPath(config, 'toString', 'own');
    expect(Object.hasOwn(config, 'toString')).toBe(true);
    expect(Object.getOwnPropertyDescriptor(config, 'toString')).toEqual({
      value: 'own', writable: true, enumerable: true, configurable: true,
    });
    // An inherited object must not be reused as the parent for nested writes.
    writeConfigurationPath(config, 'valueOf.nested', 1);
    expect(Object.hasOwn(config, 'valueOf')).toBe(true);
    expect(config.valueOf).toEqual({ nested: 1 });
    expect(Object.prototype.valueOf).not.toHaveProperty('nested');
  });

  it('keeps normal nested writes and overwrites working', () => {
    const config: Record<string, unknown> = { smtp: { auth: null }, list: [1] };
    writeConfigurationPath(config, 'smtp.auth.user', 'bot');
    writeConfigurationPath(config, 'list.name.deep', true);
    writeConfigurationPath(config, 'smtp.port', 465);
    writeConfigurationPath(config, 'smtp.port', 587);
    expect(config).toEqual({ smtp: { auth: { user: 'bot' }, port: 587 }, list: { name: { deep: true } } });
    expect(polluted()).toBeUndefined();
  });
});
