import { resolveLocale, rootPluginId, type Locale } from '@zhin.js/kernel';
import type { DeliveryReceipt } from '@zhin.js/im';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { formatCompact, getLogger } from '@zhin.js/logger';
import { literalText, type ImRuntime } from '@zhin.js/core/runtime';
import {
  AIService,
  AssistantEventIngress,
  TimerScheduler,
  createTimerMailDueHandler,
  bootstrapAssistantHome,
  createNotificationRouter,
  createScheduleJobStoreFromConfig,
  createScheduleTools,
  createTaskExecutor,
  demoteScheduleCreator,
  loadAssistantProfileFile,
  parseJobNotify,
  pruneStaleProfileCronJobs,
  resolveAssistantConfig,
  resolveAssistantDefaultsConfig,
  syncProfileHeartbeatToStore,
  syncProfileRoutinesToStore,
  validateAssistantProfile,
  type AssistantConfig,
  type BootstrapAssistantHomeResult,
  type ProactiveSendSource,
  type ScheduleActivityEvent,
  type ScheduleInvocationContext,
  type ScheduleTurnExecutionRequest,
  type TurnOutcome,
  type TurnRequest,
} from '../../index.js';
import {
  AgentRuntime,
  ZhinAgent,
  type AgentTraceRecorder,
  type AssistantRuntimeHandle,
  ScheduleExecutionHistory,
  FileScheduleHistoryRepository,
  JsonlScheduleAuditLogger,
} from '../index.js';
import { observeAgentTurnTrace } from '../ingress/ports.js';
import { createRuntimeProactiveOutbound } from './runtime-factory.js';
import type { ApprovalPort } from '../../session/approval-port.js';
import type { SchedulePreviewOptions } from '../../task-executor.js';
import { DEFAULT_ZHIN_AGENT_NAME } from '../../config/types.js';
import { currentScheduleCreator } from '../../assistant/job-creator.js';
import type { ScheduleJobCreator } from '../../assistant/types.js';
import { conversationSpendTarget, runWithSpendTarget } from '../../spend/target.js';
import { createScheduleSecurityContext } from '../../schedule-domain/security-harness.js';
import { scheduleTurnExecutionProfile } from './schedule-turn-profile.js';

const logger = getLogger('agent');

/**
 * Compose schedule_* tools; the persistence coordinator selects SQL or existing file storage before start.
 * When `assistant.enabled`, also sync profile routines and register Event Ingress.
 */
