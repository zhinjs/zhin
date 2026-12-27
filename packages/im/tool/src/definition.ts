/**
 * Agent Tool authoring API consumed from `@zhin.js/tool`.
 * @module @zhin.js/tool
 */
import { assertPermitField, removedPermitReplacement } from '@zhin.js/permission';
import type {
  AdapterClient,
  CapabilityContext,
  OperationClientPort,
  RegisteredAdapterName,
  DeliveryTarget,
  Locale,
} from '@zhin.js/kernel';
import type { SelfProfilePort, SelfProfileSnapshot } from '@zhin.js/im';
import { isToolInputSchema, type ToolInputSchema } from './input-schema.js';

const toolBrand = 'zhin.agent-tool/1' as const;

export type ToolApproval = 'never' | 'on-risk' | 'once' | 'always' | 'human';
export type ToolScope = 'private' | 'group' | 'channel';
/** ADR 0036 hard gate: `dangerous` tools need fresh human approval on every call, whatever `requiresApproval` says. */
export type ToolRisk = 'dangerous' | 'safe';
/** ADR 0036 dangerous categories: member governance, content publishing, funds (disabled by default), identity. */
export type ToolRiskCategory = 'member' | 'publish' | 'funds' | 'identity';

/**
 * Host-protected paths (#1030) as plain data, so a Tool can enforce them where it executes
 * (e.g. read-only container mounts). Folded entries are lower-case, posix, root-relative.
 */
export interface ToolProtectedPathData {
  /** Original-case canonical project root, when the host knows it. */
  readonly projectRoot?: string;
  /** Case-folded roots (canonical first). */
  readonly roots: readonly string[];
  /** Case-folded root-relative files (list B). */
  readonly selfFiles: readonly string[];
  /** Case-folded root-relative directories (list B). */
  readonly selfDirs: readonly string[];
  /** Case-folded absolute files (list A). */
  readonly denyFiles: readonly string[];
}

export interface ToolInvocationPolicy {
  readonly permissions: readonly string[];
  readonly unattended: boolean;
  readonly network: Readonly<{
    readonly enabled: boolean;
    readonly httpsOnly?: boolean;
    readonly allowedDomains?: readonly string[];
  }>;
  readonly shell?: Readonly<{
    readonly preset?: 'readonly' | 'network';
    readonly security?: 'deny' | 'allowlist' | 'full';
    readonly execPreset?: 'readonly' | 'network' | 'development' | 'custom';
    readonly approvalMode?: 'ask' | 'bypass' | 'auto';
    readonly isolation?: 'required' | 'none';
  }>;
  readonly filesystem?: Readonly<{
    readonly workspaceRoot: string;
    readonly workingDirectory?: string;
    readonly access?: 'read-only' | 'workspace-write' | 'danger-full-access';
    /** Host self-configuration paths; absent means the host injected none (fail-closed fallback). */
    readonly protectedPaths?: ToolProtectedPathData;
  }>;
}

export type ToolQuestionType = 'text' | 'number' | 'confirm' | 'pick';

export interface ToolQuestionRequest {
  readonly requestId: string;
  readonly question: string;
  readonly type: ToolQuestionType;
  readonly options?: readonly string[];
  readonly defaultValue?: string;
  readonly timeoutMs?: number;
  readonly signal: AbortSignal;
}

export type ToolQuestionAnswer =
  | Readonly<{ type: 'text'; value: string }>
  | Readonly<{ type: 'number'; value: number }>
  | Readonly<{ type: 'confirm'; value: boolean }>
  | Readonly<{ type: 'pick'; value: string; index: number }>;

export interface ToolQuestionPort {
  ask(input: ToolQuestionRequest): Promise<ToolQuestionAnswer>;
}

export type ToolInvocationOrigin =
  | Readonly<{
      kind: 'im';
      platform: string;
      endpoint: string;
      scope: ToolScope;
      sceneId: string;
      messageId?: string;
      threadId?: string;
      /** Canonical endpoint/parent/thread address, when supplied by IM ingress. */
      /** Display name is not part of the canonical delivery identity. */
      conversation?: DeliveryTarget & Readonly<{ name?: string }>;
    }>
  | Readonly<{ kind: 'http'; sessionId: string }>
  | Readonly<{ kind: 'a2a'; taskId: string }>
  | Readonly<{ kind: 'schedule'; jobId: string }>
  | Readonly<{ kind: 'internal'; source: string }>
  | Readonly<{ kind: 'mcp'; requestId: string }>;

