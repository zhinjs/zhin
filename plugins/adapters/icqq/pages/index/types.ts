export type TransportState = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed' | 'stopped';

export interface IcqqConfiguredEndpoint {
  readonly id: string;
  readonly instanceId?: string;
  readonly values: Readonly<Record<string, string>>;
}

export interface IcqqRuntimeEndpoint {
  readonly instanceId: string;
  readonly canonicalId: string;
  readonly endpointId: string;
  readonly revision: number;
  readonly desiredEnabled: boolean;
  readonly epoch: number;
  readonly incarnationId?: string;
  readonly started: boolean;
  readonly admitted: boolean;
  readonly startAttempt?: number;
  readonly startFailure?: Readonly<{ readonly message?: string; readonly code?: string }>;
  readonly nextRetryAt?: number;
}

export interface IcqqRuntimeView {
  readonly adapterId: string;
  readonly generation: number;
  readonly revision: number | null;
  readonly needsMigration: boolean;
  readonly canManage: boolean;
  readonly canMigrate: boolean;
  readonly canUpdate: boolean;
  readonly canReplace: boolean;
  readonly mutableFields: readonly string[];
  readonly identityFields: readonly string[];
  readonly endpoints: readonly IcqqRuntimeEndpoint[];
}

export interface IcqqStatusView {
  readonly adapterKey?: string;
  readonly displayName?: string;
  readonly canAdd?: boolean;
  readonly canRemove?: boolean;
  readonly configStore?: boolean;
  readonly running?: readonly { readonly id: string; readonly mode?: string }[];
  readonly configured?: readonly IcqqConfiguredEndpoint[];
  readonly runtime?: IcqqRuntimeView;
  readonly extra?: Readonly<Record<string, string | number | boolean>>;
  readonly idHint?: string;
}

export interface IcqqConfigDriftEntry {
  readonly id: string;
  readonly kind: 'missing_in_directory' | 'missing_in_config' | 'changed';
  readonly fields?: readonly string[];
}

export interface IcqqConfigDriftView {
  readonly inSync?: boolean;
  readonly configPath?: string;
  readonly entries?: readonly IcqqConfigDriftEntry[];
}

export interface ConsoleEndpointSummary {
  readonly id: string;
  readonly name?: string;
  readonly adapter?: string;
  readonly connected?: boolean;
  readonly status?: string;
  readonly transportState?: string;
  readonly selfId?: string;
  readonly connectedAt?: number;
  readonly lastMessageAt?: number;
}

export interface IcqqOpsEvent {
  readonly id: string;
  readonly kind: string;
  readonly level: 'info' | 'warn';
  readonly timestamp: number;
  readonly message: string;
  readonly code?: number | string;
  readonly attempt?: number;
  readonly delayMs?: number;
}

export interface IcqqProtocolSummary {
  readonly platform: number;
  readonly platformLabel: string;
  readonly ver: string;
  readonly qqnt: boolean;
  readonly ntLogin: boolean;
  readonly autoReconnect: boolean;
  readonly autoServer: boolean;
  readonly logLevel: string;
  readonly signConfigured: boolean;
  readonly signHost?: string;
}

export interface IcqqOpsAccount {
  readonly endpointId: string;
  readonly instanceId?: string;
  readonly desiredEnabled: boolean;
  readonly started: boolean;
  readonly admitted: boolean;
  readonly online: boolean;
  readonly transportState: TransportState;
  readonly everOnline: boolean;
  readonly nickname?: string;
  readonly uin?: string;
  readonly reloginAttempts: number;
  readonly reloginMaxAttempts: number;
  readonly reloginPending: boolean;
  readonly reloginInFlight: boolean;
  readonly lastAutoFailure: 'network' | 'unknown';
  readonly dataDirDisplay: string;
  readonly friendCount: number;
  readonly groupCount: number;
  readonly startFailureMessage?: string;
  readonly nextRetryAt?: number;
  readonly pendingChallenge?: {
    readonly kind: string;
    readonly title: string;
    readonly taskId?: string;
    readonly expiresAt?: number;
  };
  readonly stat: {
    readonly startTime: number;
    readonly uptimeMs: number;
    readonly lostTimes: number;
    readonly recvMsgCnt: number;
    readonly sentMsgCnt: number;
    readonly recvPktCnt: number;
    readonly sentPktCnt: number;
    readonly msgCntPerMin: number;
    readonly sdkVersion?: string;
  };
  readonly protocol: IcqqProtocolSummary;
  readonly recentEvents: readonly IcqqOpsEvent[];
  readonly scopeUrl: string;
  readonly chatUrl: string;
  readonly approvalUrl: string;
}

