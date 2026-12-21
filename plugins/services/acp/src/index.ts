/**
 * `@zhin.js/acp` — Agent Client Protocol (ACP) collaborator service for Zhin.js (ADR 0070).
 * @module @zhin.js/acp
 */
export {
  ACP_AGENT_PRESETS,
  getAcpPreset,
  probeAllPresets,
  probeBinaryOnPath,
  renderPresetYamlSnippet,
  type AcpAgentPreset,
  type AcpPresetProbeResult,
} from './presets.js';
export {
  buildSafeChildEnv,
  DEFAULT_IDLE_TIMEOUT_MS,
  DEFAULT_MAX_SESSIONS,
  DEFAULT_PERMISSION_TIMEOUT_MS,
  DEFAULT_PROGRESS_THROTTLE_MS,
  DEFAULT_PROMPT_TIMEOUT_MS,
  resolveAcpConfig,
  type AcpAgentConfig,
  type AcpPluginConfig,
  type ResolvedAcpAgentConfig,
  type ResolvedAcpConfig,
} from './config.js';
export {
  AcpPathGuardError,
  isFilesystemRoot,
  resolveSafeCwd,
} from './path-guard.js';
export {
  JsonRpcError,
  NdjsonRpcTransport,
  type JsonRpcErrorObject,
  type JsonRpcNotificationMessage,
  type JsonRpcRequestMessage,
  type JsonRpcResponseMessage,
  type NdjsonRpcTransportOptions,
} from './transport.js';
export {
  ACP_PROTOCOL_VERSION,
  AcpClient,
  type AcpClientOptions,
  type AcpInitializeResult,
  type AcpPermissionDecision,
  type AcpPermissionHandler,
  type AcpPermissionOption,
  type AcpPermissionRequest,
  type AcpPromptResult,
  type AcpSessionUpdateEvent,
  type AcpToolCallSummary,
} from './client.js';
export {
  AcpSessionPool,
  type AcpConversationBinding,
  type AcpSendOptions,
  type AcpSendResult,
  type AcpSessionSnapshot,
} from './session-pool.js';
export {
  createCommandChoosePermissionBridge,
  createToolQuestionPermissionBridge,
  formatPermissionQuestion,
  type CommandChooseFn,
} from './permission-bridge.js';
export {
  createThrottledProgressReporter,
  type ProgressReporterOptions,
} from './progress-reporter.js';
export {
  acpPoolStore,
  acpPoolToken,
  commandConversationKey,
  formatAcpStatus,
  formatPresetsReport,
  formatSessionLine,
  parseShortAcpArgs,
} from './runtime.js';
export {
  buildAcpConsoleSnapshot,
  createAcpConsoleRpc,
  type AcpConsoleAgentItem,
  type AcpConsolePresetItem,
  type AcpConsoleSessionItem,
  type AcpConsoleSnapshot,
} from './console.js';
