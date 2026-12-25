import { createOnebot11SelfProfile } from './self-profile.js';
import { EndpointDeliveryError } from '@zhin.js/im';
/**
 * OneBot11 reverse WSS endpoint — accepts inbound WebSocket from OneBot implementation.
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
  type EndpointTransportState,
} from 'zhin.js/adapter';
import { verifyProtocolAccessToken, type HttpHost, type WsConnection } from '@zhin.js/http';
import { formatCompact, getAdapterLogger } from '@zhin.js/logger';
import type { CapabilityId } from 'zhin.js';
import { createOneBotConnectionHealth, oneBotPeerRefusal, type OneBotConnectionHealth } from '@zhin.js/adapter/onebot';
import { createOneBot11EndpointManagement } from './endpoint-management.js';
import {
  buildSendAction,
  formatInboundContent,
  formatInboundMetadata,
  formatOutboundSegments,
  isMessageEvent,
  onebot11InboundConversation,
  senderDisplayName,
  onebot11SenderStanding,
  senderAvatar,
  senderUserId,
  type OneBot11Event,
  type OneBot11WssConfig,
} from './protocol.js';
import { receiveOneBot11SideEvent } from './side-event-dispatch.js';
import { createOneBot11ContentPort } from './content-port.js';
import { createOneBot11Rpc, type OneBot11Rpc } from './ws-transport.js';
import { socketOfConnection, type OneBot11WsSocket } from './ws-types.js';
import { probeOnebot11SelfId, resolveOnebot11SelfId } from './self-id.js';
import { callOnebot11Client, readOnebot11Response, onebot11ClientOptions, forwardOnebot11ClientEvents, Onebot11Client } from './client.js';

export interface OneBot11WssEndpointOptions {
  readonly signal?: AbortSignal;
  readonly id: CapabilityId;
  /** 连接后 best-effort 调用 get_login_info 上报账号（Adapter 工厂开启）。 */
  readonly probeLoginInfo?: boolean;
  readonly http: HttpHost;
  readonly config: OneBot11WssConfig;
}

export class OneBot11WssEndpoint extends Onebot11Client implements Endpoint {
  readonly [endpointSpec]: EndpointSpecification;
  #open = false;
  readonly #logger!: ReturnType<typeof getAdapterLogger>;

  readonly #options: OneBot11WssEndpointOptions;
  readonly #management: EndpointManagement;
  readonly #control: EndpointControl = createRecallEndpointControl((id, signal?: AbortSignal) => this.#recallMessage(id, signal));
  readonly #content;
  readonly #releaseClientEvents: () => void;
  #ws?: OneBot11WsSocket;
  #wsRelease?: () => void;
  readonly #connectionLifecycle: EndpointLifecycle;
  readonly #health: OneBotConnectionHealth;
  #connectionTask = Promise.resolve();
  readonly #rpc: OneBot11Rpc;
  readonly #profile: ReturnType<typeof createOnebot11SelfProfile>;
  #started = false;
  #stopped = false;

