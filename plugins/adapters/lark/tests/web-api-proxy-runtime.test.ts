import { createLarkWebApiTransport } from '../src/web-api-proxy.js';

const fetch = vi.hoisted(() => vi.fn());
// What Bun resolves `undici` to: an Agent without `dispatch`, and a fetch that ignores the dispatcher.
vi.mock('undici', () => ({ Agent: class {}, fetch }));

it('refuses the loopback proxy instead of connecting directly when Undici dispatchers are unavailable', () => {
  expect(() => createLarkWebApiTransport({ port: 18094 })).toThrow('Lark webApiProxy needs Undici dispatchers');
  expect(fetch).not.toHaveBeenCalled();
});
