/**
 * 微信 iPad Console RPC：保留 createAdapterConsoleRpc 标准端点与 CAS 能力，
 * 并在读取状态时附加已登录微信账号（wxid）与设备链路状态元数据（可选向后兼容字段）。
 *
 * 页面绑定 `pages/index`，读取 / 写入分别要求 `<adapter>:read` / `<adapter>:write`。
 */
import { createAdapterConsoleRpc, ownedConsoleAdapter, type AdapterConsoleResources } from 'zhin.js/adapter';
import { definePluginConsoleRpc, type PluginConsoleRpc, type PluginConsoleRpcJson, type PluginConsoleRpcMethod } from 'zhin.js';
import type { IpadWechatEndpoint } from './endpoint.js';
import { ipadWechatConsoleSpec } from './console-spec.js';

export interface IpadWechatDeviceAccountSummary {
  readonly wxid?: string;
  readonly transportState: string;
}

export function createIpadWechatConsoleRpc(
  _resources: AdapterConsoleResources,
  getConfig: () => unknown,
): PluginConsoleRpc {
  const baseRpc = createAdapterConsoleRpc({
    ...ipadWechatConsoleSpec,
    getConfig,
  });
  const baseStatus = baseRpc.methods.get('status');
  if (!baseStatus) return baseRpc;

  const queries: Record<string, PluginConsoleRpcMethod> = {};
  const actions: Record<string, PluginConsoleRpcMethod> = {};
  for (const [name, method] of baseRpc.methods.entries()) {
    if (name === 'status') continue;
    if (method.readOnly) queries[name] = method;
    else actions[name] = method;
  }

  return definePluginConsoleRpc({
    ...(baseRpc.permissions?.length ? { permissions: baseRpc.permissions } : {}),
    status: {
      ...(baseStatus.page ? { page: baseStatus.page } : {}),
      ...(baseStatus.requiredPermissions.length ? { requiredPermissions: baseStatus.requiredPermissions } : {}),
      ...(baseStatus.requiredRoles.length ? { requiredRoles: baseStatus.requiredRoles } : {}),
      ...(baseStatus.anyOfPermissions.length ? { anyOfPermissions: baseStatus.anyOfPermissions } : {}),
      ...(baseStatus.demo ? { demo: true } : {}),
      handler: async (input, call) => {
        const result = await baseStatus.handler(input, call);
        if (!call.runtime || !result || typeof result !== 'object' || Array.isArray(result)) {
          return result;
        }
        try {
          const adapter = ownedConsoleAdapter(ipadWechatConsoleSpec, call);
          const deviceAccounts: Record<string, IpadWechatDeviceAccountSummary> = {};
          for (const row of adapter.list()) {
            const endpoint = adapter.getEndpoint(row.instanceId) as IpadWechatEndpoint | undefined;
            if (!endpoint) continue;
            const wxid = endpoint.account ?? undefined;
            deviceAccounts[row.endpointId] = {
              ...(wxid ? { wxid } : {}),
              transportState: endpoint.transportState,
            };
          }
          if (Object.keys(deviceAccounts).length === 0) return result;
          return {
            ...(result as Record<string, unknown>),
            deviceAccounts,
          } as unknown as PluginConsoleRpcJson;
        } catch {
          return result;
        }
      },
    },
    ...(Object.keys(queries).length > 0 ? { queries } : {}),
    ...(Object.keys(actions).length > 0 ? { actions } : {}),
  });
}
