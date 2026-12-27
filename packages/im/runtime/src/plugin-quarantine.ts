import { isDeepStrictEqual } from 'node:util';
import { pluginFailureOf, rootPluginId, type PluginFailureStage, type RuntimeConfigDocument } from '@zhin.js/kernel';
import { readApplicationPluginDeclaration } from './application-plugin-declaration.js';
import type { ZhinPluginManifest } from './manifest.js';
import type { ResolvedPackage } from './package-resolver.js';
import { isPathInside } from './source-path.js';

/** Root config list of instances that must run even when their package does not say so. */
export const REQUIRED_PLUGINS_KEY = 'required_plugins';

/** A Plugin instance left out of the running generation because it failed (ADR 0072). */
export interface QuarantinedPlugin {
  readonly instanceKey: string;
  readonly packageName: string;
  readonly stage: PluginFailureStage;
  /** Message of the last failure. */
  readonly error: string;
  /** Epoch ms of the last failure. */
  readonly at: number;
}

/** Passing this to a RootRuntime turns quarantine on; without it one failing Plugin fails the start. */
export interface PluginQuarantineOptions {
  /** A Plugin was left out of this start; `error` is its original error. */
  onQuarantined?(plugin: QuarantinedPlugin, error: unknown): void;
  /** The quarantined Plugins changed: added, failed again, or running again. */
  onChange?(plugins: readonly QuarantinedPlugin[]): void;
}

interface Declaration {
  readonly reference: unknown;
  readonly config: unknown;
}

interface Entry {
  plugin: QuarantinedPlugin;
  readonly package: ResolvedPackage;
  /** Declarations known to fail: anything else is tried again. */
  readonly failed: Declaration[];
}

/**
 * Which Plugin instances the Runtime leaves out. An instance stays out for as long as its own
 * declaration (package reference and configuration block) is one that failed, so changing another
 * Plugin is never refused because of it; editing its declaration or its source tries it again.
 */
export class PluginQuarantine {
  readonly #entries = new Map<string, Entry>();
  /** Instances the current transaction tries again because their source changed. */
  readonly #retrying = new Set<string>();

  constructor(private readonly options: PluginQuarantineOptions) {}

  get plugins(): readonly QuarantinedPlugin[] {
    return Object.freeze([...this.#entries.values()].map((entry) => entry.plugin));
  }

  /** Instances to leave out of a graph built from `document`, with their packages. */
  excluded(document: RuntimeConfigDocument): ReadonlyMap<string, ResolvedPackage> {
    return new Map([...this.#entries]
      .filter(([key, entry]) => !this.#retrying.has(key) && isFailedDeclaration(entry, document, key))
      .map(([key, entry]) => [key, entry.package]));
  }

  /**
   * Takes the Plugin that caused `error` out of the next attempt to start `document`. False when
   * the start must fail: the error names no single Plugin (a Host installer, a failed cleanup, the
   * Root itself), the Plugin is required, or its package cannot be read to find out.
   */
  async add(
    error: unknown,
    document: RuntimeConfigDocument,
    resolvePackage: (reference: string) => Promise<ResolvedPackage>,
  ): Promise<boolean> {
    const failure = pluginFailureOf(error);
    if (!failure || failure.owner === rootPluginId()) return false;
    const instanceKey = String(failure.owner).split('/')[1]!;
    if (this.#entries.has(instanceKey)) return false;
    const instance = readApplicationPluginDeclaration(document).instances.find((item) => item.instanceKey === instanceKey);
    if (!instance?.enabled || requiredByConfig(document, instanceKey)) return false;
    let pkg: ResolvedPackage;
    try { pkg = await resolvePackage(instance.package); } catch { return false; }
    if ((pkg.packageJson.zhin as ZhinPluginManifest).required) return false;
    const plugin = describe(instanceKey, pkg.name, failure.stage, error);
    this.#entries.set(instanceKey, { plugin, package: pkg, failed: [declarationOf(document, instanceKey)] });
    this.options.onQuarantined?.(plugin, error);
    this.#changed();
    return true;
  }

  /**
   * Tries the quarantined Plugins owning `sources` again in this transaction; returns their sources.
   * Not when another instance runs the same package (`mountedRoots`): the code works, so the failure
   * lies in this instance's configuration, and failing again would refuse the edit to the other one.
   */
  retry(sources: readonly string[], mountedRoots: ReadonlySet<string> = new Set()): readonly string[] {
    this.#retrying.clear();
    return sources.filter((source) => {
      const owners = [...this.#entries].filter(([, entry]) => !mountedRoots.has(entry.package.root) && isPathInside(entry.package.root, source));
      for (const [key] of owners) this.#retrying.add(key);
      return owners.length > 0;
    });
  }

  /** The transaction committed `document`: what is mounted or no longer enabled is not quarantined. */
  committed(document: RuntimeConfigDocument): void {
    const excluded = this.excluded(document);
    this.#retrying.clear();
    const lifted = [...this.#entries.keys()].filter((key) => !excluded.has(key));
    for (const key of lifted) this.#entries.delete(key);
    if (lifted.length > 0) this.#changed();
  }

  /** The transaction failed. With `saved`, that declaration is on disk and must not block later ones. */
  rejected(error: unknown, saved?: RuntimeConfigDocument): void {
    this.#retrying.clear();
    const failure = pluginFailureOf(error);
    const key = failure && String(failure.owner).split('/')[1];
    const entry = key === undefined ? undefined : this.#entries.get(key);
    if (!failure || key === undefined || !entry) return;
    if (saved && !isFailedDeclaration(entry, saved, key)) entry.failed.push(declarationOf(saved, key));
    entry.plugin = describe(key, entry.plugin.packageName, failure.stage, error);
    this.#changed();
  }

  #changed(): void {
    this.options.onChange?.(this.plugins);
  }
}

function describe(instanceKey: string, packageName: string, stage: PluginFailureStage, error: unknown): QuarantinedPlugin {
  return Object.freeze({
    instanceKey, packageName, stage,
    error: error instanceof Error ? error.message : String(error),
    at: Date.now(),
  });
}

function declarationOf(document: RuntimeConfigDocument, instanceKey: string): Declaration {
  const plugins = document.plugins as Readonly<Record<string, unknown>> | undefined;
  return structuredClone({ reference: plugins?.[instanceKey], config: document[instanceKey] });
}

function isFailedDeclaration(entry: Entry, document: RuntimeConfigDocument, instanceKey: string): boolean {
  const disabled = document.disable_plugins;
  if (Array.isArray(disabled) && disabled.includes(instanceKey)) return false;
  const declaration = declarationOf(document, instanceKey);
  return entry.failed.some((failed) => isDeepStrictEqual(failed, declaration));
}

function requiredByConfig(document: RuntimeConfigDocument, instanceKey: string): boolean {
  const required = document[REQUIRED_PLUGINS_KEY];
  // An unreadable list may well name this Plugin; the start that reports it must not go on without it.
  return required !== undefined && (!Array.isArray(required) || required.includes(instanceKey));
}
