/**
 * Assistant Profile 加载与 Bootstrap 合并（M5）
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { type BootstrapFile, type BootstrapFileName, BOOTSTRAP_FILENAMES, loadBootstrapFiles } from '../bootstrap.js';
import { type AssistantProfileConfig, ASSISTANT_PROFILE_VERSION, DEFAULT_HEARTBEAT_PROMPT, DEFAULT_PROFILE_FILENAME, PROFILE_HEARTBEAT_JOB_ID, PROFILE_MORNING_BRIEF_JOB_ID, PROFILE_BEDTIME_CHECK_JOB_ID, type AssistantProfile, type AssistantProfileRoutineCron, type AssistantProfileRoutineHeartbeat } from './profile-types.js';
import type { ScheduleJobStore } from './job-store.js';
import type { JobNotify, ScheduleJob } from './types.js';
import { parseJobNotify, resolveEffectiveNotify } from './notification-router.js';
import { buildJobScheduleFromCronInput } from '../schedule-cron.js';
import { scheduleEveryMsError } from './schedule-limits.js';
import { formatCompact, getLogger } from '@zhin.js/logger';

const logger = getLogger('assistant-profile');

/**
 * Upsert a profile-declared job without discarding what the scheduler recorded: `state` (last /
 * next run) and `createdAt` survive a restart. The profile is the declaration source for the
 * job's definition, including `enabled`; a change of `enabled` is logged.
 */
async function upsertProfileJob(store: ScheduleJobStore, job: ScheduleJob): Promise<void> {
  const existing = await store.getJob(job.id);
  if (existing) {
    if (existing.enabled !== job.enabled) {
      logger.info(formatCompact({
        op: 'profile_routine_aligned', job: job.id, enabled: job.enabled, previous: existing.enabled,
      }));
    }
    job = {
      ...job,
      createdAt: existing.createdAt,
      // A disabled job has no next run; keep the rest of the recorded state.
      state: job.enabled ? existing.state : { ...existing.state, nextRunAtMs: undefined },
    };
  }
  await store.upsertJob(job);
}
function resolveProfileJobNotify(
  routineNotify: JobNotify | undefined,
  profileDefaults: JobNotify | undefined,
): JobNotify {
  const effective = resolveEffectiveNotify(routineNotify, profileDefaults);
  if (effective.channel === 'im') {
    return parseJobNotify(effective);
  }
  return effective;
}

function profileCronJobId(key: string): string {
  if (key === 'morningBrief') return PROFILE_MORNING_BRIEF_JOB_ID;
  if (key === 'bedtimeCheck') return PROFILE_BEDTIME_CHECK_JOB_ID;
  return `assistant-profile-${key}`;
}

function isCronRoutine(
  key: string,
  value: unknown,
): value is AssistantProfileRoutineCron {
  if (key === 'heartbeat' || !value || typeof value !== 'object') return false;
  const routine = value as AssistantProfileRoutineCron;
  return typeof routine.cron === 'string' && typeof routine.prompt === 'string';
}

export function resolveAssistantProfileConfig(
  raw?: AssistantProfileConfig,
): AssistantProfileConfig & { enabled: boolean; file: string } {
  return {
    enabled: raw?.enabled === true,
    file: raw?.file?.trim() || DEFAULT_PROFILE_FILENAME,
  };
}

export function resolveProfilePath(workspaceDir: string, file: string): string {
  return path.isAbsolute(file) ? file : path.join(workspaceDir, file);
}

export async function loadAssistantProfileFile(
  workspaceDir: string,
  profileCfg?: AssistantProfileConfig,
): Promise<AssistantProfile | null> {
  const resolved = resolveAssistantProfileConfig(profileCfg);
  if (!resolved.enabled) return null;

  const filePath = resolveProfilePath(workspaceDir, resolved.file);
  if (!fs.existsSync(filePath)) return null;

  let jsYaml: typeof import('js-yaml');
  try {
    jsYaml = await import('js-yaml');
  } catch {
    return null;
  }

  const raw = fs.readFileSync(filePath, 'utf-8');
  const parsed = jsYaml.load(raw) as AssistantProfile | null;
  if (!parsed || typeof parsed !== 'object') return null;
  return parsed;
}

function profileSectionForName(
  profile: AssistantProfile,
  name: BootstrapFileName,
): string | undefined {
  if (name === 'SOUL.md') return profile.persona?.soul?.trim();
  if (name === 'AGENTS.md') return profile.agents?.trim();
  if (name === 'TOOLS.md') return profile.tools?.trim();
  return undefined;
}

/**
 * Profile 优先，缺失字段回退 SOUL/AGENTS/TOOLS 文件。
 */
