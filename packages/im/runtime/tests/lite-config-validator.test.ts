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

  it('leaves conditionals without a branch or a condition to Ajv', () => {
    expect(canValidateNatively({ if: { type: 'object' } })).toBe(false);
    expect(canValidateNatively({ then: { type: 'object' } })).toBe(false);
  });
});
