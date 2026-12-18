import type { Context } from './types/context.js';
import { type AgentMessage, type AssistantMessage, type ConversationActor, type ConversationTurnCause, type UserMessage, EMPTY_TOKEN_USAGE, isLlmAgentMessage } from './types/agent-message.js';
import type { AgentEvent, ThinkingLevel, ToolExecutionMode } from './types/agent-event.js';
import type { Model } from './types/model.js';
import type { LlmTool, ParsedToolCall } from './types/tool.js';
import { isContextOverflowError } from '../compaction/agent-message-compaction.js';
import { estimateAgentMessagesTokens } from '../compaction/agent-message-tokens.js';
import type { LlmCompletionPort, LlmToolChoice, StreamOptions } from './llm-api-runtime.js';
import { createIncrementalRepair } from './repair-agent-messages.js';
import { validateToolCall } from './validate-tool-call.js';
import { isTieredParallelTool, mergeToolsAppendOnly } from './tiered-tool-buckets.js';
export interface BeforeToolCallContext {
  toolCall: ParsedToolCall;
  tools: LlmTool[];
}

export interface BeforeToolCallResult {
  allowed?: boolean;
  reason?: string;
  modifiedArguments?: Record<string, unknown>;
}

export interface AfterToolCallContext {
  toolCall: ParsedToolCall;
  result: AgentMessage;
}

/** Participant whose latest user message causally preceded a tool execution. */
export interface ToolExecutionCause {
  readonly principal?: ConversationActor;
  readonly turn?: ConversationTurnCause;
}

export interface AgentLoopConfig {
  model: Model;
  transport: LlmCompletionPort;
  maxIterations?: number;
  /**
   * Called before every iteration with the current limit; returns the limit to
   * use (raise it to extend the budget, return `iteration` to stop now).
   */
  nextIterationLimit?: (iteration: number, currentLimit: number) => number;
  reasoning?: ThinkingLevel;
  sessionId?: string;
  toolExecution?: ToolExecutionMode;
  convertToLlm?: (messages: AgentMessage[]) => AgentMessage[] | Promise<AgentMessage[]>;
  transformContext?: (messages: AgentMessage[], signal?: AbortSignal) => Promise<AgentMessage[]>;
  beforeToolCall?: (
    context: BeforeToolCallContext,
    signal?: AbortSignal,
  ) => Promise<BeforeToolCallResult | void>;
  afterToolCall?: (
    context: AfterToolCallContext,
    signal?: AbortSignal,
  ) => Promise<void>;
  executeTool?: (
    toolCall: ParsedToolCall,
    tools: LlmTool[],
    signal?: AbortSignal,
    cause?: ToolExecutionCause,
  ) => Promise<AgentMessage>;
  /** Refresh tool list after meta-tool load (discover/load_*). */
  refreshTools?: () => LlmTool[] | Promise<LlmTool[]>;
  /**
   * Called when the model calls a tool that is not in the current tool list.
   * Return the tool to load it into this turn and run the call; return
   * undefined to reject it as unknown. Policy checks still run in executeTool.
   */
  resolveMissingTool?: (name: string, signal?: AbortSignal) => Promise<LlmTool | undefined>;
  /** Detect tool result that expanded the session tool set. */
  shouldRecompleteAfterTool?: (result: AgentMessage) => boolean;
  /**
   * Returns true when the loop has transitioned to the final answering step where
   * tool calls are disallowed. Retains the declared `tools` array and passes
   * `toolChoice: 'none'` so the provider KV cache prefix stays intact.
   */
  isAnswering?: () => boolean;
  /** Max LLM re-complete calls per iteration after tool mutation (default 1). */
  maxRecompletePerIteration?: number;
  /** Emit guided schema hints & closest-tool suggestions on tool validation failure. */
  guidedToolValidation?: boolean;
  getSteeringMessages?: () => Promise<AgentMessage[]>;
  getFollowUpMessages?: () => Promise<AgentMessage[]>;
  /** Recover history after overflow; the loop retries only a smaller projected request. */
  onContextOverflow?: (
    messages: AgentMessage[],
    signal?: AbortSignal,
  ) => Promise<AgentMessage[] | null | undefined>;
  streamOptions?: Omit<StreamOptions, 'signal'>;
}

export interface AgentContext {
  systemPrompt: string;
  /** See {@link Context.systemPromptCacheBreakpoint}. */
  systemPromptCacheBreakpoint?: number;
  messages: AgentMessage[];
  tools: LlmTool[];
  /** See {@link Context.toolDisplayNames}. */
  toolDisplayNames?: Readonly<Record<string, string>>;
}

