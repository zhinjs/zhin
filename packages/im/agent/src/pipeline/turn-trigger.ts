import { randomUUID } from 'node:crypto';
import type { TurnScope } from '../turn/turn-ingress.js';
import { isWorkingMode, type WorkingMode, type WorkingModeInputObject } from './working-mode.js';

export const TURN_TRIGGER_KINDS = ['im', 'scene_event', 'schedule', 'subagent', 'resume'] as const;

/** Canonical ingress trigger sources normalized before entering the 5-stage `TurnPipeline`. */
export type TurnTriggerKind = (typeof TURN_TRIGGER_KINDS)[number];

const VALID_TRIGGER_KINDS = new Set<string>(TURN_TRIGGER_KINDS);
const VALID_SCOPES = new Set<TurnScope>(['private', 'group', 'channel']);

interface TurnTriggerShared {
  readonly triggerId: string;
  readonly sessionKey: string;
  readonly text: string;
  readonly principalId: string;
  readonly receivedAt: number;
  readonly modeHint?: WorkingMode;
  readonly collaborationActive: boolean;
  readonly metadata: Readonly<Record<string, unknown>>;
}

interface TurnTriggerInputBase {
  readonly triggerId?: string;
  readonly sessionKey?: string;
  readonly text?: string;
  readonly principalId?: string;
  readonly receivedAt?: number;
  readonly modeHint?: WorkingMode;
  readonly collaborationActive?: boolean;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface ImTurnTriggerInput extends TurnTriggerInputBase {
  readonly kind: 'im';
  readonly sessionKey: string;
  readonly platform: string;
  readonly endpoint: string;
  readonly scope: TurnScope;
  readonly sceneId: string;
  readonly senderId: string;
  readonly senderName?: string;
  readonly roles?: readonly string[];
  readonly messageId?: string;
  readonly conversationSequence?: number;
  readonly ambient?: boolean;
  readonly liveDanmaku?: boolean;
  readonly task?: boolean;
  readonly preferredAgent?: string;
  readonly locale?: string;
}

export interface ImTurnTrigger extends TurnTriggerShared {
  readonly kind: 'im';
  readonly platform: string;
  readonly endpoint: string;
  readonly scope: TurnScope;
  readonly sceneId: string;
  readonly senderId: string;
  readonly senderName?: string;
  readonly roles: readonly string[];
  readonly messageId?: string;
  readonly conversationSequence?: number;
  readonly ambient: boolean;
  readonly liveDanmaku: boolean;
  readonly task: boolean;
  readonly preferredAgent?: string;
  readonly locale?: string;
}

export interface SceneEventTurnTriggerInput extends TurnTriggerInputBase {
  readonly kind: 'scene_event';
  readonly sessionKey: string;
  readonly platform: string;
  readonly endpoint: string;
  readonly scope: TurnScope;
  readonly sceneId: string;
  readonly eventTypes?: readonly string[];
  readonly eventType?: string;
  readonly sceneEvents?: readonly string[];
  readonly throughSequence?: number;
  readonly senderId?: string;
  readonly ambient?: boolean;
}

export interface SceneEventTurnTrigger extends TurnTriggerShared {
  readonly kind: 'scene_event';
  readonly platform: string;
  readonly endpoint: string;
  readonly scope: TurnScope;
  readonly sceneId: string;
  readonly eventTypes: readonly string[];
  readonly sceneEvents: readonly string[];
  readonly throughSequence?: number;
  readonly ambient: boolean;
}

export interface ScheduleTurnTriggerInput extends TurnTriggerInputBase {
  readonly kind: 'schedule';
  readonly jobId: string;
  readonly createdBy?: Readonly<{
    readonly userId: string;
    readonly name?: string;
    readonly roles?: readonly string[];
  }>;
  readonly senderId?: string;
  readonly preview?: boolean;
  readonly allowedTools?: readonly string[];
  readonly allowedSkills?: readonly string[];
  readonly execPreset?: 'readonly' | 'network';
  readonly allowedDomains?: readonly string[];
  readonly deliveryTarget?: Readonly<Record<string, unknown>>;
}

export interface ScheduleTurnTrigger extends TurnTriggerShared {
  readonly kind: 'schedule';
  readonly jobId: string;
  readonly createdBy?: Readonly<{
    readonly userId: string;
    readonly name?: string;
    readonly roles: readonly string[];
  }>;
  readonly preview: boolean;
  readonly allowedTools?: readonly string[];
  readonly allowedSkills?: readonly string[];
  readonly execPreset: 'readonly' | 'network';
  readonly allowedDomains: readonly string[];
  readonly deliveryTarget?: Readonly<Record<string, unknown>>;
}

export interface SubagentTurnTriggerInput extends TurnTriggerInputBase {
  readonly kind: 'subagent';
  readonly sessionKey: string;
  readonly actorName: string;
  readonly parentTurnId?: string;
  readonly parentSessionKey?: string;
  readonly engagementId?: string;
  readonly mailId?: string;
  readonly senderId?: string;
  readonly senderActor?: string;
  readonly inheritedMode?: WorkingMode;
  readonly allowedTools?: readonly string[];
}

export interface SubagentTurnTrigger extends TurnTriggerShared {
  readonly kind: 'subagent';
  readonly actorName: string;
  readonly parentTurnId?: string;
  readonly parentSessionKey?: string;
  readonly engagementId?: string;
  readonly mailId?: string;
  readonly senderActor?: string;
  readonly inheritedMode?: WorkingMode;
  readonly allowedTools?: readonly string[];
}

export interface ResumeTurnTriggerInput extends TurnTriggerInputBase {
  readonly kind: 'resume';
  readonly suspensionId: string;
  readonly sessionKey: string;
  readonly parentTurnId?: string;
  readonly resumedMode?: WorkingMode;
  readonly senderId?: string;
  readonly approved?: boolean;
  readonly payload?: unknown;
  readonly preferredAgent?: string;
}

export interface ResumeTurnTrigger extends TurnTriggerShared {
  readonly kind: 'resume';
  readonly suspensionId: string;
  readonly parentTurnId?: string;
  readonly resumedMode?: WorkingMode;
  readonly approved?: boolean;
  readonly payload?: unknown;
  readonly preferredAgent?: string;
}

export type TurnTriggerInput =
  | ImTurnTriggerInput
  | SceneEventTurnTriggerInput
  | ScheduleTurnTriggerInput
  | SubagentTurnTriggerInput
  | ResumeTurnTriggerInput;

/** Normalized, immutable trigger accepted by the 5-stage `TurnPipeline`. */
export type TurnTrigger =
  | ImTurnTrigger
  | SceneEventTurnTrigger
  | ScheduleTurnTrigger
  | SubagentTurnTrigger
  | ResumeTurnTrigger;

/** Type guard for canonical `TurnTriggerKind` values. */
export function isTurnTriggerKind(value: unknown): value is TurnTriggerKind {
  return typeof value === 'string' && VALID_TRIGGER_KINDS.has(value);
}

function requireNonEmpty(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError(`TurnTrigger ${field} is required`);
  }
  return value.trim();
}

