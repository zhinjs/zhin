/**
 * 微信公众号 Console RPC：运行状态 + endpoint 增删（保留标准 `createAdapterConsoleRpc` 全部能力），
 * 并提供 `workbench` 只读查询输出脱敏后的公众号运行时诊断（不返回任何 Secret/Token 明文）。
 */
import {
  createAdapterConsoleRpc,
  ownedConsoleAdapter,
  type AdapterConsoleResources,
  type AdapterInstance,
  type EndpointChildView,
} from 'zhin.js/adapter';
import {
  definePluginConsoleRpc,
  type PluginConsoleRpc,
  type PluginConsoleRpcCall,
  type PluginConsoleRpcDefinition,
  type PluginConsoleRpcJson,
  type PluginConsoleRpcMethod,
  type NormalizedPluginConsoleRpcMethod,
} from 'zhin.js';
import { redactSecretText } from '@zhin.js/logger';
import { WeChatMpEndpoint } from './endpoint.js';
import { wechatMpConsoleSpec } from './console-spec.js';

export interface WechatMpWorkbenchDefaults {
  readonly path: string;
  readonly encrypt: boolean;
  readonly encryptMode: 'plain' | 'compatible' | 'secure';
  readonly replyMode: 'passive' | 'customer_service';
  readonly passiveReplyTimeoutMs: number;
}

export interface WechatMpEndpointWorkbenchView {
  readonly id: string;
  readonly instanceId: string;
  readonly desiredEnabled: boolean;
  readonly started: boolean;
  readonly open: boolean;
  readonly stopped: boolean;
  readonly startPhase: string | null;
  readonly startAttempt: number;
  readonly startFailure: {
    readonly code: string;
    readonly at: number;
    readonly category?: string;
    readonly message?: string;
  } | null;
  readonly appId: string | null;
  readonly path: string;
  readonly encrypt: boolean;
  readonly encryptMode: 'plain' | 'compatible' | 'secure';
  readonly replyMode: 'passive' | 'customer_service';
  readonly passiveReplyTimeoutMs: number;
  readonly commandPrefix: string;
  readonly encodingAESKeyConfigured: boolean;
  readonly tokenActive: boolean;
  readonly tokenExpired: boolean;
}

export interface WechatMpWorkbenchResponse {
  readonly defaults: WechatMpWorkbenchDefaults;
  readonly endpoints: readonly WechatMpEndpointWorkbenchView[];
  readonly generatedAt: number;
}

function readString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function normalizeWebhookPath(raw?: string): string {
  const value = (raw ?? '').trim();
  if (!value) return '/wechat/webhook';
  return value.startsWith('/') ? value : `/${value}`;
}

function parseEncryptMode(rawMode: unknown, rawEncrypt: unknown): 'plain' | 'compatible' | 'secure' {
  if (rawMode === 'plain' || rawMode === 'compatible' || rawMode === 'secure') return rawMode;
  if (rawEncrypt === true || rawEncrypt === 'true') return 'compatible';
  return 'plain';
}

function parseReplyMode(raw: unknown): 'passive' | 'customer_service' {
  return raw === 'customer_service' ? 'customer_service' : 'passive';
}

function parseTimeoutMs(raw: unknown, fallback = 4500): number {
  const num = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : fallback;
}

function readGlobalDefaults(rawConfig: unknown): WechatMpWorkbenchDefaults {
  const cfg = rawConfig && typeof rawConfig === 'object' ? (rawConfig as Record<string, unknown>) : {};
  const encryptMode = parseEncryptMode(cfg.encryptMode, cfg.encrypt);
  return {
    path: normalizeWebhookPath(readString(cfg.path)),
    encrypt: encryptMode !== 'plain',
    encryptMode,
    replyMode: parseReplyMode(cfg.replyMode),
    passiveReplyTimeoutMs: parseTimeoutMs(cfg.passiveReplyTimeoutMs, 4500),
  };
}

function safeOwnedAdapter(call: PluginConsoleRpcCall): AdapterInstance | undefined {
  if (!call.runtime) return undefined;
  try {
    return ownedConsoleAdapter(wechatMpConsoleSpec, call);
  } catch {
    return undefined;
  }
}

function toMethodDef(method: NormalizedPluginConsoleRpcMethod): PluginConsoleRpcMethod {
  return {
    ...(method.page !== undefined ? { page: method.page } : {}),
    ...(method.requiredPermissions.length > 0 ? { requiredPermissions: method.requiredPermissions } : {}),
    ...(method.requiredRoles.length > 0 ? { requiredRoles: method.requiredRoles } : {}),
    ...(method.anyOfPermissions.length > 0 ? { anyOfPermissions: method.anyOfPermissions } : {}),
    handler: method.handler,
  };
}

