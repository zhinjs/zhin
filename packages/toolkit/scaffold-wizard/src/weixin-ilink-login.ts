import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Locale } from '@zhin.js/plugin-runtime';
import { wizardText } from './messages.js';
/**
 * 微信 iLink（ClawBot）扫码登录流程 — 向导内联实现。
 * 协议、请求头与 `base_info` 与 `plugins/adapters/weixin-ilink/src/{login.ts,ilink-api.ts,ilink-meta.ts}` 对齐（SSOT），
 * 此处内联最小 HTTP 面，避免向导在适配器包安装前产生对 plugins/ 的跨层依赖。
 */

export interface IlinkQrLoginResult {
  readonly botToken: string;
  readonly ilinkUserId?: string;
  readonly ilinkBotId?: string;
  readonly baseUrl: string;
}

interface QrCodeResponse {
  qrcode: string;
  qrcode_img_content: string;
}

type QrStatus =
  | 'wait'
  | 'scaned'
  | 'confirmed'
  | 'expired'
  | 'scaned_but_redirect'
  | 'need_verifycode'
  | 'verify_code_blocked'
  | 'binded_redirect';

interface StatusResponse {
  status: QrStatus;
  bot_token?: string;
  ilink_endpoint_id?: string;
  baseurl?: string;
  ilink_user_id?: string;
  redirect_host?: string;
}

const ILINK_APP_ID = 'bot';
const DEFAULT_BASE_URL = 'https://ilinkai.weixin.qq.com';
const DEFAULT_BOT_TYPE = '3';
const DEFAULT_BOT_AGENT = 'Zhin.js';
const BOT_AGENT_MAX_LEN = 256;
const POLL_INTERVAL_MS = 500;
const QR_LONG_POLL_TIMEOUT_MS = 35_000;
const DEFAULT_LOGIN_TIMEOUT_MS = 480_000;

function readPackageVersion(): string {
  try {
    const pkgPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '../package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8')) as { version?: string };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

const PACKAGE_VERSION = readPackageVersion();

function buildClientVersion(version: string): number {
  const parts = version.split('.').map((p) => parseInt(p, 10));
  const major = parts[0] ?? 0;
  const minor = parts[1] ?? 0;
  const patch = parts[2] ?? 0;
  return ((major & 0xff) << 16) | ((minor & 0xff) << 8) | (patch & 0xff);
}

function sanitizeBotAgent(raw: string | undefined, fallback = DEFAULT_BOT_AGENT): string {
  if (!raw || typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const productRe = /^[A-Za-z0-9_.-]{1,32}\/[A-Za-z0-9_.+-]{1,32}$/;
  const tokens = trimmed.split(/\s+/).filter((tok) => productRe.test(tok));
  if (tokens.length === 0) return fallback;
  const joined = tokens.join(' ');
  if (Buffer.byteLength(joined, 'utf-8') <= BOT_AGENT_MAX_LEN) return joined;
  return fallback;
}

interface IlinkLoginMetadata {
  readonly channelVersion: string;
  readonly botAgent: string;
  readonly appClientVersion: number;
  buildBaseInfo(): { channel_version: string; bot_agent: string };
}

function createIlinkLoginMetadata(options?: { version?: string; botAgent?: string }): IlinkLoginMetadata {
  const channelVersion = options?.version ?? PACKAGE_VERSION;
  const defaultBotAgent = `Zhin.js/${channelVersion}`;
  const botAgent = sanitizeBotAgent(options?.botAgent, defaultBotAgent);
  const appClientVersion = buildClientVersion(channelVersion);
  return {
    channelVersion,
    botAgent,
    appClientVersion,
    buildBaseInfo: () => ({
      channel_version: channelVersion,
      bot_agent: botAgent,
    }),
  };
}

function ensureTrailingSlash(url: string): string {
  return url.endsWith('/') ? url : `${url}/`;
}

/** X-WECHAT-UIN header: random uint32 -> decimal string -> base64. */
function randomWechatUin(): string {
  const uint32 = crypto.randomBytes(4).readUInt32BE(0);
  return Buffer.from(String(uint32), 'utf-8').toString('base64');
}

/** Build headers shared by both GET and POST iLink requests (matches ilink-api.ts). */
function buildCommonHeaders(metadata: IlinkLoginMetadata): Record<string, string> {
  return {
    'iLink-App-Id': ILINK_APP_ID,
    'iLink-App-ClientVersion': String(metadata.appClientVersion),
  };
}

/** Build headers for POST iLink JSON requests (matches ilink-api.ts). */
function buildPostHeaders(metadata: IlinkLoginMetadata): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    AuthorizationType: 'ilink_bot_token',
    'X-WECHAT-UIN': randomWechatUin(),
    ...buildCommonHeaders(metadata),
  };
}

function combineAbortSignals(
  internal: AbortController | undefined,
  external: AbortSignal | undefined,
): { signal?: AbortSignal; cleanup: () => void } {
  if (!internal && !external) return { cleanup: () => {} };
  if (!internal) return { signal: external, cleanup: () => {} };
  if (!external) return { signal: internal.signal, cleanup: () => {} };

  if (external.aborted) {
    internal.abort();
    return { signal: internal.signal, cleanup: () => {} };
  }

  const onExternalAbort = () => internal.abort();
  external.addEventListener('abort', onExternalAbort, { once: true });
  return {
    signal: internal.signal,
    cleanup: () => external.removeEventListener('abort', onExternalAbort),
  };
}

function abortError(): Error {
  return Object.assign(new Error('扫码登录已取消'), { name: 'AbortError' });
}

