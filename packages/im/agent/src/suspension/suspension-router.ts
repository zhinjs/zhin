/**
 * Inbound suspension router for matching callbacks or text replies to suspended
 * turns without spamming unrelated group messages when prompts expire.
 */

import { isCancelWord } from '@zhin.js/core';
import type { TurnContinuationStore } from './continuation-store.js';
import type {
  TurnContinuation,
  TurnContinuationActorKind,
  TurnSuspensionKind,
  TurnSuspensionOption,
} from './types.js';

export interface MatchInboundContinuationInput {
  readonly sessionKey: string;
  readonly text?: string;
  readonly promptId?: string;
  readonly subjectId?: string;
  /** Optional explicit decision payload (e.g. from a structured button callback). */
  readonly decision?: string;
  /** Responder principal kind (defaults to `'human'`). */
  readonly actorKind?: TurnContinuationActorKind;
  /** Optional payloadHash assertion to verify callback integrity. */
  readonly payloadHash?: string;
  /**
   * When true and `promptId` is omitted on a prompt without `options`, non-empty text
   * is accepted as a free-form reply. Defaults to `false` to prevent hijacking group chats.
   */
  readonly allowFreeText?: boolean;
  /** Optional timestamp override for deterministic tests. */
  readonly now?: number;
}

export type InboundContinuationDecision =
  | Readonly<{
      kind: 'option';
      value: string;
      label: string;
      optionIndex: number;
      option: TurnSuspensionOption;
      rawInput: string;
    }>
  | Readonly<{
      kind: 'cancel';
      value: 'cancel';
      rawInput: string;
    }>
  | Readonly<{
      kind: 'text';
      value: string;
      rawInput: string;
    }>;

/** Normalized payload ready to enqueue a `kind: 'resume'` turn on the Mailbox. */
export interface ResumeTurnDescriptor {
  readonly kind: 'resume';
  readonly sessionKey: string;
  readonly promptId: string;
  readonly payloadHash: string;
  readonly suspensionKind: TurnSuspensionKind;
  readonly decision: InboundContinuationDecision;
  readonly taskId?: string;
  readonly parentTaskId?: string;
  readonly checkpointId?: string;
  readonly subjectId?: string;
}

export type MatchInboundRejectionReason =
  | 'not_found'
  | 'expired'
  | 'already_resolved'
  | 'canceled'
  | 'no_pending'
  | 'ambiguous'
  | 'unauthorized'
  | 'no_match';

export type MatchInboundContinuationResult =
  | Readonly<{
      matched: true;
      continuation: TurnContinuation;
      decision: InboundContinuationDecision;
      resume: ResumeTurnDescriptor;
    }>
  | Readonly<{
      matched: false;
      reason: MatchInboundRejectionReason;
      promptId?: string;
    }>;

const TRAILING_PUNCTUATION = new Set(['!', '.', '?', '~', ',', ';', ':', '。', '、', '…', '～']);

function normalizeReplyLabel(text: string): string {
  const nfkc = text.normalize('NFKC').trim();
  const chars = Array.from(nfkc);
  let end = chars.length;
  while (end > 0) {
    const ch = chars[end - 1];
    if (ch !== undefined && (TRAILING_PUNCTUATION.has(ch) || /^\s$/u.test(ch))) {
      end -= 1;
    } else {
      break;
    }
  }
  return chars.slice(0, end).join('').trim().toLowerCase();
}

/**
 * Remove trailing punctuation/whitespace that may follow a numeric option reply
 * (`.`, `。`, `,`, `，`, `、`, `!`, `！`, `?`, `？` and whitespace), scanning backwards once.
 * Equivalent to `.replace(/[.。,，、!！?？\s]+$/u, '')` without its polynomial backtracking.
 */
const TRAILING_NUMERIC_PUNCTUATION = new Set(['.', '。', ',', '，', '、', '!', '！', '?', '？']);

function stripTrailingNumericPunctuation(text: string): string {
  let end = text.length;
  while (end > 0) {
    const ch = text.charAt(end - 1);
    if (TRAILING_NUMERIC_PUNCTUATION.has(ch) || /\s/u.test(ch)) {
      end -= 1;
    } else {
      break;
    }
  }
  return text.slice(0, end);
}

function matchOption(
  options: readonly TurnSuspensionOption[],
  raw: string,
  allowValueMatch: boolean,
): { readonly option: TurnSuspensionOption; readonly optionIndex: number } | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  const numericCandidate = stripTrailingNumericPunctuation(trimmed.normalize('NFKC')).trim();
  if (/^[1-9]\d*$/u.test(numericCandidate)) {
    const parsedIndex = Number(numericCandidate);
    const explicitIdx = options.findIndex((opt) => opt.index === parsedIndex);
    if (explicitIdx >= 0) {
      const opt = options[explicitIdx];
      if (opt) return { option: opt, optionIndex: opt.index ?? explicitIdx + 1 };
    }
    if (parsedIndex >= 1 && parsedIndex <= options.length) {
      const opt = options[parsedIndex - 1];
      if (opt && opt.index === undefined) {
        return { option: opt, optionIndex: parsedIndex };
      }
    }
  }

  const normalized = normalizeReplyLabel(trimmed);
  if (!normalized) return undefined;
  const matchesWord = (candidate: string): boolean => normalizeReplyLabel(candidate) === normalized;

  for (let index = 0; index < options.length; index += 1) {
    const opt = options[index];
    if (!opt) continue;
    if (matchesWord(opt.label) || opt.aliases?.some(matchesWord)) {
      return { option: opt, optionIndex: opt.index ?? index + 1 };
    }
  }

  if (allowValueMatch) {
    for (let index = 0; index < options.length; index += 1) {
      const opt = options[index];
      if (!opt) continue;
      if (opt.value === trimmed || matchesWord(opt.value)) {
        return { option: opt, optionIndex: opt.index ?? index + 1 };
      }
    }
  }

  return undefined;
}

