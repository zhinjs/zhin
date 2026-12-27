/**
 * Console access control catalog (ADR 0049): permission strings, built-in roles, the
 * RPC / HTTP route → permission map and role-binding scope rules shared by Host and Console.
 *
 * This module must not import from `./index.js` (the barrel re-exports it), so RPC names
 * are spelled as literals; protocol tests assert every catalog entry is mapped.
 */
import { FEATURE_GLOBAL_SWITCH_PERMISSION, FEATURE_RPC_PERMISSIONS, parseFeatureConversationKey } from './feature.js';
import { CHAT_ROLES_RPC_PERMISSIONS } from './chat-roles.js';
import { CHAT_BLOCKS_RPC_PERMISSIONS } from './chat-blocks.js';
import { CHAT_PRINCIPALS_RPC_PERMISSIONS } from './chat-principals.js';
import { ATTENTION_RPC_PERMISSIONS } from './attention.js';
import { GATEWAY_RPC_PERMISSIONS } from './gateway.js';
import {
  isConsolePluginPermission,
  permissionListHoldsPluginPermission,
  type ConsolePluginPermissionLevelResolver,
} from './plugin-permissions.js';

export const CONSOLE_PERMISSIONS = Object.freeze({
  STATUS_VIEW: 'status.view',
  ENDPOINT_VIEW: 'endpoint.view',
  ENDPOINT_OPERATE: 'endpoint.operate',
  ENDPOINT_MANAGE: 'endpoint.manage',
  FEATURE_VIEW: 'feature.view',
  FEATURE_CONFIGURE: 'feature.configure',
  FEATURE_TOGGLE: 'feature.toggle',
  PLUGIN_MANAGE: 'plugin.manage',
  /** Plugin-declared permissions by level (ADR 0049 amendment 2026-11-11). */
  PLUGIN_PERMS_READ: 'plugin.perms.read',
  PLUGIN_PERMS_OPERATE: 'plugin.perms.operate',
  PLUGIN_PERMS_MANAGE: 'plugin.perms.manage',
  AGENT_VIEW: 'agent.view',
  AGENT_CONFIGURE: 'agent.configure',
  OPS_CONFIG_READ: 'ops.config.read',
  OPS_CONFIG_WRITE: 'ops.config.write',
  OPS_ENV_READ: 'ops.env.read',
  OPS_ENV_WRITE: 'ops.env.write',
  OPS_DATABASE_READ: 'ops.database.read',
  OPS_DATABASE_WRITE: 'ops.database.write',
  /** Raw SQL (read-only queries included), write SQL and schema changes from the Console. */
  OPS_DATABASE_SCHEMA: 'ops.database.schema',
  OPS_SCHEDULE_READ: 'ops.schedule.read',
  OPS_SCHEDULE_WRITE: 'ops.schedule.write',
  OPS_FILES_READ: 'ops.files.read',
  OPS_FILES_WRITE: 'ops.files.write',
  OPS_RESTART: 'ops.restart',
  OPS_TERMINAL: 'ops.terminal',
  IAM_VIEW: 'iam.view',
  IAM_MANAGE: 'iam.manage',
  MCP_ACCESS: 'mcp.access',
  A2A_ACCESS: 'a2a.access',
  /**
   * ADR 0060 Q4: link the caller's own chat identity (bind code,「我的聊天身份」). Every built-in
   * role has it; it only ever reaches the caller's own link.
   */
  SELF_CHAT_IDENTITY: 'self.chat-identity',
} as const);

export type ConsolePermission = (typeof CONSOLE_PERMISSIONS)[keyof typeof CONSOLE_PERMISSIONS];

export const CONSOLE_PERMISSION_LIST: readonly ConsolePermission[] = Object.freeze(
  Object.values(CONSOLE_PERMISSIONS),
);

const knownPermissions: ReadonlySet<string> = new Set(CONSOLE_PERMISSION_LIST);

export function isConsolePermission(value: unknown): value is ConsolePermission {
  return typeof value === 'string' && knownPermissions.has(value);
}

/** Permissions that a role binding's adapter / endpoint scope can narrow (ADR 0049 §3). */
export const CONSOLE_SCOPED_PERMISSIONS: ReadonlySet<ConsolePermission> = new Set<ConsolePermission>([
  'endpoint.view',
  'endpoint.operate',
  'endpoint.manage',
  'feature.configure',
  'feature.toggle',
  // ADR 0056 §3: chat roles of scopes under an adapter / endpoint binding (`chat-roles.*`, `chat-blocks.*`).
  'iam.manage',
]);

/** Permissions that change state; every RPC mapped to one is audited. */
export const CONSOLE_WRITE_PERMISSIONS: ReadonlySet<ConsolePermission> = new Set<ConsolePermission>([
  'endpoint.operate',
  'endpoint.manage',
  'feature.configure',
  'feature.toggle',
  'plugin.manage',
  'agent.configure',
  'ops.config.write',
  'ops.env.write',
  'ops.database.write',
  'ops.database.schema',
  'ops.schedule.write',
  'ops.files.write',
  'ops.restart',
  'ops.terminal',
  'iam.manage',
]);

export type ConsoleBuiltinRoleName = 'owner' | 'admin' | 'operator' | 'viewer';

const viewerPermissions = CONSOLE_PERMISSION_LIST.filter(permission =>
  ((permission.endsWith('.view') || permission.endsWith('.read'))
  && permission !== 'ops.config.read' && permission !== 'ops.env.read')
  || permission === 'self.chat-identity');

export const CONSOLE_BUILTIN_ROLES: Readonly<Record<ConsoleBuiltinRoleName, Readonly<{
  readonly description: string;
  readonly permissions: readonly ConsolePermission[];
}>>> = Object.freeze({
  owner: Object.freeze({ description: '所有者：全部权限', permissions: CONSOLE_PERMISSION_LIST }),
  admin: Object.freeze({
    description: '管理员：除终端、数据库结构与访问控制管理外的全部权限',
    permissions: Object.freeze(CONSOLE_PERMISSION_LIST.filter(p => p !== 'ops.terminal' && p !== 'iam.manage' && p !== 'ops.database.schema')),
  }),
  operator: Object.freeze({
    description: '运营：账号与功能日常操作',
    permissions: Object.freeze<ConsolePermission[]>([
      'status.view', 'endpoint.view', 'endpoint.operate', 'feature.view', 'feature.configure',
      'feature.toggle', 'agent.view', 'ops.schedule.read', 'plugin.perms.read', 'plugin.perms.operate',
      'self.chat-identity',
    ]),
  }),
  viewer: Object.freeze({
    description: '只读：查看（不含原始配置与环境变量）',
    permissions: Object.freeze(viewerPermissions),
  }),
});

