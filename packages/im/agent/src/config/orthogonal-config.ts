import type { VenueDefinition } from '@zhin.js/core';
import type { AgentCeiling, BudgetAmounts, RemoteAuthorityCeiling } from '@zhin.js/harness';
import type {
  AmbientEngagementConfig,
  ModelHarnessConfig,
  ProviderResilienceConfig,
  QueueMode,
  RateLimitConfig,
  SceneEventWakeConfig,
} from '@zhin.js/ai';
import type { ToolBudgetSettings } from '../core/turn-progress.js';
import type { UsageQuotaSettings } from '../security/usage-quota.js';
import type { DeferredToolsConfig } from '../tool-catalog/types.js';
import type { AgentStartupConfig, McpToolPermitConfig } from './agent-startup.js';
import type { AgentHostAIConfig, ExternalPeerConfig } from '../plugin-runtime/host/config.js';
import type { AgentBindingConfig } from './types.js';
import type {
  CompactionConfig,
  ExecApprovalMode,
  MailboxConfig,
  ModelSizeHint,
  ScheduleDomainConfig,
  ZhinAgentConfig,
} from './zhin-agent-config.js';
import { findDeprecatedAgentConfigKeys } from './deprecated-agent-keys.js';
import { findDeprecatedAgentBindingKeys } from './deprecated-agent-binding-keys.js';

// ============================================================================
// Layer 1 & Layer 2 Orthogonal AI Config Schema
// ============================================================================

export type OrthogonalProviderProtocol =
  | 'openai-chat'
  | 'openai-responses'
  | 'anthropic'
  | 'google'
  | 'deepseek'
  | 'minimax'
  | 'ollama'
  | 'openai-compatible'
  | (string & {});

/** Flat Layer-1 provider entry (`providers.<alias>`). */
export interface OrthogonalProviderEntry {
  readonly apiKey?: string;
  readonly baseUrl?: string;
  readonly protocol: OrthogonalProviderProtocol;
  readonly account?: string;
  readonly auth?: 'api-key' | 'oauth' | 'none';
  readonly models?: readonly string[];
}

/** Single model reference (`provider/model`) or ordered primary + fallback chain. */
export type ModelRefOrChain = string | readonly string[];

export interface OrthogonalVoiceModelsConfig {
  readonly stt?: ModelRefOrChain;
  readonly tts?: ModelRefOrChain;
}

export interface OrthogonalModelsOverrides {
  readonly summary?: ModelRefOrChain;
  readonly ambient?: ModelRefOrChain;
  readonly agents?: Readonly<Record<string, ModelRefOrChain>>;
  readonly adapters?: Readonly<Record<string, ModelRefOrChain>>;
  readonly endpoints?: Readonly<Record<string, ModelRefOrChain>>;
  readonly scenes?: Readonly<Record<string, ModelRefOrChain>>;
  readonly decisions?: Readonly<Record<string, ModelRefOrChain>>;
  readonly [scopedKey: string]:
    | ModelRefOrChain
    | Readonly<Record<string, ModelRefOrChain>>
    | undefined;
}

export interface OrthogonalModelsConfig {
  readonly chat?: ModelRefOrChain;
  readonly fast?: ModelRefOrChain;
  readonly vision?: ModelRefOrChain;
  readonly image?: ModelRefOrChain;
  readonly voice?: ModelRefOrChain | OrthogonalVoiceModelsConfig;
  readonly overrides?: OrthogonalModelsOverrides;
}

export interface OrthogonalPersonaConfig {
  readonly name?: string;
  readonly style?: string;
  readonly language?: string;
  readonly instructions?: string;
}

export type OrthogonalAmbientLevel = 'off' | 'subtle' | 'active';

export interface OrthogonalTriggersConfig {
  readonly enabled?: boolean;
  readonly ambient?: OrthogonalAmbientLevel;
  readonly mentionOnly?: boolean;
  readonly respondToAt?: boolean;
  readonly keywords?: readonly string[];
}

export type OrthogonalMemoryMode = 'off' | 'session' | 'standard' | 'full';

export interface OrthogonalMemoryConfig {
  readonly mode?: OrthogonalMemoryMode;
}

export type OrthogonalSecurityProfile = 'strict' | 'balanced' | 'developer';
export type OrthogonalSecurityApproval = 'auto' | 'ask' | 'deny';

export interface OrthogonalSecurityConfig {
  readonly profile?: OrthogonalSecurityProfile;
  readonly approval?: OrthogonalSecurityApproval;
  readonly allow?: readonly string[];
  readonly allowedTools?: readonly string[];
  readonly deny?: readonly string[];
}

export interface OrthogonalMcpAgentBinding {
  readonly name: string;
  readonly permit?: McpToolPermitConfig;
}

export interface OrthogonalMcpServerEntry {
  readonly name: string;
  readonly transport: 'stdio' | 'streamable-http' | 'sse';
  readonly url?: string;
  readonly command?: string;
  readonly args?: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  readonly headers?: Readonly<Record<string, string>>;
  readonly permit?: McpToolPermitConfig;
  readonly agents?: readonly (string | OrthogonalMcpAgentBinding)[];
}

export type OrthogonalMcpEntryInput = Omit<OrthogonalMcpServerEntry, 'name'> & {
  readonly name?: string;
};

export type OrthogonalMcpConfig =
  | readonly OrthogonalMcpServerEntry[]
  | Readonly<Record<string, OrthogonalMcpEntryInput>>;

export type OrthogonalImPeer = string | ExternalPeerConfig;

export interface A2aPeerAuthConfig {
  readonly type?: 'bearer' | 'apiKey' | 'none';
  readonly token?: string;
  readonly headerName?: string;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface OrthogonalA2aPeerConfig {
  readonly id: string;
  readonly url: string;
  readonly rpcUrl?: string;
  readonly auth?: A2aPeerAuthConfig | string;
  readonly authorityCeiling?: AgentCeiling | RemoteAuthorityCeiling;
  readonly budgetCeiling?: Partial<BudgetAmounts>;
  readonly agentCard?: Readonly<Record<string, unknown>>;
  readonly agentCardPath?: string;
  readonly timeoutMs?: number;
  readonly cardCacheTtlMs?: number;
}

export interface OrthogonalA2aConfig {
  readonly peers?: readonly OrthogonalA2aPeerConfig[];
}

// ── Layer 2 (`advanced`, all optional and omitted by default) ───────────────

export interface OrthogonalAdvancedBudgetConfig {
  readonly maxIterations?: number;
  readonly maxSubagentIterations?: number;
  readonly timeoutMs?: number;
  readonly maxTools?: number;
  readonly toolBudget?: Partial<ToolBudgetSettings>;
  readonly usageQuota?: Partial<UsageQuotaSettings>;
  readonly rateLimit?: RateLimitConfig;
  readonly schedule?: ScheduleDomainConfig;
  readonly toolExecution?: 'parallel' | 'sequential' | 'tiered';
  readonly deferredTools?: DeferredToolsConfig;
  readonly reactions?: { readonly cooldownMs?: number; readonly probability?: number };
}

export interface OrthogonalAmbientTuningConfig
  extends Omit<AmbientEngagementConfig, 'mode'> {
  readonly mode?: 'active' | 'shadow';
  readonly compare?: string;
  readonly timeoutMs?: number;
}

export interface OrthogonalAdvancedQueueConfig {
  readonly mailbox?: MailboxConfig;
  readonly steeringMode?: QueueMode;
  readonly followUpMode?: QueueMode;
  readonly triggerPrefixes?: readonly string[];
  readonly ignorePrefixes?: readonly string[];
  readonly respondToPrivate?: boolean;
  readonly triggerTimeoutMs?: number;
  readonly thinkingMessage?: string;
  readonly errorTemplate?: string;
  readonly ambientTuning?: OrthogonalAmbientTuningConfig;
  readonly sceneEvents?: SceneEventWakeConfig;
}

export interface OrthogonalAdvancedResilienceConfig {
  readonly providerResilience?: ProviderResilienceConfig;
  readonly modelHarness?: ModelHarnessConfig;
  readonly modelSizeHint?: ModelSizeHint | '';
  readonly skillInstructionMaxChars?: number;
  readonly promptCache?: boolean;
  readonly promptCacheRetention?: 'in_memory' | '24h';
  readonly promptCacheKeyPrefix?: string;
}

export interface OrthogonalAdvancedContextConfig {
  readonly enabled?: boolean;
  readonly maxRecentMessages?: number;
  readonly historyTokens?:
    | number
    | string
    | { readonly group?: number | string; readonly private?: number | string; readonly masterPrivate?: number | string };
  readonly summaryThreshold?: number;
  readonly keepAfterSummary?: number;
  readonly maxContextTokens?: number;
  readonly summaryPrompt?: string;
  readonly contextTokens?: number;
  readonly maxHistoryShare?: number;
  readonly contextTailMessageLimit?: number;
  readonly compaction?: CompactionConfig;
  readonly contextPaths?: readonly string[];
  readonly systemPromptMaxChars?: number;
  readonly toneAwareness?: boolean;
  readonly sessions?: AgentStartupConfig['sessions'];
  readonly knowledge?: AgentStartupConfig['knowledge'];
  readonly multimodal?: AgentStartupConfig['multimodal'];
  readonly memoryBudgets?: NonNullable<AgentStartupConfig['memory']>['budgets'];
  readonly semanticRecall?: NonNullable<NonNullable<AgentStartupConfig['memory']>['semantic']>['recall'];
  readonly semanticAutoConsolidate?: boolean;
}

export interface OrthogonalAdvancedDebugConfig {
  readonly phaseTrace?: boolean;
  readonly promptTrace?: boolean;
  readonly promptTraceVerbose?: boolean;
  readonly recordRequestBodies?: boolean;
  readonly gitStatus?: boolean;
  readonly thinkingPreview?: boolean;
  readonly thinkingPreviewMaxLength?: number;
  readonly outputSchema?: boolean | 'segments' | Record<string, unknown>;
  readonly usageRetentionDays?: number;
  readonly auditRetentionDays?: number;
}

export interface OrthogonalAdvancedConfig {
  readonly budget?: OrthogonalAdvancedBudgetConfig;
  readonly queue?: OrthogonalAdvancedQueueConfig;
  readonly resilience?: OrthogonalAdvancedResilienceConfig;
  readonly context?: OrthogonalAdvancedContextConfig;
  readonly debug?: OrthogonalAdvancedDebugConfig;
}

/**
 * Clean Orthogonal AI Configuration Schema:
 * - Layer 1: intuitive top-level sections (`providers`, `models`, `persona`, `triggers`,
 *   `memory`, `security`, `mcp`, `venues`, `imPeers`, `a2a`).
 * - Layer 2: optional `advanced` tuning (`budget`, `queue`, `resilience`, `context`, `debug`).
 */
export interface OrthogonalAiConfig {
  readonly providers?: Readonly<Record<string, OrthogonalProviderEntry>>;
  readonly models?: OrthogonalModelsConfig;
  readonly persona?: OrthogonalPersonaConfig;
  readonly triggers?: OrthogonalTriggersConfig;
  readonly memory?: OrthogonalMemoryConfig;
  readonly security?: OrthogonalSecurityConfig;
  readonly mcp?: OrthogonalMcpConfig;
  readonly venues?: readonly VenueDefinition[];
  readonly imPeers?: readonly OrthogonalImPeer[];
  readonly a2a?: OrthogonalA2aConfig;
  readonly advanced?: OrthogonalAdvancedConfig;
}

// ── Deprecation & Expansion Contracts ───────────────────────────────────────

export type ConfigDeprecationSeverity = 'deprecated' | 'migrated' | 'removed';

export interface ConfigDeprecationNotice {
  readonly path: string;
  readonly replacement?: string;
  readonly reason: string;
  readonly severity: ConfigDeprecationSeverity;
}

export interface NormalizeAiConfigResult {
  readonly config: OrthogonalAiConfig;
  readonly deprecations: readonly ConfigDeprecationNotice[];
  readonly preservedLegacyKeys: readonly string[];
}

export interface ExpandedA2aMailboxPeerConfig {
  readonly actor: string;
  readonly url: string;
  readonly token?: string;
  readonly secret?: string;
  readonly timeoutMs?: number;
  readonly authorityCeiling?: AgentCeiling | RemoteAuthorityCeiling;
}

export interface ExpandedAiConfig {
  readonly root: {
    readonly locale?: string;
    readonly ai: AgentHostAIConfig;
    readonly speech?: {
      readonly stt?: Readonly<Record<string, unknown>>;
      readonly tts?: Readonly<Record<string, unknown>>;
    };
    readonly a2a?: {
      readonly peers?: readonly OrthogonalA2aPeerConfig[];
      readonly mailbox?: {
        readonly peers?: readonly ExpandedA2aMailboxPeerConfig[];
      };
    };
  };
  readonly ai: AgentHostAIConfig;
  readonly agent: ZhinAgentConfig;
  readonly aiPlan?: Readonly<Record<string, unknown>>;
}

// ============================================================================
// Constants & Small Pure Helpers
// ============================================================================

const DEFAULT_SUBTLE_MIN_CONFIDENCE = 0.85;
const DEFAULT_ACTIVE_MIN_CONFIDENCE = 0.65;
const SUBTLE_CONFIDENCE_CUTOFF = 0.75;
const DEFAULT_TRIGGER_PREFIXES = ['#', 'AI:'] as const;
const ENV_VAR_REF_RE = /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/u;

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return value as UnknownRecord;
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function asBoolean(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true') return true;
    if (normalized === 'false') return false;
  }
  return undefined;
}

function asFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value
    .map((entry) => asNonEmptyString(entry))
    .filter((entry): entry is string => entry !== undefined);
  return items;
}

