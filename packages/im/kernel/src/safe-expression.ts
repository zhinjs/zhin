/**
 * Zero-dependency, bounded, whitelist-only expression evaluator for Zhin templates.
 *
 * Security invariants:
 * - No `eval`, `new Function`, `vm`, or dynamic code execution.
 * - Never walks prototype chains, never invokes getters, never accesses `__proto__`,
 *   `constructor`, or `prototype`, and never invokes functions stored on `context`.
 * - Only explicitly whitelisted pure globals (`Math.*`, `Date.now`, `Number.*`, `JSON.stringify`)
 *   and read-only primitive/array methods may be called.
 * - Bounded by expression length, nesting depth, and evaluation step budget.
 */

export const EXPR_UNRESOLVED = Symbol('expr_unresolved');

const MAX_EXPR_LENGTH = 512;
const MAX_DEPTH = 24;
const MAX_STEPS = 200;
const MAX_RESULT_STRING_LENGTH = 16_384;

const BLOCKED_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
]);

const MATH_METHODS: Readonly<Record<string, (...args: number[]) => number>> = Object.freeze({
  random: () => Math.random(),
  floor: (n) => Math.floor(n),
  ceil: (n) => Math.ceil(n),
  round: (n) => Math.round(n),
  trunc: (n) => Math.trunc(n),
  abs: (n) => Math.abs(n),
  min: (...args) => Math.min(...args),
  max: (...args) => Math.max(...args),
  pow: (a, b) => Math.pow(a, b),
  sqrt: (n) => Math.sqrt(n),
  sign: (n) => Math.sign(n),
});

const MATH_CONSTANTS: Readonly<Record<string, number>> = Object.freeze({
  PI: Math.PI,
  E: Math.E,
});

const DATE_METHODS: Readonly<Record<string, () => number>> = Object.freeze({
  now: () => Date.now(),
});

const NUMBER_METHODS: Readonly<Record<string, (...args: unknown[]) => unknown>> = Object.freeze({
  isFinite: (v) => Number.isFinite(v),
  isNaN: (v) => Number.isNaN(v),
  isInteger: (v) => Number.isInteger(v),
  parseInt: (v, radix) => Number.parseInt(String(v), radix === undefined ? 10 : Number(radix)),
  parseFloat: (v) => Number.parseFloat(String(v)),
});

const STRING_METHODS: Readonly<Record<string, (target: string, args: unknown[]) => unknown>> = Object.freeze({
  toUpperCase: (s) => s.toUpperCase(),
  toLowerCase: (s) => s.toLowerCase(),
  trim: (s) => s.trim(),
  trimStart: (s) => s.trimStart(),
  trimEnd: (s) => s.trimEnd(),
  slice: (s, args) => s.slice(args[0] === undefined ? undefined : Number(args[0]), args[1] === undefined ? undefined : Number(args[1])),
  substring: (s, args) => s.substring(Number(args[0] ?? 0), args[1] === undefined ? undefined : Number(args[1])),
  includes: (s, args) => s.includes(String(args[0] ?? '')),
  startsWith: (s, args) => s.startsWith(String(args[0] ?? '')),
  endsWith: (s, args) => s.endsWith(String(args[0] ?? '')),
  padStart: (s, args) => s.padStart(Math.min(Math.max(0, Number(args[0] ?? 0)), 256), args[1] === undefined ? ' ' : String(args[1])),
  padEnd: (s, args) => s.padEnd(Math.min(Math.max(0, Number(args[0] ?? 0)), 256), args[1] === undefined ? ' ' : String(args[1])),
  replace: (s, args) => s.replace(String(args[0] ?? ''), String(args[1] ?? '')),
  split: (s, args) => s.split(String(args[0] ?? ''), Math.min(Math.max(0, Number(args[1] ?? 64)), 64)),
});

const ARRAY_METHODS: Readonly<Record<string, (target: readonly unknown[], args: unknown[]) => unknown>> = Object.freeze({
  join: (arr, args) => arr.map((item) => (item === null || item === undefined ? '' : String(item))).join(args[0] === undefined ? ',' : String(args[0])),
  includes: (arr, args) => arr.includes(args[0]),
  indexOf: (arr, args) => arr.indexOf(args[0]),
  slice: (arr, args) => arr.slice(args[0] === undefined ? undefined : Number(args[0]), args[1] === undefined ? undefined : Number(args[1])),
});

