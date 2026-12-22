import { commandFeatureId, isCommandIndex } from '@zhin.js/command';
import { componentFeatureId, isComponentIndex } from '@zhin.js/component';
import { isMiddlewareIndex, middlewareFeatureId } from '@zhin.js/middleware';
import type { PromptSectionIndex } from '@zhin.js/agent/feature/prompt-section';
import { featureId, normalizeDeliveryTarget, type PluginId, type RuntimeSnapshot } from '@zhin.js/kernel';
import { component, OutboundRenderer } from '@zhin.js/core/runtime';
import type { ConsoleIntrospectionOwner } from '@zhin.js/console';
import { displayConsolePath } from './display-path.js';

/**
 * Owning plugin of a capability row (#1250): the instance key and package of `owner` in this
 * generation's plugin tree. Empty when the owner is unknown, so the fields stay optional.
 */
export function introspectionOwner(
  snapshot: RuntimeSnapshot | undefined,
  owner: PluginId | string | undefined,
): ConsoleIntrospectionOwner {
  if (owner === undefined) return {};
  const node = snapshot?.tree?.get(owner as PluginId);
  return {
    owner: String(owner),
    ...(node?.instanceKey ? { pluginInstance: node.instanceKey } : {}),
    ...(node?.packageName ? { pluginPackage: node.packageName } : {}),
  };
}

export function listGenerationCommands(
  snapshot: RuntimeSnapshot | undefined,
  projectRoot: string,
): readonly Record<string, unknown>[] {
  const index = snapshot?.projections.get(commandFeatureId);
  if (!isCommandIndex(index)) return [];
  return index.list().map((command) => ({
    pattern: command.name,
    desc: command.description ?? '',
    plugin: displayConsolePath(command.source, projectRoot),
    ...introspectionOwner(snapshot, command.owner),
    parameters: command.parameters.map((parameter) => ({
      name: parameter.name,
      type: parameter.type,
      required: parameter.required,
      optional: parameter.optional ?? !parameter.required,
      rest: parameter.rest ?? false,
      description: parameter.description ?? '',
      ...(parameter.defaultValue === undefined
        ? {}
        : typeof parameter.defaultValue === 'function'
          ? { default: '<dynamic>', defaultKind: 'dynamic' }
          : { default: parameter.defaultValue, defaultKind: 'literal' }),
    })),
    aliases: command.alias ?? [],
    permissions: command.permit ?? [],
    shortcuts: command.shortcut ?? [],
  }));
}

export function listGenerationMiddlewares(
  snapshot: RuntimeSnapshot | undefined,
  projectRoot: string,
): readonly Record<string, unknown>[] {
  const index = snapshot?.projections.get(middlewareFeatureId);
  if (!isMiddlewareIndex(index)) return [];
  return index.list().map((middleware) => ({
    name: middleware.name,
    ...introspectionOwner(snapshot, middleware.owner),
    owner: String(middleware.owner),
    phase: middleware.phase,
    target: middleware.target,
    order: middleware.order,
    source: displayConsolePath(middleware.source, projectRoot),
  }));
}

export function listGenerationComponents(
  snapshot: RuntimeSnapshot | undefined,
  projectRoot: string,
): readonly Record<string, unknown>[] {
  const index = snapshot?.projections.get(componentFeatureId);
  if (!isComponentIndex(index)) return [];
  return index.list().map((component) => ({
    name: component.name,
    ...introspectionOwner(snapshot, component.owner),
    owner: String(component.owner),
    source: displayConsolePath(component.source, projectRoot),
    ...(component.previewProps === undefined ? {} : { previewProps: component.previewProps }),
  }));
}

export async function renderGenerationComponent(
  snapshot: RuntimeSnapshot | undefined,
  input: Readonly<{
    requester: string;
    name: string;
    props: unknown;
    signal: AbortSignal;
  }>,
): Promise<unknown> {
  const index = snapshot?.projections.get(componentFeatureId);
  if (!snapshot || !isComponentIndex(index)) throw new Error('Component Runtime 未就绪');
  return new OutboundRenderer().render(component(input.name, input.props), {
    requester: input.requester as PluginId,
    snapshot: snapshot,
    ...{ signal: input.signal },
  });
}

export async function previewGenerationComponentDelivery(
  snapshot: RuntimeSnapshot | undefined,
  input: Readonly<{ requester: string; name: string; props: unknown; target: unknown; signal: AbortSignal }>,
) {
  if (!snapshot) throw new Error('Component Runtime 未就绪');
  const target = normalizeDeliveryTarget(input.target);
  const result = await new OutboundRenderer().preview(component(input.name, input.props), {
    requester: input.requester as PluginId,
    snapshot: snapshot,
    conversation: target,
    ...{ signal: input.signal },
  });
  return { output: result.payload, rendering: result.rendering, generation: snapshot.generation,
    note: 'Endpoint projection only; preview does not run outbound middleware, send messages or activate buttons.' };
}

export function listGenerationTools(
  snapshot: RuntimeSnapshot | undefined,
  projectRoot: string,
): readonly Record<string, unknown>[] {
  const tools = new Map<string, Record<string, unknown>>();
  if (!snapshot) return [];
  for (const [feature, projection] of snapshot.projections) {
    if (!String(feature).includes('tool') || !isToolIndexLike(projection)) continue;
    for (const tool of projection.list()) {
      if (tool.hidden) continue;
      tools.set(tool.name, {
        name: tool.name,
        source: displayConsolePath(tool.source, projectRoot),
        description: tool.description ?? '',
        ...introspectionOwner(snapshot, tool.owner),
      });
    }
  }
  return [...tools.values()];
}

/**
 * The Prompt Section Feature ships with the optional `@zhin.js/agent`, so the instance must not
 * import its runtime values: it reads the projection by the provider's Feature id and brand
 * (`promptSectionFeatureId` / `isPromptSectionIndex` in `@zhin.js/agent/feature/prompt-section`).
 */
const promptSectionFeatureId = featureId('zhin.agent-prompt-section');

function isPromptSectionIndex(value: unknown): value is PromptSectionIndex {
  return !!value && typeof value === 'object'
    && (value as { readonly $projection?: unknown }).$projection === 'zhin.prompt-section-index/1';
}

/** Content-free Prompt Section catalog; prompt text never crosses this seam. */
export function listGenerationPromptSections(
  snapshot: RuntimeSnapshot | undefined,
  projectRoot: string,
): readonly Readonly<Record<string, unknown>>[] {
  const projection = snapshot?.projections.get(promptSectionFeatureId);
  if (!isPromptSectionIndex(projection)) return [];
  return Object.freeze(projection.list().map((section) => Object.freeze({
    name: section.name,
    qualifiedName: section.qualifiedName,
    title: section.title,
    ...introspectionOwner(snapshot, section.owner),
    owner: String(section.owner),
    layer: section.layer,
    order: section.order,
    retention: section.retention,
    ...(section.maxChars === undefined ? {} : { maxChars: section.maxChars }),
    profiles: [...section.profiles],
    ...(section.platforms ? { platforms: [...section.platforms] } : {}),
    source: displayConsolePath(section.source, projectRoot),
    generation: section.generation,
    contentChars: section.content.length,
  })));
}

function isToolIndexLike(value: unknown): value is {
  list(): { name: string; description?: string; source: string; hidden?: boolean; owner?: PluginId }[];
} {
  return !!value && typeof value === 'object'
    && typeof (value as { list?: unknown }).list === 'function';
}
