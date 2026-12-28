import { Dialect, Database } from '../base/index.js';
import {RelatedDatabase} from "../type/related/database.js";
import { getLogger } from '@zhin.js/logger';
import type { ConnectionOptions, PoolOptions } from 'mysql2/promise';

import {Column, Transaction, TransactionOptions, PoolConfig, type Definition, type StatementQueryOptions} from "../types.js";
import { markTruncated } from '../base/statement-rows.js';

const logger = getLogger('database');

export interface MySQLDialectConfig extends ConnectionOptions {
  /**
   * 连接池配置
   * 如果提供此选项，将使用连接池而不是单连接
   */
  pool?: PoolConfig;
  /**
   * Pool mode: `COM_RESET_CONNECTION` (`connection.reset()`, MySQL 5.7.3+) before a connection
   * goes back to the pool, so session variables, user variables, temporary tables and prepared
   * statements never outlive one use; a connection that cannot be reset is destroyed. The
   * restricted Console account uses it (ADR 0059 §4).
   */
  resetSession?: boolean;
}

/** `ClientConstants.LOCAL_FILES` / `MULTI_STATEMENTS` of the MySQL protocol. */
const CLIENT_LOCAL_FILES = 0x80;
const CLIENT_MULTI_STATEMENTS = 0x10000;

/** How long queries fail with the last reconnect error before the next attempt. */
const RECONNECT_COOLDOWN_MS = 1000;

const PUBLIC_KEY_REFUSED = 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED';

/**
 * mysql2 >= 3.26 refuses to fetch the server's RSA key without TLS, which MySQL 8 accounts
 * (`caching_sha2_password`) need for their first login. A loopback connection does not cross the
 * network, so it is allowed there unless configured; every other host needs `ssl`,
 * `serverPublicKey` or an explicit `allowPublicKeyRetrieval`.
 */
function loopbackKeyRetrieval(config: MySQLDialectConfig): ConnectionOptions {
  if (config.stream || (config.allowPublicKeyRetrieval ?? undefined) !== undefined) return {};
  let host = config.host;
  if (config.uri) {
    let uri: URL;
    try {
      uri = new URL(config.uri);
    } catch {
      return {}; // mysql2 reports the invalid URI.
    }
    // mysql2 lets explicit fields win over the URI, so a default would hide the URI's own setting.
    if (uri.searchParams.has('allowPublicKeyRetrieval')) return {};
    host ||= uri.hostname.replace(/^\[|\]$/gu, '');
  }
  host ||= 'localhost';
  return host === 'localhost' || host === '::1' || /^127(?:\.\d{1,3}){3}$/u.test(host)
    ? { allowPublicKeyRetrieval: true }
    : {};
}

export class MySQLDialect<S extends Record<string, object> = Record<string, object>> extends Dialect<MySQLDialectConfig, S, string> {
  private connection: any = null;
  private pool: any = null;
  private usePool: boolean = false;
  private reconnecting: Promise<any> | null = null;
  private reconnectFailure: { readonly error: Error; readonly at: number } | null = null;
  private readonly booleanColumns = new Set<string>();
  private readonly bigintColumns = new Set<string>();
  /** `SELECT VERSION()` of the server, read once at connect ('' when it could not be read). */
  private serverVersion = '';

  constructor(config: MySQLDialectConfig) {
    super('mysql', config);
    this.usePool = !!config.pool;
  }

  // Connection management
  isConnected(): boolean {
    return this.usePool ? this.pool !== null : this.connection !== null;
  }

