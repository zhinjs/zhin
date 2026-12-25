import { createEndpointSpecification, endpointSpec, endpointUnreachableError, type Endpoint, type EndpointSendRequest, type EndpointTransportState } from 'zhin.js/adapter';
/**
 * GithubEndpoint — lifecycle, outbound send, inbound admit.
 */
import type { HttpHost, HttpRouteRegistration } from '@zhin.js/http';
import { formatCompact, getAdapterLogger } from '@zhin.js/logger';
import type { CapabilityId, PluginDatabaseHost } from 'zhin.js';
import { EndpointDeliveryError } from '@zhin.js/im';
import { GhClient, isGhUnreachable } from './gh-client.js';
import { createGithubSelfProfile } from './self-profile.js';
import {
  enrichInboundContent,
  formatInboundContent,
  formatOutboundBody,
  githubInboundConversation,
  parseChannelId,
  type GithubInboundComment,
  type ResolvedGithubConfig,
} from './protocol.js';
import { registerGithubWebhookRoutes, type GithubWebhookEventRecord } from './webhook.js';
import { WorkspaceManager } from './workspace-manager.js';
import { lookupGithubOauthAccessToken } from './oauth-users.js';

export interface GithubEndpointOptions {
  readonly id: CapabilityId;
  readonly http?: HttpHost;
  readonly database?: PluginDatabaseHost;
  readonly config: ResolvedGithubConfig;
}

/**
 * GitHub 是代码协作面（issue/PR），无好友/群/频道等 IM 社交概念，
 * 不适用 EndpointManagement 语义端口；本 endpoint 不暴露该端口。
 */
