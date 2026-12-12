import type {
  AdapterConsoleActionView,
  AdapterConsoleConfiguredEndpoint,
  AdapterConsoleConnectionTest,
  AdapterConsoleFieldView,
  AdapterConsoleStatus,
  ConsoleEndpointSummary,
} from '@zhin.js/client';

export type WorkbenchLocale = 'zh-CN' | 'en';

export type WechatMpEncryptMode = 'plain' | 'compatible' | 'secure';
export type WechatMpReplyMode = 'passive' | 'customer_service';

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

export interface WechatMpWorkbenchDefaults {
  readonly path: string;
  readonly encrypt: boolean;
  readonly encryptMode: WechatMpEncryptMode;
  readonly replyMode: WechatMpReplyMode;
  readonly passiveReplyTimeoutMs: number;
}

export interface WechatMpEndpointWorkbenchView {
  readonly id: string;
  readonly instanceId: string;
  readonly desiredEnabled: boolean;
  readonly started: boolean;
  readonly open: boolean;
  readonly stopped: boolean;
  readonly startPhase: string | null;
  readonly startAttempt: number;
  readonly startFailure: AdapterConsoleStartFailure | null;
  readonly appId: string | null;
  readonly path: string;
  readonly encrypt: boolean;
  readonly encryptMode: WechatMpEncryptMode;
  readonly replyMode: WechatMpReplyMode;
  readonly passiveReplyTimeoutMs: number;
  readonly commandPrefix: string;
  readonly encodingAESKeyConfigured: boolean;
  readonly tokenActive: boolean;
  readonly tokenExpired: boolean;
}

export interface WechatMpWorkbenchResponse {
  readonly defaults?: Partial<WechatMpWorkbenchDefaults>;
  readonly endpoints?: readonly WechatMpEndpointWorkbenchView[];
  readonly generatedAt?: number;
}

export interface AccountEditorState {
  readonly mode: 'add' | 'edit' | 'replace';
  readonly instanceId?: string;
  readonly originalId?: string;
  readonly originalAppId?: string;
  readonly values: Readonly<Record<string, string>>;
  readonly id: string;
}

export interface WechatMpAccountFormValues {
  readonly id: string;
  readonly appId: string;
  readonly appSecret: string;
  readonly path: string;
  readonly token: string;
  readonly encryptMode: WechatMpEncryptMode;
  readonly encodingAESKey: string;
  readonly replyMode: WechatMpReplyMode;
  readonly passiveReplyTimeoutMs: string;
  readonly commandPrefix: string;
  readonly startAfterAdd: boolean;
}

export interface WechatMpNormalizedStatus {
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

export interface WechatMpNormalizedWorkbench {
  readonly defaults: WechatMpWorkbenchDefaults;
  readonly endpoints: readonly WechatMpEndpointWorkbenchView[];
  readonly generatedAt?: number;
}

export interface WechatMpMergedAccount {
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
  readonly appId: string | null;
  readonly path: string;
  readonly encrypt: boolean;
  readonly encryptMode: WechatMpEncryptMode;
  readonly replyMode: WechatMpReplyMode;
  readonly passiveReplyTimeoutMs: number;
  readonly commandPrefix: string;
  readonly encodingAESKeyConfigured: boolean;
  readonly tokenActive: boolean;
  readonly tokenExpired: boolean;
  readonly rawValues: Readonly<Record<string, string>>;
  readonly summary?: ConsoleEndpointSummary;
}

export interface WechatMpTestFeedback {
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

export type WechatMpDriftKind = 'config_only' | 'snapshot_only' | 'changed';

export interface WechatMpDriftEntry {
  readonly id: string;
  readonly kind: WechatMpDriftKind;
  readonly instanceId?: string;
  readonly desiredEnabled?: boolean;
  readonly origin?: string;
  readonly fields: readonly string[];
}

export interface WechatMpDriftStatus {
  readonly authority: 'snapshot' | 'config';
  readonly entries: readonly WechatMpDriftEntry[];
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
