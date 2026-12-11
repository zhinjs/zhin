import { Database, Dialect } from '../base/index.js';
import { RelatedDatabase } from '../type/related/database.js';

interface MemoryTable {
  name: string;
  schema: Record<string, any>;
  data: Record<string, any>[];
  indexes: Map<string, MemoryIndex>;
}

interface MemoryIndex {
  index: Map<any, number[]>;
  columns: string[];
  unique: boolean;
}

type WhereAst =
  | { type: 'logical'; operator: 'and' | 'or'; left: WhereAst; right: WhereAst }
  | { type: 'not'; operand: WhereAst }
  | { type: 'comparison'; field: string; operator: string; value: any }
  | { type: 'literal'; value: boolean };

interface AggregateFieldSpec {
  kind: 'aggregate';
  fn: 'COUNT' | 'SUM' | 'AVG' | 'MIN' | 'MAX';
  column: string;
  outputKey: string;
}

interface ColumnFieldSpec {
  kind: 'column';
  column: string;
  outputKey: string;
}

type SelectFieldSpec = AggregateFieldSpec | ColumnFieldSpec;

function readSqlIdentifier(sql: string, start: number): { name: string; end: number } | null {
  let i = start;
  while (i < sql.length && /\s/.test(sql[i])) i++;
  if (i >= sql.length) return null;
  if (sql[i] === '"') {
    const close = sql.indexOf('"', i + 1);
    if (close === -1) return null;
    return { name: sql.slice(i + 1, close), end: close + 1 };
  }
  let end = i;
  while (end < sql.length && /[\w]/.test(sql[end])) end++;
  if (end === i) return null;
  return { name: sql.slice(i, end), end };
}

function parseCreateIndexSql(
  sql: string,
): { indexName: string; tableName: string; columnsStr: string } | null {
  let s = sql.trim();
  if (!/^create\s/i.test(s)) return null;
  s = s.slice(7).trimStart();
  if (/^unique\s/i.test(s)) s = s.slice(6).trimStart();
  if (!/^index\s/i.test(s)) return null;
  s = s.slice(5).trimStart();
  if (/^if\s+not\s+exists\s/i.test(s)) s = s.replace(/^if\s+not\s+exists\s+/i, '').trimStart();
  const idx = readSqlIdentifier(s, 0);
  if (!idx) return null;
  s = s.slice(idx.end).trimStart();
  if (!/^on\s/i.test(s)) return null;
  s = s.slice(2).trimStart();
  const tbl = readSqlIdentifier(s, 0);
  if (!tbl) return null;
  s = s.slice(tbl.end).trimStart();
  if (!s.startsWith('(')) return null;
  const closeParen = s.indexOf(')');
  if (closeParen === -1) return null;
  const columnsStr = s.slice(1, closeParen).trim();
  if (!columnsStr) return null;
  return { indexName: idx.name, tableName: tbl.name, columnsStr };
}

