import { formatCompact, getLogger, type Logger } from '@zhin.js/logger';
import { resolveModerationConfig } from './config.js';
import type { WhitelistOverlay } from './bypass.js';
import { mergeMatches, type ExtractedContent } from './extract.js';
import { redactOutboundPayload } from './redact.js';
import { createProviders } from './providers/registry.js';
import { GroupModerator } from './group-moderation.js';
import { GroupReviewQueue } from './group-review-queue.js';
import { generationAdmissionSource } from 'zhin.js/plugin-runtime';
import type { Locale } from 'zhin.js/i18n';
import { moderationMessages } from './messages.js';
import { findGradedMatches } from './providers/local-lexicon.js';
import type { ModerationProvider } from './providers/types.js';
import {
  maxSeverity,
  type Action,
  type Direction,
  type ExtractedImage,
  type MergedResult,
  type ModerationConfig,
  type ProviderResult,
  type ScanContext,
  type ScanInput,
  type Severity,
} from './types.js';

export interface ApplyHooks {
  readonly reply?: (content: string) => Promise<void>;
  readonly recall?: () => Promise<boolean>;
  readonly replacePayload?: (payload: unknown) => void;
  readonly getPayload?: () => unknown;
}

export interface ApplyResult {
  readonly continue: boolean;
  readonly severity: Severity;
  readonly actions: readonly Action[];
  readonly merged: MergedResult;
  readonly redactedPayload?: unknown;
}

export type ModerationReviewStatus = 'pending' | 'flagged' | 'blocked' | 'approved' | 'rejected';

export type ModerationReviewRecord = {
  readonly id: string;
  readonly source: 'group-review' | 'rule-scan';
  readonly status: ModerationReviewStatus;
  readonly message: string;
  readonly sender: string;
  readonly group: string;
  readonly direction: Direction;
  readonly severity: string;
  readonly rule: string;
  readonly actions: readonly Action[];
  readonly timestamp: string;
};

export type ModerationWhitelistItem = {
  readonly id: string;
  readonly targetType: 'user' | 'conversation';
  readonly source: 'config' | 'runtime';
};

export type ModerationViolationStats = {
  readonly scanned: number;
  readonly passed: number;
  readonly flagged: number;
  readonly blocked: number;
  readonly approved: number;
  readonly rejected: number;
};

export type ModerationRuntimeRuleWord = {
  readonly word: string;
  readonly severity: Exclude<Severity, 'pass'>;
};

export class ModerationEngine {
  readonly groupModerator = new GroupModerator();
  readonly groupReviewQueue = new GroupReviewQueue(this.groupModerator);
  get [generationAdmissionSource]() { return this.groupReviewQueue[generationAdmissionSource]; }
  readonly #logger: Logger;
  readonly #cwd: string;
  readonly #fetch?: typeof fetch;
  #providers: readonly ModerationProvider[] = Object.freeze([]);
  #config: ModerationConfig = resolveModerationConfig({});
  readonly #addedWhitelistUsers = new Set<string>();
  readonly #addedWhitelistConversations = new Set<string>();
  readonly #removedWhitelistUsers = new Set<string>();
  readonly #removedWhitelistConversations = new Set<string>();
  readonly #runtimeRuleWords = new Map<string, Exclude<Severity, 'pass'>>();
  readonly #runtimeActionOverrides: Partial<Record<Severity, readonly Action[]>> = {};
  readonly #stats = { scanned: 0, passed: 0, flagged: 0, blocked: 0, approved: 0, rejected: 0 };
  readonly #flaggedItems: ModerationReviewRecord[] = [];
  #reviewSeq = 0;

  constructor(options: {
    readonly logger?: Logger;
    readonly cwd?: string;
    readonly fetch?: typeof fetch;
  } = {}) {
    this.#logger = options.logger ?? getLogger('content-moderation');
    this.#cwd = options.cwd ?? process.cwd();
    this.#fetch = options.fetch;
  }

  get config(): ModerationConfig {
    return this.#config;
  }

  get providers(): readonly ModerationProvider[] {
    return this.#providers;
  }

