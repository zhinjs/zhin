import {
  Client,
  parseGroupMessageId,
  type Config as NativeIcqqClientConfig,
  type FileElem,
  type PttElem,
  type Sendable,
  type ShareElem,
  type VideoElem,
} from '@icqqjs/icqq';
import { inspect } from 'node:util';
import { AsyncLocalStorage } from 'node:async_hooks';
import * as path from 'node:path';
import {
  createEndpointSpecification,
  endpointSpec,
  type Endpoint,
  type EndpointSpecification,
  type EndpointControl,
  type EndpointInboundMediaPort,
  type EndpointManagement,
  type EndpointPendingRequest,
  type EndpointSendRequest,
  type EndpointTransportState,
  type AdapterOutageNotifier,
  createEndpointOperation,
  type EndpointManagementRequest,
  type EndpointGroupRequest,
  type EndpointApproveRequest,
  type EndpointRejectRequest,
  type EndpointMemberRequest,
  type EndpointMuteRequest,
  type EndpointAdminRequest,
  type EndpointUserRequest,
  type EndpointGroupNoticeRequest,
} from 'zhin.js/adapter';
import type { EndpointContentPort } from '@zhin.js/adapter';
import { receiveOneBotLikeSideEvent } from '@zhin.js/adapter/onebot';
import { buildSystem, toCanonicalSegments, type LoginAssist, type LoginAssistEndpointIdentity, type LoginFlowSnapshot, type PendingLoginTask, type OutboundMediaFetcher } from '@zhin.js/core';
import { EndpointDeliveryError, type EndpointSendPart, type EndpointSendResult, type MessageRef } from '@zhin.js/im';
import { formatCompact, getAdapterLogger, truncatePreview } from '@zhin.js/logger';
import type { CapabilityId } from 'zhin.js';
import type { IcqqLoginControl } from './icqq-login-control.js';
import { IcqqLoginDriver, icqqLinkHost, type IcqqChallengeKind } from './icqq-login-assist.js';
import { messages as t } from './i18n.js';
import { bridgeIcqqSdkLogger } from './sdk-logger.js';
import { sanitizeIcqqLoginMessage } from './icqq-login-errors.js';
import { IcqqContentResolver } from './content-resolver.js';
import {
  InboundMessageDeduper,
  findIcqqNestedMessageSource,
  isIcqqBotMentioned,
  isIcqqMessagePostType,
  normalizeIcqqInboundMessage,
  messageLookupFromIcqqSource,
  resolveIcqqQuoteIdFromEvent,
  resolveIcqqInboundMedia,
  resolveIcqqSelfUserId,
  shouldSkipSelfInboundMessage,
  type IcqqMessageEvent,
} from './icqq-inbound.js';
import {
  icqqNoticeDedupeKey,
  isIcqqNoticePayload,
  isIcqqRequestPayload,
} from './icqq-inbox.js';
import {
  IcqqGuildCatalog,
  normalizeIcqqGuildInboundMessage,
} from './icqq-guild.js';
import {
  fetchIcqqRemoteMedia,
  prepareIcqqOutboundMedia,
  resolveIcqqOutboundMediaMode,
} from './outbound-media.js';
import {
  formatInboundContent,
  formatOutboundMessageParts,
  normalizeIcqqImageMedia,
  icqqInboundConversation,
  icqqOutboundTarget,
  type IcqqInboundMessage,
  type ResolvedIcqqConfig,
  qqAvatarUrl,
} from './protocol.js';
import type { SystemMessage as IcqqSystemMessage } from './types.js';
import { ManagedIcqqClient, type IcqqBackgroundOperation } from './managed-client.js';
import { refreshIcqqNtMediaUrl } from './nt-media-refresh.js';
import { createIcqqActionPorts } from './group-actions.js';
import { inspectGroupMember, moderateGroupMember } from './group-moderation.js';
import { inspectGroupMemberProfile, inspectGroupScene, inspectSelfStanding } from './group-scene.js';
import { createIcqqSelfProfile } from './self-profile.js';
import {
  icqqPlatformLabel,
  type IcqqAssetGroup,
  type IcqqEndpointOpsSnapshot,
  type IcqqGroupRole,
  type IcqqOpsEvent,
} from './ops-types.js';

export interface IcqqEndpointOptions {
  readonly id: CapabilityId;
  readonly config: ResolvedIcqqConfig;
  readonly signal?: AbortSignal;
  readonly endpointIdentity?: LoginAssistEndpointIdentity;
  readonly loginAssist: LoginAssist;
  readonly locale?: import('zhin.js/i18n').Locale;
  /** Out-of-band outage notifier; absent in tests/hosts without outbound. */
  readonly notifier?: AdapterOutageNotifier;
  /** Downloads outbound media URLs on this host; defaults to core `fetchOutboundMedia` (tests inject one). */
  readonly fetchMedia?: OutboundMediaFetcher;
}

const BOUND_EVENTS = [
  'message.private',
  'message.group',
  'message.guild',
  'request.friend',
  'request.group',
  'notice.friend',
  'notice.group',
  'system.online',
  'system.offline',
  'system.offline.network',
  'system.offline.kickoff',
  'system.login.qrcode',
  'system.login.device',
  'system.login.slider',
  'system.login.error',
  'system.login.auth',
] as const;

/**
 * Log level of an ICQQ `system.*` event by meaning: coming online and login challenges waiting for
 * the person (QR code, device lock, slider, identity check) are normal progress (`info`); only
 * failures (login errors, going offline) are `warn`, so a routine login stays out of the warnings.
 */
export function icqqSystemEventLogLevel(type: string): 'info' | 'warn' {
  return type === 'online' || type.startsWith('login.') && type !== 'login.error' ? 'info' : 'warn';
}

export class IcqqEndpoint extends ManagedIcqqClient implements Endpoint {
  readonly [endpointSpec]: EndpointSpecification;
  readonly #logger: ReturnType<typeof getAdapterLogger>;
  readonly #options: IcqqEndpointOptions;
  readonly endpointName: string;
  readonly #guildCatalog = new IcqqGuildCatalog();
  readonly #inboundDeduper = new InboundMessageDeduper();
  readonly #sideEventDeduper = new InboundMessageDeduper();
  readonly #groupMessageIds = new Map<string, string>();
  #reactionDispatch: Promise<void> = Promise.resolve();
  readonly #loginAssistOwner = Object.freeze({});
  #open = false;
  #retiring = false;
  #started = false;
  #stopped = false;
  #everOnline = false;
  #retirementEpoch = 0;
  #retirementArmed = false;
  #disposeNativeEvents?: () => void;
  #disposeQrcodeError?: () => void;
  #disposeTokenExpire?: () => void;
  #resolveStartOnline?: () => void;
  #heldInbound: IcqqInboundMessage[] = [];
  readonly #inflightInbound = new Set<Promise<void>>();
  readonly #inboundOwner = new AsyncLocalStorage<symbol>();
  readonly #contentResolver: IcqqContentResolver;
  readonly #content: EndpointContentPort;
  readonly loginControl: IcqqLoginControl;
  #reloginTimer?: ReturnType<typeof setTimeout>;
  #reloginHandshakeTimer?: ReturnType<typeof setTimeout>;
  #pendingReloginReason?: 'kickoff' | 'login_network' | 'login_failed' | 'relogin_failed';
  #reloginAttempts = 0;
  /** True after a network drop while previously online; cleared on next system.online. */
  #networkOutageActive = false;
  /** Number of times we protected a saved disk token from false expiry during a network outage. */
  #networkTokenRecoveryAttempts = 0;
  /** Error code of the failure the automatic relogin is retrying (reported when it gives up). */
  #lastAutoFailure: 'network' | 'unknown' = 'network';
  #reloginInFlight?: Promise<void>;
  /**
   * Login flow of this Endpoint instance (ADR 0058). While a person answers a challenge no
   * automatic relogin runs: a relogin starts a new SDK login, which issues a new challenge and
   * voids the URL / ticket the operator is working on.
   */
  readonly #login: IcqqLoginDriver;
  #offlineNoticeAt = 0;
  #challengeNoticeAt = 0;
  readonly #recentEvents: IcqqOpsEvent[] = [];
  #eventSeq = 0;

