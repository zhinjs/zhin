import { describe, expect, it, vi } from 'vitest';
import {
  WORKING_MODES,
  WORKING_MODE_PRESETS,
  buildTurnPlan,
  createTurnPipeline,
  deriveCatalogToolTier,
  isTurnTriggerKind,
  isWorkingMode,
  normalizeTurnTrigger,
  pipelineResultFromTurnOutcome,
  resolveWorkingModeSpec,
  routeTurn,
  triggerToWorkingModeInput,
  type PipelineTurnOutcome,
  type TurnTriggerInput,
  type WorkingMode,
} from '../../src/pipeline/index.js';
import {
  WORKING_MODE_METADATA_KEY,
  resolveIngressTurnTimeoutMs,
  resolveIngressWorkingMode,
} from '../../src/plugin-runtime/ingress/ingress-turn-execution-stage.js';
import { executeAdmittedMailTurn } from '../../src/plugin-runtime/ingress/ingress-turn-runner.js';
import { AMBIENT_ENGAGEMENT_METADATA_KEY } from '../../src/context/index.js';
import { runtimeImSessionKey } from '../../src/plugin-runtime/ingress/request.js';
import type { TurnRequest } from '../../src/turn/turn-ingress.js';

describe('WorkingModeSpec', () => {
  it('defines all 5 canonical frozen presets with exact budgets and policies', () => {
    expect(WORKING_MODES).toEqual(['chat', 'ambient', 'task', 'scheduled', 'subagent']);
    expect(Object.isFrozen(WORKING_MODE_PRESETS)).toBe(true);

    expect(WORKING_MODE_PRESETS.chat).toEqual({
      mode: 'chat',
      collaborationActive: false,
      toolPolicy: 'pinned_and_discoverable',
      toolTier: 'chat',
      streaming: 'progressive_im',
      budget: { maxSteps: 10, wallMs: 60_000, resumable: false },
      approvalPolicy: 'interactive_or_suspend',
      historyPolicy: 'read_write_main',
      outboundFormat: 'im_segments',
    });

    expect(WORKING_MODE_PRESETS.ambient).toEqual({
      mode: 'ambient',
      collaborationActive: false,
      toolPolicy: 'none_or_reaction',
      toolTier: 'chat',
      streaming: 'none',
      budget: { maxSteps: 2, wallMs: 15_000, resumable: false },
      approvalPolicy: 'fail_closed',
      historyPolicy: 'read_only_recent',
      outboundFormat: 'im_short_or_silent',
    });

    expect(WORKING_MODE_PRESETS.task).toEqual({
      mode: 'task',
      collaborationActive: false,
      toolPolicy: 'dev_contextual',
      toolTier: 'full',
      streaming: 'progressive_with_progress',
      budget: { maxSteps: 40, wallMs: 600_000, resumable: true },
      approvalPolicy: 'auto_or_suspend',
      historyPolicy: 'read_write_main',
      outboundFormat: 'im_segments_chunked',
    });

    expect(WORKING_MODE_PRESETS.scheduled).toEqual({
      mode: 'scheduled',
      collaborationActive: false,
      toolPolicy: 'allowlist_only',
      toolTier: 'full',
      streaming: 'none',
      budget: { maxSteps: 12, wallMs: 120_000, resumable: false },
      approvalPolicy: 'unattended_strict',
      historyPolicy: 'isolated',
      outboundFormat: 'delivery_target',
    });

    expect(WORKING_MODE_PRESETS.subagent).toEqual({
      mode: 'subagent',
      collaborationActive: false,
      toolPolicy: 'attenuated_parent',
      toolTier: 'full',
      streaming: 'none',
      budget: { maxSteps: 16, wallMs: 180_000, resumable: true },
      approvalPolicy: 'escalate_or_inherit',
      historyPolicy: 'actor_scoped',
      outboundFormat: 'mail_return',
    });

    for (const mode of WORKING_MODES) {
      const preset = WORKING_MODE_PRESETS[mode];
      expect(isWorkingMode(mode)).toBe(true);
      expect(Object.isFrozen(preset)).toBe(true);
      expect(Object.isFrozen(preset.budget)).toBe(true);
    }
    expect(isWorkingMode('invalid')).toBe(false);
  });

  it('resolves mode specs from trigger flags, orthogonal collaborationActive, and validated overrides', () => {
    const ambient = resolveWorkingModeSpec({ triggerKind: 'im', ambient: true, collaborationActive: true });
    expect(ambient.mode).toBe('ambient');
    expect(ambient.collaborationActive).toBe(true);
    expect(ambient.budget).toEqual({ maxSteps: 2, wallMs: 15_000, resumable: false });
    expect(Object.isFrozen(ambient)).toBe(true);
    expect(Object.isFrozen(ambient.budget)).toBe(true);

    expect(resolveWorkingModeSpec({ triggerKind: 'scene_event' }).mode).toBe('ambient');
    expect(resolveWorkingModeSpec({ triggerKind: 'schedule' }).mode).toBe('scheduled');
    expect(resolveWorkingModeSpec({ triggerKind: 'subagent' }).mode).toBe('subagent');
    expect(resolveWorkingModeSpec({ triggerKind: 'resume' }).mode).toBe('task');
    expect(resolveWorkingModeSpec({ triggerKind: 'im', task: true }).mode).toBe('task');
    expect(resolveWorkingModeSpec({ triggerKind: 'im' }).mode).toBe('chat');

    const overridden = resolveWorkingModeSpec('chat', {
      collaborationActive: true,
      toolTier: 'full',
      streaming: 'progressive_with_progress',
      budget: { maxSteps: 20, wallMs: 90_000, resumable: true },
      approvalPolicy: 'auto_or_suspend',
      historyPolicy: 'actor_scoped',
      outboundFormat: 'im_segments_chunked',
    });
    expect(overridden).toEqual({
      mode: 'chat',
      collaborationActive: true,
      toolPolicy: 'pinned_and_discoverable',
      toolTier: 'full',
      streaming: 'progressive_with_progress',
      budget: { maxSteps: 20, wallMs: 90_000, resumable: true },
      approvalPolicy: 'auto_or_suspend',
      historyPolicy: 'actor_scoped',
      outboundFormat: 'im_segments_chunked',
    });
    expect(Object.isFrozen(overridden)).toBe(true);
    expect(Object.isFrozen(overridden.budget)).toBe(true);

    expect(() => resolveWorkingModeSpec('nonexistent' as WorkingMode)).toThrow(TypeError);
    expect(() => resolveWorkingModeSpec('chat', { budget: { maxSteps: 0 } })).toThrow(TypeError);
    expect(() => resolveWorkingModeSpec('chat', { budget: { wallMs: -100 } })).toThrow(TypeError);
  });

  it('bridges WorkingModeSpec.toolTier cleanly into ToolTier', () => {
    const chat = resolveWorkingModeSpec('chat');
    const ambient = resolveWorkingModeSpec('ambient');
    const task = resolveWorkingModeSpec('task');

    expect(deriveCatalogToolTier(chat, { isMasterPrivate: false })).toBe('chat');
    expect(deriveCatalogToolTier(chat, { isMasterPrivate: true })).toBe('master');
    expect(deriveCatalogToolTier(ambient, { isMasterPrivate: true })).toBe('chat');
    expect(deriveCatalogToolTier(task, { isMasterPrivate: false })).toBe('full');
  });
});

