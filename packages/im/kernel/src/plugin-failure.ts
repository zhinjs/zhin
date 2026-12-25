import type { PluginId } from './identity.js';

/** What the runtime was doing for the Plugin when it failed. */
export type PluginFailureStage = 'resolve' | 'config' | 'load' | 'setup' | 'capability';

/** The Plugin instance an error belongs to. */
export interface PluginFailure {
  readonly owner: PluginId;
  readonly stage: PluginFailureStage;
  readonly packageName?: string;
}

interface Attribution {
  /** The owner named last: the one the current throw belongs to. */
  latest: PluginFailure;
  readonly byOwner: Map<PluginId, PluginFailure>;
}

const failures = new WeakMap<object, Attribution>();

/**
 * Records which Plugin instance `error` belongs to and returns the error to throw. The error keeps
 * its identity, class and message, so callers that test for them are unaffected; a thrown primitive
 * is wrapped in an `Error`. For the same owner the first (most specific) stage wins. For another
 * owner the latest wins: a cached module evaluation error is thrown again, as the same object, for
 * every Plugin that imports the module, possibly while the first one is still being handled.
 */
export function attributePluginFailure(error: unknown, failure: PluginFailure): unknown {
  const target = typeof error === 'object' && error !== null ? error : new Error(String(error), { cause: error });
  const known = failures.get(target);
  const own = known?.byOwner.get(failure.owner);
  const packageName = own?.packageName ?? failure.packageName;
  const latest: PluginFailure = Object.freeze({
    owner: failure.owner, stage: own?.stage ?? failure.stage, ...(packageName ? { packageName } : {}),
  });
  const attribution = known ?? { latest, byOwner: new Map() };
  attribution.latest = latest;
  attribution.byOwner.set(failure.owner, latest);
  failures.set(target, attribution);
  return target;
}

/** The Plugin instance this very error belongs to; see {@link findPluginFailure} for wrapped errors. */
export function pluginFailureOf(error: unknown): PluginFailure | undefined {
  return typeof error === 'object' && error !== null ? failures.get(error)?.latest : undefined;
}

/** Like {@link pluginFailureOf}, looking through `AggregateError.errors` and `cause` as well. */
export function findPluginFailure(error: unknown, depth = 0): PluginFailure | undefined {
  const own = pluginFailureOf(error);
  if (own || depth >= 8 || typeof error !== 'object' || error === null) return own;
  if (error instanceof AggregateError) {
    for (const nested of error.errors) {
      const found = findPluginFailure(nested, depth + 1);
      if (found) return found;
    }
  }
  return 'cause' in error ? findPluginFailure(error.cause, depth + 1) : undefined;
}
