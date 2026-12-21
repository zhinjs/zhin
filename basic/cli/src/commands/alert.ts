/**
 * `zhin alert test`: sends a test notification through every `gateway.alerts` channel of the
 * running gateway, so a deployment can confirm before handover that crash / offline alerts arrive.
 */
import { resolve } from 'node:path';
import { Command } from 'commander';
import { LOCAL_GATEWAY_RPC, type LocalGatewayAlertTestResult } from '@zhin.js/gateway/local';
import { describeGatewayError, probeGateway, withGateway } from '../utils/gateway.js';

/** Lines `zhin alert test` prints; returns whether every channel delivered. */
export function renderAlertTestResult(result: LocalGatewayAlertTestResult): { readonly lines: readonly string[]; readonly ok: boolean } {
  if (!result.configured) {
    return {
      ok: false,
      lines: ['没有可用的告警渠道：在 zhin.config.yml 的 gateway.alerts.channels 里至少配置一个 webhook 或 bot 渠道（见文档「生产部署 · 掉线与崩溃告警」）。'],
    };
  }
  const lines = result.results.map((item) => item.ok ? `✓ ${item.channel}` : `✗ ${item.channel}：${item.error ?? '发送失败'}`);
  const ok = result.results.every((item) => item.ok);
  lines.push(ok ? '测试通知已发出，请确认对应渠道收到了。' : '有渠道发送失败；修正配置后再运行 zhin alert test（网关会重新读取 gateway.alerts）。');
  return { lines, ok };
}

const testCommand = new Command('test')
  .description('向 gateway.alerts 的每个渠道发送一条测试通知（需要网关在运行）')
  .action(async () => {
    const root = resolve(process.cwd());
    try {
      if (!await probeGateway({ root })) {
        process.stderr.write('zhin: 网关未运行；先 zhin start，再运行 zhin alert test。\n');
        process.exitCode = 3;
        return;
      }
      const result = await withGateway({ root }, (client) => client.request<LocalGatewayAlertTestResult>(LOCAL_GATEWAY_RPC.ALERT_TEST, undefined, { timeoutMs: 60_000 }));
      const rendered = renderAlertTestResult(result);
      process.stdout.write(`${rendered.lines.join('\n')}\n`);
      if (!rendered.ok) process.exitCode = 1;
    } catch (error) {
      process.stderr.write(`zhin: ${describeGatewayError(error)}\n`);
      process.exitCode = 1;
    }
  });

export const alertCommand = new Command('alert')
  .description('实例崩溃 / 账号掉线告警（gateway.alerts）')
  .addCommand(testCommand);
