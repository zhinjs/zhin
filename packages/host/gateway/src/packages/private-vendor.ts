/**
 * Private-registry dependencies delivered as tarballs inside the project (`zhin vendor`).
 *
 * Some adapters need packages that are only on an authenticated registry (`@icqqjs/*`,
 * `@wchats/*` on GitHub Packages). Installing them on a customer's server would mean handing
 * over the registry token. `vendorPrivatePackages` runs where the token already is: it packs
 * every private package the project needs (direct dependencies and their private dependency
 * closure, all platform variants included) into `vendor/`, points `package.json` at those
 * tarballs (`file:vendor/…` plus package-manager overrides for the transitive ones), and records
 * them in `vendor/zhin-vendor.json`. The delivered project then installs without any token.
 *
 * The gateway reads the manifest so that a Console install of a vendored package uses the
 * tarball instead of the registry ({@link vendoredInstallSource}).
 */
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { Document, isMap, parseDocument } from 'yaml';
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
  /** The package's own `os` / `cpu` / `libc` (platform binaries such as `@icqqjs/qqsign-linux-x64-gnu`). */
  readonly os?: readonly string[];
  readonly cpu?: readonly string[];
  readonly libc?: readonly string[];
}

export interface VendorManifest {
  readonly version: 1;
  /** Scopes treated as private when the manifest was written, e.g. `@icqqjs`. */
  readonly scopes: readonly string[];
  readonly packages: readonly VendoredPackage[];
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
      && typeof entry.file === 'string' && entry.file.startsWith(`${VENDOR_DIRECTORY}/`) && !entry.file.includes('..'));
    return Object.freeze({
      version: 1,
      scopes: Object.freeze((Array.isArray(parsed.scopes) ? parsed.scopes : []).filter((scope): scope is string => typeof scope === 'string')),
      packages: Object.freeze(packages.map(entry => Object.freeze({ ...entry }))),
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

/** Reads `package/package.json` from an npm tarball (gzip + ustar/pax). */
export function readTarballManifest(tarball: Buffer): Record<string, unknown> {
  const data = gunzipSync(tarball);
  let offset = 0;
  let longName: string | undefined;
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
    offset += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x') {
      const path = /(?:^|\n)\d+ path=([^\n]*)\n/u.exec(body.toString('utf8'));
      longName = path?.[1];
      continue;
    }
    if (type === 'L') {
      longName = body.toString('utf8').replace(/\0+$/u, '');
      continue;
    }
    const prefix = field(345, 155);
    const name = longName ?? (prefix ? `${prefix}/${field(0, 100)}` : field(0, 100));
    longName = undefined;
    if ((type === '0' || type === '' || type === '\0') && name.split('/').slice(1).join('/') === 'package.json') {
      return JSON.parse(body.toString('utf8')) as Record<string, unknown>;
    }
  }
  throw new VendorError('tarball has no package.json');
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

type Architectures = { os: string[]; cpu: string[]; libc?: string[] };

/**
 * pnpm's `supportedArchitectures` covering every vendored platform package. Without it pnpm skips
 * the binaries for other platforms, and pnpm 10 then links a skipped `file:` tarball as a plain
 * file and fails the install (ENOTDIR); installing them all costs only disk space.
 */
function supportedArchitectures(packages: readonly VendoredPackage[]): Architectures | undefined {
  const os = new Set<string>();
  const cpu = new Set<string>();
  const libc = new Set<string>();
  for (const entry of packages) {
    for (const value of entry.os ?? []) if (!value.startsWith('!')) os.add(value);
    for (const value of entry.cpu ?? []) if (!value.startsWith('!')) cpu.add(value);
    for (const value of entry.libc ?? []) if (!value.startsWith('!')) libc.add(value);
  }
  if (!os.size && !cpu.size && !libc.size) return undefined;
  return {
    os: ['current', ...[...os].sort()],
    cpu: ['current', ...[...cpu].sort()],
    ...(libc.size ? { libc: ['current', ...[...libc].sort()] } : {}),
  };
}

function mergeArchitectures(existing: unknown, add: Architectures): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  const current = existing && typeof existing === 'object' ? existing as Record<string, unknown> : {};
  for (const key of ['os', 'cpu', 'libc'] as const) {
    const before = Array.isArray(current[key]) ? (current[key] as unknown[]).filter((item): item is string => typeof item === 'string') : [];
    const values = [...new Set([...before, ...(add[key] ?? [])])];
    if (values.length) result[key] = values;
  }
  return result;
}

