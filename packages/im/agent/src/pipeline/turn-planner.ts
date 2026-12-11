import { randomUUID } from 'node:crypto';
import type { ToolTier } from '../tool-catalog/types.js';
import { triggerToWorkingModeInput, type TurnTrigger } from './turn-trigger.js';
import {
  deriveCatalogToolTier,
  resolveWorkingModeSpec,
  type WorkingMode,
  type WorkingModeApprovalPolicy,
  type WorkingModeBudget,
  type WorkingModeHistoryPolicy,
  type WorkingModeOutboundFormat,
  type WorkingModeOverrides,
  type WorkingModeSpec,
  type WorkingModeStreaming,
  type WorkingModeToolPolicy,
  type WorkingModeToolTier,
} from './working-mode.js';

export const DEFAULT_ENTRY_ACTOR_ID = 'zhin';
export const DEFAULT_RECENT_HISTORY_LIMIT = 20;

export interface TurnSpecialistDescriptor {
  readonly id?: string;
  readonly name: string;
  readonly qualifiedName?: string;
  readonly description?: string;
  readonly platforms?: readonly string[];
  readonly workingMode?: WorkingMode;
  readonly modeOverrides?: WorkingModeOverrides;
}

export interface RouteTurnOptions {
  readonly defaultActorId?: string;
  readonly specialists?: readonly TurnSpecialistDescriptor[];
  readonly preferredActorId?: string;
  readonly modeOverrides?: WorkingModeOverrides;
  readonly resolveSpecialist?: (trigger: TurnTrigger) => TurnSpecialistDescriptor | undefined;
}

export interface TurnRouteResult {
  readonly mode: WorkingModeSpec;
  readonly actorId: string;
  readonly userText: string;
  readonly routingSource: 'explicit' | 'mention' | 'platform' | 'subagent' | 'resume' | 'default';
  readonly specialist?: TurnSpecialistDescriptor;
}

export interface TurnPlanBudget extends WorkingModeBudget {
  readonly maxTokens?: number;
}

export interface TurnPlanTools {
  readonly policy: WorkingModeToolPolicy;
  readonly workingModeTier: WorkingModeToolTier;
  readonly tier: ToolTier;
  readonly collaborationToolsEnabled: boolean;
  readonly allowlist?: readonly string[];
}

export interface TurnPlanContext {
  readonly historyPolicy: WorkingModeHistoryPolicy;
  readonly readHistory: boolean;
  readonly writeHistory: boolean;
  readonly maxHistoryMessages?: number;
  readonly includeSceneEvents: boolean;
  readonly metadata: Readonly<Record<string, unknown>>;
}

export interface TurnPlanExecution {
  readonly streaming: WorkingModeStreaming;
  readonly approvalPolicy: WorkingModeApprovalPolicy;
  readonly outboundFormat: WorkingModeOutboundFormat;
  readonly unattended: boolean;
  readonly checkpointEnabled: boolean;
}

/** Immutable execution plan derived from a normalized `TurnTrigger` and routed `WorkingModeSpec`. */
export interface TurnPlan {
  readonly turnId: string;
  readonly traceId: string;
  readonly sessionKey: string;
  readonly trigger: TurnTrigger;
  readonly route: TurnRouteResult;
  readonly mode: WorkingModeSpec;
  readonly budget: TurnPlanBudget;
  readonly tools: TurnPlanTools;
  readonly context: TurnPlanContext;
  readonly execution: TurnPlanExecution;
}

