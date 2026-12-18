import { createHash } from 'node:crypto';
import { isOutboundSegmentType } from '@zhin.js/core';
import type { AgentStartupConfig } from '../config/agent-startup.js';
/**
 * ADR 0043 §2: the history sent to the model is bounded by a token budget instead of a message
 * count. The window is applied at the LLM boundary only (stored history and the compaction input
 * are untouched), measured on what the model really gets (after projection), and always starts at
 * a turn boundary so a tool call and its results, or a merged turn, never get split.
 */
import { estimateAgentMessagesTokens, lastTurnStart, projectPromptContext, stripAssistantProviderState, type AgentMessage, type AssistantMessage } from '@zhin.js/ai';

export type HistoryScene = 'group' | 'private' | 'masterPrivate';
export type HistoryTokensConfig = NonNullable<NonNullable<AgentStartupConfig['context']>['historyTokens']>;
export interface ContextHistoryConfig {
  /** `ai.context.historyTokens` */
  tokens?: HistoryTokensConfig;
  /** `ai.context.maxRecentMessages`: upper bound on history messages (whichever limit is hit first). */
  maxMessages?: number | string;
}

export const DEFAULT_HISTORY_TOKENS: Readonly<Record<HistoryScene, number>> = {
  group: 8_000,
  private: 12_000,
  masterPrivate: 24_000,
};

/** When the budget is exceeded the start moves forward until this share of the budget is left over. */
export const HISTORY_WINDOW_FILL_AFTER_MOVE = 0.75;

/** `8000`, `"8000"`, `"8k"`; `0` turns the token bound off. Anything else is ignored. */
export function parseHistoryTokenCount(raw: unknown): number | undefined {
  if (typeof raw === 'number') return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : undefined;
  if (typeof raw !== 'string' || raw.length > 32) return undefined;
  // Strip whitespace first so the pattern below has no overlapping quantifiers (linear time).
  const match = /^(\d+(?:\.\d+)?)([kK])?$/.exec(raw.replace(/\s+/gu, ''));
  if (!match) return undefined;
  return Math.floor(Number(match[1]) * (match[2] ? 1000 : 1));
}

export function resolveHistoryTokens(config: HistoryTokensConfig | undefined | null, scene: HistoryScene): number {
  if (config === undefined || config === null) return DEFAULT_HISTORY_TOKENS[scene];
  if (typeof config === 'object') return parseHistoryTokenCount((config as Record<string, unknown>)[scene]) ?? DEFAULT_HISTORY_TOKENS[scene];
  return parseHistoryTokenCount(config) ?? DEFAULT_HISTORY_TOKENS[scene];
}

export function resolveHistoryMaxMessages(raw: unknown): number {
  const parsed = typeof raw === 'string' ? Number(raw) : raw;
  return typeof parsed === 'number' && Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : Number.POSITIVE_INFINITY;
}

export function historySceneFromTurn(
  turn: { origin: { kind: string; scope?: string }; principal: { roles: readonly string[] } } | undefined,
): HistoryScene {
  const scope = turn?.origin.kind === 'im' ? turn.origin.scope : undefined;
  if (scope === 'group' || scope === 'channel') return 'group';
  return turn?.principal.roles.includes('owner') === true && scope === 'private' ? 'masterPrivate' : 'private';
}

function isSummaryHead(message: AgentMessage | undefined): boolean {
  if (message?.role !== 'user' || !Array.isArray(message.content)) return false;
  const first = message.content[0];
  return first?.type === 'text' && typeof first.text === 'string' && first.text.startsWith('[Previous conversation summary]');
}

function summaryHeadDigest(message: AgentMessage | undefined): string | undefined {
  if (!isSummaryHead(message)) return undefined;
  const first = (message as { content: Array<{ type: string; text?: string }> }).content[0];
  return typeof first?.text === 'string'
    ? createHash('sha256').update(first.text).digest('hex')
    : undefined;
}

function messageContentDigest(message: AgentMessage): string {
  try {
    return createHash('sha256').update(JSON.stringify(message)).digest('hex').slice(0, 12);
  } catch {
    return 'unhashable';
  }
}

