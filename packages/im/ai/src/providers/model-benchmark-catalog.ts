export type HarnessProfile = 'minimal' | 'standard' | 'guided';

export type HarnessProfileSetting = 'auto' | HarnessProfile;

export type ModelBenchmarkSource = 'artificial-analysis' | 'bfcl' | 'tau-bench' | 'livebench';

export interface ModelBenchmarkScores {
  readonly intelligenceIndex?: number;
  readonly toolCallingScore?: number;
  readonly multiTurnScore?: number;
}

export interface ModelBenchmarkCatalogEntry {
  readonly family: string;
  readonly pattern: RegExp;
  readonly recommendedHarness: HarnessProfile;
  readonly scores: ModelBenchmarkScores;
  readonly sources: readonly ModelBenchmarkSource[];
  readonly updatedAt: string;
}

export interface ModelBenchmarkResolution {
  readonly effectiveProfile: HarnessProfile;
  readonly recommendedProfile: HarnessProfile;
  readonly override?: HarnessProfile;
  readonly matched: boolean;
  readonly family: string;
  readonly scores?: ModelBenchmarkScores;
  readonly sources: readonly ModelBenchmarkSource[];
  readonly updatedAt: string;
}

export const MODEL_BENCHMARK_SNAPSHOT_DATE = '2026-12-01';

const HARNESS_PROFILES: ReadonlySet<string> = new Set<HarnessProfile>(['minimal', 'standard', 'guided']);
const HARNESS_PROFILE_SETTINGS: ReadonlySet<string> = new Set<HarnessProfileSetting>([
  'auto',
  'minimal',
  'standard',
  'guided',
]);

const ALL_SOURCES: readonly ModelBenchmarkSource[] = Object.freeze([
  'artificial-analysis',
  'bfcl',
  'tau-bench',
  'livebench',
]);
const CORE_SOURCES: readonly ModelBenchmarkSource[] = Object.freeze([
  'artificial-analysis',
  'bfcl',
  'livebench',
]);
const EMPTY_SOURCES: readonly ModelBenchmarkSource[] = Object.freeze([]);

/**
 * Benchmark-driven harness profile catalog for mainstream LLM families.
 * Ordered from most specific to most general within each vendor family.
 * Scores reflect composite snapshots from Artificial Analysis Intelligence Index,
 * BFCL tool calling, τ-bench multi-turn reliability, and LiveBench.
 * Explicit per-profile `parameters.harnessProfile` overrides always take precedence over `auto`.
 */
