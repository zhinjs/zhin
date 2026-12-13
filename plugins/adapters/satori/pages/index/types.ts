import type { ConsoleEndpointSummary, ConsoleLocale } from '@zhin.js/client';

export type SatoriConnectionMode = 'ws' | 'webhook';

export interface SatoriFieldOption {
  readonly value: string;
  readonly label?: string;
  readonly labelI18n?: Readonly<Partial<Record<string, string>>>;
}

export interface SatoriFieldView {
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
  readonly options?: readonly SatoriFieldOption[];
}

export interface SatoriRuntimeEndpoint {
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

export interface SatoriLastMutation {
  readonly action?: string;
  readonly status?: string;
  readonly error?: string;
}

export interface SatoriRuntimeView {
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
  readonly endpoints?: readonly SatoriRuntimeEndpoint[];
  readonly lastMutation?: SatoriLastMutation;
}

export interface SatoriConfiguredEntry {
  readonly id?: string;
  readonly instanceId?: string;
  readonly values?: Readonly<Record<string, unknown>>;
  readonly platform?: string;
  readonly userId?: string;
  readonly connection?: string;
  readonly baseUrl?: string;
  readonly path?: string;
  readonly token?: string;
  readonly heartbeat_interval?: number | string;
  readonly commandPrefix?: string;
}

export interface SatoriRunningEntry {
  readonly id?: string;
  readonly mode?: string;
}

export interface SatoriStatusView {
  readonly adapterKey?: string;
  readonly displayName?: string;
  readonly page?: string;
  readonly fields?: readonly SatoriFieldView[];
  readonly canAdd?: boolean;
  readonly canRemove?: boolean;
  readonly configStore?: boolean;
  readonly running?: readonly SatoriRunningEntry[];
  readonly configured?: readonly SatoriConfiguredEntry[];
  readonly runtime?: SatoriRuntimeView;
  readonly extra?: Readonly<Record<string, string | number | boolean>>;
  readonly docsUrl?: string;
  readonly idPattern?: string;
  readonly idHint?: string;
  readonly idHintI18n?: Readonly<Partial<Record<string, string>>>;
}

export interface SatoriDriftFieldDiff {
  readonly path: string;
}

export interface SatoriDriftEntry {
  readonly id: string;
  readonly kind: 'config_only' | 'snapshot_only' | 'changed' | 'in_sync';
  readonly instanceId?: string;
  readonly desiredEnabled?: boolean;
  readonly origin?: string;
  readonly fields?: readonly SatoriDriftFieldDiff[];
}

export interface SatoriDriftView {
  readonly authority?: 'config' | 'snapshot';
  readonly revision?: number | null;
  readonly configRevision?: number | null;
  readonly generation?: number | null;
  readonly canImport?: boolean;
  readonly canWriteback?: boolean;
  readonly entries?: readonly SatoriDriftEntry[];
  readonly unverified?: readonly string[];
}

export interface SatoriConnectionTestResult {
  readonly reachable?: boolean;
  readonly connected: boolean;
  readonly latencyMs?: number;
  readonly phase?: string;
  readonly transportState?: string;
  readonly status?: string;
  readonly message?: string;
}

export interface SatoriTestFeedback {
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

export interface SatoriMutationResponse {
  readonly message?: string;
  readonly runtime?: SatoriRuntimeView;
  readonly execution?: {
    readonly status?: string;
    readonly error?: string;
  };
}

export interface SatoriWritebackResponse {
  readonly saved?: boolean;
  readonly reconnectsAll?: boolean;
  readonly message?: string;
}

export interface SatoriAccountRow {
  readonly id: string;
  readonly instanceId?: string;
  readonly canonicalId: string;
  readonly platform: string;
  readonly userId: string;
  readonly connection: SatoriConnectionMode;
  readonly baseUrl: string;
  readonly path: string;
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
  readonly driftKind?: SatoriDriftEntry['kind'];
  readonly driftFields: readonly string[];
  readonly chatUrl: string;
}

export interface SatoriAccountFormState {
  readonly mode: 'add' | 'edit';
  readonly instanceId?: string;
  readonly originalId?: string;
  readonly originalPlatform?: string;
  readonly originalUserId?: string;
  readonly id: string;
  readonly platform: string;
  readonly userId: string;
  readonly connection: SatoriConnectionMode;
  readonly baseUrl: string;
  readonly path: string;
  readonly heartbeatInterval: string;
  readonly token: string;
  readonly commandPrefix: string;
}

export interface SatoriBannerNotice {
  readonly tone: 'success' | 'destructive' | 'warning' | 'default';
  readonly message: string;
}

export interface SatoriWorkbenchProps {
  readonly initialStatus?: SatoriStatusView | unknown;
  readonly initialEndpoints?: readonly ConsoleEndpointSummary[] | unknown;
  readonly initialDrift?: SatoriDriftView | unknown;
  readonly initialTestFeedback?: Readonly<Record<string, SatoriTestFeedback>>;
  readonly initialPluginId?: string;
  readonly pluginIdOverride?: string;
  readonly initialLocale?: ConsoleLocale;
  readonly localeOverride?: ConsoleLocale;
  readonly initialSelectedKey?: string;
  readonly initialStageTab?: 'runtime' | 'guide';
}
