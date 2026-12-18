import { describe, expect, it } from 'vitest';
import { runTurnToolPolicies } from '../../src/security/policy-facade.js';
import type { TurnContext } from '../../src/turn/turn-context.js';

function makeTurnContext(
  filesystemAccess: 'read-only' | 'read-write' = 'read-write',
  roles: string[] = ['owner'],
): TurnContext {
  return {
    identity: { turnId: 't1', sessionKey: 's1', operationId: 'op1', agentId: 'a1' },
    origin: { kind: 'im', platform: 'qq' },
    principal: { subjectId: 'user-1', roles },
    policy: {
      shell: { security: 'allowlist', allowlist: ['ls'], approvalMode: 'auto' },
      filesystem: {
        access: filesystemAccess,
        workspaceRoot: process.cwd(),
        workingDirectory: process.cwd(),
      },
    },
    signal: new AbortController().signal,
    ports: {},
  } as unknown as TurnContext;
}

describe('runTurnToolPolicies Bash hard-deny precedence', () => {
  it('hard-denies env-dump commands instead of returning exec-policy approval_required', async () => {
    const decision = await runTurnToolPolicies({
      turn: makeTurnContext(),
      tool: { name: 'bash', description: 'bash', execute: async () => '' },
      input: { command: 'printenv' },
    });
    expect(decision.status).toBe('denied');
    if (decision.status === 'denied') {
      expect(decision.policy).toBe('bash-command-safety');
    }
  });

  it('hard-denies sensitive file reads instead of returning exec-policy approval_required', async () => {
    const decision = await runTurnToolPolicies({
      turn: makeTurnContext('read-write', ['owner']),
      tool: { name: 'bash', description: 'bash', execute: async () => '' },
      input: { command: 'strings .env' },
    });
    // Sensitive-read policy (not exec-policy) must fire first.
    expect(decision.policy).toBe('bash-sensitive-read');
  });

  it('hard-denies writes in read-only workspace instead of returning exec-policy approval_required', async () => {
    const decision = await runTurnToolPolicies({
      turn: makeTurnContext('read-only'),
      tool: { name: 'bash', description: 'bash', execute: async () => '' },
      input: { command: 'tee out.txt' },
    });
    expect(decision.status).toBe('denied');
    if (decision.status === 'denied') {
      expect(decision.policy).toBe('workspace-access');
    }
  });

  it('hard-denies shell.security=deny even when bash-sensitive-read would otherwise ask owner approval', async () => {
    const turn = {
      ...makeTurnContext('read-write', ['owner']),
      policy: {
        shell: { security: 'deny', allowlist: [], approvalMode: 'ask' },
        filesystem: {
          access: 'read-write',
          workspaceRoot: process.cwd(),
          workingDirectory: process.cwd(),
        },
      },
    } as unknown as TurnContext;
    const decision = await runTurnToolPolicies({
      turn,
      tool: { name: 'bash', description: 'bash', execute: async () => '' },
      input: { command: 'strings .env' },
    });
    expect(decision.status).toBe('denied');
    if (decision.status === 'denied') {
      expect(decision.policy).toBe('exec-policy');
    }
  });
});
