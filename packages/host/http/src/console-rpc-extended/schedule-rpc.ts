import { formatPluginScheduleId, parseLegacyPluginResourceName } from '@zhin.js/kernel';
import { parseCron } from '@zhin.js/schedule';
import type {
  ConsoleRpcExtendedCtx,
  ConsoleScheduleEngine,
  ConsoleScheduleKind,
  ExtendedRpcResult,
  ScheduleJobRow,
} from './contracts.js';
import { rpcFailure } from '../database-busy.js';
import { errorMessage, strField } from './rpc-values.js';

const CRON_NOT_WIRED =
  '持久化调度未接线：当前 Plugin Runtime ScheduleHost 仅支持插件注册的内存任务（list），' +
  '不支持 add/remove/pause/resume（需要 @zhin.js/agent 持久化调度引擎）';

/** `titleI18n[locale]` → `titleI18n[language]` → `title`. */
function localizedTitle(job: ScheduleJobRow, locale: string | undefined): string | undefined {
  const map = job.titleI18n && typeof job.titleI18n === 'object' ? job.titleI18n : undefined;
  if (locale && map) {
    const exact = map[locale];
    if (typeof exact === 'string' && exact.trim()) return exact.trim();
    const language = locale.split('-')[0]!;
    const byLanguage = map[language];
    if (typeof byLanguage === 'string' && byLanguage.trim()) return byLanguage.trim();
  }
  return typeof job.title === 'string' && job.title.trim() ? job.title.trim() : undefined;
}

function lastRunFields(job: ScheduleJobRow): Record<string, unknown> {
  const run = job.lastRun;
  if (!run || typeof run !== 'object' || typeof run.startedAt !== 'number') return {};
  return {
    lastExecutedAt: run.startedAt,
    ...(typeof run.finishedAt === 'number' ? { lastFinishedAt: run.finishedAt, lastDurationMs: Math.max(0, run.finishedAt - run.startedAt) } : {}),
    lastStatus: run.status === 'failed' ? 'failed' : 'succeeded',
    ...(run.status === 'failed' && typeof run.error === 'string' ? { lastError: run.error } : {}),
  };
}

function cleanScheduleId(id: string): string {
  const parsed = parseLegacyPluginResourceName(id);
  return parsed ? formatPluginScheduleId(parsed.owner, parsed.logicalName) : id;
}

function cleanSchedulePlugin(plugin: string | undefined): string | undefined {
  if (!plugin) return undefined;
  const stripped = plugin.replace(/^(?:root|app)\//, '');
  return stripped || plugin;
}

export function listSchedule(ctx: ConsoleScheduleListCtx, d: Record<string, unknown> = {}): Promise<ExtendedRpcResult> | ExtendedRpcResult {
  const locale = typeof d.locale === 'string' && d.locale.trim() ? d.locale.trim() : undefined;
  const host = ctx.scheduleHost as { list?: () => unknown } | undefined;
  if (!host || typeof host.list !== 'function') {
    return { error: '调度服务未配置（scheduleHost 未挂载）' };
  }
  try {
    const raw = host.list();
    const memory: ScheduleJobRow[] = (Array.isArray(raw) ? raw : [])
      .filter((job): job is ScheduleJobRow =>
        !!job && typeof job === 'object'
        && typeof (job as ScheduleJobRow).id === 'string'
        && typeof (job as ScheduleJobRow).cron === 'string')
      .map((job) => {
        const title = localizedTitle(job, locale);
        const id = cleanScheduleId(job.id);
        const plugin = cleanSchedulePlugin((job as { plugin?: string }).plugin);
        return {
        id,
        cron: job.cron,
        ...(typeof job.description === 'string' ? { description: job.description } : {}),
        // #1250: plugin polling is not a user reminder; title is localized, displayName never falls back to a bare id when a title exists.
        kind: job.kind === 'user-task' ? 'user-task' : 'plugin-internal',
        ...(title ? { title } : {}),
        ...(job.titleI18n && typeof job.titleI18n === 'object' ? { titleI18n: job.titleI18n } : {}),
        displayName: title ?? (typeof job.description === 'string' && job.description ? job.description : id),
        ...lastRunFields(job),
        // console cron 页渲染字段（由 schedule host 提供时透传）
        expression: (job as { expression?: string }).expression ?? job.cron,
        running: (job as { running?: boolean }).running ?? true,
        ...(plugin ? { plugin } : {}),
        ...((job as { nextExecution?: number }).nextExecution
          ? { nextExecution: (job as { nextExecution?: number }).nextExecution } : {}),
        };
      });
    // `agents` (#1250 b52): the Agents a persistent job may run on, for the task form's choice.
    const agents = ctx.resolveScheduleEngine?.()?.listAgents?.();
    return listPersistentJobs(ctx, agents).then((persistent) => ({ data: { memory, persistent,
      ...(agents ? { agents: [...agents] } : {}),
      capabilities: { persistent: !!ctx.resolveScheduleEngine?.() && ctx.fullScope } } })).catch((error) => rpcFailure(error));
  } catch (error) {
    return rpcFailure(error);
  }
}

type ConsoleScheduleListCtx = ConsoleRpcExtendedCtx;

/** 持久化任务（Agent Host ScheduleJobEngine）→ 前端 PersistentCron 形状。 */
async function listPersistentJobs(
  ctx: ConsoleRpcExtendedCtx,
  agents?: readonly string[],
): Promise<Record<string, unknown>[]> {
  const engine = ctx.resolveScheduleEngine?.();
  if (!engine) return [];
  try {
    const jobs = await engine.listJobs();
    return jobs.map((job) => {
      const action = (job.action ?? {}) as Record<string, unknown>;
      const actionKind = typeof action.kind === 'string' ? action.kind : 'agent';
      const tools = extractJobTools(job);
      return {
        id: job.id,
        label: job.label ?? job.id,
        scheduleKind: typeof (job.schedule as { kind?: string } | undefined)?.kind === 'string'
          ? (job.schedule as { kind: string }).kind
          : 'solar',
        cronExpression: (job.schedule as { cron?: string } | undefined)?.cron ?? '',
        actionKind,
        prompt: typeof action.prompt === 'string' ? action.prompt : '',
        // #1250 b52: the Agent the job runs on; absent = the default Agent.
        ...(action.agent ? { agent: action.agent as string } : {}),
        ...(tools ? { tools } : {}),
        ...(actionKind === 'template' ? { template: typeof action.template === 'string' ? action.template : '' } : {}),
        ...(actionKind === 'tool' ? {
          tool: typeof action.tool === 'string' ? action.tool : '',
          ...(action.args && typeof action.args === 'object' && !Array.isArray(action.args) ? { toolArgs: action.args } : {}),
        } : {}),
        ...(actionKind === 'webhook' ? {
          webhook: {
            url: typeof action.url === 'string' ? action.url : '',
            ...(typeof action.method === 'string' ? { method: action.method } : {}),
            ...(action.headers && typeof action.headers === 'object' && !Array.isArray(action.headers)
              ? { headers: redactWebhookHeaders(action.headers as Record<string, unknown>) }
              : {}),
            ...(typeof action.body === 'string' ? { body: action.body } : {}),
          },
        } : {}),
        // The job names an Agent that is no longer configured: its runs fail until it is changed.
        ...(agentMissing(job, agents) ? { agentMissing: true } : {}),
        enabled: job.enabled !== false,
        source: job.source ?? 'manual',
        // Persistent jobs are created by a person or on their behalf by the Agent.
        kind: 'user-task',
        createdAt: (job as { createdAt?: number }).createdAt,
        nextExecution: (job.state as { nextRunAtMs?: number } | undefined)?.nextRunAtMs,
        ...((job.notify as { target?: unknown } | undefined)?.target
          ? { context: { target: (job.notify as { target?: unknown }).target } } : {}),
        // #1250: the resolved delivery target; `resolved: false` = results cannot be delivered.
        ...(ctx.describeScheduleTarget ? { target: ctx.describeScheduleTarget(job.notify) } : {}),
        lastExecutedAt: (job.state as { lastExecutedAt?: number } | undefined)?.lastExecutedAt,
        lastStatus: (job.state as { lastStatus?: string } | undefined)?.lastStatus,
      };
    });
  } catch (error) {
    throw new Error(`读取持久化任务失败: ${errorMessage(error)}`, { cause: error });
  }
}

function extractJobTools(job: Record<string, unknown>): string[] | undefined {
  const raw = (job.action as { tools?: unknown } | undefined)?.tools
    ?? (job.executionPlan as { tools?: unknown } | undefined)?.tools;
  if (!Array.isArray(raw)) return undefined;
  return raw
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map(item => item.trim());
}

const SENSITIVE_WEBHOOK_HEADER_NAMES = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'api-key',
  'x-auth-token',
]);

