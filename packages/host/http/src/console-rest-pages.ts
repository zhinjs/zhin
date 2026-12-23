/**
 * Console REST pages — logs / marketplace / introspection / agent sessions。
 *
 * 统一提供日志、市场、Runtime snapshot 内省和 Agent session tree 页面。
 *
 * 数据源不可用时降级：读操作返回空数组 + `note` 说明，session tree 返回 503；
 * 写操作要求 `ctx.fullScope`，否则 403。
 */
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { maskLogSecrets } from '@zhin.js/logger';
import type { HttpHost } from './http-host.js';
import { readJsonBody } from './json-body.js';
import { invalidLocaleResponse } from './locale-response.js';
import { jsonResponse } from './contract/index.js';
import {
  MarketplaceDetailCache,
  MarketplaceRegistry,
  isValidNpmPackageName,
} from './marketplace-registry.js';
import type { ConsoleMcpConnectTestResult, ConsoleMessageEventData } from '@zhin.js/console';
import {
  compareReleaseVersions,
  informativeKeywords,
  isReleaseExcluded,
  normalizePluginCategory,
  packageAuthorName,
  pickLocalizedText,
  queryLocale,
  readPluginMarketplaceMetadata,
  readProjectReleaseCooldown,
  type PluginLocalizedText,
} from '@zhin.js/kernel';
import {
  clampPositiveInt,
  decodePathParam,
  logInternalError,
  normalizeBase,
  parsePositiveInt,
  registerAgentSessionRoutes,
  registerIntrospectionRoutes,
  requireWriteScope,
  trimTrailingSlashes,
} from './console-rest-pages-helpers.js';

/** Hours of error logs counted as recent; matches the attention item `logs.errors` (24 by default). */
const RECENT_ERROR_WINDOW_HOURS = 24;

/** 与 basic/cli 接线方对齐的上下文约定。 */
export interface ConsoleRestCtx {
  /** false = demo 部署：只读 GET 放行，写操作一律 403。 */
  readonly fullScope: boolean;
  readonly projectRoot: string;
  readonly getEndpoints?: () => readonly {
    name: string;
    adapter: string;
    connected: boolean;
    status: string;
  }[];
  /**
   * 可选：返回新 Runtime 的 agent 门面（见 {@link ConsoleAgentRuntime}）。
   * 未接线时 introspection 降级为空列表 + note，session tree 返回 503。
   */
  readonly acquireAgentRuntime?: () => {
    readonly value: ConsoleAgentRuntime;
    release(): void;
  } | null;
  /** Database host（logs 页数据源：SystemLog 模型）。 */
  readonly databaseHost?: {
    readonly dialect: string;
    readonly started: boolean;
    readonly models: { get(name: string): unknown };
  };
  /** Distinguishes a real IM conversation with no Agent turn from a typo key. */
  readonly isKnownConversationSession?: (
    sessionKey: string,
  ) => boolean | undefined | Promise<boolean | undefined>;
}

/** 内省数据门面 — 由 composition root 从当前 Runtime snapshot 装配。 */
export interface ConsoleAgentIntrospection {
  commands?(): readonly unknown[];
  middlewares?(): readonly unknown[];
  components?(): readonly unknown[];
  /** Agent bindings with the provider / model they actually run on (may read the provider graph). */
  bindings?(): readonly unknown[] | Promise<readonly unknown[]>;
  /** Recent Agent turns from the trace archive, newest first (#1250). */
  recentTurns?(): readonly unknown[] | Promise<readonly unknown[]>;
  tools?(): readonly unknown[];
  promptSections?(): readonly unknown[];
  mcp?(): { rows: readonly unknown[]; note?: string } | readonly unknown[];
  /**
   * One throw-away connection to the configured MCP server `name` (`POST …/introspection/mcp/test`,
   * #1250); `undefined` when `name` is not configured, `'agent-unavailable'` when no Agent runs
   * in the request's generation (answered 503).
   */
  testMcp?(name: string): Promise<ConsoleMcpConnectTestResult | undefined | 'agent-unavailable'>;
  renderComponent?(input: Readonly<{
    requester: string;
    name: string;
    props: unknown;
    signal: AbortSignal;
  }>): Promise<unknown>;
  previewComponentDelivery?(input: Readonly<{
    requester: string; name: string; props: unknown; target: unknown; signal: AbortSignal;
  }>): Promise<Readonly<{ output: unknown; rendering: NonNullable<ConsoleMessageEventData['rendering']>; generation: number; note: string }>>;
}

/** Session tree 门面 — 形状对齐 agent 包 SessionTreeRuntimeHandle。 */
export interface ConsoleAgentSessionTree {
  resolveActiveSessionId(sessionKey: string): Promise<string | null>;
  getActiveLeafMessageId(sessionId: string): Promise<number | null>;
  listBranchPoints(sessionId: string): Promise<readonly unknown[]>;
  readBranchMessage?(sessionId: string, messageId: number): Promise<string | null>;
  switchActiveLeaf(sessionId: string, messageId: number): Promise<boolean>;
  jumpToBranchIndex(
    sessionId: string,
    index: number,
  ): Promise<{ ok: boolean; message: string }>;
}

/** `ctx.acquireAgentRuntime()` 返回值的最小结构约定（全部可选，逐项降级）。 */
export interface ConsoleAgentRuntime {
  readonly introspection?: ConsoleAgentIntrospection;
  readonly sessionTree?: ConsoleAgentSessionTree;
}

