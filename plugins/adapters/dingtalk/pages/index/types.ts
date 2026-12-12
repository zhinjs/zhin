import type {
  AdapterConsoleConfiguredEndpoint,
  AdapterConsoleConnectionTest,
  AdapterConsoleFieldView,
  AdapterConsoleStatus,
  ConsoleEndpointSummary,
} from '@zhin.js/client';
import type { ConsoleEndpointPhase } from '@zhin.js/console-protocol';

export type DingtalkConnectionMode = 'stream' | 'webhook';

export type BaseRuntimeEndpoint = NonNullable<AdapterConsoleStatus['runtime']>['endpoints'][number];

export interface DingtalkRuntimeEndpoint extends BaseRuntimeEndpoint {
  readonly startAttempt?: number;
  readonly startPhase?: 'failed' | 'retrying';
  readonly nextRetryAt?: number;
  readonly startFailure?: Readonly<{ readonly code?: string; readonly message?: string; readonly at?: number }>;
}

export interface DingtalkAccountView {
  readonly id: string;
  readonly instanceId?: string;
  readonly canonicalId?: string;
  readonly desiredEnabled: boolean;
  readonly configuredValues: Readonly<Record<string, string>>;
  readonly mode: DingtalkConnectionMode;
  readonly webhookPath: string;
  readonly apiBaseUrl: string;
  readonly cardTemplateId?: string;
  readonly cardButtonCount?: string;
  readonly commandPrefix?: string;
  readonly appKeyDisplay?: string;
  readonly robotCodeDisplay?: string;
  readonly running: boolean;
  readonly online: boolean;
  readonly retiring: boolean;
  readonly phase: ConsoleEndpointPhase;
  readonly transportState?: string;
  readonly transportLabel?: string;
  readonly lastErrorMessage?: string;
  readonly messageStats?: Readonly<{ readonly sent: number; readonly received: number }>;
}

export interface DingtalkFormValues {
  readonly id: string;
  readonly mode: DingtalkConnectionMode;
  readonly appKey: string;
  readonly appSecret: string;
  readonly robotCode: string;
  readonly webhookPath: string;
  readonly apiBaseUrl: string;
  readonly cardTemplateId: string;
  readonly cardButtonCount: string;
  readonly commandPrefix: string;
  readonly autoStart: boolean;
}

export interface DingtalkTestFeedback {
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

export type DingtalkDriftKind = 'config_only' | 'snapshot_only' | 'changed';

export interface DingtalkDriftEntry {
  readonly id: string;
  readonly kind: DingtalkDriftKind;
  readonly instanceId?: string;
  readonly desiredEnabled?: boolean;
  readonly origin?: string;
  readonly fields: readonly string[];
}

export interface DingtalkDriftStatus {
  readonly authority: 'snapshot' | 'config';
  readonly entries: readonly DingtalkDriftEntry[];
  readonly unverifiedIds: readonly string[];
  readonly canImport: boolean;
  readonly canWriteback: boolean;
  readonly hasDivergence: boolean;
}

export interface DingtalkWorkbenchProps {
  readonly pluginId?: string;
  readonly pluginIdOverride?: string;
  readonly adapterKey?: string;
  readonly refreshKey?: number;
  readonly initialStatus?: unknown;
  readonly initialEndpoints?: unknown;
  readonly initialDrift?: unknown;
  readonly initialTestFeedback?: Readonly<Record<string, DingtalkTestFeedback>>;
  readonly initialTab?: 'runtime' | 'guide';
  readonly localeOverride?: 'zh-CN' | 'en';
}

export type ConnectionTestResult = AdapterConsoleConnectionTest;

export type {
  AdapterConsoleConfiguredEndpoint,
  AdapterConsoleConnectionTest,
  AdapterConsoleFieldView,
  AdapterConsoleStatus,
  ConsoleEndpointSummary,
};
