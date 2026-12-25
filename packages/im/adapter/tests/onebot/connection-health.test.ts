import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createOneBotConnectionHealth, oneBotPeerRefusal, oneBotProbeError } from '../../src/onebot/index.js';

const heartbeat = (online: unknown) => ({ post_type: 'meta_event', meta_event_type: 'heartbeat', status: { online, good: true } });
const kicked = { post_type: 'notice', notice_type: 'bot_offline', user_id: 1, tag: 'KickedOffLine', message: '另一台终端登录' };
const refusedFrame = { status: 'failed', retcode: 1403, data: null, message: 'token验证失败' };

function setup(query?: () => Promise<unknown>) {
  const log = vi.fn();
  return { log, health: createOneBotConnectionHealth({ peer: 'NapCat', log, ...(query ? { query } : {}) }) };
}

describe('OneBot connection health', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('reports an open connection as closed while the account is offline', () => {
    const { health, log } = setup();
    health.connected();
    expect(health.transportState('open')).toBe('open');
    expect(health.observe(kicked)).toBe(false);
    expect(health.transportState('open')).toBe('closed');
    expect(health.issue).toMatchObject({ code: 'account_offline', message: 'QQ 已掉线，请打开 NapCat 重新登录这个账号' });
    expect(log).toHaveBeenCalledWith('warn', expect.objectContaining({ op: 'account_offline', reason: 'KickedOffLine 另一台终端登录' }));
    health.observe(heartbeat(false));
    expect(log).toHaveBeenCalledTimes(1);
    health.observe(heartbeat(true));
    expect(health.transportState('open')).toBe('open');
    expect(health.issue).toBeUndefined();
  });

  it('ignores heartbeats that carry no boolean online flag', () => {
    const { health } = setup();
    health.connected();
    health.observe(heartbeat(undefined));
    health.observe({ post_type: 'meta_event', meta_event_type: 'lifecycle', sub_type: 'connect' });
    health.observe(heartbeat(null));
    expect(health.transportState('open')).toBe('open');
  });

  it('asks for the status after connecting and keeps asking until the account is back', async () => {
    const answers = [{ online: false }, new Error('busy'), { online: true }];
    const query = vi.fn(async () => { const next = answers.shift(); if (next instanceof Error) throw next; return next; });
    const { health } = setup(query);
    health.connected();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(health.transportState('open')).toBe('closed');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(health.transportState('open')).toBe('closed');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(health.transportState('open')).toBe('open');
    await vi.advanceTimersByTimeAsync(120_000);
    expect(query).toHaveBeenCalledTimes(3);
  });

  it('drops the answer of an earlier connection and stops asking once disconnected', async () => {
    let answer!: (value: unknown) => void;
    const query = vi.fn(() => new Promise<unknown>(resolve => { answer = resolve; }));
    const { health } = setup(query);
    health.connected();
    await vi.advanceTimersByTimeAsync(3_000);
    health.disconnected();
    answer({ online: false });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(health.issue).toBeUndefined();
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('takes a message as proof that the account is back, or asks when it can', async () => {
    const plain = setup();
    plain.health.connected();
    plain.health.observe(kicked);
    plain.health.observe({ post_type: 'message' });
    expect(plain.health.transportState('open')).toBe('open');

    const query = vi.fn(async () => ({ online: false }));
    const asking = setup(query);
    asking.health.connected();
    await vi.advanceTimersByTimeAsync(3_000);
    asking.health.observe({ post_type: 'message' });
    expect(asking.health.transportState('open')).toBe('closed');
    await vi.advanceTimersByTimeAsync(3_000);
    expect(query).toHaveBeenCalledTimes(2);
    expect(asking.health.transportState('open')).toBe('closed');
  });

  it('asks about recovery at once although chat stays busy', async () => {
    let online = false;
    const { health } = setup(async () => ({ online }));
    health.connected();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(health.transportState('open')).toBe('closed');
    online = true;
    for (let at = 0; at < 6_000; at += 1_000) { health.observe({ post_type: 'message' }); await vi.advanceTimersByTimeAsync(1_000); }
    expect(health.transportState('open')).toBe('open');
  });

  it('assumes a kicked account is still offline after a reconnect until the peer says otherwise', async () => {
    const answers: Array<() => Promise<unknown>> = [async () => ({ online: true }), async () => { throw new Error('unsupported'); }];
    for (const answer of answers) {
      const { health } = setup(answer);
      health.connected(); health.observe(kicked); health.disconnected();
      expect(health.issue).toBeUndefined();
      health.connected();
      expect(health.transportState('open')).toBe('closed');
      await vi.advanceTimersByTimeAsync(3_000);
      expect(health.transportState('open')).toBe('open');
    }
  });

  it('reports the account named by the events once, and again when it changes', () => {
    const onAccount = vi.fn();
    const health = createOneBotConnectionHealth({ peer: 'NapCat', log: vi.fn(), onAccount });
    for (const self_id of [10001, '10001', 0, undefined, 20002]) health.observe({ ...heartbeat(true), self_id });
    expect(onAccount.mock.calls).toEqual([['10001'], ['20002']]);
  });

  it('keeps one steady refused state across the reconnect loop of a wrong token', () => {
    const { health, log } = setup();
    for (let round = 0; round < 3; round += 1) {
      health.connected();
      expect(health.observe(refusedFrame)).toBe(true);
      expect(health.transportState('open')).toBe('closed');
      health.disconnected();
      expect(health.transportState('reconnecting')).toBe('closed');
      expect(health.issue).toMatchObject({ code: 'peer_refused_token', category: 'auth' });
    }
    expect(log).toHaveBeenCalledTimes(1);
    health.connected();
    health.observe(heartbeat(true));
    expect(health.issue).toBeUndefined();
    expect(health.transportState('open')).toBe('open');
  });

  it('explains refused inbound peers, logs them at most every five minutes and forgets them on success', () => {
    const { health, log } = setup();
    health.refused('token_mismatch');
    health.refused('token_mismatch');
    expect(log).toHaveBeenCalledTimes(1);
    expect(health.issue).toMatchObject({ code: 'token_mismatch', category: 'auth' });
    expect(health.transportState('idle')).toBe('idle');
    vi.advanceTimersByTime(5 * 60_000);
    health.refused('token_mismatch');
    expect(log).toHaveBeenCalledTimes(2);
    health.connected();
    expect(health.issue).toBeUndefined();
    health.refused('token_missing');
    expect(health.issue).toBeUndefined();
    expect(health.transportState('open')).toBe('open');
  });

  it('tells a wrong, a missing and an unset token apart', () => {
    const request = (url: string, headers: Record<string, string> = {}) => ({ url, headers: new Headers(headers) });
    expect(oneBotPeerRefusal(undefined, request('/napcat'))).toBe('token_unset');
    expect(oneBotPeerRefusal('right', request('/napcat'))).toBe('token_missing');
    expect(oneBotPeerRefusal('right', request('/napcat?access_token=wrong'))).toBe('token_mismatch');
    expect(oneBotPeerRefusal('right', request('/napcat', { authorization: 'Bearer wrong' }))).toBe('token_mismatch');
  });
});

it.each([
  ['Unexpected server response: 401', true], ['NapCat HTTP 403: {"message":"token verify failed!"}', true],
  ['NapCat HTTP 500: 403', false], ['connect ECONNREFUSED 127.0.0.1:3000', false],
])('names a refused token in a failed identity probe (%s)', (message, refused) => {
  const cause = new Error(message), error = oneBotProbeError('NapCat', cause, false);
  if (refused) expect(error).toMatchObject({ operatorMessage: expect.stringContaining('access_token 不对') });
  else expect(error).toBe(cause);
});
