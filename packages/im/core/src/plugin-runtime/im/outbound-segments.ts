import type {
  CapabilityId,
  HtmlRendererHost,
  RuntimeSnapshot,
} from '@zhin.js/kernel';
import { activeCapabilityKinds, adapterFeatureId, isAdapterIndex, resolveStaticCapabilities, type AdapterCapabilityProfile, type EndpointInteractiveLimits } from '@zhin.js/adapter';
import type { ConversationKind, ConversationRef } from '@zhin.js/im-contract';
import { htmlToFallbackText } from '../../built/html-to-text.js';
import { flattenOutboundArray } from '../../built/outbound-content-arrays.js';
import { toCanonicalSegments } from '../../built/generic-segment-mapper.js';
import {
  effectiveKeyboardFallbackMap,
  disabledButtonText,
  renderKeyboardAsText,
} from '../../built/interactive-segments/resolve.js';
import {
  DEFAULT_INTERACTIVE_POLICY,
  isKeyboardSegment,
  type InteractivePolicy,
  type KeyboardSegmentData,
} from '../../built/interactive-segments/types.js';
import {
  AI_OUTBOUND_SEGMENT_TYPES,
  DEFAULT_AI_OUTBOUND_SEGMENT_TYPES,
  isMediaRef,
  type AiOutboundSegmentProfile,
  type AiOutboundSegmentType,
  type AiReactionProfile,
  type AiSegmentExtension,
  type Segment,
} from '../../built/segment-contract/index.js';
import { markdownToPlainText } from '../../built/rich-segments/markdown-to-text.js';
import type { OutboundFallbackReason } from './message-events.js';

/**
 * Outbound payload normalization for the Plugin Runtime IM pipeline.
 *
 * `raw()` payloads reach adapters as-is; adapters only understand wire
 * segments (`{ type, data }` arrays). A single segment object (non-array)
 * would otherwise fall through to `String(payload)` → '[object Object]'.
 *
 * Segment payloads are normalized to the canonical Segment SSOT
 * (`built/segment-contract`，复用 `toCanonicalSegments`：at→mention、
 * 旧 wire 字段 `{url,file,base64}`→MediaRef)。`html` segments additionally
 * need a Host renderer: image when `@zhin.js/html-renderer` is installed,
 * plain-text fallback otherwise. 渲染产出的 base64 图片按端点声明的媒体
 * 能力（`resolveOutboundMediaPolicy`）协商降级。
 */

export interface OutboundSegment {
  readonly type: string;
  readonly data?: Record<string, unknown>;
}

/**
 * 出站媒体能力策略（html→image 渲染产物与 base64/path 媒体段的投递方式）：
 * - `base64`：平台接受 base64 直发；
 * - `url-or-text`：平台仅接受 URL 媒体；本层无上传通道，base64/path → 文本降级；
 * - `passthrough`：adapter 自行物化媒体，本层不动。
 */
export type OutboundMediaPolicy = 'base64' | 'url-or-text' | 'passthrough';

/**
 * adapter definition 的 segments policy 声明（必选能力面）。
 * `outboundMedia` 为端点可消费的媒体来源形式数组
 * （'url' | 'path' | 'base64' | 'upload'），映射到投递策略：
 * base64 可直发；无 base64 但端点可自行物化（upload/path）→ passthrough；
 * 仅 url → 非 URL 媒体文本降级。未声明的 adapter 按 ['url'] 兜底。
 */
export interface OutboundSegmentsPolicy {
  readonly outboundMedia: readonly ('url' | 'path' | 'base64' | 'upload')[];
  readonly interactive?: InteractivePolicy;
  readonly interactiveLimits?: { readonly maxButtons?: number };
  readonly markdown?: 'native' | 'text';
  readonly html?: 'direct' | 'image' | 'text';
}

export interface NormalizeOutboundOptions {
  readonly signal?: AbortSignal;
  /** 缺省 `url-or-text`（未声明 adapter 的保守兜底：仅 URL 媒体可达）。 */
  readonly mediaPolicy?: OutboundMediaPolicy;
  readonly htmlPolicy?: 'direct' | 'image' | 'text';
  readonly onHtmlFallback?: (reason: 'renderer_unavailable' | 'renderer_failed' | 'media_unsupported') => void;
  readonly onFallback?: (reason: OutboundFallbackReason) => void;
}

