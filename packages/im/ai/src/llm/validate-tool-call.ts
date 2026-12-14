import type { LlmTool, ParsedToolCall } from './types/tool.js';
import { validateJsonSchema } from './json-schema-validate.js';

export interface ValidateToolCallOptions {
  /** Emit multi-issue paths, compact parameter schema hints, and closest-tool suggestions. */
  readonly guided?: boolean;
}

export class ToolCallValidationError extends Error {
  constructor(
    message: string,
    readonly toolName: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ToolCallValidationError';
  }
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const curr = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost);
    }
    prev = curr;
  }
  return prev[b.length]!;
}

function findClosestToolName(tools: readonly LlmTool[], name: string, maxDistance = 2): string | undefined {
  if (tools.length === 0 || tools.length > 20) return undefined;
  const target = name.toLowerCase();
  let bestName: string | undefined;
  let bestDistance = maxDistance + 1;
  for (const tool of tools) {
    const dist = levenshteinDistance(target, tool.name.toLowerCase());
    if (dist > 0 && dist < bestDistance) {
      bestDistance = dist;
      bestName = tool.name;
    }
  }
  return bestName;
}

/** Points the model at the discovery meta-tools when they are available. */
function unknownToolMessage(tools: LlmTool[], name: string, guided?: boolean): string {
  const names = new Set(tools.map((t) => t.name));
  const hints: string[] = [];
  if (names.has('discover')) hints.push('use `discover` to search for tools');
  if (names.has('load_tool')) hints.push('call `load_tool` with an exact name from the results');
  const suggestion = guided ? findClosestToolName(tools, name) : undefined;
  const base = hints.length > 0
    ? `Unknown tool: ${name}. It is not available in this turn; ${hints.join(', then ')}.`
    : `Unknown tool: ${name}`;
  return suggestion ? `${base} Did you mean \`${suggestion}\`?` : base;
}

interface ValidationIssueLike {
  readonly path: readonly PropertyKey[];
  readonly message: string;
}

function formatIssue(issue: ValidationIssueLike): string {
  const pathStr = issue.path.map(String).join('.');
  return pathStr ? `${pathStr}: ${issue.message}` : issue.message;
}

function summarizePropertyType(schema: unknown): string {
  if (!schema || typeof schema !== 'object') return 'any';
  const rec = schema as Record<string, unknown>;
  if (Array.isArray(rec.enum) && rec.enum.length > 0 && rec.enum.length <= 6) {
    const enumText = rec.enum.map((v) => JSON.stringify(v)).join('|');
    if (enumText.length <= 60) return enumText;
  }
  if (Array.isArray(rec.anyOf) && rec.anyOf.length > 0) {
    return rec.anyOf.map((branch) => summarizePropertyType(branch)).join('|');
  }
  if (Array.isArray(rec.oneOf) && rec.oneOf.length > 0) {
    return rec.oneOf.map((branch) => summarizePropertyType(branch)).join('|');
  }
  if (Array.isArray(rec.type)) {
    return rec.type.map(String).join('|');
  }
  if (rec.type === 'array') {
    const itemType = rec.items ? summarizePropertyType(rec.items) : undefined;
    return itemType && itemType !== 'any' ? `${itemType}[]` : 'array';
  }
  if (typeof rec.type === 'string') return rec.type;
  return 'any';
}

function summarizeExpectedParameters(inputJsonSchema: Record<string, unknown> | undefined): string | null {
  if (!inputJsonSchema || typeof inputJsonSchema !== 'object') return null;
  const props = inputJsonSchema.properties;
  if (!props || typeof props !== 'object' || Array.isArray(props)) return null;
  const required = new Set(
    Array.isArray(inputJsonSchema.required)
      ? inputJsonSchema.required.filter((k): k is string => typeof k === 'string')
      : [],
  );
  const entries = Object.entries(props as Record<string, unknown>);
  if (entries.length === 0) return null;
  const fields = entries.map(([key, propSchema]) => {
    const marker = required.has(key) ? '*' : '';
    return `${key}${marker}: ${summarizePropertyType(propSchema)}`;
  });
  return `Expected parameters: { ${fields.join(', ')} }`;
}

function buildValidationFailureMessage(
  tool: LlmTool,
  issues: readonly ValidationIssueLike[],
  guided?: boolean,
): string {
  if (!guided) {
    const first = issues[0];
    return `Invalid arguments for tool ${tool.name}: ${first ? formatIssue(first) : 'validation failed'}`;
  }
  const formatted = issues.slice(0, 5).map(formatIssue);
  const summary = formatted.length > 0 ? formatted.join('; ') : 'validation failed';
  const expected = summarizeExpectedParameters(tool.inputJsonSchema);
  return [
    `Invalid arguments for tool ${tool.name}: ${summary}`,
    ...(expected ? [expected] : []),
    'Fix the fields above and retry with valid JSON arguments.',
  ].join('\n');
}

/** Long enough to show the model where its JSON broke, short enough for a tool result. */
const MAX_QUOTED_INPUT = 500;

function quoteInput(raw: string): string {
  return raw.length > MAX_QUOTED_INPUT ? `${raw.slice(0, MAX_QUOTED_INPUT)}… (truncated, ${raw.length} chars)` : raw;
}

export function validateToolCall(
  tools: LlmTool[],
  toolCall: ParsedToolCall,
  options?: ValidateToolCallOptions,
): ParsedToolCall {
  const guided = options?.guided === true;
  const tool = tools.find((t) => t.name === toolCall.name);
  if (!tool) {
    throw new ToolCallValidationError(unknownToolMessage(tools, toolCall.name, guided), toolCall.name);
  }

  if (toolCall.inputError) {
    // Quote what the model sent: "missing field" errors against `{}` would only confuse it.
    throw new ToolCallValidationError(
      `Invalid arguments for tool ${toolCall.name}: not a valid JSON object (${toolCall.inputError.message}). `
        + `Received: ${quoteInput(toolCall.inputError.raw)}. Call the tool again with a JSON object matching its schema.`,
      toolCall.name,
      toolCall.inputError,
    );
  }

  if (tool.parameters && typeof tool.parameters.safeParse === 'function') {
    const parsed = tool.parameters.safeParse(toolCall.arguments);
    if (!parsed.success) {
      throw new ToolCallValidationError(
        buildValidationFailureMessage(tool, parsed.error.issues, guided),
        toolCall.name,
        parsed.error.issues,
      );
    }
    return toolCall;
  }

  const checked = validateJsonSchema(tool.inputJsonSchema, toolCall.arguments);
  if (!checked.success) {
    throw new ToolCallValidationError(
      buildValidationFailureMessage(tool, checked.issues, guided),
      toolCall.name,
      checked.issues,
    );
  }

  return toolCall;
}

export function toolCallFromContentBlock(
  id: string,
  name: string,
  args: Record<string, unknown>,
): ParsedToolCall {
  return { id, name, arguments: args };
}

export function stringParamTool(name: string, description: string, required: string[] = []): LlmTool {
  const properties: Record<string, { type: 'string' }> = {};
  for (const key of required) {
    properties[key] = { type: 'string' };
  }
  return {
    name,
    description,
    inputJsonSchema: {
      type: 'object',
      properties,
      ...(required.length > 0 ? { required: [...required] } : {}),
    },
  };
}
