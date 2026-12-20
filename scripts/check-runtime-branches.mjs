#!/usr/bin/env node
/**
 * Only `@zhin.js/plugin-runtime/js-runtime` adapts Zhin to the JavaScript runtime it runs on (Node.js, Bun).
 *
 * Production sources of `basic/`, `packages/` and `plugins/` must not test or call runtime-specific
 * APIs themselves; they ask `currentRuntime()` for the runtime profile instead (child commands,
 * module hooks, TypeScript stripping, version requirements). Flagged, outside
 * `packages/im/plugin-runtime/src/js-runtime/adapters/`:
 *
 * - `globalThis.Bun` / `globalThis.Deno`, `typeof Bun`, `'Bun' in globalThis` and members of the
 *   `Bun` / `Deno` globals,
 * - `process.versions.bun` / `process.versions.deno`,
 * - `process.execPath` (spawn through `currentRuntime().childCommand()`),
 * - `registerHooks`, `register` and `stripTypeScriptTypes` of `node:module` (in a file that imports
 *   it, or on an inline `require('node:module')`).
 *
 * Comments are ignored (shared string-aware stripper), and so are tests, `.d.ts` files, build
 * output, `scripts/` directories (development tooling that runs on Node) and browser bundles
 * (`client/`). A genuine exception goes into `scripts/runtime-branches-allowlist.json` with the
 * file, the rule, a `text` fragment of the line and a reason.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from './lib/strip-comments.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const SCAN_ROOTS = ['basic', 'packages', 'plugins'];
export const ADAPTER_ROOT = 'packages/im/plugin-runtime/src/js-runtime/adapters/';
const SOURCE_FILE = /\.(?:[cm]?[jt]s|[jt]sx)$/u;
const SKIPPED_DIRECTORIES = new Set(['node_modules', 'lib', 'dist', 'tests', 'test', '__tests__', 'scripts', 'client', 'fixtures', '.turbo']);
const ALLOWLIST_FILE = path.join(repoRoot, 'scripts/runtime-branches-allowlist.json');

/**
 * `pattern` runs on code with comments removed and the text of quoted strings blanked (so a log
 * message that mentions `Bun.version` passes); `quoted` runs on code with comments removed only,
 * for forms that name the runtime in a string (`'Bun' in globalThis`, `process.versions['bun']`).
 */
