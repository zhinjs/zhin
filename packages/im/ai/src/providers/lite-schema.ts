/**
 * Minimal zero-dependency schema builder for Provider service/profile configs.
 * Generates Draft-7 JSON Schema (`inputSchema`) and synchronous `parse()`
 * without pulling `zod` into `@zhin.js/ai` runtime memory.
 */

export class LiteSchemaError extends Error {
  constructor(message = 'Invalid Provider configuration') {
    super(message);
    this.name = 'LiteSchemaError';
  }
}

export interface LiteSchema<Out = unknown> {
  readonly kind: string;
  readonly isOptional?: boolean;
  readonly hasDefault?: boolean;
  readonly defaultValue?: unknown;
  readonly description?: string;
  parse(input: unknown): Out;
  toJsonSchema(): Record<string, unknown>;
  optional(): LiteSchema<Out | undefined>;
  default(value: Out): LiteSchema<Out>;
  describe(text: string): LiteSchema<Out>;
  transform<Next>(fn: (value: Out) => Next): LiteSchema<Next>;
}

type OptionalKeys<Shape extends Record<string, LiteSchema<any>>> = {
  [K in keyof Shape]: undefined extends (Shape[K] extends LiteSchema<infer O> ? O : never) ? K : never;
}[keyof Shape];

type RequiredKeys<Shape extends Record<string, LiteSchema<any>>> = Exclude<keyof Shape, OptionalKeys<Shape>>;

type Simplify<T> = { [K in keyof T]: T[K] } & {};

type LiteObjectOutput<Shape extends Record<string, LiteSchema<any>>> = Simplify<
  { [K in RequiredKeys<Shape>]: Shape[K] extends LiteSchema<infer O> ? O : never } &
  { [K in OptionalKeys<Shape>]?: Shape[K] extends LiteSchema<infer O> ? O : never }
>;

export interface LiteObjectSchema<Shape extends Record<string, LiteSchema<any>>>
  extends LiteSchema<LiteObjectOutput<Shape>> {
  readonly shape: Shape;
  pick<K extends keyof Shape>(mask: Readonly<Partial<Record<K, true>>>): LiteObjectSchema<Pick<Shape, K>>;
  omit<K extends keyof Shape>(mask: Readonly<Partial<Record<K, true>>>): LiteObjectSchema<Omit<Shape, K>>;
  extend<Extra extends Record<string, LiteSchema<any>>>(extra: Extra): LiteObjectSchema<Omit<Shape, keyof Extra> & Extra>;
}

function attachModifiers<Out>(
  core: {
    readonly kind: string;
    readonly isOptional?: boolean;
    readonly hasDefault?: boolean;
    readonly defaultValue?: unknown;
    readonly description?: string;
    parse(input: unknown): Out;
    toJsonSchema(): Record<string, unknown>;
  },
): LiteSchema<Out> {
  const schema: LiteSchema<Out> = {
    ...core,
    optional() {
      return attachModifiers<Out | undefined>({
        kind: 'optional',
        isOptional: true,
        description: core.description,
        parse(input) {
          if (input === undefined) return undefined;
          return core.parse(input);
        },
        toJsonSchema() {
          return core.toJsonSchema();
        },
      });
    },
    default(value: Out) {
      return attachModifiers<Out>({
        kind: 'default',
        isOptional: true,
        hasDefault: true,
        defaultValue: value,
        description: core.description,
        parse(input) {
          return core.parse(input === undefined ? value : input);
        },
        toJsonSchema() {
          return { ...core.toJsonSchema(), default: value };
        },
      });
    },
    describe(text: string) {
      return attachModifiers<Out>({
        ...core,
        description: text,
        toJsonSchema() {
          return { ...core.toJsonSchema(), description: text };
        },
      });
    },
    transform<Next>(fn: (value: Out) => Next) {
      return attachModifiers<Next>({
        kind: 'transform',
        isOptional: core.isOptional,
        hasDefault: core.hasDefault,
        defaultValue: core.defaultValue,
        description: core.description,
        parse(input) {
          return fn(core.parse(input));
        },
        toJsonSchema() {
          return core.toJsonSchema();
        },
      });
    },
  };
  return schema;
}

