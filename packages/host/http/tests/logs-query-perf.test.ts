import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHttpHost, type ProcessHttpHost } from '../src/node/server.js';
import { registerConsoleRestPages, type ConsoleRestCtx } from '../src/console-rest-pages.js';

interface TestLogRow {
  id: number;
  level: string;
  name: string;
  message: string;
  source: string;
  timestamp: Date;
}

const hosts: ProcessHttpHost[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(hosts.splice(0).map(host => host.close()));
});

async function startHost(ctx: ConsoleRestCtx): Promise<string> {
  const host = createHttpHost({ host: '127.0.0.1', port: 0 });
  hosts.push(host);
  registerConsoleRestPages(host, ctx);
  const { port } = await host.listen();
  return `http://127.0.0.1:${port}`;
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

function makeRows(count: number): TestLogRow[] {
  return Array.from({ length: count }, (_, index) => ({
    id: index + 1,
    level: index % 3 === 0 ? 'error' : 'info',
    name: index % 2 === 0 ? 'AlphaLogger' : 'BetaLogger',
    message: index % 5 === 0 ? `needle payload ${'x'.repeat(200)} #${index + 1}` : `ordinary log ${'y'.repeat(200)} #${index + 1}`,
    source: index % 4 === 0 ? 'beta' : 'alpha',
    timestamp: new Date(Date.UTC(2026, 0, 1, 0, 0, index)),
  }));
}

/**
 * Mirrors DatabaseHostModel (`wrapModel` in database-host-installer):
 * provides `.where()`, `.orderBy()`, `.limit()`, `.count()`, and NO `.offset()`.
 */
function createLimitOnlyModel(
  initial: TestLogRow[],
  options: { readonly voidDelete?: boolean } = {},
) {
  let rows = [...initial];
  const selectCalls: string[][] = [];
  const limitCalls: number[] = [];
  const fullTableScans: Array<{ fields: string[] }> = [];

  const matchWhere = (row: TestLogRow, where: Record<string, unknown>): boolean =>
    Object.entries(where).every(([key, expected]) => {
      const value = (row as unknown as Record<string, unknown>)[key];
      if (expected && typeof expected === 'object' && !(expected instanceof Date)) {
        const ops = expected as Record<string, unknown>;
        if ('$lt' in ops) return new Date(value as string | Date) < new Date(ops.$lt as string | Date);
        if ('$in' in ops) return Array.isArray(ops.$in) && ops.$in.includes(value);
      }
      return value === expected;
    });

  const projectRow = (row: TestLogRow, fields: string[]): Partial<TestLogRow> => {
    if (fields.length === 0) return { ...row };
    const projected: Record<string, unknown> = {};
    for (const field of fields) {
      projected[field] = (row as unknown as Record<string, unknown>)[field];
    }
    return projected as Partial<TestLogRow>;
  };

  const makeChain = (
    fields: string[],
    whereFilter: Record<string, unknown> = {},
    orders: Array<[keyof TestLogRow, 'ASC' | 'DESC']> = [],
    limitCount?: number,
  ) => {
    const evaluate = () => {
      const filtered = rows.filter(row => matchWhere(row, whereFilter));
      const sorted = [...filtered].sort((a, b) => {
        for (const [field, direction] of orders) {
          const left = a[field];
          const right = b[field];
          const cmp = left < right ? -1 : left > right ? 1 : 0;
          if (cmp) return direction === 'ASC' ? cmp : -cmp;
        }
        return 0;
      });
      const sliced = limitCount !== undefined ? sorted.slice(0, limitCount) : sorted;
      return sliced.map(row => projectRow(row, fields));
    };

    const chain = {
      where(nextWhere: Record<string, unknown>) {
        return makeChain(fields, { ...whereFilter, ...nextWhere }, orders, limitCount);
      },
      orderBy(field: keyof TestLogRow, direction: 'ASC' | 'DESC') {
        return makeChain(fields, whereFilter, [...orders, [field, direction]], limitCount);
      },
      limit(count: number) {
        limitCalls.push(count);
        return makeChain(fields, whereFilter, orders, count);
      },
      then(onfulfilled?: ((value: unknown[]) => unknown) | null, onrejected?: ((reason: unknown) => unknown) | null) {
        if (limitCount === undefined && fields.length === 0) {
          fullTableScans.push({ fields });
        }
        return Promise.resolve(evaluate()).then(onfulfilled ?? undefined, onrejected ?? undefined);
      },
    };
    return chain;
  };

  return {
    selectCalls,
    limitCalls,
    fullTableScans,
    model: {
      select(...fields: string[]) {
        selectCalls.push(fields);
        return makeChain(fields);
      },
      count(where: Record<string, unknown> = {}) {
        return Promise.resolve(rows.filter(row => matchWhere(row, where)).length);
      },
      delete(where: Record<string, unknown>) {
        const before = rows.length;
        rows = rows.filter(row => !matchWhere(row, where));
        if (options.voidDelete) return Promise.resolve(undefined);
        return Promise.resolve(before - rows.length);
      },
    },
  };
}

function dbHost(model: unknown): NonNullable<ConsoleRestCtx['databaseHost']> {
  return {
    dialect: 'sqlite',
    started: true,
    models: { get: (name: string) => (name === 'SystemLog' ? model : undefined) },
  };
}

describe('GET /logs performance guards (limit-without-offset & sources column projection)', () => {
  it('uses .limit(offset + pageSize) when selection.offset is absent instead of scanning the full table', async () => {
    const tracker = createLimitOnlyModel(makeRows(250));
    const base = await startHost({
      fullScope: true,
      projectRoot: '/nonexistent',
      databaseHost: dbHost(tracker.model),
    });

    // Page 1: offset = 0, pageSize = 20 -> must call .limit(20) and never trigger a full-table scan.
    const page1 = await readJson(await fetch(`${base}/api/logs?page=1&pageSize=20`));
    expect(page1).toMatchObject({ success: true, total: 250, page: 1, pageSize: 20, totalPages: 13 });
    expect((page1.data as Array<{ id: number }>).map(row => row.id)).toEqual(
      Array.from({ length: 20 }, (_, i) => 250 - i),
    );
    expect(tracker.limitCalls).toEqual([20]);
    expect(tracker.fullTableScans).toEqual([]);

    // Page 3: offset = 40, pageSize = 20 -> must call .limit(60) and return exact slice [210..191].
    tracker.limitCalls.length = 0;
    const page3 = await readJson(await fetch(`${base}/api/logs?page=3&pageSize=20`));
    expect(page3).toMatchObject({ success: true, total: 250, page: 3, pageSize: 20, totalPages: 13 });
    expect((page3.data as Array<{ id: number }>).map(row => row.id)).toEqual(
      Array.from({ length: 20 }, (_, i) => 210 - i),
    );
    expect(tracker.limitCalls).toEqual([60]);
    expect(tracker.fullTableScans).toEqual([]);
  });

  it('selects ONLY "source" for sources aggregation when q is empty, caches briefly, and invalidates on DELETE /logs', async () => {
    const tracker = createLimitOnlyModel(makeRows(40));
    const base = await startHost({
      fullScope: true,
      projectRoot: '/nonexistent',
      databaseHost: dbHost(tracker.model),
    });

    // 1. Without q: sources aggregation selects ONLY ['source'] (never 'message' or 'name').
    const first = await readJson(await fetch(`${base}/api/logs?page=1&pageSize=10`));
    expect(first.sources).toEqual([
      { source: 'alpha', count: 30 },
      { source: 'beta', count: 10 },
    ]);
    expect(tracker.selectCalls).toEqual([
      [],         // paginated rows selection (limited to 10)
      ['source'], // sources aggregation: ONLY 'source'
    ]);

    // 2. Whitespace-only q hits the short-TTL sources cache -> no extra select('source') call.
    tracker.selectCalls.length = 0;
    const second = await readJson(await fetch(`${base}/api/logs?page=2&pageSize=10&q=%20%20`));
    expect(second.sources).toEqual([
      { source: 'alpha', count: 30 },
      { source: 'beta', count: 10 },
    ]);
    expect(tracker.selectCalls).toEqual([
      [], // paginated rows only; sources served from TTL cache
    ]);

    // 3. DELETE /logs clears logs and invalidates the sources cache immediately.
    const del = await readJson(await fetch(`${base}/api/logs`, { method: 'DELETE' }));
    expect(del).toMatchObject({ success: true });

    tracker.selectCalls.length = 0;
    const afterDelete = await readJson(await fetch(`${base}/api/logs?page=1&pageSize=10`));
    expect(afterDelete).toMatchObject({ total: 0, data: [], sources: [] });
    expect(tracker.selectCalls).toEqual([
      [],
      ['source'], // re-queried after DELETE /logs invalidation
    ]);
  });

  it('keeps full message/name search behavior when q is non-empty and expires sources cache after 5s TTL', async () => {
    const tracker = createLimitOnlyModel(makeRows(25));
    let fakeNow = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => fakeNow);

    const base = await startHost({
      fullScope: true,
      projectRoot: '/nonexistent',
      databaseHost: dbHost(tracker.model),
    });

    // Warm cache at t = 1_000_000.
    await readJson(await fetch(`${base}/api/logs?page=1&pageSize=5`));
    expect(tracker.selectCalls).toEqual([[], ['source']]);

    // Non-empty q searches message/name/source and bypasses cache.
    tracker.selectCalls.length = 0;
    const searched = await readJson(await fetch(`${base}/api/logs?q=needle&pageSize=10`));
    expect(searched.total).toBe(5); // indices 0, 5, 10, 15, 20
    // The rows the search loaded also give the source counts: no second scan.
    expect(tracker.selectCalls).toEqual([[]]);
    const sources = searched.sources as Array<{ source: string; count: number }>;
    expect(sources.reduce((sum, item) => sum + item.count, 0)).toBe(5);

    // With a source filter the counts still cover every source, so they need their own query.
    tracker.selectCalls.length = 0;
    const filtered = await readJson(await fetch(`${base}/api/logs?q=needle&source=alpha&pageSize=10`));
    expect(filtered.sources).toEqual(sources);
    expect(tracker.selectCalls).toEqual([
      [],
      ['source', 'name', 'message'],
    ]);

    // Advance past 5s TTL -> next empty-q request re-queries select('source').
    fakeNow += 5_001;
    tracker.selectCalls.length = 0;
    await readJson(await fetch(`${base}/api/logs?page=1&pageSize=5`));
    expect(tracker.selectCalls).toEqual([[], ['source']]);
  });

  it('does not cache arbitrary ?level=<random> queries or let them grow sourcesCache unbounded', async () => {
    const tracker = createLimitOnlyModel(makeRows(24));
    const base = await startHost({
      fullScope: true,
      projectRoot: '/nonexistent',
      databaseHost: dbHost(tracker.model),
    });

    // Warm known levels ('info' and unfiltered '*').
    await readJson(await fetch(`${base}/api/logs?level=info&pageSize=5`));
    await readJson(await fetch(`${base}/api/logs?level=all&pageSize=5`));
    tracker.selectCalls.length = 0;

    // Normalized known levels share the cache.
    await readJson(await fetch(`${base}/api/logs?level=INFO&pageSize=5`));
    await readJson(await fetch(`${base}/api/logs?level=*&pageSize=5`));
    expect(tracker.selectCalls).toEqual([[], []]);

    // Flood 32 distinct arbitrary ?level=<random> queries; each queries DB directly without populating sourcesCache.
    for (let i = 0; i < 32; i += 1) {
      tracker.selectCalls.length = 0;
      const res = await readJson(await fetch(`${base}/api/logs?level=random-level-${i}&pageSize=5`));
      expect(res).toMatchObject({ success: true, total: 0, data: [], sources: [] });
      expect(tracker.selectCalls).toEqual([[], ['source']]);
    }

    // Re-querying an earlier arbitrary level still bypasses cache (no unbounded retention).
    tracker.selectCalls.length = 0;
    await readJson(await fetch(`${base}/api/logs?level=random-level-0&pageSize=5`));
    expect(tracker.selectCalls).toEqual([[], ['source']]);

    // Known level caches remain intact and were not evicted by arbitrary level noise.
    tracker.selectCalls.length = 0;
    await readJson(await fetch(`${base}/api/logs?level=info&pageSize=5`));
    await readJson(await fetch(`${base}/api/logs?level=all&pageSize=5`));
    expect(tracker.selectCalls).toEqual([[], []]);
  });

  it('invalidates sourcesCache unconditionally on POST /logs/cleanup even when LogModel.delete() returns undefined or throws', async () => {
    const recent = new Date();
    const old = new Date(recent.getTime() - 10 * 24 * 60 * 60 * 1000);
    const tracker = createLimitOnlyModel(
      [
        { id: 1, level: 'info', name: 'OldLogger', message: 'old log', source: 'old-source', timestamp: old },
        { id: 2, level: 'info', name: 'NewLogger', message: 'new log', source: 'new-source', timestamp: recent },
      ],
      { voidDelete: true },
    );
    const base = await startHost({
      fullScope: true,
      projectRoot: '/nonexistent',
      databaseHost: dbHost(tracker.model),
    });

    // Warm sourcesCache with both old-source and new-source.
    const initial = await readJson(await fetch(`${base}/api/logs?page=1&pageSize=10`));
    expect(initial.sources).toEqual([
      { source: 'new-source', count: 1 },
      { source: 'old-source', count: 1 },
    ]);
    tracker.selectCalls.length = 0;

    // Confirm sourcesCache is active before cleanup.
    await readJson(await fetch(`${base}/api/logs?page=1&pageSize=10`));
    expect(tracker.selectCalls).toEqual([[]]);

    // POST /logs/cleanup deletes old row while delete() returns undefined (deletedCount === 0).
    const cleanup = await readJson(await fetch(`${base}/api/logs/cleanup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ days: 7 }),
    }));
    expect(cleanup).toMatchObject({ success: true, deletedCount: 0 });

    // sourcesCache MUST be invalidated immediately even though deletedCount === 0.
    tracker.selectCalls.length = 0;
    const afterCleanup = await readJson(await fetch(`${base}/api/logs?page=1&pageSize=10`));
    expect(afterCleanup.sources).toEqual([{ source: 'new-source', count: 1 }]);
    expect(tracker.selectCalls).toEqual([[], ['source']]);

    // Re-warm cache, then simulate a failure mid-cleanup: try/finally must still invalidate sourcesCache.
    tracker.selectCalls.length = 0;
    await readJson(await fetch(`${base}/api/logs?page=1&pageSize=10`));
    expect(tracker.selectCalls).toEqual([[]]);

    const originalDelete = tracker.model.delete;
    tracker.model.delete = () => Promise.reject(new Error('cleanup aborted'));
    const failedCleanup = await fetch(`${base}/api/logs/cleanup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ days: 1 }),
    });
    expect(failedCleanup.status).toBe(500);
    tracker.model.delete = originalDelete;

    tracker.selectCalls.length = 0;
    await readJson(await fetch(`${base}/api/logs?page=1&pageSize=10`));
    expect(tracker.selectCalls).toEqual([[], ['source']]);
  });
});
