/**
 * Absolute server paths in the free text Console shows to anyone with `feature.view`: dependency
 * check failures, plugin issues and plugin management errors. Where the project lives on the
 * server is not theirs to know; which file inside the project is wrong is.
 */
import { realpathSync } from 'node:fs';
import { resolve, sep } from 'node:path';

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
/** A quoted absolute path, up to its closing quote: directories may contain spaces, commas or apostrophes. */
const QUOTED_PATH = /(?<![A-Za-z0-9_])(['"`])((?:\/(?![/'"`])|[A-Za-z]:[\\/]|\\\\)[^\r\n]{1,1024}?)\1(?![A-Za-z0-9_])/gu;
/** A line of a manifest problem, `- <file>.json#<field> …`: everything before the file name is its directory. */
const MANIFEST_PATH = /(?<=^(?:- )?)(?:\/(?!\/)|[A-Za-z]:[\\/]|\\\\)[^\r\n#]{0,1024}?\.json(?=#)/gmu;
/** Starts outside a longer path, a URL, a package name and an already shortened path; `//host/share/…` included. */
const POSIX_PATH = /(?<![\p{L}\p{N}_.~…@<\]/\\]|[A-Za-z0-9_]>)(?:(?<!:)\/)?(?:\/(?:[^\s'"`/\\()<>,;，；。：]|\([^\s'"`/\\()]*\))+)+\/?/gu;
const WINDOWS_PATH = /(?<![\p{L}\p{N}_])(?:[A-Za-z]:[\\/](?![\\/])|\\\\(?=[^\s\\]))[^\s'"`<>,;，；。：]*/gu;

const lastSegment = (path: string) => path.split(/[\\/]/u).filter(Boolean).pop() ?? '';

/** The ways a message may spell the project root, longest first: as configured, resolved through links, with `/`. */
function rootSpellings(projectRoot: string): readonly string[] {
  const configured = resolve(projectRoot);
  const roots = [configured];
  for (const realpath of [realpathSync, realpathSync.native]) {
    try { roots.push(realpath(configured)); } catch { /* not readable: the configured spelling only */ }
  }
  // A project at the file system root has no prefix to remove.
  const prefixes = roots.filter(root => !root.endsWith(sep)).flatMap(root => [root, root.replaceAll('\\', '/')]);
  return [...new Set(prefixes)].sort((a, b) => b.length - a.length);
}

/**
 * Paths inside `projectRoot` become relative to it (`./plugins/a/package.json`); every other
 * absolute path keeps its last segment only (`…/package.json`). Applying it again changes nothing.
 */
export function hideServerPaths(text: string, projectRoot?: string): string {
  let out = text
    .replace(/\bfile:\/\/(?:\/(?=[A-Za-z]:)|(?=\/))/gu, '')
    // `file://host/share/…` is a network path.
    .replace(/\bfile:(?=\/\/[^\s/])/gu, '');
  for (const prefix of projectRoot === undefined ? [] : rootSpellings(projectRoot)) {
    // Matched as a whole, so a root with spaces is removed too; `/srv/bot-old` is not `/srv/bot`.
    out = out.replace(new RegExp(`(?<![A-Za-z0-9_.~/\\\\-])${escapeRegExp(prefix)}(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}])`, 'gu'), '.');
  }
  const shorten = (path: string) => `…${/^[/]/u.test(path) ? '/' : '\\'}${lastSegment(path)}`;
  return out
    // Project paths read the same on Windows.
    .replace(/(?<![\w.\\/])\.\\[^\s'"`]*/gu, path => path.replaceAll('\\', '/'))
    .replace(QUOTED_PATH, (_match, quote: string, path: string) => `${quote}${shorten(path)}${quote}`)
    .replace(MANIFEST_PATH, shorten)
    .replace(WINDOWS_PATH, shorten)
    .replace(POSIX_PATH, shorten);
}

/** The free text fields of a plugin management answer (state, install plan, dependency check, apply result). */
export function hideManagementPaths<T>(answer: T, projectRoot: string): T {
  if (!answer || typeof answer !== 'object') return answer;
  const record = answer as Record<string, unknown>;
  const hide = (value: unknown) => typeof value === 'string' ? hideServerPaths(value, projectRoot) : value;
  const changes: Record<string, unknown> = {};
  for (const key of ['issues', 'warnings']) {
    if (Array.isArray(record[key])) changes[key] = Object.freeze((record[key] as unknown[]).map(hide));
  }
  if (typeof record.error === 'string') changes.error = hide(record.error);
  // An operation answers with the state after it, an installation also with its plan.
  for (const key of ['state', 'plan']) {
    if (record[key] && typeof record[key] === 'object') changes[key] = hideManagementPaths(record[key], projectRoot);
  }
  return Object.keys(changes).length > 0 ? Object.freeze({ ...record, ...changes }) as T : answer;
}

/** The same error (class, code, completed stages) without server paths in its message and state. */
export function hideErrorPaths(error: unknown, projectRoot: string): unknown {
  if (!(error instanceof Error)) return typeof error === 'string' ? hideServerPaths(error, projectRoot) : error;
  const state = (error as { state?: unknown }).state;
  const message = hideServerPaths(error.message, projectRoot);
  if (message === error.message && state === undefined) return error;
  return Object.create(Object.getPrototypeOf(error) as object, {
    ...Object.getOwnPropertyDescriptors(error),
    message: { value: message, configurable: true, writable: true },
    // An accessor on native errors, which a copy does not answer.
    stack: { value: error.stack, configurable: true, writable: true },
    ...(state === undefined ? {} : { state: { value: hideManagementPaths(state, projectRoot), configurable: true, enumerable: true } }),
  }) as Error;
}
