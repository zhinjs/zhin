import { warn } from '@zhin.js/logger';
import type { PluginId } from './identity.js';
import {
  OwnerScopedResourceHost,
  formatPluginTableName,
  legacyPluginTableName,
  stripPluginOwnerRootSegments,
} from './owner-scoped-resource-host.js';
import { createRootPrivateToken, createToken, scopeSetupFinalizer } from './token.js';
import { PluginStateStore, type PersistentStatePort } from './persistent-state.js';
import { generationAdmissionBinder, generationAdmissionSource, type GenerationAdmissionGate } from './admission.js';
import { OwnerOperation } from './owner-operation.js';

export interface DatabaseHostSelection {
  where(query: Record<string, unknown>): DatabaseHostSelection;
  orderBy(field: string, direction?: 'ASC' | 'DESC'): DatabaseHostSelection;
  limit(count: number): DatabaseHostSelection;
  then<TResult1 = Record<string, unknown>[], TResult2 = never>(
    onfulfilled?: ((value: Record<string, unknown>[]) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2>;
}

/** Fixed-table read-only grouped aggregates; no SQL, joins or table selection. */
export interface DatabaseHostAggregation extends PromiseLike<Record<string, unknown>[]> {
  min(field: string, alias?: string): DatabaseHostAggregation;
  max(field: string, alias?: string): DatabaseHostAggregation;
  /** Totals of integer columns; PostgreSQL and MySQL drivers may return them as strings. */
  sum(field: string, alias?: string): DatabaseHostAggregation;
  groupBy(...fields: string[]): DatabaseHostAggregation;
  where(query: Record<string, unknown>): DatabaseHostAggregation;
}

/**
 * select() 需要显式列名：'*' 在 SQL 方言里会被当成字面列名（no such column: "*"），
 * 类型层直接拒绝；运行时另有可读报错兜底（见 Host 实现）。
 */
type SelectFields<Fields extends readonly string[]> = {
  [K in keyof Fields]: Fields[K] extends '*' ? never : Fields[K];
};

/**
 * Minimal model surface shared by lottery / rss / group-suite memory stores
 * and the Host-backed `@zhin.js/database` adapter.
 */
export interface DatabaseHostModel {
  /** Optional SQL capability; lightweight and transaction models may omit it. */
  aggregate?(): DatabaseHostAggregation;
  select<Fields extends string[]>(...fields: SelectFields<Fields>): DatabaseHostSelection;
  insert(row: Record<string, unknown>): Promise<unknown>;
  delete(): { where(query: Record<string, unknown>): Promise<unknown> };
  update(patch: Record<string, unknown>): {
    where(query: Record<string, unknown>): Promise<unknown>;
  };
  /**
   * DB 侧计数（聚合下推，避免为计数整表加载）。
   * 可选：轻量 test/memory host 可不实现，调用方降级为 select 计数。
   */
  count?(where?: Record<string, unknown>): Promise<number>;
}

/** Callback-scoped transaction models; no raw SQL or administration access. */
export interface DatabaseHostTransaction {
  model(name: string): DatabaseHostModel;
}

export type DatabaseHostType = 'related' | 'document' | 'keyvalue';

export interface DatabaseHostTable {
  readonly name: string;
  readonly columns?: Readonly<Record<string, unknown>>;
  /** A physical table no code declared (created from the Console or left by a removed plugin). */
  readonly discovered?: boolean;
  /** One of zhin's own tables (AI accounts, schedules, chat roles …): the Console reads it but never changes it. */
  readonly system?: boolean;
}

/** Explicit, additive upgrades applied before SQL models become available. */
export interface DatabaseTableOptions {
  /** Names from this table's definition. Existing columns and data remain untouched. */
  readonly addColumns?: readonly string[];
}

export interface DatabaseHostSelectResult {
  readonly rows: readonly unknown[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
  /** The ordering the Host applied (absent: unordered, or a Host without server-side sort). */
  readonly orderBy?: DatabaseHostOrderBy;
}

/** Server-side ordering of a Console `db:select`. */
export interface DatabaseHostOrderBy {
  readonly column: string;
  readonly direction: 'asc' | 'desc';
}

/**
 * What the Console database port supports beyond the base CRUD surface; a Host that reports no
 * capabilities supports none of these (older Hosts), and the Console falls back accordingly.
 */
export interface DatabaseHostConsoleCapabilities {
  /** `db:select` honours `orderBy` across the whole table. */
  readonly sort: boolean;
  /** `where` operators `db:select` accepts per column (`$eq`, `$ne`, `$gt`, …). */
  readonly filterOperators: readonly string[];
  /** `db:query` (read-only) and `db:execute` (write); both need `ops.database.schema`. */
  readonly sql: boolean;
  /** `db:schema:*` structured schema editor. */
  readonly schema: boolean;
  /** Why `sql` / `schema` are unavailable (non-relational dialect; also repeats `sqlReason`). */
  readonly reason?: string;
  /**
   * Why raw SQL (`sql`) is off while the schema editor may still work: no restricted account on
   * PostgreSQL / MySQL (`zhin db console-role`), a failed account probe, or a server that reads
   * SQL text differently from the Console (ADR 0059 §4).
   */
  readonly sqlReason?: string;
  /**
   * Machine-readable kind of `sqlReason`: `console-role-missing` (no `database.console`),
   * `console-role-invalid` (the account cannot log in or holds too much), `text-compatibility`
   * (the server reads SQL text differently), `sqlite-isolation` (in-memory SQLite).
   */
  readonly sqlReasonCode?: 'console-role-missing' | 'console-role-invalid' | 'text-compatibility' | 'sqlite-isolation';
  /**
   * What keeps raw SQL away from the gateway's data (ADR 0059): `separate-store` (SQLite — the
   * accounts are in `.zhin/gateway.db`, which this connection cannot ATTACH) or
   * `restricted-credential` (PostgreSQL / MySQL — raw SQL logs in as a restricted account).
   */
  readonly sqlIsolation?: 'separate-store' | 'restricted-credential';
}

export interface DatabaseHostQueryResult {
  readonly columns: readonly string[];
  readonly rows: readonly Record<string, unknown>[];
  readonly rowCount: number;
  /** More rows existed than the cap; only the first `rows.length` are returned. */
  readonly truncated: boolean;
  readonly durationMs: number;
}

export interface DatabaseHostExecuteResult {
  readonly statements: readonly {
    readonly sql: string;
    /** Rows changed (DML) when the driver reports it. */
    readonly affected?: number;
    /** Rows returned (statements with a result set). */
    readonly rows?: number;
  }[];
  /** True when the run was rolled back on purpose (`dryRun`). */
  readonly dryRun: boolean;
  /** The dry run could not be rolled back safely for these statements, so it did not run them. */
  readonly estimateUnavailable?: boolean;
  readonly durationMs: number;
}

export type DatabaseHostColumnType = 'text' | 'integer' | 'bigint' | 'float' | 'boolean' | 'date' | 'json';

export interface DatabaseHostColumnSpec {
  readonly name: string;
  readonly type: DatabaseHostColumnType;
  readonly nullable?: boolean;
  readonly default?: string | number | boolean | null;
  readonly primary?: boolean;
  readonly autoIncrement?: boolean;
  /** Bounded text only: compare and group byte for byte (MySQL ignores case and accents otherwise). */
  readonly exact?: boolean;
  readonly unique?: boolean;
  readonly length?: number;
}

export type DatabaseHostSchemaChange =
  | { readonly kind: 'create-table'; readonly table: string; readonly columns: readonly DatabaseHostColumnSpec[] }
  | { readonly kind: 'add-column'; readonly table: string; readonly column: DatabaseHostColumnSpec }
  | { readonly kind: 'rename-column'; readonly table: string; readonly column: string; readonly to: string }
  | { readonly kind: 'drop-column'; readonly table: string; readonly column: string }
  | {
    readonly kind: 'alter-column'; readonly table: string; readonly column: string;
    readonly type?: DatabaseHostColumnType; readonly nullable?: boolean;
    readonly default?: string | number | boolean | null; readonly dropDefault?: boolean;
  }
  | { readonly kind: 'create-index'; readonly table: string; readonly name: string; readonly columns: readonly string[]; readonly unique?: boolean }
  | { readonly kind: 'drop-index'; readonly table: string; readonly name: string };

export interface DatabaseHostSchemaPlan {
  readonly change: DatabaseHostSchemaChange;
  /** The exact DDL `applySchema` runs. */
  readonly statements: readonly string[];
  /** Loses data or an object: apply needs `confirm`. */
  readonly destructive: boolean;
  /** Name the operator must type to apply a destructive change. */
  readonly confirm?: string;
  /** Stable warning codes (`data_loss`, `type_change_may_fail`, …). */
  readonly warnings: readonly string[];
}

export interface DatabaseHostTableSchema {
  readonly table: string;
  readonly columns: readonly {
    readonly name: string;
    /** Zhin column type (best effort for physical types). */
    readonly type: string;
    readonly nativeType: string;
    readonly nullable: boolean;
    readonly primary: boolean;
    readonly defaultSql?: string;
  }[];
  readonly indexes: readonly {
    readonly name: string;
    readonly columns: readonly string[];
    readonly unique: boolean;
    readonly primary: boolean;
  }[];
}

/** Root-only database administration surface used by Console RPC. */
export interface DatabaseHostConsole {
  info(): {
    readonly dialect: string;
    readonly type: DatabaseHostType;
    /** SQLite file base name or the configured database name, for the page title (no path, no host). */
    readonly name?: string;
    readonly tables: readonly string[];
    readonly connected: boolean;
    readonly capabilities?: DatabaseHostConsoleCapabilities;
  };
  tables(): readonly DatabaseHostTable[];
  select(
    table: string,
    page: number,
    pageSize: number,
    where?: Record<string, unknown>,
    orderBy?: DatabaseHostOrderBy,
  ): Promise<DatabaseHostSelectResult>;
  /** One read statement (`ops.database.schema`) in a read-only transaction, capped at `maxRows`. */
  query?(sql: string, options?: { readonly maxRows?: number; readonly timeoutMs?: number }): Promise<DatabaseHostQueryResult>;
  /** SQL text with literal values replaced by `'…'` (audit log), lexed by the dialect. */
  redactSql?(sql: string): string;
  /** Write statements (`ops.database.schema`); `dryRun` runs them in a transaction and rolls back. */
  execute?(sql: string, options?: { readonly dryRun?: boolean; readonly timeoutMs?: number }): Promise<DatabaseHostExecuteResult>;
  describe?(table: string): Promise<DatabaseHostTableSchema>;
  previewSchema?(change: unknown): Promise<DatabaseHostSchemaPlan>;
  /** Re-plans `change` and runs it; destructive plans need `confirm` equal to `plan.confirm`. */
  applySchema?(change: unknown, confirm?: string): Promise<DatabaseHostSchemaPlan>;
  insert(table: string, row: Record<string, unknown>): Promise<void>;
  update(
    table: string,
    row: Record<string, unknown>,
    where: Record<string, unknown>,
  ): Promise<unknown>;
  delete(table: string, where: Record<string, unknown>): Promise<unknown>;
  dropTable(table: string): Promise<void>;
  kvGet(table: string, key: string): Promise<unknown>;
  kvSet(table: string, key: string, value: unknown, ttl?: number): Promise<void>;
  kvDelete(table: string, key: string): Promise<void>;
  kvEntries(table: string): Promise<readonly { key: string; value: unknown }[]>;
}

/**
 * Thin Host Resource for Plugin Runtime persistence.
 * Plugins call `define` during `setup()`; Host starts the dialect on generation
 * `activateNext` so models are available before commands / cron run.
 */
export interface DatabaseHost {
  /** Small-object persistence with database-level compare-and-swap. */
  readonly state?: PersistentStatePort;
  readonly dialect: string;
  readonly started: boolean;
  /** Register a table schema before `start` (column defs match `@zhin.js/database`). */
  define(name: string, definition: Record<string, unknown>, options?: DatabaseTableOptions): void;
  /** Optional: record a legacy physical table name to rename from on `start()`. */
  registerTableMigration?(legacyName: string, cleanName: string): void;
  /** Names of tables registered via `define` (Console `db:tables`). */
  tables(): readonly string[];
  models: {
    get(name: string): DatabaseHostModel | undefined;
  };
  /** Atomic SQL operations. The callback must await all operations before returning. */
  transaction?<T>(callback: (transaction: DatabaseHostTransaction) => Promise<T>): Promise<T>;
  /** Root-only management port; absent on lightweight test/memory hosts. */
  readonly console?: DatabaseHostConsole;
  /**
   * Raw `@zhin.js/database` registry (full `create` / `select` API).
   * Available after `start()` — used by Agent Host ADR 0009 persistence.
   */
  getRawDatabase(): { models?: Map<string, unknown> } | undefined;
  start(): Promise<void>;
  stop(): Promise<void>;
}

/**
 * Persistence surface visible to a plugin. Names are logical to the owner;
 * the Runtime maps them to private physical table names before they reach the
 * process-wide DatabaseHost.
 */
/**
 * Maps a plugin's logical resource name to its process-wide physical name.
 * Every owner, including the root plugin, uses the same private namespace.
 */
export function qualifyPluginResourceName(owner: PluginId, name: string): string {
  return formatPluginTableName(owner, name);
}

const reportedTruncatedColumns = new Set<string>();

/**
 * Account and conversation ids may contain a NUL character. SQLite stores such a text but reads it
 * back cut off at the NUL, and PostgreSQL refuses it, so a plugin that uses an id as its own key
 * silently finds nothing. Said once per column; the value itself is not logged.
 */
function warnTruncatedText(owner: PluginId, table: string, row: Record<string, unknown>): void {
  for (const [column, value] of Object.entries(row)) {
    if (typeof value !== 'string' || !value.includes('\0')) continue;
    const key = `${owner}\0${table}\0${column}`;
    if (reportedTruncatedColumns.has(key)) continue;
    reportedTruncatedColumns.add(key);
    warn(`${owner}: a value written to ${table}.${column} contains a NUL character, as account and conversation ids may. `
      + 'SQLite reads it back cut off there and PostgreSQL refuses it; store encodeStorageIdentity(id) from zhin.js instead.');
  }
}

/** Owner-bound persistence facade without Console administration or raw DB access. */
export class PluginDatabaseHost extends OwnerScopedResourceHost {
  readonly models: { get(name: string): DatabaseHostModel | undefined };

  readonly #host: DatabaseHost;
  readonly #admission?: GenerationAdmissionGate;
  readonly #operation: OwnerOperation;
  readonly #owned: Map<string, string>;

  constructor(
    owner: PluginId,
    host: DatabaseHost,
    admission?: GenerationAdmissionGate,
    owned: Map<string, string> = new Map(),
  ) {
    super(owner);
    this.#host = host;
    this.#admission = admission;
    this.#operation = new OwnerOperation(admission, 'Database');
    this.#owned = owned;
    this.models = Object.freeze({ get: (name: string) => this.#operation.setup(() => {
      const model = this.#host.models.get(this.qualify(name));
      return model ? this.#bindModel(name, model) : undefined;
    }) });
  }

  protected override qualify(name: string): string {
    return formatPluginTableName(super.owner, name);
  }

  protected override unqualify(name: string): string | undefined {
    const recorded = this.#owned.get(name);
    if (recorded !== undefined) return recorded;
    const segments = stripPluginOwnerRootSegments(super.owner);
    if (segments.length === 0) {
      return name.includes('__') ? undefined : name;
    }
    const ownerSlug = segments.map((segment) => segment.replace(/[^a-zA-Z0-9]/g, '_')).join('__');
    const doublePrefix = `${ownerSlug}__`;
    if (name.startsWith(doublePrefix)) {
      const logical = name.slice(doublePrefix.length);
      return logical && !logical.includes('__') ? logical : undefined;
    }
    if (name.startsWith(`${ownerSlug}_`) && !name.includes('__')) {
      return name;
    }
    return undefined;
  }

  get state(): PluginStateStore {
    if (!this.#host.state) throw new Error('Persistent state requires a configured database with atomic state support');
    return new PluginStateStore(super.owner, this.#host.state, undefined, this.#admission);
  }

  /** @internal Bound by generation publication, never a plugin authoring operation. */
  [generationAdmissionBinder](gate: GenerationAdmissionGate): PluginDatabaseHost {
    const facade = new PluginDatabaseHost(super.owner, this.#host, gate, this.#owned);
    facade[scopeSetupFinalizer]();
    return facade;
  }

  /** @internal Scope-owned declaration window. */
  [scopeSetupFinalizer](): void { this.#operation.endSetup(); }

  /** @internal Admission source collected by the Runtime. */
  get [generationAdmissionSource](): readonly GenerationAdmissionGate[] {
    return this.#admission ? [this.#admission] : [];
  }

  get dialect(): string {
    return this.#host.dialect;
  }

  get started(): boolean {
    return this.#host.started;
  }

  define(name: string, definition: Record<string, unknown>, options?: DatabaseTableOptions): void {
    this.#operation.setup(() => {
      const physical = this.qualify(name);
      const legacy = legacyPluginTableName(super.owner, name);
      this.#owned.set(physical, name);
      if (legacy !== physical) {
        this.#host.registerTableMigration?.(legacy, physical);
      }
      return options === undefined
        ? this.#host.define(physical, definition)
        : this.#host.define(physical, definition, options);
    });
  }

  tables(): readonly string[] {
    return this.#operation.setup(() => Object.freeze(this.#host.tables().flatMap((name) => {
      const logical = this.unqualify(name);
      return logical === undefined ? [] : [logical];
    })));
  }

  async transaction<T>(callback: (transaction: DatabaseHostTransaction) => Promise<T>): Promise<T> {
    const runTransaction = this.#host.transaction?.bind(this.#host);
    if (!runTransaction) throw new Error('Database Host does not support transactions');
    return this.#execute(() => runTransaction(async transaction => {
      let active = true;
      const requireActive = () => { if (!active) throw new Error('Database transaction is already closed'); };
      try {
        return await callback(Object.freeze({ model: (name: string) => {
          requireActive();
          // Reuse the ordinary facade so qualification and generation checks stay identical.
          const model = transaction.model(this.qualify(name));
          const guarded = guardTransactionModel(model, requireActive);
          return this.#bindModel(name, guarded);
        } }));
      } finally { active = false; }
    }));
  }

  #bindSelection(selection: DatabaseHostSelection): DatabaseHostSelection {
    const modify = (operation: () => DatabaseHostSelection): DatabaseHostSelection => this.#operation.setup(() => {
      const next = operation();
      return next === selection ? chain : this.#bindSelection(next);
    });
    const chain: DatabaseHostSelection = {
      where: (query) => modify(() => selection.where(query)),
      orderBy: (field, direction) => modify(() => selection.orderBy(field, direction)),
      limit: (count) => modify(() => selection.limit(count)),
      then: (fulfilled, rejected) => this.#execute(() => Promise.resolve(selection)).then(fulfilled, rejected),
    };
    return Object.freeze(chain);
  }

  #bindAggregation(aggregation: DatabaseHostAggregation): DatabaseHostAggregation {
    const modify = (operation: () => DatabaseHostAggregation): DatabaseHostAggregation => this.#operation.setup(() => {
      const next = operation();
      return next === aggregation ? chain : this.#bindAggregation(next);
    });
    const chain: DatabaseHostAggregation = {
      min: (field, alias) => modify(() => aggregation.min(field, alias)),
      max: (field, alias) => modify(() => aggregation.max(field, alias)),
      sum: (field, alias) => modify(() => aggregation.sum(field, alias)),
      groupBy: (...fields) => modify(() => aggregation.groupBy(...fields)),
      where: query => modify(() => aggregation.where(query)),
      then: (fulfilled, rejected) => this.#execute(() => Promise.resolve(aggregation)).then(fulfilled, rejected),
    };
    return Object.freeze(chain);
  }

  #bindModel(table: string, model: DatabaseHostModel): DatabaseHostModel {
    const count = model.count?.bind(model), aggregate = model.aggregate?.bind(model);
    return Object.freeze({
      select: <Fields extends string[]>(...fields: SelectFields<Fields>) =>
        this.#operation.setup(() => this.#bindSelection(model.select<Fields>(...fields))),
      insert: (row) => this.#execute(() => {
        warnTruncatedText(super.owner, table, row);
        return model.insert(row);
      }),
      delete: () => this.#operation.setup(() => Object.freeze({
        where: (query: Record<string, unknown>) => this.#execute(() => model.delete().where(query)),
      })),
      update: (patch) => this.#operation.setup(() => Object.freeze({
        where: (query: Record<string, unknown>) => this.#execute(() => {
          warnTruncatedText(super.owner, table, patch);
          return model.update(patch).where(query);
        }),
      })),
      ...(count ? { count: (query?: Record<string, unknown>) => this.#execute(() => count(query)) } : {}),
      ...(aggregate ? { aggregate: () => this.#operation.setup(() => this.#bindAggregation(aggregate())) } : {}),
    } satisfies DatabaseHostModel);
  }

  async #execute<T>(operation: () => Promise<T>): Promise<T> {
    return this.#operation.run(operation);
  }
}

