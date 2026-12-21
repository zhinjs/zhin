/**
 * #1250 `high-risk-rules-explain`: the wording of the provenance confirmation card (policy
 * `external-content-confirmation`), in the turn's display language.
 *
 * Nothing here decides anything: the category, the level and the sources come from `provenance.ts`.
 * This module only says which rule put the call in its category and which sources made the turn count
 * as having read content. It names sources by metadata only (source kind, tool name, MCP server name,
 * counts): the card never quotes the content itself, so text from a web page or a background message
 * cannot reach the approver through it, and names (which an MCP server chooses) are reduced to a safe
 * character set, with non-ASCII shown escaped. A counted background message is named by its sender and
 * time only; the sender's stored name and id are shown literally (`markdownLiteralName`).
 */
import { createTranslator, resolveLocale, type Locale } from '@zhin.js/kernel';
import type { BackgroundMessageSummary, HighRiskActionKind, HighRiskConfirmLevel, ProvenanceSource } from './provenance.js';
import { markdownLiteralName } from '../tool/approval-presentation.js';
import type { InitiatorTrustLevel } from './trust-level.js';
import localeZhCN from '../locales/zh-CN.json' with { type: 'json' };
import localeEn from '../locales/en.json' with { type: 'json' };

/** Why a tool is in its high-risk category: a category tag the author set, or the name rule. */
export type HighRiskRuleBasis = 'tag' | 'name';

/** What the card and the `tool_approval` audit row say about the rule behind a confirmation. */
export interface HighRiskRuleExplanation {
  readonly kind: HighRiskActionKind;
  readonly basis: HighRiskRuleBasis;
  /** The level this call asked at (after the `schedule_preview` floor). */
  readonly level: HighRiskConfirmLevel;
  /** The level configured for the category, when it differs from `level`. */
  readonly configuredLevel: HighRiskConfirmLevel;
}

const MAX_SHOWN_SOURCES = 5;
const MAX_NAME_CHARS = 64;

const messages = createTranslator({ "zh-CN": localeZhCN.security["high-risk-explain"], en: localeEn.security["high-risk-explain"] });

type MessageKey = Parameters<ReturnType<typeof messages>>[0];

/**
 * Tool names, MCP server names and stored keys are shown with a safe character set only. An MCP server
 * chooses its own tool names, so a name is untrusted text: ASCII names keep `[A-Za-z0-9_.:-]` (anything
 * else becomes `_`), and every non-ASCII UTF-16 unit is shown as a `\uXXXX` escape, so a name can neither
 * write a sentence in another script nor pass for a built-in tool (no NFKC folding: full-width
 * `ｗｅｂ＿ｆｅｔｃｈ` stays distinct from `web_fetch`, Cyrillic `а` from Latin `a`). A long name keeps its
 * head and tail around `…`, never cutting an escape in half.
 */
export function safeDisplayName(name: string): string {
  const units: string[] = [];
  for (let index = 0; index < name.length; index += 1) {
    const code = name.charCodeAt(index);
    if (code >= 0x80) units.push(`\\u${code.toString(16).padStart(4, '0')}`);
    else units.push(/[A-Za-z0-9_.:-]/u.test(name[index]!) ? name[index]! : '_');
  }
  const total = units.reduce((length, unit) => length + unit.length, 0);
  if (total <= MAX_NAME_CHARS) return units.join('');
  const budget = MAX_NAME_CHARS - 1;
  const tailBudget = Math.floor(budget / 2);
  const tail: string[] = [];
  let tailLength = 0;
  for (let index = units.length - 1; index >= 0 && tailLength + units[index]!.length <= tailBudget; index -= 1) {
    tail.unshift(units[index]!);
    tailLength += units[index]!.length;
  }
  const head: string[] = [];
  let headLength = 0;
  for (const unit of units) {
    if (headLength + unit.length > budget - tailLength) break;
    head.push(unit);
    headLength += unit.length;
  }
  return `${head.join('')}…${tail.join('')}`;
}

