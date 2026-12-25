import type { EndpointChildLease, EndpointControl, EndpointManagement } from '@zhin.js/adapter';
import type { JSXElement } from '@zhin.js/jsx';
import { commandFeatureId, isCommandIndex, type CommandMenuPage } from '@zhin.js/command';
import {
  createRootPrivateToken,
  resolveLocale,
  type PluginId,
  type RuntimeSnapshot,
  type SnapshotLease,
  type SnapshotReader,
  type Locale,
  operationInputBinding,
  operationInputOutcome,
  operationInputSignal,
  operationInputResources,
  operationInputSnapshot,
  operationSession,
  type OperationInputOutcomeCandidate,
  type OperationSession,
  type OperationResourceView,
  type CapabilityOperationFactory,
} from '@zhin.js/kernel';
import type { ConversationRef, DeliveryReceipt, MessageRef, PlatformStanding, SelfProfilePort } from '@zhin.js/im';
import type { ChatRole, ChatRoleLevels } from '../../built/roles.js';
import type { MessageOrigin } from './inbound-origin.js';
import { inboundOutcomeSink, type InboundOutcomeSink } from './inbound-outcome-ledger.js';
import type { CoreReplyStream, OpenReplyStreamOptions } from './progressive-reply.js';
import type { MediaRef, Segment } from '../../built/segment-contract/types.js';
import type { OutboundMediaTrust } from '../../built/outbound-media-trust.js';
// 入站段统一使用 canonical Segment SSOT（built/segment-contract）；
// 经 plugin-runtime/im/index.ts re-export，供 runtime 消费者直接引用。
export type { MediaRef, Segment };

const facades = new WeakSet<object>();

/** A frozen `{ report, enter }` port over an outcome sink (idempotent for an existing facade). */
export function inboundOutcomeFacade(sink: InboundOutcomeSink): InboundOutcomeSink {
  if (facades.has(sink)) return sink;
  const facade: InboundOutcomeSink = Object.freeze({
    report: (candidate: Parameters<InboundOutcomeSink['report']>[0]) => sink.report(candidate),
    enter: (stage: Parameters<InboundOutcomeSink['enter']>[0]) => sink.enter(stage),
    replied: (owner?: string) => sink.replied?.(owner) === true,
  });
  facades.add(facade);
  return facade;
}

/** Internal send binding retained by one inbound operation; never a wire/config field. */
export const operationEndpoint = Symbol('zhin.im.operation-endpoint');
export interface OperationEndpointSource {
  readonly [operationEndpoint]?: EndpointChildLease;
}

/** Capture while the source Message/event is active, before handing work to an asynchronous owner. */
export interface CaptureEndpointOperationInput {
  /** Canonical complete source address; never an account alias. */
  readonly target: ConversationRef;
  /** Actual source Client, checked against the selected account incarnation. */
  readonly client: unknown;
  /** Lifetime of the work that is retaining the source operation. */
  readonly signal?: AbortSignal;
  /** Author supplied by trusted composition or the owner-bound Host facade. */
  readonly requester?: PluginId;
}

/** Retained execution authority for one concrete Client; consumers must release it in finally. */
export interface CapturedEndpointOperation {
  readonly target: ConversationRef;
  readonly signal: AbortSignal;
  /** The same guarded semantic ports as ordinary calls, pinned to the retained Client. */
  readonly control?: EndpointControl;
  readonly management?: EndpointManagement;
  /** Current account facts and approved mutations, under the same retained operation. */
  readonly profile?: SelfProfilePort;
  /** Uses the ordinary renderer/middleware/delivery pipeline with the captured author. */
  send(content: SendContent, options?: Readonly<{ locale?: Locale; signal?: AbortSignal }>): Promise<DeliveryReceipt>;
  openReplyStream?(options?: OpenReplyStreamOptions): CoreReplyStream | undefined;
  /** Stops new calls and releases source/Root leases after accepted calls drain; never stops the account. */
  release(): void;
}

/** Core-only trusted operation binding; never read from message metadata. */
export const interactionOperationScope = Symbol('InteractionOperationScope');
export interface InteractionOperationScope {
  readonly snapshot: RuntimeSnapshot;
  readonly owner: PluginId;
  /** Explicit stop/source/caller lifetime; not an HMR replacement notification. */
  readonly signal?: AbortSignal;
  /** Pin one actual source Client and independently owned snapshot until the question settles. */
  readonly retain?: () => CapturedEndpointOperation;
}

