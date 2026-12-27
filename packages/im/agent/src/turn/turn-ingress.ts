import type { HostProtectedPaths } from '../security/host-config-paths.js';
import type { AgentOutputElement } from '../outbound/agent-output.js';
import type { Usage } from '@zhin.js/ai';
import type { ApprovalPort } from '../session/approval-port.js';
import type { PermissionSubject } from '@zhin.js/permission';
import type {
  ToolInvocationContext,
  ToolInvocationOrigin,
  ToolQuestionPort,
} from '@zhin.js/tool';
import type { ScheduleJobCreator, ScheduleJobExecutionPlan, ScheduleJobProvenance } from '../assistant/types.js';
import type { ConversationContextBlock, MessageRef } from '@zhin.js/im';
import type { AiOutboundSegmentProfile } from '@zhin.js/core';
import type { CoreReplyStream } from '@zhin.js/core/runtime';
import type { TurnAllowancePolicy, TurnAllowanceUse } from './turn-allowance.js';

export type TurnScope = 'private' | 'group' | 'channel';

export type ImTurnOrigin = Extract<ToolInvocationOrigin, Readonly<{ kind: 'im' }>> & Readonly<{
  /** Canonical SSOT sequence number (`conversation_events.sequence`) when backed by an IM event. */
  readonly conversationSequence?: number;
  /** Canonical conversation key (`conversation_events.conversation_key`) when known. */
  readonly conversationKey?: string;
}>;

export type TurnOrigin =
  | ImTurnOrigin
  | Exclude<ToolInvocationOrigin, Readonly<{ kind: 'im' }> | Readonly<{ kind: 'mcp'; requestId: string }>>;

export interface TurnIdentity {
  readonly rootId: string;
  readonly generation: number;
  readonly traceId: string;
  readonly turnId: string;
}

/** 入站来源（与 `@zhin.js/core` 的 MessageOrigin 同一联合，此处重复声明以避免新耦合）。 */
export type TurnPrincipalOrigin = 'self' | 'member' | 'peer_bot' | 'human';

export interface TurnPrincipal {
  readonly subjectId: string;
  readonly displayName?: string;
  /**
   * Expanded zhin chat roles (`owner` / `admin` / `trusted`, ADR 0056) or `['user']`, for host-wide
   * trust: `owner` only for a global owner (a lower-level owner is `admin` here).
   */
  readonly roles: readonly string[];
  /** Highest chat role on the conversation's chain (permits such as `owner`); defaults to `roles`. */
  readonly chatRole?: 'owner' | 'admin' | 'trusted';
  /** Per role, the topmost level it is held at on the conversation's chain (`owner@global` permits). */
  readonly chatRoleLevels?: Readonly<Partial<Record<'owner' | 'admin' | 'trusted', 'global' | 'adapter' | 'endpoint' | 'conversation'>>>;
  /** Normalized platform standing of the sender in this conversation (ADR 0056 §1); absent in private chats. */
  readonly platform?: Readonly<{
    standing: 'owner' | 'admin' | 'member' | 'guest';
    roles?: readonly Readonly<{ id: string; name?: string }>[];
    permissions?: readonly string[];
  }>;
  /** IM Runtime 可信判定的入站来源；仅 `human` 能构造 turn。缺省表示合成入口。 */
  readonly origin?: TurnPrincipalOrigin;
}

export type TurnIntentKind = 'new' | 'steer' | 'follow_up' | 'supersede' | 'observe';

/** Product-resolved semantics for how an ingress affects a shared active turn. */
export interface TurnIntent {
  readonly kind: TurnIntentKind;
  readonly targetTurnId?: string;
  /** Required when product policy allows one principal to control another principal's turn. */
  readonly authorizedBy?: 'product_policy';
}

export interface TurnMedia {
  readonly kind: 'image' | 'audio' | 'video' | 'file';
  readonly source: Readonly<{
    kind: 'url' | 'path' | 'base64' | 'platform_ref';
    value: string;
  }>;
  readonly mimeType?: string;
  readonly name?: string;
  /** Current-turn scoped key used to materialize an opaque platform reference. */
  readonly referenceKey?: string;
}

export interface TurnReference {
  readonly key: string;
  readonly kind: 'message' | 'forward' | 'media';
  readonly sourceId: string;
  readonly preview?: string;
}