/**
 * #1250 b102: a name as the card shows it: `safeDisplayName` inside one inline code span. The safe
 * character set has no backtick, so the span always closes where it should, and `_` / `.` / `:` in a name
 * never turn into emphasis on any renderer (some, like Telegram's, pair `_` across two names on a line).
 * The plain-text fallback strips the backticks, so the name reads as before there.
 */
export function codeDisplayName(name: string): string {
  return `\`${safeDisplayName(name)}\``;
}

/** English needs a singular form; the Chinese text is the same for any count. */
function plural(locale: Locale | undefined, one: MessageKey, many: MessageKey, count: number): string {
  return t(locale, count === 1 ? one : many, { count });
}

const WEB_PAGE_TOOLS = new Set(['web_fetch']);
const WEB_SEARCH_TOOLS = new Set(['web_search']);
const FILE_TOOLS = new Set(['read_file', 'list_dir', 'glob', 'grep', 'get_local_assets']);
const KNOWLEDGE_TOOLS = new Set(['knowledge_search']);
const STORED_TOOLS = new Set(['memory_search', 'todo_read', 'get_self_profile']);
/** ADR 0048 collaboration tools whose result is a sub-agent's answer or board entry. */
const SUB_AGENT_TOOLS = new Set(['ask', 'delegate', 'follow_up', 'board_read']);

/** Which rule put `tool` in category `kind` (the category itself comes from `classifyHighRiskAction`). */
export function highRiskRuleBasis(tool: Readonly<{ tags?: readonly string[] }>, kind: HighRiskActionKind): HighRiskRuleBasis {
  return (tool.tags ?? []).includes(kind) ? 'tag' : 'name';
}

/** Stable id of a rule for the audit row, e.g. `schedule.name` or `outbound.tag`. */
export function highRiskRuleId(rule: Pick<HighRiskRuleExplanation, 'kind' | 'basis'>): string {
  return `${rule.kind}.${rule.basis}`;
}

/** Distinct source kinds of a chain, in order of arrival (audit `sourceKinds`). */
export function provenanceSourceKinds(sources: readonly ProvenanceSource[]): readonly string[] {
  return Object.freeze([...new Set(sources.map(source => source.kind))]);
}

function t(locale: Locale | undefined, key: MessageKey, params?: Record<string, string | number>): string {
  return messages(resolveLocale(locale))(key, params);
}

/** The short chain shown since #727, e.g. `主人的消息 → 工具 \`web_fetch\` 的结果 → 本次调用 \`bash\``. */
export function describeProvenanceChain(
  sources: readonly ProvenanceSource[],
  initiator: InitiatorTrustLevel,
  toolName: string,
  locale?: Locale,
): string {
  const shown = sources.slice(0, MAX_SHOWN_SOURCES).map(source => chainItem(source, locale));
  const hidden = sources.length - shown.length;
  return [
    t(locale, `initiator_${initiator}`),
    ...shown,
    ...(hidden > 0 ? [plural(locale, 'chainHiddenOne', 'chainHidden', hidden)] : []),
    t(locale, 'chainCall', { tool: codeDisplayName(toolName) }),
  ].join(t(locale, 'chainSeparator'));
}

/** The reason and chain lines (the pre-#1250 card text). */
export function describeProvenanceReason(kind: HighRiskActionKind, chain: string, tainted: boolean, locale?: Locale): string {
  const action = t(locale, `action_${kind}`);
  if (!tainted) return `${t(locale, 'reasonAlways', { action })}\n${t(locale, 'chain', { chain })}`;
  return `${t(locale, 'reasonTainted', { action })}\n${t(locale, 'chain', { chain })}`;
}

