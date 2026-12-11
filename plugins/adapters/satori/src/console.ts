/**
 * Satori Console RPC：运行状态 + endpoint 增删（原 `satori endpoint` 聊天命令）。
 *
 * 页面绑定 `pages/index`，读取 / 写入分别要求 `<adapter>:read` / `<adapter>:write`。
 */
import { createAdapterConsoleRpc, type AdapterConsoleResources } from 'zhin.js/adapter';
import type { PluginConsoleRpc } from 'zhin.js';
import { satoriConsoleSpec } from './console-spec.js';

function readSatoriExtraStatus(rawConfig: unknown): Readonly<Record<string, string | number | boolean>> {
  const cfg = rawConfig && typeof rawConfig === 'object' ? rawConfig as Record<string, unknown> : {};
  const connection = cfg.connection === 'webhook' ? 'webhook' : 'ws';
  const heartbeat = typeof cfg.heartbeat_interval === 'number' && Number.isFinite(cfg.heartbeat_interval)
    ? cfg.heartbeat_interval
    : 10000;
  const defaultCommandPrefix = typeof cfg.commandPrefix === 'string' ? cfg.commandPrefix : '';
  return {
    protocol: 'Satori v1',
    connection,
    heartbeat_interval: heartbeat,
    defaultCommandPrefix,
  };
}

export function createSatoriConsoleRpc(
  _resources: AdapterConsoleResources,
  getConfig: () => unknown,
): PluginConsoleRpc {
  return createAdapterConsoleRpc({
    ...satoriConsoleSpec,
    getConfig,
    extraStatus: () => readSatoriExtraStatus(getConfig()),
  });
}
