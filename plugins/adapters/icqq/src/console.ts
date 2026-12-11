/**
 * ICQQ Console RPC：标准账号 CRUD + ICQQ 专属运维诊断与恢复动作。
 *
 * 页面绑定 `pages/index`，读取 / 写入分别要求 `icqq:read` / `icqq:write`。
 */
import {
  createAdapterConsoleRpc,
  ownedConsoleAdapter,
  type AdapterInstance,
  type EndpointMetadata,
} from 'zhin.js/adapter';
import {
  definePluginConsoleRpc,
  PluginConsoleRpcError,
  type PluginConsoleRpc,
  type PluginConsoleRpcCall,
  type PluginConsoleRpcDefinition,
  type PluginConsoleRpcInput,
  type PluginConsoleRpcJson,
  type PluginConsoleRpcMethod,
} from 'zhin.js';
import { icqqConsoleSpec } from './console-spec.js';
import {
  buildIcqqAssetsOverview,
  buildIcqqOpsOverview,
  buildProtocolSummaryFromValues,
  extractConfiguredIcqqEntries,
} from './assets-overview.js';
import type { IcqqEndpoint } from './endpoint.js';
import type { IcqqSessionCacheClearResult, QsignCheckResponse, QsignProbeItem } from './ops-types.js';
import { resolveIcqqConfig, type IcqqEndpointConfig } from './protocol.js';
import {
  probeQsignEndpoint,
  type QsignDnsLookup,
  type QsignFetch,
} from './qsign-diagnostics.js';
import { clearIcqqSessionCacheFiles } from './session-cache.js';

export interface IcqqConsoleRpcDeps {
  readonly probeFetch?: QsignFetch;
  readonly dnsLookup?: QsignDnsLookup;
  readonly qsignTimeoutMs?: number;
}

function asIcqqEndpoint(endpoint: unknown): IcqqEndpoint | undefined {
  if (!endpoint || typeof endpoint !== 'object') return undefined;
  const candidate = endpoint as Partial<IcqqEndpoint>;
  if (
    typeof candidate.getOpsSnapshot === 'function'
    && typeof candidate.getAssetsSnapshot === 'function'
    && typeof candidate.resetBackoffAndRelogin === 'function'
  ) {
    return candidate as IcqqEndpoint;
  }
  return undefined;
}

