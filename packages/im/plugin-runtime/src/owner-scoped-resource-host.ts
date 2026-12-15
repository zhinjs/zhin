import { createHash } from 'node:crypto';
import { pluginOwnerResourceKey, type PluginId } from './identity.js';

const resourcePrefix = '__zhin_plugin__';
const resourceSeparator = '__';
const MAX_TABLE_NAME_LENGTH = 63;
const TABLE_HASH_LENGTH = 8;

/** Shared owner identity and physical-name invariant for process-wide resources. */
export abstract class OwnerScopedResourceHost {
  readonly #owner: PluginId;

  constructor(owner: PluginId) { this.#owner = owner; }

  get owner(): PluginId { return this.#owner; }

  protected qualify(name: string): string {
    assertLogicalName(name);
    return qualifyOwnedResourceName(this.#owner, name);
  }

  protected unqualify(name: string): string | undefined {
    const prefix = `${resourcePrefix}${pluginOwnerResourceKey(this.#owner)}${resourceSeparator}`;
    return name.startsWith(prefix) ? name.slice(prefix.length) : undefined;
  }
}

export function qualifyOwnedResourceName(owner: PluginId, name: string): string {
  assertLogicalName(name);
  return `${resourcePrefix}${pluginOwnerResourceKey(owner)}${resourceSeparator}${name}`;
}

/** Legacy physical table name (`__zhin_plugin__4_root_3_rss___rss_subscriptions`) kept for migration lookup. */
export function legacyPluginTableName(owner: PluginId, logicalName: string): string {
  return qualifyOwnedResourceName(owner, logicalName);
}

/**
 * Strips leading `root` or `app` segments from a `PluginId`.
 * `root` → `[]`, `root/rss` → `['rss']`, `root/foo/bar` → `['foo', 'bar']`.
 */
export function stripPluginOwnerRootSegments(owner: PluginId): string[] {
  const segments = String(owner).split('/').filter(Boolean);
  if (segments[0] === 'root' || segments[0] === 'app') {
    segments.shift();
  }
  return segments;
}

/**
 * Formats a clean, readable physical database table name for a plugin.
 *
 * - Strips leading `root/` (or `app/`), sanitizes non-alphanumeric chars to `_`,
 *   and joins nested segments with `__` (`root/group-suite` → `group_suite`, `root/foo/bar` → `foo__bar`).
 * - Deduplicates prefix when `logicalName` already starts with `${ownerSlug}_`
 *   (`root/rss` + `rss_subscriptions` → `rss_subscriptions`).
 * - Root owner (no child segments) uses `logicalName` directly.
 * - Caps length at 63 chars (PostgreSQL / MySQL identifier limit) with a deterministic 8-char hash suffix.
 */
export function formatPluginTableName(owner: PluginId, logicalName: string): string {
  assertLogicalName(logicalName);
  const segments = stripPluginOwnerRootSegments(owner);
  let candidate: string;
  if (segments.length === 0) {
    candidate = logicalName;
  } else {
    const ownerSlug = segments
      .map((segment) => segment.replace(/[^a-zA-Z0-9]/g, '_'))
      .join('__');
    candidate = logicalName.startsWith(`${ownerSlug}_`)
      ? logicalName
      : `${ownerSlug}__${logicalName}`;
  }
  if (candidate.length <= MAX_TABLE_NAME_LENGTH) {
    return candidate;
  }
  const hash = createHash('sha256')
    .update(`${owner}\0${logicalName}`)
    .digest('hex')
    .slice(0, TABLE_HASH_LENGTH);
  const maxPrefix = MAX_TABLE_NAME_LENGTH - TABLE_HASH_LENGTH - 1;
  const prefix = candidate.slice(0, maxPrefix).replace(/_+$/, '');
  return `${prefix}_${hash}`;
}

/**
 * Formats a clean, readable plugin schedule ID (e.g. `group-suite:flush-stats`).
 *
 * - Strips leading `root/` (or `app/`) from owner segments (`root/group-suite` → `group-suite`, `root/foo/bar` → `foo/bar`).
 * - Root owner (no child segments) uses `id` directly.
 * - Avoids doubling the prefix if `id` already starts with `${ownerPrefix}:`.
 */
export function formatPluginScheduleId(owner: PluginId, id: string): string {
  assertLogicalName(id);
  const segments = stripPluginOwnerRootSegments(owner);
  if (segments.length === 0) return id;
  const ownerPrefix = segments.join('/');
  return id.startsWith(`${ownerPrefix}:`) ? id : `${ownerPrefix}:${id}`;
}

/**
 * Parses a legacy `__zhin_plugin__<len>_<seg>_...___<logicalName>` resource name back into
 * its `{ owner, logicalName }` pair, or returns `undefined` if not a valid legacy name.
 */
export function parseLegacyPluginResourceName(
  physicalName: string,
): { readonly owner: PluginId; readonly logicalName: string } | undefined {
  if (!physicalName.startsWith(resourcePrefix)) return undefined;
  let cursor = resourcePrefix.length;
  const segments: string[] = [];
  while (cursor < physicalName.length) {
    const match = /^(\d+)_/.exec(physicalName.slice(cursor));
    if (!match) return undefined;
    const len = Number(match[1]);
    cursor += match[0].length;
    if (!Number.isSafeInteger(len) || len <= 0 || cursor + len > physicalName.length) {
      return undefined;
    }
    segments.push(physicalName.slice(cursor, cursor + len));
    cursor += len;
    if (physicalName[cursor] !== '_') return undefined;
    if (physicalName.slice(cursor, cursor + 3) === '___') {
      const logicalName = physicalName.slice(cursor + 3);
      if (!logicalName) return undefined;
      const owner = segments.join('/') as PluginId;
      if (qualifyOwnedResourceName(owner, logicalName) !== physicalName) return undefined;
      return Object.freeze({ owner, logicalName });
    }
    cursor += 1;
  }
  return undefined;
}

function assertLogicalName(name: string): void {
  if (!name || name.startsWith(resourcePrefix)) {
    throw new TypeError(`Invalid plugin resource name: ${name}`);
  }
}
