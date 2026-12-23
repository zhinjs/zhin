/**
 * Log-line secret masking (#1250 log-masking-never-applied).
 *
 * One rule set for every place that masks log text: the `@zhin.js/logger` transports
 * (`maskSensitive`) and the management gateway, which masks every instance stdout / stderr line
 * before it reaches the in-memory ring buffer, `.zhin/logs/instance.log` and the Console
 * (`gateway.instance.logs`). It lives at the bottom of the dependency graph so the gateway, which
 * must not import IM layers, can use it. The key-independent shapes (URL userinfo, JWT, vendor
 * tokens, PEM blocks, Telegram paths) are the same patterns `redactSecretText` uses
 * (`SECRET_SHAPE_PATTERNS` / `maskPemBlocks` in `secret-text.ts`).
 *
 * Covered forms (key names case-insensitive; snake_case, kebab-case, camelCase and a leading `_`
 * all count; Chinese key words `密码` / `口令` / `令牌` / `密钥` / `秘钥` / `私钥` / `验证码` too):
 *
 * - `token=…`, `token: …`, `token：…`, `token = "…"`, `--token=…`, `//registry/:_authToken=…`
 * - command-line flags with a space: `--token …`, `--app-secret "…"` (not `--no-token`, `--token <t>`
 *   or prose such as `use --token to …`)
 * - JSON / JS object keys: `{"token":"…"}`, `{\"appSecret\":\"…\"}`, `{ password: '…' }`; an
 *   object or array value (`"credentials": {…}`) is replaced as a whole
 * - a key/value pair alone on its line (`db_password: my secret pass`, `export APP_SECRET = a b`,
 *   `- password: p@ss#1`): the value runs to the end of the line
 * - a value that goes on after its line (an object / array or a quote still open at the line end, a
 *   YAML block scalar `password: |`, a bare `credentials:` on its own line, a `'…' +` string): every
 *   following line indented deeper than the key is replaced, its indentation kept
 * - URL query parameters: `?access_token=…`, `&key=…`, `&sign=…`
 * - `Authorization: Bearer|Basic|Token|Digest …` (the scheme is kept), and a bare `Bearer …`
 * - URL userinfo, JWT, `sk-…` / `ghp_…` / `AKIA…` / `AIza…` / `npm_…`, PEM blocks, `/bot<id>:<token>`
 *
 * `key` only counts as a whole key name (`key=…`) or in a compound such as `apiKey` / `api_key` /
 * `X-Api-Key` / `appKey` / `secret_key` / `EncodingAESKey` / `encrypt_key`; words like `monkey`, `primaryKey` or `cacheKey` are left
 * alone, as are counters and metadata such as `max_tokens` / `tokenCount` / `token_type` /
 * `secretName`.
 *
 * Masking is idempotent: `maskLogSecrets(maskLogSecrets(x)) === maskLogSecrets(x)`, so a line the
 * logger transport already masked passes the gateway unchanged.
 *
 * Performance: lines are scanned once, left to right. The key regex has bounded quantifiers only
 * and every value is read by a plain character loop; scanning resumes after the end of each value
 * read, so the cost is linear in the line length (no catastrophic backtracking).
 */
import { maskSecretShapes } from './secret-text.js';

/** What a masked value is replaced with. */
export const LOG_MASK = '[redacted]';

/**
 * Values have no length cap: a bare or quoted value of any length is masked up to its terminator
 * (or the end of the line when the terminator is missing), so a long value never leaks its tail.
 * Only an object / array value is bounded: one that does not close within this many characters
 * is masked to the end of the line.
 */
const MAX_STRUCTURE_LENGTH = 4096;

/** Words that make a key name secret wherever they appear in it (`access_token`, `appSecret`). */
const SECRET_WORDS = new Set([
  'token', 'secret', 'password', 'passwd', 'pwd', 'pass', 'passphrase', 'credential', 'credentials', 'cookie',
  'cookies', 'authorization',
]);

