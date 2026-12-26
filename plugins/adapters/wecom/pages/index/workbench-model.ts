import { getApiBase } from '@zhin.js/client';
import type {
  AdapterConsoleConfiguredEndpoint,
  AdapterConsoleFieldView,
  AdapterConsoleStatus,
  ConsoleEndpointSummary,
} from '@zhin.js/client';
import type { ConsoleEndpointPhase } from '@zhin.js/console';
import type { WecomEndpointConfig } from '../../src/protocol.js';

export const WECOM_ADAPTER_KEY = 'wecom';
export const WECOM_OPEN_PLATFORM_URL = 'https://work.weixin.qq.com/wework_admin/frame';

export type WecomRuntimeView = NonNullable<AdapterConsoleStatus['runtime']>;
export type WecomRuntimeEndpoint = WecomRuntimeView['endpoints'][number] & {
  readonly startPhase?: 'failed' | 'retrying';
  readonly startFailure?: Readonly<{ readonly code?: string; readonly message?: string; readonly at?: number }>;
};

export interface WecomMutationResult {
  readonly saved: true;
  readonly restartRequired: false;
  readonly execution: { readonly status: 'pending' | 'applied' | 'failed'; readonly code?: string };
  readonly runtime: WecomRuntimeView;
}

export type WecomConsoleTextParams = readonly (string | number)[];

export const DEFAULT_WECOM_WEBHOOK_PATH = '/wecom/callback';
export const DEFAULT_WECOM_API_BASE_URL = 'https://qyapi.weixin.qq.com';

const TOKEN_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
// Base64 sextet indices whose low 2 padding bits are 00, so 42 random chars + 1 of these always encodes 32 strict AES-256 bytes.
const AES_KEY_FINAL_ALPHABET = 'AEIMQUYcgkosw048';
const WECOM_MASKED_SENTINEL = '••••••';

export interface WecomFormState {
  readonly id: string;
  readonly corpId: string;
  readonly agentId: string;
  readonly agentSecret: string;
  readonly token: string;
  readonly encodingAESKey: string;
  readonly webhookPath: string;
  readonly apiBaseUrl: string;
  readonly commandPrefix: string;
}

export interface WecomEditBaseline {
  readonly instanceId: string;
  readonly original: WecomFormState;
  readonly hasMaskedCorpId: boolean;
  readonly hasMaskedSecret: boolean;
  readonly hasMaskedToken: boolean;
  readonly hasMaskedAesKey: boolean;
}

