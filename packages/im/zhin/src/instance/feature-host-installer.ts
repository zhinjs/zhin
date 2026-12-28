/**
 * ADR 0055 / 0056 / 0057: adapter / endpoint / conversation feature overrides and chat roles for the instance.
 * Defines the instance-owned tables, loads them once the DatabaseHost started, provides the
 * conversation read side to the Runtime (dispatch gates, `configFor` / `isEnabledFor`), the chat
 * role resolution behind `sender.chatRole`, and installs the in-chat `feature` / `role` commands
 * when `features.selfService.enabled` is true.
 */
import { isTrustedSimulationAdapterPackage, simulatedConsoleSpeakerToken, type SimulatedConsoleSpeakerHost } from '@zhin.js/adapter';
import { ChatRoleService, chatRolesToken, chatScopeAdapter, createChatRoleReader, type ChatIdentitySighting, type ChatRoleReader } from '@zhin.js/core';
import type { ConversationRef } from '@zhin.js/im';
import type { GatewayToInstanceMessage } from '@zhin.js/http/bridge';
import { principalAllows, type ConsoleAuditEntry, type ConsolePrincipal } from '@zhin.js/http';
import { getLogger } from '@zhin.js/logger';
import {
  decodeStorageIdentity, featureConversationOverridesToken, resolveEndpointFeatureKey,
  type DatabaseHost, type PluginId, type RuntimeSnapshot, type SnapshotReader,
} from '@zhin.js/kernel';
import type { RootResourceInstaller } from '@zhin.js/runtime';
import { ChatRoleStore, defineChatRoleTable, loadChatRoles, type InstanceChatRoleService } from './chat-roles.js';
import { ChatBlockStore, defineChatBlockTable } from './chat-blocks.js';
import { installChatBlockCommands } from './chat-block-command.js';
import { defineChatPrincipalTables } from './chat-principals.js';
import { ChatPeople } from './chat-people.js';
import { ChatIdentityBindCodes, installChatIdentityBind } from './chat-identity-bind.js';
import { ChatOwnerClaim, installChatOwnerClaim } from './chat-owner-claim.js';
import { ChatRoleImportBook, chatAdapterLandscape, chatRoleMigrationAdapterKinds, type ChatRoleAudit } from './chat-role-migration.js';
import {
  defineFeatureOverrideTable, FeatureOverrideStore, readWorkspaceConversationNames,
  type FeatureRecentConversation, type FeatureRpcContext, type FeatureStores,
} from './console/module.js';
import { installFeatureSelfService, readFeatureSelfServiceConfig, type FeatureSelfServiceConfig } from './feature-self-service.js';

export interface FeatureHostOptions {
  readonly database: DatabaseHost;
  readonly hostConfig: unknown;
  readonly snapshots: () => SnapshotReader;
  /**
   * Runs once after the stores loaded (configuration migration, ADR 0056 §3); `candidate` is the
   * generation being activated (its adapter capability profiles classify the migration targets).
   */
  readonly afterLoad?: (
    roles: InstanceChatRoleService, candidate: RuntimeSnapshot | undefined, overrides: FeatureOverrideStore,
    audit: ChatRoleAudit | undefined,
  ) => Promise<void>;
  /**
   * Project root: enables the claim code file (`zhin status`) and the Console side of the role
   * migration record (ADR 0060 §3.3 / §4.2). Without it neither is offered.
   */
  readonly projectRoot?: string;
  /**
   * The gateway control channel (ADR 0054 §3): `principal-revoked` for a deleted / disabled
   * Console user removes that user's person link (ADR 0060 §2.4). Absent standalone.
   */
  readonly gatewayMessages?: Readonly<{ onMessage(listener: (message: GatewayToInstanceMessage) => void): () => void }>;
  /** ADR 0060 §4.1 (P3): the `ai.personalPrincipals` import record (「需要你处理」 and its acknowledgement). */
  readonly personalPrincipalImports?: import('./chat-personal-principals.js').PersonalPrincipalImportBook;
  /**
   * ADR 0060 §5.4: the instance HTTP Host's `isHostIssuedPrincipal`. The Sandbox identity port
   * (`simulatedConsoleSpeakerToken`) accepts only principals it vouches for; without it the port
   * refuses every call.
   */
  readonly isHostIssuedPrincipal?: HostIssuedPrincipalCheck;
}

