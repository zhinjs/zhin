/**
 * Zero-dependency JSON Schema validator and normalizer for LLM tool parameters.
 *
 * Replaces runtime `jsonSchemaToZod` conversion so `@zhin.js/ai` does not pull
 * `zod` into the hot path. Supports the same JSON Schema subset previously
 * handled by `jsonSchemaToZod`: required/optional, enum, const, anyOf/oneOf,
 * type arrays (e.g. `["string","null"]`), `nullable: true`, `integer`,
 * string/number/array bounds, and `additionalProperties: false`.
 */
import { isDeepStrictEqual } from 'node:util';
import type { JsonSchema } from '../types.js';

type Schema = Record<string, unknown>;

export interface JsonSchemaIssue {
  readonly path: readonly (string | number)[];
  readonly message: string;
}

export type JsonSchemaValidationResult =
  | { readonly success: true }
  | { readonly success: false; readonly issues: readonly JsonSchemaIssue[] };

const isRecord = (value: unknown): value is Schema =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const finiteNum = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

function validateType(
  type: string,
  schema: Schema,
  value: unknown,
  path: readonly (string | number)[],
  issues: JsonSchemaIssue[],
): boolean {
  switch (type) {
    case 'string': {
      if (typeof value !== 'string') {
        issues.push({ path, message: `Expected string, received ${describeType(value)}` });
        return false;
      }
      const min = finiteNum(schema.minLength);
      const max = finiteNum(schema.maxLength);
      if (min !== undefined && value.length < min) {
        issues.push({ path, message: `String must contain at least ${min} character(s)` });
        return false;
      }
      if (max !== undefined && value.length > max) {
        issues.push({ path, message: `String must contain at most ${max} character(s)` });
        return false;
      }
      if (typeof schema.pattern === 'string') {
        try {
          if (!new RegExp(schema.pattern, 'u').test(value)) {
            issues.push({ path, message: `String did not match pattern ${schema.pattern}` });
            return false;
          }
        } catch {
          // Ignore invalid regex patterns in third-party schemas
        }
      }
      return true;
    }
    case 'number':
    case 'integer': {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        issues.push({ path, message: `Expected ${type}, received ${describeType(value)}` });
        return false;
      }
      if (type === 'integer' && !Number.isInteger(value)) {
        issues.push({ path, message: 'Expected integer, received float' });
        return false;
      }
      const min = finiteNum(schema.minimum);
      const max = finiteNum(schema.maximum);
      const gt = finiteNum(schema.exclusiveMinimum);
      const lt = finiteNum(schema.exclusiveMaximum);
      if (min !== undefined && value < min) {
        issues.push({ path, message: `Number must be greater than or equal to ${min}` });
        return false;
      }
      if (max !== undefined && value > max) {
        issues.push({ path, message: `Number must be less than or equal to ${max}` });
        return false;
      }
      if (gt !== undefined && value <= gt) {
        issues.push({ path, message: `Number must be greater than ${gt}` });
        return false;
      }
      if (lt !== undefined && value >= lt) {
        issues.push({ path, message: `Number must be less than ${lt}` });
        return false;
      }
      return true;
    }
    case 'boolean':
      if (typeof value !== 'boolean') {
        issues.push({ path, message: `Expected boolean, received ${describeType(value)}` });
        return false;
      }
      return true;
    case 'null':
      if (value !== null) {
        issues.push({ path, message: `Expected null, received ${describeType(value)}` });
        return false;
      }
      return true;
    case 'array': {
      if (!Array.isArray(value)) {
        issues.push({ path, message: `Expected array, received ${describeType(value)}` });
        return false;
      }
      const min = finiteNum(schema.minItems);
      const max = finiteNum(schema.maxItems);
      if (min !== undefined && value.length < min) {
        issues.push({ path, message: `Array must contain at least ${min} element(s)` });
        return false;
      }
      if (max !== undefined && value.length > max) {
        issues.push({ path, message: `Array must contain at most ${max} element(s)` });
        return false;
      }
      if (isRecord(schema.items)) {
        let ok = true;
        for (let i = 0; i < value.length; i += 1) {
          if (!validateNode(schema.items, value[i], [...path, i], issues)) ok = false;
        }
        return ok;
      }
      return true;
    }
    case 'object':
      return validateObject(schema, value, path, issues);
    default:
      return true;
  }
}