const NUMBER_INSTANCE_METHODS: Readonly<Record<string, (target: number, args: unknown[]) => unknown>> = Object.freeze({
  toFixed: (n, args) => {
    const digits = args[0] === undefined ? 0 : Math.min(Math.max(0, Math.trunc(Number(args[0]))), 20);
    return Number.isFinite(n) ? n.toFixed(digits) : String(n);
  },
});

const NAMESPACE_TAG = Symbol('namespace');
interface WhitelistedNamespace {
  readonly [NAMESPACE_TAG]: 'Math' | 'Date' | 'Number' | 'JSON';
}

const NAMESPACES: Readonly<Record<string, WhitelistedNamespace>> = Object.freeze({
  Math: Object.freeze({ [NAMESPACE_TAG]: 'Math' as const }),
  Date: Object.freeze({ [NAMESPACE_TAG]: 'Date' as const }),
  Number: Object.freeze({ [NAMESPACE_TAG]: 'Number' as const }),
  JSON: Object.freeze({ [NAMESPACE_TAG]: 'JSON' as const }),
});

type TokenKind = 'number' | 'string' | 'ident' | 'op' | 'punct' | 'eof';
interface Token {
  readonly kind: TokenKind;
  readonly value: string;
}

const MULTI_CHAR_OPS = ['===', '!==', '<=', '>=', '==', '!=', '&&', '||', '??'];
const SINGLE_CHAR_OPS = new Set(['+', '-', '*', '/', '%', '<', '>', '!']);
const PUNCT = new Set(['(', ')', '[', ']', '.', ',', '?', ':']);

function tokenize(input: string): Token[] | null {
  const tokens: Token[] = [];
  let i = 0;
  const len = input.length;

  while (i < len) {
    const ch = input[i]!;
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i += 1;
      continue;
    }

    // Number literal
    if ((ch >= '0' && ch <= '9') || (ch === '.' && i + 1 < len && input[i + 1]! >= '0' && input[i + 1]! <= '9')) {
      const start = i;
      let hasDot = ch === '.';
      i += 1;
      while (i < len) {
        const c = input[i]!;
        if (c >= '0' && c <= '9') {
          i += 1;
        } else if (c === '.' && !hasDot) {
          hasDot = true;
          i += 1;
        } else {
          break;
        }
      }
      tokens.push({ kind: 'number', value: input.slice(start, i) });
      continue;
    }

    // String literal ('...' or "...")
    if (ch === '\'' || ch === '"') {
      const quote = ch;
      i += 1;
      let out = '';
      let closed = false;
      while (i < len) {
        const c = input[i]!;
        if (c === quote) {
          i += 1;
          closed = true;
          break;
        }
        if (c === '\\') {
          if (i + 1 >= len) return null;
          const next = input[i + 1]!;
          out += next === 'n' ? '\n' : next === 'r' ? '\r' : next === 't' ? '\t' : next;
          i += 2;
        } else {
          out += c;
          i += 1;
        }
      }
      if (!closed) return null;
      tokens.push({ kind: 'string', value: out });
      continue;
    }

    // Identifier / keyword
    if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_' || ch === '$') {
      const start = i;
      i += 1;
      while (i < len) {
        const c = input[i]!;
        if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c === '_' || c === '$') {
          i += 1;
        } else {
          break;
        }
      }
      tokens.push({ kind: 'ident', value: input.slice(start, i) });
      continue;
    }

    // Multi-char operators
    let matchedOp: string | null = null;
    for (const op of MULTI_CHAR_OPS) {
      if (input.startsWith(op, i)) {
        matchedOp = op;
        break;
      }
    }
    if (matchedOp) {
      tokens.push({ kind: 'op', value: matchedOp });
      i += matchedOp.length;
      continue;
    }

    if (SINGLE_CHAR_OPS.has(ch)) {
      tokens.push({ kind: 'op', value: ch });
      i += 1;
      continue;
    }

    if (PUNCT.has(ch)) {
      tokens.push({ kind: 'punct', value: ch });
      i += 1;
      continue;
    }

    // Unsupported character (e.g. `;`, `=`, `` ` ``, `{`, `}`, `~`, `^`, `&`, `|`, etc.)
    return null;
  }

  tokens.push({ kind: 'eof', value: '' });
  return tokens;
}

