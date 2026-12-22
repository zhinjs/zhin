import { outboundHostToken } from 'zhin.js';
import plugin from '../plugin.js';
import { lotteryRuntimeToken, type LotteryRuntime } from '../src/runtime-state.js';
import { fetchFucaiDraws, fetchTicaiDraws } from '../src/sync/fetch-official.js';

async function setup(send: (input: { conversation: { id: string } }) => Promise<unknown>, isEnabledFor = () => true) {
  let runtime: LotteryRuntime | undefined;
  const cleanups: (() => unknown)[] = [];
  await plugin.setup!({
    config: { get: () => ({ pushTargets: [{ adapter: 'sandbox', channelId: 'bad' }, { adapter: 'sandbox', channelId: 'good' }] }) },
    resources: {
      has: (token: unknown) => token === outboundHostToken,
      use: (token: unknown) => { if (token === outboundHostToken) return { send }; throw new Error('unavailable'); },
      provide: (token: unknown, value: LotteryRuntime) => { if (token === lotteryRuntimeToken) runtime = value; },
    },
    lifecycle: { add: (cleanup: () => unknown) => { cleanups.push(cleanup); } },
    configFor: () => ({}), isEnabledFor,
  } as never);
  return { runtime: runtime!, dispose: () => { for (const cleanup of cleanups) cleanup(); } };
}

describe('lottery push', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('continues after a failed target and reports how many were accepted', async () => {
    const send = vi.fn(async (input: { conversation: { id: string } }) => { if (input.conversation.id === 'bad') throw new Error('no such chat'); });
    const { runtime, dispose } = await setup(send);
    try {
      expect(await runtime.outbound!('report')).toBe(1);
      expect(send).toHaveBeenCalledTimes(2);
      send.mockRejectedValue(new Error('down'));
      expect(await runtime.outbound!('report')).toBe(0);
    } finally { dispose(); }
  });

  it('sends the report again once an offline account is back, and stops with the plugin', async () => {
    vi.useFakeTimers();
    const offline = () => Object.assign(new Error('offline'), { code: 'endpoint_inactive', disposition: 'not_sent' });
    const send = vi.fn(async () => {});
    send.mockRejectedValueOnce(offline());
    const { runtime, dispose } = await setup(send);
    expect(await runtime.outbound!('report')).toBe(2);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(send).toHaveBeenCalledTimes(3);
    send.mockRejectedValueOnce(offline());
    await runtime.outbound!('report');
    dispose();
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(send).toHaveBeenCalledTimes(5);
  });
});

describe('lottery switch', () => {
  it('drops a waiting report once the target was switched off', async () => {
    vi.useFakeTimers();
    let enabled = true;
    const send = vi.fn(async () => { throw Object.assign(new Error('offline'), { code: 'endpoint_inactive', disposition: 'not_sent' }); });
    const { runtime, dispose } = await setup(send, () => enabled);
    try {
      expect(await runtime.outbound!('report')).toBe(2);
      enabled = false;
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      expect(send).toHaveBeenCalledTimes(2);
    } finally { dispose(); vi.useRealTimers(); }
  });
});

describe('official draw sources', () => {
  it('bounds every request', async () => {
    const fetchImpl = vi.fn(async (_url: unknown, _init?: RequestInit) => new Response(JSON.stringify({ state: 0, result: [], success: true, value: { list: [] } })));
    await fetchFucaiDraws('ssq', 1, fetchImpl as never);
    await fetchTicaiDraws('85', 1, fetchImpl as never);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    for (const call of fetchImpl.mock.calls) expect(call[1]!.signal).toBeInstanceOf(AbortSignal);
  });
});
