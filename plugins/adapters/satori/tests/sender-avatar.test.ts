import { describe, expect, it } from 'vitest';
import { resolveInboundSender } from '../src/protocol.js';

describe('satori sender avatar', () => {
  it('prefers the guild member avatar over the account avatar', () => {
    expect(resolveInboundSender({
      user: { id: 'u1', name: 'Alice', avatar: 'https://cdn.example.test/user.png' },
      member: { avatar: 'https://cdn.example.test/member.png' },
      message: { id: 'm1' },
    })).toEqual({ id: 'u1', name: 'Alice', avatar: 'https://cdn.example.test/member.png' });
  });

  it('uses the account avatar and drops unsafe values', () => {
    expect(resolveInboundSender({ message: { id: 'm1', user: { id: 'u2', avatar: 'https://cdn.example.test/u2.png' } } }))
      .toEqual({ id: 'u2', avatar: 'https://cdn.example.test/u2.png' });
    expect(resolveInboundSender({ message: { id: 'm1', user: { id: 'u3', avatar: 'javascript:alert(1)' } } }))
      .toEqual({ id: 'u3' });
  });
});
