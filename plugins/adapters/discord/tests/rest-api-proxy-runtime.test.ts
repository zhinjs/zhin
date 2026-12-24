import { createDiscordRestApiAgent } from '../src/rest-api-proxy.js';

// What Bun resolves `undici` to: an Agent without `dispatch`, which never calls `connect`.
vi.mock('undici', () => ({ Agent: class {} }));

it('refuses the loopback proxy instead of connecting directly when Undici dispatchers are unavailable', () => {
  expect(() => createDiscordRestApiAgent({ port: 18570 })).toThrow(expect.objectContaining({
    name: 'AdapterManagementError', code: 'unsupported', message: expect.stringContaining('Discord restApiProxy needs Undici dispatchers'),
  }));
});
