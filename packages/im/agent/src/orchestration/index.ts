/**
 * Phase 5A — Durable AgentTask Orchestration Engine, TaskSupervisor, CAS Board,
 * Barrier Join, Cross-Layer `input-required` Bubbling, Boot Recovery, and 5
 * Orthogonal Collaboration Control Primitives.
 *
 * @module @zhin.js/agent/orchestration
 */

export {
  AGENT_TASK_STATES,
  ALLOWED_TASK_TRANSITIONS,
  BoardVersionConflictError,
  DEFAULT_PROGRESS_THROTTLE_MS,
  DEFAULT_TASK_RETENTION_MS,
  INJECTION_ID_PREFIX,
  JOIN_GROUP_ID_PREFIX,
  TASK_ID_PREFIX,
  TERMINAL_TASK_STATES,
  canTransitionTaskState,
  generateInjectionId,
  generateJoinGroupId,
  generateTaskId,
  isAgentTaskState,
  isTerminalTaskState,
} from './types.js';
export type {
  AgentPeer,
  AgentPeerLocation,
  AgentPeerSkill,
  AgentTask,
  AgentTaskKind,
  AgentTaskPromptRecord,
  AgentTaskPromptStatus,
  AgentTaskRecord,
  AgentTaskState,
  AskWithPromotionInput,
  AskWithPromotionResult,
  BoardWriteResult,
  BubbleInputRequiredInput,
  BubbledInputEvent,
  CancelTaskCascadeResult,
  CoordinatorWakeUpEvent,
  EngagementBoardEntry,
  EngagementBoardKind,
  EngagementBoardTodoStatus,
  FanOutDispatchHandle,
  FanOutDispatchInput,
  FollowUpTaskInput,
  FollowUpTaskResult,
  InputResolvedEvent,
  ProgressAggregator,
  ProgressAggregatorOptions,
  ProgressBatchFlush,
  PromoteTaskInput,
  RespondInputRequest,
  RespondInputResult,
  TaskDispatchInput,
  TaskFollowUpEvent,
  TaskFollowUpInjection,
  TaskInputPromptRequest,
  TaskJoinMode,
  TaskJoinResult,
  TaskJoinSpec,
  TaskJoinStatus,
  TaskProgressEvent,
  TaskRecoveryPolicy,
  TaskRecoveryReport,
  TaskStateChangedEvent,
  TaskTransport,
  TaskTransportDispatchPayload,
  TaskTransportDispatchResult,
  TaskTransportStatusResult,
  WriteBoardEntryInput,
} from './types.js';

export {
  AGENT_TASKS_MODEL,
  AGENT_TASKS_TABLE,
  AGENT_TASK_PROMPTS_MODEL,
  AGENT_TASK_PROMPTS_TABLE,
  DatabaseTaskStorePersistenceAdapter,
  DurableTaskStore,
  ENGAGEMENT_BOARD_MODEL,
  ENGAGEMENT_BOARD_TABLE,
  InMemoryTaskStorePersistenceAdapter,
  defineOrchestrationDatabaseModels,
} from './task-store.js';
export type {
  BoardReadFilter,
  CreateTaskInput,
  DurableTaskStoreOptions,
  HydrateTaskStoreResult,
  PromptListFilter,
  PruneTaskStoreResult,
  TaskListFilter,
  TaskStorePersistenceAdapter,
  TaskTreeSnapshot,
  UpdateTaskStatePatch,
} from './task-store.js';

export {
  TaskRecoveryCoordinator,
  TaskSupervisor,
} from './task-supervisor.js';
export type {
  ListPeersFilter,
  TaskRecoveryCoordinatorOptions,
  TaskSupervisorOptions,
} from './task-supervisor.js';

export {
  MAX_ORCHESTRATION_OUTPUT_CHARS,
  ORCHESTRATION_TOOL_NAMES,
  ORCHESTRATION_TOOL_SOURCE,
  createOrchestrationTools,
} from './tools.js';
export type {
  CreateOrchestrationToolsOptions,
  OrchestrationToolBinding,
  OrchestrationToolName,
} from './tools.js';
