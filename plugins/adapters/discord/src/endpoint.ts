import { promises as fs } from 'node:fs';
import nodePath from 'node:path';
import { fetch as dispatcherFetch } from 'undici';
import { createDiscordRestApiAgent } from './rest-api-proxy.js';
import { createDiscordSelfProfile, createDiscordRestSelfProfile } from './self-profile.js';
import { DiscordRestRequestError } from './rest-request-error.js';
import { isDiscordChannelObfuscated } from './channel-visibility.js';
/**
 * DiscordEndpoint — lifecycle, outbound, admit, gateway / interactions modes, agent tool surface.
 */
import { Client, ChannelType, GatewayCloseCodes, Status } from 'discord.js';
import {
  createEndpointSpecification,
  endpointSpec,
  type Endpoint,
  type EndpointSpecification,
  createEndpointLifecycle,
  type EndpointChannel,
  type EndpointContentPort,
  type EndpointContentResolveContext,
  type EndpointControl,
  type EndpointRecallRequest,
  type EndpointReactionRequest,
  type EndpointRemoveReactionRequest,
  type EndpointGroup,
  type EndpointManagement,
  type EndpointSendRequest,
  type EndpointTransportState,
  type EndpointManagementRequest,
  createEndpointOperation,
  endpointUnreachableError,
  type EndpointGroupRequest,
} from 'zhin.js/adapter';
import type { HttpHost, HttpRouteRegistration } from '@zhin.js/http';
import {
  EndpointDeliveryError,
  type ConversationRef,
  type ConversationReference,
  type ConversationResolution,
  type PlatformStanding,
  type SelfStandingRequest,
} from '@zhin.js/im';
import { formatCompact, getAdapterLogger, getLogger } from '@zhin.js/logger';
import { fetchOutboundMedia, isOutboundMediaRefused, outboundMediaNotice, type OutboundMediaFetcher } from '@zhin.js/core';
import type { CapabilityId } from 'zhin.js';
import {
  connectDiscordGatewayClient,
  discordClientOptions,
  DEFAULT_INTENTS,
  toMessageCreateOptions,
  type DiscordClientTransport,
} from './gateway.js';
import {
  discordChannelOf,
  discordDisplayAvatar,
  discordInboundConversation,
  formatButtonContent,
  formatButtonSegments,
  readButtonPayload,
  formatInboundContent,
  formatInboundSegments,
  formatOutboundBody,
  senderDisplayName,
  type DiscordButtonInbound,
  type DiscordInboundMessage,
  type DiscordOutboundBody,
  type ResolvedDiscordGatewayConfig,
  type ResolvedDiscordInteractionsConfig,
} from './protocol.js';
import { registerDiscordInteractionRoutes } from './webhook.js';
import { receiveDiscordGuildMemberSideEvent, receiveDiscordReactionSideEvent } from './side-event-dispatch.js';
import {
  discordGuildPermissionNamesFromChannelBitfield, discordPermissionNames, discordSenderStanding, discordStandingFromPermissions,
} from './sender-standing.js';

const DISCORD_API = 'https://discord.com/api/v10';
const restLogger = getLogger('discord');
/** 出站 HTTP 调用统一 30s 超时。 */
const OUTBOUND_TIMEOUT_MS = 30_000;
export type {
  DiscordClientTransport,
} from './gateway.js';

export interface DiscordEndpointOptions {
  readonly id: CapabilityId;
  readonly config: ResolvedDiscordGatewayConfig;
  readonly restApiAgent?: ReturnType<typeof createDiscordRestApiAgent>;
  readonly fetch?: typeof globalThis.fetch;
  /** Downloads attachment URLs on this host; defaults to core `fetchOutboundMedia` (tests inject one). */
  readonly fetchMedia?: OutboundMediaFetcher;
}

export class DiscordGatewayEndpoint extends Client implements Endpoint {
  readonly [endpointSpec]: EndpointSpecification;
  readonly #logger!: ReturnType<typeof getAdapterLogger>;

