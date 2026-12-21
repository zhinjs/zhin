/**
 * Private-registry dependencies delivered as tarballs inside the project (`zhin vendor`).
 *
 * Some adapters need packages that are only on an authenticated registry (`@icqqjs/*`,
 * `@wchats/*` on GitHub Packages). Installing them on a customer's server would mean handing
 * over the registry token. `vendorPrivatePackages` runs where the token already is: it packs
 * every private package the project needs (direct dependencies and their private dependency
 * closure) into `vendor/`, points `package.json` at those tarballs (`file:vendor/…` plus
 * package-manager overrides for the transitive ones), and records them in
 * `vendor/zhin-vendor.json`. The delivered project then installs without any token.
 *
 * Per-platform binaries (`@icqqjs/qqsign-linux-x64-gnu`, …) are kept for the target platforms only
 * (default `linux-x64`), and for pnpm the others are removed with a `-` override: pnpm 10 / 11
 * link a skipped `file:` tarball as the bare file and the install fails with ENOTDIR, so no
 * vendored binary may be one the installing machine skips. npm / yarn / bun get every platform.
 *
 * The gateway reads the manifest so that a Console install of a vendored package uses the
 * tarball instead of the registry ({@link vendoredInstallSource}).
 */
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { Document, isMap, isScalar, parseDocument } from 'yaml';
import { gunzipSync } from 'node:zlib';
import { detectPackageManager, resolveCommand, type PackageManagerName } from '../onboarding/package-manager.js';

/** The `semver` functions vendoring uses (the package ships no types). */
const semver = createRequire(import.meta.url)('semver') as {
  validRange(range: string): string | null;
  satisfies(version: string, range: string): boolean;
};

export const VENDOR_DIRECTORY = 'vendor';
export const VENDOR_MANIFEST_FILE = 'zhin-vendor.json';

export interface VendoredPackage {
  readonly name: string;
  readonly version: string;
  /** Project-relative path with forward slashes, e.g. `vendor/icqqjs-icqq-1.13.8.tgz`. */
  readonly file: string;
  readonly integrity: string;
  /** Range the project asked for (direct dependencies) or the first dependent's range. */
  readonly range: string;
  /** Declared by the project itself (as opposed to reached through another vendored package). */
  readonly direct: boolean;
  /** The `os` / `cpu` / `libc` a platform binary (`@icqqjs/qqsign-linux-x64-gnu`) declares. */
  readonly os?: readonly string[];
  readonly cpu?: readonly string[];
  readonly libc?: readonly string[];
}

export interface VendorManifest {
  readonly version: 1;
  /** Scopes treated as private when the manifest was written, e.g. `@icqqjs`. */
  readonly scopes: readonly string[];
  readonly packages: readonly VendoredPackage[];
  /** Target platforms for pnpm (`linux-x64`, `linux-arm64-musl`, …). */
  readonly platforms?: readonly string[];
  /** Platform binaries left out for pnpm (overridden to `-`). */
  readonly excluded?: readonly string[];
}

/** What packing one package produced. */
export interface PackedTarball {
  readonly name: string;
  readonly version: string;
  /** File name inside the destination directory. */
  readonly filename: string;
  readonly integrity: string;
}

export interface VendorCommands {
  /** Registry URL npm uses for `@scope` in `cwd` (`npm config get @scope:registry`); `undefined` when unset. */
  scopeRegistry(scope: string, cwd: string): Promise<string | undefined>;
  /** Default registry in `cwd` (`npm config get registry`). */
  defaultRegistry(cwd: string): Promise<string>;
  /** `npm pack <spec> --pack-destination <destination>` run in `cwd`. */
  pack(spec: string, destination: string, cwd: string): Promise<PackedTarball>;
  /** Major version of the pnpm that installs in `cwd`; `undefined` when unknown. */
  pnpmMajor?(cwd: string): Promise<number | undefined>;
}

export interface VendorOptions {
  /** Private scopes (`@icqqjs`). Default: every scope of a dependency whose registry differs from the default registry. */
  readonly scopes?: readonly string[];
  /** Only report what would be packed; nothing is written. */
  readonly dryRun?: boolean;
  /** Injection point for tests. */
  readonly commands?: VendorCommands;
  /**
   * Platforms the delivered project installs on, `os-cpu[-libc]` (`linux-x64`, `linux-arm64-musl`,
   * `darwin-arm64`). pnpm only; default: the previous run's, else `linux-x64`.
   */
  readonly platforms?: readonly string[];
  /** Package manager whose override field is written; detected from the project otherwise. */
  readonly manager?: PackageManagerName;
  readonly onProgress?: (message: string) => void;
}

