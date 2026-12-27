import { createOnebot12SelfProfile } from './self-profile.js';
import { toCanonicalSegments } from '@zhin.js/core';
/**
 * OneBot12 reverse WSS endpoint — accepts inbound WebSocket from OneBot implementation.
 */
import {
  createEndpointSpecification, endpointSpec,
  type Endpoint, type EndpointSpecification,
  createEndpointLifecycle,
  createRecallEndpointControl,
  type EndpointLifecycle,
  type EndpointControl,
  type EndpointManagement,
  type EndpointSendRequest,
  type PendingRpcRequest,
} from 'zhin.js/adapter';
import { verifyProtocolAccessToken, type HttpHost, type WsConnection } from '@zhin.js/http';
import { formatCompact, getAdapterLogger } from '@zhin.js/logger';
import type { CapabilityId } from 'zhin.js';
import { createOneBotConnectionHealth, oneBotPeerRefusal, type OneBotConnectionHealth } from '@zhin.js/adapter/onebot';
import { createOneBot12EndpointManagement } from './endpoint-management.js';
import {
  buildSendMessageParams,
  matchesOneBot12Self,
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
  type OneBot12WssConfig,
} from './protocol.js';
import { receiveOneBot12SideEvent } from './side-event-dispatch.js';
import { createOneBot12ContentPort } from './content-port.js';
import { callOnebot12Client, readOnebot12Response, onebot12ClientOptions, forwardOnebot12ClientEvents, Onebot12Client } from './client.js';
import { socketOfConnection, type OneBot12WsSocket } from './ws-types.js';
import { createOneBot12Rpc, type OneBot12Rpc } from './ws-transport.js';

export interface OneBot12WssEndpointOptions {
  readonly signal?: AbortSignal;
  readonly id: CapabilityId;
  readonly http: HttpHost;
  readonly config: OneBot12WssConfig;
}

export class OneBot12WssEndpoint extends Onebot12Client implements Endpoint {
  readonly [endpointSpec]: EndpointSpecification;
  #open = false;
  readonly #logger!: ReturnType<typeof getAdapterLogger>;

  readonly #options: OneBot12WssEndpointOptions;
  readonly #management: EndpointManagement;
  readonly #control: EndpointControl = createRecallEndpointControl((id, signal?: AbortSignal) => this.#recallMessage(id, signal));
  readonly #content;
  readonly #releaseClientEvents: () => void;
  readonly #health: OneBotConnectionHealth;
  #ws?: OneBot12WsSocket;
  #wsRelease?: () => void;
  readonly #connectionLifecycle: EndpointLifecycle;
  #connectionTask = Promise.resolve();
  readonly #rpc: OneBot12Rpc;
  #started = false;

