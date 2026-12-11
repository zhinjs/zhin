import { apiFetch, PluginRpcError } from '@zhin.js/client';
import type {
  AdapterConsoleActionView,
  AdapterConsoleConfiguredEndpoint,
  AdapterConsoleConnectionTest,
  AdapterConsoleFieldView,
  AdapterConsoleRuntimeEndpoint,
  AdapterConsoleStatus,
  ConsoleEndpointSummary,
  QqBindState,
  QqBindStatus,
  QqBotKind,
  QqCommandPrefixMode,
  QqConnectionMode,
  QqEndpointFormValues,
  QqEndpointProfile,
  QqIntent,
  QqMergedAccount,
  QqNormalizedStatus,
  QqSdkLogLevel,
} from './types.js';

const QQ_BIND_STATES: ReadonlySet<QqBindState> = new Set([
  'idle',
  'binding',
  'waiting',
  'scanned',
  'saved',
  'cancelled',
  'expired',
  'failed',
]);

const QQ_MODES: ReadonlySet<QqConnectionMode> = new Set(['websocket', 'webhook', 'middleware']);

const QQ_LOG_LEVELS: ReadonlySet<QqSdkLogLevel> = new Set([
  'trace',
  'debug',
  'info',
  'warn',
  'error',
  'fatal',
  'mark',
  'off',
]);

export const ALL_QQ_INTENTS: readonly {
  readonly id: QqIntent;
  readonly labelZh: string;
  readonly labelEn: string;
}[] = [
  { id: 'GROUP_AND_C2C_EVENT', labelZh: '群聊与私聊消息 (GROUP_AND_C2C_EVENT)', labelEn: 'Group & C2C Messages' },
  { id: 'PUBLIC_GUILD_MESSAGES', labelZh: '公域频道 @ 消息 (PUBLIC_GUILD_MESSAGES)', labelEn: 'Public Guild Mentions' },
  { id: 'GUILD_MESSAGES', labelZh: '私域频道全量消息 (GUILD_MESSAGES)', labelEn: 'Private Guild All Messages' },
  { id: 'INTERACTION', labelZh: '互动按钮与斜杠事件 (INTERACTION)', labelEn: 'Interaction & Buttons' },
  { id: 'DIRECT_MESSAGE', labelZh: '频道私信 (DIRECT_MESSAGE)', labelEn: 'Guild Direct Message' },
  { id: 'GUILDS', labelZh: '频道基础事件 (GUILDS)', labelEn: 'Guild Lifecycle' },
  { id: 'GUILD_MEMBERS', labelZh: '频道成员变动 (GUILD_MEMBERS)', labelEn: 'Guild Members' },
  { id: 'GUILD_MESSAGE_REACTIONS', labelZh: '频道消息表态 (GUILD_MESSAGE_REACTIONS)', labelEn: 'Message Reactions' },
  { id: 'GROUP_MEMBER', labelZh: '群成员增减 (GROUP_MEMBER)', labelEn: 'Group Members' },
  { id: 'MESSAGE_AUDIT', labelZh: '消息审核事件 (MESSAGE_AUDIT)', labelEn: 'Message Audit' },
  { id: 'FORUMS_EVENT', labelZh: '频道论坛事件 (FORUMS_EVENT)', labelEn: 'Guild Forum Events' },
  { id: 'AUDIO_ACTION', labelZh: '语音音频事件 (AUDIO_ACTION)', labelEn: 'Audio Action Events' },
];

export const QQ_PUBLIC_PRESET_INTENTS: readonly QqIntent[] = [
  'GROUP_AND_C2C_EVENT',
  'INTERACTION',
  'GROUP_MEMBER',
  'GUILDS',
  'GUILD_MEMBERS',
  'DIRECT_MESSAGE',
  'PUBLIC_GUILD_MESSAGES',
];

export const QQ_PRIVATE_PRESET_INTENTS: readonly QqIntent[] = [
  'GROUP_AND_C2C_EVENT',
  'INTERACTION',
  'GROUP_MEMBER',
  'GUILDS',
  'GUILD_MEMBERS',
  'DIRECT_MESSAGE',
  'GUILD_MESSAGES',
];

