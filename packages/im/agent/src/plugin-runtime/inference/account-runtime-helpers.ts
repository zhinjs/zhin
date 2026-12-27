import type {
  OAuthChallenge,
  ProviderAccount,
  ProviderCredentialWrite,
  ProviderDefinition,
  ProviderDriverResolver,
  ProviderRepository,
  ProviderService,
} from '@zhin.js/ai/provider';
import { parseEnvUri } from '@zhin.js/kernel';
import {
  type ApiKeyMaterial,
  credentialMaterialFingerprint,
  InferenceAuthenticationError,
  InferenceCredentialStore,
  normalizeApiKeyMaterial,
  type CredentialPayload,
  type OpenCredential,
  type OAuthExchangeFailure,
  type EnvironmentExpressionSource,
  type InferencePreparationFailure,
} from './credentials.js';
import type { InferenceFailureJournal } from './failure-journal.js';

export interface AccountRuntimeOptions {
  readonly hostOwnerId: string;
  readonly repository: ProviderRepository;
  readonly credentials: InferenceCredentialStore;
  readonly drivers: ProviderDriverResolver;
  readonly fetch: (
    input: Readonly<{
      service: ProviderService;
      account: ProviderAccount;
      definition: ProviderDefinition<unknown, unknown>;
      purpose?: 'preparation';
      retainTransportState?: (state: Request | AbortSignal) => void;
    }>
  ) => typeof globalThis.fetch;
  readonly allowTarget: (
    input: Readonly<{
      service: ProviderService;
      definition: ProviderDefinition<unknown, unknown>;
      target: URL;
      purpose: 'inference' | 'discovery';
    }>
  ) => boolean;
  /** Explicit Host environment port. Never reads .env or another client's credential cache. */
  readonly resolveSource: (source: string | EnvironmentExpressionSource) => string | undefined | Promise<string | undefined>;
  readonly now?: () => number;
  /** Receives the operator-facing warning; it never contains credentials or upstream bodies. */
  readonly cleanupFailed?: (message: string) => void;
  /**
   * Instance runtime failure journal (#1270): preparation and model call failures are written
   * through it so their reason survives a restart, and cleared on success.
   */
  readonly failureJournal?: InferenceFailureJournal;
}

export interface Flight {
  readonly promise: Promise<OpenCredential>;
}

export interface PendingLogin {
  readonly id: string;
  readonly account: ProviderAccount;
  readonly service: ProviderService;
  readonly expectedRevision: number;
  readonly redirectUri: string;
  readonly challenge: OAuthChallenge;
  readonly contractVersion: string;
  readonly controller: AbortController;
  readonly definition: ProviderDefinition<unknown, unknown>;
  readonly release: () => void | Promise<void>;
  phase: 'ready' | 'exchanging';
}

export interface LoginStart {
  readonly controller: AbortController;
  readonly promise: Promise<LoginChallengeView>;
}

/** Outcome of one real model call, without provider text, headers or credentials (#1250). */
export type AccountCallOutcome = 'ok' | 'auth' | 'rate-limit' | 'server' | 'rejected' | 'timeout' | 'network';

export interface AccountLastCall {
  readonly outcome: AccountCallOutcome;
  /** HTTP status when the provider answered. */
  readonly status?: number;
  /** Epoch ms. */
  readonly at: number;
}

export interface AccountStatusView {
  readonly status: CredentialPayload['status'] | 'authenticated';
  readonly revision: number;
  readonly preparation?: 'required' | 'ready';
  /** Last failed preparation of the current credential revision (process-local, sanitized codes and HTTP status only),
   * so the Console can explain it without retrying. Absent after a successful preparation or a new credential. */
  readonly preparationFailure?: Readonly<{ code: string; reason?: string; upstreamStatus?: number; step?: string;
    /** Restored from the runtime failure journal: observed before this instance started (「重启前记录」, #1270). */
    restored?: boolean;
    /** Epoch ms of the latest observation, when known. */
    at?: number }>;
  readonly failure?: OAuthExchangeFailure;
  readonly source?: 'environment-expression';
  /** Present only while a private account-wide authentication cooldown is active. */
  readonly retryAt?: number;
  /**
   * Host API-key account with an `env://` reference and no credential record yet: whether the
   * Host environment currently provides the variable (never its value). The credential is
   * activated by the first real call or a connection test.
   */
  readonly environment?: 'present' | 'missing';
  /** The latest real call through this account in this process (in memory, not persisted). */
  readonly lastCall?: AccountLastCall;
}

