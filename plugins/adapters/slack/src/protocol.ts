import type { EndpointProfileConfiguration } from 'zhin.js/adapter';
/**
 * Slack protocol helpers — no legacy Adapter/Endpoint / segment-mapper.
 * Canonicalization is owned by gateway/core before endpoint.send.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { isMediaRef, type MediaRef, type ConversationKind, type ConversationRef } from '@zhin.js/im';
import { formatCompact, getLogger } from '@zhin.js/logger';
import { withoutSlackBroadcast } from './mention-text.js';
import { mrkdwnToMarkdown } from './mrkdwn-to-markdown.js';
import { DEFAULT_SLACK_SDK_LOG_LEVEL, isSlackSdkLogLevel, SLACK_SDK_LOG_LEVELS, type SlackSdkLogLevel } from './sdk-logger.js';

const logger = getLogger('slack');

/** 无 canonical MediaRef 或不可投递时留痕（对齐 QQ `*_outbound_media_dropped` 风格）。 */
function dropOutboundMedia(type: string, reason: string): void {
  logger.warn(formatCompact({ op: 'slack_outbound_media_dropped', type, reason }));
}

const SLACK_SIG_VERSION = 'v0';
const MAX_TIMESTAMP_DRIFT_SECONDS = 300;

/** One endpoint config after AdapterIndex expands `plugins.<instanceKey>.endpoints`. */
export interface SlackEndpointConfig extends EndpointProfileConfiguration {
  /** Native reply streaming is enabled unless explicitly disabled. */
  readonly streaming?: boolean;
  readonly streamingIntervalMs?: number;
  readonly webApiProxy?: import('./web-api-proxy.js').SlackWebApiProxy;
  readonly streamProxy?: import('./stream-proxy.js').SlackStreamProxy;
  readonly id: string;
  readonly token: string;
  readonly signingSecret?: string;
  readonly appToken?: string;
  /** Default true (Socket Mode). Set false for HTTP Events API via httpHostToken. */
  readonly socketMode?: boolean;
  readonly webhookPath?: string;
  readonly clientPingTimeout?: number;
  /** Level of the Slack SDK's own log lines (default `warn`). */
  readonly logLevel?: SlackSdkLogLevel;
}

export interface ResolvedSlackConfig {
  readonly streaming?: boolean;
  readonly streamingIntervalMs?: number;
  readonly webApiProxy?: import('./web-api-proxy.js').SlackWebApiProxy;
  readonly streamProxy?: import('./stream-proxy.js').SlackStreamProxy;
  readonly context: 'slack';
  readonly id: string;
  readonly token: string;
  readonly mode: 'socket' | 'http';
  readonly signingSecret: string;
  readonly appToken?: string;
  readonly webhookPath: string;
  readonly clientPingTimeout: number;
  readonly logLevel?: SlackSdkLogLevel;
}

export interface SlackEventEnvelope {
  readonly token?: string;
  readonly team_id?: string;
  readonly api_app_id?: string;
  readonly event: SlackEvent;
  readonly type: 'event_callback';
  readonly event_id?: string;
  readonly event_time?: number;
}

export interface SlackUrlVerification {
  readonly type: 'url_verification';
  readonly token: string;
  readonly challenge: string;
}

export interface SlackInteractionPayload {
  readonly type: 'block_actions' | 'message_action' | 'shortcut' | 'view_submission' | 'view_closed';
  readonly trigger_id?: string;
  readonly user: { id: string; username?: string; name?: string; team_id?: string };
  readonly channel?: { id: string; name?: string };
  readonly message?: { ts: string; text?: string; thread_ts?: string; [key: string]: unknown };
  readonly actions?: SlackBlockAction[];
  readonly response_url?: string;
  readonly [key: string]: unknown;
}

export interface SlackBlockAction {
  readonly type: string;
  readonly action_id: string;
  readonly block_id: string;
  readonly value?: string;
  readonly text?: { type: string; text: string };
  readonly action_ts?: string;
  readonly [key: string]: unknown;
}

export interface SlackSlashCommand {
  readonly token: string;
  readonly team_id: string;
  readonly channel_id: string;
  readonly channel_name: string;
  readonly user_id: string;
  readonly user_name: string;
  readonly command: string;
  readonly text: string;
  readonly response_url: string;
  readonly trigger_id: string;
  readonly api_app_id?: string;
}

export interface SlackEvent {
  readonly type: string;
  readonly ts?: string;
  readonly event_ts?: string;
  readonly user?: string;
  readonly channel?: string;
  readonly channel_type?: string;
  readonly text?: string;
  readonly thread_ts?: string;
  readonly subtype?: string;
  readonly bot_id?: string;
  readonly [key: string]: unknown;
}

