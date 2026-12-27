import * as path from 'node:path';
import type {
  SelfChangeApplyPorts,
  SelfChangeConfigOperation,
  SelfChangeConfigPort,
  SelfChangeHealth,
  SelfChangeHealthInput,
  SelfChangeRecord,
} from '@zhin.js/agent';
import type { ConsoleConfigApplicationStatus, ConsoleConfigPatchRequest, ConsoleConfigPatchResult } from '@zhin.js/console';
import { pluginFailureOf } from '@zhin.js/kernel';
import { ConfigDocumentConflictError, ConfigValidationError, ConfigurationSupersededError, HOST_CONFIG_KEYS } from '@zhin.js/runtime';
import { attentionFailureReason, ConfigCommitRefusedError, ConfigPatchScopeError } from './console/module.js';

/**
 * Process-owned host side of ADR 0040 §5 / §6 (slice E2): the ports a {@link import('@zhin.js/agent').SelfChangeApplier}
 * needs that only the Root process can provide.
 *
 * - `reload`: `RootHost.reloadSources()` — the same HMR path, also when file watching is disabled.
 * - `requestRestart`: a `restart-request` the gateway turns into a fresh process (ADR 0054 §3).
 * - `health`: the committed generation is up, the plugins owning the changed files are assembled, and no
 *   runtime error was reported since the change started applying (after a restart: since this process started).
 * - `config`: field patches and whole-source rollback through `ConsoleConfigurationStore`.
 *
 * Agent generations come and go (every reload builds a new one); the newest binds its applier here. Applies are
 * serialized across generations, and `recover()` runs once per process after the first generation has started.
 */
export interface SelfChangeConfigurationSource {
  readSource(): Promise<Readonly<{ source: string; revision: string }>>;
  patch(request: ConsoleConfigPatchRequest): Promise<ConsoleConfigPatchResult>;
  replaceSource(source: string, expectedRevision: string): Promise<Readonly<{ revision: string; restartRequired: boolean }> & ConsoleConfigApplicationStatus>;
}

export interface SelfChangeApplyHostOptions {
  readonly projectRoot: string;
  /** `RootHost.reloadSources` (absolute paths). */
  readonly reload: (sources: readonly string[]) => Promise<'reloaded' | 'restart'>;
  /** Controlled restart via the gateway (`restart-request`). */
  readonly restart: () => void;
  /** Committed Root snapshot; throws / undefined while none is committed. */
  readonly snapshot: () => Readonly<{ generation: number; tree: ReadonlyMap<string, unknown> }> | undefined;
  readonly ownership?: () => Readonly<{ ownersForPath(source: string): readonly string[] }> | undefined;
  /** Plugins the running generation left out because they failed (ADR 0072). */
  readonly quarantined?: () => readonly Readonly<{ instanceKey: string; error: string }>[];
  readonly configuration?: SelfChangeConfigurationSource;
  /** Absolute root config file; reloaded with a change that carries a config patch. */
  readonly configFile?: string;
  /**
   * #1051 F1 / Q6=A: whether a controlled restart brings the process back (a `zhin` supervisor is present and
   * the process was not started with `--once`). Default true. When false, `change_draft` does not submit changes
   * that need a restart, and the applier rolls back instead of restarting.
   */
  readonly restartSupported?: boolean;
  /**
   * Resolves when the root config can be written: no gateway dependency transaction holds its lock.
   * Awaited before an apply, `recover()` and the approved leftovers start, so a change is not started
   * (files written, config intent persisted) only to have its config commit refused, and a restart the
   * transaction itself performs does not race the resumed changes.
   */
  readonly waitForConfigWrites?: () => Promise<void>;
}

/** What the Agent generation contributes: the control plane and the IM. */
export type SelfChangeGenerationPorts = Pick<SelfChangeApplyPorts, 'emergencyStop' | 'report'>;

/** The slice of {@link import('@zhin.js/agent').SelfChangeApplier} the host drives. */
export interface SelfChangeApplierHandle {
  apply(id: string): Promise<unknown>;
  recover(): Promise<number>;
  /** Leftover `approved` at start: applied within the approval window, else expired (#1051 Q2=B). Required so the window cannot be skipped. */
  resumeApproved(id: string): Promise<unknown>;
}

export class HostSelfChangeApply {
  readonly #options: SelfChangeApplyHostOptions;
  #applier: SelfChangeApplierHandle | undefined;
  #listApproved: (() => Promise<readonly string[]>) | undefined;
  #tail: Promise<unknown> = Promise.resolve();
  #active = 0;
  #deferredRestart: (() => void) | undefined;
  #errors = 0;
  /** Errors reported before the change being applied, or before its restoration started, are not its own. */
  readonly #errorBaseline = new Map<string, number>();
  #started = false;
  #recovered = false;