function requireScope(value: unknown, field: string): TurnScope {
  if (typeof value !== 'string' || !VALID_SCOPES.has(value as TurnScope)) {
    throw new TypeError(`TurnTrigger ${field} is invalid: ${String(value)}`);
  }
  return value as TurnScope;
}

function freezeValue<T>(value: T): T {
  if (Array.isArray(value)) {
    return Object.freeze(value.map((item) => freezeValue(item))) as T;
  }
  if (!value || typeof value !== 'object') return value;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  return Object.freeze(
    Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, freezeValue(v)]),
    ),
  ) as T;
}

function normalizeOptionalMode(value: unknown, field: string): WorkingMode | undefined {
  if (value === undefined) return undefined;
  if (!isWorkingMode(value)) {
    throw new TypeError(`TurnTrigger ${field} is invalid: ${String(value)}`);
  }
  return value;
}

function normalizeTimestamp(value: unknown): number {
  if (value === undefined) return Date.now();
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new TypeError(`TurnTrigger receivedAt must be a non-negative finite number`);
  }
  return value;
}

function normalizeSharedFields(
  input: TurnTriggerInputBase,
  sessionKey: string,
  defaultPrincipalId: string,
): TurnTriggerShared {
  const modeHint = normalizeOptionalMode(input.modeHint, 'modeHint');
  const triggerId = typeof input.triggerId === 'string' && input.triggerId.trim()
    ? input.triggerId.trim()
    : randomUUID();
  const principalId = typeof input.principalId === 'string' && input.principalId.trim()
    ? input.principalId.trim()
    : defaultPrincipalId;
  return {
    triggerId,
    sessionKey,
    text: typeof input.text === 'string' ? input.text : '',
    principalId,
    receivedAt: normalizeTimestamp(input.receivedAt),
    ...(modeHint ? { modeHint } : {}),
    collaborationActive: Boolean(input.collaborationActive),
    metadata: freezeValue(input.metadata ? { ...input.metadata } : {}),
  };
}

