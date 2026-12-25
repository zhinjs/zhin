import { Client as SdkClient, DefaultCache } from '@larksuiteoapi/node-sdk';
import { bridgeLarkSdkLogger, DEFAULT_LARK_SDK_LOG_LEVEL, toLarkLoggerLevel } from './sdk-logger.js';
import { createLarkSdkHttpInstance } from './sdk-http.js';
import { createLarkWebApiTransport } from './web-api-proxy.js';
import type { LarkCardAction } from './cards.js';
import { EndpointDeliveryError, type ConversationRef, type PlatformStanding, type SelfStandingRequest } from '@zhin.js/im';
/**
 * LarkEndpoint — lifecycle, outbound, admit, OpenAPI helpers for agent tools.
 */
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import {
  createEndpointLifecycle,
  createEndpointOperation,
  endpointUnreachableError,
  type EndpointLifecycle,
  type EndpointTransportState,
  createRecallEndpointControl,
  type EndpointControl,
  type EndpointGroup,
  type EndpointManagement,
  type EndpointSendRequest,
  type EndpointManagementRequest,
  type EndpointGroupRequest,
  InboundDeduper,
  SenderProfileCache,
  TtlLookupCache,
  avatarField,
  type SenderProfile,
} from 'zhin.js/adapter';
import type { HttpHost, HttpRouteRegistration } from '@zhin.js/http';
import { formatCompact, getAdapterLogger } from '@zhin.js/logger';
import { isOutboundMediaRefused, outboundMediaNotice, type OutboundMediaFetcher } from '@zhin.js/core';
import type { CapabilityId } from 'zhin.js';
import {
  buildImageUploadForm,
  readOutboundImageMedia,
  resolveMediaBinary,
} from './media-upload.js';
import {
  formatInboundContent,
  formatOutboundBody,
  generateMessageId,
  hasLarkPersonalMention,
  isLarkBotMentioned,
  larkInboundConversation,
  resolveChatType,
  resolveSender,
  type LarkApiResponse,
  type LarkMessage,
  type ResolvedLarkConfig,
} from './protocol.js';
import { registerLarkWebhookRoutes } from './webhook.js';
import { larkReactionNotice, toLarkEmojiType, type LarkReactionEvent, type LarkReactionEventType } from './reaction.js';
import { createLarkLongConnection, type LarkLongConnectionFactory } from './long-connection.js';
import { openLarkReplyStream, supportsLarkReplyStream } from './reply-stream.js';
import { createLarkInboundMediaFetcher } from './inbound-media.js';

/** 出站 HTTP 调用统一 30s 超时。 */
const OUTBOUND_TIMEOUT_MS = 30_000;
/** Files up to 30 MB take longer than a plain call. */
const UPLOAD_TIMEOUT_MS = 120_000;
/** Bot-info lookup for mention checks: bounded, and retried at most once a minute after a failure. */
const BOT_OPEN_ID_TIMEOUT_MS = 5_000;
const BOT_OPEN_ID_RETRY_MS = 60_000;
const LARK_MESSAGE_CHAT_CACHE_LIMIT = 5_000;

export type LarkFetch = (
  url: string,
  init?: {
    readonly method?: string;
    readonly headers?: Record<string, string>;
    readonly body?: string | FormData | Uint8Array | ArrayBuffer | AsyncIterable<Uint8Array>;
    readonly duplex?: 'half';
    readonly redirect?: RequestRedirect;
    readonly signal?: AbortSignal;
  },
) => Promise<{
  readonly ok: boolean;
  readonly status: number;
  readonly headers?: { get(name: string): string | null };
  readonly body?: import('./inbound-media.js').LarkInboundMediaStreamBody | null;
  text(): Promise<string>;
  json(): Promise<unknown>;
  arrayBuffer?(): Promise<ArrayBuffer>;
}>;

export interface LarkEndpointOptions {
  readonly id: CapabilityId;
  readonly http?: HttpHost;
  readonly longConnectionFactory?: LarkLongConnectionFactory;
  readonly config: ResolvedLarkConfig;
  readonly signal?: AbortSignal;
  readonly fetch?: LarkFetch;
  /** Downloads outbound media URLs on this host; defaults to core `fetchOutboundMedia` (tests inject one). */
  readonly fetchMedia?: OutboundMediaFetcher;
}

export interface LarkClientApi {
  getUserInfo(userId: string, userIdType?: 'open_id' | 'user_id' | 'union_id'): Promise<unknown>;
  getChatInfo(chatId: string): Promise<unknown>;
  uploadFile(filePath: string, fileType?: 'image' | 'file' | 'video' | 'audio'): Promise<string | null>;
  createChat(name: string, userIds: string[], ownerId?: string): Promise<string | null>;
  updateChatInfo(chatId: string, options: { name?: string; description?: string }): Promise<boolean>;
  addChatMembers(chatId: string, userIds: string[]): Promise<boolean>;
  removeChatMembers(chatId: string, userIds: string[]): Promise<boolean>;
  getChatMembers(chatId: string): Promise<unknown[]>;
  dissolveChat(chatId: string): Promise<boolean>;
  setChatManagers(chatId: string, userIds: string[]): Promise<boolean>;
  removeChatManagers(chatId: string, userIds: string[]): Promise<boolean>;
}

/** Feishu/Lark OpenAPI client surface carried by every Endpoint event. */

const LARK_CHAT_MANAGER_CACHE_TTL_MS = 60_000;
const LARK_CHAT_MANAGER_FAILURE_TTL_MS = 10_000;

export class LarkClient extends SdkClient {
  readonly #logger!: ReturnType<typeof getAdapterLogger>;