export const CONSOLE_BUILTIN_ROLE_NAMES: readonly ConsoleBuiltinRoleName[] = Object.freeze(
  ['owner', 'admin', 'operator', 'viewer'] as const,
);

/** `iam.*` Console RPC (ADR 0049 §5). */
export const IAM_RPC = Object.freeze({
  USERS_LIST: 'iam.users.list',
  USERS_CREATE: 'iam.users.create',
  USERS_UPDATE: 'iam.users.update',
  USERS_DISABLE: 'iam.users.disable',
  USERS_DELETE: 'iam.users.delete',
  USERS_RESET_PASSWORD: 'iam.users.reset-password',
  ROLES_LIST: 'iam.roles.list',
  ROLES_CREATE: 'iam.roles.create',
  ROLES_UPDATE: 'iam.roles.update',
  ROLES_DELETE: 'iam.roles.delete',
  BINDINGS_SET: 'iam.bindings.set',
  TOKENS_LIST: 'iam.tokens.list',
  TOKENS_CREATE: 'iam.tokens.create',
  TOKENS_REVOKE: 'iam.tokens.revoke',
  AUDIT_LIST: 'iam.audit.list',
} as const);

/**
 * Onboarding RPC (ADR 0053 §4), answered by the gateway: `onboarding.update { step, status }`
 * marks step 3 (`ai`) / 4 (`adapters`) `done` | `skipped`, or `step: 'finish'` completes it.
 */
export const ONBOARDING_RPC = Object.freeze({
  UPDATE: 'onboarding.update',
} as const);

/** `/auth/*` REST paths relative to the HTTP API base (ADR 0049 §5). */
export const CONSOLE_AUTH_ROUTES = Object.freeze({
  LOGIN: '/auth/login',
  /** Exchanges a login ticket from a trusted issuer (`console.loginTickets`) for a session. */
  TICKET: '/auth/ticket',
  LOGOUT: '/auth/logout',
  ME: '/auth/me',
  PASSWORD: '/auth/password',
  /** Self-service API tokens of the signed-in user (list / create). */
  TOKENS: '/auth/tokens',
  TOKENS_REVOKE: '/auth/tokens/revoke',
  /** Bootstrap-token only, before the first owner exists (409 afterwards). */
  SETUP: '/auth/setup',
  SETUP_DATABASE: '/auth/setup/database',
  SETUP_DATABASE_TEST: '/auth/setup/database/test',
} as const);

export type ConsoleScopeKind = 'global' | 'adapter' | 'endpoint';

/** Where a role binding applies. `adapter` key: adapter alias; `endpoint` key: `<alias>/<endpointId>`. */
export type ConsoleBindingScope =
  | Readonly<{ kind: 'global' }>
  | Readonly<{ kind: 'adapter'; key: string }>
  | Readonly<{ kind: 'endpoint'; key: string }>;

/** One effective grant: the permissions of a bound role at one scope. */
export interface ConsoleGrant {
  readonly role?: string;
  readonly scope: ConsoleBindingScope;
  readonly permissions: readonly string[];
}

/**
 * The target an RPC acts on, as far as its payload says.
 * - `global`: needs a global binding.
 * - `any`: a listing that a caller with the permission at any scope may call (results are filtered).
 */
export type ConsoleScopeTarget =
  | Readonly<{ kind: 'global' }>
  | Readonly<{ kind: 'any' }>
  | Readonly<{ kind: 'adapter'; adapter: string }>
  | Readonly<{ kind: 'endpoint'; adapter: string; endpoint: string }>;

const GLOBAL_TARGET: ConsoleScopeTarget = Object.freeze({ kind: 'global' });
const ANY_TARGET: ConsoleScopeTarget = Object.freeze({ kind: 'any' });

/**
 * Scope target of one `feature.*` operation (ADR 0049 §3 / 0055 §6): `adapter` key `<alias>`,
 * `endpoint` key `<alias>/<endpointId>`; a `conversation` key counts for its endpoint, so an
 * adapter- or endpoint-scoped grant covers every conversation under it. Anything else is global.
 */
export function featureScopeTarget(level: string | undefined, key: string | undefined): ConsoleScopeTarget {
  if (level === 'adapter' && key && /^[a-z0-9][a-z0-9-]*$/u.test(key)) return Object.freeze({ kind: 'adapter', adapter: key });
  if (level === 'endpoint' && key) {
    const slash = key.indexOf('/');
    if (slash > 0 && slash < key.length - 1 && !key.includes('/', slash + 1)) {
      return Object.freeze({ kind: 'endpoint', adapter: key.slice(0, slash), endpoint: key.slice(slash + 1) });
    }
  }
  if (level === 'conversation' && key) {
    const ref = parseFeatureConversationKey(key);
    if (ref) return Object.freeze({ kind: 'endpoint', adapter: ref.adapter, endpoint: ref.endpointId });
  }
  return GLOBAL_TARGET;
}

const P = CONSOLE_PERMISSIONS;

/**
 * Every built-in Console RPC type → required permission. Types missing here are denied to
 * every non-root principal. Plugin RPC (`plugin.<id>.<method>`) is resolved by
 * {@link resolveConsoleRpcPermission}.
 */
