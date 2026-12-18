import { formatCompact, getLogger } from '@zhin.js/logger';
import type { Locale } from '@zhin.js/plugin-runtime';
import { managementMessages as t } from '../init/management-messages.js';
import { projectPromptContext, AUTOCOMPACT_BUFFER_TOKENS, autoCompactAgentMessagesIfNeeded, createAgentCompactionState, estimateAgentMessagesTokens, findKeepRecentStartIndex, type AgentCompactionConfig, type AgentCompactionState, type AgentCompactionExecution, type Context, type ContextRepository, type Model, type AgentMessage, type LlmCompletionPort } from '@zhin.js/ai';
import type { CompactionConfig } from '../config/zhin-agent-config.js';
import type { PluginAILoopHookRegistry } from '../plugin-loop-hooks.js';
import { resolveWorkspacePrompt } from '../prompt/workspace-prompt.js';
import { omitInlineBinaryInCompletions } from '../media/inline-binary.js';

export interface CompactionContextHost {
  readonly contextRepository: ContextRepository;
}

export interface CompactionRuntimeOptions {
  host: CompactionContextHost;
  sessionId: string;
  model: Model;
  transport: LlmCompletionPort;
  /** Fixed operation selection, invoked only once a summary prefix exists. */
  resolveExecution?: () => Promise<Pick<AgentCompactionExecution, 'model' | 'transport'>>;
  compactionConfig?: CompactionConfig;
  contextWindow: number;
  mode?: 'text' | 'multimodal';
  customInstructions?: string;
  /** Tokens the system prompt and tool schemas take from the window. */
  reservedTokens?: number;
  /** Rendered "already told" ledger; the summary must keep these facts. */
  toldLedger?: string;
  force?: boolean;
  /** Isolated child turns compact in memory without writing conversational state. */
  persistSummary?: boolean;
  loopHooks?: PluginAILoopHookRegistry | null;
  /** History window token budget to align compaction thresholds against. */
  historyWindowTokens?: number;
  /** History window message budget to align compaction thresholds against. */
  historyWindowMessages?: number;
  /** Explicit token trigger override (e.g. from ContextBudgetCoordinator). */
  triggerTokens?: number;
  /** Explicit recent-tokens target override (e.g. from ContextBudgetCoordinator). */
  keepRecentTokens?: number;
  /** Explicit message-count trigger threshold override. */
  triggerMessages?: number;
  /** Explicit recent-messages count to retain during compaction. */
  keepRecentMessages?: number;
  /** Prior rolling summary to preserve during incremental compaction. */
  previousSummary?: string;
  /** Internal flag: true when invoked from post-turn background compaction so it does not abort itself. */
  isPostTurnBackground?: boolean;
}

export interface ContextBudgetCoordinationInput {
  readonly contextWindow: number;
  readonly reservedTokens?: number;
  readonly historyWindow?: {
    readonly budget?: number;
    readonly maxMessages?: number;
  };
  readonly compactionConfig?: CompactionConfig;
}

export interface CoordinatedContextBudget {
  readonly l2Budget: number;
  readonly compactTrigger: number;
  readonly keepRecentTarget: number;
  readonly historyWindowMessages?: number;
  readonly triggerMessages?: number;
  readonly keepRecentMessages?: number;
}

export const HISTORY_COMPACTION_TRIGGER_RATIO = 0.85;
export const HISTORY_COMPACTION_KEEP_RECENT_RATIO = 0.40;

/**
 * Coordinates the L2 history window budget with auto-compaction thresholds so messages nearing
 * window eviction are always folded into the rolling summary before being sliced out.
 */