export type TurnReferenceResolution =
  | Readonly<{ status: 'resolved'; content: unknown; truncated?: boolean }>
  | Readonly<{ status: 'not_found' | 'unsupported' | 'forbidden' | 'expired' | 'failed'; code: string; message?: string }>;

export interface ReferencePort {
  resolve(
    key: string,
    options: Readonly<{ depth: number; maxEntries: number; maxChars: number }>,
    signal: AbortSignal,
  ): Promise<TurnReferenceResolution>;
}

export interface ConversationContextPort {
  readPending(signal: AbortSignal): Promise<Readonly<{
    blocks: readonly ConversationContextBlock[];
    cursor: number;
  }>>;
  commit(cursor: number): Promise<void>;
}

/** Current-conversation facts resolved by the trusted ingress, never adapter metadata. */
export interface TurnContextState {
  readonly bot?: Readonly<{
    /** Platform account id, not the configured Endpoint name. */
    id?: string;
    name?: string;
    /** Account facts retain their platform/configured provenance; distinct from a group card. */
    profile?: import('@zhin.js/im').SelfProfileSnapshot;
    profileError?: 'lookup_failed';
    platformRole?: string;
    /**
     * ADR 0056 §1: the Bot account's own normalized standing here (`bot:*` permits), from the
     * Adapter's `scene.selfStanding` lookup or, without one, the member-role fact. Absent = unknown.
     */
    platform?: import('@zhin.js/im').PlatformStanding;
    /** Stable lookup outcome code; role remains unknown when the platform read fails. */
    platformRoleError?: string;
    /** Missing/null is unknown; 0 means confirmed unmuted; positive values are expiry timestamps. */
    mutedUntil?: number | null;
    status?: string;
    /** Bot's own card in this scene (ADR 0041 assistant `group_nickname`). */
    nickname?: string;
  }>;
  readonly conversation?: Readonly<{
    /** Conversation-specific data; platform-wide instructions belong to the system prompt. */
    rules?: readonly string[];
    muteAll?: boolean;
    /** ADR 0041 scene line: `scene_name`, `owner_id`, `admins`, `member_count`. Omitted when unknown. */
    name?: string;
    ownerId?: string;
    adminIds?: readonly string[];
    memberCount?: number;
  }>;
  /** ADR 0041 sender facts for the current message's header. Omitted fields are unknown. */
  readonly sender?: Readonly<{
    platformRole?: string;
    groupNickname?: string;
    groupTitle?: string;
    /** 0 = not muted; positive = mute expiry (epoch ms). */
    mutedUntil?: number;
  }>;
}

export interface TurnInput {
  /** Product-resolved display context, independent of untrusted adapter metadata. */
  readonly locale?: import('@zhin.js/kernel').Locale;
  readonly commandPrefix?: string;
  readonly commandMenu?: string;
  readonly text: string;
  readonly media?: readonly TurnMedia[];
  /**
   * #1250: directories the Endpoint that produced this message declared for the inbound media it
   * downloads, set by the trusted ingress. A `path` media source is read only when its real path lies
   * inside one of them (and passes the FilePolicy secret checks); absent = no local path is read.
   */
  readonly inboundMediaRoots?: readonly string[];
  /**
   * #1250 第 48 批: protocol-server origins the producing Endpoint declared, set by the trusted ingress.
   * A media URL on one of them keeps its port; any other URL must use the scheme's default port.
   */
  readonly inboundMediaOrigins?: readonly string[];
  readonly references?: readonly TurnReference[];
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly contextState?: TurnContextState;
  /**
   * ADR 0044: what the platform allows in this conversation right now (static profile narrowed by the
   * Bot's role, mute state and the adapter's resolver), computed once per turn by the trusted ingress.
   * Absent for non-IM turns. Read with `has('actions.mute')` / `get('actions.mute')`; this is distinct
   * from {@link TurnIngress.capabilities}, which is the frozen tool/skill catalog.
   */
  readonly platformCapabilities?: import('@zhin.js/core').TurnCapabilities;
  /**
   * #996 product-resolved scene event summaries (newest first, already short and truncated).
   * Injected as the ephemeral `[Scene events]` block; never stored in agent_messages.
   */
  readonly sceneEvents?: readonly string[];
  /**
   * ADR 0038 §3: the senders of a merged turn (two or more), rendered as the
   * `[Merged turn]` lines of the turn context.
   */
  readonly mergedSenders?: readonly import('./merged-turn-context.js').TurnMergedSender[];
  /**
   * ADR 0038 §5: the danmaku window a live-stream turn answers, rendered as
   * the `[Danmaku window]` lines of the turn context.
   */
  readonly liveDanmaku?: import('./live-turn-context.js').TurnLiveDanmaku;
}