/** HTML transport is an adapter capability, independent of its package name. */
export function resolveOutboundHtmlPolicy(
  adapter: CapabilityId,
  snapshot: RuntimeSnapshot,
  conversation?: OutboundConversationScope,
): 'direct' | 'image' | 'text' {
  const policy = (resolveDeclaredSegments(adapter, snapshot, conversation) as Partial<OutboundSegmentsPolicy> | undefined)?.html;
  return policy === 'direct' || policy === 'text' ? policy : 'image';
}

/**
 * The conversation an outbound decision is made for. Only `kind` and `threadId` matter: they select
 * the profile sections (`private | group | channel`, then `thread`) merged over `default` (ADR 0044 §2).
 */
export type OutboundConversationScope = Pick<ConversationRef, 'kind' | 'threadId'>;

const declaredSegmentsCache = new WeakMap<object, Map<string, Readonly<Record<string, unknown>> | null>>();

/**
 * ADR 0064 F1: the segment policy that applies to one conversation. A kind section that declares
 * `messaging.segments` replaces the inherited declaration as a whole (`segments` is a fixed node of the
 * profile); without a conversation, or without a kind-specific declaration, the `default` declaration
 * (`definition.segments`, the alias of `profile.default.messaging.segments`) applies.
 * Multi-endpoint record ids (`slot~entry`) fall back to the slot's declaration.
 */
function resolveDeclaredSegments(
  adapter: CapabilityId,
  snapshot: RuntimeSnapshot,
  conversation?: OutboundConversationScope,
): Readonly<Record<string, unknown>> | undefined {
  const slot = snapshot.capabilities.get(adapter) ?? snapshot.capabilities.get(baseSlotCapabilityId(adapter));
  const definition = slot?.definition;
  if (!definition || typeof definition !== 'object') return undefined;
  const base = asRecord((definition as { segments?: unknown }).segments);
  const profile = (definition as { profile?: unknown }).profile;
  if (!conversation || !profile || typeof profile !== 'object') return base;
  const kinds = activeCapabilityKinds(conversation);
  const key = kinds.join('\u0000');
  let byKinds = declaredSegmentsCache.get(definition);
  if (!byKinds) declaredSegmentsCache.set(definition, byKinds = new Map());
  if (!byKinds.has(key)) {
    let scoped: Readonly<Record<string, unknown>> | undefined;
    try {
      scoped = asRecord(resolveStaticCapabilities(profile as AdapterCapabilityProfile, kinds).messaging?.segments);
    } catch {
      scoped = undefined;
    }
    byKinds.set(key, scoped ?? null);
  }
  return byKinds.get(key) ?? base;
}

function asRecord(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Readonly<Record<string, unknown>> : undefined;
}

const DEFAULT_CARD_WIDTH = 540;
const DEFAULT_CARD_FILENAME = 'card.png';
const DEFAULT_MEDIA_POLICY: OutboundMediaPolicy = 'url-or-text';

/**
 * 解析端点的出站媒体策略：读 adapter definition 声明的 `segments.outboundMedia`
 * （多 endpoint 展开的 `slot~entry` id 回退到 slot id 查声明）；
 * 未声明回退 `url-or-text`（仅 URL 媒体可达，其余文本降级）。
 */
export function resolveOutboundMediaPolicy(
  adapter: CapabilityId,
  snapshot: RuntimeSnapshot,
  conversation?: OutboundConversationScope,
): OutboundMediaPolicy {
  return readDeclaredMediaPolicy(resolveDeclaredSegments(adapter, snapshot, conversation)) ?? DEFAULT_MEDIA_POLICY;
}

function readDeclaredMediaPolicy(segments: Readonly<Record<string, unknown>> | undefined): OutboundMediaPolicy | undefined {
  if (!segments) return undefined;
  const declared = segments.outboundMedia;
  if (!Array.isArray(declared)) return undefined;
  if (declared.includes('base64')) return 'base64';
  if (declared.includes('upload') || declared.includes('path')) return 'passthrough';
  if (declared.includes('url')) return 'url-or-text';
  return undefined;
}

