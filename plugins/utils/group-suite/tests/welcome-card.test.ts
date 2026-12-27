import { describe, expect, it } from 'vitest';
import { outboundMessageToken } from '@zhin.js/core/runtime';
import welcome from '../handlers/welcome/index.js';
import { CARD_WIDTH, cardThemeFor } from '../src/card-layout.js';
import { DEFAULT_GROUP_SUITE_CONFIG, groupSuiteConfigStore, type GroupSuiteConfigResolver } from '../src/config.js';
import { buildWelcomeHtml, renderWelcomeTextForCard } from '../src/welcome-card.js';
import { createGroupSuiteRuntime, groupSuiteRuntimeStore } from '../src/runtime-state.js';
import { createInMemoryGroupSuiteDb } from '../src/memory-store.js';

describe('group-suite visual welcome card', () => {
  it('defaults welcomeCard to false', () => {
    expect(DEFAULT_GROUP_SUITE_CONFIG.welcomeCard).toBe(false);
  });

  it('renders welcome text in a single pass without expanding template syntax inside member names', () => {
    expect(renderWelcomeTextForCard('欢迎 ${sender.name} (${sender.id})', { id: 'u42', name: 'Alice' }))
      .toBe('欢迎 Alice (u42)');
    expect(renderWelcomeTextForCard('欢迎 ${sender.name}', { id: 'u42', name: '${sender.id}' }))
      .toBe('欢迎 ${sender.id}');
    expect(renderWelcomeTextForCard('欢迎 ${sender.name}', { id: 'u42' }))
      .toBe('欢迎 u42');
  });

  it('builds themed HTML with member name, message, avatar and locale', async () => {
    const htmlZh = await buildWelcomeHtml(
      { memberName: '小明', memberId: 'u1', message: '欢迎加入本群，先签到吧！' },
      'data:image/png;base64,AAAA',
      'zh-CN',
      'cyber-neon',
    );
    expect(htmlZh).toContain('小明');
    expect(htmlZh).toContain('欢迎加入本群');
    expect(htmlZh).toContain('data:image/png;base64,AAAA');
    expect(htmlZh).toContain(cardThemeFor('cyber-neon').palette.canvas);

    const htmlEn = await buildWelcomeHtml(
      { memberName: 'Bob', memberId: 'u2', message: 'Welcome aboard!' },
      undefined,
      'en',
      'aurora',
    );
    expect(htmlEn).toContain('Bob');
    expect(htmlEn).toContain('Welcome to the group');
    expect(htmlEn).toContain('Welcome aboard!');
  });

  it('sends visual welcome card + quick check-in button when welcomeCard is true', async () => {
    const sent: Array<{ content: unknown; incoming: unknown }> = [];
    const runtime = createGroupSuiteRuntime(createInMemoryGroupSuiteDb());
    const resolver: GroupSuiteConfigResolver = {
      configFor: () => ({
        welcomeMessage: '欢迎 ${sender.name} 加入！',
        welcomeCard: true,
        cardSkin: 'sakura',
      }),
    };
    const self = {
      config: {},
      owner: { id: 'owner' },
      has: (token: unknown) => token === groupSuiteConfigStore || token === groupSuiteRuntimeStore,
      use: (token: unknown) => {
        if (token === groupSuiteConfigStore) return resolver;
        if (token === groupSuiteRuntimeStore) return runtime;
        if (token === outboundMessageToken) {
          return {
            send: async (input: { content: unknown; incoming: unknown }) => {
              sent.push({ content: input.content, incoming: input.incoming });
              return { status: 'sent' };
            },
          };
        }
        return undefined;
      },
    };

    await (welcome.handle as (this: unknown, input: unknown) => Promise<void>).call(self, {
      payload: {
        name: 'notice.group.member_increase',
        conversation: { endpoint: { adapter: 'sandbox', id: 'bot' }, kind: 'group', id: 'g1' },
        target: { id: 'u9', name: 'Carol' },
        timestamp: 100,
      },
    });

    expect(sent).toHaveLength(1);
    const content = sent[0]!.content;
    expect(Array.isArray(content)).toBe(true);
    const [htmlSeg, button] = content as [
      { type: string; data: { html: string; text: string; width: number; backgroundColor: string; fileName: string } },
      { type: string; props: { label: string; style: string; onClick: (msg: unknown) => Promise<unknown> } },
    ];
    expect(htmlSeg.type).toBe('html');
    expect(htmlSeg.data.text).toBe('欢迎 Carol 加入！');
    expect(htmlSeg.data.html).toContain('Carol');
    expect(htmlSeg.data.width).toBe(CARD_WIDTH);
    expect(htmlSeg.data.backgroundColor).toBe(cardThemeFor('sakura').palette.canvas);
    expect(htmlSeg.data.fileName).toBe('welcome.png');

    expect(button.type).toBe('button');
    expect(button.props.label).toBe('📅 立即签到');
    // Clicking the button invokes checkIn and returns a check-in HTML card
    const clickResult = await button.props.onClick({
      conversation: { endpoint: { adapter: 'sandbox', id: 'bot' }, kind: 'group', id: 'g1' },
      sender: { id: 'u9', name: 'Carol' },
      locale: 'zh-CN',
    }) as { type: string; data: { html: string; text: string; fileName: string } };
    expect(clickResult.type).toBe('html');
    expect(clickResult.data.fileName).toBe('checkin.png');
    expect(clickResult.data.text).toContain('签到成功');
    expect(clickResult.data.html).toContain('Carol');
  });

  it('keeps plain-text behavior when welcomeCard is false (default) or on member_decrease', async () => {
    const sent: unknown[] = [];
    const self = {
      config: { welcomeMessage: '欢迎 ${sender.name}', leaveMessage: '再见 ${sender.name}', welcomeCard: false },
      owner: { id: 'owner' },
      has: () => false,
      use: (token: unknown) => token === outboundMessageToken
        ? { send: async (input: { content: unknown }) => { sent.push(input.content); return { status: 'sent' }; } }
        : undefined,
    };
    await (welcome.handle as (this: unknown, input: unknown) => Promise<void>).call(self, {
      payload: {
        name: 'notice.group.member_increase',
        conversation: { endpoint: { adapter: 'sandbox', id: 'bot' }, kind: 'group', id: 'g1' },
        target: { id: 'u1', name: 'Dan' },
        timestamp: 1,
      },
    });
    await (welcome.handle as (this: unknown, input: unknown) => Promise<void>).call(self, {
      payload: {
        name: 'notice.group.member_decrease',
        conversation: { endpoint: { adapter: 'sandbox', id: 'bot' }, kind: 'group', id: 'g1' },
        target: { id: 'u1', name: 'Dan' },
        timestamp: 2,
      },
    });
    expect(sent).toEqual([
      { type: 'text', data: { text: '欢迎 ${sender.name}' } },
      { type: 'text', data: { text: '再见 ${sender.name}' } },
    ]);
  });
});
