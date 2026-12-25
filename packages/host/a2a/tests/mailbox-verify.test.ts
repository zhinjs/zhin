import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHttpHost } from '@zhin.js/http/node';
import { ALL, only, type BudgetAmounts, type Mail } from '@zhin.js/harness';
import {
  A2AMailboxTransport,
  installRuntimeA2aMailbox,
  signMailboxEnvelope,
  verifyMailboxEnvelope,
  type A2AMailboxUnsignedPayload,
} from '../src/index.js';

const NOW = 1_700_000_000_000;
const SECRET = 'shared-secret';
/** Documented default clock skew: five minutes either way. */
const DEFAULT_SKEW_MS = 5 * 60 * 1000;
/** Nonces kept for replay detection before the oldest one is dropped. */
const NONCE_CACHE_SIZE = 4096;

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

/**
 * Signs whatever it is given, valid or not, so that a rejection can only come from the check
 * under test and never from a signature that would not have matched anyway.
 */
function signed(overrides: Record<string, unknown> = {}, secret = SECRET): Record<string, unknown> {
  const unsigned = { mail, grantedBudget: budget, timestamp: NOW, nonce: 'nonce-1', ...overrides };
  return {
    ...unsigned,
    signature: signMailboxEnvelope(unsigned as unknown as A2AMailboxUnsignedPayload, secret),
  };
}

function without(record: object, key: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));
}

const accepted = { ok: true, mail, grantedBudget: budget };
const badEnvelope = { ok: false, status: 400, error: 'Invalid A2A Mailbox envelope' };
const badSignatureFormat = { ok: false, status: 401, error: 'Missing or malformed A2A Mailbox signature' };
const missingFreshness = { ok: false, status: 400, error: 'Missing timestamp or nonce in A2A Mailbox envelope' };
const outsideSkew = { ok: false, status: 401, error: 'A2A Mailbox envelope timestamp outside allowed skew window' };
const badAuthority = {
  ok: false,
  status: 403,
  error: 'Invalid or unattenuated Mail authority in A2A Mailbox envelope',
};
const badBudget = { ok: false, status: 400, error: 'Invalid grantedBudget in A2A Mailbox envelope' };
const signatureMismatch = { ok: false, status: 401, error: 'A2A Mailbox signature verification failed' };
const replayed = { ok: false, status: 401, error: 'Replayed A2A Mailbox nonce rejected' };

