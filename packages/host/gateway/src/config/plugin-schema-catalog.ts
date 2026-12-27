import { realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  createConfigDocument,
  HOST_CONFIG_KEYS,
  readApplicationPluginDeclaration,
  HOST_CONFIG_SCHEMA,
  ManifestValidationError,
  NodePackageResolver,
  PackageResolutionError,
  type ChildPluginReference,
  type ResolvedPackage,
} from '@zhin.js/runtime/config';
import type { RuntimeConfigDocument } from '@zhin.js/kernel';
import { findConfigFile } from '../project/config-file.js';
import { isConsoleSchemaJson, jsonSchemaToConsoleSchema } from './console-schema.js';

const HOST_CONFIG_KEY_SET = new Set<string>(HOST_CONFIG_KEYS);

/** Resolves schemas using the same package roots and declarations as Runtime. */
export class PluginSchemaCatalog {
  readonly #projectRoot: string;
  readonly #declarations?: () => ReadonlyMap<string, Readonly<Record<string, unknown>>> | Promise<ReadonlyMap<string, Readonly<Record<string, unknown>>>>;
  readonly #resolvePackages: () => Promise<NodePackageResolver>;

  constructor(
    projectRoot: string,
    declarations?: () => ReadonlyMap<string, Readonly<Record<string, unknown>>> | Promise<ReadonlyMap<string, Readonly<Record<string, unknown>>>>,
    resolvePackages?: () => Promise<NodePackageResolver>,
  ) {
    this.#projectRoot = projectRoot;
    this.#declarations = declarations;
    this.#resolvePackages = resolvePackages ?? (() => NodePackageResolver.create(this.#projectRoot));
  }

  async read(pluginName?: string, document?: RuntimeConfigDocument): Promise<unknown> {
    if (!pluginName) return null;
    return this.#read(pluginName, () => this.#resolvePackages(), await this.#declarations?.(), false, document);
  }

