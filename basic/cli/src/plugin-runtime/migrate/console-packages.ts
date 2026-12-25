/**
 * `zhin migrate` moves a project off the three packages merged into `@zhin.js/console`
 * (`@zhin.js/console-contract`, `@zhin.js/page`, `@zhin.js/layout`): `create-zhin-app` up to 1.3.19
 * wrote them into every project, and `zhin start` no longer runs with them. Unlike other retired
 * packages they were moved whole, so the edits need no judgement: import specifiers, `zhin.features`
 * and the dependency. Anything outside these rules stays as it is and is reported as remaining work.
 */
import fs from 'node:fs';
import path from 'node:path';
import { scanProjectRetiredImports, type ProjectRetiredImport } from '../../utils/retired-packages-check.js';
import { semver } from '../../plugin-check/semver.js';
import { isLocalDependencySpecifier } from '../../utils/dependency-specifiers.js';
import { isSymbolicLink, listWorkspacePackageDirs, workspaceRelative } from '../../utils/workspace-packages.js';

const CONSOLE_PACKAGE = '@zhin.js/console';
/** Retired package → the named provider `zhin.features` refers to now. */
const CONSOLE_FEATURES: Readonly<Record<string, string>> = { '@zhin.js/page': 'page', '@zhin.js/layout': 'layout' };
const MERGED_PACKAGES: readonly string[] = ['@zhin.js/console-contract', ...Object.keys(CONSOLE_FEATURES)];
/** What `@zhin.js/page` exported that lives in `@zhin.js/console/plugin`; its provider API does not. */
const PAGE_AUTHORING_EXPORTS: ReadonlySet<string> = new Set([
  'definePage', 'PageMetadata', 'definePageBlueprint', 'createDeclarativePage', 'defineAdapterPage', 'createAdapterConsolePage',
  'ConsolePageBlueprint', 'ConsolePageBlueprintSection', 'ConsoleAdapterPageBlueprint', 'DeclarativePageSpec', 'DeclarativeSectionSpec',
]);
/** Production fields first: a dev entry is left out when one of them has the package. */
const DEPENDENCY_FIELDS = ['dependencies', 'optionalDependencies', 'peerDependencies', 'devDependencies'] as const;
/** First `@zhin.js/console` with Feature providers, and the first `zhin.js` that depends on it. */
const CONSOLE_WITH_PROVIDERS = '3.2.0';
const ZHIN_WITH_CONSOLE_PROVIDERS = '1.11.23';

type Manifest = Record<string, any>;

export interface ConsolePackageMigration {
  /** One line per edit, for the user. */
  readonly changes: readonly string[];
  /** Whether an import (`src/a.ts:3`) is rewritten by this migration. */
  handlesImport(use: ProjectRetiredImport): boolean;
  /** Whether a dependency of `manifest` (`plugins/foo/package.json`) is replaced by this migration. */
  handlesDependency(manifest: string, name: string): boolean;
}

