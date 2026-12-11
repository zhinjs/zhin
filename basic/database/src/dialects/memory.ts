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

function skipSqlWhitespace(sql: string, start: number): number {
  let i = start;
  while (i < sql.length && /\s/.test(sql[i])) i++;
  return i;
}

function readSqlKeyword(sql: string, start: number, keyword: string): number {
  const pos = skipSqlWhitespace(sql, start);
  const end = pos + keyword.length;
  if (end > sql.length) return -1;
  if (sql.slice(pos, end).toUpperCase() !== keyword) return -1;
  if (end < sql.length && /[\w]/.test(sql[end])) return -1;
  return end;
}

function stripTrailingSemicolons(sql: string): string {
  const trimmed = sql.trim();
  let end = trimmed.length;
  while (end > 0 && (trimmed[end - 1] === ';' || /\s/.test(trimmed[end - 1]))) {
    end--;
  }
  return trimmed.slice(0, end);
}

function findMatchingParen(sql: string, openIndex: number): number {
  if (sql[openIndex] !== '(') return -1;
  let inQuote: string | null = null;
  let depth = 0;

  for (let i = openIndex; i < sql.length; i++) {
    const ch = sql[i];
    if (inQuote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === inQuote) {
        if (inQuote === "'" && sql[i + 1] === "'") i++;
        else inQuote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      inQuote = ch;
    } else if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function readSqlIdentifier(sql: string, start: number): { name: string; end: number } | null {
  const i = skipSqlWhitespace(sql, start);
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

function readSqlKeywordSequence(sql: string, start: number, keywords: readonly string[]): number {
  let pos = start;
  for (const kw of keywords) {
    pos = readSqlKeyword(sql, pos, kw);
    if (pos === -1 || pos >= sql.length || !/\s/.test(sql[pos])) return -1;
  }
  return pos;
}

function parseCreateTableSql(
  sql: string,
): { tableName: string; columnsStr: string; ifNotExists: boolean } | null {
  let pos = readSqlKeywordSequence(sql, 0, ['CREATE', 'TABLE']);
  if (pos === -1) return null;
  let ifNotExists = false;
  const ifNotExistsEnd = readSqlKeywordSequence(sql, pos, ['IF', 'NOT', 'EXISTS']);
  if (ifNotExistsEnd !== -1) {
    ifNotExists = true;
    pos = ifNotExistsEnd;
  }
  const tbl = readSqlIdentifier(sql, pos);
  if (!tbl) return null;
  const openParen = skipSqlWhitespace(sql, tbl.end);
  if (sql[openParen] !== '(') return null;
  const closeParen = findMatchingParen(sql, openParen);
  if (closeParen === -1 || skipSqlWhitespace(sql, closeParen + 1) !== sql.length) return null;
  return { tableName: tbl.name, columnsStr: sql.slice(openParen + 1, closeParen), ifNotExists };
}

function parseCreateIndexSql(
  sql: string,
): { indexName: string; tableName: string; columnsStr: string; unique: boolean; ifNotExists: boolean } | null {
  let pos = readSqlKeywordSequence(sql, 0, ['CREATE']);
  if (pos === -1) return null;
  let unique = false;
  const uniqueEnd = readSqlKeywordSequence(sql, pos, ['UNIQUE']);
  if (uniqueEnd !== -1) {
    unique = true;
    pos = uniqueEnd;
  }
  pos = readSqlKeywordSequence(sql, pos, ['INDEX']);
  if (pos === -1) return null;
  let ifNotExists = false;
  const ifNotExistsEnd = readSqlKeywordSequence(sql, pos, ['IF', 'NOT', 'EXISTS']);
  if (ifNotExistsEnd !== -1) {
    ifNotExists = true;
    pos = ifNotExistsEnd;
  }
  const idx = readSqlIdentifier(sql, pos);
  if (!idx) return null;
  pos = readSqlKeywordSequence(sql, idx.end, ['ON']);
  if (pos === -1) return null;
  const tbl = readSqlIdentifier(sql, pos);
  if (!tbl) return null;
  const openParen = skipSqlWhitespace(sql, tbl.end);
  if (sql[openParen] !== '(') return null;
  const closeParen = sql.indexOf(')', openParen + 1);
  if (closeParen === -1) return null;
  const columnsStr = sql.slice(openParen + 1, closeParen).trim();
  if (!columnsStr) return null;
  return { indexName: idx.name, tableName: tbl.name, columnsStr, unique, ifNotExists };
}

function parseInsertSql(sql: string): { tableName: string; columnsStr: string; valuesPart: string } | null {
  let pos = readSqlKeyword(sql, 0, 'INSERT');
  if (pos === -1 || pos >= sql.length || !/\s/.test(sql[pos])) return null;
  pos = readSqlKeyword(sql, pos, 'INTO');
  if (pos === -1 || pos >= sql.length || !/\s/.test(sql[pos])) return null;
  const tbl = readSqlIdentifier(sql, pos);
  if (!tbl) return null;
  const openParen = skipSqlWhitespace(sql, tbl.end);
  if (sql[openParen] !== '(') return null;
  const closeParen = findMatchingParen(sql, openParen);
  if (closeParen === -1) return null;
  const columnsStr = sql.slice(openParen + 1, closeParen);
  const valuesKeywordEnd = readSqlKeyword(sql, closeParen + 1, 'VALUES');
  if (valuesKeywordEnd === -1) return null;
  const valuesStart = skipSqlWhitespace(sql, valuesKeywordEnd);
  if (valuesStart >= sql.length) return null;
  if (valuesStart === valuesKeywordEnd && sql[valuesStart] !== '(') return null;
  const valuesPart = sql.slice(valuesStart);
  if (!valuesPart) return null;
  return { tableName: tbl.name, columnsStr, valuesPart };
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

function matchSqlKeywordsAt(input: string, index: number, keywords: readonly string[]): number {
  let pos = index;
  for (let k = 0; k < keywords.length; k++) {
    const kw = keywords[k];
    if (k > 0) {
      const wsStart = pos;
      pos = skipSqlWhitespace(input, pos);
      if (pos === wsStart) return -1;
    }
    const end = pos + kw.length;
    if (end > input.length) return -1;
    if (input.slice(pos, end).toUpperCase() !== kw) return -1;
    pos = end;
  }
  if (pos < input.length && !/\s/.test(input[pos])) return -1;
  return pos;
}

/** Scans SQL outside quotes and parentheses for top-level clause keywords. */
function scanTopLevelClauses<K extends string>(
  input: string,
  clauses: ReadonlyArray<{ key: K; keywords: readonly string[] }>,
): Array<{ key: K; matchStart: number; bodyStart: number }> {
  const markers: Array<{ key: K; matchStart: number; bodyStart: number }> = [];
  let inQuote: string | null = null;
  let parenDepth = 0;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === inQuote) {
        if (inQuote === "'" && input[i + 1] === "'") i++;
        else inQuote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      inQuote = ch;
    } else if (ch === '(') {
      parenDepth++;
    } else if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
    } else if (parenDepth === 0 && (i === 0 || /[\s'")]/.test(input[i - 1]))) {
      for (const { key, keywords } of clauses) {
        const bodyStart = matchSqlKeywordsAt(input, i, keywords);
        if (bodyStart !== -1) {
          markers.push({ key, matchStart: i, bodyStart });
          i = bodyStart - 1;
          break;
        }
      }
    }
  }
  return markers;
}

function parseSelectSql(sql: string): { fieldsStr: string; tableName: string; tail: string } | null {
  const selectEnd = readSqlKeyword(sql, 0, 'SELECT');
  if (selectEnd === -1 || selectEnd >= sql.length || !/\s/.test(sql[selectEnd])) return null;
  const fieldsStart = skipSqlWhitespace(sql, selectEnd);
  const rest = sql.slice(fieldsStart);
  const [fromMarker] = scanTopLevelClauses(rest, [{ key: 'from', keywords: ['FROM'] }]);
  if (!fromMarker || fromMarker.bodyStart >= rest.length || !/\s/.test(rest[fromMarker.bodyStart])) {
    return null;
  }
  const fieldsStr = rest.slice(0, fromMarker.matchStart).trim();
  if (!fieldsStr) return null;
  const tbl = readSqlIdentifier(rest, fromMarker.bodyStart);
  if (!tbl) return null;
  if (tbl.end < rest.length && !/\s/.test(rest[tbl.end])) return null;
  const tail = rest.slice(tbl.end).trim();
  return { fieldsStr, tableName: tbl.name, tail };
}

function parseUpdateSql(sql: string): { tableName: string; setClause: string; whereClause?: string } | null {
  const updateEnd = readSqlKeyword(sql, 0, 'UPDATE');
  if (updateEnd === -1 || updateEnd >= sql.length || !/\s/.test(sql[updateEnd])) return null;
  const tbl = readSqlIdentifier(sql, updateEnd);
  if (!tbl) return null;
  const setEnd = readSqlKeyword(sql, tbl.end, 'SET');
  if (setEnd === -1 || setEnd >= sql.length || !/\s/.test(sql[setEnd])) return null;
  const body = sql.slice(setEnd).trimStart();
  const { setClause, whereClause } = splitUpdateClauses(body);
  if (!setClause || (whereClause !== undefined && !whereClause)) return null;
  return { tableName: tbl.name, setClause, whereClause };
}

function parseDeleteSql(sql: string): { tableName: string; whereClause?: string } | null {
  let pos = readSqlKeyword(sql, 0, 'DELETE');
  if (pos === -1 || pos >= sql.length || !/\s/.test(sql[pos])) return null;
  pos = readSqlKeyword(sql, pos, 'FROM');
  if (pos === -1 || pos >= sql.length || !/\s/.test(sql[pos])) return null;
  const tbl = readSqlIdentifier(sql, pos);
  if (!tbl) return null;
  const rest = sql.slice(tbl.end).trim();
  if (!rest) return { tableName: tbl.name };
  if (tbl.end < sql.length && !/\s/.test(sql[tbl.end])) return null;
  const whereEnd = readSqlKeyword(rest, 0, 'WHERE');
  if (whereEnd !== 5 || whereEnd >= rest.length || !/\s/.test(rest[whereEnd])) return null;
  const whereClause = rest.slice(whereEnd).trim();
  if (!whereClause) return null;
  return { tableName: tbl.name, whereClause };
}

function extractDefaultToken(fragment: string): string | null {
  let inQuote: string | null = null;
  let parenDepth = 0;

  for (let i = 0; i < fragment.length; i++) {
    const ch = fragment[i];
    if (inQuote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === inQuote) {
        if (inQuote === "'" && fragment[i + 1] === "'") i++;
        else inQuote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      inQuote = ch;
    } else if (ch === '(') {
      parenDepth++;
    } else if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
    } else if (parenDepth === 0 && (i === 0 || /\s/.test(fragment[i - 1]))) {
      const end = matchSqlKeywordsAt(fragment, i, ['DEFAULT']);
      if (end !== -1 && end < fragment.length && /\s/.test(fragment[end])) {
        const valStart = skipSqlWhitespace(fragment, end);
        if (valStart >= fragment.length) return null;
        const first = fragment[valStart];
        if (first === "'" || first === '"') {
          let j = valStart + 1;
          while (j < fragment.length) {
            if (fragment[j] === '\\') {
              j += 2;
              continue;
            }
            if (fragment[j] === first) {
              if (first === "'" && fragment[j + 1] === "'") {
                j += 2;
                continue;
              }
              return fragment.slice(valStart, j + 1);
            }
            j++;
          }
          return null;
        }
        let j = valStart;
        while (j < fragment.length && !/\s/.test(fragment[j])) j++;
        return fragment.slice(valStart, j);
      }
    }
  }
  return null;
}

/** Extracts top-level SELECT suffix clauses (`WHERE`, `GROUP BY`, `HAVING`, `ORDER BY`, `LIMIT`, `OFFSET`). */
function splitSelectClauses(tail: string): Partial<Record<'where' | 'groupBy' | 'having' | 'orderBy' | 'limit' | 'offset', string>> {
  const clauses: Array<{ key: 'where' | 'groupBy' | 'having' | 'orderBy' | 'limit' | 'offset'; keywords: readonly string[] }> = [
    { key: 'where', keywords: ['WHERE'] },
    { key: 'groupBy', keywords: ['GROUP', 'BY'] },
    { key: 'having', keywords: ['HAVING'] },
    { key: 'orderBy', keywords: ['ORDER', 'BY'] },
    { key: 'limit', keywords: ['LIMIT'] },
    { key: 'offset', keywords: ['OFFSET'] },
  ];
  const markers = scanTopLevelClauses(tail, clauses);

  const out: Partial<Record<'where' | 'groupBy' | 'having' | 'orderBy' | 'limit' | 'offset', string>> = {};
  for (let i = 0; i < markers.length; i++) {
    const cur = markers[i];
    const nextStart = i + 1 < markers.length ? markers[i + 1].matchStart : tail.length;
    out[cur.key] = tail.slice(cur.bodyStart, nextStart).trim();
  }
  return out;
}

/** Splits an `UPDATE ... SET <body>` body into `setClause` and optional `whereClause` outside quotes/parens. */
function splitUpdateClauses(body: string): { setClause: string; whereClause?: string } {
  const [whereMarker] = scanTopLevelClauses(body, [{ key: 'where', keywords: ['WHERE'] }]);
  if (!whereMarker) {
    return { setClause: body.trim() };
  }
  return {
    setClause: body.slice(0, whereMarker.matchStart).trim(),
    whereClause: body.slice(whereMarker.bodyStart).trim(),
  };
}

function encodeIndexValue(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (value instanceof Date) return `date:${value.getTime()}`;
  if (typeof value === 'object') return `json:${JSON.stringify(value)}`;
  return `${typeof value}:${String(value)}`;
}

/** Returns null if any indexed column is NULL/undefined so SQL NULLs remain distinct under UNIQUE indexes. */
function buildUniqueIndexKey(columns: readonly string[], row: Record<string, any>): string | null {
  const parts: string[] = [];
  for (const col of columns) {
    const value = row[col];
    if (value === null || value === undefined) return null;
    parts.push(encodeIndexValue(value));
  }
  return JSON.stringify(parts);
}

function buildIndexMap(
  rows: readonly Record<string, any>[],
  columns: readonly string[],
): Map<any, number[]> {
  const indexMap = new Map<any, number[]>();
  rows.forEach((row, rowIndex) => {
    const key = JSON.stringify(columns.map((col) => encodeIndexValue(row[col])));
    let bucket = indexMap.get(key);
    if (!bucket) {
      bucket = [];
      indexMap.set(key, bucket);
    }
    bucket.push(rowIndex);
  });
  return indexMap;
}

function assertUniqueRows(
  tableName: string,
  indexName: string,
  columns: readonly string[],
  existingRows: readonly Record<string, any>[],
  candidateRows: readonly Record<string, any>[],
  excludedExisting?: ReadonlySet<Record<string, any>>,
): void {
  const seen = new Set<string>();
  for (const row of existingRows) {
    if (excludedExisting?.has(row)) continue;
    const key = buildUniqueIndexKey(columns, row);
    if (key !== null) seen.add(key);
  }
  for (const row of candidateRows) {
    const key = buildUniqueIndexKey(columns, row);
    if (key === null) continue;
    if (seen.has(key)) {
      throw new Error(`UNIQUE constraint failed: ${tableName}.${columns.join(', ')} (${indexName})`);
    }
    seen.add(key);
  }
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

    const cleanSql = stripTrailingSemicolons(sql);

    if (readSqlKeywordSequence(cleanSql, 0, ['CREATE', 'TABLE']) !== -1) {
      return this.executeCreateTable(cleanSql, params) as U;
    } else if (readSqlKeywordSequence(cleanSql, 0, ['INSERT', 'INTO']) !== -1) {
      return this.executeInsert(cleanSql, params) as U;
    } else if (readSqlKeyword(cleanSql, 0, 'SELECT') !== -1) {
      return this.executeSelect(cleanSql, params) as U;
    } else if (readSqlKeyword(cleanSql, 0, 'UPDATE') !== -1) {
      return this.executeUpdate(cleanSql, params) as U;
    } else if (readSqlKeyword(cleanSql, 0, 'DELETE') !== -1) {
      return this.executeDelete(cleanSql, params) as U;
    } else if (readSqlKeywordSequence(cleanSql, 0, ['ALTER', 'TABLE']) !== -1) {
      return this.executeAlterTable(cleanSql, params) as U;
    } else if (readSqlKeywordSequence(cleanSql, 0, ['DROP', 'TABLE']) !== -1) {
      return this.executeDropTable(cleanSql, params) as U;
    } else if (readSqlKeywordSequence(cleanSql, 0, ['DROP', 'INDEX']) !== -1) {
      return this.executeDropIndex(cleanSql, params) as U;
    } else if (
      readSqlKeywordSequence(cleanSql, 0, ['CREATE', 'INDEX']) !== -1
      || readSqlKeywordSequence(cleanSql, 0, ['CREATE', 'UNIQUE', 'INDEX']) !== -1
    ) {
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
    const parsed = parseCreateTableSql(sql);
    if (!parsed) {
      throw new Error(`Invalid CREATE TABLE syntax: ${sql}`);
    }

    const { ifNotExists, tableName, columnsStr } = parsed;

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
      const defaultToken = extractDefaultToken(colDef);
      schema[columnName] = {
        type: columnType,
        primary: colDef.toLowerCase().includes('primary key'),
        nullable: !colDef.toLowerCase().includes('not null'),
        unique: colDef.toLowerCase().includes('unique'),
        autoIncrement: colDef.toLowerCase().includes('auto_increment') || colDef.toLowerCase().includes('autoincrement'),
        ...(defaultToken ? { default: this.parseValue(defaultToken) } : {}),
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
    const parsed = parseInsertSql(sql);
    if (!parsed) {
      throw new Error(`Invalid INSERT syntax: ${sql}`);
    }

    const { tableName, columnsStr, valuesPart } = parsed;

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
    const counter = this.autoIncrementCounters.get(tableName)!;
    const stagedCounter = new Map(counter);
    const pendingRecords: Record<string, any>[] = [];

    for (const tuple of tuples) {
      const rawValues = splitTopLevelComma(tuple);
      const values = rawValues.map((token) => (token === '?' ? remainingParams.shift() : this.parseValue(token)));
      const record: Record<string, any> = {};

      columns.forEach((col, index) => {
        if (index < values.length) {
          record[col] = values[index];
        }
      });

      for (const [columnName, columnDef] of Object.entries(table.schema)) {
        if (columnDef.autoIncrement && columnDef.primary) {
          const currentId = stagedCounter.get(columnName) || 0;
          if (record[columnName] === undefined || record[columnName] === null) {
            const nextId = currentId + 1;
            stagedCounter.set(columnName, nextId);
            record[columnName] = nextId;
          } else if (typeof record[columnName] === 'number' && record[columnName] > currentId) {
            stagedCounter.set(columnName, record[columnName]);
          }
        }
        if (!(columnName in record) && columnDef.default !== undefined) {
          record[columnName] = structuredClone(columnDef.default);
        }
      }

      pendingRecords.push(record);
    }

    this.assertUniqueIndexes(table, pendingRecords);

    for (const [columnName, value] of stagedCounter) {
      counter.set(columnName, value);
    }
    const inserted = pendingRecords.map((record) => {
      table.data.push(record);
      return { ...record };
    });
    this.rebuildTableIndexes(table);

    if (inserted.length === 1) {
      return inserted[0];
    }
    return { affectedRows: inserted.length };
  }

  private executeSelect(sql: string, params: any[] = []): any {
    const parsed = parseSelectSql(sql);
    if (!parsed) {
      throw new Error(`Invalid SELECT syntax: ${sql}`);
    }

    const { fieldsStr, tableName, tail } = parsed;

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
    const parsed = parseUpdateSql(sql);
    if (!parsed) {
      throw new Error(`Invalid UPDATE syntax: ${sql}`);
    }

    const { tableName, setClause, whereClause } = parsed;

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

    const candidateRows = targets.map((row) => ({ ...row, ...updates }));
    this.assertUniqueIndexes(table, candidateRows, new Set(targets));

    let affectedRows = 0;
    for (const row of targets) {
      Object.assign(row, updates);
      affectedRows++;
    }
    if (affectedRows > 0) {
      this.rebuildTableIndexes(table);
    }

    return { affectedRows };
  }

  private executeDelete(sql: string, params: any[] = []): any {
    const parsed = parseDeleteSql(sql);
    if (!parsed) {
      throw new Error(`Invalid DELETE syntax: ${sql}`);
    }

    const { tableName, whereClause } = parsed;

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
    if (affectedRows > 0) {
      this.rebuildTableIndexes(table);
    }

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
      const defaultToken = extractDefaultToken(alteration);
      const defaultValue = defaultToken ? this.parseValue(defaultToken) : null;
      table.schema[columnName] = {
        type: columnType,
        nullable: !alteration.toLowerCase().includes('not null'),
        ...(defaultToken ? { default: defaultValue } : {}),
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
      for (const [indexName, idx] of table.indexes) {
        if (idx.columns.includes(columnName)) {
          table.indexes.delete(indexName);
        }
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

  private assertUniqueIndexes(
    table: MemoryTable,
    candidateRows: readonly Record<string, any>[],
    excludedExisting?: ReadonlySet<Record<string, any>>,
  ): void {
    if (candidateRows.length === 0) return;
    for (const [indexName, idx] of table.indexes) {
      if (!idx.unique) continue;
      assertUniqueRows(table.name, indexName, idx.columns, table.data, candidateRows, excludedExisting);
    }
  }

  private rebuildTableIndexes(table: MemoryTable): void {
    for (const idx of table.indexes.values()) {
      idx.index = buildIndexMap(table.data, idx.columns);
    }
  }

  private executeCreateIndex(sql: string, _params?: any[]): any {
    if (sql.length > 4096) {
      throw new Error('CREATE INDEX statement too long');
    }
    const match = parseCreateIndexSql(sql);
    if (!match) {
      throw new Error(`Invalid CREATE INDEX syntax: ${sql}`);
    }

    const { indexName, tableName, columnsStr, unique, ifNotExists } = match;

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

    if (unique) {
      assertUniqueRows(tableName, indexName, columns, [], table.data);
    }

    const indexMap = buildIndexMap(table.data, columns);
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
