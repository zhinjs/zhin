import { expect, it, vi } from 'vitest';
import { createSilentUpgradeServer } from '../../test-utils/silent-upgrade-server.js';
import { defaultCreateWebSocket } from '../src/ws.js';

const configured = vi.hoisted(() => [] as unknown[]);
// The real client with its real timeout handling, only 100 ms instead of the configured limit.
vi.mock('ws', async original => {
  const { default: WebSocket } = await original<typeof import('ws')>();
  return { default: class extends WebSocket {
    constructor(url: string, options: import('ws').ClientOptions) {
      configured.push(options.handshakeTimeout);
      super(url, { ...options, ...(options.handshakeTimeout ? { handshakeTimeout: 100 } : {}) });
    }
  } };
});

// Without a limit the attempt never settles, and the reconnect loop never gets another try.
it('gives up on a server that accepts TCP and never answers the WebSocket upgrade', async () => {
  const server = await createSilentUpgradeServer();
  const socket = defaultCreateWebSocket(`ws://127.0.0.1:${server.port}`);
  const failed = new Promise<unknown>(resolve => socket.on('error', resolve));
  const closed = new Promise<void>(resolve => socket.on('close', () => resolve()));
  try {
    await server.requested;
    expect(configured).toEqual([30_000]);
    expect(await failed).toMatchObject({ message: 'Opening handshake has timed out' });
    await closed;
  } finally {
    socket.terminate?.();
    await server.close();
  }
});
