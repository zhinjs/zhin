import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, stat, unlink, access } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify, isDeepStrictEqual } from 'node:util';
import { loadScaffoldWizard } from '../scaffold-wizard-loader.js';
import {
  ConfigFileDocument, createConfigDocument, HOST_CONFIG_KEYS, JsonConfigDocument, NodePackageResolver,
  PackageResolutionError, ProjectGraphService, primaryConfigToken, parsePluginConfigSchema, envStoreToken,
  runtimeEnvironmentToken, readApplicationPluginDeclaration, inferConventionFeatureReferences,
  readPluginLifecycleState, resolvePluginLifecycleFile,
  type ConfigFileFormat, type ConfigFileSourceSnapshot, type EnvStore, type PreparedConfigFileSource,
  type RuntimeEnvironment, type ResolvedPackage,
} from '@zhin.js/runtime/config';
import {
  featureId, pluginVerificationToken, rootPluginId, readPluginConfigurationMap,
  type ConfigDocumentSnapshot, type ConfigPatch, type PreparedConfigDocument,
  type SnapshotReader, type PluginNodeSnapshot, type RuntimeSnapshot, type RuntimeConfigDocument,
  type Locale,
} from '@zhin.js/kernel';
import type {
  PluginDependencyCheck, PluginInspectOptions, PluginInstallPlan, PluginManagementPort, PluginManagementState,
  PluginUninstallPlan, PluginUpdatePlan, PluginVerificationResult, PluginVerificationPlan,
} from '@zhin.js/http';
import { ConsoleConfigurationStore } from '../config/configuration.js';
import { explainConfigFields } from './config-explanation.js';
import type { ConsoleConfigExplanation, GatewayPluginConfigurationNeed } from '@zhin.js/console';
import type { PluginManagementActivity } from './activity.js';
import { packageManagerEnv, resolveCommand } from '../onboarding/package-manager.js';
import { dependenciesInPlace, parseIgnoredBuilds } from '../onboarding/ignored-builds.js';
import { packageNotFoundFailure } from '../onboarding/package-not-found.js';
import { officialPluginCandidates, undeclaredPluginMessage } from './plugin-candidates.js';
import { hotToggleBlocker, type HotToggleBlocker } from './hot-toggle.js';
import { installSavesExact, isRegistryPackageRequest, projectPinsExactZhinVersions } from './exact-pins.js';
import { findConfigFile } from '../project/config-file.js';
import { declaredDependencyNames } from '../packages/declared.js';
import { readVendorManifest, vendoredInstallSource } from '../packages/private-vendor.js';
import { PluginNotInstalledError, uninstallPresence } from './not-installed.js';

const execute = promisify(execFile);
/** The one Feature package users install by name: it turns AI on ({@link PluginManagementWorkflow.install}). */
const AGENT_PACKAGE = '@zhin.js/agent';
type HotTogglePackageJson = Readonly<Record<string, unknown>> & { readonly zhin?: unknown };

// Narrow local view of the `@zhin.js/adapter` index projection: the gateway must not import IM layers (ADR 0054 §0).
const adapterFeatureId = featureId('zhin.adapter');
interface AdapterIndexView {
  describe(): readonly {
    readonly owner: string;
    readonly connected: boolean;
    readonly admitted: boolean;
    readonly transportState: string;
  }[];
}
function isAdapterIndex(value: unknown): value is AdapterIndexView {
  return !!value && typeof value === 'object'
    && (value as { readonly $projection?: unknown }).$projection === 'zhin.adapter-index/1';
}
type Project = { name?: string; dependencies?: Record<string, string>; optionalDependencies?: Record<string, string>; devDependencies?: Record<string, string>; zhin?: { plugins?: { package: string; instanceKey: string }[] } };

export interface PluginManagementOptions {
  readonly activity?: PluginManagementActivity;
  readonly snapshots?: SnapshotReader;
  /** Plugins the running generation left out because they failed (ADR 0072). */
  readonly quarantined?: () => readonly Readonly<{ instanceKey: string; error: string }>[];
  readonly requestRestart?: () => void | Promise<void>;
  /** Real package-manager boundary; tests use independent on-disk packages. */
  readonly installDependencies?: (args: readonly string[], projectRoot: string) => Promise<void>;
  /**
   * Default package-manager boundary only: pnpm exited with `ERR_PNPM_IGNORED_BUILDS` but the
   * dependencies are in place. Without this callback that exit still fails the operation.
   */
  readonly onIgnoredBuilds?: (packages: readonly string[]) => void;
  readonly lifecycleFile?: string;
}
export interface PluginInstallOptions {
  readonly enable?: boolean;
  readonly saveDev?: boolean;
  readonly source?: string;
}

export interface PluginDeclareOptions {
  /** Default: derived from the package name. */
  readonly instanceKey?: string;
  /** Root config revision the caller read (CAS). */
  readonly expectedRevision?: string;
}

/** A declaration refused before anything was written (invalid request or configuration). */
export class PluginDeclarationError extends Error {
  readonly errors: readonly { readonly path: string; readonly message: string }[];
  readonly missingEnv: readonly string[];
  constructor(message: string, errors: readonly { path: string; message: string }[] = [], missingEnv: readonly string[] = []) {
    super(message);
    this.name = 'PluginDeclarationError';
    this.errors = Object.freeze(errors.map(error => Object.freeze({ ...error })));
    this.missingEnv = Object.freeze([...missingEnv]);
  }
}

/** Why an enable / disable request was refused before anything was written. */
export type PluginEnablementErrorCode = 'invalid-request' | 'reserved' | 'root' | 'not-declared' | 'not-installed' | 'invalid-config';

/** An enable / disable refused before anything was written (invalid target or configuration). */
export class PluginEnablementError extends Error {
  readonly code: PluginEnablementErrorCode;
  readonly errors: readonly { readonly path: string; readonly message: string }[];
  readonly missingEnv: readonly string[];
  constructor(code: PluginEnablementErrorCode, message: string, errors: readonly { path: string; message: string }[] = [], missingEnv: readonly string[] = []) {
    super(message);
    this.name = 'PluginEnablementError';
    this.code = code;
    this.errors = Object.freeze(errors.map(error => Object.freeze({ ...error })));
    this.missingEnv = Object.freeze([...missingEnv]);
  }
}

/** What `setEnabled` would write to `disable_plugins`; changes nothing. */
export interface PluginEnablementPlan {
  readonly packageName: string;
  readonly instanceKey: string;
  /** The requested state. */
  readonly enabled: boolean;
  /** False when the instance already is in the requested state: nothing would be written. */
  readonly changed: boolean;
  /** `disable_plugins` after the change. */
  readonly disabled: readonly string[];
  readonly projectRevision: string;
  readonly configurationRevision: string;
  /** A running instance must restart to reflect the (current or requested) state. */
  readonly restartRequired: boolean;
}

/** Keys that never name a plugin instance (Host sections and the declaration protocol). */
const RESERVED_INSTANCE_KEYS: ReadonlySet<string> = new Set([...HOST_CONFIG_KEYS, 'configVersion', 'plugins', 'disable_plugins', 'plugin', 'root']);

/** `statusReason` of an `unknown` state read without any running-instance view (CLI offline, gateway). */
export const NO_RUNNING_INSTANCE = '没有连上运行中的实例：只检查了本地文件，无法判断插件是否已在当前 generation 发布、是否需要重启';
/** `statusReason` of an `unknown` state read inside an instance that has not committed a generation yet. */
export const INSTANCE_NOT_REPORTED = '实例尚未上报 generation（仍在启动或正在切换代），稍后重新查询';

/**
 * Whether a change just made needs a (re)start to reach the instance. Without a running-instance
 * view (`unknown`) a declared, enabled instance is assumed to need one, as before #1250 第 39 批.
 */
function restartAfterChange(state: PluginManagementState): boolean {
  return state.status === 'unknown' ? state.declared && !state.disabled : state.restartRequired;
}

const RESOLVER_CACHE_TTL_MS = 5_000;

interface FileFingerprint {
  readonly dev: bigint;
  readonly mtimeNs: bigint;
  readonly ctimeNs: bigint;
  readonly size: bigint;
  readonly ino: bigint;
}

async function statFileFingerprint(file: string): Promise<FileFingerprint | undefined> {
  try {
    const info = await stat(file, { bigint: true });
    return { dev: info.dev, mtimeNs: info.mtimeNs, ctimeNs: info.ctimeNs, size: info.size, ino: info.ino };
  } catch (error) {
    if (notFound(error)) return undefined;
    throw error;
  }
}

function sameFingerprint(left: FileFingerprint | undefined, right: FileFingerprint | undefined): boolean {
  if (!left || !right) return false;
  return left.dev === right.dev
    && left.mtimeNs === right.mtimeNs
    && left.ctimeNs === right.ctimeNs
    && left.size === right.size
    && left.ino === right.ino;
}

function sameNullableFingerprint(left: FileFingerprint | undefined, right: FileFingerprint | undefined): boolean {
  if (!left && !right) return true;
  return sameFingerprint(left, right);
}

async function packageStatsMatch(packageStats: ReadonlyMap<string, FileFingerprint>): Promise<boolean> {
  const checks = await Promise.all([...packageStats.entries()].map(async ([pkgRoot, recorded]) => {
    const current = await statFileFingerprint(join(pkgRoot, 'package.json'));
    return sameFingerprint(recorded, current);
  }));
  return checks.every(Boolean);
}

function wrapPreparedConfigDocument(
  prepared: PreparedConfigDocument,
  invalidate: () => void,
): PreparedConfigDocument {
  return {
    get document() { return prepared.document; },
    get pluginOrder() { return prepared.pluginOrder; },
    async commit() {
      invalidate();
      try {
        return await prepared.commit();
      } finally {
        invalidate();
      }
    },
    async rollback() {
      invalidate();
      try {
        await prepared.rollback();
      } finally {
        invalidate();
      }
    },
  };
}

class CachedConfigFileDocument extends ConfigFileDocument {
  readonly format: ConfigFileFormat;
  readonly #inner: ConfigFileDocument;
  readonly #readCached: () => Promise<ConfigFileSourceSnapshot>;
  readonly #invalidate: () => void;