export function isOutboundSegment(value: unknown): value is OutboundSegment {
  return typeof value === 'object'
    && value !== null
    && !Array.isArray(value)
    && typeof (value as { type?: unknown }).type === 'string';
}

/**
 * Native-button limits the concrete Endpoint reports for this conversation (its own configuration and
 * state), on top of the Adapter's static declaration. Needs the whole conversation reference.
 */
export function resolveEndpointInteractiveLimits(
  adapter: CapabilityId,
  snapshot: RuntimeSnapshot,
  conversation?: OutboundConversationScope,
): EndpointInteractiveLimits | undefined {
  if (!conversation || !('id' in conversation) || !('endpoint' in conversation)) return undefined;
  const index = snapshot.projections?.get(adapterFeatureId);
  return isAdapterIndex(index) ? index.interactiveLimits?.(adapter, conversation as ConversationRef) : undefined;
}

/**
 * 解析端点的出站 interactive 策略：优先读 adapter definition 上声明的
 * `segments.interactive`（ADR 0044：原生按钮由 adapter 自己声明，core 不认平台名），否则回退 'text'。
 */
export function resolveOutboundInteractivePolicy(
  adapter: CapabilityId,
  snapshot: RuntimeSnapshot,
  conversation?: OutboundConversationScope,
): InteractivePolicy {
  if (resolveEndpointInteractiveLimits(adapter, snapshot, conversation)?.native === false) return 'text';
  const declared = readDeclaredInteractivePolicy(resolveDeclaredSegments(adapter, snapshot, conversation));
  if (declared) return declared;
  return DEFAULT_INTERACTIVE_POLICY;
}

/** Read declared support from this operation's snapshot without requiring live admission. */
export function resolveOutboundSupportedSegments(
  adapter: CapabilityId,
  snapshot: RuntimeSnapshot,
  conversation?: OutboundConversationScope,
): readonly string[] | undefined {
  const supported = resolveDeclaredSegments(adapter, snapshot, conversation)?.supported;
  return Array.isArray(supported) && supported.every(type => typeof type === 'string') ? supported as readonly string[] : undefined;
}

/**
 * Whether the endpoint sends a segment type as is for this conversation: listed by `segments.supported`
 * (when declared) and not listed by `segments.unsupported`. Text always passes.
 */
export function resolveOutboundSegmentSendable(
  adapter: CapabilityId,
  snapshot: RuntimeSnapshot,
  conversation?: OutboundConversationScope,
): (type: string) => boolean {
  const declared = resolveDeclaredSegments(adapter, snapshot, conversation);
  const supported = Array.isArray(declared?.supported) ? declared.supported as readonly unknown[] : undefined;
  const unsupported = Array.isArray(declared?.unsupported) ? declared.unsupported as readonly unknown[] : [];
  return type => type === 'text' || ((!supported || supported.includes(type)) && !unsupported.includes(type));
}

/**
 * ADR 0038 §5: the adapter declares `liveDanmaku`, so its inbound messages are
 * live-stream danmaku the Agent answers one window at a time.
 */
export function adapterDeclaresLiveDanmaku(adapter: CapabilityId, snapshot: RuntimeSnapshot): boolean {
  const slot = snapshot.capabilities.get(adapter) ?? snapshot.capabilities.get(baseSlotCapabilityId(adapter));
  const capabilities = (slot?.definition as { capabilities?: unknown } | undefined)?.capabilities;
  return Array.isArray(capabilities) && capabilities.includes('liveDanmaku');
}

/**
 * ADR 0067 D8: the adapter declares `messaging.inboundTextAuthoredBySender` for this conversation
 * kind — its inbound text segments are always the sender's own words (forwards, quotes and cards
 * arrive as non-text segments, a `replyTo` or the `forwarded` marker). Undeclared, unknown or an
 * invalid profile: `false` (fail closed).
 */
export function adapterDeclaresInboundTextAuthoredBySender(
  adapter: CapabilityId,
  snapshot: RuntimeSnapshot,
  conversation: OutboundConversationScope,
): boolean {
  const slot = snapshot.capabilities.get(adapter) ?? snapshot.capabilities.get(baseSlotCapabilityId(adapter));
  const profile = (slot?.definition as { profile?: unknown } | undefined)?.profile;
  if (!profile || typeof profile !== 'object') return false;
  try {
    return resolveStaticCapabilities(profile as AdapterCapabilityProfile, activeCapabilityKinds(conversation))
      .messaging?.inboundTextAuthoredBySender === true;
  } catch {
    return false;
  }
}

