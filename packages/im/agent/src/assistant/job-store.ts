/**
 * Schedule JobStore — SQL persistence (`agent_schedule_jobs`) with legacy file mode as fallback
 */
import { resolveLocale, type Locale } from '@zhin.js/plugin-runtime';
import type { DatabaseScheduleJobStorage } from './job-storage.js';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { formatCompact, getLogger } from '@zhin.js/logger';
import { type ScheduleJob, type ScheduleJobFile, type JobAction, type JobNotify, SCHEDULE_JOBS_FILENAME, SCHEDULE_JOBS_VERSION } from './types.js';
import { parseScheduleJobCreator } from './job-creator.js';
import { parseScheduleJobExecutionPlan } from './schedule-execution.js';
import { parseJobNotify, resolveEffectiveNotify } from './notification-router.js';
import { parseScheduledPromptProvenance } from '../security/provenance.js';
const logger = getLogger('schedule-job-store');

export interface ScheduleJobStoreOptions {
  dataDir: string;
  defaultLocale?: Locale;
  /** 读盘时合并 `{ channel: im }` 等缺 target 的 notify（与 resolveEffectiveNotify 一致） */
  defaultNotify?: JobNotify;
}

export function getScheduleJobsPath(dataDir: string): string {
  return path.join(dataDir, SCHEDULE_JOBS_FILENAME);
}

export class ScheduleJobStore {
  private dataDir: string;
  private readonly defaultLocale: Locale;
  private filePath: string;
  private defaultNotify?: JobNotify;
  private cache: ScheduleJobFile | null = null;
  private database?: DatabaseScheduleJobStorage;

  /** Must run before loading the existing scheduler or publishing this generation. */
  async activateDatabase(database: DatabaseScheduleJobStorage): Promise<void> {
    if (this.database) throw new Error('Schedule storage already activated');
    await database.activate(async () => {
      let raw: string;
      try { raw = await fs.promises.readFile(this.filePath, 'utf-8'); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return this.emptyStore(); throw error; }
      const value = JSON.parse(raw) as ScheduleJobFile;
      if (!value || !Array.isArray(value.jobs)) throw new Error('Invalid schedule-jobs file; migration did not change the original');
      return { version: value.version ?? SCHEDULE_JOBS_VERSION,
        jobs: value.jobs.map(job => normalizeJob(job as unknown as Record<string, unknown>, this.defaultNotify)) };
    });
    this.cache = null;
    this.database = database;
    await this.retireMigratedFile();
  }

  /**
   * `activate` returns only once the database holds the migration marker, written in the same
   * transaction as the import, so the JSON file is no longer read: rename it to
   * `schedule-jobs.json.migrated` so nobody edits a file that has no effect (#1250). Idempotent;
   * a rename failure only logs.
   */
  private async retireMigratedFile(): Promise<void> {
    try {
      await fs.promises.access(this.filePath);
    } catch {
      return;
    }
    let target = `${this.filePath}.migrated`;
    for (let index = 1; fs.existsSync(target); index++) target = `${this.filePath}.migrated.${index}`;
    try {
      await fs.promises.rename(this.filePath, target);
      logger.info(formatCompact({ op: 'schedule_jobs_file_migrated', from: path.basename(this.filePath), to: path.basename(target),
        store: 'database:agent_schedule_jobs' }));
    } catch (error) {
      logger.warn(formatCompact({ op: 'schedule_jobs_file_rename_failed', error: error instanceof Error ? error.message : String(error) }));
    }
  }

  constructor(options: ScheduleJobStoreOptions) {
    this.dataDir = options.dataDir;
    this.defaultLocale = resolveLocale(options.defaultLocale);
    this.filePath = getScheduleJobsPath(options.dataDir);
    this.defaultNotify = options.defaultNotify;
  }

  getDataDir(): string {
    return this.dataDir;
  }

  private emptyStore(): ScheduleJobFile {
    return { version: SCHEDULE_JOBS_VERSION, jobs: [] };
  }

