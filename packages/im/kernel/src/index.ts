/**
 * @zhin.js/kernel — the base every Zhin package builds on.
 *
 * - Plugin model: plugin tree, Scope, tokens, immutable snapshots, generation leases and handoff,
 *   and the Host resource contracts.
 * - Feature kit (`./feature/`): the Feature provider contract and owner-aware capability discovery.
 * - Primitives: errors, scheduling, IM identity keys, redaction, network and utilities.
 *
 * JavaScript runtime differences (Node, Bun) live in the `@zhin.js/kernel/js-runtime` subpath.
 * @module @zhin.js/kernel
 */
// ── Plugin model ──
/** @internal Runtime 内部：CapabilitySlot（feature 与 projection 之间的载体）。 */
export * from './capability.js';
export * from './dispose.js';
/** @internal Shared accepted-owner frame; no additional admission or task registry. */
export { OwnerOperation } from './owner-operation.js';
/** @internal Runtime-owned delivery authority; author contexts expose subscriptions only. */
export { createPluginEventChannel, type PluginEventChannel } from './plugin-events.js';
export * from './identity.js';
export {
  formatPluginTableName,
  formatPluginScheduleId,
  legacyPluginTableName,
  parseLegacyPluginResourceName,
} from './owner-scoped-resource-host.js';
export {
  GenerationAdmissionGate,
  bindGenerationAdmission,
  createGenerationAdmissionGate,
  generationAdmissionBinder,
  generationAdmissionSource,
  type GenerationAdmissionBindable,
  type GenerationAdmissionSource,
} from './admission.js';
export * from './handoff.js';
/** @public 用户侧创作面：`definePlugin`（`plugin.ts` 约定入口，承诺 semver）。 */
export * from './plugin.js';
/** @public Root configuration contract shared by Runtime and composition tooling. */
export * from './plugin-configuration.js';
export * from './i18n.js';
export * from './locale-feature.js';
/** @public Plugin marketplace metadata (`package.json#zhin.metadata`) and its readers. */
export * from './marketplace-metadata.js';
export * from './root-config-file.js';
export * from './root-config-document.js';
/** @internal Runtime 内部：RootRuntime / RootController。 */
export * from './root-controller.js';
export * from './shared-lifetime.js';
/** @internal Runtime 内部：SnapshotStore / RuntimeSnapshot。 */
export * from './snapshot.js';
export * from './token.js';
export * from './store.js';
/** @public Host token：`scheduleHostToken`（承诺 semver）。 */
export * from './schedule-host.js';
/** @public Host token：`databaseHostToken`（承诺 semver）。 */
export * from './database-host.js';
export * from './html-renderer.js';
/** @public Host token：`componentHostToken`（承诺 semver）。 */
export * from './component-host.js';
/** @public Host token：`outboundHostToken`（承诺 semver）。 */
export * from './outbound-host.js';
/** @public 跨通道发送辅助：`createOutboundSender` / `sendTo`（承诺 semver）。 */
export * from './outbound-sender.js';
/** @public 账号短暂离线时的主动推送补发：`DeliveryRetryQueue` / `isOfflineDeliveryError`。 */
export * from './delivery-retry.js';
export * from './delivery-target.js';
export * from './persistent-state.js';
export * from './relational-state.js';
export * from './inbox.js';
export * from './system-log.js';
export * from './row-retention.js';
export * from './plugin-verification.js';
export * from './plugin-tasks.js';

export * from './task-storage.js';
export * from './plugin-console-rpc.js';

export * from './data-migration.js';

export * from './relational-target-migration.js';
export * from './environment-expansion.js';
export * from './escape-html.js';
export * from './retry.js';
export * from './host-installer.js';
export * from './host-credential-storage.js';
/** @public ADR 0050 layered feature configuration: resolution keys, resolver and dispatch gate. */
export * from './layered-config.js';
/** @public #1250 the project's pnpm release cooldown (`minimumReleaseAge`), shared by the CLI, the scaffold and the Console. */
export * from './release-cooldown-policy.js';
/** @internal Generation-scoped ambient capability collector for zero-boilerplate plugin authoring. */
export * from './ambient-collector.js';

// ── Feature kit ──
export * from './feature/index.js';

// ── Errors ──
export { ZhinError } from './errors.js';
export * from './plugin-failure.js';

// ── Schedule engine ──
export {
  ScheduleEngine,
  resolveSolarJob,
  resolveLunarJob,
  resolveHolidayJob,
  resolveFreeDayJob,
  resolveWorkdayJob,
  resolveScatterJob,
  getNextRun,
} from './schedule-engine.js';
export type {
  ScheduleFireCallback,
  MemoryScheduleRegistration,
  ScheduleEngineOptions,
  JobContext,
  ResolvedJob,
  ScheduleKind,
} from './schedule-engine.js';
export type { HolidayInput, ScatterInput, FestivalName } from '@zhin.js/schedule';

// ── Heartbeat ──
export { isHeartbeatEmpty } from './heartbeat.js';

// ── IM identity (scene/session keys) ──
export type {
  IMSceneKind,
  IMSceneIdentity,
  ResolveIMSessionIdInput,
} from './im-identity.js';
export {
  resolveIMSceneIdForSession,
  resolveIMSceneSessionId,
  resolveIMSessionId,
} from './im-identity.js';

// ── Utils ──
export { renderTemplatePaths } from './template-paths.js';
export { Time } from './utils.js';
export type { Dict } from './utils.js';

// ── Redaction (ADR 0061 P1: shared by the decision audit and the message outcome ledger) ──
export {
  isPromptPayloadKey,
  containsChatOwnerClaimCode,
  isChatIdentityBindText,
  createChatOwnerClaimCodeScanner,
  foldChatOwnerClaimText,
  isSecretLikeKey,
  matchChatOwnerClaimText,
  redactApprovalDisplay,
  redactChatIdentityBindText,
  redactChatOwnerClaimText,
  registerChatOwnerClaimCode,
  redactDecisionPayload,
  redactSecretText,
} from './redaction.js';
export type { ChatOwnerClaimCodeScanner, RedactablePayload } from './redaction.js';

// ── Network (#1250 第 46 批: SSRF rules and the pinned download shared by Agent, core and adapters) ──
export {
  checkUrlNetworkAccess,
  hostnameMatchesList,
  isBlockedIpAddress,
  isBlockedSsrfHostname,
  NetworkAccessDeniedError,
} from './network/ssrf.js';
export type { UrlNetworkPolicyConfig } from './network/ssrf.js';
export { bareUrlHost, NodeNetworkTransport } from './network/pinned-transport.js';
export { pinnedFetch } from './network/pinned-fetch.js';
export type { PinnedFetchInit } from './network/pinned-fetch.js';
export type {
  NetworkAddressLookup,
  NetworkBinaryResponse,
  NetworkTextResponse,
  NetworkTransport,
  NodeNetworkTransportOptions,
  PinnedAddressConnect,
} from './network/pinned-transport.js';
export { fetchPublicMediaBytes, PUBLIC_MEDIA_FETCH_TIMEOUT_MS } from './network/public-media-fetch.js';
export type {
  PublicMediaFetchFailure,
  PublicMediaFetchOptions,
  PublicMediaFetchResult,
} from './network/public-media-fetch.js';
