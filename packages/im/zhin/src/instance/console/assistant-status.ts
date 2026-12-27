import type { AmbientEngagementConfig } from '@zhin.js/ai';
import type { DecisionObservation } from '@zhin.js/agent/runtime';
import { definePluginConsoleRpc, type PluginConsoleRpc, type PluginConsoleRpcJson } from '@zhin.js/kernel';
import type { AmbientDecision, EngagementCompareReport, EngagementJudgeCall } from '@zhin.js/agent/runtime';
import { dayKeyOf, defaultUsageTimeZone } from '@zhin.js/gateway/usage';
import { decisionReplayQueries, type DecisionEventsSource } from './decision-replay.js';
import { CONTROL_WRITE_PERMISSION, controlActions, controlQueries, type ControlAuditSource, type ControlPlaneSource } from './control-plane-rpc.js';
import {
  sessionOpsActions,
  sessionOpsQueries,
  type MemberLifecycleSource,
  type SessionOpsAuditSource,
  type SessionOpsSource,
} from './session-ops-rpc.js';
import {
  announcementActions,
  announcementQueries,
  type AnnouncementDispatcherSource,
  type AnnouncementsSource,
} from './announcements-rpc.js';
import { sessionEventActions, sessionEventQueries, type SessionEventsSource } from './session-events-rpc.js';
import { groupRuleActions, groupRuleQueries, type GroupRulesSource } from './group-rules-rpc.js';

import { aiSpendQueries, type AiSpendSource } from './ai-spend-rpc.js';
import { UsageStatsService, usageStatsQueries, type UsageEndpointSource, type UsageTraceDirSource } from './usage-stats-rpc.js';
import type { ProviderDisplayIndex } from '../inference/provider-display.js';

/**
 * Ordinary-user-safe Console status for the Agent's 群聊插话 (ambient engagement) and 技能助手
 * (structured decisions) pages (#970). Process-owned and in memory only: it keeps a bounded
 * window of outcome metadata and never stores chat text, prompts, judge reasons or secrets.
 *
 * Served as `plugin.root.ambient` and `plugin.root.skills`. Also hosts the read-only decision
 * replay (ADR 0036 slice C) as `plugin.root.decisions` / `decision-turn` / `decisions-export`,
 * reading the Agent's `ai_decision_events` through {@link AssistantStatus.bindDecisionEvents}, and the
 * control plane (ADR 0036 slice D) as `plugin.root.control` (read) / `plugin.root.control-set` (action),
 * bound through {@link AssistantStatus.bindControlPlane}. ADR 0037 slice A adds the per-session ops config
 * (welcome / leave) as `plugin.root.session-ops` / `session-ops-preview` (read) / `session-ops-set` (action),
 * bound through {@link AssistantStatus.bindSessionOps}. ADR 0037 slice B adds announcements (draft → approve → send)
 * as `plugin.root.announcements` / `announcement` (read) and `announcement-*` (actions), bound through
 * {@link AssistantStatus.bindAnnouncements}. ADR 0037 slice D adds session events (schedule reminders) as
 * `plugin.root.session-events` / `session-event` (read) and `session-event-*` (actions), bound through
 * {@link AssistantStatus.bindSessionEvents}. ADR 0039 slice B adds group moderation rules as `plugin.root.group-rules` /
 * `group-rule` (read) and `group-rule-*` (actions), bound through {@link AssistantStatus.bindGroupRules}.
 */

export const AMBIENT_STATUS_PERMISSION = 'ambient:read';
export const SKILLS_STATUS_PERMISSION = 'skills:read';

const RECENT_LIMIT = 20;
const WINDOW_MS = 24 * 60 * 60 * 1000;
const WINDOW_LIMIT = 2000;
/** Days of ambient judge totals kept in memory (today included). */
export const AMBIENT_JUDGE_DAYS = 7;

/** `YYYY-MM-DD` moved by whole calendar days (UTC date arithmetic, so no DST hour can shift it). */
function shiftDayKey(day: string, days: number): string {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, date + days)).toISOString().slice(0, 10);
}

