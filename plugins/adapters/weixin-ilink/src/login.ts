/**
 * Resolve iLink bot credentials (config / endpoint state / QR login).
 * Supports interactive QR login with optional LoginAssist flow reporting and auto-refresh.
 */
import { sleep } from 'zhin.js';
import type { LoginAssist, LoginAssistEndpointIdentity, LoginFlow } from '@zhin.js/core';
import { apiGetFetch, apiPostFetch } from './ilink-api.js';
import type { IlinkClientMetadata } from './ilink-meta.js';
import { logger } from './ilink-logger.js';
import {
  type WeixinIlinkCredentials,
  type WeixinIlinkStateStore,
} from './credentials.js';
import type { ResolvedWeixinIlinkConfig } from './protocol.js';

export const DEFAULT_ILINK_BOT_TYPE = '3';
const QR_LONG_POLL_TIMEOUT_MS = 35_000;
const LOGIN_TIMEOUT_MS = 480_000;
const QR_DISPLAY_TTL_MS = 240_000;
const DEFAULT_MAX_EXPIRED_REFRESHES = 5;

export interface QRCodeResponse {
  qrcode: string;
  qrcode_img_content: string;
}

export interface StatusResponse {
  status:
    | 'wait'
    | 'scaned'
    | 'confirmed'
    | 'expired'
    | 'scaned_but_redirect'
    | 'need_verifycode'
    | 'verify_code_blocked'
    | 'binded_redirect';
  bot_token?: string;
  ilink_endpoint_id?: string;
  baseurl?: string;
  ilink_user_id?: string;
  redirect_host?: string;
}

export interface WeixinIlinkQrEvent {
  readonly qrcode: string;
  readonly qrcodeUrl: string;
  readonly expiresAt: number;
  readonly refreshCount: number;
}

export interface WeixinIlinkQrLoginOptions {
  readonly refreshOnExpired?: boolean;
  readonly maxExpiredRefreshes?: number;
  readonly loginAssist?: LoginAssist;
  readonly endpointKey?: string;
  readonly owner?: object;
  readonly endpointIdentity?: LoginAssistEndpointIdentity;
  readonly onFlow?: (flow: LoginFlow) => void;
  readonly onQrCode?: (event: WeixinIlinkQrEvent) => void;
  readonly onStatus?: (status: StatusResponse['status']) => void;
  readonly registerRefreshTrigger?: (trigger: () => void) => () => void;
}

function getLocalBotTokenList(): string[] {
  return [];
}

export async function fetchQRCode(
  apiBaseUrl: string,
  botType: string,
  metadata: IlinkClientMetadata,
  signal?: AbortSignal,
): Promise<QRCodeResponse> {
  const rawText = await apiPostFetch({
    baseUrl: apiBaseUrl,
    metadata,
    endpoint: `ilink/bot/get_bot_qrcode?bot_type=${encodeURIComponent(botType)}`,
    body: JSON.stringify({
      local_token_list: getLocalBotTokenList(),
      base_info: metadata.buildBaseInfo(),
    }),
    label: 'fetchQRCode',
    abortSignal: signal,
  });
  return JSON.parse(rawText) as QRCodeResponse;
}

export async function pollQRStatus(
  apiBaseUrl: string,
  qrcode: string,
  metadata: IlinkClientMetadata,
  signal?: AbortSignal,
): Promise<StatusResponse> {
  try {
    const endpoint = `ilink/bot/get_qrcode_status?qrcode=${encodeURIComponent(qrcode)}`;
    const rawText = await apiGetFetch({
      baseUrl: apiBaseUrl,
      metadata,
      endpoint,
      timeoutMs: QR_LONG_POLL_TIMEOUT_MS,
      label: 'pollQRStatus',
      abortSignal: signal,
    });
    return JSON.parse(rawText) as StatusResponse;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      // 外部 stop 的 abort 不能吞掉当普通长轮询超时
      if (signal?.aborted) throw err;
      return { status: 'wait' };
    }
    logger.warn(`pollQRStatus error: ${String(err)}`);
    return { status: 'wait' };
  }
}

function abortError(): Error {
  return Object.assign(new Error('扫码登录已取消'), { name: 'AbortError' });
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return sleep(ms, signal).catch(() => {
    throw abortError();
  });
}

