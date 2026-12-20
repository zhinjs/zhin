import { checkRuntimeBranches, findRuntimeBranches } from './check-runtime-branches.mjs';

const rules = (source: string) => findRuntimeBranches(source).map((finding) => finding.rule);

describe('check-runtime-branches', () => {
  it('flags runtime globals, runtime versions and process.execPath', () => {
    expect(rules("if (globalThis.Bun) {}")).toEqual(['runtime-global']);
    expect(rules("const t = new Bun.Transpiler({ loader: 'ts' });")).toEqual(['runtime-global']);
    expect(rules("Deno.exit(0);")).toEqual(['runtime-global']);
    expect(rules("if (process.versions.bun) {}")).toEqual(['runtime-version']);
    expect(rules("if (process.versions?.deno) {}")).toEqual(['runtime-version']);
    expect(rules("if (process.versions['bun']) {}")).toEqual(['runtime-version']);
    expect(rules("spawn(process.execPath, ['-e', source]);")).toEqual(['exec-path']);
  });

  it('flags node:module hook APIs, including multi-line imports', () => {
    expect(rules("import { register } from 'node:module';\nregister(url);")).toEqual(['node-module-hooks']);
    expect(rules("import * as nodeModule from 'node:module';\nnodeModule.registerHooks({ resolve, load });")).toEqual(['node-module-hooks']);
    expect(rules("import * as m from 'node:module';\nm.register(url);")).toEqual(['node-module-hooks']);
    expect(rules("import {\n  createRequire,\n  stripTypeScriptTypes,\n} from 'node:module';")).toEqual(['node-module-hooks']);
  });

  it('ignores comments, unrelated names and files without node:module', () => {
    expect(rules('// globalThis.Bun and process.execPath')).toEqual([]);
    expect(rules('/* Bun.plugin() */ const value = 1;')).toEqual([]);
    expect(rules("userModel.registerHooks({ beforeCreate });")).toEqual([]);
    expect(rules("import { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);")).toEqual([]);
    expect(rules("const bundle = myBun.version; const a = foo.Bun.x;")).toEqual([]);
  });

  it('passes on the repository with no stale allowlist entries', () => {
    expect(checkRuntimeBranches()).toEqual({ violations: [], stale: [] });
  });
});
