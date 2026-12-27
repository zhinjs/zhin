import { describe, expect, it, vi, afterEach } from 'vitest';
import type { PluginStateStore } from 'zhin.js';
import type { CommandMessage } from '@zhin.js/command';
import { ReminderService, type ReminderActor } from '../src/service.js';
import { buildInteractiveReminderList, MAX_INTERACTIVE_REMINDERS, SNOOZE_10M_MS } from '../src/list-card.js';
import { literalText, renderOutbound, TEMPLATE_PROBE } from './literal-text.js';

interface ExtractedButton {
  readonly label: string;
  readonly style?: string;
  readonly onClick: (msg: CommandMessage) => Promise<unknown>;
}

function extractButtons(content: unknown): ExtractedButton[] {
  const buttons: ExtractedButton[] = [];
  const walk = (node: unknown) => {
    if (!node) return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (typeof node === 'object') {
      const obj = node as { type?: unknown; props?: { label?: string; style?: string; onClick?: (msg: CommandMessage) => Promise<unknown>; children?: unknown } };
      if (obj.type === 'button' && typeof obj.props?.onClick === 'function') {
        buttons.push({
          label: String(obj.props.label ?? ''),
          style: obj.props.style,
          onClick: obj.props.onClick,
        });
      }
      if (obj.props?.children) walk(obj.props.children);
    }
  };
  walk(content);
  return buttons;
}

function createMemoryState(): PluginStateStore {
  const data = new Map<string, unknown>();
  return {
    async get<T>(key: string): Promise<T | undefined> { return data.get(key) as T | undefined; },
    async set<T>(key: string, value: T): Promise<void> { data.set(key, value); },
    async delete(key: string): Promise<boolean> { return data.delete(key); },
    async update<T>(key: string, fn: (current: T | undefined) => T | undefined): Promise<T | undefined> {
      const next = fn(data.get(key) as T | undefined);
      if (next === undefined) data.delete(key);
      else data.set(key, next);
      return next;
    },
  } as unknown as PluginStateStore;
}

const target = { endpoint: { adapter: 'sandbox', id: 'main' }, kind: 'group' as const, id: 'group-1' };
const aliceMsg = (locale: 'zh-CN' | 'en' = 'zh-CN'): CommandMessage => ({
  conversation: target,
  sender: { id: 'alice', name: 'Alice' },
  content: '',
  locale,
});
const bobMsg = (locale: 'zh-CN' | 'en' = 'zh-CN'): CommandMessage => ({
  conversation: target,
  sender: { id: 'bob', name: 'Bob' },
  content: '',
  locale,
});
const aliceActor: ReminderActor = { senderId: 'alice', senderName: 'Alice', target, locale: 'zh-CN' };

const config = {
  timezone: 'Asia/Shanghai',
  pollIntervalSeconds: 5,
  batchSize: 8,
  maxTasks: 32,
  maxTasksPerSender: 8,
  missedGraceSeconds: 300,
  adminMaxTasks: 32,
};

afterEach(() => { vi.restoreAllMocks(); });

