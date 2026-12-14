import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import {
  validateToolCall,
  ToolCallValidationError,
  stringParamTool,
} from '../../src/llm/validate-tool-call.js';
import {
  agentToolToLlmTool,
  condenseToolDescription,
  resolveToolDescription,
} from '../../src/llm/tool-bridge.js';
import type { LlmTool } from '../../src/llm/types/tool.js';
import type { AgentTool } from '../../src/types.js';

describe('validateToolCall', () => {
  const tool = {
    name: 'echo',
    description: 'echo',
    parameters: z.object({
      message: z.string(),
    }),
  };

  it('accepts valid arguments', () => {
    const result = validateToolCall([tool], {
      id: '1',
      name: 'echo',
      arguments: { message: 'hi' },
    });
    expect(result.arguments.message).toBe('hi');
  });

  it('rejects unknown tool', () => {
    expect(() =>
      validateToolCall([tool], { id: '1', name: 'missing', arguments: {} }),
    ).toThrow(ToolCallValidationError);
  });

  it('rejects invalid arguments and includes field path in all modes', () => {
    expect(() =>
      validateToolCall([tool], { id: '1', name: 'echo', arguments: { message: 1 } }),
    ).toThrow(/Invalid arguments for tool echo: message:/);
  });

  it('stringParamTool builds required schema', () => {
    const t = stringParamTool('search', 'search', ['query']);
    expect(() =>
      validateToolCall([t], { id: '1', name: 'search', arguments: {} }),
    ).toThrow(/Invalid arguments for tool search: query:/);
  });

  describe('guided mode validation steering', () => {
    const askUserTool: LlmTool = {
      name: 'ask_user',
      description: 'Ask the user a question',
      inputJsonSchema: {
        type: 'object',
        properties: {
          question: { type: 'string' },
          type: { type: 'string', enum: ['text', 'number', 'confirm', 'pick'] },
          timeout: { type: 'number', minimum: 1, maximum: 300 },
          options: { type: 'array', items: { type: 'string' } },
        },
        required: ['question'],
      },
    };

    it('keeps a single concise error line with field path when guided is false/omitted', () => {
      let caught: Error | undefined;
      try {
        validateToolCall([askUserTool], {
          id: '1',
          name: 'ask_user',
          arguments: { type: 'invalid', timeout: 'fast' },
        });
      } catch (err) {
        caught = err as Error;
      }
      expect(caught).toBeInstanceOf(ToolCallValidationError);
      expect(caught!.message).toContain('Invalid arguments for tool ask_user:');
      expect(caught!.message).toMatch(/question:|type:|timeout:/);
      expect(caught!.message).not.toContain('Expected parameters:');
      expect(caught!.message).not.toContain('Fix the fields above');
    });

    it('lists up to 5 issues with field paths and appends compact schema summary in guided mode', () => {
      let caught: Error | undefined;
      try {
        validateToolCall(
          [askUserTool],
          {
            id: '1',
            name: 'ask_user',
            arguments: { type: 'invalid', timeout: 'fast', options: 'not-array' },
          },
          { guided: true },
        );
      } catch (err) {
        caught = err as Error;
      }
      expect(caught).toBeInstanceOf(ToolCallValidationError);
      expect(caught!.message).toContain('question:');
      expect(caught!.message).toContain('type:');
      expect(caught!.message).toContain('timeout:');
      expect(caught!.message).toContain('options:');
      expect(caught!.message).toContain('Expected parameters: { question*: string, type: "text"|"number"|"confirm"|"pick", timeout: number, options: string[] }');
      expect(caught!.message).toContain('Fix the fields above and retry with valid JSON arguments.');
    });

    it('suggests closest tool name within Levenshtein distance <= 2 in guided mode when tools <= 20', () => {
      const tools: LlmTool[] = [
        askUserTool,
        { name: 'read_file', description: 'Read file', inputJsonSchema: { type: 'object', properties: {} } },
      ];
      let caught: Error | undefined;
      try {
        validateToolCall(tools, { id: '1', name: 'read_flie', arguments: {} }, { guided: true });
      } catch (err) {
        caught = err as Error;
      }
      expect(caught).toBeInstanceOf(ToolCallValidationError);
      expect(caught!.message).toContain('Did you mean `read_file`?');

      // Standard mode does not append suggestion
      let standardErr: Error | undefined;
      try {
        validateToolCall(tools, { id: '1', name: 'read_flie', arguments: {} });
      } catch (err) {
        standardErr = err as Error;
      }
      expect(standardErr!.message).not.toContain('Did you mean');

      // Distance > 2 does not suggest
      let farErr: Error | undefined;
      try {
        validateToolCall(tools, { id: '1', name: 'completely_unrelated', arguments: {} }, { guided: true });
      } catch (err) {
        farErr = err as Error;
      }
      expect(farErr!.message).not.toContain('Did you mean');
    });

    it('skips closest tool suggestion when tools.length > 20', () => {
      const manyTools: LlmTool[] = Array.from({ length: 21 }, (_, idx) => ({
        name: idx === 0 ? 'read_file' : `tool_${idx}`,
        description: `Tool ${idx}`,
        inputJsonSchema: { type: 'object', properties: {} },
      }));
      let caught: Error | undefined;
      try {
        validateToolCall(manyTools, { id: '1', name: 'read_flie', arguments: {} }, { guided: true });
      } catch (err) {
        caught = err as Error;
      }
      expect(caught!.message).not.toContain('Did you mean');
    });
  });
});

describe('minimal mode tool description trimming', () => {
  const verboseTool: AgentTool = {
    name: 'custom_verbose',
    description:
      'Fetch detailed telemetry metrics for a cluster node and format them into a structured report. '
      + 'Never call this in a tight loop, always check cached metrics first, and avoid passing wildcard selectors unless explicitly asked by an operator.',
    parameters: { type: 'object', properties: { node: { type: 'string' } }, required: ['node'] },
    execute: async () => 'ok',
  };

  it('prefers minimalDescription when harnessProfile is minimal', () => {
    const withMinimal: AgentTool = {
      ...verboseTool,
      minimalDescription: 'Fetch telemetry metrics for a cluster node.',
    };
    expect(agentToolToLlmTool(withMinimal, { harnessProfile: 'minimal' }).description)
      .toBe('Fetch telemetry metrics for a cluster node.');
    expect(agentToolToLlmTool(withMinimal, { harnessProfile: 'standard' }).description)
      .toBe(withMinimal.description);
    expect(agentToolToLlmTool(withMinimal, { harnessProfile: 'guided' }).description)
      .toBe(withMinimal.description);
  });

  it('condenses long third-party tool descriptions (>160 chars) to first sentence in minimal mode', () => {
    const condensed = resolveToolDescription(verboseTool, 'minimal');
    expect(condensed).toBe('Fetch detailed telemetry metrics for a cluster node and format them into a structured report.');
    expect(condensed.length).toBeLessThanOrEqual(160);
  });

  it('truncates single overlong sentence cleanly at a word boundary', () => {
    const oneGiantSentence = 'Execute a complex distributed workflow across multiple remote worker nodes with automatic retries and detailed tracing without ever stopping before all downstream steps finish completely';
    const condensed = condenseToolDescription(oneGiantSentence, 160);
    expect(condensed.length).toBeLessThanOrEqual(160);
    expect(condensed.endsWith('…')).toBe(true);
    expect(condensed).not.toMatch(/\s…$/);
  });
});
