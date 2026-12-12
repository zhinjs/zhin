import type { ConsoleEndpointSummary } from '@zhin.js/console-protocol';

export type NapcatConnectionMode = 'ws' | 'wss' | 'http';

export interface AdapterFieldOptionView {
  readonly value: string;
  readonly label: string;
  readonly labelI18n?: Readonly<Record<string, string>>;
}

export interface AdapterFieldView {
  readonly key: string;
  readonly type?: 'string' | 'number' | 'boolean';
  readonly required?: boolean;
  readonly env?: boolean;
  readonly secret?: boolean;
  readonly label?: string;
  readonly labelI18n?: Readonly<Record<string, string>>;
  readonly group?: string;
  readonly groupI18n?: Readonly<Record<string, string>>;
  readonly description?: string;
  readonly descriptionI18n?: Readonly<Record<string, string>>;
  readonly placeholder?: string;
  readonly placeholderI18n?: Readonly<Record<string, string>>;
  readonly options?: readonly AdapterFieldOptionView[];
}

export interface EndpointExecutionView {
  readonly instanceId: string;
  readonly action: 'add' | 'update' | 'start' | 'stop' | 'remove' | 'replace';
  readonly revision: number | null;
  readonly status: 'pending' | 'applied' | 'failed';
  readonly code?: string;
}

export interface EndpointStartFailureView {
  readonly code: string;
  readonly at: number;
  readonly category?: string;
  readonly message?: string;
}

export interface RuntimeEndpointView {
  readonly instanceId: string;
  readonly endpointId: string;
  readonly canonicalId: string;
  readonly desiredEnabled: boolean;
  readonly epoch: number;
  readonly started: boolean;
  readonly admitted: boolean;
  readonly retiring?: boolean;
  readonly removed?: boolean;
  readonly startAttempt: number;
  readonly startPhase?: 'failed' | 'retrying';
  readonly startFailure?: EndpointStartFailureView;
  readonly nextRetryAt?: number;
  readonly execution?: EndpointExecutionView;
}

export interface AdapterRuntimeView {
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
  readonly endpoints: readonly RuntimeEndpointView[];
  readonly lastMutation?: EndpointExecutionView;
}

export interface ConfiguredEndpointView {
  readonly id: string;
  readonly instanceId?: string;
  readonly values: Readonly<Record<string, string>>;
}

export interface AdapterConsoleStatusView {
  readonly adapterKey?: string;
  readonly displayName?: string;
  readonly page?: string;
  readonly fields?: readonly AdapterFieldView[];
  readonly canAdd?: boolean;
  readonly canRemove?: boolean;
  readonly configStore?: boolean;
  readonly running?: readonly { readonly id: string; readonly mode?: string }[];
  readonly configured?: readonly ConfiguredEndpointView[];
  readonly runtime?: AdapterRuntimeView;
  readonly docsUrl?: string;
  readonly idPattern?: string;
  readonly idHint?: string;
  readonly idHintI18n?: Readonly<Record<string, string>>;
  readonly readPermission?: string;
  readonly writePermission?: string;
}

export interface ConfigDriftFieldView {
  readonly path: string;
  readonly sensitive: boolean;
}

export interface ConfigDriftEntryView {
  readonly id: string;
  readonly kind: 'config_only' | 'snapshot_only' | 'changed';
  readonly instanceId?: string;
  readonly desiredEnabled?: boolean;
  readonly origin?: 'console';
  readonly fields?: readonly ConfigDriftFieldView[];
}

export interface ConfigUnverifiedView {
  readonly id: string;
  readonly paths: readonly string[];
}

export interface EndpointConfigDriftView {
  readonly authority?: 'snapshot' | 'config';
  readonly revision?: number | null;
  readonly configRevision?: string;
  readonly generation?: number | null;
  readonly canImport?: boolean;
  readonly canWriteback?: boolean;
  readonly entries?: readonly ConfigDriftEntryView[];
  readonly unverified?: readonly ConfigUnverifiedView[];
}

export interface AdapterMutationResponse {
  readonly saved?: boolean;
  readonly restartRequired?: boolean;
  readonly execution?: EndpointExecutionView;
  readonly runtime?: AdapterRuntimeView;
  readonly message?: string;
}

export interface ConfigWritebackResponse {
  readonly saved?: boolean;
  readonly message?: string;
  readonly placeholders?: readonly { readonly variable: string }[];
}

export interface ConnectionTestResult {
  readonly connected?: boolean;
  readonly reachable?: boolean;
  readonly latencyMs?: number;
  readonly phase?: string;
  readonly transportState?: string;
  readonly message?: string;
}

export interface WorkbenchNotice {
  readonly kind: 'ok' | 'error';
  readonly message: string;
}

export interface NapcatAccountFormValues {
  readonly id: string;
  readonly connection: NapcatConnectionMode;
  readonly url: string;
  readonly path: string;
  readonly http_url: string;
  readonly post_path: string;
  readonly access_token: string;
  readonly reconnect_interval: string;
  readonly heartbeat_interval: string;
  readonly poll_interval: string;
  readonly commandPrefix: string;
}

export interface NapcatEditorState {
  readonly mode: 'add' | 'edit';
  readonly instanceId?: string;
  readonly originalId: string;
  readonly initialValues: NapcatAccountFormValues;
  readonly generation: number;
  readonly revision: number | null;
  readonly hadToken: boolean;
}

export interface NapcatWorkbenchProps {
  readonly refreshKey?: string | number;
  readonly initialStatus?: Record<string, unknown> | AdapterConsoleStatusView | null;
  readonly initialEndpoints?: { readonly endpoints?: readonly ConsoleEndpointSummary[] } | readonly ConsoleEndpointSummary[] | null;
  readonly initialDrift?: Record<string, unknown> | EndpointConfigDriftView | null;
  readonly initialTestFeedback?: Readonly<Record<string, ConnectionTestResult>>;
  readonly initialTab?: 'runtime' | 'reference';
  readonly localeOverride?: 'zh-CN' | 'en';
}

export interface NapcatAccountCardModel {
  readonly key: string;
  readonly id: string;
  readonly instanceId?: string;
  readonly canonicalId?: string;
  readonly mode: NapcatConnectionMode;
  readonly values: Readonly<Record<string, string>>;
  readonly desiredEnabled: boolean;
  readonly started: boolean;
  readonly retiring: boolean;
  readonly online: boolean;
  readonly startPhase?: 'failed' | 'retrying';
  readonly startAttempt: number;
  readonly nextRetryAt?: number;
  readonly failureMessage?: string;
  readonly transportLabel?: string;
  readonly execution?: EndpointExecutionView;
  readonly summary?: ConsoleEndpointSummary;
  readonly canEdit: boolean;
  readonly canRemove: boolean;
  readonly canTest: boolean;
  readonly scopeUrl: string;
}
