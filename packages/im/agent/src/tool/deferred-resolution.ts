import { type AgentTool, type HarnessProfile, type LlmTool, getLoadedToolNamesInLoadOrder, addSkillToSnapshot, touchToolsInSnapshot, type DeferredToolSessionSnapshot } from '@zhin.js/ai';
import { resolveMcpConnectionFromToolName } from '@zhin.js/ai/mcp-qualified-name';
import { agentToolToLlmTool } from '../tool-bridge.js';
import {
  buildDeferredStats,
  buildToolCatalog,
  resolveDeferredApiTools,
} from '../tool-catalog/tool-catalog.js';
import { DEFERRED_META_TOOL_NAMES, type ToolCatalogItem } from '../tool-catalog/types.js';
import { resolveDeferredToolsConfig } from '../tool-catalog/resolve-config.js';
import type { ZhinAgentPrivate } from '../internal/agent-host.js';
import { createDeferredTurnController, type DeferredTurnController } from '../tool-catalog/deferred-turn-controller.js';
import { buildSkillInstructionReaderForAgent } from '../skill/skill-instruction-reader-factory.js';
export interface ResolvedToolsForTurn {
  tools: AgentTool[];
  catalog: ToolCatalogItem[];
  deferred: boolean;
  deferredStats?: string;
  sessionSnapshot: DeferredToolSessionSnapshot;
  controller?: DeferredTurnController;
}

function buildMcpServerMap(tools: AgentTool[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const tool of tools) {
    const connection = resolveMcpConnectionFromToolName(tool.name, tool.source);
    if (connection) map.set(tool.name, connection);
  }
  return map;
}

export async function resolveAgentToolsForTurn(
  agent: ZhinAgentPrivate,
  allTools: AgentTool[],
  sessionId: string,
  platform?: string,
): Promise<ResolvedToolsForTurn> {
  const deferredCfg = resolveDeferredToolsConfig(agent.config);
  const alwaysLoaded = new Set(deferredCfg.alwaysLoadedTools);
  const baseTools = allTools.filter(tool => !DEFERRED_META_TOOL_NAMES.has(tool.name));
  const mcpServerByTool = buildMcpServerMap(baseTools);

  const baseCatalog = buildToolCatalog({
    tools: baseTools,
    mcpServerByTool,
    alwaysLoaded,
  });

  let sessionSnapshot = await agent.contextRepository.getDeferredToolSnapshot(sessionId);
  let touched = false;
  const alwaysSkills = agent.skillSystem?.getAlwaysSkills()
    ?? agent.skillRegistry?.getAlwaysSkills?.()
    ?? [];
  if (alwaysSkills.length > 0) {
    for (const skill of alwaysSkills) {
      sessionSnapshot = addSkillToSnapshot(sessionSnapshot, skill.name);
      sessionSnapshot = touchToolsInSnapshot(
        sessionSnapshot,
        skill.tools.map(t => t.name).filter(name => !alwaysLoaded.has(name)),
        deferredCfg.maxLoadedPerSession,
      );
      touched = true;
    }
  }
  if (touched) {
    await persistDeferredToolSnapshot(agent, sessionId, sessionSnapshot);
  }
  const controller = createDeferredTurnController({
    sessionId,
    platform,
    catalog: baseCatalog,
    skillRegistry: agent.skillRegistry,
    snapshot: sessionSnapshot,
    maxLoadedPerSession: deferredCfg.maxLoadedPerSession,
    pinnedTools: alwaysLoaded,
    discoverTopK: deferredCfg.discoverTopK,
    persistSnapshot: async (snapshot) => {
      agent.deferred.lastSessionSnapshot = snapshot;
      await persistDeferredToolSnapshot(agent, sessionId, snapshot);
    },
    onSkillLoaded: (_name, instructions) => agent.appendActiveSkillsContext(instructions),
    skillInstructions: buildSkillInstructionReaderForAgent(agent),
  });
  const turnTools = [...baseTools, ...controller.tools as unknown as AgentTool[]];
  const catalog = buildToolCatalog({
    tools: turnTools,
    mcpServerByTool,
    alwaysLoaded,
  });
  const sessionLoaded = getLoadedToolNamesInLoadOrder(sessionSnapshot);
  const apiTools = resolveDeferredApiTools(catalog, alwaysLoaded, sessionLoaded);
  const deferredStats = buildDeferredStats(catalog, apiTools);

  agent.deferred.catalog = catalog.map(c => c.fullTool);

  return {
    tools: apiTools,
    catalog,
    deferred: true,
    deferredStats,
    sessionSnapshot,
    controller,
  };
}

