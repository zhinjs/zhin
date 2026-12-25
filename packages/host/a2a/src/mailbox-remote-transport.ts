/**
 * ADR 0048 §3.6 (H5) — Cross-process A2A Remote Mailbox transport.
 *
 * Carries a serialized `Mail` envelope, attenuated `Authority`, and carved-out
 * `BudgetAmounts` across process boundaries with HMAC-SHA256 signature
 * verification, replay protection, and Bearer authentication.
 *
 * Every envelope names the receivers it is meant for (`mail.a2aAudience`). A receiver that is not
 * among them answers 409 with its own signed id, does not act on the Mail, and the sender signs a
 * new envelope for it. The field sits inside `mail` because every version signs the whole Mail:
 * it cannot be removed, and older receivers ignore it. Envelopes without it come from older
 * senders and are still accepted.
 */
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  BUDGET_KEYS,
  TRUST_LEVELS,
  resolveRemoteAuthorityCeiling,
  type ActorId,
  type AgentCeiling,
  type BudgetAmounts,
  type Mail,
  type RemoteAuthorityCeiling,
  type RemoteMailResult,
  type RemoteMailTransport,
  type TrustLevel,
} from '@zhin.js/harness';
import { HttpBodyError, jsonResponse, readJsonBody, type HttpRouteHost } from '@zhin.js/http/contract';
import type { AgentHostPort } from '@zhin.js/agent/runtime';
import { extractBearerToken, timingSafeEqualString } from './auth.js';
import { A2AMailboxNonceCache, sharedMailboxNonceCache, type A2AMailboxNonceClaim } from './mailbox-nonce-cache.js';
import {
  intersectServerNetworkPolicies,
  resolveInboundToolScope,
  resolveMailboxTurnNetworkPolicy,
  wallTimeSignal,
  type A2aServerNetworkPolicy,
} from './propagation.js';

export const DEFAULT_A2A_MAILBOX_PATH = '/a2a/mailbox';
const DEFAULT_MAX_BODY_BYTES = 262_144;
const DEFAULT_MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;
/** Deepest nesting a signed payload may have; canonicalization is recursive. */
const MAX_ENVELOPE_DEPTH = 128;
/** Receiver ids remembered per peer URL: more than one only behind a load balancer or after restarts. */
const MAX_PEER_AUDIENCES = 8;

export interface A2AMailboxPeerConfig {
  readonly actor?: ActorId;
  readonly name?: ActorId;
  readonly url: string;
  readonly token?: string;
  readonly secret?: string;
  readonly timeoutMs?: number;
  readonly authorityCeiling?: AgentCeiling | RemoteAuthorityCeiling;
}

export interface RuntimeA2aMailboxConfig {
  readonly enabled?: boolean;
  readonly path?: string;
  readonly secret?: string;
  readonly maxBodyBytes?: number;
  readonly peers?: readonly A2AMailboxPeerConfig[];
  readonly networkPolicy?: A2aServerNetworkPolicy;
}

export interface A2AMailboxUnsignedPayload {
  readonly mail: Mail;
  readonly grantedBudget: BudgetAmounts;
  readonly timestamp: number;
  readonly nonce: string;
}

export interface A2AMailboxEnvelope extends A2AMailboxUnsignedPayload {
  readonly signature: string;
}

export type A2AMailboxInboundHandler = (
  mail: Mail,
  grantedBudget: BudgetAmounts,
) => Promise<RemoteMailResult>;

export interface A2AMailboxTransportOptions {
  readonly peers?: readonly A2AMailboxPeerConfig[];
  readonly secret?: string;
  readonly token?: string;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => number;
  readonly maxClockSkewMs?: number;
  readonly onReceive?: A2AMailboxInboundHandler;
  /** Replay protection; defaults to an in-memory cache owned by this transport. */
  readonly nonceCache?: A2AMailboxNonceCache;
  readonly warn?: (message: string) => void;
}

