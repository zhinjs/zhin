import { describe, it, expect } from 'vitest';
import { CHAIN_HELP } from '../src/index.js';
import {
  BUILTIN_IDIOM_COUNT,
  idiomCount,
  isIdiomDictionaryLoaded,
  isKnownIdiom,
  releaseIdiomCache,
} from '../src/idiom-provider.js';

describe('idiom-chain lazy dictionary loading', () => {
  it('does not load the dictionary when importing the plugin and CHAIN_HELP', () => {
    expect(CHAIN_HELP).toContain(String(BUILTIN_IDIOM_COUNT));
    expect(isIdiomDictionaryLoaded()).toBe(false);
  });

  it('loads lazily on first use, matches BUILTIN_IDIOM_COUNT, and can release/reload cleanly', () => {
    expect(idiomCount()).toBe(BUILTIN_IDIOM_COUNT);
    expect(isIdiomDictionaryLoaded()).toBe(true);
    expect(isKnownIdiom('一心一意')).toBe(true);

    releaseIdiomCache();
    expect(isIdiomDictionaryLoaded()).toBe(false);

    // Reloads cleanly on next access
    expect(isKnownIdiom('一心一意')).toBe(true);
    expect(isIdiomDictionaryLoaded()).toBe(true);
  });
});
