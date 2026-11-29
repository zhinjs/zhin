/**
 * Log-line secret masking (#1250 log-masking-never-applied).
 *
 * One rule set for every place that masks log text: the `@zhin.js/logger` transports
 * (`maskSensitive`) and the management gateway, which masks every instance stdout / stderr line
 * before it reaches the in-memory ring buffer, `.zhin/logs/instance.log` and the Console
 * (`gateway.instance.logs`). It lives at the bottom of the dependency graph so the gateway, which
 * must not import IM layers, can use it.
 *
 * Covered forms (key names case-insensitive; snake_case, kebab-case and camelCase all count):
 *
 * - `token=…`, `token: …`, `token = "…"`, `--token=…`
 * - JSON / JS object keys: `{"token":"…"}`, `{\"appSecret\":\"…\"}`, `{ password: '…' }`
 * - URL query parameters: `?access_token=…`, `&key=…`, `&sign=…`
 * - `Authorization: Bearer|Basic|Token|Digest …` (the scheme is kept), and a bare `Bearer …`
 *
 * `key` only counts as a whole key name (`key=…`) or in a compound such as `apiKey` / `api_key` /
 * `X-Api-Key` / `appKey` / `secret_key`; words like `monkey`, `primaryKey` or `cacheKey` are left
 * alone, as are counters such as `max_tokens` / `tokenCount`.
 *
 * Performance: lines are scanned once, left to right. The key regex has bounded quantifiers only
 * and the value is read by a plain character loop capped at {@link MAX_VALUE_LENGTH}, so the cost
 * is linear in the line length (no catastrophic backtracking).
 */

/** What a masked value is replaced with. */
export const LOG_MASK = '[redacted]';

/** Values longer than this are masked in pieces (each piece is still masked). */
const MAX_VALUE_LENGTH = 4096;

/** Words that make a key name secret wherever they appear in it (`access_token`, `appSecret`). */
const SECRET_WORDS = new Set([
  'token', 'secret', 'password', 'passwd', 'pwd', 'passphrase', 'credential', 'credentials', 'cookie', 'authorization',
]);

/** Whole key names (after removing `_` / `-` and lower-casing) that are secret on their own. */
const SECRET_NAMES = new Set([
  'key', 'auth', 'sign', 'signature', 'sessionid', 'sessid', 'sid',
  'apikey', 'appkey', 'accesskey', 'secretkey', 'privatekey', 'clientkey', 'signkey', 'signingkey',
  'encryptionkey', 'masterkey', 'authkey', 'licensekey', 'subscriptionkey',
]);

/** A `key` word is secret after one of these words (`api_key`, `X-Api-Key`, `appKey`). */
const KEY_PREFIX_WORDS = new Set([
  'api', 'app', 'access', 'secret', 'private', 'client', 'sign', 'signing', 'encryption', 'master', 'auth',
  'license', 'subscription', 'session',
]);

/** A key ending in one of these words names metadata about a secret, not the secret itself. */
const METADATA_WORDS = new Set([
  'count', 'counts', 'type', 'types', 'length', 'len', 'limit', 'limits', 'max', 'min', 'size', 'ttl',
  'expires', 'expiry', 'expire', 'expiration', 'expired', 'usage', 'budget', 'file', 'path', 'url', 'uri',
  'env', 'name', 'names', 'mode', 'enabled', 'required', 'set', 'present', 'source', 'header', 'field', 'hint',
]);

/** Values that carry no secret (`token: null`, `password: false`). */
const EMPTY_VALUES = new Set(['null', 'undefined', 'true', 'false', 'none', 'nil', '']);

/** Authorization schemes kept in front of the masked credential. */
const AUTH_SCHEME = /^(bearer|basic|token|digest)(\s+)/i;

const ANSI = '(?:\\x1b\\[[0-9;]{0,16}m){0,4}';

/**
 * `name<sep>`: an identifier (optionally quoted, optionally with a JSON-escaped quote) followed by
 * `:` or `=`. The name may not continue a longer identifier; ANSI colour codes may sit around it.
 */
