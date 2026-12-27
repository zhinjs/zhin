// Fake Zhin instance for InstanceSupervisor tests; behaviour is driven by FAKE_* environment variables.
import { appendFileSync, readFileSync } from 'node:fs';

const env = process.env;
const number = (name) => (env[name] === undefined ? undefined : Number(env[name]));
const send = (type, payload) => process.send?.({ type, payload });

if (env.FAKE_COUNTER_FILE) appendFileSync(env.FAKE_COUNTER_FILE, `${process.pid}\n`);
if (env.FAKE_CHILD_MARKER) console.log(`marker=${env[env.FAKE_CHILD_MARKER] ?? ''}`);
const keepAlive = setInterval(() => {}, 1_000);

for (let index = 0; index < (number('FAKE_LOG_LINES') ?? 0); index += 1) {
  process.stdout.write(`out ${index}\n`);
  process.stderr.write(`err ${index}\n`);
}

if (env.FAKE_ECHO_STDIN) {
  process.stdin.once('data', (chunk) => console.log(`stdin=${String(chunk).trim()}`));
  process.stdin.once('end', () => console.log('stdin-end'));
}

if (env.FAKE_IGNORE_SIGTERM) process.on('SIGTERM', () => { console.log('sigterm-ignored'); });
process.on('message', (message) => {
  // FAKE_PLUGIN_APPLY: answer plugins.apply with this outcome (`silent` never answers, `exit` exits first).
  if (message?.type === 'plugins.apply' && env.FAKE_PLUGIN_APPLY === 'exit') process.exit(3);
  if (message?.type === 'plugins.apply' && env.FAKE_PLUGIN_APPLY && env.FAKE_PLUGIN_APPLY !== 'silent') {
    console.log(`plugins.apply ${message.payload.instanceKey} ${message.payload.enabled} ${message.payload.revision}`);
    process.send?.({ type: 'plugins.apply.result', id: message.id, payload: { outcome: env.FAKE_PLUGIN_APPLY, generation: 2 } });
    return;
  }
  // FAKE_ALERT_SEND: answer alert.send with this outcome.
  if (message?.type === 'alert.send' && env.FAKE_ALERT_SEND) {
    console.log(`alert.send ${message.payload.adapter}/${message.payload.endpoint} ${message.payload.kind}:${message.payload.to}`);
    process.send?.({ type: 'alert.send.result', id: message.id, payload: { outcome: env.FAKE_ALERT_SEND, ...(env.FAKE_ALERT_SEND === 'failed' ? { message: 'endpoint not found' } : {}) } });
    return;
  }
  if (message?.type !== 'shutdown') return;
  console.log(`shutdown ${message.payload.reason} ${message.payload.budgetMs}`);
  if (env.FAKE_IGNORE_SHUTDOWN) return;
  if (env.FAKE_PARTIAL) process.stdout.write(env.FAKE_PARTIAL);
  clearInterval(keepAlive);
  process.disconnect?.();
});

const crashAfter = number('FAKE_CRASH_AFTER_MS');
if (crashAfter !== undefined) setTimeout(() => { console.error('crashing'); process.exit(Number(env.FAKE_CRASH_CODE ?? 1)); }, crashAfter);

if (!env.FAKE_NO_READY) {
  setTimeout(() => {
    // FAKE_QUARANTINE: JSON list sent as a `quarantine` report before ready.
    console.log(`quarantine=${env.ZHIN_PLUGIN_QUARANTINE ?? ''}`);
    if (env.FAKE_QUARANTINE) send('quarantine', { plugins: JSON.parse(env.FAKE_QUARANTINE) });
    send('ready', { version: number('FAKE_VERSION') ?? Number(env.ZHIN_RUNTIME_CHILD), pid: process.pid, generation: 1,
      ...(env.FAKE_PLUGIN_APPLY || env.FAKE_ALERT_SEND ? { features: [...(env.FAKE_PLUGIN_APPLY ? ['plugins.apply'] : []), ...(env.FAKE_ALERT_SEND ? ['alert.send'] : [])] } : {}) });
    // FAKE_ENDPOINTS: JSON list sent as an `endpoints` report right after ready.
    if (env.FAKE_ENDPOINTS) send('endpoints', { endpoints: JSON.parse(env.FAKE_ENDPOINTS) });
    // Route tables published after hot reloads carry the newly committed generation.
    for (const generation of (env.FAKE_ROUTE_GENERATIONS ?? '').split(',').filter(Boolean)) {
      send('routes', { table: { revision: Number(generation), generation: Number(generation), apiBase: '/api', http: [], ws: [] } });
    }
    const restartAfter = number('FAKE_RESTART_AFTER_MS');
    const starts = env.FAKE_COUNTER_FILE ? readFileSync(env.FAKE_COUNTER_FILE, 'utf8').trim().split('\n').length : 1;
    const restartLimit = number('FAKE_RESTART_TIMES') ?? 1;
    if (restartAfter !== undefined && starts <= restartLimit) setTimeout(() => send('restart-request', { reason: 'test' }), restartAfter);
    // FAKE_MEMORY_RSS_MB: comma-separated RSS values (MB) sent as `memory` samples right after ready.
    for (const mb of (env.FAKE_MEMORY_RSS_MB ?? '').split(',').filter(Boolean)) {
      const rss = Number(mb) * 1024 * 1024;
      send('memory', { rss, heapUsed: rss / 2, heapTotal: rss / 2, external: 0, arrayBuffers: 0, at: Date.now() });
    }
    if (env.FAKE_EXIT_AFTER_READY) { clearInterval(keepAlive); process.disconnect?.(); }
  }, number('FAKE_READY_DELAY_MS') ?? 0);
}
