import { AdapterIdentityUnsupportedError, AdapterManagementError, type ConfigurationIdentityContext, type EndpointDesiredRecord, type EndpointSecretResolver } from './adapter-types.js';
import { writeConfigurationPath } from './configuration-fields.js';
import { formatCompact, getLogger, redactSecretText } from '@zhin.js/logger';

const logger = getLogger('adapter');

/**
 * #1250 b111: the platform's reason for a failed identity lookup, for the instance log (the Console
 * answer stays a fixed text). One bounded line. Masked first, then cut (a secret across the cut is
 * not half kept): the given credential values, secret-shaped text (`redactSecretText`: `token=…`,
 * JSON secret fields, Authorization headers, PEM blocks, …), URL query strings and user info.
 */
export function identityFailureReason(cause: unknown, secrets: Iterable<string> = []): string {
  let text = cause instanceof Error ? cause.message || cause.name : String(cause);
  // Longest first, so a value that contains another one is masked whole.
  for (const secret of [...new Set(secrets)].sort((a, b) => b.length - a.length)) {
    if (secret.length >= 4) text = text.split(secret).join('***');
  }
  text = redactSecretText(text);
  text = (text.split(/\r?\n/u).find(line => line.trim()) ?? '').trim()
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/giu, '$1***@')
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^\s?#'"`]*)[?#][^\s'"`]*/giu, '$1?***')
    .replace(/\b(Bearer|Basic|Bot)\s+[^\s,;"']+/giu, '$1 ***');
  if (!text) return 'unknown';
  return text.length > 200 ? `${text.slice(0, 200)}…` : text;
}

/** Shortest configuration string treated as a possible credential when nothing marks it as one. */
const MIN_CONFIG_SECRET_LENGTH = 8;

/**
 * Values to mask in a failure reason (#1250 b111): every string of a probe field (the fields the
 * lookup reads), and every other configuration string of {@link MIN_CONFIG_SECRET_LENGTH} or more
 * characters. A credential typed in the Console is stored in the configuration as plain text (no
 * secret reference), and this layer cannot tell a credential field from another, so all are masked.
 */
function configurationStrings(config: unknown, probeFields: readonly string[], into: Set<string>): void {
  const visit = (value: unknown, path: string, depth: number): void => {
    if (typeof value === 'string') {
      const probe = probeFields.some(field => path === field || path.startsWith(`${field}.`));
      if (value.length >= (probe ? 4 : MIN_CONFIG_SECRET_LENGTH)) into.add(value);
    } else if (value && typeof value === 'object' && depth < 8) {
      for (const [key, item] of Object.entries(value)) visit(item, path ? `${path}.${key}` : key, depth + 1);
    }
  };
  visit(config, '', 0);
}

function normalizeIdentityText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

interface ParsedIdentity {
  readonly raw: string;
  readonly id: string;
  readonly platforms: ReadonlySet<string>;
  readonly structured: boolean;
}

function parseJsonIdentityTuple(raw: string): { platform?: string; id: string } | undefined {
  if (!raw.startsWith('[')) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length < 2) return undefined;
    const last = parsed[parsed.length - 1];
    if (typeof last !== 'string' && typeof last !== 'number') return undefined;
    const id = String(last).trim();
    if (!id) return undefined;
    const platform = typeof parsed[0] === 'string' && parsed[0].trim() ? parsed[0].trim() : undefined;
    return { ...(platform ? { platform } : {}), id };
  } catch {
    return undefined;
  }
}

function parseIdentity(raw: string): ParsedIdentity {
  const tuple = parseJsonIdentityTuple(raw);
  if (tuple) {
    return {
      raw,
      id: tuple.id,
      platforms: tuple.platform ? new Set([tuple.platform]) : new Set(),
      structured: true,
    };
  }
  const colon = raw.indexOf(':');
  if (colon > 0) {
    const prefix = raw.slice(0, colon).trim();
    const rest = raw.slice(colon + 1).trim();
    if (/^[a-z0-9_-]+$/iu.test(prefix) && rest && !rest.startsWith('//')) {
      const nestedTuple = parseJsonIdentityTuple(rest);
      if (nestedTuple) {
        const platforms = new Set([prefix]);
        if (nestedTuple.platform) platforms.add(nestedTuple.platform);
        return { raw, id: nestedTuple.id, platforms, structured: true };
      }
      return { raw, id: rest, platforms: new Set([prefix]), structured: false };
    }
  }
  return { raw, id: raw, platforms: new Set(), structured: false };
}

