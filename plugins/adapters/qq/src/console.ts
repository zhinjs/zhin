/**
 * QQ Console RPC：除通用 endpoint 管理外，把 `qq endpoint add` 的扫码绑定
 * （以及公域 / 私域选择、取消）搬到 Console 页面。
 */
import {
  AdapterManagementError,
  prepareConsoleAdapterMutation,
  ownedConsoleAdapter,
  createAdapterConsoleRpc,
  SELF_PROFILE_FIELDS,
  type AdapterConsoleSpec,
} from 'zhin.js/adapter';
import { PluginConsoleRpcError, type PluginConsoleRpc } from 'zhin.js';
import { qqConsoleSpec } from './qq-console-spec.js';
import {
  cancelQqConsoleBind,
  completeQqConsoleBind,
  startQqConsoleBind,
} from './qq-console.js';
import { parseQqBotKind, QQ_INTENTS_BY_KIND, type QqIntent } from './qq-intents.js';
import type { QqRuntimeState } from './qq-runtime-state.js';
import { isQqSdkLogLevel } from './sdk-logger.js';

const QQ_INTENT_SET: ReadonlySet<string> = new Set<QqIntent>([
  'GUILDS',
  'GUILD_MEMBERS',
  'GUILD_MESSAGES',
  'GUILD_MESSAGE_REACTIONS',
  'DIRECT_MESSAGE',
  'GROUP_AND_C2C_EVENT',
  'INTERACTION',
  'MESSAGE_AUDIT',
  'FORUMS_EVENT',
  'AUDIO_ACTION',
  'PUBLIC_GUILD_MESSAGES',
  'GROUP_MEMBER',
]);

const ENV_REF_RE = /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/;
const MASKED_SECRET_VALUE = '••••••';
/** Fields a replacement keeps from the replaced account (value or environment reference) when they are not sent. */
const REPLACE_KEEPS_FIELDS = ['mode', 'botKind', 'sandbox', 'streaming', 'streamingIntervalMs', 'webhookPath', 'accessTokenUrl',
  'gatewayUrl', 'logLevel', 'commandPrefix'] as const;
/** Kept too, though the page does not show them. One path per value: an environment reference is stored under its own path. */
const REPLACE_KEEPS_NOTIFY = ['notify.adapter', 'notify.endpoint', 'notify.kind', 'notify.id', 'notify.parent.kind', 'notify.parent.id'] as const;
/** What the bot says about itself: kept only while the AppID stays the same bot. */
const REPLACE_KEEPS_PROFILE = SELF_PROFILE_FIELDS.map(field => field === 'nickname' ? field : `profile.${field}`);

type RpcJsonValue = string | number | boolean | null | readonly RpcJsonValue[] | { readonly [key: string]: RpcJsonValue };

function parseSecretValue(raw: unknown):
  | { readonly kind: 'blank' }
  | { readonly kind: 'ref'; readonly ref: string }
  | { readonly kind: 'literal'; readonly value: string } {
  if (typeof raw !== 'string') return { kind: 'blank' };
  const trimmed = raw.trim();
  if (!trimmed || trimmed === MASKED_SECRET_VALUE) return { kind: 'blank' };
  // `secretRefs` hold the whole `${VAR}`: the resolver refuses a bare variable name.
  if (ENV_REF_RE.test(trimmed)) return { kind: 'ref', ref: trimmed };
  return { kind: 'literal', value: trimmed };
}

function parseJsonStringArray(raw: string | undefined): string[] | undefined {
  if (!raw) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return undefined;
    return parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
  } catch {
    return undefined;
  }
}