/** Why {@link SimulatedConsoleSpeakerHost.ensure} refused the caller's Console principal. */
export class ConsoleSpeakerRefusal extends Error {
  constructor(readonly reason: 'not-host-issued' | 'no-console-user' | 'needs-self-chat-identity', message: string) { super(message); this.name = 'ConsoleSpeakerRefusal'; }
}

/**
 * Whether a value is a principal the instance's own HTTP Host attached to a route or socket
 * (`HttpRouter.isHostIssuedPrincipal`: forwarded by the gateway over the bridge, or authenticated by
 * the standalone token registry). Plugins have no way to add to it.
 */
export type HostIssuedPrincipalCheck = (value: unknown) => boolean;

/**
 * The Console user behind a principal the Host authenticated, with what it may do. The principal is
 * reported by Adapter code, so it is accepted only when the instance's Host issued that very object
 * (`isHostIssued`; a look-alike plain object, whatever grants it lists, is refused); then only a
 * signed-in user or a user's API token, and `self.chat-identity` is required (like
 * `chat-identities.simulated.ensure`). Host-issued principals are deeply frozen, so their grants are
 * the ones the gateway forwarded.
 */
export function consoleSpeakerUser(principal: unknown, isHostIssued: HostIssuedPrincipalCheck | undefined):
  Readonly<{ userId: string; displayName?: string; canManageGlobal: boolean }> {
  let issued: boolean;
  try { issued = isHostIssued?.(principal) === true; } catch { issued = false; }
  if (!issued) throw new ConsoleSpeakerRefusal('not-host-issued', 'the Console principal was not authenticated by this Host');
  const candidate = principal as ConsolePrincipal | undefined;
  if (!candidate || typeof candidate !== 'object' || (candidate.kind !== 'user' && candidate.kind !== 'api-token')
    || typeof candidate.userId !== 'string' || !candidate.userId) {
    throw new ConsoleSpeakerRefusal('no-console-user', 'no signed-in Console user');
  }
  const allows = (permission: string) => { try { return principalAllows(candidate, permission); } catch { return false; } };
  if (!allows('self.chat-identity')) throw new ConsoleSpeakerRefusal('needs-self-chat-identity', '缺少 Console 权限 self.chat-identity');
  const displayName = typeof candidate.displayName === 'string' && candidate.displayName ? candidate.displayName : undefined;
  return Object.freeze({ userId: candidate.userId, ...(displayName ? { displayName } : {}), canManageGlobal: allows('iam.manage') });
}

/**
 * #1250 sandbox-speak-as-me (ADR 0060 §5.4): the Root side of `AdapterContext.consoleSpeaker`. Only
 * for the owner of a trusted local simulation Adapter of the current generation
 * (`isTrustedSimulationAdapter`), only for a conversation on that Adapter, and only for a principal
 * the instance's Host issued ({@link consoleSpeakerUser}: never a look-alike object built by the
 * Adapter), with `self.chat-identity` required and global `iam.manage` read from that principal.
 */
export function createSimulatedConsoleSpeakerHost(options: Readonly<{
  people: ChatPeople;
  /**
   * The adapter alias an owning plugin has in the current generation, whether it is a local
   * simulation, and whether it is a trusted one (its package may speak for the Console user).
   */
  adapterOf: (owner: PluginId) => Readonly<{ alias: string; simulated: boolean; trusted: boolean }> | undefined;
  conversationKey: (conversation: ConversationRef) => string | undefined;
  /** The instance HTTP Host's issuance check; absent means every principal is refused. */
  isHostIssuedPrincipal: HostIssuedPrincipalCheck | undefined;
  onSaved?: () => void;
}>): SimulatedConsoleSpeakerHost {
  return Object.freeze({
    ensure: async ({ owner, conversation, principal }: Parameters<SimulatedConsoleSpeakerHost['ensure']>[0]) => {
      const user = consoleSpeakerUser(principal, options.isHostIssuedPrincipal);
      const adapter = options.adapterOf(owner);
      if (!adapter?.simulated || !adapter.trusted) throw new Error('not a trusted local simulation adapter of the current generation');
      let key: string | undefined;
      try { key = options.conversationKey(conversation); } catch { key = undefined; }
      if (key === undefined || chatScopeAdapter(key) !== adapter.alias) throw new Error('the conversation is not on this adapter');
      const result = await options.people.ensureSimulatedIdentities({ consoleUserId: user.userId,
        ...(user.displayName ? { consoleDisplayName: user.displayName } : {}), aliases: [adapter.alias], canManageGlobal: user.canManageGlobal });
      if (result.status === 'saved') options.onSaved?.();
    },
  });
}

