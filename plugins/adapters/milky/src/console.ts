/**
 * Milky Console RPC：运行状态 + endpoint 增删（原 `milky endpoint` 聊天命令）。
 *
 * 页面绑定 `pages/index`，读取 / 写入分别要求 `<adapter>:read` / `<adapter>:write`。
 */
import { createAdapterConsoleRpc, type AdapterConsoleResources } from 'zhin.js/adapter';
import type { PluginConsoleRpc } from 'zhin.js';
import { milkyConsoleSpec } from './console-spec.js';

function readMilkyExtraStatus(rawConfig: unknown): Readonly<Record<string, string | number | boolean>> {
  const cfg = rawConfig && typeof rawConfig === 'object' ? rawConfig as Record<string, unknown> : {};
  const connection = cfg.connection === 'sse' || cfg.connection === 'webhook' || cfg.connection === 'wss'
    ? cfg.connection
    : 'ws';
  const reconnectInterval = typeof cfg.reconnect_interval === 'number' && Number.isFinite(cfg.reconnect_interval)
    ? cfg.reconnect_interval
    : 5000;
  const heartbeatInterval = typeof cfg.heartbeat_interval === 'number' && Number.isFinite(cfg.heartbeat_interval)
    ? cfg.heartbeat_interval
    : 30000;
  const defaultCommandPrefix = typeof cfg.commandPrefix === 'string' ? cfg.commandPrefix : '';
  return {
    protocol: 'Milky v1',
    connection,
    reconnect_interval: reconnectInterval,
    heartbeat_interval: heartbeatInterval,
    defaultCommandPrefix,
  };
}

export function createMilkyConsoleRpc(
  _resources: AdapterConsoleResources,
  getConfig: () => unknown,
): PluginConsoleRpc {
  return createAdapterConsoleRpc({
    ...milkyConsoleSpec,
    getConfig,
    extraStatus: () => readMilkyExtraStatus(getConfig()),
  });
}