export const CONSOLE_RPC_PERMISSIONS: Readonly<Record<string, ConsolePermission>> = Object.freeze({
  // Shell
  'ping': P.STATUS_VIEW,
  'entries:get': P.STATUS_VIEW,
  'pages:list': P.STATUS_VIEW,
  // Attention inbox (「需要你处理」): a dashboard read; items are filtered per permission inside.
  ...ATTENTION_RPC_PERMISSIONS,
  // Raw configuration (CONFIG_RPC)
  'config:get': P.OPS_CONFIG_READ,
  'config:get-all': P.OPS_CONFIG_READ,
  'config:get-source': P.OPS_CONFIG_READ,
  'config:get-project': P.OPS_CONFIG_READ,
  'config:explain': P.OPS_CONFIG_READ,
  'config:replace-source': P.OPS_CONFIG_WRITE,
  'config:set': P.OPS_CONFIG_WRITE,
  // Refined by payload in resolveConsoleRpcPermission.
  'config:patch': P.OPS_CONFIG_WRITE,
  'config:patch-project': P.OPS_CONFIG_WRITE,
  'config:apply': P.OPS_CONFIG_WRITE,
  // Schemas
  'schema:get': P.FEATURE_VIEW,
  'schema:get-all': P.FEATURE_VIEW,
  // Plugin management (PLUGIN_RPC)
  'plugin:inspect': P.FEATURE_VIEW,
  'plugin:plan-install': P.FEATURE_VIEW,
  'plugin:plan-uninstall': P.FEATURE_VIEW,
  'plugin:plan-update': P.FEATURE_VIEW,
  'plugin:plan-verification': P.FEATURE_VIEW,
  'plugin:validate-config': P.FEATURE_VIEW,
  'plugin:diagnose': P.FEATURE_VIEW,
  'plugin:apply': P.PLUGIN_MANAGE,
  'plugin:verify': P.PLUGIN_MANAGE,
  // Global plugin on / off: a gateway transaction (ADR 0054 §4), like `gateway.plugins.enable`.
  'plugin:set-enabled': P.PLUGIN_MANAGE,
  // Layered feature configuration (ADR 0050 §8); `feature.set-enabled` at `global` is refined
  // to plugin.manage in resolveConsoleRpcPermission.
  ...FEATURE_RPC_PERMISSIONS,
  ...CHAT_ROLES_RPC_PERMISSIONS,
  ...CHAT_BLOCKS_RPC_PERMISSIONS,
  // ADR 0060 §2 / §7: people behind chat identities; bind codes need only `self.chat-identity`.
  ...CHAT_PRINCIPALS_RPC_PERMISSIONS,
  // Project files / environment / database / process
  'files:tree': P.OPS_FILES_READ,
  'files:read': P.OPS_FILES_READ,
  'files:save': P.OPS_FILES_WRITE,
  'env:list': P.OPS_ENV_READ,
  'env:get': P.OPS_ENV_READ,
  'env:save': P.OPS_ENV_WRITE,
  // One variable as written (issue #1250): the stricter of the two env permissions, and the read
  // permission as well (`CONSOLE_RPC_ALSO_REQUIRES`); audited like every write-permission RPC.
  'env:reveal': P.OPS_ENV_WRITE,
  'db:info': P.OPS_DATABASE_READ,
  'db:tables': P.OPS_DATABASE_READ,
  'db:select': P.OPS_DATABASE_READ,
  'db:kv:get': P.OPS_DATABASE_READ,
  'db:kv:entries': P.OPS_DATABASE_READ,
  'db:insert': P.OPS_DATABASE_WRITE,
  'db:update': P.OPS_DATABASE_WRITE,
  'db:delete': P.OPS_DATABASE_WRITE,
  'db:drop-table': P.OPS_DATABASE_WRITE,
  'db:kv:set': P.OPS_DATABASE_WRITE,
  'db:kv:delete': P.OPS_DATABASE_WRITE,
  // Raw SQL, even read-only, is owner-level: a text classifier is no security boundary on a
  // database the gateway shares. Viewers keep structured browsing (db:select). Describe and
  // preview are structured and parameterised (preview only renders DDL).
  'db:query': P.OPS_DATABASE_SCHEMA,
  'db:schema:describe': P.OPS_DATABASE_READ,
  'db:schema:preview': P.OPS_DATABASE_READ,
  'db:execute': P.OPS_DATABASE_SCHEMA,
  'db:schema:apply': P.OPS_DATABASE_SCHEMA,
  'system:restart': P.OPS_RESTART,
  // Schedules
  'schedule:list': P.OPS_SCHEDULE_READ,
  'schedule:validate': P.OPS_SCHEDULE_READ,
  'schedule:add': P.OPS_SCHEDULE_WRITE,
  'schedule:update': P.OPS_SCHEDULE_WRITE,
  'schedule:set-agent': P.OPS_SCHEDULE_WRITE,
  'schedule:pause': P.OPS_SCHEDULE_WRITE,
  'schedule:resume': P.OPS_SCHEDULE_WRITE,
  'schedule:remove': P.OPS_SCHEDULE_WRITE,
  'schedule:run': P.OPS_SCHEDULE_WRITE,
  // Endpoints (ENDPOINT_RPC)
  'endpoint.list': P.ENDPOINT_VIEW,
  'endpoint.info': P.ENDPOINT_VIEW,
  'endpoint.test': P.ENDPOINT_VIEW,
  'endpoint.resolve_forward': P.ENDPOINT_VIEW,
  'endpoint.proxy_media': P.ENDPOINT_VIEW,
  'endpoint.friends': P.ENDPOINT_VIEW,
  'endpoint.groups': P.ENDPOINT_VIEW,
  'endpoint.channels': P.ENDPOINT_VIEW,
  'endpoint.group_members': P.ENDPOINT_VIEW,
  'endpoint.send_message': P.ENDPOINT_OPERATE,
  'endpoint.recall_message': P.ENDPOINT_OPERATE,
  'endpoint.react_message': P.ENDPOINT_OPERATE,
  'endpoint.delete_friend': P.ENDPOINT_OPERATE,
  'endpoint.group_kick': P.ENDPOINT_OPERATE,
  'endpoint.group_mute': P.ENDPOINT_OPERATE,
  'endpoint.group_admin': P.ENDPOINT_OPERATE,
  // Requests / notices / inbox (SIDE_EVENT_RPC, INBOX_RPC)
  'request.list': P.ENDPOINT_VIEW,
  'inbox.messages': P.ENDPOINT_VIEW,
  'inbox.requests': P.ENDPOINT_VIEW,
  'inbox.notices': P.ENDPOINT_VIEW,
  'inbox.recent': P.ENDPOINT_VIEW,
  'request.approve': P.ENDPOINT_OPERATE,
  'request.reject': P.ENDPOINT_OPERATE,
  'request.consumed': P.ENDPOINT_OPERATE,
  'notice.consumed': P.ENDPOINT_OPERATE,
  // Login assist (LOGIN_RPC)
  'login.list': P.ENDPOINT_VIEW,
  'login.submit': P.ENDPOINT_OPERATE,
  'login.cancel': P.ENDPOINT_OPERATE,
  // ADR 0058 login flows: reads with endpoint.view, actions that change a login with endpoint.operate.
  'login.flow.list': P.ENDPOINT_VIEW,
  'login.flow.get': P.ENDPOINT_VIEW,
  'login.relogin': P.ENDPOINT_OPERATE,
  'login.refresh': P.ENDPOINT_OPERATE,
  // Agent / Workroom
  'workrooms:get': P.AGENT_VIEW,
  'workrooms:set': P.AGENT_CONFIGURE,
  'workroom.profile.status': P.AGENT_VIEW,
  'workroom.knowledge.get': P.AGENT_VIEW,
  'workroom.profile.bootstrap': P.AGENT_CONFIGURE,
  'workroom.profile.pack.publish': P.AGENT_CONFIGURE,
  'workroom.profile.publish': P.AGENT_CONFIGURE,
  'workroom.profile.rollback': P.AGENT_CONFIGURE,
  'workroom.profile.policy.publish': P.AGENT_CONFIGURE,
  'workroom.knowledge.publish': P.AGENT_CONFIGURE,
  'workroom.knowledge.rollback': P.AGENT_CONFIGURE,
  // AGENT_COLLABORATION_RPC
  'agent.engagements.list': P.AGENT_VIEW,
  'agent.engagements.get': P.AGENT_VIEW,
  'agent.venues.list': P.AGENT_VIEW,
  // Access control (IAM_RPC)
  'iam.users.list': P.IAM_VIEW,
  'iam.roles.list': P.IAM_VIEW,
  'iam.tokens.list': P.IAM_VIEW,
  'iam.audit.list': P.IAM_VIEW,
  'iam.users.create': P.IAM_MANAGE,
  'iam.users.update': P.IAM_MANAGE,
  'iam.users.disable': P.IAM_MANAGE,
  'iam.users.delete': P.IAM_MANAGE,
  'iam.users.reset-password': P.IAM_MANAGE,
  'iam.roles.create': P.IAM_MANAGE,
  'iam.roles.update': P.IAM_MANAGE,
  'iam.roles.delete': P.IAM_MANAGE,
  'iam.bindings.set': P.IAM_MANAGE,
  'iam.tokens.create': P.IAM_MANAGE,
  'iam.tokens.revoke': P.IAM_MANAGE,
  // Terminal (ADR 0051): session open is a WebSocket; listed so the Console can gate the page.
  'terminal.open': P.OPS_TERMINAL,
  // Onboarding (ADR 0053 §4), gateway; steps also need agent.configure / endpoint.manage (§2).
  'onboarding.update': P.PLUGIN_MANAGE,
  // Management gateway (ADR 0054 §4 / §5), handled by the gateway process.
  ...GATEWAY_RPC_PERMISSIONS,
});

