import type { ToolTier } from '../tool-catalog/types.js';

export const WORKING_MODES = ['chat', 'ambient', 'task', 'scheduled', 'subagent'] as const;

/** Canonical execution modes governing budget, tool exposure, streaming, approval, history, and outbound format. */
export type WorkingMode = (typeof WORKING_MODES)[number];

export type WorkingModeToolPolicy =
  | 'pinned_and_discoverable'
  | 'none_or_reaction'
  | 'dev_contextual'
  | 'allowlist_only'
  | 'attenuated_parent';

/** Working-mode tool tier that bridges cleanly into the catalog's `ToolTier`. */
export type WorkingModeToolTier = Extract<ToolTier, 'chat' | 'full'>;

export type WorkingModeStreaming =
  | 'progressive_im'
  | 'none'
  | 'progressive_with_progress';

export interface WorkingModeBudget {
  readonly maxSteps: number;
  readonly wallMs: number;
  readonly resumable: boolean;
}

export type WorkingModeApprovalPolicy =
  | 'interactive_or_suspend'
  | 'fail_closed'
  | 'auto_or_suspend'
  | 'unattended_strict'
  | 'escalate_or_inherit';

export type WorkingModeHistoryPolicy =
  | 'read_write_main'
  | 'read_only_recent'
  | 'isolated'
  | 'actor_scoped';

export type WorkingModeOutboundFormat =
  | 'im_segments'
  | 'im_short_or_silent'
  | 'im_segments_chunked'
  | 'delivery_target'
  | 'mail_return';

/** First-class immutable specification of a turn's working mode. */
export interface WorkingModeSpec {
  readonly mode: WorkingMode;
  readonly collaborationActive: boolean;
  readonly toolPolicy: WorkingModeToolPolicy;
  readonly toolTier: WorkingModeToolTier;
  readonly streaming: WorkingModeStreaming;
  readonly budget: WorkingModeBudget;
  readonly approvalPolicy: WorkingModeApprovalPolicy;
  readonly historyPolicy: WorkingModeHistoryPolicy;
  readonly outboundFormat: WorkingModeOutboundFormat;
}

export interface WorkingModeInputObject {
  readonly mode?: WorkingMode;
  readonly triggerKind?: 'im' | 'scene_event' | 'schedule' | 'subagent' | 'resume';
  readonly ambient?: boolean;
  readonly sceneWake?: boolean;
  readonly liveDanmaku?: boolean;
  readonly task?: boolean;
  readonly resumable?: boolean;
  readonly collaborationActive?: boolean;
}

export type WorkingModeInput = WorkingMode | WorkingModeInputObject;

export interface WorkingModeOverrides {
  readonly collaborationActive?: boolean;
  readonly toolPolicy?: WorkingModeToolPolicy;
  readonly toolTier?: WorkingModeToolTier;
  readonly streaming?: WorkingModeStreaming;
  readonly budget?: Partial<WorkingModeBudget>;
  readonly approvalPolicy?: WorkingModeApprovalPolicy;
  readonly historyPolicy?: WorkingModeHistoryPolicy;
  readonly outboundFormat?: WorkingModeOutboundFormat;
}

const VALID_WORKING_MODES = new Set<string>(WORKING_MODES);

const VALID_TOOL_POLICIES = new Set<WorkingModeToolPolicy>([
  'pinned_and_discoverable',
  'none_or_reaction',
  'dev_contextual',
  'allowlist_only',
  'attenuated_parent',
]);

const VALID_TOOL_TIERS = new Set<WorkingModeToolTier>(['chat', 'full']);

const VALID_STREAMING_MODES = new Set<WorkingModeStreaming>([
  'progressive_im',
  'none',
  'progressive_with_progress',
]);

const VALID_APPROVAL_POLICIES = new Set<WorkingModeApprovalPolicy>([
  'interactive_or_suspend',
  'fail_closed',
  'auto_or_suspend',
  'unattended_strict',
  'escalate_or_inherit',
]);

const VALID_HISTORY_POLICIES = new Set<WorkingModeHistoryPolicy>([
  'read_write_main',
  'read_only_recent',
  'isolated',
  'actor_scoped',
]);

const VALID_OUTBOUND_FORMATS = new Set<WorkingModeOutboundFormat>([
  'im_segments',
  'im_short_or_silent',
  'im_segments_chunked',
  'delivery_target',
  'mail_return',
]);

function freezeSpec(spec: WorkingModeSpec): WorkingModeSpec {
  return Object.freeze({
    ...spec,
    budget: Object.freeze({ ...spec.budget }),
  });
}

/** Frozen canonical preset specifications for each `WorkingMode`. */
export const WORKING_MODE_PRESETS: Readonly<Record<WorkingMode, WorkingModeSpec>> = Object.freeze({
  chat: freezeSpec({
    mode: 'chat',
    collaborationActive: false,
    toolPolicy: 'pinned_and_discoverable',
    toolTier: 'chat',
    streaming: 'progressive_im',
    budget: { maxSteps: 10, wallMs: 60_000, resumable: false },
    approvalPolicy: 'interactive_or_suspend',
    historyPolicy: 'read_write_main',
    outboundFormat: 'im_segments',
  }),
  ambient: freezeSpec({
    mode: 'ambient',
    collaborationActive: false,
    toolPolicy: 'none_or_reaction',
    toolTier: 'chat',
    streaming: 'none',
    budget: { maxSteps: 2, wallMs: 15_000, resumable: false },
    approvalPolicy: 'fail_closed',
    historyPolicy: 'read_only_recent',
    outboundFormat: 'im_short_or_silent',
  }),
  task: freezeSpec({
    mode: 'task',
    collaborationActive: false,
    toolPolicy: 'dev_contextual',
    toolTier: 'full',
    streaming: 'progressive_with_progress',
    budget: { maxSteps: 40, wallMs: 600_000, resumable: true },
    approvalPolicy: 'auto_or_suspend',
    historyPolicy: 'read_write_main',
    outboundFormat: 'im_segments_chunked',
  }),
  scheduled: freezeSpec({
    mode: 'scheduled',
    collaborationActive: false,
    toolPolicy: 'allowlist_only',
    toolTier: 'full',
    streaming: 'none',
    budget: { maxSteps: 12, wallMs: 120_000, resumable: false },
    approvalPolicy: 'unattended_strict',
    historyPolicy: 'isolated',
    outboundFormat: 'delivery_target',
  }),
  subagent: freezeSpec({
    mode: 'subagent',
    collaborationActive: false,
    toolPolicy: 'attenuated_parent',
    toolTier: 'full',
    streaming: 'none',
    budget: { maxSteps: 16, wallMs: 180_000, resumable: true },
    approvalPolicy: 'escalate_or_inherit',
    historyPolicy: 'actor_scoped',
    outboundFormat: 'mail_return',
  }),
});

