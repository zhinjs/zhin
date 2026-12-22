import { isDeepStrictEqual } from 'node:util';
import type { PluginId } from '@zhin.js/kernel';
import type { ZhinPluginManifest } from './manifest.js';
import type { FeatureRequirementNode, PluginGraphNode, ProjectGraph } from './project-graph.js';

export interface FeatureMount {
  readonly owner: PluginId;
  /** The mounted provider (`FeatureRequirementNode.key`: package root, `#name` for a named one). */
  readonly provider: string;
}

export interface TopologyTransactionPlan {
  readonly addedPluginRoots: readonly PluginId[];
  readonly removedPluginRoots: readonly PluginId[];
  readonly replacedPluginRoots: readonly PluginId[];
  readonly addedFeatures: readonly FeatureMount[];
  readonly removedFeatures: readonly FeatureMount[];
  /** Provider keys whose package or provider declaration changed. */
  readonly reloadedFeatureProviders: ReadonlySet<string>;
  readonly treeChanged: boolean;
  readonly featureOrderChanged: boolean;
  readonly changed: boolean;
}

/** Compiles two resolved graphs into the smallest safe topology transaction. */
export class TopologyTransactionPlanner {
  plan(previous: ProjectGraph, next: ProjectGraph): TopologyTransactionPlan {
    const previousNodes = indexGraph(previous);
    const nextNodes = indexGraph(next);
    const added = [...nextNodes.keys()].filter((id) => !previousNodes.has(id));
    const removed = [...previousNodes.keys()].filter((id) => !nextNodes.has(id));
    const replaced = [...nextNodes].flatMap(([id, node]) => {
      const old = previousNodes.get(id);
      return old && scopeContractChanged(old, node) ? [id] : [];
    });
    const addedPluginRoots = collapseRoots(added);
    const removedPluginRoots = collapseRoots(removed);
    const replacedPluginRoots = collapseRoots(replaced);
    const previousFeatures = featureMounts(previous);
    const nextFeatures = featureMounts(next);
    const addedFeatures = difference(nextFeatures, previousFeatures);
    const removedFeatures = difference(previousFeatures, nextFeatures);
    const reloadedFeatureProviders = changedFeatureProviders(previous, next);
    const treeChanged = childOrderChanged(previousNodes, nextNodes);
    const featureOrderChanged = !sameValues(
      previousFeatures.map(featureMountKey),
      nextFeatures.map(featureMountKey),
    );
    const changed = (
      addedPluginRoots.length > 0
      || removedPluginRoots.length > 0
      || replacedPluginRoots.length > 0
      || addedFeatures.length > 0
      || removedFeatures.length > 0
      || reloadedFeatureProviders.size > 0
      || treeChanged
      || featureOrderChanged
    );

    return Object.freeze({
      addedPluginRoots,
      removedPluginRoots,
      replacedPluginRoots,
      addedFeatures,
      removedFeatures,
      reloadedFeatureProviders,
      treeChanged,
      featureOrderChanged,
      changed,
    });
  }
}

export function graphNodes(graph: ProjectGraph): ReadonlyMap<PluginId, PluginGraphNode> {
  return indexGraph(graph);
}

export function graphOrder(graph: ProjectGraph): readonly PluginId[] {
  return Object.freeze([...indexGraph(graph).keys()]);
}

export function featureMounts(graph: ProjectGraph): readonly FeatureMount[] {
  const mounts: FeatureMount[] = [];
  for (const node of indexGraph(graph).values()) {
    for (const feature of node.features) {
      mounts.push(Object.freeze({
        owner: node.id,
        provider: feature.key,
      }));
    }
  }
  return Object.freeze(mounts);
}

export function isWithin(plugin: PluginId, root: PluginId): boolean {
  return plugin === root || plugin.startsWith(`${root}/`);
}

export function collapseRoots(values: readonly PluginId[]): readonly PluginId[] {
  const sorted = [...new Set(values)].sort((left, right) => left.length - right.length);
  const roots: PluginId[] = [];
  for (const candidate of sorted) {
    if (!roots.some((root) => isWithin(candidate, root))) roots.push(candidate);
  }
  return Object.freeze(roots);
}

function indexGraph(graph: ProjectGraph): ReadonlyMap<PluginId, PluginGraphNode> {
  const nodes = new Map<PluginId, PluginGraphNode>();
  const visit = (node: PluginGraphNode): void => {
    nodes.set(node.id, node);
    for (const child of node.children) visit(child);
  };
  visit(graph.root);
  return nodes;
}

function scopeContractChanged(previous: PluginGraphNode, next: PluginGraphNode): boolean {
  const previousManifest = previous.package.packageJson.zhin as ZhinPluginManifest;
  const nextManifest = next.package.packageJson.zhin as ZhinPluginManifest;
  return (
    previous.parent !== next.parent
    || previous.instanceKey !== next.instanceKey
    || previous.package.root !== next.package.root
    || previous.package.name !== next.package.name
    || previousManifest.entry !== nextManifest.entry
    || previousManifest.runtime !== nextManifest.runtime
    || previousManifest.engine !== nextManifest.engine
    || !isDeepStrictEqual(previousManifest.metadata, nextManifest.metadata)
  );
}

function childOrderChanged(
  previous: ReadonlyMap<PluginId, PluginGraphNode>,
  next: ReadonlyMap<PluginId, PluginGraphNode>,
): boolean {
  for (const [id, node] of next) {
    const old = previous.get(id);
    if (!old) continue;
    const oldChildren = old.children.map((child) => child.id);
    const nextChildren = node.children.map((child) => child.id);
    if (!sameValues(oldChildren, nextChildren)) return true;
  }
  return false;
}

function changedFeatureProviders(
  previous: ProjectGraph,
  next: ProjectGraph,
): ReadonlySet<string> {
  const previousProviders = featureProviders(previous);
  const result = new Set<string>();
  for (const [key, requirement] of featureProviders(next)) {
    const old = previousProviders.get(key);
    if (!old) continue;
    if (
      old.package.name !== requirement.package.name
      || old.provider.entry !== requirement.provider.entry
      || old.package.packageJson.zhin.engine !== requirement.package.packageJson.zhin.engine
      || old.provider.featureApi !== requirement.provider.featureApi
    ) result.add(key);
  }
  return result;
}

function featureProviders(graph: ProjectGraph): ReadonlyMap<string, FeatureRequirementNode> {
  const providers = new Map<string, FeatureRequirementNode>();
  for (const node of indexGraph(graph).values()) {
    for (const feature of node.features) providers.set(feature.key, feature);
  }
  return providers;
}

function difference(
  left: readonly FeatureMount[],
  right: readonly FeatureMount[],
): readonly FeatureMount[] {
  const rightKeys = new Set(right.map(featureMountKey));
  return Object.freeze(left.filter((mount) => !rightKeys.has(featureMountKey(mount))));
}

function featureMountKey(mount: FeatureMount): string {
  return `${mount.owner}\0${mount.provider}`;
}

function sameValues(left: readonly unknown[], right: readonly unknown[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}
