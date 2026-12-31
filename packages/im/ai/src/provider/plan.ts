import type { JsonValue } from '../decision/types.js';
import { createHash } from 'node:crypto';
import { normalizeAmbientJudgePolicy, normalizeProviderGraph, normalizeProviderJson } from './graph.js';
import {
  AMBIENT_JUDGE_LEGACY_IMPORT, DEFAULT_AMBIENT_MIN_CONFIDENCE, effectiveAmbientJudgePolicy, withoutLegacyAmbientJudge, type LegacyAmbientTrigger,
} from './ambient-judge.js';
import {
  ProviderError, type ProviderGraph, type ProviderService, type ProviderAccount, type ModelProfile,
  type ProviderDriverReference, type ModelDefinition, type JsonObject, type PurposePolicy, type AmbientJudgePolicy,
} from './types.js';

type ResourceKind = 'services' | 'accounts' | 'profiles';
export interface ProviderPlanBindings {
  readonly services?: Readonly<Record<string, string>>;
  readonly accounts?: Readonly<Record<string, string>>;
  readonly profiles?: Readonly<Record<string, string>>;
}
export interface ResolvePlanServiceInput {
  readonly driver: string | ProviderDriverReference;
  readonly options: JsonObject;
  readonly models: Readonly<Record<string, ModelDefinition>>;
  readonly requestedModels: readonly string[];
  readonly existing?: ProviderService;
}
export interface ResolvedPlanService {
  /** Same held Driver parses both values; absence conservatively treats all options as identity. */
  readonly identity?: (service: ProviderService) => JsonValue;
  readonly driver: ProviderDriverReference;
  readonly options: JsonObject;
  readonly models: Readonly<Record<string, ModelDefinition>>;
}
export interface ReviewProviderPlanOptions {
  readonly input: unknown;
  readonly graph: ProviderGraph;
  readonly ownerId: string;
  readonly hostOwnerId: string;
  /** Exact mappings must come from reviewed management input, never a name lookup. */
  readonly bindings?: ProviderPlanBindings;
  readonly createId: (kind: ResourceKind | 'incarnation') => string;
  /** Pure local driver/schema/catalog resolution. It must not contact a provider. */
  readonly resolveService: (input: ResolvePlanServiceInput) => ResolvedPlanService | Promise<ResolvedPlanService>;
  /** The same held Driver normalizes context-specific parameters; this callback has no I/O. */
  readonly validateProfile?: (input: Readonly<{ service: ProviderService; account: ProviderAccount; profile: ModelProfile }>) => JsonObject | Promise<JsonObject>;
  /**
   * `purposes.decisions.ambient` in the plan (ADR 0066 D5.6): `convert` (default during the
   * deprecation window, {@link AMBIENT_JUDGE_LEGACY_IMPORT}) merges it into `purposes.ambient` with
   * a warning; `reject` fails with `invalid-plan` at that path.
   */
  readonly legacyAmbientDecisions?: 'convert' | 'reject';
  /**
   * The yml `ai.trigger.ambient` while its `minConfidence` / `mode` still apply (ADR 0066 M1: no
   * migration has stored them yet). A written `purposes.ambient` without those keys takes them, so
   * a write never drops a shadow mode or threshold in force.
   */
  readonly ambientTrigger?: LegacyAmbientTrigger;
  /** The language judge before the migration (its record's `before`), restored by `decisions.ambient: off / null`. */
  readonly legacyAmbientLanguage?: Readonly<{ profile?: string; fallbacks?: readonly string[] }>;
}
/** A plan value that was accepted in a deprecated form (ADR 0066 D5.6). */
export interface ProviderPlanWarning {
  readonly path: string;
  readonly code: 'deprecated-decisions-ambient';
  readonly message: string;
}
export interface ReviewedProviderPlan {
  readonly rootId: string;
  readonly ownerId: string;
  readonly baseRevision: number;
  readonly fingerprint: string;
  readonly graph: ProviderGraph;
  readonly bindings: Readonly<Required<ProviderPlanBindings>>;
  readonly changes: Readonly<Record<ResourceKind, Readonly<{ created: readonly string[]; updated: readonly string[]; removed: readonly string[] }>>>;
  /** Deprecated forms that were accepted and converted (ADR 0066); absent when none. */
  readonly warnings?: readonly ProviderPlanWarning[];
}
function driverReference(input: unknown): string | ProviderDriverReference {
  if (typeof input === 'string') return text(input);
  const value = record(input); keys(value, ['id', 'owner', 'contractVersion']);
  return Object.freeze({ id: text(value.id), owner: text(value.owner), contractVersion: text(value.contractVersion) });
}
function invalid(): never { throw new ProviderError('invalid-plan'); }
function record(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return invalid();
  const prototype = Object.getPrototypeOf(input);
  if (prototype !== Object.prototype && prototype !== null) return invalid();
  return input as Record<string, unknown>;
}
function keys(input: Record<string, unknown>, allowed: readonly string[]): void {
  if (Reflect.ownKeys(input).some(key => typeof key !== 'string' || !allowed.includes(key))) invalid();
}
function text(input: unknown): string {
  if (typeof input !== 'string' || !input || input !== input.trim()) return invalid();
  return input;
}
function dictionary(input: unknown): Record<string, unknown> { return input === undefined ? Object.create(null) : record(input); }
function json(input: unknown): JsonObject {
  const raw = record(input === undefined ? {} : input);
  return normalizeProviderJson(raw) as JsonObject;
}
function canonical(input: unknown): string {
  if (Array.isArray(input)) return `[${input.map(canonical).join(',')}]`;
  if (input && typeof input === 'object') {
    return `{${Object.entries(input).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => `${JSON.stringify(key)}:${canonical(value)}`).join(',')}}`;
  }
  return JSON.stringify(input);
}
export function providerPlanFingerprint(input: unknown): string {
  return createHash('sha256').update(canonical(normalizeProviderJson(input))).digest('hex');
}

