import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isUntrustedContent } from '@zhin.js/core';
import type { GatewayToInstanceMessage, InstanceToGatewayMessage } from '@zhin.js/host-http/bridge';
import {
  ALERT_SEND_FEATURE,
  endpointState,
  installAlertSendChannel,
  startEndpointStateReporter,
  type AlertEndpointRow,
} from '../../src/instance/gateway-alert-channel.js';

function channel() {
  const listeners = new Set<(message: GatewayToInstanceMessage) => void>();
  const sent: InstanceToGatewayMessage[] = [];
  return {
    sent,
    deliver(message: GatewayToInstanceMessage) { for (const listener of listeners) listener(message); },
    onMessage(listener: (message: GatewayToInstanceMessage) => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    send(message: InstanceToGatewayMessage) { sent.push(message); },
  };
}

const row = (status: 'online' | 'offline', extra: Partial<AlertEndpointRow> = {}): AlertEndpointRow => ({
  id: 'icqq\0main', name: 'main', adapter: 'icqq', status, phase: status === 'online' ? 'online' : 'retrying', ...extra,
});

describe('gateway alert channel (instance side)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('reports account state after ready and only when it changes', () => {
    const port = channel();
    let rows: AlertEndpointRow[] = [row('online')];
    const stop = startEndpointStateReporter({ channel: port, endpoints: () => rows, intervalMs: 1_000 });
    expect(port.sent).toEqual([{ type: 'endpoints', payload: { endpoints: [{ id: 'icqq\0main', adapter: 'icqq', name: 'main', online: true, phase: 'online' }] } }]);
    vi.advanceTimersByTime(3_000);
    expect(port.sent).toHaveLength(1);
    rows = [row('offline', { lastError: { category: 'auth', message: 'token expired' } })];
    vi.advanceTimersByTime(1_000);
    expect(port.sent).toHaveLength(2);
    expect(port.sent[1]).toMatchObject({ payload: { endpoints: [{ online: false, phase: 'retrying', error: 'auth: token expired' }] } });
    stop();
    rows = [row('online')];
    vi.advanceTimersByTime(5_000);
    expect(port.sent).toHaveLength(2);
  });

  it('marks accounts stopped on purpose and skips rounds that cannot be read', () => {
    expect(endpointState(row('offline', { transportState: 'stopped', phase: 'offline' }))).toMatchObject({ stopped: true });
    const port = channel();
    const stop = startEndpointStateReporter({ channel: port, endpoints: () => { throw new Error('not ready'); } });
    expect(port.sent).toEqual([]);
    stop();
  });

  it('answers alert.send through the outbound send port with literal text', async () => {
    const port = channel();
    const send = vi.fn(async () => ({ messageId: '1' }));
    installAlertSendChannel({ channel: port, send });
    port.deliver({ type: 'alert.send', id: 'a1', payload: { adapter: 'icqq', endpoint: 'ops', kind: 'private', to: '10001', text: 'down ${process.cwd}' } });
    await vi.waitFor(() => expect(port.sent).toHaveLength(1));
    expect(port.sent[0]).toEqual({ type: 'alert.send.result', id: 'a1', payload: { outcome: 'sent' } });
    const input = send.mock.calls[0]![0] as { adapter: string; endpointKey: string; conversation: unknown; content: unknown };
    expect(input).toMatchObject({ adapter: 'icqq', endpointKey: 'ops', conversation: { kind: 'private', id: '10001' } });
    // Untrusted content is never template-compiled, so `${…}` in log lines stays literal.
    expect(isUntrustedContent(input.content)).toBe(true);
    send.mockRejectedValueOnce(new Error('endpoint not found'));
    port.deliver({ type: 'alert.send', id: 'a2', payload: { adapter: 'icqq', endpoint: 'x', kind: 'group', to: '1', text: 't' } });
    await vi.waitFor(() => expect(port.sent).toHaveLength(2));
    expect(port.sent[1]).toEqual({ type: 'alert.send.result', id: 'a2', payload: { outcome: 'failed', message: 'endpoint not found' } });
    expect(ALERT_SEND_FEATURE).toBe('alert.send');
  });
});
