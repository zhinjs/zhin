import Ajv, { type ErrorObject, type ValidateFunction } from 'ajv';
import {
  aiOutboundJsonSchema,
  buildAiOutboundJsonSchema,
  DEFAULT_AI_OUTBOUND_SEGMENT_TYPES,
  type AiOutboundSegmentProfile,
  type AiOutboundSegmentType,
} from '@zhin.js/core';
import { registerStructuredOutputPromptText, stripLeakedParticipantHeaders } from '@zhin.js/ai';
import type { Segment } from '@zhin.js/im-contract';
import type { AgentOutputElement } from './agent-output.js';

let ajvInstance: Ajv | undefined;
function getAjv(): Ajv {
  return (ajvInstance ??= new Ajv());
}
// Compiled, stateless contract validators keyed by segment set; no generation-owned data.
const MAX_CACHED_PROFILES = 64;
const validators = new Map<string, ValidateFunction<StructuredReply>>();

interface StructuredReply {
  messages: { segments: Segment[] }[];
  reaction?: string;
}

/** Segment of the internal message that carries a reaction; the reply port applies it, never sends it. */
export const REACTION_SEGMENT_TYPE = 'reaction';
const DEFAULT_PROFILE: AiOutboundSegmentProfile = { types: DEFAULT_AI_OUTBOUND_SEGMENT_TYPES };
const schemas = new Map<string, Record<string, unknown>>();

export interface StructuredReplySchemaOptions {
  /** Strip verbose schema metadata descriptions to trim token overhead while keeping exact structural validation. */
  readonly compact?: boolean;
  /** When false, omit interactive `keyboard` button branches from the schema. */
  readonly interactiveSupported?: boolean;
}

function key(profile: AiOutboundSegmentProfile, compact = false): string {
  return JSON.stringify([[...profile.types].sort(), profile.extensions ?? {}, profile.reaction?.values.map(item => item.value) ?? [], compact]);
}

function withoutKeyboard(profile: AiOutboundSegmentProfile = DEFAULT_PROFILE): AiOutboundSegmentProfile {
  if (!profile.types.includes('keyboard')) return profile;
  const filtered = profile.types.filter(type => type !== 'keyboard');
  const types = filtered.length > 0 ? filtered : (['text'] as const);
  if (!profile.extensions || !('keyboard' in profile.extensions)) {
    return { ...profile, types };
  }
  const { keyboard: _dropped, ...extensions } = profile.extensions;
  return {
    ...profile,
    types,
    ...(Object.keys(extensions).length > 0 ? { extensions } : {}),
  };
}

/** Whether the resolved turn capabilities indicate native interactive button/keyboard support. */
export function isInteractiveKeyboardSupported(
  platformCapabilities?: Readonly<{ get?(path: string): unknown; has?(path: string): boolean }>,
): boolean {
  const segments = platformCapabilities?.get?.('messaging.segments') as { interactive?: unknown } | undefined;
  return !(segments && segments.interactive !== 'native');
}

/** Prunes unsupported segment types (e.g. `keyboard` on text-only platforms) from a reply segment profile. */
export function pruneReplySegmentsProfile(
  profile: AiOutboundSegmentProfile = DEFAULT_PROFILE,
  platformCapabilities?: Readonly<{ get?(path: string): unknown; has?(path: string): boolean }>,
  interactiveOverride?: boolean,
): AiOutboundSegmentProfile {
  const interactive = interactiveOverride ?? isInteractiveKeyboardSupported(platformCapabilities);
  return interactive ? profile : withoutKeyboard(profile);
}

function stripSchemaDescriptions(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(stripSchemaDescriptions);
  if (!node || typeof node !== 'object') return node;
  const record = node as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [propKey, value] of Object.entries(record)) {
    if (propKey === 'description' && typeof value === 'string') continue;
    if (propKey === 'properties' && value && typeof value === 'object' && !Array.isArray(value)) {
      out.properties = Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([name, child]) => [name, stripSchemaDescriptions(child)]),
      );
      continue;
    }
    out[propKey] = stripSchemaDescriptions(value);
  }
  return out;
}

function isKeyboardBranch(branch: unknown): boolean {
  if (!branch || typeof branch !== 'object') return false;
  const props = (branch as { properties?: Record<string, { const?: unknown }> }).properties;
  return props?.type?.const === 'keyboard';
}

