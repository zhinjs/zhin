import {
  addSkillToSnapshot,
  getLoadedToolNamesInLoadOrder,
  touchToolInSnapshot,
  touchToolsInSnapshot,
  type AgentTool,
  type TextContentBlock,
  type DeferredToolSessionSnapshot,
} from '@zhin.js/ai';
import { agentOf } from '@zhin.js/harness';
import { COLLABORATION_TOOL_NAMES } from '../collaboration/contracts.js';
import { COLLABORATION_TOOL_SOURCE } from '../collaboration/tools.js';
import { RUNTIME_CONTROL_TOOL_SOURCE } from '../reserved-tools.js';
import { currentMailTurn } from '../collaboration/mail-turn-context.js';
import type { AgentDescriptor } from '../feature/agent/index.js';
import {
  toolInputSchemaToParameters,
  type ToolInvocationContext,
  type ToolInputSchema,
} from '@zhin.js/tool';
import type { SkillDescriptor } from '@zhin.js/skill';
import { SKILL_KEYWORD_MAX_CHARS, skillPromptName } from '../skill/capability-catalog.js';
import { getLogger } from '@zhin.js/logger';
import { rankDecisionCandidates } from '../decision/rank.js';
import type { AgentDecisionRuntime } from '../decision/types.js';
import { buildDeferredStats, buildToolCatalog, discoverInCatalog, resolveDeferredApiTools } from '../tool-catalog/tool-catalog.js';
import { resolveDeferredToolsConfig } from '../tool-catalog/resolve-config.js';
import {
  DEFERRED_META_TOOL_NAMES,
  DISCOVER_SCHEMA_LIMIT,
  type ToolCatalogItem,
  type ToolTier,
} from '../tool-catalog/types.js';
export { DISCOVER_SCHEMA_LIMIT };
import type { AgentCapabilities, ToolCapability } from './capability-ingress.js';
import { resolveSkillTools } from './skill-tool-resolution.js';
import {
  createToolDisplayNameMap,
  toolDisplayDescriptorFromCapability,
  type ToolDisplayNameMap,
} from '../tool/tool-display-names.js';

import { skillContextBlock } from '../context/skill-context.js';

const logger = getLogger('DeferredCapabilityPlan');

/**
 * Injected capability ceiling. It must return a subset of the given projection
 * and throw when the projection is not trusted by the ceiling's owner.
 */
export interface DeferredCapabilityCeiling {
  project(capabilities: AgentCapabilities): Readonly<Pick<AgentCapabilities, 'tools' | 'skills'>>;
}

/**
 * Reserved, model-invisible control namespace of the Agent runtime. Control
 * tools use this prefix and it is always filtered out of model-visible
 * capabilities. It is a naming convention, not a dependency on Workroom code.
 */
export const RESERVED_CONTROL_TOOL_PREFIX = 'workroom_';

/**
 * Reserved model-invisible control namespace; always filtered out of
 * model-visible capabilities.
 */
export function isReservedControlToolName(name: string): boolean {
  return (name.split('__').at(-1) ?? name).startsWith(RESERVED_CONTROL_TOOL_PREFIX);
}

export interface DeferredCapabilityController {
  loadedToolNames(): string[];
  loadedSkillInstructions(): string[];
  loadedSkillBlocks(): TextContentBlock[];
  /** Marks only a successful, unmodified runtime load_skill result. */
  modelOutputBlocks(name: string, args: unknown, text: string): TextContentBlock[] | undefined;
  /** Load a public catalog tool into the session. Returns false when it is not in this turn's catalog. */
  load(name: string): Promise<boolean>;
}

export interface DeferredCapabilityPlan {
  readonly capabilities: readonly ToolCapability[];
  readonly allTools: readonly AgentTool[];
  readonly resolvedTools: readonly AgentTool[];
  readonly catalog: readonly ToolCatalogItem[];
  readonly deferredStats: string;
  readonly controller: DeferredCapabilityController;
  /** Canonical → LLM-facing short display name map for tools in this turn (omitted if all canonical). */
  readonly toolDisplayNames?: Readonly<Record<string, string>>;
}

/**
 * The legacy `authority` option no longer exists; passing it at runtime throws
 * (fail-closed) instead of being silently ignored.
 */
export interface DeferredCapabilityPlanOptions {
  readonly capabilities: AgentCapabilities;
  /**
   * Optional injected capability ceiling (e.g. a Workroom Assignment).
   * Ordinary chat omits it and retains its own capability projection.
   */
  readonly ceiling?: DeferredCapabilityCeiling;
  readonly sessionSnapshot: DeferredToolSessionSnapshot;
  readonly config: Parameters<typeof resolveDeferredToolsConfig>[0];
  readonly platform?: string;
  /**
   * Scene tier of the resident tool set (ADR 0042 §2). Omitted means `full`
   * (scheduled / detached / sub-agent turns keep the whole default set). The tier
   * only chooses which authorized tools start loaded; it never grants access.
   */
  readonly toolTier?: ToolTier;
  readonly persistSnapshot: (snapshot: DeferredToolSessionSnapshot) => Promise<void>;
  readonly decision?: AgentDecisionRuntime;
}

export interface AgentSkillIntentPrimeResult {
  readonly snapshot: DeferredToolSessionSnapshot;
  /**
   * The session snapshot as projected for these capabilities, before priming. With
   * {@link restoreProjectedOutEntries} it rebuilds the full snapshot to persist.
   */
  readonly projected?: DeferredToolSessionSnapshot;
  readonly skill?: SkillDescriptor;
  readonly skills?: readonly SkillDescriptor[];
}

/**
 * Deterministically activates one Agent-private Skill when the current intent
 * has a unique best keyword match. Public Skills and ambiguous matches remain
 * deferred so the runtime keeps its progressive-disclosure boundary.
 */
export function primeAgentSkillForIntent(options: Readonly<{
  capabilities: Pick<AgentCapabilities, 'tools' | 'skills'>;
  sessionSnapshot: DeferredToolSessionSnapshot;
  intent: string;
  config: DeferredCapabilityPlanOptions['config'];
}>): AgentSkillIntentPrimeResult {
  const snapshot = projectSessionSnapshot(options.sessionSnapshot, options.capabilities);
  const skill = uniqueBestAgentSkill(options.capabilities.skills, options.intent);
  if (!skill) return Object.freeze({ snapshot, projected: snapshot });

  const config = resolveDeferredToolsConfig(options.config);
  const withTools = activateSkill(
    snapshot,
    skill,
    options.capabilities.tools,
    config.maxLoadedPerSession,
    new Set(config.alwaysLoadedTools),
  );
  return Object.freeze({ snapshot: withTools, projected: snapshot, skill });
}

