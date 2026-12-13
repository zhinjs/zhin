import type {
  AdapterConsoleActionView,
  AdapterConsoleConfiguredEndpoint,
  AdapterConsoleConnectionTest,
  AdapterConsoleFieldView,
  AdapterConsoleStatus,
  ConsoleEndpointSummary,
} from '@zhin.js/client';

export type WorkbenchLocale = 'zh-CN' | 'en';
export type BilibiliLiveSendMode = 'direct' | 'off';

export interface AdapterConsoleStartFailure {
  readonly code: string;
  readonly at: number;
  readonly category?: string;
  readonly message?: string;
}

export interface AdapterRuntimeEndpointView {
  readonly id?: string;
  readonly endpointId?: string;
  readonly canonicalId?: string;
  readonly instanceId: string;
  readonly desiredEnabled: boolean;
  readonly started: boolean;
  readonly open?: boolean;
  readonly stopped?: boolean;
  readonly admitted?: boolean;
  readonly retiring?: boolean;
  readonly removed?: boolean;
  readonly startPhase?: string;
  readonly startAttempt?: number;
  readonly nextRetryAt?: number;
  readonly startFailure?: AdapterConsoleStartFailure;
  readonly values?: Readonly<Record<string, string>>;
}

export interface AdapterConsoleRuntimeView {
  readonly adapterId?: string;
  readonly generation: number;
  readonly revision: number | null;
  readonly activeEndpoints?: number;
  readonly startedEndpoints?: number;
  readonly needsMigration?: boolean;
  readonly canManage?: boolean;
  readonly canMigrate?: boolean;
  readonly canUpdate?: boolean;
  readonly canReplace?: boolean;
  readonly endpoints: readonly AdapterRuntimeEndpointView[];
}

export interface AdapterConsoleStatusResponse {
  readonly adapterKey?: string;
  readonly adapterDisplayName?: string;
  readonly displayName?: string;
  readonly docsUrl?: string;
  readonly canAdd?: boolean;
  readonly canRemove?: boolean;
  readonly fields?: readonly AdapterConsoleFieldView[];
  readonly actions?: readonly AdapterConsoleActionView[];
  readonly configured?: readonly AdapterConsoleConfiguredEndpoint[];
  readonly runtime?: AdapterConsoleRuntimeView;
}

export interface AdapterMutationResult {
  readonly endpointId?: string;
  readonly instanceId?: string;
  readonly runtime: AdapterConsoleRuntimeView;
}

export interface AdapterTestResult {
  readonly ok: boolean;
  readonly endpointId?: string;
  readonly message?: string;
  readonly latencyMs?: number;
}

export interface AdapterDriftReport {
  readonly authority?: 'snapshot' | 'config';
  readonly entries?: readonly {
    readonly id?: string;
    readonly kind?: string;
    readonly instanceId?: string;
    readonly desiredEnabled?: boolean;
    readonly origin?: string;
    readonly fields?: readonly { readonly path?: string }[];
  }[];
  readonly unverified?: readonly { readonly id?: string }[];
  readonly canImport?: boolean;
  readonly canWriteback?: boolean;
  readonly missingFromStore?: readonly string[];
  readonly missingFromConfig?: readonly string[];
  readonly modified?: readonly string[];
  readonly hasDrift?: boolean;
}

export interface BilibiliLiveWorkbenchDefaults {
  readonly sendMode: BilibiliLiveSendMode;
  readonly maxLength: number;
  readonly maxChunks: number;
  readonly minSendIntervalSec: number;
  readonly apiBaseUrl: string;
  readonly liveApiBaseUrl: string;
}

export interface BilibiliLiveEndpointWorkbenchView {
  readonly id: string;
  readonly instanceId: string;
  readonly desiredEnabled: boolean;
  readonly started: boolean;
  readonly open: boolean;
  readonly stopped: boolean;
  readonly startPhase: string | null;
  readonly startAttempt: number;
  readonly startFailure: AdapterConsoleStartFailure | null;
  readonly roomId: string | null;
  readonly resolvedRoomId: string | null;
  readonly selfUid: string | null;
  readonly selfNickname: string | null;
  readonly selfAvatar: string | null;
  readonly canWrite: boolean;
  readonly hasSessdata: boolean;
  readonly hasBiliJct: boolean;
  readonly hasBuvid3: boolean;
  readonly sendMode: BilibiliLiveSendMode;
  readonly maxLength: number;
  readonly maxChunks: number;
  readonly minSendIntervalSec: number;
  readonly commandPrefix: string;
  readonly apiBaseUrl: string;
  readonly liveApiBaseUrl: string;
  readonly circuitBreaker: {
    readonly code: number;
    readonly message: string;
  } | null;
}

