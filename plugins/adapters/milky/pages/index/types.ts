import type { ConsoleEndpointSummary, ConsoleLocale } from '@zhin.js/client';

export type MilkyConnectionMode = 'ws' | 'sse' | 'webhook' | 'wss';

export interface MilkyFieldOption {
  readonly value: string;
  readonly label?: string;
  readonly labelI18n?: Readonly<Partial<Record<string, string>>>;
}

export interface MilkyFieldView {
  readonly key: string;
  readonly type?: 'string' | 'number' | 'boolean';
  readonly required?: boolean;
  readonly env?: boolean;
  readonly secret?: boolean;
  readonly label?: string;
  readonly labelI18n?: Readonly<Partial<Record<string, string>>>;
  readonly group?: string;
  readonly groupI18n?: Readonly<Partial<Record<string, string>>>;
  readonly description?: string;
  readonly descriptionI18n?: Readonly<Partial<Record<string, string>>>;
  readonly placeholder?: string;
  readonly placeholderI18n?: Readonly<Partial<Record<string, string>>>;
  readonly options?: readonly MilkyFieldOption[];
}

export interface MilkyRuntimeEndpoint {
  readonly endpointId: string;
  readonly instanceId?: string;
  readonly canonicalId?: string;
  readonly revision?: number | null;
  readonly desiredEnabled?: boolean;
  readonly enabled?: boolean;
  readonly started?: boolean;
  readonly admitted?: boolean;
  readonly mode?: string;
  readonly identity?: string;
  readonly retiring?: boolean;
  readonly removed?: boolean;
  readonly error?: string;
  readonly status?: string;
  readonly connected?: boolean;
  readonly startAttempt?: number;
  readonly startPhase?: 'failed' | 'retrying';
  readonly nextRetryAt?: number;
  readonly startFailure?: {
    readonly code: string;
    readonly at: number;
    readonly category?: string;
    readonly message?: string;
  };
}

export interface MilkyLastMutation {
  readonly action?: string;
  readonly status?: string;
  readonly error?: string;
}

export interface MilkyRuntimeView {
  readonly adapterId?: string;
  readonly generation?: number;
  readonly revision?: number | null;
  readonly needsMigration?: boolean;
  readonly canManage?: boolean;
  readonly canMigrate?: boolean;
  readonly canUpdate?: boolean;
  readonly canReplace?: boolean;
  readonly mutableFields?: readonly string[];
  readonly identityFields?: readonly string[];
  readonly endpoints?: readonly MilkyRuntimeEndpoint[];
  readonly lastMutation?: MilkyLastMutation;
}

export interface MilkyConfiguredEntry {
  readonly id?: string;
  readonly instanceId?: string;
  readonly values?: Readonly<Record<string, unknown>>;
  readonly connection?: string;
  readonly baseUrl?: string;
  readonly path?: string;
  readonly access_token?: string;
  readonly reconnect_interval?: number | string;
  readonly heartbeat_interval?: number | string;
  readonly commandPrefix?: string;
}

export interface MilkyRunningEntry {
  readonly id?: string;
  readonly mode?: string;
}

export interface MilkyStatusView {
  readonly adapterKey?: string;
  readonly displayName?: string;
  readonly page?: string;
  readonly fields?: readonly MilkyFieldView[];
  readonly canAdd?: boolean;
  readonly canRemove?: boolean;
  readonly configStore?: boolean;
  readonly running?: readonly MilkyRunningEntry[];
  readonly configured?: readonly MilkyConfiguredEntry[];
  readonly runtime?: MilkyRuntimeView;
  readonly extra?: Readonly<Record<string, string | number | boolean>>;
  readonly docsUrl?: string;
  readonly idPattern?: string;
  readonly idHint?: string;
  readonly idHintI18n?: Readonly<Partial<Record<string, string>>>;
}

export interface MilkyDriftFieldDiff {
  readonly path: string;
}

