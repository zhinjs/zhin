import { runTurnToolPolicies } from '../security/policy-facade.js';
import type { ToolCapability } from '../plugin-runtime/capability-ingress.js';
import { describeApprovalAction, markdownLiteral, markdownLiteralLines, type ApprovalActionTool } from './approval-presentation.js';
import { toolInvocationFromTurn } from '../plugin-runtime/capability-tools.js';
import type { TurnIngress } from '../turn/turn-ingress.js';
import { currentTurnAllowance } from '../turn/turn-allowance.js';
import { RUNTIME_CONTROL_TOOL_SOURCE } from '../reserved-tools.js';
import {
  formatApprovalBlocked,
  formatApprovalDenial,
  formatUnattendedReviewDenial,
  isApprovalPortAvailable,
  requestApprovalOutcome,
  type ApprovalBlockReason,
  type ApprovalDenialContext,
  type ApprovalOutcome,
  type ApprovalPort,
} from '../session/approval-port.js';
import { noteTurnTrace } from '../trace/turn-trace-registry.js';
import { redactApprovalDisplay, redactSecretText } from '../decision-events.js';
import { resolveMessageAliasArguments, UnconfirmedMessageAliasError, type AgentTool, type MessageAliasTable, type ToolExecutionCause } from '@zhin.js/ai';
import type { ToolExecutionAuthority } from '../core/tool-execution-authority.js';
import { TurnJournalCommitError } from '../turn/journal-integrity.js';
import { TurnCancelledError, TurnSupersededError } from '../turn/prompt-controller.js';
import { TriggerCancelledError, TriggerTimeoutError } from '../turn/trigger-cancelled-error.js';
import { PromptAccessDeniedError } from '../turn/prompt-access.js';
import { ControlBlockedOutboundError } from '../plugin-runtime/host/runtime-factory.js';
import { NetworkAccessDeniedError } from '../security/network-policy.js';
import { MCP_PERMIT_POLICY, McpPermitDeniedError, formatMcpPermitDenial } from './mcp-permit-denial.js';
import {
  PROVENANCE_NO_CHANNEL_REASON,
  PROVENANCE_POLICY,
  PROVENANCE_UNATTENDED_REASON,
  TurnProvenance,
  classifyHighRiskAction,
  classifyToolFailure,
  classifyToolOutput,
  defaultHighRiskConfirmLevel,
  highRiskConfirmLevel,
  resolveInjectionGuard,
  runWithTurnProvenance,
  shellCommandEffect,
  stricterConfirmLevel,
  type InjectionGuardConfig,
  type InjectionGuardSettings,
  type ProvenanceSource,
} from '../security/provenance.js';
import {
  formatProvenanceCardReason,
  highRiskRuleBasis,
  highRiskRuleId,
  provenanceSourceKinds,
  type HighRiskRuleExplanation,
} from '../security/high-risk-explain.js';
import { createTranslator, isLocale, type Locale } from '@zhin.js/kernel';
import type { OutboundLeakInspector } from '../security/outbound-leak-guard.js';
import { resolveTurnTrustLevel } from '../security/trust-level.js';
import { safeSessionKey } from '../memory-layers.js';
import {
  TOOL_HARD_GATE_POLICY,
  ToolHardGate,
  type DecisionAuditSink,
  type ToolHardGateConfig,
  type ToolHardGateControlSource,
  type ToolHardGateLocation,
} from '../security/tool-hard-gate.js';
import {
  TurnHighRiskConfirmations,
  confirmationCoversAuthority,
  highRiskConfirmationTarget,
  type HighRiskConfirmationKey,
} from '../security/high-risk-confirmation-batch.js';
import { ToolApprovalQueueClosedError, type ToolApprovalOrigin, type ToolApprovalQueue } from '../security/tool-approval-queue.js';
import type { OpsCooldownView } from '../security/ops-cooldown.js';
import { ON_BEHALF_OF_ARG, resolveOnBehalfOf } from '../turn/merged-principal.js';
import { logToolErrorResult, toolErrorResultMessage } from './tool-error-result.js';
import localeZhCN from '../locales/zh-CN.json' with { type: 'json' };
import localeEn from '../locales/en.json' with { type: 'json' };

/** `TurnToolOutcome.denied.policy` for a merged-turn call that failed its `onBehalfOf` re-check. */
export const MERGE_ON_BEHALF_POLICY = 'merge-on-behalf';

/** #1250 b95: the rule and the source snapshot a provenance card showed, for its `tool_approval` row. */
type ProvenanceAuditExplanation = Readonly<{ rule: HighRiskRuleExplanation; sources: readonly ProvenanceSource[] }>;

type ToolJournalEvent = Extract<import('../event/turn-event.js').TurnEvent, {
  type: 'tool_call' | 'tool_result' | 'tool_denied' | 'tool_failed' | 'tool_cancelled';
}>;

export type TurnToolOutcome =
  | Readonly<{ status: 'completed'; output: unknown; durationMs: number }>
  | Readonly<{ status: 'denied'; policy: string; reason: string; sideEffect?: boolean }>
  | Readonly<{ status: 'cancelled'; reason: string }>
  | Readonly<{
    status: 'failed'; error: string; retryable: boolean; sideEffect?: boolean;
    /** #1250 batch 26: the tool ran and returned this failure (`{ error }`, MCP `isError`); `output` is what it returned. */
    reported?: boolean; output?: unknown;
  }>;

