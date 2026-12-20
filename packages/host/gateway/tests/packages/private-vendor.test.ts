import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import {
  checkVendoredPackages,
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
function fakeCommands(registry: Registry, scopes: Record<string, string> = {}): VendorCommands & { packed: string[] } {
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
      ['@icqqjs/qqsign-darwin-arm64', '0.2.13', false],
      ['@icqqjs/qqsign-linux-x64-gnu', '0.2.13', false],
    ]);
    // Every platform binary is delivered, not only the one for the machine running the command.
    expect((await readdir(join(root, 'vendor'))).sort()).toEqual([
      'icqqjs-icqq-1.13.8.tgz',
      'icqqjs-qqsign-0.2.13.tgz',
      'icqqjs-qqsign-darwin-arm64-0.2.13.tgz',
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
      '@icqqjs/qqsign-darwin-arm64': 'file:vendor/icqqjs-qqsign-darwin-arm64-0.2.13.tgz',
      '@icqqjs/qqsign-linux-x64-gnu': 'file:vendor/icqqjs-qqsign-linux-x64-gnu-0.2.13.tgz',
    });
    // pnpm installs every vendored platform binary instead of skipping (and, on pnpm 10, mislinking) the others.
    expect(manifest.pnpm.supportedArchitectures).toEqual({ os: ['current', 'darwin', 'linux'], cpu: ['current', 'arm64', 'x64'] });
    expect(result.manifest.packages.find(entry => entry.name === '@icqqjs/qqsign-linux-x64-gnu')).toMatchObject({ os: ['linux'], cpu: ['x64'] });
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

  it('prefers the installed version, keeps the original range and cleans up on a re-run', async () => {
    await project({ name: 'bot', dependencies: { '@wchats/ipad': '~0.0.1', '@wchats/ipad-sign': '0.0.1' } });
    const registry: Registry = { ...REGISTRY, '@wchats/ipad': { ...REGISTRY['@wchats/ipad'], '0.0.2': {} } };
    await mkdir(join(root, 'node_modules', '@wchats', 'ipad'), { recursive: true });
    await writeFile(join(root, 'node_modules', '@wchats', 'ipad', 'package.json'), JSON.stringify({ name: '@wchats/ipad', version: '0.0.1' }));
    const commands = fakeCommands(registry, { '@wchats': 'https://npm.pkg.github.com/' });
    await vendorPrivatePackages(root, { commands, manager: 'pnpm' });
    expect(commands.packed).toEqual(['@wchats/ipad@0.0.1', '@wchats/ipad-sign@0.0.1']);
    expect((await readVendorManifest(root))?.packages.find(entry => entry.name === '@wchats/ipad')?.range).toBe('~0.0.1');

    // The installed copy goes away: the re-run resolves the original range again.
    await rm(join(root, 'node_modules'), { recursive: true });
    const again = fakeCommands(registry, { '@wchats': 'https://npm.pkg.github.com/' });
    const result = await vendorPrivatePackages(root, { commands: again, manager: 'pnpm' });
    expect(again.packed[0]).toBe('@wchats/ipad@~0.0.1');
    expect(result.removed).toEqual(['vendor/wchats-ipad-0.0.1.tgz']);
    expect((await readdir(join(root, 'vendor'))).sort()).toEqual(['wchats-ipad-0.0.2.tgz', 'wchats-ipad-sign-0.0.1.tgz', 'zhin-vendor.json']);
    expect((await readProject()).dependencies['@wchats/ipad']).toBe('file:vendor/wchats-ipad-0.0.2.tgz');
  });

  it('restores the range of a package that is no longer treated as private', async () => {
    await project({ name: 'bot', dependencies: { '@wchats/ipad-sign': '0.0.1' }, pnpm: { overrides: { lodash: '4.17.21' } } });
    await vendorPrivatePackages(root, { commands: fakeCommands(REGISTRY, { '@wchats': 'https://npm.pkg.github.com/' }), manager: 'pnpm' });
    await vendorPrivatePackages(root, { commands: fakeCommands(REGISTRY, {}), manager: 'pnpm', scopes: ['@other'] });
    const manifest = await readProject();
    expect(manifest.dependencies['@wchats/ipad-sign']).toBe('0.0.1');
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
      '@icqqjs/qqsign-darwin-arm64': 'file:vendor/icqqjs-qqsign-darwin-arm64-0.2.13.tgz',
      '@icqqjs/qqsign-linux-x64-gnu': 'file:vendor/icqqjs-qqsign-linux-x64-gnu-0.2.13.tgz',
    });
    expect(workspace.supportedArchitectures).toEqual({ os: ['current', 'darwin', 'linux'], cpu: ['current', 'arm64', 'x64'] });
  });

  it('creates pnpm-workspace.yaml only for pnpm 11, which no longer reads package.json#pnpm', async () => {
    await project({ name: 'bot', dependencies: { '@wchats/ipad-sign': '0.0.1' } });
    await vendorPrivatePackages(root, { commands: { ...fakeCommands(REGISTRY), pnpmMajor: async () => 10 }, scopes: ['@wchats'], manager: 'pnpm' });
    await expect(readFile(join(root, 'pnpm-workspace.yaml'), 'utf8')).rejects.toThrow();
    await vendorPrivatePackages(root, { commands: { ...fakeCommands(REGISTRY), pnpmMajor: async () => 11 }, scopes: ['@wchats'], manager: 'pnpm' });
    const { parse } = await import('yaml');
    expect(parse(await readFile(join(root, 'pnpm-workspace.yaml'), 'utf8'))).toEqual({ overrides: { '@wchats/ipad-sign': 'file:vendor/wchats-ipad-sign-0.0.1.tgz' } });
    // pnpm 11 no longer reads package.json#pnpm: the earlier entries are dropped there.
    expect((await readProject()).pnpm).toBeUndefined();
  });

  it('writes nothing in a dry run', async () => {
    await project({ name: 'bot', dependencies: { '@icqqjs/icqq': 'latest' } });
    const before = await readFile(join(root, 'package.json'), 'utf8');
    const result = await vendorPrivatePackages(root, { commands: fakeCommands(REGISTRY), scopes: ['icqqjs'], dryRun: true, manager: 'pnpm' });
    expect(result.manifest.packages).toHaveLength(4);
    expect(await readFile(join(root, 'package.json'), 'utf8')).toBe(before);
    await expect(readdir(join(root, 'vendor'))).rejects.toThrow();
  });

  it('reports dependencies a customer machine could not install without the token', async () => {
    await project({ name: 'bot', dependencies: { '@icqqjs/icqq': 'latest' } });
    await vendorPrivatePackages(root, { commands: fakeCommands(REGISTRY), scopes: ['@icqqjs'], manager: 'pnpm' });
    expect(await checkVendoredPackages(root)).toEqual([]);

    const manifest = await readProject();
    manifest.devDependencies = { '@icqqjs/qqsign': '^0.2.0' };
    await writeFile(join(root, 'package.json'), JSON.stringify(manifest));
    await rm(join(root, 'vendor', 'icqqjs-icqq-1.13.8.tgz'));
    expect((await checkVendoredPackages(root)).map(issue => [issue.name, issue.problem])).toEqual([
      ['@icqqjs/qqsign', 'not-vendored'],
      ['@icqqjs/icqq', 'missing-tarball'],
    ]);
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
