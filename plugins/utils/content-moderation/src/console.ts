import { formatList, type Locale } from 'zhin.js/i18n';
import {
  definePluginConsoleRpc,
  PluginConsoleRpcError,
  type NormalizedPluginConsoleRpcMethod,
  type PluginConsoleRpc,
  type PluginConsoleRpcCall,
  type PluginConsoleRpcInput,
  type PluginConsoleRpcJson,
  type Token,
} from 'zhin.js';
import type {
  ModerationEngine,
  ModerationReviewRecord,
  ModerationRuntimeRuleWord,
  ModerationViolationStats,
  ModerationWhitelistItem,
} from './engine.js';
import { isAction, type Action, type Severity } from './types.js';
import { moderationEngineToken } from './runtime.js';

export const MODERATION_CONSOLE_PAGE = 'index';
export const MODERATION_READ_PERMISSION = 'content-moderation:read';
export const MODERATION_WRITE_PERMISSION = 'content-moderation:write';

export type ModerationProviderStatusRow = {
  readonly id: string;
  readonly type: string;
  readonly enabled: boolean;
  readonly onError: string;
};

export type ModerationRulesSummary = {
  readonly onError: string;
  readonly maskChar: string;
  readonly inboundEnabled: boolean;
  readonly outboundEnabled: boolean;
  readonly outboundBypass: boolean;
  readonly bypassPermits: readonly string[];
  readonly actions: Readonly<Record<string, readonly string[]>>;
  readonly groupModerationCount: number;
};

export type ModerationConsoleStatus = {
  readonly enabled: boolean;
  readonly sensitivity: string;
  readonly providersCount: number;
  readonly whitelistCount: number;
  readonly pendingReviewsCount: number;
  readonly providers: readonly ModerationProviderStatusRow[];
  readonly reviewQueue?: readonly ModerationReviewRecord[];
  readonly whitelist?: {
    readonly userIds: readonly ModerationWhitelistItem[];
    readonly conversationIds: readonly ModerationWhitelistItem[];
  };
  readonly stats?: ModerationViolationStats;
  readonly rules?: ModerationRulesSummary;
  readonly runtimeWords?: readonly ModerationRuntimeRuleWord[];
};

export interface ModerationCheckTextResult {
  readonly passed: boolean;
  readonly decision: 'allow' | 'flag' | 'block';
  readonly severity: string;
  readonly actions: readonly string[];
  readonly categories: readonly string[];
  readonly matchesCount: number;
  readonly message: string;
  /** Matched text fragments (deduplicated, in order). Optional for older callers. */
  readonly hits?: readonly string[];
  /** Sources that flagged the text, with their severity and reason. */
  readonly flaggedSources?: readonly { readonly sourceId: string; readonly severity: string; readonly reason?: string }[];
  /** Localized summaries for the Console page (`$i18n`). */
  readonly decisionI18n?: LocalizedLabel;
  readonly severityI18n?: LocalizedLabel;
  readonly actionsI18n?: LocalizedLabel;
  readonly hitsText?: string;
  readonly sourcesText?: string;
}

type LocalizedLabel = Readonly<Partial<Record<Locale, string>> & { readonly 'zh-CN': string; readonly en: string }>;

const DECISION_LABELS: Readonly<Record<ModerationCheckTextResult['decision'], LocalizedLabel>> = {
  allow: { 'zh-CN': '通过', en: 'Allowed' },
  flag: { 'zh-CN': '标记（不拦截）', en: 'Flagged (not blocked)' },
  block: { 'zh-CN': '拦截', en: 'Blocked' },
};
const SEVERITY_LABELS: Readonly<Record<string, LocalizedLabel>> = {
  pass: { 'zh-CN': '无风险', en: 'None' },
  low: { 'zh-CN': '低', en: 'Low' },
  medium: { 'zh-CN': '中', en: 'Medium' },
  high: { 'zh-CN': '高', en: 'High' },
  critical: { 'zh-CN': '严重', en: 'Critical' },
};
const ACTION_LABELS: Readonly<Record<string, LocalizedLabel>> = {
  allow: { 'zh-CN': '放行', en: 'allow' },
  log: { 'zh-CN': '记录日志', en: 'log' },
  reply: { 'zh-CN': '回复提醒', en: 'reply with a warning' },
  redact: { 'zh-CN': '打码', en: 'redact' },
  drop: { 'zh-CN': '丢弃消息', en: 'drop the message' },
  recall: { 'zh-CN': '撤回消息', en: 'recall the message' },
};

