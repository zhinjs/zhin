/**
 * Which process has to restart for a saved setting: the management gateway keeps the `http` listener,
 * the Console terminal and the login ticket issuers it read at its own start, and `zhin restart` only
 * restarts the instance. `zhin config set|unset` names the command for what it saved; `zhin restart`,
 * `zhin status` and `zhin doctor` report a changed `http.port` the running gateway does not serve yet.
 */
import { join } from 'node:path';
import { findConfigFile } from '@zhin.js/gateway/project';
import { DEFAULT_HTTP_PORT } from '@zhin.js/http';
import { createConfigDocument } from '@zhin.js/runtime/config';
import { describeGatewayRestart, gatewayRestartCommand } from './process-manager.js';

/** `console` settings the gateway reads at start; the others (`loginAssist`) belong to the instance. */
const GATEWAY_CONSOLE_KEYS: readonly string[] = ['terminal', 'loginTickets'];

/** Whether only a gateway restart applies the setting at `path` (a whole `http` / `console` block counts). */
export function isGatewayHeldPath(path: readonly string[]): boolean {
  const [section, key] = path;
  // `http.readiness` is evaluated by the instance.
  if (section === 'http') return key !== 'readiness';
  return section === 'console' && (key === undefined || GATEWAY_CONSOLE_KEYS.includes(key));
}

export interface PendingGatewayPort {
  readonly running: readonly number[];
  readonly configured: number;
  /** The exact restart command; undefined for a foreground gateway in a terminal. */
  readonly restart?: string;
}

/**
 * The configured `http.port` when the running gateway does not listen on it. Undefined when they
 * match, the config cannot be read, or the port cannot be compared: `0` (any free port) and a
 * `${VAR}` reference, which the gateway expanded with its own environment.
 */
export async function pendingGatewayPort(
  root: string,
  gateway: Readonly<{ pid: number; mode: 'foreground' | 'daemon'; ports: readonly number[] }>,
): Promise<PendingGatewayPort | undefined> {
  let http: unknown;
  try {
    const file = findConfigFile(root);
    if (!file) return undefined;
    http = (await createConfigDocument(join(root, file)).read()).document.http;
  } catch {
    return undefined;
  }
  const raw = (http as { port?: unknown } | null | undefined)?.port ?? DEFAULT_HTTP_PORT;
  const configured = typeof raw === 'string' && /^\d+$/u.test(raw.trim()) ? Number(raw) : raw;
  if (typeof configured !== 'number' || !Number.isInteger(configured) || configured < 1 || configured > 65535) return undefined;
  if (gateway.ports.length === 0 || gateway.ports.includes(configured)) return undefined;
  const restart = gatewayRestartCommand(gateway);
  return { running: gateway.ports, configured, ...(restart ? { restart } : {}) };
}

export function formatPendingGatewayPort(pending: PendingGatewayPort): string[] {
  return [
    `http.port 已改为 ${pending.configured}，网关仍在监听 ${pending.running.join('、')}；重启网关后才会生效（zhin restart 只重启实例）`,
    `  重启网关：${describeGatewayRestart(pending.restart)}`,
  ];
}