/** Console user lifecycle reasons that end a person ↔ Console link (`ConsoleCredentialRevocationReason`). */
const LINK_ENDING_REASONS: ReadonlySet<string> = new Set(['deleted', 'disabled']);
/** How often the 90-day display name cache is swept (ADR 0060 Q11). */
const SIGHTING_SWEEP_MS = 24 * 60 * 60_000;

export interface FeatureHost {
  readonly stores: FeatureStores;
  readonly roles: InstanceChatRoleService;
  /** Blocked chat users (`ImRuntime` `blockedSender`, `chat-blocks.*`, `拉黑`). */
  readonly blocks: ChatBlockStore;
  /** A global owner with an identity on the account's adapter (owner approval address). */
  resolveEndpointOwner(alias: string, endpointId: string): string | undefined;
  readonly selfService: FeatureSelfServiceConfig;
  /** Read-only chat roles for plugins (`chatRolesToken`, ADR 0060 §6). */
  readonly reader: ChatRoleReader;
  /** ADR 0060 §3.3: the first global owner without a Console (open while there is none). */
  readonly claim: ChatOwnerClaim;
  /** ADR 0060 §2: people behind chat identities. */
  readonly people: ChatPeople;
  /** Inbound sightings (`createSenderEnricher({ observe })`): display name cache, recent speakers. */
  observe(sighting: ChatIdentitySighting): void;
  /** Root resources: the conversation reader, the load step and (when enabled) the chat commands. */
  install(deps: Readonly<{
    context: Omit<FeatureRpcContext, 'authorize' | 'actor' | 'allowedFields' | 'authScope' | 'stores'>;
    audit?: (entry: ConsoleAuditEntry) => void;
  }>): RootResourceInstaller;
}

/** Newest conversation events scanned for the Console's recent-conversation list. */
export const RECENT_EVENT_WINDOW = 5_000;

