import { createHash } from 'node:crypto';
import type { ReplyStreamSnapshot } from '@zhin.js/core/runtime';
import { formatCompact, getLogger } from '@zhin.js/logger';
import {
  EMPTY_TOKEN_USAGE,
  createLlmMessageProjection,
  estimateAgentMessagesTokens,
  lastTurnStart,
  parseOutput,
  assistantText,
  type AgentMessage,
  type AssistantMessage,
  type LlmCompletionPort,
} from '@zhin.js/ai';
import { ReplyStreamRun } from './reply-stream-run.js';
import type { ReplyPhaseLifecycle, ReplyPhaseFacts } from './reply-phase.js';
import { decodeStructuredReply, isInteractiveKeyboardSupported, pruneReplySegmentsProfile } from '../outbound/structured-reply.js';
import { renderAgentOutput, type AgentOutputElement } from '../outbound/agent-output.js';
import { isInlineMediaRef, mergeToolOutboundElements, sentInlineMediaPlaceholder, toolMediaKinds, type CopiedInlineMediaDrop } from '../media/media-tool-bridge.js';
import type { Segment } from '@zhin.js/im';
import { omitInlineBinaryInAssistantMessage, omitInlineBinaryInAssistantMessages, stripFrameworkPlaceholders } from '../media/inline-binary.js';
import { sanitizeAssistantReply, sanitizeAssistantReplyDetailed } from './text-sanitize.js';
import { describeToolCallsForUser, type ToolCallRecord } from './tool-calls-user-format.js';
import { formatUnexecutedNotice, unresolvedSideEffectFailures } from './unexecuted-tool-notice.js';
import { noteTurnTrace } from '../trace/turn-trace-registry.js';
import { currentTurnAllowance } from '../turn/turn-allowance.js';
import { summarizeExhaustedTurn } from './exhausted-turn-reply.js';
import { decodeLenientStructuredReply, recoverStructuredReply } from './structured-reply-recovery.js';
import { chatFailureLine, type ChatFailureOptions } from '../outbound/chat-failure.js';
import { turnReplyMessages } from './turn-reply-messages.js';
import { stampAssistantHeaders, stampDeliveredMessageId } from '../session/participant-header-stamp.js';
import { buildAgentPromptCacheStreamOptions } from '../config/index.js';
import { ContextBudgetCoordinator, type AgentCompactionRuntime } from '../memory/compaction-runtime.js';
import { projectAssistantHistoryPlainText } from '../context/history-window.js';
import type { ZhinAgentPrivate } from '../internal/agent-host.js';
import { getAgentTurnConfiguration } from '../turn/agent-turn-context.js';
import type { ModelExecutionScope } from '../model-runtime/types.js';
import { traceTurnId, type AgentLoopTurnInput, type AgentLoopTurnResult } from './agent-core-ports.js';
import { userSetReplyLocale } from '../prompt/rules/reply-language.js';

type TurnLlmModel = ReturnType<ZhinAgentPrivate['getTurnExecution']>['model'];

export { projectAssistantHistoryPlainText };

