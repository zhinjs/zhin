/**
 * 统一网络安全策略 — SSRF 防护、域名白名单、网络命令检测
 *
 * 合并了原散落在 web-fetch-tool.ts / sandbox.ts / exec-policy.ts 中的
 * 网络安全检查逻辑，作为单一事实来源。
 */

// ── 网络命令模式 ──────────────────────────────────────────────────────

/** 网络命令模式（当 enableNetwork: false 时阻断） */
export const NETWORK_COMMAND_PATTERNS: ReadonlyArray<RegExp> = [
  /\bcurl\s+/,
  /\bwget\s+/,
  /\bnc\s+/,
  /\bnetcat\s+/,
  /\bssh\s+/,
  /\bscp\s+/,
  /\brsync\s+/,
  /\bping\s+/,
  /\bdig\s+/,
  /\bnslookup\s+/,
  /\bhost\s+/,
  /\btraceroute\s+/,
  /\bnmap\s+/,
  /\bhttp\s+/,
  /\bhttps\s+/,
];

// ── SSRF 防护 ─────────────────────────────────────────────────────────

import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import {
  hostnameMatchesList,
  isBlockedIpAddress,
  isBlockedSsrfHostname,
} from '@zhin.js/kernel';
import { BENIGN_ENV_ASSIGNMENT, scanShellSegment } from './shell-syntax.js';

// The address rules live in `@zhin.js/kernel` so the IM core and adapters share them (#1250 第 46 批).
export {
  checkUrlNetworkAccess,
  hostnameMatchesList,
  isBlockedIpAddress,
  isBlockedSsrfHostname,
  NetworkAccessDeniedError,
} from '@zhin.js/kernel';
export type { UrlNetworkPolicyConfig } from '@zhin.js/kernel';

/**
 * True when `hostname` resolves to at least one private/loopback/metadata address.
 * For callers that cannot use the DNS-pinned `TurnNetworkClient`: it closes the
 * "public name, private A record" hole of string-only URL checks, but the later
 * connection re-resolves, so it is weaker than pinning. An unresolvable name is
 * reported as not blocked — the request itself will fail.
 */
export async function hostnameResolvesToBlockedAddress(
  hostname: string,
  resolve: (host: string) => Promise<ReadonlyArray<{ address: string }>> = host => dnsLookup(host, { all: true, verbatim: true }),
): Promise<boolean> {
  const host = hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) return isBlockedIpAddress(host);
  try {
    return (await resolve(host)).some(entry => isBlockedIpAddress(entry.address));
  } catch {
    return false;
  }
}

// ── URL 提取 ───────────────────────────────────────────────────────────