describe('TurnTrigger normalization', () => {
  it('normalizes all 5 canonical trigger kinds into frozen TurnTrigger objects', () => {
    expect(isTurnTriggerKind('im')).toBe(true);
    expect(isTurnTriggerKind('scene_event')).toBe(true);
    expect(isTurnTriggerKind('schedule')).toBe(true);
    expect(isTurnTriggerKind('subagent')).toBe(true);
    expect(isTurnTriggerKind('resume')).toBe(true);
    expect(isTurnTriggerKind('other')).toBe(false);

    const im = normalizeTurnTrigger({
      kind: 'im',
      sessionKey: 'im:group:100',
      platform: 'chat-platform',
      endpoint: 'bot-1',
      scope: 'group',
      sceneId: '100',
      senderId: 'user-1',
      text: 'hello',
      ambient: true,
      collaborationActive: true,
      metadata: { source: 'test' },
    });
    expect(im.kind).toBe('im');
    expect(im.principalId).toBe('user-1');
    expect(im.roles).toEqual(['user']);
    expect(im.collaborationActive).toBe(true);
    expect(Object.isFrozen(im)).toBe(true);
    expect(Object.isFrozen(im.metadata)).toBe(true);
    expect(resolveWorkingModeSpec(triggerToWorkingModeInput(im)).mode).toBe('ambient');

    const scene = normalizeTurnTrigger({
      kind: 'scene_event',
      sessionKey: 'scene:100',
      platform: 'chat-platform',
      endpoint: 'bot-1',
      scope: 'group',
      sceneId: '100',
      eventType: 'member_join',
      sceneEvents: ['Alice joined'],
    });
    expect(scene.kind).toBe('scene_event');
    expect(scene.eventTypes).toEqual(['member_join']);
    expect(scene.ambient).toBe(true);
    expect(resolveWorkingModeSpec(triggerToWorkingModeInput(scene)).mode).toBe('ambient');

    const schedule = normalizeTurnTrigger({
      kind: 'schedule',
      jobId: 'daily-digest',
      text: 'Summarize news',
      allowedTools: ['web_fetch'],
      createdBy: { userId: 'owner-1', roles: ['owner'] },
    });
    expect(schedule.kind).toBe('schedule');
    expect(schedule.sessionKey).toBe('schedule:daily-digest');
    expect(schedule.principalId).toBe('owner-1');
    expect(schedule.execPreset).toBe('readonly');
    expect(resolveWorkingModeSpec(triggerToWorkingModeInput(schedule)).mode).toBe('scheduled');

    const subagent = normalizeTurnTrigger({
      kind: 'subagent',
      sessionKey: 'subagent:coder:1',
      actorName: 'coder',
      senderActor: 'zhin',
      parentTurnId: 'turn-root',
      text: 'Inspect repo',
      allowedTools: ['read_file'],
    });
    expect(subagent.kind).toBe('subagent');
    expect(subagent.principalId).toBe('zhin');
    expect(resolveWorkingModeSpec(triggerToWorkingModeInput(subagent)).mode).toBe('subagent');

    const resume = normalizeTurnTrigger({
      kind: 'resume',
      suspensionId: 'susp-1',
      sessionKey: 'im:private:owner',
      parentTurnId: 'turn-1',
      text: 'approve',
      approved: true,
    });
    expect(resume.kind).toBe('resume');
    expect(resume.principalId).toBe('system:resume');
    expect(resolveWorkingModeSpec(triggerToWorkingModeInput(resume)).mode).toBe('task');
  });

  it('rejects malformed triggers fail-closed', () => {
    expect(() => normalizeTurnTrigger({ kind: 'unknown' } as unknown as TurnTriggerInput)).toThrow(TypeError);
    expect(() =>
      normalizeTurnTrigger({
        kind: 'im',
        sessionKey: '   ',
        platform: 'p',
        endpoint: 'e',
        scope: 'private',
        sceneId: 's',
        senderId: 'u',
      }),
    ).toThrow(TypeError);
    expect(() =>
      normalizeTurnTrigger({
        kind: 'schedule',
        jobId: '',
      }),
    ).toThrow(TypeError);
  });
});

