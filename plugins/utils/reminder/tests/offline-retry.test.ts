import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { EndpointDeliveryError } from '@zhin.js/im-contract';
import { childPluginId, rootPluginId, PluginDatabaseHost } from '../../../../packages/im/kernel/src/index.js';
import { createDatabaseHost } from '../../../../packages/im/core/src/plugin-runtime/im/index.js';
import { sqliteAvailable } from '../../../../packages/im/zhin/tests/instance/sqlite-availability.js';
import { REMINDER_STATE_KEY, ReminderService, type ReminderBook } from '../src/service.js';
import { OfflineRetrySchedule } from '../src/offline-retry.js';
import type { ReminderConfig } from '../src/config.js';
import { ADMIN_REMINDER_STATE_KEY, type AdminReminderBook } from '../src/admin-tasks.js';

const config: ReminderConfig = { timezone: 'UTC', maxTasks: 20, adminMaxTasks: 20, maxTasksPerSender: 10, batchSize: 5, missedGraceSeconds: 15 };
const target = { endpoint: { adapter: 'sandbox', id: 'main' }, kind: 'group', id: 'g' } as const;
const START = 1_800_000_000_000;
const DUE = START + 60_000;
const offline = () => new EndpointDeliveryError('endpoint_disconnected', 'offline', 'not_sent');
const temporary: string[] = [];
afterEach(async () => { vi.restoreAllMocks(); await Promise.all(temporary.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'zhin-reminder-offline-')); temporary.push(directory);
  const database = createDatabaseHost({ dialect: 'sqlite', filename: join(directory, 'state.sqlite') }); await database.start();
  const state = new PluginDatabaseHost(childPluginId(rootPluginId(), 'reminder'), database).state;
  const sendTarget = vi.fn(async (): Promise<string | null> => 'message-id');
  const service = new ReminderService(state, { send: vi.fn(async () => null), sendTarget }, config, 'zh-CN');
  const clock = vi.spyOn(Date, 'now').mockReturnValue(START);
  const at = async (now: number) => { clock.mockReturnValue(now); await service.tick(); };
  const task = async () => (await state.get<ReminderBook>(REMINDER_STATE_KEY))!.tasks[0]!;
  const adminTask = async () => (await state.get<AdminReminderBook>(ADMIN_REMINDER_STATE_KEY))!.tasks[0]!;
  const seedAdmin = (intervalMs: number | null) => state.set(ADMIN_REMINDER_STATE_KEY, { version: 1, revision: randomUUID(), receipts: [], tasks: [{
    id: randomUUID(), creation: 'a'.repeat(64), target, text: 'admin', locale: 'zh-CN', createdAt: START, nextRunAt: DUE,
    intervalMs, state: 'scheduled', claimId: null, lastRunAt: null, detail: '', detailKey: 'waiting' }] });
  return { database, service, sendTarget, at, task, adminTask, seedAdmin };
}

describe.skipIf(!sqliteAvailable)('reminders while the account is offline', () => {
  it('delivers a one-shot chat reminder once the account is back', async () => {
    const f = await fixture();
    try {
      await f.service.add({ senderId: 'alice', target }, 'tea', DUE, null);
      f.sendTarget.mockRejectedValueOnce(offline());
      await f.at(DUE);
      expect(await f.task()).toMatchObject({ status: 'pending', detailKey: 'offline', nextRunAt: DUE });
      await f.at(DUE + 5_000);
      expect(f.sendTarget).toHaveBeenCalledTimes(1);
      await f.at(DUE + 10_000);
      expect(f.sendTarget).toHaveBeenCalledTimes(2);
      expect(await f.task()).toMatchObject({ status: 'delivered' });
    } finally { await f.database.stop(); }
  });

  it('fails a one-shot reminder after half an hour offline', async () => {
    const f = await fixture();
    try {
      await f.service.add({ senderId: 'alice', target }, 'tea', DUE, null);
      f.sendTarget.mockImplementation(async () => { throw offline(); });
      await f.at(DUE);
      await f.at(DUE + 29 * 60_000);
      expect(await f.task()).toMatchObject({ status: 'pending' });
      await f.at(DUE + 31 * 60_000);
      expect(await f.task()).toMatchObject({ status: 'failed', failureCode: 'endpoint_disconnected' });
    } finally { await f.database.stop(); }
  });

  it('gives a rescheduled reminder a new window', () => {
    const schedule = new OfflineRetrySchedule();
    const task = { id: 'a', nextRunAt: DUE, intervalMs: null };
    expect(schedule.postpone(task, DUE)).toBe(true);
    const edited = { ...task, nextRunAt: DUE + 2 * 3_600_000 };
    expect(schedule.due(edited, edited.nextRunAt)).toBe(true);
    expect(schedule.postpone(edited, edited.nextRunAt)).toBe(true);
    expect(schedule.due(edited, edited.nextRunAt + 5_000)).toBe(false);
  });

  it('keeps a recurring reminder alive however long the account is offline', async () => {
    const f = await fixture();
    try {
      await f.service.add({ senderId: 'alice', target }, 'water', DUE, 3_600_000);
      f.sendTarget.mockImplementation(async () => { throw offline(); });
      for (let run = 0; run < 3; run += 1) {
        const due = DUE + run * 3_600_000;
        await f.at(due); await f.at(due + 10_000);
        expect(await f.task()).toMatchObject({ status: 'pending', nextRunAt: due });
        await f.at(due + 20_000);
        expect(await f.task()).toMatchObject({ status: 'pending', detailKey: 'skipped', nextRunAt: due + 3_600_000 });
      }
      f.sendTarget.mockClear(); f.sendTarget.mockResolvedValue('message-id');
      await f.at(DUE + 3 * 3_600_000);
      expect(f.sendTarget).toHaveBeenCalledTimes(1);
      expect(await f.task()).toMatchObject({ status: 'pending', detailKey: 'delivered' });
    } finally { await f.database.stop(); }
  });

  it('does not retry an unknown outcome or a rejection', async () => {
    for (const [disposition, status] of [['unknown', 'unknown'], ['not_sent', 'failed']] as const) {
      const f = await fixture();
      try {
        await f.service.add({ senderId: 'alice', target }, 'tea', DUE, null);
        f.sendTarget.mockRejectedValueOnce(new EndpointDeliveryError(disposition === 'unknown' ? 'endpoint_disconnected' : 'unsupported_operation', 'x', disposition));
        await f.at(DUE); await f.at(DUE + 60_000);
        expect(f.sendTarget).toHaveBeenCalledTimes(1);
        expect(await f.task()).toMatchObject({ status });
      } finally { await f.database.stop(); }
    }
  });

  it.each([null, 3_600_000])('keeps an administrator reminder scheduled (interval %s)', async intervalMs => {
    const f = await fixture();
    try {
      await f.seedAdmin(intervalMs);
      f.sendTarget.mockRejectedValueOnce(offline());
      await f.at(DUE);
      expect(await f.adminTask()).toMatchObject({ state: 'scheduled', detailKey: 'offline', nextRunAt: DUE });
      await f.at(DUE + 5_000);
      expect(f.sendTarget).toHaveBeenCalledTimes(1);
      await f.at(DUE + 10_000);
      expect(f.sendTarget).toHaveBeenCalledTimes(2);
      expect(await f.adminTask()).toMatchObject(intervalMs === null ? { state: 'succeeded' } : { state: 'scheduled', nextRunAt: DUE + intervalMs });
    } finally { await f.database.stop(); }
  });
});
