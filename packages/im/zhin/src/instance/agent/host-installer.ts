import { randomUUID } from 'node:crypto';
import yaml from 'yaml';
import { createHostOperationResources, resolveAiBudget } from '@zhin.js/agent/runtime';
import {
  describeSnapshotAiProvider,
  legacyAmbientTriggerKeys,
  listSnapshotAiProviders,
  provideAiProviders,
  ProviderError,
  providerPlanFingerprint,
  reviewProviderPlan,
  type JsonObject,
  type LegacyAmbientTrigger,
  type ProviderGraph,
  type ProviderService,
} from '@zhin.js/ai/provider';
import { applyModelCapabilityDefaults, builtinAiProviders } from '@zhin.js/ai/providers';
import { migrateAmbientJudge, readAmbientJudgeMigration, type HostInference } from '@zhin.js/agent/runtime';
import { turnModelPortToken } from '@zhin.js/agent/model-runtime';
import { createOwnerApprovalMigrationProvider } from '@zhin.js/agent/runtime';
import { pluginDataMigrationProviderToken, rootPluginId, type PluginId, type SnapshotReader } from '@zhin.js/kernel';
import { getProcessPeerRegistry } from '@zhin.js/adapter';
import { resolveHostProtectedPaths } from './host-protected-paths.js';
import { createConversationPresentationResolver } from './conversation-presentation.js';
import { installAgentPersistence } from '@zhin.js/agent/runtime';
import { createSelfChangeTrialOptions } from './self-change-trial.js';
import { createSelfChangeGenerationPorts } from '@zhin.js/agent/runtime';
import { readFile } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';
import { formatCompact, getLogger } from '@zhin.js/logger';
import {
  createVenueMembershipPort,
  createVenueProjector,
  createVenueRegistry,
  venueProjectorToken,
  literalText,
  untrustedContent,
  venueRegistryToken,
} from '@zhin.js/core';
import {
  createIngressRouteFacade,
  groupRuleViolationToken,
  imOperationResourcesToken,
  ingressRouteToken,
  memberWelcomeOwnerToken,
  roomMembershipToken,
  type GroupRuleViolationSink,
  type ImRuntime,
  type MemberWelcomeOwner,
} from '@zhin.js/core/runtime';
import type { ConversationRef } from '@zhin.js/im';
import type { RootResourceInstaller } from '@zhin.js/runtime';
import {
  LocalImageAssetStore,
  localImageAssetsToken,
  type AssistantConfig,
  type ContextFile,
  type ApprovalPort,
  hostProtectedPathsToken,
  SelfChangeApplier,
  SelfChangeApprovals,
  SelfChangeStore,
  selfChangeStoreToken,
  type SelfChangeImpactPort,
  type AudioTranscriptionPort,
  botBootstrapFilenames,
  hasBotBootstrapFile,
  describeApprovalChannelConflicts,
  createRuntimeManagementCommands,
} from '@zhin.js/agent';
import { commandFeatureId } from '@zhin.js/command';
import {
  AgentRuntime,
  agentOperationResourcesToken,
  CapabilityIngress,
  type TurnIntentResolver,
} from '@zhin.js/agent/runtime';
import { AgentTurnIngressRoute, type InboundAudioUrlTranscriber } from '@zhin.js/agent/runtime';
import { AgentHostPublicationCoordinator } from '@zhin.js/agent/runtime';

export { AgentRuntime, AgentTurnCoordinator } from '@zhin.js/agent/runtime';

import {
  resolveAgentHostExternalPeers,
  resolveAgentHostMcpServers,
  type AgentHostAIConfig as AIConfig,
} from '@zhin.js/agent/runtime';
import {
  HostMcpStatusBoard,
  publishAgentToolFeatures,
  type HostAgentTool,
  type HostMcpStatusEvent,
} from '@zhin.js/agent/runtime';
import { AgentRuntimeFoundation } from '@zhin.js/agent/runtime';
import { resolveToolHardGateImApproval } from '@zhin.js/agent/security';
import { ImToolApprovalChannel } from '@zhin.js/agent/runtime';
import { agentToolApprovalQueueToken } from '../console/tool-approvals.js';

const logger = getLogger('agent');
/** #1250: each approval/channel conflict is reported once per process, not on every generation reload. */
const reportedApprovalConflicts = new Set<string>();
/**
 * Project-root files the bootstrap is read from: SOUL / AGENTS / TOOLS, plus a root `BOT.md`,
 * which replaces AGENTS.md when non-empty (`botBootstrapFilenames`). Root only: `data/BOT.md` is
 * not read, so it is not watched either.
 */
const BOOTSTRAP_FILES = ['SOUL.md', 'AGENTS.md', 'TOOLS.md', 'BOT.md'] as const;
const MAX_BOOTSTRAP_CHARS = 12_000;