/**
 * What a model may author for this endpoint: every segment type the outbound
 * projection would deliver rather than reject (markdown and keyboards outside the
 * declared list still qualify when the endpoint degrades them to text), plus the
 * adapter's `segments.model` extensions for those types.
 */
export function resolveAiOutboundSegments(
  adapter: CapabilityId,
  snapshot: RuntimeSnapshot,
  /**
   * The reply target scene (a kind, or the conversation itself so a thread section applies too);
   * callers must additionally omit reactions without an eligible source message.
   */
  conversation?: ConversationKind | OutboundConversationScope,
): AiOutboundSegmentProfile {
  const scope: OutboundConversationScope | undefined = typeof conversation === 'string' ? { kind: conversation } : conversation;
  const conversationKind = scope?.kind;
  const supported = resolveOutboundSupportedSegments(adapter, snapshot, scope);
  const degradesToText = (type: AiOutboundSegmentType) =>
    (type === 'markdown' && resolveOutboundMarkdownPolicy(adapter, snapshot, scope) !== 'native')
    || (type === 'keyboard' && resolveOutboundInteractivePolicy(adapter, snapshot, scope) !== 'native');
  // Types the endpoint only takes in a degraded form (`segments.unsupported`) are left out: the model
  // writes them as text itself instead of authoring a card the reader never sees as one.
  const sendable = resolveOutboundSegmentSendable(adapter, snapshot, scope);
  const deliverableTypes = supported
    ? AI_OUTBOUND_SEGMENT_TYPES.filter(type => type === 'text' || degradesToText(type) || supported.includes(type))
    : DEFAULT_AI_OUTBOUND_SEGMENT_TYPES.filter(type => degradesToText(type) || sendable(type));
  const segments = resolveDeclaredSegments(adapter, snapshot, scope) as {
    model?: Record<string, AiSegmentExtension & { scopes?: readonly string[] }>;
    reaction?: AiReactionProfile & { scopes?: readonly string[] };
  } | undefined;
  const declared = segments?.model;
  const inScene = (type: AiOutboundSegmentType) => {
    const scopes = declared?.[type]?.scopes;
    return !scopes || (conversationKind !== undefined && scopes.includes(conversationKind));
  };
  // Plain text remains the universal fallback even when its extra hints are scene-specific.
  const types = deliverableTypes.filter(type => type === 'text' || inScene(type));
  const extensions = declared
    ? Object.fromEntries(types.flatMap(type => {
      const extension = declared[type];
      if (!inScene(type) || !extension || (!extension.fields && !extension.hint)) return [];
      return [[type, {
        ...(extension.fields ? { fields: extension.fields } : {}),
        ...(extension.hint ? { hint: extension.hint } : {}),
      }]];
    }))
    : {};
  const reactionDeclared = segments?.reaction;
  const reaction = reactionDeclared && conversationKind
    && (!reactionDeclared.scopes || reactionDeclared.scopes.includes(conversationKind))
    ? { values: reactionDeclared.values }
    : undefined;
  return {
    types,
    ...(Object.keys(extensions).length ? { extensions } : {}),
    ...(reaction ? { reaction } : {}),
  };
}

/** Preserve semantic Markdown only when the endpoint explicitly declares native consumption. */
export function resolveOutboundMarkdownPolicy(
  adapter: CapabilityId,
  snapshot: RuntimeSnapshot,
  conversation?: OutboundConversationScope,
): 'native' | 'text' {
  return resolveDeclaredSegments(adapter, snapshot, conversation)?.markdown === 'native' ? 'native' : 'text';
}

export function applyOutboundMarkdownPolicy(
  payload: unknown,
  policy: 'native' | 'text',
): unknown {
  if (policy === 'native') return payload;
  const convert = (item: unknown): unknown => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    const segment = item as { type?: unknown; data?: Record<string, unknown> };
    if (segment.type !== 'markdown') return item;
    const content = String(segment.data?.content ?? segment.data?.text ?? '');
    return { type: 'text', data: { text: markdownToPlainText(content) } };
  };
  return Array.isArray(payload) ? payload.map(convert) : convert(payload);
}