const RULES = Object.freeze([
  {
    id: 'runtime-global',
    pattern: /\bglobalThis\s*\??\.\s*(?:Bun|Deno)\b|(?<![.\w$])(?:Bun|Deno)\s*\??\.\s*[A-Za-z_$]|\btypeof\s+(?:Bun|Deno)\b/u,
    quoted: /\bglobalThis\s*\[\s*['"`](?:Bun|Deno)['"`]\s*\]|['"`](?:Bun|Deno)['"`]\s+in\s+globalThis\b/u,
  },
  {
    id: 'runtime-version',
    pattern: /\bprocess\s*\.\s*versions\s*\??\.\s*(?:bun|deno)\b/u,
    quoted: /\bprocess\s*\.\s*versions\s*\??\.?\s*\[\s*['"`](?:bun|deno)['"`]\s*\]/u,
  },
  {
    id: 'exec-path',
    pattern: /\bprocess\s*\??\.\s*execPath\b|\{[^}]*\bexecPath\b[^}]*\}\s*=\s*process\b/u,
    quoted: /\bprocess\s*\[\s*['"`]execPath['"`]\s*\]|\{[^}]*\bexecPath\b[^}]*\}\s*from\s*['"](?:node:)?process['"]/u,
  },
]);
/** `require('node:module').register…` / `getBuiltinModule('node:module').registerHooks…` in one expression. */
const INLINE_MODULE_HOOK = /\(\s*['"](?:node:)?module['"]\s*\)\s*\??\.\s*(?:register|registerHooks|stripTypeScriptTypes)\b/u;

/** Blanks the text of single-line `'…'` / `"…"` strings (quotes and length kept). */
export function blankQuotedText(line) {
  return line.replace(/(['"])((?:\\.|(?!\1)[^\\])*)\1/gu, (_match, quote, body) => `${quote}${' '.repeat(body.length)}${quote}`);
}
const NODE_MODULE_IMPORT = /\bfrom\s*['"](?:node:)?module['"]|\bimport\s*\(\s*['"](?:node:)?module['"]\s*\)|\bgetBuiltinModule\s*\(\s*['"](?:node:)?module['"]\s*\)/u;
const MODULE_HOOK_API = /\b(?:registerHooks|stripTypeScriptTypes)\b|\.\s*register\s*\(/u;

function isSourceFile(name) {
  return SOURCE_FILE.test(name) && !name.endsWith('.d.ts') && !/\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(name) && !/\.test-d\.ts$/u.test(name);
}

/** Repository-relative production source files under {@link SCAN_ROOTS}. */
export function collectSourceFiles(root = repoRoot) {
  const files = [];
  const walk = (directory) => {
    for (const entry of fs.readdirSync(path.join(root, directory), { withFileTypes: true })) {
      const relative = `${directory}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRECTORIES.has(entry.name) && !entry.name.startsWith('.')) walk(relative);
      } else if (entry.isFile() && isSourceFile(entry.name)) {
        files.push(relative);
      }
    }
  };
  for (const scanRoot of SCAN_ROOTS) if (fs.existsSync(path.join(root, scanRoot))) walk(scanRoot);
  return files.sort();
}

/**
 * Runtime-specific uses in one file's source.
 * @param {string} source
 * @returns {{ rule: string, line: number, text: string }[]}
 */
export function findRuntimeBranches(source) {
  const code = stripComments(source);
  const lines = code.split('\n');
  const original = source.split('\n');
  const importsNodeModule = NODE_MODULE_IMPORT.test(code);
  const findings = [];
  /** Lines of `import { … } from 'node:module'` statements, checked as a whole (they may span lines). */
  const importLines = new Set();
  if (importsNodeModule) {
    for (const match of code.matchAll(/import\s*\{[^}]*\}\s*from\s*['"](?:node:)?module['"]/gu)) {
      const first = code.slice(0, match.index).split('\n').length;
      const last = first + match[0].split('\n').length - 1;
      for (let line = first; line <= last; line += 1) importLines.add(line);
      if (/\b(?:register|registerHooks|stripTypeScriptTypes)\b/u.test(match[0])) {
        findings.push({ rule: 'node-module-hooks', line: first, text: original[first - 1].trim() });
      }
    }
  }
  lines.forEach((line, index) => {
    const unquoted = blankQuotedText(line);
    for (const rule of RULES) {
      if (rule.pattern.test(unquoted) || rule.quoted.test(line)) findings.push({ rule: rule.id, line: index + 1, text: original[index].trim() });
    }
    if (INLINE_MODULE_HOOK.test(line)) {
      findings.push({ rule: 'node-module-hooks', line: index + 1, text: original[index].trim() });
      return;
    }
    if (importsNodeModule && !importLines.has(index + 1) && MODULE_HOOK_API.test(unquoted)) {
      findings.push({ rule: 'node-module-hooks', line: index + 1, text: original[index].trim() });
    }
  });
  return findings;
}

function loadAllowlist() {
  if (!fs.existsSync(ALLOWLIST_FILE)) return [];
  const entries = JSON.parse(fs.readFileSync(ALLOWLIST_FILE, 'utf8'));
  for (const entry of entries) {
    if (!entry.file || !entry.rule || !entry.text || !entry.reason) {
      throw new Error(`runtime-branches-allowlist.json: every entry needs file, rule, text and reason (${JSON.stringify(entry)})`);
    }
  }
  return entries;
}

export function checkRuntimeBranches(root = repoRoot) {
  const allowlist = loadAllowlist();
  const used = new Set();
  const violations = [];
  for (const file of collectSourceFiles(root)) {
    if (file.startsWith(ADAPTER_ROOT)) continue;
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    for (const finding of findRuntimeBranches(source)) {
      const allowed = allowlist.findIndex((entry) => entry.file === file && entry.rule === finding.rule && finding.text.includes(entry.text));
      if (allowed >= 0) used.add(allowed);
      else violations.push({ file, ...finding });
    }
  }
  const stale = allowlist.filter((_, index) => !used.has(index));
  return { violations, stale };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { violations, stale } = checkRuntimeBranches();
  for (const violation of violations) {
    console.error(`${violation.file}:${violation.line} [${violation.rule}] ${violation.text}`);
  }
  for (const entry of stale) {
    console.error(`runtime-branches-allowlist.json: stale entry ${entry.file} [${entry.rule}] "${entry.text}"`);
  }
  if (violations.length > 0 || stale.length > 0) {
    console.error('\nAsk currentRuntime() from @zhin.js/plugin-runtime/js-runtime instead (childCommand, installModuleHooks, stripTypeScriptTypes, assertSupported),');
    console.error('add the behaviour to an adapter in packages/im/plugin-runtime/src/js-runtime/adapters/, or add a reasoned entry to scripts/runtime-branches-allowlist.json.');
    process.exit(1);
  }
  console.log('✓ runtime-specific code stays in @zhin.js/plugin-runtime/js-runtime adapters');
}