/**
 * How a Service identity changed (#1250 service-baseurl-immutable):
 * - `path`: only `baseUrl` changed, within the same origin (a path fix such as adding `/v1`);
 * - `origin`: only `baseUrl` changed, to another scheme, host, port or userinfo;
 * - `identity`: another identity field changed (issuer, tenant, product, headers, auth scheme, ...).
 * Origins compare after URL normalization: default ports, IDN (punycode), IPv6
 * notation and letter case normalize away, and so does one trailing dot of a
 * DNS name (the same fully-qualified host).
 */
function classifyServiceIdentityChange(before: JsonValue, after: JsonValue): 'path' | 'origin' | 'identity' {
  if (!isRecord(before) || !isRecord(after)) return 'identity';
  const { baseUrl: previousUrl, ...previousRest } = before;
  const { baseUrl: nextUrl, ...nextRest } = after;
  if (providerPlanFingerprint(previousRest) !== providerPlanFingerprint(nextRest)) return 'identity';
  const a = originOf(previousUrl), b = originOf(nextUrl);
  return a !== undefined && a === b ? 'path' : 'origin';
}

function isRecord(value: JsonValue): value is Readonly<Record<string, JsonValue>> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function originOf(value: JsonValue | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  let url: URL;
  try { url = new URL(value); } catch { return undefined; }
  const host = url.hostname.startsWith('[') ? url.hostname : url.hostname.replace(/\.$/u, '');
  return JSON.stringify([url.protocol, host.toLowerCase(), url.port, url.username, url.password]);
}

