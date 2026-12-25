import type { Database } from './base/database.js';
export type StructuredDatabase = Database<unknown, Record<string, Record<string, unknown>>, string>;
import type { Column } from './types.js';

/** Explicit additive migrations for a declared table; never removes old columns/data. */
export async function ensureDatabaseColumns(database: StructuredDatabase, table: string, columns: Record<string, Column>): Promise<void> {
  const dialect = database.dialectName;
  if (!['sqlite', 'mysql', 'pg'].includes(dialect)) return;
  const quote = (name: string) => dialect === 'mysql' ? `\`${name.replaceAll('`', '``')}\`` : `"${name.replaceAll('"', '""')}"`;
  const readColumns = async (): Promise<Set<string>> => {
    const rows: Record<string, unknown>[] = dialect === 'sqlite'
      ? await database.query(`PRAGMA table_info(${quote(table)})`)
      : dialect === 'mysql' ? await database.query(`SHOW COLUMNS FROM ${quote(table)}`)
        : await database.query('SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1', [table]);
    return new Set(rows.map(row => String(row.name ?? row.Field ?? row.column_name)));
  };
  const existing = await readColumns();
  if (!existing.size) throw new Error(`Cannot migrate missing table '${table}'`);
  for (const [name, definition] of Object.entries(columns)) {
    if (existing.has(name)) continue;
    try {
      await database.alter(table, { [name]: { action: 'add', ...definition } });
    } catch (error) {
      // Another instance sharing the database may have added it since the columns were read.
      if (!(await readColumns().catch(() => new Set<string>())).has(name)) throw error;
    }
  }
}

/** Index migration with exact identifier quoting; MySQL TEXT needs a bounded prefix. */
export async function ensureDatabaseIndex(database: StructuredDatabase, table: string, name: string, columns: readonly { name: string; text?: boolean }[]): Promise<void> {
  const dialect = database.dialectName;
  if (!['sqlite', 'mysql', 'pg'].includes(dialect)) return;
  const quote = (value: string) => dialect === 'mysql' ? `\`${value.replaceAll('`', '``')}\`` : `"${value.replaceAll('"', '""')}"`;
  if (dialect === 'mysql' && await indexExists(database, table, name)) return;
  const fields = columns.map(column => quote(column.name) + (dialect === 'mysql' && column.text ? '(128)' : '')).join(', ');
  try {
    await database.query(`CREATE INDEX ${dialect === 'mysql' ? '' : 'IF NOT EXISTS '}${quote(name)} ON ${quote(table)} (${fields})`);
  } catch (error) {
    // Another instance sharing the database may have created it meanwhile; PostgreSQL's
    // IF NOT EXISTS does not cover that race either.
    if (dialect === 'sqlite' || !await indexExists(database, table, name).catch(() => false)) throw error;
  }
}

async function indexExists(database: StructuredDatabase, table: string, name: string): Promise<boolean> {
  const rows = database.dialectName === 'mysql'
    ? await database.query<Record<string, unknown>[]>(`SHOW INDEX FROM \`${table.replaceAll('`', '``')}\` WHERE Key_name = ?`, [name])
    : await database.query<Record<string, unknown>[]>(
      'SELECT indexname FROM pg_indexes WHERE schemaname = current_schema() AND tablename = $1 AND indexname = $2', [table, name]);
  return rows.length > 0;
}
