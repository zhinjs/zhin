/**
 * `attention.list` (Console 「需要你处理」): gathers what waits for an operator from existing runtime
 * state and filters it by what the caller may view.
 *
 * | kind | source | needs |
 * |---|---|---|
 * | `login.pending` | LoginAssist pending tasks | `endpoint.view` on that account |
 * | `endpoint.offline` | Endpoint registry (offline, not stopped, no login task; or start `failed` / `retrying`, with `lastError`) | `endpoint.view` on that account |
 * | `endpoint.config-drift` | `zhin.config.yml` `endpoints` vs persisted accounts (#1250) | `endpoint.view` on that adapter instance |
 * | `plugin.error` / `plugin.config` | plugin management `inspect` of declared plugins | `feature.view` |
 * | `command.conflict` | Command index routes skipped because another registration holds them (#1250) | `feature.view` |
 * | `plugin.dependencies` | one project-wide dependency graph check per read (one item, not one per plugin) | `feature.view` |
 * | `config.invalid` / `config.apply-failed` / `config.literal-secrets` | configuration store | `ops.config.read` |
 * | `tool-approval.pending` | the Agent Root's tool approval queue | `tool_approvals:read` or `ops:approve` |
 * | `mcp.disconnected` | Agent MCP servers whose last connect failed (not those still waiting for their first connect) | `status.view` |
 * | `mcp.unbound` | Agent MCP servers that are connected but bound by no Agent in `ai.agents.<name>.mcpServers` (#1250) | `status.view` |
 * | `speech.unavailable` | Speech Host: a configured speech feature whose external command cannot run (`edge-tts`, #1250) | `status.view` |
 * | `inference.account` | Host model accounts: reauthorize / disconnected / uncertain / preparation failed (#1270) | `agent.view` |
 * | `config.ineffective` | `purposes.agents.<key>` choices the runtime ignores (#1270) | `agent.view` |
 * | `logs.errors` | SystemLog error rows | `status.view` |
 * | `schedule.unschedulable` | enabled persistent schedule jobs without a next run | `ops.schedule.read` |
 * | `chat-roles.no-owner` / `chat-roles.imported` / `chat-roles.import-pending` | chat role store + migration record (ADR 0060) | global `iam.manage` |
 *
 * While the instance is still starting (its Root does not accept generation operations), the list
 * answers `status: 'starting'` without reading any source or logging per source (#1270). Reasons
 * restored from the runtime failure journal (`.zhin/runtime-failures.json`) are marked
 * 「重启前记录」.
 *
 * Text is localized for the request's `locale` (task catalog pattern); dynamic Host text (issues,
 * error messages, ids) is inserted verbatim, except configuration parse errors, which are reduced to
 * file + position + kind. `since` is the source's own start time when it has one (login task,
 * approval card, latest error), otherwise when this Host first observed it.
 *
 * Accounts and login tasks are read live; plugins, configuration, MCP and logs are shared between
 * requests through {@link AttentionSourceCache} (raw reads only — filtering is per caller).
 */
import {
  ATTENTION_RPC,
  CONSOLE_PERMISSIONS,
  attentionItemId,
  attentionRevision,
  compareAttentionItems,
  isConsoleAttentionRpcType,
  type ConsoleAttentionItem,
  type ConsoleAttentionItemState,
  type ConsoleAttentionKind,
  type ConsoleAttentionList,
  type ConsoleAttentionReason,
  type ConsoleAttentionPersonLink,
  type ConsoleAttentionSeverity,
  type ConsoleAttentionSubject,
  type ConsoleConfigSource,
  type ConsoleScopeTarget,
} from '@zhin.js/console';
import { basename, isAbsolute, relative, resolve, sep } from 'node:path';
import { createTranslator, formatList, resolveLocale, type Locale } from '@zhin.js/kernel';

// ---------------------------------------------------------------- sources

export interface AttentionLoginTask {
  readonly id: string;
  readonly adapter: string;
  readonly endpointKey: string;
  /** Canonical id of the Endpoint the task belongs to, when the Adapter captured it. */
  readonly canonicalId?: string;
  readonly type: string;
  readonly createdAt: number;
}

/**
 * One account. An account is addressed by `adapter` + `name` everywhere the Console authorizes
 * and links it: endpoint-scoped role bindings are written as `<adapter>/<name>`, scope pages live
 * at `/scope/<adapter>/<name>` and their RPCs send `{ adapter, endpointKey: name }`.
 */
export interface AttentionEndpoint {
  /** Canonical Endpoint id (matches login tasks; never shown or used for authorization). */
  readonly id?: string;
  /**
   * Adapter type of the canonical Endpoint (`endpoint.list` row `endpoint.adapter`); only used to
   * honour account bindings written before 1.2.x as `<endpoint.adapter>/<canonical id>`.
   */
  readonly adapterType?: string;
  /** Adapter alias (Console scope segment, `endpoint.list` row `adapter`). */
  readonly adapter: string;
  /** Account name (Console scope segment, `endpoint.list` row `name`). */
  readonly name: string;
  readonly connected: boolean;
  readonly phase: string;
  readonly transportState: string;
  /** An unfinished login flow of this account waits for a person (ADR 0058). */
  readonly pendingLogin?: boolean;
  /** Started and accepting events (the Adapter admitted it), whatever its transport reports (#1250). */
  readonly admitted?: boolean;
  /** Start attempts of the current background supervision (0 = none pending). */
  readonly startAttempt?: number;
  /** Epoch milliseconds of the next automatic start retry. */
  readonly nextRetryAt?: number;
  /** Classified, redacted reason of the last failed start (#1250). */
  readonly lastError?: Readonly<{ category: string; message: string; at?: number;
    /** From the runtime failure journal: observed before the last restart (#1270). */
    restored?: boolean }>;
}

/** One adapter instance whose configuration file accounts differ from the persisted ones (#1250). */
export interface AttentionEndpointDrift {
  /** Plugin instance key (Console adapter scope segment and the configuration block name). */
  readonly instanceKey: string;
  /** Adapter local name. */
  readonly adapter: string;
  /** Account ids only in the configuration file (not running). */
  readonly configOnly: readonly string[];
  /** Account ids saved (and possibly running) but no longer in the configuration file. */
  readonly savedOnly: readonly string[];
  /** Account ids in both with different configuration. */
  readonly changed: readonly string[];
}

export interface AttentionPluginState {
  readonly instanceKey: string;
  readonly status: string;
  readonly dependencies: string;
  readonly disabled: boolean;
  readonly issues: readonly string[];
  readonly validation: null | {
    readonly valid: boolean;
    readonly errors: readonly { readonly path: string; readonly message: string }[];
    readonly missingEnv: readonly string[];
  };
}

/**
 * Management state of one declared plugin, or why `inspect` failed for it. A failed plugin is
 * reported as its own `plugin.error` item; it does not void the other plugins' items.
 */
export type AttentionPluginInspection =
  | { readonly status: 'fulfilled'; readonly value: AttentionPluginState }
  | { readonly status: 'rejected'; readonly instanceKey: string; readonly reason: unknown };

/** One read of the declared plugins. */
export interface AttentionPluginsRead {
  /** Management state per declared plugin. */
  readonly states: readonly AttentionPluginInspection[];
  /**
   * The project-wide dependency graph check, run once per read (`inspect` then skips it, so it
   * is not repeated, nor reported, once per plugin). Absent: not checked.
   */
  readonly dependencies?: { readonly status: 'passed' } | { readonly status: 'failed'; readonly error: string };
}

export interface AttentionConfiguration {
  /** `readSource()`; throws when the file cannot be read or parsed. */
  readonly source: () => Promise<Pick<ConsoleConfigSource, 'application' | 'applicationError'>>;
  readonly literalSecrets?: () => Promise<readonly { readonly path: readonly string[] }[]>;
  /** Project root: file names in `config.invalid` are shown relative to it. */
  readonly projectRoot?: string;
}

/** Where an approval was requested (the queue entry's `origin`). */
export interface AttentionApprovalOrigin {
  /** Adapter alias. */
  readonly platform: string;
  readonly endpointKey: string;
  /** Absent for non-IM sessions (e.g. a Console trial chat). */
  readonly scope?: 'private' | 'group' | 'channel';
  /** Native conversation id (group / channel id, private peer id). */
  readonly sceneId: string;
}

export interface AttentionToolApproval {
  readonly id: string;
  readonly toolName: string;
  /** Internal session key: kept in the item state, never in its text. */
  readonly sessionKey: string;
  readonly createdAt: number;
  /** Display name of the conversation (group / session / sender name), when known. */
  readonly sessionName?: string;
  readonly origin?: AttentionApprovalOrigin | null;
}

export interface AttentionMcpServer {
  readonly name: string;
  readonly connected: boolean;
  /** Classified, redacted reason of the last failed connect (#1270). */
  readonly lastError?: Readonly<{ category: string; message: string; at?: number; exitCode?: number }>;
  /** The reason comes from the runtime failure journal (before the last restart). */
  readonly restored?: boolean;
  /**
   * Agents that bind the server in `ai.agents.<name>.mcpServers` (#1250 第 41 批); empty: connected
   * or not, no Agent can use its tools. Absent when unknown (no `mcp.unbound` item then).
   */
  readonly boundAgents?: readonly string[];
}

/**
 * A configured speech feature that cannot run (#1250 第 29 批): its external command is not
 * executable. Mirrors `SpeechDependencyIssue` of the Speech Host.
 */
export interface AttentionSpeechIssue {
  readonly feature: 'tts' | 'stt';
  readonly provider: string;
  /** Configuration path of the setting to fix (`speech.tts.edgeTtsCommand`). */
  readonly configPath: string;
  /** The command as configured. */
  readonly command: string;
  readonly reason: 'not-found' | 'not-executable' | 'has-arguments' | 'timeout';
  /** When the check ran (ms). */
  readonly at?: number;
}

/** A Host model account that needs an operator (#1270). */
export interface AttentionInferenceAccount {
  readonly accountId: string;
  readonly label: string;
  readonly serviceLabel: string;
  readonly state: 'reauthorize' | 'disconnected' | 'uncertain' | 'preparation-failed';
  readonly revision: number;
  readonly preparationFailure?: Readonly<{ code: string; reason?: string; upstreamStatus?: number; step?: string; restored?: boolean; at?: number }>;
  readonly failure?: string;
  readonly failureStatus?: number;
}

/** A saved setting the runtime ignores (#1270). */
export interface AttentionIneffectiveConfig {
  /** Configuration path, e.g. `purposes.agents.planner`. */
  readonly path: string;
  readonly reason: 'binding-name' | 'ambiguous' | 'no-target';
  /** Sub-agents (qualified names) the setting was meant for. */
  readonly agents?: readonly string[];
}

/** One side of a command route conflict (#1250); mirrors `CommandRouteClaimant` of `@zhin.js/command`. */
export interface AttentionCommandClaimant {
  /** Plugin instance key. */
  readonly plugin: string;
  /** Full plugin id (owner): instance keys can repeat under different parent plugins. */
  readonly owner: string;
  /** Command display name. */
  readonly command: string;
  /** Plugin-local path, as `disabledCommands` takes it. */
  readonly localPath: string;
  readonly kind: 'command' | 'alias' | 'shortcut';
  /** Alias or shortcut text. */
  readonly entry?: string;
  /** The project's Root plugin: shown as such, linked to the plugin list (it has no plugin page). */
  readonly root?: true;
}

/** A command route two registrations claim: `skipped` lost it, `kept` holds it (#1250). */
export interface AttentionCommandConflict {
  readonly route: string;
  readonly skipped: AttentionCommandClaimant;
  readonly kept: AttentionCommandClaimant;
  /** A later plugin's command took an earlier plugin's alias / shortcut: `danger`. */
  readonly takenByLater?: true;
}

/** Error-log items only count recent errors, so an old error does not keep the inbox lit. */
export const DEFAULT_ERROR_LOG_WINDOW_HOURS = 24;

export interface AttentionUnschedulableJob {
  readonly jobId: string;
  readonly label?: string;
  /** `invalid_schedule` | `no_next_run` | `expired` */
  readonly reason: string;
  readonly since: number;
}

export interface AttentionErrorLogs {
  /** Error rows inside the window (not the whole log). */
  readonly count: number;
  /** ISO time of the newest error row. */
  readonly latest: string | null;
  /** Length of the counted window in hours; the item says which period it covers. */
  readonly windowHours?: number;
}

