import type {
  ConsoleRpcExtendedCtx,
  ConsoleScheduleEngine,
} from '@zhin.js/http';
import type { AgentConsolePort } from './agent-console.js';
import type { ConsoleRpcComposition } from './rpc-composition.js';
import { describeScheduleTarget, scheduleEndpointLookup } from './schedule-target.js';

export function createExtendedConsoleRpcContext(
  composition: ConsoleRpcComposition,
  agent: AgentConsolePort | null,
  principal: Readonly<{ principalId: string }> | undefined,
): Omit<ConsoleRpcExtendedCtx, 'fullScope'> {
  const { projectRoot, scheduleHost, im, databaseHost } = composition;
  const withEndpointManagement: ConsoleRpcExtendedCtx['withEndpointManagement'] = im
    ? (adapter, endpointKey, run) => im.endpoints.withManagement(adapter, endpointKey, run)
    : undefined;
  const withEndpointLogin: ConsoleRpcExtendedCtx['withEndpointLogin'] = im
    ? (adapter, endpointKey, run) => im.endpoints.withLogin(adapter, endpointKey, run)
    : undefined;
  return Object.freeze({
    projectRoot,
    scheduleHost,
    withEndpointManagement,
    withEndpointLogin,
    databaseHost: databaseHost ? { models: databaseHost.models } : undefined,
    resolveScheduleEngine: () => resolveScheduleEngine(agent),
    describeScheduleTarget: (notify: unknown) => describeScheduleTarget(notify, scheduleEndpointLookup(im?.endpoints) ?? null),
    loginAssist: im?.loginAssist,
    authenticatedPrincipal: principal,
  });
}

const CRON_SCHEDULE_KINDS: ReadonlySet<string> = new Set([
  'solar',
  'lunar',
  'workday',
  'freeDay',
  'holiday',
]);

const CALENDAR_DAY_KINDS: ReadonlySet<string> = new Set([
  'workday',
  'freeDay',
  'holiday',
]);

function normalizeCalendarCron(kind: string, cron: string): string {
  const trimmed = cron.trim();
  if (!CALENDAR_DAY_KINDS.has(kind)) return trimmed;
  const parts = trimmed.split(/\s+/u);
  if (parts.length === 5) return `0 ${parts[0]} ${parts[1]} * * *`;
  if (parts.length === 6) return `${parts[0]} ${parts[1]} ${parts[2]} * * *`;
  return trimmed;
}

/**
 * Console job updates run one at a time per job: each reads the job, merges its patch into the
 * schedule and writes it back, so two concurrent edits of different fields must not both start
 * from the same old job (the later write would drop the earlier one's field). Keyed by the job
 * store, since the engine adapter below is built per request.
 */
const jobUpdateQueues = new WeakMap<object, Map<string, Promise<unknown>>>();

function serializedJobUpdate<T>(store: object, id: string, run: () => Promise<T>): Promise<T> {
  let queues = jobUpdateQueues.get(store);
  if (!queues) jobUpdateQueues.set(store, queues = new Map());
  const previous = queues.get(id) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(run);
  const settled = next.catch(() => undefined);
  queues.set(id, settled);
  void settled.then(() => { if (queues!.get(id) === settled) queues!.delete(id); });
  return next;
}

function resolveScheduleEngine(agent: AgentConsolePort | null): ConsoleScheduleEngine | null {
  const jobs = agent?.assistant?.jobs;
  if (!jobs) return null;
  return {
    listJobs: async () => [...await jobs.list()],
    addJob: job => jobs.add(job),
    removeJob: id => jobs.remove(id),
    pauseJob: id => jobs.pause(id),
    resumeJob: id => jobs.resume(id),
    ...(jobs.agents ? { listAgents: () => jobs.agents!() } : {}),
    ...(jobs.setAgent ? { setJobAgent: (id: string, agent: string | undefined) => jobs.setAgent!(id, agent) } : {}),
    ...(jobs.update ? {
      updateJob: (id, patch) => serializedJobUpdate(jobs, id, async () => {
        const existing = (await jobs.list()).find(job => job.id === id);
        if (!existing) return null;
        if (existing.source === 'profile') {
          throw Object.assign(new Error(
            `任务 ${id} 来自 Assistant Profile（routines），每次启动都会按 Profile 重新声明，在这里修改会被还原。`
              + '请在 Profile 文件（assistant.profile.file，默认 assistant.profile.yml）中修改该 routine',
          ), { code: 'schedule_update_profile' as const });
        }
        const update: {
          schedule?: Record<string, unknown>;
          label?: string | null;
          actionKind?: 'agent' | 'template' | 'tool' | 'webhook';
          prompt?: string;
          agent?: string | null;
          tools?: readonly string[];
          template?: string;
          tool?: string;
          toolArgs?: Record<string, unknown>;
          webhook?: { url: string; method?: 'GET' | 'POST' | 'PUT'; headers?: Record<string, string>; body?: string };
          notify?: unknown;
        } = {};
        if (patch.cronExpression !== undefined || patch.scheduleKind !== undefined) {
          const prevSchedule = existing.schedule as Record<string, unknown> | undefined;
          const prevKind = typeof prevSchedule?.kind === 'string' ? prevSchedule.kind : undefined;
          if (!prevKind || !CRON_SCHEDULE_KINDS.has(prevKind)) {
            throw Object.assign(
              new Error(`任务 ${id} 当前计划类型（${prevKind ?? '未知'}）不是 cron 计划，不能修改计划表达式或日历类型`),
              { code: 'schedule_invalid' as const },
            );
          }
          const nextKind = patch.scheduleKind ?? prevKind;
          if (!CRON_SCHEDULE_KINDS.has(nextKind)) {
            throw Object.assign(
              new Error(`任务 ${id} 的目标计划类型（${nextKind}）无效`),
              { code: 'schedule_invalid' as const },
            );
          }
          const rawCron = patch.cronExpression ?? (typeof prevSchedule?.cron === 'string' ? prevSchedule.cron : '');
          const nextCron = normalizeCalendarCron(nextKind, rawCron);
          if (!nextCron) {
            throw Object.assign(
              new Error(`任务 ${id} 缺少有效的 cron 表达式`),
              { code: 'schedule_invalid' as const },
            );
          }
          update.schedule = {
            ...prevSchedule,
            kind: nextKind,
            cron: nextCron,
          };
        }
        if (patch.label !== undefined) update.label = patch.label.trim() ? patch.label.trim() : null;
        if (patch.actionKind !== undefined) update.actionKind = patch.actionKind;
        if (patch.prompt !== undefined) update.prompt = patch.prompt;
        if (patch.agent !== undefined) update.agent = patch.agent;
        if (patch.tools !== undefined) update.tools = patch.tools;
        if (patch.template !== undefined) update.template = patch.template;
        if (patch.tool !== undefined) update.tool = patch.tool;
        if (patch.toolArgs !== undefined) update.toolArgs = patch.toolArgs;
        if (patch.webhook !== undefined) update.webhook = patch.webhook;
        if (patch.notify !== undefined) update.notify = patch.notify;
        return jobs.update!(id, update);
      }),
    } : {}),
    ...(jobs.runNow ? { runJob: (id: string) => jobs.runNow!(id) } : {}),
    ...(jobs.dryRun ? { dryRunJob: (id: string) => jobs.dryRun!(id) } : {}),
  };
}