/** `pnpm-workspace.yaml` with the vendored overrides (stale `file:vendor/…` ones removed); other content kept. */
function workspaceWithVendor(text: string, packages: readonly VendoredPackage[], architectures: Architectures | undefined): string {
  const packed = new Set(packages.map(entry => entry.name));
  const document = text.trim() ? parseDocument(text) : new Document({});
  if (!isMap(document.contents)) throw new VendorError('pnpm-workspace.yaml 不是 YAML 映射，无法写入 overrides');
  const overrides = document.get('overrides');
  if (isMap(overrides)) {
    for (const item of [...overrides.items]) {
      const key = String((item.key as { value?: unknown } | null)?.value ?? item.key);
      const value = (item.value as { value?: unknown } | null)?.value;
      if (isVendorSpec(value) && !packed.has(key)) overrides.delete(item.key);
    }
  }
  for (const entry of packages) document.setIn(['overrides', entry.name], fileSpec(entry.file));
  if (isMap(document.get('overrides')) && !(document.get('overrides') as { items: unknown[] }).items.length) document.delete('overrides');
  if (architectures) {
    const existing = document.get('supportedArchitectures');
    const merged = mergeArchitectures(existing && typeof existing === 'object' && 'toJSON' in existing ? (existing as { toJSON(): unknown }).toJSON() : undefined, architectures);
    document.set('supportedArchitectures', merged);
  }
  return document.toString();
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
  const direct = new Map<string, { range: string; field: DependencyField }>();
  for (const field of DIRECT_FIELDS) {
    for (const [name, spec] of Object.entries(project[field] ?? {})) {
      if (direct.has(name) || typeof spec !== 'string') continue;
      const range = isVendorSpec(spec) ? previousByName.get(name)?.range : spec;
      if (range === undefined) continue;
      direct.set(name, { range, field });
    }
  }

  let scopes: string[];
  if (options.scopes?.length) {
    scopes = [...new Set(options.scopes.map(scope => (scope.startsWith('@') ? scope : `@${scope}`).toLowerCase()))];
    const invalid = scopes.find(scope => !SCOPE.test(scope));
    if (invalid) throw new VendorError(`无效的 scope：${invalid}`);
  } else {
    const fallback = await commands.defaultRegistry(projectRoot);
    scopes = [];
    const candidates = new Set([...direct.keys()].map(scopeOf).filter((scope): scope is string => Boolean(scope)));
    for (const scope of previous?.scopes ?? []) candidates.add(scope);
    for (const scope of [...candidates].sort()) {
      const registry = await commands.scopeRegistry(scope, projectRoot);
      if (registry && registry !== fallback) scopes.push(scope);
    }
  }
  const isPrivate = (name: string) => {
    const scope = scopeOf(name);
    return scope !== undefined && scopes.includes(scope);
  };

  const vendorDir = join(projectRoot, VENDOR_DIRECTORY);
  const packDir = dryRun ? join(projectRoot, '.zhin', 'vendor-dry-run') : vendorDir;
  await mkdir(packDir, { recursive: true });

  const packed = new Map<string, VendoredPackage>();
  const conflicts: { name: string; range: string; version: string; requiredBy: string }[] = [];
  const queue: { name: string; range: string; requiredBy: string; direct: boolean }[] = [...direct]
    .filter(([name]) => isPrivate(name))
    .map(([name, { range }]) => ({ name, range, requiredBy: 'package.json', direct: true }));
  try {
    while (queue.length) {
      const item = queue.shift()!;
      const existing = packed.get(item.name);
      if (existing) {
        if (semver.validRange(item.range) && !semver.satisfies(existing.version, item.range)) {
          conflicts.push({ name: item.name, range: item.range, version: existing.version, requiredBy: item.requiredBy });
        }
        continue;
      }
      // Deliver what the project was tested with: the installed version when it satisfies the range.
      const installed = await installedVersion(projectRoot, item.name);
      const pinned = installed && (!semver.validRange(item.range) || semver.satisfies(installed, item.range)) ? installed : undefined;
      const spec = `${item.name}@${pinned ?? item.range}`;
      progress(`打包 ${spec}`);
      const tarball = await commands.pack(spec, packDir, projectRoot);
      if (tarball.name !== item.name) throw new VendorError(`npm pack ${spec} 返回了 ${tarball.name}`);
      const dependencies = readTarballManifest(await readFile(join(packDir, tarball.filename)));
      const platform: { os?: readonly string[]; cpu?: readonly string[]; libc?: readonly string[] } = {};
      for (const key of ['os', 'cpu', 'libc'] as const) {
        const value = dependencies[key];
        if (Array.isArray(value) && value.every(item => typeof item === 'string') && value.length) platform[key] = Object.freeze([...value as string[]]);
      }
      packed.set(item.name, Object.freeze({
        name: item.name,
        version: tarball.version,
        file: vendorPath(tarball.filename),
        integrity: tarball.integrity,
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
  const manifest: VendorManifest = Object.freeze({ version: 1, scopes: Object.freeze([...scopes]), packages: Object.freeze(packages) });
  const keep = new Set(packages.map(entry => entry.file));
  const removed = (previous?.packages ?? []).map(entry => entry.file).filter(file => !keep.has(file));

  if (!dryRun) {
    for (const file of removed) await rm(join(projectRoot, ...file.split('/')), { force: true });
    let next: ProjectManifest = { ...project };
    for (const entry of packages) {
      const target = direct.get(entry.name);
      if (target) next = { ...next, [target.field]: { ...(next[target.field] ?? {}), [entry.name]: fileSpec(entry.file) } };
    }
    // A direct dependency that is no longer private goes back to the range it was vendored from.
    for (const entry of previous?.packages ?? []) {
      if (packed.has(entry.name)) continue;
      for (const field of DIRECT_FIELDS) {
        if (isVendorSpec(next[field]?.[entry.name])) next = { ...next, [field]: { ...next[field], [entry.name]: entry.range } };
      }
    }
    // pnpm 11 reads overrides only from pnpm-workspace.yaml (and warns about package.json#pnpm);
    // pnpm 10 reads both; pnpm 9 only package.json.
    const workspacePath = join(projectRoot, 'pnpm-workspace.yaml');
    const workspace = manager === 'pnpm' ? await readFile(workspacePath, 'utf8').catch(() => undefined) : undefined;
    const pnpmMajor = manager === 'pnpm' ? await commands.pnpmMajor?.(projectRoot) : undefined;
    const workspaceOnly = pnpmMajor !== undefined && pnpmMajor >= 11;
    const architectures = supportedArchitectures(packages);
    if (!workspaceOnly) {
      const overrides = overridesOf(next, manager);
      for (const [name, value] of Object.entries(overrides)) {
        if (isVendorSpec(value) && !packed.has(name)) delete overrides[name];
      }
      // Every vendored package, direct ones included: a private package's own dependency on another
      // one (`@icqqjs/icqq` → `@icqqjs/qqsign`) would otherwise still be fetched from the registry.
      for (const entry of packages) overrides[entry.name] = fileSpec(entry.file);
      next = withOverrides(next, manager, overrides);
      if (manager === 'pnpm' && architectures) {
        const pnpm = { ...(next.pnpm ?? {}) };
        pnpm.supportedArchitectures = mergeArchitectures(pnpm.supportedArchitectures, architectures);
        next = { ...next, pnpm };
      }
    }
    if (workspaceOnly) {
      // Entries an earlier run left in package.json#pnpm (pnpm 11 ignores them, with a warning).
      const overrides = overridesOf(next, manager);
      for (const [name, value] of Object.entries(overrides)) if (isVendorSpec(value)) delete overrides[name];
      next = withOverrides(next, manager, overrides);
    }
    if (manager === 'pnpm' && (workspace !== undefined || workspaceOnly)) {
      await writeFile(workspacePath, workspaceWithVendor(workspace ?? '', packages, architectures));
    }
    const indent = /^(\s+)"/mu.exec(await readFile(manifestPath, 'utf8'))?.[1] ?? '  ';
    await writeFile(manifestPath, `${JSON.stringify(next, null, indent)}\n`);
    if (packages.length) {
      await writeFile(join(vendorDir, VENDOR_MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`);
    } else {
      await rm(join(vendorDir, VENDOR_MANIFEST_FILE), { force: true });
    }
  }

  return Object.freeze({ manifest, removed: Object.freeze(removed), conflicts: Object.freeze(conflicts), manager, dryRun });
}

export interface VendorCheckIssue {
  readonly name: string;
  readonly problem: 'not-vendored' | 'missing-tarball' | 'not-in-manifest';
  readonly detail: string;
}

/**
 * Checks that a project can install without the private registry: every dependency in a vendored
 * scope points at `vendor/`, and every tarball the manifest lists exists. Offline; no registry access.
 */
export async function checkVendoredPackages(projectRoot: string, options: { readonly scopes?: readonly string[] } = {}): Promise<readonly VendorCheckIssue[]> {
  const project = JSON.parse(await readFile(join(projectRoot, 'package.json'), 'utf8')) as ProjectManifest;
  const manifest = await readVendorManifest(projectRoot);
  const scopes = new Set([...(options.scopes ?? []), ...(manifest?.scopes ?? [])].map(scope => (scope.startsWith('@') ? scope : `@${scope}`).toLowerCase()));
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
  }
  return Object.freeze(issues);
}