class EvalAbort extends Error {}

function isPlainObjectOrArray(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  if (Array.isArray(value)) return true;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isNamespace(value: unknown): value is WhitelistedNamespace {
  return typeof value === 'object' && value !== null && NAMESPACE_TAG in value;
}

function readOwnDataProperty(target: unknown, key: string): unknown {
  if (BLOCKED_KEYS.has(key)) throw new EvalAbort('blocked');
  if (isNamespace(target)) {
    if (target[NAMESPACE_TAG] === 'Math' && key in MATH_CONSTANTS) {
      return MATH_CONSTANTS[key];
    }
    throw new EvalAbort('namespace-prop');
  }
  if (typeof target === 'string' && key === 'length') return target.length;
  if (Array.isArray(target) && key === 'length') return target.length;
  if (target === null || typeof target !== 'object') throw new EvalAbort('not-object');
  const descriptor = Object.getOwnPropertyDescriptor(target, key);
  if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) {
    throw new EvalAbort('missing');
  }
  return descriptor.value;
}

function invokeWhitelistedMethod(target: unknown, method: string, args: unknown[]): unknown {
  if (BLOCKED_KEYS.has(method)) throw new EvalAbort('blocked');
  if (isNamespace(target)) {
    const ns = target[NAMESPACE_TAG];
    if (ns === 'Math' && method in MATH_METHODS) {
      return MATH_METHODS[method]!(...args.map(Number));
    }
    if (ns === 'Date' && method in DATE_METHODS) {
      return DATE_METHODS[method]!();
    }
    if (ns === 'Number' && method in NUMBER_METHODS) {
      return NUMBER_METHODS[method]!(...args);
    }
    if (ns === 'JSON' && method === 'stringify') {
      const val = args[0];
      if (typeof val === 'object' && val !== null && !isPlainObjectOrArray(val)) {
        throw new EvalAbort('non-plain');
      }
      const out = JSON.stringify(val);
      if (out === undefined || out.length > MAX_RESULT_STRING_LENGTH) throw new EvalAbort('too-large');
      return out;
    }
    throw new EvalAbort('unknown-ns-method');
  }
  if (typeof target === 'string' && method in STRING_METHODS) {
    return STRING_METHODS[method]!(target, args);
  }
  if (Array.isArray(target) && method in ARRAY_METHODS) {
    return ARRAY_METHODS[method]!(target, args);
  }
  if (typeof target === 'number' && method in NUMBER_INSTANCE_METHODS) {
    return NUMBER_INSTANCE_METHODS[method]!(target, args);
  }
  throw new EvalAbort('disallowed-call');
}

class SafeEvaluator {
  private pos = 0;
  private steps = 0;
  private depth = 0;

  constructor(
    private readonly tokens: readonly Token[],
    private readonly context: Readonly<Record<string, unknown>>,
  ) {}

  evaluate(): unknown {
    const value = this.parseTernary();
    if (this.peek().kind !== 'eof') throw new EvalAbort('trailing');
    return value;
  }

  private tick(): void {
    this.steps += 1;
    if (this.steps > MAX_STEPS) throw new EvalAbort('steps');
  }

  private enter(): void {
    this.depth += 1;
    if (this.depth > MAX_DEPTH) throw new EvalAbort('depth');
  }

  private leave(): void {
    this.depth -= 1;
  }

  private peek(): Token {
    return this.tokens[this.pos] ?? { kind: 'eof', value: '' };
  }

  private consume(): Token {
    const tok = this.peek();
    this.pos += 1;
    return tok;
  }

  private match(kind: TokenKind, value?: string): boolean {
    const tok = this.peek();
    if (tok.kind !== kind) return false;
    if (value !== undefined && tok.value !== value) return false;
    this.pos += 1;
    return true;
  }

  private parseTernary(): unknown {
    this.tick();
    const cond = this.parseNullish();
    if (!this.match('punct', '?')) return cond;
    this.enter();
    try {
      const truthy = Boolean(cond);
      if (truthy) {
        const result = this.parseTernary();
        if (!this.match('punct', ':')) throw new EvalAbort('ternary');
        this.skipBranch();
        return result;
      }
      this.skipBranch();
      if (!this.match('punct', ':')) throw new EvalAbort('ternary');
      return this.parseTernary();
    } finally {
      this.leave();
    }
  }