/** @internal Exact action-owner evidence; ordinary tool text/results never imply this contract. */
export interface ToolEffectReporter {
  report(effect: Readonly<{ disposition: 'committed' | 'unknown' | 'not_submitted' }>): void;
}

export interface ToolInvocationContext {
  /** @internal Optional Host evidence capability; it grants no permissions and may be absent. */
  readonly effects?: ToolEffectReporter;
  /** Trusted turn language; never inferred from model tool arguments. */
  readonly locale?: Locale;
  readonly signal: AbortSignal;
  readonly traceId: string;
  readonly turnId: string;
  readonly sessionKey: string;
  readonly origin: ToolInvocationOrigin;
  readonly principal: Readonly<{
    subjectId: string;
    displayName?: string;
    roles: readonly string[];
  }>;
  readonly policy: ToolInvocationPolicy;
  readonly question?: ToolQuestionPort;
  /** Current account's profile authority, pinned by the originating IM operation. */
  readonly selfProfile?: SelfProfilePort;
  /** Runtime-only native Client capability for an IM-origin turn. */
  readonly client?: OperationClientPort;
}

export interface ToolExecutionContext<
  TConfig = unknown,
  TAdapter extends string | undefined = undefined,
> extends CapabilityContext<TConfig> {
  /** @internal Only report a real operation's confirmed result; never require this field to exist. */
  readonly effects?: ToolEffectReporter;
  readonly locale: Locale;
  readonly signal: AbortSignal;
  readonly traceId: string;
  readonly turnId: string;
  readonly sessionKey: string;
  readonly origin: ToolInvocationOrigin;
  readonly principal: ToolInvocationContext['principal'];
  readonly policy: ToolInvocationPolicy;
  readonly question?: ToolQuestionPort;
  readonly selfProfile?: SelfProfilePort;
  /** Lazily resolved native Client. Without `adapter`, its static type is `unknown`. */
  readonly $client: AdapterClient<TAdapter>;
}

/** Read-only admission facts; no platform IO or profile mutation authority. */
export type ToolAvailabilityContext = Pick<ToolInvocationContext, 'sessionKey' | 'origin'> & Readonly<{
  /** Turn-start snapshot of this account's editable fields; absent without a bound IM account. */
  accountProfile?: Pick<SelfProfileSnapshot, 'writableFields'>;
  /**
   * Who started the turn (authenticated sender id and framework / platform roles); absent on static
   * capability queries. Use it to hide a tool from requesters who may never call it.
   */
  principal?: Readonly<{ subjectId: string; roles: readonly string[] }>;
}>;

export interface AgentToolDefinition<
  TInput = unknown,
  TResult = unknown,
  TConfig = unknown,
  TAdapter extends string | undefined = string | undefined,
> {
  /** @internal Runtime feature brand. */
  readonly $feature: typeof toolBrand;
  /** Optional local tool name hint; convention discovery uses the directory name. */
  readonly name?: string;
  readonly description: string;
  /** Optional 1-sentence description used when `harnessProfile === 'minimal'`. */
  readonly minimalDescription?: string;
  readonly inputSchema?: ToolInputSchema<TInput>;
  readonly requiresApproval: ToolApproval;
  /**
   * Hard-gate risk (ADR 0036). `dangerous` tools never run without a fresh human approval
   * (or a Console-approved card), even under `execApprovalMode: bypass`. Declare it for every
   * tool that kicks / mutes members, publishes content, moves money or changes the bot's identity.
   * The Host may raise a tool to `dangerous`; declaring `safe` never lowers a core dangerous tool.
   */
  readonly risk?: ToolRisk;
  /** Dangerous category shown on the approval card; `funds` is disabled unless the Host allows it. */
  readonly riskCategory?: ToolRiskCategory;
  /** Restrict this tool to one adapter and infer `context.$client`. */
  readonly adapter?: TAdapter;
  readonly platforms?: readonly string[];
  /**
   * ADR 0044: capability paths the turn's platform must offer (`actions.mute`, `actions.recall.others`,
   * `scene.memberProfile`, ...). Evaluated against the per-turn `TurnCapabilities`, so a tool that kicks
   * members disappears when the Bot is not an administrator. Absent or empty means no requirement;
   * a turn without platform capabilities (non-IM) does not satisfy a declared requirement.
   */
  readonly requiresCapabilities?: readonly string[];
  readonly scopes?: readonly ToolScope[];
  /** Required Bot platform roles in the current conversation, not a parameter-selected target. */
  readonly currentConversationBotRoles?: readonly string[];
  readonly permissions?: readonly string[];
  readonly tags?: readonly string[];
  readonly keywords?: readonly string[];
  readonly hidden?: boolean;
  /**
   * Keep this tool's schema in the model's tool list on every turn instead of
   * behind `discover` / `load_tool` (same meaning as the Agent's
   * `deferredTools.alwaysLoadedTools`). Default `false`: plugin tools are
   * deferred. Every resident schema costs context tokens on every turn, so only
   * opt in for a small number of tools the model needs in most conversations.
   * Operators keep the final say: `alwaysLoadedMode: replace` ignores this flag,
   * and a hidden (placement-bound) tool is never made resident by it.
   */
  readonly alwaysLoaded?: boolean;
  /**
   * The tool only reads: it changes nothing on the platform, in storage or for
   * other people. Restricted turns (ADR 0038 §5 danmaku turns) expose only
   * tools that declare `readOnly: true`; undeclared counts as not read-only.
   */
  readonly readOnly?: boolean;
  /**
   * Optional synchronous, side-effect-free eligibility check before this turn's model tools
   * are projected. Read existing state only: do not reserve capacity, start I/O or draw randomness.
   * This narrows disclosure, never grants permission; execute must recheck mutable conditions.
   */
  readonly isAvailable?: (context: ToolAvailabilityContext) => boolean;
  /** @internal Filesystem-derived private capability binding. */
  readonly placement?: ToolPlacement;
  execute(
    input: TInput,
    context: ToolExecutionContext<TConfig, TAdapter>,
  ): TResult | Promise<TResult>;
}