function isSensitiveWebhookHeader(name: string): boolean {
  const normalized = name.trim().toLowerCase();
  return SENSITIVE_WEBHOOK_HEADER_NAMES.has(normalized)
    || /(?:token|secret|key|password)/u.test(normalized);
}

/** Stands in for a sensitive webhook header value in `schedule:list`. */
const REDACTED_WEBHOOK_HEADER_VALUE = '***';

function redactWebhookHeaders(headers: Record<string, unknown>): Record<string, unknown> {
  const redacted: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(headers)) {
    redacted[name] = isSensitiveWebhookHeader(name) ? REDACTED_WEBHOOK_HEADER_VALUE : value;
  }
  return redacted;
}

/**
 * `schedule:list` shows sensitive webhook headers as `***`, and an edit form sends them
 * back unchanged. A sensitive header whose value is still `***` therefore keeps the value
 * the job already stores (matched by name, case-insensitively) instead of overwriting the
 * secret with the placeholder. A placeholder with no stored value to keep is an error, and
 * so is one on a webhook whose URL moved to another origin: a writer who only ever saw `***`
 * must not be able to send the stored secret to a host of their choosing.
 */
function restoreRedactedWebhookHeaders(
  webhook: ConsoleWebhookInput,
  existingAction: Record<string, unknown> | undefined,
): { webhook: ConsoleWebhookInput } | { error: string } {
  if (!webhook.headers) return { webhook };
  const rawExisting = existingAction?.kind === 'webhook' ? existingAction.headers : undefined;
  const existing = rawExisting && typeof rawExisting === 'object' && !Array.isArray(rawExisting)
    ? rawExisting as Record<string, unknown>
    : {};
  const sameOrigin = typeof existingAction?.url === 'string'
    && webhookOrigin(existingAction.url) !== undefined
    && webhookOrigin(existingAction.url) === webhookOrigin(webhook.url);
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(webhook.headers)) {
    if (value !== REDACTED_WEBHOOK_HEADER_VALUE || !isSensitiveWebhookHeader(name)) {
      headers[name] = value;
      continue;
    }
    if (Object.keys(existing).length > 0 && !sameOrigin) {
      return { error: `webhook.url 换到了别的站点，webhook.headers["${name}"] 的原值不会带过去，请重新填写真实值` };
    }
    const stored = typeof existing[name] === 'string'
      ? existing[name]
      : Object.entries(existing).find(([key, v]) =>
        key.trim().toLowerCase() === name.trim().toLowerCase() && typeof v === 'string')?.[1];
    if (typeof stored !== 'string') {
      return { error: `webhook.headers["${name}"] 是隐藏占位符 ${REDACTED_WEBHOOK_HEADER_VALUE}，但任务里没有可保留的原值，请填写真实值` };
    }
    headers[name] = stored;
  }
  return { webhook: { ...webhook, headers } };
}