function readDeclaredInteractivePolicy(segments: Readonly<Record<string, unknown>> | undefined): InteractivePolicy | undefined {
  if (!segments) return undefined;
  const declared = segments.interactive;
  return declared === 'native' || declared === 'text' ? declared : undefined;
}

/**
 * Native button limit an adapter declares (`segments.interactiveLimits.maxButtons`, ADR 0044
 * profile; #1250 select-over-10-options-no-buttons). `undefined` = no declared limit.
 */
export function resolveOutboundMaxButtons(
  adapter: CapabilityId,
  snapshot: RuntimeSnapshot,
  conversation?: OutboundConversationScope,
): number | undefined {
  // ADR 0064 F1: read through the same per-conversation declaration as the interactive policy, so
  // a kind section that declares its own `segments` (QQ channels) supplies its own limit.
  const segments = resolveDeclaredSegments(adapter, snapshot, conversation) as Partial<OutboundSegmentsPolicy> | undefined;
  const limits = [segments?.interactiveLimits?.maxButtons,
    resolveEndpointInteractiveLimits(adapter, snapshot, conversation)?.maxButtons]
    .filter((max): max is number => typeof max === 'number' && Number.isInteger(max) && max >= 1);
  return limits.length > 0 ? Math.min(...limits) : undefined;
}

/**
 * Keyboards with more buttons than a native endpoint takes: the first `maxButtons` stay buttons
 * and the rest are listed as numbered text right before the keyboard, so every option stays
 * reachable by number or name. The whole keyboard's numbers are remembered like a text keyboard's,
 * so the listed overflow numbers continue the buttons' own numbering.
 */
export function applyOutboundButtonLimit(
  payload: unknown,
  maxButtons: number | undefined,
  remember?: (map: Record<string, string>) => Record<string, string> | void,
  options: { readonly disabledButtons?: boolean } = {},
): unknown {
  const disabledAsText = options.disabledButtons === false;
  if ((maxButtons === undefined && !disabledAsText) || !Array.isArray(payload)) return payload;
  // The limit counts the whole message: a menu may send one keyboard per button.
  let left = maxButtons ?? Number.POSITIVE_INFINITY;
  return payload.flatMap((item) => {
    if (!isKeyboardSegment(item)) return [item];
    const data = item.data as KeyboardSegmentData;
    const flat = data.rows.flat();
    const candidates = disabledAsText ? flat.filter(button => !button.disabled) : flat;
    const kept = new Set(candidates.slice(0, left));
    left -= kept.size;
    if (kept.size === flat.length) return [item];
    const rows = data.rows.map(row => row.filter(button => kept.has(button))).filter(row => row.length > 0);
    const keptPayloads = new Set([...kept].map(button => button.payload));
    // Remember the whole keyboard, not just the overflow: the runtime renumbers digit labels from
    // the conversation's next free number, so registering only options 11–12 would publish them
    // as 「1」「2」 and a reply 「1」 would pick option 11 instead of the first button (#1250).
    const full = effectiveKeyboardFallbackMap(data);
    const overflows = Object.values(full).some(value => !keptPayloads.has(value));
    const remembered = overflows ? remember?.(full) : undefined;
    const map = remembered && typeof remembered === 'object' && !Array.isArray(remembered) ? remembered : full;
    const options = Object.entries(map).filter(([, value]) => !keptPayloads.has(value))
      .sort(([a], [b]) => Number(a) - Number(b)).map(([key, value]) =>
        `${key}. ${flat.find(button => !button.disabled && button.payload === value)?.label ?? '·'}`);
    const lines = [
      ...(options.length > 0 ? [MORE_OPTIONS_HINT, ...options] : []),
      ...(disabledAsText ? flat.filter(button => button.disabled).map(disabledButtonText) : []),
    ];
    return [
      ...(lines.length > 0 ? [{ type: 'text', data: { text: lines.join('\n') } }] : []),
      ...(kept.size > 0 ? [{ ...item, data: { ...data, rows } }] : []),
    ];
  });
}

const MORE_OPTIONS_HINT = '更多选项（回复序号或名称）：';