  get sensitivity(): string {
    const local = this.#config.sources.find((source) => source.type === 'local');
    if (local && local.type === 'local') return local.defaultSeverity;
    return this.#config.onError === 'closed' ? 'strict' : 'medium';
  }

  get pendingReviewsCount(): number {
    return this.groupReviewQueue.pendingCount;
  }

  get whitelistCount(): number {
    const details = this.getWhitelistDetails();
    return details.userIds.length + details.conversationIds.length;
  }

  getWhitelistOverlay(): WhitelistOverlay {
    return {
      addedUserIds: this.#addedWhitelistUsers,
      addedConversationIds: this.#addedWhitelistConversations,
      removedUserIds: this.#removedWhitelistUsers,
      removedConversationIds: this.#removedWhitelistConversations,
    };
  }

  getWhitelistDetails(): {
    readonly userIds: readonly ModerationWhitelistItem[];
    readonly conversationIds: readonly ModerationWhitelistItem[];
  } {
    const userMap = new Map<string, ModerationWhitelistItem>();
    for (const id of this.#config.inbound.whitelist.userIds) {
      if (!this.#removedWhitelistUsers.has(id)) {
        userMap.set(id, { id, targetType: 'user', source: 'config' });
      }
    }
    for (const id of this.#addedWhitelistUsers) {
      if (!userMap.has(id)) {
        userMap.set(id, { id, targetType: 'user', source: 'runtime' });
      }
    }

    const convMap = new Map<string, ModerationWhitelistItem>();
    for (const id of this.#config.inbound.whitelist.conversationIds) {
      if (!this.#removedWhitelistConversations.has(id)) {
        convMap.set(id, { id, targetType: 'conversation', source: 'config' });
      }
    }
    for (const id of this.#addedWhitelistConversations) {
      if (!convMap.has(id)) {
        convMap.set(id, { id, targetType: 'conversation', source: 'runtime' });
      }
    }

    return {
      userIds: [...userMap.values()],
      conversationIds: [...convMap.values()],
    };
  }

  addWhitelist(targetType: 'user' | 'conversation', rawId: string): boolean {
    const id = rawId.trim();
    if (!id) return false;
    if (targetType === 'user') {
      const existedInConfig = this.#config.inbound.whitelist.userIds.includes(id)
        && !this.#removedWhitelistUsers.has(id);
      const alreadyRuntime = this.#addedWhitelistUsers.has(id);
      this.#removedWhitelistUsers.delete(id);
      if (!this.#config.inbound.whitelist.userIds.includes(id)) {
        this.#addedWhitelistUsers.add(id);
      }
      return !(existedInConfig || alreadyRuntime);
    }
    const existedInConfig = this.#config.inbound.whitelist.conversationIds.includes(id)
      && !this.#removedWhitelistConversations.has(id);
    const alreadyRuntime = this.#addedWhitelistConversations.has(id);
    this.#removedWhitelistConversations.delete(id);
    if (!this.#config.inbound.whitelist.conversationIds.includes(id)) {
      this.#addedWhitelistConversations.add(id);
    }
    return !(existedInConfig || alreadyRuntime);
  }

  removeWhitelist(targetType: 'user' | 'conversation', rawId: string): boolean {
    const id = rawId.trim();
    if (!id) return false;
    if (targetType === 'user') {
      const wasAdded = this.#addedWhitelistUsers.delete(id);
      const inConfig = this.#config.inbound.whitelist.userIds.includes(id)
        && !this.#removedWhitelistUsers.has(id);
      if (inConfig) this.#removedWhitelistUsers.add(id);
      return wasAdded || inConfig;
    }
    const wasAdded = this.#addedWhitelistConversations.delete(id);
    const inConfig = this.#config.inbound.whitelist.conversationIds.includes(id)
      && !this.#removedWhitelistConversations.has(id);
    if (inConfig) this.#removedWhitelistConversations.add(id);
    return wasAdded || inConfig;
  }

