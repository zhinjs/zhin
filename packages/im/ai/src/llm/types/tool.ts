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
  /** @deprecated No effect: tool pre-execution was removed (#1250 第 56 批); tools run only when the model calls them. */
  preExecutable?: boolean;
  /**
   * Semantic hint that this tool is deferred (not eagerly loaded into the prompt).
   * Protocol drivers translate this according to their vendor capabilities.
   */
  deferLoading?: boolean;
  /**
   * Marks a local tool-discovery meta tool (e.g. `discover`, `load_tool`) used as
   * the fallback on protocols without native server-side tool search.
   */
  discoveryFallback?: boolean;
}

export interface ParsedToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  /** Present when the model's arguments did not parse; see {@link ToolCallInputError}. */
  inputError?: ToolCallInputError;
}