  readonly #options: DiscordEndpointOptions;
  readonly #fetch: typeof globalThis.fetch;
  #connection?: AbortController;
  /** discord.js gave a shard up: the close code is one that a retry cannot fix (token, intents, sharding). */
  #gatewayGivenUp = false;
  #sdkDisposal?: Promise<void>;
  #open = false;
  readonly #lifecycle = createEndpointLifecycle({ name: 'discord', reconnect: false });
  #cleanup?: () => Promise<void>;
  #retiring?: Promise<void>;
  readonly #management: EndpointManagement = createDiscordEndpointManagement(
    () => this.#requireClient(),
  );
  readonly #control: EndpointControl = Object.freeze<EndpointControl>({
    recall: request => this.#recallMessage(request),
    addReaction: request => this.#addReaction(request),
    removeReaction: request => this.#removeReaction(request),
  });
  readonly #content: EndpointContentPort = Object.freeze({
    resolve: (reference: ConversationReference, context: EndpointContentResolveContext) =>
      resolveDiscordContent(this.#fetch, this.#options.config.token, reference, context),
  });

  constructor(options: DiscordEndpointOptions) {
    super(discordClientOptions(options.config.intents?.length ? options.config.intents : DEFAULT_INTENTS,
      options.config.gatewayFaultProxyUrl, options.restApiAgent ? { agent: options.restApiAgent } : {}));
    this.#logger = getAdapterLogger('discord', options.config.id);
    this.#options = options;
    this.#fetch = options.fetch ?? (options.restApiAgent ? fetchThrough(options.restApiAgent) : globalThis.fetch);
    const hooks: Parameters<typeof createEndpointSpecification>[1] = {
      start: signal => this.#startFramework(signal), open: () => this.#openFramework(), close: () => this.#closeFramework(),
      stop: () => this.#stopFramework(), send: request => this.#sendFramework(request),
      get name() { return options.config.id; },
      management: this.#management, control: this.#control, content: this.#content, profile: createDiscordSelfProfile(this),
    };
    Object.defineProperty(hooks, 'transportState', { get: () => this.#transportState });
    this[endpointSpec] = createEndpointSpecification(this, hooks);
  }

  get #transportState(): EndpointTransportState | undefined {
    if (this.#lifecycle.state !== 'open') return this.#lifecycle.state;
    // Not `Status.Disconnected`: a late guild timer in discord.js can set a dead shard back to Ready.
    if (!this.#connection || this.#gatewayGivenUp) return 'closed';
    // `isReady()` stays true after the first ready, however often a shard drops: only the shards know.
    const shards = [...this.ws.shards.values()];
    return this.isReady() && shards.every(shard => shard.status === Status.Ready) ? 'open' : 'reconnecting';
  }

  async #startFramework(executionSignal: AbortSignal): Promise<void> {
    await this.#retiring;
    await this.#lifecycle.start(async handle => {
    let cleanup: (() => Promise<void>) | undefined; let cancelled = false;
    try {
      const abort = new AbortController(); let stopping: Promise<void> | undefined;
      this.#connection = abort;
      this.#gatewayGivenUp = false;
      cleanup = () => {
        cancelled = true;
        abort.abort();
        if (this.#connection === abort) this.#connection = undefined;
        return stopping ??= this.#disposeSdk();
      };
      this.#cleanup = cleanup;
      handle.onForceClose(() => { void cleanup?.().catch(() => {}); });
      await connectDiscordGatewayClient(this, this.#options.config, {
        receive: action => this[endpointSpec].events.run(action),
        logger: this.#logger,
        onPlatformEvent: (name, event) => {
          if (this.#connection !== abort) return;
          void this.#emitPlatformEvent(name, event);
        },
        onMessage: (msg) => { if (this.#connection === abort) return this.admit(msg); },
        onButton: (interaction) => { if (this.#connection === abort) return this.admitButton(interaction); },
        onGuildMemberAdd: (member) => {
          if (this.#connection !== abort) return;
          receiveDiscordGuildMemberSideEvent(
            (name, payload) => this[endpointSpec].events.emit(name, payload),
            this.#options.config.id,
            'member_increase',
            member,
            this.#logger,
          );
        },
        onDisconnect: (code) => {
          if (this.#connection !== abort) return;
          this.#gatewayGivenUp = true;
          this.#logger.error(formatCompact({
            op: 'discord_gateway_closed',
            endpoint: this.#options.config.id,
            code,
            reason: GatewayCloseCodes[code] ?? 'unknown',
            hint: 'not retried: fix what the reason names (bot token, Privileged Gateway Intents or sharding), then restart the account',
          }));
        },
        onReaction: (reaction) => {
          if (this.#connection !== abort) return;
          receiveDiscordReactionSideEvent(
            (name, payload) => this[endpointSpec].events.emit(name, payload),
            this.#options.config.id,
            reaction,
            this.#logger,
          );
        },
        onGuildMemberRemove: (member) => {
          if (this.#connection !== abort) return;
          receiveDiscordGuildMemberSideEvent(
            (name, payload) => this[endpointSpec].events.emit(name, payload),
            this.#options.config.id,
            'member_decrease',
            member,
            this.#logger,
          );
        },
      }, AbortSignal.any([abort.signal, executionSignal]));
      if (abort.signal.aborted || this.#connection !== abort) return;
      if (this.user?.id) this[endpointSpec].reportSelfUserId(this.user.id);
      this.#logger.info(formatCompact({
        op: 'connect',
        endpoint: this.#options.config.id,
        mode: 'gateway',
        user: this.user?.tag,
      }));
    } catch (error) {
      const stopped = cancelled;
      try { await cleanup?.(); } catch { /* original connect failure wins */ }
      if (stopped) return;
      this.#logger.error('Failed to connect Discord gateway:', error);
      throw error;
    }
    });
  }

  #openFramework(): void {
    this.#open = true;
  }

  #closeFramework(): void {
    this.#open = false;
  }

  async #stopFramework(): Promise<void> {
    this.#open = false;
    const cleanup = this.#cleanup;
    this.#cleanup = undefined;
    this.#lifecycle.stop();
    const retiring = this.#retiring ?? Promise.resolve().then(() => cleanup ? cleanup() : this.#disposeSdk());
    this.#retiring = retiring;
    await retiring;
    if (this.#retiring === retiring) this.#retiring = undefined;
    this.#logger.debug(formatCompact({ op: 'disconnect' }));
  }

  async #sendFramework({ conversation, payload, signal }: EndpointSendRequest): Promise<string> {
    const body = formatOutboundBody(payload);
    const snowflake = await this.#sendBody({ channelId: discordChannelOf(conversation), body, signal });
    this.#logger.debug(formatCompact({
      op: 'discord_send',
      endpoint: this.#options.config.id,
      target: discordChannelOf(conversation),
      messageId: snowflake,
    }));
    return snowflake;
  }

  async #recallMessage({ message, signal }: EndpointRecallRequest): Promise<void> {
    if (!message.id) return;
    const operation = createEndpointOperation({ signal });
    const channel = await operation.prepare(() => this.#requireClient().channels.fetch(discordChannelOf(message.conversation)));
    if (!channel?.isTextBased() || !channel.messages) return;
    const msg = await operation.prepare(() => channel.messages.fetch(message.id));
    await operation.run(() => msg.delete());
  }

  /** Test / internal: admit a message when open. */
  admit(msg: DiscordInboundMessage): void {
    if (!this.#open) return;
    if (msg.authorBot) return;
    const conversation = discordInboundConversation(String(this.#options.id), msg);
    const platform = discordSenderStanding(msg);
    void this[endpointSpec].events.emit('message.receive', {
      conversation,
      event: msg.event,
      platformSentAt: msg.platformSentAt,
      message: { conversation, id: msg.id },
      content: formatInboundContent(msg),
      segments: formatInboundSegments(msg),
      sender: {
        id: msg.authorId,
        name: senderDisplayName(msg) || undefined,
        ...(msg.authorAvatar ? { avatar: msg.authorAvatar } : {}),
        ...(platform ? { platform } : {}),
      },
      endpointId: this.#options.config.id,
      ...(msg.mentionedBot ? { mentioned: true } : {}),
      ...(msg.replyToId ? { replyTo: { id: msg.replyToId } } : {}),
      metadata: Object.freeze({
        channelKind: msg.channelKind,
        userId: msg.authorId,
        guildId: msg.guildId,
        permissions: msg.permissionTokens,
        role: platform?.standing,
      }),
    }).catch((err) => {
      this.#logger.warn(formatCompact({
        op: 'discord_gateway_receive_failed',
        target: `${conversation.kind}:${conversation.id}`,
        error: err instanceof Error ? err.message : String(err),
      }));
    });
  }

  /** Test / internal: admit a button interaction when open. */
  admitButton(interaction: DiscordButtonInbound): void {
    if (!this.#open) return;
    const conversation = discordInboundConversation(String(this.#options.id), interaction);
    const { payload, command } = readButtonPayload(interaction);
    void this[endpointSpec].events.emit('message.receive', {
      event: interaction.event,
      platformSentAt: interaction.platformSentAt,
      conversation,
      message: { conversation, id: interaction.id },
      content: formatButtonContent(interaction),
      segments: formatButtonSegments(interaction),
      // A quick reply is addressed to the bot, like the command its user would have typed.
      ...(command ? { mentioned: true } : {}),
      sender: { id: interaction.userId, name: interaction.userName },
      endpointId: this.#options.config.id,
      metadata: Object.freeze({
        eventType: 'button',
        payload,
        sourceMessageId: interaction.sourceMessageId,
      }),
    }).catch((err) => {
      this.#logger.warn(formatCompact({
        op: 'discord_gateway_receive_failed',
        target: `${conversation.kind}:${conversation.id}`,
        error: err instanceof Error ? err.message : String(err),
      }));
    });
  }

  async #addReaction({ message, emoji, hint, signal }: EndpointReactionRequest): Promise<string | null> {
    const channelId = hint?.channelId ?? discordChannelOf(message.conversation);
    if (!channelId || !message.id) return null;
    const operation = createEndpointOperation({ signal });
    const channel = await operation.prepare(() => this.#requireClient().channels.fetch(channelId));
    if (!channel?.isTextBased() || !channel.messages) throw new Error(`Channel ${channelId} 不是文本频道`);
    const native = await operation.prepare(() => channel.messages.fetch(message.id));
    await operation.run(() => native.react(emoji));
    return emoji;
  }

  async #removeReaction({ message, reactionId, signal }: EndpointRemoveReactionRequest): Promise<void> {
    const channelId = discordChannelOf(message.conversation);
    if (!channelId || !message.id || !reactionId) return;
    const client = this.#requireClient();
    const operation = createEndpointOperation({ signal });
    const channel = await operation.prepare(() => client.channels.fetch(channelId));
    if (!channel?.isTextBased() || !channel.messages) throw new Error(`Channel ${channelId} 不是文本频道`);
    const native = await operation.prepare(() => channel.messages.fetch(message.id));
    // Custom emoji are keyed by id (`name:id` / `<:name:id>`), Unicode emoji by the emoji itself.
    const key = /(\d{5,})>?$/u.exec(reactionId)?.[1] ?? reactionId;
    const reaction = native.reactions.resolve(key);
    const selfId = client.user?.id;
    if (!reaction || !selfId) return;
    await operation.run(() => reaction.users.remove(selfId));
  }

  async #emitPlatformEvent(name: string, event: unknown): Promise<void> {
    await this[endpointSpec].events.platform(name, event).catch((error) => {
      this.#logger.warn(formatCompact({
        op: 'discord_platform_event_failed',
        event: name,
        error: error instanceof Error ? error.message : String(error),
      }));
    });
  }

  async #sendBody({ channelId, body, signal }: DiscordCreateMessageRequest): Promise<string> {
    const operation = createEndpointOperation({ signal, singleAttempt: true });
    let stage = 'fetch_channel';
    try {
      const channel = await operation.prepare(() => this.#requireClient().channels.fetch(channelId));
      if (!channel || !channel.isSendable()) {
        throw new Error(`Channel ${channelId} is not a text channel`);
      }
      stage = 'render';
      const options = await operation.prepare(() => toMessageCreateOptions(body, { ...(signal ? { signal } : {}), ...(this.#options.fetchMedia ? { fetchMedia: this.#options.fetchMedia } : {}) }));
      stage = 'send';
      const result = await operation.run(async () => channel.send(options));
      return result.id;
    } catch (error) {
      const details = error as { code?: unknown; status?: unknown };
      this.#logger.warn(formatCompact({ op: 'discord_send_failed', stage,
        code: typeof details?.code === 'number' ? details.code : 'unknown',
        status: typeof details?.status === 'number' ? details.status : undefined,
      }));
      // The render stage downloads user media; an unreachable media host says nothing about Discord.
      throw (stage === 'fetch_channel' && endpointUnreachableError(error)) || error;
    }
  }

  #disposeSdk(): Promise<void> {
    this.#sdkDisposal ??= Promise.resolve().then(async () => {
      this.removeAllListeners();
      try { await super.destroy(); } finally { await this.#options.restApiAgent?.destroyProxy(); }
    });
    return this.#sdkDisposal;
  }

  #requireClient(): DiscordClientTransport {
    if (!this.#connection) throw new EndpointDeliveryError('endpoint_disconnected', 'Discord client not connected', 'not_sent');
    return this;
  }
}

