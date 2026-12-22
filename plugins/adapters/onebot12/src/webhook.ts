import { createOnebot12SelfProfile } from './self-profile.js';
import { toCanonicalSegments } from '@zhin.js/core';
import { acceptHttpIngress } from 'imhelper';
/**
 * OneBot12 HTTP webhook endpoint — POST inbound + api_url outbound.
 */
import {
  createEndpointSpecification, endpointSpec,
  type Endpoint, type EndpointSpecification,
  createRecallEndpointControl,
  type EndpointControl,
  type EndpointManagement,
  type EndpointSendRequest,
  type PendingRpcRequest,
} from 'zhin.js/adapter';
import type { HttpHost, HttpRouteRegistration, RouteContext } from '@zhin.js/http';
import { formatCompact, getLogger } from '@zhin.js/logger';
import type { CapabilityId } from 'zhin.js';
import { createOneBot12EndpointManagement } from './endpoint-management.js';
import {
  buildSendMessageParams,
  matchesOneBot12Self,
  callOneBot12Action,
  extractQuoteId,
  formatInboundContent,
  formatOutboundSegments,
  isBotMentioned,
  isMessageEvent,
  onebot12InboundConversation,
  senderNickname,
  senderUserId,
  uploadOneBot12MediaSegments,
  type OneBot12Event,
  type OneBot12WebhookConfig,
} from './protocol.js';
import { receiveOneBot12SideEvent } from './side-event-dispatch.js';
import { createOneBot12ContentPort } from './content-port.js';
import { callOnebot12Client, readOnebot12Response, onebot12ClientOptions, forwardOnebot12ClientEvents, Onebot12Client } from './client.js';
import { verifyOneBotAccessToken } from './wss-auth.js';

const logger = getLogger('onebot12');

export interface OneBot12WebhookEndpointOptions {
  readonly signal?: AbortSignal;
  readonly id: CapabilityId;
  readonly http: HttpHost;
  readonly config: OneBot12WebhookConfig;
  readonly callAction?: typeof callOneBot12Action;
}

export class OneBot12WebhookEndpoint extends Onebot12Client implements Endpoint {
  readonly [endpointSpec]: EndpointSpecification;
  #open = false;
  readonly #options: OneBot12WebhookEndpointOptions;
  readonly #management: EndpointManagement;
  readonly #control: EndpointControl = createRecallEndpointControl((id, signal?: AbortSignal) => this.#recallMessage(id, signal));
  readonly #content;
  readonly #releaseClientEvents: () => void;
  readonly #callAction: typeof callOneBot12Action;
  #routeReleases: HttpRouteRegistration[] = [];
  #started = false;