export const MODEL_BENCHMARK_CATALOG: readonly ModelBenchmarkCatalogEntry[] = Object.freeze([
  // ── Anthropic Claude ──
  {
    family: 'claude-5-frontier',
    pattern: /^claude-(?:(?:opus|sonnet)-[5-9](?!\d)|fable|mythos)/iu,
    recommendedHarness: 'minimal',
    scores: Object.freeze({ intelligenceIndex: 82, toolCallingScore: 91, multiTurnScore: 86 }),
    sources: ALL_SOURCES,
    updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
  },
  {
    family: 'claude-4.5-frontier',
    pattern: /^claude-(?:opus|sonnet)-4[-.][5-9](?!\d)/iu,
    recommendedHarness: 'minimal',
    scores: Object.freeze({ intelligenceIndex: 76, toolCallingScore: 88, multiTurnScore: 82 }),
    sources: ALL_SOURCES,
    updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
  },
  {
    family: 'claude-4-frontier',
    pattern: /^claude-(?:(?:opus|sonnet)-4|4(?:\b|[-.]))/iu,
    recommendedHarness: 'minimal',
    scores: Object.freeze({ intelligenceIndex: 72, toolCallingScore: 85, multiTurnScore: 78 }),
    sources: ALL_SOURCES,
    updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
  },
  {
    family: 'claude-haiku',
    pattern: /^claude-haiku/iu,
    recommendedHarness: 'standard',
    scores: Object.freeze({ intelligenceIndex: 62, toolCallingScore: 76, multiTurnScore: 68 }),
    sources: ALL_SOURCES,
    updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
  },
  {
    family: 'claude-3',
    pattern: /^claude-3/iu,
    recommendedHarness: 'standard',
    scores: Object.freeze({ intelligenceIndex: 60, toolCallingScore: 74, multiTurnScore: 66 }),
    sources: ALL_SOURCES,
    updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
  },

  // ── OpenAI & Codex ──
  {
    family: 'openai-gpt-6',
    pattern: /^gpt-6/iu,
    recommendedHarness: 'minimal',
    scores: Object.freeze({ intelligenceIndex: 83, toolCallingScore: 91, multiTurnScore: 85 }),
    sources: ALL_SOURCES,
    updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
  },
  {
    family: 'openai-gpt-5',
    pattern: /^gpt-5/iu,
    recommendedHarness: 'minimal',
    scores: Object.freeze({ intelligenceIndex: 78, toolCallingScore: 89, multiTurnScore: 83 }),
    sources: ALL_SOURCES,
    updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
  },
  {
    family: 'openai-codex',
    pattern: /^codex(?:\b|[-.])/iu,
    recommendedHarness: 'minimal',
    scores: Object.freeze({ intelligenceIndex: 79, toolCallingScore: 90, multiTurnScore: 84 }),
    sources: ALL_SOURCES,
    updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
  },
  {
    family: 'openai-o3-o4',
    pattern: /^o[34](?:\b|[-.])/iu,
    recommendedHarness: 'minimal',
    scores: Object.freeze({ intelligenceIndex: 76, toolCallingScore: 86, multiTurnScore: 80 }),
    sources: ALL_SOURCES,
    updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
  },
  {
    family: 'openai-gpt-4.1',
    pattern: /^gpt-4\.1(?:\b|[-.])/iu,
    recommendedHarness: 'minimal',
    scores: Object.freeze({ intelligenceIndex: 71, toolCallingScore: 84, multiTurnScore: 76 }),
    sources: ALL_SOURCES,
    updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
  },
  {
    family: 'openai-gpt-4o',
    pattern: /^(?:gpt-4o|gpt-4\.5|chatgpt-4o|gpt-4-turbo|gpt-4\b)/iu,
    recommendedHarness: 'standard',
    scores: Object.freeze({ intelligenceIndex: 62, toolCallingScore: 77, multiTurnScore: 67 }),
    sources: ALL_SOURCES,
    updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
  },

  // ── Google Gemini ──
  {
    family: 'gemini-pro-frontier',
    pattern: /^gemini-(?:3(?:\.\d+)?|2\.5)-pro/iu,
    recommendedHarness: 'minimal',
    scores: Object.freeze({ intelligenceIndex: 77, toolCallingScore: 86, multiTurnScore: 80 }),
    sources: ALL_SOURCES,
    updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
  },
  {
    family: 'gemini-flash',
    pattern: /^gemini-.*flash/iu,
    recommendedHarness: 'standard',
    scores: Object.freeze({ intelligenceIndex: 64, toolCallingScore: 75, multiTurnScore: 66 }),
    sources: ALL_SOURCES,
    updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
  },
  {
    family: 'gemini-standard',
    pattern: /^gemini-/iu,
    recommendedHarness: 'standard',
    scores: Object.freeze({ intelligenceIndex: 61, toolCallingScore: 73, multiTurnScore: 64 }),
    sources: CORE_SOURCES,
    updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
  },

  // ── DeepSeek ──
  {
    family: 'deepseek-frontier',
    pattern: /^(?:deepseek-v4|deepseek-v3\.2|deepseek-r1|deepseek-reasoner)/iu,
    recommendedHarness: 'minimal',
    scores: Object.freeze({ intelligenceIndex: 75, toolCallingScore: 84, multiTurnScore: 77 }),
    sources: ALL_SOURCES,
    updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
  },
  {
    family: 'deepseek-standard',
    pattern: /^deepseek-/iu,
    recommendedHarness: 'standard',
    scores: Object.freeze({ intelligenceIndex: 64, toolCallingScore: 76, multiTurnScore: 67 }),
    sources: CORE_SOURCES,
    updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
  },

  // ── Alibaba Qwen ──
  {
    family: 'qwen-small-local',
    pattern: /^qwen.*(?:[:-](?:0\.5|1\.5|1\.7|2|3|4|7|8)b(?:\b|[-_]))/iu,
    recommendedHarness: 'guided',
    scores: Object.freeze({ intelligenceIndex: 42, toolCallingScore: 54, multiTurnScore: 44 }),
    sources: CORE_SOURCES,
    updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
  },
  {
    family: 'qwen-3-frontier',
    pattern: /^qwen-?3(?:[-.](?:max|plus)|\b.*(?:max|plus))/iu,
    recommendedHarness: 'minimal',
    scores: Object.freeze({ intelligenceIndex: 72, toolCallingScore: 83, multiTurnScore: 75 }),
    sources: ALL_SOURCES,
    updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
  },
  {
    family: 'qwen-standard',
    pattern: /^(?:qwen|qwq)/iu,
    recommendedHarness: 'standard',
    scores: Object.freeze({ intelligenceIndex: 62, toolCallingScore: 74, multiTurnScore: 64 }),
    sources: CORE_SOURCES,
    updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
  },

  // ── Zhipu GLM ──
  {
    family: 'glm-4.5-plus',
    pattern: /^glm-(?:4\.[5-9]|5|z1)/iu,
    recommendedHarness: 'standard',
    scores: Object.freeze({ intelligenceIndex: 64, toolCallingScore: 75, multiTurnScore: 65 }),
    sources: CORE_SOURCES,
    updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
  },
  {
    family: 'glm-standard',
    pattern: /^glm-/iu,
    recommendedHarness: 'standard',
    scores: Object.freeze({ intelligenceIndex: 56, toolCallingScore: 68, multiTurnScore: 58 }),
    sources: CORE_SOURCES,
    updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
  },

  // ── Mistral ──
  {
    family: 'mistral-large',
    pattern: /^mistral-large/iu,
    recommendedHarness: 'standard',
    scores: Object.freeze({ intelligenceIndex: 61, toolCallingScore: 74, multiTurnScore: 63 }),
    sources: CORE_SOURCES,
    updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
  },
  {
    family: 'mistral-guided',
    pattern: /^(?:mistral|ministral|codestral)/iu,
    recommendedHarness: 'guided',
    scores: Object.freeze({ intelligenceIndex: 47, toolCallingScore: 58, multiTurnScore: 48 }),
    sources: CORE_SOURCES,
    updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
  },

  // ── Small, Local & Weak Tool-Calling Families ──
  {
    family: 'llama-guided',
    pattern: /^llama/iu,
    recommendedHarness: 'guided',
    scores: Object.freeze({ intelligenceIndex: 48, toolCallingScore: 55, multiTurnScore: 46 }),
    sources: CORE_SOURCES,
    updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
  },
  {
    family: 'gemma-guided',
    pattern: /^gemma/iu,
    recommendedHarness: 'guided',
    scores: Object.freeze({ intelligenceIndex: 45, toolCallingScore: 52, multiTurnScore: 43 }),
    sources: CORE_SOURCES,
    updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
  },
  {
    family: 'phi-guided',
    pattern: /^phi(?:\b|[-.\d])/iu,
    recommendedHarness: 'guided',
    scores: Object.freeze({ intelligenceIndex: 44, toolCallingScore: 50, multiTurnScore: 42 }),
    sources: CORE_SOURCES,
    updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
  },
  {
    family: 'mimo-guided',
    pattern: /^mimo/iu,
    recommendedHarness: 'guided',
    scores: Object.freeze({ intelligenceIndex: 46, toolCallingScore: 53, multiTurnScore: 44 }),
    sources: CORE_SOURCES,
    updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
  },
  {
    family: 'nemotron-guided',
    pattern: /^nemotron/iu,
    recommendedHarness: 'guided',
    scores: Object.freeze({ intelligenceIndex: 48, toolCallingScore: 55, multiTurnScore: 46 }),
    sources: CORE_SOURCES,
    updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
  },
  {
    family: 'internlm-guided',
    pattern: /^intern/iu,
    recommendedHarness: 'guided',
    scores: Object.freeze({ intelligenceIndex: 43, toolCallingScore: 50, multiTurnScore: 41 }),
    sources: CORE_SOURCES,
    updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
  },
  {
    family: 'agnes-guided',
    pattern: /^agnes/iu,
    recommendedHarness: 'guided',
    scores: Object.freeze({ intelligenceIndex: 44, toolCallingScore: 48, multiTurnScore: 42 }),
    sources: CORE_SOURCES,
    updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
  },
  {
    family: 'small-local-model',
    pattern: /(?:[:-](?:[1-9]|1[0-4])b(?:\b|[-_])|-mini(?:\b|[-_]))/iu,
    recommendedHarness: 'guided',
    scores: Object.freeze({ intelligenceIndex: 40, toolCallingScore: 48, multiTurnScore: 40 }),
    sources: CORE_SOURCES,
    updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
  },
]);