export interface InstallAgentHostOptions {
  /** Process-owned trace archive; reuse the generation's existing persistence maintenance. */
  readonly pruneTraces?: () => Promise<unknown>;
  /** `database.historyRetentionDays`; absent keeps Agent messages forever. */
  readonly historyRetentionDays?: number;
  /** Process-owned 群聊插话 / 技能助手 Console status (#970). */
  readonly assistantStatus?: import('../console/assistant-status.js').AssistantStatus;
  /** Process-owned Console surface for self-change approval (ADR 0040 §4). */
  readonly selfChanges?: import('../console/self-changes.js').HostSelfChanges;
  /** Process-owned host side of self-change apply / recover (ADR 0040 §5 / §6). Absent: approved changes wait. */
  readonly selfChangeApply?: import('../self-change-apply.js').HostSelfChangeApply;
  /** Process-owned execution authority attached to exactly one Root. */
  readonly runtime: AgentRuntime;
  /**
   * Process-owned Snapshot reader; local operations hold an exact generation lease. #1250: also the
   * source of the real command prefix and language of out-of-turn cards (IM approval, group rules).
   */
  readonly snapshots?: SnapshotReader;
  readonly im: ImRuntime;
  readonly projectRoot: string;
  readonly inference: HostInference;
  /**
   * Resolve the Endpoint Owner id for `/approve` + bashAlways key: the stored chat role `owner`
   * of the account (or its adapter / global, on the same adapter), ADR 0056.
   * Key: adapter instance alias and the account's endpoint id.
   */
  readonly resolveEndpointOwner?: (adapterLocalName: string, endpointKey: string) => string | undefined;
  /** Candidate config Endpoint identities; never read from the old live ImRuntime projection. */
  readonly resolveConfiguredEndpointKeys?: () => Promise<ReadonlySet<string>>;
  /** Extra Host tools (e.g. Speech Host voice_stt / voice_tts). */
  readonly extraTools?: readonly HostAgentTool[];
  /** Optional inbound STT (Speech Host). */
  readonly transcribeUrl?: InboundAudioUrlTranscriber;
  /** Owner-scoped STT boundary for canonical turn media. */
  readonly audioTranscriber?: AudioTranscriptionPort;
  /** Optional host approval override; IM turns otherwise use createRuntimeApprovalPort. */
  readonly approvalPort?: ApprovalPort;
  /** Trusted product-policy seam for explicit steer/follow-up/observe intent and authorization. */
  readonly resolveTurnIntent?: TurnIntentResolver;
  /** ADR 0040 §2: `InvalidationPlanner` over the committed source ownership, for `change_draft` previews. */
  readonly selfChangeImpact?: SelfChangeImpactPort;
  /**
   * #1051 F1: local plugin roots (relative to the project root) whose convention dirs a self-change may write,
   * re-read from the committed generation on every use. Absent: only the project root's convention dirs.
   */
  readonly selfChangePluginRoots?: () => readonly string[];
}

/**
 * Plugin Runtime Agent Host:
 * - AIService from top-level `ai`
 * - Command miss → `ai:` trigger → **ZhinAgent.process** (inbound queue + session)
 * - CapabilityIngress tools + `ai.mcpServers` + SOUL/AGENTS/TOOLS bootstrap
 * - Collaboration tools (agents / ask / delegate / …) + deferred meta tools
 * - Multi-bot Venues (`ai.venues`) + external peers (`ai.externalPeers`)
 * - Optional inbound STT / `@agent` specialist prompt injection
 * - generation-owned Hook resources / `aiHookRuntimeBus`, TimerScheduler + `schedule_*`
 * - Assistant profile sync + Event Ingress registry (HTTP via Console API)
 * - Main-turn `bash` (sandbox + safety) + Owner `/approve` 命令面
 */
