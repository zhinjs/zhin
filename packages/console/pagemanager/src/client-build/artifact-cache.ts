/**
 * Reuses the last build of a Console page across process starts.
 *
 * Building pages costs a TypeScript worker plus an esbuild child process on every start although
 * nothing changed since the last one. A record keeps what the build read (every input file with its
 * content hash, and the places a file would have changed the result if it existed) next to what it
 * produced. The record is used only while all of that is unchanged and the emitted asset is intact;
 * anything unexpected counts as a miss and the page is built again.
 *
 * Package upgrades are covered by the package manager's lock / state files: a project that has none
 * is never cached, because a different installed version could not be noticed.
 *
 * Internal to `@zhin.js/pagemanager` (not re-exported from the package index).
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ClientModuleArtifact } from '@zhin.js/console/plugin';

const RECORD_VERSION = 1;
/** File systems stamp changes from a coarse clock that can lag behind `Date.now()` by a few ticks. */
const CLOCK_LAG_MS = 50;

/** Files that change whenever installed packages change. */
const LOCK_FILES = [
  'pnpm-lock.yaml', 'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'bun.lock', 'bun.lockb',
  'node_modules/.modules.yaml', 'node_modules/.package-lock.json', 'node_modules/.yarn-state.yml',
];

/** `path` → content hash; `null` for a path that did not exist (or is not a file / directory). */
type Fingerprints = Readonly<Record<string, string | null>>;

interface ArtifactRecord {
  readonly version: typeof RECORD_VERSION;
  readonly key: string;
  readonly realSource: string;
  readonly files: Fingerprints;
  readonly directories: Fingerprints;
  readonly asset: string;
  readonly artifact: ClientModuleArtifact;
}

/** What one page build read; filled by the builder while it runs. Create it before the first read. */
export class ArtifactInputs {
  readonly startedAt = Date.now();
  readonly files = new Set<string>();
  /** A file the build read, or looked for. */
  add(path: string): void { this.files.add(resolve(path)); }
  readonly required = new Set<string>();
  /** A file that certainly went into the build: without it on disk there is nothing to record. */
  addExisting(path: string): void {
    this.add(path);
    this.required.add(resolve(path));
  }
}

const hashes = new Map<string, { readonly stamp: string; readonly hash: string }>();

function sha256(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Content hash of a file, memoized while its size and modification time stay the same. */
function fileHash(path: string): string | null {
  const stat = statSync(path, { throwIfNoEntry: false, bigint: true });
  if (!stat?.isFile()) return null;
  const stamp = `${stat.size}:${stat.mtimeNs}:${stat.ino}`;
  const known = hashes.get(path);
  if (known?.stamp === stamp) return known.hash;
  const hash = sha256(readFileSync(path));
  hashes.set(path, { stamp, hash });
  return hash;
}

/** Hash of the names in a directory: a new sibling can change how a relative import resolves. */
function directoryHash(path: string): string | null {
  if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) return null;
  return sha256(readdirSync(path).sort().join('\0'));
}

function ancestors(directory: string): string[] {
  const result = [directory];
  for (let current = directory; dirname(current) !== current; current = dirname(current)) result.push(dirname(current));
  return result;
}

function isInstalled(path: string): boolean {
  return path.split(sep).includes('node_modules');
}

/** tsconfig files esbuild applies to a source: the nearest one and the files it extends. */
function addTsconfigs(directory: string, files: Set<string>): void {
  for (const parent of ancestors(directory)) {
    const candidate = join(parent, 'tsconfig.json');
    if (files.has(candidate)) return;
    files.add(candidate);
    if (statSync(candidate, { throwIfNoEntry: false })?.isFile()) {
      addExtendedTsconfigs(candidate, files);
      return;
    }
  }
}

function addNearestManifest(directory: string, files: Set<string>): void {
  for (const parent of ancestors(directory)) {
    const manifest = join(parent, 'package.json');
    files.add(manifest);
    if (fileHash(manifest) !== null) return;
  }
}

function addExtendedTsconfigs(file: string, files: Set<string>): void {
  const declared = /"extends"\s*:\s*("[^"]*"|\[[^\[\]]*\])/u.exec(readFileSync(file, 'utf8'))?.[1];
  for (const [, specifier] of declared?.matchAll(/"([^"]+)"/gu) ?? []) {
    // A package specifier is covered by the lock files.
    if (!specifier!.startsWith('.') && !specifier!.startsWith('/')) continue;
    const target = resolve(dirname(file), specifier!);
    for (const candidate of [target, `${target}.json`]) {
      if (files.has(candidate)) continue;
      files.add(candidate);
      if (statSync(candidate, { throwIfNoEntry: false })?.isFile()) addExtendedTsconfigs(candidate, files);
    }
  }
}

