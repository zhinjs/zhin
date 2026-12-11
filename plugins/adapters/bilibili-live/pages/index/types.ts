export type WorkbenchLocale = 'zh-CN' | 'en';
export type BilibiliLiveSendMode = 'direct' | 'off';

export interface AdapterConsoleStartFailure {
  readonly code: string;
  readonly at: number;
  readonly category?: string;
  readonly message?: string;
}

export interface AdapterRuntimeEndpointView {
  readonly id: string;
  readonly instanceId: string;
  readonly desiredEnabled: boolean;
  readonly started: boolean;
  readonly open: boolean;
  readonly stopped: boolean;
  readonly startPhase?: string;
  readonly startAttempt: number;
  readonly startFailure?: AdapterConsoleStartFailure;
  readonly values?: Readonly<Record<string, string>>;
}

export interface AdapterConsoleRuntimeView {
  readonly generation: number;
  readonly revision: number;
  readonly activeEndpoints: number;
  readonly startedEndpoints: number;
  readonly needsMigration?: boolean;
  readonly canMigrate?: boolean;
  readonly endpoints: readonly AdapterRuntimeEndpointView[];
}

export interface AdapterConsoleStatusResponse {
  readonly adapterKey?: string;
  readonly adapterDisplayName?: string;
  readonly docsUrl?: string;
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
  readonly mode: 'add' | 'edit';
  readonly instanceId?: string;
  readonly originalId?: string;
  readonly values: Readonly<Record<string, string>>;
  readonly id: string;
}
