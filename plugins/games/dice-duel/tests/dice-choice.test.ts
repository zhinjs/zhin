import { beforeEach, describe, expect, it, vi } from 'vitest';
import middleware from '../middlewares/dice-choice/index.ts';
import { createMemoryGameServices } from '@zhin.js/plugin-game-hub/kit';
import { handleChoice } from '../src/game-flow.js';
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

describe('dice-duel dice-choice middleware (text fallback)', () => {
  beforeEach(() => {
    replies.length = 0;
    nextCalls = 0;
    services = createMemoryGameServices(['dice_sessions'], createServices);
  });

  it('数字 1 映射为掷骰并回复', async () => {
    const input = makeInput('1');
    await services.createSession(input as never);

    await middleware.handle(makeCtx(input), next);

    expect(nextCalls).toBe(0);
    expect(replies.length).toBe(1);
    expect(replies[0]!.length).toBeGreaterThan(0);
  });

  it('无法映射的文本放行给后续中间件', async () => {
    const input = makeInput('随便聊聊');
    await services.createSession(input as never);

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

  it('数字 2 与 放弃 映射为 quit 并中止对局而非掷骰', async () => {
    for (const text of ['2', '放弃']) {
      replies.length = 0;
      nextCalls = 0;
      const input = makeInput(text);
      const session = await services.createSession(input as never);

      await middleware.handle(makeCtx(input), next);

      expect(nextCalls).toBe(0);
      expect(replies.length).toBe(1);
      const updated = (await services.getById(session.id))!;
      expect(updated.status).toBe('aborted');
      expect(updated.round).toBe(0);
    }
  });

  it('终局 restart 保留已完成对局状态，进行中 restart 才置为 aborted', async () => {
    const input = makeInput('1');
    const won = await services.createSession(input as never);
    await services.updateSession(won.id, { status: 'won', player_wins: 2 });

    await handleChoice(services, input as never, won.id, 'restart');
    expect((await services.getById(won.id))!.status).toBe('won');

    const active = (await services.getActiveForUser(won.channel_key, 'u1'))!;
    expect(active.id).not.toBe(won.id);
    await handleChoice(services, input as never, active.id, 'restart');
    expect((await services.getById(active.id))!.status).toBe('aborted');
  });
});

describe('plain chat skips the session lookup', () => {
  beforeEach(() => {
    services = createMemoryGameServices(['dice_sessions'], createServices);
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

  it('still looks the session up for a choice text (掷骰)', async () => {
    const lookup = vi.spyOn(services, 'getActiveForUser');
    await middleware.handle(makeCtx(makeInput('掷骰')), next);
    expect(lookup).toHaveBeenCalledTimes(1);
  });
});