  /** Parse and validate syntax of an untaken ternary/short-circuit branch without side effects. */
  private skipBranch(): void {
    const savedSteps = this.steps;
    let parens = 0;
    let brackets = 0;
    let nestedTernary = 0;
    while (this.peek().kind !== 'eof') {
      this.tick();
      const tok = this.peek();
      if (tok.kind === 'punct') {
        if (tok.value === '(') parens += 1;
        else if (tok.value === ')') {
          if (parens === 0) break;
          parens -= 1;
        } else if (tok.value === '[') brackets += 1;
        else if (tok.value === ']') {
          if (brackets === 0) break;
          brackets -= 1;
        } else if (tok.value === '?' && parens === 0 && brackets === 0) {
          nestedTernary += 1;
        } else if (tok.value === ':' && parens === 0 && brackets === 0) {
          if (nestedTernary === 0) break;
          nestedTernary -= 1;
        } else if (tok.value === ',' && parens === 0 && brackets === 0) {
          break;
        }
      }
      this.consume();
    }
    this.steps = Math.max(this.steps, savedSteps + 1);
  }

  private parseNullish(): unknown {
    let left = this.parseOr();
    while (this.match('op', '??')) {
      this.tick();
      const right = this.parseOr();
      left = left !== null && left !== undefined ? left : right;
    }
    return left;
  }

  private parseOr(): unknown {
    let left = this.parseAnd();
    while (this.match('op', '||')) {
      this.tick();
      const right = this.parseAnd();
      left = left || right;
    }
    return left;
  }

  private parseAnd(): unknown {
    let left = this.parseEquality();
    while (this.match('op', '&&')) {
      this.tick();
      const right = this.parseEquality();
      left = left && right;
    }
    return left;
  }

  private parseEquality(): unknown {
    let left = this.parseRelational();
    while (true) {
      const tok = this.peek();
      if (tok.kind !== 'op' || (tok.value !== '===' && tok.value !== '!==' && tok.value !== '==' && tok.value !== '!=')) break;
      this.consume();
      this.tick();
      const right = this.parseRelational();
      if (tok.value === '===') left = left === right;
      else if (tok.value === '!==') left = left !== right;
      else if (tok.value === '==') left = left == right;
      else left = left != right;
    }
    return left;
  }

  private parseRelational(): unknown {
    let left = this.parseAdditive();
    while (true) {
      const tok = this.peek();
      if (tok.kind !== 'op' || (tok.value !== '<' && tok.value !== '<=' && tok.value !== '>' && tok.value !== '>=')) break;
      this.consume();
      this.tick();
      const right = this.parseAdditive();
      if (tok.value === '<') left = (left as number) < (right as number);
      else if (tok.value === '<=') left = (left as number) <= (right as number);
      else if (tok.value === '>') left = (left as number) > (right as number);
      else left = (left as number) >= (right as number);
    }
    return left;
  }

  private parseAdditive(): unknown {
    let left = this.parseMultiplicative();
    while (true) {
      const tok = this.peek();
      if (tok.kind !== 'op' || (tok.value !== '+' && tok.value !== '-')) break;
      this.consume();
      this.tick();
      const right = this.parseMultiplicative();
      if (tok.value === '+') {
        if (typeof left === 'string' || typeof right === 'string') {
          const out = `${String(left)}${String(right)}`;
          if (out.length > MAX_RESULT_STRING_LENGTH) throw new EvalAbort('too-large');
          left = out;
        } else {
          left = Number(left) + Number(right);
        }
      } else {
        left = Number(left) - Number(right);
      }
    }
    return left;
  }

  private parseMultiplicative(): unknown {
    let left = this.parseUnary();
    while (true) {
      const tok = this.peek();
      if (tok.kind !== 'op' || (tok.value !== '*' && tok.value !== '/' && tok.value !== '%')) break;
      this.consume();
      this.tick();
      const right = this.parseUnary();
      if (tok.value === '*') left = Number(left) * Number(right);
      else if (tok.value === '/') left = Number(left) / Number(right);
      else left = Number(left) % Number(right);
    }
    return left;
  }