export function installAgentHost(options: InstallAgentHostOptions): RootResourceInstaller {
  const localAssets = new LocalImageAssetStore(join(options.projectRoot, 'data', 'agent-assets'), message => logger.warn(message));
  // #1250: one board across generations — a retained generation keeps its MCP clients.
  const mcpStatus = new HostMcpStatusBoard({ onEvent: logMcpStatusEvent });
  const conversationPresentation = createConversationPresentationResolver(() => options.snapshots);
  return async ({ signal, resources, lifecycle, handoff, admission, events, readCandidateSnapshot, config: primaryConfig, addFeature, hasFeature, watchProjectFiles }) => {
    const aiConfig = primaryConfig.get<AIConfig>('ai');
    const assistantConfig = primaryConfig.get<AssistantConfig>('assistant');
    // A budget that does not parse stops the start or reload: running without the limit is worse.
    const budget = resolveAiBudget(aiConfig && typeof aiConfig === 'object' ? aiConfig.budget : undefined);
    let previousBudget: ReturnType<typeof resolveAiBudget>;
    let budgetApplied = false;
    handoff.add({
      async activateNext() { previousBudget = await options.inference.spend.configure(budget); budgetApplied = true; },
      async deactivateNext() { if (budgetApplied) await options.inference.spend.configure(previousBudget); },
    });
    if (!aiConfig || typeof aiConfig !== 'object') return;
    provideAiProviders(resources, builtinAiProviders);
    const mcpEntries = resolveAgentHostMcpServers(aiConfig);
    // A server removed from (and later added back to) the configuration starts without an old reason.
    mcpStatus.retain(mcpEntries.map((entry) => entry.name));
    const externalPeers = resolveAgentHostExternalPeers(aiConfig);
    for (const peer of externalPeers) {
      const releasePeer = getProcessPeerRegistry().declareExternal(peer.platform, peer.userId, peer.label);
      lifecycle.add(releasePeer);
    }
    // #1030 P0: tell the file/bash policy where the project root is and which files only a person may change.
    const knowledgeDir = typeof aiConfig.knowledge?.baseDir === 'string' ? aiConfig.knowledge.baseDir : undefined;
    const hostProtectedPaths = await resolveHostProtectedPaths(options.projectRoot, process.env, knowledgeDir ? { knowledgeDir } : {});
    resources.provide(hostProtectedPathsToken, hostProtectedPaths);
    lifecycle.add(await localAssets.acquire());
    resources.provide(localImageAssetsToken, localAssets);
    const agentFoundation = await AgentRuntimeFoundation.create({
      modelRuntime: options.inference.modelRuntimeOptions(),
      acquireDeploymentModels: (input) => options.inference.acquireDeploymentModels(input),
      config: aiConfig,
      localAssets,
      assistantConfig,
      im: options.im,
      projectRoot: options.projectRoot,
      processRuntime: options.runtime,
      approvalPort: options.approvalPort,
      audioTranscriber: options.audioTranscriber,
      resources,
      lifecycle,
    });
    const {
      service,
      agent: zhinAgent,
      knowledgeIndex,
      semanticMemory,
      scheduleTools,
      homeTools,
      assistantEnabled,
    } = agentFoundation;
    const venues = agentFoundation.venues ?? [];
    if (venues.length > 0) {
      const venueRegistry = createVenueRegistry(venues);
      resources.provide(venueRegistryToken, venueRegistry);
      const venueMembershipPort = createVenueMembershipPort({ registry: venueRegistry });
      resources.provide(roomMembershipToken, venueMembershipPort);
      const venueProjector = createVenueProjector({
        registry: venueRegistry,
        send: async (input) => {
          await options.im.endpoints?.send({
            adapter: input.conversation.platform,
            endpointKey: input.endpointId,
            conversation: {
              kind: input.conversation.sceneType ?? 'group',
              id: input.conversation.sceneId,
              ...(input.conversation.threadId ? { threadId: input.conversation.threadId } : {}),
            },
            content: literalText(input.text),
          });
        },
      });
      resources.provide(venueProjectorToken, venueProjector);
    }
    resources.provide(pluginDataMigrationProviderToken, createOwnerApprovalMigrationProvider({
      approvals: zhinAgent.ownerApprovals, admission,
    }));
    resources.provide(turnModelPortToken, options.inference.turnPort(service));
    const operationResources = createHostOperationResources({ host: options.inference, quota: zhinAgent.usageQuota });
    resources.provide(imOperationResourcesToken, operationResources.im);
    resources.provide(agentOperationResourcesToken, operationResources.agent);
    // Driver cache state belongs to its declaration, not to account authentication.
    if (readCandidateSnapshot) {
      let definitions: ReturnType<typeof listSnapshotAiProviders> = [];
      // Disposal is registered while the stack is open; activation only captures ownership.
      lifecycle.add(() => options.inference.retireUnusedDrivers(definitions.map(entry => entry.definition)));
      handoff.add({ activateNext() { definitions = listSnapshotAiProviders(readCandidateSnapshot()); } });
    }
    await seedInitialAiPlanIfEmpty(options.projectRoot, options.inference, readCandidateSnapshot, true, aiConfig.trigger?.ambient);
    handoff.add({
      async activateNext(handoffSignal) {
        handoffSignal.throwIfAborted();
        await seedInitialAiPlanIfEmpty(options.projectRoot, options.inference, readCandidateSnapshot, false, aiConfig.trigger?.ambient);
        await migrateAmbientJudgeOnLoad(options.inference, aiConfig.trigger?.ambient);
      },
    });
    zhinAgent.hostProtectedPaths = hostProtectedPaths;
    // #1051 F1: the store (drafts), the trial (grouping by plugin root) and the applier (writes) share one view
    // of the local plugin roots, so a draft accepted under `plugins/<x>/commands/` is also trial-run and written.
    const selfChangePluginRoots = options.selfChangePluginRoots ?? (() => []);
    // ADR 0040 §6a: the self-change staging area is bounded — prune on start, then every 6 hours.
    const selfChanges = new SelfChangeStore({
      root: join(options.projectRoot, '.zhin', 'changes'),
      projectRoot: options.projectRoot,
      protectedPaths: hostProtectedPaths,
      pluginRoots: selfChangePluginRoots,
      audit: () => zhinAgent.decisionEvents,
      onError: error => logger.warn(formatCompact({
        op: 'self_change_prune_failed',
        error: error instanceof Error ? error.message : String(error),
      })),
    });
    resources.provide(selfChangeStoreToken, selfChanges);
    const selfChangeTrialOptions = createSelfChangeTrialOptions(options.projectRoot);
    lifecycle.add(selfChanges.startPruning());
    resources.provide(agentToolApprovalQueueToken, zhinAgent.toolApprovals);
    events.on('hmr.resume', ({ details }) => {
      if (details.outcome === 'committed' && details.receiver.state === 'replaced') zhinAgent.toolApprovals.dispose();
    });
    lifecycle.add(() => zhinAgent.toolApprovals.dispose());
    // ADR 0040 §5 / §6: approved changes are applied by the process-owned host (reload / gateway restart-request / health),
    // reported through this generation's IM and control plane; the newest generation's applier is the bound one.
    const selfChangeApplyHost = options.selfChangeApply;
    const reportSelfChangeError = (op: string) => (error: unknown) => logger.warn(formatCompact({
      op,
      error: error instanceof Error ? error.message : String(error),
    }));
    if (selfChangeApplyHost) {
      const applier = new SelfChangeApplier({
        store: selfChanges,
        projectRoot: options.projectRoot,
        protectedPaths: hostProtectedPaths,
        pluginRoots: selfChangePluginRoots,
        ports: selfChangeApplyHost.ports(createSelfChangeGenerationPorts({
          // #1250: a report quotes the change's summary and paths (model text): sent literal, never
          // template-compiled.
          send: (target, text) => options.im.endpoints.send({
            adapter: target.adapter,
            endpointKey: target.endpointKey,
            conversation: target.conversation,
            content: untrustedContent(text, { source: 'agent:self-change-report' }),
          }),
          resolveOwner: options.resolveEndpointOwner,
          control: () => zhinAgent.controlPlane,
          onError: reportSelfChangeError('self_change_report_failed'),
        })),
        onError: reportSelfChangeError('self_change_apply_failed'),
      });
      lifecycle.add(selfChangeApplyHost.bind(applier, async () =>
        (await selfChanges.list()).filter(record => record.status === 'approved').map(record => record.id)));
    }
    // ADR 0040 §4: ready changes go to the same approval queue as hard-gate cards (category `self`, humanOnly).
    const selfChangeApprovals = new SelfChangeApprovals({
      store: selfChanges,
      queue: zhinAgent.toolApprovals,
      onError: reportSelfChangeError('self_change_approval_failed'),
      ...(selfChangeApplyHost
        ? { onApproved: (record: { readonly id: string }) => selfChangeApplyHost.apply(record.id, reportSelfChangeError('self_change_apply_failed')) }
        : {}),
    });
    lifecycle.add(() => selfChangeApprovals.dispose());
    if (options.selfChanges) lifecycle.add(options.selfChanges.bind(selfChanges, selfChangeApprovals));
    // G6 (#1013): IM approval channel for hard-gate cards; idle unless ai.agent.toolHardGate.imApproval.enabled.
    const toolApprovalIm = new ImToolApprovalChannel({
      queue: zhinAgent.toolApprovals,
      settings: () => resolveToolHardGateImApproval(zhinAgent.config.toolHardGate?.imApproval),
      resolveOwner: options.resolveEndpointOwner,
      // #1250: the card spells `approve <id>` with the recipient Endpoint's real prefix, in their language.
      resolvePresentation: target => conversationPresentation({
        platform: target.platform,
        endpoint: target.endpointKey,
        conversation: target.conversation,
        ...(target.conversation.kind === 'private' ? { recipientId: target.conversation.id } : {}),
      }),
      // The card keeps every user / model / plugin value as a literal piece (#1250).
      send: async (target, content) => {
        await options.im.endpoints.send({
          adapter: target.platform,
          endpointKey: target.endpointKey,
          conversation: target.conversation,
          content,
        });
      },
      onDeliveryError: (error, target) => {
        logger.warn(formatCompact({
          op: 'tool_approval_im_delivery_failed',
          platform: target.platform,
          kind: target.conversation.kind,
          error: error instanceof Error ? error.message : String(error),
        }));
      },
    });
    lifecycle.add(toolApprovalIm.start());
    // The queue lives in memory: re-issue cards for changes still pending on disk (and re-deliver them).
    void selfChangeApprovals.restore().catch(error => logger.warn(formatCompact({
      op: 'self_change_restore_failed',
      error: error instanceof Error ? error.message : String(error),
    })));
    const ingress = new CapabilityIngress();
    let bootstrap = await loadBootstrap(options.projectRoot);
    const { bootstrapText, contextFiles } = bootstrap;
    // #1250: an edited SOUL / AGENTS / TOOLS / BOT file is re-read in place; it no longer rebuilds the
    // Root generation (and with it every adapter Endpoint). Turns read the current bootstrap.
    watchProjectFiles?.({
      patterns: BOOTSTRAP_FILES,
      async onChange({ files }) {
        bootstrap = await loadBootstrap(options.projectRoot);
        logger.info(formatCompact({
          op: 'agent_bootstrap_reloaded',
          files: files.map((file) => relative(options.projectRoot, file).split('\\').join('/')).join(','),
          chars: bootstrap.bootstrapText.length,
        }));
      },
    });
    const knowledgeRoot = knowledgeIndex ? relative(options.projectRoot, knowledgeIndex.root).split('\\').join('/') : undefined;
    if (knowledgeIndex && knowledgeRoot && !knowledgeRoot.startsWith('..') && !isAbsolute(knowledgeRoot)) {
      // The knowledge index reads its directory on search; a change only drops its cache.
      watchProjectFiles?.({ patterns: [`${knowledgeRoot}/**`], onChange: () => knowledgeIndex.invalidate() });
    }

    // Register before any await so a cancelled generation cannot leak Agent
    // Resources. DisposeStack continues through later cleanup when one
    // Resource fails.
    publishAgentToolFeatures({
      addFeature,
      projectRoot: options.projectRoot,
      service,
      mcpServers: mcpEntries,
      mcpStatus,
      localAssets,
      hostTools: options.extraTools,
      runtimeTools: [...scheduleTools, ...homeTools],
      knowledgeIndex,
      semanticMemory: semanticMemory ?? undefined,
      announcements: () => zhinAgent.getAnnouncements?.(),
      sessionEvents: () => zhinAgent.getSessionEvents?.(),
      groupRules: () => zhinAgent.getGroupRules?.(),
      selfChanges: {
        store: () => selfChanges,
        impact: () => options.selfChangeImpact,
        trial: () => ({ ...selfChangeTrialOptions, pluginRoots: selfChangePluginRoots() }),
        approvals: () => selfChangeApprovals,
        // #1051 F4: master + IM approvers (same allowlist as G6 cards) may draft.
        imApproval: () => resolveToolHardGateImApproval(zhinAgent.config.toolHardGate?.imApproval),
        ...(selfChangeApplyHost ? { restartSupported: () => selfChangeApplyHost.restartSupported } : {}),
      },
    });

    new AgentHostPublicationCoordinator({
      projectRoot: options.projectRoot,
      signal,
      resources,
      processRuntime: options.runtime,
      agent: agentFoundation,
      bootstrapText,
      contextFiles,
      bootstrap: () => ({ bootstrapContext: bootstrap.bootstrapText, contextFiles: bootstrap.contextFiles }),
      mcp: { entries: mcpEntries, status: mcpStatus },
    });

    installAgentPersistence({ resources, handoff, lifecycle, admission }, agentFoundation, aiConfig, options.pruneTraces, options.historyRetentionDays);
    const binding = service.getBindingRegistry().requireZhinBinding();

    const ingressRoute = new AgentTurnIngressRoute({
      projectRoot: options.projectRoot,
      runtime: options.runtime,
      im: options.im,
      transcribeUrl: options.transcribeUrl,
      approvalPort: options.approvalPort,
      resolveTurnIntent: options.resolveTurnIntent,
      resolveEndpointOwner: options.resolveEndpointOwner,
      ingress,
      agent: agentFoundation,
      ...(options.assistantStatus ? { assistantStatus: options.assistantStatus } : {}),
      toolApprovalIm,
      resolveConversationPresentation: conversationPresentation,
      // #1250 第 85 批: the management paths take only a lease this Host's own dispatch handed out.
      holdsDispatchLease: lease => operationResources.holdsDispatchLease(lease),
      withInferenceScope: (input, operation) => options.inference.withInferenceScope(input, operation),
      withModelScope: (input, operation) => options.inference.withDeploymentModels({ ...input, service }, operation),
    });
    // #1250 第 85 批: a Root-private token (plugin scopes cannot read it; the IM runtime reads it through
    // the Root's real SnapshotStore), and even so it carries only the IM runtime's hooks (`preRoute` /
    // `shouldRouteBeforeDispatch` / `route`); the route object itself, its options (the Agent runtime,
    // the SnapshotStore) and its Host-only management paths stay here.
    resources.provide(ingressRouteToken, createIngressRouteFacade(ingressRoute));
    // #1250 第 83 批: the Agent management commands (`models`, `health`, `tree`, `fork`, `compact`,
    // `reset`, and with semantic memory `memory` / `memory forget`) are Root commands: menu, help,
    // near-miss hints, permits and the `command_replied` outcome come from the command dispatch.
    if (hasFeature?.(commandFeatureId)) {
      for (const command of createRuntimeManagementCommands({
        zhinAgent,
        semanticMemory: semanticMemory ?? null,
        // #1250 第 84 批: only the dispatch lease ports this Host's own operation resources issued (the
        // `im` port provided above) count; a port from another factory (a plugin's) does not.
        isDispatchLease: port => operationResources.isDispatchLease(port),
        // #1250 第 85 批: this Host wired those resources (`imOperationResourcesToken` above). The token is
        // Root-private, so the commands cannot see it in the run-time snapshot; the Host declares it.
        hostResourcesInstalled: true,
        // Each command retains the generation that dispatched it (an operation resource bound to the
        // IM runtime's own lease for the message), never whichever generation is current by then.
        open: (message, dispatch, run) => ingressRoute.runManagementOperation(message, dispatch, run),
        clear: async (message, dispatch) => { await ingressRoute.clearAsCommand(message, dispatch); },
      })) addFeature(commandFeatureId, command.name, command.definition);
    }
    // #1012 A9 方案②：插件旧欢迎（group-suite）发送前询问；会话开启 welcome.enabled 时让给 MemberLifecycle。
    const memberWelcomeOwner: MemberWelcomeOwner = Object.freeze({
      ownsWelcome: (conversation: ConversationRef) => ingressRoute.ownsMemberWelcome(conversation),
    });
    resources.provide(memberWelcomeOwnerToken, memberWelcomeOwner);
    // ADR 0039 §5：插件（content-moderation）判定违规后交给群规执行器；迁移时按默认模板生成待确认规则。
    const groupRuleViolations = Object.freeze<GroupRuleViolationSink>({
      report: (violation) => ingressRoute.reportGroupRuleViolation(violation),
      ensureDefaultRule: (input) => ingressRoute.ensureDefaultGroupRule(input),
    });
    resources.provide(groupRuleViolationToken, groupRuleViolations);
    // 状态感知（#996）：社交事件落库即交给本 generation 的 ingress route；generation 结束时退订并清掉待唤醒批次。
    const unsubscribeSceneEvents = options.im.sceneEvents?.subscribe((event) => ingressRoute.handleSceneEvent(event));
    const stopSceneEvents = () => {
      unsubscribeSceneEvents?.();
      ingressRoute.dispose();
    };
    if (signal.aborted) stopSceneEvents();
    else signal.addEventListener('abort', stopSceneEvents, { once: true });

    const features = [
      options.transcribeUrl ? 'inboundStt' : '',
      scheduleTools.length > 0 ? 'schedule' : '',
      homeTools.length > 0 ? 'home' : '',
      assistantEnabled ? 'assistant' : '',
      venues.length > 0 ? `venues:${venues.length}` : '',
      'bash',
      options.resolveEndpointOwner ? 'approve' : '',
    ].filter(Boolean).join(',');
    for (const conflict of describeApprovalChannelConflicts({
      execApprovalMode: zhinAgent.config.execApprovalMode,
      confirmHighRisk: zhinAgent.config.injectionGuard?.confirmHighRisk,
      unattendedChannels: [
        ...(scheduleTools.length > 0 ? ['定时任务'] : []),
        ...(assistantEnabled ? ['助理提醒'] : []),
      ],
    })) {
      if (reportedApprovalConflicts.has(conflict)) continue;
      reportedApprovalConflicts.add(conflict);
      logger.warn(formatCompact({ op: 'approval_channel_conflict', detail: conflict }));
    }
    // Same wording as the Console / `zhin status` rows: the clients connect when this generation is
    // activated, after this line, which is logged as `mcp_connected` / `mcp_connect_failed`.
    // #1250 第 41 批：`mcp:` lists only the servers this Agent binds (`ai.agents.<name>.mcpServers`);
    // connected-only servers (`ai.mcpServers`) are listed apart as 「未绑定」.
    logger.info(
      `ready | ${binding.name}`
      + ` | ${describeAgentMcpServers(mcpStatus, mcpEntries.map((entry) => entry.name), binding.mcpServers)}`
      + ` | ${features}`,
    );
    logger.debug(
      `ready detail | runtime model selection`
      + ` | mcp configured: ${mcpEntries.map((entry) => entry.name).join(',') || '-'}`
      + ` | tools: ${(options.extraTools ?? []).map((tool) => tool.name).join(',') || '-'}`,
    );
  };
}


