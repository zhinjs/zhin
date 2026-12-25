/** Why a schedule run's model request failed (#1250 b40 schedule-failed-run-marked-ok). */
export interface ScheduleModelFailure {
  /** `network`, `server`, `timeout`, `no_response`, `auth`, `forbidden`, ... or `unknown`. */
  readonly kind: string;
  readonly transient: boolean;
  /** Display name of the model service's account, when known. */
  readonly service?: string;
  /** Resolved provider / account identifier, when known. */
  readonly provider?: string;
  /** Resolved model identifier, when known. */
  readonly model?: string;
}

const TRANSIENT_MODEL_FAILURES: ReadonlySet<string> = new Set(['network', 'server', 'timeout', 'no_response']);
const PROVIDER_AUTH_MODEL_FAILURES: ReadonlySet<string> = new Set([
  'auth',
  'forbidden',
  'billing',
  'quota_exhausted',
  'budget_exhausted',
  'non_json_response',
  'provider_error',
  'bad_request',
  'rate_limit',
  'invalid_response',
  'empty_response',
  'malformed_tool_call',
]);

/** A model failure that a later retry may fix: the service was temporarily unavailable. */
export function isTransientModelFailure(kind: string): boolean {
  return TRANSIENT_MODEL_FAILURES.has(kind);
}

/** Whether a failure kind represents a provider, credential, or permission error. */
export function isProviderOrAuthFailureKind(kind: string): boolean {
  return PROVIDER_AUTH_MODEL_FAILURES.has(kind);
}