export interface LoginChallengeView {
  readonly loginId: string;
  readonly authorizationUrl: string;
  readonly redirectUri: string;
  readonly state: string;
}

export interface AccountRuntimeContext {
  readonly options: AccountRuntimeOptions;
  readonly closedSignal: AbortSignal;
  readonly uncertain: Set<string>;
  readonly logins: Map<string, PendingLogin>;
  readonly loginStarts: Map<string, LoginStart>;
  /** Last preparation failure per account key, bound to the credential revision it was observed on.
   * Overwritten by the next prepare attempt on failure and cleared on success. It is also written through
   * {@link AccountRuntimeOptions.failureJournal} (#1270), so after a restart the status view restores it
   * from the journal while the credential revision still matches. */
  readonly preparationFailures: Map<string, Readonly<{ revision: number; failure: InferencePreparationFailure }>>;
  readonly lastCalls?: Map<string, AccountLastCall>;
  assertOpen(): void;
  verifyAccount(account: ProviderAccount): Promise<{ service: ProviderService }>;
  signal(account: ProviderAccount): AbortSignal;
  renewSignal(account: ProviderAccount): void;
  withFetch<T>(
    input: Omit<Parameters<AccountRuntimeOptions['fetch']>[0], 'retainTransportState'>,
    run: (fetch: typeof globalThis.fetch) => Promise<T>
  ): Promise<T>;
  publish(
    input: Readonly<{
      account: ProviderAccount;
      previous: OpenCredential | undefined;
      authContractVersion: string;
      payload: CredentialPayload;
      /** A periodic token refresh of the same identity: journaled failures stay (#1278). */
      refresh?: boolean;
    }>
  ): Promise<OpenCredential>;
  release(fn: () => void | Promise<void>): Promise<void>;
  reportCleanup(message: string): void;
}

export function accountKey(account: ProviderAccount): string {
  return JSON.stringify([account.rootId, account.id, account.incarnation]);
}

export function identity(open: OpenCredential | undefined): Readonly<{
  identityEstablished?: boolean;
  materialFingerprint?: string;
  subject?: string;
  client?: Readonly<{ clientSecret?: string }>;
  source?: EnvironmentExpressionSource;
}> {
  const payload = open?.payload;
  const subject =
    payload?.subject ??
    (payload?.status === 'ready' && payload.method === 'oauth'
      ? payload.credential.subject
      : undefined);
  return {
    ...(payload?.identityEstablished || payload?.status === 'ready'
      ? { identityEstablished: true }
      : {}),
    ...(payload?.materialFingerprint ? { materialFingerprint: payload.materialFingerprint } : {}),
    ...(subject ? { subject } : {}),
    ...(payload?.client ? { client: payload.client } : {}),
    ...(payload?.source ? { source: payload.source } : {}),
  };
}

export async function waitFor<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  let cancel: (() => void) | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        cancel = () => reject(signal.reason);
        signal.addEventListener('abort', cancel, { once: true });
      }),
    ]);
  } finally {
    if (cancel) signal.removeEventListener('abort', cancel);
  }
}

export function authenticationFailure(
  error: unknown
): 'credential-invalid' | 'rejected' | 'not-submitted' | 'outcome-unknown' {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  if (
    code === 'rejected' &&
    error &&
    typeof error === 'object' &&
    'credentialInvalid' in error &&
    error.credentialInvalid === true
  ) {
    return 'credential-invalid';
  }
  return code === 'rejected' || code === 'not-submitted' ? code : 'outcome-unknown';
}

