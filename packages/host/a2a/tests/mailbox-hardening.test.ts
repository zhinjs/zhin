import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHttpHost } from '@zhin.js/http/node';
import { ALL, only, type BudgetAmounts, type Mail } from '@zhin.js/harness';
import {
  A2AMailboxNonceCache,
  A2AMailboxTransport,
  installRuntimeA2aMailbox,
  signMailboxEnvelope,
  verifyMailboxEnvelope,
  type A2AMailboxUnsignedPayload,
  type InstallRuntimeA2aMailboxOptions,
} from '../src/index.js';

const NOW = 1_700_000_000_000;
const SKEW_MS = 5 * 60 * 1000;
const SECRET = 'shared-secret';
const budget: BudgetAmounts = { modelCalls: 5, tokens: 10_000, wallMs: 30_000, sideEffects: 0 };
const mail: Mail = {
  id: 'mail-1',
  kind: 'delegate',
  engagementId: 'eng-1',
  causationId: 'mail-root',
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

function signed(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const unsigned = { mail, grantedBudget: budget, timestamp: NOW, nonce: 'nonce-1', ...overrides };
  return { ...unsigned, signature: signMailboxEnvelope(unsigned as unknown as A2AMailboxUnsignedPayload, SECRET) };
}

function nested(depth: number): unknown {
  let value: unknown = 1;
  for (let level = 0; level < depth; level += 1) value = [value];
  return value;
}

let directory: string;
const hosts: Array<ReturnType<typeof createHttpHost>> = [];

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'zhin-a2a-mailbox-'));
});

afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.close()));
  rmSync(directory, { recursive: true, force: true });
});

