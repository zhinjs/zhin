import { EndpointDeliveryError } from '@zhin.js/im';
import { createNapCatEndpointControl } from './control.js';
import { toCanonicalSegments } from '@zhin.js/core';
/**
 * NapCat HTTP endpoint — POST inbound events + HTTP API outbound.
 */
import {
  createEndpointSpecification, endpointSpec, type Endpoint, type EndpointSpecification,
  type EndpointControl,
  type EndpointManagement,
  type EndpointSendRequest,
  type EndpointTransportState,
} from 'zhin.js/adapter';
import type { HttpHost, HttpRouteRegistration, RouteContext } from '@zhin.js/http';
import { formatCompact, getAdapterLogger } from '@zhin.js/logger';
import type { CapabilityId } from 'zhin.js';
import { createOneBotConnectionHealth, type OneBotConnectionHealth } from '@zhin.js/adapter/onebot';
import { createNapCatEndpointManagement } from './endpoint-management.js';
import { createNapcatSelfProfile } from './self-profile.js';
import {
  InboundMessageDeduper,
  isNapCatBotMentioned,
  isSelfMessage,
} from './napcat-inbound.js';
import {
  buildSendAction,
  callNapCatHttpAction,
  extractQuoteId,
  isCqStringRelayed,
  formatInboundContent,
  formatOutboundSegments,
  isMessageEvent,
  napcatInboundConversation,
  napcatOutboundTarget,
  senderNickname,
  napcatSenderStanding,
  senderUserId,
  type NapCatEvent,
  type NapCatHttpConfig,
} from './protocol.js';
import { receiveNapCatSideEvent } from './side-event-dispatch.js';
import { createNapCatContentPort } from './onebot-get-msg.js';
import { NapcatClient } from './client.js';
import { readTextBody } from '@zhin.js/http/contract';
import { verifyNapCatAccessToken, verifyNapCatSignature } from './wss-auth.js';

export interface NapCatHttpEndpointOptions {
  readonly id: CapabilityId;
  readonly signal?: AbortSignal;
  /** Ask `get_status` after connecting and while the account is offline (enabled by the Adapter factory). */
  readonly probeLoginInfo?: boolean;
  readonly http: HttpHost;
  readonly config: NapCatHttpConfig;
  readonly callHttpAction?: typeof callNapCatHttpAction;
}

export class NapCatHttpEndpoint extends NapcatClient implements Endpoint {
  readonly [endpointSpec]: EndpointSpecification;
  readonly #logger!: ReturnType<typeof getAdapterLogger>;

  readonly #options: NapCatHttpEndpointOptions;
  readonly #inboundDeduper = new InboundMessageDeduper();
  readonly #management: EndpointManagement = createNapCatEndpointManagement(this);
  readonly #control: EndpointControl = createNapCatEndpointControl(request => this.requestApi(request), (id, signal) => this.#recallMessage(id, signal));
  readonly #content = createNapCatContentPort(request => this.requestApi(request));
  readonly #health: OneBotConnectionHealth;
  #routeReleases: HttpRouteRegistration[] = [];
  #open = false;
  #started = false;
  #stopped = false;

