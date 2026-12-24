import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createHostModelTransport } from '../../../src/plugin-runtime/inference/host-proxy.js';

// Alone in its file: undici replaces the global dispatcher only on its first import in a process.
it("keeps the dispatcher of Node's own fetch, so NODE_USE_ENV_PROXY=1 still applies elsewhere", async () => {
  const globals = globalThis as unknown as Record<symbol, unknown>;
  expect(globals[Symbol.for('undici.globalDispatcher.2')]).toBeUndefined();
  const server = createServer((_request, response) => response.end('through proxy'));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  // Loads Node's bundled undici, which installs its dispatcher.
  await (await fetch(`http://127.0.0.1:${port}/`)).text();
  const key = Symbol.for('undici.globalDispatcher.1');
  const dispatcher = globals[key];
  const transport = createHostModelTransport({ HTTP_PROXY: `http://127.0.0.1:${port}` }, 'node');
  try {
    expect(await (await transport.fetch('http://model.example.test/v1')).text()).toBe('through proxy');
    expect(globals[key]).toBe(dispatcher);
  } finally {
    await transport.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
