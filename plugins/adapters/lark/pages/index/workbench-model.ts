import { getApiBase } from '@zhin.js/client';
import type {
  AdapterConsoleConfiguredEndpoint,
  AdapterConsoleFieldView,
  AdapterConsoleStatus,
  ConsoleEndpointSummary,
} from '@zhin.js/client';
import type { ConsoleEndpointPhase } from '@zhin.js/console';
import type { LarkEndpointConfig } from '../../src/protocol.js';
import type { LarkSdkLogLevel } from '../../src/sdk-logger.js';

export const LARK_ADAPTER_KEY = 'lark';
export const FEISHU_OPEN_PLATFORM_URL = 'https://open.feishu.cn/app';
export const LARK_OPEN_PLATFORM_URL = 'https://open.larksuite.com/app';

export type LarkRuntimeView = NonNullable<AdapterConsoleStatus['runtime']>;
export type LarkRuntimeEndpoint = LarkRuntimeView['endpoints'][number] & {
  readonly startPhase?: 'failed' | 'retrying';
  readonly startFailure?: Readonly<{ readonly code?: string; readonly message?: string; readonly at?: number }>;
};

export interface LarkMutationResult {
  readonly saved: true;
  readonly restartRequired: false;
  readonly execution: { readonly status: 'pending' | 'applied' | 'failed'; readonly code?: string };
  readonly runtime: LarkRuntimeView;
}

export type LarkConsoleTextParams = readonly (string | number)[];
export type LarkConnectionMode = NonNullable<LarkEndpointConfig['mode']>;

export const DEFAULT_LARK_WEBHOOK_PATH = '/lark/webhook';
export const DEFAULT_LARK_STREAMING_INTERVAL_MS = '1000';
export const FEISHU_OPEN_API_BASE = 'https://open.feishu.cn/open-apis';
export const LARK_GLOBAL_OPEN_API_BASE = 'https://open.larksuite.com/open-apis';
export const LARK_SDK_LOG_LEVEL_VALUES = [
  'fatal',
  'error',
  'warn',
  'info',
  'debug',
  'trace',
] as const satisfies readonly LarkSdkLogLevel[];

const SECRET_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const LARK_MASKED_SENTINEL = '••••••';

export interface LarkFormState {
  readonly id: string;
  readonly isFeishu: boolean;
  readonly mode: LarkConnectionMode;
  readonly appId: string;
  readonly appSecret: string;
  readonly encryptKey: string;
  readonly verificationToken: string;
  readonly webhookPath: string;
  readonly apiBaseUrl: string;
  readonly streaming: boolean;
  readonly streamingIntervalMs: string;
  readonly logLevel: LarkSdkLogLevel;
  readonly commandPrefix: string;
}

export interface LarkEditBaseline {
  readonly instanceId: string;
  readonly original: LarkFormState;
  readonly hasMaskedAppId: boolean;
  readonly hasMaskedAppSecret: boolean;
  readonly hasMaskedEncryptKey: boolean;
  readonly hasMaskedVerificationToken: boolean;
}

export type LarkRpcFetcher = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export interface LarkRpcRuntime<TError extends Error = Error> {
  readonly fetcher: LarkRpcFetcher;
  readonly onUnauthorized: () => boolean;
  readonly createError: (message: string, code: string, status: number) => TError;
}

interface ConsoleRpcEnvelope<T> {
  readonly success?: boolean;
  readonly data?: T;
  readonly error?: string;
  readonly code?: string;
}

/**
 * Calls the Console RPC endpoint with explicit `res.text()` + `try { JSON.parse }`
 * and guarantees `zhin:auth-required` dispatch on HTTP 401.
 */
export async function executeConsoleRpc<T>(
  type: string,
  payload: Readonly<Record<string, unknown>> | undefined,
  runtime: LarkRpcRuntime,
  options?: { readonly customFetch?: boolean },
): Promise<T> {
  const res = await runtime.fetcher('/api/console/request', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type,
      requestId: Date.now(),
      ...(payload ?? {}),
    }),
  });

  if (res.status === 401 && options?.customFetch) {
    const dispatched = runtime.onUnauthorized();
    if (!dispatched && typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent('zhin:auth-required'));
    }
  }

  const rawText = await res.text();
  let body: ConsoleRpcEnvelope<T> | undefined;
  try {
    body = rawText ? (JSON.parse(rawText) as ConsoleRpcEnvelope<T>) : {};
  } catch {
    body = undefined;
  }

  if (body === undefined) {
    throw runtime.createError(
      res.ok ? '无效的 RPC JSON 响应' : `HTTP ${res.status}`,
      'invalid_json',
      res.status,
    );
  }
  if (!res.ok || body.success === false) {
    throw runtime.createError(
      body.error ?? `HTTP ${res.status}`,
      body.code ?? 'failed',
      res.status,
    );
  }
  if (body.data !== undefined) return body.data;
  return body as unknown as T;
}

function getCryptoApi(): Crypto {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj || typeof cryptoObj.getRandomValues !== 'function') {
    throw new Error('Secure Web Crypto API (crypto.getRandomValues) is unavailable');
  }
  return cryptoObj;
}

/** Generates alphanumeric Lark Encrypt Key / Verification Token via `crypto.getRandomValues`. */
export function generateLarkSecret(length = 32): string {
  const cryptoObj = getCryptoApi();
  const limit = Math.floor(256 / SECRET_ALPHABET.length) * SECRET_ALPHABET.length;
  const buf = new Uint8Array(Math.max(32, length * 2));
  let out = '';
  while (out.length < length) {
    cryptoObj.getRandomValues(buf);
    for (let i = 0; i < buf.length && out.length < length; i += 1) {
      const value = buf[i]!;
      if (value < limit) {
        out += SECRET_ALPHABET[value % SECRET_ALPHABET.length]!;
      }
    }
  }
  return out;
}