export interface InstallRuntimeA2aMailboxOptions {
  readonly http: HttpRouteHost;
  readonly agentHost?: AgentHostPort;
  readonly config?: RuntimeA2aMailboxConfig;
  /**
   * Dedicated mailbox Bearer, used in both directions. While it is unset, the signing secret is
   * accepted as Bearer (and sent to peers without a `token`).
   */
  readonly fallbackToken?: string;
  /** `a2a.token`: also accepted as inbound Bearer. Never sent to peers. */
  readonly protocolToken?: string;
  /** Shared Host credential check (ADR 0049): API tokens with `a2a.access`. Inbound only. */
  readonly authenticateBearer?: (token: string, request: Request, remoteAddress?: string, principal?: unknown) => Promise<boolean>;
  /** File that keeps seen nonces across hot reloads and restarts; in memory when unset. */
  readonly nonceFile?: string;
  readonly warn?: (message: string) => void;
  readonly production?: boolean;
  readonly onReceive?: A2AMailboxInboundHandler;
  readonly now?: () => number;
  readonly networkPolicy?: A2aServerNetworkPolicy;
}

export interface RuntimeA2aMailboxInstallation {
  readonly transport: A2AMailboxTransport;
  readonly dispose: () => void;
}

class EnvelopeDepthError extends Error {
  constructor() {
    super(`A2A Mailbox envelope is nested deeper than ${MAX_ENVELOPE_DEPTH} levels`);
    this.name = 'EnvelopeDepthError';
  }
}

function canonicalizeJson(value: unknown, depth = 0): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (depth >= MAX_ENVELOPE_DEPTH) throw new EnvelopeDepthError();
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item, depth + 1)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalizeJson(v, depth + 1)}`).join(',')}}`;
}

export function signMailboxEnvelope(payload: A2AMailboxUnsignedPayload, secret: string): string {
  if (!secret) {
    throw new Error('A2A Mailbox signing requires a non-empty secret');
  }
  return signCanonical({
    mail: payload.mail,
    grantedBudget: payload.grantedBudget,
    timestamp: payload.timestamp,
    nonce: payload.nonce,
  }, secret);
}

function signCanonical(value: unknown, secret: string): string {
  return `sha256=${createHmac('sha256', secret).update(canonicalizeJson(value), 'utf8').digest('hex')}`;
}

function signaturesMatch(actual: string, expected: string): boolean {
  const actualBuf = Buffer.from(actual, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  return actualBuf.length === expectedBuf.length && timingSafeEqual(actualBuf, expectedBuf);
}

/** Proves that the answer to envelope `nonce` comes from a holder of the secret. */
function signAudience(audience: string, nonce: string, secret: string): string {
  return signCanonical({ purpose: 'a2a-mailbox-audience', audience, nonce }, secret);
}

/** The receiver id in a 409 answer, or undefined when the answer is not a genuine one. */
function readAudienceAnswer(
  body: Record<string, unknown> | null,
  nonce: string,
  secret: string,
): string | undefined {
  const { audience, audienceSignature } = body ?? {};
  if (typeof audience !== 'string' || !audience || typeof audienceSignature !== 'string') return undefined;
  return signaturesMatch(audienceSignature, signAudience(audience, nonce, secret)) ? audience : undefined;
}

/** A Mail as it travels: `a2aAudience` lists the ids of the receivers that may act on it. */
type AddressedMail = Mail & { readonly a2aAudience?: unknown };

function isTrustLevel(value: unknown): value is TrustLevel {
  return typeof value === 'string' && (TRUST_LEVELS as readonly string[]).includes(value);
}

function trustIndex(level: TrustLevel): number {
  return TRUST_LEVELS.indexOf(level);
}

function validateBudgetAmounts(value: unknown): value is BudgetAmounts {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  for (const key of BUDGET_KEYS) {
    const amount = record[key];
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) {
      return false;
    }
  }
  return true;
}

function validateMailEnvelope(value: unknown): value is Mail {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const mail = value as Record<string, unknown>;
  if (typeof mail.id !== 'string' || !mail.id.trim()) return false;
  if (typeof mail.kind !== 'string' || !mail.kind.trim()) return false;
  if (typeof mail.engagementId !== 'string' || !mail.engagementId.trim()) return false;
  if (typeof mail.to !== 'string' || !mail.to.trim()) return false;
  if (typeof mail.grantId !== 'string' || !mail.grantId.trim()) return false;
  if (typeof mail.createdAt !== 'number' || !Number.isFinite(mail.createdAt)) return false;
  if (!mail.from || typeof mail.from !== 'object') return false;
  if (!mail.body || typeof mail.body !== 'object') return false;
  const authority = mail.authority as Record<string, unknown> | undefined;
  if (!authority || typeof authority !== 'object') return false;
  const principal = authority.principal as Record<string, unknown> | undefined;
  if (!principal || typeof principal !== 'object') return false;
  if (typeof principal.id !== 'string' || !principal.id.trim()) return false;
  if (!isTrustLevel(principal.trust) || !isTrustLevel(authority.trust)) return false;
  // Invariant 1: effective authority trust must never exceed principal trust.
  if (trustIndex(authority.trust) > trustIndex(principal.trust)) return false;
  return true;
}