function dedupeStrings(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of values) {
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function compactRecord<T extends Record<string, unknown>>(input: T): Partial<T> | undefined {
  const entries = Object.entries(input).filter(([, value]) => {
    if (value === undefined) return false;
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      return Object.keys(value).length > 0;
    }
    return true;
  });
  if (entries.length === 0) return undefined;
  return Object.fromEntries(entries) as Partial<T>;
}

function sameStringArray(a: readonly string[] | undefined, b: readonly string[]): boolean {
  if (!a || a.length !== b.length) return false;
  return a.every((value, index) => value === b[index]);
}

function toModelRefOrChain(primary: string | undefined, fallbacks?: readonly string[]): ModelRefOrChain | undefined {
  if (!primary) return undefined;
  const chain = dedupeStrings([primary, ...(fallbacks ?? [])]);
  if (chain.length === 0) return undefined;
  return chain.length === 1 ? chain[0] : chain;
}

function toModelChainArray(value: ModelRefOrChain | undefined): string[] {
  if (!value) return [];
  if (typeof value === 'string') {
    const ref = asNonEmptyString(value);
    return ref ? [ref] : [];
  }
  return dedupeStrings(value.map((item) => item));
}

function splitModelRef(ref: string): { readonly provider?: string; readonly model: string } {
  const slash = ref.indexOf('/');
  if (slash > 0) {
    return { provider: ref.slice(0, slash), model: ref.slice(slash + 1) };
  }
  const colon = ref.indexOf(':');
  if (colon > 0) {
    return { provider: ref.slice(0, colon), model: ref.slice(colon + 1) };
  }
  return { model: ref };
}

function formatProviderModelRef(provider: string | undefined, model: string | undefined): string | undefined {
  const cleanModel = asNonEmptyString(model);
  if (!cleanModel) return undefined;
  const cleanProvider = asNonEmptyString(provider);
  if (!cleanProvider) return cleanModel;
  return cleanModel.startsWith(`${cleanProvider}/`) ? cleanModel : `${cleanProvider}/${cleanModel}`;
}

function isOpenAiApiBaseUrl(baseUrl: string | undefined): boolean {
  if (!baseUrl) return true;
  try {
    return new URL(baseUrl).hostname.toLowerCase() === 'api.openai.com';
  } catch {
    return false;
  }
}

function normalizeProtocol(rawProtocol: string | undefined, driverOrSdk: string | undefined): OrthogonalProviderProtocol {
  const proto = asNonEmptyString(rawProtocol);
  const driver = asNonEmptyString(driverOrSdk);
  if (proto === 'anthropic-messages') {
    if (driver === 'claude-subscription') return 'claude-subscription';
    return 'anthropic';
  }
  if (proto === 'google-generate-content') return 'google';
  if (proto === 'openai-chat') {
    if (driver === 'cloudflare') return 'cloudflare';
    if (driver === 'openai-compatible') return 'openai-compatible';
    if (driver === 'deepseek') return 'deepseek';
    if (driver === 'ollama') return 'ollama';
    return 'openai-chat';
  }
  if (proto) return proto;
  if (driver === 'openai') return 'openai-chat';
  if (driver === 'claude-subscription') return 'claude-subscription';
  if (driver === 'anthropic') return 'anthropic';
  if (driver === 'codex-subscription') return 'codex-responses';
  if (driver === 'antigravity') return 'antigravity-generate-content';
  if (driver === 'cloudflare') return 'cloudflare';
  if (driver === 'google') return 'google';
  if (driver === 'codex' || driver === 'opencode-go' || driver === 'opencode-zen') return 'openai-responses';
  return driver ?? 'openai-compatible';
}

function expandDriverAndProtocol(protocol: OrthogonalProviderProtocol, baseUrl?: string): {
  readonly driver: string;
  readonly modelProtocol: string;
} {
  switch (protocol) {
    case 'codex-responses':
      return { driver: 'codex-subscription', modelProtocol: 'codex-responses' };
    case 'antigravity-generate-content':
      return { driver: 'antigravity', modelProtocol: 'antigravity-generate-content' };
    case 'antigravity-images':
      return { driver: 'antigravity', modelProtocol: 'antigravity-images' };
    case 'claude-subscription':
      return { driver: 'claude-subscription', modelProtocol: 'anthropic-messages' };
    case 'cloudflare':
      return { driver: 'cloudflare', modelProtocol: 'openai-chat' };
    case 'cloudflare-images':
      return { driver: 'cloudflare', modelProtocol: 'cloudflare-images' };
    case 'openai-responses':
      return { driver: 'openai', modelProtocol: 'openai-responses' };
    case 'anthropic':
    case 'anthropic-messages':
      return { driver: 'anthropic', modelProtocol: 'anthropic-messages' };
    case 'google':
    case 'google-generate-content':
      return { driver: 'google', modelProtocol: 'google-generate-content' };
    case 'deepseek':
      return { driver: 'deepseek', modelProtocol: 'openai-chat' };
    case 'minimax':
      return { driver: 'minimax', modelProtocol: 'anthropic-messages' };
    case 'ollama':
      return { driver: 'ollama', modelProtocol: 'openai-chat' };
    case 'openai-compatible':
      return { driver: 'openai-compatible', modelProtocol: 'openai-chat' };
    case 'openai-chat':
      return {
        driver: baseUrl && !isOpenAiApiBaseUrl(baseUrl) ? 'openai-compatible' : 'openai',
        modelProtocol: 'openai-chat',
      };
    default:
      return { driver: protocol, modelProtocol: protocol };
  }
}

// ============================================================================
// Normalization Helpers (Legacy zhin.config.yml + ai.plan.yml -> Orthogonal)
// ============================================================================

interface PlanProviderResolution {
  readonly providers: Record<string, OrthogonalProviderEntry>;
  readonly profileToModelRef: Map<string, string>;
}

function normalizeLegacyAiPlanProviders(
  plan: UnknownRecord | undefined,
  deprecations: ConfigDeprecationNotice[],
): PlanProviderResolution {
  const providers: Record<string, OrthogonalProviderEntry> = {};
  const profileToModelRef = new Map<string, string>();
  if (!plan) return { providers, profileToModelRef };

  const services = asRecord(plan.services) ?? {};
  const accounts = asRecord(plan.accounts) ?? {};
  const profiles = asRecord(plan.profiles) ?? {};

  const accountsByService = new Map<string, Array<{ alias: string; raw: UnknownRecord }>>();
  for (const [accountAlias, rawAccount] of Object.entries(accounts)) {
    const account = asRecord(rawAccount);
    const serviceAlias = asNonEmptyString(account?.service);
    if (!account || !serviceAlias) continue;
    const list = accountsByService.get(serviceAlias) ?? [];
    list.push({ alias: accountAlias, raw: account });
    accountsByService.set(serviceAlias, list);
  }

  const accountToProviderKey = new Map<string, string>();

  for (const [serviceAlias, rawService] of Object.entries(services)) {
    const service = asRecord(rawService);
    if (!service) continue;
    const driver = typeof service.driver === 'string'
      ? asNonEmptyString(service.driver)
      : asNonEmptyString(asRecord(service.driver)?.id);
    const options = asRecord(service.options);
    const baseUrl = asNonEmptyString(options?.baseUrl) ?? asNonEmptyString(options?.host);
    const rawModels = asRecord(service.models);
    const modelIds = rawModels ? Object.keys(rawModels) : [];
    const firstModel = rawModels && modelIds[0] ? asRecord(rawModels[modelIds[0]]) : undefined;
    const protocol = normalizeProtocol(asNonEmptyString(firstModel?.protocol), driver);
    const linkedAccounts = accountsByService.get(serviceAlias) ?? [];

    if (linkedAccounts.length === 0) {
      providers[serviceAlias] = compactRecord({
        protocol,
        baseUrl,
        ...(modelIds.length > 0 ? { models: modelIds } : {}),
      }) as OrthogonalProviderEntry;
      continue;
    }

    for (const [index, linked] of linkedAccounts.entries()) {
      const providerKey = linkedAccounts.length === 1
        ? serviceAlias
        : index === 0 && linked.alias === serviceAlias
          ? serviceAlias
          : linked.alias;
      accountToProviderKey.set(linked.alias, providerKey);
      const auth = asRecord(linked.raw.auth);
      const method = asNonEmptyString(auth?.method);
      const apiKey = method === 'api-key' ? asNonEmptyString(auth?.source) : undefined;
      const accountField =
        method === 'oauth' && linked.alias === providerKey
          ? 'oauth'
          : linked.alias !== providerKey
            ? linked.alias
            : undefined;
      const authField = method === 'oauth' && linked.alias !== providerKey ? 'oauth' : undefined;
      providers[providerKey] = compactRecord({
        protocol,
        apiKey,
        baseUrl,
        account: accountField,
        auth: authField,
        ...(modelIds.length > 0 ? { models: modelIds } : {}),
      }) as OrthogonalProviderEntry;
    }
  }

  for (const [profileAlias, rawProfile] of Object.entries(profiles)) {
    const profile = asRecord(rawProfile);
    if (!profile) continue;
    const accountAlias = asNonEmptyString(profile.account);
    const model = asNonEmptyString(profile.model);
    const providerKey = accountAlias ? accountToProviderKey.get(accountAlias) ?? accountAlias : undefined;
    const ref = formatProviderModelRef(providerKey, model);
    if (ref) profileToModelRef.set(profileAlias, ref);
  }

  if (Object.keys(services).length > 0 || Object.keys(accounts).length > 0 || Object.keys(profiles).length > 0 || plan.purposes !== undefined) {
    deprecations.push({
      path: 'ai.plan',
      replacement: 'providers / models',
      reason: 'ai.plan.yml resources and purposes are normalized into Layer-1 providers and models.',
      severity: 'migrated',
    });
  }

  return { providers, profileToModelRef };
}

function normalizeProviders(
  ai: UnknownRecord | undefined,
  planResolution: PlanProviderResolution,
  deprecations: ConfigDeprecationNotice[],
  preserved: Set<string>,
): Record<string, OrthogonalProviderEntry> | undefined {
  const result: Record<string, OrthogonalProviderEntry> = { ...planResolution.providers };
  const rawProviders = asRecord(ai?.providers);
  if (rawProviders) {
    let sawLegacyProvider = false;
    for (const [alias, rawEntry] of Object.entries(rawProviders)) {
      const entry = asRecord(rawEntry);
      if (!entry) continue;
      const isLegacy =
        'sdk' in entry ||
        'secretRef' in entry ||
        'host' in entry ||
        'authScheme' in entry ||
        'imageGeneration' in entry ||
        'defaultModel' in entry ||
        'compat' in entry ||
        'contextCache' in entry;
      if (isLegacy) sawLegacyProvider = true;

      const protocol = normalizeProtocol(
        asNonEmptyString(entry.protocol),
        asNonEmptyString(entry.sdk),
      );
      const apiKey = asNonEmptyString(entry.apiKey) ?? asNonEmptyString(entry.secretRef);
      const baseUrl = asNonEmptyString(entry.baseUrl) ?? asNonEmptyString(entry.host);
      const account = asNonEmptyString(entry.account) ?? asNonEmptyString(entry.accountId);
      const models = asStringArray(entry.models);

      for (const extraKey of ['compat', 'contextCache', 'headers', 'providerOptions', 'sdkOptions', 'contextWindow', 'maxOutputTokens']) {
        if (extraKey in entry) preserved.add(`ai.providers.${alias}.${extraKey}`);
      }

      if (!(alias in result)) {
        result[alias] = compactRecord({
          protocol,
          apiKey,
          baseUrl,
          account,
          ...(models && models.length > 0 ? { models } : {}),
        }) as OrthogonalProviderEntry;
      }
    }
    if (sawLegacyProvider) {
      deprecations.push({
        path: 'ai.providers',
        replacement: 'providers',
        reason: 'Legacy ai.providers (sdk/host/secretRef) is replaced by Layer-1 providers with protocol/baseUrl/apiKey.',
        severity: 'migrated',
      });
    }
  }

  return Object.keys(result).length > 0 ? result : undefined;
}

function resolvePlanSelection(
  raw: unknown,
  profileToModelRef: Map<string, string>,
): ModelRefOrChain | undefined {
  if (typeof raw === 'string') {
    const alias = asNonEmptyString(raw);
    return alias ? profileToModelRef.get(alias) ?? alias : undefined;
  }
  const obj = asRecord(raw);
  if (!obj) return undefined;
  const primaryAlias = asNonEmptyString(obj.profile);
  if (!primaryAlias) return undefined;
  const primary = profileToModelRef.get(primaryAlias) ?? primaryAlias;
  const fallbacks = Array.isArray(obj.fallbacks)
    ? obj.fallbacks
      .map((item) => asNonEmptyString(item))
      .filter((item): item is string => item !== undefined)
      .map((alias) => profileToModelRef.get(alias) ?? alias)
    : undefined;
  return toModelRefOrChain(primary, fallbacks);
}

