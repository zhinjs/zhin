import { resolve } from 'node:path';
import {
  attributePluginFailure,
  type CapabilityRoot,
  type PluginFailureStage,
  GenerationHandoffStack,
  Scope,
  capabilityId,
  createGenerationAdmissionGate,
  createToken,
  createPluginEventChannel,
  definePlugin,
  freezePluginConfigUpdate,
  mergePluginCapabilityGraph,
  projectLocaleToken,
  resolveLocale,
  runWithPluginCollector,
  PluginDatabaseHost,
  PluginOutboundHost,
  PluginScheduleHost,
  databaseHostToken,
  databaseRootHostToken,
  outboundHostToken,
  outboundRootHostToken,
  featureId,
  defineLocale,
  localeFeatureId,
  rootPluginId,
  scheduleHostToken,
  scheduleRootHostToken,
  type CapabilityId,
  type CollectedCapabilityEntry,
  type ConfigView,
  type FeatureTarget,
  type Dispose,
  type FeatureId,
  type GenerationHandoff,
  type GenerationAdmissionGate,
  type RuntimeSnapshot,
  type RuntimeConfigDocument,
  type PluginCapabilityGraphDeclaration,
  type PluginDefinition,
  type PluginConfigUpdateDeclaration,
  type PluginId,
  type PluginInstanceView,
  type PluginNodeSnapshot,
  type PluginSetupContext,
  type RootResourceContext,
  type RootResourceInstaller,
  type SetupCapabilityRegistration,
  type TokenId,
} from '@zhin.js/kernel';
import { runtimeEnvironmentToken, type RuntimeEnvironment } from './environment.js';
import { pluginEventsToken } from './plugin-events.js';
import {
  EnvStoreFactory,
  envStoreToken,
  type EnvironmentLayers,
} from './environment-store.js';
import { deriveEntrylessPluginName, type ZhinPluginManifest } from './manifest.js';
import type { ModuleRuntime } from './module-runtime.js';
import type { PluginGraphNode } from './project-graph.js';
import type { IsolatedPluginRuntimePort } from './isolation.js';
import { scanConventionCapabilityFeatures } from './convention-feature-scanner.js';
import {
  createPrimaryConfig,
  projectPrimaryConfigResources,
  primaryConfigToken,
  type PrimaryConfig,
} from './primary-config.js';
import { isWithin } from './topology-transaction.js';
import { createLayeredConfigAccessor } from './layered-config.js';
import { attachProjectFileWatches } from './project-file-watches.js';

export type { RootResourceContext, RootResourceInstaller } from '@zhin.js/kernel';

export interface PluginConfigResolver {
  (node: PluginGraphNode): unknown;
  schema?(node: PluginGraphNode): Readonly<Record<string, unknown>> | undefined;
  /** Set by RootRuntime's actual composition branch, not by Plugin config values. */
  compositionMode?: NonNullable<PrimaryConfig['compositionMode']>;
  /** Latest committed generation; lets retained Scopes see in-place override changes (ADR 0050). */
  readCommittedSnapshot?: () => RuntimeSnapshot | undefined;
}

/** What {@link PluginScopeAssembler} is doing for a Plugin; undefined while no failure is the Plugin's. */
interface SetupProgress {
  stage: PluginFailureStage | undefined;
}

export interface PluginAssemblySeed {
  readonly scopes: ReadonlyMap<PluginId, Scope>;
  readonly tree: ReadonlyMap<PluginId, PluginNodeSnapshot>;
  readonly config: ReadonlyMap<PluginId, unknown>;
  readonly resources: ReadonlyMap<PluginId, ReadonlyMap<TokenId, unknown>>;
}

/** Assembles Plugin setup into mutable shadow maps without publishing them. */
export class PluginScopeAssembler {
  readonly scopes: Map<PluginId, Scope>;
  readonly tree: Map<PluginId, PluginNodeSnapshot>;
  readonly config: Map<PluginId, unknown>;
  readonly resources: Map<PluginId, ReadonlyMap<TokenId, unknown>>;
  readonly #setupCapabilities = new Map<CapabilityId, SetupCapabilityRegistration>();
  readonly #created: PluginId[] = [];
  readonly #handoffs = new GenerationHandoffStack();
  readonly #admission = createGenerationAdmissionGate();
  readonly #envStores: EnvStoreFactory;
  #candidateSnapshot?: RuntimeSnapshot;
  readonly #primaryConfig: PrimaryConfig;
  #setupFeatureAliases: ReadonlyMap<string, FeatureId> = new Map();
  #setupFeatureNormalizers: ReadonlyMap<string, (...args: unknown[]) => unknown> = new Map();
  #setupFeatureRoots: ReadonlyMap<FeatureId, readonly CapabilityRoot[]> = new Map();

