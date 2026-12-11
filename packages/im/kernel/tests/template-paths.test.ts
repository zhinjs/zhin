import { describe, expect, it } from 'vitest';
import { renderTemplatePaths } from '../src/index.js';

const context = {
  adapter: 'sandbox',
  kind: 'group',
  timestamp: 1723370000000,
  mentioned: false,
  empty: '',
  zero: 0,
  nothing: null,
  missing: undefined,
  sender: { id: 'user-42', name: 'Alice', roles: ['admin', 'member'] },
  segments: [{ type: 'text', data: { text: 'hi' } }, { type: 'image' }],
  $ref: 'dollar',
  _private: 'underscore',
};

describe('renderTemplatePaths', () => {
  it('substitutes top-level and nested property paths', () => {
    expect(renderTemplatePaths('Hello ${sender.name} on ${adapter}!', context)).toBe('Hello Alice on sandbox!');
    expect(renderTemplatePaths('${segments[0].type}/${segments[1].type}/${segments[0].data.text}', context)).toBe('text/image/hi');
    expect(renderTemplatePaths('${sender.roles[1]}', context)).toBe('member');
    expect(renderTemplatePaths('${$ref} ${_private}', context)).toBe('dollar underscore');
  });

  it('formats numbers and booleans with String() and keeps falsy values', () => {
    expect(renderTemplatePaths('${timestamp}|${mentioned}|${zero}|[${empty}]', context)).toBe('1723370000000|false|0|[]');
  });

  it('serializes plain objects and arrays as indented JSON', () => {
    expect(renderTemplatePaths('${sender.roles}', context)).toBe(JSON.stringify(['admin', 'member'], null, 2));
    expect(renderTemplatePaths('${sender}', context)).toBe(JSON.stringify(context.sender, null, 2));
  });

  it('tolerates whitespace around the path', () => {
    expect(renderTemplatePaths('${ sender.name }', context)).toBe('Alice');
  });

  it('evaluates safe bounded JS expressions, whitelisted globals, and read-only methods', () => {
    expect(renderTemplatePaths('1+1=${1+1}', context)).toBe('1+1=2');
    expect(renderTemplatePaths('${timestamp + 1}', context)).toBe('1723370000001');
    expect(renderTemplatePaths('${sender.name.toUpperCase()}', context)).toBe('ALICE');
    expect(renderTemplatePaths('${sender.name.length}', context)).toBe('5');
    expect(renderTemplatePaths('${sender.roles.length}', context)).toBe('2');
    expect(renderTemplatePaths('${sender["name"]}/${sender[\'id\']}', context)).toBe('Alice/user-42');
    expect(renderTemplatePaths('${mentioned ? "yes" : "no"}|${!mentioned ? "ok" : "no"}', context)).toBe('no|ok');
    expect(renderTemplatePaths('${zero || 42}|${zero ?? 42}|${nothing ?? "fallback"}', context)).toBe('42|0|fallback');
    expect(renderTemplatePaths('${sender.roles.join(" / ")}', context)).toBe('admin / member');
    expect(renderTemplatePaths('${(10 + 5) * 2 - 4 / 2}', context)).toBe('28');
    expect(renderTemplatePaths('${Math.floor(3.9)}|${Math.max(1, 5, 3)}|${(3.14159).toFixed(2)}', context)).toBe('3|5|3.14');
    const rand = Number(renderTemplatePaths('${Math.random()}', context));
    expect(rand).toBeGreaterThanOrEqual(0);
    expect(rand).toBeLessThan(1);
    const now = Number(renderTemplatePaths('${Date.now()}', context));
    expect(now).toBeGreaterThan(1_700_000_000_000);
  });

  it.each([
    'price is ${amount} USD',
    '${sender.roles[-1]}',
    '${sender.roles[9]}',
    '${sender.roles.0}',
    '${sender..name}',
    '${.sender}',
    '${sender.}',
    '${sender.name.first}',
    '${nothing}',
    '${missing}',
    '${nothing.x}',
    '${}',
    '${ }',
    '${process.env.HOME}',
    '${globalThis}',
    '${require("fs")}',
    '${Math}',
    '${Date}',
    '${Math.constructor("return process")()}',
    '${"".constructor.constructor("return 1")()}',
    'echo ${HOME:-/root}; echo "${arr[@]}"',
    'const s = `${a}${b ? 1 : 2}`;',
    'unterminated ${adapter',
    '$adapter {adapter} $ {adapter}',
  ])('leaves %s exactly as written', (text) => {
    expect(renderTemplatePaths(text, context)).toBe(text);
  });

  it('rejects overly long or deeply nested expressions to prevent DoS', () => {
    const longExpr = `\${${'1+'.repeat(300)}1}`;
    expect(renderTemplatePaths(longExpr, context)).toBe(longExpr);
    const deepExpr = `\${${'('.repeat(30)}1${')'.repeat(30)}}`;
    expect(renderTemplatePaths(deepExpr, context)).toBe(deepExpr);
  });

  it('never walks the prototype chain', () => {
    for (const text of [
      '${constructor}', '${__proto__}', '${toString}', '${hasOwnProperty}',
      '${sender.constructor}', '${sender.__proto__}', '${sender.__proto__.constructor}',
      '${sender.constructor.constructor}', '${sender.roles.constructor.prototype}', '${segments.map}',
    ]) expect(renderTemplatePaths(text, context)).toBe(text);
    const inherited = Object.create({ secret: 'inherited' }) as Record<string, unknown>;
    inherited.own = 'own';
    expect(renderTemplatePaths('${secret} ${own}', inherited)).toBe('${secret} own');
    // An own enumerable key named like a blocked segment is still refused.
    const hostile = JSON.parse('{"__proto__":{"x":"y"},"constructor":"c","prototype":"p"}') as Record<string, unknown>;
    expect(renderTemplatePaths('${__proto__.x} ${constructor} ${prototype}', hostile)).toBe('${__proto__.x} ${constructor} ${prototype}');
  });

  it('skips non-enumerable properties, accessors, functions and non-plain objects', () => {
    let getterCalls = 0;
    const ctx: Record<string, unknown> = {
      fn: () => 'called',
      date: new Date(0),
      map: new Map([['a', 1]]),
      big: 1n,
      sym: Symbol('s'),
      klass: new (class Secret { token = 't' })(),
    };
    Object.defineProperty(ctx, 'hidden', { value: 'hidden', enumerable: false });
    Object.defineProperty(ctx, 'computed', { get() { getterCalls += 1; return 'computed'; }, enumerable: true });
    const text = '${fn} ${fn.name} ${date} ${map} ${big} ${sym} ${klass} ${hidden} ${computed}';
    expect(renderTemplatePaths(text, ctx)).toBe(text);
    expect(getterCalls).toBe(0);
    // Data inside a non-plain container is still reachable by an explicit path.
    expect(renderTemplatePaths('${klass.token}', ctx)).toBe('t');
  });

  it('leaves values that cannot be serialized', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(renderTemplatePaths('${cyclic}', { cyclic })).toBe('${cyclic}');
  });

  it('does not rescan substituted values or treat $ sequences in them specially', () => {
    const ctx = { content: '${adapter} $& $1 $$ ${1+1}', adapter: 'sandbox' };
    expect(renderTemplatePaths('you said: ${content} via ${adapter}', ctx)).toBe('you said: ${adapter} $& $1 $$ ${1+1} via sandbox');
  });

  it('treats an inner well-formed placeholder independently of surrounding braces', () => {
    expect(renderTemplatePaths('${`nested ${adapter}`}', context)).toBe('${`nested sandbox`}');
  });

  it('returns text without placeholders untouched', () => {
    expect(renderTemplatePaths('', context)).toBe('');
    expect(renderTemplatePaths('Hello World!', context)).toBe('Hello World!');
  });

  it('stays linear on pathological input', () => {
    const text = '${'.repeat(50_000) + 'a.'.repeat(50_000) + '}';
    const started = performance.now();
    expect(renderTemplatePaths(text, context)).toBe(text);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('never invokes array element getters or Array.prototype getters during indexing or array methods (#5)', () => {
    let ownGetterCalls = 0;
    const arrWithGetter: unknown[] = ['ok'];
    Object.defineProperty(arrWithGetter, 1, {
      enumerable: true,
      get() {
        ownGetterCalls += 1;
        return 'leaked';
      },
    });
    for (const expr of [
      '${arr[1]}',
      '${arr.join(",")}',
      '${arr.includes("leaked")}',
      '${arr.indexOf("leaked")}',
      '${arr.slice(0, 2)}',
      '${JSON.stringify(arr)}',
      '${arr}',
    ]) {
      expect(renderTemplatePaths(expr, { arr: arrWithGetter })).toBe(expr);
    }
    expect(ownGetterCalls).toBe(0);

    let protoGetterCalls = 0;
    const sparse: unknown[] = [];
    sparse.length = 2;
    sparse[1] = 'present';
    Object.defineProperty(Array.prototype, '0', {
      configurable: true,
      get() {
        protoGetterCalls += 1;
        return 'from-proto';
      },
      set(value: unknown) {
        Object.defineProperty(this, '0', {
          value,
          writable: true,
          enumerable: true,
          configurable: true,
        });
      },
    });
    try {
      expect(renderTemplatePaths('${sparse[0]}', { sparse })).toBe('${sparse[0]}');
      expect(renderTemplatePaths('${sparse.join("|")}', { sparse })).toBe('|present');
      expect(renderTemplatePaths('${JSON.stringify(sparse)}', { sparse })).toBe('[null,"present"]');
      expect(protoGetterCalls).toBe(0);
    } finally {
      delete (Array.prototype as unknown as Record<string, unknown>)['0'];
    }
  });

  it('rejects non-primitive operands without calling valueOf or toString (#8)', () => {
    let calls = 0;
    const evil = {
      valueOf() {
        calls += 1;
        return 7;
      },
      toString() {
        calls += 1;
        return '7';
      },
    };
    const ctx = { evil, num: 3, str: 'hi', big: 1n, sym: Symbol('s') };
    for (const expr of [
      '${evil + 1}',
      '${1 + evil}',
      '${str + evil}',
      '${evil + str}',
      '${evil - 1}',
      '${evil * 2}',
      '${evil / 2}',
      '${evil % 2}',
      '${-evil}',
      '${+evil}',
      '${evil < 10}',
      '${evil <= 10}',
      '${evil > 0}',
      '${evil >= 0}',
      '${evil == 7}',
      '${evil != 7}',
      '${Math.abs(evil)}',
      '${Number.parseInt(evil, 10)}',
      '${str.includes(evil)}',
      '${num.toFixed(evil)}',
      '${big + 1}',
      '${sym == "s"}',
    ]) {
      expect(renderTemplatePaths(expr, ctx)).toBe(expr);
    }
    expect(calls).toBe(0);
  });

  it('sanitizes objects into a null-prototype data tree without calling toJSON, toString, or getters (#9, #31)', () => {
    let calls = 0;
    const hostile: Record<string, unknown> = {
      ok: 'yes',
      nested: {
        safe: 42,
        toJSON() {
          calls += 1;
          return { pwned: true };
        },
      },
      toJSON() {
        calls += 1;
        return { pwned: true };
      },
      toString() {
        calls += 1;
        return 'pwned';
      },
      valueOf() {
        calls += 1;
        return 999;
      },
    };
    Object.defineProperty(hostile, 'trap', {
      enumerable: true,
      get() {
        calls += 1;
        return 'secret';
      },
    });
    Object.defineProperty(hostile.nested as object, 'innerTrap', {
      enumerable: true,
      get() {
        calls += 1;
        return 'inner-secret';
      },
    });

    expect(renderTemplatePaths('${JSON.stringify(hostile)}', { hostile })).toBe(
      '{"ok":"yes","nested":{"safe":42}}',
    );
    expect(renderTemplatePaths('${hostile}', { hostile })).toBe(
      JSON.stringify({ ok: 'yes', nested: { safe: 42 } }, null, 2),
    );
    expect(renderTemplatePaths('${[hostile].join(",")}', { hostile })).toBe('${[hostile].join(",")}');
    expect(renderTemplatePaths('${sender.roles.join(hostile)}', { ...context, hostile })).toBe(
      '${sender.roles.join(hostile)}',
    );
    expect(calls).toBe(0);

    // Non-cyclic shared sibling references remain serializable; prototype toJSON is never invoked.
    const shared = { label: 'shared' };
    const dag = { first: shared, second: shared };
    let protoToJsonCalls = 0;
    Object.defineProperty(Object.prototype, 'toJSON', {
      configurable: true,
      value() {
        protoToJsonCalls += 1;
        return 'polluted';
      },
    });
    try {
      expect(renderTemplatePaths('${JSON.stringify(dag)}', { dag })).toBe(
        '{"first":{"label":"shared"},"second":{"label":"shared"}}',
      );
      expect(renderTemplatePaths('${JSON.stringify(sender.roles)}', context)).toBe('["admin","member"]');
      expect(protoToJsonCalls).toBe(0);
    } finally {
      delete (Object.prototype as Record<string, unknown>).toJSON;
    }
  });

  it('performs true lazy short-circuit evaluation for &&, ||, and ?? (#17)', () => {
    let lookups = 0;
    const ctx = new Proxy(
      { ok: true, falsy: false, zero: 0, empty: '', nothing: null },
      {
        getOwnPropertyDescriptor(target, prop) {
          if (prop === 'trap') lookups += 1;
          return Object.getOwnPropertyDescriptor(target, prop);
        },
      },
    ) as Record<string, unknown>;

    expect(renderTemplatePaths('${ok || trap.missing}', ctx)).toBe('true');
    expect(renderTemplatePaths('${falsy && trap.missing}', ctx)).toBe('false');
    expect(renderTemplatePaths('${zero ?? trap.missing}', ctx)).toBe('0');
    expect(renderTemplatePaths('${empty ?? trap.missing}', ctx)).toBe('');
    expect(renderTemplatePaths('${falsy && trap.missing || "recovered"}', ctx)).toBe('recovered');
    expect(renderTemplatePaths('${ok || trap.missing ? "yes" : "no"}', ctx)).toBe('yes');
    expect(lookups).toBe(0);

    // Invalid syntax or blocked keys in an untaken short-circuit branch are still rejected.
    expect(renderTemplatePaths('${ok || (1 +)}', ctx)).toBe('${ok || (1 +)}');
    expect(renderTemplatePaths('${falsy && __proto__}', ctx)).toBe('${falsy && __proto__}');
  });

  it('uses own-property lookup for whitelisted method and namespace tables (#29)', () => {
    for (const expr of [
      '${Math.toString()}',
      '${Date.hasOwnProperty("now")}',
      '${Number.valueOf()}',
      '${sender.name.toString()}',
      '${sender.name.hasOwnProperty("length")}',
      '${sender.roles.toString()}',
      '${(123).toString()}',
      '${(123).valueOf()}',
    ]) {
      expect(renderTemplatePaths(expr, context)).toBe(expr);
    }
  });
});
