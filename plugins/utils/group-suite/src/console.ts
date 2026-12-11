import {
  createDeliveryTarget,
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
import { getTeachModel } from './db-store.js';
import { addKeyword, keywordStore } from './keyword-store.js';
import { groupSuiteRuntimeToken, type GroupSuiteRuntime } from './runtime-state.js';
import { conversationKey } from './conversation-scope.js';
import { KEYWORD_INDEX_KEY, keywords, readKeywordIndex } from './keywords.js';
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

function mapKeywordRow(row: GroupSuiteRow, kind: GroupSuiteKeywordRow['kind']): GroupSuiteKeywordRow {
  const creatorId = String(row.creatorId ?? row.creator_id ?? '');
  const creatorName = String(row.creatorName ?? row.creator_name ?? '');
  const contextType = String(row.context_type ?? '');
  return {
    kind,
    groupId: String(row.groupId ?? row.group_id ?? row.context_id ?? '') || (contextType === 'global' ? 'global' : ''),
    keyword: String(row.keyword ?? row.question ?? ''),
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
        rows.push({ kind: 'keyword', groupId, keyword, reply, creatorId: '', creator: '' });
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
        const keywordState = resolveKeywordState();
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
        const keywordsList = [...teach, ...keywordList].slice(0, 50);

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
              await QA.update({ answer: reply, updated_at: ts() }).where({
                question: keyword,
                context_type: ctxType,
                context_id: ctxId,
                is_regex: existing[0]?.is_regex ? 1 : 0,
              });
              return {
                ok: true,
                kind,
                keyword,
                message: `已更新问答：${keyword}`,
              };
            }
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
            return {
              ok: true,
              kind,
              keyword,
              message: `已新增问答：${keyword}`,
            };
          }

          const keywordState = resolveKeywordState();
          if (keywordState) {
            await keywords(
              { conversation: target },
              {
                config: {},
                use: (() => ({ state: keywordState })) as never,
              },
            ).update((store) => {
              store.set(keyword, reply);
            });
          } else {
            addKeyword(keyword, reply, keywordStore({ conversation: target }, runtime));
          }
          return {
            ok: true,
            kind,
            keyword,
            message: `已新增关键词回复：${keyword}`,
          };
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

          let deleted = false;
          if (kind === 'teach') {
            const QA = getTeachModel(runtime.db);
            if (!QA) {
              throw new PluginConsoleRpcError('unavailable', '问答数据表尚未初始化');
            }
            const where = groupId === 'global'
              ? { question: keyword, context_type: 'global' }
              : groupId
                ? { question: keyword, context_id: groupId }
                : { question: keyword };
            const matched = (await QA.select().where(where)) as GroupSuiteRow[];
            if (matched.length > 0) {
              await QA.delete().where(where);
              deleted = true;
            }
          } else {
            const keywordState = resolveKeywordState();
            const target = groupId ? parseConversationKeyTarget(groupId) : undefined;
            if (keywordState && target) {
              await keywords(
                { conversation: target },
                {
                  config: {},
                  use: (() => ({ state: keywordState })) as never,
                },
              ).update((store) => {
                if (store.delete(keyword)) deleted = true;
              });
            }
            const ephemeral = groupId ? runtime.keywords.get(groupId) : undefined;
            if (ephemeral?.delete(keyword)) {
              deleted = true;
            }
            const legacyModel = runtime.db?.models?.get?.('group_keywords');
            if (legacyModel) {
              const where = groupId ? { group_id: groupId, keyword } : { keyword };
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
        : key;
  methods.get = (key: string) => origGet(normalizeKey(key));
  methods.has = (key: string) => origHas(normalizeKey(key));
  return rpc;
}