  constructor(
    private readonly modules: ModuleRuntime,
    private readonly configResolver: PluginConfigResolver,
    private readonly environment: RuntimeEnvironment,
    primaryConfigDocument: RuntimeConfigDocument,
    private readonly generation: number,
    private readonly installResources?: RootResourceInstaller,
    environmentLayers: EnvironmentLayers = {},
    seed?: PluginAssemblySeed,
    private readonly isolation?: IsolatedPluginRuntimePort,
  ) {
    this.#envStores = new EnvStoreFactory(environment, environmentLayers);
    this.#primaryConfig = createPrimaryConfig(primaryConfigDocument, this.#envStores.create(rootPluginId()), configResolver.compositionMode);
    this.scopes = new Map(seed?.scopes);
    this.tree = new Map(seed?.tree);
    this.config = new Map(seed?.config);
    this.resources = projectPrimaryConfigResources(seed?.resources ?? new Map(), this.#primaryConfig);
  }

  removeSubtrees(roots: readonly PluginId[]): void {
    // Seeded Scopes belong to a committed generation. Removing a map entry
    // only prepares the shadow view; GenerationAssets owns eventual disposal.
    for (const owner of [...this.scopes.keys()]) {
      if (!roots.some((root) => isWithin(owner, root))) continue;
      this.scopes.delete(owner);
      this.tree.delete(owner);
      this.config.delete(owner);
      this.resources.delete(owner);
    }
  }

  installSetupFeatureAliases(
    aliases: ReadonlyMap<string, FeatureId>,
    roots: ReadonlyMap<FeatureId, readonly CapabilityRoot[]>,
    normalizers?: ReadonlyMap<string, (...args: unknown[]) => unknown>,
  ): void {
    this.#setupFeatureAliases = new Map(aliases);
    this.#setupFeatureNormalizers = normalizers ? new Map(normalizers) : new Map();
    this.#setupFeatureRoots = new Map(roots);
  }

  async setupTree(node: PluginGraphNode, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    // The Root's Host installers (database, HTTP, Agent) are the application's, not the Plugin's.
    const progress: SetupProgress = { stage: node.parent ? 'setup' : undefined };
    try {
      await this.#setupNode(node, signal, progress);
    } catch (error) {
      if (signal.aborted || !progress.stage) throw error;
      throw attributePluginFailure(error, { owner: node.id, stage: progress.stage, packageName: node.package.name });
    }
    for (const child of node.children) await this.setupTree(child, signal);
  }

  async #setupNode(node: PluginGraphNode, signal: AbortSignal, progress: SetupProgress): Promise<void> {
    const manifest = node.package.packageJson.zhin as ZhinPluginManifest;
    const parentScope = node.parent ? this.scopes.get(node.parent) : undefined;
    if (node.parent && !parentScope) throw new Error(`Missing parent scope for ${node.id}`);
    const scope = new Scope(node.id, parentScope);
    const eventChannel = createPluginEventChannel();
    scope.provide(pluginEventsToken, Object.freeze({ owner: node.id, creationGeneration: this.generation, channel: eventChannel }));
    scope.disposers.add(() => eventChannel.dispose());
    this.scopes.set(node.id, scope);
    this.#created.push(node.id);
    // Every owner shadows the inherited EnvStore with its exact overlay view.
    const environment = this.#envStores.create(node.id);
    scope.provide(envStoreToken, environment);
    // New setup operations shadow a retained parent's construction-time value;
    // operation contexts read the immutable projection from their own snapshot.
    scope.provide(primaryConfigToken, this.#primaryConfig);
    scope.provide(projectLocaleToken, resolveLocale(this.#primaryConfig.get('locale')));
    // Definitions registered by setup (or Root installers) by identity, so a capability that is
    // both exported from the entry module and passed to `addCommand(...)` registers only once.
    const setupDefinitions = new Set<unknown>();
    const register = <TDefinition>(
      feature: FeatureId | string,
      localName: string,
      capabilityDefinition: TDefinition,
    ): void => {
      this.#registerSetupCapability(node, manifest, feature, localName, capabilityDefinition);
      if (capabilityDefinition && typeof capabilityDefinition === 'object') setupDefinitions.add(capabilityDefinition);
    };

    if (!node.parent) {
      scope.provide(runtimeEnvironmentToken, this.environment);
      scope.provide(rootGenerationAdmissionToken, this.#admission);
      const config = this.#primaryConfig;
      const fileWatches = this.installResources ? attachProjectFileWatches(scope, node.package.root) : undefined;
      let installing = true;
      await this.installResources?.({
        events: eventChannel.events,
        hasFeature: (feature) => this.#setupFeatureRoots.get(featureId(String(feature)))?.some(root => root.owner === node.id) ?? false,
        generation: this.generation,
        readCandidateSnapshot: () => {
          if (!this.#candidateSnapshot) throw new Error('Candidate snapshot is not projected yet');
          return this.#candidateSnapshot;
        },
        signal,
        resources: scope,
        lifecycle: scope.disposers,
        handoff: this.#handoffs,
        admission: this.#admission,
        config,
        addFeature: register,
        watchProjectFiles: (declaration) => {
          if (!installing) throw new Error('watchProjectFiles must be called during Root setup');
          fileWatches?.add(declaration);
        },
      });
      installing = false;
      progress.stage = 'setup';
    }
    if (node.parent) this.installOwnerScopedHosts(scope, node.id);

    const config = Object.freeze(this.configResolver(node) ?? {});
    const view: ConfigView<unknown> = { get: () => config };
    const plugin: PluginInstanceView = Object.freeze({
      id: node.id,
      instanceKey: node.instanceKey,
      parent: node.parent,
      root: rootPluginId(),
      role: node.parent ? 'child' : 'root',
    });
    let metadata: PluginDefinition['metadata'];
    let configUpdate: PluginConfigUpdateDeclaration | undefined;
    let declaredCapabilityGraph: PluginCapabilityGraphDeclaration | undefined;
    let messageTemplates: boolean | undefined;
    // Schema composition is Host-owned even when Plugin execution is isolated.
    // Commit the validated JSON declaration with both kinds of Plugin snapshot.
    const configSchema = this.configResolver.schema?.(node);
    if (manifest.runtime === 'isolated') {
      if (!node.parent) throw new Error('Root Plugin cannot use runtime: isolated');
      if (node.features.length > 0) {
        throw new Error(`Isolated Plugin ${node.id} cannot mount Host Feature providers`);
      }
      if (!this.isolation) {
        throw new Error(`Isolated Plugin runtime adapter is required: ${node.package.name}`);
      }
      const prepared = await this.isolation.prepare({
        owner: node.id,
        parent: node.parent,
        packageName: node.package.name,
        ...(manifest.entry !== undefined
          ? { entry: resolve(node.package.root, manifest.entry) }
          : { entrylessName: deriveEntrylessPluginName(node.package.name) }),
        config,
        environment: this.environment,
      }, signal);
      signal.throwIfAborted();
      // Ownership transfers to the shadow Scope immediately. Every later
      // validation or binding failure is then covered by normal rollback.
      scope.disposers.add(prepared.dispose);
      eventChannel.events.on('hmr.pause', event => prepared.controlEvent('hmr.pause', event));
      eventChannel.events.on('hmr.resume', event => prepared.controlEvent('hmr.resume', event));
      if (!prepared.descriptor.name) {
        throw new TypeError(`Isolated Plugin ${node.package.name} returned an invalid descriptor`);
      }
      for (const binding of prepared.resources ?? []) {
        scope.provide(binding.token, binding.value);
      }
      if (prepared.handoff) this.#handoffs.add(prepared.handoff);
      metadata = mergePluginMetadata(manifest, prepared.descriptor.metadata, node.id);
      messageTemplates = prepared.descriptor.messageTemplates;
      if (prepared.descriptor.capabilityGraph !== undefined) {
        declaredCapabilityGraph = prepared.descriptor.capabilityGraph;
      }
    } else {
      // An entry-less Plugin behaves as `definePlugin({ name: <unscoped package name> })`:
      // no setup; its capabilities come from convention directories under the package root.
      let definition: PluginDefinition | undefined;
      let entryCapabilities: readonly EntryCapability[] = [];
      let entryPath: string | undefined;
      if (manifest.entry === undefined) {
        definition = entrylessPluginDefinition(node.package.name);
      } else {
        entryPath = resolve(node.package.root, manifest.entry);
        const loadPath = entryPath;
        progress.stage = 'load';
        const { result: mod, entries: directEntries } = await runWithPluginCollector(() =>
          this.modules.load<ModuleNamespace>(loadPath),
        );
        const ambientEntries = directEntries.length > 0
          ? directEntries
          : (mod && typeof mod === 'object' ? this.modules.getAmbientCapabilities?.(mod) : undefined) ?? [];
        const resolved = resolvePluginModule(
          mod,
          ambientEntries,
          node.package.name,
          (feature) => this.#setupFeatureRoots.get(featureId(feature))?.some(root => root.owner === node.id) ?? false,
        );
        definition = resolved.definition;
        entryCapabilities = resolved.capabilities;
      }
      signal.throwIfAborted();
      if (!definition || typeof definition.name !== 'string') {
        throw new TypeError(`${node.package.name} does not default-export a Plugin definition`);
      }
      progress.stage = 'setup';
      metadata = mergePluginMetadata(manifest, definition.metadata, node.id);
      messageTemplates = definition.messageTemplates;
      if (definition.configUpdate !== undefined) configUpdate = freezePluginConfigUpdate(definition.configUpdate);
      if (definition.capabilityGraph !== undefined) declaredCapabilityGraph = definition.capabilityGraph;
      for (const token of definition.requires ?? []) {
        if (!scope.has(token)) {
          throw new Error(`Missing resource ${token.id} for Plugin ${node.id}`);
        }
      }
      const layered = createLayeredConfigAccessor({
        owner: node.id,
        generation: this.generation,
        schema: configSchema,
        candidate: this.#primaryConfig,
        readCommitted: this.configResolver.readCommittedSnapshot,
        readCandidate: () => this.#candidateSnapshot,
        expand: value => environment.expandMissingAsEmpty(value),
        view: config as Readonly<Record<string, unknown>>,
      });
      const setupContext: Record<string, unknown> = {
        events: eventChannel.events,
        signal,
        plugin,
        config: view,
        configFor: (target: FeatureTarget) => layered.configFor(target),
        isEnabledFor: (target: FeatureTarget) => layered.isEnabledFor(target),
        resources: scope,
        lifecycle: scope.disposers,
        handoff: this.#handoffs,
        addFeature: register,
      };
      let localeSetupCount = 0;
      for (const [method, feature] of this.#setupFeatureAliases) {
        const normalize = this.#setupFeatureNormalizers.get(method);
        setupContext[method] = (name: string, ...args: unknown[]) => {
          const value = normalize ? normalize(...args) : args[0];
          if (feature === localeFeatureId) {
            // `addLocale` may repeat a language, or add to one the plugin's `locales/` already
            // provides: give each call its own slot and let the Locale index merge by locale.
            const catalog = (value as { brand?: unknown } | undefined)?.brand === 'zhin.locale/1'
              ? value as ReturnType<typeof defineLocale>
              : defineLocale(name, value as Parameters<typeof defineLocale>[1]);
            localeSetupCount += 1;
            register(feature, `${catalog.locale.toLowerCase()}/setup-${localeSetupCount}`, catalog);
            return;
          }
          register(feature, name, value);
        };
      }
      const returned = await definition.setup?.(
        Object.freeze(setupContext) as unknown as PluginSetupContext,
      );
      signal.throwIfAborted();
      if (typeof returned === 'function') scope.disposers.add(returned);
      else if (returned?.dispose) scope.disposers.add(returned.dispose);
      // `export const hello = defineCommand(...)` in the entry module is the single-file form of
      // `commands/hello/index.ts` → `export default defineCommand(...)`; it registers whether or
      // not the module also default-exports `definePlugin(...)`.
      for (const entry of entryCapabilities) {
        if (setupDefinitions.has(entry.definition)) continue;
        try {
          register(entry.featureId, entry.name, entry.definition);
        } catch (error) {
          const origin = entry.exportName === undefined
            ? `top-level registration "${entry.name}"`
            : `export "${entry.exportName}"`;
          throw new Error(
            `${error instanceof Error ? error.message : String(error)} (${origin} in ${entryPath}; `
            + 'rename the export or stop registering the same name in setup)',
            { cause: error },
          );
        }
      }
    }
    scope.seal();

    const discoveredFeatures = await scanConventionCapabilityFeatures(node.package.root);
    const mergedCapabilityGraph = mergePluginCapabilityGraph(declaredCapabilityGraph, discoveredFeatures);
    const hasCapabilityGraph =
      declaredCapabilityGraph !== undefined ||
      (mergedCapabilityGraph.features !== undefined &&
        Object.keys(mergedCapabilityGraph.features).length > 0);

    this.tree.set(node.id, Object.freeze({
      id: node.id,
      instanceKey: node.instanceKey,
      packageName: node.package.name,
      packageRoot: node.package.root,
      ...(typeof node.package.packageJson.version === 'string' ? { packageVersion: node.package.packageJson.version } : {}),
      parent: node.parent,
      children: Object.freeze(node.children.map((child) => child.id)),
      metadata,
      ...(configSchema ? { configSchema } : {}),
      ...(configUpdate ? { configUpdate } : {}),
      ...(messageTemplates === false ? { messageTemplates } : {}),
      ...(hasCapabilityGraph ? { capabilityGraph: mergedCapabilityGraph } : {}),
    }));
    this.config.set(node.id, config);
    this.resources.set(node.id, scope.snapshot());
  }

  #registerSetupCapability<TDefinition>(
    node: PluginGraphNode,
    manifest: ZhinPluginManifest,
    feature: FeatureId | string,
    localName: string,
    definition: TDefinition,
  ): void {
    const featureName = featureId(String(feature));
    const id = capabilityId(node.id, featureName, localName);
    if (this.#setupCapabilities.has(id)) {
      throw new Error(`Duplicate setup Capability: ${id}`);
    }
    this.#setupCapabilities.set(id, Object.freeze({
      id,
      owner: node.id,
      feature: featureName,
      localName,
      // Root resource installers also register here, so an entry-less Plugin attributes them to its manifest.
      source: resolve(node.package.root, manifest.entry ?? 'package.json'),
      definition,
    }));
  }

  synchronizeTree(node: PluginGraphNode): void {
    const current = this.tree.get(node.id);
    if (!current) throw new Error(`Missing Plugin tree node: ${node.id}`);
    this.tree.set(node.id, Object.freeze({
      ...current,
      instanceKey: node.instanceKey,
      packageName: node.package.name,
      packageRoot: node.package.root,
      parent: node.parent,
      children: Object.freeze(node.children.map((child) => child.id)),
    }));
    for (const child of node.children) this.synchronizeTree(child);
  }

  createdScopeDisposers(): readonly (readonly [PluginId, Dispose])[] {
    return this.#created.map((owner) => {
      const scope = this.scopes.get(owner);
      if (!scope) throw new Error(`Missing created Scope: ${owner}`);
      return [owner, () => scope.disposers.dispose()] as const;
    });
  }

  bindCandidateSnapshot(snapshot: RuntimeSnapshot): void {
    if (snapshot.generation !== this.generation || this.#candidateSnapshot) {
      throw new Error('Candidate snapshot does not match this Plugin assembly');
    }
    this.#candidateSnapshot = snapshot;
  }

  generationHandoff(): GenerationHandoff | undefined {
    return this.#handoffs.seal();
  }

  setupCapabilities(): readonly Readonly<SetupCapabilityRegistration>[] {
    return Object.freeze([...this.#setupCapabilities.values()]);
  }

  /** Root resources are process-owned; every Plugin Scope receives an owner-bound facade. */
  private installOwnerScopedHosts(scope: Scope, owner: PluginId): void {
    const root = this.scopes.get(rootPluginId());
    if (!root) throw new Error('Missing root resource scope');
    // A retired subtree must close its facades even when the parent remains active.
    const admission = createGenerationAdmissionGate();
    if (root.has(outboundRootHostToken)) {
      scope.provide(outboundHostToken, new PluginOutboundHost(owner, root.use(outboundRootHostToken), admission));
    }
    const database = root.has(databaseRootHostToken)
      ? root.use(databaseRootHostToken)
      : undefined;
    if (database) {
      scope.provide(
        databaseHostToken,
        new PluginDatabaseHost(owner, database, admission),
      );
    }
    const schedule = root.has(scheduleRootHostToken)
      ? root.use(scheduleRootHostToken)
      : undefined;
    if (schedule) {
      scope.provide(
        scheduleHostToken,
        new PluginScheduleHost(owner, schedule, admission),
      );
    }
  }
}

const rootGenerationAdmissionToken = createToken<GenerationAdmissionGate>(
  'zhin.runtime.root-generation-admission',
);

interface ModuleNamespace {
  readonly default?: unknown;
  readonly [key: string]: unknown;
}

/** Brands always discovered from entry exports, even before a Feature root is mounted. */
const BRAND_TO_FEATURE_ID: Readonly<Record<string, string>> = Object.freeze({
  'zhin.command/1': 'zhin.command',
  'zhin.handler/1': 'zhin.handler',
  'zhin.middleware/1': 'zhin.middleware',
  'zhin.component/1': 'zhin.component',
  'zhin.schedule/1': 'zhin.schedule',
});

/** A capability declared by the entry module: a named export or a (legacy) top-level helper call. */
interface EntryCapability extends CollectedCapabilityEntry {
  /** The export name, when the capability came from a named export. */
  readonly exportName?: string;
}

/**
 * Maps a definition brand to its Feature: the built-in IM brands above, and any other
 * `zhin.<feature>/<version>` brand whose Feature is mounted for this Plugin (for example
 * `zhin.agent-tool/1` when the Agent tool Feature is installed). Unknown brands are ignored.
 */
function featureForBrand(
  brand: string,
  mounted: (feature: string) => boolean,
  requireMounted: boolean,
): string | undefined {
  const known = BRAND_TO_FEATURE_ID[brand];
  // Without a Plugin definition the built-in brands are the module's whole content (legacy
  // behaviour); next to `definePlugin` an export for a Feature the Plugin does not mount is
  // just a reusable value, not a capability.
  if (known) return !requireMounted || mounted(known) ? known : undefined;
  const feature = /^(zhin\.[a-z][a-z0-9.-]*)\/\d+$/u.exec(brand)?.[1];
  return feature !== undefined && mounted(feature) ? feature : undefined;
}

function resolvePluginModule(
  mod: ModuleNamespace | undefined,
  ambientEntries: readonly CollectedCapabilityEntry[],
  packageName: string,
  mounted: (feature: string) => boolean,
): { readonly definition: PluginDefinition | undefined; readonly capabilities: readonly EntryCapability[] } {
  let definition: PluginDefinition | undefined;
  if (mod && typeof mod === 'object') {
    const defaultExport = mod.default as PluginDefinition | undefined;
    if (defaultExport && typeof defaultExport === 'object' && typeof defaultExport.name === 'string') {
      definition = defaultExport;
    }
  }
  const collected: EntryCapability[] = [];
  const recordedDefs = new Set<unknown>();
  const recordedKeys = new Set<string>();
  for (const entry of ambientEntries) {
    const key = `${entry.featureId}\0${entry.name}`;
    if (recordedKeys.has(key)) continue;
    recordedKeys.add(key);
    recordedDefs.add(entry.definition);
    collected.push(entry);
  }
  if (mod && typeof mod === 'object') {
    for (const [exportName, value] of Object.entries(mod)) {
      if (exportName === 'default') continue;
      if (!value || typeof value !== 'object' || !('$feature' in value)) continue;
      const brand = (value as { readonly $feature?: unknown }).$feature;
      if (typeof brand !== 'string') continue;
      const feature = featureForBrand(brand, mounted, definition !== undefined);
      if (!feature) continue;
      if (recordedDefs.has(value)) continue;
      const localName = normalizeExportCapabilityName(exportName);
      const key = `${feature}\0${localName}`;
      if (recordedKeys.has(key)) continue;
      recordedKeys.add(key);
      recordedDefs.add(value);
      collected.push(Object.freeze({ featureId: feature, name: localName, definition: value, exportName }));
    }
  }
  if (!definition && collected.length > 0) {
    definition = definePlugin({ name: deriveEntrylessPluginName(packageName) });
  }
  return { definition, capabilities: Object.freeze(collected) };
}

function normalizeExportCapabilityName(exportName: string): string {
  return exportName
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/_/g, '-')
    .toLowerCase();
}

function entrylessPluginDefinition(packageName: string): PluginDefinition {
  return Object.freeze({ name: deriveEntrylessPluginName(packageName) });
}

function mergePluginMetadata(
  manifest: ZhinPluginManifest,
  code: PluginDefinition['metadata'],
  owner: PluginId,
): PluginDefinition['metadata'] {
  for (const key of ['displayName', 'displayNameI18n', 'icon'] as const) {
    if (manifest.metadata?.[key] !== undefined && code?.[key] !== undefined) {
      throw new TypeError(`Plugin ${owner} declares metadata.${key} in both manifest and code`);
    }
  }
  return manifest.metadata || code ? Object.freeze({ ...code, ...manifest.metadata }) : undefined;
}
