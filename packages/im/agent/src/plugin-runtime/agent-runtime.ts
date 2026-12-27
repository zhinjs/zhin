import { randomUUID } from 'node:crypto';
import { agentOperationResourcesToken, createAgentOperationFactory } from './operation-resources.js';
import { conversationSpendTarget, runWithSpendTarget } from '../spend/target.js';
import { TurnAllowance, runWithTurnAllowance } from '../turn/turn-allowance.js';
import { scopeHas } from '@zhin.js/harness';
import { isTurnTerminalEvent, type TurnEvent } from '../event/turn-event.js';
import { hostProtectedPathsToken, type HostProtectedPaths } from '../security/host-config-paths.js';
import { AgentUsageCollector, agentUsageStoreToken, type AgentUsageStore } from '../security/usage-store.js';
import { escapeLogText, formatCompact, getLogger } from '@zhin.js/logger';
import { logTurnUsage, type UsageLogContext } from '../trace/turn-usage-log.js';
import { readLeasedRootResource, createToken, type PluginId, type SnapshotLease, type SnapshotReader } from '@zhin.js/kernel';
import { applyTurnTrust } from '../security/trust-level.js';
import type { JournalStore } from '@zhin.js/ai/journal-store';
import { PersistentTurnJournal } from '../journal/persistent-turn-journal.js';
import { recordFinalReply, type TurnDeliveryStore } from '../journal/turn-delivery.js';
import { TurnTraceCollector, type TurnTrace } from '../trace/turn-trace.js';
import { createTracingJournal, registerTurnTrace } from '../trace/turn-trace-registry.js';
import { createJournalFeed } from '../turn/journal-feed.js';
import type { TurnTraceStore } from '../trace/turn-trace-store.js';
import { executeAgentTurn, type TurnEventObserver } from '../turn/execute-agent-turn.js';
import {
  createTurnIngress,
  type TurnOutcome,
  type TurnRequest,
} from '../turn/turn-ingress.js';
import {
  CapabilityIngress,
  resolvePermissionHost,
  type AgentCapabilities,
  type ToolCapability,
} from './capability-ingress.js';
import { assertMcpToolStillPermitted, filterMcpToolsForTurn, withheldMcpToolCatalog } from './mcp-tool-access.js';
import { resolveMcpToolPermit, type McpBindingPermits } from './mcp-tool-permit.js';
import type { PermissionHost } from '@zhin.js/permission';
import { TurnToolRuntime, type TurnToolOutcome } from '../tool/turn-tool-runtime.js';
import { requireToolInputSchema, type ToolDescriptor, type ToolInvocationContext } from '@zhin.js/tool';
import type { ResolvedAgentBinding } from '../config/types.js';
import { turnModelPortToken } from '../model-runtime/turn-resource.js';
import { traceModelFallback, traceModelFallbackSkip, traceModelSelection, turnUsageTarget } from '../model-runtime/purpose-fallback.js';
import { specialistModelKey } from './inference/targets.js';
import type { ModelExecutionScope } from '../model-runtime/types.js';
import { runWithAgentTurnConfiguration } from '../turn/agent-turn-context.js';
import { TurnSupersededError } from '../turn/prompt-controller.js';
import { createConversationReferenceCapability } from '../tool/conversation-reference-tool.js';
import { drainAgentTurnDecisionObservations, getAgentTurnInferenceSnapshot, runWithAgentDecisionTurn } from './decision-runtime.js';
import type { AgentDecisionRuntime } from '../decision/types.js';
import type { ChatRole } from '@zhin.js/core';
import type { ScheduleJobCreator, ScheduleJobProvenance } from '../assistant/types.js';
import { createScheduleSecurityContext } from '../schedule-domain/security-harness.js';
import type { ApprovalPort } from '../session/approval-port.js';
import type { InjectionGuardConfig } from '../security/provenance.js';
import type { ToolHardGateConfig } from '../security/tool-hard-gate.js';
import { createScheduleCapabilityPlan } from './schedule-capability-plan.js';
import { scheduleTurnExecutionProfile } from './host/schedule-turn-profile.js';

abstract class SnapshotAttachedRuntime {
  protected snapshots?: SnapshotReader;

  attach(snapshots: SnapshotReader): void {
    if (this.snapshots && this.snapshots !== snapshots) {
      throw new Error(`${this.constructor.name} is already attached to another Root`);
    }
    this.snapshots = snapshots;
  }

  protected requireSnapshots(): SnapshotReader {
    if (!this.snapshots) throw new Error(`${this.constructor.name} is not attached to a Root`);
    return this.snapshots;
  }
}

export const turnJournalStoreToken = createToken<JournalStore>(
  'zhin.agent.turn-journal-store',
  'Durable Agent turn event journal store',
);

export interface ExternalToolCapability extends ToolDescriptor {
  execute(input: Readonly<Record<string, unknown>>, toolUseId: string): Promise<TurnToolOutcome>;
}

