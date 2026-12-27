import { execFile } from 'node:child_process';
import os from 'node:os';
import { componentHostToken, createToken, htmlRendererToken, projectLocale, type CapabilityId, type ComponentHost, type HtmlRendererHost, type Locale, type TemplateContext, type TemplateCpu, type TemplateMemory, type TemplateOs, type TemplateProcess, type TemplateRuntime, type TemplateTime, type PluginId, type RuntimeSnapshot } from '@zhin.js/kernel';
import { EndpointDeliveryError, type ConversationRef } from '@zhin.js/im';
import { formatCompact, getLogger } from '@zhin.js/logger';
import { isJsxElement, type JSXElement, type JSXRenderable } from '@zhin.js/jsx';
import { isNativeMessageTag, renderToSegments, type MessageRenderOptions } from '../../jsx/message-renderer.js';
import { flattenOutboundArray, MAX_OUTBOUND_ARRAY_DEPTH } from '../../built/outbound-content-arrays.js';
import { assertCanonicalSegments } from '../../built/segment-contract/assert.js';
import { isOutboundSegmentType } from '../../built/segment-contract/catalog.js';
import { degradeUnsupportedSegments } from '../../built/segment-contract/degrade.js';
import type { Segment } from '../../built/segment-contract/types.js';
import {
  ComponentIndex,
  componentFeatureId,
  isComponentIndex,
} from '@zhin.js/component';
import { enforceUntrustedOutbound } from '../../built/outbound-media-trust.js';
import {
  isComponentCall,
  isRawContent,
  isSegmentContent,
  isUntrustedContent,
  type IncomingContext,
  type SendContent,
} from './contracts.js';
import type { RememberKeyboardNumbers } from '../../built/interactive-segments/resolve.js';
import { applyEndpointInteractiveLimits } from './endpoint-button-limits.js';
import { JsxButtonRegistry } from './interactive-router.js';
import {
  outboundCommandEnvironmentToken,
  templateCommandPaths,
  type OutboundCommandEnvironment,
} from './outbound-command-environment.js';
import { renderLocaleOf } from './outbound-render-locale.js';
import { requireAdapters } from './endpoint-runtime.js';
import type { OutboundFallbackReason, RuntimeMessageRendering } from './message-events.js';
import {
  applyOutboundInteractivePolicy,
  applyOutboundButtonLimit,
  resolveEndpointInteractiveLimits,
  resolveOutboundMaxButtons,
  applyOutboundMarkdownPolicy,
  normalizeOutboundPayload,
  resolveOutboundHtmlPolicy,
  resolveOutboundInteractivePolicy,
  resolveOutboundMarkdownPolicy,
  resolveOutboundMediaPolicy,
  resolveOutboundSegmentSendable,
  resolveOutboundSupportedSegments,
} from './outbound-segments.js';

/** Keep the adapter's presentation or prefer its existing readable text fallback. */
export type OutboundPresentationMode = 'default' | 'text';

export interface OutboundPresentationPreferences {
  readonly html?: OutboundPresentationMode;
  readonly markdown?: OutboundPresentationMode;
  readonly interactive?: OutboundPresentationMode;
}

export interface OutboundPresentationContext {
  readonly conversation: ConversationRef;
  readonly requester: PluginId;
  readonly generation: number;
}

/** A synchronous, side-effect-free decision, shared by delivery and target previews. */
export type OutboundPresentation = (
  context: OutboundPresentationContext,
) => OutboundPresentationPreferences | undefined;

export const outboundPresentationToken = createToken<OutboundPresentation>(
  'zhin.outbound-presentation',
  'Root-selected outbound presentation within the adapter capability boundary',
);

const outboundLogger = getLogger('im.outbound');

