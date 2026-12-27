import type { ChildPluginReference, PackageReference } from './manifest.js';

/**
 * Package whose `zhin.features` define the Stable Feature composition
 * (adapter / command / component / middleware / handler).
 *
 * Root inherits these when it depends on `@zhin.js/core` directly, or on the
 * `zhin.js` facade (which depends on `@zhin.js/core`).
 */
export const PLATFORM_FEATURE_CARRIER = '@zhin.js/core';

/**
 * Install facade that may declare default child plugins and re-exports core
 * authoring surfaces.
 */
export const PLATFORM_FEATURE_FACADE = 'zhin.js';

/**
 * Default Agent platform features inherited when `@zhin.js/agent` is present.
 */
export const AGENT_PLATFORM_FEATURES: readonly PackageReference[] = Object.freeze([
  Object.freeze({ package: '@zhin.js/tool', api: '^1.0.0' }),
  Object.freeze({ package: '@zhin.js/skill', api: '^1.0.0' }),
  Object.freeze({ package: '@zhin.js/agent', feature: 'agent', api: '^1.0.0' }),
  Object.freeze({ package: '@zhin.js/agent', feature: 'mcp', api: '^1.0.0' }),
  Object.freeze({ package: '@zhin.js/agent', feature: 'prompt-section', api: '^1.0.0' }),
]);

/**
 * Feature packages merged into `@zhin.js/console`. Projects scaffolded before that name them in
 * `zhin.features`, and their `^` ranges still move to a Runtime whose own plugins use the successor.
 */
export const MERGED_FEATURE_REFERENCES: ReadonlyMap<string, Readonly<{ package: string; feature: string }>> = new Map<string, Readonly<{ package: string; feature: string }>>([
  ['@zhin.js/page', Object.freeze({ package: '@zhin.js/console', feature: 'page' })],
  ['@zhin.js/layout', Object.freeze({ package: '@zhin.js/console', feature: 'layout' })],
]);

/**
 * Merge user-declared features with inherited platform features.
 * User references for the same package win (pin / override).
 */
export function mergeFeatureReferences(
  declared: readonly PackageReference[],
  inherited: readonly PackageReference[],
): readonly PackageReference[] {
  const key = (item: PackageReference) => item.feature === undefined ? item.package : `${item.package}#${item.feature}`;
  const seen = new Set(declared.map(key));
  const extras = inherited.filter((item) => !seen.has(key(item)));
  if (extras.length === 0) return declared;
  return Object.freeze([...declared, ...extras]);
}

/**
 * Merge user-declared child plugins with facade defaults.
 * User references for the same instanceKey win (pin / override).
 */
export function mergeChildPluginReferences(
  declared: readonly ChildPluginReference[],
  inherited: readonly ChildPluginReference[],
): readonly ChildPluginReference[] {
  const seen = new Set(declared.map((item) => item.instanceKey));
  const extras = inherited.filter((item) => !seen.has(item.instanceKey));
  if (extras.length === 0) return declared;
  return Object.freeze([...declared, ...extras]);
}

export function declaredPackageDependency(
  dependencies: Readonly<Record<string, string>> | undefined,
  optionalDependencies: Readonly<Record<string, string>> | undefined,
  name: string,
): string | undefined {
  return dependencies?.[name] ?? optionalDependencies?.[name];
}