function validateObject(
  schema: Schema,
  value: unknown,
  path: readonly (string | number)[],
  issues: JsonSchemaIssue[],
): boolean {
  if (!isRecord(value)) {
    issues.push({ path, message: `Expected object, received ${describeType(value)}` });
    return false;
  }
  let ok = true;
  const required = Array.isArray(schema.required) ? schema.required : [];
  for (const key of required) {
    if (typeof key === 'string' && (!Object.hasOwn(value, key) || value[key] === undefined)) {
      issues.push({ path: [...path, key], message: `Required field "${key}" is missing` });
      ok = false;
    }
  }
  const properties = isRecord(schema.properties) ? schema.properties : {};
  for (const [key, propSchema] of Object.entries(properties)) {
    if (!Object.hasOwn(value, key) || value[key] === undefined) continue;
    if (isRecord(propSchema)) {
      if (!validateNode(propSchema, value[key], [...path, key], issues)) ok = false;
    }
  }
  if (schema.additionalProperties === false) {
    for (const key of Object.keys(value)) {
      if (!Object.hasOwn(properties, key)) {
        issues.push({ path: [...path, key], message: `Unrecognized key "${key}" in object` });
        ok = false;
      }
    }
  } else if (isRecord(schema.additionalProperties)) {
    for (const key of Object.keys(value)) {
      if (Object.hasOwn(properties, key)) continue;
      if (!validateNode(schema.additionalProperties, value[key], [...path, key], issues)) ok = false;
    }
  }
  return ok;
}

function validateNode(
  schema: Schema,
  value: unknown,
  path: readonly (string | number)[],
  issues: JsonSchemaIssue[],
): boolean {
  if (schema.nullable === true && value === null) return true;

  let ok = true;

  if (schema.const !== undefined) {
    if (!isDeepStrictEqual(value, schema.const)) {
      issues.push({ path, message: `Expected literal ${JSON.stringify(schema.const)}` });
      ok = false;
    }
  }

  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    if (!schema.enum.some((candidate) => isDeepStrictEqual(value, candidate))) {
      issues.push({ path, message: `Invalid enum value. Expected one of ${schema.enum.map((v) => JSON.stringify(v)).join(', ')}` });
      ok = false;
    }
  }

  if (Array.isArray(schema.allOf)) {
    for (const branch of schema.allOf.filter(isRecord)) {
      if (!validateNode(branch, value, path, issues)) ok = false;
    }
  }

  if (Array.isArray(schema.anyOf)) {
    const options = schema.anyOf.filter(isRecord);
    if (options.length > 0 && !options.some((option) => validateNode(option, value, path, []))) {
      issues.push({ path, message: 'Value did not match any allowed schema variant' });
      ok = false;
    }
  }

  if (Array.isArray(schema.oneOf)) {
    const options = schema.oneOf.filter(isRecord);
    if (options.length > 0) {
      const matched = options.filter((option) => validateNode(option, value, path, [])).length;
      if (matched !== 1) {
        issues.push({ path, message: `Value must match exactly one schema variant (matched ${matched})` });
        ok = false;
      }
    }
  }

  if (Array.isArray(schema.type)) {
    const types = schema.type.filter((t): t is string => typeof t === 'string');
    if (types.length > 0 && !types.some((type) => validateType(type, schema, value, path, []))) {
      issues.push({ path, message: `Expected ${types.join(' | ')}, received ${describeType(value)}` });
      ok = false;
    }
  } else if (typeof schema.type === 'string') {
    if (!validateType(schema.type, schema, value, path, issues)) ok = false;
  } else if (isRecord(schema.properties) || schema.additionalProperties !== undefined || Array.isArray(schema.required)) {
    if (!validateObject(schema, value, path, issues)) ok = false;
  }

  return ok;
}

function describeType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

/** Validates a value against a JSON Schema without pulling `zod` into runtime memory. */
export function validateJsonSchema(
  schema: Record<string, unknown> | undefined,
  value: unknown,
): JsonSchemaValidationResult {
  if (!schema || !isRecord(schema)) {
    return isRecord(value)
      ? { success: true }
      : { success: false, issues: [{ path: [], message: `Expected object, received ${describeType(value)}` }] };
  }
  const issues: JsonSchemaIssue[] = [];
  const ok = validateNode(schema, value, [], issues);
  return ok ? { success: true } : { success: false, issues };
}

/**
 * The JSON Schema sent to the provider for a tool's input: the tool's own schema,
 * unchanged except that the root is always an object (`type: object`, `properties`).
 */
export function toolInputJsonSchema(schema: JsonSchema | undefined): Record<string, unknown> {
  if (!isRecord(schema)) return { type: 'object', properties: {} };
  const properties = isRecord(schema.properties) ? schema.properties : {};
  const required = Array.isArray(schema.required)
    ? schema.required.filter((item): item is string => typeof item === 'string')
    : undefined;
  return {
    ...schema,
    type: 'object',
    properties,
    ...(required && required.length > 0 ? { required } : {}),
  };
}
