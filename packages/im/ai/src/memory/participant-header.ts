/**
 * ADR 0041 §1/§4 participant headers (amended: actor-only storage) + ADR 0043 §4/§5.
 *
 * The trusted host stores only structured facts: `UserMessage.actor` and `AssistantMessage.assistantActor`.
 * At the LLM boundary {@link projectParticipantHeaders} decides full vs short per `user_id`, synthesizes
 * `member_changed` events for facts that changed without an event, and renders the chosen header as
 * the first line of the message text (plus `reply_to` / an inline `[quote ...]` line for quoted messages).
 * Legacy rows that still carry a rendered header in `name` are read as facts. Stored history is never
 * mutated and `name` is never sent to a provider.
 */
import { stripAssistantProviderState } from '../llm/repair-agent-messages.js';
import {
  isEventMessage,
  type AgentMessage,
  type AssistantMessage,
  type ConversationActor,
  type EventMessage,
  type ConversationQuote,
  type UserMessage,
} from '../llm/types/agent-message.js';
import { formatHeader, quoteEventValue, renderSenderId } from './message-header.js';
import { indexMessageAliases } from './message-alias.js';

export interface ParticipantFacts {
  /** Native message id (users only; the bot's own sent ids are unknown at store time). */
  readonly messageId?: string;
  /** Already rendered via {@link renderSenderId}. */
  readonly userId: string;
  readonly name?: string;
  /** Platform role + authorization roles, deduplicated. */
  readonly role?: readonly string[];
  readonly groupNickname?: string;
  readonly groupTitle?: string;
  /** Remaining mute seconds relative to the message timestamp; 0 = not muted; undefined = unknown. */
  readonly muteTime?: number;
  /** Only another bot is marked (trusted ingress `origin=peer_bot`); humans carry no origin field. */
  readonly origin?: 'peer_bot';
}

export interface HeaderFormatOptions {
  /** IANA zone of the instance; defaults to the process zone. */
  readonly timeZone?: string;
}

const PLATFORM_ROLES = new Set(['owner', 'admin', 'member']);
const SCENE_ROLE_ALIASES: Record<string, string> = { scene_owner: 'owner', scene_admin: 'admin' };

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string | undefined): Intl.DateTimeFormat {
  const key = timeZone ?? '';
  let formatter = formatterCache.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      ...(timeZone ? { timeZone } : {}),
      hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      fractionalSecondDigits: 3,
    });
    formatterCache.set(key, formatter);
  }
  return formatter;
}