export type SlackMessageEvent = SlackEvent & {
  readonly type: 'message' | 'app_mention';
  readonly ts: string;
  readonly channel: string;
};

export interface SlackWireSegment {
  readonly type: string;
  readonly data?: Record<string, unknown>;
}

/** Every block emitted by the encoder has Slack's required native block discriminator. */
export interface SlackBlock { readonly type: string; readonly block_id?: string; readonly [key: string]: unknown }

export function resolveSlackConfig(config: SlackEndpointConfig): ResolvedSlackConfig {
  if (config.streaming !== undefined && typeof config.streaming !== 'boolean') throw new TypeError('Slack streaming must be a boolean');
  if (config.streamingIntervalMs !== undefined && (!Number.isSafeInteger(config.streamingIntervalMs) || config.streamingIntervalMs < 0)) throw new TypeError('Slack streamingIntervalMs must be a non-negative integer');
  if (config.webApiProxy && (!Number.isInteger(config.webApiProxy.port) || config.webApiProxy.port < 1 || config.webApiProxy.port > 65535)) throw new TypeError('Invalid Slack webApiProxy port');
  if (config.streamProxy && (!Number.isInteger(config.streamProxy.port) || config.streamProxy.port < 1 || config.streamProxy.port > 65535
    || typeof config.streamProxy.serverName !== 'string' || !config.streamProxy.serverName || /[\s/:@?#]/.test(config.streamProxy.serverName) || config.streamProxy.serverName === 'slack.com')) throw new TypeError('Invalid Slack streamProxy port/serverName');
  const id = requiredEndpointField(config.id, 'id');
  const token = requiredEndpointField(config.token, 'token');
  const socketMode = config.socketMode;
  // Prefer Socket Mode (default true) — no public URL required.
  const mode: 'socket' | 'http' = socketMode === false ? 'http' : 'socket';

  const signingSecret = mode === 'http'
    ? requiredEndpointField(config.signingSecret, 'signingSecret')
    : config.signingSecret?.trim() ?? '';
  const appToken = mode === 'socket'
    ? requiredEndpointField(config.appToken, 'appToken')
    : config.appToken?.trim();
  if (config.logLevel !== undefined && !isSlackSdkLogLevel(config.logLevel)) {
    throw new TypeError(`Slack logLevel must be one of ${SLACK_SDK_LOG_LEVELS.join(', ')}`);
  }
  const logLevel = config.logLevel ?? DEFAULT_SLACK_SDK_LOG_LEVEL;

  return {
    ...(config.webApiProxy ? { webApiProxy: config.webApiProxy } : {}),
    ...(config.streamProxy ? { streamProxy: config.streamProxy } : {}),
    context: 'slack',
    streaming: config.streaming !== false,
    streamingIntervalMs: config.streamingIntervalMs ?? 1000,
    id,
    token,
    mode,
    signingSecret,
    appToken,
    webhookPath: normalizeWebhookPath(
      config.webhookPath ?? '/slack/events',
    ),
    clientPingTimeout: config.clientPingTimeout ?? 15_000,
    logLevel,
  };
}

function requiredEndpointField(
  value: unknown,
  field: 'id' | 'token' | 'signingSecret' | 'appToken',
): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError(`Slack endpoint requires a non-empty ${field}`);
  }
  return value.trim();
}

export function normalizeWebhookPath(path: string): string {
  const trimmed = path.trim() || '/slack/events';
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

export function resolveSlackChannelType(event: Pick<SlackEvent, 'channel_type'>): 'private' | 'group' {
  return event.channel_type === 'im' ? 'private' : 'group';
}

/**
 * 入站归一化 → ConversationRef：channel_type `im` → private，其余（channel/group/mpim）
 * → group；交互/斜杠命令无 channel_type 时按平台 id 前缀推断（D* 为 DM）。Slack 无
 * guild 容器概念（team 为 workspace 级，不进 parent）；线程根 ts 进 `threadId`。
 */
export function slackInboundConversation(
  endpointKey: string,
  opts: {
    readonly channelId: string;
    readonly channelType?: string;
    readonly threadId?: string;
  },
): ConversationRef {
  const kind: ConversationKind = opts.channelType != null
    ? (opts.channelType === 'im' ? 'private' : 'group')
    : (opts.channelId.startsWith('D') ? 'private' : 'group');
  return {
    endpoint: { id: endpointKey, adapter: endpointKey.split('\0')[0] ?? endpointKey },
    kind,
    id: opts.channelId,
    ...(opts.threadId ? { threadId: opts.threadId } : {}),
  };
}

/** Build inbound text for OutboundMessageService.receive. */
export function formatInboundContent(event: SlackMessageEvent | SlackEvent): string {
  const text = typeof event.text === 'string' ? event.text : '';
  if (text) return mrkdwnToMarkdown(text);
  if ('files' in event && Array.isArray(event.files) && event.files.length > 0) {
    return '[file]';
  }
  return '';
}

/**
 * Marks the `action_id` of a quick-reply button (`mode: 'command'`): a click is delivered as the text
 * its user would have typed. An interactive payload (`prefix:session:id`) has its own handler and
 * stays an ordinary callback.
 */
const COMMAND_ACTION_PREFIX = 'zhin-command:';
const INTERACTIVE_PAYLOAD = /^[a-z0-9_]+:[^:\s]+:[a-z0-9_-]+$/i;

/** The clicked button's own id, and the text to deliver when it is a quick reply. */
export function readInteractionAction(action: SlackBlockAction): { readonly actionId: string; readonly command?: string } {
  if (!action.action_id.startsWith(COMMAND_ACTION_PREFIX)) return { actionId: action.action_id };
  return { actionId: action.action_id.slice(COMMAND_ACTION_PREFIX.length), ...(action.value ? { command: action.value } : {}) };
}

export function formatInteractionContent(payload: SlackInteractionPayload): string {
  const action = payload.actions?.[0];
  if (!action) return '[action]';
  const label = action.text?.text ?? action.value ?? action.action_id;
  return `[action: ${action.action_id}${label ? ` ${label}` : ''}]`;
}

export function formatSlashContent(cmd: SlackSlashCommand): string {
  return `${cmd.command} ${cmd.text}`.trim();
}

/**
 * Wire-encode an already-rendered outbound payload into Slack text + Block Kit blocks.
 * Segment canonicalization is intentionally not done here.
 */
export function formatOutboundWire(payload: unknown): {
  replyTo?: string;
  text: string;
  blocks: SlackBlock[];
  attachments: Record<string, unknown>[];
  files: Array<{ buffer?: Buffer; url?: string; path?: string; name?: string }>;
} {
  if (typeof payload === 'string') {
    return { text: withoutSlackBroadcast(payload), blocks: [], attachments: [], files: [] };
  }

  const items: Array<string | SlackWireSegment> = Array.isArray(payload)
    ? payload as Array<string | SlackWireSegment>
    : payload && typeof payload === 'object' && 'type' in (payload as object)
      ? [payload as SlackWireSegment]
      : [];

  if (items.length === 0) {
    const text = payload == null
      ? ''
      : typeof payload === 'object'
        ? JSON.stringify(payload)
        : String(payload);
    return { text: withoutSlackBroadcast(text), blocks: [], attachments: [], files: [] };
  }

  let text = '';
  // Text between two mentions is one run.
  let run = '';
  const appendMention = (markup: string): void => {
    text += withoutSlackBroadcast(run) + markup;
    run = '';
  };
  const blocks: SlackBlock[] = [];
  const attachments: Record<string, unknown>[] = [];
  const files: Array<{ buffer?: Buffer; url?: string; path?: string; name?: string }> = [];
  let replyTo: string | undefined;

  for (const item of items) {
    if (typeof item === 'string') {
      run += item;
      continue;
    }
    const data = item.data ?? {};
    switch (item.type) {
      case 'reply':
        if (typeof data.message_id === 'string' && data.message_id) replyTo = data.message_id;
        break;
      case 'markdown':
      case 'text':
        run += String(data.text ?? data.content ?? '');
        break;
      case 'at':
      case 'mention': {
        const target = String(data.id ?? data.target ?? '').replace(/[<>|!\s]/g, '');
        appendMention(target === 'all' ? '<!channel>' : `<@${target}>`);
        break;
      }
      case 'channel_mention':
        run += `<#${String(data.id ?? '')}>`;
        break;
      case 'link':
        if (data.text && data.text !== data.url) {
          run += `<${String(data.url)}|${String(data.text)}>`;
        } else {
          run += `<${String(data.url ?? '')}>`;
        }
        break;
      case 'image': {
        // canonical MediaRef 唯一来源；kind=url 走 attachment 直发，其余物化后 files.uploadV2 上传
        const media = data.media;
        if (!isMediaRef(media)) {
          dropOutboundMedia(item.type, 'missing_media_ref');
          break;
        }
        if (media.kind === 'url') {
          attachments.push({
            image_url: media.value,
            title: withoutSlackBroadcast(String(data.alt ?? data.title ?? media.file_name ?? '')),
          });
          break;
        }
        const imageFile = resolveMediaToFile(media, String(media.file_name ?? mediaDefaultFilename('image', media)));
        if (imageFile) files.push(imageFile);
        else dropOutboundMedia(item.type, 'unsupported_media_kind');
        break;
      }
      case 'audio':
      case 'video':
      case 'file': {
        const media = data.media;
        if (!isMediaRef(media)) {
          dropOutboundMedia(item.type, 'missing_media_ref');
          break;
        }
        const mediaFile = resolveMediaToFile(media, String(media.file_name ?? data.name ?? mediaDefaultFilename(item.type, media)));
        if (mediaFile) files.push(mediaFile);
        else dropOutboundMedia(item.type, 'unsupported_media_kind');
        break;
      }
      case 'share':
        attachments.push({ title: withoutSlackBroadcast(String(data.title ?? '')), title_link: String(data.url ?? ''), text: withoutSlackBroadcast(String(data.description ?? data.content ?? '')), ...(data.image ? { image_url: String(data.image) } : {}) });
        break;
      case 'keyboard':
        blocks.push(...keyboardToBlockKitBlocks(data));
        break;
      default:
        run += String(data.text ?? `[${item.type}]`);
    }
  }

  text += withoutSlackBroadcast(run);
  return { text, blocks, attachments, files, ...(replyTo ? { replyTo } : {}) };
}

function isQuickReply(button: Record<string, unknown>): boolean {
  return button.mode === 'command' && typeof button.payload === 'string' && button.payload.trim() !== ''
    && !INTERACTIVE_PAYLOAD.test(button.payload);
}

export function keyboardToBlockKitBlocks(data: Record<string, unknown>): SlackBlock[] {
  const rows = data.rows as Array<Array<Record<string, unknown>>> | undefined;
  if (!rows?.length) return [];

  const blocks: SlackBlock[] = [];
  for (const row of rows) {
    const elements = row.slice(0, 5).map((btn, index) => ({
      type: 'button',
      text: { type: 'plain_text', text: String(btn.label ?? btn.text ?? 'button').slice(0, 75) },
      action_id: `${isQuickReply(btn) ? COMMAND_ACTION_PREFIX : ''}${String(btn.id ?? btn.action_id ?? `btn_${blocks.length}_${index}`)}`,
      ...(btn.payload != null || btn.value != null ? { value: String(btn.payload ?? btn.value) } : {}),
      ...(btn.style === 'primary' ? { style: 'primary' } : {}),
      ...(btn.style === 'danger' ? { style: 'danger' } : {}),
    }));
    if (elements.length > 0) {
      blocks.push({ type: 'actions', elements });
    }
  }
  return blocks;
}

/**
 * MediaRef → 待上传文件描述：
 * - kind=url → 记录 URL，由 files.uploadV2 前拉取物化；
 * - kind=base64 → 解码为 buffer 直传；
 * - kind=path → 记录本地路径，上传前读盘；
 * - kind=file → Slack 无平台不透明文件引用可直发，返回 undefined 由调用方丢弃留痕。
 */
function mediaDefaultFilename(kind: string, media: MediaRef): string {
  const extension = ({
    'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp',
    'audio/mpeg': 'mp3', 'audio/ogg': 'ogg', 'audio/wav': 'wav',
    'video/mp4': 'mp4', 'video/webm': 'webm', 'application/pdf': 'pdf',
  } as Record<string, string>)[media.mime_type?.split(';')[0].trim().toLowerCase() ?? ''];
  return `${kind}${extension ? `.${extension}` : ''}`;
}

function resolveMediaToFile(
  media: MediaRef,
  name: string,
): { buffer?: Buffer; url?: string; path?: string; name: string } | undefined {
  switch (media.kind) {
    case 'base64':
      return {
        buffer: Buffer.from(media.value.replace(/^base64:\/\//, ''), 'base64'),
        name,
      };
    case 'url':
      return { url: media.value, name };
    case 'path':
      return { path: media.value, name };
    default:
      return undefined;
  }
}

export function verifySlackSignature(
  signingSecret: string,
  rawBody: string,
  timestamp: string,
  signature: string,
): boolean {
  const now = Math.floor(Date.now() / 1000);
  const ts = parseInt(timestamp, 10);
  if (Number.isNaN(ts) || Math.abs(now - ts) > MAX_TIMESTAMP_DRIFT_SECONDS) {
    return false;
  }

  const baseString = `${SLACK_SIG_VERSION}:${timestamp}:${rawBody}`;
  const hmac = createHmac('sha256', signingSecret).update(baseString).digest('hex');
  const expected = `${SLACK_SIG_VERSION}=${hmac}`;

  if (expected.length !== signature.length) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
}


export function headerValue(
  headers: Headers,
  name: string,
): string {
  return headers.get(name) ?? '';
}
