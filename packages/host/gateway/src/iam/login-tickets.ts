/**
 * Login tickets: short-lived sign-in tickets issued by a system the operator trusts (a single
 * sign-on portal, an operations dashboard, …). The ticket is a compact JWS (JWT) signed by that
 * issuer; the gateway verifies it against the keys in `console.loginTickets`, maps its subject to
 * an existing Console account and opens an ordinary session for it. Permissions still come from
 * that account's role bindings; every exchange is audited (`auth.ticket`).
 *
 * Nothing here trusts the ticket's header beyond selecting a configured key: the algorithm is
 * fixed by the configured key, `none` never verifies, and each ticket (`jti`) works only once.
 */
import { createHmac, createPublicKey, timingSafeEqual, verify as verifySignature, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, resolve } from 'node:path';

export type LoginTicketAlgorithm = 'EdDSA' | 'ES256' | 'RS256' | 'HS256';

export interface LoginTicketIssuerConfig {
  /** Short id used in the audit log. */
  readonly name: string;
  /** Expected `iss`. */
  readonly issuer: string;
  /** Expected `aud` (the ticket's `aud` must equal it or list it). */
  readonly audience: string;
  /** Required `kid` header, when set (key rotation: one entry per key). */
  readonly keyId?: string;
  readonly algorithm: LoginTicketAlgorithm;
  readonly key: KeyObject | Buffer;
  /** Ticket `sub` → Console username; when absent, `sub` is the username. */
  readonly subjects?: ReadonlyMap<string, string>;
  /** Longest accepted lifetime (`exp - iat`), seconds. */
  readonly maxAge: number;
}

export interface LoginTicketConfig {
  readonly issuers: readonly LoginTicketIssuerConfig[];
}

export class LoginTicketConfigError extends Error {
  constructor(path: string, message: string) {
    super(`console.loginTickets${path ? `.${path}` : ''}: ${message}`);
    this.name = 'LoginTicketConfigError';
  }
}

/** Why a ticket was refused (audit only; callers always get the same generic answer). */
export type LoginTicketRejection =
  | 'malformed' | 'unknown_issuer' | 'bad_signature' | 'expired' | 'not_yet_valid'
  | 'too_long_lived' | 'audience' | 'missing_claim' | 'unknown_subject' | 'replayed' | 'unknown_user'
  | 'not_configured';

export class LoginTicketError extends Error {
  constructor(readonly reason: LoginTicketRejection, readonly issuer?: string, readonly subject?: string) {
    super(`login ticket refused: ${reason}`);
    this.name = 'LoginTicketError';
  }
}

export interface VerifiedLoginTicket {
  /** Configured issuer name. */
  readonly issuer: string;
  readonly subject: string;
  /** Console username the subject maps to. */
  readonly username: string;
  readonly ticketId: string;
  /** `exp`, epoch milliseconds (the replay record is kept until then). */
  readonly expiresAt: number;
}

/** Longest ticket accepted at all (characters). */
export const LOGIN_TICKET_MAX_LENGTH = 8192;
/** Default and ceiling of `maxAge` (seconds). */
export const LOGIN_TICKET_DEFAULT_MAX_AGE = 300;
export const LOGIN_TICKET_MAX_MAX_AGE = 3600;
/** Clock skew tolerated on `exp` / `nbf` / `iat` (seconds). */
export const LOGIN_TICKET_CLOCK_SKEW = 60;
/** Shortest HS256 secret (bytes). */
export const LOGIN_TICKET_MIN_SECRET_BYTES = 32;

const NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/u;
const USERNAME = /^[a-z0-9][a-z0-9._-]{1,63}$/u;
const KNOWN_KEYS = new Set(['issuers']);
const KNOWN_ISSUER_KEYS = new Set(['name', 'issuer', 'audience', 'keyId', 'secret', 'publicKey', 'publicKeyFile', 'subjects', 'maxAge']);

export interface ParseLoginTicketConfigOptions {
  /** Base of a relative `publicKeyFile`. */
  readonly projectRoot: string;
}