/** Normalizes any raw trigger (`im`, `scene_event`, `schedule`, `subagent`, `resume`) into an immutable `TurnTrigger`. */
export function normalizeTurnTrigger(input: TurnTriggerInput | TurnTrigger): TurnTrigger {
  if (!input || typeof input !== 'object' || !isTurnTriggerKind(input.kind)) {
    throw new TypeError(`Unsupported TurnTrigger kind: ${String((input as { kind?: unknown } | undefined)?.kind)}`);
  }

  switch (input.kind) {
    case 'im': {
      const sessionKey = requireNonEmpty(input.sessionKey, 'sessionKey');
      const platform = requireNonEmpty(input.platform, 'platform');
      const endpoint = requireNonEmpty(input.endpoint, 'endpoint');
      const scope = requireScope(input.scope, 'scope');
      const sceneId = requireNonEmpty(input.sceneId, 'sceneId');
      const senderId = requireNonEmpty(input.senderId, 'senderId');
      const shared = normalizeSharedFields(input, sessionKey, senderId);
      const roles = Object.freeze(
        Array.isArray(input.roles) && input.roles.length > 0
          ? input.roles.filter((r): r is string => typeof r === 'string' && r.length > 0)
          : ['user'],
      );
      return Object.freeze({
        ...shared,
        kind: 'im',
        platform,
        endpoint,
        scope,
        sceneId,
        senderId,
        ...(input.senderName ? { senderName: input.senderName } : {}),
        roles,
        ...(input.messageId ? { messageId: input.messageId } : {}),
        ...(input.conversationSequence !== undefined ? { conversationSequence: input.conversationSequence } : {}),
        ambient: Boolean(input.ambient),
        liveDanmaku: Boolean(input.liveDanmaku),
        task: Boolean(input.task),
        ...(input.preferredAgent ? { preferredAgent: input.preferredAgent } : {}),
        ...(input.locale ? { locale: input.locale } : {}),
      });
    }

    case 'scene_event': {
      const sessionKey = requireNonEmpty(input.sessionKey, 'sessionKey');
      const platform = requireNonEmpty(input.platform, 'platform');
      const endpoint = requireNonEmpty(input.endpoint, 'endpoint');
      const scope = requireScope(input.scope, 'scope');
      const sceneId = requireNonEmpty(input.sceneId, 'sceneId');
      const rawSenderId = 'senderId' in input && typeof input.senderId === 'string' && input.senderId.trim()
        ? input.senderId.trim()
        : 'system:scene_events';
      const shared = normalizeSharedFields(input, sessionKey, rawSenderId);
      const rawEventType = 'eventType' in input && typeof input.eventType === 'string' && input.eventType.trim()
        ? [input.eventType.trim()]
        : [];
      const eventTypes = Object.freeze(
        Array.isArray(input.eventTypes) && input.eventTypes.length > 0
          ? input.eventTypes.filter((e): e is string => typeof e === 'string' && e.trim().length > 0)
          : rawEventType,
      );
      const sceneEvents = Object.freeze(
        Array.isArray(input.sceneEvents)
          ? input.sceneEvents.filter((line): line is string => typeof line === 'string')
          : [],
      );
      return Object.freeze({
        ...shared,
        kind: 'scene_event',
        platform,
        endpoint,
        scope,
        sceneId,
        eventTypes,
        sceneEvents,
        ...(input.throughSequence !== undefined ? { throughSequence: input.throughSequence } : {}),
        ambient: input.ambient ?? true,
      });
    }

    case 'schedule': {
      const jobId = requireNonEmpty(input.jobId, 'jobId');
      const sessionKey = typeof input.sessionKey === 'string' && input.sessionKey.trim()
        ? input.sessionKey.trim()
        : `schedule:${jobId}`;
      const creatorId = input.createdBy?.userId?.trim();
      const rawSenderId = 'senderId' in input && typeof input.senderId === 'string' && input.senderId.trim()
        ? input.senderId.trim()
        : undefined;
      const defaultPrincipal = rawSenderId ?? (creatorId || 'schedule');
      const shared = normalizeSharedFields(input, sessionKey, defaultPrincipal);
      const createdBy = input.createdBy
        ? Object.freeze({
            userId: requireNonEmpty(input.createdBy.userId, 'createdBy.userId'),
            ...(input.createdBy.name ? { name: input.createdBy.name } : {}),
            roles: Object.freeze([...(input.createdBy.roles ?? [])]),
          })
        : undefined;
      return Object.freeze({
        ...shared,
        kind: 'schedule',
        jobId,
        ...(createdBy ? { createdBy } : {}),
        preview: Boolean(input.preview),
        ...(input.allowedTools ? { allowedTools: Object.freeze([...input.allowedTools]) } : {}),
        ...(input.allowedSkills ? { allowedSkills: Object.freeze([...input.allowedSkills]) } : {}),
        execPreset: input.execPreset === 'network' ? 'network' : 'readonly',
        allowedDomains: Object.freeze([...(input.allowedDomains ?? [])]),
        ...(input.deliveryTarget ? { deliveryTarget: freezeValue({ ...input.deliveryTarget }) } : {}),
      });
    }

    case 'subagent': {
      const sessionKey = requireNonEmpty(input.sessionKey, 'sessionKey');
      const actorName = requireNonEmpty(input.actorName, 'actorName');
      const rawSenderId = 'senderId' in input && typeof input.senderId === 'string' && input.senderId.trim()
        ? input.senderId.trim()
        : undefined;
      const defaultPrincipal = rawSenderId ?? input.senderActor?.trim() ?? actorName;
      const shared = normalizeSharedFields(input, sessionKey, defaultPrincipal);
      const inheritedMode = normalizeOptionalMode(input.inheritedMode, 'inheritedMode');
      return Object.freeze({
        ...shared,
        kind: 'subagent',
        actorName,
        ...(input.parentTurnId ? { parentTurnId: input.parentTurnId } : {}),
        ...(input.parentSessionKey ? { parentSessionKey: input.parentSessionKey } : {}),
        ...(input.engagementId ? { engagementId: input.engagementId } : {}),
        ...(input.mailId ? { mailId: input.mailId } : {}),
        ...(input.senderActor ? { senderActor: input.senderActor } : {}),
        ...(inheritedMode ? { inheritedMode } : {}),
        ...(input.allowedTools ? { allowedTools: Object.freeze([...input.allowedTools]) } : {}),
      });
    }

    case 'resume': {
      const suspensionId = requireNonEmpty(input.suspensionId, 'suspensionId');
      const sessionKey = requireNonEmpty(input.sessionKey, 'sessionKey');
      const rawSenderId = 'senderId' in input && typeof input.senderId === 'string' && input.senderId.trim()
        ? input.senderId.trim()
        : 'system:resume';
      const shared = normalizeSharedFields(input, sessionKey, rawSenderId);
      const resumedMode = normalizeOptionalMode(input.resumedMode, 'resumedMode');
      return Object.freeze({
        ...shared,
        kind: 'resume',
        suspensionId,
        ...(input.parentTurnId ? { parentTurnId: input.parentTurnId } : {}),
        ...(resumedMode ? { resumedMode } : {}),
        ...(input.approved !== undefined ? { approved: input.approved } : {}),
        ...(input.payload !== undefined ? { payload: freezeValue(input.payload) } : {}),
        ...(input.preferredAgent ? { preferredAgent: input.preferredAgent } : {}),
      });
    }
  }
}

