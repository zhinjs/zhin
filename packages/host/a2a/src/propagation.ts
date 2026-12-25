/**
 * Cross-instance A2A propagation headers, call-stack loop detection, and
 * authority/budget snapshot attenuation helpers.
 */
import {
  ALL,
  BUDGET_KEYS,
  intersectScopes,
  minTrust,
  NONE,
  only,
  resolveRemoteAuthorityCeiling,
  type AgentCeiling,
  type Authority,
  type BudgetAmounts,
  type EgressScope,
  type NameScope,
  type RemoteAuthorityCeiling,
} from '@zhin.js/harness';
import { ServerCallContext, type ServerCallContextOptions } from '@a2a-js/sdk/server';

export const ZHIN_A2A_HEADER_CALL_STACK = 'X-Zhin-Call-Stack';
export const ZHIN_A2A_HEADER_AUTHORITY_CEILING = 'X-Zhin-Authority-Ceiling';
export const ZHIN_A2A_HEADER_REMAINING_BUDGET = 'X-Zhin-Remaining-Budget';
export const DEFAULT_MAX_CALL_STACK_DEPTH = 16;
export const A2A_CALL_LOOP_ERROR_CODE = -32010;

export interface CallStackHop {
  readonly instanceId?: string;
  readonly peerId: string;
  readonly raw: string;
}

export interface A2aInboundPropagationContext {
  readonly callStack: readonly string[];
  readonly authorityCeiling?: Readonly<Record<string, unknown>>;
  readonly remainingBudget?: Partial<BudgetAmounts>;
}

export interface ZhinServerCallContextOptions extends ServerCallContextOptions {
  readonly zhinPropagation?: A2aInboundPropagationContext;
}

export class ZhinServerCallContext extends ServerCallContext {
  readonly zhinPropagation?: A2aInboundPropagationContext;

  constructor(options?: ZhinServerCallContextOptions) {
    super(options);
    this.zhinPropagation = options?.zhinPropagation;
  }
}

export class A2aCallLoopError extends Error {
  readonly code = A2A_CALL_LOOP_ERROR_CODE;
  readonly callStack: readonly string[];
  readonly target?: string;

  constructor(message: string, callStack: readonly string[], target?: string) {
    super(message);
    this.name = 'A2aCallLoopError';
    this.callStack = Object.freeze([...callStack]);
    if (target !== undefined) this.target = target;
  }
}

export function parseCallStack(raw?: string | readonly string[] | null): readonly string[] {
  if (!raw) return Object.freeze([]);
  const items = Array.isArray(raw) ? raw : String(raw).split(',');
  const cleaned = items
    .map((entry) => (typeof entry === 'string' ? entry.trim() : ''))
    .filter((entry) => entry.length > 0);
  return Object.freeze(cleaned);
}

function normalizeInstanceCompareKey(value: string): string {
  return value.trim().toLowerCase();
}

function normalizePeerCompareKey(value: string): string {
  const trimmed = value.trim();
  const hash = trimmed.indexOf('#');
  const base = hash > 0 ? trimmed.slice(0, hash).trim() : trimmed;
  return base.toLowerCase();
}

function canonicalHopKey(hop: CallStackHop): string {
  const peer = normalizeInstanceCompareKey(hop.peerId);
  return hop.instanceId ? `${normalizeInstanceCompareKey(hop.instanceId)}:${peer}` : peer;
}

export function formatCallStack(entries: readonly string[]): string {
  return parseCallStack(entries).join(',');
}

export function parseCallStackHop(entry: string): CallStackHop {
  const trimmed = entry.trim();
  const sep = trimmed.lastIndexOf(':');
  if (sep > 0 && sep < trimmed.length - 1) {
    const instanceId = trimmed.slice(0, sep).trim();
    const peerId = trimmed.slice(sep + 1).trim();
    if (instanceId && peerId) {
      return Object.freeze({
        instanceId,
        peerId,
        raw: trimmed,
      });
    }
    if (peerId) {
      return Object.freeze({ peerId, raw: trimmed });
    }
  }
  return Object.freeze({ peerId: trimmed, raw: trimmed });
}

