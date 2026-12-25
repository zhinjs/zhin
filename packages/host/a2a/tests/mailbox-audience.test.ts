import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { ALL, only, type BudgetAmounts, type Mail } from '@zhin.js/harness';
import {
  A2AMailboxNonceCache,
  A2AMailboxTransport,
  signMailboxEnvelope,
  verifyMailboxEnvelope,
} from '../src/index.js';

const NOW = 1_700_000_000_000;
const SECRET = 'shared-secret';
const PEER_URL = 'http://peer.test/a2a/mailbox';
const NOT_ADDRESSED = 'A2A Mailbox envelope is not addressed to this receiver';
const budget: BudgetAmounts = { modelCalls: 5, tokens: 10_000, wallMs: 30_000, sideEffects: 0 };
const mail: Mail = {
  id: 'mail-1',
  kind: 'delegate',
  engagementId: 'eng-1',
  from: { kind: 'actor', actor: 'zhin' },
  to: 'coder',
  authority: {
    principal: { kind: 'human', id: 'alice', trust: 'trusted' },
    trust: 'group_member',
    tools: only(['read_file']),
    contacts: ALL,
    egress: { network: false, hosts: only([]) },
    approvers: ['alice'],
    chain: ['zhin'],
  },
  grantId: 'grant-1',
  body: { kind: 'delegate', brief: 'Audit the config schema' },
  createdAt: NOW,
};

function receiver(options: { secret?: string; nonceCache?: A2AMailboxNonceCache; warn?: (message: string) => void } = {}) {
  const onReceive = vi.fn(async (_mail: Mail) => ({ status: 'completed' as const, content: 'done' }));
  return { transport: new A2AMailboxTransport({ secret: SECRET, now: () => NOW, onReceive, ...options }), onReceive };
}

/** A sender whose n-th request is delivered to `route(n)`; `sent` keeps the raw envelopes. */
function sender(route: (index: number) => A2AMailboxTransport) {
  const sent: string[] = [];
  const statuses: number[] = [];
  const transport = new A2AMailboxTransport({
    secret: SECRET,
    now: () => NOW,
    peers: [{ actor: 'coder', url: PEER_URL }],
    fetchImpl: (async (_url: unknown, init?: RequestInit) => {
      const body = String(init?.body);
      sent.push(body);
      const result = await route(sent.length - 1).receiveEnvelope(JSON.parse(body));
      statuses.push(result.httpStatus);
      return Response.json(result.body, { status: result.httpStatus });
    }) as typeof fetch,
  });
  return { transport, sent, statuses };
}

