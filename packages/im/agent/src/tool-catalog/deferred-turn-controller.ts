import {
  addSkillToSnapshot,
  getLoadedToolNamesInLoadOrder,
  touchToolInSnapshot,
  touchToolsInSnapshot,
  type AgentTool,
  type DeferredToolSessionSnapshot,
} from '@zhin.js/ai';
import type { Tool, ToolResult } from '@zhin.js/core';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { SkillRegistry } from '../resource-hub/skill-registry.js';
import type { SkillInstructionSource } from '../skill/skill-instruction-reader.js';
import { catalogToolByName, discoverInCatalog, type DiscoverKind } from './tool-catalog.js';
import { DISCOVER_SCHEMA_LIMIT, type ToolCatalogItem } from './types.js';

export const TOOLS_MUTATED_MARKER = '__zhin_tools_mutated__';

export interface DeferredTurnControllerOptions {
  readonly sessionId: string;
  readonly platform?: string;
  readonly catalog: readonly ToolCatalogItem[];
  readonly skillRegistry: SkillRegistry | null;
  readonly snapshot: DeferredToolSessionSnapshot;
  readonly maxLoadedPerSession: number;
  /** Always-loaded tools: never recorded in the session snapshot, so they never count against or get evicted by `maxLoadedPerSession`. */
  readonly pinnedTools?: ReadonlySet<string>;
  readonly discoverTopK: number;
  readonly persistSnapshot: (snapshot: DeferredToolSessionSnapshot) => Promise<void>;
  readonly onSkillLoaded?: (name: string, instructions: string, toolNames: string[]) => void;
  readonly skillInstructions: SkillInstructionSource;
}

export interface DeferredTurnController {
  readonly tools: readonly Tool[];
  snapshot(): DeferredToolSessionSnapshot;
  loadedToolNames(): string[];
  tool(name: string): AgentTool | undefined;
  /** Load a catalog tool into the session. Returns false when the name is not in this turn's catalog. */
  load(name: string): Promise<boolean>;
  fork(): DeferredTurnController;
}

const activeController = new AsyncLocalStorage<DeferredTurnController>();

export function runWithDeferredTurnController<TResult>(
  controller: DeferredTurnController,
  operation: () => Promise<TResult>,
): Promise<TResult> {
  return activeController.run(controller, operation);
}

const MEMORY_HINT_KEYWORDS = ['memory', 'remember', 'recall', 'store', '记忆', '记住', '记下', '回忆', '备忘'];
const MEMORY_FALLBACK_HINT =
  'No matches. 语义记忆工具未启用（需配置 ai.memory.semantic.enabled: true）。'
  + '可使用 write_file 将信息写入 data/memory/sessions/…/MEMORY.md 作为文件记忆替代。';

function formatDiscoverResults(items: ReturnType<typeof discoverInCatalog>, query?: string): string {
  if (items.length === 0) {
    if (query && MEMORY_HINT_KEYWORDS.some(keyword => query.toLowerCase().includes(keyword))) {
      return MEMORY_FALLBACK_HINT;
    }
    return 'No matches.';
  }
  return items.map(item => `- [${item.kind}] ${item.name}: ${item.brief}`).join('\n');
}

function schemaSummary(item: ToolCatalogItem): string {
  return `Loaded tool "${item.name}". Use its tool definition for arguments.`;
}

