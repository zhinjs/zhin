/**
 * Runtime-first public API for the A2A Host.
 *
 * A2A routes are installed by the CLI composition root. Importing this package
 * is intentionally inert and cannot depend on the removed legacy router.
 */
export {
  installRuntimeA2a,
  type InstallRuntimeA2aOptions,
  type RuntimeA2aConfig,
} from './runtime.js';
export type { RuntimeA2aConfig as A2aConfig } from './runtime.js';
export { verifyA2aBearer } from './auth.js';
export {
  BoundedTaskStore,
  DEFAULT_A2A_TASK_STORE_MAX_TASKS,
  DEFAULT_A2A_TASK_STORE_TERMINAL_TTL_MS,
  type BoundedTaskStoreEntry,
  type BoundedTaskStoreOptions,
} from './bounded-task-store.js';
export {
  PersistentA2aTaskStore,
  createInMemoryTaskPersistenceAdapter,
  createKvTaskPersistenceAdapter,
  type A2aKvStoreLike,
  type A2aTaskPersistenceAdapter,
  type PersistedA2aTaskRecord,
  type PersistentA2aTaskStoreOptions,
} from './persistent-task-store.js';
export {
  PeerDirectory,
  DEFAULT_AGENT_CARD_CACHE_TTL_MS,
  DEFAULT_WELL_KNOWN_AGENT_CARD_PATH,
  extractJsonRpcUrlFromCard,
  type A2aPeerAuthConfig,
  type A2aPeerConfig,
  type DiscoverAgentCardOptions,
  type PeerDirectoryOptions,
  type PeerLocation,
  type RegisteredA2aPeer,
} from './peer-directory.js';
export {
  A2aHttpTransport,
  A2aRpcError,
  normalizeA2aTaskState,
  type A2aCancelTaskInput,
  type A2aGetTaskInput,
  type A2aHttpTransportOptions,
  type A2aInputRequiredInfo,
  type A2aNormalizedTaskState,
  type A2aSendMessageInput,
  type A2aStreamEvent,
  type A2aTaskSnapshot,
} from './a2a-http-transport.js';
export {
  A2aCallLoopError,
  A2A_CALL_LOOP_ERROR_CODE,
  DEFAULT_MAX_CALL_STACK_DEPTH,
  ZHIN_A2A_HEADER_AUTHORITY_CEILING,
  ZHIN_A2A_HEADER_CALL_STACK,
  ZHIN_A2A_HEADER_REMAINING_BUDGET,
  ZhinServerCallContext,
  appendCallStackHop,
  assertInboundCallStackAcyclic,
  assertOutboundCallStackAcyclic,
  attenuateAuthoritySnapshot,
  capRemainingBudgetSnapshot,
  formatCallStack,
  parseCallStack,
  parseCallStackHop,
  parseInboundPropagation,
  readZhinMetadataFromBody,
  resolveInboundTurnNetworkPolicy,
  resolveMailboxTurnNetworkPolicy,
  type A2aInboundPropagationContext,
  type A2aServerNetworkPolicy,
  type CallStackHop,
  type ResolvedTurnNetworkPolicy,
  type ZhinServerCallContextOptions,
} from './propagation.js';
export {
  ZhinA2AExecutor,
  type A2aInputRequiredPayload,
  type ZhinA2AExecutorOptions,
} from './agent-executor.js';
export {
  handleAgentCard,
  handleJsonRpc,
  handleRest,
  type HandleA2aHttpOptions,
} from './http-handlers.js';
export {
  A2AMailboxNonceCache,
  DEFAULT_A2A_MAILBOX_NONCE_CAPACITY,
  type A2AMailboxNonceCacheOptions,
  type A2AMailboxNonceClaim,
} from './mailbox-nonce-cache.js';
export * from './mailbox-remote-transport.js';
