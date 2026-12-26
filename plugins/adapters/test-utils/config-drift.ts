import { compareEndpointDirectories } from '../../../packages/im/adapter/src/endpoint-config-drift.js';

const SECRET = 'plain-secret-0123456789';

/** An `endpoint-drift` reply built by the Host comparison itself, with every kind of difference. */
export function endpointDriftReply(): Record<string, unknown> {
  const record = (endpointId: string, config: Record<string, unknown>, origin?: 'console') => ({
    instanceId: `inst-${endpointId}`, endpointId, desiredEnabled: endpointId !== 'both', config: { id: endpointId, ...config },
    ...(origin ? { origin } : {}),
  });
  const seed = (endpointId: string, config: Record<string, unknown>) => ({ endpointId, singleton: false, config: { id: endpointId, ...config } });
  const compared = compareEndpointDirectories(
    [seed('only-file', {}), seed('both', { logLevel: 'debug', password: SECRET })],
    [record('both', { logLevel: 'info', password: `${SECRET}-saved` }), record('only-saved', {}), record('console-added', {}, 'console')] as never,
  );
  return JSON.parse(JSON.stringify({ authority: 'snapshot', revision: 1, ...compared, generation: 1, canImport: true, canWriteback: true })) as Record<string, unknown>;
}

/** What the three pages keep of {@link endpointDriftReply}: a Console-added account is no difference; paths, never values. */
export const expectedDriftEntries = [
  { id: 'only-file', kind: 'config_only' },
  { id: 'both', kind: 'changed', desiredEnabled: false, fields: ['logLevel', 'password'] },
  { id: 'only-saved', kind: 'snapshot_only', desiredEnabled: true },
];
