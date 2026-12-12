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

/** The message for a registry 404; `detail` (the package manager's own one-line error) is kept at the end. */
export function packageNotFoundMessage(found: PackageNotFound, detail?: string): string {
  const head = found.name ? `npm 上没有这个包（404）：${found.name}` : 'npm 上没有这个包（404）';
  const tail = detail?.split('\n')[0]?.trim();
  return `${head}；请检查包名拼写，或用 zhin search <关键词> 查找${tail ? `（${tail}）` : ''}`;
}

/** A package-manager failure whose output reports a registry 404. */
export class PackageNotFoundError extends Error {
  readonly packageName?: string;
  constructor(found: PackageNotFound, cause: unknown) {
    super(packageNotFoundMessage(found, cause instanceof Error ? cause.message : String(cause)), { cause });
    this.name = 'PackageNotFoundError';
    if (found.name) this.packageName = found.name;
  }
}
