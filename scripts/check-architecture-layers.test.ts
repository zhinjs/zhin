import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  findAgentManifestWorkroomViolations,
  findAgentWorkroomViolations,
} from './lib/agent-workroom-boundary.mjs';
import { findForbiddenRelativeImports } from './lib/find-forbidden-imports.mjs';
import { findBarrelViolations, maskCommentsAndTemplates, parseImports, parseReexports } from './lib/parse-imports.mjs';
import {
  checkImport,
  extractBarePackageName,
  findManagementManifestViolations,
  findPluginForbiddenImports,
  findUndeclaredWorkspaceImports,
  getLayerForFile,
  layerForRelativePath,
  layers,
  packageNameToPath,
  resolveRelativeImport,
  scanPluginSources,
} from './check-architecture-layers.mjs';
import {
  isAgentForbiddenWorkroomReference,
  isForbiddenDomainSpecifier,
  isWorkroomPackageSpecifier,
} from './lib/workroom-specifier.mjs';

const typed = { includeTypeOnly: true };
const spec = './workroom/a.js';

describe('architecture layer import parsing', () => {
  it('skips type-only imports and re-exports by default', () => {
    expect(parseImports(`import type { X } from '${spec}';`)).toEqual([]);
    expect(parseImports(`export type { X } from '${spec}';`)).toEqual([]);
  });

  it.each([
    ['import type', `import type { X } from '${spec}';`],
    ['export type {..} from', `export type { X } from '${spec}';`],
    ['export type * from', `export type * from '${spec}';`],
    ['export * as ns from', `export * as ns from '${spec}';`],
    ['export type * as ns from', `export type * as ns from '${spec}';`],
    ['multi-line import type', `import type {\n  A,\n  B\n} from '${spec}';`],
    ['dynamic import()', `const m = import('${spec}');`],
    ['import() type', `type T = import('${spec}').T;`],
    ['bare import', `import '${spec}';`],
    ['require', `const m = require('${spec}');`],
  ])('reports %s with includeTypeOnly', (_name, source) => {
    expect(parseImports(source, typed)).toContain(spec);
  });

  it.each([
    `export type * from '${spec}';`,
    `export type { X } from '${spec}';`,
    `export * from '${spec}';`,
    `export * as ns from '${spec}';`,
    `export type * as ns from '${spec}';`,
  ])('parseImports returns exactly one entry per statement: %s', (source) => {
    expect(parseImports(source, typed)).toEqual([spec]);
  });

  it('default mode skips export type * forms but keeps export * forms', () => {
    expect(parseImports(`export type * from '${spec}';`)).toEqual([]);
    expect(parseImports(`export type * as ns from '${spec}';`)).toEqual([]);
    expect(parseImports(`export * as ns from '${spec}';`)).toEqual([spec]);
    expect(parseImports(`export * from '${spec}';`)).toEqual([spec]);
  });

  it('ignores imports inside comments, template strings, and quoted string literals', () => {
    const source = [
      `// import type { X } from '${spec}';`,
      `/* import { X } from '${spec}'; */`,
      'const t = `import type { X } from \'' + spec + '\'`;',
      `const dq = "import { definePlugin } from 'zhin.js';";`,
      `const sq = 'import type { X } from "@zhin.js/agent";';`,
    ].join('\n');
    expect(parseImports(source, typed)).toEqual([]);
  });

  it('parseReexports returns export-from specifiers only', () => {
    const source = [
      `import x from './a.js';`,
      `export { y } from './b.js';`,
      `export type { Z } from './c.js';`,
      `export * from './d.js';`,
      `export type * from './e.js';`,
      `export * as ns from './f.js';`,
      `export type * as ns from './g.js';`,
    ].join('\n');
    expect(parseReexports(source).sort()).toEqual(['./b.js', './c.js', './d.js', './e.js', './f.js', './g.js']);
  });
});