export type AmbientOutcome = 'spoke' | 'watched' | 'stayed_quiet' | 'skipped';
export type AmbientSkipReason = 'cooldown' | 'hourly_cap' | 'judge_interval' | 'no_context' | 'judge_failed';

export interface AmbientRecentItem {
  readonly at: number;
  /** `platform:groupId`, the same form as `ai.trigger.ambient.conversations`. */
  readonly group: string;
  readonly outcome: AmbientOutcome;
  readonly skipReason?: AmbientSkipReason;
  /** Judge confidence rounded to two decimals. */
  readonly confidence?: number;
  /** Which kind of judge decided: the structured decision model or a chat model. */
  readonly judge?: 'decision' | 'chat-model';
}

/**
 * Ambient judge model calls of one day (instance time zone), language and decision models together
 * (#1250). Counted per call, so a shadow comparison counts both of its calls. In memory: a restart
 * starts today's totals again.
 */
export interface AmbientJudgeDay {
  /** `YYYY-MM-DD`. */
  readonly day: string;
  /**
   * Judge calls (one per judgment and judging model), not model requests: a judgment whose request
   * phase switched to a fallback is one call, and its time covers both requests.
   */
  readonly calls: number;
  readonly failed: number;
  /** Calls answered (or last attempted) by a fallback model. */
  readonly fallbacks: number;
  readonly byKind: Readonly<{ language: number; decision: number }>;
  readonly averageMs: number;
  /** Sums of reported tokens; calls whose provider reported none are counted in `unreportedCalls`. */
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly unreportedCalls: number;
}

/**
 * Agreement with the compared model (ADR 0066 D3), after the same threshold: would each side
 * have spoken. Only judgments where both sides answered count as agreed / disagreed.
 */
export interface AmbientCompareCounts {
  readonly agreed: number;
  /** The deciding judge would speak, the compared model would not. */
  readonly primaryOnly: number;
  /** The compared model would speak, the deciding judge would not. */
  readonly comparedOnly: number;
  /** The compared model failed (`compare_failed`). */
  readonly failed: number;
}
export interface AmbientCompareStatus extends AmbientCompareCounts {
  /** The window, ms (24 hours). */
  readonly windowMs: number;
  /** The same counts by the chain member that decided: 0 = the configured judge, n = the n-th fallback. */
  readonly byMember: readonly (AmbientCompareCounts & Readonly<{ member: number; profile?: string }>)[];
  /** Compared models seen in the window (Profile ids). */
  readonly comparedProfiles: readonly string[];
}

interface AmbientCompareEntry {
  readonly at: number;
  readonly primarySpeaks: boolean;
  /** Undefined: the compared model failed. */
  readonly comparedSpeaks?: boolean;
  readonly member: number;
  readonly profile?: string;
  readonly compared?: string;
}

/** One interjection judge member (structural copy of the Agent host's view; the Agent package is optional). */
export interface AmbientJudgeMember {
  readonly profile: string;
  readonly label: string;
  readonly kind?: 'language' | 'decision';
  readonly role: 'primary' | 'fallback' | 'compare';
  readonly skippedUntil?: number;
  readonly skipReason?: string;
}
/** The interjection judge in effect, as the Agent host reports it (ADR 0066 D7). */
export interface AmbientJudgeView {
  readonly chain: readonly AmbientJudgeMember[];
  readonly inheritedFrom?: 'chat';
  readonly compare?: AmbientJudgeMember;
  readonly mode: 'active' | 'shadow';
  readonly minConfidence: number;
}

