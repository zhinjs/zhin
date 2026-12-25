import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { InferenceOperationScope } from '@zhin.js/ai/provider';
import { readOperationSession, type AITriggerConfig, type VenueProjector, type VenueRegistry } from '@zhin.js/core';
import { isNonHumanOrigin, literalText, reportInboundOutcome } from '@zhin.js/core/runtime';
import type {
  GroupRuleDefaultOutcome,
  GroupRuleViolationOutcome,
  GroupRuleViolationReport,
  GroupRuleViolationTrigger,
  ImRuntime,
  IngressRoute,
  Message,
  RuntimeSceneEventSignal,
  SendContent,
} from '@zhin.js/core/runtime';
import { conversationRefKey, type ConversationRef } from '@zhin.js/im';
import { formatCompact, getLogger } from '@zhin.js/logger';
import { createTranslator, type Locale, type PluginId, type SnapshotLease } from '@zhin.js/kernel';
import { HostMailbox } from '../../collaboration/host-mailbox.js';
import { chatFailureLine, splitOutputMessages, type AgentOutputElement, type DeliveryOutcome } from '../../index.js';
import type { ApprovalPort } from '../../session/approval-port.js';
import { isCancelIntent, normalizeMailboxConfig, type TurnAdmission } from '../../turn/index.js';
import { TriggerTimeoutError } from '../../turn/trigger-cancelled-error.js';
import type { AgentRuntime } from '../agent-runtime.js';
import type { CapabilityIngress } from '../capability-ingress.js';
import type { AgentCapabilities } from '../index.js';
import type { TurnIntentResolver } from '../turn-intent-resolver.js';
import { AmbientEngagement } from './ambient-engagement.js';
import { AnnouncementDispatcher } from './announcement-dispatch.js';
import { ColdFieldMonitor } from './cold-field.js';
import { isClearCommand, type InboundAudioUrlTranscriber } from './content.js';
import { answerClearCommand, ClearConfirmCooldown, clearSessionContext, matchClearCommand, sendFixedReply } from './clear-command.js';
import { inboundVoiceSegmentsFromPlatform } from './request-capabilities.js';
import { createDecisionAudit, decisionScopeOf, NO_DECISION_AUDIT } from './decision-audit.js';
import { GroupFloodDetector } from './group-flood-detector.js';
import { GroupRuleDefaults, GroupRuleEnforcer, GroupRuleImChannel } from './group-rule-enforcer.js';
import type { AgentCommandPresentation } from '../../init/command-presentation.js';
import { auditAmbientDecision } from './ingress-ambient-stage.js';
import { auditStaleReply, reactionOf } from './ingress-delivery-helpers.js';
import { tryHandleIngressCommands } from './ingress-management-stage.js';
import { runManagementOperation } from './ingress-management-operation.js';
import { DispatchLeaseRejectedError, type RuntimeManagementDispatch, type RuntimeManagementOperation } from '../../init/runtime-management-commands.js';
import { turnFailureOutcome, turnSuccessOutcome } from './ingress-outcomes.js';
import {
  createAnnouncementDispatcher,
  createGroupRuleChannel,
  createGroupRuleEnforcer,
  createMemberLifecycle,
  createSceneEventIngress,
  createSessionEventDispatcher,
  executeGroupRule,
  observeFloodMessage,
} from './ingress-moderation-stage.js';
import {
  admitIngressMailTurn,
  createIngressReplyPort,
  finalizeIngressTurnSuccess,
  handleIngressTurnFailure,
  type CreateIngressReplyPortInput,
  type IngressOutboundHooks,
} from './ingress-outbound.js';
import {
  mergedMemberAccess,
  mergedTurnSenders,
  selectDecisionAgentRoute,
} from './ingress-turn-execution-stage.js';
import {
  executeAdmittedMailTurn,
  type ExecuteAdmittedMailTurnInput,
  type IngressTurnExecutionHooks,
} from './ingress-turn-runner.js';
import {
  buildAdmittedVenueDescriptor,
  collectIngressSceneEventLines,
  evaluateIngressGatesAndTrigger,
  resolveIngressVenueContext,
  resolvePreRoutedEntryActorName,
  tryStopActiveMailTurn,
  type IngressGateEvaluation,
  type IngressVenueRoutingContext,
} from './ingress-venue-helpers.js';
import { MemberLifecycle } from './member-lifecycle.js';
import {
  observeAgentTurnTrace,
  type AgentAssistantStatusPort,
  type AgentIngressFoundationPort,
  type ImApprovalChannelPort,
} from './ports.js';
import { ReactionPacer } from './reaction-pacer.js';
import {
  adapterLiveEndpointId,
  approvalMessages,
  capabilityLocalName,
  createRuntimeTurnAccess,
  isPlainTextRuntimeMessage,
  resolveMasterShellApprovalMode,
  resolveOwnerForRuntimeMessage,
  resolveRuntimeSenderRoles,
  resolveSandboxTurnPolicy,
  resolveSnapshotTurnIntentResolver,
  runtimeSceneTaskSessionKey,
  type ResolvedSandboxTurnPolicy,
  type SandboxTurnPolicyInput,
} from './request.js';
import { SceneEventIngress } from './scene-event-ingress.js';
import { SceneFactRefresher } from './scene-fact-refresher.js';
import { SessionEventDispatcher } from './session-event-dispatch.js';
import localeZhCN from '../../locales/zh-CN.json' with { type: 'json' };
import localeEn from '../../locales/en.json' with { type: 'json' };

const logger = getLogger('agent');

export const ingressMessages = createTranslator({ "zh-CN": localeZhCN["plugin-runtime"].ingress["unified-mailbox-spine"], en: localeEn["plugin-runtime"].ingress["unified-mailbox-spine"] });

const DEFAULT_TRIGGER_TIMEOUT_MS = 60_000;
const DEFAULT_AI_TRIGGER_PREFIXES = ['#', 'AI:', 'ai:'];
const DEFAULT_AI_TRIGGER_IGNORE_PREFIXES = ['/', '!', '！'];

export function resolveTriggerTimeoutMs(trigger?: AITriggerConfig): number {
  const raw = trigger?.timeout;
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0
    ? raw
    : DEFAULT_TRIGGER_TIMEOUT_MS;
}

/**
 * Chat reply for a failed turn: the configured `errorTemplate` when there is one (operator text, its
 * first `{error}` replaced by the error message), otherwise {@link chatFailureLine}: a line a member
 * would say, with the cause appended only for the owner. #1250 第 81 批: there is no built-in
 * template of its own; the chat failure line is the one default.
 */