  constructor(options: OneBot11WssEndpointOptions) {
    const rpc = createOneBot11Rpc({ endpointId: options.config.id, signal: options.signal,
      socket: () => this.#connectionLifecycle.state === 'closed' ? undefined : this.#ws,
    });
    super(onebot11ClientOptions(options.config, (action, params) => rpc.call({ action, params })));
    this.#rpc = rpc;
    this.#logger = getAdapterLogger('onebot11', options.config.id);
    this.#options = options;
    this.#connectionLifecycle = createEndpointLifecycle({
      name: `${options.config.id}:inbound`,
      reconnect: false,
      heartbeat: { intervalMs: options.config.heartbeat_interval, watchdogMisses: 2 },
    });
    const callApi = (request: PendingRpcRequest) => this.#rpc.call(request).then(readOnebot11Response);
    this.#management = createOneBot11EndpointManagement({ callApi });
    this.#content = createOneBot11ContentPort(callApi);
    this.#profile = createOnebot11SelfProfile({ call: callApi, reportAccount: id => this[endpointSpec].reportSelfUserId(id) });
    this.#health = createOneBotConnectionHealth({
      peer: 'OneBot 程序',
      ...(options.probeLoginInfo ? { query: () => callApi({ action: 'get_status' }) } : {}),
      log: (level, fields) => this.#logger[level](formatCompact({ ...fields, endpoint: options.config.id })),
    });
    const readTransportState = () => this.#health.transportState(this.#transportState);
    const readConnectionIssue = () => this.#health.issue;
    this[endpointSpec] = createEndpointSpecification(this, {
      name: options.config.id,
      start: () => this.#start(), open: () => { this.#open = true; },
      close: () => { this.#open = false; }, stop: () => this.#stop(),
      send: request => this.#send(request),
      get transportState() { return readTransportState(); },
      get connectionIssue() { return readConnectionIssue(); },
      management: this.#management, control: this.#control, content: this.#content,
      profile: this.#profile,
    });
    this.#releaseClientEvents = forwardOnebot11ClientEvents(this, (name, payload) => {
      void this[endpointSpec].events.run(() => {
        if (this.#stopped || (!this.#open && !this.#started)) return;
        void this[endpointSpec].events.platform(name, payload).catch(error => this.#warnPlatformEvent(error));
        if (name === 'event') this.#admitRaw(payload as OneBot11Event);
      }).catch(error => this.#warnPlatformEvent(error));
    });
  }

  get #transportState(): EndpointTransportState {
    if (this.#stopped) return 'stopped';
    if (!this.#started) return 'idle';
    if (this.#connectionLifecycle.state === 'closed') return 'closed';
    if (this.#ws?.readyState === 1) return 'open';
    return this.#connectionLifecycle.state === 'connecting' ? 'connecting' : 'idle';
  }

  async #start(): Promise<void> {
    if (this.#started) return;
    this.#stopped = false;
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
    this.#stopped = true;
    this.#open = false;
    this.#wsRelease?.();
    this.#wsRelease = undefined;
    try {
      await this.#connectionTask;
      await this.#connectionLifecycle.stop();
      this.#health.disconnected();
    } finally {
      this.#rpc.dispose();
      this.#releaseClientEvents();
      this.#ws = undefined;
      this.#started = false;
      this.#profile.reportAccount(undefined);
    }
  }

  async #send({ conversation, payload, signal }: EndpointSendRequest): Promise<string> {
    const message = formatOutboundSegments(payload);
    const { action, params } = buildSendAction(conversation, message);
    const data = readOnebot11Response<{ message_id?: number | string }>(await this.#rpc.call({ action, params, signal }));
    const rawId = data?.message_id;
    if ((typeof rawId !== 'number' && typeof rawId !== 'string') || String(rawId).trim() === '' || (typeof rawId === 'number' && !Number.isFinite(rawId))) {
      throw new EndpointDeliveryError('delivery_unconfirmed', 'Message delivery is unconfirmed: platform returned no message_id', 'unknown');
    }
    return String(rawId);
  }

  async #recallMessage(messageId: string, signal?: AbortSignal): Promise<void> {
    if (!messageId) return;
    await this.#rpc.call({ action: 'delete_msg', params: { message_id: Number(messageId) }, signal }).then(readOnebot11Response);
  }


  #admitRaw(ev: OneBot11Event): void {
    const selfId = resolveOnebot11SelfId(ev.self_id);
    if (!this.#stopped && selfId) this.#profile.reportAccount(selfId);
    if (!isMessageEvent(ev)) {
      receiveOneBot11SideEvent(ev, {
        emit: (name, payload) => this[endpointSpec].events.emit(name, payload),
        endpointKey: this.#options.config.id,
        caller: { callApi: (action, params) => callOnebot11Client({ client: this, action, params }) },
        logger: this.#logger,
      });
      return;
    }
    const conversation = { ...onebot11InboundConversation(String(this.#options.id), ev), endpoint: this[endpointSpec].identity };
    const inbound = formatInboundMetadata(ev, this.#options.config.id);
    const platform = onebot11SenderStanding(ev);
    const avatar = senderAvatar(ev);
    void this[endpointSpec].events.message({
      event: ev,
      ...(typeof ev.time === 'number' ? { platformSentAt: ev.time * 1000 } : {}),
      conversation,
      message: { conversation, id: String(ev.message_id) },
      content: formatInboundContent(ev),
      sender: {
        id: senderUserId(ev),
        name: senderDisplayName(ev) || undefined,
        ...(avatar ? { avatar } : {}),
        ...(platform ? { platform } : {}),
      },
      endpointId: inbound.endpointId,
      ...(inbound.mentioned ? { mentioned: true } : {}),
      ...(inbound.replyTo ? { replyTo: inbound.replyTo } : {}),
      ...(inbound.forwarded ? { forwarded: true } : {}),
      ...(inbound.segments?.length ? { segments: inbound.segments } : {}),
      metadata: inbound.metadata,
    }).catch((err) => {
      this.#logger.warn(formatCompact({
        op: 'onebot11_gateway_receive_failed',
        target: `${conversation.kind}:${conversation.id}`,
        error: err instanceof Error ? err.message : String(err),
      }));
    });
  }

  /** Best-effort 登录账号探测；失败仅 debug，不影响连接。 */
  async #probeSelfUserId(): Promise<void> {
    const selfId = await probeOnebot11SelfId(this, (error) => {
      this.#logger.debug(formatCompact({
        op: 'onebot11_get_login_info_failed',
        error: error instanceof Error ? error.message : String(error),
      }));
    });
    if (this.#stopped || this.#transportState !== 'open') return;
    if (selfId) this.#profile.reportAccount(selfId);
  }

  #warnPlatformEvent(error: unknown): void {
    this.#logger.warn(formatCompact({
      op: 'onebot11_platform_event_failed',
      error: error instanceof Error ? error.message : String(error),
    }));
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
      // Dead-peer detection is the Host transport's keepalive (protocol ping / pong).
      socket.on('message', (data) => {
        if (this.#ws !== socket || this.#connectionLifecycle.state === 'closed') return;
        this.#connectionLifecycle.notifyHeartbeatAck();
        this.#rpc.receive(data, (ev) => {
          if (!this.#health.observe(ev)) this.ingest(ev as Parameters<Onebot11Client['ingest']>[0]);
        });
      });
      socket.on('error', (error) => {
        if (this.#ws !== socket) return;
        this.#logger.warn(formatCompact({ op: 'ws_error', error: String(error) }));
      });
      socket.on('close', () => {
        if (this.#ws !== socket) return;
        if (this.#ws === socket) {
          this.#ws = undefined;
          this.#rpc.disconnect();
        }
        this.#health.disconnected();
        lifecycleHandle.notifyClosed(new Error('OneBot11 reverse WebSocket closed'));
      });
    });
    if (this.#ws === socket) this.#health.connected();
    if (this.#options.probeLoginInfo) void this.#probeSelfUserId();
    this.#logger.debug(formatCompact({
      endpoint: this.#options.config.id,
      mode: 'wss',
      peer: connection.remoteAddress,
    }));
  }
}