export interface DiscordInteractionsEndpointOptions {
  readonly id: CapabilityId;
  readonly http: HttpHost;
  readonly config: ResolvedDiscordInteractionsConfig;
  readonly fetch?: typeof globalThis.fetch;
  /** Downloads attachment URLs on this host; defaults to core `fetchOutboundMedia` (tests inject one). */
  readonly fetchMedia?: OutboundMediaFetcher;
}

/** One Discord REST request retains the caller lifetime through response-body consumption. */
export interface DiscordRestRequest {
  readonly method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  readonly path: string;
  readonly body?: unknown;
  readonly signal?: AbortSignal;
}
/** Protocol target and payload for a single message publication. */
export interface DiscordCreateMessageRequest {
  readonly channelId: string;
  readonly body: DiscordOutboundBody;
  readonly signal?: AbortSignal;
}
/** Protocol target for a single existing-message deletion. */
export interface DiscordDeleteMessageRequest {
  readonly channelId: string;
  readonly messageId: string;
  readonly signal?: AbortSignal;
}

/** Minimal Discord REST client used when Gateway is intentionally disabled. */
export class DiscordRestClient {
  readonly #fetchMedia: OutboundMediaFetcher;

  constructor(
    readonly token: string,
    readonly fetch: typeof globalThis.fetch = globalThis.fetch,
    fetchMedia: OutboundMediaFetcher = fetchOutboundMedia,
  ) {
    this.#fetchMedia = fetchMedia;
  }