function webhookOrigin(url: string): string | undefined {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

/** `schedule:add` has no stored value to keep: a sensitive header must not be saved as `***`. */
function rejectRedactedWebhookHeaders(webhook: ConsoleWebhookInput): { error: string } | undefined {
  for (const [name, value] of Object.entries(webhook.headers ?? {})) {
    if (value === REDACTED_WEBHOOK_HEADER_VALUE && isSensitiveWebhookHeader(name)) {
      return { error: `webhook.headers["${name}"] 是隐藏占位符 ${REDACTED_WEBHOOK_HEADER_VALUE}，请填写真实值` };
    }
  }
  return undefined;
}

function parseToolsField(value: unknown): { tools?: string[] } | { error: string } {
  if (value === undefined || value === null) return {};
  if (!Array.isArray(value)) return { error: 'tools 必须是字符串数组' };
  const tools: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') return { error: 'tools 的每一项必须是字符串' };
    const trimmed = item.trim();
    if (trimmed && !tools.includes(trimmed)) tools.push(trimmed);
  }
  return { tools };
}

/**
 * Whether a job's `action.agent` is absent from the configured Agents (#1250 b52): deleted from
 * `ai.agents` after the job was created. Unknown when the engine does not list its Agents.
 */
function agentMissing(job: Record<string, unknown>, agents: readonly string[] | undefined): boolean {
  const agent = (job.action as { agent?: unknown } | undefined)?.agent;
  return typeof agent === 'string' && !!agent && !!agents && !agents.includes(agent);
}

export type NormalizedImSceneKind = 'private' | 'group' | 'channel';

export interface NormalizedImSceneParentRef {
  kind: 'group' | 'guild';
  sceneId: string;
}

export interface NormalizedImSceneRef {
  platform: string;
  endpointKey: string;
  sceneId: string;
  kind: NormalizedImSceneKind;
  senderId?: string;
  parent?: NormalizedImSceneParentRef;
}

export interface NormalizedImDeliveryTarget {
  channel: 'im';
  scene: NormalizedImSceneRef;
  threadId?: string;
  quoteId?: string;
}

const VALID_IM_SCENE_KINDS: ReadonlySet<string> = new Set<NormalizedImSceneKind>([
  'private',
  'group',
  'channel',
]);

function isValidImSceneKind(value: string): value is NormalizedImSceneKind {
  return VALID_IM_SCENE_KINDS.has(value);
}

function nonEmptyText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function nonEmptyId(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

function pickPresentField(...values: unknown[]): unknown {
  for (const value of values) {
    if (value === undefined || value === null) continue;
    if (typeof value === 'string' && !value.trim()) continue;
    return value;
  }
  return undefined;
}

function normalizeImSceneParent(
  value: unknown,
): { parent?: NormalizedImSceneParentRef } | { error: string } {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) {
    return { error: '投递目标的 scene.parent 必须是对象' };
  }
  const rec = value as Record<string, unknown>;
  const rawKindValue = pickPresentField(rec.kind, rec.type);
  const rawKind = typeof rawKindValue === 'string' ? rawKindValue.trim() : undefined;
  if (rawKindValue !== undefined && !rawKind) {
    return {
      error: `投递目标的 scene.parent.kind 无效：${String(rawKindValue)}（必须为 group、guild 或 channel）`,
    };
  }
  if (!rawKind) {
    return { error: '投递目标的 scene.parent 缺少必要字段：kind' };
  }
  const kind = rawKind === 'channel'
    ? 'guild'
    : (rawKind === 'group' || rawKind === 'guild' ? rawKind : undefined);
  if (!kind) {
    return {
      error: `投递目标的 scene.parent.kind 无效：${rawKind}（必须为 group、guild 或 channel）`,
    };
  }
  const rawParentSceneId = pickPresentField(rec.sceneId, rec.id);
  const sceneId = nonEmptyId(rawParentSceneId);
  if (!sceneId) {
    return {
      error: rawParentSceneId !== undefined
        ? `投递目标的 scene.parent.sceneId 无效：${String(rawParentSceneId)}`
        : '投递目标的 scene.parent 缺少必要字段：sceneId',
    };
  }
  return { parent: { kind, sceneId } };
}

function extractPlatform(
  sceneObj: Record<string, unknown> | undefined,
  obj: Record<string, unknown>,
): string | undefined {
  return nonEmptyText(sceneObj?.platform) ?? nonEmptyText(obj.platform);
}

function extractEndpointKey(
  sceneObj: Record<string, unknown> | undefined,
  obj: Record<string, unknown>,
): string | undefined {
  return nonEmptyId(sceneObj?.endpointKey)
    ?? nonEmptyId(sceneObj?.endpointId)
    ?? nonEmptyId(sceneObj?.botId)
    ?? nonEmptyId(sceneObj?.selfId)
    ?? nonEmptyId(sceneObj?.accountId)
    ?? nonEmptyId(obj.endpointKey)
    ?? nonEmptyId(obj.endpointId)
    ?? nonEmptyId(obj.botId)
    ?? nonEmptyId(obj.selfId)
    ?? nonEmptyId(obj.accountId);
}

function collectMissingSceneFields(fields: {
  platform?: string;
  endpointKey?: string;
  sceneId?: string;
  kind?: string;
}): string[] {
  const missing: string[] = [];
  if (!fields.platform) missing.push('scene.platform');
  if (!fields.endpointKey) missing.push('scene.endpointKey');
  if (!fields.sceneId) missing.push('scene.sceneId');
  if (!fields.kind) missing.push('scene.kind');
  return missing;
}

/**
 * Normalizes canonical `IMDeliveryTarget`, Console form targets (`sceneType`/`botId`/`endpointId`),
 * flat top-level objects, and `<platform>:<endpointKey>:<kind>:<sceneId>` strings into canonical
 * `IMDeliveryTarget`.
 */
