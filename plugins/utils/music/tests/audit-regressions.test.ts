import { describe, expect, it, vi } from 'vitest';
import type { ConversationRef } from '@zhin.js/im-contract';
import selectionMiddleware from '../middlewares/music-selection/index.js';
import { MusicSearchSessions, sessionKey } from '../src/session.js';
import { QrLoginRuntime, type QrLoginProvider, type QrPollResult } from '../src/login/index.js';
import { CredentialStore, createInMemoryCredentialDb } from '../src/credential-store.js';

const conversation: ConversationRef = {
  endpoint: { adapter: 'sandbox', id: 'bot' },
  kind: 'group',
  id: 'g1',
};

describe('music-selection middleware numeric guard', () => {
  it('passes through ordinary chat starting with digits instead of hijacking selection', async () => {
    const sessions = new MusicSearchSessions();
    const key = sessionKey(conversation, 'u1');
    sessions.set(key, {
      keyword: 'test',
      locale: 'zh-CN',
      results: [
        { id: 's1', title: 'Song 1', artist: 'A', source: 'qq', url: '' },
        { id: 's2', title: 'Song 2', artist: 'B', source: 'qq', url: '' },
      ],
    });
    const getDetail = vi.fn(async (id: string) => ({ id, title: id, source: 'qq', url: 'https://example.invalid' }));
    const runtime = { sessions, services: { qq: { getDetail } } };

    for (const content of ['1 首歌', '2点见', '1.5', '1a']) {
      const next = vi.fn();
      const input = { conversation, content, sender: { id: 'u1' }, $reply: vi.fn(async () => {}) };
      await selectionMiddleware.handle({ use: () => runtime, input } as never, next);
      expect(next).toHaveBeenCalledOnce();
      expect(input.$reply).not.toHaveBeenCalled();
      expect(getDetail).not.toHaveBeenCalled();
      expect(sessions.get(key)).toBeDefined();
    }

    const selectNext = vi.fn();
    const selectInput = { conversation, content: '2', sender: { id: 'u1' }, $reply: vi.fn(async () => {}) };
    await selectionMiddleware.handle({ use: () => runtime, input: selectInput } as never, selectNext);
    expect(selectNext).not.toHaveBeenCalled();
    expect(getDetail).toHaveBeenCalledExactlyOnceWith('s2');
    expect(sessions.get(key)).toBeUndefined();
  });
});

describe('QrLoginRuntime.poll race safety', () => {
  it('does not delete a newer login session when an older poll exits', async () => {
    const credentials = new CredentialStore(createInMemoryCredentialDb());
    const resolvers: Array<(res: QrPollResult) => void> = [];
    const rejecters: Array<(err: Error) => void> = [];
    const provider: QrLoginProvider = {
      createQr: vi.fn(async () => ({ imageSegment: { type: 'image', data: {} }, pollData: {} })),
      pollQr: vi.fn(
        () =>
          new Promise<QrPollResult>((resolve, reject) => {
            resolvers.push(resolve);
            rejecters.push(reject);
          }),
      ),
    };
    const logins = new QrLoginRuntime(credentials, { qq: provider, netease: provider }, Date.now, async () => {});
    const key = 'login:same-user';

    // 1. Old poll returns expired after a new session starts.
    await logins.start('qq', key, 'zh-CN');
    const firstPoll = logins.poll(key, async () => {});
    await vi.waitFor(() => expect(resolvers).toHaveLength(1));

    await logins.start('qq', key, 'en');
    const secondSession = logins.get(key);
    expect(secondSession?.locale).toBe('en');

    resolvers[0]!({ status: 'expired', message: 'expired' });
    await firstPoll;
    expect(logins.get(key)).toBe(secondSession);

    // 2. Old poll throws after an even newer session starts.
    const secondPoll = logins.poll(key, async () => {});
    await vi.waitFor(() => expect(rejecters).toHaveLength(2));

    await logins.start('netease', key, 'zh-CN');
    const thirdSession = logins.get(key);
    expect(thirdSession?.source).toBe('netease');

    rejecters[1]!(new Error('network blip'));
    await secondPoll;
    expect(logins.get(key)).toBe(thirdSession);
  });
});