type ToolPlacement = Readonly<{
  kind: 'agent';
  agent: string;
} | {
  kind: 'skill';
  skill: string;
} | {
  kind: 'agent-skill';
  agent: string;
  skill: string;
}>;

declare module '@zhin.js/kernel' {
  interface PluginSetupContext<TConfig = unknown> {
    addTool<TInput = unknown, TResult = unknown>(
      localName: string,
      definition: AgentToolDefinition<TInput, TResult, TConfig, string | undefined>,
    ): void;
  }
}

/**
 * Define an Agent tool together with its approval and invocation boundaries.
 * Runtime policy remains authoritative even when a definition requests broad access.
 *
 * @public
 * @experimental
 */
type AgentToolAuthoringDefinition<TInput, TResult, TConfig> =
  | (Omit<
      AgentToolDefinition<TInput, TResult, TConfig, undefined>,
      '$feature' | 'requiresApproval'
    > & { readonly requiresApproval?: ToolApproval })
  | {
      [TAdapter in RegisteredAdapterName]: Omit<
        AgentToolDefinition<TInput, TResult, TConfig, TAdapter>,
        '$feature' | 'requiresApproval'
      > & {
        readonly adapter: TAdapter;
        readonly requiresApproval?: ToolApproval;
      }
    }[RegisteredAdapterName];

/**
 * Returned by `defineAgentTool.withConfig<Config>()`: the plugin config type is fixed, while the
 * input (from an executable `inputSchema`, or given explicitly) and the result stay generic.
 *
 * @public
 * @experimental
 */
export type AgentToolDefiner<TConfig> = <TInput = unknown, TResult = unknown>(
  definition: AgentToolAuthoringDefinition<TInput, TResult, TConfig>,
) => Readonly<AgentToolDefinition<TInput, TResult, TConfig, string | undefined>>;

/** Options accepted by the `defineAgentTool(description, execute, options?)` shorthand. */
export type AgentToolShorthandOptions<
  TInput = unknown,
  TResult = unknown,
  TConfig = unknown,
  TAdapter extends string | undefined = undefined,
> = Omit<
  AgentToolDefinition<TInput, TResult, TConfig, TAdapter>,
  '$feature' | 'description' | 'execute' | 'requiresApproval'
> & {
  readonly requiresApproval?: ToolApproval;
};

/** Options accepted by the `defineAgentTool(description, inputSchema, execute, options?)` shorthand. */
export type AgentToolSchemaShorthandOptions<
  TInput = unknown,
  TResult = unknown,
  TConfig = unknown,
  TAdapter extends string | undefined = undefined,
> = Omit<
  AgentToolDefinition<TInput, TResult, TConfig, TAdapter>,
  '$feature' | 'description' | 'inputSchema' | 'execute' | 'requiresApproval'
