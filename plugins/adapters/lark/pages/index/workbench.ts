import {
  apiFetch,
  handleUnauthorized,
  PluginRpcError,
  type AdapterConsoleConnectionTest,
  type ConsoleEndpointSummary,
} from '@zhin.js/client';
import {
  executeConsoleRpc,
  type LarkConsoleTextParams,
  type LarkRpcFetcher,
  type LarkRpcRuntime,
} from './workbench-model.js';

export * from './workbench-model.js';

function createRuntime(fetcher?: LarkRpcFetcher): LarkRpcRuntime<PluginRpcError> {
  return {
    fetcher: fetcher ?? apiFetch,
    onUnauthorized: () => handleUnauthorized(),
    createError: (message, code, status) => new PluginRpcError(message, code, status),
  };
}

export function callLarkPluginRpc<T>(
  pluginId: string,
  method: string,
  data?: Readonly<Record<string, unknown>>,
  fetcher?: LarkRpcFetcher,
): Promise<T> {
  return executeConsoleRpc<T>(
    `plugin.${pluginId}.${method}`,
    data === undefined ? undefined : { data },
    createRuntime(fetcher),
    { customFetch: Boolean(fetcher) },
  );
}

export async function fetchLarkEndpoints(
  fetcher?: LarkRpcFetcher,
): Promise<{ readonly endpoints: readonly ConsoleEndpointSummary[] }> {
  const data = await executeConsoleRpc<{ readonly endpoints?: readonly ConsoleEndpointSummary[] }>(
    'endpoint.list',
    undefined,
    createRuntime(fetcher),
    { customFetch: Boolean(fetcher) },
  );
  return {
    endpoints: Array.isArray(data?.endpoints) ? data.endpoints : [],
  };
}

export function testLarkEndpointConnection(
  adapter: string,
  endpoint: string,
  fetcher?: LarkRpcFetcher,
): Promise<AdapterConsoleConnectionTest> {
  return executeConsoleRpc<AdapterConsoleConnectionTest>(
    'endpoint.test',
    { adapter, endpoint },
    createRuntime(fetcher),
    { customFetch: Boolean(fetcher) },
  );
}

export function describeLarkRpcError(
  error: unknown,
  t: (zh: string, ...values: LarkConsoleTextParams) => string,
): { readonly message: string; readonly blockRuntime: boolean } {
  if (error instanceof PluginRpcError) {
    if (error.code === 'invalid_input') {
      return { message: error.message || t('输入无效，请检查账号字段。'), blockRuntime: false };
    }
    if (error.code === 'conflict') {
      return { message: t('账号清单已变化，请刷新后重试。'), blockRuntime: true };
    }
    if (error.code === 'forbidden') {
      return { message: t('当前账号没有执行该操作的权限。'), blockRuntime: true };
    }
    if (error.code === 'commit_unknown') {
      return { message: t('提交结果尚未确认，请先刷新核实，切勿重复提交。'), blockRuntime: true };
    }
    if (error.code === 'invalid_json') {
      return { message: t('服务端返回了非 JSON 响应，请检查网关状态后重试。'), blockRuntime: false };
    }
    return { message: error.message || t('操作失败，请刷新状态后重试。'), blockRuntime: true };
  }
  return {
    message: error instanceof Error ? error.message : t('提交请求失败，请检查网络连接并刷新状态。'),
    blockRuntime: true,
  };
}
