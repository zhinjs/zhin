import type { ConsoleLocale } from './locale.js';
import type { ConsoleAdapterLoginDeclaration, ConsoleLoginFlow, ConsoleLoginTask } from './login.js';

export const SIDE_EVENT_PUSH = {
  NOTICE_RECEIVE: 'notice.receive',
  REQUEST_RECEIVE: 'request.receive',
  MESSAGE_RECEIVE: 'message.receive',
  /** A reaction added to or removed from a message (live; `inbox.messages` rows carry the current set). */
  MESSAGE_REACTION: 'message.reaction',
  ENDPOINT_LIFECYCLE: 'endpoint.lifecycle',
  LOGIN_PENDING: 'endpoint.login.pending',
  LOGIN_EXPIRED: 'endpoint.login.expired',
  /** ADR 0058: login flow snapshot (dedupe by id, highest revision wins). */
  LOGIN_FLOW: 'endpoint.login.flow',
} as const;

export const SIDE_EVENT_RPC = {
  REQUEST_LIST: 'request.list',
  REQUEST_APPROVE: 'request.approve',
  REQUEST_REJECT: 'request.reject',
  REQUEST_CONSUMED: 'request.consumed',
  NOTICE_CONSUMED: 'notice.consumed',
} as const;

export const LOGIN_RPC = {
  LIST: 'login.list',
  SUBMIT: 'login.submit',
  CANCEL: 'login.cancel',
  /** ADR 0058 */
  FLOW_LIST: 'login.flow.list',
  FLOW_GET: 'login.flow.get',
  RELOGIN: 'login.relogin',
  REFRESH: 'login.refresh',
} as const;

export const INBOX_RPC = {
  MESSAGES: 'inbox.messages',
  REQUESTS: 'inbox.requests',
  NOTICES: 'inbox.notices',
} as const;

export const ENDPOINT_RPC = {
  LIST: 'endpoint.list',
  INFO: 'endpoint.info',
  TEST: 'endpoint.test',
  SEND_MESSAGE: 'endpoint.send_message',
  RECALL_MESSAGE: 'endpoint.recall_message',
  REACT_MESSAGE: 'endpoint.react_message',
  RESOLVE_FORWARD: 'endpoint.resolve_forward',
  PROXY_MEDIA: 'endpoint.proxy_media',
  FRIENDS: 'endpoint.friends',
  GROUPS: 'endpoint.groups',
  CHANNELS: 'endpoint.channels',
  DELETE_FRIEND: 'endpoint.delete_friend',
  GROUP_MEMBERS: 'endpoint.group_members',
  GROUP_KICK: 'endpoint.group_kick',
  GROUP_MUTE: 'endpoint.group_mute',
  GROUP_ADMIN: 'endpoint.group_admin',
} as const;

/** Browser event dispatched when the bounded history cursor cannot be resumed. */
export const CONSOLE_EVENT_RECOVERY_GAP_EVENT = 'zhin-console-event-recovery-gap' as const;

export type ConsoleTaskJsonValue = null | boolean | number | string | readonly ConsoleTaskJsonValue[]
  | { readonly [key: string]: ConsoleTaskJsonValue };
export interface ConsolePluginTask {
  readonly id: string;
  readonly ownership: 'administrator';
  readonly title: string;
  readonly target: Readonly<{
    endpoint: Readonly<{ adapter: string; id: string }>;
    kind: 'private' | 'group' | 'channel'; id: string;
    parent?: Readonly<{ kind: 'private' | 'group' | 'channel'; id: string }>;
    threadId?: string;
  }>;
  readonly state: 'scheduled' | 'paused' | 'running' | 'unknown' | 'succeeded' | 'failed' | 'cancelled';
  readonly createdAt: number;
  readonly nextRunAt?: number;
  readonly lastRunAt?: number;
  readonly timezone?: string;
  readonly detail?: string;
  readonly parameters: Readonly<Record<string, ConsoleTaskJsonValue>>;
  readonly actions: readonly ('pause' | 'resume' | 'cancel' | 'update')[];
}
export interface ConsolePluginTaskProvider {
  /** Authoritative PluginId from the committed snapshot's own resource scope. */
  readonly owner: string;
  readonly packageName: string;
  readonly title: string;
  readonly description: string;
  readonly schema: Readonly<Record<string, ConsoleTaskJsonValue>>;
  readonly effects: readonly string[];
  readonly revision: string;
  readonly tasks: readonly ConsolePluginTask[];
  /** Durable mutation acknowledgements; these do not confirm external delivery. */
  readonly receipts: readonly Readonly<{ requestId: string; taskId: string; operation: 'create' | 'pause' | 'resume' | 'cancel' | 'update' }>[];
}
export interface ConsolePluginTaskProviders {
  readonly generation: number;
  readonly providers: readonly ConsolePluginTaskProvider[];
}
export interface ConsolePluginTaskMutationResult {
  readonly generation: number;
  readonly provider: ConsolePluginTaskProvider;
}

export interface ConsoleEndpointEventData {
  readonly adapter: string;
  readonly endpointKey: string;
}

