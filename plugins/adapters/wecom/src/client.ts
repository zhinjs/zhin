import { EventEmitter } from 'node:events';
/**
 * WecomClient — lifecycle, outbound send, inbound admit, OpenAPI helpers for agent tools.
 */
import {
  createRecallEndpointControl,
  createEndpointOperation,
  type EndpointOperationOptions,
  type EndpointControl,
  type EndpointSendRequest,
  endpointUnreachableError,
} from 'zhin.js/adapter';
import type { HttpHost, HttpRouteRegistration } from '@zhin.js/http';
import { formatCompact, getAdapterLogger, redactSecretText } from '@zhin.js/logger';
import { isOutboundMediaRefused, outboundMediaNotice, type OutboundMediaFetcher } from '@zhin.js/core';
import type { CapabilityId } from 'zhin.js';
import {
  buildMediaUploadForm,
  readOutboundImageMedia,
  resolveMediaBinary,
  type WecomMediaUploadResult,
} from './media-upload.js';
import {
  buildSendRequestBody,
  formatInboundContent,
  formatOutboundBody,
  resolveChatType,
  wecomInboundConversation,
  type AccessToken,
  type ResolvedWecomConfig,
  type WecomApiResponse,
  type WecomMessage,
} from './protocol.js';
import { registerWecomWebhookRoutes } from './webhook.js';
import { receiveWecomSideEvent } from './side-event-dispatch.js';
import { createWecomInboundMediaFetcher } from './inbound-media.js';

export type WecomFetch = (
  url: string,
  init?: {
    readonly method?: string;
    readonly headers?: Record<string, string>;
    readonly body?: string | FormData;
    readonly redirect?: RequestRedirect;
    readonly signal?: AbortSignal;
  },
) => Promise<{
  readonly ok: boolean;
  readonly status: number;
  readonly headers?: { get(name: string): string | null };
  readonly body?: import('./inbound-media.js').WecomInboundMediaStreamBody | null;
  text(): Promise<string>;
  json(): Promise<unknown>;
  arrayBuffer?(): Promise<ArrayBuffer>;
}>;

export interface WecomEndpointOptions {
  readonly id: CapabilityId;
  readonly http?: HttpHost;
  readonly config: ResolvedWecomConfig;
  readonly fetch?: WecomFetch;
  /** Downloads outbound media URLs on this host; defaults to core `fetchOutboundMedia` (tests inject one). */
  readonly fetchMedia?: OutboundMediaFetcher;
}

export interface WecomClientApi {
  getUserInfo(userId: string): Promise<unknown>;
  getDepartmentUsers(deptId: number): Promise<unknown[]>;
  getDepartmentList(deptId?: number): Promise<unknown[]>;
  sendTextMessage(userId: string, content: string): Promise<boolean>;
}

/** WeCom API surface exposed to plugin events without Endpoint lifecycle methods. */

/**
 * 企业微信服务端 API 无 bot 群列表/群成员列表接口（客户群接口属「客户联系」
 * 独立授权域，非 bot 社交面），好友/频道概念亦不存在；
 * 因此本 endpoint 不暴露 EndpointManagement（Console 社交面 RPC 对该平台保持未接线）。
 */
export class WecomClient extends EventEmitter {
  readonly #logger!: ReturnType<typeof getAdapterLogger>;

  readonly #options: WecomEndpointOptions;
  protected readonly endpointControl: EndpointControl = createRecallEndpointControl((id, signal) => this.recallMessage(id, { signal }));
  protected readonly endpointInboundMedia: import('zhin.js/adapter').EndpointInboundMediaPort = Object.freeze({
    fetchMedia: createWecomInboundMediaFetcher({
      getAccessToken: async () => {
        await this.#ensureAccessToken();
        return this.#accessToken.access_token;
      },
      fetchImpl: (url, init) => this.#fetch(url, init),
    }),
  });
  readonly #fetch: WecomFetch;
  #routeReleases: HttpRouteRegistration[] = [];
  #accessToken: AccessToken = { access_token: '', expires_in: 0, timestamp: 0 };
  #refreshPromise: Promise<string> | null = null;
  #open = false;
  #started = false;