describe('createRequire and require.resolve bypass detection', () => {
  it.each([
    ['require.resolve', `const p = require.resolve('@zhin.js/agent');`, '@zhin.js/agent'],
    ['require.resolve with options', `const p = require.resolve('@zhin.js/agent', { paths: [dir] });`, '@zhin.js/agent'],
    ['optional-chained require?.resolve', `const p = require?.resolve('@zhin.js/agent');`, '@zhin.js/agent'],
    ['inline createRequire call', `const m = createRequire(import.meta.url)('@zhin.js/agent');`, '@zhin.js/agent'],
    ['inline createRequire.resolve', `const p = createRequire(import.meta.url).resolve('@zhin.js/agent');`, '@zhin.js/agent'],
    ['inline createRequire with nested parens', `const m = createRequire(new URL('../package.json', import.meta.url))('@zhin.js/agent');`, '@zhin.js/agent'],
    ['inline createRequire?.resolve with options', `const p = createRequire(import.meta.url)?.resolve('@zhin.js/agent', { paths: [dir] });`, '@zhin.js/agent'],
    ['cast inline createRequire', `const m = (createRequire(import.meta.url) as NodeRequire)('@zhin.js/agent');`, '@zhin.js/agent'],
    ['bound req call', `const req = createRequire(import.meta.url); const m = req('@zhin.js/agent');`, '@zhin.js/agent'],
    ['bound req.resolve', `const req = createRequire(import.meta.url); const p = req.resolve('@zhin.js/agent');`, '@zhin.js/agent'],
    ['typed bound req', `const req: NodeRequire = createRequire(path.join(dir, 'package.json')); req('@zhin.js/agent');`, '@zhin.js/agent'],
    ['multiline bound req', `const req = createRequire(\n  import.meta.url,\n);\nreq(\n  '@zhin.js/agent',\n);`, '@zhin.js/agent'],
    ['reassigned req after declaration', `let req: NodeRequire;\nreq = createRequire(import.meta.url);\nreq.resolve('@zhin.js/agent');`, '@zhin.js/agent'],
    ['destructured resolve from createRequire', `const { resolve } = createRequire(import.meta.url); resolve('@zhin.js/agent');`, '@zhin.js/agent'],
    ['aliased destructured resolve', `const { resolve: res } = createRequire(import.meta.url); res('@zhin.js/agent');`, '@zhin.js/agent'],
  ])('detects %s in default and includeTypeOnly modes', (_name, source, expected) => {
    expect(parseImports(source)).toContain(expected);
    expect(parseImports(source, typed)).toContain(expected);
  });

  it('detects aliased createRequire imports, namespace calls, and chained aliases', () => {
    const source = [
      `import { createRequire as makeReq } from 'node:module';`,
      `import mod from 'module';`,
      `const { createRequire: dynCr } = await import('node:module');`,
      `const r1 = makeReq(import.meta.url);`,
      `const r2 = r1;`,
      `const res = r2.resolve;`,
      `r2('@zhin.js/agent');`,
      `res('@zhin.js/core');`,
      `mod.createRequire(import.meta.url)('@zhin.js/harness');`,
      `mod?.createRequire(import.meta.url)('@zhin.js/plugin-runtime');`,
      `dynCr(import.meta.url).resolve('@zhin.js/ai');`,
      `(await import('node:module')).createRequire(import.meta.url)('zhin.js');`,
    ].join('\n');
    expect(parseImports(source, typed)).toEqual([
      'node:module',
      'module',
      'node:module',
      '@zhin.js/agent',
      '@zhin.js/core',
      '@zhin.js/harness',
      '@zhin.js/plugin-runtime',
      '@zhin.js/ai',
      'node:module',
      'zhin.js',
    ]);
  });

  it('maskCommentsAndTemplates keeps createRequire / require.resolve specifiers while blanking non-specifier strings', () => {
    const source = [
      `const fake = "req('@zhin.js/agent')";`,
      `const req = createRequire(import.meta.url);`,
      `req('@zhin.js/agent');`,
      `require.resolve('@zhin.js/core');`,
    ].join('\n');
    const masked = maskCommentsAndTemplates(source);
    const lines = masked.split('\n');
    expect(lines[0]).toBe('const fake = "                     ";');
    expect(lines[2]).toBe("req('@zhin.js/agent');");
    expect(lines[3]).toBe("require.resolve('@zhin.js/core');");
  });

  it('handles comma-separated declarators, nested require.resolve, and does not double-count `const require = createRequire(...)`', () => {
    const source = [
      `import { createRequire } from 'node:module';`,
      `const require = createRequire(import.meta.url), sdkReq = createRequire(require.resolve('@zhin.js/core'));`,
      `require('@zhin.js/harness');`,
      `sdkReq('@zhin.js/agent');`,
    ].join('\n');
    expect(parseImports(source)).toEqual([
      'node:module',
      '@zhin.js/core',
      '@zhin.js/harness',
      '@zhin.js/agent',
    ]);
  });

  it('does not treat the result of an immediately-invoked createRequire() as a require function', () => {
    const source = [
      `const loaded = createRequire(import.meta.url)('@zhin.js/core');`,
      `loaded('@zhin.js/agent');`,
    ].join('\n');
    expect(parseImports(source)).toEqual(['@zhin.js/core']);
  });

  it('ignores non-import resolve/req calls and comments/strings/templates/regexes', () => {
    const source = [
      `// const req = createRequire(import.meta.url); req('@zhin.js/agent');`,
      `/* createRequire(import.meta.url)('@zhin.js/agent'); require.resolve('@zhin.js/core'); */`,
      `const dq = "const req = createRequire(import.meta.url); req('@zhin.js/agent');";`,
      `const sq = 'require.resolve("@zhin.js/agent");';`,
      'const tpl = `createRequire(import.meta.url).resolve(\'@zhin.js/agent\')`;',
      `const re = /require\\.resolve\\(['"]@zhin\\.js\\/agent['"]\\)/;`,
      `path.resolve('@zhin.js/agent');`,
      `Promise.resolve('@zhin.js/agent');`,
      `function handle(req: (id: string) => void) { req('@zhin.js/agent'); }`,
      `obj.require('@zhin.js/agent');`,
      `obj.require.resolve('@zhin.js/agent');`,
    ].join('\n');
    expect(parseImports(source, typed)).toEqual([]);
  });

  it('respects lexical shadowing for bound createRequire aliases', () => {
    const source = [
      `import { createRequire } from 'node:module';`,
      `const req = createRequire(import.meta.url);`,
      `function shadowedParam(req: (id: string) => unknown) {`,
      `  req('@zhin.js/agent');`,
      `  (req as any)('@zhin.js/kernel');`,
      `  return req.resolve('@zhin.js/harness');`,
      `}`,
      `function shadowedLocal() {`,
      `  const req = (id: string) => id;`,
      `  req('@zhin.js/workroom');`,
      `}`,
      `{`,
      `  const req = (id: string) => id;`,
      `  req('@zhin.js/ai');`,
      `}`,
      `req('@zhin.js/core');`,
    ].join('\n');
    expect(parseImports(source)).toEqual(['node:module', '@zhin.js/core']);
  });

  it('detects bound createRequire / require callees wrapped in parentheses or TypeScript casts', () => {
    const parenAndAs = [
      `import { createRequire } from 'node:module';`,
      `const req = createRequire(import.meta.url);`,
      `(req)('@zhin.js/agent');`,
      `(req as any)('@zhin.js/core');`,
      `(req as NodeRequire).resolve('@zhin.js/harness');`,
      `(require as any)('@zhin.js/kernel');`,
      `(require as NodeRequire).resolve('@zhin.js/ai');`,
    ].join('\n');
    expect(parseImports(parenAndAs)).toEqual([
      'node:module',
      '@zhin.js/agent',
      '@zhin.js/core',
      '@zhin.js/harness',
      '@zhin.js/kernel',
      '@zhin.js/ai',
    ]);

    const angleBracketCast = [
      `import { createRequire } from 'node:module';`,
      `const req = createRequire(import.meta.url);`,
      `(<any>req)('@zhin.js/agent');`,
      `(<NodeRequire>req).resolve('@zhin.js/core');`,
    ].join('\n');
    expect(parseImports(angleBracketCast)).toEqual([
      'node:module',
      '@zhin.js/agent',
      '@zhin.js/core',
    ]);
  });

  it('blocks architecture-layer, plugin-forbidden, workroom, and undeclared-dep bypasses via createRequire / require.resolve', () => {
    const bypassSource = [
      `import { createRequire } from 'node:module';`,
      `const req = createRequire(import.meta.url);`,
      `req('@zhin.js/agent');`,
      `req.resolve('@zhin.js/kernel');`,
      `createRequire(import.meta.url)('@zhin.js/workroom');`,
      `require.resolve('zhin.js');`,
    ].join('\n');

    const extracted = parseImports(bypassSource, typed);
    expect(checkImport('packages/im/core', 'packages/im/core/src/a.ts', extracted[1]!)).toMatchObject({ valid: false });
    expect(checkImport('basic/cli', 'basic/cli/src/a.ts', extracted[4]!)).toMatchObject({ valid: false });
    expect(findPluginForbiddenImports('plugins/features/demo/src/a.ts', bypassSource).map(v => v.import)).toEqual(['@zhin.js/kernel']);
    expect(findAgentWorkroomViolations({ file: 'packages/im/agent/src/a.ts', content: bypassSource }).map(v => v.import)).toEqual(['@zhin.js/workroom']);
    expect(findUndeclaredWorkspaceImports({
      file: 'packages/im/core/src/a.ts',
      content: bypassSource,
      manifest: { name: '@zhin.js/core', dependencies: {} },
      manifestPath: 'packages/im/core/package.json',
      workspacePackageNames: new Set(['@zhin.js/agent', '@zhin.js/kernel', '@zhin.js/workroom', 'zhin.js']),
    }).map(v => v.packageName)).toEqual(['@zhin.js/agent', '@zhin.js/kernel', '@zhin.js/workroom', 'zhin.js']);
  });
});

