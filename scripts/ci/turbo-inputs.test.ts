import { readFileSync } from 'node:fs';

// Plugin builds read plugin.ts and the convention directories, not only src/. A list of input
// directories that misses one restores a stale lib/ from the cache.
it('hashes every tracked package file of a build except tests and prose', () => {
  const { tasks } = JSON.parse(readFileSync(new URL('../../turbo.json', import.meta.url), 'utf8'));
  expect(tasks.build.inputs).toContain('$TURBO_DEFAULT$');
  expect(tasks.build.inputs.filter((input: string) => input.startsWith('!'))).toEqual(['!tests/**', '!README.md', '!CHANGELOG.md']);
});
