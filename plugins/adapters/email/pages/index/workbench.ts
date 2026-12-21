import {
  PluginRpcError,
  apiFetch,
  getApiBase,
  getToken,
  handleUnauthorized,
  resolvePluginId,
  resolveSyncPluginId,
    type AdapterConsoleConfiguredEndpoint,
  type AdapterConsoleConnectionTest,
  type AdapterConsoleFieldView,
  type AdapterConsoleStatus,
  type ConsoleEndpointSummary,
  type ConsoleLocale,
  buildKitLocaleCatalog,
  createTranslator,
  type IntlTranslator,
} from '@zhin.js/client';
import type { ConsoleEndpointPhase } from '@zhin.js/console';
import type { EmailEndpointConfig } from '../../src/protocol.js';
import type { EmailSdkLogLevel } from '../../src/sdk-logger.js';

export const EMAIL_ADAPTER_KEY = 'email';
export const DEFAULT_CHECK_INTERVAL_MS = 60_000;
export const DEFAULT_RECONNECT_INTERVAL_MS = 5_000;
export const DEFAULT_MAILBOX = 'INBOX';
export const DEFAULT_DOWNLOAD_PATH = './downloads/email';
export const DEFAULT_MAX_FILE_SIZE_BYTES = 10_485_760;

export const EMAIL_LOG_LEVEL_VALUES: readonly EmailSdkLogLevel[] = Object.freeze([
  'off',
  'error',
  'warn',
  'info',
  'debug',
]);

export type EmailEndpointConfigShape = EmailEndpointConfig;

export interface EmailProviderPreset {
  readonly id: 'gmail' | 'outlook' | 'qq' | '163' | 'feishu';
  readonly label: string;
  readonly labelEn: string;
  readonly smtpHost: string;
  readonly smtpPort: number;
  readonly smtpSecure: boolean;
  readonly imapHost: string;
  readonly imapPort: number;
  readonly imapTls: boolean;
  readonly authNote: string;
  readonly authNoteEn: string;
}

export const EMAIL_PROVIDER_PRESETS: readonly EmailProviderPreset[] = Object.freeze([
  {
    id: 'gmail',
    label: 'Gmail',
    labelEn: 'Gmail',
    smtpHost: 'smtp.gmail.com',
    smtpPort: 465,
    smtpSecure: true,
    imapHost: 'imap.gmail.com',
    imapPort: 993,
    imapTls: true,
    authNote: '需先为 Google 账号开启「两步验证」，并在安全设置 -> 应用专用密码中生成 16 位应用密码（勿填 Google 登录密码），同时在 Gmail 设置启用 IMAP。',
    authNoteEn: 'Enable 2-Step Verification on your Google Account, create a 16-character App Password under Security (do not use your main password), and enable IMAP in Gmail settings.',
  },
  {
    id: 'outlook',
    label: 'Outlook',
    labelEn: 'Outlook / Microsoft 365',
    smtpHost: 'smtp.office365.com',
    smtpPort: 587,
    smtpSecure: false,
    imapHost: 'outlook.office365.com',
    imapPort: 993,
    imapTls: true,
    authNote: 'SMTP 使用 587 端口（STARTTLS，关闭直接 SSL/TLS），IMAP 使用 993 TLS；请确认账号已启用 SMTP AUTH 与 IMAP，开启双重验证时请填写应用密码。',
    authNoteEn: 'SMTP uses port 587 (STARTTLS, smtp.secure=false) and IMAP uses port 993 (TLS=true). Ensure SMTP AUTH and IMAP are enabled and use an App Password if MFA is active.',
  },
  {
    id: 'qq',
    label: 'QQ 邮箱',
    labelEn: 'QQ Mail',
    smtpHost: 'smtp.qq.com',
    smtpPort: 465,
    smtpSecure: true,
    imapHost: 'imap.qq.com',
    imapPort: 993,
    imapTls: true,
    authNote: '登录 QQ 邮箱网页版 -> 设置 -> 账户，开启「IMAP/SMTP 服务」并按短信验证指引生成 16 位客户端授权码（填入密码框，勿填 QQ 登录密码）。',
    authNoteEn: 'Open QQ Mail Web -> Settings -> Account, enable IMAP/SMTP service, and generate a 16-character Authorization Code instead of your QQ password.',
  },
  {
    id: '163',
    label: '163 邮箱',
    labelEn: '163 Mail',
    smtpHost: 'smtp.163.com',
    smtpPort: 465,
    smtpSecure: true,
    imapHost: 'imap.163.com',
    imapPort: 993,
    imapTls: true,
    authNote: '登录网易 163 邮箱网页版 -> 设置 -> POP3/SMTP/IMAP，开启「IMAP/SMTP 服务」并新增客户端授权密码（保存后仅展示一次，填入下方授权码栏）。',
    authNoteEn: 'Open 163 Mail Web -> Settings -> POP3/SMTP/IMAP, enable IMAP/SMTP service, and create a Client Authorization Password for both SMTP and IMAP.',
  },
  {
    id: 'feishu',
    label: '飞书企业邮',
    labelEn: 'Feishu Mail',
    smtpHost: 'smtp.feishu.cn',
    smtpPort: 465,
    smtpSecure: true,
    imapHost: 'imap.feishu.cn',
    imapPort: 993,
    imapTls: true,
    authNote: '登录飞书邮箱网页端设置 ->「第三方客户端登录」，生成专属客户端应用密码（不要填写飞书登录密码；如无该选项需企业管理员放行 IMAP/SMTP）。',
    authNoteEn: 'Open Feishu Mail Settings -> Third-party Client Login and generate a dedicated App Password (do not use your Feishu password; confirm org admin policy allows IMAP/SMTP).',
  },
]);

