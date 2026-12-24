import { afterEach, describe, expect, it, vi } from 'vitest';

const transportMocks = vi.hoisted(() => ({
  close: vi.fn(async () => undefined),
  runtimeId: 'node',
}));

vi.mock('@zhin.js/kernel/js-runtime', () => ({
  currentRuntime: () => ({ id: transportMocks.runtimeId }),
}));

vi.mock('undici', () => ({
  ProxyAgent: class {
    close = transportMocks.close;
  },
  fetch: vi.fn(),
}));

import { AiHttpTransport, resolveAiProxyUrl } from '../../src/llm/http-transport.js';

describe('AI HTTP transport configuration', () => {
  it('resolves each owner environment independently', () => {
    expect(resolveAiProxyUrl({ HTTPS_PROXY: ' https://left.proxy ' }))
      .toBe('https://left.proxy');
    expect(resolveAiProxyUrl({ HTTP_PROXY: 'http://right.proxy' }))
      .toBe('http://right.proxy');
    expect(resolveAiProxyUrl({})).toBeUndefined();
  });

  afterEach(() => {
    transportMocks.runtimeId = 'node';
    transportMocks.close.mockClear();
    vi.unstubAllGlobals();
  });

  it('closes its owned proxy agent', async () => {
    const transport = new AiHttpTransport({ proxyUrl: 'http://proxy.example' });
    await transport.dispose();
    expect(transportMocks.close).toHaveBeenCalledOnce();
  });

  it('hands the proxy to the runtime fetch on Bun, whose undici stub has no working ProxyAgent', async () => {
    transportMocks.runtimeId = 'bun';
    const fetch = vi.fn(async () => new Response('ok'));
    vi.stubGlobal('fetch', fetch);
    const transport = new AiHttpTransport({ proxyUrl: ' http://proxy.example ' });

    await transport.fetch('https://api.example/v1', { method: 'POST', body: '{}' });
    expect(fetch).toHaveBeenCalledWith('https://api.example/v1', {
      method: 'POST', body: '{}', proxy: 'http://proxy.example',
    });
    await expect(transport.dispose()).resolves.toBeUndefined();
    expect(transportMocks.close).not.toHaveBeenCalled();
  });
});