/** Trusted composition port. Only Core supplies the controlled message and real held lease. */
export interface ImOperationResourcesInput {
  readonly lease: SnapshotLease;
  readonly snapshots: SnapshotReader;
  readonly message: RuntimeMessage;
  readonly owner: PluginId;
  readonly signal: AbortSignal;
  /** #1250 第 84 批: the message's conversation sequence, when it was recorded (not for a secret). */
  readonly conversationSequence?: number;
  /**
   * #1250 第 84 批: the first plugin author the operation's message view was bound from before it was
   * bound to `owner` (a plugin middleware / handler / command dispatched it, possibly over several
   * hops: P → Q → Root and Root → P → Root both name P). The Host offers the same resources as for a
   * direct dispatch except dispatch-scoped authority reserved for messages the Root dispatches itself
   * (the Agent's dispatch lease).
   */
  readonly delegatedFrom?: PluginId;
}
export interface ImOperationResourcesPort {
  open(input: ImOperationResourcesInput): OperationResourceView | undefined;
}
export const imOperationResourcesToken = createRootPrivateToken<ImOperationResourcesPort>(
  'zhin.im.operation-resources', 'Host resources for one authorized IM capability operation',
);

const componentCallBrand = 'zhin.component-call/1' as const;
const rawContentBrand = 'zhin.raw-content/1' as const;
const untrustedContentBrand = 'zhin.untrusted-content/1' as const;


export interface ComponentCall<TProps = unknown> {
  readonly $content: typeof componentCallBrand;
  readonly name: string;
  readonly props: TProps;
}

export interface RawContent<TPayload = unknown> {
  readonly $content: typeof rawContentBrand;
  readonly payload: TPayload;
}

/**
 * Content whose media does not come from plugin code: Agent model output, or values a user controls.
 * The renderer holds its media to the untrusted-source policy (`built/outbound-media-trust.ts`) before
 * outbound middleware and the Endpoint see it; its text is never template-compiled.
 */
export interface UntrustedContent {
  readonly $content: typeof untrustedContentBrand;
  readonly content: SendContent;
  readonly trust: OutboundMediaTrust;
}

/**
 * 出站内容：纯文本 / canonical Segment（一等公民，媒体与富文本的统一表达）/
 * 惰性 JSXElement / ComponentCall / RawContent / UntrustedContent，可任意嵌套数组。
 */
export type SendContent = string | Segment | JSXElement | ComponentCall | RawContent | UntrustedContent | readonly SendContent[];

/**
 * Mark content as coming from an untrusted source (ADR 0056 §2): its media may only be http(s) URLs,
 * bounded inline data, platform file tokens, or local paths that `trust.authorizePath` admits (or that
 * trusted code built with {@link trustedMediaRef}). Anything else is replaced by a visible notice and logged.
 */
export function untrustedContent(content: SendContent, trust: OutboundMediaTrust): UntrustedContent {
  if (!trust || typeof trust !== 'object' || typeof trust.source !== 'string' || !trust.source.trim()) {
    throw new TypeError('untrustedContent requires a trust policy with a source label');
  }
  return Object.freeze({ $content: untrustedContentBrand, content, trust: Object.freeze({ ...trust }) });
}

/**
 * Framework text that may quote user input (a refused argument, an error message): sent as written. Text without a placeholder marker stays a plain string.
 */
export function literalText(text: string): string | UntrustedContent {
  return text.includes('${') ? untrustedContent(text, { source: 'zhin.literal-text' }) : text;
}

export function isUntrustedContent(value: unknown): value is UntrustedContent {
  return !Array.isArray(value)
    && typeof value === 'object'
    && value !== null
    && '$content' in value
    && value.$content === untrustedContentBrand;
}

export function component<TProps>(name: string, props: TProps): ComponentCall<TProps> {
  if (!name.trim()) throw new TypeError('Component name cannot be empty');
  return Object.freeze({ $content: componentCallBrand, name, props });
}

export function raw<TPayload>(payload: TPayload): RawContent<TPayload> {
  return Object.freeze({ $content: rawContentBrand, payload });
}

