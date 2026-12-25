import { describe, expect, it } from 'vitest';
import { dispatchRuntimeConsoleRpc, isDatabaseBusyError } from '../src/index.js';

const sqliteError = (errcode: number) => Object.assign(new Error('database is locked'), { code: 'ERR_SQLITE_ERROR', errcode });

describe('isDatabaseBusyError', () => {
  it('accepts SQLITE_BUSY, its extended codes and a wrapped cause, but not a stale snapshot or other errors', () => {
    expect(isDatabaseBusyError(sqliteError(5))).toBe(true);
    expect(isDatabaseBusyError(sqliteError(261))).toBe(true);
    expect(isDatabaseBusyError(new Error('outer', { cause: sqliteError(5) }))).toBe(true);
    expect(isDatabaseBusyError(sqliteError(517))).toBe(false);
    expect(isDatabaseBusyError(sqliteError(1))).toBe(false);
    expect(isDatabaseBusyError(new Error('Configuration file is locked: x'))).toBe(false);
    expect(isDatabaseBusyError(undefined)).toBe(false);
  });
});

describe('extended RPCs on a busy database', () => {
  const inbox = (error: Error) => ({
    extended: { databaseHost: { models: { get: () => ({ select: () => ({ where: async () => { throw error; } }) }) } } },
  }) as unknown as Parameters<typeof dispatchRuntimeConsoleRpc>[1];
  const message = { type: 'inbox.notices', requestId: 1, adapter: 'qq', endpointKey: 'bot' };

  it('does not report a busy inbox as a disabled one', async () => {
    await expect(dispatchRuntimeConsoleRpc(message, inbox(sqliteError(5)))).rejects.toMatchObject({ errcode: 5 });
    expect(await dispatchRuntimeConsoleRpc(message, inbox(new Error('no such table')))).toMatchObject([{ data: { inboxEnabled: false } }]);
  });

  it('reports an accepted request as done when only the inbox write fails', async () => {
    const approved: unknown[] = [];
    const ctx = { extended: {
      withEndpointManagement: async (_adapter: string, _key: string, run: (management: unknown) => unknown) =>
        run({ approveRequest: async (input: unknown) => { approved.push(input); } }),
      databaseHost: { models: { get: () => ({ select: () => ({}), update: () => ({ where: async () => { throw sqliteError(5); } }) }) } },
    } } as unknown as Parameters<typeof dispatchRuntimeConsoleRpc>[1];
    expect(await dispatchRuntimeConsoleRpc({ type: 'request.approve', requestId: 3, adapter: 'qq', endpointKey: 'bot', platformRequestId: 'r1' }, ctx))
      .toEqual([{ requestId: 3, data: { success: true } }]);
    expect(approved).toHaveLength(1);
  });

  it('does not call a schedule:add safe to retry', async () => {
    const engine = { listJobs: async () => [], addJob: async () => { throw sqliteError(5); } };
    const [reply] = await dispatchRuntimeConsoleRpc({ type: 'schedule:add', requestId: 4, cronExpression: '0 0 9 * * *', prompt: 'hi' }, {
      extended: { resolveScheduleEngine: () => engine, fullScope: true }, authScope: 'full',
    } as unknown as Parameters<typeof dispatchRuntimeConsoleRpc>[1]);
    expect(reply).toEqual({ requestId: 4, error: 'database is locked' });
  });

  it('carries the code of a persistent schedule failure', async () => {
    const engine = { listJobs: async () => { throw sqliteError(5); } };
    const replies = await dispatchRuntimeConsoleRpc({ type: 'schedule:resume', requestId: 2, id: 'job' }, {
      extended: { resolveScheduleEngine: () => engine, fullScope: true },
      authScope: 'full',
    } as unknown as Parameters<typeof dispatchRuntimeConsoleRpc>[1]);
    expect(replies).toEqual([{ requestId: 2, error: '数据库正忙，请稍后重试', code: 'database_busy' }]);
  });
});