  async read(): Promise<ScheduleJobFile> {
    if (this.database) return this.database.read();
    if (this.cache) return this.cache;
    try {
      const raw = await fs.promises.readFile(this.filePath, 'utf-8');
      const data = JSON.parse(raw) as ScheduleJobFile;
      if (!data || !Array.isArray(data.jobs)) {
        this.cache = this.emptyStore();
        return this.cache;
      }
      this.cache = {
        version: data.version ?? SCHEDULE_JOBS_VERSION,
        jobs: (data.jobs as unknown[]).map((j) =>
          normalizeJob(j as Record<string, unknown>, this.defaultNotify),
        ),
      };
      return this.cache;
    } catch (e: unknown) {
      const err = e as NodeJS.ErrnoException;
      if (err?.code === 'ENOENT') {
        this.cache = this.emptyStore();
        return this.cache;
      }
      throw e;
    }
  }

  private invalidateCache(): void {
    this.cache = null;
  }

  async write(store: ScheduleJobFile): Promise<void> {
    if (this.database) return this.database.update(file => { file.jobs = store.jobs; file.version = store.version; });
    await fs.promises.mkdir(path.dirname(this.filePath), { recursive: true });
    await fs.promises.writeFile(this.filePath, JSON.stringify(store, null, 2), 'utf-8');
    this.cache = store;
  }

  async listJobs(): Promise<ScheduleJob[]> {
    const store = await this.read();
    return store.jobs.map((j) => structuredClone(j));
  }

  async getJob(id: string): Promise<ScheduleJob | undefined> {
    if (this.database) return this.database.get(id);
    const store = await this.read();
    const found = store.jobs.find((j) => j.id === id);
    return found ? structuredClone(found) : undefined;
  }

  async upsertJob(job: ScheduleJob): Promise<void> {
    if (this.database) return this.database.mutateJob(job.id, existing => {
      const localized = { ...job, locale: existing ? resolveLocale(existing.locale) : resolveLocale(job.locale ?? this.defaultLocale) };
      return { result: undefined, job: existing && isSameScheduleJobBusiness(existing, localized) ? existing : { ...localized,
        createdAt: existing?.createdAt ?? (job.createdAt || Date.now()), updatedAt: Date.now() } };
    });
    const store = await this.read();
    const idx = store.jobs.findIndex((j) => j.id === job.id);
    const now = Date.now();
    job = { ...job, locale: idx >= 0 ? resolveLocale(store.jobs[idx]!.locale) : resolveLocale(job.locale ?? this.defaultLocale) };
    if (idx >= 0) {
      const existing = store.jobs[idx]!;
      if (isSameScheduleJobBusiness(existing, job)) {
        return;
      }
      store.jobs[idx] = { ...job, createdAt: existing.createdAt, updatedAt: now };
    } else {
      store.jobs.push({ ...job, updatedAt: now, createdAt: job.createdAt || now });
    }
    await this.write(store);
  }

  async removeJob(id: string): Promise<boolean> {
    if (this.database) return this.database.mutateJob(id, job => ({ job: undefined, result: job !== undefined }));
    const store = await this.read();
    const before = store.jobs.length;
    store.jobs = store.jobs.filter((j) => j.id !== id);
    if (store.jobs.length < before) {
      await this.write(store);
      return true;
    }
    return false;
  }

  async updateJobState(id: string, patch: Partial<ScheduleJob['state']>): Promise<void> {
    if (this.database) return this.database.mutateJob(id, job => ({ result: undefined,
      job: job ? { ...job, updatedAt: Date.now(), state: { ...job.state, ...patch } } : undefined,
    }));
    const job = await this.getJob(id);
    if (!job) return;
    job.state = { ...job.state, ...patch };
    job.updatedAt = Date.now();
    await this.upsertJob(job);
  }