  getStats(): ModerationViolationStats {
    return { ...this.#stats };
  }

  listReviewQueue(): readonly ModerationReviewRecord[] {
    const livePending: ModerationReviewRecord[] = this.groupReviewQueue.listPending().map((item) => ({
      id: item.id,
      source: 'group-review',
      status: 'pending',
      message: item.text,
      sender: item.sender,
      group: item.group,
      direction: 'inbound',
      severity: 'medium',
      rule: 'group-review',
      actions: Object.freeze(['recall']),
      timestamp: item.sentAt > 0 ? new Date(item.sentAt).toISOString() : new Date().toISOString(),
    }));
    return [...livePending, ...this.#flaggedItems];
  }

  async resolveReviewItem(
    id: string,
    decision: 'approve' | 'reject',
    options?: { readonly addToWhitelist?: boolean },
  ): Promise<{ readonly found: boolean; readonly source?: 'group-review' | 'rule-scan'; readonly id?: string }> {
    const pendingOutcome = await this.groupReviewQueue.resolveManual(id, decision);
    if (pendingOutcome.found && pendingOutcome.item) {
      if (decision === 'approve') {
        this.#stats.approved += 1;
        if (options?.addToWhitelist && pendingOutcome.item.sender) {
          this.addWhitelist('user', pendingOutcome.item.sender);
        }
      } else {
        this.#stats.rejected += 1;
      }
      this.#pushFlaggedItem({
        id: pendingOutcome.item.id,
        source: 'group-review',
        status: decision === 'approve' ? 'approved' : 'rejected',
        message: pendingOutcome.item.text,
        sender: pendingOutcome.item.sender,
        group: pendingOutcome.item.group,
        direction: 'inbound',
        severity: 'medium',
        rule: 'group-review',
        actions: decision === 'reject' ? ['recall'] : ['allow'],
        timestamp: pendingOutcome.item.sentAt > 0
          ? new Date(pendingOutcome.item.sentAt).toISOString()
          : new Date().toISOString(),
      });
      return { found: true, source: 'group-review', id };
    }

    const index = this.#flaggedItems.findIndex((item) => item.id === id);
    if (index >= 0) {
      const existing = this.#flaggedItems[index]!;
      const nextStatus: ModerationReviewStatus = decision === 'approve' ? 'approved' : 'rejected';
      if (existing.status !== nextStatus) {
        if (decision === 'approve') this.#stats.approved += 1;
        else this.#stats.rejected += 1;
      }
      this.#flaggedItems[index] = {
        ...existing,
        status: nextStatus,
      };
      if (decision === 'approve' && options?.addToWhitelist && existing.sender) {
        this.addWhitelist('user', existing.sender);
      }
      return { found: true, source: existing.source, id };
    }