function labelOf(table: Readonly<Record<string, LocalizedLabel>>, key: string): LocalizedLabel {
  return table[key] ?? { 'zh-CN': key, en: key };
}

type RuntimeWithUse = {
  use?: <T>(token: Token<T>) => T;
};

function resolveEngine(
  call: PluginConsoleRpcCall,
  fallbackEngine?: ModerationEngine,
): ModerationEngine {
  const runtimeWithUse = call.runtime as RuntimeWithUse | undefined;
  if (typeof runtimeWithUse?.use === 'function') {
    try {
      const resolved = runtimeWithUse.use(moderationEngineToken);
      if (resolved) return resolved;
    } catch {
      // Fall back to the plugin setup engine when call.runtime.use is unavailable.
    }
  }
  if (fallbackEngine) return fallbackEngine;
  throw new PluginConsoleRpcError('unavailable', 'Content moderation engine is unavailable');
}

function buildProviderRows(engine: ModerationEngine): ModerationProviderStatusRow[] {
  const configSources = engine.config?.sources ?? [];
  if (configSources.length > 0) {
    return configSources.map((source) => ({
      id: source.id,
      type: source.type,
      enabled: source.enabled,
      onError: source.onError,
    }));
  }
  const activeProviders = engine.providers ?? [];
  return activeProviders.map((provider) => ({
    id: provider.id,
    type: 'custom',
    enabled: true,
    onError: engine.config?.onError ?? 'open',
  }));
}

async function handleCheckText(
  input: PluginConsoleRpcInput,
  call: PluginConsoleRpcCall,
  defaultEngine?: ModerationEngine,
): Promise<PluginConsoleRpcJson> {
  const rawText = input.text;
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new PluginConsoleRpcError('invalid_input', 'Sample text is required');
  }
  const text = rawText.trim();
  const engine = resolveEngine(call, defaultEngine);
  const evaluation = typeof engine.moderate === 'function'
    ? await engine.moderate({ text, direction: 'inbound' })
    : await engine.scan({
        text,
        images: [],
        direction: 'inbound',
        context: {
          adapter: 'console',
          endpoint: 'dry-run',
          conversationKind: 'private',
          conversationId: 'dry-run',
        },
      });

  const severity = evaluation.severity;
  const actions = ('actions' in evaluation && Array.isArray(evaluation.actions))
    ? evaluation.actions
    : (engine.config?.actions?.[severity] ?? []);
  const passed = severity === 'pass';
  const decision: ModerationCheckTextResult['decision'] = passed
    ? 'allow'
    : (actions.includes('drop') || actions.includes('recall') ? 'block' : 'flag');
  const categories = (evaluation.sources ?? [])
    .filter((source) => source.severity !== 'pass')
    .map((source) => `${source.sourceId}:${source.severity}`);
  const matchesCount = evaluation.matches?.length ?? 0;
  const hits = [...new Set((evaluation.matches ?? [])
    .map((match) => text.slice(Math.max(0, match.start), Math.max(0, match.end)))
    .filter((hit) => hit.length > 0))];
  const flaggedSources = (evaluation.sources ?? [])
    .filter((source) => source.severity !== 'pass')
    .map((source) => ({
      sourceId: source.sourceId,
      severity: source.severity,
      ...(source.reason ? { reason: source.reason } : {}),
    }));
  const actionsI18n = {
    'zh-CN': actions.length ? formatList('zh-CN', actions.map((action) => labelOf(ACTION_LABELS, action)['zh-CN'])) : '无',
    en: actions.length ? formatList('en', actions.map((action) => labelOf(ACTION_LABELS, action).en)) : 'none',
  };
  const sourcesText = flaggedSources
    .map((source) => `${source.sourceId}（${source.severity}${source.reason ? `：${source.reason}` : ''}）`)
    .join('、');

  return {
    passed,
    decision,
    severity,
    actions: [...actions],
    categories,
    matchesCount,
    hits,
    flaggedSources,
    decisionI18n: DECISION_LABELS[decision],
    severityI18n: labelOf(SEVERITY_LABELS, severity),
    actionsI18n,
    hitsText: hits.join('、'),
    sourcesText,
    message: passed
      ? 'Passed moderation check (allow)'
      : `Moderation decision: ${decision} (severity: ${severity}, matches: ${matchesCount})`,
  } as unknown as PluginConsoleRpcJson;
}