interface ConsoleEnvelope {
  readonly success?: boolean;
  readonly error?: unknown;
  readonly code?: unknown;
  readonly data?: unknown;
}

function nextRequestId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return String(Date.now());
}

async function sendConsoleRequest<T>(payload: Readonly<Record<string, unknown>>): Promise<T> {
  const res = await apiFetch('/api/console/request', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  let parsed: ConsoleEnvelope | null = null;
  if (text.trim()) {
    try {
      parsed = JSON.parse(text) as ConsoleEnvelope;
    } catch {
      throw new PluginRpcError(
        res.ok ? '服务端返回了非 JSON 响应' : `HTTP ${res.status}`,
        'invalid_response',
        res.status,
      );
    }
  }
  if (!res.ok || !parsed?.success) {
    const message = typeof parsed?.error === 'string' && parsed.error.trim()
      ? parsed.error
      : `HTTP ${res.status}`;
    const code = typeof parsed?.code === 'string' && parsed.code.trim()
      ? parsed.code
      : 'failed';
    throw new PluginRpcError(message, code, res.status);
  }
  return parsed.data as T;
}

export async function callConsoleRpc<T>(
  type: string,
  data?: Readonly<Record<string, unknown>>,
): Promise<T> {
  return sendConsoleRequest<T>({
    type,
    requestId: nextRequestId(),
    ...(data ?? {}),
  });
}

export async function callPluginRpc<T>(
  pluginId: string,
  method: string,
  data?: Readonly<Record<string, unknown>>,
): Promise<T> {
  return sendConsoleRequest<T>({
    type: `plugin.${pluginId}.${method}`,
    requestId: nextRequestId(),
    ...(data === undefined ? {} : { data }),
  });
}

export function normalizeQqStatus(rawInput: unknown): QqNormalizedStatus {
  const raw = rawInput && typeof rawInput === 'object' ? (rawInput as AdapterConsoleStatus) : ({} as AdapterConsoleStatus);
  const runtime = raw.runtime && typeof raw.runtime === 'object' ? raw.runtime : undefined;
  const extra = raw.extra && typeof raw.extra === 'object' ? (raw.extra as Record<string, unknown>) : {};
  const runtimeEndpoints: readonly AdapterConsoleRuntimeEndpoint[] = Array.isArray(runtime?.endpoints)
    ? runtime.endpoints
    : [];
  const configured: readonly AdapterConsoleConfiguredEndpoint[] = Array.isArray(raw.configured)
    ? raw.configured
    : [];
  const fields: readonly AdapterConsoleFieldView[] = Array.isArray(raw.fields) ? raw.fields : [];
  const actions: readonly AdapterConsoleActionView[] = Array.isArray(raw.actions) ? raw.actions : [];

  const rawBindState = typeof extra.bindState === 'string' && QQ_BIND_STATES.has(extra.bindState as QqBindState)
    ? (extra.bindState as QqBindState)
    : 'idle';
  const bind: QqBindStatus = {
    state: rawBindState,
    ...(typeof extra.scanUrl === 'string' && extra.scanUrl ? { scanUrl: extra.scanUrl } : {}),
    ...(typeof extra.bindMessage === 'string' && extra.bindMessage ? { message: extra.bindMessage } : {}),
    ...(typeof extra.bindEndpoint === 'string' && extra.bindEndpoint ? { endpointId: extra.bindEndpoint } : {}),
    ...(typeof extra.bindError === 'string' && extra.bindError ? { error: extra.bindError } : {}),
    ...(typeof extra.bindStartedAt === 'number' && Number.isFinite(extra.bindStartedAt)
      ? { startedAt: extra.bindStartedAt }
      : {}),
  };

  return {
    adapterKey: typeof raw.adapterKey === 'string' && raw.adapterKey ? raw.adapterKey : 'qq',
    displayName: typeof raw.displayName === 'string' && raw.displayName ? raw.displayName : 'QQ',
    ...(typeof raw.docsUrl === 'string' ? { docsUrl: raw.docsUrl } : {}),
    fields,
    actions,
    canAdd: raw.canAdd === true,
    canRemove: raw.canRemove === true,
    configured,
    needsMigration: runtime?.needsMigration === true,
    canManage: runtime?.canManage === true,
    canUpdate: runtime?.canUpdate === true,
    canReplace: runtime?.canReplace === true,
    ...(typeof runtime?.generation === 'number' ? { generation: runtime.generation } : {}),
    revision: typeof runtime?.revision === 'number' ? runtime.revision : null,
    runtimeEndpoints,
    bind,
    raw,
  };
}

export function normalizeQqProfiles(rawInput: unknown): Readonly<Record<string, QqEndpointProfile>> {
  if (!rawInput || typeof rawInput !== 'object') return {};
  const mapObj = (rawInput as { endpoints?: unknown }).endpoints;
  if (!mapObj || typeof mapObj !== 'object' || Array.isArray(mapObj)) return {};
  const out: Record<string, QqEndpointProfile> = {};
  for (const [instanceId, item] of Object.entries(mapObj as Record<string, unknown>)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const botKind: QqBotKind = rec.botKind === 'private' ? 'private' : 'public';
    const mode: QqConnectionMode = QQ_MODES.has(rec.mode as QqConnectionMode)
      ? (rec.mode as QqConnectionMode)
      : 'websocket';
    const logLevel: QqSdkLogLevel = QQ_LOG_LEVELS.has(rec.logLevel as QqSdkLogLevel)
      ? (rec.logLevel as QqSdkLogLevel)
      : 'off';
    const intents = Array.isArray(rec.intents)
      ? rec.intents.filter((x): x is QqIntent => typeof x === 'string' && x.length > 0)
      : undefined;
    const proxyObj = rec.streamProxy && typeof rec.streamProxy === 'object'
      ? (rec.streamProxy as Record<string, unknown>)
      : undefined;
    const streamProxy = proxyObj && typeof proxyObj.port === 'number' && typeof proxyObj.serverName === 'string'
      ? { port: proxyObj.port, serverName: proxyObj.serverName }
      : undefined;
    out[instanceId] = {
      id: typeof rec.id === 'string' ? rec.id : instanceId,
      instanceId,
      ...(typeof rec.appid === 'string' ? { appid: rec.appid } : {}),
      botKind,
      ...(intents ? { intents } : {}),
      mode,
      sandbox: rec.sandbox === true,
      streaming: rec.streaming !== false,
      ...(typeof rec.streamingIntervalMs === 'number' ? { streamingIntervalMs: rec.streamingIntervalMs } : {}),
      ...(typeof rec.webhookPath === 'string' ? { webhookPath: rec.webhookPath } : {}),
      ...(typeof rec.accessTokenUrl === 'string' ? { accessTokenUrl: rec.accessTokenUrl } : {}),
      ...(typeof rec.gatewayUrl === 'string' ? { gatewayUrl: rec.gatewayUrl } : {}),
      ...(streamProxy ? { streamProxy } : {}),
      logLevel,
      ...(typeof rec.commandPrefix === 'string' ? { commandPrefix: rec.commandPrefix } : {}),
    };
  }
  return out;
}

export function normalizeEndpointSummaries(rawInput: unknown): readonly ConsoleEndpointSummary[] {
  if (!rawInput || typeof rawInput !== 'object') return [];
  const list = (rawInput as { endpoints?: unknown }).endpoints;
  if (!Array.isArray(list)) return [];
  return list.filter((item): item is ConsoleEndpointSummary => Boolean(item && typeof item === 'object'));
}

export function mergeQqAccounts(
  status: QqNormalizedStatus,
  profiles: Readonly<Record<string, QqEndpointProfile>>,
  summaries: readonly ConsoleEndpointSummary[],
): readonly QqMergedAccount[] {
  const configuredByInstance = new Map<string, AdapterConsoleConfiguredEndpoint>();
  const configuredById = new Map<string, AdapterConsoleConfiguredEndpoint>();
  for (const cfg of status.configured) {
    if (cfg.instanceId) configuredByInstance.set(cfg.instanceId, cfg);
    configuredById.set(cfg.id, cfg);
  }

  const qqSummaries = summaries.filter((item) => {
    const adapter = item.endpoint?.adapter ?? item.adapter;
    return adapter === 'qq' || adapter.startsWith('qq~') || adapter.startsWith('qq\0');
  });
  const summaryById = new Map<string, ConsoleEndpointSummary>();
  for (const item of qqSummaries) {
    const id = item.endpoint?.id ?? item.name;
    if (id) summaryById.set(id, item);
  }

  if (status.runtimeEndpoints.length > 0) {
    return status.runtimeEndpoints
      .filter(ep => !ep.removed)
      .map((ep) => {
        const cfg = configuredByInstance.get(ep.instanceId) ?? configuredById.get(ep.endpointId);
        return {
          id: ep.endpointId,
          instanceId: ep.instanceId,
          canonicalId: ep.canonicalId,
          desiredEnabled: ep.desiredEnabled,
          started: ep.started,
          admitted: ep.admitted,
          retiring: ep.retiring === true,
          removed: ep.removed === true,
          values: cfg?.values ?? {},
          profile: profiles[ep.instanceId],
          summary: summaryById.get(ep.endpointId) ?? summaryById.get(ep.canonicalId),
        };
      });
  }

  return status.configured.map(cfg => ({
    id: cfg.id,
    ...(cfg.instanceId ? { instanceId: cfg.instanceId } : {}),
    desiredEnabled: Boolean(summaryById.get(cfg.id)?.connected),
    started: Boolean(summaryById.get(cfg.id)?.connected),
    admitted: true,
    retiring: false,
    removed: false,
    values: cfg.values ?? {},
    ...(cfg.instanceId ? { profile: profiles[cfg.instanceId] } : {}),
    summary: summaryById.get(cfg.id),
  }));
}

export function buildWebhookPreviewUrl(origin: string, webhookPath: string): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const trimmedPath = webhookPath.trim() || '/qq/webhook';
  const normalizedPath = trimmedPath.startsWith('/') ? trimmedPath : `/${trimmedPath}`;
  return cleanOrigin ? `${cleanOrigin}${normalizedPath}` : normalizedPath;
}

