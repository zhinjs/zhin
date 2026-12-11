/**
 * #1250 b40 schedule-failed-run-marked-ok: a scheduled turn that ended on a failed model request
 * (`llm_error`, its reply the failure text) is a failed run, not `ok`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getLogger } from '@zhin.js/logger';
import { DEFAULT_CONFIG } from '../../src/config/index.js';
import { ScheduleExecutionDomainImpl } from '../../src/schedule-domain/execution-domain.js';
import { isProviderOrAuthFailureKind, isTransientModelFailure } from '../../src/schedule-domain/model-failure.js';
import type { ScheduleJob } from '../../src/assistant/types.js';
import type { TurnEvent } from '../../src/event/turn-event.js';
import type { TurnOutcome } from '../../src/turn/turn-ingress.js';

const job: ScheduleJob = {
  id: 'sched_weather', label: '工作日天气早报', enabled: true,
  schedule: { kind: 'workday', cron: '0 0 9 * * *' },
  action: { kind: 'agent', prompt: '查询今天上海天气并发早报' },
  notify: { channel: 'silent' }, createdAt: 1, updatedAt: 1, state: {},
};
const usage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
const legacyUsage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };

function domain(events: TurnEvent[], outcome: TurnOutcome) {
  return new ScheduleExecutionDomainImpl({ config: DEFAULT_CONFIG, auditLogger: { write: async () => {} },
    turn: { execute: async request => {
      for (const event of events) request.onTurnEvent(event);
      return outcome;
    } } });
}

describe('ScheduleExecutionDomain model failures (#1250 b40)', () => {
  it('fails a turn that ended on a network error, with its kind, service and trace id', async () => {
    const text = '连接模型服务失败，请检查网络后再试。';
    const result = await domain([
      { type: 'turn_end', output: [{ type: 'text', content: text }], usage,
        modelFailure: { kind: 'network', message: '连接模型服务失败，请检查网络后再试', service: '中转站' } },
    ], { status: 'completed', output: [{ type: 'text', content: text }], usage: legacyUsage }).execute(job);
    expect(result).toMatchObject({ success: false, status: 'failed',
      modelFailure: { kind: 'network', transient: true, service: '中转站' } });
    expect(result.error).toBe(`模型调用失败（network）：连接模型服务失败，请检查网络后再试；排查：zhin trace ${result.audit.executionId}`);
    expect(result.audit.success).toBe(false);
  });

  it('marks a rejected credential as a model failure that a retry cannot fix', async () => {
    const result = await domain([
      { type: 'turn_end', output: [], usage, modelFailure: { kind: 'auth', message: '模型服务鉴权失败，请检查 API 密钥配置' } },
    ], { status: 'completed', output: [{ type: 'text', content: 'x' }], usage: legacyUsage }).execute(job);
    expect(result).toMatchObject({ success: false, modelFailure: { kind: 'auth', transient: false } });
  });

  it('recognises a turn that failed with a provider failure message', async () => {
    const result = await domain([], { status: 'failed', usage: legacyUsage,
      error: { code: 'turn_error', message: '模型服务暂时不可用，请稍后再试', retryable: true } }).execute(job);
    expect(result).toMatchObject({ success: false, modelFailure: { kind: 'server', transient: true } });
    expect(result.error).toContain('模型调用失败（server）');
  });

  it('keeps an answered turn as succeeded', async () => {
    const result = await domain([
      { type: 'tool_call', toolName: 'weather', args: {}, toolUseId: '1' },
      { type: 'tool_result', toolName: 'weather', output: 'sunny', durationMs: 1, toolUseId: '1' },
      { type: 'turn_end', output: [], usage },
    ], { status: 'completed', output: [{ type: 'text', content: '上海晴。' }], usage: legacyUsage }).execute(job);
    expect(result).toMatchObject({ success: true, status: 'succeeded' });
    expect(result.modelFailure).toBeUndefined();
  });

  it('treats network, 5xx and timeouts as temporary', () => {
    expect(['network', 'server', 'timeout', 'no_response'].every(isTransientModelFailure)).toBe(true);
    expect(['auth', 'forbidden', 'billing', 'quota_exhausted', 'bad_request', 'provider_error', 'unknown'].some(isTransientModelFailure)).toBe(false);
    expect(['auth', 'forbidden', 'provider_error', 'billing'].every(isProviderOrAuthFailureKind)).toBe(true);
  });
});

describe('ScheduleExecutionDomain preview provider/auth failures (#1250)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('logs warning and returns redacted jobId/provider/model context when preview throws AI provider: forbidden', async () => {
    const warn = vi.spyOn(getLogger('schedule-execution-domain'), 'warn');
    const previewJob: ScheduleJob = {
      ...job,
      id: 'preview-12345',
    };
    const instance = new ScheduleExecutionDomainImpl({
      config: DEFAULT_CONFIG,
      auditLogger: { write: async () => {} },
      turn: {
        execute: async (request) => {
          request.onTurnEvent({
            type: 'usage',
            provider: 'openai-primary',
            model: 'gpt-5-preview',
            usage: { promptTokens: 1, completionTokens: 0, totalTokens: 1 },
          });
          throw Object.assign(
            new Error('AI provider: forbidden (Authorization: Bearer secret-preview-token-99999)'),
            { name: 'ProviderError', code: 'forbidden' },
          );
        },
      },
    });

    const result = await instance.execute(previewJob, { preview: true });
    expect(result.success).toBe(false);
    expect(result.status).toBe('failed');
    expect(result.modelFailure).toMatchObject({
      kind: 'forbidden',
      transient: false,
      provider: 'openai-primary',
      model: 'gpt-5-preview',
    });
    expect(result.error).toContain('jobId=preview-12345');
    expect(result.error).toContain('provider=openai-primary');
    expect(result.error).toContain('model=gpt-5-preview');
    expect(result.error).toContain(`zhin trace ${result.audit.executionId}`);
    expect(result.error).not.toContain('secret-preview-token-99999');
    expect(result.audit.error).toBe(result.error);

    expect(warn).toHaveBeenCalledOnce();
    const logged = String(warn.mock.calls[0]?.[0] ?? '');
    expect(logged).toContain('schedule_preview_provider_failed');
    expect(logged).toContain('jobId: preview-12345');
    expect(logged).toContain('provider: openai-primary');
    expect(logged).toContain('model: gpt-5-preview');
    expect(logged).toContain('kind: forbidden');
    expect(logged).not.toContain('secret-preview-token-99999');
  });

  it('logs warning with unknown provider/model fallback and redacts secrets when preview outcome fails with auth error', async () => {
    const warn = vi.spyOn(getLogger('schedule-execution-domain'), 'warn');
    const previewJob: ScheduleJob = {
      ...job,
      id: 'preview-auth-1',
    };
    const instance = domain(
      [
        {
          type: 'turn_end',
          output: [],
          usage,
          modelFailure: {
            kind: 'auth',
            message: '401 Unauthorized token=sk-supersecretvalue1234567890',
            service: 'relay-auth',
          },
        },
      ],
      { status: 'completed', output: [], usage: legacyUsage },
    );

    const result = await instance.execute(previewJob, { preview: true });
    expect(result.success).toBe(false);
    expect(result.modelFailure).toMatchObject({
      kind: 'auth',
      transient: false,
      service: 'relay-auth',
      provider: 'relay-auth',
    });
    expect(result.error).toContain('jobId=preview-auth-1');
    expect(result.error).toContain('provider=relay-auth');
    expect(result.error).toContain('model=unknown');
    expect(result.error).not.toContain('sk-supersecretvalue1234567890');

    expect(warn).toHaveBeenCalledOnce();
    const logged = String(warn.mock.calls[0]?.[0] ?? '');
    expect(logged).toContain('schedule_preview_provider_failed');
    expect(logged).toContain('jobId: preview-auth-1');
    expect(logged).toContain('provider: relay-auth');
    expect(logged).toContain('model: unknown');
    expect(logged).not.toContain('sk-supersecretvalue1234567890');
  });

  it('classifies outcome.status=failed with AI provider: forbidden cleanly', async () => {
    const warn = vi.spyOn(getLogger('schedule-execution-domain'), 'warn');
    const result = await domain(
      [],
      {
        status: 'failed',
        usage: legacyUsage,
        error: { code: 'forbidden', message: 'AI provider: forbidden', retryable: false },
      },
    ).execute({ ...job, id: 'preview-outcome-forbidden' }, { preview: true });

    expect(result.success).toBe(false);
    expect(result.modelFailure).toMatchObject({ kind: 'forbidden', transient: false });
    expect(result.error).toContain('jobId=preview-outcome-forbidden');
    expect(result.error).toContain('provider=unknown');
    expect(result.error).toContain('model=unknown');
    expect(warn).toHaveBeenCalledOnce();
  });
});