function capConsumedBudget(
  consumed: Partial<BudgetAmounts> | undefined,
  granted: BudgetAmounts,
): Partial<BudgetAmounts> | undefined {
  if (!consumed) return undefined;
  const out: Partial<Record<keyof BudgetAmounts, number>> = {};
  for (const key of BUDGET_KEYS) {
    const raw = consumed[key];
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
      out[key] = Math.min(raw, granted[key]);
    }
  }
  return Object.freeze(out);
}

function claimNonce(
  seen: Set<string> | A2AMailboxNonceCache,
  nonce: string,
  expiresAt: number,
  now: number,
): A2AMailboxNonceClaim {
  if (!(seen instanceof Set)) return seen.claim(nonce, expiresAt, now);
  if (seen.has(nonce)) return 'replayed';
  seen.add(nonce);
  return 'accepted';
}

export type VerifyMailboxEnvelopeResult =
  | { readonly ok: true; readonly mail: Mail; readonly grantedBudget: BudgetAmounts }
  | { readonly ok: false; readonly status: 400 | 401 | 403 | 409 | 503; readonly error: string };

export function verifyMailboxEnvelope(
  raw: unknown,
  secret: string,
  options: {
    readonly headerSignature?: string;
    readonly now?: number;
    readonly maxClockSkewMs?: number;
    /** Replay protection. A plain Set is never trimmed here: its owner bounds its lifetime. */
    readonly seenNonces?: Set<string> | A2AMailboxNonceCache;
    /** Id of this receiver; defaults to that of an `A2AMailboxNonceCache`. Unchecked when there is none. */
    readonly audience?: string;
  } = {},
): VerifyMailboxEnvelopeResult {
  if (!secret) {
    return { ok: false, status: 401, error: 'A2A Mailbox secret is not configured' };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, status: 400, error: 'Invalid A2A Mailbox envelope' };
  }
  const envelope = raw as Record<string, unknown>;
  const signature = typeof options.headerSignature === 'string' && options.headerSignature.trim()
    ? options.headerSignature.trim()
    : typeof envelope.signature === 'string'
      ? envelope.signature.trim()
      : '';
  if (!signature.startsWith('sha256=')) {
    return { ok: false, status: 401, error: 'Missing or malformed A2A Mailbox signature' };
  }
  const timestamp = envelope.timestamp;
  const nonce = envelope.nonce;
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || typeof nonce !== 'string' || !nonce.trim()) {
    return { ok: false, status: 400, error: 'Missing timestamp or nonce in A2A Mailbox envelope' };
  }
  const now = options.now ?? Date.now();
  const maxSkew = options.maxClockSkewMs ?? DEFAULT_MAX_CLOCK_SKEW_MS;
  if (Math.abs(now - timestamp) > maxSkew) {
    return { ok: false, status: 401, error: 'A2A Mailbox envelope timestamp outside allowed skew window' };
  }
  if (!validateMailEnvelope(envelope.mail)) {
    return { ok: false, status: 403, error: 'Invalid or unattenuated Mail authority in A2A Mailbox envelope' };
  }
  if (!validateBudgetAmounts(envelope.grantedBudget)) {
    return { ok: false, status: 400, error: 'Invalid grantedBudget in A2A Mailbox envelope' };
  }
  let expected: string;
  try {
    expected = signMailboxEnvelope(
      {
        mail: envelope.mail,
        grantedBudget: envelope.grantedBudget,
        timestamp,
        nonce,
      },
      secret,
    );
  } catch (error) {
    if (!(error instanceof EnvelopeDepthError)) throw error;
    return { ok: false, status: 400, error: error.message };
  }
  if (!signaturesMatch(signature, expected)) {
    return { ok: false, status: 401, error: 'A2A Mailbox signature verification failed' };
  }
  const { a2aAudience, ...mail } = envelope.mail as AddressedMail;
  const audience = options.audience
    ?? (options.seenNonces instanceof Set ? undefined : options.seenNonces?.audience);
  if (audience !== undefined && a2aAudience !== undefined
    && !(Array.isArray(a2aAudience) && a2aAudience.includes(audience))) {
    return { ok: false, status: 409, error: 'A2A Mailbox envelope is not addressed to this receiver' };
  }
  if (options.seenNonces) {
    const claim = claimNonce(options.seenNonces, nonce, timestamp + maxSkew, now);
    if (claim === 'replayed') {
      return { ok: false, status: 401, error: 'Replayed A2A Mailbox nonce rejected' };
    }
    if (claim === 'full') {
      return { ok: false, status: 503, error: 'A2A Mailbox is receiving too many envelopes, retry later' };
    }
  }
  return {
    ok: true,
    mail,
    grantedBudget: envelope.grantedBudget,
  };
}

