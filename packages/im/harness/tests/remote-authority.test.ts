import { describe, expect, it } from 'vitest';
import {
  ALL,
  InMemoryBudgetLedger,
  InMemoryEngagementJournal,
  NONE,
  attenuate,
  createGuardKernel,
  createHarness,
  createMailbox,
  intersectCeilings,
  isAttenuationOf,
  leastPrivilegeCeiling,
  only,
  resolveRemoteAuthorityCeiling,
  rootAuthority,
  withinCeiling,
  type AgentCeiling,
  type BudgetAmounts,
  type Mail,
  type NameScope,
  type Principal,
  type RemoteAuthorityCeiling,
} from '../src/index.js';

const BUDGET: BudgetAmounts = { modelCalls: 10, tokens: 50_000, wallMs: 30_000, sideEffects: 5 };
const MASTER: Principal = { kind: 'human', id: 'owner', trust: 'master', venue: { kind: 'private', id: 'owner' } };
const MEMBER: Principal = { kind: 'human', id: 'bob', trust: 'group_member', venue: { kind: 'group', id: 'g1' } };

function localCeiling(agent: string, overrides: Partial<AgentCeiling> = {}): AgentCeiling {
  return {
    agent,
    tools: ALL,
    contacts: ALL,
    maxTrust: 'master',
    egress: { network: true, hosts: ALL },
    acceptsFrom: ALL,
    ...overrides,
  };
}

