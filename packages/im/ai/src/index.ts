/**
 * Framework-agnostic AI engine.
 *
 * Provides AI provider abstractions, agent loop, session management,
 * memory & compaction utilities with ZERO dependency on IM/Bot concepts.
 * Can be used in any Node.js application.
 * @module @zhin.js/ai
 */

export { DEFAULT_MAX_OUTPUT_TOKENS, resolveEffectiveOutputTokens } from './llm/llm-api-runtime.js';

// ── LLM engine core (ADR 0009) ──
export { projectProviderDiagnostics, PROVIDER_STATE_OMITTED } from './llm/provider-diagnostics.js';
export {
  resolveProviderConfigResilience,
  createAssistantMessageEventStream,
  createContext,
  createUserMessage,
  validateToolCall,
  type ValidateToolCallOptions,
  toolCallFromContentBlock,
  stringParamTool,
  ToolCallValidationError,
  isLlmAgentMessage,
  isEventMessage,
  repairAgentMessagesForLlm,
  stripAssistantProviderState,
  stripProviderOpaqueAssistantState,
  EMPTY_TOKEN_USAGE,
  DEFAULT_STEERING_MODE,
  DEFAULT_FOLLOW_UP_MODE,
  agentLoop,
  agentContextFrom,
  assistantText,
  assistantAnswerText,
  parseLenientJsonObject,
  registerStructuredOutputPromptText,
  CompletionFailureError,
  isSdkId,
  SDK_IDS,
  agentToolToLlmTool,
  agentToolsToLlmTools,
  condenseToolDescription,
  resolveToolDescription,
  MINIMAL_TOOL_DESCRIPTION_MAX_CHARS,
  type AgentToolToLlmToolOptions,
  formatRedactedJson,
  buildPromptCacheKey,
  supportsPromptCacheSdk,
  isStreamPromptCacheEnabled,
  splitSystemPrompt,
  emitCachePlan,
  resolveCachePlanProtocol,
  isTieredParallelTool,
  mergeToolsAppendOnly,
  DEFAULT_PROVIDER_MEDIA,
  filterMediaBlocksForProvider,
  mediaBlockPlaceholder,
  mediaRefToInline,
  isMediaBlockRef,
  isMediaContentBlock,
  AiHttpTransport,
  createAiHttpTransport,
  resolveAiProxyUrl,
} from './llm/index.js';
export type {
  PromptCacheRetention,
  SystemPromptSplit,
  CachePlanProtocol,
  CachePlanMessageDescriptor,
  CachePlanSystem,
  CachePlanInput,
  AnthropicCacheBreakpoints,
  AnthropicCachePlan,
  OpenAiCachePlan,
  GoogleCachePlan,
  DeepSeekCachePlan,
  CachePlan,
  LlmToolChoice,
  ProviderMediaKind,
  AiHttpTransportOptions,
} from './llm/index.js';
export type {
  Context,
  Model,
  ModelApi,
  ModelInputModality,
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
  ContentBlock,
  TextContentBlock,
  MediaContentBlock,
  MediaBlockRef,
  LlmTool,
  ParsedToolCall,
  AgentEvent,
  ThinkingLevel,
  ToolExecutionMode,
  QueueMode,
  LlmRequestInput,
  LlmRequestObservation,
  StreamOptions,
  AssistantStreamEvent,
  AssistantMessageEventStream,
  ApiProviderRegistration,
  AgentLoopConfig,
  AgentContext,
  BeforeToolCallContext,
  BeforeToolCallResult,
  AfterToolCallContext,
  ToolExecutionCause,
  TokenUsage,
  SdkId,
  LlmCompletionPort,
} from './llm/index.js';
export { renderContextMessage } from './llm/index.js';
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
} from './llm/index.js';
export type {
  ProviderErrorClassification,
  ProviderErrorKind,
  ProviderResilienceConfig,
  ProviderResilienceEvent,
  ProviderTimers,
  ResilientCompletionOptions,
} from './llm/index.js';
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
} from './llm/index.js';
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
} from './llm/index.js';
export { finishFailureKind, resolveFinish } from './llm/index.js';
export type { FinishFailureKind, FinishInput, FinishOutcome } from './llm/index.js';

// ── Core AI Types ──
export type {
  AmbientEngagementConfig,
  WorkroomModelProcessingConfig,
  ModelHarnessConfig,
  ModelHarnessOverride,
  SceneEventWakeConfig,
  TextCompletionPort,
  ChatMessage,
  TextCompleteResult,
  ToolCall,
  MessageRole,
  AgentTool,
  AgentToolExecutionContext,
  AgentConfig,
  AgentResult,
  ToolResultTransformInput,
  ToolResultTransform,
  ToolFilterOptions,
  Usage,
  JsonSchema,
  ToolContext,
} from './types.js';