export class ContextBudgetCoordinator {
  coordinate(input: ContextBudgetCoordinationInput): CoordinatedContextBudget {
    const modelTrigger = resolveCompactionTriggerTokens(
      input.compactionConfig,
      input.contextWindow,
      input.reservedTokens ?? 0,
    );
    const rawBudget = input.historyWindow?.budget;
    const hasActiveHistoryBudget = typeof rawBudget === 'number' && Number.isFinite(rawBudget) && rawBudget > 0;
    const hasExplicitThreshold = input.compactionConfig?.thresholdRatio !== undefined;
    const l2Budget = hasActiveHistoryBudget
      ? (modelTrigger > 0 ? Math.min(rawBudget, modelTrigger) : 0)
      : modelTrigger;
    const compactTrigger = hasActiveHistoryBudget
      ? (hasExplicitThreshold && rawBudget >= modelTrigger
          ? modelTrigger
          : Math.floor(HISTORY_COMPACTION_TRIGGER_RATIO * l2Budget))
      : modelTrigger;
    const defaultKeepRecent = hasActiveHistoryBudget
      ? (hasExplicitThreshold && rawBudget >= modelTrigger
          ? Math.min(input.compactionConfig?.keepRecentTokens ?? 20_000, Math.floor(compactTrigger / 1.25))
          : Math.floor(HISTORY_COMPACTION_KEEP_RECENT_RATIO * l2Budget))
      : Math.min(input.compactionConfig?.keepRecentTokens ?? 20_000, Math.floor(modelTrigger / 1.25));
    const keepRecentTarget = input.compactionConfig?.keepRecentTokens !== undefined
      ? Math.min(input.compactionConfig.keepRecentTokens, defaultKeepRecent)
      : defaultKeepRecent;

    const rawMaxMessages = input.historyWindow?.maxMessages;
    const historyWindowMessages = typeof rawMaxMessages === 'number'
      && Number.isFinite(rawMaxMessages)
      && rawMaxMessages > 0
      ? Math.floor(rawMaxMessages)
      : undefined;
    const triggerMessages = historyWindowMessages !== undefined
      ? Math.max(2, Math.floor(HISTORY_COMPACTION_TRIGGER_RATIO * historyWindowMessages))
      : undefined;
    const keepRecentMessages = historyWindowMessages !== undefined
      ? Math.max(1, Math.floor(HISTORY_COMPACTION_KEEP_RECENT_RATIO * historyWindowMessages))
      : undefined;

    return Object.freeze({
      l2Budget,
      compactTrigger,
      keepRecentTarget,
      ...(historyWindowMessages !== undefined ? { historyWindowMessages } : {}),
      ...(triggerMessages !== undefined ? { triggerMessages } : {}),
      ...(keepRecentMessages !== undefined ? { keepRecentMessages } : {}),
    });
  }
}

export interface UnifiedHistoryAndCompactionBudget {
  readonly windowTokens: number;
  readonly windowMessages: number;
  readonly effectiveTriggerTokens: number;
  readonly effectiveKeepRecentTokens: number;
  readonly effectiveTriggerMessages?: number;
  readonly effectiveKeepRecentMessages?: number;
}

export interface AgentCompactionRuntimeOptions {
  readonly maxSessions?: number;
  readonly historyWindowTokens?: number;
  readonly historyWindowMessages?: number;
  readonly triggerTokens?: number;
  readonly keepRecentTokens?: number;
  readonly triggerMessages?: number;
  readonly keepRecentMessages?: number;
}