export interface BuildTurnPlanInput {
  readonly trigger: TurnTrigger;
  readonly route: TurnRouteResult;
  readonly turnId?: string;
  readonly traceId?: string;
  readonly isMasterPrivate?: boolean;
  readonly recentHistoryLimit?: number;
  readonly maxTokens?: number;
  readonly budgetOverrides?: Partial<WorkingModeBudget>;
  readonly allowlist?: readonly string[];
  readonly includeSceneEvents?: boolean;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

function findSpecialist(
  specialists: readonly TurnSpecialistDescriptor[] | undefined,
  actorName: string,
): TurnSpecialistDescriptor | undefined {
  if (!specialists?.length) return undefined;
  return specialists.find(
    (item) => item.name === actorName || item.qualifiedName === actorName || item.id === actorName,
  );
}

function mergeOverrides(
  specialist: TurnSpecialistDescriptor | undefined,
  explicit: WorkingModeOverrides | undefined,
): WorkingModeOverrides | undefined {
  if (!specialist?.modeOverrides && !explicit) return undefined;
  const budget = specialist?.modeOverrides?.budget || explicit?.budget
    ? { ...specialist?.modeOverrides?.budget, ...explicit?.budget }
    : undefined;
  return {
    ...specialist?.modeOverrides,
    ...explicit,
    ...(budget ? { budget } : {}),
  };
}

/**
 * Resolves the active `WorkingModeSpec` and specialist/actor binding for a `TurnTrigger`.
 */
export function routeTurn(trigger: TurnTrigger, options: RouteTurnOptions = {}): TurnRouteResult {
  const defaultActorId = options.defaultActorId?.trim() || DEFAULT_ENTRY_ACTOR_ID;
  const specialists = options.specialists ?? [];
  let actorId = defaultActorId;
  let userText = trigger.text;
  let routingSource: TurnRouteResult['routingSource'] = 'default';
  let specialist: TurnSpecialistDescriptor | undefined;

  if (trigger.kind === 'subagent') {
    specialist = findSpecialist(specialists, trigger.actorName);
    actorId = specialist?.name ?? trigger.actorName;
    routingSource = 'subagent';
  } else if (options.resolveSpecialist) {
    specialist = options.resolveSpecialist(trigger);
    if (specialist) {
      actorId = specialist.name;
      routingSource = trigger.kind === 'resume' ? 'resume' : 'explicit';
    }
  } else {
    const preferred = options.preferredActorId
      ?? (trigger.kind === 'im' || trigger.kind === 'resume' ? trigger.preferredAgent : undefined);
    if (preferred) {
      if (preferred !== defaultActorId) {
        specialist = findSpecialist(specialists, preferred);
        if (specialists.length > 0 && !specialist) {
          throw new Error(`Preferred specialist Agent is unavailable: ${preferred}`);
        }
        actorId = specialist?.name ?? preferred;
      }
      routingSource = trigger.kind === 'resume' ? 'resume' : 'explicit';
    } else if (trigger.kind === 'im' || trigger.kind === 'resume') {
      const mentionMatch = trigger.text.match(/^@([^\s:：]+)[:：]?\s*/u);
      if (mentionMatch && specialists.length > 0) {
        const mentionName = mentionMatch[1]?.toLowerCase() ?? '';
        const matched = specialists.find((item) => item.name.toLowerCase() === mentionName);
        if (matched) {
          specialist = matched;
          actorId = matched.name;
          userText = trigger.text.slice(mentionMatch[0].length).trim() || trigger.text;
          routingSource = 'mention';
        }
      }
      if (!specialist && trigger.kind === 'im' && specialists.length > 0) {
        const platformMatches = specialists.filter((item) => item.platforms?.includes(trigger.platform));
        if (platformMatches.length > 1) {
          throw new Error(
            `Multiple specialist Agents target platform ${trigger.platform}: ${platformMatches.map((item) => item.qualifiedName ?? item.name).join(', ')}`,
          );
        }
        if (platformMatches[0]) {
          specialist = platformMatches[0];
          actorId = specialist.name;
          routingSource = 'platform';
        }
      }
    }
  }

  const baseModeInput = triggerToWorkingModeInput(trigger);
  const modeInput = specialist?.workingMode && trigger.modeHint === undefined
    ? { ...baseModeInput, mode: specialist.workingMode }
    : baseModeInput;
  const liveOverrides: WorkingModeOverrides | undefined =
    trigger.kind === 'im' && trigger.liveDanmaku && modeInput.mode === undefined && !trigger.ambient
      ? { streaming: 'none', approvalPolicy: 'fail_closed' }
      : undefined;
  const overrides = mergeOverrides(
    specialist,
    liveOverrides || options.modeOverrides
      ? {
          ...liveOverrides,
          ...options.modeOverrides,
          ...(options.modeOverrides?.budget ? { budget: options.modeOverrides.budget } : {}),
        }
      : undefined,
  );
  const mode = resolveWorkingModeSpec(modeInput, overrides);

  return Object.freeze({
    mode,
    actorId,
    userText,
    routingSource,
    ...(specialist ? { specialist: Object.freeze({ ...specialist }) } : {}),
  });
}

/**
 * Builds an immutable `TurnPlan` containing mode-derived budget, tool tier,
 * history/context policy, and execution controls.
 */
export function buildTurnPlan(input: BuildTurnPlanInput): TurnPlan {
  const { trigger, route } = input;
  const mode = route.mode;
  const turnId = input.turnId?.trim() || randomUUID();
  const traceId = input.traceId?.trim() || randomUUID();

  const maxSteps = input.budgetOverrides?.maxSteps ?? mode.budget.maxSteps;
  const wallMs = input.budgetOverrides?.wallMs ?? mode.budget.wallMs;
  const resumable = input.budgetOverrides?.resumable ?? mode.budget.resumable;
  const budget: TurnPlanBudget = Object.freeze({
    maxSteps,
    wallMs,
    resumable,
    ...(input.maxTokens !== undefined ? { maxTokens: input.maxTokens } : {}),
  });

  const allowlist = input.allowlist
    ?? (trigger.kind === 'schedule' || trigger.kind === 'subagent' ? trigger.allowedTools : undefined);
  const tools: TurnPlanTools = Object.freeze({
    policy: mode.toolPolicy,
    workingModeTier: mode.toolTier,
    tier: deriveCatalogToolTier(mode, { isMasterPrivate: input.isMasterPrivate }),
    collaborationToolsEnabled: mode.collaborationActive,
    ...(allowlist ? { allowlist: Object.freeze([...allowlist]) } : {}),
  });

  const readHistory = mode.historyPolicy !== 'isolated';
  const writeHistory = mode.historyPolicy === 'read_write_main' || mode.historyPolicy === 'actor_scoped';
  const maxHistoryMessages = mode.historyPolicy === 'read_only_recent'
    ? (input.recentHistoryLimit ?? DEFAULT_RECENT_HISTORY_LIMIT)
    : mode.historyPolicy === 'isolated'
      ? 0
      : input.recentHistoryLimit;
  const includeSceneEvents = input.includeSceneEvents
    ?? (trigger.kind === 'scene_event'
      || (trigger.kind === 'im' && trigger.scope !== 'private'));
  const context: TurnPlanContext = Object.freeze({
    historyPolicy: mode.historyPolicy,
    readHistory,
    writeHistory,
    ...(maxHistoryMessages !== undefined ? { maxHistoryMessages } : {}),
    includeSceneEvents,
    metadata: Object.freeze({
      ...trigger.metadata,
      ...input.metadata,
    }),
  });

  const unattended = mode.mode === 'scheduled'
    || mode.mode === 'ambient'
    || mode.approvalPolicy === 'unattended_strict'
    || mode.approvalPolicy === 'fail_closed';
  const execution: TurnPlanExecution = Object.freeze({
    streaming: mode.streaming,
    approvalPolicy: mode.approvalPolicy,
    outboundFormat: mode.outboundFormat,
    unattended,
    checkpointEnabled: budget.resumable,
  });

  return Object.freeze({
    turnId,
    traceId,
    sessionKey: trigger.sessionKey,
    trigger,
    route,
    mode,
    budget,
    tools,
    context,
    execution,
  });
}
