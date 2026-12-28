import {
  ConnectionState,
  ConnectionError,
  ConsoleTransportError,
  readConsoleErrorDetails,
  MessageError,
  type ConsoleTransportMessage,
  type ConsoleTransportConfig,
  type ConsoleTransportCallbacks,
  type ConsoleRequestOptions,
} from './types.js';
import {
  captureAuthRequest,
  getApiBase,
  handleUnauthorized,
  resolveApiUrl,
} from '../console-utils/remoteApi.js';
import { publishPageReloadHold } from './page-reload-hold.js';
import { applyConsoleEvent } from "../persistence/idb-store.js";
import { fetchConsoleEventHistory } from '../console-events.js';
import {
  CONFIG_RPC,
  ENV_RPC,
  GATEWAY_RPC,
  PLUGIN_RPC,
  ENDPOINT_RPC,
  CONSOLE_EVENT_RECOVERY_GAP_EVENT,
  GATEWAY_PACKAGES_PROGRESS,
  SIDE_EVENT_PUSH,
  parseConsoleSseFrame,
  type ConsoleEnvChange,
  type ConsoleEnvFileView,
  type ConsoleEnvRevealResult,
  type ConsoleEnvSaveResult,
  type ConsoleEventData,
  type GatewayPackageOperation,
  type GatewayPackagePlan,
  type GatewayPackagesInstallRequest,
  type GatewayPackagesUninstallRequest,
  type GatewayPackagesUpdateRequest,
  type GatewayPackageTransactionResult,
  type ConsoleEventEnvelope,
  type ConsoleEventHistoryPage,
  type ConsoleEventHistoryQuery,
  type ConsoleConfigSource,
  type ConsoleConfigPatchRequest,
  type ConsoleConfigPatchResult,
} from "@zhin.js/console";

interface ConsoleEventCursor {
  readonly runtimeId: string;
  readonly eventId: number;
}

export type ConsoleEventListener<Type extends string> = (
  event: ConsoleEventEnvelope<Type, ConsoleEventData<Type>>,
) => void;
export interface ConsoleEventRecoveryGap {
  readonly query: ConsoleEventHistoryQuery;
  readonly page: ConsoleEventHistoryPage;
}
export type ConsoleEventRecoveryGapListener = (gap: ConsoleEventRecoveryGap) => void;

/** Longest the gateway waits for an instance to become ready (`gateway.readyTimeout`, 1–3600 s). */
const MAX_INSTANCE_READY_WAIT_MS = 3_600_000;
/** Transaction phases that wait for the instance to become ready. */
const READY_WAIT_PHASES: ReadonlySet<string> = new Set(['start-instance', 'restart-instance']);

/** A package transaction outlived the client's wait: it may still run, or have finished. */
export const PACKAGE_RESULT_UNKNOWN_MESSAGE = '结果未知：等待依赖事务超时，事务可能仍在进行或已经完成。请在「实例」页与依赖列表核对后再决定是否重试。';

export class ConsoleTransport {
  private config: Required<ConsoleTransportConfig>;
  private callbacks: ConsoleTransportCallbacks;
  private state: ConnectionState = ConnectionState.DISCONNECTED;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private requestId = 0;
  private connectedListeners = new Set<(connected: boolean) => void>();
  private eventListeners = new Map<string, Set<ConsoleEventListener<string>>>();
  private recoveryGapListeners = new Set<ConsoleEventRecoveryGapListener>();
  private sseAbort: AbortController | null = null;
  private eventRuntimeId = '';
  private lastEventId = 0;
  private durableCursorBlocked = false;
  private disposed = false;
  private connectionGeneration = 0;
  /** Callers that need the page to stay (a dependency transaction's receipt on screen). */
  private reloadHolds = new Set<symbol>();
  /** Dependency transactions seen starting on the event stream, each forgotten after its result or a quiet `packageOperationTimeout`. */
  private packageTransactions = new Map<string, ReturnType<typeof setTimeout>>();
  /** A page reload asked for while held: done once nothing holds it any more. */
  private pendingReload = false;
  private withdrawReloadHold: (() => void) | undefined;

  constructor(config: ConsoleTransportConfig = {}, callbacks: ConsoleTransportCallbacks = {}) {
    this.config = {
      fetch: config.fetch ?? globalThis.fetch,
      reconnectInterval: config.reconnectInterval ?? 3000,
      maxReconnectAttempts: config.maxReconnectAttempts ?? 10,
      requestTimeout: config.requestTimeout ?? 10000,
      packageOperationTimeout: config.packageOperationTimeout ?? 300_000,
    };
    this.callbacks = callbacks;
  }