export interface VendorResult {
  readonly manifest: VendorManifest;
  /** Previously vendored tarballs that are no longer needed and were removed (or would be, in a dry run). */
  readonly removed: readonly string[];
  /** Ranges a vendored package does not satisfy (one version per name is delivered). */
  readonly conflicts: readonly { readonly name: string; readonly range: string; readonly version: string; readonly requiredBy: string }[];
  /** Direct dependencies put back to the range they were vendored from (no longer private). */
  readonly restored: readonly string[];
  /** Platform binaries left out for pnpm (not one of the target platforms). */
  readonly excluded: readonly string[];
  /** Things the caller should tell the user (e.g. a pnpm 11 machine without a pin). */
  readonly warnings: readonly string[];
  /** Project files written (relative), empty in a dry run. */
  readonly written: readonly string[];
  readonly manager: PackageManagerName;
  readonly dryRun: boolean;
}

export class VendorError extends Error {
  override readonly name = 'VendorError';
}

type DependencyField = 'dependencies' | 'optionalDependencies' | 'devDependencies';
const DIRECT_FIELDS: readonly DependencyField[] = ['dependencies', 'optionalDependencies', 'devDependencies'];
const CLOSURE_FIELDS = ['dependencies', 'optionalDependencies', 'peerDependencies'] as const;
const SCOPE = /^@[a-z0-9][a-z0-9._-]*$/u;

interface ProjectManifest {
  [key: string]: unknown;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  overrides?: Record<string, unknown>;
  resolutions?: Record<string, unknown>;
  pnpm?: { [key: string]: unknown; overrides?: Record<string, unknown> };
}

function scopeOf(name: string): string | undefined {
  return name.startsWith('@') ? name.slice(0, name.indexOf('/')) : undefined;
}

function vendorPath(filename: string): string {
  return posix.join(VENDOR_DIRECTORY, filename);
}

function fileSpec(file: string): string {
  return `file:${file}`;
}

function isVendorSpec(spec: unknown): spec is string {
  return typeof spec === 'string' && spec.startsWith(`file:${VENDOR_DIRECTORY}/`);
}

function normalizeRegistry(url: string | undefined): string | undefined {
  const value = url?.trim();
  if (!value || value === 'undefined' || value === 'null') return undefined;
  return value.endsWith('/') ? value : `${value}/`;
}

/** Reads `vendor/zhin-vendor.json`; `undefined` when the project has none or it is unreadable. */
export async function readVendorManifest(projectRoot: string): Promise<VendorManifest | undefined> {
  let raw: string;
  try {
    raw = await readFile(join(projectRoot, VENDOR_DIRECTORY, VENDOR_MANIFEST_FILE), 'utf8');
  } catch {
    return undefined;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<VendorManifest>;
    if (parsed.version !== 1 || !Array.isArray(parsed.packages)) return undefined;
    const packages = parsed.packages.filter((entry): entry is VendoredPackage => Boolean(entry)
      && typeof entry.name === 'string' && typeof entry.version === 'string'
      && typeof entry.file === 'string' && entry.file.startsWith(`${VENDOR_DIRECTORY}/`) && !entry.file.includes('..')
      && typeof entry.range === 'string' && entry.range.length > 0);
    return Object.freeze({
      version: 1,
      scopes: Object.freeze((Array.isArray(parsed.scopes) ? parsed.scopes : []).filter((scope): scope is string => typeof scope === 'string')),
      packages: Object.freeze(packages.map(entry => Object.freeze({ ...entry }))),
      ...(Array.isArray(parsed.platforms) ? { platforms: Object.freeze(parsed.platforms.filter((item): item is string => typeof item === 'string')) } : {}),
      ...(Array.isArray(parsed.excluded) ? { excluded: Object.freeze(parsed.excluded.filter((item): item is string => typeof item === 'string')) } : {}),
    });
  } catch {
    return undefined;
  }
}

/**
 * The source a package manager should install `name` from when the project vendors it:
 * `name@file:vendor/…`, or `undefined` (use the registry). An explicit version that the vendored
 * tarball does not match is left to the registry, so the caller sees the registry's answer.
 */
export function vendoredInstallSource(manifest: VendorManifest | undefined, name: string, version?: string): string | undefined {
  const entry = manifest?.packages.find(item => item.name === name);
  if (!entry) return undefined;
  if (version !== undefined && version !== 'latest' && version !== entry.version
    && !(semver.validRange(version) && semver.satisfies(entry.version, version))) return undefined;
  return `${name}@${fileSpec(entry.file)}`;
}

interface TarEntry {
  readonly header: number;
  readonly size: number;
  /** A pax header in front of the entry overrides its size: rewriting it is refused. */
  readonly paxSize: boolean;
}