export interface LiteStringSchema extends LiteSchema<string> {
  trim(): LiteStringSchema;
  regex(pattern: RegExp): LiteStringSchema;
}

function testPatternStateless(pattern: RegExp, value: string): boolean {
  if (pattern.global || pattern.sticky) pattern.lastIndex = 0;
  return pattern.test(value);
}

function buildString(opts: { trim?: boolean; pattern?: RegExp; description?: string } = {}): LiteStringSchema {
  const base = attachModifiers<string>({
    kind: 'string',
    description: opts.description,
    parse(input) {
      if (typeof input !== 'string') throw new LiteSchemaError('Expected string');
      const val = opts.trim ? input.trim() : input;
      if (opts.pattern && !testPatternStateless(opts.pattern, val)) {
        throw new LiteSchemaError(`String did not match pattern ${opts.pattern.source}`);
      }
      return val;
    },
    toJsonSchema() {
      return {
        type: 'string',
        ...(opts.pattern ? { pattern: opts.pattern.source } : {}),
        ...(opts.description ? { description: opts.description } : {}),
      };
    },
  });
  return {
    ...base,
    trim: () => buildString({ ...opts, trim: true }),
    regex: (pattern: RegExp) => buildString({ ...opts, pattern }),
    describe: (text: string) => buildString({ ...opts, description: text }),
  };
}

export interface LiteNumberSchema extends LiteSchema<number> {
  int(): LiteNumberSchema;
  nonnegative(): LiteNumberSchema;
  positive(): LiteNumberSchema;
  max(value: number): LiteNumberSchema;
}

function buildNumber(opts: {
  int?: boolean;
  min?: number;
  exclusiveMin?: number;
  max?: number;
  description?: string;
} = {}): LiteNumberSchema {
  const base = attachModifiers<number>({
    kind: 'number',
    description: opts.description,
    parse(input) {
      if (typeof input !== 'number' || !Number.isFinite(input)) throw new LiteSchemaError();
      if (opts.int && !Number.isInteger(input)) throw new LiteSchemaError();
      if (opts.min !== undefined && input < opts.min) throw new LiteSchemaError();
      if (opts.exclusiveMin !== undefined && input <= opts.exclusiveMin) throw new LiteSchemaError();
      if (opts.max !== undefined && input > opts.max) throw new LiteSchemaError();
      return input;
    },
    toJsonSchema() {
      return {
        type: opts.int ? 'integer' : 'number',
        ...(opts.min !== undefined ? { minimum: opts.min } : {}),
        ...(opts.exclusiveMin !== undefined ? { exclusiveMinimum: opts.exclusiveMin } : {}),
        ...(opts.max !== undefined ? { maximum: opts.max } : {}),
        ...(opts.description ? { description: opts.description } : {}),
      };
    },
  });
  return {
    ...base,
    int: () => buildNumber({ ...opts, int: true }),
    nonnegative: () => buildNumber({ ...opts, min: 0 }),
    positive: () => buildNumber({ ...opts, exclusiveMin: 0 }),
    max: (value: number) => buildNumber({ ...opts, max: value }),
    describe: (text: string) => buildNumber({ ...opts, description: text }),
  };
}

