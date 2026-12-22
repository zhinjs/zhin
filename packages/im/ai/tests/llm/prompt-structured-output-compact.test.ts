import { describe, expect, it } from 'vitest';
import { registerStructuredOutputPromptText, withStructuredOutputInstruction } from '../../src/llm/bridge/prompt-structured-output.js';

describe('prompt-mode structured output text', () => {
  const schema = { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] };

  it('shows the JSON Schema when no compact text is registered', () => {
    const context = withStructuredOutputInstruction({ systemPrompt: 'sys', messages: [] }, schema);
    expect(context.systemPrompt).toContain(JSON.stringify(schema));
  });

  it('shows the registered compact text instead of the schema, which is left untouched', () => {
    const registered = { ...schema };
    registerStructuredOutputPromptText(registered, 'COMPACT {a:str}');
    const context = withStructuredOutputInstruction({ systemPrompt: 'sys', messages: [] }, registered);
    expect(context.systemPrompt).toBe('sys\n\nCOMPACT {a:str}');
    expect(context.systemPrompt).not.toContain('"required"');
    expect(registered).toEqual(schema);
  });

  it('puts the instruction before the scene part, inside the prefix conversations share', () => {
    const stable = 'rules\n\n---\n\n';
    const [a, b] = ['[scene_id:a;]', '[scene_id:b;]'].map(scene => withStructuredOutputInstruction(
      { systemPrompt: stable + scene, systemPromptCacheBreakpoint: stable.length, messages: [] }, schema));
    const prefix = a!.systemPrompt.slice(0, a!.systemPromptCacheBreakpoint);
    expect(prefix).toContain(JSON.stringify(schema));
    expect(b!.systemPrompt.slice(0, b!.systemPromptCacheBreakpoint)).toBe(prefix);
    expect(a!.systemPrompt.slice(a!.systemPromptCacheBreakpoint)).toBe('[scene_id:a;]');
  });
});