export function resolveUnifiedHistoryAndCompactionBudget(input: {
  windowTokens?: number;
  windowMessages?: number;
  triggerTokens?: number;
  keepRecentTokens?: number;
  triggerMessages?: number;
  keepRecentMessages?: number;
}): UnifiedHistoryAndCompactionBudget {
  const windowTokens = input.windowTokens && input.windowTokens > 0 ? input.windowTokens : 8000;
  const windowMessages = input.windowMessages && input.windowMessages > 0 ? input.windowMessages : 20;

  const rawTriggerTokens = input.triggerTokens ?? Math.max(1000, Math.floor(windowTokens * 0.85));
  const effectiveTriggerTokens = Math.min(rawTriggerTokens, windowTokens);

  const rawKeepRecentTokens = input.keepRecentTokens ?? Math.max(400, Math.floor(effectiveTriggerTokens * 0.5));
  const effectiveKeepRecentTokens = Math.min(rawKeepRecentTokens, Math.max(1, Math.floor(windowTokens * 0.75)));

  const hasMessageAlignment = input.windowMessages !== undefined
    || input.triggerMessages !== undefined
    || input.keepRecentMessages !== undefined;
  const effectiveTriggerMessages = hasMessageAlignment && input.triggerMessages !== undefined && input.triggerMessages > 0
    ? Math.min(input.triggerMessages, windowMessages)
    : undefined;
  const effectiveKeepRecentMessages = hasMessageAlignment
    ? (input.keepRecentMessages !== undefined && input.keepRecentMessages > 0
      ? Math.min(input.keepRecentMessages, Math.max(1, Math.floor(windowMessages * 0.75)))
      : effectiveTriggerMessages !== undefined
        ? Math.max(1, Math.floor(effectiveTriggerMessages * 0.6))
        : undefined)
    : undefined;

  return Object.freeze({
    windowTokens,
    windowMessages,
    effectiveTriggerTokens,
    effectiveKeepRecentTokens,
    ...(effectiveTriggerMessages !== undefined ? { effectiveTriggerMessages } : {}),
    ...(effectiveKeepRecentMessages !== undefined ? { effectiveKeepRecentMessages } : {}),
  });
}

/** Default share of the context window that triggers auto-compaction (#730). */
export const DEFAULT_COMPACTION_THRESHOLD_RATIO = 0.7;

/**
 * Message-token count above which auto-compaction runs: `thresholdRatio` of
 * the window minus what the system prompt and tools already use. It never
 * exceeds the older "window minus buffer" rule (when that is positive).
 * Fixed request tokens are deducted from both limits; retention cannot raise
 * the trigger beyond the available window.
 */
export function resolveCompactionTriggerTokens(
  compaction: CompactionConfig | undefined,
  contextWindow: number,
  reservedTokens = 0,
): number {
  const ratio = compaction?.thresholdRatio ?? DEFAULT_COMPACTION_THRESHOLD_RATIO;
  const target = Math.floor(contextWindow * ratio);
  const ceiling = contextWindow - AUTOCOMPACT_BUFFER_TOKENS;
  const bounded = ceiling > 0 ? Math.min(target, ceiling) : target;
  return Math.max(0, bounded - Math.max(0, reservedTokens));
}

function resolveAgentCompactionConfig(
  compaction: CompactionConfig | undefined,
  contextWindow: number,
  reservedTokens?: number,
  alignment?: {
    historyWindowTokens?: number;
    historyWindowMessages?: number;
    triggerTokens?: number;
    keepRecentTokens?: number;
    triggerMessages?: number;
    keepRecentMessages?: number;
  },
): AgentCompactionConfig {
  const modelTrigger = resolveCompactionTriggerTokens(compaction, contextWindow, reservedTokens);
  let triggerTokens = modelTrigger;
  // 沿用触发预算与保留预算的 1.25 倍余量；小窗口收紧保留量，不抬高触发线。
  let keepRecentTokens = Math.min(compaction?.keepRecentTokens ?? 20_000, Math.floor(triggerTokens / 1.25));
  let triggerMessages = alignment?.triggerMessages ?? (compaction as { triggerMessages?: number } | undefined)?.triggerMessages;
  let keepRecentMessages = alignment?.keepRecentMessages ?? (compaction as { keepRecentMessages?: number } | undefined)?.keepRecentMessages;

  const hasWindowTokens = alignment?.historyWindowTokens !== undefined && alignment.historyWindowTokens > 0;
  const finiteWindowMessages = alignment?.historyWindowMessages !== undefined
    && Number.isFinite(alignment.historyWindowMessages)
    && alignment.historyWindowMessages > 0
    ? Math.floor(alignment.historyWindowMessages)
    : undefined;

  if (hasWindowTokens || finiteWindowMessages !== undefined || alignment?.triggerTokens !== undefined || alignment?.keepRecentTokens !== undefined) {
    const coordinated = new ContextBudgetCoordinator().coordinate({
      contextWindow,
      reservedTokens,
      historyWindow: {
        ...(hasWindowTokens ? { budget: alignment!.historyWindowTokens } : {}),
        ...(finiteWindowMessages !== undefined ? { maxMessages: finiteWindowMessages } : {}),
      },
      compactionConfig: compaction,
    });
    if (hasWindowTokens) {
      triggerTokens = Math.min(modelTrigger, coordinated.compactTrigger);
      keepRecentTokens = Math.min(keepRecentTokens, coordinated.keepRecentTarget);
    }
    if (alignment?.triggerTokens !== undefined) {
      triggerTokens = Math.min(triggerTokens, alignment.triggerTokens);
    }
    if (alignment?.keepRecentTokens !== undefined) {
      keepRecentTokens = Math.min(keepRecentTokens, alignment.keepRecentTokens);
    }
    if (finiteWindowMessages !== undefined) {
      triggerMessages = triggerMessages !== undefined
        ? Math.min(triggerMessages, finiteWindowMessages)
        : coordinated.triggerMessages;
      keepRecentMessages = keepRecentMessages !== undefined
        ? Math.min(keepRecentMessages, Math.max(1, Math.floor(finiteWindowMessages * 0.75)))
        : coordinated.keepRecentMessages;
    }
  }

  return {
    enabled: compaction?.enabled !== false,
    auto: compaction?.auto !== false,
    keepRecentTokens,
    ...(keepRecentMessages !== undefined ? { keepRecentMessages } : {}),
    minKeepCount: compaction?.minKeepCount ?? 2,
    contextWindow,
    triggerTokens,
    ...(triggerMessages !== undefined ? { triggerMessages } : {}),
  };
}