export function createDeferredTurnController(
  options: DeferredTurnControllerOptions,
): DeferredTurnController {
  let currentSnapshot = structuredClone(options.snapshot);
  const catalog = [...options.catalog];
  const byName = catalogToolByName(catalog);

  const persist = async (next: DeferredToolSessionSnapshot): Promise<void> => {
    currentSnapshot = next;
    await options.persistSnapshot(currentSnapshot);
  };

  const isPinned = (name: string): boolean => options.pinnedTools?.has(name) ?? false;

  const loadTool = async (name: string): Promise<ToolCatalogItem | undefined> => {
    const item = byName.get(name);
    if (!item) return undefined;
    if (!isPinned(name)) {
      await persist(touchToolInSnapshot(currentSnapshot, name, options.maxLoadedPerSession));
    }
    return item;
  };

  const loadSkillData = async (snapshot: DeferredToolSessionSnapshot, name: string) => {
    const result = await options.skillInstructions.read(name);
    if (result.status === 'missing') return undefined;
    const { instructions } = result;
    const toolNames = options.skillRegistry?.getByName(name)?.tools?.map(tool => tool.name) ?? [];
    let next = addSkillToSnapshot(snapshot, name);
    next = touchToolsInSnapshot(
      next,
      toolNames.filter(toolName => !isPinned(toolName)),
      options.maxLoadedPerSession,
    );
    return { next, instructions, toolNames };
  };

  const tools: Tool[] = [
    {
      name: 'discover',
      description: 'Search deferred tools and skills by query. kind: tool|skill|all (default all). Empty query returns platform-matched skills.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search query (user intent keywords)' },
          kind: { type: 'string', enum: ['tool', 'skill', 'all'], description: 'What to search (default all)' },
          mcp_server: { type: 'string', description: 'Filter tools by MCP server name' },
        },
      },
      source: 'builtin:agent',
      execute: async (args): Promise<ToolResult> => {
        const input = args as Record<string, unknown>;
        const kind = (typeof input.kind === 'string' ? input.kind : 'all') as DiscoverKind;
        const query = typeof input.query === 'string' ? input.query : '';
        const mcpServer = typeof input.mcp_server === 'string' ? input.mcp_server : undefined;
        return formatDiscoverResults(discoverInCatalog({
          query,
          kind,
          topK: options.discoverTopK,
          platform: options.platform,
          mcpServer,
          skillRegistry: options.skillRegistry,
          catalog,
        }), query);
      },
    },
    {
      name: 'load_tool',
      description: 'Load a deferred tool schema into this turn so it can be called.',
      parameters: {
        type: 'object',
        properties: { name: { type: 'string', description: 'Tool name from discover results' } },
        required: ['name'],
      },
      source: 'builtin:agent',
      execute: async (args): Promise<ToolResult> => {
        const name = String((args as Record<string, unknown>).name);
        const item = await loadTool(name);
        if (!item) return `Tool "${name}" not found in catalog.`;
        return `${schemaSummary(item)}\n${TOOLS_MUTATED_MARKER}`;
      },
    },
    {
      name: 'load_skill',
      description: 'Load full skill instructions and unlock associated tools for this turn.',
      parameters: {
        type: 'object',
        properties: { name: { type: 'string', description: 'Skill name from discover results' } },
        required: ['name'],
      },
      source: 'builtin:agent',
      execute: async (args): Promise<ToolResult> => {
        const name = String((args as Record<string, unknown>).name);
        const loaded = await loadSkillData(currentSnapshot, name);
        if (!loaded) return `Skill '${name}' not found. Check skills/ directory.`;
        await persist(loaded.next);
        options.onSkillLoaded?.(name, loaded.instructions, loaded.toolNames);
        const unlock = loaded.toolNames.length > 0 ? `\nUnlocked tools: ${loaded.toolNames.join(', ')}` : '';
        return `${loaded.instructions}${unlock}\n${TOOLS_MUTATED_MARKER}`;
      },
    },
    {
      name: 'use_capability',
      description: 'Search and/or load deferred tools and skills in one step.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search query (optional)' },
          ids: { type: 'array', items: { type: 'string' }, description: 'Tool or skill names to load directly' },
          kind: { type: 'string', enum: ['tool', 'skill', 'all'], description: 'What to search or load (default all)' },
        },
      },
      source: 'builtin:agent',
      execute: async (args): Promise<ToolResult> => {
        const input = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>;
        const kind = (input.kind === 'tool' || input.kind === 'skill' ? input.kind : 'all') as DiscoverKind;
        const query = typeof input.query === 'string' ? input.query.trim() : '';
        const ids = Array.isArray(input.ids)
          ? [...new Set(input.ids.map(item => String(item ?? '').trim()).filter(Boolean))]
          : [];
        let nextSnapshot = structuredClone(currentSnapshot);
        const loadedNow = new Set(getLoadedToolNamesInLoadOrder(nextSnapshot));
        const skillsNow = new Set(nextSnapshot.loadedSkills);
        const toTouch: string[] = [];
        const readyTools: string[] = [];
        const skillOutputs: { name: string; instructions: string; toolNames: string[] }[] = [];
        const missingIds: string[] = [];
        let mutated = false;

        const stageTool = (name: string): void => {
          if (!byName.has(name)) return;
          if (isPinned(name)) {
            readyTools.push(name);
            return;
          }
          if (!toTouch.includes(name)) toTouch.push(name);
          if (!loadedNow.has(name)) {
            loadedNow.add(name);
            mutated = true;
          } else if (!readyTools.includes(name)) {
            readyTools.push(name);
          }
        };

        for (const id of ids) {
          if (kind !== 'skill' && byName.has(id)) {
            stageTool(id);
            continue;
          }
          if (kind !== 'tool') {
            const loaded = await loadSkillData(nextSnapshot, id);
            if (loaded) {
              nextSnapshot = loaded.next;
              if (!skillsNow.has(id)) {
                skillsNow.add(id);
                mutated = true;
              }
              for (const toolName of loaded.toolNames) {
                if (!isPinned(toolName) && !loadedNow.has(toolName)) {
                  loadedNow.add(toolName);
                  mutated = true;
                }
              }
              skillOutputs.push({ name: id, instructions: loaded.instructions, toolNames: loaded.toolNames });
              continue;
            }
          }
          missingIds.push(id);
        }

        let listing = '';
        if (query || ids.length === 0) {
          const matches = discoverInCatalog({
            query,
            kind,
            topK: options.discoverTopK,
            platform: options.platform,
            skillRegistry: options.skillRegistry,
            catalog,
          });
          if (matches.length > 0) {
            listing = formatDiscoverResults(matches, query);
            const toolMatches = matches.filter(item => item.kind === 'tool');
            const skillMatches = matches.filter(item => item.kind === 'skill');
            for (const item of toolMatches.slice(0, DISCOVER_SCHEMA_LIMIT)) {
              stageTool(item.name);
            }
            if (ids.length === 0 && skillMatches.length > 0 && (kind === 'skill' || (toolMatches.length === 0 && skillMatches.length === 1))) {
              const targetSkill = skillMatches[0]!.name;
              if (!skillsNow.has(targetSkill)) {
                const loaded = await loadSkillData(nextSnapshot, targetSkill);
                if (loaded) {
                  nextSnapshot = loaded.next;
                  skillsNow.add(targetSkill);
                  mutated = true;
                  for (const toolName of loaded.toolNames) {
                    if (!isPinned(toolName) && !loadedNow.has(toolName)) {
                      loadedNow.add(toolName);
                      mutated = true;
                    }
                  }
                  skillOutputs.push({ name: targetSkill, instructions: loaded.instructions, toolNames: loaded.toolNames });
                }
              }
            }
          } else if (query && ids.length === 0) {
            listing = formatDiscoverResults([], query);
          }
        }

        if (toTouch.length > 0) {
          const prevLoaded = new Set(getLoadedToolNamesInLoadOrder(nextSnapshot));
          nextSnapshot = touchToolsInSnapshot(nextSnapshot, toTouch, options.maxLoadedPerSession);
          if (toTouch.some(name => !prevLoaded.has(name))) mutated = true;
        }

        if (mutated) {
          await persist(nextSnapshot);
          for (const skill of skillOutputs) {
            options.onSkillLoaded?.(skill.name, skill.instructions, skill.toolNames);
          }
        }

        const newlyLoadedTools = toTouch.filter(name => !readyTools.includes(name));
        const sections: string[] = [];
        if (listing) sections.push(listing);
        for (const skill of skillOutputs) {
          const unlock = skill.toolNames.length > 0 ? `\nUnlocked tools: ${skill.toolNames.join(', ')}` : '';
          sections.push(`${skill.instructions}${unlock}`);
        }
        if (newlyLoadedTools.length > 0) {
          sections.push(`Loaded: ${newlyLoadedTools.join(', ')}. Use their tool definitions for arguments.`);
        }
        if (readyTools.length > 0) {
          sections.push(`Ready: ${readyTools.join(', ')}.`);
        }
        if (missingIds.length > 0) {
          sections.push(`Not found: ${missingIds.join(', ')}.`);
        }
        if (sections.length === 0) return 'No matches.';
        return mutated ? `${sections.join('\n\n')}\n${TOOLS_MUTATED_MARKER}` : sections.join('\n\n');
      },
    },
  ];

  return Object.freeze({
    tools: Object.freeze(tools),
    snapshot: () => currentSnapshot,
    loadedToolNames: () => getLoadedToolNamesInLoadOrder(currentSnapshot),
    tool: (name: string) => byName.get(name)?.fullTool,
    load: async (name: string) => (await loadTool(name)) !== undefined,
    fork: () => createDeferredTurnController({
      ...options,
      snapshot: currentSnapshot,
      persistSnapshot: async () => undefined,
    }),
  });
}
