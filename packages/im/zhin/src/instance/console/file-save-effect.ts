/**
 * What saving a project file in the Console file manager (`files:save`) did to the running
 * instance. The file manager only writes the file; a watching instance picks the change up by
 * itself, any other instance keeps running what it loaded until it is restarted.
 */
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import type { RuntimeProjectFileSaveEffect } from '@zhin.js/http';
import type { ConfigDocumentSnapshot, RuntimeConfigDocument } from '@zhin.js/kernel';
import {
  changedManifestFields,
  HOST_RESOURCE_CONFIG_KEYS,
  isRuntimeManifestField,
  PLUGIN_PACKAGE_RUNTIME_MANIFEST_FIELDS,
  type ConfigApplicationResult,
  type RuntimeWatchScope,
  type SourceOwnershipIndex,
} from '@zhin.js/runtime';

/** Saves a file and says what that did to the running instance; `undefined` when that is not known (in time). */
export type ProjectFileSaveObserver = (
  filePath: string,
  save: () => Promise<void>,
) => Promise<RuntimeProjectFileSaveEffect | undefined>;

export interface ProjectFileSaveObserverOptions {
  readonly projectRoot: string;
  /** What this instance watches: a change in a watched scope reloads (or restarts) on its own. */
  readonly watch: readonly RuntimeWatchScope[];
  /** The Agent Host runs: it keeps the bot's root instruction files as they were at start. */
  readonly agent?: boolean;
  /** Longest wait for the check of a saved configuration (default {@link CONFIG_CHECK_TIMEOUT_MS}). */
  readonly configCheckTimeoutMs?: number;
  readonly readConfig: () => Promise<ConfigDocumentSnapshot>;
  readonly runtime: {
    isConfigurationSource(source: string): boolean;
    validateConfiguration(document: RuntimeConfigDocument): Promise<void>;
    readonly configurationApplication: Pick<ConfigApplicationResult, 'sourceRevision' | 'groups'>;
    readonly sourceOwnership: Pick<SourceOwnershipIndex, 'ownersForPath' | 'recordsFor' | 'isChildPluginManifest'>;
  };
}

/**
 * The check waits for the Runtime's control queue, which a start or a long apply holds. The file is
 * written by then, so the reply must not wait past the Console's own request timeout (10 s).
 */
const CONFIG_CHECK_TIMEOUT_MS = 3_000;
const RELOAD_POLL_MS = 50;

const UNAFFECTED: RuntimeProjectFileSaveEffect = Object.freeze({ restartRequired: false });
const RESTART: RuntimeProjectFileSaveEffect = Object.freeze({ restartRequired: true });
/** A restart would load a file the Runtime rejects, so none is suggested. */
const INVALID: RuntimeProjectFileSaveEffect = Object.freeze({ restartRequired: false, applicationError: 'invalid' });

export function createProjectFileSaveObserver(options: ProjectFileSaveObserverOptions): ProjectFileSaveObserver {
  const { projectRoot, runtime } = options;
  /** The configuration the instance runs, remembered while later saves move the file away from it. */
  let running: ConfigDocumentSnapshot | undefined;
  /** Each `package.json` as it was before its first save here, i.e. as the instance loaded it. */
  const loadedManifests = new Map<string, unknown>();

  const runningConfig = (candidate: ConfigDocumentSnapshot | undefined): ConfigDocumentSnapshot | undefined => {
    const revision = runtime.configurationApplication.sourceRevision;
    if (candidate?.revision === revision) running = candidate;
    return running?.revision === revision ? running : undefined;
  };

  async function saveConfiguration(save: () => Promise<void>): Promise<RuntimeProjectFileSaveEffect | undefined> {
    runningConfig(await options.readConfig().catch(() => undefined));
    await save();
    const expired = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<undefined>(done => {
      timer = setTimeout(() => { expired.abort(); done(undefined); }, options.configCheckTimeoutMs ?? CONFIG_CHECK_TIMEOUT_MS);
    });
    try { return await Promise.race([checkConfiguration(expired.signal), timeout]); }
    finally { clearTimeout(timer); }
  }

  async function checkConfiguration(expired: AbortSignal): Promise<RuntimeProjectFileSaveEffect | undefined> {
    let saved: ConfigDocumentSnapshot;
    try {
      saved = await options.readConfig();
      await runtime.validateConfiguration(saved.document);
    } catch { return INVALID; }
    if (options.watch.includes('config')) return watchedConfiguration(saved, expired);
    // An earlier write may still wait for a restart (or may have failed to apply).
    if (runtime.configurationApplication.groups.some(group => group.status !== 'applied')) return RESTART;
    const current = runningConfig(saved);
    return current && isDeepStrictEqual(current.document, saved.document)
      && isDeepStrictEqual(current.pluginOrder, saved.pluginOrder) ? UNAFFECTED : RESTART;
  }

  /**
   * The watcher applies Plugin settings by itself, but Host resources (`http`, `database`, ...) may
   * still need a restart. Only its reload can tell, so wait for that when one of them is involved.
   */
  async function watchedConfiguration(saved: ConfigDocumentSnapshot, expired: AbortSignal): Promise<RuntimeProjectFileSaveEffect | undefined> {
    const settled = () => runtime.configurationApplication.groups.every(group => group.status === 'applied');
    const current = runningConfig(saved);
    if (settled() && current && HOST_RESOURCE_CONFIG_KEYS.every(key => isDeepStrictEqual(current.document[key], saved.document[key]))) return UNAFFECTED;
    while (runtime.configurationApplication.sourceRevision !== saved.revision) {
      if (expired.aborted) return undefined;
      await delay(RELOAD_POLL_MS);
    }
    return settled() ? UNAFFECTED : RESTART;
  }

  async function saveManifest(file: string, save: () => Promise<void>): Promise<RuntimeProjectFileSaveEffect> {
    const before = readManifest(file);
    await save();
    if (!loadedManifests.has(file)) loadedManifests.set(file, before);
    const after = readManifest(file);
    if (asRecord(after) === undefined) return INVALID;
    const extra = runtime.sourceOwnership.isChildPluginManifest(file) ? PLUGIN_PACKAGE_RUNTIME_MANIFEST_FIELDS : [];
    return changedManifestFields(loadedManifests.get(file), after).some(field => isRuntimeManifestField(field, extra)) ? RESTART : UNAFFECTED;
  }

  return async (filePath, save) => {
    const file = resolve(projectRoot, filePath);
    if (runtime.isConfigurationSource(file)) return saveConfiguration(save);
    if (!options.watch.includes('source') && (
      (options.agent === true && isBotInstructionFile(projectRoot, file)) || isLoadedSource(projectRoot, file, runtime.sourceOwnership))) {
      if (basename(file) === 'package.json') return saveManifest(file, save);
      await save();
      return RESTART;
    }
    await save();
    return UNAFFECTED;
  };
}

