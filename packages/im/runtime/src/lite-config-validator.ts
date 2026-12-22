/**
 * Zero-dependency JSON Schema validator with `useDefaults: true` semantics for Zhin
 * host & plugin configuration schemas. Falls back to lazy Ajv2020 only when a schema
 * uses exotic keywords outside the supported subset.
 */
import type { ErrorObject } from 'ajv/dist/2020.js';

export type LiteConfigSchema = Readonly<Record<string, unknown>>;

const SUPPORTED_KEYWORDS = new Set([
  '$schema', '$id', '$defs', 'definitions', '$ref', '$comment',
  'title', 'description', 'default', 'examples', 'readOnly', 'writeOnly', 'deprecated',
  'type', 'const', 'enum',
  'properties', 'required', 'additionalProperties',
  'items', 'minItems', 'maxItems', 'uniqueItems',
  'minLength', 'maxLength', 'pattern',
  'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf',
  'allOf', 'anyOf', 'oneOf', 'not', 'if', 'then', 'else',
  // Zhin UI/annotation metadata keywords
  'x-descriptionZh', 'x-i18n', 'x-keyPlaceholder', 'x-zhin-config', 'x-zhin-secret',
  'label', 'en', 'enumLabels', 'options', 'secret', 'security', 'value',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** The schemas directly inside `schema` (not the targets of its `$ref`). */
function subschemas(schema: Record<string, unknown>): unknown[] {
  const found: unknown[] = [];
  for (const [key, val] of Object.entries(schema)) {
    if (key === 'properties' || key === '$defs' || key === 'definitions') {
      if (isRecord(val)) found.push(...Object.values(val));
    } else if (key === 'additionalProperties' || key === 'items' || key === 'not'
      || key === 'if' || key === 'then' || key === 'else') {
      found.push(val);
    } else if ((key === 'allOf' || key === 'anyOf' || key === 'oneOf') && Array.isArray(val)) {
      found.push(...val as unknown[]);
    }
  }
  return found;
}

function someSchema(schema: unknown, test: (schema: Record<string, unknown>) => boolean): boolean {
  return isRecord(schema) && (test(schema) || subschemas(schema).some((sub) => someSchema(sub, test)));
}

/**
 * Keywords this validator left to Ajv at first. Documents with them keep Ajv's evaluation order (sibling
 * defaults come after composition); all others keep the order this validator always had for them.
 */
function needsAjvOrder(schema: Record<string, unknown>): boolean {
  return schema.if !== undefined || schema.multipleOf !== undefined;
}

/** Whether `test` holds for `schema` or any schema it contains or refers to. */
function reaches(root: LiteConfigSchema, schema: unknown, test: (schema: Record<string, unknown>) => boolean, seen = new Set<unknown>()): boolean {
  if (!isRecord(schema) || seen.has(schema)) return false;
  seen.add(schema);
  const scope = typeof schema.$id === 'string' ? schema : root;
  return test(schema)
    || (typeof schema.$ref === 'string' && reaches(scope, resolvePointer(scope, schema.$ref), test, seen))
    || subschemas(schema).some((sub) => reaches(scope, sub, test, seen));
}

/** Schemas Ajv refuses or fills in differently: broken references, defaults in branches that only test. */
function hasAjvOnlyParts(root: LiteConfigSchema, schema: unknown): boolean {
  if (!isRecord(schema)) return false;
  const scope = typeof schema.$id === 'string' ? schema : root;
  if (typeof schema.$ref === 'string' && resolvePointer(scope, schema.$ref) === undefined) return true;
  const tests = [schema.if, schema.not, ...[schema.anyOf, schema.oneOf].flatMap((list) => (Array.isArray(list) ? list as unknown[] : []))];
  return tests.some((branch) => reaches(scope, branch, (sub) => sub.default !== undefined))
    || subschemas(schema).some((sub) => hasAjvOnlyParts(scope, sub));
}

/** Returns true if the zero-dep validator can stand in for Ajv on this schema document. */
export function canValidateNatively(schema: unknown): boolean {
  if (!usesSupportedKeywords(schema)) return false;
  return !someSchema(schema, needsAjvOrder) || !hasAjvOnlyParts(schema as LiteConfigSchema, schema);
}

/** Returns true if the schema tree uses only keywords supported by the zero-dep validator. */
function usesSupportedKeywords(schema: unknown): boolean {
  if (typeof schema === 'boolean') return true;
  if (!isRecord(schema)) return false;
  // Ajv's strict mode reports a conditional that can never apply; leave that report to Ajv.
  const conditional = schema.then !== undefined || schema.else !== undefined;
  if ((schema.if !== undefined) !== conditional) return false;
  // Ajv reports a meaningless divisor at compile time.
  if (schema.multipleOf !== undefined
    && !(typeof schema.multipleOf === 'number' && Number.isFinite(schema.multipleOf) && schema.multipleOf > 0)) return false;
  for (const [key, val] of Object.entries(schema)) {
    if (!SUPPORTED_KEYWORDS.has(key)) return false;
    if (key === '$ref' && (typeof val !== 'string' || !val.startsWith('#/'))) return false;
    if ((key === 'allOf' || key === 'anyOf' || key === 'oneOf') && !Array.isArray(val)) return false;
  }
  return subschemas(schema).every(usesSupportedKeywords);
}

function escapePointer(segment: string): string {
  return segment.replace(/~/g, '~0').replace(/\//g, '~1');
}

function resolvePointer(root: LiteConfigSchema, ref: string): unknown {
  const parts = ref.slice(2).split('/').map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~'));
  let cur: unknown = root;
  for (const part of parts) {
    if (!isRecord(cur) || !Object.hasOwn(cur, part)) return undefined;
    cur = cur[part];
  }
  return cur;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  }
  const ka = Object.keys(a as Record<string, unknown>);
  const kb = Object.keys(b as Record<string, unknown>);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.hasOwn(b as Record<string, unknown>, k) && deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

function matchesType(value: unknown, type: string): boolean {
  switch (type) {
    case 'null': return value === null;
    case 'boolean': return typeof value === 'boolean';
    case 'string': return typeof value === 'string';
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'integer': return typeof value === 'number' && Number.isInteger(value);
    case 'array': return Array.isArray(value);
    case 'object': return isRecord(value);
    default: return true;
  }
}

function makeError(instancePath: string, keyword: string, message: string, params: Record<string, unknown> = {}): ErrorObject {
  return { instancePath, schemaPath: `#/${keyword}`, keyword, params, message };
}

function validateNode(
  root: LiteConfigSchema,
  schema: unknown,
  value: unknown,
  path: string,
  errors: ErrorObject[],
  applyDefaults: boolean,
  ajvOrder: boolean,
): void {
  if (schema === false) {
    errors.push(makeError(path, 'false schema', 'boolean schema is false'));
    return;
  }
  if (schema === true || !isRecord(schema)) return;
  const scope = typeof schema.$id === 'string' ? schema : root;

  if (typeof schema.$ref === 'string') {
    const target = resolvePointer(scope, schema.$ref);
    if (target === undefined) {
      errors.push(makeError(path, '$ref', `cannot resolve reference "${schema.$ref}"`, { ref: schema.$ref }));
    } else {
      validateNode(scope, target, value, path, errors, applyDefaults, ajvOrder);
    }
  }

  if (schema.const !== undefined && !deepEqual(value, schema.const)) {
    errors.push(makeError(path, 'const', 'must be equal to constant', { allowedValue: schema.const }));
  }

  if (Array.isArray(schema.enum) && !schema.enum.some((item) => deepEqual(value, item))) {
    errors.push(makeError(path, 'enum', 'must be equal to one of the allowed values', { allowedValues: schema.enum }));
  }

  if (schema.type !== undefined) {
    const allowed = Array.isArray(schema.type) ? (schema.type as string[]) : [String(schema.type)];
    if (!allowed.some((t) => matchesType(value, t))) {
      errors.push(makeError(path, 'type', `must be ${allowed.join(',')}`, { type: schema.type }));
      return;
    }
  }

  // Ajv applies the defaults of `properties` / `items` only after these keywords.
  if (ajvOrder) validateComposition(scope, schema, value, path, errors, applyDefaults, ajvOrder);

  if (typeof value === 'string') {
    const cpLength = typeof schema.minLength === 'number' || typeof schema.maxLength === 'number'
      ? [...value].length
      : value.length;
    if (typeof schema.minLength === 'number' && cpLength < schema.minLength) {
      errors.push(makeError(path, 'minLength', `must NOT have fewer than ${schema.minLength} characters`, { limit: schema.minLength }));
    }
    if (typeof schema.maxLength === 'number' && cpLength > schema.maxLength) {
      errors.push(makeError(path, 'maxLength', `must NOT have more than ${schema.maxLength} characters`, { limit: schema.maxLength }));
    }
    if (typeof schema.pattern === 'string') {
      try {
        if (!new RegExp(schema.pattern, 'u').test(value)) {
          errors.push(makeError(path, 'pattern', `must match pattern "${schema.pattern}"`, { pattern: schema.pattern }));
        }
      } catch {
        if (!new RegExp(schema.pattern).test(value)) {
          errors.push(makeError(path, 'pattern', `must match pattern "${schema.pattern}"`, { pattern: schema.pattern }));
        }
      }
    }
  }

  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) {
      errors.push(makeError(path, 'minimum', `must be >= ${schema.minimum}`, { comparison: '>=', limit: schema.minimum }));
    }
    if (typeof schema.maximum === 'number' && value > schema.maximum) {
      errors.push(makeError(path, 'maximum', `must be <= ${schema.maximum}`, { comparison: '<=', limit: schema.maximum }));
    }
    if (typeof schema.exclusiveMinimum === 'number' && value <= schema.exclusiveMinimum) {
      errors.push(makeError(path, 'exclusiveMinimum', `must be > ${schema.exclusiveMinimum}`, { comparison: '>', limit: schema.exclusiveMinimum }));
    }
    if (typeof schema.exclusiveMaximum === 'number' && value >= schema.exclusiveMaximum) {
      errors.push(makeError(path, 'exclusiveMaximum', `must be < ${schema.exclusiveMaximum}`, { comparison: '<', limit: schema.exclusiveMaximum }));
    }
    if (typeof schema.multipleOf === 'number' && !Number.isInteger(value / schema.multipleOf)) {
      errors.push(makeError(path, 'multipleOf', `must be multiple of ${schema.multipleOf}`, { multipleOf: schema.multipleOf }));
    }
  }

  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) {
      errors.push(makeError(path, 'minItems', `must NOT have fewer than ${schema.minItems} items`, { limit: schema.minItems }));
    }
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) {
      errors.push(makeError(path, 'maxItems', `must NOT have more than ${schema.maxItems} items`, { limit: schema.maxItems }));
    }
    if (schema.uniqueItems === true) {
      for (let i = 0; i < value.length; i += 1) {
        for (let j = i + 1; j < value.length; j += 1) {
          if (deepEqual(value[i], value[j])) {
            errors.push(makeError(path, 'uniqueItems', `must NOT have duplicate items (items ## ${j} and ${i} are identical)`, { i, j }));
            break;
          }
        }
      }
    }
    if (schema.items !== undefined) {
      for (let i = 0; i < value.length; i += 1) {
        validateNode(scope, schema.items, value[i], `${path}/${i}`, errors, applyDefaults, ajvOrder);
      }
    }
  }

  if (isRecord(value)) {
    const props = isRecord(schema.properties) ? schema.properties : undefined;
    if (props && applyDefaults) {
      for (const [key, propSchema] of Object.entries(props)) {
        if ((!Object.hasOwn(value, key) || value[key] === undefined) && isRecord(propSchema) && propSchema.default !== undefined) {
          value[key] = structuredClone(propSchema.default);
        }
      }
    }
    if (Array.isArray(schema.required)) {
      for (const reqKey of schema.required) {
        if (typeof reqKey === 'string' && (!Object.hasOwn(value, reqKey) || value[reqKey] === undefined)) {
          errors.push(makeError(path, 'required', `must have required property '${reqKey}'`, { missingProperty: reqKey }));
        }
      }
    }
    if (props) {
      for (const [key, propSchema] of Object.entries(props)) {
        if (Object.hasOwn(value, key) && value[key] !== undefined) {
          validateNode(scope, propSchema, value[key], `${path}/${escapePointer(key)}`, errors, applyDefaults, ajvOrder);
        }
      }
    }
    if (schema.additionalProperties !== undefined && schema.additionalProperties !== true) {
      for (const key of Object.keys(value)) {
        if (props && Object.hasOwn(props, key)) continue;
        if (schema.additionalProperties === false) {
          errors.push(makeError(path, 'additionalProperties', 'must NOT have additional properties', { additionalProperty: key }));
        } else {
          validateNode(scope, schema.additionalProperties, value[key], `${path}/${escapePointer(key)}`, errors, applyDefaults, ajvOrder);
        }
      }
    }
  }

  if (!ajvOrder) validateComposition(scope, schema, value, path, errors, applyDefaults, ajvOrder);
}

