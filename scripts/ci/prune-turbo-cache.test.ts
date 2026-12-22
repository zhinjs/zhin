import { staleEntries } from './prune-turbo-cache.mjs';

it('drops only cache entries whose task hash the current tree no longer produces', () => {
  const current = '00f9edb11afd9687', old = '08fd3165334a3853';
  const files = [current, old].flatMap(hash => [`${hash}.tar.zst`, `${hash}-meta.json`, `${hash}-manifest.json`]);
  expect(staleEntries([...files, 'README', 'not-a-hash.tar.zst'], new Set([current])))
    .toEqual([`${old}.tar.zst`, `${old}-meta.json`, `${old}-manifest.json`]);
});