export function createTurnContextCallbacks(params: {
  input: AgentLoopTurnInput;
  persistentConversation: boolean;
  providerAlias: string;
  modelId: string;
  hasTools: boolean;
  llmModel: TurnLlmModel;
  outputSchema: Parameters<typeof summarizeExhaustedTurn>[0]['outputSchema'];
  historyTracker: { select: (sessionId: string, messages: AgentMessage[], window: { budget: number; maxMessages: number }) => { messages: AgentMessage[] } };
  historyWindow: { budget: number; maxMessages: number };
  compactionRuntime: AgentCompactionRuntime;
  completionPort: LlmCompletionPort;
  summaryExecution: () => Promise<{ transport: LlmCompletionPort; model: TurnLlmModel }>;
  contextWindow: number;
  fixedPromptTokens: () => Promise<number>;
  systemPrompt?: string;
  systemPromptCacheBreakpoint?: number;
  state: TurnReplyPhaseState;
}) {
  const {
    input,
    persistentConversation,
    providerAlias,
    modelId,
    hasTools,
    llmModel,
    outputSchema,
    historyTracker,
    historyWindow,
    compactionRuntime,
    completionPort,
    summaryExecution,
    contextWindow,
    fixedPromptTokens,
    systemPrompt,
    systemPromptCacheBreakpoint,
    state,
  } = params;
  const { host, sessionId, loopHooks } = input;
  const stableSystemPrefix = systemPrompt === undefined
    ? undefined
    : (systemPromptCacheBreakpoint !== undefined && systemPromptCacheBreakpoint > 0
        ? systemPrompt.slice(0, systemPromptCacheBreakpoint)
        : systemPrompt);
  const scenePrefixDigest = stableSystemPrefix
    ? createHash('sha256').update(stableSystemPrefix).digest('hex').slice(0, 12)
    : undefined;
  const budgetCoordinator = new ContextBudgetCoordinator();
  const hasBoundedHistory = persistentConversation
    && (historyWindow.budget > 0 || Number.isFinite(historyWindow.maxMessages));
  const explicitHistoryTokens = host.config.contextHistory?.tokens !== undefined;
  const explicitHistoryMessages = host.config.contextHistory?.maxMessages !== undefined;
  const explicitCompactionRatio = host.config.compaction?.thresholdRatio !== undefined;
  const isSyntheticSummaryHead = (msg: AgentMessage | undefined): boolean => {
    if (msg?.role !== 'user' || !Array.isArray(msg.content)) return false;
    const first = msg.content[0];
    return first?.type === 'text'
      && typeof first.text === 'string'
      && first.text.startsWith('[Previous conversation summary]\n');
  };
  const alignedCompactionOptions = (
    reservedTokens: number,
    messages?: readonly AgentMessage[],
    isOverflow = false,
  ) => {
    if (!hasBoundedHistory) return {};
    const coordinated = budgetCoordinator.coordinate({
      contextWindow,
      reservedTokens,
      historyWindow,
      compactionConfig: host.config.compaction,
    });
    if (isOverflow) {
      return {
        ...(historyWindow.budget > 0 ? {
          historyWindowTokens: coordinated.l2Budget,
          triggerTokens: coordinated.compactTrigger,
          keepRecentTokens: coordinated.keepRecentTarget,
        } : {}),
        ...(coordinated.historyWindowMessages !== undefined ? {
          historyWindowMessages: coordinated.historyWindowMessages,
          triggerMessages: coordinated.triggerMessages,
          keepRecentMessages: coordinated.keepRecentMessages,
        } : {}),
      };
    }

    const turnIdx = messages ? lastTurnStart([...messages]) : -1;
    const priorHistory = messages && turnIdx > 0 ? messages.slice(0, turnIdx) : undefined;
    if (priorHistory && priorHistory.length === 0) return {};

    const priorTokens = priorHistory ? estimateAgentMessagesTokens(priorHistory) : 0;
    const hasPriorSummary = priorHistory ? isSyntheticSummaryHead(priorHistory[0]) : false;
    const priorUserTurns = priorHistory
      ? priorHistory.filter(m => m.role === 'user' && !isSyntheticSummaryHead(m)).length
      : 0;
    const singleTurnFitsWindow = priorHistory !== undefined
      && !hasPriorSummary
      && priorUserTurns <= 1
      && (historyWindow.budget <= 0 || priorTokens <= coordinated.l2Budget)
      && (coordinated.triggerMessages === undefined || priorHistory.length < coordinated.triggerMessages);

    if (singleTurnFitsWindow) return {};

    const alignTokenBudget = historyWindow.budget > 0
      && (!explicitCompactionRatio || priorTokens > coordinated.l2Budget)
      && (explicitHistoryTokens || priorHistory === undefined || priorTokens >= coordinated.compactTrigger);
    const alignMessageBudget = coordinated.historyWindowMessages !== undefined
      && (explicitHistoryMessages
        || priorHistory === undefined
        || priorHistory.length >= (coordinated.triggerMessages ?? Number.POSITIVE_INFINITY));

    return {
      ...(alignTokenBudget ? {
        historyWindowTokens: coordinated.l2Budget,
        triggerTokens: coordinated.compactTrigger,
        keepRecentTokens: coordinated.keepRecentTarget,
      } : {}),
      ...(alignMessageBudget ? {
        historyWindowMessages: coordinated.historyWindowMessages,
        triggerMessages: coordinated.triggerMessages,
        keepRecentMessages: coordinated.keepRecentMessages,
      } : {}),
    };
  };
  return {
    streamOptions: {
      ...buildAgentPromptCacheStreamOptions(host.config, {
        modelSdk: llmModel.promptFamily,
        promptCacheRouting: llmModel.promptCacheRouting,
        provider: providerAlias,
        modelId,
        label: hasTools ? 'orchestrator' : 'chat',
        ...(scenePrefixDigest ? { scenePrefixDigest } : {}),
      }),
      ...(outputSchema ? { outputSchema } : {}),
      ...(state.replyRun ? { retryAllowed: () => !state.replyRun?.offered } : {}),
    },
    // #1250 第 29 批：本轮及历史里的助手原文（模型抄写或编造的内嵌媒体）再交给模型前统一省略载荷，
    // 再把历史里的结构化回复 JSON 外壳投影为纯文本摘要。
    convertToLlm: ((base) => persistentConversation
      ? (messages: AgentMessage[]) => projectAssistantHistoryPlainText(
          base(omitInlineBinaryInAssistantMessages(historyTracker.select(sessionId, messages, historyWindow).messages)),
        )
      : (messages: AgentMessage[]) => projectAssistantHistoryPlainText(
          base(omitInlineBinaryInAssistantMessages(messages)),
        ))(createLlmMessageProjection(llmModel, input.messageAliases)),
    transformContext: async (messages: AgentMessage[], ctxSignal?: AbortSignal) => {
      if (!(persistentConversation || input.interactiveRun)) return messages;
      const reservedTokens = await fixedPromptTokens();
      return compactionRuntime.transformContext(messages, ctxSignal, {
        host,
        sessionId,
        transport: completionPort,
        model: llmModel,
        resolveExecution: summaryExecution,
        // Skips only the summary request; trimming and transformContext hooks still run.
        compactionConfig: currentTurnAllowance()?.onLastModelCall
          ? { ...host.config.compaction, auto: false } : host.config.compaction,
        contextWindow,
        reservedTokens,
        ...alignedCompactionOptions(reservedTokens, messages, false),
        toldLedger: host.toldLedger?.render(sessionId),
        mode: 'text',
        persistSummary: persistentConversation,
        loopHooks,
      });
    },
    onContextOverflow: async (messages: AgentMessage[], ctxSignal?: AbortSignal) => {
      if (state.replyRun?.offered) return undefined;
      if (!(persistentConversation || input.interactiveRun)) return messages;
      const reservedTokens = await fixedPromptTokens();
      return compactionRuntime.transformContext(messages, ctxSignal, {
        host,
        sessionId,
        transport: completionPort,
        model: llmModel,
        resolveExecution: summaryExecution,
        compactionConfig: host.config.compaction,
        contextWindow,
        reservedTokens,
        ...alignedCompactionOptions(reservedTokens, messages, true),
        toldLedger: host.toldLedger?.render(sessionId),
        mode: 'text',
        force: true,
        persistSummary: persistentConversation,
        loopHooks,
      });
    },
    schedulePostTurnCompaction: (repo: import('@zhin.js/ai').ContextRepository) => {
      if (!persistentConversation) return;
      // The summary would run after a delegated turn has reported its use; the next turn compacts within its own budget.
      if (currentTurnAllowance()) return;
      if (host.config.compaction?.enabled === false || host.config.compaction?.auto === false) return;
      if (typeof compactionRuntime.schedulePostTurnCompaction !== 'function') return;
      // Retain a bounded delegation synchronously before the parent turn's inference scope releases.
      let delegation: ReturnType<ModelExecutionScope['retainDelegation']> | undefined;
      try {
        delegation = getAgentTurnConfiguration()?.models?.retainDelegation();
      } catch {
        // Parent scope already closed or retired; fall back to next turn-boundary compaction.
        return;
      }
      const scheduled = compactionRuntime.schedulePostTurnCompaction(sessionId, async (bgSignal) => {
        let childScope: ModelExecutionScope | undefined;
        try {
          if (bgSignal.aborted) return;
          const current = await repo.loadContext(sessionId);
          if (bgSignal.aborted || current.messages.length < 2) return;
          const reservedTokens = await fixedPromptTokens();
          if (bgSignal.aborted) return;
          const resolveBackgroundExecution = delegation
            ? async () => {
                childScope ??= await delegation.acquire({
                  operationId: `post-turn-compaction:${sessionId}:${Date.now()}`,
                  sessionKey: sessionId,
                  signal: bgSignal,
                });
                const summary = childScope.summary ? await childScope.summary.resolve() : childScope.chat;
                return { model: summary.model, transport: summary.completion };
              }
            : async () => ({ model: llmModel, transport: host.completion });
          await compactionRuntime.transformContext(current.messages, bgSignal, {
            host,
            sessionId,
            // Never reuse the turn's ReplyStreamRun-wrapped completionPort after reply delivery.
            transport: host.completion,
            model: llmModel,
            resolveExecution: resolveBackgroundExecution,
            compactionConfig: host.config.compaction,
            contextWindow,
            reservedTokens,
            ...alignedCompactionOptions(reservedTokens, current.messages, false),
            toldLedger: host.toldLedger?.render(sessionId),
            mode: 'text',
            persistSummary: true,
            isPostTurnBackground: true,
          });
        } finally {
          await childScope?.release().catch(() => undefined);
          await delegation?.release().catch(() => undefined);
        }
      });
      if (!scheduled) {
        void delegation?.release().catch(() => undefined);
      }
    },
  };
}