export function createAssistantScheduleRuntime(
  agent: ZhinAgent,
  service: AIService,
  runtime: AgentRuntime,
  im: ImRuntime,
  projectRoot: string,
  assistantRaw: AssistantConfig | undefined,
  trace: AgentTraceRecorder,
  locale: Locale = 'zh-CN',
  /**
   * #1250 b33: reviewer-only approval for unattended schedule turns (`execApprovalMode: auto`). Absent:
   * a call that needs approval is denied in a scheduled run, as before.
   */
  unattendedReview?: ApprovalPort,
): {
  tools: ReturnType<typeof createScheduleTools>;
  store: ReturnType<typeof createScheduleJobStoreFromConfig>;
  start: () => Promise<void>;
  dispose: () => Promise<void>;
  assistantEnabled: boolean;
  notificationRouter: ReturnType<typeof createNotificationRouter>;
  defaultNotify: ReturnType<typeof parseJobNotify> | undefined;
  bindCallHaService: (fn: (service: string, target?: string, data?: unknown) => Promise<void>) => void;
  assistantRuntime: AssistantRuntimeHandle | null;
  history: ScheduleExecutionHistory;
} {
  const dataDir = join(projectRoot, 'data');
  mkdirSync(dataDir, { recursive: true });

  const assistantCfg = resolveAssistantConfig(assistantRaw);
  const history = new ScheduleExecutionHistory({
    repository: new FileScheduleHistoryRepository(join(dataDir, 'schedule-executions')),
    auditLogger: new JsonlScheduleAuditLogger(dataDir),
    activity: createScheduleActivityPort(agent),
  });
  const defaults = resolveAssistantDefaultsConfig(assistantCfg.defaults);
  let defaultNotify = defaults.notify;
  if (defaultNotify) {
    try {
      defaultNotify = parseJobNotify(defaultNotify);
    } catch {
      defaultNotify = undefined;
    }
  }

  let callHaServiceImpl: ((service: string, target?: string, data?: unknown) => Promise<void>) | undefined;
  const bindCallHaService = (fn: (service: string, target?: string, data?: unknown) => Promise<void>) => {
    callHaServiceImpl = fn;
  };

  const proactiveOutbound = createRuntimeProactiveOutbound(im, () => agent.getControlPlane(), () => agent.getDecisionEvents());
  const notificationRouter = createNotificationRouter({
    resolveAdapter: () => undefined,
    sendIm: async (notify, content, source, options) => {
      let receipt: DeliveryReceipt | undefined;
      await proactiveOutbound.send({
        scene: notify.target.scene,
        ...(notify.target.quoteId ? { quoteMessageId: notify.target.quoteId } : {}),
        ...(notify.target.threadId ? { threadId: notify.target.threadId } : {}),
        source: (source ?? 'scheduled') as ProactiveSendSource,
        locale: options?.locale,
        onReceipt: value => { receipt = value; },
      }, options?.template ? content : literalText(content));
      return receipt;
    },
    callHaService: async (service, target, data) => {
      if (callHaServiceImpl) {
        await callHaServiceImpl(service, target, data);
        return;
      }
      logger.info(formatCompact({
        op: 'job_notify_ha_stub',
        service,
        target,
      }));
    },
  });
  const executor = createTaskExecutor({
    turn: createRuntimeScheduleTurnPort(runtime, service, projectRoot, trace, unattendedReview),
    config: agent.config,
    dataDir,
    router: notificationRouter,
    defaultNotify,
    observations: history,
    // #1250: a clean scheduled delivery is not background for the next turn of its creator.
    deliveryLedger: agent.toldLedger,
  });

  const store = createScheduleJobStoreFromConfig(dataDir, {
    defaultLocale: locale,
    defaultNotify,
  });
  const timerScheduler = new TimerScheduler({
    store,
    due: createTimerMailDueHandler({
      mailbox: () => agent.hostMailbox,
      executor,
      creatorRoles: source => im.permissionHost.currentSenderRoles(source),
    }),
    executor,
    history,
    notifyOnFailure: defaults.notifyOnFailure,
    router: notificationRouter,
    defaultNotify,
    workspaceDir: projectRoot,
    invokeTool: (toolName, args, opts) => {
      const currentCreator = currentScheduleCreator(
        opts.job.createdBy,
        source => im.permissionHost.currentSenderRoles(source),
      );
      const creator = currentCreator ? demoteScheduleCreator(currentCreator) : undefined;
      const security = createScheduleSecurityContext(
        agent.config?.schedule?.security?.execPreset ?? 'readonly',
        agent.config?.schedule?.security?.allowedDomains ?? [],
      );
      return runWithSpendTarget(creatorSpendTarget(opts.job.createdBy), () => runtime.invokeToolDirect(rootPluginId(), toolName, args, {
        jobId: opts.job.id,
        locale: opts.job.locale,
        signal: opts.signal,
        workspaceRoot: projectRoot,
        ...(creator ? { createdBy: creator } : {}),
        ...(opts.job.provenance ? { provenance: opts.job.provenance } : {}),
        security,
        ...(unattendedReview ? { unattendedReview } : {}),
        injectionGuard: agent.config?.injectionGuard,
        hardGate: agent.config?.toolHardGate,
        ...(opts.job.executionPlan?.tools?.length ? { allowedTools: opts.job.executionPlan.tools } : {}),
      }));
    },
  });

  // `zhin` and the `ai.agents` bindings a scheduled job may run on.
  const scheduleAgentNames = (): readonly string[] => {
    const names = service.getBindingRegistry().listAgentNames();
    return names.includes(DEFAULT_ZHIN_AGENT_NAME) ? names : [DEFAULT_ZHIN_AGENT_NAME, ...names];
  };
  const scheduleManager = {
    scheduleFeature: {
      getStatus: () => [],
    },
    engine: timerScheduler,
    agents: () => service.getBindingRegistry().listAgentNames(),
    previewTask: (prompt: string, context: ScheduleInvocationContext, options?: SchedulePreviewOptions) =>
      executor.preview(prompt, context, options),
  };

  let assistantRuntime: AssistantRuntimeHandle | null = null;
  let profileDefaultNotify: ReturnType<typeof parseJobNotify> | undefined;
  let stopped = false;
  let start = async () => { if (!stopped) await timerScheduler.load(); };
  if (assistantCfg.enabled) {
    const ingress = new AssistantEventIngress({
      store,
      engine: timerScheduler,
      eventsConfig: assistantCfg.events,
    });
    assistantRuntime = {
      events: {
        isEnabled: () => ingress.isEnabled(),
        handle: (body) => ingress.handle(body),
      },
      jobs: {
        list: () => timerScheduler.listJobs(),
        add: (job) => timerScheduler.addJob(job),
        remove: (id) => timerScheduler.removeJob(id),
        pause: (id) => timerScheduler.pauseJob(id),
        resume: (id) => timerScheduler.resumeJob(id),
        unschedulable: () => timerScheduler.listUnschedulable(),
        agents: () => Object.freeze(service.getBindingRegistry().listAgentNames()),
        setAgent: (id, agent) => timerScheduler.setJobAgent(id, agent),
        update: (id, update) => timerScheduler.updateJob(id, update),
        runNow: (id) => timerScheduler.triggerJob(id),
        dryRun: (id) => timerScheduler.dryRunJob(id),
        defaultImNotify: () => {
          const fallback = defaultNotify?.channel === 'im' ? defaultNotify
            : profileDefaultNotify?.channel === 'im' ? profileDefaultNotify : undefined;
          return fallback as Extract<typeof fallback, { channel: 'im' }> | undefined;
        },
      },
    };
    start = async () => {
      if (stopped) return;
      try {
        const profile = await loadAssistantProfileFile(projectRoot, assistantCfg.profile);
        if (profile) {
          for (const err of validateAssistantProfile(profile)) {
            logger.warn(formatCompact({ assistant_profile: err }));
          }
          try {
            profileDefaultNotify = profile.defaults?.notify ? parseJobNotify(profile.defaults.notify) : undefined;
          } catch {
            profileDefaultNotify = undefined;
          }
        }
        await syncProfileHeartbeatToStore(store, profile);
        await syncProfileRoutinesToStore(store, profile, { agents: scheduleAgentNames() });
        await pruneStaleProfileCronJobs(store, profile);
      } catch (error) {
        logger.warn(formatCompact({ op: 'assistant_profile_load_fail', error: error instanceof Error ? error.message : String(error) }));
      }
      if (!stopped) await timerScheduler.load();
    };
    logger.info(formatCompact({
      op: 'agent_host_assistant',
      enabled: true,
      events: ingress.isEnabled(),
      profile: assistantCfg.profile?.enabled === true,
    }));
  }

  const tools = createScheduleTools(scheduleManager);

  return {
    tools, store, start, history,
    assistantEnabled: assistantCfg.enabled,
    notificationRouter,
    defaultNotify,
    bindCallHaService,
    assistantRuntime,
    // assistant / schedule-manager 注册随 generation lifecycle 反注册（provide 时挂接）
    dispose: async () => {
      stopped = true;
      timerScheduler.unload();
      await timerScheduler.stop();
      await executor.dispose();
      history.close();
    },
  };
}

