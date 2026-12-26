import { PluginConsoleRpcError, sleep } from 'zhin.js';
import type { AdapterInstance, AdapterMutationResult } from 'zhin.js/adapter';
import { DEFAULT_API_BASE_URL, IlinkClientMetadata } from './ilink-meta.js';
import { isWeixinIlinkSdkLogLevel } from './ilink-logger.js';
import {
  DEFAULT_ILINK_BOT_TYPE,
  fetchQRCode,
  pollQRStatus,
  type QRCodeResponse,
  type StatusResponse,
} from './login.js';

const DEFAULT_MAX_REFRESHES = 5;
const DEFAULT_POLL_DELAY_MS = 500;
const DEFAULT_QR_TTL_MS = 240_000;
const DEFAULT_LOGIN_WAIT_MS = 480_000;

export type IlinkConsoleQrPhase =
  | 'idle'
  | 'waiting'
  | 'scanned'
  | 'saved'
  | 'needs_save'
  | 'expired'
  | 'cancelled'
  | 'failed';

export interface IlinkQrPendingConfirm {
  readonly botToken: string;
  readonly baseUrl: string;
  readonly ilinkBotId?: string;
  readonly ilinkUserId?: string;
  readonly endpointId: string;
  readonly targetInstanceId?: string;
  readonly config: Readonly<Record<string, unknown>>;
  readonly wasEnabled: boolean;
}

export interface IlinkConsoleQrState {
  phase: IlinkConsoleQrPhase;
  url?: string;
  qrcode?: string;
  startedAt?: number;
  expiresAt?: number;
  refreshCount: number;
  targetInstanceId?: string;
  requestedEndpointId?: string;
  savedEndpointId?: string;
  error?: string;
  pendingConfirm?: IlinkQrPendingConfirm;
  captured?: {
    readonly adapterId: string;
    readonly generation: number;
    readonly revision: number | null;
  };
  abort?: AbortController;
  refreshWaiter?: {
    resolve: (qr: { readonly url: string; readonly qrcode: string; readonly expiresAt: number }) => void;
    reject: (err: Error) => void;
  };
  requestManualRefresh?: () => void;
  runPromise?: Promise<void>;
}

export interface IlinkQrTransportDeps {
  readonly fetchQRCode?: typeof fetchQRCode;
  readonly pollQRStatus?: typeof pollQRStatus;
  readonly pollDelayMs?: number;
  readonly qrTtlMs?: number;
  readonly loginTimeoutMs?: number;
  readonly maxExpiredRefreshes?: number;
}

export function createWeixinIlinkConsoleQrState(): IlinkConsoleQrState {
  return {
    phase: 'idle',
    refreshCount: 0,
  };
}

function sanitizeEndpointIdSegment(raw: string): string {
  const cleaned = raw.trim().replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned || `weixin-${Date.now().toString(36)}`;
}

function resolveAvailableEndpointId(
  adapter: AdapterInstance,
  requestedId: string | undefined,
  ilinkBotId: string | undefined,
): string {
  const existing = new Set(adapter.list().filter(r => !r.removed).map(r => r.endpointId));
  if (requestedId?.trim()) {
    const trimmed = requestedId.trim();
    if (existing.has(trimmed)) {
      throw new PluginConsoleRpcError('conflict', `账号标识「${trimmed}」已存在，请核对账号清单或换一个 ID 或使用「重新扫码」`);
    }
    return trimmed;
  }
  const base = ilinkBotId?.trim() ? `ilink-${sanitizeEndpointIdSegment(ilinkBotId)}` : `ilink-${Date.now().toString(36)}`;
  if (!existing.has(base)) return base;
  let suffix = 2;
  while (existing.has(`${base}-${suffix}`)) suffix += 1;
  return `${base}-${suffix}`;
}

export interface StartIlinkQrParams {
  readonly adapter: AdapterInstance;
  readonly generation: number;
  readonly revision: number | null;
  readonly requestedId?: string;
  readonly targetInstanceId?: string;
  readonly baseUrl?: string;
  readonly botAgent?: string;
  readonly logLevel?: string;
  readonly hasCommandPrefix: boolean;
  readonly commandPrefix?: string;
  readonly baseConfig: Readonly<Record<string, unknown>>;
  readonly wasEnabled: boolean;
}