/** Canonical fixed-generation execution authority for external tool protocols. */
export class ToolIngressRuntime extends SnapshotAttachedRuntime {
  readonly #ingress = new CapabilityIngress();

  async withTools<TResult>(
    owner: PluginId,
    request: TurnRequest,
    operation: (tools: readonly ExternalToolCapability[]) => TResult | Promise<TResult>,
  ): Promise<TResult> {
    const lease = this.requireSnapshots().acquire();
    let active = true;
    try {
      const capabilities = await this.#ingress.read({ snapshot: lease.value, owner, isActive: () => active, turn: request,
        operation: createAgentOperationFactory({ lease, snapshots: this.requireSnapshots(), request, signal: request.signal,
          port: readLeasedRootResource(this.requireSnapshots(), lease, agentOperationResourcesToken), isActive: () => active }) });
      let invocationSequence = 0;
      const tools = Object.freeze(capabilities.tools
        .filter((tool) => !tool.hidden)
        .map(({ execute: _execute, ...descriptor }) => Object.freeze({
          ...descriptor,
          execute: async (input: Readonly<Record<string, unknown>>, toolUseId: string) => {
            if (!active) throw new Error('External Tool capability scope has ended');
            invocationSequence += 1;
            const invocationRequest: TurnRequest = {
              ...request,
              identity: {
                traceId: request.identity.traceId,
                turnId: `${request.identity.turnId}:${invocationSequence}`,
              },
            };
            const turn = createIngressTurn(lease.value, invocationRequest, capabilities);
            const runtime = new TurnToolRuntime(turn, capabilities.tools);
            const outcome = await runtime.execute(descriptor.name, input, toolUseId);
            await appendExternalToolTerminal(turn, outcome);
            return outcome;
          },
        })));
      return await operation(tools);
    } finally {
      active = false;
      lease.release();
    }
  }
}

async function appendExternalToolTerminal(
  turn: import('../turn/turn-ingress.js').TurnIngress,
  outcome: TurnToolOutcome,
): Promise<void> {
  if (outcome.status === 'completed') {
    await turn.ports.journal.append({
      type: 'turn_end',
      output: [],
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    });
    return;
  }
  if (outcome.status === 'cancelled') {
    await turn.ports.journal.append({
      type: 'turn_cancelled',
      code: 'cancelled',
      reason: outcome.reason,
    });
    return;
  }
  const message = outcome.status === 'failed' ? outcome.error : outcome.reason;
  await turn.ports.journal.append({
    type: 'error',
    error: new Error(message),
    recoverable: false,
  });
}

/** Single Agent execution authority: snapshot + capabilities + terminal algebra. */
export interface AgentTurnExecutionContext {
  readonly decision?: AgentDecisionRuntime;
  readonly turn: import('../turn/turn-ingress.js').TurnIngress;
  readonly capabilities: Omit<AgentCapabilities, 'tools'> & {
    readonly tools: readonly ToolDescriptor[];
  };
  readonly tools: TurnToolRuntime;
  /** Executable descriptors bound to the same active generation lease. */
  readonly toolCapabilities: readonly ToolCapability[];
  readonly selection: AgentCapabilitySelection;
  /** Signals that this ingress has reached the ordered PromptController boundary. */
  readonly admit?: () => void;
}

/** Root-owned serialization authority shared by every Agent generation. */
export class AgentTurnCoordinator {
  readonly #tails = new Map<string, Promise<void>>();
  readonly #admissions = new Map<string, Promise<void>>();
  readonly #active = new Map<string, AbortController>();

