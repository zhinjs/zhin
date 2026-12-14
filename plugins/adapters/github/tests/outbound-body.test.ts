import { describe, expect, it } from 'vitest';
import { formatOutboundBody } from '../src/protocol.js';

describe('GitHub outbound body', () => {
  it('drops a canonical reply segment instead of printing [reply]', () => {
    expect(formatOutboundBody([
      { type: 'reply', data: { message_id: 'm-1' } },
      { type: 'text', data: { text: 'Thanks!' } },
    ])).toBe('Thanks!');
  });
});