export type WecomRpcFetcher = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export interface WecomRpcRuntime<TError extends Error = Error> {
  readonly fetcher: WecomRpcFetcher;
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
 * Safely calls the Console RPC gateway using `res.text()` + `try { JSON.parse }`
 * and guarantees `zhin:auth-required` dispatch on HTTP 401.
 */
export async function executeConsoleRpc<T>(
  type: string,
  payload: Readonly<Record<string, unknown>> | undefined,
  runtime: WecomRpcRuntime,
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

function randomAlphabetChars(length: number, alphabet: string): string {
  const cryptoObj = getCryptoApi();
  const limit = Math.floor(256 / alphabet.length) * alphabet.length;
  const buf = new Uint8Array(Math.max(32, length * 2));
  let out = '';
  while (out.length < length) {
    cryptoObj.getRandomValues(buf);
    for (let i = 0; i < buf.length && out.length < length; i += 1) {
      const value = buf[i]!;
      if (value < limit) {
        out += alphabet[value % alphabet.length]!;
      }
    }
  }
  return out;
}

/** Generates a WeCom callback Token (`[A-Za-z0-9]{length}`) via `crypto.getRandomValues`. */
export function generateWecomToken(length = 24): string {
  return randomAlphabetChars(length, TOKEN_ALPHABET);
}

/** Generates a 43-char alphanumeric WeCom `EncodingAESKey` decoding strictly to 32 bytes. */
export function generateWecomEncodingAESKey(): string {
  return `${randomAlphabetChars(42, TOKEN_ALPHABET)}${randomAlphabetChars(1, AES_KEY_FINAL_ALPHABET)}`;
}

export function normalizeWecomWebhookPath(path?: string): string {
  const trimmed = (path ?? '').trim();
  if (!trimmed) return DEFAULT_WECOM_WEBHOOK_PATH;
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

/** Address of the bot Host the Console is connected to; the Console page itself may be served from another site. */
export function resolveCurrentOrigin(): string {
  return getApiBase().replace(/\/+$/, '');
}

export function buildWecomCallbackUrl(webhookPath?: string, originOverride?: string): string {
  const path = normalizeWecomWebhookPath(webhookPath);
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

export function isValidWecomEncodingAESKey(value: string): boolean {
  const trimmed = value.trim();
  return /^[A-Za-z0-9+/]{43}$/u.test(trimmed);
}

export function suggestNextWecomEndpointId(existingIds: readonly string[]): string {
  const taken = new Set(existingIds);
  for (let index = 1; index < 1000; index += 1) {
    const candidate = `wecom-${index}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `wecom-${Date.now()}`;
}

export function createEmptyWecomForm(existingIds: readonly string[] = []): WecomFormState {
  return {
    id: suggestNextWecomEndpointId(existingIds),
    corpId: '',
    agentId: '',
    agentSecret: '',
    token: '',
    encodingAESKey: '',
    webhookPath: DEFAULT_WECOM_WEBHOOK_PATH,
    apiBaseUrl: DEFAULT_WECOM_API_BASE_URL,
    commandPrefix: '',
  };
}

function unmaskedOrEmpty(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value === WECOM_MASKED_SENTINEL ? '' : value;
}

export function createWecomEditBaseline(
  endpoint: Pick<WecomRuntimeEndpoint, 'endpointId' | 'instanceId'>,
  configured?: AdapterConsoleConfiguredEndpoint,
): WecomEditBaseline {
  const values = configured?.values ?? {};
  const corpIdRaw = typeof values.corpId === 'string' ? values.corpId : '';
  const secretRaw = typeof values.agentSecret === 'string' ? values.agentSecret : '';
  const tokenRaw = typeof values.token === 'string' ? values.token : '';
  const aesRaw = typeof values.encodingAESKey === 'string' ? values.encodingAESKey : '';

  const original: WecomFormState = {
    id: endpoint.endpointId || configured?.id || '',
    corpId: unmaskedOrEmpty(corpIdRaw),
    agentId: unmaskedOrEmpty(values.agentId),
    agentSecret: unmaskedOrEmpty(secretRaw),
    token: unmaskedOrEmpty(tokenRaw),
    encodingAESKey: unmaskedOrEmpty(aesRaw),
    webhookPath: normalizeWecomWebhookPath(unmaskedOrEmpty(values.webhookPath) || DEFAULT_WECOM_WEBHOOK_PATH),
    apiBaseUrl: unmaskedOrEmpty(values.apiBaseUrl) || DEFAULT_WECOM_API_BASE_URL,
    commandPrefix: typeof values.commandPrefix === 'string' ? values.commandPrefix : '',
  };

  return {
    instanceId: endpoint.instanceId,
    original,
    hasMaskedCorpId: corpIdRaw === WECOM_MASKED_SENTINEL,
    hasMaskedSecret: secretRaw === WECOM_MASKED_SENTINEL,
    hasMaskedToken: tokenRaw === WECOM_MASKED_SENTINEL,
    hasMaskedAesKey: aesRaw === WECOM_MASKED_SENTINEL,
  };
}

export interface WecomAddPayload {
  readonly action: 'add';
  readonly id: string;
  readonly values: Record<string, string>;
}

export type WecomSavePayload =
  | WecomAddPayload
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

export type WecomAddValidation =
  | { readonly ok: true; readonly payload: WecomAddPayload }
  | { readonly ok: false; readonly error: string };

export type WecomPayloadValidation =
  | { readonly ok: true; readonly payload: WecomSavePayload }
  | { readonly ok: false; readonly error: string };

type StringKeys<T> = { [K in keyof T]-?: T[K] extends string | undefined ? K : never }[keyof T];
type WecomConfigFieldKey = StringKeys<WecomEndpointConfig> | 'commandPrefix';

function setIfNonEmpty(target: Record<string, string>, key: WecomConfigFieldKey, value: string): void {
  const trimmed = value.trim();
  if (trimmed) target[key] = trimmed;
}

export function validateAndBuildWecomAddPayload(
  form: WecomFormState,
  t: (zh: string, ...values: WecomConsoleTextParams) => string,
  idPattern?: string,
  idHint?: string,
): WecomAddValidation {
  const id = form.id.trim();
  if (!id) return { ok: false, error: t('请填写账号 ID') };
  if (idPattern) {
    try {
      if (!new RegExp(idPattern, 'u').test(id)) {
        return { ok: false, error: idHint ?? t('账号 ID 格式不正确') };
      }
    } catch {
      // Ignore invalid host regex pattern cleanly
    }
  }
  if (!form.corpId.trim()) return { ok: false, error: t('请填写企业 ID (CorpID)') };
  if (!form.agentId.trim()) return { ok: false, error: t('请填写应用 AgentId') };
  if (!form.agentSecret.trim()) return { ok: false, error: t('请填写应用 Secret') };
  if (!form.token.trim()) return { ok: false, error: t('请填写或生成接收消息 Token') };
  const aes = form.encodingAESKey.trim();
  if (!aes) return { ok: false, error: t('请填写或生成 EncodingAESKey') };
  if (!isValidWecomEncodingAESKey(aes)) {
    return { ok: false, error: t('EncodingAESKey 必须是 43 位字符（仅字母与数字）') };
  }

  const values: Record<string, string> = {};
  setIfNonEmpty(values, 'corpId', form.corpId);
  setIfNonEmpty(values, 'agentId', form.agentId);
  setIfNonEmpty(values, 'agentSecret', form.agentSecret);
  setIfNonEmpty(values, 'token', form.token);
  setIfNonEmpty(values, 'encodingAESKey', aes);
  values.webhookPath = normalizeWecomWebhookPath(form.webhookPath);
  setIfNonEmpty(values, 'apiBaseUrl', form.apiBaseUrl);
  if (form.commandPrefix.trim() !== '') {
    values.commandPrefix = form.commandPrefix;
  }

  return { ok: true, payload: { action: 'add', id, values } };
}

export function isWecomIdentityModified(form: WecomFormState, baseline: WecomEditBaseline): boolean {
  if (form.id.trim() !== baseline.original.id.trim()) return true;
  if (form.agentId.trim() !== baseline.original.agentId.trim()) return true;
  const corpTrimmed = form.corpId.trim();
  if (baseline.hasMaskedCorpId) {
    return corpTrimmed !== '';
  }
  return corpTrimmed !== baseline.original.corpId.trim();
}

export function validateAndBuildWecomEditPayload(
  form: WecomFormState,
  baseline: WecomEditBaseline,
  t: (zh: string, ...values: WecomConsoleTextParams) => string,
  idPattern?: string,
  idHint?: string,
): WecomPayloadValidation {
  const id = form.id.trim();
  if (!id) return { ok: false, error: t('请填写账号 ID') };
  if (idPattern) {
    try {
      if (!new RegExp(idPattern, 'u').test(id)) {
        return { ok: false, error: idHint ?? t('账号 ID 格式不正确') };
      }
    } catch {
      // Ignore invalid host regex pattern cleanly
    }
  }
  if (!form.agentId.trim()) return { ok: false, error: t('请填写应用 AgentId') };
  const aes = form.encodingAESKey.trim();
  if (aes && !isValidWecomEncodingAESKey(aes)) {
    return { ok: false, error: t('EncodingAESKey 必须是 43 位字符（仅字母与数字）') };
  }

  const replacing = isWecomIdentityModified(form, baseline);
  if (replacing) {
    if (!form.corpId.trim() && !baseline.hasMaskedCorpId) {
      return { ok: false, error: t('修改账号标识（ID / CorpID / AgentId）会重建接入实例，请重新确认企业 ID (CorpID)') };
    }
    if (!form.agentSecret.trim() && !baseline.hasMaskedSecret && !baseline.original.agentSecret.trim()) {
      return { ok: false, error: t('修改账号标识会重建接入实例，请填写应用 Secret') };
    }
    if (!form.token.trim() && !baseline.hasMaskedToken && !baseline.original.token.trim()) {
      return { ok: false, error: t('修改账号标识会重建接入实例，请填写接收消息 Token') };
    }
    if (!aes && !baseline.hasMaskedAesKey && !baseline.original.encodingAESKey.trim()) {
      return { ok: false, error: t('修改账号标识会重建接入实例，请填写 43 位 EncodingAESKey') };
    }

    const values: Record<string, string> = {};
    setIfNonEmpty(values, 'corpId', form.corpId);
    setIfNonEmpty(values, 'agentId', form.agentId);
    setIfNonEmpty(values, 'agentSecret', form.agentSecret);
    setIfNonEmpty(values, 'token', form.token);
    setIfNonEmpty(values, 'encodingAESKey', aes);
    values.webhookPath = normalizeWecomWebhookPath(form.webhookPath);
    setIfNonEmpty(values, 'apiBaseUrl', form.apiBaseUrl);
    if (form.commandPrefix.trim() !== '') {
      values.commandPrefix = form.commandPrefix;
    }

    return {
      ok: true,
      payload: { action: 'replace', instanceId: baseline.instanceId, id, values },
    };
  }

  const values: Record<string, string> = {};
  if (form.agentSecret.trim()) values.agentSecret = form.agentSecret.trim();
  if (form.token.trim()) values.token = form.token.trim();
  if (aes) values.encodingAESKey = aes;

  const nextPath = normalizeWecomWebhookPath(form.webhookPath);
  if (nextPath !== baseline.original.webhookPath) values.webhookPath = nextPath;

  const nextApiBase = form.apiBaseUrl.trim() || DEFAULT_WECOM_API_BASE_URL;
  if (nextApiBase !== baseline.original.apiBaseUrl) values.apiBaseUrl = nextApiBase;

  const normalizedPrefix = form.commandPrefix.trim() === '' ? '' : form.commandPrefix;
  if (normalizedPrefix !== baseline.original.commandPrefix) {
    values.commandPrefix = normalizedPrefix;
  }

  return {
    ok: true,
    payload: { action: 'update', instanceId: baseline.instanceId, values },
  };
}

export function wecomChatHref(endpointId: string): string {
  return `/scope/wecom/${encodeURIComponent(endpointId)}`;
}

export function resolveWecomStatusBadge(
  endpoint: WecomRuntimeEndpoint,
  summary: ConsoleEndpointSummary | undefined,
  t: (zh: string, ...values: WecomConsoleTextParams) => string,
): { readonly status: 'ok' | 'warn' | 'error' | 'progress' | 'neutral'; readonly label: string } {
  if (endpoint.retiring) return { status: 'progress', label: t('正在替换') };
  if (summary?.connected || summary?.status === 'online') {
    return { status: 'ok', label: t('在线 · 回调监听中') };
  }
  if (!endpoint.desiredEnabled) return { status: 'neutral', label: t('已停用') };
  if (summary?.lastError || summary?.startFailure) {
    return { status: 'error', label: t('启动异常') };
  }
  if (endpoint.started) {
    return { status: 'progress', label: summary?.transportLabel ?? t('等待回调验签') };
  }
  return { status: 'warn', label: t('启动中') };
}

export function formatWecomFailureReason(
  summary: ConsoleEndpointSummary | undefined,
  t: (zh: string, ...values: WecomConsoleTextParams) => string,
): string | undefined {
  if (!summary) return undefined;
  const reason = summary.lastError?.message;
  if (reason) return reason;
  const code = summary.lastError?.category ?? summary.startFailure?.code;
  if (code) return t('最近一次启动错误代码：{0}', code);
  return undefined;
}

export function safePickRuntime(status: AdapterConsoleStatus | undefined): WecomRuntimeView | undefined {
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

export const WECOM_WORKBENCH_DICTIONARY: Readonly<Record<string, string>> = {
  '企业微信': 'WeCom',
  '管理企业微信自建应用机器人、事件回调加密与多账号接入状态。': 'Manage WeCom custom enterprise apps, encrypted callbacks, and connected bot instances.',
  '新增企业微信应用': 'Add WeCom App',
  '新增第一个企业微信应用': 'Add First WeCom App',
  '企业应用与账号列表': 'Enterprise App Accounts',
  '已接入应用': 'Configured Apps',
  '在线实例': 'Online Instances',
  '回调接收路径': 'Callback Path',
  '尚未配置企业微信应用': 'No WeCom Apps Configured Yet',
  '创建企业微信自建应用并在下方填入 CorpID、AgentId、Secret 与回调加密参数，即可启用机器人。': 'Create a custom WeCom app and fill in CorpID, AgentId, Secret, and callback encryption keys to start.',
  '回调 URL 实时预览与接入向导': 'Callback URL Preview & Setup Guide',
  '用于企业微信管理后台「接收消息 → 设置 API 接收」中的 URL 配置。': 'Paste this URL into WeCom Admin under Receive Messages -> Set API Callback.',
  '回调路径': 'Webhook Path',
  '控制台公网域名（可选覆盖）': 'Public Domain Override (Optional)',
  '复制回调 URL': 'Copy Callback URL',
  '已复制': 'Copied',
  '当前地址为内网或本地回环地址，请在企业微信后台填入可被公网 HTTPS 访问的网关域名。': 'Current origin appears local or private; replace it with your public HTTPS domain in WeCom Admin.',
  '企业微信后台四步接入清单': '4-Step WeCom Integration Checklist',
  '展开详细步骤': 'View Step-by-Step Guide',
  '1. 在企业微信管理后台「应用管理 → 自建 → 创建应用」，获取 CorpID、AgentId 与应用 Secret（服务端字段为 agentSecret）。': '1. Create a custom app in WeCom Admin and copy CorpID, AgentId, and App Secret (submitted as agentSecret).',
  '2. 在「接收消息 → 设置 API 接收」填入上方生成的回调 URL（Zhin 同时挂载 GET 签名验签与 POST AES-256-CBC 解密路由）。': '2. Paste the callback URL above into Set API Callback (Zhin serves both GET verification and POST AES-256-CBC decryption).',
  '3. 在新增或编辑弹窗中填写或一键安全生成 Token 与 43 位 EncodingAESKey，先保存并启动 Zhin 账号，再回企微后台点「保存」。': '3. Generate or enter Token and 43-char EncodingAESKey, save and start the endpoint in Zhin first, then click Save in WeCom Admin.',
  '4. 配置「企业可信 IP」，随后即可点击账号卡片的「进入会话」跳转到对话调试页。': '4. Allowlist your outbound IP in Trusted IPs, then open any account chat page via Open Chat.',
  '账号 ID': 'Account ID',
  '命令前缀': 'Command Prefix',
  '命令前缀（可选）': 'Command Prefix (Optional)',
  '留空则继承全局或适配器默认前缀，支持尾部空格如 "/ "': 'Leave blank to inherit default prefix; trailing whitespace like "/ " is preserved.',
  '企业 ID (CorpID)': 'Corporation ID (CorpID)',
  '应用 AgentId': 'Application AgentId',
  '应用 Secret (agentSecret)': 'App Secret (agentSecret)',
  '接收消息 Token': 'Callback Token',
  '安全生成': 'Generate',
  'EncodingAESKey（43 位加解密密钥）': 'EncodingAESKey (43 chars)',
  '生成 43 位密钥': 'Generate 43-char Key',
  'API Base URL': 'API Base URL',
  '正在替换': 'Replacing',
  '在线 · 回调监听中': 'Online · Callback Ready',
  '已停用': 'Disabled',
  '启动异常': 'Start Error',
  '等待回调验签': 'Awaiting Verification',
  '启动中': 'Starting',
  '进入会话': 'Open Chat',
  '测试连通': 'Test',
  '编辑': 'Edit',
  '删除': 'Delete',
  '取消': 'Cancel',
  '保存并启动': 'Save & Start',
  '保存修改': 'Save Changes',
  '正在保存…': 'Saving…',
  '已保存并启动账号。': 'Saved and started WeCom app.',
  '已保存修改。': 'Changes saved.',
  '已启用账号。': 'Account started.',
  '已停用账号。': 'Account stopped.',
  '已删除账号 {0}。': 'Removed account {0}.',
  '编辑企业微信应用': 'Edit WeCom App',
  '未修改的密钥请留空，保持原保存值不变；修改账号 ID / CorpID / AgentId 将重建接入实例。': 'Leave secret fields blank to keep existing values. Changing ID / CorpID / AgentId recreates the endpoint.',
  '修改账号标识（ID / CorpID / AgentId）将重建接入实例，请确认并填写完整凭证。': 'Modifying identity fields (ID / CorpID / AgentId) will replace the endpoint instance; please enter all credentials.',
  '确认删除企业微信应用': 'Remove WeCom App?',
  '确定要删除账号 {0} 吗？该操作会立即停止接收回调，且无法撤销。': 'Remove account {0}? Callback handling stops immediately and cannot be undone.',
  '确认迁移账号清单到数据库': 'Migrate Accounts to Database?',
  '首次在控制台修改配置将把以下账号从配置文件迁移至数据库作为权威来源：': 'First console mutation migrates these configured accounts to the database:',
  '立即迁移': 'Migrate Now',
  '账号清单尚未迁移至数据库。完成一次迁移后，配置文件中的 endpoints 将不再覆盖控制台修改。': 'Account inventory has not migrated to database yet. Once migrated, config file endpoints no longer override console changes.',
  '已迁移，账号配置现在以数据库为准。': 'Migrated. Account list is now stored in database.',
  '控制台运行状态可能已变更，请先刷新账号清单后再执行变更操作。': 'Runtime state may be stale; please refresh before retrying.',
  '立即刷新': 'Refresh Now',
  '请填写账号 ID': 'Please enter an Account ID',
  '账号 ID 格式不正确': 'Invalid Account ID format',
  '请填写企业 ID (CorpID)': 'Please enter CorpID',
  '请填写应用 AgentId': 'Please enter AgentId',
  '请填写应用 Secret': 'Please enter Application Secret',
  '请填写或生成接收消息 Token': 'Please enter or generate a Callback Token',
  '请填写或生成 EncodingAESKey': 'Please enter or generate an EncodingAESKey',
  'EncodingAESKey 必须是 43 位字符（仅字母与数字）': 'EncodingAESKey must be 43 alphanumeric characters',
  '连接测试通过：{0}': 'Connection check passed: {0}',
  '连接测试通过：{0}（{1} ms）': 'Connection check passed: {0} ({1} ms)',
  '连接测试未通过：{0}。请确认账号已启动与密钥正确。': 'Connection check failed: {0}. Verify the app is running and credentials are valid.',
  '最近一次启动错误代码：{0}': 'Last start failure code: {0}',
  '输入无效，请检查账号字段。': 'Invalid input; please verify the form fields.',
  '账号清单已变化，请刷新后重试。': 'Account list changed concurrently; please refresh and retry.',
  '当前账号没有执行该操作的权限。': 'You do not have permission to perform this action.',
  '提交结果尚未确认，请先刷新核实，切勿重复提交。': 'Submission outcome unknown; refresh to confirm before retrying.',
  '服务端返回了非 JSON 响应，请检查网关状态后重试。': 'Server returned a non-JSON response; check gateway status and retry.',
  '操作失败，请刷新状态后重试。': 'Action failed; refresh status and retry.',
  '提交请求失败，请检查网络连接并刷新状态。': 'Request could not be submitted; check the network connection and refresh status.',
  '修改账号标识（ID / CorpID / AgentId）会重建接入实例，请重新确认企业 ID (CorpID)':
    'Changing ID, CorpID, or AgentId replaces the endpoint; please re-enter CorpID',
  '修改账号标识会重建接入实例，请填写应用 Secret': 'Changing identity replaces the endpoint; please enter App Secret',
  '修改账号标识会重建接入实例，请填写接收消息 Token': 'Changing identity replaces the endpoint; please enter Callback Token',
  '修改账号标识会重建接入实例，请填写 43 位 EncodingAESKey': 'Changing identity replaces the endpoint; please enter the 43-character EncodingAESKey',
  '留空保持已配置密钥不变': 'Leave blank to keep existing secret',
  '未配置（点击生成或输入）': 'Not set (generate or type)',
  '命令前缀：': 'Prefix: ',
  '未设置（继承默认）': 'Default',
  '状态：': 'Status: ',
  '接口地址：': 'API Base: ',
};

export type WecomDriftKind = 'config_only' | 'snapshot_only' | 'changed';

export interface WecomDriftEntry {
  readonly id: string;
  readonly kind: WecomDriftKind;
  readonly instanceId?: string;
  readonly desiredEnabled?: boolean;
  readonly origin?: string;
  readonly fields: readonly string[];
}

export interface WecomDriftStatus {
  readonly authority: 'snapshot' | 'config';
  readonly entries: readonly WecomDriftEntry[];
  readonly unverifiedIds: readonly string[];
  readonly canImport: boolean;
  readonly canWriteback: boolean;
  readonly hasDivergence: boolean;
}

export interface WecomTestFeedback {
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

export interface WecomAccountView {
  readonly id: string;
  readonly instanceId?: string;
  readonly canonicalId?: string;
  readonly endpoint?: WecomRuntimeEndpoint;
  readonly configured?: AdapterConsoleConfiguredEndpoint;
  readonly summary?: ConsoleEndpointSummary;
  readonly desiredEnabled: boolean;
  readonly configuredValues: Readonly<Record<string, string>>;
  readonly corpIdDisplay?: string;
  readonly agentIdDisplay?: string;
  readonly hasAgentSecret: boolean;
  readonly hasToken: boolean;
  readonly hasEncodingAESKey: boolean;
  readonly webhookPath: string;
  readonly apiBaseUrl: string;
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

export interface WecomWorkbenchProps {
  readonly pluginId?: string;
  readonly pluginIdOverride?: string;
  readonly adapterKey?: string;
  readonly refreshKey?: number;
  readonly initialStatus?: unknown;
  readonly initialEndpoints?: unknown;
  readonly initialDrift?: unknown;
  readonly initialTestFeedback?: Readonly<Record<string, WecomTestFeedback>>;
  readonly initialTab?: 'runtime' | 'guide';
  readonly localeOverride?: 'zh-CN' | 'en';
}

function asWecomRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asWecomStringRecord(value: unknown): Record<string, string> {
  const src = asWecomRecord(value);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(src)) {
    if (typeof v === 'string') out[k] = v;
    else if (typeof v === 'number' || typeof v === 'boolean') out[k] = String(v);
  }
  return out;
}

export function normalizeWecomStatus(raw: unknown): AdapterConsoleStatus {
  const r = asWecomRecord(raw);
  const fields = Array.isArray(r.fields) ? (r.fields as AdapterConsoleFieldView[]) : [];
  const running = Array.isArray(r.running) ? (r.running as Array<{ id: string; mode?: string }>) : [];
  const configuredRaw = Array.isArray(r.configured) ? r.configured : [];
  const configured: AdapterConsoleConfiguredEndpoint[] = configuredRaw
    .map((entry) => asWecomRecord(entry))
    .filter((entry) => typeof entry.id === 'string' && entry.id.length > 0)
    .map((entry) => ({
      id: String(entry.id),
      ...(typeof entry.instanceId === 'string' ? { instanceId: entry.instanceId } : {}),
      values: asWecomStringRecord(entry.values ?? entry.fields),
    }));

  const runtimeRaw = r.runtime ? asWecomRecord(r.runtime) : undefined;
  const runtime = runtimeRaw
    ? {
        adapterId: String(runtimeRaw.adapterId ?? WECOM_ADAPTER_KEY),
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
          : ['id', 'corpId', 'agentId'],
        endpoints: Array.isArray(runtimeRaw.endpoints)
          ? runtimeRaw.endpoints
              .map((ep) => {
                const rec = asWecomRecord(ep);
                const endpointId =
                  typeof rec.endpointId === 'string' && rec.endpointId
                    ? rec.endpointId
                    : typeof rec.name === 'string' && rec.name
                      ? rec.name
                      : typeof rec.id === 'string' && rec.id
                        ? rec.id
                        : '';
                return endpointId ? ({ ...rec, endpointId } as WecomRuntimeEndpoint) : null;
              })
              .filter((ep): ep is WecomRuntimeEndpoint => ep !== null && !ep.removed)
          : [],
      }
    : undefined;

  return {
    adapterKey: typeof r.adapterKey === 'string' && r.adapterKey ? r.adapterKey : WECOM_ADAPTER_KEY,
    displayName: typeof r.displayName === 'string' && r.displayName ? r.displayName : '企业微信 / WeCom',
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
    ...(r.idHintI18n && typeof r.idHintI18n === 'object' ? { idHintI18n: asWecomStringRecord(r.idHintI18n) } : {}),
  };
}

export function normalizeWecomEndpointSummaries(raw: unknown): readonly ConsoleEndpointSummary[] {
  const r = asWecomRecord(raw);
  if (!Array.isArray(r.endpoints)) return [];
  return (r.endpoints as ConsoleEndpointSummary[]).filter((item) => {
    if (!item || typeof item !== 'object') return false;
    const adapter = item.endpoint?.adapter ?? item.adapter ?? '';
    return (
      adapter === WECOM_ADAPTER_KEY ||
      adapter.startsWith(`${WECOM_ADAPTER_KEY}~`) ||
      adapter.startsWith(`${WECOM_ADAPTER_KEY}\0`)
    );
  });
}

const WECOM_DRIFT_KINDS = new Set<WecomDriftKind>(['config_only', 'snapshot_only', 'changed']);

export function normalizeWecomDrift(raw: unknown): WecomDriftStatus {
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
  const entries: WecomDriftEntry[] = [];
  for (const item of rawEntries) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    if (typeof entry.id !== 'string' || !entry.id) continue;
    if (!WECOM_DRIFT_KINDS.has(entry.kind as WecomDriftKind)) continue;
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
      kind: entry.kind as WecomDriftKind,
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

export function formatWecomHostLabel(urlValue: string | undefined, fallback: string): string {
  if (!urlValue?.trim()) return fallback;
  try {
    return new URL(urlValue.trim()).host || fallback;
  } catch {
    return fallback;
  }
}

export function buildWecomAccountViews(
  status: AdapterConsoleStatus,
  summaries: readonly ConsoleEndpointSummary[],
): readonly WecomAccountView[] {
  const configuredMap = new Map<string, AdapterConsoleConfiguredEndpoint>();
  for (const cfg of status.configured ?? []) {
    configuredMap.set(cfg.id, cfg);
  }
  const runtimeMap = new Map<string, WecomRuntimeEndpoint>();
  for (const rt of (status.runtime?.endpoints ?? []) as readonly WecomRuntimeEndpoint[]) {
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

  const list: WecomAccountView[] = [];
  for (const id of allIds) {
    const cfg = configuredMap.get(id);
    const rt = runtimeMap.get(id);
    const run = runningMap.get(id);
    const summary = summaryMap.get(id) ?? (rt?.canonicalId ? summaryMap.get(rt.canonicalId) : undefined);
    const configuredValues = cfg?.values ?? {};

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
      ...(configuredValues.corpId ? { corpIdDisplay: configuredValues.corpId } : {}),
      ...(configuredValues.agentId ? { agentIdDisplay: configuredValues.agentId } : {}),
      hasAgentSecret: Boolean(configuredValues.agentSecret),
      hasToken: Boolean(configuredValues.token),
      hasEncodingAESKey: Boolean(configuredValues.encodingAESKey),
      webhookPath: normalizeWecomWebhookPath(configuredValues.webhookPath),
      apiBaseUrl: configuredValues.apiBaseUrl || DEFAULT_WECOM_API_BASE_URL,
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
