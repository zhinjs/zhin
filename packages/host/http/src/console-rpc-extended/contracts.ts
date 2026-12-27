import type { ConsoleAdapterLoginDeclaration, ConsoleLoginFlow, ConsoleLoginOutcome } from '@zhin.js/console';
interface LoginEndpointIdentity {
  readonly canonicalId: string;
  readonly instanceId: string;
  readonly epoch: number;
  readonly incarnationId: string;
}

export interface ConsoleRpcExtendedCtx {
  /** full scope 才允许写操作；demo scope 只放行只读 RPC。 */
  fullScope: boolean;
  projectRoot: string;
  /** Plugin Runtime ScheduleHost（basic/cli schedule-host-installer 提供）。 */
  scheduleHost?: unknown;
  /** 在固定 generation lease 内执行一次 Endpoint 管理操作。 */
  withEndpointManagement?: <T>(
    adapter: string,
    endpointKey: string,
    run: (management: EndpointManagementPort) => T | Promise<T>,
  ) => Promise<T | null>;
  /** Plugin Runtime DatabaseHost 的 models 视图。 */
  databaseHost?: { models: { get(name: string): unknown } };
  /** Narrow generation-bound persistent-job port; null when Assistant is disabled. */
  resolveScheduleEngine?: () => ConsoleScheduleEngine | null | undefined;
  /**
   * Resolves a persistent job's delivery target (#1250): `{ resolved, display?, reason? }`, where
   * `resolved: false` means the job's results cannot be delivered (no target / unknown account).
   */
  describeScheduleTarget?: (notify: unknown) => ConsoleScheduleTarget;
  /** LoginAssist list/submit/cancel（刷新后仍可消费扫码/滑块待办）；ADR 0058 flow methods are optional. */
  loginAssist?: ConsoleLoginAssistPort;
  /** ADR 0058: the Endpoint's login declaration and lease-scoped login control (`null` = unknown Endpoint). */
  withEndpointLogin?: <T>(
    adapter: string,
    endpointKey: string,
    run: (login: ConsoleEndpointLoginAccess) => T | Promise<T>,
  ) => Promise<T | null>;
  /** Authenticated Root adapter; mutation DTOs deliberately contain no principal/decision fields. */
  workroomProfileControl?: ConsoleWorkroomProfileControlPort;
  /** Authenticated HTTP principal; never accepted from the RPC body. */
  authenticatedPrincipal?: Readonly<{ principalId: string }>;
  /**
   * The Endpoint the caller was authorized for when its grant covers this call only at an adapter /
   * endpoint scope (never set for global grants, owners or in-process callers). Handlers that act on
   * login tasks or flows restrict themselves to it; set by the dispatcher, never read from the body.
   */
  authorizedEndpoint?: Readonly<{ adapter: string; endpointKey: string }>;
  /**
   * Whether the caller holds `endpoint.operate` on one Endpoint (set by the dispatcher from the
   * authenticated principal, never read from the body). Login read RPCs return live challenge
   * material (QR image, sensitive blocks, verification links, legacy `payload.image` / `url`) only
   * when it says yes; absent (in-process callers without a principal) = trusted.
   */
  canOperateEndpoint?: (adapter: string, endpointKey: string) => boolean;
  workroomKnowledgeControl?: ConsoleWorkroomKnowledgeControlPort;
}

export interface ConsoleWorkroomProfileControlPort {
  getPlanningStatus(projectId: string,
    authenticatedPrincipal?: Readonly<{ principalId: string }>): Promise<unknown>;
  bootstrapPlanning(command: Readonly<{
    operationId: string;
    projectId: string;
    expectedRegistryRevision: number;
    includeTools?: readonly string[];
    includeSkills?: readonly string[];
  }>, authenticatedPrincipal: Readonly<{ principalId: string }>): Promise<unknown>;
  publishPack(command: Readonly<{ operationId: string; pack: unknown }>,
    authenticatedPrincipal: Readonly<{ principalId: string }>): Promise<unknown>;
  publishProfile(command: Readonly<{
    operationId: string;
    projectId: string;
    expectedRegistryRevision: number;
    overlay: unknown;
    activate: boolean;
  }>, authenticatedPrincipal: Readonly<{ principalId: string }>): Promise<unknown>;
  publishRollback(command: Readonly<{
    operationId: string;
    projectId: string;
    expectedRegistryRevision: number;
    restoredFromRevisionId: string;
    overlay: unknown;
    activate: boolean;
  }>, authenticatedPrincipal: Readonly<{ principalId: string }>): Promise<unknown>;
  publishPlanningPolicy(command: Readonly<{
    operationId: string;
    projectId: string;
    profileRevisionId: string;
    revision: number;
    expectedPreviousDigest?: string;
    policy: unknown;
  }>, authenticatedPrincipal: Readonly<{ principalId: string }>): Promise<unknown>;
}

