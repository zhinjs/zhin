import { hasSensitiveExecCommand, isSensitiveExecSubcommand } from '@zhin.js/agent/security';
import plugin from '../plugin.js';
import { registerIcqqExecRule } from '../src/exec-rule-registration.js';

function moduleNotFound(message: string): Error {
  return Object.assign(new Error(message), { code: 'ERR_MODULE_NOT_FOUND' });
}

describe('icqq exec rule registration', () => {
  it('has registered the sensitive command rule once plugin setup resolves, and removes it on dispose', async () => {
    const provide = vi.fn();
    const setup = plugin.setup as unknown as (context: unknown) => Promise<() => void>;
    const dispose = await setup({ config: { get: () => ({}) }, resources: { provide } });
    try {
      expect(provide).toHaveBeenCalledOnce();
      expect(isSensitiveExecSubcommand('icqq', 'icqq group kick 1 2')).toBe(true);
      expect(isSensitiveExecSubcommand('icqq', 'icqq friend list')).toBe(false);
    } finally {
      dispose();
    }
    expect(hasSensitiveExecCommand('icqq')).toBe(false);
  });

  it('skips registration when @zhin.js/agent is not installed', async () => {
    const dispose = await registerIcqqExecRule(() => Promise.reject(moduleNotFound(
      "Cannot find package '@zhin.js/agent' imported from /app/node_modules/@zhin.js/adapter-icqq/lib/exec-rule-registration.js",
    )));
    expect(() => dispose()).not.toThrow();
    expect(hasSensitiveExecCommand('icqq')).toBe(false);
  });

  it.each([
    ['a dependency of the Agent is missing', moduleNotFound(
      "Cannot find package 'ajv' imported from /app/node_modules/@zhin.js/agent/lib/index.js")],
    ['the installed Agent has no build output', moduleNotFound(
      "Cannot find module '/app/node_modules/@zhin.js/agent/lib/index.js' imported from /app/plugin.js")],
    ['the Agent throws while loading', new Error("Cannot find package '@zhin.js/agent'")],
  ])('does not run without the rule when %s', async (_case, error) => {
    await expect(registerIcqqExecRule(() => Promise.reject(error))).rejects.toBe(error);
  });
});
