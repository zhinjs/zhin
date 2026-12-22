import { createServer, type Socket } from 'node:net';

/** A peer that accepts TCP connections and never answers the WebSocket upgrade. */
export async function createSilentUpgradeServer() {
  const peers: Socket[] = [];
  let upgradeRequested!: () => void;
  const requested = new Promise<void>(resolve => { upgradeRequested = resolve; });
  const server = createServer(socket => {
    peers.push(socket);
    socket.on('error', () => undefined);
    socket.once('data', () => upgradeRequested());
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Silent server did not listen');
  return {
    port: address.port,
    /** Resolves once a client sent its upgrade request. */
    requested,
    async close() {
      for (const peer of peers) peer.destroy();
      await new Promise<void>(resolve => server.close(() => resolve()));
    },
  };
}
