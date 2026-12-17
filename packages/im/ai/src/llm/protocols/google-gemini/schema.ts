import { asRecord } from "../shared.js";

const GEMINI_STRIPPED_SCHEMA_KEYS = new Set([
  '$schema',
  '$defs',
  'definitions',
  '$ref',
  'additionalProperties',
  'title',
  'default',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'allOf',
  'examples',
  '$id',
  '$comment',
  'propertyNames',
  'const',
]);

function resolveLocalSchemaRef(root: unknown, ref: string): Record<string, unknown> | undefined {
  if (ref === '#' && root && typeof root === 'object' && !Array.isArray(root)) {
    return root as Record<string, unknown>;
  }
  if (!ref.startsWith('#/') || !root || typeof root !== 'object') return undefined;
  const segments = ref.slice(2).split('/').map((seg) => {
    const unescaped = seg.replace(/~1/g, '/').replace(/~0/g, '~');
    try {
      return decodeURIComponent(unescaped);
    } catch {
      return unescaped;
    }
  });
  let current: unknown = root;
  for (const segment of segments) {
    if (!current || typeof current !== 'object' || Array.isArray(current)) return undefined;
    if (!Object.hasOwn(current, segment)) return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return asRecord(current);
}

function sanitizeSchemaNodeForGemini(
  schema: unknown,
  root: unknown,
  visitedRefs: ReadonlySet<string>,
): unknown {
  if (!schema || typeof schema !== 'object') return schema;
  if (Array.isArray(schema)) return schema.map((item) => sanitizeSchemaNodeForGemini(item, root, visitedRefs));

  let src = schema as Record<string, unknown>;
  const activeVisited = visitedRefs;

  if (typeof src.$ref === 'string') {
    const ref = src.$ref;
    const target = resolveLocalSchemaRef(root, ref);
    if (!visitedRefs.has(ref) && target) {
      const nextVisited = new Set(visitedRefs);
      nextVisited.add(ref);
      const { $ref: _ignoredRef, ...siblings } = src;
      return sanitizeSchemaNodeForGemini({ ...target, ...siblings }, root, nextVisited);
    }
    const { $ref: _droppedRef, ...rest } = src;
    if (visitedRefs.has(ref) && target && typeof target.type === 'string' && target.type !== 'array') {
      src = { type: target.type, ...rest };
    } else {
      src = rest;
    }
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(src)) {
    if (GEMINI_STRIPPED_SCHEMA_KEYS.has(k)) continue;
    if (k === 'properties' && v && typeof v === 'object' && !Array.isArray(v)) {
      const props: Record<string, unknown> = {};
      for (const [pk, pv] of Object.entries(v as Record<string, unknown>)) {
        props[pk] = sanitizeSchemaNodeForGemini(pv, root, activeVisited);
      }
      out.properties = props;
      continue;
    }
    out[k] = sanitizeSchemaNodeForGemini(v, root, activeVisited);
  }
  if (src.const !== undefined) {
    out.enum = [src.const];
    if (!out.type) {
      const constType = typeof src.const;
      if (constType === 'string' || constType === 'number' || constType === 'boolean') {
        out.type = constType;
      } else if (src.const === null) {
        out.type = 'string';
        out.nullable = true;
      }
    }
  }
  for (const key of ['anyOf', 'oneOf'] as const) {
    if (Array.isArray(out[key])) {
      const branches = out[key] as unknown[];
      const nonNull = branches.filter((b) => !(b && typeof b === 'object' && (b as Record<string, unknown>).type === 'null'));
      if (nonNull.length < branches.length && nonNull.length === 1 && nonNull[0] && typeof nonNull[0] === 'object') {
        delete out[key];
        Object.assign(out, nonNull[0] as Record<string, unknown>);
        out.nullable = true;
      }
    }
  }
  if (Array.isArray(out.type)) {
    const originalLength = out.type.length;
    const nonNull = out.type.filter((t) => t !== 'null');
    out.type = nonNull[0] ?? 'string';
    if (nonNull.length < originalLength) out.nullable = true;
  }
  if (
    (out.type === 'object' || out.type === 'OBJECT')
    && (!out.properties
      || (typeof out.properties === 'object'
        && !Array.isArray(out.properties)
        && Object.keys(out.properties).length === 0))
  ) {
    delete out.properties;
    delete out.required;
  }
  if (Array.isArray(out.required) && out.required.length === 0) {
    delete out.required;
  }
  if (!out.type && !out.anyOf && !out.oneOf && !out.enum && !out.properties) {
    out.type = 'string';
  }
  return out;
}

export function sanitizeSchemaForGemini(schema: unknown): unknown {
  return sanitizeSchemaNodeForGemini(schema, schema, new Set());
}
