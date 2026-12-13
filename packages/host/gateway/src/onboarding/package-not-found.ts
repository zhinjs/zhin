/**
 * A package manager that fails because the registry has no such package only says
 * `pnpm add exited with code 1`; the reason (`ERR_PNPM_FETCH_404`, `npm error code E404`,
 * `404 Not Found`) is in its output. These helpers recognise it so the failure can say so
 * directly (#1250 install-failure-debug-lines).
 */

/** Output markers of a registry 404 from pnpm, npm, yarn and bun. */
const NOT_FOUND_MARKERS = [
  /ERR_PNPM_FETCH_404/u,
  /\bE404\b/u,
  /\b404 Not Found\b/iu,
  /:\s*Not Found\s*-\s*404\b/iu,
  /\bnpm (?:ERR!|error) 404\b/u,
  /is not in (?:this|the npm) registry/iu,
  /Couldn't find package/iu,
];

export interface PackageNotFound {
  /** The missing package, when the output names it (registry URL or `'name@*' is not in this registry`). */
  readonly name?: string;
}

function nameFromUrl(url: string): string | undefined {
  try {
    const path = decodeURIComponent(new URL(url).pathname).replace(/^\/+/u, '').replace(/\/+$/u, '');
    // `/<name>` or `/@scope/name` (after decoding `%2f`); tarball paths (`/name/-/…`) keep the name.
    const segments = path.split('/');
    const name = segments[0]?.startsWith('@') ? segments.slice(0, 2).join('/') : segments[0];
    return name && /^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/iu.test(name) ? name : undefined;
  } catch {
    return undefined;
  }
}

/** `undefined` unless `output` reports a registry 404. */
export function parsePackageNotFound(output: string): PackageNotFound | undefined {
  if (!NOT_FOUND_MARKERS.some(marker => marker.test(output))) return undefined;
  const quoted = /['"`]((?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*)@[^'"`\s]*['"`] is not in (?:this|the npm) registry/iu.exec(output)?.[1];
  if (quoted) return { name: quoted };
  for (const match of output.matchAll(/\bGET\s+(https?:\/\/[^\s'"]+?)(?=:\s|\s|$)/gmu)) {
    const name = nameFromUrl(match[1]!);
    if (name) return { name };
  }
  return {};
}

/** The package name of one spec (`pg@^8`, `@scope/x@1.0.0` → `pg`, `@scope/x`). */
function specName(spec: string): string {
  const at = spec.indexOf('@', spec.startsWith('@') ? 1 : 0);
  return at > 0 ? spec.slice(0, at) : spec;
}

/**
 * The packages a package-manager invocation (pnpm-style args) adds, or `undefined` when it adds
 * nothing (`remove`, `update`, a bare or lockfile `install` such as a rollback). Only an add can fail
 * because the requested package does not exist; a 404 elsewhere is left as the manager reported it.
 */
export function addedPackages(args: readonly string[]): readonly string[] | undefined {
  const [command, ...rest] = args;
  if (command !== 'add' && command !== 'install' && command !== 'i') return undefined;
  const names = rest.filter(arg => !arg.startsWith('-')).map(specName);
  return names.length ? names : undefined;
}

const isScoped = (name: string): boolean => /^@[^/]+\//u.test(name);

/**
 * The message for a registry 404 while adding `requested`; `detail` (the package manager's own
 * one-line error) is kept at the end. Only a 404 for a requested package suggests checking the
 * spelling; any other name is a package somewhere in the dependency chain.
 */
export function packageNotFoundMessage(found: PackageNotFound, detail?: string, requested: readonly string[] = []): string {
  const tail = detail?.split('\n')[0]?.trim();
  const suffix = tail ? `（${tail}）` : '';
  const scoped = (found.name ? [found.name] : requested).some(isScoped) ? '；私有包可能需要先登录 registry' : '';
  if (found.name && requested.length && !requested.includes(found.name)) {
    return `依赖链里有个包在 registry 上找不到（404）：${found.name}（安装 ${requested.join(', ')} 时）${scoped}${suffix}`;
  }
  const head = found.name ? `registry 上找不到这个包（404）：${found.name}`
    : requested.length ? `registry 上找不到这个包（404）：输出里没有写包名，可能是 ${requested.join(', ')}，也可能是依赖链里的某个包`
      : 'registry 上找不到这个包（404）';
  return `${head}；请检查包名拼写，或用 zhin search <关键词> 查找${scoped}${suffix}`;
}

/** A package-manager failure, while adding packages, whose output reports a registry 404. */
export class PackageNotFoundError extends Error {
  readonly packageName?: string;
  constructor(found: PackageNotFound, cause: unknown, requested: readonly string[] = []) {
    super(packageNotFoundMessage(found, cause instanceof Error ? cause.message : String(cause), requested), { cause });
    this.name = 'PackageNotFoundError';
    if (found.name) this.packageName = found.name;
  }
}

/**
 * `error` as a {@link PackageNotFoundError} when `args` adds packages and `output` reports a
 * registry 404; otherwise `error` unchanged.
 */
export function packageNotFoundFailure(args: readonly string[], output: string, error: unknown): unknown {
  const requested = addedPackages(args);
  if (!requested) return error;
  const found = parsePackageNotFound(output);
  return found ? new PackageNotFoundError(found, error, requested) : error;
}