/** Most public Skills one turn's hint names (#1250 b27). */
export const PUBLIC_SKILL_HINT_MAX = 2;

/** Only the first this many declared keywords of a Skill count towards its hint score. */
export const PUBLIC_SKILL_HINT_KEYWORDS = 12;
/**
 * Shortest usable hint keyword, counted on its content (spaces, stopwords and function characters
 * removed): CJK keywords need 2 content CJK characters, others 3 letters / digits with a letter.
 */
const HINT_MIN_CJK_CHARS = 2;
const HINT_MIN_WORD_CHARS = 3;
const CJK_CHAR = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const CJK_CHARS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;
const WORD_CHARS = /[\p{L}\p{N}]/gu;
const LETTER = /\p{L}/u;
/** Invisible format characters (zero-width space / joiners, BOM, bidi marks): never content, never a word break. */
const FORMAT_CHARS = /\p{Cf}/gu;
/** Content that is one 1-2 character unit repeated: laughter and fillers such as 呵呵, 嘻嘻, hhh, hahaha. */
const REPEATED_UNIT = /^(.{1,2}?)\1+$/u;
/**
 * Greetings, fillers and function words that say nothing about a task. A Skill cannot earn a hint
 * by listing them (keyword stuffing), and small talk never triggers one.
 */
const HINT_STOPWORDS: ReadonlySet<string> = new Set([
  'the', 'and', 'for', 'you', 'your', 'with', 'this', 'that', 'what', 'how', 'can', 'are', 'was', 'not', 'have',
  'has', 'from', 'about', 'please', 'hello', 'hey', 'thanks', 'thank', 'help', 'want', 'need', 'just', 'get',
  'let', 'make', 'some', 'any', 'all', 'yes', 'okay', 'open', 'show', 'tell', 'give', 'use', 'new', 'now',
  'hi', 'ok', 'is', 'it', 'its', 'me', 'my', 'we', 'our', 'do', 'does', 'did', 'be', 'to', 'of', 'in', 'on', 'a', 'an',
  'bye', 'goodbye', 'thx', 'pls', 'plz', 'sorry', 'lol', 'lmao', 'yeah', 'yep', 'yup', 'nope', 'sure', 'cool', 'nice',
  'great', 'good', 'morning', 'afternoon', 'evening', 'night', 'welcome',
]);
/**
 * CJK greetings, fillers and function words, cut out of a CJK keyword (as substrings, longest
 * first) before it is scored: "能不能帮我" / "你好啊" / "我的" keep no content and are ignored.
 */
const HINT_CJK_STOPWORDS: readonly string[] = Object.freeze([
  '可不可以', '为什么', '是不是', '有没有', '能不能', '怎么样', '不好意思', '没关系',
  '你好', '您好', '谢谢', '感谢', '多谢', '好的', '哈哈', '嘿嘿', '嗯嗯', '在吗', '请问', '帮我', '帮忙', '麻烦',
  '一下', '这个', '那个', '这些', '那些', '什么', '怎么', '怎样', '如何', '哪些', '哪个', '可以', '能否', '是否',
  '我们', '你们', '他们', '一个', '一些', '没有', '就是', '不是', '知道', '现在', '今天', '我想', '我要', '想要',
  '需要', '还是', '然后', '东西', '问题', '事情', '应该', '的话', '告诉', '给我', '看看', '试试', '行吗', '好吗',
  '对吗', '是吗', '了吗',
  '早上好', '中午好', '下午好', '晚上好', '早安', '午安', '晚安', '再见', '拜拜', '收到', '好滴', '好哒', '辛苦',
  '在不在', '有人在吗', '有人吗', '你是谁',
  // Particles, pronouns and fillers on their own: no topic word is built from them. (哈 is not one:
  // 哈哈 above covers laughter, and 哈希 is a topic word.)
  '的', '了', '吗', '呢', '吧', '啊', '呀', '哦', '噢', '嗯', '啦', '嘛', '哇', '哎', '喂', '我', '你', '您', '帮',
].sort((left, right) => [...right].length - [...left].length));

/** The normalized keyword and its content score when it may score a hint, else undefined. */
function hintKeyword(value: string): { readonly keyword: string; readonly score: number } | undefined {
  const keyword = normalizeHintText(value);
  if (!keyword || [...keyword].length > SKILL_KEYWORD_MAX_CHARS || HINT_STOPWORDS.has(keyword)) return undefined;
  if (CJK_CHAR.test(keyword)) {
    // CJK keywords match with spaces removed, so they also score without them.
    const compact = keyword.replace(/\s+/gu, '');
    let content = compact;
    for (const word of HINT_CJK_STOPWORDS) content = content.split(word).join(' ');
    content = content.split(/[^\p{L}\p{N}]+/u).filter(word => word && !HINT_STOPWORDS.has(word)).join('');
    if ((content.match(CJK_CHARS)?.length ?? 0) < HINT_MIN_CJK_CHARS || REPEATED_UNIT.test(content)) return undefined;
    return { keyword: compact, score: content.match(WORD_CHARS)?.length ?? 0 };
  }
  const words = keyword.split(/[^\p{L}\p{N}]+/u).filter(word => word && !HINT_STOPWORDS.has(word));
  const content = words.join('');
  if (!LETTER.test(content) || REPEATED_UNIT.test(content)) return undefined;
  const score = content.match(WORD_CHARS)?.length ?? 0;
  return score >= HINT_MIN_WORD_CHARS ? { keyword, score } : undefined;
}

/**
 * Public Skills whose frontmatter keywords occur in the current intent: the best-scoring ones (at
 * most {@link PUBLIC_SKILL_HINT_MAX}), already loaded ones excluded. Only a hint for the prompt
 * (#1250 b27): public Skills are third-party guidance and are never activated by keyword, because
 * activation injects their instructions and unlocks their tools for the session (see
 * {@link primeAgentSkillForIntent}); the model still decides whether to `load_skill`.
 *
 * Third-party keywords must not buy a hint by stuffing: a Skill scores the length of its single
 * longest matching keyword (no sum), only its first {@link PUBLIC_SKILL_HINT_KEYWORDS} keywords
 * count, and a keyword scores only its content: spaces, stopwords and CJK function characters do not
 * count. Keywords left with under 2 content CJK characters, non-CJK keywords under 3 letters /
 * digits or without a letter (numbers, symbols, emoji), content that only repeats a 1-2 character
 * unit (呵呵, hhh, hahaha), stopwords and keywords over {@link SKILL_KEYWORD_MAX_CHARS} characters
 * are ignored; invisible format characters (zero-width space, BOM) are dropped from keywords and
 * intent alike. ASCII keywords match whole ASCII words
 * (`api` does not match `rapid` but matches `写api`); CJK keywords ignore spaces. The hint names the
 * top {@link PUBLIC_SKILL_HINT_MAX} scores, so one higher-scoring Skill never hides every other.
 */