  async connect(): Promise<void> {
    try {
      if (this.usePool) {
        const { createPool } = await import('mysql2/promise');
        const { pool, resetSession: _reset, ...connectionOptions } = this.config;
        const poolConfig: PoolOptions = {
          ...connectionOptions,
          ...loopbackKeyRetrieval(this.config),
          waitForConnections: true,
          connectionLimit: pool?.max ?? 10,
          queueLimit: 0,
          idleTimeout: pool?.idleTimeoutMillis ?? 60000,
        };
        this.pool = createPool(poolConfig);
        logger.debug(`MySQL 连接池已创建 (max: ${poolConfig.connectionLimit})`);
      } else {
        this.connection = await this.openConnection();
      }
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code === PUBLIC_KEY_REFUSED) {
        throw new Error(`MySQL 连接失败（${PUBLIC_KEY_REFUSED}）：没有 TLS 时，mysql2 拒绝获取服务器公钥。请在 database 下配置 ssl，或在可信网络里设置 allowPublicKeyRetrieval: true`, { cause: error });
      }
      logger.error('forgot install mysql2 ?');
      throw new Error(`MySQL 连接失败: ${error}`);
    }
    try {
      const rows = await this.query<Array<{ v?: unknown }>>('SELECT VERSION() AS v');
      this.serverVersion = String(rows?.[0]?.v ?? '');
    } catch (error) {
      this.serverVersion = '';
      // Unknown server: indexed text keys fall back to utf8mb4_0900_bin, which MariaDB < 11.4 lacks.
      logger.warn(`MySQL: could not read VERSION() (${error instanceof Error ? error.message : String(error)}); assuming MySQL 8 collations`);
    }
  }

  /** Whether the server is MariaDB (from `VERSION()`; false when unknown). */
  isMariaDb(): boolean {
    return /mariadb/iu.test(this.serverVersion);
  }

  /**
   * Binary, NO PAD collation for indexed text keys: `utf8mb4_0900_bin` (MySQL 8.0+),
   * `utf8mb4_nopad_bin` (MariaDB 10.2+, which has no 0900 collations before 11.4), and
   * `utf8mb4_bin` on MySQL 5.7 (binary, but PAD SPACE: the only binary utf8mb4 collation there).
   */
  indexedTextCollation(): string {
    if (this.isMariaDb()) return 'utf8mb4_nopad_bin';
    const major = Number(/^(\d+)\./u.exec(this.serverVersion)?.[1]);
    return Number.isFinite(major) && major > 0 && major < 8 ? 'utf8mb4_bin' : 'utf8mb4_0900_bin';
  }

  /** Opens the connection of single-connection mode. */
  private async openConnection(): Promise<any> {
    const { createConnection } = await import('mysql2/promise');
    const { pool: _pool, resetSession: _reset, ...connectionOptions } = this.config;
    const connection = await createConnection({ ...connectionOptions, ...loopbackKeyRetrieval(this.config) });
    // Emitted when the connection drops between queries. mysql2 absorbs only the first 'error' of a
    // connection (its connect listener stays attached); a second one without a listener ends the process.
    connection.on('error', (error: Error) => {
      if (this.connection === connection) logger.warn(`MySQL 连接已断开，下次查询时自动重连: ${error.message}`);
    });
    return connection;
  }

  /**
   * mysql2 never revives a dropped connection: every later command fails. A drop during a query
   * reaches only that query, not the 'error' event, so the driver's own closed state is read.
   */
  private isLost(connection: any): boolean {
    const core = connection?.connection;
    return core?._closing === true || core?.stream?.destroyed === true;
  }

  /** The connection of single-connection mode, replaced first when it was dropped. */
  private async liveConnection(): Promise<any> {
    return this.isLost(this.connection) ? await this.reconnect() : this.connection;
  }

  /**
   * Replaces the dropped connection. `Database` runs queries one at a time in this mode, so the
   * ones queued behind a failed attempt fail with it instead of each waiting for its own timeout.
   */
  private async reconnect(): Promise<any> {
    const failure = this.reconnectFailure;
    if (failure && performance.now() - failure.at < RECONNECT_COOLDOWN_MS) throw failure.error;
    return this.reconnecting ??= (async () => {
      const lost = this.connection;
      let connection: any;
      try {
        connection = await this.openConnection();
      } catch (error) {
        const failed = new Error(`MySQL 重新连接失败: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
        this.reconnectFailure = { error: failed, at: performance.now() };
        throw failed;
      }
      if (this.connection !== lost) {
        // Disconnected meanwhile: do not leave a connection nobody closes.
        await connection.end();
        throw new Error('MySQL 连接已关闭');
      }
      this.connection = connection;
      this.reconnectFailure = null;
      logger.info('MySQL 已重新连接');
      return connection;
    })().finally(() => { this.reconnecting = null; });
  }

  async disconnect(): Promise<void> {
    if (this.usePool && this.pool) {
      await this.pool.end();
      this.pool = null;
      logger.debug('MySQL 连接池已关闭');
    } else if (this.connection) {
      const connection = this.connection;
      this.connection = null;
      this.reconnectFailure = null;
      await connection.end();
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

  /**
   * What the driver will actually send at connect time (after merging `uri` and `flags`):
   * whether `LOAD DATA LOCAL` and multiple statements are possible on this connection.
   */
  connectionSafety(): { readonly localFiles: boolean; readonly multipleStatements: boolean } | undefined {
    const config = this.usePool ? this.pool?.pool?.config?.connectionConfig : this.connection?.connection?.config;
    if (!config || typeof config.clientFlags !== 'number') return undefined;
    return Object.freeze({
      localFiles: (config.clientFlags & CLIENT_LOCAL_FILES) !== 0 || typeof config.infileStreamFactory === 'function',
      multipleStatements: config.multipleStatements === true || (config.clientFlags & CLIENT_MULTI_STATEMENTS) !== 0,
    });
  }

  /** Gives a pool connection back, reset first with {@link MySQLDialectConfig.resetSession}. */
  private async releaseConnection(connection: { reset?(): Promise<void>; release(): void; destroy(): void }): Promise<void> {
    if (!this.config.resetSession) { connection.release(); return; }
    try {
      if (typeof connection.reset !== 'function') throw new Error('connection.reset() is not available');
      await connection.reset();
      connection.release();
    } catch {
      connection.destroy();
    }
  }

  async query<U = any>(sql: string, params?: any[]): Promise<U> {
    if (this.usePool && this.config.resetSession) {
      const connection = await this.pool.getConnection();
      try {
        const [rows, fields] = await connection.execute(sql, params);
        return this.processQueryResults(rows, fields) as U;
      } finally {
        await this.releaseConnection(connection);
      }
    }
    if (this.usePool) {
      const [rows, fields] = await this.pool.execute(sql, params);
      return this.processQueryResults(rows, fields) as U;
    } else {
      const connection = await this.liveConnection();
      const [rows, fields] = await connection.execute(sql, params);
      return this.processQueryResults(rows, fields) as U;
    }
  }

  /**
   * One statement as a prepared statement (binary protocol): MySQL never runs a second statement
   * from it, even when the connection was configured with `multipleStatements`. With `maxRows`
   * the rows are streamed and those past the cap discarded, so memory stays bounded.
   */
  private async queryStatementOn(connection: any, sql: string, options?: StatementQueryOptions): Promise<unknown> {
    const maxRows = options?.maxRows;
    const core = connection?.connection;
    if (maxRows === undefined || typeof core?.execute !== 'function') {
      const [rows, fields] = await connection.execute(sql, []);
      if (maxRows === undefined || !Array.isArray(rows)) return this.processQueryResults(rows, fields);
      const extra = rows.length > maxRows;
      return markTruncated(this.processQueryResults(rows.slice(0, maxRows), fields) as unknown[], extra);
    }
    // On a closed connection mysql2 reports the failure before the listeners below are attached.
    if (this.isLost(connection)) throw new Error('MySQL 连接已断开');
    const { rows, fields, truncated, header } = await new Promise<{ rows: unknown[]; fields: unknown; truncated: boolean; header?: unknown }>((resolve, reject) => {
      const rows: unknown[] = [];
      let fields: unknown;
      let header: unknown;
      let truncated = false;
      // A command without a callback is not told when the connection drops: only the connection is.
      const onLost = (error: Error): void => reject(error);
      core.on('error', onLost);
      const command = core.execute(sql, []);
      command.on('error', reject);
      command.on('fields', (value: unknown) => { fields = value; });
      command.on('result', (row: unknown) => {
        if (fields === undefined) { header = row; return; }
        if (rows.length < maxRows) rows.push(row);
        else truncated = true;
      });
      command.on('end', () => {
        core.removeListener('error', onLost);
        resolve({ rows, fields, truncated, header });
      });
    });
    if (fields === undefined && header !== undefined) return header;
    return markTruncated(this.processQueryResults(rows, fields) as unknown[], truncated);
  }

  registerTableSchema(table: string, definition: Record<string, { type: string }>): void {
    for (const [columnName, column] of Object.entries(definition)) {
      if (column.type === 'boolean') this.booleanColumns.add(`${table}.${columnName}`);
      if (column.type === 'bigint') this.bigintColumns.add(`${table}.${columnName}`);
    }
  }

  private processQueryResults(data: unknown, fields: any): unknown {
    if (!Array.isArray(data)) return data;
    return data.map((row) => {
      if (!row || typeof row !== 'object') return row;
      const normalized = { ...row } as Record<string, unknown>;
      for (const field of Array.isArray(fields) ? fields : []) {
        const table = String(field.orgTable ?? field.table ?? '');
        const column = String(field.orgName ?? field.name ?? '');
        const outputName = String(field.name ?? column);
        if (
          this.booleanColumns.has(`${table}.${column}`) &&
          typeof normalized[outputName] === 'number'
        ) {
          normalized[outputName] = normalized[outputName] !== 0;
        }
        if (
          this.bigintColumns.has(`${table}.${column}`) &&
          typeof normalized[outputName] === 'string' &&
          /^-?\d+$/u.test(normalized[outputName])
        ) {
          const number = Number(normalized[outputName]);
          if (Number.isSafeInteger(number)) normalized[outputName] = number;
        }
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
      total: this.pool.pool?._allConnections?.length ?? 0,
      idle: this.pool.pool?._freeConnections?.length ?? 0,
      waiting: this.pool.pool?._connectionQueue?.length ?? 0,
    };
  }

  // SQL generation methods
  mapColumnType(type: string): string {
    const typeMap: Record<string, string> = {
      'text': 'TEXT',
      'integer': 'INT',
      'bigint': 'BIGINT',
      'float': 'FLOAT',
      'boolean': 'BOOLEAN',
      'date': 'DATETIME',
      'json': 'JSON'
    };
    return typeMap[type.toLowerCase()] || 'TEXT';
  }

  quoteIdentifier(identifier: string): string {
    return `\`${identifier.replace(/`/g, '``')}\``;
  }

  getParameterPlaceholder(index: number): string {
    return '?';
  }

  getStatementTerminator(): string {
    return ';';
  }

  formatBoolean(value: boolean): string {
    return value ? 'TRUE' : 'FALSE';
  }

  formatDate(value: Date): string {
    return `'${value.toISOString().slice(0, 19).replace('T', ' ')}'`;
  }

  formatJson(value: any): string {
    return `'${this.escapeString(JSON.stringify(value))}'`;
  }

  /** MySQL string literals treat `\\` as an escape (unless `NO_BACKSLASH_ESCAPES`): double both. */
  escapeString(value: string): string {
    return value.replace(/\\/g, '\\\\').replace(/'/g, "''");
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
    return `LIMIT ${offset}, ${limit}`;
  }

  formatCreateTable<T extends keyof S>(tableName: T, columns: string[]): string {
    return `CREATE TABLE IF NOT EXISTS ${this.quoteIdentifier(String(tableName))} (${columns.join(', ')}) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4`;
  }

  formatColumnDefinition(field: string, column: Column<any>): string {
    const name = this.quoteIdentifier(String(field));
    // TEXT cannot be indexed in full. Bounded keys retain full-value uniqueness
    // within InnoDB's 3072-byte index limit under utf8mb4 (4 bytes per character).
    const boundedText = column.type.toLowerCase() === 'text'
      && (column.length !== undefined || column.primary || column.unique);
    const indexedText = boundedText && (column.primary || column.unique);
    if (boundedText && (!Number.isInteger(column.length ?? 768) || (column.length ?? 768) < 1)) {
      throw new RangeError(`MySQL text column ${field} requires a positive integer length`);
    }
    if (indexedText && (column.length ?? 768) > 768) {
      throw new RangeError(`MySQL indexed text column ${field} exceeds the utf8mb4 index limit of 768 characters`);
    }
    const collation = indexedText || (boundedText && column.exact) ? ` CHARACTER SET utf8mb4 COLLATE ${this.indexedTextCollation()}` : '';
    const type = boundedText ? 'VARCHAR' : this.mapColumnType(column.type);
    const length = boundedText ? `(${column.length ?? 768})` : column.length ? `(${column.length})` : '';
    const nullable = column.nullable === false ? ' NOT NULL' : '';
    const primary = column.primary ? ' PRIMARY KEY' : '';
    const unique = column.unique ? ' UNIQUE' : '';
    const autoIncrement = column.autoIncrement ? ' AUTO_INCREMENT' : '';
    let defaultVal = '';
    if (column.default !== undefined) {
      const value = this.formatDefaultValue(column.default);
      // MySQL 8.0.13+ requires even literal TEXT/JSON defaults to be expressions.
      const expression = (type === 'TEXT' || type === 'JSON') && column.default !== null;
      defaultVal = ` DEFAULT ${expression ? `(${value})` : value}`;
    }

    return `${name} ${type}${length}${collation}${primary}${unique}${autoIncrement}${nullable}${defaultVal}`;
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
    const placeholders = tableNames.map(() => '?').join(', ');
    const rows = await this.query<Array<{
      table_name: string;
      column_name: string;
      data_type: string;
      extra: string;
    }>>(
      `SELECT TABLE_NAME AS table_name, COLUMN_NAME AS column_name, DATA_TYPE AS data_type, EXTRA AS extra
       FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (${placeholders})`,
      tableNames,
    );
    const narrowTypes = new Set(['tinyint', 'smallint', 'mediumint', 'int', 'integer']);
    for (const row of rows) {
      const column = expected.get(`${row.table_name}\0${row.column_name}`);
      if (!column) continue;
      const needsBigint = column.type === 'bigint' && narrowTypes.has(row.data_type.toLowerCase());
      const needsAutoIncrement = Boolean(column.autoIncrement) && !row.extra.toLowerCase().includes('auto_increment');
      if (!needsBigint && !needsAutoIncrement) continue;
      const definition = this.formatColumnDefinition(row.column_name, {
        ...column,
        primary: false,
        unique: false,
      });
      await this.query(`ALTER TABLE ${this.quoteIdentifier(row.table_name)} MODIFY COLUMN ${definition}`);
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
    return `DROP INDEX ${ifExistsClause}${this.quoteIdentifier(indexName)} ON ${this.quoteIdentifier(String(tableName))}`;
  }
  
  // ============================================================================
  // Transaction Support
  // ============================================================================
  
  /**
   * MySQL 支持事务
   */
  supportsTransactions(): boolean {
    return true;
  }
  
  /**
   * 开始事务
   * 在连接池模式下，会获取一个专用连接用于事务
   */
  async beginTransaction(options?: TransactionOptions): Promise<Transaction> {
    const dialect = this;
    if (this.usePool) {
      // 从连接池获取一个连接用于事务
      const connection = await this.pool.getConnection();
      try {
        // 设置隔离级别
        if (options?.isolationLevel) {
          await connection.query(`SET TRANSACTION ISOLATION LEVEL ${this.formatIsolationLevel(options.isolationLevel)}`);
        }
        
        // 开始事务；声明只读时数据库拒绝写入
        if (options?.readOnly) await connection.query('START TRANSACTION READ ONLY');
        else await connection.beginTransaction();
      } catch (error) {
        await dialect.releaseConnection(connection);
        throw error;
      }
      
      let released = false;
      const releaseOnce = async (): Promise<void> => {
        if (released) return;
        released = true;
        await dialect.releaseConnection(connection); // 归还连接到池
      };

      return {
        async commit(): Promise<void> {
          await connection.commit();
          await releaseOnce();
        },
        
        async rollback(): Promise<void> {
          try {
            if (!released) {
              await connection.rollback();
            }
          } finally {
            await releaseOnce();
          }
        },
        
        async query<T = any>(sql: string, params?: any[]): Promise<T> {
          const [rows, fields] = await connection.execute(sql, params);
          return dialect.processQueryResults(rows, fields) as T;
        },

        async queryStatement<T = any>(sql: string, options?: StatementQueryOptions): Promise<T> {
          return await dialect.queryStatementOn(connection, sql, options) as T;
        }
      };
    } else {
      // The transaction stays on the connection that began it: after a drop its statements must
      // fail, not run (and commit one by one) on the replacement.
      const connection = await this.liveConnection();
      // 设置隔离级别
      if (options?.isolationLevel) {
        await connection.query(`SET TRANSACTION ISOLATION LEVEL ${this.formatIsolationLevel(options.isolationLevel)}`);
      }
      
      // 开始事务；声明只读时数据库拒绝写入
      if (options?.readOnly) await connection.query('START TRANSACTION READ ONLY');
      else await connection.beginTransaction();
      
      return {
        async commit(): Promise<void> {
          await connection.commit();
        },
        
        async rollback(): Promise<void> {
          await connection.rollback();
        },
        
        async query<T = any>(sql: string, params?: any[]): Promise<T> {
          const [rows, fields] = await connection.execute(sql, params);
          return dialect.processQueryResults(rows, fields) as T;
        },

        async queryStatement<T = any>(sql: string, options?: StatementQueryOptions): Promise<T> {
          return await dialect.queryStatementOn(connection, sql, options) as T;
        }
      };
    }
  }
}
export class MySQL<S extends Record<string, object> = Record<string, object>> extends RelatedDatabase<MySQLDialectConfig, S> {
  constructor(config: MySQLDialectConfig, definitions?: Database.DefinitionObj<S>) {
    super(new MySQLDialect<S>(config), definitions);
  }

  protected override async initialize(): Promise<void> {
    const indexedText = [...this.definitions.values()].flatMap(definition =>
      (Object.entries(definition) as Array<[string, Column<any>]>).filter(([, column]) => column.type.toLowerCase() === 'text' && (column.primary || column.unique)));
    if (indexedText.length) {
      const [settings] = await this.dialect.query<Array<{ page_size: number }>>('SELECT @@innodb_page_size AS page_size');
      const maxLength = Math.min(768, Number(settings?.page_size) * 3 / 64);
      if (!Number.isFinite(maxLength) || maxLength < 1) throw new Error('Cannot determine MySQL InnoDB text index limit');
      for (const [name, column] of indexedText) {
        if ((column.length ?? 768) > maxLength) {
          throw new RangeError(`MySQL indexed text column ${name} requires ${column.length ?? 768} characters, but innodb_page_size=${settings.page_size} allows ${maxLength}; use a 16KB-or-larger InnoDB page size or declare a smaller key length`);
        }
      }
    }
    await super.initialize();
  }
}

declare module '../registry.js' {
  interface Databases<S extends Record<string, object> = Record<string, object>> {
    mysql: MySQL<S>;
  }
  namespace Registry {
    interface Config { mysql: MySQLDialectConfig; }
  }
}
