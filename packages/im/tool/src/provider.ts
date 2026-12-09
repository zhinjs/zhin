import { dirname, join } from 'node:path';
import { featureId } from '@zhin.js/plugin-runtime';
import { capture, captured, defineFeatureProvider, directoryModules, type DiscoveredSource, type DiscoveryContext, type SourceConvention } from '@zhin.js/feature-kit';
import { defineAgentTool, parseAgentToolDefinition } from './definition.js';
import { ToolIndex } from './tool-index.js';

export const toolFeatureId = featureId('zhin.agent-tool');

const baseToolDirectoryConvention = directoryModules({
  id: 'tool-directories',
  layouts: [
    {
      segments: ['tools', capture('tool', 'identifier')],
      localName: (values) => captured(values, 'tool'),
    },
    {
      segments: ['agents', capture('agent'), 'tools', capture('tool', 'identifier')],
      localName: (values) => `agent/${captured(values, 'agent')}/${captured(values, 'tool')}`,
    },
    {
      segments: ['skills', capture('skill'), 'tools', capture('tool', 'identifier')],
      localName: (values) => `skill/${captured(values, 'skill')}/${captured(values, 'tool')}`,
    },
    {
      segments: [
        'agents', capture('agent'), 'skills', capture('skill'),
        'tools', capture('tool', 'identifier'),
      ],
      localName: (values) => `agent/${captured(values, 'agent')}/skill/${captured(values, 'skill')}/${captured(values, 'tool')}`,
    },
  ],
});

/**
 * Supports optional colocated `tool.json` manifest for deferred/lazy tool loading:
 * when present, startup parses only the lightweight JSON metadata and defers `loadModule(source)`
 * until the tool's `execute()` is actually invoked for the first time.
 */
const lazyAwareToolConvention: SourceConvention = {
  id: baseToolDirectoryConvention.id,
  discover: (context) => baseToolDirectoryConvention.discover(context),
  async load(source: DiscoveredSource, context: DiscoveryContext) {
    const dir = dirname(source.source);
    const manifestPath = join(dir, 'tool.json');
    const hasManifest = source.relatedSources?.includes(manifestPath) === true;
    if (hasManifest) {
      try {
        const raw = await context.host.readText(manifestPath);
        const manifest = JSON.parse(raw) as Record<string, unknown>;
        if (manifest && typeof manifest === 'object' && typeof manifest.description === 'string') {
          let loadedExecute: ((input: unknown, ctx: unknown) => Promise<unknown> | unknown) | undefined;
          let loading: Promise<(input: unknown, ctx: unknown) => Promise<unknown> | unknown> | undefined;
          return defineAgentTool({
            ...(manifest as Parameters<typeof defineAgentTool>[0]),
            async execute(input: unknown, execContext: unknown) {
              if (!loadedExecute) {
                loading ??= context.host.loadModule<{ default?: { execute?: (i: unknown, c: unknown) => unknown } }>(source.source)
                  .then((mod) => {
                    const fn = mod.default?.execute;
                    if (typeof fn !== 'function') {
                      throw new TypeError(`Lazy tool ${source.source} default export does not define execute()`);
                    }
                    loadedExecute = fn;
                    return fn;
                  })
                  .catch((err) => {
                    loading = undefined;
                    throw err;
                  });
                loadedExecute = await loading;
              }
              return loadedExecute(input, execContext);
            },
          });
        }
      } catch {
        // Fall back to eager module load when tool.json is absent or malformed.
      }
    }
    return baseToolDirectoryConvention.load(source, context);
  },
};

const toolFeature = defineFeatureProvider({
  protocol: 1,
  id: toolFeatureId,
  authoring: {
    setupMethod: 'addTool',
    conventions: [lazyAwareToolConvention],
    validate: parseAgentToolDefinition,
  },
  runtime: {
    project(slots, context) {
      return { value: new ToolIndex(slots, context.snapshot) };
    },
  },
});

export { toolFeature };
export default toolFeature;