export class A2AMailboxTransport implements RemoteMailTransport {
  readonly #peers = new Map<string, A2AMailboxPeerConfig>();
  readonly #secret: string;
  readonly #token: string;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  readonly #maxClockSkewMs: number;
  readonly #nonceCache: A2AMailboxNonceCache;
  readonly #warn?: (message: string) => void;
  /** Receiver ids learned from each peer URL, oldest first. */
  readonly #audiences = new Map<string, readonly string[]>();
  #warnedUnaddressed = false;
  #onReceive?: A2AMailboxInboundHandler;

  constructor(options: A2AMailboxTransportOptions = {}) {
    for (const peer of options.peers ?? []) {
      const actor = (peer.actor ?? peer.name ?? '').trim();
      if (actor && peer.url.trim()) {
        this.#peers.set(actor, Object.freeze({ ...peer, actor, url: peer.url.trim() }));
      }
    }
    // `||`: an empty string means "not configured" and must fall through.
    this.#secret = options.secret || options.token || '';
    // Not `options.secret`: a peer with its own secret must never be sent this Host's one.
    this.#token = options.token || '';
    this.#nonceCache = options.nonceCache ?? new A2AMailboxNonceCache();
    this.#fetch = options.fetchImpl ?? globalThis.fetch;
    this.#now = options.now ?? Date.now;
    this.#maxClockSkewMs = options.maxClockSkewMs ?? DEFAULT_MAX_CLOCK_SKEW_MS;
    this.#onReceive = options.onReceive;
    this.#warn = options.warn;
  }

  setInboundHandler(handler: A2AMailboxInboundHandler): void {
    this.#onReceive = handler;
  }

  canRoute(target: ActorId): boolean {
    return this.#resolvePeer(target) !== undefined;
  }

  ceilingOf(target: ActorId): RemoteAuthorityCeiling | undefined {
    const peer = this.#resolvePeer(target);
    if (!peer) return undefined;
    const base = peer.actor ?? peer.name ?? target;
    const resolved = resolveRemoteAuthorityCeiling(base, peer.authorityCeiling);
    if (peer.authorityCeiling?.acceptsFrom !== undefined) {
      return resolved;
    }
    const { acceptsFrom: _omitted, ...withoutAcceptsFrom } = resolved;
    return Object.freeze(withoutAcceptsFrom);
  }

  hasPeer(target: ActorId): boolean {
    return this.canRoute(target);
  }

