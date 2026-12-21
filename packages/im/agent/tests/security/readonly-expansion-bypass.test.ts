import { describe, it, expect } from 'vitest';
import { checkExecPolicy, checkTurnExecPolicy } from '../../src/security/exec-policy.js';
import { classifyBashCommand, findBashWriteOrExecRisk } from '../../src/security/file-policy.js';
import { findEvaluatedExpansion, findUnsafeInputRedirect } from '../../src/security/shell-syntax.js';

/**
 * Commands with no literal `$(`, backtick or process substitution that bash 5.2 still makes run a
 * command or open a network connection. None of them may be classified read-only (exec policy step 3
 * runs read-only commands without approval).
 */
const BYPASSES: Array<[label: string, command: string]> = [
  ['${x:=...} then ${x@P} prompt expansion', "echo ${x:=$'\\x24(touch p)'} ${x@P}"],
  ['${x:=...} then ${!x} indirect subscript', "echo ${x:=$'a\\x5b\\x24(touch p)\\x5d'} ${!x}"],
  ['${HOME:$y} substring offset (arithmetic)', 'echo ${HOME:$y}'],
  ['substring offset in a read command', 'cat ${HOME:$y}/file'],
  ['${a[i]} subscript', 'cat ${a[i]}'],
  ['${x@P} alone', 'echo ${x@P}'],
  ['${!x} alone', 'cat ${!x}'],
  ['${x:-...} default', 'ls ${x:-/tmp}'],
  ['${x//a/b} replacement', 'echo ${x//a/b}'],
  ['${x} inside double quotes with a transform', 'grep "${x@P}" file'],
  ['$[...] arithmetic', 'echo $[1+1]'],
  ["$'...' ANSI-C quoting", "grep $'\\x24' file"],
  ['$"..." locale quoting', 'grep $"x" file'],
  ["input redirect from /dev/$'tcp'", "cat </dev/$'tcp'/127.0.0.1/80"],
  ['input redirect from "/dev/"tcp', 'cat <"/dev/"tcp/127.0.0.1/80'],
  ['input redirect from quoted /dev/udp', "cat < '/dev/udp/127.0.0.1/53'"],
  ['input redirect from escaped /dev/tcp', "cat <\\/dev\\/tcp/127.0.0.1/80"],
  ['input redirect from a /dev path in a pipe', 'grep x </dev/"tcp"/h/80 | wc -l'],
  ['input fd duplication from /dev/tcp', 'cat 3<"/dev/tcp/h/80" <&3'],
  ['input redirect from a variable', 'cat < $TARGET'],
];

/** Read-only commands that must stay read-only. */
const BENIGN: Array<[label: string, command: string]> = [
  ['plain variable', 'echo $HOME'],
  ['braced variable', 'ls ${HOME}/src'],
  ['length of a variable', 'echo ${#HOME}'],
  ['braced variable inside double quotes', 'grep "${USER}" file'],
  ['single-quoted ${...}', "grep '${x@P}' file"],
  ["single-quoted $'", "grep '$'\"'\"'' file"],
  ['escaped $', "grep \\${x@P} file"],
  ['literal $" inside double quotes', 'grep "cost$" file'],
  ['input redirect from a file', 'wc -l < file'],
  ['input redirect from /dev/null', 'cat < /dev/null'],
  ['/dev path as a plain operand', 'ls /dev/'],
];

describe('read-only classification — evaluated expansions and device redirects', () => {
  it.each(BYPASSES)('rejects %s: %s', (_label, command) => {
    expect(classifyBashCommand(command).isReadOnly).toBe(false);
    expect(findBashWriteOrExecRisk(command)).toBeDefined();
    expect(
      checkTurnExecPolicy(command, { security: 'allowlist', execPreset: 'readonly', approvalMode: 'auto' }).allowed,
    ).toBe(false);
  });

  it.each(BENIGN)('keeps %s read-only: %s', (_label, command) => {
    expect(classifyBashCommand(command).isReadOnly).toBe(true);
  });

  it('no longer lets exec policy run the bypasses without approval', () => {
    const config = {
      execSecurity: 'allowlist',
      execPreset: 'custom',
      execAllowlist: [],
      execAsk: true,
    } as unknown as Parameters<typeof checkExecPolicy>[0];
    for (const [, command] of BYPASSES) {
      expect(checkExecPolicy(config, command, 'trusted').allowed, command).toBe(false);
    }
    expect(checkExecPolicy(config, 'cat README.md', 'trusted').allowed).toBe(true);
  });
});

describe('shell-syntax expansion helpers', () => {
  it('accepts only ${NAME} and ${#NAME} outside single quotes', () => {
    expect(findEvaluatedExpansion('echo ${HOME} ${#HOME} $HOME')).toBeUndefined();
    expect(findEvaluatedExpansion('echo ${HOME:1}')).toBeDefined();
    expect(findEvaluatedExpansion('echo ${1}')).toBeDefined();
    expect(findEvaluatedExpansion("echo '${x@P}'")).toBeUndefined();
  });

  it('judges input redirect sources after quote removal', () => {
    expect(findUnsafeInputRedirect('file')).toBeUndefined();
    expect(findUnsafeInputRedirect('/dev/null')).toBeUndefined();
    expect(findUnsafeInputRedirect('"/dev/"tcp/h/80')).toBeDefined();
    expect(findUnsafeInputRedirect('dev/x')).toBeUndefined();
    expect(findUnsafeInputRedirect('//dev/tcp/h/80')).toBeDefined();
    expect(findUnsafeInputRedirect('$x')).toBeDefined();
  });
});
