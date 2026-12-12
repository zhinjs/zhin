/**
 * How a started instance reports itself (#1250 instance-startup-json-in-logs).
 *
 * - Under the gateway (a control channel, not `--once`): one ordinary log line. The gateway learns
 *   readiness from the control channel (`ready`), and everything the instance prints goes into
 *   `instance.log`, `zhin logs` and the Console, where a multi-line JSON block without a timestamp
 *   is noise.
 * - `--once` and a standalone instance whose output is not a terminal: the machine-readable JSON
 *   snapshot (`{ "started": true, generation, plugins, capabilities, projections }`), unchanged.
 */
export interface StartupSnapshot {
  readonly generation: number;
  readonly plugins: number;
  readonly capabilities: number;
  readonly projections: number;
}

export type StartupReport =
  | { readonly kind: 'log'; readonly line: string }
  | { readonly kind: 'json'; readonly text: string };

export function startupReadyLine(snapshot: StartupSnapshot): string {
  return `实例已就绪：第 ${snapshot.generation} 代，${snapshot.plugins} 个插件，${snapshot.capabilities} 项能力`;
}

export function startupReport(snapshot: StartupSnapshot, context: { readonly supervised: boolean; readonly once: boolean }): StartupReport {
  if (context.supervised && !context.once) return { kind: 'log', line: startupReadyLine(snapshot) };
  return { kind: 'json', text: `${JSON.stringify({ started: true, ...snapshot }, null, 2)}\n` };
}