describe('barrel re-export rule', () => {
  const restricted = (value: string) => value.startsWith('./workroom/');

  it('accepts pure re-exports', () => {
    const source = `export { a } from './workroom/a.js';\nexport type { B } from './workroom/b.js';\nexport * from './workroom/c.js';`;
    expect(findBarrelViolations(source, restricted)).toEqual([]);
  });

  it.each([
    `export type * from './workroom/a.js';`,
    `export * as ns from './workroom/a.js';`,
    `export type * as ns from './workroom/a.js';`,
  ])('accepts %s', (source) => {
    expect(findBarrelViolations(source, restricted)).toEqual([]);
  });

  it('reports a mixed export type * and import as exactly one violation', () => {
    const source = `export type * from './workroom/a.js'; import { a } from './workroom/a.js';`;
    expect(findBarrelViolations(source, restricted)).toEqual(['./workroom/a.js']);
  });

  it('reports import ... from into a domain directory', () => {
    expect(findBarrelViolations(`import { a } from './workroom/a.js';`, restricted)).toEqual(['./workroom/a.js']);
    expect(findBarrelViolations(`import type { A } from './workroom/a.js';`, restricted)).toEqual(['./workroom/a.js']);
    expect(findBarrelViolations(`const m = import('./workroom/a.js');`, restricted)).toEqual(['./workroom/a.js']);
  });

  it('still reports an import that shares a specifier with a re-export', () => {
    const source = `import x from './workroom/a.js';\nexport { y } from './workroom/a.js';`;
    expect(findBarrelViolations(source, restricted)).toEqual(['./workroom/a.js']);
  });

  it('ignores non-restricted imports', () => {
    expect(findBarrelViolations(`import x from './other.js';`, restricted)).toEqual([]);
  });
});