export function renderChatTurnError(trigger: AITriggerConfig | undefined, error: unknown, master: boolean, locale?: Locale): string {
  const detail = error instanceof Error ? error.message : String(error);
  const template = trigger?.errorTemplate;
  // A callback, so `$&` / `$'` in the error message stay literal text.
  if (template?.trim()) return template.replace('{error}', () => detail);
  return chatFailureLine(error instanceof TriggerTimeoutError ? 'turn_timeout' : 'turn_error', { master, detail, locale });
}

// One class for both entry points (#1250 第 56 批): `@zhin.js/agent/runtime` re-exports the turn one.
export { TriggerTimeoutError };

/** Runs one ingress-owned turn with cancellation propagated through the entire turn. */
export function withTriggerTimeout<T>(
  run: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new TriggerTimeoutError(timeoutMs)), timeoutMs);
  return run(controller.signal).finally(() => clearTimeout(timer));
}

export function routeSpecialistAgent(
  userText: string,
  capabilities: Pick<AgentCapabilities, 'agents'>,
  preferredAgentDefinitionId?: string,
  defaultAgentDefinitionId?: string,
  platform?: string,
): { readonly userText: string; readonly agent?: AgentCapabilities['agents'][number] } {
  if (preferredAgentDefinitionId) {
    if (preferredAgentDefinitionId === defaultAgentDefinitionId) return { userText };
    const preferred = capabilities.agents.find((item) =>
      item.name === preferredAgentDefinitionId
      || item.qualifiedName === preferredAgentDefinitionId);
    if (!preferred) {
      throw new Error(`Preferred specialist Agent is unavailable: ${preferredAgentDefinitionId}`);
    }
    return { userText, agent: preferred };
  }
  const match = userText.match(/^@([^\s:：]+)[:：]?\s*/u);
  if (match) {
    const name = match[1]!.toLowerCase();
    const agent = capabilities.agents.find((item) => item.name.toLowerCase() === name);
    if (agent) return { userText: userText.slice(match[0].length).trim() || userText, agent };
  }
  if (!platform) return { userText };
  const platformAgents = capabilities.agents.filter(
    (agent) => agent.platforms?.includes(platform),
  );
  if (platformAgents.length > 1) {
    throw new Error(
      `Multiple specialist Agents target platform ${platform}: ${platformAgents.map((agent) => agent.qualifiedName).join(', ')}`,
    );
  }
  return platformAgents[0] ? { userText, agent: platformAgents[0] } : { userText };
}

/**
 * The prefixes that mark a message as a command (#1250 第 82 批: one judgement for every AI entry):
 * the dispatcher's real `commandPrefix` for this message's adapter / endpoint — left out when it is
 * `''`, which would make every message a command — plus `ai.trigger.ignorePrefixes` (default `/`, `!`, `！`).
 * A message reaches the Agent only after no command claimed it, so this only decides what an unclaimed
 * command-looking message is: never an AI turn and never part of a merge window.
 */
function commandLikePrefixes(trigger: AITriggerConfig | undefined, commandPrefix: string | undefined): readonly string[] {
  const ignorePrefixes = trigger?.ignorePrefixes?.length
    ? trigger.ignorePrefixes
    : DEFAULT_AI_TRIGGER_IGNORE_PREFIXES;
  const prefixes = commandPrefix ? [commandPrefix, ...ignorePrefixes] : ignorePrefixes;
  return prefixes.filter((prefix) => prefix.length > 0);
}

/** Messages starting with a command prefix ({@link commandLikePrefixes}) are never AI turns, addressed or not. */
export function hasIgnoredTriggerPrefix(text: string, trigger: AITriggerConfig | undefined, commandPrefix: string | undefined): boolean {
  return commandLikePrefixes(trigger, commandPrefix).some((prefix) => text.startsWith(prefix));
}

/**
 * ADR 0038 §1: may this addressed message join a group merge window? Only
 * plain-text group / channel messages from non-master senders that are not a
 * trigger-prefix message, a command ({@link hasIgnoredTriggerPrefix}) or a stop word.
 * Everything else keeps its own turn.
 */
export function isMergeableGroupTurn(input: Readonly<{
  message: Message;
  trigger: AITriggerConfig | undefined;
  plainText: boolean;
  isMaster: boolean;
  /** Addressed content after trigger stripping. */
  content: string;
}>): boolean {
  const kind = input.message.conversation.kind;
  if (kind !== 'group' && kind !== 'channel') return false;
  if (!input.plainText || input.isMaster) return false;
  if (isCancelIntent(input.content, input.message.commandPrefix)) return false;
  const text = input.message.content.trim();
  const prefixes = input.trigger?.prefixes?.length ? input.trigger.prefixes : DEFAULT_AI_TRIGGER_PREFIXES;
  if (prefixes.some((prefix) => prefix && text.startsWith(prefix))) return false;
  // The raw message and the addressed content (`@bot /status`) both go through the one command judgement.
  const content = input.content.trim();
  if (hasIgnoredTriggerPrefix(text, input.trigger, input.message.commandPrefix)) return false;
  if (hasIgnoredTriggerPrefix(content, input.trigger, input.message.commandPrefix)) return false;
  // `/` is the slash-command mark users carry over from every chat platform, whatever this adapter's
  // prefix and `ignorePrefixes` say. Such a message keeps its own turn instead of being folded into
  // the neighbours' merged text, so `ignorePrefixes: ['~']` never merges `@bot /status`.
  return !text.startsWith(MERGE_WINDOW_COMMAND_MARK) && !content.startsWith(MERGE_WINDOW_COMMAND_MARK);
}

/** Always command-like for the merge window only (not for AI triggering): see {@link isMergeableGroupTurn}. */
const MERGE_WINDOW_COMMAND_MARK = '/';

export function matchAiTrigger(
  message: Message,
  trigger: AITriggerConfig | undefined,
): { content: string } | null {
  if (trigger?.enabled === false) return null;
  const text = message.content.trim();
  if (!text) return null;

  if (hasIgnoredTriggerPrefix(text, trigger, message.commandPrefix)) return null;

  const isPrivate = message.conversation.kind === 'private';
  const prefixes = trigger?.prefixes?.length ? trigger.prefixes : DEFAULT_AI_TRIGGER_PREFIXES;
  for (const prefix of prefixes) {
    if (!prefix) continue;
    if (text.startsWith(prefix)) {
      const content = text.slice(prefix.length).trim();
      return content ? { content } : null;
    }
  }

  if (trigger?.respondToAt !== false
    && !isPrivate
    && (message.mentioned === true || message.metadata?.mentioned === true)) {
    return { content: stripMentionMarkup(text) };
  }
  if (trigger?.respondToPrivate !== false && isPrivate) return { content: text };

  const keywords = trigger?.keywords ?? [];
  if (isPrivate && keywords.length > 0) {
    const lowerText = text.toLowerCase();
    for (const keyword of keywords) {
      if (keyword && lowerText.includes(keyword.toLowerCase())) return { content: text };
    }
  }
  return null;
}

