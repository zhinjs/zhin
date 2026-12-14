import {
  resolveHarnessProfile,
  type HarnessProfile,
  type HarnessProfileSetting,
} from '@zhin.js/ai';

export interface ModelPromptStrategy {
  readonly family: string;
  readonly harnessProfile: HarnessProfile;
  readonly contextWindowThreshold: number;
  readonly preferConcise: boolean;
  readonly detailedToolInstructions: boolean;
  readonly detailedSecurityRules: boolean;
  readonly strictToolGrounding: boolean;
  readonly maxPromptChars: number;
  readonly style: 'concise' | 'balanced' | 'detailed';
}

export const DEFAULT_STRATEGY: ModelPromptStrategy = Object.freeze({
  family: 'unknown',
  harnessProfile: 'standard',
  contextWindowThreshold: 128000,
  preferConcise: true,
  detailedToolInstructions: true,
  detailedSecurityRules: true,
  strictToolGrounding: false,
  maxPromptChars: 80000,
  style: 'balanced',
});

const STRATEGY_BY_HARNESS_PROFILE: Readonly<Record<HarnessProfile, Omit<ModelPromptStrategy, 'family'>>> = Object.freeze({
  minimal: Object.freeze({
    harnessProfile: 'minimal',
    contextWindowThreshold: 200000,
    preferConcise: true,
    detailedToolInstructions: false,
    detailedSecurityRules: true,
    strictToolGrounding: false,
    maxPromptChars: 80000,
    style: 'concise',
  }),
  standard: Object.freeze({
    harnessProfile: 'standard',
    contextWindowThreshold: 128000,
    preferConcise: true,
    detailedToolInstructions: true,
    detailedSecurityRules: true,
    strictToolGrounding: false,
    maxPromptChars: 80000,
    style: 'balanced',
  }),
  guided: Object.freeze({
    harnessProfile: 'guided',
    contextWindowThreshold: 32768,
    preferConcise: true,
    detailedToolInstructions: true,
    detailedSecurityRules: true,
    strictToolGrounding: true,
    maxPromptChars: 40000,
    style: 'detailed',
  }),
});

export function resolveModelStrategy(
  modelId: string,
  harnessProfileOverride?: HarnessProfileSetting,
): ModelPromptStrategy {
  const resolution = resolveHarnessProfile(modelId, harnessProfileOverride);
  const preset = STRATEGY_BY_HARNESS_PROFILE[resolution.effectiveProfile];
  return Object.freeze({
    family: resolution.family,
    ...preset,
  });
}
