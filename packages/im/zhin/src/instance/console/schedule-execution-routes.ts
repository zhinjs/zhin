import { jsonResponse } from '@zhin.js/host-http';
import type { HttpHost } from '@zhin.js/host-http';
import type { SnapshotReader } from '@zhin.js/plugin-runtime';
import type { ScheduleHistoryCursor, ScheduleExecutionHistoryPort } from '@zhin.js/agent/runtime';
import { withGenerationAgentConsole } from './agent-console.js';
import { noStore } from './no-store.js';
import { parseBoundedInteger } from '@zhin.js/gateway/http';

interface ScheduleExecutionRoutesOptions { readonly http: Pick<HttpHost, 'route'>; readonly base: string; readonly snapshots?: SnapshotReader }
function decodeCursor(value: string | null): ScheduleHistoryCursor | undefined {
  if (value === null) return undefined;
  const cursor = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as Partial<ScheduleHistoryCursor>;
  if (typeof cursor.queuedAt !== 'number' || !Number.isSafeInteger(cursor.queuedAt) || cursor.queuedAt < 0 || typeof cursor.key !== 'string' || !/^[a-f0-9]{64}$/u.test(cursor.key)) {
    throw new Error('Invalid execution cursor');
  }
  return { queuedAt: cursor.queuedAt, key: cursor.key };
}

/** Same generation and full-scope boundary as sensitive Agent trace reads; these routes never execute jobs. */
export function registerScheduleExecutionRoutes({ http, base, snapshots }: ScheduleExecutionRoutesOptions): void {
  const guarded = (operation: (store: ScheduleExecutionHistoryPort, url: URL) => Promise<unknown>): Parameters<HttpHost['route']>[2] =>
    noStore(async (_request, { url }) => {
      try {
        const handled = await withGenerationAgentConsole(snapshots, async ({ scheduleExecutions }) => {
          if (!scheduleExecutions) return jsonResponse(503, { success: false, code: 'schedule_history_unavailable', error: '执行记录尚未就绪' });
          const data = await operation(scheduleExecutions, url);
          if (data === undefined) {
            const health = scheduleExecutions.health();
            const incomplete = health.incompleteCompletedRuns > 0 && health.lastRun?.runId === url.searchParams.get('runId')
              && (!url.searchParams.has('jobId') || health.lastRun?.jobId === url.searchParams.get('jobId'));
            return jsonResponse(incomplete ? 503 : 404, { success: false,
              code: incomplete ? 'schedule_history_incomplete' : 'schedule_history_not_found',
              error: incomplete ? '该次执行记录未完整保存' : '找不到该任务的执行记录', recordingHealth: health });
          }
          else return jsonResponse(200, { success: true, data });
        });
        return handled ?? jsonResponse(503, { success: false, code: 'schedule_history_unavailable', error: '执行记录尚未就绪' });
      } catch (error) {
        if (error instanceof InvalidHistoryQuery) return jsonResponse(400, { success: false, code: 'invalid_execution_query', error: error.message });
        else return jsonResponse(503, { success: false, code: 'schedule_history_unavailable', error: '执行记录暂时无法读取，请稍后重试' });
      }
    });
  const job = (url: URL): string | undefined => {
    const value = url.searchParams.get('jobId');
    if (value !== null && !value.trim()) throw new InvalidHistoryQuery('jobId 不能为空');
    return value ?? undefined;
  };
  const listExecutionsHandler = guarded(async (store, url) => {
    let before: ScheduleHistoryCursor | undefined;
    try { before = decodeCursor(url.searchParams.get('cursor')); }
    catch { throw new InvalidHistoryQuery('执行记录游标无效'); }
    const page = await store.page({ jobId: job(url), before, limit: parseBoundedInteger(url.searchParams.get('limit'), 100, 1, 500) });
    return { runs: page.runs, recordingHealth: page.recordingHealth, nextCursor: page.nextCursor ? Buffer.from(JSON.stringify(page.nextCursor)).toString('base64url') : null };
  });
  for (const path of [`${base}/schedules/executions`, `${base}/assistant/executions`]) {
    http.route('GET', path, listExecutionsHandler, { summary: 'List scheduled execution history', tags: ['assistant'] });
  }
  const readExecutionHandler = guarded(async (store, url) => {
    const runId = url.searchParams.get('runId');
    if (!runId?.trim()) throw new InvalidHistoryQuery('请提供有效的 runId');
    return store.read({ runId, jobId: job(url) });
  });
  for (const path of [`${base}/schedules/execution`, `${base}/assistant/execution`]) {
    http.route('GET', path, readExecutionHandler, { summary: 'Read one scheduled execution and its attempts', tags: ['assistant'] });
  }
  const cleanupExecutionsHandler = guarded(store => store.cleanup());
  for (const path of [`${base}/schedules/executions/cleanup`, `${base}/assistant/executions/cleanup`]) {
    http.route('POST', path, cleanupExecutionsHandler, { summary: 'Delete expired inactive execution history', tags: ['assistant'] });
  }
}

class InvalidHistoryQuery extends Error {}
