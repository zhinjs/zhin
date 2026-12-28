import {
  auditActor,
  authorizeConsoleRpc,
  DATABASE_BUSY_CODE,
  DATABASE_BUSY_MESSAGE,
  DATABASE_BUSY_RETRY_AFTER_SECONDS,
  dispatchRuntimeConsoleRpc,
  HttpBodyError,
  isAuditedRpcDenial,
  isDatabaseBusyError,
  isUserPrincipal,
  jsonResponse,
  loginAuditDetail,
  pickRpcReply,
  principalAllows,
  readJsonBody,
  rpcAuditDetail,
  rpcAuditTarget,
  unknownConsoleRpcError,
  unknownRpcLog,
  unrestrictedConsoleAccess,
  type ConsolePrincipal,
  type ConsoleRpcDecision,
  type HttpHost,
} from '@zhin.js/http';
import {
  ConsoleRpcRequestScope,
} from './rpc-context.js';
import type { AgentConsolePort } from './agent-console.js';
import { engagementSummaryView } from './engagement-view.js';
import type { ConsoleRpcComposition } from './rpc-composition.js';
import { dispatchPluginConsoleRpcRequest } from './plugin-console-rpc.js';
import { IAM_RPC } from '@zhin.js/console';
import type { IamRpcReply } from '@zhin.js/gateway/iam';
import { createFeatureRpcContext, dispatchFeatureConsoleRpc } from './console-feature-rpc.js';

const IAM_RPC_TYPES: ReadonlySet<string> = new Set(Object.values(IAM_RPC));
import { dispatchChatRolesConsoleRpc } from './chat-roles-rpc.js';
import { dispatchChatBlocksConsoleRpc } from './chat-blocks-rpc.js';
import { dispatchChatRoleImportsConsoleRpc } from './chat-role-imports-rpc.js';
import { chatGrantorName, dispatchChatPrincipalsConsoleRpc } from './chat-principals-rpc.js';
import { simulatedAdapterAliases } from '../chat-role-migration.js';
import { AttentionObservations, AttentionSourceCache, AttentionWarnings, allowsEndpointAccount, dispatchAttentionConsoleRpc } from './attention.js';
import { createAttentionSources } from './attention-sources.js';
import {
  CONSOLE_CAPABILITIES_PATH,
  CONSOLE_DENIAL_REASONS,
  CONSOLE_PERMISSIONS,
  CONSOLE_UNKNOWN_RPC_CODE,
  featureScopeTarget,
  normalizePluginConsoleRpcType,
  type ConsoleDenialReason,
  type ConsoleFeatureOverrideOperator,
} from '@zhin.js/console';
import { instanceConsoleCapabilities, isInstanceConsoleRpcType } from './rpc-capabilities.js';
import type { ConsoleIamService } from '@zhin.js/gateway/iam';
import { internalErrorResponse } from './internal-error.js';
import { getLogger } from '@zhin.js/logger';

const attentionLogger = getLogger('console');

export interface RegisterConsoleRpcRouteOptions extends ConsoleRpcComposition {
  readonly http: HttpHost;
  readonly base: string;
  /** Console access control (ADR 0049); `iam.*` answers 503 without it. */
  readonly consoleIam?: () => ConsoleIamService | undefined;
}

const OPEN_HOST: ConsolePrincipal = Object.freeze({ kind: 'bootstrap', open: true });

/** The Host resolves a principal for every `/api` request; a bare test host without credentials is open. */
function rpcPrincipal(http: HttpHost, resolved: ConsolePrincipal | undefined): ConsolePrincipal | undefined {
  return resolved ?? (http.tokenRegistry?.hasAnyToken() ? undefined : OPEN_HOST);
}

/** Writer of Console feature overrides (#1250): the signed-in principal and its display name. */
export function consoleOverrideOperator(principal: ConsolePrincipal): ConsoleFeatureOverrideOperator {
  if (principal.kind === 'bootstrap') return Object.freeze({ source: 'console' as const });
  return Object.freeze({ source: 'console' as const, principalId: principal.userId,
    ...(principal.displayName || principal.username ? { displayName: principal.displayName || principal.username } : {}) });
}

