/**
 * BilibiliEndpoint — 白名单视频 / 动态 / 专栏评论轮询 + 先审再发（Experimental）。
 *
 * - 动态先经动态详情解析出评论区 (type, oid)，解析不了的动态跳过（只记日志，不猜 oid）。
 * - 入站：轮询 `x/v2/reply`，首轮只建基线；新评论按「评论楼」归 conversation 后 emit `message.receive`。
 *   可选再轮询「回复我的 / @我的」通知（`x/msgfeed/reply|at`），以 `mentioned: true` 入站。
 * - 出站：`send()` 永远只把回复放进草稿队列（review），不会调用平台写接口。
 * - 审批：`approveDraft()` 由人触发（`bili-draft send <id>` 命令），才会调用 `x/v2/reply/add` 真正发出。
 * - 风控错误码立即熔断，停止轮询与发送，不自动重试。
 */
import { EndpointDeliveryError } from '@zhin.js/im-contract';
import { avatarField, createEndpointSpecification, endpointSpec, type Endpoint, type EndpointSpecification, type EndpointSendRequest, type EndpointTransportState, type EndpointPreviousIdentity } from 'zhin.js/adapter';
import { formatCompact, getAdapterLogger } from '@zhin.js/logger';
import type { CapabilityId } from 'zhin.js';
import { generateQrCode } from 'zhin.js/qrcode';
import { BilibiliApiError, BilibiliClient, type BilibiliFetch } from './client.js';
import { createBilibiliSelfProfile } from './self-profile.js';
import { BilibiliDraftQueue, type BilibiliReplyDraft } from './drafts.js';
import {
  QR_LIFETIME_MS,
  generateLoginQr,
  isCredentials,
  pollLoginQr,
  type BilibiliCredentials,
} from './login.js';
import { BilibiliStateFiles, readJson, removeFile, writeJsonAtomic } from './storage.js';
import {
  BILIBILI_ARTICLE_COMMENT_TYPE,
  BILIBILI_COMMENT_MAX_LENGTH,
  BILIBILI_VIDEO_COMMENT_TYPE,
  bilibiliThreadConversation,
  commentAreaUrl,
  flattenReplies,
  formatOutboundText,
  notificationToComment,
  outboundReplyTarget,
  parseThreadConversationId,
  resolveDynamicCommentArea,
  threadRootOf,
  type BilibiliCommentArea,
  type BilibiliNotificationKind,
  type BilibiliResourceKind,
  bilibiliAvatarUrl,
  type BilibiliReply,
  type BilibiliEndpointConfig,
  type ResolvedBilibiliConfig,
} from './protocol.js';

const SEEN_CAPACITY = 5_000;
const QR_POLL_INTERVAL_MS = 2_000;
const CONTEXT_CAPACITY = 500;
const CONTEXT_EXCERPT = 120;

export type BilibiliReviewErrorCode =
  | 'not_found'
  | 'busy'
  | 'send_disabled'
  | 'circuit_open'
  | 'no_cookie'
  | 'rate_limited'
  | 'invalid_message'
  | 'platform_error';

/** 审批 / 发送草稿失败。草稿除 `not_found` 外都会保留在队列里。 */
export class BilibiliReviewError extends Error {
  constructor(readonly code: BilibiliReviewErrorCode, message: string, readonly retryAfterMs?: number) {
    super(message);
    this.name = 'BilibiliReviewError';
  }
}

export interface BilibiliSentReply {
  readonly draft: BilibiliReplyDraft;
  /** 平台返回的新评论 rpid。 */
  readonly rpid: string;
}

/** 入站来源：直接轮询的评论区种类，或「回复我的 / @我的」通知。 */
type InboundVia = BilibiliResourceKind | BilibiliNotificationKind;

/** Console / 状态用的白名单动态、专栏视图（不含 Cookie）。 */
export interface BilibiliResourceView {
  readonly kind: 'dynamic' | 'article';
  /** 配置里的原始 id（动态 id / cvid）。 */
  readonly ref: string;
  readonly url: string;
  /** 已解析的评论区；动态解析失败时省略并给出 `error`。 */
  readonly area?: { readonly kind: BilibiliResourceKind; readonly type: number; readonly oid: string };
  readonly error?: string;
}

/** 登录态：none=没有 Cookie；ok=Cookie 有效；expired=Cookie 失效需要重新登录。 */
export type BilibiliLoginState = 'none' | 'ok' | 'expired';
/** Cookie 来源：config=配置 / 环境变量注入；qr=扫码登录后存在本地数据目录。 */
export type BilibiliCookieSource = 'config' | 'qr';

export interface BilibiliLoginStatus {
  readonly state: BilibiliLoginState;
  readonly source?: BilibiliCookieSource;
  readonly mid?: string;
  readonly uname?: string;
  /** 扫码凭据的过期时间（毫秒时间戳），未知时省略。 */
  readonly expiresAt?: number;
}

export type BilibiliQrState = 'idle' | 'waiting' | 'scanned' | 'confirmed' | 'expired' | 'failed';

export interface BilibiliQrStatus {
  readonly state: BilibiliQrState;
  /** 二维码图片（PNG data URL），只在 waiting / scanned 时提供。 */
  readonly image?: string;
  readonly expiresAt?: number;
  /** 失败原因（给人看的简短说明，不含凭据）。 */
  readonly error?: string;
}