export const EMAIL_DICTIONARY: Readonly<Record<string, string>> = Object.freeze({
  'Email': 'Email',
  'Email (IMAP + SMTP) 工作台': 'Email (IMAP + SMTP) Workbench',
  '邮箱账号与 IMAP / SMTP 管理': 'Email accounts and IMAP/SMTP settings',
  '添加邮箱账号': 'Add Email Account',
  '添加账号': 'Add Account',
  '刷新状态': 'Refresh',
  '邮件通道在线': 'Mailboxes Live',
  '通道异常': 'Attention',
  '正在握手': 'Handshaking',
  '等待接入': 'Standby',
  '附件解析 ({0})': 'Attachments ({0})',
  '共 {0} 个邮箱': 'of {0} total',
  '运行实例': 'Active Mailboxes',
  'IMAP 监听中': 'IMAP Polling',
  'TLS 加密': 'TLS Protected',
  'IMAP TLS / SSL': 'IMAP TLS / SSL',
  '自动落盘': 'Saved to Disk',

  '邮件收发处理流水线': 'Email Inbound & Outbound Pipeline',
  '覆盖主流邮箱服务商预设、IMAP 收件轮询、TLS 授权码鉴权与 SMTP 自动回复链路':
    'End-to-end provider presets, IMAP mailbox polling, TLS app password auth, and SMTP auto-reply',
  '邮件服务商': 'Mail Provider',
  'Gmail / QQ / 163 / 飞书 / Outlook': 'Gmail / QQ / 163 / Feishu / Outlook',
  '5 家内置预设': '5 Built-in Presets',
  'IMAP 收件轮询': 'IMAP Polling',
  'INBOX 定时拉取未读邮件': 'Periodic unread fetch',
  '{0} · 每 {1}ms': '{0} · {1}ms',
  'TLS 授权码鉴权': 'TLS App Password Auth',
  '独立应用专用授权码校验': 'App password TLS check',
  '凭据已就绪': 'Credentials Ready',
  '待补全密码': 'Password Missing',
  'TLS 通道保护': 'TLS Transport',
  'SMTP 自动回复': 'SMTP Auto-Reply',
  '保留邮件主题与线索引用': 'Thread-aware SMTP reply',

  '邮箱实例列表': 'Mailbox Accounts',
  '{0} 在线 · {1} 异常': '{0} online · {1} error',
  '{0} / {1} 在线': '{0} / {1} online',
  '未接入邮箱': 'No mailboxes connected',
  '查看详情': 'View Details',
  '重试': 'Retry',
  '知道了': 'Dismiss',
  '修改凭据': 'Update Credentials',
  '邮箱通道在线运行中，已准备好收发邮件。': 'Mailbox is online and ready to send and receive emails.',
  '连接启动失败，请检查 IMAP / SMTP 凭据与授权码后重试。': 'Connection failed. Check IMAP/SMTP credentials and app password, then retry.',
  '暂无邮箱': 'No Mailboxes',
  '从下方或预设添加': 'Add mailbox below',
  '待配置邮箱': 'Email unset',
  '启停邮箱 {0}': 'Toggle mailbox {0}',
  '运行态与连通探针': 'Runtime & Probe',
  '服务商预设与配置同步': 'Presets & Drift Sync',
  '尚未配置邮箱通道': 'No Email Account Configured',
  '添加一个 IMAP + SMTP 邮箱后即可在此查看运行态、运行 endpoint.test 探针并进入对话。':
    'Add an IMAP + SMTP mailbox to inspect runtime state, run endpoint.test probes, and open channel chat.',
  '运行探针': 'Test Probe',
  '探针检测通过': 'Probe Passed',
  '探针检测异常': 'Probe Failed',
  '阶段': 'Phase',
  'TLS 与 SNI': 'TLS & SNI',
  'IMAP 轮询策略': 'IMAP Polling Policy',
  '配置漂移与文档入口': 'Config Drift & Documentation',
  '在此同步持久化目录与 zhin.config.yml 的差异，或查阅 Email 适配器详细部署文档。':
    'Reconcile snapshot state with zhin.config.yml or inspect the Email adapter documentation.',
  '当前运行时目录与配置文件保持一致。': 'Runtime directory and config file are in sync.',
  '检测到运行时与配置文件存在 {0} 项差异，可执行导入或写回操作。':
    'Detected {0} divergence entries between runtime snapshot and config file.',
  '从配置导入': 'Import Config',
  '从配置导入完成': 'Imported configured mailboxes',
  '查看适配器文档': 'Adapter Docs',

  '常见邮箱服务商快捷预设与授权码指引': 'Provider Presets & App Password Guide',
  '选择邮箱服务商即可查看对应 SMTP/IMAP 参数与授权码开启步骤，支持一键带入创建表单':
    'Inspect verified SMTP/IMAP host/port settings and authorization code steps, or pre-fill a new account with one click',
  '使用此预设添加邮箱': 'Use Preset to Add Account',
  '应用预设填充主机与端口': 'Apply Provider Preset',
  '自定义 / 保持当前': 'Custom',
  '授权码与安全认证提示': 'Authorization Code & Security Hint',
  'SMTP 发信配置': 'SMTP Outbound',
  'IMAP 收信配置': 'IMAP Inbound',
  '端口与协议': 'Port & Security',
  '已配置邮箱': 'Configured Mailboxes',
  '在线邮箱': 'Online Mailboxes',
  '启用附件下载': 'Attachments Enabled',
  'SMTP 发信': 'SMTP Outbound',
  'IMAP 收信': 'IMAP Inbound',
  '命令前缀': 'Command Prefix',
  '协议日志级别': 'Protocol Log Level',
  '附件下载': 'Attachments',
  '链路状态': 'Transport',
  '继承全局默认': 'Global default',
  '无前缀（空）': 'No prefix',
  '已配置（已遮蔽）': 'Masked',
  '已开启': 'Enabled',
  '已关闭': 'Disabled',
  '在线': 'Online',
  '连接中': 'Connecting',
  '重连中': 'Reconnecting',
  '自动重试中': 'Retrying',
  '启动失败': 'Failed',
  '已停用': 'Stopped',
  '等待连接': 'Pending',
  '进入通道': 'Open Channel',
  '测试连接': 'Test Connection',
  '编辑配置': 'Edit Config',
  '删除': 'Delete',
  '停止账号': 'Stop Account',
  '启动账号': 'Start Account',
  '新增邮箱账号': 'Add Email Account',
  '编辑邮箱账号': 'Edit Email Account',
  '一键应用常见邮箱服务商参数，并配置 SMTP 发信、IMAP 收信与协议日志级别':
    'Apply a provider preset or configure custom SMTP/IMAP servers, attachment handling, and protocol logs',
  '账号 ID': 'Account ID',
  '一键预设快捷填充': 'Quick Provider Preset',
  '点击预设自动填充 SMTP / IMAP 主机、端口与 TLS 选项；若已配置自定义 TLS SNI 主机名也会提示':
    'Click a preset to fill SMTP/IMAP host, port, and TLS options automatically',
  '使用与 SMTP 相同的账号与授权码同步到 IMAP':
    'Sync SMTP email address & password to IMAP fields',
  '高级轮询、附件与 TLS 主机名设置': 'Advanced Polling, Attachments & TLS SNI Settings',
  '保存更改': 'Save Changes',
  '确认替换并保存': 'Confirm Replace',
  '保存并启动': 'Save & Start',
  '创建账号': 'Create Account',
  '取消': 'Cancel',
  '账号 ID 不能为空': 'Account ID is required',
  'SMTP 主机与发件邮箱账号不能为空': 'SMTP host and sender email address are required',
  'IMAP 主机与收件邮箱账号不能为空': 'IMAP host and receiver email address are required',
  'SMTP 端口与 IMAP 端口必须是 1-65535 之间的整数':
    'SMTP and IMAP ports must be integers between 1 and 65535',
  'SMTP 授权码 / 密码不能为空': 'SMTP password / app password is required',
  'IMAP 授权码 / 密码不能为空': 'IMAP password / app password is required',
  'TLS SNI 主机名不能包含空格或 URL 协议字符':
    'TLS serverName must be a bare hostname without spaces or URL scheme characters',
  '已配置的 TLS SNI 主机名不可直接置空；如需移除请通过编辑身份重新创建账号':
    'Configured TLS serverName cannot be cleared in-place via update; modify an identity field to replace if removal is needed',
  '轮询间隔、重连间隔与附件大小上限必须为正整数':
    'Check interval, reconnect interval, and max attachment size must be positive integers',
  '检测到修改了身份字段（账号 ID / SMTP 主机或账号 / IMAP 主机或账号）：保存将执行「替换账号」，请填写完整的 SMTP 与 IMAP 授权码':
    'Identity field changed (ID, SMTP host/user, or IMAP host/user): saving will replace the account. Enter both SMTP and IMAP passwords.',
  '留空保留原授权码；如使用环境变量请填 ${ENV_VAR}':
    'Leave blank to keep existing password; supports ${ENV_VAR} references',
  '可选：配置命令前缀（如 /、!），留空继承全局默认；编辑时清空可设为无前缀':
    'Optional command prefix (e.g. / or !). Leave blank when creating to inherit defaults; clear in edit to disable prefix.',
  '保存后立即启动邮件收发': 'Start IMAP/SMTP account immediately after saving',
  '确认删除账号': 'Delete Email Account',
  '确定删除邮箱账号「{0}」？运行时会停止 IMAP 轮询并从配置清单移除。':
    'Remove Email account "{0}"? Running IMAP polling will be stopped.',
  '确认迁移旧配置账号': 'Confirm Legacy Config Migration',
  '首次在 Console 写操作需要把 zhin.config.yml 中的历史账号迁移到持久化账号目录；原身份与会话历史会保留。':
    'First runtime write migrates YAML-defined accounts into the persistent directory while preserving identities and history.',
  '确认迁移并继续': 'Confirm Migration',
  '关闭': 'Close',
  '写回配置文件': 'Write back to config',
  '写回成功': 'Written back to config',
  '首次使用请确认迁移 YAML 账号清单': 'Confirm migration of YAML accounts before editing',
  '确认迁移': 'Migrate Accounts',
  '发现运行时账号与 zhin.config.yml 不一致，可按需导入或写回':
    'Runtime accounts differ from zhin.config.yml',
  '正在加载 Email 工作台…': 'Loading Email workbench…',
  '操作失败，请重试': 'Operation failed, please try again',
  '权限不足或仅只读查看：无法修改账号配置':
    'Read-only view: account mutations require write permission or persistent runtime store',
  '关闭 (off，默认)': 'Off (off, default)',
  '错误 (error)': 'Error (error)',
  '警告 (warn)': 'Warn (warn)',
  '信息 (info)': 'Info (info)',
  '调试 (debug)': 'Debug (debug)',
});

