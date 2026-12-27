import { describe, expect, it } from 'vitest';
import { MAX_ALERT_TEXT_LENGTH, MAX_QUARANTINE_ERROR_LENGTH, parseGatewayMessage, parseInstanceMessage } from '../src/bridge/protocol.js';

describe('gateway.alerts bridge messages', () => {
  it('validates endpoints reports from the instance', () => {
    const endpoint = { id: 'icqq\u0000main', adapter: 'icqq', name: 'main', online: false, phase: 'retrying', error: 'auth: expired' };
    expect(parseInstanceMessage({ type: 'endpoints', payload: { endpoints: [endpoint] } })).toMatchObject({ type: 'endpoints' });
    expect(parseInstanceMessage({ type: 'endpoints', payload: { endpoints: [{ ...endpoint, online: 'no' }] } })).toBeUndefined();
    expect(parseInstanceMessage({ type: 'endpoints', payload: { endpoints: 'all' } })).toBeUndefined();
  });

  it('validates quarantine reports from the instance', () => {
    const plugin = { instanceKey: 'bad', packageName: 'zhin.js-bad', stage: 'setup', error: 'boom', at: 1 };
    expect(parseInstanceMessage({ type: 'quarantine', payload: { plugins: [plugin] } })).toMatchObject({ type: 'quarantine' });
    expect(parseInstanceMessage({ type: 'quarantine', payload: { plugins: [] } })).toMatchObject({ type: 'quarantine' });
    expect(parseInstanceMessage({ type: 'quarantine', payload: { plugins: [{ ...plugin, at: 'now' }] } })).toBeUndefined();
    expect(parseInstanceMessage({ type: 'quarantine', payload: { plugins: [{ ...plugin, error: 'x'.repeat(MAX_QUARANTINE_ERROR_LENGTH + 1) }] } })).toBeUndefined();
  });

  it('validates alert.send and its result', () => {
    const payload = { adapter: 'icqq', endpoint: 'ops', kind: 'private', to: '10001', text: 'down' };
    expect(parseGatewayMessage({ type: 'alert.send', id: 'a1', payload })).toMatchObject({ type: 'alert.send', id: 'a1' });
    // Requests are streams: an id is required.
    expect(parseGatewayMessage({ type: 'alert.send', payload })).toBeUndefined();
    expect(parseGatewayMessage({ type: 'alert.send', id: 'a1', payload: { ...payload, kind: 'room' } })).toBeUndefined();
    expect(parseGatewayMessage({ type: 'alert.send', id: 'a1', payload: { ...payload, to: '' } })).toBeUndefined();
    expect(parseGatewayMessage({ type: 'alert.send', id: 'a1', payload: { ...payload, text: 'x'.repeat(MAX_ALERT_TEXT_LENGTH + 1) } })).toBeUndefined();
    expect(parseInstanceMessage({ type: 'alert.send.result', id: 'a1', payload: { outcome: 'sent' } })).toMatchObject({ type: 'alert.send.result' });
    expect(parseInstanceMessage({ type: 'alert.send.result', id: 'a1', payload: { outcome: 'maybe' } })).toBeUndefined();
  });
});
