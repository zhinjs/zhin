import { AsyncLocalStorage } from 'node:async_hooks';
import type { Dialect } from './dialect.js';
import { Model } from './model.js';
import { Definition, QueryParams, AlterDefinition, Condition, BuildQueryResult, Transaction, TransactionOptions, TransactionContext, StatementQueryOptions } from '../types.js';
import * as QueryClasses from './query-classes.js';
import { TransactionContextImpl } from './transaction.js';
import { getLogger } from '@zhin.js/logger';

const logger = getLogger('database');

/**
 * 查询日志处理器类型
 */
export type QueryLogger = (info: {
  sql: string;
  params?: any[];
  duration: number;
  error?: Error;
}) => void;

/**
 * 默认查询日志处理器
 */
const defaultLogger: QueryLogger = ({ sql, params, duration, error }) => {
  const paramStr = params?.length ? ` [${JSON.stringify(params)}]` : '';
  const status = error ? `❌ ERROR: ${error instanceof Error ? error.message : String(error)}` : `✅ ${duration}ms`;
  logger.debug(`[SQL] ${sql}${paramStr} → ${status}`);
};

/**
 * 基础数据库抽象类
 * 定义所有数据库类型的通用接口和行为
 */
export abstract class Database<D=any,S extends Record<string, object>=Record<string, object>,Q=string> {
  protected hasStarted = false;
  public readonly definitions: Database.Definitions<S>=new Database.Definitions<S>();
  public readonly models: Database.Models<S,D,Q> = new Database.Models<S,D,Q>();
  
  private _logger?: QueryLogger;
  private _logging = false;
  private readonly transactionContext = new AsyncLocalStorage<{ transaction: Transaction; active: boolean }>();
  private connectionTail: Promise<void> = Promise.resolve();

  /** 单连接事务独占连接；连接池仍允许不相关操作并行。 */
  private async acquireConnection(): Promise<() => void> {
    if (this.dialect.name !== 'sqlite'
      && (!['mysql', 'pg'].includes(this.dialect.name) || this.config?.pool)) return () => undefined;
    const previous = this.connectionTail;
    let release!: () => void;
    this.connectionTail = new Promise<void>(resolve => { release = resolve; });
    await previous;
    return release;
  }
  
  constructor(
    public readonly dialect: Dialect<D,S,Q>,
    definitions?: Database.DefinitionObj<S>,
  ) {
    for (const key in definitions) {
      const definition = definitions[key];
      if (!definition) continue;
      this.definitions.set(key, definition);
      this.registerDialectSchema(key, definition);
    }
  }

  /**
   * 若方言支持按列声明类型处理（如 SQLite 读路径的 json 反序列化），向其注册表结构
   */
  private registerDialectSchema(name: keyof S, definition: Definition<S[keyof S]>): void {
    const d = this.dialect as unknown as { registerTableSchema?: (table: string, definition: Record<string, { type: string }>) => void };
    if (typeof d.registerTableSchema === 'function') {
      d.registerTableSchema(String(name), definition as Record<string, { type: string }>);
    }
  }
  
  // ============================================================================
  // Query Logging
  // ============================================================================
  
  /**
   * 启用查询日志
   * @param handler 自定义日志处理器，不传则使用默认控制台输出
   */
  enableLogging(handler?: QueryLogger): this {
    this._logging = true;
    this._logger = handler ?? defaultLogger;
    return this;
  }
  
  /**
   * 禁用查询日志
   */
  disableLogging(): this {
    this._logging = false;
    return this;
  }
  
  /**
   * 查询日志是否启用
   */
  get isLogging(): boolean {
    return this._logging;
  }
  
  /**
   * 记录查询日志
   */
  protected log(sql: string, params?: any[], duration?: number, error?: Error): void {
    if (this._logging && this._logger) {
      this._logger({ sql: String(sql), params, duration: duration ?? 0, error });
    }
  }
  /**
   * 数据库是否已启动
   */
  get isStarted(): boolean {
    return this.dialect !== undefined && this.dialect.isConnected();
  }

  /**
   * 启动数据库
   */
  async start(): Promise<void> {
    await this.dialect.connect();
    await this.initialize();
    this.hasStarted = true;
  }

  /**
   * 停止数据库
   */
  async stop(): Promise<void> {
    await this.dialect.disconnect();
    this.hasStarted = false;
    // Debug: CLI commands (zhin doctor) open and close databases; a lifecycle line is noise there (#1250).
    logger.debug(`Database disconnected from dialect: ${this.dialect.name}`);
  }

  /**
   * 健康检查
   */
  async healthCheck(): Promise<boolean> {
    return this.dialect.healthCheck();
  }

  /**
   * 执行原生查询
   */
  async query<U = any>(sql: Q, params?: any[]): Promise<U> {
    if (!this.isStarted) {
      throw new Error('Database not started');
    }
    const context = this.transactionContext.getStore();
    if (context && !context.active) throw new Error('Database transaction is already closed');
    const release = context ? () => undefined : await this.acquireConnection();
    const start = Date.now();
    try {
      const result = context
        ? await context.transaction.query<U>(sql as string, params)
        : await this.dialect.query<U>(sql, params);
      this.log(String(sql), params, Date.now() - start);
      return result;
    } catch (error) {
      this.log(String(sql), params, Date.now() - start, error as Error);
      throw error;
    } finally {
      release();
    }
  }
  abstract buildQuery<T extends keyof S>(params: QueryParams<S,T>): BuildQueryResult<Q>;
  /**
   * 获取数据库方言名称
   */
  get dialectName(): string {
    if(this.dialect === undefined){
      throw new Error('Database not started');
    }
    return this.dialect.name;
  }