/** Ajv's order is `not`, `anyOf`, `oneOf`, `allOf`, `if`; the native one swaps `not` and `allOf`. */
function validateComposition(
  scope: LiteConfigSchema,
  schema: Record<string, unknown>,
  value: unknown,
  path: string,
  errors: ErrorObject[],
  applyDefaults: boolean,
  ajvOrder: boolean,
): void {
  const validateAllOf = (): void => {
    if (Array.isArray(schema.allOf)) {
      for (const branch of schema.allOf) {
        validateNode(scope, branch, value, path, errors, applyDefaults, ajvOrder);
      }
    }
  };
  const validateNot = (): void => {
    if (schema.not !== undefined) {
      const notErrors: ErrorObject[] = [];
      validateNode(scope, schema.not, value, path, notErrors, false, ajvOrder);
      if (notErrors.length === 0) {
        errors.push(makeError(path, 'not', 'must NOT be valid'));
      }
    }
  };
  // `allOf` can add defaults, so its place decides what the other keywords see.
  if (ajvOrder) validateNot();
  else validateAllOf();

  // A failed anyOf / oneOf also reports why each branch failed; the summary alone names no cause.
  for (const [keyword, message] of [
    ['anyOf', 'must match a schema in anyOf'],
    ['oneOf', 'must match exactly one schema in oneOf'],
  ] as const) {
    const branches = schema[keyword];
    if (!Array.isArray(branches)) continue;
    const reasons: ErrorObject[] = [];
    const matches: number[] = [];
    for (const [index, branch] of (branches as unknown[]).entries()) {
      const branchErrors: ErrorObject[] = [];
      validateNode(scope, branch, value, path, branchErrors, false, ajvOrder);
      if (branchErrors.length === 0) matches.push(index);
      reasons.push(...branchErrors);
    }
    if (keyword === 'anyOf' ? matches.length > 0 : matches.length === 1) continue;
    const params = keyword === 'oneOf' ? { passingSchemas: matches.length > 0 ? matches.slice(0, 2) : null } : {};
    errors.push(...reasons, makeError(path, keyword, message, params));
  }

  if (ajvOrder) validateAllOf();
  else validateNot();

  if (schema.if !== undefined) {
    const ifErrors: ErrorObject[] = [];
    validateNode(scope, schema.if, value, path, ifErrors, false, ajvOrder);
    const clause = ifErrors.length === 0 ? 'then' : 'else';
    if (schema[clause] !== undefined) {
      const before = errors.length;
      validateNode(scope, schema[clause], value, path, errors, applyDefaults, ajvOrder);
      if (errors.length > before) {
        errors.push(makeError(path, 'if', `must match "${clause}" schema`, { failingKeyword: clause }));
      }
    }
  }
}

/** Validates `data` in-place (applying defaults) against `schema` with zero external dependencies. */
export function validateConfigNatively(schema: LiteConfigSchema, data: unknown): ErrorObject[] {
  const errors: ErrorObject[] = [];
  const ajvOrder = someSchema(schema, needsAjvOrder);
  validateNode(schema, schema, data, '', errors, true, ajvOrder);
  return errors;
}