export interface ConsoleRestPagesOptions {
  /** 默认 `/api`。 */
  readonly apiBase?: string;
  /** 测试注入用；默认全局 fetch。 */
  readonly fetchFn?: typeof fetch;
  /** 默认 `https://zhin.js.org/plugins.json`（legacy 同源）。 */
  readonly pluginRegistryUrl?: string;
  /** 默认 `https://registry.npmmirror.com`（legacy 同源）。 */
  readonly npmRegistryUrl?: string;
  /** Component preview deadline; default 5 seconds. */
  readonly componentPreviewTimeoutMs?: number;
  /** Maximum serialized Component preview; default 256 KiB. */
  readonly componentPreviewMaxBytes?: number;
  /** Maximum in-flight Component previews per Console route set; default 2. */
  readonly componentPreviewMaxConcurrent?: number;
  /** Maximum in-flight MCP connection tests per Console route set; default 2 (#1250). */
  readonly mcpTestMaxConcurrent?: number;
  /** Cooldown after each MCP connection test of one server (429 + Retry-After); default 5 seconds. */
  readonly mcpTestCooldownMs?: number;
  /** Clock of the release-cooldown marker of `/marketplace/updates` (tests). */
  readonly now?: () => number;
  /**
   * Home directory whose `.npmrc` the update check reads (tests). Default: the user config npm
   * reads — `NPM_CONFIG_USERCONFIG` / `npm_config_userconfig`, else `~/.npmrc`.
   */
  readonly homeDir?: string;
  /** Whole-check deadline of `/marketplace/updates`; default 15 seconds (lookups done by then are returned). */
  readonly updateCheckDeadlineMs?: number;
}

type LogModelLike = {
  select(...fields: string[]): LogSelectionLike;
  delete(where: Record<string, unknown>): Promise<unknown>;
  /** DB 侧 count 聚合（可选；缺失时降级为 select('id') 计数）。 */
  count?(where?: Record<string, unknown>): Promise<number>;
};

type LogSelectionLike = PromiseLike<LogRow[]> & {
  where(where: Record<string, unknown>): LogSelectionLike;
  orderBy(field: string, direction: 'ASC' | 'DESC'): LogSelectionLike;
  limit(count: number): PromiseLike<LogRow[]>;
  offset?(count: number): LogSelectionLike;
};

type LogRow = {
  id?: unknown;
  level?: string;
  name?: string;
  message?: string;
  source?: string;
  timestamp?: string | Date;
};

/**
 * Rows stored before the transport masked them (or by another writer) may hold secrets, so every row
 * is masked again on its way out. Masking is idempotent.
 */
function maskLogRow(row: LogRow): LogRow {
  const mask = (value: string | undefined): string | undefined => (typeof value === 'string' ? maskLogSecrets(value) : value);
  return { ...row, name: mask(row.name), message: mask(row.message), source: mask(row.source) };
}

const PLUGINS_CACHE_TTL = 5 * 60 * 1000;
const PACKAGE_DETAIL_CACHE_TTL = 5 * 60 * 1000;
const PACKAGE_DETAIL_CACHE_MAX_ENTRIES = 64;
const LOG_SOURCES_CACHE_TTL_MS = 5_000;
const MAX_SOURCES_CACHE_ENTRIES = 16;
const KNOWN_LOG_LEVELS: ReadonlySet<string> = new Set([
  'debug',
  'info',
  'warn',
  'error',
  'fatal',
  'trace',
  'all',
  '*',
]);

/**
 * 注册 Console 页面 REST 路由。返回注销函数（注销全部已注册路由）。
 */
export function registerConsoleRestPages(
  host: HttpHost,
  ctx: ConsoleRestCtx,
  options: ConsoleRestPagesOptions = {},
): () => void {
  const base = normalizeBase(options.apiBase ?? '/api');
  const fetchFn = options.fetchFn ?? fetch;
  const pluginRegistryUrl = options.pluginRegistryUrl ?? 'https://zhin.js.org/plugins.json';
  const npmRegistryUrl = trimTrailingSlashes(
    options.npmRegistryUrl ?? 'https://registry.npmmirror.com',
  );
  const disposers: Array<() => void> = [];
  const route: typeof host.route = (method, path, handler, meta) => {
    const dispose = host.route(method, path, handler, meta);
    disposers.push(dispose);
    return dispose;
  };

  registerLogsRoutes(route, base, ctx);
  registerMarketplaceRoutes(route, base, ctx, fetchFn, pluginRegistryUrl, npmRegistryUrl, {
    now: options.now ?? Date.now,
    homeDir: options.homeDir,
    deadlineMs: options.updateCheckDeadlineMs ?? UPDATE_CHECK_DEADLINE_MS,
  });
  registerIntrospectionRoutes(route, base, ctx, options, (entry) => host.tokenRegistry?.accessProvider?.audit?.(entry));
  registerAgentSessionRoutes(route, base, ctx);

  return () => {
    for (const dispose of disposers.splice(0)) dispose();
  };
}

// ---------------------------------------------------------------------------
// logs（legacy logs-rest-api.ts；数据源 SystemLog 模型）
// ---------------------------------------------------------------------------

