/**
 * ADR 0050 §8 / ADR 0055 §6 / ADR 0057 §2: `feature.*` Console RPC over the layered feature
 * configuration.
 *
 * The global level is the Plugin's config block in the configuration file (edited through the
 * Console configuration form). The adapter, endpoint and conversation levels write the instance's
 * database store (`feature_overrides`): revision compare-and-swap per row, effective at once (no
 * reload, no restart). `revision` / `expectedRevision` of those levels is the stored row's
 * revision (`'0'` when none exists); for adapter / endpoint writes the configuration revision
 * returned by `feature.list` / `feature.matrix` is still accepted (no row check) so Console
 * builds that predate the store keep working.
 *
 * The global switch (`disable_plugins`) is plugin lifecycle: on the Console it is a management
 * gateway transaction (`plugin.manage`, stop → write → start with rollback, ADR 0054 §4) that the
 * gateway answers before forwarding, so the Console context here refuses it (409
 * `gateway-required`, also under `zhin start --standalone`). Only the in-chat `功能 确认` path
 * still passes {@link FeatureRpcContext.setGlobalEnabled} (write + instance restart).
 *
 * Enable rule (ADR 0050 §4): a level may only change its switch while every level above it is
 * enabled; below a disabled level every switch is locked (409 `locked`). "Enabled" is never
 * stored below global: enabling removes the level's switch.
 */
import {
  FEATURE_RPC, FEATURE_RPC_PERMISSIONS,
  type ConsoleConfigPatchRequest, type ConsoleConfigPatchResult, type ConsoleFeatureConversationSummary,
  type ConsoleFeatureConversationsResult, type ConsoleFeatureGetResult, type ConsoleFeatureLevel, type ConsoleFeatureListResult,
  type ConsoleFeatureLock, type ConsoleFeatureMatrixCell, type ConsoleFeatureMatrixResult, type ConsoleFeatureMatrixRow,
  type ConsoleFeaturePermission, type ConsoleFeatureRpcType, type ConsoleFeatureSummary, type ConsoleFeatureWarning,
  type ConsoleFeatureWriteResult, type ConsoleFeatureOverrideOperator, type ConsoleFeatureCapabilities,
} from '@zhin.js/console';
import {
  FEATURE_ENABLED_KEY, FEATURE_OVERRIDES_KEY, featureConversationEntry, parseFeatureConversationKey,
  readStoredFeatureOverrides, resolveFeatureEnabled, resolveLayeredConfig,
  type FeatureConfigLevel, type FeatureOverrideEntry, type PluginId, type RuntimeConfigDocument, type RuntimeSnapshot, type SnapshotReader,
} from '@zhin.js/kernel';
import {
  collectFeatureOverrideWarnings, overridableFields, readFeatureConversationDeclaration, readFeatureLevels, validateStoredFeatureOverride,
  type JsonSchema,
} from '@zhin.js/runtime';
import { maskConfigValue } from '@zhin.js/gateway/config';
import { DATABASE_BUSY_CODE, DATABASE_BUSY_MESSAGE, isDatabaseBusyError, PLUGIN_SWITCH_REQUIRES_GATEWAY } from '@zhin.js/http';
import { AMBIENT_ENGAGE_FIELD, AMBIENT_FEATURE_ID, resolveAmbientSwitchAt } from '@zhin.js/core/runtime';
import type { ConsoleRpcComposition } from './rpc-composition.js';
import type { FeatureOverrideStore } from './feature-override-store.js';
import { FeatureOverrideConflictError, FeatureOverrideStorageUnavailableError } from './feature-override-store.js';

const FEATURE_RPC_TYPES: Readonly<Record<ConsoleFeatureRpcType, ConsoleFeaturePermission>> = FEATURE_RPC_PERMISSIONS;

/** Process-owned stores behind the adapter / endpoint / conversation levels (ADR 0057 §2); chat roles are ADR 0056's. */
export interface FeatureStores {
  readonly overrides: FeatureOverrideStore;
  /** Chat roles (ADR 0056), served by `chat-roles.*`. */
  readonly roles?: import('../chat-roles.js').InstanceChatRoleService;
  /** Blocked chat users, served by `chat-blocks.*`. */
  readonly blocks?: import('../chat-blocks.js').ChatBlockStore;
  /** Known recent conversations (keys), newest first; best effort. */
  readonly recentConversations?: (limit: number) => Promise<readonly FeatureRecentConversation[]>;
  /** ADR 0060 §3.3: whether a claim code is open (no global owner yet). */
  readonly claim?: Pick<import('../chat-owner-claim.js').ChatOwnerClaim, 'active'>;
  /** ADR 0060 §4.2: the role migration record (`chat-roles.imports.*`, `chat-roles.imported` / `import-pending`). */
  readonly chatRoleImports?: import('../chat-role-migration.js').ChatRoleImportBook;
  /** ADR 0060 §2: people behind chat identities (`chat-principals.*`, `chat-identities.*`). */
  readonly people?: import('../chat-people.js').ChatPeople;
  /** ADR 0060 §2.4: open bind codes (`chat-identities.bind-code.create`). */
  readonly bindCodes?: import('../chat-identity-bind.js').ChatIdentityBindCodes;
  /** ADR 0060 §4.1 (P3): the `ai.personalPrincipals` import record. */
  readonly personalPrincipalImports?: import('../chat-personal-principals.js').PersonalPrincipalImportBook;
  /** The instance audit sink of the current generation (chat role decisions made in the Console). */
  readonly chatRoleAudit?: () => import('../chat-role-migration.js').ChatRoleAudit | undefined;
  /** Display names of conversation keys the instance can resolve (#1250); best effort, missing keys have none. */
  readonly conversationNames?: (keys: readonly string[]) => Promise<ReadonlyMap<string, string>>;
}

function conversationDeclaration(schema: JsonSchema | undefined): { conversationFields: readonly string[]; selfServiceFields: readonly string[] } {
  try {
    const { conversationFields, selfServiceFields } = readFeatureConversationDeclaration(schema);
    return { conversationFields, selfServiceFields };
  } catch {
    return { conversationFields: Object.freeze([]), selfServiceFields: Object.freeze([]) };
  }
}

export interface FeatureRecentConversation {
  readonly key: string;
  readonly name?: string;
  readonly lastActiveAt?: number;
}

/** What the RBAC layer (ADR 0049) checks; `level` / `key` are present for per-feature requests. */
export interface FeatureRpcAuthorization {
  readonly type: ConsoleFeatureRpcType;
  readonly permission: ConsoleFeaturePermission;
  readonly plugin?: string;
  readonly level?: ConsoleFeatureLevel;
  readonly key?: string;
}
/** Return false (or throw) to deny. Without it every call is denied (deny by default). */
export type FeatureRpcAuthorizer = (request: FeatureRpcAuthorization) => boolean | Promise<boolean>;

export interface FeatureRpcConfigurationPort {
  readProject?(request: Readonly<{ path?: readonly string[]; reveal?: boolean }>): Promise<Readonly<{ revision: string; exists: boolean; value?: unknown }>>;
  patch(request: ConsoleConfigPatchRequest): Promise<ConsoleConfigPatchResult>;
}

