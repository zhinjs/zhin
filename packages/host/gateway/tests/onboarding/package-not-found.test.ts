import { PackageNotFoundError, packageNotFoundMessage, parsePackageNotFound } from '../../src/onboarding/package-not-found.js';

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

  it('says "npm 上没有这个包（404）" and keeps the manager\'s first line', () => {
    expect(packageNotFoundMessage({ name: 'x' }, 'Command failed: pnpm add x\n ERR_PNPM_FETCH_404 …'))
      .toBe('npm 上没有这个包（404）：x；请检查包名拼写，或用 zhin search <关键词> 查找（Command failed: pnpm add x）');
    const error = new PackageNotFoundError({}, new Error('pnpm add exited with code 1'));
    expect(error.message).toBe('npm 上没有这个包（404）；请检查包名拼写，或用 zhin search <关键词> 查找（pnpm add exited with code 1）');
    expect(error.cause).toBeInstanceOf(Error);
  });
});
