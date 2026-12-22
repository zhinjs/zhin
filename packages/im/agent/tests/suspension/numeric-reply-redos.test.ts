import { describe, expect, it } from 'vitest';
import { TurnContinuationStore, matchInboundContinuation } from '../../src/suspension/index.js';

async function matchNumeric(text: string) {
  const store = new TurnContinuationStore({ defaultTtlMs: 60_000 });
  const cont = await store.suspend({
    sessionKey: 'group:redos',
    kind: 'clarification',
    requesterSubjectId: 'alice',
    summary: 'Pick one',
    options: [
      { value: 'a', label: 'Alpha' },
      { value: 'b', label: 'Beta' },
      { value: 'c', label: 'Gamma' },
    ],
  });
  const result = await matchInboundContinuation(store, { sessionKey: 'group:redos', promptId: cont.promptId, text, subjectId: 'alice', actorKind: 'human' });
  return result.matched && result.decision.kind === 'option' ? result.decision.optionIndex : undefined;
}

describe('numeric option replies with trailing punctuation', () => {
  it('accepts plain and punctuated numeric replies, including fullwidth digits', async () => {
    expect(await matchNumeric('2')).toBe(2);
    expect(await matchNumeric('2.')).toBe(2);
    expect(await matchNumeric(' 3。！？ ')).toBe(3);
    expect(await matchNumeric('１、')).toBe(1);
    expect(await matchNumeric('2,，! ！?？.。')).toBe(2);
  });

  it('does not treat other trailing characters or out-of-range numbers as options', async () => {
    expect(await matchNumeric('2~')).toBeUndefined();
    expect(await matchNumeric('2a.')).toBeUndefined();
    expect(await matchNumeric('0.')).toBeUndefined();
    expect(await matchNumeric('9.')).toBeUndefined();
    expect(await matchNumeric('...')).toBeUndefined();
  });

  it('handles long adversarial trailing punctuation in linear time', async () => {
    const long = `2${'. '.repeat(100_000)}x`;
    const started = performance.now();
    expect(await matchNumeric(long)).toBeUndefined();
    expect(await matchNumeric(`2${'。'.repeat(200_000)}`)).toBe(2);
    expect(await matchNumeric(`3${'\u3000'.repeat(200_000)}`)).toBe(3);
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});
