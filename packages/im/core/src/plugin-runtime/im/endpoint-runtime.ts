import { createCoreReplyStream } from './progressive-reply.js';
import { supportsIncrementalOutbound } from './inbound-spine.js';
import type { OutboundDeliveryExecution } from './outbound-delivery-runtime.js';
import { isJsxElement } from '@zhin.js/jsx';
import {
  isComponentCall,
  isSegmentContent,
  isUntrustedContent,
  operationEndpoint,
  type CaptureEndpointOperationInput,
  type CapturedEndpointOperation,
  type ConversationAddress,
  type SendContent,
  type SendRequest,
} from './contracts.js';
export type { CaptureEndpointOperationInput, CapturedEndpointOperation } from './contracts.js';
import {
  AdapterIndex,
  activeCapabilityKinds,
  adapterFeatureId,
  resolveStaticCapabilities,
  isAdapterIndex,
  type AdapterEndpointPhase,
  type AdapterOperation,
  type EndpointControl,
  type AdapterEndpointSummary,
  type EndpointTransportState,
  type EndpointManagement,
  type EndpointManagementCapability,
  type AdapterLoginDeclaration,
  type EndpointFetchedMedia,
  type EndpointLoginControl,
} from '@zhin.js/adapter';
import type { LoginFlowSnapshot, LoginFlowState } from '../../built/login-assist.js';
import { normalizeDeliveryTarget, type DeliveryTarget, type CapabilityId, type PluginId, type RuntimeSnapshot, type SnapshotLease, type Locale } from '@zhin.js/kernel';
import {
  EndpointDeliveryError,
  type ConversationRef,
  type DeliveryReceipt,
  type EndpointCapabilities,
  type MessageRef,
} from '@zhin.js/im';

/**
 * Adapter phase plus `awaiting_assist`: the account is starting and its login flow waits for a
 * person (LoginAssist challenge).
 */
export type EndpointRuntimePhase = AdapterEndpointPhase | 'awaiting_assist';

/** Console `lastError` of an account (same shape as the MCP client failure). */
export interface EndpointRuntimeFailure {
  readonly category: 'auth' | 'network' | 'timeout' | 'config' | 'process_exit' | 'unknown';
  /** Redacted, ≤ 200 characters. */
  readonly message: string;
  /** Epoch milliseconds. */
  readonly at: number;
}

export interface EndpointRuntimeSummary {
  readonly id: string;
  readonly endpoint: ConversationRef['endpoint'];
  readonly name: string;
  readonly adapter: string;
  readonly owner: string;
  readonly connected: boolean;
  readonly admitted: boolean;
  /** False when the operator switched the account off (survives restarts). */
  readonly desiredEnabled: boolean;
  readonly transportState: EndpointTransportState | 'unknown';
  readonly eventDiagnostics: AdapterEndpointSummary['eventDiagnostics'];
  readonly status: 'online' | 'offline';
  readonly phase: EndpointRuntimePhase;
  readonly operations: readonly AdapterOperation[];
  readonly managementCapabilities: readonly EndpointManagementCapability[];
  /** Start attempts of the background start supervision (0 = none pending). */
  readonly startAttempt: number;
  /** Last failed start (code only) while the account is not online. */
  readonly startFailure?: Readonly<{ code: string; at: number }>;
  /** Epoch milliseconds of the next automatic start retry. */
  readonly nextRetryAt?: number;
  /**
   * Classified, redacted reason of the last failed start while the account is not online (#1250);
   * the Adapter masks credentials before it records the message.
   */
  readonly lastError?: EndpointRuntimeFailure;
  /** ADR 0058: an unfinished login flow of this Endpoint waits for a person. */
  readonly pendingLogin: boolean;
  /** ADR 0058: latest interactive login flow state of this Endpoint, when any. */
  readonly loginFlowState?: LoginFlowState;
  /** ADR 0058: where the unfinished login flow is (1-based step of the timeline). */
  readonly loginStep?: Readonly<{ index: number; total: number; title: string }>;
  /** ADR 0058: the Adapter's login declaration (absent = no Console login actions). */
  readonly login?: AdapterLoginDeclaration;
  /**
   * ADR 0058 P5: a `credential` account whose last start was refused as an authentication failure
   * (`lastError.category === 'auth'`, e.g. HTTP 401 / invalid token) reports `credential_invalid`:
   * the token or key in its configuration must be fixed, then the account restarted.
   */
  readonly loginFailure?: Readonly<{ code: 'credential_invalid'; next: 'relogin' }>;
  readonly nickname?: string;
  readonly avatarUrl?: string;
  /** Epoch milliseconds when this endpoint last transitioned to connected. */
  readonly connectedAt?: number;
  /** Process-local per-endpoint message counters since startup. */
  readonly messageStats?: Readonly<{ readonly sent: number; readonly received: number }>;
  /** Cached non-blocking contact counts from EndpointManagement roster lists. */
  readonly contacts?: Readonly<{ readonly friends?: number; readonly groups?: number; readonly channels?: number }>;
  /** Per conversation kind: what the Console may offer there (`quote` = native quote-reply). */
  readonly kinds?: EndpointRuntimeKindFeatures;
}

/** One reaction the Console may offer: the platform value (`emoji` of `react_message`) and its label. */
export type EndpointRuntimeReactionOption = Readonly<{ value: string; label?: string }>;

