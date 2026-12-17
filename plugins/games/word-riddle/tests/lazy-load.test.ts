import { describe, it, expect } from 'vitest';
import { RIDDLE_HELP } from '../src/index.js';
import {
  BUILTIN_RIDDLE_COUNTS,
  getRiddleById,
  isRiddleDictionaryLoaded,
  riddleCount,
  riddlesByType,
  releaseRiddleCache,
} from '../src/riddle-provider.js';

describe('word-riddle lazy dictionary loading', () => {
  it('does not load char or idiom dictionaries when importing the plugin and RIDDLE_HELP', () => {
    expect(RIDDLE_HELP).toContain(BUILTIN_RIDDLE_COUNTS.char.toLocaleString('zh-CN'));
    expect(isRiddleDictionaryLoaded()).toEqual({ char: false, idiom: false });
  });

  it('loads char and idiom dictionaries independently on demand and releases cleanly', () => {
    const chars = riddlesByType('char');
    expect(chars.length).toBe(BUILTIN_RIDDLE_COUNTS.char);
    expect(isRiddleDictionaryLoaded()).toEqual({ char: true, idiom: false });

    const counts = riddleCount();
    expect(counts).toEqual(BUILTIN_RIDDLE_COUNTS);
    expect(isRiddleDictionaryLoaded()).toEqual({ char: true, idiom: true });

    releaseRiddleCache();
    expect(isRiddleDictionaryLoaded()).toEqual({ char: false, idiom: false });

    // Reloads cleanly on next access
    expect(getRiddleById(chars[0]!.id)?.answer).toBe(chars[0]!.answer);
    expect(isRiddleDictionaryLoaded()).toEqual({ char: true, idiom: false });
  });
});