/** A scheduled job's AI cost belongs to the chat it was created in. */
function creatorSpendTarget(creator: ScheduleJobCreator | undefined) {
  return creator?.chat ? conversationSpendTarget(creator.chat.conversation, creator.chat.endpointId) : null;
}

function createRuntimeScheduleTurnPort(
  runtime: AgentRuntime,
  service: AIService,
  projectRoot: string,
  trace: AgentTraceRecorder,
  unattendedReview?: ApprovalPort,
) {
  return Object.freeze({
    execute: async (input: ScheduleTurnExecutionRequest): Promise<TurnOutcome> => {
      const binding = input.agent
        ? service.getBindingRegistry().getBinding(input.agent)
        : service.getBindingRegistry().requireZhinBinding();
      if (!binding) throw new Error(`Schedule Agent binding not found: ${input.agent}`);
      const creator = input.createdBy ? demoteScheduleCreator(input.createdBy) : undefined;
      const request: TurnRequest = {
        identity: { traceId: input.executionId, turnId: input.executionId },
        origin: { kind: 'schedule', jobId: input.jobId },
        intent: { kind: 'new' },
        principal: {
          subjectId: creator?.userId ?? 'schedule',
          ...(creator?.name ? { displayName: creator.name } : {}),
          roles: [...(creator?.roles ?? [])],
        },
        input: { text: input.prompt, locale: input.locale },
        session: { key: `schedule:${input.jobId}` },
        policy: {
          permissions: [],
          unattended: true,
          network: {
            enabled: true,
            httpsOnly: true,
            allowedDomains: [...input.security.allowedDomains],
          },
          shell: { preset: input.security.execPreset },
          filesystem: { workspaceRoot: projectRoot },
        },
        execution: scheduleTurnExecutionProfile(input),
        signal: input.signal,
        ports: { operationEvidence: input.operationEvidence, ...(unattendedReview ? { unattendedReview } : {}) },
      };
      return runWithSpendTarget(creatorSpendTarget(input.createdBy), () => runtime.execute(rootPluginId(), request, {
        binding,
        mcpServers: binding.mcpServers,
        // ADR 0065 D6: filtered by the schedule principal (the creator's current role, demoted one step).
        ...(binding.mcpPermits ? { mcpPermits: binding.mcpPermits } : {}),
        ...(binding.name === 'zhin' ? {} : { agent: binding.name }),
      }, observeAgentTurnTrace(trace, request, input.onTurnEvent)));
    },
  });
}