  async findEventJobByEventId(eventId: string): Promise<ScheduleJob | undefined> {
    if (this.database && typeof this.database.findByEventId === 'function') {
      const found = await this.database.findByEventId(eventId);
      return found ? structuredClone(found) : undefined;
    }
    const jobs = await this.listJobs();
    return jobs.find((j) => j.schedule.kind === 'event' && j.schedule.eventId === eventId);
  }

  async createEventJob(input: {
    id: string;
    label?: string;
    action: JobAction;
    notify?: JobNotify;
    source: string;
    eventType?: string;
    eventId?: string;
    payload?: unknown;
  }): Promise<ScheduleJob> {
    const now = Date.now();
    const job: ScheduleJob = {
      id: input.id,
      label: input.label,
      enabled: true,
      schedule: {
        kind: 'event',
        eventId: input.eventId,
        source: input.source,
        eventType: input.eventType,
      },
      action: input.action,
      notify: input.notify ?? { channel: 'silent' },
      createdAt: now,
      updatedAt: now,
      state: {},
      source: 'event',
      eventPayload: input.payload,
    };
    await this.upsertJob(job);
    return job;
  }
}

/** Compare business fields; ignore timestamps that upsert always refreshes. */
function isSameScheduleJobBusiness(a: ScheduleJob, b: ScheduleJob): boolean {
  return JSON.stringify(scheduleJobBusiness(a)) === JSON.stringify(scheduleJobBusiness(b));
}

function scheduleJobBusiness(job: ScheduleJob): unknown {
  return {
    id: job.id,
    locale: job.locale,
    label: job.label,
    enabled: job.enabled,
    schedule: job.schedule,
    action: job.action,
    notify: job.notify,
    notifyOnFailure: job.notifyOnFailure,
    state: job.state ?? {},
    source: job.source,
    createdBy: job.createdBy,
    executionPlan: job.executionPlan,
    activityFeedback: job.activityFeedback,
    budget: job.budget,
    eventPayload: job.eventPayload,
    provenance: job.provenance,
  };
}

function normalizeJob(raw: Record<string, unknown>, defaultNotify?: JobNotify): ScheduleJob {
  const notify = parseJobNotify(
    resolveEffectiveNotify(raw.notify as JobNotify | undefined, defaultNotify),
  );
  const schedule = raw.schedule as ScheduleJob['schedule'];
  const action = raw.action as JobAction;
  if (!schedule || !action) {
    throw new Error(`ScheduleJobStore: job "${String(raw.id)}" 缺少 schedule 或 action（agent_schedule_jobs 迁移或文件存储）`);
  }
  return {
    id: String(raw.id),
    locale: resolveLocale(raw.locale),
    label: raw.label != null ? String(raw.label) : undefined,
    enabled: raw.enabled !== false,
    schedule,
    action,
    notify,
    notifyOnFailure: raw.notifyOnFailure === true ? true : undefined,
    createdAt: Number(raw.createdAt) || Date.now(),
    updatedAt: Number(raw.updatedAt) || Date.now(),
    state: (raw.state as ScheduleJob['state']) ?? {},
    source: raw.source as ScheduleJob['source'],
    createdBy: parseScheduleJobCreator(raw.createdBy),
    executionPlan: parseScheduleJobExecutionPlan(raw.executionPlan),
    activityFeedback: raw.activityFeedback === true ? true : undefined,
    budget: raw.budget && typeof raw.budget === 'object'
      ? raw.budget as ScheduleJob['budget']
      : undefined,
    eventPayload: raw.eventPayload,
    ...(raw.provenance !== undefined && raw.provenance !== null
      ? { provenance: parseScheduledPromptProvenance(raw.provenance) }
      : {}),
  };
}

export function createScheduleJobStoreFromConfig(
  dataDir: string,
  options?: { defaultNotify?: JobNotify; defaultLocale?: Locale },
): ScheduleJobStore {
  return new ScheduleJobStore({ dataDir, defaultNotify: options?.defaultNotify, defaultLocale: options?.defaultLocale });
}