async function readJsonResponse<T>(res: Response): Promise<T> {
  if (typeof res.text === 'function') {
    const rawText = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status}${rawText ? `: ${rawText}` : ''}`);
    return JSON.parse(rawText) as T;
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.json() as T;
}

async function sleepWithAbort(
  ms: number,
  customSleep: ((ms: number) => Promise<void>) | undefined,
  signal: AbortSignal | undefined,
): Promise<void> {
  if (signal?.aborted) throw abortError();
  if (customSleep) {
    await customSleep(ms);
    if (signal?.aborted) throw abortError();
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export interface IlinkQrLoginOptions {
  readonly baseUrl?: string;
  readonly timeoutMs?: number;
  /** 拿到二维码内容（URL）后回调，由调用方负责展示（终端 QR / 链接）。 */
  readonly onQrCode: (url: string) => void | Promise<void>;
  /** 扫码状态变化提示（scaned → 已扫码待确认）。 */
  readonly onStatus?: (status: QrStatus) => void;
  readonly fetchImpl?: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly signal?: AbortSignal;
  readonly version?: string;
  readonly botAgent?: string;
}

export class IlinkQrLoginError extends Error {
  constructor(
    message: string,
    readonly reason: 'expired' | 'timeout' | 'network' | 'protocol',
  ) {
    super(message);
    this.name = 'IlinkQrLoginError';
  }
}

/**
 * 微信 iLink 扫码登录：获取二维码 → 展示 → 长轮询直至 confirmed。
 * 成功返回 bot_token 等凭证；过期/超时/网络失败抛 IlinkQrLoginError。
 */
export async function loginWithIlinkQr(options: IlinkQrLoginOptions, locale: Locale = 'zh-CN'): Promise<IlinkQrLoginResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const apiBaseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
  const timeoutMs = options.timeoutMs ?? DEFAULT_LOGIN_TIMEOUT_MS;
  const metadata = createIlinkLoginMetadata({
    version: options.version,
    botAgent: options.botAgent,
  });

  if (options.signal?.aborted) throw abortError();

  let qr: QrCodeResponse;
  try {
    const url = new URL(
      `ilink/bot/get_bot_qrcode?bot_type=${encodeURIComponent(DEFAULT_BOT_TYPE)}`,
      ensureTrailingSlash(apiBaseUrl),
    );
    const res = await fetchImpl(url.toString(), {
      method: 'POST',
      headers: buildPostHeaders(metadata),
      body: JSON.stringify({
        local_token_list: [],
        base_info: metadata.buildBaseInfo(),
      }),
      ...(options.signal ? { signal: options.signal } : {}),
    });
    qr = await readJsonResponse<QrCodeResponse>(res);
  } catch (error) {
    if (options.signal?.aborted) throw abortError();
    throw new IlinkQrLoginError(
      wizardText(locale, "获取登录二维码失败：{v0}", [error instanceof Error ? error.message : String(error)]),
      'network',
    );
  }

  const qrcodeUrl = qr.qrcode_img_content || qr.qrcode;
  await options.onQrCode(qrcodeUrl);

  const deadline = Date.now() + timeoutMs;
  let currentBaseUrl = apiBaseUrl;
  let lastStatus: QrStatus | undefined;

  while (Date.now() < deadline) {
    if (options.signal?.aborted) throw abortError();

    let status: StatusResponse;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), QR_LONG_POLL_TIMEOUT_MS);
    const { signal: pollSignal, cleanup } = combineAbortSignals(controller, options.signal);
    try {
      const url = new URL(
        `ilink/bot/get_qrcode_status?qrcode=${encodeURIComponent(qr.qrcode)}`,
        ensureTrailingSlash(currentBaseUrl),
      );
      const res = await fetchImpl(url.toString(), {
        method: 'GET',
        headers: buildCommonHeaders(metadata),
        ...(pollSignal ? { signal: pollSignal } : {}),
      });
      status = await readJsonResponse<StatusResponse>(res);
    } catch {
      if (options.signal?.aborted) throw abortError();
      // 长轮询超时/瞬断视为继续等待（与 adapter login.ts pollQRStatus 一致）
      status = { status: 'wait' };
    } finally {
      clearTimeout(timer);
      cleanup();
    }

    if (status.status !== lastStatus) {
      lastStatus = status.status;
      options.onStatus?.(status.status);
    }

    const redirectHost = status.redirect_host?.trim();
    if (status.status === 'scaned_but_redirect' && redirectHost) {
      currentBaseUrl = redirectHost.startsWith('http')
        ? redirectHost
        : `https://${redirectHost}`;
    }

    if (status.status === 'confirmed' || status.status === 'binded_redirect') {
      const botToken = status.bot_token?.trim();
      if (!botToken) {
        throw new IlinkQrLoginError(wizardText(locale, "扫码成功但未返回 bot_token，请重试或改用手动输入"), 'protocol');
      }
      return {
        botToken,
        ...(status.ilink_user_id ? { ilinkUserId: status.ilink_user_id } : {}),
        ...(status.ilink_endpoint_id ? { ilinkBotId: status.ilink_endpoint_id } : {}),
        baseUrl: status.baseurl?.trim() || currentBaseUrl,
      };
    }

    if (status.status === 'expired') {
      throw new IlinkQrLoginError(wizardText(locale, "二维码已过期"), 'expired');
    }

    await sleepWithAbort(POLL_INTERVAL_MS, options.sleep, options.signal);
  }

  throw new IlinkQrLoginError(wizardText(locale, "微信扫码登录超时"), 'timeout');
}