export interface BilibiliLiveWorkbenchResponse {
  readonly defaults?: Partial<BilibiliLiveWorkbenchDefaults>;
  readonly endpoints?: readonly BilibiliLiveEndpointWorkbenchView[];
  readonly generatedAt?: number;
}

export interface AccountEditorState {
  readonly mode: 'add' | 'edit' | 'replace';
  readonly instanceId?: string;
  readonly originalId?: string;
  readonly values: Readonly<Record<string, string>>;
  readonly id: string;
}

export interface BilibiliLiveAccountFormValues {
  readonly id: string;
  readonly roomId: string;
  readonly sessdata: string;
  readonly biliJct: string;
  readonly buvid3: string;
  readonly sendMode: BilibiliLiveSendMode;
  readonly maxLength: string;
  readonly maxChunks: string;
  readonly minSendIntervalSec: string;
  readonly commandPrefix: string;
  readonly apiBaseUrl: string;
  readonly liveApiBaseUrl: string;
  readonly startAfterAdd: boolean;
}

export interface BilibiliLiveNormalizedStatus {
  readonly adapterKey: string;
  readonly displayName: string;
  readonly docsUrl?: string;
  readonly canAdd: boolean;
  readonly canRemove: boolean;
  readonly configured: readonly AdapterConsoleConfiguredEndpoint[];
  readonly needsMigration: boolean;
  readonly canMigrate: boolean;
  readonly canManage: boolean;
  readonly canUpdate: boolean;
  readonly canReplace: boolean;
  readonly generation?: number;
  readonly revision: number | null;
  readonly runtimeEndpoints: readonly AdapterRuntimeEndpointView[];
  readonly raw: AdapterConsoleStatusResponse;
}

export interface BilibiliLiveNormalizedWorkbench {
  readonly defaults: BilibiliLiveWorkbenchDefaults;
  readonly endpoints: readonly BilibiliLiveEndpointWorkbenchView[];
  readonly generatedAt?: number;
}

export interface BilibiliLiveMergedRoom {
  readonly id: string;
  readonly instanceId?: string;
  readonly canonicalId?: string;
  readonly desiredEnabled: boolean;
  readonly started: boolean;
  readonly open: boolean;
  readonly stopped: boolean;
  readonly admitted: boolean;
  readonly retiring: boolean;
  readonly startPhase: string | null;
  readonly startAttempt: number;
  readonly nextRetryAt?: number;
  readonly startFailure: AdapterConsoleStartFailure | null;
  readonly roomId: string | null;
  readonly resolvedRoomId: string | null;
  readonly selfUid: string | null;
  readonly selfNickname: string | null;
  readonly selfAvatar: string | null;
  readonly canWrite: boolean;
  readonly hasSessdata: boolean;
  readonly hasBiliJct: boolean;
  readonly hasBuvid3: boolean;
  readonly sendMode: BilibiliLiveSendMode;
  readonly maxLength: number;
  readonly maxChunks: number;
  readonly minSendIntervalSec: number;
  readonly commandPrefix: string;
  readonly apiBaseUrl: string;
  readonly liveApiBaseUrl: string;
  readonly circuitBreaker: {
    readonly code: number;
    readonly message: string;
  } | null;
  readonly rawValues: Readonly<Record<string, string>>;
  readonly summary?: ConsoleEndpointSummary;
}

export interface BilibiliLiveTestFeedback {
  readonly accountKey: string;
  readonly instanceId?: string;
  readonly endpointKey: string;
  readonly ok: boolean;
  readonly reachable: boolean;
  readonly connected: boolean;
  readonly latencyMs?: number;
  readonly phase?: string;
  readonly transportState?: string;
  readonly message: string;
  readonly testedAt: number;
}

export type BilibiliLiveDriftKind = 'config_only' | 'snapshot_only' | 'changed';

export interface BilibiliLiveDriftEntry {
  readonly id: string;
  readonly kind: BilibiliLiveDriftKind;
  readonly instanceId?: string;
  readonly desiredEnabled?: boolean;
  readonly origin?: string;
  readonly fields: readonly string[];
}

export interface BilibiliLiveDriftStatus {
  readonly authority: 'snapshot' | 'config';
  readonly entries: readonly BilibiliLiveDriftEntry[];
  readonly unverifiedIds: readonly string[];
  readonly canImport: boolean;
  readonly canWriteback: boolean;
  readonly hasDivergence: boolean;
}

export type {
  AdapterConsoleActionView,
  AdapterConsoleConfiguredEndpoint,
  AdapterConsoleConnectionTest,
  AdapterConsoleFieldView,
  AdapterConsoleStatus,
  ConsoleEndpointSummary,
};
