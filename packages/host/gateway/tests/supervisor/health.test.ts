import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import type { InstanceEndpointState } from '@zhin.js/http/bridge';
import { GatewayHealthView, type HealthSupervisorPort } from '../../src/supervisor/health.js';
import type { InstanceState, InstanceStatus } from '../../src/supervisor/instance-supervisor.js';
import type { InstanceMemoryStatus } from '../../src/supervisor/memory-trend.js';

const MB = 1024 * 1024;

class FakeSupervisor extends EventEmitter {
  state: InstanceState = 'running';
  extra: Partial<InstanceStatus> = {};
  status(): InstanceStatus {
    return { state: this.state, lastExitCode: null, lastExitSignal: null, recentRestarts: 0, ...this.extra };
  }
  setState(state: InstanceState): void {
    this.state = state;
    this.emit('state', this.status());
  }
}

function setup(offlineAfterMs?: number) {
  const supervisor = new FakeSupervisor();
  let now = Date.UTC(2026, 11, 21, 0, 0, 0);
  const view = new GatewayHealthView({
    supervisor: supervisor as unknown as HealthSupervisorPort,
    offlineAfterMs: () => offlineAfterMs,
    gatewayVersion: '9.9.9',
    now: () => now,
    gatewayUptimeMs: () => 5000,
  });
  return { supervisor, view, advance: (ms: number) => { now += ms; } };
}

const account = (id: string, online: boolean, extra: Partial<InstanceEndpointState> = {}): InstanceEndpointState => ({
  id, adapter: 'icqq', name: id, online, phase: online ? 'online' : 'reconnecting', ...extra,
});

describe('GatewayHealthView', () => {
  it('is ok while the instance runs and no account report arrived yet', () => {
    const { supervisor, view } = setup();
    supervisor.extra = { pid: 42, startedAt: Date.UTC(2026, 11, 20, 23, 0, 0), generation: 3 };
    const report = view.report();
    expect(report).toMatchObject({
      status: 'ok',
      problems: [],
      endpoints: null,
      offlineAfterMs: 120_000,
      gateway: { pid: process.pid, uptimeMs: 5000, version: '9.9.9' },
      instance: { state: 'running', ready: true, pid: 42, generation: 3, uptimeMs: 3_600_000, startedAt: '2026-12-20T23:00:00.000Z', recentRestarts: 0 },
    });
    expect(report.memory).toBeUndefined();
  });

  it('is down while the instance does not run, and drops the stale account report', () => {
    const { supervisor, view } = setup();
    supervisor.emit('endpoints', [account('a', true)]);
    supervisor.extra = {
      lastFailure: { reason: 'restart-storm', message: 'too many restarts', at: Date.UTC(2026, 11, 21), exitCode: 1, signal: null, logTail: ['secret line'] },
    };
    supervisor.setState('crashed');
    const report = view.report();
    expect(report.status).toBe('down');
    expect(report.problems).toEqual([{ code: 'instance_not_running', state: 'crashed' }]);
    expect(report.endpoints).toBeNull();
    expect(report.instance).toMatchObject({ state: 'crashed', ready: false, lastFailure: { reason: 'restart-storm', at: '2026-12-21T00:00:00.000Z' } });
    // Log lines stay out of the health report (they are read with `zhin logs`).
    expect(JSON.stringify(report)).not.toContain('secret line');
    // A report that arrives while not running is ignored.
    supervisor.emit('endpoints', [account('a', false)]);
    supervisor.setState('running');
    expect(view.report().endpoints).toBeNull();
  });

  it('counts an account as offline only after the gateway.alerts grace', () => {
    const { supervisor, view, advance } = setup(60_000);
    supervisor.emit('endpoints', [account('a', true), account('b', false, { error: 'network: reset' }), account('c', false, { stopped: true, phase: 'offline' })]);
    let report = view.report();
    expect(report.status).toBe('ok');
    expect(report.endpoints).toEqual([
      { id: 'a', adapter: 'icqq', name: 'a', online: true, phase: 'online', unhealthy: false },
      { id: 'b', adapter: 'icqq', name: 'b', online: false, phase: 'reconnecting', error: 'network: reset', offlineSince: '2026-12-21T00:00:00.000Z', unhealthy: false },
      { id: 'c', adapter: 'icqq', name: 'c', online: false, phase: 'offline', stopped: true, unhealthy: false },
    ]);
    advance(30_000);
    // A later report with the account still offline keeps the first time it was seen offline.
    supervisor.emit('endpoints', [account('a', true), account('b', false, { phase: 'awaiting_assist' }), account('c', false, { stopped: true })]);
    advance(30_000);
    report = view.report();
    expect(report.status).toBe('degraded');
    expect(report.problems).toEqual([{ code: 'endpoint_offline', endpoint: 'icqq/b' }]);
    expect(report.endpoints?.[1]).toMatchObject({ phase: 'awaiting_assist', offlineSince: '2026-12-21T00:00:00.000Z', unhealthy: true });
    // Back online: healthy again; offline again later starts a new grace.
    supervisor.emit('endpoints', [account('b', true)]);
    expect(view.report().status).toBe('ok');
    advance(1000);
    supervisor.emit('endpoints', [account('b', false)]);
    expect(view.report()).toMatchObject({ status: 'ok', endpoints: [{ offlineSince: '2026-12-21T00:01:01.000Z' }] });
  });

  it('starts a new grace after an instance restart', () => {
    const { supervisor, view, advance } = setup(60_000);
    supervisor.emit('endpoints', [account('b', false)]);
    advance(120_000);
    expect(view.report().status).toBe('degraded');
    supervisor.setState('backoff');
    supervisor.setState('running');
    supervisor.emit('endpoints', [account('b', false)]);
    expect(view.report().status).toBe('ok');
  });

  it('is degraded while the instance runs without a failed plugin', () => {
    const { supervisor, view } = setup();
    supervisor.extra = { quarantined: [{ instanceKey: 'bad', packageName: 'zhin.js-bad', stage: 'setup', error: 'boom', at: 0 }] };
    expect(view.report()).toMatchObject({ status: 'degraded', problems: [{ code: 'plugin_quarantined', plugin: 'bad' }] });
  });

  it('reports memory and is degraded while the gateway.memoryAlert alert is raised', () => {
    const { supervisor, view } = setup();
    const memory: InstanceMemoryStatus = {
      latest: { rss: 300 * MB, heapUsed: 100 * MB, heapTotal: 150 * MB, external: 0, arrayBuffers: 0, at: 0 },
      peakRss: 320 * MB, rssGrowth: 0, windowMs: 0, samples: [], alertThresholdBytes: 256 * MB,
    };
    supervisor.extra = { memory };
    expect(view.report()).toMatchObject({ status: 'ok', memory: { rss: 300 * MB, heapUsed: 100 * MB, peakRss: 320 * MB, thresholdBytes: 256 * MB, alert: false } });
    supervisor.extra = { memory: { ...memory, alert: { thresholdBytes: 256 * MB, rss: 300 * MB, since: 0 } } };
    expect(view.report()).toMatchObject({ status: 'degraded', problems: [{ code: 'memory_high' }], memory: { alert: true } });
    // Not running: no memory section and no memory problem.
    supervisor.setState('stopped');
    expect(view.report()).toMatchObject({ status: 'down', problems: [{ code: 'instance_not_running', state: 'stopped' }] });
    expect(view.report().memory).toBeUndefined();
  });

  it('stops listening once disposed', () => {
    const { supervisor, view } = setup();
    view.dispose();
    expect(supervisor.listenerCount('state') + supervisor.listenerCount('endpoints')).toBe(0);
  });
});
