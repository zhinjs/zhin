import { describe, expect, it } from 'vitest';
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
  it.each(['1. 北京', '**1、** 北京', '(1) 北京', '【1】北京', '① 北京', '1️⃣ 北京', '1 - 北京', '| 1 | 北京 |', '请选择：\n > 1) 北京'])(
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

  it('means the newest bot of a shared group, and leaves a mention or a quote to normal routing', () => {
    const router = routerWith('a', 'b');
    const claims = (bot: string, sender = 'alice', segments?: { type: string; data: Record<string, unknown> }[]) =>
      router.resolvesLiveFallback(at(bot), 1, { content: '1', ...(segments ? { segments } : {}) }, undefined, sender);
    expect([pick(router, 'a'), pick(router, 'b')]).toEqual([undefined, '/reset']);
    expect([claims('a'), claims('b'), claims('b', 'bob')]).toEqual([false, true, false]);
    expect(claims('b', 'alice', [{ type: 'mention', data: { target: 'a' } }, { type: 'text', data: { text: '1' } }])).toBe(false);
  });
});