const MCP_LOG_STATES = { connected: '已连接', failed: '连接失败', pending: '待连接' } as const;

/** `github(已连接),docs(待连接)` — the configured servers with the state the Console shows. */
export function describeMcpServers(status: HostMcpStatusBoard, names: readonly string[]): string {
  if (names.length === 0) return '-';
  return names.map((name) => {
    const summary = status.summary(name);
    const state = summary.connected ? 'connected' : summary.lastError ? 'failed' : 'pending';
    return `${name}(${MCP_LOG_STATES[state]})`;
  }).join(',');
}

/**
 * The ready log's MCP part for one Agent (#1250 第 41 批 `mcp-connected-but-unbound`):
 * `mcp: docs(已连接)` lists only the servers the Agent binds in `ai.agents.<name>.mcpServers` — a
 * turn gets only their tools; configured servers it does not bind follow as
 * ` | 未绑定: github(待连接)` instead of looking like its own.
 */
export function describeAgentMcpServers(
  status: HostMcpStatusBoard,
  configured: readonly string[],
  bound: readonly string[],
): string {
  const boundSet = new Set(bound);
  const unbound = configured.filter((name) => !boundSet.has(name));
  return `mcp: ${describeMcpServers(status, [...boundSet])}`
    + (unbound.length > 0 ? ` | 未绑定: ${describeMcpServers(status, unbound)}` : '');
}