let ownFingerprint: string | undefined;

/** Changes with every edit or upgrade of this package's own build code. */
function builderFingerprint(): string {
  if (ownFingerprint !== undefined) return ownFingerprint;
  const own = dirname(fileURLToPath(import.meta.url));
  const parts: string[] = [];
  for (const directory of [own, join(dirname(own), 'node')]) {
    for (const name of readdirSync(directory).sort()) {
      if (/\.[jt]s$/u.test(name) && !name.endsWith('.d.ts')) parts.push(`${name}:${fileHash(join(directory, name))}`);
    }
  }
  ownFingerprint = sha256(parts.join('\n'));
  return ownFingerprint;
}

function unchanged(recorded: Fingerprints, current: (path: string) => string | null): boolean {
  return Object.entries(recorded).every(([path, hash]) => current(path) === hash);
}

export interface ClientArtifactCacheOptions {
  readonly directory: string;
  readonly projectRoot: string;
  readonly outDir: string;
  /** Builder settings that end up in the output. */
  readonly settings: readonly string[];
}

export class ClientArtifactCache {
  readonly #options: ClientArtifactCacheOptions;

  constructor(options: ClientArtifactCacheOptions) {
    this.#options = options;
  }

  /** The recorded artifact when a build now would produce the same one. */
  read(name: string, source: string, request: readonly string[]): ClientModuleArtifact | undefined {
    try {
      const record = JSON.parse(readFileSync(this.#file(name, source), 'utf8')) as ArtifactRecord;
      if (record.version !== RECORD_VERSION || record.key !== this.#key(source, request)) return undefined;
      if (record.realSource !== realpathSync(source)) return undefined;
      if (!unchanged(record.files, fileHash) || !unchanged(record.directories, directoryHash)) return undefined;
      if (fileHash(join(this.#options.outDir, basename(record.asset)))?.slice(0, 16) !== record.artifact.hash) return undefined;
      const { artifact } = record;
      return Object.freeze({
        ...artifact,
        // JSON drops a page without `meta`; the builder reports it as an explicit undefined.
        metadata: artifact.metadata,
        ...(artifact.blueprint ? { blueprint: Object.freeze(artifact.blueprint) } : {}),
      });
    } catch {
      return undefined;
    }
  }

  /** Records a finished build. Best effort: a failure only means the next start builds again. */
  async write(
    name: string,
    source: string,
    request: readonly string[],
    build: { readonly inputs: ArtifactInputs; readonly asset: string; readonly artifact: ClientModuleArtifact },
  ): Promise<void> {
    try {
      const locks = ancestors(this.#options.projectRoot).flatMap((directory) => LOCK_FILES.map((file) => join(directory, file)));
      if (!locks.some((file) => fileHash(file) !== null)) return;
      const files = new Set<string>([source, ...build.inputs.files, ...locks]);
      // Changed while the page was being built: the output may not belong to what is on disk now.
      const changed = (file: string): boolean => (statSync(file, { throwIfNoEntry: false })?.ctimeMs ?? 0) >= build.inputs.startedAt - CLOCK_LAG_MS;
      const directories = new Set<string>();
      for (const file of [source, ...build.inputs.files]) {
        const directory = dirname(file);
        if (directories.has(directory) || isInstalled(relative(this.#options.projectRoot, file))) continue;
        directories.add(directory);
        addTsconfigs(directory, files);
        // Also of linked workspace packages: their `exports` decide which file an import means.
        addNearestManifest(directory, files);
      }
      // The page's own manifest names its peer ranges, also when the page is installed.
      addNearestManifest(dirname(source), files);
      if ([...build.inputs.required].some((file) => fileHash(file) === null)) return;
      const record: ArtifactRecord = {
        version: RECORD_VERSION,
        key: this.#key(source, request),
        realSource: realpathSync(source),
        files: Object.fromEntries([...files].map((file) => [file, fileHash(file)])),
        directories: Object.fromEntries([...directories].map((directory) => [directory, directoryHash(directory)])),
        asset: build.asset,
        artifact: build.artifact,
      };
      if ([...files, ...directories].some(changed)) return;
      const target = this.#file(name, source);
      await mkdir(dirname(target), { recursive: true });
      const temporary = `${target}.${process.pid}.tmp`;
      await writeFile(temporary, JSON.stringify(record));
      await rename(temporary, target);
    } catch {
      // Best effort.
    }
  }

  #file(name: string, source: string): string {
    return join(this.#options.directory, `${name}${sha256(source).slice(0, 16)}.json`);
  }

  #key(source: string, request: readonly string[]): string {
    return sha256(JSON.stringify([builderFingerprint(), this.#options.projectRoot, this.#options.settings, source, request]));
  }
}
