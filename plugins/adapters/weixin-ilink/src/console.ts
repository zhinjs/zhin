import {
  createAdapterConsoleRpc,
  ownedConsoleAdapter,
  prepareConsoleAdapterMutation,
  type AdapterConsoleResources,
  type AdapterConsoleSpec,
} from 'zhin.js/adapter';
import { PluginConsoleRpcError, type PluginConsoleRpc } from 'zhin.js';
import { weixinIlinkConsoleSpec } from './console-spec.js';
import {
  clearIlinkQrRun,
  commitPendingIlinkQr,
  createWeixinIlinkConsoleQrState,
  refreshIlinkConsoleQr,
  startIlinkConsoleQr,
  type IlinkQrTransportDeps,
} from './console-qr.js';
import type { WeixinIlinkEndpoint } from './endpoint.js';

type RpcJsonScalar = string | number | boolean | null;
type RpcJsonValue = RpcJsonScalar | readonly RpcJsonValue[] | { readonly [key: string]: RpcJsonValue };

export function createWeixinIlinkConsoleRpc(
  _resources: AdapterConsoleResources,
  getConfig: () => unknown,
  qrDeps?: IlinkQrTransportDeps,
): PluginConsoleRpc {
  const qrState = createWeixinIlinkConsoleQrState();

  const spec: AdapterConsoleSpec = {
    ...weixinIlinkConsoleSpec,
    getConfig,
    extraStatus: () => ({
      qrState: qrState.phase,
      qrRefreshCount: qrState.refreshCount,
      qrNeedsSave: qrState.phase === 'needs_save',
      ...(qrState.url ? { qrUrl: qrState.url } : {}),
      ...(qrState.startedAt !== undefined ? { qrStartedAt: qrState.startedAt } : {}),
      ...(qrState.expiresAt !== undefined ? { qrExpiresAt: qrState.expiresAt } : {}),
      ...(qrState.targetInstanceId ? { qrTargetInstanceId: qrState.targetInstanceId } : {}),
      ...(qrState.requestedEndpointId ? { qrEndpointId: qrState.requestedEndpointId } : {}),
      ...(qrState.savedEndpointId ? { qrSavedEndpointId: qrState.savedEndpointId } : {}),
      ...(qrState.error ? { qrError: qrState.error } : {}),
    }),
    availableActions: () => {
      if (qrState.phase === 'needs_save') return ['ilink-qr-commit', 'ilink-qr-cancel'];
      if (qrState.phase === 'waiting' || qrState.phase === 'scanned') return ['ilink-qr-refresh', 'ilink-qr-cancel'];
      return ['ilink-qr-start'];
    },
    actions: {
      'ilink-health': {
        label: '读取轮询健康与账号详情',
        labelI18n: { en: 'Inspect iLink health and profiles' },
        description: '读取各微信 iLink 账号的长轮询状态与非秘钥配置详情。',
        descriptionI18n: { en: 'Read non-secret Weixin iLink configuration and long-polling health telemetry.' },
        handler: async (_input, call) => {
          const adapter = ownedConsoleAdapter(spec, call);
          const views = new Map(
            adapter.configurationView(spec.fields ?? []).map(entry => [entry.instanceId, entry.values]),
          );
          const entries = new Map(
            adapter.runtimeEntries().map(entry => [entry.desired.instanceId, entry]),
          );
          const endpoints: Record<string, { [key: string]: RpcJsonValue }> = {};
          for (const row of adapter.list()) {
            const values = views.get(row.instanceId) ?? {};
            const entry = entries.get(row.instanceId);
            const endpoint = entry?.endpoint as WeixinIlinkEndpoint | undefined;
            const health = endpoint?.getHealth();
            const commandPrefix = adapter.configuredCommandPrefix(row.instanceId);
            const timeoutMs = values.longPollTimeoutMs ? Number(values.longPollTimeoutMs) : undefined;
            endpoints[row.instanceId] = {
              id: row.endpointId,
              instanceId: row.instanceId,
              ...(values.botAgent ? { botAgent: values.botAgent } : {}),
              ...(values.baseUrl ? { baseUrl: values.baseUrl } : {}),
              ...(values.cdnBaseUrl ? { cdnBaseUrl: values.cdnBaseUrl } : {}),
              ...(timeoutMs !== undefined && Number.isFinite(timeoutMs) ? { longPollTimeoutMs: timeoutMs } : {}),
              ...(values.logLevel ? { logLevel: values.logLevel } : {}),
              ...(commandPrefix !== undefined ? { commandPrefix } : {}),
              ...(health ? {
                pollingState: health.pollingState,
                consecutivePollFailures: health.consecutivePollFailures,
                ...(health.lastPollAt !== undefined ? { lastPollAt: health.lastPollAt } : {}),
                ...(health.lastSuccessPollAt !== undefined ? { lastSuccessPollAt: health.lastSuccessPollAt } : {}),
                ...(health.sessionPausedUntil !== undefined ? { sessionPausedUntil: health.sessionPausedUntil } : {}),
                ...(health.lastPollError ? { lastPollError: health.lastPollError } : {}),
                ...(health.ilinkUserId ? { ilinkUserId: health.ilinkUserId } : {}),
              } : {}),
            };
          }
          return { endpoints };
        },
      },
      'ilink-qr-start': {
        label: '微信 iLink 扫码登录',
        labelI18n: { en: 'Start iLink QR login' },
        description: '向微信 iLink 获取登录二维码；扫码确认后自动保存 botToken（过期自动刷新）。',
        descriptionI18n: { en: 'Fetch a Weixin iLink QR code and save credentials upon scan confirmation.' },
        handler: async (input, call) => {
          if (!call.runtime) throw new PluginConsoleRpcError('unsupported', '账号运行目录不可用');
          const adapter = ownedConsoleAdapter(spec, call);
          if (!adapter.canManage) throw new PluginConsoleRpcError('unsupported', '此环境未提供持久化账号管理');
          if (input.expectedGeneration !== call.runtime.generation || input.expectedRevision !== adapter.revision) {
            throw new PluginConsoleRpcError('conflict', '账号清单已变化，请刷新核实');
          }

          const targetInstanceId = typeof input.instanceId === 'string' && input.instanceId.trim()
            ? input.instanceId.trim()
            : undefined;
          const requestedId = typeof input.id === 'string' && input.id.trim()
            ? input.id.trim()
            : undefined;
          let targetEndpointId = requestedId;
          let wasEnabled = false;
          const baseConfig: Record<string, unknown> = {};
          let hasCommandPrefix = Object.hasOwn(input, 'commandPrefix') && input.commandPrefix !== null && input.commandPrefix !== undefined;
          let commandPrefix = typeof input.commandPrefix === 'string' ? input.commandPrefix.trim() : undefined;

          if (targetInstanceId) {
            const target = adapter.list().find(r => r.instanceId === targetInstanceId && !r.removed);
            if (!target) {
              throw new PluginConsoleRpcError('not_found', '找不到要重新扫码的账号');
            }
            targetEndpointId = target.endpointId;
            wasEnabled = target.desiredEnabled;
            const views = adapter.configurationView(spec.fields ?? []);
            const targetView = views.find(v => v.instanceId === targetInstanceId)?.values ?? {};
            if (targetView.botAgent) baseConfig.botAgent = targetView.botAgent;
            if (targetView.baseUrl) baseConfig.baseUrl = targetView.baseUrl;
            if (targetView.cdnBaseUrl) baseConfig.cdnBaseUrl = targetView.cdnBaseUrl;
            if (targetView.logLevel) baseConfig.logLevel = targetView.logLevel;
            if (targetView.longPollTimeoutMs) {
              const num = Number(targetView.longPollTimeoutMs);
              if (Number.isFinite(num) && num > 0) baseConfig.longPollTimeoutMs = num;
            }
            const existingPrefix = adapter.configuredCommandPrefix(targetInstanceId);
            if (!hasCommandPrefix && existingPrefix !== undefined) {
              hasCommandPrefix = true;
              commandPrefix = existingPrefix;
            }
          }

          const baseUrl = typeof input.baseUrl === 'string' && input.baseUrl.trim()
            ? input.baseUrl.trim()
            : (typeof baseConfig.baseUrl === 'string' ? baseConfig.baseUrl : undefined);
          const botAgent = typeof input.botAgent === 'string' && input.botAgent.trim()
            ? input.botAgent.trim()
            : (typeof baseConfig.botAgent === 'string' ? baseConfig.botAgent : undefined);
          const logLevel = typeof input.logLevel === 'string' && input.logLevel.trim()
            ? input.logLevel.trim()
            : (typeof baseConfig.logLevel === 'string' ? baseConfig.logLevel : undefined);

          if (botAgent) baseConfig.botAgent = botAgent;
          if (typeof input.cdnBaseUrl === 'string' && input.cdnBaseUrl.trim()) {
            baseConfig.cdnBaseUrl = input.cdnBaseUrl.trim();
          }

          const started = await startIlinkConsoleQr(qrState, {
            adapter,
            generation: call.runtime.generation,
            revision: adapter.revision,
            ...(targetEndpointId ? { requestedId: targetEndpointId } : {}),
            ...(targetInstanceId ? { targetInstanceId } : {}),
            ...(baseUrl ? { baseUrl } : {}),
            ...(botAgent ? { botAgent } : {}),
            ...(logLevel ? { logLevel } : {}),
            hasCommandPrefix,
            commandPrefix,
            baseConfig,
            wasEnabled,
          }, qrDeps);

          return {
            message: '请使用手机微信扫描二维码并确认登录',
            url: started.url,
            expiresAt: started.expiresAt,
            ...(started.endpointId ? { details: { endpoint: started.endpointId } } : {}),
          };
        },
      },
      'ilink-qr-refresh': {
        label: '刷新登录二维码',
        labelI18n: { en: 'Refresh iLink QR code' },
        description: '立即向微信 iLink 请求新的登录二维码。',
        descriptionI18n: { en: 'Request a fresh Weixin iLink QR code for the active login flow.' },
        handler: async () => {
          const refreshed = await refreshIlinkConsoleQr(qrState);
          return {
            message: '已刷新微信登录二维码',
            url: refreshed.url,
            expiresAt: refreshed.expiresAt,
          };
        },
      },
      'ilink-qr-commit': {
        accountMutation: true,
        label: '确认保存扫码凭据',
        labelI18n: { en: 'Confirm scanned iLink credentials' },
        description: '账号清单在扫码期间变化后，以最新 CAS 版本确认写入已扫码的凭据。',
        descriptionI18n: { en: 'Commit already-confirmed QR credentials against the latest account revision.' },
        handler: async (input, call) => {
          const admission = prepareConsoleAdapterMutation(spec, call, input);
          const result = await commitPendingIlinkQr(
            qrState,
            admission.adapter,
            admission.revision,
            admission.options,
          );
          return {
            message: `已保存微信 iLink 账号「${result.endpointId}」`,
            saved: true,
            restartRequired: false,
            execution: { ...result.mutation.execution },
            details: { endpoint: result.endpointId },
          };
        },
      },
      'ilink-qr-cancel': {
        label: '取消扫码登录',
        labelI18n: { en: 'Cancel iLink QR login' },
        description: '中止当前正在进行的微信 iLink 二维码登录流程。',
        descriptionI18n: { en: 'Cancel the active Weixin iLink QR login flow.' },
        handler: async () => {
          const active = qrState.phase === 'waiting' || qrState.phase === 'scanned' || qrState.phase === 'needs_save';
          clearIlinkQrRun(qrState, 'cancelled');
          return { message: active ? '已取消微信扫码登录' : '当前没有进行中的扫码登录流程' };
        },
      },
    },
  };

  return createAdapterConsoleRpc(spec);
}
