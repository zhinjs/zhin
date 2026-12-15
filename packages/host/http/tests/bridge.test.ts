import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import {
  INSTANCE_BRIDGE_PROTOCOL_VERSION,
  INSTANCE_CHILD_ENV,
  openInstanceControlChannel,
  parseGatewayMessage,
  parseInstanceMessage,
  type InstanceIpcPort,
} from '../src/bridge/index.js';
import { InboundBody } from '../src/bridge/flow.js';

class FakePort extends EventEmitter {
  readonly sent: unknown[] = [];
  connected = true;
  unrefCalls = 0;
  refCalls = 0;
  readonly channel = { unref: () => { this.unrefCalls += 1; }, ref: () => { this.refCalls += 1; } };
  send(message: unknown, callback?: (error: Error | null) => void): boolean {
    this.sent.push(message);
    callback?.(null);
    return true;
  }
}

describe('bridge protocol', () => {
  it('accepts well-formed instance messages and rejects malformed ones', () => {
    expect(parseInstanceMessage({ type: 'ready', payload: { version: 1, pid: 3, generation: 2 } })).toBeDefined();
    expect(parseInstanceMessage({ type: 'restart-request', payload: { reason: 'console' } })).toBeDefined();
    for (const bad of [
      null, 'ready', [], { type: 'ready' }, { type: 'ready', payload: { version: '1', pid: 3 } },
      { type: 'ready', payload: { version: 1 } }, { type: 'ready', payload: { version: 1, pid: 3, generation: -1 } },
      { type: 'restart-request', payload: {} }, { type: 'unknown', payload: {} },
      { type: 'restart-request', id: 4, payload: { reason: 'x' } },
    ]) expect(parseInstanceMessage(bad), JSON.stringify(bad)).toBeUndefined();
  });

  it('accepts well-formed gateway messages and rejects malformed ones', () => {
    expect(parseGatewayMessage({ type: 'shutdown', payload: { reason: 'stop', budgetMs: 5000 } })).toBeDefined();
    for (const bad of [
      { type: 'shutdown', payload: { reason: 'stop' } },
      { type: 'shutdown', payload: { reason: 'stop', budgetMs: -1 } },
      { type: 'shutdown', payload: { reason: 'stop', budgetMs: Number.NaN } },
      { type: 'ready', payload: { version: 1, pid: 1 } },
    ]) expect(parseGatewayMessage(bad), JSON.stringify(bad)).toBeUndefined();
  });

  it('validates the additive plugins.apply messages and ready.features (zhinjs/zhin#1250)', () => {
    expect(parseInstanceMessage({ type: 'ready', payload: { version: 3, pid: 1, features: ['plugins.apply'] } })).toBeDefined();
    expect(parseGatewayMessage({ type: 'plugins.apply', id: 'a', payload: { instanceKey: 'game', enabled: false, revision: 'r1' } })).toBeDefined();
    expect(parseInstanceMessage({ type: 'plugins.apply.result', id: 'a', payload: { outcome: 'applied', generation: 4 } })).toBeDefined();
    expect(parseInstanceMessage({ type: 'plugins.apply.result', id: 'a', payload: { outcome: 'restart-required', reasons: ['host-update-unavailable'] } })).toBeDefined();
    for (const bad of [
      { type: 'ready', payload: { version: 3, pid: 1, features: 'plugins.apply' } },
      { type: 'ready', payload: { version: 3, pid: 1, features: [1] } },
      { type: 'plugins.apply.result', payload: { outcome: 'applied' } },
      { type: 'plugins.apply.result', id: 'a', payload: { outcome: 'maybe' } },
      { type: 'plugins.apply.result', id: 'a', payload: { outcome: 'failed', message: 3 } },
    ]) expect(parseInstanceMessage(bad), JSON.stringify(bad)).toBeUndefined();
    for (const bad of [
      { type: 'plugins.apply', payload: { instanceKey: 'game', enabled: false, revision: 'r' } },
      { type: 'plugins.apply', id: 'a', payload: { instanceKey: 'Root/Game', enabled: false, revision: 'r' } },
      { type: 'plugins.apply', id: 'a', payload: { instanceKey: 'game', enabled: 'no', revision: 'r' } },
      { type: 'plugins.apply', id: 'a', payload: { instanceKey: 'game', enabled: true } },
    ]) expect(parseGatewayMessage(bad), JSON.stringify(bad)).toBeUndefined();
  });
});

/** Environment the gateway gives its instance child. */
const CHILD_ENV = { [INSTANCE_CHILD_ENV]: String(INSTANCE_BRIDGE_PROTOCOL_VERSION) };