  constructor(options: SelfChangeApplyHostOptions) {
    this.#options = options;
  }

  /** A controlled restart (gateway `restart-request`) brings this process back; see {@link SelfChangeApplyHostOptions.restartSupported}. */
  get restartSupported(): boolean {
    return this.#options.restartSupported ?? true;
  }

  /** An approved change is being applied (or recovered): HMR restart requests are left to the applier. */
  get active(): boolean {
    return this.#active > 0;
  }

  /**
   * File watching asked for a restart while a change is applying: hold it until the apply flow is done (it may
   * restart by itself after persisting `verifying`; a second request is harmless). Runs now when idle.
   */
  deferRestart(restart: () => void): void {
    if (this.#active === 0) {
      restart();
      return;
    }
    this.#deferredRestart = restart;
  }

  /** Root reported a runtime error (HMR / control); a change applying now is unhealthy. */
  noteError(): void {
    this.#errors += 1;
  }

  /** Full applier ports for one Agent generation. */
  ports(generation: SelfChangeGenerationPorts): SelfChangeApplyPorts {
    const config = this.#options.configuration ? createSelfChangeConfigPort(this.#options.configuration) : undefined;
    const ports: SelfChangeApplyPorts = {
      ...(config ? { config: {
        ...config,
        restore: (source, expectedRevision) => {
          this.#rebaseErrors();
          return config.restore(source, expectedRevision);
        },
      } } : {}),
      reload: input => this.#reload(input),
      requestRestart: () => this.#options.restart(),
      restartSupported: () => this.restartSupported,
      health: input => this.#health(input),
      ...(this.#options.quarantined ? { failedPlugins: () => this.#options.quarantined!().map(plugin => plugin.instanceKey) } : {}),
      emergencyStop: generation.emergencyStop,
      report: generation.report,
    };
    return Object.freeze(ports);
  }

  /**
   * The newest Agent generation binds its applier; the returned function unbinds it on dispose.
   * `listApproved` lists changes approved but never applied (the process ended in between); after `recover()`
   * each goes through `resumeApproved` once (applied when approved within the last hour, else expired, Q2=B).
   */
  bind(applier: SelfChangeApplierHandle, listApproved?: () => Promise<readonly string[]>): () => void {
    this.#applier = applier;
    this.#listApproved = listApproved;
    if (this.#started) void this.#recover();
    return () => {
      if (this.#applier !== applier) return;
      this.#applier = undefined;
      this.#listApproved = undefined;
    };
  }

  /** `onApproved`: apply one change. Serialized across generations; never throws. */
  apply(id: string, onError: (error: unknown) => void = () => undefined): Promise<void> {
    return this.#run(async () => {
      await this.#options.waitForConfigWrites?.();
      // Read after the wait: a hot-applied transaction may have bound a newer generation meanwhile.
      const applier = this.#applier;
      if (!applier) throw new Error(`no Agent generation is bound to apply change ${id}`);
      this.#errorBaseline.set(id, this.#errors);
      try {
        await applier.apply(id);
      } finally {
        this.#errorBaseline.delete(id);
      }
    }).catch(onError);
  }

  /** The first generation has started: resume `applying` / `verifying` changes once (§6 `recover()`). */
  started(): Promise<void> {
    this.#started = true;
    return this.#recover();
  }

  #recover(): Promise<void> {
    if (this.#recovered || !this.#applier) return Promise.resolve();
    this.#recovered = true;
    return this.#run(async () => {
      await this.#options.waitForConfigWrites?.();
      // Read after the wait: a hot-applied transaction may have bound a newer generation meanwhile.
      const applier = this.#applier;
      const listApproved = this.#listApproved;
      if (!applier) throw new Error('no Agent generation is bound to recover self-changes');
      await applier.recover();
      // One failing leftover must not strand the rest until the next start; every error is surfaced at the end.
      const failures: unknown[] = [];
      for (const id of await listApproved?.() ?? []) {
        this.#errorBaseline.set(id, this.#errors);
        try {
          await applier.resumeApproved(id);
        } catch (error) {
          failures.push(error);
        } finally {
          this.#errorBaseline.delete(id);
        }
      }
      if (failures.length === 1) throw failures[0];
      if (failures.length > 1) throw new AggregateError(failures, `${failures.length} approved self-changes failed to resume: ${failures.map(error => error instanceof Error ? error.message : String(error)).join('; ')}`);
    });
  }

  #run<T>(task: () => Promise<T>): Promise<T> {
    this.#active += 1;
    const run = this.#tail.then(task, task).finally(() => {
      this.#active -= 1;
      const restart = this.#active === 0 ? this.#deferredRestart : undefined;
      this.#deferredRestart = undefined;
      restart?.();
    });
    this.#tail = run.catch(() => undefined);
    return run;
  }

  async #reload({ record, changed, configurationHandled }: Parameters<SelfChangeApplyPorts['reload']>[0]): Promise<'reloaded' | 'restart'> {
    if (record.apply?.phase === 'rollback') this.#rebaseErrors();
    try {
      return await this.#options.reload(this.#sources(record, changed, configurationHandled));
    } catch (error) {
      // Restoring a plugin that did not start before the change either: it is still left out, as it was.
      const owner = pluginFailureOf(error)?.owner;
      if (record.apply?.phase === 'rollback' && owner && this.#failedBefore(record).has(instanceKeyOf(owner))
        && this.#options.quarantined?.().some(plugin => plugin.instanceKey === instanceKeyOf(owner))) {
        // HMR reported this expected failure before rejecting the reload.
        this.#rebaseErrors();
        return 'reloaded';
      }
      // The message reaches the chat the change came from; the log already has the error in full.
      throw new Error(attentionFailureReason(error), { cause: error });
    }
  }

  /**
   * Restoring starts over: the errors that made the change fail do not make the restored state unhealthy.
   * Applies are serialized, so at most one change has a baseline.
   */
  #rebaseErrors(): void {
    for (const id of this.#errorBaseline.keys()) this.#errorBaseline.set(id, this.#errors);
  }

  #failedBefore(record: SelfChangeRecord): ReadonlySet<string> {
    return new Set(record.apply?.failedPlugins ?? []);
  }

  #sources(record: SelfChangeRecord, changed: readonly string[], configurationHandled = false): string[] {
    const root = path.resolve(this.#options.projectRoot);
    const sources = changed.map(file => path.join(root, ...file.split('/')));
    if (!configurationHandled && record.configPatch && this.#options.configFile) sources.push(path.resolve(this.#options.configFile));
    return sources;
  }

  async #health({ record, restarted }: SelfChangeHealthInput): Promise<SelfChangeHealth> {
    let snapshot: ReturnType<SelfChangeApplyHostOptions['snapshot']>;
    try {
      snapshot = this.#options.snapshot();
    } catch (error) {
      return { ok: false, error: `no committed generation: ${error instanceof Error ? error.message : String(error)}` };
    }
    if (!snapshot) return { ok: false, error: 'no committed generation' };
    // After a restart this process is new: every error it reported counts.
    const baseline = restarted ? 0 : this.#errorBaseline.get(record.id) ?? this.#errors;
    const errors = this.#errors - baseline;
    if (errors > 0) return { ok: false, error: `${errors} runtime error(s) reported since the change was applied` };
    // A plugin that no longer starts is left out instead of failing the start (ADR 0072).
    // One that was left out before counts only against a change meant for it, and never against restoring it.
    const failedBefore = this.#failedBefore(record);
    const restoring = record.apply?.phase === 'rollback';
    const broken = this.#options.quarantined?.().find(plugin => (record.apply?.failedPlugins && !failedBefore.has(plugin.instanceKey))
      || (!restoring && record.configPatch?.patches.some(patch => patch.path[0] === plugin.instanceKey)));
    if (broken) return { ok: false, error: `plugin ${broken.instanceKey} does not start since the change: ${broken.error}` };
    const ownership = this.#options.ownership?.();
    if (ownership) {
      const root = path.resolve(this.#options.projectRoot);
      for (const file of record.files) {
        if (file.op !== 'write') continue;
        const missing = ownership.ownersForPath(path.join(root, ...file.path.split('/'))).filter(owner => !snapshot.tree.has(owner)
          && !(restoring && failedBefore.has(instanceKeyOf(owner))));
        if (missing.length > 0) return { ok: false, error: `plugin ${missing.join(', ')} owning ${file.path} is not assembled` };
      }
    }
    return { ok: true };
  }
}

