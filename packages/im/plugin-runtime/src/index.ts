/**
 * Generation-owned plugin definitions, capability tokens, and Host resources.
 * @module @zhin.js/plugin-runtime
 */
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
export * from './delivery-target.js';
export * from './persistent-state.js';
export * from './relational-state.js';
export * from './inbox.js';
export * from './system-log.js';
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
