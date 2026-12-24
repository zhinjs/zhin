import type { Socket } from 'node:net';
import tls from 'node:tls';
import { Agent, buildConnector } from 'undici';
import { AdapterManagementError } from 'zhin.js/adapter';

const CONNECT_TIMEOUT_MS = 10_000;

export interface SlackDispatcher {
  readonly dispatcher: Agent;
  /** Why the last connection could not be opened; Undici's WebSocket reports an error without its cause. */
  readonly connectError: Error | undefined;
  /**
   * Closes every socket, including WebSockets, which Undici detaches from its pool on upgrade.
   * The dispatcher stays usable: a restarted endpoint opens new connections.
   */
  destroy(): void;
}

/** Starts a connection and returns its socket at once, so that `destroy()` also covers the handshake. */
type OpenSocket = (...args: Parameters<buildConnector.connector>) => Socket | undefined;

function trackedDispatcher(open: OpenSocket): SlackDispatcher {
  const connecting = new Set<Socket>();
  const sockets = new Set<Socket>();
  let connectError: Error | undefined;
  // Without `allowH2: false` the pool holds back requests until the first connection shows whether the host
  // speaks HTTP/2, and would send them on new connections after `destroy()`.
  const dispatcher = new Agent({ allowH2: false, connect(target, callback) {
    connectError = undefined;
    const opening = open(target, (...[error, socket]) => {
      if (opening) connecting.delete(opening);
      if (!socket) {
        connectError = error ?? new Error('Slack connection failed');
        callback(connectError, null);
        return;
      }
      sockets.add(socket);
      socket.once('close', () => sockets.delete(socket));
      callback(null, socket);
    });
    if (opening) connecting.add(opening);
  } });
  return {
    dispatcher,
    get connectError() { return connectError; },
    destroy() {
      // A connector reports only errors: without one, a socket closed during its handshake would leave the request pending.
      for (const socket of connecting) socket.destroy(new Error('Slack connection closed'));
      for (const socket of sockets) socket.destroy();
    },
  };
}

/** Connects to the requested host. HTTP/1.1 only: a WebSocket upgrade needs its own connection. */
export function createDirectDispatcher(): SlackDispatcher {
  // Undici's connector returns its socket; only the published types say `void`.
  return trackedDispatcher(buildConnector({ allowH2: false, timeout: CONNECT_TIMEOUT_MS }) as unknown as OpenSocket);
}

/** Keeps the official TLS identity of one host while its TCP connection goes to a loopback port. */
export function createLoopbackDispatcher(options: {
  readonly hostname: string;
  readonly port: number;
  /** Builds the error for a request to any other host. */
  readonly reject: (hostname: string) => Error;
}): SlackDispatcher {
  // Some runtimes (Bun) replace `undici` with a stub whose Agent never calls `connect`: requests would
  // silently go to the real host. Refuse instead; `unsupported` also stops the start retries.
  if (typeof Agent.prototype.dispatch !== 'function') {
    throw new AdapterManagementError('unsupported', 'Slack webApiProxy / streamProxy need Undici dispatchers, which this JavaScript runtime does not support; run Zhin on Node.js');
  }
  return trackedDispatcher((target, callback) => {
    if (target.hostname !== options.hostname || target.protocol !== 'https:' || Number(target.port || 443) !== 443) {
      const error = options.reject(target.hostname);
      queueMicrotask(() => callback(error, null));
      return undefined;
    }
    const socket = tls.connect({ host: '127.0.0.1', port: options.port,
      servername: options.hostname, rejectUnauthorized: true, ALPNProtocols: ['http/1.1'] });
    let settled = false;
    const timer = setTimeout(() => socket.destroy(new Error('Slack proxy TLS connection timed out')), CONNECT_TIMEOUT_MS);
    const settle = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) callback(error, null); else callback(null, socket);
    };
    socket.once('secureConnect', () => settle());
    socket.once('error', settle);
    socket.once('close', () => settle(new Error('Slack proxy connection closed')));
    return socket;
  });
}