/** `规则：…` line: the category, the rule behind it and the level the call asked at. */
export function describeHighRiskRule(toolName: string, rule: HighRiskRuleExplanation, locale?: Locale): string {
  const basis = rule.basis === 'tag' ? t(locale, 'basisTag', { tag: rule.kind }) : t(locale, 'basisName');
  const floor = rule.configuredLevel !== rule.level ? t(locale, 'previewFloor', { configured: rule.configuredLevel }) : '';
  return t(locale, 'rule', {
    tool: safeDisplayName(toolName),
    category: t(locale, `category_${rule.kind}`),
    basis,
    condition: t(locale, `condition_${rule.level}`) + floor,
    level: rule.level,
  });
}

/** `来源：…` line: what each recorded source is, by metadata only; undefined when nothing was recorded. */
export function describeProvenanceSources(sources: readonly ProvenanceSource[], locale?: Locale): string | undefined {
  if (!sources.length) return undefined;
  const shown = sources.slice(0, MAX_SHOWN_SOURCES).map(source => sourceDetail(source, locale));
  const hidden = sources.length - shown.length;
  return t(locale, 'sources', {
    list: [...shown, ...(hidden > 0 ? [plural(locale, 'sourcesHiddenOne', 'sourcesHidden', hidden)] : [])].join(t(locale, 'sourcesSeparator')),
  });
}

/** The whole provenance reason of the card: reason, chain, rule and sources. */
export function formatProvenanceCardReason(input: Readonly<{
  toolName: string;
  rule: HighRiskRuleExplanation;
  sources: readonly ProvenanceSource[];
  initiator: InitiatorTrustLevel;
  tainted: boolean;
  locale?: Locale;
}>): string {
  const chain = describeProvenanceChain(input.sources, input.initiator, input.toolName, input.locale);
  const sources = describeProvenanceSources(input.sources, input.locale);
  return [
    describeProvenanceReason(input.rule.kind, chain, input.tainted, input.locale),
    describeHighRiskRule(input.toolName, input.rule, input.locale),
    ...(sources ? [sources] : []),
  ].join('\n');
}

function chainItem(source: ProvenanceSource, locale?: Locale): string {
  switch (source.kind) {
    case 'tool_result':
      return t(locale, source.trusted ? 'chainToolTrusted' : 'chainTool', { tool: codeDisplayName(source.toolName) });
    case 'conversation_context': return chainConversation(source.scene, locale);
    case 'media_perception': return t(locale, 'chainMedia');
    case 'scheduled_prompt': return t(locale, 'chainScheduled', { sources: scheduledSources(source.sources, locale) });
  }
}

/** #1250: a private chat has no group; a stored key does not keep the scene. */
function chainConversation(scene: 'private' | 'group' | 'channel' | undefined, locale?: Locale): string {
  switch (scene) {
    // ADR 0067 D8: the initiator's own original messages never count, so this is someone else's or rewritten content.
    case 'private': return t(locale, 'chainPrivate');
    case 'group':
    case 'channel': return t(locale, 'chainGroup');
    default: return t(locale, 'chainConversation');
  }
}

function scheduledSources(keys: readonly string[] | undefined, locale?: Locale): string {
  const shown = (keys ?? []).slice(0, MAX_SHOWN_SOURCES).map(key => persistedSource(key, locale));
  return shown.length
    ? t(locale, 'chainScheduledList', { list: shown.join(t(locale, 'listSeparator')) })
    : t(locale, 'chainScheduledUnknown');
}

/** Renders a key written by `TurnProvenance.snapshotForSchedule`; stored keys are data, never shown raw. */
function persistedSource(key: string, locale?: Locale): string {
  if (key.startsWith('tool:')) {
    const trusted = key.endsWith(':trusted');
    const name = key.slice('tool:'.length, trusted ? -':trusted'.length : undefined);
    return t(locale, trusted ? 'chainToolTrusted' : 'chainTool', { tool: codeDisplayName(name) });
  }
  if (key === 'conversation_context') return chainConversation(undefined, locale);
  if (key === 'media_perception') return t(locale, 'chainMedia');
  if (key === 'scheduled_prompt') return t(locale, 'chainScheduledOther');
  return t(locale, 'chainUnknownKey');
}

/** #1250: longest sender name or id shown for a background message, in code points (before `…`). */
const MAX_SENDER_CHARS = 32;