/** Chat role bootstrap state (ADR 0060 §3 / §4). */
export interface AttentionChatRoles {
  readonly hasGlobalOwner: boolean;
  /** A claim code is open (`zhin status`). */
  readonly claimOpen: boolean;
  /** #1250: only simulation adapters are loaded (claims and bind codes are refused there). */
  readonly simulationOnly?: boolean;
  /** First import not yet marked as read: grants written / raised / skipped. */
  readonly imported?: {
    readonly at: number;
    readonly entries: readonly { readonly source: string; readonly adapter: string; readonly userId: string; readonly role: string; readonly level: string; readonly result: string }[];
  };
  /** Re-appeared configured grants waiting for a decision. */
  readonly pending: readonly { readonly id: string; readonly source: string; readonly adapter: string; readonly userId: string; readonly role: string; readonly seenAt: number }[];
  /**
   * ADR 0060 §4.1 (P3): `ai.personalPrincipals` imported as people linked to Console users (no
   * roles), not yet marked as read.
   */
  readonly personal?: {
    readonly at: number;
    readonly entries: readonly AttentionPersonalLink[];
  };
  /** `ai.personalPrincipals` links waiting for confirmation (ADR 0060 §4.1, security review). */
  readonly personalPending?: readonly (AttentionPersonalLink & { readonly id: string; readonly at: number })[];
}

/** One `ai.personalPrincipals` link: a Console user ↔ a chat identity on one account (#1250). */
export interface AttentionPersonalLink {
  readonly consoleUserId: string;
  readonly adapter: string;
  /** The account the link is for, when the configuration names one. */
  readonly endpoint?: string;
  readonly userId: string;
}

/**
 * `尾号 1234`: a platform id shown on the home page keeps only its last four characters (#1250
 * `principal-link-attention-ids`: the page is screenshotted). Ids of four characters or fewer are shown as they are.
 */
export function maskAttentionPlatformId(id: string, locale: Locale = 'zh-CN'): string {
  const chars = [...id];
  if (chars.length <= 4) return id;
  const tail = chars.slice(-4).join('');
  return locale === 'en' ? `…${tail}` : `尾号 ${tail}`;
}

/** Links grouped by Console user (first appearance order), each identity once per (adapter, endpoint, userId). */
export function groupAttentionPersonalLinks(entries: readonly AttentionPersonalLink[]): readonly {
  readonly consoleUserId: string;
  readonly identities: readonly Pick<AttentionPersonalLink, 'adapter' | 'endpoint' | 'userId'>[];
}[] {
  const people = new Map<string, Map<string, Pick<AttentionPersonalLink, 'adapter' | 'endpoint' | 'userId'>>>();
  for (const entry of entries) {
    const person = people.get(entry.consoleUserId) ?? new Map();
    people.set(entry.consoleUserId, person);
    const key = JSON.stringify([entry.adapter, entry.endpoint ?? null, entry.userId]);
    if (!person.has(key)) person.set(key, { adapter: entry.adapter, ...(entry.endpoint ? { endpoint: entry.endpoint } : {}), userId: entry.userId });
  }
  return [...people].map(([consoleUserId, identities]) => ({ consoleUserId, identities: [...identities.values()] }));
}

/** Distinct (adapter, endpoint, userId) among `entries` (#1250: the count matches what is listed). */
export function countAttentionPersonalLinks(entries: readonly AttentionPersonalLink[]): number {
  return new Set(entries.map(entry => JSON.stringify([entry.adapter, entry.endpoint ?? null, entry.userId]))).size;
}

/** Every source is optional and only read when the caller may view something it reports. */
export interface AttentionSources {
  readonly loginTasks?: () => readonly AttentionLoginTask[];
  readonly endpoints?: () => readonly AttentionEndpoint[] | Promise<readonly AttentionEndpoint[]>;
  readonly endpointConfigDrift?: () => Promise<readonly AttentionEndpointDrift[]>;
  readonly plugins?: () => Promise<AttentionPluginsRead>;
  /** Command routes skipped because another registration holds them (#1250); read live. */
  readonly commandConflicts?: () => readonly AttentionCommandConflict[];
  readonly configuration?: AttentionConfiguration;
  /** `undefined` when the Agent (and its queue) is not running. */
  readonly toolApprovals?: () => readonly AttentionToolApproval[] | undefined;
  readonly mcpServers?: () => readonly AttentionMcpServer[];
  /** Speech features whose external command cannot run (#1250 第 29 批); absent without a Speech Host. */
  readonly speech?: () => readonly AttentionSpeechIssue[];
  /** `undefined` when the persistent scheduler (Agent assistant) is not running. */
  readonly unschedulableJobs?: () => readonly AttentionUnschedulableJob[] | undefined;
  /** `null` when the log store is not available. */
  readonly errorLogs?: () => Promise<AttentionErrorLogs | null>;
  /** ADR 0060: chat role bootstrap and configuration import. */
  readonly chatRoles?: () => Promise<AttentionChatRoles>;
  /** Host model accounts that need an operator (#1270). */
  readonly inferenceAccounts?: () => Promise<readonly AttentionInferenceAccount[]>;
  /** Saved settings the runtime ignores (#1270). */
  readonly ineffectiveConfig?: () => Promise<readonly AttentionIneffectiveConfig[]>;
  /**
   * Whether the instance accepts reads (its Root is running). `false`: `attention.list` answers
   * `status: 'starting'` without reading any source (#1270).
   */
  readonly ready?: () => boolean;
  /**
   * Cheap signal that changes with the project files and the runtime generation; a cached read
   * (see {@link AttentionSourceCache}) older than the current revision is read again.
   */
  readonly revision?: () => string | Promise<string>;
}

/** Whether the caller holds `permission` (at `target`; default: global). */
export type AttentionAllows = (permission: string, target?: ConsoleScopeTarget) => boolean;

/** Source names, as reported in `unavailable`. */
export type AttentionSourceName = 'login-assist' | 'endpoints' | 'endpoint-config' | 'plugins' | 'commands' | 'config' | 'tool-approvals' | 'mcp' | 'speech' | 'logs' | 'schedule' | 'chat-roles' | 'inference' | 'agent-config';

// ---------------------------------------------------------------- account addresses

/**
 * Scope targets under which an account may be authorized. An account is addressed by its row's
 * adapter alias + `name` (what the Console's binding editor writes). Bindings written before
 * 1.2.x addressed it by its canonical Endpoint id instead (`<adapter>/<id>`, and in
 * `endpoint.list` `<endpoint.adapter>/<id>`); during the transition those still match the same
 * account. Never any other account.
 */
export function endpointAccountTargets(account: { readonly adapter: string; readonly name: string; readonly id?: string; readonly adapterType?: string }): readonly ConsoleScopeTarget[] {
  const targets: ConsoleScopeTarget[] = [endpointTarget(account.adapter, account.name)];
  const add = (adapter: string, endpoint: string) => {
    if (!adapter || !endpoint || targets.some(target => target.kind === 'endpoint' && target.adapter === adapter && target.endpoint === endpoint)) return;
    targets.push(endpointTarget(adapter, endpoint));
  };
  if (account.id) {
    add(account.adapter, account.id);
    if (account.adapterType) add(account.adapterType, account.id);
  }
  return targets;
}

/** Whether `allows` grants `permission` on the account under any of its addresses. */
export function allowsEndpointAccount(allows: AttentionAllows, permission: string, account: Parameters<typeof endpointAccountTargets>[0]): boolean {
  return endpointAccountTargets(account).some(target => allows(permission, target));
}

// ---------------------------------------------------------------- failure reasons

const MAX_REASON = 200;
/** Only this much of the first line reaches the masking expressions: bounds their backtracking (#1278). */
const MAX_REDACTED_INPUT = 2048;

/**
 * Key names whose value is a credential (also matched inside longer names such as `x-api-key`);
 * `sig` / `signature` only as whole names, so `signal: …` stays readable.
 */
const CREDENTIAL_KEY = String.raw`(?:[\w-]*(?:authorization|cookie|token|secret|pass|pwd|credential|api[-_]?key|access[-_]?key|private[-_]?key|session[-_]?id|key)[\w-]*|sig|signature)`;
const CREDENTIAL_PAIR = new RegExp(
  String.raw`(["']?)\b(${CREDENTIAL_KEY})\1(\s*[=:]\s*)(?:(Bearer|Basic|Token)\s+)?("[^"]*"|'[^']*'|[^\s,;&"']+)`, 'giu');

/**
 * A short, sanitized explanation of a failure for operators — the only redaction applied before a
 * reason is shown or written to `.zhin/runtime-failures.json` (#1270). Same rules as the Adapter's
 * start-failure redaction, plus path shortening: the first line of the message; URL user info and
 * query strings removed; values of credential-like keys (`authorization`, `cookie`, `key`,
 * `api_key`, `access_token`, `refresh_token`, `secret`, `password`, `token` …, quoted JSON keys
 * included) masked, with or without an `Authorization` scheme; whole `Cookie:` headers masked;
 * bare `sk-…` / `AIza…` keys and runs of 24+ token characters with a digit masked; absolute paths reduced to
 * their last segment.
 */