export type ConsoleProxyMediaKind = 'image' | 'video' | 'audio' | 'file';

export interface ConsoleProxyMediaRequest {
  readonly url: string;
  readonly adapter?: string;
  readonly endpoint?: string;
  readonly kind?: ConsoleProxyMediaKind;
}

export interface ConsoleProxyMediaResult {
  readonly ok: boolean;
  readonly dataUrl?: string;
  readonly mimeType?: string;
  readonly byteLength?: number;
  readonly refreshedUrl?: string;
  readonly error?: string;
}

export interface ConsoleEventActor {
  readonly id: string;
  readonly name?: string;
  /** Public HTTP(S) avatar address reported by the Adapter (message senders only). */
  readonly avatar?: string;
}

export interface ConsoleEventParent {
  readonly id: string;
  readonly type: 'group' | 'guild';
  readonly name?: string;
}

export interface ConsoleEventChannel {
  readonly id: string;
  readonly type: string;
  readonly name?: string;
  readonly parent?: ConsoleEventParent;
}

export interface ConsoleRequestEventData extends ConsoleEndpointEventData {
  readonly id: number;
  readonly platformRequestId: string;
  readonly type: string;
  readonly sender: ConsoleEventActor;
  readonly comment: string;
  readonly channel: ConsoleEventChannel;
  readonly timestamp: number;
  readonly canAct?: boolean;
}

export interface ConsoleNoticeEventData extends ConsoleEndpointEventData {
  readonly id: number;
  readonly noticeType: string;
  readonly channel: ConsoleEventChannel;
  readonly payload: string;
  readonly timestamp: number;
}

export interface ConsoleMessageReactionEventData extends ConsoleEndpointEventData {
  readonly conversation: NonNullable<ConsoleMessageEventData['conversation']>;
  readonly channelType: string;
  readonly channelId: string;
  /** Platform id of the reacted message (`inbox.messages` `platformMessageId`). */
  readonly messageId: string;
  /** Who reacted; the account itself is its endpoint key. Absent when the platform does not say. */
  readonly actor?: Readonly<{ id: string; name?: string }>;
  /** Platform reaction value (same vocabulary as `endpoint.react_message` `emoji`). */
  readonly reaction: string;
  readonly operation: 'added' | 'removed';
  readonly timestamp: number;
}

export interface ConsoleMessageEventData extends ConsoleEndpointEventData {
  /** Exact runtime identity; includes parent and thread when present. */
  readonly conversation?: Readonly<{
    endpoint: Readonly<{ id: string; adapter: string }>;
    kind: string;
    id: string;
    parent?: Readonly<{ kind: string; id: string }>;
    threadId?: string;
  }>;
  readonly direction: 'inbound' | 'outbound';
  readonly channelType: string;
  readonly channelId: string;
  readonly content: unknown;
  readonly timestamp: number;
  readonly messageId?: string;
  readonly sender?: unknown;
  readonly requester?: unknown;
  /** Projection handed to the Endpoint; no remote display guarantee. */
  readonly rendering?: Readonly<{
    forms: readonly ('text' | 'image' | 'native')[];
    fallbacks: readonly ('renderer_unavailable' | 'renderer_failed' | 'media_unsupported'
      | 'html_text_policy' | 'markdown_text_policy' | 'interactive_text_policy' | 'segment_degraded')[];
  }>;
}

/**
 * The settled outcome of one inbound message (ADR 0061), as the Sandbox and the trace pages show it
 * (`GET /conversations/outcomes`, zhinjs/zhin#1250). Codes plus localized text; no message body and
 * no administrator detail.
 */
export interface ConsoleConversationOutcome {
  readonly id: string;
  readonly messageId?: string;
  readonly settledAt: number;
  /** ADR 0061 outcome code (`not_addressed`, `refused`, `command_replied`, `filtered_by_policy`, …). */
  readonly outcome: string;
  /** Closed sub-reason (`prefix_mismatch`, `no_command_not_ambient`, `simulated-sender`, …). */
  readonly reason?: string;
  readonly stage: string;
  readonly addressed: boolean;
  /** Whether the bot said something in chat: `yes`, `no` (by design) or `throttled`. */
  readonly reply: 'yes' | 'no' | 'throttled';
  readonly command?: string;
  readonly turnId?: string;
  readonly errorId?: string;
  /** Sender-facing explanation in the requested locale (the operator text is not returned). */
  readonly text: string;
}

/** `GET /conversations/outcomes` data (newest first, at most 20; only the live connection owner's messages). */
export interface ConsoleConversationOutcomeList {
  readonly sessionKey: string;
  /** False: the outcome log is process memory (a restart clears it). */
  readonly persistent: boolean;
  readonly outcomes: readonly ConsoleConversationOutcome[];
}