export function publicFailure(
  error: unknown
): 'reauthorize' | 'rejected' | 'not-submitted' | 'outcome-unknown' {
  const result = authenticationFailure(error);
  return result === 'credential-invalid' ? 'reauthorize' : result;
}

/** Cancellation describes this exchange attempt separately from the account's local state. */
export function exchangeFailure(input: Readonly<{
  error: unknown;
  signal: AbortSignal;
  /** Driver callback was invoked; this does not prove an upstream submission. */
  invoked: boolean;
}>): unknown {
  if (input.signal.aborted && input.error === input.signal.reason)
    return new InferenceAuthenticationError(input.invoked ? 'outcome-unknown' : 'not-submitted');
  return input.error;
}

export function ready(open: OpenCredential | undefined): asserts open is OpenCredential & {
  payload: Extract<CredentialPayload, { status: 'ready' }>;
} {
  if (!open) throw new InferenceAuthenticationError('not-authorized');
  if (open.payload.status === 'not-authorized')
    throw new InferenceAuthenticationError('not-authorized');
  if (open.payload.status === 'exchange-pending' || open.payload.status === 'uncertain')
    throw new InferenceAuthenticationError('outcome-unknown');
  if (open.payload.status === 'disconnected')
    throw new InferenceAuthenticationError('disconnected');
  if (open.payload.status === 'reauthorize') throw new InferenceAuthenticationError('reauthorize');
}

export async function readAccountStatus(
  ctx: AccountRuntimeContext,
  account: ProviderAccount,
): Promise<AccountStatusView> {
  const lastCall = ctx.lastCalls?.get(accountKey(account));
  const view = await readAccountCredentialStatus(ctx, account);
  return lastCall ? { ...view, lastCall } : view;
}

/** `reauthorize` without any established identity: written only by an `env://` rename. */
function isRepointedEnvironmentRecord(open: OpenCredential | undefined): boolean {
  return open?.payload.status === 'reauthorize' && open.payload.method === 'api-key'
    && open.payload.materialFingerprint === undefined && !open.payload.identityEstablished;
}

async function environmentReadiness(
  ctx: AccountRuntimeContext,
  account: ProviderAccount,
): Promise<'present' | 'missing' | undefined> {
  const source = account.authentication.method === 'api-key' ? account.authentication.source : undefined;
  if (!source || account.ownerId !== ctx.options.hostOwnerId) return undefined;
  try {
    const value = await ctx.options.resolveSource(source);
    return value?.trim() ? 'present' : 'missing';
  } catch {
    return 'missing';
  }
}

async function readAccountCredentialStatus(
  ctx: AccountRuntimeContext,
  account: ProviderAccount,
): Promise<AccountStatusView> {
  if (account.authentication.method === 'none') return { status: 'ready', revision: 0 };
  const open = await ctx.options.credentials.read(account);
  const unresolved = !open || isRepointedEnvironmentRecord(open);
  if (unresolved && !ctx.uncertain.has(accountKey(account))) {
    // auto-seeded (or re-pointed) Host accounts get their key on first use (resolveAccountEnvironmentKey).
    const environment = await environmentReadiness(ctx, account);
    if (environment) return { status: 'not-authorized', revision: open?.record.revision ?? 0, environment };
  }
  if (ctx.uncertain.has(accountKey(account)))
    return { status: 'uncertain', revision: open?.record.revision ?? 0 };
  if (
    open?.payload.status === 'ready' &&
    open.payload.method === 'oauth' &&
    open.payload.credential.preparation?.status === 'required'
  ) {
    const last = ctx.preparationFailures.get(accountKey(account));
    const failure = last && last.revision === open.record.revision ? last.failure : undefined;
    const journaled = failure ? undefined : restoredPreparationFailure(ctx, account, open.record.revision);
    return {
      status: 'authenticated',
      preparation: 'required',
      revision: open.record.revision,
      ...(failure ? { preparationFailure: {
        code: failure.code,
        ...(failure.reason ? { reason: failure.reason } : {}),
        ...(failure.status === undefined ? {} : { upstreamStatus: failure.status }),
        ...(failure.step ? { step: failure.step } : {}),
      } } : journaled ? { preparationFailure: journaled } : {}),
    };
  }
  return {
    status: ctx.uncertain.has(accountKey(account))
      ? 'uncertain'
      : open?.payload.status ?? 'not-authorized',
    revision: open?.record.revision ?? 0,
    ...(open?.payload.status === 'uncertain' && open.payload.failure ? { failure: open.payload.failure } : {}),
    ...(open?.payload.source ? { source: 'environment-expression' as const } : {}),
    ...(open?.payload.status === 'ready' && open.payload.method === 'oauth' && open.payload.refresh
      && open.payload.refresh.nextAttemptAt > (ctx.options.now?.() ?? Date.now()) ? { retryAt: open.payload.refresh.nextAttemptAt } : {}),
  };
}

