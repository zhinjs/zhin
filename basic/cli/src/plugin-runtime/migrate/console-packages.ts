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
import { listWorkspacePackageDirs, workspaceRelative } from '../../utils/workspace-packages.js';

const CONSOLE_PACKAGE = '@zhin.js/console';
/** Retired package → the named provider `zhin.features` refers to now. */
const CONSOLE_FEATURES: Readonly<Record<string, string>> = { '@zhin.js/page': 'page', '@zhin.js/layout': 'layout' };
const MERGED_PACKAGES: readonly string[] = ['@zhin.js/console-contract', ...Object.keys(CONSOLE_FEATURES)];
/** What `@zhin.js/page` exported that lives in `@zhin.js/console/plugin`; its provider API does not. */
const PAGE_AUTHORING_EXPORTS: ReadonlySet<string> = new Set([
  'definePage', 'PageMetadata', 'definePageBlueprint', 'createDeclarativePage', 'defineAdapterPage', 'createAdapterConsolePage',
  'ConsolePageBlueprint', 'ConsolePageBlueprintSection', 'ConsoleAdapterPageBlueprint', 'DeclarativePageSpec', 'DeclarativeSectionSpec',
]);
const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const;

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

function replaceDependency(manifest: Manifest, name: string, range: string): string[] {
  const changes: string[] = [];
  const declaredElsewhere = DEPENDENCY_FIELDS.some(field => manifest[field]?.[CONSOLE_PACKAGE] !== undefined);
  for (const field of DEPENDENCY_FIELDS) {
    const specifier: unknown = manifest[field]?.[name];
    if (typeof specifier !== 'string') continue;
    delete manifest[field][name];
    if (!declaredElsewhere) manifest[field][CONSOLE_PACKAGE] ??= specifier.startsWith('workspace:') ? specifier : range;
    if (Object.keys(manifest[field]).length === 0) delete manifest[field];
    changes.push(`${field}: ${name} → ${CONSOLE_PACKAGE}`);
  }
  const meta = manifest.peerDependenciesMeta;
  if (meta?.[name]) {
    if (!declaredElsewhere) meta[CONSOLE_PACKAGE] ??= meta[name];
    delete meta[name];
  }
  return changes;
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
  const directories = [root, ...members.filter(dir => path.resolve(dir) !== path.resolve(root))];
  const packages = directories.map(dir => {
    const relative = workspaceRelative(root, dir);
    return { prefix: relative && relative !== '.' ? `${relative}/` : '', file: path.join(dir, 'package.json') };
  });
  const scan = scanProjectRetiredImports(root);
  const uses = scan.uses.filter(use => use.retired && MERGED_PACKAGES.includes(use.retired.name));
  /** The innermost package a project-relative file belongs to. */
  const ownerOf = (file: string): string => packages.map(entry => entry.prefix)
    .filter(prefix => file.startsWith(prefix)).sort((a, b) => b.length - a.length)[0] ?? '';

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
      const next = text.replace(/(['"])(@zhin\.js\/[^'"]+)\1/gu, (literal, quote: string, specifier: string) =>
        specifier === use.specifier ? `${quote}${use.replacement}${quote}` : literal);
      if (next === text) continue;
      lines[use.line - 1] = next;
      handledImports.add(importKey(use));
      changes.push(`${file}:${use.line} '${use.specifier}' → '${use.replacement}'`);
    }
    const next = lines.join('\n');
    if (next !== source && !options.dryRun) fs.writeFileSync(path.join(root, file), next);
  }

  for (const { prefix, file } of packages) {
    let manifest: Manifest;
    try { manifest = JSON.parse(fs.readFileSync(file, 'utf8')) as Manifest; } catch { continue; }
    const edits = rewriteFeatures(manifest);
    for (const name of MERGED_PACKAGES) {
      if (!DEPENDENCY_FIELDS.some(field => typeof manifest[field]?.[name] === 'string')) continue;
      // Still imported (or not known, when the scan stopped early): the dependency has to stay.
      if (scan.truncated || uses.some(use => use.retired?.name === name && ownerOf(use.file) === prefix && !handledImports.has(importKey(use)))) continue;
      edits.push(...replaceDependency(manifest, name, options.consoleRange()));
      handledDependencies.add(`${prefix}package.json ${name}`);
    }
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