/** Compile an explicit import into one complete graph, without applying it or logging in. */
export async function reviewProviderPlan(options: ReviewProviderPlanOptions): Promise<ReviewedProviderPlan> {
  const graph = normalizeProviderGraph(options.graph);
  const input = record(normalizeProviderJson(options.input));
  keys(input, ['version', 'services', 'accounts', 'profiles', 'purposes', 'remove']);
  if (input.version !== 1) return invalid();
  const ownerId = text(options.ownerId);
  const isHost = ownerId === options.hostOwnerId;
  const services: Record<string, ProviderService> = Object.assign(Object.create(null), graph.services);
  const accounts: Record<string, ProviderAccount> = Object.assign(Object.create(null), graph.accounts);
  const profiles: Record<string, ModelProfile> = Object.assign(Object.create(null), graph.profiles);
  const maps = { services: Object.assign(Object.create(null), options.bindings?.services),
    accounts: Object.assign(Object.create(null), options.bindings?.accounts), profiles: Object.assign(Object.create(null), options.bindings?.profiles) } as Record<ResourceKind, Record<string, string>>;
  const changes = Object.fromEntries((['services', 'accounts', 'profiles'] as const).map(kind => [kind, { created: [] as string[], updated: [] as string[], removed: [] as string[] }])) as Record<ResourceKind, { created: string[]; updated: string[]; removed: string[] }>;
  for (const kind of ['services', 'accounts', 'profiles'] as const) {
    for (const id of Object.values(maps[kind])) if (!Object.hasOwn(graph[kind], text(id))) throw new ProviderError('plan-conflict');
  }
  const allocate = (kind: ResourceKind, alias: string): string => {
    text(alias);
    const bound = maps[kind][alias];
    if (bound !== undefined) return bound;
    const id = text(options.createId(kind));
    if (Object.hasOwn(graph[kind], id) || Object.values(maps[kind]).includes(id)) throw new ProviderError('plan-conflict');
    maps[kind][alias] = id;
    return id;
  };
  const reference = (kind: ResourceKind, alias: unknown): string => {
    const id = maps[kind][text(alias)];
    if (!id) return invalid();
    return id;
  };
  const own = (resource: { ownerId: string } | undefined): void => {
    if (resource && resource.ownerId !== ownerId) throw new ProviderError('forbidden');
  };
  const retainRevision = <T extends { revision: number }>(previous: T | undefined, next: T): T => {
    return previous && canonical({ ...previous, revision: 0 }) === canonical({ ...next, revision: 0 }) ? previous : next;
  };
  const label = (value: unknown, previous: { label?: string } | undefined, alias: string): { label?: string } => {
    if (value !== undefined) return { label: text(value) };
    if (previous) return previous.label === undefined ? {} : { label: previous.label };
    return { label: alias };
  };
  const sourceServices = dictionary(input.services);
  const sourceAccounts = dictionary(input.accounts);
  const sourceProfiles = dictionary(input.profiles);
  for (const alias of Object.keys(sourceServices)) allocate('services', alias);
  for (const alias of Object.keys(sourceAccounts)) allocate('accounts', alias);
  for (const alias of Object.keys(sourceProfiles)) allocate('profiles', alias);

  for (const [alias, value] of Object.entries(sourceServices)) {
    const raw = record(value); keys(raw, ['driver', 'options', 'models', 'label']);
    const id = maps.services[alias], previous = graph.services[id]; own(previous);
    const requestedModels = Object.values(sourceProfiles).flatMap(value => {
      const profile = record(value), account = sourceAccounts[text(profile.account)];
      return account && record(account).service === alias ? [text(profile.model)] : [];
    });
    const requestedDriver = driverReference(raw.driver);
    const resolved = await options.resolveService({ driver: requestedDriver, options: json(raw.options),
      models: (raw.models ?? {}) as Readonly<Record<string, ModelDefinition>>, requestedModels, existing: previous });
    if (typeof requestedDriver !== 'string' && canonical(requestedDriver) !== canonical(resolved.driver)) {
      throw new ProviderError('driver-contract-mismatch');
    }
    const { identity, ...definition } = resolved;
    const candidate: ProviderService = { id, rootId: graph.rootId, ownerId, revision: (previous?.revision ?? 0) + 1,
      ...label(raw.label, previous, alias), ...definition };
    if (previous && canonical(previous.driver) !== canonical(candidate.driver)) throw new ProviderError('plan-conflict');
    if (previous) {
      const before = identity ? identity(previous) : previous.options;
      const after = identity ? identity(candidate) : candidate.options;
      // #1250 service-baseurl-immutable: credentials are bound to accounts, and an account's
      // key must never be sent to another host. Only `baseUrl` may change in place: freely on an
      // unreferenced Service (no key to leak), within its origin on a referenced one. Any other
      // identity change (issuer, tenant, product, headers, auth scheme, ...) is a new Service.
      if (providerPlanFingerprint(before) !== providerPlanFingerprint(after)) {
        const change = classifyServiceIdentityChange(before, after);
        if (change === 'identity') throw new ProviderError('plan-conflict');
        if (change === 'origin' && Object.values(graph.accounts).some(account => account.serviceId === id)) {
          throw new ProviderError('service-origin-change');
        }
      }
    }
    services[id] = retainRevision(previous, candidate);
    if (services[id] !== previous) changes.services[previous ? 'updated' : 'created'].push(id);
  }
  for (const [alias, value] of Object.entries(sourceAccounts)) {
    const raw = record(value); keys(raw, ['service', 'auth', 'label', 'priority']);
    const id = maps.accounts[alias], previous = graph.accounts[id]; own(previous);
    const serviceId = reference('services', raw.service);
    const service = services[serviceId];
    if (!service || (service.ownerId !== ownerId && service.ownerId !== options.hostOwnerId)) throw new ProviderError('forbidden');
    const auth = record(raw.auth); keys(auth, ['method', 'source']);
    const authentication = { method: text(auth.method), ...(auth.source !== undefined ? { source: text(auth.source) } : {}) } as ProviderAccount['authentication'];
    if (previous && (previous.serviceId !== serviceId || canonical(previous.authentication) !== canonical(authentication))) {
      // Replacement is an explicit remove/new identity and reviewed rebind, never an update by name.
      throw new ProviderError('plan-conflict');
    }
    // Pool order (`priority`): omitted keeps the stored one, `null` clears it.
    if (raw.priority !== undefined && raw.priority !== null && !Number.isSafeInteger(raw.priority)) invalid();
    const priority = raw.priority === undefined ? previous?.priority : raw.priority === null ? undefined : Number(raw.priority);
    accounts[id] = retainRevision(previous, { id, rootId: graph.rootId, ownerId, revision: (previous?.revision ?? 0) + 1,
      ...label(raw.label, previous, alias), serviceId,
      incarnation: previous?.incarnation ?? text(options.createId('incarnation')), authentication,
      ...(priority !== undefined ? { priority } : {}) });
    if (accounts[id] !== previous) changes.accounts[previous ? 'updated' : 'created'].push(id);
  }
  for (const [alias, value] of Object.entries(sourceProfiles)) {
    const raw = record(value); keys(raw, ['account', 'model', 'parameters', 'label']);
    const id = maps.profiles[alias], previous = graph.profiles[id]; own(previous);
    const accountId = reference('accounts', raw.account);
    if (accounts[accountId]?.ownerId !== ownerId) throw new ProviderError('forbidden');
    const model = text(raw.model);
    const candidate = { id, rootId: graph.rootId, ownerId, revision: (previous?.revision ?? 0) + 1,
      ...label(raw.label, previous, alias), accountId, model, parameters: json(raw.parameters) };
    const normalized = await options.validateProfile?.({ service: services[accounts[accountId].serviceId], account: accounts[accountId], profile: candidate });
    profiles[id] = retainRevision(previous, { ...candidate, ...(normalized !== undefined ? { parameters: json(normalized) } : {}) });
    if (profiles[id] !== previous) changes.profiles[previous ? 'updated' : 'created'].push(id);
  }
  let purposes: PurposePolicy = graph.purposes;
  const warnings: ProviderPlanWarning[] = [];
  if (input.purposes !== undefined) {
    if (!isHost) throw new ProviderError('forbidden');
    const raw = record(input.purposes); keys(raw, ['chat', 'summary', 'delegate', 'ambient', 'perception', 'image', 'decisions', 'agents', 'adapters', 'endpoints', 'scenes']);
    /**
     * A language purpose: a Profile alias string or `{ profile, fallbacks? }` (#1250
     * chat-purpose-no-fallback). Writing a purpose replaces its whole chain; `null` clears both.
     */
    /** An alias reference that names its plan path when it does not resolve (#1250). */
    const referenceAt = (alias: unknown, path: string): string => {
      try { return reference('profiles', alias); } catch { throw new ProviderError('invalid-plan', path); }
    };
    const languageSelection = (entry: unknown, path: string): { profile: string; fallbacks?: readonly string[] } => {
      if (typeof entry === 'string') return { profile: referenceAt(entry, path) };
      let value: Record<string, unknown>;
      try { value = record(entry); keys(value, ['profile', 'fallbacks']); } catch { throw new ProviderError('invalid-plan', path); }
      const profile = referenceAt(value.profile, `${path}.profile`);
      if (value.fallbacks === undefined) return { profile };
      if (!Array.isArray(value.fallbacks) || value.fallbacks.length === 0) throw new ProviderError('invalid-plan', `${path}.fallbacks`);
      const fallbacks = (value.fallbacks as unknown[]).map((alias, index) => referenceAt(alias, `${path}.fallbacks[${index}]`));
      fallbacks.forEach((id, index) => {
        if (id === profile || fallbacks.indexOf(id) !== index) throw new ProviderError('invalid-plan', `${path}.fallbacks[${index}]`);
      });
      return { profile, fallbacks };
    };
    /** Graph shape: the primary id under `key`, its chain under `<key>Fallbacks`. */
    const languageFields = (key: string, entry: unknown, path: string): Record<string, unknown> => {
      if (entry === undefined) return {};
      if (entry === null) return { [key]: undefined, [`${key}Fallbacks`]: undefined };
      const selected = languageSelection(entry, path);
      return { [key]: selected.profile, [`${key}Fallbacks`]: selected.fallbacks };
    };
    const selection = (entry: unknown, path: string, scene = false): Record<string, unknown> => {
      const value = record(entry); keys(value, scene ? ['chat'] : ['chat', 'perception']);
      return { ...(value.chat !== undefined && value.chat !== null ? languageFields('chat', value.chat, `${path}.chat`) : {}),
        ...(value.perception !== undefined && value.perception !== null ? { perception: perception(value.perception) } : {}) };
    };
    const perception = (entry: unknown): Record<string, unknown> => {
      const value = record(entry); keys(value, ['profile', 'fallbacks']);
      if (value.fallbacks !== undefined && !Array.isArray(value.fallbacks)) return invalid();
      return { profile: reference('profiles', value.profile), ...(value.fallbacks !== undefined
        ? { fallbacks: (value.fallbacks as unknown[]).map(alias => reference('profiles', alias)) } : {}) };
    };
    const mergeValues = (previous: unknown, input: unknown, transform: (value: unknown, key: string) => unknown): Record<string, unknown> => {
      const result = Object.assign(Object.create(null), previous) as Record<string, unknown>;
      for (const [key, value] of Object.entries(record(input))) {
        if (value === null) delete result[key];
        else result[key] = transform(value, key);
      }
      return result;
    };
    // `undefined` values are dropped by the final graph normalization (JSON detach).
    const compact = (value: Record<string, unknown>): Record<string, unknown> =>
      Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined));
    let agentFallbacks: Record<string, unknown> | undefined = purposes.agentFallbacks
      ? Object.assign(Object.create(null), purposes.agentFallbacks) : undefined;
    const agentSelections = new Map<string, { profile: string; fallbacks?: readonly string[] }>();
    if (raw.agents !== undefined) for (const [key, value] of Object.entries(record(raw.agents))) {
      if (value !== null) agentSelections.set(key, languageSelection(value, `purposes.agents.${key}`));
    }
    const agents = raw.agents === undefined ? undefined : mergeValues(purposes.agents, raw.agents, (_entry, key) => agentSelections.get(key)!.profile);
    if (raw.agents !== undefined) {
      agentFallbacks ??= Object.create(null) as Record<string, unknown>;
      for (const [key, value] of Object.entries(record(raw.agents))) {
        const fallbacks = value === null ? undefined : agentSelections.get(key)?.fallbacks;
        if (fallbacks) agentFallbacks[key] = fallbacks;
        else delete agentFallbacks[key];
      }
    }
    /**
     * The interjection judge (ADR 0066 D1). The object form replaces the whole item; `null` clears
     * it. The string form is the legacy language purpose「旁听」: it replaces only the language judge
     * (the profile, or the first fallback behind a decision judge) and keeps `mode`, `compare`,
     * `minConfidence` and `timeoutMs` (D1.3). Writing it drops the legacy stored fields.
     */
    const invalidAt = (path: string): never => { throw new ProviderError('invalid-plan', path); };
    // Kind of a Profile of the resulting resources (new Profiles of this plan included).
    const decisionOnly = (id: string | undefined): boolean => {
      if (id === undefined) return false;
      const profile = Object.hasOwn(profiles, id) ? profiles[id] : undefined;
      const account = profile ? accounts[profile.accountId] : undefined;
      const kinds = profile && account ? services[account.serviceId]?.models[profile.model]?.kinds ?? [] : [];
      return kinds.includes('decision') && !kinds.includes('language');
    };
    // What is in effect now: the stored judge, the legacy form converted, or the yml T (M1: T is
    // passed only while it still applies, i.e. no migration has stored it).
    const current = effectiveAmbientJudgePolicy(purposes, options.ambientTrigger);
    const triggerDefaults = (written: AmbientJudgePolicy): AmbientJudgePolicy => {
      if (current.source === 'stored' || !options.ambientTrigger) return written;
      const legacy = effectiveAmbientJudgePolicy({ defaults: {} }, options.ambientTrigger).policy;
      return { ...(legacy.minConfidence !== undefined ? { minConfidence: legacy.minConfidence } : {}), ...(legacy.mode ? { mode: legacy.mode } : {}), ...written };
    };
    let ambient: AmbientJudgePolicy | null | undefined;
    if (raw.ambient === null) ambient = null;
    else if (typeof raw.ambient === 'string') {
      const language = referenceAt(raw.ambient, 'purposes.ambient');
      const base = current.policy;
      ambient = decisionOnly(base.profile)
        ? { ...base, fallbacks: [language] }
        : { ...base, profile: language, fallbacks: undefined };
      if (ambient.compare === language) ambient = { ...ambient, compare: undefined };
      ambient = normalizeAmbientJudgePolicy(JSON.parse(JSON.stringify(ambient)), 'purposes.ambient', invalidAt);
    } else if (raw.ambient !== undefined) {
      const entry = raw.ambient;
      const parsed = normalizeAmbientJudgePolicy(entry, 'purposes.ambient', invalidAt);
      const value = entry as Record<string, unknown>;
      ambient = Object.freeze(triggerDefaults({ ...parsed,
        ...(parsed.profile !== undefined ? { profile: referenceAt(value.profile, 'purposes.ambient.profile') } : {}),
        ...(parsed.fallbacks ? { fallbacks: (value.fallbacks as unknown[]).map((alias, index) => referenceAt(alias, `purposes.ambient.fallbacks[${index}]`)) } : {}),
        ...(parsed.compare !== undefined ? { compare: referenceAt(value.compare, 'purposes.ambient.compare') } : {}) }));
      // Ids again after alias resolution: two aliases can name one Profile.
      normalizeAmbientJudgePolicy(ambient, 'purposes.ambient', invalidAt);
    }
    // Deprecated: `purposes.decisions.ambient` (ADR 0066 D5.6), converted by the D5 table.
    const decisionInput = raw.decisions === undefined ? undefined : record(raw.decisions);
    if (decisionInput && Object.hasOwn(decisionInput, 'ambient')) {
      if ((options.legacyAmbientDecisions ?? AMBIENT_JUDGE_LEGACY_IMPORT) === 'reject') invalidAt('purposes.decisions.ambient');
      const legacy = decisionInput.ambient;
      // The judge this plan writes, else the one in effect.
      const base: AmbientJudgePolicy = ambient ?? current.policy;
      let mode: unknown = 'off';
      let profile: string | undefined;
      let timeout: { timeoutMs?: number } = {};
      let legacyConfidence: unknown;
      if (legacy !== null) {
        let value: Record<string, unknown>;
        try { value = record(legacy); keys(value, ['profile', 'mode', 'timeoutMs', 'minConfidence']); } catch { return invalidAt('purposes.decisions.ambient'); }
        mode = value.mode;
        if (!['off', 'shadow', 'active'].includes(String(mode))) invalidAt('purposes.decisions.ambient.mode');
        profile = value.profile === undefined ? undefined : referenceAt(value.profile, 'purposes.decisions.ambient.profile');
        if (mode !== 'off' && profile === undefined) invalidAt('purposes.decisions.ambient.profile');
        legacyConfidence = value.minConfidence;
        if (legacyConfidence !== undefined && (typeof legacyConfidence !== 'number' || !Number.isFinite(legacyConfidence) || legacyConfidence < 0 || legacyConfidence > 1)) {
          invalidAt('purposes.decisions.ambient.minConfidence');
        }
        timeout = value.timeoutMs === undefined ? {} : { timeoutMs: value.timeoutMs as number };
      }
      let next: AmbientJudgePolicy;
      // The D5 table, with the judge above as `L` and its threshold / mode as `T`.
      if (mode === 'active') {
        const fallbacks = [...new Set([...(base.profile ? [base.profile] : []), ...(base.fallbacks ?? [])])].filter(id => id !== profile && id !== base.compare);
        next = { ...base, profile, ...(fallbacks.length ? { fallbacks } : { fallbacks: undefined }), ...timeout,
          minConfidence: Math.max(base.minConfidence ?? DEFAULT_AMBIENT_MIN_CONFIDENCE, (legacyConfidence as number | undefined) ?? 0) };
      } else if (mode === 'shadow') {
        next = { ...base, compare: profile, ...timeout };
      } else {
        // `off` / `null`: the old switch-off. The decision judge leaves, the language judge it
        // stood in front of comes back (from the migration record when known, else the language
        // members of the chain), and a decision compared model (the old shadow) goes too.
        next = { ...base };
        if (decisionOnly(base.profile)) {
          const languages = (base.fallbacks ?? []).filter(id => !decisionOnly(id));
          const original = options.legacyAmbientLanguage;
          const head = original ? original.profile : languages[0];
          next = { ...next, profile: head, fallbacks: head ? (original ? original.fallbacks : languages.slice(1)) : undefined };
        }
        if (decisionOnly(base.compare)) next = { ...next, compare: undefined };
      }
      ambient = normalizeAmbientJudgePolicy(JSON.parse(JSON.stringify(next)), 'purposes.decisions.ambient', invalidAt);
      warnings.push(Object.freeze({ path: 'purposes.decisions.ambient', code: 'deprecated-decisions-ambient',
        message: 'purposes.decisions.ambient is deprecated (ADR 0066): write the interjection judge as purposes.ambient' }));
    }
    if (ambient !== undefined) purposes = withoutLegacyAmbientJudge(purposes);
    purposes = compact({ ...purposes, ...(ambient !== undefined ? { ambient: ambient ?? undefined } : {}), defaults: compact({ ...purposes.defaults,
      ...languageFields('chat', raw.chat, 'purposes.chat'),
      ...languageFields('summary', raw.summary, 'purposes.summary'),
      ...languageFields('delegate', raw.delegate, 'purposes.delegate'),
      // Image generation has no fallback chain: a different image model is a different result.
      ...(raw.image !== undefined ? { image: raw.image === null ? undefined : (() => {
        if (typeof raw.image !== 'string') {
          try { keys(record(raw.image), ['profile']); } catch { throw new ProviderError('invalid-plan', 'purposes.image'); }
        }
        return languageSelection(raw.image, 'purposes.image').profile;
      })() } : {}),
      ...(raw.perception !== undefined ? { perception: raw.perception === null ? undefined : perception(raw.perception) as unknown as PurposePolicy['defaults']['perception'] } : {}) }),
    ...(raw.decisions !== undefined ? { decisions: mergeValues(purposes.decisions,
      Object.fromEntries(Object.entries(record(raw.decisions)).filter(([task]) => task !== 'ambient')), entry => {
        const value = record(entry);
        return { ...value, ...(value.profile !== undefined ? { profile: reference('profiles', value.profile) } : {}) };
      }) } : {}),
    ...(agents !== undefined ? { agents: agents as Record<string, string> } : {}),
    agentFallbacks: agentFallbacks && Object.keys(agentFallbacks).length ? agentFallbacks : undefined,
    ...(raw.adapters !== undefined ? { adapters: mergeValues(purposes.adapters, raw.adapters, (value, key) => compact(selection(value, `purposes.adapters.${key}`))) } : {}),
    ...(raw.endpoints !== undefined ? { endpoints: mergeValues(purposes.endpoints, raw.endpoints, (value, key) => compact(selection(value, `purposes.endpoints.${key}`))) } : {}),
    ...(raw.scenes !== undefined ? { scenes: mergeValues(purposes.scenes, raw.scenes, (value, key) => compact(selection(value, `purposes.scenes.${key}`, true))) } : {}),
    }) as unknown as PurposePolicy;
  }
  const remove = dictionary(input.remove); keys(remove, ['services', 'accounts', 'profiles']);
  for (const kind of ['profiles', 'accounts', 'services'] as const) {
    if (remove[kind] === undefined) continue;
    if (!Array.isArray(remove[kind])) return invalid();
    for (const id of remove[kind] as unknown[]) {
      const target = text(id), collection = { services, accounts, profiles }[kind];
      if (!Object.hasOwn(collection, target)) throw new ProviderError('plan-conflict');
      own(collection[target]); delete collection[target]; changes[kind].removed.push(target);
    }
  }
  const explicitProfiles = new Set(Object.keys(sourceProfiles).map(alias => maps.profiles[alias]));
  const candidates = new Set<string>();
  const changedServices = new Set(changes.services.updated.filter(id => canonical({ ...graph.services[id], label: undefined, revision: 0 }) !== canonical({ ...services[id], label: undefined, revision: 0 })));
  for (const profile of Object.values(profiles)) if (changedServices.has(accounts[profile.accountId]?.serviceId)) candidates.add(profile.id);
  for (const id of changedPurposeProfileIds(graph.purposes, purposes)) if (profiles[id]) candidates.add(id);
  if (options.validateProfile) for (const id of candidates) {
    const profile = profiles[id];
    if (!profile || explicitProfiles.has(id)) continue;
    const account = accounts[profile.accountId];
    if (!account || !services[account.serviceId]) continue; // Final graph normalization diagnoses removed references.
    const parameters = json(await options.validateProfile({ service: services[account.serviceId], account, profile }));
    // Shared Service edits validate dependencies without acquiring another owner's Profile write authority.
    if (profile.ownerId !== ownerId) continue;
    const normalized = retainRevision(profile, { ...profile, revision: profile.revision + 1, parameters });
    if (normalized !== profile) { profiles[id] = normalized; changes.profiles.updated.push(id); }
  }
  const next = normalizeProviderGraph({ rootId: graph.rootId, revision: graph.revision + 1, services, accounts, profiles, purposes });
  // Policy is deployment-owned even if every selected private resource is internally valid.
  const scopedHostProfiles = [...Object.values(next.purposes.adapters ?? {}), ...Object.values(next.purposes.endpoints ?? {})]
    .flatMap(policy => [policy.chat, ...(policy.chatFallbacks ?? []), policy.perception?.profile, ...(policy.perception?.fallbacks ?? [])]);
  const defaults = next.purposes.defaults;
  const hostProfiles = [defaults.chat, ...(defaults.chatFallbacks ?? []), defaults.summary, ...(defaults.summaryFallbacks ?? []),
    defaults.delegate, ...(defaults.delegateFallbacks ?? []),
    defaults.ambient, ...(defaults.ambientFallbacks ?? []), defaults.image,
    next.purposes.ambient?.profile, ...(next.purposes.ambient?.fallbacks ?? []), next.purposes.ambient?.compare,
    defaults.perception?.profile, ...(defaults.perception?.fallbacks ?? []),
    ...Object.values(next.purposes.decisions ?? {}).map(policy => policy.profile), ...Object.values(next.purposes.agents ?? {}),
    ...Object.values(next.purposes.agentFallbacks ?? {}).flat(),
    ...scopedHostProfiles, ...Object.values(next.purposes.scenes ?? {}).flatMap(policy => [policy.chat, ...(policy.chatFallbacks ?? [])])];
  if (hostProfiles.some(id => id !== undefined && next.profiles[id].ownerId !== options.hostOwnerId)) throw new ProviderError('forbidden');
  const frozenBindings = Object.freeze({ services: Object.freeze({ ...maps.services }), accounts: Object.freeze({ ...maps.accounts }), profiles: Object.freeze({ ...maps.profiles }) });
  return Object.freeze({ rootId: graph.rootId, ownerId, baseRevision: graph.revision,
    fingerprint: providerPlanFingerprint({ input, bindings: frozenBindings, graph: next, baseRevision: graph.revision, ownerId }),
    graph: next, bindings: frozenBindings,
    changes: Object.freeze(Object.fromEntries(Object.entries(changes).map(([kind, change]) => [kind,
      Object.freeze({ created: Object.freeze(change.created), updated: Object.freeze(change.updated), removed: Object.freeze(change.removed) })]))) as ReviewedProviderPlan['changes'],
    ...(warnings.length ? { warnings: Object.freeze(warnings) } : {}),
  });
}