describe('TurnPlanner (routeTurn & buildTurnPlan)', () => {
  it('routes specialist @mentions, subagent actors, and builds immutable TurnPlan', () => {
    const trigger = normalizeTurnTrigger({
      kind: 'im',
      sessionKey: 'im:private:owner',
      platform: 'dev-client',
      endpoint: 'ep-1',
      scope: 'private',
      sceneId: 'owner',
      senderId: 'owner',
      text: '@coder fix the test failure',
      task: true,
      collaborationActive: true,
    });

    const route = routeTurn(trigger, {
      specialists: [
        {
          name: 'coder',
          qualifiedName: 'root:coder',
          workingMode: 'task',
          modeOverrides: { budget: { maxSteps: 25 } },
        },
      ],
    });
    expect(route.actorId).toBe('coder');
    expect(route.routingSource).toBe('mention');
    expect(route.userText).toBe('fix the test failure');
    expect(route.mode.mode).toBe('task');
    expect(route.mode.budget.maxSteps).toBe(25);
    expect(route.mode.collaborationActive).toBe(true);

    const plan = buildTurnPlan({
      trigger,
      route,
      turnId: 'turn-123',
      traceId: 'trace-123',
      isMasterPrivate: true,
    });
    expect(Object.isFrozen(plan)).toBe(true);
    expect(Object.isFrozen(plan.budget)).toBe(true);
    expect(Object.isFrozen(plan.tools)).toBe(true);
    expect(Object.isFrozen(plan.context)).toBe(true);
    expect(Object.isFrozen(plan.execution)).toBe(true);
    expect(plan.tools).toEqual({
      policy: 'dev_contextual',
      workingModeTier: 'full',
      tier: 'full',
      collaborationToolsEnabled: true,
    });
    expect(plan.context.readHistory).toBe(true);
    expect(plan.context.writeHistory).toBe(true);
    expect(plan.execution.streaming).toBe('progressive_with_progress');
    expect(plan.execution.checkpointEnabled).toBe(true);
    expect(plan.execution.unattended).toBe(false);
  });

  it('derives read-only recent history for ambient and isolated history for scheduled', () => {
    const ambientTrigger = normalizeTurnTrigger({
      kind: 'im',
      sessionKey: 'scene:g1',
      platform: 'chat-net',
      endpoint: 'ep-1',
      scope: 'group',
      sceneId: 'g1',
      senderId: 'u2',
      text: 'anyone around?',
      ambient: true,
    });
    const ambientPlan = buildTurnPlan({
      trigger: ambientTrigger,
      route: routeTurn(ambientTrigger),
      isMasterPrivate: true,
    });
    expect(ambientPlan.tools.tier).toBe('chat');
    expect(ambientPlan.context.historyPolicy).toBe('read_only_recent');
    expect(ambientPlan.context.readHistory).toBe(true);
    expect(ambientPlan.context.writeHistory).toBe(false);
    expect(ambientPlan.context.maxHistoryMessages).toBe(20);
    expect(ambientPlan.execution.streaming).toBe('none');
    expect(ambientPlan.execution.approvalPolicy).toBe('fail_closed');
    expect(ambientPlan.execution.unattended).toBe(true);

    const scheduleTrigger = normalizeTurnTrigger({
      kind: 'schedule',
      jobId: 'morning-report',
      text: 'Run report',
      allowedTools: ['fetch_stats'],
    });
    const schedulePlan = buildTurnPlan({
      trigger: scheduleTrigger,
      route: routeTurn(scheduleTrigger),
    });
    expect(schedulePlan.context.historyPolicy).toBe('isolated');
    expect(schedulePlan.context.readHistory).toBe(false);
    expect(schedulePlan.context.writeHistory).toBe(false);
    expect(schedulePlan.context.maxHistoryMessages).toBe(0);
    expect(schedulePlan.tools.allowlist).toEqual(['fetch_stats']);
    expect(schedulePlan.execution.outboundFormat).toBe('delivery_target');
  });
});