export function isComponentCall(value: unknown): value is ComponentCall {
  return !Array.isArray(value)
    && typeof value === 'object'
    && value !== null
    && '$content' in value
    && value.$content === componentCallBrand;
}

export function isRawContent(value: unknown): value is RawContent {
  return !Array.isArray(value)
    && typeof value === 'object'
    && value !== null
    && '$content' in value
    && value.$content === rawContentBrand;
}

/** canonical Segment 一等公民判定（与 ComponentCall/RawContent 的 $content brand 互斥）。 */
export function isSegmentContent(value: unknown): value is Segment {
  return !Array.isArray(value)
    && typeof value === 'object'
    && value !== null
    && !('$content' in value)
    && typeof (value as { type?: unknown }).type === 'string'
    && typeof (value as { data?: unknown }).data === 'object'
    && (value as { data?: unknown }).data !== null;
}

export interface MessageSenderRef {
  readonly id: string;
  readonly name?: string;
  /** Public HTTP(S) avatar address reported by the Adapter; the Runtime drops anything else. */
  readonly avatar?: string;
  /** Normalized platform standing (ADR 0056 §1); the Runtime drops it in private chats. */
  readonly platform?: PlatformStanding;
  /** Highest zhin chat role effective in this conversation (ADR 0056 §2). Set by the Runtime only. */
  readonly chatRole?: ChatRole;
  /** Per role, the topmost level it is held at on this conversation's chain. Set by the Runtime only. */
  readonly chatRoleLevels?: ChatRoleLevels;
  /**
   * The person the sender's identity belongs to (ADR 0060 §2.3): a stored `cp_…` id, or
   * `implicit:<alias>:<userId>`. Set by the Runtime only; an adapter's own value is dropped.
   */
  readonly chatPrincipal?: string;
}