describe('data-governance direction rule', () => {
  const src = '/repo/packages/im/agent/src';
  const file = `${src}/data-governance/a.ts`;
  const forbiddenRoots = ['workroom', 'workroom-runtime', 'portfolio'].map(n => `${src}/${n}`);
  const run = (content: string) => findForbiddenRelativeImports({ file, content, forbiddenRoots });

  it.each([
    ['import', `import { x } from '../workroom/x.js';`],
    ['type-only import', `import type { X } from '../workroom/x.js';`],
    ['export * from', `export * from '../workroom/x.js';`],
    ['workroom-runtime', `import { x } from '../workroom-runtime/x.js';`],
    ['portfolio', `import { x } from '../portfolio/x.js';`],
    ['inline import() type', `export type T = import('../workroom/x.js').X;`],
    ['export { x } from', `export { x } from '../workroom/x.js';`],
  ])('reports %s', (_n, content) => {
    expect(run(content)).toHaveLength(1);
  });

  it.each([
    `import { x } from './canonical-value.js';`,
    `import { x } from '../data-governance/x.js';`,
    `import fs from 'node:fs';`,
    `import { x } from '../workroom-extra/x.js';`,
    `export type T = import('./x.js').X;`,
  ])('does not report %s', content => {
    expect(run(content)).toEqual([]);
  });

  it.each(['workroom', 'workroom-runtime', 'portfolio'])('exposes the matching root for %s', name => {
    expect(run(`import { x } from '../${name}/x.js';`)[0].root).toBe(`${src}/${name}`);
  });
});

describe('workroom package specifier rule', () => {
  it.each([
    '@zhin.js/workroom',
    '@zhin.js/workroom/workroom/a.js',
    '@zhin.js/workroom/portfolio/b.js',
  ])('matches %s', (s) => {
    expect(isWorkroomPackageSpecifier(s)).toBe(true);
  });

  it.each([
    '@zhin.js/workroom-extra',
    '@zhin.js/workroomx',
    '@zhin.js/agent',
    './workroom/a.js',
    'workroom',
  ])('does not match %s', (s) => {
    expect(isWorkroomPackageSpecifier(s)).toBe(false);
  });

  it('non-barrel branch sees bare specifiers, including import type', () => {
    const source = `import type { A } from '@zhin.js/workroom/workroom/a.js';\nimport { b } from '@zhin.js/workroom';`;
    const hits = parseImports(source, typed).filter(isWorkroomPackageSpecifier);
    expect(hits).toEqual(['@zhin.js/workroom/workroom/a.js', '@zhin.js/workroom']);
  });
});