export function assertOutboundCallStackAcyclic(
  callStack: readonly string[],
  targetPeerId: string,
): void {
  const normalized = parseCallStack(callStack);
  const targetRaw = normalizeInstanceCompareKey(targetPeerId);
  const targetBase = normalizePeerCompareKey(targetPeerId);
  if (!targetRaw) return;
  for (const entry of normalized) {
    const hop = parseCallStackHop(entry);
    const hopPeerRaw = normalizeInstanceCompareKey(hop.peerId);
    const hopPeerBase = normalizePeerCompareKey(hop.peerId);
    const hopRaw = normalizeInstanceCompareKey(hop.raw);
    const hopInst = hop.instanceId ? normalizeInstanceCompareKey(hop.instanceId) : undefined;
    if (
      hopPeerBase === targetBase
      || hopPeerRaw === targetRaw
      || hopRaw === targetRaw
      || (hopInst !== undefined && (hopInst === targetRaw || hopInst === targetBase))
    ) {
      throw new A2aCallLoopError(
        `Call loop detected: target peer "${targetPeerId}" is already in X-Zhin-Call-Stack (${normalized.join(', ')})`,
        normalized,
        targetPeerId,
      );
    }
  }
}

export function appendCallStackHop(
  callStack: readonly string[],
  instanceId: string,
  targetPeerId: string,
): readonly string[] {
  const normalized = parseCallStack(callStack);
  assertOutboundCallStackAcyclic(normalized, targetPeerId);
  const hop = `${instanceId.trim()}:${targetPeerId.trim()}`;
  return Object.freeze([...normalized, hop]);
}

export function assertInboundCallStackAcyclic(
  callStack: readonly string[],
  options: { readonly selfInstanceId?: string; readonly maxDepth?: number } = {},
): void {
  const normalized = parseCallStack(callStack);
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_CALL_STACK_DEPTH;
  if (normalized.length > maxDepth) {
    throw new A2aCallLoopError(
      `Call loop detected: X-Zhin-Call-Stack depth ${normalized.length} exceeds limit ${maxDepth}`,
      normalized,
    );
  }
  const selfRaw = options.selfInstanceId ? normalizeInstanceCompareKey(options.selfInstanceId) : '';
  const selfBase = options.selfInstanceId ? normalizePeerCompareKey(options.selfInstanceId) : '';
  const seenPeers = new Set<string>();
  const seenRaw = new Set<string>();
  for (const entry of normalized) {
    const hop = parseCallStackHop(entry);
    const hopInst = hop.instanceId ? normalizeInstanceCompareKey(hop.instanceId) : undefined;
    const hopPeerRaw = normalizeInstanceCompareKey(hop.peerId);
    const hopPeerBase = normalizePeerCompareKey(hop.peerId);
    const hopRaw = normalizeInstanceCompareKey(hop.raw);
    const hopKey = canonicalHopKey(hop);
    if (
      selfRaw
      && (
        hopInst === selfRaw
        || hopPeerRaw === selfRaw
        || hopRaw === selfRaw
        || (selfBase !== '' && hopPeerBase === selfBase)
      )
    ) {
      throw new A2aCallLoopError(
        `Call loop detected: instance "${options.selfInstanceId}" already appears in X-Zhin-Call-Stack (${normalized.join(', ')})`,
        normalized,
        options.selfInstanceId,
      );
    }
    if (seenRaw.has(hopKey) || seenPeers.has(hopPeerBase)) {
      throw new A2aCallLoopError(
        `Call loop detected: cyclic hop "${hop.raw}" in X-Zhin-Call-Stack (${normalized.join(', ')})`,
        normalized,
        hop.peerId,
      );
    }
    seenRaw.add(hopKey);
    seenPeers.add(hopPeerBase);
  }
}

export function attenuateAuthoritySnapshot(
  authority: Authority | undefined,
  peerCeiling: AgentCeiling | RemoteAuthorityCeiling | undefined,
  peerId: string,
): Readonly<Record<string, unknown>> {
  const resolvedCeiling = resolveRemoteAuthorityCeiling(peerId, peerCeiling);
  if (!authority) {
    const ceilingNetwork = resolvedCeiling.egress.network
      && (resolvedCeiling.egress.hosts.kind === 'all' || resolvedCeiling.egress.hosts.names.length > 0);
    return Object.freeze({
      agent: resolvedCeiling.agent,
      maxTrust: resolvedCeiling.maxTrust,
      tools: resolvedCeiling.tools,
      contacts: resolvedCeiling.contacts,
      egress: Object.freeze({
        network: ceilingNetwork,
        hosts: ceilingNetwork ? resolvedCeiling.egress.hosts : NONE,
      }),
      acceptsFrom: resolvedCeiling.acceptsFrom,
      ...(resolvedCeiling.defaultBudget ? { defaultBudget: resolvedCeiling.defaultBudget } : {}),
    });
  }
  const rawNetwork = authority.egress.network && resolvedCeiling.egress.network;
  const rawHosts = rawNetwork
    ? intersectScopes(authority.egress.hosts, resolvedCeiling.egress.hosts)
    : NONE;
  const network = rawNetwork && (rawHosts.kind === 'all' || rawHosts.names.length > 0);
  const hosts = network ? rawHosts : NONE;
  return Object.freeze({
    principal: authority.principal,
    trust: minTrust(authority.trust, resolvedCeiling.maxTrust),
    tools: intersectScopes(authority.tools, resolvedCeiling.tools),
    contacts: intersectScopes(authority.contacts, resolvedCeiling.contacts),
    egress: Object.freeze({ network, hosts }),
    approvers: Object.freeze([...authority.approvers]),
    chain: Object.freeze([...authority.chain]),
  });
}

