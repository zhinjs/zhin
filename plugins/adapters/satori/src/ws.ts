import WebSocket from 'ws';

export const WS_OPEN = 1;

/** `ws` waits forever for an upgrade reply by default, which would stall the reconnect loop for good. */
const WS_HANDSHAKE_TIMEOUT_MS = 30_000;

export interface SatoriWsSocket {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  terminate?(): void;
  on(event: 'open' | 'message' | 'close' | 'error', listener: (...args: unknown[]) => void): void;
}

export type CreateSatoriWebSocket = (
  url: string,
  options?: { readonly headers?: Record<string, string> },
) => SatoriWsSocket;

export function defaultCreateWebSocket(
  url: string,
  options?: { readonly headers?: Record<string, string> },
): SatoriWsSocket {
  return new WebSocket(url, { headers: options?.headers, handshakeTimeout: WS_HANDSHAKE_TIMEOUT_MS }) as unknown as SatoriWsSocket;
}