  async readJson(pluginName: string, document?: RuntimeConfigDocument): Promise<Readonly<Record<string, unknown>> | null> {
    return (await this.#read(pluginName, () => this.#resolvePackages(), await this.#declarations?.(), true, document)) as Readonly<Record<string, unknown>> | null;
  }

  /**
   * Raw JSON schemas for several keys sharing one resolver and one declaration read.
   * A key whose schema cannot be read maps to its `Error`, so callers can fail closed per key.
   */
  async readJsonMany(keys: Iterable<string>, document?: RuntimeConfigDocument)
    : Promise<ReadonlyMap<string, Readonly<Record<string, unknown>> | null | Error>> {
    const list = [...keys];
    let declarations: ReadonlyMap<string, Readonly<Record<string, unknown>>> | undefined;
    try { declarations = await this.#declarations?.(); }
    catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error));
      return new Map(list.map(key => [key, failure]));
    }
    let resolver: Promise<NodePackageResolver> | undefined;
    type Entry = readonly [string, Readonly<Record<string, unknown>> | null | Error];
    return new Map(await Promise.all(list.map(async (key): Promise<Entry> => {
      try {
        const schema = await this.#read(key, () => resolver ??= this.#resolvePackages(), declarations, true, document);
        return [key, schema as Readonly<Record<string, unknown>> | null];
      } catch (error) {
        return [key, error instanceof Error ? error : new Error(String(error))];
      }
    })));
  }

  /**
   * Form schema of an installed plugin package that no instance declares yet (ADR 0053 §2 step 4):
   * the package must be a production dependency (`dependencies` / `optionalDependencies`) of the
   * project and a Plugin package. Returns the declared-instance form shape plus `declared: false`,
   * `null` when such a package ships no `schema.json`, and `undefined` when `packageName` is not
   * such a package (declared, not a dependency, not installed, not a Plugin, or not a package name).
   */
  async readUndeclared(packageName: string, currentDocument?: RuntimeConfigDocument): Promise<Readonly<Record<string, unknown>> | null | undefined> {
    if (HOST_CONFIG_KEY_SET.has(packageName) || packageName === 'root'
      || !/^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*$/u.test(packageName)) return undefined;
    let target: ResolvedPackage | undefined;
    try {
      const packages = await this.#resolvePackages();
      const root = await packages.root(this.#projectRoot);
      const file = findConfigFile(this.#projectRoot);
      const document = currentDocument ?? (file ? (await createConfigDocument(join(this.#projectRoot, file)).read()).document : {});
      const declaration = readApplicationPluginDeclaration(document);
      if (declaration.version !== 2) return undefined;
      if (declaration.instances.some(item => item.instanceKey === packageName || item.package === packageName)) return undefined;
      const manifest = root.packageJson;
      if (!Object.hasOwn(manifest.dependencies ?? {}, packageName)
        && !Object.hasOwn(manifest.optionalDependencies ?? {}, packageName)) return undefined;
      try { target = await resolveReference(packages, root, { package: packageName, instanceKey: packageName }); }
      catch (error) {
        // A dependency without a Zhin manifest is a plain library, not an undeclared plugin.
        if (error instanceof ManifestValidationError) return undefined;
        throw error;
      }
      // A declaration through another reference (local path, alias) that resolves to the same
      // package root already declares this package.
      for (const item of declaration.instances) {
        const declared = await resolveReference(packages, root, item).catch(() => undefined);
        if (declared && target && declared.root === target.root) return undefined;
      }
    } catch (error) {
      throw new Error(`Cannot resolve schema for ${packageName}: invalid or unavailable Plugin manifest`, { cause: error });
    }
    if (!target) return undefined;
    const schema = (await this.#declarations?.())?.get(target.root) ?? await readOwnSchema(target.root, packageName, true);
    if (!schema) return null;
    assertSchemaStructure(schema, `config declaration for ${packageName}`);
    const form = jsonSchemaToConsoleSchema(schema);
    return form ? Object.freeze({ ...form, declared: false }) : null;
  }

  async readAll(keys: Iterable<string>, document?: RuntimeConfigDocument): Promise<Record<string, unknown>> {
    let resolver: Promise<NodePackageResolver> | undefined;
    const declarations = await this.#declarations?.();
    if (!document) {
      const file = findConfigFile(this.#projectRoot);
      if (file) document = (await createConfigDocument(join(this.#projectRoot, file)).read()).document;
    }
    const entries = await Promise.all([...keys].map(async (key) => [
      key,
      await this.#read(key, () => resolver ??= this.#resolvePackages(), declarations, false, document),
    ] as const));
    return Object.fromEntries(entries.filter((entry): entry is readonly [string, unknown] =>
      entry[1] != null));
  }

  /**
   * Instance keys of the child Plugins a declared Plugin package lists (`package.json#zhin.plugins`).
   * Their config blocks nest inside the parent's block, and Runtime composition adds them to the
   * parent's schema, so offline validation of the parent block must accept them as well.
   */
  async readChildInstanceKeys(pluginName: string, document?: RuntimeConfigDocument): Promise<readonly string[]> {
    if (HOST_CONFIG_KEY_SET.has(pluginName)) return [];
    if (!/^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*$/u.test(pluginName)
      && !pluginName.split('/').every((key) => /^[a-z0-9][a-z0-9-]*$/u.test(key))) return [];
    const target = await this.#resolveDeclared(pluginName, () => this.#resolvePackages(), document);
    const manifest = target?.packageJson.zhin;
    return manifest?.type === 'plugin' ? manifest.plugins.map(reference => reference.instanceKey) : [];
  }

  async #read(
    pluginName: string,
    resolver: () => Promise<NodePackageResolver>,
    declarations?: ReadonlyMap<string, Readonly<Record<string, unknown>>>,
    rawSchema = false,
    currentDocument?: RuntimeConfigDocument,
  ): Promise<unknown> {
    if (HOST_CONFIG_KEY_SET.has(pluginName)) {
      // Host sections share the Runtime schema and its local definition scope.
      // This is only a display projection; Runtime remains the config validator.
      const raw = pluginName === 'plugin'
        // Keyed by package root, which keeps Windows short names (see NodePackageResolver).
        ? declarations?.get(realpathSync(this.#projectRoot)) ?? await readOwnSchema(this.#projectRoot, 'plugin', !rawSchema)
        : HOST_CONFIG_SCHEMA.properties[pluginName as keyof typeof HOST_CONFIG_SCHEMA.properties];
      if (rawSchema) return raw && pluginName !== 'plugin'
        ? { ...raw, $defs: HOST_CONFIG_SCHEMA.$defs } : raw ?? null;
      if (raw && pluginName === 'plugin') assertSchemaStructure(raw, 'config declaration for plugin');
      return jsonSchemaToConsoleSchema(raw && pluginName !== 'plugin' ? { ...raw, $defs: HOST_CONFIG_SCHEMA.$defs } : raw);
    }
    if (!/^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*$/u.test(pluginName)
      && !pluginName.split('/').every((key) => /^[a-z0-9][a-z0-9-]*$/u.test(key))) {
      return null;
    }
    const target = await this.#resolveDeclared(pluginName, resolver, currentDocument);
    if (!target) return null;
    const schema = declarations?.get(target.root) ?? await readOwnSchema(target.root, pluginName, !rawSchema);
    if (rawSchema) return schema;
    if (schema) assertSchemaStructure(schema, `config declaration for ${pluginName}`);
    return jsonSchemaToConsoleSchema(schema);
  }

  /** The package a declared instance key (or a package name with one instance) resolves to, as in Runtime. */
  async #resolveDeclared(
    pluginName: string,
    resolver: () => Promise<NodePackageResolver>,
    currentDocument?: RuntimeConfigDocument,
  ): Promise<ResolvedPackage | undefined> {
    let target: ResolvedPackage | undefined;
    try {
      const packages = await resolver();
      const root = await packages.root(this.#projectRoot);
      const file = findConfigFile(this.#projectRoot);
      const document = currentDocument ?? (file ? (await createConfigDocument(join(this.#projectRoot, file)).read()).document : {});
      const declaration = readApplicationPluginDeclaration(document);
      if (declaration.version === 2) {
        const name = pluginName.startsWith('root/') ? pluginName.slice(5) : pluginName;
        const exact = declaration.instances.find(item => item.instanceKey === name);
        const matches = exact ? [exact] : declaration.instances.filter(item => item.package === pluginName);
        if (matches.length > 1) throw new Error('此包存在多个插件实例，请使用精确 instanceKey');
        if (matches[0]) target = await resolveReference(packages, root, matches[0]);
        else if (pluginName === 'root') target = root;
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes('多个插件实例')) throw error;
      throw new Error(`Cannot resolve schema for ${pluginName}: invalid or unavailable Plugin manifest`, { cause: error });
    }
    return target;
  }
}

async function resolveReference(
  resolver: NodePackageResolver,
  owner: ResolvedPackage,
  reference: ChildPluginReference,
): Promise<ResolvedPackage | undefined> {
  try {
    const pkg = await resolver.resolve(reference.package, owner);
    return pkg.packageJson.zhin.type === 'plugin' ? pkg : undefined;
  } catch (error) {
    if (error instanceof PackageResolutionError) return undefined;
    throw error;
  }
}

/** Missing schemas have no form; malformed schemas must not masquerade as missing. */
async function readOwnSchema(root: string, name: string, forForm = true): Promise<Record<string, unknown> | null> {
  let text: string;
  try {
    text = await readFile(join(root, 'schema.json'), 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
    throw new Error(`Cannot read schema.json for ${name}`, { cause: error });
  }
  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch {
    throw new Error(`Invalid JSON in schema.json for ${name}`);
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`schema.json for ${name} must contain a JSON Schema object`);
  }
  const schema = value as Record<string, unknown>;
  if (schema.type !== undefined && schema.type !== 'object') {
    throw new Error(`schema.json for ${name} root schema type must be object`);
  }
  if (schema.properties !== undefined
    && (!schema.properties || typeof schema.properties !== 'object' || Array.isArray(schema.properties))) {
    throw new Error(`schema.json for ${name} properties must be an object`);
  }
  if (forForm) assertSchemaStructure(schema, `schema.json for ${name}`);
  return schema;
}

/** Reject malformed child definitions before the form converter can silently omit them. */
function assertSchemaStructure(value: unknown, location: string): void {
  if (typeof value === 'boolean') return;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${location} must contain a supported schema object`);
  }
  const schema = value as Record<string, unknown>;
  if (schema.$ref !== undefined && typeof schema.$ref !== 'string') throw new Error(`${location}.$ref must be a string`);
  if (schema.type !== undefined && !(typeof schema.type === 'string' || Array.isArray(schema.type) && schema.type.every(type => typeof type === 'string'))) throw new Error(`${location}.type must be a string or string array`);
  if (schema.required !== undefined) {
    const nativeFlag = typeof schema.required === 'boolean' && isConsoleSchemaJson(schema);
    if (!nativeFlag && (!Array.isArray(schema.required)
      || !schema.required.every((key) => typeof key === 'string')
      || new Set(schema.required).size !== schema.required.length)) {
      throw new Error(`${location}.required must be a unique string array or a native Schema boolean`);
    }
  }
  for (const key of ['properties', '$defs', 'definitions', 'object', 'patternProperties', 'dependentSchemas']) {
    const children = schema[key];
    if (children === undefined) continue;
    if (!children || typeof children !== 'object' || Array.isArray(children)) {
      throw new Error(`${location}.${key} must be an object`);
    }
    for (const [name, child] of Object.entries(children)) {
      assertSchemaStructure(child, `${location}.${key}.${name}`);
    }
  }
  for (const key of ['items', 'inner', 'additionalProperties', 'additional', 'additionalItems', 'contains', 'not', 'if', 'then', 'else']) {
    const child = schema[key];
    if (child === undefined || (key === 'additionalProperties' && typeof child === 'boolean')) continue;
    if (key === 'items' && Array.isArray(child)) {
      child.forEach((item, index) => assertSchemaStructure(item, `${location}.items[${index}]`));
      continue;
    }
    assertSchemaStructure(child, `${location}.${key}`);
  }
  for (const key of ['list', 'anyOf', 'oneOf', 'allOf', 'prefixItems']) {
    const children = schema[key];
    if (children === undefined) continue;
    if (!Array.isArray(children) || ['anyOf', 'oneOf', 'allOf'].includes(key) && children.length === 0) throw new Error(`${location}.${key} must be a non-empty schema array`);
    children.forEach((child, index) => assertSchemaStructure(child, `${location}.${key}[${index}]`));
  }
}
