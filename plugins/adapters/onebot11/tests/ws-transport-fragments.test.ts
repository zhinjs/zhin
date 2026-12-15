import { describe, expect, it, vi } from 'vitest';
import { createOneBot11Rpc, decodeWsPayload } from '../src/ws-transport.js';

describe('OneBot11 decodeWsPayload fragmented Buffer[] handling', () => {
  it('concatenates Buffer[] fragments cleanly including split multi-byte UTF-8 characters', () => {
    const payload = JSON.stringify({
      post_type: 'message',
      message_type: 'private',
      raw_message: '你好世界',
    });
    const full = Buffer.from(payload, 'utf8');
    // Split mid-character inside the UTF-8 sequence for '你'
    const splitAt = full.indexOf(Buffer.from('你', 'utf8')) + 1;
    const chunks = [full.subarray(0, splitAt), full.subarray(splitAt)];

    expect(decodeWsPayload(chunks)).toBe(payload);
  });

  it('parses and dispatches fragmented Buffer[] frames in createOneBot11Rpc.receive', () => {
    const rpc = createOneBot11Rpc({
      endpointId: 'ob11-test',
      socket: () => undefined,
    });
    const ingest = vi.fn();
    const event = { post_type: 'message', message_type: 'group', raw_message: '分片消息测试' };
    const full = Buffer.from(JSON.stringify(event), 'utf8');
    const fragments = [full.subarray(0, 12), full.subarray(12, 35), full.subarray(35)];

    rpc.receive(fragments, ingest);

    expect(ingest).toHaveBeenCalledTimes(1);
    expect(ingest).toHaveBeenCalledWith(event);
    rpc.dispose();
  });
});