export interface MilkyDriftEntry {
  readonly id: string;
  readonly kind: 'config_only' | 'snapshot_only' | 'changed' | 'in_sync';
  readonly instanceId?: string;
  readonly desiredEnabled?: boolean;
  readonly origin?: string;
  readonly fields?: readonly MilkyDriftFieldDiff[];
}

export interface MilkyDriftView {
  readonly authority?: 'config' | 'snapshot';
  readonly revision?: number | null;
  readonly configRevision?: number | null;
  readonly generation?: number | null;
  readonly canImport?: boolean;
  readonly canWriteback?: boolean;
  readonly entries?: readonly MilkyDriftEntry[];
  readonly unverified?: readonly string[];
}

export interface MilkyConnectionTestResult {
  readonly reachable?: boolean;
  readonly connected: boolean;
  readonly latencyMs?: number;
  readonly phase?: string;
  readonly transportState?: string;
  readonly status?: string;
  readonly message?: string;
}

export interface MilkyTestFeedback {
  readonly accountKey: string;
  readonly ok: boolean;
  readonly reachable: boolean;
  readonly connected: boolean;
  readonly latencyMs?: number;
  readonly phase?: string;
  readonly transportState?: string;
  readonly message: string;
  readonly testedAt: number;
}

export interface MilkyMutationResponse {
  readonly message?: string;
  readonly runtime?: MilkyRuntimeView;
  readonly execution?: {
    readonly status?: string;
    readonly error?: string;
  };
}

export interface MilkyWritebackResponse {
  readonly saved?: boolean;
  readonly reconnectsAll?: boolean;
  readonly message?: string;
}

export interface MilkyAccountRow {
  readonly id: string;
  readonly instanceId?: string;
  readonly canonicalId: string;
  readonly identityLabel: string;
  readonly connection: MilkyConnectionMode;
  readonly baseUrl: string;
  readonly path: string;
  readonly reconnectInterval: string;
  readonly heartbeatInterval: string;
  readonly commandPrefix: string;
  readonly hasCommandPrefixOverride: boolean;
  readonly tokenState: 'masked' | 'env' | 'empty';
  readonly rawTokenPreview: string;
  readonly enabled: boolean;
  readonly started: boolean;
  readonly connected: boolean;
  readonly statusLabel: string;
  readonly transportState?: string;
  readonly transportLabel?: string;
  readonly nextRetryAt?: number;
  readonly messageStats?: {
    readonly sent: number;
    readonly received: number;
  };
  readonly error?: string;
  readonly driftKind?: MilkyDriftEntry['kind'];
  readonly driftFields: readonly string[];
  readonly chatUrl: string;
}

export interface MilkyAccountFormState {
  readonly mode: 'add' | 'edit';
  readonly instanceId?: string;
  readonly originalId?: string;
  readonly id: string;
  readonly connection: MilkyConnectionMode;
  readonly baseUrl: string;
  readonly path: string;
  readonly reconnectInterval: string;
  readonly heartbeatInterval: string;
  readonly accessToken: string;
  readonly commandPrefix: string;
}

export interface MilkyBannerNotice {
  readonly tone: 'success' | 'destructive' | 'warning' | 'default';
  readonly message: string;
}

export interface MilkyWorkbenchProps {
  readonly initialStatus?: MilkyStatusView | unknown;
  readonly initialEndpoints?: readonly ConsoleEndpointSummary[] | unknown;
  readonly initialDrift?: MilkyDriftView | unknown;
  readonly initialTestFeedback?: Readonly<Record<string, MilkyTestFeedback>>;
  readonly initialPluginId?: string;
  readonly pluginIdOverride?: string;
  readonly initialLocale?: ConsoleLocale;
  readonly localeOverride?: ConsoleLocale;
  readonly initialSelectedKey?: string;
  readonly initialStageTab?: 'runtime' | 'guide';
}