function registerLogsRoutes(
  route: HttpHost['route'],
  base: string,
  ctx: ConsoleRestCtx,
): void {
  const getModel = (): LogModelLike | null => {
    const host = ctx.databaseHost;
    if (!host?.started) return null;
    try {
      const model = host.models.get('SystemLog') as LogModelLike | null | undefined;
      return model && typeof model.select === 'function' ? model : null;
    } catch {
      return null;
    }
  };
  const unavailableNote = 'SystemLog 模型不可用（Database 未启动或未注册 DatabaseLogTransport）';
  type LogSourceCount = { readonly source: string; readonly count: number };
  const sourcesCache = new Map<string, {
    readonly model: LogModelLike;
    readonly expiresAt: number;
    readonly sources: readonly LogSourceCount[];
  }>();
  const sourcesInFlight = new Map<string, {
    readonly model: LogModelLike;
    readonly promise: Promise<readonly LogSourceCount[]>;
  }>();
  let sourcesCacheEpoch = 0;
  const invalidateSourcesCache = (): void => {
    sourcesCacheEpoch += 1;
    sourcesCache.clear();
    sourcesInFlight.clear();
  };
  const aggregateSources = (
    rows: readonly LogRow[],
    filter?: (row: LogRow) => boolean,
  ): readonly LogSourceCount[] => {
    const counts = new Map<string, number>();
    for (const row of rows) {
      const name = row.source ? maskLogSecrets(row.source) : row.source;
      if (!name || (filter && !filter(row))) continue;
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return [...counts]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([sourceName, count]) => ({ source: sourceName, count }));
  };
  const sweepExpiredSourcesCache = (now: number): void => {
    for (const [key, entry] of sourcesCache) {
      if (entry.expiresAt <= now) sourcesCache.delete(key);
    }
  };
  const getCachedSources = (levelKey: string, LogModel: LogModelLike): readonly LogSourceCount[] | undefined => {
    const cached = sourcesCache.get(levelKey);
    if (!cached) return undefined;
    const now = Date.now();
    if (cached.model !== LogModel || cached.expiresAt <= now) {
      sourcesCache.delete(levelKey);
      return undefined;
    }
    // Refresh LRU order on cache hit.
    sourcesCache.delete(levelKey);
    sourcesCache.set(levelKey, cached);
    return cached.sources;
  };
  const setCachedSources = (levelKey: string, LogModel: LogModelLike, sources: readonly LogSourceCount[]): void => {
    const now = Date.now();
    sweepExpiredSourcesCache(now);
    sourcesCache.delete(levelKey);
    sourcesCache.set(levelKey, {
      model: LogModel,
      expiresAt: now + LOG_SOURCES_CACHE_TTL_MS,
      sources,
    });
    while (sourcesCache.size > MAX_SOURCES_CACHE_ENTRIES) {
      const oldestKey = sourcesCache.keys().next().value;
      if (oldestKey === undefined) break;
      sourcesCache.delete(oldestKey);
    }
  };
  const readSources = async (
    LogModel: LogModelLike,
    cacheLevelKey: string | null,
    query: string | undefined,
    baseWhere: Record<string, unknown>,
    matchesQuery: (row: LogRow) => boolean,
  ): Promise<readonly LogSourceCount[]> => {
    if (query) {
      const sourceRows = await LogModel.select('source', 'name', 'message').where(baseWhere);
      return aggregateSources(sourceRows.map(maskLogRow), matchesQuery);
    }
    if (!cacheLevelKey) {
      const sourceRows = await LogModel.select('source').where(baseWhere);
      return aggregateSources(sourceRows);
    }
    const cached = getCachedSources(cacheLevelKey, LogModel);
    if (cached) {
      return cached;
    }
    const inFlight = sourcesInFlight.get(cacheLevelKey);
    if (inFlight && inFlight.model === LogModel) {
      return inFlight.promise;
    }
    const epoch = sourcesCacheEpoch;
    const promise = (async () => {
      const sourceRows = await LogModel.select('source').where(baseWhere);
      return aggregateSources(sourceRows);
    })().then(
      (sources) => {
        if (sourcesCacheEpoch === epoch) {
          setCachedSources(cacheLevelKey, LogModel, sources);
        }
        if (sourcesInFlight.get(cacheLevelKey)?.promise === promise) {
          sourcesInFlight.delete(cacheLevelKey);
        }
        return sources;
      },
      (error) => {
        if (sourcesInFlight.get(cacheLevelKey)?.promise === promise) {
          sourcesInFlight.delete(cacheLevelKey);
        }
        throw error;
      },
    );
    sourcesInFlight.set(cacheLevelKey, { model: LogModel, promise });
    return promise;
  };

  route('GET', `${base}/logs`, async (_request, { url }) => {
    const pageSize = clampPositiveInt(parsePositiveInt(url.searchParams.get('pageSize') ?? url.searchParams.get('limit'), 100), 100, 1000);
    const requestedPage = clampPositiveInt(parsePositiveInt(url.searchParams.get('page'), 1), 1, Number.MAX_SAFE_INTEGER);
    const rawLevel = url.searchParams.get('level')?.trim() || null;
    const normalizedLevel = rawLevel ? rawLevel.toLowerCase() : null;
    const isKnownLevel = normalizedLevel !== null && KNOWN_LOG_LEVELS.has(normalizedLevel);
    const isAllLevel = normalizedLevel === null || normalizedLevel === 'all' || normalizedLevel === '*';
    const effectiveLevel = isAllLevel ? null : isKnownLevel ? normalizedLevel : rawLevel;
    const cacheLevelKey = isAllLevel ? '*' : isKnownLevel ? normalizedLevel : null;
    const source = url.searchParams.get('source')?.trim();
    const query = url.searchParams.get('q')?.trim();
    const baseWhere: Record<string, unknown> = {
      ...(effectiveLevel ? { level: effectiveLevel } : {}),
    };
    const where = { ...baseWhere, ...(source ? { source } : {}) };
    const LogModel = getModel();
    if (!LogModel) {
      return jsonResponse(200, { success: true, data: [], total: 0, page: 1, pageSize, totalPages: 1, sources: [], note: unavailableNote });
    }
    // Database $like has no portable ESCAPE contract. Keep q literal (including
    // %/_ and Unicode) and filter actual retained rows on the Host, not wildcard SQL.
    // Match the masked text: matching the stored one would let a viewer guess a secret piece by piece.
    const matchesQuery = (row: LogRow): boolean => !query || ['message', 'name', 'source']
      .some(field => String(row[field as keyof LogRow] ?? '').toLowerCase().includes(query.toLowerCase()));
    const selection = LogModel.select().where(where).orderBy('timestamp', 'DESC').orderBy('id', 'DESC');
    const queriedRows = query ? (await selection).map(maskLogRow).filter(matchesQuery) : undefined;
    const total = queriedRows?.length ?? (typeof LogModel.count === 'function'
      ? await LogModel.count(where)
      : (await LogModel.select('id').where(where)).length);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(requestedPage, totalPages);
    const offset = (page - 1) * pageSize;
    const logs = queriedRows
      ? queriedRows.slice(offset, offset + pageSize)
      : typeof selection.offset === 'function' && typeof selection.limit === 'function'
        ? await selection.offset(offset).limit(pageSize)
        : typeof selection.limit === 'function'
          ? (await selection.limit(offset + pageSize)).slice(offset, offset + pageSize)
          : (await selection).slice(offset, offset + pageSize);
    // Source counts match level/q, but exclude the selected source and page window.
    // Without a source filter a search has already loaded and masked exactly the rows to count.
    const sources = queriedRows && !source
      ? aggregateSources(queriedRows)
      : await readSources(LogModel, cacheLevelKey, query, baseWhere, matchesQuery);
    return jsonResponse(200, {
      success: true,
      data: (queriedRows ? logs : logs.map(maskLogRow)).map((log) => ({
        id: log.id,
        level: log.level,
        name: log.name,
        message: log.message,
        source: log.source,
        timestamp: log.timestamp instanceof Date ? log.timestamp.toISOString() : log.timestamp,
      })),
      total, page, pageSize, totalPages,
      sources,
    });
  }, { summary: 'List system logs', tags: ['console', 'logs'] });

  route('DELETE', `${base}/logs`, async () => {
    const denied = requireWriteScope(ctx);
    if (denied) return denied;
    const LogModel = getModel();
    if (LogModel) {
      try {
        await LogModel.delete({});
      } finally {
        invalidateSourcesCache();
      }
    }
    return jsonResponse(200, { success: true, message: '日志已清空' });
  }, { summary: 'Clear system logs', tags: ['console', 'logs'] });

  route('GET', `${base}/logs/stats`, async () => {
    const LogModel = getModel();
    if (!LogModel) {
      return jsonResponse(200, {
        success: true,
        data: {
          total: 0,
          byLevel: { info: 0, warn: 0, error: 0 },
          recentErrors: { count: 0, windowHours: RECENT_ERROR_WINDOW_HOURS },
          oldestTimestamp: null,
        },
        note: unavailableNote,
      });
    }

    // 计数走 DB 侧聚合（count）；模型未实现 count 时降级为 select('id') 只取主键列
    const countRows = async (where?: Record<string, unknown>): Promise<number> => {
      if (typeof LogModel.count === 'function') return LogModel.count(where);
      const selection = LogModel.select('id');
      const rows = await (where ? selection.where(where) : selection);
      return rows.length;
    };

    const total = await countRows();
    const levels = ['info', 'warn', 'error'];
    const levelCounts: Record<string, number> = {};

    for (const level of levels) {
      levelCounts[level] = await countRows({ level });
    }

    // #64 error-count-windows-differ: the same window as the attention item `logs.errors`, so the home
    // page and 「需要你处理」 agree on whether errors need a look; `byLevel.error` stays the all-time count.
    const since = new Date(Date.now() - RECENT_ERROR_WINDOW_HOURS * 3_600_000);
    const recentErrors = {
      count: await countRows({ level: 'error', timestamp: { $gte: since } }),
      windowHours: RECENT_ERROR_WINDOW_HOURS,
    };

    const oldestLog = await LogModel.select('timestamp')
      .orderBy('timestamp', 'ASC')
      .limit(1);
    const oldestTimestamp =
      oldestLog.length > 0
        ? oldestLog[0].timestamp instanceof Date
          ? oldestLog[0].timestamp.toISOString()
          : (oldestLog[0].timestamp ?? null)
        : null;

    return jsonResponse(200, {
      success: true,
      data: { total, byLevel: levelCounts, recentErrors, oldestTimestamp },
    });
  }, { summary: 'System log stats', tags: ['console', 'logs'] });

  route('POST', `${base}/logs/cleanup`, async (request) => {
    const denied = requireWriteScope(ctx);
    if (denied) return denied;
    const LogModel = getModel();
    if (!LogModel) {
      return jsonResponse(200, {
        success: true,
        message: '已清理 0 条日志',
        deletedCount: 0,
        note: unavailableNote,
      });
    }

    const body = (await readJsonBody(request) ?? {}) as {
      days?: number;
      maxRecords?: number;
    };
    const { days, maxRecords } = body;
    let deletedCount = 0;

    try {
      if (days && typeof days === 'number' && days > 0) {
        const cutoffDate = new Date();
        cutoffDate.setDate(cutoffDate.getDate() - days);
        const deleted = await LogModel.delete({ timestamp: { $lt: cutoffDate } });
        deletedCount += typeof deleted === 'number' ? deleted : (deleted as unknown[] | undefined)?.length || 0;
      }

      if (maxRecords && typeof maxRecords === 'number' && maxRecords > 0) {
        const totalLogs = await LogModel.select();
        if (totalLogs.length > maxRecords) {
          const excessCount = totalLogs.length - maxRecords;
          const oldestLogs = await LogModel.select('id', 'timestamp')
            .orderBy('timestamp', 'ASC')
            .limit(excessCount);
          const idsToDelete = oldestLogs.map((log) => log.id);

          if (idsToDelete.length > 0) {
            const deleted = await LogModel.delete({ id: { $in: idsToDelete } });
            deletedCount += typeof deleted === 'number' ? deleted : (deleted as unknown[] | undefined)?.length || 0;
          }
        }
      }
    } finally {
      invalidateSourcesCache();
    }

    return jsonResponse(200, {
      success: true,
      message: `已清理 ${deletedCount} 条日志`,
      deletedCount,
    });
  }, { summary: 'Cleanup old system logs', tags: ['console', 'logs'] });
}

