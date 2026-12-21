import { createHmac, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  LoginTicketConfigError,
  LoginTicketError,
  parseLoginTicketConfig,
  verifyLoginTicket,
  type LoginTicketConfig,
} from '../../src/iam/login-tickets.js';

const NOW = 1_800_000_000_000;
const SECONDS = NOW / 1000;
const SECRET = 'a-shared-secret-that-is-long-enough-1234';
/** A 1024-bit RSA public key (fixed text: the parser must refuse it). */
const WEAK_RSA_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC3a8Jo6Z4anbbKBu3rlkttXf5P
eJB+Z3tPFEdgJ+ZUMBIpZ0il+5AhPiXDf5y7k51fUn0bI3ay35YGaMmv1k5A5sRZ
/jmSepEbmLgAQMW4/dg+KmYGF3hby2886M5ORvxAqx6wRGeisRxgblFLFpZ3OoUe
QUO+Y0xr2MbZXLu/YwIDAQAB
-----END PUBLIC KEY-----`;
const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

function claims(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { iss: 'https://portal.example', aud: 'deploy-1', sub: 'alice', jti: 't-1', iat: SECONDS - 5, exp: SECONDS + 60, ...overrides };
}

function hs256(payload: Record<string, unknown>, secret = SECRET, header: Record<string, unknown> = { alg: 'HS256', typ: 'JWT' }): string {
  const input = `${b64(header)}.${b64(payload)}`;
  return `${input}.${createHmac('sha256', secret).update(input).digest('base64url')}`;
}

function asymmetric(payload: Record<string, unknown>, key: KeyObject, alg: string, header: Record<string, unknown> = {}): string {
  const input = `${b64({ alg, typ: 'JWT', ...header })}.${b64(payload)}`;
  const digest = alg === 'EdDSA' ? null : 'sha256';
  const signature = alg === 'ES256'
    ? sign(digest, Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' })
    : sign(digest, Buffer.from(input), key);
  return `${input}.${signature.toString('base64url')}`;
}

const pem = (key: KeyObject) => key.export({ type: 'spki', format: 'pem' }).toString();

function hsConfig(extra: Record<string, unknown> = {}): LoginTicketConfig {
  return parseLoginTicketConfig({
    issuers: [{ name: 'portal', issuer: 'https://portal.example', audience: 'deploy-1', secret: SECRET, ...extra }],
  }, { projectRoot: '/' })!;
}

function reason(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    if (error instanceof LoginTicketError) return error.reason;
    throw error;
  }
  return undefined;
}

describe('login ticket configuration', () => {
  it('is off when missing or empty', () => {
    expect(parseLoginTicketConfig(undefined, { projectRoot: '/' })).toBeUndefined();
    expect(parseLoginTicketConfig({ issuers: [] }, { projectRoot: '/' })).toBeUndefined();
  });

  it('rejects unknown keys, short secrets, several or no key sources and duplicate names', () => {
    const base = { name: 'p', issuer: 'i', audience: 'a' };
    const bad = [
      { issuers: [{ ...base, secret: SECRET, extra: 1 }] },
      { other: true },
      { issuers: [{ ...base, secret: 'short' }] },
      { issuers: [{ ...base }] },
      { issuers: [{ ...base, secret: SECRET, publicKey: 'x' }] },
      { issuers: [{ ...base, secret: SECRET }, { ...base, secret: SECRET }] },
      { issuers: [{ ...base, secret: SECRET, maxAge: 7200 }] },
      { issuers: [{ ...base, publicKey: 'not a key' }] },
      { issuers: [{ ...base, name: 'Bad Name', secret: SECRET }] },
      { issuers: [{ ...base, secret: SECRET, subjects: { x: 'Not A User!' } }] },
    ];
    for (const raw of bad) expect(() => parseLoginTicketConfig(raw, { projectRoot: '/' }), JSON.stringify(raw)).toThrow(LoginTicketConfigError);
  });

  it('derives the algorithm from the public key and refuses weak ones', async () => {
    const ed = generateKeyPairSync('ed25519');
    const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const secp384 = generateKeyPairSync('ec', { namedCurve: 'P-384' });
    const dir = await mkdtemp(join(tmpdir(), 'zhin-ticket-key-'));
    dirs.push(dir);
    await writeFile(join(dir, 'issuer.pem'), pem(ed.publicKey));
    const parse = (source: Record<string, unknown>) => parseLoginTicketConfig({ issuers: [{ name: 'p', issuer: 'i', audience: 'a', ...source }] }, { projectRoot: dir })!.issuers[0]!.algorithm;
    expect(parse({ publicKey: pem(ed.publicKey) })).toBe('EdDSA');
    expect(parse({ publicKeyFile: 'issuer.pem' })).toBe('EdDSA');
    expect(parse({ publicKey: pem(ec.publicKey) })).toBe('ES256');
    expect(parse({ publicKey: pem(rsa.publicKey) })).toBe('RS256');
    // A PEM kept on one line in .env (`\n` escapes) still parses.
    expect(parse({ publicKey: pem(ed.publicKey).replace(/\n/gu, '\\n') })).toBe('EdDSA');
    expect(() => parse({ publicKey: WEAK_RSA_PUBLIC_KEY })).toThrow(/2048/u);
    expect(() => parse({ publicKey: pem(secp384.publicKey) })).toThrow(/P-256/u);
    expect(() => parse({ publicKeyFile: 'missing.pem' })).toThrow(LoginTicketConfigError);
    // A private key pasted by mistake is refused, not silently reduced to its public half.
    expect(() => parse({ publicKey: ed.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() })).toThrow(/private key/u);
  });
});

describe('verifyLoginTicket', () => {
  it('accepts a valid HS256 ticket and maps sub to the username', () => {
    const verified = verifyLoginTicket(hs256(claims()), hsConfig(), NOW);
    expect(verified).toMatchObject({ issuer: 'portal', subject: 'alice', username: 'alice', ticketId: 't-1' });
    expect(verified.expiresAt).toBeGreaterThan(NOW);
    // No case folding or trimming: `Alice` and `alice ` are not `alice`.
    for (const sub of ['Alice', 'alice ']) expect(reason(() => verifyLoginTicket(hs256(claims({ sub })), hsConfig(), NOW)), sub).toBe('unknown_subject');
  });

  it('tries every entry that shares the key until one accepts the claims', () => {
    const config = parseLoginTicketConfig({ issuers: [
      { name: 'staging', issuer: 'https://portal.example', audience: 'deploy-staging', secret: SECRET },
      { name: 'prod', issuer: 'https://portal.example', audience: 'deploy-1', secret: SECRET },
    ] }, { projectRoot: '/' })!;
    expect(verifyLoginTicket(hs256(claims()), config, NOW).issuer).toBe('prod');
    expect(reason(() => verifyLoginTicket(hs256(claims({ aud: 'other' })), config, NOW))).toBe('audience');
  });

  it('accepts EdDSA, ES256 and RS256 tickets', () => {
    for (const [type, alg] of [['ed25519', 'EdDSA'], ['ec', 'ES256'], ['rsa', 'RS256']] as const) {
      const pair = type === 'ed25519' ? generateKeyPairSync('ed25519')
        : type === 'ec' ? generateKeyPairSync('ec', { namedCurve: 'P-256' })
        : generateKeyPairSync('rsa', { modulusLength: 2048 });
      const config = parseLoginTicketConfig({ issuers: [{ name: 'p', issuer: 'https://portal.example', audience: 'deploy-1', publicKey: pem(pair.publicKey) }] }, { projectRoot: '/' })!;
      expect(verifyLoginTicket(asymmetric(claims(), pair.privateKey, alg), config, NOW).username, alg).toBe('alice');
      const other = type === 'ed25519' ? generateKeyPairSync('ed25519').privateKey
        : type === 'ec' ? generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey
        : generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
      expect(reason(() => verifyLoginTicket(asymmetric(claims(), other, alg), config, NOW)), alg).toBe('bad_signature');
    }
  });

  it('never lets the header pick the algorithm (alg none / HS256 with the public key)', () => {
    const pair = generateKeyPairSync('ed25519');
    const publicKey = pem(pair.publicKey);
    const config = parseLoginTicketConfig({ issuers: [{ name: 'p', issuer: 'https://portal.example', audience: 'deploy-1', publicKey }] }, { projectRoot: '/' })!;
    const none = `${b64({ alg: 'none' })}.${b64(claims())}.`;
    expect(reason(() => verifyLoginTicket(none, config, NOW))).toBe('malformed');
    const noneSigned = `${b64({ alg: 'none' })}.${b64(claims())}.AAAA`;
    expect(reason(() => verifyLoginTicket(noneSigned, config, NOW))).toBe('unknown_issuer');
    expect(reason(() => verifyLoginTicket(hs256(claims(), publicKey), config, NOW))).toBe('unknown_issuer');
  });

  it('refuses tampered, expired, future, long-lived, wrong-audience and incomplete tickets', () => {
    const config = hsConfig();
    const valid = hs256(claims());
    const [header, , signature] = valid.split('.');
    expect(reason(() => verifyLoginTicket(`${header}.${b64(claims({ sub: 'root' }))}.${signature}`, config, NOW))).toBe('bad_signature');
    expect(reason(() => verifyLoginTicket(hs256(claims(), `${SECRET}-other`), config, NOW))).toBe('bad_signature');
    expect(reason(() => verifyLoginTicket(hs256(claims({ iss: 'https://elsewhere' })), config, NOW))).toBe('unknown_issuer');
    expect(reason(() => verifyLoginTicket(hs256(claims({ iat: SECONDS - 400, exp: SECONDS - 100 })), config, NOW))).toBe('expired');
    // Within the clock skew an expired ticket still passes.
    expect(reason(() => verifyLoginTicket(hs256(claims({ iat: SECONDS - 100, exp: SECONDS - 30 })), config, NOW))).toBeUndefined();
    expect(reason(() => verifyLoginTicket(hs256(claims({ iat: SECONDS + 120, exp: SECONDS + 180 })), config, NOW))).toBe('not_yet_valid');
    expect(reason(() => verifyLoginTicket(hs256(claims({ nbf: SECONDS + 120 })), config, NOW))).toBe('not_yet_valid');
    expect(reason(() => verifyLoginTicket(hs256(claims({ exp: SECONDS + 3600 })), config, NOW))).toBe('too_long_lived');
    expect(reason(() => verifyLoginTicket(hs256(claims({ aud: 'deploy-2' })), config, NOW))).toBe('audience');
    expect(reason(() => verifyLoginTicket(hs256(claims({ aud: ['x', 'deploy-1'] })), config, NOW))).toBeUndefined();
    for (const missing of ['sub', 'jti', 'exp', 'iat']) {
      expect(reason(() => verifyLoginTicket(hs256(claims({ [missing]: undefined })), config, NOW)), missing).toBe('missing_claim');
    }
    expect(reason(() => verifyLoginTicket(hs256(claims({ sub: 'not a username!' })), config, NOW))).toBe('unknown_subject');
    for (const bad of [undefined, '', 'a.b', 'a.b.c.d', 'x'.repeat(9000), '!!.??.##']) {
      expect(reason(() => verifyLoginTicket(bad, config, NOW)), String(bad).slice(0, 20)).toBe('malformed');
    }
    expect(reason(() => verifyLoginTicket(hs256(claims(), SECRET, { alg: 'HS256', crit: ['exp'] }), config, NOW))).toBe('malformed');
  });

  it('maps subjects explicitly when configured and refuses unlisted ones', () => {
    const config = hsConfig({ subjects: { 'user-42': 'alice' } });
    expect(verifyLoginTicket(hs256(claims({ sub: 'user-42' })), config, NOW).username).toBe('alice');
    expect(reason(() => verifyLoginTicket(hs256(claims({ sub: 'alice' })), config, NOW))).toBe('unknown_subject');
  });

  it('selects the key by kid when keys rotate', () => {
    const next = 'the-next-shared-secret-that-is-long-enough';
    const config = parseLoginTicketConfig({ issuers: [
      { name: 'old', issuer: 'https://portal.example', audience: 'deploy-1', keyId: 'k1', secret: SECRET },
      { name: 'new', issuer: 'https://portal.example', audience: 'deploy-1', keyId: 'k2', secret: next },
    ] }, { projectRoot: '/' })!;
    expect(verifyLoginTicket(hs256(claims(), next, { alg: 'HS256', kid: 'k2' }), config, NOW).issuer).toBe('new');
    expect(verifyLoginTicket(hs256(claims(), SECRET, { alg: 'HS256', kid: 'k1' }), config, NOW).issuer).toBe('old');
    expect(reason(() => verifyLoginTicket(hs256(claims(), SECRET, { alg: 'HS256', kid: 'k2' }), config, NOW))).toBe('bad_signature');
    expect(reason(() => verifyLoginTicket(hs256(claims(), SECRET, { alg: 'HS256' }), config, NOW))).toBe('unknown_issuer');
  });
});