> & {
  readonly requiresApproval?: ToolApproval;
};

export function defineAgentTool<
  TInput = unknown,
  TResult = unknown,
  TConfig = unknown,
  TAdapter extends RegisteredAdapterName = never,
>(
  description: string,
  inputSchema: ToolInputSchema<TInput>,
  execute: (
    input: TInput,
    context: ToolExecutionContext<TConfig, TAdapter>,
  ) => TResult | Promise<TResult>,
  options: AgentToolSchemaShorthandOptions<TInput, TResult, TConfig, TAdapter> & { readonly adapter: TAdapter },
): Readonly<AgentToolDefinition<TInput, TResult, TConfig, string | undefined>>;
export function defineAgentTool<
  TInput = unknown,
  TResult = unknown,
  TConfig = unknown,
>(
  description: string,
  inputSchema: ToolInputSchema<TInput>,
  execute: (
    input: TInput,
    context: ToolExecutionContext<TConfig, undefined>,
  ) => TResult | Promise<TResult>,
  options?: AgentToolSchemaShorthandOptions<TInput, TResult, TConfig, undefined>,
): Readonly<AgentToolDefinition<TInput, TResult, TConfig, string | undefined>>;
export function defineAgentTool<
  TInput = unknown,
  TResult = unknown,
  TConfig = unknown,
  TAdapter extends RegisteredAdapterName = never,
>(
  description: string,
  execute: (
    input: TInput,
    context: ToolExecutionContext<TConfig, TAdapter>,
  ) => TResult | Promise<TResult>,
  options: AgentToolShorthandOptions<TInput, TResult, TConfig, TAdapter> & { readonly adapter: TAdapter },
): Readonly<AgentToolDefinition<TInput, TResult, TConfig, string | undefined>>;
export function defineAgentTool<
  TInput = unknown,
  TResult = unknown,
  TConfig = unknown,
>(
  description: string,
  execute: (
    input: TInput,
    context: ToolExecutionContext<TConfig, undefined>,
  ) => TResult | Promise<TResult>,
  options?: AgentToolShorthandOptions<TInput, TResult, TConfig, undefined>,
): Readonly<AgentToolDefinition<TInput, TResult, TConfig, string | undefined>>;
export function defineAgentTool<
  TInput = unknown,
  TResult = unknown,
  TConfig = unknown,
>(
  definition: AgentToolAuthoringDefinition<TInput, TResult, TConfig>,
): Readonly<AgentToolDefinition<TInput, TResult, TConfig, string | undefined>>;
export function defineAgentTool<
  TInput = unknown,
  TResult = unknown,
  TConfig = unknown,