export interface ConsoleWorkroomKnowledgeControlPort {
  read(projectId: string): Promise<unknown>;
  publish(command: Readonly<{
    operationId: string; projectId: string; expectedRevision: number; entries: readonly unknown[];
  }>, authenticatedPrincipal: Readonly<{ principalId: string }>): Promise<unknown>;
  rollback(command: Readonly<{
    operationId: string; projectId: string; expectedRevision: number; restoreRevision: number;
  }>, authenticatedPrincipal: Readonly<{ principalId: string }>): Promise<unknown>;
}

export type ConsoleScheduleKind = 'solar' | 'lunar' | 'workday' | 'freeDay' | 'holiday';

export interface ConsoleScheduleEngine {
  addJob(job: Record<string, unknown>): Promise<Record<string, unknown>>;
  removeJob(id: string): Promise<boolean>;
  pauseJob(id: string): Promise<boolean>;
  resumeJob(id: string): Promise<boolean>;
  listJobs(): Promise<Record<string, unknown>[]>;
  /** Agents a job may run on (`action.agent`, #1250 b52); absent on older Agent packages. */
  listAgents?(): readonly string[];
  /** Sets or clears (`undefined`) a job's Agent (#1250 b52); `null` = no such job. */
  setJobAgent?(id: string, agent: string | undefined): Promise<Record<string, unknown> | null>;
  /** Updates a persistent job's mutable fields in place; `null` = no such job. */
  updateJob?(id: string, patch: {
    scheduleKind?: ConsoleScheduleKind;
    cronExpression?: string;
    actionKind?: 'agent' | 'template' | 'tool' | 'webhook';
    prompt?: string;
    label?: string;
    agent?: string | null;
    tools?: string[];
    template?: string;
    tool?: string;
    toolArgs?: Record<string, unknown>;
    webhook?: {
      url: string;
      method?: 'GET' | 'POST' | 'PUT';
      headers?: Record<string, string>;
      body?: string;
    };
    notify?: unknown;
  }): Promise<Record<string, unknown> | null>;
  /** Triggers an immediate one-off run of a persistent job. */
  runJob?(id: string): Promise<{ ok: boolean; runId?: string; error?: string } | boolean>;
  /** Executes a non-mutating, non-delivering dry-run preview of a persistent job. */
  dryRunJob?(id: string): Promise<{
    ok: boolean;
    dryRun: true;
    text?: string;
    status?: string;
    error?: string;
    toolCalls?: readonly string[];
    unattendedApproval?: unknown;
    previewOnly?: boolean;
    durationMs?: number;
    deliveryPreview?: {
      channel: string;
      target?: string;
      wouldSend: false;
    };
  }>;
}

/** `data` next to `error` carries a machine-readable code (e.g. `{ code: 'unsupported' }`). */
export type ExtendedRpcResult = { data: unknown } | { error: string; code?: string; data?: unknown };

/** Structural LoginAssist port (host/http must not import `@zhin.js/core`). */
export interface ConsoleLoginAssistPort {
  listPending(): readonly {
    id: string;
    adapter: string;
    endpointKey: string;
    endpointIdentity?: LoginEndpointIdentity;
    type: string;
    payload: Record<string, unknown>;
    createdAt: number;
    expiresAt?: number;
    flowId?: string;
    challengeId?: string;
  }[];
  submit(id: string, value: string | Record<string, unknown>, endpointIdentity?: LoginEndpointIdentity): boolean;
  cancel(id: string, reason?: string, endpointIdentity?: LoginEndpointIdentity): boolean;
  /** ADR 0058 */
  listFlows?(): readonly ConsoleLoginFlow[];
  getFlow?(adapter: string, endpointKey: string): ConsoleLoginFlow | undefined;
  getFlowById?(id: string): ConsoleLoginFlow | undefined;
  /**
   * Event-safe copy of a flow (core `withoutLoginMedia`): no QR image, sensitive blocks redacted,
   * verification links dropped. Returned to readers without `endpoint.operate` on the flow's
   * Endpoint; without it the host strips every challenge's media and blocks.
   */
  eventSafeFlow?(flow: ConsoleLoginFlow): ConsoleLoginFlow;
  submitAndWait?(
    id: string,
    value: string | Record<string, unknown>,
    options?: { endpointIdentity?: LoginEndpointIdentity; timeoutMs?: number },
  ): Promise<{ accepted: boolean; outcome?: ConsoleLoginOutcome; pending?: boolean; flow?: ConsoleLoginFlow }>;
}