/**
 * Console-facing facts of one conversation kind, read from the capability profile:
 * `quote` = native quote-reply; `recall` = messages can be recalled (`timeLimitSeconds`: the platform's
 * window for a plain member's own messages); `reaction` = message reactions and their vocabulary
 * (empty `emojis` = any value the platform accepts).
 */
export type EndpointRuntimeKindFacts = Readonly<{
  quote: boolean;
  recall?: Readonly<{ timeLimitSeconds?: number }>;
  reaction?: Readonly<{ emojis: readonly EndpointRuntimeReactionOption[] }>;
}>;

/** Console-facing per-kind facts of an Endpoint, read from its capability profile. */
export type EndpointRuntimeKindFeatures = Readonly<Partial<Record<'private' | 'group' | 'channel', EndpointRuntimeKindFacts>>>;

/** Login facts of one Endpoint for `login.relogin` / `login.refresh`. */
export interface EndpointLoginAccess {
  readonly declaration?: AdapterLoginDeclaration;
  readonly control?: EndpointLoginControl;
}

export type EndpointRuntimeDetail = Omit<EndpointRuntimeSummary, 'id' | 'owner'>;

export interface RuntimeEndpointSendInput {
  /** The author of the content; defaults to the plugin that owns the endpoint. */
  readonly requester?: PluginId;
  /** See {@link SendRequest.operatorTemplate}. */
  readonly operatorTemplate?: boolean;
  readonly locale?: Locale;
  readonly adapter: string;
  readonly endpointKey: string;
  readonly conversation: ConversationAddress;
  readonly content: unknown;
  /**
   * Quote-reply this earlier message of the same conversation (its platform message id). Sent as a
   * canonical `reply` segment only where the Endpoint declares `messaging.quote` for the
   * conversation kind; elsewhere the send fails with `outbound_unsupported` and nothing is sent.
   */
  readonly replyTo?: Readonly<{ messageId: string }>;
}

export interface RuntimeEndpointReactionInput {
  readonly message: MessageRef;
  readonly emoji: string;
  readonly sceneType?: string;
  readonly channelId?: string;
}

export interface RuntimeEndpointRemoveReactionInput {
  readonly message: MessageRef;
  readonly reactionId: string;
}

export interface RuntimeEndpointMessageInput {
  readonly message: MessageRef;
}

/** A message addressed the way the Console addresses an account (adapter + endpoint key + conversation). */
export interface RuntimeEndpointMessageAtInput {
  readonly adapter: string;
  readonly endpointKey: string;
  readonly conversation: ConversationAddress;
  /** Native platform message id. */
  readonly messageId: string;
}

export interface RuntimeEndpointReactAtInput extends RuntimeEndpointMessageAtInput {
  readonly emoji: string;
}

export interface RuntimeEndpointEditInput extends RuntimeEndpointMessageInput {
  readonly content: unknown;
}

export interface RuntimeEndpointTypingInput {
  readonly conversation: ConversationRef;
  readonly active?: boolean;
}

/** One canonical operation; no independent selector can contradict the referenced account. */
interface EndpointControlInvocation<T> {
  readonly target: ConversationRef;
  readonly method: keyof EndpointControl;
  readonly run: (control: EndpointControl) => T | Promise<T>;
}

interface EndpointRuntimeContext {
  acquire(): SnapshotLease;
  /** Independently retain the current operation snapshot for detached source work. */
  retain(): SnapshotLease;
  release(lease: SnapshotLease): void;
  send(request: SendRequest, snapshot: RuntimeSnapshot, execution?: OutboundDeliveryExecution): Promise<DeliveryReceipt>;
  /** ADR 0058: latest login flow per Endpoint (LoginAssist). */
  loginFlows?(): readonly LoginFlowSnapshot[];
  /** Process-local per-endpoint message counters keyed by canonical endpoint id. */
  messageStats?(endpointId: string): Readonly<{ readonly sent: number; readonly received: number }> | undefined;
}

const CONTACTS_CACHE_TTL_MS = 60_000;

interface ContactsCacheEntry {
  readonly contacts?: Readonly<{ readonly friends?: number; readonly groups?: number; readonly channels?: number }>;
  readonly updatedAt: number;
}

/** Owns generation-leased Endpoint discovery, control, management, and Console delivery. */
export class EndpointRuntime {
  readonly #contactsCache = new Map<string, ContactsCacheEntry>();
  readonly #contactsInFlight = new Set<string>();

  constructor(private readonly context: EndpointRuntimeContext) {}