export interface EmailAccountView {
  readonly id: string;
  readonly instanceId?: string;
  readonly canonicalId?: string;
  readonly desiredEnabled: boolean;
  readonly configuredValues: Readonly<Record<string, string>>;
  readonly preset?: EmailProviderPreset;
  readonly smtpHost: string;
  readonly smtpPort: string;
  readonly smtpSecure: boolean;
  readonly smtpUser: string;
  readonly smtpServerName: string;
  readonly imapHost: string;
  readonly imapPort: string;
  readonly imapTls: boolean;
  readonly imapUser: string;
  readonly imapServerName: string;
  readonly imapMailbox: string;
  readonly imapCheckInterval: string;
  readonly imapReconnectInterval: string;
  readonly imapMarkSeen: boolean;
  readonly attachmentsEnabled: boolean;
  readonly attachmentsDownloadPath: string;
  readonly attachmentsMaxFileSize: string;
  readonly logLevel: EmailSdkLogLevel;
  readonly commandPrefix?: string;
  readonly smtpPassDisplay?: string;
  readonly imapPassDisplay?: string;
  readonly running: boolean;
  readonly online: boolean;
  readonly phase: ConsoleEndpointPhase;
  readonly transportState?: string;
  readonly transportLabel?: string;
  readonly lastErrorMessage?: string;
}