/**
 * Matches a persisted/verified fallback identity (`platformUserId` or normalized identity) against
 * the platform identity returned by `identifyConfiguration(next, { role: 'next' })`.
 * Supports exact matches and normalized `<platform>:<id>` / `["<platform>", ..., "<id>"]` vs `<id>` matches.
 */
function sameVerifiedIdentity(previousRaw: string, nextRaw: string): boolean {
  const left = parseIdentity(previousRaw);
  const right = parseIdentity(nextRaw);
  if (left.raw === right.raw) return true;
  if (left.structured && right.structured) return false;
  if (left.platforms.size > 0 && right.platforms.size > 0) {
    const sharesPlatform = [...left.platforms].some(platform => right.platforms.has(platform));
    if (!sharesPlatform) return false;
  }
  return left.id === right.id;
}

function logIdentityFailure(
  input: Readonly<{
    previous: EndpointDesiredRecord;
    next: Pick<EndpointDesiredRecord, 'config' | 'secretRefs'>;
    changedFields: readonly string[];
  }>,
  resolvedSecrets: ReadonlySet<string>,
  cause: unknown,
): void {
  const masked = new Set(resolvedSecrets);
  configurationStrings(input.previous.config, input.changedFields, masked);
  configurationStrings(input.next.config, input.changedFields, masked);
  logger.warn(formatCompact({
    op: 'endpoint_identity_verification_failed',
    endpoint: input.previous.endpointId,
    reason: identityFailureReason(cause, masked),
  }));
}

/** The platform's own words for the operator (read by shape: it may use another copy of this package). */
function operatorMessageOf(cause: unknown): string | undefined {
  const text = cause instanceof Error ? (cause as { operatorMessage?: unknown }).operatorMessage : undefined;
  return typeof text === 'string' && text ? text : undefined;
}

/** What the person editing the account can do about each refusal. */
const IDENTITY_TEXT = Object.freeze({
  nextUnreachable: '用新填的信息连不上，没有保存。请检查填写的内容，并确认对方程序正在运行',
  nextUnverifiable: '改成这样后没法确认还是不是同一个账号，没有保存。请新增一个账号，再删除旧的',
  otherAccount: '新填的信息属于另一个平台账号，没有保存。要换号请新增一个账号，再删除旧的',
  previousUnknown: '旧的登录信息已经连不上，没法确认改完还是不是同一个账号，没有保存。请新增一个账号，再删除旧的',
});