// ── Providers ──
export {
  MODEL_BENCHMARK_CATALOG,
  MODEL_BENCHMARK_SNAPSHOT_DATE,
  normalizeHarnessProfileSetting,
  resolveHarnessProfile,
  type HarnessProfile,
  type HarnessProfileSetting,
  type ModelBenchmarkSource,
  type ModelBenchmarkScores,
  type ModelBenchmarkCatalogEntry,
  type ModelBenchmarkResolution,
} from './providers/model-benchmark-catalog.js';
export type {
  ImageGenerateRequest,
  ImageGenerateResult,
  ImageGenerationDefaults,
} from './image-generation.js';

// ── Agent Engine (utilities, not the legacy Agent class) ──
export {
  sanitizeToolResult,
  compactMediaToolJsonForModel,
  isMediaToolWithBinaryPayload,
  parseMediaToolResultForOutbound,
  MEDIA_TOOL_NAMES_WITH_BINARY_JSON,
  relativizeCwdPaths,
  stripHallucinatedToolCalls,
  isOmittedToolSummary,
  TOOL_RESULT_OMITTED_PLAIN,
} from './agent/tool-result-sanitizer.js';
export type { ToolResultSanitizerOptions } from './agent/tool-result-sanitizer.js';
export { filterTools, tokenize } from './agent/tool-filter.js';
export {
  buildDocumentFrequency,
  createIdfFn,
  scoreWeightedTfidfOverlap,
  collectSkillWeightedTerms,
  collectTermSet,
} from './agent/tfidf.js';
export {
  mergeToolsByName,
  isReservedToolName,
  isBuiltinToolSource,
} from './agent/tool-naming.js';
export type {
  ToolNamePolicyOptions,
  ToolNamePolicyWarning,
  MergeToolsByNameResult,
} from './agent/tool-naming.js';

// ── Agent memory scope ──
export { resolveAgentScopedSessionId } from './memory/agent-scoped-session.js';
export type { AgentMemoryScope } from './memory/agent-scoped-session.js';

// ── Context & Compaction ──
export {
  DEFAULT_CONTEXT_TOKENS,
  estimateTokens,
  estimateMessagesTokens,
  AUTOCOMPACT_BUFFER_TOKENS,
  MAX_CONSECUTIVE_AUTOCOMPACT_FAILURES,
  // ── AgentMessage compaction (ADR 0010) ──
  estimateContextFixedTokens,
  estimateAgentMessageTokens,
  estimateAgentMessagesTokens,
  findKeepRecentStartIndex,
  snapCompactionStartIndex,
  microCompactAgentMessages,
  autoCompactAgentMessagesIfNeeded,
  compactAgentMessages,
  createAgentCompactionState,
  isContextOverflowError,
  summaryAsAgentUserMessage,
  shouldAutoCompactAgentMessages,
} from './compaction/index.js';
export type {
  AgentCompactionConfig,
  AgentCompactionExecution,
  AgentMessageCompactionConfig,
  AgentCompactionState,
  AgentCompactResult,
  AgentMicroCompactResult,
  AgentMicroCompactOptions,
} from './compaction/index.js';

// ── Micro-Compact ──
export {
  microCompactMessages,
  COMPACTABLE_TOOLS,
  CLEARED_MESSAGE,
  DEFAULT_KEEP_RECENT_TOOL_RESULTS,
} from './compaction/index.js';
export type {
  MicroCompactOptions,
  MicroCompactResult,
} from './compaction/index.js';

// ── Tool Search Cache ──
export { CachedToolFilter, computeToolSetHash } from './agent/tool-filter.js';

// ── Chat-history models & context config ──
export { CHAT_MESSAGE_MODEL, CONTEXT_SUMMARY_MODEL } from './memory/context-manager.js';
export type { ContextConfig } from './memory/context-manager.js';