export function attentionFailureReason(error: unknown): string {
  const record = error && typeof error === 'object' ? error as { message?: unknown } : undefined;
  const raw = typeof error === 'string' ? error : typeof record?.message === 'string' ? record.message : '';
  let text = (raw.split(/\r?\n/u).find(line => line.trim()) ?? '').trim().slice(0, MAX_REDACTED_INPUT);
  text = text
    // URL user info and query / fragment.
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/giu, '$1***@')
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^\s?#'"`]*)[?#][^\s'"`]*/giu, '$1?***')
    // Whole cookie headers: every `name=value` of them is a credential.
    .replace(/\b((?:set-)?cookie)(\s*:\s*)[^\r\n]*/giu, '$1$2***')
    .replace(/\b(Bearer|Basic)\s+(?!\*\*\*)[^\s,;"']+/giu, '$1 ***')
    .replace(CREDENTIAL_PAIR, (_match, quote: string, key: string, separator: string, scheme: string | undefined, value: string) =>
      `${quote}${key}${quote}${separator}${scheme ? `${scheme} ` : ''}${value === '***' ? value : '***'}`)
    // Bare provider keys and long token-like runs.
    .replace(/\bsk-[A-Za-z0-9_-]{6,}/gu, '***')
    .replace(/\bAIza[0-9A-Za-z_-]{10,}/gu, '***')
    .replace(/(?:\b[A-Za-z]:\\|\\\\)[^\s'"`]*/gu, path => `…\\${path.split(/[\\/]/u).filter(Boolean).pop() ?? ''}`)
    .replace(/(^|[\s'"`(=])((?:\/[^\s'"`/)]+)+\/?)/gu, (_match, before: string, path: string) => `${before}…/${path.split('/').filter(Boolean).pop() ?? ''}`)
    // Token-like: 24+ token characters with at least one digit (plain hyphenated codes stay readable).
    .replace(/(?=[A-Za-z0-9_\-+/=]*\d)[A-Za-z0-9_\-+/=]{24,}/gu, '***');
  if (!text) return 'unknown error';
  return text.length > MAX_REASON ? `${text.slice(0, MAX_REASON - 1)}…` : text;
}

/** A `zhin …` command a failure message tells the operator to run (`…; run zhin migrate instances`). */
function suggestedCommand(reason: string): string | undefined {
  return /\brun\s+`?(zhin(?:\s+[a-z][\w-]*)+)/iu.exec(reason)?.[1];
}

/**
 * Logs why attention sources are unavailable, once per key until the reason changes or
 * `intervalMs` passes, so a broken source does not log on every poll.
 */
export class AttentionWarnings {
  readonly #log: (message: string) => void;
  readonly #debug: (message: string) => void;
  readonly #interval: number;
  readonly #now: () => number;
  readonly #last = new Map<string, { readonly reason: string; readonly at: number }>();

  constructor(log: (message: string) => void, options: { readonly intervalMs?: number; readonly now?: () => number; readonly debug?: (message: string) => void } = {}) {
    this.#log = log;
    this.#debug = options.debug ?? (() => undefined);
    this.#interval = options.intervalMs ?? 10 * 60_000;
    this.#now = options.now ?? Date.now;
  }

  /** Logs `reason` for `key` unless the same reason was logged within the interval; true when logged. */
  warn(key: string, reason: string): boolean {
    const at = this.#now();
    const last = this.#last.get(key);
    if (last && last.reason === reason && at - last.at < this.#interval) return false;
    this.#last.set(key, { reason, at });
    this.#log(`attention.list: ${key}: ${reason}`);
    return true;
  }

  /** Expected, transient unavailability (the instance is starting or stopping): debug only, never a warning. */
  debug(key: string, reason: string): void {
    this.#debug(`attention.list: ${key}: ${reason}`);
  }
}

/** The Root refused a read because it is not running (starting, stopping): expected, not a fault. */
export function isAttentionNotReady(error: unknown): boolean {
  const record = error && typeof error === 'object' ? error as { name?: unknown; message?: unknown } : undefined;
  return typeof record?.message === 'string' && /is not accepting generation operations/u.test(record.message);
}

// ---------------------------------------------------------------- shared reads

/** Sources whose raw reads are shared between requests (the rest are live and cheap). */
export type AttentionCachedSource = 'plugins' | 'config' | 'mcp' | 'logs' | 'inference' | 'agent-config';

export interface AttentionSourceCacheOptions {
  /** How long a raw read is reused (default 15 s). */
  readonly ttlMs?: number;
  readonly now?: () => number;
  /** Revision signal; a change invalidates every cached read. */
  readonly revision?: () => string | Promise<string>;
}

/**
 * Shares the raw (unfiltered) reads of the expensive sources between `attention.list` requests:
 * concurrent requests wait for the same read, later ones reuse it until it is `ttlMs` old or the
 * revision changes. A failed read is not kept. Permission filtering always runs per caller on
 * top of the shared read; the cache never holds per-principal output.
 */
export class AttentionSourceCache {
  readonly #ttl: number;
  readonly #now: () => number;
  readonly #revision?: () => string | Promise<string>;
  readonly #entries = new Map<AttentionCachedSource, { readonly at: number; readonly revision: string; readonly value: Promise<unknown> }>();

  constructor(options: AttentionSourceCacheOptions = {}) {
    this.#ttl = options.ttlMs ?? 15_000;
    this.#now = options.now ?? Date.now;
    if (options.revision) this.#revision = options.revision;
  }

  async read<T>(name: AttentionCachedSource, load: () => Promise<T>): Promise<T> {
    let revision: string;
    // An unreadable revision never matches a cached read.
    try { revision = this.#revision ? await this.#revision() : ''; } catch { revision = `unknown:${this.#now()}`; }
    const at = this.#now();
    const entry = this.#entries.get(name);
    if (entry && entry.revision === revision && at - entry.at < this.#ttl) return entry.value as Promise<T>;
    const value = Promise.resolve().then(load);
    const next = { at, revision, value };
    this.#entries.set(name, next);
    value.catch(() => { if (this.#entries.get(name) === next) this.#entries.delete(name); });
    return value;
  }

  /** Drops every cached read. */
  clear(): void { this.#entries.clear(); }
}

// ---------------------------------------------------------------- first observation

/**
 * When the Host first saw each item (for sources without their own start time). An entry is
 * dropped once a read of its source no longer reports it, so a problem that comes back starts anew.
 */
export class AttentionObservations {
  readonly #seen = new Map<string, { readonly source: AttentionSourceName; readonly at: number }>();

  /** First observation of `id`, recording `now` when it is new. */
  since(id: string, source: AttentionSourceName, now: number): number {
    const entry = this.#seen.get(id);
    if (entry) return entry.at;
    this.#seen.set(id, { source, at: now });
    return now;
  }

  /** Forgets items of `source` that its latest read did not report. */
  settle(source: AttentionSourceName, present: ReadonlySet<string>): void {
    for (const [id, entry] of this.#seen) if (entry.source === source && !present.has(id)) this.#seen.delete(id);
  }

  get size(): number { return this.#seen.size; }
}

// ---------------------------------------------------------------- text

const messages = createTranslator({
  "zh-CN": {
    "login.title": '{account} 等待登录',
    "login.detail": '需要完成{step}才能上线，超时后登录会被取消。',
    "login.action": '去处理登录',
    "login.step.qrcode": '扫码',
    "login.step.sms": '短信验证',
    "login.step.slider": '滑块验证',
    "login.step.device": '设备验证',
    "login.step.auth": '授权',
    "login.step.other": '登录步骤',
    "endpoint.title": '{account} 离线',
    "endpoint.detail": '连接状态：{state}。检查凭据、网络和适配器日志，或在「接入」里测试连接。',
    "endpoint.unreported.title": '{account} 未上报连接状态',
    "endpoint.unreported.detail": '账号已启动，但适配器没有上报连接状态，所以无法判断它是否在线。常见原因：适配器按 Webhook 或轮询收消息、不维护长连接；适配器版本较旧，还不支持上报连接状态；或账号刚启动、尚未完成首次连接。检查方法：在「接入」里测试连接，或给机器人发一条消息，看运行日志里有没有这条消息的 receive / inbound_outcome 记录。',
    "endpoint.retry": '已自动重试 {count} 次，下次重试：{at}。',
    "endpoint.retryNow": '已自动重试 {count} 次。',
    "endpoint.failedAt": '失败时间：{at}。',
    "endpoint.state.idle": '未启动',
    "endpoint.state.connecting": '连接中',
    "endpoint.state.open": '已连接',
    "endpoint.state.reconnecting": '重连中',
    "endpoint.state.closed": '已断开',
    "endpoint.state.stopped": '已停止',
    "endpoint.state.unknown": '未知',
    "endpoint.action": '查看接入',
    "endpoint.reason": '最近一次启动失败（{category}）：{message}',
    "drift.title": '{adapter} 的配置文件账号与已保存账号不一致',
    "drift.configOnly": '仅在配置文件（未运行）：{ids}',
    "drift.savedOnly": '仅存在于已保存账号中（配置文件里没有，仍按已保存账号运行；若是有意删除，请在账号页删除该账号，或写回配置文件）：{ids}',
    "drift.changed": '配置不同：{ids}',
    "drift.detail": '{parts}。配置文件里的 endpoints 只在首次启动时导入；之后以已保存账号为准。请在账号页「从配置导入」或「写回配置文件」。',
    "drift.action": '处理账号差异',
    "plugin.error.title": '插件 {plugin} 运行异常',
    "plugin.inspect.title": '无法读取插件 {plugin} 的状态',
    "plugin.inspect.all.title": '{count} 个插件的状态都无法读取',
    "plugin.inspect.detail": '原因：{reason}',
    "plugin.inspect.hint": '运行 `{command}` 后刷新。',
    "plugin.dependencies.title": '插件依赖未满足',
    "plugin.dependencies.action": '查看插件',
    "plugin.config.title": '插件 {plugin} 的配置需要修正',
    "plugin.missingEnv": '未设置的环境变量：{names}',
    "plugin.action": '查看插件',
    "command.title.command": '插件 {plugin} 的命令「{command}」与插件 {other} 重名，没有注册',
    "command.title.alias": '插件 {plugin} 的命令「{command}」的别名「{entry}」已被占用，已跳过该别名',
    "command.title.shortcut": '插件 {plugin} 的命令「{command}」的快捷方式「{entry}」已被占用，已跳过',
    "command.holder.command": '插件 {plugin} 的命令「{command}」',
    "command.holder.alias": '插件 {plugin} 的命令「{command}」的别名「{entry}」',
    "command.holder.shortcut": '插件 {plugin} 的命令「{command}」的快捷方式「{entry}」',
    "command.detail.command": '「{route}」已由{holder}使用，先注册的保留，{plugin} 的这条命令（连同它的别名）没有注册。',
    "command.detail.entry": '「{route}」已由{holder}使用，只跳过了这个{what}，命令本身照常可用。',
    "command.what.alias": '别名',
    "command.what.shortcut": '快捷方式',
    "command.advice": '建议让其中一个插件改名（或给 {plugin} 配置 commandNamespace），或在配置里禁用其中一条：{plugin} 的 disabledCommands: [{path}]，或 {other} 的 disabledCommands: [{otherPath}]；也可以停用其中一个插件。',
    "command.takenByLater": '注意：「{entry}」原来由 {plugin} 处理，现在改由后加载的 {other} 的命令处理，用户熟悉的指令已经换了处理方。',
    "command.rootPlugin": '项目根插件',
    "config.invalid.title": '配置文件无法读取',
    "config.invalid.detail": '{where}：{kind}。修正文件后重新读取。',
    "config.invalid.file": '配置文件',
    "config.invalid.at": '{file}（第 {line} 行，第 {column} 列）',
    "config.invalid.line": '{file}（第 {line} 行）',
    "config.invalid.kind.syntax": '{format} 语法错误',
    "config.invalid.kind.root": '根节点必须是对象',
    "config.invalid.kind.io": '无法读取（{code}）',
    "config.invalid.kind.other": '无法读取或解析',
    "config.apply.title": '最近一次配置改动没有生效',
    "config.apply.detail": '应用结果：{status}。打开配置文件核对后重新应用。',
    "config.apply.failed": '失败',
    "config.apply.blocked": '被阻止',
    "config.apply.unconfirmed": '未确认',
    "config.apply.invalid": '无效',
    "config.secrets.title": '配置文件中有 {count} 个明文密钥',
    "config.secrets.detail": '{paths}。运行 zhin doctor --fix 把它们移到 .env 并改为 ${…} 引用。',
    "config.action": '打开配置文件',
    "approval.title": '工具 {tool} 等待审批',
    "approval.detail": '来自{session}；超时无人处理会被拒绝。',
    "approval.session.named": '会话「{name}」',
    "approval.session.group": '{account} 的群 {scene}',
    "approval.session.channel": '{account} 的频道 {scene}',
    "approval.session.private": '{account} 的私聊 {scene}',
    "approval.session.other": '一个会话',
    "approval.action": '去审批',
    "mcp.title": 'MCP 服务 {server} 连接失败',
    "mcp.detail": 'Agent 暂时无法调用它提供的工具。',
    "mcp.reason": '最近一次连接失败（{category}）：{message}',
    "mcp.unbound.title": 'MCP 服务 {server} 已连接但没有 Agent 能用',
    "mcp.unbound.detail": 'ai.mcpServers 只负责连接，没有任何 Agent 绑定它，所以它的工具不会出现在任何回合里。在 ai.agents.<name>.mcpServers 里绑定，例如 ai.agents.zhin.mcpServers: [{server}]（zhin 处理 IM 消息）。',
    "mcp.unbound.action": '打开配置文件',
    restored: '（重启前记录）',
    "inference.title.reauthorize": '模型账号 {account} 需要重新登录',
    "inference.title.disconnected": '模型账号 {account} 已断开',
    "inference.title.uncertain": '模型账号 {account} 的登录结果未知',
    "inference.title.preparation-failed": '模型账号 {account} 已登录，但准备未完成',
    "inference.detail.reauthorize": '服务「{service}」的凭据已失效，使用它的用途暂时无法调用模型。请在模型服务里重新登录。',
    "inference.detail.disconnected": '服务「{service}」的账号已断开连接。请在模型服务里重新登录。',
    "inference.detail.uncertain": '服务「{service}」最近一次登录没有得到明确结果{failure}。请在模型服务里重新读取状态或重新登录。',
    "inference.detail.preparation": '服务「{service}」准备失败：{facts}。{hint}',
    "inference.hint.project": '在该模型服务的配置中填写 Google Cloud 项目 ID（projectId），保存后点「完成准备」。',
    "inference.hint.unsupportedClient": '上游拒绝了这个客户端的自动开通（UNSUPPORTED_CLIENT）：Antigravity 直连目前可能卡在这一步。可在该模型服务的配置中填写自己的 Google Cloud 项目 ID（projectId）后重试，或改用其他接入方式。',
    "inference.hint.validation": '该账号需要先在浏览器里完成 Google 的账号验证，之后再点「完成准备」。',
    "inference.hint.retry": '这通常是暂时的，稍后在模型服务里点「完成准备」重试。',
    "inference.hint.other": '在模型服务里查看账号后点「完成准备」重试。',
    "inference.action": '查看模型服务',
    "ineffective.title": '配置 {path} 没有生效',
    "ineffective.detail.binding-name": '这个键属于同名的 Agent 绑定，子 Agent {agents} 不会用它，仍用聊天模型。请改用子 Agent 的完整名称（插件名__Agent 名）作为键。',
    "ineffective.detail.ambiguous": '有多个子 Agent 叫这个名字（{agents}），无法确定指哪一个，它们都仍用聊天模型。请改用完整名称（插件名__Agent 名）作为键。',
    "ineffective.detail.no-target": '没有 Agent 绑定或子 Agent 叫这个名字，这个模型选择不会被使用。请改为子 Agent 的完整名称（插件名__Agent 名），或删除它。',
    "ineffective.action": '打开模型用途',
    "mcp.action": '查看 MCP',
    "speech.title.tts": '语音合成（{provider}）不可用',
    "speech.title.stt": '语音识别（{provider}）不可用',
    "speech.detail.not-found": '找不到命令「{command}」（{path}），voice_tts 无法合成语音。请在 Bot 运行环境安装 edge-tts（pip install edge-tts），并把 {path} 改为可执行文件的绝对路径：launchd / systemd 等托管环境的 PATH 通常不含 ~/.local/bin。也可以改用 openai / azure / custom TTS。',
    "speech.detail.not-executable": '命令「{command}」（{path}）存在但不能直接执行（没有执行权限；Windows 上 .cmd / .bat 不能直接运行，需指向 .exe），voice_tts 无法合成语音。请给它加上执行权限，或把 {path} 改为可执行文件的绝对路径。',
    "speech.detail.has-arguments": '{path} 填的是「{command}」：这里只能填可执行文件路径，不支持带参数（例如 `uvx edge-tts`），voice_tts 无法合成语音。请填 edge-tts 可执行文件的绝对路径（pip install edge-tts 后用 command -v edge-tts 查看）。',
    "speech.detail.timeout": '启动时检查命令「{command}」（{path}）超时，无法确认 voice_tts 能否合成语音。请确认它已安装且 {path} 是可执行文件的绝对路径。',
    "speech.action": '打开配置文件',
    "logs.title": '最近 {hours} 小时日志里有 {count} 条错误',
    "logs.detail": '只统计最近 {hours} 小时的错误；更早的错误不再提醒，仍可在错误日志里查看。',
    "logs.action": '打开错误日志',
    "schedule.title": '定时任务「{job}」不会再运行',
    "schedule.detail.invalid_schedule": '它已启用，但调度规则无效，算不出下次运行时间。修改规则或暂停它。',
    "schedule.detail.no_next_run": '它已启用，但按当前规则没有下一次运行时间。修改规则或暂停它。',
    "schedule.detail.expired": '它已启用，但单次执行时间已过且没有运行。重新设置时间或删除它。',
    "schedule.action": '查看定时任务',
    "roles.noOwner.title": '还没有聊天主人（全局 owner）',
    "roles.noOwner.detail": '危险工具、改配置与重启等宿主能力只对全局 owner 开放。先「把聊天身份绑定到我」（私聊机器人发送「绑定 <码>」，不需要命令前缀），再在「聊天角色」中把自己设为全局 owner；平台群主不会自动成为 zhin 角色。',
    "roles.noOwner.claim": '也可以在私聊中直接向机器人发送「认领 <码>」（不需要命令前缀），认领码见 zhin status（一次性，重启轮换；日志只记哈希前缀）。',
    "roles.noOwner.sandbox": '危险工具、改配置与重启等宿主能力只对全局 owner 开放。当前只装了模拟适配器（Sandbox），认领与绑定在这里都不被接受：在 Sandbox 打开「以我的聊天身份发言」并发一条消息（会为你的 Console 账号建立 console-<用户 id> 身份），再到「聊天角色」把全局 owner 授予这个身份。',
    "roles.action": '打开聊天角色',
    "roles.imported.title": '已从配置导入 {count} 条聊天角色',
    "roles.imported.detail": '{entries}。核对后可在「聊天角色」中撤销，并确认已读。',
    "roles.imported.promote": '账号层 owner 不等于宿主主人；还没有全局 owner 时，可在「聊天角色」中把其中一位提升为全局 owner。',
    "roles.imported.personalLine": 'ai.personalPrincipals：{user} 已链接 {count} 个聊天身份：{identities}（只链接，不授予角色）',
    "roles.imported.promoteMe": '其中链接到你的 Console 账号的人还没有角色，而这里还没有全局 owner：是否同时把这个人设为全局 owner？请在「我的聊天身份」中确认。',
    "roles.imported.promoteMeAction": '设为全局 owner…',
    "roles.pending.title": '配置中有 {count} 条人员名单或身份链接等待确认',
    "roles.pending.personalLine": '{user} 将链接 {count} 个聊天身份：{identities}',
    "roles.link.user": 'Console 用户 #{id}',
    "roles.link.viewer": '你（{name}）',
    "roles.link.viewerUnnamed": '你',
    "roles.link.identity": '{account}（{id}）',
    "roles.pending.personalDetail": 'ai.personalPrincipals 中新的或已修改的链接：{entries}。链接不授予角色，但会让该 Console 账号以这个人发言（Sandbox），因此不会自动生效；逐条「导入」或「忽略」。',
    "roles.pending.detail": '{entries}。它们没有被自动授予（改配置的人不一定是主人），已从配置文件移除；逐条「导入」或「忽略」。',
  },
  en: {
    "login.title": '{account} is waiting to sign in',
    "login.detail": 'Complete the {step} step to bring it online; the sign-in is cancelled if it times out.',
    "login.action": 'Open sign-in',
    "login.step.qrcode": 'QR code',
    "login.step.sms": 'SMS code',
    "login.step.slider": 'slider',
    "login.step.device": 'device verification',
    "login.step.auth": 'authorization',
    "login.step.other": 'sign-in',
    "endpoint.title": '{account} is offline',
    "endpoint.detail": 'Connection: {state}. Check credentials, network and adapter logs, or test the connection under Connection.',
    "endpoint.unreported.title": '{account} reports no connection state',
    "endpoint.unreported.detail": 'The account is started, but its adapter reports no connection state, so whether it is online cannot be told. Common causes: the adapter receives through webhooks or polling and keeps no connection; an older adapter version does not report connection state yet; or the account has just started and not connected yet. To check: test the connection under Connection, or message the bot and look for its receive / inbound_outcome lines in the run log.',
    "endpoint.retry": 'Retried {count} times automatically; next retry: {at}.',
    "endpoint.retryNow": 'Retried {count} times automatically.',
    "endpoint.failedAt": 'Failed at {at}.',
    "endpoint.state.idle": 'not started',
    "endpoint.state.connecting": 'connecting',
    "endpoint.state.open": 'connected',
    "endpoint.state.reconnecting": 'reconnecting',
    "endpoint.state.closed": 'disconnected',
    "endpoint.state.stopped": 'stopped',
    "endpoint.state.unknown": 'unknown',
    "endpoint.action": 'Open connection',
    "endpoint.reason": 'Last start failed ({category}): {message}',
    "drift.title": 'Accounts of {adapter} in the configuration file differ from the saved ones',
    "drift.configOnly": 'Only in the configuration file (not running): {ids}',
    "drift.savedOnly": 'Only in the saved accounts (not in the configuration file; they still run as saved — if you removed them on purpose, delete them on the accounts page, or write them back to the configuration file): {ids}',
    "drift.changed": 'Configured differently: {ids}',
    "drift.detail": '{parts}. The endpoints list is only imported on first start; the saved accounts win afterwards. Import from the configuration or write back on the accounts page.',
    "drift.action": 'Review accounts',
    "plugin.error.title": 'Plugin {plugin} has a problem',
    "plugin.inspect.title": 'Cannot read the state of plugin {plugin}',
    "plugin.inspect.all.title": 'Cannot read the state of {count} plugins',
    "plugin.inspect.detail": 'Reason: {reason}',
    "plugin.inspect.hint": 'Run `{command}`, then refresh.',
    "plugin.dependencies.title": 'Plugin dependencies are not met',
    "plugin.dependencies.action": 'Open plugins',
    "plugin.config.title": 'Configuration of plugin {plugin} needs fixing',
    "plugin.missingEnv": 'Unset environment variables: {names}',
    "plugin.action": 'Open plugin',
    "command.title.command": 'Command "{command}" of plugin {plugin} clashes with plugin {other} and was not registered',
    "command.title.alias": 'Alias "{entry}" of command "{command}" (plugin {plugin}) is taken and was skipped',
    "command.title.shortcut": 'Shortcut "{entry}" of command "{command}" (plugin {plugin}) is taken and was skipped',
    "command.holder.command": 'command "{command}" of plugin {plugin}',
    "command.holder.alias": 'alias "{entry}" of command "{command}" (plugin {plugin})',
    "command.holder.shortcut": 'shortcut "{entry}" of command "{command}" (plugin {plugin})',
    "command.detail.command": '"{route}" is already used by {holder}; the earlier registration keeps it, so this command of {plugin} (and its aliases) is not registered.',
    "command.detail.entry": '"{route}" is already used by {holder}; only this {what} was skipped, the command itself still works.',
    "command.what.alias": 'alias',
    "command.what.shortcut": 'shortcut',
    "command.advice": 'Rename one of them (or give {plugin} a commandNamespace), or disable one in the configuration: disabledCommands: [{path}] on {plugin}, or disabledCommands: [{otherPath}] on {other}; or disable one of the plugins.',
    "command.takenByLater": 'Note: "{entry}" used to run {plugin}; it now runs a command of {other}, which loads later, so users get a different command for text they know.',
    "command.rootPlugin": 'the project root plugin',
    "config.invalid.title": 'The configuration file cannot be read',
    "config.invalid.detail": '{where}: {kind}. Fix the file and reload.',
    "config.invalid.file": 'Configuration file',
    "config.invalid.at": '{file} (line {line}, column {column})',
    "config.invalid.line": '{file} (line {line})',
    "config.invalid.kind.syntax": '{format} syntax error',
    "config.invalid.kind.root": 'the document root must be an object',
    "config.invalid.kind.io": 'cannot be read ({code})',
    "config.invalid.kind.other": 'cannot be read or parsed',
    "config.apply.title": 'The last configuration change did not take effect',
    "config.apply.detail": 'Result: {status}. Review the configuration and apply it again.',
    "config.apply.failed": 'failed',
    "config.apply.blocked": 'blocked',
    "config.apply.unconfirmed": 'unconfirmed',
    "config.apply.invalid": 'invalid',
    "config.secrets.title": 'Secrets stored as plain text in the configuration: {count}',
    "config.secrets.detail": '{paths}. Run zhin doctor --fix to move them to .env as ${…} references.',
    "config.action": 'Open configuration',
    "approval.title": 'Tool {tool} is waiting for approval',
    "approval.detail": 'Requested in {session}; it is denied if nobody decides in time.',
    "approval.session.named": 'the conversation “{name}”',
    "approval.session.group": 'group {scene} on {account}',
    "approval.session.channel": 'channel {scene} on {account}',
    "approval.session.private": 'a private chat ({scene}) on {account}',
    "approval.session.other": 'a conversation',
    "approval.action": 'Review',
    "mcp.title": 'MCP server {server} failed to connect',
    "mcp.detail": 'The Agent cannot use its tools for now.',
    "mcp.reason": 'Last connect failed ({category}): {message}',
    "mcp.unbound.title": 'MCP server {server} is connected, but no Agent can use it',
    "mcp.unbound.detail": 'ai.mcpServers only connects; no Agent binds this server, so its tools never reach a turn. Bind it in ai.agents.<name>.mcpServers, e.g. ai.agents.zhin.mcpServers: [{server}] (zhin handles IM messages).',
    "mcp.unbound.action": 'Open configuration',
    restored: ' (recorded before the restart)',
    "inference.title.reauthorize": 'Model account {account} must sign in again',
    "inference.title.disconnected": 'Model account {account} is disconnected',
    "inference.title.uncertain": 'The sign-in result of model account {account} is unknown',
    "inference.title.preparation-failed": 'Model account {account} is signed in but its preparation failed',
    "inference.detail.reauthorize": 'The credential for "{service}" is no longer valid; purposes using it cannot call the model. Sign in again under model services.',
    "inference.detail.disconnected": 'The account for "{service}" was disconnected. Sign in again under model services.',
    "inference.detail.uncertain": 'The last sign-in for "{service}" ended without a clear result{failure}. Reload its state or sign in again under model services.',
    "inference.detail.preparation": 'Preparation for "{service}" failed: {facts}. {hint}',
    "inference.hint.project": 'Set the Google Cloud project ID (projectId) of this model service, save, then finish the preparation.',
    "inference.hint.unsupportedClient": 'The upstream refused automatic onboarding for this client (UNSUPPORTED_CLIENT): direct Antigravity onboarding may currently stop here. Set your own Google Cloud project ID (projectId) on the model service and retry, or use another way in.',
    "inference.hint.validation": 'Verify the account with Google in a browser first, then finish the preparation.',
    "inference.hint.retry": 'This is usually temporary; retry the preparation later.',
    "inference.hint.other": 'Review the account under model services and retry the preparation.',
    "inference.action": 'Open model services',
    "ineffective.title": 'Setting {path} has no effect',
    "ineffective.detail.binding-name": 'This key belongs to the Agent binding of that name; sub-agent {agents} does not use it and runs on the chat model. Key it by the qualified name (plugin__agent) instead.',
    "ineffective.detail.ambiguous": 'Several sub-agents share this name ({agents}), so none uses it and they run on the chat model. Key it by the qualified name (plugin__agent) instead.',
    "ineffective.detail.no-target": 'No Agent binding or sub-agent has this name, so this model choice is never used. Use a sub-agent qualified name (plugin__agent) or remove it.',
    "ineffective.action": 'Open model purposes',
    "mcp.action": 'Open MCP',
    "speech.title.tts": 'Speech synthesis ({provider}) is unavailable',
    "speech.title.stt": 'Speech recognition ({provider}) is unavailable',
    "speech.detail.not-found": 'Command "{command}" ({path}) was not found, so voice_tts cannot synthesize speech. Install edge-tts (pip install edge-tts) where the bot runs and set {path} to the absolute path of the executable: under launchd / systemd the PATH usually lacks ~/.local/bin. Or switch to the openai / azure / custom TTS provider.',
    "speech.detail.not-executable": 'Command "{command}" ({path}) exists but cannot be started directly (no execute permission; on Windows a .cmd / .bat cannot be started, point to the .exe), so voice_tts cannot synthesize speech. Make it executable or point {path} to the executable.',
    "speech.detail.has-arguments": '{path} is set to "{command}": it takes the path of an executable only, without arguments (e.g. not `uvx edge-tts`), so voice_tts cannot synthesize speech. Set it to the absolute path of the edge-tts executable (see command -v edge-tts after pip install edge-tts).',
    "speech.detail.timeout": 'Checking command "{command}" ({path}) at startup timed out, so voice_tts may not work. Make sure it is installed and {path} is the absolute path of the executable.',
    "speech.action": 'Open configuration',
    "logs.title": 'Errors in the logs (last {hours} h): {count}',
    "logs.detail": 'Counts errors from the last {hours} hours only; older errors no longer raise this item and stay in the error log.',
    "logs.action": 'Open error logs',
    "schedule.title": 'Scheduled task "{job}" will not run',
    "schedule.detail.invalid_schedule": 'It is enabled, but its schedule is invalid and has no next run. Fix the schedule or pause it.',
    "schedule.detail.no_next_run": 'It is enabled, but its schedule has no next run. Change the schedule or pause it.',
    "schedule.detail.expired": 'It is enabled, but its one-time run is in the past and never ran. Set a new time or delete it.',
    "schedule.action": 'Open scheduled tasks',
    "roles.noOwner.title": 'There is no chat owner (global owner) yet',
    "roles.noOwner.detail": 'Host-wide abilities (dangerous tools, configuration, restart) need a global owner. Bind your chat identity first (send 「bind <code>」 to the bot in a private chat; no command prefix needed), then grant yourself global owner under Chat roles; platform group owners never become zhin roles automatically.',
    "roles.noOwner.claim": 'Or send 「claim <code>」 to the bot in a private chat (no command prefix needed); zhin status shows the code (one-time, rotates on restart; logs carry only a hash prefix).',
    "roles.noOwner.sandbox": 'Host-wide abilities (dangerous tools, configuration, restart) need a global owner. Only simulation adapters (the Sandbox) are loaded, where claims and bind codes are refused: turn on "Speak as my chat identity" in the Sandbox and send a message (it creates the identity console-<user id> for your Console account), then grant that identity global owner under Chat roles.',
    "roles.action": 'Open chat roles',
    "roles.imported.title": '{count} chat role grants were imported from the configuration',
    "roles.imported.detail": '{entries}. Review them, revoke any under Chat roles, then mark this as read.',
    "roles.imported.promote": 'An account-level owner is not the host owner; with no global owner yet, you may promote one of them to global owner under Chat roles.',
    "roles.imported.personalLine": 'ai.personalPrincipals: {user} is linked to {count} chat identities: {identities} (linked only, no role)',
    "roles.imported.promoteMe": 'The person linked to your Console account holds no role and there is no global owner yet: make that person the global owner as well? Confirm under My chat identity.',
    "roles.imported.promoteMeAction": 'Make global owner…',
    "roles.pending.title": '{count} people-list or identity-link entries from the configuration wait for review',
    "roles.pending.personalLine": '{user} would be linked to {count} chat identities: {identities}',
    "roles.link.user": 'Console user #{id}',
    "roles.link.viewer": 'you ({name})',
    "roles.link.viewerUnnamed": 'you',
    "roles.link.identity": '{account} ({id})',
    "roles.pending.personalDetail": 'New or changed ai.personalPrincipals links: {entries}. A link grants no role but lets that Console account speak as the person (Sandbox), so it never applies by itself; import or ignore each.',
    "roles.pending.detail": '{entries}. They were not granted automatically (whoever edits the file is not necessarily an owner) and were removed from the file; import or ignore each.',
  },
});

const LOGIN_STEPS = new Set(['qrcode', 'sms', 'slider', 'device', 'auth']);
const TRANSPORT_STATES = new Set(['idle', 'connecting', 'open', 'reconnecting', 'closed', 'stopped']);
const MAX_LISTED = 5;
const MAX_DETAIL = 500;

function clip(text: string): string {
  return text.length > MAX_DETAIL ? `${text.slice(0, MAX_DETAIL - 1)}…` : text;
}

function listed(values: readonly string[], locale: Locale): string {
  const shown = formatList(locale, values.slice(0, MAX_LISTED));
  return values.length > MAX_LISTED ? `${shown} …(+${values.length - MAX_LISTED})` : shown;
}

const segment = (value: string) => encodeURIComponent(value);

/** Console deep links (console-routes.mjs). */
export const ATTENTION_PATHS = Object.freeze({
  /** `/scope/<adapter>/<name>`: the Console scope picker's account route (`endpoint.list` row `adapter` / `name`). */
  endpointAccess: (adapter: string, endpoint: string) => `/scope/${segment(adapter)}/${segment(endpoint)}?tab=access`,
  adapterAccounts: (instanceKey: string) => `/plugins/${segment(instanceKey)}`,
  plugin: (instanceKey: string) => `/plugins/${segment(instanceKey)}`,
  plugins: '/plugins',
  config: '/ops/config',
  toolApprovals: '/ops/schedules?tab=admin',
  mcp: '/introspection?tab=mcp',
  /** Model services page, focused on one account (#1270). */
  inferenceAccount: (accountId: string) => `/features/ai?account=${segment(accountId)}`,
  /** Model purposes page (#1270). */
  inferencePurposes: '/features/ai?tab=purposes',
  schedules: '/ops/schedules',
  errorLogs: '/logs?level=error',
  /** Global scope page, chat roles tab (ADR 0056 §3 / ADR 0060 §7). */
  chatRoles: '/scope?tab=roles',
  /** Console 「聊天成员」 page, own identity panel (ADR 0060 §3.1 「设为全局 owner」). */
  chatIdentityMe: '/chat-members?me=1',
});

// ---------------------------------------------------------------- configuration problems

/** What `config.invalid` may say about an unreadable file: never the parser's excerpt or an absolute path. */
export interface AttentionConfigProblem {
  /** Project-relative file name (base name outside the project); `null` when unknown. */
  readonly file: string | null;
  readonly kind: 'syntax' | 'root' | 'io' | 'other';
  readonly format?: 'YAML' | 'JSON';
  /** `E…` system error code for `io`. */
  readonly code?: string;
  readonly line?: number;
  readonly column?: number;
}

const ROOT_NOT_OBJECT = 'The document root must be an object';

function displayFile(file: string, projectRoot: string | undefined): string {
  if (projectRoot) {
    const relativePath = relative(projectRoot, resolve(projectRoot, file));
    if (relativePath && !relativePath.startsWith('..') && !isAbsolute(relativePath)) return relativePath.split(sep).join('/');
  }
  return basename(file);
}

function positionOf(text: string): { line: number; column?: number } | undefined {
  const both = /\bline (\d+),? column (\d+)/u.exec(text);
  if (both) return { line: Number(both[1]), column: Number(both[2]) };
  const line = /\bline (\d+)/u.exec(text);
  return line ? { line: Number(line[1]) } : undefined;
}

/** Reduces a configuration read error to file + position + kind. */
export function describeConfigProblem(error: unknown, projectRoot?: string): AttentionConfigProblem {
  const record = error && typeof error === 'object' ? error as Record<string, unknown> : {};
  const path = typeof record.file === 'string' ? record.file : typeof record.path === 'string' ? record.path : undefined;
  const file = path ? displayFile(path, projectRoot) : null;
  if (record.name === 'ConfigDocumentParseError' && Array.isArray(record.issues)) {
    const issues = record.issues.filter((issue): issue is string => typeof issue === 'string');
    const format = record.format === 'JSON' ? 'JSON' as const : 'YAML' as const;
    if (issues.length > 0 && issues.every(issue => issue === ROOT_NOT_OBJECT)) return Object.freeze({ file, kind: 'root', format });
    const position = issues.map(positionOf).find(Boolean);
    return Object.freeze({ file, kind: 'syntax', format, ...position });
  }
  if (typeof record.code === 'string' && /^E[A-Z0-9]+$/u.test(record.code)) return Object.freeze({ file, kind: 'io', code: record.code });
  return Object.freeze({ file, kind: 'other' });
}

// ---------------------------------------------------------------- collection

export interface CollectAttentionOptions {
  readonly locale?: unknown;
  readonly allows: AttentionAllows;
  readonly observations?: AttentionObservations;
  readonly now?: () => number;
  /** Plugin permission levels for `tool_approvals:read` / `ops:approve`. */
  readonly allowsPluginPermission?: (permission: string) => boolean;
  /** Shares the raw reads of plugins / config / MCP / logs between requests. */
  readonly cache?: AttentionSourceCache;
  /** Logs unavailable sources and failed plugin reads (rate-limited per key). */
  readonly warnings?: AttentionWarnings;
  /** The signed-in Console user (`user:<id>` without the prefix); items about the viewer's own link use it. */
  readonly viewerUserId?: string;
  /** The viewer's Console display name (forwarded principal), shown for links to the viewer's own account. */
  readonly viewerName?: string;
}

/** Inference preparation reasons that a retry may fix. */
const TRANSIENT_PREPARATION = new Set(['preparation-timeout', 'onboarding-timeout', 'request-timeout', 'transport']);

/** Which hint explains a preparation failure (route messages use the same split). */
export function preparationHint(failure: Readonly<{ reason?: string; upstreamStatus?: number }>): 'project' | 'unsupportedClient' | 'validation' | 'retry' | 'other' {
  if (failure.reason === 'UNSUPPORTED_CLIENT') return 'unsupportedClient';
  if (failure.reason === 'project-required') return 'project';
  if (failure.reason === 'validation-required') return 'validation';
  if (TRANSIENT_PREPARATION.has(failure.reason ?? '') || (failure.upstreamStatus ?? 0) >= 500) return 'retry';
  return 'other';
}

const P = CONSOLE_PERMISSIONS;
const TOOL_APPROVAL_READ = ['tool_approvals:read', 'ops:approve'] as const;

const endpointTarget = (adapter: string, endpoint: string): ConsoleScopeTarget => Object.freeze({ kind: 'endpoint', adapter, endpoint });
const accountKey = (adapter: string, name: string) => `${adapter}\u0000${name}`;
/** Endpoint phases of an account whose last start attempt failed (#1250). */
const START_FAILED_PHASES: ReadonlySet<string> = new Set(['failed', 'retrying']);

/** An item before its source's read is known to be complete. */
interface AttentionDraft {
  readonly kind: ConsoleAttentionKind;
  readonly severity: ConsoleAttentionSeverity;
  readonly subject?: ConsoleAttentionSubject;
  readonly state: unknown;
  readonly title: string;
  readonly detail: string;
  readonly action: { readonly label: string; readonly path: string };
  /** The source's own start time; otherwise the first observation. */
  readonly since?: number;
  /** Observed regardless of the caller; listed only when this is true. */
  readonly visible?: boolean;
  /** Structured reason (#1270). */
  readonly reason?: ConsoleAttentionReason;
  /** People a chat-roles item is about (#1250); not part of the id or the revision. */
  readonly links?: readonly ConsoleAttentionPersonLink[];
  /** What of `state` the item publishes (`ConsoleAttentionItem.state`, #1250); `state` alone feeds the revision. */
  readonly published?: ConsoleAttentionItemState;
}

interface ConfigRead {
  readonly source?: Awaited<ReturnType<AttentionConfiguration['source']>>;
  readonly problem?: AttentionConfigProblem;
  readonly secrets: readonly { readonly path: readonly string[] }[];
}

/**
 * The login task's account in Console terms (`adapter` / `name` of its `endpoint.list` row),
 * matched like the Endpoint runtime matches login flows; the task's own fields otherwise.
 */
function loginAccount(task: AttentionLoginTask, rows: readonly AttentionEndpoint[] | undefined): { adapter: string; name: string; id?: string; adapterType?: string } {
  const row = task.canonicalId !== undefined
    ? rows?.find(item => item.id === task.canonicalId)
    : rows?.find(item => item.adapter === task.adapter && (item.name === task.endpointKey || (item.id !== undefined && item.id === task.endpointKey)));
  if (row) {
    return { adapter: row.adapter, name: row.name, ...(row.id !== undefined ? { id: row.id } : {}), ...(row.adapterType !== undefined ? { adapterType: row.adapterType } : {}) };
  }
  return { adapter: task.adapter, name: task.endpointKey, ...(task.canonicalId !== undefined ? { id: task.canonicalId } : {}) };
}

/** Gathers, filters and sorts the attention items the caller may view. */
export async function collectAttention(sources: AttentionSources, options: CollectAttentionOptions): Promise<ConsoleAttentionList> {
  const locale = resolveLocale(options.locale);
  const t = (key: Parameters<ReturnType<typeof messages>>[0], values?: Record<string, string | number>) => messages(locale)(key, values);
  const now = options.now ?? Date.now;
  const at = now();
  const observations = options.observations ?? new AttentionObservations();
  const allows = options.allows;
  const shared = <T>(name: AttentionCachedSource, load: () => Promise<T>): Promise<T> => options.cache ? options.cache.read(name, load) : load();
  const items: ConsoleAttentionItem[] = [];
  const unavailable: { readonly source: AttentionSourceName; readonly reason: string }[] = [];

  // A source is read only when the caller may view something it reports. A read is all or
  // nothing: its items (and observations) are committed only when the whole read succeeded, so a
  // source is either fully present or listed in `unavailable` with a sanitized reason (and a
  // rate-limited warning). Observations are settled from the full (unfiltered) read so another
  // viewer's filter never resets them.
  const read = async (name: AttentionSourceName, run: () => readonly AttentionDraft[] | Promise<readonly AttentionDraft[]>): Promise<void> => {
    let drafts: readonly AttentionDraft[];
    try { drafts = await run(); } catch (error) {
      const reason = attentionFailureReason(error);
      unavailable.push(Object.freeze({ source: name, reason }));
      // #1270: a Root that is starting or stopping is expected, not a fault worth a WARN.
      if (isAttentionNotReady(error)) options.warnings?.debug(`source ${name} unavailable`, reason);
      else options.warnings?.warn(`source ${name} unavailable`, reason);
      return;
    }
    const present = new Set<string>();
    for (const draft of drafts) {
      const id = attentionItemId(draft.kind, draft.subject);
      present.add(id);
      const since = draft.since ?? observations.since(id, name, at);
      if (draft.visible === false) continue;
      items.push(Object.freeze({
        id,
        revision: attentionRevision(draft.state),
        kind: draft.kind,
        severity: draft.severity,
        title: draft.title,
        detail: clip(draft.detail),
        ...(draft.subject ? { subject: Object.freeze({ ...draft.subject }) } : {}),
        since: new Date(since).toISOString(),
        action: Object.freeze({ ...draft.action }),
        source: name,
        ...(draft.reason ? { reason: Object.freeze({ ...draft.reason }) } : {}),
        ...(draft.links?.length ? { links: Object.freeze(draft.links.map(link => Object.freeze({ ...link }))) } : {}),
        ...(draft.published ? { state: Object.freeze({ ...draft.published }) } : {}),
      }));
    }
    observations.settle(name, present);
  };

  // #1270: while the instance is starting no source can be read; answer that instead of N warnings.
  let ready: boolean;
  try { ready = sources.ready ? sources.ready() : true; } catch { ready = false; }
  if (!ready) {
    options.warnings?.debug('instance', 'starting');
    return Object.freeze({ status: 'starting' as const, items: Object.freeze([]), generatedAt: new Date(at).toISOString() });
  }

  const anyEndpointView = allows(P.ENDPOINT_VIEW, Object.freeze({ kind: 'any' }));
  // Endpoint rows (live): offline accounts, and the account each login task belongs to.
  let rows: readonly AttentionEndpoint[] | undefined;
  let rowsError: { readonly error: unknown } | undefined;
  if (sources.endpoints && anyEndpointView) {
    try { rows = await sources.endpoints(); } catch (error) { rowsError = { error }; }
  }

  const waiting = new Set<string>();
  if (sources.loginTasks && anyEndpointView) {
    await read('login-assist', () => sources.loginTasks!().map((task): AttentionDraft => {
      const account = loginAccount(task, rows);
      waiting.add(accountKey(account.adapter, account.name));
      const step = LOGIN_STEPS.has(task.type) ? task.type as 'qrcode' : 'other';
      return {
        kind: 'login.pending',
        severity: 'danger',
        subject: { adapter: account.adapter, endpointKey: account.name, loginTaskId: task.id },
        state: { type: task.type },
        title: t('login.title', { account: `${account.adapter} / ${account.name}` }),
        detail: t('login.detail', { step: t(`login.step.${step}`) }),
        action: { label: t('login.action'), path: ATTENTION_PATHS.endpointAccess(account.adapter, account.name) },
        since: task.createdAt,
        visible: allowsEndpointAccount(allows, P.ENDPOINT_VIEW, account),
      };
    }));
  }

  if (sources.endpoints && anyEndpointView) {
    await read('endpoints', () => {
      if (rowsError) throw rowsError.error;
      if (!rows) throw new Error('endpoints unavailable');
      // Offline for real: not connecting / reconnecting, not stopped on purpose, not waiting for a login step.
      // #1250: an account whose start failed (`failed`, or `retrying` with back-off) is offline too,
      // whatever its transport says; its `lastError` says why.
      return rows.filter(row => !row.connected
        && (START_FAILED_PHASES.has(row.phase) || (row.phase === 'offline' && row.transportState !== 'stopped'))
        && !row.pendingLogin && !waiting.has(accountKey(row.adapter, row.name))).map((row): AttentionDraft => {
        const account = `${row.adapter} / ${row.name}`;
        const gap = locale === 'en' ? ' ' : '';
        // #1250 (`console-offline-no-reason`): an admitted account whose adapter reports no transport
        // state and that has no failure is "not reported", never "offline"; title and detail agree.
        const unreported = !TRANSPORT_STATES.has(row.transportState) && !row.lastError && !START_FAILED_PHASES.has(row.phase) && row.admitted !== false;
        if (unreported) {
          return {
            kind: 'endpoint.offline',
            severity: 'info',
            subject: { adapter: row.adapter, endpointKey: row.name },
            // The revision input stays what it was before #1250 split "unreported" from "offline",
            // so an item a viewer dismissed earlier stays dismissed; "not reported" is display only.
            state: { transportState: row.transportState },
            title: t('endpoint.unreported.title', { account }),
            detail: t('endpoint.unreported.detail'),
            reason: { category: 'state', code: 'state-unreported', message: t('endpoint.unreported.title', { account }) },
            action: { label: t('endpoint.action'), path: ATTENTION_PATHS.endpointAccess(row.adapter, row.name) },
            visible: allowsEndpointAccount(allows, P.ENDPOINT_VIEW, row),
          };
        }
        const detail = t('endpoint.detail', { state: t(`endpoint.state.${TRANSPORT_STATES.has(row.transportState) ? row.transportState as 'idle' : 'unknown'}`) });
        const when = (value: number) => new Date(value).toISOString();
        const retries = row.startAttempt && row.startAttempt > 0
          ? row.nextRetryAt !== undefined ? t('endpoint.retry', { count: row.startAttempt, at: when(row.nextRetryAt) }) : t('endpoint.retryNow', { count: row.startAttempt })
          : '';
        const failedAt = row.lastError?.at !== undefined ? t('endpoint.failedAt', { at: when(row.lastError.at) }) : '';
        const facts = [failedAt, retries].filter(Boolean).join(gap);
        return {
          kind: 'endpoint.offline',
          severity: 'warning',
          subject: { adapter: row.adapter, endpointKey: row.name },
          state: { transportState: row.transportState, ...(START_FAILED_PHASES.has(row.phase) ? { phase: row.phase } : {}) },
          title: t('endpoint.title', { account }),
          // #1250: the classified, redacted reason of the last failed start, when there is one, with
          // when it failed and the automatic retries.
          detail: row.lastError
            ? `${detail} ${t('endpoint.reason', { category: row.lastError.category, message: attentionFailureReason(row.lastError.message) })}${row.lastError.restored ? t('restored') : ''}${facts ? `${locale === 'en' ? '. ' : '。'}${facts}` : ''}`
            : facts ? `${detail}${gap}${facts}` : detail,
          ...(row.lastError ? { reason: {
            category: row.lastError.category, code: 'start-failed', message: attentionFailureReason(row.lastError.message),
            ...(row.lastError.restored ? { restored: true } : {}),
            ...(row.lastError.at !== undefined ? { at: new Date(row.lastError.at).toISOString() } : {}),
          } } : {}),
          action: { label: t('endpoint.action'), path: ATTENTION_PATHS.endpointAccess(row.adapter, row.name) },
          visible: allowsEndpointAccount(allows, P.ENDPOINT_VIEW, row),
        };
      });
    });
  }

  if (sources.endpointConfigDrift && anyEndpointView) {
    await read('endpoint-config', async () => (await sources.endpointConfigDrift!()).map((drift): AttentionDraft => {
      const parts = [
        ...(drift.configOnly.length ? [t('drift.configOnly', { ids: listed(drift.configOnly, locale) })] : []),
        ...(drift.savedOnly.length ? [t('drift.savedOnly', { ids: listed(drift.savedOnly, locale) })] : []),
        ...(drift.changed.length ? [t('drift.changed', { ids: listed(drift.changed, locale) })] : []),
      ];
      return {
        kind: 'endpoint.config-drift',
        severity: 'warning',
        subject: { adapter: drift.instanceKey, plugin: drift.instanceKey },
        state: { configOnly: drift.configOnly, savedOnly: drift.savedOnly, changed: drift.changed },
        title: t('drift.title', { adapter: drift.instanceKey }),
        detail: t('drift.detail', { parts: formatList(locale, parts, { separator: 'semicolon' }) }),
        action: { label: t('drift.action'), path: ATTENTION_PATHS.adapterAccounts(drift.instanceKey) },
        visible: allows(P.ENDPOINT_VIEW, Object.freeze({ kind: 'adapter', adapter: drift.instanceKey })),
      };
    }));
  }

  // #1250: command routes another registration already holds (the instance keeps running).
  if (sources.commandConflicts && allows(P.FEATURE_VIEW)) {
    await read('commands', () => sources.commandConflicts!().map((conflict): AttentionDraft => {
      const { skipped, kept, route } = conflict;
      // The Root plugin (the project's own `commands/`) has no plugin page and no instance key to show.
      const pluginName = (side: AttentionCommandClaimant) => side.root ? t('command.rootPlugin') : side.plugin;
      const display = (side: AttentionCommandClaimant) => ({ plugin: pluginName(side), command: side.command, entry: side.entry ?? '' });
      // What users type: the command's display name, or the alias / shortcut text (never a route shape).
      const typed = (side: AttentionCommandClaimant) => side.kind === 'command' ? side.command : side.entry ?? side.command;
      const holder = t(`command.holder.${kept.kind}`, display(kept));
      const detail = skipped.kind === 'command'
        ? t('command.detail.command', { route: typed(skipped), holder, plugin: pluginName(skipped) })
        : t('command.detail.entry', { route: typed(skipped), holder, what: t(`command.what.${skipped.kind}`) });
      const gap = locale === 'en' ? ' ' : '';
      const advice = t('command.advice', { plugin: pluginName(skipped), other: pluginName(kept),
        path: skipped.localPath || typed(skipped), otherPath: kept.localPath || typed(kept) });
      // #1250: a later plugin's command took an alias / shortcut of an earlier plugin: what users
      // were used to typing now silently runs another plugin's command.
      const taken = conflict.takenByLater
        ? t('command.takenByLater', { entry: typed(skipped), plugin: pluginName(skipped), other: pluginName(kept) }) : '';
      return {
        kind: 'command.conflict', severity: conflict.takenByLater ? 'danger' : 'warning',
        subject: { plugin: skipped.plugin, pluginId: skipped.owner, commandRoute: route, command: skipped.command, commandKind: skipped.kind },
        state: { skipped, kept, takenByLater: conflict.takenByLater === true },
        title: t(`command.title.${skipped.kind}`, { ...display(skipped), other: pluginName(kept) }),
        detail: [taken, detail, advice].filter(Boolean).join(gap),
        action: { label: t('plugin.action'), path: skipped.root ? ATTENTION_PATHS.plugins : ATTENTION_PATHS.plugin(skipped.plugin) },
        reason: { category: 'config', code: `command-${skipped.kind}-conflict` },
      };
    }));
  }

  if (sources.plugins && allows(P.FEATURE_VIEW)) {
    await read('plugins', async () => {
      const result = await shared('plugins', sources.plugins!);
      const drafts: AttentionDraft[] = [];
      // The dependency graph is the project's: one item, not one per plugin.
      if (result.dependencies?.status === 'failed') {
        drafts.push({ kind: 'plugin.dependencies', severity: 'danger', state: { error: result.dependencies.error },
          title: t('plugin.dependencies.title'), detail: result.dependencies.error,
          action: { label: t('plugin.dependencies.action'), path: ATTENTION_PATHS.plugins } });
      }
      // A plugin whose state cannot be read is reported on its own; the others still are. When
      // every declared plugin fails for the same reason (e.g. legacy lifecycle state), that is a
      // project problem: one item, not one per plugin.
      const failures = result.states.flatMap(settled => settled.status === 'rejected'
        ? [{ plugin: settled.instanceKey, reason: attentionFailureReason(settled.reason) }] : []);
      const inspectDetail = (reason: string) => {
        const command = suggestedCommand(reason);
        const detail = t('plugin.inspect.detail', { reason });
        if (!command) return detail;
        return `${detail}${/[.。!！?？]$/u.test(detail) ? '' : locale === 'en' ? '.' : '。'}${locale === 'en' ? ' ' : ''}${t('plugin.inspect.hint', { command })}`;
      };
      const reasons = new Set(failures.map(failure => failure.reason));
      if (failures.length > 1 && failures.length === result.states.length && reasons.size === 1) {
        const [reason] = reasons as Set<string>;
        const plugins = failures.map(failure => failure.plugin).sort();
        options.warnings?.warn('plugins inspect', `${reason} (${plugins.length} plugins)`);
        drafts.push({ kind: 'plugin.error', severity: 'danger', state: { inspect: reason, plugins },
          title: t('plugin.inspect.all.title', { count: plugins.length }), detail: inspectDetail(reason!),
          action: { label: t('plugin.dependencies.action'), path: ATTENTION_PATHS.plugins } });
        return drafts;
      }
      for (const failure of failures) {
        options.warnings?.warn(`plugin ${failure.plugin} inspect`, failure.reason);
        drafts.push({ kind: 'plugin.error', severity: 'danger', subject: { plugin: failure.plugin }, state: { inspect: failure.reason },
          title: t('plugin.inspect.title', { plugin: failure.plugin }), detail: inspectDetail(failure.reason),
          action: { label: t('plugin.action'), path: ATTENTION_PATHS.plugin(failure.plugin) } });
      }
      for (const settled of result.states) {
        if (settled.status === 'rejected') continue;
        const state = settled.value;
        if (state.disabled) continue;
        const subject = { plugin: state.instanceKey };
        const action = { label: t('plugin.action'), path: ATTENTION_PATHS.plugin(state.instanceKey) };
        if (state.status === 'degraded') {
          drafts.push({ kind: 'plugin.error', severity: 'danger', subject, state: { issues: state.issues },
            title: t('plugin.error.title', { plugin: state.instanceKey }), detail: state.issues.join('; '), action });
        }
        const validation = state.validation;
        if (validation && (!validation.valid || validation.missingEnv.length > 0)) {
          const parts = [
            ...validation.errors.slice(0, MAX_LISTED).map(error => error.path ? `${error.path}: ${error.message}` : error.message),
            ...(validation.missingEnv.length ? [t('plugin.missingEnv', { names: listed(validation.missingEnv, locale) })] : []),
          ];
          drafts.push({ kind: 'plugin.config', severity: 'warning', subject,
            state: { errors: validation.errors, missingEnv: validation.missingEnv },
            title: t('plugin.config.title', { plugin: state.instanceKey }), detail: parts.join('; '), action });
        }
      }
      return drafts;
    });
  }

  if (sources.configuration && allows(P.OPS_CONFIG_READ)) {
    const configuration = sources.configuration;
    const action = { label: t('config.action'), path: ATTENTION_PATHS.config };
    await read('config', async () => {
      const result = await shared('config', async (): Promise<ConfigRead> => {
        let source: ConfigRead['source'];
        try { source = await configuration.source(); }
        catch (error) { return { problem: describeConfigProblem(error, configuration.projectRoot), secrets: [] }; }
        return { source, secrets: configuration.literalSecrets ? await configuration.literalSecrets() : [] };
      });
      const drafts: AttentionDraft[] = [];
      if (result.problem) {
        const problem = result.problem;
        const file = problem.file ?? t('config.invalid.file');
        const where = problem.line === undefined ? file
          : problem.column === undefined ? t('config.invalid.line', { file, line: problem.line })
            : t('config.invalid.at', { file, line: problem.line, column: problem.column });
        const kind = problem.kind === 'syntax' ? t('config.invalid.kind.syntax', { format: problem.format ?? 'YAML' })
          : problem.kind === 'io' ? t('config.invalid.kind.io', { code: problem.code ?? '' })
            : t(`config.invalid.kind.${problem.kind}`);
        drafts.push({ kind: 'config.invalid', severity: 'danger', state: problem, title: t('config.invalid.title'),
          detail: t('config.invalid.detail', { where, kind }), action });
      }
      const source = result.source;
      if (source) {
        const groups = source.application?.groups ?? [];
        const status = source.applicationError
          ?? (groups.some(group => group.status === 'failed') ? 'failed' : groups.some(group => group.status === 'blocked') ? 'blocked' : undefined);
        if (status && status !== 'superseded') {
          drafts.push({ kind: 'config.apply-failed', severity: 'warning', state: { status, operation: source.application?.operationId ?? null },
            title: t('config.apply.title'), detail: t('config.apply.detail', { status: t(`config.apply.${status}`) }), action });
        }
      }
      if (result.secrets.length) {
        const paths = result.secrets.map(secret => formatPath(secret.path));
        drafts.push({ kind: 'config.literal-secrets', severity: 'warning', state: { paths },
          title: t('config.secrets.title', { count: result.secrets.length }), detail: t('config.secrets.detail', { paths: listed(paths, locale) }), action });
      }
      return drafts;
    });
  }

  const approvalsAllowed = options.allowsPluginPermission
    ? TOOL_APPROVAL_READ.some(permission => options.allowsPluginPermission!(permission))
    : TOOL_APPROVAL_READ.some(permission => allows(permission));
  if (sources.toolApprovals && approvalsAllowed) {
    await read('tool-approvals', () => (sources.toolApprovals!() ?? []).map((card): AttentionDraft => ({
      kind: 'tool-approval.pending', severity: 'warning', subject: { approvalId: card.id }, state: { id: card.id, sessionKey: card.sessionKey },
      title: t('approval.title', { tool: card.toolName }), detail: t('approval.detail', { session: approvalSession(card) }),
      action: { label: t('approval.action'), path: ATTENTION_PATHS.toolApprovals }, since: card.createdAt,
    })));
  }

  if (sources.mcpServers && allows(P.STATUS_VIEW)) {
    // #1250: a failed connect, or a connected server no Agent binds (第 41 批), is something to act
    // on. A server that has not connected yet (waiting to connect) or is not loaded by the running
    // Agent is shown on the MCP page only.
    await read('mcp', async () => {
      const servers = await shared('mcp', async () => sources.mcpServers!());
      return servers.filter(server => !server.connected && server.lastError !== undefined).map((server): AttentionDraft => {
        const failure = server.lastError;
        const message = failure ? attentionFailureReason(failure.message) : undefined;
        return {
          kind: 'mcp.disconnected', severity: 'warning', subject: { mcpServer: server.name },
          state: { connected: false, ...(failure ? { category: failure.category, message } : {}) },
          title: t('mcp.title', { server: server.name }),
          // #1270: say why, from the last failed connect (or the journal, before a restart).
          detail: failure
            ? `${t('mcp.detail')} ${t('mcp.reason', { category: failure.category, message: message! })}${server.restored ? t('restored') : ''}`
            : t('mcp.detail'),
          action: { label: t('mcp.action'), path: ATTENTION_PATHS.mcp },
          ...(failure ? { reason: {
            category: failure.category, code: 'connect-failed', message: message!,
            ...(server.restored ? { restored: true } : {}),
            ...(failure.at !== undefined ? { at: new Date(failure.at).toISOString() } : {}),
          } } : {}),
        };
      }).concat(servers
        // #1250 第 41 批 mcp-connected-but-unbound: `ai.mcpServers` only connects; a turn gets the
        // tools of the servers its Agent binds. Connected but bound by no Agent: nobody can use it.
        .filter(server => server.connected && server.boundAgents !== undefined && server.boundAgents.length === 0)
        .map((server): AttentionDraft => ({
          kind: 'mcp.unbound', severity: 'warning', subject: { mcpServer: server.name, configPath: 'ai.agents' },
          state: { connected: true, boundAgents: 0 },
          title: t('mcp.unbound.title', { server: server.name }),
          detail: t('mcp.unbound.detail', { server: server.name }),
          action: { label: t('mcp.unbound.action'), path: ATTENTION_PATHS.config },
          reason: { code: 'unbound' },
        })));
    });
  }

  // #1250 第 29 批：配置的语音能力因外部命令不可执行而不可用（如 edge TTS 没有可运行的 edge-tts）。
  if (sources.speech && allows(P.STATUS_VIEW)) {
    await read('speech', () => sources.speech!().map((issue): AttentionDraft => {
      // Only the command's last path segment is shown; the configured value may be a home path.
      const command = attentionFailureReason(issue.command);
      return {
        kind: 'speech.unavailable', severity: issue.reason === 'timeout' ? 'info' : 'warning',
        subject: { configPath: issue.configPath },
        state: { feature: issue.feature, provider: issue.provider, reason: issue.reason, command },
        title: t(`speech.title.${issue.feature}`, { provider: issue.provider }),
        detail: t(`speech.detail.${issue.reason}`, { command, path: issue.configPath }),
        action: { label: t('speech.action'), path: ATTENTION_PATHS.config },
        reason: { category: 'config', code: issue.reason, ...(issue.at !== undefined ? { at: new Date(issue.at).toISOString() } : {}) },
        ...(issue.at !== undefined ? { since: issue.at } : {}),
      };
    }));
  }

  if (sources.unschedulableJobs && allows(P.OPS_SCHEDULE_READ)) {
    await read('schedule', () => (sources.unschedulableJobs!() ?? []).map((job): AttentionDraft => {
      const reason = ['invalid_schedule', 'no_next_run', 'expired'].includes(job.reason) ? job.reason : 'no_next_run';
      return {
        kind: 'schedule.unschedulable', severity: 'warning', subject: { scheduleJobId: job.jobId }, state: { reason },
        title: t('schedule.title', { job: job.label || job.jobId }),
        detail: t(`schedule.detail.${reason}` as Parameters<ReturnType<typeof messages>>[0]),
        action: { label: t('schedule.action'), path: ATTENTION_PATHS.schedules }, since: job.since,
      };
    }));
  }

  if (sources.errorLogs && allows(P.STATUS_VIEW)) {
    await read('logs', async () => {
      const logs = await shared('logs', sources.errorLogs!);
      if (logs === null) throw new Error('log store unavailable');
      if (logs.count <= 0) return [];
      const latest = logs.latest ? Date.parse(logs.latest) : Number.NaN;
      const hours = logs.windowHours ?? DEFAULT_ERROR_LOG_WINDOW_HOURS;
      return [{ kind: 'logs.errors', severity: 'info', state: { count: logs.count, latest: logs.latest, windowHours: hours },
        title: t('logs.title', { count: logs.count, hours }), detail: t('logs.detail', { hours }),
        action: { label: t('logs.action'), path: ATTENTION_PATHS.errorLogs },
        ...(Number.isNaN(latest) ? {} : { since: latest }) }];
    });
  }

  // #1270: Host model accounts that need an operator.
  if (sources.inferenceAccounts && allows(P.AGENT_VIEW)) {
    await read('inference', async () => (await shared('inference', sources.inferenceAccounts!)).map((account): AttentionDraft => {
      const name = account.label || account.accountId;
      const action = { label: t('inference.action'), path: ATTENTION_PATHS.inferenceAccount(account.accountId) };
      const subject = { inferenceAccount: account.accountId };
      if (account.state === 'preparation-failed') {
        const failure = account.preparationFailure ?? { code: 'preparation-failed' };
        const facts = [
          `code=${failure.code}`,
          ...(failure.step ? [`step=${failure.step}`] : []),
          ...(failure.upstreamStatus === undefined ? [] : [`upstreamStatus=${failure.upstreamStatus}`]),
          ...(failure.reason ? [`reason=${failure.reason}`] : []),
        ].join(' ');
        return {
          kind: 'inference.account', severity: 'danger', subject,
          state: { state: account.state, revision: account.revision, code: failure.code, step: failure.step ?? null, reason: failure.reason ?? null },
          title: t('inference.title.preparation-failed', { account: name }),
          detail: `${t('inference.detail.preparation', { service: account.serviceLabel, facts, hint: t(`inference.hint.${preparationHint(failure)}`) })}${failure.restored ? t('restored') : ''}`,
          action,
          ...(failure.at !== undefined ? { since: failure.at } : {}),
          reason: {
            category: 'preparation', code: failure.code,
            ...(failure.step ? { step: failure.step } : {}),
            ...(failure.reason ? { reason: failure.reason } : {}),
            ...(failure.upstreamStatus === undefined ? {} : { upstreamStatus: failure.upstreamStatus }),
            ...(failure.restored ? { restored: true } : {}),
            ...(failure.at !== undefined ? { at: new Date(failure.at).toISOString() } : {}),
          },
        };
      }
      const failure = account.failure ? ` (${account.failure}${account.failureStatus === undefined ? '' : ` HTTP ${account.failureStatus}`})` : '';
      return {
        kind: 'inference.account', severity: account.state === 'uncertain' ? 'warning' : 'danger', subject,
        state: { state: account.state, revision: account.revision, failure: account.failure ?? null },
        title: t(`inference.title.${account.state}`, { account: name }),
        detail: account.state === 'uncertain'
          ? t('inference.detail.uncertain', { service: account.serviceLabel, failure })
          : t(`inference.detail.${account.state}`, { service: account.serviceLabel }),
        action,
        reason: { category: 'auth', code: account.state,
          ...(account.failure ? { reason: account.failure } : {}),
          ...(account.failureStatus === undefined ? {} : { upstreamStatus: account.failureStatus }) },
      };
    }));
  }

  // #1270: saved settings the runtime ignores (e.g. a sub-agent model choice that falls back to chat).
  if (sources.ineffectiveConfig && allows(P.AGENT_VIEW)) {
    await read('agent-config', async () => (await shared('agent-config', sources.ineffectiveConfig!)).map((entry): AttentionDraft => ({
      kind: 'config.ineffective', severity: 'warning', subject: { configPath: entry.path },
      state: { reason: entry.reason, agents: entry.agents ?? [] },
      title: t('ineffective.title', { path: entry.path }),
      detail: t(`ineffective.detail.${entry.reason}`, { agents: entry.agents?.length ? listed(entry.agents, locale) : '—' }),
      action: { label: t('ineffective.action'), path: ATTENTION_PATHS.inferencePurposes },
      reason: { category: 'config', code: entry.reason },
    })));
  }

  // ADR 0060: chat role bootstrap and configuration import (global iam.manage only: who holds a
  // role and who was named in the configuration is not public).
  if (sources.chatRoles && allows(P.IAM_MANAGE)) {
    await read('chat-roles', async () => {
      const state = await sources.chatRoles!();
      const action = { label: t('roles.action'), path: ATTENTION_PATHS.chatRoles };
      const drafts: AttentionDraft[] = [];
      // #1250 (`principal-link-attention-ids`): platform ids keep their last four characters only.
      const who = (entry: { adapter: string; userId: string; role: string; source: string }) =>
        `${entry.source}：${entry.adapter}（${maskAttentionPlatformId(entry.userId, locale)}） → ${entry.role}`;
      // The instance never reads gateway.db (ADR 0059): it names only the viewer; other users are a
      // short id here and the item's `links` carry the full ids for the Console to name them.
      const userLabel = (consoleUserId: string) => consoleUserId === options.viewerUserId
        ? options.viewerName?.trim() ? t('roles.link.viewer', { name: options.viewerName.trim().slice(0, 64) }) : t('roles.link.viewerUnnamed')
        : t('roles.link.user', { id: consoleUserId.slice(0, 8) });
      const identityLabel = (identity: Pick<AttentionPersonalLink, 'adapter' | 'endpoint' | 'userId'>) => t('roles.link.identity', {
        account: identity.endpoint ? `${identity.adapter}·${identity.endpoint}` : identity.adapter,
        id: maskAttentionPlatformId(identity.userId, locale) });
      const personLines = (links: readonly AttentionPersonalLink[], key: 'roles.pending.personalLine' | 'roles.imported.personalLine') =>
        groupAttentionPersonalLinks(links).map(person => t(key, { user: userLabel(person.consoleUserId), count: person.identities.length,
          identities: listed(person.identities.map(identityLabel), locale) }));
      const people = (links: readonly AttentionPersonalLink[]) => groupAttentionPersonalLinks(links).map(person => ({
        consoleUserId: person.consoleUserId,
        identities: person.identities.map(identity => ({ adapter: identity.adapter, ...(identity.endpoint ? { endpoint: identity.endpoint } : {}),
          userIdTail: [...identity.userId].slice(-4).join('') })) }));
      if (!state.hasGlobalOwner) {
        drafts.push({ kind: 'chat-roles.no-owner', severity: 'warning',
          state: { claimOpen: state.claimOpen, ...(state.simulationOnly ? { simulationOnly: true } : {}) },
          // #1250: published for the Console to offer 「打开 Sandbox」 (the client does not read it yet);
          // the revision input above is unchanged.
          published: { simulationOnly: state.simulationOnly === true },
          title: t('roles.noOwner.title'),
          detail: state.simulationOnly ? t('roles.noOwner.sandbox')
            : state.claimOpen ? `${t('roles.noOwner.detail')}${locale === 'en' ? ' ' : ''}${t('roles.noOwner.claim')}` : t('roles.noOwner.detail'),
          action });
      }
      const personal = state.personal?.entries ?? [];
      if (state.imported?.entries.length || personal.length) {
        const entries = state.imported?.entries ?? [];
        const gap = locale === 'en' ? ' ' : '';
        const promote = !state.hasGlobalOwner && entries.some(entry => entry.role === 'owner' && entry.level !== 'global');
        // Q2: the viewer's own Console account was linked by `ai.personalPrincipals` and they hold a
        // global iam.manage (this item is only listed then): offer to make that person the global owner.
        const promoteMe = !state.hasGlobalOwner && options.viewerUserId !== undefined
          && personal.some(entry => entry.consoleUserId === options.viewerUserId);
        const lines = [
          ...entries.map(entry => `${who(entry)}（${entry.result}）`),
          ...personLines(personal, 'roles.imported.personalLine'),
        ];
        const count = entries.length + countAttentionPersonalLinks(personal);
        const at = Math.min(state.imported?.at ?? Number.POSITIVE_INFINITY, state.personal?.at ?? Number.POSITIVE_INFINITY);
        drafts.push({ kind: 'chat-roles.imported', severity: 'info',
          // The revision keeps counting raw entries (as before #1250 deduplicated the title's count),
          // so a dismissal made before stays valid while the import record is unchanged.
          state: { at, count: entries.length + personal.length, ...(promoteMe ? { promoteMe: true } : {}) },
          ...(personal.length ? { links: people(personal) } : {}),
          title: t('roles.imported.title', { count }),
          detail: `${t('roles.imported.detail', { entries: listed(lines, locale) })}${promote ? `${gap}${t('roles.imported.promote')}` : ''}${promoteMe ? `${gap}${t('roles.imported.promoteMe')}` : ''}`,
          action: promoteMe ? { label: t('roles.imported.promoteMeAction'), path: ATTENTION_PATHS.chatIdentityMe } : action, since: at });
      }
      const personalPending = state.personalPending ?? [];
      if (state.pending.length || personalPending.length) {
        const gap = locale === 'en' ? ' ' : '';
        const details = [
          ...(state.pending.length ? [t('roles.pending.detail', { entries: listed(state.pending.map(who), locale) })] : []),
          ...(personalPending.length ? [t('roles.pending.personalDetail', {
            entries: listed(personLines(personalPending, 'roles.pending.personalLine'), locale) })] : []),
        ];
        // #1250: counted as listed — one per distinct (adapter, endpoint, userId).
        const count = state.pending.length + countAttentionPersonalLinks(personalPending);
        drafts.push({ kind: 'chat-roles.import-pending', severity: 'warning',
          state: { ids: [...state.pending.map(entry => entry.id), ...personalPending.map(entry => entry.id)] },
          ...(personalPending.length ? { links: people(personalPending) } : {}),
          title: t('roles.pending.title', { count }),
          detail: details.join(gap),
          action, since: Math.min(...state.pending.map(entry => entry.seenAt), ...personalPending.map(entry => entry.at)) });
      }
      return drafts;
    });
  }

  items.sort(compareAttentionItems);
  return Object.freeze({
    items: Object.freeze(items),
    generatedAt: new Date(at).toISOString(),
    ...(unavailable.length ? {
      unavailable: Object.freeze(unavailable.map(entry => entry.source)),
      unavailableDetails: Object.freeze([...unavailable]),
    } : {}),
  });

  /** Where an approval was requested, in words: never the internal session key. */
  function approvalSession(card: AttentionToolApproval): string {
    const name = card.sessionName?.trim();
    if (name) return t('approval.session.named', { name });
    const origin = card.origin;
    if (origin?.scope && origin.sceneId) {
      return t(`approval.session.${origin.scope}`, { account: `${origin.platform} / ${origin.endpointKey}`, scene: origin.sceneId });
    }
    return t('approval.session.other');
  }
}

function formatPath(path: readonly string[]): string {
  return path.map((part, index) => /^(?:0|[1-9][0-9]*)$/u.test(part) ? `[${part}]` : `${index === 0 ? '' : '.'}${part}`).join('');
}

// ---------------------------------------------------------------- RPC

export interface AttentionRpcContext {
  readonly sources: AttentionSources;
  readonly viewerUserId?: string;
  readonly viewerName?: string;
  readonly allows: AttentionAllows;
  readonly allowsPluginPermission?: (permission: string) => boolean;
  readonly observations?: AttentionObservations;
  readonly cache?: AttentionSourceCache;
  readonly warnings?: AttentionWarnings;
  readonly now?: () => number;
}

export interface AttentionRpcReply {
  readonly status: number;
  readonly body: Record<string, unknown>;
}

/** Answers `attention.list`; null means the type belongs elsewhere. The route already checked `status.view`. */
export async function dispatchAttentionConsoleRpc(message: Record<string, unknown>, context: AttentionRpcContext): Promise<AttentionRpcReply | null> {
  const type = message.type;
  if (!isConsoleAttentionRpcType(type)) return null;
  const input = message.data && typeof message.data === 'object' && !Array.isArray(message.data)
    ? message.data as Record<string, unknown> : message;
  const data = await collectAttention(context.sources, {
    locale: input.locale,
    allows: context.allows,
    ...(context.allowsPluginPermission ? { allowsPluginPermission: context.allowsPluginPermission } : {}),
    ...(context.observations ? { observations: context.observations } : {}),
    ...(context.cache ? { cache: context.cache } : {}),
    ...(context.warnings ? { warnings: context.warnings } : {}),
    ...(context.now ? { now: context.now } : {}),
    ...(context.viewerUserId ? { viewerUserId: context.viewerUserId } : {}),
    ...(context.viewerName ? { viewerName: context.viewerName } : {}),
  });
  return { status: 200, body: { success: true, data, type: ATTENTION_RPC.LIST, requestId: message.requestId } };
}
