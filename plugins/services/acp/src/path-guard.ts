import { realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path';

export class AcpPathGuardError extends Error {
  readonly code:
    | 'NO_ALLOWED_ROOTS'
    | 'ROOT_FORBIDDEN'
    | 'RELATIVE_ROOT_FORBIDDEN'
    | 'OUTSIDE_ALLOWED_ROOTS'
    | 'NOT_A_DIRECTORY'
    | 'AMBIGUOUS_PROJECT';

  constructor(
    code: AcpPathGuardError['code'],
    message: string,
  ) {
    super(message);
    this.name = 'AcpPathGuardError';
    this.code = code;
  }
}

/** Reject filesystem roots (`/` on POSIX, `C:\` on Windows) as allowedRoots. */
export function isFilesystemRoot(dirPath: string): boolean {
  const normalized = resolve(dirPath);
  return parse(normalized).root === normalized;
}

function isWithinRoot(canonicalRoot: string, canonicalTarget: string): boolean {
  const rel = relative(canonicalRoot, canonicalTarget);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

async function resolveCanonicalRoots(allowedRoots: readonly string[]): Promise<string[]> {
  if (allowedRoots.length === 0) {
    throw new AcpPathGuardError(
      'NO_ALLOWED_ROOTS',
      'ACP allowedRoots is empty; configure at least one absolute workspace root in zhin.config.yml.',
    );
  }
  const canonicalRoots: string[] = [];
  for (const rawRoot of allowedRoots) {
    if (!isAbsolute(rawRoot)) {
      throw new AcpPathGuardError(
        'RELATIVE_ROOT_FORBIDDEN',
        `ACP allowedRoots entry "${rawRoot}" must be an absolute path.`,
      );
    }
    const abs = resolve(rawRoot);
    if (isFilesystemRoot(abs)) {
      throw new AcpPathGuardError(
        'ROOT_FORBIDDEN',
        `ACP allowedRoots cannot contain filesystem root "${rawRoot}".`,
      );
    }
    try {
      const real = await realpath(abs);
      if (isFilesystemRoot(real)) {
        throw new AcpPathGuardError(
          'ROOT_FORBIDDEN',
          `ACP allowedRoots entry "${rawRoot}" resolves to filesystem root.`,
        );
      }
      const info = await stat(real);
      if (info.isDirectory()) {
        canonicalRoots.push(real);
      }
    } catch (error) {
      if (error instanceof AcpPathGuardError) throw error;
      // Ignore temporarily missing configured roots; enforced when resolving target cwd.
    }
  }
  if (canonicalRoots.length === 0) {
    throw new AcpPathGuardError(
      'NO_ALLOWED_ROOTS',
      'None of the configured ACP allowedRoots exist as readable directories.',
    );
  }
  return canonicalRoots;
}

/**
 * Resolve and validate a target working directory against `allowedRoots`.
 *
 * Accepts:
 * - an absolute path inside one of `allowedRoots`, or
 * - a short relative project name (e.g. `zhin`) matched directly under `allowedRoots`.
 *
 * Always resolves symlinks via `fs.realpath` before checking containment and avoids
 * leaking host filesystem existence details for paths outside `allowedRoots`.
 */
export async function resolveSafeCwd(
  requestedCwd: string | undefined,
  allowedRoots: readonly string[],
  fallbackCwd?: string,
): Promise<string> {
  const canonicalRoots = await resolveCanonicalRoots(allowedRoots);

  const rawTarget = requestedCwd?.trim()
    || fallbackCwd?.trim()
    || (canonicalRoots.length === 1 ? canonicalRoots[0] : undefined);

  if (!rawTarget) {
    throw new AcpPathGuardError(
      'NOT_A_DIRECTORY',
      'Working directory is required when multiple allowedRoots are configured and no defaultCwd is set.',
    );
  }

  if (!isAbsolute(rawTarget)) {
    const matches: string[] = [];
    for (const root of canonicalRoots) {
      const joined = resolve(join(root, rawTarget));
      if (!isWithinRoot(root, joined)) continue;
      try {
        const real = await realpath(joined);
        const info = await stat(real);
        if (info.isDirectory() && isWithinRoot(root, real)) {
          matches.push(real);
        }
      } catch {
        // Not present under this root.
      }
    }
    if (matches.length === 1) {
      return matches[0];
    }
    if (matches.length > 1) {
      throw new AcpPathGuardError(
        'AMBIGUOUS_PROJECT',
        `Directory name "${rawTarget}" matches multiple allowedRoots; please pass an absolute path.`,
      );
    }
    throw new AcpPathGuardError(
      'OUTSIDE_ALLOWED_ROOTS',
      `Directory "${rawTarget}" is not an accessible workspace inside configured ACP allowedRoots.`,
    );
  }

  const candidate = resolve(rawTarget);
  // Pre-check lexical containment before touching disk to avoid existence oracle outside roots.
  const lexicallyInside = canonicalRoots.some((root) => isWithinRoot(root, candidate))
    || allowedRoots.some((root) => isWithinRoot(resolve(root), candidate));
  if (!lexicallyInside) {
    throw new AcpPathGuardError(
      'OUTSIDE_ALLOWED_ROOTS',
      `Directory "${rawTarget}" is outside configured ACP allowedRoots.`,
    );
  }

  let canonicalTarget: string;
  try {
    canonicalTarget = await realpath(candidate);
    const info = await stat(canonicalTarget);
    if (!info.isDirectory()) {
      throw new AcpPathGuardError('NOT_A_DIRECTORY', `Path "${rawTarget}" is not a directory.`);
    }
  } catch (error) {
    if (error instanceof AcpPathGuardError) throw error;
    throw new AcpPathGuardError('NOT_A_DIRECTORY', `Directory "${rawTarget}" does not exist or is not accessible.`);
  }

  if (!canonicalRoots.some((root) => isWithinRoot(root, canonicalTarget))) {
    throw new AcpPathGuardError(
      'OUTSIDE_ALLOWED_ROOTS',
      `Directory "${rawTarget}" is outside configured ACP allowedRoots.`,
    );
  }

  return canonicalTarget;
}
