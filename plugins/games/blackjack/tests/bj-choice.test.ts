import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import middleware from '../middlewares/bj-choice/index.ts';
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

describe('blackjack bj-choice middleware (text fallback)', () => {
  beforeEach(() => {
    replies.length = 0;
    nextCalls = 0;
    services = createMemoryGameServices(['bj_sessions'], createServices);
  });

  it('数字 1 映射为要牌并回复', async () => {
    const input = makeInput('1');
    await services.createSession(input as never);

    await middleware.handle(makeCtx(input), next);

    expect(nextCalls).toBe(0);
    expect(replies.length).toBe(1);
    expect(replies[0]!.length).toBeGreaterThan(0);
  });

  it('数字 2 映射为停牌并结算回复', async () => {
    const input = makeInput('2');
    await services.createSession(input as never);

    await middleware.handle(makeCtx(input), next);

    expect(nextCalls).toBe(0);
    expect(replies.length).toBe(1);
  });

  it('终局后 payload 再来一局可重开', async () => {
    const probe = makeInput('');
    const session = await services.createSession(probe as never);
    await services.updateSession(session.id, { status: 'won' });
    const input = makeInput(`bj:${session.id}:restart`);

    await middleware.handle(makeCtx(input), next);

    expect(nextCalls).toBe(0);
    expect(replies.length).toBe(1);
    // 旧局保持已完成状态
    const old = await services.getById(session.id);
    expect(old?.status).toBe('won');
    // 新局若仍在进行，必须是新的一局；若开局即自然 21 会直接结算（此时无 active 局）
    const fresh = await services.getActiveForUser(session.channel_key, 'u1');
    if (fresh) expect(fresh.id).not.toBe(session.id);
  });

  it('终局后回复 1 可再来一局（restart 分支可达）', async () => {
    const probe = makeInput('');
    const session = await services.createSession(probe as never);
    await services.updateSession(session.id, { status: 'won' });
    const input = makeInput('1');

    await middleware.handle(makeCtx(input), next);

    expect(nextCalls).toBe(0);
    expect(replies.length).toBe(1);
    // 旧局保持已完成状态，最近一局是新局
    const old = await services.getById(session.id);
    expect(old?.status).toBe('won');
    const latest = await services.getLatestForUser(session.channel_key, 'u1');
    expect(latest).not.toBeNull();
    expect(latest!.id).not.toBe(session.id);
  });

  it('直接 payload 文本走 payload 分支', async () => {
    const probe = makeInput('');
    const session = await services.createSession(probe as never);
    const input = makeInput(`bj:${session.id}:stand`);

    await middleware.handle(makeCtx(input), next);

    expect(nextCalls).toBe(0);
    expect(replies.length).toBe(1);
  });

  it('无法映射的文本放行给后续中间件', async () => {
    const input = makeInput('今天天气不错');
    await services.createSession(input as never);

    await middleware.handle(makeCtx(input), next);

    expect(nextCalls).toBe(1);
    expect(replies.length).toBe(0);
  });
});

describe('blackjack bj-choice middleware accepts the button text (#1250)', () => {
  beforeEach(() => {
    replies.length = 0;
    nextCalls = 0;
    services = createMemoryGameServices(['bj_sessions'], createServices);
  });

  it.each(['要牌', '➕ 要牌', ' 停 牌 ', '放弃'])('「%s」 is game input: one reply, not passed on', async (text) => {
    const input = makeInput(text);
    await services.createSession(input as never);

    await middleware.handle(makeCtx(input), next);

    expect(nextCalls).toBe(0);
    expect(replies.length).toBe(1);
  });

  it('passes ordinary chat on to the next middleware', async () => {
    const input = makeInput('要牌吗？');
    await services.createSession(input as never);

    await middleware.handle(makeCtx(input), next);

    expect(nextCalls).toBe(1);
    expect(replies.length).toBe(0);
  });
});

describe('blackjack bj-choice middleware does not hijack chat (#1250 review)', () => {
  beforeEach(() => {
    replies.length = 0;
    nextCalls = 0;
    services = createMemoryGameServices(['bj_sessions'], createServices);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it.each(['再来一局', '1'])('「%s」 long after a finished game is ordinary chat', async (text) => {
    const session = await services.createSession(makeInput('') as never);
    await services.updateSession(session.id, { status: 'won' });
    const finishedAt = (await services.getById(session.id))!.updated_at;
    vi.spyOn(Date, 'now').mockReturnValue(finishedAt + 60 * 60_000);

    await middleware.handle(makeCtx(makeInput(text)), next);

    expect(nextCalls).toBe(1);
    expect(replies.length).toBe(0);
    expect((await services.getById(session.id))?.status).toBe('won');
  });

  it('another member’s 「要牌」 in the group does not drive this player’s game', async () => {
    const session = await services.createSession(makeInput('') as never);

    await middleware.handle(makeCtx(makeInput('要牌', 'u2')), next);

    expect(nextCalls).toBe(1);
    expect(replies.length).toBe(0);
    expect((await services.getById(session.id))?.status).toBe('active');
  });
});

describe('plain chat skips the session lookup', () => {
  beforeEach(() => {
    services = createMemoryGameServices(['bj_sessions'], createServices);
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

  it('still looks the session up for a choice text (再来一局)', async () => {
    const lookup = vi.spyOn(services, 'getLatestForUser');
    await middleware.handle(makeCtx(makeInput('再来一局')), next);
    expect(lookup).toHaveBeenCalledTimes(1);
  });
});