export interface IncomingMessage {
  /** Original SDK message callback object; operation-only, not a persistence field. */
  readonly event?: unknown;
  readonly platformSentAt?: number;
  readonly conversation: ConversationRef;
  readonly message?: MessageRef;
  readonly content: string;
  readonly segments?: readonly Segment[];
  readonly sender?: MessageSenderRef;
  /** Endpoint 实例名（如 ICQQ uin、sandbox bot name），区别于 conversation.endpoint.id（CapabilityId）。 */
  readonly endpointId?: string;
  /** 消息是否 @了机器人。 */
  readonly mentioned?: boolean;
  /** 引用/回复的原始消息。 */
  readonly replyTo?: { readonly id: string };
  /**
   * ADR 0067 D8: the message relays content the sender did not write themselves — a forward, an
   * inline-bot result, an automatic channel forward, a quote from another chat. The IM runtime never
   * keeps "original inbound text" evidence for such a message, whatever its segments look like.
   */
  readonly forwarded?: boolean;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

/**
 * 入站消息上下文快照 — 由 reply 闭包捕获，沿出站链路传递到模板编译。
 * 定时任务 / 跨通道发送时整个 incoming 为 undefined。
 */
export interface IncomingContext {
  readonly sender?: MessageSenderRef;
  /** 收到的消息纯文本内容。 */
  readonly content: string;
  /** 结构化消息段（图片、@、引用等）。 */
  readonly segments?: readonly Segment[];
  /** 平台原生消息 ID。 */
  readonly messageId?: string;
  /** 消息到达时间戳（ms）。 */
  readonly timestamp: number;
  /** Endpoint 实例名（如 ICQQ uin、sandbox bot name）。 */
  readonly endpointId?: string;
  /** 消息是否 @了机器人。 */
  readonly mentioned?: boolean;
}

export interface SendRequest extends OperationEndpointSource {
  /** Language captured by the sending operation; absent for explicit sends without a user. */
  readonly locale?: Locale;
  readonly conversation: ConversationRef;
  readonly requester: PluginId;
  readonly content: SendContent;
  /** Incoming message context (absent for scheduled / cross-channel sends). */
  readonly incoming?: IncomingContext;
  /** `content` is an operator's template (schedule, join welcome): expanded even if `requester` declares `messageTemplates: false`. */
  readonly operatorTemplate?: boolean;
}

/**
 * Host 侧未锚定 endpoint 的会话地址（Console RPC / OutboundHost 入参）；
 * ImRuntime 解析 adapter/endpointKey 后锚定为完整 ConversationRef。
 */
export type ConversationAddress = Omit<ConversationRef, 'endpoint'>;

export interface OutboundEnvelope {
  readonly conversation: ConversationRef;
  readonly requester: PluginId;
  readonly generation: number;
  readonly payload: unknown;
  /** Native platform Client for the Endpoint selected by `conversation`. */
  readonly $client: unknown;
  /** Literal adapter name used to validate adapter-bound middleware. */
  readonly clientAdapter?: string;
  replace(payload: unknown): void;
}

/** @public Stable IM gateway contract resolved through `outboundMessageToken`. */
export interface OutboundMessageService {
  send(request: SendRequest): Promise<DeliveryReceipt>;
  /**
   * 注册 interactive action 回跳 handler（prefix 最长匹配；返回注销函数）。
   * 平台 callback 的 action 段、'text' 端点的数字回跳与指令预填直出
   * payload 都会路由到这里。
   */
  registerInteractiveHandler(
    prefix: string,
    handler: (message: Message) => Promise<boolean> | boolean,
  ): () => void;
}


/**
 * Inbound secret guard (ADR 0060 §3.3, zhinjs/zhin#1250): recognizes a message that carries a one-time
 * secret (the chat-owner claim code) before anything else sees it. A recognized message is never
 * recorded in the conversation history, never handed to middlewares, handlers, commands, interaction
 * prompts or the Agent, and is logged and published only as {@link InboundSecretMatch.redacted}.
 */
export interface InboundSecretGuard {
  match(input: Readonly<{
    /** The text a command would be matched against (leading quotes and mentions dropped, trimmed). */
    text: string;
    /** The command prefix of this conversation (`''`: none). */
    prefix: string;
    conversation: ConversationRef;
    snapshot: RuntimeSnapshot;
  }>): InboundSecretMatch | undefined;
  /**
   * Whether an Endpoint event other than `message.receive` carries the secret: native platform events
   * (`platform.receive` and any other side event) and canonical notices, requests (a friend or join
   * request's comment) and system events. Such an event is neither recorded nor dispatched to Handlers:
   * its payload is platform-shaped, so it cannot be redacted reliably. A payload too large to inspect
   * completely should count as carrying it (fail closed).
   */
  inspectNative?(payload: unknown, event?: Readonly<{ name: string }>): boolean;
  /**
   * A notice, request or system event withheld by {@link inspectNative} was still seen on the platform
   * (a join request's comment is shown to the group's admins): revoke the secret when the payload
   * really carries it (not merely too large to inspect). Not called for `platform.receive`: the same
   * message's `message.receive` still reaches {@link match}.
   */
  discardNative?(payload: unknown, event?: Readonly<{ name: string }>): Promise<void> | void;
}

export interface InboundSecretMatch {
  /** Reported as the outcome's command (for example `claim`). */
  readonly name: string;
  /** What logs and the message event stream show instead of the text (for example `认领 ***`). */
  readonly redacted: string;
  /** Handles the message; the returned content is replied through the normal send chain by the root Plugin. */
  handle(message: Message): Promise<SendContent | undefined> | SendContent | undefined;
  /**
   * The message is dropped before {@link handle} (not ready, another bot or one of ours posted it, dedup
   * failure): a secret it carries was still seen by others, so the guard revokes it.
   */
  discard?(): Promise<void> | void;
}

export interface MessageDispatchResult {
  readonly matched: boolean;
  readonly status?: 'unmatched' | 'invalid' | 'denied' | 'limited' | 'executed';
  readonly limit?: import('@zhin.js/command').CommandExecutionLimit;
  readonly issues?: readonly Readonly<{ field: string; message: string }>[];
  readonly help?: string;
  readonly command?: string;
  readonly owner?: PluginId;
  readonly value?: unknown;
  readonly menu?: CommandMenuPage;
}

/** Canonical message value delivered to inbound middleware and handlers. */
export interface MessageBase extends Omit<IncomingMessage, 'event' | 'platformSentAt'> {
  /** Language resolved from the sender and project when this operation began. */
  readonly locale: Locale;
  /** Effective chat command environment; undefined means no resolved environment. */
  readonly commandPrefix?: string;
  readonly commandMenu?: string;
  /** Read-only reference to an installed command, using this operation's actual prefix. */
  formatCommand(localPath: string, owner?: PluginId): string | undefined;
  readonly generation: number;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly id?: string;
  readonly clientAdapter?: string;
  /**
   * 入站来源（self / member / peer_bot / human），仅由 InboundRuntime 可信判定写入；
   * 合成消息（Console / Sandbox / 定时任务）为 undefined。绝不从 metadata / 正文读取。
   */
  readonly origin?: MessageOrigin;
  readonly $client: unknown;
  readonly $reply: (content: SendContent) => Promise<DeliveryReceipt>;
  readonly $replyFrom: (requester: PluginId, content: SendContent) => Promise<DeliveryReceipt>;
  readonly $sendTo: (conversation: ConversationAddress, content: SendContent) => Promise<DeliveryReceipt>;
  readonly $replyToPrivate: (
    content: SendContent,
    from?: boolean | { readonly kind: 'group' | 'channel'; readonly id: string },
  ) => Promise<DeliveryReceipt>;
  readonly $replyToGroup: (groupId: string, content: SendContent) => Promise<DeliveryReceipt>;
  readonly $replyToChannel: (channelId: string, guildId: string, content: SendContent, threadId?: string) => Promise<DeliveryReceipt>;
}

/** Captured once from the actual inbound Endpoint operation, never from message metadata. */
export type RuntimeMessageSessionBinding = Omit<OperationSession<string>, 'reply'>;

/** Immutable facts shared by every author-bound view of one received message. */
export interface RuntimeMessageFacts {
  readonly conversation: ConversationRef;
  readonly content: string;
  readonly sender?: MessageSenderRef;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly segments?: readonly Segment[];
  readonly message?: MessageRef;
  readonly endpointId?: string;
  readonly mentioned?: boolean;
  readonly replyTo?: { readonly id: string };
}

/** Presentation resolved for an author view without changing its transport identity. */
export interface RuntimeMessagePresentation {
  readonly locale?: Locale;
  readonly commands?: Readonly<{ prefix: string; menu?: string }>;
  readonly resolveCommands?: (message: RuntimeMessage) => Readonly<{ prefix: string; menu?: string }>;
}

/** Captured execution authority; its callbacks delegate to Core's existing operation lease. */
export interface RuntimeMessageOperation {
  readonly generation: number;
  readonly reply: (content: SendContent, requester?: PluginId, targetConversation?: ConversationAddress) => Promise<DeliveryReceipt>;
  readonly client?: () => unknown;
  readonly clientAdapter?: string;
  readonly requester?: PluginId;
  readonly snapshot?: RuntimeSnapshot;
  readonly assertActive?: () => void;
  readonly origin?: MessageOrigin;
  /** Explicit Root stop, source-account and caller lifetime, never generation replacement alone. */
  readonly signal?: AbortSignal;
  readonly captureInteraction?: (owner: PluginId) => CapturedEndpointOperation;
  readonly session?: RuntimeMessageSessionBinding;
  readonly createOperationResources?: (input: Readonly<{ message: RuntimeMessage; owner: PluginId; signal: AbortSignal; delegatedFrom?: PluginId }>) => OperationResourceView | undefined;
  readonly registerOperationView?: (view: object, owner: PluginId) => void;
  /**
   * @internal #1250 第 84 批: the first non-Root author this view was (re)bound from. An operation
   * created from such a view is delegated (see {@link ImOperationResourcesInput.delegatedFrom}): a
   * plugin dispatching a Root command (or rebinding its message to the Root) runs it normally, but
   * without the Root-only dispatch authority.
   */
  readonly delegatedFrom?: PluginId;
  readonly presentation?: RuntimeMessagePresentation;
  /**
   * ADR 0061: report port of this message's outcome ledger, shared by every author view. Only
   * `report` / `enter` are kept (a frozen facade); settling stays with the inbound runtime.
   */
  readonly outcomes?: InboundOutcomeSink;
}

/**
 * Actionable text for a rejected author binding (issue #1250): the message's operation only binds
 * authors from its own generation snapshot; a service built for or captured from another
 * generation cannot act for this message's sender.
 */
function messageAuthorBindingMismatch(requested: number, actual: number): string {
  const where = requested === actual
    ? `a snapshot of generation ${requested} that is not this message's operation snapshot`
    : `generation ${requested}, but this message belongs to generation ${actual}`;
  return `Message author binding belongs to another generation operation (${where}). `
    + 'Resolve services with context.project() inside the current middleware/handler/command and pass the message itself '
    + '(e.g. CommandIndex.dispatch({ input, source: context.input })) without a snapshot of your own; '
    + 'never keep a projection or message from an earlier generation. See docs/authoring/commands.md#dispatch-from-middleware.';
}

/** Canonical runtime message with optional plugin-owned extensions. */
export type Message<T extends object = {}> = MessageBase & T;

/** @internal Generation-scoped implementation of the public Message contract. */
export class RuntimeMessage implements MessageBase {
  readonly locale: Locale;
  readonly commandPrefix?: string;
  readonly commandMenu?: string;
  readonly conversation: ConversationRef;
  readonly content: string;
  readonly generation: number;
  readonly sender?: MessageSenderRef;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly segments?: readonly Segment[];
  readonly message?: MessageRef;
  readonly endpointId?: string;
  readonly mentioned?: boolean;
  readonly replyTo?: { readonly id: string };
  readonly clientAdapter?: string;
  readonly origin?: MessageOrigin;
  readonly #facts: Readonly<RuntimeMessageFacts>;
  readonly #operation: Readonly<RuntimeMessageOperation>;
  readonly #session?: OperationSession<string>;