export interface EmailDriftInfo {
  readonly hasDrift: boolean;
  readonly entries: readonly { readonly id: string; readonly state: string }[];
}

export type EmailDriftKind = 'config_only' | 'snapshot_only' | 'changed';

export interface EmailDriftEntry {
  readonly id: string;
  readonly kind: EmailDriftKind;
  readonly instanceId?: string;
  readonly desiredEnabled?: boolean;
  readonly origin?: string;
  readonly fields: readonly string[];
}

export interface EmailDriftReport {
  readonly authority: 'config' | 'snapshot';
  readonly entries: readonly EmailDriftEntry[];
  readonly canImport: boolean;
  readonly canWriteback: boolean;
  readonly hasDivergence: boolean;
}

export interface EmailProbeFeedback {
  readonly accountId: string;
  readonly ok: boolean;
  readonly reachable: boolean;
  readonly connected: boolean;
  readonly latencyMs?: number;
  readonly phase?: string;
  readonly transportState?: string;
  readonly message: string;
  readonly testedAt: number;
}

export class MigrationDeferredError extends Error {
  constructor() {
    super('Migration confirmation required');
    this.name = 'MigrationDeferredError';
  }
}

type BaseRuntimeEndpoint = NonNullable<AdapterConsoleStatus['runtime']>['endpoints'][number];