function anchorKey(message: AgentMessage): string {
  const m = message as { role: string; timestamp?: number; toolCallId?: string; messageId?: string };
  const idPart = m.messageId ?? m.toolCallId ?? '';
  if (m.timestamp !== undefined || idPart !== '') {
    return `${m.role}:${m.timestamp ?? ''}:${idPart}`;
  }
  return `${m.role}:::${messageContentDigest(message)}`;
}

const MAX_TRACKED_SESSIONS = 2000;

export interface HistoryWindowResult {
  /** Summary head (when present) + the kept history + the current turn. */
  readonly messages: AgentMessage[];
  /** Index (in the input) of the first kept history message. */
  readonly start: number;
  /** History messages left out of the window (they stay in storage and in compaction's input). */
  readonly dropped: number;
}

export interface HistoryWindowOptions {
  /** Token budget for history after projection; 0 = unbounded. */
  readonly budget: number;
  /** Upper bound on history messages. */
  readonly maxMessages: number;
  /** Where the current turn starts; default: the last turn of `messages`. Use `messages.length` for history-only input. */
  readonly currentStart?: number;
}

/**
 * Remembers where each session's window starts so the start only moves when the budget is exceeded
 * (cache-friendly: the prompt prefix stays byte-identical turn after turn). In memory and bounded;
 * after a restart the window is simply refilled from the newest message backwards.
 */
export class HistoryWindowTracker {
  readonly #anchors = new Map<string, string>();
  readonly #summaryDigests = new Map<string, string>();

  get size(): number { return this.#anchors.size; }

  select(sessionId: string, messages: AgentMessage[], options: HistoryWindowOptions): HistoryWindowResult {
    const pinned = isSummaryHead(messages[0]) ? 1 : 0;
    const summaryDigest = pinned ? summaryHeadDigest(messages[0]) : undefined;
    if (summaryDigest !== this.#summaryDigests.get(sessionId)) {
      this.#anchors.delete(sessionId);
      if (summaryDigest !== undefined) this.#summaryDigests.set(sessionId, summaryDigest);
      else this.#summaryDigests.delete(sessionId);
    }
    const current = Math.min(options.currentStart ?? lastTurnStart(messages), messages.length);
    if (current <= pinned) return { messages, start: pinned, dropped: 0 };

    const candidates: number[] = [pinned];
    for (let i = pinned + 1; i < current; i++) {
      if (messages[i]!.role === 'user' && messages[i - 1]!.role !== 'user') candidates.push(i);
    }
    candidates.push(current); // sentinel: nothing of the history survives

    const head = messages.slice(0, pinned);
    const tail = messages.slice(current);
    const project = (slice: AgentMessage[]): number => estimateAgentMessagesTokens(projectPromptContext(slice));
    const currentTokens = options.budget > 0 ? project(tail) : 0;
    const fits = (start: number, share: number): boolean => {
      if (current - start > options.maxMessages) return false;
      if (options.budget <= 0) return true;
      const total = project([...head, ...messages.slice(start, current), ...tail]);
      return Math.max(0, total - currentTokens) <= options.budget * share;
    };

    const previous = this.#anchors.get(sessionId);
    const anchorAt = previous === undefined ? -1 : candidates.findIndex(c => c < current && anchorKey(messages[c]!) === previous);
    let start: number;
    if (anchorAt >= 0 && fits(candidates[anchorAt]!, 1)) {
      start = candidates[anchorAt]!;
    } else {
      const from = anchorAt >= 0 ? anchorAt + 1 : 0;
      const pick = (share: number) => candidates.slice(from).find(c => c === current || fits(c, share));
      // Cold fill uses the whole budget; moving an existing window leaves headroom.
      start = (anchorAt >= 0 ? pick(HISTORY_WINDOW_FILL_AFTER_MOVE) : undefined) ?? pick(1) ?? current;
    }

    this.#remember(sessionId, start < current ? anchorKey(messages[start]!) : undefined);
    if (start === pinned) return { messages, start, dropped: 0 };
    return { messages: [...head, ...messages.slice(start)], start, dropped: start - pinned };
  }

  #remember(sessionId: string, key: string | undefined): void {
    this.#anchors.delete(sessionId);
    if (key === undefined) return;
    this.#anchors.set(sessionId, key);
    while (this.#anchors.size > MAX_TRACKED_SESSIONS) {
      const oldest = this.#anchors.keys().next().value;
      if (oldest === undefined) break;
      this.#anchors.delete(oldest);
      this.#summaryDigests.delete(oldest);
    }
  }