export interface FeatureRpcContext {
  readonly authScope: string;
  readonly configuration: FeatureRpcConfigurationPort;
  readonly snapshots?: Pick<SnapshotReader, 'acquire'>;
  /**
   * Global level, in-chat only (`功能 确认`): writes `disable_plugins`, then {@link requestRestart}.
   * The Console context never sets it: there the global switch is a gateway transaction and is
   * refused here (409 `gateway-required`).
   */
  readonly setGlobalEnabled?: (instanceKey: string, enabled: boolean) => Promise<unknown>;
  readonly requestRestart?: () => void;
  readonly publishEvent?: (type: string, data: unknown) => void;
  readonly authorize?: FeatureRpcAuthorizer;
  /** Adapter / endpoint / conversation levels; without them those calls answer 503. */
  readonly stores?: FeatureStores;
  /** Recorded as `updated_by` (e.g. `user:<id>` or `chat:<alias>:<userId>`). */
  readonly actor?: string;
  /** Structured writer stored with `actor` (who: chat identity or Console principal; through: chat / console / cli). */
  readonly operator?: ConsoleFeatureOverrideOperator;
  /**
   * Whether replies may carry Console-given conversation names (Sandbox workspace directory,
   * `endpoint.view` in the Console). Undefined: allowed.
   */
  readonly mayViewConversationNames?: () => boolean;
  /**
   * Narrows the fields a caller may write at `level` (in-chat: `selfServiceFields`, or the
   * Plugin's `chatAdminFields` above the conversation level). Undefined: no extra limit.
   */
  readonly allowedFields?: (schema: JsonSchema | undefined, level: ConsoleFeatureLevel) => readonly string[] | undefined;
  /**
   * Whether this caller may write values containing environment references (`${…}` /
   * `env://…`). Stored overrides are never environment-expanded (the value is kept literally),
   * but a reference is still refused unless the caller may edit `.env` itself. Absent: never
   * (chat self-service); the Console grants it to principals that may edit `.env` themselves.
   */
  readonly mayReferenceEnvironment?: () => boolean;
}

/** True when `value` (keys included) contains a `${…}` or `env://` reference anywhere. */
export function containsEnvironmentReference(value: unknown, depth = 0): boolean {
  if (depth > 32) return true;
  if (typeof value === 'string') return value.includes('${') || /env:\/\//iu.test(value);
  if (Array.isArray(value)) return value.some(item => containsEnvironmentReference(item, depth + 1));
  if (record(value)) {
    return Object.entries(value).some(([key, item]) => containsEnvironmentReference(key, depth + 1) || containsEnvironmentReference(item, depth + 1));
  }
  return false;
}

/** Refuses (400 `environment-reference`) a write that would plant an environment reference. */
export function assertNoEnvironmentReference(context: Pick<FeatureRpcContext, 'mayReferenceEnvironment'>, value: unknown): void {
  if (!containsEnvironmentReference(value)) return;
  let allowed: boolean;
  try { allowed = context.mayReferenceEnvironment?.() === true; } catch { allowed = false; }
  if (!allowed) {
    throw new FeatureRpcError(400, '值不能包含环境变量引用（${…} / env://）', { code: 'environment-reference' });
  }
}

export interface FeatureRpcReply {
  readonly status: number;
  readonly body: Record<string, unknown>;
}

export class FeatureRpcError extends Error {
  constructor(readonly status: number, message: string, readonly extra: Readonly<Record<string, unknown>> = {}) {
    super(message); this.name = 'FeatureRpcError';
  }
}

const LOCK_LABEL: Readonly<Record<ConsoleFeatureLock, string>> = { global: '全局', adapter: '适配器', endpoint: '账号' };
const locked = (lockedBy: ConsoleFeatureLock): never => {
  throw new FeatureRpcError(409, `已被${LOCK_LABEL[lockedBy]}层停用，下级开关已锁定`, { code: 'locked', lockedBy });
};
const invalid = (message: string): never => { throw new FeatureRpcError(400, message); };

type Record_ = Record<string, unknown>;
const record = (value: unknown): value is Record_ => !!value && typeof value === 'object' && !Array.isArray(value);
const INSTANCE_PATH = /^[a-z0-9][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*)*$/u;
const ADAPTER_KEY = /^[a-z0-9][a-z0-9-]*$/u;
const ENDPOINT_KEY = /^[a-z0-9][a-z0-9-]*\/[^/~\0]{1,128}$/u;
const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);
/** Framework-injected fields: shown nowhere in the feature editor. */
const RESERVED_FIELDS = new Set(['commandNamespace', 'disabledCommands', FEATURE_OVERRIDES_KEY]);

/** Context from the Console RPC composition; `authorize` is the RBAC (ADR 0049) hook. */
export function createFeatureRpcContext(
  composition: Pick<ConsoleRpcComposition, 'configuration' | 'snapshots' | 'hub' | 'featureStores'>,
  authScope: string,
  authorize?: FeatureRpcAuthorizer,
  actor?: string,
  mayReferenceEnvironment?: () => boolean,
  operator?: ConsoleFeatureOverrideOperator,
  mayViewConversationNames?: () => boolean,
): FeatureRpcContext {
  return Object.freeze({
    authScope,
    ...(operator ? { operator } : {}),
    ...(mayViewConversationNames ? { mayViewConversationNames } : {}),
    ...(mayReferenceEnvironment ? { mayReferenceEnvironment } : {}),
    ...(composition.featureStores ? { stores: composition.featureStores } : {}),
    ...(actor ? { actor } : {}),
    configuration: composition.configuration,
    ...(composition.snapshots ? { snapshots: composition.snapshots } : {}),
    // No setGlobalEnabled: the Console's global switch is the gateway's transaction (ADR 0054 §4).
    publishEvent: (type: string, data: unknown) => composition.hub.publish(type, data),
    ...(authorize ? { authorize } : {}),
  });
}

/** Dispatches `feature.*`; null means the type belongs elsewhere. */
export async function dispatchFeatureConsoleRpc(message: Record_, context: FeatureRpcContext): Promise<FeatureRpcReply | null> {
  const type = typeof message.type === 'string' ? message.type : '';
  if (!Object.hasOwn(FEATURE_RPC_TYPES, type)) return null;
  const rpc = type as ConsoleFeatureRpcType;
  const requestId = message.requestId;
  const input = record(message.data) ? message.data : message;
  try {
    const data = await handle(rpc, input, context);
    return { status: 200, body: { success: true, data, type: rpc, requestId } };
  } catch (error) {
    // A reply, not a throw: the chat commands (`feature-self-service.ts`) call this too, and audit the refusal.
    if (isDatabaseBusyError(error)) {
      return { status: 503, body: { success: false, code: DATABASE_BUSY_CODE, error: DATABASE_BUSY_MESSAGE, type: rpc, requestId } };
    }
    const status = error instanceof FeatureRpcError ? error.status : error instanceof FeatureOverrideConflictError ? 409
      : error instanceof FeatureOverrideStorageUnavailableError ? 503 : 500;
    const text = error instanceof FeatureRpcError ? error.message
      : error instanceof FeatureOverrideConflictError ? '覆盖已被其他地方修改，请刷新后重试'
        : error instanceof FeatureOverrideStorageUnavailableError ? error.message : '功能配置操作失败';
    const extra = error instanceof FeatureRpcError ? error.extra
      : error instanceof FeatureOverrideConflictError ? { code: 'conflict' }
        : error instanceof FeatureOverrideStorageUnavailableError ? { code: error.code } : {};
    return { status, body: { success: false, ...extra, error: text, type: rpc, requestId } };
  }
}

async function authorize(context: FeatureRpcContext, request: Omit<FeatureRpcAuthorization, 'permission'>): Promise<void> {
  const full: FeatureRpcAuthorization = { ...request, permission: FEATURE_RPC_TYPES[request.type] };
  let allowed: boolean;
  try {
    // Deny by default: the ADR 0049 permission hook is the only authority (scopes were removed).
    allowed = context.authorize ? await context.authorize(full) === true : false;
  } catch {
    allowed = false;
  }
  if (!allowed) throw new FeatureRpcError(403, `没有 ${full.permission} 权限`);
}

function requireString(input: Record_, key: string): string {
  const value = input[key];
  if (typeof value !== 'string' || !value) invalid(`缺少 ${key}`);
  return value as string;
}

