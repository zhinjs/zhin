import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import {
  checkVendoredPackages,
  parsePlatformTarget,
  VendorError,
  readTarballManifest,
  readVendorManifest,
  vendoredInstallSource,
  vendorPrivatePackages,
  type VendorCommands,
} from '../../src/packages/index.js';

/** A minimal npm tarball: one ustar entry `package/package.json`. */
function tarball(manifest: Record<string, unknown>): Buffer {
  const body = Buffer.from(JSON.stringify(manifest));
  const header = Buffer.alloc(512);
  header.write('package/package.json', 0, 'utf8');
  header.write('0000644\0', 100);
  header.write('0000000\0', 108);
  header.write('0000000\0', 116);
  header.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124);
  header.write('00000000000\0', 136);
  header.write('        ', 148);
  header.write('0', 156);
  header.write('ustar\0', 257);
  header.write('00', 263);
  let sum = 0;
  for (const byte of header) sum += byte;
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  const padded = Buffer.alloc(Math.ceil(body.length / 512) * 512);
  body.copy(padded);
  return gzipSync(Buffer.concat([header, padded, Buffer.alloc(1024)]));
}

type Registry = Record<string, Record<string, Record<string, unknown>>>;

/** Fake npm: `pack` writes the tarball of the highest version matching the spec. */
const PRIVATE: Record<string, string> = { '@icqqjs': 'https://npm.pkg.github.com/', '@wchats': 'https://npm.pkg.github.com/' };

/** Fake npm (both private scopes configured unless `scopes` says otherwise). */
function fakeCommands(registry: Registry, scopes: Record<string, string> = PRIVATE): VendorCommands & { packed: string[] } {
  const packed: string[] = [];
  return {
    packed,
    scopeRegistry: async scope => scopes[scope],
    defaultRegistry: async () => 'https://registry.npmjs.org/',
    async pack(spec, destination) {
      packed.push(spec);
      const at = spec.lastIndexOf('@');
      const name = spec.slice(0, at);
      const range = spec.slice(at + 1);
      const versions = Object.keys(registry[name] ?? {});
      const { maxSatisfying } = await import('semver');
      const version = maxSatisfying(versions, range === 'latest' ? '*' : range);
      if (!version) throw new Error(`E404 ${spec}`);
      const filename = `${name.replace(/^@/u, '').replace('/', '-')}-${version}.tgz`;
      await writeFile(join(destination, filename), tarball({ name, version, ...registry[name]![version] }));
      return { name, version, filename, integrity: `sha512-${name}-${version}` };
    },
  };
}

const REGISTRY: Registry = {
  '@icqqjs/icqq': {
    '1.13.8': { dependencies: { axios: '1.12.0' }, optionalDependencies: { '@icqqjs/qqsign': '*' } },
  },
  '@icqqjs/qqsign': {
    '0.2.13': {
      optionalDependencies: { '@icqqjs/qqsign-linux-x64-gnu': '0.2.13', '@icqqjs/qqsign-darwin-arm64': '0.2.13' },
      peerDependencies: { '@icqqjs/icqq': '*' },
    },
  },
  '@icqqjs/qqsign-linux-x64-gnu': { '0.2.13': { os: ['linux'], cpu: ['x64'] } },
  '@icqqjs/qqsign-darwin-arm64': { '0.2.13': { os: ['darwin'], cpu: ['arm64'] } },
  '@wchats/ipad': {
    '0.0.1': { peerDependencies: { '@wchats/ipad-sign': '0.0.1' }, peerDependenciesMeta: { '@wchats/ipad-sign': { optional: true } } },
  },
  '@wchats/ipad-sign': { '0.0.1': {} },
};

