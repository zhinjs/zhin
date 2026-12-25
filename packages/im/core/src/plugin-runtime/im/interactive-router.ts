import { randomUUID } from 'node:crypto';
import { bindOperationInput, type PluginId, type PluginNodeSnapshot, type RuntimeSnapshot } from '@zhin.js/kernel';
import { conversationRefKey, type ConversationRef } from '@zhin.js/im';
import { jsx } from '@zhin.js/jsx';
import { interactionMessages as t } from '../../built/interaction-messages.js';
import { isInteractivePayload, resolvePayloadFromText, stripInteractiveCommandText } from '../../built/interactive-segments/action.js';
import { isKeyboardSegment } from '../../built/interactive-segments/types.js';
import type { Segment } from '../../built/segment-contract/types.js';
import type { ButtonClickHandler, ButtonProps } from '../../jsx/message-tags.js';
import { operationEndpoint, type Message, type SendRequest } from './contracts.js';
import { ledgerScopeOf } from './inbound-origin.js';
import { refuseInteraction } from './interaction-refusal.js';
import { snapshotIsSimulationOnly } from './command-feedback.js';
import { assertPermitSyntax, describeDeniedPermit, permissionHostToken, toPermissionSubject, type PermissionHost } from '@zhin.js/permission';

const JSX_BUTTON_PREFIX = 'zhin:jsx:';
const JSX_BUTTON_TTL_MS = 60 * 60 * 1000;
const MAX_JSX_BUTTON_BINDINGS = 4096;

export function isJsxButtonPayload(payload: string | undefined): boolean {
  return payload?.startsWith(JSX_BUTTON_PREFIX) === true;
}

export interface PluginIncarnationRef {
  readonly requester: PluginId;
  readonly snapshot: RuntimeSnapshot;
  readonly node: PluginNodeSnapshot | undefined;
  readonly signal?: AbortSignal;
}

function hasIdenticalPluginTree(
  left: ReadonlyMap<PluginId, PluginNodeSnapshot>,
  right: ReadonlyMap<PluginId, PluginNodeSnapshot>,
): boolean {
  if (left === right) return true;
  if (left.size !== right.size) return false;
  for (const [id, node] of left) {
    if (right.get(id) !== node) return false;
  }
  return true;
}

/**
 * Checks whether the plugin incarnation that registered a callback/interaction
 * is still live in `currentSnapshot`.
 * Survives HMR of unrelated plugins (where another plugin's node in `tree` changed
 * while `origin.node` is unchanged), while retiring if the owning plugin was reloaded/removed,
 * its endpoint signal aborted, or the runtime performed a full-generation retirement.
 */
export function isPluginIncarnationAlive(
  origin: PluginIncarnationRef,
  currentSnapshot: RuntimeSnapshot,
): boolean {
  if (origin.signal?.aborted) {
    return false;
  }
  if (origin.snapshot === currentSnapshot) {
    return true;
  }
  if (!origin.node || hasIdenticalPluginTree(origin.snapshot.tree, currentSnapshot.tree)) {
    return false;
  }
  const currentNode = currentSnapshot.tree.get(origin.requester);
  return currentNode !== undefined && currentNode === origin.node;
}

interface ButtonBinding extends PluginIncarnationRef {
  readonly onClick: ButtonClickHandler;
  readonly permit?: readonly string[];
  readonly conversationKey: string;
  readonly expiresAt: number;
}

export interface JsxButtonBatch {
  bind(props: ButtonProps): Segment;
  /** Publish callbacks immediately before transport; revoke them on definitive non-delivery. */
  activate(payloads: ReadonlySet<string>): () => void;
}

/** Plugin-incarnation-owned callbacks: survive unrelated plugin HMR; retired when owning plugin reloads. */
export class JsxButtonRegistry {
  readonly #bindings = new Map<string, ButtonBinding>();