const logger = getLogger('ZhinAgent:AgentLoopTurn');

export interface ConversationBatch {
  messages: AgentMessage[];
  messageExtras: Array<import('@zhin.js/ai').AgentMessageExtra | undefined>;
}

export interface TurnReplyPhaseState {
  replyPhaseId: string | undefined;
  replyRun: ReplyStreamRun | undefined;
  phaseSettled: boolean;
  phaseStopped: boolean;
  phaseAssistant: AssistantMessage | undefined;
  phaseLastAssistant: AssistantMessage | undefined;
  phaseToolStart: number;
  settledPhaseOutput: AgentOutputElement[];
  settledPhaseCount: number;
  answering: boolean;
  preparedCallId: string | undefined;
  lastAssistantText: string;
  lastAssistantHadToolCalls: boolean;
  lastAssistantNeedsHostReply: boolean;
  segmentMessages: AgentMessage[];
  turnTranscript: AgentMessage[];
  iterations: number;
  continuations: number;
}

export function createTurnReplyPhaseController(params: {
  input: AgentLoopTurnInput;
  replyPhases: ReplyPhaseLifecycle | undefined;
  hasTools: boolean;
  toolCalls: ToolCallRecord[];
  conversationBatches: ConversationBatch[];
  conversationProjectionCopies: Map<AgentMessage, AgentMessage[]>;
  conversationPhaseFacts: Map<AgentMessage, ReplyPhaseFacts>;
  transport: LlmCompletionPort;
  llmModel: TurnLlmModel;
  chatFailure: ChatFailureOptions | undefined;
  state: TurnReplyPhaseState;
  rebuildLlmTools: () => void;
  restartProgress: () => void;
  flushToolResults: () => void;
}) {
  const {
    input,
    replyPhases,
    hasTools,
    toolCalls,
    conversationBatches,
    conversationProjectionCopies,
    conversationPhaseFacts,
    transport,
    llmModel,
    chatFailure,
    state,
    rebuildLlmTools,
    restartProgress,
    flushToolResults,
  } = params;
  const { sessionId, signal } = input;
  const platformCapabilities = input.turnContext.input?.platformCapabilities;
  const effectiveReplySegments = pruneReplySegmentsProfile(input.replySegments, platformCapabilities);
  const replySchemaOptions = platformCapabilities
    ? { compact: true, interactiveSupported: isInteractiveKeyboardSupported(platformCapabilities) }
    : undefined;

  const settlePhase = async (output: AgentOutputElement[], raw: string, hostReply: boolean) => {
    if (!replyPhases || !state.replyPhaseId || state.phaseSettled) return;
    let snapshot: ReplyStreamSnapshot | undefined;
    if (state.replyRun) {
      await state.replyRun.stop();
      if (state.answering && !hostReply && !state.replyRun.error) {
        try { snapshot = await state.replyRun.complete(raw); } catch { /* Preserve the confirmed prefix. */ }
      }
    }
    const facts = await replyPhases.settle({
      id: state.replyPhaseId,
      output,
      reply: renderAgentOutput(output),
      ...(state.replyRun && (snapshot || state.replyRun.offered) ? { run: state.replyRun, ...(snapshot ? { snapshot } : {}) } : {}),
    });
    state.phaseSettled = true;
    state.settledPhaseOutput = output;
    state.settledPhaseCount += 1;
    state.phaseStopped ||= facts.stopped === true;
    if (!state.phaseAssistant && facts.confirmedOutput.length && state.phaseLastAssistant) {
      // agentLoop can retain only prepare_reply + toolResult after a failed re-completion.
      state.phaseAssistant = {
        ...state.phaseLastAssistant,
        stopReason: 'stop',
        errorMessage: undefined,
        usage: { ...EMPTY_TOKEN_USAGE, cost: { ...EMPTY_TOKEN_USAGE.cost } },
        content: [],
      };
      state.segmentMessages.push(state.phaseAssistant);
      const batch = conversationBatches.at(-1);
      if (batch) {
        if (batch.messages !== state.segmentMessages) batch.messages.push(state.phaseAssistant);
        batch.messageExtras.push(undefined);
      }
    }
    if (state.phaseAssistant) {
      state.phaseAssistant.content = [{ type: 'text', text: encodeConfirmedOutput(facts.confirmedOutput) }];
      delete state.phaseAssistant.messageId;
      delete state.phaseAssistant.conversationEventId;
      delete state.phaseAssistant.conversationEventIds;
      delete state.phaseAssistant.conversationKey;
      const headed = stampAssistantHeaders([state.phaseAssistant], input.turnContext.input?.contextState?.bot);
      const deliveryConv = facts.delivery.status !== 'suppressed' ? facts.delivery : undefined;
      const stamped = stampDeliveredMessageId(headed, facts.messageId, facts.contextRefs, facts.messageIds, {
        conversationSequence: facts.conversationSequence ?? deliveryConv?.conversationSequence,
        conversationSequences: facts.conversationSequences ?? deliveryConv?.conversationSequences,
        conversationKey: facts.conversationKey ?? deliveryConv?.conversationKey,
      })[0];
      if (stamped) Object.assign(state.phaseAssistant, stamped);
      conversationPhaseFacts.set(state.phaseAssistant, facts);
      for (const copy of conversationProjectionCopies.get(state.phaseAssistant) ?? []) {
        if (copy.role === 'assistant') {
          delete (copy as AssistantMessage).messageId;
          delete (copy as AssistantMessage).conversationEventId;
          delete (copy as AssistantMessage).conversationEventIds;
          delete (copy as AssistantMessage).conversationKey;
        }
        Object.assign(copy, state.phaseAssistant);
        conversationPhaseFacts.set(copy, facts);
      }
    }
  };

  const settleQueuedAnswer = async () => {
    if (!state.phaseAssistant || state.phaseSettled) return;
    const calls = toolCalls.slice(state.phaseToolStart);
    let output: AgentOutputElement[] = [];
    let raw = state.lastAssistantText;
    let hostReply = state.lastAssistantNeedsHostReply;
    if (!hostReply) {
      try { output = decodeStructuredReply(raw, effectiveReplySegments); } catch (error) {
        if (!state.replyRun?.offered) {
          const lenient = decodeLenientStructuredReply(raw, effectiveReplySegments);
          if (lenient) { output = lenient.output; raw = lenient.text; }
          else {
            const recovery = await recoverStructuredReply({
              transport,
              model: llmModel,
              raw,
              error: error instanceof Error ? error : new Error('Invalid structured reply'),
              signal,
              segments: effectiveReplySegments,
              platformCapabilities,
              schemaOptions: replySchemaOptions,
              failureText: chatFailureLine('format', { ...chatFailure, random: 0 }),
            });
            output = recovery.output;
            raw = recovery.assistant ? assistantText(recovery.assistant) : raw;
            hostReply = !recovery.assistant;
          }
        }
      }
    } else output = parseOutput(sanitizeAssistantReply(raw));
    output = mergeToolOutboundElements(output, calls, copiedInlineMediaTrace(input.turnContext, 'phase'));
    if (input.messageAliases) output = resolveReplyAliases(output, input.messageAliases);
    await settlePhase(output, raw, hostReply);
  };

  const queuedMessages = async (read: () => Promise<AgentMessage[]>) => {
    if (state.phaseStopped) return [];
    const batch = await read();
    if (!batch.length) return batch;
    if (replyPhases && state.phaseAssistant) {
      await settleQueuedAnswer();
      if (!state.phaseStopped) {
        const next = replyPhases.open();
        state.replyPhaseId = next.id;
        state.replyRun = next.stream ? new ReplyStreamRun(next.stream, input.replySegments, input.messageAliases, {
          kinds: phaseToolMediaKinds(toolCalls, state), onDropped: copiedInlineMediaTrace(input.turnContext, 'stream'),
        }) : undefined;
        state.phaseSettled = false;
        state.phaseAssistant = undefined;
        state.phaseLastAssistant = undefined;
        state.phaseToolStart = toolCalls.length;
        state.answering = !!state.replyRun && !hasTools;
        state.preparedCallId = undefined;
        rebuildLlmTools();
        restartProgress();
      }
    }
    // These are admitted inputs, including any whose phase stopped before execution.
    flushToolResults();
    state.segmentMessages.push(...batch);
    if (state.phaseStopped) logger.warn(formatCompact({
      op: 'reply_phase_input_not_executed',
      session: sessionId,
      phase: state.replyPhaseId,
      messages: batch.length,
    }));
    return state.phaseStopped ? [] : batch;
  };

  return { settlePhase, settleQueuedAnswer, queuedMessages };
}