  protected configName(): string { return this.#options.config.id; }
  get transportState(): import('zhin.js/adapter').EndpointTransportState { return this.#started ? 'open' : 'stopped'; }
  protected executionSignal?: AbortSignal;
  protected setExecutionSignal(signal: AbortSignal): void { this.executionSignal = signal; }
  /** Native protocol work runs here; Endpoint attaches the framework receipt without replacing SDK APIs. */
  protected receiveInboundCallback<T>(receive: () => T | Promise<T>): Promise<T> {
    try { return Promise.resolve(receive()); } catch (error) { return Promise.reject(error); }
  }
  protected publishEvent(name: string, payload: unknown): Promise<unknown> { this.emit(name, payload); return Promise.resolve(); }
  protected publishAccepted(name: string, payload: unknown): Promise<void> { return this.publishEvent(name, payload).then(() => undefined); }
  protected publishPlatform(name: string, event: unknown): Promise<unknown> { this.emit(name, event); return Promise.resolve(); }

  constructor(options: WecomEndpointOptions) {
    super();
    this.#logger = getAdapterLogger('wecom', options.config.id);
    this.#options = options;
    const transportFetch = options.fetch ?? globalThis.fetch;
    this.#fetch = (url, init) => {
      this.executionSignal?.throwIfAborted();
      return transportFetch(url, { ...init, ...(this.executionSignal ? { signal: init?.signal ? AbortSignal.any([this.executionSignal, init.signal]) : this.executionSignal } : {}) });
    };
  }

  /** Used by webhook handler. */
  get isOpen(): boolean {
    return this.#open;
  }

  get config(): ResolvedWecomConfig {
    return this.#options.config;
  }

  protected async connectTransport(signal?: AbortSignal): Promise<void> {
    if (signal) { this.setExecutionSignal(signal); signal.throwIfAborted(); }
    if (this.#started) return;
    this.#started = true;
    try {
      await this.#refreshAccessToken();
      this.executionSignal?.throwIfAborted();
      if (!this.#options.http) throw new Error('WeCom webhook requires HttpHost');
      this.#routeReleases.push(...registerWecomWebhookRoutes(this.#options.http, this));
      this.#logger.debug(formatCompact({
        endpoint: this.#options.config.id,
        op: 'webhook',
        path: this.#options.config.webhookPath,
      }));
    } catch (error) {
      await this.disconnectTransport();
      this.#logger.error('Failed to connect WeCom endpoint:', error);
      throw error;
    }
  }

  protected openInput(): void {
    this.#open = true;
  }

  protected closeInput(): void {
    this.#open = false;
  }