function readTarget(input: Record_, overrideOnly: boolean): { plugin: string; level: ConsoleFeatureLevel; key?: string } {
  const plugin = requireString(input, 'plugin');
  if (!INSTANCE_PATH.test(plugin)) invalid('plugin 必须是插件实例别名');
  const { level, key } = readScope(input);
  if (overrideOnly && level === 'global') invalid('全局层请直接编辑插件配置');
  return { plugin, level, ...(key !== undefined ? { key } : {}) };
}

/** `level` + `key` of a scope (shared with `chat-roles.*`); throws a 400 FeatureRpcError. */
export function readScope(input: Record_): { level: ConsoleFeatureLevel; key?: string } {
  const level = input.level;
  if (level !== 'global' && level !== 'adapter' && level !== 'endpoint' && level !== 'conversation') {
    invalid('level 只能是 global、adapter、endpoint 或 conversation');
  }
  if (level === 'global') {
    if (input.key !== undefined && input.key !== '') invalid('global 层不需要 key');
    return { level };
  }
  const key = requireString(input, 'key');
  if (level === 'conversation') {
    // Each part is validated by the parser (alias, endpoint id ≤ 128, conversation id 1–256 before
    // escaping); the length guard only bounds the parse work, above any key the Runtime can form.
    if (key.length > 4096 || !parseFeatureConversationKey(key)) invalid('key 必须是 <适配器别名>/<账号 id>/<group|private|channel>:<会话 id>（会话 id 中的 % 与 / 转义为 %25 / %2F）');
    return { level, key };
  }
  if (!(level === 'adapter' ? ADAPTER_KEY : ENDPOINT_KEY).test(key)) {
    invalid(level === 'adapter' ? 'key 必须是适配器实例别名' : 'key 必须是 <适配器别名>/<账号 id>');
  }
  return { level: level as ConsoleFeatureLevel, key };
}

interface State {
  readonly revision: string;
  readonly document: RuntimeConfigDocument;
  readonly snapshot?: RuntimeSnapshot;
}

async function readState(context: FeatureRpcContext, run: (state: State) => unknown): Promise<unknown> {
  if (!context.configuration.readProject) throw new FeatureRpcError(503, '配置读取不可用');
  const read = await context.configuration.readProject({ reveal: true });
  const document = (read.exists && record(read.value) ? read.value : {}) as RuntimeConfigDocument;
  const lease = context.snapshots?.acquire();
  try { return await run({ revision: read.revision, document, ...(lease ? { snapshot: lease.value } : {}) }); }
  finally { lease?.release(); }
}

function declaredInstances(document: RuntimeConfigDocument): readonly string[] {
  return record(document.plugins) ? Object.keys(document.plugins) : [];
}

function blockOf(document: RuntimeConfigDocument, plugin: string): Record_ | undefined {
  let value: unknown = document;
  for (const segment of plugin.split('/')) {
    if (!record(value) || !Object.hasOwn(value, segment)) return undefined;
    value = value[segment];
  }
  return record(value) ? value : undefined;
}

function requireDeclared(document: RuntimeConfigDocument, plugin: string): void {
  if (!declaredInstances(document).includes(plugin.split('/')[0]!)) throw new FeatureRpcError(404, `未声明的插件实例：${plugin}`);
}

function nodeOf(snapshot: RuntimeSnapshot | undefined, plugin: string) {
  return snapshot?.tree.get(`root/${plugin}` as PluginId);
}

function ownSchema(snapshot: RuntimeSnapshot | undefined, plugin: string): JsonSchema | undefined {
  return nodeOf(snapshot, plugin)?.configSchema as JsonSchema | undefined;
}

function businessFields(schema: JsonSchema | undefined): readonly string[] {
  const properties = schema && record(schema.properties) ? Object.keys(schema.properties) : [];
  return properties.filter(field => !RESERVED_FIELDS.has(field));
}

function globallyEnabled(document: RuntimeConfigDocument, plugin: string): boolean {
  const disabled = Array.isArray(document.disable_plugins) ? document.disable_plugins : [];
  return !disabled.includes(plugin.split('/')[0]!);
}

/** Top-level instance aliases that provide adapter Endpoints in the current generation. */
function adapterAliases(snapshot: RuntimeSnapshot | undefined): readonly string[] {
  if (!snapshot) return [];
  const owners = new Set([...snapshot.capabilities.values()].filter(slot => String(slot.feature) === 'zhin.adapter').map(slot => slot.owner));
  return [...owners].flatMap(owner => {
    const node = snapshot.tree.get(owner);
    return node && node.parent === snapshot.root ? [node.instanceKey] : [];
  }).sort();
}

function displayName(snapshot: RuntimeSnapshot | undefined, plugin: string): string {
  return nodeOf(snapshot, plugin)?.metadata?.displayName ?? plugin;
}

function displayNameI18n(snapshot: RuntimeSnapshot | undefined, plugin: string): Pick<ConsoleFeatureSummary, 'displayNameI18n'> {
  const translations = nodeOf(snapshot, plugin)?.metadata?.displayNameI18n;
  return translations && Object.keys(translations).length ? { displayNameI18n: Object.freeze({ ...translations }) } : {};
}

const CAPABILITY_FEATURES = { commands: 'zhin.command', components: 'zhin.component', tools: 'zhin.agent-tool' } as const;

/** Convention capabilities owned directly by `owner` (not its children), by local name (#1250). */
function capabilitiesOf(snapshot: RuntimeSnapshot | undefined, owner: PluginId | undefined): ConsoleFeatureCapabilities {
  const collect = (feature: string): readonly string[] => !snapshot || !owner ? Object.freeze([])
    : Object.freeze([...new Set([...snapshot.capabilities.values()]
      .filter(slot => slot.owner === owner && String(slot.feature) === feature).map(slot => slot.localName))].sort());
  return Object.freeze({ commands: collect(CAPABILITY_FEATURES.commands), components: collect(CAPABILITY_FEATURES.components),
    tools: collect(CAPABILITY_FEATURES.tools) });
}

/**
 * The project's root plugin as a matrix row (#1250): its convention commands (`/hello`, `/card`, …)
 * are features too, but it has no instance alias and cannot be switched off. Shown only when it
 * contributes something.
 */
function rootMatrixRow(state: State, aliases: readonly string[]): ConsoleFeatureMatrixRow | undefined {
  const snapshot = state.snapshot;
  if (!snapshot) return undefined;
  const capabilities = capabilitiesOf(snapshot, snapshot.root);
  if (capabilities.commands.length + capabilities.components.length + capabilities.tools.length === 0) return undefined;
  const root = snapshot.tree.get(snapshot.root);
  const on = Object.freeze({ enabled: true, overridden: false });
  const translations = root?.metadata?.displayNameI18n;
  return Object.freeze({
    plugin: '', displayName: root?.metadata?.displayName ?? (root?.packageName ? `本项目（${root.packageName}）` : '本项目'),
    ...(translations && Object.keys(translations).length ? { displayNameI18n: Object.freeze({ ...translations }) } : {}),
    kind: 'root', readOnly: true, capabilities,
    global: on, adapters: Object.freeze(Object.fromEntries(aliases.map(alias => [alias, on]))),
  });
}

function listFeatures(state: State): ConsoleFeatureListResult {
  const adapters = new Set(adapterAliases(state.snapshot));
  const features: ConsoleFeatureSummary[] = [];
  const visit = (plugin: string): void => {
    const schema = ownSchema(state.snapshot, plugin);
    let levels: readonly ConsoleFeatureLevel[];
    try { levels = readFeatureLevels(schema); } catch { levels = ['global']; }
    features.push(Object.freeze({
      plugin, displayName: displayName(state.snapshot, plugin), ...displayNameI18n(state.snapshot, plugin), levels,
      hasSchema: businessFields(schema).length > 0, globalEnabled: globallyEnabled(state.document, plugin),
      ...conversationDeclaration(schema),
      ...(adapters.has(plugin) ? { adapter: true } : {}),
      kind: adapters.has(plugin) ? 'adapter' : 'plugin',
      capabilities: capabilitiesOf(state.snapshot, nodeOf(state.snapshot, plugin)?.id),
    }));
    for (const child of nodeOf(state.snapshot, plugin)?.children ?? []) {
      const childNode = state.snapshot?.tree.get(child);
      if (childNode) visit(`${plugin}/${childNode.instanceKey}`);
    }
  };
  for (const plugin of declaredInstances(state.document)) visit(plugin);
  return Object.freeze({ revision: state.revision, features: Object.freeze(features) });
}