function defaultConvertToLlm(messages: AgentMessage[]): AgentMessage[] {
  return messages.filter(isLlmAgentMessage);
}

function extractToolCalls(message: AssistantMessage): ParsedToolCall[] {
  return message.content
    .filter((block): block is Extract<typeof block, { type: 'toolCall' }> => block.type === 'toolCall')
    .map((block) => ({
      id: block.id,
      name: block.name,
      arguments: block.arguments,
      ...(block.inputError ? { inputError: block.inputError } : {}),
    }));
}

function extractText(message: AssistantMessage): string {
  return message.content
    .filter((b): b is Extract<typeof b, { type: 'text' }> => b.type === 'text')
    .map((b) => b.text)
    .join('');
}

function modelFailure(input: { model: Model; error: unknown; signal?: AbortSignal }): AssistantMessage {
  return {
    role: 'assistant', content: [{ type: 'text', text: '' }],
    api: input.model.api, provider: input.model.provider, model: input.model.id,
    usage: EMPTY_TOKEN_USAGE,
    stopReason: input.signal?.aborted ? 'aborted' : 'error',
    errorMessage: input.error instanceof Error ? input.error.message : String(input.error),
    timestamp: Date.now(),
  };
}

function createErrorToolResult(toolCall: ParsedToolCall, error: string): AgentMessage {
  return {
    role: 'toolResult',
    toolCallId: toolCall.id,
    toolName: toolCall.name,
    content: [{ type: 'text', text: error }],
    isError: true,
    timestamp: Date.now(),
  };
}

async function defaultExecuteTool(
  toolCall: ParsedToolCall,
  _tools: LlmTool[],
  _signal?: AbortSignal,
): Promise<AgentMessage> {
  return createErrorToolResult(toolCall, `Tool execution not configured: ${toolCall.name}`);
}

function isParallelToolCall(name: string, mode: ToolExecutionMode | undefined): boolean {
  if (mode === 'sequential') return false;
  if (mode === 'parallel') return true;
  return isTieredParallelTool(name);
}

interface ExecuteToolCallsOptions {
  toolCalls: ParsedToolCall[];
  tools: LlmTool[];
  config: AgentLoopConfig;
  executeTool: NonNullable<AgentLoopConfig['executeTool']>;
  signal?: AbortSignal;
  cause?: ToolExecutionCause;
  onResult: (result: AgentMessage) => void;
  onEvent: (event: AgentEvent) => void;
}

async function executeToolCallsInTurn(options: ExecuteToolCallsOptions): Promise<void> {
  const { toolCalls, tools, config, executeTool, signal, cause, onResult, onEvent } = options;
  const mode = config.toolExecution ?? 'sequential';

  /** Auto-load a deferred tool the model called directly; mutates the turn's shared tool list. */
  const loadMissingTool = async (name: string): Promise<void> => {
    if (config.isAnswering?.() || !config.resolveMissingTool) return;
    const existingIdx = tools.findIndex((t) => t.name === name);
    if (existingIdx >= 0 && !tools[existingIdx]?.deferLoading) return;
    const resolved = await config.resolveMissingTool(name, signal);
    if (!resolved) return;
    const idx = tools.findIndex((t) => t.name === resolved.name);
    if (idx >= 0) tools[idx] = resolved;
    else tools.push(resolved);
  };

  const runOne = async (
    rawCall: ParsedToolCall,
    emitResult: (result: AgentMessage) => void = onResult,
  ): Promise<void> => {
    if (signal?.aborted) return;

    let toolCall = rawCall;
    try {
      await loadMissingTool(rawCall.name);
      toolCall = validateToolCall(tools, rawCall, { guided: config.guidedToolValidation });
    } catch (error) {
      const result = createErrorToolResult(
        rawCall,
        error instanceof Error ? error.message : String(error),
      );
      emitResult(result);
      onEvent({ type: 'tool_execution_start', toolCallId: rawCall.id, toolCall: rawCall });
      onEvent({ type: 'tool_execution_end', toolCallId: rawCall.id, result });
      return;
    }

    if (config.beforeToolCall) {
      const gate = await config.beforeToolCall({ toolCall, tools }, signal);
      if (gate?.allowed === false) {
        const result = createErrorToolResult(toolCall, gate.reason ?? 'Tool call denied');
        emitResult(result);
        onEvent({ type: 'tool_execution_start', toolCallId: toolCall.id, toolCall });
        onEvent({ type: 'tool_execution_end', toolCallId: toolCall.id, result });
        return;
      }
      if (gate?.modifiedArguments) {
        toolCall = { ...toolCall, arguments: gate.modifiedArguments };
      }
    }

    onEvent({ type: 'tool_execution_start', toolCallId: toolCall.id, toolCall });
    const result = await executeTool(toolCall, tools, signal, cause);
    emitResult(result);
    onEvent({ type: 'tool_execution_end', toolCallId: toolCall.id, result });
    if (config.afterToolCall) {
      await config.afterToolCall({ toolCall, result }, signal);
    }
  };

  const parallelCalls: ParsedToolCall[] = [];
  const sequentialCalls: ParsedToolCall[] = [];
  for (const call of toolCalls) {
    if (isParallelToolCall(call.name, mode)) {
      parallelCalls.push(call);
    } else {
      sequentialCalls.push(call);
    }
  }

  if (parallelCalls.length > 0) {
    // 并行执行、按调用序落列：toolResult 在消息流中的位置与 toolCall 一一对应，
    // 不依赖各工具完成先后（Anthropic 类协议对块顺序敏感）。
    const slots = new Array<AgentMessage | undefined>(parallelCalls.length);
    await Promise.all(parallelCalls.map((call, index) =>
      runOne(call, (result) => { slots[index] = result; })));
    for (const result of slots) {
      if (result) onResult(result);
    }
  }
  for (const call of sequentialCalls) {
    await runOne(call);
  }
}

