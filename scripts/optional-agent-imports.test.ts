import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { findOptionalAgentImports, findStaticAgentImports } from './lib/optional-agent-imports.mjs';

describe('findStaticAgentImports', () => {
  it('flags imports and re-exports that load the Agent with the module', () => {
    expect(findStaticAgentImports("import { a } from '@zhin.js/agent';")).toEqual([1]);
    expect(findStaticAgentImports("\nimport {\n  a,\n} from '@zhin.js/agent/security';")).toEqual([2]);
    expect(findStaticAgentImports("import '@zhin.js/agent';")).toEqual([1]);
    expect(findStaticAgentImports("import { type A } from '@zhin.js/agent';")).toEqual([1]);
    expect(findStaticAgentImports("import { a } from 'zhin.js/agent';")).toEqual([1]);
    expect(findStaticAgentImports("export * from '@zhin.js/agent';")).toEqual([1]);
  });

  it('allows types, dynamic imports and other packages', () => {
    expect(findStaticAgentImports([
      "import type { A } from '@zhin.js/agent';",
      "export type { B } from '@zhin.js/agent';",
      "import { defineAgent } from '@zhin.js/agent-feature';",
      "// import { a } from '@zhin.js/agent';",
      "const load = () => import('@zhin.js/agent/security');",
      'export { load };',
    ].join('\n'))).toEqual([]);
  });
});

describe('findOptionalAgentImports', () => {
  const root = mkdtempSync(join(tmpdir(), 'optional-agent-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('scans what loads without the Agent, only when the Agent is an optional peer', () => {
    for (const file of [
      'plugin.ts', 'agents/a/skills/s/handlers.ts', 'src/view.tsx',
      'prompt-sections/p/index.ts', 'evals/e.eval.ts', 'tests/a.test.ts', 'lib/index.d.ts',
    ]) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), "import { a } from '@zhin.js/agent';\n");
    }
    const optional = { peerDependenciesMeta: { '@zhin.js/agent': { optional: true } } };
    expect(findOptionalAgentImports(root, optional).sort()).toEqual([
      'agents/a/skills/s/handlers.ts:1', 'plugin.ts:1', 'src/view.tsx:1',
    ]);
    expect(findOptionalAgentImports(root, {})).toEqual([]);
  });
});
