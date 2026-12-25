import { jsx, Fragment } from '@zhin.js/jsx';
import type { AdapterIndex, EndpointManagement } from 'zhin.js/adapter';
import { adapterFeatureId } from 'zhin.js/adapter';
import type { CapabilityId } from 'zhin.js/plugin-runtime';
import type { Message, SendContent } from '@zhin.js/core/runtime';
import { resolveLocale } from 'zhin.js/i18n';
import { asWritten } from './echo.js';
import { messages as t } from './i18n.js';

export type JoinRequestStatus = 'pending' | 'settling' | 'approved' | 'rejected';

export interface JoinRequestRecord {
  readonly shortId: number;
  readonly requestId: string;
  readonly endpointId: string;
  readonly adapter: string;
  readonly groupId: string;
  readonly userId: string;
  readonly userName: string;
  readonly comment?: string;
  readonly createdAt: number;
  status: JoinRequestStatus;
  decidedBy?: string;
  reason?: string;
}

const MAX_RECORDS_PER_GROUP = 50;
const DEFAULT_JOIN_REQUEST_TTL_MS = 24 * 60 * 60 * 1000;

export function joinRequestGroupKey(endpointId: string, groupId: string): string {
  return `${endpointId}\0${groupId}`;
}

/**
 * In-memory per-group pending join request store owned by one group-suite runtime.
 * Uses short sequential numeric IDs per group so group owners/admins can approve or reject with minimal typing.
 */
export class JoinRequestStore {
  readonly #groups = new Map<string, JoinRequestRecord[]>();
  readonly #nextIds = new Map<string, number>();

  readonly #now: () => number;

