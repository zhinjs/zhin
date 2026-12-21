import {
  createDeliveryTarget,
  databaseHostToken,
  definePluginConsoleRpc,
  PluginConsoleRpcError,
  type DeliveryTarget,
  type NormalizedPluginConsoleRpcMethod,
  type PluginStateStore,
  type PluginConsoleRpc,
  type PluginConsoleRpcCall,
  type PluginConsoleRpcInput,
  type PluginConsoleRpcJson,
  type Token,
} from 'zhin.js';
import {
  CHECKIN_TABLE,
  STATS_TABLE,
  TEACH_TABLE,
  type GroupSuiteModel,
  type GroupSuiteRow,
} from './memory-store.js';
import {
  groupSuiteConfigStore,
  resolveGroupSuiteConfig,
  type GroupSuiteConfig,
} from './config.js';
import { getTeachModel } from './db-store.js';
import { forgetTeachRules } from './teach-lib.js';
import { groupSuiteRuntimeStore, groupSuiteRuntimeToken, type GroupSuiteRuntime } from './runtime-state.js';
import { conversationKey } from './conversation-scope.js';
import { KEYWORD_INDEX_KEY, KEYWORD_STORAGE_REQUIREMENT, keywords, readKeywordIndex } from './keywords.js';
import { resolveContextKey, ts } from './shared-runtime.js';

export const GROUP_SUITE_CONSOLE_PAGE = 'index';
export const GROUP_SUITE_READ_PERMISSION = 'group-suite:read';
export const GROUP_SUITE_WRITE_PERMISSION = 'group-suite:write';

export interface GroupSuiteCheckinLeaderboardRow {
  /** Nickname recorded at check-in, else the user id. */
  readonly user: string;
  readonly userId: string;
  readonly userName: string;
  readonly groupId: string;
  readonly totalDays: number;
  readonly streakDays: number;
  readonly points: number;
  readonly lastDate: string;
}

export interface GroupSuiteKeywordRow {
  readonly id: string;
  /** `teach` = 问答 (`teach` command), `keyword` = 关键词回复 (`keyword-add`). */
  readonly kind: 'teach' | 'keyword';
  /** Conversation key (`["conversation-v1", …]`), or `global` / a legacy group id. */
  readonly groupId: string;
  readonly keyword: string;
  readonly reply: string;
  readonly creatorId: string;
  readonly creator: string;
}

export interface GroupSuiteDailyStatRow {
  readonly id: string;
  readonly user: string;
  readonly userId: string;
  readonly userName: string;
  readonly groupId: string;
  readonly date: string;
  readonly count: number;
  readonly updatedAt: string;
}

export interface GroupSuiteConsoleStatus {
  readonly checkinCount: number;
  /** Same scopes as `teach-list` (问答) and `keyword-list` (关键词), counted separately. */
  readonly teachCount: number;
  readonly keywordCount: number;
  /** teachCount + keywordCount. */
  readonly qaCount: number;
  readonly dailyStatsCount: number;
  readonly totalMessages: number;
  readonly topCheckins: readonly GroupSuiteCheckinLeaderboardRow[];
  readonly keywords: readonly GroupSuiteKeywordRow[];
  readonly dailyStats: readonly GroupSuiteDailyStatRow[];
}

type RuntimeWithUse = {
  use?: <T>(token: Token<T>) => T;
};

function resolveRuntime(
  call: PluginConsoleRpcCall,
  fallbackRuntime?: GroupSuiteRuntime,
): GroupSuiteRuntime | undefined {
  const runtimeWithUse = call.runtime as RuntimeWithUse | undefined;
  if (typeof runtimeWithUse?.use === 'function') {
    try {
      const resolved = runtimeWithUse.use(groupSuiteRuntimeToken);
      if (resolved) return resolved;
    } catch {
      // Fall back to the plugin setup runtime when call.runtime.use is unavailable.
    }
  }
  return fallbackRuntime;
}