/** Locale-keyed texts from an untrusted registry entry (reuses the published-manifest reader). */
function localizedTextOf(value: unknown): PluginLocalizedText | undefined {
  return readPluginMarketplaceMetadata({ metadata: { displayNameI18n: value } }).displayNameI18n;
}

// ---------------------------------------------------------------------------
// marketplace（legacy marketplace-rest-api.ts；plugins.json + npmmirror）
// ---------------------------------------------------------------------------

function registerMarketplaceRoutes(
  route: HttpHost['route'],
  base: string,
  ctx: ConsoleRestCtx,
  fetchFn: typeof fetch,
  pluginRegistryUrl: string,
  npmRegistryUrl: string,
  updateCheck: { readonly now: () => number; readonly homeDir?: string; readonly deadlineMs: number },
): void {
  const { now } = updateCheck;
  const registry = new MarketplaceRegistry({
    fetchFn,
    url: pluginRegistryUrl,
    ttlMs: PLUGINS_CACHE_TTL,
  });

  // The detail route is unauthenticated: cache the projected packument so repeated
  // requests cannot be used to hammer the npm registry.
  const details = new MarketplaceDetailCache<Record<string, unknown>>({
    ttlMs: PACKAGE_DETAIL_CACHE_TTL,
    maxEntries: PACKAGE_DETAIL_CACHE_MAX_ENTRIES,
    load: async (pkgName) => {
      const metaResp = await fetchFn(
        `${npmRegistryUrl}/${encodeURIComponent(pkgName)}`,
        { signal: AbortSignal.timeout(30_000) },
      );
      if (!metaResp.ok) throw new Error(`Package not found: ${metaResp.status}`);
      const meta = (await metaResp.json()) as Record<string, unknown>;
      const latest = (meta['dist-tags'] as Record<string, string> | undefined)?.latest;
      const versions = meta.versions as Record<string, Record<string, unknown>> | undefined;
      const latestInfo = latest && versions ? versions[latest] : undefined;
      const time = meta.time as Record<string, string> | undefined;
      // Marketplace fields come from the published manifest (`zhin.metadata`); the author is the
      // package's author / maintainers, never the publishing account (`_npmUser`, a release bot).
      const market = readPluginMarketplaceMetadata(latestInfo?.zhin);
      return {
        name: meta.name,
        version: latest,
        ...(market.displayName ? { displayName: market.displayName } : {}),
        ...(market.displayNameI18n ? { displayNameI18n: market.displayNameI18n } : {}),
        ...(market.descriptionI18n ? { descriptionI18n: market.descriptionI18n } : {}),
        ...(market.category ? { category: market.category } : {}),
        description: (latestInfo?.description as string | undefined) || meta.description || '',
        readme: meta.readme || '',
        license: meta.license || latestInfo?.license || '',
        homepage: meta.homepage || latestInfo?.homepage || '',
        repository:
          (meta.repository as { url?: string } | undefined)?.url ||
          (latestInfo?.repository as { url?: string } | undefined)?.url ||
          '',
        author: packageAuthorName(latestInfo ?? {}) ?? packageAuthorName(meta) ?? '',
        keywords: informativeKeywords(latestInfo?.keywords),
        engines: latestInfo?.engines || {},
        peerDependencies: latestInfo?.peerDependencies || {},
        versions: Object.keys(versions || {}),
        lastPublish: (latest && time?.[latest]) || '',
      };
    },
  });

  route('GET', '/pub/marketplace/search', async (_request, { url }) => {
    const q = url.searchParams.get('q') ?? url.searchParams.get('keyword') ?? '';
    const pageNum = Math.max(1, parseInt(url.searchParams.get('page') ?? '1', 10) || 1);
    const pageSize = Math.min(
      100,
      Math.max(1, parseInt(url.searchParams.get('size') ?? url.searchParams.get('limit') ?? '20', 10) || 20),
    );
    const rawCategory = url.searchParams.get('category') || undefined;
    const category = rawCategory === undefined ? undefined : normalizePluginCategory(rawCategory) ?? rawCategory;
    const official = url.searchParams.get('official') ?? undefined;
    // Absent: untranslated names; an unsupported or repeated `locale` is a 400 like every Console route.
    const locale = url.searchParams.has('locale') ? queryLocale(url.searchParams) : undefined;
    if (!locale && url.searchParams.has('locale')) return invalidLocaleResponse();
    const searchKeyword = q.trim().toLowerCase();

    try {
      const allPlugins = (await registry.list()) as readonly Record<string, unknown>[];
      let plugins = allPlugins.map((p) => {
        const displayNameI18n = localizedTextOf(p.displayNameI18n);
        const descriptionI18n = localizedTextOf(p.descriptionI18n);
        const displayName = typeof p.displayName === 'string' ? p.displayName : '';
        const description = typeof p.description === 'string' ? p.description : '';
        return {
        name: p.name,
        // `locale` resolves the display texts for the caller; translations stay available either way.
        displayName: locale ? pickLocalizedText(displayNameI18n, locale, displayName) ?? '' : displayName,
        ...(displayNameI18n ? { displayNameI18n } : {}),
        version: p.version || '',
        description: locale ? pickLocalizedText(descriptionI18n, locale, description) ?? '' : description,
        ...(descriptionI18n ? { descriptionI18n } : {}),
        author: p.author || '',
        isOfficial: typeof p.name === 'string' && /^@zhin\.js\/[a-z0-9][a-z0-9._-]*$/.test(p.name),
        official: typeof p.name === 'string' && /^@zhin\.js\/[a-z0-9][a-z0-9._-]*$/.test(p.name),
        category: normalizePluginCategory(p.category) ?? 'utility',
        keywords: informativeKeywords(p.tags),
        npm: p.npm || `https://www.npmjs.com/package/${p.name}`,
        date: p.lastUpdate || '',
        downloads: p.downloads || { weekly: 0, monthly: 0 },
        readme: p.readme || '',
        license: p.license || '',
        };
      });

      if (searchKeyword) {
        plugins = plugins.filter((p) => {
          const haystack = [
            p.name, p.displayName, p.description,
            ...Object.values(p.displayNameI18n ?? {}), ...Object.values(p.descriptionI18n ?? {}),
            ...p.keywords,
          ]
            .join(' ')
            .toLowerCase();
          return haystack.includes(searchKeyword);
        });
      }
      if (category) plugins = plugins.filter((p) => p.category === category);
      if (official === 'true') plugins = plugins.filter((p) => p.official);
      if (official === 'false') plugins = plugins.filter((p) => !p.official);

      const total = plugins.length;
      const start = (pageNum - 1) * pageSize;
      const items = plugins.slice(start, start + pageSize);
      return jsonResponse(200, {
        success: true,
        data: items,
        total,
        page: pageNum,
        size: pageSize,
      });
    } catch (err) {
      logInternalError('marketplace_search_failed', err);
      return jsonResponse(502, {
        success: false,
        error: 'Search failed',
      });
    }
  }, { summary: 'Search plugin marketplace', tags: ['pub', 'marketplace'] });

  route('GET', '/pub/marketplace/detail/*', async (_request, { url }) => {
    const prefix = '/pub/marketplace/detail/';
    const rawName = url.pathname.startsWith(prefix)
      ? url.pathname.slice(prefix.length).replace(/\/+$/u, '')
      : '';
    if (!rawName) {
      return jsonResponse(404, { success: false, error: 'Package name is required' });
    }
    const pkgName = decodePathParam(rawName);
    if (!isValidNpmPackageName(pkgName)) {
      return jsonResponse(400, { success: false, error: 'Invalid package name' });
    }
    try {
      let cachedDownloads = { weekly: 0, monthly: 0 };
      try {
        const registryPlugins = (await registry.list()) as readonly {
          name?: string;
          downloads?: unknown;
        }[];
        const cached = registryPlugins.find((p) => p.name === pkgName);
        if (cached?.downloads && typeof cached.downloads === 'object') {
          cachedDownloads = cached.downloads as { weekly: number; monthly: number };
        }
      } catch {
        /* ignore cache miss */
      }

      const detail = await details.get(pkgName);
      return jsonResponse(200, {
        success: true,
        data: { ...detail, downloads: cachedDownloads },
      });
    } catch (err) {
      logInternalError('marketplace_detail_failed', err);
      return jsonResponse(502, {
        success: false,
        error: 'Detail fetch failed',
      });
    }
  }, { summary: 'Plugin marketplace detail', tags: ['pub', 'marketplace'] });

  /**
   * Installed plugin packages with the registry's `latest` dist-tag (#1250 release-cooldown-invisible:
   * plugins declared in `zhin.config` were missing, so the Console showed the installed version as
   * the registry's latest). Only dependencies declared with a registry semver range are looked up
   * or a dist-tag (never `workspace:` / `link:` / `file:` / `catalog:` / git / `npm:` aliases), and
   * packages `.npmrc` sends to another registry are skipped — a scope's `@scope:registry=`, and for
   * unscoped names the default `registry=`: their names never reach the public registry and a
   * same-named public package is never shown as their latest. At most
   * {@link UPDATE_CHECK_CONCURRENCY} lookups run at a time, and the check answers with what it has
   * after {@link UPDATE_CHECK_DEADLINE_MS}.
   *
   * An item whose `latest` is higher than `current`, younger than the project's pnpm release
   * cooldown and not in `minimumReleaseAgeExclude` carries `releaseCooldown` — `{ publishedAt,
   * availableAt, minimumReleaseAge }` (ISO times, minutes): pnpm keeps installing the previous
   * release until `availableAt` unless `zhin migrate` excludes it. Optional: older Hosts never send it.
   * The publication time comes from the `/latest` manifest's `publish_time` (npmmirror); only a
   * registry without it costs one more request (the full document, cached with the detail route).
   */
  route('GET', `${base}/marketplace/updates`, async () => {
    try {
      const deadline = Date.now() + updateCheck.deadlineMs;
      const installed = await listInstalledPluginPackages(ctx.projectRoot, npmRegistryUrl, userNpmrcPath(updateCheck.homeDir));
      if (!installed.length) {
        return jsonResponse(200, { success: true, data: [] });
      }
      const cooldown = readProjectReleaseCooldown(ctx.projectRoot);
      const updates = await mapLimitedUntil(installed, UPDATE_CHECK_CONCURRENCY, deadline, async ({ name, current }) => {
        try {
          const resp = await fetchFn(
            `${npmRegistryUrl}/${encodeURIComponent(name)}/latest`,
            { signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())) },
          );
          if (!resp.ok) return null;
          const pkg = (await resp.json()) as { version?: string; description?: string; publish_time?: unknown };
          const latest = typeof pkg.version === 'string' ? pkg.version : undefined;
          const behind = Boolean(current && latest && (compareReleaseVersions(latest, current) ?? 0) > 0);
          const marker = behind && cooldown.minutes > 0 && !isReleaseExcluded(cooldown.excludes, name, latest!)
            ? await releaseCooldownOf(cooldown.minutes, now(), async () => {
              if (typeof pkg.publish_time === 'number' && Number.isFinite(pkg.publish_time)) return new Date(pkg.publish_time).toISOString();
              const detail = await details.get(name);
              return detail.version === latest && typeof detail.lastPublish === 'string' ? detail.lastPublish : undefined;
            })
            : undefined;
          return {
            name,
            latest,
            description: pkg.description || '',
            // 本地已装版本对照：读不到 package.json 时省略该字段。
            ...(current ? { current } : {}),
            ...(marker ? { releaseCooldown: marker } : {}),
          };
        } catch {
          return null;
        }
      });
      return jsonResponse(200, { success: true, data: updates.filter(Boolean) });
    } catch (err) {
      logInternalError('marketplace_updates_failed', err);
      return jsonResponse(500, {
        success: false,
        error: 'Update check failed',
      });
    }
  }, { summary: 'Check installed plugin updates', tags: ['console', 'marketplace'] });
}

