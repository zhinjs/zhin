import {
  addedPackages, PackageNotFoundError, packageNotFoundFailure, packageNotFoundMessage, parsePackageNotFound,
} from '../../src/onboarding/package-not-found.js';

describe('registry 404 in package-manager output (#1250 install-failure-debug-lines)', () => {
  it('recognises pnpm, npm and yarn 404s and names the package', () => {
    expect(parsePackageNotFound(' ERR_PNPM_FETCH_404  GET https://registry.npmjs.org/nonexistent-pkg-xyz-123: Not Found - 404\n'))
      .toEqual({ name: 'nonexistent-pkg-xyz-123' });
    expect(parsePackageNotFound('ERR_PNPM_FETCH_404  GET https://registry.npmmirror.com/@acme%2Fmissing: Not Found - 404'))
      .toEqual({ name: '@acme/missing' });
    expect(parsePackageNotFound([
      'npm error code E404',
      'npm error 404 Not Found - GET https://registry.npmjs.org/nope-pkg - Not found',
      "npm error 404  'nope-pkg@*' is not in this registry.",
    ].join('\n'))).toEqual({ name: 'nope-pkg' });
    expect(parsePackageNotFound('error An unexpected error occurred: "https://registry.yarnpkg.com/ghost: Not found".\nerror Couldn\'t find package "ghost" on the "npm" registry.'))
      .toEqual({});
  });

  it('leaves other failures alone', () => {
    expect(parsePackageNotFound('ERR_PNPM_IGNORED_BUILDS Ignored build scripts: esbuild@0.25.0.')).toBeUndefined();
    expect(parsePackageNotFound('ERR_PNPM_PEER_DEP_ISSUES Unmet peer dependencies')).toBeUndefined();
    expect(parsePackageNotFound('')).toBeUndefined();
  });

  it('says "registry 上找不到这个包（404）" and keeps the manager\'s first line', () => {
    expect(packageNotFoundMessage({ name: 'x' }, 'Command failed: pnpm add x\n ERR_PNPM_FETCH_404 …', ['x']))
      .toBe('registry 上找不到这个包（404）：x；请检查包名拼写，或用 zhin search <关键词> 查找（Command failed: pnpm add x）');
    const error = new PackageNotFoundError({}, new Error('pnpm add exited with code 1'));
    expect(error.message).toBe('registry 上找不到这个包（404）；请检查包名拼写，或用 zhin search <关键词> 查找（pnpm add exited with code 1）');
    expect(error.cause).toBeInstanceOf(Error);
  });

  it('names a missing package in the dependency chain instead of asking to check the spelling (#1250 b125)', () => {
    expect(packageNotFoundMessage({ name: 'left-pad-gone' }, 'pnpm add pg exited with code 1', ['pg']))
      .toBe('依赖链里有个包在 registry 上找不到（404）：left-pad-gone（安装 pg 时）（pnpm add pg exited with code 1）');
    // No name in the output: either one.
    expect(packageNotFoundMessage({}, undefined, ['pg']))
      .toBe('registry 上找不到这个包（404）：输出里没有写包名，可能是 pg，也可能是依赖链里的某个包；请检查包名拼写，或用 zhin search <关键词> 查找');
  });

  it('adds the registry login hint for a scoped package (#1250 b125)', () => {
    expect(packageNotFoundMessage({ name: '@acme/private' }, undefined, ['@acme/private']))
      .toBe('registry 上找不到这个包（404）：@acme/private；请检查包名拼写，或用 zhin search <关键词> 查找；私有包可能需要先登录 registry');
    expect(packageNotFoundMessage({ name: '@acme/dep' }, undefined, ['pg'])).toContain('；私有包可能需要先登录 registry');
  });

  it('only reads a 404 while adding packages (#1250 b125)', () => {
    expect(addedPackages(['add', '-w', 'pg@^8.0.0', '@acme/x@1.0.0', '--save-dev'])).toEqual(['pg', '@acme/x']);
    expect(addedPackages(['install', 'pg'])).toEqual(['pg']);
    for (const args of [['install'], ['install', '--frozen-lockfile'], ['update', 'pg'], ['update', '-r'], ['remove', 'pg']]) {
      expect(addedPackages(args), args.join(' ')).toBeUndefined();
    }
    const output = ' ERR_PNPM_FETCH_404  GET https://registry.npmjs.org/nope: Not Found - 404';
    const cause = new Error('pnpm install exited with code 1');
    // A rollback install, an update or a remove keeps the manager's own error.
    expect(packageNotFoundFailure(['install', '--frozen-lockfile'], output, cause)).toBe(cause);
    expect(packageNotFoundFailure(['update', 'nope'], output, cause)).toBe(cause);
    expect(packageNotFoundFailure(['remove', 'nope'], output, cause)).toBe(cause);
    expect(packageNotFoundFailure(['add', 'nope'], output, cause)).toBeInstanceOf(PackageNotFoundError);
    expect(packageNotFoundFailure(['add', 'nope'], 'ERR_PNPM_PEER_DEP_ISSUES', cause)).toBe(cause);
  });
});