  async request<T = unknown>({ method, path, body, signal }: DiscordRestRequest): Promise<T> {
    const deadline = AbortSignal.timeout(OUTBOUND_TIMEOUT_MS);
    const operationSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
    const operation = createEndpointOperation({ signal: operationSignal, singleAttempt: true });
    const execute = async () => {
      const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
      const encodedBody = body === undefined ? undefined : isFormData ? body : JSON.stringify(body);
      let response: Response | undefined;
      let text: string | undefined;
      try {
        response = await this.fetch(`${DISCORD_API}${path}`, {
          method,
          headers: {
            Authorization: `Bot ${this.token}`,
            ...(body === undefined || isFormData ? {} : { 'Content-Type': 'application/json' }),
          },
          ...(encodedBody === undefined ? {} : { body: encodedBody }),
          signal: operationSignal,
        });
        text = await response.text();
        if (!response.ok) throw new DiscordRestRequestError({ status: response.status, body: text });
        return (text ? JSON.parse(text) : undefined) as T;
      } catch (cause) {
        if (cause instanceof DiscordRestRequestError) throw cause;
        throw new DiscordRestRequestError({ status: response?.status, body: text, cause });
      }
    };
    return operation.run(execute);
  }

  async createMessage({ channelId, body, signal }: DiscordCreateMessageRequest): Promise<{ id?: string }> {
    const restBody = await encodeDiscordRestMessageBody(body, { signal, fetchMedia: this.#fetchMedia });
    return this.request({ method: 'POST', path: `/channels/${channelId}/messages`, body: restBody, signal });
  }

  deleteMessage({ channelId, messageId, signal }: DiscordDeleteMessageRequest): Promise<void> {
    return this.request({ method: 'DELETE', path: `/channels/${channelId}/messages/${messageId}`, signal });
  }
}

function decodeDiscordBase64(value: string): Buffer {
  const stripped = value.startsWith('base64://') ? value.slice('base64://'.length) : value;
  const comma = stripped.startsWith('data:') ? stripped.indexOf(',') : -1;
  return Buffer.from(comma >= 0 ? stripped.slice(comma + 1) : stripped, 'base64');
}

async function encodeDiscordRestMessageBody(
  body: DiscordOutboundBody,
  options: { readonly signal?: AbortSignal; readonly fetchMedia: OutboundMediaFetcher },
): Promise<Record<string, unknown> | FormData> {
  const payload: Record<string, unknown> = {};
  const notices: string[] = [];
  if (body.content) payload.content = body.content;
  if (body.embeds?.length) payload.embeds = body.embeds;
  if (body.components?.length) payload.components = body.components;
  if (body.reply) {
    payload.message_reference = {
      message_id: body.reply.messageReference,
      fail_if_not_exists: body.reply.failIfNotExists,
    };
  }

  const resolvedFiles: Array<{ readonly name: string; readonly bytes: Uint8Array }> = [];
  for (const file of body.files ?? []) {
    if (file.base64) {
      resolvedFiles.push({
        name: file.name || 'attachment',
        bytes: decodeDiscordBase64(file.base64),
      });
    } else if (file.file) {
      try {
        const bytes = await fs.readFile(file.file);
        resolvedFiles.push({
          name: file.name || nodePath.basename(file.file),
          bytes,
        });
      } catch {
        restLogger.warn(formatCompact({
          op: 'discord_outbound_media_dropped',
          reason: 'missing_source',
          name: file.name,
        }));
      }
    } else if (file.url) {
      try {
        const { bytes } = await options.fetchMedia(file.url, {
          ...(options.signal ? { signal: options.signal } : {}),
          source: 'discord',
        });
        resolvedFiles.push({
          name: file.name || 'attachment',
          bytes,
        });
      } catch (error) {
        if (!isOutboundMediaRefused(error)) throw error;
        notices.push(outboundMediaNotice('file'));
      }
    } else {
      restLogger.warn(formatCompact({
        op: 'discord_outbound_media_dropped',
        reason: 'missing_source',
        name: file.name,
      }));
    }
  }

  if (notices.length) {
    payload.content = [typeof payload.content === 'string' ? payload.content : undefined, ...notices]
      .filter(Boolean)
      .join('\n');
  }

  if (resolvedFiles.length === 0) return payload;

  payload.attachments = resolvedFiles.map((file, index) => ({ id: index, filename: file.name }));
  const form = new FormData();
  form.append('payload_json', JSON.stringify(payload));
  for (let index = 0; index < resolvedFiles.length; index++) {
    const file = resolvedFiles[index]!;
    const bytes = new Uint8Array(file.bytes.byteLength);
    bytes.set(file.bytes);
    form.append(`files[${index}]`, new Blob([bytes]), file.name);
  }
  return form;
}

const APP_PERMISSIONS_TTL_MS = 10 * 60_000;
const APP_PERMISSIONS_MAX = 1_000;

export class DiscordInteractionsEndpoint extends DiscordRestClient implements Endpoint {
  readonly [endpointSpec]: EndpointSpecification;
  readonly #logger!: ReturnType<typeof getAdapterLogger>;

  readonly #options: DiscordInteractionsEndpointOptions;
  readonly #fetch: typeof globalThis.fetch;
  #routeReleases: HttpRouteRegistration[] = [];
  #open = false;
  #started = false;
  /** Latest interaction `app_permissions` per guild (guild-level names), for the Bot's own standing. */
  readonly #appPermissions = new Map<string, { readonly names: readonly string[]; readonly at: number }>();
  readonly #control: EndpointControl = Object.freeze<EndpointControl>({
    recall: request => this.#recallMessage(request),
  });
  readonly #content: EndpointContentPort = Object.freeze({
    resolve: (reference: ConversationReference, context: EndpointContentResolveContext) =>
      resolveDiscordContent(this.#fetch, this.#options.config.token, reference, context),
  });

  constructor(options: DiscordInteractionsEndpointOptions) {
    super(options.config.token, options.fetch ?? globalThis.fetch, options.fetchMedia);
    this.#logger = getAdapterLogger('discord', options.config.id);
    this.#options = options;
    this.#fetch = options.fetch ?? globalThis.fetch;
    const readTransportState = (): 'open' | 'stopped' => (this.#started ? 'open' : 'stopped');
    this[endpointSpec] = createEndpointSpecification(this, {
      start: () => this.#startFramework(), open: () => this.#openFramework(), close: () => this.#closeFramework(),
      stop: () => this.#stopFramework(), send: request => this.#sendFramework(request), name: options.config.id,
      // Interactions mode has no gateway session to read the bot's guild member: its own standing
      // comes from the latest interaction's `app_permissions` in that guild (ADR 0056 §1), reduced
      // to guild-level names like senders; without a recent interaction it stays unknown.
      management: Object.freeze<EndpointManagement>({
        inspectSelfStanding: async ({ conversation }) => this.#selfStandingFromInteractions(conversation),
      }),
      control: this.#control, content: this.#content,
      profile: createDiscordRestSelfProfile(this, id => this[endpointSpec].reportSelfUserId(id)),
      get transportState() { return readTransportState(); },
    });
  }

  get isOpen(): boolean {
    return this.#open;
  }

  get config(): ResolvedDiscordInteractionsConfig {
    return this.#options.config;
  }

  async #startFramework(): Promise<void> {
    if (this.#started) return;
    this.#started = true;
    this.#routeReleases.push(...registerDiscordInteractionRoutes(this.#options.http, this));
    this.#logger.info(formatCompact({
      op: 'connect',
      endpoint: this.#options.config.id,
      mode: 'interactions',
      path: this.#options.config.interactionsPath,
    }));
  }

  #openFramework(): void {
    this.#open = true;
  }

  #closeFramework(): void {
    this.#open = false;
  }

  async #stopFramework(): Promise<void> {
    this.#open = false;
    for (const release of this.#routeReleases.splice(0)) release();
    this.#started = false;
    this.#logger.debug(formatCompact({ op: 'disconnect' }));
  }

  async #sendFramework({ conversation, payload, signal }: EndpointSendRequest): Promise<string> {
    const body = formatOutboundBody(payload);
    const data = await this.createMessage({ channelId: discordChannelOf(conversation), body, signal });
    return data.id ?? '';
  }

  async #recallMessage({ message, signal }: EndpointRecallRequest): Promise<void> {
    if (!message.id) return;
    await this.deleteMessage({ channelId: discordChannelOf(message.conversation), messageId: message.id, signal });
  }

  #selfStandingFromInteractions(conversation: Pick<ConversationRef, 'kind' | 'parent'>): PlatformStanding | undefined {
    const guildId = conversation.kind === 'channel' && conversation.parent?.kind === 'channel' ? conversation.parent.id : undefined;
    const entry = guildId ? this.#appPermissions.get(guildId) : undefined;
    if (!entry || Date.now() - entry.at > APP_PERMISSIONS_TTL_MS) return undefined;
    // The guild owner is not visible to an interaction; `administrator` still reads as `admin`.
    return { standing: discordStandingFromPermissions(entry.names), ...(entry.names.length ? { permissions: entry.names } : {}) };
  }

  #recordAppPermissions(msg: DiscordInboundMessage): void {
    const appPermissions = (msg.event as { app_permissions?: unknown } | undefined)?.app_permissions;
    if (!msg.guildId || appPermissions === undefined) return;
    this.#appPermissions.delete(msg.guildId);
    this.#appPermissions.set(msg.guildId, { names: discordGuildPermissionNamesFromChannelBitfield(appPermissions), at: Date.now() });
    while (this.#appPermissions.size > APP_PERMISSIONS_MAX) {
      const oldest = this.#appPermissions.keys().next().value;
      if (oldest === undefined) break;
      this.#appPermissions.delete(oldest);
    }
  }

  admit(msg: DiscordInboundMessage): void {
    if (!this.#open) return;
    this.#recordAppPermissions(msg);
    const conversation = discordInboundConversation(String(this.#options.id), msg);
    const platform = discordSenderStanding(msg);
    void this[endpointSpec].events.emit('message.receive', {
      conversation,
      event: msg.event,
      platformSentAt: msg.platformSentAt,
      message: { conversation, id: msg.id },
      content: formatInboundContent(msg),
      segments: formatInboundSegments(msg),
      sender: {
        id: msg.authorId,
        name: senderDisplayName(msg) || undefined,
        ...(msg.authorAvatar ? { avatar: msg.authorAvatar } : {}),
        ...(platform ? { platform } : {}),
      },
      endpointId: this.#options.config.id,
      metadata: Object.freeze({
        channelKind: msg.channelKind,
        userId: msg.authorId,
        guildId: msg.guildId,
        eventType: 'application_command',
      }),
    }).catch((err) => {
      this.#logger.warn(formatCompact({
        op: 'discord_gateway_receive_failed',
        target: `${conversation.kind}:${conversation.id}`,
        error: err instanceof Error ? err.message : String(err),
      }));
    });
  }

  /** Test / internal: admit a button interaction when open. */
  admitButton(interaction: DiscordButtonInbound): void {
    if (!this.#open) return;
    const conversation = discordInboundConversation(String(this.#options.id), interaction);
    const { payload, command } = readButtonPayload(interaction);
    void this[endpointSpec].events.emit('message.receive', {
      event: interaction.event,
      platformSentAt: interaction.platformSentAt,
      conversation,
      message: { conversation, id: interaction.id },
      content: formatButtonContent(interaction),
      segments: formatButtonSegments(interaction),
      // A quick reply is addressed to the bot, like the command its user would have typed.
      ...(command ? { mentioned: true } : {}),
      sender: { id: interaction.userId, name: interaction.userName },
      endpointId: this.#options.config.id,
      metadata: Object.freeze({
        eventType: 'button',
        payload,
        sourceMessageId: interaction.sourceMessageId,
      }),
    }).catch((err) => {
      this.#logger.warn(formatCompact({
        op: 'discord_gateway_receive_failed',
        target: `${conversation.kind}:${conversation.id}`,
        error: err instanceof Error ? err.message : String(err),
      }));
    });
  }

  admitPlatform(event: Record<string, unknown>): void {
    if (!this.#open) return;
    const type = typeof event.type === 'number' ? `interaction.${event.type}` : 'interaction';
    void this[endpointSpec].events.platform(type, event).catch((error) => {
      this.#logger.warn(formatCompact({
        op: 'discord_platform_event_failed',
        event: type,
        error: error instanceof Error ? error.message : String(error),
      }));
    });
  }
}

