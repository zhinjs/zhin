import ts from 'typescript';

const REGEX_KEYWORDS = new Set([
  'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete',
  'void', 'throw', 'case', 'do', 'else', 'yield', 'await', 'default',
]);
const IDENT_CHAR = /[\w$]/u;
const MODULE_BUILTIN_SPECIFIERS = new Set(['node:module', 'module']);
const REQUIRE_CONTEXT_HINT_RE = /\b(?:createRequire|require)\b|['"](?:node:)?module['"]/u;

/**
 * 线性扫描源码：
 * - 注释（//、/* ... *\/）、模板字符串静态文本（保留 `${ ... }` 代码）、正则字面量替换为空格（保留换行）。
 * - 单/双引号字符串保留边界引号、把内部字符替换为空格，并将原始内部文本记录到 `strings` Map。
 * @param {string} content
 * @returns {{ code: string, strings: Map<number, string> }}
 */
function scanCodeAndStrings(content) {
  const length = content.length;
  const out = content.split('');
  /** @type {Map<number, string>} */
  const strings = new Map();
  /** @type {number[]} */
  const templateDepths = [];
  let depth = 0;
  let regexAllowed = true;

  const blankRange = (from, to) => {
    for (let i = from; i < to; i += 1) {
      if (out[i] !== '\n') out[i] = ' ';
    }
  };

  const scanTemplate = (from) => {
    let at = from;
    while (at < length) {
      const ch = content[at];
      if (ch === '\\') { at += 2; continue; }
      if (ch === '`') {
        blankRange(from, at + 1);
        regexAllowed = false;
        return at + 1;
      }
      if (ch === '$' && content[at + 1] === '{') {
        blankRange(from, at + 2);
        templateDepths.push(depth);
        depth = 0;
        regexAllowed = true;
        return at + 2;
      }
      at += 1;
    }
    blankRange(from, length);
    return length;
  };

  let index = 0;
  while (index < length) {
    const ch = content[index];
    const next = content[index + 1];

    if (ch === '/' && next === '/') {
      const nl = content.indexOf('\n', index);
      const end = nl < 0 ? length : nl;
      blankRange(index, end);
      index = end;
      continue;
    }
    if (ch === '/' && next === '*') {
      const close = content.indexOf('*/', index + 2);
      if (close < 0) {
        blankRange(index, length);
        break;
      }
      blankRange(index, close + 2);
      index = close + 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      let at = index + 1;
      let closed = false;
      while (at < length && content[at] !== '\n') {
        if (content[at] === '\\') { at += 2; continue; }
        if (content[at] === ch) { closed = true; break; }
        at += 1;
      }
      if (closed) {
        if (at > index + 1) {
          strings.set(index, content.slice(index + 1, at));
          blankRange(index + 1, at);
        }
        index = at + 1;
      } else {
        const end = Math.min(length, at);
        blankRange(index, end);
        index = end;
      }
      regexAllowed = false;
      continue;
    }
    if (ch === '`') {
      blankRange(index, index + 1);
      index = scanTemplate(index + 1);
      continue;
    }
    // JSX closing tag `</tag>` must never trigger regex literal scanning.
    if (ch === '<' && next === '/') {
      index += 2;
      regexAllowed = false;
      continue;
    }
    if (ch === '/' && regexAllowed) {
      let at = index + 1;
      let inClass = false;
      let closed = false;
      while (at < length && content[at] !== '\n') {
        const current = content[at];
        if (current === '\\') { at += 2; continue; }
        if (current === '[') inClass = true;
        else if (current === ']') inClass = false;
        else if (current === '/' && !inClass) { closed = true; break; }
        at += 1;
      }
      if (closed) {
        at += 1;
        while (at < length && IDENT_CHAR.test(content[at])) at += 1;
        blankRange(index, at);
        index = at;
        regexAllowed = false;
        continue;
      }
      index += 1;
      regexAllowed = true;
      continue;
    }
    if (IDENT_CHAR.test(ch)) {
      let at = index + 1;
      while (at < length && IDENT_CHAR.test(content[at])) at += 1;
      regexAllowed = REGEX_KEYWORDS.has(content.slice(index, at));
      index = at;
      continue;
    }
    if (ch === '{') {
      depth += 1;
      regexAllowed = true;
      index += 1;
      continue;
    }
    if (ch === '}') {
      if (depth === 0 && templateDepths.length > 0) {
        depth = templateDepths.pop();
        blankRange(index, index + 1);
        index = scanTemplate(index + 1);
        continue;
      }
      depth = Math.max(0, depth - 1);
      regexAllowed = false;
      index += 1;
      continue;
    }
    if (ch === ')' || ch === ']') regexAllowed = false;
    else if (!/\s/u.test(ch)) regexAllowed = true;
    index += 1;
  }

  return { code: out.join(''), strings };
}

/**
 * @typedef {'createRequireFn' | 'moduleNamespace' | 'requireFn' | 'resolveFn' | 'other'} BindingKind
 * @typedef {{ parent: Scope | null, isFunctionRoot: boolean, bindings: Map<string, BindingKind> }} Scope
 */

/** @param {string} content */
function parseSourceFile(content) {
  const tsFile = ts.createSourceFile('source.ts', content, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS);
  const tsDiagnostics = /** @type {any} */ (tsFile).parseDiagnostics?.length ?? 0;
  if (tsDiagnostics === 0) return tsFile;
  const tsxFile = ts.createSourceFile('source.tsx', content, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
  const tsxDiagnostics = /** @type {any} */ (tsxFile).parseDiagnostics?.length ?? 0;
  return tsxDiagnostics < tsDiagnostics ? tsxFile : tsFile;
}

/** @param {ts.Node | undefined} node */
function isStaticStringLiteral(node) {
  return Boolean(node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && node.text.length > 0);
}

/**
 * Unwraps parentheses, TypeScript casts/assertions/non-null operators, and comma expressions.
 * @param {ts.Expression} expr
 * @returns {ts.Expression}
 */
function unwrapExpression(expr) {
  let current = expr;
  while (current) {
    if (
      ts.isParenthesizedExpression(current)
      || ts.isAsExpression(current)
      || ts.isTypeAssertionExpression(current)
      || ts.isSatisfiesExpression(current)
      || ts.isNonNullExpression(current)
    ) {
      current = current.expression;
      continue;
    }
    if (ts.isBinaryExpression(current) && current.operatorToken.kind === ts.SyntaxKind.CommaToken) {
      current = current.right;
      continue;
    }
    break;
  }
  return current;
}

/** @param {Scope | null} parent @param {boolean} isFunctionRoot @returns {Scope} */
function createScope(parent, isFunctionRoot) {
  return { parent, isFunctionRoot, bindings: new Map() };
}

/** @param {Scope} scope @returns {Scope} */
function nearestFunctionRoot(scope) {
  let cur = scope;
  while (cur && !cur.isFunctionRoot && cur.parent) {
    cur = cur.parent;
  }
  return cur;
}

/** @param {Scope} scope @param {string} name @returns {BindingKind | undefined} */
function lookupBinding(scope, name) {
  for (let cur = scope; cur; cur = cur.parent) {
    if (cur.bindings.has(name)) return cur.bindings.get(name);
  }
  return undefined;
}

/** @param {Scope} scope @param {string} name @returns {Scope | null} */
function findBindingOwnerScope(scope, name) {
  for (let cur = scope; cur; cur = cur.parent) {
    if (cur.bindings.has(name)) return cur;
  }
  return null;
}

/**
 * Collects all identifier names declared in a BindingName (Identifier, ObjectBindingPattern, ArrayBindingPattern).
 * @param {ts.BindingName | undefined} nameNode
 * @param {string[]} out
 */
function collectBindingNames(nameNode, out) {
  if (!nameNode) return;
  if (ts.isIdentifier(nameNode)) {
    out.push(nameNode.text);
    return;
  }
  if (ts.isObjectBindingPattern(nameNode) || ts.isArrayBindingPattern(nameNode)) {
    for (const el of nameNode.elements) {
      if (ts.isBindingElement(el)) collectBindingNames(el.name, out);
    }
  }
}

/**
 * Pre-registers all `var` declarations within a function/script body without descending into nested functions.
 * @param {ts.Node} node
 * @param {Scope} fnScope
 */
function registerHoistedVars(node, fnScope) {
  if (ts.isFunctionLike(node) || ts.isClassExpression(node) || ts.isClassDeclaration(node) || ts.isModuleBlock(node)) {
    return;
  }
  if (ts.isVariableDeclarationList(node)) {
    const isBlockScoped = (node.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const | ts.NodeFlags.Using | ts.NodeFlags.AwaitUsing)) !== 0;
    if (!isBlockScoped) {
      /** @type {string[]} */
      const names = [];
      for (const decl of node.declarations) collectBindingNames(decl.name, names);
      for (const name of names) fnScope.bindings.set(name, 'other');
    }
    return;
  }
  ts.forEachChild(node, child => registerHoistedVars(child, fnScope));
}

/**
 * Pre-registers block-scoped declarations directly owned by a statement list (plus `var` when at function root).
 * @param {readonly ts.Statement[]} statements
 * @param {Scope} lexicalScope
 */
function registerStatementListDeclarations(statements, lexicalScope) {
  const fnRoot = nearestFunctionRoot(lexicalScope);
  for (const stmt of statements) {
    if (ts.isVariableStatement(stmt)) {
      const declList = stmt.declarationList;
      const isBlockScoped = (declList.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const | ts.NodeFlags.Using | ts.NodeFlags.AwaitUsing)) !== 0;
      const target = isBlockScoped ? lexicalScope : fnRoot;
      /** @type {string[]} */
      const names = [];
      for (const decl of declList.declarations) collectBindingNames(decl.name, names);
      for (const name of names) target.bindings.set(name, 'other');
    } else if (ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt) || ts.isEnumDeclaration(stmt)) {
      if (stmt.name) lexicalScope.bindings.set(stmt.name.text, 'other');
    } else if (ts.isImportDeclaration(stmt) && stmt.importClause && !stmt.importClause.isTypeOnly) {
      if (stmt.importClause.name) lexicalScope.bindings.set(stmt.importClause.name.text, 'other');
      const nb = stmt.importClause.namedBindings;
      if (nb) {
        if (ts.isNamespaceImport(nb)) {
          lexicalScope.bindings.set(nb.name.text, 'other');
        } else if (ts.isNamedImports(nb)) {
          for (const el of nb.elements) {
            if (!el.isTypeOnly) lexicalScope.bindings.set(el.name.text, 'other');
          }
        }
      }
    }
    if (lexicalScope.isFunctionRoot && !ts.isVariableStatement(stmt)) {
      registerHoistedVars(stmt, fnRoot);
    }
  }
}