export interface IcqqOpsOverview {
  readonly generatedAt?: number;
  readonly summary?: {
    readonly totalAccounts: number;
    readonly onlineCount: number;
    readonly offlineCount: number;
    readonly connectingCount: number;
    readonly challengeCount: number;
    readonly totalReloginAttempts: number;
    readonly offlineOrRiskCount: number;
    readonly qsignConfiguredCount: number;
    readonly totalFriends: number;
    readonly totalGroups: number;
  };
  readonly accounts?: readonly IcqqOpsAccount[];
}

export interface QsignProbeItem {
  readonly endpointId?: string;
  readonly configured: boolean;
  readonly ok: boolean;
  readonly reachable: boolean;
  readonly blocked?: boolean;
  readonly timedOut?: boolean;
  readonly statusCode?: number;
  readonly latencyMs?: number;
  readonly urlDisplay?: string;
  readonly host?: string;
  readonly checkedAt: number;
  readonly message: string;
  readonly protocol?: {
    readonly platform: number;
    readonly platformLabel: string;
    readonly ver: string;
    readonly qqnt: boolean;
    readonly ntLogin: boolean;
  };
}

export interface QsignCheckResponse {
  readonly ok?: boolean;
  readonly checkedAt?: number;
  readonly targetCount?: number;
  readonly reachableCount?: number;
  readonly results?: readonly QsignProbeItem[];
  readonly reachable?: boolean;
  readonly statusCode?: number;
  readonly latencyMs?: number;
  readonly blocked?: boolean;
  readonly urlDisplay?: string;
  readonly message?: string;
}

export interface IcqqAssetGroup {
  readonly groupId: string;
  readonly groupName: string;
  readonly memberCount: number;
  readonly maxMemberCount: number;
  readonly role: 'owner' | 'admin' | 'member';
  readonly wholeMute: boolean;
  readonly meMuted: boolean;
  readonly chatUrl: string;
  readonly manageUrl: string;
}

export interface IcqqAssetAccount {
  readonly endpointId: string;
  readonly instanceId?: string;
  readonly online: boolean;
  readonly nickname?: string;
  readonly uin?: string;
  readonly friendCount: number;
  readonly groupCount: number;
  readonly scopeUrl: string;
  readonly chatUrl: string;
  readonly approvalUrl: string;
  readonly groups: readonly IcqqAssetGroup[];
}

export interface IcqqAssetsOverview {
  readonly generatedAt?: number;
  readonly totalAccounts?: number;
  readonly onlineAccounts?: number;
  readonly totalFriends?: number;
  readonly totalGroups?: number;
  readonly accounts?: readonly IcqqAssetAccount[];
}

export interface LoginChallengeAction {
  readonly id: string;
  readonly label: string;
  readonly variant: 'primary' | 'secondary' | 'danger';
  readonly requiresInput?: boolean;
  readonly cooldownMs?: number;
}

export type LoginChallengeBlock =
  | {
      readonly kind: 'copy';
      readonly id: string;
      readonly label: string;
      readonly content: string;
      readonly format: 'json' | 'script' | 'text';
      readonly sensitive?: boolean;
      readonly collapsed?: boolean;
      readonly collapsedLabel?: string;
      readonly bookmarklet?: boolean;
      readonly thenOpen?: string;
      readonly redacted?: boolean;
    }
  | {
      readonly kind: 'link';
      readonly id?: string;
      readonly label: string;
      readonly url: string;
      readonly showQr?: boolean;
    }
  | {
      readonly kind: 'note';
      readonly id?: string;
      readonly text: string;
      readonly tone?: 'info' | 'warning';
    };