const URL_PATTERN = /https?:\/\/[^\s'"`&|;)}\]]+/gi;

/** 从命令中提取所有 URL（小写） */
export function extractUrlsFromCommand(command: string): string[] {
  return (command.match(URL_PATTERN) || []).map(u => u.toLowerCase());
}

// ── 网络命令目标提取 ───────────────────────────────────────────────────

const BARE_HOST_ARG = /^(?:\[[0-9a-f:.]+\]|[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.?)(?::\d+)?(?:[/?#].*)?$/i;

/**
 * Every hostname a curl/wget command may contact: all scheme-qualified URLs plus bare
 * `host[:port][/path]` positional arguments, which curl/wget treat as `http://host`.
 * Option values that merely look like a host are included too — over-inclusion only
 * matters when such a value names a blocked address, which fails closed.
 */
const URL_TERMINATORS: ReadonlySet<string> = new Set(['\'', '"', '`', '&', '|', ';', ')', '}', ']']);
const MAX_SCHEME_LENGTH = 32;

/**
 * Every `scheme://rest` run in a command, found with index scans instead of a regex:
 * a pattern such as `[a-z][a-z0-9+.-]*:\/\/…` is quadratic on a long run of scheme characters.
 */
function findUrlCandidates(command: string): string[] {
  const candidates: string[] = [];
  let from = 0;
  for (;;) {
    const separator = command.indexOf('://', from);
    if (separator < 0) break;
    let start = separator;
    while (start > 0 && separator - start < MAX_SCHEME_LENGTH && /[a-z0-9+.-]/i.test(command[start - 1]!)) start--;
    // A scheme starts with a letter.
    while (start < separator && !/[a-z]/i.test(command[start]!)) start++;
    let end = separator + 3;
    while (end < command.length && !URL_TERMINATORS.has(command[end]!) && !/\s/.test(command[end]!)) end++;
    if (start < separator && end > separator + 3) candidates.push(command.slice(start, end));
    from = Math.max(end, separator + 3);
  }
  return candidates;
}

export function extractNetworkCommandHostnames(command: string): string[] {
  const hostnames = new Set<string>();
  const add = (candidate: string) => {
    try {
      const hostname = new URL(candidate).hostname;
      if (hostname) hostnames.add(hostname);
    } catch {
      // not a parsable URL
    }
  };
  for (const url of findUrlCandidates(command)) add(url);
  const invocation = findNetworkToolInvocation(command);
  if (invocation) {
    // `--url host` and a proxy are contacted as well; both may omit the scheme.
    for (const [name, value] of networkOptions(invocation.tool, invocation.args)) {
      // Only `http` URLs have numeric hosts canonicalised, so a proxy scheme is replaced for the check.
      if (value && (name === '--url' || PROXY_OPTIONS.has(name))) add(`http://${value.replace(/^[a-z0-9+.-]+:\/\//iu, '')}`);
    }
    for (const word of positionalNetworkArgs(invocation.tool, invocation.args)) {
      if (word.includes('://') || !BARE_HOST_ARG.test(word)) continue;
      add(`http://${word}`);
    }
  }
  return [...hostnames];
}

// ── 数据外泄检测 ───────────────────────────────────────────────────────

/** Short options that consume a value; the rest of a short cluster (or the next word) belongs to them. */
const SHORT_VALUE_OPTIONS: Readonly<Record<'curl' | 'wget', string>> = {
  curl: 'AbcCdDeEFHKmoPQrtTuUwxXyYz',
  wget: 'aABDeiIloOPQRtTUwX',
};
/** Common long options written as `--name value`; `--url` is absent on purpose (its value is a target). */
const LONG_VALUE_OPTIONS: ReadonlySet<string> = new Set([
  '--output', '--header', '--request', '--user', '--user-agent', '--referer', '--cookie', '--cookie-jar',
  '--max-time', '--connect-timeout', '--retry', '--retry-delay', '--write-out', '--range', '--cacert',
  '--cert', '--key', '--data', '--data-raw', '--data-binary', '--data-ascii', '--data-urlencode', '--json',
  '--form', '--form-string', '--upload-file', '--output-dir', '--max-filesize', '--limit-rate',
  '--output-document', '--output-file', '--directory-prefix', '--timeout', '--tries', '--wait',
  // curl
  '--url-query', '--dump-header', '--stderr', '--trace', '--trace-ascii', '--etag-save', '--etag-compare', '--proxy',
  '--preproxy', '--proxy-user', '--proxy-header', '--socks4', '--socks4a', '--socks5', '--socks5-hostname', '--noproxy',
  '--interface', '--local-port', '--oauth2-bearer', '--aws-sigv4', '--proto', '--proto-redir', '--proto-default',
  '--tls-max', '--ciphers', '--pinnedpubkey', '--capath', '--cert-type', '--key-type', '--pass', '--libcurl',
  '--speed-limit', '--speed-time', '--max-redirs', '--retry-max-time', '--keepalive-time', '--expect100-timeout',
  '--continue-at', '--time-cond', '--request-target', '--quote',
  // wget
  '--post-data', '--post-file', '--body-data', '--body-file', '--method', '--accept', '--reject', '--accept-regex',
  '--reject-regex', '--password', '--http-user', '--http-password', '--proxy-password', '--domains', '--exclude-domains',
  '--level', '--quota', '--read-timeout', '--dns-timeout', '--waitretry', '--save-cookies', '--load-cookies', '--base',
  '--cut-dirs', '--include-directories', '--exclude-directories', '--restrict-file-names', '--certificate',
  '--private-key', '--ca-certificate', '--ca-directory', '--max-redirect', '--start-pos', '--bind-address',
  '--append-output', '--default-page', '--prefer-family', '--secure-protocol', '--rejected-log', '--warc-file',
]);

/** Listed for curl, but flags of wget (`--cookie` abbreviates `--cookies`). */
const WGET_FLAGS: ReadonlySet<string> = new Set(['--cookie', '--proxy']);

function takesLongValue(tool: 'curl' | 'wget', option: string): boolean {
  return LONG_VALUE_OPTIONS.has(option) && !(tool === 'wget' && WGET_FLAGS.has(option));
}

function findNetworkToolInvocation(command: string): { tool: 'curl' | 'wget'; args: string[] } | undefined {
  const { words } = scanShellSegment(command);
  const start = words.findIndex(word => /(?:^|\/)(?:curl|wget)$/.test(word));
  if (start < 0) return undefined;
  return { tool: words[start]!.endsWith('wget') ? 'wget' : 'curl', args: words.slice(start + 1) };
}

/** Arguments that are not options or option values. Unknown long options do not consume a value (over-inclusive). */
function positionalNetworkArgs(tool: 'curl' | 'wget', args: readonly string[]): string[] {
  const positional: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const word = args[i]!;
    if (word.startsWith('--')) {
      if (!word.includes('=') && takesLongValue(tool, word)) i++;
      continue;
    }
    if (word.startsWith('-') && word.length > 1) {
      const valueFlag = [...word.slice(1)].findIndex(flag => SHORT_VALUE_OPTIONS[tool].includes(flag));
      // Value attached to the cluster (`-ofile`) stays in this word; otherwise it is the next word.
      if (valueFlag >= 0 && valueFlag === word.length - 2) i++;
      continue;
    }
    positional.push(word);
  }
  return positional;
}

/**
 * Whether `option`, as typed, is `name`. curl and wget accept unambiguous abbreviations, so
 * `--data-bin` is `--data-binary`; anything shorter than two letters is ambiguous for both.
 */
function isLongOption(option: string, name: string): boolean {
  if (option === name) return true;
  // `--url` is an option of its own, not short for `--url-query`.
  return option.length >= 4 && option !== '--url' && !LONG_VALUE_OPTIONS.has(option) && name.startsWith(option);
}

const CURL_DATA_LONG_OPTIONS: ReadonlySet<string> = new Set([
  '--data', '--data-binary', '--data-ascii', '--data-urlencode', '--json',
]);

function uploadsLocalFile(tool: 'curl' | 'wget', words: readonly string[]): boolean {
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    if (word.startsWith('--')) {
      const eq = word.indexOf('=');
      const name = eq >= 0 ? word.slice(0, eq) : word;
      const value = eq >= 0 ? word.slice(eq + 1) : words[i + 1] ?? '';
      if (['--upload-file', '--post-file', '--body-file'].some(option => isLongOption(name, option))) return true;
      // `--data-urlencode name@file` also reads a file.
      if (/^[^=]*@/u.test(value) && isLongOption(name, '--data-urlencode')) return true;
      if (value.startsWith('@') && [...CURL_DATA_LONG_OPTIONS].some(option => isLongOption(name, option))) return true;
      if (isLongOption(name, '--form') && /=[@<]/.test(value)) return true;
      continue;
    }
    if (tool !== 'curl' || !word.startsWith('-') || word.length < 2) continue;
    for (let j = 1; j < word.length; j++) {
      const flag = word[j]!;
      const value = word.slice(j + 1) || words[i + 1] || '';
      if (flag === 'T') return true;
      if (flag === 'd' && value.startsWith('@')) return true;
      if (flag === 'F' && /=[@<]/.test(value)) return true;
      if (SHORT_VALUE_OPTIONS.curl.includes(flag)) break;
    }
  }
  return false;
}

/**
 * 检测 curl/wget 上传本地文件的数据外泄模式：
 * `-d @file` / `-d@file` / `--data* @file` / `-F name=@file` / `-T file` / `--upload-file`，
 * 以及 wget `--post-file` / `--body-file`。
 */
export function isDataExfiltrationAttempt(command: string): boolean {
  const invocation = findNetworkToolInvocation(command);
  if (invocation && uploadsLocalFile(invocation.tool, invocation.args)) return true;
  // Fallback for curl nested in another command's argument (e.g. `sh -c "curl -d @f …"`):
  // split on whitespace and quotes (linear) and run the same token check after each `curl` word.
  const words = command.split(/[\s'"`]+/);
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!.toLowerCase();
    if ((word === 'curl' || word.endsWith('/curl')) && uploadsLocalFile('curl', words.slice(i + 1))) return true;
  }
  return false;
}

// ── 危险选项 ───────────────────────────────────────────────────────────

/**
 * curl / wget options that load further options or code, or send the request somewhere other than
 * the URL that was checked.
 */
const UNCHECKABLE_LONG_OPTIONS: Readonly<Record<'curl' | 'wget', readonly string[]>> = {
  curl: ['--config', '--unix-socket', '--abstract-unix-socket', '--resolve', '--connect-to', '--variable', '--expand-',
    '--netrc', '--netrc-file', '--netrc-optional', '--engine', '--dns-servers', '--doh-url', '--etag-compare'],
  wget: ['--input-file', '--execute', '--config', '--use-askpass'],
};
const UNCHECKABLE_SHORT_OPTIONS: Readonly<Record<'curl' | 'wget', string>> = { curl: 'Kn', wget: 'ie' };
/** curl options whose `@value` is read from a file (`--url-query` also takes `name@file`). */
const FILE_VALUE_LONG_OPTIONS = ['--header', '--proxy-header', '--write-out'];
const PROXY_OPTIONS: ReadonlySet<string> = new Set([
  'x', '--proxy', '--preproxy', '--socks4', '--socks4a', '--socks5', '--socks5-hostname', '--proxy1.0',
]);

/** Options of a curl / wget invocation as `[name, value]`; a short cluster is split up. */
function networkOptions(tool: 'curl' | 'wget', args: readonly string[]): Array<readonly [string, string]> {
  const options: Array<readonly [string, string]> = [];
  for (let i = 0; i < args.length; i++) {
    const word = args[i]!;
    if (word.startsWith('--')) {
      const eq = word.indexOf('=');
      options.push(eq >= 0 ? [word.slice(0, eq), word.slice(eq + 1)] : [word, args[i + 1] ?? '']);
      if (eq < 0 && takesLongValue(tool, word)) i++;
      continue;
    }
    if (!word.startsWith('-')) continue;
    for (let j = 1; j < word.length; j++) {
      const flag = word[j]!;
      const takesValue = SHORT_VALUE_OPTIONS[tool].includes(flag);
      if (!takesValue) { options.push([flag, '']); continue; }
      // The value is the rest of the cluster, else the next word, which is then not an option.
      options.push([flag, word.slice(j + 1) || (args[++i] ?? '')]);
      break;
    }
  }
  return options;
}

/** Why a curl / wget / dig command cannot be judged by its URLs alone; undefined when it can. */
function findUncheckableNetworkUse(command: string): string | undefined {
  const { words } = scanShellSegment(command);
  const dig = words.findIndex(word => /(?:^|\/)dig$/u.test(word));
  if (dig >= 0 && words.slice(dig + 1).some(word => /^-f/u.test(word))) return 'dig -f 会把文件内容作为查询发出';
  const invocation = findNetworkToolInvocation(command);
  if (!invocation) return undefined;
  const { tool, args } = invocation;
  const start = words.length - args.length - 1;
  // LD_PRELOAD, CURL_HOME, http_proxy … change what runs or where the request goes.
  if (words.slice(0, start).some(word => /^[A-Za-z_]\w*=/u.test(word) && !BENIGN_ENV_ASSIGNMENT.test(word))) return `${tool} 前带环境变量赋值`;
  for (const [name, value] of networkOptions(tool, args)) {
    const long = name.startsWith('--');
    if (long
      ? UNCHECKABLE_LONG_OPTIONS[tool].some(option => (option.endsWith('-') ? name.startsWith(option) : isLongOption(name, option)))
      : UNCHECKABLE_SHORT_OPTIONS[tool].includes(name)) return `选项 ${long ? name : `-${name}`}`;
    if (tool !== 'curl') continue;
    const readsFile = long
      ? (value.startsWith('@') && FILE_VALUE_LONG_OPTIONS.some(option => isLongOption(name, option)))
        || (/^[^=]*@/u.test(value) && isLongOption(name, '--url-query'))
      : value.startsWith('@') && (name === 'H' || name === 'w');
    if (readsFile) return `选项 ${long ? name : `-${name}`} 会读取本地文件`;
  }
  for (const word of positionalNetworkArgs(tool, args)) {
    const scheme = /^([a-z][a-z0-9+.-]*):\//iu.exec(word)?.[1]?.toLowerCase();
    if (scheme && scheme !== 'http' && scheme !== 'https') return `协议 ${scheme}`;
    // Host part only: a pattern or variable in the path cannot change where the request goes.
    const authority = /^(?:[^/]*:\/\/)?[^/?#]*/u.exec(word)![0];
    if (/[{}[\]$]/u.test(authority.replace(/\[[0-9a-f:.]+\](?=:\d+$|$)/iu, ''))) return '主机名里含变量或通配';
  }
  return undefined;
}

// ── 网络命令访问控制 ───────────────────────────────────────────────────

export interface NetworkPolicyConfig {
  enableNetwork?: boolean;
  allowedDomains?: string[];
}

/** Per-tool-call network narrowing passed to the policy facade. */
export interface ToolNetworkPolicy {
  httpsOnly?: boolean;
  allowedDomains?: readonly string[];
}

/**
 * 检查网络命令访问权限（sandbox 层）
 * - enableNetwork: false → 阻断所有网络命令
 * - enableNetwork: true + allowedDomains → 仅允许指定域名
 */
export function checkNetworkCommandAccess(
  command: string,
  config: NetworkPolicyConfig,
): { allowed: boolean; reason?: string } {
  // 网络未启用时，阻断所有网络命令
  if (!config.enableNetwork) {
    for (const pattern of NETWORK_COMMAND_PATTERNS) {
      if (pattern.test(command)) {
        const cmd = command.match(pattern)?.[0]?.trim() || 'network command';
        return {
          allowed: false,
          reason: `沙箱网络未启用，禁止执行网络命令: ${cmd}（配置 enableNetwork: true 以允许）`,
        };
      }
    }
    return { allowed: true };
  }

  // 网络已启用但有域名白名单时，校验 URL
  if (config.allowedDomains && config.allowedDomains.length > 0) {
    const hostnames = extractNetworkCommandHostnames(command);
    if (hostnames.length === 0) {
      // 网络命令必须包含可校验的 URL
      const hasNetworkCommand = NETWORK_COMMAND_PATTERNS.some(pattern => pattern.test(command));
      if (hasNetworkCommand) {
        return {
          allowed: false,
          reason: `启用 allowedDomains 时，网络命令必须包含可校验的 URL（如 http://example.com）`,
        };
      }
      return { allowed: true };
    }

    for (const hostname of hostnames) {
      if (!hostnameMatchesList(hostname, config.allowedDomains)) {
        return {
          allowed: false,
          reason: `域名 ${hostname} 不在允许列表中（允许: ${config.allowedDomains.join(', ')}）`,
        };
      }
    }
  }

  return { allowed: true };
}

// ── exec-policy 层网络命令 URL 校验 ────────────────────────────────────

/**
 * 校验 exec-policy 允许的网络命令（curl/wget）的 URL 安全性
 * - 阻断数据外泄模式（curl -d @file / -F f=@file / -T file …）
 * - 阻断无法按 URL 校验的选项（配置文件、改写连接目标、读取本地文件 …）
 * - 阻断 SSRF 目标（内网/元数据端点）
 */
export function validateNetworkCommandUrl(command: string): { safe: boolean; reason?: string } {
  // 数据外泄检测
  if (isDataExfiltrationAttempt(command)) {
    return {
      safe: false,
      reason: '检测到潜在数据外泄模式（curl/wget 上传本地文件：-d @file、-F name=@file、-T file 等）。',
    };
  }

  const uncheckable = findUncheckableNetworkUse(command);
  if (uncheckable) {
    return { safe: false, reason: `网络命令被拒绝：${uncheckable}，无法按 URL 校验实际访问的目标。请改用普通的 http(s) 请求。` };
  }

  // SSRF 检测 — every URL and bare host argument, not just the first one
  for (const hostname of extractNetworkCommandHostnames(command)) {
    if (isBlockedSsrfHostname(hostname)) {
      return {
        safe: false,
        reason: `URL 目标 ${hostname} 属于内网/私有/危险地址，已被 SSRF 防护拦截。`,
      };
    }
  }

  return { safe: true };
}
