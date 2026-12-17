import type { Context } from '../llm/types/context.js';
import type { Model } from '../llm/types/model.js';
import { structuredOutputMode, withStructuredOutputInstruction } from '../llm/bridge/prompt-structured-output.js';
import { zodLikeToJsonSchema } from '../llm/native/protocols.js';
import { estimateTextTokens } from './token-counter.js';

/** 请求的固定文本预算；优先使用工具自带的 JSON Schema，避免静态加载 Vercel AI SDK。 */
export async function estimateContextFixedTokens(input: Pick<Context, 'systemPrompt' | 'tools'> & {
  model?: Pick<Model, 'sdk' | 'compat'>;
  outputSchema?: Record<string, unknown>;
}): Promise<number> {
  const promptSchema = input.outputSchema && structuredOutputMode(input.model ?? {}) === 'prompt';
  const systemPrompt = promptSchema
    ? withStructuredOutputInstruction({ systemPrompt: input.systemPrompt, messages: [] }, input.outputSchema!).systemPrompt
    : input.systemPrompt;
  let tokens = estimateTextTokens(systemPrompt);
  if (input.outputSchema && !promptSchema) tokens += estimateTextTokens(JSON.stringify(input.outputSchema));
  // Deferred tools never count against eager fixed context on any protocol:
  // native-search protocols defer them on the server, other protocols omit them on the wire.
  const loadedTools = input.tools?.filter(tool => !tool.deferLoading);
  for (const tool of loadedTools ?? []) {
    let parameters: unknown = tool.inputJsonSchema;
    if (!parameters && tool.parameters) {
      try {
        const { asSchema } = await import('ai');
        parameters = await asSchema(tool.parameters).jsonSchema;
      } catch {
        const converted = zodLikeToJsonSchema(tool.parameters);
        parameters = Object.keys(converted).length > 0 ? converted : undefined;
      }
    }
    tokens += estimateTextTokens(JSON.stringify({ name: tool.name, description: tool.description, parameters: parameters ?? { type: 'object', properties: {} } }));
  }
  return tokens;
}
