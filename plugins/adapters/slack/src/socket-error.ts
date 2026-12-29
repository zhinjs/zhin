/** The token itself is wrong, revoked or expired: only new credentials help. */
const CREDENTIAL_API_ERRORS = [
  'invalid_auth',
  'not_authed',
  'token_revoked',
  'token_expired',
  'account_inactive',
  'not_allowed_token_type',
];

/** SDK can reject start() with undefined; never pass raw URL-bearing SDK errors to logs. */
const AUTH_API_ERRORS = new Set([
  ...CREDENTIAL_API_ERRORS,
  'missing_scope',
  'ekm_access_denied',
  'team_access_not_granted',
  'invalid_refresh_token',
  'org_login_required',
]);

const SAFE_NETWORK_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'CERT_HAS_EXPIRED',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'ERR_SOCKET_CLOSED',
  'UND_ERR_CONNECT_TIMEOUT',
]);

const SAFE_SDK_CODES = new Set([
  'slack_webapi_request_error',
  'slack_webapi_rate_limited_error',
  'slack_webapi_http_error',
  'slack_socket_mode_no_reply_received_error',
  'slack_socket_mode_websocket_error',
]);

const SAFE_API_ERROR_RE = /^[a-z0-9_]{1,64}$/iu;
const API_ERROR_MESSAGE_RE = /An API error occurred:\s*([a-z0-9_]{1,64})\b/iu;

interface SlackErrorLike {
  readonly message?: unknown;
  readonly code?: unknown;
  readonly status?: unknown;
  readonly statusCode?: unknown;
  readonly data?: { readonly error?: unknown };
  readonly original?: unknown;
  readonly cause?: unknown;
}

const MAX_CAUSE_DEPTH = 6;

/** The errors wrapped by the SDK (`original`) and by `fetch` (`cause`), innermost first. */
function errorChain(value: unknown): SlackErrorLike[] {
  const chain: SlackErrorLike[] = [];
  let current = value;
  while (current && typeof current === 'object' && chain.length < MAX_CAUSE_DEPTH) {
    const error = current as SlackErrorLike;
    if (chain.includes(error)) break;
    chain.unshift(error);
    current = error.original ?? error.cause;
  }
  return chain;
}

function extractSafeApiError(chain: readonly SlackErrorLike[]): string | undefined {
  for (const { data } of chain) {
    const candidate = data?.error;
    if (typeof candidate === 'string' && SAFE_API_ERROR_RE.test(candidate.trim())) {
      return candidate.trim().toLowerCase();
    }
  }
  for (const { message } of chain) {
    if (typeof message !== 'string') continue;
    const match = API_ERROR_MESSAGE_RE.exec(message);
    if (match?.[1]) return match[1].toLowerCase();
  }
  return undefined;
}

function extractHttpStatus(chain: readonly SlackErrorLike[]): number | undefined {
  for (const { statusCode, status } of chain) {
    for (const candidate of [statusCode, status]) {
      if (typeof candidate === 'number' && Number.isInteger(candidate) && candidate >= 100 && candidate <= 599) {
        return candidate;
      }
    }
  }
  return undefined;
}

/**
 * `auth.test` refused the Bot Token: an error the Runtime classifies as `auth`, so the Console asks for new
 * credentials. Anything else (network, rate limit, a workspace being migrated) keeps its own evidence.
 */
export function slackBotTokenError(error: unknown): unknown {
  const apiError = extractSafeApiError(errorChain(error));
  if (!apiError || !CREDENTIAL_API_ERRORS.includes(apiError)) return error;
  return Object.assign(new Error(`Slack Bot Token auth failed (${apiError}): verify Bot Token (401)`), { code: apiError });
}

export function slackSocketConnectionError(value: unknown): Error {
  const proxyReason = 'Slack Stream proxy gateway identity changed; update fixed upstream before retrying';
  const chain = errorChain(value);
  if (chain.some(({ message }) => message === proxyReason)) {
    return new Error('Slack Socket Mode gateway identity changed; fault proxy refused the connection');
  }

  const apiError = extractSafeApiError(chain);
  if (apiError) {
    if (AUTH_API_ERRORS.has(apiError)) {
      return new Error(`Slack Socket Mode auth failed (${apiError}): verify Bot Token / App-Level Token (401)`);
    }
    return new Error(`Slack Socket Mode API error (${apiError})`);
  }

  const httpStatus = extractHttpStatus(chain);
  if (httpStatus === 401 || httpStatus === 403) {
    return new Error(`Slack Socket Mode auth failed (HTTP ${httpStatus}): verify token`);
  }
  if (httpStatus === 429) {
    return new Error('Slack Socket Mode rate limited (HTTP 429)');
  }

  const code = chain.map((error) => error.code).find((candidate): candidate is string =>
    typeof candidate === 'string' && (SAFE_NETWORK_CODES.has(candidate) || SAFE_SDK_CODES.has(candidate)));
  if (code) {
    return new Error(`Slack Socket Mode connection failed (${code})`);
  }

  return new Error('Slack Socket Mode connection failed; SDK did not confirm a connection');
}