export interface TurnToolRuntimeOptions {
  /** `ai.agent.injectionGuard`; unset keys use the ADR 0067 defaults. */
  readonly injectionGuard?: InjectionGuardConfig;
  /** Shared with the engine so sources outside tool calls (background events) also count. */
  readonly provenance?: TurnProvenance;
  /** Masks leaks in the text arguments of outbound tools and learns other-session memory reads. */
  readonly leakInspector?: OutboundLeakInspector;
  /** `ai.agent.toolHardGate`; the hard gate itself is always on (ADR 0036). */
  readonly hardGate?: ToolHardGateConfig;
  /** Writes `tool_approval` / `tool_hard_gate` rows; failures never affect the decision. */
  readonly decisionAudit?: DecisionAuditSink;
  /** Console approval cards for dangerous calls; absent means IM approval only. */
  readonly approvalQueue?: ToolApprovalQueue;
  /** Control plane (#1008): emergency_stop / read_only deny dangerous tools before any approval prompt. */
  readonly controlPlane?: ToolHardGateControlSource;
  /** Group-ops cooldown (ADR 0037 §3, slice E): checked before a new approval card is created. */
  readonly opsCooldown?: OpsCooldownView;
  /** ADR 0043 §5: alias (`m12`) to platform id map the model's tool arguments are resolved through. */
  readonly messageAliases?: Pick<MessageAliasTable, 'resolve'>;
}

/** Sole execution authority for Tool capabilities within one fixed Turn lease. */
export class TurnToolRuntime {
  readonly #tools: ReadonlyMap<string, ToolCapability>;
  readonly #guard: InjectionGuardSettings;
  readonly #leakInspector?: OutboundLeakInspector;
  readonly #messageAliases?: Pick<MessageAliasTable, 'resolve'>;
  readonly #hardGate: ToolHardGate;
  readonly #decisionAudit?: DecisionAuditSink;
  /** #1250: provenance confirmations given in this turn (memory only, see TurnHighRiskConfirmations). */
  readonly #confirmations = new TurnHighRiskConfirmations();
  /** Lower-trust sources that reached the model during this turn (#727). */
  readonly provenance: TurnProvenance;

