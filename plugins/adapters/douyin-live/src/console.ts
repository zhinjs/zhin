/**
 * Douyin Live Console RPC：运行状态 + endpoint 增删（保留标准 `createAdapterConsoleRpc` 全部能力），
 * 并提供 `workbench` 只读查询输出脱敏后的直播间、内部 room_id、ttwid 与外部签名状态（不返回任何 Cookie 明文）。
 *
 * 页面绑定 `pages/index`，读取 / 写入分别要求 `douyin-live:read` / `douyin-live:write`。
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
import { DouyinLiveEndpoint } from './endpoint.js';
import {
  DOUYIN_LIVE_DEFAULT_MAX_CHUNKS,
  DOUYIN_LIVE_DEFAULT_MAX_LENGTH,
  DOUYIN_LIVE_DEFAULT_SEND_INTERVAL_SEC,
  DOUYIN_LIVE_MIN_SEND_INTERVAL_SEC,
  type DouyinLiveSendMode,
} from './protocol.js';
import { douyinLiveConsoleSpec } from './console-spec.js';

export interface DouyinLiveWorkbenchDefaults {
  readonly sendMode: DouyinLiveSendMode;
  readonly maxLength: number;
  readonly maxChunks: number;
  readonly minSendIntervalSec: number;
  readonly signerUrl: string | null;
}

export interface DouyinLiveEndpointWorkbenchView {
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
  readonly internalRoomId: string | null;
  readonly hasCookie: boolean;
  readonly hasTtwid: boolean;
  readonly canSign: boolean;
  readonly signerUrl: string | null;
  readonly signerHost: string | null;
  readonly sendMode: DouyinLiveSendMode;
  readonly maxLength: number;
  readonly maxChunks: number;
  readonly minSendIntervalSec: number;
  readonly commandPrefix: string;
}

export interface DouyinLiveWorkbenchResponse {
  readonly defaults: DouyinLiveWorkbenchDefaults;
  readonly endpoints: readonly DouyinLiveEndpointWorkbenchView[];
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

function parseSendMode(raw: unknown, fallback: DouyinLiveSendMode = 'off'): DouyinLiveSendMode {
  if (raw === 'direct' || raw === 'off') return raw;
  return fallback;
}

function extractSignerHost(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  try {
    return new URL(rawUrl).host;
  } catch {
    return null;
  }
}

function redactUrlCredentials(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.username || parsed.password) {
      parsed.username = '***';
      parsed.password = '';
    }
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return null;
  }
}

function readGlobalDefaults(rawConfig: unknown): DouyinLiveWorkbenchDefaults {
  const cfg = rawConfig && typeof rawConfig === 'object' ? (rawConfig as Record<string, unknown>) : {};
  const signerRaw = readString(cfg.signerUrl);
  return {
    sendMode: parseSendMode(cfg.sendMode, 'off'),
    maxLength: intInRange(cfg.maxLength, DOUYIN_LIVE_DEFAULT_MAX_LENGTH, 10, 100),
    maxChunks: intInRange(cfg.maxChunks, DOUYIN_LIVE_DEFAULT_MAX_CHUNKS, 1, 5),
    minSendIntervalSec: intInRange(
      cfg.minSendIntervalSec,
      DOUYIN_LIVE_DEFAULT_SEND_INTERVAL_SEC,
      DOUYIN_LIVE_MIN_SEND_INTERVAL_SEC,
      3600,
    ),
    signerUrl: redactUrlCredentials(signerRaw),
  };
}

function safeOwnedAdapter(call: PluginConsoleRpcCall): AdapterInstance | undefined {
  if (!call.runtime) return undefined;
  try {
    return ownedConsoleAdapter(douyinLiveConsoleSpec, call);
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
): DouyinLiveEndpointWorkbenchView['startFailure'] {
  if (!failure) return null;
  return {
    code: failure.code,
    at: failure.at,
    ...(failure.category ? { category: failure.category } : {}),
    ...(failure.message ? { message: redactSecretText(failure.message) } : {}),
  };
}

export function createDouyinLiveConsoleRpc(
  _resources: AdapterConsoleResources,
  getConfig: () => unknown,
): PluginConsoleRpc {
  const baseRpc = createAdapterConsoleRpc({
    ...douyinLiveConsoleSpec,
    getConfig,
  });
  const page = 'index';
  const readPermissions = douyinLiveConsoleSpec.readPermission ? [douyinLiveConsoleSpec.readPermission] : undefined;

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
        const runtimeEntries = (adapter?.runtimeEntries() ?? []) as readonly EndpointChildView<DouyinLiveEndpoint>[];
        const configViews = new Map<string, Readonly<Record<string, string>>>();
        if (adapter) {
          for (const view of adapter.configurationView(douyinLiveConsoleSpec.fields) ?? []) {
            configViews.set(view.id, view.values);
          }
        }

        const endpoints: DouyinLiveEndpointWorkbenchView[] = runtimeEntries.map((entry) => {
          const id = entry.desired.endpointId;
          const live = entry.endpoint instanceof DouyinLiveEndpoint ? entry.endpoint : undefined;
          const cfgValues = configViews.get(id) ?? {};
          const rawRoomId = live ? live.config.roomId : readString(cfgValues.roomId);
          const roomId = rawRoomId && rawRoomId !== '••••••' ? rawRoomId : null;
          const signerRaw = live ? live.config.signerUrl : (readString(cfgValues.signerUrl) ?? defaults.signerUrl ?? undefined);
          const signerUrl = redactUrlCredentials(signerRaw);
          const hasCookie = live ? Boolean(live.config.cookie) : Boolean(readString(cfgValues.cookie));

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
            internalRoomId: live?.internalRoomId ?? null,
            hasCookie,
            hasTtwid: live ? live.hasTtwid : false,
            canSign: live ? live.canSign : Boolean(signerRaw),
            signerUrl,
            signerHost: extractSignerHost(signerRaw),
            sendMode: live ? live.config.sendMode : parseSendMode(cfgValues.sendMode, defaults.sendMode),
            maxLength: live ? live.config.maxLength : intInRange(cfgValues.maxLength, defaults.maxLength, 10, 100),
            maxChunks: live ? live.config.maxChunks : intInRange(cfgValues.maxChunks, defaults.maxChunks, 1, 5),
            minSendIntervalSec: live
              ? Math.max(DOUYIN_LIVE_MIN_SEND_INTERVAL_SEC, Math.round(live.config.minSendIntervalMs / 1000))
              : intInRange(cfgValues.minSendIntervalSec, defaults.minSendIntervalSec, DOUYIN_LIVE_MIN_SEND_INTERVAL_SEC, 3600),
            commandPrefix: typeof cfgValues.commandPrefix === 'string' ? cfgValues.commandPrefix : '',
          };
        });

        const payload: DouyinLiveWorkbenchResponse = {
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
