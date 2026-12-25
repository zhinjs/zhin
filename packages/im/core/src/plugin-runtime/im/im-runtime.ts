import {
  Scope,
  OwnerOperation,
  createToken,
  readLeasedRootResource,
  generationAdmissionBinder,
  type CapabilityId,
  type GenerationAdmissionGate,
  type RuntimeSnapshot,
  type SnapshotLease,
  type SnapshotReader,
} from '@zhin.js/kernel';
import { AsyncLocalStorage } from 'node:async_hooks';
import { PermissionHost, permissionHostToken } from '@zhin.js/permission';
import { CommandExecutionBudget, commandExecutionAdmissionToken, type CommandOperationController } from '@zhin.js/command/internal/execution';
import {
  type EndpointContentResolveContext,
  endpointEventGatewayToken,
  type EndpointEvent,
  type EndpointEventGateway,
  type EndpointReceipt,
  getProcessPeerRegistry,
  type PeerRegistry,
} from '@zhin.js/adapter';
import {
  type ConversationEventStore,
  type ConversationEventReader,
  type ConversationContextBlock,
  type ConversationReference,
  type ConversationResolution,
  type ConversationRef,
  type DeliveryReceipt,
} from '@zhin.js/im';
import {
  Message,
  imOperationResourcesToken,
  type IncomingMessage,
  type OutboundMessageService,
  type InboundSecretGuard,
  type MessageSenderRef,
  type SendRequest,
} from './contracts.js';
import { LoginAssist } from '../../built/login-assist.js';
import type { UserInteraction } from '@zhin.js/im';
import type { OutboundRenderer } from './outbound-renderer.js';
import { RuntimeInteractionCoordinator, type PendingUserInteraction } from './interaction-runtime.js';
import { ConversationRuntime } from './conversation-runtime.js';
import {
  EndpointRuntime,
  requireAdapters,
} from './endpoint-runtime.js';
import {
  MessageBus,
  messageBusToken,
  RuntimeMessageEventStream,
  RuntimeSceneEventStream,
  type RuntimeMessageEvent,
  type RuntimeMessageEventSource,
  type RuntimeSceneEventSource,
} from './message-events.js';
import type { Notice } from '../../notice.js';
import type { Request } from '../../request.js';
import {
  OutboundDeliveryRuntime,
  failedDeliveryReceipt,
  type OutboundDeliveryExecution,
} from './outbound-delivery-runtime.js';
import { InboundRuntime, type BlockedSenderCheck } from './inbound-runtime.js';
import { outboundCommandEnvironmentToken } from './outbound-command-environment.js';
import { messageLocale, resolveIngressRoute } from './inbound-spine.js';
import { InboundDeduper } from './inbound-dedup.js';
import { createInboundOriginClassifier, OutboundLedger, ledgerScopeOf } from './inbound-origin.js';
import { RuntimeMessageDiagnostics, type RuntimeMessageDiagnosticsReader } from './message-diagnostics.js';
import { MessageOutcomeLog, type MessageOutcomeReader } from './inbound-outcome-ledger.js';
import { createChatRoleSenderEnricher } from '../../built/roles.js';

/**
 * Plugin Runtime login-assist port（与出站消息服务并列）。
 * 适配器 waitForInput；Console / stdin 经 listPending + submit 消费。
 */
export const loginAssistToken = createToken<LoginAssist>('zhin.im.login-assist');

/** @public Stable inbound and outbound IM gateway token for Adapter integrations. */
export const outboundMessageToken = createToken<OutboundMessageService>('zhin.im.outbound-message');