  warmProfiles(): void {
    this.#withLease((snapshot) => {
      requireAdapters(snapshot).warmProfiles();
    }, undefined);
    this.warmContacts();
  }

  /**
   * Non-blocking, TTL-cached contact count warmup for online endpoints declaring
   * `listFriends`, `listGroups`, or `listChannels`. Never blocks `list()`/`get()`.
   */
  warmContacts(): void {
    const now = Date.now();
    const pending: Array<{ readonly id: CapabilityId; readonly caps: readonly EndpointManagementCapability[] }> = [];
    this.#withLease((snapshot) => {
      const index = requireAdapters(snapshot);
      for (const row of index.describe()) {
        if (!row.connected) continue;
        const hasRoster = row.managementCapabilities.includes('listFriends')
          || row.managementCapabilities.includes('listGroups')
          || row.managementCapabilities.includes('listChannels');
        if (!hasRoster) continue;
        const key = String(row.id);
        if (this.#contactsInFlight.has(key)) continue;
        const cached = this.#contactsCache.get(key);
        if (cached && now - cached.updatedAt < CONTACTS_CACHE_TTL_MS) continue;
        pending.push({ id: row.id, caps: row.managementCapabilities });
      }
    }, undefined);

    for (const item of pending) {
      void this.#refreshContacts(item.id, item.caps);
    }
  }

  list(): readonly EndpointRuntimeSummary[] {
    const flows = this.#loginFlows();
    return this.#withLease<readonly EndpointRuntimeSummary[]>((snapshot) =>
      requireAdapters(snapshot).describe().map((row) => {
        const messageStats = this.context.messageStats?.(String(row.id));
        const contacts = this.#contactsCache.get(String(row.id))?.contacts;
        return Object.freeze({
          ...loginFacts(flows, row, adapterTypeName(snapshot.tree.get(row.owner)?.packageName) ?? row.name,
            requireAdapters(snapshot).loginDeclaration(row.id)),
          id: String(row.id),
          endpoint: Object.freeze({ id: String(row.id), adapter: requireAdapters(snapshot).clientAdapter(row.id) }),
          name: row.name,
          adapter: adapterTypeName(snapshot.tree.get(row.owner)?.packageName) ?? row.name,
          owner: row.owner,
          connected: row.connected,
          admitted: row.admitted,
          desiredEnabled: row.desiredEnabled,
          transportState: row.transportState,
          eventDiagnostics: row.eventDiagnostics,
          status: row.status,
          phase: runtimePhase(flows, row, adapterTypeName(snapshot.tree.get(row.owner)?.packageName) ?? row.name),
          operations: row.operations,
          managementCapabilities: row.managementCapabilities,
          ...startFacts(row),
          ...(row.nickname !== undefined ? { nickname: row.nickname } : {}),
          ...(row.avatarUrl !== undefined ? { avatarUrl: row.avatarUrl } : {}),
          ...(row.connectedAt !== undefined ? { connectedAt: row.connectedAt } : {}),
          ...(messageStats !== undefined ? { messageStats } : {}),
          ...(contacts !== undefined ? { contacts } : {}),
          ...kindFeatures(requireAdapters(snapshot), row.id),
        });
      }), Object.freeze([]));
  }

  capabilities(input: {
    readonly adapter: string;
    readonly endpointKey: string;
  }): EndpointCapabilities | undefined {
    return this.#withLease((snapshot) => {
      const index = requireAdapters(snapshot);
      const id = index.resolve(input.adapter, input.endpointKey);
      return id ? index.capabilities(id) : undefined;
    }, undefined);
  }

  get(adapter: string, endpointKey: string): EndpointRuntimeDetail | null {
    const flows = this.#loginFlows();
    return this.#withLease((snapshot) => {
      const index = requireAdapters(snapshot);
      const id = index.resolve(adapter, endpointKey);
      if (!id) return null;
      const row = index.describe().find((item) => item.id === id);
      if (!row) return null;
      const messageStats = this.context.messageStats?.(String(row.id));
      const contacts = this.#contactsCache.get(String(row.id))?.contacts;
      return Object.freeze({
        ...loginFacts(flows, row, adapterTypeName(snapshot.tree.get(row.owner)?.packageName) ?? row.name, index.loginDeclaration(row.id)),
        name: row.name,
        endpoint: Object.freeze({ id: String(row.id), adapter: index.clientAdapter(row.id) }),
        adapter: adapterTypeName(snapshot.tree.get(row.owner)?.packageName) ?? row.name,
        connected: row.connected,
        admitted: row.admitted,
        desiredEnabled: row.desiredEnabled,
        transportState: row.transportState,
        eventDiagnostics: row.eventDiagnostics,
        status: row.status,
        phase: runtimePhase(flows, row, adapterTypeName(snapshot.tree.get(row.owner)?.packageName) ?? row.name),
        operations: row.operations,
        managementCapabilities: row.managementCapabilities,
        ...startFacts(row),
        ...(row.nickname !== undefined ? { nickname: row.nickname } : {}),
        ...(row.avatarUrl !== undefined ? { avatarUrl: row.avatarUrl } : {}),
        ...(row.connectedAt !== undefined ? { connectedAt: row.connectedAt } : {}),
        ...(messageStats !== undefined ? { messageStats } : {}),
        ...(contacts !== undefined ? { contacts } : {}),
        ...kindFeatures(index, row.id),
      });
    }, null);
  }

  /** Retain the actual ingress Client instead of resolving the latest account when work settles. */
  captureOperation(input: CaptureEndpointOperationInput): CapturedEndpointOperation {
    const target = normalizeDeliveryTarget(input.target);
    const snapshot = this.context.retain();
    let child: ReturnType<AdapterIndex['acquire']> | undefined;
    try {
      const index = requireAdapters(snapshot.value);
      const id = target.endpoint.id as CapabilityId;
      if (index.clientAdapter(id) !== target.endpoint.adapter) {
        throw new EndpointDeliveryError('endpoint_identity_mismatch', 'Source belongs to another adapter.', 'not_sent');
      }
      const callerSignal = input.signal
        ? AbortSignal.any([snapshot.stopSignal, input.signal]) : snapshot.stopSignal;
      child = index.acquireInbound(id, input.client, callerSignal);
      const captured = child;
      let released = false;
      let calls = 0;
      const releaseResources = () => {
        try { captured.release(); } finally { if (snapshot.active) this.context.release(snapshot); }
      };
      const assertActive = () => {
        if (released || !snapshot.active) throw new EndpointDeliveryError('operation_scope_ended', 'Retained operation has ended.', 'not_sent');
        captured.assertActive();
      };
      // The capture stops admitting on release; accepted calls retain its source and Root to drain.
      const retainCall = () => {
        calls += 1;
        return () => { if (--calls === 0 && released) releaseResources(); };
      };
      const scope = { assertActive, signal: captured.signal, retain: retainCall };
      const requester = input.requester ?? index.owner(id);
      const capabilities = index.capabilities(id);
      const declared = (['recall', 'edit', 'reaction', 'typing'] as const).find(operation => capabilities.operations?.[operation]);
      const port = declared ? index.control(id, declared, scope) : undefined;
      const controls = port && Object.freeze<EndpointControl>({
        ...(port.recall ? { recall: async request => {
          assertSameEndpoint(target, request.message.conversation); return port.recall!(request);
        } } : {}),
        ...(port.edit ? { edit: async request => {
          assertSameEndpoint(target, request.message.conversation); return port.edit!(request);
        } } : {}),
        ...(port.addReaction ? { addReaction: async request => {
          assertSameEndpoint(target, request.message.conversation); return port.addReaction!(request);
        } } : {}),
        ...(port.removeReaction ? { removeReaction: async request => {
          assertSameEndpoint(target, request.message.conversation); return port.removeReaction!(request);
        } } : {}),
        ...(port.typing ? { typing: async request => {
          assertSameEndpoint(target, request.conversation); return port.typing!(request);
        } } : {}),
      });
      return Object.freeze({
        target, signal: captured.signal, control: controls,
        management: index.management(id, scope),
        profile: index.profile(id, scope),
        send: async (content, options) => {
          assertActive();
          // Retain the source authority, while each send owns its caller cancellation.
          const releaseCall = retainCall();
          try {
            const sendLease = index.acquire(id, options?.signal
              ? AbortSignal.any([captured.signal, options.signal]) : captured.signal, captured.endpoint);
            try {
              return await this.context.send({ conversation: target, requester, content,
                ...(options?.locale ? { locale: options.locale } : {}), [operationEndpoint]: sendLease }, snapshot.value);
            } finally { sendLease.release(); }
          } finally { releaseCall(); }
        },
        openReplyStream: (options = {}) => {
          assertActive();
          if (!captured.streaming || !supportsIncrementalOutbound(snapshot.value, target.endpoint.adapter)) return undefined;
          if (captured.streaming.supports?.({ conversation: target, source: options.source }) === false) return undefined;
          const releaseCall = retainCall();
          let streamLease: ReturnType<AdapterIndex['acquire']> | undefined;
          try {
            streamLease = index.acquire(id, captured.signal, captured.endpoint);
            const retained = streamLease;
            return createCoreReplyStream({ endpoint: retained, streaming: retained.streaming!, options,
              deliver: (content, execution) => {
                // Opening admitted this whole stream; capture.release only closes new admission.
                retained.assertActive();
                return this.context.send({ conversation: target, requester, content,
                  ...(options.locale ? { locale: options.locale } : {}), [operationEndpoint]: retained }, snapshot.value,
                  options.source?.senderId !== undefined ? { ...execution, askedBy: options.source.senderId } : execution);
              },
              release: () => { try { retained.release(); } finally { releaseCall(); } },
            });
          } catch (error) { streamLease?.release(); releaseCall(); throw error; }
        },
        release: () => {
          if (released) return;
          released = true;
          if (!calls) releaseResources();
        },
      } satisfies CapturedEndpointOperation);
    } catch (error) {
      try { child?.release(); } finally { this.context.release(snapshot); }
      throw error;
    }
  }

  async send(input: RuntimeEndpointSendInput): Promise<{ messageId: string; receipt: DeliveryReceipt }> {
    const lease = this.context.acquire();
    try {
      const index = requireAdapters(lease.value);
      const resolved = index.resolve(input.adapter, input.endpointKey);
      if (!resolved) throw new Error('endpoint not found');
      const requester = input.requester ?? index.owner(resolved);
      const conversation: ConversationRef = {
        ...input.conversation,
        endpoint: { id: String(resolved), adapter: index.clientAdapter(resolved) },
      };
      const content = normalizeConsoleContent(input.content);
      const result = await this.context.send({
        conversation,
        requester,
        locale: input.locale,
        ...(input.operatorTemplate ? { operatorTemplate: true } : {}),
        content: input.replyTo ? withQuoteReply(index, resolved, conversation, content, input.replyTo) : content,
      }, lease.value);
      return requireSentReceipt(result);
    } finally {
      this.context.release(lease);
    }
  }

  /** Resolves a persisted identity exactly in the current operation generation. */
  async sendTarget(target: DeliveryTarget, content: unknown, requester?: PluginId, options?: Readonly<{ locale?: Locale }>): Promise<{ messageId: string; receipt: DeliveryReceipt }> {
    const conversation = normalizeDeliveryTarget(target);
    const lease = this.context.acquire();
    try {
      const index = requireAdapters(lease.value);
      const id = conversation.endpoint.id as CapabilityId;
      let owner: PluginId;
      let adapter: string;
      try {
        owner = index.owner(id);
        adapter = index.clientAdapter(id);
      } catch {
        throw new EndpointDeliveryError('endpoint_not_found', 'The saved delivery endpoint no longer exists.', 'not_sent');
      }
      if (adapter !== conversation.endpoint.adapter) {
        throw new EndpointDeliveryError('endpoint_identity_mismatch', 'The saved delivery endpoint belongs to a different adapter.', 'not_sent');
      }
      const result = await this.context.send({
        conversation,
        requester: requester ?? owner,
        locale: options?.locale,
        // The unified renderer validates JSX, components and native Segments.
        content: content as SendContent,
      }, lease.value);
      return requireSentReceipt(result);
    } finally {
      this.context.release(lease);
    }
  }

  async addReaction(input: RuntimeEndpointReactionInput): Promise<string | null> {
    return this.#withControl({ target: input.message.conversation, method: 'addReaction',
      run: control => control.addReaction!({ message: input.message, emoji: input.emoji, hint: {
        sceneType: input.sceneType, channelId: input.channelId,
      } }) });
  }

  async removeReaction(input: RuntimeEndpointRemoveReactionInput): Promise<void> {
    await this.#withControl({ target: input.message.conversation, method: 'removeReaction',
      run: control => control.removeReaction!({ message: input.message, reactionId: input.reactionId }) });
  }

  /** Recalls a message of an account addressed by adapter + endpoint key (Console). */
  async recallAt(input: RuntimeEndpointMessageAtInput): Promise<void> {
    await this.recall({ message: this.#messageAt(input) });
  }

  /** Adds an emoji reaction to a message of an account addressed by adapter + endpoint key (Console). */
  async reactAt(input: RuntimeEndpointReactAtInput): Promise<string | null> {
    return this.addReaction({ message: this.#messageAt(input), emoji: input.emoji,
      sceneType: input.conversation.kind, channelId: input.conversation.id });
  }

  #messageAt(input: RuntimeEndpointMessageAtInput): MessageRef {
    const lease = this.context.acquire();
    try {
      const index = requireAdapters(lease.value);
      const resolved = index.resolve(input.adapter, input.endpointKey);
      if (!resolved) throw new EndpointDeliveryError('endpoint_not_found', 'The account no longer exists.', 'not_sent');
      return { id: input.messageId, conversation: {
        ...input.conversation,
        endpoint: { id: String(resolved), adapter: index.clientAdapter(resolved) },
      } };
    } finally { this.context.release(lease); }
  }

  async recall(input: RuntimeEndpointMessageInput): Promise<void> {
    await this.#withControl({ target: input.message.conversation, method: 'recall',
      run: control => control.recall!({ message: input.message }) });
  }

  async edit(input: RuntimeEndpointEditInput): Promise<string | null> {
    return this.#withControl({ target: input.message.conversation, method: 'edit',
      run: control => control.edit!({ message: input.message, content: input.content }) });
  }

  async typing(input: RuntimeEndpointTypingInput): Promise<void> {
    await this.#withControl({ target: input.conversation, method: 'typing',
      run: control => control.typing!({ conversation: input.conversation, active: input.active }) });
  }

  /**
   * Optional platform-agnostic hook: ask the named Endpoint to refresh an expired media URL.
   * Returns `undefined` when the Endpoint is unknown, inactive, or does not implement refresh.
   */
  async refreshMediaUrl(
    adapter: string,
    endpointKey: string,
    url: string,
    signal?: AbortSignal,
  ): Promise<string | undefined> {
    let lease: SnapshotLease;
    try {
      lease = this.context.acquire();
    } catch {
      return undefined;
    }
    try {
      const index = requireAdapters(lease.value);
      const id = index.resolve(adapter, endpointKey);
      if (!id) return undefined;
      return await index.refreshInboundMediaUrl(id, url, signal);
    } finally {
      this.context.release(lease);
    }
  }

  /**
   * Optional platform-agnostic hook: ask the named Endpoint to fetch authenticated/private media
   * bytes using its active credentials. Returns `undefined` when the Endpoint is unknown,
   * inactive, or does not handle the URL.
   */
  async fetchMedia(
    adapter: string,
    endpointKey: string,
    url: string,
    signal?: AbortSignal,
  ): Promise<EndpointFetchedMedia | undefined> {
    let lease: SnapshotLease;
    try {
      lease = this.context.acquire();
    } catch {
      return undefined;
    }
    try {
      const index = requireAdapters(lease.value);
      const id = index.resolve(adapter, endpointKey);
      if (!id) return undefined;
      return await index.fetchInboundMedia(id, url, signal);
    } finally {
      this.context.release(lease);
    }
  }

  /**
   * ADR 0058: run with the Endpoint's login declaration and lease-scoped login control port.
   * `null` when the Endpoint is unknown or the snapshot is gone.
   */
  async withLogin<T>(
    adapter: string,
    endpointKey: string,
    run: (login: EndpointLoginAccess) => T | Promise<T>,
  ): Promise<T | null> {
    let lease: SnapshotLease;
    try {
      lease = this.context.acquire();
    } catch {
      return null;
    }
    try {
      const index = requireAdapters(lease.value);
      const id = index.resolve(adapter, endpointKey);
      if (!id) return null;
      const declaration = index.loginDeclaration(id);
      const control = index.loginControl(id, { assertActive: () => {
        if (!lease.active) throw new EndpointDeliveryError('operation_scope_ended', 'Login operation scope has ended', 'not_sent');
      } });
      return await run(Object.freeze({ ...(declaration ? { declaration } : {}), ...(control ? { control } : {}) }));
    } finally {
      this.context.release(lease);
    }
  }

  #loginFlows(): readonly LoginFlowSnapshot[] {
    try {
      return this.context.loginFlows?.() ?? [];
    } catch {
      return [];
    }
  }

  async withManagement<T>(
    adapter: string,
    endpointKey: string,
    run: (management: EndpointManagement) => T | Promise<T>,
  ): Promise<T | null> {
    let lease: SnapshotLease;
    try {
      lease = this.context.acquire();
    } catch {
      return null;
    }
    try {
      const index = requireAdapters(lease.value);
      const id = index.resolve(adapter, endpointKey);
      const endpoint = id ? index.connection(String(id), String(id)) : undefined;
      if (!endpoint) return null;
      return await run(index.management(id!, { assertActive: () => {
        if (!lease.active) throw new EndpointDeliveryError('operation_scope_ended', 'Management operation scope has ended', 'not_sent');
      } }) ?? Object.freeze({}));
    } finally {
      this.context.release(lease);
    }
  }

  async #withControl<T>({ target: source, method, run }: EndpointControlInvocation<T>): Promise<T> {
    const target = normalizeDeliveryTarget(source);
    const lease = this.context.acquire();
    try {
      const index = requireAdapters(lease.value);
      const id = target.endpoint.id as CapabilityId;
      let actualAdapter: string;
      try { actualAdapter = index.clientAdapter(id); }
      catch { throw new EndpointDeliveryError('endpoint_not_found', 'The referenced account no longer exists.', 'not_sent'); }
      if (actualAdapter !== target.endpoint.adapter) {
        throw new EndpointDeliveryError('endpoint_identity_mismatch', 'Message reference belongs to another adapter.', 'not_sent');
      }
      const operation = method === 'addReaction' || method === 'removeReaction' ? 'reaction' : method;
      const control = index.control(id, operation, { assertActive: () => {
        if (!lease.active) throw new EndpointDeliveryError('operation_scope_ended', 'Control operation has ended.', 'not_sent');
      } });
      if (!control || typeof control[method] !== 'function') {
        throw new EndpointDeliveryError('unsupported_operation', `Endpoint does not support ${method}.`, 'not_sent');
      }
      return await run(control);
    } finally { this.context.release(lease); }
  }

  async #refreshContacts(
    id: CapabilityId,
    caps: readonly EndpointManagementCapability[],
  ): Promise<void> {
    const key = String(id);
    if (this.#contactsInFlight.has(key)) return;
    this.#contactsInFlight.add(key);
    let lease: SnapshotLease | undefined;
    try {
      lease = this.context.retain();
      const index = requireAdapters(lease.value);
      const activeLease = lease;
      const management = index.management(id, {
        assertActive: () => {
          if (!activeLease.active) {
            throw new EndpointDeliveryError('operation_scope_ended', 'Contacts warmup scope has ended', 'not_sent');
          }
        },
        signal: activeLease.stopSignal,
      });
      if (!management) return;

      const wantFriends = caps.includes('listFriends') && typeof management.listFriends === 'function';
      const wantGroups = caps.includes('listGroups') && typeof management.listGroups === 'function';
      const wantChannels = caps.includes('listChannels') && typeof management.listChannels === 'function';

      const [friendsRes, groupsRes, channelsRes] = await Promise.allSettled([
        wantFriends ? management.listFriends!({}) : Promise.resolve(undefined),
        wantGroups ? management.listGroups!({}) : Promise.resolve(undefined),
        wantChannels ? management.listChannels!({}) : Promise.resolve(undefined),
      ]);

      const friends = wantFriends && friendsRes.status === 'fulfilled' && Array.isArray(friendsRes.value)
        ? friendsRes.value.length
        : undefined;
      const groups = wantGroups && groupsRes.status === 'fulfilled' && Array.isArray(groupsRes.value)
        ? groupsRes.value.length
        : undefined;
      const channels = wantChannels && channelsRes.status === 'fulfilled' && Array.isArray(channelsRes.value)
        ? channelsRes.value.length
        : undefined;

      const next: { friends?: number; groups?: number; channels?: number } = {};
      if (friends !== undefined) next.friends = friends;
      if (groups !== undefined) next.groups = groups;
      if (channels !== undefined) next.channels = channels;

      const hasAny = friends !== undefined || groups !== undefined || channels !== undefined;
      const prev = this.#contactsCache.get(key);
      this.#contactsCache.set(key, {
        contacts: hasAny ? Object.freeze(next) : prev?.contacts,
        updatedAt: Date.now(),
      });
    } catch {
      const prev = this.#contactsCache.get(key);
      this.#contactsCache.set(key, {
        contacts: prev?.contacts,
        updatedAt: Date.now(),
      });
    } finally {
      if (lease?.active) {
        try { this.context.release(lease); } catch { /* ignore */ }
      }
      this.#contactsInFlight.delete(key);
    }
  }

  #withLease<T>(operation: (snapshot: RuntimeSnapshot) => T, fallback: T): T {
    let lease: SnapshotLease;
    try {
      lease = this.context.acquire();
    } catch {
      return fallback;
    }
    try {
      return operation(lease.value);
    } catch {
      return fallback;
    } finally {
      this.context.release(lease);
    }
  }
}

