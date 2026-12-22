import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { configurationValidator } from '../src/config-composer.js';
import { canValidateNatively, validateConfigNatively, type LiteConfigSchema } from '../src/lite-config-validator.js';

const repo = resolve(import.meta.dirname, '../../../..');

function compare(schema: LiteConfigSchema, input: unknown): void {
  const native = structuredClone(input);
  const reference = structuredClone(input);
  const errors = validateConfigNatively(schema, native);
  const validate = configurationValidator().compile(schema);
  validate(reference);
  const simplify = (list: readonly { instancePath: string; keyword: string; message?: string; params: unknown }[]) => list
    .map(({ instancePath, keyword, message, params }) => JSON.stringify({ instancePath, keyword, message, params }))
    .sort();
  expect(simplify(errors)).toEqual(simplify(validate.errors ?? []));
  expect(native).toEqual(reference);
}

describe('lite config validator', () => {
  // One unsupported keyword in the host schema makes every instance load and run Ajv at startup.
  it('validates the host schema and every shipped plugin schema without Ajv', () => {
    const files = execFileSync('git', ['ls-files', 'plugins/**/schema.json', 'examples/*/schema.json'], { cwd: repo, encoding: 'utf8' })
      .trim().split('\n');
    expect(files.length).toBeGreaterThan(10);
    const unsupported = [...files, 'packages/im/runtime/src/host-config-schema.json']
      .filter((file) => !canValidateNatively(JSON.parse(readFileSync(resolve(repo, file), 'utf8'))));
    expect(unsupported).toEqual([]);
  });

  it('matches Ajv for if / then / else', () => {
    const schema = {
      type: 'object',
      properties: { type: { type: 'string' }, url: { type: 'string' }, to: { type: 'string' } },
      if: { type: 'object', properties: { type: { const: 'webhook' } }, required: ['type'] },
      then: { required: ['url'], properties: { url: { type: 'string', minLength: 1 }, retries: { type: 'integer', default: 3 } } },
      else: { required: ['to'], properties: { to: { type: 'string' } } },
    };
    expect(canValidateNatively(schema)).toBe(true);
    for (const input of [{ type: 'webhook' }, { type: 'webhook', url: '' }, { type: 'webhook', url: 'x' }, { type: 'bot' }, { type: 'bot', to: 'a' }, {}]) {
      compare(schema, input);
    }
    const thenOnly = {
      type: 'object',
      if: { type: 'object', properties: { a: {} }, required: ['a'] },
      then: { properties: { b: {} }, required: ['b'] },
    };
    for (const input of [{ a: 1 }, { a: 1, b: 1 }, {}]) compare(thenOnly, input);
  });

  it('matches Ajv for multipleOf', () => {
    for (const [multipleOf, values] of [[1, [0, 1, 1.5, -2]], [0.1, [0.3, 0.2, 1]], [5, [10, 11]]] as const) {
      for (const value of values) compare({ type: 'object', properties: { value: { type: 'number', multipleOf } } }, { value });
    }
  });

  it('evaluates conditionals before sibling defaults, as Ajv does', () => {
    const object = (rest: Record<string, unknown>) => ({ type: 'object', ...rest });
    const token = { properties: { mode: { type: 'string', default: 'token' }, token: { type: 'string' } } };
    const schemas = [
      object({ ...token, if: object({ properties: { mode: { const: 'token' } }, required: ['mode'] }), then: object({ properties: { token: {} }, required: ['token'] }) }),
      object({ properties: { tls: { type: 'boolean', default: true }, reason: { type: 'string' } }, if: object({ properties: { tls: {} }, required: ['tls'] }), else: object({ properties: { reason: {} }, required: ['reason'] }) }),
      object({ properties: { a: { type: 'number' }, b: { type: 'number', default: 2 } }, if: object({ properties: { a: { const: 1 } } }), then: object({ properties: { a: { default: 'x' }, b: { default: 1 } } }) }),
      object({ ...token, allOf: [{ if: object({ properties: { mode: {} }, required: ['mode'] }), then: object({ properties: { token: {} }, required: ['token'] }) }] }),
    ];
    for (const schema of schemas) {
      expect(canValidateNatively(schema)).toBe(true);
      for (const input of [{}, { mode: 'token' }, { mode: 'x' }, { tls: false }, { a: 1 }, { a: 2 }]) compare(schema, input);
    }
  });

  it('evaluates composition before sibling defaults when a schema has multipleOf, as Ajv does', () => {
    const has = (key: string) => ({ type: 'object', properties: { [key]: {} }, required: [key] });
    const schema = { type: 'object', properties: { a: { type: 'number', default: 2, multipleOf: 2 }, b: { type: 'number' } }, oneOf: [has('a'), has('b')] };
    expect(canValidateNatively(schema)).toBe(true);
    for (const input of [{ b: 1 }, {}, { a: 4 }, { a: 3, b: 1 }]) compare(schema, input);
  });

  it('keeps its own order for schemas it always validated: defaults, allOf, anyOf, not', () => {
    const withDefault = { properties: { a: { default: 1 } } };
    expect(validateConfigNatively({ type: 'object', ...withDefault, anyOf: [{ required: ['a'] }] }, {})).toEqual([]);
    expect(validateConfigNatively({ type: 'object', allOf: [withDefault], anyOf: [{ required: ['a'] }] }, {})).toEqual([]);
    expect(validateConfigNatively({ type: 'object', allOf: [withDefault], not: { required: ['a'] } }, {})).toHaveLength(1);
  });

  it('leaves defaults in test-only branches and broken references next to a conditional to Ajv', () => {
    const conditional = { if: { $ref: '#/$defs/x' }, then: {} };
    const x = { properties: { m: { default: 'z' } } };
    expect(canValidateNatively({ $defs: { x: {} }, ...conditional })).toBe(true);
    expect(canValidateNatively({ $defs: { x }, ...conditional })).toBe(false);
    expect(canValidateNatively({ $defs: { x: { $ref: '#/$defs/y' }, y: x }, ...conditional })).toBe(false);
    expect(canValidateNatively({ if: {}, then: { $ref: '#/$defs/missing' } })).toBe(false);
    expect(canValidateNatively({ if: {}, then: {}, anyOf: [x] })).toBe(false);
    expect(canValidateNatively({ anyOf: [x] })).toBe(true);
  });

  it('reports why each branch of anyOf / oneOf failed', () => {
    const branches = [{ type: 'boolean' }, { type: 'integer', minimum: 0 }, { type: 'number', maximum: 5 }];
    for (const value of [-5, 9.5, 'x', 3]) {
      compare({ type: 'object', properties: { v: { anyOf: branches } } }, { v: value });
      compare({ type: 'object', properties: { v: { oneOf: branches } } }, { v: value });
    }
  });

  it('leaves invalid divisors and ignored defaults to Ajv', () => {
    for (const multipleOf of [0, -1, '2']) expect(canValidateNatively({ type: 'number', multipleOf })).toBe(false);
    expect(canValidateNatively({ if: { properties: { a: { default: 1 } } }, then: {} })).toBe(false);
  });

  it('leaves conditionals without a branch or a condition to Ajv', () => {
    expect(canValidateNatively({ if: { type: 'object' } })).toBe(false);
    expect(canValidateNatively({ then: { type: 'object' } })).toBe(false);
  });
});