function logMcpStatusEvent(event: HostMcpStatusEvent): void {
  if (event.type === 'connected') {
    logger.info(formatCompact({ op: 'mcp_connected', server: event.name, tools: event.toolCount }));
  } else if (event.type === 'failed') {
    logger.warn(formatCompact({
      op: 'mcp_connect_failed', server: event.name, category: event.failure.category, reason: event.failure.message,
      ...(event.failure.exitCode === undefined ? {} : { exitCode: event.failure.exitCode }),
    }));
  }
}

/**
 * The bot's workspace bootstrap. Bot-facing files are SOUL.md, AGENTS.md and TOOLS.md, or —
 * when the project has a `BOT.md` — SOUL.md, BOT.md and TOOLS.md: `AGENTS.md` then stays
 * developer / coding-agent facing and is not read (#1250 bootstrap-dev-vs-bot).
 *
 * All of them — `BOT.md` included — are read from the project root only; a `data/BOT.md` is
 * ignored, like `hasBotBootstrapFile` ignores it.
 *
 * Reload: every bootstrap file, a root `BOT.md` included, is watched through `watchProjectFiles`
 * and re-read in place (no new Root generation); adding, emptying or removing `BOT.md` switches
 * between AGENTS.md and BOT.md on the next read.
 */
async function loadBootstrap(projectRoot: string): Promise<{
  bootstrapText: string;
  contextFiles: readonly ContextFile[];
}> {
  const parts: string[] = [];
  const contextFiles: ContextFile[] = [];
  let total = 0;
  for (const name of botBootstrapFilenames(await hasBotBootstrapFile(projectRoot))) {
    const body = await readBootstrapBody(projectRoot, name);
    if (!body) continue;
    const chunk = truncate(body, Math.max(500, MAX_BOOTSTRAP_CHARS - total));
    parts.push(`## ${name}\n${chunk}`);
    contextFiles.push({ path: name, content: chunk });
    total += chunk.length;
    if (total >= MAX_BOOTSTRAP_CHARS) break;
  }
  return { bootstrapText: parts.join('\n\n'), contextFiles };
}