export async function finalizeTurnReplyAndOutput(params: {
  input: AgentLoopTurnInput;
  state: TurnReplyPhaseState;
  progressStalled: boolean;
  hasTools: boolean;
  imReply: boolean;
  maxIterations: number;
  systemPrompt: string;
  outputSchema: Parameters<typeof summarizeExhaustedTurn>[0]['outputSchema'];
  chatFailure: ChatFailureOptions | undefined;
  loadedMessages: AgentMessage[];
  toolCalls: ToolCallRecord[];
  conversationBatches: ConversationBatch[];
  transport: LlmCompletionPort;
  llmModel: TurnLlmModel;
  replyPhases: ReplyPhaseLifecycle | undefined;
  settlePhase: (output: AgentOutputElement[], raw: string, hostReply: boolean) => Promise<void>;
}) {
  const {
    input,
    state,
    progressStalled,
    hasTools,
    imReply,
    maxIterations,
    systemPrompt,
    outputSchema,
    chatFailure,
    loadedMessages,
    toolCalls,
    conversationBatches,
    transport,
    llmModel,
    replyPhases,
    settlePhase,
  } = params;
  const { sessionId, signal } = input;
  const platformCapabilities = input.turnContext.input?.platformCapabilities;
  const effectiveReplySegments = pruneReplySegmentsProfile(input.replySegments, platformCapabilities);
  const replySchemaOptions = platformCapabilities
    ? { compact: true, interactiveSupported: isInteractiveKeyboardSupported(platformCapabilities) }
    : undefined;

  const finalPhaseToolCalls = toolCalls.slice(state.phaseToolStart);

  // The loop ran tools but never produced visible text (usually maxIterations
  // was hit mid-exploration). Ask the model for a tools-off summary instead of
  // showing raw tool output.
  const stopped = input.interactiveRun && (state.lastAssistantHadToolCalls || state.lastAssistantNeedsHostReply || state.iterations === 0)
    ? input.interactiveRun.check() ?? (progressStalled ? turnReplyMessages(input.turnContext.input?.locale)('stalled') : undefined)
    : undefined;
  if (replyPhases && stopped) state.phaseStopped = true;
  const needsReplyRecovery = !state.phaseSettled && !state.phaseStopped && !state.replyRun?.offered && !stopped && !(input.interactiveRun && state.lastAssistantNeedsHostReply)
    && hasTools
    && (toolCalls.length > 0 || state.iterations >= maxIterations)
    && (!state.lastAssistantText.trim() || (imReply && state.lastAssistantHadToolCalls));

  let rawReply = stopped ?? state.lastAssistantText;
  let hostReply = !!stopped || state.lastAssistantNeedsHostReply;
  if (needsReplyRecovery) {
    const summary = await summarizeExhaustedTurn({
      locale: input.turnContext.input?.locale,
      localeSetByUser: userSetReplyLocale(input.turnContext.input) !== undefined,
      transport,
      model: llmModel,
      systemPrompt,
      messages: [...loadedMessages, ...state.turnTranscript],
      maxIterations,
      sessionId,
      signal,
      outputSchema,
    });
    const lastBatch = conversationBatches.at(-1);
    if (summary.assistant && lastBatch) {
      lastBatch.messages.push(summary.assistant);
      lastBatch.messageExtras.push(undefined);
    }
    rawReply = summary.reply;
    hostReply = !summary.assistant;
    if (hostReply) currentTurnAllowance()?.noteUnanswered();
  }
  const structuredReply = imReply && !hostReply;
  // A chat member does not announce how many steps a task took; only non-IM callers get the notice.
  const continuationPrefix = state.continuations > 0 && input.turnContext.origin.kind !== 'im'
    ? `（任务步骤较多，已自动续跑 ${state.continuations} 次）\n\n` : '';
  // #1250 b33: a fallback names the actual cause; a scheduled job's names the job and its trace.
  const scheduleProfile = input.promptProfile.kind === 'schedule' ? input.promptProfile : undefined;
  const turnId = traceTurnId(input.turnContext);
  // A chat-path turn has no tools by design; only a scheduled job is expected to have them.
  const replyLocale = input.turnContext.input?.locale;
  const toolSummary = describeToolCallsForUser(finalPhaseToolCalls, {
    ...(replyLocale ? { locale: replyLocale } : {}),
    ...(scheduleProfile ? { toolsAvailable: hasTools } : {}),
    ...(scheduleProfile ? { schedule: { jobId: scheduleProfile.jobId, ...(turnId ? { turnId } : {}) } } : {}),
  });
  const sanitized = structuredReply ? undefined
    : sanitizeAssistantReplyDetailed(rawReply, {
        toolSummary: toolSummary.text,
        ...(chatFailure ? { emptyMessage: chatFailureLine('malformed_tool_call', chatFailure) } : {}),
      });
  const proseReply = sanitized?.text ?? '';
  const fallback = sanitized?.source === 'summary' && !stopped ? toolSummary.fallback : undefined;
  if (fallback) {
    noteTurnTrace(turnId, { kind: 'reply_fallback', cause: fallback.cause, ...(fallback.tools ? { tools: fallback.tools } : {}) });
  }
  // #1250 第 29 批审查：非 IM 文本回复同样不带模型照抄的框架占位。
  const shownProse = stripFrameworkPlaceholders(proseReply);
  const textReply = shownProse.trim() ? continuationPrefix + shownProse : shownProse;
  let output: AgentOutputElement[] = state.phaseSettled ? [...state.settledPhaseOutput] : structuredReply ? [] : parseOutput(textReply);
  if (!state.phaseSettled && structuredReply) {
    try {
      output = decodeStructuredReply(rawReply, effectiveReplySegments);
    } catch (error) {
      const messages = conversationBatches.at(-1)?.messages;
      const rejected = messages?.at(-1);
      const lenient = state.replyRun?.offered ? undefined : decodeLenientStructuredReply(rawReply, effectiveReplySegments);
      if (lenient) {
        output = lenient.output;
        if (messages && rejected?.role === 'assistant') {
          messages[messages.length - 1] = { ...rejected, content: [{ type: 'text', text: lenient.text }] };
        }
      } else if (!state.replyRun?.offered) {
        const recovery = await recoverStructuredReply({
          transport,
          model: llmModel,
          raw: rawReply,
          error: error instanceof Error ? error : new Error('Invalid structured reply'),
          signal,
          segments: effectiveReplySegments,
          platformCapabilities,
          schemaOptions: replySchemaOptions,
          failureText: chatFailureLine('format', { ...chatFailure, random: 0 }),
        });
        output = recovery.output;
        if (!recovery.assistant) currentTurnAllowance()?.noteUnanswered();
        // History must match what the user saw: the corrected reply, or the failure text. Never the
        // correction prompt (it embeds the rejected raw text) and never the rejected raw reply.
        if (messages && rejected?.role === 'assistant') {
          messages[messages.length - 1] = recovery.assistant
            ?? { ...rejected, content: [{ type: 'text', text: renderAgentOutput(recovery.output) }] };
        }
      }
    }
  }
  if (!state.phaseSettled) {
    output = mergeToolOutboundElements(output, toolCalls.slice(state.phaseToolStart), copiedInlineMediaTrace(input.turnContext, 'final'));
  }
  // #1250: a side-effect tool that was denied or failed must not be reported as done. The framework
  // always adds one deterministic line (owner review: no keyword guessing). Before anything is
  // published it is appended to the reply; once a reply was streamed or a phase settled, the delivery
  // sends it as a short follow-up message through the reply chain.
  let honestTextReply = textReply;
  let unexecutedNotice: AgentLoopTurnResult['unexecutedNotice'];
  if (!stopped) {
    const unexecuted = unresolvedSideEffectFailures(finalPhaseToolCalls);
    if (unexecuted.length > 0) {
      const tools = unexecuted.map(call => call.tool);
      const text = formatUnexecutedNotice(unexecuted, input.turnContext.input?.locale);
      if (!state.phaseSettled && !state.replyRun?.offered) {
        output = [...output, { type: 'text', content: text }];
        honestTextReply = textReply.trim() ? `${textReply}\n\n${text}` : text;
        unexecutedNotice = Object.freeze({ tools: Object.freeze(tools), text, delivery: 'appended' as const });
        noteTurnTrace(traceTurnId(input.turnContext), { kind: 'unexecuted_tool_notice', tools, delivered: 'appended' });
      } else {
        unexecutedNotice = Object.freeze({ tools: Object.freeze(tools), text, delivery: 'followup' as const });
      }
      logger.info(formatCompact({ op: 'unexecuted_tool_notice', session: sessionId, tools: tools.join(','),
        delivery: unexecutedNotice.delivery }));
    }
  }
  // ADR 0043 §5: a `reply` segment may name its target by alias (`m12`); delivery needs the platform id.
  if (input.messageAliases) output = resolveReplyAliases(output, input.messageAliases);
  let progressive: AgentLoopTurnResult['progressive'];
  if (replyPhases) {
    await settlePhase(output, rawReply, hostReply);
  } else if (state.replyRun && (state.answering || state.replyRun.offered)) {
    await state.replyRun.stop();
    if (!hostReply && structuredReply && !state.replyRun.error) {
      try {
        const snapshot = await state.replyRun.complete(rawReply);
        if (snapshot) progressive = { run: state.replyRun, snapshot };
      } catch {
        // Published prefixes are final facts; a format correction must never rewrite them.
      }
    }
    if (!progressive && state.replyRun.offered) progressive = { run: state.replyRun };
  }
  const finalReply = imReply ? renderAgentOutput(output) : honestTextReply;

  return {
    output,
    finalReply,
    needsReplyRecovery,
    hostReply,
    stopped,
    progressive,
    ...(unexecutedNotice ? { unexecutedNotice } : {}),
    ...(fallback ? { fallback } : {}),
  };
}

