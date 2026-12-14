/**
 * Pure Layer 1/2 AI configuration migration helper (`zhin ai migrate-config`).
 *
 * Reads `<projectRoot>/zhin.config.yml` (and optional `<projectRoot>/ai.plan.yml`)
 * without importing `zhin.js` or `@zhin.js/agent` (ADR 0054) and without ever
 * expanding `${ENV_VAR}` placeholders.
 *
 * Targets the exact Orthogonal Layer-1/Layer-2 schema defined in
 * `@zhin.js/agent` (`OrthogonalAiConfig`).
 */
import { access, mkdir, readFile, rename, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { withDependencyTransactionLock } from '@zhin.js/host-http';
import { isDeepStrictEqual } from 'node:util';
import { atomicWriteFile, YamlConfigDocument } from '@zhin.js/runtime';
import { Document, isMap, isNode, isScalar, parseDocument } from 'yaml';

export type AmbientTriggerLevel = 'off' | 'subtle' | 'active';
export type SecurityProfile = 'strict' | 'balanced' | 'developer';
export type ApprovalMode = 'auto' | 'ask' | 'deny';
export type MemoryMode = 'off' | 'session' | 'standard' | 'full';

export interface MigrateProjectAiConfigOptions {
  /** Write migrated `zhin.config.yml`, create `.bak` backup, and archive `ai.plan.yml`. Default false (dry-run). */
  readonly write?: boolean;
  /** Optional explicit config filename relative to `projectRoot` (defaults to `zhin.config.yml` / `zhin.config.yaml`). */
  readonly configFile?: string;
}

export interface AiConfigMigrationSummary {
  readonly beforeLeafCount: number;
  readonly afterLeafCount: number;
  readonly deprecations: readonly string[];
  readonly movedFiles: readonly string[];
}

export interface MigrateProjectAiConfigResult {
  readonly migratedYaml: string;
  readonly summary: AiConfigMigrationSummary;
  readonly backupPath?: string;
  readonly configPath?: string;
  readonly hasConfig: boolean;
}

type JsonMap = Record<string, unknown>;

interface OptionalFileState {
  readonly exists: boolean;
  readonly path: string;
  readonly source: string;
  readonly mode?: number;
}

interface ParsedYamlState {
  readonly data: JsonMap;
  readonly doc: Document | null;
  readonly isEmpty: boolean;
}

const DEFAULT_TRIGGER_PREFIXES = ['#', 'AI:'] as const;
const SUBTLE_CONFIDENCE_CUTOFF = 0.75;

function asMap(value: unknown): JsonMap | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return value as JsonMap;
}

function asString(value: unknown): string | undefined {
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
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter(Boolean);
  return items.length > 0 ? items : undefined;
}

