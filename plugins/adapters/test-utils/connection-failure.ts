import { createServer } from 'node:http';
import { createServer as createTcpServer, type AddressInfo } from 'node:net';

/** An `http://127.0.0.1:<port>` origin that nothing listens on. */
export async function refusedOrigin(): Promise<string> {
  const server = createTcpServer();
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>(resolve => server.close(() => resolve()));
  return `http://127.0.0.1:${port}`;
}

const nativeFetch = globalThis.fetch;

/** Rejects like the runtime's own `fetch` when the platform refuses the connection. */
export async function refusedFetch(): Promise<never> {
  await nativeFetch(await refusedOrigin());
  throw new Error('Expected a refused connection');
}

/** Rejects like the runtime's own `fetch` when the platform read the request and dropped the connection. */
export async function droppedFetch(): Promise<never> {
  const server = createServer(request => { request.socket.destroy(); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    await nativeFetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, { method: 'POST', body: 'synthetic' });
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
  throw new Error('Expected a dropped connection');
}

/** What an adapter must report for each: confirmed not sent, or an outcome nobody knows. */
export const connectionFailures = [
  { name: 'refused', fail: refusedFetch, outcome: { code: 'endpoint_disconnected', disposition: 'not_sent' } },
  { name: 'dropped', fail: droppedFetch, outcome: { disposition: 'unknown' } },
] as const;

/** The outcome Core reads from a rejected send: an error without delivery evidence is an unknown one. */
export async function deliveryOutcome(sending: Promise<unknown>): Promise<{ code?: string; disposition: string }> {
  const error = await sending.then(() => { throw new Error('Expected the send to fail'); }, (cause: unknown) => cause) as { code?: string; disposition?: string };
  return { code: error.code, disposition: error.disposition ?? 'unknown' };
}