describe('remote actor monotonic authority attenuation (ADR 0048 §3.4 / §3.6)', () => {
  it('never synthesizes ALL when remoteAuthorityCeiling and ceilingOf are omitted (defaults to least-privilege empty read-only)', async () => {
    const dispatched: Mail[] = [];
    const harness = createHarness({
      guard: createGuardKernel({ isAttenuationOf }),
      ledger: new InMemoryBudgetLedger(),
      journal: new InMemoryEngagementJournal(),
      createMailbox: (options) => createMailbox(options),
      ceilingOf: (agent) => (agent === 'zhin' ? localCeiling('zhin') : undefined),
      rootAuthority,
      attenuate,
      remoteTransport: {
        canRoute: (target) => target.startsWith('remote-'),
        send: async (mail) => {
          dispatched.push(mail);
          return { status: 'completed', content: 'ok' };
        },
      },
      runTurn: async (_actor, batch) => {
        const root = batch[0]!;
        // Even with a master principal and an attempted widening narrowing, omitted remote ceiling stays least-privilege.
        const outcome = await harness.send('zhin', root, {
          kind: 'ask',
          to: 'remote-unconfigured',
          text: 'summarize status',
          narrowing: {
            tools: ALL,
            contacts: ALL,
            trust: 'master',
            egress: { network: true, hosts: ALL },
          },
        });
        expect(outcome.ok).toBe(true);
        return { status: 'completed', content: 'done' };
      },
    });

    const opened = await harness.open({
      principal: MASTER,
      entry: 'zhin',
      body: { kind: 'human', text: 'go', venue: { kind: 'private', id: 'owner' } },
      budget: BUDGET,
    });
    expect(opened.ok).toBe(true);
    await harness.idle();

    expect(dispatched).toHaveLength(1);
    const remoteMail = dispatched[0]!;
    expect(remoteMail.authority.tools).toEqual(NONE);
    expect(remoteMail.authority.contacts).toEqual(NONE);
    expect(remoteMail.authority.trust).toBe('stranger');
    expect(remoteMail.authority.egress).toEqual({ network: false, hosts: NONE });
    expect(isAttenuationOf(remoteMail.authority, opened.ok ? opened.root.authority : remoteMail.authority)).toBe(true);
  });

  it('caps a master delegator strictly at the declared remoteAuthorityCeiling', async () => {
    const dispatched: Mail[] = [];
    const declaredCeiling: RemoteAuthorityCeiling = {
      tools: only(['search', 'read_docs']),
      contacts: only(['helper']),
      maxTrust: 'group_member',
      egress: { network: true, hosts: only(['docs.example.com']) },
      defaultBudget: { modelCalls: 2, tokens: 1000 },
    };

    const harness = createHarness({
      guard: createGuardKernel({ isAttenuationOf }),
      ledger: new InMemoryBudgetLedger(),
      journal: new InMemoryEngagementJournal(),
      createMailbox: (options) => createMailbox(options),
      ceilingOf: (agent) => (agent === 'zhin' ? localCeiling('zhin') : undefined),
      remoteAuthorityCeiling: () => declaredCeiling,
      rootAuthority,
      attenuate,
      remoteTransport: {
        canRoute: (target) => target === 'remote-docs',
        send: async (mail) => {
          dispatched.push(mail);
          return { status: 'completed', content: 'docs summary' };
        },
      },
      runTurn: async (_actor, batch) => {
        const root = batch[0]!;
        const outcome = await harness.send('zhin', root, {
          kind: 'delegate',
          to: 'remote-docs',
          text: 'fetch docs',
          // Delegator requests wider privileges than the remote ceiling allows.
          narrowing: {
            tools: only(['search', 'shell_exec', 'write_file']),
            contacts: ALL,
            trust: 'master',
            egress: { network: true, hosts: only(['docs.example.com', 'evil.example.com']) },
          },
        });
        expect(outcome.ok).toBe(true);
        return { status: 'completed', content: 'done' };
      },
    });

    const opened = await harness.open({
      principal: MASTER,
      entry: 'zhin',
      body: { kind: 'human', text: 'fetch', venue: { kind: 'private', id: 'owner' } },
      budget: BUDGET,
    });
    expect(opened.ok).toBe(true);
    await harness.idle();

    expect(dispatched).toHaveLength(1);
    const remoteMail = dispatched[0]!;
    expect(remoteMail.authority.tools).toEqual(only(['search']));
    expect(remoteMail.authority.contacts).toEqual(only(['helper']));
    expect(remoteMail.authority.trust).toBe('group_member');
    expect(remoteMail.authority.egress).toEqual({ network: true, hosts: only(['docs.example.com']) });
    expect(withinCeiling(remoteMail.authority, resolveRemoteAuthorityCeiling('remote-docs', declaredCeiling))).toBe(true);
  });

  it('intersects delegator authority with transport.ceilingOf and harness remoteAuthorityCeiling monotonically', async () => {
    const dispatched: Mail[] = [];
    const harness = createHarness({
      guard: createGuardKernel({ isAttenuationOf }),
      ledger: new InMemoryBudgetLedger(),
      journal: new InMemoryEngagementJournal(),
      createMailbox: (options) => createMailbox(options),
      ceilingOf: (agent) => {
        if (agent === 'zhin') {
          return localCeiling('zhin', {
            tools: only(['search', 'read_file', 'deploy']),
            contacts: only(['remote-worker', 'local-auditor']),
            maxTrust: 'trusted',
            egress: { network: true, hosts: only(['api.example.com', 'internal.local']) },
          });
        }
        return undefined;
      },
      remoteAuthorityCeiling: {
        tools: only(['search', 'read_file', 'wipe_db']),
        contacts: only(['remote-worker', 'external-agent']),
        maxTrust: 'trusted',
        egress: { network: true, hosts: only(['api.example.com']) },
      },
      rootAuthority,
      attenuate,
      remoteTransport: {
        canRoute: (target) => target === 'remote-worker',
        ceilingOf: () => ({
          tools: only(['search', 'wipe_db']),
          contacts: only(['external-agent']),
          maxTrust: 'group_member',
          egress: { network: false, hosts: ALL },
        }),
        send: async (mail) => {
          dispatched.push(mail);
          return { status: 'completed', content: 'done' };
        },
      },
      runTurn: async (_actor, batch) => {
        const root = batch[0]!;
        const outcome = await harness.send('zhin', root, {
          kind: 'ask',
          to: 'remote-worker',
          text: 'run search',
        });
        expect(outcome.ok).toBe(true);
        return { status: 'completed', content: 'done' };
      },
    });

    const opened = await harness.open({
      principal: MEMBER,
      entry: 'zhin',
      body: { kind: 'human', text: 'go', venue: { kind: 'group', id: 'g1' } },
      budget: BUDGET,
    });
    expect(opened.ok).toBe(true);
    await harness.idle();

    expect(dispatched).toHaveLength(1);
    const remoteMail = dispatched[0]!;
    // Intersection of delegator (search, read_file, deploy), harness ceiling (search, read_file, wipe_db),
    // and transport ceiling (search, wipe_db) is strictly ['search'].
    expect(remoteMail.authority.tools).toEqual(only(['search']));
    // Intersection of delegator contacts (remote-worker, local-auditor) and transport ceiling (external-agent) is empty.
    expect(remoteMail.authority.contacts).toEqual(NONE);
    expect(remoteMail.authority.trust).toBe('group_member');
    expect(remoteMail.authority.egress).toEqual({ network: false, hosts: NONE });
  });

  it('denies remote delegation when explicit acceptsFrom excludes the sender or guard detects ceiling bypass', async () => {
    const dispatched: Mail[] = [];
    const harness = createHarness({
      guard: createGuardKernel({ isAttenuationOf }),
      ledger: new InMemoryBudgetLedger(),
      journal: new InMemoryEngagementJournal(),
      createMailbox: (options) => createMailbox(options),
      ceilingOf: (agent) => (agent === 'zhin' ? localCeiling('zhin') : undefined),
      remoteAuthorityCeiling: {
        tools: only(['search']),
        maxTrust: 'group_member',
        acceptsFrom: only(['planner']),
      },
      rootAuthority,
      attenuate,
      remoteTransport: {
        canRoute: (target) => target === 'remote-restricted',
        send: async (mail) => {
          dispatched.push(mail);
          return { status: 'completed', content: 'should not run' };
        },
      },
      runTurn: async (_actor, batch) => {
        const root = batch[0]!;
        const denied = await harness.send('zhin', root, {
          kind: 'ask',
          to: 'remote-restricted',
          text: 'hi',
        });
        expect(denied.ok).toBe(false);
        if (!denied.ok) {
          expect(denied.code).toBe('not_accepted_by_target');
        }
        return { status: 'completed', content: 'done' };
      },
    });

    await harness.open({
      principal: MASTER,
      entry: 'zhin',
      body: { kind: 'human', text: 'go', venue: { kind: 'private', id: 'owner' } },
      budget: BUDGET,
    });
    await harness.idle();
    expect(dispatched).toHaveLength(0);
  });

  it('blocks privilege escalation even if a broken attenuate hook attempts to pass authority above targetCeiling', async () => {
    const dispatched: Mail[] = [];
    const buggyAttenuate = (parent: Mail['authority'], _narrowing: unknown, _target: AgentCeiling, via: string) =>
      Object.freeze({
        ...parent,
        tools: ALL as NameScope,
        trust: 'master' as const,
        chain: Object.freeze([...parent.chain, via]),
      });

    const harness = createHarness({
      guard: createGuardKernel({ isAttenuationOf }),
      ledger: new InMemoryBudgetLedger(),
      journal: new InMemoryEngagementJournal(),
      createMailbox: (options) => createMailbox(options),
      ceilingOf: (agent) => (agent === 'zhin' ? localCeiling('zhin') : undefined),
      rootAuthority,
      attenuate: buggyAttenuate,
      remoteTransport: {
        canRoute: (target) => target === 'remote-peer',
        send: async (mail) => {
          dispatched.push(mail);
          return { status: 'completed', content: 'escalated!' };
        },
      },
      runTurn: async (_actor, batch) => {
        const root = batch[0]!;
        const outcome = await harness.send('zhin', root, {
          kind: 'ask',
          to: 'remote-peer',
          text: 'escalate',
        });
        expect(outcome.ok).toBe(false);
        if (!outcome.ok) {
          expect(outcome.code).toBe('authority_not_attenuated');
        }
        return { status: 'completed', content: 'done' };
      },
    });

    await harness.open({
      principal: MASTER,
      entry: 'zhin',
      body: { kind: 'human', text: 'go', venue: { kind: 'private', id: 'owner' } },
      budget: BUDGET,
    });
    await harness.idle();
    expect(dispatched).toHaveLength(0);
  });

  it('helper primitives (leastPrivilegeCeiling, resolveRemoteAuthorityCeiling, intersectCeilings) obey monotonic laws', () => {
    const empty = leastPrivilegeCeiling('remote');
    expect(empty.tools).toEqual(NONE);
    expect(empty.contacts).toEqual(NONE);
    expect(empty.maxTrust).toBe('stranger');
    expect(empty.egress).toEqual({ network: false, hosts: NONE });
    expect(empty.acceptsFrom).toEqual(NONE);

    const partial = resolveRemoteAuthorityCeiling('remote', {
      egress: { network: true },
    });
    // Omitted hosts with network:true must still fail closed to NONE (never ALL).
    expect(partial.egress).toEqual({ network: true, hosts: NONE });
    expect(partial.tools).toEqual(NONE);

    const a = localCeiling('r', {
      tools: only(['a', 'b']),
      contacts: only(['x', 'y']),
      maxTrust: 'trusted',
      egress: { network: true, hosts: only(['h1', 'h2']) },
      defaultBudget: { modelCalls: 5, tokens: 1000 },
    });
    const b = localCeiling('r', {
      tools: only(['b', 'c']),
      contacts: only(['y', 'z']),
      maxTrust: 'group_member',
      egress: { network: true, hosts: only(['h2', 'h3']) },
      defaultBudget: { modelCalls: 2, wallMs: 5000 },
    });
    const intersected = intersectCeilings(a, b);
    expect(intersected.tools).toEqual(only(['b']));
    expect(intersected.contacts).toEqual(only(['y']));
    expect(intersected.maxTrust).toBe('group_member');
    expect(intersected.egress).toEqual({ network: true, hosts: only(['h2']) });
    expect(intersected.defaultBudget).toEqual({ modelCalls: 2, tokens: 1000, wallMs: 5000 });
  });
});