describe('5-Stage TurnPipeline', () => {
  const baseImInput: TurnTriggerInput = {
    kind: 'im',
    sessionKey: 'im:private:u1',
    platform: 'chat-net',
    endpoint: 'ep-1',
    scope: 'private',
    sceneId: 'u1',
    senderId: 'u1',
    text: 'hello',
  };

  it('executes all 5 stages in order for completed outcomes', async () => {
    const stages: string[] = [];
    const settled: PipelineTurnOutcome[] = [];

    const pipeline = createTurnPipeline({
      gate: () => {
        stages.push('gate');
        return { allow: true };
      },
      route: (trigger) => {
        stages.push('route');
        return routeTurn(trigger);
      },
      plan: ({ trigger, route }) => {
        stages.push('plan');
        return buildTurnPlan({ trigger, route, turnId: 't-completed', traceId: 'tr-completed' });
      },
      execute: ({ plan }) => {
        stages.push('execute');
        expect(plan.mode.mode).toBe('chat');
        return {
          status: 'completed',
          output: [{ type: 'text', content: 'hi there' }],
          replyText: 'hi there',
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
          contentProvenance: 'clean',
        };
      },
      settle: {
        completed: (outcome, meta) => {
          stages.push('settle:completed');
          settled.push(outcome);
          expect(meta.plan?.turnId).toBe('t-completed');
        },
        always: (outcome) => {
          stages.push(`settle:always:${outcome.status}`);
        },
      },
    });

    const outcome = await pipeline.run(baseImInput);
    expect(stages).toEqual(['gate', 'route', 'plan', 'execute', 'settle:completed', 'settle:always:completed']);
    expect(outcome.status).toBe('completed');
    if (outcome.status === 'completed') {
      expect(outcome.replyText).toBe('hi there');
      expect(outcome.output).toEqual([{ type: 'text', content: 'hi there' }]);
      expect(outcome.contentProvenance).toBe('clean');
    }
    expect(settled).toHaveLength(1);
  });

  it('short-circuits at gate to { status: "silent", reason } without allocating resources', async () => {
    const routeSpy = vi.fn();
    const planSpy = vi.fn();
    const executeSpy = vi.fn();
    const settleSpy = vi.fn();

    const pipeline = createTurnPipeline({
      gate: () => ({ allow: false, reason: 'conversation_muted' }),
      route: routeSpy,
      plan: planSpy,
      execute: executeSpy,
      settle: settleSpy,
    });

    const outcome = await pipeline.run(baseImInput);
    expect(outcome.status).toBe('silent');
    if (outcome.status === 'silent') {
      expect(outcome.stage).toBe('gate');
      expect(outcome.reason).toBe('conversation_muted');
      expect(outcome.plan).toBeUndefined();
    }
    expect(routeSpy).not.toHaveBeenCalled();
    expect(planSpy).not.toHaveBeenCalled();
    expect(executeSpy).not.toHaveBeenCalled();
    expect(settleSpy).toHaveBeenCalledTimes(1);
    expect(settleSpy.mock.calls[0]?.[0]).toMatchObject({
      status: 'silent',
      stage: 'gate',
      reason: 'conversation_muted',
    });
  });

  it('returns immediately with suspension metadata so caller releases the Mailbox lane, then supports resume', async () => {
    let laneHeld = true;
    const laneReleases: string[] = [];

    const pipeline = createTurnPipeline({
      execute: ({ trigger, plan }) => {
        if (trigger.kind === 'im') {
          return {
            status: 'suspended',
            suspension: {
              suspensionId: 'susp-42',
              reason: 'approval_required',
              prompt: 'Approve deploying release?',
              toolCallId: 'tc-1',
              toolName: 'bash',
              checkpointId: 'ckpt-42',
            },
          };
        }
        expect(trigger.kind).toBe('resume');
        expect(plan.mode.mode).toBe('task');
        return {
          status: 'completed',
          output: [{ type: 'text', content: 'Deployed after approval' }],
          replyText: 'Deployed after approval',
        };
      },
      settle: {
        suspended: (outcome) => {
          if (outcome.suspension.releaseMailboxLane) {
            laneHeld = false;
            laneReleases.push(outcome.suspension.sessionKey);
          }
        },
      },
    });

    const suspendedOutcome = await pipeline.run({
      ...baseImInput,
      task: true,
    });
    expect(suspendedOutcome.status).toBe('suspended');
    if (suspendedOutcome.status === 'suspended') {
      expect(suspendedOutcome.suspension.suspensionId).toBe('susp-42');
      expect(suspendedOutcome.suspension.reason).toBe('approval_required');
      expect(suspendedOutcome.suspension.releaseMailboxLane).toBe(true);
      expect(suspendedOutcome.suspension.resumeTriggerKind).toBe('resume');
      expect(suspendedOutcome.suspension.sessionKey).toBe('im:private:u1');
      expect(suspendedOutcome.suspension.turnId).toBe(suspendedOutcome.plan.turnId);
    }
    expect(laneHeld).toBe(false);
    expect(laneReleases).toEqual(['im:private:u1']);

    const resumedOutcome = await pipeline.run({
      kind: 'resume',
      suspensionId: 'susp-42',
      sessionKey: 'im:private:u1',
      parentTurnId: suspendedOutcome.status === 'suspended' ? suspendedOutcome.suspension.turnId : undefined,
      approved: true,
      text: 'approved',
    });
    expect(resumedOutcome.status).toBe('completed');
    if (resumedOutcome.status === 'completed') {
      expect(resumedOutcome.replyText).toBe('Deployed after approval');
    }
  });

  it('settles failed outcomes cleanly when execute throws, times out, or returns failed', async () => {
    const failures: PipelineTurnOutcome[] = [];
    const pipeline = createTurnPipeline({
      execute: () => {
        throw new Error('upstream LLM unavailable');
      },
      settle: {
        failed: (outcome) => {
          failures.push(outcome);
        },
      },
    });

    const outcome = await pipeline.run(baseImInput);
    expect(outcome.status).toBe('failed');
    if (outcome.status === 'failed') {
      expect(outcome.stage).toBe('execute');
      expect(outcome.error.code).toBe('turn_execution_failed');
      expect(outcome.error.message).toBe('upstream LLM unavailable');
      expect(outcome.error.retryable).toBe(true);
    }
    expect(failures).toHaveLength(1);

    const timeoutPipeline = createTurnPipeline({
      execute: ({ signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        }),
    });
    const timedOut = await timeoutPipeline.run(baseImInput, {
      modeOverrides: { budget: { wallMs: 20 } },
    });
    expect(timedOut.status).toBe('failed');
    if (timedOut.status === 'failed') {
      expect(timedOut.stage).toBe('execute');
      expect(timedOut.error.code).toBe('turn_timeout');
      expect(timedOut.error.retryable).toBe(false);
    }

    const silentPipeline = createTurnPipeline({
      execute: () => ({ status: 'silent', reason: 'ambient_declined' }),
    });
    const silentOutcome = await silentPipeline.run({ ...baseImInput, ambient: true });
    expect(silentOutcome.status).toBe('silent');
    if (silentOutcome.status === 'silent') {
      expect(silentOutcome.stage).toBe('execute');
      expect(silentOutcome.reason).toBe('ambient_declined');
      expect(silentOutcome.mode?.mode).toBe('ambient');
    }
  });

  it('converts TurnOutcome via pipelineResultFromTurnOutcome including silent-on-empty ambient mode', () => {
    const usage = { prompt_tokens: 5, completion_tokens: 0, total_tokens: 5 };
    expect(
      pipelineResultFromTurnOutcome(
        { status: 'completed', output: [], usage },
        { silentOnEmpty: true },
      ),
    ).toEqual({ status: 'silent', reason: 'empty_output', usage });

    expect(
      pipelineResultFromTurnOutcome({ status: 'budget_exceeded', budget: 'maxSteps', usage }),
    ).toEqual({
      status: 'failed',
      error: { code: 'budget_exceeded', message: 'maxSteps', retryable: false },
      usage,
    });
  });
});