export interface RuntimeEndpointMetadata extends BaseRuntimeEndpoint {
  readonly startAttempt?: number;
  readonly startPhase?: 'failed' | 'retrying';
  readonly nextRetryAt?: number;
  readonly startFailure?: Readonly<{ readonly code?: string; readonly message?: string; readonly at?: number }>;
}

export interface WorkbenchI18n {
  readonly locale: ConsoleLocale;
  readonly t: IntlTranslator;
}

const translatorFactory = createTranslator(buildKitLocaleCatalog(EMAIL_DICTIONARY));

export function createEmailTranslator(locale: ConsoleLocale): WorkbenchI18n {
  const t = translatorFactory(locale);
  return { locale: t.locale, t };
}

function nextRequestId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `${Date.now()}`;
}

async function sendConsoleRequest<T = unknown>(
  bodyPayload: Readonly<Record<string, unknown>>,
): Promise<T> {
  const authSnapshot = { apiBase: getApiBase(), token: getToken() };
  const res = await apiFetch('/api/console/request', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({
      requestId: nextRequestId(),
      ...bodyPayload,
    }),
  });

  const raw = await res.text();
  let parsed: Record<string, unknown> | undefined;
  if (raw) {
    try {
      const candidate = JSON.parse(raw) as unknown;
      if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
        parsed = candidate as Record<string, unknown>;
      }
    } catch {
      parsed = undefined;
    }
  }

  if (res.status === 401) {
    handleUnauthorized(authSnapshot);
    const errMsg = typeof parsed?.error === 'string' && parsed.error ? parsed.error : 'Unauthorized (401)';
    const code = typeof parsed?.code === 'string' ? parsed.code : 'unauthorized';
    throw new PluginRpcError(errMsg, code, 401);
  }

  if (!res.ok || parsed?.success === false) {
    const code = typeof parsed?.code === 'string' ? parsed.code : 'rpc_error';
    const message =
      (typeof parsed?.error === 'string' && parsed.error) ||
      (typeof parsed?.message === 'string' && parsed.message) ||
      raw.trim().slice(0, 200) ||
      `HTTP ${res.status}`;
    throw new PluginRpcError(message, code, res.status);
  }

  if (parsed && Object.hasOwn(parsed, 'data')) {
    return (parsed.data ?? {}) as T;
  }
  return (parsed ?? {}) as T;
}

export async function callConsoleRpc<T = unknown>(
  type: string,
  payload?: Readonly<Record<string, unknown>>,
): Promise<T> {
  return sendConsoleRequest<T>({
    type,
    ...(payload ?? {}),
  });
}

export async function callPluginRpc<T = unknown>(
  pluginId: string,
  method: string,
  data?: Readonly<Record<string, unknown>>,
): Promise<T> {
  return sendConsoleRequest<T>({
    type: `plugin.${pluginId}.${method}`,
    ...(data === undefined ? {} : { data }),
  });
}