export function presetsForQqKind(kind: QqBotKind): readonly QqIntent[] {
  return kind === 'private' ? QQ_PRIVATE_PRESET_INTENTS : QQ_PUBLIC_PRESET_INTENTS;
}

export function emptyQqFormValues(): QqEndpointFormValues {
  return {
    id: '',
    appid: '',
    secret: '',
    botKind: 'public',
    intents: [...QQ_PUBLIC_PRESET_INTENTS],
    mode: 'websocket',
    sandbox: false,
    streaming: true,
    streamingIntervalMs: '500',
    webhookPath: '/qq/webhook',
    accessTokenUrl: '',
    gatewayUrl: '',
    streamProxyPort: '',
    streamProxyServerName: '',
    logLevel: 'off',
    prefixMode: 'inherit',
    commandPrefix: '',
  };
}

export function formValuesFromAccount(account: QqMergedAccount): QqEndpointFormValues {
  const values = account.values ?? {};
  const profile = account.profile;
  const botKind: QqBotKind = profile?.botKind ?? (values.botKind === 'private' ? 'private' : 'public');
  const rawMode = profile?.mode ?? values.mode;
  const mode: QqConnectionMode = QQ_MODES.has(rawMode as QqConnectionMode)
    ? (rawMode as QqConnectionMode)
    : 'websocket';
  const rawLogLevel = profile?.logLevel ?? values.logLevel;
  const logLevel: QqSdkLogLevel = QQ_LOG_LEVELS.has(rawLogLevel as QqSdkLogLevel)
    ? (rawLogLevel as QqSdkLogLevel)
    : 'off';

  const effectivePrefix = profile?.commandPrefix !== undefined
    ? profile.commandPrefix
    : typeof values.commandPrefix === 'string'
      ? values.commandPrefix
      : undefined;
  let prefixMode: QqCommandPrefixMode = 'inherit';
  let commandPrefix = '';
  if (effectivePrefix === '') {
    prefixMode = 'none';
  } else if (typeof effectivePrefix === 'string' && effectivePrefix.length > 0) {
    prefixMode = 'custom';
    commandPrefix = effectivePrefix;
  }

  return {
    id: account.id,
    appid: profile?.appid ?? (typeof values.appid === 'string' ? values.appid : ''),
    secret: '',
    botKind,
    intents: profile?.intents && profile.intents.length > 0 ? [...profile.intents] : [...presetsForQqKind(botKind)],
    mode,
    sandbox: profile?.sandbox ?? (values.sandbox === 'true'),
    streaming: profile?.streaming ?? (values.streaming !== 'false'),
    streamingIntervalMs: profile?.streamingIntervalMs !== undefined
      ? String(profile.streamingIntervalMs)
      : (typeof values.streamingIntervalMs === 'string' && values.streamingIntervalMs ? values.streamingIntervalMs : '500'),
    webhookPath: profile?.webhookPath ?? (typeof values.webhookPath === 'string' && values.webhookPath ? values.webhookPath : '/qq/webhook'),
    accessTokenUrl: profile?.accessTokenUrl ?? (typeof values.accessTokenUrl === 'string' ? values.accessTokenUrl : ''),
    gatewayUrl: profile?.gatewayUrl ?? (typeof values.gatewayUrl === 'string' ? values.gatewayUrl : ''),
    streamProxyPort: profile?.streamProxy?.port !== undefined
      ? String(profile.streamProxy.port)
      : (typeof values['streamProxy.port'] === 'string' ? values['streamProxy.port'] : ''),
    streamProxyServerName: profile?.streamProxy?.serverName
      ?? (typeof values['streamProxy.serverName'] === 'string' ? values['streamProxy.serverName'] : ''),
    logLevel,
    prefixMode,
    commandPrefix,
  };
}