const KEY_SEPARATOR = new RegExp(
  `(?:(?<![A-Za-z0-9_])|(?<=\\x1b\\[[0-9;]{0,16}m))(\\\\?["']|)([A-Za-z][A-Za-z0-9_-]{0,63})${ANSI}\\1${ANSI}[ \\t]{0,8}([:=])[ \\t]{0,8}${ANSI}`,
  'g',
);

/** Bare `Bearer <credential>` outside a key/value pair. */
const BARE_BEARER = /\b(bearer)(\s{1,8})(?!\[redacted\])([A-Za-z0-9._~+/=-]{8,4096})/gi;

/** Characters that end an unquoted value. */
const BARE_STOP = new Set([' ', '\t', '\r', '\n', ',', ';', '&', '"', "'", '}', ']', ')', '<', '>', '|', '#', '\\', '\x1b', '`']);

/** Splits `appSecret` / `ACCESS_TOKEN` / `x-api-key` / `APIKey` into lower-case words. */
function keyWords(name: string): string[] {
  const words: string[] = [];
  for (const part of name.split(/[_-]+/u)) {
    if (!part) continue;
    const pieces = part.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/gu) ?? [part];
    for (const piece of pieces) words.push(piece.toLowerCase());
  }
  return words;
}

/** Whether a key name marks its value as a secret (see the module comment for the rules). */
export function isSensitiveLogKey(name: string): boolean {
  const words = keyWords(name);
  if (words.length === 0) return false;
  if (METADATA_WORDS.has(words[words.length - 1]!) && words.length > 1) return false;
  if (SECRET_NAMES.has(words.join(''))) return true;
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index]!;
    if (SECRET_WORDS.has(word)) return true;
    if (word === 'key' && index > 0 && KEY_PREFIX_WORDS.has(words[index - 1]!)) return true;
  }
  // One lower-case word such as `accesstoken` / `appsecret` / `dbpassword`.
  if (words.length === 1) {
    const word = words[0]!;
    for (const secret of SECRET_WORDS) if (word.length > secret.length && word.endsWith(secret)) return true;
  }
  return false;
}

/** Skips ANSI colour codes at `index`. */
function skipAnsi(text: string, index: number): number {
  let cursor = index;
  for (let guard = 0; guard < 4 && text.charCodeAt(cursor) === 0x1b && text[cursor + 1] === '['; guard += 1) {
    let end = cursor + 2;
    while (end < text.length && end - cursor < 20 && /[0-9;]/u.test(text[end]!)) end += 1;
    if (text[end] !== 'm') break;
    cursor = end + 1;
  }
  return cursor;
}

/** End index (exclusive) of an unquoted value starting at `start`. */
function bareEnd(text: string, start: number): number {
  let end = start;
  const limit = Math.min(text.length, start + MAX_VALUE_LENGTH);
  while (end < limit && !BARE_STOP.has(text[end]!)) end += 1;
  return end;
}