/** `{ date: 'YYYY-MM-DD', time: 'HH:mm:ss.SSS', clock: 'HH:mm' }` in the instance zone. */
export function formatHeaderInstant(timestamp: number, options?: HeaderFormatOptions): { date: string; time: string; clock: string } {
  const parts: Record<string, string> = {};
  for (const part of formatterFor(options?.timeZone).formatToParts(new Date(timestamp))) parts[part.type] = part.value;
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}:${parts.second}.${parts.fractionalSecond}`,
    clock: `${parts.hour}:${parts.minute}`,
  };
}

/** ADR 0043 §5: the clock is shown only when at least this long passed since the last shown one. */
export const HEADER_TIME_INTERVAL_MS = 60_000;
/** ADR 0043 §4: the inline quote keeps at most this many characters of the quoted message. */
export const QUOTE_INLINE_MAX_CHARS = 120;

/** Platform roles first, then authorization roles; `user` (the default) is dropped. */
export function mergeHeaderRoles(...lists: ReadonlyArray<readonly string[] | undefined>): string[] {
  const seen = new Set<string>();
  for (const list of lists) {
    for (const raw of list ?? []) {
      const role = SCENE_ROLE_ALIASES[raw] ?? raw;
      if (role && role !== 'user') seen.add(role);
    }
  }
  const all = [...seen];
  return [...all.filter(role => PLATFORM_ROLES.has(role)), ...all.filter(role => !PLATFORM_ROLES.has(role))];
}

export function muteTimeFromExpiry(mutedUntil: number | null | undefined, timestamp: number): number | undefined {
  if (typeof mutedUntil !== 'number' || !Number.isFinite(mutedUntil)) return undefined;
  return mutedUntil <= 0 ? 0 : Math.max(0, Math.ceil((mutedUntil - timestamp) / 1000));
}

export function factsFromActor(actor: ConversationActor, messageId: string | undefined, timestamp: number): ParticipantFacts {
  let role = mergeHeaderRoles(actor.roles, actor.authorizationRoles);
  if (role.length === 0 && (actor.scope === 'group' || actor.scope === 'channel')) role = ['member'];
  const muteTime = muteTimeFromExpiry(actor.mutedUntil, timestamp);
  return {
    ...(messageId ? { messageId } : {}),
    userId: renderSenderId(actor.subjectId),
    ...(actor.displayName?.trim() ? { name: actor.displayName.trim() } : {}),
    ...(role.length ? { role } : {}),
    ...(actor.groupNickname ? { groupNickname: actor.groupNickname } : {}),
    ...(actor.groupTitle ? { groupTitle: actor.groupTitle } : {}),
    ...(muteTime !== undefined ? { muteTime } : {}),
    ...(actor.origin === 'peer_bot' ? { origin: 'peer_bot' as const } : {}),
  };
}

export interface BotHeaderFacts {
  readonly id?: string;
  readonly name?: string;
  readonly platformRole?: string;
  readonly nickname?: string;
}

export function factsFromBot(bot: BotHeaderFacts | undefined): ParticipantFacts | undefined {
  if (!bot?.id) return undefined;
  const role = mergeHeaderRoles(bot.platformRole ? [bot.platformRole] : undefined);
  return {
    userId: renderSenderId(bot.id),
    ...(bot.name?.trim() ? { name: bot.name.trim() } : {}),
    ...(role.length ? { role } : {}),
    ...(bot.nickname ? { groupNickname: bot.nickname } : {}),
  };
}

/** Facts of the bot's own message from the structured `assistantActor` the host stored. */
export function factsFromAssistantActor(actor: ConversationActor, messageId?: string): ParticipantFacts {
  const role = mergeHeaderRoles(actor.roles);
  return {
    ...(messageId ? { messageId } : {}),
    userId: renderSenderId(actor.subjectId),
    ...(actor.displayName?.trim() ? { name: actor.displayName.trim() } : {}),
    ...(role.length ? { role } : {}),
    ...(actor.groupNickname ? { groupNickname: actor.groupNickname } : {}),
  };
}

interface RenderOptions extends HeaderFormatOptions {
  readonly full: boolean;
  readonly date?: boolean;
  /** Show `time:HH:mm`; default true. */
  readonly time?: boolean;
  /** Alias of the quoted message when it is inside the visible window. */
  readonly replyTo?: string;
  /** Bots do not advertise mute_time (ADR: id/name/role/group_nickname). */
  readonly bot?: boolean;
  /** Ordered aliases of a multi-message reply, each referring to one physical message. */
  readonly parts?: readonly string[];
}

/** Renders a header line; the full form carries every known fact, the short form only id / user_id / time. */
export function renderParticipantHeader(facts: ParticipantFacts, timestamp: number, options: RenderOptions): string {
  const instant = formatHeaderInstant(timestamp, options);
  const date: [string, string | undefined] = ['date', options.date ? instant.date : undefined];
  const time: [string, string | undefined] = ['time', options.time === false ? undefined : instant.clock];
  const replyTo: [string, string | undefined] = ['reply_to', options.replyTo];
  const parts = ['parts', options.parts] as const;
  if (!options.full) {
    return formatHeader([['id', facts.messageId], parts, ['user_id', facts.userId], replyTo, date, time]);
  }
  return formatHeader([
    ['id', facts.messageId],
    parts,
    ['user_id', facts.userId],
    ['name', facts.name],
    ['role', facts.role],
    ['origin', facts.origin],
    ['group_nickname', facts.groupNickname],
    ['group_title', facts.groupTitle],
    ['mute_time', options.bot ? undefined : facts.muteTime],
    replyTo,
    date,
    time,
  ]);
}

/**
 * A rendered full header. The host no longer stores it (actor-only); kept to read and to fabricate
 * LEGACY rows whose `name` carried it.
 */
export function buildStoredHeader(facts: ParticipantFacts, timestamp: number, options?: HeaderFormatOptions & { bot?: boolean }): string {
  return renderParticipantHeader(facts, timestamp, { ...options, full: true });
}

/** Parses a `[k:v;…;]` header line back into facts. Returns undefined when it is not a participant header. */
export function parseParticipantHeader(line: string | undefined): ParticipantFacts | undefined {
  if (typeof line !== 'string') return undefined;
  const match = /^\[(.*);\]$/u.exec(line.trim());
  if (!match) return undefined;
  const raw: Record<string, string> = {};
  for (const part of match[1]!.split(';')) {
    const colon = part.indexOf(':');
    if (colon > 0) raw[part.slice(0, colon)] = part.slice(colon + 1);
  }
  if (!raw.user_id) return undefined;
  return {
    userId: raw.user_id,
    ...(raw.id !== undefined ? { messageId: raw.id } : {}),
    ...(raw.name !== undefined ? { name: raw.name } : {}),
    ...(raw.role ? { role: raw.role.split(',').filter(Boolean) } : {}),
    ...(raw.group_nickname !== undefined ? { groupNickname: raw.group_nickname } : {}),
    ...(raw.group_title !== undefined ? { groupTitle: raw.group_title } : {}),
    ...(raw.mute_time !== undefined && /^\d+$/u.test(raw.mute_time) ? { muteTime: Number(raw.mute_time) } : {}),
    ...(raw.origin === 'peer_bot' ? { origin: 'peer_bot' as const } : {}),
  };
}

type TextMessage = UserMessage | AssistantMessage;

function messageFacts(message: TextMessage): ParticipantFacts | undefined {
  // Legacy rows: the rendered header in `name` still wins so old histories render exactly as before.
  const parsed = parseParticipantHeader(message.name);
  if (parsed) return parsed;
  if (message.role === 'user' && message.actor) return factsFromActor(message.actor, message.messageId, message.timestamp);
  if (message.role === 'assistant' && message.assistantActor) return factsFromAssistantActor(message.assistantActor, message.messageId);
  return undefined;
}

/** `[quote id:<alias or platform id>;user_id:<sender>;time:<HH:mm>;] <first 120 chars>`; undefined without text. */
export function renderQuoteLine(quote: ConversationQuote, options?: HeaderFormatOptions & { alias?: string }): string | undefined {
  const body = quote.text?.replace(/\s+/gu, ' ').trim();
  if (!body) return undefined;
  const chars = Array.from(body);
  const clipped = chars.length > QUOTE_INLINE_MAX_CHARS ? `${chars.slice(0, QUOTE_INLINE_MAX_CHARS - 1).join('')}…` : body;
  const header = formatHeader([
    ['id', options?.alias ?? quote.id],
    ['user_id', quote.senderId ? renderSenderId(quote.senderId) : undefined],
    ['time', quote.timestamp !== undefined ? formatHeaderInstant(quote.timestamp, options).clock : undefined],
  ]);
  return `[quote ${header.slice(1)} ${clipped}`;
}

/** The short form of a stored header (used to strip rendered prefixes from stored text). */
export function shortHeaderOf(name: string | undefined, timestamp: number, options?: HeaderFormatOptions): string | undefined {
  const facts = parseParticipantHeader(name);
  return facts ? renderParticipantHeader(facts, timestamp, { ...options, full: false }) : undefined;
}

const FIELD_ORDER = ['role', 'name', 'mute_time', 'group_title', 'group_nickname'] as const;
type Field = (typeof FIELD_ORDER)[number];

interface Remembered {
  facts: ParticipantFacts;
  timestamp: number;
}

function fieldValue(facts: ParticipantFacts, field: Field): string | undefined {
  switch (field) {
    case 'role': return facts.role?.join(',');
    case 'name': return facts.name;
    case 'group_title': return facts.groupTitle;
    case 'group_nickname': return facts.groupNickname;
    case 'mute_time': return facts.muteTime === undefined ? undefined : String(facts.muteTime);
  }
}

function fieldChanged(field: Field, before: Remembered, after: Remembered): boolean {
  const a = fieldValue(before.facts, field);
  const b = fieldValue(after.facts, field);
  if (a === undefined || b === undefined) return false; // missing = unknown, never a change
  if (field === 'role') return [...before.facts.role ?? []].sort().join(',') !== [...after.facts.role ?? []].sort().join(',');
  if (field === 'mute_time') {
    const x = before.facts.muteTime!, y = after.facts.muteTime!;
    if ((x === 0) !== (y === 0)) return true;
    // Remaining seconds shrink while a mute runs; only a different expiry is a change.
    return x > 0 && Math.abs((before.timestamp + x * 1000) - (after.timestamp + y * 1000)) > 5000;
  }
  return a !== b;
}

const EVENT_LINE = /^\S+ changed (\S+) (role|name|mute_time|group_title|group_nickname) to /u;

function prefixFirstText(message: TextMessage, header: string): TextMessage {
  const content = message.content as Array<{ type: string; text?: string; contextRef?: unknown; ephemeral?: boolean; perTurn?: boolean; presentation?: string }>;
  let index = content.findIndex(block => block.type === 'text' && block.presentation === 'user-input');
  if (index < 0) index = content.findIndex(block => block.type === 'text' && typeof block.text === 'string' && !block.contextRef && !block.ephemeral && !block.perTurn);
  const next = index < 0
    ? { ...message, content: [{ type: 'text', text: header }, ...message.content] } as TextMessage
    : {
        ...message,
        content: content.map((part, i) => i === index ? { ...part, text: `${header}\n${content[index]!.text ?? ''}` } : part),
      } as TextMessage;
  // Mutating an assistant message's text invalidates provider-signed thinking/reasoning state.
  return next.role === 'assistant' ? stripAssistantProviderState(next) : next;
}

function mergeFacts(before: ParticipantFacts, after: ParticipantFacts, beforeTs: number, afterTs: number): ParticipantFacts {
  const muteTime = after.muteTime !== undefined
    ? after.muteTime
    : before.muteTime === undefined ? undefined : Math.max(0, before.muteTime - Math.round((afterTs - beforeTs) / 1000));
  const name = after.name ?? before.name;
  const role = after.role ?? before.role;
  const groupNickname = after.groupNickname ?? before.groupNickname;
  const groupTitle = after.groupTitle ?? before.groupTitle;
  return {
    ...after,
    ...(name !== undefined ? { name } : {}),
    ...(role !== undefined ? { role } : {}),
    ...(groupNickname !== undefined ? { groupNickname } : {}),
    ...(groupTitle !== undefined ? { groupTitle } : {}),
    ...(muteTime !== undefined ? { muteTime } : {}),
  };
}

/**
 * Renders participant headers for the visible window (oldest → newest). First sight of a `user_id`
 * gets the full header, unchanged facts the short one, and changed facts get a synthesized
 * `member_changed` event right before the message (unless the history already carries one).
 */
export function projectParticipantHeaders(messages: AgentMessage[], options?: HeaderFormatOptions): AgentMessage[] {
  const remembered = new Map<string, Remembered>();
  const pendingEvents = new Map<string, Set<string>>();
  const aliasing = indexMessageAliases(messages);
  /** Platform ids of the messages already rendered in this window (a quote only points backwards). */
  const seenIds = new Map<string, string>();
  const rememberParts = (parts: readonly (string | null)[] | undefined): void => {
    for (const partAlias of parts ?? []) {
      if (partAlias === null) continue;
      const platformId = aliasing.idOf(partAlias);
      if (platformId) seenIds.set(platformId, partAlias);
    }
  };
  let lastDate: string | undefined;
  let lastClockAt: number | undefined;
  let changed = false;
  const out: AgentMessage[] = [];
  for (const message of messages) {
    if (isEventMessage(message)) {
      const hit = EVENT_LINE.exec(message.name);
      if (hit) {
        const fields = pendingEvents.get(hit[1]!) ?? new Set<string>();
        fields.add(hit[2]!);
        pendingEvents.set(hit[1]!, fields);
      }
      out.push(message);
      continue;
    }
    if (message.role !== 'user' && message.role !== 'assistant') { out.push(message); continue; }
    const text = message as TextMessage;
    if (!Array.isArray(text.content)) { out.push(message); continue; }
    // A tool-call-only assistant turn has no text to carry a header; it neither introduces the bot nor changes its facts.
    if (text.role === 'assistant' && !text.content.some(block => block.type === 'text')) { out.push(message); continue; }
    const rawFacts = messageFacts(text);
    const alias = aliasing.aliases.get(message);
    const parts = aliasing.parts.get(message);
    const displayedParts = parts && parts.length > 1 ? parts.map(part => part ?? 'unknown') : undefined;
    if (!rawFacts) {
      // A receipt proves message identity even when Bot/user lookup did not return participant facts.
      if (text.role === 'assistant' && alias) {
        const header = formatHeader([['id', alias], ['parts', displayedParts]]);
        out.push(prefixFirstText(text, header));
        rememberParts(parts);
        changed = true;
      } else out.push(message);
      continue;
    }
    // The model only ever sees the alias; the platform id stays host-side (tools take either).
    const facts: ParticipantFacts = alias ? { ...rawFacts, messageId: alias } : (({ messageId: _legacy, ...rest }) => rest)(rawFacts);

    const current: Remembered = { facts, timestamp: text.timestamp };
    const previous = remembered.get(facts.userId);
    const bot = text.role === 'assistant';
    const instant = formatHeaderInstant(text.timestamp, options);
    const withDate = instant.date !== lastDate;
    lastDate = instant.date;
    const withClock = withDate || lastClockAt === undefined || text.timestamp - lastClockAt >= HEADER_TIME_INTERVAL_MS;
    if (withClock) lastClockAt = text.timestamp;
    const quote = text.role === 'user' ? text.quote : undefined;
    const replyTo = quote ? seenIds.get(quote.id) : undefined;
    const quoteLine = quote && !replyTo ? renderQuoteLine(quote, options) : undefined;
    if (previous) {
      const pending = pendingEvents.get(facts.userId);
      for (const field of FIELD_ORDER) {
        if (bot && field === 'mute_time') continue;
        if (!fieldChanged(field, previous, current) || pending?.has(field)) continue;
        const event: EventMessage = {
          role: 'event', kind: 'member_changed', timestamp: text.timestamp,
          name: `system changed ${facts.userId} ${field} to ${quoteEventValue(fieldValue(facts, field)!)}`,
        };
        out.push(event);
      }
    }
    pendingEvents.delete(facts.userId);
    remembered.set(facts.userId, {
      timestamp: text.timestamp,
      facts: previous ? mergeFacts(previous.facts, facts, previous.timestamp, text.timestamp) : facts,
    });
    const header = renderParticipantHeader(facts, text.timestamp, {
      ...options, full: !previous, date: withDate, time: withClock, bot, ...(replyTo ? { replyTo } : {}),
      ...(displayedParts ? { parts: displayedParts } : {}),
    });
    out.push(prefixFirstText(text, quoteLine ? `${header}\n${quoteLine}` : header));
    rememberParts(parts);
    changed = true;
  }
  return changed ? out : messages;
}

const PARTICIPANT_HEADER_KEYS = new Set([
  'id',
  'parts',
  'user_id',
  'name',
  'role',
  'origin',
  'group_nickname',
  'group_title',
  'mute_time',
  'reply_to',
  'date',
  'time',
]);

const LEAKED_HEADER_STREAM_HEADS = ['[id:', '[user_id:', '[quote ', '[parts:'];

function isLeakedParticipantHeaderTag(tag: string): boolean {
  if (!tag.startsWith('[') || !tag.endsWith(']')) return false;
  let body = tag.slice(1, -1).trim();
  if (!body) return false;
  let isQuote = false;
  if (/^quote\s+/u.test(body)) {
    isQuote = true;
    body = body.replace(/^quote\s+/u, '');
  }
  const hasTrailingSemicolon = body.endsWith(';');
  const trimmedBody = hasTrailingSemicolon ? body.slice(0, -1) : body;
  if (!trimmedBody) return false;
  let hasUserId = false;
  let hasId = false;
  let hasParts = false;
  let idValue = '';
  for (const rawEntry of trimmedBody.split(';')) {
    const entry = rawEntry.trim();
    if (!entry) return false;
    const colon = entry.indexOf(':');
    if (colon <= 0) return false;
    const key = entry.slice(0, colon).trim();
    const value = entry.slice(colon + 1).trim();
    if (!PARTICIPANT_HEADER_KEYS.has(key) || !value) return false;
    if (key === 'user_id') hasUserId = true;
    else if (key === 'id') {
      hasId = true;
      idValue = value;
    } else if (key === 'parts') {
      hasParts = true;
    }
  }
  if (hasUserId) return true;
  if (isQuote && hasId) return true;
  return hasId && (hasParts || (hasTrailingSemicolon && /^m\d+$/u.test(idValue)));
}

function updateFenceState(
  line: string,
  state: { char: '`' | '~' | null; len: number },
): boolean {
  const trimmed = line.trimStart();
  if (!state.char) {
    const open = /^(`{3,}|~{3,})/u.exec(trimmed);
    if (open) {
      state.char = open[1]![0] as '`' | '~';
      state.len = open[1]!.length;
      return true;
    }
    return false;
  }
  const close = new RegExp(`^${state.char}{${state.len},}[ \\t]*\\r?\\n?$`, 'u');
  if (close.test(trimmed)) {
    state.char = null;
    state.len = 0;
  }
  return true;
}

