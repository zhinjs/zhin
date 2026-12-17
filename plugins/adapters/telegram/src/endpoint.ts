import { TelegramClient, type TelegramFetch } from './telegram-client.js';
import { createTelegramStreaming } from './streaming.js';
import { TelegramOwnReactions, telegramReactionNotices, toTelegramReactionEmoji, type TelegramMessageReactionUpdated } from './reaction.js';
import {
  createEndpointSpecification, endpointSpec, type Endpoint, type EndpointSpecification, createEndpointLifecycle,
  type EndpointLifecycle, type EndpointContentPort, type EndpointContentResolveContext,
  type EndpointControl, type EndpointHandoff, type EndpointManagement, type EndpointSendRequest, type EndpointTransportState,
  InboundDeduper, TtlLookupCache,
} from 'zhin.js/adapter';
/**
 * TelegramEndpoint — lifecycle, outbound, admit, Bot API helpers for agent tools.
 */
import { readFile } from 'node:fs/promises';
import type { HttpHost, HttpRouteRegistration } from '@zhin.js/host-http';
import {
  EndpointDeliveryError,
  type ConversationRef,
  type ConversationReference,
  type ConversationResolution,
  type MessageRef,
  type PlatformStanding,
} from '@zhin.js/im-contract';
import { formatCompact, getAdapterLogger } from '@zhin.js/logger';
import type { CapabilityId } from 'zhin.js';
import { runTelegramPollLoop } from './polling.js';
import { TelegramApiError } from './api-error.js';
export { TelegramApiError } from './api-error.js';
import { telegramChatMemberStanding } from './platform-permit.js';
import {
  buildWebhookUrl,
  formatCallbackContent,
  isTelegramRelayedMessage,
  formatCallbackSegments,
  formatInboundContent,
  formatInboundSegments,
  formatOutboundPlan,
  resolveTelegramChannelType,
  senderDisplayName,
  telegramInboundConversation,
  type ResolvedTelegramConfig,
  type TelegramCallbackQuery,
  type TelegramChatMember,
  type TelegramChatMemberUpdated,
  type TelegramMessage,
  type TelegramOutboundUpload,
  type TelegramUpdate,
} from './protocol.js';
import { registerTelegramWebhookRoutes } from './webhook.js';
import { createTelegramSelfProfile } from './self-profile.js';

const CHAT_MEMBER_CACHE_TTL_MS = 60_000;
const CHAT_MEMBER_CACHE_MAX = 2_000;
/** A failed `getChatMember` is not retried for every message of a busy chat (unknown standing meanwhile). */
const CHAT_MEMBER_FAILURE_TTL_MS = 10_000;
const ADMITTED_UPDATE_LIMIT = 2_048;
const INFLIGHT_UPDATE_LIMIT = 256;

/** ADR 0056 §1 normalized standing of one chat member (cached per chat + user). */
type ChatMemberPermit = PlatformStanding;

/** One admitted platform message and its original framework lifetime. */
interface TelegramMessageAdmission {
  readonly message: TelegramMessage;
  readonly conversation: ConversationRef;
  readonly signal: AbortSignal;
  readonly event?: unknown;
}

export interface TelegramEndpointOptions {
  readonly id: CapabilityId;
  readonly config: ResolvedTelegramConfig;
  readonly http?: HttpHost;
  readonly fetch?: TelegramFetch;
  /** Internal transport deadline override; long polling always allows its server timeout. */
  readonly requestTimeoutMs?: number;
}

export { TelegramClient, type TelegramClientApi, type TelegramFetch } from './telegram-client.js';

/**
 * Telegram Bot API 无列表类接口（无 getMyChats/getChatMembers），
 * 仅 getChat/getChatMember 按已知 id 单查，不构成列表能力；
 * 因此本 endpoint 的 EndpointManagement 只有 `inspectSelfStanding`（ADR 0056 §1：getChatMember bot），
 * Console 社交面 RPC 对该平台保持未接线。
 */
