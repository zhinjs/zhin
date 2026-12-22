import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import tls from 'node:tls';
import { expect, it, vi } from 'vitest';
import { resolveEmailConfig } from '../src/protocol.js';
import { defaultCreateImap } from '../src/transport.js';

// The mailbox check waits for its command forever unless the dead connection ends.
it.each([true, false])('closes a connection whose server falls silent (tls: %s)', async secure => {
  const directory = mkdtempSync(join(tmpdir(), 'zhin-imap-'));
  const peers: net.Socket[] = [];
  const connection = (socket: net.Socket) => {
    peers.push(socket); socket.on('error', () => undefined);
    socket.write('* OK ready\r\n'); // then nothing: the CAPABILITY command stays unanswered
  };
  let server: net.Server;
  let connector: ReturnType<typeof vi.spyOn> | undefined;
  if (secure) {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-keyout', join(directory, 'key.pem'), '-out', join(directory, 'cert.pem'), '-subj', '/CN=imap.test', '-addext', 'subjectAltName=DNS:imap.test'], { stdio: 'ignore' });
    const ca = readFileSync(join(directory, 'cert.pem'));
    server = tls.createServer({ key: readFileSync(join(directory, 'key.pem')), cert: ca }, connection);
    const original = tls.connect.bind(tls) as (options: tls.ConnectionOptions, listener?: () => void) => tls.TLSSocket;
    connector = vi.spyOn(tls, 'connect').mockImplementation(((options: tls.ConnectionOptions, listener?: () => void) => original({ ...options, ca }, listener)) as never);
  } else server = net.createServer(connection);
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const config = resolveEmailConfig({ id: 'fixture', smtp: { host: 'smtp.fixture', port: 465, secure: true, auth: { user: 'bot@example.com', pass: 'fixture' } },
    imap: { host: '127.0.0.1', port: (server.address() as net.AddressInfo).port, tls: secure, user: 'bot@example.com', password: 'fixture', ...(secure ? { serverName: 'imap.test' } : {}) } });
  const imap = defaultCreateImap(config.imap);
  const settings = (imap as unknown as { _config: { socketTimeout: number; authTimeout: number } })._config;
  expect(settings.socketTimeout).toBe(6 * 60_000); // later than the 5-minute IDLE refresh of `imap`
  settings.socketTimeout = 1_000;
  settings.authTimeout = 60_000; // only the socket timeout may end this connection
  try {
    imap.on('error', () => undefined);
    const closed = new Promise<void>(resolve => imap.on('close', () => resolve()));
    imap.connect();
    await closed;
    expect(peers).toHaveLength(1);
  } finally {
    connector?.mockRestore();
    for (const peer of peers) peer.destroy();
    await new Promise<void>(resolve => server.close(() => resolve()));
    rmSync(directory, { recursive: true, force: true });
  }
});
