import { createLoopbackDispatcher } from '../src/loopback-dispatcher.js';

// What Bun resolves `undici` to: an Agent without `dispatch`, which never calls `connect`.
vi.mock('undici', () => ({ Agent: class {}, buildConnector() {} }));

it('refuses the loopback proxies instead of connecting directly when Undici dispatchers are unavailable', () => {
  expect(() => createLoopbackDispatcher({ hostname: 'slack.com', port: 18094, reject: host => new Error(host) }))
    .toThrow(expect.objectContaining({
      name: 'AdapterManagementError', code: 'unsupported', message: expect.stringContaining('need Undici dispatchers'),
    }));
});