    return { found: false };
  }

  #pushFlaggedItem(item: ModerationReviewRecord): void {
    this.#flaggedItems.unshift(item);
    if (this.#flaggedItems.length > 100) {
      this.#flaggedItems.length = 100;
    }
  }

  listRuntimeRuleWords(): readonly ModerationRuntimeRuleWord[] {
    return [...this.#runtimeRuleWords.entries()].map(([word, severity]) => ({ word, severity }));
  }

  addRuntimeRuleWord(rawWord: string, severity: Exclude<Severity, 'pass'> = 'high'): boolean {
    const word = rawWord.trim();
    if (!word) return false;
    const prev = this.#runtimeRuleWords.get(word);
    this.#runtimeRuleWords.set(word, severity);
    return prev !== severity;
  }

  removeRuntimeRuleWord(rawWord: string): boolean {
    const word = rawWord.trim();
    if (!word) return false;
    return this.#runtimeRuleWords.delete(word);
  }

  updateSeverityActions(severity: Severity, actions: readonly Action[]): void {
    if (actions.length === 0) return;
    this.#runtimeActionOverrides[severity] = Object.freeze([...actions]);
  }

  effectiveActions(): Readonly<Record<Severity, readonly Action[]>> {
    return Object.freeze({
      ...this.#config.actions,
      ...this.#runtimeActionOverrides,
    });
  }

  async moderate(input: {
    readonly text: string;
    readonly direction?: Direction;
    readonly images?: readonly ExtractedImage[];
    readonly context?: Partial<ScanContext>;
  }): Promise<MergedResult & { readonly passed: boolean; readonly actions: readonly Action[] }> {
    const direction = input.direction ?? 'inbound';
    const merged = await this.scan({
      text: input.text,
      images: input.images ?? [],
      direction,
      context: {
        adapter: input.context?.adapter ?? 'console',
        endpoint: input.context?.endpoint ?? 'dry-run',
        conversationKind: input.context?.conversationKind ?? 'private',
        conversationId: input.context?.conversationId ?? 'dry-run',
        ...(input.context?.sender !== undefined ? { sender: input.context.sender } : {}),
      },
    });
    const actions = this.effectiveActions()[merged.severity] ?? [];
    return Object.freeze({
      ...merged,
      passed: merged.severity === 'pass',
      actions: Object.freeze([...actions]),
    });
  }

  configure(raw: unknown): void {
    this.#config = resolveModerationConfig(raw);
    this.#providers = createProviders(this.#config, {
      cwd: this.#cwd,
      fetch: this.#fetch,
    });
  }

  /** Test helper: inject providers without going through config sources. */
  setProvidersForTest(providers: readonly ModerationProvider[]): void {
    this.#providers = Object.freeze([...providers]);
  }

  async scan(input: ScanInput): Promise<MergedResult> {
    if (this.#providers.length === 0 && this.#runtimeRuleWords.size === 0) {
      return Object.freeze({
        severity: 'pass',
        matches: Object.freeze([]),
        flaggedImageIndexes: Object.freeze([]),
        sources: Object.freeze([]),
      });
    }

    const results = await Promise.all(
      this.#providers.map(async (provider) => {
        try {
          return await provider.scan(input);
        } catch (error) {
          return Object.freeze({
            sourceId: provider.id,
            severity: 'pass' as const,
            error: true,
            reason: error instanceof Error ? error.message : String(error),
          }) satisfies ProviderResult;
        }
      }),
    );

    if (this.#runtimeRuleWords.size > 0 && input.text) {
      const entries = [...this.#runtimeRuleWords.entries()].map(([word, severity]) => ({ word, severity }));
      const matches = findGradedMatches(input.text, entries);
      if (matches.length > 0) {
        let hitSeverity: Exclude<Severity, 'pass'> = matches[0]!.severity;
        for (const match of matches) {
          hitSeverity = maxSeverity(hitSeverity, match.severity) as Exclude<Severity, 'pass'>;
        }
        results.push(Object.freeze({
          sourceId: 'console-rules',
          severity: hitSeverity,
          matches: Object.freeze(matches.map(({ start, end }) => ({ start, end }))),
          reason: `runtime rule hit (${matches.length}, max=${hitSeverity})`,
        }));
      }
    }

    return mergeResults(results);
  }

  async apply(options: {
    readonly direction: Direction;
    readonly locale?: Locale;
    readonly extracted: ExtractedContent;
    readonly scanInput: ScanInput;
    readonly hooks: ApplyHooks;
    /** A contextual review already owns recall for this message, including a choice to keep it. */
    readonly recallManaged?: boolean | Promise<boolean>;
  }): Promise<ApplyResult> {
    const merged = await this.scan(options.scanInput);
    const configured = this.effectiveActions()[merged.severity];
    // Ordinary pass/drop paths do not wait for the model. A legacy recall must respect its decision.
    const recallManaged = configured.includes('recall') ? await options.recallManaged : false;
    const actions = configured.filter(action => !(recallManaged && action === 'recall'));
    const actionSet = new Set<Action>(actions);

    if (merged.severity !== 'pass' || actionSet.has('log')) {
      this.#logger.info(formatCompact({
        op: 'moderation',
        direction: options.direction,
        severity: merged.severity,
        actions: actions.join(','),
        sources: merged.sources.map((s) => `${s.sourceId}:${s.severity}${s.error ? '!' : ''}`).join('|'),
        conversation: options.scanInput.context.conversationId,
        sender: options.scanInput.context.sender,
        reason: merged.reason,
      }));
    }

    if (actionSet.has('log') && merged.severity === 'pass') {
      // already logged above when log is present
    }

    let redactedPayload: unknown | undefined;

    if (actionSet.has('redact')) {
      if (options.direction === 'outbound') {
        const payload = options.hooks.getPayload?.();
        redactedPayload = redactOutboundPayload(payload, options.extracted, {
          maskChar: this.#config.maskChar,
          matches: merged.matches,
          flaggedImageIndexes: merged.flaggedImageIndexes,
        });
        options.hooks.replacePayload?.(redactedPayload);
      }
      // inbound redact：Message 只读，无法改写原文；仍 next() 放行
    }

    if (actionSet.has('reply') && options.direction === 'inbound') {
      try {
        await options.hooks.reply?.(this.#config.replyTemplate ?? moderationMessages(options.locale, 'blocked'));
      } catch (error) {
        this.#logger.warn(formatCompact({
          op: 'moderation_reply_failed',
          error: error instanceof Error ? error.message : String(error),
        }));
      }
    } else if (actionSet.has('reply') && options.direction === 'outbound') {
      this.#logger.debug(formatCompact({
        op: 'moderation_reply_skipped',
        direction: 'outbound',
      }));
    }

    if (actionSet.has('recall') && options.direction === 'inbound') {
      try {
        const ok = await options.hooks.recall?.();
        if (!ok) {
          this.#logger.warn(formatCompact({
            op: 'moderation_recall_degraded',
            reason: 'unsupported_or_missing_id',
          }));
        }
      } catch (error) {
        this.#logger.warn(formatCompact({
          op: 'moderation_recall_degraded',
          error: error instanceof Error ? error.message : String(error),
        }));
      }
    }

    const stop = shouldStop(options.direction, actionSet);
    this.#stats.scanned += 1;
    if (merged.severity === 'pass') {
      this.#stats.passed += 1;
    } else {
      if (stop) this.#stats.blocked += 1;
      else this.#stats.flagged += 1;
      const ruleSummary = merged.reason
        || merged.sources.filter((s) => s.severity !== 'pass').map((s) => `${s.sourceId}:${s.severity}`).join(', ')
        || merged.severity;
      this.#pushFlaggedItem({
        id: `mod-${++this.#reviewSeq}`,
        source: 'rule-scan',
        status: stop ? 'blocked' : 'flagged',
        message: options.extracted.text.slice(0, 500),
        sender: options.scanInput.context.sender ?? '',
        group: options.scanInput.context.conversationId,
        direction: options.direction,
        severity: merged.severity,
        rule: ruleSummary,
        actions: Object.freeze([...actions]),
        timestamp: new Date().toISOString(),
      });
    }

    return Object.freeze({
      continue: !stop,
      severity: merged.severity,
      actions: Object.freeze(actions),
      merged,
      ...(redactedPayload !== undefined ? { redactedPayload } : {}),
    });
  }
}

export function mergeResults(results: readonly ProviderResult[]): MergedResult {
  let severity: Severity = 'pass';
  const matches = mergeMatches(...results.map((r) => r.matches));
  const flagged = new Set<number>();
  const reasons: string[] = [];

  for (const result of results) {
    severity = maxSeverity(severity, result.severity);
    for (const idx of result.flaggedImageIndexes ?? []) flagged.add(idx);
    if (result.reason) reasons.push(`${result.sourceId}: ${result.reason}`);
  }

  return Object.freeze({
    severity,
    matches,
    flaggedImageIndexes: Object.freeze([...flagged].sort((a, b) => a - b)),
    sources: Object.freeze([...results]),
    ...(reasons.length ? { reason: reasons.join('; ') } : {}),
  });
}

function shouldStop(direction: Direction, actions: ReadonlySet<Action>): boolean {
  if (actions.has('drop')) return true;
  // 入站 recall：尽量撤回后不再进入后续处理（无 allow 时中断）
  if (direction === 'inbound' && actions.has('recall') && !actions.has('allow')) {
    return true;
  }
  return false;
}