function endpointColumns(state: State, context: FeatureRpcContext, alias: string): readonly string[] {
  const ids = new Set<string>();
  const endpoints = blockOf(state.document, alias)?.endpoints;
  if (Array.isArray(endpoints)) for (const item of endpoints) if (record(item) && typeof item.id === 'string') ids.add(item.id);
  const declared = new Set(declaredInstances(state.document));
  for (const row of context.stores?.overrides.list('endpoint') ?? []) {
    if (declared.has(row.plugin.split('/')[0]!) && row.key.startsWith(`${alias}/`)) ids.add(row.key.slice(alias.length + 1));
  }
  return [...ids].sort();
}

/** Stored adapter / endpoint entries above (and at) `key` for `plugin`. */
function storedOverrides(context: FeatureRpcContext, plugin: string, key: string | undefined) {
  return readStoredFeatureOverrides(context.stores?.overrides.reader, plugin, key ?? '');
}

/** Every stored adapter / endpoint entry of `plugin`, shaped like the legacy `overrides` block (warnings only). */
function allStoredOverrides(context: FeatureRpcContext, plugin: string): Record_ {
  const adapters: Record<string, FeatureOverrideEntry> = {};
  const endpoints: Record<string, FeatureOverrideEntry> = {};
  for (const row of context.stores?.overrides.list() ?? []) {
    if (row.plugin !== plugin || row.level === 'conversation') continue;
    (row.level === 'adapter' ? adapters : endpoints)[row.key] = featureConversationEntry(row)!;
  }
  return { ...(Object.keys(adapters).length ? { adapters } : {}), ...(Object.keys(endpoints).length ? { endpoints } : {}) };
}

function matrix(state: State, context: FeatureRpcContext): ConsoleFeatureMatrixResult {
  const perPlugin = new Map<string, Record<string, Record<string, number>>>();
  const conversations = new Map<string, Set<string>>();
  for (const row of context.stores?.overrides.list('conversation') ?? []) {
    const ref = parseFeatureConversationKey(row.key);
    if (!ref) continue;
    const counts = perPlugin.get(row.plugin) ?? {};
    const byEndpoint = counts[ref.adapter] ??= {};
    byEndpoint[ref.endpointId] = (byEndpoint[ref.endpointId] ?? 0) + 1;
    perPlugin.set(row.plugin, counts);
    const endpointKey = `${ref.adapter}\0${ref.endpointId}`;
    const keys = conversations.get(endpointKey) ?? new Set<string>();
    keys.add(row.key);
    conversations.set(endpointKey, keys);
  }
  const totals: Record<string, Record<string, number>> = {};
  for (const [endpointKey, keys] of conversations) {
    const [alias, endpointId] = endpointKey.split('\0') as [string, string];
    (totals[alias] ??= {})[endpointId] = keys.size;
  }
  const aliases = adapterAliases(state.snapshot);
  const rows: ConsoleFeatureMatrixRow[] = listFeatures(state).features.map(feature => {
    const adapters: Record<string, ConsoleFeatureMatrixCell> = {};
    for (const alias of aliases) {
      const resolved = enabledAt(state, context, feature.plugin, 'adapter', alias);
      const entry = context.stores?.overrides.get(feature.plugin, alias);
      adapters[alias] = Object.freeze({ enabled: resolved.enabled, ...(resolved.lockedBy ? { lockedBy: resolved.lockedBy } : {}),
        overridden: !!entry });
    }
    const counts = perPlugin.get(feature.plugin);
    return Object.freeze({ plugin: feature.plugin, displayName: feature.displayName,
      ...(feature.displayNameI18n ? { displayNameI18n: feature.displayNameI18n } : {}), ...(counts ? { conversationOverrides: counts } : {}),
      ...(feature.kind ? { kind: feature.kind } : {}), ...(feature.capabilities ? { capabilities: feature.capabilities } : {}),
      global: Object.freeze({ enabled: feature.globalEnabled, overridden: false }), adapters: Object.freeze(adapters) });
  });
  // The root plugin's own commands first, then plugins, then adapters (#1250).
  const order = { root: 0, plugin: 1, adapter: 2 } as const;
  const root = rootMatrixRow(state, aliases);
  if (root) rows.unshift(root);
  rows.sort((left, right) => order[left.kind ?? 'plugin'] - order[right.kind ?? 'plugin']);
  return Object.freeze({
    revision: state.revision,
    adapters: Object.freeze([...aliases]),
    endpoints: Object.freeze(Object.fromEntries(aliases.map(alias => [alias, endpointColumns(state, context, alias)]))),
    rows: Object.freeze(rows),
    ...(context.stores ? { conversationOverrides: totals } : {}),
  });
}

/** Schema for the level's editable fields; `$defs` stay so local references resolve. */
function levelSchema(schema: JsonSchema | undefined, level: ConsoleFeatureLevel): Record_ | null {
  if (!schema) return null;
  const properties = record(schema.properties) ? schema.properties : {};
  const fields = level === 'global' ? businessFields(schema) : overridableFields(schema, level);
  const { $id: _id, required, ...rest } = schema;
  return {
    ...rest,
    properties: Object.fromEntries(fields.map(field => [field, properties[field]])),
    ...(level === 'global' && Array.isArray(required) ? { required: required.filter(field => fields.includes(String(field))) } : {}),
  };
}

function maskSchema(schema: JsonSchema | undefined): JsonSchema | null {
  if (!schema) return null;
  const properties = record(schema.properties) ? schema.properties : {};
  const { [FEATURE_OVERRIDES_KEY]: _ignored, ...fields } = properties;
  return { ...schema, properties: fields };
}

function mask(schema: JsonSchema | undefined, plugin: string, value: Record_): Record_ {
  return maskConfigValue(maskSchema(schema), [plugin.split('/')[0]!], value, { unknownSchema: 'redact' }) as Record_;
}

function stores(context: FeatureRpcContext): FeatureStores {
  if (!context.stores) throw new FeatureRpcError(503, '适配器 / 账号 / 会话级功能配置不可用');
  return context.stores;
}

function conversationOverride(context: FeatureRpcContext, plugin: string, key: string | undefined) {
  return key !== undefined && context.stores ? context.stores.overrides.get(plugin, key) : undefined;
}

/** Enabled state of `plugin` alone at `level`/`key`, including the stored switches. */
function ownEnabledAt(state: State, context: FeatureRpcContext, plugin: string, level: ConsoleFeatureLevel, key: string | undefined) {
  const overrides = storedOverrides(context, plugin, key);
  const conversation = level === 'conversation' ? featureConversationEntry(conversationOverride(context, plugin, key)) : undefined;
  return resolveFeatureEnabled({ overrides, globalEnabled: globallyEnabled(state.document, plugin), key: key ?? '', level,
    ...(conversation ? { conversation } : {}) });
}

/**
 * Enabled state at `level`/`key` along the ancestor chain (the Runtime hides a nested Plugin
 * wherever an ancestor is off): an ancestor switched off above `level` locks this level too.
 */
