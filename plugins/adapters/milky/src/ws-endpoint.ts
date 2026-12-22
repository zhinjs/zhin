import { createMilkySelfProfile } from './self-profile.js';
import { createMilkyEndpointControl, milkyReactionNotice } from './reaction.js';
/**
 * Milky WS client endpoint — outbound connect to Milky protocol server.
 */
import WebSocket from 'ws';
import {
  createEndpointSpecification, endpointSpec, type Endpoint, type EndpointSpecification,
  createEndpointLifecycle,
  type EndpointConnectHandle,
  type EndpointControl,
  type EndpointLifecycle,
  type EndpointManagement,
  type EndpointSendRequest,
} from 'zhin.js/adapter';
import { formatCompact, getAdapterLogger } from '@zhin.js/logger';
import type { CapabilityId } from 'zhin.js';
import { createMilkyEndpointManagement } from './endpoint-management.js';
import {
  createMilkyActionCaller, readMilkyResponse, type MilkyActionCaller,
  milkyClientOptions,
  forwardMilkyClientEvents,
  MilkyClient,
} from './client.js';
import {
  buildSendAction,
  buildWsConnectOptions,
  callApi,
  extractInboundAudioUrl,
  formatInboundContent,
  formatInboundMessageId,
  formatInboundSegments,
  formatOutboundMessageId,
  formatOutboundSegments,
  isMentioned,
  milkyInboundConversation,
  milkySenderStanding,
  parseMessageReceiveData,
  parseMilkyMessageId,
  senderNickname,
  type MilkyEvent,
  type MilkyIncomingMessage,
  type MilkyWsConfig,
} from './protocol.js';
import type { MilkyWsCreateOptions, MilkyWsSocket } from './ws-types.js';

const WS_OPEN = 1;

/** `ws` waits forever for an upgrade reply by default, which would stall the reconnect loop for good. */
const WS_HANDSHAKE_TIMEOUT_MS = 30_000;

export interface MilkyWsEndpointOptions {
  readonly id: CapabilityId;
  readonly signal?: AbortSignal;
  readonly config: MilkyWsConfig;
  readonly createWebSocket?: (
    url: string,
    options: MilkyWsCreateOptions,
  ) => MilkyWsSocket;
  readonly callApi?: typeof callApi;
}

export class MilkyWsEndpoint extends MilkyClient implements Endpoint {
  readonly [endpointSpec]: EndpointSpecification;
  #open = false;
  readonly #logger!: ReturnType<typeof getAdapterLogger>;

  readonly #options: MilkyWsEndpointOptions;
  readonly #management: EndpointManagement;
  readonly #call: MilkyActionCaller;
  readonly #control: EndpointControl = createMilkyEndpointControl((request) => this.#call(request), (id, signal) => this.#recallMessage({ id, signal }));
  readonly #lifecycle: EndpointLifecycle;
  #ws?: MilkyWsSocket;
  #clientSocketRelease?: () => void;

