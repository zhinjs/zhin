import {
  hasSensitiveExecCommand,
  isSensitiveExecSubcommand,
  registerSensitiveExecCommand,
} from '../../src/security/sensitive-exec-commands.js';

const command = 'deploycli';
const push = { command, sensitive: [/^deploycli\s+push\b/u] };
const pushAndDrop = { command, sensitive: [/^deploycli\s+(?:push|drop)\b/u] };
const disposers: Array<() => void> = [];
const register = (rule: Parameters<typeof registerSensitiveExecCommand>[0]) => {
  const dispose = registerSensitiveExecCommand(rule);
  disposers.push(dispose);
  return dispose;
};

afterEach(() => { for (const dispose of disposers.splice(0)) dispose(); });

describe('sensitive exec command registry', () => {
  it('keeps the running registration when a newer one is disposed (reload rolled back)', () => {
    register(push);
    const disposeCandidate = register(push);
    disposeCandidate();
    expect(hasSensitiveExecCommand(command)).toBe(true);
    expect(isSensitiveExecSubcommand(command, 'deploycli push prod')).toBe(true);
  });

  it('keeps the newer registration when the older one is disposed (reload committed)', () => {
    const disposePrevious = register(push);
    register(pushAndDrop);
    disposePrevious();
    expect(isSensitiveExecSubcommand(command, 'deploycli drop db')).toBe(true);
  });

  it('applies every live registration, whichever came last', () => {
    register(pushAndDrop);
    register(push);
    expect(isSensitiveExecSubcommand(command, 'deploycli drop db')).toBe(true);
    expect(isSensitiveExecSubcommand(command, 'deploycli status')).toBe(false);
  });

  it('removes only its own registration, even when disposed twice', () => {
    const disposeFirst = register(push);
    const disposeSecond = register(push);
    disposeFirst();
    disposeFirst();
    expect(hasSensitiveExecCommand(command)).toBe(true);
    disposeSecond();
    expect(hasSensitiveExecCommand(command)).toBe(false);
    register(push);
    disposeFirst();
    disposeSecond();
    expect(hasSensitiveExecCommand(command)).toBe(true);
  });
});