/** Typed reference paths: arbitrary strings in decision parameters are never Profile references. */
export function changedPurposeProfileIds(before: PurposePolicy, after: PurposePolicy): readonly string[] {
  const collect = (policy: PurposePolicy): Map<string, string> => {
    const refs = new Map<string, string>();
    const put = (path: readonly (string | number)[], id: string | undefined) => {
      if (id) refs.set(JSON.stringify(path), id);
    };
    const perception = (path: readonly string[], value: PurposePolicy['defaults']['perception']) => {
      put([...path, 'profile'], value?.profile);
      value?.fallbacks?.forEach((id, index) => put([...path, 'fallbacks', index], id));
    };
    const chain = (path: readonly string[], ids: readonly string[] | undefined) => ids?.forEach((id, index) => put([...path, index], id));
    for (const key of ['chat', 'summary', 'delegate', 'ambient', 'image'] as const) put(['defaults', key], policy.defaults[key]);
    for (const key of ['chatFallbacks', 'summaryFallbacks', 'delegateFallbacks', 'ambientFallbacks'] as const) chain(['defaults', key], policy.defaults[key]);
    perception(['defaults', 'perception'], policy.defaults.perception);
    for (const [name, id] of Object.entries(policy.agents ?? {})) put(['agents', name], id);
    for (const [name, ids] of Object.entries(policy.agentFallbacks ?? {})) chain(['agentFallbacks', name], ids);
    for (const [task, value] of Object.entries(policy.decisions ?? {})) put(['decisions', task], value.profile);
    put(['ambient', 'profile'], policy.ambient?.profile);
    chain(['ambient', 'fallbacks'], policy.ambient?.fallbacks);
    put(['ambient', 'compare'], policy.ambient?.compare);
    for (const kind of ['adapters', 'endpoints'] as const) for (const [key, value] of Object.entries(policy[kind] ?? {})) {
      put([kind, key, 'chat'], value.chat);
      chain([kind, key, 'chatFallbacks'], value.chatFallbacks);
      perception([kind, key, 'perception'], value.perception);
    }
    for (const [key, value] of Object.entries(policy.scenes ?? {})) {
      put(['scenes', key, 'chat'], value.chat);
      chain(['scenes', key, 'chatFallbacks'], value.chatFallbacks);
    }
    return refs;
  };
  const old = collect(before);
  return [...new Set([...collect(after)].filter(([path, id]) => old.get(path) !== id).map(([, id]) => id))];
}
