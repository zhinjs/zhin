import {
  definePluginConsoleRpc,
  type PluginConsoleRpc,
  type PluginConsoleRpcCall,
} from 'zhin.js';
import {
  ProcessMonitor,
  processMonitorToken,
  sanitizeTestNotifyForSnapshot,
  type ProcessMonitorConsoleSnapshot,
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

function buildReadOnlySnapshot(monitor: ProcessMonitor): ProcessMonitorConsoleSnapshot {
  const snapshot = monitor.getConsoleSnapshot();
  return {
    ...snapshot,
    ...(snapshot.lastTestNotify
      ? { lastTestNotify: sanitizeTestNotifyForSnapshot(snapshot.lastTestNotify) }
      : {}),
  };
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
        return buildReadOnlySnapshot(active);
      },
    },
    actions: {
      refresh: {
        page: PROCESS_MONITOR_CONSOLE_PAGE,
        requiredPermissions: [PROCESS_MONITOR_READ_PERMISSION],
        handler(_input, call) {
          const active = readMonitorFromCall(call, monitor);
          return buildReadOnlySnapshot(active);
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
      'update-policy': {
        page: PROCESS_MONITOR_CONSOLE_PAGE,
        requiredPermissions: [PROCESS_MONITOR_WRITE_PERMISSION],
        handler(input, call) {
          const active = readMonitorFromCall(call, monitor);
          active.updatePolicy({
            ...(typeof input.enabled === 'boolean' ? { enabled: input.enabled } : {}),
            ...(typeof input.notifyOnStart === 'boolean' ? { notifyOnStart: input.notifyOnStart } : {}),
            ...(typeof input.notifyOnRestart === 'boolean' ? { notifyOnRestart: input.notifyOnRestart } : {}),
            ...(typeof input.notifyOnCrash === 'boolean' ? { notifyOnCrash: input.notifyOnCrash } : {}),
            ...(typeof input.heapWarnPercent === 'number' ? { heapWarnPercent: input.heapWarnPercent } : {}),
            ...(typeof input.rssWarnMb === 'number' ? { rssWarnMb: input.rssWarnMb } : {}),
            ...(typeof input.eventLoopWarnMs === 'number' ? { eventLoopWarnMs: input.eventLoopWarnMs } : {}),
          });
          return buildReadOnlySnapshot(active);
        },
      },
    },
  });
}