export function resolveRuntimeAgentTrigger(
  message: Message,
  trigger: AITriggerConfig | undefined,
  forceTriggered = false,
): { content: string } | null {
  if (!forceTriggered) return matchAiTrigger(message, trigger);
  if (trigger?.enabled === false) return null;
  const text = message.content.trim();
  if (!text) return null;
  return { content: stripMentionMarkup(text) || text };
}

function stripMentionMarkup(text: string): string {
  return text
    .replace(/\[CQ:(?:at|mention),[^\[\]]*\]/giu, '')
    .replace(/<@!?[^<>\s]+>/gu, '')
    .replace(/\[(?:at|mention):[^\[\]]*\]/giu, '')
    .trim();
}

/** A short, human-feeling pause before each follow-up message, longer for longer text. */
export function followUpPauseMs(text: string): number {
  return Math.min(1_500, 400 + text.length * 30);
}

/**
 * Sends the Agent output as the chat messages the model split it into, in order.
 * The first sent message is the reply's receipt; a failure after a delivered
 * message is reported as non-retryable so earlier messages are never resent.
 */
export async function sendOutputMessages(
  output: readonly AgentOutputElement[],
  port: Readonly<{
    send(message: readonly AgentOutputElement[]): Promise<DeliveryOutcome>;
    render(message: readonly AgentOutputElement[]): string;
    pause?(ms: number): Promise<void>;
  }>,
): Promise<DeliveryOutcome> {
  const pause = port.pause ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms)));
  let first: DeliveryOutcome | undefined;
  const messages: NonNullable<Extract<DeliveryOutcome, { status: 'sent' }>['messages']>[number][] = [];
  const messageContexts: NonNullable<Extract<DeliveryOutcome, { status: 'sent' }>['messageContexts']>[number][] = [];
  for (const message of splitOutputMessages(output)) {
    if (first?.status === 'sent') await pause(followUpPauseMs(port.render(message)));
    let outcome: DeliveryOutcome;
    try {
      outcome = await port.send(message);
    } catch (error) {
      if (first?.status !== 'sent') throw error;
      return { status: 'failed', code: 'partial_delivery', retryable: false, deliveryPartial: true, deliveryUnknown: true, ...(messages.length ? { messages } : {}) };
    }
    if ('messages' in outcome) messages.push(...outcome.messages ?? []);
    if (outcome.status === 'suppressed') continue;
    if (outcome.status !== 'sent' && first?.status === 'sent') {
      return { status: 'failed', code: 'partial_delivery', retryable: false, deliveryPartial: true,
        ...(outcome.status === 'failed' && outcome.deliveryUnknown ? { deliveryUnknown: true as const } : {}),
        ...(messages.length ? { messages } : {}) };
    }
    if (outcome.status !== 'sent') return outcome;
    first ??= outcome;
    messageContexts.push(...outcome.messageContexts ?? []);
  }
  return first?.status === 'sent' && (messageContexts.length || messages.length)
    ? { ...first, ...(messages.length ? { messages } : {}), ...(messageContexts.length ? { messageContexts } : {}) }
    : first ?? { status: 'suppressed' };
}

export {
  admitIngressMailTurn,
  approvalMessages,
  auditAmbientDecision,
  auditStaleReply,
  buildAdmittedVenueDescriptor,
  collectIngressSceneEventLines,
  createIngressReplyPort,
  evaluateIngressGatesAndTrigger,
  executeAdmittedMailTurn,
  finalizeIngressTurnSuccess,
  handleIngressTurnFailure,
  mergedMemberAccess,
  mergedTurnSenders,
  observeAgentTurnTrace,
  reactionOf,
  resolveIngressVenueContext,
  resolveMasterShellApprovalMode,
  resolvePreRoutedEntryActorName,
  resolveSandboxTurnPolicy,
  selectDecisionAgentRoute,
  tryStopActiveMailTurn,
  type CreateIngressReplyPortInput,
  type ExecuteAdmittedMailTurnInput,
  type IngressGateEvaluation,
  type IngressOutboundHooks,
  type IngressTurnExecutionHooks,
  type IngressVenueRoutingContext,
  type ResolvedSandboxTurnPolicy,
  type SandboxTurnPolicyInput,
};

export interface AgentTurnIngressRouteOptions {
  readonly projectRoot: string;
  readonly withInferenceScope?: <T>(input: Readonly<{ lease: SnapshotLease; sessionKey: string; operationId?: string; signal: AbortSignal }>,
    operation: (scope: InferenceOperationScope) => Promise<T>) => Promise<T>;
  readonly withModelScope?: <T>(input: Readonly<{ lease: SnapshotLease; sessionKey: string; signal: AbortSignal }>,
    operation: () => Promise<T>) => Promise<T>;
  readonly runtime: AgentRuntime;
  readonly im: ImRuntime;
  readonly transcribeUrl?: InboundAudioUrlTranscriber;
  readonly approvalPort?: ApprovalPort;
  readonly resolveTurnIntent?: TurnIntentResolver;
  readonly resolveEndpointOwner?: (adapterLocalName: string, endpointKey: string) => string | undefined;
  readonly ingress: CapabilityIngress;
  readonly agent: AgentIngressFoundationPort;
  /** Optional VenueRegistry for multi-bot Venue routing (ADR 0048 H4). */
  readonly venueRegistry?: VenueRegistry;
  /** Optional VenueProjector for multi-bot Venue collaboration projection (ADR 0048 H4). */
  readonly venueProjector?: VenueProjector;
  /** Process-owned Console status for 群聊插话 / 技能助手 (#970); metadata only. */
  readonly assistantStatus?: AgentAssistantStatusPort;
  /** Hard-gate IM approval channel (G6, #1013): settles `approve <id>` / `deny <id>` for approval cards. */
  readonly toolApprovalIm?: ImApprovalChannelPort;
  /**
   * #1250 第 85 批: true only for a lease the Host's dispatch handed out (`createHostOperationResources(...)
   * .holdsDispatchLease`: a lease an issued dispatch lease port's `retain()` returned). The management
   * paths ({@link AgentTurnIngressRoute.runManagementOperation} / `clearAsCommand`) refuse any other
   * lease, one acquired from the real SnapshotStore included. Absent: they refuse every lease.
   */
  readonly holdsDispatchLease?: (lease: SnapshotLease) => boolean;
  /**
   * #1250: an out-of-turn conversation's command presentation (its Endpoint's real command prefix and the
   * recipient's display language), for group-rule cards and notices sent without an incoming message.
   * Absent: those texts use the default language and the bare command with a prefix reminder.
   */
  readonly resolveConversationPresentation?: (target: Readonly<{
    platform: string;
    /** Endpoint key, or the Endpoint capability id when only that is known. */
    endpoint: string;
    conversation: Readonly<{ kind: 'private' | 'group'; id: string }>;
    /** The private recipient whose language preference applies; absent for a group. */
    recipientId?: string;
  }>) => AgentCommandPresentation | undefined | Promise<AgentCommandPresentation | undefined>;
}

