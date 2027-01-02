import { basename } from 'node:path';
import { attributePluginFailure, childPluginId, pluginFailureOf, rootPluginId, type PluginId, type RuntimeConfigDocument } from '@zhin.js/kernel';
import { PLUGIN_INSTANCE_MIGRATION_GUIDE, readApplicationPluginDeclaration, type ApplicationPluginDeclaration } from './application-plugin-declaration.js';
import {
  assertFeatureApi,
  assertPackageEngine,
  runtimeEngineVersion,
} from './package-contract.js';
import {
  ManifestValidationError,
  type ChildPluginReference,
  type PackageReference,
} from './manifest.js';
import {
  PackageResolutionError,
  type PackageResolver,
  type ResolvedPackage,
} from './package-resolver.js';
import {
  MERGED_FEATURE_REFERENCES,
  PLATFORM_FEATURE_CARRIER,
  PLATFORM_FEATURE_FACADE,
  declaredPackageDependency,
  mergeFeatureReferences,
} from './platform-features.js';
import { conventionDiagnostics, type ConventionDiagnosticsNode } from './convention-diagnostics.js';
import { featuresOmitted, inferConventionFeatureReferences } from './convention-features.js';
import {
  featureProviderKey,
  featureReferenceLabel,
  selectFeatureProvider,
  type FeatureProviderSource,
} from './feature-requirement.js';

export interface FeatureRequirementNode {
  readonly reference: PackageReference;
  readonly package: ResolvedPackage;
  /** The provider module the reference names (the package's entry or one of `zhin.providers`). */
  readonly provider: FeatureProviderSource;
  /** Identity of the provider ({@link featureProviderKey}): one package may ship several. */
  readonly key: string;
  /** Convention directory that implied this requirement when `zhin.features` does not list it. */
  readonly inferredFrom?: string;
}

export interface PluginGraphNode {
  readonly id: PluginId;
  readonly instanceKey: string;
  readonly package: ResolvedPackage;
  readonly parent?: PluginId;
  readonly features: readonly FeatureRequirementNode[];
  readonly children: readonly PluginGraphNode[];
}

export interface ProjectGraph {
  // root is the logical runtime tree. packages/buildOrder are the deduplicated
  // physical package graph; one package may appear at several logical mounts.
  readonly root: PluginGraphNode;
  readonly packages: ReadonlyMap<string, ResolvedPackage>;
  readonly buildOrder: readonly ResolvedPackage[];
  /** Enabled instances left out because they failed (ADR 0072), by instance key; absent when none. */
  readonly quarantined?: ReadonlyMap<string, ResolvedPackage>;
}

export interface ProjectGraphServiceOptions {
  readonly engineVersion?: string;
  readonly disabledPluginInstanceKeys?: readonly string[];
  /** Instances to leave out of the tree although the configuration enables them. */
  readonly quarantined?: ReadonlyMap<string, ResolvedPackage>;
}

export class ProjectGraphError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProjectGraphError';
  }
}

export class ProjectGraphService {
  readonly #resolver: PackageResolver;
  readonly #engineVersion: string;
  readonly #disabledPluginInstanceKeys: ReadonlySet<string>;
  readonly #quarantined: ReadonlyMap<string, ResolvedPackage>;