// ── Agent session persistence ──
export {
  AGENT_SESSION_SOURCE_MODEL,
  agentSessionSourceFields,
  AGENT_MESSAGE_QUERY_VERSION,
  AGENT_MESSAGE_QUERY_MODEL,
  normalizeConversationEventId,
  agentMessageQueryFields,
  AGENT_SESSION_MODEL,
  AGENT_MESSAGE_MODEL,
  AGENT_SUMMARY_MODEL,
  serializeAgentMessage,
  parseAgentMessageRow,
  agentMessageRowToLlm,
} from './memory/agent-db-models.js';
export type {
  AgentSessionRecord,
  AgentSessionStatus,
  CreateAgentSessionInput,
  AgentMessageRow,
  AgentSummaryRecord,
  AgentMessageExtra,
} from './memory/agent-db-models.js';
export {
  MEMORY_ENTRY_MODEL,
  MEMORY_ENTRY_ADDED_COLUMNS,
  MEMORY_ENTRY_KINDS,
  MEMORY_ENTRY_HISTORY_LIMIT,
  parseMemoryTags,
  serializeMemoryTags,
  parseMemoryHistory,
  isMemoryEntryKind,
  normalizeMemoryKind,
  renderMemoryEntriesMarkdown,
} from './memory/memory-entry-models.js';
export type {
  MemoryEntryScope,
  MemoryEntryKind,
  MemoryEntryTrustLevel,
  MemoryEntryVersion,
  MemoryEntryRecord,
  MemoryEntryUpsertInput,
  MemoryEntrySearchInput,
} from './memory/memory-entry-models.js';
export {
  InMemoryMemoryEntryRepository,
  DatabaseMemoryEntryRepository,
  ensureMemoryEntryColumns,
  isMemoryEntryExpired,
} from './memory/memory-entry-repository.js';
export type { MemoryEntryRepository, MemoryEntryLocator, MemoryEntryListInput } from './memory/memory-entry-repository.js';
export { tokenizeForBm25, rankBm25, rankMemoryEntries, memoryEntryDocument } from './memory/memory-bm25.js';
export type { Bm25Options, Bm25Hit } from './memory/memory-bm25.js';
export {
  RUNTIME_CONTEXT_MARKER,
  escapeHostMarkers,
  isRuntimeContextMarkerText,
} from './llm/types/runtime-context.js';
export {
  parseAgentMessageExtra,
  renderUserMessageForLlm,
  normalizeUserMessageForStorage,
  userMessageBody,
  userMessagePlainText,
  type AgentMessageQuoteExtra,
} from './memory/user-message-presentation.js';
export type { AppendMessagesOptions } from './memory/context-repository.js';

export {
  AgentSessionStore,
  MemoryAgentSessionStore,
} from './memory/agent-session-store.js';
export type {
  AgentSessionRepository,
  AgentSessionStoreConfig,
} from './memory/agent-session-store.js';
export { PersistenceUnavailableError } from './memory/persistence-error.js';

export {
  DatabaseContextRepository,
  MemoryContextRepository,
  createMemoryContextRepository,
} from './memory/context-repository.js';
export type {
  ContextRepository,
  ContextRepositoryConfig,
  SaveSummaryOptions,
} from './memory/context-repository.js';
export type { DeferredToolSessionSnapshot, DeferredToolEvictionListener } from './memory/deferred-tool-session.js';
export {
  EMPTY_DEFERRED_TOOL_SNAPSHOT,
  getLoadedToolNamesFromSnapshot,
  getLoadedToolNamesInLoadOrder,
  touchToolInSnapshot,
  touchToolsInSnapshot,
  addSkillToSnapshot,
} from './memory/deferred-tool-session.js';
export type { SessionBranchPoint } from './memory/session-tree.js';
export {
  collectAbandonedPathRows,
  abandonedRowsToMessages,
  branchSummaryAsUserMessage,
  BRANCH_SUMMARY_PREFIX,
} from './memory/branch-summarization.js';
export {
  buildActivePathRows,
  listUserBranchPoints,
} from './memory/session-tree.js';

// ── Output Parsing ──
export { parseOutput, renderToPlainText, renderToSatori } from './output.js';
export type {
  TextElement,
  ImageElement,
  AudioElement,
  VideoElement,
  CardField,
  CardButton,
  CardElement,
  FileElement,
  OutputElement,
} from './output.js';

// ── Rate Limiter ──
export { RateLimiter } from './rate-limiter.js';
export type { RateLimitConfig, RateLimitResult } from './rate-limiter.js';

// ── Tone Detector ──
export { detectTone } from './tone-detector.js';
export type { Tone } from './tone-detector.js';

