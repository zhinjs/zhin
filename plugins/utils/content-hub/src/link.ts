import { randomUUID } from 'node:crypto';
import { PROTOCOL_VERSION, ProtocolError, ProtocolVersionError, parseInbound, rejectedEventId, type CommandFrame, type HelloInfo, type HubEvent } from './protocol.js';

/** The part of an accepted WebSocket the link needs (structurally a host-http `WsConnection`). */
export interface LinkSocket {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onMessage(listener: (data: string | Uint8Array) => void): () => void;
  onClose(listener: (code: number, reason: string) => void): () => void;
}

export interface CommandResult {
  readonly ok: boolean;
  readonly data?: unknown;
  readonly error?: string;
}

export class PostDeckOfflineError extends Error {
  override readonly name = 'PostDeckOfflineError';
  constructor() { super('PostDeck 离线'); }
}

export class PostDeckTimeoutError extends Error {
  override readonly name = 'PostDeckTimeoutError';
  constructor(name: string) { super(`PostDeck 没有在时限内回复 ${name}`); }
}

export interface PostDeckLinkOptions {
  readonly onHello: (hello: HelloInfo) => void | Promise<void>;
  /** Persist and route one event; the link acknowledges it only after this resolves. */
  readonly onEvent: (event: HubEvent) => Promise<void>;
  readonly onDisconnect?: () => void;
  readonly warn?: (message: string) => void;
  readonly now?: () => number;
  /** Sent in `hello.ok`. */
  readonly serverVersion?: string;
  /** Silence after which the peer is considered gone (protocol: PostDeck pings every 20 s, 60 s is dead). */
  readonly deadMs?: number;
  /** Default wait for a command result. */
  readonly commandTimeoutMs?: number;
}

