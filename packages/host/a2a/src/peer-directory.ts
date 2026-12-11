/**
 * Unified PeerDirectory for A2A peers (config management, AgentCard discovery &
 * caching, and location-transparent local/remote agent lookup).
 */
import { isIP } from 'node:net';
import {
  agentOf,
  resolveRemoteAuthorityCeiling,
  type ActorId,
  type AgentCeiling,
  type BudgetAmounts,
  type NameScope,
  type RemoteAuthorityCeiling,
} from '@zhin.js/harness';
import type { AgentCard } from '@a2a-js/sdk';
import type { ResolvedAgentBinding } from '@zhin.js/agent/config';

export const DEFAULT_AGENT_CARD_CACHE_TTL_MS = 5 * 60_000;
export const DEFAULT_WELL_KNOWN_AGENT_CARD_PATH = '/.well-known/agent.json';
const FALLBACK_WELL_KNOWN_AGENT_CARD_PATH = '/.well-known/agent-card.json';
const MAX_CARD_REDIRECTS = 5;
const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);

export interface A2aPeerAuthConfig {
  readonly type?: 'bearer' | 'apiKey' | 'none';
  readonly token?: string;
  readonly headerName?: string;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface A2aPeerConfig {
  readonly id: string;
  readonly url: string;
  readonly rpcUrl?: string;
  readonly auth?: A2aPeerAuthConfig | string;
  readonly authorityCeiling?: AgentCeiling | RemoteAuthorityCeiling;
  readonly budgetCeiling?: Partial<BudgetAmounts>;
  readonly agentCard?: AgentCard | Readonly<Record<string, unknown>>;
  readonly agentCardPath?: string;
  readonly timeoutMs?: number;
  readonly cardCacheTtlMs?: number;
}

export interface RegisteredA2aPeer {
  readonly id: string;
  readonly url: string;
  readonly rpcUrl?: string;
  readonly auth: A2aPeerAuthConfig;
  readonly authorityCeiling?: AgentCeiling | RemoteAuthorityCeiling;
  readonly budgetCeiling?: Partial<BudgetAmounts>;
  readonly agentCard?: AgentCard | Readonly<Record<string, unknown>>;
  readonly agentCardFetchedAt?: number;
  readonly agentCardPath?: string;
  readonly timeoutMs?: number;
  readonly cardCacheTtlMs: number;
}

export type PeerLocation =
  | {
      readonly kind: 'local';
      readonly agentName: string;
      readonly binding?: ResolvedAgentBinding;
    }
  | {
      readonly kind: 'remote';
      readonly peerId: string;
      readonly peer: RegisteredA2aPeer;
      readonly endpointUrl: string;
      readonly agentCard?: AgentCard | Readonly<Record<string, unknown>>;
    };

export interface PeerDirectoryOptions {
  readonly peers?: readonly A2aPeerConfig[];
  readonly localBindings?: () => readonly ResolvedAgentBinding[];
  readonly isLocalAgent?: (agentName: string) => boolean;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => number;
  readonly defaultCardCacheTtlMs?: number;
  /** Default auth headers applied when a peer does not override `auth`. */
  readonly defaultAuth?: A2aPeerAuthConfig | string;
}

export interface DiscoverAgentCardOptions {
  readonly forceRefresh?: boolean;
  readonly signal?: AbortSignal;
}

function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end -= 1;
  return value.slice(0, end);
}

function normalizeAuth(auth?: A2aPeerAuthConfig | string): A2aPeerAuthConfig {
  if (!auth) return Object.freeze({ type: 'none' });
  if (typeof auth === 'string') {
    const token = auth.trim();
    return token ? Object.freeze({ type: 'bearer', token }) : Object.freeze({ type: 'none' });
  }
  return Object.freeze({
    ...auth,
    ...(auth.headers ? { headers: Object.freeze({ ...auth.headers }) } : {}),
  });
}