export function normalizeImDeliveryTarget(
  raw: unknown,
): { target: NormalizedImDeliveryTarget } | { error: string } {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) {
      return { error: '投递目标（IMDeliveryTarget）不能为空' };
    }
    const parts = trimmed.split(':').map(part => part.trim());
    if (parts.length < 4) {
      return {
        error: '投递目标格式应为 <platform>:<endpointKey>:<kind>:<sceneId>（需要 scene.platform、scene.endpointKey、scene.sceneId、scene.kind）',
      };
    }
    const [platform, endpointKey, kind, ...rest] = parts;
    const sceneId = rest.join(':').trim();
    if (!platform || !endpointKey || !sceneId || !kind) {
      const missing = collectMissingSceneFields({ platform, endpointKey, sceneId, kind });
      return { error: `投递目标（IMDeliveryTarget）缺少必要字段：${missing.join('、')}` };
    }
    if (!isValidImSceneKind(kind)) {
      return {
        error: `投递目标的 scene.kind 无效：${kind}（必须为 private、group 或 channel）`,
      };
    }
    return {
      target: {
        channel: 'im',
        scene: { platform, endpointKey, sceneId, kind },
      },
    };
  }

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      error: '投递目标（IMDeliveryTarget）必须是对象（需要 scene.platform、scene.endpointKey、scene.sceneId、scene.kind）或 <platform>:<endpointKey>:<kind>:<sceneId> 字符串',
    };
  }

  const obj = raw as Record<string, unknown>;
  if ('channel' in obj && obj.channel !== undefined && obj.channel !== null && obj.channel !== '') {
    const channel = nonEmptyText(obj.channel);
    if (channel !== 'im') {
      return { error: `IM 投递目标的 channel 必须为 "im"，收到: ${String(obj.channel)}` };
    }
  }

  if ('scene' in obj && obj.scene !== undefined && obj.scene !== null
    && (typeof obj.scene !== 'object' || Array.isArray(obj.scene))) {
    return { error: '投递目标的 scene 必须是对象' };
  }
  const sceneObj = obj.scene && typeof obj.scene === 'object' && !Array.isArray(obj.scene)
    ? obj.scene as Record<string, unknown>
    : undefined;

  const platform = extractPlatform(sceneObj, obj);
  const endpointKey = extractEndpointKey(sceneObj, obj);
  const sceneId = nonEmptyId(sceneObj?.sceneId) ?? nonEmptyId(obj.sceneId);
  const rawKind = pickPresentField(sceneObj?.kind, sceneObj?.sceneType, obj.kind, obj.sceneType);
  const trimmedKind = typeof rawKind === 'string' ? rawKind.trim() : undefined;

  if (rawKind !== undefined && (!trimmedKind || !isValidImSceneKind(trimmedKind))) {
    return {
      error: `投递目标的 scene.kind 无效：${String(rawKind)}（必须为 private、group 或 channel）`,
    };
  }

  const kind = trimmedKind && isValidImSceneKind(trimmedKind) ? trimmedKind : undefined;

  if (!platform || !endpointKey || !sceneId || !kind) {
    const missing = collectMissingSceneFields({ platform, endpointKey, sceneId, kind });
    return { error: `投递目标（IMDeliveryTarget）缺少必要字段：${missing.join('、')}` };
  }

  const senderId = nonEmptyId(sceneObj?.senderId) ?? nonEmptyId(obj.senderId);
  const topParentRes = normalizeImSceneParent(obj.parent);
  if ('error' in topParentRes) return topParentRes;
  const sceneParentRes = normalizeImSceneParent(sceneObj?.parent);
  if ('error' in sceneParentRes) return sceneParentRes;
  const parent = sceneParentRes.parent ?? topParentRes.parent;
  const threadId = nonEmptyId(obj.threadId) ?? nonEmptyId(sceneObj?.threadId);
  const quoteId = nonEmptyId(obj.quoteId) ?? nonEmptyId(sceneObj?.quoteId);

  return {
    target: {
      channel: 'im',
      scene: {
        platform,
        endpointKey,
        sceneId,
        kind,
        ...(senderId ? { senderId } : {}),
        ...(parent ? { parent } : {}),
      },
      ...(threadId ? { threadId } : {}),
      ...(quoteId ? { quoteId } : {}),
    },
  };
}

/** The account (`adapter` / `endpoint`) a schedule delivery target sends from, if it names one. */
function deliveryAccount(target: unknown): { adapter: string; endpoint: string } | undefined {
  if (typeof target === 'string') {
    // `<adapter>:<endpoint>:<kind>:<id>`
    const [rawAdapter, rawEndpoint] = target.split(':');
    const adapter = rawAdapter?.trim();
    const endpoint = rawEndpoint?.trim();
    return adapter && endpoint ? { adapter, endpoint } : undefined;
  }
  if (!target || typeof target !== 'object' || Array.isArray(target)) return undefined;
  const obj = target as Record<string, unknown>;
  const scene = obj.scene && typeof obj.scene === 'object' && !Array.isArray(obj.scene)
    ? obj.scene as Record<string, unknown>
    : undefined;
  const adapter = extractPlatform(scene, obj);
  const endpoint = extractEndpointKey(scene, obj);
  return adapter && endpoint ? { adapter, endpoint } : undefined;
}

/**
 * A delivery target sends to that account on every run: `endpoint.operate` there, like
 * `/message/send`, on top of `ops.schedule.write` (absent check = trusted in-process caller).
 * Refusal: `data.code = 'schedule_target_forbidden'`, `data.status = 403`.
 */
function deliveryForbidden(target: unknown, ctx: ConsoleRpcExtendedCtx): ExtendedRpcResult | undefined {
  if (!target || !ctx.canOperateEndpoint) return undefined;
  const account = deliveryAccount(target);
  if (account && ctx.canOperateEndpoint(account.adapter, account.endpoint)) return undefined;
  return {
    error: account
      ? `没有向该账号投递的权限：需要 ${account.adapter} / ${account.endpoint} 上的 endpoint.operate`
      : '投递目标需要指明账号（scene.platform 与 scene.endpointKey）',
    data: { code: 'schedule_target_forbidden', status: 403 },
  };
}