  /**
   * 获取数据库配置
   */
  get config(): any {
    if(this.dialect === undefined){
      throw new Error('Database not started');
    }
    return this.dialect.config;
  }

  /**
   * 抽象方法：初始化数据库
   */
  protected abstract initialize(): Promise<void>;
  define<K extends keyof S>(name: K, definition: Definition<S[K]>) {
    this.definitions.set(name, definition);
    this.registerDialectSchema(name, definition);
  }
  /**
   * 删除表定义
   */
  destroy<K extends keyof S>(name: K) {
    this.definitions.delete(name);
  }
  
  /**
   * 创建表
   */
  create<T extends keyof S>(
    name: T,
    definition: Definition<S[T]>
  ): QueryClasses.Creation<S,T,D,Q> {
    return new QueryClasses.Creation<S,T,D,Q>(this, name, definition);
  }
  alter<T extends keyof S>(name: T, alterations: AlterDefinition<S[T]>): QueryClasses.Alteration<S,T,D,Q>{
    return new QueryClasses.Alteration<S,T,D,Q>(this, name, alterations);
  }
  select<T extends keyof S, K extends keyof S[T]>(name: T, fields: Array<K>): QueryClasses.Selection<S,T,K,D,Q>{
    return new QueryClasses.Selection<S,T,K,D,Q>(this, name, fields);
  }
  insert<T extends keyof S>(name: T, data: S[T]): QueryClasses.Insertion<S,T,D,Q>{
    return new QueryClasses.Insertion<S,T,D,Q>(this, name, data);
  }
  update<T extends keyof S>(name: T, update: Partial<S[T]>): QueryClasses.Updation<S,T,D,Q>{
    return new QueryClasses.Updation<S,T,D,Q>(this, name, update);
  }
  delete<T extends keyof S>(name: T, condition: Condition<S[T]>): QueryClasses.Deletion<S,T,D,Q>{
    return new QueryClasses.Deletion<S,T,D,Q>(this, name).where(condition);
  }
  
  /**
   * 批量插入
   */
  insertMany<T extends keyof S>(name: T, data: S[T][]): QueryClasses.BatchInsertion<S,T,D,Q>{
    return new QueryClasses.BatchInsertion<S,T,D,Q>(this, name, data);
  }
  
  /**
   * 聚合查询
   */
  aggregate<T extends keyof S>(name: T): QueryClasses.Aggregation<S,T,D,Q>{
    return new QueryClasses.Aggregation<S,T,D,Q>(this, name);
  }
  
  // ============================================================================
  // Transaction Support
  // ============================================================================
  
  /**
   * 是否支持事务
   */
  supportsTransactions(): boolean {
    return this.dialect.supportsTransactions();
  }
  
  /**
   * 在事务中执行操作
   * 自动处理 commit 和 rollback
   * 支持链式调用：trx.insert(), trx.select(), trx.update(), trx.delete()
   */
  async transaction<R>(callback: (trx: TransactionContext<S>) => Promise<R>, options?: TransactionOptions): Promise<R> {
    if (!this.isStarted) {
      throw new Error('Database not started');
    }
    if (this.transactionContext.getStore()) throw new Error('Nested database transactions are not supported');
    const release = await this.acquireConnection();
    try {
      const trx = await this.dialect.beginTransaction(options);
      const frame = { transaction: trx, active: true };
      // 所有入口（含 model 查询）都绑定同一个事务，禁止异步逃逸后继续访问。
      const guarded: Transaction = {
        query: (sql, params) => {
          if (!frame.active) return Promise.reject(new Error('Database transaction is already closed'));
          return trx.query(sql, params);
        },
        commit: () => trx.commit(),
        rollback: () => trx.rollback(),
        ...(trx.queryStatement ? {
          queryStatement: (sql: string, options?: StatementQueryOptions) => {
            if (!frame.active) return Promise.reject(new Error('Database transaction is already closed'));
            return trx.queryStatement!(sql, options);
          },
        } : {}),
      };
      const trxContext = new TransactionContextImpl<S>(this as any, guarded);
      try {
        const result = await this.transactionContext.run(frame, () => callback(trxContext));
        frame.active = false;
        await trxContext.commit();
        return result;
      } catch (error) {
        frame.active = false;
        try {
          await trxContext.rollback();
        } catch {
          // Preserve the original callback or commit error if rollback also fails.
        }
        throw error;
      }
    } finally {
      release();
    }
  }
  
  /**
   * 抽象方法：获取所有模型名称
   */
  abstract getModelNames(): string[];

  /**
   * 抽象方法：清理资源
   */
  async dispose(): Promise<void> {
    this.models.clear();
    if(this.dialect === undefined){
      throw new Error('Database not started');
    }
    await this.dialect.dispose();
  }
}
export namespace Database {
  export class Definitions<S extends Record<string, object>> extends Map<keyof S, Definition<S[keyof S]>> {
    constructor() {
      super();
    }
  }
  export class Models<S extends Record<string, object>,D=any,Q=string> extends Map<keyof S, Model<D,S,Q,keyof S>> {
    constructor() {
      super();
    }
    get<K extends keyof S>(key: K): Model<D,S,Q,K> | undefined {
      return super.get(key) as Model<D,S,Q,K> | undefined;
    }
  }
  // 可选映射：插件经 `declare module` 增强 Models 后，内置 definitions 只需
  // 覆盖自身注册的键（否则每个增强键都会让 Registry.create 的实参类型报错）。
  export type DefinitionObj<S extends Record<string, object>> = {
    [K in keyof S]?: Definition<S[K]>;
  };
}
