import tls from 'node:tls';
import { Agent, buildConnector } from 'undici';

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

function trackedDispatcher(connect: buildConnector.connector): SlackDispatcher {
  const sockets = new Set<{ destroy(): unknown }>();
  let connectError: Error | undefined;
  const dispatcher = new Agent({ connect(target, callback) {
    connectError = undefined;
    connect(target, (...[error, socket]) => {
      if (!socket) {
        connectError = error ?? new Error('Slack connection failed');
        callback(connectError, null);
        return;
      }
      sockets.add(socket);
      socket.once('close', () => sockets.delete(socket));
      callback(null, socket);
    });
  } });
  return {
    dispatcher,
    get connectError() { return connectError; },
    destroy() { for (const socket of sockets) socket.destroy(); },
  };
}

/** Connects to the requested host. HTTP/1.1 only: a WebSocket upgrade needs its own connection. */
export function createDirectDispatcher(): SlackDispatcher {
  return trackedDispatcher(buildConnector({ allowH2: false, timeout: CONNECT_TIMEOUT_MS }));
}

/** Keeps the official TLS identity of one host while its TCP connection goes to a loopback port. */
export function createLoopbackDispatcher(options: {
  readonly hostname: string;
  readonly port: number;
  /** Builds the error for a request to any other host. */
  readonly reject: (hostname: string) => Error;
}): SlackDispatcher {
  // Some runtimes (Bun) replace `undici` with a stub whose Agent never calls `connect`: requests would
  // silently go to the real host. Refuse instead.
  if (typeof Agent.prototype.dispatch !== 'function') {
    throw new Error('Slack webApiProxy / streamProxy need Undici dispatchers, which this JavaScript runtime does not support; run Zhin on Node.js');
  }
  const pending = new Set<tls.TLSSocket>();
  const tracked = trackedDispatcher((target, callback) => {
    if (target.hostname !== options.hostname || target.protocol !== 'https:' || Number(target.port || 443) !== 443) {
      const error = options.reject(target.hostname);
      queueMicrotask(() => callback(error, null));
      return;
    }
    const socket = tls.connect({ host: '127.0.0.1', port: options.port,
      servername: options.hostname, rejectUnauthorized: true, ALPNProtocols: ['http/1.1'] });
    pending.add(socket);
    const timer = setTimeout(() => socket.destroy(new Error('Slack proxy TLS connection timed out')), CONNECT_TIMEOUT_MS);
    const settle = (error?: Error) => {
      if (!pending.delete(socket)) return;
      clearTimeout(timer);
      if (error) callback(error, null); else callback(null, socket);
    };
    socket.once('secureConnect', () => settle());
    socket.once('error', settle);
    socket.once('close', () => settle(new Error('Slack proxy connection closed')));
  });
  return {
    dispatcher: tracked.dispatcher,
    get connectError() { return tracked.connectError; },
    destroy() {
      for (const socket of pending) socket.destroy();
      tracked.destroy();
    },
  };
}