export function registerConsoleRpcRoute(options: RegisterConsoleRpcRouteOptions): void {
  const { http, base } = options;
  // Console SQL is recorded with its literals redacted by the database Host's own lexer.
  const redactSql = options.databaseHost?.console?.redactSql;
  const auditOptions = redactSql ? { redactSql: (sql: string) => redactSql(sql) } : undefined;
  const attentionSources = createAttentionSources(options);
  const attentionObservations = new AttentionObservations();
  // Raw reads of plugins / config / MCP / logs are shared between requests (15 s or until the
  // project files or the runtime generation change); filtering below stays per principal.
  const attentionCache = new AttentionSourceCache({ ...(attentionSources.revision ? { revision: attentionSources.revision } : {}) });
  const attentionWarnings = new AttentionWarnings(message => attentionLogger.warn(message), { debug: message => attentionLogger.debug(message) });

  http.route('POST', `${base}/console/request`, async (request, context) => {
    const authScope = 'full' as const;
    let principal: ConsolePrincipal | undefined;
    let message: Record<string, unknown> = {};
    let decision: ConsoleRpcDecision | undefined;
    const audit = (outcome: 'ok' | 'denied' | 'error', body?: Record<string, unknown>, reason?: ConsoleDenialReason | IamRpcReply['denial']) => {
      if (!decision) return;
      if (outcome !== 'denied' && !(decision.allowed && decision.write)) return;
      // zhinjs/zhin#1250: an RPC the instance does not have is not a security refusal.
      if (!isAuditedRpcDenial(decision) && !decision.allowed) return;
      const why = reason ?? (decision.allowed ? undefined : decision.reason);
      try {
        // ADR 0058: login actions also record their result category (never values or messages).
        const login = loginAuditDetail(message.type, body?.data);
        const detail = login ? { ...rpcAuditDetail(message, body, auditOptions), ...login } : rpcAuditDetail(message, body, auditOptions);
        http.tokenRegistry?.accessProvider?.audit?.({
          actor: auditActor(principal),
          // Plugin RPCs are audited under their canonical method, whatever spelling was sent.
          action: `rpc:${normalizePluginConsoleRpcType(message.type)?.type ?? String(message.type ?? '')}`.slice(0, 256),
          ...(decision.allowed && rpcAuditTarget(decision.rule) ? { target: rpcAuditTarget(decision.rule)! } : {}),
          outcome,
          detail: outcome === 'denied' && why ? { ...detail, reason: why } : detail,
          ...(context.remoteAddress ? { ip: context.remoteAddress } : {}),
        });
      } catch { /* audit never breaks a request */ }
    };
    const reply = (status: number, body: Record<string, unknown>, headers?: HeadersInit) => {
      if (decision?.allowed && decision.write) audit(status < 400 && body.success !== false ? 'ok' : 'error', body);
      return jsonResponse(status, body, headers);
    };
    const noStore = { 'cache-control': 'no-store' };
    // SQLite stayed locked past the retry budget: the reply the management gateway gives.
    const databaseBusy = (requestId: unknown, data?: unknown) => reply(503, {
      success: false, code: DATABASE_BUSY_CODE, error: DATABASE_BUSY_MESSAGE, ...(data !== undefined ? { data } : {}), requestId,
    }, { ...noStore, 'retry-after': String(DATABASE_BUSY_RETRY_AFTER_SECONDS) });
    try {
      message = (await readJsonBody<Record<string, unknown>>(request)) ?? {};
      principal = rpcPrincipal(http, context.principal);
      if (!principal) {
        return jsonResponse(401, { success: false, code: 'unauthorized', error: 'Invalid or missing token', requestId: message.requestId });
      }
      decision = authorizeConsoleRpc(principal, message, { registered: isInstanceConsoleRpcType });
      if (!decision.allowed) {
        if (decision.code === CONSOLE_UNKNOWN_RPC_CODE) {
          // Nothing ran and nothing else is disclosed; logged (debug, deduplicated), not audited.
          unknownRpcLog.note(message.type);
          return jsonResponse(404, { success: false, code: decision.code, error: decision.error, requestId: message.requestId }, noStore);
        }
        audit('denied');
        return jsonResponse(403, { success: false, code: decision.code, error: decision.error, requestId: message.requestId });
      }
      const access = http.tokenRegistry?.accessFor(principal) ?? unrestrictedConsoleAccess;
      if (typeof message.type === 'string' && IAM_RPC_TYPES.has(message.type)) {
        const { dispatchIamRpc } = await import('@zhin.js/gateway/iam');
        const result: IamRpcReply = await dispatchIamRpc(message as Parameters<typeof dispatchIamRpc>[0], options.consoleIam?.(), principal);
        // #1250: an IAM write refused to an API token is audited as a denial, not an error.
        if (result.denial) {
          audit('denied', result.body, result.denial);
          return jsonResponse(result.status, result.body, noStore);
        }
        return reply(result.status, result.body, noStore);
      }
      const authorizedPrincipal = principal;
      // ADR 0060 Q12: a linked Console user's cached display name follows their own calls.
      if (isUserPrincipal(principal)) {
        options.featureStores?.people?.touchConsoleUser(principal.userId, principal.displayName);
        // ADR 0060 §2.4: a bind code carries roles only while its creator still holds global iam.manage.
        options.featureStores?.bindCodes?.observeAuthority(principal.userId, principalAllows(principal, CONSOLE_PERMISSIONS.IAM_MANAGE));
      }
      // Aliases of the loaded local simulation adapters (`runtime.sandbox`, ADR 0060 §5.4).
      const currentSimulatedAdapters = (): readonly string[] => {
        const lease = options.snapshots?.acquire();
        if (!lease) return [];
        try { return simulatedAdapterAliases(lease.value); } finally { lease.release(); }
      };
      // ADR 0060 §2 / §7: people behind chat identities; bind codes only for the caller's own link.
      const chatPrincipalsReply = await dispatchChatPrincipalsConsoleRpc(message, {
        ...(options.featureStores?.people ? { people: options.featureStores.people } : {}),
        ...(options.featureStores?.bindCodes ? { codes: options.featureStores.bindCodes } : {}),
        authorize: request => principalAllows(authorizedPrincipal, CONSOLE_PERMISSIONS.IAM_MANAGE, featureScopeTarget(request.level, request.key)),
        ...(isUserPrincipal(principal) ? { consoleUser: { userId: principal.userId, displayName: principal.displayName } } : {}),
        actor: auditActor(principal),
        publishEvent: (type, data) => options.hub.publish(type, data),
        simulatedAdapters: currentSimulatedAdapters,
      });
      if (chatPrincipalsReply) {
        return reply(chatPrincipalsReply.status, chatPrincipalsReply.body, noStore);
      }
      // Scoped bindings count for every scope under them (a conversation counts for its endpoint).
      const featureReply = await dispatchFeatureConsoleRpc(message, createFeatureRpcContext(options, authScope,
        request => principalAllows(authorizedPrincipal, request.permission, featureScopeTarget(request.level, request.key)),
        auditActor(principal),
        // Overrides are environment-expanded: only principals that may edit `.env` themselves
        // (owners, `ops.env.write`) may plant `${…}` / `env://` references through feature.*.
        () => principalAllows(authorizedPrincipal, CONSOLE_PERMISSIONS.OPS_ENV_WRITE),
        consoleOverrideOperator(authorizedPrincipal),
        // Sandbox workspace names are shown where the workspace directory is (`endpoint.view`).
        () => principalAllows(authorizedPrincipal, CONSOLE_PERMISSIONS.ENDPOINT_VIEW)));
      if (featureReply?.body.code === DATABASE_BUSY_CODE) return databaseBusy(message.requestId);
      if (featureReply) {
        return reply(featureReply.status, featureReply.body, noStore);
      }
      // ADR 0060 §4.2: the configuration import of chat roles needs global `iam.manage`.
      const chatRoleImportsReply = await dispatchChatRoleImportsConsoleRpc(message, {
        ...(options.featureStores?.chatRoleImports ? { imports: options.featureStores.chatRoleImports } : {}),
        ...(options.featureStores?.roles ? { roles: options.featureStores.roles } : {}),
        ...(options.featureStores?.personalPrincipalImports ? { personal: options.featureStores.personalPrincipalImports } : {}),
        ...(options.featureStores?.people ? { people: options.featureStores.people } : {}),
        audit: entry => options.featureStores?.chatRoleAudit?.()?.(entry),
        authorizeGlobal: () => principalAllows(authorizedPrincipal, CONSOLE_PERMISSIONS.IAM_MANAGE),
        actor: auditActor(principal),
        publishEvent: (type, data) => options.hub.publish(type, data),
        simulatedAdapters: currentSimulatedAdapters,
      });
      if (chatRoleImportsReply) {
        return reply(chatRoleImportsReply.status, chatRoleImportsReply.body, noStore);
      }
      // ADR 0056 §3: chat roles; adapter / endpoint-scoped `iam.manage` counts under its scope.
      const chatRolesReply = await dispatchChatRolesConsoleRpc(message, {
        ...(options.featureStores?.roles ? { roles: options.featureStores.roles } : {}),
        authorize: request => principalAllows(authorizedPrincipal, request.permission, featureScopeTarget(request.level, request.key)),
        // Names taken from Console links are global information (ADR 0060 §7).
        ...(principalAllows(authorizedPrincipal, CONSOLE_PERMISSIONS.IAM_MANAGE)
          ? { grantorName: (grantedBy: string) => chatGrantorName(options.featureStores?.people, grantedBy) } : {}),
        actor: auditActor(principal),
        ...(isUserPrincipal(principal) && principal.displayName ? { actorDisplayName: principal.displayName } : {}),
        publishEvent: (type, data) => options.hub.publish(type, data),
        simulatedAdapters: currentSimulatedAdapters,
      });
      if (chatRolesReply) {
        return reply(chatRolesReply.status, chatRolesReply.body, noStore);
      }
      const chatBlocksReply = await dispatchChatBlocksConsoleRpc(message, {
        ...(options.featureStores?.blocks ? { blocks: options.featureStores.blocks } : {}),
        ...(options.featureStores?.roles ? { roles: options.featureStores.roles } : {}),
        authorize: request => principalAllows(authorizedPrincipal, CONSOLE_PERMISSIONS.IAM_MANAGE, featureScopeTarget(request.level, request.key)),
        actor: auditActor(principal),
        publishEvent: (type, data) => options.hub.publish(type, data),
      });
      if (chatBlocksReply) {
        return reply(chatBlocksReply.status, chatBlocksReply.body, noStore);
      }
      // 「需要你处理」: every item is filtered by what this principal may view.
      const attentionReply = await dispatchAttentionConsoleRpc(message, {
        sources: attentionSources,
        observations: attentionObservations,
        cache: attentionCache,
        warnings: attentionWarnings,
        allows: (permission, target) => principalAllows(authorizedPrincipal, permission, target),
        allowsPluginPermission: permission => principalAllows(authorizedPrincipal, permission, undefined, http.tokenRegistry?.pluginPermissionLevels()),
        ...(isUserPrincipal(principal) ? { viewerUserId: principal.userId, viewerName: principal.displayName } : {}),
      });
      if (attentionReply) {
        return reply(attentionReply.status, attentionReply.body, noStore);
      }
      // `plugin.<pluginId>.<method>`: the dispatcher authorizes signed-in principals per method
      // (its own, its Page's, or the catalog fallback permission).
      const pluginReply = await dispatchPluginConsoleRpcRequest(message, {
        snapshots: options.snapshots,
        access,
        ...(isUserPrincipal(principal) ? {
          principal: Object.freeze({
            grants: principal.grants,
            roles: principal.roles,
            rule: decision.rule,
            ...(http.tokenRegistry ? { levelOf: http.tokenRegistry.pluginPermissionLevels() } : {}),
          }),
        } : {}),
        ...(options.hostConsoleRpc ? { hostRpc: options.hostConsoleRpc } : {}),
      });
      if (pluginReply) {
        if (pluginReply.status === 403 && !pluginReply.body.success && pluginReply.body.code === 'forbidden' && !decision.write) {
          audit('denied', undefined, CONSOLE_DENIAL_REASONS.INSUFFICIENT_PERMISSION);
        }
        return reply(pluginReply.status, pluginReply.body as Record<string, unknown>, noStore);
      }
      if (decision.delegated) {
        // Admitted only for the plugin dispatcher: nothing else may answer it.
        audit('denied', undefined, CONSOLE_DENIAL_REASONS.NO_PLUGIN_HANDLER);
        return jsonResponse(403, { success: false, code: 'forbidden', error: '没有操作权限', requestId: message.requestId });
      }
      const requestScope = new ConsoleRpcRequestScope(options, {
        authScope,
        ...(isUserPrincipal(principal)
          ? { authenticatedPrincipal: Object.freeze({ principalId: `user:${principal.userId}`, scope: authScope }) }
          : {}),
        access,
      });
      let payloads: Awaited<ReturnType<typeof dispatchRuntimeConsoleRpc>>;
      try {
        const collaborationReply = await dispatchAgentCollaborationRpc(message, requestScope.agent);
        if (collaborationReply) {
          return reply(collaborationReply.status, collaborationReply.body);
        }
        payloads = await dispatchRuntimeConsoleRpc(message, { ...requestScope.context, principal });
      } finally {
        requestScope.close();
      }
      const match = pickRpcReply(message, payloads);
      if (!match) {
        return reply(500, { success: false, error: 'No response' });
      }
      if (match.code === CONSOLE_UNKNOWN_RPC_CODE) {
        // Mapped, but nothing in this instance answers it (e.g. `gateway.*` without a gateway).
        unknownRpcLog.note(message.type);
        return reply(404, { success: false, code: CONSOLE_UNKNOWN_RPC_CODE, error: unknownConsoleRpcError(message.type), requestId: match.requestId });
      }
      if (match.code === DATABASE_BUSY_CODE) {
        return databaseBusy(match.requestId, match.data);
      }
      if (match.error) {
        return reply(400, {
          success: false,
          error: match.error,
          // The stable code (`workroom_catalog_unavailable`, `env-write-required`, …) is what the Console
          // reads; without it only the developer text arrived (#1250 workroom-catalog-raw-error).
          ...(typeof match.code === 'string' && match.code ? { code: match.code } : {}),
          ...(match.data !== undefined ? { data: match.data } : {}),
          requestId: match.requestId,
        });
      }
      return reply(200, {
        success: true,
        data: scopedEndpointList(principal, message.type, match.data),
        type: match.type,
        requestId: match.requestId,
      });
    } catch (error) {
      if (error instanceof HttpBodyError) {
        return jsonResponse(error.statusCode, { success: false, error: error.message });
      }
      if (isDatabaseBusyError(error)) return databaseBusy(message.requestId);
      if (decision?.allowed && decision.write) audit('error');
      return internalErrorResponse(500, 'console_rpc_failed', error);
    }
  }, {
    summary: 'Console RPC',
    tags: ['console'],
    description: 'Plugin Runtime Console request envelope: `{ type, data?, requestId? }`.',
  });

  // zhinjs/zhin#1250: the RPC types this instance answers; any signed-in principal (`authenticated`).
  http.route('GET', `${base}${CONSOLE_CAPABILITIES_PATH}`, () => jsonResponse(200, {
    success: true,
    data: instanceConsoleCapabilities(),
  }, { 'cache-control': 'no-store' }), {
    summary: 'Console capabilities',
    tags: ['console'],
    description: 'Built-in Console RPC types and feature flags this Host answers (`ConsoleCapabilities`).',
  });
}