interface Pending {
  readonly name: string;
  readonly resolve: (result: CommandResult) => void;
  readonly reject: (error: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

interface Session {
  readonly socket: LinkSocket;
  readonly release: () => void;
  hello?: HelloInfo;
  lastSeen: number;
  /** Events are handled one at a time so acks follow arrival order. */
  queue: Promise<void>;
  queued: number;
}

/** Events waiting on one connection before it is dropped (PostDeck resends unacknowledged ones later). */
export const MAX_QUEUED_EVENTS = 200;

/** Protocol defaults: `run.now` is stale after 30 minutes, everything else after 24 hours. */
export function defaultExpiry(name: string, now: number): number {
  return now + (name === 'run.now' ? 30 * 60_000 : 24 * 60 * 60_000);
}

/**
 * One PostDeck connection at a time. PostDeck dials in (a browser extension cannot listen);
 * a newer connection replaces the older one, since a restarted Service Worker reconnects
 * before the old socket notices it is dead.
 */
export class PostDeckLink {
  readonly #options: PostDeckLinkOptions;
  readonly #now: () => number;
  readonly #pending = new Map<string, Pending>();
  #session: Session | undefined;
  #lastHello: { hello: HelloInfo; at: number } | undefined;

  constructor(options: PostDeckLinkOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  /** Connected and introduced (`hello` received). */
  get online(): boolean { return this.#session?.hello !== undefined; }

  /** The latest hello, kept after a disconnect so status can say what PostDeck last reported. */
  get lastHello(): { readonly hello: HelloInfo; readonly at: number } | undefined { return this.#lastHello; }

  accept(socket: LinkSocket): void {
    if (this.#session) this.#drop(this.#session, 4000, 'replaced by a newer connection', true);
    const session: Session = {
      socket, lastSeen: this.#now(), queue: Promise.resolve(), queued: 0,
      release: () => undefined,
    };
    const offMessage = socket.onMessage(data => this.#receive(session, data));
    const offClose = socket.onClose(() => this.#closed(session));
    (session as { release: () => void }).release = () => { offMessage(); offClose(); };
    this.#session = session;
  }

  /** Send a command and wait for its `result`. Throws {@link PostDeckOfflineError} when offline. */
  command(name: string, args: Readonly<Record<string, unknown>> = {}, options: { timeoutMs?: number; expiresAt?: number } = {}): Promise<CommandResult> {
    const session = this.#session;
    if (!session?.hello) return Promise.reject(new PostDeckOfflineError());
    const frame: CommandFrame = {
      v: PROTOCOL_VERSION, type: 'command', id: `cmd-${randomUUID()}`, name, args,
      expiresAt: options.expiresAt ?? defaultExpiry(name, this.#now()),
    };
    return new Promise<CommandResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(frame.id);
        reject(new PostDeckTimeoutError(name));
      }, options.timeoutMs ?? this.#options.commandTimeoutMs ?? 15_000);
      timer.unref?.();
      this.#pending.set(frame.id, { name, resolve, reject, timer });
      try {
        session.socket.send(JSON.stringify(frame));
      } catch (error) {
        clearTimeout(timer);
        this.#pending.delete(frame.id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  /** Liveness check; PostDeck pings, zhin only answers, so silence means the peer is gone. */
  tick(): void {
    const session = this.#session;
    if (session && this.#now() - session.lastSeen >= (this.#options.deadMs ?? 60_000)) this.#drop(session, 4008, 'heartbeat timeout');
  }

  stop(): void {
    if (this.#session) this.#drop(this.#session, 1001, 'zhin is stopping');
  }

  #receive(session: Session, data: string | Uint8Array): void {
    if (this.#session !== session) return;
    session.lastSeen = this.#now();
    let message;
    try {
      message = parseInbound(data);
    } catch (error) {
      this.#options.warn?.(`PostDeck 消息无效：${error instanceof Error ? error.message : String(error)}`);
      // An event we cannot read would otherwise be resent first after every reconnect and block the rest.
      const rejected = session.hello ? rejectedEventId(data) : undefined;
      if (rejected) this.#send(session, { v: PROTOCOL_VERSION, type: 'ack', id: rejected });
      if (error instanceof ProtocolVersionError && error.type === 'hello') {
        this.#send(session, { v: PROTOCOL_VERSION, type: 'hello.reject', reason: `zhin 只支持协议 v${PROTOCOL_VERSION}` });
        this.#drop(session, 4003, 'unsupported protocol version');
      } else if (error instanceof ProtocolError && !session.hello) {
        this.#drop(session, 4002, 'invalid hello');
      }
      return;
    }
    if (!session.hello && message.type !== 'hello') {
      this.#drop(session, 4002, 'hello required');
      return;
    }
    switch (message.type) {
      case 'hello':
        // A second hello on the same socket would replay the outbox again; ignore it.
        if (session.hello) return;
        session.hello = message.hello;
        this.#lastHello = { hello: message.hello, at: this.#now() };
        // PostDeck replays unacknowledged events only after hello.ok.
        this.#send(session, { v: PROTOCOL_VERSION, type: 'hello.ok', server: this.#options.serverVersion ?? 'content-hub' });
        void Promise.resolve(this.#options.onHello(message.hello)).catch(error => this.#warn('hello', error));
        return;
      case 'event': {
        const event = message.event;
        if (session.queued >= MAX_QUEUED_EVENTS) {
          this.#drop(session, 4009, 'too many pending events');
          return;
        }
        session.queued++;
        session.queue = session.queue.then(async () => {
          await this.#options.onEvent(event);
          this.#send(session, { v: PROTOCOL_VERSION, type: 'ack', id: event.id });
        }).catch(error => this.#warn('event', error)).finally(() => { session.queued--; });
        return;
      }
      case 'result': {
        const pending = this.#pending.get(message.id);
        if (!pending) return;
        this.#pending.delete(message.id);
        clearTimeout(pending.timer);
        pending.resolve({ ok: message.ok, data: message.data, ...(message.error ? { error: message.error } : {}) });
        return;
      }
      case 'ping':
        this.#send(session, { v: PROTOCOL_VERSION, type: 'pong' });
        return;
      case 'pong':
        return;
    }
  }

  #send(session: Session, frame: unknown): void {
    try { session.socket.send(JSON.stringify(frame)); } catch (error) { this.#warn('send', error); }
  }

  #drop(session: Session, code: number, reason: string, replaced = false): void {
    session.release();
    try { session.socket.close(code, reason); } catch { /* already closing */ }
    this.#closed(session, replaced);
  }

  #closed(session: Session, replaced = false): void {
    if (this.#session !== session) return;
    session.release();
    this.#session = undefined;
    // A command in flight may or may not have run; the caller reports it as unknown.
    for (const [id, pending] of this.#pending) {
      clearTimeout(pending.timer);
      pending.reject(new PostDeckOfflineError());
      this.#pending.delete(id);
    }
    if (!replaced) this.#options.onDisconnect?.();
  }

  #warn(step: string, error: unknown): void {
    this.#options.warn?.(`PostDeck ${step} 处理失败：${error instanceof Error ? error.message : String(error)}`);
  }
}