export function buildModerationConsoleStatus(engine: ModerationEngine): ModerationConsoleStatus {
  const config = engine.config;
  const providers = buildProviderRows(engine);
  const whitelist = engine.getWhitelistDetails();
  const whitelistCount = whitelist.userIds.length + whitelist.conversationIds.length;
  const pendingReviewsCount = engine.pendingReviewsCount;
  const reviewQueue = engine.listReviewQueue();
  const stats = engine.getStats();

  const rules: ModerationRulesSummary = {
    onError: config.onError,
    maskChar: config.maskChar,
    inboundEnabled: config.inbound.enabled,
    outboundEnabled: config.outbound.enabled,
    outboundBypass: config.outbound.bypass,
    bypassPermits: [...config.inbound.bypass],
    actions: { ...engine.effectiveActions() },
    groupModerationCount: config.groupModeration.length,
  };
  const runtimeWords = engine.listRuntimeRuleWords();

  return {
    enabled: Boolean(config?.enabled ?? true),
    sensitivity: engine.sensitivity ?? (config?.onError === 'closed' ? 'strict' : 'medium'),
    providersCount: providers.length,
    whitelistCount,
    pendingReviewsCount,
    providers,
    reviewQueue,
    whitelist,
    stats,
    rules,
    ...(runtimeWords.length > 0 ? { runtimeWords } : {}),
  };
}

function parseWhitelistTarget(input: PluginConsoleRpcInput): {
  readonly targetType: 'user' | 'conversation';
  readonly targetId: string;
} {
  if (input.targetType !== 'user' && input.targetType !== 'conversation') {
    throw new PluginConsoleRpcError('invalid_input', '白名单目标类型必须是 user 或 conversation');
  }
  const targetId = typeof input.targetId === 'string' ? input.targetId.trim() : '';
  if (!targetId) {
    throw new PluginConsoleRpcError('invalid_input', '白名单目标 ID 不能为空');
  }
  return { targetType: input.targetType, targetId };
}

