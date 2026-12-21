import { patchChangesetsSource } from './patch-changesets-for-pnpm11.mjs';

describe('patch-changesets-for-pnpm11', () => {
  const source = [
    'if (json.error.code === "E403" && isAlreadyPublishedError(json.error.summary)) {',
    '  return { result: "skipped" };',
    '}',
    'logger.error(`an error occurred while publishing ${name}: ${json.error.code}`, json.error.summary);',
  ].join('\n');

  it('falls back to message when pnpm 11 sends no summary', () => {
    const patched = patchChangesetsSource(source)!;
    expect(patched).not.toMatch(/json\.error\.summary\)/);
    const isAlreadyPublishedError = (output: string) =>
      output.includes('cannot publish over the previously published version');
    const run = (json: { error: Record<string, string> }) =>
      new Function('json', 'isAlreadyPublishedError', 'logger', 'name', `${patched}\nreturn { result: "failed" };`)(
        json,
        isAlreadyPublishedError,
        { error: () => {} },
        '@zhin.js/http',
      );
    expect(run({ error: { code: 'E403', message: 'You cannot publish over the previously published versions: 1.0.0.' } }))
      .toEqual({ result: 'skipped' });
    expect(run({ error: { code: 'E403', message: 'Forbidden' } })).toEqual({ result: 'failed' });
    expect(run({ error: { code: 'E403' } })).toEqual({ result: 'failed' });
  });

  it('is idempotent and fails loudly once the expected code is gone', () => {
    const patched = patchChangesetsSource(source)!;
    expect(patchChangesetsSource(patched)).toBeNull();
    expect(() => patchChangesetsSource('nothing to patch')).toThrow(/no `json\.error\.summary` found/);
  });
});
