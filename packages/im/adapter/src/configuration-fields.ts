import { AdapterManagementError } from './adapter-types.js';

/** Configuration paths come from each Adapter's explicit field declarations. */
export function readConfigurationPath(config: Readonly<Record<string, unknown>>, field: string): unknown {
  let value: unknown = config;
  for (const part of field.split('.')) {
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, part)) return undefined;
    value = (value as Record<string, unknown>)[part];
  }
  return value;
}

const UNSAFE_PATH_SEGMENTS = new Set(['__proto__', 'prototype', 'constructor']);

function isUnsafePathSegment(part: string): boolean {
  return !part || UNSAFE_PATH_SEGMENTS.has(part);
}

/** Define an own data property so the write never reaches a prototype setter (e.g. `__proto__`). */
function defineOwnProperty(target: Record<string, unknown>, key: string, value: unknown): void {
  if (isUnsafePathSegment(key)) {
    throw new AdapterManagementError('invalid_configuration', 'Invalid declared configuration path');
  }
  Object.defineProperty(target, key, { value, writable: true, enumerable: true, configurable: true });
}

export function writeConfigurationPath(config: Record<string, unknown>, field: string, value: unknown): void {
  const parts = field.split('.');
  if (parts.some(isUnsafePathSegment)) {
    throw new AdapterManagementError('invalid_configuration', 'Invalid declared configuration path');
  }
  let current = config;
  for (const part of parts.slice(0, -1)) {
    const previous = Object.hasOwn(current, part) ? current[part] : undefined;
    if (!previous || typeof previous !== 'object' || Array.isArray(previous)) defineOwnProperty(current, part, {});
    current = current[part] as Record<string, unknown>;
  }
  const last = parts.at(-1);
  if (last !== undefined) defineOwnProperty(current, last, value);
}

export function deleteConfigurationPath(config: Record<string, unknown>, field: string): void {
  const parts = field.split('.');
  if (parts.some(isUnsafePathSegment)) {
    throw new AdapterManagementError('invalid_configuration', 'Invalid declared configuration path');
  }
  let current: unknown = config;
  for (const part of parts.slice(0, -1)) {
    if (!current || typeof current !== 'object' || Array.isArray(current) || !Object.hasOwn(current, part)) return;
    current = (current as Record<string, unknown>)[part];
  }
  const last = parts.at(-1);
  if (last !== undefined && current && typeof current === 'object' && !Array.isArray(current)) {
    delete (current as Record<string, unknown>)[last];
  }
}