function normalizeStartFailure(
  failure: EndpointChildView['startFailure'],
): WechatMpEndpointWorkbenchView['startFailure'] {
  if (!failure) return null;
  return {
    code: failure.code,
    at: failure.at,
    ...(failure.category ? { category: failure.category } : {}),
    ...(failure.message ? { message: redactSecretText(failure.message) } : {}),
  };
}

export function createWechatMpConsoleRpc(
  _resources: AdapterConsoleResources,
  getConfig: () => unknown,
): PluginConsoleRpc {
  const baseRpc = createAdapterConsoleRpc({
    ...wechatMpConsoleSpec,
    getConfig,
  });
  const page = 'index';
  const readPermissions = wechatMpConsoleSpec.readPermission ? [wechatMpConsoleSpec.readPermission] : undefined;

  const baseStatus = baseRpc.methods.get('status');
  const baseDrift = baseRpc.methods.get('endpoint-drift');
  if (!baseStatus || !baseDrift) {
    throw new Error('createAdapterConsoleRpc did not provide status/endpoint-drift');
  }

  const actions: Record<string, PluginConsoleRpcMethod> = {};
  for (const [name, method] of baseRpc.methods.entries()) {
    if (!method.readOnly) {
      actions[name] = toMethodDef(method);
    }
  }

  const queries: PluginConsoleRpcDefinition['queries'] = {
    'endpoint-drift': toMethodDef(baseDrift),
    workbench: {
      page,
      ...(readPermissions ? { requiredPermissions: readPermissions } : {}),
      handler: async (_input, call): Promise<PluginConsoleRpcJson> => {
        const defaults = readGlobalDefaults(getConfig());
        const adapter = safeOwnedAdapter(call);
        const runtimeEntries = (adapter?.runtimeEntries() ?? []) as readonly EndpointChildView<WeChatMpEndpoint>[];
        const configViews = new Map<string, Readonly<Record<string, string>>>();
        if (adapter) {
          for (const view of adapter.configurationView(wechatMpConsoleSpec.fields) ?? []) {
            configViews.set(view.id, view.values);
          }
        }

        const endpoints: WechatMpEndpointWorkbenchView[] = runtimeEntries.map((entry) => {
          const id = entry.desired.endpointId;
          const live = entry.endpoint instanceof WeChatMpEndpoint ? entry.endpoint : undefined;
          const cfgValues = configViews.get(id) ?? {};
          const encryptMode = live
            ? live.config.encryptMode
            : parseEncryptMode(cfgValues.encryptMode, cfgValues.encrypt ?? defaults.encrypt);
          const encrypt = live ? live.config.encrypt : encryptMode !== 'plain';
          const replyMode = live ? live.config.replyMode : parseReplyMode(cfgValues.replyMode ?? defaults.replyMode);
          const passiveReplyTimeoutMs = live
            ? live.config.passiveReplyTimeoutMs
            : parseTimeoutMs(cfgValues.passiveReplyTimeoutMs, defaults.passiveReplyTimeoutMs);
          const path = live ? live.config.path : normalizeWebhookPath(cfgValues.path ?? defaults.path);
          const rawAppId = live ? live.config.appId : readString(cfgValues.appId);
          const appId = rawAppId && rawAppId !== '••••••' ? rawAppId : null;
          const encodingAESKeyConfigured = live
            ? Boolean(live.config.encodingAESKey)
            : Boolean(readString(cfgValues.encodingAESKey));

          return {
            id,
            instanceId: entry.desired.instanceId,
            desiredEnabled: entry.desired.desiredEnabled,
            started: entry.started,
            open: entry.open,
            stopped: entry.stopped,
            startPhase: entry.startPhase ?? null,
            startAttempt: entry.startAttempt,
            startFailure: normalizeStartFailure(entry.startFailure),
            appId,
            path,
            encrypt,
            encryptMode,
            replyMode,
            passiveReplyTimeoutMs,
            commandPrefix: typeof cfgValues.commandPrefix === 'string' ? cfgValues.commandPrefix : '',
            encodingAESKeyConfigured,
            tokenActive: live ? Boolean(live.accessToken) && !live.tokenExpired : false,
            tokenExpired: live ? live.tokenExpired : true,
          };
        });

        const payload: WechatMpWorkbenchResponse = {
          defaults,
          endpoints,
          generatedAt: Date.now(),
        };
        return payload as unknown as PluginConsoleRpcJson;
      },
    },
  };

  return definePluginConsoleRpc({
    ...(baseRpc.permissions && baseRpc.permissions.length > 0 ? { permissions: baseRpc.permissions } : {}),
    status: toMethodDef(baseStatus),
    queries,
    actions,
  });
}
