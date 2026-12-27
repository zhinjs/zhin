import { PluginConsoleRpcError, type PluginConsoleRpcInput, type PluginConsoleRpcJson, type PluginConsoleRpcStatus } from '@zhin.js/kernel';
import type { AiSpendReport } from '@zhin.js/agent/runtime';

/**
 * `plugin.root.ai-spend`（`control:read`）：按客户、模型汇总的 AI 花费，数据来自 `ai.budget` 的花费账本。
 * 入参 `from` / `to` 是账本时区的日期（`YYYY-MM-DD`，两端都含），不填就是当前上限周期。
 * 没有配置 `ai.budget` 时只返回 `{ enabled: false }`。
 */
export const AI_SPEND_PERMISSION = 'control:read';

export type AiSpendSource = (range: Readonly<{ from?: string; to?: string }>) => Promise<AiSpendReport>;

function day(input: PluginConsoleRpcInput, key: string): string | undefined {
  const value = input[key];
  if (value === undefined || value === null || value === '') return undefined;
  const time = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(value) ? Date.parse(`${value}T00:00:00Z`) : Number.NaN;
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== value) {
    throw new PluginConsoleRpcError('invalid_input', `${key} 必须是 YYYY-MM-DD 格式的日期`);
  }
  return value as string;
}

export function aiSpendQueries(source: () => AiSpendSource | undefined): Record<string, PluginConsoleRpcStatus> {
  return {
    'ai-spend': {
      requiredPermissions: [AI_SPEND_PERMISSION],
      handler: async input => {
        const from = day(input, 'from'), to = day(input, 'to');
        if (from !== undefined && to !== undefined && from > to) throw new PluginConsoleRpcError('invalid_input', 'from 不能晚于 to');
        const report = await source()?.({ ...(from ? { from } : {}), ...(to ? { to } : {}) });
        return (report ?? { enabled: false }) as unknown as PluginConsoleRpcJson;
      },
    },
  };
}