  constructor(now: () => number = Date.now) { this.#now = now; }

  add(input: {
    readonly requestId: string;
    readonly endpointId: string;
    readonly adapter: string;
    readonly groupId: string;
    readonly userId: string;
    readonly userName: string;
    readonly comment?: string;
    readonly createdAt?: number;
    readonly ttlMs?: number;
  }): JoinRequestRecord {
    const key = joinRequestGroupKey(input.endpointId, input.groupId);
    this.prune(key, input.ttlMs);
    const list = this.#groups.get(key) ?? [];
    const existing = list.find(item => item.requestId === input.requestId && item.status === 'pending');
    if (existing) return existing;
    const shortId = (this.#nextIds.get(key) ?? 0) + 1;
    this.#nextIds.set(key, shortId);
    const record: JoinRequestRecord = {
      shortId,
      requestId: input.requestId,
      endpointId: input.endpointId,
      adapter: input.adapter,
      groupId: input.groupId,
      userId: input.userId,
      userName: input.userName || input.userId,
      ...(input.comment ? { comment: input.comment } : {}),
      createdAt: input.createdAt ?? this.#now(),
      status: 'pending',
    };
    list.push(record);
    if (list.length > MAX_RECORDS_PER_GROUP) {
      list.splice(0, list.length - MAX_RECORDS_PER_GROUP);
    }
    this.#groups.set(key, list);
    return record;
  }

  listPending(endpointId: string, groupId: string, ttlMs = DEFAULT_JOIN_REQUEST_TTL_MS): readonly JoinRequestRecord[] {
    const key = joinRequestGroupKey(endpointId, groupId);
    this.prune(key, ttlMs);
    return (this.#groups.get(key) ?? []).filter(item => item.status === 'pending');
  }

  findByShortId(endpointId: string, groupId: string, shortId: number, ttlMs = DEFAULT_JOIN_REQUEST_TTL_MS): JoinRequestRecord | undefined {
    const key = joinRequestGroupKey(endpointId, groupId);
    this.prune(key, ttlMs);
    return (this.#groups.get(key) ?? []).find(item => item.shortId === shortId);
  }

  findLatestPending(endpointId: string, groupId: string, ttlMs = DEFAULT_JOIN_REQUEST_TTL_MS): JoinRequestRecord | undefined {
    const pending = this.listPending(endpointId, groupId, ttlMs);
    return pending.length > 0 ? pending[pending.length - 1] : undefined;
  }

  prune(key: string, ttlMs = DEFAULT_JOIN_REQUEST_TTL_MS): void {
    const list = this.#groups.get(key);
    if (!list) return;
    const cutoff = this.#now() - Math.max(60_000, ttlMs);
    const kept = list.filter(item => item.createdAt >= cutoff);
    if (kept.length === 0) this.#groups.delete(key);
    else this.#groups.set(key, kept);
  }
}

function isManagerRoleWord(role: unknown): boolean {
  return role === 'owner' || role === 'admin';
}

/**
 * Cross-adapter group owner / admin verification:
 * 1. Zhin chat role (`owner` / `admin`)
 * 2. Adapter-reported inbound platform standing (`owner` / `admin`)
 * 3. Live `EndpointManagement` lookup (`inspectGroupMember` / `listGroupMembers`) for adapters
 *    whose inbound messages omit platform standing (e.g. QQ official groups).
 * Fails closed when none confirm manager status.
 */
export async function isGroupManagerSender(
  message: Pick<Message, 'sender' | 'conversation'>,
  management?: EndpointManagement,
  signal?: AbortSignal,
): Promise<boolean> {
  const sender = message.sender;
  if (!sender?.id) return false;
  if (isManagerRoleWord(sender.chatRole)) return true;
  if (isManagerRoleWord(sender.platform?.standing)) return true;
  if (message.conversation.kind !== 'group' || !management) return false;
  const groupId = message.conversation.id;
  if (management.inspectGroupMember) {
    try {
      const inspected = await management.inspectGroupMember({ groupId, userId: sender.id, signal: signal ?? new AbortController().signal });
      if (isManagerRoleWord(inspected.platformRole)) return true;
      if (inspected.platformRole === 'member') return false;
    } catch {
      // Fall through to listGroupMembers if inspectGroupMember is unsupported or unavailable.
    }
  }
  if (management.listGroupMembers) {
    try {
      const members = await management.listGroupMembers({ groupId, signal });
      const found = members.find((entry) => {
        if (!entry || typeof entry !== 'object') return false;
        const record = entry as { user_id?: unknown; id?: unknown; member_openid?: unknown };
        const id = record.user_id ?? record.id ?? record.member_openid;
        return id !== undefined && String(id) === String(sender.id);
      });
      if (found && typeof found === 'object') {
        const record = found as { role?: unknown; member_role?: unknown };
        if (isManagerRoleWord(record.role ?? record.member_role)) return true;
      }
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Cross-adapter join request settlement via canonical `EndpointManagement`:
 * - Prefers `approveGroupJoinRequest` / `declineGroupJoinRequest` (QQ official adapter)
 * - Falls back to `approveRequest` / `rejectRequest` (ICQQ, NapCat, OneBot11/12, Satori, etc.)
 */
export async function settleJoinRequestOnPlatform(
  management: EndpointManagement | undefined,
  record: JoinRequestRecord,
  approve: boolean,
  reason?: string,
  signal?: AbortSignal,
): Promise<'ok' | 'unsupported'> {
  if (!management) return 'unsupported';
  if (approve) {
    if (management.approveGroupJoinRequest) {
      await management.approveGroupJoinRequest({
        groupId: record.groupId,
        userId: record.userId,
        joinRequestId: record.requestId,
        signal,
      });
      return 'ok';
    }
    if (management.approveRequest) {
      await management.approveRequest({
        requestId: record.requestId,
        ...(reason ? { remark: reason } : {}),
        signal,
      });
      return 'ok';
    }
    return 'unsupported';
  }
  if (management.declineGroupJoinRequest) {
    await management.declineGroupJoinRequest({
      groupId: record.groupId,
      userId: record.userId,
      joinRequestId: record.requestId,
      ...(reason ? { rejectReason: reason } : {}),
      signal,
    });
    return 'ok';
  }
  if (management.rejectRequest) {
    await management.rejectRequest({
      requestId: record.requestId,
      ...(reason ? { reason } : {}),
      signal,
    });
    return 'ok';
  }
  return 'unsupported';
}

export interface JoinDecisionContext {
  readonly store: JoinRequestStore;
  readonly managementFor: (endpointId: string, signal?: AbortSignal) => EndpointManagement | undefined;
  readonly ttlMs?: number;
}

/** {@link settleJoinRequest} as a reply: names, reasons and platform errors in it are data. */
export async function handleJoinRequestDecision(...input: Parameters<typeof settleJoinRequest>): Promise<SendContent> {
  return asWritten(await settleJoinRequest(...input));
}

/** Shared settlement flow used by both commands (`join-approve` / `join-reject`) and native button callbacks. */
async function settleJoinRequest(
  message: Message,
  decision: {
    readonly approve: boolean;
    readonly shortId?: number;
    readonly reason?: string;
    readonly locale?: string;
    readonly signal?: AbortSignal;
  },
  ctx: JoinDecisionContext,
): Promise<string> {
  const locale = resolveLocale(decision.locale ?? message.locale);
  const tr = t(locale);
  if (message.conversation.kind !== 'group') return tr('joinRequestGroupOnly');
  const endpointId = message.conversation.endpoint.id;
  const groupId = message.conversation.id;
  const management = ctx.managementFor(endpointId, decision.signal);
  const allowed = await isGroupManagerSender(message, management, decision.signal);
  if (!allowed) return tr('joinRequestManagerOnly');

  const record = decision.shortId !== undefined
    ? ctx.store.findByShortId(endpointId, groupId, decision.shortId, ctx.ttlMs)
    : ctx.store.findLatestPending(endpointId, groupId, ctx.ttlMs);
  if (!record) {
    return decision.shortId !== undefined
      ? tr('joinRequestNotFound', { id: decision.shortId })
      : tr('joinRequestNonePending');
  }
  if (record.status === 'settling') return tr('joinRequestInProgress', { id: record.shortId });
  if (record.status === 'approved' || record.status === 'rejected') {
    return tr('joinRequestAlreadyHandled', {
      id: record.shortId,
      action: record.status === 'approved' ? tr('joinRequestActionApproved') : tr('joinRequestActionRejected'),
      by: record.decidedBy || tr('joinRequestUnknownOperator'),
    });
  }

  record.status = 'settling';
  try {
    const outcome = await settleJoinRequestOnPlatform(management, record, decision.approve, decision.reason, decision.signal);
    if (outcome === 'unsupported') {
      record.status = 'pending';
      return tr('joinRequestUnsupported');
    }
    record.status = decision.approve ? 'approved' : 'rejected';
    record.decidedBy = message.sender?.name || message.sender?.id || tr('joinRequestUnknownOperator');
    if (decision.reason) record.reason = decision.reason;
    const applicant = record.userName !== record.userId ? `${record.userName} (${record.userId})` : record.userId;
    return decision.approve
      ? tr('joinRequestApproved', { id: record.shortId, user: applicant, by: record.decidedBy })
      : tr('joinRequestRejected', {
          id: record.shortId,
          user: applicant,
          by: record.decidedBy,
          reason: decision.reason ? tr('joinRequestReasonSuffix', { reason: decision.reason }) : '',
        });
  } catch (error) {
    record.status = 'pending';
    return tr('joinRequestFailed', {
      id: record.shortId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export function listPendingJoinRequestsText(
  store: JoinRequestStore,
  endpointId: string,
  groupId: string,
  locale?: string,
  ttlMs?: number,
): SendContent {
  const tr = t(resolveLocale(locale));
  const pending = store.listPending(endpointId, groupId, ttlMs);
  if (pending.length === 0) return tr('joinRequestNonePending');
  const lines = pending.map((item) => {
    const applicant = item.userName !== item.userId ? `${item.userName} (${item.userId})` : item.userId;
    const note = item.comment ? ` · ${item.comment}` : '';
    return `#${item.shortId} ${applicant}${note}`;
  });
  return asWritten(tr('joinRequestList', { count: pending.length, lines: lines.join('\n') }));
}

/** Resolve EndpointManagement safely via the adapter projection when available. */
export function resolveEndpointManagement(
  context: { readonly project?: <T>(id: typeof adapterFeatureId) => T },
  endpointId: string,
  signal?: AbortSignal,
): EndpointManagement | undefined {
  if (!context.project) return undefined;
  try {
    const adapters = context.project<AdapterIndex>(adapterFeatureId);
    return adapters?.management?.(endpointId as CapabilityId, signal ? { signal } : undefined);
  } catch {
    return undefined;
  }
}

/**
 * Build the in-group approval notice with native interactive buttons (`同意` / `拒绝`)
 * plus concise command hint for text-only adapters.
 */
export function buildJoinRequestPrompt(
  record: JoinRequestRecord,
  locale: string | undefined,
  onDecision: (message: Message, approve: boolean) => Promise<SendContent>,
): SendContent {
  const tr = t(resolveLocale(locale));
  const applicant = record.userName !== record.userId ? `${record.userName} (${record.userId})` : record.userId;
  const commentLine = record.comment ? `\n${tr('joinRequestComment', { comment: record.comment })}` : '';
  const body = tr('joinRequestNotice', {
    id: record.shortId,
    user: applicant,
    comment: commentLine,
  });
  return [
    // The applicant's name and comment are data.
    asWritten(body),
    jsx(Fragment, {
      children: [
        jsx('button', {
          label: tr('joinRequestApproveBtn'),
          style: 'primary',
          onClick: (message: Message) => onDecision(message, true),
        }),
        jsx('button', {
          label: tr('joinRequestRejectBtn'),
          style: 'danger',
          onClick: (message: Message) => onDecision(message, false),
        }),
      ],
    }),
  ];
}