  constructor(
    resolver: PackageResolver,
    engineVersionOrOptions: string | ProjectGraphServiceOptions = runtimeEngineVersion,
  ) {
    this.#resolver = resolver;
    this.#engineVersion = typeof engineVersionOrOptions === 'string'
      ? engineVersionOrOptions
      : (engineVersionOrOptions.engineVersion ?? runtimeEngineVersion);
    this.#disabledPluginInstanceKeys = new Set(
      typeof engineVersionOrOptions === 'string'
        ? []
        : (engineVersionOrOptions.disabledPluginInstanceKeys ?? []),
    );
    this.#quarantined = (typeof engineVersionOrOptions === 'string' ? undefined : engineVersionOrOptions.quarantined) ?? new Map();
  }

  async inspect(projectRoot: string, document: RuntimeConfigDocument = {}, pluginOrder?: readonly string[]): Promise<ProjectGraph> {
    const declaration = readApplicationPluginDeclaration(document, 'Root config', pluginOrder);
    if (this.#disabledPluginInstanceKeys.size > 0) {
      throw new ProjectGraphError(`Legacy disabled Plugin state must move to disable_plugins; see ${PLUGIN_INSTANCE_MIGRATION_GUIDE}`);
    }
    const rootPackage = await this.#resolver.root(projectRoot);
    assertPackageType(rootPackage, 'plugin');
    if (rootPackage.packageJson.zhin.type === 'plugin'
      && rootPackage.packageJson.zhin.plugins.length > 0) {
      throw new ProjectGraphError(`Root package.json#zhin.plugins is no longer supported; see ${PLUGIN_INSTANCE_MIGRATION_GUIDE}`);
    }
    const packages = new Map<string, ResolvedPackage>();
    const root = await this.#visitPlugin(
      rootPackage,
      rootPluginId(),
      'root',
      undefined,
      [],
      packages,
      true,
      declaration,
    );
    for (const pkg of this.#resolver.workspacePackages()) addPackage(packages, pkg);
    return Object.freeze({
      root,
      packages,
      buildOrder: topologicalBuildOrder(packages),
      ...(this.#quarantined.size > 0 ? { quarantined: this.#quarantined } : {}),
    });
  }

  async #visitPlugin(
    pkg: ResolvedPackage,
    id: PluginId,
    instanceKey: string,
    parent: PluginId | undefined,
    ancestors: readonly string[],
    packages: Map<string, ResolvedPackage>,
    isRoot: boolean,
    declaration: ApplicationPluginDeclaration,
    /** The `zhin.js` of the project, for child plugins. */
    projectFacade?: ResolvedPackage,
  ): Promise<PluginGraphNode> {
    if (ancestors.includes(pkg.root)) {
      // Names, not directories: the message is shown in the Console.
      const names = new Map([...packages.values(), pkg].map((item) => [item.root, item.name]));
      throw new ProjectGraphError(
        `Plugin cycle detected: ${[...ancestors, pkg.root].map((root) => names.get(root) ?? basename(root)).join(' -> ')}`,
      );
    }
    const manifest = assertPackageType(pkg, 'plugin');
    assertPackageEngine(pkg, this.#engineVersion);
    addPackage(packages, pkg);

    let featureCarrier: ResolvedPackage | undefined;
    let pluginFacade: ResolvedPackage | undefined;
    let featureRefs = manifest.features;
    const pluginRefs: readonly ChildPluginReference[] = isRoot
      ? declaration.instances.filter(item => item.enabled && !this.#quarantined.has(item.instanceKey)).map(item => ({ package: item.package, instanceKey: item.instanceKey })) : [];
    if (isRoot && manifest.platformFeatures !== false) {
      const platform = await tryResolvePlatform(this.#resolver, pkg);
      featureCarrier = platform.featureCarrier;
      pluginFacade = platform.pluginFacade;
      if (featureCarrier) {
        addPackage(packages, featureCarrier);
        const carrierManifest = featureCarrier.packageJson.zhin;
        const inherited = carrierManifest.type === 'plugin' ? carrierManifest.features : [];
        featureRefs = mergeFeatureReferences(manifest.features, inherited);
      }
      if (pluginFacade) addPackage(packages, pluginFacade);
    }
    const facade = pluginFacade ?? projectFacade;
    const merged = await this.#replaceMergedFeatures(pkg, featureRefs, facade);
    featureRefs = merged.references;
    // With zhin.features omitted, convention directories imply their Feature package unless the
    // Root already inherits it from the platform carrier (which keeps its api range).
    const inferredFrom = new Map<string, string>();
    const inferred = inferConventionFeatureReferences(pkg.root, manifest)
      .filter((reference) => !featureRefs.some((item) => featureReferenceLabel(item) === featureReferenceLabel(reference)));
    for (const reference of inferred) inferredFrom.set(featureReferenceLabel(reference), reference.directory);
    if (inferred.length > 0) {
      featureRefs = mergeFeatureReferences(featureRefs, inferred.map((reference) => Object.freeze({
        package: reference.package,
        ...(reference.feature !== undefined ? { feature: reference.feature } : {}),
        ...(reference.optional ? { optional: true } : {}),
      })));
    }

    const featureLabels = new Set<string>();
    const features = await Promise.all(
      featureRefs.map(async (reference) => {
        const label = featureReferenceLabel(reference);
        if (featureLabels.has(label)) {
          throw new ProjectGraphError(
            `Duplicate Feature requirement ${label} in ${pkg.name}`,
          );
        }
        featureLabels.add(label);
        const directory = inferredFrom.get(label);
        let resolved: ResolvedPackage | undefined;
        try {
          resolved = merged.resolved.get(reference)
            ?? await this.#resolveFeatureReference(pkg, reference, featureCarrier);
          // zhin.js brings the Console, so a project's own pages/ need no extra dependency.
          if (!resolved && directory !== undefined && pluginFacade) {
            resolved = await resolveReference(this.#resolver, pluginFacade, reference);
          }
        } catch (error) {
          if (directory === undefined || !(error instanceof PackageResolutionError)) throw error;
          throw new PackageResolutionError(
            `${error.message} (Feature ${label} is inferred from the convention directory ${directory}/ `
            + `of ${pkg.name}; install it and declare it as a dependency, or remove ${directory}/)`,
            error.request ?? reference.package,
          );
        }
        if (!resolved) return undefined;
        const provider = selectFeatureProvider(resolved, reference);
        if (typeof provider === 'string') throw new ProjectGraphError(provider);
        assertPackageEngine(resolved, this.#engineVersion);
        assertFeatureApi(pkg, reference, resolved, provider.featureApi);
        addPackage(packages, resolved);
        return Object.freeze({
          reference,
          package: resolved,
          provider,
          key: featureProviderKey(resolved.root, provider.feature),
          ...(directory !== undefined ? { inferredFrom: directory } : {}),
        });
      }),
    );

    warnConventionProblems({
      name: pkg.name,
      root: pkg.root,
      runtime: manifest.runtime,
      inferred: featuresOmitted(manifest),
      features: new Set([
        ...features.filter(isDefined).map((item) => featureReferenceLabel(item.reference)),
        // Declared by the author, just not installed here.
        ...manifest.features.filter((item) => item.optional).map(featureReferenceLabel),
      ]),
    });

    const instanceKeys = new Set<string>();
    const children = await Promise.all(
      pluginRefs.map(async (reference) => {
        if (instanceKeys.has(reference.instanceKey)) {
          throw new ProjectGraphError(
            `Duplicate child instanceKey ${reference.instanceKey} in ${pkg.name}`,
          );
        }
        instanceKeys.add(reference.instanceKey);
        const childId = childPluginId(id, reference.instanceKey);
        try {
          const resolved = await resolveReference(this.#resolver, pkg, reference);
          if (!resolved) return undefined;
          assertPackageType(resolved, 'plugin');
          return await this.#visitPlugin(
            resolved,
            childId,
            reference.instanceKey,
            id,
            [...ancestors, pkg.root],
            packages,
            false,
            declaration,
            facade,
          );
        } catch (error) {
          throw attributePluginFailure(error, { owner: childId, stage: 'resolve', packageName: reference.package });
        }
      }),
    );

    return Object.freeze({
      id,
      instanceKey,
      package: pkg,
      parent,
      features: Object.freeze(features.filter(isDefined)),
      children: Object.freeze(children.filter(isDefined)),
    });
  }

  /**
   * Reads references to merged Feature packages ({@link MERGED_FEATURE_REFERENCES}) as their
   * successor, so an old manifest and a current plugin share one provider. The old reference stays
   * when no package of the project brings the successor. `resolved` holds the package of each
   * replaced reference: an old manifest does not declare the successor itself.
   */
  async #replaceMergedFeatures(
    pkg: ResolvedPackage,
    references: readonly PackageReference[],
    facade: ResolvedPackage | undefined,
  ): Promise<{ readonly references: readonly PackageReference[]; readonly resolved: ReadonlyMap<PackageReference, ResolvedPackage> }> {
    const resolved = new Map<PackageReference, ResolvedPackage>();
    const result: PackageReference[] = [];
    for (const reference of references) {
      const successor = reference.feature === undefined ? MERGED_FEATURE_REFERENCES.get(reference.package) : undefined;
      const provider = successor && await this.#resolveSuccessor(pkg, successor, facade);
      if (!successor || !provider) {
        result.push(reference);
        continue;
      }
      const replacement = Object.freeze({ ...reference, ...successor });
      if (references.some(item => featureReferenceLabel(item) === featureReferenceLabel(replacement))) continue;
      resolved.set(replacement, provider);
      result.push(replacement);
    }
    return { references: resolved.size > 0 || result.length !== references.length ? Object.freeze(result) : references, resolved };
  }

  /**
   * The successor package the project's `zhin.js` brings, else the one `pkg` declares. A candidate
   * from before the merge (no manifest, or no such provider) counts as missing.
   */
  async #resolveSuccessor(
    pkg: ResolvedPackage,
    successor: Readonly<{ package: string; feature: string }>,
    facade: ResolvedPackage | undefined,
  ): Promise<ResolvedPackage | undefined> {
    const attempt = async (name: string, from: ResolvedPackage | undefined): Promise<ResolvedPackage | undefined> => {
      if (!from) return undefined;
      try {
        return await this.#resolver.resolve(name, from);
      } catch (error) {
        if (error instanceof PackageResolutionError || error instanceof ManifestValidationError) return undefined;
        throw error;
      }
    };
    for (const from of [facade ?? await attempt(PLATFORM_FEATURE_FACADE, pkg), pkg]) {
      const candidate = await attempt(successor.package, from);
      if (candidate && typeof selectFeatureProvider(candidate, successor) !== 'string') return candidate;
    }
    return undefined;
  }

  async #resolveFeatureReference(
    pkg: ResolvedPackage,
    reference: PackageReference,
    featureCarrier: ResolvedPackage | undefined,
  ): Promise<ResolvedPackage | undefined> {
    try {
      return await this.#resolver.resolve(reference.package, pkg);
    } catch (error) {
      // 非解析类错误（损坏的 package.json 等）不回退、不容错，直接上抛。
      if (!(error instanceof PackageResolutionError)) throw error;
      // carrier 回退：继承自 @zhin.js/core 的 Feature 引用声明在 carrier 上，
      // 从引用包解析失败（未声明 / 未安装 / workspace 链接缺失）时改从 carrier 解析。
      if (featureCarrier) {
        // The carrier's references to its own named providers resolve to the carrier itself.
        if (reference.package === featureCarrier.name) return featureCarrier;
        // A Feature the carrier does not provide is the package's own: its error names the package to fix.
        const inherited = declaredPackageDependency(
          featureCarrier.packageJson.dependencies, featureCarrier.packageJson.optionalDependencies, reference.package,
        ) ?? featureCarrier.packageJson.peerDependencies?.[reference.package];
        if (inherited) return resolveReference(this.#resolver, featureCarrier, reference);
      }
      // 无 carrier 时按统一规则处理：optional 引用容错，其余上抛。
      if (reference.optional) return undefined;
      throw error;
    }
  }
}

/** Completes the attribution of an error from a place that knows only the owner's id (discovery). */
export function nameFailedPackage(error: unknown, graph: ProjectGraph): void {
  const failure = pluginFailureOf(error);
  if (!failure || failure.packageName) return;
  const find = (node: PluginGraphNode): PluginGraphNode | undefined =>
    node.id === failure.owner ? node : node.children.map(find).find(isDefined);
  const node = find(graph.root);
  if (node) attributePluginFailure(error, { ...failure, packageName: node.package.name });
}

const reportedConventionProblems = new Set<string>();

/** Once per process and message: the graph is inspected again on every topology change. */
function warnConventionProblems(node: ConventionDiagnosticsNode): void {
  for (const message of conventionDiagnostics(node)) {
    if (reportedConventionProblems.has(message)) continue;
    reportedConventionProblems.add(message);
    process.emitWarning(message, { type: 'ZhinPluginWarning', code: 'ZHIN_CONVENTION_NOT_LOADED' });
  }
}

async function tryResolvePlatform(
  resolver: PackageResolver,
  from: ResolvedPackage,
): Promise<{
  readonly featureCarrier?: ResolvedPackage;
  readonly pluginFacade?: ResolvedPackage;
}> {
  let featureCarrier: ResolvedPackage | undefined;
  let pluginFacade: ResolvedPackage | undefined;

  const directCore = declaredPackageDependency(
    from.packageJson.dependencies,
    from.packageJson.optionalDependencies,
    PLATFORM_FEATURE_CARRIER,
  );
  if (directCore) {
    try {
      featureCarrier = await resolver.resolve(PLATFORM_FEATURE_CARRIER, from);
    } catch (error) {
      if (!(error instanceof PackageResolutionError)) throw error;
    }
  }

  const facadeDecl = declaredPackageDependency(
    from.packageJson.dependencies,
    from.packageJson.optionalDependencies,
    PLATFORM_FEATURE_FACADE,
  );
  if (facadeDecl) {
    try {
      pluginFacade = await resolver.resolve(PLATFORM_FEATURE_FACADE, from);
      if (!featureCarrier) {
        featureCarrier = await resolver.resolve(PLATFORM_FEATURE_CARRIER, pluginFacade);
      }
    } catch (error) {
      if (!(error instanceof PackageResolutionError)) throw error;
      pluginFacade = undefined;
    }
  }

  return { featureCarrier, pluginFacade };
}

async function resolveReference(
  resolver: PackageResolver,
  from: ResolvedPackage,
  reference: PackageReference | ChildPluginReference,
): Promise<ResolvedPackage | undefined> {
  try {
    return await resolver.resolve(reference.package, from);
  } catch (error) {
    // optional 引用对所有 PackageResolutionError 统一容错（未声明 / 未安装 /
    // workspace 链接缺失）；非解析类错误（损坏的 package.json 等）继续上抛。
    if (reference.optional && error instanceof PackageResolutionError) return undefined;
    throw error;
  }
}

function assertPackageType<T extends 'plugin' | 'feature'>(
  pkg: ResolvedPackage,
  type: T,
): Extract<ResolvedPackage['packageJson']['zhin'], { type: T }> {
  if (pkg.packageJson.zhin.type !== type) {
    throw new ProjectGraphError(`${pkg.name} must be a Zhin ${type} package`);
  }
  return pkg.packageJson.zhin as Extract<
    ResolvedPackage['packageJson']['zhin'],
    { type: T }
  >;
}

function topologicalBuildOrder(
  packages: ReadonlyMap<string, ResolvedPackage>,
): readonly ResolvedPackage[] {
  const result: ResolvedPackage[] = [];
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const visitPackage = (pkg: ResolvedPackage): void => {
    if (visited.has(pkg.root)) return;
    if (visiting.has(pkg.root)) {
      throw new ProjectGraphError(`Package dependency cycle detected at ${pkg.name}`);
    }
    visiting.add(pkg.root);
    const dependencies = {
      ...pkg.packageJson.dependencies,
      ...pkg.packageJson.optionalDependencies,
    };
    for (const name of Object.keys(dependencies)) {
      const dependency = packages.get(name);
      if (dependency) visitPackage(dependency);
    }
    visiting.delete(pkg.root);
    visited.add(pkg.root);
    result.push(pkg);
  };
  for (const pkg of packages.values()) visitPackage(pkg);
  return Object.freeze(result);
}

function isDefined<T>(value: T | undefined): value is T {
  return value !== undefined;
}

function addPackage(
  packages: Map<string, ResolvedPackage>,
  pkg: ResolvedPackage,
): void {
  const previous = packages.get(pkg.name);
  if (previous && previous.root !== pkg.root) {
    throw new ProjectGraphError(
      `Multiple package locations for ${pkg.name} are not supported in one generation`,
    );
  }
  packages.set(pkg.name, pkg);
}
