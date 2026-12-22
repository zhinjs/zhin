import { createHash } from 'node:crypto';
import { createPromptContextBlock, formatHeader, type TextContentBlock } from '@zhin.js/ai';
import { getFileMemoryContext, formatMemoryPathsHint } from '../memory-layers.js';
import type { TurnContextState, TurnRequest } from '../turn/turn-ingress.js';
import { isLocale } from '@zhin.js/kernel';
import { SCENE_WAKE_METADATA_KEY } from '../scene-events.js';
import { formatReplyLanguageLine, userSetReplyLocale } from '../prompt/rules/reply-language.js';
import { formatMergedTurnBlock } from '../turn/merged-turn-context.js';
import { formatLiveDanmakuBlock } from '../turn/live-turn-context.js';
import { SELF_PROFILE_FIELDS, type SelfProfileSnapshot } from '@zhin.js/im-contract';

export const TURN_CONTEXT_BEGIN = '[Turn context]';
export const TURN_CONTEXT_END = '[/Turn context]';

export type TurnContextView = Pick<TurnRequest, 'origin' | 'principal' | 'session'>
  & Partial<Pick<TurnRequest, 'policy' | 'input'>>;

/** Trusted turn metadata key the IM ingress sets for a turn nobody addressed. */
export const AMBIENT_ENGAGEMENT_METADATA_KEY = 'zhinEngagement';

const AMBIENT_ENGAGEMENT_LINE = 'Engagement: ambient. Nobody called you; you are reading the group chat and chose to look. '
  + 'Reply only if a group member like you would naturally chime in here; otherwise return {"messages":[]} and stay quiet.';

const SCENE_WAKE_ENGAGEMENT_LINE = 'Engagement: scene events. Nobody spoke; you woke up because of the latest [state change] or [Scene events] lines. '
  + 'React only if a group member like you naturally would (welcome a newcomer, answer a poke); otherwise return {"messages":[]} and stay quiet.';

export interface TurnContextEnvelopeInput {
  turn?: TurnContextView;
  observedAt?: number;
  profileSummary?: string;
  /** Last-resort configured display name; never overwrites an observed account field. */
  fallbackNickname?: string;
  sessionSummary?: string;
  /** 状态感知 `[Scene events]` 段（#996），与会话画像同块、ephemeral。 */
  sceneEvents?: string;
  toneHint?: string;
  activeSkillsContext?: string;
  activeSkillBlocks?: readonly TextContentBlock[];
  quoteSystemHint?: string;
  gitStatus?: string | null;
  agentsContext?: string;
  /** Rendered "already told the user" ledger (#730). */
  toldLedger?: string;
  toldLedgerBlocks?: readonly TextContentBlock[];
  /** BM25-recalled semantic memory for this message (#734). */
  relevantMemory?: string;
}

export function formatSessionContextLine(turn: TurnContextView): string {
  const origin = turn.origin;
  if (origin.kind === 'im') {
    return `Session: platform:${origin.platform} | endpoint:${origin.endpoint} | ${origin.scope}_id:${origin.sceneId}`;
  }
  if (origin.kind === 'http') return `Session: origin:http | session_id:${origin.sessionId}`;
  if (origin.kind === 'a2a') return `Session: origin:a2a | task_id:${origin.taskId}`;
  if (origin.kind === 'schedule') return `Session: origin:schedule | job_id:${origin.jobId}`;
  return `Session: origin:internal | source:${origin.source}`;
}

