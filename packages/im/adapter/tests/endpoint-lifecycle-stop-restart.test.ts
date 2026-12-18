import { describe, expect, it } from 'vitest';
import { createEndpointLifecycle } from '../src/endpoint-lifecycle.js';

describe('EndpointLifecycle reconnect token safety across rapid stop -> start', () => {
  it('does not wedge in reconnecting when a new session closes before the prior reconnect loop finishes unwinding', async () => {
    const lifecycle = createEndpointLifecycle({
      name: 'test-ws',
      reconnect: { initialIntervalMs: 10, maxIntervalMs: 20, multiplier: 1, jitterMs: 0, maxAttempts: 5 },
      random: () => 0,
    });

    let connectCount = 0;
    let firstClose!: () => void;
    let secondClose!: () => void;
    let reconnected!: () => void;
    const reconnectedPromise = new Promise<void>((resolve) => { reconnected = resolve; });

    await lifecycle.start(async (hooks) => {
      connectCount += 1;
      if (connectCount === 1) {
        firstClose = () => hooks.notifyClosed('drop-1');
      } else if (connectCount === 2) {
        secondClose = () => hooks.notifyClosed('drop-2');
      } else {
        reconnected();
      }
      return { close: () => undefined };
    });

    // Drop #1 enters reconnecting loop.
    firstClose();
    expect(lifecycle.state).toBe('reconnecting');

    // Immediately stop and start a new connection, then drop it before old loop microtasks settle.
    await lifecycle.stop();
    await lifecycle.start(async (hooks) => {
      connectCount += 1;
      if (connectCount === 2) {
        secondClose = () => hooks.notifyClosed('drop-2');
      } else {
        reconnected();
      }
      return { close: () => undefined };
    });

    secondClose();
    expect(lifecycle.state).toBe('reconnecting');

    // Must actually reconnect instead of wedging permanently in 'reconnecting'.
    await reconnectedPromise;
    await new Promise((r) => setTimeout(r, 5));
    expect(lifecycle.state).toBe('open');
    await lifecycle.stop();
  });
});
