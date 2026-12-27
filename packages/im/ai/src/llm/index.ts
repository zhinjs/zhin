export type {
  TextContentBlock,
  MediaContentBlock,
  MediaBlockRef,
  AnthropicThinkingProviderOptions,
  ThinkingProviderOptions,
  ThinkingContentBlock,
  ToolCallContentBlock,
  ToolCallInputError,
  ContentBlock,
  UserContentBlock,
  ToolResultContentBlock,
} from './types/content-block.js';
export { isMediaBlockRef, isMediaContentBlock } from './types/content-block.js';
export {
  DEFAULT_PROVIDER_MEDIA,
  filterMediaBlocksForProvider,
  mediaBlockPlaceholder,
  mediaRefToInline,
  type ProviderMediaKind,
} from './convert/media-blocks.js';

export type { TokenUsage } from './types/agent-message.js';
export type {
  AgentMessage,
  ConversationActor,
  ConversationQuote,
  ConversationTurnCause,
  ContextBlock,
  ContextMessage,
  UserMessage,
  AssistantMessage,
  ToolResultMessage,
  CustomAgentMessage,
  EventMessage,
  AssistantStopReason,
  TokenCost,
} from './types/agent-message.js';
export {
  EMPTY_TOKEN_USAGE,
  isLlmAgentMessage,
  isEventMessage,
  createUserMessage,
  renderContextMessage,
} from './types/agent-message.js';
export {
  repairAgentMessagesForLlm,
  stripAssistantProviderState,
  stripProviderOpaqueAssistantState,
} from './repair-agent-messages.js';

export type {
  Model,
  ModelApi,
  ModelInputModality,
  ModelCostRates,
  OpenAiCompatFlags,
} from './types/model.js';

export type { Context } from './types/context.js';
export { createContext } from './types/context.js';

export type { LlmTool, ParsedToolCall } from './types/tool.js';

export type {
  AgentEvent,
  AgentMessageDelta,
  ThinkingLevel,
  ToolExecutionMode,
} from './types/agent-event.js';

export type { QueueMode } from './types/queue-mode.js';
export { DEFAULT_STEERING_MODE, DEFAULT_FOLLOW_UP_MODE } from './types/queue-mode.js';

export {
  resolveProviderConfigResilience,
  resolveEffectiveOutputTokens,
  createAssistantMessageEventStream,
} from './llm-api-runtime.js';
export type {
  LlmRequestInput,
  LlmRequestObservation,
  LlmToolChoice,
  StreamOptions,
  StreamFn,
  StreamSimpleFn,
  ApiProviderRegistration,
  AssistantStreamEvent,
  AssistantMessageEventStream,
  LlmCompletionPort,
} from './llm-api-runtime.js';

export {
  validateToolCall,
  type ValidateToolCallOptions,
  toolCallFromContentBlock,
  stringParamTool,
  ToolCallValidationError,
} from './validate-tool-call.js';

export { agentLoop, agentContextFrom } from './agent-loop.js';
export {
  DEFAULT_PROVIDER_RESILIENCE,
  ProviderRequestError,
  callerSignalForAttempt,
  classifyProviderError,
  hasAttemptResilienceContext,
  isUnsentRequestError,
  createResilientCompletionPort,
  describeProviderFailure,
  providerFailureKind,
  isProviderFailureMessage,
  resolveProviderResilienceConfig,
} from './provider-resilience.js';
export type {
  ProviderErrorClassification,
  ProviderErrorKind,
  ProviderResilienceConfig,
  ProviderResilienceEvent,
  ProviderTimers,
  ResilientCompletionOptions,
} from './provider-resilience.js';
export {
  AUTH_FALLBACK_COOLDOWN_MS,
  BILLING_FALLBACK_COOLDOWN_MS,
  CONSECUTIVE_TIMEOUTS_TO_SWITCH,
  MAX_FALLBACK_SKIP_MS,
  MODEL_FALLBACK_NOTICE,
  ACCOUNT_FALLBACK_NOTICE,
  fallbackNotice,
  ModelAvailabilityRegistry,
  QUOTA_FALLBACK_COOLDOWN_MS,
  TIMEOUT_FALLBACK_COOLDOWN_MS,
  TIMEOUT_GLOBAL_OPERATIONS,
  TIMEOUT_GLOBAL_WINDOW_MS,
  activeFallbackEndpoint,
  createFallbackCompletionPort,
  estimateRequestTokens,
  fallbackTranscriptFit,
  modelAvailability,
  classifyFallbackFailure,
  modelFallbackFailure,
  modelFallbackResetAt,
  nextPacificMidnight,
  pruneFallbackStreamOptions,
  requiredInputModalities,
} from './model-fallback.js';
export type {
  FallbackCompletionOptions,
  FallbackUnfitReason,
  ModelFallbackCandidate,
  ModelFallbackEndpoint,
  ModelFallbackEvent,
  ModelFallbackReason,
  ModelFallbackNotice,
  ModelFallbackTarget,
  ModelUnavailability,
} from './model-fallback.js';
export { finishFailureKind, resolveFinish } from './bridge/finish-reason.js';
export type { FinishFailureKind, FinishInput, FinishOutcome } from './bridge/finish-reason.js';
export { isTieredParallelTool, mergeToolsAppendOnly, TIERED_PARALLEL_TOOL_NAMES } from './tiered-tool-buckets.js';
export type {
  AgentLoopConfig,
  AgentContext,
  BeforeToolCallContext,
  BeforeToolCallResult,
  AfterToolCallContext,
  ToolExecutionCause,
} from './agent-loop.js';

export { assistantText, assistantAnswerText, CompletionFailureError } from './convert/openai-bridge.js';


export {
  agentToolToLlmTool,
  agentToolsToLlmTools,
  condenseToolDescription,
  resolveToolDescription,
  MINIMAL_TOOL_DESCRIPTION_MAX_CHARS,
  type AgentToolToLlmToolOptions,
} from './tool-bridge.js';

export { formatRedactedJson, redactValueForLog } from './redact-request-body.js';

export {
  SDK_IDS,
  isSdkId,
} from './sdk-registry.js';
export type { SdkId } from './sdk-registry.js';
export {
  AiHttpTransport,
  createAiHttpTransport,
  resolveAiProxyUrl,
  type AiHttpTransportOptions,
} from './http-transport.js';



export { parseLenientJsonObject } from './bridge/lenient-json.js';
export { registerStructuredOutputPromptText } from './bridge/prompt-structured-output.js';
export {
  buildPromptCacheKey,
  supportsPromptCacheSdk,
  isStreamPromptCacheEnabled,
  splitSystemPrompt,
  emitCachePlan,
  resolveCachePlanProtocol,
  type PromptCacheRetention,
  type SystemPromptSplit,
  type CachePlanProtocol,
  type CachePlanMessageDescriptor,
  type CachePlanSystem,
  type CachePlanInput,
  type AnthropicCacheBreakpoints,
  type AnthropicCachePlan,
  type OpenAiCachePlan,
  type GoogleCachePlan,
  type DeepSeekCachePlan,
  type CachePlan,
} from './prompt-cache.js';
