import { EndpointDeliveryError } from '@zhin.js/im';
import { createNapCatEndpointControl } from './control.js';
import { toCanonicalSegments } from '@zhin.js/core';
/**
 * NapCat reverse WSS endpoint — accepts inbound WebSocket from NapCat.
 */
import {
  createEndpointSpecification, endpointSpec, type Endpoint, type EndpointSpecification,
  createEndpointLifecycle,
  type EndpointLifecycle,
  type EndpointControl,
  type EndpointManagement,
  type EndpointSendRequest,
  type EndpointTransportState,
} from 'zhin.js/adapter';
import { verifyProtocolAccessToken, type HttpHost, type WsConnection } from '@zhin.js/http';
import { formatCompact, getAdapterLogger } from '@zhin.js/logger';
import type { CapabilityId } from 'zhin.js';
import { createOneBotConnectionHealth, oneBotPeerRefusal, type OneBotConnectionHealth } from '@zhin.js/adapter/onebot';
import { createNapCatEndpointManagement } from './endpoint-management.js';
import { createNapcatSelfProfile } from './self-profile.js';
import {
  InboundMessageDeduper,
  isNapCatBotMentioned,
  isSelfMessage,
} from './napcat-inbound.js';
import {
  buildSendAction,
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
  type NapCatWssConfig,
} from './protocol.js';
import { receiveNapCatSideEvent } from './side-event-dispatch.js';
import { createNapCatContentPort } from './onebot-get-msg.js';
import { NapcatClient } from './client.js';
import { socketOfConnection, type NapCatWsSocket } from './ws-types.js';

export interface NapCatWssEndpointOptions {
  readonly id: CapabilityId;
  readonly signal?: AbortSignal;
  /** Ask `get_status` after connecting and while the account is offline (enabled by the Adapter factory). */
  readonly probeLoginInfo?: boolean;
  readonly http: HttpHost;
  readonly config: NapCatWssConfig;
}

export class NapCatWssEndpoint extends NapcatClient implements Endpoint {
  readonly [endpointSpec]: EndpointSpecification;
  readonly #logger!: ReturnType<typeof getAdapterLogger>;

  readonly #options: NapCatWssEndpointOptions;
  readonly #inboundDeduper = new InboundMessageDeduper();
  readonly #management: EndpointManagement = createNapCatEndpointManagement(this);
  readonly #control: EndpointControl = createNapCatEndpointControl(request => this.requestApi(request), (id, signal) => this.#recallMessage(id, signal));
  readonly #content = createNapCatContentPort(request => this.requestApi(request));
  readonly #connectionLifecycle: EndpointLifecycle;
  readonly #health: OneBotConnectionHealth;
  #wsRelease?: () => void;
  #connectionTask = Promise.resolve();
  #open = false;
  #started = false;
  #stopped = false;