/** Generation-owned IM ingress adapter for management, approval, and Agent turns. */
export class AgentTurnIngressRoute implements IngressRoute {
  /**
   * #1250 第 85 批: ECMAScript-private (not TS `private`): the options hold the Agent runtime and its
   * SnapshotStore, which must not be reachable from the route object at run time.
   */
  readonly #options: AgentTurnIngressRouteOptions;
  #hostMailbox: HostMailbox | undefined;
  #ownsMailbox = false;
  /** Whether this generation's mailbox has the ADR 0038 group merge window. */
  #mergeWindowEnabled = false;
  #ambient: AmbientEngagement | null | undefined;
  /** 状态感知（#996）：高优先社交事件独立唤醒；所有回合的 `[Scene events]` 摘要。 */
  readonly #sceneEvents: SceneEventIngress;
  /** ADR 0041 §6: background refresh of stale scene facts; cancelled with this generation. */
  readonly #sceneFactRefresher = new SceneFactRefresher();
  /** ADR 0037 切片 A：入群欢迎 / 退群记录（模板直发，过控制面与 session-gate）。 */
  readonly #memberLifecycle: MemberLifecycle;
  /** ADR 0037 切片 B：批准后的公告发送（过控制面、session-gate，以审批记录作硬闸批准）。 */
  readonly #announcements: AnnouncementDispatcher;
  readonly #stopAnnouncementSweep: () => void;
  /** ADR 0037 切片 C：冷场计数 → 会话临时 mention_only（控制面临时覆盖，到期撤销）。 */
  readonly #coldField: ColdFieldMonitor;
  /** ADR 0037 切片 D：会话日程到点唤醒（控制面 → session-gate → 模板直发，宽限 / 合并）。 */
  readonly #sessionEvents: SessionEventDispatcher;
  readonly #stopSessionEvents: () => void;
  /** ADR 0039 切片 B：群规预览卡与群内审批命令。 */
  readonly #groupRules: GroupRuleImChannel;
  readonly #stopGroupRules: () => void;
  /** ADR 0039 切片 C：群规执行器（命中 → 阶梯档：提醒 / 警告 / 自动禁言 / 建议踢人出卡）。 */
  readonly #groupRuleEnforcer: GroupRuleEnforcer;
  /** ADR 0039 切片 D：复读刷屏检测（进程内、有界，不落盘）。 */
  readonly #floodDetector = new GroupFloodDetector();
  /** #1250: at most one repeated clear confirmation per conversation and sender within the cooldown. */
  readonly #clearConfirmCooldown = new ClearConfirmCooldown();
  /** Per-session reaction pacing (memory only, bounded); lives and dies with this route generation. */
  readonly #reactionPacer = new ReactionPacer({ config: () => this.#options.agent.service.getAgentConfig()?.reactions });
  readonly #groupRuleDefaults: GroupRuleDefaults;