function buildDiscoveryUrls(peer: RegisteredA2aPeer): readonly string[] {
  const rawUrl = trimTrailingSlashes(peer.url);
  if (peer.agentCardPath) {
    const rel = peer.agentCardPath.startsWith('/') ? peer.agentCardPath : `/${peer.agentCardPath}`;
    return [`${stripEndpointSuffix(rawUrl)}${rel}`];
  }
  if (rawUrl.endsWith('/.well-known/agent.json') || rawUrl.endsWith('/.well-known/agent-card.json')) {
    return [rawUrl];
  }
  const base = stripEndpointSuffix(rawUrl);
  return [
    `${base}${DEFAULT_WELL_KNOWN_AGENT_CARD_PATH}`,
    `${base}${FALLBACK_WELL_KNOWN_AGENT_CARD_PATH}`,
  ];
}

function stripEndpointSuffix(url: string): string {
  const trimmed = trimTrailingSlashes(url);
  if (trimmed.endsWith('/.well-known/agent.json')) {
    return trimmed.slice(0, -'/.well-known/agent.json'.length);
  }
  if (trimmed.endsWith('/.well-known/agent-card.json')) {
    return trimmed.slice(0, -'/.well-known/agent-card.json'.length);
  }
  if (trimmed.endsWith('/jsonrpc')) {
    return trimmed.slice(0, -'/jsonrpc'.length);
  }
  if (trimmed.endsWith('/rest')) {
    return trimmed.slice(0, -'/rest'.length);
  }
  return trimmed;
}

const METADATA_HOSTNAMES = new Set([
  '169.254.169.254',
  '168.63.129.16',
  '100.100.100.200',
  'metadata.google.internal',
  'metadata.google.com',
  'metadata',
  'instance-data',
]);

function ipv4FromHexPair(highHex: string, lowHex: string): string {
  const high = Number.parseInt(highHex, 16);
  const low = Number.parseInt(lowHex, 16);
  return `${high >>> 8}.${high & 255}.${low >>> 8}.${low & 255}`;
}

function extractEmbeddedIpv4FromIpv6(canonicalIpv6: string): string | undefined {
  const mappedDotted = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(canonicalIpv6)?.[1];
  if (mappedDotted) return mappedDotted;
  const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(canonicalIpv6);
  if (mappedHex) return ipv4FromHexPair(mappedHex[1]!, mappedHex[2]!);
  const compatHex = /^::([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(canonicalIpv6);
  if (compatHex) return ipv4FromHexPair(compatHex[1]!, compatHex[2]!);
  const nat64Hex = /^64:ff9b(?::1)?:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(canonicalIpv6);
  if (nat64Hex) return ipv4FromHexPair(nat64Hex[1]!, nat64Hex[2]!);
  return undefined;
}

export function isLinkLocalOrMetadataHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/u, '');
  if (!host) return true;
  if (METADATA_HOSTNAMES.has(host)) return true;

  if (isIP(host) === 4) {
    const octets = host.split('.').map(Number);
    const [a, b, c, d] = octets;
    return (
      a === 0
      || (a === 169 && b === 254)
      || (a === 168 && b === 63 && c === 129 && d === 16)
      || (a === 100 && b === 100 && c === 100 && d === 200)
    );
  }

  if (isIP(host) === 6) {
    let canonical: string;
    try {
      canonical = new URL(`http://[${host}]/`).hostname.slice(1, -1).toLowerCase();
    } catch {
      return true;
    }
    if (canonical === '::') return true;
    if (/^fe[89ab][0-9a-f]:/i.test(canonical)) return true;
    if (/^fd00:ec2:/i.test(canonical)) return true;
    const embeddedV4 = extractEmbeddedIpv4FromIpv6(canonical);
    if (embeddedV4) return isLinkLocalOrMetadataHostname(embeddedV4);
  }

  return false;
}