/**
 * #1250 `interaction-answer-counts-as-background`: which background messages counted — who sent them and
 * when, never their content. A sender's name and id are untrusted text, shown literally
 * (`markdownLiteralName`); "the bot" / "this turn's initiator" are harness labels from stored ids.
 */
function backgroundDetail(source: Extract<ProvenanceSource, { kind: 'conversation_context' }>, locale?: Locale): string {
  const summaries = source.summaries ?? [];
  if (!summaries.length) return '';
  const shown = summaries.map(summary => backgroundMessage(summary, locale));
  const more = (source.messages ?? summaries.length) - summaries.length;
  return t(locale, 'srcBackgroundDetail', {
    list: [...shown, ...(more > 0 ? [t(locale, 'srcBackgroundMore', { count: more })] : [])].join(t(locale, 'srcBackgroundSeparator')),
  });
}

function backgroundMessage(summary: BackgroundMessageSummary, locale?: Locale): string {
  const at = summary.at !== undefined ? t(locale, 'msgAt', { time: clockTime(summary.at) }) : '';
  if (summary.from !== 'other') {
    return t(locale, summary.from === 'bot' ? 'msgFromBot' : summary.from === 'initiator' ? 'msgFromInitiator' : 'msgFromUnknown', { at });
  }
  const id = markdownLiteralName(summary.senderId, MAX_SENDER_CHARS);
  const name = summary.senderName && summary.senderName !== summary.senderId
    ? markdownLiteralName(summary.senderName, MAX_SENDER_CHARS) : '';
  return t(locale, 'msgFromOther', { sender: name ? t(locale, 'msgSender', { name, id }) : id, at });
}

/** `HH:MM:SS` in the process time zone (the clock the bot's other times use). */
function clockTime(ms: number): string {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return '?';
  return [date.getHours(), date.getMinutes(), date.getSeconds()].map(part => String(part).padStart(2, '0')).join(':');
}

function sourceDetail(source: ProvenanceSource, locale?: Locale): string {
  switch (source.kind) {
    case 'tool_result': {
      const tool = codeDisplayName(source.toolName);
      if (source.trusted) return t(locale, 'srcTrusted', { tool });
      if (source.mcpServer !== undefined) return t(locale, 'srcMcp', { tool, server: codeDisplayName(source.mcpServer) });
      if (WEB_PAGE_TOOLS.has(source.toolName)) return t(locale, 'srcWebPage', { tool });
      if (WEB_SEARCH_TOOLS.has(source.toolName)) return t(locale, 'srcWebSearch', { tool });
      if (FILE_TOOLS.has(source.toolName)) return t(locale, 'srcFiles', { tool });
      if (KNOWLEDGE_TOOLS.has(source.toolName)) return t(locale, 'srcKnowledge', { tool });
      if (STORED_TOOLS.has(source.toolName)) return t(locale, 'srcStored', { tool });
      if (SUB_AGENT_TOOLS.has(source.toolName)) return t(locale, 'srcSubAgent', { tool });
      return t(locale, 'srcTool', { tool });
    }
    case 'conversation_context': {
      const scene = source.scene === 'private' ? 'srcScenePrivate'
        : source.scene === 'group' ? 'srcSceneGroup'
          : source.scene === 'channel' ? 'srcSceneChannel' : 'srcSceneNone';
      const counts = source.messages !== undefined || source.events !== undefined
        ? t(locale, 'srcCounts', {
          messages: plural(locale, 'countMessagesOne', 'countMessages', source.messages ?? 0),
          events: plural(locale, 'countEventsOne', 'countEvents', source.events ?? 0),
        }) : '';
      return t(locale, 'srcBackground', { scene: t(locale, scene), counts, detail: backgroundDetail(source, locale) });
    }
    case 'media_perception': return t(locale, 'srcMedia');
    case 'scheduled_prompt': return t(locale, 'srcScheduled', { sources: scheduledSources(source.sources, locale) });
  }
}
