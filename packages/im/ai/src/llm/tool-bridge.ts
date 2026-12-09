import type { z } from 'zod';
import type { AgentTool } from '../types.js';
import type { LlmTool } from './types/tool.js';
import { toolInputJsonSchema } from './json-schema-validate.js';

export { toolInputJsonSchema, validateJsonSchema } from './json-schema-validate.js';

/**
 * `@zhin.js/ai` AgentTool → LlmTool for agentLoop transport.
 * Uses pure JSON Schema directly without pulling `zod` into runtime memory.
 */
export function agentToolToLlmTool(tool: AgentTool): LlmTool {
  return {
    name: tool.name,
    description: tool.description,
    inputJsonSchema: toolInputJsonSchema(tool.parameters),
    preExecutable: tool.preExecutable,
  };
}

export function agentToolsToLlmTools(tools: AgentTool[]): LlmTool[] {
  return tools.map(agentToolToLlmTool);
}

export type ToolParametersSchema = z.ZodObject<z.ZodRawShape>;
