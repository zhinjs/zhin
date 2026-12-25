import { EventEmitter } from 'node:events';
import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AlertSendPayload, InstanceEndpointState } from '@zhin.js/http/bridge';
import { parseGatewayAlertSettings, type GatewayAlertSettings } from '../../src/supervisor/alerts/settings.js';
import { alertText, deliverAlert, receiverError, webhookRequest, type AlertFetch, type GatewayAlert } from '../../src/supervisor/alerts/channels.js';
import { GatewayAlertMonitor, type AlertSupervisorPort } from '../../src/supervisor/alerts/monitor.js';
import type { InstanceAlertSendResult, InstanceFailure, InstanceStatus } from '../../src/supervisor/instance-supervisor.js';

function settings(block: unknown): { parsed: GatewayAlertSettings | undefined; warnings: string[] } {
  const warnings: string[] = [];
  const parsed = parseGatewayAlertSettings(block, (key, hint) => { warnings.push(`${key}: ${hint}`); });
  return { parsed, warnings };
}

const sample: GatewayAlert = Object.freeze({
  kind: 'instance.crashed', event: 'crash', level: 'critical', project: '客户A', host: 'vps-1',
  title: '实例多次崩溃', lines: ['原因：进程异常退出'], at: Date.UTC(2026, 11, 20, 4, 0, 0), details: { failures: 3 },
});