/** The journaled preparation failure of this credential revision (#1270), e.g. from before a restart. */
function restoredPreparationFailure(
  ctx: AccountRuntimeContext,
  account: ProviderAccount,
  revision: number,
): AccountStatusView['preparationFailure'] {
  let entry;
  try { entry = ctx.options.failureJournal?.get('account', account.id); } catch { return undefined; }
  if (!entry || entry.category !== 'preparation' || entry.credentialRevision !== revision) return undefined;
  return Object.freeze({
    code: entry.code,
    ...(entry.reason ? { reason: entry.reason } : {}),
    ...(entry.upstreamStatus === undefined ? {} : { upstreamStatus: entry.upstreamStatus }),
    ...(entry.step ? { step: entry.step } : {}),
    ...(entry.restored ? { restored: true } : {}),
    at: entry.lastAt,
  });
}

/** Writes a failed preparation through the runtime failure journal (#1270); never throws. */
export function journalPreparationFailure(
  ctx: AccountRuntimeContext,
  account: ProviderAccount,
  revision: number,
  failure: InferencePreparationFailure,
): void {
  try {
    ctx.options.failureJournal?.record({
      source: 'account', subject: account.id, code: failure.code, category: 'preparation',
      message: describePreparationFailure(failure),
      ...(failure.step ? { step: failure.step } : {}),
      ...(failure.reason ? { reason: failure.reason } : {}),
      ...(failure.status === undefined ? {} : { upstreamStatus: failure.status }),
      credentialRevision: revision,
    });
  } catch { /* the journal never breaks preparation */ }
}

/** Clears the account's journaled failure of `source` after a success (#1270); never throws. */
export function clearJournaledFailure(ctx: Pick<AccountRuntimeContext, 'options'>, source: 'account' | 'model', account: ProviderAccount): void {
  try { ctx.options.failureJournal?.clear(source, account.id); } catch { /* never breaks the caller */ }
}

export async function prepareAccountKey(
  ctx: AccountRuntimeContext,
  input: Readonly<{
    account: ProviderAccount;
    expectedRevision: number;
    authContractVersion: string;
    /** The operator confirmed that another key replaces the stored one. */
    replace?: boolean;
  }> & ApiKeyMaterial,
): Promise<ProviderCredentialWrite> {
  ctx.assertOpen();
  await ctx.verifyAccount(input.account);
  if (
    input.account.authentication.method !== 'api-key' ||
    input.account.authentication.source
  ) {
    throw new InferenceAuthenticationError('not-authorized');
  }
  const current = await ctx.options.credentials.read(input.account);
  if ((current?.record.revision ?? 0) !== input.expectedRevision)
    throw new InferenceAuthenticationError('conflict');
  const material = normalizeApiKeyMaterial(input);
  const source = material.source;
  if (source && input.account.ownerId !== ctx.options.hostOwnerId)
    throw new InferenceAuthenticationError('not-authorized');
  const exactTemplateRepair = source && current?.payload.status === 'ready' && current.payload.method === 'api-key'
    && current.payload.key === source.expression;
  const fingerprint = material.key === undefined ? undefined : credentialMaterialFingerprint(material.key);
  if (
    current?.payload.materialFingerprint &&
    current.payload.materialFingerprint !== fingerprint && !source && !input.replace
  ) {
    throw new InferenceAuthenticationError('identity-change');
  }
  const record = await ctx.options.credentials.seal({
    account: input.account,
    revision: input.expectedRevision + 1,
    authContractVersion: input.authContractVersion,
    payload: {
      status: 'ready',
      method: 'api-key',
      ...(source ? {
        ...identity(current),
        // Only an exact malformed migration value proves that this fingerprint is synthetic.
        // A confirmed replacement takes the identity of whatever the reference resolves to next.
        ...(exactTemplateRepair || input.replace ? { materialFingerprint: undefined } : {}),
        source,
      } : { key: material.key!, materialFingerprint: fingerprint! }),
    },
  });
  return {
    accountId: input.account.id,
    expectedRevision: input.expectedRevision,
    expectedIncarnation: input.account.incarnation,
    ...(current ? { expectedAuthContractVersion: current.record.authContractVersion } : {}),
    record,
  };
}