export async function testEmailEndpointConnection(
  endpointKey: string,
): Promise<AdapterConsoleConnectionTest> {
  return callConsoleRpc<AdapterConsoleConnectionTest>('endpoint.test', {
    adapter: EMAIL_ADAPTER_KEY,
    endpointKey,
  });
}

export async function importEmailEndpoint(
  pluginId: string,
  input: {
    readonly id: string;
    readonly start?: boolean;
    readonly expectedGeneration?: number;
    readonly expectedRevision: number | null;
    readonly confirmMigration?: boolean;
  },
): Promise<{ readonly message?: string }> {
  return callPluginRpc<{ readonly message?: string }>(pluginId, 'endpoint-import', input);
}

export async function writebackEmailEndpoints(
  pluginId: string,
  input: {
    readonly ids: readonly string[];
    readonly expectedGeneration?: number;
  },
): Promise<{ readonly message?: string }> {
  return callPluginRpc<{ readonly message?: string }>(pluginId, 'endpoint-writeback', input);
}

export async function resolveEmailPluginId(explicitPluginId?: string): Promise<string> {
  const syncFallback = resolveSyncPluginId(explicitPluginId);
  const resolved = await resolvePluginId({
    ...(explicitPluginId ? { pluginId: explicitPluginId } : {}),
    adapter: EMAIL_ADAPTER_KEY,
    fallback: syncFallback || EMAIL_ADAPTER_KEY,
  });
  return resolved || syncFallback || EMAIL_ADAPTER_KEY;
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function asStringRecord(value: unknown): Record<string, string> {
  const src = asRecord(value);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(src)) {
    if (typeof v === 'string') out[k] = v;
    else if (typeof v === 'number' || typeof v === 'boolean') out[k] = String(v);
  }
  return out;
}

export function normalizeLogLevel(raw: unknown): EmailSdkLogLevel {
  if (typeof raw === 'string' && EMAIL_LOG_LEVEL_VALUES.includes(raw as EmailSdkLogLevel)) {
    return raw as EmailSdkLogLevel;
  }
  return 'off';
}

export function detectEmailPreset(smtpHost: string, imapHost: string): EmailProviderPreset | undefined {
  const s = smtpHost.trim().toLowerCase();
  const i = imapHost.trim().toLowerCase();
  return EMAIL_PROVIDER_PRESETS.find((preset) => preset.smtpHost === s && preset.imapHost === i)
    ?? EMAIL_PROVIDER_PRESETS.find((preset) => preset.smtpHost === s || preset.imapHost === i);
}

export function normalizeStatus(raw: unknown): AdapterConsoleStatus {
  const r = asRecord(raw);
  const fields = Array.isArray(r.fields) ? (r.fields as AdapterConsoleFieldView[]) : [];
  const running = Array.isArray(r.running) ? (r.running as Array<{ id: string; mode?: string }>) : [];
  const configuredRaw = Array.isArray(r.configured) ? r.configured : [];
  const configured: AdapterConsoleConfiguredEndpoint[] = configuredRaw
    .map((entry) => asRecord(entry))
    .filter((entry) => typeof entry.id === 'string' && entry.id.length > 0)
    .map((entry) => ({
      id: String(entry.id),
      ...(typeof entry.instanceId === 'string' ? { instanceId: entry.instanceId } : {}),
      values: asStringRecord(entry.values),
    }));

  const runtimeRaw = r.runtime ? asRecord(r.runtime) : undefined;
  const runtime = runtimeRaw
    ? {
        adapterId: String(runtimeRaw.adapterId ?? EMAIL_ADAPTER_KEY),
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
          : ['id', 'smtp.host', 'smtp.auth.user', 'imap.host', 'imap.user'],
        endpoints: Array.isArray(runtimeRaw.endpoints)
          ? (runtimeRaw.endpoints as RuntimeEndpointMetadata[])
          : [],
      }
    : undefined;

  return {
    adapterKey: typeof r.adapterKey === 'string' && r.adapterKey ? r.adapterKey : EMAIL_ADAPTER_KEY,
    displayName: typeof r.displayName === 'string' && r.displayName ? r.displayName : 'Email',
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
    ...(r.idHintI18n && typeof r.idHintI18n === 'object' ? { idHintI18n: asStringRecord(r.idHintI18n) } : {}),
  };
}

export function normalizeEndpointSummaries(raw: unknown): readonly ConsoleEndpointSummary[] {
  const r = asRecord(raw);
  if (!Array.isArray(r.endpoints)) return [];
  return (r.endpoints as ConsoleEndpointSummary[]).filter(
    (item) => item && typeof item === 'object' && item.adapter === EMAIL_ADAPTER_KEY,
  );
}