/** A saved query/model cannot escape the callback and reuse the transaction. */
export function guardTransactionModel(model: DatabaseHostModel, check: () => void): DatabaseHostModel {
  const selection = (source: DatabaseHostSelection): DatabaseHostSelection => ({
    where(query) { check(); return selection(source.where(query)); },
    orderBy(field, direction) { check(); return selection(source.orderBy(field, direction)); },
    limit(count) { check(); return selection(source.limit(count)); },
    then(resolve, reject) { return Promise.resolve().then(() => { check(); return source; }).then(resolve, reject); },
  });
  const aggregation = (source: DatabaseHostAggregation): DatabaseHostAggregation => ({
    min(field, alias) { check(); return aggregation(source.min(field, alias)); },
    max(field, alias) { check(); return aggregation(source.max(field, alias)); },
    sum(field, alias) { check(); return aggregation(source.sum(field, alias)); },
    groupBy(...fields) { check(); return aggregation(source.groupBy(...fields)); },
    where(query) { check(); return aggregation(source.where(query)); },
    then(resolve, reject) { return Promise.resolve().then(() => { check(); return source; }).then(resolve, reject); },
  });
  const aggregateFn = model.aggregate;
  return {
    select: <Fields extends string[]>(...fields: SelectFields<Fields>) => { check(); return selection(model.select<Fields>(...fields)); },
    ...(aggregateFn ? { aggregate: () => { check(); return aggregation(aggregateFn.call(model)); } } : {}),
    insert: async row => { check(); return model.insert(row); },
    update: patch => { check(); return { where: async query => { check(); return model.update(patch).where(query); } }; },
    delete: () => { check(); return { where: async query => { check(); return model.delete().where(query); } }; },
  };
}

/**
 * Plugin-facing scoped persistence token. Runtime replaces this binding for
 * every Plugin Scope; plugin code must never receive the process-wide host.
 * The owner encoding keeps `root/a` and `root/a/b` disjoint, so a parent
 * facade cannot accidentally enumerate a descendant's tables.
 */
/** @public Plugin-facing database facade bound to the current owner. */
export const databaseHostToken = createToken<PluginDatabaseHost>(
  'zhin.database.host',
  'Plugin Runtime scoped database host',
);

/** Root-only process host for CLI composition and Console administration. */
export const databaseRootHostToken = createRootPrivateToken<DatabaseHost>(
  'zhin.database.root-host',
  'Plugin Runtime root database host',
);
