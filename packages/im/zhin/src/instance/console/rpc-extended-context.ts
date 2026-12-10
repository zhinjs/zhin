import type {
  ConsoleRpcExtendedCtx,
  ConsoleScheduleEngine,
} from '@zhin.js/host-http';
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
      updateJob: async (id, patch) => {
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
        if (patch.cronExpression !== undefined) {
          const existing = (await jobs.list()).find(job => job.id === id);
          const prevSchedule = existing?.schedule as Record<string, unknown> | undefined;
          const kind = typeof prevSchedule?.kind === 'string'
            && ['solar', 'lunar', 'workday', 'freeDay', 'holiday'].includes(prevSchedule.kind)
            ? prevSchedule.kind
            : 'solar';
          update.schedule = {
            ...(prevSchedule && prevSchedule.kind === kind ? prevSchedule : { kind }),
            cron: patch.cronExpression,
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
      },
    } : {}),
    ...(jobs.runNow ? { runJob: (id: string) => jobs.runNow!(id) } : {}),
  };
}
