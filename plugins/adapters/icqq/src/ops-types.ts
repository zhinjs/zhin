import type { EndpointTransportState } from 'zhin.js/adapter';

export const ICQQ_PLATFORM_LABELS: Readonly<Record<number, string>> = Object.freeze({
  1: 'Android 手机',
  2: 'aPad 平板',
  3: 'Android 手表',
  4: 'macOS 桌面',
  5: 'iPad 平板',
  6: 'Android Pad',
});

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

export interface IcqqRuntimeStatSummary {
  readonly startTime: number;
  readonly uptimeMs: number;
  readonly lostTimes: number;
  readonly recvMsgCnt: number;
  readonly sentMsgCnt: number;
  readonly recvPktCnt: number;
  readonly sentPktCnt: number;
  readonly msgCntPerMin: number;
  readonly sdkVersion?: string;
}

export interface IcqqEndpointOpsSnapshot {
  readonly endpointId: string;
  readonly online: boolean;
  readonly transportState: EndpointTransportState;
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
  readonly stat: IcqqRuntimeStatSummary;
  readonly protocol: IcqqProtocolSummary;
  readonly recentEvents: readonly IcqqOpsEvent[];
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
  readonly ok: boolean;
  readonly checkedAt: number;
  readonly targetCount: number;
  readonly reachableCount: number;
  readonly results: readonly QsignProbeItem[];
  readonly reachable?: boolean;
  readonly statusCode?: number;
  readonly latencyMs?: number;
  readonly blocked?: boolean;
  readonly urlDisplay?: string;
  readonly message: string;
}

export type IcqqGroupRole = 'owner' | 'admin' | 'member';

export interface IcqqAssetGroup {
  readonly groupId: string;
  readonly groupName: string;
  readonly memberCount: number;
  readonly maxMemberCount: number;
  readonly role: IcqqGroupRole;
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
  readonly generatedAt: number;
  readonly totalAccounts: number;
  readonly onlineAccounts: number;
  readonly totalFriends: number;
  readonly totalGroups: number;
  readonly accounts: readonly IcqqAssetAccount[];
}

export interface IcqqSessionCacheClearResult {
  readonly ok: boolean;
  readonly endpointId: string;
  readonly removedFiles: readonly string[];
  readonly restarted: boolean;
  readonly message: string;
}

export function icqqPlatformLabel(platform: number): string {
  return ICQQ_PLATFORM_LABELS[platform] ?? `协议 ${platform}`;
}