export interface AmbientStatus {
  readonly enabled: boolean;
  /** `off` when no group is configured; `shadow` judges without replying (`purposes.ambient.mode`, ADR 0066 D4). */
  readonly mode: 'off' | 'shadow' | 'active';
  /** Configured groups: a count, or `all` for `*`. */
  readonly groups: number | 'all';
  /** The judge chain actually used (`service/model`, primary first), or an empty list when unconfigured. */
  readonly judges: readonly string[];
  /** The same chain as data (ADR 0066 D7): kind, role and skip period of each member, then the compared model. */
  readonly judgeChain: readonly AmbientJudgeMember[];
  /** The one threshold of `purposes.ambient` (ADR 0066 D4), when known. */
  readonly minConfidence?: number;
  readonly last24h: Readonly<Record<AmbientOutcome, number>>;
  /**
   * @deprecated ADR 0066 D3: read `compare`. Kept for the deprecation window with the same data
   * (`agreed`, and both kinds of disagreement summed) plus legacy shadow records.
   */
  readonly decisionShadow: Readonly<{ agreed: number; disagreed: number }>;
  /** The compared model of `purposes.ambient.compare` over the last 24 hours (ADR 0066 D3). */
  readonly compare: AmbientCompareStatus;
  /** Newest first, at most 20. */
  readonly recent: readonly AmbientRecentItem[];
  readonly updatedAt: number | null;
  /** Judge calls and tokens per day, oldest first, at most {@link AMBIENT_JUDGE_DAYS} days with calls. */
  readonly judgeDaily: readonly AmbientJudgeDay[];
  /** The time zone `judgeDaily` days are cut in. */
  readonly judgeTimeZone: string;
  /**
   * Today (`YYYY-MM-DD`) by the instance clock in {@link judgeTimeZone}, cut with the same `dayKeyOf` as
   * `judgeDaily` (#1250). The Console derives its 7-day window from this rather than the browser clock:
   * the kept cutoff is `judgeToday` minus {@link AMBIENT_JUDGE_DAYS} − 1 (6) calendar days (also across
   * DST changes; the same cutoff prunes `judgeDaily`), and days in
   * `[cutoff, judgeToday]` missing from `judgeDaily` had no calls. Optional for older instances.
   */
  readonly judgeToday?: string;
}

export type SkillsTask = DecisionObservation['task'];

export interface SkillsTaskSummary {
  readonly task: SkillsTask;
  /** Mode seen on the latest call. */
  readonly mode: DecisionObservation['mode'];
  readonly calls: number;
  readonly selected: number;
  readonly abstained: number;
  readonly shadow: number;
  readonly failed: number;
  readonly averageMs: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly lastModel?: string;
  readonly lastAt: number;
}

export interface SkillsRecentItem {
  readonly at: number;
  readonly task: SkillsTask;
  readonly mode: DecisionObservation['mode'];
  readonly outcome: DecisionObservation['outcome'];
  readonly durationMs: number;
  readonly model?: string;
  /** Machine reason for a failed or abstained call, never free text. */
  readonly reason?: DecisionObservation['reason'];
}

export interface SkillsStatus {
  /** One row per decision task seen in the last 24h, sorted by task name. */
  readonly tasks: readonly SkillsTaskSummary[];
  readonly totals: Readonly<{ calls: number; inputTokens: number; outputTokens: number }>;
  /** Newest first, at most 20. */
  readonly recent: readonly SkillsRecentItem[];
  readonly updatedAt: number | null;
}

type AmbientConfigReader = () => AmbientEngagementConfig | undefined;

export interface AssistantStatusOptions {
  readonly now?: () => number;
  /** IANA zone the ambient judge days are cut in; default the instance zone (`TZ`, else the system zone). */
  readonly timeZone?: string;
}

type MutableJudgeDay = { -readonly [K in keyof AmbientJudgeDay]: AmbientJudgeDay[K] } & { totalMs: number; language: number; decision: number };