function uniqueStrings(values: readonly (string | undefined)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    if (!raw) continue;
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function sameStringArray(a: readonly string[] | undefined, b: readonly string[]): boolean {
  if (!a || a.length !== b.length) return false;
  return a.every((value, index) => value === b[index]);
}

function pruneEmpty(value: unknown): unknown {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    const items = value.map(pruneEmpty).filter((entry) => entry !== undefined);
    return items.length > 0 ? items : undefined;
  }
  const result: JsonMap = {};
  for (const [key, entry] of Object.entries(value as JsonMap)) {
    const cleaned = pruneEmpty(entry);
    if (cleaned !== undefined) result[key] = cleaned;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

/** Counts configuration leaf nodes (primitives and non-root empty containers). */
export function countConfigLeaves(value: unknown, isRoot = true): number {
  if (value === undefined) return 0;
  if (value === null || typeof value !== 'object') return 1;
  if (Array.isArray(value)) {
    if (value.length === 0) return isRoot ? 0 : 1;
    let total = 0;
    for (const item of value) total += countConfigLeaves(item, false);
    return total;
  }
  const entries = Object.entries(value as JsonMap).filter(([, entry]) => entry !== undefined);
  if (entries.length === 0) return isRoot ? 0 : 1;
  let total = 0;
  for (const [, entry] of entries) total += countConfigLeaves(entry, false);
  return total;
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function readOptionalFile(filePath: string): Promise<OptionalFileState> {
  try {
    const [source, fileStat] = await Promise.all([readFile(filePath, 'utf8'), stat(filePath)]);
    return { exists: true, path: filePath, source, mode: fileStat.mode };
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return { exists: false, path: filePath, source: '' };
    }
    throw error;
  }
}

async function resolveProjectConfigPath(root: string, explicitFile?: string): Promise<OptionalFileState> {
  if (explicitFile) {
    return readOptionalFile(resolve(root, explicitFile));
  }
  for (const name of ['zhin.config.yml', 'zhin.config.yaml']) {
    const candidate = join(root, name);
    if (await fileExists(candidate)) {
      return readOptionalFile(candidate);
    }
  }
  return { exists: false, path: join(root, 'zhin.config.yml'), source: '' };
}

async function resolveOptionalPlanFile(root: string): Promise<OptionalFileState> {
  for (const name of ['ai.plan.yml', 'ai.plan.yaml']) {
    const candidate = join(root, name);
    if (await fileExists(candidate)) {
      return readOptionalFile(candidate);
    }
  }
  return { exists: false, path: join(root, 'ai.plan.yml'), source: '' };
}

function parseYamlSource(filePath: string, source: string): ParsedYamlState {
  if (!source.trim()) {
    return { data: {}, doc: null, isEmpty: true };
  }
  const doc = parseDocument(source, { prettyErrors: true, strict: true });
  if (doc.errors.length > 0) {
    throw new Error(`Cannot parse YAML config ${filePath}: ${doc.errors.map((err) => err.message).join('; ')}`);
  }
  const js = doc.toJS({ maxAliasCount: 100 });
  if (js === null || js === undefined) {
    return { data: {}, doc: null, isEmpty: true };
  }
  const obj = asMap(js);
  if (!obj) {
    throw new Error(`YAML root in ${filePath} must be a mapping object`);
  }
  return { data: obj, doc, isEmpty: false };
}

/** Convert `env://VAR_NAME` into `${VAR_NAME}` without resolving any secret values. */
function normalizeEnvSourcePlaceholder(source: unknown): string | undefined {
  const text = asString(source);
  if (!text) return undefined;
  const envMatch = /^env:\/\/([A-Za-z_][A-Za-z0-9_]*)$/u.exec(text);
  if (envMatch?.[1]) {
    return `\${${envMatch[1]}}`;
  }
  return text;
}

function addDeprecation(list: string[], message: string): void {
  if (!list.includes(message)) list.push(message);
}

function formatProviderModelRef(provider: string | undefined, model: string | undefined): string | undefined {
  const cleanModel = asString(model);
  if (!cleanModel) return undefined;
  const cleanProvider = asString(provider);
  if (!cleanProvider) return cleanModel;
  return cleanModel.startsWith(`${cleanProvider}/`) ? cleanModel : `${cleanProvider}/${cleanModel}`;
}

function normalizeProtocol(rawProtocol: string | undefined, driverOrSdk: string | undefined): string {
  const proto = asString(rawProtocol);
  const driver = asString(driverOrSdk);
  if (proto === 'anthropic-messages') return 'anthropic';
  if (proto === 'google-generate-content') return 'google';
  if (proto === 'openai-chat') {
    if (driver === 'openai-compatible') return 'openai-compatible';
    if (driver === 'deepseek') return 'deepseek';
    if (driver === 'ollama') return 'ollama';
    return 'openai-chat';
  }
  if (proto) return proto;
  if (driver === 'openai') return 'openai-chat';
  if (driver === 'anthropic' || driver === 'claude-subscription') return 'anthropic';
  if (driver === 'google' || driver === 'antigravity') return 'google';
  if (driver === 'codex' || driver === 'opencode-go' || driver === 'opencode-zen') return 'openai-responses';
  return driver ?? 'openai-compatible';
}

interface PlanResolution {
  readonly providers: JsonMap;
  readonly profileToModelRef: ReadonlyMap<string, string>;
  readonly profileParams: ReadonlyMap<string, JsonMap>;
}

function resolvePlanFile(planData: JsonMap, deprecations: string[]): PlanResolution {
  const providers: JsonMap = {};
  const profileToModelRef = new Map<string, string>();
  const profileParams = new Map<string, JsonMap>();

  const services = asMap(planData.services) ?? {};
  const accounts = asMap(planData.accounts) ?? {};
  const profiles = asMap(planData.profiles) ?? {};

  const accountsByService = new Map<string, Array<{ alias: string; account: JsonMap }>>();
  for (const [alias, rawAccount] of Object.entries(accounts)) {
    const account = asMap(rawAccount);
    if (!account) continue;
    const serviceAlias = asString(account.service);
    if (!serviceAlias) continue;
    const list = accountsByService.get(serviceAlias) ?? [];
    list.push({ alias, account });
    accountsByService.set(serviceAlias, list);
  }

  const accountToProviderKey = new Map<string, string>();

  const buildProviderEntry = (
    service: JsonMap,
    account: JsonMap | undefined,
    providerKey: string,
    accountAlias?: string,
  ): JsonMap => {
    const rawDriver = service.driver;
    const driver = typeof rawDriver === 'string'
      ? asString(rawDriver)
      : asString(asMap(rawDriver)?.id);
    const rawModels = asMap(service.models);
    const modelIds = rawModels ? Object.keys(rawModels) : [];
    const firstModel = rawModels && modelIds[0] ? asMap(rawModels[modelIds[0]]) : undefined;
    const protocol = normalizeProtocol(asString(firstModel?.protocol), driver);
    const options = asMap(service.options);
    const baseUrl = asString(options?.baseUrl) ?? asString(options?.host);

    const entry: JsonMap = { protocol };

    if (account) {
      const auth = asMap(account.auth);
      const method = asString(auth?.method);
      if (method === 'api-key') {
        const placeholder = normalizeEnvSourcePlaceholder(auth?.source);
        if (placeholder) entry.apiKey = placeholder;
      } else if (method === 'oauth') {
        entry.account = accountAlias && accountAlias !== providerKey ? accountAlias : 'oauth';
      }
      if (method !== 'oauth' && accountAlias && accountAlias !== providerKey && accountAlias !== 'default') {
        entry.account = accountAlias;
      }
    }

    if (baseUrl) entry.baseUrl = baseUrl;
    if (modelIds.length > 0) entry.models = modelIds;
    return entry;
  };

  for (const [serviceAlias, rawService] of Object.entries(services)) {
    const service = asMap(rawService);
    if (!service) continue;
    const boundAccounts = accountsByService.get(serviceAlias) ?? [];
    if (boundAccounts.length === 0) {
      providers[serviceAlias] = buildProviderEntry(service, undefined, serviceAlias);
      continue;
    }
    boundAccounts.forEach(({ alias, account }, index) => {
      let providerKey = index === 0 ? serviceAlias : alias;
      if (index > 0 && Object.hasOwn(providers, providerKey)) {
        providerKey = `${serviceAlias}-${alias}`;
      }
      providers[providerKey] = buildProviderEntry(service, account, providerKey, alias);
      accountToProviderKey.set(alias, providerKey);
    });
  }

  for (const [profileAlias, rawProfile] of Object.entries(profiles)) {
    const profile = asMap(rawProfile);
    if (!profile) continue;
    const accountAlias = asString(profile.account);
    const model = asString(profile.model);
    if (!model) continue;
    const providerKey = accountAlias ? (accountToProviderKey.get(accountAlias) ?? accountAlias) : undefined;
    const modelRef = formatProviderModelRef(providerKey, model);
    if (!modelRef) continue;
    profileToModelRef.set(profileAlias, modelRef);

    const params = asMap(profile.parameters);
    if (params && Object.keys(params).length > 0) {
      profileParams.set(modelRef, structuredClone(params) as JsonMap);
    }
  }

  if (Object.keys(planData).length > 0) {
    addDeprecation(deprecations, 'ai.plan.yml -> zhin.config.yml (ai.providers / ai.models)');
  }

  return { providers, profileToModelRef, profileParams };
}

function resolveProfileRef(value: unknown, profileToModelRef: ReadonlyMap<string, string>): string | undefined {
  const alias = asString(value);
  if (!alias) return undefined;
  return profileToModelRef.get(alias) ?? alias;
}

function resolveProfileChain(value: unknown, profileToModelRef: ReadonlyMap<string, string>): string[] {
  if (typeof value === 'string') {
    const ref = resolveProfileRef(value, profileToModelRef);
    return ref ? [ref] : [];
  }
  const obj = asMap(value);
  if (!obj) return [];
  const primary = resolveProfileRef(obj.profile, profileToModelRef);
  const fallbacks = Array.isArray(obj.fallbacks)
    ? obj.fallbacks.map((item) => resolveProfileRef(item, profileToModelRef))
    : [];
  return uniqueStrings([primary, ...fallbacks]);
}

function resolveLegacyProviderModelRef(
  provider: unknown,
  model: unknown,
  providers: JsonMap,
): string | undefined {
  const providerName = asString(provider);
  const modelId = asString(model);
  if (providerName && modelId) return formatProviderModelRef(providerName, modelId);
  if (providerName) {
    const p = asMap(providers[providerName]);
    const defaultModel = asString(p?.defaultModel) ?? asStringArray(p?.models)?.[0];
    return defaultModel ? formatProviderModelRef(providerName, defaultModel) : undefined;
  }
  return modelId;
}

function mergeLegacyProviders(
  rawAi: JsonMap,
  providers: JsonMap,
  deprecations: string[],
): { imageRefs: string[]; imageGenExtras: JsonMap; legacyDefaultModelMap: Map<string, string> } {
  const imageRefs: string[] = [];
  const imageGenExtras: JsonMap = {};
  const legacyDefaultModelMap = new Map<string, string>();

  const catalog = asMap(rawAi.modelCatalog);
  const sources: Array<[string, JsonMap, string]> = [];

  const legacyProviders = asMap(rawAi.providers);
  if (legacyProviders) {
    for (const [key, raw] of Object.entries(legacyProviders)) {
      const obj = asMap(raw);
      if (obj) sources.push([key, obj, `ai.providers.${key}`]);
    }
  }
  if (catalog) {
    const connections = asMap(catalog.connections);
    if (connections) {
      for (const [key, raw] of Object.entries(connections)) {
        const obj = asMap(raw);
        if (obj) sources.push([key, obj, `ai.modelCatalog.connections.${key}`]);
      }
    }
    addDeprecation(deprecations, 'ai.modelCatalog -> ai.providers / ai.models');
  }

  for (const [name, rawProvider, pathPrefix] of sources) {
    const existing = asMap(providers[name]) ?? {};
    const next: JsonMap = { ...existing };

    const sdk = asString(rawProvider.sdk) ?? asString(rawProvider.driver);
    if (!next.protocol) {
      next.protocol = normalizeProtocol(asString(rawProvider.protocol), sdk);
    }
    if (rawProvider.sdk !== undefined) {
      addDeprecation(deprecations, `${pathPrefix}.sdk -> ai.providers.${name}.protocol`);
    }

    const apiKey = rawProvider.apiKey ?? rawProvider.secretRef;
    if (apiKey !== undefined && next.apiKey === undefined) {
      next.apiKey = structuredClone(apiKey);
    }

    const baseUrl = rawProvider.baseUrl ?? rawProvider.host;
    if (baseUrl !== undefined && next.baseUrl === undefined) {
      next.baseUrl = structuredClone(baseUrl);
    }

    const account = rawProvider.account ?? rawProvider.accountId;
    if (account !== undefined && next.account === undefined) {
      next.account = structuredClone(account);
    }

    const defaultModel = asString(rawProvider.defaultModel);
    if (defaultModel) {
      legacyDefaultModelMap.set(name, defaultModel);
      addDeprecation(deprecations, `${pathPrefix}.defaultModel -> ai.models.chat`);
    }

    const modelsList = asStringArray(rawProvider.models);
    if (modelsList && next.models === undefined) {
      next.models = modelsList;
    }

    const imageGen = asMap(rawProvider.imageGeneration);
    if (imageGen) {
      const imgModel = asString(imageGen.defaultModel);
      if (imgModel) {
        const ref = formatProviderModelRef(name, imgModel);
        if (ref) imageRefs.push(ref);
      }
      const { defaultModel: _dm, ...rest } = imageGen;
      if (Object.keys(rest).length > 0) {
        imageGenExtras[name] = structuredClone(rest);
      }
      addDeprecation(deprecations, `${pathPrefix}.imageGeneration -> ai.models.image`);
    }

    providers[name] = next;
  }

  return { imageRefs, imageGenExtras, legacyDefaultModelMap };
}

function resolveCatalogPreset(rawAi: JsonMap, presetId: string): string | undefined {
  const catalog = asMap(rawAi.modelCatalog);
  const presets = asMap(catalog?.presets);
  const models = asMap(catalog?.models);
  const preset = presets ? asMap(presets[presetId]) : undefined;
  if (!preset) return undefined;
  const modelId = asString(preset.modelId);
  const modelDef = modelId && models ? asMap(models[modelId]) : undefined;
  if (!modelDef) return undefined;
  return formatProviderModelRef(asString(modelDef.connectionId), asString(modelDef.model));
}

function buildModelsSection(
  rawAi: JsonMap,
  planData: JsonMap,
  speechData: JsonMap | undefined,
  planRes: PlanResolution,
  providers: JsonMap,
  imageRefsFromProviders: readonly string[],
  legacyDefaultModelMap: ReadonlyMap<string, string>,
  deprecations: string[],
): { models?: JsonMap; speechExtras?: JsonMap } {
  const existingModels = asMap(rawAi.models) ?? {};
  const purposes = asMap(planData.purposes) ?? {};
  const purposeDefaults = asMap(purposes.defaults) ?? {};
  const modelPolicy = asMap(rawAi.modelPolicy) ?? {};
  const policyDefaults = asMap(modelPolicy.defaults) ?? {};
  const legacyAgents = asMap(rawAi.agents) ?? {};
  const legacyAgent = asMap(rawAi.agent) ?? {};
  const legacyMultimodal = asMap(rawAi.multimodal) ?? {};
  const legacyPerception = asMap(legacyMultimodal.perception);
  const legacyAmbient = asMap(asMap(rawAi.trigger)?.ambient);
  const legacyDecisions = asMap(rawAi.decisions);

  if (Object.keys(modelPolicy).length > 0) {
    addDeprecation(deprecations, 'ai.modelPolicy -> ai.models');
  }

  const resolvePlanDefaultsChain = (key: string): string[] => {
    const primary = resolveProfileRef(purposeDefaults[key], planRes.profileToModelRef);
    const fb = Array.isArray(purposeDefaults[`${key}Fallbacks`])
      ? (purposeDefaults[`${key}Fallbacks`] as unknown[]).map((v) => resolveProfileRef(v, planRes.profileToModelRef))
      : [];
    return uniqueStrings([primary, ...fb]);
  };

  // 1. chat
  const chatFromExisting = typeof existingModels.chat === 'string'
    ? [existingModels.chat]
    : (asStringArray(existingModels.chat) ?? []);
  const chatFromPlan = resolveProfileChain(purposes.chat, planRes.profileToModelRef);
  const chatFromPlanDefaults = resolvePlanDefaultsChain('chat');
  const chatFromPolicy = policyDefaults.chat
    ? uniqueStrings([
        resolveCatalogPreset(rawAi, asString(policyDefaults.chat) ?? '') ?? asString(policyDefaults.chat),
      ])
    : [];
  const zhinAgent = asMap(legacyAgents.zhin);
  const chatFromZhinAgent = zhinAgent
    ? uniqueStrings([
        zhinAgent.preset
          ? resolveCatalogPreset(rawAi, asString(zhinAgent.preset) ?? '') ?? asString(zhinAgent.preset)
          : resolveLegacyProviderModelRef(zhinAgent.provider, zhinAgent.model, providers),
      ])
    : [];
  const chatFromAgentChatModel = asString(legacyAgent.chatModel) ? [asString(legacyAgent.chatModel)!] : [];
  const defaultProviderName = asString(rawAi.defaultProvider);
  const chatFromDefaultProvider = defaultProviderName && legacyDefaultModelMap.has(defaultProviderName)
    ? uniqueStrings([formatProviderModelRef(defaultProviderName, legacyDefaultModelMap.get(defaultProviderName))])
    : [];

  if (defaultProviderName) {
    addDeprecation(deprecations, 'ai.defaultProvider -> ai.models.chat');
  }
  if (legacyAgent.chatModel !== undefined) {
    addDeprecation(deprecations, 'ai.agent.chatModel -> ai.models.chat');
  }
  if (zhinAgent && (zhinAgent.provider !== undefined || zhinAgent.model !== undefined || zhinAgent.preset !== undefined)) {
    addDeprecation(deprecations, 'ai.agents.zhin.provider/model -> ai.models.chat');
  }

  const chat = uniqueStrings([
    ...chatFromExisting,
    ...chatFromPlan,
    ...chatFromPlanDefaults,
    ...chatFromPolicy,
    ...chatFromZhinAgent,
    ...chatFromAgentChatModel,
    ...chatFromDefaultProvider,
  ]);

  // 2. fast (summary + ambient judge + fast decision models)
  const fastFromExisting = typeof existingModels.fast === 'string'
    ? [existingModels.fast]
    : (asStringArray(existingModels.fast) ?? []);
  const summaryChain = uniqueStrings([
    ...resolveProfileChain(purposes.summary, planRes.profileToModelRef),
    ...resolvePlanDefaultsChain('summary'),
    ...(policyDefaults.summary
      ? [resolveCatalogPreset(rawAi, asString(policyDefaults.summary) ?? '') ?? asString(policyDefaults.summary)]
      : []),
  ]);

  const planAmbient = asMap(purposes.ambient);
  const planDecisionAmbient = asMap(asMap(purposes.decisions)?.ambient);
  const ambientChain = uniqueStrings([
    ...(typeof purposes.ambient === 'string'
      ? resolveProfileChain(purposes.ambient, planRes.profileToModelRef)
      : []),
    ...(planAmbient
      ? uniqueStrings([
          resolveProfileRef(planAmbient.profile, planRes.profileToModelRef),
          ...(Array.isArray(planAmbient.fallbacks)
            ? planAmbient.fallbacks.map((v) => resolveProfileRef(v, planRes.profileToModelRef))
            : []),
        ])
      : []),
    ...resolvePlanDefaultsChain('ambient'),
    ...(planDecisionAmbient && planDecisionAmbient.mode === 'active'
      ? [resolveProfileRef(planDecisionAmbient.profile, planRes.profileToModelRef)]
      : []),
    ...(legacyAmbient?.judge
      ? (Array.isArray(legacyAmbient.judge)
          ? legacyAmbient.judge.map((j) => {
              const obj = asMap(j);
              return obj ? resolveLegacyProviderModelRef(obj.provider, obj.model, providers) : undefined;
            })
          : [
              (() => {
                const obj = asMap(legacyAmbient.judge);
                return obj ? resolveLegacyProviderModelRef(obj.provider, obj.model, providers) : undefined;
              })(),
            ])
      : []),
  ]);
  if (legacyAmbient?.judge !== undefined) {
    addDeprecation(deprecations, 'ai.trigger.ambient.judge -> ai.models.fast');
  }

  const fast = uniqueStrings([...fastFromExisting, ...summaryChain, ...ambientChain]);

  // 3. vision
  const visionFromExisting = typeof existingModels.vision === 'string'
    ? [existingModels.vision]
    : (asStringArray(existingModels.vision) ?? []);
  const perceptionFromPlan = resolveProfileChain(purposes.perception ?? purposeDefaults.perception, planRes.profileToModelRef);
  const perceptionFromPolicy = policyDefaults.perception
    ? uniqueStrings([
        resolveCatalogPreset(rawAi, asString(policyDefaults.perception) ?? '') ?? asString(policyDefaults.perception),
      ])
    : [];
  const visionFromLegacyPerception = legacyPerception
    ? uniqueStrings([
        resolveLegacyProviderModelRef(legacyPerception.provider, legacyPerception.model, providers),
        ...(Array.isArray(legacyPerception.fallbacks)
          ? legacyPerception.fallbacks.map((fb) => {
              const obj = asMap(fb);
              return obj ? resolveLegacyProviderModelRef(obj.provider, obj.model, providers) : undefined;
            })
          : []),
      ])
    : [];
  const visionFromDeprecatedAgent = asString(legacyAgent.visionModel) ? [asString(legacyAgent.visionModel)!] : [];
  if (legacyAgent.visionModel !== undefined) {
    addDeprecation(deprecations, 'ai.agent.visionModel -> ai.models.vision');
  }
  if (legacyPerception && (legacyPerception.provider !== undefined || legacyPerception.model !== undefined)) {
    addDeprecation(deprecations, 'ai.multimodal.perception -> ai.models.vision');
  }

  const vision = uniqueStrings([
    ...visionFromExisting,
    ...perceptionFromPlan,
    ...perceptionFromPolicy,
    ...visionFromLegacyPerception,
    ...visionFromDeprecatedAgent,
  ]);

  // 4. image
  const imageFromExisting = typeof existingModels.image === 'string'
    ? [existingModels.image]
    : (asStringArray(existingModels.image) ?? []);
  const imageFromPlan = uniqueStrings([
    ...resolveProfileChain(purposes.image, planRes.profileToModelRef),
    ...(purposeDefaults.image ? [resolveProfileRef(purposeDefaults.image, planRes.profileToModelRef)] : []),
  ]);
  const imageFromPolicy = policyDefaults.image
    ? uniqueStrings([
        resolveCatalogPreset(rawAi, asString(policyDefaults.image) ?? '') ?? asString(policyDefaults.image),
      ])
    : [];
  const legacyImageGen = asMap(rawAi.imageGeneration);
  const imageFromTopImageGen = legacyImageGen?.defaultModel
    ? uniqueStrings([
        formatProviderModelRef(asString(legacyImageGen.provider), asString(legacyImageGen.defaultModel)),
      ])
    : [];
  if (legacyImageGen) {
    addDeprecation(deprecations, 'ai.imageGeneration -> ai.models.image');
  }

  const image = uniqueStrings([
    ...imageFromExisting,
    ...imageFromPlan,
    ...imageFromPolicy,
    ...imageFromTopImageGen,
    ...imageRefsFromProviders,
  ]);

  // 5. voice (primary+fallback array from speech.stt & speech.tts)
  const existingVoiceObj = asMap(existingModels.voice);
  const voiceFromExisting = typeof existingModels.voice === 'string'
    ? [existingModels.voice]
    : asStringArray(existingModels.voice)
      ?? uniqueStrings([
        typeof existingVoiceObj?.stt === 'string' ? existingVoiceObj.stt : undefined,
        ...(asStringArray(existingVoiceObj?.stt) ?? []),
        typeof existingVoiceObj?.tts === 'string' ? existingVoiceObj.tts : undefined,
        ...(asStringArray(existingVoiceObj?.tts) ?? []),
      ]);

  const voiceFromSpeech: string[] = [];
  const speechExtras: JsonMap = {};

  if (speechData) {
    const stt = asMap(speechData.stt);
    if (stt && stt.enabled !== false) {
      const sttProvider = asString(stt.provider);
      const sttModel = asString(stt.model) ?? 'whisper-1';
      const sttRef = formatProviderModelRef(sttProvider, sttModel) ?? sttProvider;
      if (sttRef) voiceFromSpeech.push(sttRef);

      // Fold stt credentials/host into providers if not already declared; preserve extra tuning
      if (sttProvider && !providers[sttProvider] && (stt.apiKey !== undefined || stt.host !== undefined)) {
        providers[sttProvider] = pruneEmpty({
          protocol: normalizeProtocol(undefined, sttProvider),
          apiKey: stt.apiKey !== undefined ? structuredClone(stt.apiKey) : undefined,
          baseUrl: stt.host !== undefined ? structuredClone(stt.host) : undefined,
        });
      }
      const { provider: _p, model: _m, enabled: _e, ...sttRest } = stt;
      if (Object.keys(sttRest).length > 0) {
        speechExtras.stt = structuredClone(sttRest);
      }
    }
    const tts = asMap(speechData.tts);
    if (tts && tts.enabled !== false) {
      const ttsProvider = asString(tts.provider);
      const ttsModelOrVoice = asString(tts.model) ?? asString(tts.voice) ?? 'default';
      const ttsRef = formatProviderModelRef(ttsProvider, ttsModelOrVoice) ?? ttsProvider;
      if (ttsRef) voiceFromSpeech.push(ttsRef);

      const { provider: _p, model: _m, enabled: _e, ...ttsRest } = tts;
      if (tts.model === undefined && Object.keys(ttsRest).length === 1 && ttsRest.voice !== undefined) {
        // Already represented cleanly in `${ttsProvider}/${tts.voice}`
      } else if (Object.keys(ttsRest).length > 0) {
        speechExtras.tts = structuredClone(ttsRest);
      }
    }
    addDeprecation(deprecations, 'speech -> ai.models.voice');
  }

  const voice = uniqueStrings([...voiceFromExisting, ...voiceFromSpeech]);

  // 6. overrides (strictly ModelRefOrChain-compatible values)
  const existingOverrides = asMap(existingModels.overrides) ?? {};
  const overrides: JsonMap = structuredClone(existingOverrides) as JsonMap;

  if (
    summaryChain.length > 0 &&
    ambientChain.length > 0 &&
    !sameStringArray(summaryChain, ambientChain)
  ) {
    if (!overrides.summary) overrides.summary = summaryChain;
    if (!overrides.ambient) overrides.ambient = ambientChain;
  }

  const agentOverrides: JsonMap = { ...(asMap(overrides.agents) ?? {}) };
  const planAgents = asMap(purposes.agents) ?? {};
  const planAgentFallbacks = asMap(purposes.agentFallbacks) ?? {};
  for (const [role, value] of Object.entries(planAgents)) {
    const chain = resolveProfileChain(value, planRes.profileToModelRef);
    const fb = Array.isArray(planAgentFallbacks[role])
      ? (planAgentFallbacks[role] as unknown[]).map((v) => resolveProfileRef(v, planRes.profileToModelRef))
      : [];
    const combined = uniqueStrings([...chain, ...fb]);
    if (combined.length > 0 && !agentOverrides[role]) {
      agentOverrides[role] = combined;
    }
  }
  for (const [role, rawBinding] of Object.entries(legacyAgents)) {
    const binding = asMap(rawBinding);
    if (!binding) continue;
    if (binding.priority !== undefined) {
      addDeprecation(deprecations, `ai.agents.${role}.priority -> removed (no-op)`);
    }
    if (binding.match !== undefined) {
      addDeprecation(deprecations, `ai.agents.${role}.match -> removed (no-op)`);
    }
    if (role === 'zhin') continue;
    const ref = binding.preset
      ? resolveCatalogPreset(rawAi, asString(binding.preset) ?? '') ?? asString(binding.preset)
      : resolveLegacyProviderModelRef(binding.provider, binding.model, providers);
    if (ref && !agentOverrides[role]) {
      agentOverrides[role] = [ref];
    }
    if (binding.provider !== undefined || binding.model !== undefined || binding.preset !== undefined) {
      addDeprecation(deprecations, `ai.agents.${role}.provider/model -> ai.models.overrides.agents.${role}`);
    }
  }
  if (Object.keys(agentOverrides).length > 0) {
    overrides.agents = agentOverrides;
  }

  const collectScopedOverrides = (
    planScope: JsonMap | undefined,
    policyScope: JsonMap | undefined,
    targetKey: 'adapters' | 'endpoints' | 'scenes',
  ) => {
    const merged: JsonMap = { ...(asMap(overrides[targetKey]) ?? {}) };
    if (planScope) {
      for (const [scopeKey, rawEntry] of Object.entries(planScope)) {
        const entry = asMap(rawEntry);
        if (!entry) continue;
        const chatSource = entry.chat ?? entry;
        const fb = Array.isArray(entry.chatFallbacks)
          ? entry.chatFallbacks.map((v) => resolveProfileRef(v, planRes.profileToModelRef))
          : [];
        const chain = uniqueStrings([...resolveProfileChain(chatSource, planRes.profileToModelRef), ...fb]);
        if (chain.length > 0 && !merged[scopeKey]) {
          merged[scopeKey] = chain;
        }
      }
    }
    if (policyScope) {
      for (const [scopeKey, rawEntry] of Object.entries(policyScope)) {
        const entry = asMap(rawEntry);
        const modelsObj = asMap(entry?.models) ?? entry;
        if (!modelsObj?.chat) continue;
        const ref = resolveCatalogPreset(rawAi, asString(modelsObj.chat) ?? '') ?? asString(modelsObj.chat);
        if (ref && !merged[scopeKey]) {
          merged[scopeKey] = [ref];
        }
      }
    }
    if (Object.keys(merged).length > 0) {
      overrides[targetKey] = merged;
    }
  };

  collectScopedOverrides(asMap(purposes.adapters), asMap(modelPolicy.adapters), 'adapters');
  const endpointsPolicy = Array.isArray(modelPolicy.endpoints)
    ? Object.fromEntries(
        modelPolicy.endpoints
          .map((e, i) => [asString(asMap(asMap(e)?.address)?.id) ?? `endpoint-${i}`, e])
          .filter((pair): pair is [string, unknown] => Boolean(pair[0])),
      )
    : asMap(modelPolicy.endpoints);
  collectScopedOverrides(asMap(purposes.endpoints), endpointsPolicy, 'endpoints');
  const scenesPolicy = Array.isArray(modelPolicy.scenes)
    ? Object.fromEntries(
        modelPolicy.scenes
          .map((e, i) => [asString(asMap(asMap(e)?.address)?.id) ?? `scene-${i}`, e])
          .filter((pair): pair is [string, unknown] => Boolean(pair[0])),
      )
    : asMap(modelPolicy.scenes);
  collectScopedOverrides(asMap(purposes.scenes), scenesPolicy, 'scenes');

  const planDecisions = asMap(purposes.decisions);
  const decisionOverrides: JsonMap = { ...(asMap(overrides.decisions) ?? {}) };
  for (const [task, rawDecision] of Object.entries({ ...(legacyDecisions ?? {}), ...(planDecisions ?? {}) })) {
    if (task === 'ambient') continue;
    const dec = asMap(rawDecision);
    if (!dec) continue;
    const ref = resolveProfileRef(dec.profile, planRes.profileToModelRef)
      ?? resolveLegacyProviderModelRef(dec.provider, dec.model, providers);
    if (ref && !decisionOverrides[task]) {
      decisionOverrides[task] = [ref];
    }
  }
  if (legacyDecisions) {
    addDeprecation(deprecations, 'ai.decisions -> ai.models.overrides.decisions / ai.triggers');
  }
  if (Object.keys(decisionOverrides).length > 0) {
    overrides.decisions = decisionOverrides;
  }

  if (planRes.profileParams.size > 0) {
    const paramMap: JsonMap = { ...(asMap(overrides.parameters) ?? {}) };
    for (const [modelRef, params] of planRes.profileParams) {
      if (!paramMap[modelRef]) paramMap[modelRef] = params;
    }
    if (Object.keys(paramMap).length > 0) overrides.parameters = paramMap;
  }

  const modelsSection: JsonMap = {};
  if (chat.length > 0) modelsSection.chat = chat;
  if (fast.length > 0) modelsSection.fast = fast;
  if (vision.length > 0) modelsSection.vision = vision;
  if (image.length > 0) modelsSection.image = image;
  if (voice.length > 0) modelsSection.voice = voice;
  if (Object.keys(overrides).length > 0) modelsSection.overrides = overrides;

  return {
    ...(Object.keys(modelsSection).length > 0 ? { models: modelsSection } : {}),
    ...(Object.keys(speechExtras).length > 0 ? { speechExtras } : {}),
  };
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

function buildPersonaSection(
  rawAi: JsonMap,
  deprecations: string[],
): JsonMap | undefined {
  const existingPersona = asMap(rawAi.persona);
  const agent = asMap(rawAi.agent) ?? {};
  const zhinBinding = asMap(asMap(rawAi.agents)?.zhin);

  const persona: JsonMap = existingPersona ? { ...existingPersona } : {};
  const rawAgentPersona = asString(agent.persona);
  if (rawAgentPersona) {
    const parsed = parsePersonaString(rawAgentPersona);
    if (parsed.instructions && persona.instructions === undefined) {
      persona.instructions = parsed.instructions;
    }
    if (parsed.style && persona.style === undefined) {
      persona.style = parsed.style;
    }
    addDeprecation(deprecations, 'ai.agent.persona -> ai.persona.instructions');
  }

  const nickname = asString(zhinBinding?.nickname);
  if (nickname && persona.name === undefined) {
    persona.name = nickname;
    addDeprecation(deprecations, 'ai.agents.zhin.nickname -> ai.persona.name');
  }

  return Object.keys(persona).length > 0 ? persona : undefined;
}

function resolveAmbientTriggerLevel(
  rawAi: JsonMap,
  planData: JsonMap,
  deprecations: string[],
): AmbientTriggerLevel | undefined {
  const existingTriggers = asMap(rawAi.triggers);
  const existingLevel = existingTriggers?.ambient;
  if (existingLevel === 'off' || existingLevel === 'subtle' || existingLevel === 'active') {
    return existingLevel;
  }

  const trigger = asMap(rawAi.trigger);
  const triggerAmbient = asMap(trigger?.ambient);
  const purposes = asMap(planData.purposes);
  const planAmbient = asMap(purposes?.ambient);
  const planDecisionAmbient = asMap(asMap(purposes?.decisions)?.ambient);
  const legacyDecisionAmbient = asMap(asMap(rawAi.decisions)?.ambient);

  const hasAnyAmbient = Boolean(
    triggerAmbient !== undefined
    || planAmbient !== undefined
    || planDecisionAmbient !== undefined
    || legacyDecisionAmbient !== undefined
    || purposes?.ambient !== undefined,
  );
  if (!hasAnyAmbient) {
    return trigger ? (trigger.enabled === false ? 'off' : undefined) : undefined;
  }

  const triggerEnabled = asBoolean(trigger?.enabled);
  if (triggerEnabled === false) return 'off';

  const effectiveMode = asString(planAmbient?.mode)
    ?? asString(planDecisionAmbient?.mode)
    ?? asString(legacyDecisionAmbient?.mode)
    ?? asString(triggerAmbient?.mode);

  const planConfidence = asFiniteNumber(planAmbient?.minConfidence);
  const triggerConfidence = asFiniteNumber(triggerAmbient?.minConfidence);
  const decisionConfidence = asFiniteNumber(planDecisionAmbient?.minConfidence)
    ?? asFiniteNumber(legacyDecisionAmbient?.minConfidence);

  let minConfidence: number | undefined;
  if (planConfidence !== undefined) {
    minConfidence = planConfidence;
  } else if (asString(planDecisionAmbient?.mode) === 'active' && decisionConfidence !== undefined) {
    minConfidence = Math.max(triggerConfidence ?? 0.7, decisionConfidence);
  } else if (triggerConfidence !== undefined) {
    minConfidence = triggerConfidence;
  } else if (decisionConfidence !== undefined) {
    minConfidence = decisionConfidence;
  }

  const conversations = asStringArray(triggerAmbient?.conversations);
  let level: AmbientTriggerLevel;

  if (effectiveMode === 'off' || effectiveMode === 'shadow') {
    level = 'off';
    if (effectiveMode === 'shadow') {
      addDeprecation(deprecations, 'ambient.mode=shadow -> ai.triggers.ambient="off"');
    }
  } else if (Array.isArray(triggerAmbient?.conversations) && triggerAmbient.conversations.length === 0 && minConfidence === undefined) {
    level = 'off';
  } else if (minConfidence !== undefined) {
    if (minConfidence >= 1) level = 'off';
    else if (minConfidence >= SUBTLE_CONFIDENCE_CUTOFF) level = 'subtle';
    else level = 'active';
  } else if (
    (conversations && conversations.length > 0)
    || planAmbient?.profile
    || typeof purposes?.ambient === 'string'
    || effectiveMode === 'active'
  ) {
    level = 'active';
  } else {
    level = 'off';
  }

  if (triggerAmbient) {
    const retiredKnobs = ['minConfidence', 'quietMs', 'cooldownMs', 'maxPerHour', 'conversationWindowMs', 'judgeIntervalMs', 'mode']
      .filter((k) => triggerAmbient[k] !== undefined);
    if (retiredKnobs.length > 0) {
      addDeprecation(
        deprecations,
        `ai.trigger.ambient (${retiredKnobs.join(', ')}) -> ai.triggers.ambient="${level}"`,
      );
    }
  }

  if (planAmbient?.compare !== undefined) {
    addDeprecation(deprecations, 'purposes.ambient.compare -> ai.advanced.queue.ambientTuning.compare');
  }

  return level;
}

function buildTriggersSection(
  rawAi: JsonMap,
  planData: JsonMap,
  deprecations: string[],
): JsonMap | undefined {
  const existing = asMap(rawAi.triggers) ?? {};
  const trigger = asMap(rawAi.trigger);
  const triggers: JsonMap = { ...existing };

  const ambient = resolveAmbientTriggerLevel(rawAi, planData, deprecations);
  if (ambient !== undefined && triggers.ambient === undefined) {
    triggers.ambient = ambient;
  }

  if (triggers.mentionOnly === undefined && trigger) {
    const respondToAt = asBoolean(trigger.respondToAt);
    const prefixes = asStringArray(trigger.prefixes);
    if (respondToAt !== false && prefixes !== undefined && trigger.prefixes !== undefined) {
      if (Array.isArray(trigger.prefixes) && trigger.prefixes.length === 0) {
        triggers.mentionOnly = true;
      }
    } else if (respondToAt === false) {
      triggers.mentionOnly = false;
    }
  }

  if (triggers.keywords === undefined && trigger?.keywords !== undefined) {
    const kw = asStringArray(trigger.keywords);
    if (kw) triggers.keywords = kw;
  }

  if (trigger) {
    addDeprecation(deprecations, 'ai.trigger -> ai.triggers');
  }

  return Object.keys(triggers).length > 0 ? triggers : undefined;
}

function buildMemorySection(
  rawAi: JsonMap,
  deprecations: string[],
): { memory?: JsonMap; memoryMode?: MemoryMode } {
  const rawMemory = asMap(rawAi.memory);
  if (!rawMemory) return {};

  const existingMode = rawMemory.mode;
  if (
    existingMode === 'off'
    || existingMode === 'session'
    || existingMode === 'standard'
    || existingMode === 'full'
  ) {
    return { memory: { mode: existingMode }, memoryMode: existingMode };
  }

  const enabled = asBoolean(rawMemory.enabled);
  const semantic = asMap(rawMemory.semantic);
  const semanticEnabled = asBoolean(semantic?.enabled);
  const budgets = asMap(rawMemory.budgets);
  const platformZero = asFiniteNumber(budgets?.platform) === 0;
  const globalZero = asFiniteNumber(budgets?.global) === 0;

  let mode: MemoryMode;
  if (enabled === false && semanticEnabled !== true) {
    mode = 'off';
  } else if (semanticEnabled === true) {
    mode = 'full';
  } else if (platformZero && globalZero) {
    mode = 'session';
  } else {
    mode = 'standard';
  }

  if (semantic !== undefined || enabled !== undefined) {
    addDeprecation(deprecations, `ai.memory (enabled/semantic) -> ai.memory.mode="${mode}"`);
  }

  return { memory: { mode }, memoryMode: mode };
}

function deriveSecurityProfile(agent: JsonMap): SecurityProfile | undefined {
  const execSecurity = asString(agent.execSecurity);
  const execPreset = asString(agent.execPreset);
  const masterShell = asString(agent.masterShell);

  if (!execSecurity && !execPreset && !masterShell) return undefined;
  if (execSecurity === 'deny') {
    return 'strict';
  }
  if (execSecurity === 'full' || execPreset === 'development' || masterShell === 'isolated') {
    return 'developer';
  }
  if (execSecurity === 'allowlist' || execPreset === 'network') {
    return 'balanced';
  }
  if (execPreset === 'readonly') {
    return 'strict';
  }
  return 'balanced';
}

function buildSecuritySection(
  rawAi: JsonMap,
  deprecations: string[],
): JsonMap | undefined {
  const existing = asMap(rawAi.security) ?? {};
  const agent = asMap(rawAi.agent) ?? {};
  const security: JsonMap = { ...existing };

  if (security.profile === undefined) {
    const profile = deriveSecurityProfile(agent);
    if (profile) {
      security.profile = profile;
      addDeprecation(deprecations, `ai.agent.execSecurity/execPreset -> ai.security.profile="${profile}"`);
    }
  }

  if (security.approval === undefined) {
    const approvalRaw = asString(agent.execApprovalMode);
    if (approvalRaw === 'auto') {
      security.approval = 'auto';
      addDeprecation(deprecations, 'ai.agent.execApprovalMode -> ai.security.approval="auto"');
    } else if (approvalRaw === 'bypass') {
      security.approval = 'auto';
      addDeprecation(deprecations, 'ai.agent.execApprovalMode="bypass" -> ai.security.approval="auto"');
    } else if (approvalRaw === 'deny') {
      security.approval = 'deny';
      addDeprecation(deprecations, 'ai.agent.execApprovalMode="deny" -> ai.security.approval="deny"');
    } else if (approvalRaw === 'ask') {
      const toolHardGate = asMap(agent.toolHardGate);
      const injectionGuard = asMap(agent.injectionGuard);
      const approvalObj = asMap(agent.approval);
      const isHardDeny =
        asFiniteNumber(toolHardGate?.approvalTimeoutMs) === 0
        && asString(agent.execSecurity) === 'deny'
        && injectionGuard?.confirmHighRisk === 'always'
        && approvalObj?.adminSelfApprove === false;
      security.approval = isHardDeny ? 'deny' : 'ask';
      addDeprecation(deprecations, `ai.agent.execApprovalMode -> ai.security.approval="${String(security.approval)}"`);
    }
  }

  const allowItems = uniqueStrings([
    ...(asStringArray(security.allow) ?? []),
    ...(asStringArray(agent.execAllowlist) ?? []),
  ]);
  if (allowItems.length > 0) security.allow = allowItems;

  const allowedToolItems = uniqueStrings([
    ...(asStringArray(security.allowedTools) ?? []),
    ...(asStringArray(agent.allowedTools) ?? []),
    ...(asStringArray(rawAi.allowedTools) ?? []),
  ]);
  if (allowedToolItems.length > 0) security.allowedTools = allowedToolItems;
  if (Object.hasOwn(rawAi, 'allowedTools')) {
    addDeprecation(deprecations, 'ai.allowedTools -> ai.security.allowedTools');
  }

  const denyItems = uniqueStrings([
    ...(asStringArray(security.deny) ?? []),
    ...(asStringArray(agent.disabledTools) ?? []),
    ...(asStringArray(rawAi.disabledTools) ?? []),
  ]);
  if (denyItems.length > 0) security.deny = denyItems;
  if (Object.hasOwn(rawAi, 'disabledTools')) {
    addDeprecation(deprecations, 'ai.disabledTools -> ai.security.deny');
  }

  return Object.keys(security).length > 0 ? security : undefined;
}

function buildImPeersSection(rawAi: JsonMap, deprecations: string[]): unknown[] | undefined {
  const rawPeers = Array.isArray(rawAi.imPeers)
    ? rawAi.imPeers
    : Array.isArray(rawAi.externalPeers)
      ? rawAi.externalPeers
      : undefined;

  if (Array.isArray(rawAi.externalPeers)) {
    addDeprecation(deprecations, 'ai.externalPeers -> ai.imPeers');
  }
  if (!rawPeers || rawPeers.length === 0) return undefined;

  const seen = new Set<string>();
  const out: unknown[] = [];
  for (const item of rawPeers) {
    if (typeof item === 'string') {
      const trimmed = asString(item);
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      out.push(trimmed);
      continue;
    }
    const peer = asMap(item);
    if (!peer) continue;
    const platform = asString(peer.platform);
    const userId = asString(peer.userId);
    if (!platform || !userId) continue;
    const key = `${platform}:${userId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const label = asString(peer.label);
    out.push(label ? { platform, userId, label } : key);
  }
  return out.length > 0 ? out : undefined;
}

function buildMcpSection(rawAi: JsonMap, deprecations: string[]): unknown {
  if (Array.isArray(rawAi.mcp)) {
    return rawAi.mcp.length > 0 ? structuredClone(rawAi.mcp) : undefined;
  }
  const existingMap = asMap(rawAi.mcp);
  if (existingMap) {
    return Object.keys(existingMap).length > 0 ? structuredClone(existingMap) : undefined;
  }

  const rawServers = Array.isArray(rawAi.mcpServers) ? rawAi.mcpServers : undefined;
  if (!rawServers || rawServers.length === 0) return undefined;

  const agentBindingsByServer = new Map<string, unknown[]>();
  const agents = asMap(rawAi.agents);
  if (agents) {
    for (const [agentName, rawBinding] of Object.entries(agents)) {
      const binding = asMap(rawBinding);
      if (!binding || !Array.isArray(binding.mcpServers)) continue;
      for (const item of binding.mcpServers) {
        if (typeof item === 'string' && item.trim()) {
          const list = agentBindingsByServer.get(item.trim()) ?? [];
          list.push(agentName);
          agentBindingsByServer.set(item.trim(), list);
        } else {
          const obj = asMap(item);
          const serverName = asString(obj?.name);
          if (serverName) {
            const list = agentBindingsByServer.get(serverName) ?? [];
            list.push(obj?.permit !== undefined ? { name: agentName, permit: structuredClone(obj.permit) } : agentName);
            agentBindingsByServer.set(serverName, list);
          }
        }
      }
    }
  }

  const entries: JsonMap[] = [];
  for (const rawItem of rawServers) {
    const item = asMap(rawItem);
    const name = asString(item?.name);
    const transport = asString(item?.transport);
    if (!item || !name || !transport) continue;
    const boundAgents = agentBindingsByServer.get(name);
    const entry: JsonMap = { name, transport };
    if (asString(item.url)) entry.url = asString(item.url);
    if (asString(item.command)) entry.command = asString(item.command);
    if (Array.isArray(item.args)) entry.args = structuredClone(item.args);
    if (asMap(item.env)) entry.env = structuredClone(item.env);
    if (asMap(item.headers)) entry.headers = structuredClone(item.headers);
    if (item.permit !== undefined) entry.permit = structuredClone(item.permit);
    if (boundAgents && boundAgents.length > 0) entry.agents = boundAgents;
    entries.push(entry);
  }

  if (entries.length > 0) {
    addDeprecation(deprecations, 'ai.mcpServers / ai.agents.*.mcpServers -> ai.mcp');
  }
  return entries.length > 0 ? entries : undefined;
}

function buildAdvancedSection(
  rawAi: JsonMap,
  planData: JsonMap,
  assistantData: JsonMap | undefined,
  memoryMode: MemoryMode | undefined,
  imageGenExtras: JsonMap,
  speechExtras: JsonMap | undefined,
  deprecations: string[],
): JsonMap | undefined {
  const existing = asMap(rawAi.advanced) ?? {};
  const agent = asMap(rawAi.agent) ?? {};

  // Report and drop deprecated no-op keys
  for (const deprecatedAgentKey of [
    'maxSkills',
    'policyDenialStopAfter',
    'deferredToolMaxResults',
    'taskExecApprovalMode',
    'preExecTimeout',
    'inboundQueue',
  ]) {
    if (Object.hasOwn(agent, deprecatedAgentKey)) {
      addDeprecation(deprecations, `ai.agent.${deprecatedAgentKey} -> removed (no-op)`);
    }
  }
  for (const deprecatedAiKey of ['toolSearch', 'memoryMcp', 'workroom', 'workrooms', 'remoteAgents']) {
    if (Object.hasOwn(rawAi, deprecatedAiKey)) {
      addDeprecation(deprecations, `ai.${deprecatedAiKey} -> removed`);
    }
  }
  if (assistantData && Object.hasOwn(assistantData, 'queue')) {
    addDeprecation(deprecations, 'assistant.queue -> removed');
  }

  // 1. budget
  const budget: JsonMap = { ...(asMap(existing.budget) ?? {}) };
  const budgetKeys: Array<[string, string]> = [
    ['maxIterations', 'maxIterations'],
    ['maxSubagentIterations', 'maxSubagentIterations'],
    ['timeout', 'timeoutMs'],
    ['maxTools', 'maxTools'],
    ['toolBudget', 'toolBudget'],
    ['usageQuota', 'usageQuota'],
    ['rateLimit', 'rateLimit'],
    ['schedule', 'schedule'],
    ['toolExecution', 'toolExecution'],
    ['deferredTools', 'deferredTools'],
    ['reactions', 'reactions'],
  ];
  for (const [src, dst] of budgetKeys) {
    if (agent[src] !== undefined && budget[dst] === undefined) {
      const cleaned = pruneEmpty(agent[src]);
      if (cleaned !== undefined) budget[dst] = cleaned;
    }
  }

  // 2. queue
  const queue: JsonMap = { ...(asMap(existing.queue) ?? {}) };
  const trigger = asMap(rawAi.trigger);
  const ambient = asMap(trigger?.ambient);
  const planAmbient = asMap(asMap(planData.purposes)?.ambient);
  const planDecisionsAmbient = asMap(asMap(asMap(planData.purposes)?.decisions)?.ambient);

  if (asMap(agent.mailbox) && queue.mailbox === undefined) {
    const { coalesceWindowMs, ...mailboxRest } = asMap(agent.mailbox)!;
    if (coalesceWindowMs !== undefined) {
      addDeprecation(deprecations, 'ai.agent.mailbox.coalesceWindowMs -> removed');
    }
    const cleanedMailbox = pruneEmpty(mailboxRest);
    if (cleanedMailbox) queue.mailbox = cleanedMailbox;
  }
  if (agent.steeringMode !== undefined && queue.steeringMode === undefined) queue.steeringMode = agent.steeringMode;
  if (agent.followUpMode !== undefined && queue.followUpMode === undefined) queue.followUpMode = agent.followUpMode;

  if (trigger) {
    const rawPrefixes = asStringArray(trigger.prefixes);
    if (
      rawPrefixes
      && rawPrefixes.length > 0
      && !sameStringArray(rawPrefixes, DEFAULT_TRIGGER_PREFIXES)
      && queue.triggerPrefixes === undefined
    ) {
      queue.triggerPrefixes = rawPrefixes;
    }
    if (trigger.ignorePrefixes !== undefined && queue.ignorePrefixes === undefined) {
      queue.ignorePrefixes = structuredClone(trigger.ignorePrefixes);
    }
    if (trigger.respondToPrivate !== undefined && queue.respondToPrivate === undefined) {
      queue.respondToPrivate = trigger.respondToPrivate;
    }
    if (trigger.timeout !== undefined && queue.triggerTimeoutMs === undefined) {
      queue.triggerTimeoutMs = trigger.timeout;
    }
    if (trigger.thinkingMessage !== undefined && queue.thinkingMessage === undefined) {
      queue.thinkingMessage = trigger.thinkingMessage;
    }
    if (trigger.errorTemplate !== undefined && queue.errorTemplate === undefined) {
      queue.errorTemplate = trigger.errorTemplate;
    }
    if (asMap(trigger.sceneEvents) && queue.sceneEvents === undefined) {
      queue.sceneEvents = structuredClone(trigger.sceneEvents);
    }
  }

  // Non-default ambient tuning (custom conversation filters or compare model)
  const rawConversations = asStringArray(ambient?.conversations);
  const hasNonDefaultConversations =
    rawConversations !== undefined
    && rawConversations.length > 0
    && !(rawConversations.length === 1 && rawConversations[0] === '*');
  const ambientTuning = pruneEmpty({
    ...(hasNonDefaultConversations ? { conversations: rawConversations } : {}),
    compare: asString(planAmbient?.compare),
    ...(asString(planAmbient?.mode) === 'shadow' || asString(planDecisionsAmbient?.mode) === 'shadow'
      ? { mode: 'shadow' }
      : {}),
  });
  if (ambientTuning && queue.ambientTuning === undefined) {
    queue.ambientTuning = ambientTuning;
  }

  // 3. resilience
  const resilience: JsonMap = { ...(asMap(existing.resilience) ?? {}) };
  for (const key of [
    'providerResilience',
    'modelHarness',
    'modelSizeHint',
    'skillInstructionMaxChars',
    'promptCache',
    'promptCacheRetention',
    'promptCacheKeyPrefix',
  ]) {
    if (agent[key] !== undefined && resilience[key] === undefined) {
      const cleaned = pruneEmpty(agent[key]);
      if (cleaned !== undefined) resilience[key] = cleaned;
    }
  }

  // 4. context
  const context: JsonMap = { ...(asMap(existing.context) ?? {}) };
  const rawContext = asMap(rawAi.context);
  if (rawContext) {
    if (rawContext.maxMessagesBeforeSummary !== undefined) {
      addDeprecation(deprecations, 'ai.context.maxMessagesBeforeSummary -> ai.advanced.context.summaryThreshold');
      if (context.summaryThreshold === undefined) {
        context.summaryThreshold = rawContext.maxMessagesBeforeSummary;
      }
    }
    for (const key of [
      'enabled',
      'maxRecentMessages',
      'historyTokens',
      'summaryThreshold',
      'keepAfterSummary',
      'maxContextTokens',
      'summaryPrompt',
    ]) {
      if (rawContext[key] !== undefined && context[key] === undefined) {
        context[key] = structuredClone(rawContext[key]);
      }
    }
  }
  for (const key of [
    'contextTokens',
    'maxHistoryShare',
    'contextTailMessageLimit',
    'compaction',
    'contextPaths',
    'systemPromptMaxChars',
    'toneAwareness',
  ]) {
    if (agent[key] !== undefined && context[key] === undefined) {
      const cleaned = pruneEmpty(agent[key]);
      if (cleaned !== undefined) context[key] = cleaned;
    }
  }
  if (rawAi.sessions !== undefined && context.sessions === undefined) {
    const cleaned = pruneEmpty(rawAi.sessions);
    if (cleaned) context.sessions = cleaned;
  }
  if (rawAi.knowledge !== undefined && context.knowledge === undefined) {
    const cleaned = pruneEmpty(rawAi.knowledge);
    if (cleaned) context.knowledge = cleaned;
  }
  const rawMultimodal = asMap(rawAi.multimodal);
  if (rawMultimodal && context.multimodal === undefined) {
    const { perception: rawPerception, ...restMultimodal } = rawMultimodal;
    const perceptionObj = asMap(rawPerception);
    if (perceptionObj) {
      const { provider: _p, model: _m, fallbacks: _fb, ...perceptionTuning } = perceptionObj;
      const cleanedPerception = pruneEmpty(perceptionTuning);
      if (cleanedPerception) restMultimodal.perception = cleanedPerception;
    }
    const cleaned = pruneEmpty(restMultimodal);
    if (cleaned) context.multimodal = cleaned;
  }
  const rawMemory = asMap(rawAi.memory);
  const budgets = asMap(rawMemory?.budgets);
  const isSessionBudgetPreset =
    memoryMode === 'session'
    && budgets !== undefined
    && asFiniteNumber(budgets.platform) === 0
    && asFiniteNumber(budgets.global) === 0
    && asFiniteNumber(budgets.daily) === 0
    && budgets.session === undefined;
  if (budgets && !isSessionBudgetPreset && context.memoryBudgets === undefined) {
    context.memoryBudgets = structuredClone(budgets);
  }
  const semantic = asMap(rawMemory?.semantic);
  if (asMap(semantic?.recall) && memoryMode !== 'off' && context.semanticRecall === undefined) {
    context.semanticRecall = structuredClone(semantic?.recall);
  }
  if (memoryMode === 'full' && semantic?.autoConsolidate === false && context.semanticAutoConsolidate === undefined) {
    context.semanticAutoConsolidate = false;
  }

  // 5. debug
  const debug: JsonMap = { ...(asMap(existing.debug) ?? {}) };
  for (const key of [
    'phaseTrace',
    'promptTrace',
    'promptTraceVerbose',
    'recordRequestBodies',
    'gitStatus',
    'thinkingPreview',
    'thinkingPreviewMaxLength',
    'outputSchema',
  ]) {
    if (agent[key] !== undefined && debug[key] === undefined) {
      debug[key] = structuredClone(agent[key]);
    }
  }
  if (asMap(rawAi.usage)?.retentionDays !== undefined && debug.usageRetentionDays === undefined) {
    debug.usageRetentionDays = asMap(rawAi.usage)!.retentionDays;
  }
  if (asMap(rawAi.audit)?.retentionDays !== undefined && debug.auditRetentionDays === undefined) {
    debug.auditRetentionDays = asMap(rawAi.audit)!.retentionDays;
  }

  // 6. Preserved fine-grained security / host / assistant / speech fields
  const advanced: JsonMap = { ...existing };
  if (Object.keys(budget).length > 0) advanced.budget = budget;
  if (Object.keys(queue).length > 0) advanced.queue = queue;
  if (Object.keys(resilience).length > 0) advanced.resilience = resilience;
  if (Object.keys(context).length > 0) advanced.context = context;
  if (Object.keys(debug).length > 0) advanced.debug = debug;

  for (const key of ['access', 'githubMcp', 'imageStorage', 'personalPrincipals']) {
    if (rawAi[key] !== undefined && advanced[key] === undefined) {
      const cleaned = pruneEmpty(rawAi[key]);
      if (cleaned) advanced[key] = cleaned;
    }
  }

  for (const key of ['network', 'masterShell', 'masterShellApprovalMode', 'injectionGuard', 'toolHardGate', 'approval']) {
    if (agent[key] !== undefined && advanced[key] === undefined) {
      const cleaned = pruneEmpty(agent[key]);
      if (cleaned) advanced[key] = cleaned;
    }
  }

  const globalImageGen = asMap(rawAi.imageGeneration);
  const { provider: _ip, defaultModel: _idm, ...globalImageRest } = globalImageGen ?? {};
  if (Object.keys(globalImageRest).length > 0 || Object.keys(imageGenExtras).length > 0) {
    if (advanced.imageGeneration === undefined) {
      advanced.imageGeneration = {
        ...structuredClone(globalImageRest),
        ...(Object.keys(imageGenExtras).length > 0 ? { providers: imageGenExtras } : {}),
      };
    }
  }

  if (speechExtras && Object.keys(speechExtras).length > 0 && advanced.speech === undefined) {
    advanced.speech = speechExtras;
  }

  if (assistantData) {
    const assistantCopy = pruneEmpty(
      Object.fromEntries(Object.entries(assistantData).filter(([k]) => k !== 'queue')),
    );
    if (assistantCopy && advanced.assistant === undefined) {
      advanced.assistant = assistantCopy;
    }
    addDeprecation(deprecations, 'assistant -> ai.advanced.assistant');
  }

  return pruneEmpty(advanced) as JsonMap | undefined;
}

function buildA2aSection(rawA2a: JsonMap | undefined, deprecations: string[]): JsonMap | undefined {
  if (!rawA2a) return undefined;
  const next: JsonMap = {};
  for (const key of ['enabled', 'path', 'token', 'publicUrl', 'instanceId']) {
    if (rawA2a[key] !== undefined) next[key] = structuredClone(rawA2a[key]);
  }

  const peers: JsonMap[] = [];
  const seenIds = new Set<string>();
  const addPeer = (peer: JsonMap) => {
    const id = asString(peer.id);
    if (!id || seenIds.has(id)) return;
    seenIds.add(id);
    peers.push(peer);
  };

  if (Array.isArray(rawA2a.peers)) {
    for (const rawPeer of rawA2a.peers) {
      const peer = asMap(rawPeer);
      if (peer) addPeer(structuredClone(peer) as JsonMap);
    }
  }

  const mailbox = asMap(rawA2a.mailbox);
  if (mailbox) {
    if (Array.isArray(mailbox.peers)) {
      for (const rawPeer of mailbox.peers) {
        const legacy = asMap(rawPeer);
        if (!legacy) continue;
        const id = asString(legacy.id) ?? asString(legacy.actor) ?? asString(legacy.name);
        const url = asString(legacy.url);
        if (!id || !url) continue;
        const migratedPeer: JsonMap = { id, url };
        if (legacy.auth !== undefined) {
          migratedPeer.auth = structuredClone(legacy.auth);
        } else {
          const token = asString(legacy.token) ?? asString(legacy.secret);
          if (token) {
            migratedPeer.auth = { type: 'bearer', token };
          }
        }
        if (legacy.authorityCeiling !== undefined) {
          migratedPeer.authorityCeiling = structuredClone(legacy.authorityCeiling);
        }
        if (legacy.budgetCeiling !== undefined) {
          migratedPeer.budgetCeiling = structuredClone(legacy.budgetCeiling);
        }
        if (legacy.timeoutMs !== undefined) {
          migratedPeer.timeoutMs = legacy.timeoutMs;
        }
        addPeer(migratedPeer);
      }
      addDeprecation(deprecations, 'a2a.mailbox.peers -> a2a.peers');
    } else {
      addDeprecation(deprecations, 'a2a.mailbox -> removed (use standard a2a.peers)');
    }
    if (mailbox.secret !== undefined) {
      if (next.token === undefined && asString(mailbox.secret)) {
        next.token = mailbox.secret;
        addDeprecation(deprecations, 'a2a.mailbox.secret -> a2a.token');
      } else {
        addDeprecation(deprecations, 'a2a.mailbox.secret -> removed (use a2a.token / a2a.peers[].auth)');
      }
    }
  }

  if (peers.length > 0) next.peers = peers;
  return Object.keys(next).length > 0 ? next : undefined;
}

/**
 * Restore untouched top-level YAML entries byte-for-byte from `original` so comments,
 * quoting, blank lines, and `${ENV_VAR}` placeholders in non-AI blocks stay exact.
 */
function restoreUntouchedTopLevelEntries(
  original: string,
  rendered: string,
  touchedTopLevelKeys: ReadonlySet<string>,
): string {
  const before = parseDocument(original);
  const after = parseDocument(rendered);
  if (before.errors.length || after.errors.length || !isMap(before.contents) || !isMap(after.contents)) {
    return rendered;
  }

  const splices: Array<{ start: number; end: number; text: string }> = [];
  for (const pair of after.contents.items) {
    if (!isScalar(pair.key)) continue;
    const name = String(pair.key.value);
    if (touchedTopLevelKeys.has(name)) continue;

    const old = before.contents.items.find((item) => isScalar(item.key) && String(item.key.value) === name);
    if (!old || !isScalar(old.key) || !isNode(old.value) || !isNode(pair.value)) continue;
    const oldStart = old.key.range?.[0];
    const oldEnd = old.value.range?.[2];
    const start = pair.key.range?.[0];
    const end = pair.value.range?.[2];
    if (oldStart === undefined || oldEnd === undefined || start === undefined || end === undefined) continue;
    if (!isDeepStrictEqual(old.value.toJS(before), pair.value.toJS(after))) continue;

    let text = original.slice(oldStart, oldEnd);
    if (rendered.slice(start, end).endsWith('\n') && !text.endsWith('\n')) text += '\n';
    splices.push({ start, end, text });
  }

  if (splices.length === 0) return rendered;
  let result = rendered;
  for (const splice of splices.sort((a, b) => b.start - a.start)) {
    result = result.slice(0, splice.start) + splice.text + result.slice(splice.end);
  }
  const check = parseDocument(result);
  return check.errors.length === 0 && isDeepStrictEqual(check.toJS(), after.toJS()) ? result : rendered;
}

function renderMigratedYaml(
  originalDoc: Document | null,
  originalSource: string,
  migratedRoot: JsonMap,
  touchedKeys: ReadonlySet<string>,
): string {
  if (!originalDoc || !originalSource.trim()) {
    const clean = Object.keys(migratedRoot).length > 0 ? migratedRoot : {};
    return new Document(clean).toString({ indent: 2, lineWidth: 0 });
  }

  const crlf = originalSource.includes('\r\n');
  const before = crlf ? originalSource.replaceAll('\r\n', '\n') : originalSource;
  const indentation = before.match(/^( +)\S/mu)?.[1].length ?? 2;
  const flowCollectionPadding = /[[{] [^\s\]}]/u.test(before) && !/[[{][^\s\]}]/u.test(before);
  const doc = parseDocument(before, { prettyErrors: true, strict: true });

  for (const key of touchedKeys) {
    if (Object.hasOwn(migratedRoot, key)) {
      doc.set(key, migratedRoot[key]);
    } else {
      doc.delete(key);
    }
  }

  const rendered = doc.toString({ indent: indentation, lineWidth: 0, flowCollectionPadding });
  if (Object.keys(migratedRoot).length === 0 && !rendered.trim()) {
    return '{}\n';
  }
  const restored = restoreUntouchedTopLevelEntries(before, rendered, touchedKeys);
  return crlf ? restored.replaceAll('\n', '\r\n') : restored;
}

async function archivePlanFile(root: string, planPath: string): Promise<string> {
  const backupsDir = join(root, '.zhin', 'backups');
  await mkdir(backupsDir, { recursive: true });
  const name = basename(planPath);
  let target = join(backupsDir, name);
  if (await fileExists(target)) {
    const extMatch = /\.[^.]+$/u.exec(name);
    const stem = extMatch ? name.slice(0, -extMatch[0].length) : name;
    const ext = extMatch ? extMatch[0] : '';
    target = join(backupsDir, `${stem}.${Date.now()}${ext}`);
  }
  await rename(planPath, target);
  return `${name} -> .zhin/backups/${basename(target)}`;
}

async function resolveConfigBackupPath(backupsDir: string, filename: string): Promise<string> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  let candidate = join(backupsDir, `${filename}.${stamp}.bak`);
  let counter = 1;
  while (await fileExists(candidate)) {
    candidate = join(backupsDir, `${filename}.${stamp}-${counter}.bak`);
    counter += 1;
  }
  return candidate;
}

/**
 * Transforms legacy scattered AI configuration (`zhin.config.yml` + optional `ai.plan.yml`)
 * into the orthogonal Layer 1/2 structure without expanding `${ENV_VAR}` placeholders.
 */
export async function migrateProjectAiConfig(
  projectRoot: string,
  options: MigrateProjectAiConfigOptions = {},
): Promise<MigrateProjectAiConfigResult> {
  const root = resolve(projectRoot);
  const configState = await resolveProjectConfigPath(root, options.configFile);
  const planState = await resolveOptionalPlanFile(root);

  if (!configState.exists && !planState.exists) {
    return {
      migratedYaml: '{}\n',
      summary: {
        beforeLeafCount: 0,
        afterLeafCount: 0,
        deprecations: [],
        movedFiles: [],
      },
      hasConfig: false,
    };
  }

  const parsedConfig = configState.exists
    ? parseYamlSource(configState.path, configState.source)
    : { data: {}, doc: null, isEmpty: true };
  const parsedPlan = planState.exists
    ? parseYamlSource(planState.path, planState.source)
    : { data: {}, doc: null, isEmpty: true };

  const beforeLeafCount = countConfigLeaves(parsedConfig.data) + countConfigLeaves(parsedPlan.data);
  const deprecations: string[] = [];

  const rawAi = asMap(parsedConfig.data.ai) ?? {};
  const rawA2a = asMap(parsedConfig.data.a2a);
  const rawSpeech = asMap(parsedConfig.data.speech);
  const rawAssistant = asMap(parsedConfig.data.assistant);

  const planRes = resolvePlanFile(parsedPlan.data, deprecations);
  const providers: JsonMap = { ...planRes.providers };
  const { imageRefs, imageGenExtras, legacyDefaultModelMap } = mergeLegacyProviders(rawAi, providers, deprecations);

  const { models, speechExtras } = buildModelsSection(
    rawAi,
    parsedPlan.data,
    rawSpeech,
    planRes,
    providers,
    imageRefs,
    legacyDefaultModelMap,
    deprecations,
  );
  const persona = buildPersonaSection(rawAi, deprecations);
  const triggers = buildTriggersSection(rawAi, parsedPlan.data, deprecations);
  const { memory, memoryMode } = buildMemorySection(rawAi, deprecations);
  const security = buildSecuritySection(rawAi, deprecations);
  const imPeers = buildImPeersSection(rawAi, deprecations);
  const venues = Array.isArray(rawAi.venues) && rawAi.venues.length > 0
    ? structuredClone(rawAi.venues)
    : undefined;
  const mcp = buildMcpSection(rawAi, deprecations);
  const advanced = buildAdvancedSection(
    rawAi,
    parsedPlan.data,
    rawAssistant,
    memoryMode,
    imageGenExtras,
    speechExtras,
    deprecations,
  );
  const migratedA2a = buildA2aSection(rawA2a, deprecations);

  const migratedAi: JsonMap = {};
  if (rawAi.enabled === false) migratedAi.enabled = false;
  if (Object.keys(providers).length > 0) migratedAi.providers = providers;
  if (models) migratedAi.models = models;
  if (persona) migratedAi.persona = persona;
  if (triggers) migratedAi.triggers = triggers;
  if (memory) migratedAi.memory = memory;
  if (security) migratedAi.security = security;
  if (mcp) migratedAi.mcp = mcp;
  if (venues) migratedAi.venues = venues;
  if (imPeers) migratedAi.imPeers = imPeers;
  if (advanced) migratedAi.advanced = advanced;

  const migratedRoot: JsonMap = {};
  for (const [key, value] of Object.entries(parsedConfig.data)) {
    if (key === 'speech' || key === 'assistant') continue;
    if (key === 'a2a') {
      if (migratedA2a) migratedRoot.a2a = migratedA2a;
      continue;
    }
    if (key === 'ai') {
      if (Object.keys(migratedAi).length > 0) migratedRoot.ai = migratedAi;
      continue;
    }
    migratedRoot[key] = value;
  }
  if (!Object.hasOwn(parsedConfig.data, 'ai') && Object.keys(migratedAi).length > 0) {
    migratedRoot.ai = migratedAi;
  }
  if (!Object.hasOwn(parsedConfig.data, 'a2a') && migratedA2a) {
    migratedRoot.a2a = migratedA2a;
  }

  const touchedKeys = new Set<string>(
    ['ai', 'a2a', 'speech', 'assistant'].filter(
      (key) => Object.hasOwn(parsedConfig.data, key) !== Object.hasOwn(migratedRoot, key)
        || !isDeepStrictEqual(parsedConfig.data[key], migratedRoot[key]),
    ),
  );
  const changed = planState.exists || touchedKeys.size > 0;
  const migratedYaml = changed || !configState.exists
    ? renderMigratedYaml(parsedConfig.doc, configState.source, migratedRoot, touchedKeys)
    : configState.source;

  const afterLeafCount = countConfigLeaves(migratedRoot);
  const movedFiles: string[] = [];
  let backupPath: string | undefined;

  if (options.write && (changed || !configState.exists)) {
    const targetConfigPath = configState.path;
    // A failing dependency transaction restores the root config file on rollback: write it under
    // the transaction's lock, so a running transaction refuses the migration instead of undoing it.
    await withDependencyTransactionLock(root, async () => {
      if (configState.exists) {
        const backupsDir = join(root, '.zhin', 'backups');
        await mkdir(backupsDir, { recursive: true, mode: 0o700 });
        backupPath = await resolveConfigBackupPath(backupsDir, basename(targetConfigPath));
        await atomicWriteFile(backupPath, configState.source, { mode: 0o600 });
        if (!parsedConfig.isEmpty) {
          const yamlDoc = new YamlConfigDocument(targetConfigPath);
          const snapshot = await yamlDoc.read();
          const prepared = await yamlDoc.prepareReplacement(snapshot.revision, migratedYaml);
          await prepared.commit();
        } else {
          await atomicWriteFile(
            targetConfigPath,
            migratedYaml,
            configState.mode !== undefined ? { mode: configState.mode } : {},
          );
        }
      } else {
        await mkdir(dirname(targetConfigPath), { recursive: true });
        await atomicWriteFile(targetConfigPath, migratedYaml);
      }
    });

    if (planState.exists) {
      movedFiles.push(await archivePlanFile(root, planState.path));
    }
  }

  return {
    migratedYaml,
    summary: {
      beforeLeafCount,
      afterLeafCount,
      deprecations,
      movedFiles,
    },
    ...(backupPath ? { backupPath } : {}),
    configPath: configState.path,
    hasConfig: true,
  };
}