export interface TurnSessionAddress {
  readonly key: string;
  /** Trusted personal owner and scene, absent for independent scene tasks. */
  readonly personal?: import('../personal-session/index.js').PersonalSessionAddress;
}

export interface TurnPolicyContext {
  readonly permissions: readonly string[];
  readonly unattended: boolean;
  /** Explicit network authority; absence means network access is disabled. */
  readonly network?: Readonly<{
    readonly enabled: boolean;
    readonly httpsOnly?: boolean;
    readonly allowedDomains?: readonly string[];
  }>;
  /** Explicit shell command authority; absence disables canonical Shell execution. */
  readonly shell?: Readonly<{
    /** Optional strict command preset. When present it can only narrow execution. */
    readonly preset?: 'readonly' | 'network';
    /** Per-turn shell policy resolved by a trusted product ingress. */
    readonly security?: 'deny' | 'allowlist' | 'full';
    readonly execPreset?: 'readonly' | 'network' | 'development' | 'custom';
    readonly approvalMode?: 'ask' | 'bypass' | 'auto';
    /** Require an OS/container boundary for Shell execution. */
    readonly isolation?: 'required' | 'none';
  }>;
  /** Explicit filesystem authority; absence denies every file capability. */
  readonly filesystem?: Readonly<{
    readonly workspaceRoot: string;
    readonly workingDirectory?: string;
    readonly access?: 'read-only' | 'workspace-write' | 'danger-full-access';
  }>;
  /**
   * ADR 0038 §2: present only on a merged group turn. Lists every sender the
   * turn answers, each with the Tool names visible to that sender alone, so a
   * side-effect call can be re-checked against the person it acts for.
   */
  readonly merge?: Readonly<{
    readonly members: readonly TurnMergedMember[];
  }>;
  /** Limits set by the caller of a delegated turn (A2A): its tools and its model / side-effect budget. */
  readonly allowance?: Readonly<TurnAllowancePolicy>;
}

/** One sender of a merged turn (ADR 0038 §2). */
export interface TurnMergedMember {
  readonly subjectId: string;
  readonly displayName?: string;
  /** Tool names this sender could use in a turn of their own. */
  readonly tools: readonly string[];
}

export type TurnExecutionProfile =
  | Readonly<{ kind: 'interactive' }>
  | Readonly<{
      kind: 'schedule';
      executionPlan?: Readonly<ScheduleJobExecutionPlan>;
      createdBy?: Readonly<ScheduleJobCreator>;
      /** ADR 0067 D2.1: the job was created after recorded content; the run starts tainted. */
      provenance?: Readonly<ScheduleJobProvenance>;
      /**
       * #1250 b55: a `schedule_preview` run. It offers no `schedule_*` tool: the preview only tries
       * out the job's prompt, it never creates, changes or previews jobs itself.
       */
      preview?: boolean;
      security: Readonly<{
        execPreset: 'readonly' | 'network';
        allowedDomains: readonly string[];
      }>;
    }>;

export interface FrozenCapabilityCatalog {
  readonly tools: readonly string[];
  readonly skills: readonly string[];
  /**
   * ADR 0065: MCP tools withheld from this turn because of the sender's chat role, with the permits
   * each needs. A call to one (a replay from history) is denied with policy `mcp-permit`.
   */
  readonly withheldMcpTools?: Readonly<Record<string, readonly string[]>>;
}