export interface A2aServerNetworkPolicy {
  readonly enabled?: boolean;
  readonly httpsOnly?: boolean;
  readonly allowedDomains?: readonly string[];
}

export interface ResolvedTurnNetworkPolicy {
  readonly enabled: boolean;
  readonly httpsOnly?: boolean;
  readonly allowedDomains?: readonly string[];
}

const DISABLED_NETWORK_POLICY: ResolvedTurnNetworkPolicy = Object.freeze({
  enabled: false,
  httpsOnly: true,
});

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function sanitizeDomainList(domains: readonly unknown[]): readonly string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of domains) {
    if (typeof item !== 'string') continue;
    const cleaned = item.trim().toLowerCase().replace(/^\./u, '');
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
  }
  return Object.freeze(out);
}

function domainWithin(specific: string, broad: string): boolean {
  return specific === broad || specific.endsWith(`.${broad}`);
}

function intersectDomainLists(
  a: readonly string[],
  b: readonly string[],
): readonly string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of b) {
    if (a.some((allowed) => domainWithin(item, allowed)) && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  for (const item of a) {
    if (b.some((allowed) => domainWithin(item, allowed)) && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return Object.freeze(out);
}

function resolveServerAllowedDomains(
  rawDomains: readonly string[] | undefined,
): { readonly restricted: boolean; readonly domains?: readonly string[]; readonly invalidEmpty: boolean } {
  if (!rawDomains || rawDomains.length === 0) {
    return { restricted: false, invalidEmpty: false };
  }
  const sanitized = sanitizeDomainList(rawDomains);
  if (sanitized.length === 0) {
    return { restricted: true, invalidEmpty: true };
  }
  return { restricted: true, domains: sanitized, invalidEmpty: false };
}

export function intersectServerNetworkPolicies(
  a?: A2aServerNetworkPolicy,
  b?: A2aServerNetworkPolicy,
): A2aServerNetworkPolicy | undefined {
  if (!a) return b;
  if (!b) return a;
  if (a.enabled !== true || b.enabled !== true) {
    return DISABLED_NETWORK_POLICY;
  }
  const httpsOnly = (a.httpsOnly !== false) || (b.httpsOnly !== false);
  const domainsA = resolveServerAllowedDomains(a.allowedDomains);
  const domainsB = resolveServerAllowedDomains(b.allowedDomains);
  if (domainsA.invalidEmpty || domainsB.invalidEmpty) {
    return DISABLED_NETWORK_POLICY;
  }
  if (domainsA.domains && domainsB.domains) {
    const intersected = intersectDomainLists(domainsA.domains, domainsB.domains);
    if (intersected.length === 0) return DISABLED_NETWORK_POLICY;
    return Object.freeze({ enabled: true, httpsOnly, allowedDomains: intersected });
  }
  const allowedDomains = domainsA.domains ?? domainsB.domains;
  return Object.freeze({
    enabled: true,
    httpsOnly,
    ...(allowedDomains ? { allowedDomains } : {}),
  });
}

/**
 * Resolves `TurnRequest.policy.network` from an untrusted inbound `authorityCeiling`
 * intersected with the trusted `serverPolicy`.
 *
 * - Never enables or widens networking beyond `serverPolicy`.
 * - If `serverPolicy` is omitted or disabled, always returns `{ enabled: false, httpsOnly: true }`.
 * - If inbound `hosts` is `NONE` (`{ kind: 'only', names: [] }`) or intersects to empty,
 *   forces `{ enabled: false, httpsOnly: true }` instead of emitting `allowedDomains: []`.
 */
export function resolveInboundTurnNetworkPolicy(
  authorityCeiling: Readonly<Record<string, unknown>> | undefined,
  serverPolicy?: A2aServerNetworkPolicy,
): ResolvedTurnNetworkPolicy {
  if (!serverPolicy || serverPolicy.enabled !== true) {
    return DISABLED_NETWORK_POLICY;
  }
  const httpsOnly = serverPolicy.httpsOnly !== false;
  const serverDomains = resolveServerAllowedDomains(serverPolicy.allowedDomains);
  if (serverDomains.invalidEmpty) {
    return DISABLED_NETWORK_POLICY;
  }

  if (!authorityCeiling) {
    return Object.freeze({
      enabled: true,
      httpsOnly,
      ...(serverDomains.domains ? { allowedDomains: serverDomains.domains } : {}),
    });
  }

  if (!isPlainRecord(authorityCeiling.egress) || authorityCeiling.egress.network !== true) {
    return DISABLED_NETWORK_POLICY;
  }

  const hosts = authorityCeiling.egress.hosts;
  if (!isPlainRecord(hosts)) {
    return DISABLED_NETWORK_POLICY;
  }

  if (hosts.kind === 'all') {
    return Object.freeze({
      enabled: true,
      httpsOnly,
      ...(serverDomains.domains ? { allowedDomains: serverDomains.domains } : {}),
    });
  }

  if (hosts.kind === 'only') {
    if (!Array.isArray(hosts.names)) {
      return DISABLED_NETWORK_POLICY;
    }
    const inboundDomains = sanitizeDomainList(hosts.names);
    if (inboundDomains.length === 0) {
      return DISABLED_NETWORK_POLICY;
    }
    if (serverDomains.domains) {
      const intersected = intersectDomainLists(serverDomains.domains, inboundDomains);
      if (intersected.length === 0) {
        return DISABLED_NETWORK_POLICY;
      }
      return Object.freeze({ enabled: true, httpsOnly, allowedDomains: intersected });
    }
    return Object.freeze({ enabled: true, httpsOnly, allowedDomains: inboundDomains });
  }

  return DISABLED_NETWORK_POLICY;
}

/**
 * Resolves `TurnRequest.policy.network` for an HMAC-verified Mailbox `Mail.authority.egress`.
 * Fixes the `NONE` (`hosts.kind === 'only'` with `names.length === 0`) fail-open bug and
 * intersects with an optional `serverPolicy` when provided.
 */
export function resolveMailboxTurnNetworkPolicy(
  egress: EgressScope,
  serverPolicy?: A2aServerNetworkPolicy,
): ResolvedTurnNetworkPolicy {
  if (serverPolicy !== undefined) {
    return resolveInboundTurnNetworkPolicy({ egress }, serverPolicy);
  }
  if (!egress.network) {
    return DISABLED_NETWORK_POLICY;
  }
  if (egress.hosts.kind === 'all') {
    return Object.freeze({ enabled: true, httpsOnly: true });
  }
  const domains = sanitizeDomainList(egress.hosts.names);
  if (domains.length === 0) {
    return DISABLED_NETWORK_POLICY;
  }
  return Object.freeze({ enabled: true, httpsOnly: true, allowedDomains: domains });
}

/** A tool scope received from a caller; anything but a well-formed scope grants no tool. */
export function resolveInboundToolScope(scope: unknown): NameScope {
  if (!isPlainRecord(scope)) return NONE;
  if (scope.kind === 'all') return ALL;
  if (scope.kind !== 'only' || !Array.isArray(scope.names)) return NONE;
  return only(scope.names.filter((name): name is string => typeof name === 'string'));
}

export function sanitizeBudget(input: unknown): Partial<BudgetAmounts> | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const record = input as Record<string, unknown>;
  const out: Partial<Record<keyof BudgetAmounts, number>> = {};
  for (const key of BUDGET_KEYS) {
    const value = record[key];
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      out[key] = value;
    }
  }
  return Object.keys(out).length > 0 ? Object.freeze(out) : undefined;
}

export function capRemainingBudgetSnapshot(
  remaining?: Partial<BudgetAmounts>,
  budgetCeiling?: Partial<BudgetAmounts>,
): Partial<BudgetAmounts> | undefined {
  const a = sanitizeBudget(remaining);
  const b = sanitizeBudget(budgetCeiling);
  if (!a && !b) return undefined;
  if (!a) return b;
  if (!b) return a;
  const out: Partial<Record<keyof BudgetAmounts, number>> = {};
  for (const key of BUDGET_KEYS) {
    const av = a[key];
    const bv = b[key];
    if (av !== undefined && bv !== undefined) out[key] = Math.min(av, bv);
    else if (av !== undefined) out[key] = av;
    else if (bv !== undefined) out[key] = bv;
  }
  return Object.keys(out).length > 0 ? Object.freeze(out) : undefined;
}

/** Aborts when the granted wall time is over. */
export function wallTimeSignal(wallMs: number): AbortSignal {
  if (wallMs <= 0) {
    return AbortSignal.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
  }
  return AbortSignal.timeout(Math.min(Math.max(1, Math.ceil(wallMs)), 2_147_483_647));
}

function parseJsonObjectHeader(raw: string | null): Readonly<Record<string, unknown>> | undefined {
  if (!raw || !raw.trim()) return undefined;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return Object.freeze(parsed as Record<string, unknown>);
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function mergeCallStackLists(
  base: readonly string[],
  incoming: readonly string[],
): readonly string[] {
  if (incoming.length === 0) return base;
  if (base.length === 0) return incoming;
  const baseCounts = new Map<string, number>();
  for (const entry of base) {
    const key = canonicalHopKey(parseCallStackHop(entry));
    baseCounts.set(key, (baseCounts.get(key) ?? 0) + 1);
  }
  const merged = [...base];
  const seenInIncoming = new Map<string, number>();
  for (const entry of incoming) {
    const key = canonicalHopKey(parseCallStackHop(entry));
    const nth = (seenInIncoming.get(key) ?? 0) + 1;
    seenInIncoming.set(key, nth);
    if (nth > (baseCounts.get(key) ?? 0)) {
      merged.push(entry);
    }
  }
  return Object.freeze(merged);
}

function intersectRawEgress(
  a: unknown,
  b: unknown,
): Readonly<{ readonly network: boolean; readonly hosts: { readonly kind: 'all' } | { readonly kind: 'only'; readonly names: readonly string[] } }> {
  if (!isPlainRecord(a) || !isPlainRecord(b) || a.network !== true || b.network !== true) {
    return Object.freeze({ network: false, hosts: NONE });
  }
  const ha = a.hosts;
  const hb = b.hosts;
  if (!isPlainRecord(ha) || !isPlainRecord(hb)) {
    return Object.freeze({ network: false, hosts: NONE });
  }
  if (ha.kind === 'all' && hb.kind === 'all') {
    return Object.freeze({ network: true, hosts: Object.freeze({ kind: 'all' as const }) });
  }
  const namesA = ha.kind === 'only' ? (Array.isArray(ha.names) ? sanitizeDomainList(ha.names) : null) : undefined;
  const namesB = hb.kind === 'only' ? (Array.isArray(hb.names) ? sanitizeDomainList(hb.names) : null) : undefined;
  if (namesA === null || namesB === null) {
    return Object.freeze({ network: false, hosts: NONE });
  }
  if (ha.kind !== 'all' && ha.kind !== 'only') {
    return Object.freeze({ network: false, hosts: NONE });
  }
  if (hb.kind !== 'all' && hb.kind !== 'only') {
    return Object.freeze({ network: false, hosts: NONE });
  }
  const intersected = namesA && namesB
    ? intersectDomainLists(namesA, namesB)
    : (namesA ?? namesB ?? []);
  if (intersected.length === 0) {
    return Object.freeze({ network: false, hosts: NONE });
  }
  return Object.freeze({
    network: true,
    hosts: Object.freeze({ kind: 'only' as const, names: intersected }),
  });
}

function mergeAuthorityCeilingSnapshots(
  a: Readonly<Record<string, unknown>> | undefined,
  b: Readonly<Record<string, unknown>> | undefined,
): Readonly<Record<string, unknown>> | undefined {
  if (!a) return b;
  if (!b) return a;
  return Object.freeze({
    ...b,
    ...a,
    egress: intersectRawEgress(a.egress, b.egress),
    tools: intersectScopes(resolveInboundToolScope(a.tools), resolveInboundToolScope(b.tools)),
  });
}

function collectZhinMetadataRecords(body: unknown, depth = 0): Record<string, unknown>[] {
  if (depth > 4 || body === null || body === undefined) return [];
  if (typeof body === 'string') {
    const trimmed = body.trim();
    if (!trimmed) return [];
    try {
      return collectZhinMetadataRecords(JSON.parse(trimmed) as unknown, depth + 1);
    } catch {
      return [];
    }
  }
  if (Array.isArray(body)) {
    const collected: Record<string, unknown>[] = [];
    for (const item of body) {
      collected.push(...collectZhinMetadataRecords(item, depth + 1));
    }
    return collected;
  }
  if (!isPlainRecord(body)) return [];
  const results: Record<string, unknown>[] = [];
  const seenObjects = new Set<object>();
  const pushZhin = (meta: unknown) => {
    if (!isPlainRecord(meta) || !isPlainRecord(meta.zhin)) return;
    if (!seenObjects.has(meta.zhin)) {
      seenObjects.add(meta.zhin);
      results.push(meta.zhin);
    }
  };
  const params = isPlainRecord(body.params) ? body.params : body;
  const msg = isPlainRecord(params.message) ? params.message : undefined;
  if (msg) pushZhin(msg.metadata);
  pushZhin(params.metadata);
  if (params !== body) {
    if (isPlainRecord(body.message)) pushZhin(body.message.metadata);
    pushZhin(body.metadata);
  }
  return results;
}

export function readZhinMetadataFromBody(body: unknown): Record<string, unknown> | undefined {
  const records = collectZhinMetadataRecords(body);
  if (records.length === 0) return undefined;
  if (records.length === 1) return records[0];
  let callStack: readonly string[] = Object.freeze([]);
  let authorityCeiling: Readonly<Record<string, unknown>> | undefined;
  let remainingBudget: Partial<BudgetAmounts> | undefined;
  for (const record of records) {
    const rawStack = Array.isArray(record.callStack)
      ? (record.callStack as string[])
      : typeof record.callStack === 'string'
        ? record.callStack
        : undefined;
    callStack = mergeCallStackLists(callStack, parseCallStack(rawStack));
    if (isPlainRecord(record.authorityCeiling)) {
      authorityCeiling = mergeAuthorityCeilingSnapshots(authorityCeiling, record.authorityCeiling);
    }
    remainingBudget = capRemainingBudgetSnapshot(
      remainingBudget,
      sanitizeBudget(record.remainingBudget),
    );
  }
  return {
    ...(callStack.length > 0 ? { callStack: [...callStack] } : {}),
    ...(authorityCeiling ? { authorityCeiling } : {}),
    ...(remainingBudget ? { remainingBudget } : {}),
  };
}

export function parseInboundPropagation(
  headers: Headers,
  rawBody?: unknown,
): A2aInboundPropagationContext {
  const headerEntries = parseCallStack(headers.get(ZHIN_A2A_HEADER_CALL_STACK));
  const bodyRecords = collectZhinMetadataRecords(rawBody);
  let callStack: readonly string[] = headerEntries;

  let bodyAuthority: Readonly<Record<string, unknown>> | undefined;
  let bodyBudget: Partial<BudgetAmounts> | undefined;

  for (const bodyMeta of bodyRecords) {
    const metaStack = Array.isArray(bodyMeta.callStack)
      ? (bodyMeta.callStack as string[])
      : typeof bodyMeta.callStack === 'string'
        ? bodyMeta.callStack
        : undefined;
    callStack = mergeCallStackLists(callStack, parseCallStack(metaStack));
    if (isPlainRecord(bodyMeta.authorityCeiling)) {
      bodyAuthority = mergeAuthorityCeilingSnapshots(bodyAuthority, bodyMeta.authorityCeiling);
    }
    bodyBudget = capRemainingBudgetSnapshot(bodyBudget, sanitizeBudget(bodyMeta.remainingBudget));
  }

  const headerAuthority = parseJsonObjectHeader(headers.get(ZHIN_A2A_HEADER_AUTHORITY_CEILING));
  const headerBudget = sanitizeBudget(parseJsonObjectHeader(headers.get(ZHIN_A2A_HEADER_REMAINING_BUDGET)));

  const authorityCeiling = mergeAuthorityCeilingSnapshots(headerAuthority, bodyAuthority);
  const remainingBudget = capRemainingBudgetSnapshot(headerBudget, bodyBudget);
  return Object.freeze({
    callStack,
    ...(authorityCeiling ? { authorityCeiling } : {}),
    ...(remainingBudget ? { remainingBudget } : {}),
  });
}