/**
 * Evaluates whether an expression evaluates to a known module/createRequire/require/resolve binding.
 * @param {ts.Expression | undefined} expr
 * @param {Scope} scope
 * @returns {BindingKind}
 */
function evaluateExprKind(expr, scope) {
  if (!expr) return 'other';
  const node = unwrapExpression(expr);

  if (ts.isIdentifier(node)) {
    return lookupBinding(scope, node.text) ?? 'other';
  }
  if (ts.isAwaitExpression(node)) {
    return evaluateExprKind(node.expression, scope);
  }
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
    const objKind = evaluateExprKind(node.expression, scope);
    const propName = ts.isPropertyAccessExpression(node)
      ? node.name.text
      : (isStaticStringLiteral(node.argumentExpression) ? node.argumentExpression.text : null);
    if (objKind === 'moduleNamespace' && propName === 'createRequire') return 'createRequireFn';
    if (objKind === 'requireFn' && propName === 'resolve') return 'resolveFn';
    return 'other';
  }
  if (ts.isCallExpression(node)) {
    if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const arg = node.arguments[0];
      if (isStaticStringLiteral(arg) && MODULE_BUILTIN_SPECIFIERS.has(arg.text)) {
        return 'moduleNamespace';
      }
      return 'other';
    }
    const callee = unwrapExpression(node.expression);
    const calleeKind = evaluateExprKind(callee, scope);
    if (calleeKind === 'createRequireFn') {
      return 'requireFn';
    }
    if (calleeKind === 'requireFn') {
      const arg = node.arguments[0];
      if (isStaticStringLiteral(arg) && MODULE_BUILTIN_SPECIFIERS.has(arg.text)) {
        return 'moduleNamespace';
      }
    }
    return 'other';
  }
  return 'other';
}