function resolveDecision(
  continuation: TurnContinuation,
  rawInput: string | undefined,
  options: { readonly allowValueMatch: boolean; readonly allowFreeText: boolean },
): InboundContinuationDecision | undefined {
  const trimmed = rawInput?.trim() ?? '';
  if (!trimmed) return undefined;

  if (continuation.options && continuation.options.length > 0) {
    const matchedOption = matchOption(continuation.options, trimmed, options.allowValueMatch);
    if (matchedOption) {
      return Object.freeze({
        kind: 'option' as const,
        value: matchedOption.option.value,
        label: matchedOption.option.label,
        optionIndex: matchedOption.optionIndex,
        option: matchedOption.option,
        rawInput: trimmed,
      });
    }
  }

  if (isCancelWord(trimmed)) {
    return Object.freeze({
      kind: 'cancel' as const,
      value: 'cancel' as const,
      rawInput: trimmed,
    });
  }

  if (options.allowFreeText && (!continuation.options || continuation.options.length === 0)) {
    return Object.freeze({
      kind: 'text' as const,
      value: trimmed,
      rawInput: trimmed,
    });
  }

  return undefined;
}

function isPrincipalAuthorized(
  continuation: TurnContinuation,
  input: Pick<MatchInboundContinuationInput, 'subjectId' | 'actorKind' | 'payloadHash'>,
): boolean {
  if (continuation.humanOnly && input.actorKind !== 'human') {
    return false;
  }
  if (continuation.kind === 'approval' || continuation.humanOnly) {
    if (!continuation.requesterSubjectId) {
      return false;
    }
  }
  if (continuation.requesterSubjectId !== undefined && input.subjectId !== continuation.requesterSubjectId) {
    return false;
  }
  if (input.payloadHash !== undefined && input.payloadHash !== continuation.payloadHash) {
    return false;
  }
  return true;
}

export function buildResumeTurnDescriptor(
  continuation: TurnContinuation,
  decision: InboundContinuationDecision,
  subjectId?: string,
): ResumeTurnDescriptor {
  return Object.freeze({
    kind: 'resume' as const,
    sessionKey: continuation.sessionKey,
    promptId: continuation.promptId,
    payloadHash: continuation.payloadHash,
    suspensionKind: continuation.kind,
    decision,
    ...(continuation.taskId !== undefined ? { taskId: continuation.taskId } : {}),
    ...(continuation.parentTaskId !== undefined ? { parentTaskId: continuation.parentTaskId } : {}),
    ...(continuation.checkpointId !== undefined ? { checkpointId: continuation.checkpointId } : {}),
    ...(subjectId !== undefined ? { subjectId } : {}),
  });
}

function matchFailure(
  reason: MatchInboundRejectionReason,
  promptId?: string,
): MatchInboundContinuationResult {
  return Object.freeze({
    matched: false as const,
    reason,
    ...(promptId !== undefined ? { promptId } : {}),
  });
}

/**
 * Route an inbound button callback or text message to a pending `TurnContinuation`.
 *
 * - Explicit `promptId` targets a specific suspension card/button.
 * - Without `promptId`, matches the active single-pending prompt in `sessionKey` when
 *   the message is a valid option index, option label/alias, or cancel keyword (`取消`/`cancel`).
 * - Expired prompts are silently cleaned up and return `{ matched: false }` without error spam.
 */
export async function matchInboundContinuation(
  store: TurnContinuationStore,
  input: MatchInboundContinuationInput,
): Promise<MatchInboundContinuationResult> {
  const candidateInput = input.decision ?? input.text;

  if (input.promptId !== undefined) {
    const continuation = await store.get(input.promptId, input.now);
    if (!continuation) {
      return matchFailure('not_found');
    }
    if (continuation.sessionKey !== input.sessionKey) {
      return matchFailure('unauthorized', continuation.promptId);
    }
    if (continuation.status === 'expired') {
      return matchFailure('expired', continuation.promptId);
    }
    if (continuation.status === 'resolved') {
      return matchFailure('already_resolved', continuation.promptId);
    }
    if (continuation.status === 'canceled') {
      return matchFailure('canceled', continuation.promptId);
    }
    if (!isPrincipalAuthorized(continuation, input)) {
      return matchFailure('unauthorized', continuation.promptId);
    }

    const decision = resolveDecision(continuation, candidateInput, {
      allowValueMatch: true,
      allowFreeText: true,
    });
    if (!decision) {
      return matchFailure('no_match', continuation.promptId);
    }

    return Object.freeze({
      matched: true as const,
      continuation,
      decision,
      resume: buildResumeTurnDescriptor(continuation, decision, input.subjectId),
    });
  }

  // Implicit text routing: listPending automatically marks & prunes expired entries silently.
  const pending = await store.listPending(input.sessionKey, input.now);
  if (pending.length === 0) {
    return matchFailure('no_pending');
  }
  if (pending.length > 1) {
    return matchFailure('ambiguous');
  }

  const continuation = pending[0];
  if (!continuation) {
    return matchFailure('no_pending');
  }

  const decision = resolveDecision(continuation, candidateInput, {
    allowValueMatch: input.decision !== undefined,
    allowFreeText: input.allowFreeText === true,
  });
  if (!decision) {
    return matchFailure('no_match', continuation.promptId);
  }

  if (!isPrincipalAuthorized(continuation, input)) {
    return matchFailure('unauthorized', continuation.promptId);
  }

  return Object.freeze({
    matched: true as const,
    continuation,
    decision,
    resume: buildResumeTurnDescriptor(continuation, decision, input.subjectId),
  });
}