describe('A2A Mailbox envelopes name their receiver', () => {
  it('learns the receiver on first contact, then delivers directly', async () => {
    const { transport, onReceive } = receiver();
    const { transport: from, statuses } = sender(() => transport);
    expect(await from.send(mail, budget)).toMatchObject({ status: 'completed', content: 'done' });
    expect(await from.send(mail, budget)).toMatchObject({ status: 'completed' });
    expect(statuses).toEqual([409, 200, 200]);
    // The handler sees the Mail as it was sent, without the transport's field.
    expect(onReceive.mock.calls.map(([received]) => received)).toEqual([mail, mail]);
  });

  it('refuses an envelope meant for another receiver, whatever stage it was sent at', async () => {
    const intended = receiver();
    const other = receiver();
    const { transport: from, sent } = sender(() => intended.transport);
    await from.send(mail, budget);
    expect(sent).toHaveLength(2);
    for (const body of sent) {
      expect(await other.transport.receiveEnvelope(JSON.parse(body))).toMatchObject({
        httpStatus: 409,
        body: { error: NOT_ADDRESSED },
      });
      const { a2aAudience: _removed, ...bare } = JSON.parse(body).mail;
      expect(await other.transport.receiveEnvelope({ ...JSON.parse(body), mail: bare })).toMatchObject({ httpStatus: 401 });
    }
    expect(other.onReceive).not.toHaveBeenCalled();
    expect(intended.onReceive).toHaveBeenCalledOnce();
  });

  it('recovers when the receiver restarts', async () => {
    const before = receiver();
    const after = receiver();
    const { transport: from, statuses } = sender((index) => (index < 2 ? before : after).transport);
    await from.send(mail, budget);
    expect(await from.send(mail, budget)).toMatchObject({ status: 'completed' });
    expect(statuses).toEqual([409, 200, 409, 200]);
    expect(after.onReceive).toHaveBeenCalledOnce();
  });

  it('settles behind a load balancer that alternates between receivers', async () => {
    const replicas = [receiver(), receiver(), receiver()];
    const { transport: from, statuses } = sender((index) => replicas[index % 3]!.transport);
    for (let count = 0; count < 4; count += 1) {
      expect(await from.send(mail, budget)).toMatchObject({ status: 'completed' });
    }
    expect(statuses).toEqual([409, 409, 409, 200, 200, 200, 200]);
  });

  it('keeps the nonce across retries, so that one receiver cannot run a Mail twice', async () => {
    const { transport: to, onReceive } = receiver();
    const { transport: from, sent } = sender(() => to);
    await from.send(mail, budget);
    expect(new Set(sent.map((body) => JSON.parse(body).nonce)).size).toBe(1);
    expect(await to.receiveEnvelope(JSON.parse(sent[1]!))).toMatchObject({ httpStatus: 401 });
    expect(onReceive).toHaveBeenCalledOnce();
    await from.send(mail, budget);
    expect(JSON.parse(sent[2]!).nonce).not.toBe(JSON.parse(sent[1]!).nonce);
  });

  it('gives up when every request reaches an unknown receiver', async () => {
    const { transport: from, statuses } = sender(() => receiver().transport);
    expect(await from.send(mail, budget)).toEqual({ status: 'rejected', content: NOT_ADDRESSED });
    expect(statuses).toHaveLength(33);
  });

  it('shares one id between the generations that share a nonce cache', async () => {
    const nonceCache = new A2AMailboxNonceCache();
    const generations = [receiver({ nonceCache }), receiver({ nonceCache })];
    const { transport: from, statuses } = sender((index) => generations[index % 2]!.transport);
    expect(await from.send(mail, budget)).toMatchObject({ status: 'completed' });
    expect(await from.send(mail, budget)).toMatchObject({ status: 'completed' });
    expect(statuses).toEqual([409, 200, 200]);
  });

  it.each([
    ['unsigned', () => ({ audience: 'x' })],
    ['signed for another envelope', async () => {
      const { body } = await receiver().transport.receiveEnvelope(envelope({ mail: { ...mail, a2aAudience: [] } }));
      return body;
    }],
  ])('ignores a receiver id that is %s', async (_label, answer) => {
    const fetchImpl = vi.fn(async () => Response.json({ error: 'conflict', ...await answer() }, { status: 409 }));
    const from = new A2AMailboxTransport({
      secret: SECRET, peers: [{ actor: 'coder', url: PEER_URL }], fetchImpl: fetchImpl as typeof fetch,
    });
    expect(await from.send(mail, budget)).toMatchObject({ status: 'rejected' });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
});

/** What a sender builds; without `a2aAudience` in the Mail, what older versions build. */
function envelope(overrides: { mail?: Mail; nonce?: string } = {}) {
  const unsigned = { mail, grantedBudget: budget, timestamp: NOW, nonce: randomUUID(), ...overrides };
  return { ...unsigned, signature: signMailboxEnvelope(unsigned, SECRET) };
}

describe('A2A Mailbox envelopes between versions', () => {
  it('still accepts envelopes of older senders and warns once', async () => {
    const warn = vi.fn();
    const { transport, onReceive } = receiver({ warn });
    expect(await transport.receiveEnvelope(envelope())).toMatchObject({ httpStatus: 200 });
    expect(await transport.receiveEnvelope(envelope())).toMatchObject({ httpStatus: 200 });
    expect(onReceive).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]![0]).not.toContain(SECRET);
  });

  it('sends envelopes whose signature covers exactly what older receivers sign', async () => {
    const { transport: from, sent } = sender(() => receiver().transport);
    await from.send(mail, budget);
    for (const body of sent) {
      const { signature, ...unsigned } = JSON.parse(body);
      expect(Object.keys(unsigned).sort()).toEqual(['grantedBudget', 'mail', 'nonce', 'timestamp']);
      expect(signature).toBe(signMailboxEnvelope(unsigned, SECRET));
    }
  });

  it.each([['a string', 'id-1'], ['null', null], ['an object', { 0: 'id-1' }]])(
    'refuses a receiver list that is %s',
    (_label, a2aAudience) => {
      const signed = envelope({ mail: { ...mail, a2aAudience } as Mail });
      expect(verifyMailboxEnvelope(signed, SECRET, { now: NOW, audience: 'id-1' })).toMatchObject({ ok: false, status: 409 });
    },
  );

  it('checks the signature before the receiver and leaves the nonce unused', () => {
    const seenNonces = new A2AMailboxNonceCache();
    const signed = envelope({ mail: { ...mail, a2aAudience: ['other'] } as Mail });
    expect(verifyMailboxEnvelope(signed, 'wrong', { now: NOW, seenNonces })).toMatchObject({ ok: false, status: 401 });
    expect(verifyMailboxEnvelope(signed, SECRET, { now: NOW, seenNonces, audience: 'id-1' }))
      .toMatchObject({ ok: false, status: 409 });
    expect(seenNonces.size).toBe(0);
    // Callers that do not pass their id keep the behaviour of earlier versions.
    expect(verifyMailboxEnvelope(signed, SECRET, { now: NOW, seenNonces })).toEqual({ ok: true, mail, grantedBudget: budget });
  });
});
