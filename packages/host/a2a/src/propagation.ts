/**
 * Cross-instance A2A propagation headers, call-stack loop detection, and
 * authority/budget snapshot attenuation helpers.
 */
import {
  BUDGET_KEYS,
  intersectScopes,
  minTrust,
  NONE,
  resolveRemoteAuthorityCeiling,
  type AgentCeiling,
  type Authority,
  type BudgetAmounts,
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

export function formatCallStack(entries: readonly string[]): string {
  return parseCallStack(entries).join(',');
}

export function parseCallStackHop(entry: string): CallStackHop {
  const trimmed = entry.trim();
  const sep = trimmed.indexOf(':');
  if (sep > 0 && sep < trimmed.length - 1) {
    return Object.freeze({
      instanceId: trimmed.slice(0, sep),
      peerId: trimmed.slice(sep + 1),
      raw: trimmed,
    });
  }
  return Object.freeze({ peerId: trimmed, raw: trimmed });
}

export function assertOutboundCallStackAcyclic(
  callStack: readonly string[],
  targetPeerId: string,
): void {
  const normalized = parseCallStack(callStack);
  for (const entry of normalized) {
    const hop = parseCallStackHop(entry);
    if (hop.peerId === targetPeerId || hop.raw === targetPeerId || hop.instanceId === targetPeerId) {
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
  const hop = `${instanceId}:${targetPeerId}`;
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
  const seenPeers = new Set<string>();
  const seenRaw = new Set<string>();
  for (const entry of normalized) {
    const hop = parseCallStackHop(entry);
    if (options.selfInstanceId && hop.instanceId === options.selfInstanceId) {
      throw new A2aCallLoopError(
        `Call loop detected: instance "${options.selfInstanceId}" already appears in X-Zhin-Call-Stack (${normalized.join(', ')})`,
        normalized,
        options.selfInstanceId,
      );
    }
    if (seenRaw.has(hop.raw) || seenPeers.has(hop.peerId)) {
      throw new A2aCallLoopError(
        `Call loop detected: cyclic hop "${hop.raw}" in X-Zhin-Call-Stack (${normalized.join(', ')})`,
        normalized,
        hop.peerId,
      );
    }
    seenRaw.add(hop.raw);
    seenPeers.add(hop.peerId);
  }
}

export function attenuateAuthoritySnapshot(
  authority: Authority | undefined,
  peerCeiling: AgentCeiling | RemoteAuthorityCeiling | undefined,
  peerId: string,
): Readonly<Record<string, unknown>> {
  const resolvedCeiling = resolveRemoteAuthorityCeiling(peerId, peerCeiling);
  if (!authority) {
    return Object.freeze({
      agent: resolvedCeiling.agent,
      maxTrust: resolvedCeiling.maxTrust,
      tools: resolvedCeiling.tools,
      contacts: resolvedCeiling.contacts,
      egress: resolvedCeiling.egress,
      acceptsFrom: resolvedCeiling.acceptsFrom,
      ...(resolvedCeiling.defaultBudget ? { defaultBudget: resolvedCeiling.defaultBudget } : {}),
    });
  }
  const network = authority.egress.network && resolvedCeiling.egress.network;
  const hosts = network
    ? intersectScopes(authority.egress.hosts, resolvedCeiling.egress.hosts)
    : NONE;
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

function sanitizeBudget(input: unknown): Partial<BudgetAmounts> | undefined {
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

function readZhinMetadataFromBody(body: unknown): Record<string, unknown> | undefined {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return undefined;
  const root = body as Record<string, unknown>;
  const params = root.params && typeof root.params === 'object' && !Array.isArray(root.params)
    ? (root.params as Record<string, unknown>)
    : root;
  const msg = params.message && typeof params.message === 'object' && !Array.isArray(params.message)
    ? (params.message as Record<string, unknown>)
    : undefined;
  const msgMeta = msg?.metadata && typeof msg.metadata === 'object' && !Array.isArray(msg.metadata)
    ? (msg.metadata as Record<string, unknown>)
    : undefined;
  if (msgMeta?.zhin && typeof msgMeta.zhin === 'object' && !Array.isArray(msgMeta.zhin)) {
    return msgMeta.zhin as Record<string, unknown>;
  }
  const paramsMeta = params.metadata && typeof params.metadata === 'object' && !Array.isArray(params.metadata)
    ? (params.metadata as Record<string, unknown>)
    : undefined;
  if (paramsMeta?.zhin && typeof paramsMeta.zhin === 'object' && !Array.isArray(paramsMeta.zhin)) {
    return paramsMeta.zhin as Record<string, unknown>;
  }
  return undefined;
}

export function parseInboundPropagation(
  headers: Headers,
  rawBody?: unknown,
): A2aInboundPropagationContext {
  const bodyMeta = readZhinMetadataFromBody(rawBody);
  const headerStack = headers.get(ZHIN_A2A_HEADER_CALL_STACK);
  const metaStack = Array.isArray(bodyMeta?.callStack)
    ? (bodyMeta.callStack as string[])
    : typeof bodyMeta?.callStack === 'string'
      ? bodyMeta.callStack
      : undefined;
  const callStack = headerStack !== null ? parseCallStack(headerStack) : parseCallStack(metaStack);

  const headerAuthority = parseJsonObjectHeader(headers.get(ZHIN_A2A_HEADER_AUTHORITY_CEILING));
  const metaAuthority = bodyMeta?.authorityCeiling && typeof bodyMeta.authorityCeiling === 'object' && !Array.isArray(bodyMeta.authorityCeiling)
    ? (bodyMeta.authorityCeiling as Record<string, unknown>)
    : undefined;

  const headerBudget = sanitizeBudget(parseJsonObjectHeader(headers.get(ZHIN_A2A_HEADER_REMAINING_BUDGET)));
  const metaBudget = sanitizeBudget(bodyMeta?.remainingBudget);

  const authorityCeiling = headerAuthority ?? metaAuthority;
  const remainingBudget = headerBudget ?? metaBudget;
  return Object.freeze({
    callStack,
    ...(authorityCeiling ? { authorityCeiling } : {}),
    ...(remainingBudget ? { remainingBudget } : {}),
  });
}