  readonly #options: LarkEndpointOptions;
  readonly #fetch: LarkFetch;
  readonly #webApiTransport?: ReturnType<typeof createLarkWebApiTransport>;
  protected readonly endpointInboundMedia: import('zhin.js/adapter').EndpointInboundMediaPort = Object.freeze({
    fetchMedia: createLarkInboundMediaFetcher({
      getAccessToken: () => this.#ensureAccessToken(),
      fetchImpl: (url, init) => this.#fetch(url, init),
    }),
  });
  /**
   * Console 社交面语义端口。Lark OpenAPI 仅接读取类列表能力：
   * - listGroups：GET /im/v1/chats（bot 所在群列表，分页归一为 {group_id: chat_id, name}）
   * - listGroupMembers：GET /im/v1/chats/:chat_id/members（open_id 分页，返回平台原生成员形状）
   * 不接的项：listFriends（Lark 无好友概念，contact API 为组织通讯录而非社交关系）、
   * listChannels（无频道/guild 概念）、写操作（审批/踢人/禁言等本轮不在范围内）。
   */
  protected readonly endpointManagement: EndpointManagement = Object.freeze<EndpointManagement>({
    listGroups: async (request: EndpointManagementRequest = {}): Promise<readonly EndpointGroup[]> => {
      const items = await this.#listAllPages('/im/v1/chats', request);
      const groups: EndpointGroup[] = [];
      for (const item of items) {
        const chatId = typeof item.chat_id === 'string' ? item.chat_id : '';
        if (!chatId) continue;
        groups.push({
          group_id: chatId,
          name: typeof item.name === 'string' && item.name ? item.name : chatId,
        });
      }
      return groups;
    },
    listGroupMembers: ({ groupId, signal }: EndpointGroupRequest) => this.#listAllPages(
      `/im/v1/chats/${encodeURIComponent(groupId)}/members`,
      { params: { member_id_type: 'open_id' }, signal },
    ),
    /**
     * ADR 0056 §1：机器人自身在群里的地位（chat.get：群主为本应用 → owner；在 bot_manager_id_list →
     * admin；有 owner_id 且都不是 → member）。查询失败或缺 owner_id 为未知。
     */
    inspectSelfStanding: async ({ conversation, signal }: SelfStandingRequest): Promise<PlatformStanding | undefined> => {
      if (conversation.kind !== 'group') return undefined;
      const appId = this.#options.config.appId;
      const data = await createEndpointOperation({ signal }).run(() => this.#request(`/im/v1/chats/${encodeURIComponent(conversation.id)}`, { method: 'GET' }));
      const info = data?.data as { owner_id?: unknown; owner_id_type?: unknown; bot_manager_id_list?: unknown } | undefined;
      if (!info || !appId) return undefined;
      if (info.owner_id_type === 'app_id' && info.owner_id === appId) return { standing: 'owner' };
      const managers = Array.isArray(info.bot_manager_id_list) ? info.bot_manager_id_list.map(String) : [];
      if (managers.includes(appId)) return { standing: 'admin' };
      // chat.get may omit owner_id (e.g. when this app owns the group): without it the Bot is not
      // provably a plain member, so the standing stays unknown.
      return typeof info.owner_id === 'string' && info.owner_id ? { standing: 'member' } : undefined;
    },
  });
  protected readonly endpointControl: EndpointControl = Object.freeze<EndpointControl>({
    ...createRecallEndpointControl((id, signal) => this.recallMessage(id, { signal })),
    addReaction: async ({ message, emoji, signal }) => {
      if (!message.id || message.id.startsWith('outbound:')) return null;
      const data = await this.#request(`/im/v1/messages/${encodeURIComponent(message.id)}/reactions`, {
        method: 'POST', signal, body: { reaction_type: { emoji_type: toLarkEmojiType(emoji) } },
      });
      const reactionId = (data.data as { reaction_id?: unknown } | undefined)?.reaction_id;
      return typeof reactionId === 'string' && reactionId ? reactionId : null;
    },
    removeReaction: async ({ message, reactionId, signal }) => {
      if (!message.id || message.id.startsWith('outbound:') || !reactionId) return;
      await this.#request(`/im/v1/messages/${encodeURIComponent(message.id)}/reactions/${encodeURIComponent(reactionId)}`, {
        method: 'DELETE', signal,
      });
    },
  });
  protected get endpointStreaming(): import('zhin.js/adapter').EndpointStreaming | undefined {
    return this.config.streaming !== false ? { mode: 'card',
      minIntervalMs: this.config.streamingIntervalMs ?? 1000,
      supports: supportsLarkReplyStream,
      open: request => openLarkReplyStream(request, (path, options) => this.#request(path, options)),
    } : undefined;
  }
  #routeReleases: HttpRouteRegistration[] = [];

  #open = false;
  /** True after the first open, so a later close drops webhook messages instead of replaying them. */
  #inputOpened = false;
  #started = false;
  readonly #lifecycle: EndpointLifecycle;
  readonly #cardSources = new Map<string, { conversation: ConversationRef; time: number }>();
  /** message_id → its chat: reaction events name only the message (newest kept, bounded). */
  readonly #messageChats = new Map<string, { id: string; kind: 'private' | 'group' }>();
  readonly #seen = new InboundDeduper({ ttlMs: 300_000, maxEntries: 10_000 });
  /** Message events carry only an open_id: names and avatars come from contact `users.get` (cached). */
  readonly #senderProfiles = new SenderProfileCache({ lookup: (openId, signal) => this.#readSenderProfile(openId, signal) });
  readonly #chatManagers = new TtlLookupCache<string, { owner?: string; admins: ReadonlySet<string> } | undefined>({
    ttlMs: LARK_CHAT_MANAGER_CACHE_TTL_MS,
  });
  /** chat.get failures: the standing stays unknown for a short while instead of retrying every message. */
  readonly #chatManagerFailures = new TtlLookupCache<string, true>({ ttlMs: LARK_CHAT_MANAGER_FAILURE_TTL_MS });
  #startupGeneration = 0;
  /** Changes on open, close, and disconnect so an in-flight webhook cannot enter a later generation. */
  #inboundEpoch = 0;
  readonly #pendingInbound: { message: LarkMessage; event: unknown; platformName?: string }[] = [];

  readonly #bindSignal: (signal: AbortSignal) => void;
  protected configName(): string { return this.#options.config.id; }
  /** Native protocol work runs here; Endpoint attaches the framework receipt without replacing SDK APIs. */
  protected receiveInboundCallback<T>(receive: () => T | Promise<T>): Promise<T> {
    try { return Promise.resolve(receive()); } catch (error) { return Promise.reject(error); }
  }
  protected publishEvent(_name: string, _payload: unknown): Promise<unknown> { return Promise.resolve(); }
  protected publishAccepted(name: string, payload: unknown): Promise<void> { return this.publishEvent(name, payload).then(() => undefined); }
  protected publishPlatform(_name: string, _event: unknown): Promise<unknown> { return Promise.resolve(); }

  constructor(options: LarkEndpointOptions) {
    if (options.config.webApiProxy && options.fetch) throw new TypeError('Lark webApiProxy cannot be combined with an injected fetch');
    const transport = options.config.webApiProxy ? createLarkWebApiTransport(options.config.webApiProxy) : undefined;
    const fetch: LarkFetch = transport?.fetch ?? options.fetch ?? ((url, init) => globalThis.fetch(url, init as RequestInit));
    let executionSignal: AbortSignal | undefined = options.signal;
    const wire: LarkFetch = (url, init) => {
      executionSignal?.throwIfAborted();
      return fetch(url, { ...init, ...(executionSignal ? { signal: init?.signal ? AbortSignal.any([executionSignal, init.signal]) : executionSignal } : {}) });
    };
    const targetLogger = getAdapterLogger('lark', options.config.id);
    const sdkLogLevel = options.config.logLevel ?? DEFAULT_LARK_SDK_LOG_LEVEL;
    const sdkSecrets = [options.config.appSecret, options.config.encryptKey, options.config.verificationToken];
    super({ appId: options.config.appId, appSecret: options.config.appSecret,
      domain: options.config.apiBaseUrl.replace(/\/open-apis$/, ''),
      loggerLevel: toLarkLoggerLevel(sdkLogLevel),
      logger: bridgeLarkSdkLogger(targetLogger, sdkLogLevel, sdkSecrets),
      httpInstance: createLarkSdkHttpInstance(wire, sdkSecrets), cache: new DefaultCache() });
    this.#bindSignal = signal => { executionSignal = signal; };
    this.#webApiTransport = transport;
    this.#logger = targetLogger;
    this.#options = options;
    this.#fetch = wire;
    this.#lifecycle = createEndpointLifecycle({ name: options.config.id });
  }

  /** Used by webhook handler. */
  get isOpen(): boolean {
    return this.#open;
  }

  get config(): ResolvedLarkConfig {
    return this.#options.config;
  }

  get transportState(): EndpointTransportState | undefined {
    return this.config.mode === 'websocket' ? this.#lifecycle.state : undefined;
  }

  async [Symbol.asyncDispose](): Promise<void> { await this.disconnectTransport(); }

  /** Observed by the webhook so a request that spans open, close, or restart is not admitted late. */
  inboundEpoch(): number { return this.#inboundEpoch; }

  protected async connectTransport(signal?: AbortSignal): Promise<void> {
    if (signal) { this.#bindSignal(signal); signal.throwIfAborted(); }
    if (this.#started) return;
    this.#webApiTransport?.reopen();
    this.#started = true;
    const generation = ++this.#startupGeneration;
    try {
      if (this.config.mode === 'websocket') {
        await this.#lifecycle.start(async (handle) => {
          let active = true;
          const transport = (this.#options.longConnectionFactory ?? createLarkLongConnection)({
            config: this.config,
            receive: (message, nativeEvent) => {
              if (!active || !this.#started || generation !== this.#startupGeneration) return;
              if (this.#open) this.admit(message, nativeEvent);
              else if (this.#pendingInbound.length < 100) this.#pendingInbound.push({ message, event: nativeEvent });
              else this.#logger.warn('lark_inbound_startup_buffer_full');
            },
            cardAction: (event) => { if (active && this.#open && generation === this.#startupGeneration) this.admitCardAction(event); },
            reaction: (event, type, eventId) => { if (active && this.#open && generation === this.#startupGeneration) this.admitReaction(event, type, eventId); },
            disconnected: () => { if (!active) return; active = false; transport.close(); handle.notifyClosed(); },
          });
          handle.onForceClose(() => { active = false; transport.close(); });
          await transport.connect();
        });
        return;
      }
      if (!this.#options.config.encryptKey && !this.#options.config.verificationToken) {
        // encryptKey / verificationToken 都未配置时无法确认来源，只接受本机直连的回调
        this.#logger.warn(formatCompact({
          endpoint: this.#options.config.id,
          op: 'webhook',
          ok: false,
          error: 'neither encryptKey nor verificationToken configured; remote webhook callbacks are rejected',
        }));
      }
      await this.#refreshAccessToken();
      if (!this.#started || generation !== this.#startupGeneration) return;
      if (!this.#options.http) throw new Error('Lark webhook mode requires HttpHost');
      this.#routeReleases.push(...registerLarkWebhookRoutes(this.#options.http, this));
      this.#logger.debug(formatCompact({
        endpoint: this.#options.config.id,
        op: 'webhook',
        path: this.#options.config.webhookPath,
      }));
    } catch (error) {
      await this.disconnectTransport();
      this.#logger.error('Failed to connect Lark endpoint:', error);
      throw error;
    }
  }

  protected openInput(): void {
    this.#inboundEpoch += 1;
    this.#open = true;
    this.#inputOpened = true;
    for (const pending of this.#pendingInbound.splice(0)) {
      if (pending.platformName) this.admitPlatform(pending.platformName, pending.event);
      this.admit(pending.message, pending.event);
    }
  }

  protected closeInput(): void {
    this.#open = false;
    this.#inboundEpoch += 1;
  }

  protected async disconnectTransport(): Promise<void> {
    const retiring = this.#startupGeneration;
    this.#open = false;
    this.#inputOpened = false;
    this.#pendingInbound.length = 0;
    this.#cardSources.clear();
    this.#inboundEpoch += 1;
    const releases = this.#routeReleases.splice(0);
    this.#started = false;
    if (this.#startupGeneration === retiring) this.#startupGeneration = retiring + 1;
    await this.#lifecycle.stop();
    // A start that already moved the generation owns the transport and any new routes.
    if (this.#startupGeneration === retiring + 1) await this.#webApiTransport?.close();
    for (const release of releases) release();
    if (this.#startupGeneration === retiring + 1) this.#started = false;
    this.#logger.debug(formatCompact({ op: 'disconnect' }));
  }

  protected async sendPayload({ conversation, payload, locale, signal }: EndpointSendRequest): Promise<string> {
    try {
      const materialized = await createEndpointOperation({ signal }).prepare(() => this.#materializeOutboundMedia(payload, { signal }));
      const content = formatOutboundBody(materialized, locale);
      const data = await this.#request(content.replyTo
        ? `/im/v1/messages/${encodeURIComponent(content.replyTo)}/reply`
        : '/im/v1/messages', {
        method: 'POST',
        signal,
        ...(content.replyTo ? {} : { params: { receive_id_type: 'chat_id' } }),
        body: {
          ...(content.replyTo ? {} : { receive_id: conversation.id }),
          msg_type: content.msg_type,
          content: content.content,
        },
      });
      if (typeof data.code === 'number' && data.code !== 0) {
        throw new EndpointDeliveryError('platform_rejected', `Lark rejected message (code=${data.code})`, 'rejected');
      }
      if (data.code !== 0) throw new EndpointDeliveryError('delivery_unconfirmed', 'Malformed platform response', 'unknown');
      const messageId = requireMessageId(data.data?.message_id);
      if (conversation.kind === 'private' || conversation.kind === 'group') {
        this.#rememberMessageChat(messageId, { id: conversation.id, kind: conversation.kind });
      }
      if (content.msg_type === 'interactive') {
        const now = Date.now();
        for (const [id, source] of this.#cardSources) if (now - source.time > 300_000) this.#cardSources.delete(id);
        this.#cardSources.set(messageId, { conversation, time: now });
        if (this.#cardSources.size > 10_000) this.#cardSources.delete(this.#cardSources.keys().next().value!);
      }
      this.#logger.debug(formatCompact({ op: 'send', to: conversation.id,
        id: messageId,
      }));
      return messageId;
    } catch (error) {
      this.#logger.warn(formatCompact({
        op: 'lark_send_failed',
        status: error instanceof LarkRequestError ? error.status : undefined,
        platform_code: error instanceof LarkRequestError ? error.platformCode : undefined,
        outcome: error instanceof EndpointDeliveryError ? error.disposition : 'unknown',
      }));
      if (error instanceof EndpointDeliveryError) throw error;
      throw new EndpointDeliveryError('delivery_unconfirmed', 'Outbound request outcome is unknown', 'unknown', { cause: error });
    }
  }

  async recallMessage(messageId: string, { signal }: EndpointManagementRequest = {}): Promise<void> {
    if (!messageId || messageId.startsWith('outbound:')) return;
    await this.#request(`/im/v1/messages/${encodeURIComponent(messageId)}`, { method: 'DELETE', signal });
  }

  /**
   * im/v1 消息 image 段只接受 image_key：canonical MediaRef（base64/本地路径/URL）
   * 先经 /im/v1/images 物化，产物回写为 MediaRef kind=file（平台不透明引用）；
   * 上传失败阻止消息发送并保留拒绝或未知分类。
   * URL 被本机抓取策略拒绝（内网 / 非 HTTPS / 重定向到内网 / 过大）时该图换成说明文字，消息照常发出（#1250 第 46 批）。
   */
  async #materializeOutboundMedia(payload: unknown, request: EndpointManagementRequest): Promise<unknown> {
    if (!Array.isArray(payload)) return payload;
    return Promise.all(payload.map(async (item) => {
      if (typeof item === 'string' || !item || typeof item !== 'object') return item;
      const seg = item as { type?: unknown; data?: Record<string, unknown> };
      if (seg.type !== 'image') return item;
      const data = seg.data ?? {};
      const media = readOutboundImageMedia(data);
      if (!media) return item;
      let imageKey: string;
      try {
        imageKey = await this.uploadImage(media, request);
      } catch (error) {
        if (!isOutboundMediaRefused(error)) throw error;
        return { type: 'text', data: { text: outboundMediaNotice('image') } };
      }
      if (!imageKey) throw new EndpointDeliveryError('delivery_unconfirmed', 'Lark image upload returned no image key', 'unknown');
      return {
        type: 'image',
        data: { media: { kind: 'file', value: imageKey } },
      };
    }));
  }

  /** Upload must succeed before issuing a message; dropped media is never confirmed. */
  async uploadImage(media: Parameters<typeof resolveMediaBinary>[0], request: EndpointManagementRequest = {}): Promise<string> {
    const operation = createEndpointOperation(request);
    const token = await operation.prepare(() => this.#ensureAccessToken()).catch(rethrowUnreachable);
    const binary = await operation.prepare(() => resolveMediaBinary(media, {
      ...(request.signal ? { signal: request.signal } : {}),
      ...(this.#options.fetchMedia ? { fetchMedia: this.#options.fetchMedia } : {}),
    }));
    const form = buildImageUploadForm(binary);
    const response = await this.#fetch(`${this.#options.config.apiBaseUrl}/im/v1/images`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
      signal: request.signal ? AbortSignal.any([request.signal, AbortSignal.timeout(OUTBOUND_TIMEOUT_MS)]) : AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
    }).catch(rethrowUnreachable);
    const data = await response.json().catch(() => undefined) as LarkApiResponse | undefined;
    const code = typeof data?.code === 'number' && Number.isFinite(data.code) ? data.code : undefined;
    if (!response.ok) throw new LarkRequestError(response.status, code, response.status >= 400 && response.status < 500 && response.status !== 408);
    if (code !== 0) throw new LarkRequestError(response.status, code, code !== undefined);
    const key = data?.data?.image_key;
    if (typeof key !== 'string' || !key.trim()) throw new LarkRequestError(response.status, code, false);
    return key;
  }

  /**
   * Webhook messages that arrive after the route is up and before input opens are kept and
   * published once on open, together with their platform event. After close, and after stop,
   * they are dropped. A full startup queue is not acknowledged.
   */
  offerInbound(msg: LarkMessage, nativeEvent: unknown = msg, platformName?: string, epoch?: number): 'queued' | 'admitted' | 'dropped' | 'overflow' | 'stale' {
    if (epoch !== undefined && epoch !== this.#inboundEpoch) return 'stale';
    if (!this.#started) return 'dropped';
    if (this.#open) {
      if (platformName) this.admitPlatform(platformName, nativeEvent);
      this.admit(msg, nativeEvent);
      return 'admitted';
    }
    if (this.#inputOpened) return 'dropped';
    if (this.#pendingInbound.length >= 100) {
      this.#logger.warn('lark_inbound_startup_buffer_full');
      return 'overflow';
    }
    this.#pendingInbound.push({ message: msg, event: nativeEvent, ...(platformName ? { platformName } : {}) });
    return 'queued';
  }

  /** Test / internal: admit a parsed message when open (non-webhook path). */
  admit(msg: LarkMessage, nativeEvent: unknown = msg): void {
    if (!this.#open) return;
    void this.receiveInboundCallback(async () => {
      if (!this.#seen.shouldProcess(msg.message_id)) return;
      await this.#emitInbound(msg, larkInboundConversation(String(this.#options.id), msg), nativeEvent);
    }).catch((err) => this.#logger.warn(formatCompact({ op: 'lark_gateway_receive_failed',
      conversation: msg.chat_id, error: err instanceof Error ? err.message : String(err) })));
  }

  async #emitInbound(msg: LarkMessage, conversation: ConversationRef, nativeEvent: unknown): Promise<void> {
    const chatType = resolveChatType(msg.chat_id, msg.chat_type);
    if (msg.message_id && msg.chat_id) this.#rememberMessageChat(msg.message_id, { id: msg.chat_id, kind: chatType });
    const senderId = resolveSender(msg);
    // ADR 0056 §1：群主 / 群管理员 / 成员 → sender.platform.standing（飞书群无原生角色与权限位）；未知不上报。
    const role = senderId && chatType === 'group' && msg.chat_id
      ? await this.#resolveChatRole(msg.chat_id, senderId)
      : undefined;
    const mentioned = isLarkBotMentioned(msg, hasLarkPersonalMention(msg) ? await this.#botOpenId() : undefined);
    const replyToId = msg.parent_id || msg.root_id;
    const profile = msg.sender?.sender_id?.open_id ? this.#senderProfiles.peek(msg.sender.sender_id.open_id) : undefined;
    await this.publishEvent('message.receive', {
      event: nativeEvent,
      conversation,
      message: { conversation, id: generateMessageId(msg) },
      content: formatInboundContent(msg),
      ...(senderId ? { sender: {
        id: senderId,
        ...(profile?.name ? { name: profile.name } : {}),
        ...(profile?.avatar ? { avatar: profile.avatar } : {}),
        ...(role ? { platform: { standing: role } } : {}),
      } } : {}),
      endpointId: this.#options.config.id,
      ...(mentioned ? { mentioned: true } : {}),
      ...(replyToId ? { replyTo: { id: replyToId } } : {}),
      metadata: Object.freeze({
        messageType: msg.message_type,
        chatType,
      }),
    });
  }

  /**
   * 群主 / 群管理员来自 chat.get（owner_id + 管理员列表），按群缓存 60 秒。chat.get 失败时地位未知
   * （负缓存 10 秒，不报确定的 member）；未返回 owner_id（如群主是机器人应用）时只能确认管理员，
   * 其余发送者地位未知。
   */
  async #resolveChatRole(chatId: string, senderId: string): Promise<'owner' | 'admin' | 'member' | undefined> {
    if (this.#chatManagerFailures.get(chatId)) return undefined;
    const entry = await this.#chatManagers.getOrLoad(chatId, async () => {
      const info = await this.getChatInfo(chatId) as {
        owner_id?: unknown;
        user_manager_id_list?: unknown;
      } | null;
      if (!info) {
        this.#chatManagerFailures.set(chatId, true);
        return undefined;
      }
      const admins = Array.isArray(info.user_manager_id_list) ? info.user_manager_id_list.map(String) : [];
      return {
        ...(typeof info.owner_id === 'string' && info.owner_id ? { owner: info.owner_id } : {}),
        admins: new Set(admins) as ReadonlySet<string>,
      };
    }, { cacheWhen: entry => entry !== undefined });
    if (!entry) return undefined;
    if (entry.owner !== undefined && entry.owner === senderId) return 'owner';
    if (entry.admins.has(senderId)) return 'admin';
    return entry.owner !== undefined ? 'member' : undefined;
  }

  #rememberMessageChat(messageId: string, chat: { id: string; kind: 'private' | 'group' }): void {
    this.#messageChats.delete(messageId);
    this.#messageChats.set(messageId, chat);
    if (this.#messageChats.size > LARK_MESSAGE_CHAT_CACHE_LIMIT) this.#messageChats.delete(this.#messageChats.keys().next().value!);
  }

  /** The chat of a message: remembered from what this account saw or sent, else looked up (message, then chat mode). */
  async #messageChat(messageId: string): Promise<{ id: string; kind: 'private' | 'group' } | undefined> {
    const known = this.#messageChats.get(messageId);
    if (known) return known;
    try {
      const data = await this.#request(`/im/v1/messages/${encodeURIComponent(messageId)}`, { method: 'GET' });
      const item = (data.data as { items?: Array<{ chat_id?: unknown }> } | undefined)?.items?.[0];
      const chatId = typeof item?.chat_id === 'string' ? item.chat_id : undefined;
      if (!chatId) return undefined;
      const info = await this.getChatInfo(chatId) as { chat_mode?: unknown } | null;
      const mode = info?.chat_mode;
      const chat = { id: chatId, kind: mode === 'p2p' ? 'private' as const : typeof mode === 'string' ? 'group' as const : resolveChatType(chatId) };
      this.#rememberMessageChat(messageId, chat);
      return chat;
    } catch (error) {
      this.#logger.debug(formatCompact({ op: 'lark_reaction_message_lookup_failed',
        ...(error instanceof LarkRequestError ? { httpStatus: error.status, platformCode: error.platformCode } : {}) }));
      return undefined;
    }
  }

  /** `im.message.reaction.created_v1` / `deleted_v1` → a reaction notice in the message's chat. */
  admitReaction(event: LarkReactionEvent, type: LarkReactionEventType, eventId?: string): void {
    if (!this.#open || !event?.message_id) return;
    void this.receiveInboundCallback(async () => {
      if (eventId && !this.#seen.shouldProcess(`reaction:${eventId}`)) return;
      const chat = await this.#messageChat(event.message_id!);
      if (!chat || !this.#open) return;
      const appId = this.#options.config.appId;
      const actorId = event.operator_type === 'app'
        ? (event.app_id && event.app_id === appId ? (await this.#botOpenId()) ?? event.app_id : event.app_id)
        : event.user_id?.open_id ?? event.user_id?.user_id ?? event.user_id?.union_id;
      const notice = larkReactionNotice({
        event, type, chat, endpointId: this.#options.config.id,
        ...(actorId ? { actorId } : {}), ...(eventId ? { eventId } : {}),
      });
      if (notice) await this.publishEvent('notice.receive', notice);
    }).catch((error) => this.#logger.warn(formatCompact({ op: 'lark_reaction_receive_failed',
      error: error instanceof Error ? error.message : String(error) })));
  }

  /** Only correlate callbacks to a card actually sent by this endpoint. */
  admitCardAction(event: LarkCardAction): void {
    if (!this.#open) return;
    void this.receiveInboundCallback(() => this.#admitCardAction(event)).catch(() => this.#logger.warn('lark_card_action_receive_failed'));
  }

  #admitCardAction(event: LarkCardAction): void {
    if (!this.#open) return;
    const sourceId = event.context?.open_message_id ?? event.open_message_id;
    const chatId = event.context?.open_chat_id ?? event.open_chat_id;
    const sender = event.operator?.open_id ?? event.operator?.user_id;
    const payload = event.action?.value?.zhin_payload;
    if (!sourceId || !chatId || !sender || typeof payload !== 'string' || event.action?.tag !== 'button') return;
    const source = this.#cardSources.get(sourceId);
    if (!source || source.conversation.id !== chatId || Date.now() - source.time > 300_000) return;
    const dedup = `card:${event.token ?? `${sourceId}:${sender}:${payload}`}`;
    if (!this.#seen.shouldProcess(dedup)) return;
    const conversation = source.conversation;
    void this.publishEvent('message.receive', {
      event,
      conversation, message: { conversation, id: dedup }, content: '',
      segments: [{ type: 'action', data: { payload } }], sender: { id: sender }, endpointId: this.config.id,
      metadata: Object.freeze({ eventType: 'card.action.trigger', sourceMessageId: sourceId }),
    }).catch(() => this.#logger.warn('lark_card_action_receive_failed'));
  }

  admitPlatform(name: string, event: unknown): void {
    if (!this.#open) return;
    void this.receiveInboundCallback(() => this.publishPlatform(name, event)).catch((error) => {
      this.#logger.warn(formatCompact({
        op: 'lark_platform_event_failed',
        event: name,
        error: error instanceof Error ? error.message : String(error),
      }));
    });
  }

  /** Contact `users.get` by open_id (needs a contact read scope); unavailable = no name / avatar. */
  async #readSenderProfile(openId: string, signal: AbortSignal): Promise<SenderProfile | undefined> {
    const response = await this.#request(`/contact/v3/users/${encodeURIComponent(openId)}`, {
      method: 'GET',
      params: { user_id_type: 'open_id' },
      signal,
    });
    if (response.code !== 0) return undefined;
    const user = (response.data as { user?: { name?: unknown; avatar?: { avatar_72?: unknown; avatar_240?: unknown } } } | undefined)?.user;
    if (!user) return undefined;
    return {
      ...(typeof user.name === 'string' && user.name ? { name: user.name } : {}),
      ...avatarField(user.avatar?.avatar_72 ?? user.avatar?.avatar_240),
    };
  }

  async getUserInfo(
    userId: string,
    userIdType: 'open_id' | 'user_id' | 'union_id' = 'open_id',
  ): Promise<unknown> {
    try {
      const data = await this.#request(`/contact/v3/users/${userId}`, {
        method: 'GET',
        params: { user_id_type: userIdType },
      });
      return data.data?.user ?? null;
    } catch (error) {
      this.#logger.error('Failed to get user info:', error);
      return null;
    }
  }

  async getChatInfo(chatId: string): Promise<unknown> {
    try {
      const data = await this.#request(`/im/v1/chats/${chatId}`, { method: 'GET' });
      return data.data ?? null;
    } catch (error) {
      this.#logger.error('Failed to get chat info:', error);
      return null;
    }
  }

  async uploadFile(
    filePath: string,
    fileType: 'image' | 'file' | 'video' | 'audio' = 'file',
  ): Promise<string | null> {
    try {
      const token = await this.#ensureAccessToken();
      const buf = await readFile(filePath);
      const form = new FormData();
      form.append('file', new Blob([buf]), basename(filePath));
      form.append('file_type', fileType);
      const url = `${this.#options.config.apiBaseUrl}/im/v1/files`;
      const response = await this.#fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
        signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
      });
      const data = await response.json() as LarkApiResponse;
      if (data.code === 0) {
        return (data.data?.file_key as string) || null;
      }
      throw new Error(`Upload failed: ${data.msg}`);
    } catch (error) {
      this.#logger.error('Failed to upload file:', error);
      return null;
    }
  }

  async createChat(
    name: string,
    userIds: string[],
    ownerId?: string,
  ): Promise<string | null> {
    try {
      const data = await this.#request('/im/v1/chats', {
        method: 'POST',
        body: {
          name,
          user_id_list: userIds,
          ...(ownerId ? { owner_id: ownerId } : {}),
        },
      });
      if (data.code === 0) return (data.data?.chat_id as string) || null;
      throw new Error(`Failed to create chat: ${data.msg}`);
    } catch (error) {
      this.#logger.error('Failed to create chat:', error);
      return null;
    }
  }

  async updateChatInfo(
    chatId: string,
    options: { name?: string; description?: string },
  ): Promise<boolean> {
    try {
      const data = await this.#request(`/im/v1/chats/${chatId}`, {
        method: 'PUT',
        body: options,
      });
      if (data.code === 0) return true;
      throw new Error(`Failed to update chat: ${data.msg}`);
    } catch (error) {
      this.#logger.error('Failed to update chat:', error);
      return false;
    }
  }

  async addChatMembers(chatId: string, userIds: string[]): Promise<boolean> {
    try {
      const data = await this.#request(`/im/v1/chats/${chatId}/members`, {
        method: 'POST',
        body: { id_list: userIds },
      });
      if (data.code === 0) return true;
      throw new Error(`Failed to add members: ${data.msg}`);
    } catch (error) {
      this.#logger.error('Failed to add chat members:', error);
      return false;
    }
  }

  async removeChatMembers(chatId: string, userIds: string[]): Promise<boolean> {
    try {
      const data = await this.#request(`/im/v1/chats/${chatId}/members`, {
        method: 'DELETE',
        body: { id_list: userIds },
      });
      if (data.code === 0) return true;
      throw new Error(`Failed to remove members: ${data.msg}`);
    } catch (error) {
      this.#logger.error('Failed to remove chat members:', error);
      return false;
    }
  }

  async getChatMembers(chatId: string): Promise<unknown[]> {
    try {
      const data = await this.#request(`/im/v1/chats/${chatId}/members`, { method: 'GET' });
      if (data.code === 0) return (data.data?.items as unknown[]) || [];
      throw new Error(`Failed to get members: ${data.msg}`);
    } catch (error) {
      this.#logger.error('Failed to get chat members:', error);
      return [];
    }
  }

  async dissolveChat(chatId: string): Promise<boolean> {
    try {
      const data = await this.#request(`/im/v1/chats/${chatId}`, { method: 'DELETE' });
      if (data.code === 0) return true;
      throw new Error(`Failed to dissolve chat: ${data.msg}`);
    } catch (error) {
      this.#logger.error('Failed to dissolve chat:', error);
      return false;
    }
  }

  async setChatManagers(chatId: string, userIds: string[]): Promise<boolean> {
    try {
      const data = await this.#request(`/im/v1/chats/${chatId}/managers/add_managers`, {
        method: 'POST',
        body: { manager_ids: userIds },
      });
      if (data.code === 0) return true;
      throw new Error(`Failed to set managers: ${data.msg}`);
    } catch (error) {
      this.#logger.error('Failed to set chat managers:', error);
      return false;
    }
  }

  async removeChatManagers(chatId: string, userIds: string[]): Promise<boolean> {
    try {
      const data = await this.#request(`/im/v1/chats/${chatId}/managers/delete_managers`, {
        method: 'POST',
        body: { manager_ids: userIds },
      });
      if (data.code === 0) return true;
      throw new Error(`Failed to remove managers: ${data.msg}`);
    } catch (error) {
      this.#logger.error('Failed to remove chat managers:', error);
      return false;
    }
  }

  /** 拉取分页列表（items + has_more/page_token）；code!==0 时抛错交由 RPC 层透出。 */
  async #listAllPages(
    path: string,
    { params = {}, signal }: EndpointManagementRequest & { readonly params?: Record<string, string | number> } = {},
  ): Promise<Record<string, unknown>[]> {
    const items: Record<string, unknown>[] = [];
    let pageToken = '';
    do {
      const data = await this.#request(path, {
        method: 'GET',
        signal,
        params: {
          ...params,
          page_size: 100,
          ...(pageToken ? { page_token: pageToken } : {}),
        },
      });
      if (data.code !== 0) {
        throw new Error(`Lark API ${path} failed: ${data.msg ?? 'unknown'} (${data.code})`);
      }
      const page = data.data ?? {};
      if (Array.isArray(page.items)) {
        for (const item of page.items) {
          if (item !== null && typeof item === 'object') {
            items.push(item as Record<string, unknown>);
          }
        }
      }
      pageToken = page.has_more === true && typeof page.page_token === 'string'
        ? page.page_token
        : '';
    } while (pageToken);
    return items;
  }

  async #request(
    path: string,
    options: {
      method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
      params?: Record<string, string | number>;
      body?: Record<string, unknown>;
      signal?: AbortSignal;
    } = {},
  ): Promise<LarkApiResponse> {
    const operation = createEndpointOperation(options);
    // TokenManager refresh is shared by the account; cancel this waiter, not that shared refresh.
    const token = await operation.prepare(() => this.#ensureAccessToken()).catch(rethrowUnreachable);
    const { method = 'GET', params = {}, body } = options;
    const urlParams = new URLSearchParams(
      Object.fromEntries(
        Object.entries(params).map(([key, value]) => [key, String(value)]),
      ),
    );
    const query = urlParams.toString();
    const url = `${this.#options.config.apiBaseUrl}${path}${query ? `?${query}` : ''}`;
    const response = await this.#fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        Authorization: `Bearer ${token}`,
      },
      body: body && method !== 'GET' ? JSON.stringify(body) : undefined,
      signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(OUTBOUND_TIMEOUT_MS)]) : AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
    }).catch(rethrowUnreachable);
    const data = await response.json().catch(() => undefined) as LarkApiResponse | undefined;
    const platformCode = typeof data?.code === 'number' && Number.isFinite(data.code) ? data.code : undefined;
    if (!response.ok) {
      const rejected = response.status >= 400 && response.status < 500 && response.status !== 408;
      throw new LarkRequestError(response.status, platformCode, rejected);
    }
    if (platformCode === undefined) throw new LarkRequestError(response.status, undefined, false);
    if (platformCode !== 0) throw new LarkRequestError(response.status, platformCode, true);
    return data!;
  }

  /**
   * The bot's own open_id (`/bot/v3/info`), so an @ of someone else in a group is not taken as an @ of the
   * bot. Looked up once and cached; a failed lookup is logged, retried after {@link BOT_OPEN_ID_RETRY_MS} and
   * the message falls back to the old rule (any personal @) meanwhile.
   */
  #botOpenIdValue: string | undefined;
  #botOpenIdLookup: Promise<string | undefined> | undefined;
  #botOpenIdFailedAt = 0;
  async #botOpenId(): Promise<string | undefined> {
    if (this.#botOpenIdValue) return this.#botOpenIdValue;
    if (Date.now() - this.#botOpenIdFailedAt < BOT_OPEN_ID_RETRY_MS) return undefined;
    this.#botOpenIdLookup ??= this.#request('/bot/v3/info', { method: 'GET', signal: AbortSignal.timeout(BOT_OPEN_ID_TIMEOUT_MS) })
      .then((data) => {
        const bot = data.bot as { open_id?: unknown } | undefined;
        if (typeof bot?.open_id === 'string' && bot.open_id) return (this.#botOpenIdValue = bot.open_id);
        this.#botOpenIdFailedAt = Date.now();
        this.#logger.warn(formatCompact({ op: 'lark_bot_open_id_lookup_failed', reason: 'no_open_id' }));
        return undefined;
      }, (error: unknown) => {
        this.#botOpenIdFailedAt = Date.now();
        // Status, platform code or error name only: a missing bot permission or a timeout is visible.
        this.#logger.warn(formatCompact({ op: 'lark_bot_open_id_lookup_failed',
          ...(error instanceof LarkRequestError ? { httpStatus: error.status, platformCode: error.platformCode }
            : { error: error instanceof Error ? error.name : 'unknown' }) }));
        return undefined;
      })
      .finally(() => { this.#botOpenIdLookup = undefined; });
    return this.#botOpenIdLookup;
  }

  async #ensureAccessToken(): Promise<string> {
    const token = await this.tokenManager.getTenantAccessToken();
    if (typeof token !== 'string' || !token) throw new Error('Lark SDK returned no tenant token');
    return token;
  }
  async #refreshAccessToken(): Promise<void> { await this.#ensureAccessToken(); }

}

/** Any other failure keeps its own evidence; the request may have left this host. */
function rethrowUnreachable(error: unknown): never { throw endpointUnreachableError(error) ?? error; }

function requireMessageId(value: unknown): string {
  if (typeof value === 'string' && value.trim().length > 0) return value;
  throw new EndpointDeliveryError('delivery_unconfirmed', 'Platform did not return a real message ID', 'unknown');
}

/** Carries only safe numerical diagnostics, never response bodies or credentials. */
class LarkRequestError extends EndpointDeliveryError {
  readonly status: number;
  readonly platformCode: number | undefined;
  constructor(status: number, platformCode: number | undefined, rejected: boolean) {
    super(rejected ? 'platform_rejected' : 'delivery_unconfirmed',
      `Lark request failed (status=${status}${platformCode === undefined ? '' : `, code=${platformCode}`})`,
      rejected ? 'rejected' : 'unknown');
    this.status = status;
    this.platformCode = platformCode;
  }
}

export type LarkClientEventMap = Record<string, import('./protocol.js').LarkEventBody>;
