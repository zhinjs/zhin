import { describe, expect, it, vi, afterEach } from 'vitest';
import { createFakePlugin, FakeClock } from '@zhin.js/testing';
import { createCapabilitySlot, rootPluginId, type RuntimeSnapshot } from 'zhin.js';
import { CommandIndex, commandFeatureId, type CommandDefinition, type CommandMessage } from 'zhin.js/command';
import plugin from '../plugin.js';
import addCommand from '../commands/ledger-add/index.js';
import weekCommand from '../commands/ledger-week/index.js';
import monthCommand from '../commands/ledger-month/index.js';
import statsCommand from '../commands/ledger-stats/index.js';
import type { LedgerConfig } from '../src/config.js';
import { ledgerServiceToken } from '../src/runtime.js';
import { LEDGER_CARD_WIDTH } from '../src/spending-card.js';

const COMMANDS: Readonly<Record<string, CommandDefinition>> = {
  'ledger-add': addCommand,
  'ledger-week': weekCommand,
  'ledger-month': monthCommand,
  'ledger-stats': statsCommand,
};

const ENDPOINT = { adapter: 'sandbox', id: 'bot' } as const;
const WEDNESDAY_10_00_SHANGHAI = Date.UTC(2026, 9, 21, 2, 0, 0);

function privateMessage(userId: string, locale: 'zh-CN' | 'en' = 'zh-CN'): CommandMessage {
  return { conversation: { endpoint: ENDPOINT, kind: 'private', id: userId }, sender: { id: userId }, content: '', locale };
}

function groupMessage(userId: string): CommandMessage {
  return { conversation: { endpoint: ENDPOINT, kind: 'group', id: 'group-1' }, sender: { id: userId }, content: '', locale: 'zh-CN' };
}

async function setup() {
  const clock = new FakeClock(WEDNESDAY_10_00_SHANGHAI);
  vi.spyOn(Date, 'now').mockImplementation(() => clock.now());
  const fake = createFakePlugin<Partial<LedgerConfig>>({
    name: 'ledger',
    clock,
    config: { timezone: 'Asia/Shanghai', reportTime: '22:00' },
    hosts: { outbound: true },
  });
  await fake.setup(plugin);
  const owner = rootPluginId();
  const slots = Object.entries(COMMANDS).map(([localName, definition]) => createCapabilitySlot({
    owner,
    feature: commandFeatureId,
    localName,
    source: `/commands/${localName}/index.ts`,
    definition,
  }));
  const service = fake.resources.use(ledgerServiceToken);
  const snapshot = {
    generation: 1,
    root: owner,
    tree: new Map([[owner, { id: owner, instanceKey: 'ledger', packageName: '@zhin.js/plugin-ledger', packageRoot: '/ledger', children: [] }]]),
    config: new Map([[owner, fake.config]]),
    resources: new Map([[owner, new Map<string, unknown>([[ledgerServiceToken.id, service]])]]),
    capabilities: new Map(slots.map((slot) => [slot.id, slot])),
    projections: new Map(),
  } satisfies RuntimeSnapshot;
  const index = new CommandIndex(slots, snapshot);
  return {
    fake,
    async dispatch(text: string, message: CommandMessage) {
      const result = await index.dispatch({ input: text, source: message });
      expect(result.status).toBe('executed');
      return result.value;
    },
  };
}

afterEach(() => { vi.restoreAllMocks(); });

describe('ledger visual spending cards', () => {
  it('renders segment.html cards for ledger-stats, ledger-month, and ledger-week in private chats with exact text fallback', async () => {
    const { fake, dispatch } = await setup();
    try {
      await dispatch('记 午饭 32.5', privateMessage('alice'));
      await dispatch('记 咖啡 17.5', privateMessage('alice'));

      for (const cmd of ['分类统计', '本月消费', '本周消费']) {
        const value = await dispatch(cmd, privateMessage('alice')) as {
          type: string;
          data: { html: string; text: string; width: number; fileName: string };
        };
        expect(value.type).toBe('html');
        expect(value.data.width).toBe(LEDGER_CARD_WIDTH);
        expect(value.data.fileName).toBe('ledger-stats.png');
        expect(value.data.html).toContain('¥50.00');
        expect(value.data.html).toContain('午饭');
        expect(value.data.html).toContain('咖啡');
        expect(value.data.html).toContain('65.0%');
        expect(value.data.html).toContain('35.0%');
        expect(value.data.text).toContain('午饭');
        expect(value.data.text).toContain('¥50.00');
      }
    } finally {
      await fake.dispose();
    }
  });

  it('returns plain text without HTML card when there are no entries', async () => {
    const { fake, dispatch } = await setup();
    try {
      const stats = await dispatch('分类统计', privateMessage('alice'));
      expect(typeof stats).toBe('string');
      expect(stats).toContain('没有可统计的记账');

      const month = await dispatch('本月消费', privateMessage('alice'));
      expect(typeof month).toBe('string');
      expect(month).toContain('还没有记账');
    } finally {
      await fake.dispose();
    }
  });

  it('preserves group privacy by never returning an unmasked HTML card to a group chat', async () => {
    const { fake, dispatch } = await setup();
    try {
      await dispatch('记 午饭 48', groupMessage('alice'));
      const reply = await dispatch('分类统计', groupMessage('alice'));
      expect(typeof reply).toBe('string');
      expect(reply).toBe('🔒 分类统计已私信发送给你');
    } finally {
      await fake.dispose();
    }
  });

  it('renders localized English spending cards and escapes HTML in category names', async () => {
    const { fake, dispatch } = await setup();
    try {
      await dispatch('ledger-add <b>Tea</b> 12', privateMessage('alice', 'en'));
      const value = await dispatch('ledger-stats month', privateMessage('alice', 'en')) as {
        type: string;
        data: { html: string; text: string; width: number; fileName: string };
      };
      expect(value.type).toBe('html');
      expect(value.data.html).toContain('Category statistics');
      expect(value.data.html).toContain('By Category');
      expect(value.data.html).toContain('&lt;b&gt;Tea&lt;/b&gt;');
      expect(value.data.html).not.toContain('<b>Tea</b>');
      expect(value.data.text).toContain('¥12.00');
    } finally {
      await fake.dispose();
    }
  });
});