/** #1250 第 29 批：出站去重丢弃模型抄写的内嵌媒体时记一条 trace。 */
export function copiedInlineMediaTrace(
  turnContext: AgentLoopTurnInput['turnContext'],
  path: 'phase' | 'final' | 'stream',
): (drop: CopiedInlineMediaDrop) => void {
  return (drop) => noteTurnTrace(traceTurnId(turnContext), { kind: 'copied_inline_media_dropped', kinds: drop.kinds, count: drop.count, path });
}

/** The media kinds this phase's tools produced; a copied inline payload of these kinds is not streamed (#1250 第 29 批). */
export function phaseToolMediaKinds(toolCalls: readonly ToolCallRecord[], state: Pick<TurnReplyPhaseState, 'phaseToolStart'>) {
  return () => toolMediaKinds(toolCalls.slice(state.phaseToolStart));
}

export function encodeConfirmedOutput(output: readonly AgentOutputElement[]): string {
  let reaction: string | undefined;
  const messages = output.flatMap(element => {
    if (element.type !== 'message') return [{ segments: [{ type: 'text', data: { text: renderAgentOutput([element]) } }] }];
    const segments = element.segments.filter(segment => {
      if (segment.type !== 'reaction') return true;
      const emoji = (segment.data as Readonly<Record<string, unknown>>).emoji;
      if (typeof emoji === 'string') reaction = emoji;
      return false;
    }).map(segment => {
      // #1250 第 29 批：历史里不保存内嵌媒体载荷（下一轮模型会看到它），只留占位。
      const media = (segment.data as { media?: unknown } | undefined)?.media;
      if (!isInlineMediaRef(media)) return segment;
      const ref = media as { value?: unknown; mime_type?: unknown };
      const body = typeof ref.value === 'string' ? ref.value.replace(/^(?:data:[^,]*,|base64:\/\/)/iu, '') : '';
      const mime = typeof ref.mime_type === 'string' ? ref.mime_type : undefined;
      return { type: 'text', data: { text: sentInlineMediaPlaceholder(segment.type, mime, Math.floor((body.length * 3) / 4)) } } as Segment;
    });
    return segments.length ? [{ segments }] : [];
  });
  return JSON.stringify({ messages, ...(reaction ? { reaction } : {}) });
}

