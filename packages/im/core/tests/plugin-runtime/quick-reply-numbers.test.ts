import { describe, expect, it, vi } from 'vitest';
import { Message } from '../../src/plugin-runtime/im/index.js';
import { RuntimeInteractiveRouter } from '../../src/plugin-runtime/im/interactive-router.js';

const at = (id: string) => ({ endpoint: { adapter: 'test', id }, kind: 'group' as const, id: 'room' });
const quickReplies = { payloads: new Set(['/reset', 'go on']), askedBy: 'alice' };

function routerWith(...bots: string[]) {
  const router = new RuntimeInteractiveRouter({ numberingScope: 'conversation' });
  for (const bot of bots) router.rememberFallback(at(bot), 1, { 1: '/reset', 2: 'go on' }, { quickReplies });
  return router;
}
const pick = (router: RuntimeInteractiveRouter, bot: string, content = '1') => router.resolveQuickReply(
  new Message({ conversation: at(bot), content, sender: { id: 'alice' } }, { generation: 1, reply: async () => ({ status: 'sent' }) }));

describe('quick reply numbers', () => {
  it.each(['1. 北京', '**1、** 北京', '(1) 北京', '【1】北京', '① 北京', '1️⃣ 北京', '1 - 北京', '1、3天行程', '1)2024', '| 1 | 北京 |', '请选择：\n > 1) 北京'])(
    'gives the number up to the list %j', text => {
      const router = routerWith('a');
      router.releaseQuickReplyNumbers(at('a'), [{ type: 'markdown', data: { content: text } }]);
      expect(pick(router, 'a')).toBeUndefined();
      expect(pick(router, 'a', '2')).toBe('go on');
    });

  it.each(['1:30 开会', '1.5 倍', '1 分钟后见', '一共 1. 5 个', '10. 天津'])('keeps the number after %j', text => {
    const router = routerWith('a');
    router.releaseQuickReplyNumbers(at('a'), text);
    expect(pick(router, 'a')).toBe('/reset');
  });

  it('reads a long run of blank lines in linear time', () => {
    const router = routerWith('a');
    const started = performance.now();
    router.releaseQuickReplyNumbers(at('a'), '\n'.repeat(200_000));
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('goes by the typed number when two keyboards offer the same text', () => {
    const router = routerWith('a');
    router.rememberFallback(at('a'), 1, { 1: 'go on' }, { quickReplies: { payloads: new Set(['go on']), askedBy: 'bob' } });
    const claims = (content: string, sender: string) => router.resolvesLiveFallback(at('a'), 1, { content }, undefined, sender);
    expect([claims('2', 'alice'), claims('2', 'bob'), claims('3', 'alice'), claims('3', 'bob')]).toEqual([true, false, false, true]);
  });

  it('reads the number next to a mention whose display name has spaces', () => {
    const message = new Message({ conversation: at('a'), content: '@My Bot 1', sender: { id: 'bob' },
      segments: [{ type: 'mention', data: { target: 'bot' } }, { type: 'text', data: { text: ' 1' } }] },
    { generation: 1, reply: async () => ({ status: 'sent' }) });
    expect(routerWith('a').resolveQuickReply(message, undefined, true)).toBe('/reset');
  });

  it('means the newest bot of a shared group, and leaves a mention or a quote to normal routing', () => {
    const router = routerWith('a', 'b');
    const claims = (bot: string, sender = 'alice', segments?: { type: string; data: Record<string, unknown> }[]) =>
      router.resolvesLiveFallback(at(bot), 1, { content: '1', ...(segments ? { segments } : {}) }, undefined, sender);
    expect([pick(router, 'a'), pick(router, 'b')]).toEqual([undefined, '/reset']);
    expect([claims('a'), claims('b'), claims('b', 'bob')]).toEqual([false, true, false]);
    expect(claims('b', 'alice', [{ type: 'mention', data: { target: 'a' } }, { type: 'text', data: { text: '1' } }])).toBe(false);
  });

  it('hands a number to a later card with own numbers, for the person that card answers', () => {
    const router = routerWith('a');
    router.rememberOwnNumbers(at('a'), ['1'], 'rps:s1', 'bob');
    expect(pick(router, 'a')).toBe('/reset');
    router.rememberOwnNumbers(at('a'), ['1'], 'rps:s2', 'alice');
    expect(pick(router, 'a')).toBeUndefined();
    expect(pick(router, 'a', '2')).toBe('go on');
  });

  it('keeps the numbers of a card until its own game ends or its own hour is over', () => {
    const router = new RuntimeInteractiveRouter({ numberingScope: 'conversation', fallbackTtlMs: 1000 });
    const now = vi.spyOn(Date, 'now').mockReturnValue(0);
    try {
      router.rememberOwnNumbers(at('a'), ['1'], 'ttt:s1', 'alice');
      router.rememberOwnNumbers(at('b'), ['2'], 'rps:s2', 'alice');
      // Somebody else's move ended the first game; the other bot's game goes on.
      router.rememberOwnNumbers(at('a'), [], 'ttt:s1', 'bob');
      const live = (number: string) => router.ownNumberShownSince(at('a'), number, 0);
      expect([live('1'), live('2')]).toEqual([false, true]);
      now.mockReturnValue(900);
      router.rememberOwnNumbers(at('a'), ['3'], 'bj:s3', 'carol');
      now.mockReturnValue(1100);
      expect([live('2'), live('3')]).toEqual([false, true]);
    } finally { now.mockRestore(); }
  });
});
