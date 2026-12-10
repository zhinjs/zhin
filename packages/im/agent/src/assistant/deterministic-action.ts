import { resolveLocale } from '@zhin.js/plugin-runtime';
import { createScheduleAuditRecord } from '../schedule-domain/audit-logger.js';
import type { ScheduleAttemptContext } from '../schedule-domain/attempt-context.js';
import type { ScheduleRunContext } from '../schedule-domain/execution-history.js';
import type { TaskDeliveryOutcome, TaskExecutionResult } from '../task-executor.js';
import { resolveEffectiveNotify, type NotificationRouter } from './notification-router.js';
import type { JobAction, JobNotify, ScheduleJob } from './types.js';

export type DeterministicJobAction = Extract<JobAction, { kind: 'template' | 'tool' | 'webhook' }>;

export type DirectToolInvoker = (
  toolName: string,
  args: Record<string, unknown>,
  options: Readonly<{ job: ScheduleJob; signal?: AbortSignal }>,
) => Promise<{ ok: boolean; output?: unknown; error?: string }>;

const WEBHOOK_TIMEOUT_MS = 15_000;
const WEBHOOK_MAX_RESPONSE_CHARS = 4000;

export function isDeterministicAction(action: JobAction): action is DeterministicJobAction {
  return action.kind === 'template' || action.kind === 'tool' || action.kind === 'webhook';
}

export function validateWebhookUrl(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) return 'Webhook URL 不能为空';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return `Webhook URL 必须以 http:// 或 https:// 开头: ${trimmed}`;
    }
    return null;
  } catch {
    return `Webhook URL 无效: ${trimmed}`;
  }
}

function stringifyToolOutput(output: unknown): string {
  if (output === undefined || output === null) return '';
  if (typeof output === 'string') return output;
  try {
    return JSON.stringify(output, null, 2);
  } catch {
    return String(output);
  }
}

function buildResult(params: {
  job: ScheduleJob;
  attempt: ScheduleAttemptContext;
  runId: string;
  startedAt: number;
  success: boolean;
  output: string;
  error?: string;
  toolsUsed?: string[];
  delivery?: TaskDeliveryOutcome;
}): TaskExecutionResult {
  const durationMs = Math.max(0, Date.now() - params.startedAt);
  const toolsUsed = params.toolsUsed ?? [];
  return {
    success: params.success,
    status: params.success ? 'succeeded' : 'failed',
    ...(params.error ? { error: params.error } : {}),
    output: params.output,
    responseText: params.output,
    durationMs,
    toolsUsed,
    tokenUsage: { input: 0, output: 0 },
    replay: { disposition: 'unknown', operations: [] },
    ...(params.delivery ? { delivery: params.delivery } : {}),
    audit: createScheduleAuditRecord({
      jobId: params.job.id,
      executionId: params.attempt.identity.attemptId ?? `queued-${params.runId}`,
      timestamp: params.startedAt,
      createdBy: params.job.createdBy,
      prompt: '',
      toolsResolved: toolsUsed,
      toolsResolvedBy: 'execution-plan',
      skillsResolved: [],
      missingTools: [],
      missingSkills: [],
      toolsUsed,
      tokenUsage: { input: 0, output: 0 },
      durationMs,
      securityDenials: [],
      success: params.success,
      outputLength: params.output.length,
      outputStripped: [],
      ...(params.error ? { error: params.error } : {}),
    }),
  };
}