  private parseUnary(): unknown {
    const tok = this.peek();
    if (tok.kind === 'op' && (tok.value === '!' || tok.value === '-' || tok.value === '+')) {
      this.consume();
      this.tick();
      this.enter();
      try {
        const val = this.parseUnary();
        if (tok.value === '!') return !val;
        if (tok.value === '-') return -Number(val);
        return +Number(val);
      } finally {
        this.leave();
      }
    }
    return this.parsePostfix();
  }

  private parsePostfix(): unknown {
    let current = this.parsePrimary();
    while (true) {
      if (this.match('punct', '.')) {
        const prop = this.peek();
        if (prop.kind !== 'ident') throw new EvalAbort('expected-ident');
        this.consume();
        this.tick();
        if (this.match('punct', '(')) {
          const args = this.parseArgList();
          current = invokeWhitelistedMethod(current, prop.value, args);
        } else {
          current = readOwnDataProperty(current, prop.value);
        }
        continue;
      }
      if (this.match('punct', '[')) {
        this.enter();
        let index: unknown;
        try {
          index = this.parseTernary();
          if (!this.match('punct', ']')) throw new EvalAbort('expected-rbracket');
        } finally {
          this.leave();
        }
        this.tick();
        if (typeof index !== 'string' && typeof index !== 'number') throw new EvalAbort('bad-index');
        const key = String(index);
        if (Array.isArray(current)) {
          if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= current.length) {
            throw new EvalAbort('oob');
          }
          current = current[index];
        } else {
          current = readOwnDataProperty(current, key);
        }
        continue;
      }
      if (this.peek().kind === 'punct' && this.peek().value === '(') {
        // Direct function calls (e.g. `fn()`, `require("fs")`) are strictly disallowed.
        throw new EvalAbort('no-direct-call');
      }
      break;
    }
    return current;
  }

  private parseArgList(): unknown[] {
    this.enter();
    try {
      const args: unknown[] = [];
      if (this.match('punct', ')')) return args;
      while (true) {
        if (args.length >= 16) throw new EvalAbort('too-many-args');
        args.push(this.parseTernary());
        if (this.match('punct', ')')) return args;
        if (!this.match('punct', ',')) throw new EvalAbort('expected-comma');
      }
    } finally {
      this.leave();
    }
  }

  private parsePrimary(): unknown {
    this.tick();
    const tok = this.peek();
    if (tok.kind === 'number') {
      this.consume();
      const num = Number(tok.value);
      if (!Number.isFinite(num)) throw new EvalAbort('nan');
      return num;
    }
    if (tok.kind === 'string') {
      this.consume();
      return tok.value;
    }
    if (tok.kind === 'ident') {
      this.consume();
      if (tok.value === 'true') return true;
      if (tok.value === 'false') return false;
      if (tok.value === 'null') return null;
      if (BLOCKED_KEYS.has(tok.value)) throw new EvalAbort('blocked');
      if (Object.prototype.hasOwnProperty.call(this.context, tok.value)) {
        return readOwnDataProperty(this.context, tok.value);
      }
      if (tok.value in NAMESPACES) {
        return NAMESPACES[tok.value];
      }
      throw new EvalAbort('unknown-ident');
    }
    if (this.match('punct', '(')) {
      this.enter();
      try {
        const val = this.parseTernary();
        if (!this.match('punct', ')')) throw new EvalAbort('expected-rparen');
        return val;
      } finally {
        this.leave();
      }
    }
    throw new EvalAbort('unexpected');
  }
}

export function evaluateSafeExpression(
  expression: string,
  context: Readonly<Record<string, unknown>>,
): unknown | typeof EXPR_UNRESOLVED {
  const trimmed = expression.trim();
  if (!trimmed || trimmed.length > MAX_EXPR_LENGTH) return EXPR_UNRESOLVED;
  const tokens = tokenize(trimmed);
  if (!tokens) return EXPR_UNRESOLVED;
  try {
    const value = new SafeEvaluator(tokens, context).evaluate();
    if (isNamespace(value)) return EXPR_UNRESOLVED;
    if (typeof value === 'number' && !Number.isFinite(value)) return EXPR_UNRESOLVED;
    return value;
  } catch {
    return EXPR_UNRESOLVED;
  }
}