  constructor(options: OneBot12WebhookEndpointOptions) {
    super(onebot12ClientOptions(options.config, (action, params) => this.#callApi({ action, params })));
    this.#options = options;
    this.#callAction = options.callAction ?? callOneBot12Action;
    const callApi = (request: PendingRpcRequest) => this.#callApi(request).then(readOnebot12Response);
    this.#management = createOneBot12EndpointManagement({ callApi });
    this.#content = createOneBot12ContentPort(callApi);
    const readTransportState = (): 'open' | 'stopped' => (this.#started ? 'open' : 'stopped');
    this[endpointSpec] = createEndpointSpecification(this, {
      name: options.config.id,
      start: () => this.#start(), open: () => { this.#open = true; },
      close: () => { this.#open = false; }, stop: () => this.#stop(),
      send: request => this.#send(request),
      management: this.#management, control: this.#control, content: this.#content,
      profile: createOnebot12SelfProfile({ call: callApi, accountId: options.config.userId, reportAccount: id => this[endpointSpec].reportSelfUserId(id) }),
      get transportState() { return readTransportState(); },
    });
    this.#releaseClientEvents = forwardOnebot12ClientEvents(this, (name, payload) => {
      void this[endpointSpec].events.run(() => {
        if (!this.#started) return;
        void this[endpointSpec].events.platform(name, payload).catch(error => this.#warnPlatformEvent(error));
        if (name === 'event') this.#admitRaw(payload as OneBot12Event);
      }).catch(error => this.#warnPlatformEvent(error));
    });
  }

  async #start(): Promise<void> {
    if (this.#started) return;
    this.#started = true;
    if (!this.#options.config.access_token) {
      // 未配 access_token 时只接受本机直连的回调，其他来源一律 403
      logger.warn(formatCompact({
        endpoint: this.#options.config.id,
        mode: 'webhook',
        ok: false,
        error: 'missing access_token; only direct loopback callbacks are accepted',
      }));
    }
    this.#setupRoutes();
    logger.info(formatCompact({
      op: 'listen',
      endpoint: this.#options.config.id,
      mode: 'webhook',
      path: this.#options.config.path,
    }));
  }

  async #stop(): Promise<void> {
    this.#open = false;
    for (const release of this.#routeReleases.splice(0)) release();
    this.#started = false;
    this.#releaseClientEvents();
    logger.debug(formatCompact({ op: 'disconnect', endpoint: this.#options.config.id }));
  }

  async #send({ conversation, payload, signal }: EndpointSendRequest): Promise<string> {
    const materialized = await uploadOneBot12MediaSegments({
      payload, signal,
      callAction: (action, params) => this.#callApi({ action, params, signal }).then(readOnebot12Response),
      onUploadFailed: error => {
        logger.warn(formatCompact({ op: 'onebot12_upload_failed', endpoint: this.#options.config.id,
          error: error instanceof Error ? error.message : String(error) }));
      },
    });
    const message = formatOutboundSegments(materialized);
    const params = buildSendMessageParams(conversation, message);
    const data = readOnebot12Response<{ message_id?: string }>(await this.#callApi({ action: 'send_message', params, signal }));
    const messageId = data?.message_id ?? '';
    logger.debug(formatCompact({
      op: 'onebot12_send',
      endpoint: this.#options.config.id,
      kind: conversation.kind,
      conversationId: conversation.id,
      messageId,
    }));
    return messageId;
  }

  async #recallMessage(messageId: string, signal?: AbortSignal): Promise<void> {
    if (!messageId) return;
    await this.#callApi({ action: 'delete_message', params: { message_id: messageId }, signal }).then(readOnebot12Response);
  }

  async #callApi(request: PendingRpcRequest): Promise<import('@imhelper/onebot-v12').OneBotV12Response> {
    const epoch = this.#options.signal;
    const signal = epoch && request.signal ? AbortSignal.any([epoch, request.signal]) : epoch ?? request.signal;
    return this.#callAction({ url: this.#options.config.api_url, access_token: this.#options.config.access_token,
      self: { platform: this.#options.config.platform, user_id: this.#options.config.userId },
      action: request.action, params: request.params, signal });
  }

  #admitRaw(ev: OneBot12Event): void {
    if (!matchesOneBot12Self(this.#options.config, ev)) return;
    this[endpointSpec].reportSelfUserId(ev.self.user_id);
    if (!isMessageEvent(ev)) {
      receiveOneBot12SideEvent(ev, {
        emit: (name, payload) => this[endpointSpec].events.emit(name, payload),
        endpointKey: this.#options.config.id,
        caller: { callApi: (action, params) => callOnebot12Client({ client: this, action, params }) },
        logger: logger,
      });
      return;
    }
    const conversation = { ...onebot12InboundConversation(String(this.#options.id), ev), endpoint: this[endpointSpec].identity };
    const content = formatInboundContent(ev);
    const nickname = senderNickname(ev);
    const mentioned = isBotMentioned(ev);
    const quoteId = extractQuoteId(ev);
    const segments = Array.isArray(ev.message) ? toCanonicalSegments(ev.message) : undefined;
    void this[endpointSpec].events.message({
      event: ev,
      ...(typeof ev.time === 'number' ? { platformSentAt: ev.time * 1000 } : {}),
      conversation,
      message: { conversation, id: ev.message_id },
      content,
      ...(segments?.length ? { segments } : {}),
      sender: { id: senderUserId(ev), ...(nickname ? { name: nickname } : {}) },
      endpointId: this.#options.config.id,
      ...(mentioned ? { mentioned: true } : {}),
      ...(quoteId ? { replyTo: { id: quoteId } } : {}),
      metadata: Object.freeze({
        detail_type: ev.detail_type,
        user_id: ev.user_id,
        group_id: ev.group_id,
        channel_id: ev.channel_id,
        guild_id: ev.guild_id,
        time: ev.time,
        ...(nickname ? { nickname } : {}),
      }),
    }).catch((err) => {
      logger.warn(formatCompact({
        op: 'onebot12_gateway_receive_failed',
        kind: conversation.kind,
        conversationId: conversation.id,
        error: err instanceof Error ? err.message : String(err),
      }));
    });
  }

  #warnPlatformEvent(error: unknown): void {
    logger.warn(formatCompact({
      op: 'onebot12_platform_event_failed',
      error: error instanceof Error ? error.message : String(error),
    }));
  }

  #setupRoutes(): void {
    const path = this.#options.config.path;
    this.#routeReleases.push(
      this.#options.http.route('POST', path, (request, context) => this.#handleWebhook(request, context), { summary: 'OneBot12 webhook callback', tags: ['onebot12'] }),
    );
  }

  async #handleWebhook(request: Request, context: Pick<RouteContext, 'url' | 'remoteAddress'>): Promise<Response> {
    try {
      if (!verifyOneBotAccessToken(this.#options.config.access_token, { headers: request.headers, url: context.url, remoteAddress: context.remoteAddress })) {
        return new Response(JSON.stringify({ message: 'Unauthorized' }), { status: 403, headers: { 'Content-Type': 'application/json' } });
      }
      if (!this.#open) {
        return new Response(JSON.stringify({ status: 'ok' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      const result = await acceptHttpIngress<OneBot12Event>(request, undefined, event => {
        if (!matchesOneBot12Self(this.#options.config, event)) return;
        void this[endpointSpec].events.run(() => this.ingest(event as Parameters<Onebot12Client['ingest']>[0]))
          .catch(error => this.#warnPlatformEvent(error));
      });
      return new Response(JSON.stringify(result.body), { status: result.status, headers: result.headers });
    } catch (error) {
      logger.error('OneBot12 webhook error:', error);
      return new Response(JSON.stringify({ message: 'Internal Server Error' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
    }
  }
}