function isPrivateOrInternalHostname(hostname: string): boolean {
  if (isLinkLocalOrMetadataHostname(hostname)) return true;
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/u, '');
  if (
    host === 'localhost'
    || host.endsWith('.localhost')
    || host.endsWith('.local')
    || host.endsWith('.internal')
    || host.endsWith('.onion')
  ) {
    return true;
  }
  if (isIP(host) === 4) {
    const [a, b, c] = host.split('.').map(Number);
    return (
      a === 10
      || a === 127
      || (a === 100 && b! >= 64 && b! <= 127)
      || (a === 172 && b! >= 16 && b! <= 31)
      || (a === 192 && b === 0)
      || (a === 192 && b === 168)
      || (a === 198 && (b === 18 || b === 19))
      || (a === 198 && b === 51 && c === 100)
      || (a === 203 && b === 0 && c === 113)
      || a! >= 224
    );
  }
  if (isIP(host) === 6) {
    let canonical: string;
    try {
      canonical = new URL(`http://[${host}]/`).hostname.slice(1, -1).toLowerCase();
    } catch {
      return true;
    }
    if (canonical === '::1') return true;
    if (/^(?:fc|fd)[0-9a-f]{2}:/i.test(canonical)) return true;
    const embeddedV4 = extractEmbeddedIpv4FromIpv6(canonical);
    if (embeddedV4) return isPrivateOrInternalHostname(embeddedV4);
  }
  return false;
}

export function parseSafeHttpUrl(rawUrl: string): URL | undefined {
  const trimmed = rawUrl.trim();
  if (!trimmed) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
  if (parsed.username || parsed.password) return undefined;
  if (isLinkLocalOrMetadataHostname(parsed.hostname)) return undefined;
  return parsed;
}

function validateCardEndpointUrl(rawUrl: string, trustedOrigin?: string): string | undefined {
  const parsed = parseSafeHttpUrl(rawUrl);
  if (!parsed) return undefined;
  if (trustedOrigin !== undefined && parsed.origin !== trustedOrigin) return undefined;
  return rawUrl.trim();
}

export function extractJsonRpcUrlFromCard(card: unknown, trustedOrigin?: string): string | undefined {
  if (!card || typeof card !== 'object' || Array.isArray(card)) return undefined;
  const record = card as Record<string, unknown>;
  if (Array.isArray(record.supportedInterfaces)) {
    for (const entry of record.supportedInterfaces) {
      if (!entry || typeof entry !== 'object') continue;
      const iface = entry as Record<string, unknown>;
      if (iface.protocolBinding === 'JSONRPC' && typeof iface.url === 'string' && iface.url.trim()) {
        const validated = validateCardEndpointUrl(iface.url, trustedOrigin);
        if (validated) return validated;
      }
    }
  }
  if (typeof record.url === 'string' && record.url.trim()) {
    const transport = record.preferredTransport;
    if (!transport || transport === 'JSONRPC') {
      return validateCardEndpointUrl(record.url, trustedOrigin);
    }
  }
  return undefined;
}

function matchesSkill(card: unknown, needle: string): boolean {
  if (!card || typeof card !== 'object' || Array.isArray(card)) return false;
  const skills = (card as { skills?: unknown }).skills;
  if (!Array.isArray(skills)) return false;
  const normalized = needle.trim().toLowerCase();
  return skills.some((item) => {
    if (!item || typeof item !== 'object') return false;
    const skill = item as { id?: unknown; name?: unknown; tags?: unknown };
    if (typeof skill.id === 'string' && skill.id.toLowerCase() === normalized) return true;
    if (typeof skill.name === 'string' && skill.name.toLowerCase() === normalized) return true;
    if (Array.isArray(skill.tags)) {
      return skill.tags.some((tag) => typeof tag === 'string' && tag.toLowerCase() === normalized);
    }
    return false;
  });
}

export class PeerDirectory {
  readonly #peers = new Map<string, RegisteredA2aPeer>();
  readonly #inflightCards = new Map<string, Promise<AgentCard | Readonly<Record<string, unknown>>>>();
  readonly #localBindings?: () => readonly ResolvedAgentBinding[];
  readonly #isLocalAgent?: (agentName: string) => boolean;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  readonly #defaultCardCacheTtlMs: number;
  readonly #defaultAuth: A2aPeerAuthConfig;

  constructor(options: PeerDirectoryOptions = {}) {
    this.#localBindings = options.localBindings;
    this.#isLocalAgent = options.isLocalAgent;
    this.#fetch = options.fetchImpl ?? globalThis.fetch;
    this.#now = options.now ?? Date.now;
    this.#defaultCardCacheTtlMs = Math.max(0, options.defaultCardCacheTtlMs ?? DEFAULT_AGENT_CARD_CACHE_TTL_MS);
    this.#defaultAuth = normalizeAuth(options.defaultAuth);
    if (options.peers) {
      this.registerAll(options.peers);
    }
  }