describe('Live Ingress WorkingModeSpec wiring', () => {
  it('resolves ingress WorkingModeSpec and timeout defaults for chat vs ambient vs liveRoom', () => {
    const chatMode = resolveIngressWorkingMode({ ambient: false });
    expect(chatMode.mode).toBe('chat');
    expect(chatMode.streaming).toBe('progressive_im');
    expect(resolveIngressTurnTimeoutMs(undefined, chatMode)).toBe(60_000);
    expect(resolveIngressTurnTimeoutMs(25_000, chatMode)).toBe(25_000);

    const ambientMode = resolveIngressWorkingMode({ ambient: true });
    expect(ambientMode.mode).toBe('ambient');
    expect(ambientMode.streaming).toBe('none');
    expect(ambientMode.approvalPolicy).toBe('fail_closed');
    expect(ambientMode.toolTier).toBe('chat');
    expect(resolveIngressTurnTimeoutMs(undefined, ambientMode)).toBe(15_000);
    expect(resolveIngressTurnTimeoutMs(12_000, ambientMode)).toBe(12_000);

    const liveMode = resolveIngressWorkingMode({ ambient: false, liveRoom: true });
    expect(liveMode.mode).toBe('chat');
    expect(liveMode.streaming).toBe('none');
    expect(liveMode.approvalPolicy).toBe('fail_closed');

    const collabMode = resolveIngressWorkingMode({
      ambient: false,
      entryAgentName: 'zhin',
      capabilities: {
        agents: [
          { name: 'zhin' } as never,
          { name: 'researcher' } as never,
        ],
      },
    });
    expect(collabMode.collaborationActive).toBe(true);
  });

  it('wires resolveWorkingModeSpec into executeAdmittedMailTurn for chat and ambient turns', async () => {
    const runAdmitted = async (ambient: boolean) => {
      const capturedRequests: TurnRequest[] = [];
      const streamHandle = {
        minIntervalMs: 50,
        receipt: undefined,
        confirmed: [],
        update: vi.fn(),
        finish: vi.fn(async () => ({ status: 'sent', parts: [] })),
        cancel: vi.fn(async () => ({ status: 'suppressed', parts: [] })),
      };
      const controller = new AbortController();
      const conversation = {
        kind: 'group' as const,
        id: 'group-1',
        endpoint: { adapter: 'chat-net', id: 'chat-net' },
      };
      const message = {
        id: 'msg-1',
        endpointId: 'ep-1',
        origin: 'human' as const,
        content: 'hello',
        locale: 'zh-CN' as const,
        conversation,
        sender: { id: 'user-1', name: 'User One' },
        metadata: {},
        message: { id: 'msg-1' },
        $reply: vi.fn(async () => ({ status: 'sent' as const })),
      };
      const admission = {
        kind: 'run' as const,
        text: 'hello',
        signal: controller.signal,
        facts: { queuedMs: 0, mergedMessages: 1, supersededPrevious: false },
        participants: [{ senderId: 'user-1', texts: ['hello'] }],
        batch: [],
        mail: { engagementId: 'eng-1', id: 'mail-1', to: 'zhin', from: { kind: 'human', id: 'user-1' } },
        harness: {},
        markDelivered: vi.fn(),
        markActed: vi.fn(),
        staleCheck: () => ({ kind: 'fresh' as const }),
        release: vi.fn(),
      };
      const turnAccess = {
        origin: {
          kind: 'im' as const,
          conversation,
          platform: 'chat-net',
          endpoint: 'ep-1',
          scope: 'group' as const,
          sceneId: 'group-1',
        },
        principal: { subjectId: 'user-1', roles: ['user'] },
        policy: { permissions: ['user'], unattended: false },
      };
      const sessionKey = runtimeImSessionKey(turnAccess, process.cwd());
      const result = await executeAdmittedMailTurn({
        message: message as never,
        lease: { active: true, stopSignal: controller.signal, value: {}, release: vi.fn() } as never,
        snapshot: { capabilities: new Map(), resources: new Map(), projections: new Map() } as never,
        requester: 'root' as never,
        operationSession: undefined,
        operationSignal: undefined,
        turnId: `turn-${ambient ? 'ambient' : 'chat'}`,
        sessionKey,
        senderId: 'user-1',
        senderRoles: { hostRole: undefined } as never,
        ownerId: 'owner-1',
        effectiveAdapter: 'chat-net',
        turnAccess,
        conversationSequence: undefined,
        sceneEvents: [],
        inbound: { text: 'hello', sttApplied: false } as never,
        liveRoom: false,
        ambient,
        sceneMerge: false,
        gate: undefined,
        mailbox: { config: { live: { mode: 'window' } } } as never,
        admission: admission as never,
        venueRoute: undefined,
        trigger: undefined,
        projectRoot: process.cwd(),
        im: {
          endpoints: {
            captureOperation: () => ({
              openReplyStream: () => streamHandle,
              release: vi.fn(),
            }),
          },
          createInteraction: () => ({ ask: vi.fn() }),
          inboundMediaRoots: () => [],
          inboundMediaOrigins: () => [],
          resolveConversationReference: vi.fn(),
          readConversationContext: vi.fn(),
          commitConversationContext: vi.fn(),
          send: vi.fn(async () => ({ status: 'sent' })),
        } as never,
        runtime: {
          executeLeased: vi.fn(async (_lease, _requester, req: TurnRequest) => {
            capturedRequests.push(req);
            return {
              status: 'completed' as const,
              output: [{ type: 'text' as const, content: 'ok' }],
              usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
            };
          }),
        } as never,
        ingress: {
          read: vi.fn(async () => ({
            generation: 1,
            owner: 'root',
            tools: [],
            skills: [],
            agents: [],
            mcp: [],
            promptSections: [],
          })),
        } as never,
        agent: {
          service: {
            getAgentConfig: () => undefined,
            getBindingRegistry: () => ({ requireZhinBinding: () => ({ name: 'zhin', mcpServers: [] }) }),
          },
          agent: { getUserProfiles: () => undefined },
          traceRuntime: { record: vi.fn() },
          semanticMemory: null,
          approvalReviewer: {},
          approvalJudgment: {},
        } as never,
        approvalPort: undefined,
        assistantStatus: undefined,
        intentResolver: undefined,
        sceneFactRefresher: {} as never,
        reactionPacer: {} as never,
        audit: vi.fn(),
        reply: message.$reply as never,
        withInference: async (_inferInput, run) =>
          run({ snapshot: {}, graph: { purposes: {} }, client: {}, resolve: vi.fn() } as never),
        hooks: {
          setProfileOperation: vi.fn(),
          setModelStartedAt: vi.fn(),
          markSpoke: vi.fn(),
          isCapabilityActive: () => true,
          staleReplyBlocked: () => false,
          outboundBlocked: () => false,
        },
      });
      return { result, request: capturedRequests[0]! };
    };

    const chatRun = await runAdmitted(false);
    expect(chatRun.result.workingMode.mode).toBe('chat');
    expect(chatRun.result.workingMode.budget.wallMs).toBe(60_000);
    expect(chatRun.result.workingMode.streaming).toBe('progressive_im');
    expect(chatRun.request.input.metadata?.[WORKING_MODE_METADATA_KEY]).toEqual(chatRun.result.workingMode);
    expect(chatRun.request.ports.reply?.openStream?.()).toBeDefined();

    const ambientRun = await runAdmitted(true);
    expect(ambientRun.result.workingMode.mode).toBe('ambient');
    expect(ambientRun.result.workingMode.budget).toEqual({ maxSteps: 2, wallMs: 15_000, resumable: false });
    expect(ambientRun.result.workingMode.streaming).toBe('none');
    expect(ambientRun.result.workingMode.approvalPolicy).toBe('fail_closed');
    expect(ambientRun.request.input.metadata?.[AMBIENT_ENGAGEMENT_METADATA_KEY]).toBe('ambient');
    expect(ambientRun.request.input.metadata?.[WORKING_MODE_METADATA_KEY]).toEqual(ambientRun.result.workingMode);
    expect(ambientRun.request.ports.reply?.openStream).toBeUndefined();
    expect(ambientRun.request.ports.approval?.available).toBe(false);
  });
});