describe('verifyMailboxEnvelope', () => {
  it('accepts a correctly signed envelope', () => {
    expect(verifyMailboxEnvelope(signed(), SECRET, { now: NOW })).toEqual(accepted);
  });

  it('refuses everything when no secret is configured, and never signs with an empty one', () => {
    expect(verifyMailboxEnvelope(signed(), '', { now: NOW })).toEqual({
      ok: false,
      status: 401,
      error: 'A2A Mailbox secret is not configured',
    });
    expect(() => signed({}, '')).toThrow('non-empty secret');
  });

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['a string', 'envelope'],
    ['a number', 1],
    ['an array', [signed()]],
  ])('rejects an envelope that is %s', (_label, raw) => {
    expect(verifyMailboxEnvelope(raw, SECRET, { now: NOW })).toEqual(badEnvelope);
  });

  it.each([
    ['is missing', undefined],
    ['is empty', ''],
    ['is not a string', 42],
    ['has no sha256= prefix', String(signed().signature).slice('sha256='.length)],
    ['names another algorithm', String(signed().signature).replace('sha256=', 'sha1=')],
  ])('rejects an envelope whose signature %s', (_label, signature) => {
    expect(verifyMailboxEnvelope({ ...signed(), signature }, SECRET, { now: NOW })).toEqual(badSignatureFormat);
  });

  it.each([
    ['no timestamp', { timestamp: undefined }],
    ['a string timestamp', { timestamp: String(NOW) }],
    ['a NaN timestamp', { timestamp: Number.NaN }],
    ['no nonce', { nonce: undefined }],
    ['a blank nonce', { nonce: '  ' }],
    ['a numeric nonce', { nonce: 1 }],
  ])('rejects a signed envelope with %s', (_label, overrides) => {
    expect(verifyMailboxEnvelope(signed(overrides), SECRET, { now: NOW })).toEqual(missingFreshness);
  });

  it.each([
    ['past', -1],
    ['future', 1],
  ])('allows the default clock skew into the %s and nothing beyond it', (_label, direction) => {
    const atLimit = signed({ timestamp: NOW + direction * DEFAULT_SKEW_MS });
    const beyond = signed({ timestamp: NOW + direction * (DEFAULT_SKEW_MS + 1) });
    expect(verifyMailboxEnvelope(atLimit, SECRET, { now: NOW })).toEqual(accepted);
    expect(verifyMailboxEnvelope(beyond, SECRET, { now: NOW })).toEqual(outsideSkew);
  });

  it('honours a custom clock skew', () => {
    const envelope = signed({ timestamp: NOW - 1_001 });
    expect(verifyMailboxEnvelope(envelope, SECRET, { now: NOW, maxClockSkewMs: 1_000 })).toEqual(outsideSkew);
    expect(verifyMailboxEnvelope(envelope, SECRET, { now: NOW, maxClockSkewMs: 1_001 })).toEqual(accepted);
  });

  const { authority } = mail;
  it.each<[string, unknown]>([
    ['no Mail', undefined],
    ['an array as Mail', [mail]],
    ...['id', 'kind', 'engagementId', 'to', 'grantId', 'createdAt', 'from', 'body', 'authority']
      .map((key): [string, unknown] => [`a Mail without ${key}`, without(mail, key)]),
    ...['id', 'kind', 'engagementId', 'to', 'grantId']
      .map((key): [string, unknown] => [`a Mail with a blank ${key}`, { ...mail, [key]: ' ' }]),
    ['an authority without principal', { ...mail, authority: without(authority, 'principal') }],
    ['a blank principal id', { ...mail, authority: { ...authority, principal: { ...authority.principal, id: ' ' } } }],
    ['an unknown principal trust', { ...mail, authority: { ...authority, principal: { ...authority.principal, trust: 'root' } } }],
    ['an unknown authority trust', { ...mail, authority: { ...authority, trust: 'root' } }],
    ['authority trust one level above the principal', { ...mail, authority: { ...authority, trust: 'master' } }],
  ])('rejects a signed envelope with %s', (_label, invalidMail) => {
    expect(verifyMailboxEnvelope(signed({ mail: invalidMail }), SECRET, { now: NOW })).toEqual(badAuthority);
  });

  it('accepts authority trust equal to the principal trust', () => {
    const equalTrust = { ...mail, authority: { ...authority, trust: authority.principal.trust } };
    expect(verifyMailboxEnvelope(signed({ mail: equalTrust }), SECRET, { now: NOW })).toMatchObject({ ok: true });
  });

  it.each<[string, unknown]>([
    ['no budget', undefined],
    ['an array as budget', [budget]],
    ...Object.keys(budget).map((key): [string, unknown] => [`a budget without ${key}`, without(budget, key)]),
    ['a negative amount', { ...budget, tokens: -1 }],
    ['an infinite amount', { ...budget, tokens: Number.POSITIVE_INFINITY }],
    ['a string amount', { ...budget, tokens: '10000' }],
  ])('rejects a signed envelope with %s', (_label, grantedBudget) => {
    expect(verifyMailboxEnvelope(signed({ grantedBudget }), SECRET, { now: NOW })).toEqual(badBudget);
  });

  it.each<[string, Record<string, unknown>]>([
    ['a signature made with another secret', signed({}, 'other-secret')],
    ['a truncated signature', { ...signed(), signature: String(signed().signature).slice(0, -1) }],
    ['a well-formed signature of the right length', { ...signed(), signature: `sha256=${'0'.repeat(64)}` }],
    ['a changed mail', { ...signed(), mail: { ...mail, to: 'admin' } }],
    ['a changed budget', { ...signed(), grantedBudget: { ...budget, sideEffects: 1 } }],
    ['a changed timestamp', { ...signed(), timestamp: NOW + 1 }],
    ['a changed nonce', { ...signed(), nonce: 'nonce-2' }],
  ])('rejects %s', (_label, envelope) => {
    expect(verifyMailboxEnvelope(envelope, SECRET, { now: NOW })).toEqual(signatureMismatch);
  });

  it('prefers the header signature over the one in the envelope, in both directions', () => {
    const envelope = signed();
    const good = String(envelope.signature);
    const bad = `sha256=${'0'.repeat(64)}`;
    expect(verifyMailboxEnvelope({ ...envelope, signature: bad }, SECRET, { now: NOW, headerSignature: good }))
      .toEqual(accepted);
    expect(verifyMailboxEnvelope(envelope, SECRET, { now: NOW, headerSignature: bad })).toEqual(signatureMismatch);
    expect(verifyMailboxEnvelope(envelope, SECRET, { now: NOW, headerSignature: 'garbage' }))
      .toEqual(badSignatureFormat);
  });

  it('verifies an envelope whose keys arrive in another order', () => {
    const reversed = (value: unknown): unknown => value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reversed(item)]))
      : value;
    expect(verifyMailboxEnvelope(reversed(signed()), SECRET, { now: NOW })).toEqual(accepted);
  });

  it('falls back to the envelope signature when the header is blank', () => {
    expect(verifyMailboxEnvelope(signed(), SECRET, { now: NOW, headerSignature: '  ' })).toEqual(accepted);
  });

  it('rejects a replayed nonce even when the rest of the envelope is new', () => {
    const seenNonces = new Set<string>();
    expect(verifyMailboxEnvelope(signed(), SECRET, { now: NOW, seenNonces })).toEqual(accepted);
    expect(verifyMailboxEnvelope(signed(), SECRET, { now: NOW, seenNonces })).toEqual(replayed);
    expect(verifyMailboxEnvelope(signed({ timestamp: NOW + 1 }), SECRET, { now: NOW, seenNonces })).toEqual(replayed);
  });

  it('does not let a rejected envelope use up a nonce', () => {
    const seenNonces = new Set<string>();
    const forged = signed({}, 'other-secret');
    expect(verifyMailboxEnvelope(forged, SECRET, { now: NOW, seenNonces })).toEqual(signatureMismatch);
    expect(seenNonces.size).toBe(0);
    expect(verifyMailboxEnvelope(signed(), SECRET, { now: NOW, seenNonces })).toEqual(accepted);
  });

  it('drops only the oldest nonce once the cache is full', () => {
    const seenNonces = new Set(Array.from({ length: NONCE_CACHE_SIZE }, (_, index) => `old-${index}`));
    // A replay must not evict anything.
    expect(verifyMailboxEnvelope(signed({ nonce: 'old-0' }), SECRET, { now: NOW, seenNonces })).toEqual(replayed);
    expect(seenNonces.size).toBe(NONCE_CACHE_SIZE);

    expect(verifyMailboxEnvelope(signed({ nonce: 'new' }), SECRET, { now: NOW, seenNonces })).toEqual(accepted);
    expect(seenNonces.size).toBe(NONCE_CACHE_SIZE);
    expect(seenNonces.has('old-0')).toBe(false);
    expect(seenNonces.has('old-1')).toBe(true);
    expect(seenNonces.has('new')).toBe(true);
  });
});