/** Root Markdown the Agent Host reads at start; a non-empty `BOT.md` replaces `AGENTS.md`. */
function isBotInstructionFile(projectRoot: string, file: string): boolean {
  if (dirname(file) !== resolve(projectRoot)) return false;
  const name = basename(file);
  if (name !== 'AGENTS.md') return name === 'SOUL.md' || name === 'TOOLS.md' || name === 'BOT.md';
  try { return !readFileSync(join(projectRoot, 'BOT.md'), 'utf8').trim(); } catch { return true; }
}

const MODULE_EXTENSIONS = new Set(['.cjs', '.cts', '.js', '.json', '.jsx', '.mjs', '.mts', '.ts', '.tsx']);

/** Whether the instance reads this file when it loads the project, rather than when it is used (or never). */
function isLoadedSource(
  projectRoot: string,
  file: string,
  ownership: ProjectFileSaveObserverOptions['runtime']['sourceOwnership'],
): boolean {
  if (ownership.recordsFor(file).length > 0) return true;
  if (ownership.ownersForPath(file).length === 0) return false;
  const packageRoot = nearestPackageRoot(projectRoot, file);
  // A Plugin package in the project that the configuration does not mount is not loaded.
  if (packageRoot !== resolve(projectRoot) && !isMounted(packageRoot, ownership)
    && asRecord(readManifest(join(packageRoot, 'package.json')))?.zhin !== undefined) return false;
  const name = basename(file);
  const parts = relative(packageRoot, file).split(sep);
  // Agent packages are read whole at load: agent.json, Markdown, workflows/ and knowledge/.
  if (parts[0] === 'agents' && parts.length === 3) return true;
  if (parts[0] === 'agents' && (parts[2] === 'workflows' || parts[2] === 'knowledge')) return parts.length === 4;
  // Of a Skill only SKILL.md and its private tools are loaded; references and scripts are read on use.
  const skill = parts[0] === 'skills' ? parts.slice(2) : parts[0] === 'agents' && parts[2] === 'skills' ? parts.slice(4) : undefined;
  if (skill && skill[0] !== 'tools') return skill.length === 1 && name === 'SKILL.md';
  if (!MODULE_EXTENSIONS.has(extname(name))) return false;
  // At the root only the entry, schema.json and package.json are loaded; those have ownership records.
  if (parts.length === 1 && extname(name) === '.json') return name === 'package.json' || name === 'schema.json';
  return !parts.includes('tests') && !/\.(?:test|spec)\.[cm]?[jt]sx?$|\.d\.[cm]?ts$/u.test(name);
}

function isMounted(packageRoot: string, ownership: ProjectFileSaveObserverOptions['runtime']['sourceOwnership']): boolean {
  const manifest = join(packageRoot, 'package.json');
  return ownership.recordsFor(manifest).length > 0 || ownership.isChildPluginManifest(manifest);
}

function nearestPackageRoot(projectRoot: string, file: string): string {
  const root = resolve(projectRoot);
  for (let directory = dirname(file); directory !== root && directory !== dirname(directory); directory = dirname(directory)) {
    if (existsSync(join(directory, 'package.json'))) return directory;
  }
  return root;
}

/** The parsed manifest; `undefined` when it is missing or not valid JSON. */
function readManifest(file: string): unknown {
  try { return JSON.parse(readFileSync(file, 'utf8')) as unknown; } catch { return undefined; }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