export async function loadBootstrapWithProfile(
  workspaceDir?: string,
  profileCfg?: AssistantProfileConfig,
): Promise<{ files: BootstrapFile[]; profile: AssistantProfile | null; profilePath?: string }> {
  const cwd = workspaceDir || process.cwd();
  const resolved = resolveAssistantProfileConfig(profileCfg);
  const profile = await loadAssistantProfileFile(cwd, profileCfg);
  const diskFiles = await loadBootstrapFiles(cwd);

  if (!profile) {
    return { files: diskFiles, profile: null };
  }

  const profilePath = resolveProfilePath(cwd, resolved.file);
  const merged: BootstrapFile[] = [];

  for (const name of BOOTSTRAP_FILENAMES) {
    const fromProfile = profileSectionForName(profile, name);
    if (fromProfile) {
      merged.push({
        name,
        path: `${profilePath}#${name}`,
        content: fromProfile,
        missing: false,
      });
      continue;
    }
    // `BOT.md` takes the AGENTS.md slot when present (#1250).
    const disk = diskFiles.find((f) => f.name === name || (name === 'AGENTS.md' && f.name === 'BOT.md'));
    if (disk) merged.push(disk);
  }

  return { files: merged, profile, profilePath };
}

export function buildScheduleJobFromRoutine(
  jobId: string,
  defaultLabel: string,
  routine: AssistantProfileRoutineCron,
  profileDefaults?: JobNotify,
): ScheduleJob {
  const built = buildJobScheduleFromCronInput(routine.scheduleKind, routine.cron, routine.tz);
  if ('error' in built) {
    throw new Error(`profile routine "${jobId}": ${built.error}`);
  }
  const now = Date.now();
  const agent = typeof routine.agent === 'string' ? routine.agent.trim() : '';
  return {
    id: jobId,
    label: routine.label?.trim() || defaultLabel,
    enabled: routine.enabled !== false,
    schedule: built,
    // #1250 b52: the routine's Agent; absent = the default. An unknown name fails each run visibly.
    action: { kind: 'agent', prompt: routine.prompt.trim(), ...(agent ? { agent } : {}) },
    notify: resolveProfileJobNotify(routine.notify, profileDefaults),
    createdAt: now,
    updatedAt: now,
    state: {},
    source: 'profile',
  };
}

export function buildHeartbeatJobFromRoutine(
  routine: AssistantProfileRoutineHeartbeat,
  profileDefaults?: JobNotify,
): ScheduleJob {
  const now = Date.now();
  return {
    id: PROFILE_HEARTBEAT_JOB_ID,
    label: 'Profile heartbeat',
    enabled: routine.enabled !== false,
    schedule: {
      kind: 'every',
      everyMs: routine.everyMs ?? 30 * 60 * 1000,
    },
    action: {
      kind: 'heartbeat',
      prompt: routine.prompt?.trim() || DEFAULT_HEARTBEAT_PROMPT,
    },
    notify: resolveProfileJobNotify(routine.notify, profileDefaults),
    createdAt: now,
    updatedAt: now,
    state: {},
    source: 'profile',
  };
}

/** 将 Profile routines.heartbeat 同步进 JobStore（M1.5 + M5） */
export async function syncProfileHeartbeatToStore(
  store: ScheduleJobStore,
  profile: AssistantProfile | null,
): Promise<boolean> {
  if (!profile) return false;
  const routine = profile.routines?.heartbeat;
  if (!routine || routine.enabled === false) {
    // The profile switched the heartbeat off (or no longer declares it): align the persisted job.
    const existing = await store.getJob(PROFILE_HEARTBEAT_JOB_ID);
    if (existing?.source === 'profile' && existing.enabled) {
      await upsertProfileJob(store, { ...existing, enabled: false });
    }
    return false;
  }

  const job = buildHeartbeatJobFromRoutine(routine, profile.defaults?.notify);
  // #1250 b113: an interval past 365 days (or not a number) is not saved (`validateAssistantProfile`
  // reports it). A heartbeat synced from an earlier, valid profile is switched off like `enabled: false`,
  // with the reason, so it does not keep running at the old interval.
  const invalid = job.schedule.kind === 'every' ? scheduleEveryMsError(job.schedule.everyMs) : undefined;
  if (invalid) {
    const notice = '配置超限，已停用 heartbeat';
    logger.warn(formatCompact({ op: 'profile_heartbeat_invalid', job: PROFILE_HEARTBEAT_JOB_ID, notice, error: invalid }));
    const existing = await store.getJob(PROFILE_HEARTBEAT_JOB_ID);
    if (existing?.source === 'profile' && existing.enabled) {
      await store.upsertJob({
        ...existing,
        enabled: false,
        updatedAt: Date.now(),
        state: { ...existing.state, nextRunAtMs: undefined, lastStatus: 'error', lastError: `Profile heartbeat ${notice}：${invalid}` },
      });
    }
    return false;
  }
  await upsertProfileJob(store, job);
  return true;
}

const PROFILE_CRON_LABELS: Record<string, string> = {
  morningBrief: '早报',
  bedtimeCheck: '睡前巡检',
  weatherReport: '天气早报',
};