describe('installRuntimeA2aMailbox inbound verification over HTTP', () => {
  const hosts: Array<ReturnType<typeof createHttpHost>> = [];

  afterEach(async () => {
    await Promise.all(hosts.splice(0).map((host) => host.close()));
  });

  async function startMailbox() {
    const http = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(http);
    const onReceive = vi.fn(async () => ({ status: 'completed' as const, content: 'done' }));
    installRuntimeA2aMailbox({
      http,
      config: { enabled: true, secret: SECRET },
      fallbackToken: 'mesh-token',
      now: () => NOW,
      onReceive,
    });
    const { port } = await http.listen();
    const post = async (envelope: unknown, headers: Record<string, string> = {}) => {
      const response = await fetch(`http://127.0.0.1:${port}/a2a/mailbox`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer mesh-token', ...headers },
        body: JSON.stringify(envelope),
      });
      return { status: response.status, body: await response.json() as unknown };
    };
    return { onReceive, port, post };
  }

  it('answers 401 to a wrong signature and never calls onReceive, then accepts the genuine envelope', async () => {
    const { onReceive, post } = await startMailbox();
    const mismatch = { status: 401, body: { error: signatureMismatch.error } };

    expect(await post(signed({}, 'other-secret'))).toEqual(mismatch);
    expect(await post(signed(), { 'x-zhin-mailbox-signature': `sha256=${'0'.repeat(64)}` })).toEqual(mismatch);
    expect(onReceive).not.toHaveBeenCalled();

    // Positive control: only the signature stood between those requests and the handler.
    expect(await post(signed())).toEqual({ status: 200, body: { status: 'completed', content: 'done' } });
    expect(onReceive).toHaveBeenCalledOnce();
  });

  it.each([
    ['no Bearer', ''],
    ['a wrong Bearer', 'Bearer other-token'],
    ['the signing secret as Bearer when a separate token is set', `Bearer ${SECRET}`],
    ['another scheme', 'Basic mesh-token'],
  ])('answers 401 to a correctly signed envelope with %s and never calls onReceive', async (_label, authorization) => {
    const { onReceive, post } = await startMailbox();
    expect(await post(signed(), { authorization })).toEqual({
      status: 401,
      body: { error: 'Unauthorized - Bearer token required' },
    });
    expect(onReceive).not.toHaveBeenCalled();
    // The refused request did not consume the nonce.
    expect((await post(signed())).status).toBe(200);
  });

  it('answers 401 to a replayed envelope and runs it only once', async () => {
    const { onReceive, post } = await startMailbox();
    expect((await post(signed())).status).toBe(200);
    expect(await post(signed())).toEqual({ status: 401, body: { error: replayed.error } });
    expect(onReceive).toHaveBeenCalledOnce();
  });

  it('reports a peer that signs with the wrong secret as rejected to the sender', async () => {
    const { onReceive, port } = await startMailbox();
    const sender = new A2AMailboxTransport({
      secret: 'other-secret',
      token: 'mesh-token',
      now: () => NOW,
      peers: [{ actor: 'coder', url: `http://127.0.0.1:${port}/a2a/mailbox` }],
    });
    expect(await sender.send(mail, budget)).toEqual({ status: 'rejected', content: signatureMismatch.error });
    expect(onReceive).not.toHaveBeenCalled();
  });
});