function enabledAt(state: State, context: FeatureRpcContext, plugin: string, level: ConsoleFeatureLevel, key: string | undefined) {
  const own = ownEnabledAt(state, context, plugin, level, key);
  if (own.lockedBy) return own;
  const segments = plugin.split('/');
  for (let depth = segments.length - 1; depth >= 1; depth -= 1) {
    const ancestor = ownEnabledAt(state, context, segments.slice(0, depth).join('/'), level, key);
    if (ancestor.lockedBy) return Object.freeze({ ...own, enabled: false, disabledAt: ancestor.disabledAt, lockedBy: ancestor.lockedBy });
    if (!ancestor.enabled && own.enabled) return Object.freeze({ ...own, enabled: false, disabledAt: ancestor.disabledAt });
  }
  return own;
}

/** Refuses (409 `locked`) any change of a level's switch while an upper level is disabled. */
function assertUnlocked(state: State, context: FeatureRpcContext, plugin: string, level: ConsoleFeatureLevel, key: string | undefined): void {
  if (level === 'global') return;
  const resolved = enabledAt(state, context, plugin, level, key);
  if (resolved.lockedBy) locked(resolved.lockedBy);
}

function getFeature(state: State, input: Record_, context: FeatureRpcContext): ConsoleFeatureGetResult {
  const { plugin, level, key } = readTarget(input, false);
  requireDeclared(state.document, plugin);
  const schema = ownSchema(state.snapshot, plugin);
  const block = blockOf(state.document, plugin) ?? {};
  const overrides = storedOverrides(context, plugin, key);
  const global = Object.fromEntries(Object.entries(block).filter(([field]) => !RESERVED_FIELDS.has(field)));
  const row = level === 'global' ? undefined : stores(context).overrides.get(plugin, key!);
  // The reserved switch is reported as `enabled` (stored apart from the patch); a Plugin's own
  // `enabled` field stays a global value.
  const values = level === 'global' ? global : row?.patch ?? {};
  const conversation = level === 'conversation' ? featureConversationEntry(row) : undefined;
  const resolved = resolveLayeredConfig({ global, overrides, globalEnabled: globallyEnabled(state.document, plugin), key: key ?? '',
    ...(conversation ? { conversation } : {}) });
  let levels: readonly ConsoleFeatureLevel[];
  try { levels = readFeatureLevels(schema); } catch { levels = ['global']; }
  const ref = level === 'conversation' ? parseFeatureConversationKey(key!) : undefined;
  const chain = enabledAt(state, context, plugin, level, key);
  const lockedBy = resolved.lockedBy ?? chain.lockedBy;
  return Object.freeze({
    revision: level === 'global' ? state.revision : String(stores(context).overrides.revisionOf(plugin, key!)),
    plugin, level, ...(key ? { key } : {}), levels,
    ...conversationDeclaration(schema),
    schema: levelSchema(schema, level),
    values: mask(schema, plugin, values),
    effective: mask(schema, plugin, resolved.value as Record_),
    sources: resolved.sources,
    enabled: resolved.enabled && chain.enabled,
    ...(lockedBy ? { lockedBy } : {}),
    ...(ref ? { conversation: Object.freeze({ adapter: ref.adapter, endpointId: ref.endpointId, kind: ref.conversation.kind, id: ref.conversation.id }) } : {}),
    ...(row ? { updatedAt: row.updatedAt, ...(row.updatedBy ? { updatedBy: row.updatedBy } : {}), ...(row.operator ? { operator: row.operator } : {}) } : {}),
    ...(context.stores ? { persistent: context.stores.overrides.persistent } : {}),
  });
}

/** Warnings for the stored adapter / endpoint entries of `plugin` (unknown adapter / account keys). */
function warningsFor(document: RuntimeConfigDocument, plugin: string, overrides: unknown): readonly ConsoleFeatureWarning[] {
  if (overrides === undefined) return Object.freeze([]);
  return Object.freeze(collectFeatureOverrideWarnings(document, plugin, overrides, globallyEnabled(document, plugin))
    .map(({ code, path, message }) => Object.freeze({ code, path, message })));
}

function readPatch(input: Record_): Record_ {
  const patch = input.patch;
  if (!record(patch) || Object.keys(patch).length === 0) invalid('patch 必须是非空对象');
  for (const field of Object.keys(patch as Record_)) {
    if (FORBIDDEN_SEGMENTS.has(field)) invalid('patch 含有无效字段');
    if (field === FEATURE_ENABLED_KEY) invalid('启用 / 停用请用 feature.set-enabled');
  }
  return patch as Record_;
}

function readPaths(input: Record_): readonly (readonly string[])[] | undefined {
  if (input.paths === undefined) return undefined;
  if (!Array.isArray(input.paths) || input.paths.length === 0 || input.paths.length > 64) invalid('paths 必须是非空数组');
  return (input.paths as unknown[]).map(path => {
    if (!Array.isArray(path) || path.length === 0 || path.length > 16
      || path.some(segment => typeof segment !== 'string' || !segment || FORBIDDEN_SEGMENTS.has(segment))) invalid('paths 含有无效路径');
    return path as string[];
  });
}

function removePath(entry: Record_, path: readonly string[]): void {
  const parents: Record_[] = [entry];
  let cursor: Record_ = entry;
  for (const segment of path.slice(0, -1)) {
    const next = cursor[segment];
    if (!record(next)) return;
    parents.push(next);
    cursor = next;
  }
  delete cursor[path.at(-1)!];
  // Drop containers emptied by the removal so the entry falls back to inheritance.
  for (let index = parents.length - 1; index > 0; index -= 1) {
    if (Object.keys(parents[index]!).length) break;
    delete parents[index - 1]![path[index - 1]!];
  }
}

function assertAllowedFields(context: FeatureRpcContext, schema: JsonSchema | undefined, level: ConsoleFeatureLevel, fields: Iterable<string>): void {
  const allowed = context.allowedFields?.(schema, level);
  if (!allowed) return;
  for (const field of fields) if (!allowed.includes(field)) throw new FeatureRpcError(403, `字段 ${field} 不允许在此修改`, { code: 'field-not-allowed', field });
}

/**
 * Stored-row revision the caller read. For adapter / endpoint levels a non-numeric value equal to
 * the current configuration revision (what Console builds before ADR 0057 sent) is accepted
 * without a row check; any other non-numeric value is a conflict.
 */
function storedExpectedRevision(input: Record_, level: ConsoleFeatureLevel, state: State): number | undefined | 'stale' {
  if (input.expectedRevision === undefined) return undefined;
  if (typeof input.expectedRevision === 'string' && /^\d{1,15}$/u.test(input.expectedRevision)) {
    const value = Number(input.expectedRevision);
    if (Number.isSafeInteger(value)) return value;
  }
  if (level !== 'conversation' && typeof input.expectedRevision === 'string') {
    return input.expectedRevision === state.revision ? undefined : 'stale';
  }
  return invalid(level === 'conversation' ? 'expectedRevision 必须是会话覆盖的修订号' : 'expectedRevision 必须是覆盖的修订号');
}

const LEVEL_LABEL: Readonly<Record<Exclude<ConsoleFeatureLevel, 'global'>, string>> = { adapter: '适配器', endpoint: '账号', conversation: '会话' };

/**
 * Writes one stored override (adapter / endpoint / conversation, ADR 0057 §2); `edit` receives a
 * copy of the stored entry `{ enabled?, ...patch }`. Effective at once, no restart.
 */