/**
 * 将 Profile routines 中的 cron 调度 Job 同步进 JobStore（含 weatherReport 等扩展 routine）。
 * `options.agents`: the configured Agents (`zhin` and `ai.agents`); a routine naming another one is
 * still synced (its runs fail visibly until fixed) and logged as a warning (#1250 b55).
 */
export async function syncProfileRoutinesToStore(
  store: ScheduleJobStore,
  profile: AssistantProfile | null,
  options: Readonly<{ agents?: readonly string[] }> = {},
): Promise<number> {
  if (!profile?.routines) return 0;
  const profileDefaults = profile.defaults?.notify;
  let synced = 0;
  for (const [key, routine] of Object.entries(profile.routines)) {
    if (!isCronRoutine(key, routine)) continue;
    if (routine.enabled === false || !routine.cron?.trim() || !routine.prompt?.trim()) continue;
    const jobId = profileCronJobId(key);
    const defaultLabel = PROFILE_CRON_LABELS[key] ?? key;
    const agent = typeof routine.agent === 'string' ? routine.agent.trim() : '';
    if (agent && options.agents && !options.agents.includes(agent)) {
      logger.warn(formatCompact({
        op: 'profile_routine_agent_missing', routine: key, job: jobId, agent, available: options.agents.join(','),
      }));
    }
    let job: ScheduleJob;
    try {
      job = buildScheduleJobFromRoutine(jobId, defaultLabel, routine, profileDefaults);
    } catch (error) {
      // #1250 b99: one invalid routine (e.g. an unknown time zone) is skipped with a warning; the others
      // sync. A job synced from an earlier, valid version is disabled with the reason, so it does not keep
      // running the old settings unnoticed.
      const reason = error instanceof Error ? error.message : String(error);
      logger.warn(formatCompact({ op: 'profile_routine_invalid', routine: key, job: jobId, error: reason }));
      const stale = await store.getJob(jobId);
      if (stale) {
        await store.upsertJob({
          ...stale,
          enabled: false,
          updatedAt: Date.now(),
          state: { ...stale.state, nextRunAtMs: undefined, lastStatus: 'error', lastError: `Profile routine 配置无效：${reason}` },
        });
      }
      continue;
    }
    await upsertProfileJob(store, job);
    synced++;
  }
  return synced;
}

/** 移除 profile 中已删除的 cron routine 对应 Job（避免持久化存储 agent_schedule_jobs 残留旧条目） */
export async function pruneStaleProfileCronJobs(
  store: ScheduleJobStore,
  profile: AssistantProfile | null,
): Promise<number> {
  const activeCronIds = new Set<string>();
  if (profile?.routines) {
    for (const [key, routine] of Object.entries(profile.routines)) {
      if (!isCronRoutine(key, routine)) continue;
      if (routine.enabled === false || !routine.cron?.trim() || !routine.prompt?.trim()) continue;
      activeCronIds.add(profileCronJobId(key));
    }
  }
  const jobs = await store.listJobs();
  let removed = 0;
  for (const job of jobs) {
    if (job.source !== 'profile') continue;
    if (job.id === PROFILE_HEARTBEAT_JOB_ID) continue;
    if (job.schedule.kind === 'every' && job.action.kind === 'heartbeat') continue;
    if (activeCronIds.has(job.id)) continue;
    if (await store.removeJob(job.id)) removed++;
  }
  return removed;
}

/** 合并 Profile + assistant.home 的设备别名 */
export function mergeProfileDeviceAliases(
  profile: AssistantProfile | null,
  aliases: Record<string, string> = {},
): Record<string, string> {
  if (!profile?.devices) return { ...aliases };
  return { ...aliases, ...profile.devices };
}

export function validateAssistantProfile(profile: AssistantProfile): string[] {
  const errors: string[] = [];
  const ver = profile.version ?? ASSISTANT_PROFILE_VERSION;
  if (ver !== ASSISTANT_PROFILE_VERSION) {
    errors.push(`unsupported profile version: ${ver}`);
  }
  if (profile.routines?.heartbeat?.everyMs != null && profile.routines.heartbeat.everyMs <= 0) {
    errors.push('routines.heartbeat.everyMs must be positive');
  } else if (profile.routines?.heartbeat?.everyMs != null) {
    // #1250 b113: the same 365-day bound as every other `every` job; such a heartbeat is not synced
    // (a stored one is switched off). The error names the actual cause (too long, or not a number).
    const everyMsError = scheduleEveryMsError(profile.routines.heartbeat.everyMs);
    if (everyMsError) errors.push(everyMsError);
  }
  for (const key of Object.keys(profile.routines ?? {})) {
    if (key === 'heartbeat') continue;
    const routine = profile.routines?.[key as keyof typeof profile.routines];
    if (!isCronRoutine(key, routine)) continue;
    if (!routine.cron?.trim()) continue;
    if (!routine.prompt?.trim()) {
      errors.push(`routines.${key}.prompt is required when cron is set`);
    }
    if (routine.agent !== undefined && typeof routine.agent !== 'string') {
      errors.push(`routines.${key}.agent must be an Agent name`);
    }
  }
  return errors;
}