/** Parallel registry lookups of `/marketplace/updates`. */
const UPDATE_CHECK_CONCURRENCY = 4;
/** Whole-check deadline of `/marketplace/updates`. */
const UPDATE_CHECK_DEADLINE_MS = 15_000;

/**
 * Runs `task` over `items` with at most `limit` at a time, keeping the order. At `deadline`
 * (epoch ms) no further task starts and the results finished so far are returned (unfinished
 * ones are `undefined`).
 */
async function mapLimitedUntil<T, R>(
  items: readonly T[],
  limit: number,
  deadline: number,
  task: (item: T) => Promise<R>,
): Promise<Array<R | undefined>> {
  const results: Array<R | undefined> = new Array(items.length).fill(undefined);
  let next = 0;
  let stopped = false;
  const workers = Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (!stopped && next < items.length) {
      const index = next++;
      const value = await task(items[index]!);
      if (!stopped) results[index] = value;
    }
  }));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<void>((resolve) => { timer = setTimeout(resolve, Math.max(0, deadline - Date.now())); });
  try {
    await Promise.race([workers, expired]);
  } finally {
    stopped = true;
    clearTimeout(timer);
  }
  return [...results];
}

/**
 * A dependency specifier the public registry resolves: a semver range or version (`^1.2.0`,
 * `~1.2`, `1.2.3`, `>=1 <2`, `*`). Protocols (`workspace:`, `link:`, `file:`, `catalog:`, `npm:`
 * aliases, `git+…`, URLs), GitHub shorthands and dist-tags are not.
 */