/** `fetch` over the endpoint's REST proxy agent; uses the Undici that made the agent, since Node's bundled one may not accept it. */
function fetchThrough(dispatcher: NonNullable<DiscordEndpointOptions['restApiAgent']>): typeof globalThis.fetch {
  return ((input: string | URL, init?: RequestInit) =>
    dispatcherFetch(input, { ...init, dispatcher } as Parameters<typeof dispatcherFetch>[1])) as unknown as typeof globalThis.fetch;
}

async function resolveDiscordContent(
  fetch: typeof globalThis.fetch,
  token: string,
  reference: ConversationReference,
  context: EndpointContentResolveContext,
): Promise<ConversationResolution> {
  if (reference.kind === 'forward') {
    return Object.freeze({ status: 'unsupported', code: 'discord_merged_forward_unavailable' });
  }
  if (reference.kind === 'media') {
    return reference.media.kind === 'file'
      ? Object.freeze({ status: 'unsupported', code: 'discord_opaque_media_unavailable' })
      : Object.freeze({ status: 'resolved', reference, value: reference.media });
  }
  try {
    context.signal.throwIfAborted();
    const response = await fetch(
      `${DISCORD_API}/channels/${discordChannelOf(reference.message.conversation)}/messages/${reference.message.id}`,
      { headers: { Authorization: `Bot ${token}` }, signal: context.signal },
    );
    if (response.status === 404) return Object.freeze({ status: 'not_found', code: 'discord_message_not_found' });
    if (response.status === 403) return Object.freeze({ status: 'forbidden', code: 'discord_message_forbidden' });
    if (!response.ok) return Object.freeze({ status: 'failed', code: 'discord_message_fetch_failed' });
    const row = await response.json() as Record<string, unknown>;
    const author = row.author as Record<string, unknown> | undefined;
    const attachments = Array.isArray(row.attachments) ? row.attachments : [];
    const segments: import('@zhin.js/im').Segment[] = [];
    if (typeof row.content === 'string' && row.content.trim()) segments.push({ type: 'text', data: { text: row.content } });
    for (const item of attachments.slice(0, context.maxEntries)) {
      const attachment = item as Record<string, unknown>;
      if (typeof attachment.url !== 'string') continue;
      const mime = typeof attachment.content_type === 'string' ? attachment.content_type : undefined;
      const type = mime?.startsWith('image/') ? 'image' : mime?.startsWith('audio/') ? 'audio' : mime?.startsWith('video/') ? 'video' : 'file';
      segments.push({ type, data: { media: { kind: 'url', value: attachment.url, ...(mime ? { mime_type: mime } : {}), ...(attachment.filename ? { file_name: String(attachment.filename) } : {}), ...(typeof attachment.size === 'number' ? { size: attachment.size } : {}) } } });
    }
    return Object.freeze({
      status: 'resolved',
      reference,
      value: Object.freeze({
        ref: reference.message,
        ...(author?.id ? { actor: Object.freeze({ id: String(author.id), ...(author.global_name || author.username ? { displayName: String(author.global_name ?? author.username) } : {}) }) } : {}),
        segments: Object.freeze(segments),
        timestamp: typeof row.timestamp === 'string' ? Date.parse(row.timestamp) : Date.now(),
      }),
    });
  } catch (error) {
    if (context.signal.aborted) return Object.freeze({ status: 'expired', code: 'turn_aborted' });
    return Object.freeze({ status: 'failed', code: 'discord_content_resolution_failed', message: error instanceof Error ? error.message : String(error) });
  }
}

