import { describe, expect, it, vi } from 'vitest';

vi.mock('zhin.js', () => ({
  sleep: vi.fn(async () => undefined),
}));

import { runTelegramPollLoop } from '../src/polling.js';
import type { TelegramUpdate } from '../src/protocol.js';

describe('Telegram long-polling poison-pill protection', () => {
  it('skips a persistently failing update after 3 attempts and continues delivering subsequent updates', async () => {
    const ac = new AbortController();
    let offset = 1;
    const processed: number[] = [];

    const poison: TelegramUpdate = { update_id: 10 };
    const good: TelegramUpdate = { update_id: 11 };

    const host = {
      allowedUpdates: ['message'],
      callApi: vi.fn(async () => {
        if (offset <= 10) return [poison, good];
        if (offset === 11) return [good];
        ac.abort();
        return [];
      }),
      getUpdateOffset: () => offset,
      setUpdateOffset: (next: number) => { offset = next; },
      handleUpdate: vi.fn(async (u: TelegramUpdate) => {
        if (u.update_id === 10) throw new Error('malformed payload');
        processed.push(u.update_id);
        ac.abort();
      }),
    };

    await runTelegramPollLoop(host, ac.signal);
    expect(processed).toEqual([11]);
    expect(offset).toBe(12);
  });
});