/** Bounded process-local processing facts, available only to full-scope operators. */
export interface ConsoleMessageDiagnostic {
  readonly id: string;
  readonly generation: number;
  readonly conversation: NonNullable<ConsoleMessageEventData['conversation']>;
  readonly messageId?: string;
  readonly startedAt: number;
  readonly endedAt?: number;
  readonly status: 'processing' | 'completed' | 'failed';
  /** Steps or deliveries exceeded their bounded per-record retention. */
  readonly truncated: boolean;
  /** Agent means handed to the ingress route; it does not prove an Agent turn completed. */
  readonly route?: 'interaction' | 'middleware' | 'command' | 'agent' | 'unmatched'
    | 'self_echo' | 'duplicate' | 'bot_origin' | 'dedup_error';
  readonly command?: string;
  readonly dispatchStatus?: 'unmatched' | 'invalid' | 'denied' | 'limited' | 'executed';
  /** Admission refusal, not a platform delivery failure. Busy has no fabricated waiting time. */
  readonly limit?: Readonly<{
    reason: 'cooldown' | 'busy' | 'capacity' | 'operation_unavailable' | 'identity_unavailable' | 'service_unavailable';
    retryAfterMs?: number;
  }>;
  readonly steps: readonly Readonly<{
    stage: 'received' | 'origin' | 'prefix' | 'middleware' | 'handlers' | 'dispatch' | 'delivery';
    status: string;
    at: number;
  }>[];
  /** ADR 0061: the settled outcome (absent while processing; older Hosts omit it). */
  readonly outcome?: Readonly<{
    id: string;
    outcome: string;
    reason?: string;
    stage: string;
    addressed: boolean;
    facets: readonly string[];
  }>;
  readonly deliveries: readonly Readonly<{
    /** Actual destination; a command may explicitly send outside the source conversation. */
    conversation: NonNullable<ConsoleMessageEventData['conversation']>;
    status: 'sent' | 'suppressed' | 'unsupported' | 'rejected' | 'failed';
    failureCode?: string;
    deliveryUnknown?: boolean;
    rendering?: ConsoleMessageEventData['rendering'];
  }>[];
}

export interface ConsoleEventPayloadMap {
  readonly 'notice.receive': ConsoleNoticeEventData;
  readonly 'request.receive': ConsoleRequestEventData;
  readonly 'message.receive': ConsoleMessageEventData;
  readonly 'message.reaction': ConsoleMessageReactionEventData;
  readonly 'endpoint.lifecycle': ConsoleEndpointEventData;
  readonly 'endpoint.login.pending': ConsoleLoginTask;
  readonly 'endpoint.login.expired': ConsoleLoginTask;
  readonly 'endpoint.login.flow': ConsoleLoginFlow;
  readonly sync: Readonly<{ key: string; value: unknown }>;
  readonly 'init-data': Readonly<{ timestamp: number }>;
  readonly 'config:updated': Readonly<{
    pluginName: string | null;
    keys?: readonly string[];
    /** Exact document paths written by `config:patch`; absent for whole-key or source writes. */
    paths?: readonly (readonly string[])[];
    revision?: string;
  }>;
  readonly 'workrooms:updated': Readonly<{ revision: string }>;
  readonly 'hmr:reload': Readonly<Record<string, unknown>>;
  readonly 'system:restarting': Readonly<Record<string, unknown>>;
}

export type KnownConsoleEventType = keyof ConsoleEventPayloadMap;
export type ConsoleEventDelivery = 'live' | 'history';
export type ConsoleEventData<Type extends string> =
  Type extends KnownConsoleEventType ? ConsoleEventPayloadMap[Type] : unknown;

/** Canonical event shared by SSE delivery, HTTP history and client listeners. */
export interface ConsoleEventEnvelope<
  Type extends string = string,
  Data = ConsoleEventData<Type>,
> {
  readonly runtimeId: string;
  readonly eventId: number;
  readonly type: Type;
  readonly data: Data;
  readonly timestamp: number;
  /** Client-side delivery metadata; absent on Host history records. */
  readonly delivery?: ConsoleEventDelivery;
}

/** Discriminated union for reducers that consume every built-in event type. */
export type KnownConsoleEventEnvelope = {
  [Type in KnownConsoleEventType]: ConsoleEventEnvelope<Type, ConsoleEventPayloadMap[Type]>
}[KnownConsoleEventType];

export interface ConsoleEventHistoryQuery {
  readonly runtimeId?: string;
  readonly after?: number;
  readonly limit?: number;
}

export interface ConsoleEventHistoryPage {
  readonly runtimeId: string;
  readonly items: readonly ConsoleEventEnvelope[];
  readonly oldestAvailableEventId: number | null;
  readonly latestEventId: number;
  readonly nextAfter: number;
  readonly hasMore: boolean;
  /** True when the requested runtime/cursor can no longer be resumed exactly. */
  readonly gap: boolean;
}

export interface ConsoleInboxNoticesQuery {
  readonly adapter: string;
  readonly endpointKey: string;
  readonly limit?: number;
  readonly offset?: number;
  /** Return only durable rows that have not been marked consumed. */
  readonly unreadOnly?: boolean;
}

export interface ConsoleInboxNoticeRow {
  readonly id: number;
  readonly platformNoticeId: string;
  readonly noticeType: string;
  readonly subType?: string;
  readonly channel: ConsoleEventChannel;
  readonly operator?: ConsoleEventActor;
  readonly target?: ConsoleEventActor;
  readonly payload: string;
  readonly timestamp: number;
  readonly consumed: boolean;
  readonly consumedAt?: number;
}