/**
 * Compacts an outbound JSON Schema by removing redundant schema `description` prose
 * (preserving property names like `share.data.properties.description`) and optionally
 * pruning the `keyboard` branch when interactive buttons are unsupported.
 */
export function compactOutboundJsonSchema(
  schema: Record<string, unknown>,
  options: { readonly interactiveSupported?: boolean; readonly omitDescriptions?: boolean } = {},
): Record<string, unknown> {
  const pruned = options.interactiveSupported === false
    ? pruneKeyboardFromSchema(schema)
    : schema;
  return options.omitDescriptions === false
    ? structuredClone(pruned)
    : stripSchemaDescriptions(pruned) as Record<string, unknown>;
}

function pruneKeyboardFromSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const next = structuredClone(schema) as Record<string, unknown>;
  const properties = next.properties as Record<string, unknown> | undefined;
  const messages = properties?.messages as Record<string, unknown> | undefined;
  const msgItems = messages?.items as Record<string, unknown> | undefined;
  const msgProps = msgItems?.properties as Record<string, unknown> | undefined;
  const segments = msgProps?.segments as Record<string, unknown> | undefined;
  const segItems = segments?.items as Record<string, unknown> | undefined;
  if (Array.isArray(segItems?.anyOf) && segItems.anyOf.length > 0) {
    const filtered = segItems.anyOf.filter(branch => !isKeyboardBranch(branch));
    if (filtered.length > 0) {
      segItems.anyOf = filtered;
    } else {
      segItems.anyOf = [
        {
          type: 'object',
          properties: {
            type: { const: 'text' },
            data: {
              type: 'object',
              properties: { text: { type: 'string' } },
              required: ['text'],
              additionalProperties: false,
            },
          },
          required: ['type', 'data'],
          additionalProperties: false,
        },
      ];
    }
  }
  return next;
}

/** Provider-facing schema for exactly this endpoint profile (cached, stable identity). */
export function structuredReplySchema(
  profile: AiOutboundSegmentProfile = DEFAULT_PROFILE,
  options: StructuredReplySchemaOptions = {},
): Record<string, unknown> {
  const effectiveProfile = options.interactiveSupported === false ? withoutKeyboard(profile) : profile;
  const compact = options.compact === true;
  const id = key(effectiveProfile, compact);
  let schema = schemas.get(id);
  if (schema) {
    schemas.delete(id);
    schemas.set(id, schema);
    return schema;
  }
  const base = key(effectiveProfile) === key(DEFAULT_PROFILE)
    ? aiOutboundJsonSchema
    : buildAiOutboundJsonSchema(effectiveProfile.types, effectiveProfile.extensions, effectiveProfile.reaction);
  schema = compact
    ? compactOutboundJsonSchema(base, {
        interactiveSupported: options.interactiveSupported,
        omitDescriptions: true,
      })
    : base;
  schemas.set(id, schema);
  if (schemas.size > MAX_CACHED_PROFILES) {
    const oldest = schemas.keys().next().value;
    if (oldest !== undefined) schemas.delete(oldest);
  }
  // Prompt-mode providers show this instead of the JSON text (ADR 0042 §6); native providers get the schema.
  registerStructuredOutputPromptText(schema, compactStructuredReplyPrompt(schema, effectiveProfile));
  return schema;
}

type SchemaNode = Record<string, unknown>;

/** Schema node -> terse shape text: `{text:str}`, `"url"|"path"`, `[{label:str}]`. */
function shape(node: SchemaNode): string {
  if ('const' in node) return JSON.stringify(node.const);
  if (Array.isArray(node.enum)) return node.enum.map(value => JSON.stringify(value)).join('|');
  if (Array.isArray(node.anyOf)) return (node.anyOf as SchemaNode[]).map(shape).join('|');
  switch (node.type) {
    case 'string': return 'str';
    case 'number': case 'integer': return 'num';
    case 'boolean': return 'bool';
    case 'array': return `[${shape((node.items ?? {}) as SchemaNode)}]`;
    case 'object': {
      const properties = (node.properties ?? {}) as Record<string, SchemaNode>;
      return `{${Object.entries(properties).map(([name, child]) => `${name}:${shape(child)}`).join(',')}}`;
    }
    default: return 'any';
  }
}

/**
 * Prompt-mode form of the reply schema: one example plus one shape line per segment type, derived
 * from the schema itself so it cannot drift. `decodeStructuredReply` still validates with the schema.
 */