describe('agent must not reference workroom (A4b)', () => {
  it.each([
    '@zhin.js/workroom',
    '@zhin.js/workroom/workroom/a.js',
    './workroom/a.js',
    '../workroom-runtime/x.js',
    '../portfolio/x.js',
    '../../data-governance/x.js',
  ])('forbids %s, including in barrels', (s) => {
    expect(isAgentForbiddenWorkroomReference(s)).toBe(true);
  });

  it.each([
    '@zhin.js/workroom-extra',
    '@zhin.js/core',
    './plugin-runtime/index.js',
    '../workroom-extra/x.js',
    'node:path',
  ])('allows %s', (s) => {
    expect(isAgentForbiddenWorkroomReference(s)).toBe(false);
  });
});

describe('workroom domain directories stay framework-free', () => {
  it.each([
    '@zhin.js/agent',
    '@zhin.js/agent/runtime',
    '@zhin.js/plugin-runtime',
    '@zhin.js/core',
    'zod',
    'fs',
  ])('forbids bare import %s', (s) => {
    expect(isForbiddenDomainSpecifier(s)).toBe(true);
  });

  it.each([
    '@zhin.js/im-contract',
    '@zhin.js/im-contract/sub',
    'node:path',
    'node:fs/promises',
    './x.js',
    '../workroom/x.js',
  ])('allows %s', (s) => {
    expect(isForbiddenDomainSpecifier(s)).toBe(false);
  });
});

describe('findAgentWorkroomViolations', () => {
  const file = 'packages/im/agent/src/x.ts';
  const run = (content: string) => findAgentWorkroomViolations({ file, content });

  it.each([
    ['bare package', `import { a } from '@zhin.js/workroom';`],
    ['package subpath', `import { a } from '@zhin.js/workroom/runtime';`],
    ['export * barrel', `export * from '@zhin.js/workroom';`],
    ['type-only import', `import type { A } from '@zhin.js/workroom';`],
    ['type-only re-export', `export type { A } from '@zhin.js/workroom';`],
    ['dynamic import()', `const m = await import('@zhin.js/workroom');`],
    ['relative workroom', `import { a } from '../workroom/a.js';`],
    ['relative portfolio', `import { a } from './portfolio/a.js';`],
    ['relative data-governance', `export * from '../data-governance/index.js';`],
    ['relative workroom-runtime', `import { a } from '../../workroom-runtime/a.js';`],
  ])('reports %s', (_name, content) => {
    const violations = run(content);
    expect(violations).toHaveLength(1);
    expect(violations[0].file).toBe(file);
    expect(violations[0].reason).toContain('must not reference @zhin.js/workroom');
  });

  it.each([
    `import { a } from '@zhin.js/workroomx';`,
    `import { a } from './workroomish.js';`,
    `import { a } from '@zhin.js/core';`,
    `// import { a } from '@zhin.js/workroom';`,
  ])('allows %s', (content) => {
    expect(run(content)).toEqual([]);
  });
});

describe('findAgentManifestWorkroomViolations', () => {
  it.each(['dependencies', 'optionalDependencies', 'peerDependencies', 'devDependencies'])(
    'reports %s',
    (section) => {
      const violations = findAgentManifestWorkroomViolations(
        { [section]: { '@zhin.js/workroom': 'workspace:*' } },
        'packages/im/agent/package.json',
      );
      expect(violations).toEqual([{
        file: 'packages/im/agent/package.json',
        import: '@zhin.js/workroom',
        reason: `@zhin.js/agent must not depend on @zhin.js/workroom (${section}); direction is workroom -> agent`,
      }]);
    },
  );

  it('allows manifests without workroom', () => {
    expect(findAgentManifestWorkroomViolations(
      { dependencies: { '@zhin.js/core': 'workspace:*', '@zhin.js/workroomx': '1' } },
      'p.json',
    )).toEqual([]);
  });
});