  onConnectionChange(listener: (connected: boolean) => void): () => void {
    this.assertActive();
    this.connectedListeners.add(listener);
    return () => this.connectedListeners.delete(listener);
  }

  /** Subscribe by event name; known names infer their exact payload type. */
  onConsoleEvent<Type extends string>(type: Type, listener: ConsoleEventListener<Type>): () => void {
    this.assertActive();
    let listeners = this.eventListeners.get(type);
    if (!listeners) {
      listeners = new Set();
      this.eventListeners.set(type, listeners);
    }
    const stored = listener as ConsoleEventListener<string>;
    listeners.add(stored);
    return () => {
      listeners?.delete(stored);
      if (listeners?.size === 0) this.eventListeners.delete(type);
    };
  }

  /** Observe a non-resumable cursor so domain views can perform a full resync. */
  onConsoleEventRecoveryGap(listener: ConsoleEventRecoveryGapListener): () => void {
    this.assertActive();
    this.recoveryGapListeners.add(listener);
    return () => this.recoveryGapListeners.delete(listener);
  }

  private notifyConnection(connected: boolean) {
    for (const l of this.connectedListeners) l(connected);
  }

  connect(): void {
    this.assertActive();
    if (this.state === ConnectionState.CONNECTED || this.state === ConnectionState.CONNECTING) return;
    this.withdrawReloadHold ??= publishPageReloadHold(() => this.holdReload());
    const generation = ++this.connectionGeneration;
    void this.connectSse(generation);
  }

  private async connectSse(generation: number): Promise<void> {
    // Host without http.token allows unauthenticated SSE (authenticateHttp
    // returns full when TokenRegistry is empty). Still open the stream so
    // local dev Console receives hmr:reload / message.receive broadcasts.
    const auth = captureAuthRequest();
    const token = auth.token;
    this.setState(ConnectionState.CONNECTING);
    this.sseAbort?.abort();
    this.sseAbort = new AbortController();
    try {
      const headers: Record<string, string> = {
        Accept: "text/event-stream",
      };
      if (token) headers.Authorization = `Bearer ${token}`;
      await this.recoverEventHistory(this.sseAbort.signal);
      if (!this.isCurrentConnection(generation)) return;
      const params = new URLSearchParams();
      if (this.eventRuntimeId) params.set('runtimeId', this.eventRuntimeId);
      if (this.lastEventId > 0) params.set('after', String(this.lastEventId));
      const suffix = params.size ? `?${params}` : '';
      const res = await this.config.fetch(resolveApiUrl(`/api/events${suffix}`), {
        headers,
        signal: this.sseAbort.signal,
      });
      if (!this.isCurrentConnection(generation)) {
        await res.body?.cancel();
        return;
      }
      if (!res.ok || !res.body) {
        if (res.status === 401) handleUnauthorized(auth);
        throw new ConnectionError(`SSE failed: HTTP ${res.status}`);
      }
      this.setState(ConnectionState.CONNECTED);
      this.reconnectAttempts = 0;
      this.notifyConnection(true);
      this.callbacks.onConnect?.();
      void this.pumpSse(res.body, generation);
    } catch (error) {
      if (!this.isCurrentConnection(generation)) return;
      if ((error as Error).name === "AbortError") return;
      // The SSE branch above already reacted; this covers event-history recovery.
      if ((error as { status?: number })?.status === 401) handleUnauthorized(auth);
      // Reconnect timers only run while the transport remains in RECONNECTING.
      const connectionError = error instanceof Error ? error : new Error(String(error));
      this.callbacks.onError?.(connectionError);
      console.error("[Console transport] SSE connect error:", connectionError);
      this.setState(ConnectionState.RECONNECTING);
      this.notifyConnection(false);
      this.scheduleReconnect();
    }
  }

