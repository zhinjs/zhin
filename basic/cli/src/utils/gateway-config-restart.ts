/**
 * Which process has to restart for a saved setting: the management gateway keeps the `http` listener,
 * the Console terminal and the login ticket issuers it read at its own start, and `zhin restart` only
 * restarts the instance. `zhin config set|unset` names the command for what it saved; `zhin restart`,
 * `zhin status` and `zhin doctor` report a changed `http.port` the running gateway does not serve yet.
 */
import { join } from 'node:path';
import { findConfigFile, loadRuntimeEnvironmentLayers } from '@zhin.js/gateway/project';
import { DEFAULT_HTTP_PORT } from '@zhin.js/http';
import { createEnvironmentLookup, environmentReferencesIn, expandEnvironmentValue } from '@zhin.js/kernel';
import { createConfigDocument, parseStartOptions } from '@zhin.js/runtime/config';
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
  readonly running: number;
  readonly configured: number;
  /** The exact restart command; undefined for a foreground gateway in a terminal. */
  readonly restart?: string;
}

/**
 * The configured `http.port` when the running gateway does not listen on it. Undefined when they
 * match, the config cannot be read, or the port cannot be compared: `0` (any free port), or a
 * `${VAR}` no `.env` layer defines (the gateway's own process environment may differ from this one).
 */
export async function pendingGatewayPort(
  root: string,
  gateway: Readonly<{ pid: number; mode: 'foreground' | 'daemon'; ports: readonly number[]; args: readonly string[] }>,
): Promise<PendingGatewayPort | undefined> {
  let raw: unknown;
  try {
    const file = findConfigFile(root);
    if (!file) return undefined;
    const http = (await createConfigDocument(join(root, file)).read()).document.http;
    const port = (http as { port?: unknown } | null | undefined)?.port ?? DEFAULT_HTTP_PORT;
    const { environment } = parseStartOptions(gateway.args);
    // `.env` layers win over the process environment in the gateway too (`resolveHttpConfig`).
    const layers = typeof port === 'string' ? await loadRuntimeEnvironmentLayers(root, environment) : undefined;
    const overlay = layers?.environments?.[environment] ?? {};
    // Checked before expanding: `${VAR:-8068}` would otherwise yield its default.
    if (environmentReferencesIn(port).some(({ variable }) => overlay[variable] === undefined)) return undefined;
    raw = expandEnvironmentValue(port, createEnvironmentLookup(overlay, {}));
  } catch {
    return undefined;
  }
  const configured = typeof raw === 'string' && /^\d+$/u.test(raw.trim()) ? Number(raw) : raw;
  if (typeof configured !== 'number' || !Number.isInteger(configured) || configured < 1 || configured > 65535) return undefined;
  // The primary listener comes first; the others are `http.listeners`.
  const running = gateway.ports[0];
  if (running === undefined || running === configured) return undefined;
  const restart = gatewayRestartCommand(gateway);
  return { running, configured, ...(restart ? { restart } : {}) };
}

export function formatPendingGatewayPort(pending: PendingGatewayPort): string[] {
  return [
    `http.port 已改为 ${pending.configured}，网关仍在监听 ${pending.running}；重启网关后才会生效（zhin restart 只重启实例）`,
    `  重启网关：${describeGatewayRestart(pending.restart)}`,
  ];
}
