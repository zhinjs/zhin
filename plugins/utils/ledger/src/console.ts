import {
  definePluginConsoleRpc,
  PluginConsoleRpcError,
  type PluginConsoleRpc,
  type PluginConsoleRpcCall,
} from 'zhin.js';
import { ledgerServiceToken } from './runtime.js';
import type { LedgerService } from './service.js';

function resolveService(
  provided: LedgerService | undefined,
  call: PluginConsoleRpcCall,
): LedgerService {
  if (provided) return provided;
  const runtimeWithUse = call.runtime as { use?: (token: typeof ledgerServiceToken) => LedgerService } | undefined;
  const fromRuntime = runtimeWithUse?.use?.(ledgerServiceToken);
  if (fromRuntime) return fromRuntime;
  throw new PluginConsoleRpcError('unavailable', '记账服务尚未就绪');
}

export function createLedgerConsoleRpc(service?: LedgerService): PluginConsoleRpc {
  const rpc = definePluginConsoleRpc({
    // Day-to-day edits belong to operators; `:write` would otherwise infer `manage` (ADR 0049).
    permissions: [{ id: 'ledger:write', level: 'operate', description: '记账' }],
    status: {
      page: 'index',
      requiredPermissions: ['ledger:read'],
      async handler(_input, call) {
        return resolveService(service, call).getConsoleSnapshot();
      },
    },
    actions: {
      'stop-report': {
        page: 'index',
        requiredPermissions: ['ledger:write'],
        async handler(input, call) {
          const ownerKey = typeof input.ownerKey === 'string' ? input.ownerKey : '';
          if (!ownerKey) throw new PluginConsoleRpcError('invalid_input', '请提供用户');
          const stopped = await resolveService(service, call).stopDailyReport(ownerKey);
          if (!stopped) throw new PluginConsoleRpcError('not_found', '这位用户已经没有订阅日报，请刷新');
          return { ok: true, message: '已停发这位用户的日报' };
        },
      },
      'run-daily-reports': {
        page: 'index',
        requiredPermissions: ['ledger:write'],
        async handler(_input, call) {
          const sent = await resolveService(service, call).runDailyReports();
          return { sent, message: sent > 0 ? `已发送 ${sent} 份日报` : '没有需要补发的日报（还没到发送时间，或今天都已发过）' };
        },
      },
    },
  });
  const methods = rpc.methods as Map<string, ReturnType<PluginConsoleRpc['methods']['get']>>;
  const originalGet = methods.get.bind(methods);
  const originalHas = methods.has.bind(methods);
  const normalizeKey = (key: string) => key === 'runDailyReports' ? 'run-daily-reports' : key === 'stopReport' ? 'stop-report' : key;
  methods.get = (key: string) => originalGet(normalizeKey(key));
  methods.has = (key: string) => originalHas(normalizeKey(key));
  return rpc;
}
