/**
 * 文件访问安全策略
 *
 * 防止 AI Agent 读写敏感文件（如 .env、密钥、证书等），
 * 并将 bash/grep/glob 等工具的命令注入风险降到最低。
 *
 * 四层防御:
 *  1. 设备路径阻止 — 阻止 /dev/zero, /dev/stdin 等挂起进程的设备文件
 *  2. 敏感文件名/路径模式 — 阻止 .env、私钥、证书等
 *  3. 敏感目录 — 阻止 .ssh, .gnupg 等
 *  4. bash 安全分类 — 环境变量泄漏 + 命令读写分类
 */

import * as path from 'node:path';
import * as os from 'node:os';
import {
  findUnsafeShellSyntax,
  scanShellSegment,
  findEvaluatedExpansion,
  findUnsafeInputRedirect,
  splitCompoundCommand,
  splitPipeSegments,
  unquoteToken,
  BENIGN_ENV_ASSIGNMENT,
} from './shell-syntax.js';

// ── 设备路径阻止──────────────

/**
 * 会导致进程挂起的设备文件路径。
 * 检查纯路径即可（无 I/O），安全设备如 /dev/null 不在此列。
 */
const BLOCKED_DEVICE_PATHS: ReadonlySet<string> = new Set([
  // 无限输出 — 永远无法 EOF
  '/dev/zero',
  '/dev/random',
  '/dev/urandom',
  '/dev/full',
  // 阻塞等待输入
  '/dev/stdin',
  '/dev/tty',
  '/dev/console',
  // 对读取无意义
  '/dev/stdout',
  '/dev/stderr',
  // stdio fd 别名
  '/dev/fd/0',
  '/dev/fd/1',
  '/dev/fd/2',
]);

/**
 * 检测路径是否为被阻止的设备文件（含 Linux /proc/ fd 别名）。
 */
export function isBlockedDevicePath(filePath: string): boolean {
  if (BLOCKED_DEVICE_PATHS.has(filePath)) return true;
  // /proc/self/fd/0-2 和 /proc/<pid>/fd/0-2 是 Linux 的 stdio 别名
  if (
    filePath.startsWith('/proc/') &&
    (filePath.endsWith('/fd/0') || filePath.endsWith('/fd/1') || filePath.endsWith('/fd/2'))
  ) return true;
  return false;
}

// ── 文件大小限制──────────────

/** 读取文件最大字节数（256 MiB），防止 OOM */
export const MAX_READ_FILE_SIZE = 256 * 1024 * 1024;
/** 编辑文件最大字节数（1 GiB），防止 V8 字符串长度溢出 */
export const MAX_EDIT_FILE_SIZE = 1024 * 1024 * 1024;

// ── 敏感文件名模式 ──────────────────────────────────────────────────

/** Base name of a management gateway control endpoint (socket or named pipe), see ADR 0054 §6. */
export const GATEWAY_CONTROL_ENDPOINT_NAME = /^(?:gateway\.sock|zhin-gateway-[0-9a-f]{16}(?:-[0-9a-f]+)?(?:\.sock)?)$/i;

/**
 * Whether a shell command names the gateway's account store or the project keys (ADR 0059 §7)
 * anywhere in its text: `.zhin` as a path (`tar cf - .zhin`, `cp -r .zhin`, `cd .zhin && cat …`,
 * `.zhin/g*.db`), `gateway.db` in any spelling the text keeps whole (including inside a script
 * string), `zhin/keys`, or a `gateway…` name with a shell wildcard (`find -name "gateway*" -exec
 * cat {} +`). ANSI-C quoting (`$'\x2e'zhin`) is decoded and brace lists / ranges (`{.,x}zhin`)
 * are expanded before matching. A text check: it cannot see names a script assembles at run time
 * (`$var`, `$(…)`, whole-tree reads such as `find . -type f -exec cat {} +`), so it narrows what a
 * prompt-injected Agent can do with `bash`; it is not a sandbox (the container hides `.zhin/`).
 */
export function commandNamesProtectedStore(command: string): string | undefined {
  // The text as written, and as the shell would read it after ANSI-C quoting (`$'\x2ezhin'`,
  // `$'\056zhin'`) and brace expansion (`{.,x}zhin`, `{-../}zhin`): any spelling that names the
  // store is refused. Run-time names (`$var`, `$(…)`, whole-tree reads) stay with the sandbox.
  // Line continuations first: `.zh\<newline>in` is `.zhin` to the shell.
  const joined = command.replace(/\\\r?\n/gu, '');
  const defaults = expandParameterDefaults(joined);
  const bases = new Set([joined, defaults, extglobAsBraces(joined), extglobAsBraces(defaults)]);
  const variants = new Set<string | undefined>();
  for (const base of bases) {
    const decoded = decodeAnsiCQuoting(base);
    const expanded = expandBraces(base);
    for (const variant of [base, decoded, expanded, expandBraces(decoded), expanded === undefined ? undefined : decodeAnsiCQuoting(expanded)]) variants.add(variant);
  }
  for (const variant of variants) {
    if (variant === undefined) return 'brace expansion';
    const hit = protectedStoreInText(variant);
    if (hit) return hit;
  }
  return undefined;
}

/**
 * `${name:-word}` / `${name-word}` / `:=` / `=` / `:+` / `+` / `:?` / `?`: the word as an extra
 * candidate (the variable may be unset, so the shell may use it).
 */
function expandParameterDefaults(command: string): string {
  let text = command;
  // Innermost first, so nested defaults (`${a:-${b:-.zhin}}`) unfold too.
  for (let round = 0; round < 16; round += 1) {
    const next = text.replace(/\$\{#?[A-Za-z_][A-Za-z0-9_]*(?:\[[^\]{}]*\])?:?[-=+?]([^{}]*)\}/gu, (_, word: string) => word);
    if (next === text) break;
    text = next;
  }
  return text;
}

/**
 * Extended globs (`shopt -s extglob`) as brace lists, over-approximating what they can match:
 * `@(a|b)` / `+(a|b)` → `{a,b}`, `?(a|b)` / `*(a|b)` → `{,a,b}`, `!(…)` → `*` (anything).
 */
function extglobAsBraces(command: string): string {
  let text = command;
  for (let round = 0; round < 16; round += 1) {
    const next = text.replace(/([?*+@!])\(([^()]*)\)/gu, (_, op: string, body: string) => {
      if (op === '!') return '*';
      const alternatives = body.split('|');
      if (op === '?' || op === '*') return `{,${alternatives.join(',')}}`;
      return alternatives.length === 1 ? alternatives[0]! : `{${alternatives.join(',')}}`;
    });
    if (next === text) break;
    text = next;
  }
  return text;
}

/** `$'…'` strings with their escapes decoded (bash ANSI-C quoting); `$"…"` loses its `$`. */
function decodeAnsiCQuoting(command: string): string {
  const simple: Record<string, string> = { a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' };
  const code = (value: string, radix: number) => {
    const point = Number.parseInt(value, radix);
    return Number.isFinite(point) && point <= 0x10ffff ? String.fromCodePoint(point) : '';
  };
  return command
    .replace(/\$'((?:[^'\\]|\\[\s\S])*)'/gu, (_, body: string) => body.replace(
      /\\(x[0-9a-fA-F]{1,2}|u[0-9a-fA-F]{1,4}|U[0-9a-fA-F]{1,8}|[0-7]{1,3}|c[\s\S]|[\s\S])/gu,
      (__, escape: string) => {
        const head = escape[0]!;
        if (head === 'x') return escape.length > 1 ? code(escape.slice(1), 16) : escape;
        if (head === 'u' || head === 'U') return escape.length > 1 ? code(escape.slice(1), 16) : escape;
        if (/[0-7]/u.test(head)) return String.fromCharCode(Number.parseInt(escape, 8) & 0xff);
        if (head === 'c' && escape.length > 1) return String.fromCharCode(escape.charCodeAt(1) & 0x1f);
        return simple[head] ?? escape;
      },
    ))
    .replace(/\$"/gu, '"');
}

