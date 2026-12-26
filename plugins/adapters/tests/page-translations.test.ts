import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { reviewMessages } from '../../../packages/console/client/client/review-console/messages.js';
import { LARK_WORKBENCH_DICTIONARY } from '../lark/pages/index/workbench-model.js';
import { sandboxEnglish } from '../sandbox/pages/index/messages.js';
import { WECOM_WORKBENCH_DICTIONARY } from '../wecom/pages/index/workbench-model.js';
import { spec as bilibiliSpec } from '../bilibili/pages/index/spec.js';
import { spec as juejinSpec } from '../juejin/pages/index/spec.js';

type Dictionary = Readonly<Record<string, string>>;

const adaptersRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const kitEnglish: Dictionary = readJson(
  join(adaptersRoot, '../../packages/console/client/client/locales/en.json'),
).kit;

/** Pages whose source-text dictionary is not `pages/index/locales/en.json`. */
const PAGE_DICTIONARIES: Readonly<Record<string, Dictionary | undefined>> = {
  bilibili: { ...reviewMessages, ...bilibiliSpec.dictionary },
  juejin: { ...reviewMessages, ...juejinSpec.dictionary },
  lark: LARK_WORKBENCH_DICTIONARY,
  sandbox: sandboxEnglish,
  wecom: WECOM_WORKBENCH_DICTIONARY,
};

/** Dictionaries that the page looks up without the shared kit messages. */
const WITHOUT_KIT = new Set(['lark', 'sandbox', 'wecom']);

/** Translating functions and the position of their source-text argument. */
const TRANSLATORS: Readonly<Record<string, number>> = {
  t: 0,
  translator: 0,
  renderFieldLabel: 1,
  sandboxText: 1,
};

/** Properties whose value a page translates later. */
const TRANSLATED_PROPERTIES = new Set(['messageKey', 'openLabel']);

const CJK = /[\u3400-\u9fff]/u;

/** The string literals an expression can evaluate to. */
function literals(node: ts.Expression): ts.StringLiteralLike[] {
  if (ts.isStringLiteralLike(node)) return [node];
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return literals(node.expression);
  if (ts.isConditionalExpression(node)) return [...literals(node.whenTrue), ...literals(node.whenFalse)];
  if (ts.isBinaryExpression(node)) return [...literals(node.left), ...literals(node.right)];
  return [];
}

function calleeName(node: ts.Expression): string | undefined {
  if (ts.isIdentifier(node)) return node.text;
  return ts.isPropertyAccessExpression(node) ? node.name.text : undefined;
}