export interface ConsoleInboxRequestRow {
  readonly id: number;
  readonly platformRequestId: string;
  readonly type: string;
  readonly subType?: string;
  readonly actor: ConsoleEventActor;
  readonly comment?: string;
  readonly channel: ConsoleEventChannel;
  readonly timestamp: number;
  readonly resolved: boolean;
  readonly resolvedAt?: number;
  readonly adapter?: string;
  readonly endpointKey?: string;
}

export interface ConsoleInboxMessageRow {
  readonly id: number;
  readonly platformMessageId: string;
  readonly sender: ConsoleEventActor;
  readonly content: unknown;
  readonly raw: unknown;
  readonly timestamp: number;
  readonly channel: ConsoleEventChannel;
  readonly adapter?: string;
  readonly endpointKey?: string;
  readonly direction?: ConsoleMessageEventData['direction'];
  readonly rendering?: ConsoleMessageEventData['rendering'];
  readonly conversation?: ConsoleMessageEventData['conversation'];
}

export interface ConsoleInboxNoticesResult {
  readonly notices: readonly ConsoleInboxNoticeRow[];
  readonly inboxEnabled: boolean;
}

export interface ParsedConsoleSseFrame {
  readonly eventId?: number;
  readonly runtimeId?: string;
  readonly timestamp?: number;
  readonly type: string;
  readonly data: unknown;
}