  register(config: A2aPeerConfig): RegisteredA2aPeer {
    const id = config.id.trim();
    if (!id) throw new TypeError('A2A peer id must be a non-empty string');
    const url = config.url.trim();
    if (!url) throw new TypeError(`A2A peer "${id}" url must be a non-empty string`);
    const entry: RegisteredA2aPeer = Object.freeze({
      id,
      url: trimTrailingSlashes(url),
      ...(config.rpcUrl ? { rpcUrl: trimTrailingSlashes(config.rpcUrl) } : {}),
      auth: normalizeAuth(config.auth ?? this.#defaultAuth),
      ...(config.authorityCeiling ? { authorityCeiling: config.authorityCeiling } : {}),
      ...(config.budgetCeiling ? { budgetCeiling: Object.freeze({ ...config.budgetCeiling }) } : {}),
      ...(config.agentCard ? { agentCard: structuredClone(config.agentCard), agentCardFetchedAt: this.#now() } : {}),
      ...(config.agentCardPath ? { agentCardPath: config.agentCardPath } : {}),
      ...(config.timeoutMs !== undefined ? { timeoutMs: config.timeoutMs } : {}),
      cardCacheTtlMs: Math.max(0, config.cardCacheTtlMs ?? this.#defaultCardCacheTtlMs),
    });
    this.#peers.set(id, entry);
    this.#inflightCards.delete(id);
    return entry;
  }

  registerAll(peers: readonly A2aPeerConfig[]): readonly RegisteredA2aPeer[] {
    return Object.freeze(peers.map((peer) => this.register(peer)));
  }

  unregister(peerId: string): boolean {
    const key = peerId.trim();
    this.#inflightCards.delete(key);
    return this.#peers.delete(key);
  }

  has(target: ActorId): boolean {
    return this.get(target) !== undefined;
  }

  get(target: ActorId): RegisteredA2aPeer | undefined {
    const direct = this.#peers.get(target);
    if (direct) return direct;
    const base = agentOf(target);
    return base !== target ? this.#peers.get(base) : undefined;
  }

  list(): readonly RegisteredA2aPeer[] {
    return Object.freeze([...this.#peers.values()]);
  }

  /**
   * Resolves the explicit capability ceiling for a remote peer.
   * Never synthesizes `ALL`: omitted ceilings default to least-privilege empty read-only.
   */
  ceilingOf(target: ActorId, fallbackAcceptsFrom?: NameScope): AgentCeiling | undefined {
    const peer = this.get(target);
    if (!peer) return undefined;
    const baseCeiling = resolveRemoteAuthorityCeiling(peer.id, peer.authorityCeiling, fallbackAcceptsFrom);
    if (!peer.budgetCeiling || baseCeiling.defaultBudget) return baseCeiling;
    return Object.freeze({
      ...baseCeiling,
      defaultBudget: Object.freeze({ ...peer.budgetCeiling }),
    });
  }

  resolveAuthHeaders(targetOrPeer: ActorId | RegisteredA2aPeer, targetUrl?: string): Record<string, string> {
    const peer = typeof targetOrPeer === 'string' ? this.get(targetOrPeer) : targetOrPeer;
    if (!peer) return {};
    if (targetUrl !== undefined) {
      const parsedTarget = parseSafeHttpUrl(targetUrl);
      if (!parsedTarget) return {};
      const peerOrigin = parseSafeHttpUrl(peer.url)?.origin;
      const rpcOrigin = peer.rpcUrl ? parseSafeHttpUrl(peer.rpcUrl)?.origin : undefined;
      if (parsedTarget.origin !== peerOrigin && (rpcOrigin === undefined || parsedTarget.origin !== rpcOrigin)) {
        return {};
      }
    }
    const headers: Record<string, string> = { ...(peer.auth.headers ?? {}) };
    if (peer.auth.type === 'bearer' && peer.auth.token) {
      headers.authorization = `Bearer ${peer.auth.token}`;
    } else if (peer.auth.type === 'apiKey' && peer.auth.token) {
      headers[peer.auth.headerName || 'x-api-key'] = peer.auth.token;
    } else if (!peer.auth.type && peer.auth.token) {
      headers.authorization = `Bearer ${peer.auth.token}`;
    }
    return headers;
  }

  resolveEndpointUrl(targetOrPeer: ActorId | RegisteredA2aPeer): string | undefined {
    const peer = typeof targetOrPeer === 'string' ? this.get(targetOrPeer) : targetOrPeer;
    if (!peer) return undefined;
    if (peer.rpcUrl) return peer.rpcUrl;
    const peerOrigin = parseSafeHttpUrl(peer.url)?.origin;
    if (peerOrigin) {
      const fromCard = extractJsonRpcUrlFromCard(peer.agentCard, peerOrigin);
      if (fromCard) return fromCard;
    }
    if (peer.url.endsWith('/.well-known/agent.json') || peer.url.endsWith('/.well-known/agent-card.json')) {
      return stripEndpointSuffix(peer.url);
    }
    return peer.url;
  }

  /**
   * Location-transparent lookup across local agent bindings and remote A2A peers.
   * Local bindings take precedence when present.
   */
  resolveLocation(target: ActorId): PeerLocation | undefined {
    const agentName = agentOf(target);
    const localBinding = this.#localBindings?.().find((binding) => binding.name === agentName);
    if (localBinding || this.#isLocalAgent?.(agentName)) {
      return Object.freeze({
        kind: 'local',
        agentName,
        ...(localBinding ? { binding: localBinding } : {}),
      });
    }
    const peer = this.get(target);
    if (!peer) return undefined;
    const endpointUrl = this.resolveEndpointUrl(peer) ?? peer.url;
    return Object.freeze({
      kind: 'remote',
      peerId: peer.id,
      peer,
      endpointUrl,
      ...(peer.agentCard ? { agentCard: peer.agentCard } : {}),
    });
  }

  findBySkill(skillIdOrTag: string): readonly RegisteredA2aPeer[] {
    return Object.freeze(
      [...this.#peers.values()].filter((peer) => matchesSkill(peer.agentCard, skillIdOrTag)),
    );
  }

  invalidateAgentCard(peerId?: string): void {
    if (peerId !== undefined) {
      const peer = this.get(peerId);
      if (peer) {
        const { agentCard: _removed, agentCardFetchedAt: _ts, ...rest } = peer;
        this.#peers.set(peer.id, Object.freeze(rest));
        this.#inflightCards.delete(peer.id);
      }
      return;
    }
    for (const [id, peer] of this.#peers) {
      const { agentCard: _removed, agentCardFetchedAt: _ts, ...rest } = peer;
      this.#peers.set(id, Object.freeze(rest));
    }
    this.#inflightCards.clear();
  }

  async discoverAgentCard(
    target: ActorId,
    options: DiscoverAgentCardOptions = {},
  ): Promise<AgentCard | Readonly<Record<string, unknown>>> {
    const peer = this.get(target);
    if (!peer) {
      throw new Error(`Unknown A2A peer "${target}"`);
    }
    const now = this.#now();
    if (
      !options.forceRefresh
      && peer.agentCard
      && peer.agentCardFetchedAt !== undefined
      && now - peer.agentCardFetchedAt < peer.cardCacheTtlMs
    ) {
      return peer.agentCard;
    }

    const existingInflight = !options.forceRefresh ? this.#inflightCards.get(peer.id) : undefined;
    if (existingInflight) return existingInflight;

    const task = this.#fetchAndCacheAgentCard(peer, options.signal)
      .finally(() => {
        if (this.#inflightCards.get(peer.id) === task) {
          this.#inflightCards.delete(peer.id);
        }
      });
    this.#inflightCards.set(peer.id, task);
    return task;
  }

  async getAgentCard(
    target: ActorId,
    options: DiscoverAgentCardOptions = {},
  ): Promise<AgentCard | Readonly<Record<string, unknown>>> {
    return this.discoverAgentCard(target, options);
  }

  async discoverAll(
    options: DiscoverAgentCardOptions = {},
  ): Promise<ReadonlyMap<string, AgentCard | Readonly<Record<string, unknown>>>> {
    const results = new Map<string, AgentCard | Readonly<Record<string, unknown>>>();
    await Promise.all(
      [...this.#peers.keys()].map(async (id) => {
        const card = await this.discoverAgentCard(id, options);
        results.set(id, card);
      }),
    );
    return results;
  }

  async #fetchAndCacheAgentCard(
    peer: RegisteredA2aPeer,
    signal?: AbortSignal,
  ): Promise<AgentCard | Readonly<Record<string, unknown>>> {
    const peerParsed = parseSafeHttpUrl(peer.url);
    if (!peerParsed) {
      throw new Error(`Invalid or unsafe A2A peer URL for "${peer.id}": ${peer.url}`);
    }
    const peerOrigin = peerParsed.origin;
    const urls = buildDiscoveryUrls(peer);
    let lastStatus = 0;
    let lastError: unknown;
    for (let index = 0; index < urls.length; index += 1) {
      const initialUrl = urls[index]!;
      try {
        let currentUrl = initialUrl;
        let currentHeaders: Record<string, string> = {
          accept: 'application/json',
          ...this.resolveAuthHeaders(peer, currentUrl),
        };
        let response: Response | undefined;
        for (let redirectHop = 0; redirectHop <= MAX_CARD_REDIRECTS; redirectHop += 1) {
          response = await this.#fetch(currentUrl, {
            method: 'GET',
            headers: currentHeaders,
            redirect: 'manual',
            ...(signal ? { signal } : {}),
          });
          lastStatus = response.status;
          if (!REDIRECT_STATUS_CODES.has(response.status)) {
            break;
          }
          if (redirectHop === MAX_CARD_REDIRECTS) {
            throw new Error(`Too many redirects fetching AgentCard from ${initialUrl}`);
          }
          const location = response.headers.get('location');
          if (!location) {
            throw new Error(`Redirect (${response.status}) without Location header from ${currentUrl}`);
          }
          let resolvedNext: URL;
          try {
            resolvedNext = new URL(location, currentUrl);
          } catch {
            throw new Error(`Invalid AgentCard redirect target from ${currentUrl}`);
          }
          const safeNext = parseSafeHttpUrl(resolvedNext.href);
          if (!safeNext) {
            throw new Error(`Blocked unsafe AgentCard redirect target: ${resolvedNext.href}`);
          }
          if (safeNext.origin !== peerOrigin) {
            if (isPrivateOrInternalHostname(safeNext.hostname)) {
              throw new Error(`Blocked cross-origin SSRF AgentCard redirect target: ${safeNext.href}`);
            }
            // Strip all auth headers when following a cross-origin redirect.
            currentHeaders = { accept: 'application/json' };
          } else {
            currentHeaders = {
              accept: 'application/json',
              ...this.resolveAuthHeaders(peer, safeNext.href),
            };
          }
          currentUrl = safeNext.href;
        }
        if (!response) {
          throw new Error(`Failed to fetch AgentCard from ${initialUrl}`);
        }
        if (response.status === 404 && index < urls.length - 1) {
          continue;
        }
        if (!response.ok) {
          throw new Error(`Failed to fetch AgentCard from ${currentUrl}: HTTP ${response.status}`);
        }
        const parsed = (await response.json()) as Record<string, unknown>;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error(`Invalid AgentCard JSON returned from ${currentUrl}`);
        }
        const card = Object.freeze(parsed) as AgentCard | Readonly<Record<string, unknown>>;
        const current = this.#peers.get(peer.id) ?? peer;
        this.#peers.set(
          peer.id,
          Object.freeze({
            ...current,
            agentCard: card,
            agentCardFetchedAt: this.#now(),
          }),
        );
        return card;
      } catch (error) {
        lastError = error;
        if (index < urls.length - 1 && lastStatus === 404) continue;
        throw error;
      }
    }
    throw lastError instanceof Error
      ? lastError
      : new Error(`Failed to discover AgentCard for peer "${peer.id}" (HTTP ${lastStatus})`);
  }
}