function parseStreamProxyJson(raw: string | undefined): { port: number; serverName: string } | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as { port?: unknown; serverName?: unknown };
    if (typeof parsed?.port === 'number' && typeof parsed?.serverName === 'string') {
      return { port: parsed.port, serverName: parsed.serverName };
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function parseBooleanString(raw: string | undefined): boolean | undefined {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return undefined;
}

function parseNumberString(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const num = Number(raw);
  return Number.isFinite(num) ? num : undefined;
}

function parseSaveIntents(raw: unknown): readonly string[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    throw new PluginConsoleRpcError('invalid_input', 'intents 必须是字符串数组');
  }
  const normalized: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || !item.trim()) {
      throw new PluginConsoleRpcError('invalid_input', 'intents 列表包含无效事件项');
    }
    const intent = item.trim();
    if (!QQ_INTENT_SET.has(intent)) {
      throw new PluginConsoleRpcError('invalid_input', `不支持的 QQ Intent: ${intent}`);
    }
    if (!normalized.includes(intent)) normalized.push(intent);
  }
  return normalized;
}

function validateStreamProxyInput(values: Record<string, unknown>): { port: number; serverName: string } | undefined | 'unset' {
  const rawPort = values['streamProxy.port'] ?? (values.streamProxy as Record<string, unknown> | undefined)?.port;
  const rawName = values['streamProxy.serverName'] ?? (values.streamProxy as Record<string, unknown> | undefined)?.serverName;
  const hasPort = rawPort !== undefined && rawPort !== null && String(rawPort).trim() !== '';
  const hasName = typeof rawName === 'string' && rawName.trim() !== '';
  if (!hasPort && !hasName) return 'unset';
  if (!hasPort || !hasName) {
    throw new PluginConsoleRpcError('invalid_input', '配置网关代理时须同时填写端口与 TLS 主机名');
  }
  const port = Number(rawPort);
  const serverName = String(rawName).trim();
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new PluginConsoleRpcError('invalid_input', '网关代理端口必须是 1 到 65535 的整数');
  }
  if (/[\s/:@?#]/.test(serverName)) {
    throw new PluginConsoleRpcError('invalid_input', '网关 TLS 主机名格式无效');
  }
  return { port, serverName };
}

/** Checked after the revision, so the list is current and refreshing cannot help: the ID itself is taken. */
function duplicateIdError(error: unknown, id: string): unknown {
  return error instanceof AdapterManagementError && error.code === 'duplicate_entry'
    ? new PluginConsoleRpcError('invalid_input', `账号 ID「${id}」已存在，未保存。请换一个 ID，或直接编辑已有账号`)
    : error;
}