function instanceKeyOf(owner: string): string {
  return owner.split('/')[1] ?? '';
}

/**
 * `configPatch` → Console `config:patch`, one request per top-level section: Host sections use the Host
 * allowlist, every other section is scoped to its plugin instance. Revisions chain; the first non-`saved`
 * result stops. Saved/application evidence is preserved; an unknown outcome or
 * superseded source cannot authorize another apply or a snapshot overwrite.
 */
export function createSelfChangeConfigPort(configuration: SelfChangeConfigurationSource): SelfChangeConfigPort {
  return Object.freeze({
    async read() {
      const source = await configuration.readSource();
      return Object.freeze({ source: source.source, revision: source.revision });
    },
    async patch(expectedRevision: string, patches: readonly SelfChangeConfigOperation[]) {
      const groups = new Map<string, SelfChangeConfigOperation[]>();
      for (const patch of patches) {
        const section = patch.path[0] ?? '';
        const list = groups.get(section) ?? [];
        list.push(patch);
        groups.set(section, list);
      }
      let revision = expectedRevision;
      let restartRequired = false;
      let application: ConfigApplication | undefined;
      let allHandled = true;
      for (const [section, group] of groups) {
        const host = (HOST_CONFIG_KEYS as readonly string[]).includes(section);
        let result: ConsoleConfigPatchResult;
        try {
          // Agent self-change holds no `.env` authority: secret literals are refused (`env-write-required`, #1250).
          result = await configuration.patch({
            ...(host ? {} : { instanceKey: section }), expectedRevision: revision, patches: group,
          });
        } catch (error) {
          if (error instanceof ConfigDocumentConflictError || error instanceof ConfigurationSupersededError) return Object.freeze({ status: 'conflict' as const,
            message: 'Configuration source was superseded' });
          // Refused before writing (a dependency transaction holds its lock): definitely not saved,
          // so the change rolls back cleanly instead of waiting for a manual check.
          if (error instanceof ConfigCommitRefusedError) return Object.freeze({ status: 'invalid' as const,
            message: `Configuration write was refused before saving: ${error.message}`, ...(revision !== expectedRevision ? { revision } : {}) });
          if (error instanceof ConfigValidationError || error instanceof ConfigPatchScopeError) return Object.freeze({ status: 'invalid' as const,
            message: 'Configuration candidate was rejected', ...(revision !== expectedRevision ? { revision } : {}) });
          return Object.freeze({ status: 'unconfirmed' as const, message: 'Configuration save outcome is unconfirmed' });
        }
        if (result.status !== 'saved') return Object.freeze({ status: result.status, message: result.message,
          ...(revision !== expectedRevision ? { revision } : {}) });
        revision = result.revision;
        restartRequired ||= result.restartRequired;
        const outcome = configApplication(result);
        if (outcome && outcome !== 'applied' && outcome !== 'restart-pending') return Object.freeze({ status: 'saved' as const,
          revision, restartRequired, application: outcome });
        if (!outcome) allHandled = false;
        if (outcome) application = application === 'restart-pending' ? application : outcome;
      }
      return Object.freeze({ status: 'saved' as const, revision, restartRequired, ...(allHandled && application ? { application } : {}) });
    },
    async restore(source: string, expectedRevision: string) {
      try {
        const restored = await configuration.replaceSource(source, expectedRevision);
        const application = configApplication(restored);
        return Object.freeze({ revision: restored.revision, restartRequired: restored.restartRequired, ...(application ? { application } : {}) });
      } catch (error) {
        // A refused commit wrote nothing: the snapshot is definitely not restored (`blocked`), not unknown.
        return Object.freeze({ restartRequired: false, application: error instanceof ConfigDocumentConflictError || error instanceof ConfigurationSupersededError
          ? 'superseded' as const : error instanceof ConfigValidationError ? 'invalid' as const
          : error instanceof ConfigCommitRefusedError ? 'blocked' as const : 'unconfirmed' as const });
      }
    },
  });
}

