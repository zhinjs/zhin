export type WorkbenchLocale = 'zh-CN' | 'en';

export type WechatMpEncryptMode = 'plain' | 'compatible' | 'secure';
export type WechatMpReplyMode = 'passive' | 'customer_service';

export interface AdapterConsoleStartFailure {
  readonly code: string;
  readonly at: number;
  readonly category?: string;
  readonly message?: string;
}

export interface AdapterConsoleFieldView {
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
  readonly options?: ReadonlyArray<{
    readonly value: string;
    readonly label: string;
    readonly labelI18n?: Readonly<Partial<Record<string, string>>>;
  }>;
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
  readonly fields?: readonly AdapterConsoleFieldView[];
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
  readonly mode: 'add' | 'edit';
  readonly instanceId?: string;
  readonly originalId?: string;
  readonly originalAppId?: string;
  readonly values: Readonly<Record<string, string>>;
  readonly id: string;
}