export async function testQqEndpoint(
  pluginId: string,
  instanceId: string,
): Promise<AdapterConsoleConnectionTest> {
  return callPluginRpc<AdapterConsoleConnectionTest>(pluginId, 'endpoint-test', { instanceId });
}

export function buildSavePayload(
  operation: 'add' | 'update' | 'replace',
  form: QqEndpointFormValues,
  cas: { readonly generation: number; readonly revision: number | null },
  instanceId?: string,
): Record<string, unknown> {
  const commandPrefixValue = form.prefixMode === 'inherit'
    ? null
    : form.prefixMode === 'none'
      ? ''
      : form.commandPrefix.trim();

  const values: Record<string, unknown> = {
    appid: form.appid.trim(),
    ...(form.secret.trim() ? { secret: form.secret.trim() } : {}),
    botKind: form.botKind,
    mode: form.mode,
    sandbox: form.sandbox,
    streaming: form.streaming,
    ...(form.streamingIntervalMs.trim() ? { streamingIntervalMs: Number(form.streamingIntervalMs.trim()) } : {}),
    webhookPath: form.webhookPath.trim() || '/qq/webhook',
    accessTokenUrl: form.accessTokenUrl.trim(),
    gatewayUrl: form.gatewayUrl.trim(),
    'streamProxy.port': form.streamProxyPort.trim(),
    'streamProxy.serverName': form.streamProxyServerName.trim(),
    logLevel: form.logLevel,
    ...(operation === 'update'
      ? { commandPrefix: commandPrefixValue }
      : commandPrefixValue !== null
        ? { commandPrefix: commandPrefixValue }
        : {}),
  };

  return {
    operation,
    id: form.id.trim(),
    ...(instanceId ? { instanceId } : {}),
    expectedGeneration: cas.generation,
    expectedRevision: cas.revision,
    intents: [...form.intents],
    values,
  };
}