export interface ConsoleEndpointLoginAccess {
  readonly declaration?: ConsoleAdapterLoginDeclaration;
  readonly control?: {
    relogin?(request: { signal?: AbortSignal }): Promise<void>;
    refreshChallenge?(request: { signal?: AbortSignal }): Promise<void>;
  };
}

const CRON_NOT_WIRED =
  '持久化调度未接线：当前 Plugin Runtime ScheduleHost 仅支持插件注册的内存任务（list），' +
  '不支持 add/remove/pause/resume（需要 @zhin.js/agent 持久化调度引擎）';

const CONSUMED_NOT_WIRED =
  '收件箱已读标记未接线：unified_inbox_request/notice 表未注册或 DatabaseHost 未启动';

export interface ScheduleJobRow {
  id: string;
  cron: string;
  description?: string;
  /** Host display metadata (`ScheduleJobDisplay` in `@zhin.js/kernel`). */
  title?: string;
  titleI18n?: Readonly<Partial<Record<string, string>>>;
  kind?: 'plugin-internal' | 'user-task';
  lastRun?: { startedAt: number; finishedAt: number; status: 'succeeded' | 'failed'; error?: string };
}

export interface InboxSelection {
  where(query: Record<string, unknown>): InboxSelection;
  /** 可选：DB 侧排序下推（wrapModel 链具备该能力，轻量 fake 可缺失）。 */
  orderBy?(field: string, direction?: 'ASC' | 'DESC'): InboxSelection;
  /** 可选：DB 侧 limit 下推。 */
  limit?(count: number): InboxSelection;
  /** 可选：DB 侧 offset 下推。 */
  offset?(count: number): InboxSelection;
  then<TResult1 = Record<string, unknown>[], TResult2 = never>(
    onfulfilled?: ((value: Record<string, unknown>[]) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2>;
}

export interface InboxModel {
  select(): InboxSelection;
  update?(patch: Record<string, unknown>): {
    where(query: Record<string, unknown>): Promise<unknown> | unknown;
  };
}

/** HTTP's narrow structural seam; implementations keep platform objects and credentials private. */
export interface EndpointGroupCommand { readonly groupId: string; readonly signal?: AbortSignal }
export interface EndpointUserCommand { readonly userId: string; readonly signal?: AbortSignal }
export interface EndpointMemberCommand extends EndpointGroupCommand, EndpointUserCommand {}
export interface EndpointMuteCommand extends EndpointMemberCommand { readonly durationSeconds: number }
export interface EndpointAdminCommand extends EndpointMemberCommand { readonly enabled: boolean }
export interface EndpointApproveCommand { readonly requestId: string; readonly remark?: string; readonly signal?: AbortSignal }
export interface EndpointRejectCommand { readonly requestId: string; readonly reason?: string; readonly signal?: AbortSignal }

export interface EndpointManagementPort {
  listFriends?(): Promise<readonly { user_id: number | string; nickname: string; remark: string }[]>;
  listGroups?(): Promise<readonly { group_id: number | string; name: string }[]>;
  listChannels?(): Promise<readonly {
    id: string;
    name?: string;
    parent?: { type: string; id: string; name?: string };
  }[]>;
  listGroupMembers?(request: EndpointGroupCommand): Promise<readonly unknown[]>;
  listRequests?(): Promise<readonly {
    platform_request_id: string;
    type: string;
    scene_type?: string | null;
    scene_id: string;
    sub_type?: string | null;
    actor_id: string;
    actor_name?: string | null;
    comment?: string | null;
    created_at: number;
  }[]>;
  approveRequest?(request: EndpointApproveCommand): Promise<void>;
  rejectRequest?(request: EndpointRejectCommand): Promise<void>;
  kickGroupMember?(request: EndpointMemberCommand): Promise<void>;
  muteGroupMember?(request: EndpointMuteCommand): Promise<void>;
  setGroupAdmin?(request: EndpointAdminCommand): Promise<void>;
  deleteFriend?(request: EndpointUserCommand): Promise<void>;
}

/** `target` of a `schedule:list` persistent row (#1250). */
export interface ConsoleScheduleTarget {
  readonly resolved: boolean;
  readonly display?: string;
  /** `missing_target` | `incomplete_target` | `endpoint_not_found` */
  readonly reason?: string;
}