const SUMMARY_HEAD_PREFIX = '[Previous conversation summary]\n';
const MIN_AUTO_COMPACT_INPUT_TOKENS = 200;

function extractSummaryHeadText(message: AgentMessage | undefined): string | undefined {
  if (message?.role !== 'user' || !Array.isArray(message.content)) return undefined;
  const first = message.content[0];
  if (first?.type !== 'text' || typeof first.text !== 'string') return undefined;
  if (!first.text.startsWith(SUMMARY_HEAD_PREFIX)) return undefined;
  const body = first.text.slice(SUMMARY_HEAD_PREFIX.length).trim();
  return body || undefined;
}

function isSyntheticHistoryMessage(message: AgentMessage): boolean {
  return extractSummaryHeadText(message) !== undefined
    || (message as { role?: string }).role === 'event';
}

function injectPreviousSummaryInPromptText(promptText: string, previousSummary: string): string {
  if (promptText.startsWith('Previous summary:\n')) return promptText;
  const newConvMarker = 'New conversation:\n';
  if (!promptText.startsWith(newConvMarker)) {
    return `Previous summary:\n${previousSummary}\n\n${promptText}`;
  }
  let body = promptText.slice(newConvMarker.length);
  const transcriptHead = `[User] ${SUMMARY_HEAD_PREFIX}${previousSummary}`;
  if (body.startsWith(transcriptHead)) {
    body = body.slice(transcriptHead.length).replace(/^\n+/, '');
  }
  return `Previous summary:\n${previousSummary}\n\n${newConvMarker}${body}`;
}

function withPreviousSummaryInCompaction(transport: LlmCompletionPort, previousSummary: string): LlmCompletionPort {
  const rewrite = (context: Context): Context => ({
    ...context,
    messages: context.messages.map((message, index) => {
      if (index !== 0 || message.role !== 'user' || !Array.isArray(message.content)) return message;
      const content = message.content.map((block, blockIndex) => (
        blockIndex === 0 && block.type === 'text' && typeof block.text === 'string'
          ? { ...block, text: injectPreviousSummaryInPromptText(block.text, previousSummary) }
          : block
      ));
      return { ...message, content };
    }),
  });
  return {
    complete: (model, context, options) => transport.complete(model, rewrite(context), options),
    completeSimple: (model, context, options) => transport.completeSimple(model, rewrite(context), options),
  };
}

const TOLD_LEDGER_SUMMARY_INSTRUCTION = 'The user has already been told the following. Keep every item in the summary '
  + '(under "Already told the user") so later turns neither repeat nor contradict them:';