/** Whether every import of `@zhin.js/page` in `source` names only page authoring exports. */
function importsOnlyPageAuthoring(source: string): boolean {
  const statements = [...source.matchAll(/(['"])@zhin\.js\/page\1/gu)].length;
  const named = [...source.matchAll(/\b(?:import|export)\s+(?:type\s+)?\{([^{}]*)\}\s*from\s*(['"])@zhin\.js\/page\2/gu)];
  return named.length === statements && named.every(([, names]) => names!.split(',')
    .map(name => name.trim().replace(/^type\s+/u, '').split(/\s+as\s+/u)[0]!)
    .every(name => name === '' || PAGE_AUTHORING_EXPORTS.has(name)));
}

function readManifest(file: string): Manifest | undefined {
  try {
    const manifest: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    return manifest && typeof manifest === 'object' && !Array.isArray(manifest) ? manifest : undefined;
  } catch {
    return undefined;
  }
}

function rewriteFeatures(manifest: Manifest): string[] {
  const features: unknown = manifest.zhin?.features;
  if (!Array.isArray(features)) return [];
  const changes: string[] = [];
  const next: unknown[] = [];
  const has = (feature: string): boolean => [...features, ...next]
    .some(entry => (entry as Manifest)?.package === CONSOLE_PACKAGE && (entry as Manifest).feature === feature);
  for (const entry of features) {
    const name: unknown = typeof entry === 'string' ? entry : entry?.package;
    const feature = typeof name === 'string' && Object.hasOwn(CONSOLE_FEATURES, name) ? CONSOLE_FEATURES[name] : undefined;
    if (!feature) {
      next.push(entry);
      continue;
    }
    if (!has(feature)) next.push({ ...(typeof entry === 'string' ? {} : entry), package: CONSOLE_PACKAGE, feature });
    changes.push(`zhin.features: ${name as string} → ${CONSOLE_PACKAGE}（feature: ${feature}）`);
  }
  if (changes.length > 0) manifest.zhin.features = next;
  return changes;
}

/** A range that also allows a `@zhin.js/console` without Feature providers; local sources are the user's. */
function predatesProviders(specifier: unknown): boolean {
  if (typeof specifier !== 'string' || isLocalDependencySpecifier(specifier)) return false;
  try {
    const floor = semver.minVersion(specifier);
    return floor !== null && semver.lt(floor.version, CONSOLE_WITH_PROVIDERS);
  } catch {
    return false; // a dist-tag
  }
}

/** Replaces the packages `names` with `@zhin.js/console` in every field that declares one. */
function replaceDependencies(manifest: Manifest, names: readonly string[], range: () => string): string[] {
  const changes: string[] = [];
  const meta = manifest.peerDependenciesMeta;
  const optionalPeer = names.filter(name => manifest.peerDependencies?.[name]).every(name => meta?.[name]?.optional === true);
  for (const field of DEPENDENCY_FIELDS) {
    const declared = manifest[field];
    const present = names.filter(name => typeof declared?.[name] === 'string');
    if (present.length === 0) continue;
    const local = present.map(name => String(declared[name])).find(specifier => specifier.startsWith('workspace:'));
    for (const name of present) {
      delete declared[name];
      changes.push(`${field}: ${name} → ${CONSOLE_PACKAGE}`);
    }
    const inProduction = manifest.dependencies?.[CONSOLE_PACKAGE] ?? manifest.optionalDependencies?.[CONSOLE_PACKAGE];
    if (declared[CONSOLE_PACKAGE] === undefined && !(field === 'devDependencies' && inProduction)) {
      declared[CONSOLE_PACKAGE] = local ?? range();
      if (field === 'peerDependencies' && optionalPeer) manifest.peerDependenciesMeta[CONSOLE_PACKAGE] = { optional: true };
    }
    if (Object.keys(declared).length === 0) delete manifest[field];
  }
  for (const name of names) if (meta) delete meta[name];
  // `zhin.features` names it now, also when an import left to the user keeps an old package.
  if (!['dependencies', 'optionalDependencies', 'peerDependencies'].some(field => manifest[field]?.[CONSOLE_PACKAGE])
    && Array.isArray(manifest.zhin?.features) && manifest.zhin.features.some((entry: Manifest) => entry?.package === CONSOLE_PACKAGE)) {
    (manifest.dependencies ??= {})[CONSOLE_PACKAGE] = range();
    changes.push(`dependencies: + ${CONSOLE_PACKAGE}`);
  }
  for (const field of DEPENDENCY_FIELDS) {
    const specifier = manifest[field]?.[CONSOLE_PACKAGE];
    if (!predatesProviders(specifier)) continue;
    manifest[field][CONSOLE_PACKAGE] = range();
    changes.push(`${field}: ${CONSOLE_PACKAGE} ${specifier} → ${range()}`);
  }
  return changes;
}

/** Whether `zhin.js` at this version brings a `@zhin.js/console` with the Feature providers. */
export function supportsConsoleFeatures(version: string | undefined): boolean {
  return version !== undefined && semver.valid(version) !== null && !semver.lt(version, ZHIN_WITH_CONSOLE_PROVIDERS);
}

/** Nothing is edited: the project keeps a `zhin.js` that still needs the old packages. */
export function keepConsolePackages(): ConsolePackageMigration {
  const old = (name: string | undefined): boolean => name !== undefined && MERGED_PACKAGES.includes(name);
  return { changes: [], handlesImport: use => old(use.retired?.name), handlesDependency: (_manifest, name) => old(name) };
}

/**
 * Plans the edits and, unless `dryRun`, writes them. `consoleRange` is the `@zhin.js/console`
 * specifier for a manifest that does not declare it yet.
 */
export function migrateConsolePackages(root: string, options: { readonly dryRun: boolean; readonly consoleRange: () => string }): ConsolePackageMigration {
  let members: string[];
  try {
    members = listWorkspacePackageDirs(root);
  } catch {
    // An unreadable workspace file: `reportRetiredPackages` says so; nothing is rewritten.
    return { changes: [], handlesImport: () => false, handlesDependency: () => false };
  }
  const directories = [root, ...members.filter(dir => path.resolve(dir) !== path.resolve(root) && !isSymbolicLink(path.join(dir, 'package.json')))];
  const packages = directories.flatMap(dir => {
    const relative = workspaceRelative(root, dir);
    const file = path.join(dir, 'package.json');
    // An unreadable manifest cannot be migrated, so its sources are left alone too.
    const manifest = readManifest(file);
    return manifest ? [{ prefix: relative && relative !== '.' ? `${relative}/` : '', file, manifest }] : [];
  });
  const scan = scanProjectRetiredImports(root);
  /** Prefix of the innermost package a project-relative file belongs to, a workspace member or not. */
  const ownerOf = (file: string): string => {
    for (let dir = path.posix.dirname(file); dir !== '.'; dir = path.posix.dirname(dir)) {
      if (fs.existsSync(path.join(root, dir, 'package.json'))) return `${dir}/`;
    }
    return '';
  };
  // A nested package that is no workspace member keeps its imports: its manifest is not migrated.
  const migrated = new Set(packages.map(entry => entry.prefix));
  const uses = scan.uses.filter(use => use.retired && MERGED_PACKAGES.includes(use.retired.name) && migrated.has(ownerOf(use.file)));

  const changes: string[] = [];
  const handledImports = new Set<string>();
  const handledDependencies = new Set<string>();
  const importKey = (use: ProjectRetiredImport): string => `${use.file}:${use.line}:${use.specifier}`;
  for (const file of new Set(uses.map(use => use.file))) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    const lines = source.split('\n');
    for (const use of uses.filter(entry => entry.file === file)) {
      if (!use.replacement || use.retired?.name === '@zhin.js/page' && !importsOnlyPageAuthoring(source)) continue;
      const text = lines[use.line - 1] ?? '';
      // Only a module specifier: after from / import / require( / declare module, or first on its line.
      const next = text.replace(/(^\s*|\b(?:from|import|require|module)\s*\(?\s*)(['"])(@zhin\.js\/[^'"]+)\2/gu, (literal, before: string, quote: string, specifier: string) =>
        specifier === use.specifier ? `${before}${quote}${use.replacement}${quote}` : literal);
      if (next === text) continue;
      lines[use.line - 1] = next;
      handledImports.add(importKey(use));
      changes.push(`${file}:${use.line} '${use.specifier}' → '${use.replacement}'`);
    }
    const next = lines.join('\n');
    if (next !== source && !options.dryRun) fs.writeFileSync(path.join(root, file), next);
  }

  for (const { prefix, file, manifest } of packages) {
    const edits = rewriteFeatures(manifest);
    // Still imported (or not known, when the scan stopped early): the dependency has to stay.
    const replaced = MERGED_PACKAGES.filter(name => DEPENDENCY_FIELDS.some(field => typeof manifest[field]?.[name] === 'string')
      && !scan.truncated && !uses.some(use => use.retired?.name === name && ownerOf(use.file) === prefix && !handledImports.has(importKey(use))));
    if (replaced.length > 0 || edits.length > 0) edits.push(...replaceDependencies(manifest, replaced, options.consoleRange));
    for (const name of replaced) handledDependencies.add(`${prefix}package.json ${name}`);
    if (edits.length === 0) continue;
    changes.push(...edits.map(edit => `${prefix}package.json ${edit}`));
    if (!options.dryRun) fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
  }
  return {
    changes,
    handlesImport: use => handledImports.has(importKey(use)),
    handlesDependency: (manifest, name) => handledDependencies.has(`${manifest} ${name}`),
  };
}