async function queryModelRows(model: GroupSuiteModel | undefined): Promise<GroupSuiteRow[]> {
  if (!model || typeof model.select !== 'function') return [];
  try {
    const selection = model.select();
    if (Array.isArray(selection)) return selection as GroupSuiteRow[];
    if (selection && typeof (selection as PromiseLike<GroupSuiteRow[]>).then === 'function') {
      const rows = await selection;
      return Array.isArray(rows) ? rows : [];
    }
    if (selection && typeof selection.where === 'function') {
      const rows = await selection.where({});
      return Array.isArray(rows) ? rows : [];
    }
  } catch {
    // Handle any database query failure gracefully.
  }
  return [];
}

async function readTableRows(
  runtime: GroupSuiteRuntime | undefined,
  tableNames: readonly string[],
): Promise<GroupSuiteRow[]> {
  const getModel = runtime?.db?.models?.get?.bind(runtime.db.models);
  if (typeof getModel !== 'function') return [];
  const collected: GroupSuiteRow[] = [];
  const visited = new Set<GroupSuiteModel>();
  for (const name of tableNames) {
    let model: GroupSuiteModel | undefined;
    try {
      model = getModel(name);
    } catch {
      model = undefined;
    }
    if (!model || visited.has(model)) continue;
    visited.add(model);
    const rows = await queryModelRows(model);
    if (rows.length > 0) collected.push(...rows);
  }
  return collected;
}

function mapCheckinRow(row: GroupSuiteRow): GroupSuiteCheckinLeaderboardRow {
  const userId = String(row.userId ?? row.user_id ?? '');
  const userName = String(row.userName ?? row.user_name ?? '');
  return {
    user: userName || userId,
    userId,
    userName,
    groupId: String(row.groupId ?? row.group_id ?? row.context_id ?? ''),
    totalDays: Number(row.totalDays ?? row.total_days ?? row.total_checkins ?? 0) || 0,
    streakDays: Number(row.streakDays ?? row.streak_days ?? row.streak ?? 0) || 0,
    points: Number(row.points ?? 0) || 0,
    lastDate: String(row.lastDate ?? row.last_date ?? row.last_checkin ?? ''),
  };
}

function keywordRowId(kind: GroupSuiteKeywordRow['kind'], groupId: string, keyword: string): string {
  return `${kind}::${groupId}::${keyword}`;
}

function ensureUniqueKeywordRowIds(rows: readonly GroupSuiteKeywordRow[]): GroupSuiteKeywordRow[] {
  const seen = new Set<string>();
  return rows.map((row, index) => {
    const id = seen.has(row.id) ? `${row.id}::${index}` : row.id;
    seen.add(id);
    return id === row.id ? row : { ...row, id };
  });
}

function mapKeywordRow(row: GroupSuiteRow, kind: GroupSuiteKeywordRow['kind']): GroupSuiteKeywordRow {
  const creatorId = String(row.creatorId ?? row.creator_id ?? '');
  const creatorName = String(row.creatorName ?? row.creator_name ?? '');
  const contextType = String(row.context_type ?? '');
  const groupId = String(row.groupId ?? row.group_id ?? row.context_id ?? '') || (contextType === 'global' ? 'global' : '');
  const keyword = String(row.keyword ?? row.question ?? '');
  const baseId = keywordRowId(kind, groupId, keyword);
  return {
    id: kind === 'teach' && row.is_regex ? `${baseId}::regex` : baseId,
    kind,
    groupId,
    keyword,
    reply: String(row.reply ?? row.answer ?? ''),
    creatorId,
    creator: creatorName || creatorId,
  };
}

function mapDailyStatRow(row: GroupSuiteRow): GroupSuiteDailyStatRow {
  const userId = String(row.userId ?? row.user_id ?? '');
  const userName = String(row.userName ?? row.user_name ?? '');
  const groupId = String(row.groupId ?? row.group_id ?? row.context_id ?? '');
  const date = String(row.date ?? '');
  return {
    id: `${groupId}::${userId}::${date}`,
    user: userName || userId,
    userId,
    userName,
    groupId,
    date,
    count: Number(row.count ?? 0) || 0,
    updatedAt: String(row.updatedAt ?? row.updated_at ?? ''),
  };
}

