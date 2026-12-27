/**
 * `zhin endpoint relogin|refresh <adapter> <endpointKey>`: trigger interactive login recovery
 * (`login.relogin` / `login.refresh`) through the running instance's Console RPC.
 */
import { Command } from 'commander';
import { LOGIN_RPC } from '@zhin.js/console';
import { logger } from '../utils/logger.js';
import { output } from '../utils/output.js';
import {
  ALLOW_UNVERIFIED_HOST_OPTION_DESCRIPTION,
  HOST_OPTION_DESCRIPTION,
  hostPost,
  requireHostHttpConfig,
  type HostFetchResult,
  type HostHttpConfig,
} from '../utils/host-http.js';

interface HostOptions {
  readonly host?: string;
  readonly allowUnverifiedHost?: boolean;
}

async function consoleRpc<T>(http: HostHttpConfig, type: string, data: Record<string, unknown> = {}): Promise<HostFetchResult<T>> {
  return hostPost<T>(http, '/console/request', { type, data, requestId: `cli-${Date.now()}` });
}

function requireHost(options: HostOptions): Promise<HostHttpConfig> {
  return requireHostHttpConfig(
    { host: options.host, allowUnverifiedHost: options.allowUnverifiedHost === true },
    message => logger.error(message),
  );
}

export async function reloginEndpoint(
  http: HostHttpConfig,
  adapter: string,
  endpointKey: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const result = await consoleRpc<{ accepted?: boolean }>(http, LOGIN_RPC.RELOGIN, { adapter, endpointKey });
  if (!result.ok || !result.data?.accepted) return { ok: false, error: result.error ?? `HTTP ${result.status}` };
  return { ok: true };
}

export async function refreshEndpointChallenge(
  http: HostHttpConfig,
  adapter: string,
  endpointKey: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const result = await consoleRpc<{ accepted?: boolean }>(http, LOGIN_RPC.REFRESH, { adapter, endpointKey });
  if (!result.ok || !result.data?.accepted) return { ok: false, error: result.error ?? `HTTP ${result.status}` };
  return { ok: true };
}

const reloginCommand = new Command('relogin')
  .description('触发指定账号重新登录（需要实例正在运行且适配器支持交互式重登）')
  .argument('<adapter>', '适配器名称（如 icqq）')
  .argument('<endpointKey>', '账号标识（如 QQ 号或账号名）')
  .option('--host <url>', HOST_OPTION_DESCRIPTION)
  .option('--allow-unverified-host', ALLOW_UNVERIFIED_HOST_OPTION_DESCRIPTION)
  .action(async (adapter: string, endpointKey: string, options: HostOptions) => {
    const result = await reloginEndpoint(await requireHost(options), adapter, endpointKey);
    if (!result.ok) { logger.error(result.error); process.exit(1); }
    output.line(`✓ 已触发 ${adapter}/${endpointKey} 重新登录`);
  });

const refreshCommand = new Command('refresh')
  .description('刷新指定账号当前待办登录挑战（如二维码；需要实例正在运行）')
  .argument('<adapter>', '适配器名称（如 icqq）')
  .argument('<endpointKey>', '账号标识（如 QQ 号或账号名）')
  .option('--host <url>', HOST_OPTION_DESCRIPTION)
  .option('--allow-unverified-host', ALLOW_UNVERIFIED_HOST_OPTION_DESCRIPTION)
  .action(async (adapter: string, endpointKey: string, options: HostOptions) => {
    const result = await refreshEndpointChallenge(await requireHost(options), adapter, endpointKey);
    if (!result.ok) { logger.error(result.error); process.exit(1); }
    output.line(`✓ 已触发 ${adapter}/${endpointKey} 刷新登录挑战`);
  });

export const endpointCommand = new Command('endpoint')
  .description('管理运行中实例的账号连接（relogin / refresh）')
  .addCommand(reloginCommand)
  .addCommand(refreshCommand);