describe('findUndeclaredWorkspaceImports', () => {
  const workspacePackageNames = new Set(['@zhin.js/core', '@zhin.js/agent', '@zhin.js/tool', 'zhin.js']);

  it('extracts bare package names and ignores relative, node:, and # specifiers', () => {
    expect(extractBarePackageName('@zhin.js/agent/config')).toBe('@zhin.js/agent');
    expect(extractBarePackageName('zhin.js/command')).toBe('zhin.js');
    expect(extractBarePackageName('zod')).toBe('zod');
    expect(extractBarePackageName('./local.js')).toBeNull();
    expect(extractBarePackageName('../parent.js')).toBeNull();
    expect(extractBarePackageName('node:fs')).toBeNull();
    expect(extractBarePackageName('#internal')).toBeNull();
  });

  it('reports undeclared workspace value and type imports', () => {
    const violations = findUndeclaredWorkspaceImports({
      file: 'packages/im/foo/src/index.ts',
      content: [
        `import { a } from '@zhin.js/core';`,
        `import type { B } from '@zhin.js/agent/config';`,
        `export type { C } from 'zhin.js/command';`,
      ].join('\n'),
      manifest: {
        name: '@zhin.js/foo',
        dependencies: { '@zhin.js/core': 'workspace:*' },
      },
      manifestPath: 'packages/im/foo/package.json',
      workspacePackageNames,
    });
    expect(violations).toEqual([
      {
        file: 'packages/im/foo/src/index.ts',
        import: '@zhin.js/agent/config',
        packageName: '@zhin.js/agent',
        manifestPath: 'packages/im/foo/package.json',
        reason: '@zhin.js/foo imports workspace package "@zhin.js/agent" (@zhin.js/agent/config) without declaring it in packages/im/foo/package.json',
      },
      {
        file: 'packages/im/foo/src/index.ts',
        import: 'zhin.js/command',
        packageName: 'zhin.js',
        manifestPath: 'packages/im/foo/package.json',
        reason: '@zhin.js/foo imports workspace package "zhin.js" (zhin.js/command) without declaring it in packages/im/foo/package.json',
      },
    ]);
  });

  it('allows self-imports, declared dependencies across all sections, and external packages', () => {
    const violations = findUndeclaredWorkspaceImports({
      file: 'packages/im/core/src/index.ts',
      content: [
        `import { self } from '@zhin.js/core';`,
        `import { a } from '@zhin.js/agent';`,
        `import type { T } from '@zhin.js/tool';`,
        `import { z } from 'zhin.js';`,
        `import { external } from 'zod';`,
        `const code = "import { definePlugin } from 'zhin.js';";`,
      ].join('\n'),
      manifest: {
        name: '@zhin.js/core',
        dependencies: { '@zhin.js/agent': 'workspace:*' },
        peerDependencies: { '@zhin.js/tool': 'workspace:^' },
        devDependencies: { 'zhin.js': 'workspace:*' },
      },
      manifestPath: 'packages/im/core/package.json',
      workspacePackageNames,
    });
    expect(violations).toEqual([]);
  });
});

describe('ADR 0054 management packages', () => {
  it('keeps @zhin.js/cli and @zhin.js/gateway off IM layers and zhin.js', () => {
    for (const key of ['basic/cli', 'packages/host/gateway'] as const) {
      const allowed = layers[key].allowedImports;
      expect(allowed).not.toContain('packages/im');
      expect(allowed).not.toContain('packages/host');
      expect(allowed).toEqual(expect.arrayContaining(['packages/im/plugin-runtime', 'packages/im/runtime', 'packages/host/http']));
    }
    expect(layers['packages/host/gateway'].allowedImports).not.toContain('basic');
    expect(layers['basic/cli'].allowedImports).toContain('packages/host/gateway');
    expect(layers['packages/im/zhin/src/instance'].allowedImports).toContain('packages/host');
    expect(packageNameToPath['@zhin.js/gateway']).toBe('packages/host/gateway');
  });

  it('rejects IM-layer dependencies in any manifest section', () => {
    const violations = findManagementManifestViolations({
      dependencies: { '@zhin.js/runtime': 'workspace:*', '@zhin.js/core': 'workspace:*' },
      devDependencies: { 'zhin.js': 'workspace:*', '@zhin.js/host-http': 'workspace:*' },
      peerDependencies: { '@zhin.js/agent': 'workspace:^' },
      optionalDependencies: { '@zhin.js/mcp': 'workspace:*' },
    }, 'basic/cli/package.json', '@zhin.js/cli');
    expect(violations.map(v => v.import).sort()).toEqual(['@zhin.js/agent', '@zhin.js/core', '@zhin.js/mcp', 'zhin.js']);
    expect(findManagementManifestViolations({ dependencies: { '@zhin.js/cli': 'workspace:*' } }, 'packages/host/gateway/package.json', '@zhin.js/gateway'))
      .toEqual([expect.objectContaining({ import: '@zhin.js/cli' })]);
  });
});

