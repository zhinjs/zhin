import { holdConsolePageReload } from './page-reload-hold.js';
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockApplyConsoleEvent = vi.fn(async () => undefined);

vi.mock("../persistence/idb-store.js", () => ({
  applyConsoleEvent: (...args: unknown[]) => mockApplyConsoleEvent(...args),
}));

import { ConsoleTransport } from "./console-transport.js";
import { ConnectionState } from "./types.js";

function mockStorage(map: Record<string, string> = {}): Storage {
  return {
    getItem: (key: string) => map[key] ?? null,
    setItem: (key: string, value: string) => {
      map[key] = value;
    },
    removeItem: (key: string) => {
      delete map[key];
    },
    clear: () => {
      for (const key of Object.keys(map)) delete map[key];
    },
    key: () => null,
    length: 0,
  };
}

function installBrowserGlobals(storage: Storage = mockStorage()) {
  const win = {
    location: { origin: "http://localhost:5173", protocol: "http:", host: "localhost:5173" },
    __ZHIN_API_TOKEN: undefined as string | undefined,
    dispatchEvent: vi.fn(),
  };
  vi.stubGlobal("window", win);
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("sessionStorage", mockStorage());
  return { win, storage };
}

function sseResponse(status = 200, body?: ReadableStream<Uint8Array> | null) {
  return {
    ok: status >= 200 && status < 300,
    status,
    body: body === undefined
      ? new ReadableStream<Uint8Array>({
        start(controller) {
          // Keep the stream open until abort; tests control lifecycle via disconnect().
          void controller;
        },
      })
      : body,
    json: async () => ({}),
  } as Response;
}

function eventHistoryResponse(items: unknown[] = [], runtimeId = 'runtime-test', latestEventId?: number) {
  const inferredLatest = (items.at(-1) as { eventId?: number } | undefined)?.eventId ?? 0;
  return {
    ok: true,
    status: 200,
    json: async () => ({
      success: true,
      data: {
        runtimeId,
        items,
        oldestAvailableEventId: items.length ? 1 : null,
        latestEventId: latestEventId ?? inferredLatest,
        nextAfter: inferredLatest,
        hasMore: false,
        gap: false,
      },
    }),
  } as Response;
}

function mockConsoleTransport(sse: () => Response | Promise<Response>) {
  return vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    return String(input).includes('/api/events/history') ? eventHistoryResponse() : await sse();
  });
}

