import type { CapabilityOperation } from './operation-resources.js';
import { bindGenerationAdmission, type GenerationAdmissionGate } from '../admission.js';
import type { Locale, Translator } from '../i18n-core.js';
import { projectLocale } from '../i18n.js';
import { createFallbackTranslator, getLocaleIndex } from '../locale-feature.js';
import { type FeatureId, type PluginId } from '../identity.js';
import { operationPluginConfig } from '../layered-config.js';
import { type PluginNodeSnapshot, type RuntimeSnapshot } from '../snapshot.js';
import { type Token } from '../token.js';

/** Owner-lifetime resources available while constructing a reusable transport. */
export interface ConstructionContext<TConfig = unknown> {
  readonly signal: AbortSignal;
  readonly owner: PluginNodeSnapshot;
  readonly generation: number;
  readonly config: Readonly<TConfig>;
  use<T>(token: Token<T>): T;
  /**
   * True when `use(token)` would succeed (optional resources such as `aiCompletionToken`).
   * Optional so hand-written contexts stay valid; built-in contexts always provide it.
   * Prefer `hasResource(context, token)` from `zhin.js`, which also works without it.
   */
  has?<T>(token: Token<T>): boolean;
}

/** Context for an operation whose caller owns this generation snapshot. */
export interface CapabilityContext<TConfig = unknown> extends ConstructionContext<TConfig> {
  has<T>(token: Token<T>): boolean;
  /** Resolve a generation-owned Feature projection from this operation's snapshot. */
  project<T>(feature: FeatureId): T;
  /**
   * Proximity-resolved translator bound to this plugin (`current → parent → … → root`)
   * and the operation's locale (falling back to project locale).
   */
  readonly t: Translator;
  /**
   * Return a proximity-resolved translator scoped to an optional namespace and/or explicit locale.
   */
  useTranslator(namespace?: string, locale?: Locale): Translator;
}

/** Deliberately excludes operation projections from the actual runtime object. */
export function createConstructionContext<TConfig = unknown>(
  snapshot: RuntimeSnapshot,
  ownerId: PluginId,
  admission?: GenerationAdmissionGate,
  signal: AbortSignal = new AbortController().signal,
): ConstructionContext<TConfig> {
  const owner = snapshot.tree.get(ownerId);
  const resources = snapshot.resources.get(ownerId);
  if (!owner || !resources) throw new Error(`Broken Capability owner: ${ownerId}`);
  return Object.freeze({
    signal,
    owner,
    generation: snapshot.generation,
    config: snapshot.config.get(ownerId) as Readonly<TConfig>,
    use<T>(token: Token<T>): T {
      if (!resources.has(token.id)) {
        throw new Error(`Missing resource ${token.id} for Capability owner ${ownerId}`);
      }
      const value = resources.get(token.id) as T;
      return admission ? bindGenerationAdmission(value, admission) : value;
    },
    has(token: Token<unknown>): boolean {
      return resources.has(token.id);
    },
  });
}

export interface CapabilityContextOptions {
  readonly snapshot: RuntimeSnapshot;
  readonly ownerId: PluginId;
  readonly admission?: GenerationAdmissionGate;
  readonly signal?: AbortSignal;
  readonly operation?: CapabilityOperation;
  /**
   * The message or event being handled: `config` is then what applies in its conversation, on its
   * account and adapter. Without it `config` is the global view.
   */
  readonly input?: unknown;
  /** Explicit operation locale (defaults to the project locale from `snapshot`). */
  readonly locale?: Locale;
}
export function createCapabilityContext<TConfig = unknown>(input: CapabilityContextOptions): CapabilityContext<TConfig> {
  const { snapshot, ownerId, admission, operation } = input;
  const signal = operation?.signal ?? input.signal ?? new AbortController().signal;
  const owner = createConstructionContext<TConfig>(snapshot, ownerId, admission, signal);
  const resolvedLocale = input.locale ?? projectLocale(snapshot);
  const makeTranslator = (namespace?: string, locale?: Locale): Translator => {
    const targetLocale = locale ?? resolvedLocale;
    const index = getLocaleIndex(snapshot);
    return index ? index.translator(ownerId, targetLocale, namespace) : createFallbackTranslator(targetLocale, namespace);
  };
  const t = makeTranslator();
  return Object.freeze({
    ...owner,
    ...(input.input === undefined ? {} : { config: operationPluginConfig(snapshot, ownerId, input.input) as Readonly<TConfig> }),
    t,
    useTranslator: makeTranslator,
    use<T>(token: Token<T>): T {
      return operation?.resources?.has(token) ? operation.resources.use(token) : owner.use(token);
    },
    has(token: Token<unknown>): boolean {
      return operation?.resources?.has(token) === true || owner.has?.(token) === true;
    },
    project<T>(feature: FeatureId): T {
      if (!snapshot.projections.has(feature)) {
        throw new Error(`Missing Feature projection ${feature}`);
      }
      return snapshot.projections.get(feature) as T;
    },
  });
}
