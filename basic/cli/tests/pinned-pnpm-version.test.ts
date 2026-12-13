import { describe, expect, it } from 'vitest';
import { installingPnpmVersion, pinnedPnpmVersion } from '../src/utils/installed-versions.js';

describe('pinnedPnpmVersion (#1250)', () => {
  it('reads a major.minor pin and drops build metadata', () => {
    expect(pinnedPnpmVersion({ packageManager: 'pnpm@10.15.1' })).toBe('10.15.1');
    expect(pinnedPnpmVersion({ packageManager: 'pnpm@9.15.0+sha512.abc' })).toBe('9.15.0');
    expect(pinnedPnpmVersion({ packageManager: 'pnpm@11.0.0-rc.1' })).toBe('11.0.0-rc.1');
    expect(pinnedPnpmVersion({ packageManager: 'pnpm@v10.16' })).toBe('v10.16');
  });

  it('reads a bare major that decides on its own (pnpm 9 never reads minimumReleaseAge, 11 always does)', () => {
    expect(pinnedPnpmVersion({ packageManager: 'pnpm@9' })).toBe('9');
    expect(pinnedPnpmVersion({ packageManager: 'pnpm@11' })).toBe('11');
  });

  it('is undefined for undecidable (`pnpm@10`), non-pnpm or malformed pins, so no raw text reaches the terminal', () => {
    expect(pinnedPnpmVersion({ packageManager: 'pnpm@10' })).toBeUndefined();
    expect(pinnedPnpmVersion({ packageManager: 'pnpm@latest' })).toBeUndefined();
    expect(pinnedPnpmVersion({ packageManager: 'npm@10.9.0' })).toBeUndefined();
    expect(pinnedPnpmVersion({ packageManager: 'pnpm@10.15.1\u001b[2J' })).toBeUndefined();
    expect(pinnedPnpmVersion({})).toBeUndefined();
  });
});

describe('installingPnpmVersion (#1250)', () => {
  it('uses a deciding pin, else the local pnpm unless the pin names another major', () => {
    expect(installingPnpmVersion({ packageManager: 'pnpm@9' }, () => '10.16.2')).toBe('9');
    expect(installingPnpmVersion({ packageManager: 'pnpm@10' }, () => '10.15.1')).toBe('10.15.1');
    expect(installingPnpmVersion({ packageManager: 'pnpm@10' }, () => '9.15.0')).toBe('10');
    expect(installingPnpmVersion({ packageManager: 'pnpm@10' }, () => '11.0.0')).toBe('10');
    expect(installingPnpmVersion({ packageManager: 'pnpm@10' }, () => undefined)).toBe('10');
    expect(installingPnpmVersion({ packageManager: 'pnpm@latest' }, () => '9.15.0')).toBe('9.15.0');
    expect(installingPnpmVersion({}, () => '11.1.0')).toBe('11.1.0');
  });
});