  async send(mail: Mail, grantedBudget: BudgetAmounts): Promise<RemoteMailResult> {
    const peer = this.#resolvePeer(mail.to);
    if (!peer) {
      return {
        status: 'rejected',
        content: `No remote A2A mailbox peer configured for actor "${mail.to}"`,
      };
    }
    const secret = peer.secret || this.#secret || peer.token || this.#token;
    if (!secret) {
      return {
        status: 'rejected',
        content: `Remote A2A mailbox peer "${peer.actor}" is missing signing secret`,
      };
    }
    const controller = new AbortController();
    const timeoutMs = peer.timeoutMs ?? Math.max(1_000, grantedBudget.wallMs || 30_000);
    const timer = setTimeout(() => controller.abort(new Error('A2A Mailbox request timed out')), timeoutMs);
    timer.unref?.();

    try {
      let { nonce, response, body } = await this.#post(peer, mail, grantedBudget, secret, controller.signal);
      // The receiver has not acted on the Mail: address it to the id it gave and send it again.
      for (let retries = 0; response.status === 409 && retries < MAX_PEER_AUDIENCES; retries += 1) {
        const audience = readAudienceAnswer(body, nonce, secret);
        if (audience === undefined) break;
        const known = (this.#audiences.get(peer.url) ?? []).filter((id) => id !== audience);
        this.#audiences.set(peer.url, [...known, audience].slice(-MAX_PEER_AUDIENCES));
        ({ nonce, response, body } = await this.#post(peer, mail, grantedBudget, secret, controller.signal));
      }
      if (!response.ok || !body) {
        const errorText = typeof body?.error === 'string'
          ? body.error
          : `Remote A2A mailbox returned HTTP ${response.status}`;
        return {
          status: response.status === 499 ? 'cancelled' : 'rejected',
          content: errorText,
        };
      }
      const status = body.status === 'completed' || body.status === 'cancelled' || body.status === 'rejected'
        ? body.status
        : 'rejected';
      const content = typeof body.content === 'string' ? body.content : '';
      const consumed = capConsumedBudget(
        body.consumed as Partial<BudgetAmounts> | undefined,
        grantedBudget,
      );
      return Object.freeze({
        status,
        content,
        ...(consumed ? { consumed } : {}),
      });
    } catch (error) {
      if (controller.signal.aborted) {
        return {
          status: 'cancelled',
          content: error instanceof Error ? error.message : 'A2A Mailbox request aborted',
        };
      }
      return {
        status: 'rejected',
        content: error instanceof Error ? error.message : String(error),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async #post(
    peer: A2AMailboxPeerConfig,
    mail: Mail,
    grantedBudget: BudgetAmounts,
    secret: string,
    signal: AbortSignal,
  ): Promise<{
    readonly nonce: string;
    readonly response: Response;
    readonly body: Record<string, unknown> | null;
  }> {
    // An empty list on first contact: a receiver that checks it answers with its id.
    const addressed: AddressedMail = { ...mail, a2aAudience: this.#audiences.get(peer.url) ?? [] };
    const nonce = randomUUID();
    const unsignedPayload: A2AMailboxUnsignedPayload = {
      mail: addressed,
      grantedBudget,
      timestamp: this.#now(),
      nonce,
    };
    const signature = signMailboxEnvelope(unsignedPayload, secret);
    const envelope: A2AMailboxEnvelope = { ...unsignedPayload, signature };
    const response = await this.#fetch(peer.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'x-zhin-mailbox-signature': signature,
        // The signing secret is the last resort: receivers that only know the secret still expect it.
        authorization: `Bearer ${peer.token || this.#token || secret}`,
      },
      body: JSON.stringify(envelope),
      redirect: 'manual',
      signal,
    });
    return { nonce, response, body: (await response.json().catch(() => null)) as Record<string, unknown> | null };
  }

  async receiveEnvelope(
    rawEnvelope: unknown,
    options: { readonly headerSignature?: string } = {},
  ): Promise<{
    readonly httpStatus: number;
    readonly body: RemoteMailResult | {
      readonly error: string;
      readonly audience?: string;
      readonly audienceSignature?: string;
    };
  }> {
    const verified = verifyMailboxEnvelope(rawEnvelope, this.#secret, {
      headerSignature: options.headerSignature,
      now: this.#now(),
      maxClockSkewMs: this.#maxClockSkewMs,
      seenNonces: this.#nonceCache,
    });
    if (!verified.ok) {
      const { audience } = this.#nonceCache;
      return {
        httpStatus: verified.status,
        body: {
          error: verified.error,
          ...(verified.status === 409 ? {
            audience,
            // 409 comes after the signature check, so the nonce is a string.
            audienceSignature: signAudience(audience, (rawEnvelope as { nonce: string }).nonce, this.#secret),
          } : {}),
        },
      };
    }
    if (!this.#warnedUnaddressed && (rawEnvelope as { mail: AddressedMail }).mail.a2aAudience === undefined) {
      this.#warnedUnaddressed = true;
      this.#warn?.(
        'A2A Mailbox accepted an envelope that does not name its receiver. The sending Host runs an older version; '
        + 'upgrade every Host that shares this a2a.mailbox.secret.',
      );
    }
    if (!this.#onReceive) {
      return {
        httpStatus: 503,
        body: { error: 'A2A Mailbox inbound handler is not ready' },
      };
    }
    try {
      const result = await this.#onReceive(verified.mail, verified.grantedBudget);
      const consumed = capConsumedBudget(result.consumed, verified.grantedBudget);
      return {
        httpStatus: 200,
        body: Object.freeze({
          status: result.status,
          content: result.content,
          ...(consumed ? { consumed } : {}),
        }),
      };
    } catch (error) {
      return {
        httpStatus: 200,
        body: {
          status: 'rejected',
          content: error instanceof Error ? error.message : String(error),
        },
      };
    }
  }

  #resolvePeer(target: ActorId): A2AMailboxPeerConfig | undefined {
    const direct = this.#peers.get(target);
    if (direct) return direct;
    const hash = target.indexOf('#');
    if (hash > 0) {
      return this.#peers.get(target.slice(0, hash));
    }
    return undefined;
  }
}

