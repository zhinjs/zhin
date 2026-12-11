import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ScheduleJobStore } from '../../src/assistant/job-store.js';
import { DatabaseScheduleJobStorage, encodeScheduleJob } from '../../src/assistant/job-storage.js';
import { SCHEDULE_JOBS_FILENAME } from '../../src/assistant/types.js';

describe('ScheduleJobStore', () => {
  let dataDir: string;

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), 'zhin-schedule-'));
  });

  afterEach(async () => {
    await rm(dataDir, { recursive: true, force: true });
  });

  it('upsert 与 listJobs', async () => {
    const store = new ScheduleJobStore({ dataDir });
    await store.upsertJob({
      id: 'sched_test1',
      enabled: true,
      schedule: { kind: 'solar', cron: '0 0 9 * * *' },
      action: { kind: 'agent', prompt: '早报' },
      notify: { channel: 'silent' },
      createdAt: Date.now(),
      updatedAt: Date.now(),
      state: {},
      source: 'manual',
    });

    const jobs = await store.listJobs();
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.action.kind).toBe('agent');
    expect(jobs[0]?.schedule.kind).toBe('solar');

    const raw = await readFile(join(dataDir, SCHEDULE_JOBS_FILENAME), 'utf-8');
    const parsed = JSON.parse(raw);
    expect(parsed.jobs).toHaveLength(1);
  });

  it('captures new job language and preserves it across edits, project changes and file reload', async () => {
    const store = new ScheduleJobStore({ dataDir, defaultLocale: 'en' });
    const job = { id: 'language', enabled: true, schedule: { kind: 'every' as const, everyMs: 60_000 },
      action: { kind: 'agent' as const, prompt: 'report' }, notify: { channel: 'silent' as const }, createdAt: 1, updatedAt: 1, state: {} };
    await store.upsertJob(job);
    expect((await store.getJob('language'))?.locale).toBe('en');
    const restarted = new ScheduleJobStore({ dataDir, defaultLocale: 'zh-CN' });
    await restarted.upsertJob({ ...job, locale: 'zh-CN', label: 'edited' });
    expect((await restarted.getJob('language'))?.locale).toBe('en');
    await restarted.upsertJob({ ...job, id: 'new' });
    expect((await restarted.getJob('new'))?.locale).toBe('zh-CN');
  });

  it('读盘时 channel:im 无 target 可合并 defaultNotify', async () => {
    const defaultNotify = {
      channel: 'im' as const,
      target: {
        channel: 'im' as const,
        scene: {
          platform: 'icqq',
          endpointKey: '8596238',
          sceneId: '1659488338',
          kind: 'private' as const,
        },
      },
    };
    await writeFile(
      join(dataDir, SCHEDULE_JOBS_FILENAME),
      JSON.stringify({
        version: 1,
        jobs: [{
          id: 'legacy-im',
          enabled: true,
          schedule: { kind: 'solar', cron: '0 8 * * *' },
          action: { kind: 'agent', prompt: '早报' },
          notify: { channel: 'im' },
          createdAt: 1,
          updatedAt: 1,
          state: {},
        }],
      }),
      'utf-8',
    );
    const store = new ScheduleJobStore({ dataDir, defaultNotify });
    const jobs = await store.listJobs();
    expect(jobs[0]?.notify).toEqual(defaultNotify);
  });

  it('缺少 notify 时回退为 silent', async () => {
    await writeFile(
      join(dataDir, SCHEDULE_JOBS_FILENAME),
      JSON.stringify({
        version: 1,
        jobs: [{
          id: 'bad',
          enabled: true,
          schedule: { kind: 'solar', cron: '0 0 9 * * *' },
          action: { kind: 'agent', prompt: 'x' },
          createdAt: 1,
          updatedAt: 1,
          state: {},
        }],
      }),
      'utf-8',
    );
    const store = new ScheduleJobStore({ dataDir });
    const jobs = await store.listJobs();
    expect(jobs[0]?.notify).toEqual({ channel: 'silent' });
  });

  it('channel:im 无 target 且无 defaultNotify 时读取失败', async () => {
    await writeFile(
      join(dataDir, SCHEDULE_JOBS_FILENAME),
      JSON.stringify({
        version: 1,
        jobs: [{
          id: 'bad-im',
          enabled: true,
          schedule: { kind: 'solar', cron: '0 0 9 * * *' },
          action: { kind: 'agent', prompt: 'x' },
          notify: { channel: 'im' },
          createdAt: 1,
          updatedAt: 1,
          state: {},
        }],
      }),
      'utf-8',
    );
    const store = new ScheduleJobStore({ dataDir });
    await expect(store.listJobs()).rejects.toThrow(/target/);
  });

  it('removeJob 删除记录', async () => {
    const store = new ScheduleJobStore({ dataDir });
    await store.upsertJob({
      id: 'to-remove',
      enabled: true,
      schedule: { kind: 'every', everyMs: 60_000 },
      action: { kind: 'heartbeat', prompt: 'ping' },
      notify: { channel: 'log' },
      createdAt: Date.now(),
      updatedAt: Date.now(),
      state: {},
    });
    expect(await store.removeJob('to-remove')).toBe(true);
    expect(await store.listJobs()).toHaveLength(0);
  });

  it('upsertJob 业务字段未变时不写盘', async () => {
    const store = new ScheduleJobStore({ dataDir });
    const filePath = join(dataDir, SCHEDULE_JOBS_FILENAME);
    const base = {
      id: 'noop-job',
      enabled: true,
      schedule: { kind: 'every' as const, everyMs: 30 * 60 * 1000 },
      action: { kind: 'heartbeat' as const, prompt: 'ping' },
      notify: { channel: 'silent' as const },
      createdAt: 1000,
      updatedAt: 1000,
      state: {},
      source: 'profile' as const,
    };
    await store.upsertJob(base);
    const afterFirst = await readFile(filePath, 'utf-8');
    const updatedAtFirst = (await store.getJob('noop-job'))!.updatedAt;

    await store.upsertJob({
      ...base,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    const afterSecond = await readFile(filePath, 'utf-8');
    expect(afterSecond).toBe(afterFirst);
    expect((await store.getJob('noop-job'))!.updatedAt).toBe(updatedAtFirst);

    await store.upsertJob({
      ...base,
      action: { kind: 'heartbeat', prompt: 'changed' },
    });
    expect(await readFile(filePath, 'utf-8')).not.toBe(afterFirst);
    expect((await store.getJob('noop-job'))!.action).toEqual({
      kind: 'heartbeat',
      prompt: 'changed',
    });
  });

  it('pushes down findEventJobByEventId to DatabaseScheduleJobStorage.findByEventId instead of loading all jobs', async () => {
    const store = new ScheduleJobStore({ dataDir });
    const eventJob = await store.createEventJob({
      id: 'evt-job-1',
      source: 'webhook',
      eventId: 'evt-123',
      action: { kind: 'agent', prompt: 'handle event' },
    });
    const encodedRow = encodeScheduleJob(eventJob, 0);
    const whereSpy = vi.fn(() => ({
      limit: vi.fn(async () => [encodedRow]),
    }));
    const readSpy = vi.fn(async () => ({ version: 1 as const, jobs: [] }));
    const mockDbHost = {
      models: new Map([
        ['agent_schedule_jobs', { select: () => ({ where: whereSpy, orderBy: readSpy }) }],
      ]),
      transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({
        model: () => ({ select: () => ({ where: async () => [{ id: 1 }] }) }),
      }),
    };
    const dbStorage = new DatabaseScheduleJobStorage(mockDbHost as never);
    await store.activateDatabase(dbStorage);

    const found = await store.findEventJobByEventId('evt-123');
    expect(found?.id).toBe('evt-job-1');
    expect(found?.schedule).toMatchObject({ kind: 'event', eventId: 'evt-123' });
    expect(whereSpy).toHaveBeenCalledWith({
      schedule_kind: 'event',
      event_id: encodedRow.event_id,
    });
    expect(readSpy).not.toHaveBeenCalled();
  });

  it('renames schedule-jobs.json to .migrated once the database migration completed, idempotently (#1250)', async () => {
    const filePath = join(dataDir, SCHEDULE_JOBS_FILENAME);
    await writeFile(filePath, JSON.stringify({ version: 1, jobs: [{ id: 'legacy', enabled: true, schedule: { kind: 'every', everyMs: 60_000 },
      action: { kind: 'agent', prompt: 'p' }, notify: { channel: 'silent' }, createdAt: 1, updatedAt: 1, state: {} }] }));
    const imported: string[] = [];
    let marker = false;
    const storage = (fail = false) => ({
      activate: async (loadLegacy: () => Promise<{ jobs: { id: string }[] }>) => {
        if (marker) return;
        const file = await loadLegacy();
        if (fail) throw new Error('database unavailable');
        imported.push(...file.jobs.map(job => job.id));
        marker = true;
      },
    }) as unknown as DatabaseScheduleJobStorage;

    // A failed migration keeps the original file.
    await expect(new ScheduleJobStore({ dataDir }).activateDatabase(storage(true))).rejects.toThrow('database unavailable');
    expect(await readFile(filePath, 'utf-8')).toContain('legacy');

    await new ScheduleJobStore({ dataDir }).activateDatabase(storage());
    expect(imported).toEqual(['legacy']);
    await expect(readFile(filePath, 'utf-8')).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(`${filePath}.migrated`, 'utf-8')).toContain('legacy');

    // Next start: nothing left to rename; a file written again later is retired without overwriting.
    await new ScheduleJobStore({ dataDir }).activateDatabase(storage());
    await writeFile(filePath, '{"version":1,"jobs":[]}');
    await new ScheduleJobStore({ dataDir }).activateDatabase(storage());
    expect(await readFile(`${filePath}.migrated`, 'utf-8')).toContain('legacy');
    expect(await readFile(`${filePath}.migrated.1`, 'utf-8')).toBe('{"version":1,"jobs":[]}');
  });

  it('reports ScheduleJobStore / agent_schedule_jobs context when normalizing a malformed persisted job', async () => {
    await writeFile(
      join(dataDir, SCHEDULE_JOBS_FILENAME),
      JSON.stringify({ version: 1, jobs: [{ id: 'broken-job' }] }),
      'utf-8',
    );
    const store = new ScheduleJobStore({ dataDir });
    await expect(store.listJobs()).rejects.toThrow(/ScheduleJobStore: job "broken-job" 缺少 schedule 或 action（agent_schedule_jobs/);
  });
});