function normalizeVoiceModels(
  speech: UnknownRecord | undefined,
  existingVoice: unknown,
  preserved: Set<string>,
): OrthogonalModelsConfig['voice'] {
  if (typeof existingVoice === 'string' || Array.isArray(existingVoice)) {
    return existingVoice as ModelRefOrChain;
  }
  const existingObj = asRecord(existingVoice);
  const sttObj = asRecord(speech?.stt);
  const ttsObj = asRecord(speech?.tts);

  let stt: ModelRefOrChain | undefined =
    existingObj?.stt !== undefined ? (existingObj.stt as ModelRefOrChain) : undefined;
  if (!stt && sttObj && sttObj.enabled !== false) {
    const provider = asNonEmptyString(sttObj.provider);
    const model = asNonEmptyString(sttObj.model);
    stt = formatProviderModelRef(provider, model) ?? provider;
  }

  let tts: ModelRefOrChain | undefined =
    existingObj?.tts !== undefined ? (existingObj.tts as ModelRefOrChain) : undefined;
  if (!tts && ttsObj && ttsObj.enabled !== false) {
    const provider = asNonEmptyString(ttsObj.provider);
    const modelOrVoice =
      (asNonEmptyString(ttsObj.voice) && !asNonEmptyString(ttsObj.model)
        ? asNonEmptyString(ttsObj.voice)
        : asNonEmptyString(ttsObj.model) ?? asNonEmptyString(ttsObj.voice));
    tts = formatProviderModelRef(provider, modelOrVoice) ?? provider;
  }

  if (sttObj) {
    for (const key of ['host', 'apiKey']) {
      if (sttObj[key] !== undefined) preserved.add(`speech.stt.${key}`);
    }
  }
  if (ttsObj) {
    for (const key of ['host', 'apiKey', 'rate', 'pitch', 'edgeTtsCommand', 'region', 'subscriptionKey', 'baseUrl', 'headers', 'speed']) {
      if (ttsObj[key] !== undefined) preserved.add(`speech.tts.${key}`);
    }
    if (ttsObj.model !== undefined && ttsObj.voice !== undefined) {
      preserved.add('speech.tts.voice');
    }
  }

  if (!stt && !tts) return undefined;
  return compactRecord({ stt, tts }) as OrthogonalVoiceModelsConfig;
}

function normalizeModels(
  ai: UnknownRecord | undefined,
  agent: UnknownRecord | undefined,
  speech: UnknownRecord | undefined,
  plan: UnknownRecord | undefined,
  profileToModelRef: Map<string, string>,
  deprecations: ConfigDeprecationNotice[],
  preserved: Set<string>,
): OrthogonalModelsConfig | undefined {
  const existingModels = asRecord(ai?.models);
  const purposes = asRecord(plan?.purposes);
  const agentsMap = asRecord(ai?.agents);
  const zhinBinding = asRecord(agentsMap?.zhin);

  let chat: ModelRefOrChain | undefined = existingModels?.chat as ModelRefOrChain | undefined;
  if (!chat && purposes?.chat !== undefined && purposes.chat !== null) {
    chat = resolvePlanSelection(purposes.chat, profileToModelRef);
  }
  if (zhinBinding && (zhinBinding.provider !== undefined || zhinBinding.model !== undefined)) {
    deprecations.push({
      path: 'ai.agents.zhin.model',
      replacement: 'models.chat',
      reason: 'ai.agents.zhin.provider/model is deprecated; declare the primary conversation model under models.chat.',
      severity: 'deprecated',
    });
    if (!chat) {
      chat = formatProviderModelRef(
        asNonEmptyString(zhinBinding.provider),
        asNonEmptyString(zhinBinding.model),
      );
    }
  }
  if (agent?.chatModel !== undefined) {
    const legacyChat = asNonEmptyString(agent.chatModel);
    if (legacyChat) {
      deprecations.push({
        path: 'ai.agent.chatModel',
        replacement: 'models.chat',
        reason: 'ai.agent.chatModel is deprecated in favor of models.chat.',
        severity: 'deprecated',
      });
      if (!chat) chat = legacyChat;
    }
  }

  let fast: ModelRefOrChain | undefined = existingModels?.fast as ModelRefOrChain | undefined;
  if (!fast && purposes?.summary !== undefined && purposes.summary !== null) {
    fast = resolvePlanSelection(purposes.summary, profileToModelRef);
  }

  let vision: ModelRefOrChain | undefined = existingModels?.vision as ModelRefOrChain | undefined;
  if (!vision && purposes?.perception !== undefined && purposes.perception !== null) {
    vision = resolvePlanSelection(purposes.perception, profileToModelRef);
  }
  const perceptionInput = asRecord(asRecord(ai?.multimodal)?.perception);
  if (!vision && perceptionInput?.provider !== undefined) {
    const primary = formatProviderModelRef(
      asNonEmptyString(perceptionInput.provider),
      asNonEmptyString(perceptionInput.model),
    );
    const fallbacks = Array.isArray(perceptionInput.fallbacks)
      ? perceptionInput.fallbacks
        .map((item) => {
          const entry = asRecord(item);
          return formatProviderModelRef(asNonEmptyString(entry?.provider), asNonEmptyString(entry?.model));
        })
        .filter((item): item is string => item !== undefined)
      : undefined;
    vision = toModelRefOrChain(primary, fallbacks);
  }
  if (agent?.visionModel !== undefined) {
    const legacyVision = asNonEmptyString(agent.visionModel);
    if (legacyVision) {
      deprecations.push({
        path: 'ai.agent.visionModel',
        replacement: 'models.vision',
        reason: 'ai.agent.visionModel is deprecated; use models.vision.',
        severity: 'deprecated',
      });
      if (!vision) vision = legacyVision;
    }
  }

  let image: ModelRefOrChain | undefined = existingModels?.image as ModelRefOrChain | undefined;
  if (!image && purposes?.image !== undefined && purposes.image !== null) {
    image = resolvePlanSelection(purposes.image, profileToModelRef);
  }
  const legacyImageGen = asRecord(ai?.imageGeneration);
  if (legacyImageGen) {
    deprecations.push({
      path: 'ai.imageGeneration',
      replacement: 'models.image',
      reason: 'ai.imageGeneration is deprecated; configure image model selection under models.image.',
      severity: 'deprecated',
    });
    if (!image) {
      image = formatProviderModelRef(
        asNonEmptyString(legacyImageGen.provider),
        asNonEmptyString(legacyImageGen.defaultModel),
      );
    }
    for (const key of Object.keys(legacyImageGen)) {
      if (key !== 'provider' && key !== 'defaultModel') {
        preserved.add(`ai.imageGeneration.${key}`);
      }
    }
  }
  if (!image && asRecord(ai?.providers)) {
    for (const [alias, rawProvider] of Object.entries(asRecord(ai?.providers) ?? {})) {
      const img = asRecord(asRecord(rawProvider)?.imageGeneration);
      const imgModel = asNonEmptyString(img?.defaultModel);
      if (imgModel) {
        image = formatProviderModelRef(alias, imgModel);
        break;
      }
    }
  }

  const voice = normalizeVoiceModels(speech, existingModels?.voice, preserved);

  // Scoped overrides
  const overridesRaw: Record<string, unknown> = { ...(asRecord(existingModels?.overrides) ?? {}) };
  const overrideAgents: Record<string, ModelRefOrChain> = {
    ...(asRecord(overridesRaw.agents) as Record<string, ModelRefOrChain> | undefined),
  };
  if (purposes?.agents && asRecord(purposes.agents)) {
    for (const [key, val] of Object.entries(asRecord(purposes.agents) ?? {})) {
      const sel = resolvePlanSelection(val, profileToModelRef);
      if (sel && !(key in overrideAgents)) overrideAgents[key] = sel;
    }
  }
  if (agentsMap) {
    for (const [agentName, rawBinding] of Object.entries(agentsMap)) {
      if (agentName === 'zhin') continue;
      const binding = asRecord(rawBinding);
      if (!binding) continue;
      if (binding.provider !== undefined || binding.model !== undefined) {
        deprecations.push({
          path: `ai.agents.${agentName}.model`,
          replacement: `models.overrides.agents.${agentName}`,
          reason: `Legacy ai.agents.${agentName}.provider/model is deprecated; declare it under models.overrides.agents.${agentName}.`,
          severity: 'deprecated',
        });
        const ref = formatProviderModelRef(
          asNonEmptyString(binding.provider),
          asNonEmptyString(binding.model),
        );
        if (ref && !(agentName in overrideAgents)) overrideAgents[agentName] = ref;
      }
    }
  }
  if (Object.keys(overrideAgents).length > 0) overridesRaw.agents = overrideAgents;

  for (const scopeKind of ['adapters', 'endpoints', 'scenes'] as const) {
    const scopeInput = asRecord(purposes?.[scopeKind]);
    if (!scopeInput) continue;
    const mapped: Record<string, ModelRefOrChain> = {
      ...(asRecord(overridesRaw[scopeKind]) as Record<string, ModelRefOrChain> | undefined),
    };
    for (const [key, entry] of Object.entries(scopeInput)) {
      const entryObj = asRecord(entry);
      const chatSel = resolvePlanSelection(entryObj?.chat ?? entry, profileToModelRef);
      if (chatSel && !(key in mapped)) mapped[key] = chatSel;
    }
    if (Object.keys(mapped).length > 0) overridesRaw[scopeKind] = mapped;
  }

  if (purposes?.ambient && typeof purposes.ambient !== 'string') {
    const ambientObj = asRecord(purposes.ambient);
    const ambientSel = resolvePlanSelection(ambientObj, profileToModelRef);
    if (ambientSel && !overridesRaw.ambient) overridesRaw.ambient = ambientSel;
  } else if (typeof purposes?.ambient === 'string') {
    const ambientSel = resolvePlanSelection(purposes.ambient, profileToModelRef);
    if (ambientSel && !overridesRaw.ambient) overridesRaw.ambient = ambientSel;
  }

  if (purposes?.decisions && asRecord(purposes.decisions)) {
    const decisionsMap: Record<string, ModelRefOrChain> = {
      ...(asRecord(overridesRaw.decisions) as Record<string, ModelRefOrChain> | undefined),
    };
    for (const [task, val] of Object.entries(asRecord(purposes.decisions) ?? {})) {
      if (task === 'ambient') continue;
      const sel = resolvePlanSelection(val, profileToModelRef);
      if (sel && !(task in decisionsMap)) decisionsMap[task] = sel;
    }
    if (Object.keys(decisionsMap).length > 0) overridesRaw.decisions = decisionsMap;
  }

  const overrides = compactRecord(overridesRaw) as OrthogonalModelsOverrides | undefined;
  return compactRecord({
    chat,
    fast,
    vision,
    image,
    voice,
    overrides,
  }) as OrthogonalModelsConfig | undefined;
}

function parsePersonaString(raw: string): { readonly instructions?: string; readonly style?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  if (trimmed.startsWith('Style:')) {
    const style = trimmed.slice('Style:'.length).trim();
    return style ? { style } : {};
  }
  const marker = '\n\nStyle:';
  const idx = trimmed.lastIndexOf(marker);
  if (idx >= 0) {
    const instructions = trimmed.slice(0, idx).trim();
    const style = trimmed.slice(idx + marker.length).trim();
    return {
      ...(instructions ? { instructions } : {}),
      ...(style ? { style } : {}),
    };
  }
  return { instructions: trimmed };
}

function normalizePersona(
  root: UnknownRecord,
  ai: UnknownRecord | undefined,
  agent: UnknownRecord | undefined,
): OrthogonalPersonaConfig | undefined {
  const existingPersona = asRecord(ai?.persona);
  const zhinBinding = asRecord(asRecord(ai?.agents)?.zhin);
  const rawAgentPersona = asNonEmptyString(agent?.persona);
  const parsed = rawAgentPersona ? parsePersonaString(rawAgentPersona) : {};

  const name = asNonEmptyString(existingPersona?.name) ?? asNonEmptyString(zhinBinding?.nickname);
  const style = asNonEmptyString(existingPersona?.style) ?? parsed.style;
  const language = asNonEmptyString(existingPersona?.language) ?? asNonEmptyString(root.locale);
  const instructions = asNonEmptyString(existingPersona?.instructions) ?? parsed.instructions;

  return compactRecord({ name, style, language, instructions }) as OrthogonalPersonaConfig | undefined;
}

