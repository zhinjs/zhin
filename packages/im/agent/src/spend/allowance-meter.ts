import type { InferenceMeter, InferenceMeterTicket } from '@zhin.js/ai/provider';
import { currentTurnAllowance } from '../turn/turn-allowance.js';
import { estimateInput, reservedOutput, settledAmount } from './pricing.js';

/** Keeps a delegated turn's budget around every model request, then hands the request to `ai.budget`. */
export function meterTurnAllowance(inner: InferenceMeter): InferenceMeter {
  return Object.freeze({
    async begin(call): Promise<InferenceMeterTicket | undefined> {
      const allowance = currentTurnAllowance();
      if (!allowance) return inner.begin(call);
      const input = { input: estimateInput(call.request), output: 0, cacheRead: 0, cacheWrite: 0, images: call.request.kind === 'image' ? 1 : 0 };
      const hold = allowance.reserveModelCall(input.input + reservedOutput(call.binding, call.request));
      let ticket: InferenceMeterTicket | undefined;
      try { ticket = await inner.begin(call); }
      catch (error) { hold?.settle(undefined); throw error; }
      return Object.freeze({
        settle: async outcome => {
          if (outcome.kind === 'rejected') hold?.settle(undefined);
          else {
            const { amount } = settledAmount(input, outcome);
            hold?.settle(amount.input + amount.output);
          }
          await ticket?.settle(outcome);
        },
      } satisfies InferenceMeterTicket);
    },
  } satisfies InferenceMeter);
}