describe("ConsoleTransport REST/SSE transport", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockApplyConsoleEvent.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("connects SSE without a token (local Host with empty TokenRegistry)", async () => {
    installBrowserGlobals();
    const fetchMock = mockConsoleTransport(() => sseResponse(200));
    vi.stubGlobal("fetch", fetchMock);

    const manager = new ConsoleTransport({ reconnectInterval: 100, maxReconnectAttempts: 3 });
    const states: boolean[] = [];
    manager.onConnectionChange((c) => states.push(c));
    manager.connect();

    await vi.advanceTimersByTimeAsync(0);
    await Promise.resolve();
    await Promise.resolve();

    expect(fetchMock).toHaveBeenCalled();
    const sseCall = fetchMock.mock.calls.find(([input]) => !String(input).includes('/history'))!;
    const init = sseCall[1] as RequestInit;
    const headers = init.headers as Record<string, string>;
    expect(headers.Accept).toBe("text/event-stream");
    expect(headers.Authorization).toBeUndefined();
    expect(manager.getState()).toBe(ConnectionState.CONNECTED);
    expect(manager.isConnected()).toBe(true);
    manager.disconnect();
  });

  it("sends Authorization when a token is stored", async () => {
    installBrowserGlobals(mockStorage({ zhin_api_token: "secret" }));
    const fetchMock = mockConsoleTransport(() => sseResponse(200));
    vi.stubGlobal("fetch", fetchMock);

    const manager = new ConsoleTransport();
    manager.connect();
    await vi.advanceTimersByTimeAsync(0);
    await Promise.resolve();
    await Promise.resolve();

    const sseCall = fetchMock.mock.calls.find(([input]) => !String(input).includes('/history'))!;
    const init = sseCall[1] as RequestInit;
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer secret");
    manager.disconnect();
  });

  it("reconnects after a transient SSE failure (no ERROR deadlock)", async () => {
    installBrowserGlobals();
    let sseCalls = 0;
    const fetchMock = mockConsoleTransport(() => {
      sseCalls += 1;
      if (sseCalls === 1) return sseResponse(503, null);
      return sseResponse(200);
    });
    vi.stubGlobal("fetch", fetchMock);

    const manager = new ConsoleTransport({
      reconnectInterval: 100,
      maxReconnectAttempts: 5,
    });
    manager.connect();

    // First attempt fails → RECONNECTING
    await vi.advanceTimersByTimeAsync(0);
    await Promise.resolve();
    await Promise.resolve();
    expect(manager.getState()).toBe(ConnectionState.RECONNECTING);
    expect(sseCalls).toBe(1);

    // scheduleReconnect delay = 100 * attempt(1) = 100ms
    await vi.advanceTimersByTimeAsync(100);
    await Promise.resolve();
    await Promise.resolve();

    expect(sseCalls).toBeGreaterThanOrEqual(2);
    expect(manager.getState()).toBe(ConnectionState.CONNECTED);
    manager.disconnect();
  });

  it("sendRequest posts without Authorization when no token is stored", async () => {
    installBrowserGlobals();
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        data: {
          source: "http:\n  port: 1\n",
          format: 'yaml',
          revision: 'a'.repeat(64),
          configKeys: [],
        },
      }),
    } as Response));
    vi.stubGlobal("fetch", fetchMock);

    const manager = new ConsoleTransport();
    const data = await manager.getConfigSource();
    expect(data.source).toContain("port");
    const init = fetchMock.mock.calls[0]![1] as RequestInit;
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
    expect(init.method).toBe("POST");
  });

  it("sendRequest includes Bearer token when present", async () => {
    installBrowserGlobals(mockStorage({ zhin_api_token: "t" }));
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ success: true, data: { ok: true } }),
    } as Response));
    vi.stubGlobal("fetch", fetchMock);

    const manager = new ConsoleTransport();
    await manager.setConfig("sandbox", { endpoints: [] });
    const init = fetchMock.mock.calls[0]![1] as RequestInit;
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer t");
  });

  it('exposes marketplace discovery and lifecycle methods for Console pages', async () => {
    installBrowserGlobals(mockStorage({ zhin_api_token: 'token' }));
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => ({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        data: String(input).includes('/marketplace/search') ? { items: [] } : { ok: true },
      }),
      headers: init?.headers,
    } as Response));
    const manager = new ConsoleTransport({ fetch: fetchMock });

    await manager.searchMarketplace({ keyword: 'telegram', official: true });
    await manager.getMarketplacePlugin('@zhin.js/adapter-telegram');
    await manager.getPluginUpdates();
    await manager.setPluginEnabled('telegram', false);

    expect(String(fetchMock.mock.calls[0]![0])).toContain('/pub/marketplace/search?q=telegram&official=true');
    expect(String(fetchMock.mock.calls[1]![0])).toContain('%40zhin.js%2Fadapter-telegram');
    expect(String(fetchMock.mock.calls[2]![0])).toContain('/api/marketplace/updates');
    const lifecycleBody = JSON.parse(String((fetchMock.mock.calls[3]![1] as RequestInit).body));
    expect(lifecycleBody).toMatchObject({
      type: 'plugin:set-enabled',
      instanceKey: 'telegram',
      enabled: false,
    });
  });

  it('gives package-manager RPCs a longer, overridable timeout', async () => {
    installBrowserGlobals();
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ success: true, data: { success: true } }),
    } as Response));
    const manager = new ConsoleTransport({ fetch: fetchMock, requestTimeout: 5_000 });

    await manager.getConfig('sandbox');
    await manager.installPlugin('@zhin.js/adapter-telegram');
    await manager.updatePlugin('@zhin.js/adapter-telegram', '2.0.0');
    await manager.uninstallPlugin('@zhin.js/adapter-telegram');
    // The global plugin switch is a gateway enable / disable transaction as well.
    await manager.setPluginEnabled('telegram', false);
    await manager.installPlugin('@zhin.js/adapter-telegram', {}, { timeoutMs: 600_000 });
    await manager.sendRequest({ type: 'custom' }, { timeoutMs: 1_234 });

    // Package transactions use a renewable idle deadline instead of AbortSignal.timeout.
    expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([5_000, 1_234]);
    // Package mutations are gateway dependency transactions (ADR 0054 §4), never instance RPC.
    const bodies = (fetchMock.mock.calls as unknown as [string, RequestInit][]).slice(1, 4).map(([, init]) => JSON.parse(String(init.body)));
    expect(bodies).toEqual([
      expect.objectContaining({ type: 'gateway.packages.install', data: { packages: ['@zhin.js/adapter-telegram'] } }),
      expect.objectContaining({ type: 'gateway.packages.update', data: { packages: ['@zhin.js/adapter-telegram@2.0.0'] } }),
      expect.objectContaining({ type: 'gateway.packages.uninstall', data: { packages: ['@zhin.js/adapter-telegram'] } }),
    ]);

  });

  it('renews the package transaction deadline on progress events and reports an unknown result on timeout', async () => {
    installBrowserGlobals();
    vi.useFakeTimers();
    try {
      let abortSignal: AbortSignal | undefined;
      const fetchMock = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
        abortSignal = init.signal!;
        init.signal!.addEventListener('abort', () => reject(init.signal!.reason));
      }));
      const manager = new ConsoleTransport({ fetch: fetchMock as never, packageOperationTimeout: 60_000 });
      const progress = (data: unknown) => (manager as unknown as { eventListeners: Map<string, Set<(event: unknown) => void>> })
        .eventListeners.get('gateway.packages.progress')!.forEach((listener) => listener({ type: 'gateway.packages.progress', data }));
      const pending = manager.installPlugin('@zhin.js/adapter-telegram');
      const outcome = pending.then(() => 'resolved', (error: unknown) => error);
      await vi.advanceTimersByTimeAsync(50_000);
      progress({ type: 'phase', id: 't1', phase: 'package-manager' });
      await vi.advanceTimersByTimeAsync(50_000);
      expect(abortSignal!.aborted).toBe(false);
      // Waiting for the instance to become ready can take up to gateway.readyTimeout (3600 s).
      progress({ type: 'phase', id: 't1', phase: 'start-instance' });
      await vi.advanceTimersByTimeAsync(3_000_000);
      expect(abortSignal!.aborted).toBe(false);
      progress({ type: 'output', id: 't1', stream: 'stdout', chunk: 'x' });
      await vi.advanceTimersByTimeAsync(60_001);
      expect(abortSignal!.aborted).toBe(true);
      expect(await outcome).toMatchObject({ code: 'RESULT_UNKNOWN', message: expect.stringContaining('结果未知') });
      // The subscription is released with the request.
      expect((manager as unknown as { eventListeners: Map<string, unknown> }).eventListeners.has('gateway.packages.progress')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('invalidates the rejected credential and requests re-login on a 401 RPC response', async () => {
    const { win, storage } = installBrowserGlobals(mockStorage({ zhin_api_token: 'expired' }));
    win.__ZHIN_API_TOKEN = undefined;
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 401,
      json: async () => ({ success: false, error: 'Unauthorized' }),
    } as Response));
    const manager = new ConsoleTransport({ fetch: fetchMock });

    await expect(manager.getConfig('sandbox')).rejects.toThrow('Unauthorized');

    expect(storage.getItem('zhin_api_token')).toBeNull();
    expect(win.dispatchEvent).toHaveBeenCalledTimes(1);
  });

  it('ignores a late 401 for a credential that was replaced while the request was in flight', async () => {
    const { win, storage } = installBrowserGlobals(mockStorage({ zhin_api_token: 'old' }));
    let finish!: (response: Response) => void;
    const fetchMock = vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; }));
    const manager = new ConsoleTransport({ fetch: fetchMock });

    const pending = manager.getConfig('sandbox');
    storage.setItem('zhin_api_token', 'new');
    finish({ ok: false, status: 401, json: async () => ({ success: false, error: 'Unauthorized' }) } as Response);
    await expect(pending).rejects.toThrow('Unauthorized');

    expect(storage.getItem('zhin_api_token')).toBe('new');
    expect(win.dispatchEvent).not.toHaveBeenCalled();
  });

  it('keeps the HTTP status of a refused or unreadable reply on the error', async () => {
    installBrowserGlobals();
    const reply = vi.fn<() => Promise<Response>>();
    const manager = new ConsoleTransport({ fetch: reply });

    reply.mockResolvedValueOnce(Response.json({ success: false, code: 'forbidden', error: '没有操作权限' }, { status: 403 }));
    await expect(manager.getConfig('sandbox')).rejects.toMatchObject({
      code: 'SERVER_ERROR', message: '没有操作权限', details: { httpStatus: 403, serverCode: 'forbidden' },
    });

    reply.mockResolvedValueOnce(new Response('<html>Bad Gateway</html>', { status: 502 }));
    await expect(manager.getConfig('sandbox')).rejects.toMatchObject({ code: 'MESSAGE_ERROR', details: { httpStatus: 502 } });

    reply.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const noReply = await manager.getConfig('sandbox').catch((error: unknown) => error);
    expect(noReply).toMatchObject({ code: 'MESSAGE_ERROR', details: {} });
    expect((noReply as { details: object }).details).not.toHaveProperty('httpStatus');
  });

  it("stops reconnecting after maxReconnectAttempts", async () => {
    installBrowserGlobals();
    const fetchMock = mockConsoleTransport(() => sseResponse(500, null));
    vi.stubGlobal("fetch", fetchMock);

    const manager = new ConsoleTransport({
      reconnectInterval: 10,
      maxReconnectAttempts: 2,
    });
    manager.connect();

    for (let i = 0; i < 6; i++) {
      await vi.advanceTimersByTimeAsync(50);
      await Promise.resolve();
      await Promise.resolve();
    }

    expect(manager.getState()).toBe(ConnectionState.ERROR);
    const sseCalls = fetchMock.mock.calls.filter(([input]) => !String(input).includes('/history'));
    expect(sseCalls.length).toBeLessThanOrEqual(3);
    manager.disconnect();
  });

  describe('page reloads around dependency transactions', () => {
    function setup() {
      const { win } = installBrowserGlobals();
      const reload = vi.fn();
      (win.location as unknown as { reload: () => void }).reload = reload;
      vi.spyOn(console, 'info').mockImplementation(() => undefined);
      const manager = new ConsoleTransport({ fetch: vi.fn() as never, packageOperationTimeout: 60_000 });
      const broadcast = (type: string, data: unknown = {}, delivery: 'live' | 'history' = 'live') =>
        (manager as unknown as { handleBroadcast(message: unknown): void }).handleBroadcast({ type, data, delivery });
      return { manager, reload, broadcast };
    }

    it('reloads on hmr:reload when nothing holds the page', () => {
      const { reload, broadcast } = setup();
      broadcast('hmr:reload', { generation: 2 });
      expect(reload).toHaveBeenCalledTimes(1);
      broadcast('hmr:reload', { generation: 3 }, 'history');
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('defers the reload of a restarted instance until the transaction result arrives', () => {
      const { manager, reload, broadcast } = setup();
      broadcast('gateway.packages.progress', { type: 'start', id: 't1' });
      broadcast('gateway.packages.progress', { type: 'phase', id: 't1', phase: 'start-instance' });
      broadcast('hmr:reload', { generation: 1 });
      broadcast('system:restarting');
      expect(reload).not.toHaveBeenCalled();
      expect(manager.reloadDeferred).toBe(true);
      broadcast('gateway.packages.progress', { type: 'result', id: 't1', result: {} });
      expect(reload).toHaveBeenCalledTimes(1);
      expect(manager.reloadDeferred).toBe(false);
    });

    it('lets plugin pages, which bundle their own client, hold the reload of the connected transport', () => {
      const { manager, reload, broadcast } = setup();
      holdConsolePageReload()();
      manager.connect();
      const release = holdConsolePageReload();
      broadcast('hmr:reload', { generation: 1 });
      expect(reload).not.toHaveBeenCalled();
      release();
      expect(reload).toHaveBeenCalledTimes(1);
      manager.dispose();
      expect((globalThis as Record<string, unknown>).__ZHIN_CONSOLE_HOLD_RELOAD__).toBeUndefined();
    });

    it('keeps the page while a hold is taken, reloading once the last hold is released', () => {
      const { manager, reload, broadcast } = setup();
      const first = manager.holdReload();
      const second = manager.holdReload();
      broadcast('gateway.packages.progress', { type: 'start', id: 't1' });
      broadcast('hmr:reload', { generation: 1 });
      broadcast('gateway.packages.progress', { type: 'result', id: 't1', result: {} });
      first();
      first();
      expect(reload).not.toHaveBeenCalled();
      second();
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('a delayed system:restarting reload waits for a transaction that started meanwhile', async () => {
      const { reload, broadcast } = setup();
      broadcast('system:restarting');
      await vi.advanceTimersByTimeAsync(1_000);
      broadcast('gateway.packages.progress', { type: 'start', id: 't1' });
      await vi.advanceTimersByTimeAsync(3_000);
      expect(reload).not.toHaveBeenCalled();
      broadcast('gateway.packages.progress', { type: 'result', id: 't1', result: {} });
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('releasing a hold without a requested reload does not reload', () => {
      const { manager, reload } = setup();
      manager.holdReload()();
      expect(reload).not.toHaveBeenCalled();
    });

    it('forgets a transaction whose result never arrives after a quiet packageOperationTimeout', async () => {
      const { reload, broadcast } = setup();
      broadcast('gateway.packages.progress', { type: 'start', id: 't1' });
      broadcast('hmr:reload', { generation: 1 });
      await vi.advanceTimersByTimeAsync(50_000);
      broadcast('gateway.packages.progress', { type: 'output', id: 't1', stream: 'stdout', chunk: 'x' });
      await vi.advanceTimersByTimeAsync(50_000);
      expect(reload).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(10_001);
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('ignores progress of a transaction it never saw start', () => {
      const { reload, broadcast } = setup();
      broadcast('gateway.packages.progress', { type: 'phase', id: 'late', phase: 'done' });
      broadcast('hmr:reload', { generation: 2 });
      expect(reload).toHaveBeenCalledTimes(1);
    });
  });

  it('recovers typed history before live SSE and preserves event metadata', async () => {
    installBrowserGlobals();
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode([
          'id: 2',
          'event: message.receive',
          'runtime: runtime-a',
          'timestamp: 200',
          'data: {"adapter":"sandbox","endpointKey":"bot","content":"live"}',
          '',
          '',
        ].join('\n')));
      },
    });
    const historyEvent = {
      runtimeId: 'runtime-a', eventId: 1, type: 'message.receive', timestamp: 100,
      data: { adapter: 'sandbox', endpointKey: 'bot', content: 'history' },
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => (
      String(input).includes('/history')
        ? eventHistoryResponse([historyEvent], 'runtime-a')
        : sseResponse(200, stream)
    ));
    vi.stubGlobal('fetch', fetchMock);
    const received: Array<{ eventId: number; delivery?: string }> = [];
    const manager = new ConsoleTransport();
    manager.onConsoleEvent('message.receive', (event) => received.push({ eventId: event.eventId, delivery: event.delivery }));
    manager.connect();
    await vi.advanceTimersByTimeAsync(0);
    await Promise.resolve();
    await Promise.resolve();

    expect(received).toEqual([
      { eventId: 1, delivery: 'history' },
      { eventId: 2, delivery: 'live' },
    ]);
    expect(mockApplyConsoleEvent).toHaveBeenCalledTimes(2);
    manager.disconnect();
  });

  it('keeps an in-memory cursor when localStorage is unavailable', async () => {
    const storage = mockStorage();
    storage.setItem = () => { throw new Error('storage disabled'); };
    installBrowserGlobals(storage);
    const historyEvent = {
      runtimeId: 'runtime-a', eventId: 1, type: 'message.receive', timestamp: 100,
      data: { adapter: 'sandbox', endpointKey: 'bot', content: 'history' },
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const after = new URL(String(input)).searchParams.get('after');
      return after === '1'
        ? eventHistoryResponse([], 'runtime-a', 1)
        : eventHistoryResponse([historyEvent], 'runtime-a', 1);
    });
    vi.stubGlobal('fetch', fetchMock);
    const received: number[] = [];
    const manager = new ConsoleTransport();
    manager.onConsoleEvent('message.receive', (event) => received.push(event.eventId));
    const recover = manager as unknown as { recoverEventHistory(signal: AbortSignal): Promise<void> };
    await recover.recoverEventHistory(new AbortController().signal);
    await recover.recoverEventHistory(new AbortController().signal);

    expect(received).toEqual([1]);
    expect(fetchMock.mock.calls[1]?.[0]).toContain('after=1');
  });

  it('exposes a typed recovery gap instead of silently treating it as complete', async () => {
    installBrowserGlobals();
    const response = eventHistoryResponse([], 'runtime-new', 9);
    const originalJson = response.json;
    response.json = async () => {
      const body = await originalJson() as { data: Record<string, unknown> };
      return { ...body, data: { ...body.data, gap: true, oldestAvailableEventId: 8 } };
    };
    vi.stubGlobal('fetch', vi.fn(async () => response));
    const manager = new ConsoleTransport();
    const gaps: unknown[] = [];
    manager.onConsoleEventRecoveryGap((gap) => gaps.push(gap));
    const recover = manager as unknown as { recoverEventHistory(signal: AbortSignal): Promise<void> };
    await recover.recoverEventHistory(new AbortController().signal);

    expect(gaps).toEqual([expect.objectContaining({
      page: expect.objectContaining({ runtimeId: 'runtime-new', gap: true }),
    })]);
  });

  it('does not persist a cursor past an inbox event that failed durable storage', async () => {
    const stored: Record<string, string> = {};
    installBrowserGlobals(mockStorage(stored));
    mockApplyConsoleEvent.mockRejectedValueOnce(new Error('IndexedDB unavailable'));
    const historyEvent = {
      runtimeId: 'runtime-a', eventId: 1, type: 'message.receive', timestamp: 100,
      data: { adapter: 'sandbox', endpointKey: 'bot', content: 'history' },
    };
    vi.stubGlobal('fetch', vi.fn(async () => eventHistoryResponse([historyEvent], 'runtime-a', 1)));
    const manager = new ConsoleTransport();
    const recover = manager as unknown as { recoverEventHistory(signal: AbortSignal): Promise<void> };
    await recover.recoverEventHistory(new AbortController().signal);

    expect(Object.keys(stored).filter((key) => key.includes('event-cursor'))).toEqual([]);
  });

  it('makes disposal terminal and idempotent', () => {
    const transport = new ConsoleTransport();
    transport.dispose();
    transport.dispose();

    expect(transport.getState()).toBe(ConnectionState.DISCONNECTED);
    expect(() => transport.connect()).toThrow('ConsoleTransport has been disposed');
    expect(() => transport.onConnectionChange(() => {}))
      .toThrow('ConsoleTransport has been disposed');
  });

  it('rejects a stale connection result after disposal', async () => {
    installBrowserGlobals();
    let resolveHistory!: (response: Response) => void;
    const fetchMock = vi.fn(() => new Promise<Response>((resolve) => {
      resolveHistory = resolve;
    }));
    const transport = new ConsoleTransport({ fetch: fetchMock });

    transport.connect();
    transport.dispose();
    resolveHistory(eventHistoryResponse());
    await Promise.resolve();
    await Promise.resolve();

    expect(transport.getState()).toBe(ConnectionState.DISCONNECTED);
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