function normalizeTriggers(
  ai: UnknownRecord | undefined,
  plan: UnknownRecord | undefined,
  deprecations: ConfigDeprecationNotice[],
): OrthogonalTriggersConfig | undefined {
  const existingTriggers = asRecord(ai?.triggers);
  const legacyTrigger = asRecord(ai?.trigger);
  const legacyAmbient = asRecord(legacyTrigger?.ambient);
  const purposes = asRecord(plan?.purposes);
  const planAmbient = asRecord(purposes?.ambient);
  const planDecisionsAmbient = asRecord(asRecord(purposes?.decisions)?.ambient);

  if (legacyAmbient?.minConfidence !== undefined) {
    deprecations.push({
      path: 'ai.trigger.ambient.minConfidence',
      replacement: 'triggers.ambient',
      reason: 'Numeric minConfidence threshold is collapsed into triggers.ambient (off | subtle | active).',
      severity: 'deprecated',
    });
  }
  if (legacyAmbient?.mode !== undefined) {
    deprecations.push({
      path: 'ai.trigger.ambient.mode',
      replacement: 'triggers.ambient',
      reason: 'ai.trigger.ambient.mode is deprecated; use triggers.ambient (off | subtle | active).',
      severity: 'deprecated',
    });
  }
  if (planDecisionsAmbient !== undefined) {
    deprecations.push({
      path: 'purposes.decisions.ambient',
      replacement: 'triggers.ambient',
      reason: 'purposes.decisions.ambient is deprecated (ADR 0066); normalized into triggers.ambient.',
      severity: 'deprecated',
    });
  }
  const legacyDefaults = asRecord(purposes?.defaults);
  if (legacyDefaults && (legacyDefaults.ambient !== undefined || legacyDefaults.ambientFallbacks !== undefined)) {
    deprecations.push({
      path: 'purposes.defaults.ambient',
      replacement: 'models.overrides.ambient',
      reason: 'purposes.defaults.ambient is deprecated (ADR 0066); use models.overrides.ambient.',
      severity: 'deprecated',
    });
  }

  let enabled: boolean | undefined =
    asBoolean(existingTriggers?.enabled) === false ? false : undefined;
  if (enabled === undefined && asBoolean(legacyTrigger?.enabled) === false) {
    enabled = false;
  }

  let ambient: OrthogonalAmbientLevel | undefined =
    existingTriggers?.ambient === 'off' ||
    existingTriggers?.ambient === 'subtle' ||
    existingTriggers?.ambient === 'active'
      ? existingTriggers.ambient
      : undefined;

  if (!ambient) {
    const triggerEnabled = asBoolean(legacyTrigger?.enabled);
    const effectiveMode =
      asNonEmptyString(planAmbient?.mode) ??
      asNonEmptyString(planDecisionsAmbient?.mode) ??
      asNonEmptyString(legacyAmbient?.mode);
    const conversations = asStringArray(legacyAmbient?.conversations);
    const minConfidence =
      asFiniteNumber(planAmbient?.minConfidence) ??
      asFiniteNumber(planDecisionsAmbient?.minConfidence) ??
      asFiniteNumber(legacyAmbient?.minConfidence);

    const hasAmbientSignal =
      legacyAmbient !== undefined ||
      planAmbient !== undefined ||
      planDecisionsAmbient !== undefined;

    if (triggerEnabled === false) {
      ambient = 'off';
    } else if (hasAmbientSignal) {
      if (effectiveMode === 'off' || effectiveMode === 'shadow') {
        ambient = 'off';
      } else if (conversations !== undefined && conversations.length === 0 && minConfidence === undefined) {
        ambient = 'off';
      } else if (minConfidence !== undefined) {
        if (minConfidence >= 1) ambient = 'off';
        else if (minConfidence >= SUBTLE_CONFIDENCE_CUTOFF) ambient = 'subtle';
        else ambient = 'active';
      } else if ((conversations && conversations.length > 0) || planAmbient?.profile || planDecisionsAmbient?.mode === 'active') {
        ambient = 'active';
      }
    }
  }

  let mentionOnly = asBoolean(existingTriggers?.mentionOnly);
  let respondToAt = asBoolean(existingTriggers?.respondToAt) === false ? false : undefined;
  if (legacyTrigger) {
    const legacyRespondToAt = asBoolean(legacyTrigger.respondToAt);
    const prefixes = asStringArray(legacyTrigger.prefixes);
    if (legacyRespondToAt === false && respondToAt === undefined) {
      respondToAt = false;
    }
    if (mentionOnly === undefined) {
      if (legacyRespondToAt !== false && prefixes !== undefined) {
        mentionOnly = prefixes.length === 0;
      } else if (legacyRespondToAt === false) {
        mentionOnly = false;
      }
    }
  }

  const keywords =
    asStringArray(existingTriggers?.keywords) ?? asStringArray(legacyTrigger?.keywords);

  return compactRecord({
    enabled,
    ambient,
    mentionOnly,
    respondToAt,
    ...(keywords && keywords.length > 0 ? { keywords } : {}),
  }) as OrthogonalTriggersConfig | undefined;
}

function normalizeMemory(ai: UnknownRecord | undefined): OrthogonalMemoryConfig | undefined {
  const existing = asRecord(ai?.memory);
  if (!existing) return undefined;

  const directMode = existing.mode;
  if (
    directMode === 'off' ||
    directMode === 'session' ||
    directMode === 'standard' ||
    directMode === 'full'
  ) {
    return { mode: directMode };
  }

  const enabled = asBoolean(existing.enabled);
  const semantic = asRecord(existing.semantic);
  const semanticEnabled = asBoolean(semantic?.enabled);
  const budgets = asRecord(existing.budgets);
  const platformZero = asFiniteNumber(budgets?.platform) === 0;
  const globalZero = asFiniteNumber(budgets?.global) === 0;

  let mode: OrthogonalMemoryMode;
  if (enabled === false && semanticEnabled !== true) {
    mode = 'off';
  } else if (semanticEnabled === true) {
    mode = 'full';
  } else if (platformZero && globalZero) {
    mode = 'session';
  } else {
    mode = 'standard';
  }

  return { mode };
}

function normalizeSecurity(
  ai: UnknownRecord | undefined,
  agent: UnknownRecord | undefined,
  deprecations: ConfigDeprecationNotice[],
): OrthogonalSecurityConfig | undefined {
  const existing = asRecord(ai?.security);
  if (
    existing
    && ('profile' in existing || 'approval' in existing || 'allow' in existing || 'allowedTools' in existing || 'deny' in existing)
  ) {
    const allow = asStringArray(existing.allow);
    const allowedTools = asStringArray(existing.allowedTools);
    const deny = asStringArray(existing.deny);
    return compactRecord({
      profile: existing.profile as OrthogonalSecurityProfile | undefined,
      approval: existing.approval as OrthogonalSecurityApproval | undefined,
      ...(allow && allow.length > 0 ? { allow: dedupeStrings(allow) } : {}),
      ...(allowedTools && allowedTools.length > 0 ? { allowedTools: dedupeStrings(allowedTools) } : {}),
      ...(deny && deny.length > 0 ? { deny: dedupeStrings(deny) } : {}),
    }) as OrthogonalSecurityConfig | undefined;
  }

  const execSecurity = asNonEmptyString(agent?.execSecurity);
  const execPreset = asNonEmptyString(agent?.execPreset);
  const execApprovalRaw = asNonEmptyString(agent?.execApprovalMode);
  const masterShell = asNonEmptyString(agent?.masterShell);
  const injectionGuard = asRecord(agent?.injectionGuard);
  const toolHardGate = asRecord(agent?.toolHardGate);
  const approvalObj = asRecord(agent?.approval);

  let profile: OrthogonalSecurityProfile | undefined;
  if (execSecurity === 'deny') {
    profile = 'strict';
  } else if (execSecurity === 'full' || execPreset === 'development' || masterShell === 'isolated') {
    profile = 'developer';
  } else if (execSecurity === 'allowlist') {
    profile = 'balanced';
  } else if (execPreset === 'network') {
    profile = 'balanced';
  } else if (execPreset === 'readonly') {
    profile = 'strict';
  }

  let approval: OrthogonalSecurityApproval | undefined;
  if (execApprovalRaw === 'auto') {
    approval = 'auto';
  } else if (execApprovalRaw === 'bypass') {
    approval = 'auto';
    deprecations.push({
      path: 'ai.agent.execApprovalMode',
      replacement: 'security.approval',
      reason: 'execApprovalMode: "bypass" is deprecated and normalized to security.approval: "auto".',
      severity: 'deprecated',
    });
  } else if (execApprovalRaw === 'deny') {
    approval = 'deny';
    deprecations.push({
      path: 'ai.agent.execApprovalMode',
      replacement: 'security.approval',
      reason: 'execApprovalMode: "deny" maps directly to security.approval: "deny".',
      severity: 'migrated',
    });
  } else if (execApprovalRaw === 'ask') {
    const isHardDeny =
      asFiniteNumber(toolHardGate?.approvalTimeoutMs) === 0 ||
      (execSecurity === 'deny' &&
        injectionGuard?.confirmHighRisk === 'always' &&
        approvalObj?.adminSelfApprove === false);
    approval = isHardDeny ? 'deny' : 'ask';
  }

  const allowItems: string[] = [];
  if (agent?.execAllowlist) allowItems.push(...(asStringArray(agent.execAllowlist) ?? []));

  const allowedToolsItems: string[] = [];
  if (agent?.allowedTools) allowedToolsItems.push(...(asStringArray(agent.allowedTools) ?? []));
  if (ai && Object.hasOwn(ai, 'allowedTools')) {
    deprecations.push({
      path: 'ai.allowedTools',
      replacement: 'security.allowedTools',
      reason: 'Top-level ai.allowedTools is deprecated; moved into security.allowedTools.',
      severity: 'deprecated',
    });
    allowedToolsItems.push(...(asStringArray(ai.allowedTools) ?? []));
  }

  const denyItems: string[] = [];
  if (agent?.disabledTools) denyItems.push(...(asStringArray(agent.disabledTools) ?? []));
  if (ai && Object.hasOwn(ai, 'disabledTools')) {
    deprecations.push({
      path: 'ai.disabledTools',
      replacement: 'security.deny',
      reason: 'Top-level ai.disabledTools is deprecated; moved into security.deny.',
      severity: 'deprecated',
    });
    denyItems.push(...(asStringArray(ai.disabledTools) ?? []));
  }

  const allow = dedupeStrings(allowItems);
  const allowedTools = dedupeStrings(allowedToolsItems);
  const deny = dedupeStrings(denyItems);

  return compactRecord({
    profile,
    approval,
    ...(allow.length > 0 ? { allow } : {}),
    ...(allowedTools.length > 0 ? { allowedTools } : {}),
    ...(deny.length > 0 ? { deny } : {}),
  }) as OrthogonalSecurityConfig | undefined;
}

function normalizeMcp(ai: UnknownRecord | undefined): OrthogonalMcpServerEntry[] | undefined {
  const existing = ai?.mcp;
  if (Array.isArray(existing)) {
    return existing.length > 0 ? [...(existing as OrthogonalMcpServerEntry[])] : undefined;
  }
  const existingMap = asRecord(existing);
  if (existingMap) {
    const entries = Object.entries(existingMap)
      .map(([key, raw]) => {
        const entry = asRecord(raw);
        if (!entry) return undefined;
        return {
          name: asNonEmptyString(entry.name) ?? key,
          ...entry,
        } as OrthogonalMcpServerEntry;
      })
      .filter((item): item is OrthogonalMcpServerEntry => item !== undefined);
    return entries.length > 0 ? entries : undefined;
  }

  const rawServers = Array.isArray(ai?.mcpServers) ? ai.mcpServers : undefined;
  if (!rawServers || rawServers.length === 0) return undefined;

  const agentBindingsByServer = new Map<string, Array<string | OrthogonalMcpAgentBinding>>();
  const agents = asRecord(ai?.agents);
  if (agents) {
    for (const [agentName, rawBinding] of Object.entries(agents)) {
      const binding = asRecord(rawBinding);
      if (!binding || !Array.isArray(binding.mcpServers)) continue;
      for (const item of binding.mcpServers) {
        if (typeof item === 'string' && item.trim()) {
          const list = agentBindingsByServer.get(item.trim()) ?? [];
          list.push(agentName);
          agentBindingsByServer.set(item.trim(), list);
        } else {
          const obj = asRecord(item);
          const serverName = asNonEmptyString(obj?.name);
          if (serverName) {
            const list = agentBindingsByServer.get(serverName) ?? [];
            list.push(
              obj?.permit !== undefined
                ? { name: agentName, permit: obj.permit as McpToolPermitConfig }
                : agentName,
            );
            agentBindingsByServer.set(serverName, list);
          }
        }
      }
    }
  }

  const entries: OrthogonalMcpServerEntry[] = [];
  for (const rawItem of rawServers) {
    const item = asRecord(rawItem);
    const name = asNonEmptyString(item?.name);
    const transport = asNonEmptyString(item?.transport);
    if (
      !item ||
      !name ||
      (transport !== 'stdio' && transport !== 'streamable-http' && transport !== 'sse')
    ) {
      continue;
    }
    const boundAgents = agentBindingsByServer.get(name);
    entries.push({
      name,
      transport,
      ...(asNonEmptyString(item.url) ? { url: asNonEmptyString(item.url) } : {}),
      ...(asNonEmptyString(item.command) ? { command: asNonEmptyString(item.command) } : {}),
      ...(Array.isArray(item.args) ? { args: [...(item.args as string[])] } : {}),
      ...(asRecord(item.env) ? { env: { ...(item.env as Record<string, string>) } } : {}),
      ...(asRecord(item.headers) ? { headers: { ...(item.headers as Record<string, string>) } } : {}),
      ...(item.permit !== undefined ? { permit: item.permit as McpToolPermitConfig } : {}),
      ...(boundAgents && boundAgents.length > 0 ? { agents: boundAgents } : {}),
    });
  }
  return entries.length > 0 ? entries : undefined;
}

function normalizeImPeers(
  ai: UnknownRecord | undefined,
  deprecations: ConfigDeprecationNotice[],
  preserved: Set<string>,
): readonly OrthogonalImPeer[] | undefined {
  const existing = ai?.imPeers;
  if (Array.isArray(existing)) {
    const items = existing
      .map((entry): OrthogonalImPeer | undefined => {
        if (typeof entry === 'string') return asNonEmptyString(entry);
        const obj = asRecord(entry);
        const platform = asNonEmptyString(obj?.platform);
        const userId = asNonEmptyString(obj?.userId);
        if (!platform || !userId) return undefined;
        const label = asNonEmptyString(obj?.label);
        return label ? ({ platform, userId, label } satisfies ExternalPeerConfig) : `${platform}:${userId}`;
      })
      .filter((item): item is OrthogonalImPeer => item !== undefined);
    return items.length > 0 ? items : undefined;
  }

  const rawExternal = ai?.externalPeers;
  if (!Array.isArray(rawExternal) || rawExternal.length === 0) return undefined;

  deprecations.push({
    path: 'ai.externalPeers',
    replacement: 'imPeers',
    reason: 'ai.externalPeers is renamed to imPeers to clearly separate IM group loop-guard peers from A2A remote peers.',
    severity: 'migrated',
  });

  const peers: string[] = [];
  const seen = new Set<string>();
  for (const [index, raw] of rawExternal.entries()) {
    const obj = asRecord(raw);
    const platform = asNonEmptyString(obj?.platform);
    const userId = asNonEmptyString(obj?.userId);
    if (!platform || !userId) continue;
    const id = `${platform}:${userId}`;
    if (asNonEmptyString(obj?.label)) {
      preserved.add(`ai.externalPeers[${index}].label`);
    }
    if (!seen.has(id)) {
      seen.add(id);
      peers.push(id);
    }
  }
  return peers.length > 0 ? peers : undefined;
}

