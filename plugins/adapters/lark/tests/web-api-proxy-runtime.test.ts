import { createLarkWebApiTransport } from '../src/web-api-proxy.js';

// What Bun resolves `undici` to: an Agent without `dispatch`, which never calls `connect`.
vi.mock('undici', () => ({ Agent: class {}, fetch() {} }));

it('refuses the loopback proxy instead of connecting directly when Undici dispatchers are unavailable', () => {
  expect(() => createLarkWebApiTransport({ port: 18094 })).toThrow(expect.objectContaining({
    name: 'AdapterManagementError', code: 'unsupported', message: expect.stringContaining('Lark webApiProxy needs Undici dispatchers'),
  }));
});
