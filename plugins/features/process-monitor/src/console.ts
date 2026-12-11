import {
  definePluginConsoleRpc,
  type PluginConsoleRpc,
  type PluginConsoleRpcCall,
} from 'zhin.js';
import {
  ProcessMonitor,
  processMonitorToken,
} from './monitor.js';

export const PROCESS_MONITOR_CONSOLE_PAGE = 'index';
export const PROCESS_MONITOR_READ_PERMISSION = 'process-monitor:read';
export const PROCESS_MONITOR_WRITE_PERMISSION = 'process-monitor:write';

type RuntimeWithTokenUse = {
  use?: <T>(token: unknown) => T | undefined;
};

function readMonitorFromCall(
  call: PluginConsoleRpcCall,
  fallbackMonitor?: ProcessMonitor,
): ProcessMonitor {
  const runtime = call.runtime as RuntimeWithTokenUse | undefined;
  if (typeof runtime?.use === 'function') {
    const resolved = runtime.use<ProcessMonitor>(processMonitorToken);
    if (resolved) return resolved;
  }
  return fallbackMonitor ?? new ProcessMonitor();
}

export function createProcessMonitorConsoleRpc(
  monitor?: ProcessMonitor,
): PluginConsoleRpc {
  return definePluginConsoleRpc({
    permissions: [
      { id: PROCESS_MONITOR_WRITE_PERMISSION, level: 'operate', description: '触发进程监控告警测试通知' },
    ],
    status: {
      page: PROCESS_MONITOR_CONSOLE_PAGE,
      requiredPermissions: [PROCESS_MONITOR_READ_PERMISSION],
      handler(_input, call) {
        const active = readMonitorFromCall(call, monitor);
        return { ...active.getConsoleSnapshot() };
      },
    },
    actions: {
      refresh: {
        page: PROCESS_MONITOR_CONSOLE_PAGE,
        requiredPermissions: [PROCESS_MONITOR_READ_PERMISSION],
        handler(_input, call) {
          const active = readMonitorFromCall(call, monitor);
          return { ...active.getConsoleSnapshot() };
        },
      },
      'test-notify': {
        page: PROCESS_MONITOR_CONSOLE_PAGE,
        requiredPermissions: [PROCESS_MONITOR_WRITE_PERMISSION],
        async handler(_input, call) {
          const active = readMonitorFromCall(call, monitor);
          return await active.testNotify();
        },
      },
    },
  });
}