function normalizeA2aPeerObject(raw: UnknownRecord): OrthogonalA2aPeerConfig | undefined {
  const id = asNonEmptyString(raw.id) ?? asNonEmptyString(raw.actor) ?? asNonEmptyString(raw.name);
  const url = asNonEmptyString(raw.url);
  if (!id || !url) return undefined;

  const authorityCeiling = asRecord(raw.authorityCeiling) as
    | (AgentCeiling | RemoteAuthorityCeiling)
    | undefined;
  const budgetCeiling =
    (asRecord(raw.budgetCeiling) as Partial<BudgetAmounts> | undefined) ??
    (authorityCeiling?.defaultBudget ? { ...authorityCeiling.defaultBudget } : undefined);

  let auth: OrthogonalA2aPeerConfig['auth'];
  if (typeof raw.auth === 'string') {
    auth = raw.auth;
  } else if (asRecord(raw.auth)) {
    auth = { ...(asRecord(raw.auth) as A2aPeerAuthConfig) };
  } else {
    const bearer = asNonEmptyString(raw.token) ?? asNonEmptyString(raw.secret);
    if (bearer) auth = { type: 'bearer', token: bearer };
  }

  return compactRecord({
    id,
    url,
    rpcUrl: asNonEmptyString(raw.rpcUrl),
    auth,
    authorityCeiling,
    budgetCeiling,
    agentCard: asRecord(raw.agentCard),
    agentCardPath: asNonEmptyString(raw.agentCardPath),
    timeoutMs: asFiniteNumber(raw.timeoutMs),
    cardCacheTtlMs: asFiniteNumber(raw.cardCacheTtlMs),
  }) as OrthogonalA2aPeerConfig;
}

function normalizeA2a(
  root: UnknownRecord,
  ai: UnknownRecord | undefined,
  deprecations: ConfigDeprecationNotice[],
): OrthogonalA2aConfig | undefined {
  const aiA2a = asRecord(ai?.a2a);
  const rootA2a = asRecord(root.a2a);
  const mailbox = asRecord(rootA2a?.mailbox);

  const directPeers = Array.isArray(aiA2a?.peers)
    ? aiA2a.peers
    : Array.isArray(rootA2a?.peers)
      ? rootA2a.peers
      : undefined;
  const mailboxPeers = Array.isArray(mailbox?.peers) ? mailbox.peers : undefined;

  if (!directPeers?.length && mailboxPeers?.length) {
    deprecations.push({
      path: 'a2a.mailbox.peers',
      replacement: 'a2a.peers',
      reason: 'a2a.mailbox.peers is unified under a2a.peers with explicit id, url, authorityCeiling, and budgetCeiling.',
      severity: 'migrated',
    });
  }

  const byId = new Map<string, OrthogonalA2aPeerConfig>();
  for (const list of [directPeers, mailboxPeers]) {
    if (!list) continue;
    for (const rawItem of list) {
      const item = asRecord(rawItem);
      if (!item) continue;
      const peer = normalizeA2aPeerObject(item);
      if (peer && !byId.has(peer.id)) byId.set(peer.id, peer);
    }
  }

  if (byId.size === 0) return undefined;
  return { peers: [...byId.values()] };
}

function normalizeAdvancedBudget(agent: UnknownRecord | undefined): OrthogonalAdvancedBudgetConfig | undefined {
  if (!agent) return undefined;
  return compactRecord({
    maxIterations: asFiniteNumber(agent.maxIterations),
    maxSubagentIterations: asFiniteNumber(agent.maxSubagentIterations),
    timeoutMs: asFiniteNumber(agent.timeout),
    maxTools: asFiniteNumber(agent.maxTools),
    toolBudget: asRecord(agent.toolBudget) as Partial<ToolBudgetSettings> | undefined,
    usageQuota: asRecord(agent.usageQuota) as Partial<UsageQuotaSettings> | undefined,
    rateLimit: asRecord(agent.rateLimit) as RateLimitConfig | undefined,
    schedule: asRecord(agent.schedule) as ScheduleDomainConfig | undefined,
    toolExecution: asNonEmptyString(agent.toolExecution) as OrthogonalAdvancedBudgetConfig['toolExecution'],
    deferredTools: asRecord(agent.deferredTools) as DeferredToolsConfig | undefined,
    reactions: asRecord(agent.reactions) as OrthogonalAdvancedBudgetConfig['reactions'],
  }) as OrthogonalAdvancedBudgetConfig | undefined;
}

function normalizeAdvancedQueue(
  ai: UnknownRecord | undefined,
  agent: UnknownRecord | undefined,
  plan: UnknownRecord | undefined,
): OrthogonalAdvancedQueueConfig | undefined {
  const trigger = asRecord(ai?.trigger);
  const ambient = asRecord(trigger?.ambient);
  const planAmbient = asRecord(asRecord(plan?.purposes)?.ambient);
  const planDecisionsAmbient = asRecord(asRecord(asRecord(plan?.purposes)?.decisions)?.ambient);

  const rawConversations = asStringArray(ambient?.conversations);
  const hasNonDefaultConversations =
    rawConversations !== undefined &&
    rawConversations.length > 0 &&
    !(rawConversations.length === 1 && rawConversations[0] === '*');

  const effectiveAmbientMode =
    asNonEmptyString(planAmbient?.mode) ??
    asNonEmptyString(planDecisionsAmbient?.mode) ??
    asNonEmptyString(ambient?.mode);

  const rawMinConfidence =
    asFiniteNumber(planAmbient?.minConfidence) ??
    asFiniteNumber(planDecisionsAmbient?.minConfidence) ??
    asFiniteNumber(ambient?.minConfidence);
  const existingAmbientTuning = asRecord(asRecord(asRecord(ai?.advanced)?.queue)?.ambientTuning);
  const existingCustomMinConfidence = asFiniteNumber(existingAmbientTuning?.minConfidence);
  const customMinConfidence =
    existingCustomMinConfidence ??
    (rawMinConfidence !== undefined &&
    rawMinConfidence !== DEFAULT_ACTIVE_MIN_CONFIDENCE &&
    rawMinConfidence !== DEFAULT_SUBTLE_MIN_CONFIDENCE &&
    rawMinConfidence < 1
      ? rawMinConfidence
      : undefined);

  const ambientTuning = compactRecord({
    ...(hasNonDefaultConversations ? { conversations: rawConversations } : {}),
    ...(customMinConfidence !== undefined ? { minConfidence: customMinConfidence } : {}),
    judgeIntervalMs: asFiniteNumber(ambient?.judgeIntervalMs),
    quietMs: asFiniteNumber(ambient?.quietMs),
    cooldownMs: asFiniteNumber(ambient?.cooldownMs),
    maxPerHour: asFiniteNumber(ambient?.maxPerHour),
    conversationWindowMs: asFiniteNumber(ambient?.conversationWindowMs),
    compare: asNonEmptyString(planAmbient?.compare),
    timeoutMs: asFiniteNumber(planAmbient?.timeoutMs) ?? asFiniteNumber(planDecisionsAmbient?.timeoutMs),
    ...(effectiveAmbientMode === 'shadow' ? { mode: 'shadow' as const } : {}),
  }) as OrthogonalAmbientTuningConfig | undefined;

  const rawPrefixes = asStringArray(trigger?.prefixes);
  const isDefaultPrefixes =
    rawPrefixes !== undefined && sameStringArray(rawPrefixes, DEFAULT_TRIGGER_PREFIXES);
  const triggerPrefixes =
    rawPrefixes !== undefined && rawPrefixes.length > 0 && !isDefaultPrefixes
      ? rawPrefixes
      : undefined;

  return compactRecord({
    mailbox: asRecord(agent?.mailbox) as MailboxConfig | undefined,
    steeringMode: asNonEmptyString(agent?.steeringMode) as QueueMode | undefined,
    followUpMode: asNonEmptyString(agent?.followUpMode) as QueueMode | undefined,
    triggerPrefixes,
    ignorePrefixes: asStringArray(trigger?.ignorePrefixes),
    respondToPrivate: asBoolean(trigger?.respondToPrivate),
    triggerTimeoutMs: asFiniteNumber(trigger?.timeout),
    thinkingMessage: asNonEmptyString(trigger?.thinkingMessage),
    errorTemplate: asNonEmptyString(trigger?.errorTemplate),
    ambientTuning,
    sceneEvents: asRecord(trigger?.sceneEvents) as SceneEventWakeConfig | undefined,
  }) as OrthogonalAdvancedQueueConfig | undefined;
}

function normalizeAdvancedResilience(
  agent: UnknownRecord | undefined,
): OrthogonalAdvancedResilienceConfig | undefined {
  if (!agent) return undefined;
  return compactRecord({
    providerResilience: asRecord(agent.providerResilience) as ProviderResilienceConfig | undefined,
    modelHarness: asRecord(agent.modelHarness) as ModelHarnessConfig | undefined,
    modelSizeHint:
      typeof agent.modelSizeHint === 'string'
        ? (agent.modelSizeHint as ModelSizeHint | '')
        : undefined,
    skillInstructionMaxChars: asFiniteNumber(agent.skillInstructionMaxChars),
    promptCache: asBoolean(agent.promptCache),
    promptCacheRetention: asNonEmptyString(agent.promptCacheRetention) as
      | 'in_memory'
      | '24h'
      | undefined,
    promptCacheKeyPrefix: asNonEmptyString(agent.promptCacheKeyPrefix),
  }) as OrthogonalAdvancedResilienceConfig | undefined;
}

function normalizeAdvancedContext(
  ai: UnknownRecord | undefined,
  agent: UnknownRecord | undefined,
  memoryMode: OrthogonalMemoryMode | undefined,
  deprecations: ConfigDeprecationNotice[],
): OrthogonalAdvancedContextConfig | undefined {
  const ctx = asRecord(ai?.context);
  let summaryThreshold = asFiniteNumber(ctx?.summaryThreshold);
  if (ctx && 'maxMessagesBeforeSummary' in ctx) {
    deprecations.push({
      path: 'ai.context.maxMessagesBeforeSummary',
      replacement: 'advanced.context.summaryThreshold',
      reason: 'ai.context.maxMessagesBeforeSummary was renamed to summaryThreshold.',
      severity: 'deprecated',
    });
    if (summaryThreshold === undefined) {
      summaryThreshold = asFiniteNumber(ctx.maxMessagesBeforeSummary);
    }
  }

  const rawMultimodal = asRecord(ai?.multimodal);
  let multimodal: AgentStartupConfig['multimodal'] | undefined;
  if (rawMultimodal) {
    const { perception: rawPerception, ...restMultimodal } = rawMultimodal;
    const perceptionObj = asRecord(rawPerception);
    if (perceptionObj) {
      const { provider: _p, model: _m, fallbacks: _f, ...perceptionSettings } = perceptionObj;
      const cleanedPerception = compactRecord(perceptionSettings);
      multimodal = compactRecord({
        ...restMultimodal,
        ...(cleanedPerception ? { perception: cleanedPerception } : {}),
      }) as AgentStartupConfig['multimodal'] | undefined;
    } else {
      multimodal = compactRecord(restMultimodal) as AgentStartupConfig['multimodal'] | undefined;
    }
  }

  const mem = asRecord(ai?.memory);
  const budgets = asRecord(mem?.budgets);
  const isSessionBudgetPreset =
    memoryMode === 'session' &&
    budgets !== undefined &&
    asFiniteNumber(budgets.platform) === 0 &&
    asFiniteNumber(budgets.global) === 0 &&
    asFiniteNumber(budgets.daily) === 0 &&
    budgets.session === undefined;
  const memoryBudgets =
    budgets && !isSessionBudgetPreset
      ? (budgets as NonNullable<AgentStartupConfig['memory']>['budgets'])
      : undefined;

  const semantic = asRecord(mem?.semantic);
  const rawRecall = asRecord(semantic?.recall);
  const isDefaultFullRecall =
    memoryMode === 'full' &&
    rawRecall !== undefined &&
    asBoolean(rawRecall.enabled) === true &&
    rawRecall.topK === undefined &&
    rawRecall.maxTokens === undefined;
  const semanticRecall =
    rawRecall && memoryMode !== 'off' && !isDefaultFullRecall
      ? (rawRecall as NonNullable<NonNullable<AgentStartupConfig['memory']>['semantic']>['recall'])
      : undefined;

  const rawAutoConsolidate = asBoolean(semantic?.autoConsolidate);
  const semanticAutoConsolidate =
    memoryMode === 'full' && rawAutoConsolidate === false ? false : undefined;

  return compactRecord({
    enabled: asBoolean(ctx?.enabled),
    maxRecentMessages: asFiniteNumber(ctx?.maxRecentMessages),
    historyTokens: ctx?.historyTokens as OrthogonalAdvancedContextConfig['historyTokens'],
    summaryThreshold,
    keepAfterSummary: asFiniteNumber(ctx?.keepAfterSummary),
    maxContextTokens: asFiniteNumber(ctx?.maxContextTokens),
    summaryPrompt: asNonEmptyString(ctx?.summaryPrompt),
    contextTokens: asFiniteNumber(agent?.contextTokens),
    maxHistoryShare: asFiniteNumber(agent?.maxHistoryShare),
    contextTailMessageLimit: asFiniteNumber(agent?.contextTailMessageLimit),
    compaction: asRecord(agent?.compaction) as CompactionConfig | undefined,
    contextPaths: asStringArray(agent?.contextPaths),
    systemPromptMaxChars: asFiniteNumber(agent?.systemPromptMaxChars),
    toneAwareness: asBoolean(agent?.toneAwareness),
    sessions: asRecord(ai?.sessions) as AgentStartupConfig['sessions'] | undefined,
    knowledge: asRecord(ai?.knowledge) as AgentStartupConfig['knowledge'] | undefined,
    multimodal,
    memoryBudgets,
    semanticRecall,
    semanticAutoConsolidate,
  }) as OrthogonalAdvancedContextConfig | undefined;
}