function latestToolExecutionCause(messages: readonly AgentMessage[]): ToolExecutionCause | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || !isLlmAgentMessage(message) || message.role !== 'user') continue;
    if (!message.actor && !message.cause) return undefined;
    return {
      ...(message.actor ? { principal: message.actor } : {}),
      ...(message.cause ? { turn: message.cause } : {}),
    };
  }
  return undefined;
}

/**
 * True when the active turn (after the latest `user` message) already contains an assistant
 * message with a cryptographically signed Anthropic `thinking` / `redacted_thinking` block.
 * Proactive compaction mid-tool-loop must be deferred in that state because rewriting the history
 * prefix invalidates Anthropic's thinking signature and triggers HTTP 400 (`invalid_request_error`).
 */
function hasActiveTurnSignedThinking(messages: readonly AgentMessage[]): boolean {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (!msg) continue;
    if (msg.role === 'user') break;
    if (msg.role === 'assistant' && Array.isArray(msg.content)) {
      for (const block of msg.content) {
        if (block.type === 'thinking') {
          const anth = block.providerOptions?.anthropic;
          if (anth?.signature || anth?.redactedData) return true;
        }
      }
    }
  }
  return false;
}

/**
 * Strips `thinking` blocks from assistant messages after a forced overflow compaction rewrites the
 * history prefix, preventing stale pre-compaction signatures from being re-sent to Anthropic.
 */
function stripThinkingBlocksAfterCompaction(messages: readonly AgentMessage[]): AgentMessage[] {
  let changed = false;
  const next = messages.map((msg) => {
    if (msg.role !== 'assistant' || !Array.isArray(msg.content)) return msg;
    const filtered = msg.content.filter(block => block.type !== 'thinking');
    if (filtered.length === msg.content.length) return msg;
    changed = true;
    return { ...msg, content: filtered };
  });
  return changed ? next : [...messages];
}