  readonly #management: EndpointManagement = Object.freeze<EndpointManagement>({
    inspectGroupMember: request => inspectGroupMember(this, request),
    inspectGroupScene: request => inspectGroupScene(this, request),
    inspectGroupMemberProfile: request => inspectGroupMemberProfile(this, request),
    inspectSelfStanding: request => inspectSelfStanding(this, request),
    moderateGroupMember: request => moderateGroupMember({ client: this, isActive: () => this.#open && !this.#retiring && !this.#stopped }, request),
    listFriends: async (request: EndpointManagementRequest = {}) =>
      createEndpointOperation(request).run(() => Array.from(this.fl.values()).map((f) => ({
        user_id: f.user_id,
        nickname: f.nickname,
        remark: f.remark ?? '',
      }))),
    listGroups: async (request: EndpointManagementRequest = {}) =>
      createEndpointOperation(request).run(() => Array.from(this.gl.values()).map((g) => ({
        group_id: g.group_id,
        name: g.group_name,
      }))),
    listChannels: async (request: EndpointManagementRequest = {}) => {
      const operation = createEndpointOperation(request);
      await operation.run(() => this.#guildCatalog.syncAll(this));
      return operation.run(() => this.#guildCatalog.getGuildChannelList());
    },
    listGroupMembers: async ({ groupId, signal }: EndpointGroupRequest) =>
      Array.from((await createEndpointOperation({ signal }).run(() => this.getGroupMemberList(Number(groupId)))).values()),
    listRequests: (request: EndpointManagementRequest = {}) => createEndpointOperation(request).run(() => this.#listPendingRequests()),
    approveRequest: request => this.#approveRequest(request),
    rejectRequest: request => this.#rejectRequest(request),
    kickGroupMember: async ({ groupId, userId, signal }: EndpointMemberRequest) => {
      const operation = createEndpointOperation({ signal });
      await operation.run(() => this.setGroupKick(Number(groupId), Number(userId)));
    },
    muteGroupMember: async ({ groupId, userId, durationSeconds: duration, signal }: EndpointMuteRequest) => {
      const operation = createEndpointOperation({ signal });
      await operation.run(() => this.setGroupBan(Number(groupId), Number(userId), duration));
    },
    setGroupAdmin: async ({ groupId, userId, enabled, signal }: EndpointAdminRequest) => {
      const operation = createEndpointOperation({ signal });
      await operation.run(() => this.setGroupAdmin(Number(groupId), Number(userId), enabled));
    },
    deleteFriend: async ({ userId, signal }: EndpointUserRequest) => {
      const operation = createEndpointOperation({ signal });
      await operation.run(() => this.deleteFriend(Number(userId)));
    },
    sendGroupNotice: async ({ groupId, content, signal }: EndpointGroupNoticeRequest) => {
      const operation = createEndpointOperation({ signal });
      if (await operation.run(() => this.sendGroupNotice(Number(groupId), content)) === false) {
        throw new Error('QQ did not confirm the group notice');
      }
    },
    ...createIcqqActionPorts(() => this),
  });

  readonly #inboundMedia: EndpointInboundMediaPort = Object.freeze<EndpointInboundMediaPort>({
    refreshMediaUrl: (url: string) => this.refreshMediaUrl(url),
  });

  readonly #control: EndpointControl = Object.freeze<EndpointControl>({
    recall: async ({ message, signal }) => {
      if (!message.id || message.id.startsWith('outbound:')) return;
      if (!await createEndpointOperation({ signal }).run(() => this.deleteMsg(message.id))) throw new Error('QQ did not confirm message recall');
    },
    addReaction: async ({ message, emoji, signal }) => {
      const target = resolveIcqqGroupReactionTarget(message);
      if (!target) return null;
      try {
        // Do not await protocol ACK — packet timeout must not stall the AI reply.
        await createEndpointOperation({ signal }).run(() => {
          this.#ignoreReactionAck('add', this.pickGroup(target.groupId).setReaction(target.seq, emoji));
        });
      } catch (error) {
        if (error instanceof EndpointDeliveryError && error.code === 'endpoint_inactive') throw error;
        this.#logger.debug(formatCompact({
          op: 'reaction_add_failed',
          error: error instanceof Error ? error.message : String(error),
        }));
      }
      return emoji;
    },
    removeReaction: async ({ message, reactionId, signal }) => {
      const target = resolveIcqqGroupReactionTarget(message);
      if (!target) return;
      try {
        await createEndpointOperation({ signal }).run(() => {
          this.#ignoreReactionAck('remove', this.pickGroup(target.groupId).delReaction(target.seq, reactionId));
        });
      } catch (error) {
        if (error instanceof EndpointDeliveryError && error.code === 'endpoint_inactive') throw error;
        this.#logger.debug(formatCompact({
          op: 'reaction_remove_failed',
          error: error instanceof Error ? error.message : String(error),
        }));
      }
    },
  });

  constructor(options: IcqqEndpointOptions) {
    super(Number(options.config.id), resolveNativeClientConfig(options.config),
      (operation, error) => this.#handleBackgroundFailure(operation, error));
    const name = () => this.endpointName;
    const state = () => this.#transportState;
    const content = () => this.#content;
    this[endpointSpec] = createEndpointSpecification(this, {
      start: signal => this.#startFramework(signal), open: () => this.#openFramework(), close: () => this.#closeFramework(), stop: () => this.#stopFramework(),
      send: request => this.#sendFramework(request), get name() { return name(); },
      get transportState() { return state(); },
      management: this.#management, control: this.#control, inboundMedia: this.#inboundMedia, profile: createIcqqSelfProfile(this),
      get content() { return content(); },
      login: {
        // The lease signal aborts on stop / retirement: never let a slow SDK call block it.
        relogin: async ({ signal }) => { await (signal ? raceAbort(this.relogin(), signal) : this.relogin()); },
        refreshChallenge: async ({ signal }) => {
          await (signal ? raceAbort(this.refreshLoginChallenge(), signal) : this.refreshLoginChallenge());
        },
      },
    });
    this.#logger = getAdapterLogger('icqq', options.config.id);
    // The SDK's own log4js output is replaced by a bridge into this Zhin logger (#1250): one format,
    // no ANSI off a terminal, `logLevel` (default warn), chat text only at debug and escaped onto one
    // line, verification links (sid / sig) and phone numbers redacted.
    if (this.logger) this.logger = bridgeIcqqSdkLogger(this.#logger, options.config.logLevel) as unknown as typeof this.logger;
    this.#contentResolver = new IcqqContentResolver(this);
    this.#content = this.#contentResolver.port;
    this.#options = options;
    this.endpointName = options.config.id;
    this.#login = new IcqqLoginDriver({
      assist: options.loginAssist, client: this, endpointKey: this.endpointName, owner: this.#loginAssistOwner,
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.endpointIdentity ? { endpointIdentity: options.endpointIdentity } : {}),
      logger: this.#logger, ...(options.locale ? { locale: options.locale } : {}),
    });
    this.loginControl = Object.freeze({
      endpointId: this.endpointName,
      state: () => ({
        endpointId: this.endpointName,
        transportState: this.#transportState,
        online: this.isOnline(),
        pending: this.#pendingLoginTasks(),
      }),
      pending: () => this.#pendingLoginTasks(),
      flow: () => this.#loginFlow(),
      relogin: async () => { this.#options.signal?.throwIfAborted(); await this.relogin(); },
      submit: (taskId: string, value: string | Record<string, unknown>) => !this.#options.signal?.aborted && this.#options.loginAssist.submit(taskId, value, this.#options.endpointIdentity),
      cancel: (taskId: string, reason?: string) => !this.#options.signal?.aborted && this.#options.loginAssist.cancel(taskId, reason, this.#options.endpointIdentity),
    });
  }

  #handleBackgroundFailure(operation: IcqqBackgroundOperation, error: unknown): void {
    if (!this.#started || this.#stopped || this.#retiring) return;
    this.#logger.warn(formatCompact({
      op: `icqq_${operation}_failed`, endpoint: this.endpointName,
      error: error instanceof Error ? error.message
        : error && typeof error === 'object' && 'message' in error && typeof error.message === 'string' ? error.message
        : typeof error === 'string' ? error : 'Unknown ICQQ SDK background failure',
      ...(error && typeof error === 'object' && 'code' in error && typeof error.code === 'number' ? { code: error.code } : {}),
    }));
    if (operation === 'sso-heartbeat' && !this.isOnline()) return;
    if (operation === 'login' && !this.#everOnline) return;
    // Delegate to the SDK's existing transport termination, offline event and
    // reconn_interval policy. No account-level logout or second retry timer.
    this.emit('internal.error.network', -2, `ICQQ ${operation} failed`);
  }

  /** Refresh an expired QQNT media download URL using this Endpoint's active rkey session. */
  async refreshMediaUrl(url: string): Promise<string | undefined> {
    if (this.#stopped || this.#retiring || !this.#open || !this.isOnline()) return undefined;
    return refreshIcqqNtMediaUrl(this, url);
  }

  /** Force a login attempt (Console「重新登录」, recovery command): a new login flow. */
  relogin(): Promise<void> {
    return this.#startRelogin(true);
  }

  /** Reset automatic backoff counter and immediately initiate a fresh login attempt. */
  resetBackoffAndRelogin(): Promise<void> {
    this.#clearReloginTimer();
    this.#reloginAttempts = 0;
    this.#recordOpsEvent('relogin.reset', 'info', '已重置退避重连计数并触发重新登录');
    return this.#startRelogin(true);
  }

  /** Record a sanitized cache clear operation into the endpoint timeline. */
  recordCacheCleared(removedCount: number): void {
    this.#recordOpsEvent(
      'cache.cleared',
      'warn',
      removedCount > 0 ? `已清理 ${removedCount} 个设备/Token 缓存文件准备重登` : '已执行缓存清理（未发现旧缓存文件）',
    );
  }

  /** Configured QSign URL for internal health probing only (never serialized directly to Console). */
  getSignApiAddr(): string | undefined {
    const raw = this.#options.config.signApiAddr;
    return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
  }

  /** Target directory & UIN for bounded device/token cache cleanup. */
  getSessionCacheInfo(): { readonly endpointId: string; readonly dataDir: string; readonly uin: string } {
    const selfUin = resolveIcqqSelfUserId(this);
    const dataDir = this.#options.config.dataDir
      ?? (typeof this.dir === 'string' && this.dir ? this.dir : undefined)
      ?? `data/icqq/${this.endpointName}`;
    return {
      endpointId: this.endpointName,
      dataDir,
      uin: selfUin ?? this.#options.config.id,
    };
  }

  /** Read-only operational diagnostics snapshot for the ICQQ workbench. */
  getOpsSnapshot(): IcqqEndpointOpsSnapshot {
    const cfg = this.#options.config;
    const platform = cfg.platform ?? 2;
    const ver = cfg.ver ?? '9.1.70';
    const qqnt = Boolean(cfg.qqnt);
    const ntLogin = Boolean(cfg.ntLogin);
    const autoServer = cfg.autoServer ?? true;
    const dataDir = cfg.dataDir
      ?? (typeof this.dir === 'string' && this.dir ? this.dir : undefined)
      ?? `data/icqq/${this.endpointName}`;
    const rawSign = this.getSignApiAddr();
    let signHost: string | undefined;
    if (rawSign) {
      try {
        signHost = new URL(rawSign).host;
      } catch {
        signHost = undefined;
      }
    }
    const stat = (this.stat ?? {}) as Partial<{
      start_time: number;
      lost_times: number;
      recv_msg_cnt: number;
      sent_msg_cnt: number;
      recv_pkt_cnt: number;
      sent_pkt_cnt: number;
      msg_cnt_per_min: number;
      ver: string;
    }>;
    const startTimeSec = typeof stat.start_time === 'number' && Number.isFinite(stat.start_time) ? stat.start_time : 0;
    const startTimeMs = startTimeSec > 0 ? (startTimeSec > 1e12 ? startTimeSec : startTimeSec * 1000) : 0;
    const selfUin = resolveIcqqSelfUserId(this);
    return {
      endpointId: this.endpointName,
      online: this.isOnline(),
      transportState: this.#transportState,
      everOnline: this.#everOnline,
      ...(typeof this.nickname === 'string' && this.nickname ? { nickname: this.nickname } : {}),
      ...(selfUin ? { uin: selfUin } : {}),
      reloginAttempts: this.#reloginAttempts,
      reloginMaxAttempts: ICQQ_RELOGIN_ATTEMPTS,
      reloginPending: Boolean(this.#reloginTimer),
      reloginInFlight: Boolean(this.#reloginInFlight),
      lastAutoFailure: this.#lastAutoFailure,
      dataDirDisplay: safeDataDirDisplay(dataDir),
      friendCount: this.fl?.size ?? 0,
      groupCount: this.gl?.size ?? 0,
      stat: {
        startTime: startTimeMs,
        uptimeMs: startTimeMs > 0 && this.isOnline() ? Math.max(0, Date.now() - startTimeMs) : 0,
        lostTimes: typeof stat.lost_times === 'number' ? stat.lost_times : 0,
        recvMsgCnt: typeof stat.recv_msg_cnt === 'number' ? stat.recv_msg_cnt : 0,
        sentMsgCnt: typeof stat.sent_msg_cnt === 'number' ? stat.sent_msg_cnt : 0,
        recvPktCnt: typeof stat.recv_pkt_cnt === 'number' ? stat.recv_pkt_cnt : 0,
        sentPktCnt: typeof stat.sent_pkt_cnt === 'number' ? stat.sent_pkt_cnt : 0,
        msgCntPerMin: typeof stat.msg_cnt_per_min === 'number' ? stat.msg_cnt_per_min : 0,
        ...(typeof stat.ver === 'string' && stat.ver ? { sdkVersion: stat.ver } : {}),
      },
      protocol: {
        platform,
        platformLabel: icqqPlatformLabel(platform),
        ver,
        qqnt,
        ntLogin,
        autoReconnect: cfg.autoReconnect,
        autoServer,
        logLevel: cfg.logLevel,
        signConfigured: Boolean(rawSign),
        ...(signHost ? { signHost } : {}),
      },
      recentEvents: Object.freeze([...this.#recentEvents]),
    };
  }

  /** Read-only group & friend asset projection for the ICQQ workbench. */
  getAssetsSnapshot(): {
    readonly online: boolean;
    readonly nickname?: string;
    readonly uin?: string;
    readonly friendCount: number;
    readonly groupCount: number;
    readonly groups: readonly IcqqAssetGroup[];
  } {
    const selfUin = resolveIcqqSelfUserId(this);
    const selfNum = selfUin ? Number(selfUin) : Number(this.uin || 0);
    const nowSec = Math.floor(Date.now() / 1000);
    const encodedEndpoint = encodeURIComponent(this.endpointName);
    const groups: IcqqAssetGroup[] = [];
    for (const info of this.gl?.values() ?? []) {
      const groupId = String(info.group_id);
      const memberInfo = selfNum ? this.gml?.get(info.group_id)?.get(selfNum) : undefined;
      let role: IcqqGroupRole = 'member';
      if (selfNum && info.owner_id === selfNum) role = 'owner';
      else if (info.admin_flag) role = 'admin';
      else if (memberInfo?.role === 'owner' || memberInfo?.role === 'admin') role = memberInfo.role;
      const encodedGroup = encodeURIComponent(groupId);
      groups.push({
        groupId,
        groupName: typeof info.group_name === 'string' && info.group_name.trim() ? info.group_name : `群 ${groupId}`,
        memberCount: Number(info.member_count ?? 0),
        maxMemberCount: Number(info.max_member_count ?? 0),
        role,
        // @icqqjs/icqq's loadGL() writes `shutup_time_whole: v[9] ? 0xffffffff : 0` with `update_time: 0`,
        // causing every normal group to appear whole-muted until group.renew() populates real info (`update_time > 0`).
        wholeMute:
          !(Number(info.shutup_time_whole ?? 0) === 0xffffffff && Number(info.update_time ?? 0) === 0)
          && Number(info.shutup_time_whole ?? 0) > nowSec,
        meMuted: Number(info.shutup_time_me ?? 0) > nowSec,
        chatUrl: `/scope/icqq/${encodedEndpoint}/group:${encodedGroup}?tab=chat`,
        manageUrl: `/scope/icqq/${encodedEndpoint}/group:${encodedGroup}`,
      });
    }
    groups.sort((a, b) => a.groupId.localeCompare(b.groupId, undefined, { numeric: true }));
    return {
      online: this.isOnline(),
      ...(typeof this.nickname === 'string' && this.nickname ? { nickname: this.nickname } : {}),
      ...(selfUin ? { uin: selfUin } : {}),
      friendCount: this.fl?.size ?? 0,
      groupCount: groups.length,
      groups: Object.freeze(groups),
    };
  }

  /**
   * Console「刷新二维码」: a new QR code in place while a QR challenge is shown; any other
   * challenge cannot be refreshed alone, so this logs in again.
   */
  async refreshLoginChallenge(): Promise<void> {
    if (this.#stopped || this.#retiring || this.#options.signal?.aborted) throw new Error('ICQQ endpoint 已停止');
    if (await this.#login.refresh()) return;
    await this.relogin();
  }

  #startRelogin(resetAttempts: boolean): Promise<void> {
    if (this.#stopped || this.#retiring) {
      return Promise.reject(new Error('ICQQ endpoint 已停止'));
    }
    if (this.#reloginInFlight) return this.#reloginInFlight;
    if (resetAttempts) this.#reloginAttempts = 0;
    this.#pendingReloginReason = undefined;
    const task = this.#performRelogin(resetAttempts);
    this.#reloginInFlight = task;
    let reloginFailed = false;
    void task.catch(() => { reloginFailed = true; }).finally(() => {
      if (this.#reloginInFlight === task) this.#reloginInFlight = undefined;
      const pendingReason = this.#pendingReloginReason;
      this.#pendingReloginReason = undefined;
      if (!this.#started || this.#stopped || this.#retiring || this.isOnline()) return;
      if (reloginFailed) {
        this.#scheduleRelogin('relogin_failed');
      } else if (pendingReason) {
        // An async system.login.error / kickoff arrived while this.login() was still in flight.
        this.#scheduleRelogin(pendingReason);
      } else if (!this.#login.busy && !this.#login.awaitingPerson) {
        // Bound silent-drop handshakes (where login() resolves without online/error/challenge)
        // with a 30s watchdog instead of immediately racing a normal qsign handshake.
        this.#armReloginHandshakeWatchdog();
      }
    });
    return task;
  }

  async #performRelogin(manual: boolean): Promise<void> {
    this.#clearReloginTimer();
    this.cancelReconnect();
    // During network outage recovery (or manual relogin with a saved disk token),
    // reset SDK token_retry_count so Client.login() reuses the persisted token
    // just like a fresh process restart instead of forcing a QR rescan.
    if (this.#networkOutageActive || (manual && this.hasSavedToken() && !this.#login.awaitingPerson)) {
      this.resetTokenRetryState();
    }
    this.#logger.info(formatCompact({ op: 'icqq_relogin', endpoint: this.endpointName, manual }));
    // A requested relogin is a new attempt; an automatic retry continues the current timeline.
    if (manual) this.#login.begin(t(this.#options.locale)('loginReconnecting'));
    else this.#login.connect(t(this.#options.locale)('loginReconnecting'));
    try {
      await this.login(this.#options.config.password);
    } catch (error) {
      this.#logger.warn(formatCompact({
        op: 'icqq_relogin_failed',
        endpoint: this.endpointName,
        error: error instanceof Error ? error.message : String(error),
      }));
      throw error;
    }
  }

  /**
   * Automatic backoff relogin, only for failures that need no verification (network drop, kicked,
   * a plain login that did not finish). Never while a person answers a challenge (ADR 0058 §6).
   */
  #scheduleRelogin(reason: 'kickoff' | 'login_network' | 'login_failed' | 'relogin_failed'): void {
    if (!this.#options.config.autoReconnect || this.#stopped || this.#retiring) return;
    if (this.#login.busy) return;
    // A failed verification or an expired challenge waits for the person (next: relogin / refresh).
    if (reason === 'relogin_failed' && this.#login.awaitingPerson) return;
    if (this.#reloginInFlight) {
      this.#pendingReloginReason ??= reason;
      return;
    }
    if (this.#reloginTimer) return;
    if (this.#reloginAttempts >= ICQQ_RELOGIN_ATTEMPTS) {
      // Exhausted: the attempt ends and waits for the person.
      if (!this.#login.awaitingPerson) {
        const message = t(this.#options.locale)('loginRetryExhausted', { attempts: ICQQ_RELOGIN_ATTEMPTS });
        this.#login.fail(this.#lastAutoFailure, message, 'relogin');
        this.#recordOpsEvent('relogin.exhausted', 'warn', sanitizeIcqqLoginMessage(message) || '自动重连次数已达上限，等待人工处理', {
          attempt: this.#reloginAttempts,
        });
        this.#notifyOffline('relogin_exhausted', false, true);
      }
      return;
    }
    const attempt = this.#reloginAttempts++;
    const delayMs = Math.min(300_000, 5_000 * (2 ** Math.min(attempt, 5)));
    const locale = this.#options.locale;
    const scheduledMessage = t(locale)('loginRetryScheduled', {
      reason: t(locale)(reason === 'kickoff' ? 'loginReasonKickoff' : reason === 'login_network' ? 'loginReasonNetwork' : 'loginReasonFailed'),
      seconds: Math.round(delayMs / 1000),
      attempt: attempt + 1,
    });
    this.#login.info(scheduledMessage);
    this.#recordOpsEvent('relogin.scheduled', 'warn', sanitizeIcqqLoginMessage(scheduledMessage), {
      attempt: attempt + 1,
      delayMs,
    });
    this.#logger.info(formatCompact({
      op: 'icqq_relogin_scheduled',
      endpoint: this.endpointName,
      reason,
      attempt: attempt + 1,
      delay_ms: delayMs,
    }));
    this.#reloginTimer = setTimeout(() => {
      this.#reloginTimer = undefined;
      void this.#startRelogin(false).catch(() => {
        // #performRelogin already scheduled the next attempt.
      });
    }, delayMs);
    this.#reloginTimer.unref?.();
  }

  #armReloginHandshakeWatchdog(): void {
    this.#clearReloginHandshakeWatchdog();
    this.#reloginHandshakeTimer = setTimeout(() => {
      this.#reloginHandshakeTimer = undefined;
      if (!this.#started || this.#stopped || this.#retiring || this.isOnline()) return;
      if (this.#login.busy || this.#login.awaitingPerson || this.#reloginInFlight || this.#reloginTimer) return;
      this.#scheduleRelogin('relogin_failed');
    }, 30_000);
    this.#reloginHandshakeTimer.unref?.();
  }

  #clearReloginHandshakeWatchdog(): void {
    if (!this.#reloginHandshakeTimer) return;
    clearTimeout(this.#reloginHandshakeTimer);
    this.#reloginHandshakeTimer = undefined;
  }

  #clearReloginTimer(): void {
    this.#clearReloginHandshakeWatchdog();
    if (!this.#reloginTimer) return;
    clearTimeout(this.#reloginTimer);
    this.#reloginTimer = undefined;
  }

  /** This incarnation's latest login flow (snapshot, including the active challenge's material). */
  #loginFlow(): LoginFlowSnapshot | undefined {
    if (this.#options.signal?.aborted) return undefined;
    const flow = this.#options.loginAssist.getFlow('icqq', this.endpointName);
    const identity = this.#options.endpointIdentity;
    if (!flow || !identity) return flow;
    const own = flow.endpointIdentity;
    return own && own.canonicalId === identity.canonicalId && own.instanceId === identity.instanceId
      && own.epoch === identity.epoch && own.incarnationId === identity.incarnationId ? flow : undefined;
  }

  #pendingLoginTasks(): readonly PendingLoginTask[] {
    if (this.#options.signal?.aborted) return [];
    return this.#options.loginAssist.listPending()
      .filter((task) => task.adapter === 'icqq' && (this.#options.endpointIdentity
        ? task.endpointIdentity?.canonicalId === this.#options.endpointIdentity.canonicalId
          && task.endpointIdentity.instanceId === this.#options.endpointIdentity.instanceId
          && task.endpointIdentity.epoch === this.#options.endpointIdentity.epoch
          && task.endpointIdentity.incarnationId === this.#options.endpointIdentity.incarnationId
        : task.endpointKey === this.endpointName));
  }

  #notifyOffline(reason: string, willRetry: boolean, force = false): void {
    const notifier = this.#options.notifier;
    if (!notifier?.configured) return;
    const now = Date.now();
    if (!force && now - this.#offlineNoticeAt < 60_000) return;
    this.#offlineNoticeAt = now;
    const recovery = willRetry
      ? '已开始自动重新登录。'
      : '请手动重新登录。';
    const qrCommand = `icqq login qr ${this.endpointName}`;
    const confirmCommand = `icqq login confirm ${this.endpointName}`;
    const codeCommand = `icqq login code ${this.endpointName} <内容>`;
    const text = `[Zhin] ICQQ ${this.endpointName} 掉线（${reason}）。${recovery}\n`
      + `恢复：在 QQ 回复 \`${qrCommand}\` 获取二维码，扫码后回复 \`${confirmCommand}\`；`
      + `滑块/短信验证请回复 \`${codeCommand}\`。也可以打开 Console 的 ICQQ 页面完成登录。`;
    void notifier.send(text).then((sent) => {
      if (sent) return;
      this.#logger.warn(formatCompact({
        op: 'icqq_notify_failed',
        endpoint: this.endpointName,
        reason,
      }));
    });
  }

  #notifyChallenge(step: IcqqChallengeKind): void {
    const notifier = this.#options.notifier;
    if (!notifier?.configured) return;
    const now = Date.now();
    if (now - this.#challengeNoticeAt < 30_000) return;
    this.#challengeNoticeAt = now;
    const id = this.endpointName;
    const label = step === 'qrcode' ? '扫码登录'
      : step === 'slider' ? '滑块验证'
        : step === 'device' ? '设备锁验证'
          : step === 'sms' ? '短信验证码'
            : '身份验证';
    const next = step === 'qrcode'
      ? `在 QQ 回复 \`icqq login qr ${id}\` 获取二维码，用手机 QQ 扫码并在手机上确认，登录会自动继续；没有继续时回复 \`icqq login confirm ${id}\`。`
      : step === 'slider'
        ? `打开 Console 的 ICQQ 页面，用验证码辅助页完成滑块即可；也可以回复 \`icqq login status ${id}\` 查看滑块链接，再用 \`icqq login code ${id} <ticket>\` 提交。`
        : step === 'device'
          ? `回复 \`icqq login status ${id}\` 查看验证链接，用手机完成验证后回复 \`icqq login confirm ${id}\`；改用短信验证码请回复 \`icqq login code ${id} sms\`。`
          : step === 'sms'
            ? `收到短信后回复 \`icqq login code ${id} <6 位验证码>\`。`
            : `需要复制设备信息到验证页，请打开 Console 的 ICQQ 页面按步骤完成；完成后点「已完成，继续登录」或回复 \`icqq login confirm ${id}\`。`;
    void notifier.send(`[Zhin] ICQQ ${id} 需要${label}。\n${next}`).then((sent) => {
      if (sent) return;
      this.#logger.warn(formatCompact({
        op: 'icqq_notify_failed',
        endpoint: this.endpointName,
        reason: `login_${step}`,
      }));
    });
  }

  #notifyRecovered(): void {
    const notifier = this.#options.notifier;
    const hadOfflineNotice = this.#offlineNoticeAt > 0;
    this.#offlineNoticeAt = 0;
    this.#challengeNoticeAt = 0;
    if (!notifier?.configured || !hadOfflineNotice) return;
    void notifier.send(`[Zhin] ICQQ ${this.endpointName} 已重新上线。`).then((sent) => {
      if (sent) return;
      this.#logger.warn(formatCompact({ op: 'icqq_notify_failed', endpoint: this.endpointName, reason: 'recovered' }));
    });
  }

  #ignoreReactionAck(action: 'add' | 'remove', task: Promise<unknown> | unknown): void {
    void Promise.resolve(task).catch((error) => {
      this.#logger.debug(formatCompact({
        op: `reaction_${action}_failed`,
        error: error instanceof Error ? error.message : String(error),
      }));
    });
  }

  get #transportState(): EndpointTransportState {
    if (this.#stopped || this.#retiring) return 'stopped';
    if (!this.#started) return 'idle';
    if (this.isOnline()) return 'open';
    if (this.#login.awaitingPerson) return 'closed';
    if (!this.#everOnline) return 'connecting';
    if (!this.#options.config.autoReconnect) return 'closed';
    if (this.#reloginAttempts >= ICQQ_RELOGIN_ATTEMPTS && !this.#reloginTimer && !this.#reloginHandshakeTimer && !this.#reloginInFlight) {
      return 'closed';
    }
    return 'reconnecting';
  }

  async #startFramework(signal: AbortSignal): Promise<void> {
    if (this.#started) return;
    signal.throwIfAborted();
    this.#stopped = false;
    // Invalidate a guard left by a prior lifecycle epoch before admitting a
    // new login attempt on this endpoint instance.
    this.#retirementEpoch += 1;
    this.#retirementArmed = false;
    this.#retiring = false;
    this.off('system.online');
    this.#started = true;
    let resolveOnline!: () => void;
    const onlineReady = new Promise<void>((resolve) => {
      resolveOnline = resolve;
    });
    const onAbort = () => resolveOnline();
    this.#resolveStartOnline = resolveOnline;
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      this.#bindClientEvents();
      this.#login.begin();
      await raceAbort(Promise.resolve(this.login(this.#options.config.password)), signal);
      await onlineReady;
      signal.throwIfAborted();
      await this.#pullPendingSystemMessages(signal);
      signal.throwIfAborted();
      this.#logger.info(
        `connected (direct) | friends: ${this.fl.size} | groups: ${this.gl.size}`,
      );
    } catch (error) {
      this.#notifyOffline('start_failed', false);
      await this.#stopFramework();
      this.#logger.debug(`Failed to connect ICQQ client: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
      throw error;
    } finally {
      signal.removeEventListener('abort', onAbort);
      if (this.#resolveStartOnline === resolveOnline) this.#resolveStartOnline = undefined;
    }
  }

  #openFramework(): void {
    if (this.#retirementArmed) {
      this.#retirementEpoch += 1;
      this.#retirementArmed = false;
      this.off('system.online');
      this.#bindSystemOnlineEvent();
    }
    this.#retiring = false;
    this.#open = true;
    const held = this.#heldInbound.splice(0);
    for (const msg of held) {
      void this.admit(msg).catch((error) => {
        this.#logInboundHandlerFailure('held', error);
      });
    }
  }

  async #closeFramework(): Promise<void> {
    this.#assertExternalLifecycle('close');
    this.#armRetirementFence();
    await Promise.allSettled([...this.#inflightInbound]);
  }

  async #stopFramework(): Promise<void> {
    this.#assertExternalLifecycle('stop');
    this.#stopped = true;
    this.#clearReloginTimer();
    this.#networkOutageActive = false;
    this.#networkTokenRecoveryAttempts = 0;
    this.#login.invalidate();
    this.#armRetirementFence();
    await Promise.allSettled([...this.#inflightInbound]);
    this.#resolveStartOnline?.();
    this.#options.loginAssist.cancelOwned(this.#loginAssistOwner, 'endpoint_stopped');
    this.#heldInbound.length = 0;
    this.#disposeNativeEvents?.();
    this.#disposeNativeEvents = undefined;
    this.#disposeQrcodeError?.();
    this.#disposeQrcodeError = undefined;
    this.#disposeTokenExpire?.();
    this.#disposeTokenExpire = undefined;
    for (const event of BOUND_EVENTS) {
      // The retirement guard owns this matcher until a late login handshake
      // has finished. start()/open() replace it with the normal listener.
      if (event !== 'system.online') this.off(event);
    }
    // `Client.logout()` sends an account-level unregister packet before it
    // closes this transport. During config HMR the replacement endpoint for
    // the same UIN is already online, so unregistering the retiring generation
    // also closes the replacement session. Endpoint ownership is transport
    // scoped: retire only this Client's TCP connection.
    try {
      this.terminate();
    } catch { /* ignore */ }
      this.#inboundDeduper.clear();
      this.#sideEventDeduper.clear();
    this.#guildCatalog.clear();
    this.#started = false;
    this.#logger.debug(formatCompact({ op: 'disconnect' }));
  }

  #armRetirementFence(): void {
    this.#retiring = true;
    this.#open = false;
    if (this.#retirementArmed) return;
    this.#retirementArmed = true;
    const retirementEpoch = ++this.#retirementEpoch;
    // ICQQ owns reconnect through this per-Client timer. Clear it before any
    // asynchronous drain so a queued callback cannot enter while close waits.
    this.cancelReconnect();
    // A login callback may already be inside the SDK handshake, which has no
    // abort API. Replace the normal online listener with an epoch-owned guard
    // before draining inbound work. Transport termination is account-local;
    // logout would also unregister an HMR replacement using the same UIN.
    this.off('system.online');
    this.on('system.online', () => {
      if (this.#retirementEpoch !== retirementEpoch || !this.#retiring) return;
      try {
        this.terminate();
      } catch { /* already closed */ }
    });
  }

  /** A dropped or reconnecting login: nothing reaches the SDK, so the caller may safely send again later. */
  #assertOnline(): void {
    if (!this.#started || !this.isOnline()) throw new EndpointDeliveryError('endpoint_disconnected', 'icqq endpoint 未连接', 'not_sent');
  }

  async #sendFramework({ conversation, payload, signal }: EndpointSendRequest): Promise<EndpointSendResult> {
    this.#assertOnline();
    const operation = createEndpointOperation({ signal });
    const mediaMode = resolveIcqqOutboundMediaMode(this.#options.config);
    const prepared = await operation.prepare(async () => isIcqqSegmentPayload(payload)
      ? prepareIcqqOutboundMedia(normalizeIcqqImageMedia(await fetchIcqqRemoteMedia(payload, {
        ...(signal ? { signal } : {}),
        ...(this.#options.fetchMedia ? { fetchMedia: this.#options.fetchMedia } : {}),
      })), mediaMode)
      : { content: payload, dispose() {} });
    // Cancellation ends our wait, not the SDK's use of temporary media. The actual native
    // promises own that resource until they settle, including a late rejection after cancellation.
    const pendingSends = new Set<Promise<{ message_id?: unknown }>>();
    const sendNative = (target: ReturnType<typeof icqqOutboundTarget>, message: Sendable) => {
      const task = this.#sendNative(target, message);
      pendingSends.add(task);
      const settled = () => { pendingSends.delete(task); };
      void task.then(settled, settled);
      return task;
    };
    try {
      // Standalone elements (share / file / …) are split into ordered messages.
      const messages = formatOutboundMessageParts(prepared.content);
      const parsed = icqqOutboundTarget(conversation);
      const parts: EndpointSendPart[] = [];
      // Media preparation can take long enough to lose the connection.
      this.#assertOnline();
      for (const [index, { message, sourceIndices }] of messages.entries()) {
        const preview = formatIcqqSendablePreview(message);
        let result: { message_id?: unknown };
        try {
          result = await operation.run(() => sendNative(parsed, message));
        } catch (error) {
          this.#logger.warn(formatCompact({
            op: 'icqq_send_failed',
            target: `${conversation.kind}:${conversation.id}`,
            part: messages.length > 1 ? `${index + 1}/${messages.length}` : undefined,
            error: describeUnknownError(error),
            preview: truncatePreview(preview, 120),
          }));
          if (index === 0) throw error;
          // Earlier sends completed; retrying can duplicate accepted messages, even without ids.
          throw new EndpointDeliveryError('partial_delivery', `ICQQ completed ${index} of ${messages.length} message sends`, 'unknown', { cause: error, parts });
        }
        const rawId = result?.message_id;
        const id = (typeof rawId === 'string' || (typeof rawId === 'number' && Number.isFinite(rawId))) && String(rawId).trim() !== ''
          ? String(rawId) : undefined;
        parts.push({ ...(id ? { messageId: id } : {}), ...(sourceIndices ? { sourceIndices } : {}) });
        if (id && conversation.kind === 'group') this.#rememberGroupMessageId(id);
        this.#logger.info(
          `send ${conversation.kind}:${conversation.id} | id: ${id ?? '-'} | ${truncatePreview(preview, 80)}`,
        );
      }
      // A resolved share/file call has no message identity; retain that unknown slot in the batch.
      if (!parts.some(part => part.messageId)) {
        throw new EndpointDeliveryError('delivery_unconfirmed', 'Message delivery is unconfirmed: ICQQ returned no message_id', 'unknown', { parts });
      }
      return { parts };
    } finally {
      const disposeMedia = () => {
        try { prepared.dispose(); } catch (error) {
          // Temporary-file cleanup cannot change an observed send result.
          this.#logger.warn(formatCompact({ op: 'icqq_media_cleanup_failed', error: describeUnknownError(error) }));
        }
      };
      if (pendingSends.size) void Promise.allSettled([...pendingSends]).then(disposeMedia);
      else disposeMedia();
    }
  }

  async #sendNative(
    target: ReturnType<typeof icqqOutboundTarget>,
    message: Sendable,
  ): Promise<{ message_id?: unknown }> {
    if (isIcqqShareElement(message)) {
      switch (target.kind) {
        case 'private': {
          const friend = this.pickFriend(target.userId);
          await friend.share(message);
          return {};
        }
        case 'group': {
          const group = this.pickGroup(target.groupId);
          await group.share(message);
          return {};
        }
        case 'temp':
          await this.pickMember(target.groupId, target.userId).share(message);
          return {};
        case 'channel': {
          const channel = this.pickGuild(target.guildId).channels.get(target.channelId);
          if (!channel) {
            throw new TypeError(`ICQQ guild channel is unavailable: ${target.guildId}/${target.channelId}`);
          }
          await channel.share(message);
          return {};
        }
      }
    }
    if (isIcqqFileElement(message)) {
      switch (target.kind) {
        case 'private': {
          await this.pickFriend(target.userId).sendFile(message.file, message.name);
          return {};
        }
        case 'group': {
          await this.pickGroup(target.groupId).sendFile(message.file, '/', message.name);
          return {};
        }
        case 'temp':
        case 'channel':
          throw new TypeError(`ICQQ ${target.kind} conversation does not support file delivery`);
      }
    }
    switch (target.kind) {
      case 'private':
        return this.sendPrivateMsg(target.userId, message);
      case 'group':
        return this.sendGroupMsg(target.groupId, message);
      case 'temp':
        return this.sendTempMsg(target.groupId, target.userId, message);
      case 'channel':
        return this.sendGuildMsg(target.guildId, target.channelId, message) as unknown as { message_id?: unknown };
    }
  }

  admit(msg: IcqqInboundMessage): Promise<void> {
    return this.#trackInbound(() => this.#deliverInbound(msg));
  }

  #trackInbound(run: () => Promise<void>): Promise<void> {
    const owner = Symbol('icqq-inbound');
    let settle!: () => void;
    const settlement = new Promise<void>((resolve) => { settle = resolve; });
    this.#inflightInbound.add(settlement);
    let operation: Promise<void>;
    try {
      operation = this.#inboundOwner.run(owner, () => this[endpointSpec].events.run(run));
    } catch (error) {
      this.#inflightInbound.delete(settlement);
      settle();
      return Promise.reject(error);
    }
    return operation.finally(() => {
      this.#inflightInbound.delete(settlement);
      settle();
    });
  }

  #assertExternalLifecycle(operation: 'close' | 'stop'): void {
    if (!this.#inboundOwner.getStore()) return;
    throw new Error(
      `ICQQ endpoint ${operation} cannot run inside its own inbound receive; invoke it from the owning lifecycle`,
    );
  }

  async #deliverInbound(msg: IcqqInboundMessage, admittedBeforeRetire = false): Promise<void> {
    const conversation = msg.conversation;
    if (!this.#open && !admittedBeforeRetire) {
      if (this.#retiring) return;
      if (this.#heldInbound.length >= INBOUND_HOLD_LIMIT) {
        const dropped = this.#heldInbound.shift();
        this.#logger.warn(formatCompact({
          op: 'icqq_inbound_hold_drop',
          endpoint: this.endpointName,
          id: dropped?.id,
          target: dropped
            ? `${dropped.conversation.kind}:${dropped.conversation.id}`
            : undefined,
          limit: INBOUND_HOLD_LIMIT,
        }));
      }
      this.#heldInbound.push(msg);
      this.#logger.info(
        `hold ${conversation.kind}:${conversation.id}`
        + (msg.sender ? ` from ${msg.sender.name ?? msg.sender.id}` : '')
        + ` until open | ${truncatePreview(msg.content, 80)}`,
      );
      return;
    }
    const mentioned = isIcqqBotMentioned({
      uin: this.endpointName,
      content: msg.segments,
      rawMessage: msg.content,
    });
    this.#logger.info(
      `recv ${conversation.kind}:${conversation.id}`
      + (msg.sender ? ` from ${msg.sender.name ?? msg.sender.id}` : '')
      + (mentioned ? ' (mentioned)' : '')
      + ` | ${truncatePreview(msg.content, 80)}`,
    );
    await this[endpointSpec].events.emit('message.receive', {
      event: msg.event,
      platformSentAt: Number.isFinite(msg.platformSentAt) ? msg.platformSentAt : undefined,
      conversation,
      message: { conversation, id: msg.id },
      content: msg.content,
      ...(msg.segments ? { segments: msg.segments } : {}),
      sender: msg.sender,
      endpointId: this.endpointName,
      ...(mentioned ? { mentioned: true } : {}),
      ...(msg.replyTo ? { replyTo: msg.replyTo } : {}),
      metadata: Object.freeze({
        channelType: msg.channelType,
        ...(msg.metadata ?? {}),
      }),
    }).catch((err) => {
      this.#logger.warn(formatCompact({
        op: 'recv',
        endpoint: this.endpointName,
        target: `${conversation.kind}:${conversation.id}`,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      }));
    });
  }

  #bindClientEvents(): void {
    this.#bindNativeEvents();
    const safe = (label: string, fn: () => void): void => {
      void this[endpointSpec].events.run(fn).catch(() => {
        this.#logger.debug(formatCompact({ op: 'icqq_event_not_admitted', endpoint: this.endpointName, event: label }));
      });
    };
    this.on('message.private', (event) => {
      this.#startMessageEvent('message.private', event);
    });
    this.on('message.group', (event) => {
      this.#startMessageEvent('message.group', event);
    });
    this.on('message.guild', (event) => {
      void this.#trackInbound(() => this.#handleGuildEvent(event)).catch((error) => {
        this.#logInboundHandlerFailure('message.guild', error);
      });
    });
    this.on('request.friend', (event) => safe('request.friend', () => {
      this.#onRequestEvent(serializeIcqqEvent(event));
    }));
    this.on('request.group', (event) => safe('request.group', () => {
      this.#onRequestEvent(serializeIcqqEvent(event));
    }));
    this.on('notice.friend', (event) => safe('notice.friend', () => {
      this.#onNoticeEvent(serializeIcqqEvent(event));
    }));
    this.on('notice.group', (event) => safe('notice.group', () => {
      this.#onNoticeEvent(serializeIcqqEvent(event));
    }));
    this.#bindSystemOnlineEvent();
    this.on('system.offline', (event) => {
      this.#logSystemEvent('offline', event);
      this.#notifyOffline('offline', this.#options.config.autoReconnect);
    });
    this.on('system.offline.network', (event) => {
      this.#logSystemEvent('offline.network', event);
      this.#notifyOffline('network', this.#options.config.autoReconnect);
      if (this.#everOnline && this.#options.config.autoReconnect && !this.#stopped && !this.#retiring) {
        this.#networkOutageActive = true;
        // Take over reconnect with exponential backoff so transient outages do not
        // exhaust the SDK's 2-attempt token_retry_num and force a QR rescan.
        this.cancelReconnect();
        this.#lastAutoFailure = 'network';
        this.#scheduleRelogin('login_network');
      }
    });
    this.#disposeTokenExpire?.();
    const disposeTokenExpire = this.on('system.token.expire', () => {
      if (this.#retiring || this.#stopped || this.#options.signal?.aborted) return;
      if (
        this.#networkOutageActive
        && this.#options.config.autoReconnect
        && this.hasSavedToken()
        && this.#networkTokenRecoveryAttempts < ICQQ_NETWORK_TOKEN_RECOVERY_LIMIT
      ) {
        this.#networkTokenRecoveryAttempts += 1;
        const attempt = this.#networkTokenRecoveryAttempts;
        // The SDK emits system.token.expire *before* incrementing token_retry_count and
        // scheduling its 3s login_timer. Reset both synchronously and in a microtask so
        // the SDK's immediate follow-up mutations are neutralized before its timer fires.
        this.cancelReconnect();
        this.resetTokenRetryState();
        queueMicrotask(() => {
          if (this.#stopped || this.#retiring || this.isOnline()) return;
          this.cancelReconnect();
          this.resetTokenRetryState();
          this.#scheduleRelogin('login_network');
        });
        this.#logger.warn(formatCompact({
          op: 'icqq_network_token_recovery',
          endpoint: this.endpointName,
          attempt,
          limit: ICQQ_NETWORK_TOKEN_RECOVERY_LIMIT,
        }));
        this.#recordOpsEvent(
          'token.recovery',
          'warn',
          `断网重连期间触发 token 过期信号，保留本地会话并在退避后重试恢复登录（第 ${attempt}/${ICQQ_NETWORK_TOKEN_RECOVERY_LIMIT} 次）`,
          { attempt },
        );
        return;
      }
      this.#logSystemEvent('token.expire', null, { reason: 'token_expired' });
    });
    this.#disposeTokenExpire = () => { disposeTokenExpire(); };
    this.on('system.offline.kickoff', (event) => {
      this.#logSystemEvent('offline.kickoff', event);
      this.#notifyOffline('kickoff', this.#options.config.autoReconnect);
      this.#scheduleRelogin('kickoff');
    });
    this.on('system.login.qrcode', (event) => {
      this.#logger.info('icqq 收到二维码登录事件，等待扫码（Console / 终端 / QQ 命令）');
      this.#handleLoginChallenge('qrcode', event);
    });
    this.on('system.login.device', (event) => {
      this.#handleLoginChallenge('device', event);
    });
    this.on('system.login.slider', (event) => {
      this.#handleLoginChallenge('slider', event);
    });
    this.on('system.login.error', (event) => {
      const raw = event && typeof event === 'object' ? event as { code?: unknown; message?: unknown } : {};
      this.#logSystemEvent('login.error', event, {
        ...(typeof raw.code === 'number' ? { code: raw.code } : {}),
        message: sanitizeIcqqLoginMessage(raw.message),
      });
      if (this.#retiring || this.#stopped || this.#options.signal?.aborted) return;
      this.#handleLoginError(event);
    });
    // The SDK's second scan query (inside qrcodeLogin) failed: report it instead of verifying forever.
    // Only our listener is removed on stop (the SDK has its own one on this internal event).
    this.#disposeQrcodeError?.();
    const disposeQrcodeError = this.on('internal.error.qrcode', (code: unknown, message: unknown) => {
      if (this.#retiring || this.#stopped || this.#options.signal?.aborted) return;
      this.#login.qrcodeError(code, message);
    });
    this.#disposeQrcodeError = () => { disposeQrcodeError(); };
    this.on('system.login.auth', (event) => {
      this.#handleLoginChallenge('auth', event);
    });
  }

  #bindSystemOnlineEvent(): void {
    this.on('system.online', (event) => {
      if (this.#retiring) return;
      this.#everOnline = true;
      this.#networkOutageActive = false;
      this.#networkTokenRecoveryAttempts = 0;
      this.#login.online();
      this.#clearReloginTimer();
      this.#reloginAttempts = 0;
      this.#notifyRecovered();
      try {
        this.#resolveStartOnline?.();
        try {
          // transport 重连不清除（账号不变）；stop/retire 由基类撤销登记。上报失败不影响上线流程。
          this[endpointSpec].reportSelfUserId(resolveIcqqSelfUserId(this));
        } catch (error) {
          this.#logger.warn(formatCompact({
            op: 'icqq_report_self_user_id_failed',
            endpoint: this.endpointName,
            error: error instanceof Error ? error.message : String(error),
          }));
        }
        this.#logSystemEvent('online', event);
      } catch (error) {
        this.#logger.warn(formatCompact({
          op: 'icqq_event_handler',
          endpoint: this.endpointName,
          event: 'system.online',
          error: error instanceof Error ? error.message : String(error),
        }));
      }
    });
  }

  /** Forward every public SDK event, including protocol extensions unknown to Zhin. */
  #bindNativeEvents(): void {
    this.#disposeNativeEvents?.();
    let matchedName: string | undefined;
    const registration = this.on(
      (eventName: unknown) => {
        matchedName = typeof eventName === 'string' && !eventName.startsWith('internal.')
          ? eventName
          : undefined;
        return matchedName !== undefined;
      },
      (event: unknown) => {
        const name = matchedName;
        if (name) this.#emitNativeEvent(name, event);
      },
    );
    this.#disposeNativeEvents = () => registration();
  }

  #emitNativeEvent(name: string, event: unknown): void {
    void this[endpointSpec].events.platform(name, event).catch((error) => {
      this.#logger.warn(formatCompact({
        op: 'icqq_platform_event_failed',
        endpoint: this.endpointName,
        event: name,
        error: error instanceof Error ? error.message : String(error),
      }));
    });
  }

  #handleLoginChallenge(step: Exclude<IcqqChallengeKind, 'sms'>, event: unknown): void {
    if (this.#retiring || this.#stopped || this.#options.signal?.aborted) return;
    const payload = serializeIcqqEvent(event) ?? (event && typeof event === 'object'
      ? event as Record<string, unknown>
      : null);
    // Verification links carry a session id (sid / sig): logs get the challenge kind and host only.
    this.#logSystemEvent(`login.${step}`, event, loginChallengeLogLine(step, payload));
    this.#clearReloginTimer();
    this.#notifyChallenge(step);
    // The QR image is a Buffer, which serialization drops; the driver reads the raw event.
    const raw = event && typeof event === 'object' ? event as Record<string, unknown> : {};
    this.#login.challenge(step, { ...(payload ?? {}), ...raw });
  }

  /**
   * `system.login.error` (ADR 0058 §5–6): a wrong code stays on its challenge; a verification
   * failure ends the attempt and waits for the person (`next`). Only a plain login that failed on
   * the network or for an unknown reason, without any challenge, keeps the automatic backoff.
   */
  #handleLoginError(event: unknown): void {
    const { mapping, hadChallenge, retrying } = this.#login.loginError(event);
    this.#logger.warn(formatCompact({
      op: 'icqq_login_error', endpoint: this.endpointName, code: mapping.code,
      ...(mapping.platformCode !== undefined ? { platform_code: mapping.platformCode } : {}),
    }));
    if (retrying) return;
    const autoRetry = this.#options.config.autoReconnect
      && (mapping.code === 'network' || (mapping.code === 'unknown' && !hadChallenge));
    this.#notifyOffline('login_error', autoRetry);
    if (autoRetry) {
      this.#login.outcome({ result: 'rejected', code: mapping.code, message: mapping.message, next: 'wait' });
      this.#lastAutoFailure = mapping.code === 'network' ? 'network' : 'unknown';
      this.#scheduleRelogin(mapping.code === 'network' ? 'login_network' : 'login_failed');
      return;
    }
    this.#clearReloginTimer();
    this.#login.fail(mapping.code, mapping.message, mapping.next);
  }

  /**
   * `safe` replaces the payload in the log line and the `system.receive` side event (login
   * challenges keep only kind and host: links carry a sid, plus phone / device / QR image).
   */
  #logSystemEvent(type: string, event: unknown, safe?: Record<string, unknown> | null): void {
    const payload = safe === undefined ? serializeIcqqEvent(event) : safe;
    const line = payload;
    this.#logger[icqqSystemEventLogLevel(type)](formatCompact({
      op: `system.${type}`,
      endpoint: this.endpointName,
      ...(line ? { event: JSON.stringify(line) } : {}),
    }));
    this.#recordOpsEvent(
      type,
      icqqSystemEventLogLevel(type),
      summarizeOpsEvent(type, payload),
      {
        ...(payload && (typeof payload.code === 'number' || typeof payload.code === 'string') ? { code: payload.code } : {}),
      },
    );
    this.#dispatchIcqqSystemSideEvent(type, payload);
  }

  #recordOpsEvent(
    kind: string,
    level: 'info' | 'warn',
    message: string,
    extra: { readonly code?: number | string; readonly attempt?: number; readonly delayMs?: number } = {},
  ): void {
    const clean = sanitizeIcqqLoginMessage(message) || kind;
    this.#eventSeq += 1;
    this.#recentEvents.unshift(Object.freeze({
      id: `${this.endpointName}-${this.#eventSeq}`,
      kind,
      level,
      timestamp: Date.now(),
      message: clean,
      ...(extra.code !== undefined ? { code: extra.code } : {}),
      ...(extra.attempt !== undefined ? { attempt: extra.attempt } : {}),
      ...(extra.delayMs !== undefined ? { delayMs: extra.delayMs } : {}),
    }));
    if (this.#recentEvents.length > ICQQ_MAX_OPS_EVENTS) {
      this.#recentEvents.length = ICQQ_MAX_OPS_EVENTS;
    }
  }

  #dispatchIcqqSideEvent(payload: Record<string, unknown>): void {
    const postType = String(payload.post_type ?? '');
    const isRequest = postType === 'request' || postType.startsWith('request.');
    const flag = payload.flag != null ? String(payload.flag) : '';
    void receiveOneBotLikeSideEvent((name, payload) => this[endpointSpec].events.emit(name, payload), {
      adapter: 'icqq',
      endpointKey: this.endpointName,
      platform: 'icqq',
      raw: payload,
      ...(isRequest ? {
        approve: (id, remark) => this.#approveRequest({ requestId: flag || id, remark }),
        reject: (id, reason) => this.#rejectRequest({ requestId: flag || id, reason }),
      } : {}),
    }).catch((err) => {
      this.#logger.warn(formatCompact({
        op: 'icqq_side_event_failed',
        endpoint: this.endpointName,
        post_type: postType || undefined,
        error: err instanceof Error ? err.message : String(err),
      }));
    });
  }

  #dispatchIcqqSystemSideEvent(type: string, payload: Record<string, unknown> | null): void {
    void this[endpointSpec].events.emit('system.receive', buildSystem(payload ?? {}, {
      id: `system:${this.endpointName}:${type}:${Date.now()}`,
      clientAdapter: 'icqq',
      endpointId: this.endpointName,
      type: 'system',
      name: `system.${type}`,
      timestamp: Date.now(),
    })).catch((err) => {
      this.#logger.warn(formatCompact({
        op: 'icqq_system_side_event_failed',
        endpoint: this.endpointName,
        type,
        error: err instanceof Error ? err.message : String(err),
      }));
    });
  }

  async #handleMessageEvent(eventName: 'message.private' | 'message.group', event: unknown): Promise<void> {
    if (this.#retiring) return;
    const admittedBeforeRetire = this.#open;
    const payload = serializeIcqqEvent(event);
    if (!payload || !isIcqqMessagePostType(payload)) {
      this.#logger.debug(formatCompact({
        op: 'icqq_inbound_skip',
        reason: payload ? 'not_message_post' : 'serialize_failed',
        endpoint: this.endpointName,
        event: eventName,
      }));
      return;
    }
    const data = payload as IcqqMessageEvent;
    if (shouldSkipSelfInboundMessage(data)) {
      this.#logger.debug(formatCompact({
        op: 'icqq_inbound_skip',
        reason: 'self',
        endpoint: this.endpointName,
        user_id: data.user_id,
        self_id: data.self_id,
      }));
      return;
    }
    const contact = this.#resolveInboundContact(data);
    if (contact) {
      await resolveIcqqInboundMedia(data.message, {
        getPttUrl: (element) => contact.getPttUrl(element as PttElem),
        getVideoUrl: (element) => contact.getVideoUrl(element as VideoElem),
      });
      if (!this.#started) return;
    }
    if (data.group_id != null && data.message_id != null) this.#rememberGroupMessageId(String(data.message_id));
    const normalized = normalizeIcqqInboundMessage(data);
    if (!normalized) {
      this.#logger.debug(formatCompact({
        op: 'icqq_inbound_skip',
        reason: 'normalize_failed',
        endpoint: this.endpointName,
        event: eventName,
        message_id: data.message_id,
      }));
      return;
    }
    if (!this.#inboundDeduper.shouldProcess(normalized.messageId)) {
      this.#logger.debug(formatCompact({
        op: 'icqq_inbound_skip',
        reason: 'dedupe',
        endpoint: this.endpointName,
        id: normalized.messageId,
      }));
      return;
    }
    const conversation = icqqInboundConversation(String(this.#options.id), {
      channelType: normalized.channelType,
      channelId: normalized.channelId,
      channelParentGroupId: normalized.channelParentGroupId,
      name: normalized.groupName,
    });
    const quoteId = resolveIcqqQuoteIdFromEvent(data);
    const quoted = messageLookupFromIcqqSource(findIcqqNestedMessageSource(data), {
      groupId: data.group_id,
      messageType: data.message_type ?? data.type,
    });
    if (quoteId && quoted) {
      this.#contentResolver.remember(quoteId, Object.freeze({
        ref: Object.freeze({ conversation, id: quoteId }),
        ...(quoted.sender?.id ? { actor: Object.freeze({
          id: quoted.sender.id,
          ...(quoted.sender.name ? { displayName: quoted.sender.name } : {}),
        }) } : {}),
        segments: Object.freeze(toCanonicalSegments(
          Array.isArray(quoted.content)
            ? quoted.content
            : [{ type: 'text', data: { text: quoted.content } }],
        )),
        timestamp: quoted.time ? quoted.time * (quoted.time < 1e12 ? 1000 : 1) : Date.now(),
      }));
    }
    await this.#deliverInbound({
      event,
      platformSentAt: normalized.timestampMs,
      id: normalized.messageId,
      conversation,
      content: formatInboundContent(normalized.rawMessage),
      segments: normalized.content,
      sender: {
        id: normalized.userId,
        name: normalized.nickname || undefined,
        avatar: qqAvatarUrl(normalized.userId),
        ...(normalized.senderRole ? { platform: { standing: normalized.senderRole } } : {}),
      },
      channelType: normalized.channelType,
      ...(quoteId ? { replyTo: { id: quoteId } } : {}),
      metadata: {
        nickname: normalized.nickname,
        senderRole: normalized.senderRole,
        platformSentAt: normalized.timestampMs,
      },
    }, admittedBeforeRetire);
  }

  #startMessageEvent(eventName: 'message.private' | 'message.group', event: unknown): void {
    const operation = this.#trackInbound(() => this.#handleMessageEvent(eventName, event));
    void operation.catch((error) => {
      this.#logInboundHandlerFailure(eventName, error);
    });
  }

  #resolveInboundContact(data: IcqqMessageEvent) {
    const userId = Number(data.user_id ?? data.from_id);
    if (!Number.isFinite(userId) || userId <= 0) return null;
    if (data.message_type === 'group' || data.group_id != null) {
      const groupId = Number(data.group_id);
      return Number.isFinite(groupId) && groupId > 0 ? this.pickGroup(groupId) : null;
    }
    const sourceGroupId = Number(data.sender?.group_id);
    if (Number.isFinite(sourceGroupId) && sourceGroupId > 0) {
      return this.pickMember(sourceGroupId, userId);
    }
    return this.pickFriend(userId);
  }

  #logInboundHandlerFailure(event: string, error: unknown): void {
    this.#logger.warn(formatCompact({
      op: 'icqq_inbound_handler_failed',
      endpoint: this.endpointName,
      event,
      error: describeUnknownError(error),
    }));
  }

  async #handleGuildEvent(event: unknown): Promise<void> {
    const payload = serializeIcqqEvent(event);
    if (!payload || typeof payload !== 'object') return;
    const normalized = normalizeIcqqGuildInboundMessage(
      payload as Parameters<typeof normalizeIcqqGuildInboundMessage>[0],
    );
    if (!normalized) {
      this.#logger.debug(formatCompact({
        op: 'icqq_inbound_skip',
        reason: 'guild_normalize_failed',
        endpoint: this.endpointName,
      }));
      return;
    }
    this.#guildCatalog.upsertFromInbound(normalized.raw);
    if (!this.#inboundDeduper.shouldProcess(`guild:${normalized.messageId}`)) {
      this.#logger.debug(formatCompact({
        op: 'icqq_inbound_skip',
        reason: 'dedupe',
        endpoint: this.endpointName,
        id: `guild:${normalized.messageId}`,
      }));
      return;
    }
    await this.admit({
      event,
      platformSentAt: typeof normalized.raw.time === 'number' && Number.isFinite(normalized.raw.time)
        ? normalized.timestampMs : undefined,
      id: normalized.messageId,
      conversation: icqqInboundConversation(String(this.#options.id), {
        channelType: 'channel',
        channelId: normalized.channelId,
        guildId: normalized.guildId,
      }),
      content: formatInboundContent(normalized.rawMessage),
      segments: normalized.content,
      sender: { id: normalized.userId, name: normalized.nickname || undefined },
      channelType: 'channel',
      metadata: {
        guildId: normalized.guildId,
        nickname: normalized.nickname,
      },
    });
  }

  #onRequestEvent(payload: Record<string, unknown> | null): void {
    if (!payload || !isIcqqRequestPayload(payload)) return;
    const flag = payload.flag != null ? String(payload.flag) : (payload.seq != null ? String(payload.seq) : '');
    if (flag && !this.#sideEventDeduper.shouldProcess(`request:${flag}`)) return;
    this.#dispatchIcqqSideEvent(payload);
  }

  #onNoticeEvent(input: Record<string, unknown> | null): void {
    if (!input || !isIcqqNoticePayload(input)) return;
    // icqq group reactions carry no time: stamp the receipt, so a later add / remove of the same
    // reaction is a new event (dedupe and the conversation journal key on it) and replays in order.
    const payload = input.sub_type === 'reaction' && input.time == null
      ? { ...input, time: Math.floor(Date.now() / 1000) }
      : input;
    if (!this.#sideEventDeduper.shouldProcess(icqqNoticeDedupeKey(payload))) return;
    if (payload.sub_type === 'reaction') {
      // icqq only names the reacted message by seq; the Console and the conversation journal key
      // messages by their full message_id, so resolve it before the notice goes out. Reactions go
      // out one at a time, in arrival order, even when a lookup is slow.
      const task = this.#reactionDispatch.then(async () => {
        const messageId = isIcqqGroupReactionWithoutMessageId(payload)
          ? await this.#resolveReactionMessageId(payload).catch(() => undefined)
          : undefined;
        if (!this.#started || this.#stopped || this.#retiring) return;
        this.#dispatchIcqqSideEvent(messageId ? { ...payload, message_id: messageId } : payload);
      });
      this.#reactionDispatch = task.catch(() => undefined);
      return;
    }
    this.#dispatchIcqqSideEvent(payload);
  }

  /** group:seq → full message_id of group messages this account saw or sent (bounded, newest kept). */
  #rememberGroupMessageId(messageId: string, known?: { groupId: number; seq: number }): void {
    let key: string;
    if (known) {
      key = `${known.groupId}:${known.seq}`;
    } else {
      let parsed: { group_id: number; seq: number };
      try {
        parsed = parseGroupMessageId(messageId);
      } catch {
        return;
      }
      if (!(parsed.group_id > 0) || !(parsed.seq > 0)) return;
      key = `${parsed.group_id}:${parsed.seq}`;
    }
    this.#groupMessageIds.delete(key);
    this.#groupMessageIds.set(key, messageId);
    if (this.#groupMessageIds.size > GROUP_MESSAGE_ID_CACHE_LIMIT) {
      const oldest = this.#groupMessageIds.keys().next().value;
      if (oldest !== undefined) this.#groupMessageIds.delete(oldest);
    }
  }

  async #resolveReactionMessageId(payload: Record<string, unknown>): Promise<string | undefined> {
    const groupId = Number(payload.group_id);
    const seq = Number(payload.seq);
    const cached = this.#groupMessageIds.get(`${groupId}:${seq}`);
    if (cached) return cached;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const history = await Promise.race([
        this.pickGroup(groupId).getChatHistory(seq, 1),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('timeout')), REACTION_MESSAGE_LOOKUP_TIMEOUT_MS);
        }),
      ]);
      const found = history.find((message) => Number(message.seq) === seq);
      if (!found?.message_id) return undefined;
      this.#rememberGroupMessageId(found.message_id, { groupId, seq });
      return found.message_id;
    } catch (error) {
      this.#logger.debug(formatCompact({
        op: 'icqq_reaction_message_lookup_failed',
        endpoint: this.endpointName,
        group: groupId,
        seq,
        error: describeUnknownError(error),
      }));
      return undefined;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  async #listPendingRequests(): Promise<readonly EndpointPendingRequest[]> {
    const messages = await this.getSystemMsg();
    const rows: EndpointPendingRequest[] = [];
    for (const raw of messages) {
      const msg = raw as unknown as IcqqSystemMessage & { request_type?: string };
      const kind = msg.request_type === 'friend' ? 'friend' : 'group';
      const platformRequestId = (msg.flag && String(msg.flag).trim())
        || (msg.seq != null ? String(msg.seq) : '');
      if (!platformRequestId || msg.user_id == null) continue;
      const createdAt = Number(msg.time);
      rows.push(Object.freeze({
        platform_request_id: platformRequestId,
        type: kind,
        scene_type: kind === 'group' ? 'group' : null,
        scene_id: String(kind === 'group' ? (msg.group_id ?? msg.user_id) : msg.user_id),
        sub_type: kind === 'group' ? (msg.type != null ? String(msg.type) : null) : null,
        actor_id: String(msg.user_id),
        actor_name: msg.nickname != null ? String(msg.nickname) : null,
        comment: msg.comment != null ? String(msg.comment) : null,
        created_at: Number.isFinite(createdAt) && createdAt > 0
          ? (createdAt < 1e12 ? createdAt * 1000 : createdAt)
          : Date.now(),
      }));
    }
    return Object.freeze(rows);
  }

  async #pullPendingSystemMessages(signal: AbortSignal): Promise<void> {
    try {
      const messages = await raceAbort(Promise.resolve(this.getSystemMsg()), signal);
      for (const raw of messages) {
        signal.throwIfAborted();
        const msg = raw as unknown as IcqqSystemMessage & { request_type?: string };
        const kind = msg.request_type === 'friend' ? 'friend' : 'group';
        const flag = msg.flag != null ? String(msg.flag) : (msg.seq != null ? String(msg.seq) : '');
        if (!flag || !this.#sideEventDeduper.shouldProcess(`request:${flag}`)) continue;
        this.#dispatchIcqqSideEvent({
          post_type: 'request',
          request_type: kind,
          flag: msg.flag,
          user_id: msg.user_id,
          group_id: msg.group_id,
          comment: msg.comment,
          time: msg.time,
          sub_type: msg.type,
        });
      }
    } catch (error) {
      if (signal.aborted) throw signal.reason ?? error;
      this.#logger.debug(formatCompact({
        op: 'side_event_pull_system_msg',
        endpoint: this.endpointName,
        error: error instanceof Error ? error.message : String(error),
      }));
    }
  }

  async #approveRequest({ requestId: id, remark, signal }: EndpointApproveRequest): Promise<void> {
    const operation = createEndpointOperation({ signal });
    const messages = await operation.run(() => this.getSystemMsg());
    const target = messages.find((m) => {
      const msg = m as unknown as IcqqSystemMessage;
      return msg.flag === id || (msg.seq != null && String(msg.seq) === id);
    }) as unknown as IcqqSystemMessage | undefined;
    if (!target?.flag) {
      throw new Error(`icqq 未找到待处理请求: ${id}`);
    }
    const flag = target.flag;
    if ((target as { request_type?: string }).request_type === 'friend') {
      await operation.run(() => this.setFriendAddRequest(flag, true, remark));
    } else {
      await operation.run(() => this.setGroupAddRequest(flag, true));
    }
  }

  async #rejectRequest({ requestId: id, reason, signal }: EndpointRejectRequest): Promise<void> {
    const operation = createEndpointOperation({ signal });
    const messages = await operation.run(() => this.getSystemMsg());
    const target = messages.find((m) => {
      const msg = m as unknown as IcqqSystemMessage;
      return msg.flag === id || (msg.seq != null && String(msg.seq) === id);
    }) as unknown as IcqqSystemMessage | undefined;
    if (!target?.flag) {
      throw new Error(`icqq 未找到待处理请求: ${id}`);
    }
    const flag = target.flag;
    if ((target as { request_type?: string }).request_type === 'friend') {
      await operation.run(() => this.setFriendAddRequest(flag, false));
    } else {
      await operation.run(() => this.setGroupAddRequest(flag, false, reason));
    }
  }
}