export function requireAdapters(snapshot: RuntimeSnapshot): AdapterIndex {
  const projection = snapshot.projections.get(adapterFeatureId);
  if (!isAdapterIndex(projection)) {
    throw new Error('Adapter Feature projection is not installed');
  }
  return projection;
}

export function adapterTypeName(packageName: string | undefined): string | undefined {
  if (!packageName) return undefined;
  return packageName.replace(/^@[^/]+\/adapter-/, '');
}

/**
 * Structured content passes through to the renderer, which validates it; only bare primitives are
 * stringified. Agent proactive sends hand an `untrustedContent(...)` wrapper here, and stringifying it
 * delivered the literal text "[object Object]".
 */
function normalizeConsoleContent(content: unknown): SendContent {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content as SendContent;
  if (isUntrustedContent(content) || isComponentCall(content) || isSegmentContent(content) || isJsxElement(content)) {
    return content as SendContent;
  }
  return String(content);
}

/** `kinds` of an Endpoint summary; left out when the profile cannot be read. */
function kindFeatures(index: AdapterIndex, id: CapabilityId): { kinds?: EndpointRuntimeKindFeatures } {
  let kinds: EndpointCapabilities['kinds'];
  try { kinds = index.capabilities(id).kinds; } catch { return {}; }
  if (!kinds) return {};
  let profile: ReturnType<AdapterIndex['capabilityProfile']>;
  try { profile = index.capabilityProfile(id); } catch { profile = undefined; }
  const features: Partial<Record<'private' | 'group' | 'channel', EndpointRuntimeKindFacts>> = {};
  for (const kind of ['private', 'group', 'channel'] as const) {
    const facts = kinds[kind];
    if (!facts) continue;
    const section = profile ? resolveStaticCapabilities(profile, [kind]) : undefined;
    // Where the profile speaks about recall / reactions at all, its resolved section decides per kind
    // (a `false` there is pruned away); only a profile silent on them leaves it to `operations`.
    const recall = facts.recall && (!profileMentions(profile, 'recall') || section?.actions?.recall || section?.messaging?.recall)
      ? recallFacts(section) : undefined;
    const reaction = facts.reaction && (!profileMentions(profile, 'reaction') || section?.actions?.reaction || section?.messaging?.reaction)
      ? reactionFacts(section, kind) : undefined;
    features[kind] = Object.freeze({
      quote: facts.quote === true,
      ...(recall ? { recall } : {}),
      ...(reaction ? { reaction } : {}),
    });
  }
  return { kinds: Object.freeze(features) };
}