function parseConsoleConversation(raw: unknown): DeliveryTarget {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      throw new PluginConsoleRpcError('invalid_input', '会话格式无效，请重新选择');
    }
  }
  try {
    return createDeliveryTarget({ conversation: value as DeliveryTarget });
  } catch {
    throw new PluginConsoleRpcError('invalid_input', '会话格式无效，请重新选择');
  }
}

function parseConversationKeyTarget(key: string): DeliveryTarget | undefined {
  if (!key.startsWith('[')) return undefined;
  try {
    const parsed = JSON.parse(key) as unknown;
    if (!Array.isArray(parsed) || parsed[0] !== 'conversation-v1' || parsed.length < 5) return undefined;
    const [, adapter, endpointId, kind, id, parentKind, parentId, threadId] = parsed;
    if (typeof adapter !== 'string' || typeof endpointId !== 'string' || typeof kind !== 'string' || typeof id !== 'string') {
      return undefined;
    }
    return createDeliveryTarget({
      conversation: {
        endpoint: { adapter, id: endpointId },
        kind: kind as DeliveryTarget['kind'],
        id,
        ...(typeof parentKind === 'string' && typeof parentId === 'string'
          ? { parent: { kind: parentKind as NonNullable<DeliveryTarget['parent']>['kind'], id: parentId } }
          : {}),
        ...(typeof threadId === 'string' ? { threadId } : {}),
      },
    });
  } catch {
    return undefined;
  }
}

function collectEphemeralKeywords(runtime: GroupSuiteRuntime | undefined): GroupSuiteKeywordRow[] {
  if (!runtime?.keywords) return [];
  const rows: GroupSuiteKeywordRow[] = [];
  for (const [groupId, entries] of runtime.keywords.entries()) {
    for (const [keyword, reply] of entries.entries()) {
      rows.push({
        id: keywordRowId('keyword', groupId, keyword),
        kind: 'keyword',
        groupId,
        keyword,
        reply,
        creatorId: '',
        creator: '',
      });
    }
  }
  return rows;
}

/** Bounded read of the persistent keyword dictionaries listed in the plugin's keyword index. */
async function collectPersistentKeywords(state: PluginStateStore | undefined): Promise<GroupSuiteKeywordRow[]> {
  if (!state) return [];
  const rows: GroupSuiteKeywordRow[] = [];
  let targets: readonly DeliveryTarget[];
  try {
    targets = await readKeywordIndex(state);
  } catch {
    return [];
  }
  for (const target of targets.slice(0, 200)) {
    try {
      const entries = await state.forConversation(createDeliveryTarget({ conversation: target }))
        .get<readonly (readonly [string, string])[]>('keywords');
      const groupId = conversationKey(target);
      for (const [keyword, reply] of entries ?? []) {
        rows.push({ id: keywordRowId('keyword', groupId, keyword), kind: 'keyword', groupId, keyword, reply, creatorId: '', creator: '' });
      }
    } catch {
      // One unreadable conversation must not hide the rest.
    }
  }
  return rows;
}

export interface GroupSuiteConsoleOptions {
  /** Persistent state of the Database Host; persistent keywords live there (see `keywords.ts`). */
  readonly keywordState?: () => PluginStateStore | undefined;
  /** Effective global plugin config (or getter), used to honor `ephemeralKeywords` and `teachMaxPerGroup`. */
  readonly config?: Partial<GroupSuiteConfig> | (() => Partial<GroupSuiteConfig> | undefined);
  /** Conversation-scoped config override resolver (ADR 0050 / 0055). */
  readonly configFor?: (target: unknown) => Readonly<Partial<GroupSuiteConfig>>;
}