/** Splits comma-separated SQL fragments while ignoring commas inside quotes or parentheses. */
function splitTopLevelComma(input: string): string[] {
  const parts: string[] = [];
  let current = '';
  let inQuote: string | null = null;
  let parenDepth = 0;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuote) {
      current += ch;
      if (ch === inQuote) {
        if (inQuote === "'" && input[i + 1] === "'") {
          current += input[++i];
        } else if (input[i - 1] !== '\\') {
          inQuote = null;
        }
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      inQuote = ch;
      current += ch;
    } else if (ch === '(') {
      parenDepth++;
      current += ch;
    } else if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
      current += ch;
    } else if (ch === ',' && parenDepth === 0) {
      if (current.trim()) parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

/** Extracts each `(...)` value tuple from an INSERT VALUES clause. */
function extractValueTuples(valuesPart: string): string[] {
  const tuples: string[] = [];
  let inQuote: string | null = null;
  let parenDepth = 0;
  let start = -1;

  for (let i = 0; i < valuesPart.length; i++) {
    const ch = valuesPart[i];
    if (inQuote) {
      if (ch === inQuote) {
        if (inQuote === "'" && valuesPart[i + 1] === "'") {
          i++;
        } else if (valuesPart[i - 1] !== '\\') {
          inQuote = null;
        }
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      inQuote = ch;
    } else if (ch === '(') {
      if (parenDepth === 0) start = i + 1;
      parenDepth++;
    } else if (ch === ')') {
      parenDepth--;
      if (parenDepth === 0 && start !== -1) {
        tuples.push(valuesPart.slice(start, i));
        start = -1;
      }
    }
  }
  return tuples;
}

/** Extracts top-level SELECT suffix clauses (`WHERE`, `GROUP BY`, `HAVING`, `ORDER BY`, `LIMIT`, `OFFSET`). */
function splitSelectClauses(tail: string): Partial<Record<'where' | 'groupBy' | 'having' | 'orderBy' | 'limit' | 'offset', string>> {
  const markers: Array<{ key: 'where' | 'groupBy' | 'having' | 'orderBy' | 'limit' | 'offset'; matchStart: number; bodyStart: number }> = [];
  let inQuote: string | null = null;
  let parenDepth = 0;

  const patterns: Array<{ key: 'where' | 'groupBy' | 'having' | 'orderBy' | 'limit' | 'offset'; regex: RegExp }> = [
    { key: 'where', regex: /^WHERE(?=\s)/i },
    { key: 'groupBy', regex: /^GROUP\s+BY(?=\s)/i },
    { key: 'having', regex: /^HAVING(?=\s)/i },
    { key: 'orderBy', regex: /^ORDER\s+BY(?=\s)/i },
    { key: 'limit', regex: /^LIMIT(?=\s)/i },
    { key: 'offset', regex: /^OFFSET(?=\s)/i },
  ];

  for (let i = 0; i < tail.length; i++) {
    const ch = tail[i];
    if (inQuote) {
      if (ch === inQuote) {
        if (inQuote === "'" && tail[i + 1] === "'") i++;
        else if (tail[i - 1] !== '\\') inQuote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      inQuote = ch;
    } else if (ch === '(') {
      parenDepth++;
    } else if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
    } else if (parenDepth === 0 && (i === 0 || /\s/.test(tail[i - 1]))) {
      const rest = tail.slice(i);
      for (const { key, regex } of patterns) {
        const m = rest.match(regex);
        if (m) {
          markers.push({ key, matchStart: i, bodyStart: i + m[0].length });
          i += m[0].length - 1;
          break;
        }
      }
    }
  }

  const out: Partial<Record<'where' | 'groupBy' | 'having' | 'orderBy' | 'limit' | 'offset', string>> = {};
  for (let i = 0; i < markers.length; i++) {
    const cur = markers[i];
    const nextStart = i + 1 < markers.length ? markers[i + 1].matchStart : tail.length;
    out[cur.key] = tail.slice(cur.bodyStart, nextStart).trim();
  }
  return out;
}

function valuesEqual(a: unknown, b: unknown): boolean {
  if (a instanceof Date && b instanceof Date) {
    return a.getTime() === b.getTime();
  }
  return a === b;
}

function compareOrderedValues(a: unknown, b: unknown): number {
  const aNull = a === null || a === undefined;
  const bNull = b === null || b === undefined;
  if (aNull && bNull) return 0;
  if (aNull) return -1;
  if (bNull) return 1;
  if (a instanceof Date && b instanceof Date) {
    return a.getTime() - b.getTime();
  }
  if (typeof a === 'number' && typeof b === 'number') {
    return a - b;
  }
  if ((a as any) < (b as any)) return -1;
  if ((a as any) > (b as any)) return 1;
  return 0;
}

function likeMatches(fieldValue: unknown, pattern: unknown): boolean {
  if (typeof fieldValue !== 'string' || typeof pattern !== 'string') return false;
  const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regexPattern = escaped.replace(/%/g, '.*').replace(/_/g, '.');
  return new RegExp(`^${regexPattern}$`, 'is').test(fieldValue);
}

function parseSelectFieldSpecs(fieldsStr: string): SelectFieldSpec[] {
  const parts = splitTopLevelComma(fieldsStr);
  return parts.map((part) => {
    const aggMatch = part.match(/^(COUNT|SUM|AVG|MIN|MAX)\s*\(\s*(\*|"?\w+"?)\s*\)(?:\s+AS\s+"?(\w+)"?)?$/i);
    if (aggMatch) {
      const fn = aggMatch[1].toUpperCase() as AggregateFieldSpec['fn'];
      const column = aggMatch[2] === '*' ? '*' : aggMatch[2].replace(/"/g, '');
      const outputKey = aggMatch[3] || part.trim();
      return { kind: 'aggregate', fn, column, outputKey };
    }
    const colMatch = part.match(/^"?(\w+)"?(?:\s+AS\s+"?(\w+)"?)?$/i);
    if (colMatch) {
      const column = colMatch[1];
      const outputKey = colMatch[2] || column;
      return { kind: 'column', column, outputKey };
    }
    const clean = part.replace(/"/g, '');
    return { kind: 'column', column: clean, outputKey: clean };
  });
}

function computeAggregateValue(fn: AggregateFieldSpec['fn'], column: string, rows: Record<string, any>[]): any {
  if (fn === 'COUNT') {
    if (column === '*') return rows.length;
    return rows.filter((row) => row[column] !== null && row[column] !== undefined).length;
  }
  const values = rows
    .map((row) => row[column])
    .filter((value) => value !== null && value !== undefined);
  if (values.length === 0) return null;

  if (fn === 'SUM' || fn === 'AVG') {
    const nums = values.filter((value): value is number => typeof value === 'number' && !Number.isNaN(value));
    if (nums.length === 0) return null;
    const total = nums.reduce((acc, n) => acc + n, 0);
    return fn === 'SUM' ? total : total / nums.length;
  }

  let best = values[0];
  for (let i = 1; i < values.length; i++) {
    const cmp = compareOrderedValues(values[i], best);
    if ((fn === 'MIN' && cmp < 0) || (fn === 'MAX' && cmp > 0)) {
      best = values[i];
    }
  }
  return best;
}

export interface MemoryConfig {}

export class MemoryDialect<S extends Record<string, object>> extends Dialect<MemoryConfig, S, string> {
  private connected = false;
  private tables: Map<string, MemoryTable> = new Map();
  private autoIncrementCounters: Map<string, Map<string, number>> = new Map();
  private declaredSchemas = new Map<string, Record<string, any>>();

  constructor(config: MemoryConfig = {}) {
    super('memory', config);
  }

  // Connection management
  isConnected(): boolean {
    return this.connected;
  }

  async connect(): Promise<void> {
    this.connected = true;
    this.tables.clear();
    this.autoIncrementCounters.clear();
  }

  async disconnect(): Promise<void> {
    this.connected = false;
    this.tables.clear();
    this.autoIncrementCounters.clear();
  }

  async healthCheck(): Promise<boolean> {
    return this.isConnected();
  }

  async query<U = any>(sql: string, params?: any[]): Promise<U> {
    if (!this.connected) {
      throw new Error('Database not connected');
    }

    const cleanSql = sql.trim().replace(/;+\s*$/, '');
    const trimmedSql = cleanSql.toLowerCase();

    if (trimmedSql.startsWith('create table')) {
      return this.executeCreateTable(cleanSql, params) as U;
    } else if (trimmedSql.startsWith('insert into')) {
      return this.executeInsert(cleanSql, params) as U;
    } else if (trimmedSql.startsWith('select')) {
      return this.executeSelect(cleanSql, params) as U;
    } else if (trimmedSql.startsWith('update')) {
      return this.executeUpdate(cleanSql, params) as U;
    } else if (trimmedSql.startsWith('delete')) {
      return this.executeDelete(cleanSql, params) as U;
    } else if (trimmedSql.startsWith('alter table')) {
      return this.executeAlterTable(cleanSql, params) as U;
    } else if (trimmedSql.startsWith('drop table')) {
      return this.executeDropTable(cleanSql, params) as U;
    } else if (trimmedSql.startsWith('drop index')) {
      return this.executeDropIndex(cleanSql, params) as U;
    } else if (trimmedSql.startsWith('create index') || trimmedSql.startsWith('create unique index')) {
      return this.executeCreateIndex(cleanSql, params) as U;
    }

    throw new Error(`Unsupported SQL: ${sql}`);
  }

  async dispose(): Promise<void> {
    await this.disconnect();
  }

  registerTableSchema(table: string, definition: Record<string, any>): void {
    this.declaredSchemas.set(table, structuredClone(definition));
  }

  // SQL generation methods
  mapColumnType(type: string): string {
    // 内存数据库不需要严格的类型映射，但保持一致性
    const typeMap: Record<string, string> = {
      text: 'TEXT',
      integer: 'INTEGER',
      bigint: 'INTEGER',
      float: 'REAL',
      boolean: 'BOOLEAN',
      date: 'DATE',
      json: 'JSON',
    };
    return typeMap[type.toLowerCase()] || 'TEXT';
  }

  quoteIdentifier(identifier: string | symbol | number): string {
    return `"${String(identifier)}"`;
  }

  getParameterPlaceholder(_index: number): string {
    return '?';
  }

  getStatementTerminator(): string {
    return ';';
  }

  formatBoolean(value: boolean): string {
    return value ? 'true' : 'false';
  }

  formatDate(value: Date): string {
    return `'${value.toISOString()}'`;
  }

  formatJson(value: any): string {
    return `'${JSON.stringify(value)}'`;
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

  formatCreateTable(tableName: keyof S, columns: string[]): string {
    return `CREATE TABLE ${this.quoteIdentifier(tableName)} (${columns.join(', ')})`;
  }

  formatAlterTable(tableName: keyof S, alterations: string[]): string {
    return `ALTER TABLE ${this.quoteIdentifier(tableName)} ${alterations.join(', ')}`;
  }

  formatDropTable(tableName: keyof S, ifExists?: boolean): string {
    const ifExistsClause = ifExists ? 'IF EXISTS ' : '';
    return `DROP TABLE ${ifExistsClause}${this.quoteIdentifier(tableName)}`;
  }

  formatDropIndex(indexName: string, tableName: keyof S, ifExists?: boolean): string {
    const ifExistsClause = ifExists ? 'IF EXISTS ' : '';
    return `DROP INDEX ${ifExistsClause}${this.quoteIdentifier(indexName)} ON ${this.quoteIdentifier(tableName)}`;
  }

  // 私有方法：SQL 执行实现
  private executeCreateTable(sql: string, _params?: any[]): any {
    const match = sql.match(/^CREATE\s+TABLE\s+(IF\s+NOT\s+EXISTS\s+)?"?(\w+)"?\s*\((.*)\)$/is);
    if (!match) {
      throw new Error(`Invalid CREATE TABLE syntax: ${sql}`);
    }

    const ifNotExists = Boolean(match[1]);
    const tableName = match[2];
    const columnsStr = match[3];

    if (ifNotExists && this.tables.has(tableName)) {
      return { affectedRows: 0 };
    }

    const schema: Record<string, any> = structuredClone(this.declaredSchemas.get(tableName) ?? {});
    const columnDefs = splitTopLevelComma(columnsStr);

    for (const colDef of columnDefs) {
      const parts = colDef.split(/\s+/);
      const columnName = parts[0].replace(/"/g, '');
      const columnType = parts[1];

      if (schema[columnName]) continue;
      const defaultMatch = colDef.match(/\bDEFAULT\s+('(?:''|\\'|[^'])*'|"(?:\\"|[^"])*"|[^\s]+)/i);
      schema[columnName] = {
        type: columnType,
        primary: colDef.toLowerCase().includes('primary key'),
        nullable: !colDef.toLowerCase().includes('not null'),
        unique: colDef.toLowerCase().includes('unique'),
        autoIncrement: colDef.toLowerCase().includes('auto_increment') || colDef.toLowerCase().includes('autoincrement'),
        ...(defaultMatch ? { default: this.parseValue(defaultMatch[1]) } : {}),
      };
    }

    const table: MemoryTable = {
      name: tableName,
      schema,
      data: [],
      indexes: new Map(),
    };

    this.tables.set(tableName, table);
    this.autoIncrementCounters.set(tableName, new Map());

    return { affectedRows: 0 };
  }

  private executeInsert(sql: string, params: any[] = []): any {
    const match = sql.match(/^INSERT\s+INTO\s+"?(\w+)"?\s*\((.*?)\)\s*VALUES\s*(.+)$/is);
    if (!match) {
      throw new Error(`Invalid INSERT syntax: ${sql}`);
    }

    const tableName = match[1];
    const columnsStr = match[2];
    const valuesPart = match[3];

    const table = this.tables.get(tableName);
    if (!table) {
      throw new Error(`Table ${tableName} does not exist`);
    }

    const columns = splitTopLevelComma(columnsStr).map((col) => col.replace(/"/g, ''));
    const tuples = extractValueTuples(valuesPart);
    if (tuples.length === 0) {
      throw new Error(`Invalid INSERT syntax: ${sql}`);
    }

    const remainingParams = [...(params ?? [])];
    const inserted: Record<string, any>[] = [];

    for (const tuple of tuples) {
      const rawValues = splitTopLevelComma(tuple);
      const values = rawValues.map((token) => (token === '?' ? remainingParams.shift() : this.parseValue(token)));
      const record: Record<string, any> = {};

      columns.forEach((col, index) => {
        if (index < values.length) {
          record[col] = values[index];
        }
      });

      const counter = this.autoIncrementCounters.get(tableName)!;
      for (const [columnName, columnDef] of Object.entries(table.schema)) {
        if (columnDef.autoIncrement && columnDef.primary) {
          const currentId = counter.get(columnName) || 0;
          if (record[columnName] === undefined || record[columnName] === null) {
            const nextId = currentId + 1;
            counter.set(columnName, nextId);
            record[columnName] = nextId;
          } else if (typeof record[columnName] === 'number' && record[columnName] > currentId) {
            counter.set(columnName, record[columnName]);
          }
        }
        if (!(columnName in record) && columnDef.default !== undefined) {
          record[columnName] = structuredClone(columnDef.default);
        }
      }

      table.data.push(record);
      inserted.push({ ...record });
    }

    if (inserted.length === 1) {
      return inserted[0];
    }
    return { affectedRows: inserted.length };
  }

  private executeSelect(sql: string, params: any[] = []): any {
    const selectMatch = sql.match(/^SELECT\s+(.*?)\s+FROM\s+"?(\w+)"?(?:\s+(.*))?$/is);
    if (!selectMatch) {
      throw new Error(`Invalid SELECT syntax: ${sql}`);
    }

    const fieldsStr = selectMatch[1].trim();
    const tableName = selectMatch[2];
    const tail = selectMatch[3]?.trim() ?? '';

    const table = this.tables.get(tableName);
    if (!table) {
      throw new Error(`Table ${tableName} does not exist`);
    }

    const clauses = splitSelectClauses(tail);
    const remainingParams = [...(params ?? [])];

    let results = [...table.data];
    if (clauses.where) {
      results = this.applyWhereCondition(results, clauses.where, remainingParams);
    }

    const fieldSpecs = fieldsStr === '*' ? null : parseSelectFieldSpecs(fieldsStr);
    const hasAggregate = Boolean(fieldSpecs?.some((spec) => spec.kind === 'aggregate'));

    if (hasAggregate || clauses.groupBy) {
      const specs = fieldSpecs ?? [];
      const groupCols = clauses.groupBy
        ? splitTopLevelComma(clauses.groupBy).map((c) => c.replace(/"/g, ''))
        : [];

      const groups: Array<{ rows: Record<string, any>[] }> = [];
      if (groupCols.length > 0) {
        const grouped = new Map<string, Record<string, any>[]>();
        for (const row of results) {
          const key = groupCols
            .map((col) => {
              const v = row[col];
              if (v === null) return 'null';
              if (v === undefined) return 'undefined';
              if (v instanceof Date) return `date:${v.getTime()}`;
              return `${typeof v}:${String(v)}`;
            })
            .join('\u0000');
          let bucket = grouped.get(key);
          if (!bucket) {
            bucket = [];
            grouped.set(key, bucket);
          }
          bucket.push(row);
        }
        for (const rows of grouped.values()) {
          groups.push({ rows });
        }
      } else {
        groups.push({ rows: results });
      }

      results = groups.map(({ rows }) => {
        const out: Record<string, any> = {};
        for (const spec of specs) {
          if (spec.kind === 'aggregate') {
            out[spec.outputKey] = computeAggregateValue(spec.fn, spec.column, rows);
          } else {
            out[spec.outputKey] = rows[0]?.[spec.column];
          }
        }
        return out;
      });

      if (clauses.having) {
        results = this.applyWhereCondition(results, clauses.having, remainingParams);
      }

      if (clauses.orderBy) {
        results = this.applyOrderBy(results, clauses.orderBy);
      }
      results = this.applySliceClauses(results, clauses.limit, clauses.offset);
      return results;
    }

    if (clauses.orderBy) {
      results = this.applyOrderBy(results, clauses.orderBy);
    }

    results = this.applySliceClauses(results, clauses.limit, clauses.offset);

    if (!fieldSpecs) {
      return results.map((row) => ({ ...row }));
    }

    return results.map((row) => {
      const newRow: Record<string, any> = {};
      for (const spec of fieldSpecs) {
        if (spec.kind === 'column' && spec.column in row) {
          newRow[spec.outputKey] = row[spec.column];
        }
      }
      return newRow;
    });
  }

  private applySliceClauses(results: any[], limitStr?: string, offsetStr?: string): any[] {
    const offset = offsetStr !== undefined ? parseInt(offsetStr, 10) : 0;
    if (limitStr !== undefined) {
      const limit = parseInt(limitStr, 10);
      return results.slice(offset, offset + limit);
    }
    if (offsetStr !== undefined) {
      return results.slice(offset);
    }
    return results;
  }

  private executeUpdate(sql: string, params: any[] = []): any {
    const match = sql.match(/^UPDATE\s+"?(\w+)"?\s+SET\s+(.*?)(?:\s+WHERE\s+(.*))?$/is);
    if (!match) {
      throw new Error(`Invalid UPDATE syntax: ${sql}`);
    }

    const tableName = match[1];
    const setClause = match[2];
    const whereClause = match[3];

    const table = this.tables.get(tableName);
    if (!table) {
      throw new Error(`Table ${tableName} does not exist`);
    }

    const remainingParams = [...(params ?? [])];
    const setPairs = splitTopLevelComma(setClause);
    const updates: Record<string, any> = {};

    for (const pair of setPairs) {
      const eqIndex = pair.indexOf('=');
      if (eqIndex === -1) {
        throw new Error(`Invalid SET clause in UPDATE: ${pair}`);
      }
      const fieldName = pair.slice(0, eqIndex).trim().replace(/"/g, '');
      const rhs = pair.slice(eqIndex + 1).trim();
      updates[fieldName] = rhs === '?' ? remainingParams.shift() : this.parseValue(rhs);
    }

    let targets = table.data;
    if (whereClause) {
      targets = this.applyWhereCondition([...table.data], whereClause, remainingParams);
    }

    let affectedRows = 0;
    for (const row of targets) {
      Object.assign(row, updates);
      affectedRows++;
    }

    return { affectedRows };
  }

  private executeDelete(sql: string, params: any[] = []): any {
    const match = sql.match(/^DELETE\s+FROM\s+"?(\w+)"?(?:\s+WHERE\s+(.*))?$/is);
    if (!match) {
      throw new Error(`Invalid DELETE syntax: ${sql}`);
    }

    const tableName = match[1];
    const whereClause = match[2];

    const table = this.tables.get(tableName);
    if (!table) {
      throw new Error(`Table ${tableName} does not exist`);
    }

    let toDelete = [...table.data];
    if (whereClause) {
      toDelete = this.applyWhereCondition(toDelete, whereClause, [...(params ?? [])]);
    }

    const affectedRows = toDelete.length;
    const deleteSet = new Set(toDelete);
    table.data = table.data.filter((row) => !deleteSet.has(row));

    return { affectedRows };
  }

  private executeAlterTable(sql: string, _params?: any[]): any {
    const match = sql.match(/^ALTER\s+TABLE\s+"?(\w+)"?\s+(.*)$/is);
    if (!match) {
      throw new Error(`Invalid ALTER TABLE syntax: ${sql}`);
    }

    const tableName = match[1];
    const alteration = match[2].trim();

    const table = this.tables.get(tableName);
    if (!table) {
      throw new Error(`Table ${tableName} does not exist`);
    }

    const addMatch = alteration.match(/^ADD\s+COLUMN\s+"?(\w+)"?\s+(\w+)/i);
    if (addMatch) {
      const columnName = addMatch[1];
      const columnType = addMatch[2];
      const defaultMatch = alteration.match(/\bDEFAULT\s+('(?:''|\\'|[^'])*'|"(?:\\"|[^"])*"|[^\s]+)/i);
      const defaultValue = defaultMatch ? this.parseValue(defaultMatch[1]) : null;
      table.schema[columnName] = {
        type: columnType,
        nullable: !alteration.toLowerCase().includes('not null'),
        ...(defaultMatch ? { default: defaultValue } : {}),
      };
      for (const row of table.data) {
        row[columnName] = structuredClone(defaultValue);
      }
      return { affectedRows: 0 };
    }

    const dropMatch = alteration.match(/^DROP\s+COLUMN\s+"?(\w+)"?/i);
    if (dropMatch) {
      const columnName = dropMatch[1];
      delete table.schema[columnName];
      for (const row of table.data) {
        delete row[columnName];
      }
    }

    return { affectedRows: 0 };
  }

  private executeDropTable(sql: string, _params?: any[]): any {
    const match = sql.match(/^DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?"?(\w+)"?/i);
    if (!match) {
      throw new Error(`Invalid DROP TABLE syntax: ${sql}`);
    }

    const tableName = match[1];
    const ifExists = sql.toLowerCase().includes('if exists');

    const table = this.tables.get(tableName);
    if (!table) {
      if (ifExists) {
        return { affectedRows: 0 };
      } else {
        throw new Error(`Table ${tableName} does not exist`);
      }
    }

    this.tables.delete(tableName);
    this.autoIncrementCounters.delete(tableName);

    return { affectedRows: 0 };
  }

  private executeDropIndex(sql: string, _params?: any[]): any {
    const match = sql.match(/^DROP\s+INDEX\s+(?:IF\s+EXISTS\s+)?"?(\w+)"?\s+ON\s+"?(\w+)"?/i);
    if (!match) {
      throw new Error(`Invalid DROP INDEX syntax: ${sql}`);
    }

    const indexName = match[1];
    const tableName = match[2];
    const ifExists = sql.toLowerCase().includes('if exists');

    const table = this.tables.get(tableName);
    if (!table) {
      if (ifExists) {
        return { affectedRows: 0 };
      } else {
        throw new Error(`Table ${tableName} does not exist`);
      }
    }

    const indexExists = table.indexes.has(indexName);
    if (!indexExists) {
      if (ifExists) {
        return { affectedRows: 0 };
      } else {
        throw new Error(`Index ${indexName} does not exist on table ${tableName}`);
      }
    }

    table.indexes.delete(indexName);
    return { affectedRows: 0 };
  }

  private executeCreateIndex(sql: string, _params?: any[]): any {
    if (sql.length > 4096) {
      throw new Error('CREATE INDEX statement too long');
    }
    const match = parseCreateIndexSql(sql);
    if (!match) {
      throw new Error(`Invalid CREATE INDEX syntax: ${sql}`);
    }

    const { indexName, tableName, columnsStr } = match;
    const unique = sql.toLowerCase().includes('unique');
    const ifNotExists = sql.toLowerCase().includes('if not exists');

    const table = this.tables.get(tableName);
    if (!table) {
      throw new Error(`Table ${tableName} does not exist`);
    }

    if (table.indexes.has(indexName)) {
      if (ifNotExists) {
        return { affectedRows: 0 };
      } else {
        throw new Error(`Index ${indexName} already exists on table ${tableName}`);
      }
    }

    const columns = columnsStr.split(',').map((col) => col.trim().replace(/"/g, ''));

    for (const column of columns) {
      if (!(column in table.schema)) {
        throw new Error(`Column ${column} does not exist in table ${tableName}`);
      }
    }

    const indexMap = new Map<any, number[]>();

    table.data.forEach((row, rowIndex) => {
      const key = columns.map((col) => row[col]).join('|');
      if (!indexMap.has(key)) {
        indexMap.set(key, []);
      }
      indexMap.get(key)!.push(rowIndex);
    });

    table.indexes.set(indexName, { index: indexMap, columns, unique });
    return { affectedRows: 0 };
  }

  private parseValue(value: string): any {
    value = value.trim();

    if (value === '?') return undefined;
    if (value.toUpperCase() === 'NULL') return null;
    if (value.toLowerCase() === 'true') return true;
    if (value.toLowerCase() === 'false') return false;

    if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) {
      return this.unescapeString(value.slice(1, -1).replace(/''/g, "'"));
    }
    if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
      return this.unescapeString(value.slice(1, -1));
    }

    if (!isNaN(Number(value)) && value !== '') {
      return Number(value);
    }

    if (value.startsWith('{') && value.endsWith('}')) {
      try {
        return JSON.parse(value);
      } catch {
        return value;
      }
    }

    if (value.startsWith('[') && value.endsWith(']')) {
      try {
        return JSON.parse(value);
      } catch {
        return value;
      }
    }

    if (this.isDateString(value)) {
      return new Date(value);
    }

    return value;
  }

  private unescapeString(str: string): string {
    return str
      .replace(/\\'/g, "'")
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, '\\')
      .replace(/\\n/g, '\n')
      .replace(/\\r/g, '\r')
      .replace(/\\t/g, '\t');
  }

  private isDateString(str: string): boolean {
    const dateRegex = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d{3})?Z?)?$/;
    return dateRegex.test(str) && !isNaN(Date.parse(str));
  }

  private applyWhereCondition(data: any[], whereClause: string, params: any[]): any[] {
    if (!whereClause.trim()) return data;
    const condition = this.parseWhereClause(whereClause, params);
    return data.filter((row) => this.evaluateCondition(row, condition));
  }

  private parseWhereClause(whereClause: string, params: any[]): WhereAst {
    const tokens = this.tokenizeWhereClause(whereClause);
    const ast = this.parseOrExpression(tokens, params);
    if (tokens.length > 0) {
      throw new Error(`Unexpected token in WHERE clause: ${tokens[0]}`);
    }
    return ast;
  }

  private tokenizeWhereClause(whereClause: string): string[] {
    const tokens: string[] = [];
    let current = '';
    let inString = false;
    let stringChar = '';

    const flush = () => {
      if (current.trim()) {
        tokens.push(current.trim());
        current = '';
      }
    };

    for (let i = 0; i < whereClause.length; i++) {
      const char = whereClause[i];

      if (inString) {
        current += char;
        if (char === stringChar) {
          if (stringChar === "'" && whereClause[i + 1] === "'") {
            current += whereClause[++i];
          } else if (whereClause[i - 1] !== '\\') {
            inString = false;
          }
        }
        continue;
      }

      if (char === "'" || char === '"') {
        flush();
        inString = true;
        stringChar = char;
        current += char;
      } else if (char === '(' || char === ')' || char === ',') {
        flush();
        tokens.push(char);
      } else if (/\s/.test(char)) {
        flush();
      } else if (/[=<>!]/.test(char)) {
        flush();
        const twoChar = whereClause.slice(i, i + 2);
        if (twoChar === '<>' || twoChar === '!=' || twoChar === '>=' || twoChar === '<=') {
          tokens.push(twoChar);
          i += 1;
        } else {
          tokens.push(char);
        }
      } else {
        current += char;
      }
    }

    flush();
    return tokens;
  }

  private parseOrExpression(tokens: string[], params: any[]): WhereAst {
    let result = this.parseAndExpression(tokens, params);
    while (tokens.length > 0 && tokens[0].toUpperCase() === 'OR') {
      tokens.shift();
      const right = this.parseAndExpression(tokens, params);
      result = { type: 'logical', operator: 'or', left: result, right };
    }
    return result;
  }

  private parseAndExpression(tokens: string[], params: any[]): WhereAst {
    let result = this.parseNotExpression(tokens, params);
    while (tokens.length > 0 && tokens[0].toUpperCase() === 'AND') {
      tokens.shift();
      const right = this.parseNotExpression(tokens, params);
      result = { type: 'logical', operator: 'and', left: result, right };
    }
    return result;
  }

  private parseNotExpression(tokens: string[], params: any[]): WhereAst {
    if (tokens.length > 0 && tokens[0].toUpperCase() === 'NOT') {
      tokens.shift();
      return { type: 'not', operand: this.parseNotExpression(tokens, params) };
    }
    return this.parseComparisonExpression(tokens, params);
  }

  private readConditionValue(tokens: string[], params: any[]): any {
    const raw = tokens.shift();
    if (raw === undefined) {
      throw new Error('Unexpected end of WHERE clause');
    }
    return raw === '?' ? params.shift() : this.parseValue(raw);
  }

  private parseParenValueList(tokens: string[], params: any[]): any[] {
    if (tokens.shift() !== '(') {
      throw new Error('Expected ( for IN value list');
    }
    const items: any[] = [];
    while (tokens.length > 0 && tokens[0] !== ')') {
      if (tokens[0] === ',') {
        tokens.shift();
        continue;
      }
      items.push(this.readConditionValue(tokens, params));
    }
    if (tokens.shift() !== ')') {
      throw new Error('Expected ) for IN value list');
    }
    return items;
  }

  private parseComparisonExpression(tokens: string[], params: any[]): WhereAst {
    if (tokens.length > 0 && tokens[0] === '(') {
      tokens.shift();
      const result = this.parseOrExpression(tokens, params);
      if (tokens.shift() !== ')') {
        throw new Error('Unmatched ( in WHERE clause');
      }
      return result;
    }

    const fieldToken = tokens.shift();
    if (!fieldToken) {
      throw new Error('Invalid comparison expression');
    }

    // Constant numeric predicate emitted by RelatedDatabase for empty $in (1=0).
    if (!fieldToken.startsWith('"') && !fieldToken.startsWith("'") && !isNaN(Number(fieldToken))) {
      const op = tokens.shift();
      if (op === '=') {
        const rhs = this.readConditionValue(tokens, params);
        return { type: 'literal', value: Number(fieldToken) === rhs };
      }
      throw new Error('Invalid literal comparison expression');
    }

    const field = fieldToken.replace(/"/g, '');
    const opToken = tokens.shift();
    if (!opToken) {
      throw new Error('Invalid comparison expression');
    }
    const opUpper = opToken.toUpperCase();

    if (opUpper === 'IS') {
      const next = tokens[0]?.toUpperCase();
      if (next === 'NOT' && tokens[1]?.toUpperCase() === 'NULL') {
        tokens.splice(0, 2);
        return { type: 'comparison', field, operator: 'IS NOT NULL', value: null };
      }
      if (next === 'NULL') {
        tokens.shift();
        return { type: 'comparison', field, operator: 'IS NULL', value: null };
      }
      throw new Error('Invalid IS NULL expression');
    }

    if (opUpper === 'NOT') {
      const subOp = tokens.shift()?.toUpperCase();
      if (subOp === 'IN') {
        return { type: 'comparison', field, operator: 'NOT IN', value: this.parseParenValueList(tokens, params) };
      }
      if (subOp === 'LIKE') {
        return { type: 'comparison', field, operator: 'NOT LIKE', value: this.readConditionValue(tokens, params) };
      }
      if (subOp === 'BETWEEN') {
        const low = this.readConditionValue(tokens, params);
        if (tokens.shift()?.toUpperCase() !== 'AND') {
          throw new Error('Expected AND in NOT BETWEEN expression');
        }
        const high = this.readConditionValue(tokens, params);
        return { type: 'comparison', field, operator: 'NOT BETWEEN', value: [low, high] };
      }
      throw new Error(`Unsupported NOT operator: ${subOp}`);
    }

    if (opUpper === 'IN') {
      return { type: 'comparison', field, operator: 'IN', value: this.parseParenValueList(tokens, params) };
    }

    if (opUpper === 'BETWEEN') {
      const low = this.readConditionValue(tokens, params);
      if (tokens.shift()?.toUpperCase() !== 'AND') {
        throw new Error('Expected AND in BETWEEN expression');
      }
      const high = this.readConditionValue(tokens, params);
      return { type: 'comparison', field, operator: 'BETWEEN', value: [low, high] };
    }

    const normalizedOp = opUpper === 'LIKE' ? 'LIKE' : opToken;
    const value = this.readConditionValue(tokens, params);
    return { type: 'comparison', field, operator: normalizedOp, value };
  }

  private evaluateCondition(row: any, condition: WhereAst): boolean {
    switch (condition.type) {
      case 'literal':
        return condition.value;
      case 'not':
        return !this.evaluateCondition(row, condition.operand);
      case 'logical': {
        const left = this.evaluateCondition(row, condition.left);
        if (condition.operator === 'and') {
          return left && this.evaluateCondition(row, condition.right);
        }
        return left || this.evaluateCondition(row, condition.right);
      }
      case 'comparison':
        return this.evaluateComparison(row[condition.field], condition.operator, condition.value);
    }
  }

  private evaluateComparison(fieldValue: any, operator: string, value: any): boolean {
    switch (operator) {
      case '=':
        if (fieldValue == null || value == null) return false;
        return valuesEqual(fieldValue, value);
      case '!=':
      case '<>':
        if (fieldValue == null || value == null) return false;
        return !valuesEqual(fieldValue, value);
      case '>':
        if (fieldValue == null || value == null) return false;
        return compareOrderedValues(fieldValue, value) > 0;
      case '>=':
        if (fieldValue == null || value == null) return false;
        return compareOrderedValues(fieldValue, value) >= 0;
      case '<':
        if (fieldValue == null || value == null) return false;
        return compareOrderedValues(fieldValue, value) < 0;
      case '<=':
        if (fieldValue == null || value == null) return false;
        return compareOrderedValues(fieldValue, value) <= 0;
      case 'LIKE':
        return likeMatches(fieldValue, value);
      case 'NOT LIKE':
        if (typeof fieldValue !== 'string' || typeof value !== 'string') return false;
        return !likeMatches(fieldValue, value);
      case 'IN':
        if (!Array.isArray(value) || fieldValue === undefined) return false;
        return value.some((item) => valuesEqual(fieldValue, item));
      case 'NOT IN':
        if (!Array.isArray(value)) return true;
        if (fieldValue === null || fieldValue === undefined) return false;
        return !value.some((item) => valuesEqual(fieldValue, item));
      case 'IS NULL':
        return fieldValue === null || fieldValue === undefined;
      case 'IS NOT NULL':
        return fieldValue !== null && fieldValue !== undefined;
      case 'BETWEEN':
        if (!Array.isArray(value) || value.length !== 2 || fieldValue == null) return false;
        return compareOrderedValues(fieldValue, value[0]) >= 0 && compareOrderedValues(fieldValue, value[1]) <= 0;
      case 'NOT BETWEEN':
        if (!Array.isArray(value) || value.length !== 2 || fieldValue == null) return false;
        return compareOrderedValues(fieldValue, value[0]) < 0 || compareOrderedValues(fieldValue, value[1]) > 0;
      default:
        throw new Error(`Unsupported comparison operator: ${operator}`);
    }
  }

  private applyOrderBy(data: any[], orderClause: string): any[] {
    const orderParts = orderClause.split(',').map((part) => part.trim());

    return data.sort((a, b) => {
      for (const part of orderParts) {
        const match = part.match(/"?(\w+)"?\s*(ASC|DESC)?/i);
        if (!match) continue;

        const field = match[1];
        const direction = (match[2] || 'ASC').toUpperCase();

        let comparison = compareOrderedValues(a[field], b[field]);
        if (direction === 'DESC') comparison *= -1;
        if (comparison !== 0) return comparison;
      }
      return 0;
    });
  }
}

export class Memory<S extends Record<string, object>> extends RelatedDatabase<MemoryConfig, S> {
  constructor(config: MemoryConfig = {}, definitions?: Database.DefinitionObj<S>) {
    super(new MemoryDialect<S>(config), definitions);
  }
}
