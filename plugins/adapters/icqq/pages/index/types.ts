import type {
  ConsoleEndpointSummary,
  ConsoleLoginChallenge,
  ConsoleLoginChallengeAction,
  ConsoleLoginChallengeBlock,
  ConsoleLoginFlow,
  ConsoleLoginStep,
  ConsoleLoginTask,
} from '@zhin.js/console';
import type {
  IcqqAssetAccount,
  IcqqAssetGroup,
  IcqqAssetsOverview,
  IcqqOpsEvent,
  IcqqProtocolSummary,
  QsignCheckResponse,
  QsignProbeItem,
} from '../../src/ops-types.js';
import type {
  IcqqOpsOverview,
  IcqqOpsOverviewAccount,
} from '../../src/assets-overview.js';

export type {
  ConsoleEndpointSummary,
  IcqqAssetAccount,
  IcqqAssetGroup,
  IcqqAssetsOverview,
  IcqqOpsEvent,
  IcqqOpsOverview,
  IcqqProtocolSummary,
  QsignCheckResponse,
  QsignProbeItem,
};

export type IcqqOpsAccount = IcqqOpsOverviewAccount;
export type TransportState = IcqqOpsAccount['transportState'];
export type LoginChallengeAction = ConsoleLoginChallengeAction;
export type LoginChallengeBlock = ConsoleLoginChallengeBlock;
export type LoginChallenge = ConsoleLoginChallenge;
export type LoginFlowStep = ConsoleLoginStep;
export type LoginFlow = ConsoleLoginFlow;
export type LegacyLoginTask = ConsoleLoginTask;

export interface IcqqConfiguredEndpoint {
  readonly id: string;
  readonly instanceId?: string;
  readonly values: Readonly<Record<string, string>>;
}

export interface IcqqRuntimeEndpoint {
  readonly instanceId: string;
  readonly canonicalId: string;
  readonly endpointId: string;
  readonly revision: number;
  readonly desiredEnabled: boolean;
  readonly epoch: number;
  readonly incarnationId?: string;
  readonly started: boolean;
  readonly admitted: boolean;
  readonly startAttempt?: number;
  readonly startFailure?: Readonly<{ readonly message?: string; readonly code?: string }>;
  readonly nextRetryAt?: number;
}

export interface IcqqRuntimeView {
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
  readonly endpoints: readonly IcqqRuntimeEndpoint[];
}

export interface IcqqStatusView {
  readonly adapterKey?: string;
  readonly displayName?: string;
  readonly canAdd?: boolean;
  readonly canRemove?: boolean;
  readonly configStore?: boolean;
  readonly running?: readonly { readonly id: string; readonly mode?: string }[];
  readonly configured?: readonly IcqqConfiguredEndpoint[];
  readonly runtime?: IcqqRuntimeView;
  readonly extra?: Readonly<Record<string, string | number | boolean>>;
  readonly idHint?: string;
}

export interface IcqqConfigDriftEntry {
  readonly id: string;
  readonly kind: 'config_only' | 'snapshot_only' | 'changed';
  /** Saved enabled intent; absent for an account that is only in the file. */
  readonly desiredEnabled?: boolean;
  /** Paths of the differing fields (`changed`); the Host never sends values. */
  readonly fields?: readonly string[];
}

export interface IcqqConfigDriftView {
  readonly configPath?: string;
  readonly canImport: boolean;
  readonly canWriteback: boolean;
  readonly entries: readonly IcqqConfigDriftEntry[];
}

export interface PageNotice {
  readonly id: number;
  readonly kind: 'ok' | 'error' | 'warn';
  readonly text: string;
}

export interface IcqqAccountFormValues {
  id: string;
  password: string;
  platform: string;
  ver: string;
  signApiAddr: string;
  qqnt: boolean;
  ntLogin: boolean;
  dataDir: string;
  autoReconnect: boolean;
  autoServer: boolean;
  logLevel: string;
  commandPrefix: string;
}