export interface ImRuntimeOptions {
  /**
   * 全局静态命令前缀（如 `'/'`）。缺省时按适配器实例 config 的
   * `commandPrefix` 解析（`endpoints[i]` 可逐项覆盖），默认 `''` 无前缀。
   */
  readonly commandPrefix?: string;
  readonly renderer?: OutboundRenderer;
  readonly conversationEvents?: ConversationEventStore;
  /** Process-root ingress claim (pending interaction, authentication challenge, etc.). */
  readonly inboundClaim?: (message: Message) => boolean | Promise<boolean>;
  /**
   * Recognizes messages that carry a one-time secret (ADR 0060 §3.3: the chat-owner claim code) before
   * anything records, logs or routes them; see {@link InboundSecretGuard}.
   */
  readonly inboundSecret?: InboundSecretGuard;
  /**
   * Whether the bot ignores this sender here. Their messages are recorded (never shown to the Agent)
   * and handled by nothing; their pokes and reactions are dropped. Absent: nobody is ignored.
   */
  readonly blockedSender?: BlockedSenderCheck;
  /**
   * 探测 `inboundClaim` 这类进程级 prompt 在该 Endpoint 上、对该发送者是否有待回答项。
   * Room Router 用它把消息送到持有待回答状态的成员 Endpoint。必须同步、无副作用。
   * 仓库内没有生产实现；缺省按 false（即 inboundClaim 的待回答不参与 Room 路由）。
   */
  readonly inboundClaimPending?: (conversation: ConversationRef, senderId: string) => boolean;
  /** 覆盖进程级 Peer Registry（测试用，避免污染单例）。 */
  readonly peerRegistry?: Pick<PeerRegistry, 'lookup' | 'isReady' | 'selfOf'>;
  /** @internal 覆盖入站去重器（测试用）；去重仅作用于 Room 会话。 */
  readonly inboundDeduper?: Pick<InboundDeduper, 'claim'> & Partial<Pick<InboundDeduper, 'arbitrate'>>;
  /**
   * 入站 sender 增强（ADR 0056）：在构造 Message 前设置 `sender.chatRole`（会话链上的最高聊天角色）
   * 并归一 `sender.platform`，使整个下游链路（命令分发、agent ingress 等）读到同一份角色。
   *
   * 通常为 {@link createChatRoleSenderEnricher} 的结果。缺省时只归一平台身份并丢弃适配器自带的 `chatRole`。
   */
  readonly enrichSender?: (
    sender: MessageSenderRef | undefined,
    conversation: IncomingMessage['conversation'],
    snapshot: RuntimeSnapshot,
  ) => MessageSenderRef | undefined;
}