function isIcqqShareElement(message: Sendable): message is ShareElem {
  return !Array.isArray(message)
    && typeof message === 'object'
    && message !== null
    && message.type === 'share';
}

function formatIcqqSendablePreview(message: Sendable): string {
  if (typeof message === 'string') return message;
  try {
    return JSON.stringify(message, (_key, value) => Buffer.isBuffer(value) ? '<buffer>' : value);
  } catch {
    return '[ICQQ Sendable]';
  }
}

function isIcqqSegmentPayload(payload: unknown): payload is import('zhin.js').SendContent {
  if (Array.isArray(payload)) return true;
  return typeof payload === 'object'
    && payload !== null
    && typeof (payload as { type?: unknown }).type === 'string';
}

function isIcqqFileElement(message: Sendable): message is FileElem {
  return !Array.isArray(message)
    && typeof message !== 'string'
    && message.type === 'file';
}

async function raceAbort<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  let rejectAbort!: (reason: unknown) => void;
  const aborted = new Promise<never>((_resolve, reject) => { rejectAbort = reject; });
  const onAbort = () => rejectAbort(signal.reason ?? new Error('ICQQ operation aborted'));
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    return await Promise.race([operation, aborted]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

function describeUnknownError(error: unknown): string {
  if (error instanceof Error) return error.stack ?? error.message;
  if (error && typeof error === 'object') {
    try {
      return JSON.stringify(error);
    } catch {
      return inspect(error, { depth: 4, breakLength: 120 });
    }
  }
  return String(error);
}

const GROUP_MESSAGE_ID_CACHE_LIMIT = 2000;
const REACTION_MESSAGE_LOOKUP_TIMEOUT_MS = 5000;

/** icqq `notice.group.reaction`: names the message by `seq` only. */
export function isIcqqGroupReactionWithoutMessageId(payload: Record<string, unknown>): boolean {
  return payload.sub_type === 'reaction'
    && payload.message_id == null
    && Number(payload.group_id) > 0
    && Number(payload.seq) > 0;
}

function resolveIcqqGroupReactionTarget(
  message: MessageRef,
): { groupId: number; seq: number } | null {
  if (message.conversation.kind !== 'group') return null;
  const groupId = Number(message.conversation.id);
  if (!Number.isFinite(groupId) || groupId <= 0) return null;
  const raw = message.id?.trim();
  if (!raw || raw.startsWith('outbound:')) return null;
  if (/^[1-9]\d*$/.test(raw)) return { groupId, seq: Number(raw) };
  try {
    const parsed = parseGroupMessageId(raw);
    if (parsed.seq > 0) return { groupId: parsed.group_id || groupId, seq: parsed.seq };
  } catch {
    // not a cqhttp group message id
  }
  return null;
}

function resolveNativeClientConfig(config: ResolvedIcqqConfig): NativeIcqqClientConfig {
  return {
    log_level: config.logLevel,
    platform: config.platform,
    ...(config.ver ? { ver: config.ver } : {}),
    ...(config.dataDir ? { data_dir: config.dataDir } : {}),
    ...(config.signApiAddr ? { sign_api_addr: config.signApiAddr } : {}),
    ...(config.ignoreSelf != null ? { ignore_self: config.ignoreSelf } : {}),
    ...(config.resend != null ? { resend: config.resend } : {}),
    ...(config.cacheGroupMember != null ? { cache_group_member: config.cacheGroupMember } : {}),
    ...(config.autoServer != null ? { auto_server: config.autoServer } : {}),
    ...(config.qqnt != null ? { QQNT: config.qqnt } : {}),
    ...(config.ntLogin != null ? { NTLogin: config.ntLogin } : {}),
    reconn_interval: config.autoReconnect ? 5 : 0,
  };
}

/** Log line of a login challenge: its kind and the link's host, never the link, image or device. */
export function loginChallengeLogLine(kind: string, payload: Record<string, unknown> | null): Record<string, unknown> {
  const host = icqqLinkHost(payload?.url);
  return { kind, ...(host ? { host } : {}) };
}

function serializeIcqqEvent(event: unknown): Record<string, unknown> | null {
  if (!event || typeof event !== 'object') return null;
  const nativeToJSON = (event as { toJSON?: (keys: string[]) => unknown }).toJSON;
  if (typeof nativeToJSON === 'function') {
    try {
      const json = nativeToJSON.call(event, [...ICQQ_SERIALIZE_SKIP]);
      if (json && typeof json === 'object' && !Array.isArray(json)) {
        return json as Record<string, unknown>;
      }
    } catch {
      /* JSON.stringify 也会无参调 toJSON，不能当回退 */
    }
  }
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(event as Record<string, unknown>)) {
    if (typeof value === 'function' || (ICQQ_SERIALIZE_SKIP as readonly string[]).includes(key)) continue;
    out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : null;
}

const INBOUND_HOLD_LIMIT = 32;
/** Automatic backoff relogins before the attempt fails and waits for the person. */
const ICQQ_RELOGIN_ATTEMPTS = 8;
/** Max times to preserve a saved disk token when register timeouts trigger false token.expire during a network outage. */
const ICQQ_NETWORK_TOKEN_RECOVERY_LIMIT = 5;

const ICQQ_MAX_OPS_EVENTS = 20;

function safeDataDirDisplay(dataDir: string): string {
  const cwd = process.cwd();
  const rel = path.relative(cwd, path.resolve(dataDir));
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return rel.split(path.sep).join('/');
  return path.basename(dataDir) || 'data/icqq';
}

function summarizeOpsEvent(type: string, payload: Record<string, unknown> | null): string {
  const rawMsg = typeof payload?.message === 'string' ? sanitizeIcqqLoginMessage(payload.message) : '';
  if (type === 'online') return rawMsg || '账号已上线并建立会话连接';
  if (type === 'offline.kickoff') return rawMsg || '账号被踢下线（可能触发风控或在别处登录）';
  if (type === 'offline.network') return rawMsg || '网络连接断开，等待恢复或重连';
  if (type === 'offline') return rawMsg || '账号已离线';
  if (type === 'login.error') return rawMsg || '登录流程发生错误';
  if (type.startsWith('login.')) {
    const kind = typeof payload?.kind === 'string' ? payload.kind : type.slice('login.'.length);
    const host = typeof payload?.host === 'string' && payload.host ? ` (${payload.host})` : '';
    return `触发登录验证: ${kind}${host}`;
  }
  return rawMsg || type;
}

const ICQQ_SERIALIZE_SKIP = ['group', 'member', 'friend', 'discuss', 'client'] as const;
