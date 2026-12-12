/**
 * Bilibili Live Console RPC：运行状态 + endpoint 增删（保留标准 `createAdapterConsoleRpc` 全部能力），
 * 并提供 `workbench` 只读查询输出脱敏后的直播间、鉴权状态与熔断器诊断（不返回任何 Cookie 明文）。
 *
 * 页面绑定 `pages/index`，读取 / 写入分别要求 `bilibili-live:read` / `bilibili-live:write`。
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
import { BilibiliLiveEndpoint } from './endpoint.js';
import {
  BILIBILI_LIVE_DEFAULT_MAX_CHUNKS,
  BILIBILI_LIVE_DEFAULT_MAX_LENGTH,
  BILIBILI_LIVE_DEFAULT_SEND_INTERVAL_SEC,
  BILIBILI_LIVE_MIN_SEND_INTERVAL_SEC,
  type BilibiliLiveSendMode,
} from './protocol.js';
import { bilibiliLiveConsoleSpec } from './console-spec.js';

export interface BilibiliLiveWorkbenchDefaults {
  readonly sendMode: BilibiliLiveSendMode;
  readonly maxLength: number;
  readonly maxChunks: number;
  readonly minSendIntervalSec: number;
  readonly apiBaseUrl: string;
  readonly liveApiBaseUrl: string;
}

export interface BilibiliLiveEndpointWorkbenchView {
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
  readonly roomId: string | null;
  readonly resolvedRoomId: string | null;
  readonly selfUid: string | null;
  readonly selfNickname: string | null;
  readonly selfAvatar: string | null;
  readonly canWrite: boolean;
  readonly hasSessdata: boolean;
  readonly hasBiliJct: boolean;
  readonly hasBuvid3: boolean;
  readonly sendMode: BilibiliLiveSendMode;
  readonly maxLength: number;
  readonly maxChunks: number;
  readonly minSendIntervalSec: number;
  readonly commandPrefix: string;
  readonly apiBaseUrl: string;
  readonly liveApiBaseUrl: string;
  readonly circuitBreaker: {
    readonly code: number;
    readonly message: string;
  } | null;
}

export interface BilibiliLiveWorkbenchResponse {
  readonly defaults: BilibiliLiveWorkbenchDefaults;
  readonly endpoints: readonly BilibiliLiveEndpointWorkbenchView[];
  readonly generatedAt: number;
}

function readString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function intInRange(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

function trimTrailingSlashes(url: string): string {
  let end = url.length;
  while (end > 0 && url.charCodeAt(end - 1) === 47) end--;
  return url.slice(0, end);
}

function parseSendMode(raw: unknown, fallback: BilibiliLiveSendMode = 'direct'): BilibiliLiveSendMode {
  if (raw === 'off' || raw === 'direct') return raw;
  return fallback;
}

function readGlobalDefaults(rawConfig: unknown): BilibiliLiveWorkbenchDefaults {
  const cfg = rawConfig && typeof rawConfig === 'object' ? (rawConfig as Record<string, unknown>) : {};
  return {
    sendMode: parseSendMode(cfg.sendMode, 'direct'),
    maxLength: intInRange(cfg.maxLength, BILIBILI_LIVE_DEFAULT_MAX_LENGTH, 10, 100),
    maxChunks: intInRange(cfg.maxChunks, BILIBILI_LIVE_DEFAULT_MAX_CHUNKS, 1, 5),
    minSendIntervalSec: intInRange(
      cfg.minSendIntervalSec,
      BILIBILI_LIVE_DEFAULT_SEND_INTERVAL_SEC,
      BILIBILI_LIVE_MIN_SEND_INTERVAL_SEC,
      3600,
    ),
    apiBaseUrl: trimTrailingSlashes(readString(cfg.apiBaseUrl) ?? 'https://api.bilibili.com'),
    liveApiBaseUrl: trimTrailingSlashes(readString(cfg.liveApiBaseUrl) ?? 'https://api.live.bilibili.com'),
  };
}

function safeOwnedAdapter(call: PluginConsoleRpcCall): AdapterInstance | undefined {
  if (!call.runtime) return undefined;
  try {
    return ownedConsoleAdapter(bilibiliLiveConsoleSpec, call);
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
): BilibiliLiveEndpointWorkbenchView['startFailure'] {
  if (!failure) return null;
  return {
    code: failure.code,
    at: failure.at,
    ...(failure.category ? { category: failure.category } : {}),
    ...(failure.message ? { message: redactSecretText(failure.message) } : {}),
  };
}

export function createBilibiliLiveConsoleRpc(
  _resources: AdapterConsoleResources,
  getConfig: () => unknown,
): PluginConsoleRpc {
  const baseRpc = createAdapterConsoleRpc({
    ...bilibiliLiveConsoleSpec,
    getConfig,
  });
  const page = 'index';
  const readPermissions = bilibiliLiveConsoleSpec.readPermission ? [bilibiliLiveConsoleSpec.readPermission] : undefined;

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
        const runtimeEntries = (adapter?.runtimeEntries() ?? []) as readonly EndpointChildView<BilibiliLiveEndpoint>[];
        const configViews = new Map<string, Readonly<Record<string, string>>>();
        if (adapter) {
          for (const view of adapter.configurationView(bilibiliLiveConsoleSpec.fields) ?? []) {
            configViews.set(view.id, view.values);
          }
        }

        const endpoints: BilibiliLiveEndpointWorkbenchView[] = runtimeEntries.map((entry) => {
          const id = entry.desired.endpointId;
          const live = entry.endpoint instanceof BilibiliLiveEndpoint ? entry.endpoint : undefined;
          const cfgValues = configViews.get(id) ?? {};
          const rawRoomId = live ? live.config.roomId : readString(cfgValues.roomId);
          const roomId = rawRoomId && rawRoomId !== '••••••' ? rawRoomId : null;
          const hasSessdata = live ? Boolean(live.config.sessdata) : Boolean(readString(cfgValues.sessdata));
          const hasBiliJct = live ? Boolean(live.config.biliJct) : Boolean(readString(cfgValues.biliJct));
          const hasBuvid3 = live ? Boolean(live.config.buvid3) : Boolean(readString(cfgValues.buvid3));
          const profile = live?.currentSelfProfile;
          const breaker = live?.circuitBreaker;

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
            roomId,
            resolvedRoomId: live?.roomId ?? null,
            selfUid: live?.selfUid ?? null,
            selfNickname: readString(profile?.nickname) ?? null,
            selfAvatar: readString(profile?.avatar) ?? null,
            canWrite: live ? live.canWrite : (hasSessdata && hasBiliJct),
            hasSessdata,
            hasBiliJct,
            hasBuvid3,
            sendMode: live ? live.config.sendMode : parseSendMode(cfgValues.sendMode, defaults.sendMode),
            maxLength: live ? live.config.maxLength : intInRange(cfgValues.maxLength, defaults.maxLength, 10, 100),
            maxChunks: live ? live.config.maxChunks : intInRange(cfgValues.maxChunks, defaults.maxChunks, 1, 5),
            minSendIntervalSec: live
              ? Math.max(BILIBILI_LIVE_MIN_SEND_INTERVAL_SEC, Math.round(live.config.minSendIntervalMs / 1000))
              : intInRange(cfgValues.minSendIntervalSec, defaults.minSendIntervalSec, BILIBILI_LIVE_MIN_SEND_INTERVAL_SEC, 3600),
            commandPrefix: typeof cfgValues.commandPrefix === 'string' ? cfgValues.commandPrefix : '',
            apiBaseUrl: live ? live.config.apiBaseUrl : trimTrailingSlashes(readString(cfgValues.apiBaseUrl) ?? defaults.apiBaseUrl),
            liveApiBaseUrl: live ? live.config.liveApiBaseUrl : trimTrailingSlashes(readString(cfgValues.liveApiBaseUrl) ?? defaults.liveApiBaseUrl),
            circuitBreaker: breaker
              ? { code: breaker.code, message: redactSecretText(breaker.message) }
              : null,
          };
        });

        const payload: BilibiliLiveWorkbenchResponse = {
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