  /** Core owns these immutable facts; author rebinding shares them and the captured operation. */
  constructor(facts: RuntimeMessageFacts, operation: RuntimeMessageOperation) {
    this.#facts = Object.freeze(facts);
    // Never hand the ledger itself to views: plugins only get the report port (no `settle`).
    const outcomes = operation.outcomes;
    this.#operation = Object.freeze(outcomes ? { ...operation, outcomes: inboundOutcomeFacade(outcomes) } : operation);
    const { conversation, content, sender, segments, message, endpointId, mentioned, replyTo } = facts;
    const { reply } = operation;
    this.conversation = conversation;
    this.content = content;
    this.generation = operation.generation;
    this.sender = sender;
    this.metadata = facts.metadata ?? Object.freeze({});
    this.segments = segments;
    this.message = message;
    this.endpointId = endpointId;
    this.mentioned = mentioned;
    this.replyTo = replyTo;
    this.clientAdapter = operation.clientAdapter;
    this.locale = resolveLocale(operation.presentation?.locale);
    this.origin = operation.origin;
    if (operation.snapshot) operation.registerOperationView?.(this, operation.requester ?? operation.snapshot.root);
    const requester = operation.requester;
    this.$reply = (content) => requester === undefined ? reply(content) : reply(content, requester);
    this.$replyFrom = (requester, content) => reply(content, requester);
    this.$sendTo = (target, content) => reply(content, requester, target);
    this.$replyToPrivate = (content, from) => {
      if (!sender) throw new Error('Cannot $replyToPrivate: message has no sender');
      let parent: ConversationAddress['parent'] | undefined;
      if (from === true) {
        if (conversation.kind !== 'group' && conversation.kind !== 'channel') {
          throw new Error('Cannot $replyToPrivate with from=true: current conversation must be a group or channel');
        }
        parent = { kind: conversation.kind, id: conversation.id };
      } else if (from != null && typeof from === 'object') {
        parent = from;
      }
      return reply(content, requester, {
        kind: 'private',
        id: sender.id,
        ...(parent ? { parent } : {}),
      });
    };
    this.$replyToGroup = (groupId, content) => {
      return reply(content, requester, { kind: 'group', id: groupId });
    };
    this.$replyToChannel = (channelId, guildId, content, threadId) => {
      return reply(content, requester, {
        kind: 'channel',
        id: channelId,
        parent: { kind: 'channel', id: guildId },
        ...(threadId ? { threadId } : {}),
      });
    };
    const commands = operation.presentation?.commands ?? operation.presentation?.resolveCommands?.(this);
    this.commandPrefix = commands?.prefix;
    this.commandMenu = commands?.menu;
    if (operation.session) {
      this.#session = Object.freeze({ ...operation.session,
        reply: (value: unknown) => this.$reply(value as SendContent),
      });
    }
    Object.freeze(this);
  }

  /** The same captured data, with reply authority rebound by operationInputBinding. */
  [operationSession](): OperationSession<string> | undefined {
    this.#operation.assertActive?.();
    return this.#session;
  }

  /** @internal A frozen view whose sends retain the current author's exact operation. */
  [operationInputBinding](owner: PluginId, snapshot: RuntimeSnapshot): RuntimeMessage {
    this.#operation.assertActive?.();
    if (snapshot.generation !== this.generation || (this.#operation.snapshot && snapshot !== this.#operation.snapshot)) {
      throw new Error(messageAuthorBindingMismatch(snapshot.generation, this.generation));
    }
    if (!snapshot.tree.has(owner)) throw new Error(`Unknown Message author: ${owner}`);
    if (this.#operation.requester === owner && this.#operation.snapshot === snapshot) return this;
    const current = this.#operation.requester;
    const delegatedFrom = this.#operation.delegatedFrom
      ?? (current !== undefined && current !== snapshot.root ? current : undefined);
    return new RuntimeMessage(this.#facts, {
      ...this.#operation,
      requester: owner,
      ...(delegatedFrom !== undefined ? { delegatedFrom } : {}),
      snapshot,
      presentation: {
        locale: this.locale,
        ...(this.commandPrefix !== undefined
          ? { commands: { prefix: this.commandPrefix, menu: this.commandMenu } }
          : {}),
      },
    });
  }

  /** @internal The exact snapshot this message's operation runs on (see `readOperationInputSnapshot`). */
  [operationInputSnapshot](): RuntimeSnapshot | undefined {
    this.#operation.assertActive?.();
    return this.#operation.snapshot;
  }

  /**
   * @internal Metadata fields cannot replace this actual leased operation factory.
   *
   * #1250 第 84 批: the operation owner is the author the framework bound this view to, never one the
   * caller names. An author-bound view opens Host resources only for its own author (the command /
   * middleware / handler executor binds the view before handing it out); for any other owner the
   * operation has no resources (never an error: the command still runs, like one without Host
   * resources). A view whose binding chain passed through a plugin author opens them delegated, so
   * the Host withholds Root-only dispatch authority. Only the framework's unbound view (held by Core's
   * dispatcher, which picks the matched command's owner) opens them for any owner.
   */
  [operationInputResources](snapshot: RuntimeSnapshot): CapabilityOperationFactory | undefined {
    this.#operation.assertActive?.();
    if (snapshot !== this.#operation.snapshot || snapshot.generation !== this.generation) {
      throw new Error('Message resources belong to another generation operation');
    }
    if (!this.#operation.createOperationResources) return undefined;
    const signal = this.#operation.signal ?? new AbortController().signal;
    return Object.freeze({ signal, create: (input: Parameters<CapabilityOperationFactory['create']>[0]) => {
      this.#operation.assertActive?.();
      if (!snapshot.tree.has(input.owner)) throw new Error(`Unknown operation owner: ${input.owner}`);
      const author = this.#operation.requester;
      const actualSignal = input.signal === signal ? signal : AbortSignal.any([signal, input.signal]);
      if (author !== undefined && input.owner !== author) return Object.freeze({ signal: actualSignal, resources: undefined });
      return Object.freeze({ signal: actualSignal, resources: this.#operation.createOperationResources?.({
        message: this, owner: input.owner, signal: actualSignal,
        ...(this.#operation.delegatedFrom !== undefined ? { delegatedFrom: this.#operation.delegatedFrom } : {}),
      }) });
    } });
  }

  /** @internal Explicit operation cancellation; replacement alone does not end accepted work. */
  [operationInputSignal](): AbortSignal | undefined {
    this.#operation.assertActive?.();
    return this.#operation.signal;
  }

  /** @internal The inbound outcome ledger (ADR 0061); reports after settlement are ignored by it. */
  [inboundOutcomeSink](): InboundOutcomeSink | undefined {
    return this.#operation.outcomes;
  }

  /**
   * @internal A Feature's outcome for this message (see `reportOperationInputOutcome`): the refusal of a
   * command a plugin dispatched from it (#1250 第 84 批). Reports after settlement are ignored.
   */
  [operationInputOutcome](candidate: OperationInputOutcomeCandidate): boolean {
    return this.#operation.outcomes?.report({ ...candidate }) ?? false;
  }

  /** @internal The command/handler author's actual leased operation. */
  [interactionOperationScope](): InteractionOperationScope | undefined {
    this.#operation.assertActive?.();
    return this.#operation.snapshot ? {
      snapshot: this.#operation.snapshot,
      owner: this.#operation.requester ?? this.#operation.snapshot.root,
      signal: this.#operation.signal,
      ...(this.#operation.captureInteraction ? { retain: () => {
        this.#operation.assertActive?.();
        return this.#operation.captureInteraction!(this.#operation.requester ?? this.#operation.snapshot!.root);
      } } : {}),
    } : undefined;
  }

  /** 平台原生消息 id（`message` 未提供时为 undefined）。 */
  get id(): string | undefined {
    return this.message?.id;
  }

  formatCommand(localPath: string, owner?: PluginId): string | undefined {
    this.#operation.assertActive?.();
    if (!this.#operation.snapshot) return undefined;
    const commands = this.#operation.snapshot.projections.get(commandFeatureId);
    return isCommandIndex(commands)
      ? commands.formatCommand(owner ?? this.#operation.requester ?? this.#operation.snapshot.root, localPath, this.commandPrefix, this.locale)
      : undefined;
  }

  readonly $reply: (content: SendContent) => Promise<DeliveryReceipt>;
  /**
   * Platform-native Client that received this message. The getter is
   * generation-scoped; retaining the returned Client after dispatch is invalid.
   */
  get $client(): unknown {
    if (!this.#operation.client) throw new Error('Message has no Endpoint Client context');
    return this.#operation.client();
  }
  readonly $replyFrom: (requester: PluginId, content: SendContent) => Promise<DeliveryReceipt>;
  /**
   * 向同 Endpoint 的另一个通道发送消息（通用）。
   *
   * ```ts
   * await message.$sendTo({ kind: 'channel', id: 'ch-1', parent: { kind: 'channel', id: 'guild-1' } }, '频道通知');
   * ```
   */
  readonly $sendTo: (conversation: ConversationAddress, content: SendContent) => Promise<DeliveryReceipt>;
  /**
   * 私信当前消息的发送者（同 Endpoint）。
   *
   * @param content 消息内容
   * @param from 会话上下文：
   *   - `true` — 用当前群/频道作为 parent（要求当前不在私聊中）
   *   - `{ kind, id }` — 显式指定 parent（群或子频道）
   *   - 省略 — 直接私信
   *
   * ```ts
   * await message.$replyToPrivate('直接私信');
   * await message.$replyToPrivate('群临时私信', true);
   * await message.$replyToPrivate('频道私信', { kind: 'channel', id: '子频道ID' });
   * ```
   */
  readonly $replyToPrivate: (
    content: SendContent,
    from?: boolean | { readonly kind: 'group' | 'channel'; readonly id: string },
  ) => Promise<DeliveryReceipt>;
  /**
   * 向指定群发送消息（同 Endpoint）。
   *
   * ```ts
   * await message.$replyToGroup('67890', '群通知');
   * ```
   */
  readonly $replyToGroup: (groupId: string, content: SendContent) => Promise<DeliveryReceipt>;
  /**
   * 向指定频道/子频道发送消息（同 Endpoint）。
   *
   * ```ts
   * await message.$replyToChannel('channel-1', 'guild-1', '频道通知');
   * await message.$replyToChannel('channel-1', 'guild-1', '话题回复', 'thread-1');
   * ```
   */
  readonly $replyToChannel: (channelId: string, guildId: string, content: SendContent, threadId?: string) => Promise<DeliveryReceipt>;
}

/** Constructor for canonical runtime Message values. */
export const Message = RuntimeMessage;

export function createOutboundEnvelope(
  request: Omit<OutboundEnvelope, 'payload' | '$client' | 'replace'>,
  initialPayload: unknown,
  resolveClient: () => unknown = () => undefined,
): OutboundEnvelope {
  let payload = initialPayload;
  return Object.freeze({
    ...request,
    get payload() { return payload; },
    get $client() { return resolveClient(); },
    replace(next: unknown) { payload = next; },
  });
}
