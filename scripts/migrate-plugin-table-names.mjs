#!/usr/bin/env node
/**
 * Offline idempotent migration helper for renaming legacy `__zhin_plugin__...` SQLite tables
 * to their clean physical names.
 *
 * Usage:
 *   node scripts/migrate-plugin-table-names.mjs <path-to-sqlite-db> [--dry-run]
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';

const RESOURCE_PREFIX = '__zhin_plugin__';
const MAX_TABLE_NAME_LENGTH = 63;
const TABLE_HASH_LENGTH = 8;

function pluginOwnerResourceKey(owner) {
  return `${String(owner)
    .split('/')
    .map((segment) => `${segment.length}_${segment}`)
    .join('_')}_`;
}

export function parseLegacyPluginTableName(physicalName) {
  if (!physicalName.startsWith(RESOURCE_PREFIX)) return undefined;
  let cursor = RESOURCE_PREFIX.length;
  const segments = [];
  while (cursor < physicalName.length) {
    const match = /^(\d+)_/.exec(physicalName.slice(cursor));
    if (!match) return undefined;
    const len = Number(match[1]);
    cursor += match[0].length;
    if (!Number.isSafeInteger(len) || len <= 0 || cursor + len > physicalName.length) return undefined;
    segments.push(physicalName.slice(cursor, cursor + len));
    cursor += len;
    if (physicalName[cursor] !== '_') return undefined;
    if (physicalName.slice(cursor, cursor + 3) === '___') {
      const logicalName = physicalName.slice(cursor + 3);
      if (!logicalName) return undefined;
      const owner = segments.join('/');
      if (`${RESOURCE_PREFIX}${pluginOwnerResourceKey(owner)}__${logicalName}` !== physicalName) return undefined;
      return { owner, logicalName };
    }
    cursor += 1;
  }
  return undefined;
}

export function formatPluginTableName(owner, logicalName) {
  const segments = String(owner).split('/').filter(Boolean);
  if (segments[0] === 'root' || segments[0] === 'app') segments.shift();
  let candidate;
  if (segments.length === 0) {
    candidate = logicalName;
  } else {
    const ownerSlug = segments.map((s) => s.replace(/[^a-zA-Z0-9]/g, '_')).join('__');
    candidate = logicalName.startsWith(`${ownerSlug}_`) ? logicalName : `${ownerSlug}__${logicalName}`;
  }
  if (candidate.length <= MAX_TABLE_NAME_LENGTH) return candidate;
  const hash = createHash('sha256')
    .update(`${owner}\0${logicalName}`)
    .digest('hex')
    .slice(0, TABLE_HASH_LENGTH);
  const prefix = candidate.slice(0, MAX_TABLE_NAME_LENGTH - TABLE_HASH_LENGTH - 1).replace(/_+$/, '');
  return `${prefix}_${hash}`;
}

function quoteSqliteIdentifier(name) {
  return `"${name.replaceAll('"', '""')}"`;
}

export function migrateSqliteFile(dbPath, options = {}) {
  const dryRun = options.dryRun === true;
  if (!existsSync(dbPath)) {
    throw new Error(`SQLite database not found: ${dbPath}`);
  }
  const require = createRequire(import.meta.url);
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(dbPath);
  try {
    const rows = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all();
    const present = new Set(rows.map((row) => String(row.name)));
    const plan = [];
    for (const legacyName of present) {
      const parsed = parseLegacyPluginTableName(legacyName);
      if (!parsed) continue;
      const cleanName = formatPluginTableName(parsed.owner, parsed.logicalName);
      if (legacyName === cleanName) continue;
      const skipped = present.has(cleanName);
      plan.push({ legacyName, cleanName, skipped });
    }
    for (const entry of plan) {
      if (entry.skipped) {
        console.log(`[skip] ${entry.legacyName} -> ${entry.cleanName} (target already exists)`);
        continue;
      }
      if (dryRun) {
        console.log(`[dry-run] ALTER TABLE ${quoteSqliteIdentifier(entry.legacyName)} RENAME TO ${quoteSqliteIdentifier(entry.cleanName)}`);
      } else {
        db.exec(`ALTER TABLE ${quoteSqliteIdentifier(entry.legacyName)} RENAME TO ${quoteSqliteIdentifier(entry.cleanName)}`);
        console.log(`[migrated] ${entry.legacyName} -> ${entry.cleanName}`);
      }
    }
    if (plan.length === 0) {
      console.log('No legacy __zhin_plugin__ tables found.');
    }
    return plan;
  } finally {
    db.close();
  }
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const dbPath = args.find((arg) => !arg.startsWith('-'));
  if (!dbPath) {
    console.error('Usage: node scripts/migrate-plugin-table-names.mjs <path-to-sqlite-db> [--dry-run]');
    process.exit(1);
  }
  migrateSqliteFile(dbPath, { dryRun });
}