async function writeStored(
  context: FeatureRpcContext,
  state: State,
  input: Record_,
  plugin: string,
  level: Exclude<ConsoleFeatureLevel, 'global'>,
  key: string,
  edit: (entry: Record_) => Record_,
): Promise<ConsoleFeatureWriteResult> {
  const store = stores(context).overrides;
  const expectedRevision = storedExpectedRevision(input, level, state);
  const label = LEVEL_LABEL[level];
  if (expectedRevision === 'stale') {
    return Object.freeze({ status: 'conflict', revision: String(store.revisionOf(plugin, key)), message: `${label}覆盖已被其他地方修改，未保存。请刷新后重试。` });
  }
  const schema = ownSchema(state.snapshot, plugin);
  const block = blockOf(state.document, plugin) ?? {};
  let issues: readonly { path: string; message: string }[] = [];
  let written: FeatureOverrideEntry | undefined;
  const result = await store.write({
    plugin, key, ...(expectedRevision !== undefined ? { expectedRevision } : {}), ...(context.actor ? { updatedBy: context.actor } : {}),
    ...(context.operator ? { operator: context.operator } : {}),
    next: current => {
      const entry = edit(structuredClone(featureConversationEntry(current) ?? {}) as Record_);
      const { [FEATURE_ENABLED_KEY]: enabled, ...patch } = entry;
      if (Object.keys(patch).length) {
        issues = schema ? validateStoredFeatureOverride(schema, { block, level, key, entry, overrides: storedOverrides(context, plugin, key) })
          : [{ path: '', message: `没有配置 Schema 的插件在${label}层只能开关` }];
        if (issues.length) return current ? { ...(current.enabled === false ? { enabled: false } : {}), patch: current.patch } : null;
      }
      const next = enabled === false || Object.keys(patch).length ? { ...(enabled === false ? { enabled: false as const } : {}), patch } : null;
      written = next ? { ...patch, ...(enabled === false ? { [FEATURE_ENABLED_KEY]: false } : {}) } : undefined;
      return next;
    },
  });
  if (issues.length) {
    return Object.freeze({ status: 'invalid', revision: String(result.revision), message: '覆盖配置校验失败，未保存',
      errors: Object.freeze(issues.map(issue => Object.freeze({ path: issue.path, message: issue.message }))) });
  }
  if (result.status === 'conflict') return Object.freeze({ status: 'conflict', revision: String(result.revision), message: `${label}覆盖已被其他地方修改，未保存。请刷新后重试。` });
  // Unknown adapter alias / account id: kept (the account may be added later), reported.
  const warnings = level === 'conversation' || !written ? Object.freeze([])
    : warningsFor(state.document, plugin, level === 'adapter' ? { adapters: { [key]: written } } : { endpoints: { [key]: written } });
  if (result.status === 'unchanged') return Object.freeze({ status: 'unchanged', revision: String(result.revision), warnings });
  context.publishEvent?.('feature:updated', { plugin, level, key });
  return Object.freeze({ status: 'saved', revision: String(result.revision), restartRequired: false, warnings, persistent: store.persistent,
    message: `${label}覆盖已保存，立即生效` });
}

const CURSOR = /^o:(\d{1,9})$/u;

async function listConversations(state: State, input: Record_, context: FeatureRpcContext): Promise<ConsoleFeatureConversationsResult> {
  const { overrides: conversations, recentConversations } = stores(context);
  const plugin = input.plugin === undefined ? undefined : requireString(input, 'plugin');
  if (plugin !== undefined && !INSTANCE_PATH.test(plugin)) invalid('plugin 必须是插件实例别名');
  const adapter = input.adapter === undefined ? undefined : requireString(input, 'adapter');
  if (adapter !== undefined && !ADAPTER_KEY.test(adapter)) invalid('adapter 必须是适配器实例别名');
  const endpoint = input.endpoint === undefined ? undefined : requireString(input, 'endpoint');
  if (endpoint !== undefined && (adapter === undefined || !ENDPOINT_KEY.test(`${adapter}/${endpoint}`))) invalid('endpoint 需要同时给出 adapter，且是有效的账号 id');
  const query = input.query === undefined ? undefined : String(input.query).trim().toLowerCase().slice(0, 128);
  const limit = input.limit === undefined ? 50 : Number(input.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) invalid('limit 必须是 1–200 的整数');
  const cursor = input.cursor === undefined ? 0 : Number(CURSOR.exec(String(input.cursor))?.[1] ?? NaN);
  if (!Number.isSafeInteger(cursor)) invalid('cursor 无效');
  const byKey = new Map<string, { overrides: ConsoleFeatureConversationSummary['overrides'][number][]; name?: string; lastActiveAt?: number }>();
  for (const row of conversations.list('conversation')) {
    if (plugin !== undefined && row.plugin !== plugin) continue;
    const item = byKey.get(row.key) ?? { overrides: [] };
    item.overrides.push(Object.freeze({ plugin: row.plugin, ...(row.enabled === false ? { enabled: false as const } : {}), fields: Object.freeze(Object.keys(row.patch).sort()),
      revision: String(row.revision), updatedAt: row.updatedAt, ...(row.updatedBy ? { updatedBy: row.updatedBy } : {}),
      ...(row.operator ? { operator: row.operator } : {}) }));
    item.lastActiveAt = Math.max(item.lastActiveAt ?? 0, row.updatedAt);
    byKey.set(row.key, item);
  }
  let recentAvailable = false;
  if (recentConversations && plugin === undefined) {
    try {
      for (const recent of await recentConversations(1000)) {
        recentAvailable = true;
        const item = byKey.get(recent.key) ?? { overrides: [] };
        if (recent.name && !item.name) item.name = recent.name;
        if (recent.lastActiveAt) item.lastActiveAt = Math.max(item.lastActiveAt ?? 0, recent.lastActiveAt);
        byKey.set(recent.key, item);
      }
      recentAvailable = true;
    } catch { recentAvailable = false; }
  }
  const unnamed = [...byKey].filter(([, item]) => !item.name).map(([key]) => key);
  if (unnamed.length && stores(context).conversationNames && context.mayViewConversationNames?.() !== false) {
    try {
      const names = await stores(context).conversationNames!(unnamed);
      for (const key of unnamed) {
        const name = names.get(key);
        if (name) byKey.get(key)!.name = name;
      }
    } catch { /* names are best effort */ }
  }
  const all: ConsoleFeatureConversationSummary[] = [];
  for (const [key, item] of byKey) {
    const ref = parseFeatureConversationKey(key);
    if (!ref) continue;
    if (adapter !== undefined && ref.adapter !== adapter) continue;
    if (endpoint !== undefined && ref.endpointId !== endpoint) continue;
    if (query && !key.toLowerCase().includes(query) && !ref.conversation.id.toLowerCase().includes(query) && !item.name?.toLowerCase().includes(query)) continue;
    all.push(Object.freeze({ key, adapter: ref.adapter, endpointId: ref.endpointId, kind: ref.conversation.kind, id: ref.conversation.id,
      ...(item.name ? { name: item.name } : {}), hasOverrides: item.overrides.length > 0,
      overrides: Object.freeze(item.overrides.sort((left, right) => left.plugin < right.plugin ? -1 : 1)),
      ...(item.lastActiveAt ? { lastActiveAt: item.lastActiveAt } : {}) }));
  }
  all.sort((left, right) => Number(right.hasOverrides) - Number(left.hasOverrides)
    || (right.lastActiveAt ?? 0) - (left.lastActiveAt ?? 0) || (left.key < right.key ? -1 : left.key > right.key ? 1 : 0));
  const page = all.slice(cursor, cursor + limit);
  void state;
  return Object.freeze({ conversations: Object.freeze(page), ...(cursor + limit < all.length ? { nextCursor: `o:${cursor + limit}` } : {}), recentAvailable,
    persistent: conversations.persistent });
}

/**
 * Who wrote an override (#1250) is shown in full (Console user id and display name, chat user id
 * and name) only to callers who may configure that level; `feature.view` alone sees the source
 * (chat / console / cli). Storage is unchanged; this only narrows what a reply carries.
 */
async function mayConfigure(context: FeatureRpcContext, plugin: string, level: ConsoleFeatureLevel, key: string | undefined): Promise<boolean> {
  if (!context.authorize) return false;
  try {
    return await context.authorize({ type: FEATURE_RPC.SET_OVERRIDE, permission: 'feature.configure', plugin, level, ...(key ? { key } : {}) }) === true;
  } catch { return false; }
}

