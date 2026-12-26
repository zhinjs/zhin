import type {
  AdapterConsoleActionView,
  AdapterConsoleConfiguredEndpoint,
  AdapterConsoleConnectionTest,
  AdapterConsoleFieldView,
  AdapterConsoleStatus,
} from '@zhin.js/client';

export type AdapterConsoleRuntimeEndpoint = NonNullable<AdapterConsoleStatus['runtime']>['endpoints'][number];
import type {
  ConsoleEndpointSummary,
  ConsoleLoginChallenge,
  ConsoleLoginFlow,
  ConsoleLoginStep,
} from '@zhin.js/console';
import type { WeixinIlinkHealthSnapshot } from '../../src/client.js';
import type { IlinkConsoleQrPhase } from '../../src/console-qr.js';
import type { WeixinIlinkSdkLogLevel } from '../../src/ilink-logger.js';

export type WeixinCommandPrefixMode = 'inherit' | 'none' | 'custom';

export interface WeixinAccountHealthProfile extends WeixinIlinkHealthSnapshot {
  readonly id: string;
  readonly instanceId: string;
  readonly botAgent?: string;
  readonly baseUrl?: string;
  readonly cdnBaseUrl?: string;
  readonly longPollTimeoutMs?: number;
  readonly logLevel?: WeixinIlinkSdkLogLevel;
  readonly commandPrefix?: string;
}

export interface WeixinConsoleQrStatus {
  readonly state: IlinkConsoleQrPhase;
  readonly url?: string;
  readonly startedAt?: number;
  readonly expiresAt?: number;
  readonly refreshCount: number;
  readonly targetInstanceId?: string;
  readonly endpointId?: string;
  readonly savedEndpointId?: string;
  readonly error?: string;
  readonly needsSave: boolean;
}

export interface WeixinMergedAccount {
  readonly id: string;
  readonly instanceId?: string;
  readonly canonicalId?: string;
  readonly desiredEnabled: boolean;
  readonly started: boolean;
  readonly admitted: boolean;
  readonly values: Readonly<Record<string, string>>;
  readonly health?: WeixinAccountHealthProfile;
  readonly summary?: ConsoleEndpointSummary;
  readonly loginFlow?: ConsoleLoginFlow;
}

export interface WeixinNormalizedStatus {
  readonly adapterKey: string;
  readonly displayName: string;
  readonly docsUrl?: string;
  readonly fields: readonly AdapterConsoleFieldView[];
  readonly actions: readonly AdapterConsoleActionView[];
  readonly canAdd: boolean;
  readonly canRemove: boolean;
  readonly configured: readonly AdapterConsoleConfiguredEndpoint[];
  readonly needsMigration: boolean;
  readonly canManage: boolean;
  readonly canMigrate: boolean;
  readonly canUpdate: boolean;
  readonly canReplace: boolean;
  readonly generation?: number;
  readonly revision: number | null;
  readonly runtimeEndpoints: readonly AdapterConsoleRuntimeEndpoint[];
  readonly qr: WeixinConsoleQrStatus;
  readonly raw: AdapterConsoleStatus;
}

export interface WeixinAccountFormValues {
  readonly id: string;
  readonly botToken: string;
  readonly prefixMode: WeixinCommandPrefixMode;
  readonly commandPrefix: string;
  readonly logLevel: WeixinIlinkSdkLogLevel;
  readonly botAgent: string;
  readonly baseUrl: string;
  readonly cdnBaseUrl: string;
  readonly longPollTimeoutMs: string;
}

export interface WeixinTestFeedback {
  readonly endpointId: string;
  readonly ok: boolean;
  readonly message: string;
}

export interface WeixinConfigDriftEntry {
  readonly id: string;
  readonly kind: 'config_only' | 'snapshot_only' | 'changed';
  /** Saved enabled intent; absent for an account that is only in the file. */
  readonly desiredEnabled?: boolean;
  /** Paths of the differing fields (`changed`); the Host never sends values. */
  readonly fields?: readonly string[];
}

export interface WeixinConfigDriftView {
  readonly configPath?: string;
  readonly canImport: boolean;
  readonly canWriteback: boolean;
  readonly entries: readonly WeixinConfigDriftEntry[];
}

export interface WeixinPageNotice {
  readonly id: number;
  readonly kind: 'ok' | 'warn' | 'error';
  readonly text: string;
}

export type {
  AdapterConsoleActionView,
  AdapterConsoleConfiguredEndpoint,
  AdapterConsoleConnectionTest,
  AdapterConsoleFieldView,
  AdapterConsoleStatus,
  ConsoleEndpointSummary,
  ConsoleLoginChallenge,
  ConsoleLoginFlow,
  ConsoleLoginStep,
  IlinkConsoleQrPhase,
  WeixinIlinkHealthSnapshot,
  WeixinIlinkSdkLogLevel,
};
