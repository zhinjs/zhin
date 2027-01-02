import {
  buildProjectFileTree,
  listProjectDirectory,
  searchProjectFiles,
  listEnvFiles,
  readProjectFile,
  saveProjectFile,
  proxySafeMediaUrl,
  type ConsoleAccess,
  type RuntimeConsoleRpcContext,
  type RuntimeEndpointProxyMediaInput,
  type RuntimeEndpointProxyMediaResult,
  type RuntimeEndpointResolveForwardInput,
  type RuntimeEndpointResolveForwardResult,
  type RuntimeEndpointSendInput,
  type RuntimeEndpointMessageAtInput,
  type RuntimeResolvedForwardEntry,
} from '@zhin.js/http';
import type { ConversationRef, ConversationReference, ForwardEntry } from '@zhin.js/im';
import { CONSOLE_PERMISSIONS } from '@zhin.js/console';
import {
  acquireGenerationAgentConsole,
  type AgentConsolePort,
} from './agent-console.js';
import { sanitizeConsoleSegments } from './console-segments.js';
import { listPages } from './entry-projection.js';
import { CONSOLE_SEND_CONTENT_ERROR, consoleSendContent } from './console-send-content.js';
import { createExtendedConsoleRpcContext } from './rpc-extended-context.js';
import { recordConsoleReaction } from './reactions.js';
import { hideErrorPaths } from './server-paths.js';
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
      composition.observeFileSave
        ? composition.observeFileSave(filePath, () => saveProjectFile(projectRoot, filePath, content))
        : saveProjectFile(projectRoot, filePath, content),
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
      configuration.validatePluginConfig(pluginName, data)
        .catch((error: unknown) => { throw hideErrorPaths(error, projectRoot); }),
    diagnosePlugin: async (pluginName: string) => {
      try {
        const target = resolveDiagnosticPlugin(pluginName, await readDeclaredPlugins(projectRoot));
        const plan = await pluginManagement?.planInstall(target.packageName);
        const config = await configuration.readDocument();
        const validation = await configuration.validatePluginConfig(target.instanceKey, config[target.instanceKey]);
        return { pluginName: target.instanceKey, packageName: target.packageName, planScope: 'package', plan: plan ?? null, validation, state: await pluginManagement?.inspect?.(target.instanceKey) ?? null };
      } catch (error) { throw hideErrorPaths(error, projectRoot); }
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
    recallEndpointMessage: im
      ? async (input: RuntimeEndpointMessageAtInput) => { await im.endpoints.recallAt(input); }
      : undefined,
    reactEndpointMessage: im
      ? async (input: RuntimeEndpointMessageAtInput & { readonly emoji: string }) => {
          // `null` means the adapter cannot react to this message (wrong conversation kind, a local
          // id): nothing was set on the platform, so nothing is recorded.
          const reactionId = await im.endpoints.reactAt(input);
          if (reactionId === null) throw new Error('这条消息不能回应');
          // Platforms do not always echo the account's own reaction as a notice: record it now.
          const summary = im.endpoints.get(input.adapter, input.endpointKey);
          if (!summary) return;
          const endpointName = summary.name || input.endpointKey;
          recordConsoleReaction(hub, databaseHost, {
            conversation: { ...input.conversation, endpoint: summary.endpoint } as ConversationRef,
            endpointName,
            messageId: input.messageId,
            actor: { id: endpointName },
            reaction: input.emoji,
            operation: 'added',
            timestamp: Date.now(),
          });
        }
      : undefined,
    resolveEndpointForward: im && composition.snapshots
      ? async (input: RuntimeEndpointResolveForwardInput): Promise<RuntimeEndpointResolveForwardResult> => {
          const endpointSummary = im.endpoints.get(input.adapter, input.endpointKey);
          if (!endpointSummary) {
            throw new Error(`未找到端点 ${input.adapter}/${input.endpointKey}`);
          }
          const kind = input.sceneType === 'group' || input.sceneType === 'channel' || input.sceneType === 'private'
            ? input.sceneType
            : 'private';
          const conversation: ConversationRef = {
            endpoint: endpointSummary.endpoint,
            kind,
            id: input.sceneId || input.endpointKey,
          };
          const reference: ConversationReference = {
            kind: 'forward',
            conversation,
            forwardId: input.forwardId,
          };
          const lease = composition.snapshots!.acquire();
          const controller = new AbortController();
          const timer = setTimeout(() => { controller.abort(); }, 15_000);
          timer.unref?.();
          try {
            const resolution = await im.resolveConversationReference(lease, reference, {
              signal: controller.signal,
              maxDepth: 3,
              maxEntries: 50,
              maxChars: 32_768,
            });
            if (resolution.status === 'resolved') {
              const rawEntries = Array.isArray(resolution.value) ? (resolution.value as readonly ForwardEntry[]) : [];
              const entries: RuntimeResolvedForwardEntry[] = rawEntries.map((entry) => {
                const sanitized = sanitizeConsoleSegments(entry.segments) ?? [];
                const text = sanitized
                  .map(seg => seg.type === 'text' && typeof seg.data.text === 'string' ? seg.data.text : '')
                  .join('')
                  .trim();
                return {
                  ...(entry.actor?.id ? { senderId: entry.actor.id } : {}),
                  ...(entry.actor?.displayName ? { senderName: entry.actor.displayName } : {}),
                  ...(entry.timestamp !== undefined ? { timestamp: entry.timestamp } : {}),
                  ...(text ? { text } : {}),
                  segments: sanitized as unknown as readonly Record<string, unknown>[],
                };
              });
              return { forwardId: input.forwardId, entries };
            }
            if (resolution.status === 'unsupported') {
              throw new Error(`当前平台（${input.adapter}）暂不支持展开合并转发消息`);
            }
            if (resolution.status === 'not_found') {
              throw new Error('未找到该合并转发消息，可能已过期或不可访问');
            }
            if (resolution.status === 'expired') {
              throw new Error('运行时快照已过期，请重试');
            }
            throw new Error(resolution.message || '展开合并转发消息失败');
          } finally {
            clearTimeout(timer);
            lease.release();
          }
        }
      : undefined,
    proxyEndpointMedia: async (input: RuntimeEndpointProxyMediaInput): Promise<RuntimeEndpointProxyMediaResult> => {
      const fetchMedia = input.adapter && input.endpoint && im?.endpoints.fetchMedia
        ? (targetUrl: string) => im.endpoints.fetchMedia(input.adapter!, input.endpoint!, targetUrl)
        : undefined;
      const refreshMediaUrl = input.adapter && input.endpoint && im?.endpoints.refreshMediaUrl
        ? (targetUrl: string) => im.endpoints.refreshMediaUrl(input.adapter!, input.endpoint!, targetUrl)
        : undefined;
      return proxySafeMediaUrl(input.url, {
        ...(input.kind ? { kind: input.kind } : {}),
        ...(fetchMedia ? { fetchMedia } : {}),
        ...(refreshMediaUrl ? { refreshMediaUrl } : {}),
      });
    },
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
