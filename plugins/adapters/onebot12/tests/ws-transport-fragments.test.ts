import { describe, expect, it, vi } from 'vitest';
import { createOneBot12Rpc, decodeWsPayload } from '../src/ws-transport.js';

describe('OneBot12 decodeWsPayload fragmented Buffer[] handling', () => {
  it('concatenates Buffer[] fragments cleanly including split multi-byte UTF-8 characters', () => {
    const payload = JSON.stringify({
      id: 'ev-1',
      type: 'message',
      alt_message: '你好世界',
    });
    const full = Buffer.from(payload, 'utf8');
    const splitAt = full.indexOf(Buffer.from('你', 'utf8')) + 1;
    const chunks = [full.subarray(0, splitAt), full.subarray(splitAt)];

    expect(decodeWsPayload(chunks)).toBe(payload);
  });

  it('parses and dispatches fragmented Buffer[] frames in createOneBot12Rpc.receive', () => {
    const rpc = createOneBot12Rpc({
      endpointId: 'ob12-test',
      socket: () => undefined,
      self: { platform: 'qq', user_id: '10001' },
    });
    const ingest = vi.fn();
    const event = { id: 'ev-2', type: 'message', alt_message: '分片消息测试' };
    const full = Buffer.from(JSON.stringify(event), 'utf8');
    const fragments = [full.subarray(0, 10), full.subarray(10, 28), full.subarray(28)];

    rpc.receive(fragments, ingest);

    expect(ingest).toHaveBeenCalledTimes(1);
    expect(ingest).toHaveBeenCalledWith(event);
    rpc.dispose();
  });
});