type ConsoleActionKind = 'agent' | 'template' | 'tool' | 'webhook';
type ConsoleWebhookInput = {
  url: string;
  method?: 'GET' | 'POST' | 'PUT';
  headers?: Record<string, string>;
  body?: string;
};

const VALID_ACTION_KINDS: ReadonlySet<string> = new Set(['agent', 'template', 'tool', 'webhook']);
const VALID_WEBHOOK_METHODS: ReadonlySet<string> = new Set(['GET', 'POST', 'PUT']);
const CRON_SCHEDULE_KINDS: ReadonlySet<string> = new Set(['solar', 'lunar', 'workday', 'freeDay', 'holiday']);
const CALENDAR_DAY_KINDS: ReadonlySet<string> = new Set(['workday', 'freeDay', 'holiday']);

function parseScheduleKindField(value: unknown): { kind: ConsoleScheduleKind } | { error: string } {
  if (value === undefined || value === null || value === '') return { kind: 'solar' };
  if (typeof value !== 'string') {
    return { error: 'scheduleKind 必须是 solar、lunar、workday、freeDay 或 holiday' };
  }
  const trimmed = value.trim();
  if (!trimmed) return { kind: 'solar' };
  const normalized = trimmed.toLowerCase() === 'freeday' ? 'freeDay' : trimmed;
  if (!CRON_SCHEDULE_KINDS.has(normalized)) {
    return { error: `scheduleKind 无效：${trimmed}（必须为 solar、lunar、workday、freeDay 或 holiday）` };
  }
  return { kind: normalized as ConsoleScheduleKind };
}

function normalizeCronForCalendarKind(kind: ConsoleScheduleKind, cron: string): string {
  const trimmed = cron.trim();
  if (!CALENDAR_DAY_KINDS.has(kind)) return trimmed;
  const parts = trimmed.split(/\s+/u);
  if (parts.length === 5) return `0 ${parts[0]} ${parts[1]} * * *`;
  if (parts.length === 6) return `${parts[0]} ${parts[1]} ${parts[2]} * * *`;
  return trimmed;
}

function parseActionKindField(value: unknown): { kind: ConsoleActionKind } | { error: string } {
  if (value === undefined || value === null || value === '') return { kind: 'agent' };
  if (typeof value !== 'string' || !VALID_ACTION_KINDS.has(value)) {
    return { error: 'actionKind 必须是 agent、template、tool 或 webhook' };
  }
  return { kind: value as ConsoleActionKind };
}

function parseToolArgsField(value: unknown): { args?: Record<string, unknown> } | { error: string } {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) {
    return { error: 'toolArgs 必须是对象' };
  }
  return { args: value as Record<string, unknown> };
}

function parseWebhookField(value: unknown): { webhook: ConsoleWebhookInput } | { error: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { error: 'webhook 必须是包含 url 的对象' };
  }
  const raw = value as Record<string, unknown>;
  const url = typeof raw.url === 'string' ? raw.url.trim() : '';
  if (!url) return { error: 'webhook.url is required' };
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { error: `webhook.url 无效: ${url}` };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { error: 'webhook.url 必须以 http:// 或 https:// 开头' };
  }
  let method: 'GET' | 'POST' | 'PUT' | undefined;
  if (raw.method !== undefined && raw.method !== null && raw.method !== '') {
    if (typeof raw.method !== 'string' || !VALID_WEBHOOK_METHODS.has(raw.method.toUpperCase())) {
      return { error: 'webhook.method 必须是 GET、POST 或 PUT' };
    }
    method = raw.method.toUpperCase() as 'GET' | 'POST' | 'PUT';
  }
  let headers: Record<string, string> | undefined;
  if (raw.headers !== undefined && raw.headers !== null) {
    if (typeof raw.headers !== 'object' || Array.isArray(raw.headers)) {
      return { error: 'webhook.headers 必须是键值对对象' };
    }
    headers = {};
    for (const [k, v] of Object.entries(raw.headers as Record<string, unknown>)) {
      if (typeof v !== 'string') return { error: `webhook.headers["${k}"] 必须是字符串` };
      headers[k] = v;
    }
  }
  let body: string | undefined;
  if (raw.body !== undefined && raw.body !== null) {
    if (typeof raw.body !== 'string') return { error: 'webhook.body 必须是字符串' };
    body = raw.body;
  }
  return {
    webhook: {
      url,
      ...(method ? { method } : {}),
      ...(headers ? { headers } : {}),
      ...(body !== undefined ? { body } : {}),
    },
  };
}

