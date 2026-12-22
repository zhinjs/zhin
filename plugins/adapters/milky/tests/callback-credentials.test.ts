import { describe, expect, it } from 'vitest';
import { verifyMilkyAccessToken } from '../src/milky-auth.js';

const url = new URL('http://localhost/callback');
const caller = (remoteAddress?: string, headers: Record<string, string> = {}) => ({ url, remoteAddress, headers: new Headers(headers) });

describe('Milky callback credentials', () => {
  it('admits only direct loopback callers when no access token is configured', () => {
    expect(verifyMilkyAccessToken(undefined, caller('127.0.0.1'))).toBe(true);
    expect(verifyMilkyAccessToken(undefined, caller('203.0.113.7'))).toBe(false);
    expect(verifyMilkyAccessToken(undefined, caller())).toBe(false);
    expect(verifyMilkyAccessToken(undefined, caller('127.0.0.1', { 'x-forwarded-for': '203.0.113.7' }))).toBe(false);
  });

  it('requires the configured access token from every caller', () => {
    expect(verifyMilkyAccessToken('fixture-token', caller('127.0.0.1'))).toBe(false);
    expect(verifyMilkyAccessToken('fixture-token', caller('203.0.113.7', { authorization: 'Bearer fixture-token' }))).toBe(true);
  });
});