const MAX_COMPACTION_SESSIONS = 5000;
const compactionLogger = getLogger('AgentCompactionRuntime');

/** One Agent host's compaction state and operations. */
export class AgentCompactionRuntime {
  readonly #states = new Map<string, AgentCompactionState>();
  readonly #previousSummaries = new Map<string, string>();
  readonly #inFlightPostTurn = new Map<string, AbortController>();
  private readonly maxSessions: number;
  #alignment?: AgentCompactionRuntimeOptions;

  constructor(maxSessionsOrOptions: number | AgentCompactionRuntimeOptions = MAX_COMPACTION_SESSIONS) {
    const maxSessions = typeof maxSessionsOrOptions === 'number'
      ? maxSessionsOrOptions
      : (maxSessionsOrOptions.maxSessions ?? MAX_COMPACTION_SESSIONS);
    if (!Number.isInteger(maxSessions) || maxSessions < 1) {
      throw new TypeError('AgentCompactionRuntime maxSessions must be a positive integer');
    }
    this.maxSessions = maxSessions;
    if (typeof maxSessionsOrOptions === 'object' && maxSessionsOrOptions !== null) {
      this.#alignment = maxSessionsOrOptions;
    }
  }

  alignWithHistoryWindow(window: {
    maxTokens?: number;
    budget?: number;
    maxMessages?: number;
    triggerTokens?: number;
    keepRecentTokens?: number;
    triggerMessages?: number;
    keepRecentMessages?: number;
  }): UnifiedHistoryAndCompactionBudget {
    const windowTokens = window.maxTokens ?? window.budget ?? this.#alignment?.historyWindowTokens;
    const windowMessages = window.maxMessages ?? this.#alignment?.historyWindowMessages;
    const unified = resolveUnifiedHistoryAndCompactionBudget({
      windowTokens,
      windowMessages,
      triggerTokens: window.triggerTokens ?? this.#alignment?.triggerTokens,
      keepRecentTokens: window.keepRecentTokens ?? this.#alignment?.keepRecentTokens,
      triggerMessages: window.triggerMessages ?? this.#alignment?.triggerMessages,
      keepRecentMessages: window.keepRecentMessages ?? this.#alignment?.keepRecentMessages,
    });
    this.#alignment = {
      ...this.#alignment,
      historyWindowTokens: unified.windowTokens,
      historyWindowMessages: unified.windowMessages,
      triggerTokens: unified.effectiveTriggerTokens,
      keepRecentTokens: unified.effectiveKeepRecentTokens,
      triggerMessages: unified.effectiveTriggerMessages,
      keepRecentMessages: unified.effectiveKeepRecentMessages,
    };
    return unified;
  }

  get stateCount(): number {
    return this.#states.size;
  }

  get postTurnInFlightCount(): number {
    return this.#inFlightPostTurn.size;
  }

  abortPostTurnCompaction(sessionId: string): void {
    const active = this.#inFlightPostTurn.get(sessionId);
    if (!active) return;
    this.#inFlightPostTurn.delete(sessionId);
    active.abort();
  }

  /**
   * Schedules a best-effort background compaction after a turn's reply has already been delivered
   * and persisted. Automatically deduplicated per session and aborted if a new turn starts or the
   * runtime is cleared.
   */
  schedulePostTurnCompaction(
    sessionId: string,
    run: (signal: AbortSignal) => Promise<void>,
  ): boolean {
    if (this.#inFlightPostTurn.has(sessionId)) return false;
    const controller = new AbortController();
    this.#inFlightPostTurn.set(sessionId, controller);
    void Promise.resolve()
      // Always invoke `run` even if aborted synchronously before the microtask runs so caller
      // `finally` cleanup (e.g. releasing a retained delegation) is guaranteed to execute.
      .then(() => run(controller.signal))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        // Post-turn compaction is strictly best-effort; turn-boundary compaction remains the fallback.
        compactionLogger.debug(formatCompact({
          op: 'post_turn_compaction_failed',
          session: sessionId,
          error: error instanceof Error ? error.message : String(error),
        }));
      })
      .finally(() => {
        if (this.#inFlightPostTurn.get(sessionId) === controller) {
          this.#inFlightPostTurn.delete(sessionId);
        }
      });
    return true;
  }

  clear(): void {
    for (const controller of this.#inFlightPostTurn.values()) {
      controller.abort();
    }
    this.#inFlightPostTurn.clear();
    this.#states.clear();
    this.#previousSummaries.clear();
  }

  clearSession(sessionId: string): void {
    this.abortPostTurnCompaction(sessionId);
    this.#states.delete(sessionId);
    this.#previousSummaries.delete(sessionId);
  }

  touch(sessionId: string): void {
    const state = this.#states.get(sessionId);
    if (!state) return;
    this.#states.delete(sessionId);
    this.#states.set(sessionId, state);
  }

  evictIfOverPressure(): number {
    if (this.#states.size <= this.maxSessions * 0.8) return 0;
    const targetSize = Math.floor(this.maxSessions * 0.6);
    let removed = 0;
    for (const sessionId of this.#states.keys()) {
      if (this.#states.size <= targetSize) break;
      this.#states.delete(sessionId);
      this.#previousSummaries.delete(sessionId);
      removed += 1;
    }
    return removed;
  }

  async transformContext(
    messages: AgentMessage[],
    signal: AbortSignal | undefined,
    options: CompactionRuntimeOptions,
  ): Promise<AgentMessage[]> {
    if (!options.isPostTurnBackground) {
      this.abortPostTurnCompaction(options.sessionId);
    }
    if (signal?.aborted) return messages;

    const cfg = resolveAgentCompactionConfig(
      options.compactionConfig,
      options.contextWindow,
      options.reservedTokens,
      {
        historyWindowTokens: options.historyWindowTokens ?? this.#alignment?.historyWindowTokens,
        historyWindowMessages: options.historyWindowMessages ?? this.#alignment?.historyWindowMessages,
        triggerTokens: options.triggerTokens ?? this.#alignment?.triggerTokens,
        keepRecentTokens: options.keepRecentTokens ?? this.#alignment?.keepRecentTokens,
        triggerMessages: options.triggerMessages ?? this.#alignment?.triggerMessages,
        keepRecentMessages: options.keepRecentMessages ?? this.#alignment?.keepRecentMessages,
      },
    );
    if (cfg.enabled === false) return messages;

    const headSummary = extractSummaryHeadText(messages[0]);
    if (!options.previousSummary?.trim() && !headSummary && options.persistSummary !== false) {
      // Branch switch or truncated history without a summary head must not reuse stale summary text.
      this.#previousSummaries.delete(options.sessionId);
    }

    const priorSummary = options.previousSummary?.trim()
      || headSummary
      || this.#previousSummaries.get(options.sessionId);

    let effectiveCfg = cfg;
    if (!options.force && cfg.auto !== false) {
      const startIdx = findKeepRecentStartIndex(
        messages,
        cfg.keepRecentTokens ?? 20_000,
        cfg.minKeepCount,
        cfg.keepRecentMessages,
      );
      const toCompact = startIdx > 0 ? messages.slice(0, startIdx) : [];
      const nonSynthetic = toCompact.filter(m => !isSyntheticHistoryMessage(m));
      if (nonSynthetic.length === 0) {
        effectiveCfg = { ...cfg, auto: false };
      } else {
        const totalTokens = estimateAgentMessagesTokens(messages);
        const nonSyntheticTokens = estimateAgentMessagesTokens(nonSynthetic);
        if (cfg.triggerTokens !== undefined && totalTokens <= cfg.triggerTokens && nonSyntheticTokens < MIN_AUTO_COMPACT_INPUT_TOKENS) {
          effectiveCfg = { ...cfg, auto: false };
        }
      }
    }

    const state = this.#getState(options.sessionId);
    const basePort = omitInlineBinaryInCompletions(options.transport);
    const result = await autoCompactAgentMessagesIfNeeded({
      // #1250 第 29 批：摘要请求把先前的助手原文写进转录，内嵌媒体载荷不交给摘要模型。
      transport: priorSummary ? withPreviousSummaryInCompaction(basePort, priorSummary) : basePort,
      model: options.model,
      messages,
      config: effectiveCfg,
      state,
      force: options.force,
      resolveExecution: async () => {
        const execution = options.resolveExecution ? await options.resolveExecution() : options;
        const compactionPrompt = resolveWorkspacePrompt('compaction', execution.model.promptFamily);
        const customInstructions = [
          compactionPrompt?.trim(), options.customInstructions?.trim(),
          options.toldLedger?.trim() ? `${TOLD_LEDGER_SUMMARY_INSTRUCTION}\n${options.toldLedger.trim()}` : undefined,
        ].filter(Boolean).join('\n\n') || undefined;
        const execBasePort = omitInlineBinaryInCompletions(execution.transport);
        return {
          model: execution.model,
          transport: priorSummary ? withPreviousSummaryInCompaction(execBasePort, priorSummary) : execBasePort,
          customInstructions,
        };
      },
      signal,
    });

    if (signal?.aborted) return messages;
    // A session evicted while its compaction ran keeps no summary (the map stays within maxSessions).
    if (result.summary?.trim() && this.#states.has(options.sessionId)) {
      this.#previousSummaries.set(options.sessionId, result.summary.trim());
    }
    if (options.persistSummary !== false && result.summary?.trim() && result.compactedCount) {
      // Use the actual summarized prefix before micro-compaction replaces objects.
      // Current-turn messages are persisted later; never infer their row boundary
      // by independently applying the retention budget to stored history.
      await options.host.contextRepository.saveCompactionSummary?.(
        options.sessionId,
        result.summary,
        messages.slice(0, result.compactedCount),
        signal,
      );
    }
    if (signal?.aborted) return messages;

    let out = result.messages;
    if (options.loopHooks) {
      out = await options.loopHooks.runTransformContext(out, {
        sessionId: options.sessionId,
        signal,
      });
    }
    return out;
  }

  async compactSession(
    repo: ContextRepository,
    options: Omit<CompactionRuntimeOptions, 'host'> & { host: CompactionContextHost; locale?: Locale },
  ): Promise<{ ok: boolean; message: string }> {
    const cfg = resolveAgentCompactionConfig(
      options.compactionConfig,
      options.contextWindow,
      options.reservedTokens,
      {
        historyWindowTokens: options.historyWindowTokens ?? this.#alignment?.historyWindowTokens,
        historyWindowMessages: options.historyWindowMessages ?? this.#alignment?.historyWindowMessages,
        triggerMessages: options.triggerMessages ?? this.#alignment?.triggerMessages,
        keepRecentMessages: options.keepRecentMessages ?? this.#alignment?.keepRecentMessages,
      },
    );
    if (cfg.enabled === false) {
      return { ok: false, message: t(options.locale, 'compactDisabled') };
    }

    const loaded = await repo.loadContext(options.sessionId);
    const messages = loaded.messages;
    if (messages.length < 2) {
      return { ok: false, message: t(options.locale, 'compactShort') };
    }

    const compacted = await this.transformContext(messages, undefined, {
      ...options,
      force: true,
    });

    const saved = estimateAgentMessagesTokens(projectPromptContext(messages)) - estimateAgentMessagesTokens(projectPromptContext(compacted));
    return {
      ok: true,
      message: t(options.locale, 'compacted', { saved: Math.max(0, saved), recent: cfg.keepRecentTokens ?? 20_000 }),
    };
  }

  #getState(sessionId: string): AgentCompactionState {
    const existing = this.#states.get(sessionId);
    if (existing) {
      this.touch(sessionId);
      return existing;
    }
    const state = createAgentCompactionState();
    this.#states.set(sessionId, state);
    // #1250 `compaction-state-unbounded`: a long-running bot sees an open-ended set of sessions; keep at
    // most `maxSessions` states (and their summaries), dropping the least recently used first.
    for (const oldest of this.#states.keys()) {
      if (this.#states.size <= this.maxSessions) break;
      this.#states.delete(oldest);
      this.#previousSummaries.delete(oldest);
    }
    return state;
  }
}