describe('openInstanceControlChannel', () => {
  it('is absent without an IPC channel', () => {
    const port = new FakePort() as unknown as InstanceIpcPort & { send?: unknown };
    (port as { send?: unknown }).send = undefined;
    expect(openInstanceControlChannel(port, 1, CHILD_ENV)).toBeUndefined();
  });

  it('is absent when another parent opened the IPC channel (no gateway marker)', () => {
    // Regression: inside a test runner's fork worker the instance mistook the runner's IPC
    // channel for the gateway, unref'd it, sent control messages to it and exited the worker.
    const port = new FakePort();
    expect(openInstanceControlChannel(port, 1, {})).toBeUndefined();
    expect(port.unrefCalls).toBe(0);
    expect(port.listenerCount('message')).toBe(0);
  });

  it('sends ready with the protocol version and restart-request, and unrefs the channel', () => {
    const port = new FakePort();
    const channel = openInstanceControlChannel(port, 42, CHILD_ENV)!;
    expect(port.unrefCalls).toBe(1);
    channel.ready({ generation: 7 });
    channel.requestRestart('console');
    expect(port.sent).toEqual([
      { type: 'ready', payload: { version: INSTANCE_BRIDGE_PROTOCOL_VERSION, pid: 42, generation: 7 } },
      { type: 'restart-request', payload: { reason: 'console' } },
    ]);
  });

  it('sends a memory sample every interval after ready and stops on close (#1250)', () => {
    vi.useFakeTimers();
    try {
      const port = new FakePort();
      const usage = { rss: 300, heapUsed: 100, heapTotal: 200, external: 5, arrayBuffers: 1 } as NodeJS.MemoryUsage;
      const channel = openInstanceControlChannel(port, 42, CHILD_ENV, { memorySampleIntervalMs: 1_000, memoryUsage: () => usage, now: () => 7 })!;
      vi.advanceTimersByTime(5_000);
      expect(port.sent).toEqual([]); // nothing before ready
      channel.ready();
      vi.advanceTimersByTime(2_500);
      const samples = port.sent.filter((message) => (message as { type: string }).type === 'memory');
      expect(samples).toEqual([
        { type: 'memory', payload: { rss: 300, heapUsed: 100, heapTotal: 200, external: 5, arrayBuffers: 1, at: 7 } },
        { type: 'memory', payload: { rss: 300, heapUsed: 100, heapTotal: 200, external: 5, arrayBuffers: 1, at: 7 } },
      ]);
      expect(parseInstanceMessage(samples[0])).toEqual(samples[0]);
      expect(parseInstanceMessage({ type: 'memory', payload: { ...usage, rss: -1, at: 7 } })).toBeUndefined();
      channel.close();
      vi.advanceTimersByTime(5_000);
      expect(port.sent.filter((message) => (message as { type: string }).type === 'memory')).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('delivers valid shutdown messages and ignores garbage', () => {
    const port = new FakePort();
    const channel = openInstanceControlChannel(port, 1, CHILD_ENV)!;
    const received: unknown[] = [];
    channel.onShutdown((payload) => { received.push(payload); });
    port.emit('message', { type: 'shutdown', payload: { reason: 'stop', budgetMs: 10 } });
    port.emit('message', { type: 'shutdown', payload: {} });
    port.emit('message', 'noise');
    expect(received).toEqual([{ reason: 'stop', budgetMs: 10 }]);
  });

  it('reports disconnect and stops sending afterwards; close detaches listeners', () => {
    const port = new FakePort();
    const channel = openInstanceControlChannel(port, 1, CHILD_ENV)!;
    let disconnected = 0;
    channel.onDisconnect(() => { disconnected += 1; });
    port.emit('disconnect');
    expect(disconnected).toBe(1);
    expect(channel.connected).toBe(false);
    channel.requestRestart('x');
    expect(port.sent).toEqual([]);
    channel.close();
    expect(port.listenerCount('message')).toBe(0);
    expect(port.listenerCount('disconnect')).toBe(0);
  });

  it('holds the process alive while a hold is open and unrefs again at zero', () => {
    const port = new FakePort();
    const channel = openInstanceControlChannel(port, 1, CHILD_ENV)!;
    expect(port.unrefCalls).toBe(1);
    const first = channel.hold();
    const second = channel.hold();
    expect(port.refCalls).toBe(1);
    first();
    first();
    expect(port.unrefCalls).toBe(1);
    second();
    expect(port.unrefCalls).toBe(2);
    channel.hold();
    channel.close();
    expect(port.unrefCalls).toBe(3);
  });
});

describe('InboundBody', () => {
  it('wakes a pending pull() on cancel() without touching the cancelled controller', async () => {
    const cancel = vi.fn();
    const grant = vi.fn();
    const body = new InboundBody({ window: 1024, grant, cancel });
    const reader = body.stream.getReader();

    // Start a read that suspends inside pull() waiting for data.
    const pendingRead = reader.read();
    await Promise.resolve();

    await reader.cancel('client-gone');
    const result = await pendingRead;
    expect(result.done).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalledWith('client-gone');
    expect(body.settled).toBe(true);
  });
});
