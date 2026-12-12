import type { AgentOutputElement } from '../outbound/agent-output.js';
/**
 * TurnEvent — structured event union for the AsyncGenerator streaming API.
 *
 * Consumed by processMessageStream() callers; produced by the turn pipeline.
 */
import type { ToolExecutionCause, Usage, TokenUsage } from '@zhin.js/ai';
import type { DecisionObservation } from '../decision/types.js';

export interface TurnUsage {
  reported?: TokenUsage['reported'];
  cacheWriteTokens?: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  /** Prompt tokens served from the provider's prompt cache, when reported. */
  cacheReadTokens?: number;
  /** Completion tokens spent on reasoning (e.g. Gemini thoughts), when reported. */
  reasoningTokens?: number;
}

export type TurnEvent =
  | TurnStartEvent
  | ChunkEvent
  | CapabilityResolutionEvent
  | DecisionEvaluationEvent
  | MediaResolutionEvent
  | IterationStartEvent
  | ToolCallEvent
  | ToolResultEvent
  | ToolDeniedEvent
  | ToolFailedEvent
  | ToolCancelledEvent
  | ThinkingEvent
  | UsageEvent
  | TurnEndEvent
  | TurnErrorEvent
  | TurnCancelledEvent
  | TurnBudgetExceededEvent
  | McpConnectEvent
  | McpToolCallEvent;

export interface TurnStartEvent {
  type: 'turn_start';
  sessionId: string;
  turnId: string;
  /** Native inbound message anchor when the turn originates from IM. */
  sourceMessageId?: string;
}

/** Operational metadata only: never contains request text, candidate content, or credentials. */
export interface DecisionEvaluationEvent extends DecisionObservation {
  type: 'decision_evaluation';
}

export interface ChunkEvent {
  type: 'chunk';
  text: string;
  accumulated: string;
}

export interface IterationStartEvent {
  type: 'iteration_start';
  iteration: number;
  /** Absent for continuous interactive execution. */
  maxIterations?: number;
}

/** Immutable capability plan selected before model execution. */
export interface CapabilityResolutionEvent {
  type: 'capability_resolution';
  mode: 'deferred' | 'direct';
  resolvedBy: 'execution-plan' | 'affinity' | 'session';
  tools: string[];
  skills: string[];
  missingTools: string[];
  missingSkills: string[];
  /**
   * #1250 b33: `empty_execution_plan` (the plan named no tool or skill, so the tools were chosen from the
   * prompt) and `no_tools` (the turn runs without any tool). Absent when there is nothing to warn about.
   */
  warnings?: string[];
  /**
   * #1250 b33, unattended turns only: selected tools that will be denied before running (`denied`), and
   * tools whose approval goes to the automatic reviewer (`reviewed`, `execApprovalMode: auto`).
   */
  unattendedApproval?: Readonly<{ review: 'auto' | 'none'; denied: string[]; reviewed: string[] }>;
}

/** Durable terminal fact for one inbound media item. */
export interface MediaResolutionEvent {
  type: 'media_resolution';
  index: number;
  mediaKind: 'image' | 'audio' | 'video' | 'file';
  status: 'accepted' | 'derived' | 'unsupported' | 'rejected' | 'failed';
  code: string;
  /** Set when the text came from the perception pre-pass (`code: 'media_perception'`). */
  provenance?: {
    source: 'media_perception';
    provider: string;
    model: string;
    cached: boolean;
  };
  /**
   * #1250 trace-media-perception-provenance-clipped: the perception description injected for this item
   * (untrusted, derived from user media). The trace keeps it bounded and marks truncation.
   */
  description?: string;
}

export interface ToolCallEvent {
  type: 'tool_call';
  toolName: string;
  args: Record<string, unknown>;
  toolUseId: string;
  causedBy?: ToolExecutionCause;
}

export interface ToolResultEvent {
  type: 'tool_result';
  toolName: string;
  output: unknown;
  durationMs: number;
  toolUseId: string;
  /** Successful file mutation at the exact path approved for execution, not the model's raw argument. */
  fileChange?: Readonly<{ path: string }>;
  causedBy?: ToolExecutionCause;
}

