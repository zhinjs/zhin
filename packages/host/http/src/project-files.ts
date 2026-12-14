import { randomUUID } from 'node:crypto';
import { access, lstat, mkdir, open, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { ROOT_CONFIG_FILE_NAMES } from '@zhin.js/plugin-runtime';

/** Align with Remote Console file manager (paths relative to project root). */
export const FILE_MANAGER_ALLOWED = Object.freeze([
  'src',
  'plugins',
  'client',
  // Plugin Runtime convention directories (file-based discovery)
  'commands',
  'adapters',
  'components',
  'middlewares',
  'handlers',
  'schedules',
  'hooks',
  'prompt-sections',
  'tools',
  'mcps',
  'pages',
  'skills',
  'agents',
  'package.json',
  'plugin.ts',
  'plugin.tsx',
  'plugin.js',
  'plugin.mjs',
  'plugin.cjs',
  'schema.json',
  // Agent workspace bootstrap files (`@zhin.js/agent` bootstrap.ts, timer heartbeat) and the
  // conventional knowledge base directory (`ai.knowledge.baseDir`). A non-empty root `BOT.md`
  // replaces `AGENTS.md` as the bot's instructions (`BOT_BOOTSTRAP_FILENAME`).
  'AGENTS.md',
  'BOT.md',
  'SOUL.md',
  'TOOLS.md',
  'HEARTBEAT.md',
  'knowledge',
  'tsconfig.json',
  'zhin.config.yml',
  'zhin.config.yaml',
  'zhin.config.json',
  'config.yml',
  'config.yaml',
  'config.json',
  'README.md',
]);

export const FILE_MANAGER_BLOCKED = Object.freeze(new Set([
  'node_modules',
  '.git',
  'data',
  'lib',
  'dist',
  'coverage',
]));

export type FileTreeNode = {
  readonly name: string;
  readonly path: string;
  readonly type: 'file' | 'directory';
  readonly children?: readonly FileTreeNode[];
};

/** Dotenv files the environment page (`/ops/env`, `env:*` RPCs) manages. */
const ENV_FILE_NAMES = Object.freeze(['.env', '.env.development', '.env.production'] as const);

/** Error text for project-file reads and writes that name a dotenv file (issue #1250). */
export const DOTENV_ACCESS_DENIED_MESSAGE =
  'Access denied: .env files are not available in the project file manager; '
  + 'manage environment variables on the Environment variables page (/ops/env)';

// Control characters (NUL included) never name a project file and can truncate a path in native code.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/u;

/**
 * Strips trailing dots and spaces (what Windows drops from a file name). A linear scan: the
 * equivalent `/[. ]+$/` backtracks quadratically on long runs of spaces (CodeQL js/polynomial-redos).
 */
function trimTrailingDotsAndSpaces(value: string): string {
  let end = value.length;
  while (end > 0 && (value[end - 1] === '.' || value[end - 1] === ' ')) end -= 1;
  return value.slice(0, end);
}

/**
 * Whether one path segment names a dotenv file (`.env`, `.env.*`), in every spelling a
 * filesystem may resolve to it: any letter case, trailing dots / spaces (stripped by Windows),
 * an NTFS stream suffix (`.env::$DATA`) and percent-encoding.
 */
function isDotenvSegment(segment: string): boolean {
  const variants = [segment];
  try {
    const decoded = decodeURIComponent(segment);
    if (decoded !== segment) variants.push(decoded);
  } catch { /* not percent-encoded */ }
  return variants.some((variant) => {
    const name = trimTrailingDotsAndSpaces(variant.split(':')[0]!).toLowerCase();
    return name === '.env' || name.startsWith('.env.');
  });
}

/**
 * Whether a project-relative path names a dotenv file or goes through one. Dotenv files hold
 * secrets: the project file manager never lists, reads or writes them (`/ops/env` does).
 */
export function isDotenvProjectPath(relativePath: string): boolean {
  return relativePath.replace(/\\/gu, '/').split('/').some(isDotenvSegment);
}

/**
 * Whether one path segment names a dot file or dot directory (`.envrc`, `.npmrc`, `.ssh`, …), also
 * percent-encoded. Such files commonly hold credentials; no entry of {@link FILE_MANAGER_ALLOWED}
 * is one, so the project file manager never reads or writes them (the tree already skips them).
 */
function isDotSegment(segment: string): boolean {
  const variants = [segment];
  try {
    const decoded = decodeURIComponent(segment);
    if (decoded !== segment) variants.push(decoded);
  } catch { /* not percent-encoded */ }
  return variants.some(variant => variant.startsWith('.') && variant !== '.');
}

export function isProjectPathAllowed(relativePath: string): boolean {
  if (relativePath.includes('..') || path.isAbsolute(relativePath)) return false;
  if (CONTROL_CHARACTERS.test(relativePath) || isDotenvProjectPath(relativePath)) return false;
  const normalized = relativePath.replace(/\\/gu, '/').replace(/^\.\//u, '');
  const segments = normalized.split('/');
  if (segments.some((segment) => FILE_MANAGER_BLOCKED.has(segment) || isDotSegment(segment))) return false;
  return FILE_MANAGER_ALLOWED.some(
    (allowed) => normalized === allowed || normalized.startsWith(`${allowed}/`),
  );
}

export async function buildProjectFileTree(projectRoot: string): Promise<FileTreeNode[]> {
  const tree: FileTreeNode[] = [];
  const budget: TreeBudget = { remaining: FILE_TREE_ENTRY_LIMIT };
  for (const entry of FILE_MANAGER_ALLOWED) {
    if (entry.includes('/')) continue;
    const absPath = await resolveAllowedPath(projectRoot, entry);
    if (!absPath) continue;
    if (!(await pathExists(absPath))) continue;
    const info = await safeStat(absPath);
    if (!info) continue;
    if (info.isDirectory()) {
      tree.push({
        name: entry,
        path: entry,
        type: 'directory',
        children: await buildDirectoryTree(projectRoot, entry, 3, budget),
      });
    } else if (info.isFile()) {
      tree.push({ name: entry, path: entry, type: 'file' });
    }
  }
  return tree.sort(compareTreeNodes);
}

/** Most file-name matches {@link searchProjectFiles} returns. */
export const FILE_SEARCH_LIMIT = 200;
/** Most directories {@link searchProjectFiles} visits, so a huge tree cannot stall the Host. */
const FILE_SEARCH_DIRECTORY_LIMIT = 2000;
/** Most directory entries {@link searchProjectFiles} looks at (one huge directory must not stall it either). */
const FILE_SEARCH_ENTRY_LIMIT = 20_000;
/** Deepest level {@link searchProjectFiles} descends below a top-level entry. */
const FILE_SEARCH_MAX_DEPTH = 12;

/**
 * The subtree of one allowed directory, three levels deep, so the file page can open folders the
 * initial tree (also three levels) cuts off. Returns `null` when the path is not an allowed
 * directory.
 */
export async function listProjectDirectory(
  projectRoot: string,
  relativePath: string,
): Promise<FileTreeNode[] | null> {
  let normalized = relativePath.replace(/\\/gu, '/').replace(/^\.\//u, '');
  // Trailing slashes trimmed without a `/\/+$/` scan (polynomial on long runs of '/').
  let end = normalized.length;
  while (end > 0 && normalized.charCodeAt(end - 1) === 47) end -= 1;
  normalized = normalized.slice(0, end);
  if (!normalized) return buildProjectFileTree(projectRoot);
  const absPath = await resolveAllowedPath(projectRoot, normalized);
  if (!absPath) return null;
  const info = await safeStat(absPath);
  if (!info?.isDirectory()) return null;
  return buildDirectoryTree(projectRoot, normalized, 3, { remaining: FILE_TREE_ENTRY_LIMIT }, true);
}

export type FileSearchResult = {
  readonly matches: readonly FileTreeNode[];
  /** True when a limit cut the search short or a directory was skipped (too deep, unreadable): more matches may exist. */
  readonly truncated: boolean;
};

/**
 * Case-insensitive file and directory name search across the allowed paths, skipping blocked and
 * dot entries like the tree does. Bounded by {@link FILE_SEARCH_LIMIT} matches and a directory
 * budget, so it reports `truncated` instead of walking a huge project.
 */
export async function searchProjectFiles(projectRoot: string, query: string): Promise<FileSearchResult> {
  const needle = query.trim().toLowerCase();
  if (!needle) return { matches: [], truncated: false };
  const matches: FileTreeNode[] = [];
  let directories = 0;
  let entriesSeen = 0;
  let truncated = false;
  let incomplete = false;
  // A directory reached twice (a link back to an ancestor) is searched once.
  const visited = new Set<string>();
  const visit = async (relativePath: string, name: string, depth: number): Promise<void> => {
    if (truncated) return;
    const absPath = await resolveAllowedPath(projectRoot, relativePath);
    if (!absPath) return;
    const info = await safeStat(absPath);
    if (!info) return;
    const type = info.isDirectory() ? 'directory' : info.isFile() ? 'file' : undefined;
    if (!type) return;
    if (name.toLowerCase().includes(needle)) {
      if (matches.length >= FILE_SEARCH_LIMIT) { truncated = true; return; }
      matches.push({ name, path: relativePath, type });
    }
    if (type !== 'directory' || visited.has(absPath)) return;
    // Deeper or unreadable directories are skipped, and the result says it may be incomplete.
    if (depth >= FILE_SEARCH_MAX_DEPTH) {
      try {
        const below = await readdir(absPath, { withFileTypes: true });
        if (below.some(entry => !FILE_MANAGER_BLOCKED.has(entry.name) && !entry.name.startsWith('.'))) incomplete = true;
      } catch { incomplete = true; }
      return;
    }
    visited.add(absPath);
    if (++directories > FILE_SEARCH_DIRECTORY_LIMIT) { truncated = true; return; }
    let entries;
    try { entries = await readdir(absPath, { withFileTypes: true }); } catch { incomplete = true; return; }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (FILE_MANAGER_BLOCKED.has(entry.name) || entry.name.startsWith('.')) continue;
      if (++entriesSeen > FILE_SEARCH_ENTRY_LIMIT) { truncated = true; return; }
      await visit(`${relativePath}/${entry.name}`, entry.name, depth + 1);
      if (truncated) return;
    }
  };
  for (const entry of FILE_MANAGER_ALLOWED) {
    if (entry.includes('/')) continue;
    await visit(entry, entry, 0);
    if (truncated) break;
  }
  return { matches, truncated: truncated || incomplete };
}

export async function readProjectFile(
  projectRoot: string,
  relativePath: string,
): Promise<{ content: string; size: number }> {
  assertNotDotenv(relativePath);
  const absPath = await resolveAllowedPath(projectRoot, relativePath);
  if (!absPath) throw new Error(`Access denied: ${relativePath}`);
  if (!(await pathExists(absPath))) throw new Error(`File not found: ${relativePath}`);
  const info = await safeStat(absPath);
  if (!info?.isFile()) throw new Error(`Not a file: ${relativePath}`);
  if (info.size > 1024 * 1024) {
    throw new Error(`File too large: ${(info.size / 1024).toFixed(0)}KB (max 1MB)`);
  }
  const content = await readFile(absPath, 'utf8');
  return { content, size: info.size };
}

/**
 * Lock file (relative to the project root) a gateway dependency transaction holds from its file
 * snapshot until its rollback has restored the files. The gateway's package service creates it.
 */
export const DEPENDENCY_TRANSACTION_LOCK_FILE = '.zhin/gateway-packages.lock';

/**
 * Project files a dependency transaction snapshots and restores on rollback that the file manager
 * can also write: the root `package.json` and the root configuration file.
 */
const TRANSACTION_SNAPSHOT_FILES = new Set(['package.json', ...ROOT_CONFIG_FILE_NAMES]);

/** How long a save waits for another save that holds the lock (saves are short writes). */
const SAVE_LOCK_WAIT_MS = 2_000;
const SAVE_LOCK_POLL_MS = 20;

/** Error text when a save would race a dependency transaction's snapshot (and be undone by its rollback). */
export const DEPENDENCY_TRANSACTION_BUSY_MESSAGE =
  'A dependency transaction (install / uninstall / update) or another save of this file is in progress; '
  + 'save it again after it finishes';

/** Whether a save of this path must not race a dependency transaction. */
export function isDependencyTransactionFile(relativePath: string): boolean {
  const normalized = relativePath.replace(/\\/gu, '/').replace(/^\.\//u, '');
  return !normalized.includes('/') && TRANSACTION_SNAPSHOT_FILES.has(normalized.toLowerCase());
}

/**
 * Takes the dependency transaction lock for the duration of a save, so a transaction can neither
 * start (snapshot) nor roll back while the file is written, and a save during a transaction is
 * refused instead of being silently overwritten by the rollback. Same protocol as the gateway's
 * package service: exclusive create, `{ pid, nonce }` marker, removed only by its owner.
 * The instance's configuration store takes it around each commit of the root configuration file.
 * Another save holding it (marker `holder: 'save'`, a short write) is waited for up to
 * {@link SAVE_LOCK_WAIT_MS}, so two concurrent saves are serialized instead of one being refused;
 * a transaction's lock (no `holder`) refuses at once.
 * Throws (without running `task`) when the lock stays held.
 */
export async function withDependencyTransactionLock<T>(projectRoot: string, task: () => Promise<T>): Promise<T> {
  const file = path.join(projectRoot, DEPENDENCY_TRANSACTION_LOCK_FILE);
  await mkdir(path.dirname(file), { recursive: true });
  const deadline = Date.now() + SAVE_LOCK_WAIT_MS;
  let handle;
  for (;;) {
    try { handle = await open(file, 'wx', 0o600); break; }
    catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
      let message = DEPENDENCY_TRANSACTION_BUSY_MESSAGE;
      // Unreadable: its holder is still writing the marker (or died doing so): wait, then refuse.
      let wait = true;
      try {
        const previous = JSON.parse(await readFile(file, 'utf8')) as { pid: number; holder?: unknown };
        wait = previous.holder === 'save';
        try { process.kill(previous.pid, 0); }
        catch (probe) {
          if (probe instanceof Error && 'code' in probe && probe.code === 'ESRCH') {
            wait = false;
            message = `${DEPENDENCY_TRANSACTION_BUSY_MESSAGE} (the process ${previous.pid} holding ${DEPENDENCY_TRANSACTION_LOCK_FILE} has exited; `
              + 'delete that file once no install is running, then retry)';
          }
        }
      } catch (read) {
        // Released between the create and the read: try again.
        if (read instanceof Error && 'code' in read && read.code === 'ENOENT') continue;
        /* an incomplete lock is not safe to take over */
      }
      if (wait && Date.now() < deadline) { await delay(SAVE_LOCK_POLL_MS); continue; }
      throw new Error(message, { cause: error });
    }
  }
  const marker = JSON.stringify({ pid: process.pid, nonce: randomUUID(), holder: 'save' });
  try { await handle.writeFile(marker); }
  catch (error) {
    await handle.close().catch(() => undefined);
    await rm(file, { force: true });
    throw error;
  }
  try {
    return await task();
  } finally {
    await handle.close().catch(() => undefined);
    // Best effort: a failed release must not turn a completed write into a reported failure.
    if (await readFile(file, 'utf8').catch(() => '') === marker) await rm(file, { force: true }).catch(() => undefined);
  }
}

export async function saveProjectFile(
  projectRoot: string,
  relativePath: string,
  content: string,
): Promise<void> {
  assertNotDotenv(relativePath);
  const absPath = await resolveAllowedPath(projectRoot, relativePath);
  if (!absPath) throw new Error(`Access denied: ${relativePath}`);
  const write = async (): Promise<void> => {
    await mkdir(path.dirname(absPath), { recursive: true });
    const checkedPath = await resolveAllowedPath(projectRoot, relativePath);
    // A target that moved since the lock decision (a link swapped meanwhile) is refused.
    if (!checkedPath || checkedPath !== absPath) throw new Error(`Access denied: ${relativePath}`);
    await writeFile(checkedPath, content, 'utf8');
  };
  // Decided on both the named path (lexically normalized: `package.json/.`; a root `package.json`
  // that is itself a link) and the resolved target (a link elsewhere to the root `package.json`):
  // either way the write reaches a file a rollback restores.
  const root = await realpath(projectRoot);
  const named = path.relative(root, path.resolve(root, relativePath));
  const target = path.relative(root, absPath);
  if (isDependencyTransactionFile(named) || isDependencyTransactionFile(target)) {
    await withDependencyTransactionLock(projectRoot, write);
  } else await write();
}

export async function listEnvFiles(
  projectRoot: string,
): Promise<readonly { name: string; exists: boolean }[]> {
  const result = await Promise.all(ENV_FILE_NAMES.map(async (name) => {
    const resolved = await resolveContainedPath(projectRoot, name, isEnvInventoryTarget);
    return { name, exists: resolved !== null && await pathExists(resolved) };
  }));
  return Object.freeze(result);
}

function assertNotDotenv(relativePath: string): void {
  if (isDotenvProjectPath(relativePath)) throw new Error(DOTENV_ACCESS_DENIED_MESSAGE);
}

/** The env inventory only counts a dotenv file (or link) that stays inside the project and off blocked paths. */
function isEnvInventoryTarget(relativePath: string): boolean {
  if (!relativePath || relativePath.startsWith('..') || path.isAbsolute(relativePath)) return false;
  return !relativePath.replace(/\\/gu, '/').split('/').some((segment) => FILE_MANAGER_BLOCKED.has(segment));
}

function resolveAllowedPath(projectRoot: string, relativePath: string): Promise<string | null> {
  return resolveContainedPath(projectRoot, relativePath, isProjectPathAllowed);
}

/** Resolve existing links, or the nearest existing parent for a new file. */
async function resolveContainedPath(
  projectRoot: string,
  relativePath: string,
  allowed: (relativePath: string) => boolean,
): Promise<string | null> {
  if (!allowed(relativePath)) return null;
  try {
    const root = await realpath(projectRoot);
    let candidate = path.resolve(root, relativePath);
    const missing: string[] = [];
    for (;;) {
      try {
        // A dangling link must fail closed rather than be treated as a missing directory.
        await lstat(candidate);
        const resolved = path.resolve(await realpath(candidate), ...missing);
        const relative = path.relative(root, resolved);
        return allowed(relative) ? resolved : null;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return null;
        // lstat succeeds for dangling symlinks even though realpath fails.
        try { await lstat(candidate); return null; } catch (missingError) {
          if ((missingError as NodeJS.ErrnoException).code !== 'ENOENT') return null;
        }
        const parent = path.dirname(candidate);
        if (candidate === root || parent === candidate) return null;
        missing.unshift(path.basename(candidate));
        candidate = parent;
      }
    }
  } catch {
    return null;
  }
}

/**
 * Most entries one tree or directory listing looks at. Past it, directories keep `children: []`,
 * which the file page already reads as "not listed yet" (as at the depth limit) and lists on its
 * own when opened, so a high fan-out directory cannot make one request walk the whole project. A
 * listed directory with more direct entries than this shows the first ones by name.
 */
export const FILE_TREE_ENTRY_LIMIT = 5000;

type TreeBudget = { remaining: number };

async function buildDirectoryTree(
  projectRoot: string,
  relativePath: string,
  maxDepth: number,
  budget: TreeBudget = { remaining: FILE_TREE_ENTRY_LIMIT },
  /** The directory a listing asked for: past the budget it keeps what was read (the cap). */
  requested = false,
): Promise<FileTreeNode[]> {
  if (maxDepth <= 0 || budget.remaining <= 0) return [];
  const absDir = await resolveAllowedPath(projectRoot, relativePath);
  if (!absDir) return [];
  const info = await safeStat(absDir);
  if (!info?.isDirectory()) return [];
  const entries = (await readdir(absDir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
  // This level first, then the subdirectories while the budget lasts.
  const level: { name: string; path: string; type: 'file' | 'directory' }[] = [];
  for (const entry of entries) {
    if (FILE_MANAGER_BLOCKED.has(entry.name) || entry.name.startsWith('.')) continue;
    if (budget.remaining <= 0) {
      // A directory read only in part would look complete to the page: leave it cut off instead.
      if (!requested) return [];
      break;
    }
    budget.remaining -= 1;
    const childRelative = relativePath ? `${relativePath}/${entry.name}` : entry.name;
    const childPath = await resolveAllowedPath(projectRoot, childRelative);
    if (!childPath) continue;
    const childInfo = await safeStat(childPath);
    if (childInfo?.isDirectory()) level.push({ name: entry.name, path: childRelative, type: 'directory' });
    else if (childInfo?.isFile()) level.push({ name: entry.name, path: childRelative, type: 'file' });
  }
  const result: FileTreeNode[] = [];
  for (const node of level) {
    result.push(node.type === 'directory'
      ? { ...node, children: await buildDirectoryTree(projectRoot, node.path, maxDepth - 1, budget) }
      : node);
  }
  return result.sort(compareTreeNodes);
}

function compareTreeNodes(a: FileTreeNode, b: FileTreeNode): number {
  if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
  return a.name.localeCompare(b.name);
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function safeStat(filePath: string) {
  try {
    return await stat(filePath);
  } catch {
    return null;
  }
}