function sourceOnly(operator: ConsoleFeatureOverrideOperator): ConsoleFeatureOverrideOperator {
  return Object.freeze({ source: operator.source });
}

async function withVisibleOperator(result: ConsoleFeatureGetResult, context: FeatureRpcContext): Promise<ConsoleFeatureGetResult> {
  if (!result.operator || await mayConfigure(context, result.plugin, result.level, result.key)) return result;
  return Object.freeze({ ...result, operator: sourceOnly(result.operator) });
}

async function withVisibleOperators(result: ConsoleFeatureConversationsResult, context: FeatureRpcContext): Promise<ConsoleFeatureConversationsResult> {
  const allowed = new Map<string, boolean>();
  const conversations = [];
  for (const conversation of result.conversations) {
    const overrides = [];
    for (const override of conversation.overrides) {
      if (!override.operator) { overrides.push(override); continue; }
      const cacheKey = `${override.plugin}\0${conversation.key}`;
      let may = allowed.get(cacheKey);
      if (may === undefined) allowed.set(cacheKey, may = await mayConfigure(context, override.plugin, 'conversation', conversation.key));
      overrides.push(may ? override : Object.freeze({ ...override, operator: sourceOnly(override.operator) }));
    }
    conversations.push(Object.freeze({ ...conversation, overrides: Object.freeze(overrides) }));
  }
  return Object.freeze({ ...result, conversations: Object.freeze(conversations) });
}

/** Adds the conversation's display name to `feature.get` when the instance can resolve it (#1250). */
async function withConversationName(result: ConsoleFeatureGetResult, context: FeatureRpcContext): Promise<ConsoleFeatureGetResult> {
  const resolve = context.stores?.conversationNames;
  if (!result.conversation || !result.key || !resolve || context.mayViewConversationNames?.() === false) return result;
  let name: string | undefined;
  try { name = (await resolve([result.key])).get(result.key); } catch { name = undefined; }
  return name ? Object.freeze({ ...result, conversation: Object.freeze({ ...result.conversation, name }) }) : result;
}

/**
 * ADR 0062 §23: group interjection as a feature. The global default is the configuration file's
 * `ai.trigger.ambient.conversations`; adapter / endpoint / conversation switches are stored rows
 * of the reserved feature {@link AMBIENT_FEATURE_ID}: `enabled: false` (off, locks lower levels)
 * or `patch.engage: true` (on). Only switch reads and writes are served (no fields).
 */
/** Whether the configuration has an `ai.trigger.ambient` section: without it the Agent never interjects. */
function ambientConfigured(document: RuntimeConfigDocument): boolean {
  const ai = record(document.ai) ? document.ai : undefined;
  const trigger = ai && record(ai.trigger) ? ai.trigger : undefined;
  return !!trigger && record(trigger.ambient);
}

/** Refusal of an interjection switch while interjection is not configured at all. */
export const AMBIENT_NOT_CONFIGURED_MESSAGE = '插话未在配置中启用（缺少 ai.trigger.ambient），请先在配置里开启';

function ambientGlobalEnabled(document: RuntimeConfigDocument, snapshot: RuntimeSnapshot | undefined, key: string | undefined): boolean {
  const ai = record(document.ai) ? document.ai : undefined;
  const trigger = ai && record(ai.trigger) ? ai.trigger : undefined;
  const ambient = trigger && record(trigger.ambient) ? trigger.ambient : undefined;
  const list = Array.isArray(ambient?.conversations) ? ambient.conversations.filter((item): item is string => typeof item === 'string') : [];
  if (list.includes('*')) return true;
  const ref = key ? parseFeatureConversationKey(key) : undefined;
  if (!ref) return false;
  // The file allowlist names `<platform>:<conversation id>` exactly as the Agent matches it: the
  // platform is the adapter capability's local name (`icqq`), not the instance alias (`qq`).
  return ambientPlatforms(snapshot, ref.adapter).some(platform => list.includes(`${platform}:${ref.conversation.id}`));
}

/** Platform names (adapter capability local names) served by the adapter instance `alias`. */
export function ambientPlatforms(snapshot: RuntimeSnapshot | undefined, alias: string): readonly string[] {
  if (!snapshot) return [];
  const platforms = new Set<string>();
  for (const slot of snapshot.capabilities.values()) {
    if (String(slot.feature) !== 'zhin.adapter') continue;
    const node = snapshot.tree.get(slot.owner);
    if (node?.instanceKey !== alias || node.parent !== snapshot.root) continue;
    platforms.add(slot.localName.split('~')[0]!);
  }
  return [...platforms];
}

async function handleAmbient(type: ConsoleFeatureRpcType, input: Record_, context: FeatureRpcContext): Promise<unknown> {
  const { level, key } = readScope(input);
  await authorize(context, { type, plugin: AMBIENT_FEATURE_ID, level, ...(key !== undefined ? { key } : {}) });
  const store = stores(context).overrides;
  await store.refresh();
  if (type === 'feature.get') {
    return readState(context, state => {
      // Without the configuration section nothing below can switch interjection on: report it as
      // disabled and locked at the global level, so the Console and `功能 列表` show why.
      const configured = ambientConfigured(state.document);
      const switchState = resolveAmbientSwitchAt(store, key, ambientGlobalEnabled(state.document, state.snapshot, key), level === 'global' ? undefined : level);
      const resolved = configured ? switchState : { enabled: false, source: 'global' as const, ...(level !== 'global' ? { lockedBy: 'global' as const } : {}) };
      const row = key ? store.get(AMBIENT_FEATURE_ID, key) : undefined;
      const ref = level === 'conversation' && key ? parseFeatureConversationKey(key) : undefined;
      return Object.freeze({
        revision: key ? String(store.revisionOf(AMBIENT_FEATURE_ID, key)) : state.revision,
        plugin: AMBIENT_FEATURE_ID, level, ...(key ? { key } : {}),
        levels: Object.freeze(['global', 'adapter', 'endpoint', 'conversation'] as const),
        conversationFields: Object.freeze([]), selfServiceFields: Object.freeze([]), schema: null,
        values: Object.freeze({}), effective: Object.freeze({}), sources: Object.freeze({ '/enabled': resolved.source }),
        enabled: resolved.enabled,
        ...(resolved.lockedBy ? { lockedBy: resolved.lockedBy } : {}),
        ...(ref ? { conversation: Object.freeze({ adapter: ref.adapter, endpointId: ref.endpointId, kind: ref.conversation.kind, id: ref.conversation.id }) } : {}),
        ...(row ? { updatedAt: row.updatedAt, ...(row.updatedBy ? { updatedBy: row.updatedBy } : {}), ...(row.operator ? { operator: row.operator } : {}) } : {}),
        persistent: store.persistent,
      }) satisfies ConsoleFeatureGetResult;
    });
  }
  if (level === 'global' || key === undefined) {
    throw new FeatureRpcError(409, '插话的全局默认值在配置文件 ai.trigger.ambient（Console「AI → 插话」）中修改', { code: 'ambient-global-in-config' });
  }
  if (type !== 'feature.set-enabled' && type !== 'feature.remove-override') invalid('插话只支持开关，没有可设置的字段');
  if (type === 'feature.set-enabled' && typeof input.enabled !== 'boolean') invalid('enabled 必须是布尔值');
  if (type === 'feature.set-enabled') {
    const configured = await readState(context, state => ambientConfigured(state.document));
    if (!configured) throw new FeatureRpcError(409, AMBIENT_NOT_CONFIGURED_MESSAGE, { code: 'ambient-not-configured', lockedBy: 'global' });
  }
  const lockedBy = resolveAmbientSwitchAt(store, key, false, level).lockedBy;
  // As for Plugins: below a disabled level the switch cannot change, but a reset still succeeds and
  // keeps this level's stored switch (only the explicit "on" is cleared).
  if (lockedBy && type === 'feature.set-enabled') locked(lockedBy);
  const enabled = input.enabled === true;
  const result = await store.write({
    plugin: AMBIENT_FEATURE_ID, key,
    ...(typeof input.expectedRevision === 'string' && /^\d{1,15}$/u.test(input.expectedRevision) ? { expectedRevision: Number(input.expectedRevision) } : {}),
    ...(context.actor ? { updatedBy: context.actor } : {}),
    ...(context.operator ? { operator: context.operator } : {}),
    next: current => type === 'feature.remove-override'
      ? (lockedBy && current?.enabled === false ? { enabled: false, patch: {} } : null)
      : enabled ? { patch: { [AMBIENT_ENGAGE_FIELD]: true } } : { enabled: false, patch: {} },
  });
  const label = LEVEL_LABEL[level as Exclude<ConsoleFeatureLevel, 'global'>];
  if (result.status === 'conflict') return Object.freeze({ status: 'conflict', revision: String(result.revision), message: `${label}覆盖已被其他地方修改，未保存。请刷新后重试。` });
  if (result.status === 'unchanged') return Object.freeze({ status: 'unchanged', revision: String(result.revision), warnings: Object.freeze([]) });
  context.publishEvent?.('feature:updated', { plugin: AMBIENT_FEATURE_ID, level, key });
  return Object.freeze({ status: 'saved', revision: String(result.revision), restartRequired: false, warnings: Object.freeze([]),
    persistent: store.persistent, message: `${label}插话开关已保存，立即生效` });
}

