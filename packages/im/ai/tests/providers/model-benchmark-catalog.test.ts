import { describe, expect, it } from 'vitest';
import {
  MODEL_BENCHMARK_CATALOG,
  MODEL_BENCHMARK_SNAPSHOT_DATE,
  normalizeHarnessProfileSetting,
  resolveHarnessProfile,
  openAiProvider,
} from '../../src/providers/index.js';

describe('ModelBenchmarkCatalog & resolveHarnessProfile', () => {
  it('exposes a non-empty frozen benchmark catalog with a valid snapshot date', () => {
    expect(MODEL_BENCHMARK_CATALOG.length).toBeGreaterThanOrEqual(20);
    expect(Object.isFrozen(MODEL_BENCHMARK_CATALOG)).toBe(true);
    expect(MODEL_BENCHMARK_SNAPSHOT_DATE).toBe('2026-12-01');
  });

  it.each([
    'claude-opus-5-5',
    'claude-sonnet-5-5',
    'claude-opus-4-6',
    'claude-sonnet-4-5',
    'claude-sonnet-4-20250514',
    'claude-opus-4-20250514',
    'gpt-6-luna',
    'gpt-5',
    'gpt-5-codex',
    'codex-mini-latest',
    'o3',
    'o3-mini',
    'o4-mini',
    'gpt-4.1',
    'gemini-3.5-pro',
    'gemini-3-pro',
    'gemini-2.5-pro',
    'deepseek-v4',
    'deepseek-v4-flash',
    'deepseek-v3.2',
    'deepseek-r1',
    'deepseek-reasoner',
    'qwen3-max',
    'qwen-3-plus',
  ])('recommends minimal harness for frontier model %s', (modelId) => {
    const resolved = resolveHarnessProfile(modelId);
    expect(resolved.matched).toBe(true);
    expect(resolved.recommendedProfile).toBe('minimal');
    expect(resolved.effectiveProfile).toBe('minimal');
    expect(resolved.override).toBeUndefined();
    expect(resolved.sources.length).toBeGreaterThan(0);
    expect(resolved.scores?.intelligenceIndex).toBeGreaterThanOrEqual(70);
  });

  it.each([
    'claude-haiku-5-5',
    'claude-haiku-4-5',
    'gpt-4o',
    'gpt-4o-mini',
    'gemini-2.5-flash',
    'gemini-2.5-flash-lite',
    'deepseek-chat',
    'deepseek-v3',
    'qwen3-32b',
    'qwen2.5-72b-instruct',
    'glm-4.5',
    'glm-4.6',
    'mistral-large-latest',
  ])('recommends standard harness for mid-tier/fast model %s', (modelId) => {
    const resolved = resolveHarnessProfile(modelId);
    expect(resolved.matched).toBe(true);
    expect(resolved.recommendedProfile).toBe('standard');
    expect(resolved.effectiveProfile).toBe('standard');
    expect(resolved.override).toBeUndefined();
  });

  it.each([
    'llama-3.1-8b-instruct',
    'llama-4-scout',
    'gemma-3-12b-it',
    'phi-4',
    'mistral-small-latest',
    'ministral-8b',
    'codestral-latest',
    'mimo-7b',
    'nemotron-mini',
    'internlm2.5-7b',
    'agnes-chat',
    'qwen3:8b',
    'custom-local:3b',
    'custom-local:7b',
    'open-model-mini',
  ])('recommends guided harness for small/local/weak tool-calling model %s', (modelId) => {
    const resolved = resolveHarnessProfile(modelId);
    expect(resolved.matched).toBe(true);
    expect(resolved.recommendedProfile).toBe('guided');
    expect(resolved.effectiveProfile).toBe('guided');
    expect(resolved.override).toBeUndefined();
  });

  it('strips vendor path and dotted platform prefixes before matching', () => {
    expect(resolveHarnessProfile('openai/gpt-5').effectiveProfile).toBe('minimal');
    expect(resolveHarnessProfile('models/gemini-2.5-pro').effectiveProfile).toBe('minimal');
    expect(resolveHarnessProfile('anthropic.claude-opus-5-5').effectiveProfile).toBe('minimal');
    expect(resolveHarnessProfile('us.anthropic.claude-sonnet-4-6').effectiveProfile).toBe('minimal');
    expect(resolveHarnessProfile('@cf/meta/llama-3.1-8b-instruct').effectiveProfile).toBe('guided');
    expect(resolveHarnessProfile('ollama/qwen3:8b').effectiveProfile).toBe('guided');
  });

  it('falls back to standard when model is unmatched', () => {
    const resolved = resolveHarnessProfile('vendor/unranked-custom-model');
    expect(resolved).toEqual({
      effectiveProfile: 'standard',
      recommendedProfile: 'standard',
      matched: false,
      family: 'unknown',
      sources: [],
      updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
    });
  });

  it('honors explicit harnessProfile overrides while preserving benchmark recommendation', () => {
    const forcedGuided = resolveHarnessProfile('gpt-5', 'guided');
    expect(forcedGuided.recommendedProfile).toBe('minimal');
    expect(forcedGuided.effectiveProfile).toBe('guided');
    expect(forcedGuided.override).toBe('guided');
    expect(forcedGuided.matched).toBe(true);

    const forcedMinimal = resolveHarnessProfile('llama-3.1-8b-instruct', 'minimal');
    expect(forcedMinimal.recommendedProfile).toBe('guided');
    expect(forcedMinimal.effectiveProfile).toBe('minimal');
    expect(forcedMinimal.override).toBe('minimal');

    const autoSetting = resolveHarnessProfile('gpt-5', 'auto');
    expect(autoSetting.effectiveProfile).toBe('minimal');
    expect(autoSetting.override).toBeUndefined();
  });

  it('normalizes harnessProfile settings safely', () => {
    expect(normalizeHarnessProfileSetting('auto')).toBe('auto');
    expect(normalizeHarnessProfileSetting(' MINIMAL ')).toBe('minimal');
    expect(normalizeHarnessProfileSetting('Standard')).toBe('standard');
    expect(normalizeHarnessProfileSetting('guided')).toBe('guided');
    expect(normalizeHarnessProfileSetting('invalid')).toBeUndefined();
    expect(normalizeHarnessProfileSetting(123)).toBeUndefined();
    expect(normalizeHarnessProfileSetting(undefined)).toBeUndefined();
  });

  it('accepts harnessProfile in provider language profileSchema and rejects invalid values', () => {
    const service = {
      id: 'openai',
      rootId: 'root',
      ownerId: 'host',
      revision: 1,
      driver: { id: 'openai', owner: 'root', contractVersion: '1' },
      options: openAiProvider.serviceSchema.parse({}),
      models: {},
    };
    const schema = openAiProvider.profileSchema({
      service,
      model: { id: 'gpt-5', kinds: ['language'], protocol: 'openai-chat' },
    });
    expect(schema.parse({ harnessProfile: 'auto' })).toEqual({ harnessProfile: 'auto' });
    expect(schema.parse({ harnessProfile: 'minimal' })).toEqual({ harnessProfile: 'minimal' });
    expect(schema.parse({ harnessProfile: 'standard' })).toEqual({ harnessProfile: 'standard' });
    expect(schema.parse({ harnessProfile: 'guided' })).toEqual({ harnessProfile: 'guided' });
    expect(() => schema.parse({ harnessProfile: 'turbo' })).toThrow();
  });
});