export interface ToolDeniedEvent {
  type: 'tool_denied';
  toolName: string;
  toolUseId: string;
  policy: string;
  reason: string;
  causedBy?: ToolExecutionCause;
}

export interface ToolFailedEvent {
  type: 'tool_failed';
  toolName: string;
  toolUseId: string;
  error: string;
  durationMs: number;
  causedBy?: ToolExecutionCause;
}

export interface ToolCancelledEvent {
  type: 'tool_cancelled';
  toolName: string;
  toolUseId: string;
  reason: string;
  durationMs: number;
  causedBy?: ToolExecutionCause;
}

export interface ThinkingEvent {
  type: 'thinking';
  text: string;
}

/** Per-model-iteration usage, emitted before the next tool/model iteration. */
export interface UsageEvent {
  type: 'usage';
  /** Correlates usage with the observed model attempt; absent in older/custom producers. */
  requestId?: string;
  provider?: string;
  model?: string;
  durationMs?: number;
  stopReason?: string;
  /**
   * Short hash of the request prefix (system prompt + tool definitions), so readers can tell
   * whether adjacent requests could have hit a prompt cache (#1250).
   */
  prefixHash?: string;
  /**
   * What the call was for when it is not the turn's own chat request (#1250): `media_perception` is the
   * perception pre-pass that described inbound media the turn's model cannot take.
   */
  purpose?: 'media_perception';
  usage: TurnUsage;
}

export interface TurnEndEvent {
  type: 'turn_end';
  output: AgentOutputElement[];
  usage: TurnUsage;
  /**
   * #1250 b33: the visible reply is the framework's fallback text, not model output. `no_tools`: the model
   * had no tool and wrote nothing; `tool_denied`: every tool call was denied (`tools` names them);
   * `empty_reply`: the model returned no visible text.
   */
  fallback?: ReplyFallback;
  /**
   * #1250 b40 schedule-failed-run-marked-ok: the turn ended on a failed model request; its visible
   * reply (if any) is the failure text, not model output. `kind` is the failure class (`network`,
   * `server`, `timeout`, ... or `unknown`); `service` the display name of the selected model's account.
   */
  modelFailure?: Readonly<{ kind: string; message: string; service?: string; provider?: string; model?: string }>;
  /**
   * #1250 `scheduled-delivery-counts-as-background`: set by the turn engine when no recorded source
   * (tool result, background message, perception, scheduled prompt, delegated report) reached the model
   * in this turn. Absent means it did, or the producer does not say (treat as tainted).
   */
  contentProvenance?: 'clean';
  /** Control-only ingress links its own principal/journal to the affected turn. */
  control?: Readonly<{
    intent: 'steer' | 'follow_up' | 'observe';
    targetTurnId?: string;
  }>;
}

export type ReplyFallback = Readonly<{
  cause: 'no_tools' | 'tool_denied' | 'empty_reply';
  tools?: readonly string[];
}>;

export interface TurnErrorEvent {
  type: 'error';
  error: Error;
  recoverable: boolean;
  /** Stable failure taxonomy persisted with the terminal fact. */
  code?: string;
}

/** A turn stopped by timeout, replacement, explicit cancellation, or disposal. */
export interface TurnCancelledEvent {
  type: 'turn_cancelled';
  reason: string;
  code: 'cancelled' | 'superseded' | 'timeout' | 'disposed';
}

export interface TurnBudgetExceededEvent {
  type: 'budget_exceeded';
  budget: string;
  usage: TurnUsage;
}

export type TurnTerminalEvent = TurnEndEvent | TurnErrorEvent | TurnCancelledEvent | TurnBudgetExceededEvent;

export function isTurnTerminalEvent(event: TurnEvent): event is TurnTerminalEvent {
  return event.type === 'turn_end'
    || event.type === 'error'
    || event.type === 'turn_cancelled'
    || event.type === 'budget_exceeded';
}

export interface McpConnectEvent {
  type: 'mcp_connect';
  serverName: string;
  status: 'connecting' | 'connected' | 'error';
}

export interface McpToolCallEvent {
  type: 'mcp_tool_call';
  serverName: string;
  toolName: string;
}