function normalizeAdvancedDebug(
  ai: UnknownRecord | undefined,
  agent: UnknownRecord | undefined,
): OrthogonalAdvancedDebugConfig | undefined {
  const usage = asRecord(ai?.usage);
  const audit = asRecord(ai?.audit);
  return compactRecord({
    phaseTrace: asBoolean(agent?.phaseTrace),
    promptTrace: asBoolean(agent?.promptTrace),
    promptTraceVerbose: asBoolean(agent?.promptTraceVerbose),
    recordRequestBodies: asBoolean(agent?.recordRequestBodies),
    gitStatus: asBoolean(agent?.gitStatus),
    thinkingPreview: asBoolean(agent?.thinkingPreview),
    thinkingPreviewMaxLength: asFiniteNumber(agent?.thinkingPreviewMaxLength),
    outputSchema: agent?.outputSchema as OrthogonalAdvancedDebugConfig['outputSchema'],
    usageRetentionDays: asFiniteNumber(usage?.retentionDays),
    auditRetentionDays: asFiniteNumber(audit?.retentionDays),
  }) as OrthogonalAdvancedDebugConfig | undefined;
}

function normalizeAdvanced(
  ai: UnknownRecord | undefined,
  agent: UnknownRecord | undefined,
  plan: UnknownRecord | undefined,
  memoryMode: OrthogonalMemoryMode | undefined,
  deprecations: ConfigDeprecationNotice[],
): OrthogonalAdvancedConfig | undefined {
  const existing = asRecord(ai?.advanced);
  const budget =
    (asRecord(existing?.budget) as OrthogonalAdvancedBudgetConfig | undefined) ??
    normalizeAdvancedBudget(agent);
  const queue =
    (asRecord(existing?.queue) as OrthogonalAdvancedQueueConfig | undefined) ??
    normalizeAdvancedQueue(ai, agent, plan);
  const resilience =
    (asRecord(existing?.resilience) as OrthogonalAdvancedResilienceConfig | undefined) ??
    normalizeAdvancedResilience(agent);
  const context =
    (asRecord(existing?.context) as OrthogonalAdvancedContextConfig | undefined) ??
    normalizeAdvancedContext(ai, agent, memoryMode, deprecations);
  const debug =
    (asRecord(existing?.debug) as OrthogonalAdvancedDebugConfig | undefined) ??
    normalizeAdvancedDebug(ai, agent);

  return compactRecord({
    budget,
    queue,
    resilience,
    context,
    debug,
  }) as OrthogonalAdvancedConfig | undefined;
}

function collectLegacyDeprecationsAndPreserved(
  root: UnknownRecord,
  ai: UnknownRecord | undefined,
  agent: UnknownRecord | undefined,
  security: OrthogonalSecurityConfig | undefined,
  deprecations: ConfigDeprecationNotice[],
  preserved: Set<string>,
): void {
  if (ai) {
    for (const key of ['allowedTools', 'disabledTools', 'toolSearch', 'memoryMcp'] as const) {
      if (Object.hasOwn(ai, key) && key !== 'allowedTools' && key !== 'disabledTools') {
        deprecations.push({
          path: `ai.${key}`,
          replacement: key === 'toolSearch' ? 'advanced.budget.deferredTools' : 'memory.mode',
          reason: `Legacy top-level ai.${key} has been retired.`,
          severity: 'removed',
        });
      }
    }
    if (Object.hasOwn(ai, 'workroom') || Object.hasOwn(ai, 'workrooms')) {
      deprecations.push({
        path: Object.hasOwn(ai, 'workroom') ? 'ai.workroom' : 'ai.workrooms',
        replacement: 'venues',
        reason: 'ai.workroom(s) was removed in ADR 0048; declare multi-bot rooms under venues.',
        severity: 'removed',
      });
    }
    if (ai.agents) {
      for (const item of findDeprecatedAgentBindingKeys(ai.agents)) {
        deprecations.push({
          path: `ai.agents.${item.agent}.${item.key}`,
          reason: item.reason,
          severity: 'removed',
        });
      }
      for (const [agentName, rawBinding] of Object.entries(asRecord(ai.agents) ?? {})) {
        const binding = asRecord(rawBinding);
        if (!binding) continue;
        if (agentName !== 'zhin' && binding.nickname !== undefined) {
          preserved.add(`ai.agents.${agentName}.nickname`);
        }
        if (binding.permission !== undefined) {
          preserved.add(`ai.agents.${agentName}.permission`);
        }
      }
    }
    for (const key of ['enabled', 'access', 'githubMcp', 'imageStorage', 'personalPrincipals'] as const) {
      if (ai[key] !== undefined) preserved.add(`ai.${key}`);
    }
  }

  if (agent) {
    for (const item of findDeprecatedAgentConfigKeys(agent)) {
      deprecations.push({
        path: `ai.agent.${item.key}`,
        reason: item.reason,
        severity: 'removed',
      });
    }

    const isCanonicalDenyToolHardGate =
      security?.approval === 'deny' &&
      asRecord(agent.toolHardGate)?.allowFunds === false &&
      asFiniteNumber(asRecord(agent.toolHardGate)?.approvalTimeoutMs) === 0 &&
      Object.keys(asRecord(agent.toolHardGate) ?? {}).length === 2;
    const isCanonicalDenyInjectionGuard =
      security?.approval === 'deny' &&
      asRecord(agent.injectionGuard)?.confirmHighRisk === 'always' &&
      Object.keys(asRecord(agent.injectionGuard) ?? {}).length === 1;
    const isCanonicalDenyApproval =
      security?.approval === 'deny' &&
      asRecord(agent.approval)?.adminSelfApprove === false &&
      Object.keys(asRecord(agent.approval) ?? {}).length === 1;
    const isCanonicalProfileNetwork =
      (security?.profile === 'strict' &&
        asBoolean(asRecord(agent.network)?.enabled) === false &&
        Object.keys(asRecord(agent.network) ?? {}).length === 1) ||
      (security?.profile === 'developer' &&
        asBoolean(asRecord(agent.network)?.enabled) === true &&
        Object.keys(asRecord(agent.network) ?? {}).length === 1);
    const isCanonicalProfileMasterShell =
      (security?.profile === 'strict' && agent.masterShell === 'off') ||
      (security?.profile === 'developer' && agent.masterShell === 'isolated');

    if (agent.network !== undefined && !isCanonicalProfileNetwork) preserved.add('ai.agent.network');
    if (agent.masterShell !== undefined && !isCanonicalProfileMasterShell) preserved.add('ai.agent.masterShell');
    if (agent.masterShellApprovalMode !== undefined) preserved.add('ai.agent.masterShellApprovalMode');
    if (agent.injectionGuard !== undefined && !isCanonicalDenyInjectionGuard) preserved.add('ai.agent.injectionGuard');
    if (agent.toolHardGate !== undefined && !isCanonicalDenyToolHardGate) preserved.add('ai.agent.toolHardGate');
    if (agent.approval !== undefined && !isCanonicalDenyApproval) preserved.add('ai.agent.approval');
  }

  const assistant = asRecord(root.assistant);
  if (assistant) {
    if (Object.hasOwn(assistant, 'queue') && assistant.queue !== undefined && assistant.queue !== null) {
      deprecations.push({
        path: 'assistant.queue',
        replacement: 'advanced.queue.mailbox',
        reason: 'assistant.queue was removed (ADR 0048 H3); mailbox queueing lives under advanced.queue.mailbox.',
        severity: 'removed',
      });
    }
    for (const key of Object.keys(assistant)) {
      if (key !== 'queue') preserved.add(`assistant.${key}`);
    }
  }

  const mcpHost = asRecord(root.mcp);
  if (mcpHost) {
    for (const key of Object.keys(mcpHost)) {
      preserved.add(`mcp.${key}`);
    }
  }

  const rootA2a = asRecord(root.a2a);
  if (rootA2a) {
    for (const key of ['enabled', 'path', 'token', 'publicUrl', 'instanceId'] as const) {
      if (rootA2a[key] !== undefined) preserved.add(`a2a.${key}`);
    }
    const mailbox = asRecord(rootA2a.mailbox);
    if (mailbox) {
      for (const key of ['enabled', 'path', 'secret', 'maxBodyBytes'] as const) {
        if (mailbox[key] !== undefined) preserved.add(`a2a.mailbox.${key}`);
      }
    }
  }
}

/**
 * Losslessly normalizes a legacy `zhin.config.yml` root object (containing `ai`,
 * `assistant`, `speech`, `mcp`, `a2a`) and optional `ai.plan.yml` document into the
 * clean Orthogonal Layer-1 / Layer-2 schema, reporting deprecation notices and
 * preserved legacy keys.
 */
export function normalizeAiConfig(
  legacyRootConfig: unknown,
  legacyAiPlan?: unknown,
): NormalizeAiConfigResult {
  const root = asRecord(legacyRootConfig) ?? {};
  const hasOrthogonalTopShape =
    !('ai' in root) &&
    ('providers' in root ||
      'models' in root ||
      'persona' in root ||
      'triggers' in root ||
      'memory' in root ||
      'security' in root ||
      'imPeers' in root ||
      'advanced' in root);
  const ai = hasOrthogonalTopShape ? root : asRecord(root.ai);
  const agent = asRecord(ai?.agent);
  const speech = asRecord(root.speech);
  const plan = asRecord(legacyAiPlan);

  const deprecations: ConfigDeprecationNotice[] = [];
  const preserved = new Set<string>();

  const planResolution = normalizeLegacyAiPlanProviders(plan, deprecations);
  const providers = normalizeProviders(ai, planResolution, deprecations, preserved);
  const models = normalizeModels(
    ai,
    agent,
    speech,
    plan,
    planResolution.profileToModelRef,
    deprecations,
    preserved,
  );
  const persona = normalizePersona(root, ai, agent);
  const triggers = normalizeTriggers(ai, plan, deprecations);
  const memory = normalizeMemory(ai);
  const security = normalizeSecurity(ai, agent, deprecations);
  const mcp = normalizeMcp(ai);
  const venues =
    Array.isArray(ai?.venues) && ai.venues.length > 0
      ? ([...(ai.venues as VenueDefinition[])])
      : undefined;
  const imPeers = normalizeImPeers(ai, deprecations, preserved);
  const a2a = normalizeA2a(root, ai, deprecations);
  const advanced = normalizeAdvanced(ai, agent, plan, memory?.mode, deprecations);

  collectLegacyDeprecationsAndPreserved(root, ai, agent, security, deprecations, preserved);

  const config = (compactRecord({
    providers,
    models,
    persona,
    triggers,
    memory,
    security,
    mcp,
    venues,
    imPeers,
    a2a,
    advanced,
  }) ?? {}) as OrthogonalAiConfig;

  return {
    config,
    deprecations,
    preservedLegacyKeys: [...preserved],
  };
}

// ============================================================================
// Expansion Helpers (Orthogonal Layer 1/2 -> ZhinAgentConfig + AgentHostAIConfig)
// ============================================================================

function toPlanAuth(entry: OrthogonalProviderEntry): Record<string, unknown> {
  if (entry.apiKey) {
    const envMatch = ENV_VAR_REF_RE.exec(entry.apiKey);
    return {
      method: 'api-key',
      source: envMatch ? `env://${envMatch[1]}` : entry.apiKey,
    };
  }
  if (entry.auth === 'oauth' || entry.account === 'oauth') {
    return { method: 'oauth' };
  }
  if (entry.auth === 'none') {
    return { method: 'none' };
  }
  if (
    entry.account &&
    entry.account !== 'none' &&
    (entry.protocol === 'codex-responses' ||
      entry.protocol === 'claude-subscription' ||
      entry.protocol === 'antigravity-generate-content')
  ) {
    return { method: 'oauth' };
  }
  return { method: 'none' };
}

function toPlanLanguagePurpose(chain: readonly string[]): unknown {
  if (chain.length === 0) return undefined;
  if (chain.length === 1) return chain[0];
  return { profile: chain[0], fallbacks: chain.slice(1) };
}

function expandVoiceModels(
  voice: OrthogonalModelsConfig['voice'],
): ExpandedAiConfig['root']['speech'] | undefined {
  if (!voice) return undefined;
  let sttRef: string | undefined;
  let ttsRef: string | undefined;

  if (typeof voice === 'string' || Array.isArray(voice)) {
    const primary = toModelChainArray(voice as ModelRefOrChain)[0];
    if (!primary) return undefined;
    const lower = primary.toLowerCase();
    if (lower.includes('whisper') || lower.includes('stt') || lower.includes('asr')) {
      sttRef = primary;
    } else {
      ttsRef = primary;
    }
  } else {
    const obj = voice as OrthogonalVoiceModelsConfig;
    sttRef = toModelChainArray(obj.stt)[0];
    ttsRef = toModelChainArray(obj.tts)[0];
  }

  const stt = sttRef
    ? (() => {
        const { provider, model } = splitModelRef(sttRef);
        return {
          enabled: true,
          ...(provider ? { provider } : {}),
          ...(model ? { model } : {}),
        };
      })()
    : undefined;

  const tts = ttsRef
    ? (() => {
        const { provider, model } = splitModelRef(ttsRef);
        const usesVoiceField = provider === 'edge' || provider === 'azure';
        return {
          enabled: true,
          ...(provider ? { provider } : {}),
          ...(model ? (usesVoiceField ? { voice: model } : { model }) : {}),
        };
      })()
    : undefined;

  return compactRecord({ stt, tts }) as ExpandedAiConfig['root']['speech'] | undefined;
}

