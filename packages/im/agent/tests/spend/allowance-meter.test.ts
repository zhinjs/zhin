import { ProviderBudgetError, type InferenceMeter, type InferenceMeterCall } from '@zhin.js/ai/provider';
import { meterTurnAllowance } from '../../src/spend/allowance-meter.js';
import { TurnAllowance, runWithTurnAllowance } from '../../src/turn/turn-allowance.js';

const call = (maxOutputTokens = 100): InferenceMeterCall => ({
  context: { rootId: 'r', hostOwnerId: 'host', ownerId: 'host', operationId: 'o' },
  binding: { profile: { parameters: { maxOutputTokens } }, model: { id: 'm' } } as never,
  request: { kind: 'language', request: { context: { systemPrompt: '', messages: [] } } },
});
const answered = (input: number, output: number) => ({ kind: 'answered' as const, usage: { input, output, cacheRead: 0, cacheWrite: 0 } });
const none: InferenceMeter = { begin: async () => undefined };

describe('turn allowance meter', () => {
  it('sets requests aside before they are sent, so parallel ones cannot pass the budget together', async () => {
    const allowance = new TurnAllowance({ tokens: 250 });
    const meter = meterTurnAllowance(none);
    await runWithTurnAllowance(allowance, async () => {
      const results = await Promise.allSettled([meter.begin(call()), meter.begin(call()), meter.begin(call())]);
      expect(results.map(result => result.status)).toEqual(['fulfilled', 'fulfilled', 'rejected']);
      expect((results[2] as PromiseRejectedResult).reason).toMatchObject({ name: 'ProviderBudgetError', reason: 'turn-tokens' });
      expect(allowance.refused).toBe('tokens');
      await (results[0] as PromiseFulfilledResult<Awaited<ReturnType<InferenceMeter['begin']>>>).value!.settle(answered(5, 5));
      expect(await meter.begin(call())).toBeDefined();
      expect(allowance.refused).toBeUndefined();
    });
  });

  it('gives a request back when it was never sent or `ai.budget` refused it, and settles both ledgers otherwise', async () => {
    const allowance = new TurnAllowance({ modelCalls: 1 });
    const settle = vi.fn(async () => undefined);
    const begin = vi.fn<InferenceMeter['begin']>(async () => ({ settle }));
    const meter = meterTurnAllowance({ begin });
    await runWithTurnAllowance(allowance, async () => {
      begin.mockRejectedValueOnce(new ProviderBudgetError('total-cost'));
      await expect(meter.begin(call())).rejects.toMatchObject({ reason: 'total-cost' });
      await (await meter.begin(call()))!.settle({ kind: 'rejected' });
      expect(allowance.spent).toMatchObject({ modelCalls: 0, tokens: 0 });
      await (await meter.begin(call()))!.settle(answered(70, 7));
      expect(allowance.spent).toMatchObject({ modelCalls: 1, tokens: 77 });
      await expect(meter.begin(call())).rejects.toMatchObject({ reason: 'turn-model-calls' });
    });
    expect(settle).toHaveBeenCalledTimes(2);
  });

  it('never limits work outside the turn: other contexts, nested turns, and contexts that outlive it', async () => {
    const allowance = new TurnAllowance({ modelCalls: 0 });
    const meter = meterTurnAllowance(none);
    expect(await meter.begin(call())).toBeUndefined();
    await runWithTurnAllowance(allowance, async () => {
      await expect(meter.begin(call())).rejects.toThrow();
      expect(await runWithTurnAllowance(undefined, () => meter.begin(call()))).toBeUndefined();
      allowance.close();
      await expect(meter.begin(call())).resolves.toBeDefined();
    });
  });
});