  constructor(
    private readonly turn: TurnIngress,
    tools: readonly ToolCapability[],
    options: TurnToolRuntimeOptions = {},
  ) {
    this.#tools = new Map(tools.map((tool) => [tool.name, tool]));
    this.#guard = resolveInjectionGuard(options.injectionGuard);
    this.provenance = options.provenance ?? new TurnProvenance();
    // ADR 0067 D2.1: a due run (or preview) of a task created after recorded content starts tainted.
    const scheduled = turn.execution.kind === 'schedule' ? turn.execution.provenance : undefined;
    if (scheduled) this.provenance.record({ kind: 'scheduled_prompt', sources: [...scheduled.sources] });
    this.#messageAliases = options.messageAliases;
    this.#decisionAudit = options.decisionAudit;
    this.#leakInspector = this.#guard.outboundCheck === 'redact' ? options.leakInspector : undefined;
    this.#hardGate = new ToolHardGate(options.hardGate, {
      turnId: turn.identity.turnId,
      sessionKey: turn.session.key,
      requesterId: turn.principal.subjectId,
      ...(turn.origin.kind === 'im' ? { conversationScope: turn.origin.scope } : {}),
      unattended: turn.policy.unattended,
      ...(turn.ports.approval ? { approval: turn.ports.approval } : {}),
      signal: turn.signal,
      location: hardGateLocation(turn),
      ...hardGateOrigin(turn),
      turnOrigin: turn.origin,
      ...(turn.principal.displayName ? { requesterName: turn.principal.displayName } : {}),
      ...(turn.hostProtectedPaths ? { protectedPaths: turn.hostProtectedPaths } : {}),
      ...(options.decisionAudit ? { audit: options.decisionAudit } : {}),
      ...(options.approvalQueue ? { queue: options.approvalQueue } : {}),
      ...(options.controlPlane ? { controlPlane: options.controlPlane } : {}),
      ...(options.opsCooldown ? { opsCooldown: options.opsCooldown } : {}),
      // ADR 0038 §2: a merged turn asks for at most one approval card.
      ...(turn.policy.merge ? { maxCardsPerTurn: 1 } : {}),
    });
  }

  async execute(
    name: string,
    input: Readonly<Record<string, unknown>>,
    toolUseId: string,
    cause?: ToolExecutionCause,
  ): Promise<TurnToolOutcome> {
    const tool = this.#tools.get(name);
    const causedBy = freezeToolExecutionCause(cause);
    if (!tool) {
      // ADR 0065 D4: an MCP tool withheld for the sender's role (e.g. replayed from history) says why.
      const withheld = this.turn.capabilities.withheldMcpTools;
      if (withheld && Object.hasOwn(withheld, name)) {
        return this.#deny(name, toolUseId, MCP_PERMIT_POLICY, formatMcpPermitDenial(withheld[name]), causedBy);
      }
      return this.#deny(name, toolUseId, 'capability', `Unknown Tool capability: ${name}`, causedBy);
    }
    await this.#append({ type: 'tool_call', toolName: name, args: { ...input }, toolUseId }, causedBy);
    if (this.turn.signal.aborted) return this.#cancel(name, toolUseId, 0, causedBy);
    // The journal keeps what the model wrote; policies and the tool see platform ids.
    if (this.#messageAliases) {
      try {
        input = resolveMessageAliasArguments(input, this.#messageAliases);
      } catch (error) {
        if (!(error instanceof UnconfirmedMessageAliasError)) throw error;
        await this.#append({ type: 'tool_failed', toolName: name, toolUseId, error: error.message, durationMs: 0 }, causedBy);
        return Object.freeze({ status: 'failed', error: error.message, retryable: false, sideEffect: tool.readOnly !== true });
      }
    }
    let actingFor: string | undefined;
    const merge = this.turn.policy.merge;
    if (merge) {
      // ADR 0038 §2: every side-effect call of a merged turn acts for one sender and is
      // re-checked against that sender's own Tools; `onBehalfOf` never reaches the Tool.
      const { [ON_BEHALF_OF_ARG]: onBehalfOf, ...rest } = input;
      input = rest;
      if (classifyHighRiskAction(tool) !== undefined || this.#hardGate.assess(tool, input).risk === 'dangerous') {
        const resolution = resolveOnBehalfOf(merge, name, onBehalfOf);
        if (resolution.status === 'denied') {
          this.#hardGate.recordOnBehalfDenied(name, toolUseId, {
            fallback: resolution.fallback,
            ...(resolution.subjectId ? { subjectId: resolution.subjectId } : {}),
            senders: merge.members.length,
          }, resolution.reason);
          return this.#deny(name, toolUseId, MERGE_ON_BEHALF_POLICY,
            `${resolution.reason}. In a merged turn, pass ${ON_BEHALF_OF_ARG} with the id of a sender who may do this.`, causedBy);
        }
        actingFor = resolution.member.subjectId;
      }
    }
    const decision = await runTurnToolPolicies({ turn: this.turn, tool, input, provenanceTainted: this.provenance.tainted });
    // File/cwd authorization is asynchronous: cancellation can arrive after
    // the ingress check but before an allowed decision reaches execution.
    if (this.turn.signal.aborted) return this.#cancel(name, toolUseId, 0, causedBy);
    if (decision.status === 'denied') {
      return this.#deny(name, toolUseId, decision.policy, decision.reason, causedBy);
    }
    let effectiveInput = decision.input;
    const highRisk = classifyHighRiskAction(tool);
    const humanOnly = tool.requiresApproval === 'human';
    const dangerous = this.#hardGate.assess(tool, effectiveInput).risk === 'dangerous';
    if (humanOnly || dangerous) {
      try {
        // Caller-owned nested values must not change the operation while a person reviews it.
        effectiveInput = structuredClone(effectiveInput);
        // Reject cycles and other non-serializable input before constructing the approval card.
        JSON.stringify(effectiveInput);
        if (highRisk === 'outbound' && this.#leakInspector) {
          // Show exactly what will execute; do not redact approved arguments afterward.
          effectiveInput = this.#leakInspector.inspectArguments(effectiveInput).input;
        }
      } catch {
        return this.#deny(name, toolUseId, 'approval', 'human approval requires an isolated JSON argument snapshot', causedBy);
      }
    }
    // ADR 0036 hard gate: independent of execApprovalMode / requiresApproval; a fresh human
    // approval here supersedes the ordinary approval and provenance prompts below.
    const hardGate = await this.#hardGate.check(tool, effectiveInput, toolUseId, actingFor ? { requesterId: actingFor } : {});
    if (hardGate.status === 'cancelled' || this.turn.signal.aborted) return this.#cancel(name, toolUseId, 0, causedBy);
    if (hardGate.status === 'denied') {
      return this.#deny(name, toolUseId, TOOL_HARD_GATE_POLICY, hardGate.reason, causedBy);
    }
    // ADR 0067 D2: each category asks at its own level; only `any_content` counts trusted first-party output.
    // A shell command with no write or exec side effect (`echo`, `true`, `cat`, `grep`) cannot carry out
    // what injected text asked for, like `read_file` / `grep`: it asks only in an `always` category.
    const confirmLevel = highRisk === undefined ? undefined : highRiskConfirmLevel(name, highRisk, this.#guard.confirmHighRisk);
    const sideEffectFreeShell = highRisk === 'shell' && confirmLevel !== 'always'
      && shellCommandEffect(name, effectiveInput) !== undefined;
    const provenanceGate = highRisk !== undefined && confirmLevel !== undefined && !sideEffectFreeShell
      && this.provenance.requiresConfirmation(confirmLevel);
    const denial: ApprovalDenialContext = { toolName: name, ...(highRisk ? { action: highRisk } : {}) };
    // #1250 high-risk-rules-explain: which rule and which sources, for the card and the audit row only.
    const rule: HighRiskRuleExplanation | undefined = highRisk === undefined ? undefined : Object.freeze({
      kind: highRisk,
      basis: highRiskRuleBasis(tool, highRisk),
      level: highRiskConfirmLevel(name, highRisk, this.#guard.confirmHighRisk),
      configuredLevel: this.#guard.confirmHighRisk[highRisk],
    });
    // #1250 b95 review: one snapshot of the sources for the card and its audit row, taken before the card
    // waits, so a source another call records meanwhile appears in neither (it voids the answer instead).
    const explanation: ProvenanceAuditExplanation | undefined = rule === undefined ? undefined
      : Object.freeze({ rule, sources: this.provenance.sources });
    // A fresh human hard-gate approval, or an authority's provenance approval, covers the ordinary prompt.
    let authorizationRequired = decision.status === 'approval_required';
    if (hardGate.status === 'approved') {
      authorizationRequired = false;
    } else if (provenanceGate) {
      // #727 M3.3: a high-risk action after lower-trust content always asks
      // first, even when the configured policy would allow it outright.
      const blocked = this.#approvalBlocked('intent');
      if (blocked) {
        this.#auditApproval(name, PROVENANCE_POLICY, 'intent', { status: 'unavailable', reason: blocked }, explanation);
        return this.#deny(name, toolUseId, PROVENANCE_POLICY, `${blocked === 'unattended'
          ? PROVENANCE_UNATTENDED_REASON
          : PROVENANCE_NO_CHANNEL_REASON} ${formatApprovalBlocked(blocked, denial)}`, causedBy);
      }
      const requesterId = actingFor ?? this.turn.principal.subjectId;
      const confirmationKey: HighRiskConfirmationKey = {
        turnId: this.turn.identity.turnId,
        requesterId,
        kind: highRisk,
        target: highRiskConfirmationTarget(tool, highRisk, effectiveInput),
      };
      // #1250 confirm-every-step-no-batch: authorization this call needs from an approver, if any.
      const neededAuthority = !authorizationRequired ? undefined
        : decision.status === 'approval_required' && decision.adminMayApprove ? 'admin' as const : 'owner' as const;
      // The sources the model had read when it chose this call; a source read after an answer voids it,
      // and so does any external content read after it (another page of the same tool included).
      const sources = { keys: this.provenance.sourceKeys, contentEntries: this.provenance.contentEntries };
      const covered = humanOnly ? undefined : this.#confirmations.covering(confirmationKey, sources);
      if (covered !== undefined) {
        // One answer covers the same initiator, tool, category and target for the rest of this turn while no
        // new source arrived; it never settles more authority than it had (an intent-only answer leaves the
        // ordinary approval to run).
        if (neededAuthority === undefined || confirmationCoversAuthority(covered, neededAuthority)) authorizationRequired = false;
      } else {
        const reason = formatProvenanceCardReason({
          toolName: name,
          rule: explanation!.rule,
          sources: explanation!.sources,
          initiator: resolveTurnTrustLevel(this.turn),
          tainted: this.provenance.tainted,
          ...(isLocale(this.turn.input.locale) ? { locale: this.turn.input.locale } : {}),
        });
        const approval = await requestApprovalOutcome(this.turn.ports.approval!, {
          ...(humanOnly ? { humanOnly: true } : {}),
          requestId: `${this.turn.identity.turnId}:${toolUseId}`,
          sessionKey: this.turn.session.key,
          ...(this.turn.origin.kind === 'im'
            ? { conversationScope: this.turn.origin.scope }
            : {}),
          requesterId,
          toolName: name,
          // Never matches a remembered approval: each tainted call is confirmed on its own.
          scopeKey: `${PROVENANCE_POLICY}:${this.turn.identity.turnId}:${toolUseId}`,
          purpose: 'intent',
          // #1250 review: an admin's own answer may cover the call only when the call itself needs no
          // authorization or the policy lets an admin authorize it; otherwise it needs the bot owner.
          ...(neededAuthority !== 'owner' ? { adminMayApprove: true } : { requiresOwner: true }),
          question: formatApprovalQuestion(name, reason, effectiveInput, humanOnly, tool, this.turn.input.locale, true),
          signal: this.turn.signal,
        });
        if (this.turn.signal.aborted) return this.#cancel(name, toolUseId, 0, causedBy);
        this.#auditApproval(name, PROVENANCE_POLICY, 'intent', approval, explanation);
        if (approval.status !== 'approved') {
          return this.#deny(name, toolUseId, PROVENANCE_POLICY, formatApprovalDenial(approval, denial), causedBy);
        }
        // #1250: an initiator-only confirmation proves intent, not authority; the ordinary approval still runs.
        // It covers later calls with only the authority this answer settled (none when the call needed none).
        this.#confirmations.record(confirmationKey, approval.scope === 'intent' || neededAuthority === undefined
          ? 'intent' : neededAuthority, sources);
        if (approval.scope !== 'intent') authorizationRequired = false;
      }
    }
    if (authorizationRequired && decision.status === 'approval_required') {
      // #1250 review: some policies only need the initiator to confirm their own intent (memory poisoning guard).
      const purpose = decision.purpose ?? 'authorization';
      // #1250 b33 review: the automatic reviewer is a model and the very target of prompt injection. In an
      // unattended turn it never approves a high-risk action after external content, even when
      // `injectionGuard.confirmHighRisk: off` skipped the intent confirmation above (fail closed, as before b33).
      // ADR 0067 D2: a category set below its default still uses the default level here.
      if (this.turn.policy.unattended && highRisk !== undefined && this.provenance.requiresConfirmation(
        stricterConfirmLevel(highRiskConfirmLevel(name, highRisk, this.#guard.confirmHighRisk),
          defaultHighRiskConfirmLevel(name, highRisk)))) {
        this.#auditApproval(name, PROVENANCE_POLICY, purpose, { status: 'unavailable', reason: 'unattended' }, explanation && {
          ...explanation,
          rule: { ...explanation.rule, level: stricterConfirmLevel(explanation.rule.level, defaultHighRiskConfirmLevel(name, highRisk)) },
        });
        return this.#deny(name, toolUseId, PROVENANCE_POLICY,
          `${PROVENANCE_UNATTENDED_REASON} ${formatApprovalBlocked('unattended', denial)}`, causedBy);
      }
      const blocked = this.#approvalBlocked(purpose);
      if (blocked) {
        this.#auditApproval(name, decision.policy, purpose, { status: 'unavailable', reason: blocked });
        return this.#deny(name, toolUseId, decision.policy,
          formatApprovalBlocked(blocked, denial, blocked === 'no_channel' ? 'ApprovalPort unavailable' : undefined), causedBy);
      }
      const approval = await requestApprovalOutcome(this.#approvalChannel()!, {
        ...(humanOnly ? { humanOnly: true } : {}),
        requestId: `${this.turn.identity.turnId}:${toolUseId}`,
        sessionKey: this.turn.session.key,
        ...(this.turn.origin.kind === 'im'
          ? { conversationScope: this.turn.origin.scope }
          : {}),
        requesterId: actingFor ?? this.turn.principal.subjectId,
        toolName: name,
        // An intent confirmation never matches a remembered approval: each call is confirmed on its own.
        scopeKey: purpose === 'intent'
          ? `${decision.policy}:${this.turn.identity.turnId}:${toolUseId}`
          : tool.requiresApproval === 'once'
            ? name
            : approvalScopeKey(name, effectiveInput),
        ...(purpose !== 'intent' && (tool.requiresApproval === 'once' || decision.policy === 'exec-policy')
          ? { remember: 'session' as const }
          : {}),
        purpose,
        ...(decision.requiresOwner ? { requiresOwner: true } : {}),
        ...(decision.adminMayApprove ? { adminMayApprove: true } : {}),
        question: formatApprovalQuestion(name, decision.reason, effectiveInput, humanOnly, tool, this.turn.input.locale),
        signal: this.turn.signal,
      });
      if (this.turn.signal.aborted) return this.#cancel(name, toolUseId, 0, causedBy);
      this.#auditApproval(name, decision.policy, purpose, approval);
      const unattended = this.turn.policy.unattended;
      if (unattended) {
        // #1250 b33: the automatic reviewer's verdict on an unattended call goes into the trace.
        noteTurnTrace(this.turn.identity.turnId, { kind: 'unattended_review', tool: name, policy: decision.policy,
          outcome: approval.status === 'approved' ? 'approved' : approval.status === 'denied' ? 'rejected' : 'unavailable' });
      }
      // Fail closed if a surface ever answers an authorization request with an intent-only confirmation.
      if (approval.status !== 'approved' || (approval.scope === 'intent' && purpose !== 'intent')) {
        return this.#deny(name, toolUseId, decision.policy, approval.status === 'approved'
          ? formatApprovalBlocked('no_channel', denial, 'only the initiator confirmed; approval needs someone with authority')
          : unattended ? formatUnattendedReviewDenial(approval, denial) : formatApprovalDenial(approval, denial), causedBy);
      }
    }

    if (!humanOnly && highRisk === 'outbound' && this.#leakInspector) {
      // #727 M3.4: messages to other conversations go through the same leak check as replies.
      effectiveInput = this.#leakInspector.inspectArguments(effectiveInput).input;
    }

    if (tool.readOnly !== true && tool.source !== RUNTIME_CONTROL_TOOL_SOURCE && currentTurnAllowance()?.takeSideEffect() === false) {
      return this.#deny(name, toolUseId, 'allowance', 'The caller of this turn granted no further tool calls with side effects', causedBy);
    }

    // Keep the policy-approved identity even if a tool mutates its input while executing.
    const fileChange = (name === 'write_file' || name === 'edit_file') && typeof effectiveInput.file_path === 'string'
      ? Object.freeze({ path: effectiveInput.file_path })
      : undefined;
    const startedAt = Date.now();
    try {
      const effects = this.turn.ports.operationEvidence?.started({
        turnId: this.turn.identity.turnId, toolUseId, toolName: tool.name, readOnly: tool.readOnly === true,
      });
      // ADR 0067 D2.1: `schedule_add` / `schedule_preview` read this turn's provenance while they run.
      const invocation = { ...toolInvocationFromTurn(this.turn), ...(effects ? { effects } : {}) };
      const execution = runWithTurnProvenance(this.provenance, async () => tool.execute(effectiveInput, invocation));
      const output = await racePromiseWithAbort(execution, this.turn.signal);
      // #1250: a tool that returned `{ error }` (or an MCP `isError` result) failed, even though it did not throw.
      const errorResult = toolErrorResultMessage(output);
      this.#observeOutput(tool, effectiveInput, output, errorResult !== undefined);
      const durationMs = Date.now() - startedAt;
      if (errorResult !== undefined) {
        const redacted = logToolErrorResult(name, errorResult);
        await this.#append({ type: 'tool_failed', toolName: name, toolUseId, error: redacted, durationMs }, causedBy);
        if (this.turn.signal.aborted) return this.#cancelledOutcome();
        return Object.freeze({ status: 'failed', error: errorResult, retryable: false, sideEffect: tool.readOnly !== true,
          reported: true, output });
      }
      // A tool that ignores cancellation may already have committed side effects.
      // Record its real settlement so the audit trail never invites an unsafe retry.
      await this.#append({ type: 'tool_result', toolName: name, output, durationMs, toolUseId,
        ...(fileChange ? { fileChange } : {}) }, causedBy);
      if (this.turn.signal.aborted) return this.#cancelledOutcome();
      return Object.freeze({ status: 'completed', output, durationMs });
    } catch (error) {
      if (error instanceof TurnJournalCommitError) throw error;
      const durationMs = Date.now() - startedAt;
      if (this.turn.signal.aborted) return this.#cancel(name, toolUseId, durationMs, causedBy);
      if (error instanceof NetworkAccessDeniedError || error instanceof McpPermitDeniedError) {
        return this.#deny(name, toolUseId, error.policy, error.message, causedBy);
      }
      // Any code can construct a DOMException named AbortError / TimeoutError with arbitrary text, so the
      // model sees a fixed message for those instead of a text that is exempt from provenance (#1250 F8).
      const message = isAbortOrTimeoutDomException(error)
        ? (error.name === 'TimeoutError' ? 'Tool call timed out.' : 'Tool call was aborted.')
        : error instanceof Error ? error.message : String(error);
      // #1250 F8: the error text goes to the model as this call's result, so it is a source like any output.
      this.#observeFailure(tool, error);
      await this.#append({ type: 'tool_failed', toolName: name, toolUseId, error: message, durationMs }, causedBy);
      return Object.freeze({ status: 'failed', error: message, retryable: false, sideEffect: tool.readOnly !== true });
    }
  }

  /** Unattended turns and turns without an approval surface cannot ask anyone (#1250: kept apart for the model). */
  #approvalBlocked(purpose: 'authorization' | 'intent'): ApprovalBlockReason | undefined {
    if (this.turn.policy.unattended) {
      // #1250 b33: under `execApprovalMode: auto` the automatic reviewer settles authorization requests of
      // unattended turns. An intent confirmation needs the initiator, who is not here, so it stays blocked.
      return purpose === 'authorization' && isApprovalPortAvailable(this.turn.ports.unattendedReview, 'authorization')
        ? undefined : 'unattended';
    }
    return isApprovalPortAvailable(this.turn.ports.approval, purpose) ? undefined : 'no_channel';
  }

  /** The port that settles an approval request of this turn (checked by {@link #approvalBlocked} first). */
  #approvalChannel(): ApprovalPort | undefined {
    return this.turn.policy.unattended ? this.turn.ports.unattendedReview : this.turn.ports.approval;
  }

  /** Ordinary and provenance prompts are audited like hard-gate cards (`tool_approval`, channel `turn_prompt`). */
  #auditApproval(
    toolName: string,
    policy: string,
    purpose: 'authorization' | 'intent',
    outcome: ApprovalOutcome | Readonly<{ status: 'unavailable'; reason: string }>,
    explanation?: ProvenanceAuditExplanation,
  ): void {
    const sink = this.#decisionAudit;
    if (!sink) return;
    const location = hardGateLocation(this.turn);
    const [outcomeKind, reasonCode] = outcome.status === 'approved'
      ? ['allow', 'tool_approval_approved'] as const
      : outcome.status === 'timed_out'
        ? ['deny', 'tool_approval_timeout'] as const
        : outcome.status === 'denied'
          ? ['deny', 'tool_approval_denied'] as const
          : ['deny', 'tool_approval_unavailable'] as const;
    try {
      const result = sink.record({
        turnId: this.turn.identity.turnId,
        instanceId: location.instanceId,
        platform: location.platform,
        sceneId: location.sceneId,
        userId: location.userId ?? null,
        kind: 'tool_approval',
        outcome: outcomeKind,
        reasonCode,
        ...(outcome.status === 'unavailable' ? { reasonDetail: outcome.reason } : {}),
        payload: {
          tool: toolName,
          policy,
          purpose,
          channel: 'turn_prompt',
          ...(outcome.status === 'approved' ? { decision: outcome.decision, ...(outcome.scope ? { scope: outcome.scope } : {}) } : {}),
          ...(outcome.status === 'denied' ? { by: outcome.by } : {}),
          // #1250 high-risk-rules-explain: metadata only (rule id, level, source kinds), never source content.
          ...(explanation ? {
            rule: highRiskRuleId(explanation.rule),
            confirmLevel: explanation.rule.level,
            sourceKinds: [...provenanceSourceKinds(explanation.sources)],
          } : {}),
        },
        actor: 'system',
      });
      if (result && typeof (result as Promise<unknown>).catch === 'function') (result as Promise<unknown>).catch(() => undefined);
    } catch {
      // Auditing never decides: a failed write does not change the approval outcome.
    }
  }

  /** Records where the result came from, and which parts are another session's memory. */
  #observeOutput(tool: ToolCapability, input: Readonly<Record<string, unknown>>, output: unknown, reportedError = false): void {
    // An inert shell command (`echo noop`, `true`) only prints the model's own text: not a source.
    const source = shellCommandEffect(tool.name, input) === 'inert' ? 'none' : classifyToolOutput(tool, this.#guard);
    // #1250 b98: a reported failure of a tool tagged `untrusted_failure` counts though its results do not.
    if (source !== 'none' || (reportedError && classifyToolFailure(tool, this.#guard) === 'external')) {
      // #1250 F8: a reported failure (`{ error }`, MCP `isError`) may quote upstream text, as a thrown error does.
      const trusted = source === 'trusted' && !reportedError;
      this.provenance.record({ kind: 'tool_result', toolName: tool.name, ...(trusted ? { trusted: true } : {}),
        ...(tool.mcpServer !== undefined ? { mcpServer: tool.mcpServer } : {}) });
    }
    if (this.#leakInspector && readsOtherSessionMemory(input, this.turn.session.key)) {
      this.#leakInspector.protectOtherSessionMemory(collectText(output));
    }
  }

  /**
   * #1250 F8 (ADR 0067 D1): a thrown error's text reaches the model like a result, and often quotes the
   * other side (an HTTP reason phrase, a JSON-RPC error message, an upstream API's text). A tool whose output
   * counts therefore records the failure as external content, even one whose results count as trusted
   * first-party output, and so does a tool tagged `untrusted_failure` whose results are trusted output
   * (#1250 b98, `classifyToolFailure`). Errors the harness wrote itself (cancellation, local policy
   * refusals) are not sources.
   */
  #observeFailure(tool: ToolCapability, error: unknown): void {
    if (isHarnessGeneratedError(error)) return;
    if (classifyToolFailure(tool, this.#guard) === 'none') return;
    this.provenance.record({ kind: 'tool_result', toolName: tool.name,
      ...(tool.mcpServer !== undefined ? { mcpServer: tool.mcpServer } : {}) });
  }

  async #deny(toolName: string, toolUseId: string, policy: string, reason: string, causedBy?: ToolExecutionCause): Promise<TurnToolOutcome> {
    await this.#append({ type: 'tool_denied', toolName, toolUseId, policy, reason }, causedBy);
    // #1250: unknown tools changed nothing; a known tool not declared read-only would have written.
    const tool = this.#tools.get(toolName);
    return Object.freeze({ status: 'denied', policy, reason, sideEffect: tool !== undefined && tool.readOnly !== true });
  }

  async #cancel(toolName: string, toolUseId: string, durationMs: number, causedBy?: ToolExecutionCause): Promise<TurnToolOutcome> {
    const outcome = this.#cancelledOutcome();
    await this.#append({ type: 'tool_cancelled', toolName, toolUseId, reason: outcome.reason, durationMs }, causedBy);
    return outcome;
  }

  #cancelledOutcome(): Extract<TurnToolOutcome, { status: 'cancelled' }> {
    const reason = this.turn.signal.reason instanceof Error
      ? this.turn.signal.reason.message
      : String(this.turn.signal.reason ?? 'turn cancelled');
    return Object.freeze({ status: 'cancelled', reason });
  }

  async #append(event: ToolJournalEvent, causedBy?: ToolExecutionCause): Promise<void> {
    try {
      await this.turn.ports.journal.append(causedBy ? { ...event, causedBy } : event);
    } catch (error) {
      throw new TurnJournalCommitError(error);
    }
  }
}

/** Errors whose text the harness wrote itself: cancellation, timeouts and local refusals (#1250 F8). */
function isAbortOrTimeoutDomException(error: unknown): error is DOMException {
  return error instanceof DOMException && (error.name === 'AbortError' || error.name === 'TimeoutError');
}

function isHarnessGeneratedError(error: unknown): boolean {
  if (error instanceof DOMException) return isAbortOrTimeoutDomException(error);
  return error instanceof TurnCancelledError
    || error instanceof TurnSupersededError
    || error instanceof TriggerCancelledError
    || error instanceof TriggerTimeoutError
    || error instanceof PromptAccessDeniedError
    || error instanceof ToolApprovalQueueClosedError
    || error instanceof ControlBlockedOutboundError
    || error instanceof UnconfirmedMessageAliasError;
}

/** IM turns record where the dangerous call came from so the IM approval channel can deliver and guard it. */
function hardGateOrigin(turn: TurnIngress): { origin?: ToolApprovalOrigin } {
  if (turn.origin.kind !== 'im' || !turn.origin.endpoint) return {};
  return {
    origin: {
      platform: turn.origin.platform,
      endpointKey: turn.origin.endpoint,
      scope: turn.origin.scope,
      sceneId: turn.origin.sceneId,
    },
  };
}

function hardGateLocation(turn: TurnIngress): ToolHardGateLocation {
  if (turn.origin.kind === 'im') {
    return {
      instanceId: turn.origin.endpoint || turn.identity.rootId,
      platform: turn.origin.platform,
      sceneId: `${turn.origin.scope}:${turn.origin.sceneId}`,
      userId: turn.principal.subjectId,
    };
  }
  return {
    instanceId: turn.identity.rootId,
    platform: turn.origin.kind,
    sceneId: turn.session.key,
    userId: turn.principal.subjectId,
  };
}

/** #1250 high-risk-rules-explain: field labels of the approval question, in the turn's display language. */
const approvalQuestionMessages = createTranslator({ "zh-CN": localeZhCN.tool["turn-tool-runtime"], en: localeEn.tool["turn-tool-runtime"] });

function formatApprovalQuestion(
  toolName: string,
  reason: string,
  input: Readonly<Record<string, unknown>>,
  humanOnly: boolean,
  tool?: ApprovalActionTool,
  locale?: Locale,
  /** The provenance card's reason, written by the harness (`formatProvenanceCardReason`); kept as Markdown. */
  harnessReason = false,
): string {
  const label = (key: Parameters<ReturnType<typeof approvalQuestionMessages>>[0], value: string) => approvalQuestionMessages(locale)(key, { value });
  const command = typeof input.command === 'string' ? redactSecretText(input.command.trim()) : '';
  // Paths are masked like the command: the model chose them as well.
  const cwd = typeof input.cwd === 'string' ? redactSecretText(input.cwd.trim()) : '';
  const rawPath = ['file_path', 'path'].map((key) => input[key]).find((value) => typeof value === 'string') as string | undefined;
  const path = rawPath === undefined ? undefined : redactSecretText(rawPath);
  // #1250 b102: the card is Markdown. Values the harness did not write (the command, paths and arguments the
  // model chose, a policy reason that quotes them) are shown literally, one inline code span per line.
  return [
    // #1250 b100: an MCP tool's description is upstream text; the first line says so (one line, capped).
    describeApprovalAction(tool ?? { name: toolName }, locale),
    command ? label('command', markdownLiteralLines(command)) : undefined,
    cwd ? label('cwd', markdownLiteral(cwd)) : undefined,
    path ? label('path', markdownLiteral(path)) : undefined,
    humanOnly || (!command && !path && Object.keys(input).length > 0)
      ? label('args', markdownLiteral(stableApprovalValue(redactApprovalDisplay(input))))
      : undefined,
    // #1250 review: policy reasons can quote the raw command (exec-policy); mask secrets like the arguments.
    reason.startsWith('tool approval policy is ') ? undefined
      : label('risk', harnessReason ? redactSecretText(reason) : markdownLiteralLines(redactSecretText(reason))),
  ].filter((line): line is string => Boolean(line)).join('\n');
}

const SESSION_MEMORY_PATH = /(?:^|[\\/])data[\\/]memory[\\/]sessions[\\/]([^\\/]+)/;

/** True when a file tool's path points into a different session's memory directory. */
function readsOtherSessionMemory(input: Readonly<Record<string, unknown>>, sessionKey: string): boolean {
  const path = ['file_path', 'path', 'filePath'].map((key) => input[key]).find((value) => typeof value === 'string') as string | undefined;
  const match = path ? SESSION_MEMORY_PATH.exec(path) : null;
  return match !== null && match[1] !== safeSessionKey(sessionKey);
}

/** Every string inside a tool output, one per line (file tools may return structured results). */
function collectText(value: unknown, depth = 0): string {
  if (typeof value === 'string') return value;
  if (depth > 4 || value === null || typeof value !== 'object') return '';
  const entries = Array.isArray(value) ? value : Object.values(value as Record<string, unknown>);
  return entries.map((entry) => collectText(entry, depth + 1)).filter(Boolean).join('\n');
}

function approvalScopeKey(toolName: string, input: Readonly<Record<string, unknown>>): string {
  return `${toolName}:${stableApprovalValue(input)}`;
}

function stableApprovalValue(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableApprovalValue).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${stableApprovalValue(entry)}`)
      .join(',')}}`;
  }
  if (typeof value === 'undefined') return 'undefined';
  try { return JSON.stringify(value); } catch { return String(value); }
}

/** Adapts canonical capability execution to the full AgentCore seam. */
export class TurnToolExecutionAuthority implements ToolExecutionAuthority {
  readonly #runtime: TurnToolRuntime;

  constructor(runtime: TurnToolRuntime) {
    this.#runtime = runtime;
  }

  execute(
    tool: AgentTool,
    input: Readonly<Record<string, unknown>>,
    toolUseId: string,
    cause?: ToolExecutionCause,
  ) {
    return this.#runtime.execute(tool.name, input, toolUseId, cause);
  }
}

const TOOL_ABORT_GRACE_MS = 5_000;

/**
 * Allows a tool that ignores cancellation a short grace period after `signal` aborts to finish
 * and record its real side-effect settlement, while guaranteeing a genuinely hung tool cannot
 * permanently lock the session lane or leak `SnapshotLease`.
 */
function racePromiseWithAbort<T>(work: Promise<T>, signal: AbortSignal, graceMs = TOOL_ABORT_GRACE_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    let graceTimer: NodeJS.Timeout | undefined;
    const cleanup = () => {
      signal.removeEventListener('abort', onAbort);
      if (graceTimer) clearTimeout(graceTimer);
    };
    const armGrace = () => {
      if (settled || graceTimer) return;
      graceTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        // Prevent late unhandled rejections if a hung tool eventually fails after detachment.
        void work.catch(() => undefined);
        reject(signal.reason ?? new DOMException('Tool call was aborted.', 'AbortError'));
      }, graceMs);
      graceTimer.unref?.();
    };
    const onAbort = () => armGrace();
    if (signal.aborted) {
      armGrace();
    } else {
      signal.addEventListener('abort', onAbort, { once: true });
    }
    work.then(
      (value) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      },
      (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      },
    );
  });
}

function freezeToolExecutionCause(cause?: ToolExecutionCause): ToolExecutionCause | undefined {
  if (!cause?.principal && !cause?.turn) return undefined;
  return Object.freeze({
    ...(cause.principal ? {
      principal: Object.freeze({
        ...cause.principal,
        ...(cause.principal.roles ? { roles: Object.freeze([...cause.principal.roles]) } : {}),
      }),
    } : {}),
    ...(cause.turn ? { turn: Object.freeze({ ...cause.turn }) } : {}),
  });
}