function mailPromptText(mail: Mail): string {
  switch (mail.body.kind) {
    case 'ask':
      return mail.body.question;
    case 'delegate':
      return mail.body.deliverable
        ? `${mail.body.brief}\n\nDeliverable: ${mail.body.deliverable}`
        : mail.body.brief;
    case 'tell':
      return mail.body.content;
    case 'human':
      return mail.body.text;
    case 'timer':
      return mail.body.content;
    default:
      return JSON.stringify(mail.body);
  }
}

/** Host role of every inbound remote Mail turn (ADR 0065 §3.6). */
const REMOTE_MAIL_ROLE = 'user';

function createAgentHostInboundHandler(
  agentHost: AgentHostPort,
  serverNetworkPolicy?: A2aServerNetworkPolicy,
): A2AMailboxInboundHandler {
  return async (mail, grantedBudget) => {
    if (grantedBudget.modelCalls <= 0 || grantedBudget.tokens <= 0 || grantedBudget.wallMs <= 0) {
      return { status: 'rejected', content: 'Agent budget exceeded: no budget left', consumed: { modelCalls: 0, tokens: 0 } };
    }
    const bindingName = mail.to.includes('#') ? mail.to.slice(0, mail.to.indexOf('#')) : mail.to;
    const networkPolicy = resolveMailboxTurnNetworkPolicy(mail.authority.egress, serverNetworkPolicy);
    const outcome = await agentHost.protocol.execute(bindingName, {
      identity: {
        turnId: `a2a-mail:${mail.id}`,
        traceId: `engagement:${mail.engagementId}`,
      },
      origin: {
        kind: 'a2a',
        platform: 'a2a',
        endpoint: bindingName,
        scope: 'private',
        sceneId: mail.engagementId,
      },
      // ADR 0065 §3.6: a remote Mail is a `user`, whatever trust the peer declares. The peer's
      // signature proves who sent it, not a chat role here; no chat role, no `trusted` permits.
      principal: {
        subjectId: mail.authority.principal.id,
        roles: [REMOTE_MAIL_ROLE],
      },
      session: {
        key: `a2a:engagement:${mail.engagementId}:${mail.to}`,
      },
      input: {
        text: mailPromptText(mail),
        metadata: {
          a2aMail: {
            mailId: mail.id,
            engagementId: mail.engagementId,
            kind: mail.kind,
            authority: mail.authority,
            grantedBudget,
          },
        },
      },
      policy: {
        permissions: [REMOTE_MAIL_ROLE],
        unattended: true,
        network: networkPolicy,
        // Enforced by the Agent runtime: only these tools exist in the turn, and no model request or
        // side-effect call is made beyond the grant.
        allowance: {
          tools: resolveInboundToolScope(mail.authority.tools),
          budget: {
            modelCalls: grantedBudget.modelCalls,
            tokens: grantedBudget.tokens,
            sideEffects: grantedBudget.sideEffects,
          },
        },
      },
      ports: {},
      intent: { kind: 'new' },
      signal: wallTimeSignal(grantedBudget.wallMs),
    } as never);

    const consumed = outcome.allowanceUse ?? { modelCalls: 1, tokens: outcome.usage?.total_tokens ?? 0 };
    if (outcome.status !== 'completed') {
      const errorText = outcome.status === 'failed'
        ? outcome.error.message
        : outcome.status === 'cancelled'
          ? outcome.reason
          : `Agent budget exceeded: ${outcome.budget}`;
      return {
        status: outcome.status === 'cancelled' ? 'cancelled' : 'rejected',
        content: errorText,
        consumed,
      };
    }

    const text = outcome.output
      .filter((item): item is { readonly type: 'text'; readonly content: string } => item.type === 'text')
      .map((item) => item.content)
      .join('\n')
      .trim();

    return {
      status: 'completed',
      content: text,
      consumed,
    };
  };
}