export function defaultLarkApiBase(isFeishu: boolean): string {
  return isFeishu ? FEISHU_OPEN_API_BASE : LARK_GLOBAL_OPEN_API_BASE;
}

export function normalizeLarkWebhookPath(path?: string): string {
  const trimmed = (path ?? '').trim();
  if (!trimmed) return DEFAULT_LARK_WEBHOOK_PATH;
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

/** Address of the bot Host the Console is connected to; the Console page itself may be served from another site. */
export function resolveCurrentOrigin(): string {
  return getApiBase().replace(/\/+$/, '');
}

export function buildLarkWebhookUrl(webhookPath?: string, originOverride?: string): string {
  const path = normalizeLarkWebhookPath(webhookPath);
  const rawOrigin = (originOverride ?? '').trim() || resolveCurrentOrigin() || 'https://your-bot-domain.example.com';
  const normalizedOrigin = /^https?:\/\//iu.test(rawOrigin)
    ? rawOrigin.replace(/\/+$/, '')
    : `https://${rawOrigin.replace(/^\/+|\/+$/g, '')}`;
  return `${normalizedOrigin}${path}`;
}

export function isLocalOrPrivateOrigin(originUrl: string): boolean {
  try {
    const { hostname, protocol } = new URL(originUrl);
    if (protocol !== 'https:' && protocol !== 'http:') return true;
    return (
      hostname === 'localhost'
      || hostname === '127.0.0.1'
      || hostname === '0.0.0.0'
      || hostname === '[::1]'
      || hostname.endsWith('.local')
      || /^10\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\./u.test(hostname)
    );
  } catch {
    return true;
  }
}

export function suggestNextLarkEndpointId(existingIds: readonly string[]): string {
  const taken = new Set(existingIds);
  for (let index = 1; index < 1000; index += 1) {
    const candidate = `lark-${index}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `lark-${Date.now()}`;
}

export function createEmptyLarkForm(
  existingIds: readonly string[] = [],
  mode: LarkConnectionMode = 'websocket',
  isFeishu = true,
): LarkFormState {
  return {
    id: suggestNextLarkEndpointId(existingIds),
    isFeishu,
    mode,
    appId: '',
    appSecret: '',
    encryptKey: '',
    verificationToken: '',
    webhookPath: DEFAULT_LARK_WEBHOOK_PATH,
    apiBaseUrl: defaultLarkApiBase(isFeishu),
    streaming: true,
    streamingIntervalMs: DEFAULT_LARK_STREAMING_INTERVAL_MS,
    logLevel: 'error',
    commandPrefix: '',
  };
}

function unmaskedOrEmpty(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value === LARK_MASKED_SENTINEL ? '' : value;
}

function resolveLogLevel(raw: unknown): LarkSdkLogLevel {
  if (typeof raw === 'string' && (LARK_SDK_LOG_LEVEL_VALUES as readonly string[]).includes(raw)) {
    return raw as LarkSdkLogLevel;
  }
  return 'error';
}

export function createLarkEditBaseline(
  endpoint: Pick<LarkRuntimeEndpoint, 'endpointId' | 'instanceId'>,
  configured?: AdapterConsoleConfiguredEndpoint,
): LarkEditBaseline {
  const values = configured?.values ?? {};
  const appIdRaw = typeof values.appId === 'string' ? values.appId : '';
  const appSecretRaw = typeof values.appSecret === 'string' ? values.appSecret : '';
  const encryptKeyRaw = typeof values.encryptKey === 'string' ? values.encryptKey : '';
  const verificationTokenRaw = typeof values.verificationToken === 'string' ? values.verificationToken : '';

  const isFeishu = values.isFeishu === 'false' ? false : true;
  const mode: LarkConnectionMode = values.mode === 'websocket' ? 'websocket' : 'webhook';
  const streaming = values.streaming === 'false' ? false : true;
  const streamingIntervalMs =
    typeof values.streamingIntervalMs === 'string' && values.streamingIntervalMs.trim()
      ? values.streamingIntervalMs.trim()
      : DEFAULT_LARK_STREAMING_INTERVAL_MS;

  const original: LarkFormState = {
    id: endpoint.endpointId || configured?.id || '',
    isFeishu,
    mode,
    appId: unmaskedOrEmpty(appIdRaw),
    appSecret: unmaskedOrEmpty(appSecretRaw),
    encryptKey: unmaskedOrEmpty(encryptKeyRaw),
    verificationToken: unmaskedOrEmpty(verificationTokenRaw),
    webhookPath: normalizeLarkWebhookPath(unmaskedOrEmpty(values.webhookPath) || DEFAULT_LARK_WEBHOOK_PATH),
    apiBaseUrl: unmaskedOrEmpty(values.apiBaseUrl) || defaultLarkApiBase(isFeishu),
    streaming,
    streamingIntervalMs,
    logLevel: resolveLogLevel(values.logLevel),
    commandPrefix: typeof values.commandPrefix === 'string' ? values.commandPrefix : '',
  };

  return {
    instanceId: endpoint.instanceId,
    original,
    hasMaskedAppId: appIdRaw === LARK_MASKED_SENTINEL,
    hasMaskedAppSecret: appSecretRaw === LARK_MASKED_SENTINEL,
    hasMaskedEncryptKey: encryptKeyRaw === LARK_MASKED_SENTINEL,
    hasMaskedVerificationToken: verificationTokenRaw === LARK_MASKED_SENTINEL,
  };
}

export interface LarkAddPayload {
  readonly action: 'add';
  readonly id: string;
  readonly values: Record<string, string>;
}

export type LarkSavePayload =
  | LarkAddPayload
  | {
    readonly action: 'update';
    readonly instanceId: string;
    readonly values: Record<string, string>;
  }
  | {
    readonly action: 'replace';
    readonly instanceId: string;
    readonly id: string;
    readonly values: Record<string, string>;
  };

export type LarkAddValidation =
  | { readonly ok: true; readonly payload: LarkAddPayload }
  | { readonly ok: false; readonly error: string };

export type LarkPayloadValidation =
  | { readonly ok: true; readonly payload: LarkSavePayload }
  | { readonly ok: false; readonly error: string };

type LarkConfigFieldKey = Exclude<keyof LarkEndpointConfig, 'context'> | 'commandPrefix';

function setIfNonEmpty(target: Record<string, string>, key: LarkConfigFieldKey, value: string): void {
  const trimmed = value.trim();
  if (trimmed) target[key] = trimmed;
}

export function validateAndBuildLarkAddPayload(
  form: LarkFormState,
  t: (zh: string, ...values: LarkConsoleTextParams) => string,
  idPattern?: string,
  idHint?: string,
): LarkAddValidation {
  const id = form.id.trim();
  if (!id) return { ok: false, error: t('请填写账号 ID') };
  if (idPattern) {
    try {
      if (!new RegExp(idPattern, 'u').test(id)) {
        return { ok: false, error: idHint ?? t('账号 ID 格式不正确') };
      }
    } catch {
      // Ignore invalid host regex cleanly
    }
  }
  if (!form.appId.trim()) return { ok: false, error: t('请填写飞书 / Lark App ID') };
  if (!form.appSecret.trim()) return { ok: false, error: t('请填写 App Secret') };

  const intervalRaw = form.streamingIntervalMs.trim();
  if (intervalRaw) {
    const parsed = Number(intervalRaw);
    if (!Number.isFinite(parsed) || parsed < 50) {
      return { ok: false, error: t('流式刷新间隔必须是大于等于 50 的数字（ms）') };
    }
  }

  const values: Record<string, string> = {};
  setIfNonEmpty(values, 'appId', form.appId);
  setIfNonEmpty(values, 'appSecret', form.appSecret);
  setIfNonEmpty(values, 'encryptKey', form.encryptKey);
  setIfNonEmpty(values, 'verificationToken', form.verificationToken);
  values.isFeishu = form.isFeishu ? 'true' : 'false';
  values.mode = form.mode;
  if (form.mode === 'webhook' || form.webhookPath.trim()) {
    values.webhookPath = normalizeLarkWebhookPath(form.webhookPath);
  }
  setIfNonEmpty(values, 'apiBaseUrl', form.apiBaseUrl);
  values.streaming = form.streaming ? 'true' : 'false';
  values.streamingIntervalMs = intervalRaw || DEFAULT_LARK_STREAMING_INTERVAL_MS;
  values.logLevel = form.logLevel;
  if (form.commandPrefix.trim() !== '') {
    values.commandPrefix = form.commandPrefix;
  }

  return { ok: true, payload: { action: 'add', id, values } };
}

export function isLarkIdentityModified(form: LarkFormState, baseline: LarkEditBaseline): boolean {
  if (form.id.trim() !== baseline.original.id.trim()) return true;
  if (form.isFeishu !== baseline.original.isFeishu) return true;
  const appIdTrimmed = form.appId.trim();
  if (baseline.hasMaskedAppId) {
    return appIdTrimmed !== '';
  }
  return appIdTrimmed !== baseline.original.appId.trim();
}

export function validateAndBuildLarkEditPayload(
  form: LarkFormState,
  baseline: LarkEditBaseline,
  t: (zh: string, ...values: LarkConsoleTextParams) => string,
  idPattern?: string,
  idHint?: string,
): LarkPayloadValidation {
  const id = form.id.trim();
  if (!id) return { ok: false, error: t('请填写账号 ID') };
  if (idPattern) {
    try {
      if (!new RegExp(idPattern, 'u').test(id)) {
        return { ok: false, error: idHint ?? t('账号 ID 格式不正确') };
      }
    } catch {
      // Ignore invalid host regex cleanly
    }
  }

  const intervalRaw = form.streamingIntervalMs.trim();
  if (intervalRaw) {
    const parsed = Number(intervalRaw);
    if (!Number.isFinite(parsed) || parsed < 50) {
      return { ok: false, error: t('流式刷新间隔必须是大于等于 50 的数字（ms）') };
    }
  }

  const replacing = isLarkIdentityModified(form, baseline);
  if (replacing) {
    if (!form.appId.trim() && !baseline.hasMaskedAppId) {
      return { ok: false, error: t('修改账号 ID、平台域名或 App ID 会重建接入实例，请重新确认 App ID') };
    }
    if (!form.appSecret.trim() && !baseline.hasMaskedAppSecret && !baseline.original.appSecret.trim()) {
      return { ok: false, error: t('修改账号标识会重建接入实例，请重新填写 App Secret') };
    }

    const values: Record<string, string> = {};
    setIfNonEmpty(values, 'appId', form.appId);
    setIfNonEmpty(values, 'appSecret', form.appSecret);
    setIfNonEmpty(values, 'encryptKey', form.encryptKey);
    setIfNonEmpty(values, 'verificationToken', form.verificationToken);
    values.isFeishu = form.isFeishu ? 'true' : 'false';
    values.mode = form.mode;
    if (form.mode === 'webhook' || form.webhookPath.trim()) {
      values.webhookPath = normalizeLarkWebhookPath(form.webhookPath);
    }
    setIfNonEmpty(values, 'apiBaseUrl', form.apiBaseUrl);
    values.streaming = form.streaming ? 'true' : 'false';
    values.streamingIntervalMs = intervalRaw || DEFAULT_LARK_STREAMING_INTERVAL_MS;
    values.logLevel = form.logLevel;
    if (form.commandPrefix.trim() !== '') {
      values.commandPrefix = form.commandPrefix;
    }

    return {
      ok: true,
      payload: { action: 'replace', instanceId: baseline.instanceId, id, values },
    };
  }

  const values: Record<string, string> = {};
  if (form.appSecret.trim()) values.appSecret = form.appSecret.trim();
  if (form.encryptKey.trim()) values.encryptKey = form.encryptKey.trim();
  if (form.verificationToken.trim()) values.verificationToken = form.verificationToken.trim();
  if (form.mode !== baseline.original.mode) values.mode = form.mode;

  const nextPath = normalizeLarkWebhookPath(form.webhookPath);
  if (nextPath !== baseline.original.webhookPath) values.webhookPath = nextPath;

  const nextApiBase = form.apiBaseUrl.trim() || defaultLarkApiBase(form.isFeishu);
  if (nextApiBase !== baseline.original.apiBaseUrl) values.apiBaseUrl = nextApiBase;

  if (form.streaming !== baseline.original.streaming) {
    values.streaming = form.streaming ? 'true' : 'false';
  }
  if ((intervalRaw || DEFAULT_LARK_STREAMING_INTERVAL_MS) !== baseline.original.streamingIntervalMs) {
    values.streamingIntervalMs = intervalRaw || DEFAULT_LARK_STREAMING_INTERVAL_MS;
  }
  if (form.logLevel !== baseline.original.logLevel) {
    values.logLevel = form.logLevel;
  }

  const normalizedPrefix = form.commandPrefix.trim() === '' ? '' : form.commandPrefix;
  if (normalizedPrefix !== baseline.original.commandPrefix) {
    values.commandPrefix = normalizedPrefix;
  }

  return {
    ok: true,
    payload: { action: 'update', instanceId: baseline.instanceId, values },
  };
}

export function larkChatHref(endpointId: string): string {
  return `/scope/lark/${encodeURIComponent(endpointId)}`;
}

export function resolveLarkStatusBadge(
  endpoint: LarkRuntimeEndpoint,
  summary: ConsoleEndpointSummary | undefined,
  mode: LarkConnectionMode,
  t: (zh: string, ...values: LarkConsoleTextParams) => string,
): { readonly status: 'ok' | 'warn' | 'error' | 'progress' | 'neutral'; readonly label: string } {
  if (endpoint.retiring) return { status: 'progress', label: t('正在替换') };
  if (summary?.connected || summary?.status === 'online') {
    return {
      status: 'ok',
      label: mode === 'websocket' ? t('在线 · 长连接已就绪') : t('在线 · Webhook 监听中'),
    };
  }
  if (!endpoint.desiredEnabled) return { status: 'neutral', label: t('已停用') };
  if (summary?.lastError || summary?.startFailure) {
    return { status: 'error', label: t('启动异常') };
  }
  if (endpoint.started) {
    return { status: 'progress', label: summary?.transportLabel ?? t('连接握手中') };
  }
  return { status: 'warn', label: t('启动中') };
}

export function formatLarkFailureReason(
  summary: ConsoleEndpointSummary | undefined,
  t: (zh: string, ...values: LarkConsoleTextParams) => string,
): string | undefined {
  if (!summary) return undefined;
  const reason = summary.lastError?.message;
  if (reason) return reason;
  const code = summary.lastError?.category ?? summary.startFailure?.code;
  if (code) return t('最近一次启动错误代码：{0}', code);
  return undefined;
}

export function safePickRuntime(status: AdapterConsoleStatus | undefined): LarkRuntimeView | undefined {
  return status?.runtime;
}

export function safeConfiguredMap(
  status: AdapterConsoleStatus | undefined,
): ReadonlyMap<string, AdapterConsoleConfiguredEndpoint> {
  const list = Array.isArray(status?.configured) ? status.configured : [];
  const map = new Map<string, AdapterConsoleConfiguredEndpoint>();
  for (const item of list) {
    if (!item) continue;
    if (item.instanceId) map.set(item.instanceId, item);
    if (item.id && !map.has(item.id)) map.set(item.id, item);
  }
  return map;
}

export function resolveAccountMode(configured?: AdapterConsoleConfiguredEndpoint): LarkConnectionMode {
  return configured?.values?.mode === 'websocket' ? 'websocket' : 'webhook';
}

export function resolveAccountIsFeishu(configured?: AdapterConsoleConfiguredEndpoint): boolean {
  return configured?.values?.isFeishu !== 'false';
}

export const LARK_WORKBENCH_DICTIONARY: Readonly<Record<string, string>> = {
  '飞书 / Lark': 'Feishu / Lark',
  '支持免域名长连接与 Webhook 双轨接入、国内飞书与国际 Lark 切换、SDK 日志分级及多账号管理。':
    'Manage Feishu & Lark bots across WebSocket long connection and Webhook subscription, regions, SDK logging, and prefixes.',
  '新增飞书 / Lark 机器人': 'Add Lark Bot',
  '新增第一个飞书 / Lark 机器人': 'Add First Lark Bot',
  '机器人账号列表': 'Bot Accounts',
  '已接入机器人': 'Configured Bots',
  '在线实例': 'Online Instances',
  '连接模式分布': 'Connection Modes',
  '{0} 长连接 · {1} Webhook': '{0} WS · {1} Webhook',
  '尚未配置飞书 / Lark 机器人': 'No Feishu / Lark Bots Configured',
  '推荐从「长连接模式」开始接入：只需 App ID 与 App Secret，无需公网域名或反向代理即可收发消息。':
    'Start with Long Connection (recommended): only App ID & App Secret needed, zero public domain setup.',
  '双轨接入模式引导': 'Dual-Track Connection Guide',
  '根据部署环境选择「长连接模式（推荐）」或「Webhook 事件订阅模式」，支持国内飞书与国际 Lark。':
    'Pick WebSocket Long Connection (recommended) or Webhook subscription, with Feishu China and global Lark support.',
  '长连接模式（推荐）': 'Long Connection (Recommended)',
  'Webhook 事件订阅模式': 'Webhook Subscription',
  '国内飞书 (open.feishu.cn)': 'Feishu China (open.feishu.cn)',
  '国际 Lark (open.larksuite.com)': 'Lark Global (open.larksuite.com)',
  '无需公网域名与端口映射，机器人主动与飞书开放平台建立加密 WebSocket 隧道。':
    'No public domain or HTTPS reverse proxy needed; Zhin dials an outbound WebSocket tunnel to Feishu/Lark.',
  '1. 前往飞书或 Lark 开放平台创建「企业自建应用」，记录 App ID 与 App Secret。':
    '1. Create a custom app in Feishu/Lark Developer Console and copy App ID & App Secret.',
  '2. 开启「机器人」能力，并在权限管理开通 im:message 与相关会话/群组读取权限。':
    '2. Enable the Bot capability and grant im:message plus conversation scopes.',
  '3. 在「事件与回调 → 事件配置」选择「使用长连接接收事件」，添加 im.message.receive_v1 事件后发布版本。':
    '3. Under Events & Callbacks, pick Long Connection, subscribe im.message.receive_v1, and publish the app version.',
  '以长连接模式创建机器人': 'Create WebSocket Bot',
  '适合已配置公网 HTTPS 域名或统一网关反向代理的生产集群，支持 AES 加密与 Verification Token 校验。':
    'Ideal for clusters behind a public HTTPS gateway, supporting AES event encryption and Verification Token verification.',
  '事件回调路径': 'Webhook Path',
  '网关公网域名（可选覆盖）': 'Public Origin Override (Optional)',
  '复制 Webhook URL': 'Copy Webhook URL',
  '已复制': 'Copied',
  '当前预览域名为本地或内网地址；在开放平台配置请求网址时，请替换为可公网访问的 HTTPS 地址。':
    'Current origin is local or private; substitute your public HTTPS endpoint when saving the request URL.',
  '以 Webhook 模式创建机器人': 'Create Webhook Bot',
  '账号 ID': 'Account ID',
  '平台区域': 'Platform Region',
  '接入模式': 'Connection Mode',
  '命令前缀': 'Command Prefix',
  '命令前缀（可选）': 'Command Prefix (Optional)',
  '留空则继承默认前缀，支持尾部空格如 "/ "': 'Leave blank to inherit default prefix; trailing spaces like "/ " are kept.',
  'App ID': 'App ID',
  'App Secret': 'App Secret',
  'Encrypt Key（事件加密密钥）': 'Encrypt Key',
  'Verification Token（验证令牌）': 'Verification Token',
  '安全生成': 'Generate',
  'Webhook 回调路径': 'Webhook Path',
  'API Base URL': 'API Base URL',
  'SDK 日志级别': 'SDK Log Level',
  '卡片流式回复': 'Streaming Reply',
  '启用后在支持卡片消息的会话中逐步刷新 AI 回复内容': 'Progressively updates reply cards while generating.',
  '流式刷新间隔 (ms)': 'Streaming Interval (ms)',
  '长连接模式': 'WebSocket',
  'Webhook 模式': 'Webhook',
  '国内飞书': 'Feishu (CN)',
  '国际 Lark': 'Lark (Global)',
  '事件通道': 'Event Transport',
  '长连接 WebSocket（免公网域名）': 'WebSocket Long Connection (No Public Domain)',
  '流式卡片': 'Streaming',
  '已开启 ({0} ms)': 'Enabled ({0} ms)',
  '已关闭': 'Disabled',
  '未设置（继承默认）': 'Default',
  '正在替换': 'Replacing',
  '在线 · 长连接已就绪': 'Online · WebSocket Ready',
  '在线 · Webhook 监听中': 'Online · Webhook Ready',
  '已停用': 'Disabled',
  '启动异常': 'Start Error',
  '连接握手中': 'Connecting',
  '启动中': 'Starting',
  '进入会话': 'Open Chat',
  '测试连通': 'Test',
  '编辑': 'Edit',
  '删除': 'Delete',
  '取消': 'Cancel',
  '保存并启动': 'Save & Start',
  '保存修改': 'Save Changes',
  '正在保存…': 'Saving…',
  '已保存并启动账号。': 'Saved and started Lark bot.',
  '已保存修改。': 'Changes saved.',
  '已启用账号。': 'Bot started.',
  '已停用账号。': 'Bot stopped.',
  '已删除账号 {0}。': 'Removed bot {0}.',
  '编辑飞书 / Lark 机器人': 'Edit Feishu / Lark Bot',
  '未重新输入的密钥留空保持原值；支持直接切换长连接 / Webhook 模式、SDK 日志级别与命令前缀。':
    'Leave secret fields blank to keep stored values; switches connection mode, SDK log level, and prefix in place.',
  '修改账号 ID、平台区域或 App ID 将重建接入实例，请确认完整的 App ID 与 App Secret。':
    'Changing ID, region, or App ID replaces the endpoint instance; please re-enter App ID and App Secret.',
  '长连接模式下 Encrypt Key 与 Verification Token 可留空，仅在开放平台启用事件加密时填写。':
    'Encrypt Key and Verification Token are optional in Long Connection mode.',
  '确认删除飞书 / Lark 机器人': 'Remove Lark Bot?',
  '确定要删除账号 {0} 吗？该操作将立即断开连接，且无法撤销。': 'Remove bot {0}? Connection stops immediately and cannot be undone.',
  '确认迁移账号清单到数据库': 'Migrate Accounts to Database?',
  '首次在控制台修改配置将把以下账号从配置文件迁移至数据库作为权威来源：':
    'First console mutation migrates these configured accounts to the database:',
  '立即迁移': 'Migrate Now',
  '账号清单尚未迁移至数据库。完成一次迁移后，配置文件中的 endpoints 将不再覆盖控制台修改。':
    'Account list has not migrated to database yet. Once migrated, config file endpoints stop overriding console edits.',
  '已迁移，账号配置现在以数据库为准。': 'Migrated. Account list is now stored in database.',
  '控制台运行状态可能已变更，请先刷新账号清单后再执行变更操作。': 'Runtime state may be stale; please refresh before retrying.',
  '立即刷新': 'Refresh Now',
  '请填写账号 ID': 'Please enter an Account ID',
  '账号 ID 格式不正确': 'Invalid Account ID format',
  '请填写飞书 / Lark App ID': 'Please enter App ID',
  '请填写 App Secret': 'Please enter App Secret',
  '流式刷新间隔必须是大于等于 50 的数字（ms）': 'Streaming interval must be a number >= 50 (ms)',
  '修改账号 ID、平台域名或 App ID 会重建接入实例，请重新确认 App ID':
    'Changing ID, region, or App ID replaces the endpoint; please re-enter App ID',
  '修改账号标识会重建接入实例，请重新填写 App Secret': 'Changing identity replaces the endpoint; please enter App Secret',
  '连接测试通过：{0}': 'Connection check passed: {0}',
  '连接测试通过：{0}（{1} ms）': 'Connection check passed: {0} ({1} ms)',
  '连接测试未通过：{0}。请确认账号已启动与密钥正确。': 'Connection check failed: {0}. Check running state and credentials.',
  '最近一次启动错误代码：{0}': 'Last start failure code: {0}',
  '输入无效，请检查账号字段。': 'Invalid input; check the form fields.',
  '账号清单已变化，请刷新后重试。': 'Account list changed concurrently; refresh and retry.',
  '当前账号没有执行该操作的权限。': 'You do not have permission to perform this action.',
  '提交结果尚未确认，请先刷新核实，切勿重复提交。': 'Submission outcome unknown; refresh to confirm before retrying.',
  '服务端返回了非 JSON 响应，请检查网关状态后重试。': 'Server returned a non-JSON response; check gateway status.',
  '操作失败，请刷新状态后重试。': 'Action failed; refresh status and retry.',
  '提交请求失败，请检查网络连接并刷新状态。': 'Request could not be submitted; check the network connection and refresh status.',
  '留空保持已配置密钥不变': 'Leave blank to keep stored secret',
  '命令前缀：': 'Prefix: ',
  '事件加密与可选回调参数': 'Event Encryption & Optional Callback Settings',
  '高级与调试参数（SDK 日志级别 / 流式输出）': 'Diagnostics & Streaming (SDK Log Level / Streaming)',
};

export type LarkDriftKind = 'config_only' | 'snapshot_only' | 'changed';

export interface LarkDriftEntry {
  readonly id: string;
  readonly kind: LarkDriftKind;
  readonly instanceId?: string;
  readonly desiredEnabled?: boolean;
  readonly origin?: string;
  readonly fields: readonly string[];
}

export interface LarkDriftStatus {
  readonly authority: 'snapshot' | 'config';
  readonly entries: readonly LarkDriftEntry[];
  readonly unverifiedIds: readonly string[];
  readonly canImport: boolean;
  readonly canWriteback: boolean;
  readonly hasDivergence: boolean;
}

export interface LarkTestFeedback {
  readonly accountKey: string;
  readonly instanceId?: string;
  readonly endpointKey: string;
  readonly ok: boolean;
  readonly reachable: boolean;
  readonly connected: boolean;
  readonly latencyMs?: number;
  readonly phase?: string;
  readonly transportState?: string;
  readonly message: string;
  readonly testedAt: number;
}

export interface LarkAccountView {
  readonly id: string;
  readonly instanceId?: string;
  readonly canonicalId?: string;
  readonly endpoint?: LarkRuntimeEndpoint;
  readonly configured?: AdapterConsoleConfiguredEndpoint;
  readonly summary?: ConsoleEndpointSummary;
  readonly desiredEnabled: boolean;
  readonly configuredValues: Readonly<Record<string, string>>;
  readonly isFeishu: boolean;
  readonly mode: LarkConnectionMode;
  readonly appIdDisplay?: string;
  readonly hasAppSecret: boolean;
  readonly hasEncryptKey: boolean;
  readonly hasVerificationToken: boolean;
  readonly webhookPath: string;
  readonly apiBaseUrl: string;
  readonly logLevel: LarkSdkLogLevel;
  readonly streaming: boolean;
  readonly streamingIntervalMs: string;
  readonly commandPrefix?: string;
  readonly running: boolean;
  readonly online: boolean;
  readonly retiring: boolean;
  readonly phase: ConsoleEndpointPhase;
  readonly transportState?: string;
  readonly transportLabel?: string;
  readonly lastErrorMessage?: string;
  readonly messageStats?: Readonly<{ readonly sent: number; readonly received: number }>;
}

export interface LarkWorkbenchProps {
  readonly pluginId?: string;
  readonly pluginIdOverride?: string;
  readonly adapterKey?: string;
  readonly refreshKey?: number;
  readonly initialStatus?: unknown;
  readonly initialEndpoints?: unknown;
  readonly initialDrift?: unknown;
  readonly initialTestFeedback?: Readonly<Record<string, LarkTestFeedback>>;
  readonly initialTab?: 'runtime' | 'guide';
  readonly localeOverride?: 'zh-CN' | 'en';
}

function asLarkRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asLarkStringRecord(value: unknown): Record<string, string> {
  const src = asLarkRecord(value);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(src)) {
    if (typeof v === 'string') out[k] = v;
    else if (typeof v === 'number' || typeof v === 'boolean') out[k] = String(v);
  }
  return out;
}

export function applyLarkRegionSelection(form: LarkFormState, nextIsFeishu: boolean): LarkFormState {
  const trimmedApiBase = form.apiBaseUrl.trim();
  const shouldSyncDefault =
    !trimmedApiBase ||
    trimmedApiBase === FEISHU_OPEN_API_BASE ||
    trimmedApiBase === LARK_GLOBAL_OPEN_API_BASE;
  return {
    ...form,
    isFeishu: nextIsFeishu,
    apiBaseUrl: shouldSyncDefault ? defaultLarkApiBase(nextIsFeishu) : form.apiBaseUrl,
  };
}

export function normalizeLarkStatus(raw: unknown): AdapterConsoleStatus {
  const r = asLarkRecord(raw);
  const fields = Array.isArray(r.fields) ? (r.fields as AdapterConsoleFieldView[]) : [];
  const running = Array.isArray(r.running) ? (r.running as Array<{ id: string; mode?: string }>) : [];
  const configuredRaw = Array.isArray(r.configured) ? r.configured : [];
  const configured: AdapterConsoleConfiguredEndpoint[] = configuredRaw
    .map((entry) => asLarkRecord(entry))
    .filter((entry) => typeof entry.id === 'string' && entry.id.length > 0)
    .map((entry) => ({
      id: String(entry.id),
      ...(typeof entry.instanceId === 'string' ? { instanceId: entry.instanceId } : {}),
      values: asLarkStringRecord(entry.values ?? entry.fields),
    }));

  const runtimeRaw = r.runtime ? asLarkRecord(r.runtime) : undefined;
  const runtime = runtimeRaw
    ? {
        adapterId: String(runtimeRaw.adapterId ?? LARK_ADAPTER_KEY),
        generation: typeof runtimeRaw.generation === 'number' ? runtimeRaw.generation : 0,
        revision: typeof runtimeRaw.revision === 'number' ? runtimeRaw.revision : null,
        needsMigration: runtimeRaw.needsMigration === true,
        canManage: runtimeRaw.canManage === true,
        canMigrate: runtimeRaw.canMigrate === true,
        canUpdate: runtimeRaw.canUpdate === true,
        canReplace: runtimeRaw.canReplace === true,
        mutableFields: Array.isArray(runtimeRaw.mutableFields)
          ? runtimeRaw.mutableFields.filter((f): f is string => typeof f === 'string')
          : [],
        identityFields: Array.isArray(runtimeRaw.identityFields)
          ? runtimeRaw.identityFields.filter((f): f is string => typeof f === 'string')
          : ['id', 'isFeishu', 'appId'],
        endpoints: Array.isArray(runtimeRaw.endpoints)
          ? runtimeRaw.endpoints
              .map((ep) => {
                const rec = asLarkRecord(ep);
                const endpointId =
                  typeof rec.endpointId === 'string' && rec.endpointId
                    ? rec.endpointId
                    : typeof rec.name === 'string' && rec.name
                      ? rec.name
                      : typeof rec.id === 'string' && rec.id
                        ? rec.id
                        : '';
                return endpointId ? ({ ...rec, endpointId } as LarkRuntimeEndpoint) : null;
              })
              .filter((ep): ep is LarkRuntimeEndpoint => ep !== null && !ep.removed)
          : [],
      }
    : undefined;

  return {
    adapterKey: typeof r.adapterKey === 'string' && r.adapterKey ? r.adapterKey : LARK_ADAPTER_KEY,
    displayName: typeof r.displayName === 'string' && r.displayName ? r.displayName : '飞书 / Lark',
    page: typeof r.page === 'string' && r.page ? r.page : 'index',
    fields,
    canAdd: r.canAdd === true,
    canRemove: r.canRemove === true,
    configStore: r.configStore === true,
    running,
    configured,
    ...(runtime ? { runtime } : {}),
    actions: Array.isArray(r.actions) ? (r.actions as AdapterConsoleStatus['actions']) : [],
    ...(typeof r.docsUrl === 'string' ? { docsUrl: r.docsUrl } : {}),
    ...(typeof r.idPattern === 'string' ? { idPattern: r.idPattern } : {}),
    ...(typeof r.idHint === 'string' ? { idHint: r.idHint } : {}),
    ...(r.idHintI18n && typeof r.idHintI18n === 'object' ? { idHintI18n: asLarkStringRecord(r.idHintI18n) } : {}),
  };
}

export function normalizeLarkEndpointSummaries(raw: unknown): readonly ConsoleEndpointSummary[] {
  const r = asLarkRecord(raw);
  if (!Array.isArray(r.endpoints)) return [];
  return (r.endpoints as ConsoleEndpointSummary[]).filter((item) => {
    if (!item || typeof item !== 'object') return false;
    const adapter = item.endpoint?.adapter ?? item.adapter ?? '';
    return (
      adapter === LARK_ADAPTER_KEY ||
      adapter.startsWith(`${LARK_ADAPTER_KEY}~`) ||
      adapter.startsWith(`${LARK_ADAPTER_KEY}\0`)
    );
  });
}

const LARK_DRIFT_KINDS = new Set<LarkDriftKind>(['config_only', 'snapshot_only', 'changed']);

export function normalizeLarkDrift(raw: unknown): LarkDriftStatus {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      authority: 'config',
      entries: [],
      unverifiedIds: [],
      canImport: false,
      canWriteback: false,
      hasDivergence: false,
    };
  }
  const rec = raw as Record<string, unknown>;
  const authority = rec.authority === 'snapshot' ? 'snapshot' : 'config';
  const rawEntries = Array.isArray(rec.entries) ? rec.entries : [];
  const entries: LarkDriftEntry[] = [];
  for (const item of rawEntries) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    if (typeof entry.id !== 'string' || !entry.id) continue;
    if (!LARK_DRIFT_KINDS.has(entry.kind as LarkDriftKind)) continue;
    const fields = Array.isArray(entry.fields)
      ? entry.fields
          .map((field) =>
            typeof field === 'string'
              ? field
              : field && typeof field === 'object'
                ? (field as { path?: unknown }).path
                : undefined,
          )
          .filter((p): p is string => typeof p === 'string' && p.length > 0)
      : [];
    entries.push({
      id: entry.id,
      kind: entry.kind as LarkDriftKind,
      ...(typeof entry.instanceId === 'string' ? { instanceId: entry.instanceId } : {}),
      ...(typeof entry.desiredEnabled === 'boolean' ? { desiredEnabled: entry.desiredEnabled } : {}),
      ...(typeof entry.origin === 'string' ? { origin: entry.origin } : {}),
      fields,
    });
  }
  const rawUnverified = Array.isArray(rec.unverified) ? rec.unverified : [];
  const unverifiedIds = rawUnverified
    .map((item) =>
      typeof item === 'string'
        ? item
        : item && typeof item === 'object'
          ? (item as { id?: unknown }).id
          : undefined,
    )
    .filter((id): id is string => typeof id === 'string' && id.length > 0);
  const hasDivergence = entries.some(
    (entry) => !(entry.kind === 'snapshot_only' && entry.origin === 'console'),
  );
  return {
    authority,
    entries,
    unverifiedIds,
    canImport: Boolean(rec.canImport),
    canWriteback: Boolean(rec.canWriteback),
    hasDivergence,
  };
}

export function formatLarkHostLabel(urlValue: string | undefined, fallback: string): string {
  if (!urlValue?.trim()) return fallback;
  try {
    return new URL(urlValue.trim()).host || fallback;
  } catch {
    return fallback;
  }
}

export function buildLarkAccountViews(
  status: AdapterConsoleStatus,
  summaries: readonly ConsoleEndpointSummary[],
): readonly LarkAccountView[] {
  const configuredMap = new Map<string, AdapterConsoleConfiguredEndpoint>();
  for (const cfg of status.configured ?? []) {
    configuredMap.set(cfg.id, cfg);
  }
  const runtimeMap = new Map<string, LarkRuntimeEndpoint>();
  for (const rt of (status.runtime?.endpoints ?? []) as readonly LarkRuntimeEndpoint[]) {
    if (!rt.removed && rt.endpointId) runtimeMap.set(rt.endpointId, rt);
  }
  const runningMap = new Map<string, { id: string; mode?: string }>();
  for (const r of status.running ?? []) {
    runningMap.set(r.id, r);
  }
  const summaryMap = new Map<string, ConsoleEndpointSummary>();
  for (const ep of summaries) {
    const id = ep.endpoint?.id || ep.name;
    if (id) summaryMap.set(id, ep);
  }

  const allIds = new Set<string>([
    ...configuredMap.keys(),
    ...runtimeMap.keys(),
    ...runningMap.keys(),
  ]);

  const list: LarkAccountView[] = [];
  for (const id of allIds) {
    const cfg = configuredMap.get(id);
    const rt = runtimeMap.get(id);
    const run = runningMap.get(id);
    const summary = summaryMap.get(id) ?? (rt?.canonicalId ? summaryMap.get(rt.canonicalId) : undefined);
    const configuredValues = cfg?.values ?? {};

    const isFeishu = configuredValues.isFeishu !== 'false';
    const rawMode = configuredValues.mode || run?.mode;
    const mode: LarkConnectionMode = rawMode === 'websocket' ? 'websocket' : 'webhook';
    const running = rt?.started ?? summary?.connected ?? runningMap.has(id);
    const desiredEnabled = rt?.desiredEnabled ?? running;
    const online = summary?.status === 'online' || summary?.connected === true || rt?.admitted === true;
    const phase: ConsoleEndpointPhase =
      summary?.phase
      ?? (online
        ? 'online'
        : rt?.startPhase === 'retrying'
          ? 'retrying'
          : rt?.startPhase === 'failed'
            ? 'failed'
            : running
              ? 'starting'
              : 'offline');

    list.push({
      id,
      ...(cfg?.instanceId ?? rt?.instanceId ? { instanceId: cfg?.instanceId ?? rt?.instanceId } : {}),
      ...(rt?.canonicalId ? { canonicalId: rt.canonicalId } : {}),
      ...(rt ? { endpoint: rt } : {}),
      ...(cfg ? { configured: cfg } : {}),
      ...(summary ? { summary } : {}),
      desiredEnabled,
      configuredValues,
      isFeishu,
      mode,
      ...(configuredValues.appId ? { appIdDisplay: configuredValues.appId } : {}),
      hasAppSecret: Boolean(configuredValues.appSecret),
      hasEncryptKey: Boolean(configuredValues.encryptKey),
      hasVerificationToken: Boolean(configuredValues.verificationToken),
      webhookPath: normalizeLarkWebhookPath(configuredValues.webhookPath),
      apiBaseUrl: configuredValues.apiBaseUrl || defaultLarkApiBase(isFeishu),
      logLevel: resolveLogLevel(configuredValues.logLevel),
      streaming: configuredValues.streaming !== 'false',
      streamingIntervalMs: configuredValues.streamingIntervalMs?.trim() || DEFAULT_LARK_STREAMING_INTERVAL_MS,
      ...(Object.hasOwn(configuredValues, 'commandPrefix')
        ? { commandPrefix: configuredValues.commandPrefix }
        : {}),
      running,
      online,
      retiring: rt?.retiring === true,
      phase,
      ...(summary?.transportState ? { transportState: summary.transportState } : {}),
      ...(summary?.transportLabel ? { transportLabel: summary.transportLabel } : {}),
      ...(summary?.lastError?.message || rt?.startFailure?.message || summary?.startFailure?.code
        ? { lastErrorMessage: summary?.lastError?.message || rt?.startFailure?.message || summary?.startFailure?.code }
        : {}),
      ...(summary?.messageStats ? { messageStats: summary.messageStats } : {}),
    });
  }
  return list;
}