type StaticSection = ReturnType<typeof resolveStaticCapabilities>;

/** The profile declares `recall` / `reaction` (on or off) in some section. */
function profileMentions(profile: ReturnType<AdapterIndex['capabilityProfile']>, name: 'recall' | 'reaction'): boolean {
  if (!profile) return false;
  const sections: unknown[] = [profile.default, profile.private, profile.group, profile.channel, profile.thread, ...Object.values(profile.kinds ?? {})];
  return sections.some(section => {
    const value = section as { actions?: Record<string, unknown>; messaging?: Record<string, unknown> } | undefined;
    return value?.actions?.[name] !== undefined || value?.messaging?.[name] !== undefined;
  });
}

function recallFacts(section: StaticSection | undefined): EndpointRuntimeKindFacts['recall'] {
  const action = section?.actions?.recall;
  const messaging = section?.messaging?.recall;
  const limit = (action ? action.params?.timeLimitSeconds : undefined) ?? (messaging ? messaging.timeLimitSeconds : undefined);
  return Object.freeze(typeof limit === 'number' && Number.isFinite(limit) && limit > 0 ? { timeLimitSeconds: limit } : {});
}

function reactionFacts(section: StaticSection | undefined, kind: 'private' | 'group' | 'channel'): EndpointRuntimeKindFacts['reaction'] {
  const action = section?.actions?.reaction;
  const messaging = section?.messaging?.reaction;
  // Only the Endpoint's `operations` say so while the segment vocabulary is scoped to other kinds: nothing here.
  const vocabulary = section?.messaging?.segments?.reaction;
  if (!action && !messaging && vocabulary?.scopes && !vocabulary.scopes.includes(kind)) return undefined;
  const values = (action ? action.params?.emojis : undefined) ?? (messaging ? messaging.emojis : undefined) ?? [];
  // Labels come from the segment policy's reaction vocabulary (`segments.reaction.values`) where it covers this kind.
  const labels = new Map<string, string>(
    vocabulary && (!vocabulary.scopes || vocabulary.scopes.includes(kind))
      ? vocabulary.values.map(item => [item.value, item.label] as const)
      : [],
  );
  const emojis = [...new Set(values)].map(value => {
    const label = labels.get(value);
    return Object.freeze(label ? { value, label } : { value });
  });
  return Object.freeze({ emojis: Object.freeze(emojis) });
}