/** Resolve once per operation; replacements reuse this detached, immutable decision. */
export function resolveOutboundPresentation(
  snapshot: RuntimeSnapshot,
  conversation: ConversationRef,
  requester: PluginId,
): OutboundPresentationPreferences | undefined {
  const policy = snapshot.resources.get(snapshot.root)?.get(outboundPresentationToken.id) as OutboundPresentation | undefined;
  if (policy === undefined) return undefined;
  try {
    const view: ConversationRef = Object.freeze({
      endpoint: Object.freeze({ id: conversation.endpoint.id, adapter: conversation.endpoint.adapter }),
      kind: conversation.kind,
      id: conversation.id,
      ...(conversation.parent ? { parent: Object.freeze({ kind: conversation.parent.kind, id: conversation.parent.id }) } : {}),
      ...(conversation.threadId !== undefined ? { threadId: conversation.threadId } : {}),
    });
    const result = policy(Object.freeze({ conversation: view, requester, generation: snapshot.generation }));
    if (result === undefined) return undefined;
    if (result && typeof result === 'object' && 'then' in result) {
      // An accidentally async policy is outside the contract. Consume a possible
      // rejection without waiting for it or applying a later decision to this send.
      void Promise.resolve(result).catch(() => undefined);
      throw new TypeError('Outbound presentation must be synchronous');
    }
    if (!result || typeof result !== 'object') throw new TypeError('Invalid outbound presentation');
    const { html, markdown, interactive } = result;
    for (const value of [html, markdown, interactive]) {
      if (value !== undefined && value !== 'default' && value !== 'text') throw new TypeError('Invalid outbound presentation mode');
    }
    return Object.freeze({ html, markdown, interactive });
  } catch {
    // Never log the callback error, content or user-provided values; do not retry it.
    outboundLogger.warn(formatCompact({ op: 'outbound_presentation', status: 'fallback', reason: 'policy_failed', generation: snapshot.generation }));
    return undefined;
  }
}

function safeProjectLocale(snapshot: RuntimeSnapshot): Locale | undefined {
  try { return projectLocale(snapshot); } catch { return undefined; }
}

export interface OutboundProjection {
  readonly payload: unknown;
  readonly rendering: RuntimeMessageRendering;
}