/** @param {string} content */
function analyzeImportsSource(content) {
  const sourceFile = parseSourceFile(content);
  /** @type {Map<number, { quoteIdx: number, specifier: string, typeOnly: boolean, isReexport: boolean }>} */
  const entries = new Map();
  const trackBindings = REQUIRE_CONTEXT_HINT_RE.test(content);
  /** @type {WeakMap<ts.Node, Scope>} */
  const scopeByNode = new WeakMap();

  /**
   * @param {ts.StringLiteral | ts.NoSubstitutionTemplateLiteral} literalNode
   * @param {boolean} typeOnly
   * @param {boolean} isReexport
   */
  const record = (literalNode, typeOnly, isReexport) => {
    const specifier = literalNode.text;
    if (!specifier) return;
    const quoteIdx = literalNode.getStart(sourceFile);
    const prev = entries.get(quoteIdx);
    if (!prev) {
      entries.set(quoteIdx, { quoteIdx, specifier, typeOnly, isReexport });
      return;
    }
    if (!typeOnly && prev.typeOnly) prev.typeOnly = false;
    if (isReexport && !prev.isReexport) prev.isReexport = true;
  };

  let bindingChanged = false;
  /** @type {(scope: Scope, name: string, kind: BindingKind) => void} */
  const promoteBinding = (scope, name, kind) => {
    if (kind === 'other') return;
    if (scope.bindings.get(name) !== kind) {
      scope.bindings.set(name, kind);
      bindingChanged = true;
    }
  };

  /**
   * Assigns a resolved RHS binding kind onto a BindingName (`Identifier` or `ObjectBindingPattern`).
   * @param {ts.BindingName} nameNode
   * @param {BindingKind} rhsKind
   * @param {Scope} targetScope
   */
  const assignBindingPattern = (nameNode, rhsKind, targetScope) => {
    if (rhsKind === 'other') return;
    if (ts.isIdentifier(nameNode)) {
      promoteBinding(targetScope, nameNode.text, rhsKind);
      return;
    }
    if (ts.isObjectBindingPattern(nameNode)) {
      for (const el of nameNode.elements) {
        if (!ts.isBindingElement(el) || el.dotDotDotToken) continue;
        let keyName = null;
        if (el.propertyName) {
          if (ts.isIdentifier(el.propertyName) || ts.isStringLiteral(el.propertyName) || ts.isNumericLiteral(el.propertyName)) {
            keyName = el.propertyName.text;
          }
        } else if (ts.isIdentifier(el.name)) {
          keyName = el.name.text;
        }
        if (!keyName || !ts.isIdentifier(el.name)) continue;
        if (rhsKind === 'moduleNamespace' && keyName === 'createRequire') {
          promoteBinding(targetScope, el.name.text, 'createRequireFn');
        } else if (rhsKind === 'requireFn' && keyName === 'resolve') {
          promoteBinding(targetScope, el.name.text, 'resolveFn');
        }
      }
    }
  };

  /**
   * Ensures a lexical Scope exists for a scope-creating AST node and pre-registers its local declarations.
   * @param {ts.Node} node
   * @param {Scope | null} parent
   * @returns {Scope}
   */
  const ensureScope = (node, parent) => {
    const existing = scopeByNode.get(node);
    if (existing) return existing;

    if (ts.isSourceFile(node)) {
      const scope = createScope(null, true);
      scope.bindings.set('require', 'requireFn');
      scope.bindings.set('createRequire', 'createRequireFn');
      registerStatementListDeclarations(node.statements, scope);
      scopeByNode.set(node, scope);
      return scope;
    }
    if (ts.isFunctionLike(node)) {
      const scope = createScope(parent, true);
      if ((ts.isFunctionExpression(node) || ts.isClassExpression(node)) && node.name) {
        scope.bindings.set(node.name.text, 'other');
      }
      /** @type {string[]} */
      const paramNames = [];
      for (const param of node.parameters) collectBindingNames(param.name, paramNames);
      for (const name of paramNames) scope.bindings.set(name, 'other');
      if (node.body && ts.isBlock(node.body)) {
        registerStatementListDeclarations(node.body.statements, scope);
      }
      scopeByNode.set(node, scope);
      return scope;
    }
    if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
      const scope = createScope(parent, false);
      if (ts.isClassExpression(node) && node.name) scope.bindings.set(node.name.text, 'other');
      scopeByNode.set(node, scope);
      return scope;
    }
    if (ts.isClassStaticBlockDeclaration(node)) {
      const scope = createScope(parent, true);
      registerStatementListDeclarations(node.body.statements, scope);
      scopeByNode.set(node, scope);
      return scope;
    }
    if (ts.isModuleBlock(node)) {
      const scope = createScope(parent, true);
      registerStatementListDeclarations(node.statements, scope);
      scopeByNode.set(node, scope);
      return scope;
    }
    if (ts.isBlock(node)) {
      const scope = createScope(parent, false);
      registerStatementListDeclarations(node.statements, scope);
      scopeByNode.set(node, scope);
      return scope;
    }
    if (ts.isCaseBlock(node)) {
      const scope = createScope(parent, false);
      for (const clause of node.clauses) registerStatementListDeclarations(clause.statements, scope);
      scopeByNode.set(node, scope);
      return scope;
    }
    if (ts.isCatchClause(node)) {
      const scope = createScope(parent, false);
      if (node.variableDeclaration) {
        /** @type {string[]} */
        const names = [];
        collectBindingNames(node.variableDeclaration.name, names);
        for (const name of names) scope.bindings.set(name, 'other');
      }
      if (node.block) registerStatementListDeclarations(node.block.statements, scope);
      scopeByNode.set(node, scope);
      return scope;
    }
    if (ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node)) {
      const scope = createScope(parent, false);
      if (node.initializer && ts.isVariableDeclarationList(node.initializer)) {
        const isBlockScoped = (node.initializer.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const | ts.NodeFlags.Using | ts.NodeFlags.AwaitUsing)) !== 0;
        const target = isBlockScoped ? scope : nearestFunctionRoot(parent ?? scope);
        /** @type {string[]} */
        const names = [];
        for (const decl of node.initializer.declarations) collectBindingNames(decl.name, names);
        for (const name of names) target.bindings.set(name, 'other');
      }
      scopeByNode.set(node, scope);
      return scope;
    }
    return parent;
  };

  const rootScope = trackBindings ? ensureScope(sourceFile, null) : createScope(null, true);

  /**
   * Walks the AST with lexical scope tracking.
   * @param {ts.Node} node
   * @param {Scope} scope
   * @param {boolean} collectCalls
   */
  const visit = (node, scope, collectCalls) => {
    if (ts.isImportDeclaration(node)) {
      if (isStaticStringLiteral(node.moduleSpecifier)) {
        const typeOnly = Boolean(node.importClause?.isTypeOnly);
        if (collectCalls) record(node.moduleSpecifier, typeOnly, false);
        if (trackBindings && !typeOnly && MODULE_BUILTIN_SPECIFIERS.has(node.moduleSpecifier.text) && node.importClause) {
          if (node.importClause.name) promoteBinding(scope, node.importClause.name.text, 'moduleNamespace');
          const nb = node.importClause.namedBindings;
          if (nb) {
            if (ts.isNamespaceImport(nb)) {
              promoteBinding(scope, nb.name.text, 'moduleNamespace');
            } else if (ts.isNamedImports(nb)) {
              for (const el of nb.elements) {
                if (el.isTypeOnly) continue;
                const exportedName = (el.propertyName ?? el.name).text;
                if (exportedName === 'createRequire') promoteBinding(scope, el.name.text, 'createRequireFn');
              }
            }
          }
        }
      }
      return;
    }

    if (ts.isExportDeclaration(node)) {
      if (collectCalls && node.moduleSpecifier && isStaticStringLiteral(node.moduleSpecifier)) {
        record(node.moduleSpecifier, Boolean(node.isTypeOnly), true);
      }
      return;
    }

    if (ts.isImportTypeNode(node)) {
      if (collectCalls && ts.isLiteralTypeNode(node.argument) && isStaticStringLiteral(node.argument.literal)) {
        record(node.argument.literal, true, false);
      }
      ts.forEachChild(node, child => visit(child, scope, collectCalls));
      return;
    }

    if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        if (collectCalls) {
          const arg = node.arguments[0];
          if (isStaticStringLiteral(arg)) record(arg, false, false);
        }
      } else if (trackBindings && collectCalls) {
        const callee = unwrapExpression(node.expression);
        const calleeKind = evaluateExprKind(callee, scope);
        if (calleeKind === 'requireFn' || calleeKind === 'resolveFn') {
          const arg = node.arguments[0];
          if (isStaticStringLiteral(arg)) record(arg, false, false);
        }
      }
      ts.forEachChild(node, child => visit(child, scope, collectCalls));
      return;
    }

    if (!trackBindings) {
      ts.forEachChild(node, child => visit(child, scope, collectCalls));
      return;
    }

    if (ts.isFunctionLike(node)) {
      const fnScope = ensureScope(node, scope);
      for (const param of node.parameters) {
        if (param.type) visit(param.type, fnScope, collectCalls);
        if (param.initializer) {
          visit(param.initializer, fnScope, collectCalls);
          assignBindingPattern(param.name, evaluateExprKind(param.initializer, fnScope), fnScope);
        }
      }
      if (node.type) visit(node.type, fnScope, collectCalls);
      if (node.body) {
        if (ts.isBlock(node.body)) {
          // A function's own Block shares `fnScope` with its parameters.
          ts.forEachChild(node.body, child => visit(child, fnScope, collectCalls));
        } else {
          visit(node.body, fnScope, collectCalls);
        }
      }
      return;
    }

    if (ts.isCatchClause(node)) {
      const catchScope = ensureScope(node, scope);
      if (node.block) ts.forEachChild(node.block, child => visit(child, catchScope, collectCalls));
      return;
    }

    if (ts.isClassStaticBlockDeclaration(node)) {
      const staticScope = ensureScope(node, scope);
      ts.forEachChild(node.body, child => visit(child, staticScope, collectCalls));
      return;
    }

    if (
      ts.isBlock(node)
      || ts.isCaseBlock(node)
      || ts.isForStatement(node)
      || ts.isForInStatement(node)
      || ts.isForOfStatement(node)
      || ts.isClassDeclaration(node)
      || ts.isClassExpression(node)
      || ts.isModuleBlock(node)
    ) {
      const childScope = ensureScope(node, scope);
      ts.forEachChild(node, child => visit(child, childScope, collectCalls));
      return;
    }

    if (ts.isVariableDeclarationList(node)) {
      const isBlockScoped = (node.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const | ts.NodeFlags.Using | ts.NodeFlags.AwaitUsing)) !== 0;
      const targetScope = isBlockScoped ? scope : nearestFunctionRoot(scope);
      for (const decl of node.declarations) {
        if (decl.type) visit(decl.type, scope, collectCalls);
        if (decl.initializer) {
          visit(decl.initializer, scope, collectCalls);
          assignBindingPattern(decl.name, evaluateExprKind(decl.initializer, scope), targetScope);
        }
      }
      return;
    }

    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      visit(node.right, scope, collectCalls);
      const lhs = unwrapExpression(node.left);
      const rhsKind = evaluateExprKind(node.right, scope);
      if (rhsKind !== 'other') {
        if (ts.isIdentifier(lhs)) {
          const ownerScope = findBindingOwnerScope(scope, lhs.text) ?? nearestFunctionRoot(scope);
          promoteBinding(ownerScope, lhs.text, rhsKind);
        } else if (ts.isObjectLiteralExpression(lhs)) {
          for (const prop of lhs.properties) {
            if (ts.isShorthandPropertyAssignment(prop)) {
              const ownerScope = findBindingOwnerScope(scope, prop.name.text) ?? nearestFunctionRoot(scope);
              if (rhsKind === 'moduleNamespace' && prop.name.text === 'createRequire') {
                promoteBinding(ownerScope, prop.name.text, 'createRequireFn');
              } else if (rhsKind === 'requireFn' && prop.name.text === 'resolve') {
                promoteBinding(ownerScope, prop.name.text, 'resolveFn');
              }
            } else if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.initializer)) {
              const keyName = (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) || ts.isNumericLiteral(prop.name))
                ? prop.name.text
                : null;
              if (!keyName) continue;
              const ownerScope = findBindingOwnerScope(scope, prop.initializer.text) ?? nearestFunctionRoot(scope);
              if (rhsKind === 'moduleNamespace' && keyName === 'createRequire') {
                promoteBinding(ownerScope, prop.initializer.text, 'createRequireFn');
              } else if (rhsKind === 'requireFn' && keyName === 'resolve') {
                promoteBinding(ownerScope, prop.initializer.text, 'resolveFn');
              }
            }
          }
        }
      }
      visit(node.left, scope, collectCalls);
      return;
    }

    ts.forEachChild(node, child => visit(child, scope, collectCalls));
  };

  if (!trackBindings) {
    ts.forEachChild(sourceFile, child => visit(child, rootScope, true));
  } else {
    for (let round = 0; round < 8; round += 1) {
      if (round > 0) bindingChanged = false;
      ts.forEachChild(sourceFile, child => visit(child, rootScope, false));
      if (!bindingChanged) break;
    }
    ts.forEachChild(sourceFile, child => visit(child, rootScope, true));
  }

  const ordered = [...entries.values()].sort((a, b) => a.quoteIdx - b.quoteIdx);
  return { entries: ordered };
}