/**
 * DiscordGatewayEndpoint 的 EndpointManagement 语义端口（参照 qq 的工厂模式）。
 * 数据源为 discord.js SDK 缓存：guilds.cache / guild.channels.cache / guild.members。
 * listChannels 会过滤带 CHANNEL_OBFUSCATED flag 的混淆频道（见 channel-visibility.ts）。
 */
function memberAvatar(member: unknown): { avatar?: string } {
  const avatar = discordDisplayAvatar(member);
  return avatar ? { avatar } : {};
}

/** The guild's icon (`iconURL()`), when it set one. */
function discordGuildIcon(guild: unknown): string | undefined {
  const target = guild as { iconURL?: (options?: { size?: number }) => string | null } | null | undefined;
  if (!target || typeof target.iconURL !== 'function') return undefined;
  try {
    const url = target.iconURL({ size: 128 });
    return typeof url === 'string' && url.startsWith('https://') ? url : undefined;
  } catch { return undefined; }
}

export function createDiscordEndpointManagement(
  requireClient: () => DiscordClientTransport,
): EndpointManagement {
  return Object.freeze<EndpointManagement>({
    /**
     * ADR 0056 §1: the Bot's own guild member in the conversation's guild — guild owner → `owner`;
     * `administrator` / `moderate_members` → `admin`; roles and **guild-level** permission names
     * (`GuildMember.permissions`, as for senders) so `bot-permission:*` and `platform-permission:*`
     * read the same scope. Channel overwrites are left to the platform at execution time.
     */
    async inspectSelfStanding({ conversation, signal }: SelfStandingRequest): Promise<PlatformStanding | undefined> {
      if (conversation.kind === 'private') return undefined;
      const operation = createEndpointOperation({ signal });
      const client = requireClient();
      const channel = await operation.run(() => client.channels.fetch(conversation.threadId ?? conversation.id));
      if (!channel || !('guild' in channel) || !client.user) return undefined;
      const guild = channel.guild;
      const me = guild.members.me ?? await operation.run(() => guild.members.fetchMe());
      const permissions = me.permissions;
      const names = permissions ? discordPermissionNames(bit => permissions.has(bit)) : [];
      const roles = [...me.roles.cache.values()]
        .filter(role => role.id !== guild.id)
        .map(role => (role.name ? { id: String(role.id), name: String(role.name) } : { id: String(role.id) }));
      const standing = discordStandingFromPermissions(names, guild.ownerId === client.user.id);
      return { standing, ...(roles.length ? { roles } : {}), ...(names.length ? { permissions: names } : {}) };
    },
    async listGroups(request: EndpointManagementRequest = {}): Promise<readonly EndpointGroup[]> {
      return createEndpointOperation(request).run(() => {
        const groups: EndpointGroup[] = [];
        for (const guild of requireClient().guilds.cache.values()) {
          if (!guild?.id) continue;
          const avatar = discordGuildIcon(guild);
          groups.push({
            group_id: String(guild.id),
            name: String(guild.name ?? guild.id),
            ...(avatar ? { avatar } : {}),
          });
        }
        return groups;
      });
    },
    async listChannels(request: EndpointManagementRequest = {}): Promise<readonly EndpointChannel[]> {
      return createEndpointOperation(request).run(() => {
        const channels: EndpointChannel[] = [];
        for (const guild of requireClient().guilds.cache.values()) {
          if (!guild?.id) continue;
          const guildId = String(guild.id);
          const guildName = String(guild.name ?? guildId);
          const guildIcon = discordGuildIcon(guild);
          for (const channel of guild.channels?.cache?.values() ?? []) {
            if (!channel?.id) continue;
            if (channel.type !== ChannelType.GuildText) continue;
            // 机器人无 VIEW_CHANNEL 的频道会被 Gateway 混淆下发（HTTP 列表已不返回），默认过滤以保持两条路径一致。
            if (isDiscordChannelObfuscated(channel)) continue;
            channels.push({
              id: String(channel.id),
              name: channel.name ? String(channel.name) : undefined,
              parent: { type: 'guild', id: guildId, name: guildName },
              ...(guildIcon ? { avatar: guildIcon } : {}),
            });
          }
        }
        return channels;
      });
    },
    async listGroupMembers({ groupId, signal }: EndpointGroupRequest): Promise<readonly unknown[]> {
      const operation = createEndpointOperation({ signal });
      const guild = await operation.run(() => requireClient().guilds.fetch(groupId));
      const members = await operation.run(() => guild.members.fetch({ limit: 100 })) as Map<string, {
        id: string;
        user: { username: string };
        nickname: string | null;
        roles: { cache: { map(fn: (role: { id: string }) => string): string[] } };
        joinedAt?: Date | null;
      }>;
      return [...members.values()].map((member) => ({
        id: member.id,
        username: member.user.username,
        ...memberAvatar(member),
        nickname: member.nickname,
        roles: member.roles.cache.map((role) => role.id),
        joined_at: member.joinedAt?.toISOString(),
      }));
    },
  });
}
