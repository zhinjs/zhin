import type { z } from 'zod';
import type { AgentTool } from '../types.js';
import type { HarnessProfile } from '../providers/model-benchmark-catalog.js';
import type { LlmTool } from './types/tool.js';
import { toolInputJsonSchema } from './json-schema-validate.js';

export { toolInputJsonSchema, validateJsonSchema } from './json-schema-validate.js';

export const MINIMAL_TOOL_DESCRIPTION_MAX_CHARS = 160;

export interface AgentToolToLlmToolOptions {
  /** Active harness profile; `'minimal'` trims verbose tool descriptions. */
  readonly harnessProfile?: HarnessProfile;
}

/**
 * Condense a verbose tool description to its first sentence (up to `maxLength` chars),
 * preserving whole words/sentences cleanly.
 */
export function condenseToolDescription(
  description: string,
  maxLength = MINIMAL_TOOL_DESCRIPTION_MAX_CHARS,
): string {
  const trimmed = description.trim();
  if (trimmed.length <= maxLength) return trimmed;

  // Scan for the first sentence boundary within maxLength.
  for (let i = 0; i < Math.min(trimmed.length, maxLength); i += 1) {
    const ch = trimmed[i];
    if (ch === '。' || ch === '！' || ch === '？') {
      if (i + 1 >= 12) return trimmed.slice(0, i + 1).trim();
    } else if (ch === '.' || ch === '!' || ch === '?') {
      const next = trimmed[i + 1];
      if (next === undefined || /\s/.test(next)) {
        const prefix = trimmed.slice(0, i + 1);
        // Skip common abbreviations like "e.g." / "i.e." / "etc." or decimal numbers.
        if (/(?:e\.g|i\.e|etc|vs)\.$|\d\.$/.test(prefix.toLowerCase())) continue;
        if (prefix.length >= 20) return prefix.trim();
      }
    }
  }

  // Fallback: truncate cleanly at a word boundary within maxLength (leaving room for '…').
  const budget = Math.max(1, maxLength - 1);
  let slice = trimmed.slice(0, budget);
  const lastSpace = slice.lastIndexOf(' ');
  if (lastSpace >= Math.floor(budget * 0.5)) {
    slice = slice.slice(0, lastSpace);
  }
  return `${slice.replace(/[\s,;:-]+$/, '')}…`;
}

/**
 * Resolve the model-facing tool description for the active harness profile.
 * In `'minimal'` mode, prefers `tool.minimalDescription` and falls back to
 * condensing long descriptions (> 160 chars) to their first sentence.
 */
export function resolveToolDescription(
  tool: Pick<AgentTool, 'description' | 'minimalDescription'>,
  harnessProfile?: HarnessProfile,
): string {
  if (harnessProfile !== 'minimal') return tool.description;
  if (tool.minimalDescription && tool.minimalDescription.trim()) {
    return tool.minimalDescription.trim();
  }
  return condenseToolDescription(tool.description);
}

/**
 * `@zhin.js/ai` AgentTool → LlmTool for agentLoop transport.
 * Uses pure JSON Schema directly without pulling `zod` into runtime memory.
 */
export function agentToolToLlmTool(
  tool: AgentTool,
  options?: AgentToolToLlmToolOptions,
): LlmTool {
  return {
    name: tool.name,
    description: resolveToolDescription(tool, options?.harnessProfile),
    inputJsonSchema: toolInputJsonSchema(tool.parameters),
  };
}

export function agentToolsToLlmTools(
  tools: AgentTool[],
  options?: AgentToolToLlmToolOptions,
): LlmTool[] {
  return tools.map((tool) => agentToolToLlmTool(tool, options));
}

export type ToolParametersSchema = z.ZodObject<z.ZodRawShape>;