describe('private package vendoring', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'zhin-vendor-'));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function project(manifest: Record<string, unknown>) {
    await writeFile(join(root, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  }
  async function readProject() {
    return JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as Record<string, any>;
  }

  it('packs private dependencies with their private closure and points package.json at the tarballs', async () => {
    await project({
      name: 'bot',
      dependencies: { 'zhin.js': '^2.0.0', '@zhin.js/adapter-icqq': '^1.0.0', '@icqqjs/icqq': 'latest', '@icqqjs/qqsign': 'latest' },
    });
    const commands = fakeCommands(REGISTRY, { '@icqqjs': 'https://npm.pkg.github.com/' });
    const result = await vendorPrivatePackages(root, { commands, manager: 'pnpm' });

    expect(result.manifest.scopes).toEqual(['@icqqjs']);
    expect(result.manifest.packages.map(entry => [entry.name, entry.version, entry.direct])).toEqual([
      ['@icqqjs/icqq', '1.13.8', true],
      ['@icqqjs/qqsign', '0.2.13', true],
      ['@icqqjs/qqsign-linux-x64-gnu', '0.2.13', false],
    ]);
    // pnpm: only binaries for the target platform (default linux-x64); the others are removed.
    expect(result.excluded).toEqual(['@icqqjs/qqsign-darwin-arm64']);
    expect(result.manifest).toMatchObject({ platforms: ['linux-x64'], excluded: ['@icqqjs/qqsign-darwin-arm64'] });
    expect((await readdir(join(root, 'vendor'))).sort()).toEqual([
      'icqqjs-icqq-1.13.8.tgz',
      'icqqjs-qqsign-0.2.13.tgz',
      'icqqjs-qqsign-linux-x64-gnu-0.2.13.tgz',
      'zhin-vendor.json',
    ]);
    const manifest = await readProject();
    expect(manifest.dependencies).toEqual({
      'zhin.js': '^2.0.0',
      '@zhin.js/adapter-icqq': '^1.0.0',
      '@icqqjs/icqq': 'file:vendor/icqqjs-icqq-1.13.8.tgz',
      '@icqqjs/qqsign': 'file:vendor/icqqjs-qqsign-0.2.13.tgz',
    });
    expect(manifest.pnpm.overrides).toEqual({
      '@icqqjs/icqq': 'file:vendor/icqqjs-icqq-1.13.8.tgz',
      '@icqqjs/qqsign': 'file:vendor/icqqjs-qqsign-0.2.13.tgz',
      '@icqqjs/qqsign-linux-x64-gnu': 'file:vendor/icqqjs-qqsign-linux-x64-gnu-0.2.13.tgz',
      '@icqqjs/qqsign-darwin-arm64': '-',
    });
    // One target: no project-wide supportedArchitectures.
    expect(manifest.pnpm.supportedArchitectures).toBeUndefined();
    // Public packages are never packed.
    expect(commands.packed.every(spec => spec.startsWith('@icqqjs/'))).toBe(true);
  });

  it('skips an optional peer the project does not install and writes npm overrides for npm projects', async () => {
    await project({ name: 'bot', dependencies: { '@wchats/ipad': '0.0.1' } });
    const commands = fakeCommands(REGISTRY, { '@wchats': 'https://npm.pkg.github.com' });
    const result = await vendorPrivatePackages(root, { commands, manager: 'npm' });
    expect(result.manifest.packages.map(entry => entry.name)).toEqual(['@wchats/ipad']);
    const manifest = await readProject();
    expect(manifest.overrides).toEqual({ '@wchats/ipad': 'file:vendor/wchats-ipad-0.0.1.tgz' });
    expect(manifest.pnpm).toBeUndefined();
  });

  it('prefers the installed version, then the one vendored before, and keeps the original range', async () => {
    await project({ name: 'bot', dependencies: { '@wchats/ipad': '~0.0.1', '@wchats/ipad-sign': '0.0.1' } });
    const registry: Registry = { ...REGISTRY, '@wchats/ipad': { ...REGISTRY['@wchats/ipad'], '0.0.2': {} } };
    await mkdir(join(root, 'node_modules', '@wchats', 'ipad'), { recursive: true });
    await writeFile(join(root, 'node_modules', '@wchats', 'ipad', 'package.json'), JSON.stringify({ name: '@wchats/ipad', version: '0.0.1' }));
    const commands = fakeCommands(registry, { '@wchats': 'https://npm.pkg.github.com/' });
    const first = await vendorPrivatePackages(root, { commands, manager: 'pnpm' });
    expect(commands.packed).toEqual(['@wchats/ipad@0.0.1', '@wchats/ipad-sign@0.0.1']);
    expect(first.written).toEqual(['package.json', 'vendor/zhin-vendor.json']);
    expect((await readVendorManifest(root))?.packages.find(entry => entry.name === '@wchats/ipad')?.range).toBe('~0.0.1');

    // Without the installed copy the re-run delivers the same version again, not the newest in range.
    await rm(join(root, 'node_modules'), { recursive: true });
    const again = fakeCommands(registry, { '@wchats': 'https://npm.pkg.github.com/' });
    const result = await vendorPrivatePackages(root, { commands: again, manager: 'pnpm' });
    expect(again.packed[0]).toBe('@wchats/ipad@0.0.1');
    expect(result.removed).toEqual([]);

    // Installing a newer version is how the delivered version moves.
    await mkdir(join(root, 'node_modules', '@wchats', 'ipad'), { recursive: true });
    await writeFile(join(root, 'node_modules', '@wchats', 'ipad', 'package.json'), JSON.stringify({ name: '@wchats/ipad', version: '0.0.2' }));
    const upgraded = await vendorPrivatePackages(root, { commands: fakeCommands(registry), manager: 'pnpm' });
    expect(upgraded.removed).toEqual(['vendor/wchats-ipad-0.0.1.tgz']);
    expect((await readdir(join(root, 'vendor'))).sort()).toEqual(['wchats-ipad-0.0.2.tgz', 'wchats-ipad-sign-0.0.1.tgz', 'zhin-vendor.json']);
    expect((await readProject()).dependencies['@wchats/ipad']).toBe('file:vendor/wchats-ipad-0.0.2.tgz');
  });

  it('restores the range of a package that is no longer treated as private', async () => {
    await project({ name: 'bot', dependencies: { '@wchats/ipad-sign': '0.0.1' }, pnpm: { overrides: { lodash: '4.17.21' } } });
    await vendorPrivatePackages(root, { commands: fakeCommands(REGISTRY, { '@wchats': 'https://npm.pkg.github.com/' }), manager: 'pnpm' });
    const restoredRun = await vendorPrivatePackages(root, { commands: fakeCommands(REGISTRY, {}), manager: 'pnpm', scopes: ['@other'] });
    expect(restoredRun.restored).toEqual(['@wchats/ipad-sign']);
    expect(restoredRun.removed).toEqual(['vendor/wchats-ipad-sign-0.0.1.tgz']);
    const manifest = await readProject();
    expect(manifest.dependencies['@wchats/ipad-sign']).toBe('0.0.1');
    expect((await vendorPrivatePackages(root, { commands: fakeCommands(REGISTRY, {}), manager: 'pnpm', scopes: ['@other'] })).restored).toEqual([]);
    expect(manifest.pnpm.overrides).toEqual({ lodash: '4.17.21' });
    expect(await readVendorManifest(root)).toBeUndefined();
  });

  it('mirrors the overrides into pnpm-workspace.yaml (pnpm 10 / 11) and keeps its other settings', async () => {
    await project({ name: 'bot', dependencies: { '@icqqjs/qqsign': 'latest' } });
    await writeFile(join(root, 'pnpm-workspace.yaml'), '# project settings\nallowBuilds:\n  esbuild: true\noverrides:\n  lodash: 4.17.21\n  "@icqqjs/gone": file:vendor/icqqjs-gone-1.0.0.tgz\n');
    await vendorPrivatePackages(root, { commands: fakeCommands(REGISTRY), scopes: ['@icqqjs'], manager: 'pnpm' });
    const { parse } = await import('yaml');
    const text = await readFile(join(root, 'pnpm-workspace.yaml'), 'utf8');
    expect(text.startsWith('# project settings\n')).toBe(true);
    const workspace = parse(text);
    expect(workspace.allowBuilds).toEqual({ esbuild: true });
    expect(workspace.overrides).toEqual({
      lodash: '4.17.21',
      '@icqqjs/icqq': 'file:vendor/icqqjs-icqq-1.13.8.tgz',
      '@icqqjs/qqsign': 'file:vendor/icqqjs-qqsign-0.2.13.tgz',
      '@icqqjs/qqsign-linux-x64-gnu': 'file:vendor/icqqjs-qqsign-linux-x64-gnu-0.2.13.tgz',
      '@icqqjs/qqsign-darwin-arm64': '-',
    });
  });

  it('keeps binaries for several targets and lists exactly those in supportedArchitectures', async () => {
    await project({ name: 'bot', dependencies: { '@icqqjs/qqsign': 'latest' } });
    const result = await vendorPrivatePackages(root, { commands: fakeCommands(REGISTRY), scopes: ['@icqqjs'], manager: 'pnpm', platforms: ['linux-x64', 'darwin-arm64'] });
    expect(result.excluded).toEqual([]);
    expect((await readProject()).pnpm.supportedArchitectures).toEqual({ os: ['current', 'darwin', 'linux'], cpu: ['current', 'arm64', 'x64'], libc: ['current', 'glibc'] });
    // Back to one target (remembered from the manifest otherwise): the setting it wrote goes away.
    const again = await vendorPrivatePackages(root, { commands: fakeCommands(REGISTRY), scopes: ['@icqqjs'], manager: 'pnpm', platforms: ['darwin-arm64'] });
    expect(again.excluded).toEqual(['@icqqjs/qqsign-linux-x64-gnu']);
    expect((await readProject()).pnpm.supportedArchitectures).toBeUndefined();
    expect((await readProject()).pnpm.overrides['@icqqjs/qqsign-linux-x64-gnu']).toBe('-');
    const third = await vendorPrivatePackages(root, { commands: fakeCommands(REGISTRY), scopes: ['@icqqjs'], manager: 'pnpm' });
    expect(third.manifest.platforms).toEqual(['darwin-arm64']);
  });

  it('delivers every platform to npm, which installs file: binaries for other platforms fine', async () => {
    await project({ name: 'bot', dependencies: { '@icqqjs/qqsign': 'latest' } });
    const result = await vendorPrivatePackages(root, { commands: fakeCommands(REGISTRY), scopes: ['@icqqjs'], manager: 'npm' });
    expect(result.excluded).toEqual([]);
    expect(result.manifest.platforms).toBeUndefined();
    expect(Object.keys((await readProject()).overrides).sort()).toEqual(['@icqqjs/icqq', '@icqqjs/qqsign', '@icqqjs/qqsign-darwin-arm64', '@icqqjs/qqsign-linux-x64-gnu']);
  });

  it('rejects a malformed platform', () => {
    expect(() => parsePlatformTarget('linux')).toThrow(VendorError);
    expect(() => parsePlatformTarget('darwin-arm64-musl')).toThrow(VendorError);
    expect(parsePlatformTarget('linux-arm64-gnu')).toEqual({ os: 'linux', cpu: 'arm64', libc: 'glibc' });
    expect(parsePlatformTarget('win32-x64')).toEqual({ os: 'win32', cpu: 'x64' });
  });

  it('creates pnpm-workspace.yaml only for a project pinned to pnpm 11, and keeps package.json#pnpm', async () => {
    await project({ name: 'bot', dependencies: { '@wchats/ipad-sign': '0.0.1' } });
    // A local pnpm 11 alone does not create it (pnpm 9 refuses a workspace file without packages): it warns.
    const local = await vendorPrivatePackages(root, { commands: { ...fakeCommands(REGISTRY), pnpmMajor: async () => 11 }, scopes: ['@wchats'], manager: 'pnpm' });
    expect(local.warnings.join('\n')).toContain('packageManager');
    await expect(readFile(join(root, 'pnpm-workspace.yaml'), 'utf8')).rejects.toThrow();
    expect((await readProject()).pnpm.overrides).toEqual({ '@wchats/ipad-sign': 'file:vendor/wchats-ipad-sign-0.0.1.tgz' });

    await writeFile(join(root, 'package.json'), JSON.stringify({ ...(await readProject()), packageManager: 'pnpm@11.2.0' }));
    const pinned = await vendorPrivatePackages(root, { commands: { ...fakeCommands(REGISTRY), pnpmMajor: async () => 9 }, scopes: ['@wchats'], manager: 'pnpm' });
    expect(pinned.warnings).toEqual([]);
    const { parse } = await import('yaml');
    expect(parse(await readFile(join(root, 'pnpm-workspace.yaml'), 'utf8'))).toEqual({ overrides: { '@wchats/ipad-sign': 'file:vendor/wchats-ipad-sign-0.0.1.tgz' } });
    expect(await checkVendoredPackages(root, { manager: 'pnpm' })).toEqual([]);
    // pnpm 11 reads only the workspace file: --check looks there.
    await writeFile(join(root, 'pnpm-workspace.yaml'), 'overrides: {}\n');
    expect((await checkVendoredPackages(root, { manager: 'pnpm' })).map(issue => issue.problem)).toEqual(['missing-override']);
  });

  it('accepts an empty overrides key in pnpm-workspace.yaml', async () => {
    await project({ name: 'bot', dependencies: { '@wchats/ipad-sign': '0.0.1' } });
    await writeFile(join(root, 'pnpm-workspace.yaml'), 'overrides:\n');
    await vendorPrivatePackages(root, { commands: fakeCommands(REGISTRY), scopes: ['@wchats'], manager: 'pnpm' });
    const { parse } = await import('yaml');
    expect(parse(await readFile(join(root, 'pnpm-workspace.yaml'), 'utf8')).overrides).toEqual({ '@wchats/ipad-sign': 'file:vendor/wchats-ipad-sign-0.0.1.tgz' });
  });

  it('refuses to repack where the private registry is not configured (the customer machine), changing nothing', async () => {
    await project({ name: 'bot', dependencies: { '@wchats/ipad-sign': '0.0.1' } });
    await vendorPrivatePackages(root, { commands: fakeCommands(REGISTRY), manager: 'pnpm' });
    const before = await readFile(join(root, 'package.json'), 'utf8');
    const elsewhere = fakeCommands(REGISTRY, {});
    await expect(vendorPrivatePackages(root, { commands: elsewhere, manager: 'pnpm' })).rejects.toThrow(/@wchats 没有配置私有源/u);
    // Nothing was asked from the public registry and nothing changed.
    expect(elsewhere.packed).toEqual([]);
    expect(await readFile(join(root, 'package.json'), 'utf8')).toBe(before);
    expect(await readdir(join(root, 'vendor'))).toContain('wchats-ipad-sign-0.0.1.tgz');
  });

  it('stops when a repacked version differs from the tarball delivered before', async () => {
    await project({ name: 'bot', dependencies: { '@wchats/ipad-sign': '0.0.1' } });
    await vendorPrivatePackages(root, { commands: fakeCommands(REGISTRY), manager: 'pnpm' });
    const tampered = fakeCommands(REGISTRY);
    const pack = tampered.pack;
    tampered.pack = async (...args) => ({ ...(await pack(...args)), integrity: 'sha512-other' });
    await expect(vendorPrivatePackages(root, { commands: tampered, manager: 'pnpm' })).rejects.toThrow(/integrity/u);
  });

  it('leaves a project without private dependencies untouched', async () => {
    await project({ name: 'bot', packageManager: 'pnpm@11.1.0', dependencies: { ms: '^2.1.3' } });
    const before = await readFile(join(root, 'package.json'), 'utf8');
    const result = await vendorPrivatePackages(root, { commands: fakeCommands(REGISTRY), manager: 'pnpm' });
    expect(result.written).toEqual([]);
    expect(await readFile(join(root, 'package.json'), 'utf8')).toBe(before);
    await expect(readFile(join(root, 'pnpm-workspace.yaml'), 'utf8')).rejects.toThrow();
  });

  it('rewrites a package declared in both dependencies and devDependencies', async () => {
    await project({ name: 'bot', dependencies: { '@wchats/ipad-sign': '0.0.1' }, devDependencies: { '@wchats/ipad-sign': '0.0.1' } });
    await vendorPrivatePackages(root, { commands: fakeCommands(REGISTRY), manager: 'pnpm' });
    const manifest = await readProject();
    expect(manifest.dependencies['@wchats/ipad-sign']).toBe('file:vendor/wchats-ipad-sign-0.0.1.tgz');
    expect(manifest.devDependencies['@wchats/ipad-sign']).toBe('file:vendor/wchats-ipad-sign-0.0.1.tgz');
    expect(await checkVendoredPackages(root, { manager: 'pnpm' })).toEqual([]);
  });

  it('reuses the version vendored before for a transitive package that is not in the root node_modules', async () => {
    const registry: Registry = { ...REGISTRY, '@icqqjs/qqsign-linux-x64-gnu': { '0.2.13': {}, '0.2.14': {} } };
    const first: Registry = { ...registry, '@icqqjs/qqsign': { '0.2.13': { optionalDependencies: { '@icqqjs/qqsign-linux-x64-gnu': '^0.2.13' } } } };
    await project({ name: 'bot', dependencies: { '@icqqjs/qqsign': '0.2.13' } });
    const pinned: Registry = { ...first, '@icqqjs/qqsign-linux-x64-gnu': { '0.2.13': {} } };
    await vendorPrivatePackages(root, { commands: fakeCommands(pinned), scopes: ['@icqqjs'], manager: 'pnpm' });
    const again = fakeCommands(first);
    await vendorPrivatePackages(root, { commands: again, scopes: ['@icqqjs'], manager: 'pnpm' });
    expect(again.packed).toContain('@icqqjs/qqsign-linux-x64-gnu@0.2.13');
  });

  it('writes nothing in a dry run', async () => {
    await project({ name: 'bot', dependencies: { '@icqqjs/icqq': 'latest' } });
    const before = await readFile(join(root, 'package.json'), 'utf8');
    const result = await vendorPrivatePackages(root, { commands: fakeCommands(REGISTRY), scopes: ['icqqjs'], dryRun: true, manager: 'pnpm' });
    expect(result.manifest.packages).toHaveLength(3);
    expect(await readFile(join(root, 'package.json'), 'utf8')).toBe(before);
    await expect(readdir(join(root, 'vendor'))).rejects.toThrow();
  });

  it('reports dependencies a customer machine could not install without the token', async () => {
    await project({ name: 'bot', dependencies: { '@icqqjs/icqq': 'latest' } });
    await vendorPrivatePackages(root, { commands: fakeCommands(REGISTRY), scopes: ['@icqqjs'], manager: 'pnpm' });
    expect(await checkVendoredPackages(root, { manager: 'pnpm' })).toEqual([]);

    const manifest = await readProject();
    manifest.devDependencies = { '@icqqjs/qqsign': '^0.2.0' };
    await writeFile(join(root, 'package.json'), JSON.stringify(manifest));
    await rm(join(root, 'vendor', 'icqqjs-icqq-1.13.8.tgz'));
    delete manifest.pnpm.overrides['@icqqjs/qqsign-darwin-arm64'];
    delete manifest.pnpm.overrides['@icqqjs/qqsign-linux-x64-gnu'];
    await writeFile(join(root, 'package.json'), JSON.stringify(manifest));
    expect((await checkVendoredPackages(root, { manager: 'pnpm' })).map(issue => [issue.name, issue.problem])).toEqual([
      ['@icqqjs/qqsign', 'not-vendored'],
      ['@icqqjs/icqq', 'missing-tarball'],
      ['@icqqjs/qqsign-linux-x64-gnu', 'missing-override'],
      ['@icqqjs/qqsign-darwin-arm64', 'missing-override'],
    ]);
  });

  it('fails the check of a project that was never vendored, finding the private scopes from npm config', async () => {
    await project({ name: 'bot', dependencies: { '@icqqjs/icqq': '^1.12.2', ms: '^2.1.3' } });
    const issues = await checkVendoredPackages(root, { commands: fakeCommands(REGISTRY, { '@icqqjs': 'https://npm.pkg.github.com/' }), manager: 'pnpm' });
    expect(issues.map(issue => [issue.name, issue.problem])).toEqual([['@icqqjs/icqq', 'not-vendored']]);
  });

  it('maps a Console install of a vendored package to its tarball', async () => {
    await project({ name: 'bot', dependencies: { '@icqqjs/icqq': 'latest' } });
    await vendorPrivatePackages(root, { commands: fakeCommands(REGISTRY), scopes: ['@icqqjs'], manager: 'pnpm' });
    const manifest = await readVendorManifest(root);
    expect(vendoredInstallSource(manifest, '@icqqjs/icqq')).toBe('@icqqjs/icqq@file:vendor/icqqjs-icqq-1.13.8.tgz');
    expect(vendoredInstallSource(manifest, '@icqqjs/icqq', 'latest')).toBe('@icqqjs/icqq@file:vendor/icqqjs-icqq-1.13.8.tgz');
    expect(vendoredInstallSource(manifest, '@icqqjs/icqq', '^1.13.0')).toBe('@icqqjs/icqq@file:vendor/icqqjs-icqq-1.13.8.tgz');
    expect(vendoredInstallSource(manifest, '@icqqjs/icqq', '2.0.0')).toBeUndefined();
    expect(vendoredInstallSource(manifest, 'zhin.js')).toBeUndefined();
    expect(vendoredInstallSource(undefined, '@icqqjs/icqq')).toBeUndefined();
  });

  it('reads package.json from an npm tarball', () => {
    expect(readTarballManifest(tarball({ name: 'a', version: '1.0.0' }))).toEqual({ name: 'a', version: '1.0.0' });
  });
});