export function createModerationConsoleRpc(
  defaultEngine?: ModerationEngine,
): PluginConsoleRpc {
  const checkMethod = {
    page: MODERATION_CONSOLE_PAGE,
    requiredPermissions: [MODERATION_READ_PERMISSION],
    handler: (input: PluginConsoleRpcInput, call: PluginConsoleRpcCall) =>
      handleCheckText(input, call, defaultEngine),
  };

  const rpc = definePluginConsoleRpc({
    permissions: [
      { id: MODERATION_WRITE_PERMISSION, level: 'operate', description: '审核队列处置与白名单管理' },
    ],
    status: {
      page: MODERATION_CONSOLE_PAGE,
      requiredPermissions: [MODERATION_READ_PERMISSION],
      handler(_input, call): PluginConsoleRpcJson {
        const engine = resolveEngine(call, defaultEngine);
        return buildModerationConsoleStatus(engine) as unknown as PluginConsoleRpcJson;
      },
    },
    actions: {
      'check-text': checkMethod,
      approve: {
        page: MODERATION_CONSOLE_PAGE,
        requiredPermissions: [MODERATION_WRITE_PERMISSION],
        async handler(input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): Promise<PluginConsoleRpcJson> {
          const engine = resolveEngine(call, defaultEngine);
          const id = typeof input.id === 'string' ? input.id.trim() : '';
          if (!id) {
            throw new PluginConsoleRpcError('invalid_input', '审核条目 ID 不能为空');
          }
          const addToWhitelist = input.addToWhitelist === true;
          const result = await engine.resolveReviewItem(id, 'approve', { addToWhitelist });
          if (!result.found) {
            throw new PluginConsoleRpcError('not_found', `未找到待审核条目: ${id}`);
          }
          return {
            ok: true,
            id,
            decision: 'approve',
            status: buildModerationConsoleStatus(engine),
          } as unknown as PluginConsoleRpcJson;
        },
      },
      reject: {
        page: MODERATION_CONSOLE_PAGE,
        requiredPermissions: [MODERATION_WRITE_PERMISSION],
        async handler(input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): Promise<PluginConsoleRpcJson> {
          const engine = resolveEngine(call, defaultEngine);
          const id = typeof input.id === 'string' ? input.id.trim() : '';
          if (!id) {
            throw new PluginConsoleRpcError('invalid_input', '审核条目 ID 不能为空');
          }
          const result = await engine.resolveReviewItem(id, 'reject');
          if (!result.found) {
            throw new PluginConsoleRpcError('not_found', `未找到待审核条目: ${id}`);
          }
          return {
            ok: true,
            id,
            decision: 'reject',
            status: buildModerationConsoleStatus(engine),
          } as unknown as PluginConsoleRpcJson;
        },
      },
      'whitelist-add': {
        page: MODERATION_CONSOLE_PAGE,
        requiredPermissions: [MODERATION_WRITE_PERMISSION],
        handler(input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): PluginConsoleRpcJson {
          const engine = resolveEngine(call, defaultEngine);
          const { targetType, targetId } = parseWhitelistTarget(input);
          const added = engine.addWhitelist(targetType, targetId);
          return {
            ok: true,
            added,
            targetType,
            targetId,
            status: buildModerationConsoleStatus(engine),
          } as unknown as PluginConsoleRpcJson;
        },
      },
      'whitelist-remove': {
        page: MODERATION_CONSOLE_PAGE,
        requiredPermissions: [MODERATION_WRITE_PERMISSION],
        handler(input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): PluginConsoleRpcJson {
          const engine = resolveEngine(call, defaultEngine);
          const { targetType, targetId } = parseWhitelistTarget(input);
          const removed = engine.removeWhitelist(targetType, targetId);
          if (!removed) {
            throw new PluginConsoleRpcError('not_found', `白名单中不存在: ${targetId}`);
          }
          return {
            ok: true,
            removed,
            targetType,
            targetId,
            status: buildModerationConsoleStatus(engine),
          } as unknown as PluginConsoleRpcJson;
        },
      },
      'rule-word-add': {
        page: MODERATION_CONSOLE_PAGE,
        requiredPermissions: [MODERATION_WRITE_PERMISSION],
        handler(input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): PluginConsoleRpcJson {
          const engine = resolveEngine(call, defaultEngine);
          const word = typeof input.word === 'string' ? input.word.trim() : '';
          if (!word) {
            throw new PluginConsoleRpcError('invalid_input', '规则词不能为空');
          }
          const rawSev = input.severity;
          const severity: Exclude<Severity, 'pass'> =
            rawSev === 'low' || rawSev === 'medium' || rawSev === 'high' || rawSev === 'critical'
              ? rawSev
              : 'high';
          const added = engine.addRuntimeRuleWord(word, severity);
          return {
            ok: true,
            added,
            word,
            severity,
            status: buildModerationConsoleStatus(engine),
          } as unknown as PluginConsoleRpcJson;
        },
      },
      'rule-word-remove': {
        page: MODERATION_CONSOLE_PAGE,
        requiredPermissions: [MODERATION_WRITE_PERMISSION],
        handler(input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): PluginConsoleRpcJson {
          const engine = resolveEngine(call, defaultEngine);
          const word = typeof input.word === 'string' ? input.word.trim() : '';
          if (!word) {
            throw new PluginConsoleRpcError('invalid_input', '规则词不能为空');
          }
          const removed = engine.removeRuntimeRuleWord(word);
          if (!removed) {
            throw new PluginConsoleRpcError('not_found', `运行时规则词库中不存在: ${word}`);
          }
          return {
            ok: true,
            removed,
            word,
            status: buildModerationConsoleStatus(engine),
          } as unknown as PluginConsoleRpcJson;
        },
      },
      'rule-actions-update': {
        page: MODERATION_CONSOLE_PAGE,
        requiredPermissions: [MODERATION_WRITE_PERMISSION],
        handler(input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): PluginConsoleRpcJson {
          const engine = resolveEngine(call, defaultEngine);
          const rawSeverity = input.severity;
          if (
            rawSeverity !== 'pass'
            && rawSeverity !== 'low'
            && rawSeverity !== 'medium'
            && rawSeverity !== 'high'
            && rawSeverity !== 'critical'
          ) {
            throw new PluginConsoleRpcError('invalid_input', '无效的严重等级');
          }
          const actions: Action[] = Array.isArray(input.actions) ? input.actions.filter(isAction) : [];
          if (actions.length === 0) {
            throw new PluginConsoleRpcError('invalid_input', '处置动作链不能为空');
          }
          engine.updateSeverityActions(rawSeverity, actions);
          return {
            ok: true,
            severity: rawSeverity,
            actions,
            status: buildModerationConsoleStatus(engine),
          } as unknown as PluginConsoleRpcJson;
        },
      },
    },
  });

  // Alias `checkText` on get/has while keeping `methods.keys()` strictly kebab-case.
  const methods = rpc.methods as Map<string, NormalizedPluginConsoleRpcMethod>;
  const origGet = methods.get.bind(methods);
  const origHas = methods.has.bind(methods);
  const normalizeKey = (key: string): string => (key === 'checkText' ? 'check-text' : key);
  methods.get = (key: string) => origGet(normalizeKey(key));
  methods.has = (key: string) => origHas(normalizeKey(key));

  return rpc;
}