function buildExpandedAiPlan(
  orthogonal: OrthogonalAiConfig,
  ambientMinConfidence: number | undefined,
  ambientMode: 'active' | 'shadow' | undefined,
): Record<string, unknown> | undefined {
  const providers = orthogonal.providers ?? {};
  const models = orthogonal.models;
  const overrides = models?.overrides;
  const ambientTuning = orthogonal.advanced?.queue?.ambientTuning;

  const services: Record<string, Record<string, unknown>> = {};
  const accounts: Record<string, Record<string, unknown>> = {};
  const profiles: Record<string, Record<string, unknown>> = {};

  const ensureProvider = (alias: string): string => {
    if (!services[alias]) {
      const entry = providers[alias] ?? { protocol: 'openai-compatible' };
      const { driver } = expandDriverAndProtocol(entry.protocol, entry.baseUrl);
      services[alias] = {
        driver,
        ...(entry.baseUrl ? { options: { baseUrl: entry.baseUrl } } : {}),
        models: {},
      };
      const accountAlias =
        entry.account && entry.account !== 'oauth' && entry.account !== 'none'
          ? entry.account
          : alias;
      if (!accounts[accountAlias]) {
        accounts[accountAlias] = {
          service: alias,
          auth: toPlanAuth(entry),
        };
      }
      for (const declaredModel of entry.models ?? []) {
        ensureModel(alias, accountAlias, declaredModel, ['language']);
      }
    }
    const entry = providers[alias];
    return entry?.account && entry.account !== 'oauth' && entry.account !== 'none'
      ? entry.account
      : alias;
  };

  const ensureModel = (
    serviceAlias: string,
    accountAlias: string,
    modelId: string,
    kinds: readonly ('language' | 'decision' | 'image')[],
  ): string => {
    const entry = providers[serviceAlias] ?? { protocol: 'openai-compatible' };
    const { modelProtocol } = expandDriverAndProtocol(entry.protocol, entry.baseUrl);
    const serviceModels = services[serviceAlias].models as Record<string, Record<string, unknown>>;
    if (!serviceModels[modelId]) {
      serviceModels[modelId] = {
        id: modelId,
        kinds: [...kinds],
        protocol: modelProtocol,
      };
    }
    const profileKey = `${serviceAlias}/${modelId}`;
    if (!profiles[profileKey]) {
      profiles[profileKey] = {
        account: accountAlias,
        model: modelId,
      };
    }
    return profileKey;
  };

  for (const providerAlias of Object.keys(providers)) {
    ensureProvider(providerAlias);
  }

  const registerChain = (
    refOrChain: ModelRefOrChain | undefined,
    kinds: readonly ('language' | 'decision' | 'image')[],
  ): string[] => {
    const items = toModelChainArray(refOrChain);
    return items.map((ref) => {
      const parsed = splitModelRef(ref);
      const serviceAlias = parsed.provider ?? Object.keys(providers)[0] ?? 'default';
      const accountAlias = ensureProvider(serviceAlias);
      return ensureModel(serviceAlias, accountAlias, parsed.model, kinds);
    });
  };

  const purposes: Record<string, unknown> = {};

  const chatChain = registerChain(models?.chat, ['language']);
  if (chatChain.length > 0) purposes.chat = toPlanLanguagePurpose(chatChain);

  const fastChain = registerChain(overrides?.summary ?? models?.fast, ['language']);
  if (fastChain.length > 0) purposes.summary = toPlanLanguagePurpose(fastChain);

  const visionChain = registerChain(models?.vision, ['language']);
  if (visionChain.length > 0) {
    purposes.perception = {
      profile: visionChain[0],
      ...(visionChain.length > 1 ? { fallbacks: visionChain.slice(1) } : {}),
    };
  }

  const imageChain = registerChain(models?.image, ['image']);
  if (imageChain.length > 0) purposes.image = imageChain[0];

  const ambientChain = registerChain(overrides?.ambient, ['language', 'decision']);
  if (
    ambientChain.length > 0 ||
    ambientMinConfidence !== undefined ||
    ambientMode !== undefined ||
    ambientTuning?.compare ||
    ambientTuning?.timeoutMs !== undefined
  ) {
    const ambientPolicy = compactRecord({
      ...(ambientChain.length > 0 ? { profile: ambientChain[0] } : {}),
      ...(ambientChain.length > 1 ? { fallbacks: ambientChain.slice(1) } : {}),
      compare: ambientTuning?.compare,
      minConfidence: ambientMinConfidence,
      mode: ambientMode,
      timeoutMs: ambientTuning?.timeoutMs,
    });
    if (ambientPolicy) purposes.ambient = ambientPolicy;
  }

  const agentsPurposes: Record<string, unknown> = {};
  const adaptersPurposes: Record<string, unknown> = {};
  const endpointsPurposes: Record<string, unknown> = {};
  const scenesPurposes: Record<string, unknown> = {};
  const decisionsPurposes: Record<string, unknown> = {};

  if (overrides?.agents) {
    for (const [name, chain] of Object.entries(overrides.agents)) {
      const resolved = registerChain(chain, ['language']);
      if (resolved.length > 0) agentsPurposes[name] = toPlanLanguagePurpose(resolved);
    }
  }
  if (overrides?.adapters) {
    for (const [name, chain] of Object.entries(overrides.adapters)) {
      const resolved = registerChain(chain, ['language']);
      if (resolved.length > 0) adaptersPurposes[name] = { chat: toPlanLanguagePurpose(resolved) };
    }
  }
  if (overrides?.endpoints) {
    for (const [name, chain] of Object.entries(overrides.endpoints)) {
      const resolved = registerChain(chain, ['language']);
      if (resolved.length > 0) endpointsPurposes[name] = { chat: toPlanLanguagePurpose(resolved) };
    }
  }
  if (overrides?.scenes) {
    for (const [name, chain] of Object.entries(overrides.scenes)) {
      const resolved = registerChain(chain, ['language']);
      if (resolved.length > 0) scenesPurposes[name] = { chat: toPlanLanguagePurpose(resolved) };
    }
  }
  if (overrides?.decisions) {
    for (const [task, chain] of Object.entries(overrides.decisions)) {
      const resolved = registerChain(chain, ['decision']);
      if (resolved.length > 0) {
        decisionsPurposes[task] = { mode: 'active', profile: resolved[0] };
      }
    }
  }

  // Flat scoped override keys (`agent:foo`, `adapter:qq`, `endpoint:bot1`, `scene:group:1`, `decision:tools`)
  if (overrides) {
    for (const [key, value] of Object.entries(overrides)) {
      if (
        ['summary', 'ambient', 'agents', 'adapters', 'endpoints', 'scenes', 'decisions'].includes(key) ||
        !value ||
        (typeof value !== 'string' && !Array.isArray(value))
      ) {
        continue;
      }
      const colon = key.indexOf(':');
      if (colon <= 0) continue;
      const scope = key.slice(0, colon);
      const target = key.slice(colon + 1);
      if (!target) continue;
      if (scope === 'agent') {
        const resolved = registerChain(value as ModelRefOrChain, ['language']);
        if (resolved.length > 0) agentsPurposes[target] = toPlanLanguagePurpose(resolved);
      } else if (scope === 'adapter') {
        const resolved = registerChain(value as ModelRefOrChain, ['language']);
        if (resolved.length > 0) adaptersPurposes[target] = { chat: toPlanLanguagePurpose(resolved) };
      } else if (scope === 'endpoint') {
        const resolved = registerChain(value as ModelRefOrChain, ['language']);
        if (resolved.length > 0) endpointsPurposes[target] = { chat: toPlanLanguagePurpose(resolved) };
      } else if (scope === 'scene') {
        const resolved = registerChain(value as ModelRefOrChain, ['language']);
        if (resolved.length > 0) scenesPurposes[target] = { chat: toPlanLanguagePurpose(resolved) };
      } else if (scope === 'decision') {
        const resolved = registerChain(value as ModelRefOrChain, ['decision']);
        if (resolved.length > 0) decisionsPurposes[target] = { mode: 'active', profile: resolved[0] };
      }
    }
  }

  if (Object.keys(agentsPurposes).length > 0) purposes.agents = agentsPurposes;
  if (Object.keys(adaptersPurposes).length > 0) purposes.adapters = adaptersPurposes;
  if (Object.keys(endpointsPurposes).length > 0) purposes.endpoints = endpointsPurposes;
  if (Object.keys(scenesPurposes).length > 0) purposes.scenes = scenesPurposes;
  if (Object.keys(decisionsPurposes).length > 0) purposes.decisions = decisionsPurposes;

  if (
    Object.keys(services).length === 0 &&
    Object.keys(accounts).length === 0 &&
    Object.keys(profiles).length === 0 &&
    Object.keys(purposes).length === 0
  ) {
    return undefined;
  }

  return {
    version: 1,
    ...(Object.keys(services).length > 0 ? { services } : {}),
    ...(Object.keys(accounts).length > 0 ? { accounts } : {}),
    ...(Object.keys(profiles).length > 0 ? { profiles } : {}),
    ...(Object.keys(purposes).length > 0 ? { purposes } : {}),
  };
}

function expandPersonaText(persona: OrthogonalPersonaConfig | undefined): string | undefined {
  if (!persona) return undefined;
  const instructions = asNonEmptyString(persona.instructions);
  const style = asNonEmptyString(persona.style);
  if (instructions && style) return `${instructions}\n\nStyle: ${style}`;
  if (instructions) return instructions;
  if (style) return `Style: ${style}`;
  return undefined;
}

function expandTriggerConfig(
  triggers: OrthogonalTriggersConfig | undefined,
  queue: OrthogonalAdvancedQueueConfig | undefined,
): {
  readonly trigger?: AgentStartupConfig['trigger'];
  readonly ambientMinConfidence?: number;
  readonly ambientMode?: 'active' | 'shadow';
} {
  const tuning = queue?.ambientTuning;
  let ambientConfig: AmbientEngagementConfig | undefined;
  let ambientMinConfidence: number | undefined;
  let ambientMode: 'active' | 'shadow' | undefined;

  if (triggers?.ambient === 'off') {
    if (tuning?.minConfidence !== undefined) {
      ambientMinConfidence = tuning.minConfidence;
    }
    if (tuning?.mode === 'shadow') {
      ambientMode = 'shadow';
      ambientConfig = {
        conversations: tuning.conversations ? [...tuning.conversations] : [],
        ...(tuning.judgeIntervalMs !== undefined ? { judgeIntervalMs: tuning.judgeIntervalMs } : {}),
        ...(tuning.quietMs !== undefined ? { quietMs: tuning.quietMs } : {}),
        ...(tuning.cooldownMs !== undefined ? { cooldownMs: tuning.cooldownMs } : {}),
        ...(tuning.maxPerHour !== undefined ? { maxPerHour: tuning.maxPerHour } : {}),
        ...(tuning.conversationWindowMs !== undefined ? { conversationWindowMs: tuning.conversationWindowMs } : {}),
        ...(tuning.minConfidence !== undefined ? { minConfidence: tuning.minConfidence } : {}),
        mode: 'shadow',
      };
    } else {
      ambientConfig = {
        conversations: [],
        ...(tuning?.minConfidence !== undefined ? { minConfidence: tuning.minConfidence } : {}),
      };
    }
  } else if (triggers?.ambient === 'subtle' || triggers?.ambient === 'active') {
    ambientMinConfidence =
      tuning?.minConfidence !== undefined
        ? tuning.minConfidence
        : triggers.ambient === 'subtle'
          ? DEFAULT_SUBTLE_MIN_CONFIDENCE
          : DEFAULT_ACTIVE_MIN_CONFIDENCE;
    ambientMode = 'active';
    ambientConfig = {
      conversations: tuning?.conversations ? [...tuning.conversations] : ['*'],
      ...(tuning?.judgeIntervalMs !== undefined ? { judgeIntervalMs: tuning.judgeIntervalMs } : {}),
      ...(tuning?.quietMs !== undefined ? { quietMs: tuning.quietMs } : {}),
      ...(tuning?.cooldownMs !== undefined ? { cooldownMs: tuning.cooldownMs } : {}),
      ...(tuning?.maxPerHour !== undefined ? { maxPerHour: tuning.maxPerHour } : {}),
      ...(tuning?.conversationWindowMs !== undefined ? { conversationWindowMs: tuning.conversationWindowMs } : {}),
      minConfidence: ambientMinConfidence,
      mode: ambientMode,
    };
  } else if (tuning) {
    const { compare: _c, timeoutMs: _t, ...restTuning } = tuning;
    if (tuning.minConfidence !== undefined) {
      ambientMinConfidence = tuning.minConfidence;
    }
    if (Object.keys(restTuning).length > 0) {
      ambientConfig = restTuning as AmbientEngagementConfig;
    }
  }

  let prefixes: string[] | undefined;
  if (queue?.triggerPrefixes) {
    prefixes = [...queue.triggerPrefixes];
  } else if (triggers?.mentionOnly === true) {
    prefixes = [];
  } else if (triggers?.mentionOnly === false) {
    prefixes = [...DEFAULT_TRIGGER_PREFIXES];
  }

  const triggerEnabled = triggers?.enabled !== undefined
    ? triggers.enabled
    : (triggers || queue?.triggerPrefixes || queue?.ignorePrefixes || queue?.respondToPrivate !== undefined
      ? true
      : undefined);
  const respondToAt = triggers?.respondToAt !== undefined
    ? triggers.respondToAt
    : (triggers?.mentionOnly !== undefined ? true : undefined);

  const trigger = compactRecord({
    ...(triggerEnabled !== undefined ? { enabled: triggerEnabled } : {}),
    prefixes,
    ...(respondToAt !== undefined ? { respondToAt } : {}),
    respondToPrivate: queue?.respondToPrivate,
    ...(triggers?.keywords?.length ? { keywords: [...triggers.keywords] } : {}),
    ...(queue?.ignorePrefixes ? { ignorePrefixes: [...queue.ignorePrefixes] } : {}),
    timeout: queue?.triggerTimeoutMs,
    thinkingMessage: queue?.thinkingMessage,
    errorTemplate: queue?.errorTemplate,
    ambient: ambientConfig,
    sceneEvents: queue?.sceneEvents,
  }) as AgentStartupConfig['trigger'] | undefined;

  return { trigger, ambientMinConfidence, ambientMode };
}