  prepare(request: SendRequest, snapshot: RuntimeSnapshot): JsxButtonBatch {
    const pending = new Map<string, ButtonBinding>();
    const node = snapshot.tree.get(request.requester);
    const signal = request[operationEndpoint]?.signal;
    return {
      bind: (props) => {
        const { onClick, payload: manualPayload, children, label, id, permit, ...options } = props;
        if (permit !== undefined) {
          if (!Array.isArray(permit) || !onClick) throw new TypeError('Button permit applies to onClick buttons and must be a string array');
          assertPermitSyntax(permit, 'Button');
        }
        if (onClick !== undefined && typeof onClick !== 'function') throw new TypeError('Button onClick must be a function');
        if (onClick && manualPayload !== undefined) throw new TypeError('Button accepts onClick or payload, not both');
        if (!onClick && typeof manualPayload !== 'string') throw new TypeError('Button requires onClick or payload');
        const payload = onClick ? `${JSX_BUTTON_PREFIX}${randomUUID()}` : manualPayload!;
        if (onClick && !props.disabled) pending.set(payload, {
          onClick,
          ...(permit?.length ? { permit: Object.freeze([...permit]) } : {}),
          requester: request.requester,
          snapshot,
          node,
          ...(signal ? { signal } : {}),
          conversationKey: conversationRefKey(request.conversation),
          expiresAt: 0,
        });
        return { type: 'keyboard', data: { rows: [[{
          ...options,
          id: id ?? randomUUID(),
          label: label ?? children,
          payload,
          ...(onClick ? { mode: 'callback' } : {}),
        }]] } };
      },
      activate: (payloads) => {
        const activated: string[] = [];
        this.#prune(snapshot);
        for (const [payload, binding] of pending) {
          if (!payloads.has(payload)) continue;
          this.#bindings.set(payload, { ...binding, expiresAt: Date.now() + JSX_BUTTON_TTL_MS });
          activated.push(payload);
        }
        while (this.#bindings.size > MAX_JSX_BUTTON_BINDINGS) {
          const oldest = this.#bindings.keys().next().value;
          if (oldest === undefined) break;
          this.#bindings.delete(oldest);
        }
        pending.clear();
        return () => { for (const payload of activated) this.#bindings.delete(payload); };
      },
    };
  }

  async dispatch(message: Message, payload: string, snapshot: RuntimeSnapshot): Promise<boolean> {
    if (!isJsxButtonPayload(payload)) return false;
    this.#prune(snapshot);
    const binding = this.#bindings.get(payload);
    // Never invoke a retired closure. The reply uses this incoming operation's scope.
    if (!binding || !isPluginIncarnationAlive(binding, snapshot)) {
      if (binding) this.#bindings.delete(payload);
      await message.$reply(t(message.locale)('expired'));
      return true;
    }
    if (binding.conversationKey !== conversationRefKey(message.conversation)) return true;
    if (binding.permit) {
      // ADR 0056 §5: the clicker, not the sender of the original message, must meet the permit.
      const host = snapshot.resources.get(snapshot.root)?.get(permissionHostToken.id) as PermissionHost | undefined;
      const denied = host && typeof host.firstDenied === 'function'
        ? await host.firstDenied(binding.permit, toPermissionSubject(message), { source: message }).catch(() => binding.permit![0])
        : binding.permit[0];
      if (denied !== undefined) {
        // zhinjs/zhin#1250: silent in a group or channel; a private chat still says why.
        await refuseInteraction(message, t(message.locale)('denied', { reason: describeDeniedPermit(denied!, message.locale,
          // #1250 b116: a Sandbox-only project grants a global owner through the Sandbox identity.
          snapshotIsSimulationOnly(snapshot) ? { simulationOnly: true } : {}) }), 'button_permit');
        return true;
      }
    }
    const bound = bindOperationInput(message, binding.requester, snapshot);
    const content = await binding.onClick(bound);
    if (typeof content === 'number') await bound.$reply(jsx('text', { text: String(content) }));
    else if (content != null && typeof content !== 'boolean') await bound.$reply(content);
    return true;
  }

  #prune(currentSnapshot?: RuntimeSnapshot): void {
    const now = Date.now();
    for (const [payload, binding] of this.#bindings) {
      if (binding.expiresAt <= now || (currentSnapshot && !isPluginIncarnationAlive(binding, currentSnapshot))) {
        this.#bindings.delete(payload);
      }
    }
  }
}

export function collectButtonPayloads(payload: unknown): Set<string> {
  const result = new Set<string>();
  for (const item of Array.isArray(payload) ? payload : [payload]) {
    if (isKeyboardSegment(item)) {
      for (const row of item.data.rows) for (const button of row) result.add(button.payload);
    }
  }
  return result;
}

/** Quick replies (`mode: 'command'`) of one outgoing message: choosing one means sending its payload as text. */
export interface QuickReplies {
  readonly payloads: ReadonlySet<string>;
  /** Whom the message answers: in a group, only this person picks with a bare number. */
  readonly askedBy?: string;
}

