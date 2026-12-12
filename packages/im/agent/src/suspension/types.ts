/**
 * First-class types and canonical hashing helpers for Phase 4B Turn Suspension.
 *
 * A suspended turn releases its Mailbox session lane and 60s foreground timer
 * while awaiting human approval, clarification, or a long-running delegated task.
 */

import { createHash, randomUUID } from 'node:crypto';

export const PROMPT_ID_PREFIX = 'prm_' as const;

/** Default suspension TTL (15 minutes) when neither `expiresAt` nor `ttlMs` is specified. */
export const DEFAULT_CONTINUATION_TTL_MS = 15 * 60 * 1000;

export type TurnSuspensionKind = 'approval' | 'clarification' | 'delegation';

export type TurnContinuationStatus = 'pending' | 'resolved' | 'expired' | 'canceled';

export type TurnContinuationActorKind = 'human' | 'agent' | 'system';

export type TurnContinuationResolutionSource = 'button' | 'text' | 'agent' | 'system' | 'task';

export interface TurnSuspensionOption {
  /** Optional explicit 1-based choice number; defaults to 1-based position in `options`. */
  readonly index?: number;
  /** Machine-readable option value submitted when selected. */
  readonly value: string;
  /** Human-readable display label shown on interactive cards or numbered text lists. */
  readonly label: string;
  /** Optional alternate words/aliases accepted when matching text replies. */
  readonly aliases?: readonly string[];
  /** Optional descriptive detail for this choice. */
  readonly description?: string;
  /** Optional semantic hint for approval/confirmation options. */
  readonly role?: 'approve' | 'reject' | 'neutral';
}

export interface TurnContinuationResolution {
  /** Normalized decision value (e.g. `'approve-once'`, `'reject'`, `'cancel'`, option value, or reply text). */
  readonly decision: string;
  /** Raw input text or callback payload submitted by the responder. */
  readonly rawInput?: string;
  /** Principal subjectId or actor id that supplied the resolution. */
  readonly resolvedBy?: string;
  /** Whether the resolver is a human principal, agent, or system component. */
  readonly actorKind?: TurnContinuationActorKind;
  /** Source through which the resolution arrived. */
  readonly source?: TurnContinuationResolutionSource;
  /** Optional structured result payload attached to the resolution. */
  readonly payload?: unknown;
}

/**
 * First-class descriptor of a suspended turn waiting outside the Mailbox lane.
 */
export interface TurnSuspension {
  /** Stable unique ID (`prm_<hex>`). */
  readonly promptId: string;
  /** Conversation session key whose Mailbox lane was released. */
  readonly sessionKey: string;
  /** Optional backing `AgentTask` ID (Phase 5 cross-layer `input-required` bubbling). */
  readonly taskId?: string;
  /** Optional parent task ID for hierarchical task bubbling. */
  readonly parentTaskId?: string;
  /** Category of the suspension. */
  readonly kind: TurnSuspensionKind;
  /** Whether only a human may resolve this suspension (vs parent/system agent). */
  readonly humanOnly: boolean;
  /** Optional principal subjectId restriction for who may answer. */
  readonly requesterSubjectId?: string;
  /** SHA-256 hex digest of the suspended action/question payload (anti-replay/tamper). */
  readonly payloadHash: string;
  /** Human-readable prompt summary. */
  readonly summary: string;
  /** Optional numbered/named choices for approval or selection cards. */
  readonly options?: readonly TurnSuspensionOption[];
  /** Optional link to a `TurnCheckpointStore` checkpoint if present. */
  readonly checkpointId?: string;
  /** Optional structured action/question payload covered by `payloadHash`. */
  readonly payload?: unknown;
}

/**
 * Durable continuation lifecycle record persisted across lane release, HMR, and restart.
 */
export interface TurnContinuation extends TurnSuspension {
  readonly status: TurnContinuationStatus;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly resolvedAt?: number;
  readonly resolution?: TurnContinuationResolution;
  readonly cancelReason?: string;
}

export interface SuspendTurnInput {
  /** Optional deterministic promptId (must be unique; defaults to `prm_<uuidHex>`). */
  readonly promptId?: string;
  readonly sessionKey: string;
  readonly taskId?: string;
  readonly parentTaskId?: string;
  readonly kind: TurnSuspensionKind;
  /** Defaults to `true` for `'approval' | 'clarification'` and `false` for `'delegation'`. */
  readonly humanOnly?: boolean;
  readonly requesterSubjectId?: string;
  /** Action/question payload hashed into `payloadHash`. */
  readonly payload?: unknown;
  /** Optional pre-computed SHA-256 hex digest; computed deterministically when omitted. */
  readonly payloadHash?: string;
  readonly summary: string;
  readonly options?: readonly TurnSuspensionOption[];
  readonly checkpointId?: string;
  /** TTL in ms when `expiresAt` is omitted. Defaults to {@link DEFAULT_CONTINUATION_TTL_MS}. */
  readonly ttlMs?: number;
  /** Explicit expiration timestamp (epoch ms). Overrides `ttlMs`. */
  readonly expiresAt?: number;
  /** Optional creation timestamp override (mainly for deterministic tests). */
  readonly createdAt?: number;
}