  constructor(
    inner: ConfigFileDocument,
    readCached: () => Promise<ConfigFileSourceSnapshot>,
    invalidate: () => void,
  ) {
    super(inner.file);
    this.#inner = inner;
    this.format = inner.format;
    this.#readCached = readCached;
    this.#invalidate = invalidate;
  }

  override async read(): Promise<ConfigDocumentSnapshot> {
    return this.#readCached();
  }

  override async readSource(): Promise<ConfigFileSourceSnapshot> {
    return this.#readCached();
  }

  override async prepare(
    current: ConfigDocumentSnapshot,
    patches: readonly ConfigPatch[],
  ): Promise<PreparedConfigDocument> {
    this.#invalidate();
    const prepared = await this.#inner.prepare(current, patches);
    return wrapPreparedConfigDocument(prepared, this.#invalidate);
  }

  override async prepareReplacement(
    expectedRevision: string,
    source: string,
  ): Promise<PreparedConfigDocument> {
    this.#invalidate();
    const prepared = await this.#inner.prepareReplacement(expectedRevision, source);
    return wrapPreparedConfigDocument(prepared, this.#invalidate);
  }

  protected override parseSource(): RuntimeConfigDocument {
    throw new Error('CachedConfigFileDocument delegates via readSource/prepare');
  }

  protected override patchSource(): PreparedConfigFileSource {
    throw new Error('CachedConfigFileDocument delegates via readSource/prepare');
  }
}

interface PluginInstallResult {
  readonly plan: PluginInstallPlan;
  readonly restartRequired: boolean;
  readonly state: PluginManagementState;
  readonly needsConfiguration?: GatewayPluginConfigurationNeed;
}

function featureNotPlugin(packageName: string): string {
  return `${packageName} is a Feature package, not a Plugin`;
}

/** One installation authority for CLI and Console. No generation or package parser of its own. */
export class PluginManagementWorkflow implements PluginManagementPort {
  readonly #root: string;
  readonly #options: PluginManagementOptions;
  readonly #verificationIncarnation = randomUUID();
  #configCacheEpoch = 0;
  #cachedConfigPath?: string;
  #configPathInFlight?: Promise<string | undefined>;
  #cachedConfigDoc?: { readonly path: string; readonly wrapped: ConfigFileDocument };
  #configReadCache?: { readonly path: string; readonly fingerprint: FileFingerprint; readonly snapshot: ConfigFileSourceSnapshot };
  #configReadInFlight?: { readonly path: string; readonly fingerprint: FileFingerprint; readonly promise: Promise<ConfigFileSourceSnapshot> };
  #projectCacheEpoch = 0;
  #projectCache?: {
    readonly fingerprint: FileFingerprint;
    readonly value: { readonly document: JsonConfigDocument; readonly source: ConfigDocumentSnapshot; readonly project: Project };
  };
  #projectInFlight?: {
    readonly fingerprint: FileFingerprint;
    readonly promise: Promise<{ readonly document: JsonConfigDocument; readonly source: ConfigDocumentSnapshot; readonly project: Project }>;
  };
  #resolverCacheEpoch = 0;
  #resolverCache?: {
    readonly fingerprint: FileFingerprint | undefined;
    readonly expiresAt: number;
    readonly resolver: NodePackageResolver;
    readonly packageStats: Map<string, FileFingerprint>;
  };
  #resolverInFlight?: {
    readonly fingerprint: FileFingerprint | undefined;
    readonly promise: Promise<NodePackageResolver>;
  };
  #dependencyCheckCacheEpoch = 0;
  #dependencyCheckCache?: {
    readonly projectRevision: string;
    readonly resolver: NodePackageResolver;
    readonly result: { readonly ok: true } | { readonly ok: false; readonly error: unknown };
  };
  #dependencyCheckInFlight?: {
    readonly projectRevision: string;
    readonly resolver: NodePackageResolver;
    readonly promise: Promise<{ readonly ok: true } | { readonly ok: false; readonly error: unknown }>;
  };
  #declarationsBySnapshot = new WeakMap<RuntimeSnapshot, {
    readonly resolver: NodePackageResolver;
    readonly promise: Promise<ReadonlyMap<string, Readonly<Record<string, unknown>>>>;
  }>();

  constructor(projectRoot: string, options: PluginManagementOptions = {}) {
    this.#root = resolve(projectRoot);
    this.#options = options;
  }

  #invalidateDependencyCheckCache(): void {
    this.#dependencyCheckCacheEpoch += 1;
    this.#dependencyCheckCache = undefined;
    this.#dependencyCheckInFlight = undefined;
  }

  #invalidateConfigCache(): void {
    this.#configCacheEpoch += 1;
    this.#cachedConfigPath = undefined;
    this.#configPathInFlight = undefined;
    this.#cachedConfigDoc = undefined;
    this.#configReadCache = undefined;
    this.#configReadInFlight = undefined;
    this.#invalidateDependencyCheckCache();
  }

  #invalidateProjectCache(): void {
    this.#projectCacheEpoch += 1;
    this.#projectCache = undefined;
    this.#projectInFlight = undefined;
    this.#invalidateDependencyCheckCache();
  }

  #invalidateResolverCache(): void {
    this.#resolverCacheEpoch += 1;
    this.#resolverCache = undefined;
    this.#resolverInFlight = undefined;
    this.#declarationsBySnapshot = new WeakMap();
    this.#invalidateDependencyCheckCache();
  }

  #invalidateAllCaches(): void {
    this.#invalidateConfigCache();
    this.#invalidateProjectCache();
    this.#invalidateResolverCache();
  }

  /** Clears all cached config, project, package resolver, and snapshot declaration state. */
  invalidateCaches(): void {
    this.#invalidateAllCaches();
  }

  async #project() {
    const file = join(this.#root, 'package.json');
    const fingerprint = await statFileFingerprint(file);
    const cached = this.#projectCache;
    if (fingerprint && cached && sameFingerprint(cached.fingerprint, fingerprint)) {
      return cached.value;
    }
    const inFlight = this.#projectInFlight;
    if (fingerprint && inFlight && sameFingerprint(inFlight.fingerprint, fingerprint)) {
      return inFlight.promise;
    }
    const epoch = this.#projectCacheEpoch;
    const promise = (async () => {
      const document = new JsonConfigDocument(file);
      const source = await document.read();
      const value = { document, source, project: source.document as Project };
      const after = await statFileFingerprint(file);
      if (fingerprint && this.#projectCacheEpoch === epoch && after && sameFingerprint(fingerprint, after)) {
        this.#projectCache = { fingerprint: after, value };
      }
      return value;
    })().finally(() => {
      if (this.#projectInFlight?.promise === promise) {
        this.#projectInFlight = undefined;
      }
    });
    if (fingerprint) {
      this.#projectInFlight = { fingerprint, promise };
    }
    return promise;
  }

  async #resolveConfigPath(): Promise<string | undefined> {
    const cachedPath = this.#cachedConfigPath;
    if (cachedPath) {
      const exists = await statFileFingerprint(cachedPath);
      if (exists) return cachedPath;
      if (this.#cachedConfigPath === cachedPath) {
        this.#invalidateConfigCache();
      }
    }
    if (this.#configPathInFlight) return this.#configPathInFlight;
    const epoch = this.#configCacheEpoch;
    const promise = Promise.resolve().then(() => {
      const file = findConfigFile(this.#root);
      const resolved = file ? join(this.#root, file) : undefined;
      if (this.#configCacheEpoch === epoch) {
        this.#cachedConfigPath = resolved;
      }
      return resolved;
    }).finally(() => {
      if (this.#configPathInFlight === promise) {
        this.#configPathInFlight = undefined;
      }
    });
    this.#configPathInFlight = promise;
    return promise;
  }

  async #readCachedConfig(configPath: string, inner: ConfigFileDocument): Promise<ConfigFileSourceSnapshot> {
    const fingerprint = await statFileFingerprint(configPath);
    if (!fingerprint) {
      this.#invalidateConfigCache();
      return inner.readSource();
    }
    const cached = this.#configReadCache;
    if (cached && cached.path === configPath && sameFingerprint(cached.fingerprint, fingerprint)) {
      return cached.snapshot;
    }
    const inFlight = this.#configReadInFlight;
    if (inFlight && inFlight.path === configPath && sameFingerprint(inFlight.fingerprint, fingerprint)) {
      return inFlight.promise;
    }
    const epoch = this.#configCacheEpoch;
    const promise = (async () => {
      const snapshot = await inner.readSource();
      // Re-stat after reading so a racing write during readSource cannot poison the cache.
      const after = await statFileFingerprint(configPath);
      if (this.#configCacheEpoch === epoch && after && sameFingerprint(fingerprint, after)) {
        this.#configReadCache = { path: configPath, fingerprint: after, snapshot };
      }
      return snapshot;
    })().finally(() => {
      if (this.#configReadInFlight?.promise === promise) {
        this.#configReadInFlight = undefined;
      }
    });
    this.#configReadInFlight = { path: configPath, fingerprint, promise };
    return promise;
  }

  #cachedConfigDocument(configPath: string): ConfigFileDocument {
    if (this.#cachedConfigDoc?.path === configPath) return this.#cachedConfigDoc.wrapped;
    const inner = createConfigDocument(configPath);
    const wrapped = new CachedConfigFileDocument(
      inner,
      () => this.#readCachedConfig(configPath, inner),
      () => this.#invalidateConfigCache(),
    );
    this.#cachedConfigDoc = { path: configPath, wrapped };
    return wrapped;
  }

  async #configuration(snapshot?: RuntimeSnapshot) {
    const configPath = await this.#resolveConfigPath();
    if (!configPath) return undefined;
    const document = this.#cachedConfigDocument(configPath);
    return { document, store: this.#configurationStore(document, snapshot) };
  }

  async #getResolver(): Promise<NodePackageResolver> {
    const rootPackageFile = join(this.#root, 'package.json');
    const fingerprint = await statFileFingerprint(rootPackageFile);
    const cached = this.#resolverCache;
    if (
      cached
      && sameNullableFingerprint(cached.fingerprint, fingerprint)
      && Date.now() < cached.expiresAt
    ) {
      if (await packageStatsMatch(cached.packageStats)) {
        return cached.resolver;
      }
      if (this.#resolverCache === cached) {
        this.#invalidateResolverCache();
      }
    }
    const inFlight = this.#resolverInFlight;
    if (inFlight && sameNullableFingerprint(inFlight.fingerprint, fingerprint)) {
      return inFlight.promise;
    }
    const epoch = this.#resolverCacheEpoch;
    const promise = (async () => {
      const resolver = await NodePackageResolver.create(this.#root);
      const packageStats = new Map<string, FileFingerprint>();
      await Promise.all(resolver.workspacePackages().map(async (wp) => {
        const wpFingerprint = await statFileFingerprint(join(wp.root, 'package.json'));
        if (wpFingerprint) packageStats.set(wp.root, wpFingerprint);
      }));
      const afterRootFingerprint = await statFileFingerprint(rootPackageFile);
      if (this.#resolverCacheEpoch === epoch && sameNullableFingerprint(fingerprint, afterRootFingerprint)) {
        this.#resolverCache = {
          fingerprint,
          expiresAt: Date.now() + RESOLVER_CACHE_TTL_MS,
          resolver,
          packageStats,
        };
      }
      return resolver;
    })().finally(() => {
      if (this.#resolverInFlight?.promise === promise) {
        this.#resolverInFlight = undefined;
      }
    });
    this.#resolverInFlight = { fingerprint, promise };
    return promise;
  }

  async #resolveInstalledPackage(
    packageName: string,
    resolver: NodePackageResolver,
  ): Promise<{ pkg: ResolvedPackage; resolver: NodePackageResolver }> {
    const root = await resolver.root(this.#root);
    let pkg = await resolver.resolve(packageName, root);
    const current = await statFileFingerprint(join(pkg.root, 'package.json'));
    const cache = this.#resolverCache;
    if (cache && cache.resolver === resolver) {
      const recorded = cache.packageStats.get(pkg.root);
      if (recorded && !sameNullableFingerprint(recorded, current)) {
        this.#invalidateResolverCache();
        const freshResolver = await this.#getResolver();
        const freshRoot = await freshResolver.root(this.#root);
        pkg = await freshResolver.resolve(packageName, freshRoot);
        const freshStat = await statFileFingerprint(join(pkg.root, 'package.json'));
        if (this.#resolverCache?.resolver === freshResolver && freshStat) {
          this.#resolverCache.packageStats.set(pkg.root, freshStat);
        }
        return { pkg, resolver: freshResolver };
      }
      if (!recorded && current) {
        cache.packageStats.set(pkg.root, current);
      }
    }
    return { pkg, resolver };
  }

  async #loadInstalledDirectory(directory: string, resolver: NodePackageResolver): Promise<ResolvedPackage> {
    let installedPackage = await resolver.loadPackage(directory);
    const current = await statFileFingerprint(join(installedPackage.root, 'package.json'));
    const cache = this.#resolverCache;
    if (cache && cache.resolver === resolver) {
      const recorded = cache.packageStats.get(installedPackage.root);
      if (recorded && !sameNullableFingerprint(recorded, current)) {
        this.#invalidateResolverCache();
        const freshResolver = await this.#getResolver();
        installedPackage = await freshResolver.loadPackage(directory);
        const freshStat = await statFileFingerprint(join(installedPackage.root, 'package.json'));
        if (this.#resolverCache?.resolver === freshResolver && freshStat) {
          this.#resolverCache.packageStats.set(installedPackage.root, freshStat);
        }
        return installedPackage;
      }
      if (!recorded && current) {
        cache.packageStats.set(installedPackage.root, current);
      }
    }
    return installedPackage;
  }

  #configurationStore(document: ConfigFileDocument, snapshot?: RuntimeSnapshot) {
    // inspect already holds this lease. Other callers continue to resolve a fresh
    // generation per operation, without maintaining a parallel runtime view.
    const acquire = () => snapshot ? { value: snapshot, release() {} } : this.#options.snapshots?.acquire();
    return new ConsoleConfigurationStore({ projectRoot: this.#root, document,
      packageResolver: () => this.#getResolver(),
      environmentName: () => {
        const lease = acquire();
        try { return (lease?.value.resources.get(rootPluginId())?.get(runtimeEnvironmentToken.id) as RuntimeEnvironment | undefined)?.name ?? (process.env.NODE_ENV === 'production' ? 'production' : 'development'); }
        finally { lease?.release(); }
      },
      environmentForPlugin: instanceKey => {
        const lease = acquire();
        try {
          const node = [...(lease?.value.tree.values() ?? [])].find(item => item.parent === rootPluginId() && item.instanceKey === instanceKey);
          return node ? lease?.value.resources.get(node.id)?.get(envStoreToken.id) as EnvStore | undefined : undefined;
        } finally { lease?.release(); }
      },
      configDeclarations: async () => {
        const lease = acquire();
        try {
          const currentSnapshot = lease?.value;
          if (!currentSnapshot) return new Map();
          const nodes = [...currentSnapshot.tree.values()].filter(node => node.configSchema && node.packageVersion);
          if (!nodes.length) return new Map();
          const resolver = await this.#getResolver();
          const cached = this.#declarationsBySnapshot.get(currentSnapshot);
          if (cached && cached.resolver === resolver) return await cached.promise;
          const promise = (async (): Promise<ReadonlyMap<string, Readonly<Record<string, unknown>>>> => {
            const current = await Promise.all(nodes.map(async node => {
              const installed = await resolver.loadPackage(node.packageRoot);
              const nodeStat = await statFileFingerprint(join(node.packageRoot, 'package.json'));
              if (this.#resolverCache?.resolver === resolver && nodeStat) {
                this.#resolverCache.packageStats.set(node.packageRoot, nodeStat);
              }
              return installed.name === node.packageName && installed.packageJson.version === node.packageVersion && node.configSchema
                ? [[node.packageRoot, node.configSchema] as const] : [];
            }));
            return new Map(current.flat());
          })();
          if (this.#resolverCache?.resolver === resolver) {
            this.#declarationsBySnapshot.set(currentSnapshot, { resolver, promise });
          }
          try {
            return await promise;
          } catch (error) {
            if (this.#declarationsBySnapshot.get(currentSnapshot)?.promise === promise) {
              this.#declarationsBySnapshot.delete(currentSnapshot);
            }
            throw error;
          }
        }
        finally { lease?.release(); }
      },
    });
  }

  async #declaredEntries() {
    const configuration = await this.#configuration();
    const config = configuration ? (await configuration.document.read()).document : {};
    const declaration = readApplicationPluginDeclaration(config);
    if ((await this.#project()).project.zhin?.plugins?.length) throw new Error('Legacy package.json zhin.plugins detected; run zhin migrate instances');
    return declaration.instances;
  }

  async #resolveTarget(request: string, declaredEntries?: readonly { package: string; instanceKey: string }[]) {
    const entries = declaredEntries ?? await this.#declaredEntries();
    if (request.startsWith('root/')) request = request.slice(5);
    const direct = entries.find(entry => entry.instanceKey === request);
    if (direct) return { packageName: direct.package, instanceKey: direct.instanceKey };
    const matches = entries.filter(entry => entry.package === request);
    if (matches.length > 1) throw new Error('此包存在多个插件实例，请使用精确 instanceKey');
    if (matches.length === 1) return { packageName: matches[0]!.package, instanceKey: matches[0]!.instanceKey };
    const spec = npmSpec(request);
    const { packageToInstanceKey } = await loadScaffoldWizard();
    return { packageName: spec.name, instanceKey: packageToInstanceKey(spec.name) };
  }

  /** `feature`: a Feature package (`@zhin.js/agent`, `@zhin.js/tool`), a valid dependency that is never declared as a plugin. */
  async #installed(packageName: string): Promise<{ installed: boolean; plugin: boolean; feature?: true; version: string | null; error: string | undefined; pkg?: ResolvedPackage }> {
    let pkg: ResolvedPackage | undefined;
    let resolutionError: unknown;
    let resolver: NodePackageResolver | undefined;
    try {
      resolver = await this.#getResolver();
      ({ pkg, resolver } = await this.#resolveInstalledPackage(packageName, resolver));
    } catch (error) { resolutionError = error; }
    if (pkg) {
      try {
        if (pkg.packageJson.zhin.type !== 'plugin') return { installed: true, plugin: false, feature: true, version: pkg.packageJson.version ?? null, error: undefined, pkg };
        // An entry-less Plugin has no entry file; its manifest alone makes it a Plugin.
        if (pkg.packageJson.zhin.entry !== undefined) await access(join(pkg.root, pkg.packageJson.zhin.entry));
        return { installed: true, plugin: true, version: pkg.packageJson.version ?? null, error: undefined, pkg };
      } catch (error) { return { installed: true, plugin: false, version: pkg.packageJson.version ?? null, error: errorMessage(error), pkg }; }
    }
    // Undeclared npm packages/ordinary dependencies still need installation evidence.
    // Never guess a local/workspace directory: those are owned solely by the Runtime resolver.
    if (packageName.startsWith('./')) return { installed: false, plugin: false, version: null, error: errorMessage(resolutionError) };
    const directory = join(this.#root, 'node_modules', ...packageName.split('/'));
    let raw: { name?: string; version?: string; zhin?: unknown };
    try { raw = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8')) as typeof raw; }
    catch (error) { if (notFound(error)) return { installed: false, plugin: false, version: null, error: undefined }; throw error; }
    if (raw.name !== packageName) throw new Error(`Installed package name does not match ${packageName}`);
    const version = typeof raw.version === 'string' ? raw.version : null;
    if (!raw.zhin) return { installed: true, plugin: false, version, error: undefined };
    try {
      const activeResolver = resolver ?? await this.#getResolver();
      const installedPackage = await this.#loadInstalledDirectory(directory, activeResolver);
      if (installedPackage.packageJson.zhin.type !== 'plugin') return { installed: true, plugin: false, feature: true, version, error: undefined };
      const entry = installedPackage.packageJson.zhin.entry;
      if (entry !== undefined) await access(join(installedPackage.root, entry));
      const declarationMissing = resolutionError instanceof PackageResolutionError && resolutionError.message.includes('does not declare');
      return { installed: true, plugin: true, version, error: declarationMissing ? errorMessage(resolutionError) : undefined, pkg: installedPackage };
    } catch (error) { return { installed: true, plugin: false, version, error: errorMessage(error) }; }
  }

  async #checkDependencies(
    candidate?: { packageName: string; instanceKey: string },
    capturedDocument?: RuntimeConfigDocument,
    cacheProjectRevision?: string,
  ) {
    const resolver = await this.#getResolver();
    const runInspect = async (): Promise<void> => {
      const root = await resolver.root(this.#root);
      if (root.packageJson.zhin.type !== 'plugin') throw new Error('Project root is not a Plugin');
      const configuration = capturedDocument ? undefined : await this.#configuration();
      const document = capturedDocument ?? (configuration ? (await configuration.document.read()).document : {});
      readApplicationPluginDeclaration(document);
      const next = candidate ? { ...document, plugins: {...document.plugins as Record<string, unknown>, [candidate.instanceKey]: candidate.packageName} } : document;
      readApplicationPluginDeclaration(next);
      await new ProjectGraphService(resolver).inspect(this.#root, next);
    };

    if (candidate || !cacheProjectRevision) {
      await runInspect();
      return;
    }

    const cached = this.#dependencyCheckCache;
    if (cached && cached.projectRevision === cacheProjectRevision && cached.resolver === resolver) {
      if (!cached.result.ok) throw cached.result.error;
      return;
    }
    const inFlight = this.#dependencyCheckInFlight;
    if (inFlight && inFlight.projectRevision === cacheProjectRevision && inFlight.resolver === resolver) {
      const outcome = await inFlight.promise;
      if (!outcome.ok) throw outcome.error;
      return;
    }

    const epoch = this.#dependencyCheckCacheEpoch;
    const promise = (async (): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: unknown }> => {
      try {
        await runInspect();
        return { ok: true };
      } catch (error) {
        return { ok: false, error };
      }
    })().then((result) => {
      if (this.#dependencyCheckCacheEpoch === epoch) {
        this.#dependencyCheckCache = { projectRevision: cacheProjectRevision, resolver, result };
      }
      return result;
    }).finally(() => {
      if (this.#dependencyCheckInFlight?.promise === promise) {
        this.#dependencyCheckInFlight = undefined;
      }
    });
    this.#dependencyCheckInFlight = { projectRevision: cacheProjectRevision, resolver, promise };
    const outcome = await promise;
    if (!outcome.ok) throw outcome.error;
  }

  async #revisions() {
    const { source } = await this.#project();
    const config = await this.#configuration();
    const revision = config ? (await config.document.read()).revision : null;
    return { revision, projectRevision: createHash('sha256').update(JSON.stringify([source.revision, revision])).digest('hex') };
  }

  async inspect(request: string, options: PluginInspectOptions = {}): Promise<PluginManagementState> {
    const lease = this.#options.snapshots?.acquire();
    try { return await this.#inspect(request, lease?.value, options); }
    finally { lease?.release(); }
  }

  /**
   * The project-wide dependency graph check `inspect` runs for every declared, enabled plugin.
   * Callers inspecting many plugins (Console attention) run it once here and pass
   * `{ dependencies: 'skip' }` to `inspect`.
   */
  async checkDependencies(): Promise<PluginDependencyCheck> {
    const configuration = await this.#configuration();
    const document = configuration ? (await configuration.document.read()).document : {};
    const { projectRevision } = await this.#revisions();
    try {
      await this.#checkDependencies(undefined, document, projectRevision);
      return Object.freeze({ status: 'passed' as const });
    } catch (error) {
      return Object.freeze({ status: 'failed' as const, error: errorMessage(error) });
    }
  }

  async #inspect(request: string, snapshot: RuntimeSnapshot | undefined, options: PluginInspectOptions = {}): Promise<PluginManagementState> {
    const { configuration, source, document, declaration, projectRevision } = await this.#configurationObservation(snapshot);
    const entries = declaration.instances;
    const target = await this.#resolveTarget(request, entries);
    const installed = await this.#installed(target.packageName);
    const declared = entries.some(entry => entry.package === target.packageName && entry.instanceKey === target.instanceKey);
    const config = readPluginConfigurationMap(document);
    const revision = source.revision;
    const issues: string[] = installed.error ? [installed.error] : [];
    if (declared && installed.feature) issues.push(featureNotPlugin(target.packageName));
    if (declared && !installed.installed) issues.push('Declared plugin package is not installed');
    const quarantined = declared ? this.#options.quarantined?.().find(plugin => plugin.instanceKey === target.instanceKey) : undefined;
    if (quarantined) issues.push(`Failed to start, the bot runs without it: ${quarantined.error}`);
    let dependencies: PluginManagementState['dependencies'] = 'unchecked';
    let validation: PluginManagementState['validation'] = null;
    const legacy = await readPluginLifecycleState(this.#options.lifecycleFile ?? resolvePluginLifecycleFile(this.#root));
    if (legacy.disabled.length) throw new Error('Legacy plugin lifecycle state detected; run zhin migrate instances');
    const disabled = declaration.disabled.includes(target.instanceKey);
    if (installed.plugin && declared && !disabled) {
      if (options.dependencies !== 'skip') {
        try { await this.#checkDependencies(undefined, document, projectRevision); dependencies = 'passed'; }
        catch (error) { dependencies = 'failed'; issues.push(errorMessage(error)); }
      }
      validation = await configuration.store.validatePluginConfig(target.instanceKey, config[target.instanceKey] ?? {}, document);
    }

    let node: PluginNodeSnapshot | undefined;
    let generation: number | null = null;
    let published = false;
    let readiness: PluginManagementState['readiness'] = 'unknown';
    let verification: PluginManagementState['verification'] = 'not-configured';
    {
      generation = snapshot?.generation ?? null;
      node = snapshot && [...snapshot.tree.values()].find(item => item.parent === rootPluginId() && item.instanceKey === target.instanceKey && item.packageName === (installed.pkg?.name ?? target.packageName));
      if (node && snapshot) {
        const owner = node.id;
        const primary = snapshot.resources.get(rootPluginId())?.get(primaryConfigToken.id) as import('@zhin.js/runtime/config').PrimaryConfig | undefined;
        const applied = primary ? readPluginConfigurationMap(primary.document) : undefined;
        const candidate = node.configSchema ? parsePluginConfigSchema(node.configSchema, config[target.instanceKey]).value : config[target.instanceKey] ?? {};
        published = Boolean(installed.version && node.packageVersion === installed.version && applied && isDeepStrictEqual(applied[target.instanceKey] ?? {}, candidate));
        if (published) {
          const hasAdapters = [...snapshot.capabilities.values()].some(slot => slot.owner === owner && String(slot.feature) === 'zhin.adapter');
          if (!hasAdapters) readiness = 'ready';
          else {
            const adapters = snapshot.projections.get(adapterFeatureId);
            if (isAdapterIndex(adapters)) {
              const endpoints = adapters.describe().filter(endpoint => endpoint.owner === owner);
              if (endpoints.length) readiness = endpoints.every(endpoint => endpoint.connected && endpoint.admitted)
                ? 'ready' : endpoints.some(endpoint => endpoint.transportState === 'closed' || endpoint.transportState === 'stopped')
                  ? 'degraded' : endpoints.some(endpoint => endpoint.transportState === 'unknown') ? 'unknown' : 'pending';
            }
          }
        }
        if (snapshot.resources.get(node.id)?.has(pluginVerificationToken.id)) verification = 'available';
      }
    }
    // Publication compares this file's default-completed semantics with the
    // generation authority; it does not attest an applied raw-file revision.
    const missingConfig = declared && (validation?.valid === false || Boolean(validation?.missingEnv.length));
    // #1250 第 39 批：没有运行中实例的 snapshot 时，无法判断是否已发布、是否需要重启：
    // 一个声明且启用的实例报 `unknown` 并说明原因，而不是一律 `pending-restart`。
    const unobserved = !snapshot && declared && !disabled && !issues.length && !missingConfig;
    const restartRequired = !unobserved && declared && (disabled ? Boolean(node) : !published || dependencies !== 'passed');
    const status: PluginManagementState['status'] = issues.length ? 'degraded'
      : missingConfig ? 'missing-config'
      : published && !disabled ? 'enabled'
      : unobserved ? 'unknown'
      : restartRequired ? 'pending-restart'
      : declared ? 'declared' : installed.installed ? 'installed' : 'not-installed';
    await this.#assertConfigurationObservation(projectRevision, snapshot);
    return Object.freeze({ ...target, revision, projectRevision, installed: installed.installed, plugin: installed.plugin, version: installed.version, declared, status,
      ...(status === 'unknown' ? { statusReason: this.#options.snapshots ? INSTANCE_NOT_REPORTED : NO_RUNNING_INSTANCE } : {}),
      dependencies, validation, generation, published, readiness, restartRequired, disabled, issues: Object.freeze(issues), verification });
  }

  async #configurationObservation(snapshot?: RuntimeSnapshot) {
    const project = await this.#project();
    const configuration = await this.#configuration(snapshot);
    if (!configuration) throw new Error('Missing configVersion: 2 configuration; run zhin setup');
    const source = await configuration.document.read();
    const document = source.document;
    const declaration = readApplicationPluginDeclaration(document);
    if (project.project.zhin?.plugins?.length) throw new Error('Legacy package.json zhin.plugins detected; run zhin migrate instances');
    const projectRevision = createHash('sha256').update(JSON.stringify([project.source.revision, source.revision])).digest('hex');
    return { project, configuration, source, document, declaration, projectRevision };
  }
  async #assertConfigurationObservation(projectRevision: string, snapshot?: RuntimeSnapshot): Promise<void> {
    if ((await this.#revisions()).projectRevision !== projectRevision) throw new Error('配置或项目版本在读取期间变化，请重新读取应用证据');
    const current = this.#options.snapshots?.acquire();
    try {
      if (current?.value !== snapshot) throw new Error('运行代在读取期间变化，请重新读取应用证据');
    } finally { current?.release(); }
  }

  /** Full-scope, metadata-only projection over the same file and generation observation as inspect. */
  async explainConfiguration(instanceKey: string, expectedRevision: string): Promise<ConsoleConfigExplanation> {
    if (typeof instanceKey !== 'string' || instanceKey.length > 128 || !/^[a-z0-9][a-z0-9-]*$/u.test(instanceKey)
      || typeof expectedRevision !== 'string' || !/^[a-f0-9]{64}$/u.test(expectedRevision)) throw new Error('请提供精确实例键及已读取的文件版本');
    const lease = this.#options.snapshots?.acquire();
    try {
      const snapshot = lease?.value;
      const { source, document, declaration, projectRevision } = await this.#configurationObservation(snapshot);
      if (source.revision !== expectedRevision) throw new Error('配置文件版本已变化，请刷新后重新读取解释');
      const base = { instanceKey, revision: source.revision, projectRevision, generation: snapshot?.generation ?? null };
      const unsupported = (reason: NonNullable<ConsoleConfigExplanation['reason']>): ConsoleConfigExplanation => ({ ...base, projection: 'unsupported', reason, fields: [] });
      const entry = declaration.instances.find(item => item.instanceKey === instanceKey);
      const node = snapshot && [...snapshot.tree.values()].find(item => item.parent === snapshot.root && item.instanceKey === instanceKey);
      let result: ConsoleConfigExplanation;
      if (!entry || !node || declaration.disabled.includes(instanceKey)) result = unsupported('instance-unavailable');
      else {
        const installed = await this.#installed(entry.package);
        const primary = snapshot?.resources.get(snapshot.root)?.get(primaryConfigToken.id) as import('@zhin.js/runtime/config').PrimaryConfig | undefined;
        if (!installed.plugin || !installed.pkg || installed.pkg.root !== node.packageRoot || installed.pkg.name !== node.packageName
          || !installed.version || installed.version !== node.packageVersion) result = unsupported('schema-drift');
        else if (!node.configSchema) result = unsupported('schema-unavailable');
        else if (primary?.compositionMode !== 'document') result = unsupported('custom-resolver');
        else result = { ...base, ...explainConfigFields(node.configSchema, readPluginConfigurationMap(document)[instanceKey],
          snapshot?.config.get(node.id), readPluginConfigurationMap(primary.document)[instanceKey]) };
      }
      await this.#assertConfigurationObservation(projectRevision, snapshot);
      return Object.freeze(result);
    } catch { throw new Error('配置解释未确认，请重新读取文件版本与当前运行状态；原配置未改动。'); }
    finally { lease?.release(); }
  }

  async planInstall(request: string, options: Pick<PluginInstallOptions, 'enable'> = {}): Promise<PluginInstallPlan> {
    const spec = npmSpec(request);
    const state = await this.inspect(spec.name);
    if (state.declared && state.packageName !== spec.name) throw new Error(`Instance ${state.instanceKey} already references ${state.packageName}; install by the package name or edit its declaration explicitly`);
    const config = await this.#configuration();
    const document = config ? await config.store.readDocument() : {};
    const enable = options.enable !== false;
    const raw = config ? (await config.document.read()).document : {};
    const v2 = readApplicationPluginDeclaration(raw).version === 2;
    if (v2 && enable) readApplicationPluginDeclaration({...raw, plugins: {...raw.plugins as Record<string, unknown>, [state.instanceKey]: spec.name}});
    return Object.freeze({ packageName: spec.name, instanceKey: state.instanceKey, projectRevision: state.projectRevision, configurationRevision: state.revision, alreadyInstalled: state.installed, alreadyDeclared: state.declared, restartRequired: enable ? !state.declared || restartAfterChange(state) : state.declared && restartAfterChange(state), changes: Object.freeze({ packageManifest: v2 || !enable || state.declared ? 'unchanged' : 'add-plugin', config: !enable ? 'unchanged' : !config ? 'schema-required' : Object.hasOwn(document, state.instanceKey) ? 'unchanged' : 'create-entry' }), warnings: Object.freeze([...state.issues, ...(enable && !config ? ['Root YAML/JSON 配置文件缺失，请先运行 zhin setup'] : []), '安装/声明不表示业务验证通过；配置就绪后显式 apply 和 verify']) });
  }

  async #assertRevision(expectedRevision?: string, expectedProjectRevision?: string) {
    const current = await this.#revisions();
    if (expectedRevision !== undefined && current.revision !== expectedRevision || expectedProjectRevision !== undefined && current.projectRevision !== expectedProjectRevision) throw new Error('项目或配置已被其他会话修改，请刷新后重试');
    return current;
  }

  async #mutate<T>(operation: (completed: string[]) => Promise<T>, request?: string): Promise<T> {
    return this.#options.activity
      ? this.#options.activity.run(() => this.#mutateLocked(operation, request))
      : this.#mutateLocked(operation, request);
  }

  async #mutateLocked<T>(operation: (completed: string[]) => Promise<T>, request?: string): Promise<T> {
    const directory = join(this.#root, '.zhin');
    await mkdir(directory, { recursive: true });
    const file = join(directory, 'plugin-management.lock');
    let handle;
    try { handle = await open(file, 'wx', 0o600); }
    catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
      let detail = '另一进程正在管理插件';
      try {
        const previous = JSON.parse(await readFile(file, 'utf8')) as { pid: number };
        try { process.kill(previous.pid, 0); }
        catch (probe) { if (probe instanceof Error && 'code' in probe && probe.code === 'ESRCH') detail = `上一次插件管理进程 ${previous.pid} 已退出；确认没有安装进程后删除 ${file} 再重试`; }
      } catch { /* An incomplete lock is not safe to steal from its writer. */ }
      throw new Error(detail, { cause: error });
    }
    const nonce = randomUUID();
    const completed: string[] = [];
    try {
      await handle.writeFile(JSON.stringify({ pid: process.pid, nonce }));
      return await operation(completed);
    } catch (error) {
      this.#invalidateAllCaches();
      const state = request ? await this.inspect(request).catch(() => undefined) : undefined;
      throw new PluginManagementOperationError(error, completed, state);
    } finally {
      await handle.close();
      const current = await readFile(file, 'utf8').catch(() => '');
      if (current === JSON.stringify({ pid: process.pid, nonce })) await unlink(file);
    }
  }

  async #pnpm(args: string[]) {
    this.#invalidateAllCaches();
    try {
      const workspace = await access(join(this.#root, 'pnpm-workspace.yaml')).then(() => true, error => { if (notFound(error)) return false; throw error; });
      const invocation = [args[0]!, ...(workspace ? ['-w'] : []), ...args.slice(1)];
      if (this.#options.installDependencies) await this.#options.installDependencies(invocation, this.#root);
      else {
        // No shell: on Windows `pnpm.cmd` is resolved and run through `cmd.exe /d /s /c` with quoted arguments.
        const env = packageManagerEnv('pnpm', invocation, process.env);
        const resolved = resolveCommand('pnpm', invocation, { env });
        try {
          await execute(resolved.command, [...resolved.args], { cwd: this.#root, env, maxBuffer: 10 * 1024 * 1024, windowsHide: true,
            ...(resolved.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}) });
        } catch (error) {
          // pnpm 11: builds the project did not allow are skipped and pnpm exits 1 after a complete install (#1250).
          const report = this.#options.onIgnoredBuilds;
          const output = ['stdout', 'stderr'].map(key => (error && typeof error === 'object' ? Reflect.get(error, key) : undefined))
            .filter((value): value is string => typeof value === 'string').join('\n');
          const ignored = parseIgnoredBuilds(output);
          if (!report || !ignored || !await dependenciesInPlace(this.#root, invocation)) {
            // #1250: name a registry 404 of an add instead of the bare "Command failed: pnpm add …".
            throw ignored ? error : packageNotFoundFailure(invocation, output, error);
          }
          report(ignored);
        }
      }
    } finally {
      this.#invalidateAllCaches();
    }
  }

  async install(request: string, expectedRevision?: string, expectedProjectRevision?: string, options: PluginInstallOptions = {}) {
    if (options.saveDev && options.enable !== false) throw new Error('--save-dev cannot enable a Runtime plugin; use --no-enable or install as a production dependency');
    const spec = npmSpec(request);
    if (spec.name === AGENT_PACKAGE && options.enable !== false && (!options.source || isRegistryPackageRequest(options.source))) {
      return this.#mutate(completed => this.#installAgent(request, completed, expectedRevision, expectedProjectRevision), spec.name);
    }
    return this.#mutate(async completed => {
      const previous = await this.#assertRevision(expectedRevision, expectedProjectRevision);
      const plan = await this.planInstall(request, options);
      const existing = await this.#installed(spec.name);
      const { project: installedProject } = await this.#project();
      // An exact installed artifact can finish declaration/configuration after
      // a lost receipt without running the package manager again. Tags/ranges,
      // alternate sources and dependency-tier changes still need installation.
      // The declared range must already be the requested exact pin; otherwise
      // skipping would leave package.json at an older/looser range.
      if (options.source || options.saveDev || installedProject.dependencies?.[spec.name] !== spec.version
        || !spec.version || !existing.installed
        || existing.error || existing.version !== spec.version) {
        // A package delivered as a tarball in `vendor/` (`zhin vendor`) installs from it: the
        // customer's machine has no token for the private registry it came from.
        const source = options.source ?? vendoredInstallSource(await readVendorManifest(this.#root), spec.name, spec.version) ?? spec.spec;
        // #1250: follow the project's own style when its Zhin packages are pinned to exact versions.
        const exact = installSavesExact(source, installedProject);
        this.#invalidateAllCaches();
        await this.#pnpm(['add', ...(options.saveDev ? ['-D'] : []), ...(exact ? ['--save-exact'] : []), source]);
        this.#invalidateAllCaches();
      }
      completed.push('dependency-install');
      const installed = await this.#installed(spec.name);
      if (!installed.installed) throw new Error('Package manager completed but the installed package is unavailable');
      if (installed.error) throw new Error(installed.error);
      let needsConfiguration: GatewayPluginConfigurationNeed | undefined;
      if (options.enable !== false && installed.plugin) {
        if (options.saveDev) throw new Error('Runtime plugins must be production dependencies; use installation without --save-dev');
        if ((await this.#revisions()).revision !== previous.revision) throw new Error('Root config changed during installation');
        const target = { packageName: spec.name, instanceKey: plan.instanceKey };
        await this.#checkDependencies(target);
        const configuration = await this.#configuration();
        if (!configuration) throw new Error('Missing configVersion: 2 configuration; run zhin setup');
        const currentConfig = await configuration.document.read();
        readApplicationPluginDeclaration(currentConfig.document);
        if (previous.revision && currentConfig.revision !== previous.revision) throw new Error('Root config changed during installation');
        const entries = currentConfig.document.plugins as Record<string, unknown>;
        if (Object.hasOwn(entries, target.instanceKey) && entries[target.instanceKey] !== target.packageName) throw new Error(`Plugin instanceKey collision: ${target.instanceKey}`);
        if (!Object.hasOwn(entries, target.instanceKey)) {
          // An undeclared instance has no section yet (the declaration reader refuses one): the
          // instance would load `{}` (or its zero-secret local seed, e.g. Sandbox) completed by
          // the schema defaults. Required fields without defaults keep the plugin undeclared until
          // it is declared with its configuration.
          const candidate = { ...currentConfig.document, plugins: { ...entries, [target.instanceKey]: target.packageName } };
          const validation = await configuration.store.validatePluginConfig(target.instanceKey, await initialPluginInstallConfig(target.packageName), candidate);
          if (!validation.valid || validation.missingEnv.length) {
            needsConfiguration = Object.freeze({ name: target.packageName, instanceKey: target.instanceKey,
              missing: Object.freeze([...new Set(validation.errors.map(error => relativeConfigPath(error.path)))]),
              missingEnv: Object.freeze([...validation.missingEnv]) });
          }
        }
        if (needsConfiguration) completed.push('configuration-required');
        else {
          const patches: import('@zhin.js/kernel').ConfigPatch[] = [];
          if (!Object.hasOwn(entries, target.instanceKey)) patches.push({op: 'set', path: ['plugins', target.instanceKey], value: target.packageName});
          // Defaults stay owned by the package schema (completed at load), not pinned in the file.
          if (!Object.hasOwn(currentConfig.document, target.instanceKey)) patches.push({op: 'set', path: [target.instanceKey], value: await initialPluginInstallConfig(target.packageName)});
          if (patches.length) {
            this.#invalidateAllCaches();
            await (await configuration.document.prepare(currentConfig, patches)).commit();
            this.#invalidateAllCaches();
          }
          completed.push('application-declaration', 'minimum-config');
        }
      }

      this.#invalidateAllCaches();
      const state = await this.inspect(spec.name);
      const result: PluginInstallResult = { plan, restartRequired: restartAfterChange(state), state, ...(needsConfiguration ? { needsConfiguration } : {}) };
      return Object.freeze(result);
    }, spec.name);
  }

  /**
   * `@zhin.js/agent` is a Feature package, not a Plugin: enabling it means what `zhin setup --enable-ai`
   * does — the AI stack in `dependencies`, its Features in `package.json#zhin.features` and an `ai`
   * section. What the project already has is kept: declared dependencies, an existing `ai` section
   * (only `enabled: false` is lifted) and the database.
   */
  async #installAgent(request: string, completed: string[], expectedRevision?: string, expectedProjectRevision?: string): Promise<PluginInstallResult> {
    const previous = await this.#assertRevision(expectedRevision, expectedProjectRevision);
    const configuration = await this.#configuration();
    if (!configuration) throw new Error('Missing configVersion: 2 configuration; run zhin setup');
    const wizard = await loadScaffoldWizard();
    const { sessions, context, agent } = wizard.RECOMMENDED_AI_DEFAULTS;
    const ai = { enabled: true as const, sessions, context, agent: { ...agent, execAllowlist: [...agent.execAllowlist] } };
    const spec = npmSpec(request);
    const base = await this.planInstall(request, { enable: false });
    const declared = (await configuration.document.read()).document.ai;
    if (declared !== undefined && declared !== null && (typeof declared !== 'object' || Array.isArray(declared))) throw new Error('配置文件的 ai 段必须是对象，请先改正再安装');
    const plan: PluginInstallPlan = Object.freeze({ ...base, restartRequired: true, changes: Object.freeze({
      packageManifest: 'unchanged' as const,
      config: declared === undefined || declared === null ? 'create-entry' as const : 'unchanged' as const,
    }) });
    const { project } = await this.#project();
    const vendored = await readVendorManifest(this.#root);
    // #1250: follow the project's own style when its Zhin packages are pinned to exact versions.
    // pnpm ignores --save-exact for a range, so the range's own version is what gets pinned.
    const exact = projectPinsExactZhinVersions(project);
    const sources: string[] = [];
    const development: string[] = [];
    // Kept `ai` settings can need the MCP SDK too (as in `zhin setup --enable-ai`).
    const kept = (declared ?? {}) as { memoryMcp?: unknown; mcpServers?: unknown };
    const stack = { ...ai, memoryMcp: kept.memoryMcp === true, ...(Array.isArray(kept.mcpServers) ? { mcpServers: kept.mcpServers } : {}) };
    for (const [name, range] of Object.entries(wizard.collectWizardDependencies({ ai: stack }))) {
      const requested = name === spec.name ? spec.version : undefined;
      if (requested === undefined && project.dependencies?.[name] !== undefined && (await this.#installed(name)).installed) continue;
      const version = requested ?? (exact && name.startsWith('@zhin.js/') ? range.replace(/^[~^]/u, '') : range);
      sources.push(vendoredInstallSource(vendored, name, requested) ?? `${name}@${version}`);
      if (project.devDependencies?.[name] !== undefined) development.push(name);
    }
    if (sources.length) {
      const add = ['add', ...(development.length ? ['--save-prod'] : []), ...(exact ? ['--save-exact'] : []), ...sources];
      await this.#pnpm(add);
      // yarn and bun update a devDependency in place: remove it, then add it to `dependencies`.
      const { project: added } = await this.#project();
      const left = development.filter(name => added.dependencies?.[name] === undefined);
      if (left.length) {
        await this.#pnpm(['remove', ...left]);
        await this.#pnpm(add);
      }
    }
    completed.push('dependency-install');
    if (!(await this.#installed(spec.name)).installed) throw new Error('Package manager completed but the installed package is unavailable');
    if ((await this.#revisions()).revision !== previous.revision) throw new Error('Root config changed during installation');
    this.#invalidateAllCaches();
    await wizard.mergeFeaturesIntoPackageJson(this.#root, wizard.collectWizardFeatures({ ai }));
    this.#invalidateAllCaches();
    completed.push('feature-declaration');
    const current = await configuration.document.read();
    const section = current.document.ai;
    const patch: ConfigPatch | undefined = section === undefined || section === null
      ? { op: 'set', path: ['ai'], value: wizard.materializeAIConfig(ai) }
      : !wizard.isAiEnabledInConfig(current.document) ? { op: 'set', path: ['ai', 'enabled'], value: true } : undefined;
    if (patch) {
      await (await configuration.document.prepare(current, [patch])).commit();
      this.#invalidateAllCaches();
    }
    completed.push('minimum-config');
    const state = await this.inspect(spec.name);
    // Features and the `ai` section are read at start: the running instance has to restart.
    return Object.freeze({ plan, restartRequired: true, state });
  }

  /**
   * Validates a declaration without writing: the package must be an installed production plugin,
   * the instance key free, and `config` must satisfy the plugin schema (defaults applied).
   */
  async planDeclaration(request: string, config: unknown = {}, options: Pick<PluginDeclareOptions, 'instanceKey'> = {}) {
    const spec = npmSpec(request);
    if (spec.version !== undefined) throw new PluginDeclarationError('声明插件时不能指定版本');
    const instanceKey = options.instanceKey ?? (await loadScaffoldWizard()).packageToInstanceKey(spec.name);
    if (typeof instanceKey !== 'string' || instanceKey.length > 128 || !/^[a-z0-9][a-z0-9-]*$/u.test(instanceKey)) throw new PluginDeclarationError('instanceKey 只能包含小写字母、数字和连字符');
    if ((HOST_CONFIG_KEYS as readonly string[]).includes(instanceKey) || ['configVersion', 'plugins', 'disable_plugins', 'plugin', 'root'].includes(instanceKey)) throw new PluginDeclarationError(`instanceKey ${instanceKey} 是保留配置键`);
    if (!config || typeof config !== 'object' || Array.isArray(config)) throw new PluginDeclarationError('config 必须是对象');
    const configuration = await this.#configuration();
    if (!configuration) throw new PluginDeclarationError('Missing configVersion: 2 configuration; run zhin setup');
    const current = await configuration.document.read();
    const declaration = readApplicationPluginDeclaration(current.document);
    if (declaration.version !== 2) throw new PluginDeclarationError('Root configuration must use configVersion: 2');
    const entries = (current.document.plugins ?? {}) as Record<string, unknown>;
    if (Object.hasOwn(entries, instanceKey)) {
      throw new PluginDeclarationError(entries[instanceKey] === spec.name
        ? `插件实例 ${instanceKey} 已声明；修改其配置请使用 config:patch-project`
        : `Plugin instanceKey collision: ${instanceKey}`);
    }
    const { project } = await this.#project();
    if (project.zhin?.plugins?.length) throw new PluginDeclarationError('Legacy package.json zhin.plugins detected; run zhin migrate instances');
    if (!project.dependencies?.[spec.name] && !project.optionalDependencies?.[spec.name]) throw new PluginDeclarationError(`${spec.name} 不是项目的生产依赖，请先安装`);
    const installed = await this.#installed(spec.name);
    if (!installed.installed || !installed.plugin || installed.error) throw new PluginDeclarationError(installed.feature ? featureNotPlugin(spec.name) : installed.error ?? `${spec.name} 未安装或不是 Plugin 包`);
    const target = { packageName: spec.name, instanceKey };
    const candidate = { ...current.document, plugins: { ...entries, [instanceKey]: spec.name } };
    await this.#checkDependencies(target, candidate);
    const validation = await configuration.store.validatePluginConfig(instanceKey, config, candidate);
    if (!validation.valid || validation.missingEnv.length) {
      throw new PluginDeclarationError(`配置未通过插件 Schema 校验，未声明：${[
        ...validation.errors.map(error => `${error.path} ${error.message}`),
        ...validation.missingEnv.map(name => `缺少环境变量 ${name}`)].join('；')}`, validation.errors, validation.missingEnv);
    }
    return Object.freeze({ ...target, revision: current.revision, schemaAvailable: validation.schemaAvailable });
  }

  /** Declares `plugins.<instanceKey>` and writes its section in one atomic config write. */
  async declare(request: string, config: unknown = {}, options: PluginDeclareOptions = {}) {
    return this.#mutate(async completed => {
      const plan = await this.planDeclaration(request, config, options);
      if (options.expectedRevision !== undefined && plan.revision !== options.expectedRevision) throw new PluginDeclarationError('项目或配置已被其他会话修改，请刷新后重试');
      const configuration = await this.#configuration();
      if (!configuration) throw new PluginDeclarationError('Missing configVersion: 2 configuration; run zhin setup');
      const current = await configuration.document.read();
      if (current.revision !== plan.revision) throw new PluginDeclarationError('配置在校验期间变化，请刷新后重试');
      this.#invalidateAllCaches();
      await (await configuration.document.prepare(current, [
        { op: 'set', path: ['plugins', plan.instanceKey], value: plan.packageName },
        { op: 'set', path: [plan.instanceKey], value: structuredClone(config) },
      ])).commit();
      this.#invalidateAllCaches();
      completed.push('application-declaration', 'config');
      const state = await this.inspect(plan.instanceKey);
      return Object.freeze({ packageName: plan.packageName, instanceKey: plan.instanceKey, restartRequired: restartAfterChange(state), state });
    }, request);
  }

  /**
   * Validates enabling / disabling one declared instance (an instance key, or a package name
   * declared exactly once) without writing. Enabling needs an installed plugin package whose
   * dependencies and configuration pass; disabling also accepts a declared package that is no
   * longer installed, so a broken instance can be taken out of the next generation.
   */
  async planSetEnabled(request: string, enabled: boolean): Promise<PluginEnablementPlan> {
    if (typeof request !== 'string' || !request.trim() || request.length > 256) throw new PluginEnablementError('invalid-request', '请提供插件包名或 instanceKey');
    if (typeof enabled !== 'boolean') throw new PluginEnablementError('invalid-request', 'enabled 必须是布尔值');
    const key = request.trim().replace(/^root\//u, '');
    if (RESERVED_INSTANCE_KEYS.has(key)) throw new PluginEnablementError('reserved', `${key} 是保留配置键，不是插件实例`);
    const { project } = await this.#project();
    if (project.name !== undefined && key === project.name) throw new PluginEnablementError('root', '项目根插件始终加载，不能启用或停用');
    let target: { packageName: string; instanceKey: string };
    let declared: boolean;
    try {
      const entries = await this.#declaredEntries();
      target = await this.#resolveTarget(key, entries);
      declared = entries.some(entry => entry.package === target.packageName && entry.instanceKey === target.instanceKey);
    } catch (error) { throw new PluginEnablementError('invalid-request', errorMessage(error), [], []); }
    // The fallback target is derived from the request itself: never suggest installing it (#1250).
    if (!declared) throw new PluginEnablementError('not-declared', undeclaredPluginMessage(key, await officialPluginCandidates(key, this.#root)));
    const state = await this.inspect(target.instanceKey);
    if (enabled && (!state.installed || !state.plugin)) {
      throw new PluginEnablementError('not-installed', `${state.packageName} ${state.installed ? `不是可加载的 Plugin 包${state.issues[0] ? `：${state.issues[0]}` : ''}` : '未安装'}；先运行 zhin install ${state.packageName}`);
    }
    const configuration = await this.#configuration();
    if (!configuration) throw new Error('Missing configVersion: 2 configuration; run zhin setup');
    const current = await configuration.document.read();
    if (current.revision !== state.revision) throw new Error('配置在读取期间变化，请重试');
    const declaration = readApplicationPluginDeclaration(current.document);
    const wasDisabled = declaration.disabled.includes(state.instanceKey);
    const changed = enabled === wasDisabled;
    const disabled = enabled ? declaration.disabled.filter(item => item !== state.instanceKey)
      : wasDisabled ? declaration.disabled : [...declaration.disabled, state.instanceKey];
    if (enabled && changed) {
      const candidate = { ...current.document, disable_plugins: disabled };
      readApplicationPluginDeclaration(candidate);
      try { await this.#checkDependencies(undefined, candidate); }
      catch (error) { throw new PluginEnablementError('invalid-config', `依赖检查未通过，未启用：${errorMessage(error)}`); }
      const validation = await configuration.store.validatePluginConfig(state.instanceKey, readPluginConfigurationMap(candidate)[state.instanceKey] ?? {}, candidate);
      if (!validation.valid || validation.missingEnv.length) {
        throw new PluginEnablementError('invalid-config', `配置未通过插件 Schema 校验，未启用：${[
          ...validation.errors.map(error => `${error.path} ${error.message}`),
          ...validation.missingEnv.map(name => `缺少环境变量 ${name}`)].join('；')}`, validation.errors, validation.missingEnv);
      }
    }
    return Object.freeze({ packageName: state.packageName, instanceKey: state.instanceKey, enabled, changed,
      disabled: Object.freeze([...disabled]), projectRevision: state.projectRevision, configurationRevision: current.revision,
      restartRequired: changed || restartAfterChange(state) });
  }

  /** Writes `disable_plugins` in one atomic config write; already in the requested state → nothing written. */
  async setEnabled(request: string, enabled: boolean, expectedRevision?: string, expectedProjectRevision?: string) {
    return this.#mutate(async completed => {
      await this.#assertRevision(expectedRevision, expectedProjectRevision);
      const plan = await this.planSetEnabled(request, enabled);
      let revision = plan.configurationRevision;
      if (plan.changed) {
        const configuration = await this.#configuration();
        if (!configuration) throw new Error('Missing configVersion: 2 configuration; run zhin setup');
        const current = await configuration.document.read();
        if (current.revision !== plan.configurationRevision) throw new Error('配置在校验期间变化，请刷新后重试');
        this.#invalidateAllCaches();
        revision = (await (await configuration.document.prepare(current, [{ op: 'set', path: ['disable_plugins'], value: [...plan.disabled] }])).commit()).revision;
        this.#invalidateAllCaches();
        completed.push(enabled ? 'plugin-enable' : 'plugin-disable');
      }
      const state = await this.inspect(plan.instanceKey);
      // `revision`: the configuration revision after the write (what a running instance applies).
      return Object.freeze({ plan, changed: plan.changed, restartRequired: plan.changed || restartAfterChange(state), state, revision });
    }, request);
  }

  /**
   * Why enabling / disabling this declared instance in a running instance must restart it
   * (manifest `zhin.toggle: "restart"`, native addon, dependencies changed after `startedAt`);
   * `undefined` when it can be applied in place (zhinjs/zhin#1250). Writes nothing.
   */
  async hotToggleBlocker(instanceKey: string, startedAt?: number): Promise<HotToggleBlocker | undefined> {
    const entries = await this.#declaredEntries();
    const entry = entries.find(item => item.instanceKey === instanceKey);
    const pkg = entry ? (await this.#installed(entry.package).catch(() => undefined))?.pkg : undefined;
    return hotToggleBlocker(this.#root, pkg ? {
      name: pkg.name, root: pkg.root, packageJson: pkg.packageJson as unknown as HotTogglePackageJson,
    } : undefined, startedAt);
  }

  async planUninstall(request: string, options: PluginInspectOptions = {}): Promise<PluginUninstallPlan> {
    const state = await this.inspect(request, options);
    const configuration = await this.#configuration();
    const config = configuration ? await configuration.store.readDocument() : {};
    return { packageName: state.packageName, instanceKey: state.instanceKey, projectRevision: state.projectRevision, configurationRevision: state.revision, installed: state.installed, declared: state.declared, hasConfig: Object.hasOwn(config, state.instanceKey), restartRequired: state.declared || state.published };
  }

  async uninstall(request: string, expectedRevision?: string, expectedProjectRevision?: string, options: {removeDependency?: boolean} = {}) {
    // #1250: nothing to remove is an error, not a successful no-op (checked before taking the lock;
    // a plan that cannot be read is reported by the locked attempt below).
    // Resolving from node_modules is not enough (a hoisted transitive dependency resolves too): the
    // same rule as the CLI and the gateway (`uninstallPresence`).
    const known = await this.planUninstall(request, { dependencies: 'skip' })
      .then(async plan => uninstallPresence(request, plan, await declaredDependencyNames(this.#root)) !== undefined, () => true);
    if (!known) throw new PluginNotInstalledError(request);
    return this.#mutate(async completed => {
      const previous = await this.#assertRevision(expectedRevision, expectedProjectRevision);
      const plan = await this.planUninstall(request);
      const otherInstances = (await this.#declaredEntries()).filter(entry => entry.package === plan.packageName && entry.instanceKey !== plan.instanceKey);
      const keepDependency = options.removeDependency === false || otherInstances.length > 0 || await this.#hasOtherPackageReference(plan.packageName, plan.instanceKey);
      if (plan.installed && !keepDependency && !plan.packageName.startsWith('./')) {
        this.#invalidateAllCaches();
        await this.#pnpm(['remove', plan.packageName]);
        this.#invalidateAllCaches();
      }
      if (plan.installed && !keepDependency && !plan.packageName.startsWith('./')) completed.push('dependency-remove');
      if ((await this.#revisions()).revision !== previous.revision) throw new Error('Root config changed during uninstall');
      const configuration = await this.#configuration();
      const config = configuration ? await configuration.document.read() : undefined;
      if (!config || !configuration) throw new Error('Missing configVersion: 2 configuration');
      const declaration = readApplicationPluginDeclaration(config.document);
      const patches: import('@zhin.js/kernel').ConfigPatch[] = [];
      if (plan.declared) patches.push({op: 'remove', path: ['plugins', plan.instanceKey]});
      if (plan.hasConfig) patches.push({op: 'remove', path: [plan.instanceKey]});
      if (declaration.disabled.includes(plan.instanceKey)) patches.push({op: 'set', path: ['disable_plugins'], value: declaration.disabled.filter(key => key !== plan.instanceKey)});
      if (patches.length) {
        this.#invalidateAllCaches();
        await (await configuration.document.prepare(config, patches)).commit();
        this.#invalidateAllCaches();
      }
      completed.push('application-unmount', 'config-remove');
      return {plan, restartRequired: plan.restartRequired};
    }, request);
  }

  async #hasOtherPackageReference(packageName: string, removedKey: string): Promise<boolean> {
    const resolver = await this.#getResolver();
    const root = await resolver.root(this.#root);
    const seen = new Set<string>();
    const visit = async (pkg: ResolvedPackage, isRoot = false): Promise<boolean> => {
      if (seen.has(pkg.root)) return false;
      seen.add(pkg.root);
      if (pkg.packageJson.zhin.type !== 'plugin') return false;
      if (pkg.packageJson.zhin.features.some(item => item.package === packageName)) return true;
      // A convention directory implies its Feature package even when zhin.features omits it.
      if (inferConventionFeatureReferences(pkg.root, pkg.packageJson.zhin).some(item => item.package === packageName)) return true;
      if (!isRoot && [pkg.packageJson.dependencies, pkg.packageJson.optionalDependencies, pkg.packageJson.peerDependencies].some(deps => deps?.[packageName])) return true;
      const entries = isRoot ? await this.#declaredEntries() : [];
      for (const entry of entries) {
        if (isRoot && entry.instanceKey === removedKey) continue;
        if (entry.package === packageName) return true;
        try { if (await visit(await resolver.resolve(entry.package, pkg))) return true; }
        catch { return true; } // Unresolved references cannot prove dependency removal is safe.
      }
      return false;
    };
    return visit(root, true);
  }

  async planUpdate(request: string, targetVersion: string): Promise<PluginUpdatePlan> {
    if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(targetVersion)) throw new Error('targetVersion must be an exact semver version');
    const state = await this.inspect(request);
    if (state.packageName.startsWith('./')) throw new Error('Local plugins are updated through their source files, not npm version changes');
    return { packageName: state.packageName, instanceKey: state.instanceKey, currentVersion: state.version, targetVersion, projectRevision: state.projectRevision, configurationRevision: state.revision, installed: state.installed, declared: state.declared, alreadyCurrent: state.version === targetVersion, restartRequired: state.version !== targetVersion };
  }

  async update(request: string, targetVersion: string, expectedRevision?: string, expectedProjectRevision?: string) {
    return this.#mutate(async completed => {
      const previous = await this.#assertRevision(expectedRevision, expectedProjectRevision);
      const plan = await this.planUpdate(request, targetVersion);
      if (!plan.installed || !plan.declared) throw new Error('插件必须先安装并声明才能更新');
      if (!plan.alreadyCurrent) {
        this.#invalidateAllCaches();
        await this.#pnpm(['add', `${plan.packageName}@${plan.targetVersion}`]);
        this.#invalidateAllCaches();
      }
      if (!plan.alreadyCurrent) completed.push('dependency-update');
      if ((await this.#revisions()).revision !== previous.revision) throw new Error('Root config changed during update');
      const state = await this.inspect(plan.instanceKey);
      if (state.version !== plan.targetVersion) throw new Error('Package manager did not install the requested exact version');
      if (!state.installed || !state.plugin || state.dependencies !== 'passed' || state.issues.length) throw new Error('Updated package failed plugin/dependency verification');
      return { plan, installedVersion: state.version, restartRequired: !plan.alreadyCurrent };
    }, request);
  }

  async apply(request: string, expectedProjectRevision?: string) {
    return this.#mutate(async () => {
      this.#invalidateAllCaches();
      await this.#assertRevision(undefined, expectedProjectRevision);
      const state = await this.inspect(request);
      if (!state.declared || !state.disabled && (!state.installed || !state.plugin || state.status === 'missing-config' || state.status === 'degraded')) throw new Error('插件未通过安装、依赖和配置检查，不能应用');
      if (!this.#options.requestRestart) return { requested: false, state };
      if (!restartAfterChange(state)) return { requested: false, state };
      // The caller receives pending-restart; only a subsequent generation can prove publication.
      await this.#options.requestRestart();
      this.#invalidateAllCaches();
      return { requested: true, state };
    });
  }

  async verificationPlan(request: string): Promise<PluginVerificationPlan> {
    const target = await this.#resolveTarget(request);
    const installed = await this.#installed(target.packageName);
    const revisions = await this.#revisions();
    const lease = this.#options.snapshots?.acquire();
    try {
      const node = lease && [...lease.value.tree.values()].find(item => item.parent === rootPluginId() && item.instanceKey === target.instanceKey && item.packageName === (installed.pkg?.name ?? target.packageName));
      const host = node && lease?.value.resources.get(node.id)?.get(pluginVerificationToken.id) as import('@zhin.js/kernel').PluginVerificationHost | undefined;
      const checks = verificationChecks(host);
      return Object.freeze({ ...target, generation: lease?.value.generation ?? null, projectRevision: revisions.projectRevision, checkRevision: checksRevision(this.#verificationIncarnation, node?.id, checks), checks });
    } finally { lease?.release(); }
  }

  async verify(request: string, checkId: string, expectedGeneration: number | null, expectedProjectRevision: string, expectedCheckRevision: string): Promise<PluginVerificationResult> {
    const target = await this.#resolveTarget(request);
    const state = await this.inspect(request);
    const installed = await this.#installed(target.packageName);
    const lease = this.#options.snapshots?.acquire();
    try {
      const node = lease && [...lease.value.tree.values()].find(item => item.parent === rootPluginId() && item.instanceKey === target.instanceKey && item.packageName === (installed.pkg?.name ?? target.packageName));
      const host = node && lease?.value.resources.get(node.id)?.get(pluginVerificationToken.id) as import('@zhin.js/kernel').PluginVerificationHost | undefined;
      const checks = verificationChecks(host);
      if (expectedGeneration !== (lease?.value.generation ?? null) || typeof expectedProjectRevision !== 'string' || (await this.#revisions()).projectRevision !== expectedProjectRevision || checksRevision(this.#verificationIncarnation, node?.id, checks) !== expectedCheckRevision) throw new Error('Verification plan changed; refresh the check and its effects before approving again');
      const check = checks.find(item => item.id === checkId);
      if (!host || !check || !lease || state.status !== 'enabled' || state.generation !== lease.value.generation) return { ...target, checkId, generation: lease?.value.generation ?? null, current: false, status: 'not-configured', scope: null, summary: 'No applied current plugin business verification is configured', evidence: [] };
      const outcome = await host.run(checkId);
      const summaryI18n = verificationTranslations(outcome.summaryI18n, false);
      const evidenceI18n = verificationTranslations(outcome.evidenceI18n, true, outcome.evidence.length);
      const after = await this.inspect(request);
      const current = after.generation === lease.value.generation && after.status === 'enabled';
      return Object.freeze({ ...target, ...outcome,
        ...(summaryI18n ? { summaryI18n } : {}), ...(evidenceI18n ? { evidenceI18n } : {}),
        checkId, generation: lease.value.generation, current, scope: check.scope });
    } finally { lease?.release(); }
  }

}

/** Errors retain completed-stage evidence instead of pretending an unsafe rollback succeeded. */
export class PluginManagementOperationError extends Error {
  readonly completedStages: readonly string[];
  readonly state?: PluginManagementState;
  constructor(cause: unknown, completed: readonly string[], state?: PluginManagementState) {
    super(`${errorMessage(cause)}。已完成步骤: ${completed.join(', ') || '无已确认步骤'}；未回滚文件，请检查 packages status 后继续。`, { cause });
    this.name = 'PluginManagementOperationError';
    this.completedStages = Object.freeze([...completed]);
    this.state = state;
  }
}

function verificationChecks(host?: import('@zhin.js/kernel').PluginVerificationHost) {
  const checks = (host?.checks() ?? []).map(check => {
    if (!check.id || !check.title || !Array.isArray(check.effects) || !check.effects.every(effect => typeof effect === 'string') || !['local', 'platform'].includes(check.scope)) throw new Error('Invalid plugin verification descriptor');
    const titleI18n = verificationTranslations(check.titleI18n, false);
    const effectsI18n = verificationTranslations(check.effectsI18n, true, check.effects.length);
    return Object.freeze({ id: check.id, title: check.title, effects: Object.freeze([...check.effects]), scope: check.scope,
      ...(titleI18n ? { titleI18n } : {}), ...(effectsI18n ? { effectsI18n } : {}) });
  });
  if (new Set(checks.map(check => check.id)).size !== checks.length) throw new Error('Duplicate plugin verification check id');
  return Object.freeze(checks);
}
function verificationTranslations<T extends boolean>(value: unknown, list: T, expectedLength?: number): Readonly<Partial<Record<Locale, T extends true ? readonly string[] : string>>> | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid plugin verification translations');
  const result: Record<string, string | readonly string[]> = {};
  for (const locale of ['zh-CN', 'en'] as const) {
    const entry = (value as Record<string, unknown>)[locale];
    if (entry === undefined) continue;
    const nonempty = (item: unknown) => typeof item === 'string' && item.trim().length > 0;
    if (list ? !Array.isArray(entry) || entry.length !== expectedLength || !entry.every(nonempty) : !nonempty(entry)) throw new Error('Invalid plugin verification translations');
    result[locale] = Array.isArray(entry) ? Object.freeze([...entry]) : entry as string;
  }
  return Object.freeze(result) as Readonly<Partial<Record<Locale, T extends true ? readonly string[] : string>>>;
}
function checksRevision(incarnation: string, owner: string | undefined, checks: readonly import('@zhin.js/kernel').PluginVerificationCheck[]) {
  return createHash('sha256').update(JSON.stringify([incarnation, owner, checks])).digest('hex');
}

function npmSpec(value: string) {
  const match = /^(?<name>(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*)(?:@(?<version>[^\s]+))?$/u.exec(value.trim());
  if (!match?.groups) throw new Error('Plugin management accepts npm package names with an optional version/tag');
  const name = match.groups.name!;
  return { name, version: match.groups.version, spec: match.groups.version ? `${name}@${match.groups.version}` : name };
}
/** Initial config seed validated and written when auto-enabling a newly installed plugin. */
async function initialPluginInstallConfig(packageName: string): Promise<Record<string, unknown>> {
  // @zhin.js/adapter-sandbox is a zero-secret, local-only adapter;
  // it gets the same seed as a scaffolded project (incl. `commandPrefix: '/'` for the documented `/hello`).
  if (packageName === '@zhin.js/adapter-sandbox') return (await loadScaffoldWizard()).sandboxSeedConfig();
  return {};
}
/** `$.endpoints.0.id` → `endpoints.0.id` (validation paths are rooted at the instance section). */
function relativeConfigPath(path: string) { return path.replace(/^\$\.?/u, ''); }
function errorMessage(error: unknown) { return error instanceof Error ? error.message : String(error); }
function notFound(error: unknown) { return error instanceof Error && 'code' in error && error.code === 'ENOENT'; }