/** Source texts a page file hands to a translator, directly or through a lookup table. */
function sourceTexts(fileName: string, source: string): { readonly text: string; readonly line: number }[] {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const found: ts.StringLiteralLike[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const position = TRANSLATORS[calleeName(node.expression) ?? ''];
      const argument = position === undefined ? undefined : node.arguments[position];
      if (argument) found.push(...literals(argument));
    } else if (ts.isPropertyAssignment(node) && TRANSLATED_PROPERTIES.has(node.name.getText(file))) {
      found.push(...literals(node.initializer));
    } else if (
      ts.isVariableDeclaration(node)
      && node.name.getText(file) === 'FAILURE_TEXT'
      && node.initializer
      && ts.isObjectLiteralExpression(node.initializer)
    ) {
      for (const property of node.initializer.properties) {
        if (ts.isPropertyAssignment(property)) found.push(...literals(property.initializer));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found
    .filter((node) => CJK.test(node.text))
    .map((node) => ({
      text: node.text,
      line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1,
    }));
}

/** Pages without an English interface yet. */
const CHINESE_ONLY = new Set(['icqq']);

/** Whether a literal is already chosen by language or is not interface text. */
function isLocalized(literal: ts.Node, file: ts.SourceFile): boolean {
  for (let node = literal.parent, child = literal; node; child = node, node = node.parent) {
    if (ts.isCallExpression(node)) {
      const name = calleeName(node.expression) ?? '';
      // A template with values can never match a dictionary key.
      if (name in TRANSLATORS) return !ts.isTemplateLiteralToken(literal) || ts.isNoSubstitutionTemplateLiteral(literal);
      if (['pickText', 'fieldLabel', 'fieldDesc', 'definePage', 'includes'].includes(name)) return true;
    }
    if (ts.isConditionalExpression(node) && node.condition !== child && /locale/iu.test(node.condition.getText(file))) return true;
    if (ts.isPropertyAssignment(node) && (node.name === child || /zh/iu.test(node.name.getText(file)))) return true;
    // `if (locale === 'en') return …; return '中文'`
    if (ts.isBlock(node) && node.statements.some((statement) => (
      statement.end <= literal.pos && ts.isIfStatement(statement) && /locale/iu.test(statement.expression.getText(file))
      && ts.isReturnStatement(statement.thenStatement)
    ))) return true;
  }
  return false;
}

/** Chinese literals a component renders without going through a dictionary. */
function hardCodedTexts(fileName: string, source: string): string[] {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node) || ts.isJsxText(node))
      && CJK.test(node.text) && !isLocalized(node, file)
    ) {
      found.push(`${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1} ${node.text.trim()}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

const placeholders = (text: string) => [...new Set(text.match(/\{\w+\}/gu))].sort();

const adapters = readdirSync(adaptersRoot).filter((name) => existsSync(join(adaptersRoot, name, 'pages')));

function pageDictionary(adapter: string): Dictionary {
  const locale = join(adaptersRoot, adapter, 'pages/index/locales/en.json');
  const own = PAGE_DICTIONARIES[adapter] ?? (existsSync(locale) ? readJson(locale) as Dictionary : {});
  return WITHOUT_KIT.has(adapter) ? own : { ...kitEnglish, ...own };
}

describe('adapter page English translations', () => {
  it('finds texts passed directly, conditionally and through helpers', () => {
    const source = [
      "t('直接'); i18n.t(ok ? '成功' : '失败'); t(name || '兜底');",
      "renderFieldLabel('token', '令牌'); sandboxText(locale, '沙箱');",
      "const option = { messageKey: '选项' };",
      "const FAILURE_TEXT = { failed: '原因' };",
      "t('OK'); other('忽略');",
    ].join('\n');
    expect(sourceTexts('sample.ts', source).map(({ text }) => text)).toEqual([
      '直接', '成功', '失败', '兜底', '令牌', '沙箱', '选项', '原因',
    ]);
  });

  it.each(adapters)('%s translates every page text', (adapter) => {
    const dictionary = pageDictionary(adapter);
    const pages = join(adaptersRoot, adapter, 'pages');
    const problems: string[] = [];
    for (const name of readdirSync(pages, { recursive: true, encoding: 'utf8' })) {
      if (!/\.tsx?$/u.test(name)) continue;
      const path = join(pages, name);
      for (const { text, line } of sourceTexts(path, readFileSync(path, 'utf8'))) {
        const where = `${relative(adaptersRoot, path)}:${line} ${text}`;
        const english = Object.hasOwn(dictionary, text) ? dictionary[text] : undefined;
        if (!english) problems.push(`missing: ${where}`);
        else if (CJK.test(english)) problems.push(`still Chinese: ${where}`);
        else if (placeholders(english).join() !== placeholders(text).join()) problems.push(`placeholders differ: ${where}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('tells hard-coded texts from localized ones', () => {
    const source = [
      "const a = <Card title=\"标题\" label={t('译文')}>正文</Card>;",
      "const b = locale === 'en' ? 'Sent' : '已发送';",
      "const c = `${count} 在线`;",
      "const d = { labelZh: '标签', label: '硬编码' };",
      "const e = t(`共 ${count} 个`);",
      "function role() { if (locale === 'en') return 'owner'; return '群主'; }",
    ].join('\n');
    expect(hardCodedTexts('sample.tsx', source)).toEqual(['1 标题', '1 正文', '3 在线', '4 硬编码', '5 共', '5 个']);
  });

  it.each(adapters.filter((name) => !CHINESE_ONLY.has(name)))('%s has no hard-coded Chinese in its components', (adapter) => {
    const pages = join(adaptersRoot, adapter, 'pages');
    const problems = readdirSync(pages, { recursive: true, encoding: 'utf8' })
      .filter((name) => name.endsWith('.tsx'))
      .flatMap((name) => {
        const path = join(pages, name);
        return hardCodedTexts(path, readFileSync(path, 'utf8')).map((text) => `${relative(adaptersRoot, path)}:${text}`);
      });
    expect(problems).toEqual([]);
  });
});
