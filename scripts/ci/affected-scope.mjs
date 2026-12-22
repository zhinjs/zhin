import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, normalize } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readWorkspaceGraph } from '../lib/workspace-graph.mjs';
import { comparison, writeOutputs } from './validation-plan.mjs';

/** Include runtime, dev, peer and declared Feature edges, not just runtime imports. */
export function affectedScope({ changed, packages, tests, testSources = {} }) {
  const ownerOf = file => packages.filter(pkg => file.startsWith(`${pkg.dir}/`)).sort((a, b) => b.dir.length - a.dir.length)[0];
  const all = changed.some(file => /^tests\/(?!docs\/)/.test(file) || !ownerOf(file) && !/^(?:docs\/|\.github\/|scripts\/|tests\/|\.changeset\/|README|LICENSE|\.gitignore)/.test(file));
  // A package is also affected by repository files its build script runs (e.g. scripts/bundle-package.mjs, ADR 0068).
  const affected = new Set(all ? packages.map(pkg => pkg.name) : [
    ...changed.flatMap(file => ownerOf(file)?.name ?? []),
    ...packages.filter(pkg => pkg.buildInputs?.some(file => changed.includes(file))).map(pkg => pkg.name),
  ]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const pkg of packages) if (!affected.has(pkg.name) && pkg.dependencies.some(name => affected.has(name))) {
      affected.add(pkg.name); grew = true;
    }
  }
  // Root contract tests can import workspace source or launch compiled consumers.
  const testRoots = new Map(tests.map(file => {
    const roots = new Set();
    const source = testSources[file] ?? '';
    for (const match of source.matchAll(/(?:from\s*|import\s*\(\s*|import\s*)['"]([^'"]+)['"]/g)) {
      const specifier = match[1];
      const dependency = specifier.startsWith('.') ? ownerOf(normalize(join(dirname(file), specifier)))
        : packages.find(pkg => specifier === pkg.name || specifier.startsWith(`${pkg.name}/`));
      if (dependency) roots.add(dependency.name);
    }
    for (const pkg of packages) if (source.includes(`${pkg.dir}/lib/`) || source.includes(`${pkg.dir}/dist/`)
      || source.includes(`node_modules/${pkg.name}/`) || source.includes(`node_modules/${pkg.name}'`)
      || source.includes(`node_modules/${pkg.name}"`)) roots.add(pkg.name);
    return [file, roots];
  }));
  const infrastructure = changed.some(file => /^(?:\.github\/|scripts\/|tests\/|docs\/)/.test(file));
  const selected = tests.filter(file => all || affected.has(ownerOf(file)?.name)
    || [...testRoots.get(file)].some(name => affected.has(name))
    || infrastructure && /^(?:scripts\/|tests\/docs\/)/.test(file)
    || changed.includes(file));
  // Build prerequisites do not widen the affected test set to unrelated consumers.
  const buildRoots = new Set([...affected, ...selected.flatMap(file => [...testRoots.get(file)])]);
  const builds = packages.filter(pkg => buildRoots.has(pkg.name) && pkg.dir !== 'docs').map(pkg => pkg.name).sort();
  const lint = changed.filter(file => /\.[cm]?[jt]sx?$/.test(file));
  const agentEval = all || changed.some(file => /^packages\/im\/(?:agent|ai|tool|harness|zhin)\//.test(file));
  const pluginUiAudit = all || changed.some(file => /^(?:packages\/console\/|plugins\/[^/]+\/[^/]+\/pages\/)/.test(file));
  // Release-only acceptance of what users install, run early when the change can affect it.
  const reaches = (...names) => names.some(name => affected.has(name));
  const ciChanged = changed.some(file => /^\.github\/(?:workflows\/ci\.yml$|actions\/)/.test(file));
  const packageVerify = all || ciChanged || reaches('zhin.js', 'create-zhin-app', '@zhin.js/cli', '@zhin.js/testing')
    || changed.some(file => /^scripts\/(?:check-(?:created-project|plugin-scaffold|pack-imports|console-contract)|workspace-pack-closure|build-plugin-runtime-entries|sync-publish-exports|lib\/|platform-acceptance\/)/.test(file));
  // The official Console is another repository: only changes to its contracts wait for its build.
  const consoleContract = changed.some(file => /^(?:packages\/console\/|scripts\/(?:check-console-contract|workspace-pack-closure)\b)/.test(file));
  const gatewayE2e = all || ciChanged || reaches('minimal-bot', '@zhin.js/adapter-sandbox', '@zhin.js/plugin-repeater');
  return { all, builds, tests: selected.sort(), lint, agentEval, pluginUiAudit, packageVerify, consoleContract, gatewayE2e };
}

export function readScope(root, base, head) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  const changed = git('diff', '--name-only', '-z', base, head).split('\0').filter(Boolean);
  const graph = readWorkspaceGraph();
  const packages = [...graph.values()].map(pkg => {
    const manifest = JSON.parse(readFileSync(join(root, pkg.dir, 'package.json'), 'utf8'));
    const buildInputs = [...(manifest.scripts?.build ?? '').matchAll(/(?:^|\s)((?:\.\.?\/)+[^\s&|;]+\.[cm]?js)(?=\s|$)/g)]
      .map(match => normalize(join(pkg.dir, match[1])).replaceAll('\\', '/'))
      .filter(file => !file.startsWith(`${pkg.dir}/`));
    return { ...pkg, buildInputs, dependencies: [...new Set([
      ...pkg.dependencies, ...Object.keys(manifest.devDependencies ?? {}), ...Object.keys(manifest.peerDependencies ?? {}),
      ...(manifest.zhin?.features ?? []).map(feature => feature.package),
    ])] };
  });
  const tests = git('ls-files', '-z').split('\0').filter(file => file.endsWith('.test.ts') && existsSync(join(root, file)));
  const testSources = Object.fromEntries(tests.map(file => {
    let source = readFileSync(join(root, file), 'utf8');
    if (/^(?:tests|scripts)\//.test(file)) {
      for (const match of source.matchAll(/(?:from\s*|import\s*\(\s*|import\s*)['"](\.[^'"]+)['"]/g)) {
        const baseRel = normalize(join(dirname(file), match[1])).replaceAll('\\', '/');
        for (const candidate of [baseRel, baseRel.replace(/\.js$/, '.ts'), `${baseRel}.ts`, `${baseRel}.mjs`]) {
          if (existsSync(join(root, candidate))) {
            source += `\n${readFileSync(join(root, candidate), 'utf8')}`;
            break;
          }
        }
      }
    }
    return [file, source];
  }));
  const scope = affectedScope({ changed, packages, tests, testSources });
  return { ...scope, base, head, changed };
}

/** Cross-job transport is bounded: file lists are recomputed from these immutable commits. */
export function scopeOutputs(scope) {
  return {
    base: scope.base,
    head: scope.head,
    builds: scope.builds.length > 0,
    tests: scope.tests.length > 0,
    agent_eval: Boolean(scope.agentEval),
    plugin_ui_audit: Boolean(scope.pluginUiAudit),
    package_verify: Boolean(scope.packageVerify || scope.consoleContract),
    console_contract: Boolean(scope.consoleContract),
    gateway_e2e: Boolean(scope.gatewayE2e),
  };
}

export function readPlannedScope(root, env = process.env) {
  const base = env.PR_SCOPE_BASE, head = env.PR_SCOPE_HEAD;
  const validSha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value) && !/^0+$/.test(value);
  if (!validSha(base) || !validSha(head)) throw new Error('Missing or invalid immutable PR scope commits');
  if (head !== env.GITHUB_SHA) throw new Error('PR scope head does not match the workflow candidate');
  const checkedOut = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  if (checkedOut !== head) throw new Error('PR scope head does not match the checked-out candidate');
  return readScope(root, base, head);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const refs = comparison(process.env.GITHUB_EVENT_NAME, event, process.env.GITHUB_SHA);
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  // A manually dispatched branch run has no event base: compare against where it left main
  // (a dispatch on main itself falls back to its parent like any other base-less event).
  const parent = () => git('rev-parse', `${process.env.GITHUB_SHA}^`);
  const forkPoint = process.env.GITHUB_EVENT_NAME === 'workflow_dispatch'
    ? git('merge-base', 'origin/main', process.env.GITHUB_SHA) : undefined;
  const fallback = forkPoint && forkPoint !== process.env.GITHUB_SHA ? forkPoint : parent();
  const base = /^[a-f0-9]{40}$/.test(refs.base ?? '') && !/^0+$/.test(refs.base) ? refs.base : fallback;
  const scope = readScope(process.cwd(), base, process.env.GITHUB_SHA);
  writeOutputs(scopeOutputs(scope));
  console.log(`${scope.changed.length} changed files; ${scope.builds.length} affected packages; ${scope.tests.length} selected test files`);
}
