import { describe, expect, it } from 'vitest';
import { planSolarNextRun } from '../src/planning/solar-planner.js';
import { getCalendarCronNextRun } from '../src/resolvers/calendar-cron.js';
import { SqliteJobStore } from '../src/store/sqlite-store.js';
import type { StoredJob } from '../src/store/types.js';

describe('schedule midnight cron, DST spring-forward, and SqliteJobStore hardening', () => {
  it('daily midnight cron (0 0 0 * * *) returns next local midnight instead of null', () => {
    const from = new Date('2026-06-15T10:30:00+08:00');
    const next = planSolarNextRun(from, '0 0 0 * * *', 'Asia/Shanghai');
    expect(next).not.toBeNull();
    expect(next!.toISOString()).toBe(new Date('2026-06-16T00:00:00+08:00').toISOString());
  });

  it('second=0 cron evaluated at :59.500 does not skip the immediate next minute :00', () => {
    const from = new Date('2026-06-15T10:00:59.500+08:00');
    const next = planSolarNextRun(from, '0 * * * * *', 'Asia/Shanghai');
    expect(next).not.toBeNull();
    expect(next!.toISOString()).toBe(new Date('2026-06-15T10:01:00+08:00').toISOString());
  });

  it('calendar exact-time cron does not skip DST spring-forward day from 23:30 the night before', () => {
    // 2026-03-08 is US spring-forward day (23 hours in America/New_York).
    const from = new Date('2026-03-07T23:30:00-05:00');
    const next = getCalendarCronNextRun(from, '0 0 9 * * *', 'America/New_York', () => true);
    expect(next).not.toBeNull();
    expect(next!.toISOString()).toBe(new Date('2026-03-08T09:00:00-04:00').toISOString());
  });

  it('SqliteJobStore deduplicates concurrent open() and excludes paused jobs from listDue()', async () => {
    const store = new SqliteJobStore({ path: ':memory:' });
    const makeJob = (id: string, paused: boolean, nextRunAt: string): StoredJob => ({
      id,
      name: id,
      resolved: { kind: 'cron', cron: '0 0 9 * * *', timezone: 'Asia/Shanghai' },
      timezone: 'Asia/Shanghai',
      createdAt: '2026-01-01T00:00:00.000Z',
      nextRunAt,
      cancelled: false,
      paused,
      runCount: 0,
    } as unknown as StoredJob);

    await Promise.all([
      store.upsert(makeJob('paused-1', true, '2026-01-01T01:00:00.000Z')),
      store.upsert(makeJob('paused-2', true, '2026-01-01T02:00:00.000Z')),
      store.upsert(makeJob('active-1', false, '2026-01-01T03:00:00.000Z')),
    ]);

    const due = await store.listDue(new Date('2026-01-02T00:00:00.000Z'), 2);
    expect(due.map((j) => j.id)).toEqual(['active-1']);
    store.close();
  });
});