/** Secret words that also count at the end of one lower-case word (`dbpassword`); not `pass` (`bypass`). */
const SUFFIX_WORDS = ['token', 'secret', 'password', 'passwd', 'passphrase', 'credential', 'credentials', 'cookie', 'cookies', 'authorization'];

/** Whole key names (after removing `_` / `-` and lower-casing) that are secret on their own. */
const SECRET_NAMES = new Set([
  'key', 'auth', 'sign', 'signature', 'sessionid', 'sessid', 'sid',
  'apikey', 'appkey', 'accesskey', 'secretkey', 'privatekey', 'clientkey', 'signkey', 'signingkey',
  'encryptionkey', 'encryptkey', 'aeskey', 'encodingaeskey', 'masterkey', 'authkey', 'licensekey', 'subscriptionkey',
]);

/** A `key` word is secret after one of these words (`api_key`, `X-Api-Key`, `appKey`). */
const KEY_PREFIX_WORDS = new Set([
  'api', 'app', 'access', 'secret', 'private', 'client', 'sign', 'signing', 'encryption', 'encrypt', 'aes', 'master', 'auth',
  'license', 'subscription', 'session',
]);

/** A key ending in one of these words names metadata about a secret, not the secret itself. */
const METADATA_WORDS = new Set([
  'count', 'counts', 'type', 'types', 'length', 'len', 'limit', 'limits', 'max', 'min', 'size', 'ttl',
  'expires', 'expiry', 'expire', 'expiration', 'expired', 'usage', 'budget', 'file', 'path', 'url', 'uri',
  'env', 'name', 'names', 'mode', 'enabled', 'required', 'set', 'present', 'source', 'header', 'field', 'hint',
  'rate', 'status', 'state', 'kind', 'format',
]);

/** Chinese key words; a Chinese key ending in one of them is secret (`数据库密码`). */
const CJK_SECRET_WORDS = ['密码', '口令', '令牌', '密钥', '秘钥', '私钥', '验证码'];

/** Values that carry no secret (`token: null`, `password: false`). */
const EMPTY_VALUES = new Set(['null', 'undefined', 'true', 'false', 'none', 'nil', '']);

/** Authorization schemes kept in front of the masked credential. */
const AUTH_SCHEME = /^(bearer|basic|token|digest)([ \t]+)/i;

const ANSI = '(?:\\x1b\\[[0-9;]{0,16}m){0,4}';
const CJK = '\\u4e00-\\u9fff';

/**
 * `name<sep>`: an identifier (optionally quoted, optionally with a JSON-escaped quote; up to four
 * leading `_`) or a run of Chinese characters, followed by `:`, `=` or a full-width `：`. The name
 * may not continue a longer identifier or a path segment (`/srv/token:12`); ANSI colour codes may
 * sit around it.
 */
const KEY_SEPARATOR = new RegExp(
  `(?:(?<![A-Za-z0-9_/${CJK}])|(?<=\\x1b\\[[0-9;]{0,16}m))(\\\\?["']|)(_{0,4}[A-Za-z][A-Za-z0-9_-]{0,63}|[${CJK}]{1,16})${ANSI}\\1${ANSI}[ \\t]{0,8}([:=\\uff1a])[ \\t]{0,8}${ANSI}`,
  'g',
);

/** `--name value`; `--no-…` switches take no value. */
const FLAG_SEPARATOR = /(?<![A-Za-z0-9_-])--(?!no-)([A-Za-z][A-Za-z0-9_-]{0,63})[ \t]{1,8}(?=[^\s\u0080-\uffff])/g;