export function normalizeDrift(raw: unknown): EmailDriftInfo {
  const r = asRecord(raw);
  const rawEntries = Array.isArray(r.entries) ? r.entries : [];
  const entries = rawEntries
    .map((entry) => asRecord(entry))
    .map((entry) => {
      const id = typeof entry.id === 'string' ? entry.id : '';
      const state = typeof entry.kind === 'string'
        ? entry.kind
        : typeof entry.state === 'string'
          ? entry.state
          : '';
      return id && state ? { id, state } : null;
    })
    .filter((entry): entry is { readonly id: string; readonly state: string } => entry !== null);
  return {
    hasDrift: r.hasDrift === true || entries.length > 0,
    entries,
  };
}

const EMAIL_DRIFT_KINDS = new Set<EmailDriftKind>(['config_only', 'snapshot_only', 'changed']);

export function normalizeDriftReport(raw: unknown): EmailDriftReport {
  if (!raw || typeof raw !== 'object') {
    return {
      authority: 'config',
      entries: [],
      canImport: false,
      canWriteback: false,
      hasDivergence: false,
    };
  }
  const rec = asRecord(raw);
  const authority = rec.authority === 'snapshot' ? 'snapshot' : 'config';
  const rawEntries = Array.isArray(rec.entries) ? rec.entries : [];
  const entries: EmailDriftEntry[] = [];
  for (const item of rawEntries) {
    if (!item || typeof item !== 'object') continue;
    const entry = asRecord(item);
    const id = typeof entry.id === 'string' ? entry.id : '';
    const kindCandidate = typeof entry.kind === 'string' ? entry.kind : entry.state;
    if (!id || typeof kindCandidate !== 'string' || !EMAIL_DRIFT_KINDS.has(kindCandidate as EmailDriftKind)) {
      continue;
    }
    const fields = Array.isArray(entry.fields)
      ? entry.fields
          .map((field) => (field && typeof field === 'object' ? (field as { path?: unknown }).path : undefined))
          .filter((path): path is string => typeof path === 'string' && path.length > 0)
      : [];
    entries.push({
      id,
      kind: kindCandidate as EmailDriftKind,
      ...(typeof entry.instanceId === 'string' ? { instanceId: entry.instanceId } : {}),
      ...(typeof entry.desiredEnabled === 'boolean' ? { desiredEnabled: entry.desiredEnabled } : {}),
      ...(typeof entry.origin === 'string' ? { origin: entry.origin } : {}),
      fields,
    });
  }
  const hasDivergence = entries.some(
    (entry) => !(entry.kind === 'snapshot_only' && entry.origin === 'console'),
  );
  return {
    authority,
    entries,
    canImport: rec.canImport === true,
    canWriteback: rec.canWriteback === true,
    hasDivergence,
  };
}

export function fieldText(
  field: AdapterConsoleFieldView | undefined,
  locale: ConsoleLocale,
  prop: 'label' | 'description' | 'placeholder' | 'group',
): string {
  if (!field) return '';
  if (prop === 'label') {
    return (locale === 'en' ? field.labelI18n?.en : undefined) || field.label || field.key;
  }
  if (prop === 'description') {
    return (locale === 'en' ? field.descriptionI18n?.en : undefined) || field.description || '';
  }
  if (prop === 'placeholder') {
    return (locale === 'en' ? field.placeholderI18n?.en : undefined) || field.placeholder || '';
  }
  return (locale === 'en' ? field.groupI18n?.en : undefined) || field.group || '';
}

export function logLevelLabel(level: EmailSdkLogLevel, i18n: WorkbenchI18n): string {
  const { t } = i18n;
  if (level === 'error') return t('错误 (error)');
  if (level === 'warn') return t('警告 (warn)');
  if (level === 'info') return t('信息 (info)');
  if (level === 'debug') return t('调试 (debug)');
  return t('关闭 (off，默认)');
}