export async function executeDeterministicAction(params: {
  readonly job: ScheduleJob;
  readonly action: DeterministicJobAction;
  readonly source: ScheduleRunContext['source'];
  readonly signal: AbortSignal;
  readonly attempt: ScheduleAttemptContext;
  readonly runId: string;
  readonly router: NotificationRouter;
  readonly defaultNotify?: JobNotify;
  readonly invokeTool?: DirectToolInvoker;
}): Promise<TaskExecutionResult> {
  const { job, action, source, signal, attempt, runId, router, defaultNotify, invokeTool } = params;
  const startedAt = attempt.identity.startedAt;
  const effectiveNotify = resolveEffectiveNotify(job.notify, defaultNotify);
  const deliverSource = source === 'event' ? 'event' : 'scheduled';

  const deliverIfNeeded = async (content: string, onlyWhenNonEmpty: boolean): Promise<{ ok: boolean; delivery: TaskDeliveryOutcome; error?: string }> => {
    if (effectiveNotify.channel === 'silent') {
      return { ok: true, delivery: { status: 'not_requested', channel: 'silent' } };
    }
    if (onlyWhenNonEmpty && !content.trim()) {
      return { ok: true, delivery: { status: 'not_sent', channel: effectiveNotify.channel } };
    }
    const res = await router.deliver({
      notify: effectiveNotify,
      content,
      jobId: job.id,
      label: job.label,
      locale: resolveLocale(job.locale),
      source: deliverSource,
    });
    if (res.delivered) {
      return {
        ok: true,
        delivery: {
          status: 'delivered',
          channel: res.channel,
          ...(res.receipt?.message ? { messages: [res.receipt.message] } : {}),
        },
      };
    }
    const errMsg = res.receipt?.failure?.message ?? `通知投递失败 (${res.channel})`;
    return {
      ok: false,
      error: errMsg,
      delivery: {
        status: res.receipt?.failure?.deliveryUnknown ? 'unknown' : 'failed',
        channel: res.channel,
        message: errMsg,
        ...(res.receipt?.failure?.deliveryUnknown ? { deliveryUnknown: true } : {}),
      },
    };
  };

  if (action.kind === 'template') {
    const content = action.template;
    const delivered = await deliverIfNeeded(content, false);
    return buildResult({
      job, attempt, runId, startedAt,
      success: delivered.ok,
      output: content,
      error: delivered.error,
      delivery: delivered.delivery,
    });
  }

  if (action.kind === 'tool') {
    if (!invokeTool) {
      return buildResult({
        job, attempt, runId, startedAt,
        success: false,
        output: '',
        error: '未配置工具执行器，无法直接调用工具',
      });
    }
    const toolName = action.tool.trim();
    if (!toolName) {
      return buildResult({
        job, attempt, runId, startedAt,
        success: false,
        output: '',
        error: '工具名称不能为空',
      });
    }
    try {
      const outcome = await invokeTool(toolName, action.args ?? {}, { job, signal });
      if (!outcome.ok) {
        return buildResult({
          job, attempt, runId, startedAt,
          success: false,
          output: '',
          toolsUsed: [toolName],
          error: outcome.error ?? `工具执行失败: ${toolName}`,
        });
      }
      const text = stringifyToolOutput(outcome.output);
      const delivered = await deliverIfNeeded(text, true);
      return buildResult({
        job, attempt, runId, startedAt,
        success: delivered.ok,
        output: text,
        toolsUsed: [toolName],
        error: delivered.error,
        delivery: delivered.delivery,
      });
    } catch (error) {
      return buildResult({
        job, attempt, runId, startedAt,
        success: false,
        output: '',
        toolsUsed: [toolName],
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  // webhook
  const urlError = validateWebhookUrl(action.url);
  if (urlError) {
    return buildResult({
      job, attempt, runId, startedAt,
      success: false,
      output: '',
      error: urlError,
    });
  }
  const method = action.method ?? 'POST';
  const combinedSignal = AbortSignal.any([signal, AbortSignal.timeout(WEBHOOK_TIMEOUT_MS)]);
  try {
    const response = await fetch(action.url, {
      method,
      ...(action.headers ? { headers: action.headers } : {}),
      ...(method !== 'GET' && action.body !== undefined ? { body: action.body } : {}),
      signal: combinedSignal,
    });
    const rawText = await response.text();
    const text = rawText.length > WEBHOOK_MAX_RESPONSE_CHARS
      ? rawText.slice(0, WEBHOOK_MAX_RESPONSE_CHARS)
      : rawText;
    if (!response.ok) {
      return buildResult({
        job, attempt, runId, startedAt,
        success: false,
        output: text,
        error: `Webhook 请求失败: HTTP ${response.status}${text ? ` - ${text.slice(0, 200)}` : ''}`,
      });
    }
    const delivered = await deliverIfNeeded(text, true);
    return buildResult({
      job, attempt, runId, startedAt,
      success: delivered.ok,
      output: text,
      error: delivered.error,
      delivery: delivered.delivery,
    });
  } catch (error) {
    return buildResult({
      job, attempt, runId, startedAt,
      success: false,
      output: '',
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