const BRACE_EXPANSION_LIMIT = 4096;

/**
 * Every whitespace-separated word with its brace lists (`{a,b}`, nested) and character / number
 * ranges (`{a..z}`, `{1..3}`) expanded, joined by spaces; `undefined` when a word would expand to
 * more than {@link BRACE_EXPANSION_LIMIT} words (refused rather than checked partially).
 */
function expandBraces(command: string): string | undefined {
  const out: string[] = [];
  for (const word of command.split(/(\s+)/u)) {
    if (!word.includes('{')) { out.push(word); continue; }
    const expanded = expandWord(word);
    if (!expanded) return undefined;
    out.push(expanded.join(' '));
  }
  return out.join('');
}

function expandWord(word: string, limit = BRACE_EXPANSION_LIMIT): string[] | undefined {
  let results = [word];
  for (let round = 0; round < 64; round += 1) {
    let changed = false;
    const next: string[] = [];
    for (const item of results) {
      const parts = firstBraceExpansion(item);
      if (!parts) { next.push(item); continue; }
      changed = true;
      for (const alternative of parts.alternatives) next.push(parts.prefix + alternative + parts.suffix);
      if (next.length > limit) return undefined;
    }
    results = next;
    if (!changed) return results;
  }
  return undefined;
}

/** The first `{…}` of a word that bash would expand, split into its alternatives. */
function firstBraceExpansion(word: string): { prefix: string; alternatives: string[]; suffix: string } | undefined {
  for (let open = word.indexOf('{'); open >= 0; open = word.indexOf('{', open + 1)) {
    let depth = 0;
    let close = -1;
    const commas: number[] = [];
    for (let index = open; index < word.length; index += 1) {
      const char = word[index];
      if (char === '\\') { index += 1; continue; }
      if (char === '{') depth += 1;
      else if (char === '}') {
        depth -= 1;
        if (depth === 0) { close = index; break; }
      } else if (char === ',' && depth === 1) commas.push(index);
    }
    if (close < 0) return undefined;
    const prefix = word.slice(0, open);
    const suffix = word.slice(close + 1);
    if (commas.length) {
      const bounds = [open, ...commas, close];
      return { prefix, suffix, alternatives: bounds.slice(0, -1).map((start, index) => word.slice(start + 1, bounds[index + 1])) };
    }
    const range = /^(-?\d+|[\s\S])\.\.(-?\d+|[\s\S])(?:\.\.(-?\d+))?$/u.exec(word.slice(open + 1, close));
    if (range) {
      const [, from, to, stepText] = range as unknown as [string, string, string, string | undefined];
      const step = Math.max(1, Math.abs(Number(stepText ?? 1)) || 1);
      const numeric = /^-?\d+$/u.test(from) && /^-?\d+$/u.test(to);
      // Digits never spell a protected name: one representative is enough to check.
      if (numeric) return { prefix, suffix, alternatives: [from] };
      const start = numeric ? Number(from) : from.codePointAt(0)!;
      const end = numeric ? Number(to) : to.codePointAt(0)!;
      if (!numeric && (from.length !== 1 || to.length !== 1)) continue;
      const count = Math.floor(Math.abs(end - start) / step) + 1;
      if (count > BRACE_EXPANSION_LIMIT) return { prefix, suffix, alternatives: new Array<string>(BRACE_EXPANSION_LIMIT + 1).fill('') };
      const direction = end >= start ? step : -step;
      const alternatives: string[] = [];
      for (let value = start, n = 0; n < count; value += direction, n += 1) alternatives.push(numeric ? String(value) : String.fromCodePoint(value));
      return { prefix, suffix, alternatives };
    }
  }
  return undefined;
}