/**
 * Strips internal participant/quote header markup (`[id:...;user_id:...;]`, `[user_id:...;]`,
 * `[quote id:...;user_id:...;]`) echoed by the model at the start of a reply or standalone lines,
 * while preserving normal bracketed text and fenced code blocks.
 */
export function stripLeakedParticipantHeaders(text: string): string {
  if (!text.includes('[')) return text;
  const lines = text.split(/(?<=\n)/u);
  const fence: { char: '`' | '~' | null; len: number } = { char: null, len: 0 };
  const out: string[] = [];
  let changed = false;
  let droppedLeadingLine = false;
  let droppedLastLineWithoutEol = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (updateFenceState(line, fence)) {
      droppedLeadingLine = false;
      droppedLastLineWithoutEol = false;
      out.push(line);
      continue;
    }
    const eolMatch = /\r?\n$/u.exec(line);
    const eol = eolMatch ? eolMatch[0] : '';
    const body = eol ? line.slice(0, -eol.length) : line;

    let rest = body;
    let lineStripped = false;
    while (true) {
      const lead = /^[ \t]*(\[[^[\]\r\n]+\])/u.exec(rest);
      if (!lead || !isLeakedParticipantHeaderTag(lead[1]!)) break;
      rest = rest.slice(lead[0].length).replace(/^[ \t]+/u, '');
      lineStripped = true;
    }

    if (!lineStripped) {
      if (droppedLeadingLine && /^[ \t]*$/u.test(body)) {
        changed = true;
        continue;
      }
      droppedLeadingLine = false;
      droppedLastLineWithoutEol = false;
      out.push(line);
      continue;
    }

    changed = true;
    if (rest.length === 0) {
      if (out.length === 0) droppedLeadingLine = true;
      droppedLastLineWithoutEol = i === lines.length - 1 && eol === '';
      continue;
    }
    droppedLeadingLine = false;
    droppedLastLineWithoutEol = false;
    out.push(rest + eol);
  }

  if (!changed) return text;
  if (droppedLastLineWithoutEol && out.length > 0) {
    out[out.length - 1] = out[out.length - 1]!.replace(/\r?\n$/u, '');
  }
  return out.join('');
}

/**
 * Streaming variant of {@link stripLeakedParticipantHeaders}: also holds back an unfinished
 * leading bracket tag on the last line that could still become a leaked participant header.
 */
export function stripLeakedParticipantHeadersInStream(text: string, complete: boolean): string {
  const stripped = stripLeakedParticipantHeaders(text);
  if (complete || !stripped.includes('[')) return stripped;
  const lines = stripped.split(/(?<=\n)/u);
  const fence: { char: '`' | '~' | null; len: number } = { char: null, len: 0 };
  for (let i = 0; i < lines.length - 1; i++) {
    updateFenceState(lines[i]!, fence);
  }
  if (fence.char) return stripped;
  const lastLine = lines.at(-1) ?? '';
  const trimmedTail = lastLine.trimStart();
  if (!trimmedTail.startsWith('[') || trimmedTail.includes(']') || trimmedTail.length > 320) {
    return stripped;
  }
  const pending = LEAKED_HEADER_STREAM_HEADS.some(head => head.startsWith(trimmedTail) || trimmedTail.startsWith(head));
  return pending ? stripped.slice(0, stripped.length - lastLine.length) : stripped;
}