export class TelegramEndpoint extends TelegramClient implements Endpoint {
  readonly [endpointSpec]: EndpointSpecification;
  readonly #logger!: ReturnType<typeof getAdapterLogger>;

  readonly #options: TelegramEndpointOptions;
  #pollAbort?: AbortController;
  #pollPromise?: Promise<void>;
  readonly #lifecycle: EndpointLifecycle;
  #open = false;
  #admission?: AbortController;
  #executionSignal?: AbortSignal;
  #updateOffset = 0;
  #pollingHealthy = true;
  readonly #admittedUpdates = new InboundDeduper({ maxEntries: ADMITTED_UPDATE_LIMIT });
  readonly #inflightUpdates = new Map<number, Promise<void>>();
  #botUserId?: number;
  /** The Bot's one reaction per message (Telegram does not report the Bot's own changes back). */
  readonly #ownReactions = new TelegramOwnReactions();
  #ownReactionSeq = 0;
  #botUsername?: string;
  #botName?: string;
  readonly #chatMemberCache = new TtlLookupCache<string, ChatMemberPermit>({
    ttlMs: CHAT_MEMBER_CACHE_TTL_MS,
    maxEntries: CHAT_MEMBER_CACHE_MAX,
  });
  /** Recently failed lookups (negative cache): the standing stays unknown until it expires. */
  readonly #chatMemberFailures = new TtlLookupCache<string, true>({
    ttlMs: CHAT_MEMBER_FAILURE_TTL_MS,
    maxEntries: CHAT_MEMBER_CACHE_MAX,
  });
  /** Concurrent messages from one sender share one `getChatMember` call. */
  readonly #chatMemberInflight = new Map<string, { promise?: Promise<ChatMemberPermit | undefined> }>();
  readonly #management: EndpointManagement = Object.freeze<EndpointManagement>({
    // ADR 0056 §1: the Bot's own standing (`bot:*` permits); the framework caches per conversation.
    inspectSelfStanding: async ({ conversation, signal }) => {
      if (conversation.kind === 'private' || !this.#botUserId) return undefined;
      const member = await this.callApi<TelegramChatMember>('getChatMember', {
        chat_id: Number(conversation.id), user_id: this.#botUserId,
      }, signal);
      return telegramChatMemberStanding(member);
    },
  });
  readonly #control: EndpointControl = Object.freeze<EndpointControl>({
    recall: ({ message, signal }) => this.recallMessage(message, signal),
    // A Bot holds at most one reaction per message: setting one replaces the previous one.
    addReaction: async ({ message, emoji, signal }) => {
      if (!message.id || message.id.startsWith('telegram-')) return null;
      const reaction = toTelegramReactionEmoji(emoji);
      await this.callApi('setMessageReaction', {
        chat_id: message.conversation.id,
        message_id: Number(message.id),
        reaction: [{ type: 'emoji', emoji: reaction }],
      }, signal);
      const replaced = this.#ownReactions.set(message.conversation.id, message.id, reaction);
      if (replaced && replaced !== reaction) await this.#emitOwnReactionRemoved(message, replaced);
      return reaction;
    },
    removeReaction: async ({ message, signal }) => {
      if (!message.id || message.id.startsWith('telegram-')) return;
      await this.callApi('setMessageReaction', {
        chat_id: message.conversation.id,
        message_id: Number(message.id),
        reaction: [],
      }, signal);
      // `reaction: []` clears whatever the Bot holds there, which may be a later reaction than the
      // one asked for (activity feedback taking back its marker after a Console reaction replaced it).
      const cleared = this.#ownReactions.take(message.conversation.id, message.id);
      if (cleared) await this.#emitOwnReactionRemoved(message, cleared);
    },
  });
  readonly #content: EndpointContentPort = Object.freeze({
    resolve: (reference: ConversationReference, context: EndpointContentResolveContext) => this.#resolveContent(reference, context.signal),
  });

  constructor(options: TelegramEndpointOptions) {
    super(options);
    this.#logger = getAdapterLogger('telegram', options.config.id);
    this.#lifecycle = createEndpointLifecycle({ name: options.config.id, reconnect: false });
    this.#options = options;
    const hooks: Parameters<typeof createEndpointSpecification>[1] = {
      start: signal => this.#startFramework(signal), open: () => this.#openFramework(), close: () => this.#closeFramework(),
      stop: () => this.#stopFramework(), send: request => this.#sendFramework(request),
      get name() { return options.config.id; },
      control: this.#control, content: this.#content, management: this.#management,
      streaming: options.config.streaming !== false ? createTelegramStreaming(() => this, options.config.streamingIntervalMs) : undefined,
      profile: createTelegramSelfProfile({ client: this,
        current: () => this.#botName === undefined ? {} : { nickname: this.#botName },
        nicknameChanged: nickname => { this.#botName = nickname; },
      }),
    };
    Object.defineProperty(hooks, 'transportState', { get: () => this.#transportState, enumerable: true });
    this[endpointSpec] = createEndpointSpecification(this, hooks);
  }

  /** Used by webhook handler. */
  get isOpen(): boolean {
    return this.#open;
  }

  get #transportState(): EndpointTransportState {
    const state = this.#lifecycle.state;
    return state === 'open' && this.#options.config.mode === 'polling' && !this.#pollingHealthy
      ? 'reconnecting' : state;
  }

  setPollingHealthy(healthy: boolean): void {
    this.#pollingHealthy = healthy;
  }

  get config(): ResolvedTelegramConfig {
    return this.#options.config;
  }

  get allowedUpdates(): readonly string[] {
    return this.#options.config.allowedUpdates;
  }

  getUpdateOffset(): number {
    return this.#updateOffset;
  }

  setUpdateOffset(offset: number): void {
    this.#updateOffset = offset;
  }

  async #startFramework(signal: AbortSignal): Promise<void> {
    this.#executionSignal = signal;
    this.restartRequests();
    await this.#lifecycle.start(async (handle) => {
      const abort = new AbortController();
      const routes: HttpRouteRegistration[] = [];
      this.#pollAbort = abort;
      this.requestSignal = AbortSignal.any([abort.signal, signal]);
      const cleanup = () => {
        abort.abort();
        for (const release of routes.splice(0)) release();
        if (this.#pollAbort === abort) {
          this.#botUserId = undefined;
          this.#botUsername = undefined;
        }
      };
      handle.onForceClose(cleanup);
      try {
        const me = await this.callApi<{ id?: number; username?: string; first_name?: string }>('getMe', {}, abort.signal);
        if (abort.signal.aborted) return;
        this.#botUserId = me.id;
        this.#botUsername = me.username;
        this.#botName = me.first_name;
        if (me.id) this[endpointSpec].reportSelfUserId(String(me.id));

        if (this.#options.config.mode === 'webhook') {
          if (!this.#options.http) {
            throw new TypeError('Telegram webhook mode requires httpHostToken');
          }
          routes.push(...registerTelegramWebhookRoutes(this.#options.http, this));
          const webhook = this.#options.config.webhook!;
          if (!webhook.secretToken) {
            // 未配 secretToken 时 webhook 无鉴权：任何人知道 path 即可注入假 update。
            this.#logger.warn(formatCompact({
              op: 'webhook_no_secret',
              endpoint: this.#options.config.id,
              path: webhook.path,
              hint: 'set webhook.secretToken to authenticate Telegram callbacks',
            }));
          }
          const url = buildWebhookUrl(webhook);
          await this.callApi('setWebhook', {
            url,
            allowed_updates: this.#options.config.allowedUpdates,
            ...(webhook.secretToken ? { secret_token: webhook.secretToken } : {}),
          }, abort.signal);
          if (abort.signal.aborted) return;
          this.#logger.info(formatCompact({
            op: 'connect',
            endpoint: this.#options.config.id,
            mode: 'webhook',
            path: webhook.path,
            username: me.username,
          }));
          return;
        }

        await this.callApi('deleteWebhook', { drop_pending_updates: false }, abort.signal);
        if (abort.signal.aborted) return;
        this.#pollPromise = runTelegramPollLoop(this, abort.signal);
        this.#logger.info(formatCompact({
          op: 'connect',
          endpoint: this.#options.config.id,
          mode: 'polling',
          username: me.username,
        }));
      } catch (error) {
        const cancelled = abort.signal.aborted;
        cleanup();
        if (cancelled) return;
        this.#logger.error('Failed to connect Telegram bot:', error);
        throw error;
      }
    });
  }

  #openFramework(): void {
    if (this.#open) return;
    this.#admission = new AbortController();
    this.#chatMemberCache.clear();
    this.#open = true;
  }

  #closeFramework(): void {
    this.#open = false;
    this.#chatMemberCache.clear();
  }

  async #stopFramework(): Promise<void> {
    this.#admission?.abort();
    this.#closeFramework();
    this.cancelRequests();
    const polling = this.#pollPromise;
    this.#pollPromise = undefined;
    await this.#lifecycle.stop();
    try {
      await polling;
    } catch {
      /* poll loop exit */
    }
    this.#logger.debug(formatCompact({ op: 'disconnect' }));
  }

  async #sendFramework({ conversation, payload, signal }: EndpointSendRequest): Promise<string> {
    let lastId = '';
    let completedActions = 0;
    try {
      const plan = formatOutboundPlan(conversation.id, payload);
      for (const action of plan.actions) {
        signal?.throwIfAborted();
        const form = await this.#buildUploadForm(action.params, plan.uploads, signal);
        signal?.throwIfAborted();
        const result = form
          ? await this.callApiForm<{ message_id?: number }>(action.method, form, signal)
          : await this.callApi<{ message_id?: number }>(action.method, action.params, signal);
        if (!result || !Number.isSafeInteger(result.message_id) || result.message_id! <= 0) {
          throw new EndpointDeliveryError('delivery_unconfirmed',
            `Telegram API ${action.method} returned no valid message_id; delivery is unconfirmed`, 'unknown');
        }
        lastId = String(result.message_id);
        completedActions += 1;
      }
      if (!lastId) throw new EndpointDeliveryError('empty_message', 'Telegram message contains no sendable actions', 'not_sent');
      return lastId;
    } catch (error) {
      if (completedActions > 0) {
        throw new EndpointDeliveryError('partial_delivery',
          `Telegram message failed after ${completedActions} confirmed action(s); complete delivery is unconfirmed`,
          'unknown', { cause: error });
      }
      if (error instanceof EndpointDeliveryError) throw error;
      throw new EndpointDeliveryError('invalid_payload', 'Telegram message could not be prepared', 'not_sent', { cause: error });
    }
  }

  async recallMessage(message: MessageRef, signal?: AbortSignal): Promise<void> {
    if (!message.id || message.id.startsWith('telegram-')) return;
    await this.callApi('deleteMessage', {
      chat_id: message.conversation.id,
      message_id: Number(message.id),
    }, signal);
  }

  async #resolveContent(
    reference: Parameters<EndpointContentPort['resolve']>[0],
    signal: AbortSignal,
  ): Promise<ConversationResolution> {
    if (reference.kind !== 'media') {
      return Object.freeze({ status: 'unsupported', code: 'telegram_message_lookup_unavailable' });
    }
    if (reference.media.kind !== 'file') {
      return Object.freeze({ status: 'resolved', reference, value: reference.media });
    }
    try {
      signal.throwIfAborted();
      const file = await this.callApi<{ file_path?: string; file_size?: number }>('getFile', {
        file_id: reference.media.value,
      }, signal);
      if (!file.file_path) return Object.freeze({ status: 'not_found', code: 'telegram_file_not_found' });
      if ((file.file_size ?? 0) > 26_214_400) return Object.freeze({ status: 'forbidden', code: 'media_size_limit' });
      return await this.withRequestDeadline<ConversationResolution>({ method: 'downloadFile', run: async (downloadSignal) => {
        const response = await this.fetchTransport(
          `${this.#options.config.apiBaseUrl}/file/bot${this.#options.config.token}/${file.file_path}`,
          { signal: downloadSignal },
        );
        if (!response.ok) return Object.freeze({ status: 'failed', code: 'telegram_file_download_failed' });
        if (!response.arrayBuffer) return Object.freeze({ status: 'failed', code: 'telegram_binary_transport_unavailable' });
        const bytes = Buffer.from(await response.arrayBuffer());
        if (bytes.byteLength > 26_214_400) return Object.freeze({ status: 'forbidden', code: 'media_size_limit' });
        return Object.freeze({
          status: 'resolved',
          reference,
          value: Object.freeze({
            kind: 'base64',
            value: bytes.toString('base64'),
            ...(response.headers?.get('content-type')?.split(';')[0] || reference.media.mime_type
              ? { mime_type: response.headers?.get('content-type')?.split(';')[0] ?? reference.media.mime_type }
              : {}),
            ...(reference.media.file_name ? { file_name: reference.media.file_name } : {}),
            size: bytes.byteLength,
          }),
        });
      }, signal });
    } catch {
      if (signal.aborted) return Object.freeze({ status: 'expired', code: 'turn_aborted' });
      return Object.freeze({ status: 'failed', code: 'telegram_file_resolution_failed', message: 'Telegram file resolution failed' });
    }
  }

  /**
   * 含 `attach://` 占位的媒体参数 → multipart/form-data：
   * 标量参数原样、对象参数 JSON 序列化、attach 占位替换为文件 part
   * （base64 直接解码，本地路径读盘）。无上传时返回 undefined（走 JSON 调用）。
   */
  async #buildUploadForm(
    params: Record<string, unknown>,
    uploads: readonly TelegramOutboundUpload[],
    signal?: AbortSignal,
  ): Promise<FormData | undefined> {
    const values = Object.values(params);
    if (!values.some((v) => typeof v === 'string' && v.startsWith('attach://'))) return undefined;
    const form = new FormData();
    for (const [key, value] of Object.entries(params)) {
      if (value == null) continue;
      if (typeof value === 'string' && value.startsWith('attach://')) {
        const upload = uploads.find((item) => `attach://${item.attachName}` === value);
        if (!upload) throw new Error(`Telegram upload 未登记: ${value}`);
        const data = upload.source.kind === 'base64'
          ? Buffer.from(upload.source.data, 'base64')
          : await readFile(upload.source.path, { signal });
        form.append(
          key,
          new Blob([data], upload.mimeType ? { type: upload.mimeType } : undefined),
          upload.filename,
        );
        continue;
      }
      form.append(key, typeof value === 'object' ? JSON.stringify(value) : String(value));
    }
    return form;
  }

  /** Test / internal: admit a message when open. */
  admit(msg: TelegramMessage): void {
    void this[endpointSpec].events.run(() => {
      if (!this.#admission) return;
      const conversation = telegramInboundConversation(String(this.#options.id), msg.chat);
      return this.#admitWithSenderRole({ message: msg, conversation, signal: AbortSignal.any([this.#admission.signal, this.#executionSignal!]) }).catch((err) => {
        this.#logger.warn(formatCompact({
          op: 'telegram_gateway_receive_failed',
          target: `${conversation.kind}:${conversation.id}`,
          error: err instanceof Error ? err.message : String(err),
        }));
      });
    }).catch(() => this.#logger.debug('Inbound callback was not admitted'));
  }

  /**
   * Resolves once the Runtime holds the message, not after its dispatch (#1250 adapter-inbound-deadlock):
   * the dispatch may be an Agent turn waiting for this chat's next update, e.g. an inline-button press.
   */
  async #admitWithSenderRole({ message: msg, conversation, signal, event = msg }: TelegramMessageAdmission): Promise<void> {
    const permit = await this.#resolveGroupSenderPermit(msg, signal);
    signal.throwIfAborted();
    // 新 Runtime Message.content 为纯文本：@ 本机只能经 metadata 传递
    const mentioned = this.#isBotMentioned(msg);
    this.#reportDispatch(`${conversation.kind}:${conversation.id}`, await this[endpointSpec].events.handoff('message.receive', {
      event,
      ...(typeof msg.date === 'number' ? { platformSentAt: msg.date * 1_000 } : {}),
      conversation,
      message: { conversation, id: String(msg.message_id) },
      content: formatInboundContent(msg),
      segments: formatInboundSegments(msg),
      sender: {
        id: String(msg.from?.id ?? ''),
        name: senderDisplayName(msg.from) || undefined,
        ...(permit ? { platform: permit } : {}),
      },
      endpointId: this.#options.config.id,
      ...(mentioned ? { mentioned: true } : {}),
      ...(msg.reply_to_message?.message_id != null ? { replyTo: { id: String(msg.reply_to_message.message_id) } } : {}),
      // ADR 0067 D8: forwards, inline-bot results and cross-chat quotes are not the sender's own text.
      ...(isTelegramRelayedMessage(msg) ? { forwarded: true } : {}),
      metadata: Object.freeze({
        channelType: resolveTelegramChannelType(msg.chat.type),
        chatType: msg.chat.type,
        userId: msg.from?.id,
        date: msg.date,
        // The bot's own handle (getMe), so `/command@<bot>` can be told apart from another bot's command.
        ...(this.#botUsername ? { botUsername: this.#botUsername } : {}),
      }),
    }));
  }

  /** A dispatch that failed after its hand-over is not retried (the update is acknowledged); keep it in the log. */
  #reportDispatch(target: string, handoff: EndpointHandoff): void {
    void handoff.dispatched.catch((err: unknown) => {
      this.#logger.warn(formatCompact({
        op: 'telegram_dispatch_failed',
        target,
        error: err instanceof Error ? err.message : String(err),
      }));
    });
  }

  /** entities / caption_entities 里 mention 文本命中 bot username（getMe 缓存），或 text_mention 指向 bot 用户。 */
  #isBotMentioned(msg: TelegramMessage): boolean {
    const sources: Array<{ readonly text: string; readonly entities: readonly import('./protocol.js').TelegramMessageEntity[] | undefined }> = [
      { text: msg.text ?? '', entities: msg.entities },
      { text: msg.caption ?? '', entities: msg.caption_entities },
    ];
    for (const { text, entities } of sources) {
      if (!entities?.length) continue;
      for (const entity of entities) {
        if (entity.type === 'text_mention') {
          if (this.#botUserId != null && entity.user?.id === this.#botUserId) return true;
          continue;
        }
        if (entity.type !== 'mention' || !this.#botUsername) continue;
        const slice = text.slice(entity.offset, entity.offset + entity.length);
        if (slice.toLowerCase() === `@${this.#botUsername.toLowerCase()}`) return true;
      }
    }
    return false;
  }

  /**
   * 群消息 sender role 解析：getChatMember + 60s 缓存；并发查询合并为一次调用，失败负缓存 10s，
   * `chat_member` / `my_chat_member` 更新时以新状态覆盖缓存。
   */
  async #resolveGroupSenderPermit(msg: TelegramMessage, signal: AbortSignal): Promise<ChatMemberPermit | undefined> {
    if (msg.chat.type === 'private' || !msg.from?.id) return undefined;
    const chatId = Number(msg.chat.id);
    const userId = msg.from.id;
    const key = `${chatId}:${userId}`;
    const cached = this.#chatMemberCache.get(key);
    if (cached) return cached;
    if (this.#chatMemberFailures.get(key)) return undefined;
    let task = this.#chatMemberInflight.get(key)?.promise;
    if (!task) {
      const lookup: { promise?: Promise<ChatMemberPermit | undefined> } = {};
      task = (async () => {
        await undefined; // registered in #chatMemberInflight before the body runs
        try {
          const member = await this.callApi<TelegramChatMember>('getChatMember', {
            chat_id: chatId,
            user_id: userId,
          }, signal);
          if (signal.aborted) return undefined;
          const entry: ChatMemberPermit = telegramChatMemberStanding(member);
          // Invalidated (chat_member update) while in flight: do not store the older answer.
          if (this.#chatMemberInflight.get(key) === lookup) this.#chatMemberCache.set(key, entry);
          return entry;
        } catch {
          // 保守拒绝：无角色快照；取消不算失败
          if (!signal.aborted && this.#chatMemberInflight.get(key) === lookup) this.#chatMemberFailures.set(key, true);
          return undefined;
        } finally {
          if (this.#chatMemberInflight.get(key) === lookup) this.#chatMemberInflight.delete(key);
        }
      })();
      lookup.promise = task;
      this.#chatMemberInflight.set(key, lookup);
    }
    const entry = await task;
    return signal.aborted ? undefined : entry;
  }

  /** `chat_member` / `my_chat_member`: the update carries the new status, so it replaces the cached one. */
  #applyChatMemberUpdate(update: TelegramChatMemberUpdated | undefined): void {
    const userId = update?.new_chat_member?.user?.id;
    if (!update?.chat || userId == null) return;
    const key = `${Number(update.chat.id)}:${userId}`;
    this.#chatMemberInflight.delete(key);
    this.#chatMemberFailures.delete(key);
    this.#chatMemberCache.set(key, telegramChatMemberStanding(update.new_chat_member));
  }

  /** Test / internal: admit a callback query when open. */
  admitCallback(query: TelegramCallbackQuery): void {
    void this[endpointSpec].events.run(() => {
      return this.#admitCallback(query).catch((err) => {
        this.#logger.warn(formatCompact({
          op: 'telegram_gateway_receive_failed',
          error: err instanceof Error ? err.message : String(err),
        }));
      });
    }).catch(() => this.#logger.debug('Inbound callback was not admitted'));
  }

  async #admitCallback(query: TelegramCallbackQuery, event: unknown = query): Promise<void> {
    const endpointKey = String(this.#options.id);
    const msg = query.message;
    // 无挂载消息的 callback（如 inline 模式）退化为 sender 私聊会话
    const conversation = msg
      ? telegramInboundConversation(endpointKey, msg.chat)
      : telegramInboundConversation(endpointKey, { id: query.from.id, type: 'private' });
    this.#reportDispatch(`${conversation.kind}:${conversation.id}`, await this[endpointSpec].events.handoff('message.receive', {
      event,
      conversation,
      message: { conversation, id: query.id },
      content: formatCallbackContent(query),
      segments: formatCallbackSegments(query),
      sender: { id: String(query.from?.id ?? ''), name: senderDisplayName(query.from) || undefined },
      endpointId: this.#options.config.id,
      metadata: Object.freeze({
        eventType: 'callback_query',
        payload: query.data,
        sourceMessageId: msg ? String(msg.message_id) : undefined,
      }),
    }));
  }

  /**
   * Used by webhook / polling handlers. Settles once the update was handed to the Runtime (#1250
   * adapter-inbound-deadlock), so the offset / webhook ACK advances then and the next update is fetched
   * while this one's dispatch — possibly an Agent turn waiting for that very update — runs on.
   */
  async handleUpdate(update: TelegramUpdate): Promise<void> {
    return this[endpointSpec].events.admit(async () => {
      if (!this.#admission) throw new Error('Telegram endpoint is not accepting updates');
      if (!Number.isSafeInteger(update.update_id) || update.update_id < 0) {
        throw new TypeError('Telegram update_id must be a non-negative safe integer');
      }
      const updateKey = String(update.update_id);
      if (this.#admittedUpdates.has(updateKey)) return;
      const pending = this.#inflightUpdates.get(update.update_id);
      if (pending) return pending;
      if (this.#inflightUpdates.size >= INFLIGHT_UPDATE_LIMIT) {
        throw new Error('Telegram update admission capacity exhausted');
      }
      const admission = this.#admission;
      const receiving = (async () => {
        // Once canonical dispatch enters Core, its generation lease drains the work.
        // Closing the transport cannot turn successful business processing into a retry.
        await this.#receiveUpdate(update, AbortSignal.any([admission.signal, this.#executionSignal!]));
        this.#admittedUpdates.shouldProcess(updateKey);
      })();
      this.#inflightUpdates.set(update.update_id, receiving);
      try {
        await receiving;
      } finally {
        this.#inflightUpdates.delete(update.update_id);
      }
    });
  }

  /**
   * Telegram sends no `message_reaction` for the Bot's own changes, and a Bot holds one reaction per
   * message: report a reaction the Bot no longer holds (replaced or cleared) as taken back, so the
   * Console count matches the platform. `self_id` lets the host map the Bot's id to this account.
   */
  async #emitOwnReactionRemoved(
    message: { readonly id: string; readonly conversation: { readonly id: string; readonly kind: string } },
    held: string,
  ): Promise<void> {
    if (!this.#botUserId) return;
    const kind = message.conversation.kind;
    const update: TelegramMessageReactionUpdated & { readonly self_id: string } = {
      chat: { id: Number(message.conversation.id), type: kind === 'private' ? 'private' : kind === 'channel' ? 'channel' : 'supergroup' },
      message_id: Number(message.id),
      user: { id: this.#botUserId, is_bot: true, first_name: '' },
      date: Math.floor(Date.now() / 1000),
      old_reaction: [{ type: 'emoji', emoji: held }],
      new_reaction: [],
      self_id: String(this.#botUserId),
    };
    const notices = telegramReactionNotices(update, {
      endpointId: this.#options.config.id,
      // Negative ids never collide with platform update ids.
      updateId: -(Date.now() * 100 + (++this.#ownReactionSeq % 100)),
      sceneType: kind === 'private' ? 'friend' : kind === 'channel' ? 'channel' : 'group',
    });
    for (const notice of notices) {
      await this[endpointSpec].events.emit('notice.receive', notice).catch((error: unknown) => {
        this.#logger.warn(formatCompact({
          op: 'telegram_reaction_failed',
          error: error instanceof Error ? error.message : String(error),
        }));
      });
    }
  }

  async #receiveReaction(reaction: TelegramMessageReactionUpdated, updateId: number): Promise<void> {
    if (!reaction.chat || !Number.isSafeInteger(reaction.message_id)) return;
    const kind = resolveTelegramChannelType(reaction.chat.type);
    const notices = telegramReactionNotices(reaction, {
      endpointId: this.#options.config.id,
      updateId,
      sceneType: kind === 'private' ? 'friend' : kind,
    });
    for (const notice of notices) {
      await this[endpointSpec].events.emit('notice.receive', notice).catch((error: unknown) => {
        this.#logger.warn(formatCompact({
          op: 'telegram_reaction_failed',
          error: error instanceof Error ? error.message : String(error),
        }));
      });
    }
  }

  async #receiveUpdate(update: TelegramUpdate, signal: AbortSignal): Promise<void> {
    const eventName = update.message
      ? 'message'
      : update.callback_query
        ? 'callback_query'
        : 'update';
    if (update.message || update.callback_query) {
      await this[endpointSpec].events.platform(eventName, update);
    } else {
      this.#applyChatMemberUpdate(update.chat_member);
      this.#applyChatMemberUpdate(update.my_chat_member);
      await this[endpointSpec].events.emitAccepted('platform.receive', Object.freeze({ name: eventName, event: update }));
      if (update.message_reaction) await this.#receiveReaction(update.message_reaction, update.update_id);
      return;
    }
    signal.throwIfAborted();
    if (update.message) {
      const conversation = telegramInboundConversation(String(this.#options.id), update.message.chat);
      await this.#admitWithSenderRole({ message: update.message, conversation, signal, event: update });
      return;
    }
    if (update.callback_query) {
      const query = update.callback_query;
      if (query.data) {
        void this.callApi('answerCallbackQuery', { callback_query_id: query.id }, signal).catch(() => {
          /* already answered */
        });
      }
      await this.#admitCallback(query, update);
    }
  }

}