  private async pumpSse(
    body: ReadableStream<Uint8Array>,
    generation: number,
  ): Promise<void> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done || !this.isCurrentConnection(generation)) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split(/\r?\n\r?\n/u);
        buffer = parts.pop() ?? "";
        for (const part of parts) {
          const parsed = parseConsoleSseFrame(part);
          if (!parsed) continue;
          const runtimeId = parsed.runtimeId ?? this.eventRuntimeId;
          const event: ConsoleEventEnvelope = Object.freeze({
            runtimeId,
            eventId: parsed.eventId ?? 0,
            type: parsed.type,
            data: parsed.data,
            timestamp: parsed.timestamp ?? Date.now(),
            delivery: 'live',
          });
          await this.deliverConsoleEvent(event);
        }
      }
    } catch {
      /* closed */
    } finally {
      if (this.isCurrentConnection(generation) && this.state === ConnectionState.CONNECTED) {
        this.notifyConnection(false);
        this.setState(ConnectionState.RECONNECTING);
        this.callbacks.onDisconnect?.();
        this.scheduleReconnect();
      }
    }
  }

  private async recoverEventHistory(signal: AbortSignal): Promise<void> {
    const stored = this.eventRuntimeId
      ? { runtimeId: this.eventRuntimeId, eventId: this.lastEventId }
      : readEventCursor();
    let runtimeId = stored?.runtimeId;
    let after = stored?.eventId ?? 0;
    if (runtimeId) {
      this.eventRuntimeId = runtimeId;
      this.lastEventId = after;
    }
    for (;;) {
      const query = { runtimeId, after, limit: 500 } satisfies ConsoleEventHistoryQuery;
      const page = await fetchConsoleEventHistory(query, { signal, fetch: this.config.fetch });
      if (page.runtimeId !== runtimeId) {
        runtimeId = page.runtimeId;
        after = 0;
        this.lastEventId = 0;
        this.durableCursorBlocked = false;
      }
      this.eventRuntimeId = page.runtimeId;
      if (page.gap) this.notifyRecoveryGap({ query, page });
      for (const item of page.items) {
        await this.deliverConsoleEvent(Object.freeze({ ...item, delivery: 'history' }));
        after = item.eventId;
      }
      if (!page.hasMore) {
        this.lastEventId = Math.max(after, page.latestEventId);
        if (!this.durableCursorBlocked) {
          writeEventCursor({ runtimeId: page.runtimeId, eventId: this.lastEventId });
        }
        return;
      }
      after = page.nextAfter;
    }
  }

  private async deliverConsoleEvent(event: ConsoleEventEnvelope): Promise<void> {
    if (event.runtimeId && event.runtimeId !== this.eventRuntimeId) {
      this.eventRuntimeId = event.runtimeId;
      this.lastEventId = 0;
      this.durableCursorBlocked = false;
    }
    if (event.eventId > 0
      && event.runtimeId === this.eventRuntimeId
      && event.eventId <= this.lastEventId) return;
    const message: ConsoleTransportMessage = Object.freeze({
      type: event.type,
      data: event.data,
      runtimeId: event.runtimeId,
      eventId: event.eventId || undefined,
      timestamp: event.timestamp,
      delivery: event.delivery,
    });
    try {
      await applyConsoleEvent(message);
    } catch (error) {
      this.durableCursorBlocked = true;
      console.error('[Console transport] Failed to persist event:', error);
    }
    this.handleBroadcast(message);
    try {
      this.callbacks.onMessage?.(message);
    } catch (error) {
      console.error('[Console transport] onMessage listener failed:', error);
    }
    for (const listener of this.eventListeners.get(event.type) ?? []) {
      try {
        listener(event as ConsoleEventEnvelope<string, unknown>);
      } catch (error) {
        console.error('[Console transport] event listener failed:', error);
      }
    }
    if (event.eventId > 0 && event.runtimeId) {
      this.lastEventId = Math.max(this.lastEventId, event.eventId);
      if (!this.durableCursorBlocked) {
        writeEventCursor({ runtimeId: event.runtimeId, eventId: this.lastEventId });
      }
    }
  }

  private notifyRecoveryGap(gap: ConsoleEventRecoveryGap): void {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(CONSOLE_EVENT_RECOVERY_GAP_EVENT, { detail: gap }));
    }
    for (const listener of this.recoveryGapListeners) {
      try {
        listener(gap);
      } catch (error) {
        console.error('[Console transport] recovery gap listener failed:', error);
      }
    }
  }

  disconnect(): void {
    const wasConnected = this.state === ConnectionState.CONNECTED;
    this.connectionGeneration += 1;
    this.clearReconnectTimer();
    this.sseAbort?.abort();
    this.sseAbort = null;
    this.setState(ConnectionState.DISCONNECTED);
    this.notifyConnection(false);
    if (wasConnected) this.callbacks.onDisconnect?.();
  }

  send(message: unknown): void {
    this.assertActive();
    void this.sendRequest(message);
  }

  async sendRequest<T = unknown>(message: unknown, options: ConsoleRequestOptions = {}): Promise<T> {
    this.assertActive();
    // Host may run without http.token (local smoke). Only require a token when
    // one is configured client-side; otherwise POST without Authorization and
    // let the Host accept (TokenRegistry empty → full scope).
    const auth = captureAuthRequest();
    const token = auth.token;
    const requestId = ++this.requestId;
    const body = { ...(message as Record<string, unknown>), requestId };
    const timeoutMs = options.timeoutMs ?? this.config.requestTimeout;
    const deadline = options.renewOn ? this.renewableDeadline(timeoutMs, options.renewOn) : undefined;
    let httpStatus: number | undefined;
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await this.config.fetch(resolveApiUrl("/api/console/request"), {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: deadline?.signal ?? AbortSignal.timeout(timeoutMs),
      });
      httpStatus = res.status;
      const json = (await res.json()) as {
        success?: boolean;
        data?: T;
        error?: string;
        requestId?: number;
      };
      if (!res.ok || json.success === false) {
        if (res.status === 401) handleUnauthorized(auth);
        throw new ConsoleTransportError(json.error ?? `HTTP ${res.status}`, "SERVER_ERROR", undefined, readConsoleErrorDetails(json, res.status));
      }
      return json.data as T;
    } catch (error) {
      if (error instanceof ConsoleTransportError) throw error;
      if (deadline?.expired) throw new ConsoleTransportError(PACKAGE_RESULT_UNKNOWN_MESSAGE, "RESULT_UNKNOWN", error as Error);
      throw new MessageError("REST request failed", error as Error, readConsoleErrorDetails(undefined, httpStatus));
    } finally {
      deadline?.dispose();
    }
  }

  /**
   * An idle deadline: every `renewOn` event restarts it. While a package transaction waits for the
   * instance to become ready (phases `start-instance` / `restart-instance`, up to
   * `gateway.readyTimeout`), the window covers the longest ready wait.
   */
  private renewableDeadline(idleMs: number, renewOn: string) {
    const controller = new AbortController();
    const state = { expired: false };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = (ms: number): void => {
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => {
        state.expired = true;
        controller.abort(new DOMException('The operation timed out.', 'TimeoutError'));
      }, ms);
    };
    arm(idleMs);
    const unsubscribe = this.onConsoleEvent(renewOn, (event) => {
      const phase = (event.data as { type?: unknown; phase?: unknown } | undefined);
      const waitsForReady = renewOn === GATEWAY_PACKAGES_PROGRESS && phase?.type === 'phase'
        && typeof phase.phase === 'string' && READY_WAIT_PHASES.has(phase.phase);
      arm(waitsForReady ? Math.max(idleMs, MAX_INSTANCE_READY_WAIT_MS + 60_000) : idleMs);
    });
    return {
      signal: controller.signal,
      get expired() { return state.expired; },
      dispose: () => {
        if (timer !== undefined) clearTimeout(timer);
        unsubscribe();
      },
    };
  }

  isConnected(): boolean {
    return this.state === ConnectionState.CONNECTED;
  }

  getState(): ConnectionState {
    return this.state;
  }

  /**
   * Keeps the page from reloading on `hmr:reload` / `system:restarting` until the returned
   * release is called (idempotent). A dependency transaction stops and starts the instance, whose
   * new generation asks every Console to reload: without a hold the page reloads mid-transaction
   * and its receipt (result, failure reason, 需要配置 cards) is lost. A reload asked for while
   * held runs once the last hold is released and no transaction is running.
   */
  holdReload(): () => void {
    const hold = Symbol('reload-hold');
    this.reloadHolds.add(hold);
    return () => {
      if (this.reloadHolds.delete(hold)) this.flushReload();
    };
  }

  /** A reload is waiting for {@link holdReload} releases or a running dependency transaction. */
  get reloadDeferred(): boolean {
    return this.pendingReload;
  }

  private requestReload(delayMs: number): void {
    if (this.reloadHolds.size || this.packageTransactions.size) {
      if (!this.pendingReload) console.info('[HMR] Reload deferred until the dependency transaction result is dismissed');
      this.pendingReload = true;
      return;
    }
    this.pendingReload = false;
    // A delayed reload checks again when it fires: a transaction or hold may have started meanwhile.
    if (delayMs > 0) setTimeout(() => { if (!this.disposed) this.requestReload(0); }, delayMs);
    else window.location.reload();
  }

  private flushReload(): void {
    if (!this.pendingReload || this.disposed || this.reloadHolds.size || this.packageTransactions.size) return;
    console.info('[HMR] Reloading after the dependency transaction');
    this.requestReload(0);
  }

  /** Follows `gateway.packages.progress` so a reload never lands while a transaction runs. */
  private trackPackageTransaction(data: unknown): void {
    const event = data && typeof data === 'object' ? data as { type?: unknown; id?: unknown } : undefined;
    if (typeof event?.id !== 'string') return;
    const previous = this.packageTransactions.get(event.id);
    if (previous) clearTimeout(previous);
    if (event.type === 'result') {
      if (this.packageTransactions.delete(event.id)) this.flushReload();
      return;
    }
    // Only a transaction seen starting is tracked: a late event of an unseen one must not hold reloads.
    if (event.type !== 'start' && !previous) return;
    // A lost result must not hold reloads for ever: any event of the transaction renews the wait.
    // Gateway frames are not replayed from history, so a result sent while the stream reconnects
    // across the instance restart is lost; a tab that only watched the transaction then reloads
    // after this quiet period (the tab that ran it holds the page through holdReload anyway).
    const expiry = setTimeout(() => {
      this.packageTransactions.delete(event.id as string);
      this.flushReload();
    }, this.config.packageOperationTimeout);
    (expiry as { unref?: () => void }).unref?.();
    this.packageTransactions.set(event.id, expiry);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disconnect();
    this.disposed = true;
    for (const timer of this.packageTransactions.values()) clearTimeout(timer);
    this.packageTransactions.clear();
    this.reloadHolds.clear();
    this.withdrawReloadHold?.();
    this.pendingReload = false;
    this.connectedListeners.clear();
    this.eventListeners.clear();
    this.recoveryGapListeners.clear();
  }

  async getConfig(pluginName: string) {
    return this.sendRequest<unknown>({ type: CONFIG_RPC.GET, pluginName });
  }
  async planPluginInstall(packageName: string) {
    return this.sendRequest<{
      packageName: string;
      instanceKey: string;
      alreadyDeclared: boolean;
      alreadyInstalled: boolean;
      restartRequired: boolean;
      changes: { packageManifest: string; config: string };
      warnings: string[];
    }>({ type: PLUGIN_RPC.PLAN_INSTALL, packageName });
  }
  /**
   * Installs packages as a gateway dependency transaction (`gateway.packages.install`, ADR 0054
   * §4): the gateway stops the instance, runs the package manager, starts the instance again and
   * rolls back on failure. `packages` entries are `name` or `name@<range | dist-tag>`. A rolled
   * back transaction resolves with `ok: false`; plugins whose configuration is incomplete are
   * installed but not declared and listed in `needsConfiguration` (declare them with
   * `gateway.plugins.declare`).
   */
  async installPlugin(
    packages: string | readonly string[],
    request: Omit<GatewayPackagesInstallRequest, 'packages'> = {},
    options?: ConsoleRequestOptions,
  ) {
    return this.sendRequest<GatewayPackageTransactionResult>({
      type: GATEWAY_RPC.INSTALL,
      data: { ...request, packages: packageList(packages) },
    }, this.packageOperation(options));
  }
  async planPluginUninstall(packageName: string) {
    return this.sendRequest<{
      packageName: string;
      instanceKey: string;
      installed: boolean;
      declared: boolean;
      hasConfig: boolean;
      restartRequired: boolean;
    }>({ type: PLUGIN_RPC.PLAN_UNINSTALL, packageName });
  }
  /** Uninstalls packages as a gateway dependency transaction (`gateway.packages.uninstall`). */
  async uninstallPlugin(
    packages: string | readonly string[],
    request: Omit<GatewayPackagesUninstallRequest, 'packages'> = {},
    options?: ConsoleRequestOptions,
  ) {
    return this.sendRequest<GatewayPackageTransactionResult>({
      type: GATEWAY_RPC.UNINSTALL,
      data: { ...request, packages: packageList(packages) },
    }, this.packageOperation(options));
  }
  async planPluginUpdate(packageName: string, targetVersion: string) {
    return this.sendRequest<{
      packageName: string;
      instanceKey: string;
      currentVersion: string | null;
      targetVersion: string;
      installed: boolean;
      declared: boolean;
      alreadyCurrent: boolean;
      restartRequired: boolean;
    }>({ type: PLUGIN_RPC.PLAN_UPDATE, packageName, targetVersion });
  }
  /**
   * Updates one package to an exact version as a gateway dependency transaction
   * (`gateway.packages.update` with `name@version`; the installed version is verified).
   */
  async updatePlugin(
    packageName: string,
    targetVersion: string,
    request: Omit<GatewayPackagesUpdateRequest, 'packages'> = {},
    options?: ConsoleRequestOptions,
  ) {
    return this.sendRequest<GatewayPackageTransactionResult>({
      type: GATEWAY_RPC.UPDATE,
      data: { ...request, packages: [`${packageName}@${targetVersion}`] },
    }, this.packageOperation(options));
  }
  /** What a gateway dependency transaction would do (`gateway.packages.plan`); changes nothing. */
  async planPackages(operation: GatewayPackageOperation, packages: string | readonly string[] | 'all') {
    return this.sendRequest<GatewayPackagePlan>({
      type: GATEWAY_RPC.PLAN,
      data: { operation, packages: packages === 'all' ? 'all' : packageList(packages) },
    });
  }
  async validatePluginConfig(pluginName: string, data: unknown) {
    return this.sendRequest<{
      valid: boolean;
      errors: Array<{ path: string; message: string }>;
      missingEnv: string[];
    }>({ type: PLUGIN_RPC.VALIDATE_CONFIG, pluginName, data });
  }
  async diagnosePlugin(pluginName: string) {
    return this.sendRequest<{
      pluginName: string;
      plan: unknown;
      validation: { valid: boolean; errors: Array<{ path: string; message: string }>; missingEnv: string[] };
    }>({ type: PLUGIN_RPC.DIAGNOSE, pluginName });
  }
  /**
   * Global plugin on / off (`disable_plugins`, `plugin.manage`): the gateway answers it as an
   * enable / disable transaction (ADR 0054 §4, addendum 2026-11-15): written, then applied in the
   * running instance without a restart, or — when the plugin needs it or the in-place apply fails —
   * the instance is stopped and started, rolled back on failure. It gets the package-transaction
   * deadline. `restartRequired` is true only when the instance was restarted for the change; how it took
   * effect is `transaction.plugin.apply` (`hot` / `restart` / `none`, with `restartReason` /
   * `restartDetail`) on newer gateways; `transaction` is the gateway transaction result.
   */
  async setPluginEnabled(instanceKey: string, enabled: boolean, options?: ConsoleRequestOptions) {
    return this.sendRequest<{
      success: boolean;
      instanceKey: string;
      enabled: boolean;
      disabled: string[];
      restartRequired: boolean;
      message: string;
      transaction?: GatewayPackageTransactionResult;
    }>({ type: PLUGIN_RPC.SET_ENABLED, instanceKey, enabled }, this.packageOperation(options));
  }
  async listPlugins() {
    return this.getRest<Array<Record<string, unknown>>>('/api/plugins');
  }
  async searchMarketplace(query: {
    keyword?: string;
    category?: string;
    official?: boolean;
    page?: number;
    pageSize?: number;
  } = {}) {
    const params = new URLSearchParams();
    const normalized = {
      q: query.keyword,
      category: query.category,
      official: query.official,
      page: query.page,
      size: query.pageSize,
    };
    for (const [key, value] of Object.entries(normalized)) {
      if (value !== undefined) params.set(key, String(value));
    }
    return this.getRest<unknown>(`/pub/marketplace/search${params.size ? `?${params}` : ''}`);
  }
  async getMarketplacePlugin(packageName: string) {
    return this.getRest<unknown>(`/pub/marketplace/detail/${encodeURIComponent(packageName)}`);
  }
  async getPluginUpdates() {
    return this.getRest<Array<Record<string, unknown>>>('/api/marketplace/updates');
  }
  async testEndpoint(adapter: string, endpointKey: string) {
    return this.sendRequest<{
      reachable: boolean;
      connected: boolean;
      status?: 'online' | 'offline';
      phase: string;
      pendingLogin?: boolean;
      latencyMs: number;
      message: string;
    }>({ type: ENDPOINT_RPC.TEST, adapter, endpointKey });
  }
  async setConfig(pluginName: string, config: unknown) {
    return this.sendRequest<{ success?: boolean; reloaded?: boolean; message?: string }>({
      type: CONFIG_RPC.SET,
      pluginName,
      data: config,
    });
  }
  /**
   * Scoped path write. Resolves with `status: 'saved' | 'conflict' | 'invalid'`; a conflict
   * carries the latest revision and values so the page can show them before retrying.
   */
  async patchConfig(request: ConsoleConfigPatchRequest) {
    return this.sendRequest<ConsoleConfigPatchResult>({
      type: CONFIG_RPC.PATCH,
      ...request,
    });
  }
  async getSchema(pluginName: string) {
    return this.sendRequest<unknown>({ type: "schema:get", pluginName });
  }
  async getAllConfigs() {
    return this.sendRequest<Record<string, unknown>>({ type: CONFIG_RPC.GET_ALL });
  }
  async getAllSchemas() {
    return this.sendRequest<Record<string, unknown>>({ type: "schema:get-all" });
  }
  async getConfigSource() {
    return this.sendRequest<ConsoleConfigSource>({ type: CONFIG_RPC.GET_SOURCE });
  }
  async replaceConfigSource(source: string, expectedRevision: string) {
    return this.sendRequest<{
      success: boolean;
      revision: string;
      restartRequired: boolean;
      message?: string;
    }>({
      type: CONFIG_RPC.REPLACE_SOURCE,
      source,
      expectedRevision,
    });
  }
  async getEnvList() {
    return this.sendRequest<{ files: Array<{ name: string; exists: boolean }> }>({ type: ENV_RPC.LIST });
  }
  /**
   * `env:get`. A Host that masks values (#1250) answers {@link ConsoleEnvFileView} (its `content` is
   * the masked file); an older Host answers `{ content }` with the file as written.
   */
  async getEnvFile(filename: string) {
    return this.sendRequest<ConsoleEnvFileView | { content: string }>({ type: ENV_RPC.GET, filename });
  }
  /** `env:reveal`: one variable as written. Needs `ops.env.write` + `ops.env.read`; the Host audits it. */
  async revealEnvValue(filename: string, key: string) {
    return this.sendRequest<ConsoleEnvRevealResult>({ type: ENV_RPC.REVEAL, filename, key });
  }
  /** `env:save` by key: only the submitted keys change on disk. */
  async saveEnvChanges(filename: string, changes: readonly ConsoleEnvChange[]) {
    return this.sendRequest<ConsoleEnvSaveResult>({ type: ENV_RPC.SAVE, filename, changes });
  }
  /**
   * Whole-file `env:save` (`mode: 'replace'`). A Host that masks values refuses content holding mask
   * placeholders, so saving back what {@link getEnvFile} returned fails there; use
   * {@link saveEnvChanges} instead.
   */
  async saveEnvFile(filename: string, content: string) {
    return this.sendRequest<{ success: boolean; message?: string }>({ type: ENV_RPC.SAVE, filename, content, mode: "replace" });
  }
  async getFileTree() {
    return this.sendRequest<{ tree: import("./types.js").FileTreeNode[] }>({ type: "files:tree" });
  }
  async readFile(filePath: string) {
    return this.sendRequest<{ content: string; size: number }>({ type: "files:read", filePath });
  }
  async saveFile(filePath: string, content: string) {
    return this.sendRequest<{ success: boolean; message?: string }>({ type: "files:save", filePath, content });
  }
  async getDbInfo() {
    return this.sendRequest<import("./types.js").DatabaseInfo>({ type: "db:info" });
  }
  async getDbTables() {
    return this.sendRequest<{ tables: import("./types.js").TableInfo[] }>({ type: "db:tables" });
  }
  async dbSelect(table: string, page?: number, pageSize?: number, where?: unknown) {
    return this.sendRequest<import("./types.js").SelectResult>({ type: "db:select", table, page, pageSize, where });
  }
  async dbInsert(table: string, row: unknown) {
    return this.sendRequest<{ success: boolean }>({ type: "db:insert", table, row });
  }
  async dbUpdate(table: string, row: unknown, where: unknown) {
    return this.sendRequest<{ success: boolean; affected: number }>({ type: "db:update", table, row, where });
  }
  async dbDelete(table: string, where: unknown) {
    return this.sendRequest<{ success: boolean; deleted: number }>({ type: "db:delete", table, where });
  }
  async dbDropTable(table: string) {
    return this.sendRequest<{ success: boolean }>({ type: "db:drop-table", table });
  }
  async kvGet(table: string, key: string) {
    return this.sendRequest<{ key: string; value: unknown }>({ type: "db:kv:get", table, key });
  }
  async kvSet(table: string, key: string, value: unknown, ttl?: number) {
    return this.sendRequest<{ success: boolean }>({ type: "db:kv:set", table, key, value, ttl });
  }
  async kvDelete(table: string, key: string) {
    return this.sendRequest<{ success: boolean }>({ type: "db:kv:delete", table, key });
  }
  async kvGetEntries(table: string) {
    return this.sendRequest<{ entries: import("./types.js").KvEntry[] }>({ type: "db:kv:entries", table });
  }

  /**
   * These RPCs run the package manager on the Host and routinely outlast the default timeout: the
   * timeout is an idle one, renewed by every transaction progress event (and stretched while the
   * instance is starting). When it still expires, the result is unknown, not a failure.
   */
  private packageOperation(options?: ConsoleRequestOptions): ConsoleRequestOptions {
    return { timeoutMs: options?.timeoutMs ?? this.config.packageOperationTimeout, renewOn: options?.renewOn ?? GATEWAY_PACKAGES_PROGRESS };
  }

  private async getRest<T>(path: string): Promise<T> {
    const auth = captureAuthRequest();
    const token = auth.token;
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await this.config.fetch(resolveApiUrl(path), {
      headers,
      signal: AbortSignal.timeout(this.config.requestTimeout),
    });
    const body = await response.json() as { success?: boolean; data?: T; error?: string };
    if (!response.ok || body.success === false) {
      if (response.status === 401) handleUnauthorized(auth);
      throw new ConsoleTransportError(body.error ?? `HTTP ${response.status}`, 'SERVER_ERROR', undefined, readConsoleErrorDetails(body, response.status));
    }
    return body.data as T;
  }

  private setState(newState: ConnectionState): void {
    this.state = newState;
  }

  private handleBroadcast(message: ConsoleTransportMessage): void {
    const t = message.type;
    if (
      t === SIDE_EVENT_PUSH.REQUEST_RECEIVE
      || t === SIDE_EVENT_PUSH.NOTICE_RECEIVE
      || t === SIDE_EVENT_PUSH.MESSAGE_RECEIVE
    ) {
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("zhin-console-bot-push", { detail: message }));
      }
      return;
    }
    if (t === GATEWAY_PACKAGES_PROGRESS && message.delivery !== 'history') {
      this.trackPackageTransaction(message.data);
      return;
    }
    if (t === "hmr:reload" && message.delivery !== 'history') {
      console.info(`[HMR] File changed, reloading...`);
      this.requestReload(0);
      return;
    }
    if (t === "system:restarting" && message.delivery !== 'history') {
      console.info("[System] Server restarting, will reload shortly...");
      this.requestReload(3000);
      return;
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectAttempts >= this.config.maxReconnectAttempts) {
      this.setState(ConnectionState.ERROR);
      this.notifyConnection(false);
      return;
    }
    this.reconnectAttempts++;
    // Keep / restore RECONNECTING so the timer callback's state guard passes.
    if (this.state !== ConnectionState.RECONNECTING) {
      this.setState(ConnectionState.RECONNECTING);
    }
    const delay = this.config.reconnectInterval * this.reconnectAttempts;
    this.clearReconnectTimer();
    this.reconnectTimer = setTimeout(() => {
      if (
        this.state === ConnectionState.RECONNECTING
        || this.state === ConnectionState.DISCONNECTED
      ) {
        this.connect();
      }
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private assertActive(): void {
    if (this.disposed) throw new Error('ConsoleTransport has been disposed');
  }

  private isCurrentConnection(generation: number): boolean {
    return !this.disposed && generation === this.connectionGeneration;
  }
}

function eventCursorStorageKey(): string {
  return `zhin.console.event-cursor:${getApiBase()}`;
}

function readEventCursor(): ConsoleEventCursor | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const parsed = JSON.parse(localStorage.getItem(eventCursorStorageKey()) ?? 'null') as Partial<ConsoleEventCursor> | null;
    return parsed
      && typeof parsed.runtimeId === 'string'
      && Number.isSafeInteger(parsed.eventId)
      && (parsed.eventId ?? -1) >= 0
      ? { runtimeId: parsed.runtimeId, eventId: parsed.eventId as number }
      : null;
  } catch {
    return null;
  }
}

function writeEventCursor(cursor: ConsoleEventCursor): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(eventCursorStorageKey(), JSON.stringify(cursor));
  } catch {
    // HTTP history remains available when browser storage is unavailable.
  }
}

function packageList(packages: string | readonly string[]): readonly string[] {
  return typeof packages === 'string' ? [packages] : packages;
}