/**
 * Puts a canonical `reply` segment in front of Console content. Only where the Endpoint declares a
 * native quote-reply for this conversation kind: other platforms would drop the segment, print it as
 * text or fail the whole message, so the send is refused before anything reaches the platform.
 */
function withQuoteReply(
  index: AdapterIndex,
  id: CapabilityId,
  conversation: ConversationRef,
  content: SendContent,
  replyTo: Readonly<{ messageId: string }>,
): SendContent {
  const messageId = typeof replyTo?.messageId === 'string' ? replyTo.messageId.trim() : '';
  if (!messageId) throw new EndpointDeliveryError('invalid_payload', 'replyTo.messageId must be a non-empty string.', 'not_sent');
  // The same kinds the send chain resolves (a thread section can narrow its conversation kind).
  const profile = index.capabilityProfile(id);
  if (!profile || resolveStaticCapabilities(profile, activeCapabilityKinds(conversation)).messaging?.quote !== true) {
    throw new EndpointDeliveryError('outbound_unsupported', `This Endpoint has no native quote-reply in ${String(conversation.kind)} conversations.`, 'not_sent');
  }
  const isReply = (segment: unknown) => !!segment && typeof segment === 'object' && (segment as { type?: unknown }).type === 'reply';
  if (Array.isArray(content) ? content.some(isReply) : isReply(content)) {
    throw new EndpointDeliveryError('invalid_payload', 'Use either replyTo or a reply segment, not both.', 'not_sent');
  }
  // Nested content is flattened by the renderer, so the original content keeps its own form.
  return [{ type: 'reply', data: { message_id: messageId } }, content] as SendContent;
}