/** 主动提醒的事件；文案由插件层按语言渲染。 */
export type BilibiliNotice =
  | { readonly kind: 'draft'; readonly draft: BilibiliReplyDraft }
  | { readonly kind: 'login_expired'; readonly source?: BilibiliCookieSource }
  | { readonly kind: 'login_ok'; readonly uname?: string; readonly mid: string };

export interface BilibiliEndpointOptions {
  readonly id: CapabilityId;
  readonly signal?: AbortSignal;
  /** Original authoring configuration, captured by the owning Adapter. */
  readonly configuration?: BilibiliEndpointConfig;
  readonly reconcileLogin?: (input: { readonly userId: string; readonly config: BilibiliEndpointConfig;
    readonly previousIdentity: EndpointPreviousIdentity;
    readonly signal?: AbortSignal;
  }) => Promise<'retained' | 'replaced'>;
  readonly config: ResolvedBilibiliConfig;
  readonly fetch?: BilibiliFetch;
  /** 轮询抖动随机源（测试注入）。 */
  readonly random?: () => number;
  /** 关闭自动定时轮询（测试中手动调用 pollOnce）。 */
  readonly autoPoll?: boolean;
  /** 时钟（测试注入）。 */
  readonly now?: () => number;
  /**
   * 本地状态目录（草稿、扫码凭据）。省略 = 只存内存（测试用）；adapter 默认传 `config.dataDir`。
   */
  readonly stateDir?: string;
  /** 新草稿 / 登录变化时的主动提醒（失败只记日志，不影响草稿）。 */
  readonly notify?: (notice: BilibiliNotice) => void | Promise<void>;
}

export class BilibiliEndpoint extends BilibiliClient implements Endpoint {
  readonly [endpointSpec]: EndpointSpecification;
  readonly drafts: BilibiliDraftQueue;
  readonly #files?: BilibiliStateFiles;
  readonly #options: BilibiliEndpointOptions;
  readonly #logger: ReturnType<typeof getAdapterLogger>;
  readonly #aids: string[] = [];
  /** 全部要轮询的评论区：视频、已解析的动态、专栏。 */
  readonly #areas: BilibiliCommentArea[] = [];
  /** 动态 id → 解析结果（成功的评论区或失败原因）。 */
  readonly #dynamicResolution = new Map<string, { readonly area?: BilibiliCommentArea; readonly error?: string }>();
  readonly #baselined = new Set<string>();
  readonly #seen = new Set<string>();
  /** rpid → 评论摘要，用于草稿审批时展示被回复的原文。 */
  readonly #context = new Map<string, { readonly author: string; readonly text: string }>();
  /** 通知源基线：已处理的最大通知 id。undefined = 尚未建基线。 */
  readonly #notificationCursor = new Map<BilibiliNotificationKind, number>();
  #lastSentAt = 0;
  #selfMid?: string;
  // A failed nav or logout does not make a previously bound account unbound.
  #previousIdentity: EndpointPreviousIdentity;
  #timer?: ReturnType<typeof setTimeout>;
  #state: EndpointTransportState = 'idle';
  #open = false;
  #started = false;
  #tripped?: { readonly code: number; readonly message: string };
  #login: BilibiliLoginStatus = Object.freeze({ state: 'none' });
  #qr: BilibiliQrStatus = Object.freeze({ state: 'idle' });
  #qrKey?: string;
  #qrTimer?: ReturnType<typeof setTimeout>;
  #qrSeq = 0;
  #qrAbort?: AbortController;

