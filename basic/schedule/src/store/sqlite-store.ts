import type { JobStore, StoredJob } from './types.js';
import { DEFAULT_JOBS_PATH } from './types.js';
import { migrateStoredJob } from './migrate.js';

export interface SqliteStoreOptions {
  path?: string;
}

type DatabaseSync = InstanceType<typeof import('node:sqlite').DatabaseSync>;

export class SqliteJobStore implements JobStore {
  private readonly path: string;
  private db: DatabaseSync | null = null;
  private openPromise: Promise<DatabaseSync> | null = null;
  private openEpoch = 0;

  constructor(options: SqliteStoreOptions = {}) {
    this.path = options.path ?? DEFAULT_JOBS_PATH.replace(/\.json$/, '.db');
  }

  private async open(): Promise<DatabaseSync> {
    if (this.db) {
      return this.db;
    }
    if (!this.openPromise) {
      const epoch = this.openEpoch;
      this.openPromise = this.openInternal(epoch).catch((error) => {
        if (this.openEpoch === epoch) this.openPromise = null;
        throw error;
      });
    }
    return this.openPromise;
  }

  private async openInternal(epoch: number): Promise<DatabaseSync> {
    let DatabaseSyncCtor: typeof import('node:sqlite').DatabaseSync;
    try {
      ({ DatabaseSync: DatabaseSyncCtor } = await import('node:sqlite'));
    } catch {
      throw new Error(
        'SQLite store requires the built-in node:sqlite module (Node.js >=22.19.0). Upgrade Node or use LocalJsonJobStore.',
      );
    }

    const fs = await import('node:fs/promises');
    const nodePath = await import('node:path');
    if (this.path !== ':memory:') {
      await fs.mkdir(nodePath.dirname(this.path), { recursive: true });
    }
    if (epoch !== this.openEpoch) {
      throw new Error('SqliteJobStore closed while opening');
    }

    const db = new DatabaseSyncCtor(this.path);
    try {
      // Set busy_timeout BEFORE journal_mode = WAL so concurrent openers wait instead of failing with SQLITE_BUSY.
      db.exec('PRAGMA busy_timeout = 5000');
      db.exec('PRAGMA journal_mode = WAL');
      db.exec(`
        CREATE TABLE IF NOT EXISTS jobs (
          id TEXT PRIMARY KEY,
          body TEXT NOT NULL
        );
      `);
    } catch (error) {
      try { db.close(); } catch { /* ignore */ }
      throw error;
    }
    if (epoch !== this.openEpoch) {
      try { db.close(); } catch { /* ignore */ }
      throw new Error('SqliteJobStore closed while opening');
    }
    this.db = db;
    return db;
  }

  close(): void {
    this.openEpoch += 1;
    const db = this.db;
    this.db = null;
    this.openPromise = null;
    try {
      db?.close();
    } catch {
      // ignore close errors on already-closed handle
    }
  }

  async load(): Promise<StoredJob[]> {
    const db = await this.open();
    const rows = db.prepare('SELECT body FROM jobs').all() as { body: string }[];
    return rows.map((row) => migrateStoredJob(JSON.parse(row.body) as StoredJob));
  }

  async upsert(job: StoredJob): Promise<void> {
    const db = await this.open();
    db.prepare(
      'INSERT INTO jobs (id, body) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET body = excluded.body',
    ).run(job.id, JSON.stringify(job));
  }

  async remove(id: string): Promise<void> {
    const db = await this.open();
    db.prepare('DELETE FROM jobs WHERE id = ?').run(id);
  }

  async listDue(before: Date, limit = 100): Promise<StoredJob[]> {
    const db = await this.open();
    const beforeIso = before.toISOString();
    const rows = db
      .prepare(
        `SELECT body FROM jobs
         WHERE json_extract(body, '$.cancelled') = 0
           AND COALESCE(json_extract(body, '$.paused'), 0) = 0
           AND json_extract(body, '$.nextRunAt') IS NOT NULL
           AND json_extract(body, '$.nextRunAt') <= ?
         ORDER BY json_extract(body, '$.nextRunAt')
         LIMIT ?`,
      )
      .all(beforeIso, limit) as { body: string }[];
    return rows.map((row) => migrateStoredJob(JSON.parse(row.body) as StoredJob));
  }
}

export function createSqliteStore(options?: SqliteStoreOptions): SqliteJobStore {
  return new SqliteJobStore(options);
}
