import type { z } from 'zod';
import type { ToolCallInputError } from './content-block.js';

/** Tool definition for the LLM engine (ADR 0019). Accepts either JSON Schema or an optional Zod schema. */
export interface LlmTool {
  name: string;
  description: string;
  /** Optional Zod schema for callers that still supply one; when absent, `inputJsonSchema` validates arguments directly. */
  parameters?: z.ZodTypeAny;
  /**
   * JSON Schema sent to the provider for this tool's input and used for
   * zero-dependency argument validation when `parameters` is omitted.
   */
  inputJsonSchema?: Record<string, unknown>;
  /** IM layer: run before agentLoop without model invocation */
  preExecutable?: boolean;
  /** Anthropic advanced tool use: defer schema from context until referenced */
  deferLoading?: boolean;
}

export interface ParsedToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  /** Present when the model's arguments did not parse; see {@link ToolCallInputError}. */
  inputError?: ToolCallInputError;
}