describe('relative imports are resolved to their package', () => {
  it('allows relative imports inside the same package', () => {
    expect(checkImport('packages/im/core', 'packages/im/core/src/message.ts', './utils.js')).toEqual({ valid: true });
    expect(checkImport('packages/im/zhin', 'packages/im/zhin/src/index.ts', './instance/start-command.js')).toEqual({ valid: true });
  });

  it('resolves the target package and layer', () => {
    expect(resolveRelativeImport('packages/im/core/src/message.ts', '../../agent/src/index.js')).toMatchObject({
      target: 'packages/im/agent/src/index.js',
      sourcePackage: 'packages/im/core',
      targetPackage: 'packages/im/agent',
      targetLayer: 'packages/im/agent',
      samePackage: false,
    });
  });

  it('checks a cross-package relative import outside src/ against the target layer', () => {
    expect(checkImport('packages/im/core', 'packages/im/core/evals/message.ts', '../../agent/src/index.js'))
      .toMatchObject({ valid: false, targetLayer: 'packages/im/agent', reason: 'Layer "packages/im/core" cannot import from "packages/im/agent"' });
    expect(checkImport('packages/im/kernel', 'packages/im/kernel/scripts/index.ts', '../../core/src/index.js'))
      .toMatchObject({ valid: false, targetLayer: 'packages/im/core' });
    // agent may depend on core / ai, whether by name or by (eval-only) relative path
    expect(checkImport('packages/im/agent', 'packages/im/agent/evals/framework/driver.ts', '../../../core/src/index.js'))
      .toEqual({ valid: true });
  });

  it('rejects relative imports that leave every layered package', () => {
    expect(checkImport('packages/im/core', 'packages/im/core/evals/message.ts', '../../../../plugins/utils/rss/plugin.js'))
      .toMatchObject({ valid: false, reason: expect.stringContaining('outside every architecture layer') });
    expect(checkImport('packages/im/kernel', 'packages/im/kernel/evals/index.ts', '../../../../scripts/lib/parse-imports.mjs'))
      .toMatchObject({ valid: false, reason: expect.stringContaining('"scripts/lib/parse-imports.mjs"') });
    // from src/ the stricter rule answers first
    expect(checkImport('packages/im/core', 'packages/im/core/src/message.ts', '../../../../plugins/utils/rss/plugin.js'))
      .toMatchObject({ valid: false, reason: expect.stringContaining('by relative path') });
  });

  it('forbids any cross-package relative import from a package src/ (#1250 review L1)', () => {
    // zhin's instance root may import every IM layer by name, but never by relative path from src/
    expect(checkImport('packages/im/zhin/src/instance', 'packages/im/zhin/src/instance/start-command.ts', '../../../agent/src/index.js'))
      .toMatchObject({ valid: false, reason: expect.stringContaining('by relative path') });
    expect(checkImport('packages/im/agent', 'packages/im/agent/src/index.ts', '../../core/src/index.js'))
      .toMatchObject({ valid: false, reason: expect.stringContaining('import the package by name') });
    // evals/ (and tests/) still follow the target layer
    expect(checkImport('packages/im/agent', 'packages/im/agent/evals/framework/driver.ts', '../../../core/src/index.js')).toEqual({ valid: true });
  });

  it('lets tool configs extend the root config', () => {
    expect(checkImport('packages/im/agent', 'packages/im/agent/evals/vitest.config.ts', '../../../../vitest.config.js')).toEqual({ valid: true });
  });
});

describe('layer lookup is separator-agnostic (#1250 review M5)', () => {
  it('maps Windows relative paths to their layer', () => {
    expect(layerForRelativePath('packages\\im\\core\\src\\message.ts')).toBe('packages/im/core');
    expect(layerForRelativePath('packages\\im\\zhin\\src\\instance\\start-command.ts')).toBe('packages/im/zhin/src/instance');
    expect(layerForRelativePath('packages/im/core/src/message.ts')).toBe('packages/im/core');
    expect(layerForRelativePath('scripts\\x.mjs')).toBeNull();
  });

  it('resolves the layer of a win32 absolute path', () => {
    expect(getLayerForFile('C:\\repo\\packages\\im\\agent\\src\\index.ts', { pathImpl: path.win32, root: 'C:\\repo' })).toBe('packages/im/agent');
    expect(getLayerForFile('C:\\repo\\plugins\\x\\index.ts', { pathImpl: path.win32, root: 'C:\\repo' })).toBe(layerForRelativePath('plugins/x/index.ts'));
  });

  it('checks a relative import from a Windows-style source path', () => {
    expect(checkImport('packages/im/core', 'packages\\im\\core\\src\\message.ts', './utils.js')).toEqual({ valid: true });
  });
});

