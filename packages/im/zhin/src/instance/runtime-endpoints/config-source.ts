import {
  AdapterManagementError,
  configurationLeafPaths,
  hasEnvironmentReference,
  type EndpointConfigClearResult,
  type EndpointConfigSource,
  type EndpointSecretResolver,
} from '@zhin.js/adapter';
import type { ConsoleConfigPatchOperation, ConsoleConfigProjectPatchResult } from '@zhin.js/console-protocol';
import { environmentReferencesIn, readPluginConfigurationMap, type PluginId, type RuntimeSnapshot } from '@zhin.js/plugin-runtime';
import { getLogger } from '@zhin.js/logger';
import { isSecretConfigKey, parsePluginConfigSchema, type JsonSchema } from '@zhin.js/runtime';

/** Configuration file reads/writes the instance already owns (RuntimeConfigDocument + ConsoleConfigurationStore). */
export interface EndpointConfigSourceOptions {
  /** Stored (unexpanded) configuration document and its revision. */
  readonly read: () => Promise<Readonly<{ document: Readonly<Record<string, unknown>>; revision: string }>>;
  /** The current generation's snapshot (plugin tree: instance key and config schema per owner). */
  readonly snapshot: () => RuntimeSnapshot;
  /** Revision-checked, validated project write (`ConsoleConfigurationStore.patchProject`). */
  readonly patch: (request: Readonly<{ expectedRevision: string;
    patches: readonly ConsoleConfigPatchOperation[] }>) => Promise<ConsoleConfigProjectPatchResult>;
  /**
   * ADR 0069: backs up `zhin.config.yml` before clearing imported `endpoints` (e.g. into
   * `.zhin/backups/endpoint-import-<timestamp>/`). If the filesystem is read-only and backup
   * fails, clearing is skipped so `zhin.config.yml` is never mutated without a backup.
   */
  readonly backup?: () => Promise<string | undefined>;
  /** Warning sink for read-only fallback when clearing imported `endpoints` is skipped. */
  readonly warn?: (message: string) => void;
  /** Expands `${VAR}` against the current environment (missing → empty). */
  readonly expand: (value: string) => string;
  /**
   * Strict expansion (`undefined` when a variable is unset): in-process comparison of a file
   * reference with a saved value during write-back / drift. Without it such fields stay unverified.
   */
  readonly expandStrict?: (value: string) => string | undefined;
}

function instanceOf(snapshot: RuntimeSnapshot, owner: PluginId): Readonly<{ instanceKey: string; schema?: JsonSchema }> | undefined {
  const node = snapshot.tree.get(owner);
  // Only top-level plugin instances have a `<instanceKey>:` block in the configuration file.
  if (!node || node.parent !== snapshot.root) return undefined;
  return { instanceKey: node.instanceKey, ...(node.configSchema ? { schema: node.configSchema as JsonSchema } : {}) };
}

/**
 * `zhin.config.yml` port of the Adapter accounts (#1250). Reads return the stored block with
 * schema defaults applied (so defaulted fields compare equal to the startup seed) and every
 * `${VAR}` left unexpanded; writes replace `<instance>.endpoints` through the Console
 * configuration store (revision CAS, schema validation, application).
 */