export async function* agentLoop(
  prompts: AgentMessage | AgentMessage[],
  initialContext: AgentContext,
  config: AgentLoopConfig,
  signal?: AbortSignal,
): AsyncGenerator<AgentEvent> {
  const promptBatch = Array.isArray(prompts) ? prompts : [prompts];
  let tools = [...initialContext.tools];
  const messages: AgentMessage[] = [...initialContext.messages, ...promptBatch];
  const maxIterations = config.maxIterations ?? 8;
  const maxRecomplete = config.maxRecompletePerIteration ?? 1;
  const convertToLlm = config.convertToLlm ?? defaultConvertToLlm;
  const executeTool = config.executeTool ?? defaultExecuteTool;
  const emitted: AgentMessage[] = [];
  // 修复不变量由 loop 持有：消息 append-only，按最后 user 边界增量修复；
  // 历史被替换（transform/压缩）时重置检查点。
  const repairer = createIncrementalRepair();
  // A tools-mutating result (e.g. `load_tool`) that no re-completion refreshed yet: the
  // next request must declare the loaded tools, or providers that only accept declared
  // function names cannot call them (#1250).
  let toolsStale = false;
  let toolsDisabledForAnswering = false;
  let thinkingDisabledByCompaction = false;

  const isAnsweringStep = (): boolean =>
    toolsDisabledForAnswering || config.isAnswering?.() === true;

  const applyRefreshedTools = (refreshed: readonly LlmTool[]): void => {
    if (refreshed.length === 0 && tools.length > 0) {
      toolsDisabledForAnswering = true;
      return;
    }
    toolsDisabledForAnswering = false;
    tools = mergeToolsAppendOnly(tools, refreshed);
  };

  const buildStepStreamOptions = (): StreamOptions => {
    const toolChoice: LlmToolChoice | undefined = isAnsweringStep() && tools.length > 0
      ? 'none'
      : config.streamOptions?.toolChoice;
    return {
      ...config.streamOptions,
      ...(toolChoice !== undefined ? { toolChoice } : {}),
      signal,
      sessionId: config.sessionId,
      thinkingLevel: thinkingDisabledByCompaction ? 'off' : config.reasoning,
    };
  };

  yield { type: 'agent_start' };

  while (!signal?.aborted) {
    let iterationLimit = maxIterations;
    for (let iteration = 0; ; iteration++) {
      if (config.nextIterationLimit) iterationLimit = config.nextIterationLimit(iteration, iterationLimit);
      if (iteration >= iterationLimit) break;
      if (signal?.aborted) break;

    yield { type: 'turn_start' };

    if (toolsStale && config.refreshTools) {
      applyRefreshedTools(await config.refreshTools());
      toolsStale = false;
    }

    // Defer proactive compaction inside a tool loop when the active turn already carries signed
    // Anthropic thinking blocks: rewriting the prefix mid-turn invalidates the thinking signature
    // and breaks prompt caching. Actual overflow is still handled by `onContextOverflow` below.
    const deferProactiveCompaction = iteration > 0 && hasActiveTurnSignedThinking(messages);
    const transformed = config.transformContext && !deferProactiveCompaction
      ? await config.transformContext(messages, signal)
      : messages;
    if (transformed !== messages) repairer.reset();
    messages.splice(0, messages.length, ...transformed);

    const buildLlmContext = async (): Promise<Context> => {
      const llmMessages = await convertToLlm(repairer.repair(messages));
      return {
        systemPrompt: initialContext.systemPrompt,
        systemPromptCacheBreakpoint: initialContext.systemPromptCacheBreakpoint,
        messages: llmMessages,
        tools: tools.length > 0 ? tools : undefined,
        ...(initialContext.toolDisplayNames ? { toolDisplayNames: initialContext.toolDisplayNames } : {}),
        preRepaired: true,
      };
    };

    let assistant: AssistantMessage;
    let requestContext: Context | undefined;
    try {
      requestContext = await buildLlmContext();
      assistant = await config.transport.complete(config.model, requestContext, buildStepStreamOptions());
    } catch (error) {
      if (config.onContextOverflow && requestContext && !signal?.aborted && isContextOverflowError(error)) {
        // System and tools are unchanged in this path. Compare the repaired,
        // projected messages actually sent, before recovery can mutate them.
        // This shares compaction's token estimate, not provider billing tokens.
        const failedTokens = estimateAgentMessagesTokens(requestContext.messages);
        let retryContext: Context | undefined;
        try {
          const hadSignedThinking = hasActiveTurnSignedThinking(messages);
          const compacted = await config.onContextOverflow(messages, signal);
          if (compacted?.length) {
            repairer.reset();
            const sanitized = hadSignedThinking ? stripThinkingBlocksAfterCompaction(compacted) : compacted;
            if (hadSignedThinking) thinkingDisabledByCompaction = true;
            messages.splice(0, messages.length, ...sanitized);
          }
          if (!signal?.aborted) {
            const candidate = await buildLlmContext();
            if (estimateAgentMessagesTokens(candidate.messages) < failedTokens) retryContext = candidate;
          }
        } catch (_recoveryError) {
          // Failed recovery does not replace the known provider overflow.
        }
        if (retryContext && !signal?.aborted) {
          try {
            assistant = await config.transport.complete(config.model, retryContext, buildStepStreamOptions());
          } catch (retryError) {
            error = retryError as Error; // eslint-disable-line no-ex-assign -- intentional re-assignment for retry
          }
        }
      }
      if (!assistant!) {
        assistant = modelFailure({ model: config.model, error, signal });
      }
    }

    yield { type: 'message_start', message: assistant };
    yield { type: 'message_end', message: assistant };
    messages.push(assistant);
    emitted.push(assistant);

    const toolCalls = extractToolCalls(assistant);
    const toolResults: AgentMessage[] = [];
    // 每轮独立计数：maxRecompletePerIteration 语义为单轮上限
    let recompleteCount = 0;

    if (toolCalls.length === 0) {
      yield { type: 'turn_end', message: assistant, toolResults };
      break;
    }

    const pendingEvents: AgentEvent[] = [];
    let recompletePending = false;
    await executeToolCallsInTurn({
      toolCalls,
      tools,
      config,
      executeTool,
      signal,
      cause: latestToolExecutionCause(messages),
      onResult: (result) => {
        toolResults.push(result);
        messages.push(result);
        emitted.push(result);
        if (config.shouldRecompleteAfterTool?.(result) === true) {
          recompletePending = true;
        }
      },
      onEvent: (event) => {
        pendingEvents.push(event);
      },
    });
    for (const event of pendingEvents) {
      yield event;
    }

    // A re-completion that answers in text (no further tool calls) is the
    // final reply; asking the model again would cost a step and repeat it.
    let recompleteAnswered = false;
    const canRecomplete = Boolean(config.refreshTools || config.isAnswering);
    if (recompletePending && !(canRecomplete && recompleteCount < maxRecomplete)) toolsStale = true;
    if (recompletePending && canRecomplete && recompleteCount < maxRecomplete) {
      if (config.refreshTools) {
        applyRefreshedTools(await config.refreshTools());
      }
      toolsStale = false;
      recompleteCount += 1;
      try {
        // Build/repair failures and tool execution errors are not model failures.
        const followContext = await buildLlmContext();
        let followUp: AssistantMessage;
        try {
          followUp = await config.transport.complete(config.model, followContext, buildStepStreamOptions());
        } catch (error) {
          const failed = modelFailure({ model: config.model, error, signal });
          yield { type: 'message_start', message: failed };
          yield { type: 'message_end', message: failed };
          emitted.push(failed);
          // Keep the original tool history for the already scheduled next turn.
          // This synthetic failed response is evidence, not a new wire message.
          throw error;
        }
        yield { type: 'message_start', message: followUp };
        yield { type: 'message_end', message: followUp };
        messages.push(followUp);
        emitted.push(followUp);
        const followCalls = extractToolCalls(followUp);
        recompleteAnswered = followCalls.length === 0 && extractText(followUp as AssistantMessage).length > 0;
        if (followCalls.length > 0) {
          const followEvents: AgentEvent[] = [];
          await executeToolCallsInTurn({
            toolCalls: followCalls,
            tools,
            config,
            executeTool,
            signal,
            cause: latestToolExecutionCause(messages),
            onResult: (result) => {
              toolResults.push(result);
              messages.push(result);
              emitted.push(result);
              if (config.shouldRecompleteAfterTool?.(result) === true) toolsStale = true;
            },
            onEvent: (event) => {
              followEvents.push(event);
            },
          });
          for (const event of followEvents) {
            yield event;
          }
        }
      } catch {
        // re-complete failure: keep original tool results
      }
    }

    yield { type: 'turn_end', message: assistant, toolResults };

    const steering = !signal?.aborted && config.getSteeringMessages ? await config.getSteeringMessages() : [];
    if (steering.length > 0) {
      messages.push(...steering);
      emitted.push(...steering);
    }

    const last = messages[messages.length - 1];
    if (last?.role === 'assistant' && extractText(last as AssistantMessage).length > 0
      && (toolResults.length === 0 || recompleteAnswered)) {
      break;
    }
  }

    if (signal?.aborted || !config.getFollowUpMessages) break;
    const batch = await config.getFollowUpMessages();
    if (batch.length === 0) break;
    messages.push(...batch);
    emitted.push(...batch);
  }

  // 事件不可变：发出去的快照不回看本地数组（生成器恢复后本地仍会继续 push）
  yield { type: 'agent_end', messages: [...emitted], userMessages: promptBatch };
}

export function agentContextFrom(context: Context): AgentContext {
  return {
    systemPrompt: context.systemPrompt,
    systemPromptCacheBreakpoint: context.systemPromptCacheBreakpoint,
    messages: [...context.messages],
    tools: context.tools ? [...context.tools] : [],
    ...(context.toolDisplayNames ? { toolDisplayNames: context.toolDisplayNames } : {}),
  };
}

export type { UserMessage };