>(
  first: unknown,
  second?: unknown,
  third?: unknown,
  fourth?: unknown,
): Readonly<AgentToolDefinition<TInput, TResult, TConfig, string | undefined>> {
  const definition = normalizeDefineAgentToolArgs(first, second, third, fourth) as AgentToolAuthoringDefinition<TInput, TResult, TConfig>;
  if (typeof definition.description !== 'string' || !definition.description.trim()) throw new TypeError('Agent Tool description cannot be empty');
  if (definition.minimalDescription !== undefined && (typeof definition.minimalDescription !== 'string' || !definition.minimalDescription.trim())) {
    throw new TypeError('Agent Tool minimalDescription must be a non-empty string');
  }
  if (typeof definition.execute !== 'function') {
    throw new TypeError('Agent Tool execute must be a function');
  }
  if (definition.inputSchema !== undefined && !isToolInputSchema(definition.inputSchema)) {
    throw new TypeError('Agent Tool inputSchema must be an object JSON Schema or executable schema');
  }
  const adapter = (definition as { readonly adapter?: unknown }).adapter;
  if (adapter !== undefined
    && (typeof adapter !== 'string' || adapter.trim() === '')) {
    throw new TypeError('Agent Tool adapter must be a non-empty string');
  }
  if (typeof adapter === 'string' && definition.platforms
    && (definition.platforms.length !== 1 || definition.platforms[0] !== adapter)) {
    throw new TypeError('Agent Tool adapter and platforms must select the same single adapter');
  }
  const requiresApproval = definition.requiresApproval ?? 'on-risk';
  if (requiresApproval !== 'never' && requiresApproval !== 'on-risk'
    && requiresApproval !== 'once' && requiresApproval !== 'always' && requiresApproval !== 'human') {
    throw new TypeError(`Invalid Agent Tool requiresApproval: ${String(requiresApproval)}`);
  }
  if (definition.risk !== undefined && !isToolRisk(definition.risk)) {
    throw new TypeError(`Invalid Agent Tool risk: ${String(definition.risk)}`);
  }
  if (definition.riskCategory !== undefined && !isToolRiskCategory(definition.riskCategory)) {
    throw new TypeError(`Invalid Agent Tool riskCategory: ${String(definition.riskCategory)}`);
  }
  validateStringList('platforms', definition.platforms);
  validateStringList('requiresCapabilities', definition.requiresCapabilities);
  validateStringList('currentConversationBotRoles', definition.currentConversationBotRoles);
  assertPermitField(definition, 'permissions', 'Agent Tool');
  validateStringList('permissions', definition.permissions);
  for (const [index, permit] of (definition.permissions ?? []).entries()) {
    const replacement = removedPermitReplacement(permit);
    if (replacement) throw new TypeError(`Agent Tool permissions[${index}] ${JSON.stringify(permit)} was removed (ADR 0056); use ${replacement}`);
  }
  validateStringList('tags', definition.tags);
  validateStringList('keywords', definition.keywords);
  if (definition.scopes !== undefined && !Array.isArray(definition.scopes)) {
    throw new TypeError('Agent Tool scopes must be an array');
  }
  if (definition.alwaysLoaded !== undefined && typeof definition.alwaysLoaded !== 'boolean') {
    throw new TypeError('Agent Tool alwaysLoaded must be a boolean');
  }
  if (definition.readOnly !== undefined && typeof definition.readOnly !== 'boolean') {
    throw new TypeError('Agent Tool readOnly must be a boolean');
  }
  if (definition.isAvailable !== undefined && typeof definition.isAvailable !== 'function') {
    throw new TypeError('Agent Tool isAvailable must be a function');
  }
  if (definition.scopes?.some((scope) => scope !== 'private' && scope !== 'group' && scope !== 'channel')) {
    throw new TypeError('Agent Tool scopes must be private, group, or channel');
  }
  return Object.freeze({
    ...definition,
    platforms: freezeList(typeof adapter === 'string' ? [adapter] : definition.platforms),
    requiresCapabilities: freezeList(definition.requiresCapabilities),
    scopes: freezeList(definition.scopes),
    currentConversationBotRoles: freezeList(definition.currentConversationBotRoles),
    permissions: freezeList(definition.permissions),
    tags: freezeList(definition.tags),
    keywords: freezeList(definition.keywords),
    $feature: toolBrand,
    requiresApproval,
  }) as Readonly<AgentToolDefinition<TInput, TResult, TConfig, string | undefined>>;
}

function normalizeDefineAgentToolArgs(
  first: unknown,
  second: unknown,
  third: unknown,
  fourth: unknown,
): Record<string, unknown> {
  if (typeof first === 'string') {
    if (typeof third === 'function') {
      if (fourth !== undefined && (!fourth || typeof fourth !== 'object' || Array.isArray(fourth))) {
        throw new TypeError('Agent Tool options must be an object');
      }
      const opts = (fourth ?? {}) as Record<string, unknown>;
      if (opts.description !== undefined || opts.inputSchema !== undefined || opts.execute !== undefined) {
        throw new TypeError('Agent Tool shorthand options must not declare description, inputSchema, or execute');
      }
      return {
        ...opts,
        description: first,
        inputSchema: second,
        execute: third,
      };
    }
    if (typeof second === 'function' && !isToolInputSchema(second)) {
      if (fourth !== undefined) {
        throw new TypeError('Agent Tool shorthand (description, execute, options?) accepts at most 3 arguments');
      }
      if (third !== undefined && (!third || typeof third !== 'object' || Array.isArray(third))) {
        throw new TypeError('Agent Tool options must be an object');
      }
      const opts = (third ?? {}) as Record<string, unknown>;
      if (opts.description !== undefined || opts.execute !== undefined) {
        throw new TypeError('Agent Tool shorthand options must not declare description or execute');
      }
      return {
        ...opts,
        description: first,
        execute: second,
      };
    }
    throw new TypeError('Agent Tool execute must be a function');
  }
  if (!first || typeof first !== 'object' || Array.isArray(first)) {
    throw new TypeError('Agent Tool definition must be an object or (description, [inputSchema,] execute, options?)');
  }
  return first as Record<string, unknown>;
}

