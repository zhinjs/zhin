import { resolve } from 'node:path';
import type { PackageReference, ZhinFeatureProviderEntry } from './manifest.js';
import type { ResolvedPackage } from './package-resolver.js';

/**
 * One Feature provider of a package: its own `zhin.entry` (a `type: "feature"` package, referenced
 * as `{ package }`) or a named entry of `zhin.providers` (referenced as `{ package, feature }`). A
 * package may ship several named providers, so the runtime keys Feature providers by
 * {@link featureProviderKey}, never by the package root alone.
 */
export interface FeatureProviderSource {
  /** `zhin.providers` name, absent for the package's own entry. */
  readonly feature?: string;
  /** Package-relative module that default-exports the provider. */
  readonly entry: string;
  readonly featureApi?: string;
}

/** Stable identity of one Feature provider: the package root, plus `#<feature>` for a named one. */
export function featureProviderKey(packageRoot: string, feature?: string): string {
  const root = resolve(packageRoot);
  return feature === undefined ? root : `${root}#${feature}`;
}

/** The package root of a {@link featureProviderKey}. */
export function featureProviderPackageRoot(key: string): string {
  const hash = key.lastIndexOf('#');
  return hash < 0 ? key : key.slice(0, hash);
}

/** `@zhin.js/core` or `@zhin.js/core#schedule`, for messages. */
export function featureReferenceLabel(reference: Pick<PackageReference, 'package' | 'feature'>): string {
  return reference.feature === undefined ? reference.package : `${reference.package}#${reference.feature}`;
}

/**
 * The provider a reference names in `pkg`, or a message saying why there is none. A bare reference
 * needs a `type: "feature"` package with an entry; `{ feature }` needs that name in `zhin.providers`
 * (a Plugin package may ship named providers too).
 */
export function selectFeatureProvider(
  pkg: ResolvedPackage,
  reference: Pick<PackageReference, 'feature'>,
): FeatureProviderSource | string {
  const manifest = pkg.packageJson.zhin;
  if (reference.feature === undefined) {
    if (manifest.type !== 'feature') return `${pkg.name} must be a Zhin feature package`;
    if (manifest.entry === undefined) {
      const names = Object.keys(manifest.providers ?? {}).join(', ');
      return `${pkg.name} has no default Feature provider; reference one of its providers (${names}) with "feature"`;
    }
    return Object.freeze({ entry: manifest.entry, ...(manifest.featureApi !== undefined ? { featureApi: manifest.featureApi } : {}) });
  }
  const named: ZhinFeatureProviderEntry | undefined = manifest.providers?.[reference.feature];
  if (!named) return `${pkg.name} has no Feature provider "${reference.feature}" (zhin.providers)`;
  const featureApi = named.featureApi ?? (manifest.type === 'feature' ? manifest.featureApi : undefined);
  return Object.freeze({
    feature: reference.feature,
    entry: named.entry,
    ...(featureApi !== undefined ? { featureApi } : {}),
  });
}