export class GithubEndpoint extends GhClient implements Endpoint {
  readonly [endpointSpec]: Endpoint[typeof endpointSpec];
  #workspaceManager?: WorkspaceManager;
  get database() { return this.#options.database; }
  get host(): string | undefined { return this.#options.config.host; }
  async getUserOrDefaultApi(platform?: string, platformUid?: string): Promise<GhClient> {
    if (platform && platformUid) { const token = await lookupGithubOauthAccessToken(this.database, platform, platformUid); if (token) return this.withToken(token); }
    return this;
  }
  get workspaceManager(): WorkspaceManager { return this.#workspaceManager ??= new WorkspaceManager(this, this.config.workspaceRoot); }
  readonly #logger!: ReturnType<typeof getAdapterLogger>;

  readonly #options: GithubEndpointOptions;
  #routeReleases: HttpRouteRegistration[] = [];
  #open = false;
  #started = false;
  #transportState: EndpointTransportState = 'stopped';
  #webhookEvents: GithubWebhookEventRecord[] = [];
  #webhookReceivedCount = 0;
  #webhookSuccessCount = 0;
  #webhookFailureCount = 0;
  #webhookInvalidSignatureCount = 0;
  #lastWebhookAt: number | null = null;

  constructor(options: GithubEndpointOptions) {
    super({ host: options.config.host, appAuth: { appId: options.config.appId, privateKey: options.config.privateKey } });
    this.#logger = getAdapterLogger('github', options.config.id);
    this.#options = options;
    const hooks: Parameters<typeof createEndpointSpecification>[1] = {
      start: signal => this.#startFramework(signal),
      open: () => this.#openFramework(),
      close: () => this.#closeFramework(),
      stop: () => this.#stopFramework(),
      send: request => this.#sendFramework(request),
      profile: createGithubSelfProfile({ client: this, reportAccount: id => this[endpointSpec].reportSelfUserId(id) }),
    };
    Object.defineProperty(hooks, 'transportState', { get: () => this.#transportState });
    this[endpointSpec] = createEndpointSpecification(this, hooks);
  }

  get config(): ResolvedGithubConfig {
    return this.#options.config;
  }

  async #startFramework(signal: AbortSignal): Promise<void> {
    this.bindExecutionSignal(signal); signal.throwIfAborted();
    if (this.#started) return;
    this.#started = true;
    this.#transportState = 'connecting';
    try {
      const result = await this.verifyAuth();
      signal.throwIfAborted();
      if (!result.ok) throw new Error(`GitHub 认证失败: ${result.message}`);
      if (this.#options.config.webhookSecret) {
        if (!this.#options.http) {
          throw new TypeError('GitHub webhook_secret requires httpHostToken');
        }
        this.#routeReleases.push(...registerGithubWebhookRoutes(this.#options.http, this));
        this.#logger.debug(formatCompact({
          endpoint: this.#options.config.id,
          op: 'webhook',
          path: this.#options.config.webhookPath,
        }));
      } else {
        this.#logger.debug(formatCompact({
          endpoint: this.#options.config.id,
          op: 'connect',
          mode: 'api-only',
          bot: this.authenticatedUser,
        }));
      }
      this.#transportState = 'open';
    } catch (error) {
      await this.#stopFramework();
      this.#logger.error('Failed to connect GitHub endpoint:', error);
      throw error;
    }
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
    this.#transportState = 'stopped';
    this.#logger.debug(formatCompact({ op: 'disconnect' }));
  }

  async #sendFramework({ conversation, payload, signal }: EndpointSendRequest): Promise<string> {
    const parsed = parseChannelId(conversation.id);
    if (!parsed) throw new Error(`无效的 GitHub conversation ID: ${conversation.id}`);
    const text = formatOutboundBody(payload);
    const comment = { repo: parsed.repo, number: parsed.number, body: text, signal };
    const r = await (parsed.type === 'issue' ? this.createIssueComment(comment) : this.createPRComment(comment))
      // A GitHub App first fetches its installation token itself.
      .catch((error: unknown) => { throw endpointUnreachableError(error) ?? error; });
    if (!r.ok && isGhUnreachable(r.data)) {
      throw new EndpointDeliveryError('endpoint_disconnected', 'GitHub API could not be reached', 'not_sent');
    }
    if (!r.ok) throw new Error(`发送失败: ${JSON.stringify(r.data)}`);
    this.#logger.debug(formatCompact({
      op: 'github_send',
      endpoint: this.#options.config.id,
      target: `${conversation.kind}:${conversation.id}`,
      messageId: r.data.id,
    }));
    return String(r.data.id);
  }

  /** Test / internal: admit a parsed comment when open; returns whether it was admitted. */
  admit(comment: GithubInboundComment, nativeEvent: unknown = comment): boolean {
    if (!this.#open) return false;
    const botUser = this.#options.config.botLogin
      || this.getBotLogin()
      || this.authenticatedUser;
    if (botUser && comment.sender === botUser) return false;
    void this[endpointSpec].events.run(() => this.#admitComment(comment, nativeEvent)).catch(error => {
      this.#logger.warn(formatCompact({ op: 'github_gateway_receive_failed', error: error instanceof Error ? error.message : String(error) }));
    });
    return true;
  }

  #admitComment(comment: GithubInboundComment, nativeEvent: unknown = comment): void {
    if (!this.#open) return;
    const botUser = this.#options.config.botLogin
      || this.getBotLogin()
      || this.authenticatedUser;
    if (botUser && comment.sender === botUser) return;
    const conversation = githubInboundConversation(String(this.#options.id), comment);
    const content = enrichInboundContent(
      formatInboundContent(comment.content),
      this.#options.config,
      botUser ?? undefined,
      comment.repo,
    );
    void this[endpointSpec].events.emit('message.receive', {
      event: nativeEvent,
      conversation,
      message: { conversation, id: comment.id },
      content,
      sender: { id: comment.sender, name: comment.sender, ...(comment.senderAvatar ? { avatar: comment.senderAvatar } : {}) },
      endpointId: this.#options.config.id,
      metadata: Object.freeze({
        repo: comment.repo,
        kind: comment.kind,
        createdAt: comment.createdAt,
      }),
    }).catch((err) => {
      this.#logger.warn(formatCompact({
        op: 'github_gateway_receive_failed',
        target: `${conversation.kind}:${conversation.id}`,
        error: err instanceof Error ? err.message : String(err),
      }));
    });
  }

  admitPlatform(name: string, event: unknown): void {
    if (!this.#open) return;
    void this[endpointSpec].events.run(() => this[endpointSpec].events.platform(name, event)).catch((error) => {
      this.#logger.warn(formatCompact({
        op: 'github_platform_event_failed',
        event: name,
        error: error instanceof Error ? error.message : String(error),
      }));
    });
  }

  recordWebhookEvent(record: GithubWebhookEventRecord): void {
    const sanitized: GithubWebhookEventRecord = {
      ...record,
      ...(record.detail ? { detail: this.safeReason(record.detail) } : {}),
    };
    this.#webhookReceivedCount += 1;
    this.#lastWebhookAt = sanitized.timestamp;
    if (sanitized.outcome === 'invalid_signature') {
      this.#webhookInvalidSignatureCount += 1;
    }
    if (sanitized.statusCode >= 200 && sanitized.statusCode < 300 && sanitized.outcome !== 'dispatch_failed') {
      this.#webhookSuccessCount += 1;
    } else {
      this.#webhookFailureCount += 1;
    }
    this.#webhookEvents.unshift(sanitized);
    if (this.#webhookEvents.length > 50) {
      this.#webhookEvents.length = 50;
    }
  }

  getWebhookDiagnostics() {
    return {
      webhookPath: this.#options.config.webhookPath,
      secretConfigured: Boolean(this.#options.config.webhookSecret),
      routeRegistered: this.#routeReleases.length > 0,
      stats: {
        total: this.#webhookReceivedCount,
        succeeded: this.#webhookSuccessCount,
        failed: this.#webhookFailureCount,
        invalidSignature: this.#webhookInvalidSignatureCount,
        lastEventAt: this.#lastWebhookAt,
      },
      recentEvents: this.#webhookEvents.map((item) => ({ ...item })),
    };
  }
}

export function defaultCreateClient(config: ResolvedGithubConfig): GhClient {
  return new GhClient({
    host: config.host,
    appAuth: { appId: config.appId, privateKey: config.privateKey },
  });
}
