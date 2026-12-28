import { Dialect, Database } from '../base/index.js';
import {RelatedDatabase} from "../type/related/database.js";

import { getLogger } from '@zhin.js/logger';
import type { ClientConfig, PoolConfig as PgPoolConfig } from 'pg';
import {Column, Transaction, TransactionOptions, PoolConfig, type Definition, type StatementQueryOptions} from "../types.js";
import { capRows } from '../base/statement-rows.js';

const logger = getLogger('database');

/** How long queries fail with the last reconnect error before the next attempt. */
const RECONNECT_COOLDOWN_MS = 1000;

export interface PostgreSQLDialectConfig extends ClientConfig {
  /**
   * 连接池配置
   * 如果提供此选项，将使用连接池而不是单连接
   */
  pool?: PoolConfig;
  /**
   * Pool mode: `DISCARD ALL` before a connection goes back to the pool (session settings, roles,
   * temp objects and prepared statements never outlive one use). A connection that cannot be
   * reset is destroyed. The restricted Console account uses it (ADR 0059 §4).
   */
  resetSession?: boolean;
}

/**
 * Keeps the driver's `command` / `rowCount` on the row array as non-enumerable properties, so
 * callers that need the affected row count of DML (Console SQL editor) can read it.
 */
function withCommandInfo(rows: Record<string, unknown>[], result: { rowCount?: number | null; command?: string }): Record<string, unknown>[] {
  if (!Array.isArray(rows) || Object.isFrozen(rows)) return rows;
  if (typeof result.command === 'string') Object.defineProperty(rows, 'command', { value: result.command, enumerable: false, configurable: true });
  if (typeof result.rowCount === 'number') Object.defineProperty(rows, 'rowCount', { value: result.rowCount, enumerable: false, configurable: true });
  return rows;
}

export class PostgreSQLDialect<S extends Record<string, object> = Record<string, object>> extends Dialect<PostgreSQLDialectConfig, S, string> {
  private connection: any = null;
  private pool: any = null;
  private usePool: boolean = false;
  /** Single-connection mode: why a client is unusable; the next query replaces the current one if listed. */
  private readonly lostClients = new WeakMap<object, Error>();
  private reconnecting: Promise<any> | null = null;
  private reconnectFailure: { readonly error: Error; readonly at: number } | null = null;

  constructor(config: PostgreSQLDialectConfig) {
    super('pg', config);
    this.usePool = !!config.pool;
  }

  /** Gives a pool client back, after `DISCARD ALL` with {@link PostgreSQLDialectConfig.resetSession}. */
  private async releaseClient(client: { query(sql: string): Promise<unknown>; release(destroy?: boolean | Error): void }): Promise<void> {
    if (!this.config.resetSession) { client.release(); return; }
    try {
      await client.query('DISCARD ALL');
      client.release();
    } catch (error) {
      client.release(error instanceof Error ? error : new Error(String(error)));
    }
  }

  // Connection management
  isConnected(): boolean {
    return this.usePool ? this.pool !== null : this.connection !== null;
  }

  async connect(): Promise<void> {
    try {
      if (this.usePool) {
        const { Pool } = await import('pg');
        const { pool, resetSession: _reset, ...connectionOptions } = this.config;
        const poolConfig: PgPoolConfig = {
          ...connectionOptions,
          max: pool?.max ?? 10,
          min: pool?.min ?? 2,
          idleTimeoutMillis: pool?.idleTimeoutMillis ?? 30000,
          connectionTimeoutMillis: pool?.acquireTimeoutMillis ?? 10000,
        };
        this.pool = new Pool(poolConfig);
        // An 'error' event without a listener ends the process. The pool reports idle clients it has
        // already discarded; a client in use has no listener of the pool, and its caller gets the
        // failure from its own query.
        this.pool.on('error', (error: Error) => {
          logger.warn(`PostgreSQL 空闲连接已断开，下次查询时自动重连: ${error.message}`);
        });
        this.pool.on('connect', (client: { on(event: 'error', listener: () => void): unknown }) => {
          client.on('error', () => undefined);
        });
        logger.debug(`PostgreSQL 连接池已创建 (max: ${poolConfig.max})`);
      } else {
        this.connection = await this.openConnection();
      }
    } catch (error) {
      logger.error('forgot install pg ?');
      throw new Error(`PostgreSQL 连接失败: ${error}`);
    }
  }

