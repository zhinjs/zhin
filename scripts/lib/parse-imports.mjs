const REGEX_KEYWORDS = new Set([
  'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete',
  'void', 'throw', 'case', 'do', 'else', 'yield', 'await', 'default',
]);
const IDENT_CHAR = /[\w$]/u;
const MODULE_BUILTIN_SPECIFIERS = new Set(['node:module', 'module']);

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function skipWhitespace(code, index) {
  let i = index;
  while (i < code.length && /\s/u.test(code[i])) i += 1;
  return i;
}

function findMatchingParen(code, openIndex) {
  if (code[openIndex] !== '(') return -1;
  let depth = 0;
  for (let i = openIndex; i < code.length; i += 1) {
    if (code[i] === '(') depth += 1;
    else if (code[i] === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findMatchingBack(code, closeIndex, openCh, closeCh) {
  if (code[closeIndex] !== closeCh) return -1;
  let depth = 0;
  for (let i = closeIndex; i >= 0; i -= 1) {
    if (code[i] === closeCh) depth += 1;
    else if (code[i] === openCh) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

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

function readFirstStringArg(code, strings, openParenIndex) {
  const quoteIndex = skipWhitespace(code, openParenIndex + 1);
  const quote = code[quoteIndex];
  if (quote !== "'" && quote !== '"') return null;
  const endQuote = code.indexOf(quote, quoteIndex + 1);
  if (endQuote < 0) return null;
  const after = skipWhitespace(code, endQuote + 1);
  if (code[after] !== ')' && code[after] !== ',') return null;
  const specifier = strings.get(quoteIndex);
  if (!specifier) return null;
  return { quoteIdx: quoteIndex, specifier };
}

function parseDestructuredObject(inner) {
  /** @type {Array<{ key: string, local: string }>} */
  const entries = [];
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  let start = 0;
  const parts = [];
  for (let i = 0; i <= inner.length; i += 1) {
    const ch = inner[i];
    if (i === inner.length || (ch === ',' && paren === 0 && bracket === 0 && brace === 0)) {
      parts.push(inner.slice(start, i));
      start = i + 1;
      continue;
    }
    if (ch === '(') paren += 1;
    else if (ch === ')' && paren > 0) paren -= 1;
    else if (ch === '[') bracket += 1;
    else if (ch === ']' && bracket > 0) bracket -= 1;
    else if (ch === '{') brace += 1;
    else if (ch === '}' && brace > 0) brace -= 1;
  }
  for (const rawPart of parts) {
    // Strip optional default value `= ...` at depth 0
    let p = 0, b = 0, c = 0;
    let eqPos = -1;
    for (let i = 0; i < rawPart.length; i += 1) {
      const ch = rawPart[i];
      if (ch === '(') p += 1;
      else if (ch === ')' && p > 0) p -= 1;
      else if (ch === '[') b += 1;
      else if (ch === ']' && b > 0) b -= 1;
      else if (ch === '{') c += 1;
      else if (ch === '}' && c > 0) c -= 1;
      else if (ch === '=' && p === 0 && b === 0 && c === 0 && rawPart[i + 1] !== '>') {
        eqPos = i;
        break;
      }
    }
    const binding = (eqPos >= 0 ? rawPart.slice(0, eqPos) : rawPart).trim();
    const aliased = /^([\w$]+)\s*:\s*([\w$]+)$/u.exec(binding);
    if (aliased) {
      entries.push({ key: aliased[1], local: aliased[2] });
      continue;
    }
    const plain = /^([\w$]+)$/u.exec(binding);
    if (plain) entries.push({ key: plain[1], local: plain[1] });
  }
  return entries;
}

function findAssignmentEquals(code) {
  /** @type {number[]} */
  const indices = [];
  for (let i = 0; i < code.length; i += 1) {
    if (code[i] !== '=') continue;
    const prev = code[i - 1];
    const next = code[i + 1];
    if (next === '=' || next === '>') continue;
    if (prev === '=' || prev === '!' || prev === '<' || prev === '>'
      || prev === '+' || prev === '-' || prev === '*' || prev === '/'
      || prev === '%' || prev === '&' || prev === '|' || prev === '^' || prev === '?') {
      continue;
    }
    indices.push(i);
  }
  return indices;
}

function extractBindingTarget(code, eqIndex) {
  let p = eqIndex - 1;
  while (p >= 0 && /\s/u.test(code[p])) p -= 1;
  if (p < 0) return null;

  if (code[p] === '}') {
    const open = findMatchingBack(code, p, '{', '}');
    if (open < 0) return null;
    return { kind: 'object', entries: parseDestructuredObject(code.slice(open + 1, p)) };
  }

  let paren = 0;
  let bracket = 0;
  let brace = 0;
  let angle = 0;
  let firstColon = -1;
  let boundary = 0;
  for (let k = p; k >= 0; k -= 1) {
    const ch = code[k];
    if (ch === ')') paren += 1;
    else if (ch === '(') { if (paren === 0) { boundary = k + 1; break; } paren -= 1; }
    else if (ch === ']') bracket += 1;
    else if (ch === '[') { if (bracket === 0) { boundary = k + 1; break; } bracket -= 1; }
    else if (ch === '}') brace += 1;
    else if (ch === '{') { if (brace === 0) { boundary = k + 1; break; } brace -= 1; }
    else if (ch === '>') { if (code[k - 1] !== '=') angle += 1; }
    else if (ch === '<') { if (angle > 0) angle -= 1; }
    else if (paren === 0 && bracket === 0 && brace === 0 && angle === 0) {
      if (ch === ';' || ch === ',' || ch === '=') { boundary = k + 1; break; }
      if (ch === ':' && code[k - 1] !== ':' && code[k + 1] !== ':') firstColon = k;
    }
  }

  const identEnd = firstColon >= 0 ? firstColon - 1 : p;
  const slice = code.slice(boundary, identEnd + 1);
  const m = /([\w$]+)\s*$/u.exec(slice);
  if (!m) return null;
  const beforeIdent = slice.slice(0, m.index).trimEnd();
  if (beforeIdent.endsWith('.')) return null;
  if (firstColon >= 0 && beforeIdent && !/(?:^|[\s(,;{]|(?:const|let|var|export|private|public|protected|readonly|static))$/u.test(beforeIdent)) {
    return null;
  }
  return { kind: 'ident', name: m[1] };
}

function skipTsPostfix(code, index) {
  let p = index;
  for (;;) {
    p = skipWhitespace(code, p);
    if (code[p] === '!') { p += 1; continue; }
    const kw = /^(?:as|satisfies)\b/u.exec(code.slice(p));
    if (!kw) break;
    p += kw[0].length;
    let paren = 0;
    let bracket = 0;
    let brace = 0;
    let angle = 0;
    while (p < code.length) {
      const ch = code[p];
      if (ch === '(') paren += 1;
      else if (ch === ')') { if (paren === 0) break; paren -= 1; }
      else if (ch === '[') bracket += 1;
      else if (ch === ']') { if (bracket === 0) break; bracket -= 1; }
      else if (ch === '{') brace += 1;
      else if (ch === '}') { if (brace === 0) break; brace -= 1; }
      else if (ch === '<') angle += 1;
      else if (ch === '>') { if (code[p - 1] !== '=' && angle > 0) angle -= 1; }
      else if (paren === 0 && bracket === 0 && brace === 0 && angle === 0) {
        if (ch === ';' || ch === ',' || ch === '\n') break;
      }
      p += 1;
    }
  }
  return p;
}

function readOptionalResolveCall(code, strings, afterDotPos) {
  if (!/^resolve\b/u.test(code.slice(afterDotPos))) return null;
  let afterResolve = skipWhitespace(code, afterDotPos + 'resolve'.length);
  if (code[afterResolve] === '?' && code[afterResolve + 1] === '.') {
    afterResolve = skipWhitespace(code, afterResolve + 2);
  }
  if (code[afterResolve] !== '(') return null;
  return readFirstStringArg(code, strings, afterResolve);
}

function inspectAfterFactoryCall(code, strings, closeParenIndex, hasGroupingParen) {
  let pos = skipTsPostfix(code, closeParenIndex + 1);
  pos = skipWhitespace(code, pos);
  if (hasGroupingParen && code[pos] === ')') {
    pos = skipTsPostfix(code, pos + 1);
    pos = skipWhitespace(code, pos);
  }
  const isOptionalChain = code[pos] === '?' && code[pos + 1] === '.';
  if (isOptionalChain) {
    const afterOpt = skipWhitespace(code, pos + 2);
    if (code[afterOpt] === '(') {
      const arg = readFirstStringArg(code, strings, afterOpt);
      return { immediate: true, quoteIdx: arg?.quoteIdx ?? null };
    }
    const arg = readOptionalResolveCall(code, strings, afterOpt);
    return { immediate: true, quoteIdx: arg?.quoteIdx ?? null };
  }
  if (code[pos] === '(') {
    const arg = readFirstStringArg(code, strings, pos);
    return { immediate: true, quoteIdx: arg?.quoteIdx ?? null };
  }
  if (code[pos] === '.') {
    const arg = readOptionalResolveCall(code, strings, skipWhitespace(code, pos + 1));
    return { immediate: true, quoteIdx: arg?.quoteIdx ?? null };
  }
  return { immediate: false, quoteIdx: null };
}

function findGroupingOpenBefore(code, exprStart) {
  let scan = exprStart - 1;
  while (scan >= 0 && /\s/u.test(code[scan])) scan -= 1;
  if (code[scan] !== '(') return -1;
  let before = scan - 1;
  while (before >= 0 && /\s/u.test(code[before])) before -= 1;
  if (before >= 0 && /[\w$)\]]/u.test(code[before])) return -1;
  return scan;
}

function collectNodeModuleImportBindings(clause, createRequireFns, moduleNamespaces) {
  const braceMatch = /\{([\s\S]*?)\}/u.exec(clause);
  if (braceMatch) {
    for (const part of braceMatch[1].split(',')) {
      const trimmed = part.trim();
      if (!trimmed || /^type\s+/u.test(trimmed)) continue;
      const aliased = /^createRequire\s+as\s+([\w$]+)$/u.exec(trimmed);
      if (aliased) { createRequireFns.add(aliased[1]); continue; }
      if (trimmed === 'createRequire') createRequireFns.add('createRequire');
    }
  }
  const withoutBraces = clause.replace(/\{[\s\S]*?\}/gu, '');
  const nsMatch = /\*\s*as\s+([\w$]+)/u.exec(withoutBraces);
  if (nsMatch) moduleNamespaces.add(nsMatch[1]);
  const defMatch = /^([\w$]+)(?:\s*,|$)/u.exec(withoutBraces.trim());
  if (defMatch && defMatch[1] !== 'type') moduleNamespaces.add(defMatch[1]);
}

function findFactoryCalls(code, strings, createRequireFns, moduleNamespaces) {
  /** @type {Array<{ exprStart: number, outerOpen: number, openParenIdx: number, closeParenIdx: number, immediate: boolean, quoteIdx: number | null }>} */
  const calls = [];
  const seenOpenParen = new Set();

  const addCall = (exprStart, openParenIdx) => {
    if (seenOpenParen.has(openParenIdx)) return;
    const closeParenIdx = findMatchingParen(code, openParenIdx);
    if (closeParenIdx < 0) return;
    seenOpenParen.add(openParenIdx);
    const outerOpen = findGroupingOpenBefore(code, exprStart);
    const after = inspectAfterFactoryCall(code, strings, closeParenIdx, outerOpen >= 0);
    calls.push({ exprStart, outerOpen, openParenIdx, closeParenIdx, ...after });
  };

  const fnAlternation = [...createRequireFns].map(escapeRegExp).join('|');
  if (fnAlternation) {
    const fnRe = new RegExp(`(?<![\\w$.])(?:${fnAlternation})\\s*\\(`, 'gu');
    for (const m of code.matchAll(fnRe)) {
      addCall(m.index, m.index + m[0].length - 1);
    }
  }

  if (moduleNamespaces.size > 0) {
    const nsAlternation = [...moduleNamespaces].map(escapeRegExp).join('|');
    const nsRe = new RegExp(`(?<![\\w$.])(?:${nsAlternation})\\s*(?:\\?\\.|\\.)\\s*createRequire\\s*\\(`, 'gu');
    for (const m of code.matchAll(nsRe)) {
      addCall(m.index, m.index + m[0].length - 1);
    }
  }

  const inlineModuleRe = /(?<![\w$.])(?:(?:await\s+)?import|require)\s*\(\s*(['"][^'"]*['"])\s*\)\s*(\))?\s*(?:\?\.|\.)\s*createRequire\s*\(/gu;
  for (const m of code.matchAll(inlineModuleRe)) {
    const quoteIdx = m.index + m[0].indexOf(m[1]);
    const spec = strings.get(quoteIdx);
    if (!spec || !MODULE_BUILTIN_SPECIFIERS.has(spec)) continue;
    const hasOuterWrapperParen = Boolean(m[2]);
    let exprStart = m.index;
    if (hasOuterWrapperParen) {
      const wrapOpen = findGroupingOpenBefore(code, m.index);
      if (wrapOpen >= 0) exprStart = wrapOpen;
    }
    addCall(exprStart, m.index + m[0].length - 1);
  }

  return calls;
}

function analyzeImportsSource(content) {
  const { code, strings } = scanCodeAndStrings(content);
  /** @type {Map<number, { quoteIdx: number, specifier: string, typeOnly: boolean, isReexport: boolean }>} */
  const entries = new Map();
  const createRequireFns = new Set(['createRequire']);
  const moduleNamespaces = new Set();
  const requireFns = new Set(['require']);
  const resolveFns = new Set();

  const record = (quoteIdx, typeOnly, isReexport) => {
    const specifier = strings.get(quoteIdx);
    if (!specifier) return;
    const prev = entries.get(quoteIdx);
    if (!prev) {
      entries.set(quoteIdx, { quoteIdx, specifier, typeOnly, isReexport });
      return;
    }
    if (!typeOnly && prev.typeOnly) prev.typeOnly = false;
    if (isReexport && !prev.isReexport) prev.isReexport = true;
  };

  // 1. Static import ... from '...'
  const staticImportRe = /(?<![\w$.])import\s+(?!['"(])([^;()]*?)\bfrom\s*(['"][^'"]*['"])/gu;
  for (const m of code.matchAll(staticImportRe)) {
    const clause = m[1];
    const trimmed = clause.trim();
    const typeOnly = /^type(?:\s+[\w$*{]|[{*])/u.test(trimmed);
    const quoteIdx = m.index + m[0].lastIndexOf(m[2]);
    record(quoteIdx, typeOnly, false);
    const spec = strings.get(quoteIdx);
    if (!typeOnly && spec && MODULE_BUILTIN_SPECIFIERS.has(spec)) {
      collectNodeModuleImportBindings(trimmed, createRequireFns, moduleNamespaces);
    }
  }

  // 2. Bare import '...'
  const bareImportRe = /(?<![\w$.])import\s*(['"][^'"]*['"])/gu;
  for (const m of code.matchAll(bareImportRe)) {
    const quoteIdx = m.index + m[0].lastIndexOf(m[1]);
    record(quoteIdx, false, false);
  }

  // 3. export ... from '...'
  const reexportRe = /(?<![\w$.])export\s+(type(?:\s+|(?=[{*])))?(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s*\bfrom\s*(['"][^'"]*['"])/gu;
  for (const m of code.matchAll(reexportRe)) {
    const typeOnly = Boolean(m[1]);
    const quoteIdx = m.index + m[0].lastIndexOf(m[2]);
    record(quoteIdx, typeOnly, true);
  }

  // 4. Dynamic import('...')
  const dynamicImportRe = /(?<![\w$.])import\s*\(\s*(['"][^'"]*['"])\s*(?:,|\))/gu;
  for (const m of code.matchAll(dynamicImportRe)) {
    const quoteIdx = m.index + m[0].indexOf(m[1]);
    record(quoteIdx, false, false);
  }

  // 5. Propagate createRequire / module / require / resolve bindings across assignments
  const eqIndices = findAssignmentEquals(code);
  const dynamicModuleRe = /^(?:await\s+)?(?:import|require)\s*\(\s*(['"][^'"]*['"])\s*\)/u;

  for (let round = 0; round < 12; round += 1) {
    const sizeBefore = createRequireFns.size + moduleNamespaces.size + requireFns.size + resolveFns.size;
    const factoryCalls = findFactoryCalls(code, strings, createRequireFns, moduleNamespaces);
    const factoryByStart = new Map();
    for (const call of factoryCalls) {
      factoryByStart.set(call.exprStart, call);
      if (call.outerOpen >= 0) factoryByStart.set(call.outerOpen, call);
    }

    const bindRequireTarget = (target) => {
      if (target.kind === 'ident') {
        requireFns.add(target.name);
        return;
      }
      for (const entry of target.entries) {
        if (entry.key === 'resolve') resolveFns.add(entry.local);
      }
    };

    for (const eqIdx of eqIndices) {
      const target = extractBindingTarget(code, eqIdx);
      if (!target) continue;
      const rhsStart = skipWhitespace(code, eqIdx + 1);
      // Unwrap simple leading grouping parens for identifier/member aliases
      let unwrappedStart = rhsStart;
      while (code[unwrappedStart] === '(') unwrappedStart = skipWhitespace(code, unwrappedStart + 1);

      // a) RHS is a createRequire(...) factory call (and not immediately invoked)
      const directFactory = factoryByStart.get(rhsStart) ?? factoryByStart.get(unwrappedStart);
      if (directFactory) {
        if (!directFactory.immediate) bindRequireTarget(target);
        continue;
      }

      // b) RHS is `await import('node:module')` or `require('node:module')` (not followed by `.createRequire`)
      const dynMatch = dynamicModuleRe.exec(code.slice(unwrappedStart));
      if (dynMatch) {
        const afterDyn = skipWhitespace(code, unwrappedStart + dynMatch[0].length);
        if (code[afterDyn] !== '.' && !(code[afterDyn] === '?' && code[afterDyn + 1] === '.')) {
          const quoteIdx = unwrappedStart + dynMatch[0].indexOf(dynMatch[1]);
          const spec = strings.get(quoteIdx);
          if (spec && MODULE_BUILTIN_SPECIFIERS.has(spec)) {
            if (target.kind === 'ident') moduleNamespaces.add(target.name);
            else {
              for (const entry of target.entries) {
                if (entry.key === 'createRequire') createRequireFns.add(entry.local);
              }
            }
          }
        }
        continue;
      }

      // c) RHS is an identifier alias (`const r2 = req` / `const { resolve } = req`)
      const identRhs = /^([\w$]+)\s*(?:$|[;,\n)\]]|(?:as|satisfies)\b)/u.exec(code.slice(unwrappedStart));
      if (identRhs) {
        const rhsName = identRhs[1];
        if (createRequireFns.has(rhsName) && target.kind === 'ident') createRequireFns.add(target.name);
        if (requireFns.has(rhsName)) bindRequireTarget(target);
        if (resolveFns.has(rhsName) && target.kind === 'ident') resolveFns.add(target.name);
        continue;
      }

      // d) RHS is `<ns>.createRequire` or `<req>.resolve` (property reference, not invoked)
      const memberRhs = /^([\w$]+)\s*(?:\?\.|\.)\s*([\w$]+)\s*(?:$|[;,\n)\]]|(?:as|satisfies)\b)/u.exec(code.slice(unwrappedStart));
      if (memberRhs && target.kind === 'ident') {
        const [, objName, propName] = memberRhs;
        if (propName === 'createRequire' && moduleNamespaces.has(objName)) createRequireFns.add(target.name);
        if (propName === 'resolve' && requireFns.has(objName)) resolveFns.add(target.name);
      }
    }

    const sizeAfter = createRequireFns.size + moduleNamespaces.size + requireFns.size + resolveFns.size;
    if (sizeAfter === sizeBefore) break;
  }

  // 6. Collect inline createRequire(...)('...') and createRequire(...).resolve('...')
  for (const call of findFactoryCalls(code, strings, createRequireFns, moduleNamespaces)) {
    if (call.quoteIdx !== null) record(call.quoteIdx, false, false);
  }

  // 7. Collect require('...'), require.resolve('...'), and bound req('...') / req.resolve('...')
  const reqAlternation = [...requireFns].map(escapeRegExp).join('|');
  const reqCallRe = new RegExp(
    `(?<![\\w$.])(?:${reqAlternation})(?:\\s*(?:\\?\\.|\\.)\\s*resolve)?(?:\\s*\\?\\.)?\\s*\\(`,
    'gu',
  );
  for (const m of code.matchAll(reqCallRe)) {
    const arg = readFirstStringArg(code, strings, m.index + m[0].length - 1);
    if (arg) record(arg.quoteIdx, false, false);
  }

  // 8. Collect bound resolve('...') from `const { resolve } = createRequire(...)` / `const res = req.resolve`
  if (resolveFns.size > 0) {
    const resAlternation = [...resolveFns].map(escapeRegExp).join('|');
    const resCallRe = new RegExp(`(?<![\\w$.])(?:${resAlternation})(?:\\s*\\?\\.)?\\s*\\(`, 'gu');
    for (const m of code.matchAll(resCallRe)) {
      const arg = readFirstStringArg(code, strings, m.index + m[0].length - 1);
      if (arg) record(arg.quoteIdx, false, false);
    }
  }

  const ordered = [...entries.values()].sort((a, b) => a.quoteIdx - b.quoteIdx);
  return { code, entries: ordered };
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
  const { code, entries } = analyzeImportsSource(content);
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
