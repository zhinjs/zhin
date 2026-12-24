import { once } from 'node:events';
import net, { type AddressInfo } from 'node:net';
import { fetch } from 'undici';
import { createDirectDispatcher, createLoopbackDispatcher } from '../src/loopback-dispatcher.js';

/** Accepts TCP but never answers the TLS handshake. */
async function silentServer() {
  const accepted: net.Socket[] = [];
  const server = net.createServer(socket => { accepted.push(socket); socket.on('error', () => {}); socket.resume(); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { accepted, port: (server.address() as AddressInfo).port,
    async close() { for (const socket of accepted) socket.destroy(); server.close(); await once(server, 'close'); } };
}

it.each([
  ['direct', (port: number) => ({ stream: createDirectDispatcher(), url: `https://127.0.0.1:${port}/` })],
  ['loopback', (port: number) => ({
    stream: createLoopbackDispatcher({ hostname: 'slack.test', port, reject: host => new Error(host) }), url: 'https://slack.test/' })],
])('%s dispatcher: destroy() closes connections that are still in their handshake and fails every request', async (_name, create) => {
  const silent = await silentServer();
  const { stream, url } = create(silent.port);
  try {
    const requests = [1, 2, 3].map(() =>
      fetch(url, { dispatcher: stream.dispatcher }).then(() => undefined, error => error as Error));
    await vi.waitFor(() => expect(silent.accepted).toHaveLength(3));
    stream.destroy();
    for (const error of await Promise.all(requests)) expect(error?.cause).toMatchObject({ message: 'Slack connection closed' });
    await vi.waitFor(() => expect(silent.accepted.every(socket => socket.closed)).toBe(true));
    expect(silent.accepted).toHaveLength(3);
  } finally {
    stream.destroy();
    await silent.close();
  }
}, 5_000);