type ConfigApplication = NonNullable<Awaited<ReturnType<SelfChangeConfigPort['restore']>>['application']>;
function configApplication(
  result: Readonly<{ revision: string; restartRequired?: boolean }> & ConsoleConfigApplicationStatus,
): ConfigApplication | undefined {
  if (result.applicationError) return result.applicationError;
  const application = result.application;
  if (!application) return undefined;
  if (application.sourceRevision !== result.revision || application.saved !== true
    || !Number.isSafeInteger(application.generation) || application.generation <= 0
    || !Number.isSafeInteger(application.applicationRevision) || application.applicationRevision <= 0
    || !Array.isArray(application.groups) || application.groups.some(group => !group || typeof group !== 'object')) return 'unconfirmed';
  if (application.groups.some(group => group.status === 'superseded')) return 'superseded';
  if (application.groups.some(group => group.status === 'unknown')) return 'unconfirmed';
  if (application.groups.some(group => group.status === 'failed')) return 'failed';
  if (application.groups.some(group => group.status === 'blocked')) return 'blocked';
  if (application.groups.some(group => group.status !== 'applied' && group.status !== 'restart-pending')) return 'unconfirmed';
  if (!application.groups.some(group => group.status === 'restart-pending')) return 'applied';
  // A group waiting for a restart while the save says none is required is inconsistent: do not trust either.
  return result.restartRequired === true ? 'restart-pending' : 'unconfirmed';
}