export type DeliveryOutcome =
  | Readonly<{
      status: 'sent';
      messageId?: string;
      /** Completed sends in physical order; null preserves an unconfirmed native identity. */
      messages?: readonly (MessageRef | null)[];
      messageContexts?: readonly Readonly<{
        message: MessageRef;
        /** Text submitted to the unified send chain; final delivery may have been transformed. */
        plannedText: string;
      }>[];
      /** Canonical SSOT sequence number (`conversation_events.sequence`) of the primary delivered outbound message. */
      conversationSequence?: number;
      /** Canonical SSOT sequence numbers (`conversation_events.sequence`) for multi-message delivery slots. */
      conversationSequences?: readonly (number | null)[];
      /** Canonical conversation key (`conversation_events.conversation_key`) when known. */
      conversationKey?: string;
    }>
  | Readonly<{ status: 'suppressed' }>
  | Readonly<{
      status: 'unsupported';
      code: string;
      messages?: readonly (MessageRef | null)[];
      conversationSequence?: number;
      conversationSequences?: readonly (number | null)[];
      conversationKey?: string;
    }>
  | Readonly<{
      status: 'rejected';
      code: string;
      messages?: readonly (MessageRef | null)[];
      conversationSequence?: number;
      conversationSequences?: readonly (number | null)[];
      conversationKey?: string;
    }>
  | Readonly<{
      status: 'failed';
      code: string;
      retryable: boolean;
      /** Preserves transport uncertainty; never infer this from an error code. */
      deliveryUnknown?: true;
      /** At least one earlier reply message was sent, even if its native id is unavailable. */
      deliveryPartial?: true;
      /** Confirmed prefix slots survive a later failure; the full reply is not marked delivered. */
      messages?: readonly (MessageRef | null)[];
      conversationSequence?: number;
      conversationSequences?: readonly (number | null)[];
      conversationKey?: string;
    }>;

export interface ReplyAnswerContext {
  /** A Host-owned completed answering phase, independent of the Turn's eventual terminal. */
  readonly intent?: 'answer';
  readonly phaseId?: string;
}

export interface ReplyPort {
  send(output: readonly AgentOutputElement[], context?: ReplyAnswerContext): Promise<DeliveryOutcome>;
  /** Adapter-configured publication; absent/undefined retains complete-message delivery. */
  openStream?(context?: Pick<ReplyAnswerContext, 'phaseId'>): CoreReplyStream | undefined;
  /** What the reply endpoint lets the model author; absent means the core default set. */
  readonly segments?: AiOutboundSegmentProfile;
}

export interface ActivityPort {
  publish(event: Readonly<{ type: string; data?: unknown }>): void | Promise<void>;
}

export interface TurnJournalPort {
  append(event: import('../event/turn-event.js').TurnEvent): void | Promise<void>;
}

export interface DeliveryIntent {
  readonly intentId: string;
  readonly parentTurnId: string;
  readonly target: Readonly<Record<string, unknown>>;
  readonly output: readonly AgentOutputElement[];
}

export interface DeliveryPort {
  deliver(intent: DeliveryIntent, signal: AbortSignal): Promise<DeliveryOutcome>;
}

export interface TurnPorts {
  /** Enclosing attempt's actual-call evidence; never supplied as model input. */
  readonly operationEvidence?: import('../tool/tool-operation-evidence.js').ToolOperationEvidencePort;
  readonly journal: TurnJournalPort;
  readonly reply?: ReplyPort;
  readonly approval?: ApprovalPort;
  /**
   * #1250 b33: automatic reviewer for an unattended turn (`execApprovalMode: auto`). It never asks a
   * person; only authorization requests go to it, and anything but an explicit approval denies the call.
   * Ignored on attended turns, which use `approval`.
   */
  readonly unattendedReview?: ApprovalPort;
  readonly activity?: ActivityPort;
  readonly delivery?: DeliveryPort;
  readonly question?: ToolQuestionPort;
  readonly selfProfile?: NonNullable<ToolInvocationContext['selfProfile']>;
  readonly references?: ReferencePort;
  readonly conversationContext?: ConversationContextPort;
  /** Runtime-only native Client capability; absent for detached/scheduled turns. */
  readonly client?: NonNullable<ToolInvocationContext['client']>;
}

/** Ports supplied by an ingress adapter; Journal authority is injected by AgentRuntime. */
export type TurnRequestPorts = Omit<TurnPorts, 'journal'>;

export interface TurnIngress {
  readonly identity: Readonly<TurnIdentity>;
  readonly origin: TurnOrigin;
  readonly principal: Readonly<TurnPrincipal>;
  readonly intent: Readonly<TurnIntent>;
  readonly input: Readonly<TurnInput>;
  readonly session: Readonly<TurnSessionAddress>;
  readonly policy: Readonly<TurnPolicyContext>;
  readonly execution: TurnExecutionProfile;
  readonly capabilities: Readonly<FrozenCapabilityCatalog>;
  readonly signal: AbortSignal;
  readonly ports: Readonly<TurnPorts>;
  /**
   * #1030: the generation's host-protected path set (project root anchored). `undefined` means the
   * host injected none, and the file/bash policy fails closed to name matching at any depth.
   * Production Turn construction sites must pass it explicitly (see the construction-site test).
   */
  readonly hostProtectedPaths?: HostProtectedPaths;
}