  constructor(options: MilkyWsEndpointOptions) {
    const call = createMilkyActionCaller({ config: options.config, request: options.callApi ?? callApi, signal: options.signal });
    super(milkyClientOptions({ config: options.config, call }));
    this.#call = call;
    this.#logger = getAdapterLogger('milky', options.config.id);
    this.#options = options;
    this.#management = createMilkyEndpointManagement({
      callApi: request => call(request).then(response => readMilkyResponse(response, request.action)),
    });
    const readTransportState = () => this.#lifecycle.state;
    this[endpointSpec] = createEndpointSpecification(this, {
      name: options.config.id,
      // Media URLs the protocol server hands out may use its own port (#1250 第 48 批).
      inboundMedia: Object.freeze({ origins: () => [options.config.baseUrl] }),
      start: () => this.#start(), open: () => { this.#open = true; },
      close: () => { this.#close(); }, stop: () => this.#stop(),
      send: request => this.#send(request),
      management: this.#management, control: this.#control,
      profile: createMilkySelfProfile({ call: request => call(request).then(response => readMilkyResponse(response, request.action)),
        reportAccount: id => this[endpointSpec].reportSelfUserId(id) }),
      get transportState() { return readTransportState(); },
    });
    forwardMilkyClientEvents(this, (name, payload) => {
      void this[endpointSpec].events.run(() => {
        if (!this.#open && !this.#lifecycle.started) return;
        void this[endpointSpec].events.platform(name, payload).catch(error => this.#warnPlatformEvent(error));
        if (name === 'event') this.#admitRaw(payload as MilkyEvent);
      }).catch(error => this.#warnPlatformEvent(error));
    });
    this.#lifecycle = createEndpointLifecycle({
      name: options.config.id,
      // reconnect_interval 旧语义为固定间隔：multiplier 1 + 无 jitter + 不封顶
      reconnect: {
        initialIntervalMs: options.config.reconnect_interval,
        multiplier: 1,
        maxIntervalMs: Number.MAX_SAFE_INTEGER,
        jitterMs: 0,
      },
      heartbeat: { intervalMs: options.config.heartbeat_interval, watchdogMisses: 2 },
    });
  }

  async #start(): Promise<void> {
    if (this.#lifecycle.started) return;
    await this.#lifecycle.start((handle) => this.#connect(handle));
  }

  #close(): void {
    this.#open = false;
    this.#clientSocketRelease?.();
    this.#clientSocketRelease = undefined;
  }

  async #stop(): Promise<void> {
    this.#close();
    await this.#lifecycle.stop();
    if (this.#ws) {
      try {
        this.#ws.close();
      } catch {
        /* ignore */
      }
      this.#ws = undefined;
    }
  }

  async #send({ conversation, payload, signal }: EndpointSendRequest): Promise<string> {
    const message = formatOutboundSegments(payload);
    const { action, params } = buildSendAction(conversation, message);
    const data = readMilkyResponse<{ message_seq?: number }>(await this.#call({ action, params, signal }), action);
    const messageId = formatOutboundMessageId(conversation, data?.message_seq);
    this.#logger.debug(formatCompact({
      op: 'milky_send',
      endpoint: this.#options.config.id,
      target: `${conversation.kind}:${conversation.id}`,
      messageId,
    }));
    return messageId;
  }

  async #recallMessage({ id, signal }: { readonly id: string; readonly signal?: AbortSignal }): Promise<void> {
    const parsed = parseMilkyMessageId(id);
    if (!parsed) throw new Error(`Invalid message id: ${id}`);
    if (parsed.message_scene === 'group') {
      readMilkyResponse(await this.#call({ action: 'recall_group_message', signal, params: {
        group_id: parsed.peer_id,
        message_seq: parsed.message_seq,
      } }), 'recall_group_message');
    } else {
      readMilkyResponse(await this.#call({ action: 'recall_private_message', signal, params: {
        user_id: parsed.peer_id,
        message_seq: parsed.message_seq,
      } }), 'recall_private_message');
    }
  }

  #admitRaw(event: MilkyEvent): void {
    if (event.self_id != null) this[endpointSpec].reportSelfUserId(String(event.self_id));
    const reaction = milkyReactionNotice(event, this.#options.config.id);
    if (reaction) {
      void this[endpointSpec].events.emit('notice.receive', reaction).catch((error: unknown) => this.#warnPlatformEvent(error));
      return;
    }
    const data = parseMessageReceiveData(event);
    if (!data) return;
    this.#admitMessage(data, event);
  }

  #warnPlatformEvent(error: unknown): void {
    this.#logger.warn(formatCompact({
      op: 'milky_platform_event_failed',
      error: error instanceof Error ? error.message : String(error),
    }));
  }

  #admitMessage(data: MilkyIncomingMessage, event: MilkyEvent): void {
    const conversation = { ...milkyInboundConversation(String(this.#options.id), data), endpoint: this[endpointSpec].identity };
    const target = `${conversation.kind}:${conversation.id}`;
    const content = formatInboundContent(data);
    const segments = formatInboundSegments(data);
    const audioUrl = extractInboundAudioUrl(data);
    const nickname = senderNickname(data);
    const platform = milkySenderStanding(data);
    const mentioned = isMentioned(data, event.self_id);
    void this[endpointSpec].events.message({
      event,
      ...(typeof event.time === 'number' ? { platformSentAt: event.time * 1000 } : {}),
      conversation,
      message: { conversation, id: formatInboundMessageId(data) },
      content,
      segments,
      sender: { id: String(data.sender_id), name: nickname, ...(platform ? { platform } : {}) },
      endpointId: this.#options.config.id,
      ...(mentioned ? { mentioned: true } : {}),
      metadata: Object.freeze({
        message_scene: data.message_scene,
        peer_id: String(data.peer_id),
        sender_id: String(data.sender_id),
        message_seq: data.message_seq,
        time: data.time ?? event.time,
        self_id: event.self_id != null ? String(event.self_id) : undefined,
        ...(nickname ? { nickname } : {}),
      }),
    }).catch((err) => {
      this.#logger.warn(formatCompact({
        op: 'milky_gateway_receive_failed',
        target,
        error: err instanceof Error ? err.message : String(err),
      }));
    });
  }

  async #connect(handle: EndpointConnectHandle): Promise<void> {
    const { url, headers, safeUrl } = buildWsConnectOptions(this.#options.config);
    const create = this.#options.createWebSocket
      ?? ((connectUrl: string, options: MilkyWsCreateOptions) =>
        new WebSocket(connectUrl, { headers: options.headers, handshakeTimeout: WS_HANDSHAKE_TIMEOUT_MS }) as unknown as MilkyWsSocket);

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const ws = create(url, { headers });
      this.#ws = ws;
      handle.onForceClose(() => {
        try {
          ws.close();
          // A half-open peer never answers the close frame: drop the socket so `close` fires now.
          ws.terminate?.();
        } catch {
          /* ignore */
        }
      });

      ws.on('open', () => {
        if (settled) return;
        settled = true;
        if (!this.#options.config.access_token) {
          this.#logger.warn(formatCompact({
            endpoint: this.#options.config.id,
            ok: false,
            error: 'missing access_token',
          }));
        }
        this.#logger.debug(formatCompact({
          endpoint: this.#options.config.id,
          mode: 'ws',
          url: safeUrl,
        }));
        // stop-during-connect 竞态：已停止则不再武装心跳（基座 stop 已清理定时器）
        if (this.#lifecycle.started) {
          this.#lifecycle.startHeartbeat(() => {
            try {
              if (ws.readyState === WS_OPEN) ws.ping?.();
            } catch {
              /* ignore */
            }
          });
        }
        resolve();
      });

      this.#clientSocketRelease?.();
      const releaseClientSocket = this.acceptWebSocket(ws);
      this.#clientSocketRelease = releaseClientSocket;

      const alive = () => {
        if (this.#ws === ws) this.#lifecycle.notifyHeartbeatAck();
      };
      ws.on('pong', alive);
      ws.on('message', alive);

      ws.on('close', (code, reason) => {
        releaseClientSocket();
        // A late close of a replaced socket must not detach the current one.
        if (this.#clientSocketRelease === releaseClientSocket) this.#clientSocketRelease = undefined;
        const reasonStr = typeof reason === 'string'
          ? reason
          : Buffer.isBuffer(reason)
            ? reason.toString()
            : String(reason ?? '');
        const codeNum = typeof code === 'number' ? code : Number(code ?? 0);
        const codeHint = codeNum === 1005
          ? ' [无状态，多为服务端/代理未发 close 帧即断开]'
          : codeNum === 1006
            ? ' [异常关闭]'
            : '';
        this.#logger.warn(formatCompact({
          op: 'disconnect',
          code: codeNum,
          error: `${reasonStr || 'closed'}${codeHint}`,
          reconnect_ms: this.#options.config.reconnect_interval,
        }));
        // 基座语义：仅曾 open 的连接才武装重连；初始连接失败由 start() 的 catch 复位
        handle.notifyClosed(new Error(`Milky WS 关闭: ${codeNum} ${reasonStr}`));
        if (!settled) {
          settled = true;
          reject(new Error(`Milky WS 关闭: ${codeNum} ${reasonStr}`));
        }
      });

      ws.on('error', (err) => {
        const error = err instanceof Error ? err : new Error(String(err));
        this.#logger.warn(formatCompact({
          op: 'ws_error',
          endpoint: this.#options.config.id,
          ok: false,
          error: error.message,
        }));
        if (!settled) {
          settled = true;
          reject(error);
        }
      });
    });
  }

}
