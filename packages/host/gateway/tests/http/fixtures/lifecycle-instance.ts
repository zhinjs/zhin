// Instance for the long-lived gateway tests: logs a line, can crash on start (FAKE_CRASH=1; `source`: while plugin.ts says 'broken')
// or on request (POST /crash), and stops on the gateway's `shutdown`.
import { readFileSync } from 'node:fs';
import { createBridgedHttpHost, openInstanceControlChannel } from '@zhin.js/http/bridge';

console.log(`fake instance up ${process.pid}`);
if (process.env.FAKE_CRASH === '1' || (process.env.FAKE_CRASH === 'source' && readFileSync('plugin.ts', 'utf8').includes('broken'))) {
  console.error('fake instance crashing');
  process.exit(1);
}
const channel = openInstanceControlChannel();
if (!channel) throw new Error('expected a gateway control channel');
const host = createBridgedHttpHost({ channel });
host.route('GET', '/hello', () => Response.json({ hello: 'instance', pid: process.pid }));
host.route('POST', '/crash', () => {
  setTimeout(() => { process.exit(3); }, 10);
  return new Response(null, { status: 202 });
});
channel.onShutdown(() => {
  console.log('fake instance stopping');
  void host.close().then(() => { channel.close(); process.disconnect?.(); });
});
await host.listen();
channel.ready({ generation: 1, routes: host.routeTable() });
// Account report (`endpoints`), as a real instance sends it for gateway.alerts and /gateway/health.
channel.send({ type: 'endpoints', payload: { endpoints: [
  { id: 'fake\0bot1', adapter: 'fake', name: 'bot1', online: true, phase: 'online' },
  { id: 'fake\0bot2', adapter: 'fake', name: 'bot2', online: false, phase: 'reconnecting' },
] } });
