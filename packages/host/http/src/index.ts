export {
  createHttpRouter,
  httpHostToken,
  normalizePath,
  REMOTE_CONSOLE_ORIGIN,
  type HttpHandler,
  type HttpHost,
  type HttpRequestInfo,
  type HttpRouter,
  type HttpRouterOptions,
  type HttpRouteRegistration,
  type RouteContext,
  type WsConnection,
  type WsHandle,
  type WsRouteOptions,
  type WsTransport,
  type WsUpgradeDecision,
  type WsUpgradeRequest,
  type ListedWsRoute,
} from './http-host.js';
export type { HttpHostAddress, HttpHostOptions, HttpHostTlsOptions } from './host-options.js';
export { listHttpHostAddresses } from './addresses.js';
export {
  DEFAULT_HTTP_PORT,
  InvalidHttpPortError,
  describeInvalidPortValue,
  parseHttpPort,
} from './port.js';
export {
  TokenRegistry,
  extractBearerToken,
  publicConsoleAccess,
  unrestrictedConsoleAccess,
  type AuthenticatedTokenPrincipal,
  type ConsoleAccess,
  type AuthScope,
  type TokenRegistryConfig,
} from './token-registry.js';
export {
  auditActor,
  authorizeConsoleHttp,
  authorizeConsoleRpc,
  authorizeConsoleWebSocket,
  globalPermissions,
  grantsDenialReason,
  isAuditedRpcDenial,
  unknownConsoleRpcError,
  webSocketDenialReason,
  type AuthorizeConsoleRpcOptions,
  isUserPrincipal,
  isExplicitConsolePrincipal,
  isGlobalOwnerPrincipal,
  isLocalSocketPrincipal,
  LOCAL_SOCKET_CREDENTIAL_ID,
  LOCAL_SOCKET_USER_ID,
  pluginRpcWriteAllowed,
  principalAllows,
  requestMeta,
  rpcAuditDetail,
  rpcAuditTarget,
  type RpcAuditOptions,
  type ConsoleAccessProvider,
  type ConsoleAuditEntry,
  type ConsoleBootstrapPrincipal,
  type ConsoleHttpDecision,
  type ConsolePrincipal,
  type ConsoleRequestMeta,
  type ConsoleRpcDecision,
  type ConsoleUserPrincipal,
} from './access-control.js';
export { timingSafeEqualString } from './timing-safe-equal.js';
export { isLoopbackAddress, isLoopbackHost, verifyProtocolAccessToken, type ProtocolAuthRequest } from './protocol-auth.js';
export {
  compileTrustProxy,
  hasForwardingHeaders,
  parseTrustProxy,
  resolveClientAddress,
  TrustProxyConfigError,
  type TrustProxyPredicate,
  type TrustProxySetting,
} from './trust-proxy.js';
export {
  createConsoleEventHub,
  consoleEventHubToken,
  type ConsoleEventHub,
} from './console-events.js';
export {
  buildOpenApiDocument,
  patternToOpenApiPath,
  routeRequiresBearerAuth,
  type BuildOpenApiOptions,
  type ListedRoute,
  type OpenApiParameter,
  type RouteMeta,
} from './openapi.js';
export {
  HttpBodyError,
  readBodyBytes,
  readJsonBody,
  readTextBody,
  type HttpBodyReadOptions,
} from './json-body.js';
export {
  createResponseStream,
  emptyResponse,
  jsonResponse,
  SSE_HEADERS,
  type HttpResponseStream,
  type HttpResponseStreamOptions,
} from './contract/index.js';
export { DATABASE_BUSY_CODE, DATABASE_BUSY_MESSAGE, DATABASE_BUSY_RETRY_AFTER_SECONDS, isDatabaseBusyError } from './database-busy.js';
export { invalidLocaleResponse } from './locale-response.js';
export { isRuntimeConsoleRpcType, RUNTIME_CONSOLE_RPC_TYPES } from './console-rpc-types.js';
export { createUnknownRpcLog, unknownRpcLog, type UnknownRpcLog, type UnknownRpcLogEntry } from './unknown-rpc.js';
export {
  dispatchRuntimeConsoleRpc,
  pickRpcReply,
  type RuntimeConsolePage,
  type RuntimeConsoleRpcContext,
  type RuntimeConsoleRpcMessage,
  type RuntimeConsoleRpcReply,
  type RuntimeProjectFileSaveEffect,
  type RuntimeEndpointSendInput,
  type RuntimeEndpointMessageAtInput,
  type RuntimeEndpointResolveForwardInput,
  type RuntimeEndpointResolveForwardResult,
  type RuntimeEndpointProxyMediaInput,
  type RuntimeEndpointProxyMediaResult,
  type RuntimeResolvedForwardEntry,
  type PluginInstallPlan,
  type PluginUninstallPlan,
  type PluginUpdatePlan,
  type PluginManagementPort,
  type PluginManagementState,
  type PluginInspectOptions,
  type PluginDependencyCheck,
  type PluginVerificationResult,
  type PluginVerificationPlan,
  type PluginConfigValidation,
} from './console-rpc.js';
export { dispatchPluginConsoleRpc, PLUGIN_SWITCH_REQUIRES_GATEWAY } from './console-plugin-rpc.js';
export {
  buildProjectFileTree,
  listProjectDirectory,
  searchProjectFiles,
  FILE_MANAGER_ALLOWED,
  FILE_MANAGER_BLOCKED,
  isProjectPathAllowed,
  listEnvFiles,
  readProjectFile,
  saveProjectFile,
  DEPENDENCY_TRANSACTION_LOCK_FILE,
  DEPENDENCY_TRANSACTION_BUSY_MESSAGE,
  withDependencyTransactionLock,
  type FileTreeNode,
} from './project-files.js';
export {
  registerConsoleRestPages,
  type ConsoleAgentIntrospection,
  type ConsoleAgentRuntime,
  type ConsoleAgentSessionTree,
  type ConsoleRestCtx,
  type ConsoleRestPagesOptions,
} from './console-rest-pages.js';
export {
  dispatchExtendedConsoleRpc,
  type ConsoleRpcExtendedCtx,
  type ConsoleScheduleEngine,
  type ConsoleScheduleTarget,
  type ConsoleWorkroomProfileControlPort,
  type ConsoleWorkroomKnowledgeControlPort,
  type ExtendedRpcResult,
  type ConsoleLoginAssistPort,
  type ConsoleEndpointLoginAccess,
  loginAuditDetail,
  LOGIN_SUBMIT_WAIT_MS,
} from './console-rpc-extended/index.js';
export {
  proxySafeMediaUrl,
  sniffImageMimeType,
  isBlockedMediaHostname,
  isBlockedMediaIpAddress,
  MEDIA_PROXY_MAX_BYTES,
  MEDIA_PROXY_TIMEOUT_MS,
  MEDIA_PROXY_MAX_REDIRECTS,
  type MediaProxyDnsLookup,
  type MediaProxyDnsLookupAddress,
  type MediaProxyFetch,
  type MediaProxyFetchedPayload,
  type MediaProxyFetchMedia,
  type ProxySafeMediaOptions,
} from './media-proxy.js';
export * from './host-installer.js';

