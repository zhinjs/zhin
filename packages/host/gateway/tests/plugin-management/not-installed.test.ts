import { uninstallPresence } from '../../src/plugin-management/not-installed.js';

describe('uninstallPresence: the one "is installed" rule for zhin uninstall (#1250 b125)', () => {
  const dependencies = new Set(['@zhin.js/adapter-icqq', 'zod']);

  it('counts a declared instance, a dependency (as written or resolved) and a config section', () => {
    expect(uninstallPresence('daily', { packageName: '@acme/plugin-daily', declared: true }, dependencies)).toBe('declared');
    expect(uninstallPresence('zod', { declared: false }, dependencies)).toBe('dependency');
    // An instanceKey whose resolved package is a dependency.
    expect(uninstallPresence('icqq', { packageName: '@zhin.js/adapter-icqq', declared: false }, dependencies)).toBe('dependency');
    expect(uninstallPresence('leftover', { packageName: 'leftover', declared: false, hasConfig: true }, dependencies)).toBe('config');
  });

  it('does not count a package that merely resolves from node_modules', () => {
    // `installed` is deliberately not part of the state the rule reads.
    const hoisted = { packageName: 'lodash', declared: false, hasConfig: false, installed: true };
    expect(uninstallPresence('lodash', hoisted, dependencies)).toBeUndefined();
  });
});