export async function prepareAccountClient(
  ctx: AccountRuntimeContext,
  input: Readonly<{
    account: ProviderAccount;
    clientSecret: string;
    expectedRevision: number;
    authContractVersion: string;
  }>,
): Promise<ProviderCredentialWrite> {
  ctx.assertOpen();
  await ctx.verifyAccount(input.account);
  if (input.account.authentication.method !== 'oauth' || !input.clientSecret.trim())
    throw new InferenceAuthenticationError('not-authorized');
  const current = await ctx.options.credentials.read(input.account);
  if (
    (current?.record.revision ?? 0) !== input.expectedRevision ||
    current?.payload.status === 'exchange-pending'
  ) {
    throw new InferenceAuthenticationError('conflict');
  }
  const record = await ctx.options.credentials.seal({
    account: input.account,
    revision: input.expectedRevision + 1,
    authContractVersion: current?.record.authContractVersion ?? input.authContractVersion,
    payload: {
      ...(current?.payload ?? { status: 'not-authorized', method: 'oauth' }),
      client: { clientSecret: input.clientSecret },
    },
  });
  return {
    accountId: input.account.id,
    expectedRevision: input.expectedRevision,
    expectedIncarnation: input.account.incarnation,
    ...(current ? { expectedAuthContractVersion: current.record.authContractVersion } : {}),
    record,
  };
}

export async function resolveAccountEnvironmentKey(
  ctx: AccountRuntimeContext,
  account: ProviderAccount,
  contract: string,
  current: OpenCredential | undefined
): Promise<OpenCredential | undefined> {
  if (account.authentication.method !== 'api-key') return current;
  const source = account.authentication.source ?? current?.payload.source;
  if (!source) return current;
  if (account.ownerId !== ctx.options.hostOwnerId)
    throw new InferenceAuthenticationError('not-authorized');
  if (typeof source === 'string' && parseEnvUri(source) === undefined)
    throw new InferenceAuthenticationError('integrity');
  // An identity-free `reauthorize` record on an `env://` account was re-pointed by its Host
  // administrator (`zhin ai account rename-env --reauthorize`): resolve it like a first use.
  const repointed = typeof source === 'string' && isRepointedEnvironmentRecord(current);
  if (current?.payload.status !== 'ready' && current !== undefined && !repointed) return current;
  const key = await ctx.options.resolveSource(source);
  if (!key?.trim()) throw new InferenceAuthenticationError('not-authorized');
  const fingerprint = credentialMaterialFingerprint(key);
  if (current?.payload.status === 'ready' && current.payload.method === 'api-key') {
    if (current.payload.materialFingerprint === fingerprint && current.payload.key !== undefined) return current;
    if (current.payload.materialFingerprint !== undefined && current.payload.materialFingerprint !== fingerprint) {
      await ctx.publish({
        account,
        previous: current,
        authContractVersion: contract,
        payload: { status: 'reauthorize', method: 'api-key', ...identity(current) },
      });
      throw new InferenceAuthenticationError('identity-change');
    }
  }
  return ctx.publish({
    account,
    previous: current,
    authContractVersion: contract,
    payload: {
      status: 'ready',
      method: 'api-key',
      key,
      materialFingerprint: fingerprint,
      ...(typeof source === 'string' ? {} : { source }),
      ...(current?.payload.subject ? { subject: current.payload.subject } : {}),
    },
  });
}