/**
 * Parses the expanded `console.loginTickets` block (`${VAR}` already substituted).
 * Missing, `null` or no issuers → `undefined` (tickets are refused).
 */
export function parseLoginTicketConfig(raw: unknown, options: ParseLoginTicketConfigOptions): LoginTicketConfig | undefined {
  if (raw === undefined || raw === null) return undefined;
  const value = record(raw, '');
  for (const key of Object.keys(value)) {
    if (!KNOWN_KEYS.has(key)) throw new LoginTicketConfigError(key, 'unknown key');
  }
  const list = value.issuers ?? [];
  if (!Array.isArray(list)) throw new LoginTicketConfigError('issuers', 'must be an array');
  const names = new Set<string>();
  const issuers = list.map((entry, index) => {
    const parsed = parseIssuer(entry, `issuers[${index}]`, options);
    if (names.has(parsed.name)) throw new LoginTicketConfigError(`issuers[${index}].name`, `duplicate name "${parsed.name}"`);
    names.add(parsed.name);
    return parsed;
  });
  return issuers.length ? Object.freeze({ issuers: Object.freeze(issuers) }) : undefined;
}

function parseIssuer(raw: unknown, path: string, options: ParseLoginTicketConfigOptions): LoginTicketIssuerConfig {
  const value = record(raw, path);
  for (const key of Object.keys(value)) {
    if (!KNOWN_ISSUER_KEYS.has(key)) throw new LoginTicketConfigError(`${path}.${key}`, 'unknown key');
  }
  const name = requiredString(value.name, `${path}.name`);
  if (!NAME.test(name)) throw new LoginTicketConfigError(`${path}.name`, 'use 1-64 lowercase letters, digits, . _ -');
  const issuer = requiredString(value.issuer, `${path}.issuer`);
  const audience = requiredString(value.audience, `${path}.audience`);
  const keyId = value.keyId === undefined || value.keyId === null ? undefined : requiredString(value.keyId, `${path}.keyId`);
  const sources = ['secret', 'publicKey', 'publicKeyFile'].filter(key => value[key] !== undefined && value[key] !== null && value[key] !== '');
  if (sources.length !== 1) throw new LoginTicketConfigError(path, 'set exactly one of secret, publicKey, publicKeyFile');
  let algorithm: LoginTicketAlgorithm;
  let key: KeyObject | Buffer;
  if (sources[0] === 'secret') {
    const secret = Buffer.from(requiredString(value.secret, `${path}.secret`), 'utf8');
    if (secret.length < LOGIN_TICKET_MIN_SECRET_BYTES) {
      throw new LoginTicketConfigError(`${path}.secret`, `must be at least ${LOGIN_TICKET_MIN_SECRET_BYTES} bytes`);
    }
    algorithm = 'HS256';
    key = secret;
  } else {
    const pem = sources[0] === 'publicKey'
      ? requiredString(value.publicKey, `${path}.publicKey`)
      : readKeyFile(requiredString(value.publicKeyFile, `${path}.publicKeyFile`), `${path}.publicKeyFile`, options.projectRoot);
    const text = pem.replace(/\\n/gu, '\n');
    // createPublicKey would derive the public half of a private key: refuse to hold a signing key.
    if (/PRIVATE KEY/u.test(text)) throw new LoginTicketConfigError(`${path}.${sources[0]}`, 'is a private key; configure the issuer\'s public key');
    let publicKey: KeyObject;
    try {
      publicKey = createPublicKey(text);
    } catch (error) {
      throw new LoginTicketConfigError(`${path}.${sources[0]}`, `not a PEM public key (${error instanceof Error ? error.message : String(error)})`);
    }
    algorithm = algorithmOf(publicKey, `${path}.${sources[0]}`);
    key = publicKey;
  }
  const maxAge = value.maxAge === undefined || value.maxAge === null ? LOGIN_TICKET_DEFAULT_MAX_AGE : value.maxAge;
  if (typeof maxAge !== 'number' || !Number.isInteger(maxAge) || maxAge < 1 || maxAge > LOGIN_TICKET_MAX_MAX_AGE) {
    throw new LoginTicketConfigError(`${path}.maxAge`, `must be an integer from 1 to ${LOGIN_TICKET_MAX_MAX_AGE}`);
  }
  const subjects = value.subjects === undefined || value.subjects === null ? undefined : parseSubjects(value.subjects, `${path}.subjects`);
  return Object.freeze({
    name, issuer, audience, algorithm, key, maxAge,
    ...(keyId !== undefined ? { keyId } : {}),
    ...(subjects ? { subjects } : {}),
  });
}