export function clearIlinkQrRun(state: IlinkConsoleQrState, phase: IlinkConsoleQrPhase = 'cancelled'): void {
  state.abort?.abort();
  state.abort = undefined;
  state.requestManualRefresh = undefined;
  if (state.refreshWaiter) {
    state.refreshWaiter.reject(new PluginConsoleRpcError('conflict', '扫码登录已取消'));
    state.refreshWaiter = undefined;
  }
  state.phase = phase;
  state.pendingConfirm = undefined;
  state.captured = undefined;
  state.url = undefined;
  state.qrcode = undefined;
  state.expiresAt = undefined;
  state.targetInstanceId = undefined;
  state.requestedEndpointId = undefined;
}

export async function startIlinkConsoleQr(
  state: IlinkConsoleQrState,
  params: StartIlinkQrParams,
  deps: IlinkQrTransportDeps = {},
): Promise<{ readonly url: string; readonly qrcode: string; readonly expiresAt: number; readonly endpointId?: string }> {
  clearIlinkQrRun(state, 'idle');

  const fetchQrFn = deps.fetchQRCode ?? fetchQRCode;
  const pollStatusFn = deps.pollQRStatus ?? pollQRStatus;
  const pollDelayMs = deps.pollDelayMs ?? DEFAULT_POLL_DELAY_MS;
  const qrTtlMs = deps.qrTtlMs ?? DEFAULT_QR_TTL_MS;
  const loginTimeoutMs = deps.loginTimeoutMs ?? DEFAULT_LOGIN_WAIT_MS;
  const maxRefreshes = deps.maxExpiredRefreshes ?? DEFAULT_MAX_REFRESHES;

  const baseUrl = params.baseUrl?.trim() || DEFAULT_API_BASE_URL;
  const botAgent = params.botAgent?.trim() || undefined;
  const metadata = new IlinkClientMetadata({ botAgent });
  const abort = new AbortController();

  let initialQr: QRCodeResponse;
  try {
    initialQr = await fetchQrFn(baseUrl, DEFAULT_ILINK_BOT_TYPE, metadata, abort.signal);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    state.phase = 'failed';
    state.error = message;
    throw new PluginConsoleRpcError('unavailable', `获取微信 iLink 登录二维码失败: ${message}`);
  }

  const now = Date.now();
  const initialUrl = initialQr.qrcode_img_content || initialQr.qrcode;
  const initialExpiresAt = now + qrTtlMs;

  state.phase = 'waiting';
  state.url = initialUrl;
  state.qrcode = initialQr.qrcode;
  state.startedAt = now;
  state.expiresAt = initialExpiresAt;
  state.refreshCount = 0;
  state.targetInstanceId = params.targetInstanceId;
  state.requestedEndpointId = params.requestedId;
  state.savedEndpointId = undefined;
  state.error = undefined;
  state.pendingConfirm = undefined;
  state.abort = abort;
  state.captured = {
    adapterId: params.adapter.descriptor.id,
    generation: params.generation,
    revision: params.revision,
  };

  let currentQr = initialQr;
  let currentBaseUrl = baseUrl;
  let sleepAbort: AbortController | undefined;
  let manualRefreshRequested = false;

  state.requestManualRefresh = () => {
    manualRefreshRequested = true;
    sleepAbort?.abort();
  };

  const refreshQr = async (): Promise<{ readonly url: string; readonly qrcode: string; readonly expiresAt: number }> => {
    manualRefreshRequested = false;
    state.refreshCount += 1;
    currentQr = await fetchQrFn(baseUrl, DEFAULT_ILINK_BOT_TYPE, metadata, abort.signal);
    currentBaseUrl = baseUrl;
    const nextUrl = currentQr.qrcode_img_content || currentQr.qrcode;
    const nextExpiresAt = Date.now() + qrTtlMs;
    state.url = nextUrl;
    state.qrcode = currentQr.qrcode;
    state.expiresAt = nextExpiresAt;
    state.phase = 'waiting';
    state.error = undefined;
    if (state.refreshWaiter) {
      state.refreshWaiter.resolve({ url: nextUrl, qrcode: currentQr.qrcode, expiresAt: nextExpiresAt });
      state.refreshWaiter = undefined;
    }
    return { url: nextUrl, qrcode: currentQr.qrcode, expiresAt: nextExpiresAt };
  };

  const buildNextConfig = (creds: { readonly botToken: string; readonly baseUrl: string }): Record<string, unknown> => {
    const next: Record<string, unknown> = {
      ...params.baseConfig,
      botToken: creds.botToken,
      baseUrl: creds.baseUrl,
    };
    if (params.logLevel && isWeixinIlinkSdkLogLevel(params.logLevel)) {
      next.logLevel = params.logLevel;
    }
    if (params.hasCommandPrefix) {
      next.commandPrefix = params.commandPrefix ?? '';
    }
    return next;
  };

  const commitConfirmed = async (pending: IlinkQrPendingConfirm, revision: number | null): Promise<AdapterMutationResult> => {
    if (pending.targetInstanceId) {
      const replaced = await params.adapter.replace(
        pending.targetInstanceId,
        revision,
        { endpointId: pending.endpointId, config: pending.config },
        { waitForExecution: false },
      );
      if (pending.wasEnabled) {
        const addedEntry = replaced.endpoints.find(
          ep => ep.endpointId === pending.endpointId && !ep.removed && ep.instanceId !== pending.targetInstanceId,
        ) ?? replaced.endpoints.find(ep => ep.endpointId === pending.endpointId && !ep.removed);
        if (addedEntry) {
          await params.adapter.start(addedEntry.instanceId, replaced.revision, { waitForExecution: false });
        }
      }
      return replaced;
    }
    return params.adapter.add(
      revision,
      { endpointId: pending.endpointId, config: pending.config },
      { waitForExecution: false },
    );
  };

  state.runPromise = (async () => {
    const deadline = Date.now() + loginTimeoutMs;
    try {
      while (!abort.signal.aborted && Date.now() < deadline) {
        if (manualRefreshRequested) {
          await refreshQr();
          continue;
        }

        const pollAbort = new AbortController();
        sleepAbort = pollAbort;
        const stepSignal = AbortSignal.any([abort.signal, pollAbort.signal]);
        let status: StatusResponse;
        try {
          status = await pollStatusFn(currentBaseUrl, currentQr.qrcode, metadata, stepSignal);
        } catch (err) {
          if (manualRefreshRequested && !abort.signal.aborted) {
            await refreshQr();
            continue;
          }
          if (abort.signal.aborted) return;
          throw err;
        }

        if (abort.signal.aborted) return;

        const redirectHost = status.redirect_host?.trim();
        if (status.status === 'scaned_but_redirect' && redirectHost) {
          currentBaseUrl = redirectHost.startsWith('http') ? redirectHost : `https://${redirectHost}`;
        }

        if (status.status === 'scaned' || status.status === 'scaned_but_redirect') {
          state.phase = 'scanned';
        } else if (status.status === 'expired') {
          if (state.refreshCount < maxRefreshes) {
            await refreshQr();
            continue;
          }
          state.phase = 'expired';
          state.error = '二维码多次过期，请重新启动扫码流程';
          state.requestManualRefresh = undefined;
          return;
        } else if (status.status === 'confirmed' || status.status === 'binded_redirect') {
          const token = status.bot_token?.trim();
          if (!token) {
            state.phase = 'failed';
            state.error = '扫码确认成功，但服务端未返回 bot_token';
            return;
          }
          const finalBaseUrl = status.baseurl?.trim() || currentBaseUrl;
          const endpointId = params.targetInstanceId
            ? (params.requestedId?.trim() || params.adapter.list().find(r => r.instanceId === params.targetInstanceId)?.endpointId || resolveAvailableEndpointId(params.adapter, undefined, status.ilink_endpoint_id))
            : resolveAvailableEndpointId(params.adapter, params.requestedId, status.ilink_endpoint_id);
          const pending: IlinkQrPendingConfirm = {
            botToken: token,
            baseUrl: finalBaseUrl,
            ilinkBotId: status.ilink_endpoint_id,
            ilinkUserId: status.ilink_user_id,
            endpointId,
            ...(params.targetInstanceId ? { targetInstanceId: params.targetInstanceId } : {}),
            config: buildNextConfig({ botToken: token, baseUrl: finalBaseUrl }),
            wasEnabled: params.wasEnabled,
          };

          const capturedRevision = state.captured?.revision ?? null;
          if (params.adapter.revision !== capturedRevision) {
            state.pendingConfirm = pending;
            state.phase = 'needs_save';
            state.url = undefined;
            state.qrcode = undefined;
            state.savedEndpointId = endpointId;
            state.requestManualRefresh = undefined;
            return;
          }

          try {
            await commitConfirmed(pending, capturedRevision);
            state.phase = 'saved';
            state.savedEndpointId = endpointId;
            state.url = undefined;
            state.qrcode = undefined;
            state.pendingConfirm = undefined;
            state.requestManualRefresh = undefined;
            return;
          } catch (commitErr) {
            const msg = commitErr instanceof Error ? commitErr.message : String(commitErr);
            state.pendingConfirm = pending;
            state.phase = 'needs_save';
            state.error = msg;
            state.savedEndpointId = endpointId;
            state.requestManualRefresh = undefined;
            return;
          }
        }

        const waitController = new AbortController();
        sleepAbort = waitController;
        try {
          await sleep(pollDelayMs, AbortSignal.any([abort.signal, waitController.signal]));
        } catch {
          if (manualRefreshRequested && !abort.signal.aborted) {
            await refreshQr();
            continue;
          }
          if (abort.signal.aborted) return;
        }
      }

      if (!abort.signal.aborted) {
        state.phase = 'expired';
        state.error = '微信扫码登录超时，请重新获取二维码';
        state.requestManualRefresh = undefined;
      }
    } catch (err) {
      if (abort.signal.aborted) return;
      const msg = err instanceof Error ? err.message : String(err);
      state.phase = 'failed';
      state.error = msg;
      state.requestManualRefresh = undefined;
      if (state.refreshWaiter) {
        state.refreshWaiter.reject(err instanceof Error ? err : new Error(msg));
        state.refreshWaiter = undefined;
      }
    } finally {
      sleepAbort = undefined;
    }
  })();

  return {
    url: initialUrl,
    qrcode: initialQr.qrcode,
    expiresAt: initialExpiresAt,
    ...(params.requestedId ? { endpointId: params.requestedId } : {}),
  };
}

