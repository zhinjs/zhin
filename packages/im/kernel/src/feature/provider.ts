import type { CapabilitySlot } from '../capability.js';
import type { Dispose } from '../dispose.js';
import type { FeatureId, PluginId } from '../identity.js';
import type { GenerationHandoffParticipant } from '../handoff.js';
import type { RuntimeSnapshot } from '../snapshot.js';
import type { Token } from '../token.js';

export type SourceTarget = 'server' | 'client';

export interface DiscoveredSource {
  readonly localName: string;
  readonly source: string;
  /** Supporting files whose change must invalidate the same Capability slot. */
  readonly relatedSources?: readonly string[];
  readonly target: SourceTarget;
}

export interface DirectoryEntry {
  readonly name: string;
  readonly kind: 'file' | 'directory';
}

export interface DiscoveryHost {
  list(directory: string): Promise<readonly DirectoryEntry[]>;
  loadModule<T = unknown>(source: string): Promise<T>;
  /** Loads a build artifact for browser code without executing that code in Node. */
  loadClientModule?<T = unknown>(
    source: string,
    request: ClientModuleRequest,
  ): Promise<T>;
  readText(source: string): Promise<string>;
}

export interface ClientModuleRequest {
  readonly feature: FeatureId;
  readonly owner: PluginId;
  readonly localName: string;
}

export interface DiscoveryContext {
  readonly owner: PluginId;
  readonly packageRoot: string;
  readonly host: DiscoveryHost;
}

export interface LoadContext extends DiscoveryContext {}

export interface ValidationContext {
  readonly owner: PluginId;
  readonly feature: FeatureId;
  readonly localName: string;
  readonly source: string;
}

export interface SourceConvention {
  readonly id: string;
  discover(context: DiscoveryContext): AsyncIterable<DiscoveredSource>;
  load(source: DiscoveredSource, context: LoadContext): Promise<unknown>;
}

export interface FeatureAuthoring<TDefinition> {
  readonly conventions: readonly SourceConvention[];
  /** Optional setup-context shortcut, for example `addCommand`. */
  readonly setupMethod?: string;
  /** Optional normalizer for setup-context shorthand arguments (e.g. bare functions). */
  readonly normalizeSetupArgs?: (...args: unknown[]) => unknown;
  validate(value: unknown, context: ValidationContext): TDefinition;
}

export interface ProjectionContext {
  /** Exact-token, Feature-scoped Host resource, available only during projection and excluded from snapshots. */
  featureResource?<T>(token: Token<T>): T | undefined;
  readonly snapshot: RuntimeSnapshot;
  readonly signal: AbortSignal;
}

export interface FeatureProjection<T> {
  readonly value: T;
  readonly dispose?: Dispose;
  /** Participates in the generation transaction without opening admission in prepare. */
  readonly handoff?: GenerationHandoffParticipant;
}

export interface FeatureRuntime<TDefinition, TProjection> {
  /** Prepare an immutable config-only facade sharing the previous projection's lifetime.
   * Requires retain: 'when-owner-unchanged'; a facade cannot outlive its shared projection.
   * undefined rejects retaining these owners; ordinary subtree rebuilding remains authoritative.
   */
  prepareConfigUpdate?(
    previous: TProjection,
    context: ProjectionContext,
    changedOwners: readonly PluginId[],
  ): TProjection | undefined | Promise<TProjection | undefined>;
  /**
   * Opt in only for projections that can share external resources across a
   * generation replacement without capturing another owner's old snapshot.
   * The default is to rebuild. Changed slots rebuild; owner config changes may
   * retain a facade only when their declared prepareConfigUpdate is accepted.
   */
  readonly retain?: 'when-owner-unchanged';
  project(
    slots: readonly Readonly<CapabilitySlot<TDefinition>>[],
    context: ProjectionContext,
  ): FeatureProjection<TProjection> | Promise<FeatureProjection<TProjection>>;
}

export interface FeatureBuildAdapter {
  plan(sources: readonly DiscoveredSource[]): readonly BuildArtifact[];
}

export interface BuildArtifact {
  readonly source: string;
  readonly target: SourceTarget;
  readonly output: string;
}

export interface FeatureProvider<TDefinition = unknown, TProjection = unknown> {
  readonly protocol: 1;
  readonly id: FeatureId;
  readonly authoring: FeatureAuthoring<TDefinition>;
  readonly runtime: FeatureRuntime<TDefinition, TProjection>;
  readonly build?: FeatureBuildAdapter;
}

export function defineFeatureProvider<TDefinition, TProjection>(
  provider: FeatureProvider<TDefinition, TProjection>,
): Readonly<FeatureProvider<TDefinition, TProjection>> {
  if (provider.protocol !== 1) {
    throw new TypeError(`Unsupported Feature provider protocol: ${provider.protocol}`);
  }
  if (provider.runtime.retain !== undefined && provider.runtime.retain !== 'when-owner-unchanged') {
    throw new TypeError('Unsupported Feature runtime retention policy');
  }
  if (provider.runtime.prepareConfigUpdate !== undefined && provider.runtime.retain !== 'when-owner-unchanged') {
    throw new TypeError("Feature prepareConfigUpdate requires retain: 'when-owner-unchanged'");
  }
  const conventionIds = new Set<string>();
  for (const convention of provider.authoring.conventions) {
    if (conventionIds.has(convention.id)) {
      throw new TypeError(`Duplicate convention ${convention.id} in ${provider.id}`);
    }
    conventionIds.add(convention.id);
  }
  if (
    provider.authoring.setupMethod !== undefined
    && !/^add[A-Z][a-zA-Z0-9]*$/.test(provider.authoring.setupMethod)
  ) {
    throw new TypeError(`Invalid Feature setup method: ${provider.authoring.setupMethod}`);
  }
  return Object.freeze({
    ...provider,
    authoring: Object.freeze({
      ...provider.authoring,
      conventions: Object.freeze([...provider.authoring.conventions]),
    }),
    runtime: Object.freeze({ ...provider.runtime }),
  });
}