describe('parseGatewayAlertSettings', () => {
  it('is off without a block or without a usable channel', () => {
    expect(settings(undefined).parsed).toBeUndefined();
    expect(settings({ channels: [] }).parsed).toBeUndefined();
    expect(settings({ enabled: false, channels: [{ type: 'webhook', url: 'https://example.com/hook' }] }).parsed).toBeUndefined();
    // An unset ${ENV} expands to an empty URL: skipped with a warning that never shows the URL.
    const empty = settings({ channels: [{ type: 'webhook', url: '' }] });
    expect(empty.parsed).toBeUndefined();
    expect(empty.warnings.join('\n')).toContain('gateway.alerts.channels[0].url');
  });

  it('reads channels, events and timings with defaults', () => {
    const { parsed, warnings } = settings({
      name: '客户A',
      events: ['crash', 'offline'],
      offlineAfter: 60,
      channels: [
        { type: 'webhook', url: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=abc', format: 'wecom' },
        { type: 'bot', adapter: 'icqq', endpoint: 123456, to: 10001 },
        { type: 'webhook', url: 'ftp://example.com', format: 'json' },
        { type: 'email' },
      ],
    });
    expect(warnings).toHaveLength(2);
    expect(parsed).toMatchObject({
      name: '客户A', offlineAfterMs: 60_000, downAfterMs: 300_000, cooldownMs: 600_000, logLines: 5,
      channels: [
        { type: 'webhook', format: 'wecom' },
        { type: 'bot', adapter: 'icqq', endpoint: '123456', kind: 'private', to: '10001' },
      ],
    });
    expect([...parsed!.events]).toEqual(['crash', 'offline']);
  });

  it('skips a channel whose header value has a line break', () => {
    const { parsed, warnings } = settings({ channels: [{ type: 'webhook', url: 'https://example.com', headers: { Authorization: 'Bearer abc\r' } }] });
    expect(parsed).toBeUndefined();
    expect(warnings.join('\n')).not.toContain('abc');
  });

  it('keeps defaults for invalid timings', () => {
    const { parsed, warnings } = settings({ offlineAfter: 1, cooldown: -1, logLines: 99, channels: [{ type: 'webhook', url: 'https://example.com' }] });
    expect(parsed).toMatchObject({ offlineAfterMs: 120_000, cooldownMs: 600_000, logLines: 5 });
    expect(warnings).toHaveLength(3);
  });
});

describe('alert channels', () => {
  it('shapes the body for each receiver', () => {
    const channel = { type: 'webhook' as const, url: 'https://example.com/hook', format: 'wecom' as const };
    expect(webhookRequest(channel, sample).body).toEqual({ msgtype: 'text', text: { content: alertText(sample) } });
    expect(webhookRequest({ ...channel, format: 'feishu' }, sample).body).toEqual({ msg_type: 'text', content: { text: alertText(sample) } });
    expect(webhookRequest({ ...channel, format: 'bark' }, sample).body).toMatchObject({ title: '【zhin 告警】客户A：实例多次崩溃', level: 'timeSensitive' });
    expect(webhookRequest({ ...channel, format: 'json' }, sample).body).toMatchObject({ kind: 'instance.crashed', project: '客户A', details: { failures: 3 } });
    expect(alertText(sample)).toContain('主机：vps-1');
  });

  it('signs DingTalk and Feishu requests with the secret', () => {
    const now = 1_700_000_000_123;
    const ding = webhookRequest({ type: 'webhook', url: 'https://oapi.dingtalk.com/robot/send?access_token=t', format: 'dingtalk', secret: 's3' }, sample, now);
    const url = new URL(ding.url);
    expect(url.searchParams.get('access_token')).toBe('t');
    expect(url.searchParams.get('timestamp')).toBe(String(now));
    expect(url.searchParams.get('sign')).toBe(createHmac('sha256', 's3').update(`${now}\ns3`).digest('base64'));
    const feishu = webhookRequest({ type: 'webhook', url: 'https://open.feishu.cn/hook', format: 'feishu', secret: 's3' }, sample, now).body as Record<string, unknown>;
    expect(feishu.timestamp).toBe('1700000000');
    expect(feishu.sign).toBe(createHmac('sha256', '1700000000\ns3').update('').digest('base64'));
  });

  it('reads receiver errors that come back with HTTP 200', () => {
    expect(receiverError('wecom', '{"errcode":93000,"errmsg":"invalid webhook url"}')).toBe('errcode 93000: invalid webhook url');
    expect(receiverError('wecom', '{"errcode":0,"errmsg":"ok"}')).toBeUndefined();
    expect(receiverError('feishu', '{"code":19021,"msg":"sign match fail"}')).toBe('code 19021: sign match fail');
    expect(receiverError('bark', '{"code":200,"message":"success"}')).toBeUndefined();
    expect(receiverError('json', '{"code":1}')).toBeUndefined();
  });

  it('reports every channel without throwing and never shows a URL', async () => {
    const fetch: AlertFetch = vi.fn(async (url: string) => {
      if (url.includes('down')) throw new Error('connect ECONNREFUSED');
      return { ok: true, status: 200, text: async () => '{"errcode":0}' };
    });
    const results = await deliverAlert([
      { type: 'webhook', url: 'https://example.com/ok?key=secret', format: 'wecom' },
      { type: 'webhook', url: 'https://down.example.com/?key=secret', format: 'json' },
      { type: 'bot', adapter: 'icqq', endpoint: 'main', kind: 'private', to: '1' },
    ], sample, { fetch, sendThroughInstance: async () => ({ outcome: 'unsupported' }) });
    expect(results.map((result) => result.ok)).toEqual([true, false, false]);
    expect(JSON.stringify(results)).not.toContain('secret');
    expect(results[2]?.error).toContain('instance is not running');
  });
});

class FakeSupervisor extends EventEmitter {
  state: InstanceStatus['state'] = 'stopped';
  readonly sent: AlertSendPayload[] = [];
  async sendAlert(request: AlertSendPayload): Promise<InstanceAlertSendResult> {
    this.sent.push(request);
    return { outcome: 'sent' };
  }
  setState(state: InstanceStatus['state']): void {
    this.state = state;
    this.emit('state', { state, lastExitCode: null, lastExitSignal: null, recentRestarts: 0 } satisfies InstanceStatus);
  }
}

const failure = (message = 'Instance exited unexpectedly (code 1)'): InstanceFailure => ({
  reason: 'exit', message, at: 0, exitCode: 1, signal: null, logTail: ['line 1', 'Error: boom'],
});

const account = (online: boolean, extra: Partial<InstanceEndpointState> = {}): InstanceEndpointState => ({
  id: 'icqq\0main', adapter: 'icqq', name: 'main', online, phase: online ? 'online' : 'reconnecting', ...extra,
});

describe('GatewayAlertMonitor', () => {
  let supervisor: FakeSupervisor;
  let bodies: Record<string, unknown>[];
  let monitor: GatewayAlertMonitor;

  const create = (block: Record<string, unknown> = {}): void => {
    const parsed = parseGatewayAlertSettings({ channels: [{ type: 'webhook', url: 'https://example.com/hook' }], ...block }, () => undefined);
    monitor = new GatewayAlertMonitor({
      supervisor: supervisor as unknown as AlertSupervisorPort,
      projectName: 'demo',
      host: 'vps-1',
      settings: parsed,
      fetch: async (_url, init) => {
        bodies.push(JSON.parse(init.body) as Record<string, unknown>);
        return { ok: true, status: 200, text: async () => '' };
      },
    });
  };
  const kinds = (): unknown[] => bodies.map((body) => body.kind);

  beforeEach(() => {
    vi.useFakeTimers();
    supervisor = new FakeSupervisor();
    bodies = [];
  });
  afterEach(() => {
    monitor?.dispose();
    vi.useRealTimers();
  });

  it('reports a crash the gateway recovered from once the instance is back', async () => {
    create();
    supervisor.setState('running');
    supervisor.emit('failure', failure());
    supervisor.setState('backoff');
    supervisor.setState('starting');
    supervisor.setState('running');
    await vi.runOnlyPendingTimersAsync();
    expect(kinds()).toEqual(['instance.crash']);
    expect(bodies[0]?.text).toContain('Error: boom');
    // A second crash within the cooldown is folded into the next alert.
    supervisor.emit('failure', failure());
    supervisor.setState('running');
    await vi.runOnlyPendingTimersAsync();
    expect(kinds()).toEqual(['instance.crash']);
    vi.setSystemTime(Date.now() + 11 * 60_000);
    supervisor.emit('failure', failure());
    supervisor.setState('running');
    await vi.runOnlyPendingTimersAsync();
    expect(kinds()).toEqual(['instance.crash', 'instance.crash']);
    expect(bodies[1]?.details).toMatchObject({ failures: 2 });
  });

  it('reports a crash storm at once and the recovery after it', async () => {
    create();
    supervisor.setState('running');
    supervisor.emit('failure', failure());
    supervisor.setState('crashed');
    await vi.advanceTimersByTimeAsync(0);
    expect(kinds()).toEqual(['instance.crashed']);
    expect(bodies[0]?.level).toBe('critical');
    supervisor.setState('starting');
    supervisor.setState('running');
    await vi.advanceTimersByTimeAsync(0);
    expect(kinds()).toEqual(['instance.crashed', 'instance.recovered']);
  });

  it('reports an instance that does not come back within downAfter', async () => {
    create({ downAfter: 60 });
    supervisor.setState('running');
    supervisor.emit('failure', failure());
    supervisor.setState('backoff');
    await vi.advanceTimersByTimeAsync(59_000);
    expect(kinds()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(kinds()).toEqual(['instance.down']);
    supervisor.emit('failure', failure());
    supervisor.setState('crashed');
    supervisor.emit('failure', failure());
    supervisor.setState('crashed');
    await vi.advanceTimersByTimeAsync(0);
    // The gateway gave up: said once, never twice for the same outage.
    expect(kinds()).toEqual(['instance.down', 'instance.crashed']);
  });

  it('never reports a requested stop', async () => {
    create();
    supervisor.setState('running');
    supervisor.setState('stopping');
    supervisor.setState('stopped');
    await vi.runAllTimersAsync();
    expect(kinds()).toEqual([]);
  });

  it('reports an account that stays offline and its return', async () => {
    create({ offlineAfter: 30 });
    supervisor.setState('running');
    supervisor.emit('endpoints', [account(true)]);
    supervisor.emit('endpoints', [account(false, { error: 'network: socket closed' })]);
    await vi.advanceTimersByTimeAsync(20_000);
    // Back before offlineAfter: a short reconnect is not an outage.
    supervisor.emit('endpoints', [account(true)]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(kinds()).toEqual([]);
    supervisor.emit('endpoints', [account(false, { phase: 'awaiting_assist' })]);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(kinds()).toEqual(['endpoint.offline']);
    expect(bodies[0]?.text).toContain('icqq/main');
    expect(bodies[0]?.text).toContain('扫码');
    supervisor.emit('endpoints', [account(true)]);
    await vi.advanceTimersByTimeAsync(0);
    expect(kinds()).toEqual(['endpoint.offline', 'endpoint.recovered']);
  });

  it('ignores accounts while the instance is not running and accounts stopped on purpose', async () => {
    create({ offlineAfter: 10 });
    supervisor.setState('running');
    supervisor.emit('endpoints', [account(false)]);
    supervisor.setState('stopping');
    await vi.advanceTimersByTimeAsync(30_000);
    supervisor.setState('running');
    supervisor.emit('endpoints', [account(false, { stopped: true, phase: 'offline' })]);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(kinds()).toEqual([]);
  });

  it('sends only subscribed events and stops on dispose', async () => {
    create({ events: ['offline'] });
    supervisor.setState('running');
    supervisor.emit('failure', failure());
    supervisor.setState('crashed');
    await vi.advanceTimersByTimeAsync(0);
    expect(kinds()).toEqual([]);
    monitor.dispose();
    supervisor.setState('running');
    supervisor.emit('endpoints', [account(false)]);
    await vi.runAllTimersAsync();
    expect(kinds()).toEqual([]);
  });

  it('reports the stop of automatic restarts after a down alert, and recovery after zhin restart', async () => {
    create({ downAfter: 60 });
    supervisor.setState('running');
    supervisor.emit('failure', failure());
    supervisor.setState('backoff');
    await vi.advanceTimersByTimeAsync(60_000);
    supervisor.emit('failure', failure());
    supervisor.emit('failure', { ...failure('storm'), reason: 'restart-storm' });
    supervisor.setState('crashed');
    await vi.advanceTimersByTimeAsync(0);
    expect(kinds()).toEqual(['instance.down', 'instance.crashed']);
    // The storm's second `failure` does not count the same exit twice.
    expect(bodies[1]?.details).toMatchObject({ failures: 2 });
    // `zhin restart`: stop (crashed → stopped), then start.
    supervisor.setState('stopped');
    supervisor.setState('starting');
    supervisor.setState('running');
    await vi.advanceTimersByTimeAsync(0);
    expect(kinds()).toEqual(['instance.down', 'instance.crashed', 'instance.recovered']);
  });

  it('sends no recovery for an outage that was not reported', async () => {
    create({ events: ['offline', 'recovery'] });
    supervisor.setState('running');
    supervisor.emit('failure', failure());
    supervisor.setState('crashed');
    supervisor.setState('running');
    await vi.runOnlyPendingTimersAsync();
    expect(kinds()).toEqual([]);
  });

  it('reports a plugin the instance started without, once per cooldown', async () => {
    create();
    supervisor.setState('running');
    const plugin = { instanceKey: 'bad', packageName: 'zhin.js-bad', stage: 'setup', error: 'boom', at: 0 };
    // Rolled back by a package operation right after the start: nothing to report.
    supervisor.emit('quarantine', [plugin]);
    supervisor.setState('stopping');
    supervisor.setState('running');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(kinds()).toEqual([]);
    supervisor.emit('quarantine', [plugin]);
    await vi.advanceTimersByTimeAsync(10_000);
    supervisor.emit('quarantine', [plugin, { ...plugin, instanceKey: 'worse' }]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(kinds()).toEqual(['plugin.quarantined', 'plugin.quarantined']);
    expect(JSON.stringify(bodies[0])).toContain('zhin disable bad');
  });

  it('reports memory recovery only when RSS really dropped while running', async () => {
    create();
    supervisor.setState('running');
    const alert = { rss: 900 * 1024 * 1024, thresholdBytes: 800 * 1024 * 1024, since: 0, at: 0 };
    supervisor.emit('memory-alert', alert);
    // Threshold removed while RSS is still high: nothing dropped.
    supervisor.emit('memory-alert-cleared', { alert, rss: alert.rss });
    vi.setSystemTime(Date.now() + 11 * 60_000);
    supervisor.emit('memory-alert', alert);
    // The process exited: the crash reports it, not "memory dropped".
    supervisor.setState('backoff');
    supervisor.emit('memory-alert-cleared', { alert, rss: 600 * 1024 * 1024 });
    supervisor.setState('running');
    vi.setSystemTime(Date.now() + 11 * 60_000);
    supervisor.emit('memory-alert', alert);
    supervisor.emit('memory-alert-cleared', { alert, rss: 600 * 1024 * 1024 });
    await vi.advanceTimersByTimeAsync(0);
    expect(kinds()).toEqual(['memory.high', 'memory.high', 'memory.high', 'memory.recovered']);
  });

  it('reports an account that drops again within the cooldown once the cooldown ends', async () => {
    create({ offlineAfter: 30, cooldown: 600 });
    supervisor.setState('running');
    supervisor.emit('endpoints', [account(false)]);
    await vi.advanceTimersByTimeAsync(30_000);
    supervisor.emit('endpoints', [account(true)]);
    supervisor.emit('endpoints', [account(false)]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(kinds()).toEqual(['endpoint.offline', 'endpoint.recovered']);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(kinds()).toEqual(['endpoint.offline', 'endpoint.recovered', 'endpoint.offline']);
  });

  it('watches accounts already offline when alerts are turned on', async () => {
    monitor = new GatewayAlertMonitor({
      supervisor: supervisor as unknown as AlertSupervisorPort, projectName: 'demo',
      fetch: async (_url, init) => { bodies.push(JSON.parse(init.body) as Record<string, unknown>); return { ok: true, status: 200, text: async () => '' }; },
    });
    supervisor.setState('running');
    supervisor.emit('endpoints', [account(false)]);
    monitor.setSettings(parseGatewayAlertSettings({ offlineAfter: 10, channels: [{ type: 'webhook', url: 'https://example.com/hook' }] }, () => undefined));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(kinds()).toEqual(['endpoint.offline']);
  });

  it('delivers bot channels through the instance and answers a test', async () => {
    const parsed = parseGatewayAlertSettings({ channels: [{ type: 'bot', adapter: 'telegram', endpoint: 'ops', to: '42' }] }, () => undefined);
    monitor = new GatewayAlertMonitor({ supervisor: supervisor as unknown as AlertSupervisorPort, projectName: 'demo', settings: parsed });
    const results = await monitor.test();
    expect(results).toEqual([{ channel: 'bot#1 (telegram/ops → private:42)', ok: true }]);
    expect(supervisor.sent[0]).toMatchObject({ adapter: 'telegram', endpoint: 'ops', kind: 'private', to: '42' });
    expect(supervisor.sent[0]?.text).toContain('告警渠道测试');
  });
});