export async function refreshIlinkConsoleQr(
  state: IlinkConsoleQrState,
): Promise<{ readonly url: string; readonly qrcode: string; readonly expiresAt: number }> {
  if (!state.requestManualRefresh || (state.phase !== 'waiting' && state.phase !== 'scanned')) {
    throw new PluginConsoleRpcError('invalid_input', '当前没有等待扫码中的二维码会话');
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (state.refreshWaiter) {
        state.refreshWaiter = undefined;
        reject(new PluginConsoleRpcError('unavailable', '刷新二维码超时'));
      }
    }, 10_000);
    state.refreshWaiter = {
      resolve: (qr) => {
        clearTimeout(timer);
        resolve(qr);
      },
      reject: (err) => {
        clearTimeout(timer);
        reject(err);
      },
    };
    state.requestManualRefresh?.();
  });
}

export async function commitPendingIlinkQr(
  state: IlinkConsoleQrState,
  adapter: AdapterInstance,
  revision: number | null,
  options: { readonly signal?: AbortSignal; readonly waitForExecution: boolean; readonly beforeCommit: () => void },
): Promise<{ readonly endpointId: string; readonly mutation: AdapterMutationResult }> {
  const pending = state.pendingConfirm;
  if (!pending) {
    throw new PluginConsoleRpcError('invalid_input', '当前没有待确认保存的扫码凭据');
  }
  const mutation = pending.targetInstanceId
    ? await adapter.replace(
      pending.targetInstanceId,
      revision,
      { endpointId: pending.endpointId, config: pending.config },
      options,
    )
    : await adapter.add(
      revision,
      { endpointId: pending.endpointId, config: pending.config },
      options,
    );
  if (pending.targetInstanceId && pending.wasEnabled) {
    const nextEntry = mutation.endpoints.find(
      ep => ep.endpointId === pending.endpointId && !ep.removed && ep.instanceId !== pending.targetInstanceId,
    ) ?? mutation.endpoints.find(ep => ep.endpointId === pending.endpointId && !ep.removed);
    if (nextEntry) {
      await adapter.start(nextEntry.instanceId, mutation.revision, { waitForExecution: false });
    }
  }
  state.pendingConfirm = undefined;
  state.phase = 'saved';
  state.savedEndpointId = pending.endpointId;
  state.error = undefined;
  return { endpointId: pending.endpointId, mutation };
}