export async function addSchedule(
  d: Record<string, unknown>,
  ctx: ConsoleRpcExtendedCtx,
): Promise<ExtendedRpcResult> {
  const engine = ctx.resolveScheduleEngine?.();
  if (!engine) return { error: CRON_NOT_WIRED };
  const cronExpression = String(d.cronExpression ?? '').trim();
  if (!cronExpression) return { error: 'cronExpression is required' };
  const scheduleKindRes = parseScheduleKindField(d.scheduleKind);
  if ('error' in scheduleKindRes) return scheduleKindRes;
  const scheduleKind = scheduleKindRes.kind;
  const normalizedCron = normalizeCronForCalendarKind(scheduleKind, cronExpression);
  const kindRes = parseActionKindField(d.actionKind);
  if ('error' in kindRes) return kindRes;
  const actionKind = kindRes.kind;

  let action: Record<string, unknown>;
  let executionPlan: Record<string, unknown> | undefined;
  if (actionKind === 'agent') {
    const prompt = String(d.prompt ?? '').trim();
    if (!prompt) return { error: 'prompt is required' };
    const agent = scheduleAgentField(d.agent, engine);
    if ('error' in agent) return agent;
    const toolsRes = parseToolsField(d.tools);
    if ('error' in toolsRes) return toolsRes;
    const tools = toolsRes.tools && toolsRes.tools.length > 0 ? toolsRes.tools : undefined;
    action = {
      kind: 'agent',
      prompt,
      ...(agent.agent ? { agent: agent.agent } : {}),
      ...(tools ? { tools } : {}),
    };
    if (tools) executionPlan = { prompt, tools, confirmed: true };
  } else if (actionKind === 'template') {
    const template = String(d.template ?? '').trim();
    if (!template) return { error: 'template is required' };
    action = { kind: 'template', template };
  } else if (actionKind === 'tool') {
    const tool = String(d.tool ?? '').trim();
    if (!tool) return { error: 'tool is required' };
    const argsRes = parseToolArgsField(d.toolArgs ?? d.args);
    if ('error' in argsRes) return argsRes;
    action = { kind: 'tool', tool, ...(argsRes.args ? { args: argsRes.args } : {}) };
  } else {
    const webhookRes = parseWebhookField(d.webhook);
    if ('error' in webhookRes) return webhookRes;
    const placeholder = rejectRedactedWebhookHeaders(webhookRes.webhook);
    if (placeholder) return placeholder;
    action = { kind: 'webhook', ...webhookRes.webhook };
  }

  try {
    parseCron(normalizedCron);
  } catch (error) {
    return { error: `Cron 表达式无效: ${errorMessage(error)}` };
  }
  const label = typeof d.label === 'string' && d.label.trim() ? d.label.trim() : undefined;
  if ('context' in d && d.context !== undefined && d.context !== null
    && (typeof d.context !== 'object' || Array.isArray(d.context))) {
    return { error: 'context 必须是对象' };
  }
  const context = (d.context ?? {}) as Record<string, unknown>;
  const rawTarget = context.target ?? context.channel;
  let target: NormalizedImDeliveryTarget | undefined;
  if (rawTarget !== undefined && rawTarget !== null && rawTarget !== '') {
    const normalized = normalizeImDeliveryTarget(rawTarget);
    if ('error' in normalized) return normalized;
    target = normalized.target;
    const forbidden = deliveryForbidden(target, ctx);
    if (forbidden) return forbidden;
  }
  const job = {
    id: `console-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    ...(label ? { label } : {}),
    enabled: true,
    schedule: { kind: scheduleKind, cron: normalizedCron },
    action,
    ...(executionPlan ? { executionPlan } : {}),
    notify: target
      ? { channel: 'im', target }
      : { channel: 'silent' },
    source: 'manual',
  };
  try {
    const created = await engine.addJob(job);
    return { data: { job: created, success: true } };
  } catch (error) {
    // Never `database_busy` ("retry"): the job may be stored already, and a retry adds a second one.
    return { error: errorMessage(error) };
  }
}

const DEFAULT_AGENT = 'zhin';

/**
 * `agent` of a job (#1250 b52): absent / `null` / empty = the default Agent; otherwise one of the
 * engine's configured Agents, else an error naming them, with
 * `data: { code: 'schedule_agent_not_found', agent, available }` (#1250 b55). An engine without
 * `listAgents` (older Agent package) only accepts the default.
 */
function scheduleAgentField(
  value: unknown,
  engine: ConsoleScheduleEngine,
): { agent?: string } | { error: string; data?: Record<string, unknown> } {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'string') return { error: 'agent 必须是 Agent 名称' };
  const name = value.trim();
  if (!name) return {};
  const available = engine.listAgents?.() ?? [DEFAULT_AGENT];
  if (available.includes(name)) return { agent: name };
  const listed = available.length ? [...available] : [DEFAULT_AGENT];
  return {
    error: `Agent 不存在：${name}。可用的 Agent：${listed.join('、')}`,
    data: { code: 'schedule_agent_not_found', agent: name, available: listed },
  };
}

/** `schedule:update`: updates a persistent job's mutable fields in place. */
export async function updateSchedule(
  d: Record<string, unknown>,
  ctx: ConsoleRpcExtendedCtx,
): Promise<ExtendedRpcResult> {
  const engine = ctx.resolveScheduleEngine?.();
  if (!engine) return { error: CRON_NOT_WIRED };
  if (!engine.updateJob) return { error: '运行中的 Agent 包不支持修改任务', data: { code: 'unsupported' } };
  const id = String(d.id ?? '').trim();
  if (!id) return { error: 'id is required' };

  const patch: {
    scheduleKind?: ConsoleScheduleKind;
    cronExpression?: string;
    actionKind?: ConsoleActionKind;
    prompt?: string;
    label?: string;
    agent?: string | null;
    tools?: string[];
    template?: string;
    tool?: string;
    toolArgs?: Record<string, unknown>;
    webhook?: ConsoleWebhookInput;
    notify?: unknown;
  } = {};

  if ('scheduleKind' in d && d.scheduleKind !== undefined) {
    const scheduleKindRes = parseScheduleKindField(d.scheduleKind);
    if ('error' in scheduleKindRes) return scheduleKindRes;
    patch.scheduleKind = scheduleKindRes.kind;
  }

  if ('cronExpression' in d && d.cronExpression !== undefined) {
    const rawCron = String(d.cronExpression ?? '').trim();
    if (!rawCron) return { error: 'cronExpression is required' };
    const cronExpression = patch.scheduleKind
      ? normalizeCronForCalendarKind(patch.scheduleKind, rawCron)
      : rawCron;
    try {
      parseCron(cronExpression);
    } catch (error) {
      return { error: `Cron 表达式无效: ${errorMessage(error)}` };
    }
    patch.cronExpression = cronExpression;
  }

  if ('actionKind' in d && d.actionKind !== undefined) {
    const kindRes = parseActionKindField(d.actionKind);
    if ('error' in kindRes) return kindRes;
    patch.actionKind = kindRes.kind;
  }

  if ('prompt' in d && d.prompt !== undefined) {
    const prompt = String(d.prompt ?? '').trim();
    if (!prompt) return { error: 'prompt is required' };
    patch.prompt = prompt;
  }

  if ('template' in d && d.template !== undefined) {
    const template = String(d.template ?? '').trim();
    if (!template) return { error: 'template is required' };
    patch.template = template;
  }

  if ('tool' in d && d.tool !== undefined) {
    const tool = String(d.tool ?? '').trim();
    if (!tool) return { error: 'tool is required' };
    patch.tool = tool;
  }

  if ('toolArgs' in d && d.toolArgs !== undefined) {
    const argsRes = parseToolArgsField(d.toolArgs);
    if ('error' in argsRes) return argsRes;
    patch.toolArgs = argsRes.args ?? {};
  }

  if ('webhook' in d && d.webhook !== undefined) {
    const webhookRes = parseWebhookField(d.webhook);
    if ('error' in webhookRes) return webhookRes;
    patch.webhook = webhookRes.webhook;
  }

  if ('label' in d && d.label !== undefined) {
    if (d.label !== null && typeof d.label !== 'string') return { error: 'label 必须是字符串' };
    patch.label = typeof d.label === 'string' ? d.label.trim() : '';
  }

  if ('agent' in d) {
    const agent = scheduleAgentField(d.agent, engine);
    if ('error' in agent) return agent;
    patch.agent = agent.agent ?? null;
  }

  if ('tools' in d && d.tools !== undefined) {
    const toolsRes = parseToolsField(d.tools);
    if ('error' in toolsRes) return toolsRes;
    patch.tools = toolsRes.tools ?? [];
  }

  let newTarget: NormalizedImDeliveryTarget | undefined;
  if ('context' in d && d.context !== undefined) {
    if (d.context !== null && (typeof d.context !== 'object' || Array.isArray(d.context))) {
      return { error: 'context 必须是对象' };
    }
    const context = (d.context ?? {}) as Record<string, unknown>;
    if ('target' in context || 'channel' in context) {
      const rawTarget = context.target ?? context.channel;
      if (rawTarget !== undefined && rawTarget !== null && rawTarget !== '') {
        const normalized = normalizeImDeliveryTarget(rawTarget);
        if ('error' in normalized) return normalized;
        newTarget = normalized.target;
        const newTargetForbidden = deliveryForbidden(newTarget, ctx);
        if (newTargetForbidden) return newTargetForbidden;
        patch.notify = { channel: 'im', target: newTarget };
      } else {
        patch.notify = { channel: 'silent' };
      }
    }
  }

  if (Object.keys(patch).length === 0) {
    return { error: '没有要修改的字段' };
  }

  try {
    const existing = (await engine.listJobs()).find(job => job.id === id);
    if (!existing) return { error: `任务不存在: ${id}` };
    const existingKind = (existing.action as { kind?: unknown } | undefined)?.kind;
    const effectiveKind = patch.actionKind ?? (typeof existingKind === 'string' ? existingKind : 'agent');
    if (patch.actionKind && patch.actionKind !== existingKind) {
      if (patch.actionKind === 'agent' && !patch.prompt) return { error: 'prompt is required' };
      if (patch.actionKind === 'template' && !patch.template) return { error: 'template is required' };
      if (patch.actionKind === 'tool' && !patch.tool) return { error: 'tool is required' };
      if (patch.actionKind === 'webhook' && !patch.webhook) return { error: 'webhook is required' };
    }
    if ('agent' in d && effectiveKind !== 'agent') {
      return { error: `非 Agent 任务不能指定 Agent: ${id}`, data: { code: 'schedule_agent_heartbeat' } };
    }
    if (effectiveKind !== 'agent' && (patch.prompt !== undefined || patch.tools !== undefined)) {
      return { error: `非 Agent 任务不能指定 prompt 或 tools: ${id}` };
    }
    if (effectiveKind !== 'template' && patch.template !== undefined) {
      return { error: `非模板任务不能指定 template: ${id}` };
    }
    if (effectiveKind !== 'tool' && (patch.tool !== undefined || patch.toolArgs !== undefined)) {
      return { error: `非直调工具任务不能指定 tool 或 toolArgs: ${id}` };
    }
    if (effectiveKind !== 'webhook' && patch.webhook !== undefined) {
      return { error: `非 Webhook 任务不能指定 webhook: ${id}` };
    }
    if (patch.webhook) {
      const restored = restoreRedactedWebhookHeaders(patch.webhook, existing.action as Record<string, unknown> | undefined);
      if ('error' in restored) return restored;
      patch.webhook = restored.webhook;
    }
    // Enforce endpoint.operate on BOTH existing IM target and any new IM target.
    const existingNotify = existing.notify as { channel?: unknown; target?: unknown } | undefined;
    const existingForbidden = deliveryForbidden(existingNotify?.channel === 'im' ? existingNotify.target : undefined, ctx);
    if (existingForbidden) return existingForbidden;
    if (newTarget) {
      const targetForbidden = deliveryForbidden(newTarget, ctx);
      if (targetForbidden) return targetForbidden;
    }
    const job = await engine.updateJob(id, patch);
    return job ? { data: { job, success: true } } : { error: `任务不存在: ${id}` };
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    return { ...rpcFailure(error), ...(typeof code === 'string' && code.startsWith('schedule_') ? { data: { code } } : {}) };
  }
}

/** `schedule:run`: triggers an immediate one-off run (or non-delivering dry-run preview) of a persistent job. */
export async function runScheduleNow(
  d: Record<string, unknown>,
  ctx: ConsoleRpcExtendedCtx,
): Promise<ExtendedRpcResult> {
  const engine = ctx.resolveScheduleEngine?.();
  if (!engine) return { error: CRON_NOT_WIRED };
  const dryRun = d.dryRun === true;
  if (dryRun) {
    if (!engine.dryRunJob) {
      return { error: '当前 Host 暂不支持定时任务试运行预览', data: { code: 'unsupported' } };
    }
  } else if (!engine.runJob) {
    return { error: '运行中的 Agent 包不支持立即执行任务', data: { code: 'unsupported' } };
  }
  const id = String(d.id ?? '').trim();
  if (!id) return { error: 'id is required' };
  try {
    const existing = (await engine.listJobs()).find(job => job.id === id);
    if (!existing) return { error: `任务不存在: ${id}` };
    const notify = existing.notify as { channel?: unknown; target?: unknown } | undefined;
    const forbidden = deliveryForbidden(notify?.channel === 'im' ? notify.target : undefined, ctx);
    if (forbidden) return forbidden;
    if (dryRun) {
      const startedAt = Date.now();
      const result = await engine.dryRunJob!(id);
      const durationMs = typeof result.durationMs === 'number'
        ? result.durationMs
        : Math.max(0, Date.now() - startedAt);
      if (!result.ok) {
        return { error: result.error ?? `任务试运行失败: ${id}` };
      }
      const toolCalls = [...(result.toolCalls ?? [])];
      return {
        data: {
          success: true,
          id,
          dryRun: true,
          text: result.text ?? '',
          toolCalls,
          resolvedTools: toolCalls,
          ...(result.unattendedApproval !== undefined ? { unattendedApproval: result.unattendedApproval } : {}),
          ...(result.deliveryPreview !== undefined ? { deliveryPreview: result.deliveryPreview } : {}),
          ...(result.previewOnly !== undefined ? { previewOnly: result.previewOnly } : {}),
          ...(result.status !== undefined ? { status: result.status } : {}),
          durationMs,
        },
      };
    }
    const result = await engine.runJob!(id);
    if (typeof result === 'boolean') {
      return result ? { data: { success: true, id } } : { error: `任务执行触发失败: ${id}` };
    }
    if (!result.ok) {
      return { error: result.error ?? `任务执行触发失败: ${id}` };
    }
    return {
      data: {
        success: true,
        id,
        ...(result.runId ? { runId: result.runId } : {}),
      },
    };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}

/** `schedule:set-agent` (#1250 b52): `{ id, agent }`, `agent: null` = back to the default Agent. */
export async function setScheduleAgent(
  d: Record<string, unknown>,
  ctx: ConsoleRpcExtendedCtx,
): Promise<ExtendedRpcResult> {
  const engine = ctx.resolveScheduleEngine?.();
  if (!engine) return { error: CRON_NOT_WIRED };
  if (!engine.setJobAgent) return { error: '运行中的 Agent 包不支持修改任务的 Agent', data: { code: 'unsupported' } };
  const id = String(d.id ?? '').trim();
  if (!id) return { error: 'id is required' };
  if (!('agent' in d)) return { error: 'agent is required (null clears it)' };
  const agent = scheduleAgentField(d.agent, engine);
  if ('error' in agent) return agent;
  try {
    const existing = (await engine.listJobs()).find(job => job.id === id);
    if (!existing) return { error: `任务不存在: ${id}` };
    if ((existing.action as { kind?: unknown } | undefined)?.kind !== 'agent') {
      return { error: `心跳任务不能指定 Agent: ${id}`, data: { code: 'schedule_agent_heartbeat' } };
    }
    // The job keeps delivering to its target on every run, now on another Agent: the same
    // `endpoint.operate` `schedule:add` requires for that target.
    const notify = existing.notify as { channel?: unknown; target?: unknown } | undefined;
    const forbidden = deliveryForbidden(notify?.channel === 'im' ? notify.target : undefined, ctx);
    if (forbidden) return forbidden;
    const job = await engine.setJobAgent(id, agent.agent);
    return job ? { data: { job, success: true } } : { error: `任务不存在: ${id}` };
  } catch (error) {
    // A profile routine (`schedule_agent_profile`) is changed in the Assistant Profile instead.
    const code = (error as { code?: unknown } | null)?.code;
    return { ...rpcFailure(error), ...(typeof code === 'string' && code.startsWith('schedule_agent_') ? { data: { code } } : {}) };
  }
}

export async function mutateSchedule(
  type: 'schedule:remove' | 'schedule:pause' | 'schedule:resume',
  d: Record<string, unknown>,
  ctx: ConsoleRpcExtendedCtx,
): Promise<ExtendedRpcResult> {
  const engine = ctx.resolveScheduleEngine?.();
  if (!engine) return { error: CRON_NOT_WIRED };
  const id = String(d.id ?? '').trim();
  if (!id) return { error: 'id is required' };
  try {
    if (type === 'schedule:resume') {
      // #1250 b55: a resumed job delivers to its target again on every run: the same
      // `endpoint.operate` `schedule:add` / `schedule:set-agent` require for that target. Pause and remove
      // stop deliveries and need `ops.schedule.write` only.
      const existing = (await engine.listJobs()).find(job => job.id === id);
      if (!existing) return { error: `任务不存在: ${id}` };
      const notify = existing.notify as { channel?: unknown; target?: unknown } | undefined;
      const forbidden = deliveryForbidden(notify?.channel === 'im' ? notify.target : undefined, ctx);
      if (forbidden) return forbidden;
    }
    const ok = type === 'schedule:remove'
      ? await engine.removeJob(id)
      : type === 'schedule:pause'
        ? await engine.pauseJob(id)
        : await engine.resumeJob(id);
    return ok ? { data: { success: true } } : { error: `任务不存在: ${id}` };
  } catch (error) {
    return rpcFailure(error);
  }
}

// ---------------------------------------------------------------- inbox

/** Uses the same parser as the persistent schedule engine; never creates a job. */
export function validateSchedule(d: Record<string, unknown>): ExtendedRpcResult {
  try {
    parseCron(String(d.cronExpression ?? '').trim());
    return { data: { valid: true } };
  } catch (error) {
    return { data: { valid: false, error: errorMessage(error) } };
  }
}
