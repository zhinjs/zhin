import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GATEWAY_RPC } from '@zhin.js/console-protocol';
import { createGatewayRpcDispatcher, type GatewayRpcInstance } from '../../src/packages/index.js';
import { InstanceLogCollector, type InstanceLogLine } from '../../src/supervisor/instance-logs.js';
import { testUser } from '../utils/console-users.js';

// #1250 log-masking-never-applied: the gateway masks every instance line it captures, so neither
// `.zhin/logs/instance.log` nor `gateway.instance.logs` (status.view) shows a logged secret.
const SECRETS = ['tok-1234567890', 'shh-appsecret-9', 'Zm9vOmJhcg==', 'abcdef.ghijkl', 'q-key-777', 'sig-0042'];

const RAW_LINES = [
  '[2026-11-05 09:08:07.006][INFO] [qq] login {"token":"tok-1234567890","appSecret":"shh-appsecret-9"}',
  '[2026-11-05 09:08:07.007][DEBUG] [http] GET /api Authorization: Basic Zm9vOmJhcg==',
  '[2026-11-05 09:08:07.008][DEBUG] [http] header Authorization: Bearer abcdef.ghijkl',
  '[2026-11-05 09:08:07.009][INFO] [wx] callback https://api.example.com/cb?key=q-key-777&sign=sig-0042&page=2',
  '[2026-11-05 09:08:07.010][INFO] [zoo] monkey: banana42 counted 3 apples',
];

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'zhin-instance-logs-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

function expectMasked(text: string): void {
  for (const secret of SECRETS) expect(text).not.toContain(secret);
  expect(text).toContain('"token":"[redacted]"');
  expect(text).toContain('"appSecret":"[redacted]"');
  expect(text).toContain('Authorization: Basic [redacted]');
  expect(text).toContain('Authorization: Bearer [redacted]');
  expect(text).toContain('?key=[redacted]&sign=[redacted]&page=2');
  // Ordinary words are left alone.
  expect(text).toContain('monkey: banana42 counted 3 apples');
}

describe('InstanceLogCollector masking', () => {
  it('masks secrets in the log file, the ring buffer and live subscribers', async () => {
    const file = join(dir, 'logs', 'instance.log');
    const collector = new InstanceLogCollector({ file });
    const live: InstanceLogLine[] = [];
    collector.subscribe((line) => { live.push(line); });
    // Split mid-line, as pipe chunks arrive.
    const joined = `${RAW_LINES.join('\n')}\n`;
    collector.write('stdout', joined.slice(0, 37));
    collector.write('stdout', joined.slice(37));
    collector.close();

    const onDisk = await readFile(file, 'utf8');
    expectMasked(onDisk);
    expectMasked(collector.tail().map((line) => line.line).join('\n'));
    expectMasked(live.map((line) => line.line).join('\n'));
    expect(collector.tail()).toHaveLength(RAW_LINES.length);
  });

  it('masks stream output from attach(), including stderr and an unterminated last line', async () => {
    const file = join(dir, 'instance.log');
    const collector = new InstanceLogCollector({ file });
    const stderr = new PassThrough();
    collector.attach(stderr, 'stderr');
    const ended = new Promise((resolve) => stderr.once('end', resolve));
    stderr.end(Buffer.from('fatal: password=hunter2-secret\nretry with token: tok-1234567890'));
    await ended;
    collector.close();
    const onDisk = await readFile(file, 'utf8');
    expect(onDisk).toBe('fatal: password=[redacted]\nretry with token: [redacted]\n');
    expect(collector.tail().map((line) => line.stream)).toEqual(['stderr', 'stderr']);
  });

  it('serves masked lines through gateway.instance.logs', async () => {
    const collector = new InstanceLogCollector({ file: false });
    for (const line of RAW_LINES) collector.write('stdout', `${line}\n`);
    const instance: GatewayRpcInstance = {
      start: async () => undefined,
      stop: async () => undefined,
      restart: async () => undefined,
      status: () => ({ state: 'running', pid: 1, lastExitCode: null, lastExitSignal: null, recentRestarts: 0 }),
      logs: collector,
    };
    const dispatch = createGatewayRpcDispatcher({ instance });
    const response = await dispatch({ type: GATEWAY_RPC.LOGS, data: { lines: 50 } }, testUser('viewer'));
    expect(response.ok).toBe(true);
    const lines = (response as { data: { lines: readonly { line: string }[] } }).data.lines;
    expect(lines).toHaveLength(RAW_LINES.length);
    expectMasked(lines.map((line) => line.line).join('\n'));
  });

  it('keeps up with a large volume of long lines', () => {
    const collector = new InstanceLogCollector({ file: false, capacity: 10 });
    const noise = 'x=1 y: "z" '.repeat(5_000); // ~55 KB with many separators
    const started = performance.now();
    for (let index = 0; index < 200; index += 1) collector.write('stdout', `${noise} token=tok-${index}-abcdef\n`);
    expect(performance.now() - started).toBeLessThan(5_000);
    const last = collector.tail(1)[0]!.line;
    expect(last.endsWith('token=[redacted]')).toBe(true);
    collector.close();
  });
});