function stableSet(values: readonly string[]): string[] {
  return [...new Set(values)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

type SceneFields = Readonly<Record<string, string | number | boolean | null | readonly string[]>>;

/** ADR 0041 §6 scene facts; `null` = unknown (omitted from the rendered line). */
function sceneFields(origin: Extract<TurnContextView['origin'], { kind: 'im' }>, state: TurnContextState | undefined) {
  const address = origin.conversation;
  return {
    scene_id: address?.id ?? origin.sceneId,
    scene_type: address?.kind ?? origin.scope,
    scene_name: state?.conversation?.name ?? address?.name ?? null,
    owner_id: state?.conversation?.ownerId ?? null,
    // Set-valued: deduplicated and sorted so a platform's member-list order never changes the bytes.
    admins: state?.conversation?.adminIds?.length ? stableSet(state.conversation.adminIds) : null,
    member_count: state?.conversation?.memberCount ?? null,
    global_mute: state?.conversation?.muteAll ?? null,
    assistant_role: state?.bot?.platformRole ?? null,
  };
}

/** `[scene_id:…;scene_type:…;scene_name:…;owner_id:…;admins:…;member_count:…;global_mute:…;assistant_role:…;]` */
export function formatSceneLine(fields: SceneFields): string {
  return formatHeader(Object.entries(fields) as Array<[string, string | number | boolean | readonly string[] | null]>);
}

/**
 * Full observed scene line. Model prompts use scenePromptPartsForTurn to separate the bound
 * identity from mutable state. Undefined outside IM turns.
 */
export function sceneLineForTurn(turn: TurnContextView | undefined): string | undefined {
  if (turn?.origin.kind !== 'im') return undefined;
  return formatSceneLine(sceneFields(turn.origin, turn.input?.contextState));
}

/** Only conversation identity is session-stable; observed state always belongs to this turn. */
export function scenePromptPartsForTurn(
  turn: TurnContextView | undefined,
): Readonly<{ identity: string; state?: string }> | undefined {
  if (turn?.origin.kind !== 'im') return undefined;
  const { scene_id, scene_type, ...state } = sceneFields(turn.origin, turn.input?.contextState);
  const text = formatSceneLine(state);
  return {
    identity: formatSceneLine({ scene_id, scene_type }),
    ...(text === '[;]' ? {} : { state: text }),
  };
}

/**
 * Facts that hold for the whole session, for the scene part of the system prompt. Nothing that
 * follows the sender's role or language belongs here: a change invalidates the cached history behind it
 * (the dated memory path does so once a day, a Sandbox run with its own working directory when it changes).
 */
export function sessionGuidanceForTurn(turn: TurnContextView | undefined): string | undefined {
  if (!turn) return undefined;
  const lines: string[] = [];
  const prefix = turn.input?.commandPrefix;
  if (typeof prefix === 'string') {
    lines.push(`Chat command prefix: ${JSON.stringify(prefix)}. Include it exactly once when showing a known command; do not infer it from history or invent command names.`);
  }
  const filesystem = turn.policy?.filesystem;
  if (filesystem) lines.push(`Workspace: ${filesystem.workingDirectory ?? filesystem.workspaceRoot}`);
  if (turn.origin.kind === 'im') lines.push(`Memory paths: ${formatMemoryPathsHint(turn.origin.platform, turn.session.key)}`);
  return lines.length ? lines.join('\n') : undefined;
}

export function buildTurnContextEnvelope(input: TurnContextEnvelopeInput): string | null {
  return buildTurnContextBlocks(input).map(block => block.text).join('\n');
}

/** Keep field provenance concise without treating an omitted source as a platform observation. */
function accountProfileData(profile: SelfProfileSnapshot, readError?: 'lookup_failed'): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  for (const source of ['platform', 'configured', undefined] as const) {
    const fields = Object.fromEntries(SELF_PROFILE_FIELDS
      .filter(field => profile.values[field] !== undefined && profile.sources[field] === source)
      .map(field => [field, profile.values[field]]));
    if (Object.keys(fields).length) data[source ?? 'unattributed'] = fields;
  }
  if (profile.writableFields.length) data.can_edit = profile.writableFields;
  data.read = readError ?? profile.platformStatus;
  return data;
}

export function buildTurnContextBlocks(input: TurnContextEnvelopeInput): TextContentBlock[] {
  const blocks: TextContentBlock[] = [];
  const current: string[] = [];
  if (input.gitStatus?.trim()) current.push(input.gitStatus.trim());

  if (input.turn) {
    const { origin } = input.turn;
    const display = input.turn.input;
    if (origin.kind === 'im') {
      const address = origin.conversation;
      const scope = createHash('sha256').update(JSON.stringify([
        origin.platform, origin.endpoint, origin.scope, origin.sceneId,
        address?.endpoint.adapter, address?.endpoint.id, address?.kind, address?.id,
        address?.parent?.kind, address?.parent?.id, address?.threadId ?? origin.threadId,
      ])).digest('hex');
      const state = display?.contextState;
      const rules = state?.conversation?.rules;
      const rawRules: unknown = rules;
      const hasRules = Array.isArray(rawRules)
        ? rawRules.length > 0
        : typeof rawRules === 'string'
          ? rawRules.trim().length > 0
          : Boolean(rawRules && typeof rawRules === 'object' && Object.keys(rawRules).length > 0);
      if (hasRules) {
        blocks.push(createPromptContextBlock(
          `session-rules:${scope}`,
          `Session rules (conversation data):\n${JSON.stringify(rules, null, 2)}`,
        ));
      }
    } else {
      blocks.push(createPromptContextBlock('session-identity', formatSessionContextLine(input.turn)));
    }
    const language = isLocale(display?.locale)
      ? formatReplyLanguageLine(display.locale, userSetReplyLocale(display) !== undefined) : undefined;
    if (language) current.push(language);
    const self = display?.contextState?.bot;
    if (origin.kind === 'im' && (self?.profile || self?.name?.trim() || input.fallbackNickname?.trim() || self?.profileError)) {
      const profile: SelfProfileSnapshot = self?.profile ?? { values: {}, sources: {}, writableFields: [], platformStatus: 'unsupported' };
      const nickname = self?.name?.trim() || input.fallbackNickname?.trim();
      const account: SelfProfileSnapshot = profile.values.nickname !== undefined || !nickname ? profile : {
        ...profile, values: { ...profile.values, nickname },
        sources: { ...profile.sources, nickname: self?.name?.trim() ? 'platform' : 'configured' },
      };
      current.push(`Your account data: ${JSON.stringify(accountProfileData(account, self?.profileError))}`);
    }
    if (typeof display?.commandPrefix === 'string' && display.commandMenu) {
      // #1250: there is no command lookup tool; point to the menu rather than guessing a name.
      // The menu word follows the sender's language, so it stays out of the session-stable system part.
      current.push(`Command menu invocation: ${JSON.stringify(display.commandMenu)}. When you are not sure a command exists or what it is called, tell the user to send this menu instead of naming a command.`);
    }
    const merged = formatMergedTurnBlock(display?.mergedSenders);
    if (merged) current.push(merged);
    const danmaku = formatLiveDanmakuBlock(display?.liveDanmaku);
    if (danmaku) current.push(danmaku);
    if (display?.metadata?.[SCENE_WAKE_METADATA_KEY] === true) current.push(SCENE_WAKE_ENGAGEMENT_LINE);
    else if (display?.metadata?.[AMBIENT_ENGAGEMENT_METADATA_KEY] === 'ambient') current.push(AMBIENT_ENGAGEMENT_LINE);
    if (input.turn.policy?.filesystem) {
      current.push(`Workspace access: ${input.turn.policy.filesystem.access ?? 'workspace-write'}`);
    }
  }
  if (input.agentsContext?.trim()) blocks.push(createPromptContextBlock('workspace-rules', input.agentsContext.trim()));

  if (input.turn?.origin.kind === 'im') {
    const { origin, principal, session } = input.turn;
    const fileMemory = getFileMemoryContext(undefined, origin.platform, session.key).trim();
    if (fileMemory) {
      const memoryScope = JSON.stringify([
        process.cwd(), session.key, principal.subjectId,
        origin.platform, origin.endpoint, origin.scope, origin.sceneId,
        origin.conversation?.endpoint.adapter, origin.conversation?.endpoint.id,
        origin.conversation?.kind, origin.conversation?.id,
        origin.conversation?.parent?.kind, origin.conversation?.parent?.id,
        origin.conversation?.threadId ?? origin.threadId,
      ]);
      const memoryKey = `file-memory:${createHash('sha256').update(memoryScope).digest('hex')}`;
      blocks.push(createPromptContextBlock(memoryKey, `Memory snapshot:\n${fileMemory}`));
    }
  }
  if (input.activeSkillBlocks?.length) blocks.push(...input.activeSkillBlocks);
  else if (input.activeSkillsContext?.trim()) blocks.push(createPromptContextBlock('active-skills', input.activeSkillsContext.trim()));
  if (input.quoteSystemHint?.trim()) blocks.push(createPromptContextBlock('quote-guidance', input.quoteSystemHint.trim()));
  if (input.toneHint?.trim()) current.push(`[Tone hint] ${input.toneHint.trim()}`);
  if (input.toldLedgerBlocks) blocks.push(...input.toldLedgerBlocks);
  else if (input.toldLedger?.trim()) current.push(input.toldLedger.trim());
  if (input.relevantMemory?.trim()) current.push(input.relevantMemory.trim());
  if (current.length) blocks.push({ type: 'text', text: [TURN_CONTEXT_BEGIN, ...current, TURN_CONTEXT_END].join('\n') });
  const people = [input.profileSummary?.trim(), input.sessionSummary?.trim(), input.sceneEvents?.trim()].filter(Boolean);
  if (people.length) blocks.push({ type: 'text', text: people.join('\n'), ephemeral: true });
  // ADR 0043 §1: everything built here is per-turn context; history keeps only the conversation.
  return blocks.map(block => ({ ...block, perTurn: true as const }));
}

export function prependTurnContextEnvelope(content: string, envelope: string | null | undefined): string {
  if (!envelope?.trim()) return content;
  return `${envelope.trim()}\n\n${content}`;
}