export type TurnIngressInput = Omit<TurnIngress, 'execution'> & {
  readonly execution?: TurnExecutionProfile;
};

export interface TurnRequest {
  readonly identity: Readonly<{
    traceId: string;
    turnId: string;
  }>;
  readonly origin: TurnOrigin;
  readonly principal: Readonly<TurnPrincipal>;
  readonly intent: TurnIntent;
  readonly input: Readonly<TurnInput>;
  readonly session: Readonly<TurnSessionAddress>;
  readonly policy: Readonly<TurnPolicyContext>;
  readonly execution?: TurnExecutionProfile;
  readonly signal: AbortSignal;
  readonly ports: Readonly<TurnRequestPorts>;
}

export type TurnAccessContext = Pick<TurnRequest, 'origin' | 'principal' | 'policy'> & Readonly<{
  input?: Pick<TurnInput, 'contextState' | 'platformCapabilities'>;
  session?: TurnSessionAddress;
}>;

export type TurnOutcome = Readonly<{
  /** What the turn used of {@link TurnPolicyContext.allowance}'s budget; absent without one. */
  allowanceUse?: TurnAllowanceUse;
}> & (
  | Readonly<{
    status: 'completed'; output: readonly AgentOutputElement[]; usage: Usage;
    /** #1250: the turn read no recorded content (see `TurnEndEvent.contentProvenance`); absent: it did. */
    contentProvenance?: 'clean';
  }>
  | Readonly<{ status: 'failed'; error: Readonly<{ code: string; message: string; retryable: boolean }>; usage: Usage }>
  | Readonly<{ status: 'cancelled'; reason: string; usage: Usage }>
  | Readonly<{ status: 'budget_exceeded'; budget: string; usage: Usage }>
);

export function createTurnIngress(input: TurnIngressInput): TurnIngress {
  requireText(input.identity.rootId, 'identity.rootId');
  requireText(input.identity.traceId, 'identity.traceId');
  requireText(input.identity.turnId, 'identity.turnId');
  if (!Number.isSafeInteger(input.identity.generation) || input.identity.generation < 0) {
    throw new TypeError('TurnIngress identity.generation must be a non-negative integer');
  }
  requireText(input.session.key, 'session.key');
  requireText(input.principal.subjectId, 'principal.subjectId');
  if (input.policy.unattended && (input.ports.reply || input.ports.approval || input.ports.question)) {
    throw new TypeError('Unattended TurnIngress cannot expose interactive ports');
  }
  if (!input.ports.journal || typeof input.ports.journal.append !== 'function') {
    throw new TypeError('TurnIngress ports.journal is required');
  }
  if (!(input.signal instanceof AbortSignal)) {
    throw new TypeError('TurnIngress signal must be an AbortSignal');
  }
  if (input.input.references?.length && !input.ports.references) {
    throw new TypeError('TurnIngress with references requires a ReferencePort');
  }

  const execution: TurnExecutionProfile = input.execution ?? Object.freeze({ kind: 'interactive' });
  if (!input.intent) {
    throw new TypeError('TurnIngress intent is required');
  }
  validateTurnIntent(input.intent);
  validateExecutionAuthority(input, execution);
  return Object.freeze({
    identity: freezeData(input.identity),
    origin: freezeData(input.origin),
    principal: freezeData(input.principal),
    intent: freezeData(input.intent),
    input: freezeData(input.input),
    session: freezeData(input.session),
    policy: freezeData(input.policy),
    execution: freezeData(execution),
    capabilities: freezeData(input.capabilities),
    signal: input.signal,
    ports: Object.freeze({ ...input.ports }),
    ...(input.hostProtectedPaths ? { hostProtectedPaths: input.hostProtectedPaths } : {}),
  });
}

function validateTurnIntent(intent: TurnIntent): void {
  if (!['new', 'steer', 'follow_up', 'supersede', 'observe'].includes(intent.kind)) {
    throw new TypeError(`TurnIngress intent.kind is invalid: ${String(intent.kind)}`);
  }
  if (intent.targetTurnId !== undefined) requireText(intent.targetTurnId, 'intent.targetTurnId');
  if (intent.authorizedBy !== undefined && intent.authorizedBy !== 'product_policy') {
    throw new TypeError(`TurnIngress intent.authorizedBy is invalid: ${String(intent.authorizedBy)}`);
  }
}