/** Parse one complete SSE frame while preserving the standard `event:` field. */
export function parseConsoleSseFrame(frame: string): ParsedConsoleSseFrame | null {
  let type = '';
  let rawId = '';
  let runtimeId = '';
  let rawTimestamp = '';
  const dataLines: string[] = [];
  for (const rawLine of frame.split(/\r?\n/u)) {
    if (!rawLine || rawLine.startsWith(':')) continue;
    const separator = rawLine.indexOf(':');
    const field = separator < 0 ? rawLine : rawLine.slice(0, separator);
    let value = separator < 0 ? '' : rawLine.slice(separator + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') type = value;
    else if (field === 'id') rawId = value;
    else if (field === 'runtime') runtimeId = value;
    else if (field === 'timestamp') rawTimestamp = value;
    else if (field === 'data') dataLines.push(value);
  }
  if (dataLines.length === 0) return null;
  let data: unknown;
  try {
    data = JSON.parse(dataLines.join('\n')) as unknown;
  } catch {
    return null;
  }
  const parsedId = Number(rawId);
  const eventId = rawId && Number.isSafeInteger(parsedId) && parsedId > 0
    ? parsedId
    : undefined;
  const parsedTimestamp = Number(rawTimestamp);
  const timestamp = rawTimestamp && Number.isSafeInteger(parsedTimestamp) && parsedTimestamp > 0
    ? parsedTimestamp
    : undefined;
  const embeddedType = isRecord(data) && typeof data.type === 'string' ? data.type : '';
  return Object.freeze({
    ...(eventId === undefined ? {} : { eventId }),
    ...(runtimeId ? { runtimeId } : {}),
    ...(timestamp === undefined ? {} : { timestamp }),
    type: type || embeddedType || 'message',
    data,
  });
}

/** Stable capability ids advertised by `endpoint.list` / `endpoint.info`. */
export const ENDPOINT_MANAGEMENT_CAPABILITIES = [
  'listFriends',
  'listGroups',
  'listChannels',
  'listGroupMembers',
  'listRequests',
  'approveRequest',
  'rejectRequest',
  'kickGroupMember',
  'muteGroupMember',
  'setGroupAdmin',
  'deleteFriend',
] as const;

export type EndpointManagementCapability =
  (typeof ENDPOINT_MANAGEMENT_CAPABILITIES)[number];

/**
 * Marker on the `data` of `endpoint.friends` / `endpoint.groups` / `endpoint.channels` /
 * `endpoint.group_members` when the Adapter does not offer that read (#1250). It is not an error:
 * the list is empty, `count` is 0 and the Console shows the capability as not provided instead of a
 * read failure. Absent `status` means the read succeeded.
 */
export interface ConsoleEndpointCapabilityUnsupported {
  readonly status: 'unsupported';
  readonly capability: EndpointManagementCapability;
  /** Human-readable explanation (Chinese), safe to display. */
  readonly message: string;
}

/** `data` of an Endpoint list read: `items` under `key`, plus the unsupported marker when not offered. */
export type ConsoleEndpointListReply<K extends 'friends' | 'groups' | 'channels' | 'members', T> =
  | (Readonly<Record<K, readonly T[]>> & { readonly count: number; readonly status?: undefined })
  | (Readonly<Record<K, readonly never[]>> & { readonly count: 0 } & ConsoleEndpointCapabilityUnsupported);

/** True when an Endpoint list reply says the Adapter does not offer the read. */
export function isConsoleEndpointCapabilityUnsupported(value: unknown): value is ConsoleEndpointCapabilityUnsupported {
  return typeof value === 'object' && value !== null
    && (value as { status?: unknown }).status === 'unsupported'
    && typeof (value as { capability?: unknown }).capability === 'string';
}

/**
 * `failed`: start failed and waits for a person (configuration, interactive login);
 * `retrying`: start failed, an automatic retry is scheduled (`nextRetryAt`);
 * `awaiting_assist`: starting, and the login flow waits for a person (LoginAssist).
 */
export type ConsoleEndpointPhase =
  | 'pending'
  | 'starting'
  | 'awaiting_assist'
  | 'online'
  | 'offline'
  | 'reconnecting'
  | 'retrying'
  | 'failed'
  | 'unconfigured';

export type ConsoleEndpointOperation = 'recall' | 'edit' | 'reaction' | 'typing';

/** Why an account start failed (aligned with the MCP client failure categories, #1250). */
export type ConsoleEndpointFailureCategory = 'auth' | 'network' | 'timeout' | 'config' | 'process_exit' | 'unknown';

export interface ConsoleEndpointFailure {
  readonly category: ConsoleEndpointFailureCategory;
  /** Short and redacted (no URL credentials, query strings or credential values); ≤ 200 chars. */
  readonly message: string;
  /** Epoch milliseconds of the failed attempt. */
  readonly at: number;
}

/** Raw transport state an Adapter reports for an Endpoint. */
export type ConsoleEndpointTransportState = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed' | 'stopped' | 'unknown';

const ENDPOINT_TRANSPORT_LABELS: Readonly<
  Partial<Record<ConsoleLocale, Readonly<Record<ConsoleEndpointTransportState, string>>>>
  & { readonly 'zh-CN': Readonly<Record<ConsoleEndpointTransportState, string>>; readonly en: Readonly<Record<ConsoleEndpointTransportState, string>> }
> = Object.freeze({
  'zh-CN': Object.freeze({ idle: '未连接', connecting: '连接中', open: '已连接', reconnecting: '重连中', closed: '已断开', stopped: '已停用', unknown: '状态未知' }),
  en: Object.freeze({ idle: 'Not connected', connecting: 'Connecting', open: 'Connected', reconnecting: 'Reconnecting', closed: 'Disconnected', stopped: 'Stopped', unknown: 'Unknown' }),
});

/** Readable text of an Endpoint transport state (`open` → `已连接`); unknown values map to the unknown label. */
export function endpointTransportLabel(state: string | undefined, locale: ConsoleLocale = 'zh-CN'): string {
  const labels = ENDPOINT_TRANSPORT_LABELS[locale] ?? ENDPOINT_TRANSPORT_LABELS['zh-CN'];
  return labels[(state ?? 'unknown') as ConsoleEndpointTransportState] ?? labels.unknown;
}

/** Endpoint row shared by the Host and Remote Console. */
export interface ConsoleEndpointSummary {
  /** Canonical target for projection and message correlation, independent of display names. */
  readonly endpoint?: Readonly<{ id: string; adapter: string }>;
  readonly name: string;
  readonly adapter: string;
  readonly connected: boolean;
  readonly status: 'online' | 'offline';
  readonly admitted?: boolean;
  /** False when the operator switched the account off (survives restarts); absent from older Hosts. */
  readonly desiredEnabled?: boolean;
  readonly transportState?: ConsoleEndpointTransportState;
  /** Readable (Chinese) text of `transportState`, e.g. `已连接` for `open` (#1250); absent from older Hosts. */
  readonly transportLabel?: string;
  readonly eventDiagnostics?: Readonly<{ buffered: number; dropped: number; dispatchFailures: number }>;
  readonly owner?: string;
  readonly phase?: ConsoleEndpointPhase;
  /** Start attempts of the background start supervision (0 = none pending). */
  readonly startAttempt?: number;
  /** Last failed start (code only, epoch milliseconds) while the account is not online. */
  readonly startFailure?: Readonly<{ code: string; at: number }>;
  /** Epoch milliseconds of the next automatic start retry. */
  readonly nextRetryAt?: number;
  /** Classified, redacted reason of the last failed start while the account is not online (#1250). */
  readonly lastError?: ConsoleEndpointFailure;
  readonly pendingLogin?: boolean;
  /** ADR 0058: step of the unfinished login flow (1-based). */
  readonly loginStep?: Readonly<{ index: number; total: number; title: string }>;
  /** ADR 0058: the Adapter's login declaration (absent = no Console login actions). */
  readonly login?: ConsoleAdapterLoginDeclaration;
  /** ADR 0058 P5: a `credential` account whose last start failed authentication (fix the configured token, then restart). */
  readonly loginFailure?: Readonly<{ code: 'credential_invalid'; next: 'relogin' }>;
  readonly pendingRequestCount?: number;
  readonly pendingNoticeCount?: number;
  readonly operations?: readonly ConsoleEndpointOperation[];
  readonly managementCapabilities?: readonly EndpointManagementCapability[];
  readonly nickname?: string;
  readonly avatarUrl?: string;
  /** Epoch milliseconds when this endpoint last transitioned to connected. */
  readonly connectedAt?: number;
  /** Process-local per-endpoint message counters since startup. */
  readonly messageStats?: Readonly<{ readonly sent: number; readonly received: number }>;
  /** Optional contact counts reported by adapters that maintain friend/group/channel rosters. */
  readonly contacts?: Readonly<{ readonly friends?: number; readonly groups?: number; readonly channels?: number; readonly members?: number }>;
  /**
   * Per conversation kind, from the Adapter's capability profile. `quote`: `endpoint.send_message`
   * accepts `replyTo: { messageId }` there and sends a native quote-reply. Absent on older Hosts:
   * treat every kind as not supporting it.
   */
  readonly kinds?: ConsoleEndpointKindFeatures;
}

/** Console-facing facts of one Endpoint per conversation kind (see `ConsoleEndpointSummary.kinds`). */
export type ConsoleEndpointKindFeatures = Readonly<Partial<Record<'private' | 'group' | 'channel', ConsoleEndpointKindFacts>>>;

/**
 * One conversation kind of an Endpoint. `quote`: `endpoint.send_message` takes `replyTo`.
 * `recall`: `endpoint.recall_message` is supported there; `timeLimitSeconds` is the platform's window
 * for a plain member's own messages (absent = none declared). `reaction`: `endpoint.react_message` is
 * supported there; `emojis` is the vocabulary (`value` goes into `emoji`), empty when the platform
 * declares none. Both are absent on older Hosts and where unsupported.
 */
export type ConsoleEndpointKindFacts = Readonly<{
  quote: boolean;
  recall?: Readonly<{ timeLimitSeconds?: number }>;
  reaction?: Readonly<{ emojis: readonly Readonly<{ value: string; label?: string }>[] }>;
}>;

export const SIDE_EVENT_NAMES = {
  ...SIDE_EVENT_PUSH,
  ...SIDE_EVENT_RPC,
  ...INBOX_RPC,
  ...ENDPOINT_RPC,
  ...LOGIN_RPC,
} as const;

export type ConsoleInboxEventKind = 'message' | 'request' | 'notice';

export interface ConsoleInboxEvent {
  readonly type: string;
  readonly kind: ConsoleInboxEventKind;
  readonly adapter: string;
  readonly endpointKey: string;
  readonly payload: Readonly<Record<string, unknown>>;
}

/** Validate and classify a persistence-worthy canonical push. */
export function parseConsoleInboxEvent(
  input: { readonly type?: unknown; readonly data?: unknown },
): ConsoleInboxEvent | null {
  const type = String(input.type ?? '');
  if (!isRecord(input.data)) return null;
  const kind = inboxKindForPushType(type);
  if (!kind) return null;
  const adapter = nonEmptyString(input.data.adapter);
  const endpointKey = nonEmptyString(input.data.endpointKey);
  if (!adapter || !endpointKey) return null;
  return Object.freeze({
    type,
    kind,
    adapter,
    endpointKey,
    payload: Object.freeze({ ...input.data }),
  });
}

function inboxKindForPushType(type: string): ConsoleInboxEventKind | null {
  if (type === SIDE_EVENT_PUSH.MESSAGE_RECEIVE) return 'message';
  if (type === SIDE_EVENT_PUSH.REQUEST_RECEIVE) return 'request';
  if (type === SIDE_EVENT_PUSH.NOTICE_RECEIVE) return 'notice';
  return null;
}

export interface ConsoleRpcMessage {
  readonly type?: unknown;
  readonly requestId?: unknown;
  readonly data?: unknown;
  readonly [key: string]: unknown;
}

export const CONFIG_RPC = Object.freeze({
  GET: 'config:get',
  GET_ALL: 'config:get-all',
  GET_SOURCE: 'config:get-source',
  EXPLAIN: 'config:explain',
  REPLACE_SOURCE: 'config:replace-source',
  SET: 'config:set',
  PATCH: 'config:patch',
  /** Trusted project administration; ordinary page patches retain their allowlist. */
  PATCH_PROJECT: 'config:patch-project',
  /** Trusted project read (full scope): one path or the whole document, masked unless `reveal`. */
  GET_PROJECT: 'config:get-project',
  APPLY: 'config:apply',
} as const);

/**
 * Host config sub-paths that ordinary-user Console pages may write through `config:patch`
 * without naming a plugin (`instanceKey` omitted). Everything else in Host config stays
 * reachable only through `config:set` / `config:replace-source` (advanced editors).
 */
export const HOST_CONFIG_PATCH_PATHS: readonly (readonly string[])[] = Object.freeze([
  Object.freeze(['ai', 'trigger', 'ambient']),
]);

/** Limits shared by Host validation and clients. */
export const CONFIG_PATCH_LIMITS = Object.freeze({
  maxOperations: 32,
  maxPathDepth: 16,
  maxSegmentLength: 128,
} as const);

export type ConsoleConfigPatchOperation =
  | Readonly<{ op: 'set'; path: readonly string[]; value: unknown }>
  | Readonly<{ op: 'remove'; path: readonly string[] }>;

/**
 * Scoped, revision-checked config write.
 * - `instanceKey` set: paths must stay inside `[instanceKey, ...]` or a Host sub-path the
 *   plugin declares in its schema root `x-zhin-config.patchPaths` (e.g. `"ai.decisions"`).
 * - `instanceKey` omitted: paths must stay inside {@link HOST_CONFIG_PATCH_PATHS}.
 * Paths are absolute document paths (`['ai', 'trigger', 'ambient', 'mode']`).
 */
export interface ConsoleConfigPatchRequest {
  readonly instanceKey?: string;
  readonly expectedRevision: string;
  readonly patches: readonly ConsoleConfigPatchOperation[];
  /**
   * Where literal values of schema-marked secret fields are stored. `env` (default): in the
   * project's `.env`, the config keeping a `${VAR}` reference (the field's existing reference
   * name, or a canonical one such as `HTTP_TOKEN`). `plain`: written into the config file as given.
   */
  readonly secretStorage?: 'env' | 'plain';
}

/** Transport-only metadata. No configuration values, expanded environment or private resources. */
export interface ConsoleConfigApplication {
  readonly operationId: string;
  readonly sourceRevision: string;
  readonly saved: boolean;
  readonly generation: number;
  readonly applicationRevision: number;
  readonly groups: readonly Readonly<{
    id: string;
    paths: readonly (readonly string[])[];
    effect: 'in-place' | 'replace-resource' | 'reconnect-endpoint' | 'reload-plugin' | 'restart-process';
    status: 'applied' | 'restart-pending' | 'blocked' | 'failed' | 'superseded' | 'unknown';
    reasonCode?: string;
    dependsOn: readonly string[];
  }>[];
}

export interface ConsoleConfigApplicationStatus {
  readonly application?: ConsoleConfigApplication;
  /** The file was saved; application was unconfirmed, superseded or rejected. Never a save failure. */
  readonly applicationError?: 'unconfirmed' | 'superseded' | 'invalid';
}

export type ConsoleConfigApplyResult =
  | Readonly<{ status: 'applied'; application: ConsoleConfigApplication }>
  | Readonly<{ status: 'conflict'; revision: string; message: string }>
  | Readonly<{ status: 'invalid'; message: string }>
  | Readonly<{ status: 'unconfirmed'; message: string }>;

/** A trusted project write may reach storage without obtaining its acknowledgement. */
/** `config:get-project` request: omit `path` (or pass `[]`) to read the whole document. */
export interface ConsoleConfigProjectReadRequest {
  readonly path?: readonly string[];
  /** Return stored values verbatim; otherwise schema/secret/env-reference values are masked. */
  readonly reveal?: boolean;
}

/** `config:get-project` result. `value` is absent when `exists` is false. */
export type ConsoleConfigProjectRead = Readonly<{
  revision: string;
  path: readonly string[];
  exists: boolean;
  value?: unknown;
  /**
   * True when at least one value in `value` was masked; false for an explicit `reveal`, a missing
   * path, or a masked-mode read that had nothing to mask (#1250).
   */
  redacted: boolean;
}>;

export type ConsoleConfigProjectPatchResult = ConsoleConfigPatchResult | Readonly<{
  status: 'unconfirmed';
  expectedRevision: string;
  message: string;
}>;

export type ConsoleConfigPatchResult =
  | Readonly<{
    status: 'saved';
    revision: string;
    /** Current pending restart groups; older Hosts infer it from changed Host sections. */
    restartRequired: boolean;
    application?: ConsoleConfigApplication;
    applicationError?: 'unconfirmed' | 'superseded' | 'invalid';
    paths: readonly (readonly string[])[];
    /** Environment references in the written sections that are not defined yet (warning only). */
    missingEnv: readonly string[];
    /** Secret fields whose written value was stored in `.env` as `variable` (the config holds `${variable}`). Never values. */
    envSecrets?: readonly Readonly<{ path: readonly string[]; variable: string }>[];
    message: string;
  }>
  | Readonly<{
    status: 'conflict';
    /** Latest revision; retry with it after showing `current` to the user. */
    revision: string;
    /** Latest stored value at each requested path (`undefined` when absent). */
    current: readonly Readonly<{ path: readonly string[]; value: unknown }>[];
    message: string;
  }>
  | Readonly<{
    status: 'invalid';
    revision: string;
    /**
     * `env-write-required` (#1250): the write would store secret values in `.env` and the caller
     * lacks `ops.env.write`; nothing was saved. Absent for ordinary validation failures.
     */
    code?: 'env-write-required';
    errors: readonly Readonly<{ path: string; message: string }>[];
    missingEnv: readonly string[];
    message: string;
  }>;

/**
 * Console plugin management RPC names. Mutations remain full-scope only. Package installs,
 * updates and uninstalls are gateway dependency transactions (`gateway.packages.*`, ADR 0054 §4);
 * the instance only plans them read-only here.
 */
export const PLUGIN_RPC = Object.freeze({
  INSPECT: 'plugin:inspect',
  APPLY: 'plugin:apply',
  PLAN_VERIFICATION: 'plugin:plan-verification',
  VERIFY: 'plugin:verify',
  PLAN_INSTALL: 'plugin:plan-install',
  PLAN_UNINSTALL: 'plugin:plan-uninstall',
  PLAN_UPDATE: 'plugin:plan-update',
  VALIDATE_CONFIG: 'plugin:validate-config',
  DIAGNOSE: 'plugin:diagnose',
  SET_ENABLED: 'plugin:set-enabled',
} as const);

/**
 * Plugin-registered Console RPC (#970): `plugin.<pluginId>.status` / `plugin.<pluginId>.<action>`.
 * `<pluginId>` is the owner PluginId (`root`, `root/typesafe`, ...). Sent through the same
 * `/api/console/request` envelope as every other Console RPC, with the payload in `data`.
 */
export const PLUGIN_CONSOLE_RPC_PREFIX = 'plugin.' as const;
const pluginConsoleRpcTypePattern = /^plugin\.(root(?:\/[a-z0-9][a-z0-9-]*)*)\.([a-z][a-z0-9-]{0,63})$/u;

export interface PluginConsoleRpcAddress {
  readonly pluginId: string;
  readonly method: string;
}

export function pluginConsoleRpcType(pluginId: string, method: string): string {
  const type = `${PLUGIN_CONSOLE_RPC_PREFIX}${pluginId}.${method}`;
  if (!parsePluginConsoleRpcType(type)) throw new TypeError(`Invalid plugin Console RPC: ${pluginId} ${method}`);
  return type;
}

/** Returns null for anything that is not a well-formed plugin Console RPC type. */
export function parsePluginConsoleRpcType(type: unknown): PluginConsoleRpcAddress | null {
  if (typeof type !== 'string' || type.length > 640 || !type.startsWith(PLUGIN_CONSOLE_RPC_PREFIX)) return null;
  const match = pluginConsoleRpcTypePattern.exec(type);
  return match ? Object.freeze({ pluginId: match[1]!, method: match[2]! }) : null;
}

export type ConsoleConfigFormat = 'yaml' | 'json';

export interface ConsoleConfigSource extends ConsoleConfigApplicationStatus {
  readonly source: string;
  readonly format: ConsoleConfigFormat;
  readonly revision: string;
  readonly configKeys: readonly string[];
  /** Paths resolved by the same authority used for key mutations; never infer from labels. */
  readonly configPaths?: Readonly<Record<string, readonly string[]>>;
}

/** Metadata only: never includes config/default/environment values or historical input provenance. */
export interface ConsoleConfigFieldEvidence {
  readonly path: readonly string[];
  readonly candidateOrigin: 'file' | 'schema-default' | 'unset' | 'unknown';
  readonly generationMatch: 'equal' | 'different' | 'redacted' | 'unknown';
  readonly generationOrigin: 'unknown';
}
export interface ConsoleConfigExplanation {
  readonly instanceKey: string;
  readonly revision: string;
  readonly projectRevision: string;
  readonly generation: number | null;
  readonly projection: 'supported' | 'unsupported';
  readonly reason?: 'schema-unavailable' | 'schema-drift' | 'custom-resolver' | 'complex-schema' | 'instance-unavailable' | 'bound-exceeded' | 'candidate-invalid';
  readonly fields: readonly ConsoleConfigFieldEvidence[];
}

export const AGENT_COLLABORATION_RPC = Object.freeze({
  ENGAGEMENTS_LIST: 'agent.engagements.list',
  ENGAGEMENTS_GET: 'agent.engagements.get',
  VENUES_LIST: 'agent.venues.list',
} as const);

export interface ConsoleEngagementSummary {
  readonly engagementId: string;
  readonly venue?: string;
  readonly status: 'running' | 'completed' | 'failed';
  readonly startedAt: number;
  readonly endedAt?: number;
  readonly eventCount: number;
  readonly hops: number;
  readonly turns: number;
  readonly tokensUsed: number;
  readonly wallClockMs: number;
  readonly participants: readonly string[];
  readonly stopReason?: string;
}

export interface ConsoleEngagementDetail {
  readonly summary: ConsoleEngagementSummary;
  readonly events: readonly Record<string, unknown>[];
  readonly board: readonly Readonly<{
    key: string;
    value: unknown;
    version: number;
    updatedBy: Readonly<Record<string, unknown>>;
    updatedAt: number;
  }>[];
}

export interface ConsoleVenueDefinition {
  readonly key: string;
  readonly channel: Readonly<{
    endpoint: Readonly<{ adapter: string; id: string }>;
    kind: 'private' | 'group' | 'channel';
    id: string;
    parent?: Readonly<{ kind: 'private' | 'group' | 'channel'; id: string }>;
    threadId?: string;
  }>;
  readonly floor?: 'moderated' | 'open';
}

export * from './locale.js';
export * from './login.js';
export * from './permissions.js';
export * from './plugin-permissions.js';
export * from './navigation.js';
export * from './feature.js';
export * from './session-key.js';
export * from './chat-roles.js';
export * from './chat-blocks.js';
export * from './chat-principals.js';
export * from './attention.js';
export * from './gateway.js';
export * from './introspection.js';
export * from './send-failure.js';
export * from './api-error.js';
export * from './status.js';
export * from './capabilities.js';
export * from './env.js';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | null {
  const result = value == null ? '' : String(value).trim();
  return result || null;
}
