import * as fs from 'node:fs';
import * as path from 'node:path';
import ts from 'typescript';

const AGENT_PACKAGE = '@zhin.js/agent';
/** `zhin.js/agent` re-exports the Agent, so it fails the same way without the package. */
const AGENT_SPECIFIER = /^(?:@zhin\.js\/agent|zhin\.js\/agent)(?:\/|$)/u;
const SOURCE_FILE = /\.[cm]?tsx?$/u;
/**
 * `prompt-sections/` and `mcps/` load only through Features the Agent tier provides; `evals/` and
 * tests never load in a running project. Everything else loads with or without the Agent.
 */
const SKIPPED_DIRECTORIES = new Set([
  'node_modules', 'lib', 'dist', 'tests', '__tests__', 'evals', 'mcps', 'prompt-sections',
]);

/** Lines of `source` that load the Agent as soon as the module is evaluated. */
export function findStaticAgentImports(source, fileName = 'source.ts') {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, false);
  const lines = [];
  for (const statement of file.statements) {
    let typeOnly;
    if (ts.isImportDeclaration(statement)) typeOnly = statement.importClause?.isTypeOnly === true;
    else if (ts.isExportDeclaration(statement)) typeOnly = statement.isTypeOnly;
    else continue;
    const specifier = statement.moduleSpecifier?.text;
    // `import { type X }` still loads the module: convention files compile with verbatimModuleSyntax.
    if (typeOnly || !specifier || !AGENT_SPECIFIER.test(specifier)) continue;
    lines.push(file.getLineAndCharacterOfPosition(statement.getStart(file)).line + 1);
  }
  return lines;
}

/** `<file>:<line>` of every static Agent import in a plugin that declares the Agent as an optional peer. */
export function findOptionalAgentImports(pluginRoot, manifest) {
  if (manifest.peerDependenciesMeta?.[AGENT_PACKAGE]?.optional !== true) return [];
  const findings = [];
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRECTORIES.has(entry.name)) visit(absolute);
      } else if (SOURCE_FILE.test(entry.name) && !/\.d\.[cm]?ts$/u.test(entry.name)) {
        const relative = path.relative(pluginRoot, absolute).split(path.sep).join('/');
        for (const line of findStaticAgentImports(fs.readFileSync(absolute, 'utf8'), entry.name)) {
          findings.push(`${relative}:${line}`);
        }
      }
    }
  };
  visit(pluginRoot);
  return findings;
}