export function suggestPublicSkillsForIntent(
  skills: readonly SkillDescriptor[],
  intent: string,
  loadedSkills: readonly string[] = [],
): readonly SkillDescriptor[] {
  const haystack = normalizeHintText(intent);
  if (!haystack) return Object.freeze([]);
  const loaded = new Set(loadedSkills);
  const scored = skills
    .filter((skill) => !skill.agentName && skill.keywords?.length
      && !loaded.has(skill.qualifiedName) && !loaded.has(skill.name))
    .map((skill) => ({ skill, score: longestKeywordHit(skill.keywords ?? [], haystack) }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score
      || left.skill.qualifiedName.localeCompare(right.skill.qualifiedName));
  // The top scores, not only the tied best: one Skill with a higher score cannot push every other
  // match out of the hint.
  return Object.freeze(scored
    .slice(0, PUBLIC_SKILL_HINT_MAX)
    .map((entry) => entry.skill));
}

function longestKeywordHit(keywords: readonly string[], normalizedIntent: string): number {
  const unspaced = normalizedIntent.replace(/\s+/gu, '');
  let best = 0;
  for (const value of keywords.slice(0, PUBLIC_SKILL_HINT_KEYWORDS)) {
    const scored = hintKeyword(value);
    if (!scored) continue;
    const { keyword } = scored;
    const hit = CJK_CHAR.test(keyword)
      ? unspaced.includes(keyword)
      // CJK text has no spaces: only a neighbouring ASCII letter or digit breaks a word match.
      : new RegExp(`(?<![a-z0-9])${escapeRegExp(keyword)}(?![a-z0-9])`, 'u').test(normalizedIntent);
    if (hit) best = Math.max(best, scored.score);
  }
  return best;
}

/** NFKC, lower case, format characters removed and whitespace collapsed: keywords and intent alike. */
function normalizeHintText(text: string): string {
  return text.normalize('NFKC').replace(FORMAT_CHARS, '').toLocaleLowerCase().replace(/\s+/gu, ' ').trim();
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/** Model recommendation never enlarges the immutable, already-authorized projection. */
export async function primeSkillsForIntent(options: Readonly<{
  capabilities: Pick<AgentCapabilities, 'tools' | 'skills'>;
  sessionSnapshot: DeferredToolSessionSnapshot;
  intent: string;
  config: DeferredCapabilityPlanOptions['config'];
  decision?: AgentDecisionRuntime;
  signal: AbortSignal;
}>): Promise<AgentSkillIntentPrimeResult> {
  const ranking = await rankDecisionCandidates(options.decision, 'skills', options.intent,
    options.capabilities.skills.map(skill => ({ name: skill.qualifiedName, description: skill.description })),
    options.signal);
  if (!ranking.applied) return primeAgentSkillForIntent(options);
  const maxSelections = options.decision?.config.skills?.maxSelections ?? 2;
  const skills = ranking.selectedNames.slice(0, maxSelections).flatMap(name => {
    const skill = options.capabilities.skills.find(candidate => candidate.qualifiedName === name);
    return skill ? [skill] : [];
  });
  const config = resolveDeferredToolsConfig(options.config);
  const projected = projectSessionSnapshot(options.sessionSnapshot, options.capabilities);
  let snapshot = projected;
  for (const skill of [...skills].reverse()) {
    snapshot = activateSkill(
      snapshot,
      skill,
      options.capabilities.tools,
      config.maxLoadedPerSession,
      new Set(config.alwaysLoadedTools),
    );
  }
  return Object.freeze({ snapshot, projected, skill: skills[0], skills: Object.freeze(skills) });
}

/**
 * Turn-owned deferred capability authority. It has no filesystem, registry,
 * AsyncLocalStorage, or classic Tool dependency: everything comes from the
 * immutable generation projection and the session snapshot.
 */
export function createDeferredCapabilityPlan(
  options: DeferredCapabilityPlanOptions,
): DeferredCapabilityPlan {
  if (options !== null && typeof options === 'object' && 'authority' in options) {
    throw new Error('createDeferredCapabilityPlan no longer accepts "authority"; use createWorkroomDeferredCapabilityPlan or pass an injected "ceiling"');
  }
  const config = resolveDeferredToolsConfig(options.config, options.toolTier);
  const alwaysLoaded = new Set(config.alwaysLoadedTools);
  const projected = projectCapabilities(options.capabilities, options.ceiling);
  const executableCapabilities = projected.tools.filter(
    (tool) => (!tool.hidden || tool.placement !== undefined)
      && !DEFERRED_META_TOOL_NAMES.has(tool.name)
      && !isReservedControlToolName(tool.name),
  );
  const publicCapabilities = executableCapabilities.filter(
    (tool) => !tool.hidden
  );
  const storedSnapshot = options.sessionSnapshot;
  const projectedSnapshot = projectSessionSnapshot(storedSnapshot, projected);
  const pinMode = collaborationPinMode(options, projected, projectedSnapshot);
  if (pinMode === 'all') {
    // Pin collaboration tools when peer collaboration is active or toolTier is not casual chat.
    for (const tool of publicCapabilities) {
      if (tool.source === COLLABORATION_TOOL_SOURCE) alwaysLoaded.add(tool.name);
    }
  } else if (pinMode === 'delegate') {
    // Solo self-delegation only: pin `delegate` when present; inside a solo self-worker turn
    // (where `delegate` is stripped), pin `board_read` / `board_write` so long artifacts work cleanly.
    const hasDelegate = publicCapabilities.some(
      tool => tool.source === COLLABORATION_TOOL_SOURCE && tool.name === COLLABORATION_TOOL_NAMES.delegate,
    );
    for (const tool of publicCapabilities) {
      if (tool.source !== COLLABORATION_TOOL_SOURCE) continue;
      if (hasDelegate) {
        if (tool.name === COLLABORATION_TOOL_NAMES.delegate) alwaysLoaded.add(tool.name);
      } else if (tool.name === COLLABORATION_TOOL_NAMES.boardRead || tool.name === COLLABORATION_TOOL_NAMES.boardWrite) {
        alwaysLoaded.add(tool.name);
      }
    }
  }
  // Plugin authors may opt a tool into the resident set (#857 P1-10).
  for (const name of declaredResidentToolNames(publicCapabilities, options.config)) {
    alwaysLoaded.add(name);
  }
  const publicTools = publicCapabilities.map(capabilityAsAgentTool);
  const publicCatalog = buildToolCatalog({
    tools: publicTools,
    ...capabilityCatalogMetadata(publicCapabilities),
    alwaysLoaded,
  });
  let snapshot = projectedSnapshot;

  const persist = async (next: DeferredToolSessionSnapshot): Promise<void> => {
    snapshot = next;
    await options.persistSnapshot(structuredClone(restoreProjectedOutEntries(storedSnapshot, projectedSnapshot, snapshot)));
  };

  const displayNames = createToolDisplayNameMap(executableCapabilities.map(toolDisplayDescriptorFromCapability));

  const metaCapabilities = createMetaCapabilities({
    owner: options.capabilities.owner,
    catalog: publicCatalog,
    skills: projected.skills,
    tools: executableCapabilities,
    displayNames,
    platform: options.platform,
    topK: config.discoverTopK,
    maxLoaded: config.maxLoadedPerSession,
    pinned: alwaysLoaded,
    getSnapshot: () => snapshot,
    persist,
    decision: options.decision,
  });
  const capabilities = Object.freeze([...executableCapabilities, ...metaCapabilities]);
  const allTools = capabilities.map(capabilityAsAgentTool);
  const catalog = buildToolCatalog({ tools: allTools, ...capabilityCatalogMetadata(capabilities), alwaysLoaded });
  const publicToolNames = new Set(publicCatalog.map(item => item.name));
  const controller: DeferredCapabilityController = Object.freeze({
    loadedToolNames: () => getLoadedToolNamesInLoadOrder(snapshot),
    loadedSkillInstructions: () => loadedSkillInstructions(projected.skills, snapshot),
    loadedSkillBlocks: () => loadedSkills(projected.skills, snapshot).map(skillContextBlock),
    modelOutputBlocks: (name: string, args: unknown, text: string): TextContentBlock[] | undefined => {
      if (name !== 'load_skill') return undefined;
      const skill = resolveSkill(projected.skills, String(recordOf(args).name ?? ''));
      if (!skill) return undefined;
      const block = skillContextBlock(skill);
      const expected = skillLoadResult(skill, executableCapabilities, displayNames);
      if (!text.startsWith(expected)) return undefined;
      return [block, { type: 'text', text: text.slice(block.text.length) }];
    },
    load: async (name: string) => {
      const canonical = displayNames.toCanonical(name);
      if (!publicToolNames.has(canonical)) return false;
      if (!alwaysLoaded.has(canonical)) {
        await persist(touchToolInSnapshot(snapshot, canonical, config.maxLoadedPerSession, logDeferredEviction));
      }
      return true;
    },
  });
  const resolvedTools = resolveDeferredApiTools(
    catalog,
    alwaysLoaded,
    controller.loadedToolNames(),
  );

  return Object.freeze({
    capabilities,
    allTools: Object.freeze(allTools),
    resolvedTools: Object.freeze(resolvedTools),
    catalog: Object.freeze(catalog),
    deferredStats: buildDeferredStats(catalog, resolvedTools),
    controller,
    ...(displayNames.record ? { toolDisplayNames: displayNames.record } : {}),
  });
}

/**
 * Upper bound on plugin tools that may become resident through their own
 * `alwaysLoaded: true` flag in one turn. Each resident schema is sent on every
 * model call, so a misbehaving plugin set must not silently flood the context.
 * Tools past the limit stay deferred (still reachable via `discover` /
 * `load_tool`) and a warning names them once. Operators who need more can list
 * tools in `deferredTools.alwaysLoadedTools`, which this limit does not touch.
 */
export const MAX_DECLARED_RESIDENT_TOOLS = 8;

const warnedOverLimitTools = new Set<string>();

/**
 * Names of public tools whose author set `alwaysLoaded: true`, in projection
 * order and capped at {@link MAX_DECLARED_RESIDENT_TOOLS}.
 *
 * - Absent or `false` keeps the tool deferred (the default for every plugin).
 * - `deferredTools.alwaysLoadedMode: replace` means the operator's list is the
 *   complete resident set, so author declarations are ignored.
 * - Only public (non-hidden) capabilities that already passed ingress and the
 *   capability ceiling are considered; the flag never grants access.
 */
export function declaredResidentToolNames(
  tools: readonly Pick<ToolCapability, 'name' | 'alwaysLoaded'>[],
  config: DeferredCapabilityPlanOptions['config'],
): string[] {
  if (config.deferredTools?.alwaysLoadedMode === 'replace') return [];
  const declared = tools.filter(tool => tool.alwaysLoaded === true).map(tool => tool.name);
  const overLimit = declared.slice(MAX_DECLARED_RESIDENT_TOOLS)
    .filter(name => !warnedOverLimitTools.has(name));
  if (overLimit.length > 0) {
    for (const name of overLimit) warnedOverLimitTools.add(name);
    logger.warn(
      `${declared.length} plugin tools declare alwaysLoaded; only the first ${MAX_DECLARED_RESIDENT_TOOLS} are resident. `
      + `Still deferred: ${overLimit.join(', ')}. List them in ai.agent.deferredTools.alwaysLoadedTools to keep them loaded.`,
    );
  }
  return declared.slice(0, MAX_DECLARED_RESIDENT_TOOLS);
}

function projectCapabilities(
  capabilities: AgentCapabilities,
  ceiling: DeferredCapabilityCeiling | undefined,
): Readonly<Pick<AgentCapabilities, 'tools' | 'skills'>> {
  if (!ceiling) {
    return Object.freeze({
      tools: Object.freeze(capabilities.tools.filter(tool => !isReservedControlToolName(tool.name))),
      skills: capabilities.skills,
    });
  }
  const out = ceiling.project(capabilities);
  if (!out || !Array.isArray(out.tools) || !Array.isArray(out.skills)) {
    throw new Error('capability ceiling must return arrays for tools and skills');
  }
  const allowedTools = new Set<ToolCapability>(capabilities.tools);
  const allowedSkills = new Set<SkillDescriptor>(capabilities.skills);
  for (const tool of out.tools) {
    if (!allowedTools.has(tool)) {
      throw new Error(`capability ceiling returned a tool/skill that is not part of the input projection: tool "${tool?.name}"`);
    }
  }
  for (const skill of out.skills) {
    if (!allowedSkills.has(skill)) {
      throw new Error(`capability ceiling returned a tool/skill that is not part of the input projection: skill "${skill?.qualifiedName}"`);
    }
  }
  return Object.freeze(out);
}

function projectSessionSnapshot(
  snapshot: DeferredToolSessionSnapshot,
  capabilities: Readonly<Pick<AgentCapabilities, 'tools' | 'skills'>>,
): DeferredToolSessionSnapshot {
  const allowedSkills = new Set(capabilities.skills.flatMap(
    skill => [skill.qualifiedName, skill.name],
  ));
  const loadedSkills = snapshot.loadedSkills.filter(name => allowedSkills.has(name));
  const allowedTools = new Set(capabilities.tools
    .filter((tool) => !tool.hidden)
    .map((tool) => tool.name));
  const loadedSkillNames = new Set(loadedSkills);
  for (const skill of capabilities.skills) {
    if (!loadedSkillNames.has(skill.qualifiedName) && !loadedSkillNames.has(skill.name)) continue;
    for (const tool of resolveSkillTools(skill, capabilities.tools)) allowedTools.add(tool);
  }
  const loadedTools = Object.fromEntries(Object.entries(snapshot.loadedTools)
    .filter(([name]) => allowedTools.has(name)));
  const loadedOrder = getLoadedToolNamesInLoadOrder(snapshot).filter(name => name in loadedTools);
  return {
    loadedTools,
    ...(loadedOrder.length > 0 ? { loadedOrder } : {}),
    loadedSkills,
  };
}

/**
 * Model-facing parameters per declared schema object. A tool keeps its schema object for as long as it is
 * registered, while every turn rebuilds the whole catalog, so converting once is enough. Frozen because
 * turns share it.
 */
const modelParametersBySchema = new WeakMap<object, AgentTool['parameters']>();

function modelParametersOf(schema: ToolCapability['inputSchema']): AgentTool['parameters'] {
  const cached = schema && modelParametersBySchema.get(schema);
  if (cached) return cached;
  const parameters = deepFreeze(structuredClone(toolInputSchemaToParameters(schema)) as AgentTool['parameters']);
  if (schema) modelParametersBySchema.set(schema, parameters);
  return parameters;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

export function capabilityAsAgentTool(tool: ToolCapability): AgentTool {
  return Object.freeze({
    name: tool.name,
    description: tool.description,
    ...(tool.minimalDescription ? { minimalDescription: tool.minimalDescription } : {}),
    parameters: modelParametersOf(tool.inputSchema),
    source: tool.source,
    permissions: tool.permissions,
    tags: tool.tags ? [...tool.tags] : undefined,
    keywords: tool.keywords ? [...tool.keywords] : undefined,
    requiresApproval: tool.requiresApproval,
    ...(tool.risk ? { risk: tool.risk } : {}),
    ...(tool.riskCategory ? { riskCategory: tool.riskCategory } : {}),
    execute: async () => {
      throw new Error(`AgentCore must execute capability ${tool.name} through ToolExecutionAuthority`);
    },
  });
}

function capabilityCatalogMetadata(tools: readonly ToolCapability[]) {
  const ownerByTool = new Map<string, string>();
  const mcpServerByTool = new Map<string, string>();
  for (const tool of tools) {
    ownerByTool.set(tool.name, tool.owner);
    if (tool.mcpServer) mcpServerByTool.set(tool.name, tool.mcpServer);
  }
  return { ownerByTool, mcpServerByTool };
}

interface MetaCapabilityOptions {
  readonly owner: AgentCapabilities['owner'];
  readonly catalog: readonly ToolCatalogItem[];
  readonly skills: readonly SkillDescriptor[];
  readonly tools: readonly ToolCapability[];
  readonly displayNames: ToolDisplayNameMap;
  readonly platform?: string;
  readonly topK: number;
  readonly maxLoaded: number;
  /** Always-loaded tools: never written to the snapshot, so they never count against `maxLoaded`. */
  readonly pinned: ReadonlySet<string>;
  readonly getSnapshot: () => DeferredToolSessionSnapshot;
  readonly persist: (snapshot: DeferredToolSessionSnapshot) => Promise<void>;
  readonly decision?: AgentDecisionRuntime;
}

/** Ranked rows first, then keyword rows the ranker did not select; each name once. */
export function mergeDiscoverRows<T extends { readonly name: string }>(ranked: readonly T[], keyword: readonly T[]): T[] {
  const seen = new Set<string>();
  return [...ranked, ...keyword].filter(row => !seen.has(row.name) && (seen.add(row.name), true));
}

function hasPeerAgents(
  options: DeferredCapabilityPlanOptions,
  projected: Readonly<Pick<AgentCapabilities, 'tools' | 'skills'>> & { readonly agents?: readonly AgentDescriptor[] },
): boolean {
  const agents = options.capabilities.agents ?? projected.agents ?? [];
  const mailTurn = currentMailTurn();
  const entryActor = mailTurn ? agentOf(mailTurn.mail.to) : undefined;
  return agents.some(agent =>
    Boolean(agent.name)
    && (!entryActor || (agent.name !== entryActor && agent.qualifiedName !== entryActor))
    && (!agent.platforms?.length || !options.platform || agent.platforms.includes(options.platform)),
  );
}

function hasSoloDelegationIntent(text: string, tools: readonly ToolCapability[]): boolean {
  if (!tools.some(tool => !tool.hidden && tool.source === COLLABORATION_TOOL_SOURCE && tool.name === COLLABORATION_TOOL_NAMES.delegate)) {
    return false;
  }
  const normalized = text.normalize('NFKC').trim();
  if (!normalized) return false;
  return GENERIC_DELEGATION_EN_RE.test(normalized) || GENERIC_DELEGATION_ZH_RE.test(normalized);
}

function collaborationPinMode(
  options: DeferredCapabilityPlanOptions,
  projected: Readonly<Pick<AgentCapabilities, 'tools' | 'skills'>> & { readonly agents?: readonly AgentDescriptor[] },
  snapshot: DeferredToolSessionSnapshot,
): 'none' | 'delegate' | 'all' {
  if (options.config.deferredTools?.alwaysLoadedMode === 'replace') return 'none';
  if (!hasPeerAgents(options, projected)) {
    if (projected.tools.some(tool => !tool.hidden && tool.source === COLLABORATION_TOOL_SOURCE && tool.name in snapshot.loadedTools)) {
      return 'delegate';
    }
    const mailTurn = currentMailTurn();
    if (!mailTurn) return 'none';
    const { mail, mailbox } = mailTurn;
    const graph = mailbox.harness.graph(mail.engagementId);
    if ((graph?.mails.length ?? 0) > 1) return 'delegate';
    if (mail.body.kind === 'human' && hasSoloDelegationIntent(mail.body.text, projected.tools)) {
      return 'delegate';
    }
    return 'none';
  }
  return shouldPinCollaborationTools(options, projected, snapshot) ? 'all' : 'none';
}

function shouldPinCollaborationTools(
  options: DeferredCapabilityPlanOptions,
  projected: Readonly<Pick<AgentCapabilities, 'tools' | 'skills'>> & { readonly agents?: readonly AgentDescriptor[] },
  snapshot: DeferredToolSessionSnapshot,
): boolean {
  if (options.config.deferredTools?.alwaysLoadedMode === 'replace') return false;
  if (options.toolTier !== 'chat') return true;
  if (projected.tools.some(tool => !tool.hidden && tool.source === COLLABORATION_TOOL_SOURCE && tool.name in snapshot.loadedTools)) {
    return true;
  }
  const mailTurn = currentMailTurn();
  if (!mailTurn) return false;
  const { mail, mailbox } = mailTurn;
  if (mail.body.kind !== 'human') return true;
  if (mail.body.venue.kind !== 'turn') return true;
  const graph = mailbox.harness.graph(mail.engagementId);
  if (graph?.engagement.venue !== undefined || (graph?.mails.length ?? 0) > 1) return true;
  const agents = options.capabilities.agents ?? projected.agents ?? [];
  return mentionsPeerAgent(mail.body.text, agents, mail.to, options.platform)
    || hasGenericDelegationIntent(mail.body.text, agents, mail.to, options.platform);
}

const GENERIC_DELEGATION_EN_RE = /\b(?:delegate|delegating|delegation|sub-?agents?|collaborat(?:e|ing|ion)|multi-?agent|handoff|hand off|(?:ask|assign|hand|pass)(?:\s+\w+){0,3}\s+(?:to\s+)?(?:another|a|an|other)\s+agents?)\b/iu;
const GENERIC_DELEGATION_ZH_RE = /(?:委派|协作|子代理|分工|多代理|找(?:个|其他|别的)?(?:代理|助手|专家)|交给(?:其他|别的|专业)?(?:代理|助手|专家)|转交)/u;

function hasGenericDelegationIntent(
  text: string,
  agents: readonly AgentDescriptor[],
  entryActor: string,
  platform?: string,
): boolean {
  const hasContactablePeer = agents.some(agent =>
    Boolean(agent.name)
    && (!agent.platforms?.length || !platform || agent.platforms.includes(platform))
    && (agent.name !== entryActor || agent.collaboration?.contacts?.includes('self') || agent.collaboration?.contacts?.includes(entryActor)),
  );
  if (!hasContactablePeer) return false;
  const normalized = text.normalize('NFKC').trim();
  if (!normalized) return false;
  return GENERIC_DELEGATION_EN_RE.test(normalized) || GENERIC_DELEGATION_ZH_RE.test(normalized);
}

function mentionsPeerAgent(
  text: string,
  agents: readonly AgentDescriptor[],
  entryActor: string,
  platform?: string,
): boolean {
  const haystack = normalizeHintText(text);
  if (!haystack) return false;
  const unspaced = haystack.replace(/\s+/gu, '');
  for (const agent of agents) {
    if (!agent.name || agent.name === entryActor) continue;
    if (agent.platforms?.length && platform && !agent.platforms.includes(platform)) continue;
    const needle = normalizeHintText(agent.name);
    if (!needle) continue;
    const matched = CJK_CHAR.test(needle)
      ? unspaced.includes(needle.replace(/\s+/gu, ''))
      : new RegExp(`(?<![a-z0-9_])${escapeRegExp(needle)}(?![a-z0-9_])`, 'u').test(haystack);
    if (matched) return true;
  }
  return false;
}

type SearchRow = Readonly<{ kind: 'tool' | 'skill'; name: string; brief: string }>;

async function searchCapabilities(
  options: MetaCapabilityOptions,
  query: string,
  kind: 'tool' | 'skill' | 'all',
  signal: AbortSignal,
): Promise<{ readonly tools: readonly SearchRow[]; readonly skills: readonly SearchRow[]; readonly rows: readonly SearchRow[] }> {
  const catalog = disclosedToolCatalog(options);
  const fallbackTools = kind === 'skill' ? [] : discoverInCatalog({
    query,
    kind: 'tool',
    topK: options.topK,
    platform: options.platform,
    skillRegistry: null,
    catalog,
  });
  const fallbackSkills = kind === 'tool' ? [] : discoverSkills(options.skills, query, options.topK);
  const [rankedTools, rankedSkills] = query ? await Promise.all([
    kind === 'skill' ? undefined : rankDecisionCandidates(options.decision, 'tools', query,
      catalog.map(item => ({ name: item.name, description: item.fullTool.description })), signal),
    kind === 'tool' ? undefined : rankDecisionCandidates(options.decision, 'skills', query,
      options.skills.map(skill => ({ name: skill.qualifiedName, description: skill.description })), signal),
  ]) : [];
  // #1250: the ranker orders and adds candidates, it never hides keyword hits. An applied ranking
  // that selects nothing (or only some) used to drop tools whose name matched the query exactly.
  const tools = mergeDiscoverRows<SearchRow>(rankedTools?.applied
    ? rankedTools.selectedNames.flatMap(name => {
      const item = catalog.find(candidate => candidate.name === name);
      return item ? [{ kind: 'tool' as const, name, brief: item.brief }] : [];
    }) : [], fallbackTools);
  const skills = mergeDiscoverRows<SearchRow>(rankedSkills?.applied
    ? rankedSkills.selectedNames.flatMap(name => {
      const skill = options.skills.find(candidate => candidate.qualifiedName === name);
      return skill ? [{ kind: 'skill' as const, name: skillPromptName(skill, options.skills), brief: skill.description }] : [];
    }) : [], fallbackSkills);
  return { tools, skills, rows: [...tools, ...skills] };
}

function createMetaCapabilities(options: MetaCapabilityOptions): readonly ToolCapability[] {
  const byName = new Map(options.catalog.map((item) => [item.name, item]));
  const { displayNames } = options;
  const formatRow = (item: SearchRow): string =>
    `- [${item.kind}] ${item.kind === 'tool' ? displayNames.toDisplay(item.name) : item.name}: ${item.brief}`;
  return Object.freeze([
    metaCapability(options.owner, 'discover', 'Search deferred tools and skills by intent.', {
      type: 'object',
      properties: {
        query: { type: 'string' },
        kind: { type: 'string', enum: ['tool', 'skill', 'all'] },
      },
    }, async (raw, invocation) => {
      const input = recordOf(raw);
      const query = typeof input.query === 'string' ? input.query.trim() : '';
      const kind = input.kind === 'tool' || input.kind === 'skill' ? input.kind : 'all';
      const { tools, rows } = await searchCapabilities(options, query, kind, invocation.signal);
      if (rows.length === 0) return 'No matches.';
      const listing = rows.map(formatRow).join('\n');
      // ADR 0042 §3: load the best matches so the next request carries their full
      // definitions in tools. Do not duplicate those schemas in message history.
      const loadedNow = new Set(getLoadedToolNamesInLoadOrder(options.getSnapshot()));
      const attach = tools
        .slice(0, DISCOVER_SCHEMA_LIMIT)
        .flatMap(item => {
          const entry = byName.get(item.name);
          return entry && !options.pinned.has(item.name) && !loadedNow.has(item.name) ? [entry] : [];
        });
      if (attach.length === 0) return listing;
      await options.persist(touchToolsInSnapshot(
        options.getSnapshot(),
        attach.map(entry => entry.name),
        options.maxLoaded,
        logDeferredEviction,
      ));
      const names = attach.map(entry => displayNames.toDisplay(entry.name)).join(', ');
      return `${listing}\n\nLoaded: ${names}. Use their tool definitions for arguments.\n__zhin_tools_mutated__`;
    }),
    metaCapability(options.owner, 'load_tool', 'Load a deferred tool schema into this session.', {
      type: 'object',
      properties: { name: { type: 'string' } },
      required: ['name'],
    }, async (raw) => {
      const name = String(recordOf(raw).name ?? '');
      const canonical = displayNames.toCanonical(name);
      const item = byName.get(canonical);
      if (!item) return `Tool "${name}" not found in catalog.`;
      if (!options.pinned.has(canonical)) {
        await options.persist(touchToolInSnapshot(options.getSnapshot(), canonical, options.maxLoaded, logDeferredEviction));
      }
      return `Loaded tool "${displayNames.toDisplay(canonical)}". Use its tool definition for arguments.\n__zhin_tools_mutated__`;
    }),
    metaCapability(options.owner, 'load_skill', 'Load projected skill instructions into this session.', {
      type: 'object',
      properties: { name: { type: 'string' } },
      required: ['name'],
    }, async (raw) => {
      const name = String(recordOf(raw).name ?? '');
      const skill = resolveSkill(options.skills, name);
      if (!skill) return `Skill '${name}' not found in the active generation.`;
      await options.persist(
        activateSkill(options.getSnapshot(), skill, options.tools, options.maxLoaded, options.pinned),
      );
      return skillLoadResult(skill, options.tools, displayNames);
    }),
    metaCapability(options.owner, 'use_capability', 'Search and/or load deferred tools and skills in one step.', {
      type: 'object',
      properties: {
        query: { type: 'string' },
        ids: { type: 'array', items: { type: 'string' } },
        kind: { type: 'string', enum: ['tool', 'skill', 'all'] },
      },
    }, async (raw, invocation) => {
      const input = recordOf(raw);
      const query = typeof input.query === 'string' ? input.query.trim() : '';
      const kind = input.kind === 'tool' || input.kind === 'skill' ? input.kind : 'all';
      const ids = Array.isArray(input.ids)
        ? [...new Set(input.ids.map(item => String(item ?? '').trim()).filter(Boolean))]
        : [];
      let nextSnapshot = options.getSnapshot();
      const loadedNow = new Set(getLoadedToolNamesInLoadOrder(nextSnapshot));
      const skillsNow = new Set(nextSnapshot.loadedSkills);
      const toTouch: string[] = [];
      const readyTools: string[] = [];
      const activatedSkills: SkillDescriptor[] = [];
      const missingIds: string[] = [];
      let mutated = false;

      const stageTool = (name: string): void => {
        if (!byName.has(name)) return;
        if (options.pinned.has(name)) {
          readyTools.push(name);
          return;
        }
        if (!toTouch.includes(name)) toTouch.push(name);
        if (!loadedNow.has(name)) {
          loadedNow.add(name);
          mutated = true;
        } else if (!readyTools.includes(name)) {
          readyTools.push(name);
        }
      };

      const stageSkill = (skill: SkillDescriptor): void => {
        if (!activatedSkills.some(existing => existing.qualifiedName === skill.qualifiedName)) {
          activatedSkills.push(skill);
        }
        const hadSkill = skillsNow.has(skill.qualifiedName) || skillsNow.has(skill.name);
        if (!hadSkill) {
          skillsNow.add(skill.qualifiedName);
          mutated = true;
        }
        nextSnapshot = activateSkill(nextSnapshot, skill, options.tools, options.maxLoaded, options.pinned);
        for (const unlocked of resolveSkillTools(skill, options.tools)) {
          if (!options.pinned.has(unlocked) && !loadedNow.has(unlocked)) {
            loadedNow.add(unlocked);
            mutated = true;
          }
        }
      };

      for (const id of ids) {
        const canonicalTool = displayNames.toCanonical(id);
        if (kind !== 'skill' && byName.has(canonicalTool)) {
          stageTool(canonicalTool);
          continue;
        }
        const skill = kind !== 'tool' ? resolveSkill(options.skills, id) : undefined;
        if (skill) {
          stageSkill(skill);
          continue;
        }
        missingIds.push(id);
      }

      let listing = '';
      if (query || ids.length === 0) {
        const { tools, skills, rows } = await searchCapabilities(options, query, kind, invocation.signal);
        if (rows.length > 0) {
          listing = rows.map(formatRow).join('\n');
          const beforeCount = loadedNow.size;
          for (const item of tools.slice(0, DISCOVER_SCHEMA_LIMIT)) {
            if (byName.has(item.name) && !options.pinned.has(item.name) && !loadedNow.has(item.name)) {
              stageTool(item.name);
            }
          }
          // When searching skills specifically or when only one skill matches with no tool hits, activate it in the same step.
          const topSkill = ids.length === 0 && skills.length > 0 && (kind === 'skill' || (tools.length === 0 && skills.length === 1))
            ? resolveSkill(options.skills, skills[0]!.name)
            : undefined;
          if (topSkill && !skillsNow.has(topSkill.qualifiedName) && !skillsNow.has(topSkill.name)) {
            stageSkill(topSkill);
          } else if (beforeCount === loadedNow.size && !mutated && !listing) {
            listing = '';
          }
        }
      }

      if (toTouch.length > 0) {
        const prevLoaded = new Set(getLoadedToolNamesInLoadOrder(nextSnapshot));
        nextSnapshot = touchToolsInSnapshot(nextSnapshot, toTouch, options.maxLoaded, logDeferredEviction);
        if (toTouch.some(name => !prevLoaded.has(name))) mutated = true;
      }

      if (mutated) {
        await options.persist(nextSnapshot);
      }

      const newlyLoadedTools = toTouch.filter(name => !readyTools.includes(name));
      const sections: string[] = [];
      if (listing) sections.push(listing);
      for (const skill of activatedSkills) {
        const unlocked = resolveSkillTools(skill, options.tools).map(name => displayNames.toDisplay(name));
        const suffix = unlocked.length ? `\nUnlocked tools: ${unlocked.join(', ')}` : '';
        sections.push(`${skillContextBlock(skill).text}${suffix}`);
      }
      if (newlyLoadedTools.length > 0) {
        sections.push(`Loaded: ${newlyLoadedTools.map(name => displayNames.toDisplay(name)).join(', ')}. Use their tool definitions for arguments.`);
      }
      if (readyTools.length > 0) {
        sections.push(`Ready: ${readyTools.map(name => displayNames.toDisplay(name)).join(', ')}.`);
      }
      if (missingIds.length > 0) {
        sections.push(`Not found: ${missingIds.join(', ')}.`);
      }
      if (sections.length === 0) return 'No matches.';
      return mutated ? `${sections.join('\n\n')}\n__zhin_tools_mutated__` : sections.join('\n\n');
    }),
  ]);
}

function metaCapability(
  owner: AgentCapabilities['owner'],
  name: string,
  description: string,
  inputSchema: ToolInputSchema,
  execute: (input: unknown, context: ToolInvocationContext) => Promise<unknown>,
): ToolCapability {
  return Object.freeze({
    owner,
    name,
    qualifiedName: name,
    description,
    inputSchema,
    requiresApproval: 'never',
    source: RUNTIME_CONTROL_TOOL_SOURCE,
    execute: <TInput = unknown, TResult = unknown>(input: TInput, context: ToolInvocationContext) =>
      execute(input, context) as Promise<TResult>,
  });
}

function discoverSkills(
  skills: readonly SkillDescriptor[],
  query: string,
  topK: number,
): Array<{ kind: 'skill'; name: string; brief: string }> {
  const needle = query.toLocaleLowerCase();
  return skills
    .filter((skill) => !needle || [
      skill.name,
      skill.qualifiedName,
      skill.description,
      ...(skill.keywords ?? []),
      ...(skill.tags ?? []),
    ].join(' ').toLocaleLowerCase().includes(needle))
    .slice(0, topK)
    .map((skill) => ({ kind: 'skill', name: skillPromptName(skill, skills), brief: skill.description }));
}

function resolveSkill(skills: readonly SkillDescriptor[], name: string): SkillDescriptor | undefined {
  const matches = skills.filter((skill) => skill.qualifiedName === name || skill.name === name);
  return matches.length === 1 ? matches[0] : undefined;
}

function loadedSkillInstructions(
  skills: readonly SkillDescriptor[],
  snapshot: DeferredToolSessionSnapshot,
): string[] {
  return loadedSkills(skills, snapshot).map(skill => skill.instructions);
}

function loadedSkills(skills: readonly SkillDescriptor[], snapshot: DeferredToolSessionSnapshot): SkillDescriptor[] {
  const loaded = new Set(snapshot.loadedSkills);
  return skills.filter(skill => skill.always === true || loaded.has(skill.qualifiedName) || loaded.has(skill.name));
}

function skillLoadResult(
  skill: SkillDescriptor,
  tools: readonly ToolCapability[],
  displayNames: ToolDisplayNameMap,
): string {
  const names = resolveSkillTools(skill, tools).map(name => displayNames.toDisplay(name));
  const unlocked = names.length ? `\nUnlocked tools: ${names.join(', ')}` : '';
  return `${skillContextBlock(skill).text}${unlocked}\n__zhin_tools_mutated__`;
}

function activateSkill(
  snapshot: DeferredToolSessionSnapshot,
  skill: SkillDescriptor,
  tools: readonly ToolCapability[],
  maxLoaded: number,
  pinned: ReadonlySet<string>,
): DeferredToolSessionSnapshot {
  const toolNames = resolveSkillTools(skill, tools).filter(name => !pinned.has(name));
  return touchToolsInSnapshot(addSkillToSnapshot(snapshot, skill.qualifiedName), toolNames, maxLoaded, logDeferredEviction);
}

/** Deferred tools leave the session list only when the cap is exceeded; say which (#1250). */
function logDeferredEviction(evicted: readonly string[]): void {
  logger.info(`Deferred tools evicted (earliest loaded, maxLoadedPerSession reached): ${evicted.join(', ')}`);
}

/**
 * Re-attaches session entries that this turn's projection hid (narrower turn policy,
 * another entry Agent, collaboration tools absent) to the snapshot a turn persists.
 * A turn with a narrower catalog must not erase what the session loaded (#1250
 * deferred-tools-break-prefix): the next turn with the wider catalog gets the same
 * tool list back. Hidden entries keep their first-load position.
 */
export function restoreProjectedOutEntries(
  stored: DeferredToolSessionSnapshot,
  projected: DeferredToolSessionSnapshot,
  next: DeferredToolSessionSnapshot,
): DeferredToolSessionSnapshot {
  const hiddenTools = Object.entries(stored.loadedTools).filter(([name]) => !(name in projected.loadedTools));
  const hiddenSkills = stored.loadedSkills.filter(name => !projected.loadedSkills.includes(name));
  if (hiddenTools.length === 0 && hiddenSkills.length === 0) return next;
  const loadedTools = { ...Object.fromEntries(hiddenTools), ...next.loadedTools };
  const nextOrder = getLoadedToolNamesInLoadOrder(next);
  const nextSet = new Set(nextOrder);
  const hiddenSet = new Set(hiddenTools.map(([name]) => name));
  const ordered = getLoadedToolNamesInLoadOrder(stored).filter(name => hiddenSet.has(name) || nextSet.has(name));
  const placed = new Set(ordered);
  const loadedOrder = [...ordered, ...nextOrder.filter(name => !placed.has(name))];
  const loadedSkills = [...hiddenSkills, ...next.loadedSkills.filter(name => !hiddenSkills.includes(name))];
  return { ...next, loadedTools, loadedOrder, loadedSkills };
}

function disclosedToolCatalog(options: MetaCapabilityOptions): ToolCatalogItem[] {
  const loaded = new Set(getLoadedToolNamesInLoadOrder(options.getSnapshot()));
  const privateTools = options.tools.filter(tool => tool.hidden && loaded.has(tool.name));
  return [...options.catalog,
    ...buildToolCatalog({
      tools: privateTools.map(capabilityAsAgentTool),
      ...capabilityCatalogMetadata(privateTools),
      alwaysLoaded: new Set<string>(),
    })];
}

function uniqueBestAgentSkill(
  skills: readonly SkillDescriptor[],
  intent: string,
): SkillDescriptor | undefined {
  const haystack = intent.normalize('NFKC').toLocaleLowerCase().trim();
  if (!haystack) return undefined;
  const scored = skills
    .filter((skill) => skill.agentName && skill.keywords?.length)
    .map((skill) => ({ skill, score: keywordAffinity(skill.keywords ?? [], haystack) }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score
      || left.skill.qualifiedName.localeCompare(right.skill.qualifiedName));
  if (!scored[0] || scored[0].score === scored[1]?.score) return undefined;
  return scored[0].skill;
}

function keywordAffinity(keywords: readonly string[], normalizedIntent: string): number {
  let score = 0;
  for (const value of new Set(keywords)) {
    const keyword = value.normalize('NFKC').toLocaleLowerCase().trim();
    if (keyword && normalizedIntent.includes(keyword)) score += [...keyword].length;
  }
  return score;
}

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}