/** `endpoint.list` for an adapter/endpoint-scoped user only shows the accounts it covers. */
function scopedEndpointList(principal: ConsolePrincipal, type: unknown, data: unknown): unknown {
  if (type !== 'endpoint.list' || !isUserPrincipal(principal) || principalAllows(principal, 'endpoint.view')) return data;
  const record = data && typeof data === 'object' ? data as { endpoints?: unknown } : undefined;
  if (!record || !Array.isArray(record.endpoints)) return data;
  return {
    ...record,
    endpoints: record.endpoints.filter((entry) => {
      // The account address the Console authorizes and links with: endpoint bindings are written
      // as `<adapter>/<name>` of these rows, and scope pages send `{ adapter, endpointKey: name }`.
      // Transition: bindings written before as `<endpoint.adapter>/<endpoint.id>` (canonical id)
      // still match the same row (and only that row) — see `endpointAccountTargets`.
      const item = entry as { adapter?: unknown; name?: unknown; id?: unknown; endpoint?: { id?: unknown; adapter?: unknown } };
      const text = (value: unknown) => typeof value === 'string' && value ? value : undefined;
      const adapterType = text(item.endpoint?.adapter);
      const id = text(item.endpoint?.id) ?? text(item.id);
      const adapter = text(item.adapter) ?? adapterType ?? '';
      const name = text(item.name) ?? id ?? '';
      return allowsEndpointAccount((permission, target) => principalAllows(principal, permission, target), 'endpoint.view', {
        adapter, name, ...(id ? { id } : {}), ...(adapterType ? { adapterType } : {}),
      });
    }),
  };
}