export function createQqConsoleRpc(
  state: QqRuntimeState,
  getConfig: () => unknown,
): PluginConsoleRpc {
  const spec: AdapterConsoleSpec = {
    ...qqConsoleSpec,
    getConfig,
    extraStatus: () => {
      const bind = state.consoleBind;
      if (!bind) {
        return { bindState: state.bindFlow ? 'binding' : 'idle' };
      }
      const bindStartedAt = (bind as { startedAt?: unknown }).startedAt;
      return {
        bindState: bind.state,
        ...(bind.url ? { scanUrl: bind.url } : {}),
        ...(bind.message ? { bindMessage: bind.message } : {}),
        ...(bind.pending ? { bindEndpoint: bind.pending.endpointId } : {}),
        ...(bind.error ? { bindError: bind.error } : {}),
        ...(typeof bindStartedAt === 'number' && Number.isFinite(bindStartedAt) ? { bindStartedAt } : {}),
      };
    },
    availableActions: () => {
      if (state.consoleBind?.pending) return ['qq-bind-kind', 'qq-bind-cancel'];
      if (state.bindFlow || state.consoleBind?.state === 'waiting') return ['qq-bind-cancel'];
      return ['qq-bind-start'];
    },
    actions: {
      'qq-endpoint-profiles': {
        label: '读取账号详情',
        labelI18n: { en: 'Inspect QQ endpoint profiles' },
        description: '读取各 QQ 账号的非秘钥配置详情（含 intents、代理、命令前缀等）。',
        descriptionI18n: { en: 'Read non-secret QQ endpoint profile fields including intents and proxy settings.' },
        handler: async (_input, call) => {
          const adapter = ownedConsoleAdapter(spec, call);
          const viewFields = [
            ...(spec.fields ?? []),
            { key: 'intents' },
            { key: 'streamProxy' },
          ];
          const views = new Map(adapter.configurationView(viewFields).map(entry => [entry.instanceId, entry.values]));
          const endpoints: Record<string, { [key: string]: RpcJsonValue }> = {};
          for (const row of adapter.list()) {
            const values = views.get(row.instanceId) ?? {};
            const commandPrefix = adapter.configuredCommandPrefix(row.instanceId);
            const intents = parseJsonStringArray(values.intents);
            const streamProxy = parseStreamProxyJson(values.streamProxy);
            const interval = parseNumberString(values.streamingIntervalMs);
            endpoints[row.instanceId] = {
              id: row.endpointId,
              instanceId: row.instanceId,
              ...(values.appid ? { appid: values.appid } : {}),
              botKind: parseQqBotKind(values.botKind) ?? 'public',
              ...(intents ? { intents } : {}),
              mode: values.mode ?? 'websocket',
              sandbox: parseBooleanString(values.sandbox) ?? false,
              streaming: parseBooleanString(values.streaming) ?? true,
              ...(interval !== undefined ? { streamingIntervalMs: interval } : {}),
              ...(values.webhookPath ? { webhookPath: values.webhookPath } : {}),
              ...(values.accessTokenUrl ? { accessTokenUrl: values.accessTokenUrl } : {}),
              ...(values.gatewayUrl ? { gatewayUrl: values.gatewayUrl } : {}),
              ...(streamProxy ? { streamProxy } : {}),
              logLevel: values.logLevel ?? 'off',
              ...(commandPrefix !== undefined ? { commandPrefix } : {}),
            };
          }
          return { endpoints };
        },
      },
      'qq-endpoint-save': {
        accountMutation: true,
        label: '保存 QQ 账号配置',
        labelI18n: { en: 'Save QQ endpoint configuration' },
        description: '以原子 CAS 事务新增、编辑或替换 QQ 机器人账号（支持 intents 数组、模式与命令前缀）。',
        descriptionI18n: { en: 'Atomically add, update, or replace a QQ bot endpoint with CAS protection.' },
        handler: async (input, call) => {
          const admission = prepareConsoleAdapterMutation(spec, call, input);
          const operation = input.operation === 'update' || input.operation === 'replace' ? input.operation : 'add';
          const submitted = input.values && typeof input.values === 'object' && !Array.isArray(input.values)
            ? input.values as Record<string, unknown>
            : {};
          // A mask stands for a value the page cannot see: an update keeps what is saved.
          const values = operation === 'update'
            ? Object.fromEntries(Object.entries(submitted).filter(([, value]) => value !== MASKED_SECRET_VALUE))
            : submitted;
          const rawId = typeof input.id === 'string' ? input.id.trim() : '';
          const instanceId = typeof input.instanceId === 'string' ? input.instanceId.trim() : '';

          if ((operation === 'add' || operation === 'replace') && !rawId) {
            throw new PluginConsoleRpcError('invalid_input', '账号标识 ID 不能为空');
          }
          if ((operation === 'update' || operation === 'replace') && !instanceId) {
            throw new PluginConsoleRpcError('invalid_input', '缺少目标账号 instanceId');
          }

          const rawMode = values.mode;
          if (rawMode !== undefined && rawMode !== 'websocket' && rawMode !== 'webhook' && rawMode !== 'middleware') {
            throw new PluginConsoleRpcError('invalid_input', '连接模式仅支持 websocket、webhook 或 middleware');
          }
          const rawBotKind = values.botKind;
          if (rawBotKind !== undefined && rawBotKind !== '' && parseQqBotKind(rawBotKind) === undefined) {
            throw new PluginConsoleRpcError('invalid_input', 'botKind 仅支持 public 或 private');
          }
          const rawLogLevel = values.logLevel;
          if (rawLogLevel !== undefined && rawLogLevel !== '' && !isQqSdkLogLevel(rawLogLevel)) {
            throw new PluginConsoleRpcError('invalid_input', '无效的 SDK 日志级别');
          }
          const intents = parseSaveIntents(input.intents ?? values.intents);
          const streamProxyResult = validateStreamProxyInput(values);
          const hasCommandPrefix = Object.hasOwn(values, 'commandPrefix');
          const commandPrefixRaw = values.commandPrefix;
          if (hasCommandPrefix && commandPrefixRaw !== undefined && commandPrefixRaw !== null && typeof commandPrefixRaw !== 'string') {
            throw new PluginConsoleRpcError('invalid_input', 'commandPrefix 必须是字符串或空值');
          }
          const streamingIntervalRaw = values.streamingIntervalMs;
          let streamingIntervalMs: number | undefined;
          if (streamingIntervalRaw !== undefined && streamingIntervalRaw !== null && String(streamingIntervalRaw).trim() !== '') {
            const parsed = Number(streamingIntervalRaw);
            if (!Number.isFinite(parsed) || parsed < 0) {
              throw new PluginConsoleRpcError('invalid_input', '流式刷新间隔必须是非负数字');
            }
            streamingIntervalMs = parsed;
          }

          const secretParsed = parseSecretValue(values.secret);
          const appidText = typeof values.appid === 'string' ? values.appid.trim() : '';

          if (operation === 'add' || operation === 'replace') {
            if (!appidText) throw new PluginConsoleRpcError('invalid_input', 'AppID 不能为空');
            if (operation === 'add' && secretParsed.kind === 'blank') {
              throw new PluginConsoleRpcError('invalid_input', 'AppSecret 不能为空');
            }

            const botKind = parseQqBotKind(rawBotKind) ?? 'public';
            const effectiveIntents = intents && intents.length > 0 ? intents : QQ_INTENTS_BY_KIND[botKind];
            const config: Record<string, unknown> = {
              appid: appidText,
              mode: rawMode ?? 'websocket',
              botKind,
              intents: [...effectiveIntents],
              sandbox: Boolean(values.sandbox),
              streaming: values.streaming === undefined ? true : Boolean(values.streaming),
              ...(streamingIntervalMs !== undefined ? { streamingIntervalMs } : {}),
              ...(typeof values.webhookPath === 'string' && values.webhookPath.trim() ? { webhookPath: values.webhookPath.trim() } : {}),
              ...(typeof values.accessTokenUrl === 'string' && values.accessTokenUrl.trim() ? { accessTokenUrl: values.accessTokenUrl.trim() } : {}),
              ...(typeof values.gatewayUrl === 'string' && values.gatewayUrl.trim() ? { gatewayUrl: values.gatewayUrl.trim() } : {}),
              ...(streamProxyResult !== 'unset' && streamProxyResult ? { streamProxy: streamProxyResult } : {}),
              logLevel: typeof rawLogLevel === 'string' && rawLogLevel ? rawLogLevel : 'off',
              ...(hasCommandPrefix && typeof commandPrefixRaw === 'string' ? { commandPrefix: commandPrefixRaw.trim() } : {}),
            };
            const secretRefs: Record<string, string> = {};
            const inheritSecretFields: string[] = [];
            if (secretParsed.kind === 'ref') secretRefs.secret = secretParsed.ref;
            else if (secretParsed.kind === 'literal') config.secret = secretParsed.value;
            else inheritSecretFields.push('secret');
            if (operation === 'replace') {
              const kept: string[] = REPLACE_KEEPS_FIELDS.filter(field => !Object.hasOwn(values, field));
              // Without explicit intents, a new bot kind subscribes to that kind's list.
              if (!intents?.length && kept.includes('botKind')) kept.push('intents');
              if (!['streamProxy', 'streamProxy.port', 'streamProxy.serverName'].some(field => Object.hasOwn(values, field))) {
                kept.push('streamProxy.port', 'streamProxy.serverName');
              }
              for (const field of kept) delete config[field];
              const replaced = admission.adapter.configurationView([{ key: 'appid' }]).find(entry => entry.instanceId === instanceId);
              inheritSecretFields.push(...kept, ...REPLACE_KEEPS_NOTIFY,
                ...(replaced?.values.appid?.trim() === appidText ? REPLACE_KEEPS_PROFILE : []));
            }

            // Async, so a rejection thrown before the first await is mapped too.
            const save = async () => operation === 'add'
              ? admission.adapter.add(
                admission.revision,
                { endpointId: rawId, config, ...(Object.keys(secretRefs).length ? { secretRefs } : {}) },
                admission.options,
              )
              : admission.adapter.replace(
                instanceId,
                admission.revision,
                {
                  endpointId: rawId,
                  config,
                  ...(Object.keys(secretRefs).length ? { secretRefs } : {}),
                  ...(inheritSecretFields.length ? { inheritSecretFields } : {}),
                },
                admission.options,
              );
            const mutation = await save().catch((error: unknown) => { throw duplicateIdError(error, rawId); });
            return {
              message: operation === 'add' ? `已添加 QQ 账号「${rawId}」` : `已替换 QQ 账号「${rawId}」`,
              saved: true,
              revision: mutation.revision,
              execution: { ...mutation.execution },
              endpoints: mutation.endpoints,
            };
          }

          if (secretParsed.kind === 'ref') {
            throw new PluginConsoleRpcError('invalid_input', '修改为环境变量引用请使用「替换账号」操作');
          }
          const patch: Record<string, unknown> = {};
          // AppID is the account's identity: the form always sends it, but only a replacement may change it.
          const current = admission.adapter.configurationView([{ key: 'appid' }]).find(entry => entry.instanceId === instanceId);
          if (current && appidText && appidText !== current.values.appid?.trim()) {
            throw new PluginConsoleRpcError('invalid_input', '修改 AppID 请使用「替换账号」操作');
          }
          if (secretParsed.kind === 'literal') patch.secret = secretParsed.value;
          if (rawMode !== undefined) patch.mode = rawMode;
          if (rawBotKind !== undefined && rawBotKind !== '') patch.botKind = parseQqBotKind(rawBotKind);
          if (intents !== undefined) patch.intents = [...intents];
          if (values.sandbox !== undefined) patch.sandbox = Boolean(values.sandbox);
          if (values.streaming !== undefined) patch.streaming = Boolean(values.streaming);
          if (streamingIntervalMs !== undefined || streamingIntervalRaw === null) patch.streamingIntervalMs = streamingIntervalMs;
          if (typeof values.webhookPath === 'string') patch.webhookPath = values.webhookPath.trim() || undefined;
          if (typeof values.accessTokenUrl === 'string') patch.accessTokenUrl = values.accessTokenUrl.trim() || undefined;
          if (typeof values.gatewayUrl === 'string') patch.gatewayUrl = values.gatewayUrl.trim() || undefined;
          if (streamProxyResult !== 'unset') patch.streamProxy = streamProxyResult;
          else if (Object.hasOwn(values, 'streamProxy.port') || Object.hasOwn(values, 'streamProxy.serverName') || Object.hasOwn(values, 'streamProxy')) {
            patch.streamProxy = undefined;
          }
          if (typeof rawLogLevel === 'string' && rawLogLevel) patch.logLevel = rawLogLevel;
          if (hasCommandPrefix) {
            patch.commandPrefix = typeof commandPrefixRaw === 'string' ? commandPrefixRaw.trim() : null;
          }

          const mutation = await admission.adapter.patchConfiguration(instanceId, admission.revision, patch, admission.options);
          return {
            message: '已更新 QQ 账号配置',
            saved: true,
            revision: mutation.revision,
            execution: { ...mutation.execution },
            endpoints: mutation.endpoints,
          };
        },
      },
      'qq-bind-start': {
        label: '扫码绑定新机器人',
        labelI18n: { en: 'Bind a bot with QR' },
        description: '用手机 QQ 扫码，选择公域 / 私域后保存到账号库；保存后需手动启动。',
        descriptionI18n: { en: 'Scan with mobile QQ, choose public/private and save the account; start it explicitly afterwards.' },
        handler: async (input, call) => {
          if (!call.runtime) throw new PluginConsoleRpcError('unsupported', '账号运行目录不可用');
          const adapter = ownedConsoleAdapter(spec, call);
          if (!adapter.canManage) throw new PluginConsoleRpcError('unsupported', '此环境未提供持久化账号管理');
          if (input.expectedGeneration !== call.runtime.generation || input.expectedRevision !== adapter.revision) {
            throw new PluginConsoleRpcError('conflict', '账号清单已变化，请刷新核实');
          }
          const starting = startQqConsoleBind(state);
          state.consoleAdmission = { adapterId: adapter.descriptor.id, generation: call.runtime.generation, revision: adapter.revision };
          const { url } = await starting;
          return { message: '请用手机 QQ 扫码；扫码成功后选择公域或私域', url };
        },
      },
      'qq-bind-kind': {
        accountMutation: true,
        label: '选择公域 / 私域',
        labelI18n: { en: 'Choose public/private' },
        description: '公域订阅 PUBLIC_GUILD_MESSAGES；私域订阅 GUILD_MESSAGES。',
        descriptionI18n: { en: 'Public subscribes PUBLIC_GUILD_MESSAGES; private subscribes GUILD_MESSAGES.' },
        options: [
          { value: 'public', label: '公域', labelI18n: { en: 'Public' } },
          { value: 'private', label: '私域', labelI18n: { en: 'Private' } },
        ],
        handler: async (input, call) => {
          const captured = state.consoleAdmission;
          if (captured) {
            const adapter = ownedConsoleAdapter(spec, call);
            // The scan is bound to the list it started from: refreshing cannot make it valid again. The change may
            // also be this scan's own save whose outcome was unknown, so the list has to be checked first.
            if (captured.generation !== call.runtime?.generation || captured.revision !== adapter.revision) {
              throw new PluginConsoleRpcError('conflict', '扫码期间账号清单已变化。请取消绑定，核对清单里没有这个账号后再重新扫码');
            }
          }
          if (!captured || captured.generation !== input.expectedGeneration || captured.revision !== input.expectedRevision) {
            throw new PluginConsoleRpcError('conflict', '账号清单已变化，请刷新核实');
          }
          const admission = prepareConsoleAdapterMutation(spec, call, input);
          if (admission.adapter.descriptor.id !== captured.adapterId) throw new PluginConsoleRpcError('conflict', '扫码所属 Adapter 已变化');
          const result = await completeQqConsoleBind(state, config => admission.adapter.add(admission.revision,
            { endpointId: config.id, config: { ...config } }, admission.options), input.value);
          return {
            message: `已保存账号「${result.endpointId}」（${result.botKind}），尚未启动`,
            saved: true, restartRequired: false, execution: { ...result.mutation.execution },
            details: { endpoint: result.endpointId, botKind: result.botKind, intents: result.intents.join(', ') },
          };
        },
      },
      'qq-bind-cancel': {
        label: '取消扫码绑定',
        labelI18n: { en: 'Cancel QR binding' },
        description: '中止正在进行的扫码绑定；已写入的配置不会删除。',
        descriptionI18n: { en: 'Stop the current QR binding flow; already-saved configuration is untouched.' },
        handler: async () => {
          const cancelled = cancelQqConsoleBind(state);
          return { message: cancelled ? '已取消绑定' : '当前没有进行中的绑定流程' };
        },
      },
    },
  };
  return createAdapterConsoleRpc(spec);
}
