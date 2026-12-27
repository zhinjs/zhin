/**
 * Convention directory → Feature package inference for `package.json#zhin.features`.
 *
 * This is the single source of truth for which Feature package discovers each convention
 * directory (docs/authoring/conventions.md). The Runtime project graph, `zhin plugin check`,
 * `zhin add` / `zhin new` and the repository dependency-policy scripts all read it from here.
 *
 * The module is dependency-free apart from `node:fs` / `node:path` and uses only erasable
 * TypeScript, so repository `.mjs` scripts can import the source file directly.
 */
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** The Feature provider a convention directory needs: a package, plus a `zhin.providers` name for a named one. */
export interface ConventionFeature {
  readonly package: string;
  readonly feature?: string;
  /**
   * The provider ships with an optional install tier (`@zhin.js/agent`): the inferred reference is
   * optional, so a project without that package loads the Plugin and skips the directory.
   */
  readonly optional?: true;
}

/** Convention directories whose provider is a named one (`zhin.providers.<feature>` of the package). */
export const CONVENTION_FEATURES: Readonly<Record<string, ConventionFeature>> = Object.freeze({
  schedules: Object.freeze({ package: '@zhin.js/core', feature: 'schedule' }),
  'prompt-sections': Object.freeze({ package: '@zhin.js/agent', feature: 'prompt-section', optional: true }),
  mcps: Object.freeze({ package: '@zhin.js/agent', feature: 'mcp', optional: true }),
  agents: Object.freeze({ package: '@zhin.js/agent', feature: 'agent', optional: true }),
  pages: Object.freeze({ package: '@zhin.js/console', feature: 'page', optional: true }),
});

/** `pages/nav` and `pages/footer` are Console layout slots, loaded by another provider than pages. */
const PAGE_LAYOUT_DIRECTORIES: ReadonlySet<string> = new Set(['nav', 'footer']);
const PAGE_LAYOUT_FEATURE: ConventionFeature = Object.freeze({ package: '@zhin.js/console', feature: 'layout', optional: true });

/**
 * Package that ships the Feature provider of each convention directory (the dependency a Plugin
 * declares). Directories missing from {@link CONVENTION_FEATURES} use the package's own provider.
 *
 * Only directories with a real provider belong here: an entry makes the package a required Feature.
 * `hooks/` has none yet (`defineHook()` modules are not loaded), so it must not infer anything.
 */
export const CONVENTION_FEATURE_PACKAGES: Readonly<Record<string, string>> = Object.freeze({
  commands: '@zhin.js/command',
  components: '@zhin.js/component',
  middlewares: '@zhin.js/middleware',
  handlers: '@zhin.js/handler',
  schedules: '@zhin.js/core',
  tools: '@zhin.js/tool',
  'prompt-sections': '@zhin.js/agent',
  mcps: '@zhin.js/agent',
  adapters: '@zhin.js/adapter',
  skills: '@zhin.js/skill',
  agents: '@zhin.js/agent',
  pages: '@zhin.js/console',
});

/** A Feature reference implied by a convention directory rather than written in `zhin.features`. */
export interface InferredFeatureReference {
  readonly package: string;
  /** `zhin.providers` name when the directory's provider is a named one. */
  readonly feature?: string;
  /** Set for directories whose provider ships with an optional install tier (see {@link ConventionFeature.optional}). */
  readonly optional?: true;
  /** The convention directory (relative to the package root) that implied the reference. */
  readonly directory: string;
}

/** The parts of a `zhin` manifest that decide inference; accepts raw or parsed manifests. */
export interface ConventionFeatureManifest {
  readonly type?: unknown;
  readonly runtime?: unknown;
  readonly features?: unknown;
  /** Set by the Runtime parser when the raw manifest omitted `features`. */
  readonly featuresOmitted?: unknown;
}

/** True when `zhin.features` is absent (raw manifest) or recorded as omitted (parsed manifest). */
export function featuresOmitted(manifest: ConventionFeatureManifest): boolean {
  return manifest.features === undefined || manifest.featuresOmitted === true;
}

/**
 * Feature references implied by the convention directories present at `packageRoot`.
 *
 * - Only `type: "plugin"` manifests that omit `zhin.features` infer. A written list, even `[]`,
 *   is authoritative: such a Plugin loads exactly as it did before inference existed.
 * - Isolated Plugins never infer (they cannot mount Host Features; their code runs outside it).
 * - Inferred references carry no `api` range, so the installed Feature version is accepted, and
 *   they are required: an unresolvable one fails like a missing declared Feature. The exception is
 *   a directory whose provider ships with `@zhin.js/agent` (`agents/`, `mcps/`, `prompt-sections/`):
 *   its reference is optional, so a project without the Agent tier skips that directory. `pages/` is
 *   optional too: a Plugin works without its Console pages.
 */
export function inferConventionFeatureReferences(
  packageRoot: string,
  manifest: ConventionFeatureManifest | undefined,
): readonly InferredFeatureReference[] {
  if (!manifest || manifest.type !== 'plugin' || manifest.runtime === 'isolated' || !featuresOmitted(manifest)) {
    return [];
  }
  const inferred: InferredFeatureReference[] = [];
  for (const directory of Object.keys(CONVENTION_FEATURE_PACKAGES)) {
    for (const feature of conventionDirectoryFeatures(packageRoot, directory)) {
      inferred.push(Object.freeze({ ...feature, directory }));
    }
  }
  return Object.freeze(inferred);
}

/**
 * The Feature provider references the convention directory at `packageRoot` needs; none when it does
 * not exist. Only `pages/` can need two: pages, and the `nav` / `footer` layout slots.
 */
export function conventionDirectoryFeatures(packageRoot: string, directory: string): readonly ConventionFeature[] {
  const path = join(packageRoot, directory);
  if (!isDirectory(path)) return [];
  if (directory !== 'pages') return [conventionFeature(directory)];
  const names = readdirSync(path, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  return [
    ...(names.some((name) => !PAGE_LAYOUT_DIRECTORIES.has(name)) ? [conventionFeature(directory)] : []),
    ...(names.some((name) => PAGE_LAYOUT_DIRECTORIES.has(name)) ? [PAGE_LAYOUT_FEATURE] : []),
  ];
}

/** The Feature provider reference a convention directory implies. */
export function conventionFeature(directory: string): ConventionFeature {
  const named = CONVENTION_FEATURES[directory];
  if (named) return named;
  const featurePackage = CONVENTION_FEATURE_PACKAGES[directory];
  if (!featurePackage) throw new TypeError(`Unknown convention directory: ${directory}`);
  return Object.freeze({ package: featurePackage });
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}