async function handle(type: ConsoleFeatureRpcType, input: Record_, context: FeatureRpcContext): Promise<unknown> {
  if (input.plugin === AMBIENT_FEATURE_ID && (type === 'feature.get' || type === 'feature.set-enabled'
    || type === 'feature.remove-override' || type === 'feature.set-override')) {
    return handleAmbient(type, input, context);
  }
  switch (type) {
    case 'feature.list':
      await authorize(context, { type });
      return readState(context, state => listFeatures(state));
    case 'feature.matrix':
      await authorize(context, { type });
      await context.stores?.overrides.refresh();
      return readState(context, state => matrix(state, context));
    case 'feature.get': {
      const target = readTarget(input, false);
      await authorize(context, { type, ...target });
      // Other processes sharing the database: picked up at most every 5 s (ADR 0057 §2).
      if (target.level !== 'global') await context.stores?.overrides.refresh();
      const result = await readState(context, state => getFeature(state, input, context)) as ConsoleFeatureGetResult;
      return withConversationName(await withVisibleOperator(result, context), context);
    }
    case 'feature.set-override': {
      const target = readTarget(input, true);
      await authorize(context, { type, ...target });
      const patch = readPatch(input);
      assertNoEnvironmentReference(context, patch);
      return readState(context, state => {
        requireDeclared(state.document, target.plugin);
        assertAllowedFields(context, ownSchema(state.snapshot, target.plugin), target.level, Object.keys(patch));
        const apply = (entry: Record_) => {
          for (const [field, value] of Object.entries(patch)) {
            if (value === undefined) delete entry[field]; else entry[field] = structuredClone(value);
          }
          return entry;
        };
        return writeStored(context, state, input, target.plugin, target.level as Exclude<ConsoleFeatureLevel, 'global'>, target.key!, apply);
      });
    }
    case 'feature.remove-override': {
      const target = readTarget(input, true);
      await authorize(context, { type, ...target });
      const paths = readPaths(input);
      return readState(context, state => {
        requireDeclared(state.document, target.plugin);
        assertAllowedFields(context, ownSchema(state.snapshot, target.plugin), target.level,
          paths ? paths.map(path => path[0]!) : []);
        // A locked level keeps its stored switch: removing the whole entry clears fields only.
        const keepSwitch = !!enabledAt(state, context, target.plugin, target.level, target.key).lockedBy;
        const remove = (entry: Record_) => {
          if (!paths) {
            if (context.allowedFields?.(ownSchema(state.snapshot, target.plugin), target.level)) {
              // Narrowed callers (in-chat) reset only their own fields and the switch.
              const allowed = context.allowedFields(ownSchema(state.snapshot, target.plugin), target.level)!;
              for (const field of allowed) delete entry[field];
              if (!keepSwitch) delete entry[FEATURE_ENABLED_KEY];
              return entry;
            }
            return keepSwitch && entry[FEATURE_ENABLED_KEY] === false ? { [FEATURE_ENABLED_KEY]: false } : {};
          }
          for (const path of paths) {
            if (path.length === 1 && path[0] === FEATURE_ENABLED_KEY) {
              if (keepSwitch) assertUnlocked(state, context, target.plugin, target.level, target.key);
              delete entry[FEATURE_ENABLED_KEY];
              continue;
            }
            removePath(entry, path);
          }
          return entry;
        };
        return writeStored(context, state, input, target.plugin, target.level as Exclude<ConsoleFeatureLevel, 'global'>, target.key!, remove);
      });
    }
    case 'feature.set-enabled': {
      const target = readTarget(input, false);
      if (typeof input.enabled !== 'boolean') invalid('enabled 必须是布尔值');
      const enabled = input.enabled as boolean;
      await authorize(context, { type, ...target });
      if (target.level === 'global') {
        if (target.plugin.includes('/')) invalid('全局开关只适用于顶层插件实例');
        // Console (gateway or standalone): never written here, whatever the current state.
        if (!context.setGlobalEnabled) throw new FeatureRpcError(409, PLUGIN_SWITCH_REQUIRES_GATEWAY, { code: 'gateway-required' });
        const setGlobalEnabled = context.setGlobalEnabled;
        return readState(context, async state => {
          requireDeclared(state.document, target.plugin);
          if (globallyEnabled(state.document, target.plugin) === enabled) {
            return Object.freeze({ status: 'unchanged', revision: state.revision, warnings: Object.freeze([]) });
          }
          await setGlobalEnabled(target.plugin, enabled);
          context.publishEvent?.('plugin:lifecycle-updated', { instanceKey: target.plugin, enabled });
          if (context.requestRestart) setTimeout(() => { try { context.requestRestart?.(); } catch { /* restart is best effort */ } }, 500);
          const after = { ...state.document, disable_plugins: enabled
            ? (Array.isArray(state.document.disable_plugins) ? state.document.disable_plugins : []).filter(alias => alias !== target.plugin)
            : [...(Array.isArray(state.document.disable_plugins) ? state.document.disable_plugins : []), target.plugin] } as RuntimeConfigDocument;
          return Object.freeze({ status: 'saved', revision: state.revision, restartRequired: true,
            warnings: warningsFor(after, target.plugin, allStoredOverrides(context, target.plugin)),
            message: `${target.plugin} 已${enabled ? '启用' : '停用'}，Host 正在重启` });
        });
      }
      return readState(context, state => {
        requireDeclared(state.document, target.plugin);
        // Below a disabled level nothing may change its switch, in either direction.
        assertUnlocked(state, context, target.plugin, target.level, target.key);
        const toggle = (entry: Record_) => {
          // `true` is the inherited default, so the key is removed instead of stored.
          if (enabled) delete entry[FEATURE_ENABLED_KEY]; else entry[FEATURE_ENABLED_KEY] = false;
          return entry;
        };
        return writeStored(context, state, input, target.plugin, target.level as Exclude<ConsoleFeatureLevel, 'global'>, target.key!, toggle);
      });
    }
    case 'feature.conversations': {
      await authorize(context, { type });
      await context.stores?.overrides.refresh();
      const result = await readState(context, state => listConversations(state, input, context)) as ConsoleFeatureConversationsResult;
      return withVisibleOperators(result, context);
    }
  }
}