/**
 * keyboard 段降级：'text' 端点把 keyboard 渲染为编号文本，并把有效
 * fallback 映射交给调用方所属的 runtime；'native' 端点透传 keyboard。
 */
export function applyOutboundInteractivePolicy(
  payload: unknown,
  policy: InteractivePolicy,
  remember?: (map: Record<string, string>) => Record<string, string> | void,
): unknown {
  if (policy !== 'text' || !Array.isArray(payload)) return payload;
  return payload.map((item) => {
    if (!isKeyboardSegment(item)) return item;
    const data = item.data as KeyboardSegmentData;
    const remembered = remember?.(effectiveKeyboardFallbackMap(data));
    const map = remembered && typeof remembered === 'object' && !Array.isArray(remembered) ? remembered : undefined;
    const projected = map ? { ...data, fallback: { ...data.fallback, hint: data.fallback?.hint ?? '', map } } : data;
    return { type: 'text', data: { text: renderKeyboardAsText(projected, map) } };
  });
}

/** 多 endpoint 展开的 record id（`slot.id~entry`）→ slot id（entry 名禁含 `~`，见 adapter-index）。 */
function baseSlotCapabilityId(adapter: CapabilityId): CapabilityId {
  const tilde = adapter.indexOf('~');
  return (tilde === -1 ? adapter : adapter.slice(0, tilde)) as CapabilityId;
}

/**
 * Normalize a rendered outbound payload toward canonical wire segments:
 * - segment arrays stay arrays (html segments converted per element,
 *   其余段经 `toCanonicalSegments` 归一为 canonical Segment)；
 * - a single segment object is wrapped into a one-element array;
 * - anything else (plain strings, legacy `{ text }` shorthands) passes through.
 */
export async function normalizeOutboundPayload(
  payload: unknown,
  renderer?: HtmlRendererHost,
  options?: NormalizeOutboundOptions,
): Promise<unknown> {
  options?.signal?.throwIfAborted();
  const mediaPolicy = options?.mediaPolicy ?? DEFAULT_MEDIA_POLICY;
  if (Array.isArray(payload)) {
    const resolved = await Promise.all(
      flattenOutboundArray(payload).map((item) => normalizeOneSegment(item, renderer, mediaPolicy, options)),
    );
    return applyOutboundMediaPolicy(resolved, mediaPolicy, options?.onFallback);
  }
  if (isOutboundSegment(payload)) {
    return applyOutboundMediaPolicy(
      [await normalizeOneSegment(payload, renderer, mediaPolicy, options)],
      mediaPolicy,
      options?.onFallback,
    );
  }
  return payload;
}

/**
 * 单个出站项 → canonical Segment：
 * - html 段走渲染/文本降级专线（产物已是 canonical 兼容形状，不再过
 *   `toCanonicalSegments`，以免 legacy 双写字段被 strip）；
 * - 其余项经 `toCanonicalSegments` 归一（字符串→text、at→mention、
 *   旧 wire 字段 `{url,file,base64}`→MediaRef）。
 */
async function normalizeOneSegment(
  item: unknown,
  renderer: HtmlRendererHost | undefined,
  mediaPolicy: OutboundMediaPolicy,
  options?: NormalizeOutboundOptions,
): Promise<Segment> {
  if (isOutboundSegment(item) && item.type === 'html') {
    if (item.data?.html === '') {
      return { type: 'text', data: { text: htmlSegmentFallbackText(item.data, '') } };
    }
    if (options?.htmlPolicy === 'direct') return stampHtmlDesignWidth(toCanonicalSegments([item])[0]!);
    return renderHtmlSegment(item, renderer, mediaPolicy, options);
  }
  return toCanonicalSegments([item])[0]!;
}

/**
 * ADR 0064 D5: a `direct` HTML endpoint (Sandbox, Email) lays the card out at the same design width
 * an `image` endpoint renders it at, so a card without `data.width` is stamped with
 * `DEFAULT_CARD_WIDTH` instead of taking whatever width the client column happens to have.
 */
function stampHtmlDesignWidth(segment: Segment): Segment {
  const data = segment.data as Record<string, unknown> | undefined;
  if (!data || (typeof data.width === 'number' && Number.isFinite(data.width) && data.width > 0)) return segment;
  return { ...segment, data: { ...data, width: DEFAULT_CARD_WIDTH } } as Segment;
}