/** Shared by transport and target-aware previews. Does not send or register callbacks. */
export async function projectOutboundPayload(
  rendered: unknown,
  conversation: ConversationRef,
  snapshot: RuntimeSnapshot,
  options: {
    readonly rememberFallback?: RememberKeyboardNumbers;
    readonly inheritedFallbacks?: readonly OutboundFallbackReason[];
    /** Keep keyboard payloads until outbound middleware has had a chance to replace them. */
    readonly deferInteractive?: boolean;
    readonly signal?: AbortSignal;
    readonly presentation?: OutboundPresentationPreferences;
    /** Language of degraded-segment labels (`[图片]` / `[Image]`); defaults to the project locale. */
    readonly locale?: Locale;
  } = {},
): Promise<OutboundProjection> {
  options.signal?.throwIfAborted();
  const adapter = conversation.endpoint.id as CapabilityId;
  const reasons = new Set(options.inheritedFallbacks);
  const values = Array.isArray(rendered) ? flattenOutboundArray(rendered) : rendered;
  const contains = (type: string) => (Array.isArray(values) ? values : [values])
    .some(value => value && typeof value === 'object' && value.type === type);
  const markdown = options.presentation?.markdown === 'text' ? 'text' : resolveOutboundMarkdownPolicy(adapter, snapshot, conversation);
  if (markdown === 'text' && contains('markdown')) reasons.add('markdown_text_policy');
  const host = snapshot.resources.get(snapshot.root)?.get(htmlRendererToken.id) as HtmlRendererHost | undefined;
  let payload = await normalizeOutboundPayload(applyOutboundMarkdownPolicy(values, markdown), host, {
    mediaPolicy: resolveOutboundMediaPolicy(adapter, snapshot, conversation),
    htmlPolicy: options.presentation?.html === 'text' ? 'text' : resolveOutboundHtmlPolicy(adapter, snapshot, conversation),
    onFallback: reason => reasons.add(reason),
    signal: options.signal,
  });
  options.signal?.throwIfAborted();
  const interactive = options.presentation?.interactive === 'text' ? 'text' : resolveOutboundInteractivePolicy(adapter, snapshot, conversation);
  if (interactive === 'text' && Array.isArray(payload) && payload.some(item => item?.type === 'keyboard')) {
    reasons.add('interactive_text_policy');
  }
  if (!options.deferInteractive) {
    const limits = resolveEndpointInteractiveLimits(adapter, snapshot, conversation);
    const limited = applyEndpointInteractiveLimits(payload, limits && interactive === 'text' ? { native: false } : limits, options.rememberFallback);
    if (limited !== payload) reasons.add('interactive_text_policy');
    payload = applyOutboundInteractivePolicy(limited, interactive, options.rememberFallback);
    if (interactive === 'native') payload = applyOutboundButtonLimit(payload, resolveOutboundMaxButtons(adapter, snapshot, conversation), options.rememberFallback);
  }
  if (Array.isArray(payload)) {
    payload = payload.filter(item => !(item?.type === 'text' && item.data?.text === ''));
    assertCanonicalSegments(payload);
    // Segments the endpoint has no form for go out in their closest supported form, not refused.
    const degraded = degradeUnsupportedSegments(payload as Segment[], {
      canSend: resolveOutboundSegmentSendable(adapter, snapshot, conversation),
      degradable: isOutboundSegmentType,
      locale: options.locale ?? safeProjectLocale(snapshot),
    });
    if (degraded.degraded) {
      reasons.add('segment_degraded');
      payload = degraded.segments;
      if (degraded.segments.length === 0) {
        throw new EndpointDeliveryError('unsupported_operation', 'Adapter does not support any segment of this message', 'not_sent');
      }
    }
  }
  const supported = resolveOutboundSupportedSegments(adapter, snapshot, conversation);
  const supportedPayload = options.deferInteractive ? applyOutboundInteractivePolicy(payload, interactive) : payload;
  if (supported && Array.isArray(supportedPayload)) {
    const unsupported = supportedPayload.find(segment => segment && typeof segment === 'object'
      && typeof segment.type === 'string' && !supported.includes(segment.type));
    if (unsupported) throw new EndpointDeliveryError('unsupported_operation', `Adapter does not support canonical segment ${unsupported.type}`, 'not_sent');
  }
  const forms = new Set<'text' | 'image' | 'native'>();
  for (const item of Array.isArray(payload) ? payload : [payload]) {
    if (typeof item === 'string' || item?.type === 'text') forms.add('text');
    else if (item?.type === 'image') forms.add('image');
    else if (item != null) forms.add('native');
  }
  return Object.freeze({ payload, rendering: Object.freeze({
    forms: Object.freeze([...forms]), fallbacks: Object.freeze([...reasons]),
  }) });
}

const maxComponentDepth = 32;
const TEMPLATE_MARKER = '${';

/** One render operation's author, target, dependencies and shared JSX cache. */
export interface OutboundRenderContext {
  readonly requester: PluginId;
  readonly snapshot: RuntimeSnapshot;
  readonly conversation?: ConversationRef;
  readonly incoming?: IncomingContext;
  readonly operatorTemplate?: boolean;
  readonly jsxCache?: WeakMap<JSXElement, Promise<unknown>>;
  readonly bindButton?: MessageRenderOptions['bindButton'];
  readonly signal?: AbortSignal;
}

/** Preview requires a concrete target but never sends or registers live buttons. */
export interface OutboundPreviewContext extends Pick<OutboundRenderContext, 'requester' | 'snapshot' | 'signal'> {
  readonly conversation: ConversationRef;
}

/** Shared dependencies are immutable references; only the request-local cache changes. */
interface RenderOperation extends Pick<OutboundRenderContext, 'requester' | 'snapshot' | 'signal' | 'bindButton' | 'conversation'> {
  readonly host?: ComponentHost;
  /** Lazy: built for the first text that contains a placeholder marker, then reused. */
  readonly template?: (text: string) => TemplateContext;
  readonly jsxCache: WeakMap<JSXElement, Promise<unknown>>;
  /** Operation language for Components' `context.t` (same as template placeholders). */
  readonly locale?: Locale;
}