export function compactStructuredReplyPrompt(schema: SchemaNode, profile: AiOutboundSegmentProfile = DEFAULT_PROFILE): string {
  const root = (schema.properties as Record<string, SchemaNode>);
  const branches = ((((root.messages!.items as SchemaNode).properties as Record<string, SchemaNode>).segments!.items as SchemaNode).anyOf ?? []) as SchemaNode[];
  const lines = branches.map(branch => {
    const properties = branch.properties as Record<string, SchemaNode>;
    const types = 'const' in properties.type! ? [properties.type!.const] : (properties.type!.enum as string[]);
    return `- ${types.join('|')}: data=${shape(properties.data!)}`;
  });
  const hasExtraFields = Object.values(profile.extensions ?? {}).some(extension => extension?.fields?.length);
  return [
    'Respond with only a JSON object, no prose and no Markdown fence. Example:',
    `{"messages":[{"segments":[{"type":"text","data":{"text":"好的"}}]}]${root.reaction ? ',"reaction":""' : ''}}`,
    'Each segment is {"type":T,"data":D}; D per type (every listed key required, no others):',
    ...lines,
    ...(hasExtraFields ? ['Extra string fields: write "" when unknown.'] : []),
    ...(root.reaction ? [`"reaction": ${shape(root.reaction)}`] : []),
  ].join('\n');
}

const SEGMENT_GUIDE: readonly (readonly [readonly AiOutboundSegmentType[], string])[] = [
  [['text'], 'plain text.'],
  [['mention'], 'target = real platform user ID string ("123") from context or lookup (Sender id for sender; never endpoint ID, role or guess; plain @name skips notify; ask for clarification if unclear). Mention only to call someone in.'],
  [['markdown'], 'formatted text; degrades to text if unsupported.'],
  [['image', 'audio', 'video', 'file'], 'media.kind: url, path, or base64; only use provided/produced media as segments, never Markdown image syntax.'],
  [['keyboard'], '<=5 buttons/row (tap sends payload as user message); concrete next steps after text.'],
  [['share'], 'link card (url, title).'],
  [['dice'], 'random dice.'],
  [['rps'], 'random rock-paper-scissors.'],
];

/** The final-reply contract for this endpoint; lists only the segment types it can deliver. */
export function structuredReplyInstruction(profile: AiOutboundSegmentProfile = DEFAULT_PROFILE): string {
  const { types } = profile;
  const hints = types.flatMap(type => {
    const hint = profile.extensions?.[type]?.hint;
    return hint ? [`- ${type} on this platform: ${hint}`] : [];
  });
  return [
    'Reply matches the supplied schema; each messages item is one chat message (usually 1, preserve message and segment order).',
    `Segment types available on this platform: ${types.join(', ')}.`,
    ...SEGMENT_GUIDE.flatMap(([covers, line]) => {
      const offered = covers.filter(type => types.includes(type));
      return offered.length ? [`- ${offered.join(' / ')}: ${line}`] : [];
    }),
    ...hints,
    'Never invent IDs/refs. Final reply only (tool calls use tool schemas). Use {"messages":[]} only when no reply is needed.',
    ...(profile.reaction ? reactionInstruction(profile.reaction.values) : []),
  ].join('\n');
}

function reactionInstruction(values: readonly { readonly value: string; readonly label: string }[]): string[] {
  return [
    `"reaction": ${values.map(item => `${item.value} ${item.label}`).join(', ')}. Most replies have none (""); react only occasionally, when better than words (e.g. {"messages":[],"reaction":"<value>"}).`,
  ];
}

export const STRUCTURED_REPLY_INSTRUCTION = structuredReplyInstruction();

/**
 * Tool-call markup a model wrote as text because the provider did not parse it (DeepSeek DSML,
 * XML-style function calls). It is never a chat message, whatever else the reply contains.
 */
export const TOOL_CALL_MARKUP = /<[｜|]{1,2}\s*DSML|<\/?(?:invoke|tool_call|tool_calls|function_calls?|antml:[a-z_]+)\b/iu;