  protected async disconnectTransport(): Promise<void> {
    this.#open = false;
    for (const release of this.#routeReleases.splice(0)) release();
    this.#started = false;
    this.#logger.debug(formatCompact({ op: 'disconnect' }));
  }

  protected async sendPayload({ conversation, payload, locale, signal }: EndpointSendRequest): Promise<string> {
    const materialized = await createEndpointOperation({ signal }).prepare(() => this.#materializeOutboundMedia(payload, { signal }));
    const content = formatOutboundBody(materialized, locale);
    const body = buildSendRequestBody(
      conversation.id,
      content,
      this.#options.config.agentId,
    );
    const data = await this.#request('/cgi-bin/message/send', {
      method: 'POST',
      body,
      signal,
    });
    if (data.errcode !== 0) {
      throw new Error(`Failed to send message: ${data.errmsg} (${data.errcode})`);
    }
    this.#logger.debug(formatCompact({ op: 'send', to: `${conversation.kind}:${conversation.id}`,
    }));
    return (data.msgid as string) || `${Date.now()}`;
  }

  async recallMessage(messageId: string, { signal }: EndpointOperationOptions = {}): Promise<void> {
    if (!messageId) return;
    await this.#request('/cgi-bin/message/recall', {
      method: 'POST',
      body: { msgid: messageId },
      signal,
    });
  }

  /**
   * message/send 的 image 段只接受 media_id：canonical MediaRef 按 kind 投递——
   * file（平台不透明引用）直用为 media_id；base64/本地路径/URL 先经
   * /cgi-bin/media/upload 物化；上传失败降级为文本（alt 优先），不阻断发送。
   * 无 canonical MediaRef 的媒体段 warn + 丢弃。
   */
  async #materializeOutboundMedia(payload: unknown, request: EndpointOperationOptions): Promise<unknown> {
    if (!Array.isArray(payload)) return payload;
    const items = await Promise.all(payload.map(async (item) => {
      if (typeof item === 'string' || !item || typeof item !== 'object') return item;
      const seg = item as { type?: unknown; data?: Record<string, unknown> };
      if (seg.type !== 'image') return item;
      const data = seg.data ?? {};
      const media = readOutboundImageMedia(data);
      if (!media) {
        this.#logger.warn(formatCompact({
          op: 'wecom_outbound_media_dropped',
          endpoint: this.#options.config.id,
          type: 'image',
          reason: 'missing_media_ref',
        }));
        return null;
      }
      if (media.kind === 'file') {
        return { type: 'image', data: { media_id: media.value } };
      }
      try {
        const mediaId = await this.#uploadMedia({ media, signal: request.signal });
        return { type: 'image', data: { media_id: mediaId } };
      } catch (error) {
        if (request.signal?.aborted) throw error;
        // #1250 第 46 批：URL 被本机抓取策略拒绝（已由 core 记录主机名）→ 说明文字，消息照常发出。
        if (isOutboundMediaRefused(error)) return { type: 'text', data: { text: outboundMediaNotice('image') } };
        this.#logger.warn(formatCompact({
          op: 'wecom_media_upload_failed',
          endpoint: this.#options.config.id,
          error: error instanceof Error ? error.message : String(error),
        }));
        const alt = typeof data.alt === 'string' && data.alt ? data.alt : '[image]';
        return { type: 'text', data: { text: alt } };
      }
    }));
    return items.filter((item) => item !== null);
  }

  /** POST /cgi-bin/media/upload（临时素材，3 天有效），返回 media_id。 */
  async #uploadMedia({ media, signal }: WecomMediaUploadRequest): Promise<string> {
    await createEndpointOperation({ signal }).prepare(() => this.#ensureAccessToken());
    const binary = await createEndpointOperation({ signal }).prepare(() => resolveMediaBinary(media, { signal, ...(this.#options.fetchMedia ? { fetchMedia: this.#options.fetchMedia } : {}) }));
    const form = buildMediaUploadForm(binary);
    const query = new URLSearchParams({ access_token: this.#accessToken.access_token, type: 'image' });
    const url = `${this.#options.config.apiBaseUrl}/cgi-bin/media/upload?${query.toString()}`;
    const response = await this.#fetch(url, { method: 'POST', body: form, signal: requestSignal(signal) });
    if (!response.ok) throw new Error(`WeCom media upload failed: HTTP ${response.status}`);
    const data = await response.json() as WecomMediaUploadResult;
    if (data.errcode === 0 && data.media_id) return data.media_id;
    throw new Error(`WeCom media upload failed: ${data.errmsg ?? 'unknown'} (${data.errcode ?? '?'})`);
  }

  /** Test / internal: admit a parsed message when open (non-webhook path). */
  admit(msg: WecomMessage): void {
    if (!this.#open) return;
    void this.receiveInboundCallback(() => this.#admitMessage(msg)).catch(error => this.#logger.warn(formatCompact({ op: 'wecom_gateway_receive_failed', error: error instanceof Error ? error.message : String(error) })));
  }

  #admitMessage(msg: WecomMessage): void {
    if (!this.#open) return;
    void this.publishPlatform(msg.Event || msg.MsgType || 'event', msg.rawXml ?? msg).catch((error) => {
      this.#logger.warn(formatCompact({
        op: 'wecom_platform_event_failed',
        event: msg.Event || msg.MsgType,
        error: error instanceof Error ? error.message : String(error),
      }));
    });
    if (receiveWecomSideEvent(
      (name, payload) => this.publishEvent(name, payload),
      String(this.#options.id),
      this.#options.config.id,
      msg,
      this.#logger,
    )) {
      return;
    }
    const chatType = resolveChatType(msg.FromUserName);
    const conversation = wecomInboundConversation(String(this.#options.id), msg);
    void this.publishEvent('message.receive', {
      event: msg.rawXml ?? msg,
      conversation,
      message: { conversation, id: msg.MsgId || `${msg.CreateTime}` },
      content: formatInboundContent(msg),
      sender: { id: msg.FromUserName },
      endpointId: this.#options.config.id,
      metadata: Object.freeze({
        msgType: msg.MsgType,
        event: msg.Event,
        chatType,
        toUserName: msg.ToUserName,
        agentId: msg.AgentID,
      }),
    }).catch((err) => {
      this.#logger.warn(formatCompact({
        op: 'wecom_gateway_receive_failed',
        target: `${conversation.kind}:${conversation.id}`,
        error: err instanceof Error ? err.message : String(err),
      }));
    });
  }

  async getApplicationInfo(request: EndpointOperationOptions = {}): Promise<WecomApiResponse> {
    const response = await this.#request('/cgi-bin/agent/get', { params: { agentid: this.config.agentId }, signal: request.signal });
    if (response.errcode !== 0) {
      // #1250 b111: the platform's code and message say why (wrong agentid, IP not allowed, …).
      throw new Error(this.#safeReason(`WeCom application identity verification failed: ${platformMessage(response.errmsg)} (errcode ${response.errcode})`));
    }
    return response;
  }

  async getUserInfo(userId: string): Promise<WecomApiResponse | null> {
    try {
      const data = await this.#request('/cgi-bin/user/get', {
        params: { userid: userId },
      });
      if (data.errcode === 0) return data;
      throw new Error(`Failed to get user info: ${data.errmsg}`);
    } catch (error) {
      this.#logger.error('Failed to get user info:', error);
      return null;
    }
  }

  async getDepartmentUsers(deptId: number): Promise<unknown[]> {
    try {
      const data = await this.#request('/cgi-bin/user/simplelist', {
        params: { department_id: deptId },
      });
      if (data.errcode === 0) return (data.userlist as unknown[]) || [];
      throw new Error(`Failed to get department users: ${data.errmsg}`);
    } catch (error) {
      this.#logger.error('Failed to get department users:', error);
      return [];
    }
  }

  async getDepartmentList(deptId: number = 1): Promise<unknown[]> {
    try {
      const data = await this.#request('/cgi-bin/department/list', {
        params: { id: deptId },
      });
      if (data.errcode === 0) return (data.department as unknown[]) || [];
      throw new Error(`Failed to get department list: ${data.errmsg}`);
    } catch (error) {
      this.#logger.error('Failed to get department list:', error);
      return [];
    }
  }

  async sendTextMessage(userId: string, content: string): Promise<boolean> {
    try {
      const endpointKey = String(this.#options.id);
      await this.sendPayload({
        conversation: {
          endpoint: { id: endpointKey, adapter: endpointKey.split('\0')[0] ?? endpointKey },
          kind: resolveChatType(userId),
          id: userId,
        },
        payload: content,
      });
      return true;
    } catch (error) {
      this.#logger.error('Failed to send text message:', error);
      return false;
    }
  }

  async #request(
    path: string,
    options: {
      method?: 'GET' | 'POST';
      signal?: AbortSignal;
      params?: Record<string, string | number>;
      body?: Record<string, unknown>;
    } = {},
  ): Promise<WecomApiResponse> {
    await createEndpointOperation(options).prepare(() => this.#ensureAccessToken()).catch(rethrowUnreachable);
    options.signal?.throwIfAborted();
    const { method = 'GET', params = {}, body } = options;
    const urlParams = new URLSearchParams({
      ...Object.fromEntries(
        Object.entries(params).map(([key, value]) => [key, String(value)]),
      ),
      access_token: this.#accessToken.access_token,
    });
    const url = `${this.#options.config.apiBaseUrl}${path}?${urlParams.toString()}`;
    const response = await this.#fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: body && method === 'POST' ? JSON.stringify(body) : undefined,
      signal: requestSignal(options.signal),
    }).catch(rethrowUnreachable);
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(this.#safeReason(`WeCom API error ${response.status}: ${platformMessage(text)}`));
    }
    return await response.json() as WecomApiResponse;
  }

  async #ensureAccessToken(): Promise<void> {
    const now = Date.now();
    if (
      this.#accessToken.access_token
      && now < this.#accessToken.timestamp + (this.#accessToken.expires_in - 300) * 1000
    ) {
      return;
    }
    if (this.#refreshPromise) {
      await this.#refreshPromise;
      return;
    }
    this.#refreshPromise = this.#refreshAccessToken()
      .then(() => this.#accessToken.access_token)
      .finally(() => { this.#refreshPromise = null; });
    await this.#refreshPromise;
  }

  async #refreshAccessToken(): Promise<void> {
    const { corpId, agentSecret, apiBaseUrl } = this.#options.config;
    const query = new URLSearchParams({ corpid: corpId, corpsecret: agentSecret });
    const url = `${apiBaseUrl}/cgi-bin/gettoken?${query.toString()}`;
    // The refresh promise is shared by every sender, so it must never hang.
    const response = await this.#fetch(url, { signal: requestSignal() });
    if (!response.ok) throw new Error(`Failed to get access token (HTTP ${response.status})`);
    const data = await response.json() as WecomApiResponse;
    if (data.errcode === 0 && data.access_token) {
      this.#accessToken = {
        access_token: data.access_token,
        expires_in: data.expires_in ?? 7200,
        timestamp: Date.now(),
      };
      this.#logger.debug('Access token refreshed successfully');
      return;
    }
    // `token (…)`, not `token: …`: secret-text masking reads `token: <word>` as a credential (#1250 b111).
    const error = new Error(this.#safeReason(`Failed to get access token (errcode ${data.errcode}): ${platformMessage(data.errmsg)}`));
    // The code lets the Runtime classify the refusal as `auth` whatever the errmsg says.
    throw CREDENTIAL_ERRCODES.has(Number(data.errcode)) ? Object.assign(error, { code: 'invalid_credential' }) : error;
  }

  /**
   * An error text without this account's credentials (secret, callback token / key, access token)
   * or secret-shaped text, as one bounded line. Masked first, then cut (#1250 b111): a secret across
   * the cut is not half kept.
   */
  #safeReason(text: string): string {
    const { agentSecret, token, encodingAESKey } = this.#options.config;
    const masked = redactSecretText(redactValues(text, [agentSecret, token, encodingAESKey, this.#accessToken.access_token]))
      .replace(/\s+/g, ' ').trim();
    return masked.length > MAX_REASON_CHARS ? `${masked.slice(0, MAX_REASON_CHARS)}…` : masked;
  }
}

/** Any other failure keeps its own evidence; the request may have left this host. */
function rethrowUnreachable(error: unknown): never { throw endpointUnreachableError(error) ?? error; }

/** `gettoken` refused the corpSecret (40001) or the corpId (40013). */
const CREDENTIAL_ERRCODES: ReadonlySet<number> = new Set([40001, 40013]);

/** Longest error text {@link WecomClient} builds from a platform message (#1250 b111). */
const MAX_REASON_CHARS = 400;

/** A platform-supplied message as one line; bounded by `#safeReason` once it is masked. */
function platformMessage(value: unknown): string {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  return text || 'unknown';
}

/** Replaces every occurrence of each (non-trivial) secret value, also URL-encoded, with `***`. */
export function redactValues(text: string, secrets: readonly (string | undefined)[]): string {
  let out = text;
  for (const secret of secrets) {
    if (typeof secret !== 'string' || secret.length < 4) continue;
    for (const form of new Set([secret, encodeURIComponent(secret), new URLSearchParams({ v: secret }).toString().slice(2)])) {
      out = out.split(form).join('***');
    }
  }
  return out;
}

const REQUEST_TIMEOUT_MS = 30_000;

function requestSignal(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

export type WecomClientEventMap = Record<string, WecomMessage>;

interface WecomMediaUploadRequest extends EndpointOperationOptions {
  readonly media: Parameters<typeof resolveMediaBinary>[0];
}