  async run<TResult>(
    sessionKey: string,
    signal: AbortSignal,
    operation: () => Promise<TResult>,
  ): Promise<TResult> {
    const previous = this.#tails.get(sessionKey) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => { release = resolve; });
    const tail = previous.catch(() => undefined).then(() => current);
    this.#tails.set(sessionKey, tail);
    try {
      await waitForTurn(previous.catch(() => undefined), signal);
      return await operation();
    } finally {
      release();
      if (this.#tails.get(sessionKey) === tail) this.#tails.delete(sessionKey);
    }
  }

  async runIntent<TResult>(
    sessionKey: string,
    signal: AbortSignal,
    intent: import('../turn/turn-ingress.js').TurnIntent,
    _principal: import('../turn/turn-ingress.js').TurnPrincipal,
    operation: (admit: () => void, signal: AbortSignal) => Promise<TResult>,
  ): Promise<TResult> {
    const previous = this.#tails.get(sessionKey) ?? Promise.resolve();
    const previousAdmission = this.#admissions.get(sessionKey);
    let admit!: () => void;
    let complete!: () => void;
    const admitted = new Promise<void>((resolve) => { admit = once(resolve); });
    const completed = new Promise<void>((resolve) => { complete = once(resolve); });
    const cumulative = Promise.all([previous.catch(() => undefined), completed]).then(() => undefined);
    const controller = new AbortController();
    const abortFromCaller = () => controller.abort(signal.reason);
    if (signal.aborted) abortFromCaller();
    else signal.addEventListener('abort', abortFromCaller, { once: true });
    this.#tails.set(sessionKey, cumulative);
    void cumulative.finally(() => {
      if (this.#tails.get(sessionKey) === cumulative) this.#tails.delete(sessionKey);
    });
    try {
      if (intent.kind === 'new') {
        await waitForTurn(previous.catch(() => undefined), signal);
        this.#admissions.set(sessionKey, admitted);
        this.#active.set(sessionKey, controller);
      } else if (intent.kind === 'supersede') {
        const activeAdmission = this.#admissions.get(sessionKey) ?? previousAdmission;
        await waitForAdmission(activeAdmission, signal);
        this.#active.get(sessionKey)?.abort(new TurnSupersededError(sessionKey));
        await waitForTurn(previous.catch(() => undefined), signal);
        this.#admissions.set(sessionKey, admitted);
        this.#active.set(sessionKey, controller);
      } else {
        const activeAdmission = this.#admissions.get(sessionKey) ?? previousAdmission;
        this.#admissions.set(sessionKey, admitted);
        await waitForAdmission(activeAdmission, signal);
      }
      return await operation(admit, controller.signal);
    } finally {
      signal.removeEventListener('abort', abortFromCaller);
      admit();
      complete();
      if (this.#active.get(sessionKey) === controller) this.#active.delete(sessionKey);
      if (this.#admissions.get(sessionKey) === admitted) this.#admissions.delete(sessionKey);
    }
  }
}

export type AgentTurnExecutor = (
  context: AgentTurnExecutionContext,
) => AsyncGenerator<
  import('../event/turn-event.js').TurnEvent,
  import('../turn/execute-agent-turn.js').TurnTerminalProjection | void
>;

/** Generation-owned complete Turn engine resolved from the held snapshot. */
export interface AgentTurnEngine {
  run: AgentTurnExecutor;
}

export const agentTurnEngineToken = createToken<AgentTurnEngine>(
  'zhin.agent.turn-engine',
  'Complete Agent Turn engine owned by one Root generation',
);

export interface AgentRuntimeOptions {
  /** Root-owned queue shared by every AgentRuntime generation of that Root. */
  readonly coordinator: AgentTurnCoordinator;
  /** Where finished TurnTraces go (`zhin trace`). Omit to disable tracing. */
  readonly turnTraceStore?: TurnTraceStore;
}

export interface AgentCapabilitySelection {
  /** Immutable model/provider binding selected for this turn. */
  readonly binding: ResolvedAgentBinding;
  /** Binding-local MCP names. Empty means no MCP capability is exposed. */
  readonly mcpServers: readonly string[];
  /**
   * ADR 0065: per-server tool permits for this turn; defaults to `binding.mcpPermits`. A server
   * without an entry uses the D3 defaults (read-only tools for everyone, the rest owner@global).
   */
  readonly mcpPermits?: McpBindingPermits;
  /** Optional owner-visible specialist selected by the ingress router. */
  readonly agent?: string;
}

export class AgentRuntime extends SnapshotAttachedRuntime {
  readonly #ingress = new CapabilityIngress();
  readonly #logger = getLogger('AgentRuntime');
  readonly #usageLogger = getLogger('ai.usage');

  #usageStoreMissingWarned = false;

  constructor(private readonly options: AgentRuntimeOptions) {
    super();
  }

  /** Once per runtime: structured usage rows are not written for this Root (#1250 usage-store-never-written). */
  #warnUsageStoreMissing(): void {
    if (this.#usageStoreMissingWarned) return;
    this.#usageStoreMissingWarned = true;
    try {
      this.#usageLogger.warn(formatCompact({ op: 'usage_store', status: 'unavailable',
        detail: '本实例没有结构化用量存储，agent_usage_turns / agent_usage_calls 不会写入（需要 SQLite、MySQL 或 PostgreSQL 数据库；用量仍写入 ai.usage 日志与 trace）' }));
    } catch { /* Diagnostic only. */ }
  }

  /**
   * #1250 第 84 批: true only for a lease the SnapshotStore this runtime is attached to issued (the
   * Root's real store). The ingress route checks the dispatch lease a management command hands it, so
   * a lease from anywhere else is refused even if it reached the command.
   */
  ownsLease(lease: SnapshotLease): boolean {
    return this.snapshots?.owns(lease) === true;
  }

  async execute(
    owner: PluginId,
    request: TurnRequest,
    selection: AgentCapabilitySelection,
    observe?: TurnEventObserver,
  ): Promise<TurnOutcome> {
    const lease = this.requireSnapshots().acquire();
    try {
      return await this.executeLeased(lease, owner, request, selection, observe);
    } finally {
      lease.release();
    }
  }

  /**
   * Invokes a registered tool directly without invoking an LLM (used by deterministic `tool`
   * schedule actions). Runs under a fixed generation lease and respects TurnToolRuntime safety.
   */
  async invokeToolDirect(
    owner: PluginId,
    toolName: string,
    args: Record<string, unknown>,
    options: Readonly<{
      jobId: string;
      locale?: import('@zhin.js/kernel').Locale;
      signal?: AbortSignal;
      workspaceRoot: string;
      createdBy?: Readonly<{
        userId: string;
        name?: string;
        roles: readonly string[];
        chat?: ScheduleJobCreator['chat'];
      }>;
      provenance?: ScheduleJobProvenance;
      security?: Readonly<{
        execPreset?: 'readonly' | 'network';
        allowedDomains?: readonly string[];
      }>;
      unattendedReview?: ApprovalPort;
      injectionGuard?: InjectionGuardConfig;
      hardGate?: ToolHardGateConfig;
      allowedTools?: readonly string[];
    }>,
  ): Promise<{ ok: boolean; output?: unknown; error?: string }> {
    const snapshots = this.requireSnapshots();
    const lease = snapshots.acquire();
    try {
      const turnId = randomUUID();
      const signal = options.signal ?? new AbortController().signal;
      const security = createScheduleSecurityContext(
        options.security?.execPreset ?? 'readonly',
        [...(options.security?.allowedDomains ?? [])],
      );
      const createdBy = normalizeDirectScheduleCreator(options.createdBy);
      const request: TurnRequest = {
        identity: { traceId: turnId, turnId },
        origin: { kind: 'schedule', jobId: options.jobId },
        intent: { kind: 'new' },
        principal: {
          subjectId: options.createdBy?.userId ?? 'schedule',
          ...(options.createdBy?.name ? { displayName: options.createdBy.name } : {}),
          roles: [...(options.createdBy?.roles ?? [])],
        },
        input: { text: '', locale: options.locale },
        session: { key: `schedule:${options.jobId}` },
        policy: {
          permissions: [],
          unattended: true,
          network: {
            enabled: true,
            httpsOnly: true,
            allowedDomains: [...security.allowedDomains],
          },
          shell: { preset: security.execPreset },
          filesystem: { workspaceRoot: options.workspaceRoot },
        },
        execution: scheduleTurnExecutionProfile({
          executionPlan: { prompt: '', tools: [toolName], confirmed: true },
          createdBy,
          ...(options.provenance ? { provenance: options.provenance } : {}),
          preview: false,
          security,
        }),
        signal,
        ports: {
          ...(options.unattendedReview ? { unattendedReview: options.unattendedReview } : {}),
        },
      };
      if (options.allowedTools && !options.allowedTools.includes(toolName)) {
        return { ok: false, error: `工具不在允许执行列表中: ${toolName}` };
      }
      const discovered = await this.#ingress.read({
        snapshot: lease.value,
        owner,
        isActive: () => lease.active,
        turn: request,
        operation: createAgentOperationFactory({
          lease,
          snapshots,
          request,
          signal,
          port: readLeasedRootResource(snapshots, lease, agentOperationResourcesToken),
          isActive: () => lease.active,
        }),
      });
      const trust = applyTurnTrust(request, discovered.tools);
      const plan = createScheduleCapabilityPlan({
        prompt: '',
        executionPlan: { prompt: '', tools: [toolName], confirmed: true },
        tools: trust.tools,
        skills: discovered.skills,
      });
      const target = plan.capabilities.find(tool => tool.name === toolName);
      if (!target) {
        return { ok: false, error: `工具不存在或当前不可用: ${toolName}` };
      }
      const turnRequest = trust.restricted
        ? Object.freeze({ ...request, policy: trust.policy })
        : request;
      const capabilities = Object.freeze({
        ...discovered,
        tools: plan.capabilities,
      });
      const turn = createIngressTurn(lease.value, turnRequest, capabilities, undefined, undefined, []);
      const runtime = new TurnToolRuntime(turn, plan.capabilities, {
        ...(options.injectionGuard ? { injectionGuard: options.injectionGuard } : {}),
        ...(options.hardGate ? { hardGate: options.hardGate } : {}),
      });
      const outcome = await runtime.execute(toolName, args, randomUUID());
      if (outcome.status === 'completed') {
        return { ok: true, output: outcome.output };
      }
      if (outcome.status === 'denied') {
        return { ok: false, error: `工具调用被策略拒绝 (${outcome.policy}): ${outcome.reason}` };
      }
      if (outcome.status === 'cancelled') {
        return { ok: false, error: `工具调用已取消: ${outcome.reason}` };
      }
      return { ok: false, error: outcome.error };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    } finally {
      lease.release();
    }
  }

  /** Executes under the fixed-generation lease owned by the ingress operation. */
  async executeLeased(
    lease: SnapshotLease,
    owner: PluginId,
    request: TurnRequest,
    selection: AgentCapabilitySelection,
    observe?: TurnEventObserver,
  ): Promise<TurnOutcome> {
    const snapshots = this.requireSnapshots();
    if (!snapshots.owns(lease)) throw new Error('AgentRuntime rejected a lease owned by another Root');
    if (!lease.active) throw new Error('AgentRuntime requires an active generation lease');
    if (!request.intent) throw new TypeError('AgentRuntime requires an explicit Turn intent');
    const intent = request.intent;
    // Work a turn starts on its own operations (memory, reviews) is spent for the same chat.
    const origin = request.origin;
    const chat = origin.kind === 'im' && origin.conversation ? conversationSpendTarget(origin.conversation, origin.endpoint, origin.platform) : undefined;
    const budget = request.policy.allowance?.budget;
    const allowance = budget && new TurnAllowance(budget);
    const run = () => runWithSpendTarget(chat, () => this.options.coordinator.runIntent(
      request.session.key,
      request.signal,
      intent,
      request.principal,
      (admit, signal) => this.#executeLeased(
        lease,
        owner,
        { ...request, signal },
        selection,
        observe,
        admit,
        allowance,
      ),
    ));
    if (!allowance) return runWithTurnAllowance(undefined, run);
    try {
      const outcome = await runWithTurnAllowance(allowance, run);
      return Object.freeze({ ...outcome, allowanceUse: allowance.spent });
    } finally { allowance.close(); }
  }

  async #executeLeased(
    lease: SnapshotLease,
    owner: PluginId,
    request: TurnRequest,
    selection: AgentCapabilitySelection,
    observe?: TurnEventObserver,
    admit: () => void = () => undefined,
    allowance?: TurnAllowance,
  ): Promise<TurnOutcome> {
    let active = true;
    let models: ModelExecutionScope | undefined;
    let mediaPerception: import('../media/perception.js').MediaPerceptionPort | undefined;
    let usageStore: AgentUsageStore | undefined;
    const selected = { provider: '', model: '' };
    let usage: AgentUsageCollector | undefined;
    let usageStatus = 'failed';
    let activeTrace: TurnTraceCollector | undefined;
    let releaseTrace: (() => void) | undefined;
    let outcome: TurnOutcome | undefined;
    const logContext: UsageLogContext = {
      traceId: request.identity.traceId,
      scene: request.origin.kind === 'im' ? `${request.origin.platform}/${request.origin.scope}` : request.origin.kind,
      selectedModel: undefined,
    };
    try {
      if (!active) throw new Error('Agent generation operation is not active');
      // #1250 usage-store-never-written: the store is a Root-private resource. A generation snapshot's
      // resource map leaves Root-private bindings out, so it is read through the Root resolver; a lease
      // that is no longer readable fails here, inside the turn's error handling (trace finalized).
      usageStore = readLeasedRootResource(this.requireSnapshots(), lease, agentUsageStoreToken) as AgentUsageStore | undefined;
      if (!usageStore) this.#warnUsageStoreMissing();
      usage = usageStore ? new AgentUsageCollector(String(owner), request, selected) : undefined;
      const modelPort = readLeasedRootResource(this.requireSnapshots(), lease, turnModelPortToken);
      // A turn routed to a specialist runs on its `agent:<key>` purpose (#1250 agent-purpose-binding-ignored).
      const specialist = specialistModelKey(lease.value, selection.agent);
      models = await modelPort?.acquire({ request, binding: selection.binding, ...(specialist ? { agent: specialist } : {}),
        lease, snapshots: this.requireSnapshots(), inferenceSnapshot: getAgentTurnInferenceSnapshot(request.identity.turnId) });
      if (models) {
        mediaPerception = modelPort?.createPerception?.(models, request);
        // One provider id per request everywhere (trace, model_calls, ai.usage, usage rows): the service id (#1250).
        selected.provider = models.chat.binding.service.id;
        selected.model = models.chat.model.id;
        logContext.selectedModel = `${models.chat.binding.service.id}/${models.chat.model.id}`;
      }
      const discovered = await this.#ingress.read({ snapshot: lease.value, owner, isActive: () => active && lease.active,
        turn: request, selectedAgent: selection.agent,
        operation: createAgentOperationFactory({ lease, snapshots: this.requireSnapshots(), request, signal: request.signal,
          inferenceSnapshot: models?.inferenceSnapshot,
          port: readLeasedRootResource(this.requireSnapshots(), lease, agentOperationResourcesToken), isActive: () => active }),
      });
      const referenceCapability = createConversationReferenceCapability(owner, request);
      // ADR 0065 D4: MCP tools the sender's chat role may not use never enter the pool, so they are
      // absent from the model's list, discover / load_tool and alwaysLoaded. This runs before trust.
      const permissionHost = resolvePermissionHost(lease.value);
      const mcpAccess = await filterMcpToolsForTurn(
        await expandMcpTools(discovered, selection.mcpServers, {
          permits: selection.mcpPermits ?? selection.binding.mcpPermits,
          turn: request,
          host: permissionHost,
        }),
        request,
        permissionHost,
      );
      // #726: the initiator's trust level caps the turn (group members: no shell, writes or outbound).
      // A delegated turn (A2A) additionally gets no tool its caller did not grant.
      const grantedTools = request.policy.allowance?.tools;
      const allTools = [
        ...discovered.tools,
        ...(referenceCapability ? [referenceCapability] : []),
        ...mcpAccess.visible,
      ].filter(tool => !grantedTools || scopeHas(grantedTools, tool.name));
      const trust = applyTurnTrust(request, allTools);
      const capabilities = Object.freeze({
        ...discovered,
        tools: Object.freeze([...trust.tools]),
      });
      const turnRequest = trust.restricted
        ? Object.freeze({ ...request, policy: trust.policy })
        : request;
      const trace = this.options.turnTraceStore || this.#usageLogger.isLevelEnabled('info')
        ? new TurnTraceCollector({
          turnId: request.identity.turnId,
          sessionKey: request.session.key,
          origin: request.origin,
          maxRequestBytes: this.options.turnTraceStore?.maxBytes,
          principal: { ...request.principal, trustLevel: trust.level },
        })
        : undefined;
      releaseTrace = trace ? registerTurnTrace(trace, {
        // Background sub-agent turns can finish after this trace was saved (#1250).
        save: snapshot => { this.#persistTrace(snapshot); },
      }) : undefined;
      activeTrace = trace;
      if (trace && models) trace.note({ kind: 'model_selection', selection: traceModelSelection(models, specialist) });
      // #1250 chat-purpose-no-fallback: 「本轮由备用模型回答」 in the turn trace.
      // Usage rows record the Profile that actually answered.
      // #1250 fallback-skips-network-and-5xx: a model failure that did not switch, and why.
      if (trace) models?.observeModelFallbackSkipped?.(event => trace.note({ kind: 'model_fallback_skipped', skip: traceModelFallbackSkip(event) }));
      models?.observeModelFallback?.(event => {
        if (trace) trace.note({ kind: 'model_fallback', fallback: traceModelFallback(event) });
        const target = models && turnUsageTarget(models, event);
        if (target) {
          selected.provider = target.provider;
          selected.model = target.model;
          logContext.selectedModel = `${target.provider}/${target.model}`;
        }
      });
      const turn = createIngressTurn(lease.value, turnRequest, capabilities, trace, usage, mcpAccess.withheld);
      const catalog = Object.freeze({
        ...capabilities,
        tools: Object.freeze(capabilities.tools.map(({ execute: _execute, ...tool }) => Object.freeze(tool))),
      });
      const tools = new TurnToolRuntime(turn, capabilities.tools);
      const engine = resolveTurnEngine(lease.value);
      const disabled = Boolean(request.session.key.startsWith('workroom:') || request.input.metadata?.workroom
        || request.principal.roles.includes('workroom_assignment') || request.execution?.kind === 'schedule');
      outcome = await runWithAgentDecisionTurn({ snapshot: lease.value, turnId: request.identity.turnId, models, disabled, inferenceSnapshot: getAgentTurnInferenceSnapshot(request.identity.turnId) }, decision => runWithAgentTurnConfiguration(
        { activeBinding: selection.binding, models, mediaPerception,
          availableAgents: Object.freeze(capabilities.agents.map(agent => agent.name)) },
        () => executeAgentTurn(turn, async function* () {
          const stream = engine.run({
          turn,
          capabilities: catalog,
          tools,
          toolCapabilities: capabilities.tools,
          selection,
          decision,
          admit,
          });
          let settled = false;
          try {
            while (true) {
              const next = await stream.next();
              for (const observation of drainAgentTurnDecisionObservations()) {
                yield { type: 'decision_evaluation', ...observation };
              }
              if (next.done) return next.value;
              const event = allowance ? allowanceTerminal(next.value, allowance) : next.value;
              settled ||= isTurnTerminalEvent(event);
              yield event;
            }
          } catch (error) {
            // A later engine failure must not erase already completed decisions.
            for (const observation of drainAgentTurnDecisionObservations()) {
              yield { type: 'decision_evaluation', ...observation };
            }
            if (allowance?.refused && !settled && !turn.signal.aborted) {
              yield allowanceTerminal({ type: 'error', error: error instanceof Error ? error : new Error(String(error)), recoverable: false }, allowance);
              return undefined;
            }
            throw error;
          } finally {
            await stream.return(undefined);
          }
        }, observe),
      ));
      usageStatus = outcome.status;
      return outcome;
    } catch (error) {
      usageStatus = request.signal.aborted ? 'cancelled' : 'failed';
      if (!activeTrace && this.#usageLogger.isLevelEnabled('info')) {
        activeTrace = new TurnTraceCollector({ turnId: request.identity.turnId, sessionKey: request.session.key });
      }
      activeTrace?.finalize({ status: request.signal.aborted ? 'cancelled' : 'failed' });
      throw error;
    } finally {
      active = false;
      try { await models?.release(); }
      catch {
        // Resource cleanup cannot turn an already delivered reply into a retryable failure.
        try { this.#usageLogger.error(formatCompact({ op: 'model_resource_release', status: 'failed' })); } catch { /* Diagnostic only. */ }
      }
      releaseTrace?.();
      if (activeTrace) this.#saveTrace(activeTrace, { ...logContext, status: outcome?.status });
      if (usage && usageStore) {
        try { await usageStore.save(usage.finish(usageStatus)); }
        catch {
          // No model response, prompt or database error text enters this diagnostic.
          try { this.#usageLogger.error(formatCompact({ op: 'usage_persist', status: 'failed', detail: '本轮用量未写入数据库' })); } catch { /* Transport failure cannot change delivery. */ }
        }
      }
    }
  }

  #saveTrace(trace: TurnTraceCollector, context: UsageLogContext): void {
    trace.finalize();
    const snapshot = trace.snapshot();
    logTurnUsage(this.#usageLogger, snapshot, context);
    this.#persistTrace(snapshot);
  }

  #persistTrace(snapshot: TurnTrace): void {
    const store = this.options.turnTraceStore;
    if (!store) return;
    const logFailure = (error: unknown): void => {
      try {
        this.#logger.warn(formatCompact({
          op: 'turn_trace_persist',
          status: 'failed',
          turnId: snapshot.turn_id,
          sessionKey: snapshot.session_key,
          error: escapeLogText(error instanceof Error ? (error.message || error.name) : String(error)),
        }));
      } catch { /* Transport failure cannot change delivery. */ }
    };
    // Fire-and-forget: a slow or failing trace write must not delay the reply.
    try {
      void Promise.resolve(store.save(snapshot)).catch(logFailure);
    } catch (error) {
      logFailure(error);
    }
  }
}