  constructor(options: NapCatHttpEndpointOptions) {
    super({ config: options.config, httpAction: options.callHttpAction ?? callNapCatHttpAction, signal: options.signal });
    this.#logger = getAdapterLogger('napcat', options.config.id);
    this.#options = options;
    this.#health = createOneBotConnectionHealth({
      peer: 'NapCat',
      onAccount: id => this[endpointSpec].reportSelfUserId(id),
      ...(options.probeLoginInfo ? { query: () => this.requestApi({ action: 'get_status' }) } : {}),
      log: (level, fields) => this.#logger[level](formatCompact({ ...fields, endpoint: options.config.id })),
    });
    const readTransportState = () => this.#health.transportState(this.#transportState);
    const readConnectionIssue = () => this.#health.issue;
    this[endpointSpec] = createEndpointSpecification(this, {
      name: options.config.id,
      // Media URLs the protocol server hands out may use its own port (#1250 第 48 批).
      inboundMedia: Object.freeze({ origins: () => [options.config.http_url] }),
      start: () => this.#start(), open: () => this.#openEndpoint(),
      close: () => this.#close(), stop: () => this.#stop(),
      send: request => this.#send(request),
      management: this.#management, control: this.#control, content: this.#content,
      profile: createNapcatSelfProfile(this, id => this[endpointSpec].reportSelfUserId(id)),
      get transportState() { return readTransportState(); },
      get connectionIssue() { return readConnectionIssue(); },
    });
    this.on('event', event => {
      void this[endpointSpec].events.run(() => this.#admit(event)).catch((error: unknown) => {
        this.#logger.debug(formatCompact({ op: 'napcat_receive_failed', error: error instanceof Error ? error.message : String(error) }));
      });
    });
  }

  get #transportState(): EndpointTransportState {
    return this.#stopped ? 'stopped' : this.#started ? 'open' : 'idle';
  }

  async #start(): Promise<void> {
    if (this.#started) return;
    this.#stopped = false;
    this.#started = true;
    if (!this.#options.config.access_token) {
      this.#logger.warn(formatCompact({
        endpoint: this.#options.config.id,
        mode: 'http',
        ok: false,
        error: 'missing access_token; only direct loopback callbacks are accepted',
      }));
    }
    this.#setupRoutes();
    this.#health.connected();
    this.#logger.info(formatCompact({
      op: 'listen',
      endpoint: this.#options.config.id,
      mode: 'http',
      path: this.#options.config.post_path,
    }));
  }

  #openEndpoint(): void {
    this.#open = true;
  }

  #close(): void {
    this.#open = false;
  }

  async #stop(): Promise<void> {
    this.#stopped = true;
    this.#open = false;
    for (const release of this.#routeReleases.splice(0)) release();
    this.#health.disconnected();
    this.#inboundDeduper.clear();
    this.#started = false;
    this.#logger.debug(formatCompact({ op: 'disconnect' }));
  }

  async #send({ conversation, payload, signal }: EndpointSendRequest): Promise<string> {
    const message = formatOutboundSegments(payload);
    const { action, params } = buildSendAction(napcatOutboundTarget(conversation), message);
    const data = await this.requestApi({ action, params, signal }) as { message_id?: number | string } | undefined;
    const rawId = data?.message_id;
    if ((typeof rawId !== 'number' && typeof rawId !== 'string') || String(rawId).trim() === '' || (typeof rawId === 'number' && !Number.isFinite(rawId))) {
      throw new EndpointDeliveryError('delivery_unconfirmed', 'Message delivery is unconfirmed: platform returned no message_id', 'unknown');
    }
    const messageId = String(rawId);
    this.#logger.debug(formatCompact({
      op: 'napcat_send',
      endpoint: this.#options.config.id,
      target: `${conversation.kind}:${conversation.id}`,
      messageId,
    }));
    return messageId;
  }

  async #recallMessage(messageId: string, signal?: AbortSignal): Promise<void> {
    if (!messageId) return;
    await this.requestApi({ action: 'delete_msg', params: { message_id: Number(messageId) }, signal });
  }



  #admit(ev: NapCatEvent): void {
    const nativeEvent = ev;
    if (!this.#started) return;
    void this[endpointSpec].events.platform(napCatPlatformEventName(ev), ev).catch((error) => {
      this.#logger.warn(formatCompact({
        op: 'napcat_platform_event_failed',
        error: error instanceof Error ? error.message : String(error),
      }));
    });
    if (!isMessageEvent(ev)) {
      receiveNapCatSideEvent(
        (name, payload) => this[endpointSpec].events.emit(name, payload),
        this.#options.config.id,
        this,
        ev,
        this.#logger,
      );
      return;
    }
    if (isSelfMessage(ev)) return;
    const msgId = String(ev.message_id);
    if (!this.#inboundDeduper.shouldProcess(msgId)) return;
    // 字符串上报格式（messagePostFormat: "string"）保留原始 CQ 串：content 走 stripCqCodes，
    // reply 由 extractQuoteId 解析，at / face 以外的码按 forwarded 失败关闭（ADR 0067 D8）。
    const conversation = { ...napcatInboundConversation(String(this.#options.id), ev), endpoint: this[endpointSpec].identity };
    const nickname = senderNickname(ev);
    const mentioned = isNapCatBotMentioned(ev);
    const quoteId = extractQuoteId(ev);
    const segments = Array.isArray(ev.message) ? toCanonicalSegments(ev.message) : undefined;
    const platform = napcatSenderStanding(ev);
    void this[endpointSpec].events.message({
      event: nativeEvent,
      ...(typeof nativeEvent.time === 'number' ? { platformSentAt: nativeEvent.time * 1000 } : {}),
      conversation,
      message: { conversation, id: msgId },
      content: formatInboundContent(ev),
      ...(segments?.length ? { segments } : {}),
      sender: {
        id: senderUserId(ev),
        name: nickname,
        ...(platform ? { platform } : {}),
      },
      endpointId: this.#options.config.id,
      ...(mentioned ? { mentioned: true } : {}),
      ...(quoteId ? { replyTo: { id: quoteId } } : {}),
      ...(isCqStringRelayed(ev) ? { forwarded: true } : {}),
      metadata: Object.freeze({
        message_type: ev.message_type,
        user_id: ev.user_id != null ? String(ev.user_id) : undefined,
        group_id: ev.group_id != null ? String(ev.group_id) : undefined,
        time: ev.time,
        self_id: ev.self_id != null ? String(ev.self_id) : undefined,
        role: ev.sender?.role,
        ...(nickname ? { nickname } : {}),
      }),
    }).catch((err) => {
      this.#logger.warn(formatCompact({
        op: 'napcat_gateway_receive_failed',
        target: `${conversation.kind}:${conversation.id}`,
        error: err instanceof Error ? err.message : String(err),
      }));
    });
  }

  #setupRoutes(): void {
    const path = this.#options.config.post_path;
    this.#routeReleases.push(
      this.#options.http.route('POST', path, (request, context) => this.#handlePost(request, context), { summary: 'NapCat HTTP event callback', tags: ['napcat'] }),
    );
  }

  async #handlePost(request: Request, context: Pick<RouteContext, 'url' | 'remoteAddress'>): Promise<Response> {
    try {
      const { access_token: accessToken } = this.#options.config;
      const signature = accessToken ? request.headers.get('x-signature') : null;
      const admitted = verifyNapCatAccessToken(accessToken, { headers: request.headers, url: context.url, remoteAddress: context.remoteAddress });
      const raw = admitted || signature ? await readTextBody(request) : '';
      if (!admitted && !verifyNapCatSignature(accessToken, signature, raw)) {
        return new Response(JSON.stringify({ message: 'Unauthorized' }), { status: 403, headers: { 'Content-Type': 'application/json' } });
      }
      let ev: NapCatEvent;
      try {
        ev = JSON.parse(raw) as NapCatEvent;
      } catch {
        return new Response(JSON.stringify({ message: 'Invalid JSON' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
      }
      if (this.#open) {
        void this[endpointSpec].events.run(() => { if (!this.#health.observe(ev)) this.ingest(ev); }).catch((error: unknown) => {
          this.#logger.debug(formatCompact({ op: 'napcat_receive_failed', error: error instanceof Error ? error.message : String(error) }));
        });
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    } catch (error) {
      this.#logger.error('NapCat HTTP webhook error:', error);
      return new Response(JSON.stringify({ message: 'Internal Server Error' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
    }
  }
}

function napCatPlatformEventName(ev: NapCatEvent): string {
  return [ev.post_type, ev.message_type ?? ev.notice_type ?? ev.request_type, ev.sub_type]
    .filter(Boolean)
    .join('.');
}
