import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../../src/config/index.js';
import { resolveModelStrategy } from '../../src/prompt/model-prompt-strategy.js';
import { ModelAwarePromptBuilder } from '../../src/prompt/model-aware-builder.js';
import { buildRichSystemPromptParts, type RichSystemPromptContext } from '../../src/prompt/system-prompt.js';

function createBaseContext(overrides: Partial<RichSystemPromptContext> = {}): RichSystemPromptContext {
  return {
    config: DEFAULT_CONFIG,
    skillRegistry: null,
    skillsSummaryXML: '',
    activeSkillsContext: '',
    bootstrapContext: '',
    orchestratorSdk: 'openai-compatible',
    timeZone: 'UTC',
    contextWindow: 200_000,
    sceneText: 'Scene: test',
    ...overrides,
  };
}

describe('benchmark-driven harnessProfile strategy & system prompt', () => {
  it('resolves minimal, standard, and guided strategies while never downgrading security rules', () => {
    const frontier = resolveModelStrategy('claude-opus-5-5');
    expect(frontier).toMatchObject({
      harnessProfile: 'minimal',
      preferConcise: true,
      detailedToolInstructions: false,
      detailedSecurityRules: true,
      strictToolGrounding: false,
      style: 'concise',
    });

    const standard = resolveModelStrategy('gpt-4o');
    expect(standard).toMatchObject({
      harnessProfile: 'standard',
      preferConcise: true,
      detailedToolInstructions: true,
      detailedSecurityRules: true,
      strictToolGrounding: false,
      style: 'balanced',
    });

    const guided = resolveModelStrategy('llama-3.1-8b-instruct');
    expect(guided).toMatchObject({
      harnessProfile: 'guided',
      preferConcise: true,
      detailedToolInstructions: true,
      detailedSecurityRules: true,
      strictToolGrounding: true,
      style: 'detailed',
    });

    const overridden = resolveModelStrategy('gpt-5', 'guided');
    expect(overridden).toMatchObject({
      harnessProfile: 'guided',
      detailedSecurityRules: true,
      strictToolGrounding: true,
      style: 'detailed',
    });
  });

  it('emits harness guidance only for guided tier and skips long-context fluff for minimal tier', () => {
    const minimal = new ModelAwarePromptBuilder('gpt-5');
    expect(minimal.buildHarnessGuidanceSection()).toBeNull();
    expect(minimal.buildContextModeHint(200_000)).toBeNull();
    expect(minimal.buildContextModeHint(8_192)).toContain('# Short Context Mode');

    const standard = new ModelAwarePromptBuilder('gpt-4o');
    expect(standard.buildHarnessGuidanceSection()).toBeNull();
    expect(standard.buildContextModeHint(128_000)).toContain('# Long Context Mode');
    expect(standard.buildContextModeHint(8_192)).toContain('# Short Context Mode');

    const guided = new ModelAwarePromptBuilder('llama-3.1-8b-instruct');
    const guidance = guided.buildHarnessGuidanceSection();
    expect(guidance).toContain('# Tool & Grounding Rules');
    expect(guidance).toContain('never fabricate tool results');
    expect(guided.buildContextModeHint(128_000)).toContain('# Long Context Mode');
    expect(guided.buildContextModeHint(8_192)).toContain('# Short Context Mode');
  });

  it('wires minimal, standard, and guided into buildRichSystemPromptParts while keeping security and KV-cache stability', () => {
    const minimalParts = buildRichSystemPromptParts(createBaseContext({ modelId: 'claude-opus-5-5' }));
    expect(minimalParts.stable).not.toContain('# Long Context Mode');
    expect(minimalParts.stable).not.toContain('# Tool & Grounding Rules');
    expect(minimalParts.stable).toContain('# Security');
    expect(minimalParts.stable).toContain('<critical_rules>');

    const standardParts = buildRichSystemPromptParts(createBaseContext({ modelId: 'gpt-4o' }));
    expect(standardParts.stable).toContain('# Long Context Mode');
    expect(standardParts.stable).not.toContain('# Tool & Grounding Rules');
    expect(standardParts.stable).toContain('# Security');
    expect(standardParts.stable).toContain('<critical_rules>');

    const guidedParts = buildRichSystemPromptParts(createBaseContext({ modelId: 'llama-3.1-8b-instruct' }));
    expect(guidedParts.stable).toContain('# Tool & Grounding Rules');
    expect(guidedParts.scene).not.toContain('# Tool & Grounding Rules');
    expect(guidedParts.stable).toContain('# Security');
    expect(guidedParts.stable).toContain('<critical_rules>');
    expect(guidedParts.cacheBreakpoint).toBeGreaterThan(0);

    // Override frontier model to guided
    const forcedGuided = buildRichSystemPromptParts(createBaseContext({
      modelId: 'gpt-5',
      harnessProfile: 'guided',
    }));
    expect(forcedGuided.stable).toContain('# Tool & Grounding Rules');
    expect(forcedGuided.stable).toContain('# Security');

    // Override guided model to minimal
    const forcedMinimal = buildRichSystemPromptParts(createBaseContext({
      modelId: 'llama-3.1-8b-instruct',
      harnessProfile: 'minimal',
    }));
    expect(forcedMinimal.stable).not.toContain('# Tool & Grounding Rules');
    expect(forcedMinimal.stable).not.toContain('# Long Context Mode');
    expect(forcedMinimal.stable).toContain('# Security');
  });

  it('injects Tool & Grounding Rules into IM chat turns for guided models without losing security', () => {
    const chatTurn: NonNullable<RichSystemPromptContext['turn']> = {
      origin: { kind: 'im', platform: 'sandbox', endpoint: 'bot', scope: 'group', sceneId: 'scene' },
      principal: { subjectId: 'user-1', roles: ['user'] },
      session: { key: 'chat-session' },
    };

    const guidedChat = buildRichSystemPromptParts(createBaseContext({
      modelId: 'gemma-3-12b-it',
      turn: chatTurn,
    }));
    expect(guidedChat.stable).toContain('# Tool & Grounding Rules');
    expect(guidedChat.stable).toContain('# Security');

    const minimalChat = buildRichSystemPromptParts(createBaseContext({
      modelId: 'claude-sonnet-5-5',
      turn: chatTurn,
    }));
    expect(minimalChat.stable).not.toContain('# Tool & Grounding Rules');
    expect(minimalChat.stable).toContain('# Security');
  });
});
