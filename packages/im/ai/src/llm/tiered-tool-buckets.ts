/**
 * ADR 0030 — tiered tool execution bucket SSOT.
 * Parallel-safe tools may run concurrently within one assistant turn.
 */
import type { LlmTool } from './types/tool.js';

export const TIERED_PARALLEL_TOOL_NAMES = new Set([
  'read_file',
  'grep',
  'glob',
  'list_dir',
  'web_search',
  'web_fetch',
  'todo_read',
  'discover',
  'load_tool',
  'load_skill',
  'user_profile',
  'knowledge_search',
  'memory_search',
  // #1250: the collaboration `delegate` waits up to 20 s for its result. Several delegates of one step
  // are sent together and waited for together, so the step takes as long as the slowest, not the sum.
  'delegate',
]);

export function isTieredParallelTool(toolName: string): boolean {
  if (TIERED_PARALLEL_TOOL_NAMES.has(toolName)) return true;
  if (toolName.startsWith('mcp_') && toolName.includes('read')) return true;
  return false;
}

/**
 * Merges a refreshed tool list in append-only order for KV cache stability:
 * existing tools keep their exact prefix positions (refreshed in place), and
 * newly loaded tools follow in incoming load order. A deferred tool has no
 * prefix position yet, so loading it appends instead of filling its old slot.
 */
export function mergeToolsAppendOnly(
  existing: readonly LlmTool[],
  incoming: readonly LlmTool[],
): LlmTool[] {
  const incomingByName = new Map<string, LlmTool>();
  for (const tool of incoming) {
    if (!incomingByName.has(tool.name)) {
      incomingByName.set(tool.name, tool);
    }
  }
  const merged: LlmTool[] = [];
  const seen = new Set<string>();
  for (const tool of existing) {
    if (seen.has(tool.name) || tool.deferLoading) continue;
    const next = incomingByName.get(tool.name);
    if (next) {
      merged.push(next);
      seen.add(tool.name);
    }
  }
  for (const tool of incoming) {
    if (seen.has(tool.name)) continue;
    merged.push(tool);
    seen.add(tool.name);
  }
  return merged;
}
