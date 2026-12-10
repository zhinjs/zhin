/**
 * CLI 侧调度任务形状（与 @zhin.js/agent ScheduleJob 对齐）
 */
import { formatDateTime } from '@zhin.js/plugin-runtime';
export type JobNotifyCli =
  | { channel: 'im'; platform?: string; endpointKey?: string; senderId?: string; sceneId?: string; scope?: string; target?: string | Record<string, unknown> }
  | { channel: 'silent' }
  | { channel: 'log' };

export type JobScheduleCli =
  | { kind: 'solar'; cron: string; tz?: string }
  | { kind: 'lunar'; cron: string; tz?: string }
  | { kind: 'workday'; cron: string; tz?: string }
  | { kind: 'freeDay'; cron: string; tz?: string }
  | { kind: 'holiday'; cron: string; tz?: string }
  | { kind: 'every'; everyMs: number }
  | { kind: 'at'; atMs: number; deleteAfterRun?: boolean };

export type JobActionCli =
  | { kind: 'agent'; prompt: string; agent?: string; tools?: string[] }
  | { kind: 'heartbeat'; prompt: string }
  | { kind: 'template'; template: string }
  | { kind: 'tool'; tool: string; args?: Record<string, unknown> }
  | { kind: 'webhook'; url: string; method?: 'GET' | 'POST' | 'PUT'; headers?: Record<string, string>; body?: string };

export interface ScheduleJobRecordCli {
  id: string;
  label?: string;
  enabled: boolean;
  schedule: JobScheduleCli;
  /** `agent` (#1250 b52): the Agent the job runs on; absent = the default `zhin`. */
  action: JobActionCli;
  notify: JobNotifyCli;
  createdAt: number;
  updatedAt: number;
  state: {
    nextRunAtMs?: number;
    lastExecutedAt?: number;
    lastStatus?: string;
    lastError?: string;
  };
  source?: string;
  /** Resolved delivery target (Host #1250); `resolved: false` = results cannot be delivered. */
  target?: { resolved: boolean; display?: string; reason?: string };
}

export function parseNotifyChannel(channel: string): JobNotifyCli {
  const ch = channel.trim().toLowerCase();
  if (ch === 'im') return { channel: 'im' };
  if (ch === 'log') return { channel: 'log' };
  if (ch === 'silent') return { channel: 'silent' };
  throw new Error(`notify channel 无效: ${channel}，可选 im | silent | log`);
}

/** 将 5 段 cron 规范为 6 段（前置秒字段 0） */
export function normalizeCronExpression(expr: string): string {
  const parts = expr.trim().split(/\s+/);
  if (parts.length === 5) return `0 ${expr.trim()}`;
  if (parts.length === 6) return expr.trim();
  throw new Error(`cron 须为 5 或 6 段，当前 ${parts.length} 段`);
}

const TARGET_PATTERN = /^[^:\s]+:[^:\s]+:(private|group|channel):\S+$/;

/** `--target <adapter>:<endpoint>:<kind>:<id>`: only with the `im` channel; the Host checks the account. */
export function withNotifyTarget(notify: JobNotifyCli, target: string | undefined): JobNotifyCli {
  if (target === undefined) return notify;
  const spec = target.trim();
  if (notify.channel !== 'im') throw new Error('--target 只能与 --notify-channel im 一起使用');
  if (!TARGET_PATTERN.test(spec)) {
    throw new Error(`--target 格式无效: ${target}，应为 <adapter>:<endpoint>:<kind>:<id>，kind 为 private | group | channel`);
  }
  return { channel: 'im', target: spec };
}

const TARGET_REASONS: Record<string, string> = {
  missing_target: '未设置投递目标',
  incomplete_target: '投递目标不完整',
  endpoint_not_found: '目标账号不存在',
};

/** The resolved target; an unresolved one is flagged so it stands out in the list. */
export function targetSummary(job: Pick<ScheduleJobRecordCli, 'target'>): string | undefined {
  const target = job.target;
  if (!target) return undefined;
  if (target.resolved) return target.display;
  const reason = TARGET_REASONS[target.reason ?? ''] ?? '投递目标无效';
  return `⚠ 无效：${reason}${target.display ? `（${target.display}）` : ''}，结果不会送达`;
}

/** Next run of an enabled job, or a flag when an enabled job has none. */
export function nextRunSummary(job: Pick<ScheduleJobRecordCli, 'enabled' | 'state' | 'schedule'>): string | undefined {
  if (!job.enabled) return undefined;
  const next = job.state?.nextRunAtMs;
  if (typeof next === 'number') return formatDateTime(next);
  return (job.schedule as { kind?: string }).kind === 'event' ? undefined : '⚠ 无（不会触发）';
}

/** Lines of a job's content shown by `zhin schedule list` before it is cut (#1250). */
export const CONTENT_PREVIEW_LINES = 2;

