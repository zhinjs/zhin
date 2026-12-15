import { describe, expect, it } from 'vitest';
import { EndpointDeliveryError } from '@zhin.js/im-contract';
import { qqDeliveryFailure } from '../src/delivery-error.js';
import { QqActiveMessageGate, QqPassiveReplyLedger } from '../src/passive-reply.js';
import { sendQqMessages } from '../src/qq-send.js';

const group = { endpoint: { id: 'fixture', adapter: 'root/qq' }, kind: 'group', id: 'g1' } as never;

describe('QQ multi-part partial delivery evidence', () => {
  it('throws EndpointDeliveryError(partial_delivery) with delivered parts when a subsequent part fails', async () => {
    let calls = 0;
    const underlying = new Error('Request "/v2/groups/g1/messages" failed with code(50001): server error');
    const bot = {
      sendGroupMessage: async () => {
        calls += 1;
        if (calls === 3) throw underlying;
        return { id: `m${calls}` };
      },
    } as never;

    let caught: unknown;
    try {
      await sendQqMessages(
        {
          bot,
          ledger: new QqPassiveReplyLedger(),
          activeGate: new QqActiveMessageGate(),
          log: () => undefined,
        },
        {
          conversation: group,
          messages: ['part 1', 'part 2', 'part 3'] as never,
        },
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(EndpointDeliveryError);
    expect(caught).toMatchObject({
      code: 'partial_delivery',
      disposition: 'unknown',
      cause: underlying,
      parts: [
        { messageId: 'group-g1:m1' },
        { messageId: 'group-g1:m2' },
      ],
    });

    // qqDeliveryFailure in endpoint.ts must preserve the partial_delivery error and its parts.
    const { failure, diagnostic } = qqDeliveryFailure(caught);
    expect(failure).toBe(caught);
    expect(failure.parts).toEqual([
      { messageId: 'group-g1:m1' },
      { messageId: 'group-g1:m2' },
    ]);
    expect(diagnostic).toMatchObject({
      code: 'partial_delivery',
      disposition: 'unknown',
      stage: 'send_message',
      platformCode: 50001,
    });
  });

  it('rethrows the original error without partial_delivery when the very first part fails', async () => {
    const underlying = new Error('Request "/v2/groups/g1/messages" failed with code(40001): rejected');
    const bot = {
      sendGroupMessage: async () => {
        throw underlying;
      },
    } as never;

    await expect(
      sendQqMessages(
        {
          bot,
          ledger: new QqPassiveReplyLedger(),
          activeGate: new QqActiveMessageGate(),
          log: () => undefined,
        },
        {
          conversation: group,
          messages: ['part 1', 'part 2'] as never,
        },
      ),
    ).rejects.toBe(underlying);
  });
});
