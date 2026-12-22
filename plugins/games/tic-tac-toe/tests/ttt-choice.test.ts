import { beforeEach, describe, expect, it, vi } from 'vitest';
import middleware from '../middlewares/ttt-choice/index.ts';
import { startBotGame } from '../src/game-flow.js';
import { channelKey, createMemoryGameServices } from '@zhin.js/game-kit';
import { createAdapterFixture } from './adapter-fixture.js';
import { createServices, type SessionServices } from '../src/session-service.js';

const replies: string[] = [];
let nextCalls = 0;
let services: SessionServices;

function makeInput(content: string, senderId = 'u1') {
  return { target: { endpoint: { adapter: 'test', id: 'default' }, kind: 'group', id: 'g1' }, conversation: { endpoint: { adapter: 'test', id: 'default' }, kind: 'group', id: 'g1' },
sender: { id: senderId, name: senderId },
content,
$reply: async (reply: unknown) => {
      replies.push(String(reply));
      return 'mid-1';
    } };
}

const adapters = createAdapterFixture();

function makeCtx(input: unknown) {
  return {
    input,
    owner: {},
    generation: 0,
    config: {},
    use: () => services,
    project: () => adapters,
  } as never;
}

const next = async () => {
  nextCalls++;
};

describe('tic-tac-toe ttt-choice middleware (digit fallback)', () => {
  beforeEach(() => {
    replies.length = 0;
    nextCalls = 0;
    services = createMemoryGameServices(['ttt_sessions', 'ttt_queue', 'ttt_moves', 'ttt_spectators'], createServices);
  });

  it('裸数字按空格编号映射落子并回复', async () => {
    const input = makeInput('1');
    await startBotGame(services, input as never);
    replies.length = 0;

    await middleware.handle(makeCtx(input), next);

    expect(nextCalls).toBe(0);
    expect(replies.length).toBe(1);
    expect(replies[0]!.length).toBeGreaterThan(0);
    const session = await services.session.getActiveForUser(
      channelKey({ target: { endpoint: { adapter: 'test', id: 'default' }, kind: 'group', id: 'g1' } }),
      'u1',
    );
    // 玩家落子后机器人应手，棋盘上至少已有玩家的 ✕
    expect(session?.move_count ?? 0).toBeGreaterThanOrEqual(1);
  });

  it('非法数字（无对应空格）放行给后续中间件', async () => {
    const input = makeInput('42');
    await startBotGame(services, input as never);
    replies.length = 0;

    await middleware.handle(makeCtx(input), next);

    expect(nextCalls).toBe(1);
    expect(replies.length).toBe(0);
  });

  it('非数字文本放行给后续中间件', async () => {
    const input = makeInput('这盘我赢定了');
    await startBotGame(services, input as never);
    replies.length = 0;

    await middleware.handle(makeCtx(input), next);

    expect(nextCalls).toBe(1);
    expect(replies.length).toBe(0);
  });

  it('没有进行中对局时放行', async () => {
    const input = makeInput('1');

    await middleware.handle(makeCtx(input), next);

    expect(nextCalls).toBe(1);
    expect(replies.length).toBe(0);
  });
});

describe('plain chat skips the session lookup', () => {
  beforeEach(() => {
    services = createMemoryGameServices(['ttt_sessions', 'ttt_queue', 'ttt_moves', 'ttt_spectators'], createServices);
    replies.length = 0;
    nextCalls = 0;
  });

  it('does not query sessions for text no choice can match', async () => {
    const lookups = [
      vi.spyOn(services.session, 'getActiveForUser'),
      vi.spyOn(services.session, 'getLatestForUser'),
      vi.spyOn(services.session, 'getActiveByChannel'),
    ];
    for (const text of ['今天天气不错', 'ping', '@bot 你好', '100']) {
      await middleware.handle(makeCtx(makeInput(text)), next);
    }
    expect(nextCalls).toBe(4);
    expect(replies).toHaveLength(0);
    for (const lookup of lookups) expect(lookup).not.toHaveBeenCalled();
  });

  it('still looks the session up for a choice text (5)', async () => {
    const lookup = vi.spyOn(services.session, 'getActiveForUser');
    await middleware.handle(makeCtx(makeInput('5')), next);
    expect(lookup).toHaveBeenCalledTimes(1);
  });
});