/** Each recursive branch owns its depth and ancestry; sibling branches share no mutable sets. */
interface RenderTraversal {
  readonly operation: RenderOperation;
  readonly depth: number;
  readonly arrayAncestors: ReadonlySet<readonly SendContent[]>;
  readonly jsxAncestors: ReadonlySet<JSXElement>;
}

export class OutboundRenderer {
  /** Target projection only: no middleware, transport or live button registration. */
  async preview(content: SendContent, context: OutboundPreviewContext): Promise<OutboundProjection> {
    const { requester, snapshot, conversation, signal } = context;
    const adapters = requireAdapters(snapshot);
    const endpointId = conversation.endpoint.id as import('@zhin.js/kernel').CapabilityId;
    if (adapters.clientAdapter(endpointId) !== conversation.endpoint.adapter) throw new Error('Preview endpoint identity mismatch');
    if (!adapters.list().find(item => item.id === endpointId)?.capabilities.includes('outbound')) {
      throw new Error('Preview endpoint does not support outbound messages');
    }
    signal?.throwIfAborted();
    const presentation = resolveOutboundPresentation(snapshot, conversation, requester);
    const buttons = new JsxButtonRegistry().prepare({ content, requester, conversation }, snapshot);
    const rendered = await this.render(content, { requester, snapshot, conversation, signal, bindButton: buttons.bind });
    const result = await projectOutboundPayload(rendered, conversation, snapshot, { signal, presentation });
    signal?.throwIfAborted();
    return result;
  }

  async render(content: SendContent, context: OutboundRenderContext): Promise<unknown> {
    const { requester, snapshot, conversation, incoming, signal, bindButton } = context;
    signal?.throwIfAborted();
    const host = resolveComponentHost(snapshot);
    // `SendRequest.locale` (from `$reply`: the message's language) first, then the project language.
    const locale = renderLocaleOf(context);
    const ctx = conversation && host && (context.operatorTemplate || !sendsLiteralText(snapshot, requester)) ? lazyTemplateContext(conversation, incoming, requester, snapshot, locale) : undefined;
    const operation: RenderOperation = { requester, snapshot, host, template: ctx,
      jsxCache: context.jsxCache ?? new WeakMap(), signal, bindButton, ...(conversation ? { conversation } : {}),
      ...(locale ? { locale } : {}) };
    const rendered = await this.#render(content, { operation, depth: 0,
      arrayAncestors: new Set(), jsxAncestors: new Set() });
    signal?.throwIfAborted();
    return rendered;
  }

  async #render(content: SendContent, traversal: RenderTraversal): Promise<unknown> {
    const { operation, depth, arrayAncestors, jsxAncestors } = traversal;
    const { requester, snapshot, host, template: ctx, jsxCache, signal, bindButton, locale } = operation;
    signal?.throwIfAborted();
    if (depth > maxComponentDepth) throw new Error('Component render depth exceeded 32');
    if (typeof content === 'string') return compileText(content, host, ctx);
    if (Array.isArray(content)) {
      if (arrayAncestors.has(content)) throw new TypeError('Cyclic SendContent array');
      if (arrayAncestors.size >= MAX_OUTBOUND_ARRAY_DEPTH) throw new RangeError('SendContent array depth exceeded 512');
      // Each parallel branch gets its own ancestry; repeated sibling arrays are valid.
      const ancestors = new Set(arrayAncestors).add(content);
      const items = await Promise.all(content.map((item) => this.#render(item, { ...traversal, arrayAncestors: ancestors })));
      signal?.throwIfAborted();
      return flattenOutboundArray(items);
    }
    if (isJsxElement(content)) {
      if (jsxAncestors.has(content)) throw new TypeError('Circular JSX component tree');
      let segments = jsxCache.get(content);
      if (!segments) {
        const ancestors = new Set(jsxAncestors).add(content);
        const renderNamedComponent = async (name: string, props: typeof content.props): Promise<unknown> => {
          const components = snapshot.projections.get(componentFeatureId);
          if (!isComponentIndex(components)) {
            throw new TypeError(`Unknown message tag ${name}; register a component or wrap HTML in <html>`);
          }
          const rendered = await components.render(requester, name, props, { snapshot, ...(signal ? { signal } : {}), ...(locale ? { locale } : {}) });
          if (rendered == null) return [];
          // Resolve every SendContent shape with the same depth and ancestry
          // guards as ComponentCall. Root raw payloads remain opaque.
          return this.#render(rendered as SendContent, {
            ...traversal, operation: componentOperation(operation, components, name), depth: depth + 1, jsxAncestors: ancestors,
          });
        };
        segments = typeof content.type === 'string' && !isNativeMessageTag(content.type)
          ? renderNamedComponent(content.type, content.props)
          : renderToSegments(content, { signal, bindButton,
            renderComponent: async (name, props) => await renderNamedComponent(name, props) as JSXRenderable,
          });
        jsxCache.set(content, segments);
      }
      const rendered = await segments;
      signal?.throwIfAborted();
      return rendered;
    }
    if (isRawContent(content)) return content.payload;
    if (isUntrustedContent(content)) {
      // Untrusted text is literal (no template paths) and its media is held to the untrusted-source
      // policy here, before outbound middleware and the Endpoint can see it.
      const inner = await this.#render(content.content, {
        ...traversal,
        depth: depth + 1,
        operation: { ...operation, template: undefined },
      });
      signal?.throwIfAborted();
      return enforceUntrustedOutbound(Array.isArray(inner) ? flattenOutboundArray(inner) : inner, content.trust, {
        requester,
        ...(operation.conversation ? { conversation: operation.conversation } : {}),
      });
    }
    if (isSegmentContent(content)) {
      if (content.type === 'text') {
        const text = (content.data as Record<string, unknown> | undefined)?.text;
        if (typeof text === 'string' && text.includes(TEMPLATE_MARKER) && host && ctx) {
          return { ...content, data: { ...content.data, text: host.compileTemplate(text, ctx(text)) } };
        }
      }
      return content;
    }
    if (isComponentCall(content)) {
      const components = requireComponents(snapshot);
      const rendered = await components.render<unknown, SendContent>(
        requester,
        content.name,
        content.props,
        { snapshot, ...(signal ? { signal } : {}) },
      );
      if (rendered == null) return [];
      return this.#render(rendered, {
        ...traversal, operation: componentOperation(operation, components, content.name), depth: depth + 1,
      });
    }
    throw new TypeError('Unsupported SendContent');
  }
}

