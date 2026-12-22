import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyNapCatAccessToken, verifyNapCatSignature } from '../src/wss-auth.js';

const url = new URL('http://localhost/callback');
const caller = (remoteAddress?: string, headers: Record<string, string> = {}) => ({ url, remoteAddress, headers: new Headers(headers) });

describe('NapCat callback credentials', () => {
  it('admits only direct loopback callers when no access token is configured', () => {
    expect(verifyNapCatAccessToken(undefined, caller('127.0.0.1'))).toBe(true);
    expect(verifyNapCatAccessToken(undefined, caller('203.0.113.7'))).toBe(false);
    expect(verifyNapCatAccessToken(undefined, caller())).toBe(false);
    expect(verifyNapCatAccessToken(undefined, caller('127.0.0.1', { 'x-forwarded-for': '203.0.113.7' }))).toBe(false);
  });

  it('accepts the report signature NapCat sends instead of a bearer token', () => {
    const body = '{"text":"你好"}';
    const signature = `sha1=${createHmac('sha1', 'fixture-token').update(body).digest('hex')}`;
    expect(verifyNapCatSignature('fixture-token', signature, body)).toBe(true);
    expect(verifyNapCatSignature('fixture-token', signature, `${body} `)).toBe(false);
    expect(verifyNapCatSignature('fixture-token', null, body)).toBe(false);
    expect(verifyNapCatSignature(undefined, signature, body)).toBe(false);
  });

  it('requires the configured access token from every caller', () => {
    expect(verifyNapCatAccessToken('fixture-token', caller('127.0.0.1'))).toBe(false);
    expect(verifyNapCatAccessToken('fixture-token', caller('203.0.113.7', { authorization: 'Bearer fixture-token' }))).toBe(true);
  });
});