function protectedStoreInText(command: string): string | undefined {
  // Backslashes read two ways: removed, as bash does (`.\zhin`, `gateway.d\b` → `gateway.db`), and
  // as path separators (Windows paths). Quotes are removed as well (`.zh""in`).
  for (const text of new Set([command.replace(/\\([\s\S])/gu, '$1'), command.replace(/\\/gu, '/')])) {
    const hit = protectedStoreInUnquoted(text.replace(/["'`]/gu, ''));
    if (hit) return hit;
  }
  return undefined;
}

function protectedStoreInUnquoted(text: string): string | undefined {
  const zhinDir = /(?:^|[\s=:,(/;&|<>{}$\-+?@!*])(\.zhin)(?=$|[\s/;&|)<>*?[,}])/iu.exec(text);
  if (zhinDir) return '.zhin';
  const store = /gateway\.db/iu.exec(text);
  if (store) return 'gateway.db';
  const keys = /zhin\/keys/iu.exec(text);
  if (keys) return '.zhin/keys';
  // Sandbox hosted uploads and their link-signing key (ADR 0064 D12, revised 2026-11-17).
  const sandboxMedia = /zhin\/sandbox(?=$|[\s/;&|)<>*?[,}])/iu.exec(text);
  if (sandboxMedia) return '.zhin/sandbox';
  // The gateway's tables by name (an `sqlite3 … "select … from console_users"` on any copy).
  const table = /(?<![A-Za-z0-9_])(console_users|console_roles|console_role_bindings|console_sessions|console_api_tokens|console_audit_log|zhin_gateway_store)(?![A-Za-z0-9_])/iu.exec(text);
  if (table) return table[1];
  for (const word of text.split(/[\s;&|()<>]+/u).filter(Boolean)) {
    // A dot-prefixed glob component whose literal start could still become `.zhin`:
    // `.z*`, `.zh?n`, `.[z]hin`, `.*`, `.{zhin,x}`.
    for (const component of word.split('/')) {
      const glob = component.search(/[*?[{]/u);
      if (component.startsWith('.') && glob >= 0 && '.zhin'.startsWith(component.slice(0, glob).toLowerCase())) return component;
    }
    // Glob words matching the store or its keys (`gat*`, `*.db`, `g*`, `ga*y.d*`).
    if (/[*?[]/u.test(word) && globCouldName(word)) return word;
  }
  return undefined;
}

/** Names a glob might reach: the store, its WAL / SHM files, the keys and `.zhin` itself. */
const PROTECTED_STORE_NAMES = ['.zhin', 'gateway.db', 'gateway.db-wal', 'gateway.db-shm', 'keys', '.zhin/gateway.db', './.zhin/gateway.db', '.zhin/keys',
  '.zhin/sandbox', '.zhin/sandbox/media/secret'];

/**
 * Whether the bracket expression starting at `pattern[open] === '['` admits `char` (case-insensitive);
 * `[!…]` / `[^…]` negate, `a-z` ranges. `{ end }` is the index after `]`, or undefined when there is
 * no closing `]` (then `[` is literal).
 */
function bracketMatches(pattern: string, open: number, char: string): { readonly matched: boolean; readonly end: number } | undefined {
  let index = open + 1;
  const negate = pattern[index] === '!' || pattern[index] === '^';
  if (negate) index += 1;
  const lower = char.toLowerCase();
  let matched = false;
  let first = true;
  while (index < pattern.length && (first || pattern[index] !== ']')) {
    first = false;
    let low = pattern[index]!;
    if (low === '\\' && index + 1 < pattern.length) { index += 1; low = pattern[index]!; }
    let high = low;
    if (pattern[index + 1] === '-' && index + 2 < pattern.length && pattern[index + 2] !== ']') {
      high = pattern[index + 2]!;
      index += 2;
    }
    const a = low.toLowerCase();
    const b = high.toLowerCase();
    if ((lower >= a && lower <= b) || (char >= low && char <= high)) matched = true;
    index += 1;
  }
  if (index >= pattern.length) return undefined;
  return { matched: matched !== negate, end: index + 1 };
}

/**
 * Shell-glob match of the whole `text` (`*`, `?`, `[…]`; case-insensitive), without building a
 * RegExp from the command text. Linear in pattern × text (dynamic programming over positions).
 */
function globMatches(pattern: string, text: string): boolean {
  // reachable[j]: the pattern consumed so far can match text[0, j).
  let reachable = new Array<boolean>(text.length + 1).fill(false);
  reachable[0] = true;
  let index = 0;
  while (index < pattern.length) {
    const char = pattern[index]!;
    const next = new Array<boolean>(text.length + 1).fill(false);
    if (char === '*') {
      let any = false;
      for (let j = 0; j <= text.length; j += 1) { any = any || reachable[j]!; next[j] = any; }
      index += 1;
    } else {
      const bracket = char === '[' ? bracketMatches(pattern, index, 'x') : undefined;
      for (let j = 0; j < text.length; j += 1) {
        if (!reachable[j]) continue;
        const target = text[j]!;
        let ok: boolean;
        if (char === '?') ok = true;
        else if (bracket) ok = bracketMatches(pattern, index, target)!.matched;
        else {
          const literal = char === '\\' && index + 1 < pattern.length ? pattern[index + 1]! : char;
          ok = literal.toLowerCase() === target.toLowerCase();
        }
        if (ok) next[j + 1] = true;
      }
      index = bracket ? bracket.end : char === '\\' && index + 1 < pattern.length ? index + 2 : index + 1;
    }
    reachable = next;
    if (!reachable.some(Boolean)) return false;
  }
  return reachable[text.length]!;
}

/** Whether a shell glob (or find -name / -path pattern) can match one of {@link PROTECTED_STORE_NAMES}. */
function globCouldName(pattern: string): boolean {
  const bare = !pattern.slice(0, -1).includes('/');
  const trimmed = pattern.endsWith('/') ? pattern.slice(0, -1) : pattern;
  return PROTECTED_STORE_NAMES.some(candidate =>
    globMatches(trimmed, candidate) || (bare && globMatches(trimmed, candidate.split('/').at(-1)!)));
}

/**
 * Whether a shell command names a management gateway control endpoint anywhere — as an operand,
 * inside `UNIX-CONNECT:<path>`, `--unix-socket=<path>`, a quoted script string, … Connecting is
 * neither a read nor a write to the file policy, so the command text itself is checked.
 * `extraEndpoints` are the actual endpoint paths the host injected (exact, case-insensitive).
 */
export function commandNamesGatewayEndpoint(command: string, extraEndpoints: Iterable<string> = []): string | undefined {
  const named = /(?:^|[\s'"`=:,(/\\])((?:gateway\.sock|zhin-gateway-[0-9a-f]{16}(?:-[0-9a-f]+)?(?:\.sock)?))(?=$|[\s'"`;&|)<>,])/iu.exec(command);
  if (named) return named[1];
  const folded = command.replace(/\\/g, '/').toLowerCase();
  for (const endpoint of extraEndpoints) {
    const target = endpoint.replace(/\\/g, '/').toLowerCase();
    if (target && folded.includes(target)) return endpoint;
  }
  return undefined;
}

/**
 * 匹配文件基名（不含目录）的敏感模式。
 * 大小写不敏感匹配。
 */
const SENSITIVE_BASENAME_PATTERNS: RegExp[] = [
  // 环境变量文件
  /^\.env(\..*)?$/i,  
  /^\.zhin\.config(\..*)?$/i,                      // .env, .env.local, .env.production 等
  // 密钥 / 证书
  /\.pem$/i,
  /\.key$/i,
  /\.p12$/i,
  /\.pfx$/i,
  /\.jks$/i,
  /\.keystore$/i,
  /^id_rsa$/i,
  /^id_ed25519$/i,
  /^id_ecdsa$/i,
  /^id_dsa$/i,
  // 凭据文件
  /^\.npmrc$/i,
  /^\.pypirc$/i,
  /^\.netrc$/i,
  /^config\.json$/i,         // docker/config.json, gcloud/config.json etc.
  /^credentials$/i,
  /^credentials\.json$/i,
  /^service[_-]?account.*\.json$/i,
  /^token\.json$/i,
  // Cloud provider credentials
  /^kubeconfig(\..+)?$/i,
  /^application_default_credentials\.json$/i,
  /^google-cloud-key\.json$/i,
  // 数据库 / 密码文件
  /^\.pgpass$/i,
  /^\.my\.cnf$/i,
  /^\.passwd$/i,
  // SQLite databases: the project database and the gateway's account store `.zhin/gateway.db`
  // (ADR 0059; `.zhin/` and `.zhin/keys/` are denied as a whole below as well)
  /\.(sqlite3?|db3?)(-wal|-shm|-journal)?$/i,
  // Management gateway control endpoint (ADR 0054 §6): `.zhin/gateway.sock`, the os.tmpdir()
  // fallback `zhin-gateway-<hash>.sock` for deep project roots, the Windows pipe name. Whoever
  // connects to it acts as the local Console owner.
  GATEWAY_CONTROL_ENDPOINT_NAME,
  // 历史文件（可能含输入的密码等）
  /^\.bash_history$/i,
  /^\.zsh_history$/i,
  /^\.node_repl_history$/i,
  /^\.python_history$/i,
];

/**
 * 被完全禁止访问的目录名（在路径中任何位置出现即拦截）。
 * 注意：工作区 data/ 不走这里 — 它锚定工作区根判断（见 checkFileAccess），
 * 避免误伤 src/data/fixtures 之类的普通目录。
 */
const SENSITIVE_DIR_NAMES: ReadonlySet<string> = new Set([
  '.zhin',
  // Sandbox hosted uploads and the HMAC key that signs their links (ADR 0064 D12): named on its
  // own so the rule survives any future narrowing of the `.zhin` entry.
  '.zhin/sandbox',
  '.ssh',
  '.gnupg',
  '.gpg',
  '.aws',
  '.azure',
  '.gcloud',
  '.config/gcloud',
  '.kube',
  '.docker',
  '.password-store',
]);

/**
 * 被禁止访问的绝对路径前缀（系统级敏感目录）。
 */
const SENSITIVE_PATH_PREFIXES: string[] = [
  '/etc/shadow',
  '/etc/gshadow',
  '/etc/ssl/private',
];

// ── 核心检查函数 ────────────────────────────────────────────────────

export interface FileAccessCheckResult {
  allowed: boolean;
  reason?: string;
}

function expandHome(filePath: string): string {
  return filePath.replace(/^~(?=$|[\\/])/, os.homedir());
}

function normalizePathSeparators(filePath: string): string {
  return filePath.replace(/\\/g, '/');
}

function getPolicyPathCandidates(filePath: string): string[] {
  const expanded = expandHome(filePath);
  const raw = normalizePathSeparators(expanded);
  const resolved = normalizePathSeparators(path.resolve(expanded));
  return [...new Set([raw, resolved])];
}

/**
 * 是否为项目 data/memory 下的三层记忆路径（允许读写，仍受敏感文件名规则约束）。
 */
export function isMemoryDataPath(filePath: string, workspaceDir?: string): boolean {
  const cwd = path.resolve(workspaceDir ?? process.cwd());
  const memoryRoot = path.join(cwd, 'data', 'memory');
  const expanded = expandHome(filePath);
  const resolved = path.isAbsolute(expanded) ? path.resolve(expanded) : path.resolve(cwd, expanded);
  const relative = path.relative(memoryRoot, resolved);
  if (relative === '' || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    return false;
  }
  const [layer] = relative.split(path.sep);
  return layer === 'global' || layer === 'platforms' || layer === 'sessions';
}

/** data/media 下 inbound/outbound 媒体缓存（允许读写，仍受敏感文件名规则约束） */
export function isMediaDataPath(filePath: string, workspaceDir?: string): boolean {
  const cwd = workspaceDir || process.cwd();
  const resolved = path.resolve(expandHome(filePath));
  const normalized = resolved.split(path.sep).join('/');
  const mediaRoot = path.resolve(cwd, 'data', 'media');
  if (resolved === mediaRoot || resolved.startsWith(mediaRoot + path.sep)) {
    return true;
  }
  return normalized.includes('/data/media/');
}

/**
 * 检查文件路径是否允许被 AI Agent 访问。
 * 该函数只做「阻止明确敏感文件」的检查，不做正向白名单。
 */
export function checkFileAccess(filePath: string, workspaceDir?: string): FileAccessCheckResult {
  return checkFileAccessWith(filePath, workspaceDir, true);
}

/**
 * The sensitive prefix / directory / file-name checks of {@link checkFileAccess} without its
 * workspace `data/` rule — for files whose location some other authority already owns (an
 * Endpoint's declared inbound media directory, #1250), where the remaining question is only
 * whether the file is a secret (`.zhin/`, `.env*`, keys, databases).
 */
export function checkSensitiveFileAccess(filePath: string): FileAccessCheckResult {
  return checkFileAccessWith(filePath, undefined, false);
}

function checkFileAccessWith(filePath: string, workspaceDir: string | undefined, workspaceData: boolean): FileAccessCheckResult {
  // 解析为绝对路径
  const resolved = path.resolve(expandHome(filePath));
  const basename = path.basename(resolved);
  const normalizedCandidates = getPolicyPathCandidates(filePath);
  const underMemoryData = isMemoryDataPath(resolved, workspaceDir);
  const underMediaData = isMediaDataPath(resolved, workspaceDir);

  // 1. 检查敏感路径前缀
  for (const prefix of SENSITIVE_PATH_PREFIXES) {
    if (normalizedCandidates.some(candidate => candidate.startsWith(prefix))) {
      const result = { allowed: false, reason: `拒绝访问系统敏感文件: ${prefix}` };

      return result;
    }
  }

  // 2. 检查敏感目录
  // Compared case-insensitively and without trailing dots / spaces: on macOS and Windows
  // `.ZHIN/sandbox/media/secret` (or `.zhin./…` on Windows) opens the same file as `.zhin/…`.
  const parts = normalizePathSeparators(resolved).split('/').map(part => part.toLowerCase().replace(/(?<=[^.])[. ]+$/u, ''));
  for (let i = 0; i < parts.length; i++) {
    if (SENSITIVE_DIR_NAMES.has(parts[i])) {
      const result = { allowed: false, reason: `拒绝访问敏感目录: ${parts[i]}` };

      return result;
    }
    // 对多级目录名做拼接检查（如 .config/gcloud）
    if (i > 0) {
      const twoLevel = `${parts[i - 1]}/${parts[i]}`;
      if (SENSITIVE_DIR_NAMES.has(twoLevel)) {
        const result = { allowed: false, reason: `拒绝访问敏感目录: ${twoLevel}` };

        return result;
      }
    }
  }

  // 2b. 工作区根 data/ 目录（锚定工作区根，豁免 memory/media 子树；
  //     其他位置的 data 目录如 src/data/fixtures 不受影响）
  const workspaceDataRoot = path.resolve(workspaceDir || process.cwd(), 'data');
  if (
    workspaceData
    && (resolved === workspaceDataRoot || resolved.startsWith(workspaceDataRoot + path.sep))
    && !underMemoryData
    && !underMediaData
  ) {
    const result = { allowed: false, reason: '拒绝访问敏感目录: data' };

    return result;
  }

  // 3. 检查敏感文件名
  for (const pattern of SENSITIVE_BASENAME_PATTERNS) {
    if (pattern.test(basename)) {
      const result = { allowed: false, reason: `拒绝访问敏感文件: ${basename} 可能包含密钥或凭据` };

      return result;
    }
  }

  return { allowed: true };
}

/**
 * 检查文件路径，若不允许则抛出 Error。
 * 用于在工具 execute 中调用。
 */
export function assertFileAccess(filePath: string): void {
  const result = checkFileAccess(filePath);
  if (!result.allowed) {
    throw new Error(result.reason!);
  }
}

// ── bash 输出敏感信息过滤 ───────────────────────────────────────────

/**
 * 用于检测 bash 命令是否意图泄漏环境变量的模式。
 * 匹配命令开头（支持管道前的部分）。
 */
const ENV_DUMP_COMMANDS = /^\s*(env|printenv|export|set)\b/;
const ENV_ECHO_PATTERN = /\$\{?\w*(KEY|SECRET|TOKEN|PASSWORD|PASS|CREDENTIAL|AUTH|APIKEY|API_KEY)\w*\}?/i;

function splitShellOperatorParts(command: string): string[] {
  const parts: string[] = [];
  let current = '';
  let i = 0;
  while (i < command.length) {
    // 换行也是命令分隔符 — 防止 `cat a.txt\nrm -rf x` 这类换行夹带绕过
    if (
      command.startsWith('&&', i) || command.startsWith('||', i) ||
      command[i] === ';' || command[i] === '|' || command[i] === '\n' || command[i] === '\r'
    ) {
      const trimmed = current.trim();
      if (trimmed) parts.push(trimmed);
      current = '';
      if (command.startsWith('&&', i)) i += 2;
      else if (command.startsWith('||', i)) i += 2;
      else i += 1;
      while (i < command.length && /\s/.test(command[i])) i++;
      continue;
    }
    current += command[i];
    i++;
  }
  const tail = current.trim();
  if (tail) parts.push(tail);
  return parts;
}

const ENV_DUMP_COMMAND_NAMES: ReadonlySet<string> = new Set([
  'env', 'printenv', 'export', 'set',
]);

const BASH_WRAPPER_COMMANDS: ReadonlySet<string> = new Set([
  'command', 'builtin', 'nohup', 'time', 'nice', 'timeout', 'stdbuf',
]);

function stripShellTokenQuotes(token: string): string {
  let result = token.trim();
  if (
    (result.startsWith('"') && result.endsWith('"'))
    || (result.startsWith("'") && result.endsWith("'"))
  ) {
    result = result.slice(1, -1);
  }
  return result;
}

function normalizeCommandBaseName(token: string): string {
  const unquoted = stripShellTokenQuotes(token).replace(/\\(.)/g, '$1');
  const slashIdx = unquoted.lastIndexOf('/');
  return slashIdx >= 0 ? unquoted.slice(slashIdx + 1) : unquoted;
}

function isEnvAssignmentToken(token: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*=/.test(token);
}

/**
 * 解析单个管道段中的实际执行命令名称及其参数起始下标，跳过前导变量赋值与常见包装命令（env/timeout/nice/command 等）。
 */
function resolveEffectiveCommandTokens(segment: string): { baseCmd: string; argStartIndex: number; tokens: string[] } | null {
  const tokens = segment.trim().split(/\s+/).filter(Boolean);
  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i]!;
    if (isEnvAssignmentToken(tok)) {
      i++;
      continue;
    }
    const base = normalizeCommandBaseName(tok);
    if (base === 'env') {
      let j = i + 1;
      while (j < tokens.length) {
        const nextTok = stripShellTokenQuotes(tokens[j]!);
        if (nextTok === '-u' || nextTok === '--unset' || nextTok === '-C' || nextTok === '--chdir' || nextTok === '-S' || nextTok === '--split-string') {
          j += 2;
          continue;
        }
        if (nextTok.startsWith('-') || isEnvAssignmentToken(nextTok)) {
          j++;
          continue;
        }
        break;
      }
      if (j >= tokens.length) {
        return { baseCmd: 'env', argStartIndex: j, tokens };
      }
      i = j;
      continue;
    }
    if (BASH_WRAPPER_COMMANDS.has(base)) {
      i++;
      while (i < tokens.length) {
        const flagTok = stripShellTokenQuotes(tokens[i]!);
        if ((base === 'nice' && flagTok === '-n') || (base === 'timeout' && (flagTok === '-k' || flagTok === '-s'))) {
          i += 2;
          continue;
        }
        if (flagTok.startsWith('-')) {
          i++;
          continue;
        }
        break;
      }
      if (base === 'timeout' && i < tokens.length) {
        // 跳过 timeout 的时长参数
        i++;
      }
      continue;
    }
    return { baseCmd: base, argStartIndex: i + 1, tokens };
  }
  return null;
}

/**
 * Whether a jq program uses the environment: `env` or `$ENV`, also inside a string interpolation.
 * `.env`, `"env"`, `{env: …}` and the shorthand `{name, env}` are ordinary keys.
 */
function jqReadsEnvironment(program: string): boolean {
  const open: string[] = [];
  let previous = '';
  for (let i = 0; i < program.length; i += 1) {
    const char = program[i]!;
    if (open.at(-1) === '"') {
      if (char === '\\') {
        i += 1;
        if (program[i] === '(') { open.push('('); previous = '('; }
      } else if (char === '"') { open.pop(); previous = '"'; }
      continue;
    }
    if (/\s/u.test(char)) continue;
    if (/[A-Za-z_]/u.test(char)) {
      const start = i;
      while (i + 1 < program.length && /\w/u.test(program[i + 1]!)) i += 1;
      const name = program.slice(start, i + 1);
      if (previous === '$' ? name === 'ENV' : name === 'env' && previous !== '.') {
        let next = i + 1;
        while (next < program.length && /\s/u.test(program[next]!)) next += 1;
        const isKey = open.at(-1) === '{' && (previous === '{' || previous === ',') && /[:,}]/u.test(program[next] ?? '');
        if (previous === '$' || !isKey) return true;
      }
      previous = 'a';
      continue;
    }
    if (char === '"' || char === '(' || char === '[' || char === '{') open.push(char);
    else if (char === ')' || char === ']' || char === '}') open.pop();
    previous = char;
  }
  return false;
}

/** Reads the whole process environment without naming `env` / `printenv` as the command. */
function dumpsProcessEnvironment(command: string): boolean {
  if (/[/*?[]/u.test(command) && /[*?[{'"\\]|proc/u.test(command)) {
    const budget = { left: COMMAND_EXPANSION_LIMIT };
    const entersProcess = /\bcd\s+\S*\/proc\//u.test(command);
    for (const raw of command.split(/[\s;|&()<>]+/u)) {
      for (const name of shellWordPaths(raw.replace(/^\w+=/u, ''), budget)) {
        const base = path.posix.basename(name);
        const directory = name.slice(0, name.length - base.length);
        if (base === 'environ' && PROC_PROCESS_DIR.test(directory)) return true;
        if (entersProcess && base.startsWith('e') && globMatches(base, 'environ')) return true;
      }
    }
    // Words past the budget were not read as globs.
    if (budget.left <= 0 && /\bproc\b|\benviron\b/u.test(command)) return true;
  }
  for (const part of command.split(/[\r\n]+/u).flatMap(line => splitCompoundCommand(line)).flatMap(splitPipeSegments)) {
    const { words } = scanShellSegment(part);
    const start = words.findIndex(word => /^(?:jq|[gmn]?awk)$/u.test(path.posix.basename(word)));
    if (start < 0) continue;
    const args = words.slice(start + 1);
    if (!words[start]!.endsWith('jq')) {
      if (args.some(word => /\bENVIRON\s*[[)]|\bin\s+ENVIRON\b/u.test(word))) return true;
      continue;
    }
    if (jqReadsEnvironment(splitPatternOperands('jq', args).pattern ?? '')) return true;
  }
  return false;
}

/**
 * 检查 bash 命令是否可能泄漏敏感环境变量或文件。
 * 返回 { safe: true } 或 { safe: false, reason: string }。
 */
export function checkBashCommandSafety(command: string): { safe: boolean; reason?: string } {
  const trimmed = command.trim();

  // 按复合运算符（&&/||/;/|/换行）拆段，逐段检查 — 防止 `echo ok && printenv` 或 `FOO=1 /usr/bin/printenv` 绕过
  const segments = splitShellOperatorParts(trimmed);
  for (const seg of segments) {
    if (ENV_DUMP_COMMANDS.test(seg)) {
      return { safe: false, reason: '禁止执行环境变量导出命令（env/printenv/export/set），可能泄漏密钥' };
    }
    const resolved = resolveEffectiveCommandTokens(seg);
    if (resolved && ENV_DUMP_COMMAND_NAMES.has(resolved.baseCmd)) {
      return { safe: false, reason: '禁止执行环境变量导出命令（env/printenv/export/set），可能泄漏密钥' };
    }
  }

  if (dumpsProcessEnvironment(trimmed)) {
    return { safe: false, reason: '禁止读取进程环境（/proc/<pid>/environ、jq env、awk ENVIRON），可能泄漏密钥' };
  }

  if (ENV_ECHO_PATTERN.test(trimmed)) {
    return { safe: false, reason: '禁止通过 echo/printf 输出含密钥名的环境变量' };
  }

  return { safe: true };
}

// ── bash 命令读写分类──────────────

/** 搜索类命令 */
const BASH_SEARCH_COMMANDS: ReadonlySet<string> = new Set([
  'find', 'grep', 'rg', 'ag', 'ack', 'locate', 'which', 'whereis',
]);

/** 读取/查看类命令 */
const BASH_READ_COMMANDS: ReadonlySet<string> = new Set([
  'cat', 'head', 'tail', 'less', 'more', 'wc', 'stat', 'file', 'strings',
  'jq', 'cut', 'sort', 'uniq', 'tr', 'sed', 'base64', 'xxd', 'od', 'hexdump',
]);

/**
 * awk can run commands (`system()`, `| "cmd"`) and write files, so it is never read-only;
 * its file operands are still inspected for sensitive paths.
 */
const BASH_PATH_OPERAND_ONLY_COMMANDS: ReadonlySet<string> = new Set([
  'awk', 'gawk', 'mawk',
  // Database clients: their file operand (the project database) is a sensitive path.
  'sqlite3', 'sqlite', 'litecli', 'sqlite-utils',
]);

/**
 * 从 bash 只读/搜索命令及输入重定向中提取可能的目标文件路径（不含 flag）。
 */
export function extractBashReadPaths(command: string): string[] {
  const paths = new Set<string>();
  const budget = { left: COMMAND_EXPANSION_LIMIT };
  const add = (rawWord: string) => {
    const written = stripShellTokenQuotes(rawWord);
    if (written) paths.add(written);
  };
  // Quote-aware split: `grep 'a|b' .env` must keep `.env` attached to grep.
  for (const part of command.trim().split(/[\r\n]+/).flatMap(line => splitCompoundCommand(line))) {
    for (const segment of splitPipeSegments(part)) {
      const resolved = resolveEffectiveCommandTokens(segment);
      if (!resolved) continue;
      const { baseCmd, argStartIndex, tokens } = resolved;
      // 提取输入重定向（如 `< .env` 或 `<.env`）
      for (let i = 0; i < tokens.length; i++) {
        const rawTok = tokens[i]!;
        if (rawTok === '<' && i + 1 < tokens.length) {
          add(tokens[i + 1]!);
        } else if (rawTok.startsWith('<') && !rawTok.startsWith('<<')) {
          add(rawTok.slice(1));
        }
      }
      const readsOperands = BASH_READ_COMMANDS.has(baseCmd) || BASH_SEARCH_COMMANDS.has(baseCmd)
        || BASH_PATH_OPERAND_ONLY_COMMANDS.has(baseCmd);
      // The words above are split on spaces as written; these are the same operands as the shell reads them.
      for (const word of fileOperandWords(segment, baseCmd, readsOperands)) {
        for (const reading of shellWordPaths(word, budget)) if (reading) paths.add(reading);
      }
      if (!readsOperands) continue;
      for (let i = argStartIndex; i < tokens.length; i++) {
        const rawTok = tokens[i];
        if (!rawTok || rawTok === '<') continue;
        const tok = stripShellTokenQuotes(rawTok);
        if (!tok || tok.startsWith('-') || tok.startsWith('<')) continue;
        if (tok === '|' || tok === '&&' || tok === '||' || tok === ';') break;
        add(rawTok);
      }
    }
  }
  return [...paths];
}

/** Characters that lose their glob / brace meaning when quoted, and stand-ins that keep them apart. */
const SHELL_PATTERN_CHARS = '*?[]{},';
const QUOTED_PATTERN_BASE = 0xe000;
/** Limits on what one command may expand to; beyond them the word counts as naming a secret. */
const WORD_EXPANSION_LIMIT = 256;
/** Characters over all readings, so neither many readings nor long words add up. */
const COMMAND_EXPANSION_LIMIT = 64 * 1024;
const MAX_BRACES_PER_WORD = 16;

const SENSITIVE_DOT_DIRS = ['.ssh', '.gnupg', '.gpg', '.aws', '.azure', '.gcloud', '.kube', '.docker', '.password-store'];
const SENSITIVE_DOT_FILES = ['.env', '.env.local', '.env.production', '.npmrc', '.pypirc', '.netrc', '.pgpass', '.my.cnf',
  '.passwd', '.bash_history', '.zsh_history', '.node_repl_history', '.python_history'];
/** `/proc/<pid>/` or `/proc/<pid>/task/<tid>/`; the id may itself be a glob or a variable. */
const PROC_PROCESS_DIR = /^\/proc\/(?:self|thread-self|\d+|(?=[^/]*[*?[$])[^/]+)\/(?:task\/[^/]+\/)?$/u;

/** Secret names a glob component may match, by where it stands and whether it ends the path. */
function sensitiveNamesFor(parent: string, component: string, last: boolean): readonly string[] {
  // Without dotglob a pattern has to spell the leading dot, so `*` never reaches a dot file.
  if (component.startsWith('.')) return last ? [...SENSITIVE_DOT_FILES, ...SENSITIVE_DOT_DIRS] : SENSITIVE_DOT_DIRS;
  if (parent.endsWith('.config/')) return ['gcloud'];
  if (!last) return [];
  if (parent === '/etc/') return ['passwd', 'shadow', 'gshadow', 'sudoers', 'hosts'];
  if (PROC_PROCESS_DIR.test(parent)) return ['environ'];
  // Project config: only non-owners need approval to read it, so this never adds a prompt for the owner.
  if (/^[zac]|ya?ml|config|plan/iu.test(component)) {
    const config = ['zhin.config.yml', 'zhin.config.yaml', 'zhin.config.json', 'ai.plan.yml', 'config.yml', 'config.yaml'];
    if (config.some(name => globMatches(component, name))) return config;
  }
  // Bare `*` or `*.json` would match key names too; only patterns that spell part of one count.
  return /^id|rsa|dsa|ed25519|^cred/iu.test(component)
    ? ['id_rsa', 'id_ed25519', 'id_ecdsa', 'id_dsa', 'credentials', 'credentials.json'] : [];
}

/** The path as written (normalised), or with its first glob that can name a secret replaced by that name. */
function resolveSensitiveGlob(word: string): string {
  // `../../etc/x` may reach the root from any depth, so it is judged as `/etc/x`. A
  // bare `*` there is taken for an ordinary sibling directory.
  const normalized = path.posix.normalize(word).replace(/\*{2,}/gu, '*')
    .replace(/^(?:\.\.\/)+(?=(?:etc|proc)\/|(?=[^/]*[a-z])[^/]*[*?[])/iu, '/');
  const components = normalized.split('/');
  let parent = '';
  for (let index = 0; index < components.length; index += 1) {
    let name = components[index]!;
    const last = index === components.length - 1;
    if (/[*?[]/u.test(name)) {
      const hit = sensitiveNamesFor(parent, name, last).find(candidate => globMatches(name, candidate));
      if (hit) return [parent + hit, ...components.slice(index + 1)].join('/');
      if (parent === '/') name = ['etc', 'proc'].find(candidate => globMatches(name, candidate)) ?? name;
    }
    parent += last ? name : `${name}/`;
  }
  return parent;
}

/**
 * The paths one raw shell word can name after quote removal, brace expansion and globbing. Globs
 * are not read from disk, so ordinary patterns (`src/*.ts`) stay as written and need no extra
 * confirmation. `budget` is shared by the words of a command and keeps the work bounded.
 */
function shellWordPaths(rawWord: string, budget: { left: number }): string[] {
  if (!/['"\\$*?[{]|\.\.|\/\/|\/\.\//u.test(rawWord)) return [rawWord];
  const pattern = unquoteToken(decodeAnsiCQuoting(rawWord), char => {
    const index = SHELL_PATTERN_CHARS.indexOf(char);
    return index < 0 ? char : String.fromCharCode(QUOTED_PATTERN_BASE + index);
  });
  let words: string[] | undefined = [pattern];
  if (/[*?[{]/u.test(pattern)) {
    const limit = Math.min(WORD_EXPANSION_LIMIT, Math.floor(budget.left / pattern.length));
    if (limit < 1 || pattern.split('{', MAX_BRACES_PER_WORD + 2).length > MAX_BRACES_PER_WORD + 1) words = undefined;
    else if (pattern.includes('{')) words = expandWord(pattern, limit);
    if (!words) {
      budget.left = 0;
      // Too many readings to check: judged like the most sensitive one.
      return [`${rawWord.slice(0, 80)}…/.env`];
    }
    budget.left -= words.length * pattern.length;
  }
  const paths = new Set<string>();
  for (const word of words) {
    for (const reading of [word, resolveSensitiveGlob(word)]) {
      paths.add(reading.replace(/[\ue000-\ue006]/gu, char => SHELL_PATTERN_CHARS[char.charCodeAt(0) - QUOTED_PATTERN_BASE]!));
    }
  }
  return [...paths];
}

interface PatternCommand {
  /** Short options that take a value; `e` and `f` supply the pattern where listed. */
  readonly short: string;
  /** Long options that take a value, with the number of words when it is not one. */
  readonly long: Readonly<Record<string, number>>;
}
const GREP_LONG = {
  '--regexp': 1, '--file': 1, '--include': 1, '--exclude': 1, '--exclude-dir': 1, '--exclude-from': 1, '--max-count': 1,
  '--after-context': 1, '--before-context': 1, '--context': 1,
};
const GREP: PatternCommand = { short: 'efABCmdD', long: GREP_LONG };
const RIPGREP: PatternCommand = {
  short: 'efABCmtTgjMrdE',
  long: { ...GREP_LONG, '--type': 1, '--type-not': 1, '--glob': 1, '--iglob': 1, '--max-depth': 1, '--replace': 1, '--threads': 1,
    '--max-columns': 1, '--sort': 1, '--sortr': 1, '--encoding': 1, '--max-filesize': 1, '--ignore-file': 1, '--engine': 1, '--colors': 1, '--context-separator': 1 },
};
const AWK: PatternCommand = { short: 'fvF', long: { '--file': 1, '--assign': 1, '--field-separator': 1 } };
/** Commands whose first operand is a pattern or program, not a file (unless an option supplies it). */
const PATTERN_FIRST_COMMANDS: Readonly<Record<string, PatternCommand>> = {
  grep: GREP, rg: RIPGREP, ag: { short: 'ABCGm', long: { '--ignore': 1 } }, ack: { short: 'ABCm', long: { '--type': 1 } },
  sed: { short: 'efl', long: { '--expression': 1, '--file': 1 } },
  awk: AWK, gawk: AWK, mawk: AWK,
  // `-f` makes the first operand the program file, so it takes no value of its own.
  jq: {
    short: 'L',
    long: { '--arg': 2, '--argjson': 2, '--slurpfile': 2, '--rawfile': 2, '--indent': 1, '--library-path': 1 },
  },
};
const FILE_VALUE_OPTION = /^--(?:file|slurpfile|rawfile|exclude-from|ignore-file)$/u;

/** Separates the pattern or program of a search command from the files it reads; option values are neither. */
function splitPatternOperands(baseCmd: string, args: readonly string[]): { pattern?: string; files: string[] } {
  const spec = PATTERN_FIRST_COMMANDS[baseCmd];
  const positional: string[] = [];
  const files: string[] = [];
  let supplied = !spec;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (arg === '--') { positional.push(...args.slice(i + 1)); break; }
    if (!arg.startsWith('-') || arg === '-') { positional.push(arg); continue; }
    if (!spec) continue;
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      const name = eq < 0 ? arg : arg.slice(0, eq);
      if (name === '--file' || name === '--from-file' || (name.length > 4 && ('--regexp'.startsWith(name) || '--expression'.startsWith(name)))) supplied = true;
      const count = eq < 0 ? spec.long[name] ?? 0 : 0;
      if (FILE_VALUE_OPTION.test(name)) files.push(eq < 0 ? args[i + count] ?? '' : arg.slice(eq + 1));
      i += count;
      continue;
    }
    if (baseCmd === 'jq' && arg.includes('f')) supplied = true;
    for (let j = 1; j < arg.length; j += 1) {
      const flag = arg[j]!;
      if (!spec.short.includes(flag)) continue;
      const value = arg.slice(j + 1) || (args[i += 1] ?? '');
      if (flag === 'e' || flag === 'f') supplied = true;
      if (flag === 'f') files.push(value);
      break;
    }
  }
  const pattern = supplied ? undefined : positional.shift();
  return { ...(pattern === undefined ? {} : { pattern }), files: [...files, ...positional] };
}

/** File operands of one pipeline segment as raw shell words, input redirections included. */
function fileOperandWords(segment: string, baseCmd: string, readsOperands: boolean): string[] {
  const scan = scanShellSegment(segment);
  if (!readsOperands) return scan.inputRedirects;
  const start = scan.words.findIndex(word => path.posix.basename(word) === baseCmd);
  const { files } = splitPatternOperands(baseCmd, scan.rawWords.slice(start + 1));
  return [...files.filter(word => word && !/^\d+$/u.test(word)), ...scan.inputRedirects];
}

/** 目录列出类命令 */
const BASH_LIST_COMMANDS: ReadonlySet<string> = new Set([
  'ls', 'tree', 'du',
]);

/** 语义中性命令 — 纯输出/状态命令，不影响管道是否只读 */
const BASH_NEUTRAL_COMMANDS: ReadonlySet<string> = new Set([
  'echo', 'printf', 'true', 'false', ':',
]);

export interface BashCommandClassification {
  /** 是否为搜索命令 */
  isSearch: boolean;
  /** 是否为读取命令 */
  isRead: boolean;
  /** 是否为列出命令 */
  isList: boolean;
  /** 综合判断：命令是否只读（搜索/读取/列出） */
  isReadOnly: boolean;
}

// ── Write / exec side-effect detection ──────────────────────────────

/** Wrappers that run the following command unchanged (mirrors exec-policy SAFE_WRAPPERS). */
const TRANSPARENT_WRAPPERS: ReadonlySet<string> = new Set([
  'timeout', 'time', 'nice', 'nohup', 'ionice', 'stdbuf', 'unbuffer',
]);

const FIND_SIDE_EFFECT_ACTION = /^-(delete|exec|execdir|ok|okdir|fprint.*|fls)$/;
/** sed flags that neither edit in place nor load a script file. */
const SED_SAFE_SHORT_FLAGS = /^-[nErsuz]+$/;
const SED_SAFE_LONG_FLAGS: ReadonlySet<string> = new Set([
  '--quiet', '--silent', '--regexp-extended', '--separate', '--unbuffered', '--null-data', '--posix',
]);
const SED_ADDRESS = String.raw`(?:\d+|\$|/[^/\\]*/)`;
/** One sed command that cannot write (`w`), execute (`e`) or read arbitrary files. */
const SED_SAFE_COMMAND = new RegExp(
  String.raw`^\s*(?:${SED_ADDRESS}(?:,${SED_ADDRESS})?)?\s*!?\s*(?:[pdDqgGhHnNxl=]|s([/|,#:@])[^\\]*?\1[^\\]*?\1[gpiI\d]*)\s*$`,
);

function isSedScriptReadOnly(script: string): boolean {
  return script.split(';').every(command => {
    if (!command.trim()) return true;
    const match = SED_SAFE_COMMAND.exec(command);
    if (!match) return false;
    // A substitution must contain its delimiter exactly three times, otherwise flags are ambiguous.
    const delimiter = match[1];
    return !delimiter || command.split(delimiter).length === 4;
  });
}

function isSedInvocationReadOnly(args: readonly string[]): boolean {
  let scriptSeen = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '-e' || arg === '--expression' || /^-[nErsuz]*e$/.test(arg)) {
      const script = args[++i];
      if (script === undefined || !isSedScriptReadOnly(script)) return false;
      scriptSeen = true;
      continue;
    }
    if (arg.startsWith('--expression=')) {
      if (!isSedScriptReadOnly(arg.slice('--expression='.length))) return false;
      scriptSeen = true;
      continue;
    }
    if (arg.startsWith('-') && arg !== '-') {
      if (!SED_SAFE_SHORT_FLAGS.test(arg) && !SED_SAFE_LONG_FLAGS.has(arg)) return false;
      continue;
    }
    if (!scriptSeen) {
      if (!isSedScriptReadOnly(arg)) return false;
      scriptSeen = true;
    }
  }
  return true;
}

function countOperands(args: readonly string[]): number {
  return args.filter(arg => arg === '-' || !arg.startsWith('-')).length;
}

/** Commands that are never read-only even though they look like filters. */
const NEVER_READ_ONLY_COMMANDS: ReadonlySet<string> = new Set([
  'awk', 'gawk', 'mawk', 'tee', 'xargs',
]);

/**
 * Per-command arguments that turn a normally read-only command into one that writes files
 * or runs another program. Returns true when the invocation has such a side effect.
 */
const COMMAND_SIDE_EFFECTS: Readonly<Record<string, (args: readonly string[]) => boolean>> = {
  find: args => args.some(arg => FIND_SIDE_EFFECT_ACTION.test(arg)),
  sed: args => !isSedInvocationReadOnly(args),
  sort: args => args.some(arg => /^-[A-Za-z]*o/.test(arg) || arg.startsWith('--output') || arg.startsWith('--compress-program')),
  // `uniq IN OUT` and `xxd IN OUT` write their second operand.
  uniq: args => countOperands(args) > 1,
  xxd: args => countOperands(args) > 1,
  tree: args => args.some(arg => arg === '-o' || arg.startsWith('--output')),
  file: args => args.some(arg => /^-[A-Za-z]*C/.test(arg) || arg === '--compile'),
  rg: args => args.some(arg => arg.startsWith('--pre') || arg.startsWith('--hostname-bin')),
  ag: args => args.some(arg => arg.startsWith('--pager')),
  less: args => args.some(arg => /^-[A-Za-z]*[oO]/.test(arg) || /^--log-file/i.test(arg)),
  // Older ack evaluates `--output` as Perl.
  ack: args => args.some(arg => arg.startsWith('--pager') || arg.startsWith('--output')),
  // `printf -v NAME` assigns a variable; an array subscript in NAME is evaluated and can run commands
  // (`printf -v 'a[$(id)]' x`), and `-v PATH` changes what later segments run.
  printf: args => args.some(arg => arg.startsWith('-v')),
  // Follows the file forever: never finishes on its own.
  tail: args => args.some(arg => /^-[A-Za-z]*[fF]/.test(arg) || arg.startsWith('--follow')),
};

/**
 * Expansions whose subscript or arithmetic bash evaluates even when the command substitution in it is
 * single-quoted (`echo ${a['$(id)']}`, `$[ ... ]`), so `findUnsafeShellSyntax` cannot see the command.
 */
function hasEvaluatedExpansion(segment: string): boolean {
  if (segment.includes('$[')) return true;
  // One pass (no regex backtracking on `${${${...`): a `[` before the `}` that closes a `${`.
  // A later `${` before `close` shares the same `close` and the same check, so the search resumes after it.
  let start = segment.indexOf('${');
  while (start !== -1) {
    const close = segment.indexOf('}', start + 2);
    if (close === -1) return segment.includes('[', start + 2);
    if (segment.slice(start + 2, close).includes('[')) return true;
    start = segment.indexOf('${', close + 1);
  }
  return false;
}

/** bash opens `/dev/tcp/host/port` and `/dev/udp/...` as network sockets (and resolves the host name). */
const NETWORK_DEVICE_PATH = /\/dev\/(?:tcp|udp)\//u;

function isBenignRedirectTarget(target: string): boolean {
  return target === '/dev/null' || /^&(\d+|-)$/.test(target);
}

/**
 * Detect shell syntax or arguments that make a single command (one pipe segment) write files,
 * run in the background or execute another program. Returns the reason, or undefined when the
 * segment has no such side effect. Quote-aware: `grep '>' file` and `echo "a & b"` are clean.
 */
export function findBashWriteOrExecRisk(segment: string): string | undefined {
  const unsafeSyntax = findUnsafeShellSyntax(segment);
  if (unsafeSyntax) return unsafeSyntax;
  const scan = scanShellSegment(segment);
  if (!scan.balanced) return '命令引号未闭合，无法判定是否只读。';
  if (scan.hasProcessSubstitution) return '命令含进程替换，可执行任意命令。';
  if (scan.hasBackground) return '命令含后台执行符 &。';
  if (scan.hasParenthesis) return '命令含未加引号的括号（函数定义、子 shell 等），可执行任意命令。';
  if (scan.hasFdVariableRedirect) return '命令含 {变量}重定向，会给变量赋值并求值下标。';
  const evaluated = findEvaluatedExpansion(segment);
  if (evaluated) return evaluated;
  for (const source of scan.inputRedirects) {
    const reason = findUnsafeInputRedirect(source);
    if (reason) return reason;
  }
  if (hasEvaluatedExpansion(segment)) return '命令含带下标或算术求值的展开，可执行任意命令。';
  if (NETWORK_DEVICE_PATH.test(segment)) return '命令访问 /dev/tcp 或 /dev/udp，会建立网络连接。';
  const writeTarget = scan.outputRedirects.find(target => !isBenignRedirectTarget(target));
  if (writeTarget !== undefined) return `命令含输出重定向（写入 ${writeTarget || '文件'}）。`;

  let i = 0;
  while (i < scan.words.length && isEnvAssignmentToken(scan.rawWords[i]!)) {
    if (!BENIGN_ENV_ASSIGNMENT.test(scan.rawWords[i]!)) {
      return `命令前缀设置了环境变量 ${scan.rawWords[i]!.split('=')[0]}，可改变实际执行的程序。`;
    }
    i++;
  }
  // Skip transparent wrappers and their flags / duration operands, like stripSafeWrappers does.
  for (let depth = 0; depth < 5 && i < scan.words.length - 1 && TRANSPARENT_WRAPPERS.has(scan.words[i]!); depth++) {
    let j = i + 1;
    while (j < scan.words.length && /^(-[A-Za-z0-9]|[0-9]+[smhd]?$)/.test(scan.words[j]!)) j++;
    if (j >= scan.words.length) break;
    i = j;
  }
  const baseCmd = scan.words[i];
  if (!baseCmd) return undefined;
  const args = scan.words.slice(i + 1);
  if (NEVER_READ_ONLY_COMMANDS.has(baseCmd)) return `命令「${baseCmd}」可写文件或执行其它程序。`;
  if (COMMAND_SIDE_EFFECTS[baseCmd]?.(args)) return `命令「${baseCmd}」的参数会写文件或执行其它程序。`;
  return undefined;
}

/**
 * 对 bash 命令进行读/写分类。
 *
 * 对管道/复合命令（如 `cat file | grep pattern`），所有非中性部分
 * 都必须是搜索/读/列出类，且任何一段都不能含写入/执行副作用
 * （输出重定向、后台 `&`、进程/命令替换、`find -delete`、`sed -i` 等），整条命令才算只读。
 */
export function classifyBashCommand(command: string): BashCommandClassification {
  const notReadOnly: BashCommandClassification = { isSearch: false, isRead: false, isList: false, isReadOnly: false };
  const trimmed = command.trim();
  if (findUnsafeShellSyntax(trimmed)) return notReadOnly;
  const parts = splitCompoundCommand(trimmed).flatMap(part => splitPipeSegments(part));

  let hasSearch = false;
  let hasRead = false;
  let hasList = false;
  let hasNonNeutral = false;

  for (const part of parts) {
    if (findBashWriteOrExecRisk(part)) return notReadOnly;
    const baseCmd = scanShellSegment(part).words[0];
    if (!baseCmd) continue;

    // 跳过中性命令
    if (BASH_NEUTRAL_COMMANDS.has(baseCmd)) continue;

    hasNonNeutral = true;
    if (BASH_SEARCH_COMMANDS.has(baseCmd)) hasSearch = true;
    else if (BASH_READ_COMMANDS.has(baseCmd)) hasRead = true;
    else if (BASH_LIST_COMMANDS.has(baseCmd)) hasList = true;
    else {
      // 包含非只读命令 → 整条命令不是只读
      return notReadOnly;
    }
  }

  // 全部中性命令（如 echo "hi"）— 视为只读
  if (!hasNonNeutral) {
    return { isSearch: false, isRead: false, isList: false, isReadOnly: true };
  }

  return {
    isSearch: hasSearch,
    isRead: hasRead,
    isList: hasList,
    isReadOnly: hasSearch || hasRead || hasList,
  };
}

// ── 文件 mtime 比对──────────────

/**
 * 检查文件在读取后是否被修改。
 * @returns true 表示文件已被修改（stale），应中止编辑
 */
export function isFileStale(savedMtime: number, currentMtime: number): boolean {
  // 允许 1ms 的精度误差
  return Math.abs(currentMtime - savedMtime) > 1;
}

// ── 命令参数转义 ────────────────────────────────────────────────────

/**
 * 安全地转义 shell 参数，防止命令注入。
 * 用单引号包裹，内部单引号用 '\'' 转义。
 */
export function shellEscape(arg: string): string {
  return "'" + arg.replace(/'/g, "'\\''") + "'";
}