export async function persistDeferredToolSnapshot(
  agent: ZhinAgentPrivate,
  sessionId: string,
  snapshot: DeferredToolSessionSnapshot,
): Promise<void> {
  await agent.contextRepository.setDeferredToolSnapshot(sessionId, snapshot);
}

export interface BuildLlmToolsOptions {
  /** @deprecated Protocol drivers translate deferred tools automatically based on vendor capabilities. */
  readonly nativeDeferredTools?: boolean;
  readonly catalog: readonly ToolCatalogItem[];
  readonly apiTools?: readonly AgentTool[];
  readonly alwaysLoaded: ReadonlySet<string>;
  readonly sessionLoadedNames: readonly string[];
  readonly harnessProfile?: HarnessProfile;
}

const TOOL_SEARCH_FALLBACK_NAMES = new Set(['discover', 'load_tool']);

/**
 * Builds one unified provider-agnostic `LlmTool[]` from the turn catalog.
 * Each tool carries semantic flags (`deferLoading` / `discoveryFallback`), and
 * each protocol driver translates them into its vendor-native format (e.g.
 * Anthropic `tool_search_tool_bm25` + `defer_loading`, or local `discover`/`load_tool`
 * fallback on protocols without server-side tool search).
 */
export function buildLlmToolsForProvider(input: BuildLlmToolsOptions): LlmTool[] {
  const { catalog, apiTools, alwaysLoaded, sessionLoadedNames, harnessProfile } = input;
  const toolOptions = harnessProfile ? { harnessProfile } : undefined;
  const apiByName = new Map((apiTools ?? []).map((t) => [t.name, t]));
  const eagerNames = new Set([
    ...alwaysLoaded,
    ...sessionLoadedNames,
    ...apiByName.keys(),
  ]);
  const hasDeferred = catalog.some((item) => item.source !== 'meta' && !eagerNames.has(item.name));
  // Request order is the cached prefix: `apiTools` order first (residents by name, then loaded tools in
  // load order), so loading a tool only appends. Catalog order would put it in front of the meta tools.
  const apiRank = new Map([...apiByName.keys()].map((name, index) => [name, index]));
  const rank = (item: ToolCatalogItem) => apiRank.get(item.name) ?? apiRank.size;
  const ordered = [...catalog].sort((left, right) => rank(left) - rank(right));
  const out: LlmTool[] = [];
  for (const item of ordered) {
    if (item.source === 'meta') {
      if (TOOL_SEARCH_FALLBACK_NAMES.has(item.name)) {
        if (hasDeferred) {
          const metaTool = apiByName.get(item.name) ?? item.fullTool;
          out.push({ ...agentToolToLlmTool(metaTool, toolOptions), discoveryFallback: true });
        }
      } else if (apiByName.has(item.name)) {
        out.push(agentToolToLlmTool(apiByName.get(item.name)!, toolOptions));
      }
      continue;
    }
    const eager = eagerNames.has(item.name);
    const sourceTool = (eager ? apiByName.get(item.name) : undefined) ?? item.fullTool;
    const base = agentToolToLlmTool(sourceTool, toolOptions);
    out.push(eager ? base : { ...base, deferLoading: true });
  }
  return out;
}