export interface ResolveTurnContinuationInput {
  readonly decision: string;
  readonly rawInput?: string;
  readonly resolvedBy?: string;
  /** Alias for `resolvedBy` when resolving from an inbound principal subject. */
  readonly subjectId?: string;
  readonly actorKind?: TurnContinuationActorKind;
  readonly source?: TurnContinuationResolutionSource;
  readonly payload?: unknown;
  /** Optional anti-replay check: if provided, must equal `continuation.payloadHash`. */
  readonly expectedPayloadHash?: string;
  /** Optional timestamp override for deterministic tests. */
  readonly now?: number;
}

export type ResolveContinuationFailureReason =
  | 'not_found'
  | 'already_resolved'
  | 'expired'
  | 'canceled'
  | 'unauthorized';

export type ResolveContinuationResult =
  | Readonly<{ ok: true; continuation: TurnContinuation }>
  | Readonly<{ ok: false; reason: ResolveContinuationFailureReason; continuation?: TurnContinuation }>;

export type CancelContinuationFailureReason =
  | 'not_found'
  | 'already_resolved'
  | 'expired'
  | 'canceled'
  | 'unauthorized';

export interface CancelContinuationAuth {
  readonly subjectId?: string;
  readonly actorKind?: TurnContinuationActorKind | 'system';
}

export type CancelContinuationResult =
  | Readonly<{ ok: true; continuation: TurnContinuation }>
  | Readonly<{ ok: false; reason: CancelContinuationFailureReason; continuation?: TurnContinuation }>;

export interface HydrateContinuationsResult {
  readonly loaded: number;
  readonly pending: number;
  readonly expired: number;
}

export interface ContinuationPersistenceAdapter {
  save(continuation: TurnContinuation): Promise<void> | void;
  loadAll(): Promise<readonly TurnContinuation[]> | readonly TurnContinuation[];
  delete(promptId: string): Promise<void> | void;
  pruneExpired(nowMs: number): Promise<number | void> | number | void;
}

export interface TurnContinuationStoreOptions {
  readonly adapter?: ContinuationPersistenceAdapter;
  readonly defaultTtlMs?: number;
  readonly now?: () => number;
}

export interface SuspensionPayloadHashInput {
  readonly sessionKey: string;
  readonly kind: TurnSuspensionKind;
  readonly summary: string;
  readonly humanOnly: boolean;
  readonly requesterSubjectId?: string;
  readonly taskId?: string;
  readonly parentTaskId?: string;
  readonly options?: readonly TurnSuspensionOption[];
  readonly payload?: unknown;
}

/** Generate a stable unique `prm_...` prompt identifier without mutable module state. */
export function generatePromptId(): string {
  return `${PROMPT_ID_PREFIX}${randomUUID().replace(/-/g, '')}`;
}

/**
 * Deterministic key-sorted JSON serialization (`undefined` object properties omitted,
 * `undefined` array elements coerced to `null` to match `JSON.stringify`).
 */
export function canonicalSuspensionJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'null';
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalSuspensionJson(item === undefined ? null : item)).join(',')}]`;
  }
  if (value instanceof Date) {
    return JSON.stringify(value.toISOString());
  }
  const record = value as Record<string, unknown>;
  const entries = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalSuspensionJson(record[key])}`);
  return `{${entries.join(',')}}`;
}

/** Compute a deterministic SHA-256 hex digest over the suspended prompt/action envelope. */
export function computeSuspensionPayloadHash(input: SuspensionPayloadHashInput): string {
  const canonical = canonicalSuspensionJson({
    sessionKey: input.sessionKey,
    kind: input.kind,
    summary: input.summary,
    humanOnly: input.humanOnly,
    requesterSubjectId: input.requesterSubjectId ?? null,
    taskId: input.taskId ?? null,
    parentTaskId: input.parentTaskId ?? null,
    options: input.options ?? null,
    payload: input.payload ?? null,
  });
  return createHash('sha256').update(`zhin-turn-suspension/v1\n${canonical}`).digest('hex');
}