/** Maps a normalized `TurnTrigger` into an input accepted by `resolveWorkingModeSpec`. */
export function triggerToWorkingModeInput(trigger: TurnTrigger): WorkingModeInputObject {
  if (trigger.modeHint !== undefined) {
    return {
      mode: trigger.modeHint,
      triggerKind: trigger.kind,
      collaborationActive: trigger.collaborationActive,
    };
  }
  switch (trigger.kind) {
    case 'im':
      return {
        triggerKind: 'im',
        ambient: trigger.ambient,
        liveDanmaku: trigger.liveDanmaku,
        task: trigger.task,
        collaborationActive: trigger.collaborationActive,
      };
    case 'scene_event':
      return {
        triggerKind: 'scene_event',
        ambient: trigger.ambient,
        sceneWake: true,
        collaborationActive: trigger.collaborationActive,
      };
    case 'schedule':
      return {
        triggerKind: 'schedule',
        collaborationActive: trigger.collaborationActive,
      };
    case 'subagent':
      return {
        triggerKind: 'subagent',
        collaborationActive: trigger.collaborationActive,
      };
    case 'resume':
      return {
        triggerKind: 'resume',
        mode: trigger.resumedMode ?? 'task',
        collaborationActive: trigger.collaborationActive,
      };
  }
}