describe('check-architecture-layers.mjs wiring', () => {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const scriptPath = path.join(scriptDir, 'check-architecture-layers.mjs');

  it('delegates the agent -> workroom and undeclared workspace checks to the tested pure functions', () => {
    const source = fs.readFileSync(scriptPath, 'utf8');
    expect(source).toContain("from './lib/agent-workroom-boundary.mjs'");
    expect(source).toMatch(/findAgentWorkroomViolations\(/u);
    expect(source).toMatch(/findAgentManifestWorkroomViolations\(/u);
    expect(source).toMatch(/findUndeclaredWorkspaceImports\(/u);
    expect(source).toContain("'packages/im/harness'");
    expect(source).toContain("'packages/im/permission'");
    expect(source).toContain("'packages/im/schedule-feature'");
    expect(layers['packages/im/harness']).toBeDefined();
    expect(layers['packages/im/workroom']).toBeUndefined();
    expect(packageNameToPath['@zhin.js/harness']).toBe('packages/im/harness');
    expect(packageNameToPath['@zhin.js/workroom' as keyof typeof packageNameToPath]).toBeUndefined();
  });

  it('passes against the real repository', () => {
    const out = execFileSync('node', [scriptPath], { encoding: 'utf8' });
    expect(out).toContain('Harness Agent -> Workroom reference check: OK.');
    expect(out).toContain('Harness undeclared workspace dependency check: OK.');
  }, 60_000);
});

describe('plugin forbidden imports', () => {
  it('rejects a plugin importing @zhin.js/kernel directly', () => {
    const found = findPluginForbiddenImports(
      'plugins/features/demo/src/a.ts',
      "import { ScheduleEngine } from '@zhin.js/kernel'\nimport type { X } from '@zhin.js/kernel/sub'\n",
    )
    expect(found.map(v => v.import)).toEqual(['@zhin.js/kernel', '@zhin.js/kernel/sub'])
  })

  it('rejects a relative path into kernel source', () => {
    const found = findPluginForbiddenImports(
      'plugins/features/demo/src/a.ts',
      "import { x } from '../../../../packages/im/kernel/src/index.js'\nimport { y } from './local.js'\n",
    )
    expect(found.map(v => v.import)).toEqual(['../../../../packages/im/kernel/src/index.js'])
  })

  it('allows core, zhin.js and external packages', () => {
    expect(findPluginForbiddenImports(
      'examples/minimal-bot/src/index.ts',
      "import { x } from '@zhin.js/core'\nimport { definePlugin } from 'zhin.js'\nimport y from 'kernel-utils'\n",
    )).toEqual([])
  })

  it('scans plugins/ and examples/ (skipping tests/ and node_modules/) from a fixture root', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zhin-arch-'))
    try {
      const write = (relative: string, text: string) => {
        fs.mkdirSync(path.dirname(path.join(root, relative)), { recursive: true })
        fs.writeFileSync(path.join(root, relative), text)
      }
      const bad = "import { ScheduleEngine } from '@zhin.js/kernel'\n"
      write('plugins/features/demo/src/a.ts', bad)
      write('examples/bot/src/index.tsx', bad)
      write('examples/bot/run.mjs', bad)
      write('plugins/features/demo/lib/index.js', bad)
      write('plugins/features/demo/tests/a.test.ts', bad)
      write('plugins/features/demo/node_modules/x/index.ts', bad)
      write('packages/im/core/src/x.ts', bad)
      expect(scanPluginSources(root).map(v => v.file).sort()).toEqual([
        'examples/bot/run.mjs',
        'examples/bot/src/index.tsx',
        'plugins/features/demo/src/a.ts',
      ])
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it('is wired into the script run', () => {
    const source = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'check-architecture-layers.mjs'), 'utf8')
    expect(source).toMatch(/reverseViolations\.push\(\.\.\.scanPluginSources\(\)\)/u)
  })
})
