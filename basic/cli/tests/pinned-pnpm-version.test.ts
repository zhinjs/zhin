import { describe, expect, it } from 'vitest';
import { pinnedPnpmVersion } from '../src/utils/installed-versions.js';

describe('pinnedPnpmVersion (#1250)', () => {
  it('reads a major.minor pin and drops build metadata', () => {
    expect(pinnedPnpmVersion({ packageManager: 'pnpm@10.15.1' })).toBe('10.15.1');
    expect(pinnedPnpmVersion({ packageManager: 'pnpm@9.15.0+sha512.abc' })).toBe('9.15.0');
    expect(pinnedPnpmVersion({ packageManager: 'pnpm@11.0.0-rc.1' })).toBe('11.0.0-rc.1');
    expect(pinnedPnpmVersion({ packageManager: 'pnpm@v10.16' })).toBe('v10.16');
  });

  it('is undefined for partial, non-pnpm or malformed pins, so no raw text reaches the terminal', () => {
    expect(pinnedPnpmVersion({ packageManager: 'pnpm@10' })).toBeUndefined();
    expect(pinnedPnpmVersion({ packageManager: 'pnpm@latest' })).toBeUndefined();
    expect(pinnedPnpmVersion({ packageManager: 'npm@10.9.0' })).toBeUndefined();
    expect(pinnedPnpmVersion({ packageManager: 'pnpm@10.15.1\u001b[2J' })).toBeUndefined();
    expect(pinnedPnpmVersion({})).toBeUndefined();
  });
});
