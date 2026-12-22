import { beforeEach, describe, expect, it, vi } from 'vitest';
import middleware from '../middlewares/rps-choice/index.ts';
import { createMemoryGameServices } from '@zhin.js/plugin-game-hub/kit';
import { createServices, type SessionService } from '../src/session-service.js';

const replies: string[] = [];
let nextCalls = 0;
let services: SessionService;

function makeInput(content: string, senderId = 'u1') {
  return { target: { endpoint: { adapter: 'test', id: 'default' }, kind: 'group', id: 'g1' }, conversation: { endpoint: { adapter: 'test', id: 'default' }, kind: 'group', id: 'g1' },
sender: { id: senderId, name: senderId },
content,
$reply: async (reply: unknown) => {
      replies.push(String(reply));
      return 'mid-1';
    } };
}

function makeCtx(input: unknown) {
  return {
    input,
    owner: {},
    generation: 0,
    config: {},
    use: () => services,
  } as never;
}

const next = async () => {
  nextCalls++;
};

describe('rps rps-choice middleware (text fallback)', () => {
  beforeEach(() => {
    replies.length = 0;
    nextCalls = 0;
    services = createMemoryGameServices(['rps_sessions'], createServices);
  });

  it('数字 1 映射为石头并回复', async () => {
    const input = makeInput('1');
    await services.createSession(input as never);

    await middleware.handle(makeCtx(input), next);

    expect(nextCalls).toBe(0);
    expect(replies.length).toBe(1);
    expect(replies[0]!.length).toBeGreaterThan(0);
  });

  it('数字 3 映射为剪刀并回复', async () => {
    const input = makeInput('3');
    await services.createSession(input as never);

    await middleware.handle(makeCtx(input), next);

    expect(nextCalls).toBe(0);
    expect(replies.length).toBe(1);
  });

  it('无法映射的文本放行给后续中间件', async () => {
    const input = makeInput('出个锤子');
    await services.createSession(input as never);

    await middleware.handle(makeCtx(input), next);

    expect(nextCalls).toBe(1);
    expect(replies.length).toBe(0);
  });
});

describe('plain chat skips the session lookup', () => {
  beforeEach(() => {
    services = createMemoryGameServices(['rps_sessions'], createServices);
    replies.length = 0;
    nextCalls = 0;
  });

  it('does not query sessions for text no choice can match', async () => {
    const lookups = [
      vi.spyOn(services, 'getActiveForUser'),
      vi.spyOn(services, 'getLatestForUser'),
      vi.spyOn(services, 'getActiveByChannel'),
    ];
    for (const text of ['今天天气不错', 'ping', '@bot 你好', '100']) {
      await middleware.handle(makeCtx(makeInput(text)), next);
    }
    expect(nextCalls).toBe(4);
    expect(replies).toHaveLength(0);
    for (const lookup of lookups) expect(lookup).not.toHaveBeenCalled();
  });

  it('still looks the session up for a choice text (石头)', async () => {
    const lookup = vi.spyOn(services, 'getActiveForUser');
    await middleware.handle(makeCtx(makeInput('石头')), next);
    expect(lookup).toHaveBeenCalledTimes(1);
  });
});
