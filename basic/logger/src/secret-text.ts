/**
 * Secret-shaped text masking (#1250 b111), shared by every layer that writes reasons, errors or
 * payload excerpts to logs and display surfaces. It lives here, at the bottom of the dependency
 * graph, so provider-layer packages (`@zhin.js/adapter`, which may not import `@zhin.js/kernel`)
 * and the kernel (which re-exports {@link redactSecretText}) apply the same rules.
 */

const REDACTED = '[redacted]';

/** Name fragments that mark an env variable, flag or header as carrying a secret. */
const SECRET_NAME = '(?:token|secret|password|passwd|pwd|api[-_]?key|private[-_]?key|access[-_]?key|credentials?|cookie|session[-_]?id)';

/**
 * Key-independent secret shapes, shared by {@link redactSecretText} and `maskLogSecrets`
 * (`log-masking.ts`) so both apply one rule set: URL userinfo passwords, JWTs, vendor-prefixed
 * tokens (`sk-…`, `ghp_…`, `AKIA…`, `AIza…`, `npm_…`) and Telegram Bot API paths. Every pattern
 * here is linear (no nested or overlapping quantifiers) and its output is a fixed point: running
 * it again on its own output changes nothing.
 */
export const SECRET_SHAPE_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  // `https://user:pass@host`, `postgres://admin:S3cr3t@db/app`, `redis://:s3cret@host` — keep the
  // user, hide the password.
  // Bounded scheme / user / password lengths keep the scan linear on `a.a.a.…` or `sk-sk-…` text.
  [/\b([a-z][a-z0-9+.-]{0,31}:\/\/[^\s:/@]{0,256}):[^\s/@]{1,1024}@/gi, `$1:${REDACTED}@`],
  // JWT (`eyJ…`), AWS access key ids, Google API keys.
  [/\beyJ[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]+){0,2}/g, REDACTED],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, REDACTED],
  [/\bAIza[0-9A-Za-z_-]{30,}/g, REDACTED],
  [/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{8,}/g, REDACTED],
  [/\b(?:ghp|gho|ghs|ghu|ghr|github_pat|xox[abpr])_[A-Za-z0-9_]{8,}/g, REDACTED],
  // npm automation / publish tokens: `npm_` + 36 alphanumerics (not `npm_config_…` names).
  [/\bnpm_[A-Za-z0-9]{36}\b/g, REDACTED],
  // Telegram Bot API paths: `/bot<id>:<token>/`.
  [/\/bot(\d+):[A-Za-z0-9_-]{20,}/g, `/bot$1:${REDACTED}`],
];

/**
 * Masks PEM blocks (`-----BEGIN X----- … -----END X-----`, on one line or many) as
 * `-----BEGIN X----- [redacted] -----END X-----`; a private-key block whose END is missing (the
 * text was cut) is masked to the end of the text. Linear: every END marker is indexed once and
 * each BEGIN is paired with the next unused END of the same label.
 */
export function maskPemBlocks(text: string): string {
  let begin = text.indexOf('-----BEGIN ');
  if (begin < 0) return text;
  const ends = new Map<string, number[]>();
  const endPattern = /-----END ([A-Z0-9 ]{1,64})-----/g;
  for (let match = endPattern.exec(text); match; match = endPattern.exec(text)) {
    const list = ends.get(match[1]!) ?? [];
    list.push(match.index);
    ends.set(match[1]!, list);
  }
  const used = new Map<string, number>();
  const parts: string[] = [];
  let cursor = 0;
  const label = /-----BEGIN ([A-Z0-9 ]{1,64})-----/y;
  while (begin >= 0) {
    label.lastIndex = begin;
    const head = label.exec(text);
    if (!head) {
      begin = text.indexOf('-----BEGIN ', begin + 11);
      continue;
    }
    const name = head[1]!;
    const bodyStart = begin + head[0].length;
    const list = ends.get(name) ?? [];
    let next = used.get(name) ?? 0;
    while (next < list.length && list[next]! < bodyStart) next += 1;
    if (next < list.length) {
      const endMarker = `-----END ${name}-----`;
      parts.push(text.slice(cursor, begin), `-----BEGIN ${name}----- ${REDACTED} ${endMarker}`);
      cursor = list[next]! + endMarker.length;
      used.set(name, next + 1);
      begin = text.indexOf('-----BEGIN ', cursor);
      continue;
    }
    used.set(name, next);
    if (/PRIVATE KEY$/u.test(name)) {
      parts.push(text.slice(cursor, begin), REDACTED);
      cursor = text.length;
      break;
    }
    begin = text.indexOf('-----BEGIN ', bodyStart);
  }
  if (parts.length === 0) return text;
  parts.push(text.slice(cursor));
  return parts.join('');
}