/** Reject the whole response on mismatch: never deliver raw JSON or partial segments. */
export function decodeStructuredReply(
  raw: string,
  profile: AiOutboundSegmentProfile = DEFAULT_PROFILE,
): AgentOutputElement[] {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new Error('Agent final reply is not valid JSON'); }
  // Replies persisted before multi-message replies are a single {segments} message; models may echo it.
  if (value && typeof value === 'object' && !Array.isArray(value) && 'segments' in value && !('messages' in value)) {
    value = { messages: [value] };
  }
  // "reaction" is required only to satisfy strict schemas; a reply without it simply has none.
  if (profile.reaction && value && typeof value === 'object' && !Array.isArray(value) && !('reaction' in value)) {
    value = { ...value, reaction: '' };
  }
  // Where reactions are not offered, a reaction the model wrote anyway is dropped, not a format error.
  if (!profile.reaction && value && typeof value === 'object' && !Array.isArray(value) && 'reaction' in value) {
    const { reaction: _ignored, ...rest } = value as Record<string, unknown>;
    value = rest;
  }
  const id = key(profile);
  let validateReply = validators.get(id);
  if (!validateReply) {
    validateReply = getAjv().compile<StructuredReply>(structuredReplySchema(profile));
    validators.set(id, validateReply);
    if (validators.size > MAX_CACHED_PROFILES) {
      const oldest = validators.keys().next().value;
      if (oldest !== undefined) validators.delete(oldest);
    }
  }
  // Models often write IDs (mention targets, reply ids) as JSON numbers; a number where the schema
  // wants a string is the same ID, not a format error worth a correction call.
  if (!validateReply(value)) stringifyNumbersWhereStringsExpected(value, validateReply.errors ?? []);
  if (!validateReply(value)) {
    const errors = validateReply.errors ?? [];
    const fields = errors.filter(error => error.keyword === 'type' && error.instancePath.includes('/data/'));
    const detail = (fields.length ? fields : errors).slice(0, 8)
      .map(error => `${error.instancePath || '/'} ${error.message}`).join('; ');
    throw new Error(`Agent final reply does not match the message schema: ${detail}`);
  }
  for (const message of value.messages) {
    for (const segment of message.segments) {
      const data = segment.data as Record<string, unknown>;
      if ([data.text, data.content].some(field => typeof field === 'string' && TOOL_CALL_MARKUP.test(field))) {
        throw new Error('Agent final reply contains tool-call markup');
      }
    }
  }
  const messages: AgentOutputElement[] = value.messages.filter(message => message.segments.length > 0)
    .map(message => ({ type: 'message', segments: message.segments.map(segment => sanitizeReplySegment(withoutEmptyModelFields(segment, profile))) }));
  // React first, then talk, like a person tapping a reaction before typing.
  return value.reaction
    ? [{ type: 'message', segments: [{ type: REACTION_SEGMENT_TYPE, data: { emoji: value.reaction } } as Segment] }, ...messages]
    : messages;
}

function stringifyNumbersWhereStringsExpected(value: unknown, errors: readonly ErrorObject[]): void {
  for (const error of errors) {
    if (error.keyword !== 'type' || (error.params as { type?: unknown }).type !== 'string') continue;
    const path = error.instancePath.split('/').slice(1).map(part => part.replaceAll('~1', '/').replaceAll('~0', '~'));
    const field = path.pop();
    let parent: unknown = value;
    for (const part of path) parent = (parent as Record<string, unknown> | undefined)?.[part];
    if (field === undefined || !parent || typeof parent !== 'object') continue;
    const current = (parent as Record<string, unknown>)[field];
    if (typeof current === 'number' && Number.isSafeInteger(current)) (parent as Record<string, unknown>)[field] = String(current);
  }
}

/** Declared extension fields are required in the schema; "" means the model had no value. */
function withoutEmptyModelFields(segment: Segment, profile: AiOutboundSegmentProfile): Segment {
  const fields = profile.extensions?.[segment.type as AiOutboundSegmentType]?.fields;
  const data = segment.data as Record<string, unknown>;
  if (!fields?.some(field => data[field] === '')) return segment;
  return { ...segment, data: Object.fromEntries(Object.entries(data)
    .filter(([field, value]) => !(fields.includes(field) && value === ''))) } as Segment;
}

/** Strip leaked internal participant headers from outbound text / markdown segments. */
function sanitizeReplySegment(segment: Segment): Segment {
  if (segment.type !== 'text' && segment.type !== 'markdown') return segment;
  const field = segment.type === 'text' ? 'text' : 'content';
  const data = segment.data as Record<string, unknown>;
  const raw = data[field];
  if (typeof raw !== 'string') return segment;
  const cleaned = stripLeakedParticipantHeaders(raw);
  if (cleaned === raw) return segment;
  return { ...segment, data: { ...data, [field]: cleaned } } as Segment;
}
