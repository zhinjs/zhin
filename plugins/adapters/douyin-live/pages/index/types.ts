import type {
  AdapterConsoleActionView,
  AdapterConsoleConfiguredEndpoint,
  AdapterConsoleConnectionTest,
  AdapterConsoleFieldView,
  AdapterConsoleStatus,
  ConsoleEndpointSummary,
} from '@zhin.js/client';

export type WorkbenchLocale = 'zh-CN' | 'en';
export type DouyinLiveSendMode = 'off' | 'direct';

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

export interface DouyinLiveWorkbenchDefaults {
  readonly sendMode: DouyinLiveSendMode;
  readonly maxLength: number;
  readonly maxChunks: number;
  readonly minSendIntervalSec: number;
  readonly signerUrl: string | null;
}

export interface DouyinLiveEndpointWorkbenchView {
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
  readonly internalRoomId: string | null;
  readonly hasCookie: boolean;
  readonly hasTtwid: boolean;
  readonly canSign: boolean;
  readonly signerUrl: string | null;
  readonly signerHost: string | null;
  readonly sendMode: DouyinLiveSendMode;
  readonly maxLength: number;
  readonly maxChunks: number;
  readonly minSendIntervalSec: number;
  readonly commandPrefix: string;
}

export interface DouyinLiveWorkbenchResponse {
  readonly defaults?: Partial<DouyinLiveWorkbenchDefaults>;
  readonly endpoints?: readonly DouyinLiveEndpointWorkbenchView[];
  readonly generatedAt?: number;
}

export interface AccountEditorState {
  readonly mode: 'add' | 'edit' | 'replace';
  readonly instanceId?: string;
  readonly originalId?: string;
  readonly values: Readonly<Record<string, string>>;
  readonly id: string;
}

export interface DouyinLiveAccountFormValues {
  readonly id: string;
  readonly roomId: string;
  readonly cookie: string;
  readonly signerUrl: string;
  readonly sendMode: DouyinLiveSendMode;
  readonly maxLength: string;
  readonly maxChunks: string;
  readonly minSendIntervalSec: string;
  readonly commandPrefix: string;
  readonly startAfterAdd: boolean;
}

export interface DouyinLiveNormalizedStatus {
  readonly adapterKey: string;
  readonly displayName: string;
  readonly docsUrl?: string;
  readonly canAdd: boolean;
  readonly canRemove: boolean;
  readonly generation: number | undefined;
  readonly revision: number | null;
  readonly needsMigration: boolean;
  readonly canManage: boolean;
  readonly canMigrate: boolean;
  readonly canUpdate: boolean;
  readonly canReplace: boolean;
  readonly configured: readonly AdapterConsoleConfiguredEndpoint[];
  readonly runtimeEndpoints: readonly AdapterRuntimeEndpointView[];
  readonly rawStatus?: Partial<AdapterConsoleStatus>;
}

export interface DouyinLiveNormalizedWorkbench {
  readonly defaults: DouyinLiveWorkbenchDefaults;
  readonly endpoints: readonly DouyinLiveEndpointWorkbenchView[];
  readonly generatedAt: number | null;
}

export type DouyinLiveDriftKind = 'config_only' | 'snapshot_only' | 'changed';

export interface DouyinLiveDriftEntry {
  readonly id: string;
  readonly kind: DouyinLiveDriftKind;
  readonly instanceId?: string;
  readonly desiredEnabled?: boolean;
  readonly origin?: string;
  readonly fields: readonly string[];
}

export interface DouyinLiveDriftStatus {
  readonly authority: 'snapshot' | 'config';
  readonly entries: readonly DouyinLiveDriftEntry[];
  readonly unverifiedIds: readonly string[];
  readonly canImport: boolean;
  readonly canWriteback: boolean;
  readonly hasDivergence: boolean;
}

export interface DouyinLiveTestFeedback {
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

export interface DouyinLiveMergedRoom {
  readonly id: string;
  readonly instanceId?: string;
  readonly canonicalId?: string;
  readonly desiredEnabled: boolean;
  readonly started: boolean;
  readonly open: boolean;
  readonly stopped: boolean;
  readonly startPhase: string | null;
  readonly startAttempt: number;
  readonly startFailure: AdapterConsoleStartFailure | null;
  readonly roomId: string | null;
  readonly internalRoomId: string | null;
  readonly hasCookie: boolean;
  readonly hasTtwid: boolean;
  readonly canSign: boolean;
  readonly signerUrl: string | null;
  readonly signerHost: string | null;
  readonly sendMode: DouyinLiveSendMode;
  readonly maxLength: number;
  readonly maxChunks: number;
  readonly minSendIntervalSec: number;
  readonly commandPrefix: string;
  readonly summary?: ConsoleEndpointSummary;
  readonly inRuntime: boolean;
  readonly inConfigured: boolean;
  readonly rawValues: Readonly<Record<string, string>>;
}

export type {
  AdapterConsoleConfiguredEndpoint,
  AdapterConsoleConnectionTest,
  ConsoleEndpointSummary,
};
