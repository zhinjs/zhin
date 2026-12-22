import middleware from '../middlewares/keyword-reply/index.js';
import { groupSuiteRuntimeToken } from '../src/runtime-state.js';
import { createGroupSuiteRuntime, addKeyword, resolveGroupSuiteConfig } from '../src/index.js';
import { createInMemoryGroupSuiteDb } from '../src/memory-store.js';
import { keywordStore } from '../src/keyword-store.js';

const conversation = { endpoint: { adapter: 'sandbox', id: 'bot' }, kind: 'group', id: 'g1' } as const;

async function receive(content: string, commandPrefix = '') {
  const config = resolveGroupSuiteConfig({ keywordReply: true, ephemeralKeywords: true });
  const runtime = createGroupSuiteRuntime(createInMemoryGroupSuiteDb());
  addKeyword('链接', '官网', keywordStore({ conversation }, runtime));
  const next = vi.fn(async () => {}), $reply = vi.fn(async () => {});
  await middleware.handle({ input: { conversation, content, commandPrefix, sender: { id: 'u' }, metadata: {}, $reply }, config,
    has: () => false, use: (token: unknown) => { if (token === groupSuiteRuntimeToken) return runtime; throw new Error('unavailable'); } } as never, next);
  return { replied: $reply.mock.calls.length, passed: next.mock.calls.length };
}

describe('keyword auto-reply and commands', () => {
  it('answers ordinary messages', async () => {
    expect(await receive('求个链接')).toEqual({ replied: 1, passed: 0 });
    expect(await receive('求个链接', '/')).toEqual({ replied: 1, passed: 0 });
  });

  it.each([['/keyword-remove 链接', '/'], ['/translate 链接', '/'], ['@bot /keyword-remove 链接', '/'], ['keyword-remove 链接', ''], ['keyword remove 链接', ''], ['alpha keyword-add 链接 新地址', '']])(
    'lets the command %s run', async (content, prefix) => {
      expect(await receive(content, prefix)).toEqual({ replied: 0, passed: 1 });
    });
});