/** A bootstrap file's trimmed text, or `''` when it is missing or empty. */
async function readBootstrapBody(projectRoot: string, name: string): Promise<string> {
  try {
    return (await readFile(join(projectRoot, name), 'utf8')).trim();
  } catch {
    /* missing bootstrap files are optional */
    return '';
  }
}

function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 1))}…`;
}

/**
 * ADR 0066 D5: once the Provider graph is available, move the legacy ambient settings into
 * `purposes.ambient` (one CAS write with a revertable record). The retired yml keys
 * `ai.trigger.ambient.minConfidence` / `mode` are read by that migration only; afterwards every
 * generation warns once while they are still in the file.
 */
async function migrateAmbientJudgeOnLoad(inference: HostInference, trigger: LegacyAmbientTrigger | undefined): Promise<void> {
  const result = await migrateAmbientJudge({ store: inference.repository, rootId: inference.rootId, hostOwnerId: inference.hostOwnerId,
    ...(trigger ? { trigger } : {}), logger: { info: message => logger.info(message), error: message => logger.error(message) } });
  const retired = legacyAmbientTriggerKeys(trigger);
  if (!retired.length) return;
  // Only once a migration has stored them do the keys stop applying by themselves (H1): while the
  // migration has not run, failed or was reverted they are still in force and nothing is retired.
  const record = result.status === 'none' ? await readAmbientJudgeMigration(inference.repository, inference.rootId).catch(() => undefined) : result.record;
  if (record?.status !== 'migrated') return;
  logger.warn(formatCompact({ op: 'ambient_trigger_keys_retired', keys: retired.map(key => `ai.trigger.ambient.${key}`).join(','),
    detail: 'stored in purposes.ambient (Console「插话判断」); a later change of these keys is converted there on the next load; zhin doctor --fix removes them' }));
}

async function seedInitialAiPlanIfEmpty(
  projectRoot: string,
  inference: HostInference,
  readCandidateSnapshot?: () => ReturnType<SnapshotReader['acquire']>['value'],
  allowDeferredDatabase = false,
  /** ADR 0066 M1: a seeded `purposes.ambient` keeps the yml threshold / mode still in force. */
  ambientTrigger?: LegacyAmbientTrigger,
): Promise<void> {
  const planPath = join(projectRoot, 'ai.plan.yml');
  let rawPlan: string;
  try {
    rawPlan = await readFile(planPath, 'utf8');
  } catch {
    return;
  }
  try {
    const existing = await inference.repository.readGraph({ rootId: inference.rootId });
    if (
      existing &&
      (existing.revision > 0 ||
        Object.keys(existing.services).length > 0 ||
        Object.keys(existing.accounts).length > 0 ||
        Object.keys(existing.profiles).length > 0)
    ) {
      return;
    }
    const proposal = yaml.parse(rawPlan);
    if (!proposal || typeof proposal !== 'object') return;
    const snapshot = readCandidateSnapshot?.();
    const resolveDriverEntry = (id: string, owner?: string) => {
      if (snapshot) {
        return describeSnapshotAiProvider({
          snapshot,
          id,
          ...(owner ? { owner: owner as PluginId } : {}),
        });
      }
      const def = builtinAiProviders.find((d) => d.id === id);
      if (!def) throw new ProviderError('driver-unavailable');
      return { owner: (owner as PluginId | undefined) ?? rootPluginId(), definition: def };
    };
    const emptyGraph: ProviderGraph = {
      rootId: inference.rootId,
      revision: 0,
      services: {},
      accounts: {},
      profiles: {},
      purposes: { defaults: {} },
    };
    const reviewed = await reviewProviderPlan({
      input: proposal,
      graph: emptyGraph,
      ownerId: inference.hostOwnerId,
      hostOwnerId: inference.hostOwnerId,
      ...(ambientTrigger ? { ambientTrigger } : {}),
      createId: (kind) => `${kind}:${randomUUID()}`,
      resolveService: (input) => {
        const reference =
          typeof input.driver === 'string'
            ? {
                id: input.driver,
                ...(input.existing ? { owner: input.existing.driver.owner } : {}),
              }
            : input.driver;
        const entry = resolveDriverEntry(reference.id, reference.owner);
        if (
          'contractVersion' in reference &&
          reference.contractVersion !== entry.definition.contractVersion
        ) {
          throw new ProviderError('driver-contract-mismatch');
        }
        const options = entry.definition.serviceSchema.parse(input.options);
        const enrichedModels = Object.fromEntries(
          Object.entries(input.models).map(([id, model]) => [
            id,
            applyModelCapabilityDefaults(model),
          ]),
        );
        const service: ProviderService<unknown> = {
          id: input.existing?.id ?? `preview:${randomUUID()}`,
          rootId: inference.rootId,
          ownerId: input.existing?.ownerId ?? inference.hostOwnerId,
          revision: input.existing?.revision ?? 1,
          driver: {
            id: entry.definition.id,
            owner: entry.owner,
            contractVersion: entry.definition.contractVersion,
          },
          options,
          models: enrichedModels,
        };
        return {
          driver: service.driver,
          options: options as ProviderService['options'],
          models: entry.definition.models(service),
          ...(entry.definition.identity
            ? {
                identity: (candidate: ProviderService) =>
                  entry.definition.identity!({
                    ...candidate,
                    options: entry.definition.serviceSchema.parse(candidate.options),
                  }),
              }
            : {}),
        };
      },
    });
    const result = await inference.repository.commit({
      rootId: inference.rootId,
      mutationId: `seed-ai-plan:${randomUUID()}`,
      fingerprint: providerPlanFingerprint(reviewed.graph),
      expectedRevision: 0,
      graph: reviewed.graph,
      credentials: [],
      result: {
        ownerId: inference.hostOwnerId,
        bindings: reviewed.bindings as unknown as JsonObject,
      },
    });
    if (result.status === 'committed') {
      await inference.accounts?.committed({
        graph: reviewed.graph,
        removedAccounts: [],
        credentials: [],
      });
      logger.info(
        `Seeded initial AI inference graph from ai.plan.yml (revision ${reviewed.graph.revision})`,
      );
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (
      allowDeferredDatabase &&
      (message.includes('DatabaseHost is not started') ||
        message.includes('Inference storage: unavailable') ||
        (error instanceof Error && 'code' in error && error.code === 'unavailable'))
    ) {
      return;
    }
    logger.warn(`ai.plan.yml auto-seed failed: ${message}`);
  }
}