function resolveConsoleConfig(
  call: PluginConsoleRpcCall,
  options: GroupSuiteConsoleOptions,
  target?: DeliveryTarget,
): GroupSuiteConfig {
  let optionConfig: Partial<GroupSuiteConfig> | undefined;
  try {
    optionConfig = typeof options.config === 'function' ? options.config() : options.config;
  } catch {
    optionConfig = undefined;
  }
  const callConfig = call.config as Partial<GroupSuiteConfig> | undefined;
  let targetOverride: Readonly<Partial<GroupSuiteConfig>> | undefined;
  if (target) {
    try {
      targetOverride = options.configFor?.({ conversation: target });
    } catch {
      targetOverride = undefined;
    }
    if (!targetOverride) {
      const runtimeWithUse = call.runtime as RuntimeWithUse | undefined;
      if (typeof runtimeWithUse?.use === 'function') {
        try {
          targetOverride = runtimeWithUse.use(groupSuiteConfigStore)?.configFor?.({ conversation: target });
        } catch {
          targetOverride = undefined;
        }
      }
    }
  }
  return resolveGroupSuiteConfig({ ...(optionConfig ?? {}), ...(callConfig ?? {}), ...(targetOverride ?? {}) });
}

export { KEYWORD_INDEX_KEY };

export function createGroupSuiteConsoleRpc(
  defaultRuntime?: GroupSuiteRuntime,
  options: GroupSuiteConsoleOptions = {},
): PluginConsoleRpc {
  const resolveKeywordState = (): PluginStateStore | undefined => {
    try {
      return options.keywordState?.();
    } catch {
      return undefined;
    }
  };

  const rpc = definePluginConsoleRpc({
    permissions: [{ id: GROUP_SUITE_WRITE_PERMISSION, level: 'operate', description: '管理群问答与关键词' }],
    status: {
      page: GROUP_SUITE_CONSOLE_PAGE,
      requiredPermissions: [GROUP_SUITE_READ_PERMISSION],
      async handler(_input, call): Promise<PluginConsoleRpcJson> {
        const runtime = resolveRuntime(call, defaultRuntime);
        const cfg = resolveConsoleConfig(call, options);
        const keywordState = cfg.ephemeralKeywords === true ? undefined : resolveKeywordState();
        const [checkinRows, teachRows, legacyKeywordRows, statsRows, persistentKeywords] = await Promise.all([
          readTableRows(runtime, ['group_checkin', CHECKIN_TABLE]),
          readTableRows(runtime, [TEACH_TABLE]),
          readTableRows(runtime, ['group_keywords']),
          readTableRows(runtime, ['group_daily_stats', STATS_TABLE]),
          collectPersistentKeywords(keywordState),
        ]);

        const mappedCheckins = checkinRows.map(mapCheckinRow);
        const topCheckins = [...mappedCheckins]
          .sort((a, b) => (b.points - a.points) || (b.totalDays - a.totalDays))
          .slice(0, 20);

        const teach = teachRows.map(row => mapKeywordRow(row, 'teach'));
        const keywordList = [
          ...legacyKeywordRows.map(row => mapKeywordRow(row, 'keyword')),
          ...persistentKeywords,
          ...collectEphemeralKeywords(runtime),
        ];
        const keywordsList = ensureUniqueKeywordRowIds([...teach, ...keywordList].slice(0, 50));

        const mappedStats = statsRows.map(mapDailyStatRow);
        const totalMessages = mappedStats.reduce((sum, item) => sum + item.count, 0);
        const dailyStats = [...mappedStats]
          .sort((a, b) => b.date.localeCompare(a.date) || (b.count - a.count))
          .slice(0, 100);

        return {
          checkinCount: mappedCheckins.length,
          teachCount: teach.length,
          keywordCount: keywordList.length,
          qaCount: teach.length + keywordList.length,
          dailyStatsCount: mappedStats.length,
          totalMessages,
          topCheckins: topCheckins as unknown as PluginConsoleRpcJson,
          keywords: keywordsList as unknown as PluginConsoleRpcJson,
          dailyStats: dailyStats as unknown as PluginConsoleRpcJson,
        };
      },
    },
    actions: {
      'add-rule': {
        page: GROUP_SUITE_CONSOLE_PAGE,
        requiredPermissions: [GROUP_SUITE_WRITE_PERMISSION],
        async handler(input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): Promise<PluginConsoleRpcJson> {
          const runtime = resolveRuntime(call, defaultRuntime);
          if (!runtime) {
            throw new PluginConsoleRpcError('unavailable', '群管运行时尚未就绪');
          }
          const kind = input.kind === 'keyword' ? 'keyword' : 'teach';
          const keyword = typeof input.keyword === 'string' ? input.keyword.trim() : '';
          const reply = typeof input.reply === 'string' ? input.reply.trim() : '';
          if (!keyword) {
            throw new PluginConsoleRpcError('invalid_input', '请输入问题或关键词');
          }
          if (!reply) {
            throw new PluginConsoleRpcError('invalid_input', '请输入回复内容');
          }
          const target = parseConsoleConversation(input.conversation);
          if (kind === 'keyword' && target.kind !== 'group') {
            throw new PluginConsoleRpcError('invalid_input', '关键词回复仅支持群聊会话');
          }
          const cfg = resolveConsoleConfig(call, options, target);

          if (kind === 'teach') {
            const QA = getTeachModel(runtime.db);
            if (!QA) {
              throw new PluginConsoleRpcError('unavailable', '问答数据表尚未初始化');
            }
            const { type: ctxType, id: ctxId } = resolveContextKey({ conversation: target });
            const existing = (await QA.select().where({
              question: keyword,
              context_type: ctxType,
              context_id: ctxId,
            })) as GroupSuiteRow[];
            if (existing.length > 0) {
              try {
                await QA.update({ answer: reply, updated_at: ts() }).where({
                  question: keyword,
                  context_type: ctxType,
                  context_id: ctxId,
                  is_regex: existing[0]?.is_regex ? 1 : 0,
                });
              } finally {
                forgetTeachRules(runtime);
              }
              return {
                ok: true,
                kind,
                keyword,
                message: `已更新问答：${keyword}`,
              };
            }
            if (ctxType === 'group') {
              const groupRules = (await QA.select().where({
                context_type: ctxType,
                context_id: ctxId,
              })) as GroupSuiteRow[];
              if (groupRules.length >= cfg.teachMaxPerGroup) {
                throw new PluginConsoleRpcError(
                  'invalid_input',
                  `该群问答数已达上限 (${cfg.teachMaxPerGroup})`,
                );
              }
            }
            try {
              await QA.insert({
                question: keyword,
                answer: reply,
                is_regex: 0,
                context_type: ctxType,
                context_id: ctxId,
                creator_id: 'console',
                creator_name: 'Console',
                hit_count: 0,
                created_at: ts(),
                updated_at: ts(),
              });
            } finally {
              forgetTeachRules(runtime);
            }
            return {
              ok: true,
              kind,
              keyword,
              message: `已新增问答：${keyword}`,
            };
          }

          if (cfg.ephemeralKeywords === true) {
            try {
              await keywords(
                { conversation: target },
                {
                  config: cfg,
                  use: ((token: unknown) => {
                    if (token === groupSuiteRuntimeStore) return runtime;
                    throw new Error(`Unexpected token: ${String(token)}`);
                  }) as never,
                },
              ).update((store) => {
                store.set(keyword, reply);
              });
            } catch (error) {
              if (error instanceof PluginConsoleRpcError) throw error;
              throw new PluginConsoleRpcError('invalid_input', error instanceof Error ? error.message : String(error));
            }
          } else {
            const keywordState = resolveKeywordState();
            if (!keywordState) {
              throw new PluginConsoleRpcError('unavailable', KEYWORD_STORAGE_REQUIREMENT);
            }
            try {
              await keywords(
                { conversation: target },
                {
                  config: cfg,
                  use: ((token: unknown) => {
                    if (token === databaseHostToken) return { state: keywordState };
                    throw new Error(`Unexpected token: ${String(token)}`);
                  }) as never,
                },
              ).update((store) => {
                store.set(keyword, reply);
              });
            } catch (error) {
              if (error instanceof PluginConsoleRpcError) throw error;
              throw new PluginConsoleRpcError('invalid_input', error instanceof Error ? error.message : String(error));
            }
          }
          return {
            ok: true,
            kind,
            keyword,
            message: `已新增关键词回复：${keyword}`,
          };
        },
      },
      'update-rule': {
        page: GROUP_SUITE_CONSOLE_PAGE,
        requiredPermissions: [GROUP_SUITE_WRITE_PERMISSION],
        async handler(input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): Promise<PluginConsoleRpcJson> {
          // Changes the reply of an existing rule in place; finds the rule the way `remove-rule` does.
          const runtime = resolveRuntime(call, defaultRuntime);
          if (!runtime) {
            throw new PluginConsoleRpcError('unavailable', '群管运行时尚未就绪');
          }
          const kind = input.kind === 'teach' ? 'teach' : 'keyword';
          const groupId = typeof input.groupId === 'string' ? input.groupId.trim() : '';
          const keyword = typeof input.keyword === 'string' ? input.keyword.trim() : '';
          const reply = typeof input.reply === 'string' ? input.reply.trim() : '';
          if (!keyword || !groupId) {
            throw new PluginConsoleRpcError('invalid_input', '请提供要修改的规则');
          }
          if (!reply) {
            throw new PluginConsoleRpcError('invalid_input', '请输入回复内容');
          }

          let updated = false;
          if (kind === 'teach') {
            const QA = getTeachModel(runtime.db);
            if (!QA) {
              throw new PluginConsoleRpcError('unavailable', '问答数据表尚未初始化');
            }
            // A regex rule and a plain rule may share the question text; edit only the row picked.
            // Stored as 1/0 or true/false depending on the writer, so match on the stored value.
            const isRegex = input.regex === true || input.regex === 'true';
            const base = groupId === 'global'
              ? { question: keyword, context_type: 'global' }
              : { question: keyword, context_id: groupId };
            const matched = ((await QA.select().where(base)) as GroupSuiteRow[]).filter(row => Boolean(row.is_regex) === isRegex);
            if (matched.length > 0) {
              try {
                for (const stored of new Set(matched.map(row => row.is_regex))) {
                  await QA.update({ answer: reply, updated_at: ts() }).where({ ...base, is_regex: stored });
                }
              } finally {
                forgetTeachRules(runtime);
              }
              updated = true;
            }
          } else {
            const target = parseConversationKeyTarget(groupId);
            const cfg = resolveConsoleConfig(call, options, target);
            const keywordState = resolveKeywordState();
            if (!cfg.ephemeralKeywords && keywordState && target) {
              try {
                const dictionary = keywords(
                  { conversation: target },
                  {
                    config: cfg,
                    use: ((token: unknown) => {
                      if (token === databaseHostToken) return { state: keywordState };
                      throw new Error(`Unexpected token: ${String(token)}`);
                    }) as never,
                  },
                );
                // Write only when the rule exists; the updater may run again on a retry, so the
                // outcome is taken from its last run.
                if ((await dictionary.read()).some(([key]) => key === keyword)) {
                  let hit = false;
                  await dictionary.update((store) => {
                    hit = store.has(keyword);
                    if (hit) store.set(keyword, reply);
                  });
                  if (hit) updated = true;
                }
              } catch (error) {
                if (error instanceof PluginConsoleRpcError) throw error;
                throw new PluginConsoleRpcError('invalid_input', error instanceof Error ? error.message : String(error));
              }
            }
            const ephemeral = runtime.keywords.get(groupId);
            if (ephemeral?.has(keyword)) {
              ephemeral.set(keyword, reply);
              updated = true;
            }
            const legacyModel = runtime.db?.models?.get?.('group_keywords');
            if (legacyModel) {
              const where = { group_id: groupId, keyword };
              const rows = (await legacyModel.select().where(where)) as GroupSuiteRow[];
              if (rows.length > 0) {
                await legacyModel.update({ reply }).where(where);
                updated = true;
              }
            }
          }
          if (!updated) {
            throw new PluginConsoleRpcError('not_found', `未找到规则：${keyword}，请刷新`);
          }
          return { ok: true, kind, keyword };
        },
      },
      'remove-rule': {
        page: GROUP_SUITE_CONSOLE_PAGE,
        requiredPermissions: [GROUP_SUITE_WRITE_PERMISSION],
        async handler(input: PluginConsoleRpcInput, call: PluginConsoleRpcCall): Promise<PluginConsoleRpcJson> {
          const runtime = resolveRuntime(call, defaultRuntime);
          if (!runtime) {
            throw new PluginConsoleRpcError('unavailable', '群管运行时尚未就绪');
          }
          const kind = input.kind === 'teach' ? 'teach' : 'keyword';
          const groupId = typeof input.groupId === 'string' ? input.groupId.trim() : '';
          const keyword = typeof input.keyword === 'string' ? input.keyword.trim() : '';
          if (!keyword) {
            throw new PluginConsoleRpcError('invalid_input', '请提供要删除的关键词或问题');
          }
          if (!groupId) {
            throw new PluginConsoleRpcError('invalid_input', '请提供要删除规则的会话标识 (groupId)');
          }

          let deleted = false;
          if (kind === 'teach') {
            const QA = getTeachModel(runtime.db);
            if (!QA) {
              throw new PluginConsoleRpcError('unavailable', '问答数据表尚未初始化');
            }
            const where = groupId === 'global'
              ? { question: keyword, context_type: 'global' }
              : { question: keyword, context_id: groupId };
            const matched = (await QA.select().where(where)) as GroupSuiteRow[];
            if (matched.length > 0) {
              try {
                await QA.delete().where(where);
              } finally {
                forgetTeachRules(runtime);
              }
              deleted = true;
            }
          } else {
            const target = parseConversationKeyTarget(groupId);
            const cfg = resolveConsoleConfig(call, options, target);
            const keywordState = resolveKeywordState();
            if (!cfg.ephemeralKeywords && keywordState && target) {
              await keywords(
                { conversation: target },
                {
                  config: cfg,
                  use: ((token: unknown) => {
                    if (token === databaseHostToken) return { state: keywordState };
                    throw new Error(`Unexpected token: ${String(token)}`);
                  }) as never,
                },
              ).update((store) => {
                if (store.delete(keyword)) deleted = true;
              });
            }
            const ephemeral = runtime.keywords.get(groupId);
            if (ephemeral?.delete(keyword)) {
              deleted = true;
            }
            const legacyModel = runtime.db?.models?.get?.('group_keywords');
            if (legacyModel) {
              const where = { group_id: groupId, keyword };
              const rows = (await legacyModel.select().where(where)) as GroupSuiteRow[];
              if (rows.length > 0) {
                await legacyModel.delete().where(where);
                deleted = true;
              }
            }
          }

          return {
            ok: deleted,
            kind,
            keyword,
            message: deleted ? `已删除规则：${keyword}` : `未找到规则：${keyword}`,
          };
        },
      },
    },
  });

  const methods = rpc.methods as Map<string, NormalizedPluginConsoleRpcMethod>;
  const origGet = methods.get.bind(methods);
  const origHas = methods.has.bind(methods);
  const normalizeKey = (key: string) =>
    key === 'addRule'
      ? 'add-rule'
      : key === 'removeRule'
        ? 'remove-rule'
        : key === 'updateRule'
          ? 'update-rule'
          : key;
  methods.get = (key: string) => origGet(normalizeKey(key));
  methods.has = (key: string) => origHas(normalizeKey(key));
  return rpc;
}