export class AssistantStatus {
  readonly #now: () => number;
  readonly #ambient: AmbientRecentItem[] = [];
  readonly #shadow: Array<{ at: number; agreed: boolean }> = [];
  readonly #compare: AmbientCompareEntry[] = [];
  readonly #decisions: Array<SkillsRecentItem & Readonly<{ inputTokens: number; outputTokens: number }>> = [];
  readonly #judgeDays = new Map<string, MutableJudgeDay>();
  readonly #timeZone: string;
  #readAmbientConfig: AmbientConfigReader = () => undefined;
  #readDecisionEvents: DecisionEventsSource = () => undefined;
  #readControlPlane: ControlPlaneSource = () => undefined;
  #readControlAudit: ControlAuditSource = () => undefined;
  #readSessionOps: SessionOpsSource = () => undefined;
  #readMemberLifecycle: MemberLifecycleSource = () => undefined;
  #readSessionOpsAudit: SessionOpsAuditSource = () => undefined;
  #readAnnouncements: AnnouncementsSource = () => undefined;
  #readAnnouncementDispatcher: AnnouncementDispatcherSource = () => undefined;
  #readSessionEvents: SessionEventsSource = () => undefined;
  #readGroupRules: GroupRulesSource = () => undefined;
  #readUsageTraceDir: UsageTraceDirSource = () => undefined;
  #readProviderDisplay: () => Promise<ProviderDisplayIndex | undefined> = async () => undefined;
  #readUsageEndpoints: UsageEndpointSource = () => undefined;
  #readAiSpend: AiSpendSource | undefined;
  #readScheduleJobLabels: () => Promise<ReadonlyMap<string, string> | undefined> = async () => undefined;
  readonly #usageStats = new UsageStatsService({
    dir: () => this.#readUsageTraceDir(),
    now: () => this.#now(),
    providerResolver: async () => {
      const display = await this.#readProviderDisplay();
      return display ? (provider: string) => display.resolveProvider(provider) : undefined;
    },
    profileResolver: async () => {
      const display = await this.#readProviderDisplay();
      return display ? (profileId: string) => {
        const profile = display.profile(profileId);
        return profile ? { ...(profile.profileLabel ? { label: profile.profileLabel } : {}) } : undefined;
      } : undefined;
    },
    accountResolver: () => {
      const endpoints = this.#readUsageEndpoints();
      if (!endpoints) return undefined;
      return (platform: string, endpoint: string) => {
        // Same platform first (an id match beats a name match); across platforms only when the
        // id / name is unique among all accounts, so same-named accounts on two platforms never mix.
        const samePlatform = endpoints.filter(row => row.adapter === platform);
        const found = samePlatform.find(row => row.id === endpoint) ?? samePlatform.find(row => row.name === endpoint);
        if (found) return found.name;
        const anywhere = endpoints.filter(row => row.id === endpoint || row.name === endpoint);
        return anywhere.length === 1 ? anywhere[0]!.name : undefined;
      };
    },
    scheduleJobResolver: async () => {
      const labels = await this.#readScheduleJobLabels();
      return labels ? (jobId: string) => labels.get(jobId) : undefined;
    },
  });

  /** Served as `plugin.root.ambient` / `plugin.root.skills`; read-only, permission-gated. */
  readonly consoleRpc: PluginConsoleRpc;

  constructor(options: AssistantStatusOptions = {}) {
    this.#now = options.now ?? Date.now;
    this.#timeZone = options.timeZone ?? defaultUsageTimeZone();
    this.consoleRpc = this.forOperation();
  }

  /** Request-owned metadata reader; no model runtime is cached by this process status store. */
  forOperation(options: Readonly<{ ambientModels?: (signal: AbortSignal) => Promise<AmbientJudgeView | readonly string[]> }> = {}): PluginConsoleRpc {
    return definePluginConsoleRpc({
      // Control switches, session ops, announcement / group-rule drafts are day-to-day operator work;
      // approving them stays `ops:approve` (manage). `control:write` would otherwise infer `manage`.
      permissions: [{ id: CONTROL_WRITE_PERMISSION, level: 'operate', description: '控制开关、会话运营与公告 / 群规草稿' }],
      queries: {
        ambient: { requiredPermissions: [AMBIENT_STATUS_PERMISSION], handler: async (_input, call) => this.ambient(await options.ambientModels?.(call.signal) ?? []) as unknown as PluginConsoleRpcJson },
        skills: { requiredPermissions: [SKILLS_STATUS_PERMISSION], handler: () => this.skills() as unknown as PluginConsoleRpcJson },
        ...decisionReplayQueries(() => this.#readDecisionEvents(), this.#now),
        ...controlQueries(() => this.#readControlPlane()),
        ...sessionOpsQueries(() => this.#readSessionOps(), () => this.#readMemberLifecycle()),
        ...announcementQueries(() => this.#readAnnouncements()),
        ...sessionEventQueries(() => this.#readSessionEvents()),
        ...groupRuleQueries(() => this.#readGroupRules()),
        // Read-only token usage charts from the turn trace archive (`control:read`).
        ...usageStatsQueries(() => this.#usageStats),
        // Spend per customer from the `ai.budget` ledger (`control:read`).
        ...aiSpendQueries(() => this.#readAiSpend),
      },
      actions: {
        // ADR 0036 slice D: the only writer of the control switches (the model has no tool for them).
        ...controlActions(
          () => this.#readControlPlane(),
          () => this.#readControlAudit(),
        ),
        // ADR 0037 slice A: the only writer of the per-session ops config.
        ...sessionOpsActions(() => this.#readSessionOps(), () => this.#readSessionOpsAudit()),
        // ADR 0037 slice B: announcements are submitted / approved / resent only here (the model can only draft).
        ...announcementActions(() => this.#readAnnouncements(), () => this.#readAnnouncementDispatcher()),
        // ADR 0037 slice D: session events are updated / cancelled only here (the model can only create for its session).
        ...sessionEventActions(() => this.#readSessionEvents()),
        // ADR 0039 slice B: group rules are approved / rejected / disabled here or by the group's owner/admins in the group.
        ...groupRuleActions(() => this.#readGroupRules()),
      },
    });
  }

  /** The current generation's `ai.trigger.ambient`; the latest Agent ingress route wins. */
  bindAmbientConfig(read: AmbientConfigReader): void {
    this.#readAmbientConfig = read;
  }

  /** The current generation's control plane (ADR 0036 slice D); the latest Agent ingress route wins. */
  bindControlPlane(read: ControlPlaneSource, audit: ControlAuditSource = () => undefined): void {
    this.#readControlPlane = read;
    this.#readControlAudit = audit;
  }

  /** The current generation's session ops config and welcome engine (ADR 0037 slice A); the latest route wins. */
  bindSessionOps(read: SessionOpsSource, lifecycle: MemberLifecycleSource, audit: SessionOpsAuditSource = () => undefined): void {
    this.#readSessionOps = read;
    this.#readMemberLifecycle = lifecycle;
    this.#readSessionOpsAudit = audit;
  }

  /** The current generation's announcement store and send path (ADR 0037 slice B); the latest route wins. */
  bindAnnouncements(read: AnnouncementsSource, dispatcher: AnnouncementDispatcherSource): void {
    this.#readAnnouncements = read;
    this.#readAnnouncementDispatcher = dispatcher;
  }

  /** The current generation's session event store (ADR 0037 slice D); the latest route wins. */
  bindSessionEvents(read: SessionEventsSource): void {
    this.#readSessionEvents = read;
  }

  /** The current generation's group rule store (ADR 0039 slice B); the latest route wins. */
  bindGroupRules(read: GroupRulesSource): void {
    this.#readGroupRules = read;
  }

  /** Provider graph lookups for `usage-stats` display names (#1250); binding drops the result cache. */
  bindProviderDisplay(read: () => Promise<ProviderDisplayIndex | undefined>): void {
    this.#usageStats.dispose();
    this.#readProviderDisplay = read;
  }

  /** The process's `ai.budget` ledger; unbound without an Agent host. */
  bindAiSpend(read: AiSpendSource): void {
    this.#readAiSpend = read;
  }

  /** IM accounts (`id` / `name` / `adapter`) for `usage-stats` account labels (#1250 第 58 批); binding drops the result cache. */
  bindUsageEndpoints(read: UsageEndpointSource): void {
    this.#usageStats.dispose();
    this.#readUsageEndpoints = () => {
      try { return read(); } catch { return undefined; }
    };
  }

  /** Schedule job id → label for `usage-stats` session names (#1250 b63); binding drops the result cache. */
  bindUsageScheduleJobs(read: () => Promise<ReadonlyMap<string, string> | undefined>): void {
    this.#usageStats.dispose();
    this.#readScheduleJobLabels = async () => {
      try { return await read(); } catch { return undefined; }
    };
  }

  /** The current generation's trace archive dir for `usage-stats`; binding (or unbinding) drops the result cache. */
  bindUsageTraces(read: UsageTraceDirSource): void {
    this.#usageStats.dispose();
    this.#readUsageTraceDir = read;
  }

  /** The current generation's decision audit log (`ai_decision_events`); the latest Agent ingress route wins. */
  bindDecisionEvents(read: DecisionEventsSource): void {
    this.#readDecisionEvents = read;
  }

  recordAmbient(group: string, decision: AmbientDecision): void {
    // A superseded burst is not a decision; the newer message is judged instead.
    if (decision.kind === 'skipped' && decision.reason === 'superseded') return;
    const at = this.#now();
    const entry: AmbientRecentItem = decision.kind === 'skipped'
      ? { at, group, outcome: 'skipped', skipReason: decision.reason as AmbientSkipReason }
      : {
          at,
          group,
          outcome: decision.kind === 'engage' ? 'spoke' : decision.kind === 'shadow' ? 'watched' : 'stayed_quiet',
          confidence: Math.round(clamp01(decision.judgment.confidence) * 100) / 100,
          judge: (decision.judgment.source ?? decision.judgment.ref)?.kind === 'decision' ? 'decision' : 'chat-model',
        };
    push(this.#ambient, entry);
  }

  /** Shadow mode of `ai.decisions.ambient`: did the decision model agree with the chat-model judge? */
  recordAmbientShadow(decisionEngage: boolean | undefined, judgeEngage: boolean | undefined): void {
    if (decisionEngage === undefined || judgeEngage === undefined) return;
    push(this.#shadow, { at: this.#now(), agreed: decisionEngage === judgeEngage });
  }

  /** One judgment compared with `purposes.ambient.compare` (ADR 0066 D3); metadata only. */
  recordAmbientCompare(report: EngagementCompareReport): void {
    // A judgment whose deciding side failed compares nothing.
    if (report.primarySpeaks === undefined) return;
    push(this.#compare, Object.freeze({ at: this.#now(), primarySpeaks: report.primarySpeaks, ...(report.comparedSpeaks !== undefined ? { comparedSpeaks: report.comparedSpeaks } : {}),
      member: report.member ?? 0, ...(report.primary?.profile ? { profile: report.primary.profile } : {}),
      ...(report.compared?.profile ? { compared: report.compared.profile } : {}) }));
  }

  /** One ambient judge model call (#1250); metadata only, never chat text or error text. */
  recordAmbientJudgeCall(call: EngagementJudgeCall): void {
    const now = this.#now();
    const day = dayKeyOf(now, this.#timeZone);
    this.#pruneJudgeDays(now);
    let entry = this.#judgeDays.get(day);
    if (!entry) {
      entry = { day, calls: 0, failed: 0, fallbacks: 0, byKind: { language: 0, decision: 0 }, averageMs: 0, totalMs: 0, language: 0, decision: 0,
        inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, unreportedCalls: 0 };
      this.#judgeDays.set(day, entry);
      // Also at most AMBIENT_JUDGE_DAYS entries, oldest dropped first (a clock moved back keeps the cap).
      for (const key of [...this.#judgeDays.keys()].sort().slice(0, Math.max(0, this.#judgeDays.size - AMBIENT_JUDGE_DAYS))) this.#judgeDays.delete(key);
    }
    entry.calls += 1;
    if (call.status === 'failed') entry.failed += 1;
    if (call.fallbackFrom) entry.fallbacks += 1;
    if (call.kind === 'decision') entry.decision += 1;
    else entry.language += 1;
    entry.totalMs += finite(call.durationMs);
    if (call.usage) {
      entry.inputTokens += finite(call.usage.inputTokens);
      entry.outputTokens += finite(call.usage.outputTokens);
      entry.cacheReadTokens += finite(call.usage.cacheReadTokens);
      entry.cacheWriteTokens += finite(call.usage.cacheWriteTokens);
    } else {
      entry.unreportedCalls += 1;
    }
  }

  /**
   * The first kept day: today (`judgeToday`) and the 6 calendar days before it, in the status time
   * zone. Counted on the calendar date, not as `now − 6 × 24 h`: across a DST change a local day is 23
   * or 25 hours long, and subtracting hours would land on D−5 or D−7.
   */
  #judgeCutoff(now: number): string {
    return shiftDayKey(dayKeyOf(now, this.#timeZone), -(AMBIENT_JUDGE_DAYS - 1));
  }

  /** Drops days older than the kept window, so a long quiet spell never shows weeks-old totals. */
  #pruneJudgeDays(now: number): void {
    const cutoff = this.#judgeCutoff(now);
    for (const key of [...this.#judgeDays.keys()]) if (key < cutoff) this.#judgeDays.delete(key);
  }

  recordDecision(observation: DecisionObservation): void {
    push(this.#decisions, {
      at: this.#now(),
      task: observation.task,
      mode: observation.mode,
      outcome: observation.outcome,
      durationMs: Math.max(0, Math.round(observation.durationMs)),
      ...(observation.model ? { model: observation.model } : {}),
      ...(observation.reason ? { reason: observation.reason } : {}),
      inputTokens: finite(observation.usage?.inputTokens),
      outputTokens: finite(observation.usage?.outputTokens),
    });
  }

  /** The current `ai.trigger.ambient` section (undefined when the configuration has none). */
  ambientTriggerConfig(): AmbientEngagementConfig | undefined {
    return this.#readAmbientConfig();
  }

  ambient(judge: AmbientJudgeView | readonly string[] = []): AmbientStatus {
    const view = Array.isArray(judge) ? undefined : judge as AmbientJudgeView;
    const judges = view ? view.chain.map(member => member.label) : judge as readonly string[];
    const now = this.#now();
    const since = now - WINDOW_MS;
    const judgeToday = dayKeyOf(now, this.#timeZone);
    const judgeCutoff = shiftDayKey(judgeToday, -(AMBIENT_JUDGE_DAYS - 1));
    const config = this.#readAmbientConfig();
    const conversations = config?.conversations ?? [];
    const enabled = conversations.length > 0;
    const window = this.#ambient.filter((entry) => entry.at >= since);
    const last24h: Record<AmbientOutcome, number> = { spoke: 0, watched: 0, stayed_quiet: 0, skipped: 0 };
    for (const entry of window) last24h[entry.outcome] += 1;
    const shadow = this.#shadow.filter((entry) => entry.at >= since);
    const compared = this.#compare.filter((entry) => entry.at >= since);
    const counts = (rows: readonly AmbientCompareEntry[]): AmbientCompareCounts => Object.freeze({
      agreed: rows.filter(row => row.comparedSpeaks !== undefined && row.comparedSpeaks === row.primarySpeaks).length,
      primaryOnly: rows.filter(row => row.comparedSpeaks === false && row.primarySpeaks).length,
      comparedOnly: rows.filter(row => row.comparedSpeaks === true && !row.primarySpeaks).length,
      failed: rows.filter(row => row.comparedSpeaks === undefined).length,
    });
    const total = counts(compared);
    const members = [...new Set(compared.map(row => row.member))].sort((a, b) => a - b);
    return Object.freeze({
      enabled,
      // ADR 0066 D4: `purposes.ambient.mode`; the retired yml key only without the Agent host's view.
      mode: !enabled ? 'off' : (view ? view.mode : config?.mode) === 'shadow' ? 'shadow' : 'active',
      groups: conversations.includes('*') ? 'all' : conversations.length,
      judges: Object.freeze(judges.map((entry) => entry.trim()).filter(Boolean)),
      judgeChain: Object.freeze(view ? [...view.chain, ...(view.compare ? [view.compare] : [])].map(member => Object.freeze({ ...member })) : []),
      ...(view ? { minConfidence: view.minConfidence } : {}),
      last24h: Object.freeze(last24h),
      decisionShadow: Object.freeze({
        agreed: shadow.filter((entry) => entry.agreed).length + total.agreed,
        disagreed: shadow.filter((entry) => !entry.agreed).length + total.primaryOnly + total.comparedOnly,
      }),
      compare: Object.freeze({
        windowMs: WINDOW_MS,
        ...total,
        byMember: Object.freeze(members.map(member => {
          const rows = compared.filter(row => row.member === member);
          const profile = [...rows].reverse().find(row => row.profile)?.profile;
          return Object.freeze({ member, ...(profile ? { profile } : {}), ...counts(rows) });
        })),
        comparedProfiles: Object.freeze([...new Set(compared.flatMap(row => row.compared ? [row.compared] : []))]),
      }),
      recent: Object.freeze(window.slice(-RECENT_LIMIT).reverse().map((item) => Object.freeze({ ...item }))),
      updatedAt: window.at(-1)?.at ?? null,
      judgeDaily: Object.freeze([...this.#judgeDays.values()].filter(day => day.day >= judgeCutoff).sort((a, b) => a.day.localeCompare(b.day))
        .map(({ totalMs, language, decision, byKind: _byKind, averageMs: _averageMs, ...day }) => Object.freeze({
          ...day,
          byKind: Object.freeze({ language, decision }),
          averageMs: day.calls ? Math.round(totalMs / day.calls) : 0,
        }))),
      judgeTimeZone: this.#timeZone,
      judgeToday,
    });
  }

  skills(): SkillsStatus {
    const since = this.#now() - WINDOW_MS;
    const window = this.#decisions.filter((entry) => entry.at >= since);
    const byTask = new Map<SkillsTask, typeof window>();
    for (const entry of window) byTask.set(entry.task, [...(byTask.get(entry.task) ?? []), entry]);
    const tasks = [...byTask.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([task, rows]) => {
      const last = rows.at(-1)!;
      const count = (outcome: DecisionObservation['outcome']) => rows.filter((row) => row.outcome === outcome).length;
      return Object.freeze({
        task,
        mode: last.mode,
        calls: rows.length,
        selected: count('selected'),
        abstained: count('abstained'),
        shadow: count('shadow'),
        failed: count('failed'),
        averageMs: Math.round(rows.reduce((sum, row) => sum + row.durationMs, 0) / rows.length),
        inputTokens: rows.reduce((sum, row) => sum + row.inputTokens, 0),
        outputTokens: rows.reduce((sum, row) => sum + row.outputTokens, 0),
        ...(lastModel(rows) ? { lastModel: lastModel(rows)! } : {}),
        lastAt: last.at,
      });
    });
    return Object.freeze({
      tasks: Object.freeze(tasks),
      totals: Object.freeze({
        calls: window.length,
        inputTokens: window.reduce((sum, row) => sum + row.inputTokens, 0),
        outputTokens: window.reduce((sum, row) => sum + row.outputTokens, 0),
      }),
      recent: Object.freeze(window.slice(-RECENT_LIMIT).reverse().map(({ inputTokens: _in, outputTokens: _out, ...item }) => Object.freeze(item))),
      updatedAt: window.at(-1)?.at ?? null,
    });
  }
}

function push<T>(list: T[], value: T): void {
  list.push(value);
  if (list.length > WINDOW_LIMIT) list.splice(0, list.length - WINDOW_LIMIT);
}

function lastModel(rows: readonly { readonly model?: string }[]): string | undefined {
  for (let index = rows.length - 1; index >= 0; index -= 1) if (rows[index]!.model) return rows[index]!.model;
  return undefined;
}

function clamp01(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

function finite(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}
