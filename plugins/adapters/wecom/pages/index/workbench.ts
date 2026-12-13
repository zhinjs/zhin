import {
  apiFetch,
  handleUnauthorized,
  PluginRpcError,
  resolvePluginId,
  resolveSyncPluginId,
  type AdapterConsoleConnectionTest,
  type ConsoleEndpointSummary,
} from '@zhin.js/client';
import {
  WECOM_ADAPTER_KEY,
  executeConsoleRpc,
  type WecomConsoleTextParams,
  type WecomRpcFetcher,
  type WecomRpcRuntime,
} from './workbench-model.js';

export * from './workbench-model.js';

function createRuntime(fetcher?: WecomRpcFetcher): WecomRpcRuntime<PluginRpcError> {
  return {
    fetcher: fetcher ?? apiFetch,
    onUnauthorized: () => handleUnauthorized(),
    createError: (message, code, status) => new PluginRpcError(message, code, status),
  };
}

export function callWecomPluginRpc<T>(
  pluginId: string,
  method: string,
  data?: Readonly<Record<string, unknown>>,
  fetcher?: WecomRpcFetcher,
): Promise<T> {
  return executeConsoleRpc<T>(
    `plugin.${pluginId}.${method}`,
    data === undefined ? undefined : { data },
    createRuntime(fetcher),
    { customFetch: Boolean(fetcher) },
  );
}

export async function fetchWecomEndpoints(
  fetcher?: WecomRpcFetcher,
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

export function testWecomEndpointConnection(
  adapter: string,
  endpoint: string,
  fetcher?: WecomRpcFetcher,
): Promise<AdapterConsoleConnectionTest> {
  return executeConsoleRpc<AdapterConsoleConnectionTest>(
    'endpoint.test',
    { adapter: adapter || WECOM_ADAPTER_KEY, endpointKey: endpoint },
    createRuntime(fetcher),
    { customFetch: Boolean(fetcher) },
  );
}

export function importWecomEndpoint(
  pluginId: string,
  input: {
    readonly id: string;
    readonly start?: boolean;
    readonly expectedGeneration?: number;
    readonly expectedRevision: number | null;
    readonly confirmMigration?: boolean;
  },
  fetcher?: WecomRpcFetcher,
): Promise<{ readonly message?: string }> {
  return callWecomPluginRpc<{ readonly message?: string }>(pluginId, 'endpoint-import', input, fetcher);
}

export function writebackWecomEndpoints(
  pluginId: string,
  input: {
    readonly ids: readonly string[];
    readonly expectedGeneration?: number;
  },
  fetcher?: WecomRpcFetcher,
): Promise<{ readonly message?: string }> {
  return callWecomPluginRpc<{ readonly message?: string }>(pluginId, 'endpoint-writeback', input, fetcher);
}

export async function resolveWecomPluginId(explicitPluginId?: string): Promise<string> {
  const syncFallback = resolveSyncPluginId(explicitPluginId);
  const resolved = await resolvePluginId({
    ...(explicitPluginId ? { pluginId: explicitPluginId } : {}),
    adapter: WECOM_ADAPTER_KEY,
    fallback: syncFallback || WECOM_ADAPTER_KEY,
  });
  return resolved || syncFallback || WECOM_ADAPTER_KEY;
}

export function navigateTo(href: string): void {
  if (typeof window === 'undefined') return;
  window.history.pushState(null, '', href);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function describeWecomRpcError(
  error: unknown,
  t: (zh: string, ...values: WecomConsoleTextParams) => string,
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
