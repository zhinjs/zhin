import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const repository = fileURLToPath(new URL('../..', import.meta.url));

/** The pages a newcomer copies code from. Their blocks must compile as they are printed. */
const PAGES = [
  'README.md',
  'README.zh-CN.md',
  'docs/index.md',
  'docs/en/index.md',
  'docs/getting-started/index.md',
  'docs/en/getting-started/index.md',
  'docs/getting-started/first-plugin.md',
  'docs/en/getting-started/first-plugin.md',
  'docs/paths/im-bot.md',
  'docs/en/paths/im-bot.md',
  'docs/paths/ai-agent.md',
  'docs/en/paths/ai-agent.md',
];

interface Snippet { readonly page: string; readonly line: number; readonly code: string }

/** `ts` / `tsx` blocks that import something, i.e. whole files; keyed by a virtual file name. */
function snippets(): Map<string, Snippet> {
  const found = new Map<string, Snippet>();
  for (const page of PAGES) {
    const source = readFileSync(join(repository, page), 'utf8').replaceAll('\r\n', '\n');
    for (const match of source.matchAll(/^```(tsx?)[^\n]*\n([\s\S]*?)^```/gmu)) {
      const [, language, code] = match;
      if (!/^import /mu.test(code!)) continue;
      const line = source.slice(0, match.index).split('\n').length + 1;
      // Next to the documentation snippets, so package names resolve the same way for both.
      const file = `docs/snippets/newcomer-${found.size}.${language}`;
      found.set(ts.sys.resolvePath(join(repository, file)).replaceAll('\\', '/'), { page, line, code: code! });
    }
  }
  return found;
}

describe('newcomer code blocks', () => {
  const files = snippets();

  it('finds the blocks of every page', () => {
    expect(new Set([...files.values()].map(({ page }) => page))).toEqual(new Set(PAGES));
  });

  it('type-checks every block', () => {
    const config = join(repository, 'tsconfig.typecheck.json');
    const { options } = ts.parseJsonConfigFileContent(
      { ...ts.readConfigFile(config, ts.sys.readFile).config, include: [], files: [] },
      ts.sys, repository, undefined, config,
    );
    const host = ts.createCompilerHost({ ...options, noEmit: true });
    const { fileExists, readFile, getSourceFile } = host;
    host.fileExists = (file) => files.has(file) || fileExists(file);
    host.readFile = (file) => files.get(file)?.code ?? readFile(file);
    host.getSourceFile = (file, languageVersion, ...rest) => {
      const snippet = files.get(file);
      return snippet
        ? ts.createSourceFile(file, snippet.code, languageVersion, true)
        : getSourceFile(file, languageVersion, ...rest);
    };
    const program = ts.createProgram([...files.keys()], { ...options, noEmit: true }, host);
    const problems = [...files].flatMap(([file, { page, line }]) => {
      const source = program.getSourceFile(file)!;
      return [...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)].map((item) =>
        `${page}:${line + source.getLineAndCharacterOfPosition(item.start ?? 0).line} ${ts.flattenDiagnosticMessageText(item.messageText, '\n')}`);
    });
    expect(problems).toEqual([]);
  }, 60_000);

  it('uses command names that a new project does not have yet', () => {
    // New projects ship commands/hello and commands/card; a second `hello` keeps the bot from starting.
    const names = [...files.values()].filter(({ code }) => /^command\(/mu.test(code))
      .flatMap(({ code }) => [...code.matchAll(/^command\(\s*'([^']+)'/gmu)].map((match) => match[1]));
    expect(names).toContain('hi');
    expect(names).not.toContain('hello');
    expect(names).not.toContain('card');
  });
});