export function buildAccountViews(
  status: AdapterConsoleStatus,
  summaries: readonly ConsoleEndpointSummary[],
): readonly EmailAccountView[] {
  const configuredMap = new Map<string, AdapterConsoleConfiguredEndpoint>();
  for (const cfg of status.configured ?? []) {
    configuredMap.set(cfg.id, cfg);
  }
  const runtimeMap = new Map<string, RuntimeEndpointMetadata>();
  for (const rt of (status.runtime?.endpoints ?? []) as readonly RuntimeEndpointMetadata[]) {
    if (!rt.removed) {
      runtimeMap.set(rt.endpointId, rt);
    }
  }
  const runningMap = new Map<string, { id: string; mode?: string }>();
  for (const r of status.running ?? []) {
    runningMap.set(r.id, r);
  }
  const summaryMap = new Map<string, ConsoleEndpointSummary>();
  for (const ep of summaries) {
    const key = ep.endpoint?.id || ep.name;
    if (key) summaryMap.set(key, ep);
  }

  const allIds = new Set<string>([
    ...configuredMap.keys(),
    ...runtimeMap.keys(),
    ...runningMap.keys(),
    ...summaryMap.keys(),
  ]);

  const list: EmailAccountView[] = [];
  for (const id of allIds) {
    const cfg = configuredMap.get(id);
    const rt = runtimeMap.get(id);
    const summary = summaryMap.get(id) ?? (rt?.canonicalId ? summaryMap.get(rt.canonicalId) : undefined);
    const configuredValues = cfg?.values ?? {};

    const smtpHost = configuredValues['smtp.host'] ?? '';
    const imapHost = configuredValues['imap.host'] ?? '';
    const running = rt?.started ?? summary?.connected ?? runningMap.has(id);
    const desiredEnabled = rt?.desiredEnabled ?? running;
    const online = summary?.status === 'online' || rt?.admitted === true;
    const phase: ConsoleEndpointPhase =
      summary?.phase ??
      (online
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
      desiredEnabled,
      configuredValues,
      preset: detectEmailPreset(smtpHost, imapHost),
      smtpHost,
      smtpPort: configuredValues['smtp.port'] || '465',
      smtpSecure: configuredValues['smtp.secure'] !== 'false',
      smtpUser: configuredValues['smtp.auth.user'] ?? '',
      smtpServerName: configuredValues['smtp.serverName'] ?? '',
      imapHost,
      imapPort: configuredValues['imap.port'] || '993',
      imapTls: configuredValues['imap.tls'] !== 'false',
      imapUser: configuredValues['imap.user'] ?? '',
      imapServerName: configuredValues['imap.serverName'] ?? '',
      imapMailbox: configuredValues['imap.mailbox'] || DEFAULT_MAILBOX,
      imapCheckInterval: configuredValues['imap.checkInterval'] || String(DEFAULT_CHECK_INTERVAL_MS),
      imapReconnectInterval:
        configuredValues['imap.reconnectInterval'] || String(DEFAULT_RECONNECT_INTERVAL_MS),
      imapMarkSeen: configuredValues['imap.markSeen'] !== 'false',
      attachmentsEnabled: configuredValues['attachments.enabled'] === 'true',
      attachmentsDownloadPath: configuredValues['attachments.downloadPath'] || DEFAULT_DOWNLOAD_PATH,
      attachmentsMaxFileSize:
        configuredValues['attachments.maxFileSize'] || String(DEFAULT_MAX_FILE_SIZE_BYTES),
      logLevel: normalizeLogLevel(configuredValues.logLevel),
      ...(Object.hasOwn(configuredValues, 'commandPrefix')
        ? { commandPrefix: configuredValues.commandPrefix }
        : {}),
      ...(configuredValues['smtp.auth.pass'] ? { smtpPassDisplay: configuredValues['smtp.auth.pass'] } : {}),
      ...(configuredValues['imap.password'] ? { imapPassDisplay: configuredValues['imap.password'] } : {}),
      running,
      online,
      phase,
      ...(summary?.transportState ? { transportState: summary.transportState } : {}),
      ...(summary?.transportLabel ? { transportLabel: summary.transportLabel } : {}),
      ...(summary?.lastError?.message || rt?.startFailure?.message
        ? { lastErrorMessage: summary?.lastError?.message || rt?.startFailure?.message }
        : {}),
    });
  }
  return list;
}

export function accountChatHref(endpointId: string): string {
  return `/scope/${EMAIL_ADAPTER_KEY}/${encodeURIComponent(endpointId)}`;
}

export function navigateTo(href: string): void {
  if (typeof window === 'undefined') return;
  window.history.pushState(null, '', href);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function errorText(error: unknown, i18n: WorkbenchI18n): string {
  if (error instanceof PluginRpcError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return i18n.t('操作失败，请重试');
}

export type ConnectionTestResult = AdapterConsoleConnectionTest;