function createScheduleActivityPort(agent: ZhinAgent) {
  return Object.freeze({
    publish: async (event: ScheduleActivityEvent) => {
      const payload = scheduleActivityPayload(event);
      if (!payload) return;
      await agent.getEventEmitter().dispatch(`schedule.${event.phase}`, payload);
    },
  });
}

function scheduleActivityPayload(event: ScheduleActivityEvent) {
  const previewIm = event.previewSource?.origin.kind === 'im' ? event.previewSource.origin : undefined;
  const notifyIm = event.notify.channel === 'im' ? event.notify.target.scene : undefined;
  const address = previewIm
    ? {
        platform: previewIm.platform,
        endpointKey: previewIm.endpoint,
        sceneId: previewIm.sceneId,
        scope: previewIm.scope,
        messageId: previewIm.messageId,
      }
    : notifyIm
      ? {
          platform: notifyIm.platform,
          endpointKey: notifyIm.endpointKey,
          sceneId: notifyIm.sceneId,
          scope: notifyIm.kind,
        }
      : undefined;
  if (!address) return undefined;
  return {
    sessionId: event.previewSource?.sessionKey ?? `schedule:${event.job.id}`,
    source: 'zhin-agent' as const,
    mode: 'text' as const,
    userId: event.job.createdBy?.userId ?? 'schedule',
    locale: resolveLocale(event.previewSource?.locale ?? event.job.locale),
    ...address,
    hookContext: {
      scheduleJobId: event.job.id,
      ...(event.job.createdBy ? { scheduleCreatedBy: event.job.createdBy } : {}),
      ...(event.previewSource ? { schedulePreview: true } : {}),
      scheduleActivityFeedback: true,
      ...(event.job.executionPlan ? { scheduleExecutionPlan: event.job.executionPlan } : {}),
    },
  };
}

export async function createAssistantHomeRuntime(
  projectRoot: string,
  assistantRaw: AssistantConfig | undefined,
  notificationRouter: ReturnType<typeof createNotificationRouter>,
  bindCallHaService: (fn: (service: string, target?: string, data?: unknown) => Promise<void>) => void,
  defaultNotify: ReturnType<typeof parseJobNotify> | undefined,
): Promise<{
  tools: BootstrapAssistantHomeResult['tools'];
  dispose: () => void;
  homeActive: boolean;
  watchActive: boolean;
}> {
  const assistantCfg = resolveAssistantConfig(assistantRaw);
  const result = await bootstrapAssistantHome({
    homeRaw: assistantCfg.home,
    profile: assistantCfg.profile,
    projectRoot,
    notificationRouter,
    defaultNotify,
    bindCallHaService,
    log: (payload) => logger.info(formatCompact(payload)),
  });
  return {
    tools: result.tools,
    dispose: result.dispose,
    homeActive: result.homeActive,
    watchActive: result.watchActive,
  };
}
