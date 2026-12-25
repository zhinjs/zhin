/**
 * Files a plugin author put where no Feature looks. The Runtime loads what the convention directories
 * describe and has no reason to complain about anything else, so without these checks a misplaced
 * command simply does not exist.
 */
import { readdirSync, readFileSync, type Dirent } from 'node:fs';
import { join, sep } from 'node:path';
import { CONVENTION_FEATURE_PACKAGES, conventionDirectoryFeatures } from './convention-features.js';

// Not components/: React components of the plugin's pages live there too and export themselves.
const CODE_DIRECTORIES = [
  'commands', 'middlewares', 'handlers', 'schedules', 'tools', 'prompt-sections', 'mcps', 'adapters', 'pages',
] as const;
const CODE_FILE = /\.(?:tsx?|[cm]?js|jsx)$/u;
const NOT_AN_ENTRY = /\.d\.ts$|\.(?:test|spec)\./u;
const INDEX_FILE = /^index\.(?:tsx?|[cm]?js)$/u;
// Pages share their components from the same directory; only a page describes itself.
const PAGE_DEFINITION = /\bdefine\w*Page/u;
const DEFAULT_EXPORT = /^\s*export\s+default\b|^\s*export\s*\{[^}]*\bas\s+default\b/mu;

/** A file with a default export that is not where its convention directory looks. */
export interface MisplacedCapabilityFile {
  /** Package-relative path with `/` separators. */
  readonly file: string;
  /** Where the file would be loaded from. */
  readonly expected: string;
}

/**
 * Capability files the Runtime does not discover: `commands/hello.ts` and `commands/hello/main.ts`
 * instead of `commands/hello/index.ts`, and `command/hello/index.ts` in a misspelled directory.
 * Helper modules are not reported: they sit next to an `index` file or have no default export.
 */
export function findMisplacedCapabilityFiles(packageRoot: string): readonly MisplacedCapabilityFile[] {
  const found: MisplacedCapabilityFile[] = [];
  for (const directory of CODE_DIRECTORIES) {
    collectMisplaced(packageRoot, directory, found);
    const singular = directory.slice(0, -1);
    for (const entry of list(join(packageRoot, singular))) {
      if (!entry.isDirectory()) continue;
      const index = list(join(packageRoot, singular, entry.name)).find((item) => item.isFile() && INDEX_FILE.test(item.name));
      if (index && isCapabilityFile(directory, join(packageRoot, singular, entry.name, index.name))) {
        found.push(misplaced(`${singular}/${entry.name}/${index.name}`, `${directory}/${entry.name}/${index.name}`));
      }
    }
  }
  return Object.freeze(found);
}

function collectMisplaced(packageRoot: string, directory: string, found: MisplacedCapabilityFile[]): void {
  const entries = list(join(packageRoot, directory));
  // Next to an index file everything else is a helper of that capability.
  const nested = directory.includes('/');
  if (nested && entries.some((entry) => entry.isFile() && INDEX_FILE.test(entry.name))) return;
  for (const entry of entries) {
    if (/^[._]/u.test(entry.name) || entry.name === 'node_modules') continue;
    const file = `${directory}/${entry.name}`;
    if (entry.isDirectory()) {
      collectMisplaced(packageRoot, file, found);
    } else if (entry.isFile() && CODE_FILE.test(entry.name) && !NOT_AN_ENTRY.test(entry.name)
      && isCapabilityFile(directory.split('/')[0]!, join(packageRoot, file))) {
      const written = /\.[^.]+$/u.exec(entry.name)![0];
      const name = entry.name.slice(0, -written.length);
      const extension = written === '.jsx' ? '.tsx' : written;
      const target = nested ? directory : name === 'index' ? `${directory}/<name>` : `${directory}/${name}`;
      found.push(misplaced(file, `${target}/index${extension}`));
    }
  }
}

/** The parts of a graph node the diagnostics read. */
export interface ConventionDiagnosticsNode {
  readonly name: string;
  readonly root: string;
  /** `zhin.runtime` of the package. */
  readonly runtime?: unknown;
  /** Whether `zhin.features` was omitted (see `featuresOmitted`). */
  readonly inferred: boolean;
  /** Mounted Features and declared optional ones, as `package` or `package#feature`. */
  readonly features: ReadonlySet<string>;
}

/**
 * What a plugin author should know about one plugin package: convention directories whose Feature is
 * not mounted, and misplaced files. Installed packages are not reported, their user cannot fix them.
 */
export function conventionDiagnostics(node: ConventionDiagnosticsNode): readonly string[] {
  if (node.root.split(sep).includes('node_modules') || node.runtime === 'isolated') return [];
  const messages: string[] = [];
  // A Feature package of the author's own may serve the directory; which one it serves is unknown here.
  const ownFeatures = [...node.features].some((label) => !label.startsWith('@zhin.js/'));
  for (const directory of ownFeatures ? [] : Object.keys(CONVENTION_FEATURE_PACKAGES)) {
    for (const feature of conventionDirectoryFeatures(node.root, directory)) {
      const label = feature.feature === undefined ? feature.package : `${feature.package}#${feature.feature}`;
      if (node.features.has(label)) continue;
      // An Agent directory of a project without the Agent tier is skipped on purpose.
      if (node.inferred && feature.package === '@zhin.js/agent') continue;
      messages.push(node.inferred
        ? `${node.name}: ${directory}/ is not loaded because ${feature.package} is not a dependency of the plugin; add it to peerDependencies (and install it).`
        : `${node.name}: ${directory}/ is not loaded because zhin.features in package.json does not list `
          + `${feature.feature === undefined ? feature.package : `{ "package": "${feature.package}", "feature": "${feature.feature}" }`}; `
          + 'add it, or remove "features" to have it derived from the directories.');
    }
  }
  for (const { file, expected } of findMisplacedCapabilityFiles(node.root)) {
    messages.push(`${node.name}: ${file} is not loaded; move it to ${expected}.`);
  }
  return Object.freeze(messages);
}

function misplaced(file: string, expected: string): MisplacedCapabilityFile {
  return Object.freeze({ file, expected });
}

/** Whether the file is written like a capability of `directory`. */
function isCapabilityFile(directory: string, file: string): boolean {
  try {
    const source = readFileSync(file, 'utf8');
    return DEFAULT_EXPORT.test(source) && (directory !== 'pages' || PAGE_DEFINITION.test(source));
  } catch {
    return false;
  }
}

function list(directory: string): Dirent[] {
  try {
    return readdirSync(directory, { withFileTypes: true }).sort((left, right) => (left.name < right.name ? -1 : 1));
  } catch {
    return [];
  }
}
