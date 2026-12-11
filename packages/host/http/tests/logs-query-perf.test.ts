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
function createLimitOnlyModel(initial: TestLogRow[]) {
  let rows = [...initial];
  const selectCalls: string[][] = [];
  const limitCalls: number[] = [];
  const fullTableScans: Array<{ fields: string[] }> = [];

  const matchWhere = (row: TestLogRow, where: Record<string, unknown>): boolean =>
    Object.entries(where).every(([key, expected]) => (row as unknown as Record<string, unknown>)[key] === expected);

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
});