// ── Agent stream wire format (ADR 0039 P0) ──
export {
  ZHIN_SESSION_ID_HEADER,
  AGENT_STREAM_MEDIA_TYPE,
  ZHIN_AGENT_SESSION_API_PREFIX,
  AgentStreamEventType,
  formatAgentStreamNdjsonLine,
  createAgentStreamReduceState,
  reduceAgentStreamEvent,
} from './agent-stream.js';
export type {
  AgentStreamEvent,
  AgentStreamEventTypeName,
  StartAgentSessionResponse,
  ContinueAgentSessionBody,
  ContinueAgentSessionResponse,
  AgentStreamReduceState,
} from './agent-stream.js';

export type {
  JournalStore,
  JournalRunSummary,
} from './journal-store.js';

export {
  createAgentStreamNdjsonParserState,
  parseAgentStreamNdjsonChunk,
  flushAgentStreamNdjsonParser,
  iterateAgentStreamNdjson,
  foldAgentStreamNdjson,
} from './agent-stream-consumer.js';
export type {
  AgentStreamNdjsonParserState,
  FoldAgentStreamOptions,
} from './agent-stream-consumer.js';

// ── Tool policy (ADR 0039 P1) ──
export {
  toolApprovalAlways,
  toolApprovalOnce,
  toolApprovalNever,
} from './tool-policy.js';
export type {
  ToolApprovalMode,
  ToolApprovalPolicy,
  ToolToModelOutputInput,
  ToolToModelOutputFn,
} from './tool-policy.js';

// ── MCP qualified names ──
export {
  formatMcpQualifiedToolName,
  parseMcpQualifiedToolName,
  isMcpQualifiedToolName,
  parseLegacyMcpToolName,
  resolveMcpConnectionFromToolName,
} from './mcp-qualified-name.js';

// ── Authorization / HITL stream payloads ──
export type {
  AuthorizationRequiredData,
  AuthorizationCompletedData,
  InputRequestedData,
  InputCompletedData,
} from './authorization-events.js';

// Structured decisions are independent of text completion and IM orchestration.
export type {
  JsonValue, ChoiceQuestion, ScoreCriteria, ScoreQuestion, NoulQuestion,
  DecisionQuestion, DecisionQuestions, ChoiceAnswer, ScoreAnswer, NoulAnswer,
  DecisionAnswer, DecisionRequest, DecisionResult, DecisionOptions, DecisionProvider,
} from './decision/index.js';

export { createPromptContextBlock, createPromptStateBlock, projectPromptContext } from './memory/prompt-context.js';
export { trimFinishedToolResults, lastTurnStart, FINISHED_TOOL_RESULT_KEEP_CHARS } from './memory/tool-result-trim.js';
export {
  projectParticipantHeaders, parseParticipantHeader, buildStoredHeader, renderParticipantHeader, shortHeaderOf,
  factsFromActor, factsFromBot, factsFromAssistantActor, mergeHeaderRoles, muteTimeFromExpiry, formatHeaderInstant,
  renderQuoteLine, stripLeakedParticipantHeaders, stripLeakedParticipantHeadersInStream,
  HEADER_TIME_INTERVAL_MS, QUOTE_INLINE_MAX_CHARS,
  type ParticipantFacts, type BotHeaderFacts, type HeaderFormatOptions,
} from './memory/participant-header.js';
export {
  MessageAliasTable, UnconfirmedMessageAliasError, indexMessageAliases, isMessageAlias, messageAliasOf, resolveMessageAliasArguments,
  assignRowAliasSeqs, payloadMessageId,
  type MessageAliasIndex, type MessageAliasAssignment,
} from './memory/message-alias.js';

export {
  HEADER_VALUE_MAX_CHARS,
  RESERVED_SENDER_IDS,
  SYSTEM_SENDER_ID,
  escapeHeaderValue,
  quoteEventValue,
  renderSenderId,
  formatHeader,
} from './memory/message-header.js';

export {
  STATE_CHANGE_PREFIX,
  MEMBER_PROFILE_FIELDS,
  formatEventClock,
  formatMemberChangedLine,
  formatMemberPresenceLine,
  createMemberChangedEvent,
  createMemberPresenceEvent,
} from './memory/event-message.js';
export type { MemberProfileField, EventMessageSource } from './memory/event-message.js';
export {
  renderEventsForProvider,
  createLlmMessageProjection,
  isMidConversationSystemMessage,
} from './memory/event-rendering.js';
export type { MidConversationSystemMessage } from './memory/event-rendering.js';
export {
  MID_CONVERSATION_SYSTEM_VALUES,
  isMidConversationSystem,
  isLocalEndpoint,
  resolveMidConversationSystem,
} from './llm/mid-conversation-system.js';
export type { MidConversationSystem } from './llm/mid-conversation-system.js';
export { parsePartialJson } from './llm/partial-json.js';