  clear(): void {
    this.#anchors.clear();
    this.#summaryDigests.clear();
  }
}

const PARTICIPANT_HEADER_PREFIX_RE = /^(\[[^\]\n]*;\](?:\n|$))/u;
const INLINE_MEDIA_RE = /^(?:data:|base64:\/\/)/iu;
const INLINE_BINARY_PLACEHOLDER_RE = /\[已(?:省略|截断) [^[\]\n]{0,80}数据（\d+ 字符）/u;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

const EXTRA_STRUCTURED_SEGMENT_TYPES = new Set([
  'reaction', 'at', 'voice', 'record', 'location', 'contact', 'poke', 'thinking', 'tool_call',
]);
const ALLOWED_SEGMENT_KEYS = new Set(['type', 'data', 'platform', 'content', 'text', 'target']);

function isKnownImSegmentType(type: unknown): type is string {
  return typeof type === 'string'
    && (isOutboundSegmentType(type) || EXTRA_STRUCTURED_SEGMENT_TYPES.has(type));
}

function isValidSegmentRecord(seg: unknown): seg is Record<string, unknown> & { type: string } {
  if (!isPlainRecord(seg) || !isKnownImSegmentType(seg.type)) return false;
  if (!Object.keys(seg).every(k => ALLOWED_SEGMENT_KEYS.has(k))) return false;
  if ('data' in seg && !isPlainRecord(seg.data)) return false;
  if (!('data' in seg) && !('content' in seg || 'text' in seg || 'target' in seg)) return false;
  return true;
}

function isStructuredReplyEnvelope(value: unknown): value is {
  messages?: Array<{ segments: Array<Record<string, unknown> & { type: string }> }>;
  segments?: Array<Record<string, unknown> & { type: string }>;
  reaction?: string;
} {
  if (!isPlainRecord(value)) return false;
  if ('reaction' in value && typeof value.reaction !== 'string') return false;
  const keys = Object.keys(value);
  if (Array.isArray(value.messages)) {
    if (!keys.every(k => k === 'messages' || k === 'reaction')) return false;
    return value.messages.every(item =>
      isPlainRecord(item)
      && Object.keys(item).every(k => k === 'segments')
      && Array.isArray(item.segments)
      && item.segments.every(isValidSegmentRecord));
  }
  if (Array.isArray(value.segments)) {
    if (!keys.every(k => k === 'segments' || k === 'reaction')) return false;
    return value.segments.every(isValidSegmentRecord);
  }
  return false;
}

function pickStringField(...candidates: unknown[]): string {
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  return '';
}

function renderForwardEntryPlainText(entry: unknown): string {
  if (Array.isArray(entry)) {
    return entry.filter(isValidSegmentRecord).map(renderSegmentPlainText).join('');
  }
  if (!isPlainRecord(entry)) return '';
  const senderRecord = isPlainRecord(entry.sender) ? entry.sender : undefined;
  const sender = pickStringField(
    entry.nickname,
    entry.user_name,
    entry.name,
    typeof entry.sender === 'string' ? entry.sender : undefined,
    senderRecord?.nickname,
    senderRecord?.name,
    senderRecord?.id,
  );
  let body = '';
  if (Array.isArray(entry.segments)) {
    body = entry.segments.filter(isValidSegmentRecord).map(renderSegmentPlainText).join('');
  } else if (Array.isArray(entry.content)) {
    body = entry.content.filter(isValidSegmentRecord).map(renderSegmentPlainText).join('');
  } else {
    body = pickStringField(entry.content, entry.text);
  }
  if (!body) return '';
  return sender ? `${sender}: ${body}` : body;
}

function renderSegmentPlainText(segment: Record<string, unknown> & { type: string }): string {
  const data = isPlainRecord(segment.data) ? segment.data : {};
  switch (segment.type) {
    case 'text': {
      const text = data.text ?? segment.content ?? segment.text ?? data.content;
      return typeof text === 'string' ? text : '';
    }
    case 'markdown': {
      const content = data.content ?? segment.content ?? data.text ?? segment.text;
      return typeof content === 'string' ? content : '';
    }
    case 'mention':
    case 'at': {
      const target = data.target ?? data.user_id ?? data.id ?? segment.target;
      return target !== undefined && String(target).trim() ? `@${String(target).trim()}` : '[mention]';
    }
    case 'reply': {
      const id = data.message_id ?? data.id;
      return id !== undefined && String(id).trim() ? `[reply:${String(id).trim()}]` : '[reply]';
    }
    case 'face': {
      const id = data.id;
      return id !== undefined && String(id).trim() ? `[face:${String(id).trim()}]` : '[face]';
    }
    case 'reaction': {
      const emoji = typeof data.emoji === 'string' ? data.emoji.trim() : '';
      return emoji ? `[reaction ${emoji}]` : '[reaction]';
    }
    case 'image':
    case 'audio':
    case 'voice':
    case 'record':
    case 'video':
    case 'file': {
      const media = isPlainRecord(data.media) ? data.media : undefined;
      const name = pickStringField(data.name, media?.name);
      const title = pickStringField(data.title, media?.title);
      const alt = pickStringField(data.alt, media?.alt);
      const description = pickStringField(data.description, data.desc, media?.description);
      const rawValue = pickStringField(media?.value, data.url, data.path);
      const meta = [title, alt && `alt=${alt}`, description].filter(Boolean).join(' ');
      if (rawValue && INLINE_BINARY_PLACEHOLDER_RE.test(rawValue)) {
        const label = [name, rawValue, meta].filter(Boolean).join(' ');
        return label ? `[${segment.type}: ${label}]` : `[${segment.type}]`;
      }
      const isInline = media?.kind === 'base64' || INLINE_MEDIA_RE.test(rawValue);
      if (isInline) {
        const label = [name, meta].filter(Boolean).join(' ');
        return label ? `[${segment.type}: ${label} (inline)]` : `[${segment.type} (inline)]`;
      }
      if (rawValue) {
        if (name && meta) return `[${segment.type}: ${name} ${meta} (${rawValue})]`;
        if (name) return `[${segment.type}: ${name} (${rawValue})]`;
        if (meta) return `[${segment.type}: ${meta} (${rawValue})]`;
        return `[${segment.type}: ${rawValue}]`;
      }
      const fallback = [name, meta].filter(Boolean).join(' ');
      return fallback ? `[${segment.type}: ${fallback}]` : `[${segment.type}]`;
    }
    case 'share':
    case 'card':
    case 'link': {
      const title = pickStringField(data.title, data.text);
      const description = pickStringField(data.description, data.desc, data.summary);
      const url = pickStringField(data.url);
      const info = [title, description, url].filter(Boolean).join(' ');
      return info ? `[${segment.type}: ${info}]` : `[${segment.type}]`;
    }
    case 'dice':
    case 'rps': {
      const result = data.result;
      return result !== undefined && result !== null && String(result).trim()
        ? `[${segment.type}: ${String(result).trim()}]`
        : `[${segment.type}]`;
    }
    case 'tts':
    case 'qrcode': {
      const text = pickStringField(data.text, segment.text, segment.content);
      return text ? `[${segment.type}: ${text}]` : `[${segment.type}]`;
    }
    case 'forward': {
      const forwardObj = isPlainRecord(data.forward) ? data.forward : undefined;
      const title = pickStringField(data.title, forwardObj?.title);
      const rawMessages = Array.isArray(data.messages)
        ? data.messages
        : Array.isArray(forwardObj?.messages)
          ? forwardObj.messages
          : Array.isArray(data.entries)
            ? data.entries
            : undefined;
      const renderedEntries = rawMessages
        ? rawMessages.map(renderForwardEntryPlainText).filter(Boolean)
        : [];
      const prefix = title ? `[forward: ${title}` : '[forward';
      if (renderedEntries.length) return `${prefix}: ${renderedEntries.join(' | ')}]`;
      return title ? `${prefix}]` : '[forward]';
    }
    case 'keyboard': {
      if (Array.isArray(data.rows)) {
        const labels = data.rows.flatMap(row =>
          Array.isArray(row)
            ? row.map(btn => (isPlainRecord(btn) && typeof btn.label === 'string' ? btn.label.trim() : '')).filter(Boolean)
            : [],
        );
        if (labels.length) return `[keyboard: ${labels.join(' | ')}]`;
      }
      return '[keyboard]';
    }
    default: {
      const result = data.result !== undefined && data.result !== null ? String(data.result).trim() : '';
      const info = [
        pickStringField(data.title),
        pickStringField(data.description, data.desc),
        pickStringField(data.alt),
        pickStringField(data.url),
        result,
        pickStringField(data.text, segment.text, segment.content),
      ].filter(Boolean).join(' ');
      return info ? `[${segment.type}: ${info}]` : `[${segment.type}]`;
    }
  }
}

function projectAssistantTextBlock(text: string): string {
  const headerMatch = PARTICIPANT_HEADER_PREFIX_RE.exec(text);
  const prefix = headerMatch ? headerMatch[1]! : '';
  const body = (headerMatch ? text.slice(prefix.length) : text).trim();
  if (!body.startsWith('{') || !body.endsWith('}')) return text;

  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return text;
  }
  if (!isStructuredReplyEnvelope(parsed)) return text;

  const messageItems = Array.isArray(parsed.messages)
    ? parsed.messages
    : [{ segments: parsed.segments ?? [] }];
  const lines = messageItems
    .map(item => item.segments.map(renderSegmentPlainText).join(''))
    .filter(line => line.length > 0);
  const reaction = typeof parsed.reaction === 'string' && parsed.reaction.trim()
    ? `[reaction ${parsed.reaction.trim()}]`
    : undefined;
  const parts = [...(reaction ? [reaction] : []), ...lines];
  const plain = parts.length ? parts.join('\n') : '[no reply]';
  if (!prefix) return plain;
  return prefix.endsWith('\n') ? `${prefix}${plain}` : `${prefix}\n${plain}`;
}