async function dispatchAgentCollaborationRpc(
  message: Record<string, unknown>,
  agent: AgentConsolePort | null,
): Promise<{ status: number; body: Record<string, unknown> } | null> {
  const type = typeof message.type === 'string' ? message.type : '';
  if (
    type !== 'agent.engagements.list'
    && type !== 'agent.engagements.get'
    && type !== 'agent.venues.list'
  ) {
    return null;
  }
  if (!agent) {
    return {
      status: 503,
      body: {
        success: false,
        error: 'Agent Runtime 尚未就绪',
        requestId: message.requestId,
      },
    };
  }
  const payload = message.data && typeof message.data === 'object' && !Array.isArray(message.data)
    ? message.data as Record<string, unknown>
    : message;

  if (type === 'agent.engagements.list') {
    const rawLimit = Number(payload.limit ?? 50);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(200, Math.floor(rawLimit)) : 50;
    const engagements = agent.engagements
      ? (await agent.engagements.list(limit)).map(engagementSummaryView)
      : [];
    return {
      status: 200,
      body: {
        success: true,
        data: { engagements },
        type,
        requestId: message.requestId,
      },
    };
  }

  if (type === 'agent.engagements.get') {
    const engagementId = typeof payload.engagementId === 'string'
      ? payload.engagementId.trim()
      : typeof payload.id === 'string'
        ? payload.id.trim()
        : '';
    if (!engagementId) {
      return {
        status: 400,
        body: {
          success: false,
          error: '请提供有效的 engagementId',
          requestId: message.requestId,
        },
      };
    }
    const detail = agent.engagements ? await agent.engagements.get(engagementId) : null;
    if (!detail) {
      return {
        status: 404,
        body: {
          success: false,
          error: 'Engagement 不存在',
          requestId: message.requestId,
        },
      };
    }
    return {
      status: 200,
      body: {
        success: true,
        data: { ...detail, summary: engagementSummaryView(detail.summary) },
        type,
        requestId: message.requestId,
      },
    };
  }

  // agent.venues.list
  const venues = agent.venues ? agent.venues.list() : [];
  return {
    status: 200,
    body: {
      success: true,
      data: { venues },
      type,
      requestId: message.requestId,
    },
  };
}