/**
 * Fix the plugin config type first, then define the tool.
 *
 * ```ts
 * export default defineAgentTool.withConfig<Config>()<{ city: string }>({
 *   description: 'Weather', inputSchema: { ... },
 *   execute({ city }, { config }) { ... },
 * })
 * ```
 *
 * `defineAgentTool<Input, Result, Config>({...})` keeps working. A property rather than a
 * `defineAgentTool()` overload, so passing `defineAgentTool` as a value keeps one signature.
 */
defineAgentTool.withConfig = function withConfig<TConfig = unknown>(): AgentToolDefiner<TConfig> {
  return (definition) => defineAgentTool(definition);
};

/** @internal Runtime validation for convention-discovered modules. */
export function parseAgentToolDefinition(
  value: unknown,
  context?: import('@zhin.js/kernel').ValidationContext,
): AgentToolDefinition {
  if (!value || typeof value !== 'object') throw invalidTool();
  const definition = value as Partial<AgentToolDefinition>;
  if (
    definition.$feature !== toolBrand
    || typeof definition.description !== 'string'
    || !definition.description.trim()
    || typeof definition.execute !== 'function'
    || (definition.inputSchema !== undefined && !isToolInputSchema(definition.inputSchema))
    || !validAdapterName((definition as { readonly adapter?: unknown }).adapter)
    || (definition.requiresApproval !== 'never'
      && definition.requiresApproval !== 'on-risk'
      && definition.requiresApproval !== 'once'
      && definition.requiresApproval !== 'always' && definition.requiresApproval !== 'human')
    || !validStringList(definition.platforms)
    || !validStringList((definition as { requiresCapabilities?: readonly string[] }).requiresCapabilities)
    || !validStringList(definition.currentConversationBotRoles)
    || !validStringList(definition.permissions)
    || !validStringList(definition.tags)
    || !validStringList(definition.keywords)
    || (definition.scopes !== undefined && !Array.isArray(definition.scopes))
    || (definition.scopes?.some((scope) => scope !== 'private' && scope !== 'group' && scope !== 'channel') ?? false)
    || (definition.hidden !== undefined && typeof definition.hidden !== 'boolean')
    || (definition.alwaysLoaded !== undefined && typeof definition.alwaysLoaded !== 'boolean')
    || (definition.readOnly !== undefined && typeof definition.readOnly !== 'boolean')
    || (definition.isAvailable !== undefined && typeof definition.isAvailable !== 'function')
    || (definition.risk !== undefined && !isToolRisk(definition.risk))
    || (definition.riskCategory !== undefined && !isToolRiskCategory(definition.riskCategory))
  ) throw invalidTool();
  const placement = context?.localName
    ? placementFromLocalName(context.localName)
    : undefined;
  return placement
    ? Object.freeze({ ...definition, hidden: true, placement }) as AgentToolDefinition
    : definition as AgentToolDefinition;
}

function placementFromLocalName(localName: string): ToolPlacement | undefined {
  const [first, second, third, fourth] = localName.split('/');
  const segmentCount = localName.split('/').length;
  if (first === 'agent' && third === 'skill' && segmentCount === 5 && second && fourth) {
    return Object.freeze({ kind: 'agent-skill', agent: second, skill: fourth });
  }
  if (first === 'agent' && segmentCount === 3 && second) {
    return Object.freeze({ kind: 'agent', agent: second });
  }
  if (first === 'skill' && segmentCount === 3 && second) {
    return Object.freeze({ kind: 'skill', skill: second });
  }
  return undefined;
}

function validateStringList(name: string, values: readonly string[] | undefined): void {
  if (!validStringList(values)) throw new TypeError(`Agent Tool ${name} must contain non-empty strings`);
}

function validStringList(values: readonly string[] | undefined): boolean {
  return values === undefined
    || (Array.isArray(values) && values.every((value) => typeof value === 'string' && value.trim() !== ''));
}

function freezeList<T>(values: readonly T[] | undefined): readonly T[] | undefined {
  return values ? Object.freeze([...values]) : undefined;
}

function invalidTool(): TypeError {
  return new TypeError('Tool module must default-export defineAgentTool(...)');
}

function validAdapterName(adapter: unknown): boolean {
  return adapter === undefined || (typeof adapter === 'string' && adapter.trim() !== '');
}

function isToolRisk(value: unknown): value is ToolRisk {
  return value === 'dangerous' || value === 'safe';
}

function isToolRiskCategory(value: unknown): value is ToolRiskCategory {
  return value === 'member' || value === 'publish' || value === 'funds' || value === 'identity';
}