async function renderHtmlSegment(
  segment: OutboundSegment,
  renderer: HtmlRendererHost | undefined,
  mediaPolicy: OutboundMediaPolicy,
  options?: NormalizeOutboundOptions,
): Promise<Segment> {
  const data = segment.data ?? {};
  const html = typeof data.html === 'string' ? data.html : '';
  // url-or-text 端点无法投递 base64 图片（本层无上传通道），直接文本降级，跳过渲染。
  if (options?.htmlPolicy === 'text') {
    if (html) options.onFallback?.('html_text_policy');
    return { type: 'text', data: { text: htmlSegmentFallbackText(data, html) } };
  }
  if (html && renderer && mediaPolicy !== 'url-or-text') {
    try {
      const result = await awaitHtmlRender(renderer.render(html, {
        ...(options?.signal ? { signal: options.signal } : {}),
        width: typeof data.width === 'number' ? data.width : DEFAULT_CARD_WIDTH,
        format: 'png',
        ...(typeof data.backgroundColor === 'string'
          ? { backgroundColor: data.backgroundColor }
          : {}),
      }), options?.signal);
      if (result.format === 'png' && result.data && typeof result.data === 'object') {
        const base64 = Buffer.from(result.data as Uint8Array).toString('base64');
        return {
          type: 'image',
          data: {
            media: {
              kind: 'base64',
              value: base64,
              mime_type: 'image/png',
              file_name: typeof data.fileName === 'string' ? data.fileName : DEFAULT_CARD_FILENAME,
            },
          },
        };
      }
      options?.onHtmlFallback?.('renderer_failed');
      options?.onFallback?.('renderer_failed');
    } catch {
      options?.signal?.throwIfAborted();
      options?.onHtmlFallback?.('renderer_failed');
      options?.onFallback?.('renderer_failed');
    }
  } else if (html) {
    options?.onHtmlFallback?.(mediaPolicy === 'url-or-text' ? 'media_unsupported' : 'renderer_unavailable');
    options?.onFallback?.(mediaPolicy === 'url-or-text' ? 'media_unsupported' : 'renderer_unavailable');
  }
  return { type: 'text', data: { text: htmlSegmentFallbackText(data, html) } };
}

/** Abort the caller promptly even when the optional host cannot cancel its work. */
async function awaitHtmlRender<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  let onAbort!: () => void;
  try {
    return await new Promise<T>((resolve, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
      // Attach both handlers even when already aborted: late host rejection is
      // observed and cannot become an unhandled rejection after cancellation.
      work.then(resolve, reject);
      if (signal.aborted) onAbort();
    });
  } finally { signal.removeEventListener('abort', onAbort); }
}

/**
 * 媒体协商：仅 `url-or-text` 需要在本层动作——媒体段的非 URL MediaRef
 * （base64 / 本地路径）无法投递，降级为文本（alt / file_name 优先）。
 */
const MEDIA_SEGMENT_TYPES = new Set(['image', 'audio', 'video', 'file']);

function applyOutboundMediaPolicy(
  segments: Segment[],
  mediaPolicy: OutboundMediaPolicy,
  onFallback?: (reason: OutboundFallbackReason) => void,
): Segment[] {
  if (mediaPolicy !== 'url-or-text') return segments;
  return segments.map((segment) => {
    if (!MEDIA_SEGMENT_TYPES.has(segment.type)) return segment;
    const data = segment.data as { media?: unknown; alt?: unknown; name?: unknown };
    const media = data.media;
    if (!isMediaRef(media) || media.kind === 'url') return segment;
    onFallback?.('media_unsupported');
    const label = typeof data.alt === 'string' && data.alt
      ? data.alt
      : typeof data.name === 'string' && data.name
        ? data.name
        : media.file_name ?? `[${segment.type}]`;
    return { type: 'text', data: { text: label } };
  });
}

function htmlSegmentFallbackText(data: Record<string, unknown>, html: string): string {
  if (typeof data.text === 'string' && data.text.length > 0) return data.text;
  return html ? htmlToFallbackText(html) : '';
}