/** Locates `<top>/package.json` in an uncompressed npm tarball (ustar, pax `x`, GNU `L`). */
function findManifestEntry(data: Buffer): TarEntry {
  let offset = 0;
  let longName: string | undefined;
  let paxSize = false;
  while (offset + 512 <= data.length) {
    const header = data.subarray(offset, offset + 512);
    if (header.every(byte => byte === 0)) break;
    const field = (start: number, length: number) => {
      const slice = header.subarray(start, start + length);
      const end = slice.indexOf(0);
      return slice.subarray(0, end < 0 ? length : end).toString('utf8');
    };
    const size = Number.parseInt(field(124, 12).trim() || '0', 8);
    const type = field(156, 1);
    const body = data.subarray(offset + 512, offset + 512 + size);
    const at = offset;
    offset += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x') {
      const text = body.toString('utf8');
      longName = /(?:^|\n)\d+ path=([^\n]*)\n/u.exec(text)?.[1];
      paxSize = /(?:^|\n)\d+ size=/u.test(text);
      continue;
    }
    if (type === 'L') {
      longName = body.toString('utf8').replace(/\0+$/u, '');
      continue;
    }
    const prefix = field(345, 155);
    const name = longName ?? (prefix ? `${prefix}/${field(0, 100)}` : field(0, 100));
    const sizeFromPax = paxSize;
    longName = undefined;
    paxSize = false;
    if ((type === '0' || type === '' || type === '\0') && name.split('/').slice(1).join('/') === 'package.json') {
      return { header: at, size, paxSize: sizeFromPax };
    }
  }
  throw new VendorError('tarball has no package.json');
}

/** Reads `package/package.json` from an npm tarball (gzip + ustar/pax). */
export function readTarballManifest(tarball: Buffer): Record<string, unknown> {
  const data = gunzipSync(tarball);
  const entry = findManifestEntry(data);
  return JSON.parse(data.subarray(entry.header + 512, entry.header + 512 + entry.size).toString('utf8')) as Record<string, unknown>;
}