export async function publishAccountCredential(
  ctx: AccountRuntimeContext,
  input: Readonly<{
    account: ProviderAccount;
    previous: OpenCredential | undefined;
    authContractVersion: string;
    payload: CredentialPayload;
  }>,
): Promise<OpenCredential> {
  const record = await ctx.options.credentials.seal({
    account: input.account,
    revision: (input.previous?.record.revision ?? 0) + 1,
    authContractVersion: input.authContractVersion,
    payload: input.payload,
  });
  const result = await ctx.options.repository.commitCredential({
    rootId: input.account.rootId,
    write: {
      accountId: input.account.id,
      expectedRevision: input.previous?.record.revision ?? 0,
      expectedIncarnation: input.account.incarnation,
      ...(input.previous
        ? {
            expectedAuthContractVersion: input.previous.record.authContractVersion,
          }
        : {}),
      record,
    },
  });
  if (result.status === 'committed') return { record, payload: input.payload };
  if (result.status === 'conflict') throw new InferenceAuthenticationError('conflict');
  if (result.status === 'commit-unknown') {
    try {
      const observed = await ctx.options.credentials.read(input.account);
      if (observed && JSON.stringify(observed.record) === JSON.stringify(record)) return observed;
    } catch {
      /* An unavailable lookup cannot prove that an external exchange was not performed. */
    }
    ctx.uncertain.add(accountKey(input.account));
    throw new InferenceAuthenticationError('outcome-unknown');
  }
  throw new InferenceAuthenticationError('unavailable');
}

const SAFE_CODE = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/u;
/** Duck-typed driver `ProviderPreparationError`: only enum-like codes and an HTTP status are kept. */
export function preparationFailure(error: unknown): InferencePreparationFailure | undefined {
  if (!error || typeof error !== 'object' || !('name' in error) || error.name !== 'ProviderPreparationError') return undefined;
  const value = error as { code?: unknown; status?: unknown; reason?: unknown; step?: unknown };
  if (typeof value.code !== 'string' || !SAFE_CODE.test(value.code)) return undefined;
  return {
    code: value.code,
    ...(Number.isInteger(value.status) && Number(value.status) >= 100 && Number(value.status) <= 599 ? { status: Number(value.status) } : {}),
    ...(typeof value.reason === 'string' && SAFE_CODE.test(value.reason) ? { reason: value.reason } : {}),
    ...(typeof value.step === 'string' && SAFE_CODE.test(value.step) ? { step: value.step } : {}),
  };
}

export function describePreparationFailure(failure: InferencePreparationFailure): string {
  return `Account preparation failed: code=${failure.code}`
    + (failure.step ? ` step=${failure.step}` : '')
    + (failure.status === undefined ? '' : ` upstreamStatus=${failure.status}`)
    + (failure.reason ? ` reason=${failure.reason}` : '');
}

/** Classify one transport result for {@link AccountLastCall}; `undefined` = caller cancellation, not recorded. */
export function classifyAccountCall(result: Readonly<{ response?: Response; error?: unknown }>): Omit<AccountLastCall, 'at'> | undefined {
  if (result.response) {
    const status = result.response.status;
    if (status < 400) return { outcome: 'ok', status };
    if (status === 401 || status === 403) return { outcome: 'auth', status };
    if (status === 408) return { outcome: 'timeout', status };
    if (status === 429) return { outcome: 'rate-limit', status };
    if (status >= 500) return { outcome: 'server', status };
    return { outcome: 'rejected', status };
  }
  const name = result.error && typeof result.error === 'object' && 'name' in result.error ? String(result.error.name) : '';
  if (name === 'TimeoutError' || name === 'FirstResponseTimeoutError' || name === 'AttemptTimeoutError') return { outcome: 'timeout' };
  if (name === 'AbortError' || result.error instanceof InferenceAuthenticationError) return undefined;
  return { outcome: 'network' };
}