/** End index (exclusive) of the rest of the line starting at `start`, trailing quotes and spaces excluded. */
function lineEnd(text: string, start: number): number {
  let end = Math.min(text.length, start + MAX_VALUE_LENGTH);
  const newline = text.indexOf('\n', start);
  if (newline >= 0 && newline < end) end = newline;
  while (end > start && /[\s"'\r]/u.test(text[end - 1]!)) end -= 1;
  return end;
}

interface ValueSpan {
  /** Start of the secret part (after any quote and kept auth scheme). */
  readonly start: number;
  /** End of the secret part (before any closing quote). */
  readonly end: number;
  /** Where scanning resumes. */
  readonly resume: number;
}

/** Locates the value that follows a sensitive key's separator. */
function valueSpan(text: string, at: number, wholeLine: boolean): ValueSpan | undefined {
  const start = skipAnsi(text, at);
  if (start >= text.length) return undefined;
  // Already masked (the logger transport and the gateway may both mask one line).
  if (text.startsWith(LOG_MASK, start)) return undefined;
  const first = text[start]!;
  // JSON-escaped string inside a string: `\"token\":\"…\"`.
  if (first === '\\' && text[start + 1] === '"') {
    const close = text.indexOf('\\"', start + 2);
    const end = close < 0 || close - start > MAX_VALUE_LENGTH ? bareEnd(text, start + 2) : close;
    return { start: start + 2, end, resume: close < 0 ? end : end + 2 };
  }
  if (first === '"' || first === "'") {
    const limit = Math.min(text.length, start + 1 + MAX_VALUE_LENGTH);
    let end = start + 1;
    while (end < limit && text[end] !== first) end += text[end] === '\\' ? 2 : 1;
    if (end < limit && text[end] === first) return { start: start + 1, end, resume: end + 1 };
    const bare = bareEnd(text, start + 1);
    return { start: start + 1, end: bare, resume: bare };
  }
  // `Cookie: a=1; b=2` — every pair is secret, so mask to the end of the line.
  const end = wholeLine ? lineEnd(text, start) : bareEnd(text, start);
  return { start, end, resume: end };
}

/** Pushes the text before a value and the mask, keeping an Authorization scheme; returns the new cursor. */
function maskSpan(parts: string[], text: string, span: ValueSpan, cursor: number): { cursor: number; resume: number } {
  let { start, end } = span;
  let resume = span.resume;
  let value = text.slice(start, end);
  const scheme = AUTH_SCHEME.exec(value);
  if (scheme) {
    start += scheme[0].length;
    value = value.slice(scheme[0].length);
  } else if (/^(bearer|basic|token|digest)$/iu.test(value) && /^[ \t]/u.test(text[end] ?? '')) {
    // Unquoted `Authorization: Bearer abc` — the bare value stopped at the space after the scheme.
    let next = end;
    while (next < text.length && next - end < 8 && (text[next] === ' ' || text[next] === '\t')) next += 1;
    start = next;
    end = bareEnd(text, next);
    resume = end;
    value = text.slice(start, end);
  }
  if (EMPTY_VALUES.has(value.toLowerCase()) || value === LOG_MASK || /^\*+$/u.test(value)) {
    return { cursor, resume };
  }
  parts.push(text.slice(cursor, start), LOG_MASK);
  return { cursor: end, resume };
}

/**
 * Masks secrets in one log line (or any log text). Text without secrets comes back unchanged
 * (the same string). Safe for long lines and high volume: linear time, no catastrophic
 * backtracking.
 */
export function maskLogSecrets(text: string): string {
  if (typeof text !== 'string' || text.length === 0) return text;
  const hasSeparator = text.includes('=') || text.includes(':');
  let result = text;
  if (hasSeparator) {
    const parts: string[] = [];
    let cursor = 0;
    // Synchronous and non-reentrant, so the shared global regex is safe to reuse.
    const pattern = KEY_SEPARATOR;
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      const afterSeparator = match.index + match[0].length;
      if (!isSensitiveLogKey(match[2]!)) {
        // Rescan from the separator so `url=https://h/?token=…` still finds the inner key.
        pattern.lastIndex = afterSeparator;
        continue;
      }
      const span = valueSpan(text, afterSeparator, /cookie/iu.test(match[2]!));
      if (!span || span.end <= span.start) {
        pattern.lastIndex = afterSeparator;
        continue;
      }
      const masked = maskSpan(parts, text, span, cursor);
      cursor = masked.cursor;
      pattern.lastIndex = Math.max(afterSeparator, masked.resume);
    }
    if (parts.length > 0) {
      parts.push(text.slice(cursor));
      result = parts.join('');
    }
  }
  if (/bearer/iu.test(result)) {
    result = result.replace(BARE_BEARER, (_match, scheme: string, space: string) => `${scheme}${space}${LOG_MASK}`);
  }
  return result;
}