/**
 * 抹掉注释与模板字符串内容（替换为空格、保留换行），
 * 使后续正则不会匹配到注释里或代码生成模板（如 packages/host/mcp
 * handlers.ts 生成插件源码的模板字符串）里的 "import ... from" 文本。
 * 非模块说明符的普通字符串同样被抹掉；模块说明符字符串保留原样。
 * @param {string} content
 * @returns {string}
 */
export function maskCommentsAndTemplates(content) {
  const { code } = scanCodeAndStrings(content);
  const { entries } = analyzeImportsSource(content);
  const out = code.split('');
  for (const entry of entries) {
    const start = entry.quoteIdx + 1;
    const end = start + entry.specifier.length;
    for (let i = start; i < end; i += 1) {
      out[i] = content[i];
    }
  }
  return out.join('');
}

/**
 * 解析导入语句（忽略注释、模板字符串与普通字符串字面量中的伪导入）。
 * 覆盖：单行/多行静态 import、bare import（import 'x'）、
 * export ... from '...' 再导出（含 export * as ns）、动态 import('...')、
 * require('...')、require.resolve('...')、inline createRequire(...)('...') / .resolve('...')，
 * 以及 createRequire(...) 绑定标识符（如 const req = createRequire(...); req('...') / req.resolve('...')）。
 * 默认跳过纯类型导入（import type / export type）；includeTypeOnly 时一并返回。
 * @param {string} content - 文件内容
 * @param {{ includeTypeOnly?: boolean }} [options]
 * @returns {string[]} - 导入的包名列表
 */