/** Must be created before the DatabaseHost starts (tables are defined here). */
export function createFeatureHost(options: FeatureHostOptions): FeatureHost {
  defineFeatureOverrideTable(options.database);
  defineChatRoleTable(options.database);
  defineChatPrincipalTables(options.database);
  defineChatBlockTable(options.database);
  const selfService = readFeatureSelfServiceConfig(options.hostConfig);
  const overrides = new FeatureOverrideStore({ database: options.database });
  const roles: InstanceChatRoleService = new ChatRoleService({ store: new ChatRoleStore({
    database: options.database,
    ...(options.projectRoot ? { projectRoot: options.projectRoot } : {}),
    onMalformed: ids => getLogger('chat-roles').warn(`聊天角色：${ids.length} 条已保存的授予格式不对，不生效（chat_roles 行 ${ids.slice(0, 5).join('、')}${ids.length > 5 ? ' 等' : ''}）`),
    onMigrated: ({ migrated, backup }) => getLogger('chat-roles').info(`聊天角色：${migrated} 条授予已迁移为「人」模型（ADR 0060）`
      + (backup ? `；迁移前的数据已导出到 ${backup}` : '')),
  }) });
  const blocks = new ChatBlockStore({ roles, database: options.database });
  // Owner approvals (tool hard gate, self-changes) grant host-wide authority, so only a global
  // owner with an identity on this adapter is asked (ADR 0056 §2); account-level owners are not.
  const resolveEndpointOwner = (alias: string, _endpointId: string): string | undefined => {
    try { return roles.ownersOf('', alias)[0]; } catch { return undefined; }
  };
  /**
   * Recently active conversations, newest first. Reads only the newest {@link RECENT_EVENT_WINDOW}
   * events by primary key (no whole-table aggregation), keeps each conversation's latest event and
   * stops at `limit` distinct keys.
   */
  const recentConversations = async (limit: number): Promise<readonly FeatureRecentConversation[]> => {
    const raw = options.database.started ? options.database.getRawDatabase() as { models?: Map<string, unknown> } | undefined : undefined;
    type Selection = PromiseLike<Record<string, unknown>[]> & {
      orderBy?(field: string, direction?: 'ASC' | 'DESC'): Selection;
      limit(count: number): Selection;
    };
    const model = raw?.models?.get('conversation_events') as { select(...fields: string[]): Selection } | undefined;
    if (!model) throw new Error('conversation store unavailable');
    const query = model.select('id', 'time', 'endpoint_id', 'conversation_kind', 'conversation_id');
    if (typeof query.orderBy !== 'function') throw new Error('conversation store cannot order events');
    const rows = await query.orderBy('id', 'DESC').limit(RECENT_EVENT_WINDOW);
    const lease = options.snapshots().acquire();
    try {
      const seen = new Map<string, FeatureRecentConversation>();
      for (const row of rows) {
        if (seen.size >= limit) break;
        try {
          const endpoint = decodeStorageIdentity(String(row.endpoint_id));
          const id = decodeStorageIdentity(String(row.conversation_id));
          const key = resolveEndpointFeatureKey(lease.value, endpoint, undefined, { kind: row.conversation_kind, id });
          if (!key || key.split('/').length < 3 || seen.has(key)) continue;
          const time = Number(row.time);
          seen.set(key, Object.freeze({ key, ...(Number.isFinite(time) && time > 0 ? { lastActiveAt: time } : {}) }));
        } catch { /* undecodable identity: skipped */ }
      }
      return Object.freeze([...seen.values()]);
    } finally { lease.release(); }
  };
  let audit: ChatRoleAudit | undefined;
  const adapterKind = () => {
    const lease = options.snapshots().acquire();
    try { return chatRoleMigrationAdapterKinds(lease.value); } finally { lease.release(); }
  };
  const chatRoleImports = options.projectRoot
    ? new ChatRoleImportBook({ projectRoot: options.projectRoot, roles: () => roles, adapterKind, audit: entry => audit?.(entry) })
    : undefined;
  // While a generation activates, its candidate snapshot (the current one is the previous generation).
  let activating: RuntimeSnapshot | undefined;
  const adapterLandscape = () => {
    if (activating) return chatAdapterLandscape(activating);
    const lease = options.snapshots().acquire();
    try { return chatAdapterLandscape(lease.value); } finally { lease.release(); }
  };
  const claim = new ChatOwnerClaim({ roles, ...(options.projectRoot ? { projectRoot: options.projectRoot } : {}),
    logger: getLogger('chat-roles'), audit: () => audit, adapters: adapterLandscape });
  const people = new ChatPeople({ store: roles.store, audit: () => audit });
  const bindCodes = new ChatIdentityBindCodes({ people });
  options.gatewayMessages?.onMessage(message => {
    if (message.type !== 'principal-revoked') return;
    // Any revocation (bindings changed, password reset, disabled, deleted) drops an open bind
    // code: it may have been created with a global iam.manage the user no longer holds.
    bindCodes.revoke(message.payload.principalId);
    if (!LINK_ENDING_REASONS.has(message.payload.reason ?? '')) return;
    void people.consoleUserRemoved(message.payload.principalId, message.payload.reason!)
      .catch(error => getLogger('chat-roles').warn(`Chat principal link not removed: ${(error as Error).message}`));
  });
  const conversationKey = (conversation: ConversationRef) => {
    const lease = options.snapshots().acquire();
    try { return resolveEndpointFeatureKey(lease.value, conversation.endpoint.id, undefined, conversation); }
    finally { lease.release(); }
  };
  const reader = createChatRoleReader({
    roles: () => roles,
    conversationKey,
    subscribe: listener => roles.store.subscribe(listener),
    // ADR 0060 §5.4: the Sandbox speaks as the person linked to the authenticated Console user.
    consolePrincipal: consoleUserId => people.store.principals.linkOfConsoleUser(consoleUserId)?.principalId,
  });
  // #1250 sandbox-speak-as-me: the Sandbox creates the caller's `console-<userId>` identity on the
  // first 「以我的聊天身份发言」 message (the same write and threshold as `chat-identities.simulated.ensure`).
  // A Root-private port the Adapter Feature hands only to trusted `runtime.sandbox` Adapters
  // (`isTrustedSimulationAdapter`), bound to their owner — never on the plugin-wide `chatRolesToken`.
  // The Adapter reports the Console principal of its socket; the port accepts it only when this
  // instance's HTTP Host issued that very object (`isHostIssuedPrincipal`) and reads the permissions
  // from it — a look-alike object built by the Adapter is refused.
  const consoleSpeakerHost = createSimulatedConsoleSpeakerHost({
    people,
    adapterOf: owner => {
      const lease = options.snapshots().acquire();
      try {
        const node = lease.value.tree.get(owner);
        const alias = node?.instanceKey;
        if (!alias) return undefined;
        const simulated = chatRoleMigrationAdapterKinds(lease.value)(alias) === 'simulated';
        return Object.freeze({ alias, simulated, trusted: simulated && isTrustedSimulationAdapterPackage(node.packageName) });
      } finally { lease.release(); }
    },
    conversationKey,
    isHostIssuedPrincipal: options.isHostIssuedPrincipal,
    onSaved: () => publishEvent?.('chat-principals:updated', {}),
  });
  // Console-given conversation names (Sandbox sessions) so override lists show more than an id (#1250).
  const conversationNames = (keys: readonly string[]) => readWorkspaceConversationNames(options.database, options.snapshots(), keys);
  const stores: FeatureStores = Object.freeze({ overrides, roles, blocks, recentConversations, conversationNames, claim, people, bindCodes,
    chatRoleAudit: () => audit,
    ...(chatRoleImports ? { chatRoleImports } : {}),
    ...(options.personalPrincipalImports ? { personalPrincipalImports: options.personalPrincipalImports } : {}) });
  let loaded = false;
  let publishEvent: ((type: string, data: unknown) => void) | undefined;
  const install: FeatureHost['install'] = deps => context => {
    if (deps.audit) audit = deps.audit;
    if (deps.context.publishEvent) publishEvent = deps.context.publishEvent;
    context.resources.provide(featureConversationOverridesToken, overrides.reader);
    context.resources.provide(chatRolesToken, reader);
    context.resources.provide(simulatedConsoleSpeakerToken, consoleSpeakerHost);
    context.handoff.add({
      activateNext: async signal => {
        signal.throwIfAborted();
        let candidate: RuntimeSnapshot | undefined;
        try { candidate = context.readCandidateSnapshot?.(); } catch { candidate = undefined; }
        if (!loaded) {
          await overrides.load(id => getLogger('feature').warn(`Skipped malformed feature override ${id}`));
          await loadChatRoles(roles.store, { signal, warn: message => getLogger('chat-roles').warn(message) });
          await blocks.load();
          await options.afterLoad?.(roles, candidate, overrides, audit);
          loaded = true;
          const sweep = () => void people.expireSightings().catch(() => undefined);
          sweep();
          setInterval(sweep, SIGHTING_SWEEP_MS).unref?.();
        }
        // #1250: every generation (adapters may have been added or removed): whether an owner exists
        // (owners only on simulated ids do not count) and the claim's `simulationOnly` guidance.
        activating = candidate;
        try {
          await claim.refresh().catch(error => getLogger('chat-roles').warn(`Chat owner claim unavailable: ${(error as Error).message}`));
        } finally { activating = undefined; }
      },
    });
    installChatOwnerClaim({ claim, snapshots: options.snapshots() })(context);
    installChatIdentityBind({ codes: bindCodes, snapshots: options.snapshots() })(context);
    installChatBlockCommands({
      blocks, roles, snapshots: options.snapshots(),
      ...(deps.context.publishEvent ? { publishEvent: deps.context.publishEvent } : {}),
      ...(deps.audit ? { audit: deps.audit } : {}),
    })(context);
    installFeatureSelfService({
      config: selfService, roles, snapshots: options.snapshots(),
      context: { ...deps.context, stores },
      ...(deps.context.publishEvent ? { publishEvent: deps.context.publishEvent } : {}),
      ...(deps.audit ? { audit: deps.audit } : {}),
    })(context);
  };
  const observe = (sighting: ChatIdentitySighting) => { if (loaded) people.observe(sighting); };
  return Object.freeze({ stores, roles, blocks, reader, claim, people, observe, resolveEndpointOwner, selfService, install });
}