  /** Opens a client of single-connection mode and watches it for a dropped connection. */
  private async openConnection(defaults: ClientConfig = {}): Promise<any> {
    const { Client } = await import('pg');
    const { pool: _pool, resetSession: _reset, ...clientOptions } = this.config;
    const client = new Client({ ...defaults, ...clientOptions });
    client.on('error', (error: Error) => {
      if (this.lostClients.has(client)) return;
      this.lostClients.set(client, error);
      if (this.connection === client) logger.warn(`PostgreSQL 连接已断开，下次查询时自动重连: ${error.message}`);
    });
    try {
      await client.connect();
      // The server may drop the client in the same packet that completes the handshake.
      const lost = this.lostClients.get(client);
      if (lost) throw lost;
    } catch (error) {
      void client.end().catch(() => undefined);
      throw error;
    }
    return client;
  }

  /**
   * Replaces the dropped client. `Database` runs queries one at a time in this mode, so the ones
   * queued behind a failed attempt fail with it instead of each waiting for its own timeout.
   */
  private async reconnect(): Promise<any> {
    const failure = this.reconnectFailure;
    if (failure && performance.now() - failure.at < RECONNECT_COOLDOWN_MS) throw failure.error;
    return this.reconnecting ??= (async () => {
      const lost = this.connection;
      let client: any;
      try {
        client = await this.openConnection({ connectionTimeoutMillis: 10000 });
      } catch (error) {
        const failed = new Error(`PostgreSQL 重新连接失败: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
        this.reconnectFailure = { error: failed, at: performance.now() };
        throw failed;
      }
      if (this.connection !== lost) {
        // Disconnected meanwhile: do not leave a connection nobody closes.
        await client.end();
        throw new Error('PostgreSQL 连接已关闭');
      }
      this.connection = client;
      this.reconnectFailure = null;
      // After a protocol error the old socket is still open, and its session may hold locks.
      void lost.end().catch(() => undefined);
      logger.info('PostgreSQL 已重新连接');
      return client;
    })().finally(() => { this.reconnecting = null; });
  }

  async disconnect(): Promise<void> {
    if (this.usePool && this.pool) {
      await this.pool.end();
      this.pool = null;
      logger.debug('PostgreSQL 连接池已关闭');
    } else if (this.connection) {
      const client = this.connection;
      this.connection = null;
      this.reconnectFailure = null;
      await client.end();
    }
  }

  async healthCheck(): Promise<boolean> {
    if (!this.isConnected()) return false;
    try {
      await this.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }

  async query<U = any>(sql: string, params?: any[]): Promise<U> {
    if (this.usePool) {
      if (this.config.resetSession) {
        const client = await this.pool.connect();
        try {
          return this.normalizeResult(await client.query(sql, params)) as U;
        } finally {
          await this.releaseClient(client);
        }
      }
      const result = await this.pool.query(sql, params);
      return this.normalizeResult(result) as U;
    } else {
      const client = this.connection && this.lostClients.has(this.connection)
        ? await this.reconnect()
        : this.connection;
      const result = await client.query(sql, params);
      return this.normalizeResult(result) as U;
    }
  }

  /**
   * One statement through the extended protocol: the server refuses a second command in it
   * (`cannot insert multiple commands into a prepared statement`), whatever the text hides.
   */
  private async queryStatementOn(client: { query(config: unknown): Promise<any> }, sql: string, options?: StatementQueryOptions): Promise<unknown> {
    await this.assertExtendedProtocol();
    const result = await client.query({ text: sql, values: [], queryMode: 'extended' });
    return capRows(this.normalizeResult(result), options?.maxRows);
  }

  private extendedProtocol: Promise<void> | undefined;

  /** `queryMode: 'extended'` arrived in pg 8.11; an older driver would silently use the simple protocol. */
  private assertExtendedProtocol(): Promise<void> {
    return this.extendedProtocol ??= (async () => {
      const pg = await import('pg') as unknown as { Query?: new (config: unknown) => { requiresPreparation?(): boolean }; default?: { Query?: new (config: unknown) => { requiresPreparation?(): boolean } } };
      const Query = pg.Query ?? pg.default?.Query;
      const probe = Query ? new Query({ text: 'SELECT 1', values: [], queryMode: 'extended' }) : undefined;
      if (probe?.requiresPreparation?.() !== true) {
        throw new Error('Single-statement queries need the pg driver 8.11 or later (queryMode: extended)');
      }
    })();
  }

  private normalizeResult(result: { rows: Record<string, unknown>[]; fields?: Array<{ name: string; dataTypeID: number }>; rowCount?: number | null; command?: string }): Record<string, unknown>[] {
    return withCommandInfo(this.normalizeRows(result), result);
  }

  private normalizeRows(result: { rows: Record<string, unknown>[]; fields?: Array<{ name: string; dataTypeID: number }> }): Record<string, unknown>[] {
    const bigintFields = new Set((result.fields ?? [])
      .filter((field) => field.dataTypeID === 20)
      .map((field) => field.name));
    if (bigintFields.size === 0) return result.rows;
    return result.rows.map((row) => {
      const normalized = { ...row };
      for (const field of bigintFields) {
        const value = normalized[field];
        if (typeof value !== 'string' || !/^-?\d+$/u.test(value)) continue;
        const number = Number(value);
        if (Number.isSafeInteger(number)) normalized[field] = number;
      }
      return normalized;
    });
  }

  async dispose(): Promise<void> {
    await this.disconnect();
  }
  
  /**
   * 获取连接池统计信息（仅在使用连接池时有效）
   */
  getPoolStats(): { total: number; idle: number; waiting: number } | null {
    if (!this.usePool || !this.pool) return null;
    return {
      total: this.pool.totalCount ?? 0,
      idle: this.pool.idleCount ?? 0,
      waiting: this.pool.waitingCount ?? 0,
    };
  }

  // SQL generation methods
  mapColumnType(type: string): string {
    const typeMap: Record<string, string> = {
      'text': 'TEXT',
      'integer': 'INTEGER',
      'bigint': 'BIGINT',
      'float': 'REAL',
      'boolean': 'BOOLEAN',
      'date': 'TIMESTAMP',
      'json': 'JSONB'
    };
    return typeMap[type.toLowerCase()] || 'TEXT';
  }
  
  quoteIdentifier(identifier: string): string {
    return `"${identifier.replace(/"/g, '""')}"`;
  }
  
  getParameterPlaceholder(index: number): string {
    return `$${index + 1}`;
  }
  
  getStatementTerminator(): string {
    return ';';
  }
  
  formatBoolean(value: boolean): string {
    return value ? 'TRUE' : 'FALSE';
  }
  
  formatDate(value: Date): string {
    return `'${value.toISOString()}'::TIMESTAMP`;
  }
  
  formatJson(value: any): string {
    return `'${JSON.stringify(value).replace(/'/g, "''")}'::JSONB`;
  }
  
  escapeString(value: string): string {
    return value.replace(/'/g, "''");
  }
  
  formatDefaultValue(value: any): string {
    if (typeof value === 'string') {
      return `'${this.escapeString(value)}'`;
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      return value.toString();
    } else if (value instanceof Date) {
      return this.formatDate(value);
    } else if (value === null) {
      return 'NULL';
    } else if (typeof value === 'object') {
      return this.formatJson(value);
    } else {
      throw new Error(`Unsupported default value type: ${typeof value}`);
    }
  }
  
  formatLimit(limit: number): string {
    return `LIMIT ${limit}`;
  }
  
  formatOffset(offset: number): string {
    return `OFFSET ${offset}`;
  }
  
  formatLimitOffset(limit: number, offset: number): string {
    return `LIMIT ${limit} OFFSET ${offset}`;
  }
  
  formatCreateTable<T extends keyof S>(tableName: T, columns: string[]): string {
    return `CREATE TABLE IF NOT EXISTS ${this.quoteIdentifier(String(tableName))} (${columns.join(', ')})`;
  }
  
  /**
   * unique_violation (on the pg_type / pg_class catalogs), duplicate_table and duplicate_object
   * (the row type): which one the losing session gets depends on how far the winner had come.
   */
  override isConcurrentCreateConflict(error: unknown): boolean {
    return ['23505', '42P07', '42710'].includes(String((error as { code?: unknown } | undefined)?.code));
  }

  formatColumnDefinition(field: string, column: Column<any>): string {
    const name = this.quoteIdentifier(String(field));
    const type = column.type === 'text' && column.length ? 'VARCHAR' : this.mapColumnType(column.type);
    const length = column.length ? `(${column.length})` : '';
    const nullable = column.nullable === false ? ' NOT NULL' : '';
    const primary = column.primary ? ' PRIMARY KEY' : '';
    const unique = column.unique ? ' UNIQUE' : '';
    const autoIncrement = column.autoIncrement ? ' GENERATED BY DEFAULT AS IDENTITY' : '';
    const defaultVal = column.default !== undefined 
      ? ` DEFAULT ${this.formatDefaultValue(column.default)}` 
      : '';
    
    return `${name} ${type}${length}${autoIncrement}${primary}${unique}${nullable}${defaultVal}`;
  }

  async reconcileDefinitions(
    definitions: ReadonlyMap<keyof S, Definition<S[keyof S]>>,
  ): Promise<void> {
    const expected = new Map<string, Column<any>>();
    for (const [tableName, definition] of definitions) {
      for (const [columnName, column] of Object.entries(definition) as Array<[string, Column<any>]>) {
        if (column.type === 'bigint' || column.autoIncrement) {
          expected.set(`${String(tableName)}\0${columnName}`, column);
        }
      }
    }
    if (expected.size === 0) return;

    const tableNames = [...new Set([...expected.keys()].map((key) => key.slice(0, key.indexOf('\0'))))];
    const rows = await this.query<Array<{
      table_name: string;
      column_name: string;
      data_type: string;
      is_identity: 'YES' | 'NO';
      column_default: string | null;
    }>>(
      `SELECT table_name, column_name, data_type, is_identity, column_default
       FROM information_schema.columns
       WHERE table_schema = current_schema() AND table_name = ANY($1::text[])`,
      [tableNames],
    );
    for (const row of rows) {
      const definition = expected.get(`${row.table_name}\0${row.column_name}`);
      if (!definition) continue;
      const table = this.quoteIdentifier(row.table_name);
      const column = this.quoteIdentifier(row.column_name);
      if (definition.type === 'bigint' && (row.data_type === 'smallint' || row.data_type === 'integer')) {
        await this.query(`ALTER TABLE ${table} ALTER COLUMN ${column} TYPE BIGINT USING ${column}::BIGINT`);
      }
      const hasSequenceDefault = row.column_default?.startsWith('nextval(') ?? false;
      if (definition.autoIncrement && row.is_identity !== 'YES' && !hasSequenceDefault) {
        await this.addIdentity(row.table_name, row.column_name);
      }
    }
  }

  /**
   * Turns an existing column into an identity that continues after its highest value. Instances
   * upgrading together all find the identity missing: the table lock lets one of them add it and
   * position the sequence, and the others then see it is there.
   */
  private async addIdentity(tableName: string, columnName: string): Promise<void> {
    const table = this.quoteIdentifier(tableName);
    const column = this.quoteIdentifier(columnName);
    const transaction = await this.beginTransaction();
    try {
      await transaction.query(`LOCK TABLE ${table} IN ACCESS EXCLUSIVE MODE`);
      const [current] = await transaction.query<Array<{ is_identity: 'YES' | 'NO' }>>(
        `SELECT is_identity FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = $1 AND column_name = $2`,
        [tableName, columnName],
      );
      if (current?.is_identity !== 'YES') {
        await transaction.query(`ALTER TABLE ${table} ALTER COLUMN ${column} ADD GENERATED BY DEFAULT AS IDENTITY`);
        const maximum = await transaction.query<Array<{ max_value: number | string | null }>>(
          `SELECT MAX(${column}) AS max_value FROM ${table}`,
        );
        const maximumValue = maximum[0]?.max_value;
        const next = (maximumValue == null ? 1n : BigInt(maximumValue) + 1n).toString();
        const relation = `"${tableName.replaceAll('"', '""')}"`;
        await transaction.query(
          'SELECT setval(pg_get_serial_sequence($1, $2), $3, false)',
          [relation, columnName, next],
        );
      }
      await transaction.commit();
    } catch (error) {
      await transaction.rollback().catch(() => undefined);
      throw error;
    }
  }
  
  formatAlterTable<T extends keyof S>(tableName: T, alterations: string[]): string {
    return `ALTER TABLE ${this.quoteIdentifier(String(tableName))} ${alterations.join(', ')}`;
  }
  
  formatDropTable<T extends keyof S>(tableName: T, ifExists?: boolean): string {
    const ifExistsClause = ifExists ? 'IF EXISTS ' : '';
    return `DROP TABLE ${ifExistsClause}${this.quoteIdentifier(String(tableName))}`;
  }
  
  formatDropIndex<T extends keyof S>(indexName: string, tableName: T, ifExists?: boolean): string {
    const ifExistsClause = ifExists ? 'IF EXISTS ' : '';
    return `DROP INDEX ${ifExistsClause}${this.quoteIdentifier(indexName)}`;
  }
  
  // ============================================================================
  // Transaction Support
  // ============================================================================
  
  /**
   * PostgreSQL 支持事务
   */
  supportsTransactions(): boolean {
    return true;
  }
  
  /**
   * 开始事务
   * 在连接池模式下，会获取一个专用连接用于事务
   */
  /** `BEGIN [ISOLATION LEVEL …] [READ ONLY]`: a declared read-only transaction refuses writes. */
  private formatBegin(options?: TransactionOptions): string {
    const isolation = options?.isolationLevel ? ` ISOLATION LEVEL ${this.formatIsolationLevel(options.isolationLevel)}` : '';
    return `BEGIN${isolation}${options?.readOnly ? ' READ ONLY' : ''}`;
  }

  async beginTransaction(options?: TransactionOptions): Promise<Transaction> {
    const dialect = this;
    if (this.usePool) {
      // 从连接池获取一个连接用于事务
      const client = await this.pool.connect();
      
      // 开始事务（可以带隔离级别）
      const beginSql = this.formatBegin(options);
      try {
        await client.query(beginSql);
      } catch (error) {
        await dialect.releaseClient(client);
        throw error;
      }
      
      let released = false;
      const releaseOnce = async (): Promise<void> => {
        if (released) return;
        released = true;
        await dialect.releaseClient(client); // 归还连接到池
      };

      return {
        async commit(): Promise<void> {
          await client.query('COMMIT');
          await releaseOnce();
        },
        
        async rollback(): Promise<void> {
          try {
            if (!released) {
              await client.query('ROLLBACK');
            }
          } finally {
            await releaseOnce();
          }
        },
        
        async query<T = any>(sql: string, params?: any[]): Promise<T> {
          const result = await client.query(sql, params);
          return dialect.normalizeResult(result) as T;
        },

        async queryStatement<T = any>(sql: string, options?: StatementQueryOptions): Promise<T> {
          return await dialect.queryStatementOn(client, sql, options) as T;
        }
      };
    } else {
      // 单连接模式
      const dialect = this;
      
      // 开始事务（可以带隔离级别）
      const beginSql = this.formatBegin(options);
      await this.query(beginSql);
      // The transaction stays on the client that ran BEGIN: after a dropped connection its
      // statements must fail, not run (and commit one by one) on the replacement.
      const client = this.connection;
      const run = async (sql: string, params?: any[]): Promise<Record<string, unknown>[]> =>
        dialect.normalizeResult(await client.query(sql, params));
      
      return {
        async commit(): Promise<void> {
          await run('COMMIT');
        },
        
        async rollback(): Promise<void> {
          await run('ROLLBACK');
        },
        
        async query<T = any>(sql: string, params?: any[]): Promise<T> {
          return await run(sql, params) as T;
        },

        async queryStatement<T = any>(sql: string, options?: StatementQueryOptions): Promise<T> {
          return await dialect.queryStatementOn(client, sql, options) as T;
        }
      };
    }
  }
}
export class PG<S extends Record<string, object> = Record<string, object>> extends RelatedDatabase<PostgreSQLDialectConfig, S> {
  constructor(config: PostgreSQLDialectConfig, definitions?: Database.DefinitionObj<S>) {
    super(new PostgreSQLDialect<S>(config), definitions);
  }
}

declare module '../registry.js' {
  interface Databases<S extends Record<string, object> = Record<string, object>> {
    pg: PG<S>;
  }
  namespace Registry {
    interface Config { pg: PostgreSQLDialectConfig; }
  }
}