  constructor(options: OneBot12WssEndpointOptions) {
    const rpc = createOneBot12Rpc({ endpointId: options.config.id, signal: options.signal,
      self: { platform: options.config.platform, user_id: options.config.userId },
      socket: () => this.#connectionLifecycle.state === 'closed' ? undefined : this.#ws,
    });
    super(onebot12ClientOptions(options.config, (action, params) => rpc.call({ action, params })));
    this.#rpc = rpc;
    this.#logger = getAdapterLogger('onebot12', options.config.id);
    this.#options = options;
    this.#connectionLifecycle = createEndpointLifecycle({
      name: `${options.config.id}:inbound`,
      reconnect: false,
    });
    const callApi = (request: PendingRpcRequest) => this.#rpc.call(request).then(readOnebot12Response);
    this.#management = createOneBot12EndpointManagement({ callApi });
    this.#content = createOneBot12ContentPort(callApi);
    // OneBot 12 only uses the credential half: its events carry no OneBot 11 account status.
    this.#health = createOneBotConnectionHealth({
      peer: 'OneBot 程序',
      log: (level, fields) => this.#logger[level](formatCompact({ ...fields, endpoint: options.config.id })),
    });
    const readTransportState = () => this.#connectionLifecycle.state;
    const readConnectionIssue = () => this.#health.issue;
    this[endpointSpec] = createEndpointSpecification(this, {
      name: options.config.id,
      start: () => this.#start(), open: () => { this.#open = true; },
      close: () => { this.#open = false; }, stop: () => this.#stop(),
      send: request => this.#send(request),
      get transportState() { return readTransportState(); },
      get connectionIssue() { return readConnectionIssue(); },
      management: this.#management, control: this.#control, content: this.#content,
      profile: createOnebot12SelfProfile({ call: callApi, accountId: options.config.userId, reportAccount: id => this[endpointSpec].reportSelfUserId(id) }),
    });
    this.#releaseClientEvents = forwardOnebot12ClientEvents(this, (name, payload) => {
      void this[endpointSpec].events.run(() => {
        if (!this.#open && !this.#started) return;
        void this[endpointSpec].events.platform(name, payload).catch(error => this.#warnPlatformEvent(error));
        if (name === 'event') this.#admitRaw(payload as OneBot12Event);
      }).catch(error => this.#warnPlatformEvent(error));
    });
  }

  async #start(): Promise<void> {
    if (this.#started) return;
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
    this.#started = true;
    this.#logger.info(formatCompact({
      op: 'listen',
      endpoint: this.#options.config.id,
      mode: 'wss',
      path: this.#options.config.path,
    }));
  }

  async #stop(): Promise<void> {
    this.#open = false;
    this.#wsRelease?.();
    this.#wsRelease = undefined;
    try {
      await this.#connectionTask;
      await this.#connectionLifecycle.stop();
    } finally {
      this.#rpc.dispose();
      this.#releaseClientEvents();
      this.#ws = undefined;
      this.#started = false;
    }
  }

  async #send({ conversation, payload, signal }: EndpointSendRequest): Promise<string> {
    const materialized = await uploadOneBot12MediaSegments({
      payload, signal,
      callAction: (action, params) => this.#rpc.call({ action, params, signal }).then(readOnebot12Response),
      onUploadFailed: error => {
        this.#logger.warn(formatCompact({ op: 'onebot12_upload_failed', endpoint: this.#options.config.id,
          error: error instanceof Error ? error.message : String(error) }));
      },
    });
    const message = formatOutboundSegments(materialized);
    const params = buildSendMessageParams(conversation, message);
    const data = readOnebot12Response<{ message_id?: string }>(await this.#rpc.call({ action: 'send_message', params, signal }));
    return data?.message_id ?? '';
  }

  async #recallMessage(messageId: string, signal?: AbortSignal): Promise<void> {
    if (!messageId) return;
    await this.#rpc.call({ action: 'delete_message', params: { message_id: messageId }, signal }).then(readOnebot12Response);
  }

  #admitRaw(ev: OneBot12Event): void {
    if (!matchesOneBot12Self(this.#options.config, ev)) return;
    this[endpointSpec].reportSelfUserId(ev.self.user_id);
    if (!isMessageEvent(ev)) {
      receiveOneBot12SideEvent(ev, {
        emit: (name, payload) => this[endpointSpec].events.emit(name, payload),
        endpointKey: this.#options.config.id,
        caller: { callApi: (action, params) => callOnebot12Client({ client: this, action, params }) },
        logger: this.#logger,
      });
      return;
    }
    const conversation = { ...onebot12InboundConversation(String(this.#options.id), ev), endpoint: this[endpointSpec].identity };
    const nickname = senderNickname(ev);
    const mentioned = isBotMentioned(ev);
    const quoteId = extractQuoteId(ev);
    const segments = Array.isArray(ev.message) ? toCanonicalSegments(ev.message) : undefined;
    void this[endpointSpec].events.message({
      event: ev,
      ...(typeof ev.time === 'number' ? { platformSentAt: ev.time * 1000 } : {}),
      conversation,
      message: { conversation, id: ev.message_id },
      content: formatInboundContent(ev),
      ...(segments?.length ? { segments } : {}),
      sender: { id: senderUserId(ev), name: senderNickname(ev) },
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
      this.#logger.warn(formatCompact({
        op: 'onebot12_gateway_receive_failed',
        kind: conversation.kind,
        conversationId: conversation.id,
        error: err instanceof Error ? err.message : String(err),
      }));
    });
  }

  #warnPlatformEvent(error: unknown): void {
    this.#logger.warn(formatCompact({
      op: 'onebot12_platform_event_failed',
      error: error instanceof Error ? error.message : String(error),
    }));
  }

  async #acceptConnection(connection: WsConnection): Promise<void> {
    if (!verifyProtocolAccessToken(this.#options.config.access_token, connection)) {
      this.#health.refused(oneBotPeerRefusal(this.#options.config.access_token, connection));
      connection.close(4003, 'Unauthorized');
      return;
    }
    const socket = socketOfConnection(connection);
    await this.#connectionLifecycle.stop();
    this.#rpc.disconnect('连接已替换');
    await this.#connectionLifecycle.start(async (lifecycleHandle) => {
      this.#ws = socket;
      lifecycleHandle.onForceClose(() => {
        if (this.#ws === socket) {
          this.#rpc.disconnect();
        }
        try {
          socket.close();
          socket.terminate?.();
        } catch {
          /* ignore */
        }
        if (this.#ws === socket) this.#ws = undefined;
      });
      this.#connectionLifecycle.startHeartbeat(() => {
        this.#callAction('get_status', {}).catch(() => {});
      }, this.#options.config.heartbeat_interval);
      socket.on('message', (data) => {
        if (this.#ws !== socket) return;
        this.#connectionLifecycle.notifyHeartbeatAck();
        this.#rpc.receive(data, event => {
          if (matchesOneBot12Self(this.#options.config, event)) this.ingest(event as Parameters<Onebot12Client['ingest']>[0]);
        });
      });
      socket.on('close', () => {
        if (this.#ws === socket) {
          this.#ws = undefined;
          this.#rpc.disconnect();
          this.#health.disconnected();
        }
        lifecycleHandle.notifyClosed(new Error('OneBot12 reverse WebSocket closed'));
      });
    });
    if (this.#ws === socket) this.#health.connected();
    this.#logger.debug(formatCompact({
      endpoint: this.#options.config.id,
      mode: 'wss',
      peer: connection.remoteAddress,
    }));
  }

  #callAction(action: string, params: Record<string, unknown>) {
    return this.#rpc.call({ action, params });
  }

}
