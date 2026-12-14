import {
  buildProjectFileTree,
  listProjectDirectory,
  searchProjectFiles,
  listEnvFiles,
  readProjectFile,
  saveProjectFile,
  type ConsoleAccess,
  type RuntimeConsoleRpcContext,
  type RuntimeEndpointSendInput,
} from '@zhin.js/host-http';
import { CONSOLE_PERMISSIONS } from '@zhin.js/console-protocol';
import {
  acquireGenerationAgentConsole,
  type AgentConsolePort,
} from './agent-console.js';
import { listPages } from './entry-projection.js';
import { CONSOLE_SEND_CONTENT_ERROR, consoleSendContent } from './console-send-content.js';
import { createExtendedConsoleRpcContext } from './rpc-extended-context.js';
import type {
  ConsoleRpcComposition,
  ConsoleRpcRequestIdentity,
} from './rpc-composition.js';
import {
  readDeclaredPlugins,
  type DeclaredPluginReference,
} from '@zhin.js/runtime';

/** An instance key wins over a package alias; package aliases must be unique. */
export function resolveDiagnosticPlugin(
  requested: string,
  declared: readonly DeclaredPluginReference[],
): DeclaredPluginReference {
  const instance = declared.find(item => item.instanceKey === requested);
  if (instance) return instance;
  const packages = declared.filter(item => item.packageName === requested);
  if (packages.length === 1) return packages[0]!;
  if (packages.length > 1) throw new Error('此包存在多个插件实例，请使用精确实例名进行诊断');
  throw new Error('未找到已声明的插件实例');
}

/** Owns the generation lease and capability context for one Console RPC request. */
export class ConsoleRpcRequestScope {
  readonly context: RuntimeConsoleRpcContext;
  readonly agent: AgentConsolePort | null;
  readonly #lease: ReturnType<typeof acquireGenerationAgentConsole>;
  #closed = false;

  constructor(
    composition: ConsoleRpcComposition,
    identity: ConsoleRpcRequestIdentity,
  ) {
    this.#lease = acquireGenerationAgentConsole(composition.snapshots);
    this.agent = this.#lease?.value ?? null;
    this.context = createRpcContext(composition, identity, this.agent);
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#lease?.release();
  }
}

/** `ops.env.write` held globally (or unrestricted access): the only grant that may write `.env`. */
export function environmentWriteAllowed(access: ConsoleAccess | undefined): boolean {
  return access?.unrestricted === true || access?.permissions.includes(CONSOLE_PERMISSIONS.OPS_ENV_WRITE) === true;
}

function createRpcContext(
  composition: ConsoleRpcComposition,
  identity: ConsoleRpcRequestIdentity,
  agent: AgentConsolePort | null,
): RuntimeConsoleRpcContext {
  const {
    consoleRuntime,
    projectRoot,
    hub,
    configuration,
    pluginManagement,
    im,
    onRestart,
    databaseHost,
  } = composition;
  const principal = identity.authenticatedPrincipal
    ? Object.freeze({ principalId: identity.authenticatedPrincipal.principalId })
    : undefined;
  // Moving secret literals of a config write into `.env` is an `.env` write (#1250).
  const authority = Object.freeze({ environmentWrite: environmentWriteAllowed(identity.access) });
  const context: RuntimeConsoleRpcContext = {
    authScope: identity.authScope,
    listPages: () => listPages(consoleRuntime, identity.access),
    readConfigSource: () => configuration.readSource(),
    readConfigDocument: () => configuration.readDocument(),
    replaceConfigSource: (source: string, expectedRevision: string) =>
      configuration.replaceSource(source, expectedRevision),
    setConfigKey: (pluginName: string, data: unknown) => configuration.setKey(pluginName, data, authority),
    patchConfig: (request) => configuration.patch(request, authority),
    readProjectConfig: configuration.readProject ? request => configuration.readProject!(request) : undefined,
    patchProjectConfig: configuration.patchProject ? request => configuration.patchProject!(request, authority) : undefined,
    applyConfig: configuration.apply ? expectedRevision => configuration.apply!(expectedRevision) : undefined,
    pluginManagement,
    listProjectFiles: () => buildProjectFileTree(projectRoot),
    listProjectDirectory: (dirPath) => listProjectDirectory(projectRoot, dirPath),
    searchProjectFiles: (query) => searchProjectFiles(projectRoot, query),
    readProjectFile: (filePath: string) => readProjectFile(projectRoot, filePath),
    saveProjectFile: (filePath: string, content: string) =>
      saveProjectFile(projectRoot, filePath, content),
    listEnvFiles: () => listEnvFiles(projectRoot),
    // `env:*` never sees the file as written: masked view, single reveal, per-key save (issue #1250).
    readEnvFileView: configuration.readEnvironmentView
      ? (filename: string) => configuration.readEnvironmentView!(filename) : undefined,
    revealEnvVariable: configuration.revealEnvironmentVariable
      ? (filename: string, key: string) => configuration.revealEnvironmentVariable!(filename, key) : undefined,
    updateEnvVariables: configuration.updateEnvironmentVariables
      ? (filename: string, changes: unknown) => configuration.updateEnvironmentVariables!(filename, changes) : undefined,
    replaceEnvFile: configuration.replaceEnvironmentFile
      ? (filename: string, content: string) => configuration.replaceEnvironmentFile!(filename, content) : undefined,
    getSchema: (pluginName?: string) => configuration.readSchema(pluginName),
    getAllSchemas: () => configuration.readAllSchemas(),
    validatePluginConfig: (pluginName: string, data: unknown) =>
      configuration.validatePluginConfig(pluginName, data),
    diagnosePlugin: async (pluginName: string) => {
      const target = resolveDiagnosticPlugin(pluginName, await readDeclaredPlugins(projectRoot));
      const plan = await pluginManagement?.planInstall(target.packageName);
      const config = await configuration.readDocument();
      const validation = await configuration.validatePluginConfig(target.instanceKey, config[target.instanceKey]);
      return { pluginName: target.instanceKey, packageName: target.packageName, planScope: 'package', plan: plan ?? null, validation, state: await pluginManagement?.inspect?.(target.instanceKey) ?? null };
    },
    listEndpoints: im
      ? async () => {
          im.endpoints.warmProfiles?.();
          return im.endpoints.list();
        }
      : undefined,
    getEndpoint: im
      ? async (adapter: string, endpointKey: string) => {
          im.endpoints.warmProfiles?.();
          return im.endpoints.get(adapter, endpointKey);
        }
      : undefined,
    sendEndpointMessage: im
      ? async (input: RuntimeEndpointSendInput) => {
          // Operator-typed content: strings and Segments only, held to the untrusted-source policy.
          const content = consoleSendContent(input.content);
          if (!content) throw new TypeError(CONSOLE_SEND_CONTENT_ERROR);
          return im.endpoints.send({ ...input, content });
        }
      : undefined,
    requestRestart: onRestart ? () => { onRestart(); } : undefined,
    dbInfo: databaseHost
      ? () => ({
          dialect: databaseHost.dialect,
          connected: databaseHost.started,
          tables: databaseHost.tables().length,
        })
      : undefined,
    dbTables: databaseHost ? () => databaseHost.tables() : undefined,
    database: databaseHost?.console,
    extended: createExtendedConsoleRpcContext(composition, agent, principal),
    publishEvent: (type: string, data: unknown) => hub.publish(type, data),
  };
  return Object.freeze(context);
}