/** Read-only verification; callers own CAS admission and account replacement. */
export async function sameConfigurationIdentity<Config>(input: {
  readonly previous: EndpointDesiredRecord;
  readonly next: Pick<EndpointDesiredRecord, 'config' | 'secretRefs'>;
  readonly changedFields: readonly string[];
  readonly signal: AbortSignal;
  readonly secrets?: EndpointSecretResolver;
  /**
   * Optional persisted/verified previous identity (e.g. `platformUserId` or normalized identity)
   * used as a fallback when `identify(previous, { role: 'previous' })` throws or returns `undefined`.
   */
  readonly previousVerifiedIdentity?: string;
  /** Nothing is known about the previous account: accept the change instead of refusing it. */
  readonly acceptUnknownPrevious?: boolean;
  /** Called with `role: 'previous'` for the saved configuration, then `role: 'next'` for the proposed one. */
  readonly identify: (config: Config, signal: AbortSignal, changedFields: readonly string[],
    context: ConfigurationIdentityContext) => Promise<string | undefined>;
}): Promise<boolean> {
  const { signal, changedFields, identify } = input;
  const resolvedSecrets = new Set<string>();
  const resolve = async (record: Pick<EndpointDesiredRecord, 'config' | 'secretRefs'>): Promise<Config> => {
    const config = structuredClone(record.config) as Record<string, unknown>;
    for (const [field, reference] of Object.entries(record.secretRefs ?? {})) {
      if (!input.secrets) throw new AdapterManagementError('unavailable', 'Endpoint secret resolver is unavailable');
      const value = await input.secrets.resolve(reference, { instanceId: input.previous.instanceId, signal });
      if (typeof value === 'string') resolvedSecrets.add(value);
      writeConfigurationPath(config, field, value);
      signal.throwIfAborted();
    }
    return config as Config;
  };
  const fallbackIdentity = normalizeIdentityText(input.previousVerifiedIdentity)
    ?? normalizeIdentityText(input.previous.platformUserId);

  signal.throwIfAborted();
  let previous: string | undefined;
  let previousCause: unknown;
  let hasPreviousFailure = false;
  try {
    // The saved credentials may already be revoked (the reason to rotate): `previous` lets a platform answer offline.
    previous = await identify(await resolve(input.previous), signal, changedFields, { role: 'previous' });
  } catch (cause) {
    signal.throwIfAborted();
    // A platform that knows it cannot verify this change says so itself (#1250 b115): keep its reason.
    // A brand check, not `instanceof`: the platform may have loaded another copy of this package.
    if (AdapterIdentityUnsupportedError.is(cause)) throw cause;
    previousCause = cause;
    hasPreviousFailure = true;
  }
  signal.throwIfAborted();

  const resolveNextIdentity = async (unsupportedMessage: string): Promise<string> => {
    let next: string | undefined;
    try {
      next = await identify(await resolve(input.next), signal, changedFields, { role: 'next' });
    } catch (cause) {
      signal.throwIfAborted();
      if (AdapterIdentityUnsupportedError.is(cause)) throw cause;
      logIdentityFailure(input, resolvedSecrets, cause);
      throw new AdapterManagementError('unavailable', 'Account identity verification failed; configuration was not saved',
        { cause, operatorMessage: operatorMessageOf(cause) ?? IDENTITY_TEXT.nextUnreachable });
    }
    signal.throwIfAborted();
    if (next === undefined) {
      throw new AdapterManagementError('unsupported', unsupportedMessage, { operatorMessage: IDENTITY_TEXT.nextUnverifiable });
    }
    return next;
  };

  if (previous !== undefined) {
    const next = await resolveNextIdentity('Identity cannot be verified; use explicit account replacement');
    return previous === next;
  }

  if (fallbackIdentity !== undefined) {
    const next = await resolveNextIdentity(
      'Identity cannot be verified (if the old credential is already revoked or expired, use explicit account replacement / 替换账号)',
    );
    if (sameVerifiedIdentity(fallbackIdentity, next)) {
      return true;
    }
    if (hasPreviousFailure) {
      logIdentityFailure(input, resolvedSecrets, previousCause);
    }
    throw new AdapterManagementError(
      'unsupported',
      'New credential identity conflicts with the previously verified account identity; use explicit account replacement / 替换账号',
      { operatorMessage: IDENTITY_TEXT.otherAccount, ...(hasPreviousFailure ? { cause: previousCause } : {}) },
    );
  }

  if (input.acceptUnknownPrevious) return true;

  if (hasPreviousFailure) {
    logIdentityFailure(input, resolvedSecrets, previousCause);
    throw new AdapterManagementError(
      'unavailable',
      'Account identity verification failed (if the old credential is already revoked or expired, use explicit account replacement / 替换账号); configuration was not saved',
      { cause: previousCause, operatorMessage: IDENTITY_TEXT.previousUnknown },
    );
  }

  throw new AdapterManagementError(
    'unsupported',
    'Identity cannot be verified (if the old credential is already revoked or expired, use explicit account replacement / 替换账号)',
    { operatorMessage: IDENTITY_TEXT.nextUnverifiable },
  );
}