function expandMemoryConfig(
  memory: OrthogonalMemoryConfig | undefined,
  context: OrthogonalAdvancedContextConfig | undefined,
): AgentStartupConfig['memory'] | undefined {
  const mode = memory?.mode;
  const budgets = context?.memoryBudgets;
  const recall = context?.semanticRecall;
  const autoConsolidate = context?.semanticAutoConsolidate;

  if (!mode) {
    if (!budgets && !recall && autoConsolidate === undefined) return undefined;
    return compactRecord({
      budgets,
      ...(recall || autoConsolidate !== undefined
        ? {
            semantic: compactRecord({
              autoConsolidate,
              recall,
            }),
          }
        : {}),
    }) as AgentStartupConfig['memory'] | undefined;
  }

  switch (mode) {
    case 'off':
      return {
        enabled: false,
        semantic: {
          enabled: false,
          autoConsolidate: false,
          recall: { enabled: false },
        },
      };
    case 'session':
      return {
        enabled: true,
        budgets: {
          ...(budgets ?? {}),
          platform: 0,
          global: 0,
          daily: 0,
        },
        semantic: {
          enabled: false,
          autoConsolidate: false,
        },
      };
    case 'standard':
      return {
        enabled: true,
        ...(budgets ? { budgets } : {}),
        semantic: {
          enabled: false,
        },
      };
    case 'full':
      return {
        enabled: true,
        ...(budgets ? { budgets } : {}),
        semantic: {
          enabled: true,
          autoConsolidate: autoConsolidate ?? true,
          recall: recall ?? { enabled: true },
        },
      };
  }
}

function expandSecurityConfig(security: OrthogonalSecurityConfig | undefined): {
  readonly agentFields: Partial<ZhinAgentConfig>;
  readonly masterShell?: 'off' | 'isolated';
} {
  if (!security) return { agentFields: {} };
  const agentFields: Partial<ZhinAgentConfig> = {};
  let masterShell: 'off' | 'isolated' | undefined;

  if (security.profile === 'strict') {
    agentFields.execSecurity = 'deny';
    agentFields.execPreset = 'readonly';
    agentFields.network = { enabled: false };
    masterShell = 'off';
  } else if (security.profile === 'balanced') {
    agentFields.execSecurity = 'allowlist';
    agentFields.execPreset = 'readonly';
  } else if (security.profile === 'developer') {
    agentFields.execSecurity = 'allowlist';
    agentFields.execPreset = 'development';
    agentFields.network = { enabled: true };
    masterShell = 'isolated';
  }

  if (security.approval === 'auto') {
    agentFields.execApprovalMode = 'auto';
  } else if (security.approval === 'ask') {
    agentFields.execApprovalMode = 'ask';
  } else if (security.approval === 'deny') {
    agentFields.execApprovalMode = 'ask';
    if (!agentFields.execSecurity) agentFields.execSecurity = 'deny';
    agentFields.injectionGuard = { confirmHighRisk: 'always' };
    agentFields.toolHardGate = { allowFunds: false, approvalTimeoutMs: 0 };
    agentFields.approval = { adminSelfApprove: false };
  }

  if (security.allow && security.allow.length > 0) {
    agentFields.execAllowlist = [...security.allow];
  }
  if (security.allowedTools && security.allowedTools.length > 0) {
    agentFields.allowedTools = [...security.allowedTools];
  }
  if (security.deny && security.deny.length > 0) {
    agentFields.disabledTools = [...security.deny];
  }

  return { agentFields, masterShell };
}

function expandMcpConfig(mcp: OrthogonalMcpConfig | undefined): {
  readonly mcpServers?: AgentStartupConfig['mcpServers'];
  readonly agentBindings: Record<string, AgentBindingConfig>;
} {
  const agentBindings: Record<string, AgentBindingConfig> = {};
  if (!mcp) return { agentBindings };

  const rawEntries: OrthogonalMcpServerEntry[] = Array.isArray(mcp)
    ? [...mcp]
    : Object.entries(mcp as Readonly<Record<string, OrthogonalMcpEntryInput>>).map(([name, item]) => ({
        ...item,
        name: item.name ?? name,
      }));

  if (rawEntries.length === 0) return { agentBindings };

  const mcpServers: NonNullable<AgentStartupConfig['mcpServers']> = rawEntries.map((entry) => {
    for (const agentRef of entry.agents ?? []) {
      const agentName = typeof agentRef === 'string' ? agentRef : agentRef.name;
      const binding = (agentBindings[agentName] ??= {});
      const list = [...(binding.mcpServers ?? [])];
      list.push(
        typeof agentRef !== 'string' && agentRef.permit
          ? { name: entry.name, permit: agentRef.permit }
          : entry.name,
      );
      binding.mcpServers = list;
    }

    return {
      name: entry.name,
      transport: entry.transport,
      ...(entry.url ? { url: entry.url } : {}),
      ...(entry.command ? { command: entry.command } : {}),
      ...(entry.args ? { args: [...entry.args] } : {}),
      ...(entry.env ? { env: { ...entry.env } } : {}),
      ...(entry.headers ? { headers: { ...entry.headers } } : {}),
      ...(entry.permit !== undefined ? { permit: entry.permit } : {}),
    };
  });

  return { mcpServers, agentBindings };
}

function expandImPeersConfig(
  imPeers: readonly OrthogonalImPeer[] | undefined,
): readonly ExternalPeerConfig[] | undefined {
  if (!imPeers || imPeers.length === 0) return undefined;
  return imPeers.map((peer) => {
    if (typeof peer !== 'string') {
      return {
        platform: peer.platform,
        userId: peer.userId,
        ...(peer.label ? { label: peer.label } : {}),
      };
    }
    const colon = peer.indexOf(':');
    if (colon > 0) {
      return {
        platform: peer.slice(0, colon),
        userId: peer.slice(colon + 1),
      };
    }
    return {
      platform: 'im',
      userId: peer,
    };
  });
}

function expandA2aConfig(
  a2a: OrthogonalA2aConfig | undefined,
): ExpandedAiConfig['root']['a2a'] | undefined {
  const peers = a2a?.peers;
  if (!peers || peers.length === 0) return undefined;

  const mailboxPeers: ExpandedA2aMailboxPeerConfig[] = peers.map((peer) => {
    const authToken =
      typeof peer.auth === 'string'
        ? peer.auth
        : peer.auth?.token;
    const authorityCeiling = peer.budgetCeiling
      ? ({
          ...(peer.authorityCeiling ?? {}),
          defaultBudget: peer.authorityCeiling?.defaultBudget ?? peer.budgetCeiling,
        } as AgentCeiling | RemoteAuthorityCeiling)
      : peer.authorityCeiling;

    return {
      actor: peer.id,
      url: peer.url,
      ...(authToken ? { token: authToken } : {}),
      ...(peer.timeoutMs !== undefined ? { timeoutMs: peer.timeoutMs } : {}),
      ...(authorityCeiling ? { authorityCeiling } : {}),
    };
  });

  return {
    peers: [...peers],
    mailbox: {
      peers: mailboxPeers,
    },
  };
}

const ORTHOGONAL_EXCLUSIVE_AI_KEYS = [
  'models',
  'persona',
  'triggers',
  'security',
  'mcp',
  'imPeers',
  'a2a',
  'advanced',
] as const;

/**
 * Returns true when `rawAi` uses Orthogonal Layer-1/Layer-2 keys rather than legacy runtime keys.
 */
export function isOrthogonalAiConfig(rawAi: unknown): rawAi is OrthogonalAiConfig {
  const ai = asRecord(rawAi);
  if (!ai) return false;
  if (ORTHOGONAL_EXCLUSIVE_AI_KEYS.some((key) => Object.hasOwn(ai, key) && ai[key] !== undefined)) {
    return true;
  }
  const memory = asRecord(ai.memory);
  if (memory && typeof memory.mode === 'string') {
    return true;
  }
  const providers = asRecord(ai.providers);
  if (providers) {
    return Object.values(providers).some((entry) => {
      const rec = asRecord(entry);
      return rec !== undefined && typeof rec.protocol === 'string' && !('sdk' in rec);
    });
  }
  return false;
}

/**
 * Expands an `OrthogonalAiConfig` back into the runtime structures expected by
 * existing `ZhinAgentConfig`, `AgentStartupConfig` (`AgentHostAIConfig`), `speech`,
 * `a2a`, and `ai.plan.yml` so Layer-1/2 configs work immediately with zero
 * runtime regressions.
 */
export function expandOrthogonalAiConfig(orthogonal: OrthogonalAiConfig): ExpandedAiConfig {
  const budget = orthogonal.advanced?.budget;
  const queue = orthogonal.advanced?.queue;
  const resilience = orthogonal.advanced?.resilience;
  const ctx = orthogonal.advanced?.context;
  const debug = orthogonal.advanced?.debug;

  const personaText = expandPersonaText(orthogonal.persona);
  const nickname = asNonEmptyString(orthogonal.persona?.name);
  const locale = asNonEmptyString(orthogonal.persona?.language);

  const { trigger, ambientMinConfidence, ambientMode } = expandTriggerConfig(
    orthogonal.triggers,
    queue,
  );
  const memory = expandMemoryConfig(orthogonal.memory, ctx);
  const { agentFields: securityAgentFields, masterShell } = expandSecurityConfig(orthogonal.security);
  const { mcpServers, agentBindings } = expandMcpConfig(orthogonal.mcp);
  const externalPeers = expandImPeersConfig(orthogonal.imPeers);
  const a2a = expandA2aConfig(orthogonal.a2a);
  const speech = expandVoiceModels(orthogonal.models?.voice);
  const aiPlan = buildExpandedAiPlan(orthogonal, ambientMinConfidence, ambientMode);

  if (nickname) {
    agentBindings.zhin = {
      ...(agentBindings.zhin ?? {}),
      nickname,
    };
  }

  const chatChain = toModelChainArray(orthogonal.models?.chat);

  const zhinAgentConfig = (compactRecord({
    persona: personaText,
    ...(chatChain.length === 1 && !aiPlan ? { chatModel: chatChain[0] } : {}),
    ...securityAgentFields,
    // Budget
    maxIterations: budget?.maxIterations,
    maxSubagentIterations: budget?.maxSubagentIterations,
    timeout: budget?.timeoutMs,
    maxTools: budget?.maxTools,
    toolBudget: budget?.toolBudget,
    usageQuota: budget?.usageQuota,
    rateLimit: budget?.rateLimit,
    schedule: budget?.schedule,
    toolExecution: budget?.toolExecution,
    deferredTools: budget?.deferredTools,
    reactions: budget?.reactions,
    // Queue
    mailbox: queue?.mailbox,
    steeringMode: queue?.steeringMode,
    followUpMode: queue?.followUpMode,
    // Resilience
    providerResilience: resilience?.providerResilience,
    modelHarness: resilience?.modelHarness,
    modelSizeHint: resilience?.modelSizeHint,
    skillInstructionMaxChars: resilience?.skillInstructionMaxChars,
    promptCache: resilience?.promptCache,
    promptCacheRetention: resilience?.promptCacheRetention,
    promptCacheKeyPrefix: resilience?.promptCacheKeyPrefix,
    // Context
    contextTokens: ctx?.contextTokens,
    maxHistoryShare: ctx?.maxHistoryShare,
    contextTailMessageLimit: ctx?.contextTailMessageLimit,
    compaction: ctx?.compaction,
    contextPaths: ctx?.contextPaths ? [...ctx.contextPaths] : undefined,
    systemPromptMaxChars: ctx?.systemPromptMaxChars,
    toneAwareness: ctx?.toneAwareness,
    // Debug
    phaseTrace: debug?.phaseTrace,
    promptTrace: debug?.promptTrace,
    promptTraceVerbose: debug?.promptTraceVerbose,
    recordRequestBodies: debug?.recordRequestBodies,
    gitStatus: debug?.gitStatus,
    thinkingPreview: debug?.thinkingPreview,
    thinkingPreviewMaxLength: debug?.thinkingPreviewMaxLength,
    outputSchema: debug?.outputSchema,
  }) ?? {}) as ZhinAgentConfig;

  const startupContext = compactRecord({
    enabled: ctx?.enabled,
    maxRecentMessages: ctx?.maxRecentMessages,
    historyTokens: ctx?.historyTokens as NonNullable<AgentStartupConfig['context']>['historyTokens'],
    summaryThreshold: ctx?.summaryThreshold,
    keepAfterSummary: ctx?.keepAfterSummary,
    maxContextTokens: ctx?.maxContextTokens,
    summaryPrompt: ctx?.summaryPrompt,
  }) as AgentStartupConfig['context'] | undefined;

  const usage =
    debug?.usageRetentionDays !== undefined ? { retentionDays: debug.usageRetentionDays } : undefined;
  const audit =
    debug?.auditRetentionDays !== undefined ? { retentionDays: debug.auditRetentionDays } : undefined;

  const startupAgentConfig = compactRecord({
    ...zhinAgentConfig,
    masterShell,
  }) as AgentStartupConfig['agent'] | undefined;

  const ai = (compactRecord({
    venues: orthogonal.venues ? [...orthogonal.venues] : undefined,
    externalPeers,
    agents: Object.keys(agentBindings).length > 0 ? agentBindings : undefined,
    sessions: ctx?.sessions,
    context: startupContext,
    multimodal: ctx?.multimodal,
    memory,
    knowledge: ctx?.knowledge,
    mcpServers,
    agent: startupAgentConfig,
    trigger,
    usage,
    audit,
  }) ?? {}) as AgentHostAIConfig;

  const root = (compactRecord({
    locale,
    speech,
    a2a,
  }) ?? {}) as Omit<ExpandedAiConfig['root'], 'ai'>;

  return {
    root: {
      ...root,
      ai,
    },
    ai,
    agent: zhinAgentConfig,
    ...(aiPlan ? { aiPlan } : {}),
  };
}