/**
 * Further permissions an RPC needs besides its {@link CONSOLE_RPC_PERMISSIONS} entry, carried on the
 * resolved rule as `alsoRequires` (each held globally, see {@link ConsoleRpcPermissionRule}).
 * `env:reveal` shows a secret: it needs both env permissions.
 */
export const CONSOLE_RPC_ALSO_REQUIRES: Readonly<Record<string, readonly ConsolePermission[]>> = Object.freeze({
  'env:reveal': Object.freeze<ConsolePermission[]>([P.OPS_ENV_READ]),
});

/** Adapter account mutations contributed by `defineAdapterConsoleRpc` (`plugin.<id>.endpoint-*`). */
const ADAPTER_ACCOUNT_METHODS: ReadonlySet<string> = new Set([
  'endpoint-add', 'endpoint-update', 'endpoint-start', 'endpoint-stop', 'endpoint-remove', 'endpoint-replace',
  // #1250: import a zhin.config.yml account into the persisted accounts / write persisted accounts back to the file.
  'endpoint-import', 'endpoint-writeback',
]);

/**
 * Adapter account methods that need more than `endpoint.manage`: `endpoint-writeback` rewrites the
 * project configuration file, so it also needs `ops.config.write` (held globally, like every
 * configuration write) — an account operator alone may not change `zhin.config.yml` (#1250).
 */
const ADAPTER_ACCOUNT_ALSO_REQUIRES: Readonly<Record<string, readonly ConsolePermission[]>> = Object.freeze({
  'endpoint-writeback': Object.freeze([P.OPS_CONFIG_WRITE]),
});

/** Adapter account reads contributed by `defineAdapterConsoleRpc` (#1250 `endpoint-drift`: ids and paths only). */
const ADAPTER_ACCOUNT_READ_METHODS: ReadonlySet<string> = new Set(['endpoint-drift']);

/** Plugin RPC shape admitted (then delegated) by the gate; the dispatcher answers only normalizable ones. */
const pluginRpcShapePattern = /^plugin\.(root(?:\/[a-z0-9][a-z0-9-]*)*)\.([a-zA-Z][a-zA-Z0-9.-]{0,79})$/u;
/** Accepted spellings: `plugin.<id>.<method>` / `plugin.<id>.action.<method>`, method kebab- or camelCase. */
const pluginRpcPattern = /^plugin\.(root(?:\/[a-z0-9][a-z0-9-]*)*)\.(?:action\.)?([a-zA-Z][a-zA-Z0-9-]{0,79})$/u;
/** Canonical method name (`parsePluginConsoleRpcType`). */
const canonicalPluginRpcMethod = /^[a-z][a-z0-9-]{0,63}$/u;

/** A plugin Console RPC type in its one canonical spelling (see {@link normalizePluginConsoleRpcType}). */
export interface NormalizedPluginConsoleRpcType {
  /** `plugin.<pluginId>.<method>` with the kebab-case method. */
  readonly type: string;
  readonly pluginId: string;
  /** Kebab-case method (`endpoint-writeback`). */
  readonly method: string;
  /** The method as sent (`endpointWriteback`), without any `action.` prefix. */
  readonly rawMethod: string;
}