function run(command: string, args: readonly string[], cwd: string): Promise<string> {
  const resolved = resolveCommand(command, args);
  return new Promise((resolvePromise, reject) => {
    execFile(resolved.command, [...resolved.args], {
      cwd,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
      env: { ...process.env, npm_config_update_notifier: 'false', npm_config_fund: 'false', npm_config_audit: 'false' },
      ...(resolved.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
    }, (error, stdout, stderr) => {
      if (error) {
        const detail = `${stderr ?? ''}`.split('\n').filter(line => /\bERR!|error|403|401|404/iu.test(line)).slice(0, 6).join('\n');
        reject(new VendorError(`${command} ${args.join(' ')} failed${detail ? `:\n${detail}` : ''}`));
      } else resolvePromise(stdout);
    });
  });
}

/** Default commands: the npm CLI, so the project's and the user's `.npmrc` (registry tokens included) apply. */
export const npmVendorCommands: VendorCommands = {
  async scopeRegistry(scope, cwd) {
    return normalizeRegistry(await run('npm', ['config', 'get', `${scope}:registry`], cwd));
  },
  async defaultRegistry(cwd) {
    return normalizeRegistry(await run('npm', ['config', 'get', 'registry'], cwd)) ?? 'https://registry.npmjs.org/';
  },
  async pnpmMajor(cwd) {
    try {
      const major = Number.parseInt((await run('pnpm', ['--version'], cwd)).trim(), 10);
      return Number.isFinite(major) ? major : undefined;
    } catch {
      return undefined;
    }
  },
  async pack(spec, destination, cwd) {
    const stdout = await run('npm', ['pack', spec, '--json', '--pack-destination', destination, '--ignore-scripts'], cwd);
    const start = stdout.indexOf('[');
    const parsed = JSON.parse(start < 0 ? stdout : stdout.slice(start)) as { name?: string; version?: string; filename?: string; integrity?: string }[];
    const entry = parsed[0];
    if (!entry?.name || !entry.version || !entry.filename || !entry.integrity) throw new VendorError(`npm pack ${spec} returned no tarball`);
    return { name: entry.name, version: entry.version, filename: entry.filename.split(/[\\/]/u).pop()!, integrity: entry.integrity };
  },
};

async function installedVersion(projectRoot: string, name: string): Promise<string | undefined> {
  try {
    const manifest = JSON.parse(await readFile(join(projectRoot, 'node_modules', name, 'package.json'), 'utf8')) as { version?: unknown };
    return typeof manifest.version === 'string' ? manifest.version : undefined;
  } catch {
    return undefined;
  }
}

function overridesOf(project: ProjectManifest, manager: PackageManagerName): Record<string, unknown> {
  if (manager === 'pnpm') return { ...(project.pnpm?.overrides ?? {}) };
  if (manager === 'npm') return { ...(project.overrides ?? {}) };
  return { ...(project.resolutions ?? {}) };
}

function withOverrides(project: ProjectManifest, manager: PackageManagerName, overrides: Record<string, unknown>): ProjectManifest {
  const value = Object.keys(overrides).length ? overrides : undefined;
  const next: ProjectManifest = { ...project };
  if (manager === 'pnpm') {
    const pnpm = { ...(project.pnpm ?? {}) };
    if (value) pnpm.overrides = value;
    else delete pnpm.overrides;
    if (Object.keys(pnpm).length) next.pnpm = pnpm;
    else delete next.pnpm;
  } else if (manager === 'npm') {
    if (value) next.overrides = value;
    else delete next.overrides;
  } else if (value) next.resolutions = value;
  else delete next.resolutions;
  return next;
}

interface PlatformTarget {
  readonly os: string;
  readonly cpu: string;
  /** Linux only. */
  readonly libc?: 'glibc' | 'musl';
}

export const DEFAULT_VENDOR_PLATFORMS: readonly string[] = Object.freeze(['linux-x64']);

/** `linux-x64`, `linux-x64-musl`, `linux-arm64-gnu`, `darwin-arm64`, `win32-x64`. */
export function parsePlatformTarget(value: string): PlatformTarget {
  const match = /^([a-z0-9]+)-([a-z0-9]+)(?:-(glibc|gnu|musl))?$/u.exec(value.trim().toLowerCase());
  if (!match) throw new VendorError(`无效的平台：${value}（写法如 linux-x64、linux-arm64-musl、darwin-arm64）`);
  const [, os, cpu, libc] = match;
  if (libc && os !== 'linux') throw new VendorError(`只有 linux 平台能指定 libc：${value}`);
  return Object.freeze({ os: os!, cpu: cpu!, ...(os === 'linux' ? { libc: libc === 'musl' ? 'musl' as const : 'glibc' as const } : {}) });
}

function allows(list: readonly string[] | undefined, value: string): boolean {
  if (!list?.length) return true;
  if (list.includes(value)) return true;
  if (list.includes(`!${value}`)) return false;
  return list.every(item => item.startsWith('!'));
}

function runsOn(entry: Pick<VendoredPackage, 'os' | 'cpu' | 'libc'>, target: PlatformTarget): boolean {
  return allows(entry.os, target.os) && allows(entry.cpu, target.cpu) && (!target.libc || allows(entry.libc, target.libc));
}

/** pnpm `supportedArchitectures` for several targets (plus the installing machine), else `undefined`. */
function architecturesFor(targets: readonly PlatformTarget[]): Record<string, string[]> | undefined {
  if (targets.length < 2) return undefined;
  const unique = (values: (string | undefined)[]) => ['current', ...[...new Set(values.filter((value): value is string => Boolean(value)))].sort()];
  const libc = targets.some(target => target.libc);
  return { os: unique(targets.map(target => target.os)), cpu: unique(targets.map(target => target.cpu)), ...(libc ? { libc: unique(targets.map(target => target.libc)) } : {}) };
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

interface VendorOverrides {
  /** name → `file:vendor/…` or `-`. */
  readonly entries: ReadonlyMap<string, string>;
  /** Names an earlier run wrote (`file:vendor/…` values, and its excluded names), for cleanup. */
  readonly stale: ReadonlySet<string>;
}

/** `pnpm-workspace.yaml` with the vendored overrides (stale ones removed); other content kept. */
function workspaceWithVendor(text: string, overridesPlan: VendorOverrides, architectures: { next?: Record<string, string[]>; previous?: Record<string, string[]> }): string {
  const document = text.trim() ? parseDocument(text) : new Document({});
  if (!isMap(document.contents)) throw new VendorError('pnpm-workspace.yaml 不是 YAML 映射，无法写入 overrides');
  const overrides = document.get('overrides');
  // `overrides:` with nothing under it (null) would make setIn throw.
  if (document.has('overrides') && !isMap(overrides)) {
    const node = document.get('overrides', true);
    if (!(isScalar(node) && node.value === null)) throw new VendorError('pnpm-workspace.yaml 的 overrides 不是映射，无法写入');
    document.delete('overrides');
  } else if (isMap(overrides)) {
    for (const item of [...overrides.items]) {
      const key = String((item.key as { value?: unknown } | null)?.value ?? item.key);
      const value = (item.value as { value?: unknown } | null)?.value;
      const ours = isVendorSpec(value) || (value === '-' && overridesPlan.stale.has(key));
      if (ours && !overridesPlan.entries.has(key)) overrides.delete(item.key);
    }
  }
  for (const [name, value] of overridesPlan.entries) document.setIn(['overrides', name], value);
  if (isMap(document.get('overrides')) && !(document.get('overrides') as { items: unknown[] }).items.length) document.delete('overrides');
  const current = document.get('supportedArchitectures');
  const currentJson = current && typeof current === 'object' && 'toJSON' in current ? (current as { toJSON(): unknown }).toJSON() : current;
  if (architectures.next) document.set('supportedArchitectures', architectures.next);
  else if (architectures.previous && sameJson(currentJson, architectures.previous)) document.delete('supportedArchitectures');
  return document.toString();
}

/** Major of the pnpm a project pins (`packageManager: pnpm@11.2.0`), else `undefined`. */
function pinnedPnpmMajor(project: ProjectManifest): number | undefined {
  const match = typeof project.packageManager === 'string' ? /^pnpm@v?(\d+)/u.exec(project.packageManager) : null;
  return match ? Number(match[1]) : undefined;
}

/**
 * Packs the project's private-registry dependencies into `vendor/` and points `package.json` at
 * them. Run it where the registry token is; install afterwards to refresh the lockfile.
 */
export async function vendorPrivatePackages(projectRoot: string, options: VendorOptions = {}): Promise<VendorResult> {
  const commands = options.commands ?? npmVendorCommands;
  const progress = options.onProgress ?? (() => undefined);
  const dryRun = options.dryRun === true;
  const manager = options.manager ?? await detectPackageManager(projectRoot);
  const manifestPath = join(projectRoot, 'package.json');
  const project = JSON.parse(await readFile(manifestPath, 'utf8')) as ProjectManifest;
  const previous = await readVendorManifest(projectRoot);
  const previousByName = new Map(previous?.packages.map(entry => [entry.name, entry]) ?? []);

  // Direct dependencies with the range the project asked for (a vendored entry keeps its original range).
  // A package declared in several fields (dependencies and devDependencies) is rewritten in all of them.
  const direct = new Map<string, { range: string; fields: DependencyField[] }>();
  for (const field of DIRECT_FIELDS) {
    for (const [name, spec] of Object.entries(project[field] ?? {})) {
      if (typeof spec !== 'string') continue;
      const range = isVendorSpec(spec) ? previousByName.get(name)?.range : spec;
      if (range === undefined) continue;
      const known = direct.get(name);
      if (known) known.fields.push(field);
      else direct.set(name, { range, fields: [field] });
    }
  }

  let scopes: string[];
  if (options.scopes?.length) {
    scopes = [...new Set(options.scopes.map(scope => (scope.startsWith('@') ? scope : `@${scope}`).toLowerCase()))];
    const invalid = scopes.find(scope => !SCOPE.test(scope));
    if (invalid) throw new VendorError(`无效的 scope：${invalid}`);
  } else {
    // Scopes vendored before stay private: on a machine without that registry configured (the
    // customer's, or one whose token lives elsewhere) a re-run must not undo the vendoring.
    scopes = await detectPrivateScopes(projectRoot, [...direct.keys()], commands, previous?.scopes ?? []);
  }
  // Packing a private scope from a registry that is not its private one would ask the public
  // registry for those names (404 at best, someone else's package at worst): refuse instead.
  const used = new Set([...direct.keys()].map(scopeOf).filter((scope): scope is string => scope !== undefined && scopes.includes(scope)));
  const fallbackRegistry = used.size ? await commands.defaultRegistry(projectRoot) : undefined;
  for (const scope of used) {
    const registry = await commands.scopeRegistry(scope, projectRoot);
    if (!registry || registry === fallbackRegistry) {
      throw new VendorError(`${scope} 没有配置私有源（npm config get ${scope}:registry），无法重新打包：请在有私有源和令牌的机器上运行；只检查已打包的内容用 zhin vendor --check`);
    }
  }
  const isPrivate = (name: string) => {
    const scope = scopeOf(name);
    return scope !== undefined && scopes.includes(scope);
  };

  const platformNames = [...new Set((options.platforms?.length ? options.platforms : previous?.platforms?.length ? previous.platforms : DEFAULT_VENDOR_PLATFORMS)
    .map(value => value.trim().toLowerCase()))];
  const targets = platformNames.map(parsePlatformTarget);
  const filterPlatforms = manager === 'pnpm';
  const excluded = new Set<string>();

  const packed = new Map<string, VendoredPackage>();
  const conflicts: { name: string; range: string; version: string; requiredBy: string }[] = [];
  const queue: { name: string; range: string; requiredBy: string; direct: boolean }[] = [...direct]
    .filter(([name]) => isPrivate(name))
    .map(([name, { range }]) => ({ name, range, requiredBy: 'package.json', direct: true }));
  const vendorDir = join(projectRoot, VENDOR_DIRECTORY);
  const packDir = dryRun ? join(projectRoot, '.zhin', 'vendor-dry-run') : vendorDir;
  if (queue.length) await mkdir(packDir, { recursive: true });

  try {
    while (queue.length) {
      const item = queue.shift()!;
      const existing = packed.get(item.name);
      if (excluded.has(item.name)) continue;
      if (existing) {
        if (semver.validRange(item.range) && !semver.satisfies(existing.version, item.range)) {
          conflicts.push({ name: item.name, range: item.range, version: existing.version, requiredBy: item.requiredBy });
        }
        continue;
      }
      // Deliver what the project was tested with: the installed version, else the one vendored
      // before (transitive packages are not in the root node_modules), when it satisfies the range.
      const fits = (version: string | undefined) => version !== undefined && (!semver.validRange(item.range) || semver.satisfies(version, item.range));
      const installed = await installedVersion(projectRoot, item.name);
      const before = previousByName.get(item.name)?.version;
      const pinned = fits(installed) ? installed : fits(before) ? before : undefined;
      const spec = `${item.name}@${pinned ?? item.range}`;
      progress(`打包 ${spec}`);
      const tarball = await commands.pack(spec, packDir, projectRoot);
      if (tarball.name !== item.name) throw new VendorError(`npm pack ${spec} 返回了 ${tarball.name}`);
      const tarballPath = join(packDir, tarball.filename);
      const dependencies = readTarballManifest(await readFile(tarballPath));
      const platform: { os?: readonly string[]; cpu?: readonly string[]; libc?: readonly string[] } = {};
      for (const key of ['os', 'cpu', 'libc'] as const) {
        const value = dependencies[key];
        if (Array.isArray(value) && value.every(entry => typeof entry === 'string') && value.length) platform[key] = Object.freeze([...value as string[]]);
      }
      if (filterPlatforms && (platform.os || platform.cpu) && !targets.some(target => runsOn(platform, target))) {
        excluded.add(item.name);
        await rm(tarballPath, { force: true });
        continue;
      }
      const integrity = tarball.integrity;
      const earlier = previousByName.get(item.name);
      if (earlier && earlier.version === tarball.version && earlier.integrity !== integrity) {
        throw new VendorError(`${item.name}@${tarball.version} 的内容和上次打包的不一样（integrity 变了），已停止：请确认私有源配置正确`);
      }
      packed.set(item.name, Object.freeze({
        name: item.name,
        version: tarball.version,
        file: vendorPath(tarball.filename),
        integrity,
        range: item.range,
        direct: item.direct,
        ...platform,
      }));
      const peerMeta = (dependencies.peerDependenciesMeta ?? {}) as Record<string, { optional?: unknown } | undefined>;
      for (const field of CLOSURE_FIELDS) {
        const entries = dependencies[field];
        if (!entries || typeof entries !== 'object') continue;
        for (const [name, range] of Object.entries(entries as Record<string, unknown>)) {
          if (typeof range !== 'string' || !isPrivate(name)) continue;
          // An optional peer the project does not install itself is not needed.
          if (field === 'peerDependencies' && peerMeta[name]?.optional === true && !direct.has(name)) continue;
          queue.push({ name, range, requiredBy: `${item.name}@${tarball.version}`, direct: direct.has(name) });
        }
      }
    }
  } finally {
    if (dryRun) await rm(packDir, { recursive: true, force: true });
  }

  const packages = [...packed.values()].sort((a, b) => a.name.localeCompare(b.name));
  const excludedNames = [...excluded].sort();
  const manifest: VendorManifest = Object.freeze({
    version: 1,
    scopes: Object.freeze([...scopes]),
    packages: Object.freeze(packages),
    ...(filterPlatforms ? { platforms: Object.freeze(platformNames), excluded: Object.freeze(excludedNames) } : {}),
  });
  const keep = new Set(packages.map(entry => entry.file));
  const removed = (previous?.packages ?? []).map(entry => entry.file).filter(file => !keep.has(file));

  const restored = (previous?.packages ?? [])
    .filter(entry => !packed.has(entry.name) && DIRECT_FIELDS.some(field => isVendorSpec(project[field]?.[entry.name])))
    .map(entry => entry.name);
  const written: string[] = [];
  const warnings: string[] = [];
  // Nothing private and nothing vendored before: leave every file alone.
  if (!dryRun && (packages.length || excludedNames.length || previous)) {
    for (const file of removed) await rm(join(projectRoot, ...file.split('/')), { force: true });
    let next: ProjectManifest = { ...project };
    for (const entry of packages) {
      for (const field of direct.get(entry.name)?.fields ?? []) {
        next = { ...next, [field]: { ...(next[field] ?? {}), [entry.name]: fileSpec(entry.file) } };
      }
    }
    // A direct dependency that is no longer private goes back to the range it was vendored from.
    for (const entry of previous?.packages ?? []) {
      if (packed.has(entry.name)) continue;
      for (const field of DIRECT_FIELDS) {
        if (isVendorSpec(next[field]?.[entry.name])) next = { ...next, [field]: { ...next[field], [entry.name]: entry.range } };
      }
    }
    // package.json#pnpm is read by pnpm 9 and 10, pnpm-workspace.yaml by pnpm 10 and 11 (pnpm 11
    // only warns about package.json#pnpm; pnpm 9 refuses a pnpm-workspace.yaml without packages).
    // So: always package.json, and the workspace file when it exists or the project uses pnpm 11+.
    const entries = new Map<string, string>();
    // Every vendored package, direct ones included: a private package's own dependency on another
    // one (`@icqqjs/icqq` → `@icqqjs/qqsign`) would otherwise still be fetched from the registry.
    for (const entry of packages) entries.set(entry.name, fileSpec(entry.file));
    // pnpm drops binaries for other platforms (`-`) instead of asking the private registry for them.
    for (const name of excludedNames) entries.set(name, '-');
    const plan: VendorOverrides = { entries, stale: new Set(previous?.excluded ?? []) };
    const overrides = overridesOf(next, manager);
    for (const [name, value] of Object.entries(overrides)) {
      const ours = isVendorSpec(value) || (value === '-' && plan.stale.has(name));
      if (ours && !entries.has(name)) delete overrides[name];
    }
    for (const [name, value] of entries) overrides[name] = value;
    next = withOverrides(next, manager, overrides);
    const architectures = {
      next: filterPlatforms && packages.some(entry => entry.os || entry.cpu) ? architecturesFor(targets) : undefined,
      previous: previous?.platforms ? architecturesFor(previous.platforms.map(parsePlatformTarget)) : undefined,
    };
    if (manager === 'pnpm') {
      const pnpm = { ...(next.pnpm ?? {}) };
      if (architectures.next) pnpm.supportedArchitectures = architectures.next;
      else if (architectures.previous && sameJson(pnpm.supportedArchitectures, architectures.previous)) delete pnpm.supportedArchitectures;
      next = Object.keys(pnpm).length ? { ...next, pnpm } : (({ pnpm: _drop, ...rest }) => rest)(next);
    }
    // package.json#pnpm is read by pnpm 9 and 10, pnpm-workspace.yaml by pnpm 10 and 11 (pnpm 11
    // only warns about package.json#pnpm; pnpm 9 refuses a pnpm-workspace.yaml without packages).
    // So: always package.json, and the workspace file when it exists or the project uses pnpm 11+.
    if (manager === 'pnpm') {
      const workspacePath = join(projectRoot, 'pnpm-workspace.yaml');
      const workspace = await readFile(workspacePath, 'utf8').catch(() => undefined);
      // Created only for a project pinned to pnpm 11+: pnpm 9 (the production Dockerfile's) refuses
      // a pnpm-workspace.yaml without `packages`, so the local pnpm alone does not decide.
      const pinned = pinnedPnpmMajor(project);
      if (workspace === undefined && pinned === undefined) {
        const local = await commands.pnpmMajor?.(projectRoot);
        if (local !== undefined && local >= 11) {
          warnings.push(`本机是 pnpm ${local}，它只读 pnpm-workspace.yaml 的 overrides；项目没有该文件也没有 packageManager，overrides 只写进了 package.json。客户机器用 pnpm 11 时请先在 package.json 写 "packageManager": "pnpm@${local}.x.x" 再运行 zhin vendor`);
        }
      }
      if (workspace !== undefined || (pinned !== undefined && pinned >= 11)) {
        const text = workspaceWithVendor(workspace ?? '', plan, architectures);
        if (text !== workspace) {
          await writeFile(workspacePath, text);
          written.push('pnpm-workspace.yaml');
        }
      }
    }
    const indent = /^(\s+)"/mu.exec(await readFile(manifestPath, 'utf8'))?.[1] ?? '  ';
    const projectText = `${JSON.stringify(next, null, indent)}\n`;
    if (projectText !== await readFile(manifestPath, 'utf8')) {
      await writeFile(manifestPath, projectText);
      written.push('package.json');
    }
    if (packages.length) {
      const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
      const manifestPathOnDisk = join(vendorDir, VENDOR_MANIFEST_FILE);
      if (manifestText !== await readFile(manifestPathOnDisk, 'utf8').catch(() => undefined)) {
        await writeFile(manifestPathOnDisk, manifestText);
        written.push(`${VENDOR_DIRECTORY}/${VENDOR_MANIFEST_FILE}`);
      }
    } else if (previous) {
      await rm(join(vendorDir, VENDOR_MANIFEST_FILE), { force: true });
    }
  }

  return Object.freeze({
    manifest,
    removed: Object.freeze(removed),
    conflicts: Object.freeze(conflicts),
    restored: Object.freeze(restored),
    excluded: Object.freeze(excludedNames),
    warnings: Object.freeze(warnings),
    written: Object.freeze(written),
    manager,
    dryRun,
  });
}

/**
 * Scopes whose registry (npm config in `projectRoot`) differs from the default registry, plus
 * `known` (scopes vendored before), sorted.
 */
async function detectPrivateScopes(projectRoot: string, names: readonly string[], commands: VendorCommands, known: readonly string[]): Promise<string[]> {
  const scopes = new Set(known);
  const candidates = new Set(names.map(scopeOf).filter((scope): scope is string => Boolean(scope) && !scopes.has(scope!)));
  if (candidates.size) {
    const fallback = await commands.defaultRegistry(projectRoot);
    for (const scope of candidates) {
      const registry = await commands.scopeRegistry(scope, projectRoot);
      if (registry && registry !== fallback) scopes.add(scope);
    }
  }
  return [...scopes].sort();
}

export interface VendorCheckIssue {
  readonly name: string;
  readonly problem: 'not-vendored' | 'missing-tarball' | 'not-in-manifest' | 'missing-override';
  readonly detail: string;
}

export interface VendorCheckOptions {
  readonly scopes?: readonly string[];
  /** Used only to find private scopes when the project has no manifest and no scopes are given. */
  readonly commands?: VendorCommands;
  readonly manager?: PackageManagerName;
}

/**
 * Checks that a project can install without the private registry: every dependency in a private
 * scope points at `vendor/`, every tarball the manifest lists exists, and every vendored package
 * has its override. No registry access (scopes come from the manifest, `scopes`, or npm config).
 */
export async function checkVendoredPackages(projectRoot: string, options: VendorCheckOptions = {}): Promise<readonly VendorCheckIssue[]> {
  const project = JSON.parse(await readFile(join(projectRoot, 'package.json'), 'utf8')) as ProjectManifest;
  const manifest = await readVendorManifest(projectRoot);
  const given = (options.scopes ?? []).map(scope => (scope.startsWith('@') ? scope : `@${scope}`).toLowerCase());
  const names = DIRECT_FIELDS.flatMap(field => Object.keys(project[field] ?? {}));
  const scopes = new Set(given.length || manifest
    ? [...given, ...(manifest?.scopes ?? [])]
    : await detectPrivateScopes(projectRoot, names, options.commands ?? npmVendorCommands, []));
  const listed = new Map(manifest?.packages.map(entry => [entry.name, entry]) ?? []);
  const issues: VendorCheckIssue[] = [];
  for (const field of DIRECT_FIELDS) {
    for (const [name, spec] of Object.entries(project[field] ?? {})) {
      const scope = scopeOf(name);
      if (!scope || !scopes.has(scope)) continue;
      if (!isVendorSpec(spec)) issues.push({ name, problem: 'not-vendored', detail: `${field} 里是 ${String(spec)}，客户机器安装时需要私有源令牌` });
      else if (!listed.has(name)) issues.push({ name, problem: 'not-in-manifest', detail: `${VENDOR_DIRECTORY}/${VENDOR_MANIFEST_FILE} 没有记录 ${name}` });
    }
  }
  for (const entry of listed.values()) {
    const exists = await access(join(projectRoot, ...entry.file.split('/'))).then(() => true, () => false);
    if (!exists) issues.push({ name: entry.name, problem: 'missing-tarball', detail: `缺少 ${entry.file}` });
    for (const field of DIRECT_FIELDS) {
      const spec = project[field]?.[entry.name];
      if (isVendorSpec(spec) && spec !== fileSpec(entry.file)) {
        issues.push({ name: entry.name, problem: 'not-in-manifest', detail: `${field} 指向 ${spec}，清单里是 ${entry.file}` });
      }
    }
  }
  // Each place the installing package manager reads must be complete: package.json for npm /
  // yarn / bun and pnpm 9–10, pnpm-workspace.yaml for pnpm 10–11 when it exists or pnpm 11 is pinned.
  const manager = options.manager ?? await detectPackageManager(projectRoot);
  const sources: { readonly label: string; readonly overrides: Record<string, unknown> }[] = [];
  const pinned = pinnedPnpmMajor(project);
  if (manager !== 'pnpm' || pinned === undefined || pinned < 11) {
    sources.push({ label: manager === 'pnpm' ? 'package.json 的 pnpm.overrides' : `${manager} 的 overrides`, overrides: overridesOf(project, manager) });
  }
  if (manager === 'pnpm') {
    const workspace = await readFile(join(projectRoot, 'pnpm-workspace.yaml'), 'utf8').catch(() => undefined);
    if (workspace !== undefined || (pinned !== undefined && pinned >= 11)) {
      const parsed = workspace ? (parseDocument(workspace).toJS() as { overrides?: Record<string, unknown> } | null) : null;
      sources.push({ label: 'pnpm-workspace.yaml 的 overrides', overrides: { ...(parsed?.overrides ?? {}) } });
    }
  }
  for (const source of sources) {
    for (const entry of listed.values()) {
      if (source.overrides[entry.name] !== fileSpec(entry.file)) {
        issues.push({ name: entry.name, problem: 'missing-override', detail: `${source.label} 没有把 ${entry.name} 指向 ${entry.file}` });
      }
    }
    if (manager === 'pnpm') {
      for (const name of manifest?.excluded ?? []) {
        if (source.overrides[name] !== '-') issues.push({ name, problem: 'missing-override', detail: `${source.label} 没有把其他平台的 ${name} 设为 "-"` });
      }
    }
  }
  return Object.freeze(issues);
}