/** The quick replies among a payload's buttons. Runtime callbacks and `prefix:session:id` have their own handlers. */
export function collectQuickReplies(payload: unknown, askedBy?: string): QuickReplies | undefined {
  const payloads = new Set<string>();
  for (const item of Array.isArray(payload) ? payload : [payload]) {
    if (!isKeyboardSegment(item)) continue;
    for (const button of item.data.rows.flat()) {
      if (button.mode === 'command' && !button.disabled && button.payload.trim() !== ''
        && !button.payload.startsWith('zhin:') && !isInteractivePayload(button.payload)) payloads.add(button.payload);
    }
  }
  return payloads.size > 0 ? { payloads, ...(askedBy !== undefined ? { askedBy } : {}) } : undefined;
}

/** What may accompany a typed number: anything else (an image, a file) makes it a message of its own. */
const NUMBER_COMPANIONS: ReadonlySet<string> = new Set(['text', 'mention', 'at', 'reply']);
/** A line that starts with a number, as in a list the reader picks from: `1. …`, `**2、…`, `(3) …`, `4 - …`, `5️⃣`, `| 6 |`. */
const NUMBERED_LINE = /^[ \t>*_#|-]*[(（【[]?(\d{1,6})(?:\uFE0F?\u20E3|[ \t]*[、，)）】\]|]|[ \t]*[.,:：](?!\d)|[ \t]+[-–—][ \t])/u;
/** `①` … `⑳`. */
const CIRCLED_LINE = /^[ \t>*_#|-]*([\u2460-\u2473])/u;

/** A number with nothing around it: no mention, no quote. */
function isBareNumber(input: { readonly content: string; readonly segments?: readonly Segment[] }): boolean {
  return /^\d+$/u.test(input.content.trim()) && (input.segments ?? []).every(segment => segment.type === 'text');
}

/** The text next to any mention; the segments know where a display name with spaces ends. */
function typedText(message: Message): string {
  return message.segments?.some(segment => segment.type === 'mention' || segment.type === 'at')
    ? message.segments.map(segment => segment.type === 'text' ? String(segment.data.text ?? '') : '').join('').trim()
    : stripInteractiveCommandText(message.content);
}

/** The numbers a payload's text lists line by line. */
function listedNumbers(payload: unknown): Set<string> {
  const numbers = new Set<string>();
  for (const item of Array.isArray(payload) ? payload : [payload]) {
    const data = (item as { data?: { text?: unknown; content?: unknown } } | null | undefined)?.data;
    const text = typeof item === 'string' ? item : data?.text ?? data?.content;
    if (typeof text !== 'string') continue;
    for (const line of text.split('\n')) {
      const digits = NUMBERED_LINE.exec(line)?.[1];
      const circled = digits === undefined ? CIRCLED_LINE.exec(line)?.[1] : undefined;
      if (digits !== undefined) numbers.add(digits);
      else if (circled !== undefined) numbers.add(String(circled.charCodeAt(0) - 0x245F));
    }
  }
  return numbers;
}

const DEFAULT_FALLBACK_TTL_MS = 60 * 60 * 1000;

type RuntimeInteractiveHandler = (message: Message) => Promise<boolean> | boolean;

export interface InteractiveRouterOptions {
  readonly fallbackTtlMs?: number;
  /**
   * Scope for auto-allocated numeric fallback labels (`1`, `2`, ...).
   * - `'router'` (default): shared monotonic counter across the router instance.
   * - `'conversation'`: independent monotonic counter per conversation.
   */
  readonly numberingScope?: 'router' | 'conversation';
}

export interface RememberFallbackContext {
  readonly ttlMs?: number;
  readonly quickReplies?: QuickReplies;
  readonly incarnation?: PluginIncarnationRef;
}

export interface ResolveFallbackContext {
  readonly fallbackGeneration?: number;
  readonly snapshot?: RuntimeSnapshot;
}

interface RegisteredRuntimeInteractiveHandler<Admission> {
  readonly prefix: string;
  readonly handler: RuntimeInteractiveHandler;
  readonly admission?: Admission;
}

interface InteractiveFallbackEntry {
  readonly generation: number;
  readonly incarnation?: PluginIncarnationRef;
  readonly map: Readonly<Record<string, string>>;
  readonly expiresAt: number;
  readonly quickReplies?: QuickReplies;
  /** The chat, whichever of our bots is in it. */
  readonly scene: string;
}

interface ExpiredFallbackEntry {
  readonly conversationKey: string;
  readonly map: Readonly<Record<string, string>>;
  readonly expiresAt: number;
}

/** The own-numbered card of one game session: number → order it was last shown in, until `expiresAt`. */
interface OwnNumbers {
  readonly shown: Map<string, number>;
  /** Numbers of games that ended on this card before it started again: free, but not to answer earlier prompts with. */
  readonly past?: ReadonlyMap<string, number>;
  expiresAt: number;
  /** The game is over: later keyboards may reuse its numbers, prompts asked before them still may not. */
  ended?: boolean;
}

const MAX_EXPIRED_BATCHES = 1000;
const MAX_FALLBACK_CONVERSATIONS = 2000;
const MAX_FALLBACK_ENTRIES_PER_CONVERSATION = 16;

/**
 * One ImRuntime-owned authority for interactive routing and keyboard fallback state.
 * No handler or conversation state escapes to another runtime instance.
 */
export class RuntimeInteractiveRouter<Admission = never> {
  readonly #handlers: RegisteredRuntimeInteractiveHandler<Admission>[] = [];
  readonly #fallbacks = new Map<string, InteractiveFallbackEntry[]>();
  readonly #expired: ExpiredFallbackEntry[] = [];
  readonly #conversationNumbers = new Map<string, number>();
  /** Keyboards whose prompt ended (answered, cancelled, timed out): no longer waiting for an answer. */
  readonly #settled = new WeakSet<InteractiveFallbackEntry>();
  /** Quick-reply numbers that a later message reused for a list of its own. */
  readonly #reusedNumbers = new WeakMap<InteractiveFallbackEntry, Set<string>>();
  readonly #fallbackTtlMs: number;
  readonly #numberingScope: 'router' | 'conversation';

  /** Chat → card (`prefix:session`) → its numbers. */
  readonly #ownNumbers = new Map<string, Map<string, OwnNumbers>>();

  #nextNumber = 1;
  #order = 0;

  constructor(
    optionsOrTtlMs: number | InteractiveRouterOptions = DEFAULT_FALLBACK_TTL_MS,
    options?: InteractiveRouterOptions,
  ) {
    if (typeof optionsOrTtlMs === 'number') {
      this.#fallbackTtlMs = optionsOrTtlMs;
      this.#numberingScope = options?.numberingScope ?? 'router';
    } else {
      this.#fallbackTtlMs = optionsOrTtlMs.fallbackTtlMs ?? DEFAULT_FALLBACK_TTL_MS;
      this.#numberingScope = optionsOrTtlMs.numberingScope ?? 'router';
    }
  }

  register(
    prefix: string,
    handler: RuntimeInteractiveHandler,
    admission?: Admission,
  ): () => void {
    if (!prefix) throw new TypeError('Interactive handler prefix must not be empty');
    const entry: RegisteredRuntimeInteractiveHandler<Admission> = Object.freeze({
      prefix,
      handler,
      admission,
    });
    this.#handlers.push(entry);
    return () => {
      const index = this.#handlers.indexOf(entry);
      if (index >= 0) this.#handlers.splice(index, 1);
    };
  }

  rememberFallback(
    conversation: ConversationRef,
    generation: number,
    map: Record<string, string>,
    ttlMsOrContext?: number | RememberFallbackContext | PluginIncarnationRef,
  ): Record<string, string> {
    this.#pruneFallbacks();
    const ttlMs = typeof ttlMsOrContext === 'number'
      ? ttlMsOrContext
      : (ttlMsOrContext && 'ttlMs' in ttlMsOrContext && ttlMsOrContext.ttlMs !== undefined
        ? ttlMsOrContext.ttlMs
        : this.#fallbackTtlMs);
    const incarnation = ttlMsOrContext && typeof ttlMsOrContext === 'object'
      ? ('requester' in ttlMsOrContext && 'snapshot' in ttlMsOrContext
        ? ttlMsOrContext
        : ttlMsOrContext.incarnation)
      : undefined;
    const quickReplies = ttlMsOrContext && typeof ttlMsOrContext === 'object' && 'quickReplies' in ttlMsOrContext
      ? ttlMsOrContext.quickReplies : undefined;
    const key = conversationRefKey(conversation);
    const entries = this.#fallbacks.get(key) ?? [];
    // #1250 b90: numbering restarts at 1 once no keyboard in the conversation is still waiting for an
    // answer (expired, retired, or its prompt ended); while one is, new labels continue after it.
    if (this.#numberingScope === 'conversation'
      && !entries.some(entry => !this.#settled.has(entry) && this.#isEntryLive(entry, generation, incarnation?.snapshot))) {
      this.#conversationNumbers.delete(key);
    }
    const allocated: Record<string, string> = {};
    for (const [label, payload] of Object.entries(map)) {
      allocated[/^\d+$/.test(label) ? String(this.#allocateNumber(key, conversation)) : label] = payload;
    }
    this.#reuseNumbers(conversation, new Set(Object.keys(allocated)));
    entries.push(Object.freeze({
      generation,
      scene: ledgerScopeOf(conversation),
      ...(incarnation ? { incarnation } : {}),
      map: Object.freeze({ ...allocated }),
      expiresAt: Date.now() + ttlMs,
      ...(quickReplies ? { quickReplies } : {}),
    }));
    if (entries.length > MAX_FALLBACK_ENTRIES_PER_CONVERSATION) {
      entries.splice(0, entries.length - MAX_FALLBACK_ENTRIES_PER_CONVERSATION);
    }
    // Refresh insertion order for FIFO/LRU conversation bounding.
    this.#fallbacks.delete(key);
    this.#fallbacks.set(key, entries);
    while (this.#fallbacks.size > MAX_FALLBACK_CONVERSATIONS) {
      const oldestKey = this.#fallbacks.keys().next().value;
      if (oldestKey === undefined) break;
      this.#fallbacks.delete(oldestKey);
    }
    return allocated;
  }

  /**
   * Removes keyboards carrying any of `payloads` once their prompt has ended (answered, cancelled,
   * timed out, superseded). Text labels (`1`, `2`, …) are immediately released so later unrelated
   * messages in the conversation are never hijacked with "interaction expired", and per-conversation
   * numbering restarts at 1 once no other keyboard is still waiting. Native action button clicks
   * still carry their payload directly on the action segment and report expiration as before.
   */
  settleFallback(payloads: Iterable<string>, conversation?: ConversationRef): void {
    const ended = new Set(payloads);
    if (ended.size === 0) return;
    let matched = false;
    const settle = (key: string, entries: InteractiveFallbackEntry[]) => {
      for (let i = entries.length - 1; i >= 0; i--) {
        if (Object.values(entries[i]!.map).some(payload => ended.has(payload))) {
          this.#settled.add(entries[i]!);
          entries.splice(i, 1);
          matched = true;
        }
      }
      if (entries.length === 0) {
        this.#fallbacks.delete(key);
        this.#conversationNumbers.delete(key);
      }
    };
    if (conversation) {
      const key = conversationRefKey(conversation);
      const entries = this.#fallbacks.get(key);
      if (entries) settle(key, entries);
    }
    if (matched) return;
    for (const [key, entries] of [...this.#fallbacks.entries()]) {
      settle(key, entries);
    }
  }

  /**
   * Content-aware probe for Room routing: would this input resolve against an unexpired keyboard
   * fallback on this exact (Endpoint-scoped) conversation and generation? A live keyboard alone is
   * not an answer. With an action segment, only a payload that belongs to one of this
   * conversation's live fallback maps counts; plain text counts only when its label / number maps
   * to a button. Strictly read-only: it never calls `#pruneFallbacks()` and never mutates state;
   * expired entries are simply ignored.
   */
  resolvesLiveFallback(
    conversation: ConversationRef,
    generation: number,
    input: { readonly content: string; readonly segments?: readonly Segment[] },
    snapshot?: RuntimeSnapshot,
    senderId?: string,
  ): boolean {
    const now = Date.now();
    const entries = this.#fallbacks.get(conversationRefKey(conversation));
    const live = entries?.filter(entry => entry.expiresAt > now && this.#isEntryLive(entry, generation, snapshot));
    if (!live?.length) return false;
    const actionPayload = actionPayloadFromSegments(input.segments);
    if (actionPayload !== undefined) {
      return live.some(entry => Object.values(entry.map).includes(actionPayload));
    }
    const raw = input.content.trim();
    if (!raw) return false;
    const payload = resolvePayloadFromText(raw, Object.assign({}, ...live.map(entry => entry.map)));
    if (payload === undefined) return false;
    // Two keyboards may offer the same payload: the typed label says which one is meant.
    const owner = live.filter(entry => entry.map[raw] === payload).at(-1)
      ?? live.filter(entry => Object.values(entry.map).includes(payload)).at(-1);
    if (!owner || !this.#isQuickReply(owner, payload)) return true;
    // A quick reply claims only the bare number of the person it answered; a mention or a quote
    // already says which bot is meant.
    return senderId !== undefined && senderId === owner.quickReplies?.askedBy && isBareNumber(input)
      && this.#quickReplyEntry(conversation, generation, raw, snapshot) !== undefined;
  }

  resolvePayload(
    message: Message,
    contextOrFallbackGeneration?: number | RuntimeSnapshot | ResolveFallbackContext,
    explicitSnapshot?: RuntimeSnapshot,
  ): string | undefined {
    const fromSegments = actionPayloadFromSegments(message.segments);
    if (fromSegments) return fromSegments;
    const raw = message.content.trim();
    if (!raw) return undefined;
    let fallbackGeneration = message.generation;
    let snapshot = explicitSnapshot;
    if (typeof contextOrFallbackGeneration === 'number') {
      fallbackGeneration = contextOrFallbackGeneration;
    } else if (contextOrFallbackGeneration && typeof contextOrFallbackGeneration === 'object') {
      if ('tree' in contextOrFallbackGeneration && 'generation' in contextOrFallbackGeneration) {
        snapshot = contextOrFallbackGeneration;
      } else {
        if (contextOrFallbackGeneration.fallbackGeneration !== undefined) {
          fallbackGeneration = contextOrFallbackGeneration.fallbackGeneration;
        }
        if (contextOrFallbackGeneration.snapshot !== undefined) {
          snapshot = contextOrFallbackGeneration.snapshot;
        }
      }
    }
    return resolvePayloadFromText(raw, this.printedNumbers(message, fallbackGeneration, snapshot));
  }

  /** Labels of the numbered keyboards still waiting in the message's conversation → payload. */
  printedNumbers(message: Message, fallbackGeneration: number | undefined, snapshot?: RuntimeSnapshot): Readonly<Record<string, string>> {
    return this.#fallbackMap(message.conversation, message.generation, snapshot)
      ?? (fallbackGeneration !== undefined && fallbackGeneration !== message.generation
        ? this.#fallbackMap(message.conversation, fallbackGeneration, snapshot) : undefined)
      ?? {};
  }

  /**
   * The text a typed number stands for when it picks a quick reply that went out as a numbered list,
   * otherwise `undefined`. The caller handles it like a click on that button. In a group a bare
   * number is ordinary chatter, so it counts only from the person the reply answered; anyone else
   * has to address the bot (`addressed`: the platform reports a mention, or it quotes this bot).
   */
  resolveQuickReply(message: Message, snapshot?: RuntimeSnapshot, addressed = false): string | undefined {
    if (message.segments?.some(segment => !NUMBER_COMPANIONS.has(segment.type))) return undefined;
    const number = typedText(message);
    const entry = this.#quickReplyEntry(message.conversation, message.generation, number, snapshot);
    if (!entry) return undefined;
    const mayPick = addressed || message.conversation.kind === 'private'
      || (message.replyTo === undefined && isBareNumber(message) && message.sender?.id !== undefined
        && message.sender.id === entry.quickReplies?.askedBy);
    return mayPick ? entry.map[number] : undefined;
  }

  /** A `command` button whose payload a registered handler takes is that handler's, not text to send. */
  #isQuickReply(entry: InteractiveFallbackEntry, payload: string): boolean {
    return entry.quickReplies?.payloads.has(payload) === true && !this.#handlers.some(handler => payload.startsWith(handler.prefix));
  }

  /** The live keyboard whose quick reply `number` picks, unless another list took the number over. */
  #quickReplyEntry(conversation: ConversationRef, generation: number, number: string, snapshot?: RuntimeSnapshot): InteractiveFallbackEntry | undefined {
    if (!/^\d+$/u.test(number)) return undefined;
    const now = Date.now();
    // The newest keyboard owns a label that occurs twice, as in `#fallbackMap`.
    const entry = this.#fallbacks.get(conversationRefKey(conversation))?.filter(candidate =>
      candidate.expiresAt > now && this.#isEntryLive(candidate, generation, snapshot) && Object.hasOwn(candidate.map, number)).at(-1);
    return entry && this.#isQuickReply(entry, entry.map[number]!) && !this.#reusedNumbers.get(entry)?.has(number) ? entry : undefined;
  }

  /**
   * A new message with its own numbered list takes those numbers over from earlier quick replies:
   * the reader means the newer list. The keyboards stay known, so their numbers are not allocated
   * again and still never answer a prompt.
   */
  releaseQuickReplyNumbers(conversation: ConversationRef, payload: unknown): void {
    if (this.#fallbacks.size > 0) this.#reuseNumbers(conversation, listedNumbers(payload));
  }

  /** A place in the order of messages; compare with {@link ownNumberShownSince}. */
  mark(): number {
    return ++this.#order;
  }

  /**
   * A keyboard went out whose numbers its plugin resolves itself (`fallback.numbering: 'own'`). They
   * are not allocated here, only noted: later keyboards skip them, they take over the same reader's
   * earlier quick replies, and a prompt asked before them no longer owns them. A card without numbers
   * (the game is over) frees the ones of the same `card` for later keyboards. Readers see one chat, so this covers
   * every bot of ours in it.
   */
  rememberOwnNumbers(conversation: ConversationRef, numbers: readonly string[], card: string, askedBy?: string): void {
    const key = ledgerScopeOf(conversation);
    const now = Date.now();
    const cards = this.#ownNumbers.get(key) ?? new Map<string, OwnNumbers>();
    for (const [id, own] of cards) if (own.expiresAt <= now) cards.delete(id);
    if (numbers.length === 0) {
      const over = cards.get(card);
      if (over) over.ended = true;
    } else {
      const order = this.mark();
      // Numbers of earlier turns stay the game's until it ends: a move sent just before this card
      // arrived must not answer a prompt (an approval, say) that shows the same number.
      const earlier = cards.get(card);
      const own = earlier && !earlier.ended ? earlier
        : { shown: new Map<string, number>(), past: new Map([...earlier?.past ?? [], ...earlier?.shown ?? []]), expiresAt: 0 };
      for (const number of numbers) own.shown.set(number, order);
      own.expiresAt = now + this.#fallbackTtlMs;
      cards.set(card, own);
    }
    this.#ownNumbers.delete(key);
    if (cards.size > 0) this.#ownNumbers.set(key, cards);
    if (this.#ownNumbers.size > MAX_FALLBACK_CONVERSATIONS) {
      const oldest = this.#ownNumbers.keys().next().value;
      if (oldest !== undefined) this.#ownNumbers.delete(oldest);
    }
    this.#reuseNumbers(conversation, new Set(numbers), askedBy);
  }

  /**
   * Whether an own-numbered keyboard showed `number` (or any number) in this chat after `order`.
   * Without an `order` (0) the question is whether a live game holds it, so finished games do not count.
   */
  ownNumberShownSince(conversation: ConversationRef, number: string | undefined, order: number): boolean {
    const now = Date.now();
    for (const { shown, past, expiresAt, ended } of this.#ownNumbers.get(ledgerScopeOf(conversation))?.values() ?? []) {
      if (expiresAt <= now) continue;
      const held = order === 0 ? [ended ? undefined : shown] : [shown, past];
      if (held.some(numbers => numbers && (number !== undefined ? (numbers.get(number) ?? 0) > order : [...numbers.values()].some(at => at > order)))) return true;
    }
    return false;
  }

  /**
   * Readers see one chat, so this covers the quick replies of every bot of ours in it. With `reader`,
   * only the ones that answered this person: someone else's game card leaves theirs alone.
   */
  #reuseNumbers(conversation: ConversationRef, numbers: ReadonlySet<string>, reader?: string): void {
    if (numbers.size === 0) return;
    const scene = ledgerScopeOf(conversation);
    for (const entries of this.#fallbacks.values()) {
      for (const entry of entries) {
        if (!entry.quickReplies || entry.scene !== scene) continue;
        if (reader !== undefined && entry.quickReplies.askedBy !== undefined && entry.quickReplies.askedBy !== reader) continue;
        for (const number of numbers) {
          if (!Object.hasOwn(entry.map, number)) continue;
          const reused = this.#reusedNumbers.get(entry) ?? new Set<string>();
          this.#reusedNumbers.set(entry, reused.add(number));
        }
      }
    }
  }

  /** Bounded label-only history: stale text buttons are not mistaken for new input. */
  isExpiredFallback(
    message: Message,
    snapshot?: RuntimeSnapshot,
    options?: { readonly ignoreTtlExpiredBareGroupNumbers?: boolean },
  ): boolean {
    if (actionPayloadFromSegments(message.segments) || this.resolvePayload(message, { snapshot })) return false;
    const key = conversationRefKey(message.conversation);
    const matches = (map: Readonly<Record<string, string>>) =>
      resolvePayloadFromText(message.content, map) !== undefined;
    const ignoreTtlExpired = options?.ignoreTtlExpiredBareGroupNumbers === true
      && message.conversation.kind !== 'private'
      && /^\d+$/u.test(message.content.trim())
      && !(message.segments ?? []).some(
        segment => segment.type === 'mention'
          || segment.type === 'at'
          || segment.type === 'reply'
          || segment.type === 'action',
      );
    const now = Date.now();
    if (!ignoreTtlExpired && this.#expired.some(entry => entry.conversationKey === key && matches(entry.map))) return true;
    // A generation change (or owning plugin reload) invalidates even a keyboard whose TTL has not elapsed.
    const entries = this.#fallbacks.get(key);
    if (entries?.some(entry =>
      (!ignoreTtlExpired || entry.expiresAt > now)
      && !this.#isEntryLive(entry, message.generation, snapshot)
      && matches(entry.map))) {
      return true;
    }
    return false;
  }

  async dispatch(message: Message, admission?: Admission, snapshot?: RuntimeSnapshot): Promise<boolean> {
    const payload = this.resolvePayload(message, { snapshot });
    if (!payload) return false;
    let match: RegisteredRuntimeInteractiveHandler<Admission> | undefined;
    for (const entry of this.#handlers) {
      if (entry.admission && entry.admission !== admission) continue;
      if (payload.startsWith(entry.prefix)
        && (!match || entry.prefix.length > match.prefix.length)) {
        match = entry;
      }
    }
    return match ? Boolean(await match.handler(message)) : false;
  }

  #allocateNumber(conversationKey: string, conversation: ConversationRef): number {
    if (this.#numberingScope === 'conversation') {
      let next = this.#conversationNumbers.get(conversationKey) ?? 1;
      // A number a game card printed belongs to that game while the card may still be answered.
      while (this.ownNumberShownSince(conversation, String(next), 0)) next += 1;
      this.#conversationNumbers.set(conversationKey, next + 1);
      if (this.#conversationNumbers.size > MAX_EXPIRED_BATCHES) {
        const oldest = this.#conversationNumbers.keys().next().value;
        if (oldest !== undefined) this.#conversationNumbers.delete(oldest);
      }
      return next;
    }
    return this.#nextNumber++;
  }

  #isEntryLive(
    entry: InteractiveFallbackEntry,
    generation: number,
    snapshot?: RuntimeSnapshot,
  ): boolean {
    if (entry.incarnation && snapshot) {
      return isPluginIncarnationAlive(entry.incarnation, snapshot);
    }
    if (entry.incarnation?.signal?.aborted) {
      return false;
    }
    return entry.generation === generation;
  }

  #fallbackMap(
    conversation: ConversationRef,
    generation: number,
    snapshot?: RuntimeSnapshot,
  ): Readonly<Record<string, string>> | undefined {
    const key = conversationRefKey(conversation);
    this.#pruneConversationFallbacks(key);
    const entries = this.#fallbacks.get(key)?.filter(entry => this.#isEntryLive(entry, generation, snapshot));
    return entries?.length ? Object.assign({}, ...entries.map(entry => entry.map)) : undefined;
  }

  #pruneConversationFallbacks(key: string): void {
    const now = Date.now();
    const entries = this.#fallbacks.get(key);
    if (entries) {
      const active: InteractiveFallbackEntry[] = [];
      for (const entry of entries) {
        if (entry.expiresAt > now) {
          active.push(entry);
          continue;
        }
        if (entry.expiresAt + this.#fallbackTtlMs > now) {
          this.#expired.push({
            conversationKey: key,
            map: Object.freeze(Object.fromEntries(Object.keys(entry.map).map(label => [label, 'expired']))),
            expiresAt: entry.expiresAt + this.#fallbackTtlMs,
          });
        }
      }
      if (active.length) this.#fallbacks.set(key, active);
      else this.#fallbacks.delete(key);
    }
    for (let i = this.#expired.length - 1; i >= 0; i--) {
      if (this.#expired[i]!.expiresAt <= now) this.#expired.splice(i, 1);
    }
    if (this.#expired.length > MAX_EXPIRED_BATCHES) {
      this.#expired.splice(0, this.#expired.length - MAX_EXPIRED_BATCHES);
    }
  }

  #pruneFallbacks(): void {
    const now = Date.now();
    for (const [key, entries] of this.#fallbacks) {
      const active = entries.filter(entry => entry.expiresAt > now);
      for (const entry of entries) {
        if (entry.expiresAt > now || entry.expiresAt + this.#fallbackTtlMs <= now) continue;
        this.#expired.push({
          conversationKey: key,
          map: Object.freeze(Object.fromEntries(Object.keys(entry.map).map(label => [label, 'expired']))),
          expiresAt: entry.expiresAt + this.#fallbackTtlMs,
        });
      }
      if (active.length) this.#fallbacks.set(key, active);
      else this.#fallbacks.delete(key);
    }
    for (let i = this.#expired.length - 1; i >= 0; i--) {
      if (this.#expired[i]!.expiresAt <= now) this.#expired.splice(i, 1);
    }
    if (this.#expired.length > MAX_EXPIRED_BATCHES) this.#expired.splice(0, this.#expired.length - MAX_EXPIRED_BATCHES);
  }
}

/** @internal Payload of the first action segment (platform callback) that carries a non-empty string. */
export function actionPayloadFromSegments(segments: readonly Segment[] | undefined): string | undefined {
  for (const segment of segments ?? []) {
    if (segment.type !== 'action') continue;
    const payload = (segment.data as { payload?: unknown } | undefined)?.payload;
    if (typeof payload === 'string' && payload) return payload;
  }
  return undefined;
}