function isRegistryRangeSpecifier(spec: string): boolean {
  const value = spec.trim();
  if (!value || /[:/#]/u.test(value)) return false;
  if (/^[A-Za-z][\w.-]*$/u.test(value) && !/^[xX]$/u.test(value)) return true; // dist-tag (`latest`, `next`)
  return /^[\s^~<>=|]*(?:v?\d|[*xX])/u.test(value) && /^[\w\s.*^~<>=|+-]+$/u.test(value);
}

/** Public registries that serve the same packages (a mirror is not a private source). */
const PUBLIC_REGISTRY_HOSTS = new Set(['registry.npmjs.org', 'registry.npmmirror.com', 'registry.npm.taobao.org', 'registry.yarnpkg.com']);

/**
 * A registry URL for comparison: unquoted, lower-case, without trailing slashes; any public
 * registry (npmjs and its well-known mirrors) compares as `public`.
 */
function normalizeRegistryUrl(url: string): string {
  const value = trimTrailingSlashes(url.trim().replace(/^['"]|['"]$/gu, '').toLowerCase());
  try {
    if (PUBLIC_REGISTRY_HOSTS.has(new URL(value).hostname)) return 'public';
  } catch {
    // not a URL — compared as written
  }
  return value;
}

/** The user `.npmrc`: `<homeDir>/.npmrc` when injected, else npm's user config setting, else `~/.npmrc`. */
function userNpmrcPath(homeDir: string | undefined): string {
  if (homeDir !== undefined) return join(homeDir, '.npmrc');
  const configured = process.env.NPM_CONFIG_USERCONFIG ?? process.env.npm_config_userconfig;
  return configured && configured.trim() ? configured.trim() : join(homedir(), '.npmrc');
}

/**
 * The `registry=` (key `''`) and `@scope:registry=` entries of the user's and the project's
 * `.npmrc` (the project wins), normalized with {@link normalizeRegistryUrl}. The global npmrc and
 * `npm_config_registry` in the environment are not read.
 */
async function npmrcRegistries(projectRoot: string, userNpmrc: string): Promise<Map<string, string>> {
  const registries = new Map<string, string>();
  for (const file of [userNpmrc, join(projectRoot, '.npmrc')]) {
    let text: string;
    try { text = await readFile(file, 'utf8'); } catch { continue; }
    for (const line of text.split(/\r?\n/u)) {
      const match = /^\s*(?:(@[a-z0-9][a-z0-9._~-]*):)?registry\s*=\s*(\S+)/iu.exec(line);
      if (match) registries.set(match[1]?.toLowerCase() ?? '', normalizeRegistryUrl(match[2]!));
    }
  }
  return registries;
}

/** One installed manifest: its version and whether it is a Zhin plugin (`zhin.type: "plugin"`). */
async function readInstalledManifest(projectRoot: string, name: string): Promise<{ version?: string; plugin: boolean } | undefined> {
  try {
    const installed = JSON.parse(
      await readFile(join(projectRoot, 'node_modules', name, 'package.json'), 'utf8'),
    ) as { version?: unknown; zhin?: { type?: unknown } };
    return {
      ...(typeof installed.version === 'string' ? { version: installed.version } : {}),
      plugin: installed.zhin?.type === 'plugin',
    };
  } catch {
    return undefined;
  }
}

/**
 * 本地已装插件包：projectRoot/package.json 中以 registry semver 范围或 dist-tag 声明、已安装的 Zhin 插件依赖
 * （`zhin.type: "plugin"`，即 `zhin install` / Console 安装并在 zhin.config 中声明的插件），以及旧式
 * `zhin.plugins`（{package, instanceKey}[]，同名依赖若不是 registry 范围则剔除）；按包名去重。
 * `.npmrc`（用户目录与项目）把它指向别的 registry（私有源）的包不查询公共 registry：有 scope 的看
 * `@scope:registry=`，没有则看默认 `registry=`；npmjs 与常见公共镜像视为同一来源。版本读
 * `node_modules/<pkg>/package.json`（读不到则省略）。
 */
async function listInstalledPluginPackages(
  projectRoot: string,
  npmRegistryUrl: string,
  userNpmrc: string,
): Promise<Array<{ name: string; current?: string }>> {
  const legacy = new Set<string>();
  const dependencies = new Map<string, string>();
  try {
    const pkg = JSON.parse(await readFile(join(projectRoot, 'package.json'), 'utf8')) as Record<string, unknown> & {
      readonly zhin?: { readonly plugins?: unknown };
    };
    const list = pkg.zhin?.plugins;
    if (Array.isArray(list)) {
      for (const item of list) {
        if (typeof item === 'string' && item) {
          legacy.add(item);
        } else if (item && typeof item === 'object') {
          const entry = (item as { package?: unknown }).package;
          if (typeof entry === 'string' && entry) legacy.add(entry);
        }
      }
    }
    for (const field of ['dependencies', 'optionalDependencies', 'devDependencies']) {
      const entries = pkg[field];
      if (!entries || typeof entries !== 'object' || Array.isArray(entries)) continue;
      for (const [name, spec] of Object.entries(entries as Record<string, unknown>)) {
        if (typeof spec === 'string' && !dependencies.has(name)) dependencies.set(name, spec);
      }
    }
  } catch {
    // 无 package.json 或格式不符 — 返回空列表
  }
  const registries = await npmrcRegistries(projectRoot, userNpmrc);
  const registry = normalizeRegistryUrl(npmRegistryUrl);
  const names = [...new Set([...legacy, ...dependencies.keys()])].filter((name) => {
    if (!isValidNpmPackageName(name)) return false;
    const spec = dependencies.get(name);
    if (spec !== undefined && !isRegistryRangeSpecifier(spec)) return false;
    if (spec === undefined && !legacy.has(name)) return false;
    const scope = name.startsWith('@') ? name.slice(0, name.indexOf('/')).toLowerCase() : undefined;
    const source = registries.get(scope ?? '') ?? (scope ? registries.get('') : undefined);
    return source === undefined || source === registry;
  });
  const found = await Promise.all(names.map(async (name) => {
    const manifest = await readInstalledManifest(projectRoot, name);
    // A dependency counts only when its installed manifest says it is a plugin; legacy entries always.
    if (!legacy.has(name) && !manifest?.plugin) return undefined;
    return manifest?.version ? { name, current: manifest.version } : { name };
  }));
  return found.filter((item): item is { name: string; current?: string } => item !== undefined);
}

/** The `releaseCooldown` marker when the release was published less than `minutes` ago. */
async function releaseCooldownOf(
  minutes: number,
  now: number,
  publishedAt: () => Promise<string | undefined>,
): Promise<{ publishedAt: string; availableAt: string; minimumReleaseAge: number } | undefined> {
  let published: string | undefined;
  try { published = await publishedAt(); } catch { return undefined; }
  const at = published ? Date.parse(published) : Number.NaN;
  if (!published || !Number.isFinite(at) || now - at >= minutes * 60_000) return undefined;
  return { publishedAt: new Date(at).toISOString(), availableAt: new Date(at + minutes * 60_000).toISOString(), minimumReleaseAge: minutes };
}
