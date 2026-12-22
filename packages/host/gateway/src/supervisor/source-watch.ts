/**
 * Watches a project's own files while its instance is not running (development only): the instance's
 * file watching died with it, so without this a saved fix would do nothing until someone restarts.
 * Compares a file listing on a short interval instead of `fs.watch`: recursive watching would walk
 * `node_modules`, and the poll only runs while the instance is down.
 */
import { readdir, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';

const POLL_MS = 700;
/** A project's sources and configuration; far beyond any project, it only bounds the walk. */
const MAX_FILES = 10_000;
const IGNORED_DIRECTORIES: ReadonlySet<string> = new Set(['node_modules', 'data', 'logs', 'lib', 'dist', 'coverage']);
const WATCHED_FILE = /\.(?:[cm]?[jt]sx?|json|ya?ml|toml|md)$/iu;

export type SourceListing = ReadonlyMap<string, string>;

/** Modification stamps of the project's source and configuration files, `.env*` included. */
export async function listProjectSources(root: string): Promise<SourceListing> {
  const files = new Map<string, string>();
  const walk = async (directory: string): Promise<void> => {
    const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (files.size >= MAX_FILES) return;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && !IGNORED_DIRECTORIES.has(entry.name)) await walk(path);
        continue;
      }
      if (!entry.name.startsWith('.env') && (entry.name.startsWith('.') || !WATCHED_FILE.test(entry.name))) continue;
      const stats = await stat(path).catch(() => undefined);
      if (stats) files.set(path, `${stats.mtimeMs}:${stats.size}`);
    }
  };
  await walk(root);
  return files;
}

/** The first added, changed or removed file, relative to `root`; undefined when nothing changed. */
export function changedSource(root: string, before: SourceListing, after: SourceListing): string | undefined {
  for (const [path, stamp] of after) if (before.get(path) !== stamp) return relative(root, path);
  for (const path of before.keys()) if (!after.has(path)) return relative(root, path);
  return undefined;
}

export interface SourceWatchOptions {
  readonly root: string;
  readonly onChange: (file: string) => void;
  readonly pollMs?: number;
}

/**
 * {@link SourceWatch.baseline} when an instance starts, {@link SourceWatch.arm} once it is down:
 * a file saved in between counts, so a fix made while the failing start was still running is seen.
 */
export class SourceWatch {
  readonly #options: SourceWatchOptions;
  #before: Promise<SourceListing> | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #armed = 0;

  constructor(options: SourceWatchOptions) { this.#options = options; }

  baseline(): void {
    this.disarm();
    this.#before = listProjectSources(this.#options.root);
  }

  /** Reports the next change once, then stays quiet until armed again. */
  arm(): void {
    this.disarm();
    const run = this.#armed;
    const poll = async (): Promise<void> => {
      const before = await (this.#before ??= listProjectSources(this.#options.root));
      const file = changedSource(this.#options.root, before, await listProjectSources(this.#options.root));
      if (run !== this.#armed) return;
      if (file !== undefined) {
        this.disarm();
        this.#options.onChange(file);
        return;
      }
      this.#timer = setTimeout(() => { void poll(); }, this.#options.pollMs ?? POLL_MS);
      this.#timer.unref?.();
    };
    void poll();
  }

  disarm(): void {
    this.#armed += 1;
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }
}