export interface LoginChallenge {
  readonly id: string;
  readonly kind: 'qrcode' | 'link_verify' | 'slider' | 'sms' | 'device' | 'auth' | 'confirm' | 'other';
  readonly title: string;
  readonly help?: {
    readonly short: string;
    readonly steps?: readonly (string | { readonly text: string; readonly blockId?: string; readonly doneWhen?: string })[];
    readonly warning?: string;
  };
  readonly blocks?: readonly LoginChallengeBlock[];
  readonly media?: {
    readonly qrImage?: string;
    readonly qrImageOmitted?: boolean;
    readonly linkOmitted?: boolean;
    readonly link?: { readonly url: string; readonly label: string };
    readonly expiresAt?: number;
    readonly refreshable?: boolean;
    readonly captcha?: { readonly provider: 'tencent'; readonly query: string; readonly helperUrl?: string };
  };
  readonly input?: {
    readonly kind: 'none' | 'code' | 'ticket' | 'text';
    readonly label: string;
    readonly pattern?: string;
    readonly patternHint?: string;
    readonly length?: number;
    readonly secret?: boolean;
    readonly extract?: 'ticket-json-or-url';
  };
  readonly actions: readonly LoginChallengeAction[];
  readonly expiresAt?: number;
}

export interface LoginFlowStep {
  readonly id: string;
  readonly kind: 'connect' | 'challenge' | 'verifying' | 'info';
  readonly status: 'active' | 'done' | 'failed' | 'skipped';
  readonly title: string;
  readonly detail?: string;
  readonly at: number;
  readonly endedAt?: number;
  readonly challenge?: LoginChallenge;
  readonly taskId?: string;
  readonly outcome?: {
    readonly result: string;
    readonly code?: string;
    readonly message?: string;
    readonly next?: string;
    readonly retryAfterMs?: number;
  };
}

export interface LoginFlow {
  readonly id: string;
  readonly adapter: string;
  readonly endpointKey: string;
  readonly endpointIdentity?: {
    readonly canonicalId: string;
    readonly instanceId: string;
    readonly epoch: number;
    readonly incarnationId: string;
  };
  readonly startedAt: number;
  readonly updatedAt: number;
  readonly revision: number;
  readonly attempt: number;
  readonly state: 'active' | 'online' | 'failed' | 'cancelled' | 'expired';
  readonly currentStep?: string;
  readonly steps: readonly LoginFlowStep[];
  readonly lastOutcome?: {
    readonly result: string;
    readonly code?: string;
    readonly message?: string;
    readonly next?: string;
    readonly retryAfterMs?: number;
  };
  readonly pendingConfirmation?: boolean;
  readonly activeTaskId?: string;
}

export interface LegacyLoginTask {
  readonly id: string;
  readonly adapter: string;
  readonly endpointKey: string;
  readonly endpointIdentity?: LoginFlow['endpointIdentity'];
  readonly type: 'qrcode' | 'sms' | 'slider' | 'device' | 'auth' | 'other';
  readonly payload: Readonly<Record<string, unknown>>;
  readonly createdAt: number;
  readonly expiresAt?: number;
  readonly flowId?: string;
  readonly challengeId?: string;
}

export interface PageNotice {
  readonly id: number;
  readonly kind: 'ok' | 'error' | 'warn';
  readonly text: string;
}

export interface IcqqAccountFormValues {
  id: string;
  password: string;
  platform: string;
  ver: string;
  signApiAddr: string;
  qqnt: boolean;
  ntLogin: boolean;
  dataDir: string;
  autoReconnect: boolean;
  autoServer: boolean;
  logLevel: string;
  commandPrefix: string;
}