  constructor(options: AgentTurnIngressRouteOptions) {
    this.#options = options;
    options.assistantStatus?.bindAmbientConfig(() => options.agent.service.getTriggerConfig()?.ambient);
    options.assistantStatus?.bindDecisionEvents(() => options.agent.agent.getDecisionEvents?.());
    options.assistantStatus?.bindControlPlane(
      () => options.agent.agent.getControlPlane?.(),
      () => options.agent.agent.getDecisionEvents?.(),
    );
    this.#coldField = new ColdFieldMonitor({
      sessionOps: () => options.agent.agent.getSessionOps?.(),
      controlPlane: () => options.agent.agent.getControlPlane?.(),
      decisionEvents: () => options.agent.agent.getDecisionEvents?.(),
    });
    const onSpoke = (key: string) => this.#noteSpoke(key);
    this.#memberLifecycle = createMemberLifecycle({ im: options.im, agent: options.agent, onSpoke });
    this.#announcements = createAnnouncementDispatcher({ im: options.im, agent: options.agent, onSpoke });
    this.#stopAnnouncementSweep = this.#announcements.start();
    this.#sceneEvents = createSceneEventIngress({
      projectRoot: options.projectRoot,
      im: options.im,
      runtime: options.runtime,
      agent: options.agent,
      memberLifecycle: this.#memberLifecycle,
      onSpoke,
      mailbox: () => this.#mailbox(),
    });
    this.#sessionEvents = createSessionEventDispatcher({ im: options.im, agent: options.agent, onSpoke });
    this.#stopSessionEvents = this.#sessionEvents.start();
    this.#groupRules = createGroupRuleChannel({
      im: options.im,
      agent: options.agent,
      ...(options.resolveConversationPresentation ? { resolvePresentation: options.resolveConversationPresentation } : {}),
    });
    this.#stopGroupRules = this.#groupRules.start();
    this.#groupRuleEnforcer = createGroupRuleEnforcer({ agent: options.agent, onSpoke });
    this.#groupRuleDefaults = new GroupRuleDefaults(() => options.agent?.agent?.getGroupRules?.());
    options.assistantStatus?.bindSessionOps(
      () => options.agent.agent.getSessionOps?.(),
      () => this.#memberLifecycle,
      () => options.agent.agent.getDecisionEvents?.(),
    );
    options.assistantStatus?.bindAnnouncements(
      () => options.agent.agent.getAnnouncements?.(),
      () => this.#announcements,
    );
    options.assistantStatus?.bindSessionEvents(() => options.agent.agent.getSessionEvents?.());
    options.assistantStatus?.bindGroupRules(() => options.agent.agent.getGroupRules?.());
    options.assistantStatus?.bindUsageTraces(() => join(options.projectRoot, 'data', 'agent-traces'));
  }

  /**
   * 插件违规上报（ADR 0039 §5，经 `groupRuleViolationToken`）：content-moderation 判定后交给规则执行器。
   */
  async reportGroupRuleViolation(report: GroupRuleViolationReport): Promise<GroupRuleViolationOutcome> {
    const { conversation } = report;
    if (conversation.kind !== 'group' || !report.memberId) return 'no_rule';
    const presentation = await this.#conversationPresentation({
      platform: conversation.endpoint.adapter,
      endpoint: conversation.endpoint.id,
      conversation: { kind: 'group', id: conversation.id },
    });
    const result = await executeGroupRule({
      im: this.#options.im,
      enforcer: this.#groupRuleEnforcer,
      conversation,
      source: report.source,
      ...(presentation ? { presentation } : {}),
      violation: {
        platform: conversation.endpoint.adapter,
        endpoint: conversation.endpoint.id,
        groupId: conversation.id,
        memberId: report.memberId,
        ...(report.memberName ? { memberName: report.memberName } : {}),
        ...(report.memberChatRole ? { memberChatRole: report.memberChatRole } : {}),
        ...(report.memberPlatform ? { memberPlatform: report.memberPlatform } : {}),
        trigger: report.trigger,
        sentAt: report.sentAt,
        ...(report.messageId ? { messageId: report.messageId } : {}),
        ...(report.evidence?.length ? { evidence: report.evidence } : {}),
        ...(report.newcomer ? { newcomer: true } : {}),
        ...(report.recall ? { recall: report.recall } : {}),
      },
    });
    if (result.kind !== 'no_rule') {
      logger.info(formatCompact({ op: 'group_rule_moderation', conv: `${conversation.endpoint.adapter}:${conversation.id}`, trigger: report.trigger, result: result.kind }));
    }
    return result.kind === 'no_rule' ? 'no_rule' : 'handled';
  }

  async #conversationPresentation(
    target: Parameters<NonNullable<AgentTurnIngressRouteOptions['resolveConversationPresentation']>>[0],
  ): Promise<AgentCommandPresentation | undefined> {
    try {
      return await this.#options.resolveConversationPresentation?.(target);
    } catch {
      return undefined;
    }
  }

  /** content-moderation 迁移：原 `groupModeration` 群按默认模板生成一条待确认规则（ADR 0039 §5）。 */
  async ensureDefaultGroupRule(input: Readonly<{ conversation: ConversationRef; trigger: GroupRuleViolationTrigger }>): Promise<GroupRuleDefaultOutcome> {
    const { conversation } = input;
    if (conversation.kind !== 'group') return 'unavailable';
    // #1250: the rule's notes are shown in the group, so they are written in the project language.
    const locale = (await this.#conversationPresentation({
      platform: conversation.endpoint.adapter,
      endpoint: conversation.endpoint.id,
      conversation: { kind: 'group', id: conversation.id },
    }))?.locale;
    return this.#groupRuleDefaults.ensure({
      platform: conversation.endpoint.adapter,
      endpoint: conversation.endpoint.id,
      groupId: conversation.id,
      trigger: input.trigger,
      ...(locale ? { locale } : {}),
    });
  }

  handleSceneEvent(signal: RuntimeSceneEventSignal): void {
    try {
      this.#memberLifecycle.handle(signal);
    } catch (error) {
      logger.warn(formatCompact({ op: 'member_lifecycle_failed', error: error instanceof Error ? error.message : String(error) }));
    }
    this.#sceneEvents.handle(signal);
  }

  ownsMemberWelcome(conversation: ConversationRef): boolean {
    return this.#memberLifecycle.ownsWelcome(conversation);
  }

  /**
   * #1250 第 83 批: runs an Agent management Root command (`createRuntimeManagementCommands`) for
   * `message` against the session its AI turn would use, holding a lease on the generation that
   * dispatched the command (`dispatch.retainLease`) meanwhile. #1250 第 84 批: the retained lease must
   * belong to this Root's real SnapshotStore ({@link retainOwnedLease}); any other lease is refused.
   * #1250 第 85 批: a dispatch without `retainLease` is refused the same way as in `clearAsCommand`
   * (`DispatchLeaseRejectedError`); the management commands always hand one over.
   */
  runManagementOperation<T>(message: Message, dispatch: RuntimeManagementDispatch, run: (operation: RuntimeManagementOperation) => Promise<T>): Promise<T> {
    const options = this.#options;
    const retainLease = dispatch.retainLease;
    if (!retainLease) return Promise.reject(new DispatchLeaseRejectedError());
    return runManagementOperation({
      message, signal: dispatch.signal, projectRoot: options.projectRoot, toldLedger: options.agent.agent.toldLedger,
      retainLease: () => this.#retainOwnedLease(retainLease),
      ...(options.withInferenceScope ? { withInferenceScope: options.withInferenceScope } : {}),
      ...(options.withModelScope ? { withModelScope: options.withModelScope } : {}),
    }, run);
  }

  /**
   * #1250 第 83 批: the Root `reset` command from a sender without a zhin chat role. The command
   * dispatch claimed the message, so this runs the same ingress path a `/clear` takes — flood
   * observation, control-plane and speaking gates, the AI trigger and mention requirements, the clear
   * of the sender's own session and its confirmation cooldown — on the dispatching generation, and
   * nothing else: no AI turn, no ambient judgement, never a clear in a live room. `true` when it
   * cleared. When it did not clear, the route reports why (`not_addressed` / `clear_command`, in a
   * live room `not_addressed` / `live_room_clear`, a stopped outbound `filtered_by_policy` /
   * `outbound_stopped`) and that stays the message's outcome: the command returned nothing and sent
   * nothing, so the dispatch adds no `command_replied` (#1250 第 84 批). The message's conversation
   * sequence (`dispatch.conversationSequence`) lets the speaking gate fold scene events up to it.
   */
  async clearAsCommand(message: Message, dispatch: RuntimeManagementDispatch): Promise<boolean> {
    if (!dispatch.retainLease) throw new DispatchLeaseRejectedError();
    const lease = this.#retainOwnedLease(dispatch.retainLease);
    try {
      let cleared = false;
      await this.#route(message, lease, lease.value.root, dispatch.conversationSequence, () => { cleared = true; });
      return cleared;
    } finally {
      lease.release();
    }
  }

  /**
   * #1250 第 84 批: the dispatch lease a management command hands over, checked against the real
   * SnapshotStore (`AgentRuntime.ownsLease`). The command already accepts only ports this Host instance
   * issued; this second check refuses a lease that store did not issue whatever port carried it.
   * #1250 第 85 批: and the lease must be one the Host's own dispatch handed out
   * (`holdsDispatchLease`), so a lease acquired from the store directly is refused as well. A refusal
   * is the sender-facing `DispatchLeaseRejectedError` (`refused` / `dispatch_lease_rejected`), not a
   * failure.
   *
   * `retain` must return a lease it newly retained for this call (a dispatch lease port's `retain()`
   * does): the lease is then ours to end. A lease that does not pass is released here — also when
   * `ownsLease` or `holdsDispatchLease` throws (the error propagates after the release) — except one
   * `ownsLease` cleanly reported as foreign: that one is not from our store and not ours to end.
   */
  #retainOwnedLease(retain: () => SnapshotLease): SnapshotLease {
    const lease = retain();
    const runtime = this.#options.runtime as Partial<Pick<AgentRuntime, 'ownsLease'>>;
    let foreign = false;
    let accepted = false;
    try {
      foreign = typeof runtime.ownsLease !== 'function' || runtime.ownsLease(lease) !== true;
      accepted = !foreign && this.#options.holdsDispatchLease?.(lease) === true && lease.active;
    } finally {
      if (!accepted && !foreign && lease.active) lease.release();
    }
    if (!accepted) throw new DispatchLeaseRejectedError();
    return lease;
  }

  /**
   * #1250 第 85 批 (defence in depth): the ingress hooks run only on an active lease this Root's real
   * SnapshotStore issued (`AgentRuntime.ownsLease`), as the IM runtime's own lease for the message is.
   * Anything else (a look-alike `{ value, active, release }` object, another Root's lease, a released
   * one) is not routed: the hook answers `false` and nothing reaches the sender.
   */
  #routesOn(lease: SnapshotLease): boolean {
    const runtime = this.#options.runtime as Partial<Pick<AgentRuntime, 'ownsLease'>>;
    try {
      return typeof runtime.ownsLease === 'function' && runtime.ownsLease(lease) === true && lease.active === true;
    } catch {
      return false;
    }
  }

  #noteSpoke(key: string): void {
    this.#ambientEngagement()?.noteSpoke(key);
    this.#coldField.reset(key);
  }

  dispose(): void {
    this.#options.assistantStatus?.bindUsageTraces(() => undefined);
    this.#ambient?.dispose();
    this.#coldField.dispose();
    this.#memberLifecycle.dispose();
    this.#stopAnnouncementSweep();
    this.#stopSessionEvents();
    this.#stopGroupRules();
    this.#groupRuleEnforcer.dispose();
    this.#floodDetector.clear();
    this.#clearConfirmCooldown.clear();
    this.#reactionPacer.clear();
    this.#sceneEvents.dispose();
    this.#sceneFactRefresher.dispose();
    if (this.#ownsMailbox) this.#hostMailbox?.dispose();
    this.#hostMailbox = undefined;
  }

  /** Unified HostMailbox shared with the generation's ZhinAgent. */
  get hostMailbox(): HostMailbox {
    return this.#mailbox();
  }

  #mailbox(): HostMailbox {
    if (!this.#hostMailbox) {
      const config = normalizeMailboxConfig(this.#options.agent.service.getAgentConfig()?.mailbox);
      this.#mergeWindowEnabled = config.merge.enabled;
      const shared = (this.#options.agent.agent as { readonly hostMailbox?: HostMailbox } | undefined)?.hostMailbox;
      if (shared instanceof HostMailbox) {
        this.#hostMailbox = shared;
        this.#ownsMailbox = false;
      } else {
        this.#hostMailbox = new HostMailbox({ config });
        this.#ownsMailbox = true;
      }
    }
    return this.#hostMailbox;
  }

  #ambientEngagement(): AmbientEngagement | null {
    if (this.#ambient !== undefined) return this.#ambient;
    // ADR 0062 §23: with an `ai.trigger.ambient` section (even an empty allowlist) stored overrides
    // may switch interjection on per group; without the section there is no interjection at all
    // and no engagement state is kept.
    const config = this.#options.agent.service.getTriggerConfig()?.ambient;
    if (!config) return this.#ambient = null;
    return this.#ambient = new AmbientEngagement({ config });
  }

  async #withInference<T>(input: Readonly<{ lease: SnapshotLease; sessionKey: string; operationId?: string; signal: AbortSignal }>,
    run: (scope: InferenceOperationScope) => Promise<T>): Promise<T> {
    if (!this.#options.withInferenceScope) throw new Error('The Host inference operation is unavailable');
    return this.#options.withInferenceScope(input, run);
  }

  async preRoute(
    _message: Message,
    lease: SnapshotLease,
    _requester: PluginId,
    _conversationSequence: number | undefined,
  ): Promise<boolean> {
    // Nothing is pre-routed today; the lease check keeps a future pre-route behind the same gate as `route`.
    if (!this.#routesOn(lease)) return false;
    return false;
  }

  shouldRouteBeforeDispatch(_message: Message): boolean {
    return false;
  }

  route(
    message: Message,
    lease: SnapshotLease,
    requester: PluginId,
    conversationSequence: number | undefined,
  ): Promise<boolean> {
    if (!this.#routesOn(lease)) {
      logger.warn(formatCompact({ op: 'ingress_route_lease_rejected', messageId: message.id }));
      return Promise.resolve(false);
    }
    return this.#route(message, lease, requester, conversationSequence);
  }

  /**
   * `clearCommand` (see {@link clearAsCommand}): the message is the Root `reset` command of a sender
   * without a chat role, already recognized as a clear; called when it cleared. The route then
   * handles only the clear: it stops at the point a `/clear` would be answered or fall through.
   */
  async #route(
    message: Message,
    lease: SnapshotLease,
    requester: PluginId,
    conversationSequence: number | undefined,
    clearCommand?: () => void,
  ): Promise<boolean> {
    const asClear = clearCommand !== undefined;
    if (isNonHumanOrigin(message)) {
      reportInboundOutcome(message, { outcome: 'ignored_bot', reason: 'non_human_origin', stage: 'agent_gate' });
      return false;
    }
    const operationSession = readOperationSession(message);
    const operationSignal = operationSession?.signal;
    const options = this.#options;
    const service = options.agent.service;
    const zhinAgent = options.agent.agent;
    const binding = service.getBindingRegistry().requireZhinBinding();
    const snapshot = lease.value;
    const trigger = service.getTriggerConfig();

    const ownerId = resolveOwnerForRuntimeMessage(message, options.resolveEndpointOwner, snapshot);
    const senderRoles = resolveRuntimeSenderRoles(message);
    const turnAccess = createRuntimeTurnAccess(message, senderRoles, undefined, undefined, conversationSequence);
    const effectiveAdapter = capabilityLocalName(String(message.conversation.endpoint.id));
    const effectiveEndpoint = adapterLiveEndpointId(message);

    const { venueProjector, matchedVenue, venueRoute, liveRoom, initialMatched, initialSessionKey } =
      resolveIngressVenueContext({
        message, snapshot, turnAccess, effectiveEndpoint, trigger,
        projectRoot: options.projectRoot,
        venueRegistry: options.venueRegistry,
        venueProjector: options.venueProjector,
      });

    const reply = async (content: SendContent): Promise<Awaited<ReturnType<Message['$reply']>>> => {
      // Runtime notices quote errors and sender input; model output is already untrusted content.
      const receipt = await message.$reply(typeof content === 'string' ? literalText(content) : content);
      logger.debug(formatCompact({
        op: 'replychain_message_reply',
        status: receipt.status,
        code: receipt.failure?.code,
        messageId: receipt.message?.id,
      }));
      return receipt;
    };

    // #1250 (ADR 0067 D8): fixed runtime replies are this session's own delivery, not background.
    const replyFixed = (key: string, text: string) => sendFixedReply({ reply, toldLedger: zhinAgent.toldLedger, sessionKey: key, text });

    if (turnAccess.origin.kind === 'im') {
      observeFloodMessage({
        im: options.im, enforcer: this.#groupRuleEnforcer, floodDetector: this.#floodDetector,
        message, platform: turnAccess.origin.platform, endpoint: effectiveEndpoint,
        resolvePresentation: target => this.#conversationPresentation(target),
      });
    }

    if (!asClear && await tryHandleIngressCommands({
      message, turnAccess, ownerId, effectiveEndpoint, agent: options.agent, groupRules: this.#groupRules,
      toolApprovalIm: options.toolApprovalIm, reply, snapshot,
    })) {
      reportInboundOutcome(message, { outcome: 'command_replied', reason: 'executed', stage: 'agent_gate', command: 'agent' });
      return true;
    }

    const platform = turnAccess.origin.kind === 'im' ? turnAccess.origin.platform : '';
    const clearCooldownKey = `${conversationRefKey(message.conversation)}\u0000${turnAccess.principal.subjectId}`;
    const turnId = randomUUID();
    const audit = turnAccess.origin.kind === 'im'
      ? createDecisionAudit(zhinAgent.getDecisionEvents?.(), decisionScopeOf({
          turnId, platform, scope: turnAccess.origin.scope, sceneId: turnAccess.origin.sceneId,
          endpoint: effectiveEndpoint, userId: turnAccess.principal.subjectId,
        }))
      : NO_DECISION_AUDIT;

    const gateEvaluation = await evaluateIngressGatesAndTrigger({
      message, lease, turnAccess, effectiveEndpoint, conversationSequence, trigger,
      bindingNickname: binding.nickname, projectRoot: options.projectRoot, liveRoom,
      initialMatched, initialSessionKey, im: options.im, agent: options.agent,
      assistantStatus: options.assistantStatus, ambientEngagement: this.#ambientEngagement(),
      coldField: this.#coldField, audit,
      withInference: (inferInput, run) => this.#withInference(inferInput, run),
      clearCommand: asClear,
      onAccessDenied: async (reason, blocked) => {
        const answer = message.conversation.kind === 'private' && !blocked('ai_access');
        reportInboundOutcome(message, { outcome: 'filtered_by_policy', reason, stage: 'agent_gate', reply: answer ? 'yes' : 'no' });
        if (!answer) return;
        const configured = service.getAccessConfig().denyMessage;
        await replyFixed(initialSessionKey, typeof configured === 'string' && configured.trim()
          ? configured : ingressMessages(message.locale)('ai_access_denied'));
      },
      // #1250: `/clear`, `/reset`, `/new` that no command handled clear the sender's own session
      // context like a triggered `清空` — only after every ingress gate passed, never when outbound is
      // stopped, and not in a live room (its session is the shared scene task). The `reset` command of
      // a sender without a chat role (`asClear`) stops here either way: no ambient judgement.
      ...(liveRoom && !asClear ? {} : {
        onUnmatched: async (outboundBlocked: (stage: string) => boolean) => {
          if (liveRoom) {
            // #1250 第 84 批: a live room's session is the shared scene task — no clear, no AI turn.
            reportInboundOutcome(message, { outcome: 'not_addressed', reason: 'live_room_clear', stage: 'agent_gate' });
            return true;
          }
          let stopped = false;
          const cleared = await answerClearCommand({
            message,
            policy: { trigger },
            recognized: asClear,
            outboundBlocked: () => (stopped = outboundBlocked('clear_command')),
            archive: () => zhinAgent.archiveSession(initialSessionKey),
            cooldown: this.#clearConfirmCooldown,
            cooldownKey: clearCooldownKey,
            send: text => replyFixed(initialSessionKey, text),
          });
          if (cleared) clearCommand?.();
          else if (asClear) {
            reportInboundOutcome(message, stopped
              ? { outcome: 'filtered_by_policy', reason: 'outbound_stopped', stage: 'agent_gate' }
              : { outcome: 'not_addressed', reason: 'clear_command', stage: 'agent_gate' });
          }
          return cleared || asClear;
        },
      }),
    });
    if (gateEvaluation.kind === 'halt') {
      return gateEvaluation.handled;
    }

    const { matched, ambient, outboundBlocked } = gateEvaluation;
    let sessionKey = gateEvaluation.sessionKey;

    const intentResolver = resolveSnapshotTurnIntentResolver(snapshot, requester) ?? options.resolveTurnIntent;
    const mailbox = this.#mailbox();
    if (venueProjector) mailbox.setVenueProjector(venueProjector);
    const gate = intentResolver || message.metadata?.turnIntent !== undefined ? undefined : mailbox;
    const plainText = isPlainTextRuntimeMessage(message);
    const mergeable = gate !== undefined && !liveRoom && isMergeableGroupTurn({
      message, trigger, plainText, isMaster: senderRoles.hostRole === 'owner', content: matched.content,
    });
    // #1250: the triggered text (`清空`, `#clear`) or the addressed message itself (`@bot /clear`)
    // clears the sender's own session. Never in a live room or an ambient interjection — their session
    // is the shared scene task — and not while the control plane stops outbound messages (no clear, no
    // reply, like the untriggered spelling): the message then goes on like any other.
    let clearStopped = false;
    const clearRequested = !liveRoom && !ambient
      && (asClear || isClearCommand(matched.content) || matchClearCommand(message))
      && !(clearStopped = outboundBlocked('clear_command'));
    // The `reset` command of a sender without a chat role is a clear or nothing (live room, outbound
    // stopped); the outcome says which (#1250 第 84 批), and nothing reaches an AI turn.
    if (asClear && !clearRequested) {
      reportInboundOutcome(message, clearStopped
        ? { outcome: 'filtered_by_policy', reason: 'outbound_stopped', stage: 'agent_gate' }
        : { outcome: 'not_addressed', reason: liveRoom ? 'live_room_clear' : 'clear_command', stage: 'agent_gate' });
      return true;
    }
    const sceneMerge = mergeable && !ambient && this.#mergeWindowEnabled && !clearRequested;
    if (sceneMerge) sessionKey = runtimeSceneTaskSessionKey(turnAccess, options.projectRoot);
    audit({
      kind: 'inbound_wake',
      outcome: 'allow',
      reasonCode: ambient ? 'ambient_engaged' : 'inbound_addressed',
      payload: { source: 'message', scope: turnAccess.origin.kind === 'im' ? turnAccess.origin.scope : undefined },
    });

    const sceneEvents = await collectIngressSceneEventLines({
      sceneEvents: this.#sceneEvents, turnAccess, sessionKey, message, platform, effectiveEndpoint, conversationSequence,
    });

    if (clearRequested) {
      await clearSessionContext({
        message, turnId, cooldown: this.#clearConfirmCooldown, cooldownKey: clearCooldownKey,
        archive: () => zhinAgent.archiveSession(sessionKey),
        send: text => replyFixed(sessionKey, text),
      });
      clearCommand?.();
      return true;
    }

    const entryActorName = resolvePreRoutedEntryActorName({
      snapshot, matchedContent: matched.content, venueAgentName: venueRoute?.member.agent,
      bindingName: binding.name, platform: turnAccess.origin.kind === 'im' ? turnAccess.origin.platform : undefined,
    });
    const senderId = turnAccess.principal.subjectId;
    if (await tryStopActiveMailTurn({
      gate, matchedContent: matched.content, sessionKey, senderId, senderRoles, entryActorName,
      mergeWindowEnabled: this.#mergeWindowEnabled, liveRoom, ambient, turnAccess,
      projectRoot: options.projectRoot, message, reply,
    })) {
      reportInboundOutcome(message, { outcome: 'superseded', reason: 'stopped', stage: 'admission', turnId });
      return true;
    }

    let capabilityActive = true;
    let modelStartedAt: number | undefined;
    let spoke = false;
    const modelPayload = (): Record<string, unknown> => ({
      ambient,
      spoke,
      ...(modelStartedAt !== undefined ? { durationMs: Date.now() - modelStartedAt } : {}),
    });
    let admission: Extract<TurnAdmission, { kind: 'run' }> | undefined;
    let profileOperation: ReturnType<ImRuntime['endpoints']['captureOperation']> | undefined;
    let staleAudited = false;
    const staleReplyBlocked = (): boolean => {
      if (admission?.signal.aborted) return true;
      const verdict = admission?.staleCheck();
      if (!verdict || verdict.kind === 'fresh') return false;
      if (!staleAudited) {
        staleAudited = true;
        auditStaleReply(audit, verdict);
      }
      return verdict.kind === 'discard';
    };
    try {
      const admittedResult = await admitIngressMailTurn({
        message, matchedContent: matched.content, transcribeUrl: options.transcribeUrl,
        platformSegments: inboundVoiceSegmentsFromPlatform(snapshot, message.conversation),
        platformOrigins: () => options.im.inboundMediaOrigins(lease, message.conversation),
        matchedVenue, venueRoute, mailbox, gate, sessionKey, turnId, senderId, entryActorName,
        senderRoles, plainText, liveRoom, mergeable, turnAccess, audit, reply,
      });
      if (admittedResult.kind === 'completed') {
        reportInboundOutcome(message, admittedResult.outcome === 'merged'
          ? { outcome: 'merged', reason: admittedResult.reason, stage: 'admission', turnId }
          : { outcome: 'rate_limited', reason: admittedResult.reason, stage: 'admission', turnId });
        return true;
      }
      admission = admittedResult.admission;
      const inbound = admittedResult.inbound;

      const { outcome, capabilities, routed, toolCalls } = await executeAdmittedMailTurn({
        message, lease, snapshot, requester, operationSession, operationSignal, turnId, sessionKey,
        senderId, senderRoles, ownerId, effectiveAdapter, turnAccess, conversationSequence,
        sceneEvents, inbound, liveRoom, ambient, sceneMerge, gate, mailbox, admission, venueRoute,
        trigger, projectRoot: options.projectRoot, im: options.im, runtime: options.runtime,
        ingress: options.ingress, agent: options.agent, approvalPort: options.approvalPort,
        assistantStatus: options.assistantStatus, intentResolver,
        sceneFactRefresher: this.#sceneFactRefresher, reactionPacer: this.#reactionPacer,
        audit, reply,
        withInference: (inferInput, run) => this.#withInference(inferInput, run),
        hooks: {
          setProfileOperation: (op) => { profileOperation = op; },
          setModelStartedAt: (ts) => { modelStartedAt = ts; },
          markSpoke: () => { spoke = true; },
          isCapabilityActive: () => capabilityActive,
          staleReplyBlocked,
          outboundBlocked,
        },
      });
      finalizeIngressTurnSuccess({
        audit, outcome, capabilities, routedAgentName: routed.agent?.name,
        modelPayload, sttApplied: inbound.sttApplied, toolCalls,
      });
      reportInboundOutcome(message, turnSuccessOutcome(outcome, turnId, admission.facts.mergeWindow !== undefined));
      return true;
    } catch (error) {
      reportInboundOutcome(message, turnFailureOutcome(error, admission?.signal.aborted === true, turnId));
      return handleIngressTurnFailure({
        error, admission, modelStartedAt, modelPayload, audit, sessionKey, trigger,
        isMaster: senderRoles.hostRole === 'owner', locale: message.locale, outboundBlocked, reply,
      });
    } finally {
      capabilityActive = false;
      profileOperation?.release();
      admission?.release();
    }
  }
}