export function createEndpointConfigSource(options: EndpointConfigSourceOptions): EndpointConfigSource {
  return Object.freeze({
    async read(owner: PluginId, signal?: AbortSignal) {
      const { document, revision } = await options.read();
      signal?.throwIfAborted();
      const instance = instanceOf(options.snapshot(), owner);
      if (!instance) return Object.freeze({ config: undefined, revision });
      const stored = readPluginConfigurationMap(document)[instance.instanceKey];
      const block = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored as Readonly<Record<string, unknown>> : undefined;
      let config = block;
      if (instance.schema) {
        try {
          const parsed = parsePluginConfigSchema(instance.schema, block ?? {}).value;
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) config = parsed as Readonly<Record<string, unknown>>;
        } catch { /* defaults are a comparison aid only */ }
      }
      return Object.freeze({ config, revision });
    },
    async writeEndpoints(owner: PluginId, endpoints: readonly Readonly<Record<string, unknown>>[], expectedRevision: string, signal?: AbortSignal) {
      const instance = instanceOf(options.snapshot(), owner);
      if (!instance) throw new AdapterManagementError('unsupported', 'This plugin instance has no configuration block');
      signal?.throwIfAborted();
      const result = await options.patch({ expectedRevision,
        patches: [{ op: 'set', path: [instance.instanceKey, 'endpoints'], value: structuredClone(endpoints) }] });
      if (result.status === 'saved') {
        return Object.freeze({ revision: result.revision, missingEnv: Object.freeze([...(result.missingEnv ?? [])]) });
      }
      if (result.status === 'conflict') throw new AdapterManagementError('conflict', 'The configuration file changed; reload before writing back');
      if (result.status === 'invalid') throw new AdapterManagementError('invalid_configuration', 'The written-back configuration does not validate');
      throw new AdapterManagementError('commit_unknown', 'Configuration save outcome is unconfirmed');
    },
    async clearImportedEndpoints(owner: PluginId, endpointIds: readonly string[], expectedRevision: string, signal?: AbortSignal): Promise<EndpointConfigClearResult> {
      const warn = options.warn ?? (message => getLogger('endpoints').warn(message));
      const instance = instanceOf(options.snapshot(), owner);
      if (!instance) return Object.freeze({ cleared: false, reason: 'no-config-block' });
      const targetIds = new Set(endpointIds.map(id => id.trim()).filter(Boolean));
      if (targetIds.size === 0) return Object.freeze({ cleared: false, reason: 'nothing-to-clear' });
      try {
        const { document, revision } = await options.read();
        signal?.throwIfAborted();
        if (revision !== expectedRevision) return Object.freeze({ cleared: false, reason: 'conflict' });
        const stored = readPluginConfigurationMap(document)[instance.instanceKey];
        if (!stored || typeof stored !== 'object' || Array.isArray(stored)) {
          return Object.freeze({ cleared: false, reason: 'nothing-to-clear' });
        }
        const block = stored as Record<string, unknown>;
        const patches: ConsoleConfigPatchOperation[] = [];
        if (Array.isArray(block.endpoints)) {
          const resolveId = (value: string) => (value.includes('${') ? options.expand(value) : value).trim();
          const remaining = block.endpoints.filter((entry) => {
            if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return true;
            const rawId = (entry as Record<string, unknown>).id;
            if (typeof rawId !== 'string') return true;
            return !targetIds.has(resolveId(rawId));
          });
          if (remaining.length === block.endpoints.length) {
            return Object.freeze({ cleared: false, reason: 'nothing-to-clear' });
          }
          if (remaining.length === 0) {
            patches.push({ op: 'remove', path: [instance.instanceKey, 'endpoints'] });
          } else {
            patches.push({ op: 'set', path: [instance.instanceKey, 'endpoints'], value: structuredClone(remaining) });
          }
        } else {
          // Singleton adapter block: remove `id` and credential-like fields only, keeping plugin-level settings.
          const pathsToRemove = new Set<string>();
          if (typeof block.id === 'string') pathsToRemove.add('id');
          for (const leaf of configurationLeafPaths(block)) {
            if (leaf === 'id') continue;
            const segments = leaf.split('.');
            let current: unknown = block;
            for (const seg of segments) {
              current = current && typeof current === 'object' ? (current as Record<string, unknown>)[seg] : undefined;
            }
            if (segments.some(seg => isSecretConfigKey(seg)) || hasEnvironmentReference(current)) {
              pathsToRemove.add(leaf);
            }
          }
          if (pathsToRemove.size === 0) return Object.freeze({ cleared: false, reason: 'nothing-to-clear' });
          for (const leaf of pathsToRemove) {
            patches.push({ op: 'remove', path: [instance.instanceKey, ...leaf.split('.')] });
          }
        }
        if (options.backup) {
          try {
            await options.backup();
          } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            warn(`跳过清理 ${instance.instanceKey} 已导入的配置文件账号（备份失败，可能为只读环境）：${reason}`);
            return Object.freeze({ cleared: false, reason: `backup-failed: ${reason}` });
          }
        }
        const result = await options.patch({ expectedRevision, patches });
        if (result.status === 'saved') {
          return Object.freeze({ cleared: true, revision: result.revision });
        }
        warn(`跳过清理 ${instance.instanceKey} 已导入的配置文件账号（配置写入返回 ${result.status}）`);
        return Object.freeze({ cleared: false, reason: result.status });
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        warn(`跳过清理 ${instance.instanceKey} 已导入的配置文件账号：${reason}`);
        return Object.freeze({ cleared: false, reason });
      }
    },
    resolveIdentifier: (value: string) => options.expand(value),
    ...(options.expandStrict ? { resolveReference: options.expandStrict } : {}),
    isSecretKey: (key: string) => isSecretConfigKey(key),
  });
}

/**
 * Resolves imported `${VAR}` account references at start (never stored resolved). A reference
 * that resolves to nothing is a configuration error, so the account waits for the operator
 * instead of retrying with an empty credential.
 *
 * Accounts imported by earlier versions stored every value containing `${` as a reference, also
 * a malformed one (`${QQ_SECRET`) or a literal credential that contains `${`. Such a stored
 * reference holds no reference the parser recognizes; it keeps working as before — the text is
 * the value, unexpanded — and `warn` reports it once per resolution (never the value itself).
 */
export function createEndpointSecretResolver(
  expand: (value: string) => string,
  warn: (message: string) => void = message => getLogger('endpoints').warn(message),
): EndpointSecretResolver {
  return Object.freeze({
    async resolve(reference: string, context: Readonly<{ instanceId: string; signal: AbortSignal }>) {
      context.signal.throwIfAborted();
      if (typeof reference !== 'string' || !reference.includes('${')) {
        throw new AdapterManagementError('invalid_configuration', 'Endpoint credential reference is invalid');
      }
      if (environmentReferencesIn(reference).length === 0) {
        warn(`账号 ${context.instanceId} 保存的凭据引用不是合法的 \${VAR}，按原文作为字面值使用；`
          + '请在 zhin.config.yml 改正引用（或改为 .env 中的变量）后重新导入该账号');
        return reference;
      }
      const value = expand(reference);
      if (!value) throw new AdapterManagementError('invalid_configuration', 'Endpoint credential reference resolves to an empty value');
      return value;
    },
  });
}