function resolveTurnEngine(snapshot: import('@zhin.js/kernel').RuntimeSnapshot): AgentTurnEngine {
  const candidate = snapshot.resources.get(snapshot.root)?.get(agentTurnEngineToken.id);
  if (!candidate || typeof (candidate as AgentTurnEngine).run !== 'function') {
    throw new Error('Active generation does not provide an Agent Turn Engine');
  }
  return candidate as AgentTurnEngine;
}

async function waitForTurn(previous: Promise<void>, signal: AbortSignal): Promise<void> {
  if (signal.aborted) throw signal.reason ?? new Error('Agent turn cancelled while queued');
  let rejectAbort!: (reason: unknown) => void;
  const aborted = new Promise<never>((_resolve, reject) => { rejectAbort = reject; });
  const onAbort = () => rejectAbort(signal.reason ?? new Error('Agent turn cancelled while queued'));
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    await Promise.race([previous, aborted]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

async function waitForAdmission(previous: Promise<void> | undefined, signal: AbortSignal): Promise<void> {
  if (!previous) return;
  await waitForTurn(previous.catch(() => undefined), signal);
}

function once(callback: () => void): () => void {
  let called = false;
  return () => {
    if (called) return;
    called = true;
    callback();
  };
}

export interface ExpandMcpToolsOptions {
  /** ADR 0065 per-server permits; a server without an entry uses the D3 defaults. */
  readonly permits?: McpBindingPermits;
  /** The turn whose sender is re-checked before every call (ADR 0065 D4.3). */
  readonly turn?: import('../turn/turn-ingress.js').TurnAccessContext;
  /** Root PermissionHost; without it a tool that needs a role fails closed. */
  readonly host?: PermissionHost;
}

/**
 * Expands the selected MCP connections into Tool capabilities. Each tool carries the permit list its
 * tier resolves to (ADR 0065 D2.5) and its upstream hints; a `deny` tier is not expanded at all.
 * Filtering by the turn's sender is {@link filterMcpToolsForTurn}; `execute` re-checks the sender's
 * current role before calling the server.
 */
export async function expandMcpTools(
  capabilities: AgentCapabilities,
  allowedServers: readonly string[],
  options: ExpandMcpToolsOptions = {},
): Promise<ToolCapability[]> {
  const expanded: ToolCapability[] = [];
  const occupied = new Set(capabilities.tools.map((tool) => tool.name));
  for (const connection of capabilities.mcp) {
    if (!allowedServers.includes(connection.name)) continue;
    const permits = options.permits && Object.hasOwn(options.permits, connection.name)
      ? options.permits[connection.name]
      : undefined;
    for (const tool of await connection.listTools()) {
      const name = `${connection.qualifiedName}__${tool.name}`;
      if (occupied.has(name)) {
        throw new Error(`Duplicate Agent Tool capability: ${name}`);
      }
      occupied.add(name);
      const decision = resolveMcpToolPermit(permits, { name: tool.name, ...(tool.hints ? { hints: tool.hints } : {}) });
      if (decision.status === 'denied') continue;
      const permissions = decision.permissions;
      const upstreamDescription = tool.description?.trim();
      expanded.push(Object.freeze({
        owner: connection.owner,
        mcpServer: connection.qualifiedName,
        name,
        qualifiedName: name,
        description: upstreamDescription || `${connection.name} MCP tool ${tool.name}`,
        mcpDescriptionFromUpstream: Boolean(upstreamDescription),
        inputSchema: tool.inputSchema === undefined
          ? undefined
          : requireToolInputSchema(tool.inputSchema, `MCP Tool ${name} inputSchema`),
        requiresApproval: 'on-risk' as const,
        ...(permissions.length ? { permissions } : {}),
        ...(tool.hints ? { mcpHints: tool.hints } : {}),
        source: connection.source,
        execute: async <TInput = unknown, TResult = unknown>(input: TInput, invocation: ToolInvocationContext) => {
          await assertMcpToolStillPermitted({ qualifiedName: name, permissions }, options.turn, options.host);
          return connection.callTool<TResult>(tool.name, input, invocation);
        },
      }));
    }
  }
  return expanded;
}

/**
 * A turn left without an answer by the caller's budget ends as such, not as an error or an apology line.
 * A refusal alone is not enough: an optional request may be refused while the turn still has a real answer.
 */
function allowanceTerminal(event: TurnEvent, allowance: TurnAllowance): TurnEvent {
  const failed = event.type === 'error' || (event.type === 'turn_end' && (event.modelFailure !== undefined || allowance.unanswered));
  if (!allowance.refused || !failed) return event;
  return { type: 'budget_exceeded', budget: allowance.refused,
    usage: event.type === 'turn_end' ? event.usage : { promptTokens: 0, completionTokens: 0, totalTokens: 0 } };
}

function createIngressTurn(
  snapshot: import('@zhin.js/kernel').RuntimeSnapshot,
  request: TurnRequest,
  capabilities: AgentCapabilities,
  trace?: TurnTraceCollector,
  usage?: AgentUsageCollector,
  withheldMcp: readonly ToolCapability[] = [],
) {
  const store = resolveJournalStore(snapshot);
  // ADR 0044: sandbox behaviour is a declared Endpoint capability, never a platform-name check.
  const sandboxRuntime = request.input?.platformCapabilities?.has('runtime.sandbox') === true;
  const journal = new PersistentTurnJournal({
    sessionId: request.session.key,
    turnId: request.identity.turnId,
  }, store, request.principal, sandboxRuntime ? () => turn.origin : undefined);
  const traced = trace ? createTracingJournal(journal, trace) : journal;
  const observed = usage ? { append(event: TurnEvent) { usage.record(event); return traced.append(event); } } : traced;
  const turn = createTurnIngress({
    ...request,
    hostProtectedPaths: resolveHostProtectedPaths(snapshot),
    identity: {
      rootId: String(snapshot.root),
      generation: snapshot.generation,
      traceId: request.identity.traceId,
      turnId: request.identity.turnId,
    },
    capabilities: {
      tools: capabilities.tools.map((tool) => tool.name),
      skills: capabilities.skills.map((skill) => skill.name),
      ...withheldMcpToolCatalog(withheldMcp),
    },
    ports: {
      ...request.ports,
      journal: createJournalFeed(observed, {
        turnId: request.identity.turnId,
      }),
    },
  });
  if (!sandboxRuntime || !turn.ports.reply || turn.origin.kind !== 'im'
    || typeof (store as Partial<TurnDeliveryStore>).recordDelivery !== 'function') return turn;
  return Object.freeze({ ...turn, ports: Object.freeze({ ...turn.ports,
    reply: recordFinalReply(turn.ports.reply, { run: { sessionId: turn.session.key, turnId: turn.identity.turnId },
      subjectId: turn.principal.subjectId, origin: turn.origin }, () => journal.terminal?.terminal === 'completed',
    store as TurnDeliveryStore, () => getLogger('AgentRuntime').warn('Final reply delivery fact could not be persisted')),
  }) });
}

/** The generation's host-protected paths; absent for embedders, which keeps the fail-closed fallback. */
function resolveHostProtectedPaths(
  snapshot: import('@zhin.js/kernel').RuntimeSnapshot,
): HostProtectedPaths | undefined {
  return snapshot.resources.get(snapshot.root)?.get(hostProtectedPathsToken.id) as HostProtectedPaths | undefined;
}

function resolveJournalStore(snapshot: import('@zhin.js/kernel').RuntimeSnapshot): JournalStore {
  const store = snapshot.resources.get(snapshot.root)?.get(turnJournalStoreToken.id);
  if (!store
    || typeof (store as JournalStore).append !== 'function'
    || typeof (store as JournalStore).replay !== 'function') {
    throw new Error('Agent Turn JournalStore is not installed for this generation');
  }
  return store as JournalStore;
}

function normalizeDirectScheduleCreator(
  createdBy: Readonly<{
    userId: string;
    name?: string;
    roles: readonly string[];
    chat?: ScheduleJobCreator['chat'];
  }> | undefined,
): ScheduleJobCreator | undefined {
  if (!createdBy) return undefined;
  const roles = createdBy.roles.filter(
    (role): role is ChatRole | 'user' =>
      role === 'owner' || role === 'admin' || role === 'trusted' || role === 'user',
  );
  return {
    userId: createdBy.userId,
    ...(createdBy.name ? { name: createdBy.name } : {}),
    roles,
    ...(createdBy.chat ? { chat: createdBy.chat } : {}),
  };
}