/**
 * The single normalization of a plugin Console RPC type, shared by the permission catalog and the
 * runtime dispatcher so every spelling the dispatcher answers is authorized and audited as the
 * same method: strips an `action.` prefix from the method and turns camelCase into kebab-case
 * (`plugin.root/qq.action.endpointWriteback` → `plugin.root/qq.endpoint-writeback`). Returns null
 * for anything the dispatcher would not answer.
 */
export function normalizePluginConsoleRpcType(type: unknown): NormalizedPluginConsoleRpcType | null {
  if (typeof type !== 'string' || type.length > 640) return null;
  const match = pluginRpcPattern.exec(type);
  if (!match) return null;
  const pluginId = match[1]!;
  const rawMethod = match[2]!;
  const method = rawMethod.replace(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`);
  if (!canonicalPluginRpcMethod.test(method)) return null;
  return Object.freeze({ type: `plugin.${pluginId}.${method}`, pluginId, method, rawMethod });
}

/**
 * Whether `type` has the shape of a plugin Console RPC (`plugin.<pluginId>.<method>`). Its
 * method-level permissions are only known to the runtime dispatcher, which authorizes signed-in
 * principals and answers only types {@link normalizePluginConsoleRpcType} accepts (any other is
 * denied because no dispatcher answers it).
 */
export function isPluginConsoleRpcType(type: unknown): type is string {
  return typeof type === 'string' && type.length <= 640 && pluginRpcShapePattern.test(type);
}

export type ConsoleRpcPermissionRule =
  /**
   * `permission` at `target`; plus every `alsoRequires` permission held globally (an RPC whose
   * effect reaches beyond its target, e.g. an account write-back that rewrites the configuration
   * file). Enforcers must check both.
   */
  | Readonly<{ kind: 'exact'; permission: ConsolePermission; target: ConsoleScopeTarget; alsoRequires?: readonly ConsolePermission[] }>
  /**
   * Plugin-contributed RPC: `read` admits the call, `write` is required unless the
   * plugin declares the method read-only (decided by the plugin RPC dispatcher).
   */
  | Readonly<{ kind: 'plugin'; read: ConsolePermission; write: ConsolePermission; target: ConsoleScopeTarget }>;

/**
 * Required permission and scope target of one Console RPC, or `null` when the type is not
 * registered (deny for every non-root principal).
 */
export function resolveConsoleRpcPermission(type: unknown, message?: unknown): ConsoleRpcPermissionRule | null {
  if (typeof type !== 'string' || !type || type.length > 640) return null;
  const payload = rpcPayloads(message);
  if (Object.hasOwn(CONSOLE_RPC_PERMISSIONS, type)) {
    let permission = CONSOLE_RPC_PERMISSIONS[type]!;
    if (type === 'config:patch') {
      // Without instanceKey the Host allowlist only reaches AI/Ambient paths; with one it is plugin config.
      const instanceKey = firstString(payload, 'instanceKey');
      permission = instanceKey ? P.FEATURE_CONFIGURE : P.AGENT_CONFIGURE;
    }
    if (type === 'feature.set-enabled' && payload.some(item => item.level === 'global')) {
      // The global switch is plugin lifecycle (`disable_plugins`), run by the gateway (ADR 0054 §4).
      permission = FEATURE_GLOBAL_SWITCH_PERMISSION;
    }
    if (type === 'files:read' || type === 'files:save') {
      // The file manager also reaches dotenv and config files: they keep their own (secret) permission.
      const write = type === 'files:save';
      const file = projectFileKind(payload);
      if (file === 'env') permission = write ? P.OPS_ENV_WRITE : P.OPS_ENV_READ;
      if (file === 'config') permission = write ? P.OPS_CONFIG_WRITE : P.OPS_CONFIG_READ;
    }
    const alsoRequires = Object.hasOwn(CONSOLE_RPC_ALSO_REQUIRES, type) ? CONSOLE_RPC_ALSO_REQUIRES[type]! : undefined;
    return Object.freeze({ kind: 'exact', permission, target: rpcTarget(type, permission, payload), ...(alsoRequires ? { alsoRequires } : {}) });
  }
  // Every spelling resolves through the canonical method, so camelCase / `action.` forms carry the
  // same target, `alsoRequires` and write classification (audit) as the kebab form.
  if (!isPluginConsoleRpcType(type)) return null;
  const plugin = normalizePluginConsoleRpcType(type);
  // Plugin-shaped but not addressable (e.g. a dotted method): no dispatcher answers it, so the
  // generic rule only lets the gate delegate — and the caller then denies.
  if (!plugin) return Object.freeze({ kind: 'plugin', read: P.FEATURE_VIEW, write: P.FEATURE_CONFIGURE, target: GLOBAL_TARGET });
  const { pluginId, method } = plugin;
  if (ADAPTER_ACCOUNT_METHODS.has(method)) {
    const alias = pluginAlias(pluginId);
    const id = firstString(payload, 'id');
    const target: ConsoleScopeTarget = !alias
      ? GLOBAL_TARGET
      : id && method !== 'endpoint-add' && method !== 'endpoint-replace'
        ? Object.freeze({ kind: 'endpoint', adapter: alias, endpoint: id })
        : Object.freeze({ kind: 'adapter', adapter: alias });
    const alsoRequires = Object.hasOwn(ADAPTER_ACCOUNT_ALSO_REQUIRES, method) ? ADAPTER_ACCOUNT_ALSO_REQUIRES[method] : undefined;
    return Object.freeze({ kind: 'exact', permission: P.ENDPOINT_MANAGE, target, ...(alsoRequires ? { alsoRequires } : {}) });
  }
  if (ADAPTER_ACCOUNT_READ_METHODS.has(method)) {
    const alias = pluginAlias(pluginId);
    return Object.freeze({ kind: 'exact', permission: P.ENDPOINT_VIEW,
      target: alias ? Object.freeze({ kind: 'adapter', adapter: alias }) : GLOBAL_TARGET });
  }
  return Object.freeze({ kind: 'plugin', read: P.FEATURE_VIEW, write: P.FEATURE_CONFIGURE, target: GLOBAL_TARGET });
}

/**
 * Whether the grants satisfy a rule's `alsoRequires` (each held globally). True for rules without
 * any. Callers check the rule's own permission separately.
 */
export function grantsAllowAlsoRequired(
  grants: readonly ConsoleGrant[],
  rule: ConsoleRpcPermissionRule | null | undefined,
  levelOf?: ConsolePluginPermissionLevelResolver,
): boolean {
  const also = rule?.kind === 'exact' ? rule.alsoRequires ?? [] : [];
  return also.every(permission => grantsAllow(grants, permission, GLOBAL_TARGET, levelOf));
}

/** Static form of {@link resolveConsoleRpcPermission} without a payload. */
export function consoleRpcPermission(type: unknown): ConsolePermission | null {
  const rule = resolveConsoleRpcPermission(type);
  if (!rule) return null;
  return rule.kind === 'exact' ? rule.permission : rule.read;
}

export interface ConsoleHttpPermissionRule {
  readonly method: 'GET' | 'POST' | 'PUT' | 'DELETE' | '*';
  /** Path relative to the API base. `prefix` also matches sub-paths. */
  readonly path: string;
  readonly prefix?: boolean;
  /**
   * `rpc`: the route carries Console RPC envelopes and is checked per message type.
   * `authenticated`: any signed-in user or API token (its handler decides further).
   * `bootstrap`: only the bootstrap token (or an open local Host) before setup.
   * `public`: no credential.
   */
  readonly permission: ConsolePermission | 'rpc' | 'authenticated' | 'bootstrap' | 'public';
}

const httpRule = (
  method: ConsoleHttpPermissionRule['method'],
  path: string,
  permission: ConsoleHttpPermissionRule['permission'],
  prefix = false,
): ConsoleHttpPermissionRule => Object.freeze({ method, path, permission, ...(prefix ? { prefix } : {}) });

/** Every Console `/api` route → required permission (paths relative to the API base). */
export const CONSOLE_HTTP_PERMISSIONS: readonly ConsoleHttpPermissionRule[] = Object.freeze([
  httpRule('POST', '/console/request', 'rpc'),
  // zhinjs/zhin#1250: which RPC types this Host answers (`CONSOLE_CAPABILITIES_PATH`).
  httpRule('GET', '/console/capabilities', 'authenticated'),
  httpRule('POST', '/auth/login', 'public'),
  httpRule('POST', '/auth/ticket', 'public'),
  httpRule('GET', '/auth/setup', 'bootstrap'),
  httpRule('POST', '/auth/setup', 'bootstrap'),
  httpRule('GET', '/auth/setup/database', 'bootstrap'),
  httpRule('POST', '/auth/setup/database', 'bootstrap'),
  httpRule('POST', '/auth/setup/database/test', 'bootstrap'),
  httpRule('POST', '/auth/logout', 'authenticated'),
  // Public so a signed-out Console can read `setupRequired`; the handler reports the caller.
  httpRule('GET', '/auth/me', 'public'),
  httpRule('POST', '/auth/password', 'authenticated'),
  httpRule('GET', '/auth/tokens', 'authenticated'),
  httpRule('POST', '/auth/tokens', 'authenticated'),
  httpRule('POST', '/auth/tokens/revoke', 'authenticated'),
  httpRule('GET', '/system/status', P.STATUS_VIEW),
  httpRule('GET', '/system/readiness', P.STATUS_VIEW),
  httpRule('GET', '/stats', P.STATUS_VIEW),
  httpRule('GET', '/events', P.STATUS_VIEW),
  httpRule('GET', '/events/history', P.STATUS_VIEW),
  httpRule('GET', '/logs', P.STATUS_VIEW),
  httpRule('GET', '/logs/stats', P.STATUS_VIEW),
  httpRule('DELETE', '/logs', P.OPS_DATABASE_WRITE),
  httpRule('POST', '/logs/cleanup', P.OPS_DATABASE_WRITE),
  httpRule('GET', '/messages/diagnostics', P.STATUS_VIEW),
  // Recent Agent turns (session names, principals, models): Agent data, not status.
  httpRule('GET', '/introspection/recent-turns', P.AGENT_VIEW),
  httpRule('GET', '/introspection', P.STATUS_VIEW, true),
  httpRule('POST', '/introspection/components/render', P.STATUS_VIEW),
  // #1250: a throw-away MCP connection (may start the configured stdio command).
  httpRule('POST', '/introspection/mcp/test', P.AGENT_CONFIGURE),
  httpRule('GET', '/commands/permissions', P.STATUS_VIEW),
  httpRule('POST', '/commands/permissions/explain', P.STATUS_VIEW),
  httpRule('GET', '/marketplace/updates', P.FEATURE_VIEW),
  httpRule('GET', '/plugins', P.FEATURE_VIEW, true),
  httpRule('GET', '/tasks/providers', P.FEATURE_VIEW),
  httpRule('GET', '/tasks/use-cases', P.FEATURE_VIEW),
  httpRule('POST', '/tasks/create', P.FEATURE_CONFIGURE),
  httpRule('POST', '/tasks/change', P.FEATURE_CONFIGURE),
  httpRule('GET', '/conversations/history', P.ENDPOINT_VIEW),
  httpRule('GET', '/conversations/results', P.ENDPOINT_VIEW),
  httpRule('GET', '/conversations/outcomes', P.ENDPOINT_VIEW),
  httpRule('GET', '/conversations/workspaces', P.ENDPOINT_VIEW),
  httpRule('PUT', '/conversations/workspaces', P.ENDPOINT_OPERATE),
  httpRule('GET', '/conversations/workspaces/commands', P.ENDPOINT_VIEW),
  httpRule('GET', '/interactions/pending', P.ENDPOINT_VIEW),
  httpRule('POST', '/message/send', P.ENDPOINT_OPERATE),
  // ADR 0064 D12 / D13 (I1): Sandbox hosted uploads. `/sandbox/media/<endpoint>` uploads and
  // `…/<id>` deletes (revokes) with the same permission as the `/sandbox` socket; the Console
  // download `GET …/<endpoint>/<id>` needs view. The handlers also check the endpoint scope, the
  // conversation the file belongs to and, for delete, its uploader.
  httpRule('POST', '/sandbox/media', P.ENDPOINT_OPERATE, true),
  httpRule('DELETE', '/sandbox/media', P.ENDPOINT_OPERATE, true),
  httpRule('GET', '/sandbox/media', P.ENDPOINT_VIEW, true),
  httpRule('GET', '/data-migrations', P.OPS_DATABASE_READ),
  httpRule('POST', '/data-migrations/commands', P.OPS_DATABASE_WRITE),
  httpRule('GET', '/agent/sessions', P.AGENT_VIEW, true),
  httpRule('POST', '/agent/sessions', P.AGENT_CONFIGURE, true),
  httpRule('GET', '/agent/engagements', P.AGENT_VIEW, true),
  httpRule('GET', '/agent/venues', P.AGENT_VIEW),
  httpRule('GET', '/agent/traces', P.AGENT_VIEW),
  httpRule('GET', '/agent/trace-archive', P.AGENT_VIEW, true),
  httpRule('POST', '/agent/tasks/cancel', P.AGENT_CONFIGURE),
  httpRule('GET', '/agent/inference', P.AGENT_VIEW, true),
  httpRule('*', '/agent/inference', P.AGENT_CONFIGURE, true),
  httpRule('GET', '/schedules', P.OPS_SCHEDULE_READ),
  httpRule('POST', '/schedules', P.OPS_SCHEDULE_WRITE, true),
  httpRule('GET', '/schedules/execution', P.OPS_SCHEDULE_READ),
  httpRule('GET', '/schedules/executions', P.OPS_SCHEDULE_READ),
  httpRule('POST', '/schedules/executions/cleanup', P.OPS_SCHEDULE_WRITE),
  httpRule('GET', '/assistant/jobs', P.OPS_SCHEDULE_READ),
  httpRule('POST', '/assistant/jobs', P.OPS_SCHEDULE_WRITE, true),
  httpRule('GET', '/assistant/execution', P.OPS_SCHEDULE_READ),
  httpRule('GET', '/assistant/executions', P.OPS_SCHEDULE_READ),
  httpRule('POST', '/assistant/executions/cleanup', P.OPS_SCHEDULE_WRITE),
  httpRule('POST', '/assistant/events', P.AGENT_CONFIGURE),
  // ADR 0051: the WebSocket `/console/terminal` authenticates with a one-time ticket.
  httpRule('GET', '/console/terminal/targets', P.OPS_TERMINAL),
  httpRule('POST', '/console/terminal/tickets', P.OPS_TERMINAL),
  // ADR 0054 §4: gateway-side SSE of package transactions (also merged into `/events`).
  httpRule('GET', '/gateway/packages/progress', P.PLUGIN_MANAGE),
  // Deployment health (process, accounts, memory), answered by the gateway even while the
  // instance is down: same permission as the instance status it summarizes.
  httpRule('GET', '/gateway/health', P.STATUS_VIEW),
]);

/**
 * Permission rule for one HTTP request under the API base; `null` = unmapped (deny).
 * `relativePath` excludes the API base and has no trailing slash.
 */
export function resolveConsoleHttpPermission(method: string, relativePath: string): ConsoleHttpPermissionRule | null {
  const verb = method.toUpperCase();
  let best: ConsoleHttpPermissionRule | null = null;
  let bestScore = -1;
  for (const rule of CONSOLE_HTTP_PERMISSIONS) {
    if (rule.method !== '*' && rule.method !== verb) continue;
    const matches = rule.path === relativePath
      || (rule.prefix === true && relativePath.startsWith(`${rule.path}/`));
    if (!matches) continue;
    // Longer paths win; an exact method beats the wildcard at the same length.
    const score = rule.path.length * 2 + (rule.method === '*' ? 0 : 1) + (rule.path === relativePath ? 1 : 0);
    if (score > bestScore) {
      best = rule;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Host-authenticated WebSocket paths the Console opens, and what they require. A key also
 * covers its sub-paths (`/sandbox` → `/sandbox/<endpoint>`). Every other host-authenticated
 * socket is denied to users; adapter reverse sockets authenticate themselves (`auth: 'protocol'`).
 */
export const CONSOLE_WS_PERMISSIONS: Readonly<Record<string, ConsolePermission>> = Object.freeze({
  '/chat': P.ENDPOINT_OPERATE,
  '/sandbox': P.ENDPOINT_OPERATE,
});

/** Permission a host-authenticated WebSocket path requires; `null` = not a Console socket (deny). */
export function resolveConsoleWsPermission(pathname: string): ConsolePermission | null {
  let best: string | null = null;
  for (const key of Object.keys(CONSOLE_WS_PERMISSIONS)) {
    if ((pathname === key || pathname.startsWith(`${key}/`)) && (best === null || key.length > best.length)) best = key;
  }
  return best === null ? null : CONSOLE_WS_PERMISSIONS[best]!;
}

/**
 * Whether a grant at `scope` covers `target` for `permission`. Plugin permissions
 * (`<plugin>:<action>`) count at an adapter / endpoint scope only when the call names that exact
 * adapter or endpoint (plugin Console RPC of an adapter plugin); never for `any` or global targets.
 */
export function bindingScopeCovers(
  scope: ConsoleBindingScope,
  permission: string,
  target: ConsoleScopeTarget,
): boolean {
  if (scope.kind === 'global') return true;
  const plugin = isConsolePluginPermission(permission);
  if (!plugin && !CONSOLE_SCOPED_PERMISSIONS.has(permission as ConsolePermission)) return false;
  if (target.kind === 'any') return !plugin;
  if (target.kind === 'global') return false;
  if (scope.kind === 'adapter') return target.adapter === scope.key;
  return target.kind === 'endpoint' && scope.key === `${target.adapter}/${target.endpoint}`;
}

/**
 * Whether a grant (or a user's role binding) is the built-in `owner` role at the **global** scope —
 * the Console owner (ADR 0049). The one definition the Host, the gateway and its token registry share.
 */
export function isGlobalOwnerGrant(grant: Readonly<{ role?: string; scope: ConsoleBindingScope }>): boolean {
  return grant.role === 'owner' && grant.scope.kind === 'global';
}

/** Whether any of `grants` (grants or role bindings) is a global `owner` ({@link isGlobalOwnerGrant}). */
export function hasGlobalOwnerGrant(grants: readonly Readonly<{ role?: string; scope: ConsoleBindingScope }>[]): boolean {
  return grants.some(isGlobalOwnerGrant);
}

/**
 * Whether any grant holds `permission` for `target`. A plugin permission (`<plugin>:<action>`)
 * is also held through `plugin.perms.<level>`; `levelOf` supplies declared levels (default:
 * inferred from the suffix). Plugin permissions count at an adapter / endpoint binding only for a
 * target naming that adapter or endpoint (see {@link bindingScopeCovers}); otherwise global only.
 */
export function grantsAllow(
  grants: readonly ConsoleGrant[],
  permission: string,
  target: ConsoleScopeTarget = GLOBAL_TARGET,
  levelOf?: ConsolePluginPermissionLevelResolver,
): boolean {
  const plugin = isConsolePluginPermission(permission);
  return grants.some(grant => (grant.permissions.includes(permission)
    || (plugin && permissionListHoldsPluginPermission(grant.permissions, permission, levelOf)))
    && bindingScopeCovers(grant.scope, permission, target));
}

/** Parses `global` / `adapter:<alias>` / `endpoint:<alias>/<id>` style scope input. */
export function parseConsoleBindingScope(kind: unknown, key: unknown): ConsoleBindingScope | null {
  if (kind === 'global' || kind === undefined || kind === null) {
    return key === undefined || key === null || key === '' ? Object.freeze({ kind: 'global' }) : null;
  }
  if (typeof key !== 'string' || !key || key.length > 256 || key.trim() !== key) return null;
  if (kind === 'adapter') return key.includes('/') ? null : Object.freeze({ kind: 'adapter', key });
  if (kind === 'endpoint') {
    const slash = key.indexOf('/');
    return slash > 0 && slash < key.length - 1 ? Object.freeze({ kind: 'endpoint', key }) : null;
  }
  return null;
}

function rpcPayloads(message: unknown): readonly Record<string, unknown>[] {
  if (!isRecord(message)) return [];
  const data = isRecord(message.data) ? message.data : undefined;
  return data ? [data, message] : [message];
}

/** First non-empty string at `key`; `null` when sources disagree or none has one. */
function firstString(payloads: readonly Record<string, unknown>[], key: string): string | null {
  let found: string | null = null;
  for (const payload of payloads) {
    const value = payload[key];
    if (typeof value !== 'string' || !value.trim()) continue;
    if (found !== null && found !== value.trim()) return null;
    found = value.trim();
  }
  return found;
}

function hasConflict(payloads: readonly Record<string, unknown>[], key: string): boolean {
  const values = new Set(payloads.map(payload => payload[key]).filter(value => typeof value === 'string' && value.trim())
    .map(value => (value as string).trim()));
  return values.size > 1;
}

const listAllTypes: ReadonlySet<string> = new Set(['endpoint.list']);

function rpcTarget(type: string, permission: ConsolePermission, payloads: readonly Record<string, unknown>[]): ConsoleScopeTarget {
  if (!CONSOLE_SCOPED_PERMISSIONS.has(permission)) return GLOBAL_TARGET;
  // Console accounts and bindings (`iam.*`) are global objects: never scoped.
  if (type.startsWith('iam.')) return GLOBAL_TARGET;
  if (type.startsWith('feature.') || type.startsWith('chat-roles.') || type.startsWith('chat-blocks.') || type.startsWith('chat-principals.') || type.startsWith('chat-identities.')) {
    const level = firstString(payloads, 'level');
    const key = firstString(payloads, 'key');
    if (hasConflict(payloads, 'level') || hasConflict(payloads, 'key')) return GLOBAL_TARGET;
    return featureScopeTarget(level ?? undefined, key ?? undefined);
  }
  if (type.startsWith('plugin:')) return GLOBAL_TARGET;
  if (listAllTypes.has(type)) return ANY_TARGET;
  if (hasConflict(payloads, 'adapter') || hasConflict(payloads, 'endpointKey')) return GLOBAL_TARGET;
  const adapter = firstString(payloads, 'adapter');
  let endpoint = firstString(payloads, 'endpointKey');
  if (type === 'endpoint.resolve_forward') {
    if (hasConflict(payloads, 'endpointId')) return GLOBAL_TARGET;
    const endpointId = firstString(payloads, 'endpointId');
    if (endpoint && endpointId && endpoint !== endpointId) return GLOBAL_TARGET;
    endpoint ??= endpointId;
  }
  if (type === 'endpoint.proxy_media') {
    if (hasConflict(payloads, 'endpoint') || hasConflict(payloads, 'endpointId')) return GLOBAL_TARGET;
    const endpointParam = firstString(payloads, 'endpoint');
    const endpointId = firstString(payloads, 'endpointId');
    if (endpoint && endpointParam && endpoint !== endpointParam) return GLOBAL_TARGET;
    if (endpoint && endpointId && endpoint !== endpointId) return GLOBAL_TARGET;
    if (endpointParam && endpointId && endpointParam !== endpointId) return GLOBAL_TARGET;
    endpoint ??= endpointParam ?? endpointId;
  }
  if (adapter && endpoint) return Object.freeze({ kind: 'endpoint', adapter, endpoint });
  // Payloads naming only an adapter, or none, can reach every account: global only.
  return GLOBAL_TARGET;
}

/** `env` / `config` when an RPC names a dotenv or root config file; ambiguous input counts as `env`. */
function projectFileKind(payloads: readonly Record<string, unknown>[]): 'env' | 'config' | 'other' {
  if (hasConflict(payloads, 'filePath')) return 'env';
  // Handlers stringify the field: anything but a plain string could still name a dotenv file.
  if (payloads.some(payload => payload.filePath !== undefined && typeof payload.filePath !== 'string')) return 'env';
  const path = firstString(payloads, 'filePath');
  if (!path) return 'other';
  const base = path.replace(/\\/gu, '/').split('/').filter(Boolean).pop()?.toLowerCase() ?? '';
  if (base === '.env' || base.startsWith('.env.')) return 'env';
  if (/^(?:zhin\.)?config\.(?:ya?ml|json)$/u.test(base)) return 'config';
  return 'other';
}

function pluginAlias(pluginId: string): string | null {
  const parts = pluginId.split('/');
  return parts.length === 2 && parts[0] === 'root' ? parts[1]! : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
