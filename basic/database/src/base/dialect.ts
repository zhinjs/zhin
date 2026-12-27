// ============================================================================
// Database Dialect Interface
// ============================================================================

import {
  Transaction,
  TransactionOptions,
  IsolationLevel,
  type Column,
  type Definition,
} from '../types.js';

// ============================================================================
// SQL Builder Base Class
// ============================================================================

export abstract class Dialect<T,S extends Record<string, object>,Q> {
  public readonly name: string;
  public readonly config: T;
  
  protected constructor(name: string, config: T) {
    this.name = name;
    this.config = config;
  }
  
  // Abstract methods that must be implemented by concrete dialects
  abstract isConnected(): boolean;
  abstract connect(): Promise<void>;
  abstract disconnect(): Promise<void>;
  abstract healthCheck(): Promise<boolean>;
  abstract query<U = any>(query: Q, params?: any[]): Promise<U>;
  abstract mapColumnType(type: string): string;
  abstract quoteIdentifier(identifier: string|number|symbol): string;
  abstract getParameterPlaceholder(index: number): string;
  abstract getStatementTerminator(): string;
  abstract formatBoolean(value: boolean): string;
  abstract formatDate(value: Date): string;
  abstract formatJson(value: any): string;
  abstract escapeString(value: string): string;
  abstract formatDefaultValue(value: any): string;
  abstract formatLimit(limit: number): string;
  abstract formatOffset(offset: number): string;
  abstract formatLimitOffset(limit: number, offset: number): string;
  abstract formatCreateTable<T extends keyof S>(tableName: T, columns: string[]): string;
  abstract formatAlterTable<T extends keyof S>(tableName: T, alterations: string[]): string;
  abstract formatDropTable<T extends keyof S>(tableName: T, ifExists?: boolean): string;
  abstract formatDropIndex<T extends keyof S>(indexName: string, tableName: T, ifExists?: boolean): string;
  abstract dispose(): Promise<void>;

  /** Format one column while preserving dialect-specific identity syntax. */
  formatColumnDefinition(field: string, column: Column<any>): string {
    const name = this.quoteIdentifier(field);
    const type = this.mapColumnType(column.type);
    const length = column.length ? `(${column.length})` : '';
    const nullable = column.nullable === false ? ' NOT NULL' : '';
    const primary = column.primary ? ' PRIMARY KEY' : '';
    const unique = column.unique ? ' UNIQUE' : '';
    const autoIncrement = column.autoIncrement ? ' AUTOINCREMENT' : '';
    const defaultValue = column.default !== undefined
      ? ` DEFAULT ${this.formatDefaultValue(column.default)}`
      : '';
    return `${name} ${type}${length}${primary}${unique}${autoIncrement}${nullable}${defaultValue}`;
  }

  /** Whether a CREATE TABLE IF NOT EXISTS failed only because another session was creating the same table. */
  isConcurrentCreateConflict(_error: unknown): boolean {
    return false;
  }

  /** Apply widening-only schema updates that CREATE TABLE IF NOT EXISTS cannot. */
  async reconcileDefinitions(
    _definitions: ReadonlyMap<keyof S, Definition<S[keyof S]>>,
  ): Promise<void> {}
  
  // ============================================================================
  // Transaction Support (optional, default implementations)
  // ============================================================================
  
  /**
   * 是否支持事务
   */
  supportsTransactions(): boolean {
    return false;
  }
  
  /**
   * 开始事务
   */
  async beginTransaction(options?: TransactionOptions): Promise<Transaction> {
    throw new Error(`Dialect ${this.name} does not support transactions`);
  }
  
  /**
   * 格式化事务隔离级别
   */
  formatIsolationLevel(level: IsolationLevel): string {
    return level.replace(/_/g, ' ');
  }
  
  // ============================================================================
  // Aggregation Support
  // ============================================================================
  
  /**
   * 格式化聚合函数
   */
  formatAggregate(fn: string, field: string, alias?: string): string {
    const fnUpper = fn.toUpperCase();
    const aliasClause = alias ? ` AS ${this.quoteIdentifier(alias)}` : '';
    return `${fnUpper}(${field === '*' ? '*' : this.quoteIdentifier(field)})${aliasClause}`;
  }
}
export namespace Dialect {
  export type Creator<D,S extends Record<string, object>,Q> = (config: D) => Dialect<D,S,Q>;
  export type Constructor<D,S extends Record<string, object>,Q> = new (config: D) => Dialect<D,S,Q>;
  export type Factory<D,S extends Record<string, object>,Q> = Creator<D,S,Q> | Constructor<D,S,Q>;
  export function isConstructor<D,S extends Record<string, object>,Q>(fn: Factory<D,S,Q>): fn is Constructor<D,S,Q> {
    return fn.prototype && fn.prototype.constructor === fn;
  }
}