/**
 * `内容:` of `zhin schedule list` (#1250 `schedule-list-multiline-content`): every line is indented
 * under the label, and content beyond {@link CONTENT_PREVIEW_LINES} lines is cut with a hint to
 * read the full text with `--json`.
 */
export function contentLines(prompt: string, label = '    内容:   '): string[] {
  // Display width: a CJK character takes two columns.
  const indent = ' '.repeat([...label].reduce((width, char) => width + (char.codePointAt(0)! > 0xff ? 2 : 1), 0));
  const all = prompt.replace(/\r\n?/gu, '\n').split('\n');
  const shown = all.slice(0, CONTENT_PREVIEW_LINES);
  const lines = shown.map((line, index) => `${index === 0 ? label : indent}${line}`);
  if (all.length > shown.length) {
    lines.push(`${indent}…（共 ${all.length} 行，完整内容用 zhin schedule list --json 查看）`);
  }
  return lines;
}

/**
 * `Agent:` of `zhin schedule list` (#1250 b52): the job's Agent, or the default. With the
 * instance's configured Agents (`agents` of `GET /schedules`), an Agent no longer among them
 * (removed from `ai.agents`) is flagged: the job's runs fail until `zhin schedule set-agent`.
 */
export function agentSummary(job: Pick<ScheduleJobRecordCli, 'action'>, agents?: readonly string[]): string {
  if (job.action?.kind === 'agent' && job.action.agent) {
    const name = job.action.agent;
    return agents && !agents.includes(name)
      ? `${name}  ⚠ Agent 不存在（运行会失败；用 zhin schedule set-agent 修改）`
      : name;
  }
  return 'zhin（默认）';
}

const ACTION_MODE_LABELS: Readonly<Record<string, string>> = {
  agent: 'AI 智能',
  template: '模板回复',
  tool: '直调工具',
  webhook: 'Webhook',
  heartbeat: '心跳',
};

/** Human-readable label for a scheduled job's execution mode (`模式:`). */
export function actionModeLabel(action: ScheduleJobRecordCli['action']): string {
  return ACTION_MODE_LABELS[action?.kind ?? 'agent'] ?? action?.kind ?? 'AI 智能';
}

/** Content summary shown under `内容:` in `zhin schedule list` for any execution mode. */
export function actionContentText(action: ScheduleJobRecordCli['action']): string {
  if (!action) return '';
  if (action.kind === 'template') return action.template ?? '';
  if (action.kind === 'tool') {
    const argsText = action.args && Object.keys(action.args).length > 0 ? JSON.stringify(action.args) : '';
    return `${action.tool}(${argsText})`;
  }
  if (action.kind === 'webhook') {
    const method = (action.method ?? 'POST').toUpperCase();
    return `${method} ${action.url}`;
  }
  return action.prompt ?? '';
}

/** Splits comma-separated tool names, trimming and deduplicating. */
export function parseCommaTools(raw: string): string[] {
  const result: string[] = [];
  for (const part of raw.split(',')) {
    const name = part.trim();
    if (name && !result.includes(name)) result.push(name);
  }
  return result;
}

/** Parses a CLI JSON object option (e.g. `--tool-args`, `--webhook-headers`). */
export function parseJsonObjectOption(raw: string, flagName: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`${flagName} 必须是合法的 JSON 对象: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${flagName} 必须是 JSON 对象（不能是数组或基础类型）`);
  }
  return parsed as Record<string, unknown>;
}

/** Parses `--webhook-headers` as a JSON object with string values only. */
export function parseWebhookHeadersOption(raw: string): Record<string, string> {
  const obj = parseJsonObjectOption(raw, '--webhook-headers');
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v !== 'string') {
      throw new Error(`--webhook-headers["${k}"] 必须是字符串`);
    }
    headers[k] = v;
  }
  return headers;
}

/** Validates `--webhook-url` as an `http://` or `https://` URL and returns the trimmed string. */
export function validateWebhookUrlCli(raw: string): string {
  const url = raw.trim();
  if (!url) throw new Error('--webhook-url 不能为空');
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`--webhook-url 不是合法的 URL: ${url}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('--webhook-url 必须以 http:// 或 https:// 开头');
  }
  return url;
}

const VALID_WEBHOOK_METHODS: ReadonlySet<string> = new Set(['GET', 'POST', 'PUT']);

/** Validates `--webhook-method` as `GET | POST | PUT` (case-insensitive). */
export function validateWebhookMethodCli(raw: string): 'GET' | 'POST' | 'PUT' {
  const method = raw.trim().toUpperCase();
  if (!VALID_WEBHOOK_METHODS.has(method)) {
    throw new Error(`--webhook-method 无效: ${raw}，可选 GET | POST | PUT`);
  }
  return method as 'GET' | 'POST' | 'PUT';
}
