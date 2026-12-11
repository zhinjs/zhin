export type { AgentStartupConfig } from './agent-startup.js';
export { resolvePerceptionConfig } from './perception-config.js';
export type { PerceptionConfigInput, PerceptionMediaKind, ResolvedPerceptionConfig } from './perception-config.js';
export { applyAiConfigFixes } from './fix-ai-config.js';
export {
  DEPRECATED_AGENT_CONFIG_KEYS,
  findDeprecatedAgentConfigKeys,
  type DeprecatedAgentConfigKey,
} from './deprecated-agent-keys.js';
export {
  DEPRECATED_AGENT_BINDING_KEYS,
  findDeprecatedAgentBindingKeys,
  type DeprecatedAgentBindingKey,
} from './deprecated-agent-binding-keys.js';
export { AgentBindingRegistry } from './agent-binding-registry.js';
export { DEFAULT_ZHIN_AGENT_NAME } from './types.js';
export type {
  AgentBindingConfig,
  ResolvedAgentBinding,
  VenueConfig,
  AIConfig,
} from './types.js';

export type {
  ZhinAgentConfig,
  OnChunkCallback,
  ModelSizeHint,
  ExecApprovalMode,
  CompactionConfig,
  MailboxConfig,
  MailboxGroupMode,
  ScheduleBudgetConfig,
  ScheduleDomainConfig,
} from './zhin-agent-config.js';

export { KEYWORD_TRIGGERS } from './keyword-triggers.js';

export {
  SECTION_SEP,
  HISTORY_CONTEXT_MARKER,
  CURRENT_MESSAGE_MARKER,
} from './zhin-agent-constants.js';

export {
  DEFAULT_ALWAYS_LOADED_TOOLS,
  DEFAULT_DEFERRED_TOOLS_CONFIG,
} from '../tool-catalog/types.js';

export { DEFAULT_CONFIG } from './zhin-agent-defaults.js';

export type { ZhinAgentDependencies } from './zhin-agent-dependencies.js';

export type {
  IAgentTurnProcessor,
  IAgentSessionManager,
  IAgentDiagnostics,
  IAgentConfigurator,
} from './agent-interfaces.js';

export {
  inferModelSize,
  resolveModelSize,
  resolveSkillInstructionMaxChars,
  isPhaseTraceEnabled,
  isPromptTraceEnabled,
  isPromptTraceVerbose,
  isPromptCacheEnabled,
  buildAgentPromptCacheStreamOptions,
} from './zhin-agent-runtime.js';

export type {
  ModelHarnessConfig,
  ModelHarnessConfigItem,
  ModelHarnessRow,
  ResolvedModelHarness,
} from './model-harness.js';

export {
  MODEL_HARNESS_DEFAULTS,
  mergeModelHarnessValues,
  resolveModelHarness,
} from './model-harness-runtime.js';

export { validateModelRuntimeConfig, validateAgentMcpBindings } from '../model-runtime/validation.js';

// ADR 0067：`injectionGuard.confirmHighRisk` 的配置形状
export type {
  ConfirmHighRiskSetting,
  HighRiskConfirmLevel,
  HighRiskConfirmTiers,
  InjectionGuardConfig,
} from '../security/provenance.js';

export {
  isOrthogonalAiConfig,
  normalizeAiConfig,
  expandOrthogonalAiConfig,
  type OrthogonalProviderProtocol,
  type OrthogonalProviderEntry,
  type ModelRefOrChain,
  type OrthogonalVoiceModelsConfig,
  type OrthogonalModelsOverrides,
  type OrthogonalModelsConfig,
  type OrthogonalPersonaConfig,
  type OrthogonalAmbientLevel,
  type OrthogonalTriggersConfig,
  type OrthogonalMemoryMode,
  type OrthogonalMemoryConfig,
  type OrthogonalSecurityProfile,
  type OrthogonalSecurityApproval,
  type OrthogonalSecurityConfig,
  type OrthogonalMcpAgentBinding,
  type OrthogonalMcpServerEntry,
  type OrthogonalMcpEntryInput,
  type OrthogonalMcpConfig,
  type OrthogonalImPeer,
  type A2aPeerAuthConfig,
  type OrthogonalA2aPeerConfig,
  type OrthogonalA2aConfig,
  type OrthogonalAdvancedBudgetConfig,
  type OrthogonalAmbientTuningConfig,
  type OrthogonalAdvancedQueueConfig,
  type OrthogonalAdvancedResilienceConfig,
  type OrthogonalAdvancedContextConfig,
  type OrthogonalAdvancedDebugConfig,
  type OrthogonalAdvancedConfig,
  type OrthogonalAiConfig,
  type ConfigDeprecationSeverity,
  type ConfigDeprecationNotice,
  type NormalizeAiConfigResult,
  type ExpandedA2aMailboxPeerConfig,
  type ExpandedAiConfig,
} from './orthogonal-config.js';