/**
 * Project structured-JSON assistant replies in L2 history to clean, readable plain text at the LLM
 * boundary, stripping redundant JSON envelope wrappers while keeping media/action summaries intact.
 */
export function projectAssistantHistoryPlainText<T extends AgentMessage>(messages: T[]): T[];
export function projectAssistantHistoryPlainText<T extends AgentMessage>(messages: readonly T[]): readonly T[];
export function projectAssistantHistoryPlainText<T extends AgentMessage>(messages: readonly T[]): readonly T[] {
  let changed = false;
  const out = messages.map(message => {
    if (message.role !== 'assistant' || !Array.isArray((message as AssistantMessage).content)) return message;
    const assistant = message as AssistantMessage;
    let msgChanged = false;
    const content = assistant.content.map(block => {
      if (block.type !== 'text' || typeof block.text !== 'string') return block;
      const next = projectAssistantTextBlock(block.text);
      if (next === block.text) return block;
      msgChanged = true;
      return { ...block, text: next };
    });
    if (!msgChanged) return message;
    changed = true;
    // Rewriting structured JSON into plain text invalidates provider-signed thinking/reasoning state.
    return stripAssistantProviderState({ ...assistant, content }) as T;
  });
  return changed ? out : messages;
}

const trackers = new WeakMap<object, HistoryWindowTracker>();

/** One tracker per Agent host, so window starts survive across turns of a session. */
export function historyWindowTrackerFor(host: object): HistoryWindowTracker {
  let tracker = trackers.get(host);
  if (!tracker) {
    tracker = new HistoryWindowTracker();
    trackers.set(host, tracker);
  }
  return tracker;
}