function requireSentReceipt(result: DeliveryReceipt): { messageId: string; receipt: DeliveryReceipt } {
  if (result.status !== 'sent') {
    throw new EndpointDeliveryError(
      result.failure?.code ?? `outbound_${result.status}`,
      result.failure?.message ?? 'Outbound delivery was suppressed.',
      result.failure?.deliveryUnknown ? 'unknown'
        : result.status === 'rejected' ? 'rejected' : 'not_sent',
      { receipt: result, ...(result.parts ? { parts: result.parts.map(part => ({
        ...(part.message ? { messageId: part.message.id } : {}), ...(part.sourceIndices ? { sourceIndices: part.sourceIndices } : {}),
      })) } : {}) },
    );
  }
  return { messageId: result.message?.id ?? '', receipt: result };
}

/** A canonical message/address cannot be redirected by a second endpoint selector. */
function assertSameEndpoint(expected: ConversationRef, actual: ConversationRef): void {
  if (expected.endpoint.id !== actual.endpoint.id || expected.endpoint.adapter !== actual.endpoint.adapter) {
    throw new EndpointDeliveryError('endpoint_identity_mismatch', 'Message reference belongs to another Endpoint.', 'not_sent');
  }
}

/** ADR 0058: pending-login facts of one Endpoint row from the latest login flows. */
function loginFlowOf(
  flows: readonly LoginFlowSnapshot[],
  row: { readonly id: CapabilityId | string; readonly name: string },
  adapter: string,
): LoginFlowSnapshot | undefined {
  return flows.find((item) => item.endpointIdentity?.canonicalId === String(row.id))
    ?? flows.find((item) => !item.endpointIdentity && item.adapter === adapter
      && (item.endpointKey === row.name || item.endpointKey === String(row.id)));
}