export class ImRuntime implements OutboundMessageService {
  readonly #commandExecution = new CommandExecutionBudget();
  readonly #commandOperation = new AsyncLocalStorage<CommandOperationController>();
  readonly #messageDiagnostics = new RuntimeMessageDiagnostics();
  readonly #messageOutcomes = new MessageOutcomeLog();
  /** ADR 0061: settled inbound message outcomes (process memory, 2000 rows / 24 h). */
  readonly messageOutcomes: MessageOutcomeReader = Object.freeze({
    persistent: false,
    list: (query?: Parameters<MessageOutcomeReader['list']>[0]) => this.#messageOutcomes.list(query),
    get: (id: string) => this.#messageOutcomes.get(id),
  });
  readonly messageDiagnostics: RuntimeMessageDiagnosticsReader = Object.freeze({
    list: (options?: Parameters<RuntimeMessageDiagnosticsReader['list']>[0]) => this.#messageDiagnostics.list(options),
    get: (id: string) => this.#messageDiagnostics.get(id),
  });
  readonly #messageEventStream = new RuntimeMessageEventStream();
  readonly messageEvents: RuntimeMessageEventSource = Object.freeze({
    subscribe: (listener: (event: RuntimeMessageEvent) => void) =>
      this.#messageEventStream.subscribe(listener),
  });
  readonly #sceneEventStream = new RuntimeSceneEventStream();
  /** #996: scene facts (mute, join request, poke, …) as soon as they are stored, for wake-up observers. */
  readonly sceneEvents: RuntimeSceneEventSource = Object.freeze({
    subscribe: (listener: Parameters<RuntimeSceneEventSource['subscribe']>[0]) =>
      this.#sceneEventStream.subscribe(listener),
  });
  readonly #interactions = new RuntimeInteractionCoordinator<GenerationAdmissionGate>(
    undefined,
    (message) => this.#conversations.markInteractionAnswer(message),
  );
  readonly #conversations: ConversationRuntime;
  readonly #outbound: OutboundDeliveryRuntime;
  readonly #inbound: InboundRuntime;
  readonly #endpointMessageStats = new Map<string, { sent: number; received: number }>();
  readonly endpoints: EndpointRuntime;
  readonly #operationSnapshot = new AsyncLocalStorage<SnapshotLease>();
  #snapshots?: SnapshotReader;

  constructor(options: ImRuntimeOptions = {}) {
    this.#conversations = new ConversationRuntime(options.conversationEvents);
    const ledger = new OutboundLedger();
    const deduper = options.inboundDeduper ?? new InboundDeduper();
    const registry = options.peerRegistry ?? getProcessPeerRegistry();
    const originClassifier = createInboundOriginClassifier({
      registry,
      ledger,
    });
    this.#outbound = new OutboundDeliveryRuntime({
      diagnostics: this.#messageDiagnostics,
      ledger: (conversation, receipt, payload) => ledger.record(conversation, receipt, payload),
      record: (request, receipt, canonicalContent) => this.#conversations.recordOutbound(request, receipt, canonicalContent),
      recordUpdate: (request, receipt, revision, canonicalContent) => this.#conversations.recordOutboundUpdate(request, receipt, revision, canonicalContent),
      rememberFallback: (conversation, generation, map, context) =>
        this.#interactions.rememberFallback(conversation, generation, map, context),
      rememberOwnNumbers: (conversation, numbers, card, askedBy) => this.#interactions.rememberOwnNumbers(conversation, numbers, card, askedBy),
      releaseQuickReplyNumbers: (conversation, payload) => this.#interactions.releaseQuickReplyNumbers(conversation, payload),
      publish: (event) => this.#messageEventStream.publish(event),
      prepareButtons: (request, snapshot) => this.#interactions.prepareButtons(request, snapshot),
    }, options.renderer);
    this.#inbound = new InboundRuntime({
      commandExecution: this.#commandExecution,
      runCommandOperation: (controller, operation) => this.#commandOperation.run(controller, operation),
      diagnostics: this.#messageDiagnostics,
      outcomes: this.#messageOutcomes,
      interactions: this.#interactions,
      captureOperation: input => this.endpoints.captureOperation(input),
      createOperationResources: input => {
        const snapshots = this.#snapshots;
        if (!snapshots || !snapshots.owns(input.lease) || !input.lease.active) throw new Error('IM operation lease is not active');
        return readLeasedRootResource(snapshots, input.lease, imOperationResourcesToken)?.open({ ...input, snapshots });
      },
      // #1250 第 85 批: the ingress route is a Root-private resource, read through the Root's real store.
      resolveIngressRoute: lease => {
        const snapshots = this.#snapshots;
        if (!snapshots || !snapshots.owns(lease) || !lease.active) return undefined;
        return resolveIngressRoute(snapshots, lease);
      },
      inboundClaim: options.inboundClaim,
      ...(options.inboundSecret ? { inboundSecret: options.inboundSecret } : {}),
      ...(options.blockedSender ? { blockedSender: options.blockedSender } : {}),
      originClassifier,
      deduper,
      registry,
      inboundClaimPending: options.inboundClaimPending,
      resolveReplyTarget: (conversation, id) => ledger.matchById(ledgerScopeOf(conversation), id)?.endpointId,
      enrichSender: options.enrichSender ?? createChatRoleSenderEnricher({ roles: () => undefined }),
      acquire: () => this.#acquire(),
      release: (lease) => this.#release(lease),
      deliver: (request, snapshot) => this.#deliver(request, snapshot),
      recordIncoming: (input, sender, options) => this.#conversations.recordIncoming(input, sender, options),
      recordNotice: async (notice) => this.#publishSceneEvent(notice, await this.#conversations.recordNotice(notice)),
      recordRequest: async (request) => this.#publishSceneEvent(request, await this.#conversations.recordRequest(request)),
      markInteractionAnswer: (message) => this.#conversations.markInteractionAnswer(message),
      publish: (event) => {
        if (event.direction === 'inbound') {
          this.#incrementMessageStat(event.conversation.endpoint.id, 'received');
        }
        this.#messageEventStream.publish(event);
      },
    }, options.commandPrefix);
    this.endpoints = new EndpointRuntime({
      acquire: () => this.#acquire(),
      retain: () => this.#retainSnapshot(),
      release: (lease) => this.#release(lease),
      send: (request, snapshot, execution) => this.#deliver(request, snapshot, execution),
      loginFlows: () => this.loginAssist.listFlows(),
      messageStats: (endpointId) => this.#readMessageStats(endpointId),
    });
    // ADR 0056 §1: `bot:*` permits read the Bot's own standing through the Adapter index cache;
    // the Bot's role events drop the cached answer of that conversation.
    this.permissionHost.setBotStandingResolver((source, lookup) => this.#botStanding(source, lookup));
    // ADR 0056 §5: execution-time re-checks and due timers read the sender's *current* chat role
    // through the same enricher as inbound messages (the role store is in memory).
    const enrichSender = options.enrichSender ?? createChatRoleSenderEnricher({ roles: () => undefined });
    this.permissionHost.setSenderRoleResolver(source => this.#currentSenderRoles(enrichSender, source));
    this.#sceneEventStream.subscribe(signal => this.#invalidateBotStanding(signal));
  }

  #currentSenderRoles(enrich: NonNullable<ImRuntimeOptions['enrichSender']>, source: unknown) {
    const value = source && typeof source === 'object' ? source as { conversation?: unknown; sender?: { id?: unknown } } : undefined;
    const conversation = value?.conversation as ConversationRef | undefined;
    const id = value?.sender?.id;
    if (!conversation || typeof conversation !== 'object' || typeof conversation.endpoint?.id !== 'string' || typeof id !== 'string' || !id) return undefined;
    let lease: SnapshotLease;
    try { lease = this.#acquire(); } catch { return undefined; }
    try {
      const sender = enrich({ id }, conversation, lease.value);
      return Object.freeze({ ...(sender?.chatRole ? { chatRole: sender.chatRole } : {}),
        ...(sender?.chatRole && sender.chatRoleLevels ? { chatRoleLevels: sender.chatRoleLevels } : {}) });
    } finally {
      this.#release(lease);
    }
  }

  async #botStanding(source: unknown, lookup: Readonly<{ cachedOnly?: boolean; signal?: AbortSignal }>) {
    const conversation = source && typeof source === 'object' ? (source as { conversation?: unknown }).conversation as ConversationRef | undefined : undefined;
    if (!conversation || typeof conversation !== 'object' || typeof conversation.endpoint?.id !== 'string' || typeof conversation.id !== 'string') return undefined;
    const lease = this.#acquire();
    try {
      const adapters = requireAdapters(lease.value);
      if (typeof adapters.selfStanding !== 'function') return undefined;
      return await adapters.selfStanding(conversation.endpoint.id as CapabilityId, conversation, lookup);
    } catch {
      return undefined;
    } finally {
      this.#release(lease);
    }
  }

  #invalidateBotStanding(signal: Parameters<Parameters<RuntimeSceneEventSource['subscribe']>[0]>[0]): void {
    const event = signal.event as { type?: string; member?: { id?: unknown }; conversation?: ConversationRef };
    const conversation = event.conversation;
    if (!conversation || (event.type !== 'member.role_changed' && event.type !== 'member.left' && event.type !== 'member.joined')) return;
    const self = event.member?.id !== undefined && signal.selfIds.includes(String(event.member.id));
    if (event.type !== 'member.role_changed' && !self) return;
    try {
      const lease = this.#acquire();
      try { requireAdapters(lease.value).invalidateSelfStanding?.(conversation.endpoint.id as CapabilityId, conversation); }
      finally { this.#release(lease); }
    } catch { /* no attached generation: nothing cached */ }
  }

  /** Process composition replaces the bootstrap memory store after required DB activation. */
  replaceConversationEventStore(store: ConversationEventStore): void {
    this.#conversations.replaceStore(store);
  }

  get conversationEventReader(): ConversationEventReader {
    return this.#conversations.reader;
  }

  /** Pins all nested IM operations to the snapshot current at operation ingress. */
  async runWithSnapshotView<T>(operation: () => Promise<T>): Promise<T> {
    const inherited = this.#operationSnapshot.getStore();
    if (inherited?.active) return operation();
    if (!this.#snapshots) throw new Error('ImRuntime is not attached to a Root');
    const lease = this.#snapshots.acquire();
    try {
      return await this.#operationSnapshot.run(lease, operation);
    } finally {
      lease.release();
    }
  }

  async resolveConversationReference(
    lease: SnapshotLease,
    reference: ConversationReference,
    context: EndpointContentResolveContext,
  ): Promise<ConversationResolution> {
    if (!this.#snapshots?.owns(lease) || !lease.active) {
      return Object.freeze({ status: 'expired', code: 'generation_lease_expired' });
    }
    const local = await this.#conversations.resolveLocal(reference);
    if (local) return local;
    context.signal.throwIfAborted();
    const conversation = reference.kind === 'message' ? reference.message.conversation : reference.conversation;
    return requireAdapters(lease.value).resolveContent(
      conversation.endpoint.id as CapabilityId,
      reference,
      context,
    );
  }

  /**
   * #1250: directories the conversation's Endpoint declared for the inbound media it downloads.
   * An inbound `path` media source is read only inside one of them; none when the lease expired.
   */
  inboundMediaRoots(lease: SnapshotLease, conversation: ConversationRef): readonly string[] {
    if (!this.#snapshots?.owns(lease) || !lease.active) return Object.freeze([]);
    return requireAdapters(lease.value).inboundMediaRoots(conversation.endpoint.id as CapabilityId);
  }

  /**
   * #1250 第 48 批: protocol-server origins the conversation's Endpoint declared. A media download from
   * one of its messages keeps that exact origin's port; none when the lease expired.
   */
  inboundMediaOrigins(lease: SnapshotLease, conversation: ConversationRef): readonly string[] {
    if (!this.#snapshots?.owns(lease) || !lease.active) return Object.freeze([]);
    return requireAdapters(lease.value).inboundMediaOrigins(conversation.endpoint.id as CapabilityId);
  }

  async readConversationContext(
    conversation: ConversationRef,
    consumer: string,
    throughSequence: number,
    limit = 50,
    excludeMessageId?: string,
  ): Promise<Readonly<{ blocks: readonly ConversationContextBlock[]; cursor: number }>> {
    return this.#conversations.readContext(
      conversation,
      consumer,
      throughSequence,
      limit,
      excludeMessageId,
    );
  }

  async commitConversationContext(
    conversation: ConversationRef,
    consumer: string,
    cursor: number,
  ): Promise<void> {
    await this.#conversations.commitContext(conversation, consumer, cursor);
  }

  attach(snapshots: SnapshotReader): void {
    if (this.#snapshots && this.#snapshots !== snapshots) {
      throw new Error('ImRuntime is already attached to another Root');
    }
    this.#snapshots = snapshots;
  }

  readonly permissionHost = new PermissionHost();
  readonly messageBus = new MessageBus();
  readonly loginAssist = new LoginAssist();

  install(resources: Scope): void {
    resources.provide(outboundMessageToken, this);
    resources.provide(endpointEventGatewayToken, this.endpointEvents);
    resources.provide(loginAssistToken, this.loginAssist);
    resources.provide(permissionHostToken, this.permissionHost);
    resources.provide(commandExecutionAdmissionToken, this.#commandExecution.admission);
    resources.provide(messageBusToken, this.messageBus);
    // #1250: outbound templates resolve `${bot.prefix}` / `${bot.menu}` with this runtime's own dispatcher.
    resources.provide(outboundCommandEnvironmentToken, (input, snapshot) => this.#inbound.outboundCommandEnvironment(input, snapshot));
  }

  /** The sole Adapter ingress, also installed as endpointEventGatewayToken. */
  readonly endpointEvents: EndpointEventGateway & {
    [generationAdmissionBinder](gate: GenerationAdmissionGate): EndpointEventGateway;
  } = (() => {
    const self = this;
    const resolveLocale: NonNullable<EndpointEventGateway['resolveLocale']> = async (endpoint, senderId) => {
      const lease = self.#acquire();
      try {
        const adapters = requireAdapters(lease.value);
        // Trust the current index's canonical Endpoint identity, never a protocol payload.
        adapters.owner(endpoint.id);
        return await messageLocale(lease.value, {
          endpoint: { id: endpoint.id, adapter: adapters.clientAdapter(endpoint.id) },
        }, senderId);
      } finally {
        self.#release(lease);
      }
    };
    const runWithReceipt = <T>(receive: (receipt: EndpointReceipt) => T | Promise<T>, gate?: GenerationAdmissionGate): Promise<T> =>
      self.runWithSnapshotView(async () => {
        const lease = self.#acquire();
        return receive(Object.freeze<EndpointReceipt>({ receive: event => {
          if (!lease.active) throw new Error('Endpoint receipt scope has ended');
          lease.stopSignal.throwIfAborted();
          return self.#operationSnapshot.run(lease, () => self.#inbound.receive(event, gate));
        } }));
      });
    const gateway: EndpointEventGateway & {
      [generationAdmissionBinder](gate: GenerationAdmissionGate): EndpointEventGateway;
    } = {
      run: runWithReceipt,
      receive: event => self.runWithSnapshotView(() => self.#inbound.receive(event)),
      resolveLocale,
      [generationAdmissionBinder](gate: GenerationAdmissionGate): EndpointEventGateway {
        const owner = new OwnerOperation(gate, 'Endpoint ingress');
        const run = <T>(receive: (receipt: EndpointReceipt) => T | Promise<T>): Promise<T> =>
          owner.run(() => runWithReceipt(receive, gate));
        return Object.freeze<EndpointEventGateway>({
          run,
          receive: event => run(() => self.#inbound.receive(event, gate)),
          resolveLocale: (endpoint, senderId) => run(() => resolveLocale(endpoint, senderId)),
        });
      },
    };
    return gateway;
  })();

  [generationAdmissionBinder](gate: GenerationAdmissionGate): OutboundMessageService {
    const gateway: OutboundMessageService = {
      send: async (request: SendRequest) => gate.enter(() => this.send(request))
        ?? failedDeliveryReceipt('generation_not_admitted'),
      registerInteractiveHandler: (prefix, handler) => {
        if (!prefix) throw new TypeError('Interactive handler prefix must be non-empty');
        let disposed = false;
        let unregister: (() => void) | undefined;
        let unsubDeactivate: (() => void) | undefined;
        const unsubActivate = gate.onActivate(() => {
          if (disposed) return;
          unregister = this.#interactions.register(prefix, handler, gate);
          unsubDeactivate = gate.onDeactivate(() => {
            unregister?.();
            unregister = undefined;
          });
        });
        return () => {
          disposed = true;
          unsubActivate();
          unsubDeactivate?.();
          unregister?.();
          unregister = undefined;
        };
      },
    };
    return Object.freeze(gateway);
  }

  /**
   * 注册 interactive action 回跳 handler（prefix 最长匹配；返回注销函数）。
   * 在 Command dispatch 之前路由：action 段 / 数字回跳 / 指令预填 payload。
   */
  registerInteractiveHandler(
    prefix: string,
    handler: (message: Message) => Promise<boolean> | boolean,
  ): () => void {
    return this.#interactions.register(prefix, handler);
  }

  /**
   * User interaction bound to this conversation.
   * `bind.subjectId` waits for that user (e.g. master) instead of the message sender.
   */
  createInteraction(
    message: Message,
    bind?: { readonly subjectId: string },
  ): UserInteraction | undefined {
    return this.#inbound.createInteraction(message, bind);
  }

  /** Reads a prompt within the caller's current generation lease; answering uses the original IM ingress. */
  readPendingInteraction(conversation: ConversationRef, subjectId: string, generation: number): PendingUserInteraction | undefined {
    return this.#withCurrentSnapshot(snapshot => this.#interactions.readPendingInteraction(conversation, subjectId, generation, snapshot), undefined);
  }

  /** Every current prompt of one conversation, whatever its subject; read-only, like {@link readPendingInteraction}. */
  listPendingInteractions(conversation: ConversationRef, generation: number): PendingUserInteraction[] {
    return this.#withCurrentSnapshot(snapshot => this.#interactions.listPendingInteractions(conversation, generation, snapshot), []);
  }

  /**
   * Reads under the current snapshot, so a prompt is projected only while the inbound runtime would
   * accept its answer (an operation-backed prompt of a reloaded plugin is not). Without a Root the
   * read runs without one, as before. An attached Root that refuses a lease (stopped or closed)
   * accepts no answer, so the read gives `unavailable` rather than generation-only prompts.
   */
  #withCurrentSnapshot<T>(read: (snapshot: RuntimeSnapshot | undefined) => T, unavailable: T): T {
    if (!this.#snapshots && !this.#operationSnapshot.getStore()?.active) return read(undefined);
    let lease: SnapshotLease;
    try { lease = this.#acquire(); } catch { return unavailable; }
    try {
      return read(lease.value);
    } finally {
      this.#release(lease);
    }
  }

  async send(request: SendRequest): Promise<DeliveryReceipt> {
    const lease = this.#acquire();
    try {
      return await this.#deliver(request, lease.value);
    } finally {
      this.#release(lease);
    }
  }

  /** Sends through the exact generation lease that admitted the current operation. */
  async sendWithSnapshotLease(
    lease: SnapshotLease,
    request: SendRequest,
  ): Promise<DeliveryReceipt> {
    if (!this.#snapshots?.owns(lease) || !lease.active) {
      throw new Error('Outbound message generation lease expired');
    }
    return this.#deliver(request, lease.value);
  }

  /**
   * Console `GET /api/stats` 同源计数：非 root 插件节点 + AdapterIndex endpoints。
   * 供命令 / 状态卡等在 Plugin Runtime 下读取（legacy `root.adapters` / `root.children` 已不存在）。
   */
  inventory(): Readonly<{
    plugins: number;
    endpoints: { readonly total: number; readonly online: number };
  }> {
    try {
      const lease = this.#acquire();
      try {
        const plugins = [...lease.value.tree.values()]
          .filter((node) => node.parent !== undefined).length;
        const endpoints = requireAdapters(lease.value).describe();
        return Object.freeze({
          plugins,
          endpoints: Object.freeze({
            total: endpoints.length,
            online: endpoints.filter((endpoint) => endpoint.status === 'online').length,
          }),
        });
      } finally {
        this.#release(lease);
      }
    } catch {
      return Object.freeze({
        plugins: 0,
        endpoints: Object.freeze({ total: 0, online: 0 }),
      });
    }
  }

  /** All unified outbound entry points observe the actual delivery, never their own caller/drain promise. */
  #deliver(request: SendRequest, snapshot: RuntimeSnapshot, execution?: OutboundDeliveryExecution): Promise<DeliveryReceipt> {
    const delivery = this.#outbound.deliver(request, snapshot, execution).then((receipt) => {
      if (receipt.status === 'sent') {
        this.#incrementMessageStat(request.conversation.endpoint.id, 'sent');
      }
      return receipt;
    });
    this.#commandOperation.getStore()?.trackSend(delivery);
    return delivery;
  }

  #incrementMessageStat(endpointId: string, field: 'sent' | 'received'): void {
    if (!endpointId) return;
    let entry = this.#endpointMessageStats.get(endpointId);
    if (!entry) {
      entry = { sent: 0, received: 0 };
      this.#endpointMessageStats.set(endpointId, entry);
    }
    entry[field] += 1;
  }

  #readMessageStats(endpointId: string): Readonly<{ readonly sent: number; readonly received: number }> {
    const entry = this.#endpointMessageStats.get(endpointId);
    return Object.freeze({ sent: entry?.sent ?? 0, received: entry?.received ?? 0 });
  }

  #publishSceneEvent(
    source: Notice | Request,
    stored: Awaited<ReturnType<ConversationRuntime['recordNotice']>>,
  ): void {
    if (!stored) return;
    const metadata = source.metadata as Record<string, unknown>;
    const selfIds = [source.endpointId, metadata.self_id, metadata.selfId]
      .filter((value): value is string | number => (typeof value === 'string' && value !== '') || typeof value === 'number')
      .map(String);
    this.#sceneEventStream.publish(Object.freeze({
      sequence: stored.sequence,
      event: stored.event,
      ...(source.endpointId ? { endpointId: source.endpointId } : {}),
      selfIds: Object.freeze([...new Set(selfIds)]),
    }));
  }

  #retainSnapshot(): SnapshotLease {
    if (!this.#snapshots) throw new Error('ImRuntime is not attached to a Root');
    const inherited = this.#operationSnapshot.getStore();
    return inherited?.active ? this.#snapshots.retain(inherited) : this.#snapshots.acquire();
  }

  #acquire(): SnapshotLease {
    const inherited = this.#operationSnapshot.getStore();
    if (inherited?.active) return inherited;
    if (!this.#snapshots) throw new Error('ImRuntime is not attached to a Root');
    return this.#snapshots.acquire();
  }

  #release(lease: SnapshotLease): void {
    if (this.#operationSnapshot.getStore() === lease) return;
    lease.release();
  }
}
