import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import definition from '../adapters/weixin-ilink/index.js';

// ADR 0058 §9: the Console only offers relogin / QR refresh, shows login facts on the account row,
// and waits for a person after a failed interactive start when the adapter declares `login`.
// The Endpoint implements `relogin` and `refreshChallenge` (src/client.ts), so the declaration must stay.
describe('weixin-ilink login declaration', () => {
  it('declares interactive QR login with relogin and QR refresh', () => {
    expect(definition.login).toEqual({ mode: 'interactive', challenges: ['qrcode'], refreshQr: true, relogin: true });
  });

  it('declares every challenge kind the login flow opens', () => {
    const source = fs.readFileSync(new URL('../src/login.ts', import.meta.url), 'utf8');
    const opened = [...source.matchAll(/flow\.challenge\(\{\s*kind:\s*'([a-z_]+)'/g)].map((match) => match[1]);
    expect(opened.length).toBeGreaterThan(0);
    for (const kind of opened) expect(definition.login?.challenges).toContain(kind);
  });
});