async function startMailbox(options: Partial<InstallRuntimeA2aMailboxOptions> = {}) {
  const http = createHttpHost({ host: '127.0.0.1', port: 0 });
  hosts.push(http);
  const onReceive = vi.fn(async () => ({ status: 'completed' as const, content: 'done' }));
  installRuntimeA2aMailbox({ http, config: { secret: SECRET }, now: () => NOW, onReceive, ...options });
  const { port } = await http.listen();
  const url = `http://127.0.0.1:${port}/a2a/mailbox`;
  const post = async (envelope: unknown, bearer: string, body = JSON.stringify(envelope)) => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${bearer}` },
      body,
    });
    return { status: response.status, body: await response.json() as { error?: string } };
  };
  return { onReceive, post, url };
}

describe('A2AMailboxNonceCache', () => {
  it('remembers a nonce for as long as its envelope stays acceptable, then makes room', () => {
    const cache = new A2AMailboxNonceCache({ capacity: 2 });
    expect(cache.claim('a', NOW + 10, NOW)).toBe('accepted');
    expect(cache.claim('b', NOW + 20, NOW)).toBe('accepted');
    // Full: a new nonce is refused and nothing is forgotten.
    expect(cache.claim('c', NOW + 30, NOW + 10)).toBe('full');
    expect(cache.claim('a', NOW + 10, NOW + 10)).toBe('replayed');
    // Only the expired one goes.
    expect(cache.claim('c', NOW + 30, NOW + 11)).toBe('accepted');
    expect(cache.claim('b', NOW + 20, NOW + 11)).toBe('replayed');
  });

  it('drops expired nonces without waiting to be full', () => {
    const cache = new A2AMailboxNonceCache();
    for (let index = 0; index < 50; index += 1) cache.claim(`old-${index}`, NOW, NOW);
    cache.claim('new', NOW + 120_000, NOW + 60_000);
    expect(cache.size).toBe(1);
  });

  it('restores unexpired nonces from its file and skips damaged records', () => {
    const file = join(directory, 'state', 'nonces');
    const first = new A2AMailboxNonceCache({ file });
    first.claim('short', NOW + 10, NOW);
    first.claim('long', NOW + 1_000, NOW);
    writeFileSync(file, `${readFileSync(file, 'utf8')}garbage\n17000`);

    const second = new A2AMailboxNonceCache({ file });
    expect(second.claim('long', NOW + 1_000, NOW + 500)).toBe('replayed');
    expect(second.size).toBe(1);
    second.claim('next', NOW + 1_000, NOW + 500);

    const third = new A2AMailboxNonceCache({ file });
    expect(third.claim('next', NOW + 1_000, NOW + 500)).toBe('replayed');
    expect(third.claim('long', NOW + 1_000, NOW + 500)).toBe('replayed');
    third.claim('last', NOW + 1_000, NOW + 500);
    expect(readFileSync(file, 'utf8')).not.toContain('garbage');
  });

  it('rewrites the file instead of letting it grow for ever', () => {
    const file = join(directory, 'nonces');
    const cache = new A2AMailboxNonceCache({ file });
    for (let index = 0; index < 5_000; index += 1) cache.claim(`n-${index}`, NOW + index * 1_000, NOW + index * 1_000);
    expect(readFileSync(file, 'utf8').split('\n').length).toBeLessThan(1_200);
    expect(new A2AMailboxNonceCache({ file }).claim('n-4999', NOW + 4_999_000, NOW + 4_999_000)).toBe('replayed');
  });

  it('keeps rejecting replays in memory, and warns once, when the file is unusable', () => {
    const warn = vi.fn();
    const cache = new A2AMailboxNonceCache({ file: directory, warn });
    expect(cache.claim('a', NOW + 10, NOW)).toBe('accepted');
    expect(cache.claim('b', NOW + 10, NOW)).toBe('accepted');
    expect(cache.claim('a', NOW + 10, NOW)).toBe('replayed');
    expect(warn).toHaveBeenCalledOnce();
  });
});

describe('A2AMailboxNonceCache file outages', () => {
  it('keeps appending while a rewrite fails, then recovers and can warn again', () => {
    const file = join(directory, 'nonces');
    const blocker = `${file}.${process.pid}.tmp`;
    const warn = vi.fn();
    const expiry = NOW + 60_000;
    const cache = new A2AMailboxNonceCache({ file, warn });
    mkdirSync(blocker);
    cache.claim('during', expiry, NOW);
    expect(warn).toHaveBeenCalledOnce();
    expect(new A2AMailboxNonceCache({ file }).claim('during', expiry, NOW)).toBe('replayed');

    rmSync(blocker, { recursive: true });
    cache.claim('after', expiry, NOW + 5_000);
    const reread = new A2AMailboxNonceCache({ file });
    expect(reread.claim('during', expiry, NOW + 5_000)).toBe('replayed');
    expect(reread.claim('after', expiry, NOW + 5_000)).toBe('replayed');
    expect(warn).toHaveBeenCalledOnce();
  });

  it('writes the records missed while the file was unusable once it works again', () => {
    const file = join(directory, 'nonces');
    const expiry = NOW + 60_000;
    mkdirSync(file);
    const cache = new A2AMailboxNonceCache({ file });
    expect(cache.claim('missed', expiry, NOW)).toBe('accepted');
    rmSync(file, { recursive: true });
    expect(cache.claim('missed', expiry, NOW + 5_000)).toBe('replayed');
    cache.claim('next', expiry, NOW + 5_000);
    expect(new A2AMailboxNonceCache({ file }).claim('missed', expiry, NOW + 5_000)).toBe('replayed');
  });
});

describe('verifyMailboxEnvelope hardening', () => {
  it('holds a nonce until the timestamp leaves the skew window and answers 503 when full', () => {
    const seenNonces = new A2AMailboxNonceCache({ capacity: 1 });
    const future = signed({ timestamp: NOW + SKEW_MS });
    expect(verifyMailboxEnvelope(future, SECRET, { now: NOW, seenNonces })).toMatchObject({ ok: true });
    const later = NOW + 2 * SKEW_MS;
    expect(verifyMailboxEnvelope(future, SECRET, { now: later, seenNonces })).toMatchObject({ ok: false, status: 401 });
    const other = signed({ nonce: 'nonce-2', timestamp: later });
    expect(verifyMailboxEnvelope(other, SECRET, { now: later, seenNonces })).toMatchObject({ ok: false, status: 503 });
    expect(verifyMailboxEnvelope(other, SECRET, { now: later + 1, seenNonces })).toMatchObject({ ok: true });
  });

  it.each([
    ['mail', (value: unknown) => ({ mail: { ...mail, extra: value } })],
    ['grantedBudget', (value: unknown) => ({ grantedBudget: { ...budget, extra: value } })],
  ])('answers 400 to a %s nested too deep, and still accepts reasonable nesting', (_label, wrap) => {
    expect(verifyMailboxEnvelope(signed(wrap(nested(100))), SECRET, { now: NOW })).toMatchObject({ ok: true });
    const deep = { ...signed(), ...wrap(nested(5_000)) };
    expect(verifyMailboxEnvelope(deep, SECRET, { now: NOW })).toMatchObject({ ok: false, status: 400 });
  });
});

describe('installRuntimeA2aMailbox hardening', () => {
  it('answers 400, not 500, to an over-nested envelope', async () => {
    const { post, onReceive } = await startMailbox();
    const depth = 50_000;
    const body = JSON.stringify(signed()).replace('"id":"mail-1"', `"id":"mail-1","extra":${'['.repeat(depth)}${']'.repeat(depth)}`);
    expect(await post(undefined, SECRET, body)).toMatchObject({ status: 400 });
    expect(onReceive).not.toHaveBeenCalled();
  });

  it('accepts the secret, a2a.token and Host API tokens as Bearer, and nothing else', async () => {
    const authenticateBearer = vi.fn(async (token: string) => {
      if (token === 'broken') throw new Error('store unavailable');
      return token === 'api-token';
    });
    const { post } = await startMailbox({ protocolToken: 'protocol-token', authenticateBearer });
    for (const bearer of [SECRET, 'protocol-token', 'api-token']) {
      expect((await post(signed({ nonce: bearer }), bearer)).status).toBe(200);
    }
    for (const bearer of ['other', 'broken', '']) {
      expect(await post(signed({ nonce: `refused-${bearer}` }), bearer))
        .toEqual({ status: 401, body: { error: 'Unauthorized - Bearer token required' } });
    }
    // An accepted Bearer never replaces the signature.
    expect((await post({ ...signed({ nonce: 'x' }), signature: `sha256=${'0'.repeat(64)}` }, 'api-token')).status).toBe(401);
  });

  it('delivers to a peer configured with a token without sending it the secret', async () => {
    const { url, onReceive } = await startMailbox({ protocolToken: 'protocol-token' });
    const warn = vi.fn();
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const { transport } = installRuntimeA2aMailbox({
      http,
      config: { secret: SECRET, peers: [{ actor: 'coder', url, token: 'protocol-token' }] },
      now: () => NOW,
      warn,
    });
    expect(await transport.send(mail, budget)).toMatchObject({ status: 'completed' });
    expect(onReceive).toHaveBeenCalledOnce();
    expect(warn).not.toHaveBeenCalled();
  });

  it('keeps token-less peers working and names them in a warning that leaks no secret', async () => {
    const { url } = await startMailbox();
    const warn = vi.fn();
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const { transport } = installRuntimeA2aMailbox({
      http, config: { secret: SECRET, peers: [{ actor: 'coder', url }] }, now: () => NOW, warn,
    });
    expect(await transport.send(mail, budget)).toMatchObject({ status: 'completed' });
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]![0]).toContain('coder');
    expect(warn.mock.calls[0]![0]).not.toContain(SECRET);
  });

  it('never sends its own secret to a peer that has another one', async () => {
    const fetchImpl = vi.fn(async (_url: unknown, _init?: RequestInit) => Response.json({ status: 'completed', content: '' }));
    const sender = new A2AMailboxTransport({
      secret: 'own-secret',
      fetchImpl: fetchImpl as typeof fetch,
      peers: [{ actor: 'coder', url: 'http://peer.test/', secret: 'peer-secret' }],
    });
    await sender.send(mail, budget);
    expect((fetchImpl.mock.calls[0]![1]!.headers as Record<string, string>).authorization).toBe('Bearer peer-secret');
  });

  it('rejects a replay that reaches another generation of the same mailbox', async () => {
    const nonceFile = join(directory, 'nonces');
    const before = await startMailbox({ nonceFile });
    const after = await startMailbox({ nonceFile });
    expect((await before.post(signed(), SECRET)).status).toBe(200);
    expect(await after.post(signed(), SECRET)).toEqual({ status: 401, body: { error: 'Replayed A2A Mailbox nonce rejected' } });
    expect(after.onReceive).not.toHaveBeenCalled();
    // What a restarted process would read back.
    expect(new A2AMailboxNonceCache({ file: nonceFile }).claim('nonce-1', NOW + SKEW_MS, NOW)).toBe('replayed');
  });

  it('reports mail it cannot sign as rejected', async () => {
    const sender = new A2AMailboxTransport({ secret: SECRET, peers: [{ actor: 'coder', url: 'http://peer.test/' }] });
    const deep = { ...mail, body: { ...mail.body, extra: nested(5_000) } } as Mail;
    expect(await sender.send(deep, budget)).toMatchObject({ status: 'rejected' });
  });
});