export function parseImports(content, { includeTypeOnly = false } = {}) {
  const { entries } = analyzeImportsSource(content);
  return entries
    .filter(entry => includeTypeOnly || !entry.typeOnly)
    .map(entry => entry.specifier);
}

/**
 * 仅返回 `export ... from '...'` 再导出的说明符（含 export type / export * / export type *）。
 * @param {string} content
 * @returns {string[]}
 */
export function parseReexports(content) {
  const { entries } = analyzeImportsSource(content);
  return entries
    .filter(entry => entry.isReexport)
    .map(entry => entry.specifier);
}

/**
 * Barrel 只能 `export ... from` 指向受限目录：返回其余形式（import / import() / require 等）
 * 引用到 `isRestricted(specifier)` 的说明符（按多重集合扣除再导出）。
 * @param {string} content
 * @param {(specifier: string) => boolean} isRestricted
 * @returns {string[]}
 */
export function findBarrelViolations(content, isRestricted) {
  const remaining = new Map();
  for (const spec of parseReexports(content)) remaining.set(spec, (remaining.get(spec) ?? 0) + 1);
  const violations = [];
  for (const spec of parseImports(content, { includeTypeOnly: true })) {
    if (!isRestricted(spec)) continue;
    const left = remaining.get(spec) ?? 0;
    if (left > 0) remaining.set(spec, left - 1);
    else violations.push(spec);
  }
  return violations;
}