/** `definePlugin({ messageTemplates: false })`: text authored by `owner` is data, never a template. */
function sendsLiteralText(snapshot: RuntimeSnapshot, owner: PluginId): boolean {
  return snapshot.tree?.get(owner)?.messageTemplates === false;
}

/** A Component's output is authored by its owner, which may differ from the plugin that sends it. */
function componentOperation(operation: RenderOperation, components: ComponentIndex, name: string): RenderOperation {
  if (!operation.template) return operation;
  const owner = components.ownerOf(operation.requester, name, operation.snapshot);
  return owner && sendsLiteralText(operation.snapshot, owner) ? { ...operation, template: undefined } : operation;
}

function compileText(
  text: string,
  host: ComponentHost | undefined,
  ctx: ((text: string) => TemplateContext) | undefined,
): string {
  if (!host || !ctx || !text.includes(TEMPLATE_MARKER)) return text;
  return host.compileTemplate(text, ctx(text));
}

/** `${command…}` with optional spaces, as the template PATH rule allows after trimming. */
const COMMAND_PLACEHOLDER = /\$\{\s*command[.\s}[]/u;
/** Lazily snapshot host/process/time metrics only when referenced in a template. */
const SYSTEM_PLACEHOLDER = /\$\{[^}]*\b(?:process|cpu|memory|os|runtime|time)\b/u;

const WEEKDAY_ZH: readonly string[] = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

interface StaticSystemInfo {
  readonly cpu: TemplateCpu;
  readonly osBase: Omit<TemplateOs, 'uptime' | 'uptimeText' | 'load1' | 'load5' | 'load15'>;
}

type CliBinary = 'npm' | 'pnpm';

interface CliVersionProbe {
  version?: string;
  probed: boolean;
  inflight?: Promise<void>;
}

const NPM_USER_AGENT_RE = /(?:^|\s)npm\/([^\s]+)/;
const PNPM_USER_AGENT_RE = /(?:^|\s)pnpm\/([^\s]+)/;

let cachedStaticSystemInfo: StaticSystemInfo | undefined;
const cliVersionCache: Record<CliBinary, CliVersionProbe> = {
  npm: { probed: false },
  pnpm: { probed: false },
};

function readCliVersionFromUserAgent(bin: CliBinary): string | undefined {
  const ua = process.env.npm_config_user_agent;
  if (typeof ua !== 'string') return undefined;
  const match = (bin === 'npm' ? NPM_USER_AGENT_RE : PNPM_USER_AGENT_RE).exec(ua);
  const raw = match?.[1]?.trim();
  // pnpm writes `npm/?` in npm_config_user_agent; ignore placeholder tokens.
  if (!raw || raw === '?' || raw.startsWith('?')) return undefined;
  return raw;
}

function warmCliVersion(bin: CliBinary): Promise<void> {
  const entry = cliVersionCache[bin];
  if (entry.probed) return Promise.resolve();
  if (entry.inflight) return entry.inflight;
  entry.inflight = new Promise<void>((resolve) => {
    try {
      execFile(
        bin,
        ['-v'],
        { encoding: 'utf8', timeout: 1500 },
        (error, stdout) => {
          const out = error ? '' : String(stdout ?? '').trim();
          entry.version = out || undefined;
          entry.probed = true;
          entry.inflight = undefined;
          resolve();
        },
      );
    } catch {
      entry.probed = true;
      entry.inflight = undefined;
      resolve();
    }
  });
  return entry.inflight;
}

function readCliVersionNonBlocking(bin: CliBinary): string | undefined {
  const fromEnv = readCliVersionFromUserAgent(bin);
  if (fromEnv) return fromEnv;
  const entry = cliVersionCache[bin];
  if (!entry.probed && !entry.inflight) {
    void warmCliVersion(bin);
  }
  return entry.version;
}

function buildRuntimeVersions(): TemplateRuntime {
  const npm = readCliVersionNonBlocking('npm');
  const pnpm = readCliVersionNonBlocking('pnpm');
  return {
    node: process.version,
    v8: process.versions.v8 ?? '',
    ...(npm ? { npm } : {}),
    ...(pnpm ? { pnpm } : {}),
  };
}

function getStaticSystemInfo(): StaticSystemInfo {
  if (cachedStaticSystemInfo) return cachedStaticSystemInfo;
  const cpus = os.cpus();
  cachedStaticSystemInfo = {
    cpu: {
      model: cpus[0]?.model?.trim() || 'unknown',
      cores: cpus.length,
      speed: cpus[0]?.speed ?? 0,
    },
    osBase: {
      platform: os.platform(),
      type: os.type(),
      release: os.release(),
      version: typeof os.version === 'function' ? os.version() : os.release(),
      arch: os.arch(),
    },
  };
  return cachedStaticSystemInfo;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function formatDurationZh(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const seconds = s % 60;
  if (days > 0) return `${days}天${hours}小时${minutes}分`;
  if (hours > 0) return `${hours}小时${minutes}分`;
  if (minutes > 0) return `${minutes}分${seconds}秒`;
  return `${seconds}秒`;
}

function buildTimeSnapshot(now: Date = new Date()): TemplateTime {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const day = now.getDate();
  const hour = now.getHours();
  const minute = now.getMinutes();
  const second = now.getSeconds();
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${year}-${pad(month)}-${pad(day)}`;
  const time = `${pad(hour)}:${pad(minute)}:${pad(second)}`;
  const weekdayNum = now.getDay();
  return {
    timestamp: now.getTime(),
    iso: now.toISOString(),
    date,
    time,
    datetime: `${date} ${time}`,
    year,
    month,
    day,
    hour,
    minute,
    second,
    weekday: WEEKDAY_ZH[weekdayNum] ?? '',
    weekdayNum,
    timezone: tz,
  };
}

function buildSystemFields(): Readonly<{
  process: TemplateProcess;
  cpu: TemplateCpu;
  memory: TemplateMemory;
  os: TemplateOs;
  runtime: TemplateRuntime;
  time: TemplateTime;
}> {
  const stat = getStaticSystemInfo();
  const mem = process.memoryUsage();
  const procUptime = Math.floor(process.uptime());
  const osUptime = Math.floor(os.uptime());
  const [load1 = 0, load5 = 0, load15 = 0] = os.loadavg();
  const total = os.totalmem();
  const free = os.freemem();
  const used = Math.max(0, total - free);
  const MB = 1024 * 1024;
  const GB = 1024 * 1024 * 1024;
  return {
    process: {
      pid: process.pid,
      uptime: procUptime,
      uptimeText: formatDurationZh(procUptime),
      rss: mem.rss,
      rssMB: round1(mem.rss / MB),
      heapUsed: mem.heapUsed,
      heapUsedMB: round1(mem.heapUsed / MB),
      heapTotal: mem.heapTotal,
      heapTotalMB: round1(mem.heapTotal / MB),
      heapPercent: mem.heapTotal > 0 ? round1((mem.heapUsed / mem.heapTotal) * 100) : 0,
      external: mem.external,
      arrayBuffers: mem.arrayBuffers,
    },
    cpu: stat.cpu,
    memory: {
      total,
      free,
      used,
      totalGB: round1(total / GB),
      usedGB: round1(used / GB),
      freeGB: round1(free / GB),
      usagePercent: total > 0 ? round1((used / total) * 100) : 0,
    },
    os: {
      ...stat.osBase,
      uptime: osUptime,
      uptimeText: formatDurationZh(osUptime),
      load1: round2(load1),
      load5: round2(load5),
      load15: round2(load15),
    },
    runtime: buildRuntimeVersions(),
    time: buildTimeSnapshot(),
  };
}

/**
 * Nothing is computed until a text needs it: the base context (prefix and menu included) on the
 * first placeholder, the requester's command paths only for a text that names `command`, and
 * host/process metrics only for a text that names `process`/`cpu`/`memory`/`os`/`runtime`.
 */
function lazyTemplateContext(
  conversation: ConversationRef,
  incoming: IncomingContext | undefined,
  requester: PluginId,
  snapshot: RuntimeSnapshot,
  locale: Locale | undefined,
): (text: string) => TemplateContext {
  let base: TemplateContext | undefined;
  let withCommands: TemplateContext | undefined;
  return (text) => {
    base ??= buildTemplateContext(conversation, incoming, snapshot, locale);
    warnMenuOff(text, base, snapshot);
    let ctx = base;
    if (COMMAND_PLACEHOLDER.test(text) && base.bot.prefix !== undefined) {
      withCommands ??= withCommandPaths(base, conversation, incoming, requester, snapshot, locale);
      ctx = withCommands;
    }
    if (SYSTEM_PLACEHOLDER.test(text)) {
      ctx = { ...ctx, ...buildSystemFields() };
    }
    return ctx;
  };
}

/** `${bot.menu}` with optional spaces. */
const MENU_PLACEHOLDER = /\$\{\s*bot\.menu\s*\}/u;
/** Snapshots already warned about `${bot.menu}` with the menu turned off (once per generation). */
const menuOffWarned = new WeakSet<RuntimeSnapshot>();

/**
 * With `menuKeyword: false` there is no menu entry: `${bot.menu}` stays as written (an empty string
 * would silently drop the instruction around it), and the operator is told once per generation.
 */
function warnMenuOff(text: string, context: TemplateContext, snapshot: RuntimeSnapshot): void {
  if (context.bot.prefix === undefined || context.bot.menu !== undefined || menuOffWarned.has(snapshot)) return;
  if (!MENU_PLACEHOLDER.test(text)) return;
  menuOffWarned.add(snapshot);
  outboundLogger.warn(formatCompact({ op: 'outbound_template', status: 'kept', reason: 'menu_disabled', placeholder: '${bot.menu}',
    hint: 'no menu entry (menuKeyword: false), so ${bot.menu} is sent as written; remove it from the text or turn the menu on', generation: snapshot.generation }));
}

function resolveCommandEnvironment(snapshot: RuntimeSnapshot): OutboundCommandEnvironment | undefined {
  const value = snapshot.resources.get(snapshot.root)?.get(outboundCommandEnvironmentToken.id);
  return typeof value === 'function' ? value as OutboundCommandEnvironment : undefined;
}

function commandEnvironmentInput(conversation: ConversationRef, incoming: IncomingContext | undefined, snapshot: RuntimeSnapshot,
  locale: Locale | undefined) {
  return { conversation, locale: locale ?? projectLocale(snapshot),
    ...(incoming?.endpointId !== undefined ? { endpointId: incoming.endpointId } : {}) };
}

function withCommandPaths(
  base: TemplateContext,
  conversation: ConversationRef,
  incoming: IncomingContext | undefined,
  requester: PluginId,
  snapshot: RuntimeSnapshot,
  locale: Locale | undefined,
): TemplateContext {
  try {
    const command = templateCommandPaths(snapshot, commandEnvironmentInput(conversation, incoming, snapshot, locale), requester, base.bot.prefix ?? '');
    return command ? { ...base, command } : base;
  } catch {
    // Placeholders stay as written; the send itself never fails over a template lookup.
    outboundLogger.warn(formatCompact({ op: 'outbound_template', status: 'fallback', reason: 'command_paths_failed', generation: snapshot.generation }));
    return base;
  }
}

function buildTemplateContext(
  conversation: ConversationRef,
  incoming: IncomingContext | undefined,
  snapshot: RuntimeSnapshot,
  locale: Locale | undefined,
): TemplateContext {
  let environment: Readonly<{ prefix: string; menu?: string }> | undefined;
  const resolve = resolveCommandEnvironment(snapshot);
  if (resolve) {
    try {
      environment = resolve(commandEnvironmentInput(conversation, incoming, snapshot, locale), snapshot);
    } catch {
      outboundLogger.warn(formatCompact({ op: 'outbound_template', status: 'fallback', reason: 'command_environment_failed', generation: snapshot.generation }));
    }
  }
  return {
    bot: {
      adapter: conversation.endpoint.adapter,
      endpoint: conversation.endpoint.id,
      ...(incoming?.endpointId !== undefined ? { endpointId: incoming.endpointId } : {}),
      ...(environment ? { prefix: environment.prefix, ...(environment.menu !== undefined ? { menu: environment.menu } : {}) } : {}),
      generation: typeof snapshot.generation === 'number' ? snapshot.generation : 0,
      pluginCount: snapshot.tree?.size ?? 0,
    },
    conversation: { kind: conversation.kind, id: conversation.id },
    ...(incoming?.sender ? { sender: incoming.sender } : {}),
    ...(incoming ? { message: {
      content: incoming.content,
      ...(incoming.segments !== undefined ? { segments: incoming.segments } : {}),
      ...(incoming.messageId !== undefined ? { id: incoming.messageId } : {}),
      timestamp: incoming.timestamp,
      ...(incoming.mentioned !== undefined ? { mentioned: incoming.mentioned } : {}),
    } } : {}),
  };
}

function resolveComponentHost(snapshot: RuntimeSnapshot): ComponentHost | undefined {
  const host = snapshot.resources.get(snapshot.root)?.get(componentHostToken.id);
  return host && typeof (host as ComponentHost).compileTemplate === 'function'
    ? host as ComponentHost
    : undefined;
}

function requireComponents(snapshot: RuntimeSnapshot): ComponentIndex {
  const projection = snapshot.projections.get(componentFeatureId);
  if (!isComponentIndex(projection)) {
    throw new Error('Component Feature projection is not installed');
  }
  return projection;
}