/** Type guard for canonical `WorkingMode` values. */
export function isWorkingMode(value: unknown): value is WorkingMode {
  return typeof value === 'string' && VALID_WORKING_MODES.has(value);
}

function inferModeFromObject(input: WorkingModeInputObject): WorkingMode {
  if (input.mode !== undefined) {
    if (!isWorkingMode(input.mode)) {
      throw new TypeError(`Unknown working mode: ${String(input.mode)}`);
    }
    return input.mode;
  }
  if (input.triggerKind === 'schedule') return 'scheduled';
  if (input.triggerKind === 'subagent') return 'subagent';
  if (input.triggerKind === 'scene_event' || input.ambient === true || input.sceneWake === true) {
    return 'ambient';
  }
  if (input.triggerKind === 'resume' || input.task === true) return 'task';
  return 'chat';
}

function assertPositiveInteger(value: number, field: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new TypeError(`WorkingModeSpec ${field} must be a positive finite number`);
  }
  return Math.floor(value);
}

function assertOneOf<T extends string>(value: T | undefined, allowed: ReadonlySet<T>, field: string): T | undefined {
  if (value === undefined) return undefined;
  if (!allowed.has(value)) {
    throw new TypeError(`Invalid WorkingModeSpec ${field}: ${String(value)}`);
  }
  return value;
}

/**
 * Resolves an immutable `WorkingModeSpec` from a mode name or trigger/context input,
 * applying optional validated overrides while preserving deep immutability.
 */
export function resolveWorkingModeSpec(
  input: WorkingModeInput = 'chat',
  overrides?: WorkingModeOverrides,
): WorkingModeSpec {
  const inputObj: WorkingModeInputObject = typeof input === 'string'
    ? { mode: input }
    : (input ?? {});

  if (typeof input === 'string' && !isWorkingMode(input)) {
    throw new TypeError(`Unknown working mode: ${String(input)}`);
  }

  const mode = inferModeFromObject(inputObj);
  const preset = WORKING_MODE_PRESETS[mode];

  const collaborationActive = overrides?.collaborationActive
    ?? inputObj.collaborationActive
    ?? preset.collaborationActive;

  const toolPolicy = assertOneOf(overrides?.toolPolicy, VALID_TOOL_POLICIES, 'toolPolicy')
    ?? preset.toolPolicy;
  const toolTier = assertOneOf(overrides?.toolTier, VALID_TOOL_TIERS, 'toolTier')
    ?? preset.toolTier;
  const streaming = assertOneOf(overrides?.streaming, VALID_STREAMING_MODES, 'streaming')
    ?? preset.streaming;
  const approvalPolicy = assertOneOf(overrides?.approvalPolicy, VALID_APPROVAL_POLICIES, 'approvalPolicy')
    ?? preset.approvalPolicy;
  const historyPolicy = assertOneOf(overrides?.historyPolicy, VALID_HISTORY_POLICIES, 'historyPolicy')
    ?? preset.historyPolicy;
  const outboundFormat = assertOneOf(overrides?.outboundFormat, VALID_OUTBOUND_FORMATS, 'outboundFormat')
    ?? preset.outboundFormat;

  const maxSteps = overrides?.budget?.maxSteps !== undefined
    ? assertPositiveInteger(overrides.budget.maxSteps, 'budget.maxSteps')
    : preset.budget.maxSteps;
  const wallMs = overrides?.budget?.wallMs !== undefined
    ? assertPositiveInteger(overrides.budget.wallMs, 'budget.wallMs')
    : preset.budget.wallMs;
  const resumable = overrides?.budget?.resumable
    ?? inputObj.resumable
    ?? preset.budget.resumable;

  return freezeSpec({
    mode,
    collaborationActive: Boolean(collaborationActive),
    toolPolicy,
    toolTier,
    streaming,
    budget: {
      maxSteps,
      wallMs,
      resumable: Boolean(resumable),
    },
    approvalPolicy,
    historyPolicy,
    outboundFormat,
  });
}

/**
 * Bridges `WorkingModeSpec.toolTier` (`'chat' | 'full'`) into the tool catalog's
 * `ToolTier` (`'chat' | 'master' | 'full'`), preserving ADR 0042 §2 master-private promotion
 * for interactive chat while keeping `ambient` strictly on `'chat'`.
 */
export function deriveCatalogToolTier(
  spec: Pick<WorkingModeSpec, 'mode' | 'toolTier'>,
  options?: Readonly<{ isMasterPrivate?: boolean }>,
): ToolTier {
  if (spec.mode === 'ambient') return 'chat';
  if (spec.mode === 'chat' && options?.isMasterPrivate === true) return 'master';
  return spec.toolTier;
}