  constructor(options: BilibiliEndpointOptions) {
    super(options.config, options.fetch ?? (globalThis.fetch as unknown as BilibiliFetch), options.signal);
    this.#options = options;
    this.#previousIdentity = options.config.sessdata ? { kind: 'unknown' } : { kind: 'unbound' };
    const readTransportState = () => this.#transportState;
    this[endpointSpec] = createEndpointSpecification(this, {
      name: options.config.id,
      start: () => this.#start(), open: () => this.#openEndpoint(),
      close: () => this.#close(), stop: () => this.#stop(),
      send: request => this.#send(request),
      profile: createBilibiliSelfProfile({ client: this, reportAccount: id => this[endpointSpec].reportSelfUserId(id) }),
      get transportState() { return readTransportState(); },
    });
    this.#logger = getAdapterLogger('bilibili', options.config.id);
    this.#files = options.stateDir ? new BilibiliStateFiles(options.stateDir, options.config.stateDirectoryId ?? options.config.id) : undefined;
    this.drafts = new BilibiliDraftQueue({
      ...(this.#files ? { file: this.#files.draftsFile } : {}),
      onPersistError: (error) => this.#logger.warn(formatCompact({
        op: 'bilibili_draft_persist_failed', error: error instanceof Error ? error.message : String(error),
      })),
    });
    if (this.drafts.size > 0) {
      this.#logger.info(formatCompact({ op: 'bilibili_drafts_restored', count: this.drafts.size }));
    }
  }

  /** 当前登录态（不含 Cookie 本身）。 */
  get login(): BilibiliLoginStatus {
    return this.#login;
  }

  /** 扫码登录进度。 */
  get qrLogin(): BilibiliQrStatus {
    return this.#qr;
  }

  /** 草稿是否落盘（配置了数据目录）。 */
  get persistent(): boolean {
    return this.#files !== undefined;
  }

  /** 配置里的白名单视频（原样）与已解析的 aid。 */
  get videos(): readonly { readonly ref: string; readonly aid?: string }[] {
    return Object.freeze(this.#options.config.videos.map((video, index) => Object.freeze({
      ref: video.kind === 'bvid' ? video.bvid : `av${video.aid}`,
      ...(this.#aids[index] ? { aid: this.#aids[index] } : {}),
    })));
  }

  /** 配置里的白名单动态 / 专栏，以及解析出的评论区。 */
  get resources(): readonly BilibiliResourceView[] {
    const { dynamics, articles } = this.#options.config;
    return Object.freeze([
      ...dynamics.map((ref) => {
        const resolved = this.#dynamicResolution.get(ref);
        return Object.freeze({
          kind: 'dynamic' as const, ref, url: `https://t.bilibili.com/${ref}`,
          ...(resolved?.area ? { area: Object.freeze({ kind: resolved.area.kind, type: resolved.area.type, oid: resolved.area.oid }) } : {}),
          ...(resolved?.error ? { error: resolved.error } : {}),
        });
      }),
      ...articles.map(ref => Object.freeze({
        kind: 'article' as const, ref, url: `https://www.bilibili.com/read/cv${ref}`,
        area: Object.freeze({ kind: 'article' as const, type: BILIBILI_ARTICLE_COMMENT_TYPE, oid: ref }),
      })),
    ]);
  }

  /** 当前轮询的全部评论区（视频 + 已解析动态 + 专栏）。 */
  get commentAreas(): readonly BilibiliCommentArea[] {
    return Object.freeze([...this.#areas]);
  }

  get sendMode(): ResolvedBilibiliConfig['sendMode'] {
    return this.#options.config.sendMode;
  }

  get localId(): string {
    return this.#options.config.id;
  }

  get #transportState(): EndpointTransportState {
    return this.#state;
  }

  /** 熔断原因；非空时轮询已停止，需要人工处理后重启。 */
  get circuitBreaker(): Readonly<{ code: number; message: string }> | undefined {
    return this.#tripped;
  }

  async #start(): Promise<void> {
    if (this.#started) return;
    this.#started = true;
    this.#state = 'connecting';
    try {
      await this.#resolveLogin();
      this[endpointSpec].reportSelfUserId(this.#selfMid);
      // 重新启动时按当前配置重新解析，不叠加上一轮的结果。
      this.#aids.length = 0;
      this.#areas.length = 0;
      this.#dynamicResolution.clear();
      for (const video of this.#options.config.videos) {
        const aid = video.kind === 'aid' ? video.aid : await this.resolveAid(video.bvid);
        this.#aids.push(aid);
        this.#addArea({ kind: 'video', type: BILIBILI_VIDEO_COMMENT_TYPE, oid: aid });
      }
      for (const dynamicId of this.#options.config.dynamics) {
        if (this.#tripped) break;
        await this.#resolveDynamic(dynamicId);
      }
      for (const cvid of this.#options.config.articles) {
        this.#addArea({ kind: 'article', type: BILIBILI_ARTICLE_COMMENT_TYPE, oid: cvid });
      }
    } catch (error) {
      this.#handleError('start', error);
      if (this.#tripped) return;
      throw error;
    }
    if (this.#options.config.notifications.length > 0 && !this.#selfMid) {
      this.#logger.warn(formatCompact({ op: 'bilibili_notifications_disabled', hint: '「回复我的 / @我的」需要有效 Cookie' }));
    }
    if (this.#tripped) return;
    if (this.#areas.length === 0) {
      this.#logger.warn(formatCompact({ op: 'bilibili_no_videos', hint: '未配置 videos / dynamics / articles 白名单（或动态都无法解析），不会轮询' }));
    }
    this.#state = 'open';
    if (this.#options.autoPoll !== false && this.#areas.length > 0) this.#schedule(0);
  }

  #addArea(area: BilibiliCommentArea): void {
    if (this.#areas.some(existing => existing.type === area.type && existing.oid === area.oid)) return;
    this.#areas.push(Object.freeze({ ...area }));
  }

  #findArea(type: number, oid: string): BilibiliCommentArea | undefined {
    return this.#areas.find(area => area.type === type && area.oid === oid);
  }

  /**
   * 动态 id → 评论区。平台风控码照常熔断；平台业务错误码（动态已删除 / 不可见等）与不支持的动态形状
   * 只跳过这一条动态并记日志，不影响视频与其它资源。HTTP 错误、网络等暂时性错误向上抛出
   * （与 BV 号解析一致：启动失败，交给运行时重试），避免一次抖动就永久跳过某条动态。
   */
  async #resolveDynamic(dynamicId: string): Promise<void> {
    let detail;
    try {
      detail = await this.getDynamicDetail(dynamicId);
    } catch (error) {
      if (!(error instanceof BilibiliApiError) || (error.httpStatus !== undefined && !error.risk)) throw error;
      if (error.risk) {
        this.#handleError('resolve_dynamic', error, dynamicId);
        return;
      }
      this.#dynamicResolution.set(dynamicId, Object.freeze({ error: `code ${error.code}` }));
      this.#logger.warn(formatCompact({ op: 'bilibili_dynamic_unresolved', dynamic: dynamicId, code: error.code, hint: '动态不存在或不可见，已跳过' }));
      return;
    }
    const resolution = resolveDynamicCommentArea(dynamicId, detail);
    if (!resolution.ok) {
      this.#dynamicResolution.set(dynamicId, Object.freeze({ error: resolution.reason }));
      this.#logger.warn(formatCompact({ op: 'bilibili_dynamic_unsupported', dynamic: dynamicId, reason: resolution.reason }));
      return;
    }
    this.#dynamicResolution.set(dynamicId, Object.freeze({ area: resolution.area }));
    this.#addArea(resolution.area);
  }

  #openEndpoint(): void {
    this.#open = true;
  }

  #close(): void {
    this.#open = false;
  }

  #stop(): void {
    this.#open = false;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#cancelQr();
    this.#started = false;
    this.#state = 'stopped';
  }

  get #now(): number {
    return (this.#options.now ?? Date.now)();
  }

  /** 已解析的白名单视频 aid。 */
  get videoAids(): readonly string[] {
    return Object.freeze([...this.#aids]);
  }

  #readStoredCredentials(): BilibiliCredentials | undefined {
    if (!this.#files) return undefined;
    const raw = readJson(this.#files.credentialsFile);
    if (!isCredentials(raw)) return undefined;
    if (typeof raw.mid === 'string' && /^\d+$/u.test(raw.mid)) {
      this.#previousIdentity = { kind: 'verified', userId: raw.mid };
    } else if (this.#previousIdentity.kind === 'unbound') {
      this.#previousIdentity = { kind: 'unknown' };
    }
    if (typeof raw.expiresAt === 'number' && raw.expiresAt <= this.#now) {
      removeFile(this.#files.credentialsFile);
      this.#logger.warn(formatCompact({ op: 'bilibili_login_expired', source: 'qr', hint: '扫码登录已过期，请重新扫码' }));
      return undefined;
    }
    return raw;
  }

  /**
   * 选 Cookie：配置 / 环境变量里的优先（覆盖），失效或没配时再用扫码登录存下的。
   * 都无效时登录态为 expired（有 Cookie）或 none（没有 Cookie），只读轮询照常。
   */
  async #resolveLogin(): Promise<void> {
    const { sessdata, biliJct } = this.#options.config;
    let expiredSource: BilibiliCookieSource | undefined;
    if (sessdata) {
      this.setCookie({ sessdata, ...(biliJct ? { biliJct } : {}) });
      const nav = await this.getNav();
      if (nav) {
        this.#setLoggedIn(nav.mid, nav.uname, 'config');
        return;
      }
      expiredSource = 'config';
      this.#logger.warn(formatCompact({ op: 'bilibili_login_invalid', source: 'config', hint: '配置里的 SESSDATA 已失效，改用扫码登录或更新环境变量' }));
    }
    const stored = this.#readStoredCredentials();
    if (stored) {
      this.setCookie(stored);
      const nav = await this.getNav();
      if (nav) {
        this.#setLoggedIn(nav.mid, nav.uname, 'qr', stored.expiresAt);
        return;
      }
      expiredSource = 'qr';
      if (this.#files) removeFile(this.#files.credentialsFile);
      this.#logger.warn(formatCompact({ op: 'bilibili_login_invalid', source: 'qr', hint: '扫码登录已失效，请重新扫码' }));
    }
    // 回到配置 Cookie（可能已失效，但保持「配置优先」的语义），否则清空。
    this.setCookie(sessdata ? { sessdata, ...(biliJct ? { biliJct } : {}) } : undefined);
    this.#selfMid = undefined;
    this.#login = Object.freeze(expiredSource ? { state: 'expired' as const, source: expiredSource } : { state: 'none' as const });
  }

  #setLoggedIn(mid: string, uname: string | undefined, source: BilibiliCookieSource, expiresAt?: number): void {
    this.#selfMid = mid;
    this.#previousIdentity = { kind: 'verified', userId: mid };
    this.#login = Object.freeze({
      state: 'ok' as const, source, mid,
      ...(uname ? { uname } : {}),
      ...(expiresAt ? { expiresAt } : {}),
    });
  }

  /** Cookie 被平台判定失效（-101）：清掉本地扫码凭据，登录态置为 expired，并提醒一次。 */
  #markLoginExpired(stage: string): void {
    if (this.#login.state === 'expired') return;
    const source = this.#login.source;
    if (source === 'qr') {
      if (this.#files) removeFile(this.#files.credentialsFile);
      const { sessdata, biliJct } = this.#options.config;
      this.setCookie(sessdata ? { sessdata, ...(biliJct ? { biliJct } : {}) } : undefined);
    }
    this.#login = Object.freeze({ state: 'expired' as const, ...(source ? { source } : {}) });
    this.#logger.warn(formatCompact({ op: 'bilibili_login_invalid', stage, source, hint: 'Cookie 已失效，请在 Console「评论审批」页或用 bili-login 重新扫码登录' }));
    this.#emitNotice({ kind: 'login_expired', ...(source ? { source } : {}) });
  }

  #emitNotice(notice: BilibiliNotice): void {
    const notify = this.#options.notify;
    if (!notify) return;
    void Promise.resolve().then(() => notify(notice)).catch((error: unknown) => {
      this.#logger.warn(formatCompact({
        op: 'bilibili_notify_failed', kind: notice.kind,
        error: error instanceof Error ? error.message : String(error),
      }));
    });
  }

  /**
   * 开始扫码登录：生成二维码（本机渲染为 PNG data URL），后台每 2 秒查一次扫码结果，约 3 分钟失效。
   * 已有未过期的二维码时直接返回它。
   */
  async startQrLogin(): Promise<BilibiliQrStatus> {
    if ((this.#qr.state === 'waiting' || this.#qr.state === 'scanned') && (this.#qr.expiresAt ?? 0) > this.#now) {
      return this.#qr;
    }
    this.#cancelQr();
    const seq = ++this.#qrSeq;
    this.#qrAbort = new AbortController();
    let code;
    try {
      code = await generateLoginQr(this.fetch, this.#options.config.passportBaseUrl);
    } catch (error) {
      this.#handleQrFailure(error);
      return this.#qr;
    }
    if (seq !== this.#qrSeq) return this.#qr;
    const image = (await generateQrCode(code.url, { width: 280, margin: 2 })).toDataUrl();
    if (seq !== this.#qrSeq) return this.#qr;
    this.#qrKey = code.key;
    this.#qr = Object.freeze({ state: 'waiting' as const, image, expiresAt: this.#now + QR_LIFETIME_MS });
    this.#logger.info(formatCompact({ op: 'bilibili_qr_login_started' }));
    if (this.#options.autoPoll !== false) this.#scheduleQrPoll(seq);
    return this.#qr;
  }

  #scheduleQrPoll(seq: number): void {
    this.#qrTimer = setTimeout(() => {
      void this.pollQrLoginOnce().finally(() => {
        if (seq === this.#qrSeq && (this.#qr.state === 'waiting' || this.#qr.state === 'scanned')) this.#scheduleQrPoll(seq);
      });
    }, QR_POLL_INTERVAL_MS);
    (this.#qrTimer as { unref?: () => void }).unref?.();
  }

  /** 查一次扫码结果（后台定时调用；测试可手动调用）。 */
  async pollQrLoginOnce(): Promise<BilibiliQrStatus> {
    const key = this.#qrKey;
    if (!key || (this.#qr.state !== 'waiting' && this.#qr.state !== 'scanned')) return this.#qr;
    const seq = this.#qrSeq;
    if ((this.#qr.expiresAt ?? 0) <= this.#now) {
      this.#finishQr({ state: 'expired' });
      return this.#qr;
    }
    try {
      const result = await pollLoginQr(this.fetch, this.#options.config.passportBaseUrl, key, this.#now);
      if (seq !== this.#qrSeq) return this.#qr;
      switch (result.state) {
        case 'waiting': break;
        case 'scanned':
          if (this.#qr.state !== 'scanned') this.#qr = Object.freeze({ ...this.#qr, state: 'scanned' as const });
          break;
        case 'expired': this.#finishQr({ state: 'expired' }); break;
        case 'confirmed': await this.#applyQrCredentials(result.credentials, seq, this.#qrAbort?.signal); break;
      }
    } catch (error) {
      if (seq === this.#qrSeq) this.#handleQrFailure(error);
    }
    return this.#qr;
  }

  async #applyQrCredentials(credentials: BilibiliCredentials, seq: number, signal?: AbortSignal): Promise<void> {
    const { configuration, reconcileLogin } = this.#options;
    if (!configuration || !reconcileLogin) throw new Error('Bilibili login identity reconciliation is unavailable');
    const probe = new BilibiliClient({ ...this.config, sessdata: credentials.sessdata, biliJct: credentials.biliJct }, this.fetch);
    const nav = await probe.getNav();
    if (seq !== this.#qrSeq || signal?.aborted) return;
    if (!nav) {
      this.#finishQr({ state: 'failed', error: '登录未生效，请重新扫码' });
      return;
    }
    const decision = await reconcileLogin({ userId: nav.mid, previousIdentity: this.#previousIdentity, signal,
      config: { ...configuration, sessdata: credentials.sessdata, biliJct: credentials.biliJct } });
    if (decision === 'replaced') { this.#finishQr({ state: 'confirmed' }); return; }
    this.#options.signal?.throwIfAborted();
    this.setCookie(credentials);
    if (this.#files) {
      try {
        writeJsonAtomic(this.#files.credentialsFile, { ...credentials, mid: nav.mid }, 0o600);
      } catch (error) {
        this.#logger.warn(formatCompact({ op: 'bilibili_credentials_persist_failed', error: error instanceof Error ? error.message : String(error) }));
      }
    }
    this.#setLoggedIn(nav.mid, nav.uname, 'qr', credentials.expiresAt);
    this[endpointSpec].reportSelfUserId(nav.mid);
    this.#finishQr({ state: 'confirmed' });
    this.#logger.info(formatCompact({ op: 'bilibili_qr_login_ok', mid: nav.mid }));
    this.#emitNotice({ kind: 'login_ok', mid: nav.mid, ...(nav.uname ? { uname: nav.uname } : {}) });
  }

  #handleQrFailure(error: unknown): void {
    const risk = error instanceof BilibiliApiError && error.risk;
    this.#finishQr({ state: 'failed', error: risk ? 'B 站风控拦截，请稍后再试' : '获取扫码结果失败，请重试' });
    this.#logger.warn(formatCompact({
      op: 'bilibili_qr_login_failed',
      error: error instanceof BilibiliApiError ? `code ${error.code}` : error instanceof Error ? error.name : 'unknown',
    }));
  }

  #finishQr(status: BilibiliQrStatus): void {
    if (this.#qrTimer) clearTimeout(this.#qrTimer);
    this.#qrTimer = undefined;
    this.#qrKey = undefined;
    this.#qr = Object.freeze({ ...status });
  }

  #cancelQr(): void {
    this.#qrAbort?.abort(new Error('Bilibili QR login canceled'));
    this.#qrAbort = undefined;
    this.#qrSeq += 1;
    this.#finishQr({ state: 'idle' });
  }

  /** 取消正在进行的扫码。 */
  cancelQrLogin(): void {
    this.#cancelQr();
  }

  /**
   * 退出扫码登录：删除本地凭据。配置 / 环境变量注入的 Cookie 无法在这里退出（返回 false）。
   */
  async logout(): Promise<boolean> {
    if (this.#login.source === 'config' && this.#login.state === 'ok') return false;
    this.#cancelQr();
    if (this.#files) removeFile(this.#files.credentialsFile);
    await this.#resolveLogin().catch(() => {
      this.setCookie(undefined);
      this.#login = Object.freeze({ state: 'none' as const });
    });
    this.#logger.info(formatCompact({ op: 'bilibili_logout' }));
    return true;
  }

  #schedule(delayMs: number): void {
    if (this.#tripped || !this.#started) return;
    this.#timer = setTimeout(() => {
      void this.pollOnce().finally(() => {
        const base = this.#options.config.pollIntervalMs;
        const jitter = Math.floor(base * 0.2 * (this.#options.random ?? Math.random)());
        this.#schedule(base + jitter);
      });
    }, delayMs);
    (this.#timer as { unref?: () => void }).unref?.();
  }

  /** 轮询一次全部白名单评论区（视频 / 动态 / 专栏）。每个评论区首轮只记录基线，不入站。 */
  async pollOnce(): Promise<void> {
    for (const area of [...this.#areas]) {
      if (this.#tripped) return;
      const key = `${area.type}:${area.oid}`;
      try {
        const page = await this.listLatestReplies(area.type, area.oid);
        // Settles once each new comment was handed over, not after its dispatch (#1250 adapter-inbound-deadlock):
        // the next poll must still run while a turn waits for a reply only that poll can fetch.
        await this[endpointSpec].events.admit(async () => {
          const replies = flattenReplies(page.replies).sort((a, b) => a.ctime - b.ctime);
          if (!this.#baselined.has(key)) {
            for (const reply of replies) this.#markSeen(String(reply.rpid));
            this.#baselined.add(key);
            return;
          }
          for (const reply of replies) {
            const rpid = String(reply.rpid);
            if (this.#seen.has(rpid)) continue;
            this.#markSeen(rpid);
            await this.#admit(area, reply, { via: area.kind, upperMid: page.upper?.mid });
          }
        });
      } catch (error) {
        this.#handleError('poll', error, `${area.kind}:${area.oid}`);
      }
    }
    await this.pollNotificationsOnce();
  }

  /**
   * 轮询「回复我的 / @我的」通知（配置 `notifications` 开启时）。首轮只记录基线。
   * 收视频评论通知；配置了 `dynamics` / `articles` 时再收对应种类（11/17、12）的评论通知。
   * `notificationScope: whitelist`（默认）时只收白名单评论区下的。
   */
  async pollNotificationsOnce(): Promise<void> {
    const { notifications, notificationScope } = this.#options.config;
    if (notifications.length === 0 || !this.hasCookie || !this.#selfMid || this.#login.state !== 'ok') return;
    const kinds = this.#notificationKinds();
    for (const kind of notifications) {
      if (this.#tripped) return;
      try {
        const page = await this.listNotifications(kind);
        // Settles once each new comment was handed over, not after its dispatch (#1250 adapter-inbound-deadlock):
        // the next poll must still run while a turn waits for a reply only that poll can fetch.
        await this[endpointSpec].events.admit(async () => {
          const items = [...(page.items ?? [])].filter((entry) => Number.isFinite(entry?.id)).sort((a, b) => a.id - b.id);
          const cursor = this.#notificationCursor.get(kind);
          const newest = items.reduce((max, entry) => Math.max(max, entry.id), cursor ?? 0);
          this.#notificationCursor.set(kind, newest);
          if (cursor === undefined) return; // 首轮基线
          for (const entry of items) {
            if (entry.id <= cursor) continue;
            const comment = notificationToComment(entry, kinds);
            if (!comment) continue;
            const known = this.#findArea(comment.area.type, comment.area.oid);
            if (notificationScope === 'whitelist' && !known) continue;
            const rpid = String(comment.reply.rpid);
            if (this.#seen.has(rpid)) continue;
            this.#markSeen(rpid);
            await this.#admit(known ?? comment.area, comment.reply, { via: kind });
          }
        });
      } catch (error) {
        this.#handleError(`notify_${kind}`, error);
      }
    }
  }

  /** 通知接受的评论区种类：视频始终接受（兼容 v1）；动态 / 专栏只在配置了对应白名单时接受。 */
  #notificationKinds(): ReadonlySet<BilibiliResourceKind> {
    const { dynamics, articles } = this.#options.config;
    const kinds = new Set<BilibiliResourceKind>(['video']);
    if (dynamics.length > 0) { kinds.add('dynamic'); kinds.add('album'); }
    if (articles.length > 0) kinds.add('article');
    return kinds;
  }

  #markSeen(rpid: string): void {
    this.#seen.add(rpid);
    if (this.#seen.size > SEEN_CAPACITY) {
      const oldest = this.#seen.values().next().value;
      if (oldest !== undefined) this.#seen.delete(oldest);
    }
  }

  #remember(reply: BilibiliReply): void {
    const text = (reply.content?.message ?? '').replace(/\s+/g, ' ').trim();
    const excerpt = [...text].length > CONTEXT_EXCERPT ? `${[...text].slice(0, CONTEXT_EXCERPT).join('')}…` : text;
    this.#context.set(String(reply.rpid), Object.freeze({ author: reply.member?.uname ?? String(reply.mid), text: excerpt }));
    if (this.#context.size > CONTEXT_CAPACITY) {
      const oldest = this.#context.keys().next().value;
      if (oldest !== undefined) this.#context.delete(oldest);
    }
  }

  async #admit(
    area: BilibiliCommentArea,
    reply: BilibiliReply,
    options: { readonly via: InboundVia; readonly upperMid?: number },
  ): Promise<void> {
    if (!this.#open && !this.#started) return;
    const mid = String(reply.mid);
    if (this.#selfMid && mid === this.#selfMid) return; // 防自回环
    this.#remember(reply);
    const rootId = threadRootOf(reply);
    const parentId = String(reply.parent || reply.rpid);
    const conversation = { ...bilibiliThreadConversation(String(this.#options.id), area.oid, rootId, area.kind), endpoint: this[endpointSpec].identity };
    const addressedToMe = options.via === 'reply' || options.via === 'at';
    void this[endpointSpec].events.platform('reply', reply).catch(() => undefined);
    const fail = (error: unknown) => {
      this.#logger.warn(formatCompact({
        op: 'bilibili_gateway_receive_failed',
        target: conversation.id,
        error: error instanceof Error ? error.message : String(error),
      }));
    };
    await this[endpointSpec].events.handoffMessage({
      event: reply,
      platformSentAt: reply.ctime * 1000,
      conversation,
      message: { conversation, id: String(reply.rpid) },
      content: reply.content?.message ?? '',
      sender: { id: mid, name: reply.member?.uname ?? mid, ...avatarField(bilibiliAvatarUrl(reply.member?.avatar)) },
      endpointId: this.#options.config.id,
      ...(addressedToMe ? { mentioned: true } : {}),
      ...(reply.parent && String(reply.parent) !== String(reply.rpid) ? { replyTo: { id: String(reply.parent) } } : {}),
      metadata: Object.freeze({
        resource: Object.freeze({
          type: area.kind, oid: area.oid, commentType: area.type,
          ...(area.dynamicId ? { dynamicId: area.dynamicId } : {}),
          url: commentAreaUrl(area, String(reply.rpid)),
        }),
        rootId,
        parentId,
        via: options.via,
        createdAt: reply.ctime * 1000,
        likeCount: reply.like ?? 0,
        isUploader: options.upperMid !== undefined && Number(reply.mid) === Number(options.upperMid),
      }),
    }).then(({ dispatched }) => { void dispatched.catch(fail); }, fail);
  }

  #handleError(op: string, error: unknown, target?: string): void {
    if (error instanceof BilibiliApiError && error.code === -101 && (op.startsWith('notify_') || op === 'send')) {
      this.#markLoginExpired(op);
      return;
    }
    if (error instanceof BilibiliApiError && error.risk) {
      this.#tripped = { code: error.code, message: error.message };
      if (this.#timer) clearTimeout(this.#timer);
      this.#timer = undefined;
      this.#state = 'closed';
      this.#logger.error(formatCompact({
        op: 'bilibili_circuit_open', stage: op, target, code: error.code,
        hint: '触发平台风控，已停止轮询；请人工确认账号状态后重启',
      }));
      return;
    }
    this.#logger.warn(formatCompact({
      op: `bilibili_${op}_failed`, target,
      error: error instanceof Error ? error.message : String(error),
    }));
  }

  /**
   * 出站 = 回复评论楼。**永远**只进草稿队列，返回 not_sent（approval_pending），不调用平台写接口；
   * 真正发出必须由人调用 {@link approveDraft}（`bili-draft send <id>`）。
   */
  async #send({ conversation, payload }: EndpointSendRequest): Promise<string> {
    const thread = parseThreadConversationId(conversation.id);
    if (!thread) {
      throw new EndpointDeliveryError('invalid_recipient',
        `Bilibili conversation must be <video|album|article|dynamic>:<oid>:<rootRpid>, got "${conversation.id}"`, 'not_sent');
    }
    const message = formatOutboundText(payload);
    const invalid = validateReplyText(message);
    if (invalid) throw new EndpointDeliveryError('invalid_payload', invalid, 'not_sent');
    if (this.#options.config.sendMode === 'off') {
      throw new EndpointDeliveryError('send_disabled', 'Bilibili sendMode is off', 'not_sent');
    }
    const parent = outboundReplyTarget(payload) ?? thread.root;
    const context = this.#context.get(parent) ?? this.#context.get(thread.root);
    const dynamicId = this.#findArea(thread.commentType, thread.oid)?.dynamicId;
    const draft: BilibiliReplyDraft = this.drafts.add({
      endpointId: this.#options.config.id,
      target: conversation.id,
      type: thread.commentType,
      oid: thread.oid,
      ...(dynamicId ? { dynamicId } : {}),
      root: thread.root,
      parent,
      message,
      ...(context ? { context } : {}),
    }, this.#now);
    this.#logger.info(formatCompact({ op: 'bilibili_draft_queued', draft: draft.id, target: conversation.id }));
    this.#emitNotice({ kind: 'draft', draft });
    throw new EndpointDeliveryError('approval_pending',
      `Reply queued as draft ${draft.id}; owner approval is required before posting`, 'not_sent');
  }

  /** 审批前修改草稿正文。 */
  editDraft(id: string, message: string): BilibiliReplyDraft {
    const draft = this.drafts.get(id);
    if (!draft) throw new BilibiliReviewError('not_found', `Draft ${id} not found`);
    if (draft.status === 'sending') throw new BilibiliReviewError('busy', `Draft ${id} is being sent`);
    const text = message.trim();
    const invalid = validateReplyText(text);
    if (invalid) throw new BilibiliReviewError('invalid_message', invalid);
    return this.drafts.update(id, { message: text }, this.#now)!;
  }

  /** 丢弃草稿（不发送）。 */
  discardDraft(id: string): boolean {
    const draft = this.drafts.get(id);
    if (draft?.status === 'sending') throw new BilibiliReviewError('busy', `Draft ${id} is being sent`);
    const removed = this.drafts.discard(id);
    if (removed) this.#logger.info(formatCompact({ op: 'bilibili_draft_discarded', draft: id }));
    return removed;
  }

  /**
   * 人工审批后真正发出草稿（`POST x/v2/reply/add`）。成功后草稿出队。
   *
   * 保护：sendMode=off / 已熔断 / 无 Cookie / 发送中 / 距上次发送不足 `minSendIntervalSec` 都直接拒绝，
   * 不排队、不自动重试。平台风控错误码会熔断整个 endpoint（同时停止轮询）。
   */
  async approveDraft(id: string): Promise<BilibiliSentReply> {
    const draft = this.drafts.get(id);
    if (!draft) throw new BilibiliReviewError('not_found', `Draft ${id} not found`);
    if (draft.status === 'sending') throw new BilibiliReviewError('busy', `Draft ${id} is already being sent`);
    if (this.#options.config.sendMode === 'off') {
      throw new BilibiliReviewError('send_disabled', 'Bilibili sendMode is off');
    }
    if (this.#tripped) {
      throw new BilibiliReviewError('circuit_open',
        `Circuit breaker open (${this.#tripped.code}); check the account on bilibili.com and restart`);
    }
    if (!this.canWrite || this.#login.state === 'expired') {
      throw new BilibiliReviewError('no_cookie', 'A valid login (SESSDATA and bili_jct) is required to post replies');
    }
    const invalid = validateReplyText(draft.message);
    if (invalid) throw new BilibiliReviewError('invalid_message', invalid);
    const wait = this.#lastSentAt + this.#options.config.minSendIntervalMs - this.#now;
    if (this.#lastSentAt > 0 && wait > 0) {
      throw new BilibiliReviewError('rate_limited', `Wait ${Math.ceil(wait / 1000)}s before sending another reply`, wait);
    }
    this.drafts.update(id, { status: 'sending' }, this.#now);
    this.#lastSentAt = this.#now;
    try {
      const rpid = await this.addReply({
        type: draft.type ?? BILIBILI_VIDEO_COMMENT_TYPE,
        oid: draft.oid,
        root: draft.root,
        parent: draft.parent,
        message: draft.message,
      });
      this.#markSeen(rpid);
      this.drafts.discard(id);
      this.#logger.info(formatCompact({ op: 'bilibili_draft_sent', draft: id, target: draft.target, rpid }));
      return Object.freeze({ draft, rpid });
    } catch (error) {
      this.drafts.update(id, { status: 'pending' }, this.#now);
      this.#handleError('send', error);
      if (error instanceof BilibiliApiError && error.risk) {
        throw new BilibiliReviewError('circuit_open',
          `Bilibili risk control (${error.code}); endpoint stopped, draft kept`);
      }
      if (error instanceof BilibiliApiError && error.code === -101) {
        throw new BilibiliReviewError('no_cookie', 'Bilibili login expired; scan the QR code again, draft kept');
      }
      throw new BilibiliReviewError('platform_error', error instanceof Error ? error.message : String(error));
    }
  }
}

function validateReplyText(message: string): string | undefined {
  if (!message) return 'Empty Bilibili reply';
  if ([...message].length > BILIBILI_COMMENT_MAX_LENGTH) {
    return `Bilibili reply exceeds ${BILIBILI_COMMENT_MAX_LENGTH} characters`;
  }
  return undefined;
}