export async function resolveCredentials(
  config: ResolvedWeixinIlinkConfig,
  metadata: IlinkClientMetadata,
  state: WeixinIlinkStateStore,
  signal?: AbortSignal,
  options?: WeixinIlinkQrLoginOptions,
): Promise<WeixinIlinkCredentials> {
  const configuredToken = config.botToken?.trim();
  if (configuredToken) {
    const stored = state.loadCredentials();
    return {
      botToken: configuredToken,
      ilinkUserId: stored?.ilinkUserId,
      ilinkBotId: stored?.ilinkBotId,
      baseUrl: config.baseUrl,
    };
  }

  const stored = state.loadCredentials();
  if (stored?.botToken) {
    return {
      ...stored,
      baseUrl: config.baseUrl,
    };
  }

  return loginWithQr(config, metadata, state, signal, options);
}

export async function loginWithQr(
  config: ResolvedWeixinIlinkConfig,
  metadata: IlinkClientMetadata,
  state: WeixinIlinkStateStore,
  signal?: AbortSignal,
  options?: WeixinIlinkQrLoginOptions,
): Promise<WeixinIlinkCredentials> {
  const apiBaseUrl = config.baseUrl;
  let qr = await fetchQRCode(apiBaseUrl, DEFAULT_ILINK_BOT_TYPE, metadata, signal);
  let qrcodeUrl = qr.qrcode_img_content || qr.qrcode;
  let refreshCount = 0;
  let expiresAt = Date.now() + QR_DISPLAY_TTL_MS;
  let announcedScanned = false;
  let refreshRequested = false;

  const flow = options?.loginAssist && options?.endpointKey && options?.owner
    ? options.loginAssist.beginFlow({
      adapter: 'weixin-ilink',
      endpointKey: options.endpointKey,
      owner: options.owner,
      signal,
      endpointIdentity: options.endpointIdentity,
    })
    : undefined;
  if (flow) {
    options?.onFlow?.(flow);
  }

  let sleepAbort: AbortController | undefined;
  const triggerRefresh = () => {
    refreshRequested = true;
    sleepAbort?.abort();
  };
  const unregisterRefresh = options?.registerRefreshTrigger?.(triggerRefresh);

  const openChallenge = (url: string, expires: number) => {
    if (!flow) return;
    const challengePromise = flow.challenge({
      kind: 'qrcode',
      title: '微信 iLink 扫码登录',
      help: {
        short: '请使用手机微信扫描二维码并确认授权 ClawBot 登录。',
        steps: [
          '打开手机微信「扫一扫」扫描上方二维码',
          '在手机上点击确认授权后将自动保存凭据并连接',
        ],
      },
      media: {
        link: { url, label: '微信 iLink 登录链接' },
        expiresAt: expires,
        refreshable: true,
      },
      blocks: [
        {
          kind: 'link',
          id: 'weixin-ilink-qr',
          label: '微信 iLink 登录链接',
          url,
          showQr: true,
        },
      ],
      actions: [
        { id: 'refresh', label: '刷新二维码', variant: 'secondary' },
      ],
    }, { timeoutMs: 0 });
    void challengePromise.then((answer) => {
      if (answer.actionId === 'refresh') {
        triggerRefresh();
      }
    }).catch(() => undefined);
  };

  logger.info(
    `weixin-ilink QR login for ${config.id}: scan with WeChat ClawBot entry — ${qrcodeUrl.slice(0, 120)}${qrcodeUrl.length > 120 ? '…' : ''}`,
  );
  options?.onQrCode?.({ qrcode: qr.qrcode, qrcodeUrl, expiresAt, refreshCount });
  openChallenge(qrcodeUrl, expiresAt);

  const deadline = Date.now() + LOGIN_TIMEOUT_MS;
  const maxRefreshes = options?.maxExpiredRefreshes ?? DEFAULT_MAX_EXPIRED_REFRESHES;
  let currentBaseUrl = apiBaseUrl;

  const refreshQrCode = async (reason: 'expired' | 'manual') => {
    refreshCount += 1;
    refreshRequested = false;
    qr = await fetchQRCode(apiBaseUrl, DEFAULT_ILINK_BOT_TYPE, metadata, signal);
    qrcodeUrl = qr.qrcode_img_content || qr.qrcode;
    currentBaseUrl = apiBaseUrl;
    announcedScanned = false;
    expiresAt = Date.now() + QR_DISPLAY_TTL_MS;
    logger.info(
      `weixin-ilink QR refreshed (${reason}) for ${config.id}: ${qrcodeUrl.slice(0, 120)}${qrcodeUrl.length > 120 ? '…' : ''}`,
    );
    options?.onQrCode?.({ qrcode: qr.qrcode, qrcodeUrl, expiresAt, refreshCount });
    flow?.step('info', reason === 'expired' ? '二维码已过期，已自动刷新二维码' : '已手动刷新登录二维码');
    openChallenge(qrcodeUrl, expiresAt);
  };

  try {
    while (Date.now() < deadline) {
      // stop() 的 AbortSignal：不打满 8 分钟，立即退出登录循环
      if (signal?.aborted) {
        flow?.end('cancelled');
        throw abortError();
      }
      if (refreshRequested) {
        await refreshQrCode('manual');
        continue;
      }

      const pollController = new AbortController();
      sleepAbort = pollController;
      const pollSignal = signal ? AbortSignal.any([signal, pollController.signal]) : pollController.signal;

      let status: StatusResponse;
      try {
        status = await pollQRStatus(currentBaseUrl, qr.qrcode, metadata, pollSignal);
      } catch (err) {
        if (refreshRequested && !signal?.aborted) {
          await refreshQrCode('manual');
          continue;
        }
        if (signal?.aborted) {
          flow?.end('cancelled');
        }
        throw err;
      }

      options?.onStatus?.(status.status);

      const redirectHost = status.redirect_host?.trim();
      if (status.status === 'scaned_but_redirect' && redirectHost) {
        currentBaseUrl = redirectHost.startsWith('http')
          ? redirectHost
          : `https://${redirectHost}`;
      }

      if (status.status === 'scaned' || status.status === 'scaned_but_redirect') {
        if (!announcedScanned) {
          announcedScanned = true;
          flow?.step('info', '已扫码，请在手机微信上点击确认授权');
        }
      }

      if (status.status === 'confirmed' || status.status === 'binded_redirect') {
        if (!status.bot_token?.trim() && status.status !== 'binded_redirect') {
          const message = '扫码成功但未返回 bot_token';
          flow?.fail('credential_invalid', message, 'relogin');
          throw new Error(message);
        }
        const creds: WeixinIlinkCredentials = {
          botToken: status.bot_token?.trim() || state.loadCredentials()?.botToken || '',
          ilinkUserId: status.ilink_user_id,
          ilinkBotId: status.ilink_endpoint_id,
          baseUrl: status.baseurl?.trim() || currentBaseUrl,
        };
        if (!creds.botToken) {
          const message = 'binded_redirect 但本地无有效 bot_token';
          flow?.fail('credential_invalid', message, 'relogin');
          throw new Error(message);
        }
        flow?.verifying('已确认授权，正在保存登录凭据并启动连接…');
        state.saveCredentials(creds);
        return creds;
      }

      if (status.status === 'expired') {
        if (options?.refreshOnExpired && refreshCount < maxRefreshes) {
          await refreshQrCode('expired');
          continue;
        }
        const message = '二维码已过期，请重启 bot 重新登录';
        flow?.fail('challenge_expired', message, 'refresh_challenge');
        throw new Error(message);
      }

      const waitController = new AbortController();
      sleepAbort = waitController;
      const waitSignal = signal ? AbortSignal.any([signal, waitController.signal]) : waitController.signal;
      try {
        await sleepWithAbort(500, waitSignal);
      } catch (err) {
        if (refreshRequested && !signal?.aborted) {
          await refreshQrCode('manual');
          continue;
        }
        if (signal?.aborted) {
          flow?.end('cancelled');
        }
        throw err;
      }
    }

    const timeoutMessage = '微信扫码登录超时';
    flow?.fail('challenge_expired', timeoutMessage, 'relogin');
    throw new Error(timeoutMessage);
  } catch (err) {
    if (signal?.aborted) {
      flow?.end('cancelled');
    } else if (err instanceof Error && err.name !== 'AbortError') {
      flow?.fail('unknown', err.message, 'relogin');
    }
    throw err;
  } finally {
    unregisterRefresh?.();
    sleepAbort = undefined;
  }
}