function parseSubjects(raw: unknown, path: string): ReadonlyMap<string, string> {
  const value = record(raw, path);
  const out = new Map<string, string>();
  for (const [subject, username] of Object.entries(value)) {
    if (typeof username !== 'string' || !USERNAME.test(username)) {
      throw new LoginTicketConfigError(`${path}.${subject}`, 'must be a Console username (lowercase)');
    }
    out.set(subject, username);
  }
  return out;
}

function algorithmOf(key: KeyObject, path: string): LoginTicketAlgorithm {
  switch (key.asymmetricKeyType) {
    case 'ed25519': return 'EdDSA';
    case 'rsa': {
      const bits = key.asymmetricKeyDetails?.modulusLength ?? 0;
      if (bits < 2048) throw new LoginTicketConfigError(path, 'RSA keys need at least 2048 bits');
      return 'RS256';
    }
    case 'ec':
      if (key.asymmetricKeyDetails?.namedCurve === 'prime256v1') return 'ES256';
      throw new LoginTicketConfigError(path, 'EC keys must use the P-256 curve (ES256)');
    default:
      throw new LoginTicketConfigError(path, `unsupported key type ${String(key.asymmetricKeyType)} (use Ed25519, P-256 or RSA)`);
  }
}

function readKeyFile(file: string, path: string, projectRoot: string): string {
  const expanded = file === '~' || file.startsWith('~/') ? `${homedir()}${file.slice(1)}` : file;
  const absolute = isAbsolute(expanded) ? expanded : resolve(projectRoot, expanded);
  try {
    return readFileSync(absolute, 'utf8');
  } catch (error) {
    throw new LoginTicketConfigError(path, `cannot read ${absolute} (${error instanceof Error ? error.message : String(error)})`);
  }
}

function record(raw: unknown, path: string): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new LoginTicketConfigError(path, 'must be an object');
  return raw as Record<string, unknown>;
}

function requiredString(raw: unknown, path: string): string {
  if (typeof raw !== 'string' || !raw.trim()) throw new LoginTicketConfigError(path, 'must be a non-empty string');
  return raw.trim();
}

// ------------------------------------------------------------------ verification

/**
 * Verifies signature and claims; does not consume the ticket (the caller records `ticketId`
 * so it works only once) and does not look up the account.
 */
export function verifyLoginTicket(ticket: unknown, config: LoginTicketConfig, now: number = Date.now()): VerifiedLoginTicket {
  if (typeof ticket !== 'string' || !ticket || ticket.length > LOGIN_TICKET_MAX_LENGTH) throw new LoginTicketError('malformed');
  const parts = ticket.split('.');
  if (parts.length !== 3 || parts.some(part => !/^[A-Za-z0-9_-]*$/u.test(part)) || !parts[0] || !parts[1] || !parts[2]) {
    throw new LoginTicketError('malformed');
  }
  const header = decodeJson(parts[0]!);
  const claims = decodeJson(parts[1]!);
  if (header.typ !== undefined && typeof header.typ !== 'string') throw new LoginTicketError('malformed');
  if (header.crit !== undefined) throw new LoginTicketError('malformed');
  const alg = header.alg;
  const kid = header.kid;
  const iss = claims.iss;
  if (typeof alg !== 'string' || typeof iss !== 'string') throw new LoginTicketError('malformed');
  const candidates = config.issuers.filter(entry => entry.issuer === iss
    && entry.algorithm === alg
    && (entry.keyId === undefined || entry.keyId === kid));
  if (!candidates.length) throw new LoginTicketError('unknown_issuer');
  const signed = Buffer.from(`${parts[0]}.${parts[1]}`, 'ascii');
  const signature = Buffer.from(parts[2]!, 'base64url');
  const verified = candidates.filter(candidate => signatureValid(candidate, signed, signature));
  if (!verified.length) throw new LoginTicketError('bad_signature', candidates[0]!.name);
  // Entries may share a key and differ in audience / subjects: the first whose claims pass wins.
  let refusal: LoginTicketError | undefined;
  for (const entry of verified) {
    try {
      return checkClaims(entry, claims, now);
    } catch (error) {
      if (!(error instanceof LoginTicketError)) throw error;
      refusal ??= error;
    }
  }
  throw refusal!;
}