describe('interactive remind list', () => {
  it('returns plain text without buttons when there are no reminders or only completed ones', async () => {
    const start = Date.UTC(2026, 9, 21, 2, 0, 0);
    vi.spyOn(Date, 'now').mockReturnValue(start);
    const service = new ReminderService(createMemoryState(), { send: vi.fn(), sendTarget: vi.fn().mockResolvedValue('m1') }, config);

    const empty = buildInteractiveReminderList([], aliceActor, service, 'zh-CN');
    expect(extractButtons(empty)).toHaveLength(0);
    expect(literalText(empty)).toContain('没有提醒');

    const task = await service.add(aliceActor, '喝水', start + 60_000, null);
    await service.cancel(aliceActor, task.id);
    const tasks = await service.list(aliceActor);
    const cancelledOnly = buildInteractiveReminderList(tasks, aliceActor, service, 'zh-CN');
    expect(extractButtons(cancelledOnly)).toHaveLength(0);
    expect(literalText(cancelledOnly)).toContain('喝水');
  });

  it('attaches snooze and cancel buttons for top active reminders and preserves plain-text fallback', async () => {
    const start = Date.UTC(2026, 9, 21, 2, 0, 0);
    vi.spyOn(Date, 'now').mockReturnValue(start);
    const service = new ReminderService(createMemoryState(), { send: vi.fn(), sendTarget: vi.fn().mockResolvedValue('m1') }, config);

    await service.add(aliceActor, '喝水', start + 60_000, null);
    await service.add(aliceActor, '开会', start + 120_000, null);
    await service.add(aliceActor, '交周报', start + 180_000, null);
    await service.add(aliceActor, '第四条不放按钮', start + 240_000, null);

    const tasks = await service.list(aliceActor);
    const content = buildInteractiveReminderList(tasks, aliceActor, service, 'zh-CN');

    expect(literalText(content)).toContain('#1');
    expect(literalText(content)).toContain('#4');
    expect(literalText(content)).toContain('第四条不放按钮');

    const buttons = extractButtons(content);
    expect(buttons).toHaveLength(MAX_INTERACTIVE_REMINDERS * 2);
    expect(buttons.map(b => b.label)).toEqual([
      '#1 延后10分钟',
      '#1 取消',
      '#2 延后10分钟',
      '#2 取消',
      '#3 延后10分钟',
      '#3 取消',
    ]);
  });

  it('snoozes by 10 minutes and cancels when clicked by the owner, and rejects non-owners', async () => {
    const start = Date.UTC(2026, 9, 21, 2, 0, 0);
    vi.spyOn(Date, 'now').mockReturnValue(start);
    const service = new ReminderService(createMemoryState(), { send: vi.fn(), sendTarget: vi.fn().mockResolvedValue('m1') }, config);

    const task = await service.add(aliceActor, '站会', start + 60_000, null);
    const content = buildInteractiveReminderList(await service.list(aliceActor), aliceActor, service, 'zh-CN');
    const buttons = extractButtons(content);
    expect(buttons.map(b => b.label)).toEqual(['延后10分钟', '取消']);

    // Non-owner click must be rejected without modifying the reminder
    const bobSnooze = await buttons[0]!.onClick(bobMsg());
    expect(literalText(bobSnooze)).toContain('只能操作自己创建的提醒');
    const bobCancel = await buttons[1]!.onClick(bobMsg());
    expect(literalText(bobCancel)).toContain('只能操作自己创建的提醒');
    expect((await service.list(aliceActor))[0]!.nextRunAt).toBe(start + 60_000);
    expect((await service.list(aliceActor))[0]!.status).toBe('pending');

    // Different conversation click from same sender must also be rejected
    const otherGroup = await buttons[1]!.onClick({
      ...aliceMsg(),
      conversation: { ...target, id: 'group-2' },
    });
    expect(literalText(otherGroup)).toContain('只能操作自己创建的提醒');
    expect((await service.list(aliceActor))[0]!.status).toBe('pending');

    // Owner clicks Snooze 10m
    const snoozeReply = await buttons[0]!.onClick(aliceMsg());
    expect(literalText(snoozeReply)).toContain('已延后 10 分钟');
    expect((await service.list(aliceActor))[0]!.nextRunAt).toBe(start + 60_000 + SNOOZE_10M_MS);

    // Owner clicks Cancel
    const cancelReply = await buttons[1]!.onClick(aliceMsg());
    expect(literalText(cancelReply)).toContain('已取消提醒');
    expect((await service.list(aliceActor))[0]!.status).toBe('cancelled');

    // Clicking Snooze after cancellation reports cannotSnooze
    const snoozeAfterCancel = await buttons[0]!.onClick(aliceMsg());
    expect(literalText(snoozeAfterCancel)).toContain('无法延后');
    expect(task.id).toBeTruthy();
  });

  it('localizes button labels and replies in English and keeps reminder text literal', async () => {
    const start = Date.UTC(2026, 9, 21, 2, 0, 0);
    vi.spyOn(Date, 'now').mockReturnValue(start);
    const service = new ReminderService(createMemoryState(), { send: vi.fn(), sendTarget: vi.fn().mockResolvedValue('m1') }, config);
    const enActor: ReminderActor = { ...aliceActor, locale: 'en' };
    await service.add(enActor, TEMPLATE_PROBE, start + 60_000, null);

    const content = buildInteractiveReminderList(await service.list(enActor), enActor, service, 'en');
    const buttons = extractButtons(content);
    expect(buttons.map(b => b.label)).toEqual(['Snooze 10m', 'Cancel']);

    const nonOwner = await buttons[0]!.onClick(bobMsg('en'));
    expect(literalText(nonOwner)).toContain('only manage your own reminders');

    const snoozed = await buttons[0]!.onClick(aliceMsg('en'));
    expect(literalText(snoozed)).toContain('Snoozed by 10 minutes');

    // Ensure untrusted reminder text is never template-expanded by OutboundRenderer
    const renderedTextPart = await renderOutbound((content as unknown[])[0]);
    expect(JSON.stringify(renderedTextPart)).toContain(TEMPLATE_PROBE);
  });
});