function validateExecutionAuthority(
  input: TurnIngressInput,
  execution: TurnExecutionProfile,
): void {
  if (execution.kind !== 'schedule') {
    if (input.origin.kind === 'schedule') {
      throw new TypeError('Schedule origin requires a schedule execution profile');
    }
    return;
  }
  if (input.origin.kind !== 'schedule') {
    throw new TypeError('Schedule execution profile requires a schedule origin');
  }
  if (!input.policy.unattended) {
    throw new TypeError('Schedule execution profile must be unattended');
  }
  if (!input.policy.network?.enabled || input.policy.network.httpsOnly !== true) {
    throw new TypeError('Schedule execution requires explicit HTTPS network authority');
  }
  if (input.policy.shell?.preset !== execution.security.execPreset) {
    throw new TypeError('Schedule Shell authority must match its execution profile');
  }
  const policyDomains = [...(input.policy.network.allowedDomains ?? [])].sort();
  const profileDomains = [...execution.security.allowedDomains].sort();
  if (policyDomains.length !== profileDomains.length
    || policyDomains.some((domain, index) => domain !== profileDomains[index])) {
    throw new TypeError('Schedule network authority must match its execution profile');
  }
}

function principalChatRole(roles: readonly string[]): 'owner' | 'admin' | 'trusted' | undefined {
  return roles.includes('owner') ? 'owner' : roles.includes('admin') ? 'admin' : roles.includes('trusted') ? 'trusted' : undefined;
}

/** The chain role (permits) when the ingress recorded it, else the highest host-trust role. */
function chatRoleOfPrincipal(principal: TurnPrincipal): 'owner' | 'admin' | 'trusted' | undefined {
  return principal.chatRole ?? principalChatRole(principal.roles);
}

/**
 * Levels of the chain role. A principal without recorded levels (synthetic / older turns) holds
 * its `owner` host role globally — `roles` only contains `owner` for a global owner.
 */
function chatRoleLevelsOfPrincipal(principal: TurnPrincipal): TurnPrincipal['chatRoleLevels'] {
  if (principal.chatRoleLevels) return principal.chatRoleLevels;
  if (principal.chatRole) return undefined;
  const role = principalChatRole(principal.roles);
  return role ? Object.freeze({ [role]: 'global' as const, ...(role === 'owner' ? { admin: 'global' as const } : {}),
    trusted: 'global' as const }) : undefined;
}

/** The Bot's standing fact: the self-standing lookup, else the member-role fact (`owner` / `admin` / `member`). */
function botStandingOf(bot: NonNullable<TurnContextState['bot']> | undefined): import('@zhin.js/im').PlatformStanding | undefined {
  if (!bot) return undefined;
  if (bot.platform) return bot.platform;
  const role = bot.platformRole;
  return role === 'owner' || role === 'admin' || role === 'member' ? { standing: role } : undefined;
}

export function turnPermissionSubject(turn: TurnAccessContext): PermissionSubject {
  const im = turn.origin.kind === 'im' ? turn.origin : undefined;
  return Object.freeze({
    ...(im ? { adapter: im.platform, endpoint: im.endpoint } : {}),
    ...(im ? { scene: Object.freeze({ id: im.sceneId, type: im.scope }) } : {}),
    sender: Object.freeze({
      id: turn.principal.subjectId,
      ...(turn.principal.displayName ? { name: turn.principal.displayName } : {}),
      ...(chatRoleOfPrincipal(turn.principal) ? { chatRole: chatRoleOfPrincipal(turn.principal) } : {}),
      ...(chatRoleLevelsOfPrincipal(turn.principal) ? { chatRoleLevels: chatRoleLevelsOfPrincipal(turn.principal) } : {}),
      ...(turn.principal.platform ? { platform: turn.principal.platform } : {}),
    }),
    // ADR 0056 §5 third dimension: the receiving Bot account's own standing in this conversation.
    ...(im && botStandingOf(turn.input?.contextState?.bot) ? { bot: botStandingOf(turn.input?.contextState?.bot)! } : {}),
  });
}

function requireText(value: string, field: string): void {
  if (!value.trim()) throw new TypeError(`TurnIngress ${field} is required`);
}

function freezeData<T>(value: T): T {
  if (Array.isArray(value)) {
    return Object.freeze(value.map((item) => freezeData(item))) as T;
  }
  if (!value || typeof value !== 'object') return value;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  const result = Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .map(([key, item]) => [key, freezeData(item)]),
  );
  return Object.freeze(result) as T;
}