function checkClaims(entry: LoginTicketIssuerConfig, claims: Record<string, unknown>, now: number): VerifiedLoginTicket {
  const fail = (reason: LoginTicketRejection, subject?: string): never => { throw new LoginTicketError(reason, entry.name, subject); };
  const sub = typeof claims.sub === 'string' && claims.sub && claims.sub.length <= 256 ? claims.sub : fail('missing_claim');
  const jti = typeof claims.jti === 'string' && claims.jti && claims.jti.length <= 256 ? claims.jti : fail('missing_claim', sub);
  const exp = numericDate(claims.exp) ?? fail('missing_claim', sub);
  const iat = numericDate(claims.iat) ?? fail('missing_claim', sub);
  const nbf = claims.nbf === undefined ? undefined : numericDate(claims.nbf) ?? fail('malformed', sub);
  const seconds = now / 1000;
  if (exp <= seconds - LOGIN_TICKET_CLOCK_SKEW) fail('expired', sub);
  if (iat > seconds + LOGIN_TICKET_CLOCK_SKEW || (nbf !== undefined && nbf > seconds + LOGIN_TICKET_CLOCK_SKEW)) fail('not_yet_valid', sub);
  if (exp - iat > entry.maxAge || exp <= iat) fail('too_long_lived', sub);
  const aud = claims.aud;
  const audiences = typeof aud === 'string' ? [aud] : Array.isArray(aud) ? aud.filter((item): item is string => typeof item === 'string') : [];
  if (!audiences.includes(entry.audience)) fail('audience', sub);
  // Without `subjects`, `sub` must already be a Console username: no case folding or trimming,
  // so two issuer subjects never land on one account.
  const username = entry.subjects ? entry.subjects.get(sub) : USERNAME.test(sub) ? sub : undefined;
  if (!username) fail('unknown_subject', sub);
  return Object.freeze({
    issuer: entry.name,
    subject: sub,
    username: username!,
    ticketId: jti,
    expiresAt: Math.ceil((exp + LOGIN_TICKET_CLOCK_SKEW) * 1000),
  });
}

function signatureValid(entry: LoginTicketIssuerConfig, signed: Buffer, signature: Buffer): boolean {
  try {
    switch (entry.algorithm) {
      case 'HS256': {
        const expected = createHmac('sha256', entry.key as Buffer).update(signed).digest();
        return expected.length === signature.length && timingSafeEqual(expected, signature);
      }
      case 'EdDSA':
        return verifySignature(null, signed, entry.key as KeyObject, signature);
      case 'ES256':
        return signature.length === 64 && verifySignature('sha256', signed, { key: entry.key as KeyObject, dsaEncoding: 'ieee-p1363' }, signature);
      case 'RS256':
        return verifySignature('sha256', signed, entry.key as KeyObject, signature);
    }
  } catch {
    return false;
  }
  return false;
}

function decodeJson(part: string): Record<string, unknown> {
  try {
    const value = JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as unknown;
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch { /* fall through */ }
  throw new LoginTicketError('malformed');
}

function numericDate(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}