export function resolveReplyAliases(output: AgentOutputElement[], aliases: import('@zhin.js/ai').MessageAliasTable): AgentOutputElement[] {
  return output.map((element) => {
    if (element.type !== 'message') return element;
    return {
      ...element,
      segments: element.segments.map((segment) => {
        const id = (segment.data as { message_id?: unknown } | undefined)?.message_id;
        return segment.type === 'reply' && typeof id === 'string'
          ? { ...segment, data: { ...segment.data, message_id: aliases.resolve(id) } }
          : segment;
      }),
    };
  });
}

export async function appendConversationBatches(
  repo: import('@zhin.js/ai').ContextRepository,
  sessionId: string,
  batches: readonly ConversationBatch[],
  delivered?: {
    readonly messageId?: string;
    readonly messageIds?: readonly (string | null)[];
    readonly contextRefs?: readonly string[];
    readonly confirmedOutput?: AgentOutputElement[];
    readonly conversationSequence?: number;
    readonly conversationSequences?: readonly (number | null)[];
    readonly conversationKey?: string;
  },
  phaseFacts?: ReadonlyMap<AgentMessage, ReplyPhaseFacts>,
): Promise<void> {
  // Delivery is authoritative after publication, including an empty confirmed prefix.
  const projected = batches.map(batch => ({ ...batch, messages: [...batch.messages], messageExtras: [...batch.messageExtras] }));
  if (delivered?.confirmedOutput !== undefined) {
    const content = encodeConfirmedOutput(delivered.confirmedOutput);
    outer: for (let bi = projected.length - 1; bi >= 0; bi -= 1) {
      const messages = projected[bi]!.messages;
      for (let mi = messages.length - 1; mi >= 0; mi -= 1) {
        const message = messages[mi]!;
        if (message.role !== 'assistant') continue;
        const assistant = message as AssistantMessage;
        const confirmed: AssistantMessage = { ...assistant, content: [{ type: 'text', text: content }] };
        if (assistant.content.some(block => block.type === 'toolCall')) {
          // A failed tools-off re-completion can leave only prepare_reply + toolResult.
          // Keep that protocol pair and append the actual visible answer separately.
          projected.at(-1)!.messages.push({
            ...confirmed,
            stopReason: 'stop',
            errorMessage: undefined,
            usage: { ...EMPTY_TOKEN_USAGE, cost: { ...EMPTY_TOKEN_USAGE.cost } },
          });
          projected.at(-1)!.messageExtras.push(undefined);
        } else messages[mi] = confirmed;
        break outer;
      }
    }
  }
  const lastIndex = projected.length - 1;
  for (const [index, batch] of projected.entries()) {
    const clean = stampDeliveredMessageId(
      batch.messages,
      index === lastIndex ? delivered?.messageId : undefined,
      index === lastIndex ? delivered?.contextRefs : undefined,
      index === lastIndex ? delivered?.messageIds : undefined,
      index === lastIndex ? {
        conversationSequence: delivered?.conversationSequence,
        conversationSequences: delivered?.conversationSequences,
        conversationKey: delivered?.conversationKey,
      } : undefined,
    );
    const messages = clean.map((message, messageIndex) => {
      const facts = phaseFacts?.get(batch.messages[messageIndex]!);
      // Provider-authored provenance stays stripped; only the delivery owner's exact phase facts return.
      // #1250 第 29 批：没有已确认输出（非流式回复只带 messageId）时这里是模型原文；模型自己写的
      // 内嵌音频 / data URL 段虽已被出站去重丢弃，载荷仍在原文里，写入历史前统一省略。
      if (!facts) return omitInlineBinaryInAssistantMessage(message);
      const {
        messageId: _providerId,
        conversationEventId: _providerConvEventId,
        conversationEventIds: _providerConvEventIds,
        conversationKey: _providerConvKey,
        ...authoritative
      } = message as AssistantMessage;
      const deliveryConv = facts.delivery.status !== 'suppressed' ? facts.delivery : undefined;
      return omitInlineBinaryInAssistantMessage(stampDeliveredMessageId([authoritative], facts.messageId, facts.contextRefs, facts.messageIds, {
        conversationSequence: facts.conversationSequence ?? deliveryConv?.conversationSequence,
        conversationSequences: facts.conversationSequences ?? deliveryConv?.conversationSequences,
        conversationKey: facts.conversationKey ?? deliveryConv?.conversationKey,
      })[0]!);
    });
    await repo.appendMessages(sessionId, messages, { messageExtras: batch.messageExtras });
  }
}