  constructor(options: NapCatWssEndpointOptions) {
    super({ config: options.config, signal: options.signal });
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
    this.#connectionLifecycle = createEndpointLifecycle({
      name: `${options.config.id}:inbound`,
      reconnect: false,
      heartbeat: { intervalMs: options.config.heartbeat_interval, watchdogMisses: 2 },
    });
  }

  get #transportState(): EndpointTransportState {
    if (this.#stopped) return 'stopped';
    if (!this.#started) return 'idle';
    if (this.#connectionLifecycle.state === 'closed') return 'closed';
    if (this.transportSocket?.readyState === 1) return 'open';
    return this.#connectionLifecycle.state === 'connecting' ? 'connecting' : 'idle';
  }

  protected override get actionSocket(): NapCatWsSocket | undefined {
    return this.#connectionLifecycle.state === 'closed' ? undefined : this.transportSocket;
  }

  async #start(): Promise<void> {
    if (this.#started) return;
    this.#stopped = false;
    this.#started = true;
    if (!this.#options.config.access_token) {
      // 未配 access_token 时只接受本机回环连接（verifyProtocolAccessToken）。
      this.#logger.warn(formatCompact({
        endpoint: this.#options.config.id,
        mode: 'wss',
        ok: false,
        error: 'missing access_token: only loopback peers are accepted',
      }));
    }
    // The peer authenticates with this endpoint's own access_token, not a Console credential.
    const handle = this.#options.http.ws(this.#options.config.path, { auth: 'protocol' });
    this.#wsRelease = handle.onConnection((connection) => {
      this.#connectionTask = this.#connectionTask
        .then(() => this.#acceptConnection(connection))
        .catch((error) => {
          this.#logger.warn(formatCompact({
            op: 'wss_connection_failed',
            endpoint: this.#options.config.id,
            error: error instanceof Error ? error.message : String(error),
          }));
        });
    });
    this.#logger.info(formatCompact({
      op: 'listen',
      endpoint: this.#options.config.id,
      mode: 'wss',
      path: this.#options.config.path,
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
    this.#wsRelease?.();
    this.#wsRelease = undefined;
    await this.#connectionTask;
    await this.#connectionLifecycle.stop();
    this.#health.disconnected();
    this.rpc.disconnect();
    this.#inboundDeduper.clear();
    this.transportSocket = undefined;
    this.#started = false;
  }

  async #send({ conversation, payload, signal }: EndpointSendRequest): Promise<string> {
    const message = formatOutboundSegments(payload);
    const { action, params } = buildSendAction(napcatOutboundTarget(conversation), message);
    const data = await this.requestApi({ action, params, signal }) as { message_id?: number | string } | undefined;
    const rawId = data?.message_id;
    if ((typeof rawId !== 'number' && typeof rawId !== 'string') || String(rawId).trim() === '' || (typeof rawId === 'number' && !Number.isFinite(rawId))) {
      throw new EndpointDeliveryError('delivery_unconfirmed', 'Message delivery is unconfirmed: platform returned no message_id', 'unknown');
    }
    return String(rawId);
  }

  async #recallMessage(messageId: string, signal?: AbortSignal): Promise<void> {
    if (!messageId) return;
    await this.requestApi({ action: 'delete_msg', params: { message_id: Number(messageId) }, signal });
  }



  #admit(ev: NapCatEvent): void {
    const nativeEvent = ev;
    if (!this.#open && !this.#started) return;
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

  async #acceptConnection(connection: WsConnection): Promise<void> {
    if (!this.#started || this.#stopped) {
      connection.close();
      return;
    }
    if (!verifyProtocolAccessToken(this.#options.config.access_token, connection)) {
      this.#health.refused(oneBotPeerRefusal(this.#options.config.access_token, connection));
      connection.close(4003, 'Unauthorized');
      return;
    }
    const socket = socketOfConnection(connection);
    await this.#connectionLifecycle.stop();
    this.#health.disconnected();
    this.rpc.disconnect('Connection replaced');
    await this.#connectionLifecycle.start(async (lifecycleHandle) => {
      this.transportSocket = socket;
      lifecycleHandle.onForceClose(() => {
        if (this.transportSocket === socket) {
          this.rpc.disconnect();
        }
        try {
          socket.close();
          socket.terminate?.();
        } catch {
          /* ignore */
        }
      });
      // Dead-peer detection is the Host transport's keepalive (protocol ping / pong).
      socket.on('message', (data) => {
        if (this.transportSocket !== socket || this.#connectionLifecycle.state === 'closed') return;
        this.#connectionLifecycle.notifyHeartbeatAck();
        this.rpc.receive(data, event => { if (!this.#health.observe(event)) this.ingest(event); });
      });
      socket.on('error', (error) => {
        if (this.transportSocket !== socket) return;
        this.#logger.warn(formatCompact({ op: 'ws_error', error: String(error) }));
      });
      socket.on('close', () => {
        if (this.transportSocket !== socket) return;
        this.transportSocket = undefined;
        this.rpc.disconnect();
        this.#health.disconnected();
        lifecycleHandle.notifyClosed(new Error('NapCat reverse WebSocket closed'));
      });
    });
    if (this.transportSocket === socket) this.#health.connected();
    this.#logger.debug(formatCompact({
      endpoint: this.#options.config.id,
      mode: 'wss',
      peer: connection.remoteAddress,
    }));
  }
}

function napCatPlatformEventName(ev: NapCatEvent): string {
  return [ev.post_type, ev.message_type ?? ev.notice_type ?? ev.request_type, ev.sub_type]
    .filter(Boolean)
    .join('.');
}
