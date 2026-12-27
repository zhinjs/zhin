import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { pinnedFetch, resolveLocale } from '@zhin.js/kernel';
import { isBlockedIpAddress, isBlockedSsrfHostname } from '../security/network-policy.js';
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

export type WebhookDnsLookup = (hostname: string) => Promise<ReadonlyArray<{ readonly address: string }>>;

const WEBHOOK_TIMEOUT_MS = 15_000;
const WEBHOOK_MAX_RESPONSE_CHARS = 4000;
const WEBHOOK_MAX_RESPONSE_BYTES = 64 * 1024;
const WEBHOOK_MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const SENSITIVE_REDIRECT_HEADERS = /^(?:authorization|proxy-authorization|cookie)$/iu;
const BODY_REDIRECT_HEADERS = /^(?:content-encoding|content-language|content-location|content-type|content-length)$/iu;

const defaultWebhookDnsLookup: WebhookDnsLookup = (hostname) => dnsLookup(hostname, { all: true });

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
    if (isBlockedSsrfHostname(parsed.hostname)) {
      return `Webhook URL 目标属于内网/私有/保留地址，已被 SSRF 防护拦截: ${trimmed}`;
    }
    return null;
  } catch {
    return `Webhook URL 无效: ${trimmed}`;
  }
}

async function assertSafeWebhookUrl(url: string, lookup: WebhookDnsLookup = defaultWebhookDnsLookup): Promise<{ url: URL; addresses: string[] }> {
  const urlError = validateWebhookUrl(url);
  if (urlError) throw new Error(urlError);
  const parsed = new URL(url.trim());
  const bareHost = parsed.hostname.replace(/^\[|\]$/g, '');
  if (isIP(bareHost)) {
    if (isBlockedIpAddress(bareHost)) {
      throw new Error(`Webhook 目标 IP (${bareHost}) 属于私有或保留地址，已被 SSRF 防护拦截`);
    }
    return { url: parsed, addresses: [bareHost] };
  }
  const addresses = await lookup(bareHost);
  if (!Array.isArray(addresses) || addresses.length === 0) {
    throw new Error(`Webhook DNS 解析未返回有效地址: ${bareHost}`);
  }
  for (const entry of addresses) {
    const addr = entry?.address;
    if (!addr || !isIP(addr) || isBlockedIpAddress(addr)) {
      throw new Error(`Webhook 目标解析到私有或保留 IP 地址 (${addr ?? 'unknown'})，已被 SSRF 防护拦截`);
    }
  }
  return { url: parsed, addresses: addresses.map(entry => entry.address) };
}

async function readBoundedResponseText(
  response: Response,
  maxChars = WEBHOOK_MAX_RESPONSE_CHARS,
  maxBytes = WEBHOOK_MAX_RESPONSE_BYTES,
): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let totalBytes = 0;
  let text = '';
  let truncated = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      const remainingBytes = maxBytes - totalBytes;
      if (remainingBytes <= 0) {
        truncated = true;
        break;
      }
      const slice = value.byteLength > remainingBytes ? value.subarray(0, remainingBytes) : value;
      totalBytes += slice.byteLength;
      text += decoder.decode(slice, { stream: slice.byteLength === value.byteLength });
      if (text.length >= maxChars) {
        text = text.slice(0, maxChars);
        truncated = true;
        break;
      }
      if (totalBytes >= maxBytes) {
        truncated = true;
        break;
      }
    }
    if (!truncated) {
      text += decoder.decode();
      if (text.length > maxChars) {
        text = text.slice(0, maxChars);
      }
    } else {
      await reader.cancel().catch(() => undefined);
    }
    return text;
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
}

function filterHeaders(
  headers: Record<string, string> | undefined,
  excludePattern: RegExp,
): Record<string, string> | undefined {
  if (!headers) return undefined;
  const next: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (!excludePattern.test(name)) next[name] = value;
  }
  return Object.keys(next).length > 0 ? next : undefined;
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
  readonly lookup?: WebhookDnsLookup;
}): Promise<TaskExecutionResult> {
  const { job, action, source, signal, attempt, runId, router, defaultNotify, invokeTool, lookup } = params;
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
      // Tool and webhook output is data; only the operator's own template is one.
      ...(action.kind === 'template' ? { template: true } : {}),
    });
    if (res.delivered || (effectiveNotify.channel === 'log' && !res.receipt?.failure)) {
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
  const combinedSignal = AbortSignal.any([signal, AbortSignal.timeout(WEBHOOK_TIMEOUT_MS)]);
  try {
    let currentUrl = action.url;
    let method: string = action.method ?? 'POST';
    let headers = action.headers ? { ...action.headers } : undefined;
    let body = method !== 'GET' && action.body !== undefined ? action.body : undefined;
    let response: Response | undefined;
    for (let hop = 0; hop <= WEBHOOK_MAX_REDIRECTS; hop += 1) {
      const { url: safeUrl, addresses } = await assertSafeWebhookUrl(currentUrl, lookup);
      response = await pinnedFetch(safeUrl, addresses, {
        method,
        ...(headers && Object.keys(headers).length > 0 ? { headers } : {}),
        ...(body !== undefined ? { body } : {}),
        signal: combinedSignal,
      });
      const location = response.headers.get('location');
      if (!REDIRECT_STATUSES.has(response.status) || !location) {
        break;
      }
      await response.body?.cancel().catch(() => undefined);
      if (hop >= WEBHOOK_MAX_REDIRECTS) {
        return buildResult({
          job, attempt, runId, startedAt,
          success: false,
          output: '',
          error: `Webhook 重定向次数超过上限 (${WEBHOOK_MAX_REDIRECTS})`,
        });
      }
      let nextUrl: URL;
      try {
        nextUrl = new URL(location, safeUrl);
      } catch {
        return buildResult({
          job, attempt, runId, startedAt,
          success: false,
          output: '',
          error: `Webhook 重定向目标无效: ${location}`,
        });
      }
      if (nextUrl.origin !== safeUrl.origin) {
        headers = filterHeaders(headers, SENSITIVE_REDIRECT_HEADERS);
      }
      if (
        ((response.status === 301 || response.status === 302) && method === 'POST')
        || (response.status === 303 && method !== 'GET' && method !== 'HEAD')
      ) {
        method = 'GET';
        body = undefined;
        headers = filterHeaders(headers, BODY_REDIRECT_HEADERS);
      }
      currentUrl = nextUrl.href;
    }
    if (!response) {
      return buildResult({
        job, attempt, runId, startedAt,
        success: false,
        output: '',
        error: 'Webhook 未收到有效响应',
      });
    }
    const text = await readBoundedResponseText(response);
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
