import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DeliveryRetryQueue, isOfflineDeliveryError } from '../src/index.js';

function failure(code: string, disposition: string): Error {
  return Object.assign(new Error(`${code}/${disposition}`), { code, disposition });
}
const offline = () => failure('endpoint_disconnected', 'not_sent');

describe('isOfflineDeliveryError', () => {
  it('accepts only confirmed-not-sent failures of an offline account', () => {
    for (const code of ['endpoint_inactive', 'endpoint_disconnected', 'generation_not_admitted', 'not_online']) {
      expect(isOfflineDeliveryError(failure(code, 'not_sent'))).toBe(true);
      expect(isOfflineDeliveryError(failure(code, 'unknown'))).toBe(false);
    }
    expect(isOfflineDeliveryError(failure('unsupported_operation', 'not_sent'))).toBe(false);
    expect(isOfflineDeliveryError(new Error('endpoint_disconnected'))).toBe(false);
    expect(isOfflineDeliveryError({ code: 'endpoint_disconnected', disposition: 'not_sent' })).toBe(false);
  });
});

describe('DeliveryRetryQueue', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('reports a normal send and keeps nothing', async () => {
    const queue = new DeliveryRetryQueue({ name: 'test' });
    const send = vi.fn(async () => 'id');
    await expect(queue.deliver({ key: 'a', send })).resolves.toBe('sent');
    expect(queue.pending).toBe(0);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('delivers waiting messages of one conversation in order once the account is back', async () => {
    const queue = new DeliveryRetryQueue({ name: 'test' });
    let online = false;
    const delivered: string[] = [];
    const send = (text: string) => vi.fn(async () => { if (!online) throw offline(); delivered.push(text); });
    const first = send('first'), second = send('second');
    await expect(queue.deliver({ key: 'a', send: first })).resolves.toBe('queued');
    await vi.advanceTimersByTimeAsync(15_000);
    expect(first).toHaveBeenCalledTimes(2);
    online = true;
    // The account is back but `first` still waits, so `second` must not overtake it.
    await expect(queue.deliver({ key: 'a', send: second })).resolves.toBe('queued');
    expect(second).not.toHaveBeenCalled();
    await expect(queue.deliver({ key: 'b', send: send('other') })).resolves.toBe('sent');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(delivered).toEqual(['other', 'first', 'second']);
    expect(queue.pending).toBe(0);
    await expect(queue.deliver({ key: 'a', send: send('third') })).resolves.toBe('sent');
  });

  it('rejects any other failure without a retry', async () => {
    const queue = new DeliveryRetryQueue({ name: 'test' });
    for (const error of [failure('endpoint_disconnected', 'unknown'), failure('unsupported_operation', 'not_sent'), new Error('x')]) {
      const send = vi.fn(async () => { throw error; });
      await expect(queue.deliver({ key: 'a', send })).rejects.toBe(error);
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      expect(send).toHaveBeenCalledTimes(1);
    }
    expect(queue.pending).toBe(0);
  });

  it('never repeats a waiting message whose retry ended with an unknown outcome', async () => {
    const queue = new DeliveryRetryQueue({ name: 'test' });
    const send = vi.fn(async () => { throw offline(); });
    send.mockRejectedValueOnce(offline()).mockRejectedValueOnce(failure('timeout', 'unknown'));
    await queue.deliver({ key: 'a', send });
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(send).toHaveBeenCalledTimes(2);
    expect(queue.pending).toBe(0);
  });

  it('gives up after the window', async () => {
    const queue = new DeliveryRetryQueue({ name: 'test', windowMs: 60_000 });
    const send = vi.fn(async () => { throw offline(); });
    await queue.deliver({ key: 'a', send });
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(queue.pending).toBe(0);
    // Now, +15 s, +45 s.
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('never sends after the window or the message\'s own expiry, even when the account is back', async () => {
    const queue = new DeliveryRetryQueue({ name: 'test' });
    const start = Date.now();
    const late = vi.fn(async () => {}), short = vi.fn(async () => {});
    late.mockImplementation(async () => { if (Date.now() - start < 30 * 60_000) throw offline(); });
    short.mockImplementation(async () => { if (Date.now() - start < 20_000) throw offline(); });
    await queue.deliver({ key: 'a', send: late });
    await queue.deliver({ key: 'b', send: short, expiresAt: start + 20_000 });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(short).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    const attempts = late.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(late).toHaveBeenCalledTimes(attempts);
    expect(late.mock.results.every(result => result.type === 'return')).toBe(true);
    await Promise.allSettled(late.mock.results.map(result => result.value)).then(results => expect(results.every(result => result.status === 'rejected')).toBe(true));
    expect(queue.pending).toBe(0);
  });

  it('drops a waiting message that is no longer wanted and goes on with the next one', async () => {
    const queue = new DeliveryRetryQueue({ name: 'test' });
    const gone = vi.fn(async () => {}), broken = vi.fn(async () => {}), kept = vi.fn(async () => {});
    gone.mockRejectedValueOnce(offline());
    await queue.deliver({ key: 'a', send: gone, isCurrent: async () => false });
    await queue.deliver({ key: 'a', send: broken, isCurrent: vi.fn(() => true).mockImplementationOnce(() => { throw new Error('database down'); }) });
    await queue.deliver({ key: 'a', send: kept, isCurrent: () => true });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(gone).toHaveBeenCalledTimes(1);
    // The check itself failed: undecided, so it stays and is asked again.
    expect(broken).not.toHaveBeenCalled();
    expect(queue.pending).toBe(2);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(broken).toHaveBeenCalledTimes(1);
    expect(kept).toHaveBeenCalledTimes(1);
    expect(queue.pending).toBe(0);
  });

  it('is bounded and rejects with the offline error when full', async () => {
    const queue = new DeliveryRetryQueue({ name: 'test', maxPending: 1 });
    const send = async () => { throw offline(); };
    await expect(queue.deliver({ key: 'a', send })).resolves.toBe('queued');
    await expect(queue.deliver({ key: 'a', send })).rejects.toThrow('endpoint_disconnected');
    await expect(queue.deliver({ key: 'b', send })).rejects.toThrow('endpoint_disconnected');
    expect(queue.pending).toBe(1);
  });

  it('drops everything on stop, also while a retry is in flight', async () => {
    const queue = new DeliveryRetryQueue({ name: 'test' });
    let finish!: () => void;
    const send = vi.fn(async () => {});
    send.mockRejectedValueOnce(offline()).mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    const later = vi.fn(async () => {});
    await queue.deliver({ key: 'a', send });
    await queue.deliver({ key: 'a', send: later });
    await vi.advanceTimersByTimeAsync(15_000);
    queue.stop();
    finish();
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(later).not.toHaveBeenCalled();
    expect(queue.pending).toBe(0);
    await expect(queue.deliver({ key: 'a', send: async () => { throw offline(); } })).rejects.toThrow('endpoint_disconnected');
  });
});