/** Applies {@link SECRET_SHAPE_PATTERNS} and {@link maskPemBlocks}. */
export function maskSecretShapes(value: string): string {
  let text = maskPemBlocks(value);
  for (const [pattern, replacement] of SECRET_SHAPE_PATTERNS) text = text.replace(pattern, replacement);
  return text;
}

const SECRET_VALUE_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  // `Authorization: token abc`, `Proxy-Authorization: Basic …` — the whole credential.
  [/\b((?:proxy-)?authorization)\s*([:=])\s*(?:(?:bearer|basic|token|digest)\s+)?[^\s"',;]{4,}/gi, `$1$2 ${REDACTED}`],
  // `X-Api-Key: …`, `X-Auth-Token: …`
  [new RegExp(`\\b(x-[a-z0-9-]*(?:${SECRET_NAME}|auth)[a-z0-9-]*)\\s*:\\s*[^\\s"',;]+`, 'gi'), `$1: ${REDACTED}`],
  // `FOO_TOKEN=…`, `export API_KEY="…"`, `DB_PASSWORD: …` (env / config assignments).
  // Quoted values keep their quotes: `apiKey = "[redacted]"`.
  [new RegExp(`\\b([A-Za-z0-9_]*${SECRET_NAME}[A-Za-z0-9_]*\\s*=\\s*)(["'])(?:(?!\\2).)*\\2`, 'gi'), `$1$2${REDACTED}$2`],
  [new RegExp(`\\b([A-Za-z0-9_]*${SECRET_NAME}[A-Za-z0-9_]*\\s*=\\s*)(?!["'\\[])[^\\s;&|"']+`, 'gi'), `$1${REDACTED}`],
  // `--password=…`, `--token …`, `--api-key …` (bounded name parts keep `a-a-a-…` linear)
  [new RegExp(`(--?[A-Za-z0-9-]{0,64}${SECRET_NAME}[A-Za-z0-9-]{0,64}(?:=|\\s+))(["'])(?:(?!\\2).)*\\2`, 'gi'), `$1$2${REDACTED}$2`],
  [new RegExp(`(--?[A-Za-z0-9-]{0,64}${SECRET_NAME}[A-Za-z0-9-]{0,64}(?:=|\\s+))(?!["'\\[])[^\\s"']+`, 'gi'), `$1${REDACTED}`],
  // Key-independent shapes (userinfo, JWT, vendor tokens, Telegram paths) — shared with log masking.
  ...SECRET_SHAPE_PATTERNS,
  [/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${REDACTED}`],
  [/\b(?:SESSDATA|bili_jct|cookie)\s*[=:]\s*[^;\s]+/gi, REDACTED],
  // JSON fields: `"token":"…"`, `"api_key": "…"` (#1250 batch 26: tool outputs reach logs).
  [new RegExp(`("[A-Za-z0-9_-]*${SECRET_NAME}[A-Za-z0-9_-]*"\\s*:\\s*)"(?:[^"\\\\]|\\\\.)*"`, 'gi'), `$1"${REDACTED}"`],
  // YAML / prose fields: `api_key: …`, `password: '…'`; a bare number (`max_tokens: 100`) is not a secret.
  [new RegExp(`\\b([A-Za-z0-9_]*${SECRET_NAME}[A-Za-z0-9_]*\\s*:\\s*)(["'])(?:(?!\\2).)+\\2`, 'gi'), `$1$2${REDACTED}$2`],
  [new RegExp(`\\b([A-Za-z0-9_]*${SECRET_NAME}[A-Za-z0-9_]*\\s*:\\s*)(?![\\d.]+(?![^\\s,;}\\]]))(?!["'\\[{]|\\[redacted\\])[^\\s,;"'}\\]]+`, 'gi'), `$1${REDACTED}`],
  // URL query keys: `?key=…`, `&key=…`.
  [/([?&]key=)[^&\s#"']+/gi, `$1${REDACTED}`],
];

/** Masks token-shaped text (bearer / API keys / cookies / PEM blocks) without truncating. */
export function redactSecretText(value: string): string {
  // PEM blocks first, so the base64 body is never matched piecemeal by the rules below.
  let text = maskPemBlocks(value);
  for (const [pattern, replacement] of SECRET_VALUE_PATTERNS) text = text.replace(pattern, replacement);
  return text;
}