function optionalString(input: PluginConsoleRpcInput, key: string): string | undefined {
  const value = input[key];
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function optionalPositiveMs(input: PluginConsoleRpcInput, key: string): number | undefined {
  const value = input[key];
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return undefined;
  return Math.round(value);
}

function resolveOwnedTarget(adapter: AdapterInstance, input: PluginConsoleRpcInput): EndpointMetadata {
  const instanceId = optionalString(input, 'instanceId');
  const endpointId = optionalString(input, 'endpointId') ?? optionalString(input, 'id');
  if (!instanceId && !endpointId) {
    throw new PluginConsoleRpcError('invalid_input', '请指定目标账号的 instanceId 或 endpointId');
  }
  const entries = adapter.list();
  const matched = entries.find((entry) =>
    (instanceId ? entry.instanceId === instanceId : false)
    || (endpointId ? entry.endpointId === endpointId : false),
  );
  if (!matched) {
    throw new PluginConsoleRpcError('not_found', `未找到 ICQQ 账号：${endpointId ?? instanceId}`);
  }
  return matched;
}

function checkCasAdmission(adapter: AdapterInstance, call: PluginConsoleRpcCall, input: PluginConsoleRpcInput): void {
  const runtime = call.runtime;
  if (!runtime) {
    throw new PluginConsoleRpcError('unsupported', '账号运行目录不可用');
  }
  if (!Number.isSafeInteger(input.expectedGeneration) || input.expectedGeneration !== runtime.generation) {
    throw new PluginConsoleRpcError('conflict', '运行代次已变化，请刷新页面后重试');
  }
  const revision = input.expectedRevision;
  if (
    !Object.hasOwn(input, 'expectedRevision')
    || !(revision === null || (typeof revision === 'number' && Number.isSafeInteger(revision) && revision >= 0))
  ) {
    throw new PluginConsoleRpcError('invalid_input', '需要 expectedRevision（null 或整数）');
  }
  if (revision !== adapter.revision) {
    throw new PluginConsoleRpcError('conflict', '账号配置已变化，请刷新列表后重试');
  }
  call.signal.throwIfAborted();
}

function buildConfiguredFieldLookup(
  adapter: AdapterInstance | undefined,
): ReadonlyMap<string, Readonly<Record<string, string>>> {
  const map = new Map<string, Readonly<Record<string, string>>>();
  if (!adapter) return map;
  for (const entry of adapter.configurationView(icqqConsoleSpec.fields)) {
    map.set(entry.instanceId, entry.values);
    map.set(entry.id, entry.values);
  }
  return map;
}

function resolveAccountSignUrl(input: {
  readonly endpointId: string;
  readonly instanceId?: string;
  readonly endpoint?: IcqqEndpoint;
  readonly configuredFields: ReadonlyMap<string, Readonly<Record<string, string>>>;
  readonly staticById: ReadonlyMap<string, Partial<IcqqEndpointConfig>>;
}): { readonly url?: string; readonly unavailableReason?: string } {
  const liveUrl = input.endpoint?.getSignApiAddr();
  if (liveUrl) {
    if (liveUrl.includes('${')) {
      return { unavailableReason: '签名服务地址包含未解析的环境变量占位符' };
    }
    return { url: liveUrl };
  }
  const staticCfg = input.staticById.get(input.endpointId)?.signApiAddr;
  if (typeof staticCfg === 'string' && staticCfg.trim()) {
    if (staticCfg.includes('${')) {
      return { unavailableReason: '签名服务地址包含未解析的环境变量占位符' };
    }
    return { url: staticCfg.trim() };
  }
  const fields = (input.instanceId ? input.configuredFields.get(input.instanceId) : undefined)
    ?? input.configuredFields.get(input.endpointId);
  const viewValue = fields?.signApiAddr?.trim();
  if (!viewValue) return {};
  if (viewValue === '••••••') {
    return { unavailableReason: '账号未运行且签名 URL 含密钥已受保护；请启动账号后再测速，或在编辑框输入地址测速' };
  }
  if (viewValue.includes('${')) {
    return { unavailableReason: '签名服务地址包含未解析的环境变量占位符' };
  }
  return { url: viewValue };
}

export function createIcqqConsoleRpc(
  getConfig: () => unknown,
  deps: IcqqConsoleRpcDeps = {},
): PluginConsoleRpc {
  const baseRpc = createAdapterConsoleRpc({
    ...icqqConsoleSpec,
    getConfig,
  });

  const page = 'index';
  const readPerms = [icqqConsoleSpec.readPermission];
  const writePerms = [icqqConsoleSpec.writePermission];
  const baseStatus = baseRpc.methods.get('status');
  const baseDrift = baseRpc.methods.get('endpoint-drift');

  const queries: Record<string, PluginConsoleRpcMethod> = {};
  if (baseDrift) {
    queries['endpoint-drift'] = {
      page: baseDrift.page ?? page,
      ...(baseDrift.requiredPermissions.length ? { requiredPermissions: baseDrift.requiredPermissions } : {}),
      ...(baseDrift.requiredRoles.length ? { requiredRoles: baseDrift.requiredRoles } : {}),
      ...(baseDrift.anyOfPermissions.length ? { anyOfPermissions: baseDrift.anyOfPermissions } : {}),
      handler: baseDrift.handler,
    };
  }

  queries['ops-overview'] = {
    page,
    requiredPermissions: readPerms,
    handler: async (_input, call) => {
      const adapter = call.runtime ? ownedConsoleAdapter(icqqConsoleSpec, call) : undefined;
      const configuredFields = buildConfiguredFieldLookup(adapter);
      return buildIcqqOpsOverview({
        adapter,
        configuredFields,
        staticConfig: getConfig(),
      }) as unknown as PluginConsoleRpcJson;
    },
  };

  queries['assets-overview'] = {
    page,
    requiredPermissions: readPerms,
    handler: async (_input, call) => {
      const adapter = call.runtime ? ownedConsoleAdapter(icqqConsoleSpec, call) : undefined;
      return buildIcqqAssetsOverview(adapter, getConfig()) as unknown as PluginConsoleRpcJson;
    },
  };

  const actions: Record<string, PluginConsoleRpcMethod> = {};
  for (const [name, method] of baseRpc.methods.entries()) {
    if (name === 'status' || method.readOnly) continue;
    actions[name] = {
      page: method.page ?? page,
      ...(method.requiredPermissions.length ? { requiredPermissions: method.requiredPermissions } : {}),
      ...(method.requiredRoles.length ? { requiredRoles: method.requiredRoles } : {}),
      ...(method.anyOfPermissions.length ? { anyOfPermissions: method.anyOfPermissions } : {}),
      handler: method.handler,
    };
  }

  actions['qsign-check'] = {
    page,
    requiredPermissions: readPerms,
    handler: async (input, call) => {
      const checkedAt = Date.now();
      const timeoutMs = optionalPositiveMs(input, 'timeoutMs') ?? deps.qsignTimeoutMs;
      const candidateUrl = optionalString(input, 'signApiAddr');
      const targetEndpointId = optionalString(input, 'endpointId') ?? optionalString(input, 'id');
      const targetInstanceId = optionalString(input, 'instanceId');

      if (candidateUrl !== undefined) {
        const probe = await probeQsignEndpoint(candidateUrl, {
          ...(targetEndpointId ? { endpointId: targetEndpointId } : {}),
          signal: call.signal,
          timeoutMs,
          lookup: deps.dnsLookup,
          fetch: deps.probeFetch,
        });
        const response: QsignCheckResponse = {
          ok: probe.ok,
          checkedAt,
          targetCount: 1,
          reachableCount: probe.reachable ? 1 : 0,
          results: [probe],
          reachable: probe.reachable,
          ...(probe.statusCode !== undefined ? { statusCode: probe.statusCode } : {}),
          ...(probe.latencyMs !== undefined ? { latencyMs: probe.latencyMs } : {}),
          ...(probe.blocked ? { blocked: true } : {}),
          ...(probe.urlDisplay ? { urlDisplay: probe.urlDisplay } : {}),
          message: probe.message,
        };
        return response as unknown as PluginConsoleRpcJson;
      }

      const adapter = call.runtime ? ownedConsoleAdapter(icqqConsoleSpec, call) : undefined;
      const configuredFields = buildConfiguredFieldLookup(adapter);
      const staticEntries = extractConfiguredIcqqEntries(getConfig());
      const staticById = new Map(staticEntries.map((entry) => [entry.id, entry.config] as const));

      interface ProbeTarget {
        readonly endpointId: string;
        readonly instanceId?: string;
        readonly endpoint?: IcqqEndpoint;
      }

      const targets: ProbeTarget[] = [];
      if (adapter) {
        for (const meta of adapter.list()) {
          if (targetInstanceId && meta.instanceId !== targetInstanceId) continue;
          if (targetEndpointId && meta.endpointId !== targetEndpointId) continue;
          targets.push({
            endpointId: meta.endpointId,
            instanceId: meta.instanceId,
            endpoint: asIcqqEndpoint(adapter.getEndpoint(meta.instanceId)),
          });
        }
      } else {
        for (const entry of staticEntries) {
          if (targetEndpointId && entry.id !== targetEndpointId) continue;
          targets.push({ endpointId: entry.id });
        }
      }

      if ((targetEndpointId || targetInstanceId) && targets.length === 0) {
        throw new PluginConsoleRpcError('not_found', `未找到 ICQQ 账号：${targetEndpointId ?? targetInstanceId}`);
      }

      const items: QsignProbeItem[] = await Promise.all(
        targets.map(async (target) => {
          const fallbackCfg = staticById.get(target.endpointId);
          const fields = (target.instanceId ? configuredFields.get(target.instanceId) : undefined)
            ?? configuredFields.get(target.endpointId);
          const protoFull = target.endpoint
            ? target.endpoint.getOpsSnapshot().protocol
            : buildProtocolSummaryFromValues(target.endpointId, fields, fallbackCfg);
          const protocol = {
            platform: protoFull.platform,
            platformLabel: protoFull.platformLabel,
            ver: protoFull.ver,
            qqnt: protoFull.qqnt,
            ntLogin: protoFull.ntLogin,
          };

          const resolved = resolveAccountSignUrl({
            endpointId: target.endpointId,
            instanceId: target.instanceId,
            endpoint: target.endpoint,
            configuredFields,
            staticById,
          });
          if (!resolved.url) {
            return {
              endpointId: target.endpointId,
              configured: Boolean(resolved.unavailableReason),
              ok: false,
              reachable: false,
              checkedAt,
              message: resolved.unavailableReason ?? '未配置签名服务地址（signApiAddr）',
              protocol,
            };
          }

          return probeQsignEndpoint(resolved.url, {
            endpointId: target.endpointId,
            protocol,
            signal: call.signal,
            timeoutMs,
            lookup: deps.dnsLookup,
            fetch: deps.probeFetch,
          });
        }),
      );

      const configuredItems = items.filter((item) => item.configured);
      const reachableCount = items.filter((item) => item.reachable).length;
      const single = items.length === 1 ? items[0] : undefined;
      const summaryMessage = items.length === 0
        ? '当前暂无可诊断的 ICQQ 账号'
        : single
          ? single.message
          : configuredItems.length === 0
            ? '当前账号均未配置 QSign 签名服务地址'
            : `已探测 ${configuredItems.length} 个签名配置，其中 ${reachableCount} 个连通正常`;

      const response: QsignCheckResponse = {
        ok: configuredItems.length > 0 && reachableCount === configuredItems.length,
        checkedAt,
        targetCount: items.length,
        reachableCount,
        results: items,
        ...(single ? {
          reachable: single.reachable,
          ...(single.statusCode !== undefined ? { statusCode: single.statusCode } : {}),
          ...(single.latencyMs !== undefined ? { latencyMs: single.latencyMs } : {}),
          ...(single.blocked ? { blocked: true } : {}),
          ...(single.urlDisplay ? { urlDisplay: single.urlDisplay } : {}),
        } : {}),
        message: summaryMessage,
      };
      return response as unknown as PluginConsoleRpcJson;
    },
  };

  actions['reset-relogin'] = {
    page,
    requiredPermissions: writePerms,
    handler: async (input, call) => {
      const adapter = ownedConsoleAdapter(icqqConsoleSpec, call);
      checkCasAdmission(adapter, call, input);
      const target = resolveOwnedTarget(adapter, input);
      const endpoint = asIcqqEndpoint(adapter.getEndpoint(target.instanceId));
      if (endpoint) {
        await endpoint.resetBackoffAndRelogin();
        return {
          ok: true,
          endpointId: target.endpointId,
          instanceId: target.instanceId,
          action: 'relogin',
          reloginAttempts: 0,
          message: `账号 ${target.endpointId} 已重置退避次数并重新发起登录`,
        };
      }
      if (adapter.canManage && adapter.revision !== null) {
        call.commitStarted?.();
        await adapter.start(target.instanceId, adapter.revision, {
          signal: call.signal,
          waitForExecution: false,
        });
        return {
          ok: true,
          endpointId: target.endpointId,
          instanceId: target.instanceId,
          action: 'start',
          reloginAttempts: 0,
          message: `账号 ${target.endpointId} 当前未启动，已触发启动重连`,
        };
      }
      throw new PluginConsoleRpcError('conflict', `账号 ${target.endpointId} 当前未启动，请先启动账号`);
    },
  };

  actions['clear-session-cache'] = {
    page,
    requiredPermissions: writePerms,
    handler: async (input, call) => {
      if (input.confirm !== true) {
        throw new PluginConsoleRpcError('invalid_input', '清理设备与 Token 缓存属于高危操作，需要 confirm: true 二次确认');
      }
      const adapter = ownedConsoleAdapter(icqqConsoleSpec, call);
      checkCasAdmission(adapter, call, input);
      const target = resolveOwnedTarget(adapter, input);
      const liveEndpoint = asIcqqEndpoint(adapter.getEndpoint(target.instanceId));
      const staticCfg = extractConfiguredIcqqEntries(getConfig()).find((entry) => entry.id === target.endpointId)?.config;
      const fields = buildConfiguredFieldLookup(adapter).get(target.instanceId);
      const fallbackDir = fields?.dataDir && fields.dataDir !== '••••••' ? fields.dataDir : staticCfg?.dataDir;
      const resolved = resolveIcqqConfig({
        ...(staticCfg ?? {}),
        id: target.endpointId,
        ...(fallbackDir ? { dataDir: fallbackDir } : {}),
      } as IcqqEndpointConfig);

      const cacheInfo = liveEndpoint?.getSessionCacheInfo() ?? {
        endpointId: target.endpointId,
        dataDir: resolved.dataDir ?? `data/icqq/${target.endpointId}`,
        uin: target.endpointId,
      };

      let removedFiles: readonly string[] = [];
      let restarted = false;

      if (target.started || liveEndpoint) {
        if (!adapter.canManage) {
          throw new PluginConsoleRpcError(
            'unsupported',
            `账号 ${target.endpointId} 正在运行且当前环境不支持停机管理，无法在不停止连接的情况下清理缓存`,
          );
        }
        if (adapter.revision === null) {
          throw new PluginConsoleRpcError(
            'conflict',
            `账号 ${target.endpointId} 正在运行且账号目录尚未完成持久化迁移，请先确认迁移或停止账号后再清理缓存`,
          );
        }
        call.commitStarted?.();
        await adapter.stop(target.instanceId, adapter.revision, {
          signal: call.signal,
          waitForExecution: true,
        });
        removedFiles = clearIcqqSessionCacheFiles(cacheInfo.dataDir, cacheInfo.uin).removedFiles;
        const nextRevision = adapter.revision;
        if (input.restart !== false && nextRevision !== null) {
          await adapter.start(target.instanceId, nextRevision, {
            signal: call.signal,
            waitForExecution: false,
          });
          restarted = true;
        }
      } else {
        removedFiles = clearIcqqSessionCacheFiles(cacheInfo.dataDir, cacheInfo.uin).removedFiles;
        if (input.restart !== false && adapter.canManage && adapter.revision !== null) {
          call.commitStarted?.();
          await adapter.start(target.instanceId, adapter.revision, {
            signal: call.signal,
            waitForExecution: false,
          });
          restarted = true;
        }
      }

      const result: IcqqSessionCacheClearResult = {
        ok: true,
        endpointId: target.endpointId,
        removedFiles,
        restarted,
        message: removedFiles.length > 0
          ? `已清理 ${removedFiles.length} 个缓存文件（${removedFiles.join('、')}）${restarted ? '并重新登录' : ''}`
          : `未发现历史设备或 Token 缓存文件${restarted ? '，已触发重新登录' : ''}`,
      };
      return result as unknown as PluginConsoleRpcJson;
    },
  };

  const definition: PluginConsoleRpcDefinition = {
    ...(baseRpc.permissions?.length ? { permissions: baseRpc.permissions } : {}),
    ...(baseStatus ? {
      status: {
        page: baseStatus.page ?? page,
        ...(baseStatus.requiredPermissions.length ? { requiredPermissions: baseStatus.requiredPermissions } : {}),
        ...(baseStatus.requiredRoles.length ? { requiredRoles: baseStatus.requiredRoles } : {}),
        ...(baseStatus.anyOfPermissions.length ? { anyOfPermissions: baseStatus.anyOfPermissions } : {}),
        handler: async (input, call) => {
          const base = await baseStatus.handler(input, call);
          if (!base || typeof base !== 'object' || Array.isArray(base)) return base;
          const adapter = call.runtime ? ownedConsoleAdapter(icqqConsoleSpec, call) : undefined;
          const configuredFields = buildConfiguredFieldLookup(adapter);
          const ops = buildIcqqOpsOverview({
            adapter,
            configuredFields,
            staticConfig: getConfig(),
          });
          const record = base as Record<string, PluginConsoleRpcJson>;
          const prevExtra = (record.extra && typeof record.extra === 'object' && !Array.isArray(record.extra))
            ? record.extra as Record<string, string | number | boolean>
            : {};
          return {
            ...record,
            extra: {
              ...prevExtra,
              onlineCount: ops.summary.onlineCount,
              totalAccounts: ops.summary.totalAccounts,
              offlineOrRiskCount: ops.summary.offlineOrRiskCount,
              totalReloginAttempts: ops.summary.totalReloginAttempts,
              qsignConfiguredCount: ops.summary.qsignConfiguredCount,
              totalFriends: ops.summary.totalFriends,
              totalGroups: ops.summary.totalGroups,
            },
          };
        },
      },
    } : {}),
    queries,
    actions,
  };

  return definePluginConsoleRpc(definition);
}