export function installRuntimeA2aMailbox(
  options: InstallRuntimeA2aMailboxOptions,
): RuntimeA2aMailboxInstallation {
  const config = options.config;
  const secret = config?.secret || options.fallbackToken || '';
  if (options.production === true && config?.enabled !== false && !secret) {
    throw new Error('A2A Mailbox requires a2a.mailbox.secret in production');
  }
  const serverNetworkPolicy = intersectServerNetworkPolicies(options.networkPolicy, config?.networkPolicy);
  const onReceive = options.onReceive
    ?? (options.agentHost ? createAgentHostInboundHandler(options.agentHost, serverNetworkPolicy) : undefined);
  const transport = new A2AMailboxTransport({
    peers: config?.peers,
    secret,
    token: options.fallbackToken,
    now: options.now,
    onReceive,
    warn: options.warn,
    ...(options.nonceFile ? { nonceCache: sharedMailboxNonceCache(options.nonceFile, options.warn) } : {}),
  });

  if (config?.enabled === false) {
    return { transport, dispose: () => undefined };
  }

  const routePath = normalizeMailboxPath(config?.path ?? DEFAULT_A2A_MAILBOX_PATH);
  const maxBodyBytes = typeof config?.maxBodyBytes === 'number' && config.maxBodyBytes > 0
    ? config.maxBodyBytes
    : DEFAULT_MAX_BODY_BYTES;
  const staticTokens = [options.fallbackToken || secret, options.protocolToken ?? ''];
  if (!options.fallbackToken) {
    const withoutToken = (config?.peers ?? []).filter((peer) => !peer.token).map((peer) => peer.actor ?? peer.name);
    if (withoutToken.length > 0) {
      options.warn?.(
        `A2A Mailbox peers without a token are sent the signing secret as Bearer: ${withoutToken.join(', ')}. `
        + 'Set a2a.mailbox.peers[].token to an API token (a2a.access) or the a2a.token of that peer, once that Host '
        + 'runs a version whose mailbox accepts them.',
      );
    }
  }

  const unregister = options.http.route('POST', routePath, async (request, { remoteAddress, principal }) => {
    const bearer = extractBearerToken(request);
    const authenticated = bearer !== '' && (
      staticTokens.some((token) => timingSafeEqualString(token, bearer))
      || await options.authenticateBearer?.(bearer, request, remoteAddress, principal).catch(() => false) === true
    );
    if (!authenticated) {
      return jsonResponse(401, { error: 'Unauthorized - Bearer token required' });
    }
    let rawBody: unknown;
    try {
      // Drains an oversized body before failing, so the 413 reaches the client.
      rawBody = await readJsonBody(request, { limit: maxBodyBytes });
    } catch (error) {
      if (!(error instanceof HttpBodyError)) throw error;
      return jsonResponse(error.statusCode, { error: error.message });
    }
    if (rawBody === undefined) {
      return jsonResponse(400, { error: 'Invalid JSON body' });
    }
    const headerSignature = request.headers.get('x-zhin-mailbox-signature') ?? undefined;
    const result = await transport.receiveEnvelope(rawBody, { headerSignature });
    return jsonResponse(result.httpStatus, result.body);
  }, { summary: 'A2A Remote Mailbox transport (ADR 0048 §3.6)', tags: ['a2a', 'mailbox'] });

  return {
    transport,
    dispose: () => {
      unregister();
    },
  };
}


function normalizeMailboxPath(path: string): string {
  const trimmed = path.trim();
  if (!trimmed) return DEFAULT_A2A_MAILBOX_PATH;
  const leading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  let end = leading.length;
  while (end > 0 && leading.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return end > 0 ? leading.slice(0, end) : DEFAULT_A2A_MAILBOX_PATH;
}
