import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { Sqlite } from '../src/dialects/sqlite.js';

let directory: string;
beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'zhin-sqlite-open-')); });
afterEach(async () => { await rm(directory, { recursive: true, force: true }); });

it('waits for another process that is still creating the database file', async () => {
  const filename = join(directory, 'bot.db');
  const holder = new DatabaseSync(filename);
  holder.exec('BEGIN EXCLUSIVE; CREATE TABLE held (id INTEGER)');
  const release = setTimeout(() => { holder.exec('COMMIT'); holder.close(); }, 200);
  const db = new Sqlite({ filename }, { jobs: { id: { type: 'integer', primary: true } } } as never);
  try {
    await db.start();
    expect(await db.query('PRAGMA journal_mode')).toEqual([{ journal_mode: 'wal' }]);
    expect(await db.query("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")).toEqual([{ name: 'held' }, { name: 'jobs' }]);
  } finally {
    clearTimeout(release);
    if (db.isStarted) await db.stop();
  }
});

it.each([50, 0, Number.NaN, Number.POSITIVE_INFINITY])('still fails when the file stays locked past the retry budget (%s)', async (busyRetryMs) => {
  const filename = join(directory, 'bot.db');
  const holder = new DatabaseSync(filename);
  holder.exec('BEGIN EXCLUSIVE; CREATE TABLE held (id INTEGER)');
  try {
    await expect(new Sqlite({ filename, busyRetryMs }).start()).rejects.toThrow(/locked/);
  } finally {
    holder.close();
  }
});