/** What follows a flag that is not its value: another flag, a placeholder, or prose (`--token is …`). */
const FLAG_NO_VALUE = /[-<[{(|]|(?:a|an|and|are|as|at|before|but|by|can|cannot|did|does|flag|flags|for|from|has|if|in|instead|into|is|it|must|not|on|option|options|or|argument|parameter|required|requires|should|so|the|then|to|value|via|all|through|was|were|when|which|will|with|without)(?![A-Za-z0-9_.~+/=@#$%^&*!-]|[:,;][^\s])/iy;

/** A YAML block scalar indicator ending the line (`password: |`, `>-`, `!!binary |`, `| # comment`). */
const BLOCK_SCALAR = /(?:[!&][^\s]{0,40}[ \t]{1,8})?[|>][0-9+-]{0,2}[ \t]{0,8}(?:#[^\r\n]{0,200})?(?=[\r\n]|$)/y;

/** What `util.inspect` prints in front of an object: `Creds {`, `Map(2) {`, `<ref *1> {`, `[Object: null prototype] {`. */
const INSPECT_PREFIX = /(?:<ref \*\d{1,6}> (?=[{[])|(?:<ref \*\d{1,6}> )?(?:[A-Za-z_$][\w$]{0,63} (?:\[[^\]\r\n]{1,60}\] )?(?=\{)|(?:[A-Za-z_$][\w$]{0,63})?(?:\(\d{1,9}\) ?)?\[[^\]\r\n]{1,80}\] (?=[{[])|[A-Za-z_$][\w$]{0,63}\(\d{1,9}\) (?=[{[])))/y;

/**
 * Bare `Bearer <credential>` outside a key/value pair. The credential has no `=` except base64
 * padding, and must be followed by whitespace, a closing quote / bracket / comma or the end of the
 * text, so `Bearer access_token=…` / `Bearer realm=api` do not match; {@link isBearerCredential}
 * then rejects plain words (`Use Bearer authentication`).
 */
const BARE_BEARER = /\b(bearer)([ \t]{1,8})([A-Za-z0-9._~+/-]+=*)(?=[\s"'`,;)\]}]|$)/gi;

/** A credential after a bare `Bearer`: 16+ characters, or 8+ with a digit or symbol; not `identifier=`. */
function isBearerCredential(value: string): boolean {
  if (/^[A-Za-z_][A-Za-z_-]*=$/u.test(value)) return false;
  const core = value.replace(/=+$/u, '');
  if (core.length >= 16) return true;
  return core.length >= 8 && /[0-9._~+/=-]/u.test(value);
}

const isUpper = (code: number): boolean => code >= 65 && code <= 90;
const isLower = (code: number): boolean => code >= 97 && code <= 122;
const isDigit = (code: number): boolean => code >= 48 && code <= 57;

/**
 * Splits one `_` / `-`-free part into case words: an upper-case run not followed by a lower-case
 * letter (`API` in `APIKey`), an optional capital plus a lower-case run (`Key`), or a digit run;
 * other characters separate words. A single linear scan, equivalent to
 * `/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g` but without its quadratic backtracking on long upper-case
 * runs (`isSensitiveLogKey` is public and may get any string).
 */
function caseWords(part: string): string[] {
  const pieces: string[] = [];
  const length = part.length;
  let index = 0;
  while (index < length) {
    const code = part.charCodeAt(index);
    if (isUpper(code)) {
      let end = index;
      while (end < length && isUpper(part.charCodeAt(end))) end += 1;
      if (end < length && isLower(part.charCodeAt(end))) {
        if (end - index >= 2) {
          // `APIKey`: the run minus its last capital, which starts the next word.
          pieces.push(part.slice(index, end - 1));
          index = end - 1;
          continue;
        }
        let lower = end;
        while (lower < length && isLower(part.charCodeAt(lower))) lower += 1;
        pieces.push(part.slice(index, lower));
        index = lower;
        continue;
      }
      pieces.push(part.slice(index, end));
      index = end;
    } else if (isLower(code)) {
      let end = index;
      while (end < length && isLower(part.charCodeAt(end))) end += 1;
      pieces.push(part.slice(index, end));
      index = end;
    } else if (isDigit(code)) {
      let end = index;
      while (end < length && isDigit(part.charCodeAt(end))) end += 1;
      pieces.push(part.slice(index, end));
      index = end;
    } else {
      index += 1;
    }
  }
  return pieces;
}

/** Splits `appSecret` / `ACCESS_TOKEN` / `x-api-key` / `APIKey` into lower-case words. @internal exported for tests */
export function keyWords(name: string): string[] {
  const words: string[] = [];
  for (const part of name.split(/[_-]+/u)) {
    if (!part) continue;
    const found = caseWords(part);
    const pieces = found.length > 0 ? found : [part];
    for (const piece of pieces) words.push(piece.toLowerCase());
  }
  return words;
}

/** Whether a key name marks its value as a secret (see the module comment for the rules). */
export function isSensitiveLogKey(name: string): boolean {
  if (/^[一-鿿]+$/u.test(name)) return CJK_SECRET_WORDS.some((word) => name.endsWith(word));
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
    for (const secret of SUFFIX_WORDS) if (word.length > secret.length && word.endsWith(secret)) return true;
  }
  return false;
}

function isSpace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d || code === 0x0b || code === 0x0c
    || code === 0xa0 || code === 0x3000;
}

function isWordChar(char: string | undefined): boolean {
  return char !== undefined && /[A-Za-z0-9]/u.test(char);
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

/**
 * How a bare value ends: in a URL query, as an ordinary `k=v`, (alone on its line) at the line end
 * unless another pair follows, or (`Cookie:` headers, where every pair is secret) at the line end.
 */
type BareMode = 'query' | 'plain' | 'line' | 'rest';

/** Another `key=` / `key: ` pair after a `,` or whitespace ends an own-line value (`token: null, password: false`). */
const NEXT_PAIR = /[, \t][ \t]{0,8}["']?[A-Za-z_][A-Za-z0-9_-]{0,63}["']?[ \t]{0,8}(?:=|[:\uff1a](?=[ \t]))/y;

/**
 * End index (exclusive) of an unquoted value starting at `start`.
 *
 * - `query` (`?k=v` / `&k=v`): stops at whitespace, quotes, `&`, `#`, `;`, `,`, `}`, `]`.
 * - `plain`: stops at whitespace, `,`, `}`, `]`, an ANSI escape, a closing quote (one not followed
 *   by a letter or digit, so `it's` stays one value) and a JSON-escaped quote (`\"`).
 * - `line`: runs to the end of the line, except before another pair on the line (`, next_key: …`,
 *   ` next_key=…`).
 * - `rest`: runs to the end of the line.
 */
function bareEnd(text: string, start: number, mode: BareMode): number {
  let end = start;
  const length = text.length;
  while (end < length) {
    const char = text[end]!;
    const code = text.charCodeAt(end);
    if (code === 0x0a || code === 0x0d) break;
    if (mode === 'line' || mode === 'rest') {
      if (mode === 'line' && (char === ',' || char === ' ' || char === '\t')) {
        NEXT_PAIR.lastIndex = end;
        if (NEXT_PAIR.test(text)) break;
      }
      end += 1;
      continue;
    }
    if (isSpace(code) || char === ',' || char === '}' || char === ']' || code === 0x1b) break;
    if (char === '\\' && (text[end + 1] === '"' || text[end + 1] === "'")) break;
    if (char === '"' || char === "'" || char === '`') {
      if (mode === 'query' || !isWordChar(text[end + 1])) break;
    }
    if (mode === 'query' && (char === '&' || char === '#' || char === ';')) break;
    end += 1;
  }
  return end;
}

/** Trims trailing whitespace, quotes and ANSI colour codes off a value ending at `end`. */
function trimValueEnd(text: string, start: number, end: number): number {
  let cursor = end;
  for (;;) {
    while (cursor > start && (isSpace(text.charCodeAt(cursor - 1)) || text[cursor - 1] === '"' || text[cursor - 1] === "'")) cursor -= 1;
    if (cursor > start && text[cursor - 1] === 'm') {
      let back = cursor - 2;
      while (back > start && cursor - back < 20 && /[0-9;]/u.test(text[back]!)) back -= 1;
      if (back - 1 >= start && text[back] === '[' && text.charCodeAt(back - 1) === 0x1b) {
        cursor = back - 1;
        continue;
      }
    }
    return cursor;
  }
}

/** End index (exclusive) of the line containing `start` (a scan, so the caller resumes there). */
function lineEndFrom(text: string, start: number): number {
  let end = start;
  while (end < text.length && text.charCodeAt(end) !== 0x0a && text.charCodeAt(end) !== 0x0d) end += 1;
  return end;
}

interface ValueSpan {
  /** Start of the secret part (after any quote and kept auth scheme). */
  readonly start: number;
  /** End of the secret part (before any closing quote). */
  readonly end: number;
  /** Where scanning resumes. */
  readonly resume: number;
  /** The value is not finished at the end of its line. */
  readonly open?: boolean;
}

/** A quoted value: up to the closing quote, or (unterminated) to the end of the line. */
function quotedSpan(text: string, contentStart: number, quote: string, escaped: boolean): ValueSpan {
  let end = contentStart;
  while (end < text.length) {
    const char = text[end]!;
    const code = text.charCodeAt(end);
    if (code === 0x0a || code === 0x0d) break;
    if (escaped) {
      if (char === '\\' && text[end + 1] === quote) return { start: contentStart, end, resume: end + 2 };
      end += 1;
      continue;
    }
    if (char === '\\') {
      end += 2;
      continue;
    }
    if (char === quote) return { start: contentStart, end, resume: end + 1 };
    end += 1;
  }
  end = Math.min(end, text.length);
  // `message: 'bad password:',` — the quote after the colon closes a string, nothing goes on.
  // Nor after an already masked value.
  const closing = text.startsWith(LOG_MASK, contentStart) || /^[ \t]*(?:[,;)}\]+]|$)/u.test(text.slice(contentStart, Math.min(end, contentStart + 16)));
  return { start: contentStart, end: trimValueEnd(text, contentStart, end), resume: end, open: !closing };
}

/**
 * An object / array value (`{…}` / `[…]`), bracket-matched with strings skipped. Returns the whole
 * structure; one that does not close within {@link MAX_STRUCTURE_LENGTH} characters on its line is
 * masked to the end of the line and reported `open`, so the lines of a multi-line literal are masked
 * too. An opening bracket with nothing after it on the line stays: its span is empty.
 */
function structureSpan(text: string, start: number): ValueSpan {
  const stack: string[] = [];
  let index = start;
  let quote = '';
  while (index < text.length && index - start <= MAX_STRUCTURE_LENGTH) {
    const char = text[index]!;
    const code = text.charCodeAt(index);
    if (code === 0x0a || code === 0x0d) break;
    if (quote) {
      if (char === '\\') index += 1;
      else if (char === quote) quote = '';
    } else if (char === '"' || char === "'" || char === '`') {
      quote = char;
    } else if (char === '{' || char === '[') {
      stack.push(char === '{' ? '}' : ']');
    } else if (char === '}' || char === ']') {
      if (stack.pop() !== char) break;
      if (stack.length === 0) return { start, end: index + 1, resume: index + 1 };
    }
    index += 1;
  }
  const end = lineEndFrom(text, index);
  if (text.slice(start + 1, end).trim() === '') return { start, end: start, resume: end, open: true };
  return { start, end: trimValueEnd(text, start, end), resume: end, open: true };
}

/** Skips `,`, closing brackets and blanks. */
function skipClosers(text: string, index: number): number {
  let cursor = index;
  while (cursor < text.length && ' \t,)}]'.includes(text[cursor]!)) cursor += 1;
  return cursor;
}

/** Locates the value that follows a sensitive key's separator. */
function valueSpan(text: string, at: number, mode: BareMode): ValueSpan | undefined {
  const start = skipAnsi(text, at);
  if (start >= text.length) return { start, end: start, resume: start };
  // Already masked (the logger transport and the gateway may both mask one line).
  if (text.startsWith(LOG_MASK, start)) return undefined;
  const first = text[start]!;
  // JSON-escaped string inside a string: `\"token\":\"…\"`.
  if (first === '\\' && (text[start + 1] === '"' || text[start + 1] === "'")) {
    return quotedSpan(text, start + 2, text[start + 1]!, true);
  }
  if (first === '"' || first === "'" || first === '`') return quotedSpan(text, start + 1, first, false);
  if (mode !== 'query') {
    if (matchesAt(BLOCK_SCALAR, text, start) > 0) {
      const lineEnd = lineEndFrom(text, start);
      return { start, end: trimValueEnd(text, start, lineEnd), resume: lineEnd, open: true };
    }
    const prefix = matchesAt(INSPECT_PREFIX, text, start);
    if (prefix > 0) {
      const inner = structureSpan(text, start + prefix);
      // The prefix is masked too: `password: hunter2 {` looks the same.
      let end = inner.end > inner.start ? inner.end : trimValueEnd(text, start, start + prefix);
      let resume = inner.resume;
      if (!inner.open && (mode === 'line' || mode === 'rest') && !isLineEnd(text, skipClosers(text, resume))) {
        // `PASSWORD=abc {x} rest`: not an object, the value runs on as usual.
        resume = bareEnd(text, resume, mode);
        end = trimValueEnd(text, start, resume);
      }
      return { start, end, resume, open: inner.open };
    }
    if (first === '{' || first === '[') return structureSpan(text, start);
  }
  const raw = bareEnd(text, start, mode);
  const end = mode === 'line' || mode === 'rest' ? trimValueEnd(text, start, raw) : raw;
  return { start, end, resume: raw };
}

/** Pushes the text before a value and the mask, keeping an Authorization scheme; returns the new cursor. */
function maskSpan(parts: string[], text: string, span: ValueSpan, cursor: number, mode: BareMode): { cursor: number; resume: number } {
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
    end = bareEnd(text, next, mode);
    resume = end;
    value = text.slice(start, end);
  }
  if (EMPTY_VALUES.has(value.toLowerCase()) || text.startsWith(LOG_MASK, start) || /^\*+$/u.test(value)) {
    return { cursor, resume };
  }
  parts.push(text.slice(cursor, start), LOG_MASK);
  return { cursor: end, resume };
}

/** Whether only indentation, a YAML `- ` or `export ` precede `index` on its line. */
function startsOwnLine(text: string, index: number): boolean {
  const from = Math.max(0, index - 80);
  const window = text.slice(from, index);
  const newline = Math.max(window.lastIndexOf('\n'), window.lastIndexOf('\r'));
  if (newline < 0 && from > 0) return false;
  return /^[ \t]*(?:-[ \t]+)?(?:export[ \t]+)?$/u.test(window.slice(newline + 1));
}

/** Start of the text of the line at `lineStart`: after a leading colour code and the indentation. */
function indentEnd(text: string, lineStart: number): number {
  let index = skipAnsi(text, lineStart);
  while (text[index] === ' ' || text[index] === '\t') index += 1;
  return index;
}

function indentWidth(text: string, lineStart: number): number {
  return indentEnd(text, lineStart) - skipAnsi(text, lineStart);
}

/** Indentation of the key at `keyIndex`: of its line, or past the dashes of a YAML `- key: …`. */
function keyIndent(text: string, keyIndex: number): number {
  let lineStart = keyIndex;
  while (lineStart > 0 && text.charCodeAt(lineStart - 1) !== 0x0a && text.charCodeAt(lineStart - 1) !== 0x0d) lineStart -= 1;
  let index = indentEnd(text, lineStart);
  while (index < keyIndex && text[index] === '-' && (text[index + 1] === ' ' || text[index + 1] === '\t')) {
    index = indentEnd(text, index + 1);
  }
  return index === keyIndex ? index - skipAnsi(text, lineStart) : indentWidth(text, lineStart);
}

/** Bare `auth:` / `key:` / `sign:` lines head ordinary settings (`method: …`), not one secret. */
const GENERIC_HEADING = /^(?:auth|key|sign)$/iu;

/** Whether the value read as `span` goes on after the end of its line. Looks only at the next word, so it stays linear. */
function isOpenValue(text: string, keyIndex: number, name: string, separator: string, span: ValueSpan): boolean {
  if (span.open) return true;
  const next = indentEnd(text, span.resume);
  if (span.end <= span.start) {
    return isLineEnd(text, next) && span.start === span.resume && separator !== '='
      && !GENERIC_HEADING.test(name) && startsOwnLine(text, keyIndex);
  }
  // `'first line\n' +` (how `util.inspect` prints a multi-line string).
  return text[next] === '+' && span.resume > span.end && isLineEnd(text, indentEnd(text, next + 1));
}

/** Length of a sticky pattern's match at `index` (0: none). */
function matchesAt(pattern: RegExp, text: string, index: number): number {
  pattern.lastIndex = index;
  return pattern.exec(text)?.[0].length ?? 0;
}

function isLineEnd(text: string, index: number): boolean {
  return index >= text.length || text.charCodeAt(index) === 0x0a || text.charCodeAt(index) === 0x0d;
}

/** `at fn (file:1:2)`: an error's stack after a cut-off value is not part of the value. */
function isStackFrame(text: string, start: number, end: number): boolean {
  return text.startsWith('at ', start) && /(?::\d+:\d+\)?|\(<anonymous>\))$/u.test(text.slice(Math.max(start, end - 40), end));
}

/**
 * Masks the lines from `at` (a line start) that belong to a value whose key is indented by
 * `indent`: lines indented deeper (blank ones are skipped), up to a stack trace. Multi-line
 * objects, block scalars and concatenated strings are printed that way; the next log line is not.
 */
function maskIndentedLines(parts: string[], text: string, at: number, cursor: number, indent: number): { cursor: number; at: number; open: boolean } {
  let lineStart = at;
  let copied = cursor;
  while (lineStart < text.length) {
    const end = lineEndFrom(text, lineStart);
    const content = indentEnd(text, lineStart);
    if (content < end) {
      if (content - skipAnsi(text, lineStart) <= indent || isStackFrame(text, content, end)) return { cursor: copied, at: lineStart, open: false };
      parts.push(text.slice(copied, content), LOG_MASK);
      copied = end;
    }
    lineStart = nextLineStart(text, end);
  }
  return { cursor: copied, at: text.length, open: true };
}

/** Start of the line after the line break at `lineEnd` (`\r\n` counts once). */
function nextLineStart(text: string, lineEnd: number): number {
  return lineEnd + (text.charCodeAt(lineEnd) === 0x0d && text.charCodeAt(lineEnd + 1) === 0x0a ? 2 : 1);
}

/** Masks the values of `--token SECRET` flags. */
function maskFlagValues(text: string): string {
  const parts: string[] = [];
  let cursor = 0;
  const pattern = FLAG_SEPARATOR;
  pattern.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const at = match.index + match[0].length;
    if (!isSensitiveLogKey(match[1]!)) continue;
    FLAG_NO_VALUE.lastIndex = at;
    if (FLAG_NO_VALUE.test(text)) continue;
    const span = valueSpan(text, at, 'plain');
    if (!span || span.end <= span.start) continue;
    const masked = maskSpan(parts, text, span, cursor, 'plain');
    cursor = masked.cursor;
    pattern.lastIndex = Math.max(at, masked.resume);
  }
  if (parts.length === 0) return text;
  parts.push(text.slice(cursor));
  return parts.join('');
}

/** What {@link maskLogChunk} returns. */
export interface MaskedLogChunk {
  readonly text: string;
  /**
   * Set when a secret value goes on after the chunk: the indentation of its key. Pass it with the
   * next chunk.
   */
  readonly openIndent?: number;
}

/**
 * Masks secrets in one log line (or any log text). Text without secrets comes back unchanged
 * (the same string). Idempotent, and safe for long lines and high volume: linear time, no
 * catastrophic backtracking.
 */
export function maskLogSecrets(text: string): string {
  return maskLogChunk(text).text;
}

/**
 * {@link maskLogSecrets} for text that arrives line by line: pass the `openIndent` of the previous
 * chunk, so the lines of a multi-line secret value are masked although the key is not in the chunk.
 * A chunk must start at a line start.
 */
export function maskLogChunk(text: string, openIndent?: number): MaskedLogChunk {
  if (typeof text !== 'string') return { text };
  if (openIndent !== undefined) {
    const parts: string[] = [];
    const lines = maskIndentedLines(parts, text, 0, 0, openIndent);
    if (lines.open) return { text: parts.join('') + text.slice(lines.cursor), openIndent };
    if (lines.at > 0) {
      const rest = maskLogChunk(text.slice(lines.at));
      return { ...rest, text: parts.join('') + text.slice(lines.cursor, lines.at) + rest.text };
    }
  }
  if (text.length === 0) return { text };
  let openAtEnd: number | undefined;
  // Key-independent shapes first, so a PEM body or a JWT is replaced whole before key scanning.
  let result = maskSecretShapes(text);
  const source = result;
  if (source.includes('=') || source.includes(':') || source.includes('：')) {
    const parts: string[] = [];
    let cursor = 0;
    // Synchronous and non-reentrant, so the shared global regex is safe to reuse.
    const pattern = KEY_SEPARATOR;
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(source)) !== null) {
      const afterSeparator = match.index + match[0].length;
      const name = match[2]!;
      if (!isSensitiveLogKey(name)) {
        // Rescan from the separator so `url=https://h/?token=…` still finds the inner key.
        pattern.lastIndex = afterSeparator;
        continue;
      }
      const quotedKey = match[1] !== '';
      const before = source[match.index - 1];
      const mode: BareMode = /cookie/iu.test(name) ? 'rest'
        : !quotedKey && match[3] === '=' && (before === '?' || before === '&') ? 'query'
          : !quotedKey && startsOwnLine(source, match.index) ? 'line'
            : 'plain';
      const span = valueSpan(source, afterSeparator, mode);
      let resume = afterSeparator;
      if (span && span.end > span.start) {
        const masked = maskSpan(parts, source, span, cursor, mode);
        cursor = masked.cursor;
        resume = Math.max(resume, masked.resume);
      } else if (span) {
        resume = Math.max(resume, span.resume);
      }
      if (span && isOpenValue(source, match.index, name, match[3]!, span)) {
        const indent = keyIndent(source, match.index);
        const lines = maskIndentedLines(parts, source, nextLineStart(source, lineEndFrom(source, resume)), cursor, indent);
        cursor = lines.cursor;
        resume = lines.at;
        if (lines.open) openAtEnd = indent;
      }
      pattern.lastIndex = resume;
    }
    if (parts.length > 0) {
      parts.push(source.slice(cursor));
      result = parts.join('');
    }
  }
  if (/bearer/iu.test(result)) {
    result = result.replace(BARE_BEARER, (match: string, scheme: string, space: string, value: string) =>
      isBearerCredential(value) ? `${scheme}${space}${LOG_MASK}` : match);
  }
  // After the bearer pass, so a flag never hides a `Bearer` that follows it.
  if (result.includes('--')) result = maskFlagValues(result);
  return openAtEnd === undefined ? { text: result } : { text: result, openIndent: openAtEnd };
}