function normalizeModelId(modelId: string): string {
  // Path prefixes (`models/…`, `openai/…`, `@cf/meta/…`) and dotted platform prefixes (`anthropic.`, `us.anthropic.`) are not part of the family.
  return modelId.trim().replace(/^(?:[^/]+\/)+/u, '').replace(/^(?:[a-z0-9-]+\.)+(?=claude-)/iu, '');
}

export function normalizeHarnessProfileSetting(value: unknown): HarnessProfileSetting | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim().toLowerCase();
  return HARNESS_PROFILE_SETTINGS.has(normalized) ? (normalized as HarnessProfileSetting) : undefined;
}

function asExplicitHarnessProfile(setting: HarnessProfileSetting | undefined): HarnessProfile | undefined {
  return setting && HARNESS_PROFILES.has(setting) ? (setting as HarnessProfile) : undefined;
}

export function resolveHarnessProfile(
  modelId: string,
  setting?: HarnessProfileSetting,
): ModelBenchmarkResolution {
  const normalized = normalizeModelId(modelId);
  const override = asExplicitHarnessProfile(normalizeHarnessProfileSetting(setting));

  for (const entry of MODEL_BENCHMARK_CATALOG) {
    if (entry.pattern.test(normalized)) {
      return Object.freeze({
        effectiveProfile: override ?? entry.recommendedHarness,
        recommendedProfile: entry.recommendedHarness,
        ...(override ? { override } : {}),
        matched: true,
        family: entry.family,
        scores: entry.scores,
        sources: entry.sources,
        updatedAt: entry.updatedAt,
      });
    }
  }

  return Object.freeze({
    effectiveProfile: override ?? 'standard',
    recommendedProfile: 'standard',
    ...(override ? { override } : {}),
    matched: false,
    family: 'unknown',
    sources: EMPTY_SOURCES,
    updatedAt: MODEL_BENCHMARK_SNAPSHOT_DATE,
  });
}
