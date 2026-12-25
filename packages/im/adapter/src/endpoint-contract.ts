import type { CapabilityId } from '@zhin.js/kernel';
import type { ConversationRef, MessageRef, PlatformStanding } from '@zhin.js/im';
export type { EndpointSendPart, EndpointSendResult } from '@zhin.js/im';

/** Stable identity of the Endpoint which produced an event. */
export interface EndpointIdentity {
  readonly id: CapabilityId;
  readonly adapter: string;
}

/**
 * The single event context delivered from an Endpoint into Core and plugins.
 * `client` is the actual platform SDK/protocol client owned by the Endpoint.
 */
export interface EndpointEvent<
  TPayload = unknown,
  TClient = unknown,
  TName extends string = string,
> {
  readonly name: TName;
  readonly payload: TPayload;
  readonly endpoint: EndpointIdentity;
  readonly client: TClient;
  /**
   * #1250 adapter-inbound-deadlock: present on a handed-off event (`events.handoff`). The Runtime calls it
   * once it has accepted the event — recorded it, before routing and dispatch — so the Endpoint can take
   * the platform's next inbound while this one's dispatch (possibly an Agent turn) runs on. Not enumerable.
   */
  readonly accepted?: () => void;
}

/** Lossless native event delivered before any optional canonical projection. */
export interface PlatformEvent<
  TEvent = unknown,
  TName extends string = string,
> {
  /** Native SDK/protocol event name, for example `guild_member_add`. */
  readonly name: TName;
  /** Native SDK/protocol payload without canonicalization. */
  readonly event: TEvent;
}

/** Structured outbound request delivered to one platform Endpoint. */
export interface EndpointSendRequest {
  /** Account/operation cancellation; never serialized directly over a worker boundary. */
  readonly signal?: AbortSignal;
  /** Trusted operation language, resolved by the unified send chain. */
  readonly locale?: import('@zhin.js/kernel').Locale;
  /** The Endpoint derives its native target from this canonical conversation address. */
  readonly conversation: ConversationRef;
  readonly payload: unknown;
}

/** A conversation address supplied by an Adapter without framework Endpoint identity. */
export type EndpointConversation = Omit<ConversationRef, 'endpoint'>;

/** Compact inbound message shape; the framework attaches Endpoint identity. */
export interface EndpointIncomingMessage<TSegment = unknown> {
  /** Same SDK callback object; never serialized or frozen by the framework. */
  readonly event?: unknown;
  readonly platformSentAt?: number;
  readonly conversation: EndpointConversation;
  readonly message?: MessageRef;
  readonly content: string;
  readonly segments?: readonly TSegment[];
  readonly sender?: Readonly<{
    id: string;
    name?: string;
    /**
     * Public HTTP(S) address of the sender's avatar, when the platform hands one out (Console chat
     * shows it). Never a URL that embeds credentials (a bot token, a signed download link).
     */
    avatar?: string;
    /** ADR 0056 §1 platform standing; declare which fields you report in `profile.scene.platformStanding`. */
    platform?: PlatformStanding;
  }>;
  readonly endpointId?: string;
  readonly mentioned?: boolean;
  readonly replyTo?: { readonly id: string };
  readonly metadata?: Readonly<Record<string, unknown>>;
}

/**
 * #1250 adapter-inbound-deadlock: an event the Runtime now holds. Its dispatch — for a message, possibly a
 * whole Agent turn — goes on without the caller; `dispatched` settles with it (value, or the error it ended with).
 */
export interface EndpointHandoff {
  readonly dispatched: Promise<unknown>;
}

/** Inbound event methods available to a compact Endpoint implementation. */
export interface EndpointEventSink {
  /**
   * Admit the complete SDK callback, including asynchronous normalization before emit. Settles only after
   * everything the callback emitted — detached emits included — finished dispatching.
   */
  run<T>(receive: () => T | Promise<T>): Promise<T>;
  /**
   * Same receipt as {@link run}, but settles with the callback's own result as soon as it returns: what it
   * emitted or handed off keeps this receipt (close/stop still drain it) without holding the caller.
   * Use it where the platform's next inbound (poll, ACK, HTTP response) must not wait for this one's
   * dispatch: an Agent turn may be waiting for exactly that next inbound (a confirm button, an answer).
   */
  admit<T>(receive: () => T | Promise<T>): Promise<T>;
  /** Emit a canonical or Adapter-specific event. */
  emit<TPayload, TName extends string>(name: TName, payload: TPayload): Promise<unknown>;
  /** Await generation admission before acknowledging a platform update. */
  emitAccepted<TPayload, TName extends string>(name: TName, payload: TPayload): Promise<unknown>;
  /** Preserve a native platform event before optional canonical projection. */
  platform<TEvent, TName extends string>(name: TName, event: TEvent): Promise<unknown>;
  /** Emit a canonical message and attach this Endpoint's identity automatically. */
  message<TSegment = unknown>(input: EndpointIncomingMessage<TSegment>): Promise<unknown>;
  /**
   * Like {@link emitAccepted}, but resolves once the Runtime holds the event instead of after its dispatch;
   * rejects when it could not be handed over (closed, retired, rolled back), so the platform cursor/ACK may
   * advance on resolve and must not on reject. The dispatch stays owned by the current receipt.
   */
  handoff<TPayload, TName extends string>(name: TName, payload: TPayload): Promise<EndpointHandoff>;
  /** {@link handoff} for a canonical message, attaching this Endpoint's identity like {@link message}. */
  handoffMessage<TSegment = unknown>(input: EndpointIncomingMessage<TSegment>): Promise<EndpointHandoff>;
}

/** Local transport facts; generation admission is tracked separately. */
export type EndpointTransportState = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed' | 'stopped';

/**
 * Why a started Endpoint is not usable although no start failed: the platform account behind a live
 * connection went offline, an inbound peer presents a wrong token. Operators see it as the account's
 * `lastError` while the Endpoint is not connected, so `message` is a fixed text without credentials.
 */
export interface EndpointConnectionIssue {
  /** Stable machine code, e.g. `account_offline`. */
  readonly code: string;
  readonly category: import('./adapter-types.js').EndpointFailureCategory;
  readonly message: string;
  /** Epoch milliseconds when it was first observed. */
  readonly at: number;
}