function buildStrictObject<Shape extends Record<string, LiteSchema<any>>>(
  shape: Shape,
  description?: string,
): LiteObjectSchema<Shape> {
  type Out = LiteObjectOutput<Shape>;
  const base = attachModifiers<Out>({
    kind: 'object',
    description,
    parse(input) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        throw new LiteSchemaError('Expected object');
      }
      const record = input as Record<string, unknown>;
      for (const key of Object.keys(record)) {
        if (!Object.hasOwn(shape, key)) {
          throw new LiteSchemaError(`Unknown configuration field "${key}"`);
        }
      }
      const out: Record<string, unknown> = {};
      for (const [key, field] of Object.entries(shape)) {
        const raw = Object.hasOwn(record, key) ? record[key] : undefined;
        if (raw === undefined && field.isOptional && !field.hasDefault) continue;
        try {
          const parsed = field.parse(raw);
          if (parsed !== undefined) out[key] = parsed;
        } catch (err) {
          if (err instanceof LiteSchemaError) {
            throw new LiteSchemaError(`Invalid field "${key}": ${err.message}`);
          }
          throw err;
        }
      }
      return out as Out;
    },
    toJsonSchema() {
      const properties: Record<string, unknown> = {};
      const required: string[] = [];
      for (const [key, field] of Object.entries(shape)) {
        properties[key] = field.toJsonSchema();
        if (!field.isOptional) required.push(key);
      }
      return {
        type: 'object',
        properties,
        ...(required.length > 0 ? { required } : {}),
        additionalProperties: false,
        ...(description ? { description } : {}),
      };
    },
  });
  return {
    ...base,
    shape,
    describe: (text: string) => buildStrictObject(shape, text),
    pick<K extends keyof Shape>(mask: Readonly<Partial<Record<K, true>>>) {
      const next: Record<string, LiteSchema<any>> = {};
      for (const [key, include] of Object.entries(mask)) {
        if (include === true && Object.hasOwn(shape, key)) next[key] = shape[key]!;
      }
      return buildStrictObject(next as Pick<Shape, K>);
    },
    omit<K extends keyof Shape>(mask: Readonly<Partial<Record<K, true>>>) {
      const next: Record<string, LiteSchema<any>> = {};
      for (const [key, field] of Object.entries(shape)) {
        if ((mask as Record<string, true | undefined>)[key] !== true) next[key] = field;
      }
      return buildStrictObject(next as Omit<Shape, K>);
    },
    extend<Extra extends Record<string, LiteSchema<any>>>(extra: Extra) {
      return buildStrictObject({ ...shape, ...extra } as Omit<Shape, keyof Extra> & Extra);
    },
  };
}

export const ls = {
  string: () => buildString(),
  number: () => buildNumber(),
  boolean: () => attachModifiers<boolean>({
    kind: 'boolean',
    parse(input) {
      if (typeof input !== 'boolean') throw new LiteSchemaError();
      return input;
    },
    toJsonSchema: () => ({ type: 'boolean' }),
  }),
  literal: <const T extends string | number | boolean>(value: T) => attachModifiers<T>({
    kind: 'literal',
    parse(input) {
      if (!Object.is(input, value)) throw new LiteSchemaError();
      return value;
    },
    toJsonSchema: () => ({ const: value, type: typeof value }),
  }),
  enum: <const T extends readonly [string, ...string[]]>(values: T) => attachModifiers<T[number]>({
    kind: 'enum',
    parse(input) {
      if (typeof input !== 'string' || !values.includes(input)) throw new LiteSchemaError();
      return input as T[number];
    },
    toJsonSchema: () => ({ type: 'string', enum: [...values] }),
  }),
  array: <T>(item: LiteSchema<T>) => attachModifiers<T[]>({
    kind: 'array',
    parse(input) {
      if (!Array.isArray(input)) throw new LiteSchemaError();
      return input.map((entry) => item.parse(entry));
    },
    toJsonSchema: () => ({ type: 'array', items: item.toJsonSchema() }),
  }),
  record: <V>(valueSchema: LiteSchema<V>) => attachModifiers<Record<string, V>>({
    kind: 'record',
    parse(input) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new LiteSchemaError();
      const out: Record<string, V> = {};
      for (const [key, val] of Object.entries(input)) {
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
          Object.defineProperty(out, key, {
            value: valueSchema.parse(val),
            enumerable: true,
            configurable: true,
            writable: true,
          });
        } else {
          out[key] = valueSchema.parse(val);
        }
      }
      return out;
    },
    toJsonSchema: () => ({ type: 'object', additionalProperties: valueSchema.toJsonSchema() }),
  }),
  strictObject: buildStrictObject,
};
