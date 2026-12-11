import type {
  AdapterConsoleActionView,
  AdapterConsoleConfiguredEndpoint,
  AdapterConsoleConnectionTest,
  AdapterConsoleFieldView,
  AdapterConsoleRuntimeEndpoint,
  AdapterConsoleStatus,
} from '@zhin.js/client';
import type { ConsoleEndpointSummary } from '@zhin.js/console-protocol';
import type { QqBotKind, QqIntent } from '../../src/qq-intents.js';
import type { QqSdkLogLevel } from '../../src/sdk-logger.js';

export type QqConnectionMode = 'websocket' | 'webhook' | 'middleware';

export type QqCommandPrefixMode = 'inherit' | 'none' | 'custom';

export type QqRuntimeEndpoint = AdapterConsoleRuntimeEndpoint;

export interface QqEndpointProfile {
  readonly id: string;
  readonly instanceId: string;
  readonly appid?: string;
  readonly botKind: QqBotKind;
  readonly intents?: readonly QqIntent[];
  readonly mode: QqConnectionMode;
  readonly sandbox: boolean;
  readonly streaming: boolean;
  readonly streamingIntervalMs?: number;
  readonly webhookPath?: string;
  readonly accessTokenUrl?: string;
  readonly gatewayUrl?: string;
  readonly streamProxy?: {
    readonly port: number;
    readonly serverName: string;
  };
  readonly logLevel: QqSdkLogLevel;
  readonly commandPrefix?: string;
}

export type QqBindState =
  | 'idle'
  | 'binding'
  | 'waiting'
  | 'scanned'
  | 'saved'
  | 'cancelled'
  | 'expired'
  | 'failed';

export interface QqBindStatus {
  readonly state: QqBindState;
  readonly scanUrl?: string;
  readonly message?: string;
  readonly endpointId?: string;
  readonly error?: string;
  readonly startedAt?: number;
}

export interface QqMergedAccount {
  readonly id: string;
  readonly instanceId?: string;
  readonly canonicalId?: string;
  readonly desiredEnabled: boolean;
  readonly started: boolean;
  readonly admitted: boolean;
  readonly retiring: boolean;
  readonly removed: boolean;
  readonly values: Readonly<Record<string, string>>;
  readonly profile?: QqEndpointProfile;
  readonly summary?: ConsoleEndpointSummary;
}

export interface QqNormalizedStatus {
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
  readonly canUpdate: boolean;
  readonly canReplace: boolean;
  readonly generation?: number;
  readonly revision: number | null;
  readonly runtimeEndpoints: readonly QqRuntimeEndpoint[];
  readonly bind: QqBindStatus;
  readonly raw: AdapterConsoleStatus;
}

export interface QqEndpointFormValues {
  readonly id: string;
  readonly appid: string;
  readonly secret: string;
  readonly botKind: QqBotKind;
  readonly intents: readonly QqIntent[];
  readonly mode: QqConnectionMode;
  readonly sandbox: boolean;
  readonly streaming: boolean;
  readonly streamingIntervalMs: string;
  readonly webhookPath: string;
  readonly accessTokenUrl: string;
  readonly gatewayUrl: string;
  readonly streamProxyPort: string;
  readonly streamProxyServerName: string;
  readonly logLevel: QqSdkLogLevel;
  readonly prefixMode: QqCommandPrefixMode;
  readonly commandPrefix: string;
}

export interface QqTestFeedback {
  readonly instanceId: string;
  readonly ok: boolean;
  readonly latencyMs?: number;
  readonly message: string;
}

export type {
  AdapterConsoleActionView,
  AdapterConsoleConfiguredEndpoint,
  AdapterConsoleConnectionTest,
  AdapterConsoleFieldView,
  AdapterConsoleRuntimeEndpoint,
  AdapterConsoleStatus,
  ConsoleEndpointSummary,
  QqBotKind,
  QqIntent,
  QqSdkLogLevel,
};