/**
 * A starting account whose login flow is active waits for a person, not for the platform.
 * An offline account whose login flow failed or expired is no longer reconnecting or starting.
 */
function runtimePhase(
  flows: readonly LoginFlowSnapshot[],
  row: Pick<AdapterEndpointSummary, 'id' | 'name' | 'phase' | 'connected'>,
  adapter: string,
): EndpointRuntimePhase {
  const flowState = loginFlowOf(flows, row, adapter)?.state;
  if (row.phase === 'starting' && flowState === 'active') return 'awaiting_assist';
  if (!row.connected && (row.phase === 'reconnecting' || row.phase === 'starting') && (flowState === 'failed' || flowState === 'expired')) {
    return 'offline';
  }
  return row.phase;
}

function startFacts(row: AdapterEndpointSummary): Pick<EndpointRuntimeSummary, 'startAttempt' | 'startFailure' | 'nextRetryAt' | 'lastError'> {
  const failure = row.startFailure;
  return {
    startAttempt: row.startAttempt ?? 0,
    ...(failure ? { startFailure: Object.freeze({ code: failure.code, at: failure.at }) } : {}),
    ...(failure ? { lastError: Object.freeze({ category: failure.category ?? 'unknown',
      message: (failure.message ?? failure.code).slice(0, 200), at: failure.at }) } : {}),
    ...(row.nextRetryAt !== undefined ? { nextRetryAt: row.nextRetryAt } : {}),
  };
}

function loginFacts(
  flows: readonly LoginFlowSnapshot[],
  row: { readonly id: CapabilityId | string; readonly name: string; readonly connected?: boolean; readonly startFailure?: AdapterEndpointSummary['startFailure'] },
  adapter: string,
  declaration: AdapterLoginDeclaration | undefined,
): Pick<EndpointRuntimeSummary, 'pendingLogin' | 'loginFlowState' | 'loginStep' | 'login' | 'loginFailure'> {
  const flow = loginFlowOf(flows, row, adapter);
  const unfinished = !!flow && (flow.state === 'active' || flow.state === 'expired');
  const index = unfinished && flow.currentStep ? flow.steps.findIndex((step) => step.id === flow.currentStep) : -1;
  return {
    pendingLogin: unfinished && !!flow.activeTaskId,
    ...(flow ? { loginFlowState: flow.state } : {}),
    ...(index >= 0 ? { loginStep: Object.freeze({ index: index + 1, total: flow!.steps.length, title: flow!.steps[index]!.title }) } : {}),
    ...(declaration ? { login: declaration } : {}),
    ...(declaration?.mode === 'credential' && !row.connected && row.startFailure?.category === 'auth'
      ? { loginFailure: CREDENTIAL_INVALID } : {}),
  };
}

const CREDENTIAL_INVALID = Object.freeze({ code: 'credential_invalid', next: 'relogin' } as const);
